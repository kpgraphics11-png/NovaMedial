# Test Results

## Automated Checks
1. **TypeScript Typecheck** (`npm run typecheck` -> `tsc --noEmit`):
   - Result: **PASS** (exit code `0`, `0` errors)
2. **Unit Tests** (`npm test` -> `tsx --test src/utils/*.test.ts`):
   - Result: **PASS** (`225` tests across `3` suites: `225` passed, `0` failed, `0` cancelled, `0` skipped, duration `8.3s`)
   - Newly added / expanded test suites:
     - `src/utils/authSecurity.test.ts` (salted scrypt hashing & legacy SHA-256 upgrade, HMAC token signing/verification/tampering/expiry, SSRF IPv4/IPv6/DNS-mocked checks, magic-byte validation, path confinement, sliding-window rate limiter)
     - `src/utils/webrtcCallLogic.test.ts` (added `classifyCallNetworkQuality` & `getCallDiagnostics` covering RTT, jitter, packet loss, bitrate, resolution/FPS, and candidate types)
3. **Production Build & Lint**:
   - `npm run build`: **PASS** (`4.04s`, PWA precache `40` entries / `5894.25 KiB`)
   - `compile_applet`: **PASS** (`Build succeeded - the applet is compiled`)
   - `lint_applet`: **PASS** (`Linting completed successfully`)
4. **Live HTTP API & Security PoCs** (`http://localhost:3000`):
   - `GET /api/health` -> `200` (`users: 53`)
   - `GET /api/notes` -> `200` (`notes` object)
   - `GET /api/admin/overview` (unauth) -> `403`
   - `GET /api/admin/users` (spoofed `x-admin-*` headers) -> `403`
   - `GET /api/admin/users?adminEmail=kpgraphics11@gmail.com&adminUid=admin` -> `403`
   - `GET /api/web-proxy?url=http://169.254.169.254/latest/meta-data/` -> `400`
   - `GET /api/web-proxy?url=http://[::ffff:127.0.0.1]:3000/api/health` -> `400`
   - `GET /api/web-reader?url=http://127.0.0.1:3000/api/health` -> `400`
   - `GET /api/music/stream?url=http://[::1]:3000/` -> `400`
   - `GET /api/calls/turn-credentials` (unauth) -> `401`
   - `POST /api/calls/signal` (unauth) -> `401`
   - `POST /api/notes` (unauth) -> `401`
   - `GET /api/uploads/..%2F..%2Fpackage.json` -> `404`
5. **Data Hygiene Check** (`data/db.json`):
   - Users: `53`
   - Cleartext password fields (`adminVisiblePassword`, `twoStepPassword`): `0`
   - Unmigrated password hashes: `0`
6. **Headless Chromium Browser Verification** (`playwright-cli`):
   - Desktop `1440×900` (dark & light): **PASS** (`0` console errors, `0` warnings)
   - Mobile `390×844`: **PASS** (`scrollWidth: 390`, `innerWidth: 390`, `overflow: false`)
   - Mobile `320×568`: **PASS** (`scrollWidth: 320`, `innerWidth: 320`, `overflow: false`)
   - Temporary `.playwright-cli/` directory removed after session close.
