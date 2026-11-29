package app.lowercase

import android.os.Bundle
import androidx.activity.ComponentActivity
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
        enableEdgeToEdge()
        val graph = (application as LowercaseApp).graph
        setContent {
            LowercaseTheme {
                Surface(Modifier.fillMaxSize()) {
                    LowercaseNav(graph)
                }
            }
        }
    }
}
