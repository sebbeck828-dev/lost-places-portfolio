package de.ecbn.del2widget

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Holt Spiele und Tabelle von API-Sports und speichert die Rohantworten lokal.
 * Das Widget zeichnet immer aus diesem Zwischenspeicher, damit es auch offline etwas zeigt.
 *
 * Abfragen pro Tag bleiben weit unter dem kostenlosen Limit (100/Tag):
 * Spiele stündlich, während eines Spiels alle 15 Minuten, Tabelle alle 6 Stunden und nach Spielende.
 */
class Del2Repository(context: Context) {

    private val prefs = context.getSharedPreferences("del2", Context.MODE_PRIVATE)

    var apiKey: String
        get() = prefs.getString(KEY_API, "").orEmpty()
        set(value) = prefs.edit().putString(KEY_API, value.trim()).remove(KEY_RESOLVED_AT).apply()

    val teamId get() = prefs.getInt(KEY_TEAM_ID, -1)
    val teamName get() = prefs.getString(KEY_TEAM_NAME, null)
    val season get() = prefs.getInt(KEY_SEASON, -1)
    val lastError get() = prefs.getString(KEY_ERROR, null)
    val lastUpdate get() = prefs.getLong(KEY_OK_AT, 0L)

    fun cachedGames(): List<Game> =
        prefs.getString(KEY_GAMES, null)?.let { runCatching { Del2Data.parseGames(it) }.getOrNull() }.orEmpty()

    fun cachedStandings(): List<StandingRow> =
        prefs.getString(KEY_STANDINGS, null)
            ?.let { runCatching { Del2Data.parseStandings(it, teamId) }.getOrNull() }.orEmpty()

    /** Aktualisiert, was fällig ist. [force] = Nutzer hat auf Aktualisieren getippt. */
    fun refresh(force: Boolean) {
        if (apiKey.isBlank()) {
            prefs.edit().putString(KEY_ERROR, "Kein API-Schlüssel – in der App eintragen").apply()
            return
        }
        try {
            val now = System.currentTimeMillis()
            if (teamId < 0 || now - prefs.getLong(KEY_RESOLVED_AT, 0) > 7 * DAY) resolveTeam()

            val nowSec = now / 1000
            val inGame = Del2Data.isGameWindow(cachedGames(), nowSec)
            if (force || inGame || now - prefs.getLong(KEY_GAMES_AT, 0) > HOUR) {
                val body = get("games?league=${league()}&season=$season&team=$teamId")
                prefs.edit().putString(KEY_GAMES, body).putLong(KEY_GAMES_AT, now).apply()
            }

            val standingsAt = prefs.getLong(KEY_STANDINGS_AT, 0)
            val lastFinished = cachedGames().lastOrNull { it.isFinished }
            val finishedSinceStandings = lastFinished != null &&
                (lastFinished.timestamp + 3 * 3600) * 1000 > standingsAt
            if (force || now - standingsAt > 6 * HOUR || finishedSinceStandings) {
                val body = get("standings?league=${league()}&season=$season")
                prefs.edit().putString(KEY_STANDINGS, body).putLong(KEY_STANDINGS_AT, now).apply()
            }

            prefs.edit().remove(KEY_ERROR).putLong(KEY_OK_AT, now).apply()
        } catch (e: Exception) {
            prefs.edit().putString(KEY_ERROR, e.message ?: "Netzwerkfehler").apply()
        }
    }

    private fun league() = prefs.getInt(KEY_LEAGUE_ID, -1)

    private fun resolveTeam() {
        val (leagueId, season) = Del2Data.findLeague(get("leagues?country=Germany"))
            ?: Del2Data.findLeague(get("leagues?search=DEL2"))
            ?: error("DEL2 nicht in der API gefunden")
        val query = URLEncoder.encode(BuildConfig.TEAM_SEARCH, "UTF-8")
        val team = Del2Data.findTeam(get("teams?league=$leagueId&season=$season&search=$query"), BuildConfig.TEAM_SEARCH)
            ?: error("Team \"${BuildConfig.TEAM_SEARCH}\" in der DEL2 $season nicht gefunden")
        prefs.edit()
            .putInt(KEY_LEAGUE_ID, leagueId)
            .putInt(KEY_SEASON, season)
            .putInt(KEY_TEAM_ID, team.id)
            .putString(KEY_TEAM_NAME, team.name)
            .putLong(KEY_RESOLVED_AT, System.currentTimeMillis())
            // Neue Saison oder neuer Schlüssel: Spiele und Tabelle sofort neu laden.
            .remove(KEY_GAMES_AT)
            .remove(KEY_STANDINGS_AT)
            .apply()
    }

    private fun get(path: String): String {
        val conn = (URL(BASE + path).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 15_000
            setRequestProperty("x-apisports-key", apiKey)
        }
        try {
            val code = conn.responseCode
            if (code != 200) error("HTTP $code von der API")
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            Del2Data.apiError(body)?.let { error(it) }
            return body
        } finally {
            conn.disconnect()
        }
    }

    private companion object {
        const val BASE = "https://v1.hockey.api-sports.io/"
        const val HOUR = 3_600_000L
        const val DAY = 24 * HOUR

        const val KEY_API = "api_key"
        const val KEY_LEAGUE_ID = "league_id"
        const val KEY_SEASON = "season"
        const val KEY_TEAM_ID = "team_id"
        const val KEY_TEAM_NAME = "team_name"
        const val KEY_RESOLVED_AT = "resolved_at"
        const val KEY_GAMES = "games_json"
        const val KEY_GAMES_AT = "games_at"
        const val KEY_STANDINGS = "standings_json"
        const val KEY_STANDINGS_AT = "standings_at"
        const val KEY_ERROR = "last_error"
        const val KEY_OK_AT = "last_ok_at"
    }
}
