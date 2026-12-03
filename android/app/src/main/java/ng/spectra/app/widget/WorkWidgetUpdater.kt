package ng.spectra.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import ng.spectra.app.R
import ng.spectra.app.ui.LaunchRequest

/** What the widget shows: how many things need him, how many are running, and the one line that says so. */
data class WidgetModel(val needsYou: Int, val running: Int, val line: String)

/**
 * Builds the widget's picture and pushes it. Only counts are ever shown or stored, never what a
 * task or a message says, so nothing private sits on a home screen. A count older than three hours
 * is not trusted: the widget says so rather than claim that nothing needs him.
 */
object WorkWidgetUpdater {
    private const val PREFS = "spectra_widget"
    const val STALE_MS = 3L * 60 * 60 * 1000

    fun model(needsYou: Int, running: Int): WidgetModel = WidgetModel(
        needsYou,
        running,
        when {
            needsYou == 1 -> "1 needs you"
            needsYou > 1 -> "$needsYou need you"
            running > 0 -> "$running running"
            else -> "Nothing needs you"
        },
    )

    /** Shown when nothing has been heard for a while (the connection is off, or the phone has been out of reach). */
    fun stale() = WidgetModel(0, 0, "Tap to check on her")

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun remember(context: Context, model: WidgetModel, now: Long) {
        prefs(context).edit().putInt("needs", model.needsYou).putInt("running", model.running).putLong("at", now).apply()
    }

    /** The last thing heard, or the stale line when it is too old or nothing was ever heard. */
    fun current(context: Context, now: Long): WidgetModel {
        val p = prefs(context)
        val at = p.getLong("at", 0L)
        if (at == 0L || now - at > STALE_MS) return stale()
        return model(p.getInt("needs", 0), p.getInt("running", 0))
    }

    fun render(context: Context, model: WidgetModel): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_work)
        views.setTextViewText(R.id.widget_line, model.line)
        views.setTextViewText(R.id.widget_badge, model.needsYou.toString())
        views.setViewVisibility(R.id.widget_badge, if (model.needsYou > 0) View.VISIBLE else View.GONE)
        views.setContentDescription(R.id.widget_root, "Spectra. ${model.line}. Opens everything she is doing.")
        views.setContentDescription(R.id.widget_ask, "Ask Spectra")
        views.setOnClickPendingIntent(R.id.widget_root, open(context, LaunchRequest.Work, 1))
        views.setOnClickPendingIntent(R.id.widget_ask, open(context, LaunchRequest.Ask, 2))
        return views
    }

    private fun open(context: Context, request: LaunchRequest, code: Int): PendingIntent =
        PendingIntent.getActivity(context, code, LaunchRequest.intentFor(context, request), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Remembers [model] and redraws every widget on the home screen. */
    fun push(context: Context, model: WidgetModel, now: Long = System.currentTimeMillis()) {
        remember(context, model, now)
        redraw(context, model)
    }

    fun redraw(context: Context, model: WidgetModel) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, WorkWidget::class.java))
        if (ids.isNotEmpty()) manager.updateAppWidget(ids, render(context, model))
    }
}
