package ng.spectra.app.data

import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.util.concurrent.TimeUnit

enum class FailureKind { Unreachable, Unauthorized, Rejected, Locked, Server, Malformed }

sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Failed(val kind: FailureKind, val message: String, val code: String? = null) : ApiResult<Nothing>
}

/** Thrown into the event stream when the server no longer accepts this phone's token. */
class UnauthorizedException : IOException("This phone is no longer paired.")

interface SpectraGateway {
    suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse>
    suspend fun home(session: Session): ApiResult<HomeResponse>
    fun events(session: Session): Flow<ServerEvent>
}

class SpectraApi(
    private val http: OkHttpClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : SpectraGateway {
    /** The live stream never times out on reads; the server sends a keep-alive every 25 seconds. */
    private val streamClient = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        val body = json.encodeToString(PairRequest.serializer(), PairRequest(code, deviceName)).toRequestBody(JSON)
        val request = Request.Builder().url("$baseUrl/api/pair").post(body).build()
        return send(request) { json.decodeFromString(PairResponse.serializer(), it) }
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val request = Request.Builder()
            .url("${session.baseUrl}/api/app/home")
            .header("Authorization", "Bearer ${session.token}")
            .build()
        return send(request) { json.decodeFromString(HomeResponse.serializer(), it) }
    }

    override fun events(session: Session): Flow<ServerEvent> = callbackFlow {
        val request = Request.Builder()
            .url("${session.baseUrl}/api/events")
            .header("Authorization", "Bearer ${session.token}")
            .header("Accept", "text/event-stream")
            .build()
        val source = EventSources.createFactory(streamClient).newEventSource(
            request,
            object : EventSourceListener() {
                override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                    trySend(ServerEvent(type ?: "message", data))
                }

                override fun onClosed(eventSource: EventSource) {
                    close()
                }

                override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                    close(if (response?.code == 401) UnauthorizedException() else t ?: IOException("The event stream closed (${response?.code})."))
                }
            },
        )
        awaitClose { source.cancel() }
    }

    private suspend fun <T> send(request: Request, parse: (String) -> T): ApiResult<T> {
        val (status, text) = try {
            http.newCall(request).await().use { it.code to it.body?.string().orEmpty() }
        } catch (e: IOException) {
            return ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        }
        if (status in 200..299) {
            return try {
                ApiResult.Ok(parse(text))
            } catch (e: IllegalArgumentException) {
                ApiResult.Failed(FailureKind.Malformed, "That did not look like an answer from Spectra.")
            }
        }
        val error = runCatching { json.decodeFromString(ErrorEnvelope.serializer(), text).error }.getOrNull()
        val message = error?.message?.takeIf { it.isNotBlank() } ?: "The server answered $status."
        val kind = when {
            status == 401 && request.url.encodedPath == "/api/pair" -> FailureKind.Rejected
            status == 401 -> FailureKind.Unauthorized
            status == 429 -> FailureKind.Locked
            status in 500..599 -> FailureKind.Server
            else -> FailureKind.Rejected
        }
        return ApiResult.Failed(kind, message, error?.code)
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
