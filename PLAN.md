# Saathi — Verified Hackathon Build Plan (`PLAN.md`)

> **One-liner:** "Other apps tell you where the bus is. Saathi helps you get on it."
> **Core UX Promise:** "One button to ask, one step at a time to arrive."
> **Event:** AI Build Day 2026 (Chhatrapati Sambhajinagar — Dec 30, 2026)
> **Target Prizes:** Best Use of the Google Gemini API · Best Overall Solution

---

## 1. Reality Check & Verified Corrections

| Claim from earlier notes | Verified Reality (Dec 30, 2026) | Plan Decision |
| --- | --- | --- |
| `gemini-3.8-flash` unverified | **Stable & verified.** Inputs: text, image, video, audio, PDF → Output: text. Supports function calling, structured outputs, Maps & Search grounding, thinking (`low`/`medium`/`high`; not `minimal`). | Use `gemini-3.8-flash` for voice recording understanding, bus-board photo reading, intent extraction, function calling, and plain-language explanations. |
| `gemini-3.8-live` for live voice | **Legacy.** Official `gemini-live-api-dev` skill routes conversational Live apps to **`gemini-live-1`** (stable, default, Free + Paid) or **`gemini-live-duplex-1`** (preview, full-duplex overlapping AV, Free = 1 concurrent). | Use `gemini-live-1` over **Live Interactions API (`v1beta`)** with `InteractionWebRTCTransport` + server-minted ephemeral `auth_tokens` (Phase 5 upgrade). |
| Browser Web Speech API for Marathi | Inconsistent offline and on cheaper Android phones, noisy with mixed Marathi/Hindi/English. | Record short audio clip → send to server → `gemini-3.8-flash` transcribes & extracts intent. Keep Web Speech API only as optional fallback. |
| MSRTC state feed covers city departures | Only arrivals / incomplete for departing city trips; no open GTFS feed for Sambhajinagar Smart City buses (Chalo app holds live tracking). | Hand-enter **5–8 verified city routes** into a compact GTFS-like JSON file. Label every field `verified`, `reported`, `estimated`, or `unknown`. |
| Metro / light rail | Only concept/proposal — **no running metro** in Chhatrapati Sambhajinagar. | Show city bus + auto + walking (+ optional Indian Railways). List Metro only as a "Future Ready" slot in slides. |
| Camera "line on the ground" in PWA | ARCore Geospatial VPS is native SDK only (Android/iOS/Unity/Unreal), **not** web. | Build **GPS + compass arrow** outdoors for one tested demo walk + **bus-board photo helper** (`"Is this my bus?"`). Indoors: QR code markers. |
| Login / payments / live bus GPS | Chalo already does live tracking & ticketing. | **Skip** login, payments, and live GPS tracking. Focus on inclusive decision-making + guided execution. |

---

## 2. Recommended Stack (Fast, Low-RAM, Offline-Capable)

- **Frontend PWA:** **Preact + Vite + TypeScript** (tiny bundle, fast on low-RAM Android; vanilla CSS or Tailwind v4 tokens)
  - Service Worker (cache-first app shell + precached route JSON + update toast)
  - IndexedDB (`idb` or tiny wrapper) for saved trips, preferences, and offline barrier-report outbox
  - Lazy-loaded chunks for **Map (`Leaflet` + OSM)** and **Camera (`getUserMedia` + `DeviceOrientation`)**
- **Backend & Real-Time Data:** **Choose one** (you already have Firebase installed, or use Cloudflare for minimal setup):
  - **Option A — Firebase (installed plugin):** Firebase Hosting (HTTPS) + Cloud Functions / Cloud Run (keeps `GEMINI_API_KEY` secret + mints Live `auth_tokens`) + **Firestore** (live Family Share trip link + community barrier reports).
  - **Option B — Cloudflare:** Cloudflare Pages (HTTPS) + Pages Functions (secret `GEMINI_API_KEY`) + D1 SQLite (barrier reports & Family Share tokens).
