package de.lostandfound.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import java.util.concurrent.Executors

/**
 * Homescreen-Widget: zeigt ein zufälliges Foto aus der Lost&Found-Galerie.
 * Tippen aufs Foto öffnet das Album auf der Website, der Pfeil-Button zeigt das nächste Foto.
 */
class LostPlacesWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        refresh(context, ids)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_SHUFFLE) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, LostPlacesWidget::class.java))
            refresh(context, ids)
        }
    }

    private fun refresh(context: Context, ids: IntArray) {
        if (ids.isEmpty()) return
        val manager = AppWidgetManager.getInstance(context)
        val app = context.applicationContext

        // Ladezustand anzeigen, ohne das alte Foto zu entfernen.
        ids.forEach { id ->
            manager.partiallyUpdateAppWidget(id, RemoteViews(app.packageName, R.layout.widget_lost_places).apply {
                setViewVisibility(R.id.widget_progress, View.VISIBLE)
            })
        }

        // Netzwerkzugriff im Hintergrund; goAsync hält den Receiver am Leben.
        val pending = goAsync()
        executor.execute {
            try {
                val repo = PortfolioRepository(app)
                val photos = repo.loadPhotos()
                ids.forEach { id ->
                    val photo = photos.randomOrNull()
                    val bitmap = photo?.let { repo.loadBitmap(it.imageUrl) }
                    manager.updateAppWidget(id, buildViews(app, repo, photo, bitmap != null).apply {
                        if (bitmap != null) setImageViewBitmap(R.id.widget_image, bitmap)
                    })
                }
            } finally {
                pending.finish()
            }
        }
    }

    private fun buildViews(
        context: Context,
        repo: PortfolioRepository,
        photo: Photo?,
        hasImage: Boolean,
    ): RemoteViews = RemoteViews(context.packageName, R.layout.widget_lost_places).apply {
        setViewVisibility(R.id.widget_progress, View.GONE)

        if (photo != null && hasImage) {
            setTextViewText(R.id.widget_title, photo.albumTitle)
            setTextViewText(
                R.id.widget_meta,
                listOf(photo.category, photo.date).filter { it.isNotBlank() }.joinToString("  ·  ").uppercase()
            )
            setViewVisibility(R.id.widget_empty, View.GONE)
        } else {
            setTextViewText(R.id.widget_title, context.getString(R.string.widget_offline_title))
            setTextViewText(R.id.widget_meta, context.getString(R.string.widget_offline_meta))
            setViewVisibility(R.id.widget_empty, View.VISIBLE)
        }

        val link = photo?.let { repo.albumLink(it.albumId) } ?: BuildConfig.SITE_URL
        val openSite = PendingIntent.getActivity(
            context, 0,
            Intent(Intent.ACTION_VIEW, Uri.parse(link)),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        setOnClickPendingIntent(R.id.widget_root, openSite)

        val shuffle = PendingIntent.getBroadcast(
            context, 1,
            Intent(context, LostPlacesWidget::class.java).setAction(ACTION_SHUFFLE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        setOnClickPendingIntent(R.id.widget_shuffle, shuffle)
    }

    companion object {
        const val ACTION_SHUFFLE = "de.lostandfound.widget.ACTION_SHUFFLE"
        private val executor = Executors.newSingleThreadExecutor()
    }
}
