package app.lowercase.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.SeatNames
import app.lowercase.ai.Source
import app.lowercase.ai.readReceipt
import app.lowercase.data.Expense
import app.lowercase.data.ExtractedBy
import app.lowercase.data.FamilyState
import app.lowercase.data.dollars
import app.lowercase.shared.Balance
import app.lowercase.shared.BalanceItem
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.ExpenseStatus
import app.lowercase.shared.ReceiptResult
import app.lowercase.shared.Seat
import app.lowercase.shared.SplitPct
import app.lowercase.shared.balance
import app.lowercase.ui.theme.LowercaseTheme
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Locale
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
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
    val saving: Boolean = false,
    val receipt: AIResult<ReceiptResult>? = null,
    val error: String? = null,
) {
    val amountCents: Long? get() = parseAmountCents(amount)
    val valid: Boolean get() = amountCents != null && merchant.isNotBlank()
}

data class ExpensesUi(
    val names: SeatNames,
    val mySeat: Seat?,
    val split: SplitPct,
    val balance: Balance?,
    /** Newest first, as the web lists them. */
    val rows: List<Expense>,
)

class ExpensesViewModel(private val graph: AppGraph) : ViewModel() {
    private val formState = MutableStateFlow(ExpenseForm())
    private val noticeState = MutableStateFlow<String?>(null)

    val form: StateFlow<ExpenseForm> = formState.asStateFlow()
    val notice: StateFlow<String?> = noticeState.asStateFlow()

    val ui: StateFlow<ExpensesUi?> = graph.session.flow.map(::toUi)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(graph.session.flow.value))

    private fun toUi(s: FamilyState): ExpensesUi? {
        val family = s.family ?: return null
        val b = runCatching { balance(s.expenses.map { BalanceItem(it.paidBy, it.amountCents, it.status) }, family.split) }.getOrNull()
        return ExpensesUi(family.names, s.mySeat, family.split, b, s.expenses.reversed())
    }

    fun edit(change: (ExpenseForm) -> ExpenseForm) = formState.update { change(it).copy(error = null) }

    /** Receipt photo to form fields, on the device when it can; the photo is never uploaded to storage. */
    fun onReceipt(bitmap: Bitmap) {
        formState.update { it.copy(reading = true, error = null) }
        viewModelScope.launch {
            val r = graph.router.readReceipt(bitmap)
            val d = r.data
            formState.update { f ->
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
                        r.source == Source.IN_CLOUD -> ExtractedBy.IN_CLOUD
                        else -> ExtractedBy.MANUAL
                    },
                )
            }
        }
    }

    fun onReceiptUnreadable() = formState.update { it.copy(error = "Couldn’t open that photo.") }

    /** Requests the other parent's share: the expense, then a thread message pointing at it. */
    fun submit() {
        val f = formState.value
        val cents = f.amountCents
        if (cents == null || f.merchant.isBlank() || f.saving) {
            formState.update { it.copy(error = "Enter an amount and what it was for.") }
            return
        }
        formState.update { it.copy(saving = true) }
        viewModelScope.launch {
            try {
                graph.session.addExpense(cents, f.merchant.trim(), f.date, f.category, f.extractedBy)
                formState.value = ExpenseForm()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                formState.update { it.copy(saving = false, error = e.message ?: "Could not save.") }
            }
        }
    }

    fun markPaid(x: Expense) {
        viewModelScope.launch {
            try {
                graph.session.markPaid(x)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                noticeState.value = "Could not mark it paid: ${e.message ?: e.javaClass.simpleName}"
            }
        }
    }

    fun clearNotice() {
        noticeState.value = null
    }
}

private fun decode(context: Context, uri: Uri): Bitmap? = runCatching {
    if (Build.VERSION.SDK_INT >= 28) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, _, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    } else {
        @Suppress("DEPRECATION")
        MediaStore.Images.Media.getBitmap(context.contentResolver, uri)
    }
}.getOrNull()

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ExpensesScreen(vm: ExpensesViewModel) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val f by vm.form.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    val u = ui ?: return
    val c = LowercaseTheme.colors
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        BalanceLine(u)
        notice?.let { Notice(it, onDismiss = vm::clearNotice) }
        ExpenseFormPanel(u, f, vm)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            u.rows.forEach { e -> ExpenseRow(e, u, onPaid = vm::markPaid) }
        }
    }
}

