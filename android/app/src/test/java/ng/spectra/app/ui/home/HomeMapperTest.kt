package ng.spectra.app.ui.home

import ng.spectra.app.data.BadgeDto
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.HomeLoad
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.LookDto
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TeammateDto
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.BadgeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeMapperTest {
    private val home = HomeResponse(
        generatedAt = 1L,
        spectra = SpectraSummary("needs"),
        today = TodaySummary(needsYou = 1, running = 2, done = 5),
        channels = listOf(
            ChannelDto("general", "#general", null, "Here is the plan.", BadgeDto("needs", "Needs you"), "needs"),
            ChannelDto("agent:scout", "#scout", TeammateDto("scout", LookDto(0, 3)), "Found four listings", BadgeDto("count", "3"), "done"),
            ChannelDto("agent:tick", "#tick", TeammateDto("tick", LookDto(3, 4)), "Keeps the calendar tidy", null, "mystery"),
        ),
    )

    @Test
    fun aLoadedHomeBecomesTheReadyScreen() {
        val ui = HomeMapper.toUi(HomeLoad.Ready(home), hour = 8) as HomeUi.Ready
        assertEquals("Morning. You slept, I worked. Just one thing needs you.", ui.greeting)
        assertEquals(CharState.Needs, ui.spectra)
        assertEquals(Triple(1, 2, 5), Triple(ui.needsYou, ui.running, ui.done))
        assertEquals(false, ui.offline)
    }

    @Test
    fun channelsKeepTheirTeammateTheirBadgeAndTheirState() {
        val channels = (HomeMapper.toUi(HomeLoad.Ready(home), 8) as HomeUi.Ready).channels
        assertNull(channels[0].teammate)
        assertEquals(BadgeKind.Needs, channels[0].badge?.kind)
        assertEquals(CharState.Needs, channels[0].state)
        assertEquals("scout", channels[1].teammate?.name)
        assertEquals(0, channels[1].teammate?.shape)
        assertEquals(3, channels[1].teammate?.hue)
        assertEquals(BadgeKind.Count, channels[1].badge?.kind)
        assertEquals("3", channels[1].badge?.text)
        assertEquals(CharState.Done, channels[1].state)
        assertEquals("an unknown state reads as idle", CharState.Idle, channels[2].state)
        assertNull(channels[2].badge)
    }

    @Test
    fun aFailedRefreshWithOldDataStillShowsItAndSaysItIsOffline() {
        val ui = HomeMapper.toUi(HomeLoad.Failed(FailureKind.Unreachable, home), 8) as HomeUi.Ready
        assertTrue(ui.offline)
        assertEquals(1, ui.needsYou)
    }

    @Test
    fun aFailureWithNothingToShowIsTheUnreachableScreen() {
        val ui = HomeMapper.toUi(HomeLoad.Failed(FailureKind.Unreachable, null), 8) as HomeUi.Unreachable
        assertTrue(ui.message.contains("cannot reach home"))
    }

    @Test
    fun loadingAndSignedOutBothShowTheLoadingScreen() {
        assertEquals(HomeUi.Loading, HomeMapper.toUi(HomeLoad.Loading, 8))
        assertEquals(HomeUi.Loading, HomeMapper.toUi(HomeLoad.SignedOut, 8))
    }

    @Test
    fun theAsleepStateGivesTheQuietHoursLine() {
        val asleep = home.copy(spectra = SpectraSummary("asleep"), today = TodaySummary(0, 0, 0))
        val ui = HomeMapper.toUi(HomeLoad.Ready(asleep), 23) as HomeUi.Ready
        assertEquals(CharState.Asleep, ui.spectra)
        assertEquals("Shh. I will only wake you if it really matters.", ui.greeting)
    }
}
