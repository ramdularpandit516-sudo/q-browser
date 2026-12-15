// Q Search engine — parallel multi-source open search.
// No API key needed by default: Bing + DuckDuckGo + Wikipedia + GitHub +
// Hacker News + Open Library + Stack Overflow + OpenAlex + Wikimedia +
// Openverse + NASA + Internet Archive + Google News RSS + GDELT.
// Optional keys (Google CSE / Serper / Brave / Tavily / Pexels / Pixabay)
// boost quality when configured. Everything is queried in PARALLEL with a
// hard deadline, merged with reciprocal-rank fusion, de-duplicated and
// cached — so a search answers in ~1-3s instead of timing out on one source.
const fetch = require('node-fetch');
const crypto = require('crypto');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const BOT_UA = 'QBrowser/2.2 (+https://q-browser.onrender.com)';
const FAST_DEADLINE_MS = parseInt(process.env.SEARCH_DEADLINE_MS || '3500', 10);
const CACHE_TTL_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------- utilities
function decodeHtml(s) {
  let t = String(s || '');
  for (let pass = 0; pass < 2; pass++) {
    t = t
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; } })
      .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(parseInt(n, 10)); } catch (e) { return ''; } })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&');
  }
  return t.replace(/<[^>]+>/g, ' ').replace(/\uFFFD/g, ' ').replace(/\s+/g, ' ').trim();
}
function stripTags(s) { return decodeHtml(s); }
function domainFromUrl(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
function b64urlDecode(s) {
  let t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  return Buffer.from(t, 'base64').toString('utf8');
}
function decodeBingCk(href) {
  try {
    if (!href) return '';
    const h = decodeHtml(href).replace(/&amp;/g, '&');
    if (/bing\.com\/ck\/a/i.test(h)) {
      const u = new URL(h, 'https://www.bing.com');
      const enc = u.searchParams.get('u') || '';
      if (enc.startsWith('a1')) {
        const dec = b64urlDecode(enc.slice(2));
        if (dec.startsWith('http')) return dec;
      }
      const direct = u.searchParams.get('u');
      if (direct && direct.startsWith('http')) return direct;
    }
    return h;
  } catch (e) { return href; }
}
function decodeDDGRedirect(href) {
  try {
    if (!href) return '';
    let h = decodeHtml(href);
    if (h.startsWith('//duckduckgo.com/l/?')) h = 'https:' + h;
    if (h.includes('/l/?')) {
      const u = new URL(h, 'https://duckduckgo.com');
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
    }
    return h;
  } catch (e) { return href; }
}
function isAdUrl(u) { return /duckduckgo\.com\/y\.js|bing\.com\/aclick|ad_domain=|ad_provider=/.test(u || ''); }

// Scraped engines (Bing/DDG) sometimes serve random junk result sets to
// server-side bots. A real result almost always mentions a query term in
// its title/snippet/URL — junk sets don't. Filter hard.
function queryTerms(q) {
  return String(q || '').toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(w => w.length > 2);
}
function relevanceGuard(items, q, fields, minTerms) {
  const terms = queryTerms(q);
  if (!terms.length || !items.length) return items;
  const flds = fields || ['title', 'snippet', 'source', 'url'];
  // Numbers in a query are usually decisive ("best laptop under 50000",
  // "iphone 15 price"). A result that does not contain the number at all is
  // almost always junk served by an engine that misread the query.
  const nums = terms.filter(t => /^\d{2,}$/.test(t));
  // Multi-word queries: demand at least two term hits so single-word coincidences
  // ("bestundertaking" matching "best under") cannot slip through.
  const need = Math.max(Math.min(minTerms || 1, terms.length), terms.length >= 3 ? 2 : 1);
  const kept = items.filter(it => {
    const hay = flds.map(f => String(it[f] || '')).join(' ').toLowerCase().replace(/(\d),(\d)/g, '$1$2');
    if (nums.length && !nums.some(n => hay.includes(n))) return false;
    return terms.filter(t => hay.includes(t)).length >= need;
  });
  // whole-set sanity: multi-word query but most results unrelated => engine served junk
  if (terms.length > 1 && items.length >= 4 && kept.length < items.length * 0.4) return [];
  // single-word query: require at least half to match, else junk set
  if (terms.length === 1 && items.length >= 4 && kept.length < items.length * 0.5) return [];
  return kept;
}

function cookieHeaderFrom(res) {
  try { const raw = res.headers.raw && res.headers.raw()['set-cookie']; return (raw || []).map(c => c.split(';')[0]).join('; '); } catch (e) { return ''; }
}
async function fetchTextFull(url, opts = {}) {
  const r = await fetch(url, {
    timeout: opts.timeout || 4000,
    redirect: 'follow',
    headers: { 'User-Agent': opts.ua || BROWSER_UA, 'Accept': opts.accept || 'text/html,*/*', ...(opts.headers || {}) },
    ...(opts.method ? { method: opts.method, body: opts.body } : {})
  });
  const setCookie = cookieHeaderFrom(r);
  if (!r.ok && !opts.allowStatus) throw new Error('HTTP ' + r.status);
  return { text: await r.text(), setCookie, status: r.status };
}
async function fetchText(url, opts = {}) {
  return (await fetchTextFull(url, opts)).text;
}
// DDG / Bing session cookies make server-side scraping behave much more
// like a real browser visit (less anomaly/junk-set serving).
let ddgCookie = '', ddgCookieAt = 0, bingCookie = '', bingCookieAt = 0;
async function getDdgCookie() {
  if (ddgCookie && (Date.now() - ddgCookieAt) < 10 * 60 * 1000) return ddgCookie;
  try {
    const home = await fetchTextFull('https://duckduckgo.com/', { timeout: 4000 });
    if (home.setCookie) { ddgCookie = home.setCookie; ddgCookieAt = Date.now(); }
  } catch (e) { /* cookie is best-effort */ }
  return ddgCookie;
}
async function getBingCookie() {
  if (bingCookie && (Date.now() - bingCookieAt) < 10 * 60 * 1000) return bingCookie;
  try {
    const home = await fetchTextFull('https://www.bing.com/?mkt=en-IN', { timeout: 4000 });
    if (home.setCookie) { bingCookie = home.setCookie; bingCookieAt = Date.now(); }
  } catch (e) { /* cookie is best-effort */ }
  return bingCookie;
}
async function fetchJson(url, opts = {}) {
  const r = await fetch(url, {
    timeout: opts.timeout || 4000,
    headers: { 'User-Agent': opts.ua || BOT_UA, 'Accept': 'application/json', ...(opts.headers || {}) }
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// run all tasks in parallel, collect whatever finished within deadlineMs
async function settleByDeadline(tasks, deadlineMs) {
  const started = Date.now();
  const state = tasks.map(t => ({ name: t.name, weight: t.weight || 1, items: null }));
  const promises = tasks.map(async (t, i) => {
    try { state[i].items = (await t.fn()) || []; }
    catch (e) { state[i].items = []; state[i].error = e.message; }
  });
  await Promise.race([
    Promise.all(promises),
    new Promise(res => setTimeout(res, deadlineMs))
  ]);
  const collect = () => {
    const sourcesUsed = [];
    state.forEach(s => { if (s.items && s.items.length) sourcesUsed.push(s.name); });
    return sourcesUsed;
  };
  const waitMore = async (extraMs) => {
    await Promise.race([
      Promise.all(promises),
      new Promise(res => setTimeout(res, extraMs))
    ]);
    return collect();
  };
  return { state, sourcesUsed: collect(), elapsedMs: Date.now() - started, waitMore };
}

function urlKey(u) {
  try {
    const x = new URL(u);
    const params = [...x.searchParams.entries()]
      .filter(([k]) => !/^utm_|^fbclid$|^gclid$|^msclkid$|_ga/.test(k))
      .sort((a, b) => a[0].localeCompare(b[0]));
    return x.hostname.toLowerCase().replace(/^www\./, '') + x.pathname.replace(/\/$/, '') + (params.length ? '?' + params.map(p => p.join('=')).join('&') : '');
  } catch (e) { return String(u || '').toLowerCase(); }
}

const REVIEW_DOMAINS = ['digit.in', 'gadgets360.com', 'moneycontrol.com', 'smartprix.com', '91mobiles.com', 'gsmarena.com', 'cashify.in', 'technosports.co.in', 'ndtv.com', 'indiatoday.in', 'hindustantimes.com', 'timesofindia.indiatimes.com'];
function intentMultiplier(it, ql) {
  let m = 1;
  const url = String(it.url || '').toLowerCase();
  const dom = domainFromUrl(it.url);
  const kind = it.kind || 'web';
  const isPrice = /\b(price|ticket|fee|fees|cost|rate|charge|charges|booking|entry|daam)\b/.test(ql);
  const isBest = /\b(best|top|review|comparison|compare|under|below|budget|sabse best|achha|accha)\b/.test(ql);
  const isHow = /\b(how|tutorial|learn|guide|kaise|seekho|install|setup)\b/.test(ql);
  const isNews = /\b(news|latest|today|aaj ki|taaza|khabar|score)\b/.test(ql);
  const isCode = /\b(github|gitlab|code|coding|api|library|framework|python|javascript|typescript|golang|documentation|docs)\b/.test(ql);
  const isMedia = /\b(music|song|songs|podcast|movie|movies|film|album|artist|singer|band)\b/.test(ql);
  if (['audio', 'podcast', 'movie'].includes(kind) && !isMedia) m *= 0.15;
  const isGov = /\.gov(\.|$)|gov\.in|nic\.in/.test(url) || dom.endsWith('.gov') || dom.endsWith('.gov.in');
  if (isPrice) {
    if (isGov) m *= 2.4;
    if (/ticket/.test(url)) m *= 1.6;
    if (kind === 'paper') m *= 0.25;
    if (kind === 'encyclopedia') m *= 0.55;
    if (kind === 'book' || kind === 'document') m *= 0.6;
    if (['audio', 'podcast', 'movie'].includes(kind)) m *= 0.35;
    if (kind === 'code') m *= 0.4;
  }
  if (isBest) {
    if (kind === 'news') m *= 1.7;
    if (REVIEW_DOMAINS.some(d => dom.endsWith(d))) m *= 1.9;
    if (kind === 'paper') m *= 0.4;
    if (kind === 'discussion') m *= 0.7;
    if (['audio', 'podcast', 'movie'].includes(kind)) m *= 0.35;
  }
  const isExplain = /\b(what is|who is|kya hai|kaun hai|meaning|matlab|define|definition)\b/.test(ql);
  if (isExplain) {
    if (kind === 'encyclopedia') m *= 1.6;
    if (kind === 'paper' && !/\b(paper|research|study|journal|arxiv)\b/.test(ql)) m *= 0.45;
    if (kind === 'news') m *= 0.8;
  }
  if (isHow) {
    if (/developer\.mozilla|w3schools|geeksforgeeks|tutorialspoint|programiz|realpython|freecodecamp|docs\.|documentation/.test(url)) m *= 1.6;
    if (kind === 'paper') m *= 0.5;
  }
  if (isNews) {
    if (kind === 'news') m *= 2.0;
    if (kind === 'encyclopedia') m *= 0.6;
  }
  if (isCode && kind === 'code') m *= 1.5;
  if (isCode && (dom === 'github.com' || dom === 'gitlab.com')) m *= 1.7;
  if (isCode && kind === 'news') m *= 0.5;
  if (!isCode && !isHow && (isPrice || isBest) && kind === 'code') m *= 0.5;
  return m;
}
function mergeRanked(state, query, limit) {
  const q = String(query || '').toLowerCase();
  const map = new Map();
  for (const src of state) {
    if (!src.items) continue;
    src.items.forEach((it, idx) => {
      if (!it || !it.url) return;
      const key = urlKey(it.url);
      if (!key) return;
      const score = (src.weight || 1) / (60 + idx + 1);
      const cur = map.get(key);
      if (cur) { cur.score += score * 0.6; }
      else {
        let s = score;
        if (q && String(it.title || '').toLowerCase().includes(q)) s *= 1.45;
        s *= intentMultiplier(it, q);
        const ENGINE_DISPLAY = { 'SearXNG (self)': 'Q SearXNG', 'iTunes Music/Podcast/Movie': 'iTunes', 'DuckDuckGo HTML': 'DuckDuckGo', 'OpenAlex Papers': 'OpenAlex', 'Crossref Papers': 'Crossref', 'arXiv Papers': 'arXiv', 'Internet Archive Texts': 'Archive.org', 'Google Books': 'Google Books', 'Open Library': 'Open Library' };
        map.set(key, { score: s, item: { ...it, engine: ENGINE_DISPLAY[src.name] || src.name } });
      }
    });
  }
  const ranked = [...map.values()].sort((a, b) => b.score - a.score).slice(0, limit).map(r => r.item);
  // Diversity: at most 2 results per domain in the first 10 — the rest follow
  // in original order. Stops one site flooding the first screen.
  if (ranked.length > 10) {
    const out = [];
    const deferred = [];
    const counts = {};
    for (const it of ranked) {
      const dom = domainFromUrl(it.url);
      if (out.length < 10 && (counts[dom] || 0) >= 2) { deferred.push(it); continue; }
      counts[dom] = (counts[dom] || 0) + 1;
      out.push(it);
    }
    const diversified = [...out, ...deferred].slice(0, limit);
    return diversified.map((r, i) => ({ ...r, position: i + 1 }));
  }
  return ranked.map((r, i) => ({ ...r, position: i + 1 }));
}

// tiny in-memory cache
const cache = new Map();
function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && (Date.now() - hit.at) < CACHE_TTL_MS) return hit.data;
  if (hit) cache.delete(key);
  return null;
}
function cacheSet(key, data) {
  if (cache.size > 600) cache.clear();
  cache.set(key, { at: Date.now(), data });
}

// ------------------------------------------------------------------ sources
async function bingWebPage(q, first, host, cookie) {
  const url = 'https://' + (host || 'www.bing.com') + '/search?q=' + encodeURIComponent(q) + '&count=10&first=' + first + '&setlang=en-IN&cc=IN';
  const { text: html } = await fetchTextFull(url, { timeout: 4000, headers: cookie ? { Cookie: cookie } : {} });
  const blocks = html.split('<li class="b_algo"').slice(1);
  const out = [];
  for (const blk of blocks) {
    const m = blk.match(/<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!m) continue;
    const url2 = decodeBingCk(m[1]);
    const title = stripTags(m[2]);
    const sm = blk.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = sm ? stripTags(sm[1]).replace(/^.*?20\d\d\s*[·•-]\s*/, '').replace(/\s*Read more\s*$/i, '').slice(0, 300) : '';
    if (url2.startsWith('http') && title && !isAdUrl(url2) && !/bing\.com/.test(url2))
      out.push({ title, url: url2, snippet, source: domainFromUrl(url2), kind: 'web' });
  }
  return out;
}
async function bingWeb(q, limit) {
  const cookie = await getBingCookie();
  const specs = [['www.bing.com', 1], ['www.bing.com', 11], ['www.bing.com', 21], ['in.bing.com', 1]];
  const pages = await Promise.allSettled(specs.map(([host, first]) => bingWebPage(q, first, host, cookie)));
  let out = [];
  pages.forEach(pg => { if (pg.status === 'fulfilled') out.push(...pg.value); });
  return relevanceGuard(out, q, undefined, 2).slice(0, Math.max(parseInt(limit, 10) || 30, 30));
}

async function ddgLite(q, limit) {
  const cookie = await getDdgCookie();
  const { text: html } = await fetchTextFull('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q), {
    timeout: 4000,
    headers: { 'Referer': 'https://duckduckgo.com/', ...(cookie ? { Cookie: cookie } : {}) }
  });
  if (/anomaly|please complete the captcha|\/anomaly\.js/i.test(html)) return [];
  const links = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi),
    ...html.matchAll(/<a[^>]*class=['"]result-link['"][^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snips = [...html.matchAll(/<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi)];
  const out = [];
  links.forEach((m, i) => {
    const url = decodeDDGRedirect(m[1]);
    const title = stripTags(m[2]);
    if (url.startsWith('http') && title && !isAdUrl(url) && !/duckduckgo\.com/.test(url))
      out.push({ title, url, snippet: snips[i] ? stripTags(snips[i][1]).slice(0, 300) : '', source: domainFromUrl(url), kind: 'web' });
  });
  return relevanceGuard(out.slice(0, Math.max(parseInt(limit, 10) || 30, 30)), q, undefined, 2);
}

async function ddgHtml(q, limit) {
  const cookie = await getDdgCookie();
  const { text: html } = await fetchTextFull('https://html.duckduckgo.com/html/', {
    timeout: 4000, method: 'POST',
    headers: { 'Referer': 'https://html.duckduckgo.com/', ...(cookie ? { Cookie: cookie } : {}) },
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'q=' + encodeURIComponent(q) + '&b=&kl=in-en'
  });
  if (/anomaly|please complete the captcha|\/anomaly\.js/i.test(html)) return [];
  const out = [];
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snipRe = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  const snips = [...html.matchAll(snipRe)].map(m => stripTags(m[1]));
  let m, i = 0;
  while ((m = re.exec(html)) && out.length < Math.max(parseInt(limit, 10) || 30, 30)) {
    const url = decodeDDGRedirect(m[1]);
    const title = stripTags(m[2]);
    if (url.startsWith('http') && title && !isAdUrl(url) && !/duckduckgo\.com/.test(url))
      out.push({ title, url, snippet: (snips[i++] || '').slice(0, 300), source: domainFromUrl(url), kind: 'web' });
  }
  return relevanceGuard(out, q, undefined, 2);
}

async function ddgInstant(q) {
  try {
    const j = await fetchJson('https://api.duckduckgo.com/?q=' + encodeURIComponent(q) + '&format=json&no_redirect=1&no_html=1&skip_disambig=0', { timeout: 2500 });
    const out = [];
    if (j.AbstractURL) out.push({ title: j.Heading || q, url: j.AbstractURL, snippet: String(j.AbstractText || '').slice(0, 300), source: domainFromUrl(j.AbstractURL) || j.AbstractSource || '', kind: 'web', thumbnail: j.Image || undefined });
    (j.RelatedTopics || []).forEach(t => {
      const push = (x) => { if (x && x.FirstURL && x.Text) out.push({ title: String(x.Text).split(' - ')[0].slice(0, 120), url: x.FirstURL, snippet: String(x.Text).slice(0, 280), source: domainFromUrl(x.FirstURL), kind: 'web' }); };
      if (t.Topics) t.Topics.forEach(push); else push(t);
    });
    return out.slice(0, 4);
  } catch (e) { return []; }
}

const WIKI_UA = 'QBrowser/2.2 (+https://q-browser.onrender.com)';
async function wikipediaSearch(q, limit) {
  const n = Math.min(parseInt(limit, 10) || 30, 50);
  // Primary: generator search with extracts + thumbnail (rich snippets).
  try {
    const u = 'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(q) +
      '&gsrlimit=' + n + '&prop=extracts|pageimages&exintro&explaintext&piprop=thumbnail&pithumbsize=400&format=json&formatversion=2';
    const j = await fetchJson(u, { timeout: 4500, ua: WIKI_UA });
    const pages = ((j.query || {}).pages || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
    if (pages.length) {
      const mapped = pages.map(p => ({
        title: p.title,
        url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(p.title || '').replace(/ /g, '_')),
        snippet: String(p.extract || '').replace(/\s+/g, ' ').slice(0, 300),
        source: 'wikipedia.org', kind: 'encyclopedia',
        thumbnail: p.thumbnail && p.thumbnail.source ? p.thumbnail.source : undefined
      }));
      return relevanceGuard(mapped, q, ['title', 'snippet']);
    }
  } catch (e) { /* fall through to the light endpoint */ }
  // Fallback: light list=search (less likely to be rate-limited).
  try {
    const u2 = 'https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(q) +
      '&srlimit=' + n + '&format=json&formatversion=2';
    const j2 = await fetchJson(u2, { timeout: 4500, ua: WIKI_UA });
    const hits = (j2.query && j2.query.search) || [];
    return relevanceGuard(hits.map(h => ({
      title: h.title,
      url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(h.title || '').replace(/ /g, '_')),
      snippet: stripTags(h.snippet || '').slice(0, 300),
      source: 'wikipedia.org', kind: 'encyclopedia'
    })), q, ['title', 'snippet']);
  } catch (e) { return []; }
}

async function wikidataSearch(q, limit) {
  const j = await fetchJson('https://www.wikidata.org/w/api.php?action=wbsearchentities&search=' + encodeURIComponent(q) + '&language=en&format=json&limit=' + Math.min(parseInt(limit, 10) || 20, 50), { timeout: 3500 });
  const out = (j.search || []).map(x => ({
    title: x.label || '',
    url: 'https://www.wikidata.org/wiki/' + x.id,
    snippet: String(x.description || '').slice(0, 280),
    source: 'wikidata.org', kind: 'encyclopedia'
  })).filter(x => x.title);
  return relevanceGuard(out, q, ['title', 'snippet']);
}

async function marginaliaSearch(q, limit) {
  // Old text-friendly interface: independent index, bot-tolerant, parseable cards.
  const html = await fetchText('https://old-search.marginalia.nu/search?query=' + encodeURIComponent(q), { timeout: 6000 });
  const blocks = html.split('<section data-ms-rank').slice(1);
  const out = [];
  for (const b of blocks) {
    const tm = b.match(/<h2[^>]*>\s*<a[^>]*class="title"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!tm) continue;
    const url = decodeHtml(tm[1]);
    const title = stripTags(tm[2]);
    const sm = b.match(/<p class="desc[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    if (url.startsWith('http') && title && !/marginalia\.nu/.test(url))
      out.push({ title, url, snippet: sm ? stripTags(sm[1]).slice(0, 300) : '', source: domainFromUrl(url), kind: 'web' });
    if (out.length >= limit + 4) break;
  }
  return relevanceGuard(out, q, undefined, 2);
}

// Naver web search (Korean portal, indexes the global web). It is bot-tolerant
// from datacenter IPs and returns high-quality result sets incl. official sites.
async function naverSearch(q, limit) {
  const url = 'https://search.naver.com/search.naver?where=web&query=' + encodeURIComponent(q);
  let html = '';
  try {
    html = await fetchText(url, {
      timeout: 6500,
      headers: { 'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7', 'Referer': 'https://search.naver.com/' }
    });
  } catch (e) { return []; }
  const out = [];
  const seen = new Set();
  const headRe = /<span class="[^"]*sds-comps-text-type-headline1[^"]*">([\s\S]*?)<\/span>/g;
  let m;
  while ((m = headRe.exec(html))) {
    const title = stripTags(m[1]);
    if (!title || title.length < 4) continue;
    const before = html.slice(Math.max(0, m.index - 2600), m.index);
    const anchors = [...before.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]+)"/g)];
    if (!anchors.length) continue;
    const href = decodeHtml(anchors[anchors.length - 1][1]);
    if (!/^https?:\/\//.test(href)) continue;
    const dom = domainFromUrl(href);
    if (!dom || /(^|\.)naver\.com$|(^|\.)naver\.net$|pstatic\.net/.test(dom)) continue;
    const key = urlKey(href);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const after = html.slice(m.index, m.index + 3200);
    const sm = after.match(/<span class="[^"]*sds-comps-text-type-body1[^"]*">([\s\S]*?)<\/span>/);
    const snippet = sm ? stripTags(sm[1]).slice(0, 300) : '';
    let thumbnail;
    const tm = before.match(/search\.pstatic\.net\/sunny\?src=([^"&]+)/);
    if (tm) { try { thumbnail = decodeURIComponent(tm[1]); } catch (e) { thumbnail = undefined; } }
    out.push({ title, url: href, snippet, source: dom, kind: 'web', thumbnail });
    if (out.length >= limit) break;
  }
  return out;
}

async function githubSearch(q, limit) {
  const j = await fetchJson('https://api.github.com/search/repositories?q=' + encodeURIComponent(q) + '&per_page=' + Math.min(parseInt(limit, 10) || 15, 100) + '&sort=stars', {
    timeout: 3000, headers: { 'Accept': 'application/vnd.github+json' }
  });
  return (j.items || []).map(r => ({
    title: r.full_name,
    url: r.html_url,
    snippet: [r.description || '', r.language || '', r.stargazers_count ? ('★ ' + r.stargazers_count) : ''].filter(Boolean).join(' · ').slice(0, 280),
    source: 'github.com', kind: 'code'
  }));
}

async function hnSearch(q, limit) {
  const j = await fetchJson('https://hn.algolia.com/api/v1/search?query=' + encodeURIComponent(q) + '&hitsPerPage=' + (limit || 3), { timeout: 3000 });
  return (j.hits || []).filter(h => h.url).map(h => ({
    title: stripTags(h.title || ''),
    url: h.url,
    snippet: ['Hacker News', h.points ? (h.points + ' points') : '', h.num_comments ? (h.num_comments + ' comments') : ''].filter(Boolean).join(' · '),
    source: 'news.ycombinator.com', kind: 'discussion'
  }));
}

async function stackSearch(q, limit) {
  const j = await fetchJson('https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=' + encodeURIComponent(q) + '&site=stackoverflow&pagesize=' + Math.min(parseInt(limit, 10) || 15, 100), { timeout: 3500 });
  return (j.items || []).map(it => ({
    title: stripTags(it.title || ''),
    url: it.link,
    snippet: 'Stack Overflow · ' + ((it.tags || []).join(', ')) + (it.is_answered ? ' · answered' : ''),
    source: 'stackoverflow.com', kind: 'qa'
  }));
}

async function openLibrarySearch(q, limit) {
  const j = await fetchJson('https://openlibrary.org/search.json?q=' + encodeURIComponent(q) + '&limit=' + Math.min(parseInt(limit, 10) || 10, 100) + '&fields=title,author_name,first_publish_year,key,cover_i', { timeout: 3500 });
  return (j.docs || []).map(d => ({
    title: d.title,
    url: 'https://openlibrary.org' + d.key,
    snippet: [d.author_name ? ('by ' + d.author_name.join(', ')) : '', d.first_publish_year ? ('First published ' + d.first_publish_year) : ''].filter(Boolean).join(' · '),
    source: 'openlibrary.org', kind: 'book',
    thumbnail: d.cover_i ? ('https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg') : undefined
  }));
}

async function openAlexSearch(q, limit) {
  const j = await fetchJson('https://api.openalex.org/works?search=' + encodeURIComponent(q) + '&per-page=' + Math.min(parseInt(limit, 10) || 10, 25) + '&mailto=quantrexa.info@gamil.com', { timeout: 3500 });
  return (j.results || []).map(w => {
    const loc = w.primary_location || {};
    return {
      title: w.title || w.display_name || '',
      url: loc.landing_page_url || w.doi || '',
      snippet: [w.publication_year ? ('Published ' + w.publication_year) : '', 'OpenAlex research paper'].filter(Boolean).join(' · '),
      source: 'openalex.org', kind: 'paper'
    };
  }).filter(x => x.url && x.title);
}

async function searxngSearch(q, limit) {
  const bases = String(process.env.SEARXNG_INSTANCES || 'https://q-searxng.onrender.com').split(',').map(s => s.trim()).filter(Boolean);
  if (!bases.length) return [];
  const tasks = bases.slice(0, 4).map(base => ({
    name: 'searxng', weight: 2,
    fn: async () => {
      const j = await fetchJson(base.replace(/\/$/, '') + '/search?q=' + encodeURIComponent(q) + '&format=json', { timeout: 4000 });
      return (j.results || []).slice(0, limit).map(r => ({ title: stripTags(r.title || ''), url: r.url, snippet: stripTags(r.content || '').slice(0, 280), source: r.engine || domainFromUrl(r.url), kind: 'web', thumbnail: r.thumbnail || undefined }));
    }
  }));
  const { state } = await settleByDeadline(tasks, 3500);
  return state.flatMap(s => s.items || []);
}

async function gitlabSearch(q, limit) {
  const j = await fetchJson('https://gitlab.com/api/v4/projects?search=' + encodeURIComponent(q) + '&per_page=' + Math.min(parseInt(limit, 10) || 15, 100) + '&order_by=star_count&sort=desc', { timeout: 4000 });
  return (Array.isArray(j) ? j : []).map(pr => ({
    title: pr.name_with_namespace || pr.name || '',
    url: pr.web_url || '',
    snippet: [pr.description || '', pr.star_count ? ('★ ' + pr.star_count) : '', (pr.tag_list || []).join(', ')].filter(Boolean).join(' · ').slice(0, 280),
    source: 'gitlab.com', kind: 'code'
  })).filter(x => x.url && x.title);
}
async function crossrefSearch(q, limit) {
  const j = await fetchJson('https://api.crossref.org/works?query.bibliographic=' + encodeURIComponent(q) + '&rows=' + Math.min(parseInt(limit, 10) || 10, 100) + '&select=title,URL,author,published,DOI&mailto=quantrexa.info@gamil.com', { timeout: 4000 });
  return (((j.message || {}).items) || []).map(it => {
    const a0 = (it.author || [])[0] || {};
    const yr = it.published && it.published['date-parts'] && it.published['date-parts'][0] && it.published['date-parts'][0][0];
    return {
      title: (it.title && it.title[0]) || '',
      url: it.URL || '',
      snippet: [[a0.given, a0.family].filter(Boolean).join(' '), yr ? ('Published ' + yr) : '', it.DOI ? ('DOI ' + it.DOI) : ''].filter(Boolean).join(' · '),
      source: 'crossref.org', kind: 'paper'
    };
  }).filter(x => x.url && x.title);
}
async function arxivSearch(q, limit) {
  const xml = await fetchText('https://export.arxiv.org/api/query?search_query=all:%22' + encodeURIComponent(q) + '%22&start=0&max_results=' + Math.min(parseInt(limit, 10) || 10, 30) + '&sortBy=relevance', { timeout: 4500, accept: 'application/atom+xml,text/xml,*/*' });
  const out = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const blk = m[1];
    const get = (tag) => { const mm = blk.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return mm ? stripTags(mm[1]) : ''; };
    const idM = blk.match(/<id>([^<]+)<\/id>/);
    const id = idM ? idM[1].trim().replace(/^http:/, 'https:') : '';
    const yr = (get('published') || '').slice(0, 4);
    if (id && get('title')) out.push({ title: get('title'), url: id, snippet: [yr ? ('arXiv ' + yr) : 'arXiv paper', get('summary').slice(0, 220)].filter(Boolean).join(' · '), source: 'arxiv.org', kind: 'paper' });
  }
  return out;
}
async function googleBooksSearch(q, limit) {
  const j = await fetchJson('https://www.googleapis.com/books/v1/volumes?q=' + encodeURIComponent(q) + '&maxResults=' + Math.min(parseInt(limit, 10) || 10, 40), { timeout: 4000 });
  return (j.items || []).map(it => {
    const v = it.volumeInfo || {};
    return {
      title: v.title || '',
      url: v.infoLink || v.previewLink || '',
      snippet: [v.authors ? ('by ' + v.authors.join(', ')) : '', v.publishedDate ? ('Published ' + String(v.publishedDate).slice(0, 4)) : '', stripTags(v.description || '').slice(0, 200)].filter(Boolean).join(' · '),
      source: 'books.google.com', kind: 'book',
      thumbnail: v.imageLinks && v.imageLinks.thumbnail ? v.imageLinks.thumbnail.replace(/^http:/, 'https:') : undefined
    };
  }).filter(x => x.url && x.title);
}
async function archiveTextsSearch(q, limit) {
  const u = 'https://archive.org/advancedsearch.php?q=' + encodeURIComponent('(' + q + ') AND mediatype:(texts)') +
    '&fl[]=identifier,title,description,creator&rows=' + Math.min(parseInt(limit, 10) || 10, 50) + '&page=1&output=json';
  const j = await fetchJson(u, { timeout: 4000 });
  return (((j.response || {}).docs) || []).map(d => ({
    title: d.title || q,
    url: 'https://archive.org/details/' + d.identifier,
    snippet: [d.creator ? ('by ' + d.creator) : '', String(d.description || '').replace(/<[^>]+>/g, ' ').slice(0, 220)].filter(Boolean).join(' · '),
    source: 'archive.org', kind: 'document',
    thumbnail: 'https://archive.org/services/img/' + d.identifier
  }));
}
async function itunesSearch(q) {
  const medias = [['music', 'audio'], ['podcast', 'podcast'], ['movie', 'movie']];
  const settled = await Promise.allSettled(medias.map(([media]) =>
    fetchJson('https://itunes.apple.com/search?term=' + encodeURIComponent(q) + '&media=' + media + '&limit=6&country=IN', { timeout: 3500 })));
  const out = [];
  settled.forEach((st, mi) => {
    if (st.status !== 'fulfilled') return;
    const kind = medias[mi][1];
    ((st.value || {}).results || []).forEach(r => {
      const thumb = String(r.artworkUrl100 || '').replace('100x100bb', '300x300bb') || undefined;
      if (kind === 'audio') out.push({ title: [r.trackName, r.artistName].filter(Boolean).join(' — '), url: r.trackViewUrl || r.collectionViewUrl || '', snippet: [r.artistName, r.collectionName, r.primaryGenreName].filter(Boolean).join(' · '), source: 'music.apple.com', kind: 'audio', thumbnail: thumb });
      else if (kind === 'podcast') out.push({ title: r.collectionName || r.trackName || '', url: r.collectionViewUrl || r.trackViewUrl || '', snippet: [r.artistName, (r.genres || []).join(', ')].filter(Boolean).join(' · '), source: 'podcasts.apple.com', kind: 'podcast', thumbnail: thumb });
      else out.push({ title: r.trackName || '', url: r.trackViewUrl || '', snippet: [r.primaryGenreName, r.artistName].filter(Boolean).join(' · ') + ' ' + stripTags(r.longDescription || '').slice(0, 160), source: 'tv.apple.com', kind: 'movie', thumbnail: thumb });
    });
  });
  return out.filter(x => x.url && x.title);
}

// optional paid/premium engines (only run when keys present)
async function paidWebSearch(q, limit) {
  const out = [];
  const gKey = process.env.GOOGLE_CSE_KEY, gId = process.env.GOOGLE_CSE_ID;
  if (gKey && gId) {
    const j = await fetchJson('https://www.googleapis.com/customsearch/v1?key=' + encodeURIComponent(gKey) + '&cx=' + encodeURIComponent(gId) + '&q=' + encodeURIComponent(q) + '&num=' + Math.min(limit, 10), { timeout: 4000 });
    (j.items || []).forEach(it => out.push({ title: it.title, url: it.link, snippet: it.snippet || '', source: it.displayLink || domainFromUrl(it.link), kind: 'web' }));
  }
  const serper = process.env.SERPER_API_KEY;
  if (serper) {
    const r = await fetch('https://google.serper.dev/search', { method: 'POST', timeout: 4000, headers: { 'X-API-KEY': serper, 'Content-Type': 'application/json' }, body: JSON.stringify({ q, num: limit }) });
    const j = await r.json();
    (j.organic || []).forEach(it => out.push({ title: it.title, url: it.link, snippet: it.snippet || '', source: it.source || domainFromUrl(it.link), kind: 'web' }));
  }
  const brave = process.env.BRAVE_SEARCH_API_KEY;
  if (brave) {
    const j = await fetchJson('https://api.search.brave.com/res/v1/web/search?q=' + encodeURIComponent(q) + '&count=' + limit, { timeout: 4000, headers: { 'X-Subscription-Token': brave } });
    ((j.web || {}).results || []).forEach(it => out.push({ title: it.title, url: it.url, snippet: it.description || '', source: domainFromUrl(it.url), kind: 'web' }));
  }
  const tavily = process.env.TAVILY_API_KEY;
  if (tavily) {
    const r = await fetch('https://api.tavily.com/search', { method: 'POST', timeout: 5000, headers: { 'Authorization': 'Bearer ' + tavily, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q, max_results: limit, search_depth: 'basic' }) });
    const j = await r.json();
    (j.results || []).forEach(it => out.push({ title: it.title, url: it.url, snippet: String(it.content || '').slice(0, 300), source: domainFromUrl(it.url), kind: 'web' }));
  }
  return out;
}
function hasPaidWeb() { return !!(process.env.GOOGLE_CSE_KEY || process.env.SERPER_API_KEY || process.env.BRAVE_SEARCH_API_KEY || process.env.TAVILY_API_KEY); }

// ---------------------------------------------------------------- web search
// Pool architecture: one search builds a big merged pool (up to ~300 unique
// results from ~18 services) and caches it; the API then serves slices of
// it, so "Load more" is instant and one query yields hazaron-style depth.
const poolInflight = new Map();
async function getPool(key, builder) {
  const hit = cacheGet(key);
  if (hit) return { ...hit, cached: true };
  if (poolInflight.has(key)) { const r = await poolInflight.get(key); return { ...r, cached: true }; }
  const prom = builder();
  poolInflight.set(key, prom);
  try {
    const data = await prom;
    if (data && data.pool && data.pool.length >= (data.minCache || 8)) cacheSet(key, data);
    return data;
  } finally { poolInflight.delete(key); }
}
function slicePage(poolData, q, limit, offset, emptyMsg) {
  const lim = Math.max(3, Math.min(parseInt(limit, 10) || 30, 100));
  const off = Math.max(0, Math.min(parseInt(offset, 10) || 0, 2000));
  const total = poolData.pool.length;
  const results = poolData.pool.slice(off, off + lim).map((r, i) => ({ ...r, position: off + i + 1 }));
  return {
    query: q, results, provider: 'qsearch',
    sourcesUsed: poolData.sourcesUsed || [], timeMs: poolData.timeMs || 0, cached: !!poolData.cached,
    total, offset: off, limit: lim, hasMore: off + lim < total,
    ...(results.length ? {} : { error: off > 0 ? 'No more results.' : emptyMsg })
  };
}

function cleanEngineQuery(q) {
  const stop = new Set(['kya', 'hai', 'kitna', 'kitne', 'kitni', 'ka', 'ki', 'ke', 'batao', 'search', 'karke', 'karo', 'please', 'mujhe', 'muje', 'chahiye', 'kaise', 'hota', 'hoti', 'hain', 'mein', 'me', 'se', 'par', 'aur']);
  const cleaned = String(q).split(/\s+/).filter(w => !stop.has(w.toLowerCase().replace(/[?.,]$/, ''))).join(' ').replace(/\?/g, '').replace(/\s+/g, ' ').trim();
  return cleaned.length >= 3 ? cleaned : q;
}
async function buildWebPool(q) {
  const t0 = Date.now();
  const qq = cleanEngineQuery(q);
  const ql = qq.toLowerCase();
  const academic = /\b(paper|papers|research|study|studies|journal|arxiv|thesis|doi|scholar|citation|literature|review paper)\b/.test(ql);
  const media = /\b(song|songs|music|movie|movies|film|album|podcast|artist|singer|band|track|trailer)\b/.test(ql);
  const tasks = [
    { name: 'Bing', weight: 2.2, fn: async () => { let r = await bingWeb(qq, 30); if (!r.length) r = await bingWeb(qq, 30); return r; } },
    { name: 'DuckDuckGo', weight: 2.6, fn: () => ddgLite(qq, 60) },
    { name: 'DuckDuckGo HTML', weight: 2.4, fn: () => ddgHtml(qq, 40) },
    { name: 'Naver', weight: 3.2, fn: () => naverSearch(qq, 22) },
    { name: 'Marginalia', weight: 2.2, fn: () => marginaliaSearch(qq, 25) },
    { name: 'Wikipedia', weight: 1.7, fn: () => wikipediaSearch(q, 30) },
    { name: 'Wikidata', weight: 1, fn: () => wikidataSearch(q, 20) },
    { name: 'GitHub', weight: 0.9, fn: () => githubSearch(q, 15) },
    { name: 'GitLab', weight: 0.7, fn: () => gitlabSearch(q, 15) },
    { name: 'Hacker News', weight: 0.9, fn: () => hnSearch(q, 15) },
    { name: 'Stack Overflow', weight: 0.8, fn: () => stackSearch(q, 15) },
    { name: 'Open Library', weight: academic ? 1.0 : 0.45, fn: () => openLibrarySearch(q, 10) },
    { name: 'OpenAlex Papers', weight: academic ? 1.6 : 0.22, fn: () => openAlexSearch(q, 10) },
    { name: 'Crossref Papers', weight: academic ? 1.6 : 0.22, fn: () => crossrefSearch(q, 10) },
    { name: 'arXiv Papers', weight: academic ? 1.6 : 0.18, fn: () => arxivSearch(q, 10) },
    { name: 'Google Books', weight: academic ? 1.1 : 0.5, fn: () => googleBooksSearch(q, 10) },
    { name: 'Internet Archive Texts', weight: academic ? 1.0 : 0.5, fn: () => archiveTextsSearch(q, 10) },
    { name: 'iTunes Music/Podcast/Movie', weight: media ? 1.5 : 0.28, fn: () => itunesSearch(q) },
    { name: 'DDG Instant', weight: 1, fn: () => ddgInstant(q) }
  ];
  if (hasPaidWeb()) tasks.unshift({ name: 'Premium Search', weight: 3.4, fn: () => paidWebSearch(q, 30) });
  tasks.push({ name: 'SearXNG (self)', weight: 2.2, fn: () => searxngSearch(q, 60) });

  const settled = await settleByDeadline(tasks, FAST_DEADLINE_MS);
  const { state } = settled;
  let sourcesUsed = settled.sourcesUsed;
  let pool = mergeRanked(state, q, 300);

  const nonWiki = () => pool.filter(r => r.kind !== 'encyclopedia').length;
  const generalCount = () => state.filter(s2 => ['Bing', 'DuckDuckGo', 'DuckDuckGo HTML', 'Naver', 'Marginalia', 'SearXNG (self)'].includes(s2.name)).reduce((acc, s2) => acc + ((s2.items || []).length), 0);
  if (pool.length < 12 || nonWiki() < 5 || generalCount() < 15) {
    // Give the slower general engines (Naver especially) a real chance: when
    // Bing/DDG are blocked from this host, Naver is the main quality source.
    sourcesUsed = await settled.waitMore(3400);
    pool = mergeRanked(state, q, 300);
  }
  if (pool.length < 12 || nonWiki() < 5 || generalCount() < 8) {
    try {
      const newsItems = await googleNewsRss(q, 80);
      if (newsItems.length) {
        pool = mergeRanked([...state, { name: 'Google News', weight: 1.6, items: newsItems }], q, 300);
        if (!sourcesUsed.includes('Google News')) sourcesUsed = [...sourcesUsed, 'Google News'];
      }
    } catch (e) { /* supplement is best-effort */ }
  }
  if (!pool.length) {
    try { pool = mergeRanked([{ name: 'Wikipedia', weight: 1, items: await wikipediaSearch(q, 30) }], q, 300); }
    catch (e) { pool = []; }
  }
  return { pool, sourcesUsed, timeMs: Date.now() - t0, minCache: 10 };
}
async function webSearch(query, limit = 30, offset = 0) {
  const q = String(query || '').trim();
  const lim = Math.max(3, Math.min(parseInt(limit, 10) || 30, 100));
  const off = Math.max(0, Math.min(parseInt(offset, 10) || 0, 2000));
  if (!q) return { query: q, results: [], provider: 'qsearch', sourcesUsed: [], timeMs: 0, total: 0, offset: off, limit: lim, hasMore: false };
  const pooled = await getPool('pool:web:' + q.toLowerCase(), () => buildWebPool(q));
  return slicePage(pooled, q, lim, off, 'No results found. Try another query.');
}

// ------------------------------------------------------------------- images
async function bingImages(q, limit) {
  const html = await fetchText('https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&count=' + Math.min(limit + 10, 100) + '&setlang=en-IN&cc=IN', { timeout: 4000 });
  const out = [];
  for (const m of html.matchAll(/class="iusc"[^>]*\sm="([^"]+)"/g)) {
    try {
      const meta = JSON.parse(decodeHtml(m[1]));
      if (meta.murl) out.push({
        title: meta.t || q, url: meta.purl || meta.murl,
        thumbnail: meta.turl || meta.murl, image: meta.murl,
        source: domainFromUrl(meta.purl || meta.murl) || 'Bing Images', kind: 'image'
      });
    } catch (e) { /* skip bad meta */ }
    if (out.length >= limit + 6) break;
  }
  return relevanceGuard(out, q, ['title', 'url', 'source']);
}
async function openverseImages(q, limit) {
  const pageSize = 20;
  const pages = Math.max(1, Math.min(Math.ceil((parseInt(limit, 10) || 20) / pageSize), 6));
  const settled = await Promise.allSettled(Array.from({ length: pages }, (_, i) =>
    fetchJson('https://api.openverse.org/v1/images/?q=' + encodeURIComponent(q) + '&page_size=' + pageSize + '&page=' + (i + 1) + '&fields=title,url,foreign_landing_url,thumbnail,creator,license,provider', { timeout: 4000 })));
  const out = [];
  settled.forEach(st => {
    if (st.status !== 'fulfilled') return;
    ((st.value || {}).results || []).forEach(r => out.push({
      title: r.title || q, url: r.foreign_landing_url || r.url,
      thumbnail: r.thumbnail || r.url, image: r.url,
      source: r.provider || r.source || 'Openverse', author: r.creator || '', kind: 'image'
    }));
  });
  return out.filter(x => x.image);
}
async function commonsImages(q, limit) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(q + ' filetype:bitmap') +
    '&gsrnamespace=6&gsrlimit=' + limit + '&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=500&format=json&formatversion=2';
  const j = await fetchJson(u, { timeout: 4000 });
  const pages = ((j.query || {}).pages || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.filter(p => p.imageinfo && p.imageinfo[0]).map(p => {
    const info = p.imageinfo[0];
    return {
      title: String(p.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
      url: info.descriptionurl || info.url, thumbnail: info.thumburl || info.url, image: info.url,
      width: info.width, height: info.height, source: 'Wikimedia Commons', kind: 'image'
    };
  });
}
async function nasaImages(q, limit) {
  const j = await fetchJson('https://images-api.nasa.gov/search?q=' + encodeURIComponent(q) + '&media_type=image&page_size=' + Math.min(limit, 100), { timeout: 4000 });
  const items = (((j.collection || {}).items) || []);
  return items.map(it => {
    const d = (it.data || [])[0] || {};
    const thumb = it.links && it.links[0] && it.links[0].href;
    const page = d.nasa_id ? ('https://images.nasa.gov/details/' + d.nasa_id) : it.href;
    return { title: d.title || q, url: page, thumbnail: thumb || '', image: thumb || '', source: 'NASA', author: d.center || '', kind: 'image' };
  }).filter(x => x.image);
}
async function pexelsImages(q, limit, key) {
  const j = await fetchJson('https://api.pexels.com/v1/search?query=' + encodeURIComponent(q) + '&per_page=' + limit, { timeout: 4000, headers: { Authorization: key } });
  return (j.photos || []).map(p => ({ title: p.alt || q, url: p.url, thumbnail: p.src && p.src.medium, image: p.src && p.src.large2x, width: p.width, height: p.height, source: 'Pexels', author: p.photographer, kind: 'image' }));
}
async function pixabayImages(q, limit, key) {
  const j = await fetchJson('https://pixabay.com/api/?key=' + encodeURIComponent(key) + '&q=' + encodeURIComponent(q) + '&image_type=photo&per_page=' + limit, { timeout: 4000 });
  return (j.hits || []).map(h => ({ title: h.tags || q, url: h.pageURL, thumbnail: h.webformatURL, image: h.largeImageURL || h.webformatURL, width: h.imageWidth, height: h.imageHeight, source: 'Pixabay', author: h.user, kind: 'image' }));
}
async function buildImagePool(q) {
  const t0 = Date.now();
  const tasks = [
    { name: 'Bing Images', weight: 3, fn: async () => { let r = await bingImages(q, 100); if (!r.length) r = await bingImages(q, 100); return r; } },
    { name: 'Openverse', weight: 2, fn: () => openverseImages(q, 100) },
    { name: 'Wikimedia Commons', weight: 1.5, fn: () => commonsImages(q, 80) },
    { name: 'NASA', weight: 1, fn: () => nasaImages(q, 60) }
  ];
  if (process.env.PEXELS_API_KEY) tasks.unshift({ name: 'Pexels', weight: 3, fn: () => pexelsImages(q, 80, process.env.PEXELS_API_KEY) });
  if (process.env.PIXABAY_API_KEY) tasks.unshift({ name: 'Pixabay', weight: 2.6, fn: () => pixabayImages(q, 80, process.env.PIXABAY_API_KEY) });
  const settled = await settleByDeadline(tasks, FAST_DEADLINE_MS);
  const { state } = settled;
  let sourcesUsed = settled.sourcesUsed;
  const dedupePool = () => {
    const seen = new Set(); const merged = [];
    const ranked = mergeRanked(state.map(s => ({ ...s, items: (s.items || []).map(x => ({ ...x, url: x.image || x.url })) })), q, 300);
    for (const r of ranked) {
      const k = urlKey(r.image || r.url);
      if (seen.has(k)) continue;
      seen.add(k); merged.push(r);
      if (merged.length >= 200) break;
    }
    return merged;
  };
  let pool = dedupePool();
  if (pool.length < 10) { sourcesUsed = await settled.waitMore(2000); pool = dedupePool(); }
  return { pool, sourcesUsed, timeMs: Date.now() - t0, minCache: 10 };
}
async function imageSearch(query, limit = 40, offset = 0) {
  const q = String(query || '').trim();
  const lim = Math.max(3, Math.min(parseInt(limit, 10) || 40, 100));
  const off = Math.max(0, Math.min(parseInt(offset, 10) || 0, 2000));
  if (!q) return { query: q, results: [], provider: 'qsearch', sourcesUsed: [], timeMs: 0, total: 0, offset: off, limit: lim, hasMore: false };
  const pooled = await getPool('pool:images:' + q.toLowerCase(), () => buildImagePool(q));
  return slicePage(pooled, q, lim, off, 'No images found. Try another query.');
}

// ------------------------------------------------------------------- videos
async function ddgVideosSearch(q, limit) {
  const home = await fetchTextFull('https://duckduckgo.com/?q=' + encodeURIComponent(q) + '&ia=videos', { timeout: 5000 });
  const vqd = (home.text.match(/vqd=['"]([^'"]+)['"]/) || [])[1];
  if (!vqd) return [];
  const cookie = home.setCookie || (await getDdgCookie());
  const j = await fetchJson('https://duckduckgo.com/v.js?o=json&q=' + encodeURIComponent(q) + '&vqd=' + encodeURIComponent(vqd) + '&p=1', {
    timeout: 5000, ua: BROWSER_UA,
    headers: { 'Referer': 'https://duckduckgo.com/?q=' + encodeURIComponent(q) + '&ia=videos', ...(cookie ? { Cookie: cookie } : {}) }
  });
  const parseDur = (d) => {
    if (typeof d === 'number') return d;
    const m = String(d || '').match(/^(?:(\d+):)?(\d+):(\d{2})$/);
    if (m) return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]);
    const m2 = String(d || '').match(/(\d+):(\d{2})/);
    return m2 ? (+m2[1]) * 60 + (+m2[2]) : null;
  };
  const out = (j.results || []).slice(0, Math.min(parseInt(limit, 10) || 30, 50)).map(x => ({
    title: x.title || '',
    url: x.content || '',
    thumbnail: (x.images && x.images.large) || (x.images && x.images.medium) || x.thumbnail || '',
    video: x.content || '',
    duration: parseDur(x.duration),
    snippet: String(x.description || '').slice(0, 240),
    source: domainFromUrl(x.content) || 'DuckDuckGo Videos',
    author: (x.publisher && x.publisher.name) || x.uploader || '',
    kind: 'video'
  })).filter(x => x.url && x.title);
  return relevanceGuard(out, q, ['title', 'snippet', 'url'], 1);
}
async function bingVideos(q, limit) {
  const html = await fetchText('https://www.bing.com/videos/search?q=' + encodeURIComponent(q) + '&count=' + Math.min(limit + 10, 80) + '&setlang=en-IN&cc=IN', { timeout: 4500 });
  const out = [];
  for (const m of html.matchAll(/class="mc_vtvc[^"]*"[^>]*\smmeta="([^"]+)"/g)) {
    try {
      const meta = JSON.parse(decodeHtml(m[1]));
      if (!meta.murl) continue;
      const after = html.slice(m.index, m.index + 3500);
      const aria = (after.match(/aria-label="([^"]+)"/) || [])[1] || '';
      const ariaDec = decodeHtml(aria);
      let title = ariaDec.split(' from ')[0].trim();
      let duration = null, author = '';
      const dm = ariaDec.match(/Duration:\s*([^·.]+)/i);
      if (dm) {
        const mins = (dm[1].match(/(\d+)\s*min/) || [])[1];
        const secs = (dm[1].match(/(\d+)\s*sec/) || [])[1];
        duration = (parseInt(mins || '0', 10) * 60) + parseInt(secs || '0', 10) || null;
      }
      const am = ariaDec.match(/uploaded by ([^·]+)/i);
      if (am) author = am[1].trim();
      if (!title) title = q;
      out.push({ title, url: meta.murl, thumbnail: meta.turl || '', video: meta.murl, duration, source: domainFromUrl(meta.murl) || 'Bing Videos', author, kind: 'video' });
    } catch (e) { /* skip */ }
    if (out.length >= limit + 6) break;
  }
  return relevanceGuard(out, q, ['title', 'author', 'url']);
}
async function pipedVideos(q, limit) {
  const bases = String(process.env.PIPED_INSTANCES || 'https://api.piped.private.coffee').split(',').map(x => x.trim().replace(/\/$/, '')).filter(Boolean);
  const { state } = await settleByDeadline(bases.slice(0, 3).map(base => ({
    name: 'piped', weight: 3,
    fn: async () => {
      const j = await fetchJson(base + '/search?q=' + encodeURIComponent(q) + '&filter=videos', { timeout: 5000 });
      return (j.items || []).filter(x => x.url).slice(0, limit).map(x => {
        const vid = (String(x.url || '').match(/[?&]v=([\w-]{6,})/) || [])[1] || '';
        const watch = vid ? ('https://www.youtube.com/watch?v=' + vid) : x.url;
        return {
          title: x.title || q, url: watch,
          thumbnail: vid ? ('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg') : (x.thumbnail || ''),
          video: watch, duration: x.duration || null,
          snippet: String(x.shortDescription || '').slice(0, 200),
          source: 'YouTube', author: x.uploaderName || '', kind: 'video'
        };
      }).filter(x => x.title && x.url);
    }
  })), 5000);
  for (const st of state) if (st.items && st.items.length) return st.items;
  return [];
}
async function dailymotionVideos(q, limit) {
  const j = await fetchJson('https://api.dailymotion.com/videos?search=' + encodeURIComponent(q) + '&limit=' + Math.min(limit, 100) + '&fields=id,title,url,duration,thumbnail_url,channel.name', { timeout: 4000 });
  return (j.list || []).map(v => ({
    title: v.title || q,
    url: v.url || ('https://www.dailymotion.com/video/' + v.id),
    thumbnail: v.thumbnail_url || '', video: v.url || '',
    duration: v.duration || null,
    source: 'Dailymotion', author: (v.channel && v.channel.name) || '', kind: 'video'
  })).filter(x => x.title && x.url);
}
async function archiveVideos(q, limit) {
  const u = 'https://archive.org/advancedsearch.php?q=' + encodeURIComponent('(' + q + ') AND mediatype:(movies)') +
    '&fl[]=identifier,title,description&rows=' + Math.min(limit, 50) + '&page=1&output=json';
  const j = await fetchJson(u, { timeout: 3500 });
  return (((j.response || {}).docs) || []).map(d => ({
    title: d.title || q,
    url: 'https://archive.org/details/' + d.identifier,
    thumbnail: 'https://archive.org/services/img/' + d.identifier,
    video: 'https://archive.org/details/' + d.identifier,
    snippet: String(d.description || '').replace(/<[^>]+>/g, ' ').slice(0, 240),
    source: 'archive.org', kind: 'video'
  }));
}
async function commonsVideos(q, limit) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(q + ' filetype:video') +
    '&gsrnamespace=6&gsrlimit=' + Math.min(limit, 50) + '&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=480&format=json&formatversion=2';
  const j = await fetchJson(u, { timeout: 4000 });
  const pages = ((j.query || {}).pages || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.filter(p => p.imageinfo && p.imageinfo[0]).map(p => {
    const info = p.imageinfo[0];
    return {
      title: String(p.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
      url: info.descriptionurl || info.url, thumbnail: info.thumburl || '', video: info.url,
      width: info.width, height: info.height, source: 'Wikimedia Commons', kind: 'video'
    };
  });
}
async function pexelsVideos(q, limit, key) {
  const j = await fetchJson('https://api.pexels.com/videos/search?query=' + encodeURIComponent(q) + '&per_page=' + limit, { timeout: 4000, headers: { Authorization: key } });
  return (j.videos || []).map(v => {
    const file = (v.video_files || []).find(f => f.quality === 'sd') || (v.video_files || [])[0] || {};
    return { title: (v.url.split('/').pop().replace(/-\d+$/, '').replace(/-/g, ' ') || q), url: v.url, thumbnail: v.image, video: file.link, duration: v.duration, width: v.width, height: v.height, source: 'Pexels', author: v.user && v.user.name, kind: 'video' };
  });
}
async function pixabayVideos(q, limit, key) {
  const j = await fetchJson('https://pixabay.com/api/videos/?key=' + encodeURIComponent(key) + '&q=' + encodeURIComponent(q) + '&per_page=' + limit, { timeout: 4000 });
  return (j.hits || []).map(h => ({ title: h.tags || q, url: h.pageURL, thumbnail: 'https://i.vimeocdn.com/video/' + h.picture_id + '_640x360.jpg', video: (h.videos && h.videos.medium && h.videos.medium.url) || '', duration: h.duration, source: 'Pixabay', author: h.user, kind: 'video' }));
}
async function buildVideoPool(q) {
  const t0 = Date.now();
  const tasks = [
    { name: 'YouTube', weight: 3, fn: () => pipedVideos(q, 60) },
    { name: 'DuckDuckGo Videos', weight: 2.8, fn: () => ddgVideosSearch(q, 50) },
    { name: 'Bing Videos', weight: 2.4, fn: async () => { let r = await bingVideos(q, 80); if (!r.length) r = await bingVideos(q, 80); return r; } },
    { name: 'Dailymotion', weight: 1.8, fn: () => dailymotionVideos(q, 80) },
    { name: 'Internet Archive', weight: 1.4, fn: () => archiveVideos(q, 50) },
    { name: 'Wikimedia Commons', weight: 1.1, fn: () => commonsVideos(q, 50) }
  ];
  if (process.env.PEXELS_API_KEY) tasks.unshift({ name: 'Pexels', weight: 3, fn: () => pexelsVideos(q, 80, process.env.PEXELS_API_KEY) });
  if (process.env.PIXABAY_API_KEY) tasks.unshift({ name: 'Pixabay', weight: 2.6, fn: () => pixabayVideos(q, 80, process.env.PIXABAY_API_KEY) });
  const settled = await settleByDeadline(tasks, 5000);
  const { state } = settled;
  let sourcesUsed = settled.sourcesUsed;
  let pool = mergeRanked(state, q, 200);
  if (pool.length < 8) { sourcesUsed = await settled.waitMore(2000); pool = mergeRanked(state, q, 200); }
  return { pool, sourcesUsed, timeMs: Date.now() - t0, minCache: 8 };
}
async function videoSearch(query, limit = 24, offset = 0) {
  const q = String(query || '').trim();
  const lim = Math.max(3, Math.min(parseInt(limit, 10) || 24, 100));
  const off = Math.max(0, Math.min(parseInt(offset, 10) || 0, 2000));
  if (!q) return { query: q, results: [], provider: 'qsearch', sourcesUsed: [], timeMs: 0, total: 0, offset: off, limit: lim, hasMore: false };
  const pooled = await getPool('pool:videos:' + q.toLowerCase(), () => buildVideoPool(q));
  return slicePage(pooled, q, lim, off, 'No videos found. Try another query.');
}

// --------------------------------------------------------------------- news
function parseGdeltDate(s) {
  // 20261213T120000Z
  const m = String(s || '').match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return isNaN(d) ? null : d.toISOString();
}
async function googleNewsRss(q, limit) {
  const url = 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-IN&gl=IN&ceid=IN:en';
  const xml = await fetchText(url, { timeout: 4500, accept: 'application/rss+xml,text/xml,*/*' });
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
  const out = [];
  for (const m of items) {
    const blk = m[1];
    const get = (tag) => { const mm = blk.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return mm ? decodeHtml(mm[1].replace(/<!\[CDATA\[|\]\]>/g, '')) : ''; };
    let title = get('title');
    let source = '';
    const srcM = blk.match(/<source[^>]*>([\s\S]*?)<\/source>/);
    if (srcM) source = decodeHtml(srcM[1]);
    const di = title.lastIndexOf(' - ');
    if (di > 8) { if (!source) source = title.slice(di + 3).trim(); title = title.slice(0, di).trim(); }
    const link = get('link');
    const pub = get('pubDate');
    const desc = get('description');
    const thumbM = blk.match(/<media:thumbnail[^>]*url="([^"]+)"/) || blk.match(/<media:content[^>]*url="([^"]+)"[^>]*medium="image"/);
    const thumb = thumbM ? thumbM[1] : undefined;
    if (title && link) out.push({
      title, url: link, snippet: desc.slice(0, 280), thumbnail: thumb,
      source: source || domainFromUrl(link) || 'Google News',
      publishedAt: pub ? (isNaN(new Date(pub)) ? null : new Date(pub).toISOString()) : null,
      kind: 'news'
    });
    if (out.length >= limit + 6) break;
  }
  return out;
}
async function gdeltNews(q, limit) {
  const j = await fetchJson('https://api.gdeltproject.org/api/v2/doc/doc?query=' + encodeURIComponent('"' + q.replace(/"/g, '') + '"') + '&mode=ArtList&maxrecords=' + Math.min(limit, 15) + '&format=json&timespan=7d&sort=DateDesc', { timeout: 4500 });
  return (j.articles || []).map(a => ({
    title: a.title || '', url: a.url, snippet: '',
    thumbnail: a.socialimage || undefined,
    source: a.domain || domainFromUrl(a.url) || 'GDELT',
    publishedAt: parseGdeltDate(a.seendate), kind: 'news'
  })).filter(x => x.title && x.url);
}
async function serperNews(q, limit) {
  const r = await fetch('https://google.serper.dev/news', { method: 'POST', timeout: 4000, headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ q, num: limit }) });
  const j = await r.json();
  return (j.news || []).map(it => ({ title: it.title, url: it.link, snippet: it.snippet || '', source: it.source || domainFromUrl(it.link), publishedAt: it.date || null, kind: 'news' }));
}
async function buildNewsPool(q) {
  const t0 = Date.now();
  const lim = 100;
  const tasks = [
    { name: 'Google News', weight: 3, fn: () => googleNewsRss(q, lim) },
    { name: 'Hacker News', weight: 1, fn: () => hnSearch(q, 20).then(xs => xs.map(x => ({ ...x, kind: 'news' }))) }
  ];
  if (process.env.SERPER_API_KEY) tasks.unshift({ name: 'Serper News', weight: 3.2, fn: () => serperNews(q, 50) });
  const settled = await settleByDeadline(tasks, 4000);
  const { state } = settled;
  let sourcesUsed = settled.sourcesUsed;
  let pool = mergeRanked(state, q, 180);
  if (!pool.length) {
    try { pool = mergeRanked([{ name: 'Wikipedia', weight: 1, items: (await wikipediaSearch(q, 20)).map(x => ({ ...x, kind: 'news' })) }], q, 180); }
    catch (e) { pool = []; }
  }
  return { pool, sourcesUsed, timeMs: Date.now() - t0, minCache: 5 };
}
async function newsSearch(query, limit = 20, offset = 0) {
  const q = String(query || 'top news').trim();
  const lim = Math.max(3, Math.min(parseInt(limit, 10) || 20, 100));
  const off = Math.max(0, Math.min(parseInt(offset, 10) || 0, 2000));
  const pooled = await getPool('pool:news:' + q.toLowerCase(), () => buildNewsPool(q));
  return slicePage(pooled, q, lim, off, 'News unavailable right now. Try again.');
}

// ------------------------------------------------------------------ suggest
async function suggest(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const wrap = async (fn) => { try { return await fn(); } catch (e) { return []; } };
  const [google, ddg, wiki] = await Promise.all([
    wrap(async () => {
      const j = await fetchJson('https://suggestqueries.google.com/complete/search?client=firefox&q=' + encodeURIComponent(q), { timeout: 2500 });
      return Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
    }),
    wrap(async () => {
      const j = await fetchJson('https://duckduckgo.com/ac/?q=' + encodeURIComponent(q) + '&type=list', { timeout: 2500 });
      return Array.isArray(j) ? j.map(x => x.phrase).filter(Boolean) : [];
    }),
    wrap(async () => {
      const j = await fetchJson('https://en.wikipedia.org/w/api.php?action=opensearch&search=' + encodeURIComponent(q) + '&limit=5&namespace=0&format=json', { timeout: 2500 });
      return Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
    })
  ]);
  const seen = new Set(); const out = [];
  for (const s of [...google, ...ddg, ...wiki]) {
    const k = String(s).toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(s); }
    if (out.length >= 8) break;
  }
  return out;
}

// ------------------------------------------------------------- page reading
function isSafePublicUrl(u) {
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol)) return false;
    const h = x.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|^0\./.test(h)) return false;
    if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') && h.includes(':') || h.startsWith('fd') && h.includes(':')) return false;
    return true;
  } catch (e) { return false; }
}

