package ng.spectra.app.phone

import ng.spectra.app.data.ServerEvent
import ng.spectra.app.data.Session
import ng.spectra.app.link.LinkListener

/**
 * Hears the live connection for the phone powers: on every (re)connect, and whenever she leaves a
 * request, it answers whatever is waiting. The event itself carries no arguments, so the pending
 * list is what is read; answering is idempotent, so hearing the same request twice is harmless.
 */
class PhoneLinkListener(private val node: PhoneNode) : LinkListener {
    override suspend fun onConnected(session: Session) = node.catchUp(session)

    override suspend fun onEvent(session: Session, event: ServerEvent) {
        if (event.type == "phone_request") node.catchUp(session)
    }
}
