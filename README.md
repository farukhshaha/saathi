# साथी · Saathi — Inclusive Urban Mobility PWA

> **Pitch:** "Other apps tell you where the bus is. Saathi helps you get on it."
> **Tagline:** "One button to ask, one step at a time to arrive."
> **Built for:** AI Build Day 2026 — Chhatrapati Sambhajinagar

## Quick Start

```bash
npm install --legacy-peer-deps
copy .env.example .env   # Add your GEMINI_API_KEY (NEVER commit .env)
npm run dev              # Starts PWA + /api/* on http://localhost:5173
```

## Production Build & Server

```bash
npm run typecheck
npm run build
npm start                # Serves dist/ + /api/* on http://localhost:8787 (or $PORT)
```

### Docker Deploy (Cloud Run / Render / Fly.io)
```bash
docker build -t saathi .
docker run -p 8080:8080 -e GEMINI_API_KEY=your_key saathi
```
*(HTTPS is required on phones for Microphone, Camera, GPS, and Service Worker.)*

Also includes [firebase.json](firebase.json) for Firebase Hosting (pair with Cloud Run / Cloud Functions for `/api/*`).

## Verified Gemini AI Stack (Server-Only Key!)

| Feature | Model | Endpoint |
| --- | --- | --- |
| Marathi / Hindi / English intent + function calling (`find_routes`, `score_route`, `report_barrier`) | `gemini-3.8-flash` (auto-failover to `gemini-3.1-flash-lite` on `503`) | `POST /api/understand` |
| Bus-board photo reader (`"Is this my bus?"`) | `gemini-3.8-flash` (`gemini-3.1-flash-lite` failover) | `POST /api/check-bus` |
| Natural human Indian voice TTS (`mr-in-assistant-1`, `hi-in-assistant-1`, `en-in-assistant-1`) | `gemini-3.8-flash-lite-tts` (Free Tier, 24 kHz WAV + server LRU + IndexedDB offline cache) | `POST /api/tts`, `GET /api/voices` |
| Opt-in real-time voice call | `gemini-live-1` (`v1beta`, `store: false`, WebRTC ephemeral `auth_token`) | `POST /api/live-token` |

## Additional Backend Endpoints (Persistent JSON Store + Rate Limiter)

- `GET /api/health` — liveness check + security headers (`nosniff`, `Permissions-Policy`, `no-store`)
- `GET /api/status` — API configuration & model status (never exposes secrets)
- `GET/POST /api/reports` — idempotent community barrier reports (UUID key, 400 validation)
- `POST /api/feedback` — persists `Easy / Okay / Hard` trip ratings
- `GET /api/analytics` — city accessibility barrier cluster summary (separates `Sample` vs `Live` reports)
- `POST/PATCH/GET /api/share` — live Family Share status links (24h TTL, auto-updated as rider advances steps / arrives)

## QR Code Indoor Deep Links
Print QR codes for indoor bays / hospital gates pointing to:
- `/?stop=stop-cbs` — sets starting stop to CBS
- `/?dest=dest-ghati` — opens straight to Ghati Hospital confirmation
- `/?share=<token>` — opens read-only live Family Share view

## Key Files & Structure
- `src/data/` — 11 sourced Chhatrapati Sambhajinagar stops, Smart City corridors, destinations, estimated auto fares, labelled sample barriers, demo walk waypoints
- `src/engine/` — deterministic graph search (`routeFinder.ts`), profile-weighted scoring (`scorer.ts`), missed-bus replanner (`replanner.ts`)
- `src/lib/` — natural voice player with offline IndexedDB cache (`speech.ts`), IndexedDB trips & outbox (`offlineDb.ts`), GPS/compass math (`geo.ts`), typed API client (`api.ts`)
- `server/` — persistent atomic store (`store.ts`), rate limiter (`rateLimit.ts`), Gemini handlers (`handlers.ts`), HTTP/API middleware (`middleware.ts`), standalone server (`index.ts`), 605-combo + HTTP test suite (`test-suite.ts`)

## Honesty & Safety Notes
- Missing bus fields render explicitly as **`Not known`** with provenance badges (`verified`, `estimated`, `reported`, `unknown`).
- Sample community barrier reports carry a visible **`Sample report`** badge.
- Chhatrapati Sambhajinagar has **no running Metro** (Smart City Bus / ASCDCL + MSRTC + autos + Indian Railways only).
- Camera walking mode uses GPS + compass arrow outdoors (not WebAR ground lines) and always displays **"Check traffic before crossing."**
- Have a native speaker review Marathi ([src/i18n/mr.json](src/i18n/mr.json)) and Hindi ([src/i18n/hi.json](src/i18n/hi.json)) copy before public launch.

## 2-Minute Winning Demo Flow
1. Hook: *"Other apps tell you where the bus is. Saathi helps you get on it."*
2. `More` → tap **Test voice / आवाज ऐका** (native Maharashtra Marathi `mr-in-assistant-1` voice!).
3. `Ask` → tap **डेमो पहा: आजी → घाटी रुग्णालय** (or speak in Marathi).
4. `Choose` → expand **Show Gemini tool trace** & **Show simple route map**; show why Easiest differs from Cheapest.
5. `Go` → hear step read aloud → tap **Missed bus** → tap **Driver card** (fullscreen Marathi).
6. `Arrived` → tap **Easy** + barrier report → switch to **Family** share link.
7. Flip **Airplane Mode** → reload app → saved trip + cached voice + offline barrier report still work!
