# Speech a phone sends on a call

A phone sends each piece of speech, 100 ms long, without waiting for the home's answer to an earlier one.
It drops new speech only past two seconds of pieces it has not written out to the network (`unsentPieces` in `PhoneCall.swift`, `UNSENT_PIECES` in `PhoneCall.kt`); what the phone's system already took to send comes on top of those two seconds.
The home's answers do not count: they come in order behind whatever the home is sending the phone, so a task board of a few megabytes holds them back for seconds while the home hears each piece on time.
On iOS the WebSocket's send returns once a piece is written out; OkHttp on Android says only how much still waits, which `PhoneSocket.written` reads until the piece has gone.

In a call trace (`docs/live-voice.md`, "The call trace"), a `piece` line whose `ms` comes much more than 0.1 s after the last one's, with no burst of pieces behind it, is speech a phone never sent.

`PhoneCallTests` (iOS) and `PhoneCallTest` (Android) check that every piece leaves while the home's answers never come, and that past two seconds the network has not taken, new speech is dropped until it does.
`PhoneSocketTest` (Android) holds `written` against a computer that stops reading.
