# Environment Setup

Copy `.env.example` to `.env` for local development. Never commit `.env` files to source control.

| Variable | Required | Default / Behavior if Omitted | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | Optional (for AI features) | AI assistant endpoints degrade gracefully | Gemini API key for server-side AI features |
| `APP_URL` | Optional | Automatically inferred / injected in AI Studio | Public base URL for self-referential links |
| `SESSION_SECRET` | Recommended in prod | Ephemeral 256-bit random secret generated per boot | HMAC-SHA256 signing key for `nova_v1` session tokens (`>= 16` chars) |
| `ADMIN_INITIAL_PASSWORD` | Optional | Used only when seeding a brand-new database | Override initial admin seed password |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Optional | OTP emails fall back to server-side dev handling | Real SMTP inbox delivery for OTP & reports |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Optional | Falls back to public Google STUN servers | Static TURN relay credentials for WebRTC calls |
| `TURN_SHARED_SECRET`, `TURN_TTL_SECONDS` | Optional | `3600` seconds default TTL | Time-limited HMAC TURN credentials (coturn) |
