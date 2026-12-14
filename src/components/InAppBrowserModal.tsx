import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../services/api.ts';
import { ReadableWebDocument, classifyNovaInAppUrl, unwrapProxiedExternalUrl } from '../utils/socialLogic.ts';

interface InAppBrowserEntry {
  url: string;
  title: string;
  loading: boolean;
  viewMode: 'iframe' | 'reader';
  document?: ReadableWebDocument | null;
  error?: string;
}

interface InAppBrowserModalProps {
  target: { url: string; title?: string } | null;
  onClose: () => void;
  onRouteSpecialUrl?: (rawUrl: string, title?: string) => boolean;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const InAppBrowserModal: React.FC<InAppBrowserModalProps> = ({
  target,
  onClose,
  onRouteSpecialUrl,
  onShowToast
}) => {
  const [history, setHistory] = useState<InAppBrowserEntry[]>([]);
  const [forwardStack, setForwardStack] = useState<InAppBrowserEntry[]>([]);
  const [addressDraft, setAddressDraft] = useState('');
  const [iframeRevision, setIframeRevision] = useState(0);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const activeEntry = history.length > 0 ? history[history.length - 1] : null;

  const openUrl = useCallback(
    async (rawUrl: string, title?: string, preferredMode: 'iframe' | 'reader' = 'iframe', clearForward = true) => {
      const trimmed = String(rawUrl || '').trim();
      if (!trimmed) return;
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

      if (onRouteSpecialUrl) {
        const cls = classifyNovaInAppUrl(normalized);
        if (cls.kind !== 'web' && cls.kind !== 'invalid') {
          if (onRouteSpecialUrl(normalized, title)) {
            return;
          }
        }
      }

      if (clearForward) setForwardStack([]);
      setAddressDraft(normalized);

      let resolvedTitle = title || normalized;
      try {
        resolvedTitle = title || new URL(normalized).hostname.replace(/^www\./, '');
      } catch {}

      const initialEntry: InAppBrowserEntry = {
        url: normalized,
        title: resolvedTitle,
        loading: true,
        viewMode: preferredMode
      };
      setHistory((prev) => [...prev, initialEntry]);

      if (preferredMode === 'reader') {
        try {
          const data = await api.readWebPage(normalized);
          setHistory((prev) =>
            prev.map((item, idx) =>
              idx === prev.length - 1 && item.url === normalized
                ? {
                    ...item,
                    loading: false,
                    title: data.document.title || item.title,
                    document: data.document
                  }
                : item
            )
          );
        } catch (err: any) {
          setHistory((prev) =>
            prev.map((item, idx) =>
              idx === prev.length - 1 && item.url === normalized
                ? {
                    ...item,
                    loading: false,
                    error: err?.message || 'Unable to load Clean Reader for this page.'
                  }
                : item
            )
          );
        }
      } else {
        setTimeout(() => {
          setHistory((prev) =>
            prev.map((item, idx) =>
              idx === prev.length - 1 && item.url === normalized && item.loading
                ? { ...item, loading: false }
                : item
            )
          );
        }, 4500);
      }
    },
    [onRouteSpecialUrl]
  );

  useEffect(() => {
    if (!target?.url) {
      setHistory([]);
      setForwardStack([]);
      setAddressDraft('');
      return;
    }
    setHistory([]);
    setForwardStack([]);
    void openUrl(target.url, target.title, 'iframe', true);
  }, [target?.url, target?.title]);

  useEffect(() => {
    if (!activeEntry) return;
    const handleProxyMessage = (event: MessageEvent) => {
      const data = event?.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'nova-proxy-switch-reader') {
        if (activeEntry.viewMode !== 'reader') {
          void handleToggleMode();
        }
        return;
      }
      if (data.type === 'nova-proxy-url-sync' && typeof data.url === 'string') {
        const cleanUrl = unwrapProxiedExternalUrl(data.url);
        if (cleanUrl && /^https?:\/\//i.test(cleanUrl) && !cleanUrl.includes('/api/web-proxy')) {
          setAddressDraft(cleanUrl);
        }
        return;
      }
      if (data.type === 'nova-proxy-site-search' && typeof data.requestId === 'string') {
        const searchQuery = String(data.query || '').trim();
        const requestId = data.requestId;
        const targetWin = event.source as WindowProxy | null;
        if (!searchQuery || !targetWin) return;
        api
          .searchWeb(searchQuery)
          .then((payload) => {
            targetWin.postMessage({ type: 'nova-proxy-site-search-result', requestId, payload }, '*');
          })
          .catch((err: any) => {
            targetWin.postMessage(
              { type: 'nova-proxy-site-search-result', requestId, error: err?.message || 'Search failed.' },
              '*'
            );
          });
        return;
      }
      if (data.type === 'nova-proxy-ai-ask' && typeof data.requestId === 'string') {
        const message = String(data.message || '').trim();
        const requestId = data.requestId;
        const targetWin = event.source as WindowProxy | null;
        if (!message || !targetWin) return;
        api
          .askAiChat('', message, [], [], { mode: 'chat' })
          .then((payload) => {
            targetWin.postMessage({ type: 'nova-proxy-ai-answer', requestId, payload }, '*');
          })
          .catch((err: any) => {
            targetWin.postMessage(
              { type: 'nova-proxy-ai-answer', requestId, error: err?.message || 'Request failed.' },
              '*'
            );
          });
        return;
      }
      if (data.type !== 'nova-proxy-navigate') return;
      const nextUrl = String(data.url || '').trim();
      if (!nextUrl || nextUrl === activeEntry.url) return;
      if (onRouteSpecialUrl && classifyNovaInAppUrl(nextUrl).kind !== 'web') {
        if (onRouteSpecialUrl(nextUrl)) return;
      }
      setAddressDraft(nextUrl);
      setHistory((prev) => [
        ...prev,
        {
          url: nextUrl,
          title: (() => {
            try {
              return new URL(nextUrl).hostname.replace(/^www\./, '');
            } catch {
              return nextUrl;
            }
          })(),
          loading: false,
          viewMode: 'iframe'
        }
      ]);
      setForwardStack([]);
    };
    window.addEventListener('message', handleProxyMessage);
    return () => window.removeEventListener('message', handleProxyMessage);
  }, [activeEntry?.url, activeEntry?.viewMode, onRouteSpecialUrl]);

