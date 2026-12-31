// Der Editor spricht mit src/worker.js. Dort wird bei jeder Anfrage die Anmeldung geprüft.
const $ = (id) => document.getElementById(id);
let files = {}; // name -> { version, saved }: letzter bekannter Stand auf dem Server
let site, posts, albums, audio, hasVoiceKey;
let voices = null;
let busy = false; // Abgleich, Hochladen oder Vertonen läuft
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

/* Server */

async function api(method, path, data) {
  const isForm = data instanceof FormData;
  const res = await fetch(`api/${path}`, {
    method,
    headers: data && !isForm ? { "Content-Type": "application/json" } : {},
    body: isForm ? data : data && JSON.stringify(data),
  });
  const result = await res.json().catch(() => ({}));
  if (res.ok) return result;
  const err = new Error(result.error || `Der Server meldet Fehler ${res.status}.`);
  err.status = res.status;
  throw err;
}

const serialize = (data) => JSON.stringify(data);
const current = () => ({ site, posts });
const changed = () => Object.entries(current()).filter(([name, data]) => serialize(data) !== files[name].saved);

async function start() {
  const data = await api("GET", "admin");
  ({ site, posts, albums, audio, hasVoiceKey } = data);
  for (const name of ["site", "posts"]) files[name] = { version: data.versions[name], saved: serialize(data[name]) };
  $("login").hidden = true;
  $("app").hidden = false;
  show("seite");
  refresh();
}

// Alben, Fotos und Ton speichert der Server sofort. Offene Texte im Editor bleiben unberührt.
async function reload() {
  ({ albums, audio, hasVoiceKey } = await api("GET", "admin"));
  refresh();
  show(tab);
}

async function save() {
  if (posts.some((p) => !/^\d{4}-\d\d-\d\d$/.test(p.date))) {
    $("status").textContent = "Einem Beitrag fehlt das Datum.";
    return false;
  }
  $("save").disabled = true;
  $("status").textContent = "Wird gespeichert …";
  try {
    for (const [name, value] of changed()) {
      const saved = serialize(value);
      const { version } = await api("PUT", `docs/${name}`, { value, version: files[name].version });
      files[name] = { version, saved };
    }
    ({ audio } = await api("GET", "admin"));
    refresh();
    $("status").textContent = "Gespeichert und online.";
    return true;
  } catch (err) {
    $("save").disabled = false;
    $("status").textContent = `Nicht gespeichert: ${err.message}`;
    return false;
  }
}

// Führt eine Aktion aus, die der Server sofort speichert, und zeigt danach den neuen Stand.
async function run(text, action) {
  if (busy) return;
  busy = true;
  document.body.classList.add("busy");
  $("status").textContent = text;
  let message = "Erledigt.";
  try {
    const result = await action();
    if (typeof result === "string") message = result;
  } catch (err) {
    message = err.message;
  }
  try {
    await reload();
  } catch (err) {
    message = err.message;
  }
  busy = false;
  document.body.classList.remove("busy");
  $("status").textContent = message;
}

/* Oberfläche */

function refresh() {
  const dirty = changed().length > 0;
  $("save").disabled = !dirty;
  $("status").textContent = dirty ? "Ungespeicherte Änderungen" : "";
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    sessionStorage.setItem("preview", JSON.stringify({ site, posts, albums, audio: Object.fromEntries(Object.entries(audio).map(([id, a]) => [id, a.src])) }));
    // Die Nummer erzwingt ein Neuladen, auch wenn sich nur der Teil hinter # ändert.
    previewRun += 1;
    const post = tab === "blog" && openPost ? `#blog/${openPost.id}` : "";
    $("preview").contentWindow.location.replace(`./?preview=${previewRun}${post}`);
  }, 500);
}

function show(name) {
  tab = name;
  for (const b of $("tabs").children) b.setAttribute("aria-current", b.dataset.tab === name);
  $("app").classList.remove("previewing");
  $("show-preview").textContent = "Vorschau";
  $("panel").replaceChildren(...{ seite: sitePanel, fotos: photoPanel, blog: blogPanel, alben: albumPanel, stimme: voicePanel }[name]());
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
  el.value = object[key] ?? "";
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
      make("h2", { textContent: "Rundgang" }),
      albumSelect("Fotos für den Flur beim Scrollen", site, "tourAlbum", "Alle Lost Places"),
      hint("Gezeigt werden die ersten 12 Fotos. Hat das Album weniger als 3, kommen sie aus allen Lost Places.")),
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
    if (!allPhotos().length) return [hint("Noch keine Fotos. Lege unter „Alben“ ein Album an.")];
    return albums.filter((a) => a.photos.length).flatMap((album) => [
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
    ...(photo.own
      ? [button("Foto löschen", () => {
        if (!confirm("Dieses Foto endgültig löschen?")) return;
        openPhoto = null;
        run("Wird gelöscht …", () => api("DELETE", `photos/${photo.id}`));
      })]
      : [hint("Dieses Foto kommt aus Google Fotos. Zum Löschen nimm es dort aus dem Album.")]),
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
    make("div", { className: "group" }, make("h2", { textContent: "Album" }), ...postAlbum(post)),
    make("div", { className: "group" }, make("h2", { textContent: "Vorlesen" }), ...narration(post)),
  ];
}

