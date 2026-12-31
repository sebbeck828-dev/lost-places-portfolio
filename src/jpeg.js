// Entfernt Metadaten (EXIF mit GPS, XMP, Kommentare) aus einem JPEG und liest die Größe aus.
// Das Farbprofil bleibt erhalten.
export function cleanJpeg(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) throw new Error("Kein JPEG-Bild");
  const parts = [bytes.subarray(0, 2)];
  let w = 0;
  let h = 0;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    const end = i + 2 + view.getUint16(i + 2);
    if (end > bytes.length) break;
    if (marker === 0xda) {
      if (!w || !h) break;
      parts.push(bytes.subarray(i));
      return { data: new Blob(parts).arrayBuffer(), w, h };
    }
    // SOF0 bis SOF15 ohne DHT, JPG und DAC enthalten die Bildgröße.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      h = view.getUint16(i + 5);
      w = view.getUint16(i + 7);
    }
    const isProfile = marker === 0xe2 && String.fromCharCode(...bytes.subarray(i + 4, i + 15)) === "ICC_PROFILE";
    const isMeta = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee && !isProfile) || marker === 0xfe;
    if (!isMeta) parts.push(bytes.subarray(i, end));
    i = end;
  }
  throw new Error("Beschädigtes JPEG-Bild");
}
