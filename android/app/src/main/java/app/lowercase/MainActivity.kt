package app.lowercase

import android.os.Bundle
import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import app.lowercase.ui.LowercaseNav
import app.lowercase.ui.theme.LowercaseTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Light only, like the web: dark bar icons on the warm background whatever the system theme.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        val graph = (application as LowercaseApp).graph
        graph.device.start()
        setContent {
            LowercaseTheme {
                Surface(Modifier.fillMaxSize()) {
                    LowercaseNav(graph)
                }
            }
        }
    }
}