async function readPageText(rawUrl, timeoutMs = 9000) {
  const url = String(rawUrl || '').trim();
  if (!isSafePublicUrl(url)) throw new Error('Unsafe or invalid URL');
  const r = await fetch(url, {
    timeout: timeoutMs,
    headers: { 'User-Agent': BROWSER_UA, 'Accept': 'text/html,application/xhtml+xml,text/plain,*/*' }
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const ctype = String(r.headers.get('content-type') || '').toLowerCase();
  if (ctype.includes('pdf') || ctype.includes('image/') || ctype.includes('video/')) {
    return { url, title: '', text: '', description: '', links: [], skipped: ctype };
  }
  let html = await r.text();
  if (html.length > 2000000) html = html.slice(0, 2000000);

  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? decodeHtml(titleM[1]) : '';
  const descM = html.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']*)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i);
  const description = descM ? decodeHtml(descM[1]) : '';

  // main content region preference: Wikipedia content > article > main > body
  let region = html;
  const mwIdx = html.indexOf('id="mw-content-text"');
  if (mwIdx >= 0) {
    const catIdx = html.indexOf('id="catlinks"', mwIdx);
    region = html.slice(mwIdx, catIdx > mwIdx ? catIdx : mwIdx + 600000);
  }
  const candidates = [];
  for (const tag of ['article', 'main']) {
    for (const m of html.matchAll(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'gi'))) candidates.push(m[1]);
  }
  if (candidates.length) region = candidates.sort((a, b) => b.length - a.length)[0];
  else { const bm = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i); if (bm) region = bm[1]; }

  // collect outbound links (for deep research level-2) before stripping
  const links = [];
  for (const m of region.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const abs = new URL(decodeHtml(m[1]), url).href;
      const txt = decodeHtml(m[2]);
      if (isSafePublicUrl(abs) && txt.length >= 12) links.push({ url: abs, title: txt.slice(0, 160) });
    } catch (e) { /* skip */ }
    if (links.length >= 60) break;
  }

  let text = region
    .replace(/<(header|nav|aside|footer|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  text = decodeHtml(text.replace(/\n+/g, '\n'));
  const lines = text.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length >= 30 && !/^\d+\s+languages\b/i.test(s) && !/^(toggle|table of contents|contents)$/i.test(s));
  const joined = (lines.length ? lines.join('\n') : text.replace(/\s+/g, ' ').trim());
  return { url, title, text: joined.slice(0, 16000), description, links };
}

