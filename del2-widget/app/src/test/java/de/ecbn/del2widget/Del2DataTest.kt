package de.ecbn.del2widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Del2DataTest {

    private val nauheim = 1001

    private fun game(id: Int, ts: Long, status: String, home: Int, away: Int, hs: Int?, `as`: Int?) = """
        {"id":$id,"timestamp":$ts,"status":{"long":"x","short":"$status"},
         "teams":{"home":{"id":$home,"name":"${name(home)}"},"away":{"id":$away,"name":"${name(away)}"}},
         "scores":{"home":${hs ?: "null"},"away":${`as` ?: "null"}}}
    """.trimIndent()

    private fun name(id: Int) = when (id) {
        nauheim -> "EC Bad Nauheim"
        2 -> "EC Kassel Huskies"
        3 -> "Krefeld Pinguine"
        else -> "ESV Kaufbeuren"
    }

    private val gamesBody = """{"errors":[],"results":4,"response":[
        ${game(10, 1_000_000, "AOT", nauheim, 2, 4, 3)},
        ${game(9, 900_000, "FT", 3, nauheim, 5, 1)},
        ${game(11, 1_100_000, "P2", 4, nauheim, 1, 2)},
        ${game(12, 1_200_000, "NS", nauheim, 3, null, null)}
    ]}"""

    @Test fun parsesAndSortsGames() {
        val games = Del2Data.parseGames(gamesBody)
        assertEquals(listOf(9, 10, 11, 12), games.map { it.id })
        assertNull(games.last().homeScore)
    }

    @Test fun overviewPicksLiveLastNext() {
        val o = Del2Data.overview(Del2Data.parseGames(gamesBody), 1_100_500)
        assertEquals(11, o.live?.id)
        assertEquals(10, o.last?.id)
        assertEquals(12, o.next?.id)
    }

    @Test fun resultFromOwnPerspective() {
        val games = Del2Data.parseGames(gamesBody).associateBy { it.id }
        assertEquals("S 4:3 n.V.", Del2Data.resultText(games.getValue(10), nauheim))
        assertEquals("N 1:5", Del2Data.resultText(games.getValue(9), nauheim))
        assertEquals("2:1", Del2Data.resultText(games.getValue(11), nauheim)) // live, auswärts
        assertEquals("@ Krefeld Pinguine", Del2Data.opponentText(games.getValue(9), nauheim))
        assertEquals("vs Kassel Huskies", Del2Data.opponentText(games.getValue(10), nauheim))
    }

    @Test fun gameWindow() {
        val games = Del2Data.parseGames(gamesBody).filter { it.id == 12 }
        assertTrue(Del2Data.isGameWindow(games, 1_200_000 - 600))
        assertFalse(Del2Data.isGameWindow(games, 1_200_000 - 7200))
    }

    @Test fun findsLeagueAndCurrentSeason() {
        val body = """{"errors":[],"response":[
          {"id":19,"name":"DEL","seasons":[{"season":2026,"current":true}]},
          {"id":20,"name":"DEL2","seasons":[{"season":2025,"current":false},{"season":2026,"current":true}]},
          {"id":21,"name":"Oberliga Nord","seasons":[]}
        ]}"""
        assertEquals(20 to 2026, Del2Data.findLeague(body))
    }

    @Test fun findsTeam() {
        val body = """{"errors":[],"response":[{"id":$nauheim,"name":"EC Bad Nauheim"}]}"""
        assertEquals(TeamRef(nauheim, "EC Bad Nauheim"), Del2Data.findTeam(body, "Nauheim"))
    }

    @Test fun reportsApiErrors() {
        assertNull(Del2Data.apiError("""{"errors":[],"response":[]}"""))
        assertEquals(
            "Free plans do not have access to this season",
            Del2Data.apiError("""{"errors":{"plan":"Free plans do not have access to this season"},"response":[]}""")
        )
    }

    @Test fun standingsPickRegularSeasonAndWindow() {
        fun row(pos: Int, id: Int, stage: String) =
            """{"position":$pos,"stage":"$stage","team":{"id":$id,"name":"T$id"},"games":{"played":20},"goals":{"for":50,"against":40},"points":${60 - pos}}"""
        val regular = (1..14).joinToString(",") { row(it, if (it == 7) nauheim else 100 + it, "DEL2 - Regular Season") }
        val playoffs = (1..4).joinToString(",") { row(it, 200 + it, "Playoffs") }
        val body = """{"errors":[],"response":[[${playoffs}],[${regular}]]}"""
        val rows = Del2Data.parseStandings(body, nauheim)
        assertEquals(14, rows.size)
        assertEquals(listOf(5, 6, 7, 8, 9), Del2Data.tableWindow(rows, nauheim).map { it.position })
        assertEquals(listOf(1, 2, 3, 4, 5), Del2Data.tableWindow(rows, 101).map { it.position })
    }

    @Test fun shortNames() {
        assertEquals("Bad Nauheim", Del2Data.shortName("EC Bad Nauheim"))
        assertEquals("Kaufbeuren", Del2Data.shortName("ESV Kaufbeuren"))
        assertEquals("Krefeld Pinguine", Del2Data.shortName("Krefeld Pinguine"))
    }
}
