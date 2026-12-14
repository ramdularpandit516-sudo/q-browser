# Q Browser

A fast, secure, independent personal browser + search engine web app by **Purav Raj (Quantrexa)**.

**Support:** quantrexa.info@gamil.com

## Features
- **Independent browser experience** (no Chrome history, no external browser history) — history/bookmarks stored locally on your device
- **Parallel multi-source search (fully independent, NO API key needed, ~1–4s):**
  Bing (3 pages), DuckDuckGo (Lite + HTML), Marginalia, Wikipedia + Wikidata,
  GitHub, GitLab, Hacker News, Stack Overflow, Open Library + Google Books,
  OpenAlex + Crossref + arXiv papers, Internet Archive texts, iTunes
  (music/podcast/movie), DDG Instant — 18+ services ek saath query hoti hain.
  Ek search **pool** banata hai (150–300 unique results, 10-min cache);
  `limit`/`offset` se pages milte hain aur UI me "Aur results dekho" button
  hai. Har result card par usi website ka **apna logo (favicon)** hota hai
  (fallback: domain ka letter), source badge (Code/Book/Paper/Music…),
  thumbnail aur date jab available ho. Optional keys (`BRAVE_SEARCH_API_KEY`
  etc.) sirf bonus hain — bina key sab chalta hai
- **Image search:** Bing Images, Openverse, Wikimedia Commons, NASA (+ Pexels/Pixabay if keys set)
- **Video search:** YouTube (Piped), Bing Videos, Dailymotion, Internet Archive, Wikimedia Commons
- **News:** Google News RSS + Hacker News (+ Serper if key set) — real newspapers, Wikipedia nahi
- **Q AI Overview:** har web search ke upar AI box — top websites ko server
  khud padh kar summary banata hai (Groq; key na ho to extractive summary)
- **Deep Research (🔬 button, up to ~2 min):** 5 sub-queries plan karke poora
  web khangaalta hai, 20+ websites padhta hai, andar ke links follow karta
  hai, phir cited report banata hai (progress live dikhta hai)
- **Q Agent with 25 tools** — built-in AI agent (Groq tool-calling) jiske paas
  25 powerful tools hain: web/image/video/news search, read_url, deep_research,
  suggestions, Wikipedia, GitHub, GitLab, Hacker News, Stack Overflow, books,
  papers, Internet Archive, TV shows, music/podcasts, weather (Open-Meteo),
  stock_quote (Yahoo Finance), crypto_price (CoinGecko), translate (MyMemory),
  rss_reader, url_info, calculator, current_datetime. Agent khud sahi tool
  chun kar real data laata hai (UI me "Tools used" chips dikhte hain);
  message me URL paste karo to page padh kar jawab deta hai. Tool loop fail
  ho to plain chat fallback
- **Developer Search API** (`/api/v1/*`) with API keys
  - **1000 requests/day** per user API key
  - **Owner key (owner key Render env me secret hai)** = unlimited requests
- **User accounts** (register/login) + API key dashboard
- **Q Shield privacy mode** toggle (visual privacy indicator; for full network VPN use a trusted system VPN alongside)
- **Safe search**, bookmarks, local history, fullscreen, keyboard shortcuts
- PWA-ready (installable)
- Security hardened: Helmet, rate limiting, CORS, compressed responses, no x-powered-by

## API Endpoints (v1, requires `X-API-Key`)

```bash
# Web search
curl "https://YOUR-APP.onrender.com/api/v1/web?q=india&limit=10" \
  -H "X-API-Key: YOUR_API_KEY"

# Image search
GET /api/v1/images?q=nature&limit=20

# Video search
GET /api/v1/videos?q=coding&limit=10

# News search
GET /api/v1/news?q=technology&limit=10

# Suggestions
GET /api/v1/suggest?q=how+to

# Pagination (pool of 150-300 results per query, cached 10 min)
GET /api/v1/web?q=india&limit=30&offset=30

# AI overview (reads the top websites, then summarises)
GET /api/v1/ai-overview?q=what+is+ai

# Deep research (async job, up to ~2 min)
POST /api/v1/deep   {"q": "future of AI"}
GET  /api/v1/deep/:id
```

Browser-internal (no key) equivalents live under `/api/search/*`
(`web`, `images`, `videos`, `news`, `suggest`, `ai-overview`, `deep`).

Response includes `meta` with usage info (for non-owner keys).

## Run locally

```bash
npm install
cp .env.example .env   # fill in values
npm start
```

Open http://localhost:3000

## Environment variables

See `.env.example`. Important ones:

