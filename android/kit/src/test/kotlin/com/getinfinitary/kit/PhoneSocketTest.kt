package com.getinfinitary.kit

import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger

/**
 * `written` on a real socket (docs/live-voice.md, "From a phone"): a call counts the speech still waiting to leave the
 * phone by it, so it returns at once on a network that takes the bytes and waits on one that does not.
 */
class PhoneSocketTest {
    private val server = MockWebServer()
    private val client = OkHttpClient()
    private val reads = CountDownLatch(1)
    private val heard = AtomicInteger()

    @After fun close() {
        reads.countDown()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
        server.close()
    }

    /** A socket to a computer that stops reading at the message "stall" until `reads` opens. */
    private suspend fun socket(): OkHttpPhoneSocket {
        server.enqueue(MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text == "stall") reads.await()
                heard.incrementAndGet()
            }
        }).build())
        server.start()
        val socket = OkHttpPhoneSocket(PhoneContract.maxFrameBytes)
        socket.attach(client.newWebSocket(Request.Builder().url(server.url("/")).build(), socket.listener))
        socket.opened()
        return socket
    }

    @Test fun writtenWaitsWhileTheNetworkTakesNothingAndReturnsOnceItDoes() = runBlocking {
        val socket = socket()
        // Wider than one byte a character, since OkHttp counts what waits in UTF-8 bytes.
        socket.send("é".repeat(1_000))
        withTimeout(20_000) { socket.written() }
        socket.send("stall")
        // Past what the two ends of a loopback connection hold for each other, and under OkHttp's own 16 MiB.
        repeat(15) { socket.send("x".repeat(1024 * 1024)) }
        val written = async { socket.written() }
        assertNull("Written while the computer read nothing", withTimeoutOrNull(500) { written.join() })
        reads.countDown()
        withTimeout(20_000) { written.await() }
        socket.cancel()
    }

    @Test fun writtenEndsWithTheSocket() = runBlocking {
        val socket = socket()
        socket.send("stall")
        repeat(15) { socket.send("x".repeat(1024 * 1024)) }
        val written = async { socket.written() }
        assertNull("Written while the computer read nothing", withTimeoutOrNull(500) { written.join() })
        socket.cancel()
        withTimeout(20_000) { written.await() }
        assertEquals("The computer read on after it stopped", 0, heard.get())
    }
}
