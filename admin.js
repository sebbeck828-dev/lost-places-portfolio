// Der Editor schreibt direkt über die GitHub-API ins Repository. Den Schutz übernimmt
// GitHub: Ohne gültigen Zugangsschlüssel wird jeder Schreibversuch dort abgelehnt.
const REPO = "sebbeck828-dev/lost-places-portfolio";
const API = `https://api.github.com/repos/${REPO}`;
const KEY = "lostfound-token";

const $ = (id) => document.getElementById(id);
let token = "";
let files = {}; // name -> { sha, saved }: letzter bekannter Stand auf GitHub
let site, posts, albums, audio;
let tab = "seite";
let openPost = null;
let openPhoto = null;
let previewTimer;
let previewRun = 0;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

/* GitHub */

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    cache: "no-store",
    ...options,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", ...options.headers },
  });
  if (res.ok) return res;
  const messages = {
    401: "Der Zugangsschlüssel ist ungültig oder abgelaufen.",
    403: "Der Zugangsschlüssel hat dafür keine Berechtigung.",
    404: "Nicht gefunden. Gilt der Zugangsschlüssel für dieses Repository?",
    409: "Die Seite wurde inzwischen woanders geändert. Kopiere dir offene Texte und lade den Editor neu.",
  };
  throw new Error(messages[res.status] || `GitHub meldet Fehler ${res.status}.`);
}

