# IMPLEMENTATION PLAN — NOVA Social Universe Overhaul

## Execution Strategy
All modifications preserve existing user data (`data/db.json`), features, routes, UI aesthetics, and the `< 250 MB` build/workspace budget.

### Step 1: Security & Cryptography Foundation (`src/utils/authSecurity.ts`, `src/utils/socialLogic.ts`)
- Create pure, unit-testable `src/utils/authSecurity.ts` providing:
  - Salted `crypto.scryptSync` password hashing (`scrypt$<salt>$<hash>`) + timing-safe verification + transparent upgrade check for legacy SHA-256 hashes.
  - HMAC-SHA256 session token signing/verification (`signSessionToken`, `verifySessionToken`, resolving secret from `process.env.SESSION_SECRET` or ephemeral CSPRNG secret).
  - Hardened SSRF URL/IP validation (`isPrivateOrReservedIp`, handling IPv4 `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `224/4+` & IPv6 `::`, `::1`, `fc00::/7`, `fe80::/10`, `::ffff:*`, integer/hex forms).
  - Magic-byte media sniffing (`detectSafeMediaType`) for JPEG/PNG/GIF/WEBP/MP4/WEBM/MP3/WAV/OGG/M4A/AAC/FLAC.
  - Path confinement guard (`resolveConfinedPath`).
  - Sliding-window in-memory `RateLimiter`.
- Harden `isPublicWebUrl` & `normalizeAiImageSvg` in `src/utils/socialLogic.ts` (blocking `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, dangerous URIs) and replace `dangerouslySetInnerHTML` SVG rendering in `src/components/AiAssistantView.tsx` with `<img src="data:image/svg+xml;charset=utf-8,..." />`.

### Step 2: Backend Overhaul (`server.ts`, `src/services/api.ts`, `src/services/realtime.ts`)
- Integrate `scrypt` password hashing + transparent legacy SHA-256 upgrade on sign-in.
- Scrub cleartext `adminVisiblePassword` & `twoStepPassword` from storage/API responses; support optional `ADMIN_INITIAL_PASSWORD` env for fresh bootstrap; keep existing `data/db.json` admin login working seamlessly without breaking any user account.
- Issue HMAC-SHA256 signed `token` on login/signup/authorized rehydrate; verify Bearer tokens via `verifyAdmin`, `requireAuth`, `requireSelfOrAdmin`, and `/ws` WebSocket upgrade; close open WebSockets immediately upon logout, session revocation, password change, or ban.
- Suppress OTP `code` from JSON in `NODE_ENV === 'production'`; apply `RateLimiter` on `/api/auth/*`, `/api/users/profile/change-password`, and OTP routes.
- Apply DNS-resolving SSRF guard (`assertSafePublicHttpUrl`) on `/api/web-reader`, `/api/px`, `/api/web-proxy`, and `/api/music/stream`.
- Authenticate upload routes, verify magic bytes (eliminate `.bin` fallback), and add `X-Content-Type-Options: nosniff` + `resolveConfinedPath` on `/api/uploads/:filename`.
- Add `/api/notes` GET/POST/DELETE with server-enforced 24h `expiresAt` purge + periodic cleanup; add bounded pagination support (`limit`) on feed/reels/messages/admin list queries; refine CORS origin validation.
- Update `src/services/api.ts` & `src/services/realtime.ts`: remove `MASTER_ADMIN_HASH` and `'admin123'`/`'123456'` client offline bypasses, persist server-issued `nova_auth_token`, send `Authorization: Bearer <token>` on requests and `?token=...` on `/ws`.

### Step 3: WebRTC Reliability & Live Diagnostics (`src/utils/webrtcCallLogic.ts`, `src/components/CallModal.tsx`)
- Keep public Google STUN servers as baseline; require auth on `/api/calls/turn-credentials`, `/api/calls/signal`, `/api/calls/poll/:uid` (preserving `TURN_*` as optional).
- Add `CallDiagnosticsSnapshot` & `getCallDiagnostics(pc)` in `webrtcCallLogic.ts` (connection/ICE/signaling states, selected local/remote candidate types `host`/`srflx`/`relay`, RTT ms, packet loss, jitter ms, inbound/outbound Kbps, FPS, resolution).
- Enhance `CallModal.tsx`:
  - Toggleable live WebRTC Diagnostics drawer with real-time stats polling.
  - Explicit NAT/ICE recovery-exhausted banner: `"Unable to establish a reliable connection. Please check your network or try again later."` + Retry/End buttons.
  - `beforeunload` `navigator.sendBeacon` `call_ended` cleanup and duplicate simultaneous call prevention in `App.tsx`.

### Step 4: Performance, Notes Sync, Error Boundaries & Accessibility
- Create `src/components/NovaViewErrorBoundary.tsx` and convert 15 heavy views/modals in `src/App.tsx` to `React.lazy` + `<Suspense>` skeletons + error boundaries.
- Connect `NoteBubbleModal.tsx` / `FeedView.tsx` / `ProfileView.tsx` / `superAppFeatures.ts` to `/api/notes` (24h TTL server sync + local cache).
- Fix `URL.createObjectURL` memory leaks in `CreatePostModal.tsx` and `FeedView.tsx`.
- Update `src/index.css` with `@media (prefers-reduced-motion: reduce)` & `:focus-visible` rings; audit modal ARIA attributes (`role="dialog"`, `aria-modal="true"`) across `CallModal.tsx`, `NoteBubbleModal.tsx`, `AuthModal.tsx`, `Navbar.tsx`, `Sidebar.tsx`.

### Step 5: Automated Testing, Browser Verification, Clean ZIP & Final Docs
- Update `package.json` (`typecheck`, `test` scripts), `.env.example`, and `scripts/make_zip.py`.
- Author `src/utils/authSecurity.test.ts`, extend `src/utils/webrtcCallLogic.test.ts`, and execute end-to-end HTTP security PoC verification against live backend routes.
- Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` + `compile_applet` & `lint_applet`.
- Verify live rendering on Desktop (`1440x900`) and Mobile (`390x844` / `320x568`) via Playwright (`playwright-cli`), confirming 0 console/page/5xx errors, dark & light themes, and clean build footprint `< 250 MB`.
- Build clean `/tmp/nova-social-app.zip` and author all Phase 8 reports & `walkthrough.md`.