function bestChunks(text, query, maxChars) {
  const terms = String(query || '').toLowerCase().split(/[^a-z0-9À-ÿ]+/i).filter(w => w.length > 2);
  const paras = String(text || '').split(/\n+/).map(s => s.trim()).filter(s => s.length > 60);
  const scored = paras.map(p => {
    const low = p.toLowerCase();
    let score = 0;
    terms.forEach(t => { if (low.includes(t)) score += 2; });
    score += Math.min(p.length / 400, 1);
    return { p, score };
  }).sort((a, b) => b.score - a.score);
  const picked = [];
  let len = 0;
  for (const s of scored) {
    if (len + s.p.length > maxChars) continue;
    picked.push(s.p); len += s.p.length + 1;
    if (picked.length >= 8) break;
  }
  return picked.join('\n');
}

function extractiveSummary(query, pages) {
  const terms = String(query || '').toLowerCase().split(/[^a-z0-9À-ÿ]+/i).filter(w => w.length > 2);
  const scored = [];
  pages.forEach((pg, pi) => {
    const sentences = String(pg.text || pg.description || '').split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length >= 50 && s.length <= 420);
    sentences.forEach(s => {
      const low = s.toLowerCase();
      let score = 0;
      terms.forEach(t => { if (low.includes(t)) score += 3; });
      if (/^\d/.test(s)) score -= 1;
      scored.push({ s, score, pi });
    });
  });
  scored.sort((a, b) => b.score - a.score);
  const picked = []; const usedPages = new Set();
  for (const c of scored) {
    if (picked.length >= 6) break;
    if (usedPages.has(c.pi) && picked.length >= 3) continue;
    picked.push(c); usedPages.add(c.pi);
  }
  if (!picked.length) {
    return pages.slice(0, 3).map((p, i) => `- ${(p.description || p.title || 'See source').slice(0, 220)} [${i + 1}]`).join('\n');
  }
  return picked.map(c => `- ${c.s.replace(/\s+/g, ' ')} [${c.pi + 1}]`).join('\n');
}

