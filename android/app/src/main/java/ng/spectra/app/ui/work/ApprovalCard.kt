package ng.spectra.app.ui.work

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.data.ApprovalDto
import ng.spectra.app.ui.components.ButtonKind
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Spectra

/**
 * Something waiting for a yes, with the exact words in front of him. A plan is judged on its own
 * screen (it opens), so its buttons are Go ahead and Open it; an action or a drafted message is
 * approved or rejected right here, and rejecting is final.
 */
@Composable
fun ApprovalCard(
    approval: ApprovalDto,
    busy: Boolean,
    onApprove: () -> Unit,
    onReject: () -> Unit,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit = {},
) {
    val c = Spectra.colors
    val isPlan = approval.kind == "plan"
    val what = when (approval.kind) {
        "plan" -> "THE PLAN"
        "message" -> "WHAT SHE WILL SEND"
        else -> "WHAT SHE WILL DO"
    }
    Column(modifier.fillMaxWidth().spectraCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SText(approval.title, style = Spectra.type.heading, maxLines = 2, overflow = TextOverflow.Ellipsis)
        SText(what, style = Spectra.type.label, color = c.inkSoft)
        // The exact words, set apart so it is clear this is what will happen and not her commentary.
        SText(
            approval.preview,
            Modifier.fillMaxWidth().background(c.ground, Spectra.shapes.small).padding(12.dp),
            style = Spectra.type.bodySmall,
            maxLines = 8,
            overflow = TextOverflow.Ellipsis,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SpectraButton(if (isPlan) "Go ahead" else "Approve", onApprove, Modifier.weight(1f), enabled = !busy)
            SpectraButton(if (isPlan) "Open it" else "Reject", if (isPlan) onOpen else onReject, Modifier.weight(1f), ButtonKind.Secondary, enabled = !busy)
        }
    }
}
