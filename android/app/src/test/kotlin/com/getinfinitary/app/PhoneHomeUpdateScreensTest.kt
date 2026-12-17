package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.text
import com.github.takahirom.roborazzi.captureScreenRoboImage
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-14651's plan, part 2 (docs/android.md, "Updating the computer"): the phone checks the first mate's computer for
 * updates beside Update, says when it last checked, keeps the known update when a check fails, and confirms with counts
 * in the open and the names in a closed list (the captain: "this gigantic text blob is bad UX that needs improvement").
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PhoneHomeUpdateScreensTest : PhoneScreenFixture() {
    private val checks = listOf(PhoneContract.homeUpdate, PhoneContract.homeUpdateChecks)

    @Test fun checkSitsBesideUpdateAndSaysWhenItChecked() {
        val now = System.currentTimeMillis()
        val computer = StandInComputer(mapOf(
            PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(fixture(1, checkedAt = now - 3 * 3_600_000L)),
            PhoneRequest.`homeUpdateCheck`.raw to PhoneJson.parse(fixture(1, checkedAt = now)),
        ))
        openRow(computer, checks)
        compose.onNodeWithTag("home-update-status").assertTextEquals("Version 0.7.2-alpha.590 is available. Checked 3h ago.")
        compose.onNodeWithTag("home-update-check").assertIsDisplayed().assertTextEquals("Check for updates")
        compose.onNodeWithTag("home-update").assertIsDisplayed().assertTextEquals("Update Studio")
        picture("home-update-row")
        compose.onNodeWithTag("home-update-check").performClick()
        until { computer.answer(); status() == "Version 0.7.2-alpha.590 is available. Checked just now." }
        assertEquals(1, computer.invokes.count { it["channel"].text == PhoneRequest.`homeUpdateCheck`.raw })
    }

    /** The dark theme draws the same row: Check for updates beside a primary Update, under when the computer last checked. */
    @Test fun theRowReadsTheSameInTheDarkTheme() {
        val computer = StandInComputer(mapOf(PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(fixture(1, checkedAt = System.currentTimeMillis() - 3 * 3_600_000L))))
        openRow(computer, checks, dark = true)
        compose.onNodeWithTag("home-update-status").assertTextEquals("Version 0.7.2-alpha.590 is available. Checked 3h ago.")
        compose.onNodeWithTag("home-update-check").assertIsDisplayed()
        picture("home-update-row-dark")
    }

    @Test fun aFailedCheckKeepsTheKnownUpdate() {
        val answer = PhoneJson.parse(fixture(1, checkedAt = System.currentTimeMillis() - 3 * 3_600_000L))
        // The release source did not answer: the computer's answer to the check is no newer than the one before.
        val computer = StandInComputer(mapOf(PhoneRequest.`homeUpdate`.raw to answer, PhoneRequest.`homeUpdateCheck`.raw to answer))
        openRow(computer, checks)
        compose.onNodeWithTag("home-update-check").performClick()
        until { computer.answer(); status() == "Updates could not be checked on Studio. Version 0.7.2-alpha.590 is still available." }
        compose.onNodeWithTag("home-update").assertIsDisplayed()
        picture("home-update-check-failed")
    }

    @Test fun anOlderComputerShowsNoCheck() {
        val computer = StandInComputer(mapOf(PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(fixture(1, checkedAt = null))))
        openRow(computer, listOf(PhoneContract.homeUpdate))
        compose.onNodeWithTag("home-update-status").assertTextEquals(
            "Version 0.7.2-alpha.590 is available, from Studio's own check every 4 hours. Checking from here works once Studio runs a newer Infinitary.",
        )
        compose.onNodeWithTag("home-update-check").assertDoesNotExist()
        compose.onNodeWithTag("home-update").assertIsDisplayed()
        picture("home-update-older-computer")
    }

    /** The line under the message box, shown while the phone reads across a version split, uses the row's words. */
    @Test fun theLineUnderTheMessageBoxSaysTheSame() {
        val computer = StandInComputer(mapOf(PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(fixture(1, checkedAt = System.currentTimeMillis() - 3 * 3_600_000L))))
        inReach(computer, changes = checks, access = "read")
        until { computer.answer(); compose.onAllNodesWithTag("home-update-line").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("home-update-line").assertTextEquals("Version 0.7.2-alpha.590 is available. Checked 3h ago.")
        compose.onNodeWithTag("home-update-check").assertDoesNotExist()
        picture("home-update-line-offered")
    }

    /**
     * The captain's choice on the saving line (review of this change): while the computer saves work, the row and the
     * line under the message box count the tasks it waits on, and the row keeps their names closed under Running tasks.
     */
    @Test fun whileSavingTheRowCountsTheTasksAndKeepsTheirNamesClosed() {
        val saving = fixture(3, checkedAt = null).replace(""""step":"offered","waitingFor":[]""", """"step":"saving","waitingFor":${RUNNING_TASKS.take(3).joinToString(",", "[", "]") { PhoneJson.write(kotlinx.serialization.json.JsonPrimitive(it)) }}""")
        val computer = StandInComputer(mapOf(PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(saving)))
        inReach(computer, changes = listOf(PhoneContract.homeUpdate))
        until { computer.answer(); compose.onAllNodesWithTag("home-update-line").fetchSemanticsNodes().isNotEmpty() }
        val counted = "Saving work on Studio. Waiting for 3 running tasks to finish what they are running."
        compose.onNodeWithTag("home-update-line").assertTextEquals(counted)
        picture("home-update-saving-line")
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").performClick()
        until { computer.answer(); status() == counted }
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("home-update-later"))
        compose.onNodeWithText(RUNNING_TASKS[0]).assertDoesNotExist()
        picture("home-update-saving-row")
        compose.onNodeWithTag("home-update-stops-toggle").assertTextEquals("Running tasks (3)").performClick()
        compose.onNodeWithTag("home-update-stops-list").assertIsDisplayed()
        compose.onNodeWithText(RUNNING_TASKS[0]).assertExists()
        picture("home-update-saving-row-open")
        val list = compose.onNodeWithTag("home-update-stops-list").fetchSemanticsNode().boundsInRoot
        // The line under the message box keeps its own Update later while the computer saves.
        val later = compose.onNode(hasTestTag("home-update-later") and hasAnyAncestor(hasTestTag("settings-sheet"))).fetchSemanticsNode().boundsInRoot
        assertTrue("Update later sits under the open list", later.top >= list.bottom)
    }

    @Test fun confirmationWithNoRunningTask() {
        confirmation(0, "No crewmate is running work there now.")
        compose.onNodeWithTag("home-update-stops-toggle").assertDoesNotExist()
    }

    @Test fun confirmationWithOneRunningTask() =
        confirmation(1, "1 running task finishes what it is running, for up to 2 minutes, then carries on after the restart.", "4 background jobs stop at the restart.")

    @Test fun confirmationWithThreeRunningTasks() =
        confirmation(3, "3 running tasks finish what they are running, for up to 2 minutes, then carry on after the restart.", "7 background jobs stop at the restart.")

    @Test fun confirmationWithTwentyFiveRunningTasks() {
        confirmation(25, "25 running tasks finish what they are running, for up to 2 minutes, then carry on after the restart.", "7 background jobs stop at the restart.")
        compose.onNodeWithTag("home-update-stops-list").assertDoesNotExist()
        compose.onNodeWithTag("home-update-stops-toggle").assertTextEquals("What stops (27)").performClick()
        compose.onNodeWithTag("home-update-stops-list").assertIsDisplayed()
        // The names scroll inside a box no taller than 200dp, so the buttons stay right under the question.
        val box = compose.onNodeWithTag("home-update-stops-list").fetchSemanticsNode().size.height
        assertTrue(box <= 200 * context.resources.displayMetrics.density + 1)
        compose.onNodeWithTag("home-update-confirm").assertIsDisplayed()
        screen("home-update-confirm-25-open")
    }

    private fun confirmation(count: Int, vararg counted: String) {
        val computer = StandInComputer(mapOf(PhoneRequest.`homeUpdate`.raw to PhoneJson.parse(fixture(count, checkedAt = null))))
        openRow(computer, listOf(PhoneContract.homeUpdate))
        compose.onNodeWithTag("home-update").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("home-update-confirm").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("home-update-confirm-title").assertTextEquals("Update Studio to 0.7.2-alpha.590?")
        val lines = compose.onAllNodesWithTag("home-update-stops-line").fetchSemanticsNodes().map { node ->
            node.config.getOrNull(SemanticsProperties.Text).orEmpty().joinToString("") { it.text }.removePrefix("•")
        }
        assertEquals(
            counted.toList() + listOf(
                "MacBook Pro and Studio PC follow by themselves after.",
                "If the new version does not start, someone needs to be at Studio. It cannot be undone from here.",
            ),
            lines,
        )
        compose.onNodeWithTag("home-update-not-now").assertIsDisplayed()
        screen("home-update-confirm-$count")
    }

    private fun openRow(computer: StandInComputer, changes: List<String>, dark: Boolean = false) {
        inReach(computer, changes = changes, dark = dark)
        compose.onNodeWithTag("settings-button").performClick()
        compose.onNodeWithTag("settings-computer").performClick()
        until { computer.answer(); compose.onAllNodesWithTag("home-update").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("settings-sheet").performScrollToNode(hasTestTag("home-update"))
    }

    private fun status(): String = compose.onAllNodesWithTag("home-update-status").fetchSemanticsNodes().firstOrNull()
        ?.config?.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }.orEmpty()

    /** The confirmation is a dialog in its own window, which only a picture of the whole screen holds. */
    private fun screen(name: String) {
        compose.waitForIdle()
        captureScreenRoboImage(File("build/outputs/roborazzi", "$name.png").path)
    }

    /**
     * The computer's answer as src/shared/homeUpdate.ts shapes it: a newer version offered, `count` running tasks whose
     * work finishes first, background jobs of the first two, and two computers that follow by themselves.
     */
    private fun fixture(count: Int, checkedAt: Long?): String {
        val tasks = RUNNING_TASKS.take(count)
        val jobsBy = listOfNotNull(tasks.getOrNull(0)?.let { it to 4 }, tasks.getOrNull(1)?.let { it to 3 })
        val quoted = { text: String -> PhoneJson.write(kotlinx.serialization.json.JsonPrimitive(text)) }
        return """{"version":"0.7.2-alpha.585","channel":"alpha","offered":"0.7.2-alpha.590","step":"offered","waitingFor":[],"problem":null,""" +
            """"stops":{"tasks":[${tasks.joinToString(",") { quoted(it) }}],"jobs":${jobsBy.sumOf { it.second }},""" +
            """"jobsBy":[${jobsBy.joinToString(",") { """{"task":${quoted(it.first)},"jobs":${it.second}}""" }}]},""" +
            (if (checkedAt == null) "" else """"checkedAt":$checkedAt,""") +
            """"followers":[{"id":"device-macbook","name":"MacBook Pro","version":"0.7.2-alpha.585","step":"same"},{"id":"device-studio","name":"Studio PC","version":"0.7.2-alpha.585","step":"away"}]}"""
    }

    private companion object {
        /** Running tasks' titles as a busy first mate's computer lists them. */
        val RUNNING_TASKS = listOf(
            "Add in-app reporting for generated content on phones",
            "Repo rule: a private benchmark sitting on the builds, all tests",
            "Let every integration take several accounts",
            "Fit an approval card's five actions without wrapping labels",
            "Capture the installer picture in the signed installer check",
            "Open a shared card on the web, vote and leave notes",
            "Show confirm dialogs to the captain in a task's browser",
            "A journey's app leaves its dns-sd announcement running on close",
            "App change: approved work that cannot start says why and retries",
            "App change: task moves finish, and a failed one is told",
            "App change: computer list changes reach crew as a message",
            "Picture tool drops after a reopen and restarts Claude crew",
            "Keep app and phone card frames from reaching out through WebRTC",
            "App change: Automatic follows the hours in your directions",
            "App change: a computer stays awake while it runs your work",
            "Runbooks from a project's .infinitary folder",
            "Protected runs: check says what runs from a copy",
            "Crew git reaches code hosts only through the app",
            "App change: ambient list foot shows a sliver of a third line",
            "App change: directions read the risk radar for care and merging",
            "Add six journey request rows for this week's late journeys",
            "Move cards skip work a direction or keep already answers",
            "App change: offer Merge anyway on a batched change",
            "Review: Connect X from Settings → Integrations",
            "Fix the footer",
        )
    }
}
