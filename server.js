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
const OWNER_API_KEY = process.env.OWNER_API_KEY || ''; // secret lives ONLY in Render env — never in code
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
// Q Proxy (raw-body pass-through must register before body parsers)
const proxyLib = require('./lib/proxy');
const proxyLimiter = rateLimit({ windowMs: 60 * 1000, max: 240, standardHeaders: true, legacyHeaders: false });
app.all('/api/proxy', proxyLimiter, (req, res) => proxyLib.handleProxy(req, res).catch((e) => {
  console.error('proxy error', e.message);
  if (!res.headersSent) res.status(502).type('text/html').send('<!doctype html><meta charset=utf-8><title>Q Proxy</title><body style="font-family:sans-serif;background:#0a0f1e;color:#dbe7ff;padding:40px"><h2>Q Proxy: page load nahi ho paya</h2><p>' + String(e.message || 'network error') + '</p><p>Proxy band karke (Q Shield) dobara try karo.</p></body>');
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// static — core app files always revalidate so updates (and emoji fixes)
// reach every installed PWA immediately instead of sitting in SW cache
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  etag: true,
  setHeaders(res, filePath) {
    if (/\.(html|js|css|webmanifest)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  }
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
  if (OWNER_API_KEY && key === OWNER_API_KEY) {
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
// ---------- Search engine (parallel multi-source, see lib/search.js) ----------
const searchEngine = require('./lib/search');
const agentTools = require('./lib/tools');

function clampLimit(v, def, max) { const n = parseInt(v, 10); return Math.min(Number.isFinite(n) && n > 0 ? n : def, max); }
function clampOffset(v) { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? Math.min(n, 2000) : 0; }

// ---------- Public (browser-internal) search endpoints (no key, rate-limited) ----------
const publicSearchLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });
app.get('/api/search/web', publicSearchLimiter, async (req, res) => {
  try { res.json(await searchEngine.webSearch(req.query.q, clampLimit(req.query.limit, 30, 100), clampOffset(req.query.offset))); }
  catch (e) { res.status(500).json({ error: 'Search failed.' }); }
});
app.get('/api/search/images', publicSearchLimiter, async (req, res) => {
  try { res.json(await searchEngine.imageSearch(req.query.q, clampLimit(req.query.limit, 40, 100), clampOffset(req.query.offset))); }
  catch (e) { res.status(500).json({ error: 'Image search failed.' }); }
});
app.get('/api/search/videos', publicSearchLimiter, async (req, res) => {
  try { res.json(await searchEngine.videoSearch(req.query.q, clampLimit(req.query.limit, 24, 100), clampOffset(req.query.offset))); }
  catch (e) { res.status(500).json({ error: 'Video search failed.' }); }
});
app.get('/api/search/news', publicSearchLimiter, async (req, res) => {
  try { res.json(await searchEngine.newsSearch(req.query.q, clampLimit(req.query.limit, 20, 100), clampOffset(req.query.offset))); }
  catch (e) { res.status(500).json({ error: 'News search failed.' }); }
});
app.get('/api/search/suggest', publicSearchLimiter, async (req, res) => {
  try { res.json({ query: req.query.q || '', suggestions: await searchEngine.suggest(req.query.q) }); }
  catch (e) { res.json({ query: req.query.q || '', suggestions: [] }); }
});

// AI Overview: searches fast, reads the top websites, then summarises them
const overviewLimiter = rateLimit({ windowMs: 60 * 1000, max: 12, standardHeaders: true, legacyHeaders: false });
app.get('/api/search/ai-overview', overviewLimiter, async (req, res) => {
  try { res.json(await searchEngine.aiOverview(req.query.q)); }
  catch (e) { res.status(500).json({ error: 'AI overview failed.' }); }
});

// Deep Research: multi-step (plan -> search many queries -> read pages ->
// follow links -> AI report). Runs as a job; poll GET /api/search/deep/:id
const deepLimiter = rateLimit({ windowMs: 60 * 1000, max: 3, standardHeaders: true, legacyHeaders: false });
app.post('/api/search/deep', deepLimiter, async (req, res) => {
  try {
    const q = String((req.body && req.body.q) || (req.body && req.body.query) || '').trim();
    if (!q) return res.status(400).json({ error: 'Query required.' });
    res.status(202).json(searchEngine.startDeepResearch(q));
  } catch (e) { res.status(500).json({ error: e.message || 'Deep research failed to start.' }); }
});
app.get('/api/search/deep/:id', publicSearchLimiter, (req, res) => {
  const job = searchEngine.getDeepJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Deep research job not found (expired?).' });
  res.json(job);
});

// ---------- v1 API (API-key protected) ----------
app.get('/api/v1/web', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await searchEngine.webSearch(req.query.q, clampLimit(req.query.limit, 30, 100), clampOffset(req.query.offset)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'Search failed.' }); }
});
app.get('/api/v1/images', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await searchEngine.imageSearch(req.query.q, clampLimit(req.query.limit, 40, 100), clampOffset(req.query.offset)); data.meta = { unlimited: req.api.unlimited, usage: req.api.unlimited ? null : req.api.usage, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'Image search failed.' }); }
});
app.get('/api/v1/videos', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await searchEngine.videoSearch(req.query.q, clampLimit(req.query.limit, 24, 100), clampOffset(req.query.offset)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'Video search failed.' }); }
});
app.get('/api/v1/news', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await searchEngine.newsSearch(req.query.q, clampLimit(req.query.limit, 20, 100), clampOffset(req.query.offset)); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'News search failed.' }); }
});
app.get('/api/v1/suggest', apiLimiter, apiKeyAuth, async (req, res) => {
  try { res.json({ query: req.query.q || '', suggestions: await searchEngine.suggest(req.query.q), meta: { unlimited: req.api.unlimited } }); }
  catch (e) { res.json({ query: req.query.q || '', suggestions: [] }); }
});
app.get('/api/v1/ai-overview', apiLimiter, apiKeyAuth, async (req, res) => {
  try { const data = await searchEngine.aiOverview(req.query.q); data.meta = { unlimited: req.api.unlimited, usage: req.api.usage || null, limit: req.api.limit || null }; res.json(data); }
  catch (e) { res.status(500).json({ error: 'AI overview failed.' }); }
});
app.post('/api/v1/deep', apiLimiter, apiKeyAuth, async (req, res) => {
  try {
    const q = String((req.body && req.body.q) || '').trim();
    if (!q) return res.status(400).json({ error: 'Query required.' });
    res.status(202).json(searchEngine.startDeepResearch(q));
  } catch (e) { res.status(500).json({ error: e.message || 'Deep research failed to start.' }); }
});
app.get('/api/v1/deep/:id', apiLimiter, apiKeyAuth, (req, res) => {
  const job = searchEngine.getDeepJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Deep research job not found (expired?).' });
  res.json(job);
});

