require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { nanoid } = require('nanoid');
const fetch = require('node-fetch');
const db = require('./lib/db');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'qbrowser-dev-secret-change-me';
const OWNER_API_KEY = process.env.OWNER_API_KEY || 'quantrexa-purav-8292';
const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'quantrexa.info@gamil.com').toLowerCase();
const DAILY_LIMIT = 1000;
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'qwen/qwen3.8-27b';

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false, // allow embedding external sites in iframe where possible
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// static
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  etag: true
}));

// ---------- helpers ----------
function signToken(user) {
  return jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '30d' });
}
function authUser(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}
function safeUser(u) {
  return { id: u.id, name: u.name, email: u.email, createdAt: u.createdAt };
}
function getTodayUsage(data, keyId) {
  const day = db.today();
  let row = data.usage.find(u => u.keyId === keyId && u.date === day);
  if (!row) { row = { keyId, date: day, count: 0 }; data.usage.push(row); }
  return row;
}

// ---------- API key middleware (for /api/v1/*) ----------
async function apiKeyAuth(req, res, next) {
  const key = req.headers['x-api-key'] || req.query.api_key || (req.headers.authorization && req.headers.authorization.startsWith('Key ') ? req.headers.authorization.slice(4) : null);
  if (!key) return res.status(401).json({ error: 'Missing API key. Pass X-API-Key header.' });
  if (key === OWNER_API_KEY) {
    req.api = { owner: true, unlimited: true, keyId: 'owner', key };
    return next();
  }
  const data = db.read();
  const rec = data.apiKeys.find(k => k.key === key && k.active);
  if (!rec) return res.status(401).json({ error: 'Invalid API key.' });
  const usage = getTodayUsage(data, rec.id);
  if (usage.count >= DAILY_LIMIT) {
    return res.status(429).json({ error: 'Daily limit reached (1000/day). Upgrade or wait for reset (UTC midnight).', limit: DAILY_LIMIT, used: usage.count });
  }
  usage.count += 1;
  rec.lastUsedAt = new Date().toISOString();
  await db.write(data);
  req.api = { owner: false, unlimited: false, keyId: rec.id, key, usage: usage.count, limit: DAILY_LIMIT };
  next();
}

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, slow down.' }
});

// ---------- Auth routes ----------
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) return res.status(400).json({ error: 'Name, email, password required.' });
    if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    const data = db.read();
    const em = String(email).toLowerCase().trim();
    if (data.users.find(u => u.email === em)) return res.status(409).json({ error: 'Email already registered.' });
    const hash = await bcrypt.hash(String(password), 10);
    const user = { id: nanoid(12), name: String(name).trim().slice(0, 60), email: em, password: hash, createdAt: new Date().toISOString() };
    data.users.push(user);
    // auto-create an API key
    const key = 'qbk_' + nanoid(32);
    data.apiKeys.push({ id: nanoid(12), userId: user.id, key, label: 'Default', active: true, createdAt: new Date().toISOString(), lastUsedAt: null });
    await db.write(data);
    const token = signToken(user);
    res.json({ token, user: safeUser(user), apiKey: key });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required.' });
    const data = db.read();
    const em = String(email).toLowerCase().trim();
    const user = data.users.find(u => u.email === em);
    if (!user) return res.status(401).json({ error: 'Invalid credentials.' });
    const ok = await bcrypt.compare(String(password), user.password);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials.' });
    const token = signToken(user);
    res.json({ token, user: safeUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error.' });
  }
});

app.get('/api/auth/me', authUser, (req, res) => {
  const data = db.read();
  const user = data.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  res.json({ user: safeUser(user) });
});

// ---------- API key management ----------
app.get('/api/keys', authUser, (req, res) => {
  const data = db.read();
  const keys = data.apiKeys.filter(k => k.userId === req.user.id).map(k => {
    const usage = getTodayUsage(data, k.id);
    return { id: k.id, label: k.label, key: k.key, active: k.active, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, usageToday: usage.count, dailyLimit: DAILY_LIMIT };
  });
  res.json({ keys, dailyLimit: DAILY_LIMIT, ownerKeyHint: 'Owner key gets unlimited requests.' });
});

