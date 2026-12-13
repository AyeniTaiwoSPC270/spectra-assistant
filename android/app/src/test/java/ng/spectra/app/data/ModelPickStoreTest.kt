package ng.spectra.app.data

import java.time.ZoneId
import ng.spectra.app.ui.me.purposeLabel
import ng.spectra.app.ui.me.resetText
import org.junit.Assert.assertEquals
import org.junit.Test

class ModelPickStoreTest {
    private val gptOss = ChatModelDto("groq:openai/gpt-oss-120b", "groq", "openai/gpt-oss-120b", "gpt-oss-120b", supportsEffort = true)
    private val deepseek = ChatModelDto("deepseek/deepseek-chat", "openrouter", "deepseek/deepseek-chat", "deepseek-chat")

    @Test
    fun auto_sends_no_pick() {
        val store = ModelPickStore().also { it.setModels(listOf(gptOss, deepseek)) }
        assertEquals(SendPick(), store.sendPick())
    }

    @Test
    fun a_thinking_model_sends_its_level_and_another_does_not() {
        val store = ModelPickStore().also { it.setModels(listOf(gptOss, deepseek)) }
        store.select(gptOss.route)
        store.setEffort(Effort.High)
        assertEquals(SendPick(gptOss.route, "high"), store.sendPick())
        store.select(deepseek.route)
        assertEquals(SendPick(deepseek.route, null), store.sendPick())
    }

    @Test
    fun a_model_the_server_stops_offering_falls_back_to_auto() {
        val store = ModelPickStore().also { it.setModels(listOf(gptOss, deepseek)) }
        store.select(gptOss.route)
        store.setModels(listOf(deepseek))
        assertEquals(SendPick(), store.sendPick())
    }

    @Test
    fun reset_times_read_as_a_clock_time_soon_and_a_date_later() {
        val utc = ZoneId.of("UTC")
        val now = 1_800_000_000_000L
        assertEquals("Resets at 4:40 PM", resetText(java.time.ZonedDateTime.of(2027, 1, 1, 16, 40, 0, 0, utc).toInstant().toEpochMilli(), java.time.ZonedDateTime.of(2027, 1, 1, 16, 0, 0, 0, utc).toInstant().toEpochMilli(), utc))
        assertEquals("Resets Jan 8, 2:00 AM", resetText(java.time.ZonedDateTime.of(2027, 1, 8, 2, 0, 0, 0, utc).toInstant().toEpochMilli(), now.let { java.time.ZonedDateTime.of(2027, 1, 1, 2, 0, 0, 0, utc).toInstant().toEpochMilli() }, utc))
    }

    @Test
    fun purposes_are_named_so_embedders_and_rerankers_are_recognisable() {
        assertEquals("Memory search (embedding)", purposeLabel("embed"))
        assertEquals("Re-ranking", purposeLabel("rerank"))
        assertEquals("Initiative", purposeLabel("initiative"))
    }
}
