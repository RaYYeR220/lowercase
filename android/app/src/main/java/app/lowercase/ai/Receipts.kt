package app.lowercase.ai

import java.util.UUID
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** The in-memory AI receipt log ("under the hood"): newest first, capped like the web log. */
class Receipts(private val now: () -> Long = System::currentTimeMillis) {
    private val items = MutableStateFlow<List<AIReceipt>>(emptyList())

    val flow: StateFlow<List<AIReceipt>> = items.asStateFlow()

    fun add(
        feature: FeatureId,
        requestedMode: RequestedMode,
        result: AIResult<*>,
        usage: TokenUsage? = null,
    ): AIReceipt {
        val receipt = AIReceipt(
            id = UUID.randomUUID().toString(),
            feature = feature,
            requestedMode = requestedMode,
            source = result.source,
            latencyMs = result.latencyMs,
            model = result.model,
            leftDevice = result.leftDevice,
            note = result.note,
            usage = usage,
            at = now(),
        )
        items.update { (listOf(receipt) + it).take(MAX) }
        return receipt
    }

    fun list(): List<AIReceipt> = items.value

    fun clear() {
        items.value = emptyList()
    }

    companion object {
        const val MAX = 200
    }
}
