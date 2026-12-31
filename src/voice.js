// Vorlesen mit ElevenLabs.
const API = "https://api.elevenlabs.io/v1";
const MODEL = "eleven_multilingual_v2";
const MAX_CHARS = 9000; // Das Modell nimmt höchstens 10.000 Zeichen pro Anfrage an.

/** Beitrag ohne Fotos und Formatierung, so wie er vorgelesen wird. */
export function spokenText(post) {
  const blocks = post.text.split(/\n\s*\n/).map((b) => b.trim())
    .filter((b) => !/^\[foto:[\w-]+\]$/.test(b))
    .map((b) => b.replace(/^## /, "").replace(/\*\*(.+?)\*\*/g, "$1"));
  return [post.title.trim(), ...blocks].filter(Boolean).join("\n\n");
}

/** Teilt lange Texte an Absätzen oder Sätzen, notfalls an Wörtern. */
export function splitText(text) {
  const parts = [""];
  for (let piece of text.split(/(?<=\n\n|[.!?…]\s)/)) {
    while (piece.length > MAX_CHARS) {
      const cut = piece.lastIndexOf(" ", MAX_CHARS - 1) + 1 || MAX_CHARS;
      parts.push(piece.slice(0, cut));
      piece = piece.slice(cut);
    }
    if (parts.at(-1).length + piece.length > MAX_CHARS) parts.push("");
    parts[parts.length - 1] += piece;
  }
  return parts.map((p) => p.trim()).filter(Boolean);
}

export const voiceInput = (post, voice) => `${MODEL}\n${voice}\n${spokenText(post)}`;

async function call(path, key, options = {}) {
  const res = await fetch(API + path, { ...options, headers: { "xi-api-key": key, "Content-Type": "application/json" } });
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new Error(`ElevenLabs: ${body?.detail?.message || `Fehler ${res.status}`}`);
}

export async function listVoices(key) {
  const { voices } = await (await call("/voices", key)).json();
  return voices.map((v) => ({ id: v.voice_id, name: v.name }));
}

/** Hörprobe, die ElevenLabs zu jeder Stimme mitliefert. Kostet kein Guthaben. */
export async function voiceSample(id, key) {
  const { preview_url: url } = await (await call(`/voices/${id}`, key)).json();
  const res = url && await fetch(url);
  if (!res?.ok) throw new Error("ElevenLabs: Zu dieser Stimme gibt es keine Hörprobe.");
  return res.arrayBuffer();
}

export async function speak(post, voice, key) {
  const parts = [];
  for (const text of splitText(spokenText(post))) {
    const res = await call(`/text-to-speech/${voice}?output_format=mp3_44100_128`, key, {
      method: "POST",
      body: JSON.stringify({ text, model_id: MODEL }),
    });
    parts.push(await res.arrayBuffer());
  }
  // MP3-Teile im selben Format lassen sich direkt aneinanderhängen.
  return new Blob(parts).arrayBuffer();
}