- **APIs:**

| Need | Service / API | Offline Behavior |
| --- | --- | --- |
| Voice intent, photo reading, route explanation | `gemini-3.8-flash` (`@google/genai >= 3.11.0`, server-only) | Falls back to button-based local route search |
| Optional live duplex conversation | `gemini-live-1` (`v1beta` WebRTC + server ephemeral `auth_token`) | Gracefully disables mic live mode, keeps button UI |
| Read aloud | Browser `speechSynthesis` (test Marathi voice on demo phone!) | Works offline if device voice pack is installed |
| Walking paths | OpenRouteService / OSRM (precompute demo walk polyline in JSON) | Saved demo walk works offline |
| Outdoor map (lazy-loaded only on tap) | Leaflet + OpenStreetMap tiles | Cached tiles only; text step view always works offline |
| Camera arrow & bus-board capture | `getUserMedia` + `Geolocation` + `DeviceOrientation` (HTTPS required) | Arrow works on saved walk waypoints; photo reading needs internet |
| Vibration alerts | `navigator.vibrate` (Android Chrome) | Works offline |

---

## 3. Screens & Navigation Map (Zero Hidden Menus)

**Persistent Top Bar:** `[← Back (fixed left)]` · Screen Title · `[Speaker / Mute]`
**Persistent Bottom Bar (icons + words):** `Ask` · `Saved` · `Family` · `More`

1. **`HOME / ASK` (Default Screen)**
   - Big central mic button: *"कुठे जायचे आहे? / कहाँ जाना है? / Where do you want to go?"*
   - Large shortcut buttons: **Home**, **Hospital** (demo target), **Family**, **SOS (`tel:112`)**
   - Language quick toggle: `मराठी | हिंदी | EN`
   - Offline status pill (calm, clear: *Offline mode — saved routes ready*)
2. **`CONFIRM`**
   - One-question check: *"सरकारी रुग्णालय? (Government Hospital?)"* + profile badge (*Senior · Knee pain*)
   - Two giant buttons: **Yes, show routes** / **No, ask again**
3. **`CHOOSE`**
   - 3 large cards: **Easiest** (default highlight for Senior/Wheelchair), **Cheapest**, **Fastest**
   - Each card shows: total time, fare (₹), walking metres, transfers, last-bus warning, comfort score badge, **one-sentence "Why this route?"**, and provenance chip (`verified` / `estimated` / `unknown`)
   - Tap any card → **GO**; small secondary link: *"Show on map"* (lazy-loads Leaflet)
4. **`GO` (Step-by-Step Companion)**
   - Shows **ONE step at a time** in large text, auto read-aloud + vibration on step change
   - Fixed action row: **Repeat** · **Camera** · **Missed bus** · **Driver card** · **Help / SOS**
   - On-board mode: *"Get off in 2 stops"* alert + one-tap **Show Driver Card**
   - Bottom subtle progress bar (Step 2 of 5) + *Check traffic before crossing* on walk steps
   - **4a. `CAMERA` Overlay** (lazy-loaded)
     - Mode 1: **Walking Arrow** — big high-contrast arrow from GPS + compass bearing to next waypoint (`"Turn left in 20 m"`) + traffic warning
     - Mode 2: **Bus Board Helper** — shutter button `"Is this my bus?"` → sends compressed JPEG to `/api/check-bus` (`gemini-3.8-flash`) → large green YES / red NO + spoken answer
   - **4b. `DRIVER CARD` Fullscreen**
     - Huge Marathi text on stark high-contrast background: route number + `"मला कृपया [Stop Name] ला उतरवा"` + optional spoken playback
5. **`ARRIVED`**
   - 3 giant faces: Easy / Okay / Hard
   - Quick barrier report buttons (e.g., *Ramp blocked*, *No seat*, *Bus late*, *Broken footpath*) — saved offline to IndexedDB outbox if disconnected
   - One-tap **"Tell family I arrived"** (updates Family Share link / opens SMS/WhatsApp share)
