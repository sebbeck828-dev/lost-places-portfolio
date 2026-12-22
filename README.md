# Lost&Found

Foto-Homepage mit Blog und Editor. Die Bilder kommen aus freigegebenen Google-Fotos-Alben.

## Bearbeiten

`admin.html` auf der Homepage öffnen (Link unten in der Fußzeile) und mit einem GitHub-Zugangsschlüssel anmelden.
Den Schlüssel legst du [auf GitHub](https://github.com/settings/personal-access-tokens/new) an: nur dieses Repository,
Rechte **Contents** und **Actions** auf „Read and write“.

Die Admin-Seite kann jeder aufrufen, aber nur mit dem Schlüssel etwas ändern: GitHub prüft ihn bei jedem Speichern.
Behandle ihn wie ein Passwort. Geht er verloren, lösche ihn in den GitHub-Einstellungen.

## Gut zu wissen

- Der Abgleich läuft alle sechs Stunden und nach jedem Speichern der Seiteneinstellungen.
- Alles in den Alben wird öffentlich, auch der Link selbst. Entfernte Fotos bleiben im Git-Verlauf.
- Standortdaten werden aus den Kopien entfernt.
- Höchstens etwa 300 Fotos pro Album, sonst aufteilen.
- Google bietet dafür keine offizielle Schnittstelle an. Ändert Google die Freigabeseite,
  schlägt der Abgleich fehl, und die Homepage zeigt weiter den letzten Stand.
- GitHub pausiert den Zeitplan nach 60 Tagen ohne Änderung am Repository; unter **Actions** wieder einschalten.

## Lokal ansehen

    python3 -m http.server
