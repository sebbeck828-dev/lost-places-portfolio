const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Directories
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const IMAGES_DIR = path.join(__dirname, 'images');

// Ensure directories exist
[DATA_DIR, UPLOADS_DIR, IMAGES_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Multer setup for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOADS_DIR),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `photo-${Date.now()}${ext}`);
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 20 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = /jpeg|jpg|png|gif|webp/;
        const ext = allowed.test(path.extname(file.originalname).toLowerCase());
        const mime = allowed.test(file.mimetype);
        cb(null, ext && mime);
    }
});

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
    secret: process.env.SESSION_SECRET || 'lost-places-urbex-secret-' + Math.random().toString(36),
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Static files
app.use('/uploads', express.static(UPLOADS_DIR));
app.use('/images', express.static(IMAGES_DIR));

// --- Data helpers ---
function readJSON(filename) {
    const filepath = path.join(DATA_DIR, filename);
    if (!fs.existsSync(filepath)) return null;
    return JSON.parse(fs.readFileSync(filepath, 'utf8'));
}

function writeJSON(filename, data) {
    fs.writeFileSync(path.join(DATA_DIR, filename), JSON.stringify(data, null, 2));
}

function initData() {
    if (!readJSON('settings.json')) {
        const hash = bcrypt.hashSync('admin123', 10);
        writeJSON('settings.json', {
            password: hash,
            siteTitle: 'Lost Places Photography',
            heroTitle: 'Vergessene <span>Orte</span><br>Entdecken',
            heroSubtitle: 'Urbex Photography',
            aboutTitle: 'Über mich',
            aboutText: 'Hallo! Ich bin Seb und fotografiere verlassene Orte.',
            contactEmail: 'contact@example.com',
            footerText: '© 2026 Lost Places Photography'
        });
    }
    if (!readJSON('blog.json')) writeJSON('blog.json', []);
    if (!readJSON('galleries.json')) writeJSON('galleries.json', []);
}

initData();

// --- Auth middleware ---
function requireAuth(req, res, next) {
    if (req.session && req.session.authenticated) return next();
    res.status(401).json({ error: 'Nicht autorisiert' });
}

// --- Auth routes ---
app.post('/api/login', (req, res) => {
    const settings = readJSON('settings.json');
    const { password } = req.body;
    if (bcrypt.compareSync(password || '', settings.password)) {
        req.session.authenticated = true;
        res.json({ success: true });
    } else {
        res.status(401).json({ error: 'Falsches Passwort' });
    }
});

