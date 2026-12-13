# Q Browser

A fast, secure, independent personal browser + search engine web app by **Purav Raj (Quantrexa)**.

**Support:** quantrexa.info@gamil.com

## Features
- **Independent browser experience** (no Chrome history, no external browser history) — history/bookmarks stored locally on your device
- **Parallel multi-source search (no key needed, ~1–3s):** Bing, DuckDuckGo
  (Lite + HTML), Wikipedia (with extracts + thumbnails), GitHub, Hacker News,
  Open Library books, Stack Overflow, OpenAlex papers, DDG Instant — sab ek
  saath query hote hain, results rank-fuse + de-dupe hokar "pura format" me
  aate hain (badges: Code / Book / Paper / Q&A…). Repeat searches 10-min cache
  se~instant. Ek source down/bot-wall ho to baaki results dete rehte hain
- **Image search:** Bing Images, Openverse, Wikimedia Commons, NASA (+ Pexels/Pixabay if keys set)
- **Video search:** YouTube (Piped), Bing Videos, Dailymotion, Internet Archive, Wikimedia Commons
- **News:** Google News RSS + Hacker News (+ Serper if key set) — real newspapers, Wikipedia nahi
- **Q AI Overview:** har web search ke upar AI box — top websites ko server
  khud padh kar summary banata hai (Groq; key na ho to extractive summary)
- **Deep Research (🔬 button, up to ~2 min):** 5 sub-queries plan karke poora
  web khangaalta hai, 20+ websites padhta hai, andar ke links follow karta
  hai, phir cited report banata hai (progress live dikhta hai)
- **Q Agent** — built-in AI assistant (Groq-powered); message me koi URL
  paste karo to woh page padh kar jawab deta hai
- **Developer Search API** (`/api/v1/*`) with API keys
  - **1000 requests/day** per user API key
  - **Owner key `quantrexa-purav-8292`** = unlimited requests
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
- `OWNER_API_KEY` — owner unlimited key (default: `quantrexa-purav-8292`)
- Search works **without any key** (open sources above). Optional boosters:
  `GOOGLE_CSE_KEY`+`GOOGLE_CSE_ID`, `SERPER_API_KEY`, `BRAVE_SEARCH_API_KEY`,
  `TAVILY_API_KEY` (web/news), `PEXELS_API_KEY` / `PIXABAY_API_KEY` (rich media)
- `PIPED_INSTANCES` — comma-separated Piped API base URLs for YouTube video
  search (default: `https://api.piped.private.coffee`)
- `SEARXNG_INSTANCES` — optional comma-separated SearXNG bases with JSON on
- `SEARCH_DEADLINE_MS` — fast-search parallel deadline (default 3500)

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