6. **`FAMILY SHARE` (`/share/:token`)**
   - Read-only status view for relatives: planned route, current step, ETA, and arrival check-in (no login needed, expiring random token)
7. **`MORE` (Plain List, Big Rows)**
   - Saved trips (offline), Profile (*Senior, Wheelchair, Low Vision, Student, Newcomer*), Walking limit (`200m / 500m / 1km`), Text size (`Normal / Large / XL`), High Contrast toggle, Language, Data Sources & Disclaimer.

### Error & Edge States (Must Handle Cleanly)
- **No mic permission / noisy room:** Instantly show text input + shortcut destination chips.
- **No GPS / inaccurate compass:** Fall back cleanly to text step directions + landmark photo cue; show compass calibration tip (`figure-8`).
- **Gemini timeout / rate limit / offline:** Fall back automatically to deterministic client-side route search with template explanation (`"Shown offline — AI explanation unavailable"`).
- **Last bus passed:** Highlight warning banner and offer **Auto / Next-morning / Shared auto** options immediately.
- **Missed bus:** One tap recomputes from current stop + current time (`missed_bus_rescue`) and reads new instruction aloud.

---

## 4. Folder Structure

```text
saathi/
├── AGENTS.md
├── PLAN.md
├── public/
│   ├── manifest.webmanifest
│   ├── icons/                    # 192x192, 512x512, apple-touch-icon
│   └── sw.js                     # Cache-first shell + asset precaching
├── src/
│   ├── main.tsx
│   ├── app.tsx                   # Flat screen router (no heavy router lib)
│   ├── styles/tokens.css         # High-contrast, large-type, 100dvh, safe areas
│   ├── i18n/                     # mr.json, hi.json, en.json
│   ├── data/
│   │   ├── routes.json           # 5-8 real Chhatrapati Sambhajinagar routes
│   │   ├── stops.json            # Coordinates + accessibility + provenance
│   │   ├── destinations.json     # ~15 landmarks incl. demo hospital
│   │   ├── auto-fares.json       # Verified/estimated local auto fares
│   │   ├── barriers-sample.json  # Clearly labelled sample rider reports
│   │   └── demo-walk.json        # Tested short walk waypoints for Camera Arrow
│   ├── engine/
│   │   ├── routeFinder.ts        # Deterministic graph search (bus/auto/walk)
│   │   ├── scorer.ts             # Profile-weighted comfort/cost/time scoring
│   │   └── replanner.ts          # Missed-bus rescue logic
│   ├── lib/
│   │   ├── offlineDb.ts          # IndexedDB trips + barrier report outbox
│   │   ├── speech.ts             # Audio capture + speechSynthesis helper
│   │   ├── geo.ts                # Bearing, haversine, compass smoothing
│   │   └── api.ts                # Typed calls to server endpoints + timeouts
│   ├── screens/                  # Ask, Confirm, Choose, Go, Camera, DriverCard, Arrived, Family, More
│   └── components/               # BigButton, BackBar, BottomNav, RouteCard, ProvenanceChip, OfflinePill
└── api/ (or functions/)
    ├── understand.ts             # POST /api/understand (audio/text → Gemini 3.8 Flash + function call)
    ├── explain.ts                # POST /api/explain (routes JSON → plain sentence in mr/hi/en)
    ├── check-bus.ts              # POST /api/check-bus (compressed JPEG → Is this my bus?)
    ├── live-token.ts             # POST /api/live-token (mint v1beta ephemeral auth_token for gemini-live-1)
    ├── reports.ts                # GET/POST /api/reports (community barrier reports)
    └── share.ts                  # POST/GET /api/share (Family Share trip status)
```

---

## 5. Data Formats (Strict Provenance)