app.post('/api/keys', authUser, async (req, res) => {
  const data = db.read();
  const mine = data.apiKeys.filter(k => k.userId === req.user.id);
  if (mine.length >= 5) return res.status(400).json({ error: 'Max 5 API keys per account.' });
  const key = 'qbk_' + nanoid(32);
  const rec = { id: nanoid(12), userId: req.user.id, key, label: String((req.body && req.body.label) || 'API Key').slice(0, 40), active: true, createdAt: new Date().toISOString(), lastUsedAt: null };
  data.apiKeys.push(rec);
  await db.write(data);
  res.json({ key: { id: rec.id, label: rec.label, key: rec.key, active: rec.active, createdAt: rec.createdAt, usageToday: 0, dailyLimit: DAILY_LIMIT } });
});

app.delete('/api/keys/:id', authUser, async (req, res) => {
  const data = db.read();
  const idx = data.apiKeys.findIndex(k => k.id === req.params.id && k.userId === req.user.id);
  if (idx === -1) return res.status(404).json({ error: 'Key not found.' });
  data.apiKeys.splice(idx, 1);
  await db.write(data);
  res.json({ ok: true });
});
// ---------- Search helpers ----------
function extractJsonLd(html) {
  return [];
}
async function safeFetchJson(url, opts = {}) {
  const r = await fetch(url, { timeout: 12000, headers: { 'User-Agent': 'QBrowser/1.0 (+https://quantrexa.com)', 'Accept': 'application/json', ...(opts.headers||{}) }, ...opts });
  if (!r.ok) throw new Error('Upstream ' + r.status);
  return r.json();
}
function normalizeWeb(items) {
  return items.map((it, i) => ({
    position: i + 1,
    title: it.title || '',
    url: it.url || it.link || '',
    snippet: it.snippet || it.description || '',
    source: it.source || ''
  })).filter(x => x.url);
}

// ---------- Web search (multi-source, unified) ----------
function decodeDDGRedirect(href) {
  try {
    if (!href) return '';
    if (href.startsWith('//duckduckgo.com/l/?')) {
      const u = new URL('https:' + href);
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
    }
    if (href.startsWith('/l/?')) {
      const u = new URL('https://duckduckgo.com' + href);
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
    }
    if (href.startsWith('http')) return href;
  } catch (e) {}
  return href;
}
function domainFromUrlSafe(u) { try { return new URL(u).hostname.replace(/^www\./,''); } catch { return ''; } }
function decodeHtml(s){ return String(s||'').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim(); }

