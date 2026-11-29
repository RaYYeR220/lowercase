package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.data.Assist
import app.lowercase.data.ChainCheck
import app.lowercase.data.FamilyState
import app.lowercase.data.verifyChain
import app.lowercase.ui.theme.LowercaseTheme
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class RecordViewModel(private val graph: AppGraph) : ViewModel() {
    private val checkState = MutableStateFlow<ChainCheck?>(null)
    private val busyState = MutableStateFlow(false)
    private val errorState = MutableStateFlow<String?>(null)

    val session: StateFlow<FamilyState> = graph.session.flow
    val check: StateFlow<ChainCheck?> = checkState.asStateFlow()
    val busy: StateFlow<Boolean> = busyState.asStateFlow()
    val error: StateFlow<String?> = errorState.asStateFlow()

    /** Recomputes every hash on this device from the messages as Firestore returned them. */
    fun verify() {
        val messages = graph.session.flow.value.messages
        busyState.value = true
        viewModelScope.launch {
            checkState.value = withContext(Dispatchers.Default) { verifyChain(messages) }
            busyState.value = false
        }
    }

    fun deleteFamily(onDeleted: () -> Unit) {
        busyState.value = true
        viewModelScope.launch {
            try {
                graph.session.deleteFamily()
                onDeleted()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                errorState.value = "Could not delete: ${e.message ?: e.javaClass.simpleName}"
            } finally {
                busyState.value = false
            }
        }
    }
}

/** The Record tab: the server-stamped hash chain, recomputed on this device. (PDF export is on the web.) */
@Composable
fun RecordScreen(vm: RecordViewModel, onDeleted: () -> Unit) {
    val s by vm.session.collectAsStateWithLifecycle()
    val check by vm.check.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var confirmDelete by rememberSaveable { mutableStateOf(false) }
    var dangerOpen by rememberSaveable { mutableStateOf(false) }
    val c = LowercaseTheme.colors
    val family = s.family ?: return
    val head = family.chainHead

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            "Messages in lowercase can’t be edited or deleted by either parent. The server stamps every message with a sequence " +
                "number and a SHA-256 hash that chains to the one before it, so any change to the record breaks every hash after it.",
            style = MaterialTheme.typography.bodyMedium,
            color = c.ink2,
        )
        Panel(Modifier.fillMaxWidth()) {
            Overline("Record head")
            Text(head?.let { "#${it.seq} · ${it.hash.take(16)}…" } ?: "—", style = LowercaseTheme.type.mono, color = c.ink)
            PrimaryButton("Verify this record", onClick = vm::verify, busy = busy && check == null)
            check?.let { r ->
                Text(
                    if (r.ok) {
                        "Verified: ${r.checked} messages recomputed on this device match the server chain" +
                            (if (r.pending > 0) " (${r.pending} waiting for a stamp)" else "") + "."
                    } else {
                        "Broken at message #${r.brokenAt}: the record was changed after it was stamped."
                    },
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (r.ok) c.ok else c.threat,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            s.messages.filter { it.integrity != null }.forEach { m ->
                val integrity = m.integrity!!
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("#${integrity.seq}", Modifier.width(36.dp), style = LowercaseTheme.type.mono, color = c.ink)
                    Text("${integrity.hash.take(20)}…", Modifier.weight(1f), style = LowercaseTheme.type.monoSmall, color = c.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(family.names[m.authorSeat], style = MaterialTheme.typography.bodySmall, color = c.ink2)
                    if (m.assist != Assist.NONE) Text("suggested wording", style = LowercaseTheme.type.meta, color = c.ink3)
                }
            }
        }
        Hint("A court-ready PDF of this record is exported from the web app.")
        Panel(Modifier.fillMaxWidth(), border = c.line) {
            GhostButton(if (dangerOpen) "Hide" else "Delete this family’s data", onClick = { dangerOpen = !dangerOpen }, color = c.threat)
            if (dangerOpen) {
                Text(
                    "Erases the whole record for both parents. The other parent is notified. Export a PDF first if you may need it. This can’t be undone.",
                    style = MaterialTheme.typography.bodySmall,
                    color = c.ink2,
                )
                DangerButton("Delete everything", onClick = { confirmDelete = true }, enabled = !busy)
            }
            error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = c.threat) }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("Delete everything?") },
            text = { Text("The whole record is erased for both parents. This can’t be undone.") },
            confirmButton = {
                DangerButton("Delete", onClick = {
                    confirmDelete = false
                    vm.deleteFamily(onDeleted)
                })
            },
            dismissButton = { GhostButton("Cancel", onClick = { confirmDelete = false }) },
            containerColor = c.surface,
        )
    }
}