// ------------------------------------------------------------------ Groq AI
async function groqChat(messages, opts = {}) {
  const apiKey = process.env.GROQ_API_KEY || '';
  if (!apiKey) throw new Error('GROQ_API_KEY not configured');
  const models = [...new Set([process.env.GROQ_MODEL || 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'allam-2-7b'].filter(Boolean))];
  let lastErr = null;
  for (const model of models) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        timeout: opts.timeout || 25000,
        headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, temperature: opts.temperature ?? 0.5, max_tokens: opts.maxTokens || 900 })
      });
      const j = await r.json();
      if (!r.ok) { lastErr = new Error((j.error && j.error.message) || ('Groq HTTP ' + r.status)); continue; }
      const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
      const text = String(msg.content || msg.reasoning || '').trim();
      if (text) return { text, model: j.model || model };
      lastErr = new Error('Empty Groq reply');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Groq request failed');
}

// --------------------------------------------------------------- AI overview
async function readTopPages(results, query, count, perPageTimeout) {
  const ordered = [...results].sort((a, b) => {
    const rank = (x) => (x.kind === 'code' || /github\.com/.test(x.url || '') ? 2 : (x.kind === 'web' || x.kind === 'encyclopedia' || x.kind === 'news' ? 0 : 1));
    return rank(a) - rank(b);
  });
  const pages = [];
  const domainCount = {};
  let idx = 0, tried = 0;
  const deadline = Date.now() + 14000;
  while (pages.length < count && idx < ordered.length && tried < 10 && Date.now() < deadline) {
    const batch = [];
    while (batch.length < 3 && idx < ordered.length) {
      const r = ordered[idx++];
      const d = domainFromUrl(r.url);
      if ((domainCount[d] || 0) >= 2) continue;
      domainCount[d] = (domainCount[d] || 0) + 1;
      batch.push(r);
    }
    if (!batch.length) break;
    tried += batch.length;
    const reads = await Promise.allSettled(batch.map(r => readPageText(r.url, perPageTimeout || 8000)));
    reads.forEach((res, i) => {
      if (pages.length >= count) return;
      if (res.status === 'fulfilled' && res.value && (res.value.text || '').length > 200) {
        pages.push({ title: res.value.title || batch[i].title, url: batch[i].url, text: res.value.text, description: res.value.description, links: res.value.links || [] });
      }
    });
  }
  return pages;
}

