# Fixes Implemented

## Security & Authentication
- **`src/utils/authSecurity.ts`**: Implemented salted `scrypt` hashing (`N=16384, r=8, p=1`), legacy SHA-256 verification with automatic scrypt upgrade, HMAC-SHA256 `nova_v1` session token signing/verification, IPv4/IPv6/DNS-resolving SSRF guard (`assertSafePublicHttpUrl`, `fetchWithSafeRedirects`), magic-byte validator (`detectMagicMediaType`), path confinement (`resolveConfinedPath`), and sliding-window rate limiter (`createSlidingRateLimiter`).
- **`server.ts`**:
  - Migrated all stored user passwords to salted `scrypt` and removed cleartext `adminVisiblePassword` / `twoStepPassword` fields.
  - Enforced Bearer-token auth on protected API routes, admin routes, call signaling/TURN routes, and `POST/DELETE /api/notes`.
  - Normalized `role` coercion on `signSessionToken` calls and imported `isLegacySha256Hex`.
  - Aligned `ProfileNoteRecord` interface with persisted `POST /api/notes` shape (`text`, `moodEmoji`, `musicLabel`, `musicTrack`, `updatedAt`, `expiresAt`).
  - Added `/api/notes` endpoints with 24-hour TTL pruning, block/privacy filtering, and WebSocket `notes:updated` broadcasting.
- **`src/services/api.ts`**: Injected `Authorization: Bearer <token>`, cleared token on revoked/401 responses and dispatched `nova:session-revoked`, removed hardcoded password fallbacks and spoofable `x-admin-*` headers/query params, added `sendCallEndedBeacon`, and added `getNotes` / `upsertNote` / `deleteNote`.
- **`src/services/realtime.ts`**: Attached `&token=` on `/ws` URL and halted reconnects on close code `4001`, dispatching `nova:session-revoked`.
- **`src/components/AdminPanel.tsx` & `src/types/index.ts`**: Removed cleartext password columns/state; replaced with non-sensitive security indicators (`Scrypt Protected`, `2-Step On`/`Off`).
- **`src/components/AiAssistantView.tsx` & `src/utils/socialLogic.ts`**: Replaced `dangerouslySetInnerHTML` SVG output with safe `<img src="data:image/svg+xml;..." />` and stripped dangerous SVG elements/attributes.

## WebRTC Calling & Live Diagnostics
- **`src/utils/webrtcCallLogic.ts`**: Added `CallNetworkQuality`, `CallDiagnosticsSnapshot`, `classifyCallNetworkQuality`, and `getCallDiagnostics` using `pc.getStats()`.
- **`src/components/CallModal.tsx`**:
  - Added `role="dialog"`, `aria-modal="true"`, and descriptive `aria-label`.
  - Added live network quality indicator badge in header and a `Diagnostics` tab in the right studio drawer showing RTT, jitter, packet loss, bitrate, resolution/FPS, local/remote candidate types, and ICE/peer/signaling states.
  - Updated `[data-testid="call-recovery-banner"]` with clear recovery copy and both **Retry ICE** and **End Call** buttons.
  - Added `beforeunload` and `pagehide` handlers invoking `api.sendCallEndedBeacon(...)` and stopping active tracks.
- **`src/App.tsx`**: Guarded `handleInitiateCall` against duplicate simultaneous calls; handled global `nova:session-revoked` event; called `clearAuthToken()` on logout.

## Performance, Notes Sync, Memory & Accessibility
- **`src/components/NovaViewErrorBoundary.tsx`**: Added React error boundary isolating lazy-loaded views/modals with a **Reload View** action.
- **`src/App.tsx`**: Lazy-loaded 16 secondary views and modals via `React.lazy` + `<Suspense>` wrapped in `NovaViewErrorBoundary`.
- **`src/utils/superAppFeatures.ts` & `src/components/NoteBubbleModal.tsx` & `src/components/FeedView.tsx` & `src/components/ProfileView.tsx`**: Added `setAllActiveNotesCache` and wired server-synced 24h Notes (`api.getNotes`, `api.upsertNote`, `api.deleteNote`, WS `notes:updated`) with `localStorage` fallback.
- **`src/components/CreatePostModal.tsx` & `src/components/FeedView.tsx`**: Tracked and revoked `blob:` video preview URLs on replacement and unmount.
- **`src/index.css`**: Added `:focus-visible` keyboard outlines and `@media (prefers-reduced-motion: reduce)`.
- **`package.json` & `.env.example` & `scripts/make_zip.py`**: Added `typecheck` and `test` (`tsx --test`) scripts, documented optional `SESSION_SECRET` and `ADMIN_INITIAL_PASSWORD`, and excluded `.env` files (except `.env.example`) from ZIP archives.
