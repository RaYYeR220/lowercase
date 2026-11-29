package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.AIReceipt
import app.lowercase.ai.DeviceStatus
import app.lowercase.ai.ModelDownload
import app.lowercase.ai.ROUTING_TABLE
import app.lowercase.ai.RouteOverride
import app.lowercase.config.ConfigKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class RouteRowUi(val feature: String, val mode: String, val why: String, val withoutOnDevice: String)

data class HoodUi(
    val configured: Boolean,
    val missing: List<String>,
    val device: DeviceStatus,
    val download: String?,
    val override: RouteOverride,
    val cloudBlocked: String?,
    val models: String,
    val table: List<RouteRowUi>,
    val receipts: List<AIReceipt>,
)

class UnderTheHoodViewModel(private val graph: AppGraph) : ViewModel() {
    private val device = MutableStateFlow(DeviceStatus.UNSUPPORTED)
    private val download = MutableStateFlow<String?>(null)
    private val configTick = MutableStateFlow(0)
    private val off = graph.config.onChange { configTick.value++ }

    val ui: StateFlow<HoodUi> = combine(
        combine(device, download, configTick) { d, dl, _ -> d to dl },
        graph.router.override,
        graph.receipts.flow,
    ) { (d, dl), o, r -> toUi(d, dl, o, r) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(DeviceStatus.UNSUPPORTED, null, RouteOverride.AUTO, emptyList()))

    init {
        refresh()
    }

    override fun onCleared() {
        off()
    }

    private fun toUi(d: DeviceStatus, dl: String?, o: RouteOverride, r: List<AIReceipt>): HoodUi {
        val config = graph.config
        return HoodUi(
            configured = graph.configured,
            missing = graph.settings.missing(),
            device = d,
            download = dl,
            override = o,
            cloudBlocked = graph.router.cloudBlocked(),
            models = "${config.cfg(ConfigKey.MODEL_MAIN)} · ${config.cfg(ConfigKey.MODEL_LITE)} · on-device Gemini Nano (fast)",
            table = ROUTING_TABLE.map { row ->
                RouteRowUi(
                    feature = row.feature,
                    mode = row.fixedMode ?: row.modeKeys.joinToString(" / ") { graph.router.requestedMode(it).id },
                    why = row.why,
                    withoutOnDevice = row.withoutOnDevice,
                )
            },
            receipts = r,
        )
    }

    fun setOverride(o: RouteOverride) = graph.router.setOverride(o)

    fun refresh() {
        viewModelScope.launch { device.value = graph.router.gateway.deviceStatus() }
    }

    /** Asks the system to download Gemini Nano (only offered when the status is DOWNLOADABLE). */
    fun startDownload() {
        val hybrid = graph.hybrid ?: return
        viewModelScope.launch {
            hybrid.download().collect { step ->
                download.value = when (step) {
                    is ModelDownload.Started -> "starting (${step.bytesToDownload / 1_000_000} MB)"
                    is ModelDownload.InProgress -> "${step.bytesDownloaded / 1_000_000} MB"
                    ModelDownload.Completed -> "done"
                    is ModelDownload.Failed -> "failed: ${step.reason}"
                }
            }
            refresh()
        }
    }
}

@Composable
fun UnderTheHoodScreen(vm: UnderTheHoodViewModel) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    LazyColumn(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            Text("Under the hood", style = MaterialTheme.typography.titleLarge)
            if (!ui.configured) NotConfiguredBanner(ui.missing, Modifier.fillMaxWidth().padding(vertical = 8.dp))
            Text("On-device model: ${ui.device.id}" + (ui.download?.let { " · download $it" } ?: ""))
            Text("Cloud: " + (ui.cloudBlocked ?: "available"))
            Text("Models: ${ui.models}", style = MaterialTheme.typography.bodySmall)
            Row {
                TextButton(onClick = vm::refresh) { Text("Refresh") }
                if (ui.device == DeviceStatus.DOWNLOADABLE) TextButton(onClick = vm::startDownload) { Text("Download on-device model") }
            }
        }
        item {
            Text("Route", style = MaterialTheme.typography.titleMedium)
            RouteOverride.entries.forEach { o ->
                Row(
                    Modifier.fillMaxWidth().selectable(selected = ui.override == o, onClick = { vm.setOverride(o) }, role = Role.RadioButton),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = ui.override == o, onClick = null)
                    Text(o.label, Modifier.padding(start = 8.dp))
                }
            }
        }
        item { Text("Routing table", style = MaterialTheme.typography.titleMedium) }
        items(ui.table) { row ->
            Column {
                Text("${row.feature}: ${row.mode}", style = MaterialTheme.typography.bodyMedium)
                Text(row.why, style = MaterialTheme.typography.bodySmall)
                Text("Without on-device model: ${row.withoutOnDevice}", style = MaterialTheme.typography.bodySmall)
                HorizontalDivider(Modifier.padding(top = 4.dp))
            }
        }
        item { Text("AI receipts (${ui.receipts.size})", style = MaterialTheme.typography.titleMedium) }
        items(ui.receipts, key = { it.id }) { r ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(8.dp)) {
                    Text("${r.feature.id} · asked ${r.requestedMode.id} · ran ${r.source} · ${r.latencyMs} ms", style = MaterialTheme.typography.bodySmall)
                    Text("model ${r.model}" + (r.usage?.let { " · ${it.inputTokens} in / ${it.outputTokens} out tokens" } ?: ""), style = MaterialTheme.typography.labelSmall)
                    Text("left the device: ${r.leftDevice ?: "nothing"}", style = MaterialTheme.typography.labelSmall)
                    r.note?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                }
            }
        }
    }
}