async function aiOverview(query) {
  const q = String(query || '').trim();
  if (!q) return { query: q, summary: '', mode: 'none', sources: [], timeMs: 0 };
  const t0 = Date.now();
  const search = await webSearch(q, 12);
  const pages = await readTopPages(search.results || [], q, 5, 8000);
  const sourcePages = pages.length ? pages : (search.results || []).slice(0, 5).map(r => ({ title: r.title, url: r.url, text: r.snippet || '', description: '' }));
  const sources = sourcePages.map(p => ({ title: p.title || p.url, url: p.url, domain: domainFromUrl(p.url) }));

  let summary = '', mode = 'extractive';
  if (sourcePages.length) {
    const context = sourcePages.map((p, i) => '[' + (i + 1) + '] ' + (p.title || p.url) + ' (' + p.url + ')\n' + bestChunks(p.text || p.description || '', q, 3200)).join('\n\n---\n\n').slice(0, 18000);
    try {
      const out = await groqChat([
        { role: 'system', content: 'You are Q AI Overview inside Q Browser. Read the given web sources and write a concise answer to the user query. Rules: only use facts from the sources; cite sources inline like [1], [2]; write 100-160 words plus 3-4 short bullet key points; answer in the same language as the query (simple Hinglish is fine if the query is Hinglish). No invented facts.' },
        { role: 'user', content: 'Query: ' + q + '\n\nSources:\n' + context }
      ], { maxTokens: 700, temperature: 0.4 });
      summary = out.text; mode = 'ai';
    } catch (e) {
      summary = extractiveSummary(q, sourcePages);
    }
  }
  return { query: q, summary: summary || 'No summary available for this query.', mode, sources, pagesRead: pages.length, timeMs: Date.now() - t0 };
}

