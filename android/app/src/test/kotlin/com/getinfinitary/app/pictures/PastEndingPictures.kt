package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PastEnding
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive

/**
 * A past card's ending line (docs/android.md, "Home"): the captain's own choice, then a decision its crewmate and one its
 * first mate marked settled by the captain's reply, each ending as the computer saves it (`CardThreads.settle` saves the
 * settled action, its author and the settled words as its label).
 */
@Composable
fun PastEndingPicture() = PhoneLook {
    Column(
        Modifier.fillMaxSize().background(LocalPalette.current.background).padding(vertical = PhoneTheme.space5),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
    ) {
        PastEnding(past("crewmate", "captain", "kwh", "Read kWh"))
        PastEnding(past("crewmate", "crewmate", "settled-by-reply", "Settled by your reply"))
        PastEnding(past("firstmate", "firstmate", "settled-by-reply", "Settled by your reply"))
    }
}

private fun past(author: String, by: String, actionId: String, label: String) = PhoneCard.read(PhoneJson.obj(
    "id" to JsonPrimitive("card-meter-units"), "title" to JsonPrimitive("Should the meter read kWh or MWh?"),
    "author" to JsonPrimitive(author), "body" to JsonPrimitive("<p>The meter page reads kWh.</p>"),
    "actions" to JsonArray(emptyList()),
    "ending" to PhoneJson.obj(
        "how" to JsonPrimitive("chose"), "at" to JsonPrimitive(1_797_199_000_000), "actionId" to JsonPrimitive(actionId),
        "label" to JsonPrimitive(label), "by" to JsonPrimitive(by),
    ),
))
