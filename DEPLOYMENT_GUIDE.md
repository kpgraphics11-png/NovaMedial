# Deployment Guide

## Prerequisites
- Node.js 22+
- npm 10+
- Python 3 (optional, for creating clean release archives via `scripts/make_zip.py`)

## Build & Start Commands
```bash
npm install
npm run typecheck
npm test
npm run build
npm start
```
The production server serves the compiled Vite bundle from `dist/` and mounts all Express API + WebSocket (`/ws`) routes on port `3000` (or `process.env.PORT`).

## Creating a Clean Release ZIP
```bash
python3 scripts/make_zip.py /tmp/nova-social-app.zip
```
The script excludes `node_modules`, `dist`, `.git`, `.aistudio`, `.playwright-cli`, `data`, `downloads`, and `.env` files (retaining `.env.example`).

## Verification Before Going Live
1. Confirm `npm run typecheck && npm test && npm run build` exits `0`.
2. Confirm `GET /api/health` returns `200`.
3. Configure persistent `SESSION_SECRET` and optional `TURN_*` credentials in your hosting platform's secret manager.
4. Serve behind HTTPS so camera, microphone, and WebRTC `getUserMedia` APIs operate in a secure context.
