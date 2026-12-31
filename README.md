# ur.beckxx

Foto-Homepage mit Blog, Vorlesefunktion und eigenem Admin-Bereich. Läuft auf Cloudflare Workers.

- `public/`: Homepage und Editor (`/admin`)
- `src/`: Server (Anmeldung, Alben, Fotos, Vorlesen)
- `migrations/`: Datenbank und Startinhalt
- `seed/`: Startfotos, einmalig in den KV-Speicher geladen (`media/start-….webp`), fehlen deshalb bei `npm run dev`

Texte, Alben und Beiträge liegen in einer D1-Datenbank, Fotos und Aufnahmen im KV-Speicher.
Albumlinks, Entwürfe und der ElevenLabs-Schlüssel sind nur nach der Anmeldung nutzbar.

## Gut zu wissen

- Das Passwort steht bei Cloudflare als Secret `ADMIN_PASSWORD`. Ein neues Passwort meldet alle Geräte ab.
- Stündlich wird ein Album mit Google Fotos abgeglichen, höchstens 15 neue Fotos pro Lauf. „Jetzt abgleichen“ holt alle.
- Höchstens etwa 300 Fotos pro Google-Album, sonst aufteilen.
- Google bietet für den Abgleich keine offizielle Schnittstelle an. Ändert Google die Freigabeseite, schlägt er fehl,
  die vorhandenen Fotos bleiben aber online. Hochladen geht immer.
- Der kostenlose Tarif erlaubt 1.000 Speichervorgänge am Tag, also rund 500 neue Fotos.

## Entwickeln

    npm install
    echo 'ADMIN_PASSWORD=test' > .dev.vars
    npm run dev
    npm test

Veröffentlichen: `npm run deploy`
