package app.lowercase.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

// The few line icons the app needs, drawn here instead of pulling in an icon library. Tinted by the Icon composable.

private fun icon(name: String, block: ImageVector.Builder.() -> ImageVector.Builder): ImageVector =
    ImageVector.Builder(name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        .block()
        .build()

private val Ink = SolidColor(Color.Black)

object LcIcons {
    val Lock: ImageVector = icon("Lock") {
        path(fill = Ink) {
            moveTo(6.5f, 10.5f)
            lineTo(17.5f, 10.5f)
            quadTo(19f, 10.5f, 19f, 12f)
            lineTo(19f, 19.5f)
            quadTo(19f, 21f, 17.5f, 21f)
            lineTo(6.5f, 21f)
            quadTo(5f, 21f, 5f, 19.5f)
            lineTo(5f, 12f)
            quadTo(5f, 10.5f, 6.5f, 10.5f)
            close()
        }
        path(stroke = Ink, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round) {
            moveTo(8f, 10.5f)
            lineTo(8f, 7.5f)
            arcTo(4f, 4f, 0f, isMoreThanHalf = false, isPositiveArc = true, x1 = 16f, y1 = 7.5f)
            lineTo(16f, 10.5f)
        }
    }

    val Close: ImageVector = icon("Close") {
        path(stroke = Ink, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round) {
            moveTo(6f, 6f)
            lineTo(18f, 18f)
            moveTo(18f, 6f)
            lineTo(6f, 18f)
        }
    }

    val ChevronLeft: ImageVector = icon("ChevronLeft") {
        path(stroke = Ink, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(15f, 5f)
            lineTo(8f, 12f)
            lineTo(15f, 19f)
        }
    }

    val ChevronRight: ImageVector = icon("ChevronRight") {
        path(stroke = Ink, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(9f, 5f)
            lineTo(16f, 12f)
            lineTo(9f, 19f)
        }
    }

    val Back: ImageVector = icon("Back") {
        path(stroke = Ink, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(20f, 12f)
            lineTo(5f, 12f)
            moveTo(11f, 5f)
            lineTo(4f, 12f)
            lineTo(11f, 19f)
        }
    }
}
