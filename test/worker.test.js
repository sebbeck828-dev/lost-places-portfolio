import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { splitText } from "../src/voice.js";
import { JPEG, startWorker } from "./helper.js";

let w;
before(async () => { w = await startWorker(); });
after(() => w.stop());
const admin = async () => (await w.call("GET", "/api/admin")).json();
const content = async () => (await fetch(`${w.origin}/api/content`)).json();

test("ohne Anmeldung ist alles Private gesperrt", async () => {
  for (const [method, path] of [["GET", "/api/admin"], ["PUT", "/api/docs/site"], ["POST", "/api/albums"], ["GET", "/api/voices"], ["DELETE", "/api/photos/01"]]) {
    assert.equal((await w.call(method, path)).status, 401, path);
  }
  assert.equal((await w.call("POST", "/api/login", { password: "falsch" })).status, 401);
  assert.equal((await w.call("POST", "/api/login", { password: "x" }, { Origin: "https://fremd.example" })).status, 403);
});

test("Startinhalt ist da", async () => {
  const { albums, site } = await content();
  assert.equal(site.title, "ur.beckxx");
  assert.equal(albums[0].photos.length, 14);
  const image = await fetch(`${w.origin}/${albums[0].photos[0].src}`);
  assert.deepEqual([image.status, image.headers.get("content-type")], [200, "image/webp"]);
});

test("feste Dateien", async () => {
  for (const [path, type] of [["/", "text/html"], ["/admin", "text/html"], ["/app.js", "text/javascript"], ["/fonts/archivo.woff2", "font/woff2"]]) {
    const res = await fetch(w.origin + path);
    assert.equal(res.status, 200, path);
    assert.ok(res.headers.get("content-type").startsWith(type));
    const again = await w.worker.fetch(path, { headers: { "If-None-Match": res.headers.get("etag") } });
    assert.equal(again.status, 304);
  }
  assert.equal((await fetch(`${w.origin}/constructor`)).status, 404);
  assert.equal((await fetch(`${w.origin}/wrangler.jsonc`)).status, 404);
});

test("Google-Album: Abgleich, Entfernen, Fehler, Link bleibt geheim", async () => {
  await w.login();
  assert.equal((await w.call("POST", "/api/albums", { url: "https://evil.example/x" })).status, 400);
  const { id } = await (await w.call("POST", "/api/albums", { url: "https://photos.app.goo.gl/GEHEIM" })).json();
  const sync = async () => (await w.call("POST", `/api/albums/${id}/sync`)).json();
  w.world.photos = Array.from({ length: 20 }, (_, i) => `p${i}`);
  assert.deepEqual(await sync(), { added: 15, remaining: 5, total: 20, error: "" });
  assert.deepEqual(await sync(), { added: 5, remaining: 0, total: 20, error: "" });
  const find = async () => (await content()).albums.find((a) => a.id === id);
  let album = await find();
  assert.equal(album.title, "Bunker & Co");
  assert.equal(album.photos.length, 20);
  assert.deepEqual([album.photos[0].w, album.photos[0].h], [90, 60]);
  const image = await fetch(`${w.origin}/${album.photos[0].src}`);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.ok(!Buffer.from(await image.arrayBuffer()).includes("GEHEIM"));
  assert.ok(!JSON.stringify(await content()).includes("goo.gl"));

  const last = album.photos[19];
  w.world.photos = ["p19", "p0"];
  await sync();
  album = await find();
  assert.deepEqual(album.photos.map((p) => p.id), [last.id, album.photos[1].id]);
  w.world.googleFails = true;
  assert.match((await sync()).error, /404/);
  assert.equal((await find()).photos.length, 2);
  w.world.googleFails = false;
  assert.equal((await w.call("DELETE", `/api/photos/${last.id}`)).status, 400);
  await w.call("DELETE", `/api/albums/${id}`);
  assert.equal(await find(), undefined);
  assert.equal((await fetch(`${w.origin}/${last.src}`)).status, 404);
});

