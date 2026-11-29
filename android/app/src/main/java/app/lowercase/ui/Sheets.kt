package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.lowercase.ui.theme.LowercaseTheme

/** A bottom sheet with a title and a close button (the web's Modal). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val c = LowercaseTheme.colors
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = c.surface,
        contentColor = c.ink,
        scrimColor = c.scrim,
    ) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 16.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = onClose) { Icon(LcIcons.Close, contentDescription = "Close", tint = c.ink2) }
            }
            content()
        }
    }
}

private const val HOTLINE_TEL = "tel:18007997233"

/** Help for a parent who feels unsafe. Text as on the web (Modals.tsx SafetySheet). */
@Composable
fun SafetySheet(onClose: () -> Unit) {
    val c = LowercaseTheme.colors
    val uri = LocalUriHandler.current
    Sheet("If you feel unsafe", onClose) {
        Text("If you are in immediate danger, call your local emergency number (911 in the US).", style = MaterialTheme.typography.bodyLarge)
        Text(
            buildAnnotatedString {
                append("The National Domestic Violence Hotline is free and confidential, 24/7: call ")
                withLink(LinkAnnotation.Url(HOTLINE_TEL, TextLinkStyles(SpanStyle(color = c.accent, textDecoration = TextDecoration.Underline)))) {
                    append("1-800-799-7233")
                }
                append(" or text START to 88788.")
            },
            style = MaterialTheme.typography.bodyLarge,
        )
        SecondaryButton("Call 1-800-799-7233", onClick = { uri.openUri(HOTLINE_TEL) })
        Hint(
            "lowercase never shares your location and never asks for it. Threats stay in your record exactly as written; " +
                "export the record for your lawyer from the Record tab.",
        )
    }
}

/**
 * "Talk it through first": a private conversation with a calm coach before replying, over the reply helper's cloud
 * chat. The web's voice call (Gemini Live) is not on Android yet.
 */
@Composable
fun CooldownSheet(vm: ThreadViewModel, context: String, onClose: () -> Unit) {
    val chats by vm.chats.collectAsStateWithLifecycle()
    val state = chats.getValue(ChatKind.COOLDOWN)
    Sheet("Talk it through first", onClose) {
        Text(
            "A short private conversation with a calm coach before you reply. It runs in the cloud while it is open; nothing is added to the record.",
            style = MaterialTheme.typography.bodyMedium,
        )
        Original(context.take(300))
        Column(Modifier.heightIn(max = 360.dp)) {
            ChatPanel(
                state = state,
                hint = "Private to you. The voice call is on the web app.",
                placeholder = "What do you want to say?",
                initial = "Help me calm down before I reply.",
                onAsk = { vm.ask(ChatKind.COOLDOWN, it) },
            )
        }
    }
}