  if (!target || !activeEntry) return null;

  const handleBack = () => {
    if (history.length > 1) {
      const top = history[history.length - 1];
      setHistory((prev) => prev.slice(0, -1));
      setForwardStack((prev) => [top, ...prev]);
      const nextUrl = history[history.length - 2]?.url || '';
      setAddressDraft(nextUrl);
    } else {
      onClose();
    }
  };

  const handleForward = () => {
    if (forwardStack.length === 0) return;
    const next = forwardStack[0];
    setForwardStack((prev) => prev.slice(1));
    setHistory((prev) => [...prev, next]);
    setAddressDraft(next.url);
  };

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = addressDraft.trim();
    if (!raw) return;
    if (/^https?:\/\//i.test(raw) || /^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(raw) || raw.startsWith('@')) {
      if (raw.startsWith('@') && onRouteSpecialUrl) {
        if (onRouteSpecialUrl(`https://www.youtube.com/${raw}`)) return;
      }
      void openUrl(raw, undefined, activeEntry.viewMode, true);
    } else {
      void openUrl(`https://duckduckgo.com/?q=${encodeURIComponent(raw)}`, raw, 'iframe', true);
    }
  };

  const handleToggleMode = async () => {
    const nextMode: 'iframe' | 'reader' = activeEntry.viewMode === 'reader' ? 'iframe' : 'reader';
    if (nextMode === 'reader' && !activeEntry.document) {
      setHistory((prev) =>
        prev.map((item, idx) =>
          idx === prev.length - 1 ? { ...item, viewMode: 'reader', loading: true, error: undefined } : item
        )
      );
      try {
        const data = await api.readWebPage(activeEntry.url);
        setHistory((prev) =>
          prev.map((item, idx) =>
            idx === prev.length - 1
              ? { ...item, viewMode: 'reader', loading: false, title: data.document.title || item.title, document: data.document }
              : item
          )
        );
      } catch (err: any) {
        setHistory((prev) =>
          prev.map((item, idx) =>
            idx === prev.length - 1
              ? { ...item, viewMode: 'reader', loading: false, error: err?.message || 'Unable to render reader view.' }
              : item
          )
        );
      }
    } else {
      setHistory((prev) =>
        prev.map((item, idx) => (idx === prev.length - 1 ? { ...item, viewMode: nextMode, loading: false } : item))
      );
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(activeEntry.url);
      setCopiedUrl(true);
      onShowToast?.('Link copied inside NOVA!', 'success');
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      onShowToast?.(activeEntry.url, 'info');
    }
  };

  return (
    <div
      data-testid="global-in-app-browser"
      className="fixed inset-0 z-[70] bg-white flex flex-col overflow-hidden"
    >
      <div className="w-full h-full bg-white flex flex-col overflow-hidden">
        {/* Chrome Custom Tab Top Bar */}
        <div className="px-2 sm:px-4 py-2 border-b border-zinc-200 bg-white flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <button
              type="button"
              data-testid="global-browser-back"
              onClick={handleBack}
              className="px-2 sm:px-2.5 py-1.5 rounded-full hover:bg-zinc-100 text-zinc-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              title={history.length > 1 ? 'Back' : 'Close Viewer'}
            >
              <i className="fa-solid fa-arrow-left text-sm"></i>
              <span className="hidden sm:inline">{history.length > 1 ? 'Back' : 'NOVA'}</span>
            </button>
            <button
              type="button"
              data-testid="global-browser-forward"
              disabled={forwardStack.length === 0}
              onClick={handleForward}
              aria-label="Forward"
              className="hidden sm:flex w-8 h-8 rounded-full hover:bg-zinc-100 disabled:opacity-30 text-zinc-700 text-xs items-center justify-center cursor-pointer shrink-0 transition-colors"
              title="Forward"
            >
              <i className="fa-solid fa-arrow-right"></i>
            </button>
            <form
              onSubmit={handleAddressSubmit}
              className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-[#f1f3f4] hover:bg-[#e8eaed] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#1a73e8] border border-transparent focus-within:border-[#1a73e8]/30 transition-all"
            >
              <i className="fa-solid fa-lock text-[11px] text-[#188038] shrink-0"></i>
              <input
                type="text"
                data-testid="global-browser-address"
                aria-label="In-app browser address"
                value={addressDraft}
                onChange={(e) => setAddressDraft(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                placeholder="Search or enter website URL"
                className="w-full min-w-0 bg-transparent text-[13px] font-normal text-[#202124] focus:outline-none truncate"
              />
            </form>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <button
              type="button"
              data-testid="global-browser-copy"
              onClick={handleCopyUrl}
              className="hidden sm:flex px-2.5 py-1.5 rounded-full hover:bg-zinc-100 text-zinc-700 text-[11px] font-medium items-center gap-1 cursor-pointer transition-colors"
              title="Copy link"
            >
              <i className={`fa-solid ${copiedUrl ? 'fa-check text-[#188038]' : 'fa-link'}`}></i>
              <span className="hidden md:inline">{copiedUrl ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              data-testid="global-browser-mode"
              onClick={handleToggleMode}
              className="px-2 sm:px-2.5 py-1.5 rounded-full bg-[#e8f0fe] text-[#1a73e8] text-[11px] font-semibold hover:bg-[#d2e3fc] cursor-pointer transition-colors"
            >
              {activeEntry.viewMode === 'reader' ? 'Live Site' : 'Reader'}
            </button>
            <button
              type="button"
              aria-label="Reload page"
              onClick={() => setIframeRevision((r) => r + 1)}
              className="w-8 h-8 rounded-full hover:bg-zinc-100 text-zinc-600 flex items-center justify-center text-xs cursor-pointer transition-colors"
              title="Reload"
            >
              <i className={`fa-solid fa-rotate-right ${activeEntry.loading ? 'fa-spin' : ''}`}></i>
            </button>
            <a
              href={activeEntry.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open original page in browser tab"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full hover:bg-zinc-100 text-[#1a73e8] text-[11px] font-semibold transition-colors"
              title="Open Original Site"
            >
              <span>Open</span>
              <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
            </a>
            <button
              type="button"
              data-testid="global-browser-close"
              aria-label="Close in-app browser"
              onClick={onClose}
              className="w-8 h-8 rounded-full hover:bg-zinc-100 text-zinc-700 flex items-center justify-center text-sm cursor-pointer transition-colors"
              title="Close"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        {/* Viewport */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-white text-[#202124] relative">
          {activeEntry.viewMode === 'iframe' ? (
            <>
              {activeEntry.loading && (
                <div className="absolute top-0 left-0 right-0 h-[2px] bg-[#e8f0fe] overflow-hidden z-10 pointer-events-none">
                  <div className="h-full w-1/2 bg-[#1a73e8] animate-pulse" />
                </div>
              )}
              <iframe
                key={`${activeEntry.url}-${iframeRevision}`}
                src={api.getWebProxyUrl(activeEntry.url)}
                title={activeEntry.title}
                onLoad={() => {
                  setHistory((prev) =>
                    prev.map((item, idx) =>
                      idx === prev.length - 1 && item.url === activeEntry.url ? { ...item, loading: false } : item
                    )
                  );
                }}
                className="w-full h-full border-0 bg-white block"
                sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
                data-testid="global-browser-iframe"
              />
            </>
          ) : activeEntry.loading ? (
            <div className="p-6 max-w-2xl mx-auto space-y-4 animate-pulse">
              <div className="h-6 w-3/4 bg-zinc-200 rounded-lg"></div>
              <div className="h-4 w-1/2 bg-zinc-200 rounded"></div>
              <div className="h-40 w-full bg-zinc-200 rounded-xl"></div>
            </div>
          ) : activeEntry.error ? (
            <div className="p-8 max-w-md mx-auto text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto text-xl">
                <i className="fa-solid fa-triangle-exclamation"></i>
              </div>
              <h3 className="text-sm font-bold text-[#202124]">
                Clean Reader unavailable for this site
              </h3>
              <p className="text-xs text-[#5f6368]">{activeEntry.error}</p>
              <button
                type="button"
                onClick={handleToggleMode}
                className="px-4 py-2 rounded-full bg-[#1a73e8] text-white text-xs font-semibold cursor-pointer"
              >
                Switch to Live Site View
              </button>
            </div>
          ) : activeEntry.document ? (
            <article className="max-w-3xl mx-auto p-5 sm:p-8 space-y-5">
              <header className="space-y-2 border-b border-zinc-200 pb-4">
                <p className="text-xs font-semibold text-[#1a73e8]">{activeEntry.document.siteName}</p>
                <h1 className="text-xl sm:text-2xl font-bold text-[#202124] leading-tight">
                  {activeEntry.document.title}
                </h1>
                {activeEntry.document.description && (
                  <p className="text-sm text-[#3c4043] leading-relaxed">
                    {activeEntry.document.description}
                  </p>
                )}
              </header>

              {activeEntry.document.image && (
                <img
                  src={activeEntry.document.image}
                  alt={activeEntry.document.title}
                  className="w-full max-h-80 object-cover rounded-2xl border border-zinc-200"
                />
              )}

              <div className="space-y-3.5 text-sm sm:text-base text-[#3c4043] leading-relaxed">
                {activeEntry.document.sections.map((sec, idx) =>
                  sec.type === 'heading' ? (
                    <h2 key={idx} className="text-base sm:text-lg font-bold text-[#202124] pt-2">
                      {sec.text}
                    </h2>
                  ) : (
                    <p key={idx}>{sec.text}</p>
                  )
                )}
              </div>

              {activeEntry.document.links.length > 0 && (
                <div className="pt-4 border-t border-zinc-200">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#5f6368] mb-2">
                    Links on this page
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {activeEntry.document.links.slice(0, 10).map((lnk, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => openUrl(lnk.url, lnk.title, 'reader', true)}
                        className="px-3 py-1.5 rounded-full bg-[#f1f3f4] hover:bg-[#e8f0fe] text-xs font-medium text-[#1a73e8] cursor-pointer truncate max-w-xs transition-colors"
                      >
                        {lnk.title || lnk.url}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          ) : null}
        </div>
      </div>
    </div>
  );
};