function decode(base64) {
  return new TextDecoder().decode(Uint8Array.from(atob(base64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
}

function encode(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const serialize = (data) => `${JSON.stringify(data, null, 1)}\n`;
const current = () => ({ site: serialize(site), posts: serialize({ posts }) });
const changed = () => Object.entries(current()).filter(([name, text]) => text !== files[name].saved);

async function loadFile(name) {
  const file = await (await api(`/contents/data/${name}.json`)).json();
  const data = JSON.parse(decode(file.content));
  files[name] = { sha: file.sha, saved: serialize(data) };
  return data;
}

async function start() {
  const repo = await (await api("")).json();
  if (!repo.permissions?.push) throw new Error("Dieser Zugangsschlüssel darf die Homepage nicht bearbeiten.");
  site = await loadFile("site");
  ({ posts } = await loadFile("posts"));
  const gallery = await api("/contents/data/gallery.json", { headers: { Accept: "application/vnd.github.raw+json" } });
  ({ albums } = await gallery.json());
  audio = await (await api("/contents/data/audio.json", { headers: { Accept: "application/vnd.github.raw+json" } })).json();
  // Einstellungen an die abgeglichenen Alben anpassen. "start" sind die Startbilder.
  const synced = albums.filter((a) => a.id !== "start");
  site.albums = site.albums.filter((s) => synced.some((a) => a.id === s.id));
  for (const { id } of synced) {
    if (!site.albums.some((s) => s.id === id)) site.albums.push({ id, title: "", area: "archiv", category: "" });
  }
  files.site.saved = serialize(site);
  $("login").hidden = true;
  $("app").hidden = false;
  show("seite");
  refresh();
}

function invalid() {
  if (posts.some((p) => !/^\d{4}-\d\d-\d\d$/.test(p.date))) return "Einem Beitrag fehlt das Datum.";
  return "";
}

async function save() {
  const problem = invalid();
  if (problem) return void ($("status").textContent = problem);
  $("save").disabled = true;
  $("status").textContent = "Wird gespeichert …";
  try {
    for (const [name, text] of changed()) {
      const res = await api(`/contents/data/${name}.json`, {
        method: "PUT",
        body: JSON.stringify({ message: `Editor: ${name}.json geändert`, content: encode(text), sha: files[name].sha }),
      });
      files[name] = { sha: (await res.json()).content.sha, saved: text };
    }
    refresh();
    $("status").textContent = "Gespeichert. In ein bis zwei Minuten ist es online.";
  } catch (err) {
    $("save").disabled = false;
    $("status").textContent = `Nicht gespeichert: ${err.message}`;
  }
}

async function syncNow() {
  try {
    await api("/actions/workflows/sync-photos.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
    $("status").textContent = "Abgleich gestartet. Lade den Editor in ein paar Minuten neu.";
  } catch (err) {
    $("status").textContent = `Abgleich nicht gestartet: ${err.message}`;
  }
}

/* Oberfläche */

function refresh() {
  const dirty = changed().length > 0;
  $("save").disabled = !dirty;
  $("status").textContent = dirty ? "Ungespeicherte Änderungen" : "";
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    sessionStorage.setItem("preview", JSON.stringify({ site, posts, albums, audio }));
    // Die Nummer erzwingt ein Neuladen, auch wenn sich nur der Teil hinter # ändert.
    previewRun += 1;
    const post = tab === "blog" && openPost ? `#blog/${openPost.id}` : "";
    $("preview").contentWindow.location.replace(`index.html?preview=${previewRun}${post}`);
  }, 500);
}

function show(name) {
  tab = name;
  for (const b of $("tabs").children) b.setAttribute("aria-current", b.dataset.tab === name);
  $("app").classList.remove("previewing");
  $("show-preview").textContent = "Vorschau";
  $("panel").replaceChildren(...{ seite: sitePanel, fotos: photoPanel, blog: blogPanel, alben: albumPanel }[name]());
}

const button = (text, onclick, props = {}) => make("button", { type: "button", textContent: text, onclick, ...props });
const hint = (text) => make("p", { className: "hint", textContent: text });

function field(label, object, key, props = {}) {
  const { tag = "input", ...rest } = props;
  const input = make(tag, { value: object[key] ?? "", ...rest });
  input.oninput = () => {
    object[key] = input.value;
    refresh();
  };
  return make("label", {}, label, input);
}

function check(label, checked, onchange) {
  const input = make("input", { type: "checkbox", checked });
  input.onchange = () => {
    onchange(input.checked);
    refresh();
  };
  return make("label", { className: "check" }, input, label);
}

function select(label, object, key, options) {
  const el = make("select", {}, ...options.map(([value, text]) => make("option", { value, textContent: text })));
  el.value = object[key];
  el.onchange = () => {
    object[key] = el.value;
    refresh();
  };
  return make("label", {}, label, el);
}

function moveItem(array, i, step) {
  const [item] = array.splice(i, 1);
  array.splice(i + step, 0, item);
  refresh();
  show(tab);
}

function arrows(array, i, name) {
  return ["↑", "↓"].map((text, k) => {
    const b = button(text, () => moveItem(array, i, k ? 1 : -1), { disabled: k ? i === array.length - 1 : i === 0 });
    b.setAttribute("aria-label", `${name} nach ${k ? "unten" : "oben"}`);
    return b;
  });
}

const categoryOptions = (none) => [["", none], ...site.categories.map((c) => [c.id, c.title])];

const allPhotos = () => albums.flatMap((a) => a.photos);

function pickPhoto(onPick) {
  $("picker-grid").replaceChildren(...allPhotos().map((p, i) => {
    const b = button("", () => {
      $("picker").close();
      onPick(p.id);
    });
    b.setAttribute("aria-label", `Foto ${i + 1}`);
    b.append(make("img", { src: p.thumb, alt: "", loading: "lazy" }));
    return b;
  }));
  $("picker").showModal();
}

function photoChoice(label, object, key) {
  const photo = allPhotos().find((p) => p.id === object[key]);
  const set = (id) => {
    object[key] = id;
    refresh();
    show(tab);
  };
  return make("div", { className: "row" },
    ...(photo ? [make("img", { className: "small", src: photo.thumb, alt: "" })] : []),
    button(`${label} wählen`, () => pickPhoto(set)),
    ...(photo ? [button("Entfernen", () => set(""))] : []));
}

function sitePanel() {
  const sections = site.sections.map((s, i) => {
    const title = make("input", { value: s.title, oninput: () => { s.title = title.value; refresh(); } });
    title.setAttribute("aria-label", "Name des Bereichs");
    const visible = check("", s.show, (on) => { s.show = on; });
    visible.querySelector("input").setAttribute("aria-label", `${s.title} anzeigen`);
    return make("div", { className: "row" }, visible, title, ...arrows(site.sections, i, s.title));
  });
  const categories = site.categories.map((c, i) => {
    const title = make("input", { value: c.title, oninput: () => { c.title = title.value; refresh(); } });
    title.setAttribute("aria-label", "Name der Kategorie");
    return make("div", { className: "row" }, title, ...arrows(site.categories, i, c.title),
      button("Entfernen", () => { site.categories.splice(i, 1); refresh(); show("seite"); }));
  });
  return [
    make("h2", { textContent: "Texte" }),
    field("Name der Seite", site, "title"),
    field("Große Überschrift", site, "headline"),
    field("Zeile darunter", site, "intro"),
    field("Knopf", site, "button"),
    field("Über mich (optional)", site, "about", { tag: "textarea" }),
    field("Fußzeile", site, "footer"),
    make("div", { className: "group" },
      make("h2", { textContent: "Aussehen" }),
      select("Fotos", site, "look", [["sw", "Schwarz-weiß, Farbe beim Darüberfahren"], ["farbe", "Immer in Farbe"]]),
      photoChoice("Titelbild", site, "heroPhoto")),
    make("div", { className: "group" },
      make("h2", { textContent: "Erzählstimme" }),
      field("Voice ID von ElevenLabs", site, "voice"),
      hint("Gilt für alle Beiträge mit „Vorlesen lassen“. Eine andere Stimme vertont sie alle neu und kostet Guthaben.")),
    make("div", { className: "group" },
      make("h2", { textContent: "Bereiche" }),
      hint("Häkchen zeigt den Bereich an, die Pfeile ändern die Reihenfolge. Leere Bereiche bleiben unsichtbar."),
      ...sections),
    make("div", { className: "group" },
      make("h2", { textContent: "Kategorien" }),
      hint("Filter im Archiv. Eine Kategorie erscheint, sobald mindestens ein Foto darin ist."),
      ...categories,
      button("Kategorie hinzufügen", () => {
        site.categories.push({ id: Date.now().toString(36), title: "Neue Kategorie" });
        refresh();
        show("seite");
      })),
  ];
}

function photoPanel() {
  const photo = allPhotos().find((p) => p.id === openPhoto);
  if (!photo) {
    return albums.flatMap((album) => [
      make("h2", { textContent: album.title }),
      make("div", { className: "thumbs" }, ...album.photos.map((p, i) => {
        const b = button("", () => { openPhoto = p.id; show("fotos"); }, { className: site.edits[p.id]?.hidden ? "hidden" : "" });
        b.setAttribute("aria-label", `Foto ${i + 1} bearbeiten`);
        b.append(make("img", { src: p.thumb, alt: "", loading: "lazy" }));
        return b;
      })),
    ]);
  }

  const edit = { brightness: 100, contrast: 100, color: 100, caption: "", category: "", hidden: false, ...site.edits[photo.id] };
  const img = make("img", { className: "big", src: photo.src, alt: "" });
  const paint = () => {
    img.style.filter = `brightness(${edit.brightness}%) contrast(${edit.contrast}%) saturate(${edit.color}%)`;
  };
  // Nur Abweichungen speichern, damit site.json klein bleibt.
  const store = () => {
    const kept = Object.entries(edit).filter(([k, v]) => (["brightness", "contrast", "color"].includes(k) ? v !== 100 : v));
    if (kept.length) site.edits[photo.id] = Object.fromEntries(kept);
    else delete site.edits[photo.id];
    paint();
    refresh();
  };
  const slider = (label, key, min, max) => {
    const input = make("input", { type: "range", min, max, value: edit[key] });
    input.oninput = () => { edit[key] = Number(input.value); store(); };
    return make("label", {}, label, input);
  };
  const category = select("Kategorie", edit, "category", categoryOptions("Wie im Album eingestellt"));
  category.querySelector("select").addEventListener("change", store);
  const caption = make("input", { value: edit.caption, oninput: () => { edit.caption = caption.value; store(); } });
  paint();
  return [
    make("div", { className: "row" },
      button("← Alle Fotos", () => { openPhoto = null; show("fotos"); }),
      button("Regler zurücksetzen", () => {
        Object.assign(edit, { brightness: 100, contrast: 100, color: 100 });
        store();
        show("fotos");
      })),
    img,
    slider("Helligkeit", "brightness", 30, 200),
    slider("Kontrast", "contrast", 50, 200),
    slider("Farbe", "color", 0, 200),
    category,
    make("label", {}, "Bildunterschrift", caption),
    check("Auf der Homepage ausblenden", edit.hidden, (on) => { edit.hidden = on; store(); }),
    hint("Ausgeblendete Fotos bleiben in deinem öffentlichen Repository abrufbar. Zum Entfernen nimm sie in Google Fotos aus dem Album."),
  ];
}

function blogPanel() {
  if (!openPost) {
    return [
      button("Neuer Beitrag", () => {
        const now = new Date();
        const date = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        openPost = { id: now.getTime().toString(36), title: "", date, cover: "", text: "", published: false };
        posts.unshift(openPost);
        refresh();
        show("blog");
      }, { className: "main" }),
      ...posts.map((p) => button(`${p.title || "Ohne Titel"}${p.published ? "" : " (Entwurf)"}`, () => {
        openPost = p;
        refresh();
        show("blog");
      })),
      ...(posts.length ? [] : [hint("Noch keine Beiträge. Der Blog erscheint auf der Homepage, sobald der erste veröffentlicht ist.")]),
    ];
  }

  const post = openPost;
  const text = field("Text", post, "text", { tag: "textarea", className: "long" });
  const area = text.querySelector("textarea");
  const insert = (before, after = "") => {
    const { selectionStart: a, selectionEnd: b, value } = area;
    area.setRangeText(before + value.slice(a, b) + after, a, b, "end");
    area.oninput();
    area.focus();
  };
  return [
    make("div", { className: "row" },
      button("← Alle Beiträge", () => { openPost = null; refresh(); show("blog"); }),
      button("Löschen", () => {
        if (!confirm(`„${post.title || "Ohne Titel"}“ löschen?`)) return;
        posts.splice(posts.indexOf(post), 1);
        openPost = null;
        refresh();
        show("blog");
      })),
    field("Titel", post, "title"),
    field("Datum", post, "date", { type: "date" }),
    photoChoice("Vorschaubild", post, "cover"),
    make("div", { className: "row" },
      button("Überschrift", () => insert("\n\n## ")),
      button("Fett", () => insert("**", "**")),
      button("Foto einfügen", () => pickPhoto((id) => insert(`\n\n[foto:${id}]\n\n`)))),
    text,
    check("Auf der Homepage zeigen", post.published, (on) => { post.published = on; }),
    check("Vorlesen lassen", Boolean(post.narrate), (on) => { post.narrate = on; }),
    hint("ElevenLabs liest den Beitrag nach dem Veröffentlichen vor, das dauert ein paar Minuten. Jede spätere Textänderung vertont ihn komplett neu und kostet wieder Guthaben."),
    hint("Entwürfe erscheinen nicht auf der Homepage, sind nach dem Speichern aber im öffentlichen Repository lesbar."),
  ];
}

function albumPanel() {
  return [
    hint("Lege in Google Fotos ein Album für die Homepage an und tippe auf Teilen, dann „Link erstellen“. Alle Fotos darin werden öffentlich."),
    hint("Der Link selbst bleibt geheim: Trage ihn auf GitHub im Secret GOOGLE_ALBUMS ein, einen Link pro Zeile. GitHub zeigt den alten Inhalt nicht mehr an, füge deshalb immer alle Links ein."),
    make("a", { href: `https://github.com/${REPO}/settings/secrets/actions`, target: "_blank", rel: "noopener", textContent: "Secrets auf GitHub öffnen" }),
    hint("Starte danach den Abgleich und lade den Editor nach ein paar Minuten neu. Dann erscheint das Album hier."),
    button("Jetzt abgleichen", syncNow, { className: "main" }),
    ...site.albums.map((album, i) => make("div", { className: "group" },
      make("h2", { textContent: albums.find((a) => a.id === album.id).title }),
      field("Titel (leer = Name aus Google Fotos)", album, "title"),
      select("Bereich", album, "area", [["archiv", "Lost Places"], ["bike", "Bike"]]),
      select("Kategorie für alle Fotos darin", album, "category", categoryOptions("Keine")),
      make("div", { className: "row" }, ...arrows(site.albums, i, "Album")))),
    hint("Neue Fotos kommen alle sechs Stunden von selbst dazu, und immer nach dem Veröffentlichen."),
  ];
}

/* Anmeldung */

function forget() {
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
  sessionStorage.removeItem("preview");
}

$("login").onsubmit = async (e) => {
  e.preventDefault();
  token = $("token").value.trim();
  $("login-error").textContent = "";
  try {
    await start();
    ($("remember").checked ? localStorage : sessionStorage).setItem(KEY, token);
    $("token").value = "";
  } catch (err) {
    $("login-error").textContent = err.message;
  }
};
$("logout").onclick = () => {
  if (changed().length && !confirm("Ungespeicherte Änderungen verwerfen und abmelden?")) return;
  forget();
  files = {};
  location.reload();
};
$("save").onclick = save;
$("picker-close").onclick = () => $("picker").close();
$("show-preview").onclick = () => {
  const on = $("app").classList.toggle("previewing");
  $("show-preview").textContent = on ? "Bearbeiten" : "Vorschau";
};
for (const b of $("tabs").children) b.onclick = () => { openPhoto = null; openPost = null; show(b.dataset.tab); refresh(); };
addEventListener("beforeunload", (e) => {
  if (files.site && files.posts && changed().length) e.preventDefault();
});

$("repo-name").textContent = REPO;
token = localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || "";
if (token) {
  start().catch((err) => {
    $("login").hidden = false;
    $("login-error").textContent = err.message;
  });
} else {
  $("login").hidden = false;
}
