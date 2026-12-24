package com.getinfinitary.app

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import com.getinfinitary.kit.PhoneReach
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.PhoneSession
import com.getinfinitary.kit.PhoneTask
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.ParameterizedRobolectricTestRunner.Parameters
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Evidence only, on a short-lived check branch: a plan's counts in Arabic, in two regions, and in English.
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class ZzPlanDigitsPicturesTest(private val region: String) : PhoneScreenFixture() {
    init { RuntimeEnvironment.setQualifiers("+$region") }

    private val recorded by lazy { StandInComputer.recorded("PhoneTaskFacts.generated.json")["cases"].list }
    private val row by lazy { JsonObject(recorded.single { it["name"].text == "a long plan, folded and clipped" }["row"]!!.jsonObject + ("waitingCardId" to JsonNull)) }

    @Test fun light() = summary(false)
    @Test fun dark() = summary(true)

    private class Own(val title: String, val said: String, val steps: String)

    private val own = mapOf(
        "en" to Own("Show the checks on the phone", "Drawing the summary's card.", "Survey Layout Card Colors Words Pictures Tests Notes Push Review"),
        "ar" to Own("عرض الفحوصات على الهاتف", "يرسم بطاقة الملخص.", "استبيان الشاشة البطاقة الألوان النصوص الصور الاختبار الملاحظات الرفع المراجعة"),
    )

    /** The recorded plan with the steps its line shows on their own named in the reader's language, two minutes old. */
    private fun named(own: Own): JsonObject {
        val shown = listOf(3) + (8..16)
        val steps = shown.zip(own.steps.split(" ")).toMap()
        val plan = row["plan"]!!.jsonObject
        val at = JsonPrimitive(System.currentTimeMillis() - 130_000)
        val items = plan["items"].list.mapIndexed { index, item ->
            steps[index]?.let { JsonObject(item.jsonObject + mapOf("short" to JsonPrimitive(it), "label" to JsonPrimitive(it))) as JsonElement } ?: item
        }
        return JsonObject(row + mapOf(
            "title" to JsonPrimitive(own.title), "plan" to JsonObject(plan + mapOf("items" to JsonArray(items), "at" to at)),
            "said" to JsonObject(row["said"]!!.jsonObject + mapOf("text" to JsonPrimitive(own.said), "at" to at)),
        ))
    }

    private fun summary(dark: Boolean) {
        val task = named(own.getValue(region.take(2)))
        val board = StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list.first()["board"]!!
        val computer = StandInComputer(mapOf(PhoneRequest.`detail`.raw to task, PhoneRequest.`board`.raw to board))
        val session = PhoneSession(mac, { computer }, scope, "1.0.0", decoding = Dispatchers.Main)
        val shown = PhoneTask.read(task)
        compose.setContent { PhoneLook(dark = dark) {
            Box(Modifier.background(LocalPalette.current.panel)) { CrewSummary(session, shown, listOf(shown), show = {}, open = {}) }
        } }
        session.start()
        until { computer.sent.isNotEmpty() }
        computer.welcome(seq = 0, catchUp = "reload")
        until { computer.answer(); session.reach.value == PhoneReach.InReach }
        until { computer.answer(); showing("crew-summary-plan-dots") && showing("crew-summary-project") }
        repeat(5) { computer.answer(); compose.waitForIdle() }
        picture("zz-digits-$region" + if (dark) "-dark" else "")
    }

    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun regions(): List<Array<Any>> = listOf(arrayOf("ar-rEG"), arrayOf("ar-rAE"), arrayOf("en-rUS"))
    }
}
