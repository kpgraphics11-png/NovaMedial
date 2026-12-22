# Performance Report

## Build Size & Archive Footprint
- **Production `dist/` directory**: **9.4 MB** (limit: 250 MB — **26× under limit**)
- **Clean source ZIP (`/tmp/nova-social-app.zip`)**: **4.0 MB** (`4,139,118` bytes)
- **Build time**: `4.04s` (`vite build` v8.3.5)

## Code-Splitting Breakdown (Post-Overhaul)
Secondary views and heavy modals are lazy-loaded on demand via `React.lazy` + `<Suspense>` wrapped in `NovaViewErrorBoundary`:

| Chunk | Raw Size | Gzip Size |
|---|---|---|
| `dist/assets/index-BoE80elI.js` (core app shell) | `596.85 kB` | `125.44 kB` |
| `dist/assets/react-vendor-C2dW4I4U.js` | `425.65 kB` | `129.53 kB` |
| `dist/assets/WatchView-VxzZrTax.js` | `272.84 kB` | `53.21 kB` |
| `dist/assets/WebSearchView-DTj0DaTb.js` | `126.57 kB` | `23.27 kB` |
| `dist/assets/AdminPanel-_3d9oGaf.js` | `123.37 kB` | `19.81 kB` |
| `dist/assets/ProfileView-eBXMI1N8.js` | `112.47 kB` | `18.54 kB` |
| `dist/assets/CallModal-ClODqblF.js` | `78.76 kB` | `18.40 kB` |
| `dist/assets/MessagesView-t6WpQCrt.js` | `74.43 kB` | `14.95 kB` |
| `dist/assets/AiAssistantView-WClznW6i.js` | `62.78 kB` | `14.97 kB` |
| `dist/assets/ReelsView-BJ_B9zPj.js` | `59.64 kB` | `12.47 kB` |
| `dist/assets/StoryViewer-Dvmw3s92.js` | `49.88 kB` | `10.65 kB` |
| `dist/assets/RequestsView-x5xbriyE.js` | `25.96 kB` | `4.91 kB` |
| `dist/assets/InstallModal-WPwgZYpP.js` | `22.25 kB` | `5.08 kB` |
| `dist/assets/CreatePostModal-LCsVpUpu.js` | `16.09 kB` | `4.30 kB` |
| `dist/assets/InAppBrowserModal-BfxXQ4R3.js` | `14.54 kB` | `3.98 kB` |
| `dist/assets/ExploreView-BBaDzULt.js` | `14.29 kB` | `3.97 kB` |
| `dist/assets/LiveMapView-DG7KcKos.js` | `12.64 kB` | `3.40 kB` |
| `dist/assets/SpacesView-Cy2Rugc4.js` | `7.39 kB` | `2.26 kB` |
| `dist/assets/index-C4OK8Bbj.css` | `232.51 kB` | `28.92 kB` |
| `dist/assets/music-catalog-CYWP8ZOM.js` (deferred data) | `3,269.82 kB` | `683.05 kB` |

## Runtime Memory Improvements
- Revoked video preview `blob:` URLs inside `CreatePostModal.tsx` and `FeedView.tsx` on replacement and unmount.
- Added `beforeunload`/`pagehide` media track stop + `sendCallEndedBeacon` in `CallModal.tsx`.
- Gated modal rendering (`InstallModal`, `InAppBrowserModal`, `CallModal`, `CreatePostModal`, `StoryViewer`) so their lazy bundles are only fetched when actually opened.
