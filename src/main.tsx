import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {
  normalizeServerBaseUrl,
  NOVA_LOGO_FALLBACK_SVG,
  resolveAppLogoUrl,
  SHARED_PUBLIC_APP_URL
} from './utils/socialLogic.ts';

import {
  applyHardAppUpdate,
  isChunkLoadErrorMessage
} from './utils/appUpdater.ts';

// Suppress benign Vite dev-server HMR WebSocket notifications in sandboxed environments
// and auto-recover seamlessly if a republish invalidated older lazy JS chunks
if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (event) => {
      if (
        event &&
        event.message &&
        (event.message.includes('WebSocket closed without opened') ||
          event.message.includes('@vite/client') ||
          (event.filename && event.filename.includes('@vite/client')))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return true;
      }
      if (event && isChunkLoadErrorMessage(event.message)) {
        event.preventDefault();
        applyHardAppUpdate().catch(() => {});
        return true;
      }
    },
    true
  );

  window.addEventListener('unhandledrejection', (event) => {
    const msg = event?.reason?.message || String(event?.reason || '');
    if (isChunkLoadErrorMessage(msg)) {
      event.preventDefault();
      applyHardAppUpdate().catch(() => {});
    }
  });

  window.addEventListener('vite:preloadError', (event: Event) => {
    event.preventDefault();
    applyHardAppUpdate().catch(() => {});
  });

  // Never let a dev or iframe Service Worker hijack AI Studio Preview navigation/cookie checks.
  // Register the PWA Service Worker only on top-level production HTTP/HTTPS windows.
  const isInIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (window.location.protocol !== 'file:' && 'serviceWorker' in navigator) {
    if (isInIframe || !import.meta.env.PROD) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          regs.forEach((r) => {
            r.unregister().catch(() => {});
          });
        })
        .catch(() => {});
    } else {
      try {
        let reloadedForSwUpdate = false;
        const triggerSwReload = () => {
          if (reloadedForSwUpdate) return;
          reloadedForSwUpdate = true;
          applyHardAppUpdate().catch(() => {});
        };

        navigator.serviceWorker.addEventListener('controllerchange', triggerSwReload);

        const updateSW = registerSW({
          immediate: true,
          onNeedRefresh() {
            updateSW(true).catch(() => {});
            triggerSwReload();
          },
          onRegisteredSW(_swUrl, registration) {
            if (!registration) return;
            const checkSwUpdate = () => {
              registration.update().catch(() => {});
            };
            checkSwUpdate();
            setInterval(checkSwUpdate, 60000);
            document.addEventListener('visibilitychange', () => {
              if (document.visibilityState === 'visible') checkSwUpdate();
            });
            window.addEventListener('focus', checkSwUpdate);
            window.addEventListener('online', checkSwUpdate);
          },
          onRegisterError() {
            // Non-fatal in restricted/sandboxed preview frames
          }
        });
      } catch {}
    }
  }

  // Upgrade any stale private ais-dev URL cached on older phones to the live public app server
  try {
    const savedServer = localStorage.getItem('nova_api_server_url');
    if (savedServer && /\/\/ais-dev-/i.test(savedServer)) {
      localStorage.setItem('nova_api_server_url', normalizeServerBaseUrl(savedServer, SHARED_PUBLIC_APP_URL));
    }
  } catch {}
}

// Automatically handle Android APK file:/// environment
if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('/')) {
      const server = normalizeServerBaseUrl(
        localStorage.getItem('nova_api_server_url'),
        SHARED_PUBLIC_APP_URL
      );
      url = `${server}${url}`;
    }
    return origFetch(url, init);
  };
}

class NovaErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorMsg: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMsg: error?.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#0A0A0C] text-zinc-100 flex items-center justify-center p-6">
          <div className="max-w-sm w-full bg-zinc-900 border border-zinc-800 rounded-2xl p-6 text-center space-y-4">
            <img
              src={resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.dataset.fallbackTried) {
                  img.dataset.fallbackTried = '1';
                  img.src = NOVA_LOGO_FALLBACK_SVG;
                }
              }}
              alt="NOVA"
              className="w-14 h-14 mx-auto rounded-2xl object-cover"
            />
            <h2 className="text-lg font-bold">NOVA Preview Recovery</h2>
            <p className="text-xs text-zinc-400 break-words">{this.state.errorMsg}</p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer"
              >
                Reload NOVA
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem('nova_user_session');
                  } catch {}
                  window.location.reload();
                }}
                className="w-full py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold cursor-pointer"
              >
                Reset Session &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <NovaErrorBoundary>
    <App />
  </NovaErrorBoundary>
);

