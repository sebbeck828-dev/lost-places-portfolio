const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const preview = new URLSearchParams(location.search).has("preview");
const GAP = 620; // Abstand zweier Bilder im Flur, in px Tiefe
const TOUR_LENGTH = 12;

let audio;
let albumsById;
let site, posts, photosById;
let list = []; // Fotos, durch die die Großansicht blättert
let index = 0;

function make(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

// Die Bearbeitung liegt nur als Filter über dem Bild, das Original bleibt unverändert.
function applyEdit(img, photo) {
  const { brightness = 100, contrast = 100, color = 100 } = photo.edit;
  img.style.setProperty("--edit", `brightness(${brightness}%) contrast(${contrast}%) saturate(${color}%)`);
  return img;
}

function picture(photo, size, props) {
  return applyEdit(make("img", { alt: photo.edit.caption || "", ...props, src: photo[size] }), photo);
}

function setUpHero(photo) {
  for (const id of ["hero-dark", "hero-lit"]) applyEdit($(id), photo).src = photo.src;
  const hero = $("hero");
  const scene = hero.querySelector(".scene");
  const canvas = $("dust");
  const pen = canvas.getContext("2d");
  let lastMove = -Infinity;
  let beam = { x: 0, y: 0 };
  const aim = (x, y) => {
    beam = { x, y };
    hero.style.setProperty("--x", `${x}px`);
    hero.style.setProperty("--y", `${y}px`);
  };
  hero.addEventListener("pointermove", (e) => {
    const r = scene.getBoundingClientRect();
    lastMove = performance.now();
    aim(e.clientX - r.left, e.clientY - r.top);
  });
  if (calm) return;

  const dust = Array.from({ length: 90 }, () => ({
    x: Math.random(), y: Math.random(), r: 0.5 + Math.random() * 1.4, v: 0.3 + Math.random(), p: Math.random() * 6,
  }));
  const drawDust = (t, w, h) => {
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    pen.clearRect(0, 0, w, h);
    const reach = Math.min(350, Math.max(170, Math.max(innerWidth, innerHeight) * 0.25));
    for (const d of dust) {
      const x = ((d.x + t * d.v * 4e-6) % 1) * w + Math.sin(t / 1900 + d.p) * 14;
      const y = ((d.y + t * d.v * 7e-6) % 1) * h;
      const light = 1 - Math.hypot(x - beam.x, y - beam.y) / reach;
      if (light <= 0) continue;
      pen.globalAlpha = light * 0.8;
      pen.fillStyle = "#fff";
      pen.beginPath();
      pen.arc(x, y, d.r, 0, 7);
      pen.fill();
    }
  };
  let visible = false;
  const tick = (t) => {
    if (!visible) return;
    const w = scene.clientWidth;
    const h = scene.clientHeight;
    // Ohne Zeiger wandert der Lichtkegel von selbst.
    if (t - lastMove > 2500) aim(w * (0.5 + 0.26 * Math.sin(t / 2300)), h * (0.38 + 0.17 * Math.cos(t / 3100)));
    drawDust(t, w, h);
    requestAnimationFrame(tick);
  };
  new IntersectionObserver((entries) => {
    const now = entries.at(-1).isIntersecting;
    const start = now && !visible;
    visible = now;
    if (start) requestAnimationFrame(tick);
  }).observe(hero);
}

function setUpTour(photos) {
  const gang = $("gang");
  const world = $("world");
  gang.setAttribute("aria-label", sectionTitle("gang"));
  photos.forEach((photo, i) => {
    const el = make("button", { className: "frame", onclick: () => openBox(photos, i) }, picture(photo, "thumb"));
    el.setAttribute("aria-label", `Foto ${i + 1} öffnen`);
    el.style.setProperty("--side", i % 2 ? 1 : -1);
    el.style.setProperty("--z", `${-i * GAP}px`);
    const strip = make("div", { className: i % 4 === 1 ? "strip broken" : "strip" });
    strip.style.setProperty("--z", `${-(i + 0.5) * GAP}px`);
    world.append(el, strip);
    el.addEventListener("focus", () => {
      if (!el.matches(":focus-visible")) return;
      const progress = Math.max(0, i * GAP + 400) / ((photos.length - 1) * GAP + 500);
      scrollTo({ top: gang.offsetTop + (gang.offsetHeight - innerHeight) * progress });
    });
  });
  const depths = [...world.children].map((el) => [el, parseFloat(el.style.getPropertyValue("--z"))]);
  gang.style.height = `${photos.length * 55 + 100}vh`;

  let queued = false;
  const move = () => {
    queued = false;
    const r = gang.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;
    const progress = Math.min(1, Math.max(0, -r.top / (r.height - innerHeight)));
    const camera = -500 + progress * ((photos.length - 1) * GAP + 500);
    world.style.transform = `translateZ(${camera}px)`;
    for (const [el, z] of depths) {
      const d = z + camera; // 0 = auf Höhe der Bildebene, negativ = weiter hinten
      // Lampen verlöschen früher, sonst ziehen sie quer durch die Kopfzeile.
      const o = d > (el.className === "frame" ? 330 : -250) ? 0 : Math.max(0, Math.min(1, 1 + (d + 500) / 2600));
      el.style.opacity = o;
      el.style.visibility = o ? "visible" : "hidden";
    }
  };
  const queue = () => {
    if (!queued) requestAnimationFrame(move);
    queued = true;
  };
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue);
  move();
}

