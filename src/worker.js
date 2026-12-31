import { SHARE_URL, syncAlbum } from "./google.js";
import { cleanJpeg } from "./jpeg.js";
import { serveStatic } from "./static.js";
import { listVoices, speak, voiceInput, voiceSample } from "./voice.js";

const SESSION_DAYS = 30;
const MAX_FAILS = 10;
const FAIL_WINDOW = 15 * 60 * 1000;
const MAX_UPLOAD = 10 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, init = {}) => Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...init.headers } });
const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

async function sha256(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function body(request) {
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== "object") throw new HttpError(400, "Ungültige Anfrage.");
  return data;
}

/* Anmeldung */

// Das Passwort fließt in den Hash ein: Ein neues Passwort meldet alle Geräte ab.
const sessionHash = (env, token) => sha256(`${token}\n${env.ADMIN_PASSWORD}`);
const sessionToken = (request) => request.headers.get("Cookie")?.match(/(?:^|;\s*)session=(\w+)/)?.[1];
const sessionCookie = (token, age) => `session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

async function requireLogin(request, env) {
  const token = sessionToken(request);
  const session = token && env.ADMIN_PASSWORD
    && await env.DB.prepare("SELECT 1 FROM sessions WHERE hash = ? AND expires > ?").bind(await sessionHash(env, token), Date.now()).first();
  if (!session) throw new HttpError(401, "Bitte melde dich an.");
}

async function login(request, env) {
  if (!env.ADMIN_PASSWORD) throw new HttpError(503, "Bei Cloudflare ist noch kein ADMIN_PASSWORD hinterlegt.");
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const now = Date.now();
  // Erst zählen, dann prüfen, sonst umgehen gleichzeitige Versuche die Sperre.
  const [, , count] = await env.DB.batch([
    env.DB.prepare("DELETE FROM login_fails WHERE at < ?").bind(now - FAIL_WINDOW),
    env.DB.prepare("INSERT INTO login_fails (ip, at) VALUES (?, ?)").bind(ip, now),
    env.DB.prepare("SELECT COUNT(*) AS n FROM login_fails WHERE ip = ?").bind(ip),
  ]);
  if (count.results[0].n > MAX_FAILS) throw new HttpError(429, "Zu viele Versuche. Bitte warte eine Viertelstunde.");
  const { password } = await body(request);
  // Der Vergleich der Hashes verrät über die Dauer nichts über das Passwort.
  if (await sha256(String(password)) !== await sha256(env.ADMIN_PASSWORD)) throw new HttpError(401, "Das Passwort stimmt nicht.");
  const token = newId() + newId();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_fails WHERE ip = ?").bind(ip),
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (hash, expires) VALUES (?, ?)").bind(await sessionHash(env, token), now + SESSION_DAYS * 864e5),
  ]);
  return json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(token, SESSION_DAYS * 86400) } });
}

async function logout(request, env) {
  await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(await sessionHash(env, sessionToken(request))).run();
  return json({ ok: true }, { headers: { "Set-Cookie": sessionCookie("", 0) } });
}

/* Inhalte */

async function readAll(env) {
  const [docs, albums, photos, audio, key] = (await env.DB.batch([
    env.DB.prepare("SELECT * FROM docs"),
    env.DB.prepare("SELECT * FROM albums ORDER BY pos, rowid"),
    env.DB.prepare("SELECT * FROM photos ORDER BY pos, rowid"),
    env.DB.prepare("SELECT * FROM audio"),
    env.DB.prepare("SELECT 1 FROM secrets WHERE key = 'elevenlabs'"),
  ])).map((r) => r.results);
  const doc = Object.fromEntries(docs.map((d) => [d.key, { value: JSON.parse(d.value), version: d.version }]));
  const byAlbum = Map.groupBy(photos, (p) => p.album_id);
  return {
    doc,
    audio,
    hasVoiceKey: key.length > 0,
    albums: albums.map((a) => ({
      ...a,
      photos: (byAlbum.get(a.id) ?? []).map(({ id, src, thumb, w, h, source }) => ({ id, src, thumb, w, h, own: !source })),
    })),
  };
}

/** Was Besucher bekommen: keine Albumlinks, Entwürfe oder ausgeblendeten Fotos. */
async function publicContent(env) {
  const { doc, albums, audio } = await readAll(env);
  const { voice, edits, ...site } = doc.site.value;
  const posts = doc.posts.value.filter((p) => p.published);
  const shown = new Set(posts.map((p) => p.id));
  const visible = albums.map(({ id, title, area, category, photos }) => ({
    id, title, area, category,
    photos: photos.filter((p) => !edits[p.id]?.hidden).map(({ own, ...p }) => p),
  }));
  const ids = new Set(visible.flatMap((a) => a.photos.map((p) => p.id)));
  return json({
    site: { ...site, edits: Object.fromEntries(Object.entries(edits).filter(([id]) => ids.has(id))) },
    posts,
    albums: visible,
    audio: Object.fromEntries(audio.filter((a) => shown.has(a.post_id)).map((a) => [a.post_id, a.src])),
  }, { headers: { "Cache-Control": "no-cache" } });
}

async function audioState(env, { doc, audio }) {
  const state = {};
  for (const a of audio) {
    const post = doc.posts.value.find((p) => p.id === a.post_id);
    if (post) state[a.post_id] = { src: a.src, stale: a.hash !== await sha256(voiceInput(post, doc.site.value.voice)) };
  }
  return state;
}

async function adminContent(env) {
  const all = await readAll(env);
  const { doc, albums, hasVoiceKey } = all;
  return json({
    site: doc.site.value,
    posts: doc.posts.value,
    versions: { site: doc.site.version, posts: doc.posts.version },
    albums,
    audio: await audioState(env, all),
    hasVoiceKey,
  });
}

async function saveDoc(request, env, key) {
  const { value, version } = await body(request);
  const valid = key === "posts"
    ? Array.isArray(value) && value.every((p) => /^[\w-]+$/.test(p?.id) && typeof p.title === "string" && typeof p.text === "string")
    : value && Array.isArray(value.sections) && Array.isArray(value.categories) && value.edits && typeof value.voice === "string";
  if (!valid) throw new HttpError(400, "Die Daten sind unvollständig.");
  const { meta } = await env.DB.prepare("UPDATE docs SET value = ?, version = version + 1 WHERE key = ? AND version = ?")
    .bind(JSON.stringify(value), key, version).run();
  if (!meta.changes) throw new HttpError(409, "Die Seite wurde inzwischen woanders geändert. Kopiere dir offene Texte und lade den Editor neu.");
  return json({ version: version + 1 });
}

/* Alben und Fotos */

async function savePhoto(env, { albumId, source = null, pos, full, thumb }) {
  const id = newId();
  const src = `media/${id}.jpg`;
  const small = `media/${id}-s.jpg`;
  await Promise.all([env.MEDIA.put(src, await full.data), env.MEDIA.put(small, await thumb.data)]);
  await env.DB.prepare("INSERT INTO photos (id, album_id, source, src, thumb, w, h, pos) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, albumId, source, src, small, full.w, full.h, pos).run();
  return { id, src, thumb: small, w: full.w, h: full.h, own: !source };
}

async function removePhotos(env, photos) {
  if (!photos.length) return;
  await env.DB.batch(photos.map((p) => env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(p.id)));
  await Promise.all(photos.flatMap((p) => [p.src, p.thumb]).map((k) => env.MEDIA.delete(k)));
}

function albumFields({ title = "", url = "", area, category = "" }) {
  const link = String(url).trim();
  if (link && !SHARE_URL.test(link)) throw new HttpError(400, "Das ist kein Google-Fotos-Freigabelink. Er beginnt mit https://photos.app.goo.gl/");
  return [String(title).trim(), link, area === "bike" ? "bike" : "archiv", String(category)];
}

async function getAlbum(env, id) {
  const album = await env.DB.prepare("SELECT * FROM albums WHERE id = ?").bind(id).first();
  if (!album) throw new HttpError(404, "Dieses Album gibt es nicht mehr.");
  return album;
}

async function createAlbum(request, env) {
  const id = newId();
  await env.DB.prepare("INSERT INTO albums (id, title, url, area, category, pos) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(pos), 0) + 1 FROM albums))")
    .bind(id, ...albumFields(await body(request))).run();
  return json({ ...await getAlbum(env, id), photos: [] });
}

async function updateAlbum(request, env, id) {
  await getAlbum(env, id);
  await env.DB.prepare("UPDATE albums SET title = ?, url = ?, area = ?, category = ? WHERE id = ?").bind(...albumFields(await body(request)), id).run();
  return json({ ok: true });
}

async function orderAlbums(request, env) {
  const { ids } = await body(request);
  if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, "Ungültige Reihenfolge.");
  await env.DB.batch(ids.map((id, i) => env.DB.prepare("UPDATE albums SET pos = ? WHERE id = ?").bind(i, String(id))));
  return json({ ok: true });
}

async function deleteAlbum(request, env, id) {
  const { results } = await env.DB.prepare("SELECT * FROM photos WHERE album_id = ?").bind(id).all();
  await removePhotos(env, results);
  await env.DB.prepare("DELETE FROM albums WHERE id = ?").bind(id).run();
  return json({ ok: true });
}

async function syncNow(request, env, id) {
  const album = await getAlbum(env, id);
  if (!album.url) throw new HttpError(400, "Für dieses Album ist kein Google-Fotos-Link eingetragen.");
  return json(await syncAlbum(env, album, { savePhoto, removePhotos }));
}

async function uploadPhoto(request, env, id) {
  await getAlbum(env, id);
  if (Number(request.headers.get("Content-Length")) > MAX_UPLOAD) throw new HttpError(413, "Das Foto ist zu groß.");
  const form = await request.formData();
  const files = [form.get("full"), form.get("thumb")];
  if (!files.every((f) => f instanceof File)) throw new HttpError(400, "Das Foto fehlt.");
  let full, thumb;
  try {
    [full, thumb] = (await Promise.all(files.map((f) => f.arrayBuffer()))).map(cleanJpeg);
  } catch (err) {
    throw new HttpError(400, err.message);
  }
  const { pos } = await env.DB.prepare("SELECT COALESCE(MAX(pos), -1) + 1 AS pos FROM photos WHERE album_id = ?").bind(id).first();
  return json(await savePhoto(env, { albumId: id, pos, full, thumb }));
}

async function deletePhoto(request, env, id) {
  const photo = await env.DB.prepare("SELECT * FROM photos WHERE id = ?").bind(id).first();
  if (photo?.source) throw new HttpError(400, "Dieses Foto kommt aus Google Fotos. Nimm es dort aus dem Album.");
  if (photo) await removePhotos(env, [photo]);
  return json({ ok: true });
}

/* Vorlesen */

async function voiceKey(env) {
  const row = await env.DB.prepare("SELECT value FROM secrets WHERE key = 'elevenlabs'").first();
  if (!row) throw new HttpError(400, "Es ist noch kein ElevenLabs-Schlüssel gespeichert.");
  return row.value;
}

async function saveVoiceKey(request, env) {
  const key = String((await body(request)).key ?? "").trim();
  if (key && !/^[\w-]+$/.test(key)) throw new HttpError(400, "Der Schlüssel enthält ungültige Zeichen.");
  await (key
    ? env.DB.prepare("INSERT INTO secrets (key, value) VALUES ('elevenlabs', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(key)
    : env.DB.prepare("DELETE FROM secrets WHERE key = 'elevenlabs'")).run();
  return json({ ok: true });
}

const voices = async (request, env) => json(await listVoices(await voiceKey(env)));

const sample = async (request, env, id) => serveBytes(request, await voiceSample(id, await voiceKey(env)), {
  "Content-Type": "audio/mpeg",
  "Cache-Control": "private, max-age=3600",
});

async function removeAudio(env, postId) {
  const old = await env.DB.prepare("DELETE FROM audio WHERE post_id = ? RETURNING src").bind(postId).first();
  if (old) await env.MEDIA.delete(old.src);
}

async function narrate(request, env, id) {
  const { doc } = await readAll(env);
  const post = doc.posts.value.find((p) => p.id === id);
  const { voice } = doc.site.value;
  if (!post) throw new HttpError(404, "Bitte speichere den Beitrag zuerst.");
  if (!post.text.trim()) throw new HttpError(400, "Der Beitrag hat noch keinen Text.");
  if (!/^\w+$/.test(voice)) throw new HttpError(400, "Wähle zuerst unter „Stimme“ eine Erzählstimme aus.");
  const data = await speak(post, voice, await voiceKey(env));
  const src = `media/${newId()}.mp3`;
  await env.MEDIA.put(src, data);
  await removeAudio(env, id);
  await env.DB.prepare("INSERT INTO audio (post_id, src, hash) VALUES (?, ?, ?)").bind(id, src, await sha256(voiceInput(post, voice))).run();
  return json({ src, stale: false });
}

async function deleteAudio(request, env, id) {
  await removeAudio(env, id);
  return json({ ok: true });
}

/* Dateien */

const MEDIA_TYPES = { jpg: "image/jpeg", webp: "image/webp", mp3: "audio/mpeg" };

async function media(request, env, key) {
  const data = await env.MEDIA.get(key, "arrayBuffer");
  if (!data) return new Response("Nicht gefunden", { status: 404 });
  return serveBytes(request, data, {
    "Content-Type": MEDIA_TYPES[key.split(".").pop()],
    "Cache-Control": "public, max-age=31536000, immutable",
  });
}

function serveBytes(request, data, extra) {
  const headers = { ...extra, "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes" };
  // iPhones spielen Ton nur ab, wenn der Server Teilabrufe beherrscht.
  const range = request.headers.get("Range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const size = data.byteLength;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new Response(data.slice(start, end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` } });
  }
  return new Response(data, { headers });
}

