package ng.spectra.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context

/**
 * The home-screen widget. It draws what was last heard (or the stale line) whenever Android asks, which
 * is when it is first placed and every half hour; the live connection pushes fresher counts in between.
 */
class WorkWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val model = WorkWidgetUpdater.current(context, System.currentTimeMillis())
        appWidgetManager.updateAppWidget(appWidgetIds, WorkWidgetUpdater.render(context, model))
    }
}