app.post('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

app.get('/api/auth-check', (req, res) => {
    res.json({ authenticated: !!(req.session && req.session.authenticated) });
});

// --- Settings routes ---
app.get('/api/settings', requireAuth, (req, res) => {
    const settings = readJSON('settings.json');
    const { password, ...safe } = settings;
    res.json(safe);
});

app.put('/api/settings', requireAuth, (req, res) => {
    const settings = readJSON('settings.json');
    const { siteTitle, heroTitle, heroSubtitle, aboutTitle, aboutText, contactEmail, footerText } = req.body;
    if (siteTitle !== undefined) settings.siteTitle = siteTitle;
    if (heroTitle !== undefined) settings.heroTitle = heroTitle;
    if (heroSubtitle !== undefined) settings.heroSubtitle = heroSubtitle;
    if (aboutTitle !== undefined) settings.aboutTitle = aboutTitle;
    if (aboutText !== undefined) settings.aboutText = aboutText;
    if (contactEmail !== undefined) settings.contactEmail = contactEmail;
    if (footerText !== undefined) settings.footerText = footerText;
    writeJSON('settings.json', settings);
    generateSite();
    res.json({ success: true });
});

app.put('/api/change-password', requireAuth, (req, res) => {
    const settings = readJSON('settings.json');
    const { currentPassword, newPassword } = req.body;
    if (!bcrypt.compareSync(currentPassword || '', settings.password)) {
        return res.status(400).json({ error: 'Aktuelles Passwort ist falsch' });
    }
    if (!newPassword || newPassword.length < 4) {
        return res.status(400).json({ error: 'Neues Passwort muss mindestens 4 Zeichen haben' });
    }
    settings.password = bcrypt.hashSync(newPassword, 10);
    writeJSON('settings.json', settings);
    res.json({ success: true });
});

// --- Blog routes ---
app.get('/api/blog', requireAuth, (req, res) => {
    res.json(readJSON('blog.json'));
});

app.post('/api/blog', requireAuth, upload.single('image'), (req, res) => {
    const posts = readJSON('blog.json');
    const post = {
        id: 'blog-' + Date.now(),
        title: req.body.title || 'Ohne Titel',
        category: req.body.category || 'Urbex',
        excerpt: req.body.excerpt || '',
        content: req.body.content || '',
        image: req.file ? `/uploads/${req.file.filename}` : '',
        date: new Date().toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric' }),
        createdAt: new Date().toISOString()
    };
    posts.unshift(post);
    writeJSON('blog.json', posts);
    generateSite();
    res.json(post);
});

app.put('/api/blog/:id', requireAuth, upload.single('image'), (req, res) => {
    const posts = readJSON('blog.json');
    const idx = posts.findIndex(p => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Post nicht gefunden' });
    if (req.body.title !== undefined) posts[idx].title = req.body.title;
    if (req.body.category !== undefined) posts[idx].category = req.body.category;
    if (req.body.excerpt !== undefined) posts[idx].excerpt = req.body.excerpt;
    if (req.body.content !== undefined) posts[idx].content = req.body.content;
    if (req.file) posts[idx].image = `/uploads/${req.file.filename}`;
    writeJSON('blog.json', posts);
    generateSite();
    res.json(posts[idx]);
});

app.delete('/api/blog/:id', requireAuth, (req, res) => {
    let posts = readJSON('blog.json');
    posts = posts.filter(p => p.id !== req.params.id);
    writeJSON('blog.json', posts);
    generateSite();
    res.json({ success: true });
});

// --- Gallery routes ---
app.get('/api/galleries', requireAuth, (req, res) => {
    res.json(readJSON('galleries.json'));
});

app.post('/api/galleries', requireAuth, upload.single('cover'), (req, res) => {
    const galleries = readJSON('galleries.json');
    const gallery = {
        id: 'gallery-' + Date.now(),
        title: req.body.title || 'Neue Galerie',
        description: req.body.description || '',
        cover: req.file ? `/uploads/${req.file.filename}` : '/images/photo-1.jpg',
        images: [],
        createdAt: new Date().toISOString()
    };
    galleries.unshift(gallery);
    writeJSON('galleries.json', galleries);
    generateSite();
    res.json(gallery);
});

app.put('/api/galleries/:id', requireAuth, upload.single('cover'), (req, res) => {
    const galleries = readJSON('galleries.json');
    const idx = galleries.findIndex(g => g.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Galerie nicht gefunden' });
    if (req.body.title !== undefined) galleries[idx].title = req.body.title;
    if (req.body.description !== undefined) galleries[idx].description = req.body.description;
    if (req.file) galleries[idx].cover = `/uploads/${req.file.filename}`;
    writeJSON('galleries.json', galleries);
    generateSite();
    res.json(galleries[idx]);
});

app.delete('/api/galleries/:id', requireAuth, (req, res) => {
    let galleries = readJSON('galleries.json');
    galleries = galleries.filter(g => g.id !== req.params.id);
    writeJSON('galleries.json', galleries);
    generateSite();
    res.json({ success: true });
});

app.post('/api/galleries/:id/images', requireAuth, upload.array('images', 20), (req, res) => {
    const galleries = readJSON('galleries.json');
    const idx = galleries.findIndex(g => g.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Galerie nicht gefunden' });
    const newImages = (req.files || []).map(f => `/uploads/${f.filename}`);
    galleries[idx].images.push(...newImages);
    writeJSON('galleries.json', galleries);
    generateSite();
    res.json(galleries[idx]);
});

app.delete('/api/galleries/:id/images/:imageIdx', requireAuth, (req, res) => {
    const galleries = readJSON('galleries.json');
    const idx = galleries.findIndex(g => g.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Galerie nicht gefunden' });
    const imgIdx = parseInt(req.params.imageIdx);
    if (imgIdx >= 0 && imgIdx < galleries[idx].images.length) {
        galleries[idx].images.splice(imgIdx, 1);
        writeJSON('galleries.json', galleries);
        generateSite();
    }
    res.json(galleries[idx]);
});

// --- Upload route for blog content images ---
app.post('/api/upload', requireAuth, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Keine Datei' });
    res.json({ url: `/uploads/${req.file.filename}` });
});

// --- Static site generator ---
function generateSite() {
    const settings = readJSON('settings.json');
    const posts = readJSON('blog.json') || [];
    const galleries = readJSON('galleries.json') || [];

    const blogCardsHTML = posts.map(post => `
    <article class="blog-card">
        ${post.image ? `<img src="${post.image}" alt="${escHTML(post.title)}" class="blog-image">` : ''}
        <div class="blog-content">
            <span class="blog-category">${escHTML(post.category)}</span>
            <span class="blog-date">${escHTML(post.date)}</span>
            <h3>${escHTML(post.title)}</h3>
            <p class="blog-excerpt">${escHTML(post.excerpt)}</p>
            <button class="blog-read-more" onclick="openBlogModal('${post.id}')">Weiterlesen</button>
        </div>
    </article>`).join('\n');

    const blogModalsHTML = posts.map(post => `
    <div class="blog-modal" id="blog-modal-${post.id}">
        <button class="modal-close" onclick="closeBlogModal('${post.id}')"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg></button>
        <div class="blog-modal-content">
            <div class="blog-modal-header">
                <span class="blog-modal-category">${escHTML(post.category)}</span>
                <span class="blog-modal-date">${escHTML(post.date)}</span>
            </div>
            <h2>${escHTML(post.title)}</h2>
            ${post.image ? `<img src="${post.image}" alt="${escHTML(post.title)}" class="blog-modal-image">` : ''}
            <div class="blog-modal-body">${post.content}</div>
            <button class="blog-modal-close-btn" onclick="closeBlogModal('${post.id}')">Schließen</button>
        </div>
    </div>`).join('\n');

    const galleryCardsHTML = galleries.map(g => `
            <div class="gallery-card" onclick="openGallery('${g.id}')">
                <img src="${g.cover}" alt="${escHTML(g.title)}">
                <div class="overlay"><div class="overlay-content"><h3>${escHTML(g.title)}</h3><p>${g.images.length} Fotos</p></div></div>
            </div>`).join('\n');

    const galleryModalsHTML = galleries.map(g => `
    <div class="gallery-modal" id="modal-${g.id}">
        <button class="modal-close" onclick="closeGalleryModal('${g.id}')"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg></button>
        <h2>${escHTML(g.title)}</h2>
        <div class="gallery-thumbs">${g.images.map((img, i) => `<div class="gallery-thumb${i === 0 ? ' active' : ''}" onclick="showImage('${g.id}',${i})"><img src="${img}" alt=""></div>`).join('')}</div>
        <div class="gallery-viewer" id="viewer-${g.id}"><img src="${g.images[0] || g.cover}" alt=""></div>
        <button class="lightbox-nav lightbox-prev" onclick="prevGalleryImage('${g.id}')"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path></svg></button>
        <button class="lightbox-nav lightbox-next" onclick="nextGalleryImage('${g.id}')"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg></button>
    </div>`).join('\n');

    const galleryDataJS = galleries.map(g =>
        `'${g.id}': { images: [${g.images.map(i => `'${i}'`).join(',')}], idx: 0 }`
    ).join(',\n            ');

    const html = `<!DOCTYPE html>
<html lang="de">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escHTML(settings.siteTitle)}</title>
    <link href="https://fonts.googleapis.com/css2?family=Anton&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        :root {
            --bg-primary: #0a0a0a;
            --bg-secondary: #111111;
            --bg-card: #1a1a1a;
            --text-primary: #f5f5f5;
            --text-secondary: #999999;
            --accent: #c9a962;
            --accent-dim: #8a7340;
        }

        body {
            font-family: 'DM Sans', -apple-system, sans-serif;
            background: var(--bg-primary);
            color: var(--text-primary);
            line-height: 1.7;
            min-height: 100vh;
        }

        header {
            position: fixed; top: 0; left: 0; right: 0; z-index: 100;
            background: rgba(10,10,10,0.9); backdrop-filter: blur(20px);
            border-bottom: 1px solid rgba(255,255,255,0.05);
        }

        nav { max-width: 1400px; margin: 0 auto; padding: 1.2rem 2rem; display: flex; justify-content: space-between; align-items: center; }

        .logo { display: flex; align-items: center; }
        .logo img { height: 45px; width: auto; }

        .nav-links { display: flex; gap: 2.5rem; list-style: none; }
        .nav-links a { color: var(--text-secondary); text-decoration: none; font-size: 0.9rem; font-weight: 400; transition: all 0.3s ease; }
        .nav-links a:hover { color: var(--accent); }

        .hero {
            min-height: 100vh; display: flex; align-items: center; justify-content: center; text-align: center;
            padding: 8rem 2rem 4rem;
            background: linear-gradient(180deg, var(--bg-primary) 0%, var(--bg-secondary) 100%);
        }
        .hero-content { max-width: 900px; display: flex; flex-direction: column; align-items: center; }
        .hero-logo { max-width: 90vw; width: 600px; height: auto; margin-bottom: 2rem; }
        .hero h1 { font-family: 'Anton', sans-serif; font-size: clamp(3rem, 10vw, 5.5rem); font-weight: 400; letter-spacing: 0.01em; margin-bottom: 1.5rem; line-height: 1.1; }
        .hero h1 span { color: var(--accent); }
        .hero p { font-size: 1rem; color: var(--text-secondary); max-width: 500px; margin: 0 auto; letter-spacing: 0.1em; text-transform: uppercase; }

        .gallery-section { padding: 6rem 2rem; background: var(--bg-secondary); }
        .section-header { text-align: center; margin-bottom: 4rem; }
        .section-header h2 { font-family: 'Anton', sans-serif; font-size: 2.5rem; font-weight: 400; margin-bottom: 0.5rem; }
        .section-header p { color: var(--text-secondary); font-size: 0.9rem; letter-spacing: 0.05em; }

        .gallery { max-width: 1400px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(350px, 1fr)); gap: 1.5rem; padding: 0 1rem; }

        .gallery-card { position: relative; aspect-ratio: 4/3; overflow: hidden; cursor: pointer; background: var(--bg-card); border-radius: 8px; transition: all 0.4s ease; }
        .gallery-card:hover { transform: translateY(-5px); box-shadow: 0 20px 40px rgba(0,0,0,0.3); }
        .gallery-card img { width: 100%; height: 100%; object-fit: cover; transition: all 0.6s ease; }
        .gallery-card:hover img { transform: scale(1.05); }
        .gallery-card .overlay { position: absolute; inset: 0; background: linear-gradient(to top, rgba(0,0,0,0.8) 0%, transparent 60%); opacity: 0; transition: opacity 0.4s; display: flex; align-items: flex-end; padding: 1.5rem; }
        .gallery-card:hover .overlay { opacity: 1; }
        .overlay-content h3 { font-family: 'Anton', sans-serif; font-size: 1.3rem; margin-bottom: 0.3rem; }
        .overlay-content p { font-size: 0.8rem; color: rgba(255,255,255,0.7); }

        .blog-section { padding: 6rem 2rem; background: var(--bg-secondary); }
        .blog-grid { max-width: 1200px; margin: 0 auto; display: grid; gap: 2rem; }
        .blog-card { background: var(--bg-card); border-radius: 12px; overflow: hidden; display: grid; grid-template-columns: 1fr; border: 1px solid rgba(255,255,255,0.05); }
        .blog-card .blog-image { width: 100%; height: 250px; object-fit: cover; }
        .blog-card .blog-content { padding: 1.5rem; }
        .blog-card .blog-category { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--accent); }
        .blog-card .blog-date { font-size: 0.8rem; color: var(--text-secondary); margin-left: 1rem; }
        .blog-card h3 { font-family: 'Anton', sans-serif; font-size: 1.4rem; margin: 0.5rem 0; color: var(--text-primary); }
        .blog-card .blog-excerpt { color: var(--text-secondary); font-size: 0.9rem; line-height: 1.6; margin: 1rem 0; }
        .blog-card .blog-read-more { background: var(--accent); color: var(--bg-primary); border: none; padding: 0.6rem 1.2rem; border-radius: 4px; font-size: 0.85rem; font-weight: 600; cursor: pointer; transition: background 0.3s; }
        .blog-card .blog-read-more:hover { background: var(--accent-dim); }

        .blog-modal { position: fixed; inset: 0; z-index: 1000; background: rgba(10,10,10,0.95); display: none; flex-direction: column; padding: 2rem; overflow-y: auto; }
        .blog-modal.active { display: flex; }
        .blog-modal-content { max-width: 800px; margin: 2rem auto; padding: 3rem 2rem; background: var(--bg-card); border-radius: 12px; border: 1px solid rgba(255,255,255,0.05); }
        .blog-modal-header { color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 1.5rem; }
        .blog-modal-header span { margin-right: 1.5rem; }
        .blog-modal-image { max-width: 100%; border-radius: 8px; margin: 1.5rem 0; }
        .blog-modal-body { color: var(--text-primary); line-height: 1.8; }
        .blog-modal-body img { max-width: 100%; border-radius: 8px; margin: 1.5rem 0; }
        .blog-modal-body p { margin-bottom: 1rem; }
        .blog-modal-close-btn { background: var(--accent); color: var(--bg-primary); border: none; padding: 0.7rem 1.5rem; border-radius: 4px; font-size: 0.9rem; font-weight: 600; cursor: pointer; margin-top: 1.5rem; }
        .blog-modal-close-btn:hover { background: var(--accent-dim); }

        .gallery-modal { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,0.95); display: none; flex-direction: column; padding: 2rem; }
        .gallery-modal.active { display: flex; }
        .gallery-modal h2 { font-family: 'Anton', sans-serif; text-align: center; margin-bottom: 1rem; font-weight: 400; }
        .gallery-thumbs { display: flex; gap: 0.5rem; overflow-x: auto; padding: 1rem 0; justify-content: center; flex-wrap: wrap; }
        .gallery-thumb { flex-shrink: 0; width: 80px; height: 60px; cursor: pointer; overflow: hidden; border-radius: 4px; opacity: 0.5; transition: opacity 0.3s; border: 2px solid transparent; }
        .gallery-thumb:hover, .gallery-thumb.active { opacity: 1; border-color: var(--accent); }
        .gallery-thumb img { width: 100%; height: 100%; object-fit: cover; }
        .gallery-viewer { flex: 1; display: flex; align-items: center; justify-content: center; }
        .gallery-viewer img { max-width: 100%; max-height: 70vh; border-radius: 4px; }

        .modal-close { position: absolute; top: 1rem; right: 1rem; width: 48px; height: 48px; background: rgba(255,255,255,0.1); border: none; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.3s; z-index: 10; }
        .modal-close:hover { background: rgba(255,255,255,0.2); }
        .modal-close svg { width: 20px; height: 20px; stroke: white; }

        .lightbox-nav { position: fixed; background: rgba(255,255,255,0.1); border: none; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.3s ease; width: 50px; height: 50px; }
        .lightbox-nav:hover { background: rgba(255,255,255,0.2); }
        .lightbox-prev { left: 2rem; top: 50%; transform: translateY(-50%); }
        .lightbox-next { right: 2rem; top: 50%; transform: translateY(-50%); }
        .lightbox-nav svg { width: 20px; height: 20px; stroke: white; }

        .text-section, .contact-section { padding: 5rem 2rem; background: var(--bg-primary); }
        .container { max-width: 700px; margin: 0 auto; }
        .text-section h2, .contact-section h2 { font-family: 'Anton', sans-serif; font-size: 2.2rem; font-weight: 400; margin-bottom: 1.5rem; text-align: center; }
        .text-section .content, .contact-section p { color: var(--text-secondary); font-size: 1rem; line-height: 1.8; text-align: center; }
        .contact-section { text-align: center; }
        .contact-link { display: inline-block; margin-top: 1.5rem; padding: 0.9rem 2rem; background: transparent; color: var(--accent); text-decoration: none; font-size: 0.9rem; border: 1px solid var(--accent-dim); border-radius: 4px; transition: all 0.3s ease; }
        .contact-link:hover { background: var(--accent); color: var(--bg-primary); border-color: var(--accent); }

        footer { background: var(--bg-primary); padding: 3rem 2rem; text-align: center; border-top: 1px solid rgba(255,255,255,0.05); }
        footer p { color: var(--text-secondary); font-size: 0.85rem; }

        .menu-toggle { display: none; background: none; border: none; cursor: pointer; padding: 0.5rem; }
        .menu-toggle span { display: block; width: 24px; height: 2px; background: var(--text-primary); margin: 5px 0; transition: 0.3s; }

        @media (max-width: 768px) {
            .menu-toggle { display: block; }
            .nav-links { display: none; position: absolute; top: 100%; left: 0; right: 0; background: rgba(10,10,10,0.98); flex-direction: column; padding: 1.5rem 2rem; gap: 1rem; border-bottom: 1px solid rgba(255,255,255,0.05); }
            .nav-links.active { display: flex; }
            .gallery { grid-template-columns: 1fr; gap: 1rem; }
            .hero { padding: 6rem 1.5rem 3rem; }
            .hero-logo { width: 100%; max-width: 350px; }
            .logo img { height: 60px; }
            nav { padding: 1rem; }
        }
    </style>
</head>
<body>
    <header><nav>
        <div class="logo"><img src="images/header-logo.png" alt="${escHTML(settings.siteTitle)}"></div>
        <button class="menu-toggle" onclick="document.querySelector('.nav-links').classList.toggle('active')"><span></span><span></span><span></span></button>
        <ul class="nav-links">
            <li><a href="#home">Home</a></li>
            <li><a href="#about">Über mich</a></li>
            <li><a href="#contact">Kontakt</a></li>
            <li><a href="#blog">Blog</a></li>
        </ul>
    </nav></header>

    <section id="home" class="hero"><div class="hero-content"><h1>${settings.heroTitle}</h1><p>${escHTML(settings.heroSubtitle)}</p></div></section>

    ${posts.length > 0 ? `<section id="blog" class="blog-section">
        <div class="section-header"><h2>Blog</h2><p>Geschichten & Updates</p></div>
        <div class="blog-grid">${blogCardsHTML}</div>
    </section>
    ${blogModalsHTML}
    <script>
        function openBlogModal(id) { document.getElementById('blog-modal-' + id).classList.add('active'); document.body.style.overflow = 'hidden'; }
        function closeBlogModal(id) { document.getElementById('blog-modal-' + id).classList.remove('active'); document.body.style.overflow = ''; }
    </script>` : ''}

    ${galleries.length > 0 ? `<section id="gallery" class="gallery-section">
        <div class="section-header"><h2>Galerien</h2><p>Wähle eine Galerie zum Anschauen</p></div>
        <div class="gallery">${galleryCardsHTML}</div>
    </section>
    ${galleryModalsHTML}
    <script>
        const galleryData = { ${galleryDataJS} };
        function openGallery(id) { document.getElementById('modal-' + id).classList.add('active'); document.body.style.overflow = 'hidden'; }
        function closeGalleryModal(id) { document.getElementById('modal-' + id).classList.remove('active'); document.body.style.overflow = ''; }
        function showImage(id, idx) {
            galleryData[id].idx = idx;
            document.getElementById('viewer-' + id).querySelector('img').src = galleryData[id].images[idx];
            document.querySelectorAll('#modal-' + id + ' .gallery-thumb').forEach((t, i) => t.classList.toggle('active', i === idx));
        }
        function nextGalleryImage(id) { const g = galleryData[id]; if (g.images.length === 0) return; g.idx = (g.idx + 1) % g.images.length; showImage(id, g.idx); }
        function prevGalleryImage(id) { const g = galleryData[id]; if (g.images.length === 0) return; g.idx = (g.idx - 1 + g.images.length) % g.images.length; showImage(id, g.idx); }
    </script>` : ''}

    <section id="about" class="text-section"><div class="container"><h2>${escHTML(settings.aboutTitle)}</h2><div class="content"><p>${escHTML(settings.aboutText)}</p></div></div></section>
    <section id="contact" class="contact-section"><div class="container"><h2>Kontakt</h2><p>Du kannst mich erreichen unter:</p><a href="mailto:${escHTML(settings.contactEmail)}" class="contact-link">${escHTML(settings.contactEmail)}</a></div></section>
    <footer><p>${settings.footerText}</p></footer>
</body>
</html>`;

    fs.writeFileSync(path.join(__dirname, 'index.html'), html);
}

function escHTML(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// --- Admin page ---
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
});

// Serve static files (index.html, etc.)
app.use(express.static(__dirname));

app.listen(PORT, () => {
    console.log(`\n  Lost Places CMS läuft auf http://localhost:${PORT}`);
    console.log(`  Admin-Bereich: http://localhost:${PORT}/admin`);
    console.log(`  Standard-Passwort: admin123\n`);
});
