package de.ecbn.del2widget

import org.json.JSONArray
import org.json.JSONObject

data class TeamRef(val id: Int, val name: String)

data class Game(
    val id: Int,
    /** Anstoß in Sekunden seit 1970 (UTC). */
    val timestamp: Long,
    /** Statuskürzel der API, z. B. NS, P1, P2, P3, OT, PT, BT, FT, AOT, AP. */
    val status: String,
    val home: TeamRef,
    val away: TeamRef,
    val homeScore: Int?,
    val awayScore: Int?,
) {
    val isLive get() = status in Del2Data.LIVE
    val isFinished get() = status in Del2Data.FINISHED
    val isUpcoming get() = status == "NS" || status == "TBD"
}

data class StandingRow(
    val position: Int,
    val team: TeamRef,
    val played: Int,
    val points: Int,
    val goalsFor: Int,
    val goalsAgainst: Int,
)

/** Was das Widget aus Sicht des eigenen Teams zeigt. */
data class Overview(val live: Game?, val last: Game?, val next: Game?)

/**
 * Liest die Antworten der API-Sports-Hockey-Schnittstelle (v1.hockey.api-sports.io).
 * Bewusst ohne Android-Abhängigkeiten, damit es sich mit normalen JVM-Tests prüfen lässt.
 */
object Del2Data {
    val LIVE = setOf("P1", "P2", "P3", "OT", "PT", "BT", "LIVE")
    val FINISHED = setOf("FT", "AOT", "AP", "AW")

    /** API-Sports meldet Fehler (falscher Schlüssel, Tarif, Limit) mit HTTP 200 im Feld "errors". */
    fun apiError(body: String): String? {
        val obj = try { JSONObject(body) } catch (e: Exception) { return "Unerwartete Antwort der API" }
        return when (val e = obj.opt("errors")) {
            is JSONObject -> e.keys().asSequence().map { e.optString(it) }.filter { it.isNotBlank() }
                .joinToString("; ").ifBlank { null }
            is JSONArray -> (0 until e.length()).map { e.optString(it) }.filter { it.isNotBlank() }
                .joinToString("; ").ifBlank { null }
            else -> null
        }
    }

    /** Sucht in /leagues die DEL2 und liefert (Liga-ID, aktuelle Saison). */
    fun findLeague(body: String): Pair<Int, Int>? {
        val leagues = response(body)
        var best: Pair<Int, Int>? = null
        for (i in 0 until leagues.length()) {
            val league = leagues.getJSONObject(i)
            val key = league.optString("name").lowercase().replace(" ", "").replace("-", "")
            if (!key.startsWith("del2")) continue
            val seasons = league.optJSONArray("seasons") ?: JSONArray()
            var season: Int? = null
            var newest = Int.MIN_VALUE
            for (s in 0 until seasons.length()) {
                val entry = seasons.getJSONObject(s)
                val year = entry.optInt("season")
                if (entry.optBoolean("current")) season = year
                newest = maxOf(newest, year)
            }
            val result = league.getInt("id") to (season ?: newest)
            if (key == "del2") return result
            if (best == null) best = result
        }
        return best
    }

    /** Erstes Team aus /teams, dessen Name den Suchbegriff enthält. */
    fun findTeam(body: String, query: String): TeamRef? {
        val teams = response(body)
        for (i in 0 until teams.length()) {
            val team = teams.getJSONObject(i)
            val name = team.optString("name")
            if (name.contains(query, ignoreCase = true)) return TeamRef(team.getInt("id"), name)
        }
        return null
    }

    fun parseGames(body: String): List<Game> {
        val games = response(body)
        return (0 until games.length()).mapNotNull { i ->
            val g = games.getJSONObject(i)
            val teams = g.optJSONObject("teams") ?: return@mapNotNull null
            val scores = g.optJSONObject("scores")
            Game(
                id = g.optInt("id"),
                timestamp = g.optLong("timestamp"),
                status = g.optJSONObject("status")?.optString("short").orEmpty(),
                home = teamRef(teams.getJSONObject("home")),
                away = teamRef(teams.getJSONObject("away")),
                homeScore = scores?.intOrNull("home"),
                awayScore = scores?.intOrNull("away"),
            )
        }.sortedBy { it.timestamp }
    }

