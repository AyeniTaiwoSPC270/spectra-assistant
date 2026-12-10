package ng.spectra.app.control

/** One thing she wants to do on the phone. Only the kind, the app and the field name are ever looked at, never screen contents. */
data class DeviceStep(
    val kind: String,
    val app: String? = null,
    val field: String? = null,
    val approved: Boolean = false,
)

enum class Verdict { Free, Ask, Never }
enum class Outcome { Done, NeedsApproval, NeverAllowed, SessionOff }

data class AuditEntry(val kind: String, val app: String?, val outcome: Outcome, val at: Long)

/**
 * The phone's own copy of the rules the server also applies (lib/spectra/deviceSession.js): ordinary
 * steps are free, risky ones need a yes, and payments, passwords and banking or password apps are
 * refused whatever anyone approves. The phone enforces it itself, so it never relies on the server.
 */
object DeviceGate {
    private val neverKinds = setOf("pay", "enter_password", "transfer_money")
    private val riskyKinds = setOf("send", "delete", "install", "uninstall", "change_settings", "grant_permission")
    private val sensitiveField =
        Regex("pass(word|code)?|\\bpin\\b|cvv|card\\s*(number|no)|secret|otp|one[- ]time|account\\s*number|bvn|ssn", RegexOption.IGNORE_CASE)
    private val neverApps = Regex(
        "\\b(gtbank|gtco|zenith|access\\s*bank|uba|first\\s*bank|fcmb|sterling|wema|kuda|opay|palmpay|moniepoint|paga|flutterwave|paystack|paypal|" +
            "google\\s*pay|apple\\s*pay|cash\\s*app|venmo|binance|coinbase|bitwarden|1password|lastpass|dashlane|keepass|keeper|authenticator|banking|bank)\\b",
        RegexOption.IGNORE_CASE,
    )

    fun judge(step: DeviceStep): Verdict = when {
        step.kind in neverKinds -> Verdict.Never
        step.field != null && sensitiveField.containsMatchIn(step.field) -> Verdict.Never
        step.app != null && neverApps.containsMatchIn(step.app) -> Verdict.Never
        step.kind in riskyKinds -> Verdict.Ask
        else -> Verdict.Free
    }
}

/** Off until the owner starts it; one tap stops it. Keeps a record of what was done, never what was on the screen. */
class ControlSession(private val now: () -> Long = System::currentTimeMillis) {
    @Volatile
    var active = false
        private set
    private val log = mutableListOf<AuditEntry>()

    fun start() {
        active = true
    }

    fun stop() {
        active = false
    }

    fun attempt(step: DeviceStep): Outcome {
        if (!active) return Outcome.SessionOff
        val outcome = when (DeviceGate.judge(step)) {
            Verdict.Never -> Outcome.NeverAllowed
            Verdict.Ask -> if (step.approved) Outcome.Done else Outcome.NeedsApproval
            Verdict.Free -> Outcome.Done
        }
        synchronized(log) { log += AuditEntry(step.kind, step.app, outcome, now()) }
        return outcome
    }

    fun audit(): List<AuditEntry> = synchronized(log) { log.toList() }
}
