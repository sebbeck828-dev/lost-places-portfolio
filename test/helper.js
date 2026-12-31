// Startet den Worker lokal, mit nachgestelltem Google Fotos und ElevenLabs.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createTestHarness } from "wrangler";

const root = fileURLToPath(new URL("../", import.meta.url));
export const PASSWORD = "geheimes-testpasswort";
const segment = (marker, data) => Buffer.concat([Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
export const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  segment(0xe1, Buffer.from("Exif\0\0GPS-GEHEIM")),
  segment(0xc0, Buffer.from([8, 0, 60, 0, 90, 1, 1, 0x11, 0])),
  segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
  Buffer.from([1, 2, 3, 0xff, 0xd9]),
]);

export async function startWorker() {
  const world = { photos: [], spoken: [], voiceFails: false, googleFails: false };
  // Abrufe des Workers nach außen laufen durch das fetch dieses Prozesses.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (["localhost", "127.0.0.1"].includes(url.hostname)) return realFetch(request);
    if (url.hostname === "photos.app.goo.gl") {
      if (world.googleFails) return new Response("", { status: 404 });
      const list = world.photos.map((id) => `["AF1Qip${id}",["https://lh3.googleusercontent.com/${id}",900,600`).join("");
      return new Response(`<meta property="og:title" content="Bunker &amp; Co · 3. Sept.">${list}`);
    }
    if (url.hostname === "lh3.googleusercontent.com") return new Response(JPEG);
    if (url.hostname === "api.elevenlabs.io") {
      if (world.voiceFails) return Response.json({ detail: { message: "Guthaben leer" } }, { status: 401 });
      if (url.pathname.endsWith("/voices")) return Response.json({ voices: [{ voice_id: "V1", name: "Erzähler" }] });
      if (url.pathname.endsWith("/voices/V1")) return Response.json({ preview_url: "https://proben.example/v1.mp3" });
      world.spoken.push((await request.json()).text);
      return new Response("ABCDEFGHIJ");
    }
    if (url.hostname === "proben.example") return new Response("PROBE");
    throw new Error(`Unerwarteter Abruf: ${url.hostname}`);
  };
  const server = createTestHarness({ root, workers: [{ configPath: "wrangler.jsonc", secrets: { ADMIN_PASSWORD: PASSWORD } }] });
  const { origin } = (await server.listen()).url;
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB");
  const { MEDIA } = await worker.getEnv();
  for (const name of await readdir(`${root}seed/start`)) await MEDIA.put(`media/start-${name}`, new Uint8Array(await readFile(`${root}seed/start/${name}`)).buffer);
  let cookie = "";
  const call = async (method, path, data, headers = {}) => {
    const form = data instanceof FormData;
    const res = await fetch(origin + path, {
      method,
      headers: { Origin: origin, Cookie: cookie, ...headers },
      body: form ? data : data && JSON.stringify(data),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  };
  const login = () => call("POST", "/api/login", { password: PASSWORD });
  const stop = () => {
    globalThis.fetch = realFetch;
    return server.close();
  };
  return { worker, world, origin, call, login, stop };
}
