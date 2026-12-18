package com.getinfinitary.app

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.SemanticsNodeInteraction
import kotlin.math.abs
import kotlin.math.roundToInt

/** Which way an arrow such as a row's chevron points on screen. */
internal enum class Pointing { Left, Right }

/**
 * Which way the arrow this node draws points, read from the pixels its window draws. Its tip is its ink in the middle
 * of its height and its arms end in its top rows, so a tip right of the arms' ends points right.
 * The node's own window, a sheet's or the activity's, is drawn whole as Robolectric's PixelCopy draws a window, and
 * read within the node's bounds.
 */
internal fun SemanticsNodeInteraction.pointing(): Pointing {
    val node = fetchSemanticsNode("No arrow to read")
    val window = (node.root as ViewRootForTest).view.rootView
    val drawn = Bitmap.createBitmap(window.width, window.height, Bitmap.Config.ARGB_8888)
    window.draw(Canvas(drawn))
    val box = node.boundsInWindow
    val xs = box.left.roundToInt() until box.right.roundToInt()
    val ys = box.top.roundToInt() until box.bottom.roundToInt()
    // The box's corner lies outside the arrow's strokes, so it shows what the arrow is drawn on.
    val surface = drawn.getPixel(xs.first, ys.first)
    fun far(x: Int, y: Int): Int {
        val seen = drawn.getPixel(x, y)
        return (0..24 step 8).maxOf { shift -> abs((seen shr shift and 0xff) - (surface shr shift and 0xff)) }
    }
    val furthest = xs.maxOf { x -> ys.maxOf { y -> far(x, y) } }
    require(furthest > 0) { "The arrow at $box draws nothing" }
    val ink = xs.flatMap { x -> ys.filter { y -> far(x, y) * 2 >= furthest }.map { y -> x to y } }
    val top = ink.minOf { it.second }
    val bottom = ink.maxOf { it.second }
    val band = (bottom - top) / 8
    val tip = ink.filter { abs(it.second * 2 - (top + bottom)) <= band * 2 }.map { it.first }
    val ends = ink.filter { it.second <= top + band }.map { it.first }
    require(tip.isNotEmpty() && ends.isNotEmpty() && bottom - top >= 8) { "The arrow at $box draws no chevron" }
    return if (tip.average() > ends.average()) Pointing.Right else Pointing.Left
}
