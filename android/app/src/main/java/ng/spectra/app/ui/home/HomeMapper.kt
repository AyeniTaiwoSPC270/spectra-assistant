package ng.spectra.app.ui.home

import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.HomeLoad
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.ui.Lines
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.BadgeKind
import ng.spectra.app.ui.components.BadgeModel
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.TeammateModel

object HomeMapper {
    fun toUi(load: HomeLoad, hour: Int): HomeUi = when (load) {
        HomeLoad.Loading, HomeLoad.SignedOut -> HomeUi.Loading
        is HomeLoad.Ready -> ready(load.home, hour, offline = false)
        is HomeLoad.Failed -> load.last?.let { ready(it, hour, offline = true) } ?: HomeUi.Unreachable(Lines.unreachable(load.kind))
    }

    private fun ready(home: HomeResponse, hour: Int, offline: Boolean) = HomeUi.Ready(
        greeting = Lines.greeting(home.today.needsYou, home.today.running, hour, asleep = home.spectra.state == "asleep"),
        spectra = CharState.fromServer(home.spectra.state),
        needsYou = home.today.needsYou,
        running = home.today.running,
        done = home.today.done,
        channels = home.channels.map(::channel),
        offline = offline,
    )

    private fun channel(dto: ChannelDto) = ChannelRowModel(
        id = dto.id,
        name = dto.name,
        preview = dto.preview,
        teammate = dto.agent?.let { TeammateModel(it.name, it.look.shape, it.look.hue) },
        state = CharState.fromServer(dto.state),
        badge = dto.badge?.let { BadgeModel(if (it.kind == "needs") BadgeKind.Needs else BadgeKind.Count, it.text) },
    )
}
