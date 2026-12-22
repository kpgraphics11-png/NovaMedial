# NOVA — Social Universe: System Architecture

## 1. Platform Overview
**NOVA — Social Universe** (`nova-social-app`, `park.co.in`) is a full-stack real-time social platform built as a single-server Node.js/Express application paired with a React 19 + TypeScript + Tailwind CSS v4 Single Page Application (SPA) and PWA/Capacitor APK support.

## 2. Repository & Runtime Topology
```
/app/applet
├── server.ts                  # Unified Express HTTP + WebSocket (/ws) + static SPA + dev Vite server (Port 3000)
├── vite.config.ts             # Vite 8 build, chunk splitting, Workbox PWA manifest & service worker
├── package.json               # Express 4, ws, @google/genai, ytdl-core, yt-search, React 19, Vite 8
├── data/
│   ├── db.json                # Persistent JSON datastore (users, posts, stories, reels, messages, signals, reports, locations, notes)
│   └── uploads/               # Uploaded media & audio chunks stored safely on disk (/api/uploads/*)
├── public/                    # Static icons, logos, manifest assets
├── scripts/make_zip.py        # Clean production/source ZIP exporter (/tmp/nova-social-app.zip)
└── src/
    ├── App.tsx                # Authenticated shell, navigation, real-time WS + call invite overlay, lazy view boundaries
    ├── main.tsx               # App bootstrap, theme init, PWA registration
    ├── types/index.ts         # Shared TypeScript domain contracts
    ├── services/
    │   ├── api.ts             # Typed REST client with retry, bearer token injection, offline fallbacks
    │   └── realtime.ts        # Reconnecting WebSocket client (/ws) with heartbeat & token auth
    ├── utils/
    │   ├── authSecurity.ts    # Pure security primitives (scrypt hashing, HMAC session tokens, SSRF IP checks, magic-byte validation, rate limits)
    │   ├── webrtcCallLogic.ts # Perfect Negotiation controller, ICE recovery, diagnostics, transceiver & display state helpers
    │   ├── socialLogic.ts     # Shared social permissions, URL classification, SVG sanitizer, formatting logic
    │   ├── superAppFeatures.ts# 24h Notes, highlights, creator analytics, stickers
    │   └── *.test.ts          # Native node:test suites
    └── components/
        ├── FeedView.tsx       # Home social feed, stories strip, 24h notes, posts, reactions
        ├── ExploreView.tsx    # Discovery, trending posts/reels, creator search
        ├── ReelsView.tsx      # Vertical 9:16 video feed with music sync & timeline audio segments
        ├── WatchView.tsx      # Long-form streaming, channel browsing, offline caching, PiP
        ├── MessagesView.tsx   # Encrypted-style real-time DMs, audio/media messages, stickers, call triggers
        ├── CallModal.tsx      # 1:1 HD voice & video WebRTC call studio with live diagnostics & adaptive audio
        ├── NoteBubbleModal.tsx# 24-hour status & music note composer (server-synced + local fallback)
        ├── ProfileView.tsx    # Creator profile, grid, highlights, insights, security settings
        ├── StoryViewer.tsx    # Fullscreen uncropped story playback with stickers, music, reactions & download gating
        ├── CreatePostModal.tsx# Post/Story/Reel composer with crop/trim/stickers & 26k+ track music picker
        ├── AiAssistantView.tsx# Gemini AI Assistant, Research, SVG studio & support diagnostics
        ├── AdminPanel.tsx     # Operator moderation console (users, reports, bans, email approvals, live locations)
        ├── SpacesView.tsx     # Audio/community rooms
        ├── LiveMapView.tsx    # Live geolocation discovery map
        └── AuthModal.tsx      # Sign-in, signup, OTP verification, 2-step & triple-email recovery
```

## 3. Backend Subsystem Breakdown (`server.ts`)
1. **Authentication & Session Layer**:
   - User registry persisted in `data/db.json`.
   - Salted `scrypt` password hashing (`scrypt$<salt>$<hash>`) with seamless upgrade of legacy SHA-256 user records on sign-in.
   - Server-issued HMAC-SHA256 bearer tokens (`nova_sess_v1`) bound to `uid`, `sessionId`, and `role`.
   - Session revocation list enforced on HTTP routes and active WebSocket termination.
2. **Real-Time Communication Layer**:
   - `ws` WebSocket server at `/ws` authenticating `?uid=&sessionId=&token=`.
   - Multi-connection tracking (`connectionsByUid`, `socketsBySession`) updating live online/offline presence.
   - Monotonic sequence-numbered `callSignals` queue supporting WebSocket delivery + HTTP polling fallback (`/api/calls/poll/:uid`).
   - WebRTC STUN (`stun.l.google.com:19302`) baseline + optional ephemeral HMAC-SHA1 TURN REST credentials (`/api/calls/turn-credentials`).
3. **Social & Media Endpoints**:
   - Posts (`/api/posts*`), Stories (`/api/stories*`), Reels (`/api/reels*`), Notes (`/api/notes*` with 24h server TTL), Messages (`/api/messages*`), Follow/Download requests, Reports, Locations, Admin moderation (`/api/admin/*`).
   - Media storage & streaming (`/api/media/upload`, `/api/music/upload`, `/api/uploads/:filename`) with magic-byte verification and strict directory confinement.
4. **Proxy, Watch & AI Subsystems**:
   - SSRF-guarded external reader/proxy routes (`/api/web-reader`, `/api/px`, `/api/web-proxy`, `/api/music/stream`) validating DNS resolution and blocking loopback/private/link-local/CGNAT/ULA ranges.
   - Gemini (`@google/genai`) server-side proxy endpoints ensuring API keys stay strictly on the server.

## 4. Client State & Data Flow
- `App.tsx` manages authenticated `currentUser`, lazy-loads heavy feature views inside `NovaViewErrorBoundary` + `<Suspense>`, synchronizes feed/stories/reels/notes/unread counts via `src/services/api.ts`, and maintains real-time WebSocket signaling via `src/services/realtime.ts`.
- Persistent preferences and offline caches reside in `localStorage` / IndexedDB (`watchDownloadManager.ts`), while core social/profile/security/note records sync authoritatively with `server.ts`.
