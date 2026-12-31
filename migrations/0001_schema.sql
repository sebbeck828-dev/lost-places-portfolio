CREATE TABLE docs (key TEXT PRIMARY KEY, value TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE albums (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '', -- Google-Fotos-Freigabelink, nie öffentlich ausgeben
  area TEXT NOT NULL DEFAULT 'archiv',
  category TEXT NOT NULL DEFAULT '',
  pos INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  album_id TEXT NOT NULL,
  source TEXT, -- Foto-ID bei Google, NULL bei selbst hochgeladenen
  src TEXT NOT NULL,
  thumb TEXT NOT NULL,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX photos_source ON photos (album_id, source);
CREATE TABLE audio (post_id TEXT PRIMARY KEY, src TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE login_fails (ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL);
