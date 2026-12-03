package ng.spectra.app.ui.work

import java.util.Locale

/** Money as she reports it: whole cents at least, and the third decimal when the amount is that small. */
object Money {
    fun usd(value: Double): String {
        val three = String.format(Locale.US, "%.3f", value)
        val trimmed = three.trimEnd('0')
        val text = if (trimmed.substringAfter('.').length < 2) three.substring(0, three.indexOf('.') + 3) else trimmed
        return "$$text"
    }

    fun spentToday(value: Double): String = if (value <= 0.0) "Nothing spent today" else "Spent today: ${usd(value)}"

    /** "$0.012 of $0.50", or that the cost is not known when the server could not price a call. */
    fun runCost(cost: Double?, budget: Double?): String = when {
        cost == null -> "Cost unknown"
        budget == null -> usd(cost)
        else -> "${usd(cost)} of ${usd(budget)}"
    }
}
