# Q Browser

A fast, secure, independent personal browser + search engine web app by **Purav Raj (Quantrexa)**.

**Support:** quantrexa.info@gamil.com

## Features
- **Independent browser experience** (no Chrome history, no external browser history) â€” history/bookmarks stored locally on your device
- **Web / Image / Video / News search** in one place
- **Q Agent** â€” built-in AI assistant (Groq-powered)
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
```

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

- `GROQ_API_KEY` â€” Groq API key for Q Agent (required for AI)
- `JWT_SECRET` â€” long random secret for auth tokens
- `OWNER_API_KEY` â€” owner unlimited key (default: `quantrexa-purav-8292`)
- `GOOGLE_CSE_KEY` + `GOOGLE_CSE_ID` or `SERPER_API_KEY` â€” for full web/news search results (fallbacks to DuckDuckGo/Wikipedia without keys)
- `PEXELS_API_KEY` / `PIXABAY_API_KEY` â€” for rich image/video results (falls back to Wikimedia for images)

## Deploy on Render

1. Push this repo to GitHub.
2. On Render: **New +** â†’ **Web Service** â†’ connect the repo.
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

