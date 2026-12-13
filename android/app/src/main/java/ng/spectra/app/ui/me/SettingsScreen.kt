package ng.spectra.app.ui.me

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.chats.Glyph
import ng.spectra.app.ui.chats.GlyphIcon
import ng.spectra.app.ui.components.CardColumn
import ng.spectra.app.ui.components.ScreenBar
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.pressable
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** The pages of Settings, in the order the list shows them. [line] is the one sentence under the name in the list. */
enum class SettingsPage(val title: String, val line: String) {
    Account("Account", "Your name, this phone and unpairing"),
    Usage("Usage", "Tokens and spend for each model"),
    Appearance("Appearance", "Light, dark or follow the phone"),
    Notifications("Notifications", "Whether she may message you first"),
    Voice("Voice", "Talking to her and having replies read aloud"),
    Capabilities("Capabilities", "What she can reach and what she asks before doing"),
    Privacy("Privacy and memory", "What she remembers, and incognito chats"),
    Connections("Connections", "Where she messages you first, and connected apps"),
}

/** The list of pages, or one page with a Back that returns to the list. The body of a page is [content]. */
@Composable
fun SettingsScreen(
    page: SettingsPage?,
    onPage: (SettingsPage?) -> Unit,
    onBack: () -> Unit,
    onOpenPersonality: () -> Unit,
    onOpenCode: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable (SettingsPage) -> Unit,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            ScreenBar(page?.title ?: "Settings", CharState.Idle, onBack = { if (page != null) onPage(null) else onBack() })
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = Space.gutter, end = Space.gutter, top = 8.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (page == null) {
                    CardColumn(spacing = 0.dp, padding = 4.dp) {
                        SettingsPage.entries.forEach { entry -> PageRow(entry.title, entry.line) { onPage(entry) } }
                    }
                    CardColumn(spacing = 0.dp, padding = 4.dp) {
                        PageRow("Personality", "How she is, and the standing instructions you gave her", onOpenPersonality)
                        PageRow("Code", "Coding sessions she runs in your repositories", onOpenCode)
                    }
                } else {
                    content(page)
                }
            }
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun PageRow(title: String, line: String, onClick: () -> Unit) {
    val c = Spectra.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .pressable(onClick, Role.Button)
            .semantics { contentDescription = "$title. $line" }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            SText(title, style = Spectra.type.body)
            SText(line, style = Spectra.type.bodySmall, color = c.inkSoft)
        }
        Box(Modifier.padding(end = 4.dp)) { GlyphIcon(Glyph.Forward, c.inkSoft, size = 18.dp) }
    }
}