    /**
     * /standings liefert eine Liste von Gruppen (Hauptrunde, Playoffs …), je eine Liste von Zeilen.
     * Genommen wird die Hauptrunden-Gruppe mit dem eigenen Team, sonst die größte mit dem Team.
     */
    fun parseStandings(body: String, teamId: Int): List<StandingRow> {
        val groups = response(body)
        val candidates = mutableListOf<Pair<String, List<StandingRow>>>()
        val flat = mutableListOf<StandingRow>()
        for (i in 0 until groups.length()) {
            when (val entry = groups.get(i)) {
                is JSONArray -> {
                    val rows = (0 until entry.length()).map { standingRow(entry.getJSONObject(it)) }
                    val stage = if (entry.length() > 0) entry.getJSONObject(0).optString("stage") else ""
                    candidates += stage to rows
                }
                is JSONObject -> flat += standingRow(entry)
            }
        }
        if (flat.isNotEmpty()) candidates += "" to flat
        val withTeam = candidates.filter { (_, rows) -> rows.any { it.team.id == teamId } }
        val chosen = withTeam.firstOrNull { it.first.contains("regular", ignoreCase = true) }
            ?: withTeam.maxByOrNull { it.second.size }
            ?: candidates.maxByOrNull { it.second.size }
        return chosen?.second?.sortedBy { it.position }.orEmpty()
    }

    fun overview(games: List<Game>, nowSeconds: Long): Overview = Overview(
        live = games.firstOrNull { it.isLive },
        last = games.lastOrNull { it.isFinished },
        next = games.firstOrNull { it.isUpcoming && it.timestamp > nowSeconds - 3 * 3600 },
    )

    /** Ausschnitt der Tabelle rund um das eigene Team, z. B. 5 Zeilen. */
    fun tableWindow(rows: List<StandingRow>, teamId: Int, size: Int = 5): List<StandingRow> {
        if (rows.size <= size) return rows
        val index = rows.indexOfFirst { it.team.id == teamId }.coerceAtLeast(0)
        val start = (index - size / 2).coerceIn(0, rows.size - size)
        return rows.subList(start, start + size)
    }

    /** Läuft gerade ein Spiel des Teams oder beginnt es gleich? Dann öfter aktualisieren. */
    fun isGameWindow(games: List<Game>, nowSeconds: Long): Boolean = games.any {
        it.isLive || (!it.isFinished && nowSeconds in (it.timestamp - 15 * 60)..(it.timestamp + 4 * 3600))
    }

    /** Ergebnis aus Sicht des eigenen Teams, z. B. "S 4:2 n.V.". */
    fun resultText(game: Game, teamId: Int): String {
        val home = game.home.id == teamId
        val own = (if (home) game.homeScore else game.awayScore) ?: return "–"
        val other = (if (home) game.awayScore else game.homeScore) ?: return "–"
        val letter = when {
            !game.isFinished -> ""
            own > other -> "S "
            own < other -> "N "
            else -> ""
        }
        val suffix = when (game.status) {
            "AOT" -> " n.V."
            "AP" -> " n.P."
            else -> ""
        }
        return "$letter$own:$other$suffix"
    }

    fun opponentText(game: Game, teamId: Int): String =
        if (game.home.id == teamId) "vs ${shortName(game.away.name)}" else "@ ${shortName(game.home.name)}"

    fun periodText(status: String): String = when (status) {
        "P1" -> "1. Drittel"
        "P2" -> "2. Drittel"
        "P3" -> "3. Drittel"
        "OT" -> "Verlängerung"
        "PT" -> "Penaltyschießen"
        "BT" -> "Drittelpause"
        else -> "Live"
    }

    /** "EC Bad Nauheim" -> "Bad Nauheim", "Ravensburg Towerstars" bleibt. */
    fun shortName(name: String): String =
        name.replace(Regex("^(EC|EHC|ESC|ESV|EV|ERC|SC|HC)\\s+"), "").ifBlank { name }

    private fun response(body: String): JSONArray = JSONObject(body).optJSONArray("response") ?: JSONArray()

    private fun teamRef(o: JSONObject) = TeamRef(o.optInt("id"), o.optString("name"))

    private fun standingRow(o: JSONObject): StandingRow {
        val games = o.optJSONObject("games")
        val goals = o.optJSONObject("goals")
        return StandingRow(
            position = o.optInt("position"),
            team = teamRef(o.getJSONObject("team")),
            played = games?.optInt("played") ?: 0,
            points = o.optInt("points"),
            goalsFor = goals?.optInt("for") ?: 0,
            goalsAgainst = goals?.optInt("against") ?: 0,
        )
    }

    private fun JSONObject.intOrNull(key: String): Int? = if (isNull(key) || !has(key)) null else optInt(key)
}