function narration(post) {
  const sound = audio[post.id];
  const create = () => {
    if (sound && !confirm("Den Beitrag neu vertonen? Das kostet noch einmal Guthaben.")) return;
    run("Wird vertont, das kann ein paar Minuten dauern …", async () => {
      if (changed().length && !await save()) throw new Error($("status").textContent);
      await api("POST", `posts/${post.id}/audio`);
      return "Fertig vertont.";
    });
  };
  if (!hasVoiceKey || !site.voice) return [hint("Richte zuerst unter „Stimme“ den ElevenLabs-Zugang und eine Erzählstimme ein.")];
  if (!sound) {
    return [
      hint(`Speichert den Beitrag und lässt ihn von ElevenLabs vorlesen. Das kostet Guthaben, der Text hat etwa ${post.text.length} Zeichen.`),
      button("Vorlesen lassen", create),
    ];
  }
  const player = make("audio", { controls: true, preload: "none", src: sound.src });
  return [
    player,
    ...(sound.stale ? [hint("Text oder Stimme haben sich seit der Aufnahme geändert.")] : []),
    make("div", { className: "row" },
      button("Neu vertonen", create),
      button("Aufnahme löschen", () => {
        if (confirm("Die Aufnahme löschen?")) run("Wird gelöscht …", () => api("DELETE", `posts/${post.id}/audio`));
      })),
  ];
}

function voicePanel() {
  const key = make("input", { type: "password", autocomplete: "off", placeholder: hasVoiceKey ? "Gespeichert. Zum Ersetzen neuen Schlüssel einfügen" : "sk_…" });
  const choice = voices
    ? select("Erzählstimme", site, "voice", [["", "Bitte wählen"], ...voices.map((v) => [v.id, v.name]),
      ...(site.voice && !voices.some((v) => v.id === site.voice) ? [[site.voice, `Aktuelle Stimme (${site.voice})`]] : [])])
    : field("Voice ID der Erzählstimme", site, "voice");
  const player = make("audio", { controls: true, preload: "none" });
  const showSample = () => {
    player.hidden = !hasVoiceKey || !/^\w+$/.test(site.voice);
    if (!player.hidden) player.src = `api/voices/${site.voice}/sample`;
  };
  choice.addEventListener("change", () => {
    showSample();
    if (!player.hidden) player.play().catch(() => { $("status").textContent = "Zu dieser Stimme gibt es keine Hörprobe."; });
  });
  showSample();
  return [
    hint("ElevenLabs liest deine Geschichten vor. Lege dort einen API-Schlüssel an, der nur „Text to Speech“ und „Voices“ (lesen) darf, am besten mit Guthabenlimit."),
    make("label", {}, "API-Schlüssel", key),
    make("div", { className: "row" },
      button("Schlüssel speichern", () => {
        if (key.value.trim()) run("Wird gespeichert …", () => api("PUT", "voice-key", { key: key.value }));
      }),
      ...(hasVoiceKey ? [button("Schlüssel löschen", () => {
        if (confirm("Den ElevenLabs-Schlüssel löschen?")) run("Wird gelöscht …", () => api("PUT", "voice-key", { key: "" }));
      })] : [])),
    make("div", { className: "group" },
      choice,
      player,
      ...(hasVoiceKey && !voices ? [button("Meine Stimmen laden", () => run("Stimmen werden geladen …", async () => {
        voices = await api("GET", "voices");
        return `${voices.length} Stimmen gefunden.`;
      }))] : []),
      hint("Die Stimme gilt für neue Aufnahmen. Hörproben kosten kein Guthaben. Danach oben auf „Veröffentlichen“ tippen.")),
  ];
}

// Verkleinert ein Foto im Browser. Dabei fallen Standort und andere Metadaten weg.
async function shrink(file, size) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, size / Math.max(image.width, image.height));
  const canvas = make("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((done, fail) => {
    canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("Foto nicht lesbar"))), "image/jpeg", 0.85);
  });
}

function upload(album, files) {
  run("Fotos werden hochgeladen …", async () => {
    let failed = 0;
    for (const [i, file] of files.entries()) {
      $("status").textContent = `Foto ${i + 1} von ${files.length} wird hochgeladen …`;
      try {
        const form = new FormData();
        form.append("full", await shrink(file, 2000), "full.jpg");
        form.append("thumb", await shrink(file, 800), "thumb.jpg");
        await api("POST", `albums/${album.id}/photos`, form);
      } catch (err) {
        if (err.status === 401) throw err;
        failed += 1;
      }
    }
    return failed ? `${failed} von ${files.length} Fotos ließen sich nicht hochladen.` : `${files.length} Fotos hochgeladen.`;
  });
}

