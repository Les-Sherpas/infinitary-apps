package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * When the shown card leaves Home's row, an unread card comes up first (docs/android.md, "Home"). The bug: the cards-new
 * journey's third round opened on its second new card on the compact emulator, since the row shrank under its last card
 * and its cards were replaced before it composed again, and the composition that first had the shrunken row recorded the
 * card at the last card's old place, where none stood. Data: the journey's card titles (tests/helpers/phoneNewCards.ts)
 * on the iPhone kit's Home fixture chart card.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CardRowDepartureTest : PhoneScreenFixture() {
    private val window get() = (compose as AndroidComposeTestRule<*, *>).activity.window.decorView
    private val chart = StandInComputer.home.list[0]
    private var seq = 0

    /** One round of the cards-new journey's four cards, each new on the computer. */
    private fun round(round: Int) = listOf("Alpha tide note", "Bravo crane note", "Charlie fees note", "Delta pilot note")
        .mapIndexed { index, title ->
            val id = "new-cards-$round-${index + 1}"
            JsonObject(chart.jsonObject + mapOf(
                "id" to JsonPrimitive(id), "title" to JsonPrimitive("$title $round"), "lifecycleId" to JsonPrimitive("life-$id"),
                "offerId" to JsonPrimitive("offer-$id"), "currentUpdateId" to JsonPrimitive("update-$id"),
            ))
        }

    /** The computer's stack as it changes, held until the session has it; the row composes only as the test's clock says. */
    private fun restack(computer: StandInComputer, session: PhoneSession, cards: List<JsonElement>) {
        val ids = cards.map { it["id"].text }
        computer.frame("t" to "push", "seq" to ++seq, "channel" to "inf:cards", "payload" to JsonArray(cards))
        until { computer.answer(JsonArray(cards)); session.cards.value.map { it.id } == ids }
    }

    private fun position(position: Int, total: Int) = PhoneMessages.`phoneCardsPagerPosition`(`position` = "$position", `total` = "$total")

    private fun count() = compose.onNodeWithTag("card-pager-count").fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    @Test fun theFirstNewCardComesUpWhenNewCardsReplaceARowThatJustShrank() {
        val computer = StandInComputer()
        val earlier = round(2)
        val session = inReach(computer, cards = JsonArray(earlier))
        // inReach can return in the same main looper turn that gave the session its cards, before Compose has drawn the
        // row; a chord pressed then finds no row to turn and is lost, so the row is read on its first card first.
        compose.onNodeWithTag("card-pager-count").assertTextEquals(position(1, 4))
        // Ctrl+Shift+[ goes round from the first card to the last, where the journey's walk leaves the row.
        press(window, KeyEvent.KEYCODE_LEFT_BRACKET, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
        compose.onNodeWithTag("card-pager-count").assertTextEquals(position(4, 4))

        compose.mainClock.autoAdvance = false
        restack(computer, session, earlier.drop(2))
        assertTrue("The row composed again with the first two cards closed", frames(10) { count() != position(4, 4) })
        // The pager measures the last card's new place, and the row does not compose again until the clock moves.
        compose.waitForIdle()
        restack(computer, session, round(3))
        compose.mainClock.autoAdvance = true
        compose.waitForIdle()

        compose.onNodeWithTag("card-pager-count").assertTextEquals(position(1, 4))
        compose.onNode(hasTestTag("card-title") and hasText("Alpha tide note 3")).assertIsDisplayed()
    }
}
