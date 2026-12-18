package com.getinfinitary.kit

import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * INF-14554's plan gives each connected account Use on; a computer sends a waiting rule's stop reason and each
 * integration row's Use on only to a phone whose hello lists the change, so the phone's Automation page can name
 * Use on for a rule it keeps out instead of asking to reconnect.
 */
class PhoneIntegrationUseOnHelloTest {
    private val mac = JoinedMac(listOf("192.168.1.20:47623"), "a".repeat(43), "phone-1", "Studio")

    @Before fun words() = EnglishWords.use()

    private fun TestScope.session(computer: StandInComputer) = PhoneSession(
        mac = mac,
        dialer = { computer },
        scope = backgroundScope,
        appVersion = "1.0.0",
        now = { testScheduler.currentTime },
        wall = { testScheduler.currentTime },
        random = { 1.0 },
        decoding = StandardTestDispatcher(testScheduler),
    )

    @Test fun theHelloListsUseOnSoARuleArrivesWithItsStopReason() = runTest {
        val computer = StandInComputer()
        val session = session(computer)
        session.start(); runCurrent()
        val hello = computer.sent.first { it["t"].text == "hello" }
        assertTrue(
            "The hello lists integration-use-on, or the computer leaves stoppedBy out of the phone's rules",
            hello["changes"].list.any { it.text == "integration-use-on" },
        )
        session.stop(); runCurrent()
    }
}
