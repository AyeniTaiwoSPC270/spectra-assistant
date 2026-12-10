package ng.spectra.app.ui.me

import androidx.compose.runtime.Composable
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.theme.Spectra

private fun traits(list: List<ng.spectra.app.data.TraitDto>) = list.joinToString(", ") { it.trait }

/** The style guide she designs to and what his picks say he leans towards. To change it, he tells her. */
@Composable
fun TasteSection(ui: TasteUi) {
    val ready = ui as? TasteUi.Ready ?: return
    val c = Spectra.colors
    val taste = ready.taste
    Section("Her sense of your taste") {
        taste.guide?.let { guide ->
            if (guide.palette.isNotEmpty()) SText("Colours: ${guide.palette.joinToString(", ")}", style = Spectra.type.bodySmall)
            if (guide.fonts.isNotEmpty()) SText("Typefaces: ${guide.fonts.joinToString(", ")}", style = Spectra.type.bodySmall)
            if (guide.notes.isNotBlank()) SText(guide.notes, style = Spectra.type.bodySmall)
        }
        if (taste.picks > 0) {
            SText("From ${taste.picks} ${if (taste.picks == 1) "choice" else "choices"} you made:", style = Spectra.type.bodySmall, color = c.inkSoft)
            if (taste.likes.isNotEmpty()) SText("You lean towards ${traits(taste.likes)}.", style = Spectra.type.bodySmall)
            if (taste.dislikes.isNotEmpty()) SText("You tend to pass on ${traits(taste.dislikes)}.", style = Spectra.type.bodySmall)
        }
        SText("To change this, tell her what you like or dislike.", style = Spectra.type.bodySmall, color = c.inkSoft)
    }
}