// ---------- AI Agent (Groq, with web-page reading) ----------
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

    // If the user pasted a URL, Q Agent reads that page first and answers from it.
    let pageContext = '';
    const urlMatch = userMsg.match(/https?:\/\/[^\s<>"')]+/i);
    if (urlMatch) {
      try {
        const page = await searchEngine.readPageText(urlMatch[0], 9000);
        if (page && page.text) pageContext = '\n\n[Web page the user linked — ' + (page.title || urlMatch[0]) + ' (' + page.url + ')]\n' + page.text.slice(0, 12000);
      } catch (e) { /* page unreadable: answer normally */ }
    }

    const system = { role: 'system', content: 'You are Q Agent, the built-in AI assistant of Q Browser made by Purav Raj (Quantrexa), with 25 powerful tools (web/image/video/news search, read_url, deep_research, wikipedia, github, gitlab, hackernews, stackoverflow, books, papers, internet archive, tv shows, music/podcasts, weather, stock_quote, crypto_price, translate, rss_reader, url_info, calculator, current_datetime, search_suggestions). Rules: for any current fact, price, weather, news or calculation, CALL the matching tool first — never guess numbers, dates or prices. For simple greetings/chat, answer directly without tools. If a web page is provided below, base your answer on it and cite it. Answer in the same language as the user (Hinglish/Hindi mix is fine). Be helpful, smart, concise. If asked who made you, say: "Q Browser and Q Agent are made by Purav Raj (Quantrexa). Support: quantrexa.info@gamil.com". Use markdown when helpful.' };
    const langMap = { hinglish: 'Preferred reply language: Hinglish (Hindi written in Roman script mixed with simple English, like the user).', hindi: 'Preferred reply language: Hindi in Devanagari script.', english: 'Preferred reply language: simple English.' };
    if (langMap[req.body.agentLang]) system.content += ' ' + langMap[req.body.agentLang];
    const fullConvo = [system, ...convo.slice(0, -1), { role: 'user', content: convo[convo.length - 1].content + pageContext }];
    // Deterministic pre-fetch: server detects the intent (weather/stocks/
    // crypto/maths/time/news/factual question) and runs the right tool(s)
    // itself, so the answer always comes from real data even if the model
    // "forgets" to call a tool. Complex/multi-step asks still go through
    // the full tool-calling loop below.
    let preContext = '', preUsed = [];
    try {
      const jobs = agentTools.prefetchForMessage(userMsg);
      if (jobs.length) {
        const results = await Promise.allSettled(jobs.map(async (j) => ({ name: j.name, result: await agentTools.executeTool(j.name, j.args) })));
        const blocks = [];
        results.forEach((r, i) => {
          preUsed.push(jobs[i].name);
          if (r.status === 'fulfilled') {
            blocks.push('[Tool result: ' + jobs[i].name + ' ' + JSON.stringify(jobs[i].args) + ']\n' + r.value.result);
          } else {
            blocks.push('[Tool ' + jobs[i].name + ' abhi fail ho gaya: ' + r.reason.message + ' — apne jawab me saaf batao ki live tool se data nahi mil paya, galat number guess mat karo.]');
          }
        });
        if (blocks.length) preContext = '\n\n[Server ne abhi ye tools chala kar asli data laya hai — apna jawab SIRF isi data se do, numbers/dates/prices/calculations khud guess mat karo]:\n\n' + blocks.join('\n\n');
      }
    } catch (e) { console.error('agent prefetch failed:', e.message); }

    let out, toolsUsed = [];
    if (preContext) {
      const withPre = [system, ...convo.slice(0, -1), { role: 'user', content: convo[convo.length - 1].content + pageContext + preContext }];
      out = await searchEngine.groqChat(withPre, { maxTokens: 900, temperature: 0.5, timeout: 35000 });
      toolsUsed = preUsed;
    } else {
      try {
        out = await agentTools.runAgentWithTools(fullConvo);
        toolsUsed = out.toolsUsed || [];
      } catch (toolErr) {
        console.error('agent tools failed, falling back to plain chat:', toolErr.message);
        out = await searchEngine.groqChat(fullConvo, { maxTokens: pageContext ? 1200 : 700, temperature: 0.6, timeout: 30000 });
      }
    }
    res.json({ reply: out.text || 'No response.', model: out.model, readUrl: pageContext ? urlMatch[0] : null, toolsUsed, toolsCount: agentTools.TOOL_NAMES.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: (e && e.message) || 'AI request failed.' });
  }
});