/* Wege */

const ROUTES = [
  ["GET", /^\/api\/admin$/, (request, env) => adminContent(env)],
  ["POST", /^\/api\/logout$/, logout],
  ["PUT", /^\/api\/docs\/(site|posts)$/, saveDoc],
  ["POST", /^\/api\/albums$/, createAlbum],
  ["PUT", /^\/api\/albums$/, orderAlbums],
  ["PUT", /^\/api\/albums\/(\w+)$/, updateAlbum],
  ["DELETE", /^\/api\/albums\/(\w+)$/, deleteAlbum],
  ["POST", /^\/api\/albums\/(\w+)\/sync$/, syncNow],
  ["POST", /^\/api\/albums\/(\w+)\/photos$/, uploadPhoto],
  ["DELETE", /^\/api\/photos\/(\w+)$/, deletePhoto],
  ["PUT", /^\/api\/voice-key$/, saveVoiceKey],
  ["GET", /^\/api\/voices$/, voices],
  ["GET", /^\/api\/voices\/(\w+)\/sample$/, sample],
  ["POST", /^\/api\/posts\/([\w-]+)\/audio$/, narrate],
  ["DELETE", /^\/api\/posts\/([\w-]+)\/audio$/, deleteAudio],
];

async function route(request, env) {
  const { pathname, origin } = new URL(request.url);
  const { method } = request;
  if (pathname.startsWith("/media/")) {
    return method === "GET" && /^\/media\/[\w-]+\.(jpg|webp|mp3)$/.test(pathname)
      ? media(request, env, pathname.slice(1))
      : new Response("Nicht gefunden", { status: 404 });
  }
  if (!pathname.startsWith("/api/")) return serveStatic(request);
  if (method === "GET" && pathname === "/api/content") return publicContent(env);
  if (method !== "GET" && request.headers.get("Origin") !== origin) throw new HttpError(403, "Anfrage von einer fremden Seite.");
  if (method === "POST" && pathname === "/api/login") return login(request, env);
  await requireLogin(request, env);
  for (const [m, pattern, handler] of ROUTES) {
    const match = m === method && pathname.match(pattern);
    if (match) return handler(request, env, match[1]);
  }
  throw new HttpError(404, "Nicht gefunden.");
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, { status: err.status });
      console.error(err);
      // Meldungen von ElevenLabs helfen weiter, alles andere bleibt im Protokoll.
      const known = err.message?.startsWith("ElevenLabs:");
      return json({ error: known ? err.message : "Da ist etwas schiefgegangen." }, { status: known ? 502 : 500 });
    }
  },

  // Jede Stunde ist das Album dran, dessen Abgleich am längsten her ist.
  async scheduled(event, env) {
    const album = await env.DB.prepare("SELECT * FROM albums WHERE url != '' ORDER BY synced_at LIMIT 1").first();
    if (album) await syncAlbum(env, album, { savePhoto, removePhotos });
  },
};
