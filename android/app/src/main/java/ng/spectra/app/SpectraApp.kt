package ng.spectra.app

import android.app.Application

class SpectraApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
        registerActivityLifecycleCallbacks(graph.foreground)
    }
}
