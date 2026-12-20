package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.ScanFrame
import com.getinfinitary.kit.JoinText

/** Scan the code with the camera allowed, its preview left out: the guide and the line under it for the code last seen. */
@Composable
private fun Frame(seen: JoinText?) = PhoneLook {
    Box(Modifier.fillMaxSize().background(LocalPalette.current.background)) {
        ScanFrame(allowed = true, asked = false, seen = seen, onPaste = {}, onClose = {})
    }
}

/** Before any code: how to scan. */
@Composable
fun ScanLookingPicture() = Frame(null)

/** #2117: the code Get the app shows, which gets the app and joins nothing. */
@Composable
fun ScanAppCodePicture() = Frame(JoinText.Download)

/** Any other code, such as a Wi-Fi network's. */
@Composable
fun ScanOtherCodePicture() = Frame(JoinText.Other)