```ts
type Provenance = "verified" | "reported" | "estimated" | "unknown";

interface Stop {
  id: string;
  name: { en: string; mr: string; hi: string };
  lat: number | null;
  lng: number | null;
  wheelchairAccessible: "yes" | "no" | "unknown";
  hasShelter: "yes" | "no" | "unknown";
  provenance: Provenance;
  source: string;
  updatedAt: string; // ISO date
}

interface Route {
  id: string;
  number: string; // e.g., Smart City route code
  operator: "Smart City Bus" | "MSRTC" | "Indian Railways";
  stopIds: string[];
  firstBus: string | null; // "06:30" or null -> show "Not known"
  lastBus: string | null;
  frequencyMin: number | null;
  fareInr: number | null;
  provenance: Provenance;
  source: string;
  updatedAt: string;
}

interface BarrierReport {
  id: string; // UUID idempotency key
  stopId: string;
  kind: "broken_footpath" | "ramp_blocked" | "no_shelter" | "bus_late" | "crowded";
  note: string;
  createdAt: string;
  isSample: boolean; // MUST render "Sample report" if true
}
```

---

## 6. Deterministic Route Scoring (Code Does the Math)

For every candidate journey (`bus`, `auto`, `walk + bus`, `bus + transfer`), compute a normalized penalty score (lower = easier):

$$\text{ComfortPenalty} = w_w \cdot \text{walkMeters} + w_t \cdot \text{transfers} + w_a \cdot \text{waitMin} + w_b \cdot \text{activeBarrierCount} + w_u \cdot \text{unknownAccessCount} + w_f \cdot \text{fareInr} + w_d \cdot \text{durationMin}$$

- **Senior / Knee pain (`easiest`):** heavy weights on `walkMeters`, `transfers`, and `activeBarrierCount` (`ramp_blocked`, `broken_footpath`).
- **Wheelchair:** hard-penalizes `unknown` or `"no"` step-free access and `ramp_blocked` reports.
- **Student (`cheapest`):** prioritizes lowest `fareInr`, tolerates slightly longer walking.
- **Commuter (`fastest`):** prioritizes lowest `durationMin + waitMin`.
- **Always output 3 distinct cards:** `Easiest`, `Cheapest`, `Fastest` (label if two tie).

---

## 7. Gemini System Prompt & Function Calls (Server-Side)

**Model:** `gemini-3.8-flash` (`thinking_level: "low"` for fast mobile response).
**Tools exposed to Gemini:**
1. `find_routes(origin_text, destination_id, profile, max_walk_m, arrive_by)`
2. `score_route(route_id, profile)` — returns deterministic breakdown + barrier notes
3. `report_barrier(stop_id, kind, note)` — logs rider feedback (flagged `isSample: false` when user submits)

**System instruction rules:**
- Understand code-mixed Marathi, Hindi, and English naturally (e.g., *"आजीला गुडघेदुखी आहे, ११ वाजेपर्यंत घाटी हॉस्पिटलला जायचंय"*).
- NEVER invent bus numbers, fares, times, or stops. Only quote values returned by `find_routes` / `score_route`. If a field is `null`, say `"Not known"`.
- Reply in the user's language in **≤ 2 short plain sentences** suitable for reading aloud to an older commuter.
- Always surface a visible **tool-call trace pill** in demo/debug mode so Gemini-prize judges see real function calling (`find_routes` → `score_route` → plain-language explanation), not a generic chat box.

---

## 8. Build Phases (Execute in Order — Verify Before Moving On)

### Phase 1 — Skeleton, Design Tokens & Live HTTPS Deploy
- **Prompt to paste:** *"Read `AGENTS.md` and `PLAN.md`. Scaffold the Preact + Vite + TypeScript PWA shell in this folder with `tokens.css`, `i18n/` (mr/hi/en), `BackBar`, `BottomNav`, and placeholder screens (`Ask`, `Confirm`, `Choose`, `Go`, `DriverCard`, `Arrived`, `More`). Add `manifest.webmanifest` and a cache-first `sw.js`. Do not install Leaflet or any map library yet. Verify `npm run build` passes."*
- **Done when:** Deployed over HTTPS, installs on Android Chrome home screen, loads cleanly in Airplane Mode.

