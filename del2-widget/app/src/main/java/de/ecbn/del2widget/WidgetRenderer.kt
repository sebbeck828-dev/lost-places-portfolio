package de.ecbn.del2widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

object WidgetRenderer {

    private val zone get() = ZoneId.systemDefault()
    private val dayFmt = DateTimeFormatter.ofPattern("EE dd.MM.", Locale.GERMAN)
    private val dayTimeFmt = DateTimeFormatter.ofPattern("EE dd.MM. HH:mm", Locale.GERMAN)
    private val timeFmt = DateTimeFormatter.ofPattern("HH:mm", Locale.GERMAN)

    private const val TABLE_ROWS = 5
    private val rowIds = listOf(
        Triple(R.id.row1_pos, R.id.row1_team, R.id.row1_pts),
        Triple(R.id.row2_pos, R.id.row2_team, R.id.row2_pts),
        Triple(R.id.row3_pos, R.id.row3_team, R.id.row3_pts),
        Triple(R.id.row4_pos, R.id.row4_team, R.id.row4_pts),
        Triple(R.id.row5_pos, R.id.row5_team, R.id.row5_pts),
    )

    fun updateAll(context: Context, loading: Boolean = false) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, Del2Widget::class.java))
        if (ids.isEmpty()) return
        val repo = Del2Repository(context)
        val small = build(context, repo, R.layout.widget_small, loading)
        val large = build(context, repo, R.layout.widget_large, loading)
        val views = if (Build.VERSION.SDK_INT >= 31) {
            // Android 12+: der Launcher wählt je nach Widget-Größe das passende Layout.
            RemoteViews(mapOf(SizeF(110f, 80f) to small, SizeF(250f, 180f) to large))
        } else large
        ids.forEach { manager.updateAppWidget(it, views) }
    }

    private fun build(context: Context, repo: Del2Repository, layout: Int, loading: Boolean): RemoteViews {
        val v = RemoteViews(context.packageName, layout)
        val teamId = repo.teamId
        val games = repo.cachedGames()
        val nowSec = System.currentTimeMillis() / 1000
        val overview = Del2Data.overview(games, nowSec)
        val standings = repo.cachedStandings()
        val own = standings.firstOrNull { it.team.id == teamId }

        v.setTextViewText(R.id.team_label, BuildConfig.TEAM_LABEL)
        v.setTextViewText(R.id.rank, own?.let { "Platz ${it.position} · ${it.points} Pkt" } ?: "")

        // Hauptzeile: laufendes Spiel, sonst nächstes Spiel.
        val live = overview.live
        val next = overview.next
        when {
            live != null -> {
                v.setTextViewText(R.id.headline_label, "● LIVE · ${Del2Data.periodText(live.status).uppercase()}")
                v.setTextColor(R.id.headline_label, context.getColor(R.color.live))
                v.setTextViewText(
                    R.id.headline,
                    "${Del2Data.resultText(live, teamId)}  ${Del2Data.opponentText(live, teamId)}"
                )
            }
            next != null -> {
                v.setTextViewText(R.id.headline_label, "NÄCHSTES SPIEL")
                v.setTextColor(R.id.headline_label, context.getColor(R.color.text_muted))
                v.setTextViewText(
                    R.id.headline,
                    "${format(next.timestamp, dayTimeFmt)}  ${Del2Data.opponentText(next, teamId)}"
                )
            }
            else -> {
                v.setTextViewText(R.id.headline_label, "NÄCHSTES SPIEL")
                v.setTextColor(R.id.headline_label, context.getColor(R.color.text_muted))
                v.setTextViewText(R.id.headline, if (games.isEmpty()) "Noch keine Daten" else "Kein Spiel angesetzt")
            }
        }

        val last = overview.last
        v.setTextViewText(
            R.id.last_game,
            last?.let {
                "Zuletzt ${format(it.timestamp, dayFmt)}: ${Del2Data.resultText(it, teamId)} ${Del2Data.opponentText(it, teamId)}"
            } ?: ""
        )

        if (layout == R.layout.widget_large) {
            val window = Del2Data.tableWindow(standings, teamId, TABLE_ROWS)
            rowIds.forEachIndexed { i, (posId, teamIdView, ptsId) ->
                val row = window.getOrNull(i)
                val highlight = context.getColor(if (row?.team?.id == teamId) R.color.accent else R.color.text_secondary)
                v.setTextViewText(posId, row?.position?.toString() ?: "")
                v.setTextViewText(teamIdView, row?.let { Del2Data.shortName(it.team.name) } ?: "")
                v.setTextViewText(ptsId, row?.let { "${it.played} Sp  ${it.points}" } ?: "")
                v.setTextColor(posId, highlight)
                v.setTextColor(teamIdView, highlight)
                v.setTextColor(ptsId, highlight)
            }
        }

        val status = when {
            loading -> "Aktualisiere…"
            repo.lastError != null -> "⚠ ${repo.lastError}"
            repo.lastUpdate > 0 -> "Stand ${format(repo.lastUpdate / 1000, timeFmt)}"
            else -> ""
        }
        v.setTextViewText(R.id.status, status)
        v.setViewVisibility(R.id.progress, if (loading) View.VISIBLE else View.GONE)

        // Tippen: ohne Schlüssel in die Einstellungen, sonst zur DEL2-Website.
        val tap = if (repo.apiKey.isBlank()) {
            Intent(context, MainActivity::class.java)
        } else {
            Intent(Intent.ACTION_VIEW, Uri.parse("https://www.del-2.org/"))
        }
        v.setOnClickPendingIntent(
            R.id.widget_root,
            PendingIntent.getActivity(context, 0, tap, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        )
        v.setOnClickPendingIntent(
            R.id.refresh,
            PendingIntent.getBroadcast(
                context, 1,
                Intent(context, Del2Widget::class.java).setAction(Del2Widget.ACTION_REFRESH),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        )
        return v
    }

    private fun format(epochSeconds: Long, fmt: DateTimeFormatter): String =
        Instant.ofEpochSecond(epochSeconds).atZone(zone).format(fmt)
}
