package ng.spectra.app.ui.work

import org.junit.Assert.assertEquals
import org.junit.Test

class MoneyTest {
    @Test
    fun smallAmountsKeepTheirThirdDecimalAndBiggerOnesKeepWholeCents() {
        assertEquals("$0.012", Money.usd(0.012))
        assertEquals("$0.50", Money.usd(0.5))
        assertEquals("$1.00", Money.usd(1.0))
        assertEquals("$0.00", Money.usd(0.0))
        assertEquals("$12.34", Money.usd(12.34))
    }

    @Test
    fun todaysSpendSaysNothingWhenThereWasNone() {
        assertEquals("Nothing spent today", Money.spentToday(0.0))
        assertEquals("Spent today: $0.04", Money.spentToday(0.04))
    }

    @Test
    fun aRunCostSaysWhenItIsNotKnown() {
        assertEquals("$0.012 of $0.50", Money.runCost(0.012, 0.5))
        assertEquals("$0.012", Money.runCost(0.012, null))
        assertEquals("Cost unknown", Money.runCost(null, 0.5))
    }
}