### Phase 2 — Real Dataset, Route Engine & Core 3 Screens
- **Your parallel task:** Gather 5–8 real Smart City bus routes (stops, first/last bus, frequency, fare), coordinates for stops + ~15 landmarks (incl. demo hospital), a few auto fares, and 1 tested short walk near the demo venue.
- **Prompt to paste:** *"Build `src/engine/routeFinder.ts`, `scorer.ts`, and `replanner.ts` plus full `Ask → Confirm → Choose → Go → DriverCard → Arrived` UI wired to `src/data/*.json`. Show provenance chips (`verified`/`estimated`/`unknown`) and `"Not known"` for null values. Keep map lazy-loaded only on tap."*
- **Done when:** Button-based search works offline, shows Easiest/Cheapest/Fastest + Missed-bus rescue + large Marathi Driver Card.

### Phase 3 — Gemini `3.8-flash` Backend (Voice + Function Calling + Explanations)
- **Prompt to paste:** *"Add server endpoints `/api/understand` and `/api/explain` using `@google/genai` with `gemini-3.8-flash` and function calling (`find_routes`, `score_route`, `report_barrier`). Keep `GEMINI_API_KEY` server-only. Handle timeouts by falling back to local offline search. Show a small toggleable Gemini Tool Trace badge for judges."*
- **Done when:** Speaking mixed Marathi/Hindi/English triggers `find_routes` → `score_route` and returns spoken + card results without leaking any API key in the browser bundle.

### Phase 4 — Wow Features (Camera Bus-Board Reader + GPS Arrow + Barrier Reports + Family Share)
- **Prompt to paste:** *"Add lazy-loaded `Camera` screen with (1) GPS + compass arrow along `demo-walk.json` including `'Check traffic before crossing'` and (2) `'Is this my bus?'` compressed JPEG capture calling `/api/check-bus` (`gemini-3.8-flash`). Wire IndexedDB offline outbox for `Arrived` barrier reports and `/api/share` for read-only Family Share link."*
- **Done when:** Photo of a bus board returns clear green YES / red NO + spoken answer; outdoor test walk steers the arrow smoothly; barrier report queues offline and syncs online.

### Phase 5 — Optional Upgrade: `gemini-live-1` Full-Duplex Voice (Only If Phases 1–4 Pass!)
- **Prompt to paste:** *"Add `/api/live-token` on `v1beta` (`store: false`) minting an ephemeral `auth_token` for `gemini-live-1`, and connect directly from the browser using `InteractionWebRTCTransport` behind an opt-in 'Live Call' button. Follow `gemini-live-api-dev` and `realtime-voice-webrtc-agent` rules for clean barge-in and teardown."*
- **Done when:** Live voice call handles interruption cleanly and stops mic/tracks immediately on end.

---

## 9. Demo Script (Memorable 2-Minute Story)

1. **Hook slide:** *"Other apps tell you where the bus is. Saathi helps you get on it."*
2. **Meet Aaji:** Older woman with knee pain needs to reach Government Hospital by 11 AM.
3. **Ask in Marathi by voice** → Gemini calls `find_routes` + `score_route` (show live Tool Trace pill).
4. **Compare:** Show the **Fastest** route, then explain why Saathi recommends **Easiest** instead (fewer stairs/walks, no blocked ramp).
5. **Bus-board camera check:** Point at a printed/real bus board → `"Is this my bus?"` → clear spoken answer.
6. **Missed-bus rescue:** Tap **Missed bus** → instant replan + spoken update.
7. **Driver card:** Full-screen high-contrast Marathi card for the conductor/driver.
8. **Airplane mode proof:** Reload app offline, show saved trip + Driver Card + queued barrier report still work.
9. **Backup:** Keep a recorded phone demo video ready in case venue Wi-Fi drops.