// ------------------------------------------------------------- Deep Research
const deepJobs = new Map();
function deepSnapshot(job) {
  return {
    id: job.id, query: job.query, status: job.status, step: job.step, steps: job.steps,
    startedAt: job.startedAt, finishedAt: job.finishedAt || null,
    durationMs: (job.finishedAt || Date.now()) - job.startedAt,
    report: job.report || null, sources: job.sources || [], stats: job.stats || {}
  };
}
function pushStep(job, msg) {
  job.step = msg;
  job.steps.push({ msg, at: new Date().toISOString() });
}
async function planSubqueries(q) {
  try {
    const out = await groqChat([
      { role: 'system', content: 'You plan deep web research. Reply ONLY with a JSON array of 5 search query strings (no markdown fences). Cover: main topic, latest developments, detailed guide/analysis, pros-cons-or-comparison, research/papers/evidence.' },
      { role: 'user', content: 'Main query: ' + q }
    ], { maxTokens: 300, temperature: 0.5, timeout: 15000 });
    const m = out.text.match(/\[[\s\S]*?\]/);
    if (m) {
      const arr = JSON.parse(m[0]);
      const cleaned = [...new Set([q, ...arr.map(s => String(s).trim()).filter(s => s.length > 2)])].slice(0, 6);
      if (cleaned.length >= 3) return cleaned;
    }
  } catch (e) { /* template fallback below */ }
  const year = new Date().getFullYear();
  return [...new Set([
    q,
    q + ' latest developments ' + year,
    q + ' complete guide analysis',
    q + ' pros cons comparison',
    q + ' research study evidence'
  ])];
}

