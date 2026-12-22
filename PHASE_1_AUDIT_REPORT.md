# PHASE 1 — Full Codebase Audit Report
**Project**: NOVA — Social Universe (`/app/applet`)  
**Audit Scope**: Backend (`server.ts`), Client Services (`src/services/*`), Security/Logic Utils (`src/utils/*`), Components (`src/components/*`), Build/Packaging (`package.json`, `vite.config.ts`, `scripts/make_zip.py`).

---

## Executive Summary
The codebase already provides rich social features (Feed, Stories, Reels, Watch, Musify, Messages, Calls, AI Studio, Admin Panel, Live Map) and a compact ~23 MB workspace footprint (`dist/` ~9.4 MB). However, systematic inspection uncovered **Critical (P0)** authentication, authorization, secret-handling, and SSRF/XSS vulnerabilities, **High (P1)** WebRTC resilience/diagnostics and upload-validation gaps, and **Medium (P2/P3)** performance/code-splitting, memory leak, server-side 24h Notes synchronization, and accessibility gaps.

---

## Detailed Findings Matrix

### P0 — Critical Security & Integrity Defects

| ID | Category | Location | Issue & Exploit Path | Remediation Plan |
|---|---|---|---|---|
| **SEC-01** | Broken Access Control / Privilege Escalation | `server.ts:2413–2421` (`verifyAdmin`) | Grants full admin privileges based solely on spoofable headers `x-admin-email === 'kpgraphics11@gmail.com'` or `x-admin-uid === 'user_admin_kpgraphics'`. Any unauthenticated caller sending those headers can dump all user DMs (`/api/admin/users/:uid/messages`), ban/purge accounts, delete posts, or inspect live GPS locations (`/api/admin/locations`). | Issue HMAC-SHA256 signed session tokens on auth (`verifySessionToken`); require valid bearer token + non-revoked session in `verifyAdmin`, `requireAuth`, and `requireSelfOrAdmin`. |
| **SEC-02** | Missing Route Authentication (IDOR) | `server.ts:2269, 2319, 3222, 3319, 3410, 3493, 3600, 4057–4205, 4593–4755, 5635–5722, 5874–6588, 6701–6831, 12797, 13016` | Protected user mutations and private reads (posts, stories, reels, DMs, conversations, profile updates, password changes, 2-step setup, session revocation, uploads, call signaling, TURN credentials, reports, location updates) trust client-supplied `uid`/`senderId`/`authorId` without cryptographic authentication. | Enforce Bearer token authentication across protected mutations and private reads, verifying `auth.uid === targetUid` (or `auth.role === 'admin'`). |
| **SEC-03** | Unauthenticated WebSocket & Weak Revocation | `server.ts:1151–1164`, `src/services/realtime.ts:35–47` | `/ws?uid=...` connects and receives private DMs, follow alerts, and WebRTC call invites solely via query-string `uid`, without signed token verification, and sockets stay open after password change / revoke-other-sessions / ban. | Validate signed `token` & `sessionId` on `/ws` upgrade; reject revoked/banned connections; actively terminate open sockets on logout, revoke, password change, or ban. |
| **SEC-04** | Hardcoded Password Backdoors & Cleartext Password Storage | `src/services/api.ts:46–47, 434–436, 534–560`; `server.ts:686–687, 1874–1876, 2053–2067, 2289, 2403, 2676–2678` | Client exports `MASTER_ADMIN_HASH = sha256('admin123')` and offline fallback accepts `'admin123'` or `'123456'`. Backend stores cleartext `adminVisiblePassword` & `twoStepPassword` in `data/db.json`, returns passwords in `/api/admin/users`, and uses unsalted SHA-256. | Remove client `MASTER_ADMIN_HASH` & `'admin123'`/`'123456'` fallbacks; use salted `crypto.scryptSync` on server with seamless legacy SHA-256 upgrade on login; scrub cleartext password fields from DB and API responses. |
| **SEC-05** | OTP Leakage & Missing Auth Rate Limits | `server.ts:1683, 1996` | OTP endpoints return `code` in JSON whenever SMTP is unconfigured regardless of `NODE_ENV`, and auth/OTP/reset endpoints lack rate limiting (brute-force / OTP guessing risk). | Suppress OTP `code` in HTTP JSON when `NODE_ENV === 'production'`; apply sliding-window rate limits per IP/account across login, signup, OTP send/verify, and password reset routes. |
| **SEC-06** | Server-Side Request Forgery (SSRF) | `server.ts:10841, 10919, 11353, 11466`; `src/utils/socialLogic.ts:2241–2265` | URL proxy/reader/music-stream routes lack DNS resolution checks (`dns.lookup`), allow `0.0.0.0/8`, CGNAT `100.64.0.0/10`, IPv6 ULA/link-local/mapped (`fc00::/7`, `fe80::/10`, `::ffff:127.0.0.1`), integer/hex IP bypasses, and unsafe cross-origin redirects. | Add `assertSafePublicHttpUrl` performing host normalization + DNS lookup + full IPv4/IPv6 private-range rejection and safe manual redirect hop validation. |
| **SEC-07** | Stored/Rendered SVG XSS Sink | `src/utils/socialLogic.ts:2590`; `src/components/AiAssistantView.tsx:1451` | `normalizeAiImageSvg` permits `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, and `xlink:href`, and `AiAssistantView.tsx` mounts AI SVGs via `dangerouslySetInnerHTML`. | Strip dangerous SVG tags/attributes rigorously in `normalizeAiImageSvg` AND render AI SVGs strictly via `<img src="data:image/svg+xml;charset=utf-8,..." />`. |

---

### P1 — High-Priority Reliability, WebRTC & Media Issues

| ID | Category | Location | Issue | Remediation Plan |
|---|---|---|---|---|
| **RTC-01** | Missing Live WebRTC Diagnostics & Nat Feedback | `src/utils/webrtcCallLogic.ts`, `src/components/CallModal.tsx:1162, 1348` | `CallModal.tsx` lacks a real-time WebRTC Diagnostics inspector (ICE/signaling/connection state, selected local/remote candidate types `host`/`srflx`/`relay`, RTT ms, packet loss, jitter, bitrate, FPS, resolution), lacks duplicate-call launch guard, does not use `navigator.sendBeacon` `call_ended` on page unload, and does not show the required explicit NAT recovery failure banner when `onRecoveryExhausted` fires. | Add `getCallDiagnostics(pc)` + candidate-pair/RTP stats extractor in `webrtcCallLogic.ts`; wire toggleable live Diagnostics drawer, duplicate call guard, `beforeunload` beacon, and exact `"Unable to establish a reliable connection. Please check your network or try again later."` recovery banner in `CallModal.tsx`. |
| **UPL-01** | Unauthenticated Uploads & Weak File Validation | `server.ts:4363, 4563, 4593–4804` | Media/music upload routes lack auth; `persistDataUriMediaToDisk` falls back to `.bin`; `/api/music/upload` lacks magic-byte checks; `/api/uploads/:filename` lacks explicit path-confinement check and `X-Content-Type-Options: nosniff`. | Require session auth on uploads, enforce strict extension + magic-byte checks for images/video/audio (eliminate `.bin`), and add strict path confinement + `nosniff` headers on `/api/uploads/:filename`. |
| **CORS-01** | Permissive Wildcard CORS on Private Routes | `server.ts:1237–1250` | Global `Access-Control-Allow-Origin: *` allows arbitrary origins to issue credentialed/authenticated browser requests instead of restricting cross-origin access to configured/safe origins. | Restrict CORS to same-origin, configured `APP_URL`/`ALLOWED_ORIGINS`, or local dev/Capacitor schemes cleanly while avoiding wildcard `*` on private routes. |

---

### P2 — Performance, Architecture, Persistence & Lifecycle Issues

| ID | Category | Location | Issue | Remediation Plan |
|---|---|---|---|---|
| **PERF-01** | Missing Route/Modal Code Splitting | `src/App.tsx:16–35` | `App.tsx` eagerly imports all 15+ heavy views/modals (`WatchView`, `ReelsView`, `FeedView`, `ProfileView`, `MessagesView`, `AdminPanel`, `CallModal`, `ExploreView`, `WebSearchView`, `AiAssistantView`, `LiveMapView`, `SpacesView`, `RequestsView`, `ProblemReportSection`, `InstallModal`, `InAppBrowserModal`) into the initial bundle. | Lazy-load heavy views/modals with `React.lazy` + `<Suspense>` skeletons so initial login/feed startup loads only core code. |
| **REL-01** | Missing React View Error Boundaries | `src/App.tsx:1148–1413` | No React ErrorBoundary wraps dynamic views or `CallModal`; a render failure in Watch, Feed, Admin, or Calls crashes the entire SPA. | Create `NovaViewErrorBoundary.tsx` and wrap all lazy-loaded tabs and `CallModal` with graceful recovery UI. |
| **MEM-01** | Unrevoked `URL.createObjectURL` Previews | `src/components/CreatePostModal.tsx:52`, `src/components/FeedView.tsx:790` | Object URLs created for preview thumbnails/media are not revoked on replacement or component unmount, leaking browser blob memory over long sessions. | Revoke previous Object URLs cleanly in `useEffect` cleanup and replacement handlers. |
| **SYNC-01** | 24h Notes Stored Only in `localStorage` | `src/utils/superAppFeatures.ts`, `src/components/NoteBubbleModal.tsx` | 24-hour user Notes exist only locally in `localStorage`, preventing cross-device/other-user visibility and server-authoritative 24h expiration. | Add authenticated `/api/notes` GET/POST/DELETE with server-enforced 24h `expiresAt` purge + periodic cleanup, synced cleanly with `localStorage` cache. |
| **DATA-01** | Unbounded Feed/Message/Admin Payloads | `server.ts` (`/api/posts`, `/api/reels`, `/api/messages`, `/api/admin/*`) | List endpoints return entire collections when no query pagination (`limit`/`before`) is specified. | Add optional bounded `limit`/`offset` or cursor parameters while keeping default client compatibility intact. |

---

### P3 — Accessibility, UX & DevOps Hygiene

| ID | Category | Location | Issue | Remediation Plan |
|---|---|---|---|---|
| **A11Y-01** | Missing Reduced Motion & Focus Ring Consistency | `src/index.css`, `CallModal.tsx`, `NoteBubbleModal.tsx`, `AuthModal.tsx` | `@media (prefers-reduced-motion: reduce)` is missing; some custom overlays lack `role="dialog"` / `aria-modal="true"` / keyboard focus-visible rings. | Add global `prefers-reduced-motion` + `:focus-visible` ring utilities in `src/index.css`; ensure modals expose `role="dialog"`, `aria-modal="true"`, and descriptive `aria-label`s. |
| **DEV-01** | Missing Root NPM Scripts & ZIP `.env` Exclusion Check | `package.json`, `scripts/make_zip.py`, `.env.example` | `package.json` lacks `"typecheck"` and `"test"` scripts; `.env.example` lacks `SESSION_SECRET` / `ADMIN_INITIAL_PASSWORD`; `scripts/make_zip.py` excludes `.env` literally but not `.env.production`/`.env.local` or `.playwright-cli`. | Add `"typecheck"` & `"test"` scripts to `package.json`; document optional secrets in `.env.example`; tighten `scripts/make_zip.py` exclusions. |
