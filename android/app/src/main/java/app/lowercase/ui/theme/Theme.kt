package app.lowercase.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Placeholder palette; the design pass replaces these tokens with the chosen web ones.
private val Light = lightColorScheme(
    primary = Color(0xFF2F5D50),
    secondary = Color(0xFF6B6157),
    background = Color(0xFFF7F3EE),
    surface = Color(0xFFFFFBF7),
    error = Color(0xFFB3261E),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF8FC7B4),
    secondary = Color(0xFFCFC3B6),
    background = Color(0xFF171512),
    surface = Color(0xFF211E1A),
)

@Composable
fun LowercaseTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
}
