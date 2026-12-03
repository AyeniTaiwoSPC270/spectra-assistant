package ng.spectra.app.voice

/** A recorder that starts when told to and hands back whatever clip the test gave it. */
class FakeClipRecorder(var canStart: Boolean = true, var clip: ByteArray? = byteArrayOf(1, 2, 3)) : ClipRecorder {
    var starts = 0
    var stops = 0

    override fun start(): Boolean {
        starts += 1
        return canStart
    }

    override fun stop(): ByteArray? {
        stops += 1
        return clip
    }
}