@Composable
private fun BalanceLine(u: ExpensesUi) {
    val c = LowercaseTheme.colors
    val b = u.balance
    Column(Modifier.semantics(mergeDescendants = true) { heading() }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (b?.owedBy != null) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(u.names[b.owedBy]) }
                    append(" owes ")
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(u.names[b.owedBy.other]) }
                },
                style = MaterialTheme.typography.titleMedium,
                color = c.ink,
            )
            Text(dollars(b.cents), style = LowercaseTheme.type.amount, color = c.ink)
        } else {
            Text("All settled.", style = MaterialTheme.typography.titleMedium, color = c.ink)
        }
        Hint("split ${u.split.a}/${u.split.b}")
    }
}

private val CATEGORIES = ExpenseCategory.entries

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun ExpenseFormPanel(u: ExpensesUi, f: ExpenseForm, vm: ExpensesViewModel) {
    val c = LowercaseTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pickingDate by rememberSaveable { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) {
            scope.launch {
                val bitmap = withContext(Dispatchers.IO) { decode(context, uri) }
                if (bitmap != null) vm.onReceipt(bitmap) else vm.onReceiptUnreadable()
            }
        }
    }
    val other = u.mySeat?.other ?: Seat.A
    val line = c.lineStrong
    Panel(Modifier.fillMaxWidth(), border = c.line, spacing = 12.dp) {
        Column(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .drawBehind {
                    drawRoundRect(
                        color = line,
                        cornerRadius = CornerRadius(14.dp.toPx()),
                        style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f))),
                    )
                }
                .clickable(enabled = !f.reading, role = Role.Button, onClickLabel = "Choose a receipt photo") {
                    picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (f.reading) CircularProgressIndicator(Modifier.heightIn(max = 14.dp), color = c.pending, strokeWidth = 1.5.dp)
                Text(if (f.reading) "Reading the receipt…" else "Add a receipt photo", style = MaterialTheme.typography.titleSmall, color = c.ink)
            }
            Hint("read on this device when it can; location data is removed and the photo is never uploaded")
        }
        f.receipt?.let { r ->
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                Hint("Receipt read")
                AiChip(r)
                r.note?.let { Hint(it) }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedTextField(
                value = f.amount,
                onValueChange = { v -> vm.edit { it.copy(amount = v) } },
                modifier = Modifier.weight(1f),
                label = { Text("Amount ($)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                colors = fieldColors(),
                shape = LowercaseTheme.shapes.md,
            )
            OutlinedTextField(
                value = f.merchant,
                onValueChange = { v -> vm.edit { it.copy(merchant = v.take(200)) } },
                modifier = Modifier.weight(1.4f),
                label = { Text("For") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                colors = fieldColors(),
                shape = LowercaseTheme.shapes.md,
            )
        }
        SecondaryButton("Date: ${f.date}", onClick = { pickingDate = true })
        Text("Category", style = MaterialTheme.typography.labelMedium, color = c.ink2)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            CATEGORIES.forEach { cat ->
                FilterChip(
                    selected = f.category == cat,
                    onClick = { vm.edit { it.copy(category = cat) } },
                    label = { Text(cat.id) },
                    shape = LowercaseTheme.shapes.pill,
                    colors = FilterChipDefaults.filterChipColors(
                        containerColor = c.surface,
                        labelColor = c.ink2,
                        selectedContainerColor = c.ink,
                        selectedLabelColor = c.bg,
                    ),
                )
            }
        }
        f.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = c.threat) }
        PrimaryButton("Request ${u.names[other]}’s share", onClick = vm::submit, enabled = f.valid && u.mySeat != null, busy = f.saving)
    }
    if (pickingDate) {
        val state = rememberDatePickerState(initialSelectedDateMillis = LocalDate.parse(f.date).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { pickingDate = false },
            confirmButton = {
                GhostButton("OK", onClick = {
                    state.selectedDateMillis?.let { ms -> vm.edit { it.copy(date = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()) } }
                    pickingDate = false
                })
            },
            dismissButton = { GhostButton("Cancel", onClick = { pickingDate = false }) },
        ) {
            DatePicker(state = state)
        }
    }
}

@Composable
private fun ExpenseRow(e: Expense, u: ExpensesUi, onPaid: (Expense) -> Unit) {
    val c = LowercaseTheme.colors
    val other = e.paidBy.other
    Panel(Modifier.fillMaxWidth(), spacing = 6.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(dollars(e.amountCents)) }
                        append(" ${e.merchant}")
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.ink,
                )
                Hint("${e.category.id} · ${e.date} · paid by ${u.names[e.paidBy]}")
            }
            if (e.status == ExpenseStatus.REQUESTED && u.mySeat == other) {
                SecondaryButton("Mark paid", onClick = { onPaid(e) })
            } else {
                Text(
                    e.status.id,
                    Modifier.padding(start = 8.dp),
                    style = MaterialTheme.typography.labelMedium,
                    color = if (e.status == ExpenseStatus.PAID) c.ok else c.ink3,
                )
            }
        }
    }
}
