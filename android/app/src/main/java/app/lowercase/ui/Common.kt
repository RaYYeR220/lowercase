package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.Source
import java.util.Locale

/** ViewModel factory with the app graph, for `viewModel(factory = graphFactory { ThreadViewModel(it) })`. */
inline fun <reified VM : ViewModel> graphFactory(graph: AppGraph, crossinline create: (AppGraph) -> VM): ViewModelProvider.Factory =
    viewModelFactory { initializer { create(graph) } }

/** "on this device · 180 ms" / "cloud · gemini-3.8-flash · 1.1 s" / "rules". */
fun chipLabel(r: AIResult<*>): String {
    val time = if (r.latencyMs >= 1000) String.format(Locale.US, "%.1f s", r.latencyMs / 1000.0) else "${r.latencyMs} ms"
    return when (r.source) {
        Source.ON_DEVICE -> "on this device · $time"
        Source.IN_CLOUD -> "cloud · ${r.model} · $time"
        Source.RULES -> "rules" + (r.note?.let { " · $it" } ?: "")
    }
}

@Composable
fun AiChip(result: AIResult<*>) {
    AssistChip(onClick = {}, label = { Text(chipLabel(result), style = MaterialTheme.typography.labelSmall) })
}

@Composable
fun NotConfiguredBanner(missing: List<String>, modifier: Modifier = Modifier) {
    Card(modifier = modifier, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Not configured", style = MaterialTheme.typography.titleSmall)
            Text(
                "This build has no Firebase settings, so sign-in, sync and cloud models are off. Rules-only checks still " +
                    "work. Add ${missing.joinToString(", ")} to android/local.properties and rebuild.",
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}
