package com.getinfinitary.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * The phone's side of a move's reach check, and the address Try it keeps, for [PhoneSession], which builds one and is
 * its only caller, as the iPhone's `ReadOnlySession+MoveReach`. Used on the session's one thread.
 */
internal class PhoneSessionMoveReach(
    private val scope: CoroutineScope,
    private val dialer: PhoneDialer,
    private val tailscale: PhoneTailscaleRoute?,
    private val now: () -> Long,
    private val sessionMac: () -> JoinedMac,
    private val sessionRemoved: () -> Boolean,
    private val sessionServing: () -> String?,
    private val sessionAccess: () -> String,
    private val updateMac: (JoinedMac) -> Unit,
    private val start: () -> Unit,
    private val read: suspend (String, List<JsonElement>) -> JsonElement,
    private val change: suspend (PhoneRequest, List<JsonElement>) -> JsonElement,
) {
    private val mac: JoinedMac get() = sessionMac()
    private val removed: Boolean get() = sessionRemoved()
    private val serving: String? get() = sessionServing()
    private val access: String get() = sessionAccess()

    /** The address Try it kept, given to the computer once a connection there is in reach (`giveAddress`). */
    private var giving: String? = null
    var homeKeepsGivenAddresses = false

    /**
     * The pinned dial a move's reach check and Try it share: direct, and through this app's Tailscale too for a tailnet
     * address while it is on, as the phone itself would reach that computer.
     */
    private val reachDial = PhoneMoveReach.Dial { address, pin ->
        val route = tailscale?.takeIf { it.enabled && PhoneTailscaleRoutePolicy.isTailscaleAddress(address) }
        coroutineScope {
            val direct = async { dialer.reach(address, pin, null, PhoneMoveReach.DIAL_MS) }
            if (route == null) return@coroutineScope direct.await()
            // The device's start counts against the address's own 5 seconds, which the home's whole wait is twice of.
            val started = now()
            val proxy = route.proxy(PhoneMoveReach.DIAL_MS.toLong())
            val left = PhoneMoveReach.DIAL_MS - (now() - started).toInt()
            val proxied = if (proxy != null && left > 0) dialer.reach(address, pin, proxy, left) else PhoneMoveReach.Why.NoAnswer
            val first = direct.await()
            when {
                first == null || proxied == null -> null
                first == PhoneMoveReach.Why.OtherKey || proxied == PhoneMoveReach.Why.OtherKey -> PhoneMoveReach.Why.OtherKey
                else -> first
            }
        }
    }

    /** Answers the home's reach check; a lost answer is not sent again, and the home reads this phone as not checked. */
    fun answerReach(ask: PhoneMoveReach.Ask) {
        scope.launch {
            val args = PhoneMoveReach.answer(ask, reachDial)
            runCatching { read(PhoneRequest.`viewAnswer`.raw, args) }.onFailure { if (it is CancellationException) throw it }
        }
    }

    suspend fun reachAt(text: String): PhoneMoveReach.Outcome {
        val pinned = mac.pin
        val (outcome, next) = PhoneMoveReach.tryAddress(text, mac, reachDial)
        if (next == null || outcome !is PhoneMoveReach.Outcome.Reached || removed || mac.pin != pinned) return outcome
        updateMac(PhoneMoveReach.kept(mac, outcome.address))
        giving = outcome.address
        start()
        return outcome
    }

    /**
     * Gives the computer the address Try it kept, once, as a computer's window does: only when the connection now in
     * reach was dialed there, which the dial pinned to the computer's key, and only to a computer that keeps one. A lost
     * answer is not sent again.
     */
    fun giveAddress() {
        val at = giving ?: return
        giving = null
        if (serving != at || !homeKeepsGivenAddresses || access != "full") return
        scope.launch { runCatching { change(PhoneRequest.`devicesAddedAddressAdd`, listOf(JsonPrimitive(at))) }.onFailure { if (it is CancellationException) throw it } }
    }
}
