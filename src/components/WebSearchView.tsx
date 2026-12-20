import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../services/api.ts';
import {
  AiGroundingSource,
  User,
  YouTubeVideoItem,
  WebImageResult,
  WebNewsResult,
  WebBookResult,
  WebPlaceResult,
  WebInstantToolResult,
  WebBookmarkItem
} from '../types/index.ts';
import {
  ReadableWebDocument,
  classifyNovaInAppUrl,
  convertUnitValue,
  normalizeColorToolInput,
  removeRecentQuery,
  resolveNovaSearchIdentityMode,
  resolveWebAddressInput,
  safeEvaluateMathExpression,
  shouldAutoTriggerWebAiOverview,
  unwrapProxiedExternalUrl,
  upsertRecentQuery
} from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import {
  extractHostnameLabel,
  parseInlineMarkdown,
  parseSafeMarkdown
} from '../utils/safeMarkdown.ts';

interface WebSearchViewProps {
  currentUser?: User | null;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  onRequestSignIn?: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const SUGGESTED_TOPICS = [
  'India Science & Space',
  '25 * 48 + 120',
  '100 USD to INR',
  '100 km to miles',
  'weather Delhi',
  'timer 5 min',
  'time in Tokyo',
  'password 16',
  '#4285f4',
  'Taj Mahal'
];

type WebTabFilter = 'all' | 'ai' | 'images' | 'videos' | 'news' | 'books' | 'maps';
type WebSourceCategoryFilter = 'all' | 'web' | 'news' | 'discussion' | 'dev';

function generateSecurePassword(length: number, includeSymbols: boolean): string {
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+?';
  const pool = includeSymbols ? `${lower}${upper}${digits}${symbols}` : `${lower}${upper}${digits}`;
  const len = Math.min(32, Math.max(8, Math.round(length || 16)));
  const bytes = new Uint32Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) {
      bytes[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  let out = '';
  for (let i = 0; i < len; i++) {
    out += pool[bytes[i] % pool.length];
  }
  return out;
}

function formatTimerClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const WebSearchView: React.FC<WebSearchViewProps> = ({
  currentUser,
  onOpenInAppUrl,
  onRequestSignIn,
  onShowToast
}) => {
  const [useWithoutEmail, setUseWithoutEmail] = useState<boolean>(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState<boolean>(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  const searchIdentity = resolveNovaSearchIdentityMode({
    currentUser,
    useWithoutEmail
  });
  const storageKey = searchIdentity.recentStorageKey;
  const bookmarksStorageKey = searchIdentity.bookmarksStorageKey;
  const effectiveSearchUid = searchIdentity.effectiveUid;

  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<WebTabFilter>('all');
  const [sourceCategory, setSourceCategory] = useState<WebSourceCategoryFilter>('all');
  const [autoOverviewEnabled, setAutoOverviewEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  // Autocomplete & Voice state
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Rich Google-level SERP state
  const [instantTool, setInstantTool] = useState<WebInstantToolResult | null>(null);
  const [instantAnswer, setInstantAnswer] = useState<{
    heading: string;
    abstract: string;
    url: string;
    source: string;
    image?: string;
  } | null>(null);
  const [results, setResults] = useState<Array<{
    title: string;
    url: string;
    snippet: string;
    displayUrl: string;
    source: string;
    favicon?: string;
    category?: 'web' | 'news' | 'dev' | 'discussion' | 'reference';
  }>>([]);
  const [videos, setVideos] = useState<YouTubeVideoItem[]>([]);
  const [images, setImages] = useState<WebImageResult[]>([]);
  const [news, setNews] = useState<WebNewsResult[]>([]);
  const [books, setBooks] = useState<WebBookResult[]>([]);
  const [places, setPlaces] = useState<WebPlaceResult[]>([]);
  const [peopleAlsoAsk, setPeopleAlsoAsk] = useState<Array<{ question: string; answer: string; url?: string }>>([]);
  const [relatedSearches, setRelatedSearches] = useState<string[]>([]);

  // Interactive Tool Widget States
  const [calcExpr, setCalcExpr] = useState('');
  const [calcResult, setCalcResult] = useState('');
  const [convAmount, setConvAmount] = useState('1');
  const [convSwapped, setConvSwapped] = useState(false);
  const [weatherUnit, setWeatherUnit] = useState<'C' | 'F'>('C');
  const [openPaaIdx, setOpenPaaIdx] = useState<number | null>(0);
  const [selectedPlaceIdx, setSelectedPlaceIdx] = useState(0);
  const [timerSeconds, setTimerSeconds] = useState(300);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerStopwatch, setTimerStopwatch] = useState(false);
  const [pickedColorHex, setPickedColorHex] = useState('#4285f4');
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());
  const [pwLength, setPwLength] = useState(16);
  const [pwIncludeSymbols, setPwIncludeSymbols] = useState(true);
  const [generatedPassword, setGeneratedPassword] = useState(() => generateSecurePassword(16, true));

  // Bookmarks + Inline Quick Peek State
  const [bookmarks, setBookmarks] = useState<WebBookmarkItem[]>(() => {
    try {
      const raw = localStorage.getItem(bookmarksStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [showBookmarksPanel, setShowBookmarksPanel] = useState(false);
  const [openQuickPeekUrl, setOpenQuickPeekUrl] = useState<string | null>(null);
  const [quickPeekByUrl, setQuickPeekByUrl] = useState<
    Record<string, { loading: boolean; doc?: ReadableWebDocument | null; error?: string }>
  >({});

  // Modals (Video Player + Image Lightbox + In-App Web Reader)
  const [playingVideo, setPlayingVideo] = useState<YouTubeVideoItem | null>(null);
  const [lightboxImage, setLightboxImage] = useState<WebImageResult | null>(null);

  // Google AI Mode state
  const [aiModeEnabled, setAiModeEnabled] = useState(false);
  const [aiResponse, setAiResponse] = useState<string>('');
  const [aiSources, setAiSources] = useState<AiGroundingSource[]>([]);
  const [aiFollowUps, setAiFollowUps] = useState<string[]>([]);
  const [aiCopied, setAiCopied] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiFollowUpInput, setAiFollowUpInput] = useState('');
  const [aiHistory, setAiHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);

  // In-App Web Browser navigation stack (opens real websites inside NOVA)
  const [webHistory, setWebHistory] = useState<
    Array<{
      url: string;
      title: string;
      loading: boolean;
      error?: string;
      document?: ReadableWebDocument | null;
      iframeAllowed?: boolean;
      viewMode: 'reader' | 'iframe';
    }>
  >([]);
  const [webForwardStack, setWebForwardStack] = useState<
    Array<{
      url: string;
      title: string;
      loading: boolean;
      error?: string;
      document?: ReadableWebDocument | null;
      iframeAllowed?: boolean;
      viewMode: 'reader' | 'iframe';
    }>
  >([]);
  const [webAddressDraft, setWebAddressDraft] = useState('');
  const [iframeRevision, setIframeRevision] = useState(0);

  const handleInAppWebBack = useCallback(() => {
    setWebHistory((prev) => {
      if (prev.length > 1) {
        const popped = prev[prev.length - 1];
        const nextTop = prev[prev.length - 2];
        setWebForwardStack((fwd) => [popped, ...fwd].slice(0, 20));
        setWebAddressDraft(nextTop?.url || '');
        return prev.slice(0, -1);
      }
      setWebForwardStack([]);
      setWebAddressDraft('');
      return [];
    });
  }, []);

  const handleInAppWebForward = useCallback(() => {
    setWebForwardStack((fwd) => {
      if (fwd.length === 0) return fwd;
      const [nextEntry, ...rest] = fwd;
      setWebHistory((prev) => [...prev, nextEntry]);
      setWebAddressDraft(nextEntry?.url || '');
      return rest;
    });
  }, []);

  useBackInterceptor(webHistory.length > 0, handleInAppWebBack);
  useBackInterceptor(!!playingVideo, () => setPlayingVideo(null));
  useBackInterceptor(!!lightboxImage, () => setLightboxImage(null));

  // Handle link clicks, SPA URL sync, & mode switches from inside the proxied in-app website iframe
  const openInAppLinkRef = useRef<(url: string, title?: string, mode?: 'reader' | 'iframe') => void>(() => {});
  const switchToReaderRef = useRef<() => void>(() => {});
  useEffect(() => {
    const onProxyMessage = (ev: MessageEvent) => {
      const data = ev?.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'nova-proxy-navigate' && typeof data.url === 'string') {
        openInAppLinkRef.current(
          data.url,
          typeof data.title === 'string' ? data.title : undefined,
          'iframe'
        );
      } else if (data.type === 'nova-proxy-url-sync' && typeof data.url === 'string') {
        // Update visible address bar without mutating activeWebEntry.url so the SPA iframe does not reload
        const cleanUrl = unwrapProxiedExternalUrl(data.url);
        if (cleanUrl && /^https?:\/\//i.test(cleanUrl) && !cleanUrl.includes('/api/web-proxy')) {
          setWebAddressDraft(cleanUrl);
        }
      } else if (data.type === 'nova-proxy-switch-reader') {
        switchToReaderRef.current();
      } else if (data.type === 'nova-proxy-site-search' && typeof data.requestId === 'string') {
        const searchQuery = String(data.query || '').trim();
        const requestId = data.requestId;
        const targetWin = ev.source as WindowProxy | null;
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
      } else if (data.type === 'nova-proxy-ai-ask' && typeof data.requestId === 'string') {
        const message = String(data.message || '').trim();
        const requestId = data.requestId;
        const targetWin = ev.source as WindowProxy | null;
        if (!message || !targetWin) return;
        api
          .askAiChat(effectiveSearchUid || '', message, [], [], { mode: 'chat' })
          .then((payload) => {
            targetWin.postMessage({ type: 'nova-proxy-ai-answer', requestId, payload }, '*');
          })
          .catch((err: any) => {
            targetWin.postMessage(
              { type: 'nova-proxy-ai-answer', requestId, error: err?.message || 'Request failed.' },
              '*'
            );
          });
      }
    };
    window.addEventListener('message', onProxyMessage);
    return () => window.removeEventListener('message', onProxyMessage);
  }, [effectiveSearchUid]);

  const [recentQueries, setRecentQueries] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    // Load local queries immediately when switching between Email and Without-Email (Guest) modes
    try {
      const raw = localStorage.getItem(storageKey);
      const arr = raw ? JSON.parse(raw) : [];
      setRecentQueries(Array.isArray(arr) ? arr : []);
    } catch {
      setRecentQueries([]);
    }
    if (!effectiveSearchUid) return;
    let active = true;
    api.getRecentSearches(effectiveSearchUid).then((res) => {
      if (!active) return;
      if (Array.isArray(res.web)) {
        setRecentQueries(res.web);
        try {
          localStorage.setItem(storageKey, JSON.stringify(res.web));
        } catch {}
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [effectiveSearchUid, storageKey]);

  // Dismiss suggestions & account switcher dropdown on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Debounced live autocomplete suggestions
  useEffect(() => {
    const clean = query.trim();
    if (!clean || clean === submittedQuery) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const list = await api.getWebSearchSuggestions(clean);
      if (!cancelled) {
        setSuggestions(list);
      }
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, submittedQuery]);

  // Sync bookmarks when storage key changes
  useEffect(() => {
    try {
      const raw = localStorage.getItem(bookmarksStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setBookmarks(Array.isArray(parsed) ? parsed : []);
    } catch {
      setBookmarks([]);
    }
  }, [bookmarksStorageKey]);

  const toggleBookmarkSite = (site: { url: string; title: string; displayUrl?: string }) => {
    const cleanUrl = String(site.url || '').trim();
    if (!cleanUrl) return;
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.url === cleanUrl);
      const next = exists
        ? prev.filter((b) => b.url !== cleanUrl)
        : [
            {
              url: cleanUrl,
              title: site.title || cleanUrl,
              displayUrl: site.displayUrl || cleanUrl,
              savedAt: Date.now()
            },
            ...prev
          ].slice(0, 40);
      try {
        localStorage.setItem(bookmarksStorageKey, JSON.stringify(next));
      } catch {}
      onShowToast(exists ? 'Removed from Saved Sites' : 'Site saved to NOVA Bookmarks!', 'info');
      return next;
    });
  };

  // Sync interactive widget local states whenever instantTool updates
  useEffect(() => {
    setConvSwapped(false);
    setSelectedPlaceIdx(0);
    setOpenPaaIdx(0);
    setTimerRunning(false);
    if (instantTool?.type === 'calculator') {
      setCalcExpr(instantTool.expression);
      setCalcResult(instantTool.result);
    } else if (instantTool?.type === 'unit_converter' || instantTool?.type === 'currency') {
      setConvAmount(String(instantTool.amount));
    } else if (instantTool?.type === 'timer') {
      setTimerStopwatch(Boolean(instantTool.isStopwatch));
      setTimerSeconds(instantTool.initialSeconds);
    } else if (instantTool?.type === 'color') {
      setPickedColorHex(instantTool.hex);
    } else if (instantTool?.type === 'password') {
      const len = instantTool.defaultLength || 16;
      setPwLength(len);
      setGeneratedPassword(generateSecurePassword(len, pwIncludeSymbols));
    }
  }, [instantTool]);

  // Countdown Timer / Stopwatch interval loop
  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerSeconds((prev) => {
        if (timerStopwatch) {
          return prev + 1;
        }
        if (prev <= 1) {
          setTimerRunning(false);
          try {
            const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
            if (Ctx) {
              const ctx = new Ctx();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.frequency.value = 880;
              gain.gain.value = 0.08;
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              setTimeout(() => {
                osc.stop();
                ctx.close().catch(() => {});
              }, 350);
            }
          } catch {}
          onShowToast('Timer finished!', 'success');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, timerStopwatch, onShowToast]);

  // World Clock ticking loop while timezone instant tool is visible
  useEffect(() => {
    if (instantTool?.type !== 'timezone') return;
    setClockNowMs(Date.now());
    const id = window.setInterval(() => setClockNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [instantTool]);

  const persistRecent = (nextList: string[]) => {
    setRecentQueries(nextList);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextList));
    } catch {}
  };

  const searchSeqRef = useRef(0);

  const runAiModeSearch = async (term: string, followUpHistory?: Array<{ role: 'user' | 'assistant'; text: string }>, seqId?: number) => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await api.searchWebAiMode(term, effectiveSearchUid, followUpHistory);
      if (seqId !== undefined && seqId !== searchSeqRef.current) return;
      setAiResponse(res.answer);
      setAiSources(res.sources || []);
      setAiFollowUps(res.followUps || []);
      const baseHist = followUpHistory || [];
      setAiHistory([
        ...baseHist,
        { role: 'user', text: term },
        { role: 'assistant', text: res.answer }
      ]);
    } catch (err: any) {
      if (seqId !== undefined && seqId !== searchSeqRef.current) return;
      setAiError(err?.message || 'AI Mode is unavailable right now.');
    } finally {
      if (seqId === undefined || seqId === searchSeqRef.current) {
        setAiLoading(false);
      }
    }
  };

  const executeSearch = async (term: string, forceAiMode?: boolean) => {
    const clean = term.trim();
    if (!clean) {
      onShowToast('Please type something to search the web.', 'info');
      return;
    }
    const seqId = ++searchSeqRef.current;
    setShowSuggestions(false);
    setOpenQuickPeekUrl(null);
    setSourceCategory('all');
    const useAi = forceAiMode !== undefined ? forceAiMode : aiModeEnabled || activeFilter === 'ai';
    setQuery(clean);
    setSubmittedQuery(clean);
    setInstantTool(null);
    setInstantAnswer(null);
    setResults([]);
    setVideos([]);
    setImages([]);
    setNews([]);
    setBooks([]);
    setPlaces([]);
    setPeopleAlsoAsk([]);
    setRelatedSearches([]);
    setAiResponse('');
    setAiSources([]);
    setAiFollowUps([]);
    setAiCopied(false);
    setAiError(null);
    setAiHistory([]);
    setAiLoading(false);

    const updatedRecent = upsertRecentQuery(recentQueries, clean, 12);
    persistRecent(updatedRecent);
    if (effectiveSearchUid) {
      api.addRecentSearch(effectiveSearchUid, 'web', clean).catch(() => {});
    }

    if (useAi) {
      setActiveFilter('ai');
      setAiModeEnabled(true);
    }

    setLoading(true);
    try {
      const webPromise = api.searchWeb(clean, effectiveSearchUid);
      const aiPromise = useAi ? runAiModeSearch(clean, [], seqId) : Promise.resolve();
      const [res] = await Promise.all([webPromise, aiPromise]);
      if (seqId !== searchSeqRef.current) return;
      setInstantTool(res.instantTool);
      setInstantAnswer(res.instantAnswer);
      setResults(res.results);
      setVideos(res.videos);
      setImages(res.images);
      setNews(res.news);
      setBooks(res.books);
      setPlaces(res.places);
      setPeopleAlsoAsk(res.peopleAlsoAsk);
      setRelatedSearches(res.relatedSearches);

      if (
        !useAi &&
        shouldAutoTriggerWebAiOverview({
          query: clean,
          autoOverviewEnabled,
          instantToolKind: res.instantTool?.type,
          isDirectSiteUrl: Boolean(resolveWebAddressInput(clean))
        })
      ) {
        runAiModeSearch(clean, [], seqId);
      }
    } catch (err: any) {
      if (seqId === searchSeqRef.current) {
        onShowToast(err?.message || 'Unable to complete web search right now.', 'error');
      }
    } finally {
      if (seqId === searchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  const toggleQuickPeek = async (url: string) => {
    if (openQuickPeekUrl === url) {
      setOpenQuickPeekUrl(null);
      return;
    }
    setOpenQuickPeekUrl(url);
    const existing = quickPeekByUrl[url];
    if (existing?.doc || existing?.loading) return;
    setQuickPeekByUrl((prev) => ({ ...prev, [url]: { loading: true } }));
    try {
      const res = await api.readWebPage(url);
      setQuickPeekByUrl((prev) => ({
        ...prev,
        [url]: { loading: false, doc: res.document }
      }));
    } catch (err: any) {
      setQuickPeekByUrl((prev) => ({
        ...prev,
        [url]: { loading: false, error: err?.message || 'Could not extract article preview.' }
      }));
    }
  };

  const handleVoiceSearch = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      onShowToast('Voice search is not supported in this browser.', 'info');
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setIsListeningVoice(true);
      rec.onresult = (event: any) => {
        const transcript = String(event?.results?.[0]?.[0]?.transcript || '').trim();
        setIsListeningVoice(false);
        if (transcript) {
          executeSearch(transcript);
        }
      };
      rec.onerror = () => {
        setIsListeningVoice(false);
        onShowToast('Could not hear voice clearly. Please try again.', 'info');
      };
      rec.onend = () => {
        setIsListeningVoice(false);
      };
      rec.start();
    } catch {
      setIsListeningVoice(false);
      onShowToast('Microphone permission is unavailable.', 'error');
    }
  };

  const handleDeleteRecent = async (term: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = removeRecentQuery(recentQueries, term);
    persistRecent(updated);
    if (effectiveSearchUid) {
      await api.deleteRecentSearch(effectiveSearchUid, 'web', term, false).catch(() => {});
    }
    onShowToast(`Removed "${term}" permanently`, 'info');
  };

  const handleClearAllRecents = async () => {
    persistRecent([]);
    if (effectiveSearchUid) {
      await api.deleteRecentSearch(effectiveSearchUid, 'web', undefined, true).catch(() => {});
    }
    onShowToast('All recent web searches cleared permanently', 'info');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSearch(query);
  };

  const handleFollowUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = aiFollowUpInput.trim();
    if (!clean || aiLoading) return;
    setAiFollowUpInput('');
    setSubmittedQuery(clean);
    await runAiModeSearch(clean, aiHistory);
  };

  const loadReaderDocumentForEntry = async (cleanUrl: string, fallbackTitle?: string) => {
    setWebHistory((prev) =>
      prev.map((entry, idx) =>
        idx === prev.length - 1 && entry.url === cleanUrl
          ? { ...entry, loading: true, error: undefined }
          : entry
      )
    );
    try {
      const { document: doc } = await api.readWebPage(cleanUrl);
      setWebHistory((prev) =>
        prev.map((entry, idx) =>
          idx === prev.length - 1 && entry.url === cleanUrl
            ? {
                ...entry,
                loading: false,
                title: doc.title || fallbackTitle || entry.title,
                document: doc,
                iframeAllowed: true,
                error: undefined
              }
            : entry
        )
      );
    } catch (err: any) {
      setWebHistory((prev) =>
        prev.map((entry, idx) =>
          idx === prev.length - 1 && entry.url === cleanUrl
            ? {
                ...entry,
                loading: false,
                error: err?.message || 'Unable to extract Clean Reader view for this page.'
              }
            : entry
        )
      );
    }
  };

  const openInAppLink = async (
    rawUrl: string,
    fallbackTitle?: string,
    preferredMode: 'reader' | 'iframe' = 'iframe'
  ) => {
    const cleanUrl = resolveWebAddressInput(rawUrl) || String(rawUrl || '').trim();
    if (!cleanUrl) {
      onShowToast('Please enter a valid http/https website URL.', 'error');
      return;
    }

    const classified = classifyNovaInAppUrl(cleanUrl);
    if (classified.kind !== 'web' && classified.kind !== 'invalid' && onOpenInAppUrl) {
      onOpenInAppUrl(cleanUrl, fallbackTitle);
      return;
    }

    setWebForwardStack([]);
    setWebAddressDraft(cleanUrl);
    setWebHistory((prev) => [
      ...prev,
      {
        url: cleanUrl,
        title: fallbackTitle || cleanUrl,
        loading: true,
        document: null,
        iframeAllowed: true,
        viewMode: preferredMode
      }
    ]);

    if (preferredMode === 'reader') {
      await loadReaderDocumentForEntry(cleanUrl, fallbackTitle);
    } else {
      // Clear spinner fallback in case third-party subresources stall onLoad
      setTimeout(() => {
        setWebHistory((prev) =>
          prev.map((entry, idx) =>
            idx === prev.length - 1 && entry.url === cleanUrl && entry.loading
              ? { ...entry, loading: false }
              : entry
          )
        );
      }, 3500);
    }
  };
  openInAppLinkRef.current = openInAppLink;

  const toggleActiveWebViewMode = () => {
    const current = webHistory[webHistory.length - 1];
    if (!current) return;
    const nextMode: 'reader' | 'iframe' = current.viewMode === 'iframe' ? 'reader' : 'iframe';
    setWebHistory((prev) =>
      prev.map((entry, idx) =>
        idx === prev.length - 1 ? { ...entry, viewMode: nextMode } : entry
      )
    );
    if (nextMode === 'reader' && !current.document) {
      loadReaderDocumentForEntry(current.url, current.title);
    }
  };
  switchToReaderRef.current = () => {
    const current = webHistory[webHistory.length - 1];
    if (!current || current.viewMode === 'reader') return;
    setWebHistory((prev) =>
      prev.map((entry, idx) =>
        idx === prev.length - 1 ? { ...entry, viewMode: 'reader' } : entry
      )
    );
    if (!current.document) {
      loadReaderDocumentForEntry(current.url, current.title);
    }
  };

  const retryActiveWebPage = () => {
    const current = webHistory[webHistory.length - 1];
    if (!current) return;
    if (current.viewMode === 'reader') {
      loadReaderDocumentForEntry(current.url, current.title);
      return;
    }
    setIframeRevision((r) => r + 1);
    setWebHistory((prev) =>
      prev.map((entry, idx) =>
        idx === prev.length - 1 ? { ...entry, loading: true, error: undefined } : entry
      )
    );
  };

  const handleAddressBarNavigate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = webAddressDraft.trim();
    if (!trimmed) return;
    const resolved = resolveWebAddressInput(trimmed);
    if (resolved) {
      openInAppLink(resolved, trimmed, 'iframe');
    } else {
      // Treat plain words in address bar as a new NOVA Web Search and close viewer
      setWebHistory([]);
      setWebForwardStack([]);
      executeSearch(trimmed);
    }
  };

  const handleCalcKey = (key: string) => {
    if (key === 'C') {
      setCalcExpr('');
      setCalcResult('0');
      return;
    }
    if (key === '⌫') {
      const next = calcExpr.slice(0, -1);
      setCalcExpr(next);
      const val = safeEvaluateMathExpression(next);
      if (val !== null) setCalcResult(String(val));
      return;
    }
    if (key === '=') {
      const val = safeEvaluateMathExpression(calcExpr);
      if (val !== null) {
        setCalcResult(String(val));
        setCalcExpr(String(val));
      } else {
        setCalcResult('Error');
      }
      return;
    }
    const next = `${calcExpr}${key}`;
    setCalcExpr(next);
    const val = safeEvaluateMathExpression(next);
    if (val !== null) {
      setCalcResult(String(val));
    }
  };

  const speakDictionaryWord = (word: string, audioUrl?: string) => {
    if (audioUrl) {
      const audio = new Audio(audioUrl);
      audio.play().catch(() => {});
      return;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utter = new SpeechSynthesisUtterance(word);
      utter.lang = 'en-US';
      window.speechSynthesis.speak(utter);
    }
  };

  const clearAllResults = () => {
    setQuery('');
    setSubmittedQuery('');
    setInstantTool(null);
    setInstantAnswer(null);
    setResults([]);
    setVideos([]);
    setImages([]);
    setNews([]);
    setBooks([]);
    setPlaces([]);
    setPeopleAlsoAsk([]);
    setRelatedSearches([]);
    setAiResponse('');
    setAiSources([]);
    setAiError(null);
    setAiHistory([]);
  };

  const hasResults = Boolean(submittedQuery);
  const activeWebEntry = webHistory.length > 0 ? webHistory[webHistory.length - 1] : null;
  const activePlace = places[selectedPlaceIdx] || places[0] || null;

  // Interactive converter calculations
  const parsedAmount = Number(convAmount);
  const effectiveAmount = Number.isFinite(parsedAmount) ? parsedAmount : 0;

  const renderGoogleAccountSwitcher = () => (
    <div ref={accountMenuRef} className="relative flex items-center gap-2" data-testid="web-search-account-switcher">
      {!currentUser ? (
        <>
          <span
            data-testid="web-search-mode-badge"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-200 dark:border-emerald-500/25 text-xs font-medium text-emerald-700 dark:text-emerald-300"
          >
            <i className="fa-solid fa-globe text-[11px]"></i>
            <span>Open Search · No sign-in</span>
          </span>
        </>
      ) : (
        <>
          <button
            type="button"
            data-testid="web-search-mode-toggle-btn"
            onClick={() => setAccountMenuOpen((v) => !v)}
            className={`inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full border text-xs font-medium transition-colors cursor-pointer max-w-[230px] ${
              searchIdentity.mode === 'email'
                ? 'bg-white dark:bg-[#202124] border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                : 'bg-zinc-900 dark:bg-zinc-800 border-zinc-700 text-white hover:opacity-95'
            }`}
            title="Switch between Email account search and Without Email (Guest) search"
          >
            {searchIdentity.mode === 'email' ? (
              <span className="w-6 h-6 rounded-full bg-[#1a73e8] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                {(searchIdentity.displayName || 'U').charAt(0).toUpperCase()}
              </span>
            ) : (
              <span className="w-6 h-6 rounded-full bg-zinc-700 text-zinc-200 text-[10px] flex items-center justify-center shrink-0">
                <i className="fa-solid fa-user-secret"></i>
              </span>
            )}
            <span className="truncate" data-testid="web-search-mode-badge">
              {searchIdentity.mode === 'email' ? searchIdentity.label : 'Without Email (Guest)'}
            </span>
            <i className="fa-solid fa-chevron-down text-[9px] opacity-70 shrink-0"></i>
          </button>

          {accountMenuOpen && (
            <div
              data-testid="web-search-account-menu"
              className="absolute right-0 top-full mt-2 w-72 rounded-2xl bg-white dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 shadow-xl p-2 z-50 space-y-1"
            >
              <p className="px-2.5 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Search Mode (Like Google)
              </p>
              <button
                type="button"
                data-testid="web-search-use-email-option"
                onClick={() => {
                  setUseWithoutEmail(false);
                  setAccountMenuOpen(false);
                  onShowToast(`Searching with ${currentUser.email || '@' + currentUser.username}`, 'info');
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-start gap-2.5 transition-colors cursor-pointer ${
                  searchIdentity.mode === 'email'
                    ? 'bg-[#e8f0fe] dark:bg-blue-500/15 text-[#1a73e8] dark:text-[#8ab4f8]'
                    : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-100'
                }`}
              >
                <span className="w-7 h-7 rounded-full bg-[#1a73e8] text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                  {(currentUser.fullName || currentUser.username || 'U').charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold truncate">Use with Email</span>
                    {searchIdentity.mode === 'email' && <i className="fa-solid fa-check text-[11px]"></i>}
                  </div>
                  <p className="text-[11px] opacity-80 truncate">{currentUser.email || `@${currentUser.username}`}</p>
                  <p className="text-[10px] opacity-70 mt-0.5">Syncs recent searches &amp; bookmarks</p>
                </div>
              </button>
              <button
                type="button"
                data-testid="web-search-use-guest-option"
                onClick={() => {
                  setUseWithoutEmail(true);
                  setAccountMenuOpen(false);
                  onShowToast('Switched to NOVA Search without Email (Guest mode)', 'info');
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-start gap-2.5 transition-colors cursor-pointer ${
                  searchIdentity.mode === 'guest'
                    ? 'bg-zinc-900 dark:bg-white/10 text-white'
                    : 'hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-100'
                }`}
              >
                <span className="w-7 h-7 rounded-full bg-zinc-700 text-white text-xs flex items-center justify-center shrink-0 mt-0.5">
                  <i className="fa-solid fa-user-secret"></i>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold">Use without Email (Guest)</span>
                    {searchIdentity.mode === 'guest' && <i className="fa-solid fa-check text-[11px]"></i>}
                  </div>
                  <p className="text-[10px] opacity-75 mt-0.5">Search freely without saving to your email</p>
                </div>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-6" data-testid="web-search-view">
      {!hasResults ? (
        /* ================= GOOGLE SEARCH LANDING CANVAS ================= */
        <div className="space-y-2">
          <div className="flex items-center justify-end w-full">
            {renderGoogleAccountSwitcher()}
          </div>
        <div
          data-testid="web-search-home"
          className="min-h-[60vh] flex flex-col items-center justify-center max-w-2xl mx-auto py-6 space-y-7"
        >
          {/* Multicolor Google-style NOVA Wordmark */}
          <div className="text-center space-y-1.5 select-none">
            <h1 className="text-5xl sm:text-6xl font-bold tracking-tight font-display">
              <span className="text-[#4285F4]">N</span>
              <span className="text-[#EA4335]">O</span>
              <span className="text-[#FBBC05]">V</span>
              <span className="text-[#34A853]">A</span>
            </h1>
            <p className="text-xs font-medium tracking-widest uppercase text-zinc-500 dark:text-zinc-400">
              Web Search
            </p>
          </div>

          {/* Centered Google Pill Search Bar + Action Buttons */}
          <div ref={searchBoxRef} className="w-full relative">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="rounded-3xl bg-white dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 shadow-sm hover:shadow-md focus-within:shadow-md focus-within:border-blue-500/70 transition-all overflow-hidden">
                <div className="flex items-center w-full px-4 py-1.5">
                  <i className="fa-solid fa-magnifying-glass text-zinc-400 text-sm mr-3 shrink-0"></i>
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setShowSuggestions(true);
                    }}
                    onFocus={() => {
                      if (suggestions.length > 0) setShowSuggestions(true);
                    }}
                    placeholder={
                      aiModeEnabled
                        ? 'Ask AI Mode anything with live web grounding...'
                        : 'Search Google-grade Web, sites, weather, currency, math...'
                    }
                    data-testid="web-search-input"
                    aria-label="Search the web"
                    className="w-full py-2.5 bg-transparent text-sm sm:text-base text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none min-w-0"
                  />

                  <div className="flex items-center gap-1 ml-2 shrink-0">
                    {query && (
                      <button
                        type="button"
                        aria-label="Clear search query"
                        onClick={() => {
                          setQuery('');
                          setSuggestions([]);
                        }}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark text-sm"></i>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="web-voice-search-btn"
                      aria-label="Search by Voice"
                      onClick={handleVoiceSearch}
                      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        isListeningVoice
                          ? 'bg-rose-500 text-white animate-pulse'
                          : 'text-[#4285F4] hover:bg-blue-500/10'
                      }`}
                      title="Voice Search"
                    >
                      <i className="fa-solid fa-microphone text-sm"></i>
                    </button>
                  </div>
                </div>

                {/* Autocomplete Suggestions inside expanding Google pill card */}
                {showSuggestions && suggestions.length > 0 && (
                  <div
                    data-testid="web-search-suggestions"
                    className="border-t border-zinc-200/80 dark:border-zinc-700/80 divide-y divide-zinc-100 dark:divide-zinc-800/70"
                  >
                    {suggestions.map((sug, idx) => (
                      <button
                        key={`${sug}-${idx}`}
                        type="button"
                        onClick={() => executeSearch(sug)}
                        className="w-full px-4 py-2.5 text-left text-xs sm:text-sm text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 flex items-center gap-3 transition-colors cursor-pointer"
                      >
                        <i className="fa-solid fa-magnifying-glass text-zinc-400 text-xs"></i>
                        <span className="truncate flex-1">{sug}</span>
                        <i className="fa-solid fa-arrow-up-left text-[10px] text-zinc-400"></i>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-center gap-3 flex-wrap pt-1">
                <button
                  type="submit"
                  disabled={loading}
                  data-testid="web-search-submit"
                  className="px-5 py-2.5 rounded-lg bg-zinc-100 dark:bg-[#303134] hover:bg-zinc-200/80 dark:hover:bg-[#3c4043] border border-transparent hover:border-zinc-300 dark:hover:border-zinc-500 text-zinc-800 dark:text-zinc-100 text-sm font-medium transition-all disabled:opacity-60 cursor-pointer"
                >
                  {loading ? 'Searching...' : 'NOVA Search'}
                </button>
                <button
                  type="button"
                  data-testid="toggle-web-ai-mode"
                  onClick={() => {
                    if (query.trim()) {
                      executeSearch(query, true);
                    } else {
                      setAiModeEnabled((v) => !v);
                    }
                  }}
                  className={`px-5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-2 border transition-all cursor-pointer ${
                    aiModeEnabled
                      ? 'bg-[#1a73e8] text-white border-[#1a73e8]'
                      : 'bg-zinc-100 dark:bg-[#303134] hover:bg-zinc-200/80 dark:hover:bg-[#3c4043] text-zinc-800 dark:text-zinc-100 border-transparent hover:border-zinc-300 dark:hover:border-zinc-500'
                  }`}
                >
                  <i className="fa-solid fa-wand-magic-sparkles text-xs"></i>
                  <span>AI Mode{aiModeEnabled ? ' On' : ''}</span>
                </button>
                <button
                  type="button"
                  data-testid="web-saved-bookmarks-toggle"
                  onClick={() => setShowBookmarksPanel((v) => !v)}
                  className={`px-4 py-2.5 rounded-lg text-sm font-medium flex items-center gap-1.5 border transition-all cursor-pointer ${
                    showBookmarksPanel
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-zinc-100 dark:bg-[#303134] hover:bg-zinc-200/80 dark:hover:bg-[#3c4043] text-zinc-800 dark:text-zinc-100 border-transparent'
                  }`}
                >
                  <i className="fa-solid fa-bookmark text-xs"></i>
                  <span>Saved ({bookmarks.length})</span>
                </button>
              </div>
            </form>
          </div>

          {showBookmarksPanel && (
            <div
              data-testid="web-saved-bookmarks-panel"
              className="w-full rounded-2xl bg-white dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Saved Websites ({bookmarks.length})
                </p>
                <button
                  type="button"
                  onClick={() => setShowBookmarksPanel(false)}
                  className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              {bookmarks.length === 0 ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 py-2">
                  Bookmark any search result or website inside NOVA to access it offline or quickly later.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {bookmarks.map((bm) => (
                    <div
                      key={bm.url}
                      className="flex items-center justify-between gap-2 p-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-800"
                    >
                      <button
                        type="button"
                        onClick={() => openInAppLink(bm.url, bm.title)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="text-xs font-semibold text-[#1a0dab] dark:text-[#8ab4f8] truncate hover:underline">
                          {bm.title}
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate">{bm.displayUrl}</p>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove bookmark ${bm.title}`}
                        onClick={() => toggleBookmarkSite(bm)}
                        className="w-7 h-7 rounded-lg text-zinc-400 hover:text-rose-500 flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <i className="fa-solid fa-trash text-[11px]"></i>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recent Searches & Instant Tool Shortcuts */}
          <div className="w-full space-y-5 pt-2">
            {recentQueries.length > 0 && (
              <div data-testid="web-recent-searches-box" className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Recent Searches
                  </p>
                  <button
                    type="button"
                    data-testid="clear-all-web-recents"
                    onClick={handleClearAllRecents}
                    className="text-[11px] font-semibold text-rose-500 hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentQueries.map((item) => (
                    <div
                      key={item}
                      className="inline-flex items-center rounded-full bg-zinc-100 dark:bg-[#202124] text-zinc-700 dark:text-zinc-200 overflow-hidden border border-zinc-200/80 dark:border-zinc-800"
                    >
                      <button
                        type="button"
                        onClick={() => executeSearch(item)}
                        className="text-xs pl-3.5 pr-2 py-1.5 hover:bg-zinc-200 dark:hover:bg-zinc-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <i className="fa-solid fa-clock-rotate-left text-[10px] text-zinc-400"></i>
                        <span>{item}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete recent search ${item}`}
                        data-testid={`delete-web-recent-${item}`}
                        onClick={(e) => handleDeleteRecent(item, e)}
                        className="pr-3 pl-1.5 py-1.5 text-zinc-400 hover:text-rose-500 cursor-pointer transition-colors"
                        title="Permanently remove"
                      >
                        <i className="fa-solid fa-xmark text-[11px]"></i>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="text-center space-y-2">
              <p className="text-[11px] font-medium text-zinc-400">
                Instant Tools &amp; Trending Topics
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {SUGGESTED_TOPICS.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => executeSearch(topic)}
                    className="text-xs px-3 py-1.5 rounded-full bg-zinc-50 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-800 hover:border-blue-500/60 hover:text-[#1a73e8] dark:hover:text-[#8ab4f8] text-zinc-600 dark:text-zinc-300 font-medium cursor-pointer transition-colors"
                  >
                    {topic}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        </div>
      ) : (
        /* ================= GOOGLE SEARCH RESULTS SERP ================= */
        <div className="space-y-4">
          {/* Compact Top Search Header (Google SERP style) */}
          <div ref={searchBoxRef} className="relative space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <button
                type="button"
                onClick={clearAllResults}
                title="Back to NOVA Search Home"
                className="text-2xl font-bold tracking-tight font-display shrink-0 self-start sm:self-center cursor-pointer select-none"
              >
                <span className="text-[#4285F4]">N</span>
                <span className="text-[#EA4335]">O</span>
                <span className="text-[#FBBC05]">V</span>
                <span className="text-[#34A853]">A</span>
              </button>

              <form onSubmit={handleSubmit} className="flex-1 flex items-center gap-2 min-w-0 max-w-2xl">
                <div className="flex-1 flex items-center rounded-full bg-white dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 shadow-sm focus-within:shadow-md focus-within:border-blue-500/70 px-4 py-1 min-w-0">
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setShowSuggestions(true);
                    }}
                    onFocus={() => {
                      if (suggestions.length > 0) setShowSuggestions(true);
                    }}
                    placeholder="Search the web or enter website URL..."
                    data-testid="web-search-input"
                    aria-label="Search the web"
                    className="w-full py-2 bg-transparent text-sm text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none min-w-0"
                  />
                  <div className="flex items-center gap-1 ml-1 shrink-0">
                    {query && (
                      <button
                        type="button"
                        aria-label="Clear search query"
                        onClick={() => {
                          setQuery('');
                          setSuggestions([]);
                        }}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark text-xs"></i>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="web-voice-search-btn"
                      aria-label="Search by Voice"
                      onClick={handleVoiceSearch}
                      className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        isListeningVoice
                          ? 'bg-rose-500 text-white animate-pulse'
                          : 'text-[#4285F4] hover:bg-blue-500/10'
                      }`}
                      title="Voice Search"
                    >
                      <i className="fa-solid fa-microphone text-xs"></i>
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      data-testid="web-search-submit"
                      aria-label="Search"
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[#1a73e8] dark:text-[#8ab4f8] hover:bg-blue-500/10 disabled:opacity-50 cursor-pointer"
                    >
                      <i className={`fa-solid ${loading ? 'fa-spinner fa-spin' : 'fa-magnifying-glass'} text-sm`}></i>
                    </button>
                  </div>
                </div>
              </form>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  data-testid="toggle-auto-ai-overview"
                  onClick={() => setAutoOverviewEnabled((v) => !v)}
                  title="Auto-generate AI Brief at top of SERP results"
                  className={`px-3 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                    autoOverviewEnabled
                      ? 'bg-indigo-600/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/35'
                      : 'bg-zinc-100 dark:bg-[#202124] text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  <i className="fa-solid fa-bolt text-[11px]"></i>
                  <span>Auto Brief</span>
                </button>
                <button
                  type="button"
                  data-testid="toggle-web-ai-mode"
                  onClick={() => {
                    const next = !aiModeEnabled;
                    setAiModeEnabled(next);
                    if (next && submittedQuery) {
                      setActiveFilter('ai');
                      if (!aiResponse && !aiLoading) {
                        runAiModeSearch(submittedQuery, []);
                      }
                    } else if (!next && activeFilter === 'ai') {
                      setActiveFilter('all');
                    }
                  }}
                  className={`px-3.5 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                    aiModeEnabled || activeFilter === 'ai'
                      ? 'bg-[#1a73e8] text-white border-[#1a73e8]'
                      : 'bg-zinc-100 dark:bg-[#202124] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <i className="fa-solid fa-wand-magic-sparkles text-[11px]"></i>
                  <span>AI Mode</span>
                </button>
                <button
                  type="button"
                  data-testid="web-saved-bookmarks-toggle"
                  onClick={() => setShowBookmarksPanel((v) => !v)}
                  className={`px-3 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                    showBookmarksPanel
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-zinc-100 dark:bg-[#202124] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  <i className="fa-solid fa-bookmark text-[11px]"></i>
                  <span>Saved ({bookmarks.length})</span>
                </button>
                <button
                  type="button"
                  onClick={clearAllResults}
                  className="text-xs px-3 py-2 rounded-full text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium cursor-pointer"
                >
                  Home
                </button>
                {renderGoogleAccountSwitcher()}
              </div>
            </div>

            {showBookmarksPanel && (
              <div
                data-testid="web-saved-bookmarks-panel"
                className="rounded-2xl bg-white dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Saved Websites ({bookmarks.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowBookmarksPanel(false)}
                    className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                {bookmarks.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 py-2">
                    No saved sites yet. Click the bookmark button on any result to save it here.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                    {bookmarks.map((bm) => (
                      <div
                        key={bm.url}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/70 dark:border-zinc-800"
                      >
                        <button
                          type="button"
                          onClick={() => openInAppLink(bm.url, bm.title)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className="text-xs font-semibold text-[#1a0dab] dark:text-[#8ab4f8] truncate hover:underline">
                            {bm.title}
                          </p>
                          <p className="text-[11px] text-zinc-500 truncate">{bm.displayUrl}</p>
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove bookmark ${bm.title}`}
                          onClick={() => toggleBookmarkSite(bm)}
                          className="w-7 h-7 rounded-lg text-zinc-400 hover:text-rose-500 flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <i className="fa-solid fa-trash text-[11px]"></i>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* SERP Autocomplete Dropdown */}
            {showSuggestions && suggestions.length > 0 && (
              <div
                data-testid="web-search-suggestions"
                className="sm:ml-[96px] max-w-2xl rounded-2xl bg-white dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 shadow-2xl overflow-hidden z-30 divide-y divide-zinc-100 dark:divide-zinc-800/70 absolute left-0 right-0"
              >
                {suggestions.map((sug, idx) => (
                  <button
                    key={`${sug}-${idx}`}
                    type="button"
                    onClick={() => executeSearch(sug)}
                    className="w-full px-4 py-2.5 text-left text-xs sm:text-sm text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 flex items-center gap-3 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-magnifying-glass text-zinc-400 text-xs"></i>
                    <span className="truncate flex-1">{sug}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Flat Google Underline Filter Tabs */}
            <div className="flex items-center gap-5 overflow-x-auto no-scrollbar border-b border-zinc-200 dark:border-zinc-800 pt-1">
              {[
                { id: 'all' as const, label: 'All', icon: 'fa-solid fa-magnifying-glass' },
                { id: 'ai' as const, label: 'AI Mode', icon: 'fa-solid fa-wand-magic-sparkles' },
                { id: 'images' as const, label: 'Images', icon: 'fa-regular fa-images' },
                { id: 'videos' as const, label: 'Videos', icon: 'fa-solid fa-play' },
                { id: 'news' as const, label: 'News', icon: 'fa-regular fa-newspaper' },
                { id: 'books' as const, label: 'Books', icon: 'fa-solid fa-book' },
                { id: 'maps' as const, label: 'Maps', icon: 'fa-solid fa-location-dot' }
              ].map((tab) => {
                const isActive = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`web-filter-${tab.id}`}
                    onClick={() => {
                      setActiveFilter(tab.id);
                      if (tab.id === 'ai') {
                        setAiModeEnabled(true);
                        if (!aiResponse && !aiLoading && submittedQuery) {
                          runAiModeSearch(submittedQuery, []);
                        }
                      }
                    }}
                    className={`pb-2.5 px-0.5 text-xs sm:text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'border-[#1a73e8] dark:border-[#8ab4f8] text-[#1a73e8] dark:text-[#8ab4f8]'
                        : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    <i className={`${tab.icon} text-[11px]`}></i>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Google-style Loading Skeleton */}
          {loading && (
            <div className="max-w-2xl space-y-6 pt-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="animate-pulse space-y-2">
                  <div className="h-3 w-44 bg-zinc-200 dark:bg-zinc-800 rounded"></div>
                  <div className="h-5 w-3/4 bg-zinc-200 dark:bg-zinc-800 rounded"></div>
                  <div className="h-3 w-full bg-zinc-200 dark:bg-zinc-800 rounded"></div>
                </div>
              ))}
            </div>
          )}

          {/* Active Results Body */}
          {!loading && (
            <div className={activeFilter === 'all' ? 'grid grid-cols-1 lg:grid-cols-[minmax(0,680px)_340px] gap-8 items-start pt-1' : 'space-y-5 pt-1'}>
              {/* Primary Left / Full Column */}
              <div className="space-y-6 min-w-0">
                {activeFilter === 'all' && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Showing {results.length + videos.length + images.length + news.length} results for{' '}
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">"{submittedQuery}"</span>
                  </p>
                )}

                {(() => {
                  const directSiteUrl = resolveWebAddressInput(submittedQuery);
                  if (!directSiteUrl) return null;
                  return (
                    <div
                      data-testid="web-direct-site-banner"
                      className="bg-blue-500/5 dark:bg-blue-500/10 rounded-2xl border border-blue-500/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                          Direct Website Detected
                        </p>
                        <p className="text-sm font-semibold text-zinc-950 dark:text-white truncate mt-0.5">
                          {directSiteUrl}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="web-direct-site-open-btn"
                        onClick={() => openInAppLink(directSiteUrl, submittedQuery, 'iframe')}
                        className="px-4 py-2 rounded-full bg-[#1a73e8] hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <i className="fa-solid fa-globe"></i>
                        <span>Open Site in NOVA</span>
                      </button>
                    </div>
                  );
                })()}

                {/* Interactive Google Instant Tool Cards (All Tab) */}
                {activeFilter === 'all' && instantTool && (
                  <>
                    {/* 1. Calculator */}
                    {instantTool.type === 'calculator' && (
                      <div
                        data-testid="web-tool-calculator"
                        className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                          <span className="font-semibold uppercase tracking-wider">Calculator</span>
                          <span className="font-mono">{calcExpr || '0'} =</span>
                        </div>
                        <div className="px-4 py-3 rounded-xl bg-zinc-100 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 text-right font-mono text-2xl sm:text-3xl font-bold text-zinc-950 dark:text-white tabular-nums overflow-x-auto">
                          {calcResult || '0'}
                        </div>
                        <div className="grid grid-cols-5 gap-2">
                          {['7', '8', '9', '/', 'C', '4', '5', '6', '*', '(', '1', '2', '3', '-', ')', '0', '.', '%', '+', '='].map((k) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => handleCalcKey(k)}
                              className={`h-10 rounded-xl font-mono text-sm font-bold transition-colors cursor-pointer ${
                                k === '='
                                  ? 'bg-[#1a73e8] hover:bg-blue-700 text-white'
                                  : k === 'C'
                                  ? 'bg-rose-500/10 text-rose-500 hover:bg-rose-500/20'
                                  : 'bg-zinc-100 dark:bg-[#2a2b30] hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white'
                              }`}
                            >
                              {k}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 2. Unit Converter */}
                    {instantTool.type === 'unit_converter' && (() => {
                      const fromU = convSwapped ? instantTool.toUnit : instantTool.fromUnit;
                      const toU = convSwapped ? instantTool.fromUnit : instantTool.toUnit;
                      const liveConv = convertUnitValue(effectiveAmount, fromU, toU);
                      const outVal = liveConv ? liveConv.result : instantTool.result;
                      return (
                        <div
                          data-testid="web-tool-unit"
                          className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                        >
                          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            Unit Converter · {instantTool.category}
                          </p>
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                            <div className="flex-1 flex items-center gap-2 px-3 py-2.5 rounded-xl bg-zinc-100 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700">
                              <input
                                type="number"
                                value={convAmount}
                                onChange={(e) => setConvAmount(e.target.value)}
                                aria-label="Amount to convert"
                                className="w-full bg-transparent text-lg font-bold font-mono text-zinc-950 dark:text-white focus:outline-none tabular-nums"
                              />
                              <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400 shrink-0">{fromU}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setConvSwapped((s) => !s)}
                              aria-label="Swap units"
                              className="w-10 h-10 self-center rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <i className="fa-solid fa-arrow-right-arrow-left text-xs"></i>
                            </button>
                            <div className="flex-1 flex items-center justify-between px-3 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25">
                              <span className="text-lg font-bold font-mono text-blue-600 dark:text-blue-400 tabular-nums">
                                {outVal}
                              </span>
                              <span className="text-xs font-bold text-zinc-600 dark:text-zinc-300 shrink-0">{toU}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 3. Currency Converter */}
                    {instantTool.type === 'currency' && (() => {
                      const fromC = convSwapped ? instantTool.to : instantTool.from;
                      const toC = convSwapped ? instantTool.from : instantTool.to;
                      const activeRate = convSwapped ? (1 / (instantTool.rate || 1)) : instantTool.rate;
                      const computed = Math.round(effectiveAmount * activeRate * 100) / 100;
                      return (
                        <div
                          data-testid="web-tool-currency"
                          className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                        >
                          <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 flex-wrap gap-2">
                            <span className="font-semibold uppercase tracking-wider">Currency Converter</span>
                            <span className="tabular-nums">
                              1 {fromC} = {Math.round(activeRate * 10000) / 10000} {toC}
                              {instantTool.updatedAt ? ` · ${instantTool.updatedAt}` : ''}
                            </span>
                          </div>
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                            <div className="flex-1 flex items-center gap-2 px-3 py-2.5 rounded-xl bg-zinc-100 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700">
                              <input
                                type="number"
                                value={convAmount}
                                onChange={(e) => setConvAmount(e.target.value)}
                                aria-label="Currency amount"
                                className="w-full bg-transparent text-lg font-bold font-mono text-zinc-950 dark:text-white focus:outline-none tabular-nums"
                              />
                              <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400 shrink-0">{fromC}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setConvSwapped((s) => !s)}
                              aria-label="Swap currencies"
                              className="w-10 h-10 self-center rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <i className="fa-solid fa-arrow-right-arrow-left text-xs"></i>
                            </button>
                            <div className="flex-1 flex items-center justify-between px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                              <span className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                                {computed.toLocaleString()}
                              </span>
                              <span className="text-xs font-bold text-zinc-600 dark:text-zinc-300 shrink-0">{toC}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 4. Live Weather */}
                    {instantTool.type === 'weather' && (
                      <div
                        data-testid="web-tool-weather"
                        className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-4"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                              Weather
                            </p>
                            <h2 className="text-lg font-bold text-zinc-950 dark:text-white mt-0.5">
                              {instantTool.location}{instantTool.country ? `, ${instantTool.country}` : ''}
                            </h2>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                              {instantTool.condition} · Wind {instantTool.windKmh} km/h
                              {instantTool.humidity !== undefined ? ` · Humidity ${instantTool.humidity}%` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-3xl sm:text-4xl font-bold font-mono text-zinc-950 dark:text-white tabular-nums">
                              {weatherUnit === 'C' ? `${instantTool.tempC}°C` : `${instantTool.tempF}°F`}
                            </span>
                            <div className="flex rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700 text-xs font-bold">
                              <button
                                type="button"
                                onClick={() => setWeatherUnit('C')}
                                className={`px-2 py-1 cursor-pointer ${weatherUnit === 'C' ? 'bg-[#1a73e8] text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'}`}
                              >
                                °C
                              </button>
                              <button
                                type="button"
                                onClick={() => setWeatherUnit('F')}
                                className={`px-2 py-1 cursor-pointer ${weatherUnit === 'F' ? 'bg-[#1a73e8] text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'}`}
                              >
                                °F
                              </button>
                            </div>
                          </div>
                        </div>
                        {instantTool.daily.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                            {instantTool.daily.map((d) => {
                              const maxDisplay = weatherUnit === 'C' ? `${d.maxC}°` : `${Math.round(d.maxC * 9 / 5 + 32)}°`;
                              const minDisplay = weatherUnit === 'C' ? `${d.minC}°` : `${Math.round(d.minC * 9 / 5 + 32)}°`;
                              return (
                                <div key={d.date} className="p-2.5 rounded-xl bg-zinc-50 dark:bg-[#202124] text-xs space-y-0.5">
                                  <p className="font-semibold text-zinc-700 dark:text-zinc-200">{d.date}</p>
                                  <p className="text-zinc-500 dark:text-zinc-400 truncate">{d.condition}</p>
                                  <p className="font-mono font-bold text-zinc-900 dark:text-white tabular-nums">
                                    {maxDisplay} / <span className="text-zinc-400">{minDisplay}</span>
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 5. Dictionary */}
                    {instantTool.type === 'dictionary' && (
                      <div
                        data-testid="web-tool-dictionary"
                        className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                              Dictionary
                            </p>
                            <div className="flex items-baseline gap-2.5 mt-0.5">
                              <h2 className="text-xl font-bold text-zinc-950 dark:text-white">{instantTool.word}</h2>
                              {instantTool.phonetic && (
                                <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">{instantTool.phonetic}</span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => speakDictionaryWord(instantTool.word, instantTool.audioUrl)}
                            aria-label="Pronounce word"
                            className="w-10 h-10 rounded-full bg-blue-600/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600/20 flex items-center justify-center cursor-pointer"
                            title="Listen pronunciation"
                          >
                            <i className="fa-solid fa-volume-high"></i>
                          </button>
                        </div>
                        <div className="space-y-3">
                          {instantTool.meanings.map((m, idx) => (
                            <div key={idx} className="space-y-1">
                              <p className="text-xs font-bold italic text-blue-600 dark:text-blue-400">{m.partOfSpeech}</p>
                              <ol className="list-decimal list-inside space-y-1 text-sm text-zinc-800 dark:text-zinc-200">
                                {m.definitions.map((d, dIdx) => (
                                  <li key={dIdx}>
                                    <span>{d.definition}</span>
                                    {d.example && (
                                      <p className="text-xs text-zinc-500 dark:text-zinc-400 ml-4 mt-0.5">"{d.example}"</p>
                                    )}
                                  </li>
                                ))}
                              </ol>
                              {m.synonyms && m.synonyms.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                                  <span className="text-zinc-500 dark:text-zinc-400">Similar:</span>
                                  {m.synonyms.map((syn) => (
                                    <button
                                      key={syn}
                                      type="button"
                                      onClick={() => executeSearch(`define ${syn}`)}
                                      className="px-2.5 py-0.5 rounded-full border border-zinc-200 dark:border-zinc-700 hover:border-blue-500 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                                    >
                                      {syn}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 6. Translator */}
                    {instantTool.type === 'translate' && (
                      <div
                        data-testid="web-tool-translate"
                        className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                      >
                        <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Translate · {instantTool.fromLang} → {instantTool.toLang}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-800">
                            <p className="text-[11px] font-semibold text-zinc-500 mb-1">{instantTool.fromLang}</p>
                            <p className="text-sm text-zinc-900 dark:text-white">{instantTool.sourceText}</p>
                          </div>
                          <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/25 flex items-start justify-between gap-2">
                            <div>
                              <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 mb-1">{instantTool.toLang}</p>
                              <p className="text-base font-bold text-zinc-950 dark:text-white">{instantTool.translatedText}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(instantTool.translatedText).catch(() => {});
                                onShowToast('Translation copied!', 'success');
                              }}
                              aria-label="Copy translation"
                              className="w-8 h-8 rounded-lg hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <i className="fa-regular fa-copy text-xs"></i>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 7. Live Countdown Timer & Stopwatch */}
                    {instantTool.type === 'timer' && (
                      <div
                        data-testid="web-tool-timer"
                        className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-4"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            {timerStopwatch ? 'Stopwatch' : instantTool.label}
                          </span>
                          <div className="flex rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700 text-xs font-bold">
                            <button
                              type="button"
                              onClick={() => {
                                setTimerRunning(false);
                                setTimerStopwatch(false);
                                setTimerSeconds(instantTool.initialSeconds || 300);
                              }}
                              className={`px-3 py-1 cursor-pointer ${
                                !timerStopwatch
                                  ? 'bg-[#1a73e8] text-white'
                                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              Timer
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTimerRunning(false);
                                setTimerStopwatch(true);
                                setTimerSeconds(0);
                              }}
                              className={`px-3 py-1 cursor-pointer ${
                                timerStopwatch
                                  ? 'bg-[#1a73e8] text-white'
                                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              Stopwatch
                            </button>
                          </div>
                        </div>
                        <div className="text-4xl sm:text-5xl font-bold font-mono text-zinc-950 dark:text-white tabular-nums tracking-tight">
                          {formatTimerClock(timerSeconds)}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setTimerRunning((r) => !r)}
                            className="px-5 py-2 rounded-xl bg-[#1a73e8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                          >
                            {timerRunning ? 'Pause' : 'Start'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTimerRunning(false);
                              setTimerSeconds(timerStopwatch ? 0 : instantTool.initialSeconds || 300);
                            }}
                            className="px-4 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-bold cursor-pointer"
                          >
                            Reset
                          </button>
                          {!timerStopwatch && (
                            <button
                              type="button"
                              onClick={() => setTimerSeconds((s) => s + 60)}
                              className="px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-bold cursor-pointer"
                            >
                              +1m
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 8. Color Picker / HEX-RGB-HSL Studio */}
                    {instantTool.type === 'color' && (() => {
                      const colorVals = normalizeColorToolInput(pickedColorHex) || {
                        hex: instantTool.hex,
                        rgb: instantTool.rgb,
                        hsl: instantTool.hsl
                      };
                      return (
                        <div
                          data-testid="web-tool-color"
                          className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                        >
                          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            Color Picker Studio
                          </p>
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
                            <label className="relative w-full sm:w-32 h-24 rounded-xl border border-zinc-200 dark:border-zinc-700 cursor-pointer overflow-hidden shrink-0 flex items-end p-2" style={{ backgroundColor: colorVals.hex }}>
                              <input
                                type="color"
                                aria-label="Choose color swatch"
                                value={colorVals.hex}
                                onChange={(e) => setPickedColorHex(e.target.value)}
                                className="sr-only"
                              />
                              <span className="px-2 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono">
                                Click swatch
                              </span>
                            </label>
                            <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                              {[
                                { label: 'HEX', val: colorVals.hex.toUpperCase() },
                                { label: 'RGB', val: colorVals.rgb },
                                { label: 'HSL', val: colorVals.hsl }
                              ].map((fmt) => (
                                <button
                                  key={fmt.label}
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(fmt.val).catch(() => {});
                                    onShowToast(`Copied ${fmt.label}: ${fmt.val}`, 'success');
                                  }}
                                  className="p-2.5 rounded-xl bg-zinc-50 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 hover:border-blue-500 text-left cursor-pointer"
                                >
                                  <p className="text-[10px] font-bold text-zinc-500">{fmt.label} (copy)</p>
                                  <p className="text-xs font-mono font-bold text-zinc-900 dark:text-white truncate mt-0.5">
                                    {fmt.val}
                                  </p>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 9. World Clock / Timezone */}
                    {instantTool.type === 'timezone' && (() => {
                      const cityTime = new Intl.DateTimeFormat('en-US', {
                        timeZone: instantTool.timeZone,
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: true
                      }).format(clockNowMs);
                      const cityDate = new Intl.DateTimeFormat('en-US', {
                        timeZone: instantTool.timeZone,
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric'
                      }).format(clockNowMs);
                      const localTime = new Intl.DateTimeFormat('en-US', {
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true
                      }).format(clockNowMs);
                      return (
                        <div
                          data-testid="web-tool-timezone"
                          className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                              World Clock · {instantTool.city}
                            </p>
                            <p className="text-3xl sm:text-4xl font-bold font-mono text-zinc-950 dark:text-white tabular-nums mt-1">
                              {cityTime}
                            </p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                              {cityDate} · {instantTool.regionLabel || instantTool.timeZone}
                            </p>
                          </div>
                          <div className="px-4 py-3 rounded-xl bg-zinc-50 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 text-left sm:text-right">
                            <p className="text-[11px] font-semibold text-zinc-500">Your Local Time</p>
                            <p className="text-base font-bold font-mono text-zinc-900 dark:text-white tabular-nums">
                              {localTime}
                            </p>
                          </div>
                        </div>
                      );
                    })()}

                    {/* 10. Strong Password Generator */}
                    {instantTool.type === 'password' && (
                      <div
                        data-testid="web-tool-password"
                        className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            Strong Password Generator ({pwLength} chars)
                          </p>
                          <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={pwIncludeSymbols}
                              onChange={(e) => {
                                const sym = e.target.checked;
                                setPwIncludeSymbols(sym);
                                setGeneratedPassword(generateSecurePassword(pwLength, sym));
                              }}
                              className="accent-[#1a73e8]"
                            />
                            <span>Symbols</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-[#202124] border border-zinc-200 dark:border-zinc-700 font-mono text-sm sm:text-base font-bold text-zinc-950 dark:text-white truncate select-all">
                            {generatedPassword}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(generatedPassword).catch(() => {});
                              onShowToast('Password copied!', 'success');
                            }}
                            className="px-3.5 py-2.5 rounded-xl bg-[#1a73e8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => setGeneratedPassword(generateSecurePassword(pwLength, pwIncludeSymbols))}
                            className="px-3.5 py-2.5 rounded-xl bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            Regenerate
                          </button>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={32}
                          value={pwLength}
                          aria-label="Password length"
                          onChange={(e) => {
                            const len = Number(e.target.value);
                            setPwLength(len);
                            setGeneratedPassword(generateSecurePassword(len, pwIncludeSymbols));
                          }}
                          className="w-full accent-[#1a73e8]"
                        />
                      </div>
                    )}
                  </>
                )}

                {/* AI Mode Overview Card */}
                {(activeFilter === 'ai' || (activeFilter === 'all' && (aiLoading || aiResponse || aiError))) && (
                  <div
                    data-testid="web-ai-mode-card"
                    className="bg-gradient-to-br from-indigo-50 via-white to-blue-50 dark:from-[#14172b] dark:via-[#17171a] dark:to-[#101c2e] rounded-2xl border border-indigo-400/35 p-4 sm:p-5 space-y-3.5 shadow-sm"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#1a73e8] to-indigo-600 text-white flex items-center justify-center text-xs shadow-sm">
                          <i className="fa-solid fa-wand-magic-sparkles"></i>
                        </span>
                        <div>
                          <span className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 block leading-none">
                            AI Mode Overview
                          </span>
                          <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                            Live Web Grounded · Instant Answers
                          </span>
                        </div>
                      </div>
                      {!aiLoading && aiResponse && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(aiResponse).catch(() => {});
                            setAiCopied(true);
                            onShowToast('AI answer copied!', 'info');
                            setTimeout(() => setAiCopied(false), 1800);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-700 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-indigo-400 flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <i className={`fa-solid ${aiCopied ? 'fa-check text-emerald-500' : 'fa-copy'} text-[10px]`}></i>
                          <span>{aiCopied ? 'Copied' : 'Copy'}</span>
                        </button>
                      )}
                    </div>

                    {aiLoading ? (
                      <div className="space-y-2.5 py-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-300">
                          <i className="fa-solid fa-spinner fa-spin"></i>
                          <span>Searching live web &amp; preparing AI answer...</span>
                        </div>
                        <div className="space-y-2 animate-pulse">
                          <div className="h-3.5 w-11/12 bg-indigo-200/50 dark:bg-zinc-800 rounded"></div>
                          <div className="h-3.5 w-4/5 bg-indigo-200/50 dark:bg-zinc-800 rounded"></div>
                          <div className="h-3.5 w-3/4 bg-indigo-200/50 dark:bg-zinc-800 rounded"></div>
                        </div>
                      </div>
                    ) : aiError ? (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2 flex-wrap">
                        <span>{aiError}</span>
                        <button
                          type="button"
                          data-testid="retry-web-ai-btn"
                          onClick={() => submittedQuery && runAiModeSearch(submittedQuery, aiHistory)}
                          className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                        >
                          Retry AI Mode
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-2.5 text-sm text-zinc-800 dark:text-zinc-100 leading-relaxed">
                          {parseSafeMarkdown(aiResponse).map((block, bIdx) => {
                            const renderInline = (text: string) =>
                              parseInlineMarkdown(text).map((tok, tIdx) => {
                                if (tok.type === 'bold') {
                                  return (
                                    <strong key={tIdx} className="font-semibold text-zinc-950 dark:text-white">
                                      {tok.text}
                                    </strong>
                                  );
                                }
                                if (tok.type === 'italic') {
                                  return (
                                    <em key={tIdx} className="italic">
                                      {tok.text}
                                    </em>
                                  );
                                }
                                if (tok.type === 'code') {
                                  return (
                                    <code
                                      key={tIdx}
                                      className="px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 font-mono text-[12px] text-indigo-700 dark:text-indigo-300"
                                    >
                                      {tok.text}
                                    </code>
                                  );
                                }
                                if (tok.type === 'link') {
                                  return (
                                    <button
                                      key={tIdx}
                                      type="button"
                                      onClick={() => openInAppLink(tok.url, tok.text)}
                                      className="text-[#1a0dab] dark:text-[#8ab4f8] underline underline-offset-2 hover:opacity-80 cursor-pointer"
                                    >
                                      {tok.text}
                                    </button>
                                  );
                                }
                                return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>;
                              });

                            if (block.type === 'heading') {
                              return (
                                <h3
                                  key={bIdx}
                                  className={`${
                                    block.level === 1 ? 'text-base' : 'text-[14px]'
                                  } font-bold text-zinc-950 dark:text-white pt-1`}
                                >
                                  {renderInline(block.text)}
                                </h3>
                              );
                            }
                            if (block.type === 'ul') {
                              return (
                                <ul key={bIdx} className="list-disc pl-5 space-y-1.5 marker:text-indigo-500">
                                  {block.items.map((item, iIdx) => (
                                    <li key={iIdx}>{renderInline(item)}</li>
                                  ))}
                                </ul>
                              );
                            }
                            if (block.type === 'ol') {
                              return (
                                <ol key={bIdx} className="list-decimal pl-5 space-y-1.5 marker:font-semibold marker:text-indigo-600 dark:marker:text-indigo-400">
                                  {block.items.map((item, iIdx) => (
                                    <li key={iIdx}>{renderInline(item)}</li>
                                  ))}
                                </ol>
                              );
                            }
                            if (block.type === 'blockquote') {
                              return (
                                <blockquote
                                  key={bIdx}
                                  className="border-l-2 border-indigo-400 pl-3 py-0.5 text-zinc-700 dark:text-zinc-300 italic"
                                >
                                  {renderInline(block.text)}
                                </blockquote>
                              );
                            }
                            if (block.type === 'code_block') {
                              return (
                                <pre
                                  key={bIdx}
                                  className="p-3 rounded-xl bg-zinc-950 text-zinc-100 text-xs font-mono overflow-x-auto"
                                >
                                  <code>{block.code}</code>
                                </pre>
                              );
                            }
                            return <p key={bIdx}>{renderInline(block.text)}</p>;
                          })}
                        </div>

                        {aiSources.length > 0 && (
                          <div className="pt-2.5 border-t border-indigo-200/60 dark:border-zinc-800 space-y-2">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                              Verified Web Sources ({aiSources.length})
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                              {aiSources.map((src, i) => {
                                const host = extractHostnameLabel(src.uri);
                                return (
                                  <button
                                    key={`${src.uri}-${i}`}
                                    type="button"
                                    data-testid={`ai-source-link-${i}`}
                                    onClick={() => openInAppLink(src.uri, src.title)}
                                    className="text-left p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:border-indigo-500 transition-colors cursor-pointer flex items-start gap-2 min-w-0"
                                  >
                                    <img
                                      src={`https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(host)}`}
                                      alt=""
                                      className="w-4 h-4 rounded-sm mt-0.5 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-1">
                                        {src.title || host}
                                      </p>
                                      <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                                        {host}
                                      </p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {aiFollowUps.length > 0 && (
                          <div className="pt-2 space-y-1.5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                              Suggested Follow-ups
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {aiFollowUps.map((fq, idx) => (
                                <button
                                  key={`${fq}-${idx}`}
                                  type="button"
                                  data-testid={`ai-followup-chip-${idx}`}
                                  disabled={aiLoading}
                                  onClick={() => {
                                    setQuery(fq);
                                    setSubmittedQuery(fq);
                                    runAiModeSearch(fq, aiHistory);
                                  }}
                                  className="px-3 py-1.5 rounded-full bg-white/90 dark:bg-zinc-900 border border-indigo-200 dark:border-zinc-700 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer text-left"
                                >
                                  {fq}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <form onSubmit={handleFollowUpSubmit} className="pt-2 flex gap-2">
                          <input
                            type="text"
                            value={aiFollowUpInput}
                            onChange={(e) => setAiFollowUpInput(e.target.value)}
                            placeholder="Ask a follow-up in AI Mode..."
                            className="flex-1 px-3.5 py-2.5 rounded-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <button
                            type="submit"
                            disabled={!aiFollowUpInput.trim() || aiLoading}
                            className="px-4 py-2 rounded-full bg-[#1a73e8] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            Ask
                          </button>
                        </form>
                      </>
                    )}
                  </div>
                )}

                {/* Source Category Filters + Authentic Unboxed Google Search Results List */}
                {activeFilter === 'all' && results.length > 0 && (() => {
                  const categoryCounts: Record<WebSourceCategoryFilter, number> = {
                    all: results.length,
                    web: results.filter((r) => !r.category || r.category === 'web' || r.category === 'reference').length,
                    news: results.filter((r) => r.category === 'news').length,
                    discussion: results.filter((r) => r.category === 'discussion').length,
                    dev: results.filter((r) => r.category === 'dev').length
                  };
                  const visibleResults =
                    sourceCategory === 'all'
                      ? results
                      : sourceCategory === 'web'
                      ? results.filter((r) => !r.category || r.category === 'web' || r.category === 'reference')
                      : results.filter((r) => r.category === sourceCategory);

                  return (
                    <div className="space-y-5">
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                        {([
                          { id: 'all' as const, label: 'All Sources' },
                          { id: 'web' as const, label: 'Web' },
                          { id: 'news' as const, label: 'News' },
                          { id: 'discussion' as const, label: 'Discussions' },
                          { id: 'dev' as const, label: 'Dev & Code' }
                        ]).map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            data-testid={`web-cat-${cat.id}`}
                            onClick={() => setSourceCategory(cat.id)}
                            className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer border transition-colors ${
                              sourceCategory === cat.id
                                ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-transparent'
                                : 'bg-zinc-100 dark:bg-[#202124] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-blue-500/50'
                            }`}
                          >
                            {cat.label} ({categoryCounts[cat.id]})
                          </button>
                        ))}
                      </div>

                      <div data-testid="web-results-list" className="space-y-6">
                        {visibleResults.length === 0 ? (
                          <p className="text-xs text-zinc-500 py-3">
                            No results in this category filter — try All Sources.
                          </p>
                        ) : (
                          visibleResults.map((item, idx) => {
                            const isOfficial = /Official|Brand Website/i.test(item.source || '');
                            const isSaved = bookmarks.some((b) => b.url === item.url);
                            const isPeekOpen = openQuickPeekUrl === item.url;
                            const peekState = quickPeekByUrl[item.url];
                            return (
                              <article key={`${item.url}-${idx}`} className="group space-y-2">
                                <button
                                  type="button"
                                  data-testid={`web-result-link-${idx}`}
                                  onClick={() => openInAppLink(item.url, item.title)}
                                  className="w-full text-left block cursor-pointer"
                                >
                                  <div className="flex items-center gap-2.5 mb-1">
                                    <span className="w-7 h-7 rounded-full bg-zinc-100 dark:bg-[#202124] border border-zinc-200/80 dark:border-zinc-700/80 flex items-center justify-center shrink-0 overflow-hidden">
                                      {item.favicon ? (
                                        <img
                                          src={item.favicon}
                                          alt=""
                                          referrerPolicy="no-referrer"
                                          className="w-4 h-4 object-contain"
                                          onError={(e) => {
                                            (e.currentTarget as HTMLImageElement).style.display = 'none';
                                          }}
                                        />
                                      ) : (
                                        <i className="fa-solid fa-globe text-[11px] text-zinc-400"></i>
                                      )}
                                    </span>
                                    <div className="min-w-0 leading-tight">
                                      <p className="text-[13px] font-medium text-zinc-900 dark:text-zinc-200 truncate">
                                        {item.source}
                                        {isOfficial && (
                                          <span className="ml-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                            · Official
                                          </span>
                                        )}
                                      </p>
                                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                                        {item.displayUrl}
                                      </p>
                                    </div>
                                  </div>
                                  <h3 className="text-[19px] sm:text-[20px] font-normal text-[#1a0dab] dark:text-[#8ab4f8] group-hover:underline leading-snug">
                                    {item.title}
                                  </h3>
                                  <p className="text-sm text-zinc-600 dark:text-[#bdc1c6] mt-1 line-clamp-2 leading-relaxed">
                                    {item.snippet}
                                  </p>
                                </button>

                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    type="button"
                                    data-testid={`web-quick-peek-${idx}`}
                                    onClick={() => toggleQuickPeek(item.url)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border cursor-pointer transition-colors ${
                                      isPeekOpen
                                        ? 'bg-blue-600 text-white border-blue-600'
                                        : 'bg-zinc-50 dark:bg-[#202124] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-blue-500/60'
                                    }`}
                                  >
                                    <i className="fa-solid fa-eye text-[10px]"></i>
                                    <span>{isPeekOpen ? 'Hide Peek' : 'Quick Peek'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`web-bookmark-btn-${idx}`}
                                    onClick={() => toggleBookmarkSite(item)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border cursor-pointer transition-colors ${
                                      isSaved
                                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/35'
                                        : 'bg-zinc-50 dark:bg-[#202124] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-amber-500/60'
                                    }`}
                                  >
                                    <i className={`fa-${isSaved ? 'solid' : 'regular'} fa-bookmark text-[10px]`}></i>
                                    <span>{isSaved ? 'Saved' : 'Save'}</span>
                                  </button>
                                </div>

                                {isPeekOpen && (
                                  <div
                                    data-testid={`web-quick-peek-panel-${idx}`}
                                    className="rounded-xl bg-zinc-50 dark:bg-[#1b1c22] border border-zinc-200 dark:border-zinc-700/80 p-3.5 space-y-2 text-xs"
                                  >
                                    {peekState?.loading ? (
                                      <div className="flex items-center gap-2 text-zinc-500">
                                        <i className="fa-solid fa-spinner fa-spin"></i>
                                        <span>Extracting live page summary...</span>
                                      </div>
                                    ) : peekState?.error ? (
                                      <p className="text-amber-600 dark:text-amber-400">{peekState.error}</p>
                                    ) : peekState?.doc ? (
                                      <>
                                        <p className="font-bold text-zinc-900 dark:text-white">
                                          {peekState.doc.title}
                                        </p>
                                        {peekState.doc.description && (
                                          <p className="text-zinc-600 dark:text-zinc-300 italic">
                                            {peekState.doc.description}
                                          </p>
                                        )}
                                        <div className="space-y-1.5 text-zinc-700 dark:text-zinc-300 leading-relaxed">
                                          {peekState.doc.sections
                                            .filter((s) => s.type === 'paragraph')
                                            .slice(0, 3)
                                            .map((sec, sIdx) => (
                                              <p key={sIdx} className="line-clamp-3">
                                                {sec.text}
                                              </p>
                                            ))}
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => openInAppLink(item.url, item.title)}
                                          className="text-xs font-bold text-[#1a73e8] dark:text-[#8ab4f8] hover:underline cursor-pointer pt-1"
                                        >
                                          Open Full Site in NOVA →
                                        </button>
                                      </>
                                    ) : null}
                                  </div>
                                )}
                              </article>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Mobile Inline Knowledge Panel (renders right after top results on small screens) */}
                {activeFilter === 'all' && instantAnswer && (
                  <div className="lg:hidden bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 flex gap-3.5 items-start">
                    {instantAnswer.image && (
                      <img
                        src={instantAnswer.image}
                        alt={instantAnswer.heading}
                        referrerPolicy="no-referrer"
                        className="w-20 h-20 rounded-xl object-cover shrink-0 border border-zinc-200 dark:border-zinc-700"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        {instantAnswer.source}
                      </p>
                      <h2 className="text-base font-bold text-zinc-900 dark:text-white leading-snug">
                        {instantAnswer.heading}
                      </h2>
                      <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed line-clamp-3">
                        {instantAnswer.abstract}
                      </p>
                      {instantAnswer.url && (
                        <button
                          type="button"
                          onClick={() => openInAppLink(instantAnswer.url, instantAnswer.heading)}
                          className="text-xs font-semibold text-[#1a73e8] dark:text-[#8ab4f8] hover:underline pt-0.5 cursor-pointer"
                        >
                          Read full article in NOVA →
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Google "People also ask" Accordion */}
                {activeFilter === 'all' && peopleAlsoAsk.length > 0 && (
                  <div data-testid="web-paa-box" className="pt-2 space-y-2">
                    <h3 className="text-lg font-normal text-zinc-900 dark:text-white">People also ask</h3>
                    <div className="border-y border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800">
                      {peopleAlsoAsk.map((qa, idx) => {
                        const isOpen = openPaaIdx === idx;
                        return (
                          <div key={idx} className="py-3">
                            <button
                              type="button"
                              onClick={() => setOpenPaaIdx(isOpen ? null : idx)}
                              className="w-full flex items-center justify-between gap-3 text-left text-sm font-medium text-zinc-900 dark:text-white cursor-pointer"
                            >
                              <span>{qa.question}</span>
                              <i className={`fa-solid fa-chevron-${isOpen ? 'up' : 'down'} text-xs text-zinc-400 shrink-0`}></i>
                            </button>
                            {isOpen && (
                              <div className="mt-2 space-y-2 text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
                                <p>{qa.answer}</p>
                                {qa.url && (
                                  <button
                                    type="button"
                                    onClick={() => openInAppLink(qa.url!, qa.question)}
                                    className="text-xs font-semibold text-[#1a73e8] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                                  >
                                    Read source inside NOVA →
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Images Tab OR Google Images Strip */}
                {(activeFilter === 'images' || (activeFilter === 'all' && images.length > 0)) && (
                  <div data-testid="web-images-section" className="space-y-3 pt-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-normal text-zinc-900 dark:text-white">
                        Images
                      </h3>
                      {activeFilter === 'all' && images.length > 4 && (
                        <button
                          type="button"
                          onClick={() => setActiveFilter('images')}
                          className="text-xs font-medium text-[#1a73e8] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                        >
                          More images →
                        </button>
                      )}
                    </div>
                    {images.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4 text-center">No images found for "{submittedQuery}".</p>
                    ) : (
                      <div className={`grid gap-2.5 ${activeFilter === 'images' ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4' : 'grid-cols-2 sm:grid-cols-4'}`}>
                        {(activeFilter === 'images' ? images : images.slice(0, 4)).map((img, idx) => (
                          <button
                            key={`${img.thumbUrl}-${idx}`}
                            type="button"
                            data-testid={`web-image-card-${idx}`}
                            onClick={() => setLightboxImage(img)}
                            className="text-left rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 hover:border-blue-500/70 bg-zinc-50 dark:bg-[#17171a] transition-colors cursor-pointer group"
                          >
                            <div className="aspect-square bg-zinc-900 overflow-hidden">
                              <img
                                src={img.thumbUrl}
                                alt={img.title}
                                referrerPolicy="no-referrer"
                                loading={activeFilter === 'all' && idx < 4 ? 'eager' : 'lazy'}
                                onError={(e) => {
                                  const card = e.currentTarget.closest('button') as HTMLElement | null;
                                  if (card) card.style.display = 'none';
                                }}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              />
                            </div>
                            <p className="p-2 text-[11px] font-medium text-zinc-800 dark:text-zinc-200 truncate">
                              {img.title}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Videos Section */}
                {(activeFilter === 'videos' || (activeFilter === 'all' && videos.length > 0)) && (
                  <div className="space-y-3 pt-1">
                    <h3 className="text-lg font-normal text-zinc-900 dark:text-white">
                      Videos
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {videos.map((v) => (
                        <button
                          key={v.videoId}
                          type="button"
                          onClick={() => setPlayingVideo(v)}
                          className="text-left rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 hover:border-blue-500/60 bg-white dark:bg-[#17171a] transition-colors cursor-pointer group"
                        >
                          <div className="relative aspect-video bg-black">
                            <img
                              src={v.thumb}
                              alt={v.title}
                              className="w-full h-full object-cover group-hover:opacity-90 transition-opacity"
                            />
                            <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-semibold tabular-nums">
                              {v.lengthText || 'HD'}
                            </span>
                          </div>
                          <div className="p-2.5 space-y-1">
                            <p className="text-xs font-semibold text-zinc-900 dark:text-white line-clamp-2">
                              {v.title}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                              {v.channel} · {v.viewCountText || 'YouTube'}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Top Stories / News */}
                {(activeFilter === 'news' || (activeFilter === 'all' && news.length > 0)) && (
                  <div data-testid="web-news-section" className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-normal text-zinc-900 dark:text-white">
                        Top stories
                      </h3>
                      {activeFilter === 'all' && news.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setActiveFilter('news')}
                          className="text-xs font-medium text-[#1a73e8] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                        >
                          More news →
                        </button>
                      )}
                    </div>
                    {news.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4 text-center">No recent news stories for "{submittedQuery}".</p>
                    ) : (
                      <div className="border-y border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800">
                        {(activeFilter === 'news' ? news : news.slice(0, 3)).map((item, idx) => (
                          <button
                            key={`${item.url}-${idx}`}
                            type="button"
                            onClick={() => openInAppLink(item.url, item.title)}
                            className="w-full text-left py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors cursor-pointer space-y-1 block"
                          >
                            <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                              {item.publisher} · {item.publishedAt}
                            </p>
                            <h4 className="text-sm sm:text-base font-normal text-[#1a0dab] dark:text-[#8ab4f8] hover:underline leading-snug">
                              {item.title}
                            </h4>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Books Tab */}
                {activeFilter === 'books' && (
                  <div data-testid="web-books-section" className="space-y-3">
                    <h3 className="text-lg font-normal text-zinc-900 dark:text-white">
                      Books matching "{submittedQuery}"
                    </h3>
                    {books.length === 0 ? (
                      <p className="text-xs text-zinc-500 py-6 text-center">No books found for "{submittedQuery}".</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {books.map((bk, idx) => (
                          <button
                            key={`${bk.url}-${idx}`}
                            type="button"
                            onClick={() => openInAppLink(bk.url, bk.title)}
                            className="flex gap-3 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-blue-500/60 bg-white dark:bg-[#17171a] text-left transition-colors cursor-pointer"
                          >
                            <div className="w-14 h-20 rounded-lg bg-zinc-200 dark:bg-zinc-800 overflow-hidden shrink-0 flex items-center justify-center">
                              {bk.coverUrl ? (
                                <img src={bk.coverUrl} alt={bk.title} className="w-full h-full object-cover" />
                              ) : (
                                <i className="fa-solid fa-book text-zinc-400"></i>
                              )}
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <h4 className="text-sm font-semibold text-[#1a0dab] dark:text-[#8ab4f8] line-clamp-2">{bk.title}</h4>
                              <p className="text-xs text-zinc-600 dark:text-zinc-300 truncate">{bk.author}</p>
                              {bk.year && <p className="text-[11px] text-zinc-500">Published {bk.year}</p>}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Maps / Places Tab */}
                {activeFilter === 'maps' && (
                  <div data-testid="web-maps-section" className="space-y-3">
                    <h3 className="text-lg font-normal text-zinc-900 dark:text-white">
                      Maps &amp; Places for "{submittedQuery}"
                    </h3>
                    {!activePlace ? (
                      <p className="text-xs text-zinc-500 py-6 text-center">No map coordinates matched "{submittedQuery}".</p>
                    ) : (
                      <div className="space-y-3">
                        <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-900">
                          <iframe
                            title={`Map of ${activePlace.name}`}
                            src={`https://www.openstreetmap.org/export/embed.html?bbox=${activePlace.lon - 0.08}%2C${activePlace.lat - 0.05}%2C${activePlace.lon + 0.08}%2C${activePlace.lat + 0.05}&layer=mapnik&marker=${activePlace.lat}%2C${activePlace.lon}`}
                            className="w-full h-full border-0"
                          />
                        </div>
                        <div className="space-y-2">
                          {places.map((pl, idx) => (
                            <div
                              key={`${pl.lat}-${pl.lon}-${idx}`}
                              onClick={() => setSelectedPlaceIdx(idx)}
                              className={`p-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                                idx === selectedPlaceIdx
                                  ? 'border-blue-500 bg-blue-500/5'
                                  : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">{pl.name}</p>
                                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">{pl.displayName}</p>
                                <p className="text-[11px] font-mono text-zinc-400 mt-0.5 tabular-nums">
                                  {pl.type} · {pl.lat.toFixed(4)}, {pl.lon.toFixed(4)}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openInAppLink(pl.osmUrl, pl.name);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 shrink-0 cursor-pointer"
                              >
                                Details
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Google Related Searches (2-Column Pill Rows) */}
                {activeFilter === 'all' && relatedSearches.length > 0 && (
                  <div data-testid="web-related-searches" className="space-y-3 pt-2">
                    <h3 className="text-lg font-normal text-zinc-900 dark:text-white">Related searches</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {relatedSearches.map((term) => (
                        <button
                          key={term}
                          type="button"
                          onClick={() => executeSearch(term)}
                          className="px-4 py-2.5 rounded-full bg-zinc-100 dark:bg-[#202124] hover:bg-zinc-200 dark:hover:bg-[#303134] text-xs sm:text-sm font-medium text-zinc-800 dark:text-zinc-100 flex items-center gap-3 text-left transition-colors cursor-pointer"
                        >
                          <i className="fa-solid fa-magnifying-glass text-xs text-zinc-400"></i>
                          <span className="truncate">{term}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeFilter === 'all' &&
                  results.length === 0 &&
                  videos.length === 0 &&
                  images.length === 0 &&
                  news.length === 0 &&
                  !instantTool &&
                  !instantAnswer && (
                    <div className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-8 text-center">
                      <i className="fa-solid fa-magnifying-glass text-2xl text-zinc-400 mb-2 block"></i>
                      <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                        Your search - <span className="font-bold">{submittedQuery}</span> - did not match any instant documents.
                      </p>
                      <p className="text-xs text-zinc-500 mt-1">
                        Try switching to AI Mode or searching different keywords.
                      </p>
                    </div>
                  )}
              </div>

              {/* Right Column: Desktop Google Knowledge Panel + Quick Place Preview */}
              {activeFilter === 'all' && (instantAnswer || activePlace) && (
                <aside
                  data-testid="web-knowledge-panel"
                  className="hidden lg:block sticky top-4 space-y-4"
                >
                  {instantAnswer && (
                    <div className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-sm">
                      {instantAnswer.image && (
                        <img
                          src={instantAnswer.image}
                          alt={instantAnswer.heading}
                          referrerPolicy="no-referrer"
                          className="w-full max-h-48 object-cover border-b border-zinc-200 dark:border-zinc-800"
                        />
                      )}
                      <div className="p-4 space-y-2.5">
                        <div>
                          <h2 className="text-xl font-normal text-zinc-950 dark:text-white leading-snug">
                            {instantAnswer.heading}
                          </h2>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                            {instantAnswer.source}
                          </p>
                        </div>
                        <p className="text-xs sm:text-[13px] text-zinc-600 dark:text-zinc-300 leading-relaxed">
                          {instantAnswer.abstract}
                        </p>
                        {instantAnswer.url && (
                          <button
                            type="button"
                            data-testid="instant-answer-read-more"
                            onClick={() => openInAppLink(instantAnswer.url, instantAnswer.heading)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1a73e8] dark:text-[#8ab4f8] hover:underline pt-1 cursor-pointer"
                          >
                            <span>Read full article in NOVA</span>
                            <i className="fa-solid fa-book-open text-[10px]"></i>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {activePlace && (
                    <div className="bg-white dark:bg-[#17171a] rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden shadow-sm">
                      <div className="aspect-[16/10] w-full bg-zinc-900">
                        <iframe
                          title={`Map preview of ${activePlace.name}`}
                          src={`https://www.openstreetmap.org/export/embed.html?bbox=${activePlace.lon - 0.06}%2C${activePlace.lat - 0.04}%2C${activePlace.lon + 0.06}%2C${activePlace.lat + 0.04}&layer=mapnik&marker=${activePlace.lat}%2C${activePlace.lon}`}
                          className="w-full h-full border-0"
                        />
                      </div>
                      <div className="p-3.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">{activePlace.name}</p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{activePlace.type}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveFilter('maps')}
                          className="px-3 py-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 hover:bg-blue-500/10 text-xs font-semibold text-[#1a73e8] dark:text-[#8ab4f8] shrink-0 cursor-pointer"
                        >
                          Maps
                        </button>
                      </div>
                    </div>
                  )}
                </aside>
              )}
            </div>
          )}
        </div>
      )}

      {/* Image Lightbox Modal (Keeps exploration inside NOVA) */}
      {lightboxImage && (
        <div
          data-testid="web-image-lightbox"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 flex items-center justify-between border-b border-zinc-800 gap-3">
              <p className="text-sm font-bold text-white truncate">{lightboxImage.title}</p>
              <button
                type="button"
                aria-label="Close image preview"
                onClick={() => setLightboxImage(null)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[65vh] overflow-hidden">
              <img
                src={lightboxImage.fullUrl || lightboxImage.thumbUrl}
                alt={lightboxImage.title}
                className="max-h-[65vh] w-auto object-contain"
              />
            </div>
            <div className="px-4 py-3 flex items-center justify-between border-t border-zinc-800 gap-3">
              <span className="text-xs text-zinc-400 truncate">{lightboxImage.source}</span>
              <button
                type="button"
                onClick={() => {
                  const target = lightboxImage;
                  setLightboxImage(null);
                  openInAppLink(target.sourceUrl, target.title);
                }}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Read Source inside NOVA
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Real Website Browser & Clean Reader (Chrome Custom Tab style inside NOVA) */}
      {activeWebEntry && (
        <div
          data-testid="in-app-web-viewer"
          className="fixed inset-0 z-50 bg-white flex flex-col overflow-hidden"
        >
          <div className="w-full h-full bg-white flex flex-col overflow-hidden">
            {/* Chrome Custom Tab Top Bar */}
            <div className="px-2 sm:px-4 py-2 border-b border-zinc-200 bg-white flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
              <div className="flex items-center gap-1 min-w-0 flex-1">
                <button
                  type="button"
                  data-testid="in-app-web-back"
                  onClick={handleInAppWebBack}
                  className="px-2 sm:px-2.5 py-1.5 rounded-full hover:bg-zinc-100 text-zinc-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  title={webHistory.length > 1 ? 'Go Back' : 'Back to Search Results'}
                >
                  <i className="fa-solid fa-arrow-left text-sm"></i>
                  <span className="hidden sm:inline">{webHistory.length > 1 ? 'Back' : 'Search'}</span>
                </button>
                <button
                  type="button"
                  data-testid="in-app-web-forward"
                  disabled={webForwardStack.length === 0}
                  onClick={handleInAppWebForward}
                  aria-label="Forward"
                  className="hidden sm:flex w-8 h-8 rounded-full hover:bg-zinc-100 disabled:opacity-30 text-zinc-700 text-xs items-center justify-center cursor-pointer shrink-0 transition-colors"
                  title="Forward"
                >
                  <i className="fa-solid fa-arrow-right"></i>
                </button>
                <form
                  onSubmit={handleAddressBarNavigate}
                  className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-[#f1f3f4] hover:bg-[#e8eaed] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#1a73e8] border border-transparent focus-within:border-[#1a73e8]/30 transition-all"
                >
                  <i className="fa-solid fa-lock text-[11px] text-[#188038] shrink-0"></i>
                  <input
                    type="text"
                    data-testid="in-app-web-address-input"
                    aria-label="Website address"
                    value={webAddressDraft || activeWebEntry.url}
                    onChange={(e) => setWebAddressDraft(e.target.value)}
                    onFocus={(e) => {
                      if (!webAddressDraft) setWebAddressDraft(activeWebEntry.url);
                      e.currentTarget.select();
                    }}
                    placeholder="Search or enter website URL"
                    className="w-full min-w-0 bg-transparent text-[13px] font-normal text-[#202124] focus:outline-none truncate"
                  />
                </form>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="in-app-web-copy-link"
                  onClick={() => {
                    navigator.clipboard?.writeText(activeWebEntry.url).catch(() => {});
                    onShowToast('Link copied!', 'success');
                  }}
                  className="hidden sm:flex w-8 h-8 rounded-full hover:bg-zinc-100 text-zinc-600 items-center justify-center text-xs cursor-pointer transition-colors"
                  title="Copy Link"
                >
                  <i className="fa-solid fa-link"></i>
                </button>
                <button
                  type="button"
                  data-testid="in-app-web-bookmark-btn"
                  aria-label="Bookmark this website"
                  onClick={() =>
                    toggleBookmarkSite({
                      url: activeWebEntry.url,
                      title: activeWebEntry.title,
                      displayUrl: activeWebEntry.url
                    })
                  }
                  className={`hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-xs cursor-pointer transition-colors ${
                    bookmarks.some((b) => b.url === activeWebEntry.url)
                      ? 'bg-[#fef7e0] text-[#f9ab00]'
                      : 'hover:bg-zinc-100 text-zinc-600'
                  }`}
                  title="Bookmark Website"
                >
                  <i className={`fa-${bookmarks.some((b) => b.url === activeWebEntry.url) ? 'solid' : 'regular'} fa-bookmark`}></i>
                </button>
                <button
                  type="button"
                  data-testid="in-app-web-mode-toggle"
                  onClick={toggleActiveWebViewMode}
                  className="px-2 sm:px-2.5 py-1.5 rounded-full bg-[#e8f0fe] text-[#1a73e8] text-[11px] font-semibold hover:bg-[#d2e3fc] cursor-pointer transition-colors"
                >
                  {activeWebEntry.viewMode === 'reader' ? 'Live Site' : 'Reader'}
                </button>
                <button
                  type="button"
                  aria-label="Reload page"
                  onClick={retryActiveWebPage}
                  className="w-8 h-8 rounded-full hover:bg-zinc-100 text-zinc-600 flex items-center justify-center text-xs cursor-pointer transition-colors"
                  title="Reload"
                >
                  <i className={`fa-solid fa-rotate-right ${activeWebEntry.loading ? 'fa-spin' : ''}`}></i>
                </button>
                <a
                  href={activeWebEntry.url}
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
                  aria-label="Close web viewer"
                  data-testid="in-app-web-close"
                  onClick={() => {
                    setWebHistory([]);
                    setWebForwardStack([]);
                  }}
                  className="w-8 h-8 rounded-full hover:bg-zinc-100 text-zinc-700 flex items-center justify-center text-sm cursor-pointer transition-colors"
                  title="Close to Search Results"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-y-auto bg-white text-[#202124] relative">
              {activeWebEntry.viewMode === 'iframe' ? (
                <>
                  {activeWebEntry.loading && (
                    <div className="absolute top-0 left-0 right-0 h-[2px] bg-[#e8f0fe] overflow-hidden z-10 pointer-events-none">
                      <div className="h-full w-1/2 bg-[#1a73e8] animate-pulse" />
                    </div>
                  )}
                  <iframe
                    key={`${activeWebEntry.url}-${iframeRevision}`}
                    src={api.getWebProxyUrl(activeWebEntry.url)}
                    title={activeWebEntry.title}
                    onLoad={() => {
                      setWebHistory((prev) =>
                        prev.map((entry, idx) =>
                          idx === prev.length - 1 && entry.url === activeWebEntry.url
                            ? { ...entry, loading: false }
                            : entry
                        )
                      );
                    }}
                    className="w-full h-full border-0 bg-white block"
                    sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
                    data-testid="in-app-web-proxy-iframe"
                  />
                </>
              ) : activeWebEntry.loading ? (
                <div className="p-6 max-w-2xl mx-auto space-y-4 animate-pulse">
                  <div className="h-6 w-3/4 bg-zinc-200 rounded-lg"></div>
                  <div className="h-4 w-1/2 bg-zinc-200 rounded"></div>
                  <div className="h-40 w-full bg-zinc-200 rounded-xl"></div>
                  <div className="space-y-2">
                    <div className="h-3 w-full bg-zinc-200 rounded"></div>
                    <div className="h-3 w-5/6 bg-zinc-200 rounded"></div>
                    <div className="h-3 w-4/6 bg-zinc-200 rounded"></div>
                  </div>
                </div>
              ) : activeWebEntry.error ? (
                <div className="p-8 max-w-md mx-auto text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto text-xl">
                    <i className="fa-solid fa-triangle-exclamation"></i>
                  </div>
                  <h3 className="text-sm font-bold text-[#202124]">
                    Unable to load webpage inside reader
                  </h3>
                  <p className="text-xs text-[#5f6368]">
                    {activeWebEntry.error}
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        setWebHistory((prev) =>
                          prev.map((entry, idx) =>
                            idx === prev.length - 1 ? { ...entry, viewMode: 'iframe' } : entry
                          )
                        )
                      }
                      className="px-4 py-2 rounded-full bg-[#1a73e8] text-white text-xs font-semibold cursor-pointer"
                    >
                      Open Live Site
                    </button>
                    <button
                      type="button"
                      onClick={retryActiveWebPage}
                      className="px-4 py-2 rounded-full bg-[#f1f3f4] text-[#202124] text-xs font-semibold cursor-pointer"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={handleInAppWebBack}
                      className="px-4 py-2 rounded-full bg-[#f1f3f4] text-[#3c4043] text-xs font-semibold cursor-pointer"
                    >
                      Back to Search
                    </button>
                  </div>
                </div>
              ) : activeWebEntry.document ? (
                <article className="max-w-3xl mx-auto p-5 sm:p-8 space-y-4">
                  <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#1a73e8]">
                    <i className="fa-solid fa-globe"></i>
                    <span>{activeWebEntry.document.siteName}</span>
                  </div>
                  <h1 className="text-xl sm:text-2xl font-bold text-[#202124] leading-snug">
                    {activeWebEntry.document.title}
                  </h1>
                  {activeWebEntry.document.description && (
                    <p className="text-sm font-medium text-[#3c4043] bg-[#f8f9fa] p-3.5 rounded-xl border border-zinc-200">
                      {activeWebEntry.document.description}
                    </p>
                  )}
                  {activeWebEntry.document.image && (
                    <img
                      src={activeWebEntry.document.image}
                      alt={activeWebEntry.document.title}
                      className="w-full max-h-72 object-cover rounded-xl border border-zinc-200"
                    />
                  )}
                  <div className="space-y-3 pt-1">
                    {activeWebEntry.document.sections.length > 0 ? (
                      activeWebEntry.document.sections.map((sec, idx) => {
                        if (sec.type === 'heading') {
                          return (
                            <h2 key={idx} className="text-base sm:text-lg font-bold text-[#202124] pt-2">
                              {sec.text}
                            </h2>
                          );
                        }
                        return (
                          <p key={idx} className="text-sm sm:text-[15px] text-[#3c4043] leading-relaxed">
                            {sec.text}
                          </p>
                        );
                      })
                    ) : (
                      <p className="text-sm text-[#5f6368]">
                        This page uses dynamic scripts. Switch to Live Site or open in a browser tab.
                      </p>
                    )}
                  </div>

                  {activeWebEntry.document.links.length > 0 && (
                    <div className="pt-5 border-t border-zinc-200 space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#5f6368]">
                        Links on this page
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {activeWebEntry.document.links.map((lnk, idx) => (
                          <button
                            key={`${lnk.url}-${idx}`}
                            type="button"
                            onClick={() => openInAppLink(lnk.url, lnk.title)}
                            className="px-3 py-1.5 rounded-full bg-[#f1f3f4] hover:bg-[#e8f0fe] text-[#1a73e8] text-xs font-medium transition-colors cursor-pointer text-left max-w-xs truncate"
                          >
                            {lnk.title}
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
      )}

      {/* Embedded YouTube Player Modal */}
      {playingVideo && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 py-3 flex items-center justify-between border-b border-zinc-800">
              <p className="text-sm font-bold text-white truncate pr-4">
                {playingVideo.title}
              </p>
              <button
                type="button"
                aria-label="Close video player"
                onClick={() => setPlayingVideo(null)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="aspect-video bg-black">
              <iframe
                src={`https://www.youtube.com/embed/${encodeURIComponent(playingVideo.videoId)}?autoplay=1`}
                title={playingVideo.title}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
