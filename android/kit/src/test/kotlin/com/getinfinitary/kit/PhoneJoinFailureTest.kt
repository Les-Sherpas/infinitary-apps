package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.net.ServerSocket
import java.security.PrivateKey
import java.security.cert.X509Certificate

/**
 * Outside request #2117: a join that fails inside the phone says so, and only a computer no route reaches reads as out
 * of reach. Each case runs a real join through `PinnedTransport` and reads the words `PhoneHome.join` shows.
 */
class PhoneJoinFailureTest {
    private val computer = HeldCertificate.Builder().ecdsa256().commonName("computer").build()
    private val held = HeldCertificate.Builder().ecdsa256().commonName("phone").build()
    private val code = "c".repeat(43)
    private lateinit var server: MockWebServer

    private class Phone(private val held: HeldCertificate, private val keyFails: Boolean) : PhoneIdentity {
        override val privateKey: PrivateKey get() = if (keyFails) throw IllegalStateException("keystore refused") else held.keyPair.private
        override val certificate: X509Certificate get() = if (keyFails) throw IllegalStateException("keystore refused") else held.certificate
    }

    @Before fun open() {
        EnglishWords.use()
        server = MockWebServer()
        val tls = HandshakeCertificates.Builder().heldCertificate(computer).addTrustedCertificate(held.certificate).build()
        server.useHttps(tls.sslSocketFactory())
        server.requireClientAuth()
        server.start()
    }

    @After fun close() = server.close()

    private fun link(port: Int) =
        JoinLink.parse("infinitary://join?as=view&at=127.0.0.1:$port&key=${PhonePin.of(computer.certificate)}&code=$code")

    private fun joinWords(link: JoinLink, phone: PhoneIdentity): String = runBlocking {
        val transport = PinnedTransport(link.pin, phone, PinnedTransport.Purpose.Pairing)
        try {
            transport.pair(link, "Pixel")
            "joined"
        } catch (error: Exception) {
            PhoneJoinFailure.words(error)
        } finally {
            transport.close()
        }
    }

    @Test fun thePhonesOwnKeyFailingWhileTheComputerAnswersSaysThePhoneCouldNotFinish() {
        server.enqueue(MockResponse.Builder().code(426).build())
        assertEquals(
            "This phone could not finish joining. Try again with a new link from Devices on your computer.",
            joinWords(link(server.port), Phone(held, keyFails = true)),
        )
    }

    @Test fun aRouteNothingAnswersStillReadsAsOutOfReach() {
        val closed = ServerSocket(0).use { it.localPort }
        assertEquals(
            "Your computer is out of reach. Check that Infinitary is open and both devices share a network.",
            joinWords(link(closed), Phone(held, keyFails = false)),
        )
    }
}
