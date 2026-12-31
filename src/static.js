// Liefert Homepage und Editor aus. src/files.gen.js entsteht durch scripts/pack.js.
import files from "./files.gen.js";

const PAGES = { "/": "/index.html", "/admin": "/admin.html" };

export function serveStatic(request) {
  const { pathname } = new URL(request.url);
  const file = Object.hasOwn(files, PAGES[pathname] ?? pathname) && files[PAGES[pathname] ?? pathname];
  if (!file || !["GET", "HEAD"].includes(request.method)) return new Response("Nicht gefunden", { status: 404 });
  const headers = {
    "Content-Type": file.type,
    "Cache-Control": file.type === "font/woff2" ? "public, max-age=604800" : "no-cache",
    ETag: file.etag,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  // Cloudflare macht aus dem ETag beim Komprimieren einen schwachen (W/"…").
  if (request.headers.get("If-None-Match")?.includes(file.etag)) return new Response(null, { status: 304, headers });
  file.bytes ??= Uint8Array.fromBase64(file.data);
  return new Response(file.bytes, { headers });
}