// ---------- Meta / health ----------
app.get('/api/health', (req, res) => res.json({ ok: true, name: 'Q Browser API', version: '2.2.1', time: new Date().toISOString() }));
app.get('/api/meta', (req, res) => {
  res.json({
    name: 'Q Browser',
    version: '2.2.1',
    madeBy: 'Purav Raj',
    brand: 'Quantrexa',
    support: 'quantrexa.info@gamil.com',
    features: ['parallel multi-source web search (18+ no-key services: Bing, DuckDuckGo, Marginalia, Wikipedia, Wikidata, GitHub, GitLab, HN, Stack Overflow, Open Library, OpenAlex, Crossref, arXiv, Google Books, Internet Archive, iTunes)', 'hundreds of results per query with offset pagination (limit+offset params)', 'image search (Bing, Openverse, Wikimedia, NASA)', 'video search (YouTube, Bing, Dailymotion, Internet Archive, Wikimedia)', 'news (Google News RSS, Hacker News)', 'AI overview that reads top websites (shown first, like Google AI)', 'deep research (up to 2 min, reads 20+ pages)', 'suggestions', 'Q Agent with 25 tools (search, read_url, weather, stocks, crypto, translate, calculator, rss, deep research...) and URL reading', 'API keys', '1000 req/day free', 'unlimited owner key'],
    endpoints: {
      web: '/api/v1/web?q=your+query',
      images: '/api/v1/images?q=your+query',
      videos: '/api/v1/videos?q=your+query',
      news: '/api/v1/news?q=your+query',
      suggest: '/api/v1/suggest?q=your+query',
      aiOverview: '/api/v1/ai-overview?q=your+query',
      deepResearch: 'POST /api/v1/deep {q} then poll /api/v1/deep/:id'
    }
  });
});

