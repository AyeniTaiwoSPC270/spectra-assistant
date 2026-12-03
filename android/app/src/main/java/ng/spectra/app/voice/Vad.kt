package ng.spectra.app.voice

import kotlin.math.max
import kotlin.math.sqrt

/**
 * Finds where speech starts and ends in 16 kHz PCM16 frames of 30 ms. It adapts to the room: speech
 * is something several times louder than the noise it has been hearing (never below [minRms]), so a
 * steady fan never triggers it. A click is not speech (it takes [startFrames] loud frames in a row),
 * and a blip shorter than [minSpeechMs] is discarded.
 */
class Vad(
    private val sampleRate: Int = 16_000,
    private val frameMs: Int = 30,
    private val minRms: Double = 700.0,
    private val noiseMultiple: Double = 3.0,
    private val startFrames: Int = 3,
    private val endSilenceMs: Int = 900,
    private val minSpeechMs: Int = 240,
    private val maxUtteranceMs: Int = 30_000,
    preRollMs: Int = 300,
) {
    enum class Event { None, Started, Ended, TooShort }

    val frameSamples: Int get() = sampleRate * frameMs / 1000

    private val preRollFrames = max(1, preRollMs / frameMs)
    private val preRoll = ArrayDeque<ShortArray>()
    private val utterance = ArrayList<ShortArray>()
    private var noise = 0.0
    private var speaking = false
    private var loudRun = 0
    private var silenceMs = 0
    private var elapsedMs = 0

    /** [thresholdBoost] above 1 makes it harder to trigger, for the moments she is speaking and the mic can hear her. */
    fun feed(frame: ShortArray, thresholdBoost: Double = 1.0): Event {
        val level = rms(frame)
        val threshold = max(minRms, noise * noiseMultiple) * thresholdBoost
        val loud = level >= threshold

        if (!speaking) {
            // The room's own noise: learned quickly from quiet frames, slowly from loud ones.
            noise = when {
                noise == 0.0 -> level
                !loud -> noise * 0.9 + level * 0.1
                else -> noise * 0.995 + level * 0.005
            }
            preRoll.addLast(frame)
            while (preRoll.size > preRollFrames) preRoll.removeFirst()
            loudRun = if (loud) loudRun + 1 else 0
            if (loudRun < startFrames) return Event.None
            speaking = true
            utterance.clear()
            utterance.addAll(preRoll)
            preRoll.clear()
            elapsedMs = loudRun * frameMs
            silenceMs = 0
            return Event.Started
        }

        utterance += frame
        elapsedMs += frameMs
        silenceMs = if (loud) 0 else silenceMs + frameMs
        if (silenceMs < endSilenceMs && elapsedMs < maxUtteranceMs) return Event.None

        speaking = false
        loudRun = 0
        val spoken = elapsedMs - silenceMs
        if (spoken < minSpeechMs) {
            utterance.clear()
            return Event.TooShort
        }
        return Event.Ended
    }

    /** The speech with its pre-roll and the trailing quiet, valid right after [Event.Ended]. */
    fun takeUtterance(): ShortArray {
        val all = ShortArray(utterance.sumOf { it.size })
        var at = 0
        for (frame in utterance) {
            frame.copyInto(all, at)
            at += frame.size
        }
        utterance.clear()
        return all
    }

    fun reset() {
        speaking = false
        loudRun = 0
        silenceMs = 0
        elapsedMs = 0
        preRoll.clear()
        utterance.clear()
    }

    private fun rms(frame: ShortArray): Double {
        if (frame.isEmpty()) return 0.0
        var sum = 0.0
        for (sample in frame) sum += sample.toDouble() * sample
        return sqrt(sum / frame.size)
    }
}