async function runDeep(job) {
  const q = job.query;
  const HARD_DEADLINE = Date.now() + 115000; // deep budget: up to ~2 minutes
  pushStep(job, 'Deep planning: sub-questions bana raha hai...');
  const subqueries = await planSubqueries(q);
  job.stats.subqueries = subqueries;

  pushStep(job, 'Search: ' + subqueries.length + ' sub-queries se poora web khangaal raha hai...');
  const searches = await Promise.allSettled(subqueries.map(sq => webSearch(sq, 14)));
  const perSource = [];
  searches.forEach((s, i) => {
    if (s.status === 'fulfilled' && s.value && s.value.results) perSource.push({ name: subqueries[i], weight: 1.5, items: s.value.results });
  });
  // also pull today's news angle for freshness
  try {
    const news = await newsSearch(q, 8);
    if (news.results && news.results.length) perSource.push({ name: 'News', weight: 1.2, items: news.results });
  } catch (e) { /* ignore */ }

  let pool = mergeRanked(perSource, q, 120);
  {
    const mainTerms = queryTerms(q);
    if (mainTerms.length > 1) {
      const strict = pool.filter(r => {
        const hay = (String(r.title || '') + ' ' + String(r.snippet || '') + ' ' + String(r.url || '')).toLowerCase();
        return mainTerms.filter(t => hay.includes(t)).length >= 2;
      });
      if (strict.length >= 8) pool = strict;
    }
  }
  job.stats.candidatesFound = pool.length;

  // diverse selection: max 3 per domain, top 22
  const selected = [];
  const domCount = {};
  for (const r of pool) {
    const d = domainFromUrl(r.url);
    if ((domCount[d] || 0) >= 3) continue;
    domCount[d] = (domCount[d] || 0) + 1;
    selected.push(r);
    if (selected.length >= 26) break;
  }
  if (Date.now() > HARD_DEADLINE - 30000) throw new Error('Deep research time budget exceeded during search.');

  pushStep(job, 'Reading: ' + selected.length + ' websites ko khol kar padh raha hai...');
  const pages = [];
  const BATCH = 6;
  for (let i = 0; i < selected.length; i += BATCH) {
    if (Date.now() > HARD_DEADLINE - 25000) break;
    const batch = selected.slice(i, i + BATCH);
    const reads = await Promise.allSettled(batch.map(r => readPageText(r.url, 10000)));
    reads.forEach((res, k) => {
      if (res.status === 'fulfilled' && res.value && (res.value.text || '').length > 300) {
        pages.push({ title: res.value.title || batch[k].title, url: batch[k].url, text: res.value.text, description: res.value.description, links: res.value.links || [], snippet: batch[k].snippet || '' });
      }
    });
    pushStep(job, 'Reading: ' + pages.length + ' pages padh liye... (' + Math.min(i + BATCH, selected.length) + '/' + selected.length + ')');
  }

  // level-2: follow the most relevant outbound links from top pages
  let followed = 0;
  if (Date.now() < HARD_DEADLINE - 35000 && pages.length) {
    pushStep(job, 'Deep dive: top pages ke andar ke links follow kar raha hai...');
    const terms = q.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3);
    const seenUrls = new Set(pages.map(p => urlKey(p.url)));
    const extra = [];
    for (const p of pages.slice(0, 6)) {
      for (const l of (p.links || [])) {
        const lt = (l.title || '').toLowerCase();
        if (terms.some(t => lt.includes(t)) && !seenUrls.has(urlKey(l.url))) {
          seenUrls.add(urlKey(l.url));
          extra.push(l);
          if (extra.length >= 5) break;
        }
      }
      if (extra.length >= 5) break;
    }
    if (extra.length) {
      const reads = await Promise.allSettled(extra.map(l => readPageText(l.url, 9000)));
      reads.forEach((res, k) => {
        if (res.status === 'fulfilled' && res.value && (res.value.text || '').length > 300) {
          pages.push({ title: res.value.title || extra[k].title, url: extra[k].url, text: res.value.text, description: res.value.description, links: [], snippet: '' });
          followed++;
        }
      });
    }
  }
  job.stats.pagesRead = pages.length;
  job.stats.linksFollowed = followed;
  if (!pages.length) throw new Error('Deep research: koi page successfully padh nahi paya. Dobara try karo.');

  pushStep(job, 'AI report likh raha hai — ' + pages.length + ' pages ka synthesis...');
  const context = pages.map((p, i) => '[' + (i + 1) + '] ' + (p.title || p.url) + ' (' + p.url + ')\n' + bestChunks(p.text, q, 2200)).join('\n\n---\n\n').slice(0, 52000);
  let report = '', mode = 'extractive';
  try {
    const out = await groqChat([
      { role: 'system', content: 'You are Q Deep Research inside Q Browser. Write a thorough research report in Markdown using ONLY the given sources. Structure: ## Short Answer (direct, 3-5 lines), ## Key Findings (bullets with [n] citations), ## Detailed Analysis (headings + prose, numbers/dates/quotes from sources), ## Disagreements & Uncertainty (where sources differ or data is thin), ## Conclusion (2-3 lines). Cite every major claim with [n] matching the source numbers. Answer in the language of the query (simple Hinglish OK if query is Hinglish). Never invent facts, dates or numbers.' },
      { role: 'user', content: 'Research topic: ' + q + '\n\nSources:\n' + context }
    ], { maxTokens: 1800, temperature: 0.5, timeout: 45000 });
    report = out.text; mode = 'ai';
  } catch (e) {
    const head = '# Deep Research: ' + q + '\n\n## Key points (extractive mode — AI unavailable)\n' + extractiveSummary(q, pages) + '\n\n## Source-by-source notes\n';
    report = head + pages.map((p, i) => '### [' + (i + 1) + '] ' + (p.title || p.url) + '\n' + bestChunks(p.text, q, 700).slice(0, 700) + '\n').join('\n');
  }
  job.report = report;
  job.reportMode = mode;
  job.sources = pages.map(p => ({ title: p.title || p.url, url: p.url, domain: domainFromUrl(p.url), excerpt: String(p.description || p.text || '').replace(/\s+/g, ' ').slice(0, 240) }));
  job.stats.reportMode = mode;
}

