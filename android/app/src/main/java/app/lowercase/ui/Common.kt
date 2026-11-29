package app.lowercase.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.Source
import app.lowercase.ui.theme.LowercaseTheme

/** ViewModel factory with the app graph, for `viewModel(factory = graphFactory(graph) { ThreadViewModel(it) })`. */
inline fun <reified VM : ViewModel> graphFactory(graph: AppGraph, crossinline create: (AppGraph) -> VM): ViewModelProvider.Factory =
    viewModelFactory { initializer { create(graph) } }

/** Minimum touch target for everything tappable. */
val TouchTarget: Dp = 48.dp

// ---------- chips and tags ----------

@Composable
fun toneColor(tone: ChipTone?): Color {
    val c = LowercaseTheme.colors
    return when (tone) {
        ChipTone.ON_DEVICE -> c.device
        ChipTone.IN_CLOUD -> c.cloud
        ChipTone.RULES -> c.rules
        ChipTone.PENDING -> c.pending
        null -> c.rules
    }
}

@Composable
private fun Dot(color: Color) {
    Box(Modifier.size(6.dp).background(color, CircleShape))
}

/** A pill with a status dot; read as one phrase by screen readers. */
@Composable
fun StatusChip(text: String, tone: ChipTone?, modifier: Modifier = Modifier, spoken: String = text) {
    val c = LowercaseTheme.colors
    Row(
        modifier
            .clearAndSetSemantics { contentDescription = spoken }
            .border(1.dp, c.line, LowercaseTheme.shapes.pill)
            .background(c.surface, LowercaseTheme.shapes.pill)
            .padding(horizontal = 9.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Dot(toneColor(tone))
        Text(text, style = MaterialTheme.typography.labelSmall, color = c.ink2, maxLines = 2)
    }
}

/** Where an AI answer came from, on every AI output: source, model (cloud) and latency. */
@Composable
fun AiChip(source: Source, latencyMs: Long?, model: String?, modifier: Modifier = Modifier) {
    val label = aiChipLabel(source, latencyMs, model)
    StatusChip(label, toneOf(source), modifier, spoken = "Answered: $label")
}

@Composable
fun AiChip(result: AIResult<*>, modifier: Modifier = Modifier) = AiChip(result.source, result.latencyMs, result.model, modifier)

/** Small outlined label (message meta, statuses). */
@Composable
fun Tag(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = LowercaseTheme.colors.ink3,
    mono: Boolean = false,
    lock: Boolean = false,
    spoken: String? = null,
) {
    val c = LowercaseTheme.colors
    Row(
        modifier
            .then(if (spoken != null) Modifier.clearAndSetSemantics { contentDescription = spoken } else Modifier)
            .border(1.dp, c.line, LowercaseTheme.shapes.pill)
            .padding(horizontal = 7.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (lock) Icon(LcIcons.Lock, contentDescription = null, tint = color, modifier = Modifier.size(10.dp))
        Text(text, style = if (mono) LowercaseTheme.type.monoSmall else LowercaseTheme.type.meta, color = color, maxLines = 1)
    }
}

/** Upper-case section label ("FACTS FIRST", "SWAP REQUEST"). */
@Composable
fun Overline(text: String, modifier: Modifier = Modifier, color: Color = LowercaseTheme.colors.ink3) {
    Text(text.uppercase(), modifier, style = LowercaseTheme.type.overline, color = color)
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, color = LowercaseTheme.colors.ink)
}

@Composable
fun Hint(text: String, modifier: Modifier = Modifier, color: Color = LowercaseTheme.colors.ink3) {
    Text(text, modifier, style = MaterialTheme.typography.bodySmall, color = color)
}

// ---------- containers ----------

/** The bordered surface used for cards, the composer and the facts view. */
@Composable
fun Panel(
    modifier: Modifier = Modifier,
    border: Color = LowercaseTheme.colors.lineStrong,
    background: Color = LowercaseTheme.colors.surface,
    large: Boolean = false,
    padding: PaddingValues = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
    spacing: Dp = 8.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val shape = if (large) LowercaseTheme.shapes.lg else LowercaseTheme.shapes.md
    Column(
        modifier.border(1.dp, border, shape).background(background, shape).padding(padding),
        verticalArrangement = Arrangement.spacedBy(spacing),
        content = content,
    )
}

// ---------- buttons (48dp targets) ----------

private val ButtonPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp)

