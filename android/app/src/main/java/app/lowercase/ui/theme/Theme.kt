package app.lowercase.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Every colour, type style and corner radius of the app lives in this file (the web's tokens.css, in Compose).
// Screens read semantic names (LowercaseTheme.colors.heat, LowercaseTheme.type.mono) and never raw values.

@Immutable
data class LowercaseColors(
    val bg: Color,
    val surface: Color,
    val field: Color,
    val ink: Color,
    val ink2: Color,
    /** Muted text; still 4.5:1 on [bg]. */
    val ink3: Color,
    val line: Color,
    val lineStrong: Color,
    val accent: Color,
    val onAccent: Color,
    val accentSoft: Color,
    /** Locked facts (dates, times, amounts, names) in drafts and in the facts view. */
    val fact: Color,
    val heat: Color,
    val heatSoft: Color,
    val threat: Color,
    val threatSoft: Color,
    val ok: Color,
    /** Status dot: answered on this device. */
    val device: Color,
    /** Status dot: answered in the cloud. */
    val cloud: Color,
    /** Status dot: rules only or unknown. */
    val rules: Color,
    /** Status dot: something in progress. */
    val pending: Color,
    /** Calendar day tints per seat. */
    val seatA: Color,
    val seatB: Color,
    /** Primary action: an ink button with background-coloured text. */
    val primary: Color,
    val onPrimary: Color,
    /** The parent's own message bubbles. */
    val mine: Color,
    val onMine: Color,
    val scrim: Color,
)

private val Light = LowercaseColors(
    bg = Color(0xFFF2F0EB),
    surface = Color(0xFFFBFAF7),
    field = Color(0xFFE9E6DF),
    ink = Color(0xFF141412),
    ink2 = Color(0xFF4E4B45),
    ink3 = Color(0xFF6F6B63),
    line = Color(0x1A141412),
    lineStrong = Color(0x2E141412),
    accent = Color(0xFF2443D6),
    onAccent = Color(0xFFFFFFFF),
    accentSoft = Color(0x1A2443D6),
    fact = Color(0xFF2443D6),
    heat = Color(0xFFD9472B),
    heatSoft = Color(0x1FD9472B),
    threat = Color(0xFFC4262E),
    threatSoft = Color(0x1AC4262E),
    ok = Color(0xFF1F7A4C),
    device = Color(0xFF1F7A4C),
    cloud = Color(0xFF6A5ACD),
    rules = Color(0xFF8A867E),
    pending = Color(0xFF2443D6),
    seatA = Color(0x172443D6),
    seatB = Color(0x24D98E12),
    primary = Color(0xFF141412),
    onPrimary = Color(0xFFF2F0EB),
    mine = Color(0xFF141412),
    onMine = Color(0xFFF2F0EB),
    scrim = Color(0x66141412),
)

@Immutable
data class LowercaseType(
    val wordmark: TextStyle,
    /** Small upper-case section labels ("FACTS FIRST", "SWAP REQUEST"); callers upper-case the text. */
    val overline: TextStyle,
    val meta: TextStyle,
    val mono: TextStyle,
    val monoSmall: TextStyle,
    val amount: TextStyle,
    /** The 6-character seat code as it is typed. */
    val code: TextStyle,
)

private val Sans = FontFamily.Default

private val Type = LowercaseType(
    wordmark = TextStyle(fontFamily = Sans, fontWeight = FontWeight.SemiBold, fontSize = 20.sp, letterSpacing = (-0.3).sp),
    overline = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 11.5.sp, lineHeight = 15.sp, letterSpacing = 0.7.sp),
    meta = TextStyle(fontFamily = Sans, fontSize = 12.sp, lineHeight = 16.sp),
    mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 18.sp),
    monoSmall = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, lineHeight = 15.sp),
    amount = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 28.sp, lineHeight = 34.sp, letterSpacing = (-0.4).sp),
    code = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 20.sp, lineHeight = 26.sp, letterSpacing = 4.sp),
)

private val Material = Typography(
    headlineSmall = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 22.sp, lineHeight = 28.sp),
    titleLarge = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 20.sp, lineHeight = 26.sp),
    titleMedium = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 22.sp),
    titleSmall = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontFamily = Sans, fontSize = 16.sp, lineHeight = 23.sp),
    bodyMedium = TextStyle(fontFamily = Sans, fontSize = 14.5.sp, lineHeight = 21.sp),
    bodySmall = TextStyle(fontFamily = Sans, fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 12.5.sp, lineHeight = 16.sp),
    labelSmall = TextStyle(fontFamily = Sans, fontWeight = FontWeight.Medium, fontSize = 11.5.sp, lineHeight = 15.sp),
)

@Immutable
data class LowercaseShapes(
    val xs: RoundedCornerShape,
    val sm: RoundedCornerShape,
    val md: RoundedCornerShape,
    val lg: RoundedCornerShape,
    val pill: RoundedCornerShape,
)

private val Radii = LowercaseShapes(
    xs = RoundedCornerShape(4.dp),
    sm = RoundedCornerShape(8.dp),
    md = RoundedCornerShape(14.dp),
    lg = RoundedCornerShape(20.dp),
    pill = RoundedCornerShape(percent = 50),
)

private fun scheme(c: LowercaseColors) = lightColorScheme(
    primary = c.primary,
    onPrimary = c.onPrimary,
    primaryContainer = c.accentSoft,
    onPrimaryContainer = c.ink,
    secondary = c.accent,
    onSecondary = c.onAccent,
    secondaryContainer = c.accentSoft,
    onSecondaryContainer = c.ink,
    tertiary = c.ok,
    onTertiary = c.onAccent,
    background = c.bg,
    onBackground = c.ink,
    surface = c.bg,
    onSurface = c.ink,
    surfaceVariant = c.field,
    onSurfaceVariant = c.ink2,
    surfaceTint = c.bg,
    surfaceBright = c.surface,
    surfaceDim = c.field,
    surfaceContainerLowest = c.surface,
    surfaceContainerLow = c.surface,
    surfaceContainer = c.surface,
    surfaceContainerHigh = c.surface,
    surfaceContainerHighest = c.field,
    inverseSurface = c.ink,
    inverseOnSurface = c.bg,
    inversePrimary = c.bg,
    outline = c.ink3,
    outlineVariant = c.line,
    error = c.threat,
    onError = c.onAccent,
    errorContainer = c.threatSoft,
    onErrorContainer = c.threat,
    scrim = c.scrim,
)

private val LocalColors = staticCompositionLocalOf { Light }
private val LocalType = staticCompositionLocalOf { Type }
private val LocalShapes = staticCompositionLocalOf { Radii }

/** Semantic tokens for the screens: `LowercaseTheme.colors.heat`, `LowercaseTheme.type.mono`, `LowercaseTheme.shapes.lg`. */
object LowercaseTheme {
    val colors: LowercaseColors
        @Composable @ReadOnlyComposable
        get() = LocalColors.current

    val type: LowercaseType
        @Composable @ReadOnlyComposable
        get() = LocalType.current

    val shapes: LowercaseShapes
        @Composable @ReadOnlyComposable
        get() = LocalShapes.current
}

/** Light only, like the web app; a dark palette slots in here. */
@Composable
fun LowercaseTheme(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalColors provides Light, LocalType provides Type, LocalShapes provides Radii) {
        MaterialTheme(
            colorScheme = scheme(Light),
            typography = Material,
            shapes = Shapes(extraSmall = Radii.xs, small = Radii.sm, medium = Radii.md, large = Radii.lg, extraLarge = Radii.lg),
            content = content,
        )
    }
}
