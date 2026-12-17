package com.getinfinitary.kit

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * The computer's own update as [PhoneSession] shows and asks for it; the session builds one and is its only caller.
 * Used on the session's one thread.
 */
internal class PhoneSessionHomeUpdate(
    private val scope: CoroutineScope,
    private val sessionContact: () -> PhoneReach,
    private val sessionAccess: () -> String,
    private val computerName: () -> String,
    private val ask: suspend (PhoneRequest) -> JsonElement,
) {
    private val contact: PhoneReach get() = sessionContact()

    var homeUpdates = false; private set
    private val _homeUpdate = MutableStateFlow<PhoneHomeUpdate?>(null)
    val homeUpdate: StateFlow<PhoneHomeUpdate?> = _homeUpdate.asStateFlow()
    private val _homeRestarting = MutableStateFlow(false)
    val homeRestarting: StateFlow<Boolean> = _homeRestarting.asStateFlow()
    private val _homeNotBack = MutableStateFlow(false)
    val homeNotBack: StateFlow<Boolean> = _homeNotBack.asStateFlow()
    private var homeRestartTimer: Job? = null
    private val _homeUpdateLine = MutableStateFlow<String?>(null)
    val homeUpdateLine: StateFlow<String?> = _homeUpdateLine.asStateFlow()
    /**
     * INF-14651's plan, part 2: the computer answers Check for updates (`home-update-check`), which reads its release
     * source now; [homeUpdateChecking] while a pressed check reads there, and [homeUpdateCheckFailed] once one did not
     * reach that source, until an answer from it comes, keeping the version known before.
     */
    var homeUpdateChecks = false; private set
    private val _homeUpdateChecking = MutableStateFlow(false)
    val homeUpdateChecking: StateFlow<Boolean> = _homeUpdateChecking.asStateFlow()
    private val _homeUpdateCheckFailed = MutableStateFlow(false)
    val homeUpdateCheckFailed: StateFlow<Boolean> = _homeUpdateCheckFailed.asStateFlow()
    private val _homeUpdatePolls = MutableStateFlow(false)
    val homeUpdatePolls: StateFlow<Boolean> = _homeUpdatePolls.asStateFlow()

    fun welcomed(protocolVersion: String?, changes: Set<String>) {
        homeUpdates = PhoneHomeUpdate.supported(protocolVersion, changes)
        homeUpdateChecks = homeUpdates && PhoneHomeUpdate.checks(protocolVersion, changes)
        if (!homeUpdates) _homeUpdate.value = null
    }

    /**
     * A connection that ends while the computer is about to restart is the restart; one that comes back ends it, and
     * the update is read again, so what the phone says next is what the computer answers.
     */
    fun noteHomeContact(was: PhoneReach) {
        if (contact == PhoneReach.InReach) {
            homeRestartTimer?.cancel(); homeRestartTimer = null
            // What the computer said before it restarted no longer holds: nothing shows until it answers again.
            if (_homeRestarting.value) _homeUpdate.value = null
            _homeRestarting.value = false; _homeNotBack.value = false
            if (homeUpdates) scope.launch { runCatching { readHomeUpdate() } }
            refreshHomeUpdateLine()
            return
        }
        refreshHomeUpdateLine()
        if (was != PhoneReach.InReach || _homeRestarting.value || _homeUpdate.value?.aboutToRestart != true) return
        _homeRestarting.value = true
        refreshHomeUpdateLine()
        homeRestartTimer = scope.launch {
            delay(PhoneHomeUpdate.RESTART_PATIENCE_MS)
            if (_homeRestarting.value) { _homeNotBack.value = true; refreshHomeUpdateLine() }
        }
    }

    private fun refreshHomeUpdateLine() {
        val name = computerName()
        _homeUpdateLine.value = when {
            _homeNotBack.value -> PhoneMessages.`viewHomeUpdateNotBack`(`name` = name)
            _homeRestarting.value -> PhoneMessages.`viewHomeUpdateRestarting`(`name` = name)
            !homeUpdates || contact != PhoneReach.InReach -> null
            else -> _homeUpdate.value?.line(name, homeUpdateChecks, System.currentTimeMillis().toDouble(), _homeUpdateCheckFailed.value)
        }
        _homeUpdatePolls.value = homeUpdates && contact == PhoneReach.InReach &&
            (_homeUpdate.value?.underWay == true || sessionAccess() != "full")
    }

    suspend fun readHomeUpdate() {
        if (!homeUpdates) return
        keep(PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdate`)))
    }

    /** Keeps an answer; one whose release source answered since ends what a failed check said. */
    private fun keep(next: PhoneHomeUpdate) {
        if (PhoneHomeUpdate.answered(next, _homeUpdate.value?.checkedAt)) _homeUpdateCheckFailed.value = false
        _homeUpdate.value = next
        refreshHomeUpdateLine()
    }

    /**
     * Check for updates: the computer reads its release source now. A check whose answer is no newer than the one
     * before, or that is not answered, failed, and the version known before stays offered.
     */
    suspend fun checkHomeUpdate() {
        if (!homeUpdateChecks || _homeUpdateChecking.value) return
        val before = _homeUpdate.value?.checkedAt
        _homeUpdateChecking.value = true
        _homeUpdateCheckFailed.value = false
        try {
            runCatching { PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdateCheck`)) }.getOrNull()?.let { _homeUpdate.value = it }
        } finally {
            _homeUpdateChecking.value = false
            _homeUpdateCheckFailed.value = !PhoneHomeUpdate.answered(_homeUpdate.value, before)
            refreshHomeUpdateLine()
        }
    }

    suspend fun installHomeUpdate() {
        if (!homeUpdates) throw PhoneError.Unavailable
        _homeUpdate.value = PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdateInstall`))
        refreshHomeUpdateLine()
    }

    suspend fun laterHomeUpdate() {
        if (!homeUpdates) throw PhoneError.Unavailable
        _homeUpdate.value = PhoneHomeUpdate.read(ask(PhoneRequest.`homeUpdateLater`))
        refreshHomeUpdateLine()
    }

    companion object {
        /**
         * Update, Update later and Check for updates of the computer's own update, with no arguments: the other changes a
         * reading-only phone sends, the shape the computer's `READ_ONLY_ASKS` lets through (src/shared/contractFeatures.ts).
         */
        fun homeUpdateAsk(channel: String, args: List<JsonElement>): Boolean =
            args.isEmpty() && channel in listOf(PhoneRequest.`homeUpdateInstall`.raw, PhoneRequest.`homeUpdateLater`.raw, PhoneRequest.`homeUpdateCheck`.raw)
    }
}
