package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.graphics.PixelMap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.LayoutDirection
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlin.math.abs
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17305: in Arabic the crew summary set a crewmate's English lines right to left, so a sentence's full stop stood
 * before its first word. As on the iPhone, English words read left to right with their punctuation at their end, and
 * every line still begins at the side the app's language reads from.
 *
 * These read the drawn pixels: the text layout Compose's semantics hand a test takes an unset direction from the words
 * themselves, so it reads right where the screen draws them wrong.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CrewSummaryOwnDirectionTest(language: String, private val direction: LayoutDirection) : PhoneScreenFixture() {
    // Set as the test is made, before the Compose rule opens its window.
    init {
        RuntimeEnvironment.setQualifiers("+$language")
    }

    private val recorded by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }

    @Test fun whatACrewmateIsDoingNowEndsInItsFullStop() {
        summary(row("waiting for its checks"), "crew-summary-now")
        val now = drawn(compose.onNodeWithTag("crew-summary-now", useUnmergedTree = true))
        assertEquals("the ends of \"Drawing the sheet's fact strip.\" with a dot", listOf("right"), now.lines.map(now::dottedEnds).single())
    }

    @Test fun aTitleOverTwoLinesEndsInItsQuestionMarkAndBeginsAtTheAppsSide() {
        summary(row("waiting for its checks", "title" to JsonPrimitive("Why does the crew summary cut the pull request's number?")), "crew-summary-now")
        val title = drawn(compose.onNodeWithTag("crew-summary-task", useUnmergedTree = true))
        assertEquals("the ends of each of the title's lines with a dot", listOf(emptyList(), listOf("right")), title.lines.map(title::dottedEnds))
        for (line in title.lines) assertBeside(if (direction == LayoutDirection.Rtl) title.roomAtRight(line) else title.roomAtLeft(line))
    }

    @Test fun aLongPlansEndLabelsStayAtTheEndsOfItsLine() {
        summary(row("a long plan, clipped"), "crew-summary-plan-dots")
        // The unmerged tree keeps the labels, whose semantics the dots clear, in the plan's own order.
        val labels = compose.onAllNodes(hasAnyAncestor(hasTestTag("crew-summary-plan-dots")) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true)
        labels.assertCountEquals(12)
        val ends = listOf(labels[0], labels[11])
        assertEquals("the lines each end label takes", listOf(1, 1), ends.map(::linesLaid))
        val (left, right) = ends.map(::drawn).let { if (direction == LayoutDirection.Rtl) it.reversed() else it }
        assertBeside(left.roomAtLeft(left.whole))
        assertBeside(right.roomAtRight(right.whole))
    }

    private fun row(name: String, vararg changes: Pair<String, JsonElement>) =
        JsonObject(recorded.single { it["name"].text == name }["row"]!!.jsonObject + ("waitingCardId" to JsonNull) + changes)

    /** The summary of `task`, once the record's own read of it has answered and `tag` shows. */
    private fun summary(task: JsonObject, tag: String) {
        val computer = StandInComputer(mapOf(PhoneRequest.`detail`.raw to task))
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", decoding = Dispatchers.Main)
        val shown = PhoneTask.read(task)
        compose.setContent { PhoneLook(dark = false) { CrewSummary(session, shown, listOf(shown), show = {}, open = {}) } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(); session.reach.value == PhoneReach.InReach }
        until { computer.answer(); showing(tag) }
        repeat(5) { computer.answer(); compose.waitForIdle() }
    }

    private fun linesLaid(words: SemanticsNodeInteraction): Int {
        val laid = mutableListOf<TextLayoutResult>()
        words.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(laid)
        return laid.single().lineCount
    }

    private fun drawn(words: SemanticsNodeInteraction): DrawnWords {
        assertEquals("the summary's reading direction", direction, words.fetchSemanticsNode().layoutInfo.layoutDirection)
        return DrawnWords(words.captureToImage().toPixelMap(), dot = 4 * context.resources.displayMetrics.density)
    }

    /** Beside a side but for the letters' own margins, which are under 2 dp at these sizes. */
    private fun assertBeside(room: Int) =
        assertTrue("$room px between the line and its side", room <= 2 * context.resources.displayMetrics.density)

    /** A text as its pixels show it. Its first pixel, over the first letter's top, is its surface; `dot` is taller than a full stop and shorter than a letter. */
    private class DrawnWords(private val pixels: PixelMap, private val dot: Float) {
        private val all = (0 until pixels.width).flatMap { x -> (0 until pixels.height).map { y -> far(x, y) } }.max()

        /** The rows of pixels each line of English words takes, from the top. In Arabic a letter's dots and hamza stand in rows of their own, so one line is several of these. */
        val lines = runs(0 until pixels.height) { y -> (0 until pixels.width).any { x -> ink(x, y) } }

        /** The rows of pixels the whole text takes, in any script. */
        val whole = lines.first().first..lines.last().last

        fun roomAtLeft(line: IntRange) = letters(line).first().first

        fun roomAtRight(line: IntRange) = pixels.width - 1 - letters(line).last().last

        /** The ends of a line whose outermost character stands on a dot, as a full stop and a question mark do. */
        fun dottedEnds(line: IntRange) = listOf("left" to letters(line).first(), "right" to letters(line).last()).filter { (_, letter) ->
            runs(line) { y -> letter.any { x -> ink(x, y) } }.last().count() <= dot
        }.map { it.first }

        /** The columns each character takes, from the left. */
        private fun letters(line: IntRange) = runs(0 until pixels.width) { x -> line.any { y -> ink(x, y) } }

        private fun ink(x: Int, y: Int) = far(x, y) * 2 >= all

        private fun far(x: Int, y: Int): Float {
            val seen = pixels[x, y]
            val surface = pixels[0, 0]
            return maxOf(abs(seen.red - surface.red), abs(seen.green - surface.green), abs(seen.blue - surface.blue), abs(seen.alpha - surface.alpha))
        }

        private fun runs(within: IntRange, holds: (Int) -> Boolean): List<IntRange> {
            val found = mutableListOf<IntRange>()
            for (at in within) if (holds(at)) {
                if (found.lastOrNull()?.last == at - 1) found[found.lastIndex] = found.last().first..at else found += at..at
            }
            return found
        }
    }

    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun directions(): List<Array<Any>> = listOf(arrayOf("en", LayoutDirection.Ltr), arrayOf("ar", LayoutDirection.Rtl))
    }
}
