package ng.spectra.app.ui.characters

/** Spec section 6: every state Spectra and a teammate can be in. */
enum class CharState(val spoken: String) {
    Idle("idle"),
    Listening("listening"),
    Thinking("thinking"),
    Working("working"),
    Needs("needs you"),
    Done("done"),
    Asleep("asleep"),
    Oops("stuck");

    companion object {
        /** The server's word for a state. Anything it does not know reads as idle. */
        fun fromServer(value: String?): CharState = when (value) {
            "listening" -> Listening
            "thinking" -> Thinking
            "working" -> Working
            "needs" -> Needs
            "done" -> Done
            "asleep" -> Asleep
            "oops" -> Oops
            else -> Idle
        }
    }
}
