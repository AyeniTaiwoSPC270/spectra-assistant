package ng.spectra.app.ui.me

import ng.spectra.app.data.Power
import ng.spectra.app.link.LinkSwitch
import ng.spectra.app.phone.Permissions

/** Records what the owner switched, without starting a service. */
class FakeLinkSwitch : LinkSwitch {
    val applied = mutableListOf<Boolean>()
    var stopped = 0

    override fun apply(on: Boolean) {
        applied += on
    }

    override fun stopConnection() {
        stopped += 1
    }
}

/** Permissions held as a set, so a test can grant one between two reads. Alarms and drafted texts need none. */
class FakePermissions(var granted: Set<Power> = setOf(Power.Alarms, Power.Texts)) : Permissions {
    override fun has(power: Power) = power in granted
}
