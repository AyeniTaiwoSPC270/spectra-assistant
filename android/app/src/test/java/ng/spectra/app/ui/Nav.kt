package ng.spectra.app.ui

import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick

/**
 * Getting around the drawer shell the way a person does. A chat and the New chat screen have a menu button; Today and
 * Tasks have a slim bar with "Menu". Each helper opens the drawer and taps what it holds.
 */
internal fun ComposeContentTestRule.openMenu() {
    if (onAllNodesWithContentDescription("Open menu").fetchSemanticsNodes().isNotEmpty()) {
        onNodeWithContentDescription("Open menu").performClick()
    } else {
        onNodeWithText("Menu").performClick()
    }
    waitForIdle()
}

internal fun ComposeContentTestRule.goToday() {
    openMenu()
    onNodeWithText("Today").performClick()
    waitForIdle()
}

internal fun ComposeContentTestRule.goTasks() {
    openMenu()
    onNodeWithText("Tasks").performClick()
    waitForIdle()
}

/** The shared Main chat, from the history in the drawer. */
internal fun ComposeContentTestRule.openMain() {
    openMenu()
    onNodeWithContentDescription("Chat: Main").performClick()
    waitForIdle()
}

internal fun ComposeContentTestRule.openSettings() {
    openMenu()
    onNodeWithContentDescription("Settings").performClick()
    waitForIdle()
}

/** A page in the Settings list: its row says "Title. one line about it". */
internal fun ComposeContentTestRule.settingsPage(title: String) {
    onNode(hasContentDescription("$title. ", substring = true)).performClick()
    waitForIdle()
}
