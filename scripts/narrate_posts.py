#!/usr/bin/env python3
"""Lässt Blogbeiträge von ElevenLabs vorlesen und speichert sie als MP3.

Vertont werden nur veröffentlichte Beiträge mit "narrate" in data/posts.json.
Solange Text und Stimme gleich bleiben, wird nichts neu erzeugt, denn jede
Erzeugung kostet Guthaben. Der Schlüssel steht im GitHub-Secret ELEVENLABS_API_KEY.
"""
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = "https://api.elevenlabs.io/v1/text-to-speech"
MODEL = "eleven_multilingual_v2"
MAX_CHARS = 9000  # Das Modell nimmt höchstens 10.000 Zeichen pro Anfrage an.


def spoken_text(post):
    """Beitrag ohne Fotos und Formatierung, so wie er vorgelesen wird."""
    blocks = [post["title"].strip()]
    for block in re.split(r"\n\s*\n", post["text"]):
        block = block.strip()
        if re.fullmatch(r"\[foto:[\w-]+\]", block):
            continue
        blocks.append(re.sub(r"\*\*(.+?)\*\*", r"\1", block.removeprefix("## ")))
    return "\n\n".join(b for b in blocks if b)


def split_text(text):
    """Teilt lange Texte an Absätzen, notfalls an Sätzen oder Wörtern."""
    parts = [""]
    for piece in re.findall(r".+?(?:\n\n|(?<=[.!?…])\s+|$)", text, re.S):
        while len(piece) > MAX_CHARS:
            cut = piece.rfind(" ", 1, MAX_CHARS) + 1 or MAX_CHARS
            parts.append(piece[:cut])
            piece = piece[cut:]
        if len(parts[-1]) + len(piece) > MAX_CHARS:
            parts.append("")
        parts[-1] += piece
    return [p.strip() for p in parts if p.strip()]


def speak(text, voice, key):
    req = urllib.request.Request(
        f"{API}/{voice}?output_format=mp3_44100_128",
        data=json.dumps({"text": text, "model_id": MODEL}).encode(),
        headers={"xi-api-key": key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as res:
        return res.read()


def main():
    posts = json.loads((ROOT / "data" / "posts.json").read_text("utf-8"))["posts"]
    voice = json.loads((ROOT / "data" / "site.json").read_text("utf-8")).get("voice", "").strip()
    key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    target = ROOT / "data" / "audio.json"
    old = json.loads(target.read_text("utf-8"))
    wanted = [p for p in posts if p.get("published") and p.get("narrate")
              and re.fullmatch(r"[\w-]+", p["id"]) and p["text"].strip()]
    audio, errors = {}, 0
    for post in wanted:
        pid, text = post["id"], spoken_text(post)
        digest = hashlib.sha256(f"{MODEL}\n{voice}\n{text}".encode()).hexdigest()[:12]
        src = f"audio/{pid}-{digest}.mp3"
        if old.get(pid) == src and (ROOT / src).exists():
            audio[pid] = src
            continue
        try:
            if not key:
                raise RuntimeError("Secret ELEVENLABS_API_KEY fehlt")
            if not re.fullmatch(r"\w+", voice):
                raise RuntimeError("Im Editor ist keine gültige Voice ID eingetragen")
            # MP3-Teile im selben Format lassen sich direkt aneinanderhängen.
            data = b"".join(speak(part, voice, key) for part in split_text(text))
            (ROOT / "audio").mkdir(exist_ok=True)
            (ROOT / src).write_bytes(data)
            audio[pid] = src
            print(f"{pid}: {len(text)} Zeichen vertont")
        except (OSError, RuntimeError) as err:
            errors += 1
            reason = str(err)
            if isinstance(err, urllib.error.HTTPError):
                reason = f"HTTP {err.code} {err.read(500).decode('utf-8', 'replace')}"
            print(f"::error::Beitrag {pid}: {reason}".replace("\n", " "))
            if pid in old:  # Lieber die letzte Fassung behalten als gar keine.
                audio[pid] = old[pid]
    target.write_text(json.dumps(audio, indent=1) + "\n", "utf-8")
    for file in (ROOT / "audio").glob("*.mp3"):
        if f"audio/{file.name}" not in audio.values():
            file.unlink()
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