function startDeepResearch(query) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Query required');
  const id = crypto.randomUUID ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const job = { id, query: q, status: 'running', step: 'Starting...', steps: [], startedAt: Date.now(), finishedAt: null, report: null, sources: [], stats: {} };
  deepJobs.set(id, job);
  setTimeout(() => deepJobs.delete(id), 15 * 60 * 1000);
  runDeep(job)
    .then(() => { job.status = 'done'; job.finishedAt = Date.now(); pushStep(job, 'Deep research complete.'); })
    .catch(e => {
      job.status = 'failed'; job.finishedAt = Date.now();
      job.error = e.message || 'Deep research failed';
      pushStep(job, 'Failed: ' + job.error);
      console.error('deep research', id, e);
    });
  return deepSnapshot(job);
}
function getDeepJob(id) {
  const job = deepJobs.get(id);
  return job ? deepSnapshot(job) : null;
}

module.exports = {
  webSearch, imageSearch, videoSearch, newsSearch, suggest, isSafePublicUrl, googleNewsRss,
  readPageText, aiOverview, groqChat,
  startDeepResearch, getDeepJob,
  _internals: {
    decodeHtml, decodeBingCk, mergeRanked, domainFromUrl, extractiveSummary,
    bingWeb, ddgLite, ddgHtml, wikipediaSearch, githubSearch, hnSearch, bingImages, bingVideos, googleNewsRss
  }
};
