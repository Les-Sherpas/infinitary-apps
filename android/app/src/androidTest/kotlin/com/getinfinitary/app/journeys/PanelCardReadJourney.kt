package com.getinfinitary.app.journeys

import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A panel's card on Home reaches accessibility whole each time its page is made (docs/android.md, "Panels"), so the Show
 * button drawn on it is there for TalkBack (INF-17590, after `PanelFilesJourney` lost it twice). Android System WebView
 * 133 at times kept the panel's document as it was first read, still empty, and the card then read as its title alone.
 * An Android-only part, on the tablet, whose emulator lost the button in 26 of 60 such reads where the compact one lost
 * it in 3 of 60: the iPhone's web view keeps no such copies.
 */
@RunWith(AndroidJUnit4::class)
class PanelCardReadJourney : TalkJourney() {
    @Test fun eachPanelCardReadsWholeEveryTime() {
        launchJoined()
        val show = "Show ${home("panel-reports-seed").getString("name")}"
        requireVisible(By.res(tabRes("panels")), "the Panels tab", 30_000)
        pressCtrl(KeyEvent.KEYCODE_4)
        requireWordsOnPage("Show", "The panel draws its Show", 60_000)

        val missed = mutableListOf<String>()
        fun read(page: String) {
            if (soon(READ_MS) { allWords().any { it.first == show } }) return
            missed += page
            picture("panel-card-unread-${missed.size}")
        }
        repeat(ROUNDS) { round ->
            tap(By.res("panel-button-phone-reports-shelf"), 20_000)
            requireVisible(By.res("panel-card-phone-reports-shelf"), "the panel's card on Home", 20_000)
            read("round $round: as the card opened")
            // Android makes the window, and the card's page in it, again for each new look.
            night(true)
            read("round $round: in dark")
            night(false)
            read("round $round: back in light")
            tap(By.res("panel-card-hide"), 20_000)
            requireThat(waitForGone(By.res("panel-card-phone-reports-shelf")), "The panel's card never left Home")
        }
        requireThat(missed.isEmpty(), "The panel's card was on screen but \"$show\" never reached accessibility:\n${missed.joinToString("\n")}")
    }

    private companion object {
        const val ROUNDS = 6

        /** A card read whole did so within 5 s of its page being made; a missed one never came back in 60 s. */
        const val READ_MS = 10_000L
    }
}
