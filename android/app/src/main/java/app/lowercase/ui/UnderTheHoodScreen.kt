package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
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
import app.lowercase.ui.theme.LowercaseTheme
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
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
    val emulatorHost: String?,
    val device: DeviceStatus?,
    val download: String?,
    val override: RouteOverride,
    val cloudBlocked: String?,
    val cloudEnabled: Boolean,
    val modelMain: String,
    val modelLite: String,
    val table: List<RouteRowUi>,
    val receipts: List<AIReceipt>,
)

class UnderTheHoodViewModel(private val graph: AppGraph) : ViewModel() {
    private val download = MutableStateFlow<String?>(null)
    private val configTick = MutableStateFlow(0)
    private val off = graph.config.onChange { configTick.value++ }

    val ui: StateFlow<HoodUi> = combine(
        combine(graph.device.status, download, configTick, graph.device.online) { d, dl, _, _ -> d to dl },
        graph.router.override,
        graph.receipts.flow,
    ) { (d, dl), o, r -> toUi(d, dl, o, r) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(graph.device.status.value, null, graph.router.getOverride(), graph.receipts.list()))

    init {
        graph.device.start()
    }

    override fun onCleared() {
        off()
    }

    private fun toUi(d: DeviceStatus?, dl: String?, o: RouteOverride, r: List<AIReceipt>): HoodUi {
        val config = graph.config
        return HoodUi(
            configured = graph.configured,
            missing = graph.settings.missing(),
            emulatorHost = graph.settings.emulatorHost,
            device = d,
            download = dl,
            override = o,
            cloudBlocked = graph.router.cloudBlocked(),
            cloudEnabled = config.cfgBool(ConfigKey.CLOUD_ENABLED),
            modelMain = config.cfg(ConfigKey.MODEL_MAIN),
            modelLite = config.cfg(ConfigKey.MODEL_LITE),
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
        viewModelScope.launch { graph.device.refresh() }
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
            graph.device.refresh()
        }
    }
}

/** Short segment labels; the full names are what screen readers hear. */
private val OVERRIDES = listOf(
    Triple(RouteOverride.AUTO, "Auto", "Auto"),
    Triple(RouteOverride.FORCE_DEVICE, "On-device", "On-device only"),
    Triple(RouteOverride.FORCE_CLOUD, "Cloud", "Cloud only"),
    Triple(RouteOverride.OFFLINE, "Offline", "Simulate offline"),
)

private val RECEIPT_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm:ss", Locale.getDefault())

/** What runs where, the route switch, and a receipt for every AI call made on this device. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UnderTheHoodScreen(vm: UnderTheHoodViewModel, onClose: () -> Unit) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val c = LowercaseTheme.colors
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) { Icon(LcIcons.Back, contentDescription = "Back", tint = c.ink) }
                Text("Under the hood", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            }
        }
        if (!ui.configured) item { NotConfiguredBanner(ui.missing) }
        ui.emulatorHost?.let { host -> item { EmulatorBanner(host) } }

        item {
            Panel(Modifier.fillMaxWidth()) {
                SectionTitle("Gemini Nano on this device")
                Text(
                    "Status: ${ui.device?.id ?: "…"}" + (ui.download?.let { " · download $it" } ?: ""),
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.ink,
                )
                ButtonRow {
                    SecondaryButton("Check again", onClick = vm::refresh)
                    if (ui.device == DeviceStatus.DOWNLOADABLE) PrimaryButton("Download the on-device model", onClick = vm::startDownload)
                }
                Hint("Needs a phone with Gemini Nano (AICore). Without it every feature still works through the cloud or rules.")
            }
        }

        item {
            Panel(Modifier.fillMaxWidth()) {
                SectionTitle("Route")
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    OVERRIDES.forEachIndexed { i, (value, short, full) ->
                        SegmentedButton(
                            selected = ui.override == value,
                            onClick = { vm.setOverride(value) },
                            shape = SegmentedButtonDefaults.itemShape(i, OVERRIDES.size),
                            modifier = Modifier.semantics { contentDescription = full },
                            icon = {},
                            colors = SegmentedButtonDefaults.colors(
                                activeContainerColor = c.ink,
                                activeContentColor = c.bg,
                                activeBorderColor = c.ink,
                                inactiveContainerColor = c.surface,
                                inactiveContentColor = c.ink2,
                                inactiveBorderColor = c.lineStrong,
                            ),
                        ) {
                            Text(short, style = MaterialTheme.typography.labelMedium, maxLines = 1)
                        }
                    }
                }
                Hint("“On-device only” never falls back to the cloud: without Nano it says so instead.")
                Text("Cloud: " + (ui.cloudBlocked ?: "available"), style = MaterialTheme.typography.bodySmall, color = c.ink2)
            }
        }

        item { SectionTitle("What runs where") }
        items(ui.table, key = { it.feature }) { row ->
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(row.feature, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = c.ink)
                    Text(row.mode, style = LowercaseTheme.type.monoSmall, color = c.ink2)
                }
                Text(row.why, style = MaterialTheme.typography.bodySmall, color = c.ink2)
                Text("Without Nano: ${row.withoutOnDevice}", style = MaterialTheme.typography.bodySmall, color = c.ink3)
                HorizontalDivider(Modifier.padding(top = 8.dp), color = c.line)
            }
        }
        item {
            Hint(
                "Modes, models (${ui.modelMain}, ${ui.modelLite}) and prompts come from Remote Config. Cloud features: " +
                    (if (ui.cloudEnabled) "on" else "paused") + "." +
                    (if (ui.emulatorHost != null) " Emulator mode: Remote Config is not fetched, the bundled defaults answer." else ""),
            )
        }

        item { SectionTitle("AI receipts (${ui.receipts.size})") }
        if (ui.receipts.isEmpty()) item { Hint("No AI calls yet on this device.") }
        items(ui.receipts, key = { it.id }) { r -> ReceiptRow(r) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReceiptRow(r: AIReceipt) {
    val c = LowercaseTheme.colors
    Panel(Modifier.fillMaxWidth(), border = c.line, spacing = 6.dp) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(RECEIPT_TIME.format(Instant.ofEpochMilli(r.at).atZone(ZoneId.systemDefault())), style = LowercaseTheme.type.monoSmall, color = c.ink3)
            Text(r.feature.id, style = MaterialTheme.typography.labelMedium, color = c.ink)
            AiChip(r.source, r.latencyMs, r.model)
        }
        Text(r.leftDevice?.let { "sent: $it" } ?: "nothing left this device", style = MaterialTheme.typography.bodySmall, color = c.ink2)
        Text("asked ${r.requestedMode.id}" + (r.usage?.let { " · ${it.inputTokens} in / ${it.outputTokens} out tokens" } ?: ""), style = LowercaseTheme.type.meta, color = c.ink3)
        r.note?.let { Text(it, style = LowercaseTheme.type.meta, color = c.ink3) }
    }
}
