# ur.beckxx

Foto-Homepage mit Blog und Editor. Die Bilder kommen aus freigegebenen Google-Fotos-Alben.

## Bearbeiten

`admin.html` auf der Homepage öffnen (Link unten in der Fußzeile) und mit einem GitHub-Zugangsschlüssel anmelden.
Den Schlüssel legst du [auf GitHub](https://github.com/settings/personal-access-tokens/new) an: nur dieses Repository,
Rechte **Contents** und **Actions** auf „Read and write“.

Die Admin-Seite kann jeder aufrufen, aber nur mit dem Schlüssel etwas ändern: GitHub prüft ihn bei jedem Speichern.
Behandle ihn wie ein Passwort. Geht er verloren, lösche ihn in den GitHub-Einstellungen.

## Google-Fotos-Alben eintragen

Google Fotos ist nur die Quelle: Der Abgleich liest die Alben und legt verkleinerte Kopien hier ab.
Die Freigabelinks gehören nicht ins Repository, sondern in ein Secret:

1. **Settings → Secrets and variables → Actions → New repository secret**
2. Name `GOOGLE_ALBUMS`, als Inhalt die Freigabelinks, einer pro Zeile
3. Im Editor unter „Alben“ den Abgleich starten

GitHub zeigt den Inhalt später nicht mehr an. Beim Ändern deshalb immer alle Links neu einfügen.
Fehlt ein Link, verschwinden die Fotos dieses Albums von der Homepage.

## Beiträge vorlesen lassen

ElevenLabs liest veröffentlichte Beiträge vor, bei denen im Editor „Vorlesen lassen“ angehakt ist.

1. Bei ElevenLabs einen API-Schlüssel nur für „Text to Speech“ anlegen, am besten mit Guthabenlimit
2. Den Schlüssel hier als Secret `ELEVENLABS_API_KEY` speichern (wie oben)
3. Die Voice ID der Stimme im Editor unter „Seite“ eintragen

Neu erzeugt wird nur, wenn sich Text, Titel oder Stimme ändern. Das kostet jedes Mal Guthaben.

## Gut zu wissen

- Der Abgleich läuft alle sechs Stunden und nach jedem Speichern der Seiteneinstellungen.
- Alle Fotos in den Alben werden öffentlich, der Link bleibt geheim. Entfernte Fotos bleiben im Git-Verlauf.
- Standortdaten werden aus den Kopien entfernt.
- Höchstens etwa 300 Fotos pro Album, sonst aufteilen.
- Google bietet dafür keine offizielle Schnittstelle an. Ändert Google die Freigabeseite,
  schlägt der Abgleich fehl, und die Homepage zeigt weiter den letzten Stand.
- GitHub pausiert den Zeitplan nach 60 Tagen ohne Änderung am Repository; unter **Actions** wieder einschalten.

## Lokal ansehen

    python3 -m http.server
