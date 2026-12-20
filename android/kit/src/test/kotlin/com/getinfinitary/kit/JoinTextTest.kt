package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * #2117: the in-app scanner read the App Store code Get the app shows as a damaged join link. Both kits read the same
 * list (the iPhone kit's `Fixtures/JoinTexts.json` and `JoinTextTests`), so both phones sort every text alike.
 */
class JoinTextTest {
    private val fixtures = File(System.getProperty("infinitary.iosFixtures"))

    @Test
    fun readsEveryTextAPersonCanMeet() {
        for (entry in PhoneJson.parse(File(fixtures, "JoinTexts.json").readText())["texts"].list) {
            assertEquals(entry["is"].text, entry["read"].text, JoinText.read(entry["text"].text!!).name.lowercase())
        }
    }

    @Test
    fun theCodeGetTheAppShowsIsTheAppsDownloadNotADamagedLink() {
        assertEquals(JoinText.Download, JoinText.read("https://apps.apple.com/app/infinitary/id6838484382"))
    }

    /**
     * Formal verification, property test: every text JoinLink accepts reaches it, so the scanner and Paste its link
     * offer every link they offered before. Cases vary the desktop's own link by the ways a scan or a paste changes it.
     */
    @Test
    fun everyLinkJoinLinkAcceptsIsStillOffered() {
        val link = PhoneJson.parse(File(fixtures, "home.json").readText())["link"].text!!
        var accepted = 0
        var refused = 0
        for (text in JoinTextCases.texts(link, count = 4000, seed = 2117)) {
            if (runCatching { JoinLink.parse(text) }.isFailure) { refused++; continue }
            accepted++
            assertEquals(text, JoinText.Link, JoinText.read(text))
        }
        assertTrue("accepted $accepted, refused $refused", accepted > 100 && refused > 100)
    }
}

/** The property test's cases, made the same way as the iPhone kit's `JoinTextCases`. */
object JoinTextCases {
    /** SplitMix64, so a seed gives the same cases on every run and on both kits. */
    private class Seeded(var state: ULong) {
        fun next(): ULong {
            state += 0x9E3779B97F4A7C15uL
            var z = state
            z = (z xor (z shr 30)) * 0xBF58476D1CE4E5B9uL
            z = (z xor (z shr 27)) * 0x94D133A62CE114EBuL
            return z xor (z shr 31)
        }
        fun below(bound: Int): Int = (next() % bound.toULong()).toInt()
    }

    private val spaces = listOf(' ', '\n', '\t')
    private val marks = listOf(':', '/', '?', '=', '&', '%', '.', 'I', 'j', '0')

    fun texts(link: String, count: Int, seed: Long): List<String> {
        val random = Seeded(seed.toULong())
        return List(count) {
            var text = link.toMutableList()
            repeat(random.below(3)) {
                when (random.below(6)) {
                    0 -> {
                        val at = random.below(11)
                        if (at < text.size) text[at] = if (text[at].isUpperCase()) text[at].lowercaseChar() else text[at].uppercaseChar()
                    }
                    1 -> text.add(0, spaces[random.below(spaces.size)])
                    2 -> text.add(spaces[random.below(spaces.size)])
                    3 -> text = text.take(random.below(text.size + 1)).toMutableList()
                    4 -> if (text.isNotEmpty()) {
                        val at = random.below(text.size)
                        val mark = marks[random.below(marks.size)]
                        text[at] = mark
                    }
                    else -> text = ("https" + text.joinToString("").dropWhile { it != ':' }).toMutableList()
                }
            }
            text.joinToString("")
        }
    }
}
