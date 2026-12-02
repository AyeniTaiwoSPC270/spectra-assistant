package ng.spectra.app.ui.pair

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.Lines
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun PairScreen(
    state: PairViewModel.State,
    onAddress: (String) -> Unit,
    onCode: (String) -> Unit,
    onSubmit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        SpectrumBar(Modifier.align(Alignment.TopCenter))
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.gutter, vertical = Space.s32),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Spectre(CharState.Idle, 96.dp)
            SText("Pair with Spectra", style = Spectra.type.display)
            SText(Lines.PAIR_INTRO, color = c.inkSoft)
            SpectraTextField(
                value = state.address,
                onValueChange = onAddress,
                label = "Server address",
                placeholder = "100.98.84.88",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
            )
            SpectraTextField(
                value = state.code,
                onValueChange = onCode,
                label = "Code",
                placeholder = "ABCD-EFGH",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Done),
            )
            state.error?.let { message ->
                // Text stays in ink, with the stuck face beside it: colour alone never carries an error.
                Row(
                    Modifier.fillMaxWidth().spectraCard(Spectra.shapes.medium).padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Spectre(CharState.Oops, 40.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                }
            }
            SpectraButton(if (state.busy) "Pairing" else "Pair", onSubmit, Modifier.fillMaxWidth(), enabled = !state.busy)
        }
    }
}
