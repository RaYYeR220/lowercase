package app.lowercase.ui

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.Source
import app.lowercase.ai.readReceipt
import app.lowercase.data.Expense
import app.lowercase.data.ExtractedBy
import app.lowercase.data.FamilyState
import app.lowercase.shared.BalanceItem
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.ExpenseStatus
import app.lowercase.shared.ReceiptResult
import app.lowercase.shared.Seat
import app.lowercase.shared.balance
import java.math.BigDecimal
import java.time.LocalDate
import java.util.Locale
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class ExpenseForm(
    val amount: String = "",
    val merchant: String = "",
    val date: String = LocalDate.now().toString(),
    val category: ExpenseCategory = ExpenseCategory.OTHER,
    val extractedBy: ExtractedBy = ExtractedBy.MANUAL,
    val reading: Boolean = false,
    val receipt: AIResult<ReceiptResult>? = null,
    val error: String? = null,
) {
    /** Whole cents from the typed amount, or null when it isn't a positive dollar amount. */
    val amountCents: Long?
        get() = amount.trim().removePrefix("$").toBigDecimalOrNull()?.takeIf { it.signum() > 0 && it.scale() <= 2 }
            ?.multiply(BigDecimal(100))?.toLong()
}

data class ExpensesUi(
    val rows: List<Expense>,
    val mySeat: Seat?,
    /** "Dan owes Maya $43.20", or null when settled. */
    val balanceLine: String?,
    val form: ExpenseForm,
)

fun money(cents: Long): String = String.format(Locale.US, "$%d.%02d", cents / 100, cents % 100)

class ExpensesViewModel(private val graph: AppGraph) : ViewModel() {
    private val form = MutableStateFlow(ExpenseForm())

    val ui: StateFlow<ExpensesUi> = combine(graph.session.flow, form) { s, f -> toUi(s, f) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(graph.session.flow.value, form.value))

    private fun toUi(s: FamilyState, f: ExpenseForm): ExpensesUi {
        val family = s.family
        val line = family?.let { fam ->
            val b = runCatching { balance(s.expenses.map { BalanceItem(it.paidBy, it.amountCents, it.status) }, fam.split) }.getOrNull()
            b?.owedBy?.let { "${fam.names[it]} owes ${fam.names[it.other]} ${money(b.cents)}" }
        }
        return ExpensesUi(s.expenses, s.mySeat, line, f)
    }

    fun edit(change: (ExpenseForm) -> ExpenseForm) = form.update { change(it).copy(error = null) }

    /** Receipt photo to form fields, on the device when it can (the photo is never uploaded to storage). */
    fun onReceipt(bitmap: Bitmap) {
        form.update { it.copy(reading = true, error = null) }
        viewModelScope.launch {
            val r = graph.router.readReceipt(bitmap)
            val d = r.data
            form.update { f ->
                f.copy(
                    reading = false,
                    receipt = r,
                    amount = d?.amount?.let { String.format(Locale.US, "%.2f", it) } ?: f.amount,
                    merchant = d?.merchant ?: f.merchant,
                    date = d?.date ?: f.date,
                    category = d?.category ?: f.category,
                    extractedBy = when {
                        d == null -> f.extractedBy
                        r.source == Source.ON_DEVICE -> ExtractedBy.ON_DEVICE
                        else -> ExtractedBy.IN_CLOUD
                    },
                )
            }
        }
    }

    fun submit() {
        val f = form.value
        val s = graph.session.flow.value
        val cents = f.amountCents
        val fid = s.fid
        val me = s.mySeat
        if (cents == null || fid == null || me == null) {
            form.update { it.copy(error = "Enter an amount, and take a seat first.") }
            return
        }
        viewModelScope.launch {
            try {
                graph.repo?.addExpense(fid, me, cents, f.merchant.trim(), f.date, f.category, f.extractedBy)
                form.value = ExpenseForm()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                form.update { it.copy(error = e.message ?: "Could not save.") }
            }
        }
    }

    fun markPaid(x: Expense) {
        val fid = graph.session.flow.value.fid ?: return
        viewModelScope.launch { runCatching { graph.repo?.markPaid(fid, x.id) } }
    }
}

private fun decode(context: android.content.Context, uri: Uri): Bitmap? = runCatching {
    if (Build.VERSION.SDK_INT >= 28) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, _, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    } else {
        @Suppress("DEPRECATION")
        MediaStore.Images.Media.getBitmap(context.contentResolver, uri)
    }
}.getOrNull()

@Composable
fun ExpensesScreen(vm: ExpensesViewModel) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            scope.launch {
                val bitmap = withContext(Dispatchers.IO) { decode(context, uri) }
                if (bitmap != null) vm.onReceipt(bitmap)
            }
        }
    }
    val f = ui.form
    Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(ui.balanceLine ?: "All settled", style = MaterialTheme.typography.titleMedium)
        LazyColumn(Modifier.weight(1f)) {
            items(ui.rows, key = { it.id }) { x ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${x.date} ${x.merchant} ${money(x.amountCents)} · ${x.status.id}", style = MaterialTheme.typography.bodySmall)
                    if (x.status == ExpenseStatus.REQUESTED && x.paidBy != ui.mySeat) TextButton(onClick = { vm.markPaid(x) }) { Text("Paid") }
                }
            }
        }
        OutlinedButton(
            onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            enabled = !f.reading,
        ) { Text(if (f.reading) "Reading receipt" else "Receipt photo") }
        f.receipt?.let { AiChip(it) }
        OutlinedTextField(f.amount, { v -> vm.edit { it.copy(amount = v) } }, Modifier.fillMaxWidth(), label = { Text("Amount (USD)") })
        OutlinedTextField(f.merchant, { v -> vm.edit { it.copy(merchant = v) } }, Modifier.fillMaxWidth(), label = { Text("Merchant") })
        OutlinedTextField(f.date, { v -> vm.edit { it.copy(date = v) } }, Modifier.fillMaxWidth(), label = { Text("Date (YYYY-MM-DD)") })
        Text("Category: ${f.category.id}", style = MaterialTheme.typography.bodySmall)
        f.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(onClick = vm::submit, enabled = f.amountCents != null) { Text("Request reimbursement") }
    }
}
