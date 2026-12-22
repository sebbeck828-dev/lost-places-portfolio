#!/usr/bin/env python3
"""Holt freigegebene Google-Fotos-Alben aus data/site.json auf die Homepage.

Liest die öffentliche Freigabeseite jedes Albums, speichert web-taugliche Kopien
ohne Metadaten (also auch ohne GPS) in photos/ und schreibt data/gallery.json.
Schlägt ein Album fehl, bleibt dessen letzter Stand erhalten.
"""
import hashlib
import html
import io
import json
import re
import shutil
import sys
import urllib.request
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SHARE_URL = re.compile(r"https://photos\.(app\.goo\.gl|google\.com/share)/\S+")
PHOTO = re.compile(
    r'\["(AF1Qip[\w-]+)",\["(https://(?:lh3\.googleusercontent\.com|'
    r'photos\.fife\.usercontent\.google\.com)/[^"\s]+)",(\d+),(\d+)'
)
# Die Freigabeseite liefert nur ungefähr so viele Bilder auf einmal aus.
PAGE_LIMIT = 300


def fetch(url):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64)",
        "Accept-Language": "de-DE,de;q=0.9",
    })
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()


def short_id(text):
    return hashlib.sha256(text.encode()).hexdigest()[:12]


def read_config(path):
    albums = []
    for entry in json.loads(path.read_text("utf-8"))["albums"]:
        url = entry["url"].strip()
        if not SHARE_URL.fullmatch(url):
            raise ValueError(f"Kein Google-Fotos-Freigabelink: {url}")
        area = "bike" if entry.get("area") == "bike" else "archiv"
        albums.append((url, entry.get("title", "").strip(),
                       {"area": area, "category": entry.get("category", "")}))
    return albums


def parse_album(page):
    """Gibt (Titel, [(Foto-ID, Bild-URL), ...]) zurück."""
    match = re.search(r'<meta property="og:title" content="([^"]*)"', page)
    # Google hängt an den Albumnamen gern " · 3.–5. Sept." an.
    title = html.unescape(match.group(1)).split(" · ")[0].strip() if match else ""
    page = page.replace(r"\u003d", "=").replace(r"\/", "/")
    photos = {}
    for key, url, _, _ in PHOTO.findall(page):
        photos.setdefault(key, url)
    return title, list(photos.items())


def save_photo(raw, folder, pid):
    """Speichert große und kleine Fassung als WebP, ohne EXIF."""
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    img.info.clear()
    folder.mkdir(parents=True, exist_ok=True)
    full, thumb = folder / f"{pid}.webp", folder / f"{pid}-s.webp"
    img.thumbnail((2000, 2000), Image.Resampling.LANCZOS)
    width, height = img.size
    img.save(full, quality=82, method=6)
    img.thumbnail((800, 800), Image.Resampling.LANCZOS)
    img.save(thumb, quality=76, method=6)
    return {
        "id": pid,
        "src": full.relative_to(ROOT).as_posix(),
        "thumb": thumb.relative_to(ROOT).as_posix(),
        "w": width,
        "h": height,
    }


def sync_album(url, title, extra, old):
    aid = short_id(url)
    found_title, items = parse_album(fetch(url).decode("utf-8", "replace"))
    if not items:
        raise RuntimeError("keine Fotos gefunden (Link-Freigabe aktiv?)")
    if len(items) >= PAGE_LIMIT:
        print(f"::warning::Album hat {len(items)}+ Fotos, evtl. fehlen welche. "
              "Besser auf mehrere Alben aufteilen.")
    known = {p["id"]: p for p in (old or {}).get("photos", [])}
    photos, failed = [], 0
    for key, image_url in items:
        pid = short_id(key)
        if pid in known and (ROOT / known[pid]["src"]).exists():
            photos.append(known[pid])
            continue
        try:
            raw = fetch(image_url.split("=")[0] + "=w2000-h2000")
            photos.append(save_photo(raw, ROOT / "photos" / aid, pid))
        except (OSError, ValueError) as err:
            failed += 1
            print(f"::warning::Foto {pid} übersprungen: {err}")
    if not photos:
        raise RuntimeError("kein einziges Foto ließ sich laden")
    print(f"{len(photos)} Fotos im Album, {failed} übersprungen")
    return {"id": aid, "title": title or found_title or "Album",
            **extra, "photos": photos}


def clean_up(albums):
    """Entfernt Dateien, die in keinem Album mehr vorkommen."""
    keep = {p[k] for a in albums for p in a["photos"] for k in ("src", "thumb")}
    for folder in (ROOT / "photos").iterdir():
        # photos/start sind die Startbilder, die nicht aus Google Fotos kommen.
        if not folder.is_dir() or folder.name == "start":
            continue
        for file in folder.iterdir():
            if file.relative_to(ROOT).as_posix() not in keep:
                file.unlink()
        if not any(folder.iterdir()):
            shutil.rmtree(folder)


def main():
    config = read_config(ROOT / "data" / "site.json")
    target = ROOT / "data" / "gallery.json"
    old = {a["id"]: a for a in json.loads(target.read_text("utf-8"))["albums"]}
    albums, errors = [], 0
    for url, title, extra in config:
        previous = old.get(short_id(url))
        try:
            albums.append(sync_album(url, title, extra, previous))
        except (OSError, RuntimeError) as err:
            errors += 1
            print(f"::error::Album {url}: {err}")
            if previous:
                albums.append({**previous, "title": title or previous["title"], **extra})
    if not albums:
        # Noch kein Google-Album: die Startbilder zeigen statt einer leeren Seite.
        start = ROOT / "data" / "start.json"
        albums = json.loads(start.read_text("utf-8"))["albums"]
    target.write_text(
        json.dumps({"albums": albums}, ensure_ascii=False, indent=1) + "\n", "utf-8")
    clean_up(albums)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