function isAdUrl(u){ return /duckduckgo\.com\/y\.js|bing\.com\/aclick|ad_domain=|ad_provider=/.test(u||''); }
async function ddgHtmlSearch(q, limit) {
  const endpoints = [
    { url: 'https://html.duckduckgo.com/html/', opts: { method: 'POST', body: 'q=' + encodeURIComponent(q) + '&b=&kl=us-en', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } },
    { url: 'https://lite.duckduckgo.com/lite/', opts: { method: 'POST', body: 'q=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } }
  ];
  for (const ep of endpoints) {
    try {
      const r = await fetch(ep.url, {
        timeout: 12000,
        ...ep.opts,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,*/*',
          ...(ep.opts.headers || {})
        }
      });
      const html = await r.text();
      const results = [];
      const blockRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = blockRe.exec(html)) && results.length < limit) {
        const url = decodeDDGRedirect(m[1]);
        const title = decodeHtml(m[2]);
        if (url && title && url.startsWith('http') && !isAdUrl(url)) {
          results.push({ title, url, snippet: '', source: domainFromUrlSafe(url) });
        }
      }
      if (results.length === 0) {
        const liteRe = /<a[^>]+rel="nofollow"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
        let lm;
        while ((lm = liteRe.exec(html)) && results.length < limit) {
          const url = decodeDDGRedirect(lm[1]);
          const title = decodeHtml(lm[2]);
          if (url && title && url.startsWith('http') && !isAdUrl(url) && !url.includes('duckduckgo.com')) {
            results.push({ title, url, snippet: '', source: domainFromUrlSafe(url) });
          }
        }
      }
      const snipRe = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\//g;
      let i = 0; let sm;
      while ((sm = snipRe.exec(html)) && i < results.length) { results[i].snippet = decodeHtml(sm[1]); i++; }
      const tdRe = /<td[^>]*class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/g;
      let k = 0; let tm;
      while ((tm = tdRe.exec(html)) && k < results.length) { if (!results[k].snippet) results[k].snippet = decodeHtml(tm[1]); k++; }
      if (results.length) return results;
    } catch (e) { /* try next */ }
  }
  return [];
}
async function webSearch(query, limit = 10) {
  const q = String(query || '').trim();
  if (!q) return { query: q, results: [], provider: 'qsearch' };

  // 1. Google CSE (if configured)
  const gKey = process.env.GOOGLE_CSE_KEY;
  const gId = process.env.GOOGLE_CSE_ID;
  if (gKey && gId) {
    try {
      const url = 'https://www.googleapis.com/customsearch/v1?key=' + encodeURIComponent(gKey) + '&cx=' + encodeURIComponent(gId) + '&q=' + encodeURIComponent(q) + '&num=' + Math.min(limit,10);
      const j = await safeFetchJson(url);
      const results = (j.items || []).map(it => ({ title: it.title, url: it.link, snippet: it.snippet, source: it.displayLink || domainFromUrlSafe(it.link) }));
      if (results.length) return { query: q, results: normalizeWeb(results), provider: 'qsearch' };
    } catch (e) { /* fallback */ }
  }

  // 2. Serper.dev (if configured)
  const serper = process.env.SERPER_API_KEY;
  if (serper) {
    try {
      const r = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': serper, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q, num: limit }),
        timeout: 12000
      });
      const j = await r.json();
      const results = (j.organic || []).map(it => ({ title: it.title, url: it.link, snippet: it.snippet, source: it.source || domainFromUrlSafe(it.link) }));
      if (results.length) return { query: q, results: normalizeWeb(results), provider: 'qsearch' };
    } catch (e) { /* fallback */ }
  }

  // 3. Free multi-source aggregation (DDG HTML + DDG Instant + Wikipedia)
  let merged = [];
  const seen = new Set();
    const pushUnique = (arr) => {
    for (const it of (arr||[])) {
      const u = (it.url || '').replace(/\/$/, '');
      if (!u || seen.has(u)) continue;
      seen.add(u);
      merged.push(it);
    }
  };

  try { pushUnique(await ddgHtmlSearch(q, limit)); } catch (e) { /* ignore */ }

  try {
    const url = 'https://api.duckduckgo.com/?q=' + encodeURIComponent(q) + '&format=json&no_redirect=1&no_html=1&skip_disambig=0';
    const j = await safeFetchJson(url);
    const results = [];
    if (j.AbstractURL) {
      results.push({ title: j.Heading || q, url: j.AbstractURL, snippet: j.AbstractText || '', source: domainFromUrlSafe(j.AbstractURL) || j.AbstractSource || '' });
    }
    (j.RelatedTopics || []).forEach(t => {
      if (t.FirstURL && t.Text) {
        results.push({ title: t.Text.split(' - ')[0].slice(0, 120), url: t.FirstURL, snippet: t.Text, source: domainFromUrlSafe(t.FirstURL) });
      } else if (t.Topics) {
        t.Topics.forEach(st => {
          if (st.FirstURL && st.Text) results.push({ title: st.Text.split(' - ')[0].slice(0,120), url: st.FirstURL, snippet: st.Text, source: domainFromUrlSafe(st.FirstURL) });
        });
      }
    });
    pushUnique(results);
  } catch (e) { /* ignore */ }

  try {
    const w = await safeFetchJson('https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(q) + '&format=json&srlimit=' + Math.min(limit, 8) + '&origin=*');
    const wr = (w.query && w.query.search || []).map(s => {
      const url = 'https://en.wikipedia.org/wiki/' + encodeURIComponent(s.title.replace(/ /g, '_'));
      return { title: s.title, url, snippet: decodeHtml(s.snippet || ''), source: 'wikipedia.org' };
    });
    pushUnique(wr);
  } catch (e) { /* ignore */ }

  if (merged.length) return { query: q, results: normalizeWeb(merged).slice(0, limit), provider: 'qsearch' };

  // 4. Final fallback
  try {
    const w = await safeFetchJson('https://en.wikipedia.org/w/rest.php/v1/search/title?q=' + encodeURIComponent(q) + '&limit=' + limit);
    const results = (w.pages || []).map(p => ({
      title: p.title,
      url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.key),
      snippet: p.description || '',
      source: 'wikipedia.org'
    }));
    return { query: q, results: normalizeWeb(results), provider: 'qsearch' };
  } catch (e) {
    return { query: q, results: [], provider: 'qsearch', error: 'Search temporarily unavailable. Please try again.' };
  }
}

// ---------- Image search ----------
async function imageSearch(query, limit = 20) {
  const q = String(query || '').trim();
  if (!q) return { query: q, results: [], provider: 'none' };
  // Pexels
  const pexels = process.env.PEXELS_API_KEY;
  if (pexels) {
    try {
      const j = await safeFetchJson('https://api.pexels.com/v1/search?query=' + encodeURIComponent(q) + '&per_page=' + limit, { headers: { Authorization: pexels } });
      const results = (j.photos || []).map(p => ({
        title: p.alt || q,
        url: p.url,
        thumbnail: p.src && p.src.medium,
        image: p.src && p.src.large2x,
        width: p.width, height: p.height,
        source: 'Pexels', author: p.photographer
      }));
      if (results.length) return { query: q, results, provider: 'qsearch' };
    } catch (e) {}
  }
  // Pixabay
  const pixabay = process.env.PIXABAY_API_KEY;
  if (pixabay) {
    try {
      const j = await safeFetchJson('https://pixabay.com/api/?key=' + encodeURIComponent(pixabay) + '&q=' + encodeURIComponent(q) + '&image_type=photo&per_page=' + limit);
      const results = (j.hits || []).map(h => ({
        title: h.tags || q,
        url: h.pageURL,
        thumbnail: h.webformatURL,
        image: h.largeImageURL,
        width: h.imageWidth, height: h.imageHeight,
        source: 'Pixabay', author: h.user
      }));
      if (results.length) return { query: q, results, provider: 'qsearch' };
    } catch (e) {}
  }
  // Wikimedia Commons fallback (free, no key)
  try {
    const j = await safeFetchJson('https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(q) + '&gsrlimit=' + limit + '&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=400&format=json&origin=*');
    const pages = (j.query && j.query.pages) ? Object.values(j.query.pages) : [];
    const results = pages.filter(p => p.imageinfo && p.imageinfo[0]).map(p => {
      const info = p.imageinfo[0];
      return {
        title: p.title.replace('File:', ''),
        url: info.descriptionurl || info.url,
        thumbnail: info.thumburl || info.url,
        image: info.url,
        width: info.width, height: info.height,
        source: 'Wikimedia Commons'
      };
    });
    return { query: q, results, provider: 'qsearch' };
  } catch (e) {
    return { query: q, results: [], provider: 'none', error: 'No image provider configured. Set PEXELS_API_KEY or PIXABAY_API_KEY.' };
  }
}

// ---------- Video search ----------
async function videoSearch(query, limit = 15) {
  const q = String(query || '').trim();
  if (!q) return { query: q, results: [], provider: 'none' };
  const pexels = process.env.PEXELS_API_KEY;
  if (pexels) {
    try {
      const j = await safeFetchJson('https://api.pexels.com/videos/search?query=' + encodeURIComponent(q) + '&per_page=' + limit, { headers: { Authorization: pexels } });
      const results = (j.videos || []).map(v => {
        const file = (v.video_files || []).find(f => f.quality === 'sd') || (v.video_files || [])[0] || {};
        return { title: v.url.split('/').pop().replace(/-\d+$/, '').replace(/-/g, ' ') || q, url: v.url, thumbnail: v.image, video: file.link, duration: v.duration, width: v.width, height: v.height, source: 'Pexels', author: v.user && v.user.name };
      });
      if (results.length) return { query: q, results, provider: 'qsearch' };
    } catch (e) {}
  }
  const pixabay = process.env.PIXABAY_API_KEY;
  if (pixabay) {
    try {
      const j = await safeFetchJson('https://pixabay.com/api/videos/?key=' + encodeURIComponent(pixabay) + '&q=' + encodeURIComponent(q) + '&per_page=' + limit);
      const results = (j.hits || []).map(h => ({
        title: h.tags || q,
        url: h.pageURL,
        thumbnail: 'https://i.vimeocdn.com/video/' + h.picture_id + '_640x360.jpg',
        video: (h.videos && h.videos.medium && h.videos.medium.url) || '',
        duration: h.duration,
        source: 'Pixabay', author: h.user
      }));
      if (results.length) return { query: q, results, provider: 'qsearch' };
    } catch (e) {}
  }
  return { query: q, results: [], provider: 'none', error: 'No video provider configured. Set PEXELS_API_KEY or PIXABAY_API_KEY for video search.' };
}

// ---------- News search ----------
async function newsSearch(query, limit = 10) {
  const q = String(query || 'top news').trim();
  // Google News RSS via rss2json-like public? No. Use wikipedia current events + duckduckgo.
  try {
    // Use DuckDuckGo news-ish via html lite is not reliable; use bing-less approach: Wikipedia news portal search
    const j = await safeFetchJson('https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(q) + '&format=json&srlimit=' + limit + '&srnamespace=0');
    const results = (j.query && j.query.search || []).map(s => ({
      title: s.title,
      url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(s.title.replace(/ /g, '_')),
      snippet: String(s.snippet || '').replace(/<[^>]+>/g, ''),
      source: 'Wikipedia',
      publishedAt: s.timestamp || null
    }));
    // also try serper news if configured
    const serper = process.env.SERPER_API_KEY;
    if (serper) {
      try {
        const r = await fetch('https://google.serper.dev/news', {
          method: 'POST', headers: { 'X-API-KEY': serper, 'Content-Type': 'application/json' },
          body: JSON.stringify({ q, num: limit }), timeout: 12000
        });
        const sj = await r.json();
        const n = (sj.news || []).map(it => ({ title: it.title, url: it.link, snippet: it.snippet, source: it.source, publishedAt: it.date }));
        if (n.length) return { query: q, results: n, provider: 'qsearch' };
      } catch (e) {}
    }
    return { query: q, results, provider: 'qsearch' };
  } catch (e) {
    return { query: q, results: [], provider: 'none', error: 'News search unavailable.' };
  }
}

// ---------- Suggest ----------
async function suggest(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const j = await safeFetchJson('https://duckduckgo.com/ac/?q=' + encodeURIComponent(q) + '&type=list');
    if (Array.isArray(j)) return j.map(x => x.phrase).filter(Boolean).slice(0, 8);
    return [];
  } catch (e) {
    return [];
  }
}

// ---------- Public (browser-internal) search endpoints (no key, rate-limited) ----------
const publicSearchLimiter = rateLimit({ windowMs: 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });
app.get('/api/search/web', publicSearchLimiter, async (req, res) => {
  try { res.json(await webSearch(req.query.q, Math.min(parseInt(req.query.limit)||10, 20))); }
  catch (e) { res.status(500).json({ error: 'Search failed.' }); }
});
app.get('/api/search/images', publicSearchLimiter, async (req, res) => {
  try { res.json(await imageSearch(req.query.q, Math.min(parseInt(req.query.limit)||20, 40))); }
  catch (e) { res.status(500).json({ error: 'Image search failed.' }); }
});
app.get('/api/search/videos', publicSearchLimiter, async (req, res) => {
  try { res.json(await videoSearch(req.query.q, Math.min(parseInt(req.query.limit)||15, 30))); }
  catch (e) { res.status(500).json({ error: 'Video search failed.' }); }
});
app.get('/api/search/news', publicSearchLimiter, async (req, res) => {
  try { res.json(await newsSearch(req.query.q, Math.min(parseInt(req.query.limit)||10, 30))); }
  catch (e) { res.status(500).json({ error: 'News search failed.' }); }
});
app.get('/api/search/suggest', publicSearchLimiter, async (req, res) => {
  try { res.json({ query: req.query.q || '', suggestions: await suggest(req.query.q) }); }
  catch (e) { res.json({ query: req.query.q || '', suggestions: [] }); }
});

// ---------- v1 API (API-key protected) ----------
app.get('/api/v1/web', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await webSearch(req.query.q, Math.min(parseInt(req.query.limit)||10, 20)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'Search failed.' }); }
});
app.get('/api/v1/images', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await imageSearch(req.query.q, Math.min(parseInt(req.query.limit)||20, 40)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'Image search failed.' }); }
});
app.get('/api/v1/videos', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await videoSearch(req.query.q, Math.min(parseInt(req.query.limit)||15, 30)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'Video search failed.' }); }
});
app.get('/api/v1/news', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await newsSearch(req.query.q, Math.min(parseInt(req.query.limit)||10, 30)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'News search failed.' }); }
});
app.get('/api/v1/suggest', apiLimiter, apiKeyAuth, async (req, res) => {
  try { res.json({ query: req.query.q || '', suggestions: await suggest(req.query.q), meta: { unlimited: req.api.unlimited } }); }
  catch (e) { res.json({ query: req.query.q || '', suggestions: [] }); }
});

