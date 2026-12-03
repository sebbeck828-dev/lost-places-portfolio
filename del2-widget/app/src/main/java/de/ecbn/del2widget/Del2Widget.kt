package de.ecbn.del2widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle

class Del2Widget : AppWidgetProvider() {

    // Zeichnet nur aus dem Zwischenspeicher. Netzwerk macht ausschließlich der RefreshWorker –
    // so entsteht keine Endlosschleife aus Widget-Update und WorkManager.
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        RefreshWorker.schedule(context)
        WidgetRenderer.updateAll(context)
    }

    override fun onEnabled(context: Context) {
        RefreshWorker.schedule(context)
        RefreshWorker.refreshNow(context)
    }

    override fun onDisabled(context: Context) {
        RefreshWorker.cancel(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        WidgetRenderer.updateAll(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_REFRESH) {
            WidgetRenderer.updateAll(context, loading = true)
            RefreshWorker.refreshNow(context)
        }
    }

    companion object {
        const val ACTION_REFRESH = "de.ecbn.del2widget.ACTION_REFRESH"
    }
}
