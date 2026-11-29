package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.data.SeatCode
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class SeatClaimUi(
    val configured: Boolean,
    val missing: List<String>,
    val code: String = "",
    val busy: Boolean = false,
    val error: String? = null,
    val claimedFid: String? = null,
) {
    val canClaim: Boolean get() = configured && !busy && SeatCode.isValid(code)
}

class SeatClaimViewModel(private val graph: AppGraph) : ViewModel() {
    private val state = MutableStateFlow(SeatClaimUi(graph.configured, graph.settings.missing()))
    val ui: StateFlow<SeatClaimUi> = state.asStateFlow()

    fun onCodeChange(input: String) = state.update { it.copy(code = SeatCode.normalize(input), error = null) }

    /** From a deep link: fill the code and claim straight away. */
    fun prefill(code: String?) {
        val normalized = code?.let(SeatCode::normalize) ?: return
        if (normalized == state.value.code) return
        state.update { it.copy(code = normalized, error = null) }
        if (state.value.canClaim) claim()
    }

    fun claim() {
        val s = state.value
        if (!s.canClaim) return
        state.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            try {
                val seat = graph.session.claimSeat(s.code)
                graph.registerPushToken()
                state.update { it.copy(busy = false, claimedFid = seat.fid) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                state.update { it.copy(busy = false, error = e.message ?: "Could not take the seat.") }
            }
        }
    }
}

@Composable
fun SeatClaimScreen(
    vm: SeatClaimViewModel,
    linkCode: String?,
    onClaimed: () -> Unit,
    onUnderTheHood: () -> Unit,
) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    LaunchedEffect(linkCode) { vm.prefill(linkCode) }
    LaunchedEffect(ui.claimedFid) { if (ui.claimedFid != null) onClaimed() }

    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("lowercase", style = MaterialTheme.typography.headlineMedium)
        Text("keeps the facts, drops the volume.", style = MaterialTheme.typography.bodyMedium)
        if (!ui.configured) NotConfiguredBanner(ui.missing, Modifier.fillMaxWidth())
        Text("Take Dan's seat", style = MaterialTheme.typography.titleMedium)
        Text(
            "Enter the 6-character code shown on the web demo (or open its QR link) to play the co-parent on this phone.",
            style = MaterialTheme.typography.bodySmall,
        )
        OutlinedTextField(
            value = ui.code,
            onValueChange = vm::onCodeChange,
            label = { Text("Seat code") },
            singleLine = true,
            isError = ui.error != null,
            supportingText = { ui.error?.let { Text(it) } },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
            modifier = Modifier.fillMaxWidth().testTag("seatCode"),
        )
        Button(onClick = vm::claim, enabled = ui.canClaim, modifier = Modifier.fillMaxWidth()) {
            if (ui.busy) CircularProgressIndicator(Modifier.padding(2.dp)) else Text("Take the seat")
        }
        TextButton(onClick = onUnderTheHood) { Text("Under the hood") }
    }
}