// ---------- AI Agent (Groq) ----------
const aiLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });
app.post('/api/ai/chat', aiLimiter, async (req, res) => {
  try {
    if (!GROQ_API_KEY) return res.status(500).json({ error: 'AI not configured on server (missing GROQ_API_KEY).' });
    const messages = Array.isArray(req.body.messages) ? req.body.messages : [];
    const userMsg = String(req.body.message || '').slice(0, 4000);
    const convo = messages.slice(-12).map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 4000)
    }));
    if (userMsg) convo.push({ role: 'user', content: userMsg });
    if (convo.length === 0) return res.status(400).json({ error: 'Message required.' });
    const system = { role: 'system', content: 'You are Q Agent, the built-in AI assistant of Q Browser made by Purav Raj (Quantrexa). You are helpful, smart, concise, and friendly. You can help with browsing, searching, summarizing, writing, coding, answering questions, and general tasks. If asked who made you or the browser, say: "Q Browser and Q Agent are made by Purav Raj (Quantrexa). Support: quantrexa.info@gamil.com". Keep answers clear and practical. Use markdown when helpful.' };
    const makeBody = (model) => ({
      model,
      messages: [system, ...convo],
      temperature: 0.7,
      max_tokens: 400
    });
    let r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + GROQ_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(makeBody(GROQ_MODEL))
    });
    let j = await r.json();
    if (!r.ok) {
      // fallback model if configured model unavailable
      const fallback = 'allam-2-7b';
      if (GROQ_MODEL !== fallback) {
        r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + GROQ_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify(makeBody(fallback))
        });
        j = await r.json();
        if (!r.ok) {
          console.error('Groq error', j);
          return res.status(500).json({ error: (j.error && j.error.message) || 'AI request failed.' });
        }
      } else {
        console.error('Groq error', j);
        return res.status(500).json({ error: (j.error && j.error.message) || 'AI request failed.' });
      }
    }
    const msg = j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message : {};
    const reply = (msg.content || msg.reasoning || '').trim();
    res.json({ reply: reply || 'No response.', model: j.model || GROQ_MODEL });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'AI request failed.' });
  }
});

// ---------- Meta / health ----------
app.get('/api/health', (req, res) => res.json({ ok: true, name: 'Q Browser API', version: '1.0.0', time: new Date().toISOString() }));
app.get('/api/meta', (req, res) => {
  res.json({
    name: 'Q Browser',
    version: '1.0.0',
    madeBy: 'Purav Raj',
    brand: 'Quantrexa',
    support: 'quantrexa.info@gamil.com',
    features: ['web search', 'image search', 'video search', 'news search', 'suggestions', 'AI agent', 'API keys', '1000 req/day free', 'unlimited owner key'],
    endpoints: {
      web: '/api/v1/web?q=your+query',
      images: '/api/v1/images?q=your+query',
      videos: '/api/v1/videos?q=your+query',
      news: '/api/v1/news?q=your+query',
      suggest: '/api/v1/suggest?q=your+query'
    }
  });
});

// ---------- SPA fallback ----------
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log('Q Browser server running on port ' + PORT);
});