async function syncAlbum(id) {
  // Der Server holt immer nur ein paar Fotos auf einmal.
  for (;;) {
    const { added, remaining, total, error } = await api("POST", `albums/${id}/sync`);
    if (!added || !remaining) return error || `Abgeglichen: ${total} Fotos.`;
    $("status").textContent = `${total - remaining} von ${total} Fotos geholt …`;
  }
}

function albumSelect(label, object, key, none) {
  const id = object[key];
  return select(label, object, key, [
    ["", none],
    ...(id && !albums.some((a) => a.id === id) ? [[id, "Gelöschtes Album"]] : []),
    ...albums.map((a) => [a.id, `${a.title || "Ohne Titel"} (${a.photos.length})`]),
  ]);
}

function postAlbum(post) {
  const link = make("input", { type: "url", placeholder: "https://photos.app.goo.gl/…" });
  const add = () => {
    const url = link.value.trim();
    if (!url) return;
    run("Album wird geholt …", async () => {
      const { id } = albums.find((a) => a.url === url) ?? await api("POST", "albums", { url });
      post.album = id;
      return `${await syncAlbum(id)} Jetzt noch veröffentlichen.`;
    });
  };
  return [
    albumSelect("Diese Fotos unter dem Beitrag zeigen", post, "album", "Kein Album"),
    make("label", {}, "Oder neuer Link aus Google Fotos", link),
    button("Album holen", add),
    hint("Ein neues Album erscheint auch im Archiv. Titel, Bereich und Kategorie änderst du unter „Alben“."),
  ];
}

function albumPanel() {
  const saveAlbum = ({ id, title, url, area, category }) => run("Wird gespeichert …", () => api("PUT", `albums/${id}`, { title, url, area, category }));
  const move = (i, step) => {
    const ids = albums.map((a) => a.id);
    ids.splice(i + step, 0, ...ids.splice(i, 1));
    run("Wird gespeichert …", () => api("PUT", "albums", { ids }));
  };
  return [
    hint("Jedes Album kann Fotos aus Google Fotos holen, eigene Fotos enthalten oder beides. Änderungen hier sind sofort online."),
    button("Neues Album", () => run("Wird angelegt …", () => api("POST", "albums", { title: "" })), { className: "main" }),
    ...albums.map((saved, i) => {
      const album = { ...saved };
      const files = make("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
      files.onchange = () => files.files.length && upload(album, [...files.files]);
      const group = make("div", { className: "group" },
        make("h2", { textContent: `${saved.title || "Ohne Titel"} (${saved.photos.length})` }),
        field("Titel", album, "title", { placeholder: "Leer = Name aus Google Fotos" }),
        field("Link aus Google Fotos (optional, bleibt geheim)", album, "url", { type: "url", placeholder: "https://photos.app.goo.gl/…" }),
        select("Bereich", album, "area", [["archiv", "Lost Places"], ["bike", "Bike"]]),
        select("Kategorie für alle Fotos darin", album, "category", categoryOptions("Keine")),
        ...(saved.error ? [make("p", { className: "problem", textContent: saved.error })] : []),
        make("div", { className: "row" },
          ...(saved.url ? [button("Jetzt abgleichen", () => run("Album wird abgeglichen …", () => syncAlbum(saved.id)))] : []),
          button("Fotos hochladen", () => files.click()),
          ...["↑", "↓"].map((text, k) => {
            const b = button(text, () => move(i, k ? 1 : -1), { disabled: k ? i === albums.length - 1 : i === 0 });
            b.setAttribute("aria-label", `Album nach ${k ? "unten" : "oben"}`);
            return b;
          }),
          button("Löschen", () => {
            if (confirm(`Album „${saved.title || "Ohne Titel"}“ mit ${saved.photos.length} Fotos von der Homepage löschen?`)) {
              run("Wird gelöscht …", () => api("DELETE", `albums/${saved.id}`));
            }
          })),
        files);
      for (const el of group.querySelectorAll("input:not([type=file]), select")) el.addEventListener("change", () => saveAlbum(album));
      return group;
    }),
    hint("In Google Fotos: Album öffnen, auf Teilen tippen, dann „Link erstellen“. Neue Fotos kommen danach nach und nach von selbst dazu."),
  ];
}

/* Anmeldung */

$("login").onsubmit = async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  try {
    await api("POST", "login", { password: $("password").value });
    $("password").value = "";
    await start();
  } catch (err) {
    $("login-error").textContent = err.message;
  }
};
$("logout").onclick = async () => {
  if (changed().length && !confirm("Ungespeicherte Änderungen verwerfen und abmelden?")) return;
  await api("POST", "logout").catch(() => {});
  files = {};
  sessionStorage.removeItem("preview");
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
  if (files.site && files.posts && (busy || changed().length)) e.preventDefault();
});

start().catch((err) => {
  $("login").hidden = false;
  if (err.status !== 401) $("login-error").textContent = err.message;
});
