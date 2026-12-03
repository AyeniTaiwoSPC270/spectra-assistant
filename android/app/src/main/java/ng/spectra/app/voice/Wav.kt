package ng.spectra.app.voice

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** 16-bit mono PCM wrapped as a WAV file, which every speech service reads. */
object Wav {
    fun encode(pcm: ShortArray, sampleRate: Int = 16_000): ByteArray {
        val dataBytes = pcm.size * 2
        val out = ByteBuffer.allocate(44 + dataBytes).order(ByteOrder.LITTLE_ENDIAN)
        out.put("RIFF".toByteArray(Charsets.US_ASCII))
        out.putInt(36 + dataBytes)
        out.put("WAVE".toByteArray(Charsets.US_ASCII))
        out.put("fmt ".toByteArray(Charsets.US_ASCII))
        out.putInt(16) // size of the fmt chunk
        out.putShort(1) // PCM
        out.putShort(1) // mono
        out.putInt(sampleRate)
        out.putInt(sampleRate * 2) // bytes per second
        out.putShort(2) // block align
        out.putShort(16) // bits per sample
        out.put("data".toByteArray(Charsets.US_ASCII))
        out.putInt(dataBytes)
        pcm.forEach { out.putShort(it) }
        return out.array()
    }
}
