package ng.spectra.app.ui.me

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import ng.spectra.app.data.Power
import ng.spectra.app.ui.components.SpectraSwitch
import ng.spectra.app.ui.components.TextAction
import ng.spectra.app.ui.theme.Spectra

/**
 * One switch per thing she may reach on this phone. The status line says in words whether it is
 * off, on, or on but missing what Android needs; a missing permission also gets a Fix button, so
 * the state never depends on colour.
 */
@Composable
fun PowerRows(rows: List<MeViewModel.PowerRow>, onPower: (Power, Boolean) -> Unit, onFix: (Power) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier) {
        rows.forEach { row ->
            SpectraSwitch(row.power.label, row.on, { onPower(row.power, it) }, description = row.status)
            if (row.blocked) {
                Row {
                    TextAction("Fix", { onFix(row.power) }, Modifier.semantics { contentDescription = "Fix ${row.power.label}" }, color = Spectra.colors.needs)
                }
            }
        }
    }
}
