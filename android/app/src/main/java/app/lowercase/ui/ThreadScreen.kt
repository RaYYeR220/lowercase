package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.lowercase.ai.ToneCheck

// Placeholder visuals: the design pass replaces these composables; the state and actions stay in ThreadViewModel.

@Composable
fun ThreadScreen(vm: ThreadViewModel) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(ui.familyName ?: "Thread", style = MaterialTheme.typography.titleMedium)
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(ui.rows, key = { it.message.id }) { row ->
                MessageBubble(row, ui.facts[row.message.id], onFacts = { vm.readFacts(row.message) })
            }
        }
        Composer(ui, vm)
    }
}

@Composable
private fun MessageBubble(row: MessageRow, facts: app.lowercase.ai.AIResult<app.lowercase.shared.FactsView>?, onFacts: () -> Unit) {
    Card(
        Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = if (row.mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
        ),
    ) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(row.author, style = MaterialTheme.typography.labelSmall)
            Text(row.message.text)
            val f = facts?.data
            if (f != null) {
                if (f.threat) Text("threat: kept as written", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall)
                if (f.asks.isNotEmpty()) Text("Asks: " + f.asks.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                if (f.deadlines.isNotEmpty()) Text("By: " + f.deadlines.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                if (f.amounts.isNotEmpty()) Text("Amounts: " + f.amounts.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
            }
            facts?.let { AiChip(it) }
            if (!row.mine && facts == null) TextButton(onClick = onFacts) { Text("Facts view") }
        }
    }
}

@Composable
private fun Composer(ui: ThreadUi, vm: ThreadViewModel) {
    val c = ui.composer
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        when (val p = c.prompt) {
            is SendPrompt.Threat -> Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("We don't rewrite threats. If you're angry, talk it through first.")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = vm::dismissPrompt) { Text("Edit") }
                        TextButton(onClick = vm::sendAsWritten) { Text("Send as written") }
                    }
                }
            }
            is SendPrompt.Suggestion -> Card {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Calmer wording, same facts:", style = MaterialTheme.typography.labelMedium)
                    Text(p.result.data!!.suggestion)
                    AiChip(p.result)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = vm::useSuggestion) { Text("Use") }
                        OutlinedButton(onClick = vm::editSuggestion) { Text("Edit") }
                        TextButton(onClick = vm::sendAsWritten) { Text("Send mine") }
                    }
                }
            }
            null -> Unit
        }
        c.highlights?.data?.let { Highlights(c.draft, it) }
        c.highlights?.let { AiChip(it) }
        c.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = c.draft,
                onValueChange = vm::onDraftChange,
                modifier = Modifier.weight(1f),
                placeholder = { Text(if (ui.liveCheck) "Write a message (checked on this device)" else "Write a message (checked when you send)") },
            )
            Button(onClick = vm::send, enabled = c.draft.isNotBlank() && !c.sending && ui.mySeat != null) {
                Text(if (c.sending) "Checking" else "Send")
            }
        }
    }
}

@Composable
private fun Highlights(draft: String, check: ToneCheck) {
    if (check.located.isEmpty()) return
    val text = buildAnnotatedString {
        var at = 0
        for (span in check.located.sortedBy { it.start }) {
            if (span.start < at || span.end > draft.length) continue
            append(draft.substring(at, span.start))
            withStyle(SpanStyle(textDecoration = TextDecoration.Underline, color = MaterialTheme.colorScheme.error)) {
                append(draft.substring(span.start, span.end))
            }
            at = span.end
        }
        if (at < draft.length) append(draft.substring(at))
    }
    Column {
        Text(text, style = MaterialTheme.typography.bodySmall)
        Text(check.located.joinToString(" · ") { "${it.kind.id}: ${it.why}" }, style = MaterialTheme.typography.labelSmall)
    }
}
