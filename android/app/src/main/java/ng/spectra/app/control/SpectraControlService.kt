package ng.spectra.app.control

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Lets her open apps, tap, type, scroll and read the screen, only while a control session is on. Every step
 * goes through [ControlSession] first, and anything done while a banking or password app is in front is
 * refused, because the foreground app is checked before each step, not just the one she asked to open.
 */
class SpectraControlService : AccessibilityService() {
    override fun onServiceConnected() {
        ControlHub.service = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit

    override fun onDestroy() {
        if (ControlHub.service === this) ControlHub.service = null
        ControlHub.stop(this)
        super.onDestroy()
    }

    private fun foregroundLabel(): String? {
        val pkg = rootInActiveWindow?.packageName?.toString() ?: return null
        return runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)
    }

    /** Runs one step if the session allows it. [text] is what to tap, type or open; it is never logged. */
    fun perform(step: DeviceStep, text: String?): StepResult {
        // A banking or password app in front stops everything, whatever the step is.
        foregroundLabel()?.let { front ->
            if (DeviceGate.judge(DeviceStep(kind = "check", app = front)) == Verdict.Never)
                return StepResult(Outcome.NeverAllowed, "A banking or password app is open, so I will not touch the screen.")
        }
        val outcome = ControlHub.session.attempt(step)
        if (outcome != Outcome.Done) return StepResult(outcome, null)
        return when (step.kind) {
            "open_app" -> openApp(text ?: step.app)
            "tap" -> tap(text)
            "type" -> type(text)
            "scroll" -> scroll(down = text?.lowercase() != "up")
            "back" -> StepResult(Outcome.Done, if (performGlobalAction(GLOBAL_ACTION_BACK)) "went back" else "could not go back")
            "home" -> StepResult(Outcome.Done, if (performGlobalAction(GLOBAL_ACTION_HOME)) "went home" else "could not go home")
            "read_screen" -> StepResult(Outcome.Done, readScreen())
            else -> StepResult(Outcome.Done, "nothing to do for ${step.kind}")
        }
    }

    private fun openApp(label: String?): StepResult {
        val wanted = label?.trim().orEmpty()
        if (wanted.isEmpty()) return StepResult(Outcome.Done, "no app named")
        val launch = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val match = packageManager.queryIntentActivities(launch, PackageManager.MATCH_ALL)
            .firstOrNull { it.loadLabel(packageManager).toString().contains(wanted, ignoreCase = true) }
            ?: return StepResult(Outcome.Done, "I could not find an app called $wanted")
        startActivity(Intent(launch).setClassName(match.activityInfo.packageName, match.activityInfo.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return StepResult(Outcome.Done, "opened ${match.loadLabel(packageManager)}")
    }

    private fun clickable(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        var current = node
        while (current != null && !current.isClickable) current = current.parent
        return current
    }

    private fun tap(text: String?): StepResult {
        val root = rootInActiveWindow ?: return StepResult(Outcome.Done, "nothing on screen")
        val target = text?.takeIf { it.isNotBlank() }?.let { root.findAccessibilityNodeInfosByText(it).firstOrNull { node -> !node.isPassword } }
            ?: return StepResult(Outcome.Done, "I could not find that on screen")
        val ok = clickable(target)?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        return StepResult(Outcome.Done, if (ok) "tapped it" else "it cannot be tapped")
    }

    private fun type(text: String?): StepResult {
        val root = rootInActiveWindow ?: return StepResult(Outcome.Done, "nothing on screen")
        val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?: return StepResult(Outcome.Done, "no text field is selected")
        // Never into a password field, whatever the step said.
        if (field.isPassword) return StepResult(Outcome.NeverAllowed, "that is a password field")
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text.orEmpty()) }
        return StepResult(Outcome.Done, if (field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) "typed it" else "could not type there")
    }

    private fun scroll(down: Boolean): StepResult {
        val root = rootInActiveWindow ?: return StepResult(Outcome.Done, "nothing on screen")
        fun find(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
            if (node.isScrollable) return node
            for (i in 0 until node.childCount) node.getChild(i)?.let { child -> find(child)?.let { return it } }
            return null
        }
        val action = if (down) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        val ok = find(root)?.performAction(action) == true
        return StepResult(Outcome.Done, if (ok) "scrolled" else "nothing to scroll")
    }

    /** The visible words, with password fields left out, capped so a long page does not flood a reply. */
    private fun readScreen(): String {
        val root = rootInActiveWindow ?: return ""
        val out = StringBuilder()
        fun walk(node: AccessibilityNodeInfo) {
            if (out.length > 2000 || node.isPassword) return
            node.text?.toString()?.takeIf { it.isNotBlank() }?.let { out.append(it).append('\n') }
            for (i in 0 until node.childCount) node.getChild(i)?.let { walk(it) }
        }
        walk(root)
        return out.toString().take(2000)
    }
}

data class StepResult(val outcome: Outcome, val detail: String?)
