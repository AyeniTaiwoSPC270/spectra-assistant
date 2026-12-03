package ng.spectra.app.data

/** A voice gateway whose transcripts are scripted in order; it records what was transcribed and spoken. */
class FakeVoiceGateway : VoiceGateway {
    val transcripts = ArrayDeque<ApiResult<TranscribeResponse>>()
    val transcribed = mutableListOf<Pair<Int, String>>()
    var sayResult: ApiResult<SpokenAudio> = ApiResult.Ok(SpokenAudio(byteArrayOf(1, 2, 3), "mp3"))
    val said = mutableListOf<String>()

    fun hears(vararg words: String) {
        words.forEach { transcripts.addLast(ApiResult.Ok(TranscribeResponse(it))) }
    }

    override suspend fun transcribe(session: Session, audio: ByteArray, mime: String): ApiResult<TranscribeResponse> {
        transcribed += audio.size to mime
        return transcripts.removeFirstOrNull() ?: ApiResult.Ok(TranscribeResponse(""))
    }

    override suspend fun say(session: Session, text: String): ApiResult<SpokenAudio> {
        said += text
        return sayResult
    }
}
