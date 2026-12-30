# Saathi — Standing Agent Rules (`AGENTS.md`)

> **Pitch:** "Other apps tell you where the bus is. Saathi helps you get on it."
> **Tagline:** "One button to ask, one step at a time to arrive."
> **Context:** AI Build Day 2026 — Inclusive & Intelligent Urban Mobility (Chhatrapati Sambhajinagar).

## Non-Negotiable Rules

1. **Honest Data Only — Never Invent Transit Facts**
   - Never fabricate Chhatrapati Sambhajinagar bus numbers, stop names, fares, timings, GPS coordinates, or safety ratings.
   - Any missing value MUST render explicitly as `"Not known"` (or localized equivalent in Marathi/Hindi) and carry a provenance badge: `verified`, `reported`, `estimated`, or `unknown`, with `source` and `updatedAt`.
   - Do **not** depict a running Metro system in the city (only Smart City Bus / ASCDCL + MSRTC + autos + Indian Railways exist; Metro/light-rail is future/proposed only).
   - Sample community barrier reports (e.g., "broken footpath", "ramp blocked") MUST be visibly labelled `Sample report`.

2. **Verified Gemini Models & `v1beta` Security**
   - **Never** expose `GEMINI_API_KEY` in client/browser code. Always call Gemini through a server endpoint or mint interaction-scoped ephemeral `auth_tokens` on the server.
   - **Use only verified current models:**
     - `gemini-3.8-flash` (Stable): voice audio understanding, Marathi/Hindi/English intent extraction, bus-board photo vision (`"Is this my bus?"`), function calling (`find_routes`, `score_route`, `report_barrier`), and plain-language route explanations. Note: `thinking_level` supports `low | medium | high` (`minimal` errors).
     - `gemini-live-1` (Stable, recommended Live default): real-time conversational voice/video via **Live Interactions API (`v1beta`)** using `InteractionWebRTCTransport` + ephemeral `auth_tokens` (or `BidiGenerateContent` WS). Pin `api_version="v1beta"` / `apiVersion: "v1beta"` and `store: false`.
     - `gemini-live-duplex-1` (Preview, optional wow upgrade): full-duplex overlapping AV (Free tier: 1 concurrent session; never always-on without user notice).
     - **Do NOT use deprecated/legacy models** like `gemini-3.8-live`, `gemini-2.0-*`, `gemini-2.5-*`, `google-generativeai`, or `@google/generative-ai`. Use `@google/genai >= 3.11.0` (or `google-genai >= 3.11.0`).
   - **Code owns routing & scoring; Gemini owns understanding & explaining.** Gemini MUST never invent a route, stop, or fare — it calls `find_routes` / `score_route` and explains the deterministic JSON result.

3. **Accessible, Low-RAM, Mobile-First UX (Older Users First)**
   - **One task per screen.** Keep primary navigation flat (no hidden hamburger menus or swipe gestures). Bottom bar uses **icons + words**.
   - **Back button always stays in the same top-left position.**
   - **Every voice action MUST have an equivalent large tap button.**
   - Minimum touch target `48×48px`, base font `18px+`, high contrast (≥ 4.5:1; offer high-contrast mode + text-size toggle), `100dvh` (never raw `100vh`), clear focus rings.
   - Support **Marathi (default), Hindi, and English** via clean i18n JSON dictionaries (flag any machine-translated Marathi/Hindi copy for human review).
   - Always show the safety reminder during walking/camera guidance: **"Check traffic before crossing."**

4. **Performance & Offline-First Architecture**
   - Keep initial JS lightweight and fast on low-RAM Android phones. **Never load Leaflet/maps or camera modules on initial render** — lazy-load on tap only.
   - Serve app shell navigations **cache-first** (Service Worker) with background update check + in-app refresh toast.
   - **Never cache** ephemeral `auth_tokens` or live API creation responses (`Cache-Control: no-store`).
   - Store saved trips, transit JSON, preferences, and offline barrier-report outbox in **IndexedDB** (with UUID `idempotencyKey`).
   - Release hardware immediately on unmount/stop: stop all `MediaStreamTrack`s, close `AudioContext`/`RTCPeerConnection`, release Wake Lock.
   - **Skip out-of-scope features:** no login wall, no ticket payments, no custom live bus GPS tracking, and no fake WebAR ground-line claims (ARCore Geospatial is native SDK only — use GPS + compass arrow outdoors and QR codes indoors).

5. **Activate Relevant Workspace Skills**
   - UI/UX & accessibility: `ui-ux-pro-max`, `frontend-design`, `responsive-design`, `accessibility`, `web-design-guidelines`
   - Real-time voice/video: `gemini-live-api-dev`, `realtime-voice-webrtc-agent`, `svg-canvas-dataviz-engineering`
   - Offline & perf: `offline-first-pwa`, `heavy-workload-offline-browser`, `performance`, `core-web-vitals`
   - Backend & rigor: `api-design-principles`, `owasp-api-rate-limiting`, `error-handling-patterns`, `verification-before-completion`, `systematic-debugging`

6. **Definition of Done**
   - Run build + typecheck + basic smoke test before claiming a phase is complete.
   - Verify mobile viewport (360×740+), slow network / offline launch, and clean console (no uncaught errors or exposed API keys).