test("eigene Fotos hochladen und löschen", async () => {
  const form = (data) => {
    const f = new FormData();
    f.append("full", new Blob([data]), "a.jpg");
    f.append("thumb", new Blob([data]), "b.jpg");
    return f;
  };
  assert.equal((await w.call("POST", "/api/albums/start/photos", form("<script>"))).status, 400);
  const photo = await (await w.call("POST", "/api/albums/start/photos", form(JPEG))).json();
  assert.equal((await content()).albums[0].photos.at(-1).id, photo.id);
  assert.equal((await w.call("DELETE", `/api/photos/${photo.id}`)).status, 200);
  assert.equal((await content()).albums[0].photos.length, 14);
});

test("Beiträge, Entwürfe, ausgeblendete Fotos und Vorlesen", async () => {
  let { site, versions } = await admin();
  site.voice = "V1";
  site.edits["01"] = { hidden: true };
  assert.equal((await w.call("PUT", "/api/docs/site", { value: site, version: versions.site })).status, 200);
  assert.equal((await w.call("PUT", "/api/docs/site", { value: site, version: versions.site })).status, 409);
  const post = { id: "abc", title: "Der Bunker", date: "2026-12-31", cover: "", published: false, text: "Hallo **Welt**.\n\n[foto:02]\n\n## Ende" };
  await w.call("PUT", "/api/docs/posts", { value: [post], version: versions.posts });

  assert.equal((await w.call("POST", "/api/posts/abc/audio")).status, 400);
  await w.call("PUT", "/api/voice-key", { key: "sk_test" });
  assert.deepEqual(await (await w.call("GET", "/api/voices")).json(), [{ id: "V1", name: "Erzähler" }]);
  const sample = await w.call("GET", "/api/voices/V1/sample");
  assert.deepEqual([sample.headers.get("content-type"), await sample.text()], ["audio/mpeg", "PROBE"]);
  const { src } = await (await w.call("POST", "/api/posts/abc/audio")).json();
  assert.deepEqual(w.world.spoken, ["Der Bunker\n\nHallo Welt.\n\nEnde"]);

  let open = await content();
  assert.deepEqual([open.posts, open.audio], [[], {}]);
  assert.ok(!JSON.stringify(open).includes('"01"') && !("voice" in open.site));
  assert.ok(!JSON.stringify(await admin()).includes("sk_test"));

  post.published = true;
  post.text += " neu";
  await w.call("PUT", "/api/docs/posts", { value: [post], version: versions.posts + 1 });
  open = await content();
  assert.equal(open.audio.abc, src);
  assert.equal((await admin()).audio.abc.stale, true);

  const part = await fetch(`${w.origin}/${src}`, { headers: { Range: "bytes=2-4" } });
  assert.deepEqual([part.status, part.headers.get("content-range"), await part.text()], [206, "bytes 2-4/10", "CDE"]);

  w.world.voiceFails = true;
  const failed = await w.call("POST", "/api/posts/abc/audio");
  assert.match((await failed.json()).error, /Guthaben leer/);
  assert.equal((await content()).audio.abc, src);
});

test("lange Texte werden vollständig geteilt", () => {
  const text = `${"Satz eins ist hier. ".repeat(1500)}\n\n${"x".repeat(20000)}`;
  const parts = splitText(text);
  assert.ok(parts.every((p) => p.length <= 9000));
  assert.equal(parts.join("").replace(/\s/g, ""), text.replace(/\s/g, ""));
});

test("stündlicher Abgleich", async () => {
  await w.call("POST", "/api/albums", { title: "Cron", url: "https://photos.app.goo.gl/abc" });
  await w.worker.scheduled({ cron: "17 * * * *" });
  assert.equal((await content()).albums.find((a) => a.title === "Cron").photos.length, 2);
});

test("Abmelden und Sperre nach zu vielen Versuchen", async () => {
  await w.call("POST", "/api/logout");
  assert.equal((await w.call("GET", "/api/admin")).status, 401);
  for (let i = 0; i < 10; i += 1) await w.call("POST", "/api/login", { password: "falsch" });
  assert.equal((await w.login()).status, 429);
});