// Kacheln gehen an wie Lampen, sobald sie ins Bild kommen.
const lamps = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    target.classList.replace("off", "on");
    lamps.unobserve(target);
  }
}, { threshold: 0.15 });

function fillGrid(grid, photos) {
  grid.replaceChildren(...photos.map((photo, i) => {
    const el = make("button", { className: calm ? "tile" : "tile off", onclick: () => openBox(photos, i) },
      picture(photo, "thumb", { loading: "lazy" }));
    el.style.setProperty("--r", photo.w / photo.h);
    el.setAttribute("aria-label", `${photo.edit.caption || photo.album}, Foto ${i + 1} öffnen`);
    if (!calm) lamps.observe(el);
    return el;
  }));
}

function setUpArchive(photos) {
  const grid = $("archiv").querySelector(".grid");
  fillGrid(grid, photos);
  // Leere Kategorien bleiben unsichtbar.
  const groups = site.categories
    .map(({ id, title }) => ({ title, photos: photos.filter((p) => p.category === id) }))
    .filter((g) => g.photos.length);
  if (!groups.length) return;
  $("filter").append(...[{ title: "Alle", photos }, ...groups].map((group, i) => {
    const el = make("button", { textContent: group.title });
    el.setAttribute("aria-pressed", i === 0);
    el.onclick = () => {
      for (const b of $("filter").children) b.setAttribute("aria-pressed", b === el);
      fillGrid(grid, group.photos);
    };
    return el;
  }));
}

function dateLine(post) {
  const date = new Date(`${post.date}T12:00:00`);
  const text = isNaN(date) ? "" : date.toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  return make("time", { dateTime: post.date, textContent: post.published ? text : `${text} (Entwurf)` });
}

function setUpBlog() {
  $("posts").append(...posts.map((post) => {
    const cover = photosById.get(post.cover);
    return make("a", { className: "post-link", href: `#blog/${post.id}` },
      cover ? picture(cover, "thumb", { loading: "lazy" }) : make("span"),
      make("div", {}, dateLine(post), make("h3", { textContent: post.title || "Ohne Titel" })));
  }));
}

// Beitragstext: Leerzeile = Absatz, "## " = Überschrift, **fett**, [foto:ID] = Bild.
function renderText(text) {
  return text.split(/\n\s*\n/).filter((b) => b.trim()).map((raw) => {
    const block = raw.trim();
    const photo = block.match(/^\[foto:([\w-]+)\]$/);
    if (photo) return photosById.has(photo[1]) ? picture(photosById.get(photo[1]), "src") : "";
    if (block.startsWith("## ")) return make("h2", { textContent: block.slice(3) });
    return make("p", {}, ...block.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? make("strong", { textContent: part }) : part)));
  });
}

function player(post) {
  if (!audio[post.id]) return [];
  const el = make("audio", { controls: true, preload: "none", src: audio[post.id] });
  el.setAttribute("aria-label", `${post.title} anhören`);
  return [make("figure", { className: "listen" }, el, make("figcaption", { textContent: "Vorgelesen von einer KI-Stimme" }))];
}

function gallery(post) {
  const album = albumsById.get(post.album);
  if (!album) return [];
  const grid = make("div", { className: "grid" });
  fillGrid(grid, album.photos);
  return [make("section", { className: "post-album" }, make("h2", { textContent: "Fotos" }), grid)];
}

function followHash() {
  const post = posts.find((p) => location.hash === `#blog/${p.id}`);
  if (!post) return $("post").close();
  $("post-body").replaceChildren(dateLine(post), make("h1", { textContent: post.title || "Ohne Titel" }), ...player(post), ...renderText(post.text), ...gallery(post));
  if (!$("post").open) $("post").showModal();
  $("post").scrollTop = 0;
}

