package ng.spectra.app.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Who this phone is talking to and the token that proves it is paired. The token is kept out of toString. */
data class Session(val baseUrl: String, val token: String, val deviceName: String) {
    override fun toString() = "Session(baseUrl=$baseUrl, deviceName=$deviceName)"
}

interface TokenStore {
    fun load(): Session?
    fun save(session: Session)
    fun clear()
}

class InMemoryTokenStore : TokenStore {
    private var held: Session? = null
    override fun load() = held
    override fun save(session: Session) {
        held = session
    }
    override fun clear() {
        held = null
    }
}

/** The one place that knows whether this phone is paired. */
class SessionManager(private val store: TokenStore) {
    private val current = MutableStateFlow(store.load())
    val session: StateFlow<Session?> = current.asStateFlow()

    fun set(session: Session) {
        store.save(session)
        current.value = session
    }

    fun clear() {
        store.clear()
        current.value = null
    }
}
