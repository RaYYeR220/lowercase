package app.lowercase

import android.app.Application
import app.lowercase.data.PushService

class LowercaseApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
        PushService.createChannel(this)
    }
}