function render(step = 0) {
  index = (index + step + list.length) % list.length;
  const photo = list[index];
  const caption = photo.edit.caption || photo.album;
  applyEdit($("box-img"), photo);
  $("box-img").src = photo.src;
  $("box-img").alt = caption;
  $("box-title").textContent = caption;
  $("box-count").textContent = `${index + 1} / ${list.length}`;
  new Image().src = list[(index + 1) % list.length].src;
}

function openBox(photos, i) {
  list = photos;
  index = i;
  render();
  $("box").showModal();
}

function setUpDialogs() {
  $("post").addEventListener("close", () => $("post-body").querySelector("audio")?.pause());
  const box = $("box");
  $("prev").onclick = () => render(-1);
  $("next").onclick = () => render(1);
  $("close").onclick = () => box.close();
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") render(-1);
    if (e.key === "ArrowRight") render(1);
  });
  let startX = null;
  box.addEventListener("touchstart", (e) => {
    startX = e.touches.length === 1 ? e.touches[0].clientX : null;
  }, { passive: true });
  box.addEventListener("touchend", (e) => {
    if (startX === null) return;
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 50) render(dx < 0 ? 1 : -1);
    startX = null;
  });
  $("post-close").onclick = () => $("post").close();
  $("post").addEventListener("close", () => {
    if (location.hash.startsWith("#blog/")) history.replaceState(null, "", "#blog");
  });
  addEventListener("hashchange", followHash);
}

const sectionTitle = (id) => site.sections.find((s) => s.id === id).title;

function setUpSections(content) {
  const visible = site.sections.filter((s) => s.show && content[s.id]);
  for (const { id, title } of visible) {
    const el = $(id);
    el.hidden = false;
    const h2 = el.querySelector("h2");
    if (h2) h2.textContent = title;
    $("note").before(el);
    $("nav").append(make("a", { href: `#${id}`, textContent: title }));
  }
  if (visible.length) $("enter").href = `#${visible[0].id}`;
  else $("enter").hidden = true;
}

async function load() {
  // Der Editor legt seinen ungespeicherten Stand für die Vorschau hier ab.
  if (preview) return JSON.parse(sessionStorage.getItem("preview"));
  const res = await fetch("api/content");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function main() {
  try {
    const data = await load();
    site = data.site;
    audio = data.audio;
    posts = data.posts.filter((p) => p.published || preview).sort((a, b) => b.date.localeCompare(a.date));
    photosById = new Map();
    const albums = data.albums.map((album) => {
      const photos = album.photos.map((p) => {
        const edit = site.edits[p.id] || {};
        return { ...p, album: album.title, edit, category: edit.category || album.category };
      });
      for (const p of photos) photosById.set(p.id, p);
      return { ...album, photos: photos.filter((p) => !p.edit.hidden) };
    }).filter((a) => a.photos.length);
    albumsById = new Map(albums.map((a) => [a.id, a]));
    const places = albums.filter((a) => a.area !== "bike");
    const archive = places.flatMap((a) => a.photos);
    const bike = albums.filter((a) => a.area === "bike").flatMap((a) => a.photos);

    document.title = site.title;
    document.body.classList.add(`look-${site.look}`);
    for (const el of document.querySelectorAll("[data-text]")) el.textContent = site[el.dataset.text];
    $("about").textContent = site.about;
    $("about").hidden = !site.about.trim();

    // Ohne eigenes Album, oder wenn es zu klein ist, zeigt der Rundgang das Archiv.
    const chosen = albumsById.get(site.tourAlbum)?.photos ?? [];
    const tour = (chosen.length > 2 ? chosen : archive).slice(0, TOUR_LENGTH);
    const content = { gang: !calm && tour.length > 2, blog: posts.length, archiv: archive.length, bike: bike.length };
    setUpSections(content);
    setUpDialogs();
    const heroPhoto = photosById.get(site.heroPhoto) || archive[0] || bike[0];
    if (heroPhoto) setUpHero(heroPhoto);
    if (!$("gang").hidden) setUpTour(tour);
    setUpArchive(archive);
    fillGrid($("bike").querySelector(".grid"), bike);
    setUpBlog();
    followHash();

    if (preview) {
      scrollTo({ top: sessionStorage.getItem("previewScroll") || 0, behavior: "instant" });
      addEventListener("pagehide", () => sessionStorage.setItem("previewScroll", scrollY));
    } else if (location.hash.length > 1 && !location.hash.includes("/")) {
      // Der Browser wollte schon springen, bevor die Abschnitte da waren.
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });
    }
  } catch (err) {
    console.error(err);
    $("note").textContent = "Die Seite konnte nicht geladen werden. Bitte versuche es noch einmal.";
    $("note").hidden = false;
  }
}

main();