// ---------- Favicon proxy (0 third-party favicon services; sites see server IP) ----------
const favCache = new Map();
app.get('/api/favicon', async (req, res) => {
  const domain = String(req.query.domain || '').toLowerCase().trim();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(domain) || domain.includes('..')) {
    return res.status(400).type('text/plain').send('invalid domain');
  }
  const hit = favCache.get(domain);
  if (hit && (Date.now() - hit.at) < 7 * 24 * 3600 * 1000) {
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return res.type(hit.ctype).send(hit.buf);
  }
  const tryFetch = async (url) => {
    const r = await fetch(url, { timeout: 4000, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { buf: await r.buffer(), ctype: String(r.headers.get('content-type') || 'image/x-icon').split(';')[0] };
  };
  try {
    let out = null;
    try { out = await tryFetch('https://' + domain + '/favicon.ico'); }
    catch (e) {
      try { out = await tryFetch('http://' + domain + '/favicon.ico'); }
      catch (e2) {
        // parse homepage <link rel=icon>
        const homeRes = await fetch('https://' + domain + '/', { timeout: 5000, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' } });
        if (homeRes.ok) {
          const html = (await homeRes.text()).slice(0, 400000);
          const m = html.match(/<link[^>]+rel=["'][^"']*(?:shortcut )?icon["'][^>]+href=["']([^"']+)["']/i) || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*icon["']/i);
          if (m) out = await tryFetch(new URL(m[1], 'https://' + domain + '/').href);
        }
      }
    }
    if (!out || !out.buf || !out.buf.length) throw new Error('no favicon');
    if (favCache.size > 400) favCache.clear();
    favCache.set(domain, { at: Date.now(), buf: out.buf, ctype: out.ctype });
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return res.type(out.ctype).send(out.buf);
  } catch (e) {
    return res.status(404).type('text/plain').send('no favicon');
  }
});

// ---------- Thumbnail proxy (image CDNs see server IP, not the user's) ----------
const thumbCache = new Map();
const thumbLimiter = rateLimit({ windowMs: 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });
app.get('/api/thumb', thumbLimiter, async (req, res) => {
  const url = String(req.query.url || '');
  if (!searchEngine.isSafePublicUrl(url)) return res.status(400).type('text/plain').send('invalid url');
  const hit = thumbCache.get(url);
  if (hit && (Date.now() - hit.at) < 3600 * 1000) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.type(hit.ctype).send(hit.buf);
  }
  try {
    const r = await fetch(url, { timeout: 9000, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const ctype = String(r.headers.get('content-type') || '').split(';')[0];
    if (!/^image\//.test(ctype)) return res.status(400).type('text/plain').send('not an image');
    const buf = await r.buffer();
    if (buf.length > 2 * 1024 * 1024) return res.status(413).type('text/plain').send('too large');
    if (thumbCache.size > 200) thumbCache.clear();
    thumbCache.set(url, { at: Date.now(), buf, ctype });
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.type(ctype).send(buf);
  } catch (e) {
    return res.status(502).type('text/plain').send('thumb fetch failed');
  }
});

// ---------- Reader mode endpoint (clean article text for any page) ----------
app.get('/api/read', publicSearchLimiter, async (req, res) => {
  try {
    const page = await searchEngine.readPageText(String(req.query.url || ''), 10000);
    res.json({ title: page.title || '', description: page.description || '', url: page.url, text: String(page.text || '').slice(0, 30000) });
  } catch (e) { res.status(400).json({ error: e.message || 'Page read nahi ho paya.' }); }
});

// ---------- Translate endpoint (reader mode; reuses the agent translate tool) ----------
const translateLimiter = rateLimit({ windowMs: 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });
app.post('/api/translate', translateLimiter, async (req, res) => {
  try {
    const { text, from, to } = req.body || {};
    if (!text) return res.status(400).json({ error: 'text required' });
    const out = await agentTools.executeTool('translate', { text: String(text).slice(0, 450), from: from || 'en', to: to || 'hi' });
    const translated = String(out).split('\n').slice(1).join('\n').trim() || String(out);
    res.json({ translated });
  } catch (e) { res.status(502).json({ error: e.message || 'Translate failed.' }); }
});

// ---------- IP info (what websites see when Q Proxy/Shield is on) ----------
let ipInfoCache = null;
app.get('/api/ipinfo', publicSearchLimiter, async (req, res) => {
  if (ipInfoCache && (Date.now() - ipInfoCache.at) < 30 * 60 * 1000) return res.json(ipInfoCache.data);
  try {
    const r1 = await fetch('https://api.ipify.org?format=json', { timeout: 6000 });
    const j1 = await r1.json();
    const ip = j1.ip;
    if (!ip) throw new Error('no ip');
    let geo = {};
    try {
      const r2 = await fetch('http://ip-api.com/json/' + encodeURIComponent(ip) + '?fields=status,country,regionName,city,isp,query', { timeout: 6000 });
      geo = await r2.json();
    } catch (e) { /* geo is best-effort */ }
    const data = {
      proxyIp: ip,
      country: geo.country || '', region: geo.regionName || '', city: geo.city || '', isp: geo.isp || '',
      protected: true,
      note: 'Q Proxy ON hone par websites ko yahi server IP dikhegi. Tumhari real IP websites tak nahi jayegi (proxy wale pages par).'
    };
    ipInfoCache = { at: Date.now(), data };
    return res.json(data);
  } catch (e) {
    return res.json({ proxyIp: null, country: '', region: '', city: '', isp: '', protected: true, note: 'Proxy server IP abhi check nahi ho payi, lekin browsing ab bhi server-side proxy se hi hogi jab Q Shield ON hai.' });
  }
});

// ---------- SPA fallback ----------
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log('Q Browser server running on port ' + PORT);
});