/** Accent button for the main action of a block. */
@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, busy: Boolean = false) {
    val c = LowercaseTheme.colors
    Button(
        onClick = onClick,
        enabled = enabled && !busy,
        modifier = modifier.heightIn(min = TouchTarget),
        shape = LowercaseTheme.shapes.pill,
        contentPadding = ButtonPadding,
        colors = ButtonDefaults.buttonColors(
            containerColor = c.primary,
            contentColor = c.onPrimary,
            disabledContainerColor = c.primary.copy(alpha = 0.35f),
            disabledContentColor = c.onPrimary,
        ),
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(16.dp), color = c.onPrimary, strokeWidth = 2.dp)
            Box(Modifier.size(8.dp))
        }
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/** Outlined button for secondary actions. */
@Composable
fun SecondaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val c = LowercaseTheme.colors
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = TouchTarget),
        shape = LowercaseTheme.shapes.pill,
        contentPadding = ButtonPadding,
        border = BorderStroke(1.dp, if (enabled) c.lineStrong else c.line),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = c.surface, contentColor = c.ink, disabledContentColor = c.ink3),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/** Borderless button. */
@Composable
fun GhostButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, color: Color = LowercaseTheme.colors.ink) {
    TextButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = TouchTarget),
        shape = LowercaseTheme.shapes.pill,
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = color, disabledContentColor = LowercaseTheme.colors.ink3),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/** Underlined accent text action ("Show original", "Send as written"). */
@Composable
fun LinkButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = LowercaseTheme.colors.accent) {
    TextButton(
        onClick = onClick,
        modifier = modifier.heightIn(min = TouchTarget),
        contentPadding = PaddingValues(horizontal = 4.dp, vertical = 10.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = color),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(textDecoration = TextDecoration.Underline))
    }
}

/** Red button for erasing data. */
@Composable
fun DangerButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val c = LowercaseTheme.colors
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = TouchTarget),
        shape = LowercaseTheme.shapes.pill,
        contentPadding = ButtonPadding,
        colors = ButtonDefaults.buttonColors(containerColor = c.threat, contentColor = c.onAccent),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
fun ButtonRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically, content = content)
}

@Composable
fun NotConfiguredBanner(missing: List<String>, modifier: Modifier = Modifier) {
    val c = LowercaseTheme.colors
    Panel(modifier.fillMaxWidth(), border = c.threat, background = c.threatSoft) {
        Text("Not configured", style = MaterialTheme.typography.titleSmall, color = c.threat)
        Text(
            "This build has no Firebase settings, so sign-in, sync and cloud models are off. Rules-only checks still " +
                "work. Add ${missing.joinToString(", ")} to android/local.properties and rebuild.",
            style = MaterialTheme.typography.bodySmall,
            color = c.ink2,
        )
    }
}

/** Shown in emulator builds, so a screenshot never passes for the real project. */
@Composable
fun EmulatorBanner(host: String, modifier: Modifier = Modifier) {
    val c = LowercaseTheme.colors
    Panel(modifier.fillMaxWidth(), border = c.line, background = c.field, padding = PaddingValues(horizontal = 12.dp, vertical = 8.dp), spacing = 2.dp) {
        Text("Emulator mode", style = MaterialTheme.typography.labelMedium, color = c.ink)
        Text(
            "Auth, Firestore and Functions use the local emulators at $host (project demo-lowercase). Cloud AI calls fail here, so checks fall back to rules.",
            style = MaterialTheme.typography.bodySmall,
            color = c.ink2,
        )
    }
}