- `GROQ_API_KEY` — Groq API key for Q Agent (required for AI)
- `JWT_SECRET` — long random secret for auth tokens
- `OWNER_API_KEY` — owner unlimited key (default: (owner key Render env me secret hai))
- Search and all 25 agent tools work **without any API key** (open sources
  above). Optional key boosters only if you ever want them:
  `GOOGLE_CSE_KEY`+`GOOGLE_CSE_ID`, `SERPER_API_KEY`, `BRAVE_SEARCH_API_KEY`,
  `TAVILY_API_KEY` (web/news), `PEXELS_API_KEY` / `PIXABAY_API_KEY` (rich media)
- `PIPED_INSTANCES` — comma-separated Piped API base URLs for YouTube video
  search (default: `https://api.piped.private.coffee`)
- `SEARXNG_INSTANCES` — optional comma-separated SearXNG bases with JSON on
- `SEARCH_DEADLINE_MS` — fast-search parallel deadline (default 3500)
- Core frontend files (`index.html`, `app.js`, `sw.js`) are served with
  `Cache-Control: no-cache` so installed PWAs always update immediately
- **Chrome-like tabs inside Q Browser** — multiple web tabs with favicon
  titles, `+` new tab, close, Ctrl+Tab cycle, optional session restore.
  Nothing opens in the system Chrome: a global click interceptor +
  `window.open` patch + proxy bridge route every link into Q tabs
- **Q Proxy / Shield (VPN-style privacy)** — `/api/proxy` fetches pages
  server-side and rewrites links/assets/CSS so browsing stays inside Q
  and websites only see the server IP, never yours. Frame-busting headers
  stripped, WebRTC leak block injected, storage shim for sandboxed pages,
  `_blank`/popup links bridged back into Q tabs via postMessage. Shield
  panel (sidebar pill) shows proxy IP/country/ISP live (`/api/ipinfo`).
  Honest limit: this protects browsing *inside* Q Browser; other apps on
  the device still need a system VPN
- **Reader mode** — 📖 button extracts clean article text (`/api/read`),
  with Hindi translate (MyMemory) and 🤖 AI summary actions
- **Find in page** (Ctrl+F), **zoom** controls, **custom context menu**
  (new Q tab / copy / bookmark / AI padho), **voice search** (mic),
  home clock, shortcuts modal (Ctrl+L, Ctrl+K, Ctrl+F, `/`, Alt+←/→, F11)
- **Motion-glass UI (v2.2.0)** — result/image/video/history cards par frosted-glass (backdrop-blur), pointer spotlight glow, shine sweep, staggered entrance animation aur animated aurora background; Settings me **Motion effects** toggle (OFF = halka/fast, reduced-motion bhi respect hota hai)
- **Fully independent frontend** — system fonts only (no Google Fonts),
  favicons served by `/api/favicon` (no Google favicon service),
  thumbnails via `/api/thumb` (image CDNs see server IP)
- **18 settings**: results per page, AI overview on/off, engine chips,
  proxy, WebRTC block, thumbnail proxy, tab restore, accent color,
  font size, default zoom, agent language + history/popups/safe-search
- DuckDuckGo (Lite + HTML + Videos v.js) and Bing (3 pages + in.bing.com)
  are queried with real session cookies, which behaves far more like a
  browser visit. Search page also has one-click "Asli engine par kholo"
  chips (DuckDuckGo / Bing-Edge / Brave / DDG-noJS) that open the real
  engine inside the Q webview
- **Self-hosted SearXNG (`searxng-service/`)**: Render blueprint includes a
  `q-searxng` Docker service (JSON format on, limiter off). Create it once
  (dashboard: New Web Service -> Docker, repo path `searxng-service/`),
  then set `SEARXNG_INSTANCES=https://q-searxng.onrender.com` on the
  q-browser service — server automatically uses it (it also defaults to
  that URL, so it starts working as soon as the service exists)

## Deploy on Render

1. Push this repo to GitHub.
2. On Render: **New +** → **Web Service** → connect the repo.
3. Settings:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Add environment variables from `.env.example` (at minimum `GROQ_API_KEY`, `JWT_SECRET`).
5. Deploy.

A `render.yaml` is included for blueprint deploy.

## Notes
- The in-app web viewer uses an iframe. Some sites block embedding (X-Frame-Options/CSP); use "Open in new tab" for those.
- "Q Shield" is a privacy-mode indicator inside the app. A true system-wide VPN requires a native VPN client/OS-level profile.
- User data (history/bookmarks/settings) is stored in browser localStorage on the user's device.
- API usage counters and accounts are stored in `data/db.json` on the server (use a persistent disk on Render for durability across deploys).

## Made by
**Purav Raj** (Quantrexa)  
quantrexa.info@gamil.com

