package ng.spectra.app.ui

import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import ng.spectra.app.ui.components.TeammateModel

/**
 * The one screen pushed over the tabs, if any. Back peels it off; tapping a tab clears it. A task
 * opened from Everything or from a chat remembers where it came from, so Back goes there and not
 * to the tabs.
 */
sealed interface Overlay {
    data object Work : Overlay
    data class Run(val id: Long, val back: Overlay? = null) : Overlay
    data object Brief : Overlay
    data object Memory : Overlay
    data object PhoneLog : Overlay
    data object Control : Overlay
    data object Apps : Overlay
    data object Library : Overlay
    data object Feed : Overlay
    data object Computer : Overlay
    data object Code : Overlay
    data class CodeSession(val id: Long) : Overlay
    data object Routines : Overlay
    data object Agent : Overlay
    data object Settings : Overlay
    data class Chat(val target: ChatTarget) : Overlay
}

private val TAGS = mapOf<String, Overlay>(
    "work" to Overlay.Work,
    "brief" to Overlay.Brief,
    "memory" to Overlay.Memory,
    "phonelog" to Overlay.PhoneLog,
    "control" to Overlay.Control,
    "apps" to Overlay.Apps,
    "library" to Overlay.Library,
    "feed" to Overlay.Feed,
    "computer" to Overlay.Computer,
    "code" to Overlay.Code,
    "routines" to Overlay.Routines,
    "agent" to Overlay.Agent,
    "settings" to Overlay.Settings,
)

/**
 * The chat on screen, saved across rotation and process death as id, title, incognito and teammate. The first message
 * is not saved: it was sent once, and a restored screen must not send it again. Null is the New chat screen.
 */
val ChatTargetSaver: Saver<ChatTarget?, Any> = listSaver(
    save = { target -> if (target == null) emptyList() else target.fields() + target.incognito },
    restore = { saved ->
        chatFrom(saved.take(5))?.let { it.copy(incognito = saved.getOrNull(5) as? Boolean ?: false) }
    },
)

/** A chat target as five saveable values: channel, title, teammate name (empty for none), shape, hue. */
private fun ChatTarget.fields(): List<Any> = listOf(channelId, title, teammate?.name ?: "", teammate?.shape ?: 0, teammate?.hue ?: 0)

private fun chatFrom(fields: List<Any>): ChatTarget? {
    if (fields.size < 5) return null
    val name = fields[2] as? String ?: return null
    return ChatTarget(
        fields[0] as? String ?: return null,
        fields[1] as? String ?: return null,
        name.takeIf { it.isNotEmpty() }?.let { TeammateModel(it, fields[3] as? Int ?: 0, fields[4] as? Int ?: 0) },
    )
}

private fun encode(overlay: Overlay?): List<Any> = when (overlay) {
    null -> emptyList()
    is Overlay.Run -> when (val back = overlay.back) {
        is Overlay.Chat -> listOf("run", overlay.id, "chat") + back.target.fields()
        null, is Overlay.Run -> listOf("run", overlay.id, "")
        else -> listOf("run", overlay.id, TAGS.entries.first { it.value == back }.key)
    }
    is Overlay.Chat -> listOf("chat") + overlay.target.fields()
    is Overlay.CodeSession -> listOf("codesession", overlay.id)
    else -> listOf(TAGS.entries.first { it.value == overlay }.key)
}

private fun decode(saved: List<Any>): Overlay? {
    val tag = saved.firstOrNull() as? String ?: return null
    return when (tag) {
        "chat" -> chatFrom(saved.drop(1))?.let { Overlay.Chat(it) }
        "codesession" -> (saved.getOrNull(1) as? Long)?.let { Overlay.CodeSession(it) }
        "run" -> {
            val id = saved.getOrNull(1) as? Long ?: return null
            val back = when (val tag = saved.getOrNull(2) as? String) {
                "chat" -> chatFrom(saved.drop(3))?.let { Overlay.Chat(it) }
                else -> tag?.let { TAGS[it] }
            }
            Overlay.Run(id, back)
        }
        else -> TAGS[tag]
    }
}

/** Survives rotation and process death. An unknown or damaged value restores to no overlay, never a crash. */
val OverlaySaver: Saver<Overlay?, Any> = listSaver(save = { encode(it) }, restore = { decode(it) })
