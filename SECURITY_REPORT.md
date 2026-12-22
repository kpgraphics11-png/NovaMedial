# Security Report

## Cryptographic & Authentication Hardening
- **Password Storage**: All 53 accounts in `data/db.json` were verified to use salted `scrypt` hashes (`scrypt$<salt>$<hash>`). Zero cleartext password fields (`adminVisiblePassword`, `twoStepPassword`) remain on disk.
- **Session Tokens**: Signed HMAC-SHA256 tokens (`nova_v1.<payload>.<signature>`) are issued on signup/login and validated server-side via timing-safe comparison (`crypto.timingSafeEqual`). If `SESSION_SECRET` is unset, an ephemeral 256-bit secret is generated per boot.
- **Admin Authorization**: Spoofable `x-admin-uid`, `x-admin-email`, and query parameter checks were removed from `src/services/api.ts` and rejected by the server (`403`).
- **WebSocket Security**: `/ws` requires a valid session token and forcibly closes revoked sessions with code `4001`.

## Live Endpoint Security Verification (`http://localhost:3000`)
| Check | Endpoint | HTTP Status | Result |
|---|---|---|---|
| Unauthenticated admin overview | `GET /api/admin/overview` | `403` | Blocked |
| Spoofed `x-admin-*` headers | `GET /api/admin/users` | `403` | Blocked |
| Spoofed query params | `GET /api/admin/users?adminEmail=kpgraphics11@gmail.com&adminUid=admin` | `403` | Blocked |
| SSRF cloud metadata | `GET /api/web-proxy?url=http://169.254.169.254/latest/meta-data/` | `400` | Blocked |
| SSRF IPv6-mapped loopback | `GET /api/web-proxy?url=http://[::ffff:127.0.0.1]:3000/api/health` | `400` | Blocked |
| SSRF localhost web reader | `GET /api/web-reader?url=http://127.0.0.1:3000/api/health` | `400` | Blocked |
| SSRF IPv6 music stream | `GET /api/music/stream?url=http://[::1]:3000/` | `400` | Blocked |
| Unauthenticated TURN credentials | `GET /api/calls/turn-credentials` | `401` | Blocked |
| Unauthenticated call signal | `POST /api/calls/signal` | `401` | Blocked |
| Unauthenticated note mutation | `POST /api/notes` | `401` | Blocked |
| Upload path traversal | `GET /api/uploads/..%2F..%2Fpackage.json` | `404` | Blocked |
| Version endpoint secret leak | `GET /api/app/version` | `200` | No secret exposed |

## Remaining Operational Recommendations
- Set a persistent `SESSION_SECRET` (≥ 32 random bytes) in production environment variables so sessions survive server restarts.
- Configure `TURN_URLS` and `TURN_SHARED_SECRET` (or `TURN_USERNAME`/`TURN_CREDENTIAL`) for reliable WebRTC relay behind strict symmetric NATs.
