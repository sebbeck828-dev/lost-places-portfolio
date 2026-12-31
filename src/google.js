// Liest freigegebene Google-Fotos-Alben. Google bietet dafür keine offizielle Schnittstelle,
// deshalb wird die öffentliche Freigabeseite ausgewertet.
import { cleanJpeg } from "./jpeg.js";

export const SHARE_URL = /^https:\/\/photos\.(app\.goo\.gl|google\.com\/share)\/\S+$/;
const PHOTO = /\["(AF1Qip[\w-]+)",\["(https:\/\/(?:lh3\.googleusercontent\.com|photos\.fife\.usercontent\.google\.com)\/[^"\s]+)",\d+,\d+/g;
// Im kostenlosen Tarif sind 50 externe Abrufe pro Aufruf erlaubt, jedes Foto braucht zwei.
const BATCH = 15;

export function parseAlbum(page) {
  const title = (page.match(/<meta property="og:title" content="([^"]*)"/)?.[1] ?? "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n))
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .split(" · ")[0].trim(); // Google hängt gern " · 3.–5. Sept." an.
  const photos = new Map();
  for (const [, key, url] of page.replaceAll("\\u003d", "=").replaceAll("\\/", "/").matchAll(PHOTO)) {
    if (!photos.has(key)) photos.set(key, url.split("=")[0]);
  }
  return { title, photos };
}

async function loadImage(url, size) {
  const res = await fetch(`${url}=w${size}-h${size}-rj`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return cleanJpeg(await res.arrayBuffer());
}

async function loadAlbum(url) {
  const res = await fetch(url, { headers: { "Accept-Language": "de-DE,de;q=0.9" } });
  if (!res.ok) throw new Error(`Google antwortet mit Fehler ${res.status}. Stimmt der Link?`);
  if (res.url && new URL(res.url).hostname.startsWith("consent.")) {
    throw new Error("Google zeigt statt des Albums eine Einwilligungsseite. Bitte später noch einmal versuchen.");
  }
  const album = parseAlbum(await res.text());
  if (!album.photos.size) throw new Error("Keine Fotos gefunden. Ist die Freigabe per Link eingeschaltet?");
  return album;
}

/** Holt die nächsten Fotos eines Albums und meldet, wie viele noch fehlen. */
export async function syncAlbum(env, album, { savePhoto, removePhotos }) {
  const db = env.DB;
  const done = (error) => db.prepare("UPDATE albums SET synced_at = ?, error = ? WHERE id = ?").bind(Date.now(), error, album.id).run();
  try {
    const { title, photos } = await loadAlbum(album.url);
    const { results: old } = await db.prepare("SELECT * FROM photos WHERE album_id = ? AND source IS NOT NULL").bind(album.id).all();
    const known = new Set(old.map((p) => p.source));
    const keys = [...photos.keys()];
    const missing = keys.filter((k) => !known.has(k));
    let added = 0;
    let problem = "";
    for (const key of missing.slice(0, BATCH)) {
      try {
        const [full, thumb] = await Promise.all([loadImage(photos.get(key), 2000), loadImage(photos.get(key), 800)]);
        await savePhoto(env, { albumId: album.id, source: key, pos: keys.indexOf(key), full, thumb });
        added += 1;
      } catch (err) {
        problem = err.message;
      }
    }
    await removePhotos(env, old.filter((p) => !photos.has(p.source)));
    const moved = old.filter((p) => photos.has(p.source) && keys.indexOf(p.source) !== p.pos);
    if (moved.length) {
      await db.batch(moved.map((p) => db.prepare("UPDATE photos SET pos = ? WHERE id = ?").bind(keys.indexOf(p.source), p.id)));
    }
    if (!album.title && title) await db.prepare("UPDATE albums SET title = ? WHERE id = ? AND title = ''").bind(title, album.id).run();
    const error = problem ? `Einige Fotos ließen sich nicht laden: ${problem}` : "";
    await done(error);
    return { added, remaining: missing.length - added, total: keys.length, error };
  } catch (err) {
    await done(err.message);
    return { added: 0, remaining: 0, total: 0, error: err.message };
  }
}
