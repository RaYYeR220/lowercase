package app.lowercase.ai

import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The on-device model's warm-up, started once per process. */
enum class WarmState { IDLE, WARMING, READY, UNAVAILABLE }

/**
 * What this device can do right now, for the header chip and the composer: on-device model status (re-checked every
 * 15 s, as the web does), the one-time warm-up, and whether there is a network.
 */
class DeviceWatch(
    private val gateway: ModelGateway,
    private val hybrid: Hybrid?,
    private val isOnline: () -> Boolean,
    private val scope: CoroutineScope,
) {
    private val statusState = MutableStateFlow<DeviceStatus?>(null)
    private val warmState = MutableStateFlow(WarmState.IDLE)
    private val onlineState = MutableStateFlow(true)
    private var loop: Job? = null

    val status: StateFlow<DeviceStatus?> = statusState.asStateFlow()
    val warm: StateFlow<WarmState> = warmState.asStateFlow()
    val online: StateFlow<Boolean> = onlineState.asStateFlow()

    /** Starts polling (once); safe to call from every screen. */
    fun start() {
        if (loop?.isActive == true) return
        loop = scope.launch {
            while (isActive) {
                refresh()
                delay(POLL_MS)
            }
        }
    }

    suspend fun refresh() {
        onlineState.value = isOnline()
        // Building the model handle and asking AICore is kept off the main thread.
        val next = try {
            withContext(Dispatchers.Default) { gateway.deviceStatus() }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            DeviceStatus.UNAVAILABLE
        }
        statusState.value = next
        if (next == DeviceStatus.AVAILABLE && warmState.value == WarmState.IDLE) warmUp()
    }

    private fun warmUp() {
        val h = hybrid ?: return
        warmState.value = WarmState.WARMING
        scope.launch { warmState.value = if (h.warmUp()) WarmState.READY else WarmState.UNAVAILABLE }
    }

    private companion object {
        const val POLL_MS = 15_000L
    }
}
