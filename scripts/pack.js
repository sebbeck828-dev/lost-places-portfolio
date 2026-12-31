// Packt die Dateien aus public/ in ein Modul, das der Worker mitbringt.
// Wrangler ruft das vor jedem Start und jedem Veröffentlichen auf.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const TYPES = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8",
  txt: "text/plain; charset=utf-8", png: "image/png", woff2: "font/woff2",
};
const root = new URL("../", import.meta.url);
const files = {};
for (const entry of readdirSync(new URL("public", root), { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = `${entry.parentPath}/${entry.name}`.split("/public/").pop();
  const type = TYPES[path.split(".").pop()];
  if (!type) throw new Error(`Unbekannter Dateityp: ${path}`);
  const data = readFileSync(new URL(`public/${path}`, root));
  files[`/${path}`] = { type, etag: `"${createHash("sha256").update(data).digest("hex").slice(0, 16)}"`, data: data.toString("base64") };
}
writeFileSync(new URL("src/files.gen.js", root), `export default ${JSON.stringify(files)};\n`);
