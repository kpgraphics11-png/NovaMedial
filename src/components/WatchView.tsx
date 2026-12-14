import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FloatingWatchSession,
  User,
  WatchHistoryEntry,
  YouTubeChannelItem,
  YouTubeChannelProfile,
  YouTubeVideoItem
} from '../types/index.ts';
import { api } from '../services/api.ts';
import {
  buildYouTubeFastEmbedUrl,
  clampWatchPlaybackSpeed,
  computeDriftAnchoredTurboStep,
  computeSmoothTurboCadence,
  WatchDownloadQuality,
  WATCH_DOWNLOAD_QUALITY_OPTIONS,
  computeWatchHybridSpeedPlan,
  computeWatchLandscapeLayout,
  detectPhoneLandscapeTilt,
  estimateWatchDownloadSizeLabel,
  extractYouTubeChannelIdentifier,
  extractYouTubeVideoId,
  getWatchSpeedEngineStatus,
  getWatchSpeedHudDisplay,
  isPhysicalPhoneLandscape,
  isTurboSeekSettled,
  normalizeWatchDownloadQuality,
  rankWatchRecommendations,
  resolveWatchAutoLandscapeState,
  shouldEnforceHtml5PlaybackRate,
  shouldReapplyWatchNativeRate,
  shouldShowWatchEndScreenHideControl,
  shouldSyncYouTubeNativeRate,
  shouldUseDirectServerDownload,
  splitWatchVideosAndShorts,
  type PhoneLandscapeTiltSide,
  type WatchLandscapeTrigger
} from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import {
  clearAllOfflineWatchVideos,
  computeOfflineStorageSummary,
  deleteOfflineWatchVideo,
  fetchImageAsDataUrl,
  filterOfflineWatchVideos,
  formatOfflineFileSize,
  getOfflineWatchVideoRecord,
  isVerifiedOfflineWatchRecord,
  mergeOfflineWatchRecord,
  OfflineWatchVideoMeta,
  purgeUnverifiedOfflineWatchVideos,
  sanitizeOfflineVideoFilename,
  saveOfflineWatchVideo,
  toYouTubeVideoItem
} from '../utils/watchOffline.ts';

interface WatchViewProps {
  currentUser?: User | null;
  isOnline?: boolean;
  pendingWatchTarget?: {
    videoId?: string;
    channelUrl?: string;
    channelName?: string;
    channelId?: string;
  } | null;
  onClearPendingWatchTarget?: () => void;
  resumeSession?: FloatingWatchSession | null;
  onClearResumeSession?: () => void;
  onFloatMiniPlayer?: (session: FloatingWatchSession) => void;
  onActivePlaybackSnapshot?: (snapshot: FloatingWatchSession | null) => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  onShowToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type WatchViewMode = 'home' | 'search' | 'channel' | 'player' | 'downloads';

const YOUTUBE_CATEGORIES = [
  { id: 'all', label: 'All', query: 'Trending India songs tech 2025' },
  { id: 'music', label: 'Music', query: 'Bollywood Punjabi latest hit songs' },
  { id: 'bollywood', label: 'Bollywood', query: 'Arijit Singh Darshan Raval hits' },
  { id: 'punjabi', label: 'Punjabi', query: 'Guru Randhawa Badshah Punjabi songs' },
  { id: 'tech', label: 'Tech', query: 'Latest smartphone technology review' },
  { id: 'gaming', label: 'Gaming', query: 'Trending gaming highlights' },
  { id: 'podcasts', label: 'Podcasts', query: 'Top Hindi English podcasts' }
];

const SPEED_PRESETS = [0, 0.25, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];

const INITIAL_YOUTUBE_VIDEOS: YouTubeVideoItem[] = [
  {
    videoId: 'Tn6-PIqc4UM',
    title: 'React in 100 Seconds — Fireship Tech Explainer',
    channel: 'Fireship',
    viewCountText: '3.1M views',
    publishedTimeText: 'Tech',
    lengthText: '2:14',
    thumb: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/mqdefault.jpg'
  },
  {
    videoId: 'aqz-KE-bpKQ',
    title: 'Big Buck Bunny 60fps 4K — Blender Open Movie',
    channel: 'Blender Foundation',
    viewCountText: '18M views',
    publishedTimeText: 'Featured',
    lengthText: '10:34',
    thumb: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mqdefault.jpg'
  },
  {
    videoId: 'LXb3EKWsInQ',
    title: 'COSTA RICA IN 4K 60fps HDR (Ultra HD)',
    channel: 'Jacob + Katie Schwarz',
    viewCountText: '140M views',
    publishedTimeText: '4K HDR',
    lengthText: '5:13',
    thumb: 'https://i.ytimg.com/vi/LXb3EKWsInQ/mqdefault.jpg'
  },
  {
    videoId: 'jNQXAC9IVRw',
    title: 'Me at the zoo — YouTube Original Classic',
    channel: 'jawed',
    viewCountText: '330M views',
    publishedTimeText: 'Classic',
    lengthText: '0:19',
    thumb: 'https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg'
  },
  {
    videoId: 'BddP6PYo2gs',
    title: 'Kesariya - Brahmāstra | Arijit Singh | Pritam',
    channel: 'Sony Music India',
    viewCountText: '580M views',
    publishedTimeText: 'Bollywood',
    lengthText: '4:28',
    thumb: 'https://i.ytimg.com/vi/BddP6PYo2gs/mqdefault.jpg'
  },
  {
    videoId: '6MgsHSAcI9k',
    title: 'Lahore — Guru Randhawa | Official Music Video',
    channel: 'T-Series',
    viewCountText: '1.1B views',
    publishedTimeText: 'Punjabi',
    lengthText: '3:55',
    thumb: 'https://i.ytimg.com/vi/6MgsHSAcI9k/mqdefault.jpg'
  }
];

const INITIAL_YOUTUBE_SHORTS: YouTubeVideoItem[] = [
  {
    videoId: 'LXb3EKWsInQ',
    title: 'COSTA RICA 4K 60fps Ultra HD Reel',
    channel: 'Jacob + Katie Schwarz',
    viewCountText: '140M views',
    publishedTimeText: 'Shorts',
    lengthText: 'Shorts',
    isShort: true,
    thumb: 'https://i.ytimg.com/vi/LXb3EKWsInQ/mqdefault.jpg'
  },
  {
    videoId: 'jNQXAC9IVRw',
    title: 'Me at the zoo — First YouTube Classic',
    channel: 'jawed',
    viewCountText: '330M views',
    publishedTimeText: 'Shorts',
    lengthText: 'Shorts',
    isShort: true,
    thumb: 'https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg'
  },
  {
    videoId: 'Tn6-PIqc4UM',
    title: 'React in 100 Seconds #shorts',
    channel: 'Fireship',
    viewCountText: '3.1M views',
    publishedTimeText: 'Shorts',
    lengthText: 'Shorts',
    isShort: true,
    thumb: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/mqdefault.jpg'
  },
  {
    videoId: 'aqz-KE-bpKQ',
    title: 'Big Buck Bunny 60fps #shorts',
    channel: 'Blender Foundation',
    viewCountText: '18M views',
    publishedTimeText: 'Shorts',
    lengthText: 'Shorts',
    isShort: true,
    thumb: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mqdefault.jpg'
  },
  {
    videoId: 'dQw4w9WgXcQ',
    title: 'Classic 80s Synth Beat #shorts',
    channel: 'Rick Astley',
    viewCountText: '1.6B views',
    publishedTimeText: 'Shorts',
    lengthText: 'Shorts',
    isShort: true,
    thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg'
  },
  {
    videoId: 'BddP6PYo2gs',
    title: 'Kesariya Romantic Hook Cut #shorts',
    channel: 'Sony Music India',
    viewCountText: '580M views',
    publishedTimeText: 'Shorts',
    lengthText: 'Shorts',
    isShort: true,
    thumb: 'https://i.ytimg.com/vi/BddP6PYo2gs/mqdefault.jpg'
  }
];

function handleThumbError(e: React.SyntheticEvent<HTMLImageElement>, videoId: string) {
  const img = e.currentTarget;
  if (img.dataset.fallbackStage === 'hq') {
    img.dataset.fallbackStage = 'done';
    img.src = `https://i.ytimg.com/vi/${videoId}/default.jpg`;
    return;
  }
  if (!img.dataset.fallbackStage) {
    img.dataset.fallbackStage = 'hq';
    img.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }
}

let ytIframeApiPromise: Promise<any> | null = null;
function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const w = window as any;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (ytIframeApiPromise) return ytIframeApiPromise;
  ytIframeApiPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (val: any) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timeout = window.setTimeout(() => finish(w.YT?.Player ? w.YT : null), 6000);
    const prevReady = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prevReady === 'function') {
        try {
          prevReady();
        } catch {}
      }
      finish(w.YT?.Player ? w.YT : null);
    };
    if (!document.getElementById('nova-yt-iframe-api-script')) {
      const script = document.createElement('script');
      script.id = 'nova-yt-iframe-api-script';
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        finish(null);
      };
      document.head.appendChild(script);
    }
  });
  return ytIframeApiPromise;
}

export const WatchView: React.FC<WatchViewProps> = ({
  currentUser,
  isOnline,
  pendingWatchTarget,
  onClearPendingWatchTarget,
  resumeSession,
  onClearResumeSession,
  onFloatMiniPlayer,
  onActivePlaybackSnapshot,
  onOpenInAppUrl,
  onShowToast
}) => {
  const [localOnline, setLocalOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const effectiveOnline = typeof isOnline === 'boolean' ? isOnline : localOnline;

  const [viewMode, setViewMode] = useState<WatchViewMode>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'downloads' : 'home'
  );
  const [videos, setVideos] = useState<YouTubeVideoItem[]>(INITIAL_YOUTUBE_VIDEOS);
  const [shorts, setShorts] = useState<YouTubeVideoItem[]>(INITIAL_YOUTUBE_SHORTS);
  const [channels, setChannels] = useState<YouTubeChannelItem[]>([]);
  const [activeChannel, setActiveChannel] = useState<YouTubeChannelProfile | null>(null);
  const [channelVideos, setChannelVideos] = useState<YouTubeVideoItem[]>([]);
  const [channelShorts, setChannelShorts] = useState<YouTubeVideoItem[]>([]);
  const [channelTab, setChannelTab] = useState<'videos' | 'shorts' | 'about'>('videos');
  const [channelLoading, setChannelLoading] = useState(false);
  const [channelError, setChannelError] = useState('');
  const [activeVideo, setActiveVideo] = useState<YouTubeVideoItem>(INITIAL_YOUTUBE_VIDEOS[0]);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [lastSearchQuery, setLastSearchQuery] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [subscribedChannels, setSubscribedChannels] = useState<Record<string, boolean>>({});
  const [shareCopied, setShareCopied] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [confirmedYtRate, setConfirmedYtRate] = useState<number | null>(null);
  const [isPlayerPlaying, setIsPlayerPlaying] = useState<boolean>(false);
  const [embedRestricted, setEmbedRestricted] = useState<boolean>(false);
  const [muteAbove2x, setMuteAbove2x] = useState<boolean>(false);
  const [personalizedMeta, setPersonalizedMeta] = useState<{
    personalized: boolean;
    topTopic: string | null;
  }>({ personalized: false, topTopic: null });

  // Offline Downloads State (IndexedDB)
  const [offlineVideos, setOfflineVideos] = useState<OfflineWatchVideoMeta[]>([]);
  const [offlineLoaded, setOfflineLoaded] = useState<boolean>(false);
  const [downloadingMap, setDownloadingMap] = useState<Record<string, number>>({});
  const [exportingMap, setExportingMap] = useState<Record<string, boolean>>({});
  const [offlineQuery, setOfflineQuery] = useState<string>('');
  const [useOfflinePlayback, setUseOfflinePlayback] = useState<boolean>(false);
  const [playbackTimeSec, setPlaybackTimeSec] = useState<number>(0);
  const [playbackDurationSec, setPlaybackDurationSec] = useState<number>(0);
  const [videoEnded, setVideoEnded] = useState<boolean>(false);
  const [hideEndCards, setHideEndCards] = useState<boolean>(false);
  const [offlinePlayerUrl, setOfflinePlayerUrl] = useState<string | null>(null);
  const [offlinePlayerMeta, setOfflinePlayerMeta] = useState<OfflineWatchVideoMeta | null>(null);
  const [selectedDownloadQuality, setSelectedDownloadQuality] = useState<WatchDownloadQuality>(() => {
    try {
      return normalizeWatchDownloadQuality(localStorage.getItem('nova_watch_download_quality'), '720p');
    } catch {
      return '720p';
    }
  });
  const [qualityPromptTarget, setQualityPromptTarget] = useState<{
    item: YouTubeVideoItem;
    mode: 'offline' | 'export';
    forceRefresh?: boolean;
  } | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const lastUiTimeSyncMsRef = useRef<number>(0);
  const playerStageRef = useRef<HTMLDivElement | null>(null);
  const speedControlsRef = useRef<HTMLDivElement | null>(null);
  const offlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const offlineUrlRef = useRef<string | null>(null);
  const useOfflinePlaybackRef = useRef<boolean>(false);
  const speedRef = useRef<number>(1.0);
  const muteAbove2xRef = useRef<boolean>(false);
  const ytConnectedRef = useRef<boolean>(false);
  const confirmedYtRateRef = useRef<number | null>(null);
  const lastAppliedYtRateRef = useRef<number | null>(null);
  const lastRateSyncSentAtRef = useRef<number>(0);
  const lastAppliedMuteRef = useRef<boolean | null>(null);
  const turboSeekCountRef = useRef<number>(0);
  const playerTimeRef = useRef<number>(0);
  const lastConfirmedYtTimeRef = useRef<number>(0);
  const playerDurationRef = useRef<number>(0);
  const playerTimeUpdatedAtRef = useRef<number>(0);
  const playerStateRef = useRef<number>(-1);
  const lastSeekAtRef = useRef<number>(0);
  const lastSeekOriginSecRef = useRef<number>(0);
  const lastSeekTargetRef = useRef<number>(0);
  const turboAnchorWallMsRef = useRef<number>(0);
  const turboAnchorVideoSecRef = useRef<number>(0);
  const bufferCooldownUntilMsRef = useRef<number>(0);
  const bufferStartedAtMsRef = useRef<number>(0);
  const lastObservedVideoSecRef = useRef<number>(0);
  const programmaticHtml5RateRef = useRef<boolean>(false);
  const latestSearchReqRef = useRef<number>(0);
  const downloadControllersRef = useRef<Record<string, AbortController>>({});
  const exportControllersRef = useRef<Record<string, AbortController>>({});

  // Landscape rotation & auto-orientation fullscreen player state
  const [isRotatedLandscape, setIsRotatedLandscape] = useState(false);
  const [landscapeTrigger, setLandscapeTrigger] = useState<WatchLandscapeTrigger>('none');
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(true);
  const [manualRotate90, setManualRotate90] = useState<boolean | undefined>(undefined);
  const [tiltLandscapeSide, setTiltLandscapeSide] = useState<PhoneLandscapeTiltSide>(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [showRotateHud, setShowRotateHud] = useState(true);
  const dismissedAutoLandscapeRef = useRef(false);
  const isRotatedLandscapeRef = useRef(false);
  const landscapeTriggerRef = useRef<WatchLandscapeTrigger>('none');
  const tiltLandscapeSideRef = useRef<PhoneLandscapeTiltSide>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? (window.visualViewport?.width || window.innerWidth) : 1280,
    height: typeof window !== 'undefined' ? (window.visualViewport?.height || window.innerHeight) : 720,
  }));
  const viewportSizeRef = useRef(viewportSize);

  useEffect(() => {
    viewportSizeRef.current = viewportSize;
  }, [viewportSize]);

  useEffect(() => {
    isRotatedLandscapeRef.current = isRotatedLandscape;
    landscapeTriggerRef.current = landscapeTrigger;
  }, [isRotatedLandscape, landscapeTrigger]);

  useEffect(() => {
    useOfflinePlaybackRef.current = useOfflinePlayback;
  }, [useOfflinePlayback]);

  const readCurrentOrientationState = () => {
    if (typeof window === 'undefined') {
      return { width: 1280, height: 720, isPhysicalLandscape: false };
    }
    const width = Math.round(window.visualViewport?.width || window.innerWidth || 1280);
    const height = Math.round(window.visualViewport?.height || window.innerHeight || 720);
    const orientType = (window.screen?.orientation as any)?.type || '';
    const isTouchDevice =
      (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0) ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
    const isViewportLandscape = isPhysicalPhoneLandscape({
      viewportWidth: width,
      viewportHeight: height,
      screenOrientationType: orientType,
      isTouchDevice
    });
    const isTiltLandscape = tiltLandscapeSideRef.current !== null;
    return { width, height, isPhysicalLandscape: isViewportLandscape || isTiltLandscape };
  };

  const exitLandscapeMode = (markDismissedIfPhysicalLandscape = true) => {
    const { isPhysicalLandscape } = readCurrentOrientationState();
    if (markDismissedIfPhysicalLandscape && isPhysicalLandscape) {
      dismissedAutoLandscapeRef.current = true;
    }
    setIsRotatedLandscape(false);
    setLandscapeTrigger('none');
    setManualRotate90(undefined);
    try {
      (screen.orientation as any)?.unlock?.();
    } catch {}
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  useBackInterceptor(isRotatedLandscape, () => exitLandscapeMode(true));
  useBackInterceptor(Boolean(qualityPromptTarget), () => setQualityPromptTarget(null));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    let tiltHoldTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingTiltSide: PhoneLandscapeTiltSide = tiltLandscapeSideRef.current;

    const syncOrientationAndViewport = () => {
      const { width, height, isPhysicalLandscape } = readCurrentOrientationState();
      const applyViewport = () => {
        viewportSizeRef.current = { width, height };
        setViewportSize((prev) =>
          Math.abs(prev.width - width) < 4 && Math.abs(prev.height - height) < 4
            ? prev
            : { width, height }
        );
      };

      const prevVp = viewportSizeRef.current;
      const orientationFlipped = (prevVp.width > prevVp.height) !== (width > height);
      if (orientationFlipped) {
        if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
        applyViewport();
      } else {
        if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
        resizeDebounceTimer = setTimeout(applyViewport, 120);
      }

      const decision = resolveWatchAutoLandscapeState({
        isPlayerView: viewMode === 'player',
        autoRotateEnabled,
        isPhysicalLandscape,
        isCurrentlyLandscape: isRotatedLandscapeRef.current,
        trigger: landscapeTriggerRef.current,
        dismissedInCurrentLandscape: dismissedAutoLandscapeRef.current
      });
      dismissedAutoLandscapeRef.current = decision.nextDismissedInCurrentLandscape;
      if (decision.resetManualRotate90) {
        setManualRotate90(undefined);
      }
      if (decision.nextIsLandscape !== isRotatedLandscapeRef.current) {
        setIsRotatedLandscape(decision.nextIsLandscape);
      }
      if (decision.nextTrigger !== landscapeTriggerRef.current) {
        setLandscapeTrigger(decision.nextTrigger);
      }
    };

    const commitDetectedTilt = (nextSide: PhoneLandscapeTiltSide) => {
      if (nextSide === tiltLandscapeSideRef.current) {
        pendingTiltSide = nextSide;
        if (tiltHoldTimer) {
          clearTimeout(tiltHoldTimer);
          tiltHoldTimer = null;
        }
        return;
      }
      if (pendingTiltSide === nextSide && tiltHoldTimer) {
        return;
      }
      pendingTiltSide = nextSide;
      if (tiltHoldTimer) clearTimeout(tiltHoldTimer);
      tiltHoldTimer = setTimeout(() => {
        tiltHoldTimer = null;
        tiltLandscapeSideRef.current = nextSide;
        setTiltLandscapeSide(nextSide);
        syncOrientationAndViewport();
      }, 240);
    };

    const handleDeviceMotion = (ev: DeviceMotionEvent) => {
      if (viewMode !== 'player' || !autoRotateEnabled) return;
      const g = ev.accelerationIncludingGravity;
      if (!g || (g.x == null && g.y == null)) return;
      const nextSide = detectPhoneLandscapeTilt({
        accelX: g.x,
        accelY: g.y,
        accelZ: g.z,
        prevLandscapeSide: tiltLandscapeSideRef.current
      });
      commitDetectedTilt(nextSide);
    };

    const handleDeviceOrientation = (ev: DeviceOrientationEvent) => {
      if (viewMode !== 'player' || !autoRotateEnabled) return;
      if (ev.gamma == null && ev.beta == null) return;
      const nextSide = detectPhoneLandscapeTilt({
        gamma: ev.gamma,
        beta: ev.beta,
        prevLandscapeSide: tiltLandscapeSideRef.current
      });
      commitDetectedTilt(nextSide);
    };

    const syncFs = () => {
      const fsEl = document.fullscreenElement;
      const inFs = Boolean(fsEl && playerStageRef.current && (fsEl === playerStageRef.current || playerStageRef.current.contains(fsEl)));
      setIsNativeFullscreen(inFs);
      if (!inFs) {
        try {
          (screen.orientation as any)?.unlock?.();
        } catch {}
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isRotatedLandscapeRef.current) {
        exitLandscapeMode(true);
      }
    };

    // Sync immediately on mount or whenever viewMode / autoRotateEnabled changes
    syncOrientationAndViewport();

    const orientationObj = window.screen?.orientation;
    const landscapeMql = typeof window.matchMedia === 'function'
      ? window.matchMedia('(orientation: landscape)')
      : null;

    window.addEventListener('resize', syncOrientationAndViewport);
    window.addEventListener('orientationchange', syncOrientationAndViewport);
    window.visualViewport?.addEventListener('resize', syncOrientationAndViewport);
    orientationObj?.addEventListener?.('change', syncOrientationAndViewport);
    landscapeMql?.addEventListener?.('change', syncOrientationAndViewport);
    if (viewMode === 'player' && autoRotateEnabled) {
      window.addEventListener('devicemotion', handleDeviceMotion);
      window.addEventListener('deviceorientation', handleDeviceOrientation);
    }
    document.addEventListener('fullscreenchange', syncFs);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
      if (tiltHoldTimer) clearTimeout(tiltHoldTimer);
      window.removeEventListener('resize', syncOrientationAndViewport);
      window.removeEventListener('orientationchange', syncOrientationAndViewport);
      window.visualViewport?.removeEventListener('resize', syncOrientationAndViewport);
      orientationObj?.removeEventListener?.('change', syncOrientationAndViewport);
      landscapeMql?.removeEventListener?.('change', syncOrientationAndViewport);
      window.removeEventListener('devicemotion', handleDeviceMotion);
      window.removeEventListener('deviceorientation', handleDeviceOrientation);
      document.removeEventListener('fullscreenchange', syncFs);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [viewMode, autoRotateEnabled]);

  useEffect(() => {
    if (!isRotatedLandscape || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setShowRotateHud(true);
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isRotatedLandscape]);

  const handleToggleRotateLandscape = async () => {
    if (isRotatedLandscape) {
      exitLandscapeMode(true);
      return;
    }
    dismissedAutoLandscapeRef.current = false;
    setManualRotate90(undefined);
    setLandscapeTrigger('manual');
    setIsRotatedLandscape(true);
    // Attempt native OS orientation lock if inside a fullscreen-capable environment
    try {
      if (playerStageRef.current && typeof playerStageRef.current.requestFullscreen === 'function') {
        await playerStageRef.current.requestFullscreen().catch(() => {});
      }
      if ((screen.orientation as any)?.lock) {
        await (screen.orientation as any).lock('landscape').catch(() => {});
      }
    } catch {}
  };

  const handleToggleNativeFullscreen = async () => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      await document.exitFullscreen?.().catch(() => {});
      try {
        (screen.orientation as any)?.unlock?.();
      } catch {}
      return;
    }
    const stage = playerStageRef.current;
    if (stage && typeof stage.requestFullscreen === 'function') {
      try {
        await stage.requestFullscreen();
        if ((screen.orientation as any)?.lock) {
          await (screen.orientation as any).lock('landscape').catch(() => {});
        }
        return;
      } catch {}
    }
    // Seamless CSS theater fallback if browser blocks requestFullscreen
    setLandscapeTrigger((prev) => (isRotatedLandscape ? 'none' : prev === 'auto' ? 'auto' : 'manual'));
    setIsRotatedLandscape((prev) => !prev);
  };

  const landscapeLayout = computeWatchLandscapeLayout({
    isLandscapeOpen: isRotatedLandscape,
    viewportWidth: viewportSize.width,
    viewportHeight: viewportSize.height,
    manualRotate90,
    preferredRotateDeg: tiltLandscapeSide === 'right' ? -90 : 90
  });

  const sendYouTubeCommand = (func: string, args: any[] = []) => {
    try {
      const ytPlayer = ytPlayerRef.current;
      if (ytPlayer && typeof ytPlayer[func] === 'function') {
        ytPlayer[func](...args);
        return;
      }
    } catch {}
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.postMessage(JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }), '*');
      }
    } catch {}
  };

  const initYouTubeListening = () => {
    if (ytPlayerRef.current) return;
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onReady'], id: 1, channel: 'widget' }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: 1, channel: 'widget' }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onPlaybackRateChange'], id: 1, channel: 'widget' }), '*');
      }
    } catch {}
  };

  const syncMuteForSpeed = (rawRate: number, shouldMute = muteAbove2xRef.current, force = false) => {
    const activeMute = rawRate > 2.0 && shouldMute;
    if (!force && lastAppliedMuteRef.current === activeMute) {
      return;
    }
    lastAppliedMuteRef.current = activeMute;
    if (useOfflinePlaybackRef.current && offlineVideoRef.current) {
      offlineVideoRef.current.muted = activeMute;
      return;
    }
    sendYouTubeCommand(activeMute ? 'mute' : 'unMute');
  };

  const syncNativeRateToPlayer = (rawRate: number, ensurePlay = true, force = false) => {
    const plan = computeWatchHybridSpeedPlan(rawRate);
    if (plan.shouldPause) {
      lastAppliedYtRateRef.current = 0;
      sendYouTubeCommand('pauseVideo');
      return;
    }

    const isConfirmedMatch =
      ytConnectedRef.current &&
      typeof confirmedYtRateRef.current === 'number' &&
      Math.abs(confirmedYtRateRef.current - plan.ytApiRate) <= 0.05;
    const rateChanged = force || !isConfirmedMatch || lastAppliedYtRateRef.current !== plan.ytApiRate;
    if (rateChanged) {
      lastAppliedYtRateRef.current = plan.ytApiRate;
      lastRateSyncSentAtRef.current = Date.now();
      if (!ytConnectedRef.current) {
        initYouTubeListening();
      }
      sendYouTubeCommand('setPlaybackRate', [plan.ytApiRate]);
    }

    if (ensurePlay && playerStateRef.current !== 1) {
      sendYouTubeCommand('playVideo');
    }
    syncMuteForSpeed(rawRate, muteAbove2xRef.current, force);
  };

  const enforceHtml5RateNow = (vid: HTMLVideoElement | null, desired = speedRef.current) => {
    if (!vid) return;
    try {
      (vid as any).preservesPitch = true;
      (vid as any).mozPreservesPitch = true;
      (vid as any).webkitPreservesPitch = true;
    } catch {}
    if (desired <= 0.01) {
      if (!vid.paused) vid.pause();
      return;
    }
    const check = shouldEnforceHtml5PlaybackRate({
      desiredSpeed: desired,
      currentElementRate: vid.playbackRate
    });
    if (check.shouldApply) {
      programmaticHtml5RateRef.current = true;
      try {
        vid.playbackRate = check.targetRate;
      } catch {}
      setTimeout(() => {
        programmaticHtml5RateRef.current = false;
      }, 60);
    }
  };

  const applyWatchSpeed = (rawRate: number) => {
    const { requestedRate } = clampWatchPlaybackSpeed(rawRate);
    speedRef.current = requestedRate;
    lastSeekAtRef.current = 0;
    lastSeekOriginSecRef.current = 0;
    lastSeekTargetRef.current = 0;
    turboAnchorWallMsRef.current = 0;
    turboAnchorVideoSecRef.current = 0;
    bufferCooldownUntilMsRef.current = 0;
    bufferStartedAtMsRef.current = 0;
    setPlaybackSpeed(requestedRate);

    const activeHtml5Video = useOfflinePlaybackRef.current ? offlineVideoRef.current : null;

    if (activeHtml5Video) {
      try {
        if (requestedRate <= 0.01) {
          activeHtml5Video.pause();
        } else {
          enforceHtml5RateNow(activeHtml5Video, requestedRate);
          activeHtml5Video.muted = requestedRate > 2.0 && muteAbove2xRef.current;
          activeHtml5Video.play().catch(() => {});
        }
      } catch {}
      return;
    }

    // If user already downloaded this video offline and asks for >2.0x (e.g. 4x), switch automatically to native <video> for lag-free 4x audio & video
    if (requestedRate > 2.0 && offlineVideoIdSet.has(activeVideo.videoId)) {
      const liveSec = playerTimeRef.current || lastConfirmedYtTimeRef.current || playbackTimeSec;
      if (liveSec > 0.4) {
        pendingSeekTimeRef.current = liveSec;
      }
      loadOfflineBlobForVideo(activeVideo.videoId).then((ok) => {
        if (ok) {
          setUseOfflinePlayback(true);
          onShowToast?.(`Switched to smooth native ${requestedRate}x offline player`, 'success');
        }
      });
      return;
    }

    syncNativeRateToPlayer(requestedRate, true, true);
  };

  const getLocalWatchHistory = (): WatchHistoryEntry[] => {
    if (!currentUser?.uid) return [];
    try {
      const raw = localStorage.getItem(`nova_watch_history_${currentUser.uid}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const pushLocalWatchHistory = (item: YouTubeVideoItem) => {
    if (!currentUser?.uid || !item?.videoId) return;
    try {
      const existing = getLocalWatchHistory();
      const hitIdx = existing.findIndex((h) => h.videoId === item.videoId);
      const nextEntry: WatchHistoryEntry = {
        videoId: item.videoId,
        title: item.title,
        channel: item.channel,
        category: activeCategory && activeCategory !== 'all' ? activeCategory : undefined,
        isShort: Boolean(item.isShort),
        watchedAt: Date.now(),
        watchCount: hitIdx >= 0 ? (existing[hitIdx].watchCount || 1) + 1 : 1
      };
      const next = [nextEntry, ...existing.filter((h) => h.videoId !== item.videoId)].slice(0, 60);
      localStorage.setItem(`nova_watch_history_${currentUser.uid}`, JSON.stringify(next));
    } catch {}
  };

  const revokeActiveOfflineUrl = () => {
    if (offlineUrlRef.current) {
      try {
        URL.revokeObjectURL(offlineUrlRef.current);
      } catch {}
      offlineUrlRef.current = null;
    }
    setOfflinePlayerUrl(null);
    setOfflinePlayerMeta(null);
  };

  const loadOfflineBlobForVideo = async (videoId: string): Promise<boolean> => {
    let rec = await getOfflineWatchVideoRecord(videoId);
    if (!rec || !rec.videoBlob) return false;
    if (!isVerifiedOfflineWatchRecord(rec)) {
      await deleteOfflineWatchVideo(videoId).catch(() => {});
      setOfflineVideos((prev) => prev.filter((v) => v.videoId !== videoId));
      if (!effectiveOnline) {
        onShowToast?.('Removed an outdated offline copy whose audio did not match the video. Please re-download when online.', 'info');
        return false;
      }
      const upgraded = await handleDownloadVideo(
        toYouTubeVideoItem(rec),
        true,
        rec.quality || selectedDownloadQuality
      );
      if (!upgraded) return false;
      const freshRec = await getOfflineWatchVideoRecord(videoId);
      if (!freshRec?.videoBlob || !isVerifiedOfflineWatchRecord(freshRec)) return false;
      rec = freshRec;
    }
    revokeActiveOfflineUrl();
    const url = URL.createObjectURL(rec.videoBlob);
    offlineUrlRef.current = url;
    setOfflinePlayerUrl(url);
    const { videoBlob: _b, ...meta } = rec;
    setOfflinePlayerMeta(meta);
    return true;
  };

  const openVideoInPlayer = async (item: YouTubeVideoItem, forceOffline = false) => {
    setActiveVideo(item);
    setViewMode('player');
    setEmbedRestricted(false);
    setPlaybackTimeSec(0);
    setPlaybackDurationSec(0);
    setVideoEnded(false);
    setHideEndCards(false);
    pendingSeekTimeRef.current = null;
    playerTimeRef.current = 0;
    lastConfirmedYtTimeRef.current = 0;
    playerDurationRef.current = 0;
    turboSeekCountRef.current = 0;
    ytConnectedRef.current = false;
    confirmedYtRateRef.current = null;
    setConfirmedYtRate(null);
    lastAppliedYtRateRef.current = null;
    lastRateSyncSentAtRef.current = 0;
    lastAppliedMuteRef.current = null;
    speedControlsRef.current?.setAttribute('data-turbo-seeks', '0');
    lastSeekAtRef.current = 0;
    lastSeekOriginSecRef.current = 0;
    lastSeekTargetRef.current = 0;
    turboAnchorWallMsRef.current = 0;
    turboAnchorVideoSecRef.current = 0;
    bufferCooldownUntilMsRef.current = 0;
    bufferStartedAtMsRef.current = 0;
    lastObservedVideoSecRef.current = 0;

    const isDownloaded = offlineVideos.some((v) => v.videoId === item.videoId);
    if (forceOffline || (!effectiveOnline && isDownloaded)) {
      const loaded = await loadOfflineBlobForVideo(item.videoId);
      setUseOfflinePlayback(loaded);
    } else {
      setUseOfflinePlayback(false);
      revokeActiveOfflineUrl();
    }

    pushLocalWatchHistory(item);
    if (currentUser?.uid && effectiveOnline) {
      api.recordWatchHistory(currentUser.uid, {
        videoId: item.videoId,
        title: item.title,
        channel: item.channel,
        category: activeCategory && activeCategory !== 'all' ? activeCategory : undefined,
        isShort: Boolean(item.isShort)
      });
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleCancelDownload = (videoId: string, title?: string) => {
    if (!videoId) return;
    const dlCtrl = downloadControllersRef.current[videoId];
    if (dlCtrl) {
      try {
        dlCtrl.abort();
      } catch {}
      delete downloadControllersRef.current[videoId];
    }
    const expCtrl = exportControllersRef.current[videoId];
    if (expCtrl) {
      try {
        expCtrl.abort();
      } catch {}
      delete exportControllersRef.current[videoId];
    }
    setDownloadingMap((prev) => {
      if (prev[videoId] === undefined) return prev;
      const next = { ...prev };
      delete next[videoId];
      return next;
    });
    setExportingMap((prev) => {
      if (!prev[videoId]) return prev;
      const next = { ...prev };
      delete next[videoId];
      return next;
    });
    onShowToast?.(
      title ? `Download stopped for "${title}".` : 'Download stopped.',
      'info'
    );
  };

  const openDownloadQualityPrompt = (
    item: YouTubeVideoItem,
    mode: 'offline' | 'export',
    forceRefresh = false
  ) => {
    if (!item?.videoId) return;
    if (downloadingMap[item.videoId] !== undefined || downloadControllersRef.current[item.videoId]) {
      handleCancelDownload(item.videoId, item.title);
      return;
    }
    if (mode === 'export' && (exportingMap[item.videoId] || exportControllersRef.current[item.videoId])) {
      handleCancelDownload(item.videoId, item.title);
      return;
    }
    if (mode === 'offline' && !forceRefresh) {
      const alreadySaved = offlineVideos.find((v) => v.videoId === item.videoId);
      if (alreadySaved && isVerifiedOfflineWatchRecord(alreadySaved)) {
        openVideoInPlayer(item, true);
        return;
      }
    }
    if (!effectiveOnline) {
      if (mode === 'export' && offlineVideos.some((v) => v.videoId === item.videoId)) {
        handleExportVideoFile(item);
        return;
      }
      onShowToast?.('You are offline. Connect to download new videos.', 'error');
      return;
    }
    setQualityPromptTarget({ item, mode, forceRefresh });
  };

  const confirmDownloadQualityPrompt = (chosenQuality: WatchDownloadQuality) => {
    if (!qualityPromptTarget) return;
    const safeQuality = normalizeWatchDownloadQuality(chosenQuality, '720p');
    setSelectedDownloadQuality(safeQuality);
    try {
      localStorage.setItem('nova_watch_download_quality', safeQuality);
    } catch {}
    const target = qualityPromptTarget;
    setQualityPromptTarget(null);
    if (target.mode === 'export') {
      handleExportVideoFile(target.item, safeQuality);
    } else {
      handleDownloadVideo(target.item, Boolean(target.forceRefresh), safeQuality);
    }
  };

  const handleDownloadVideo = async (
    item: YouTubeVideoItem,
    forceRefresh = false,
    chosenQuality: WatchDownloadQuality = selectedDownloadQuality
  ): Promise<OfflineWatchVideoMeta | null> => {
    if (!item?.videoId) return null;
    if (downloadingMap[item.videoId] !== undefined || downloadControllersRef.current[item.videoId]) {
      return null;
    }

    const safeQuality = normalizeWatchDownloadQuality(chosenQuality, '720p');
    const alreadySaved = offlineVideos.find((v) => v.videoId === item.videoId);
    if (
      alreadySaved &&
      !forceRefresh &&
      isVerifiedOfflineWatchRecord(alreadySaved) &&
      (!alreadySaved.quality || alreadySaved.quality === safeQuality)
    ) {
      onShowToast?.(`"${item.title}" is already saved for offline access.`, 'info');
      return alreadySaved;
    }

    if (!effectiveOnline) {
      onShowToast?.('You are offline. Connect to download new videos.', 'error');
      return null;
    }

    const controller = new AbortController();
    downloadControllersRef.current[item.videoId] = controller;
    setDownloadingMap((prev) => ({ ...prev, [item.videoId]: 5 }));
    try {
      const thumbCandidate = item.thumb || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
      const [dlResult, thumbDataUrl] = await Promise.all([
        api.downloadWatchVideo(
          item,
          (pct) => {
            if (!controller.signal.aborted) {
              setDownloadingMap((prev) => ({ ...prev, [item.videoId]: pct }));
            }
          },
          controller.signal,
          safeQuality
        ),
        fetchImageAsDataUrl(thumbCandidate)
      ]);

      if (controller.signal.aborted) {
        return null;
      }

      if (dlResult.source !== 'youtube-direct' || dlResult.blob.size <= 16384) {
        throw new Error('Only authentic original video streams can be saved for offline playback.');
      }

      const finalQuality = dlResult.quality || safeQuality;
      try {
        const savedMeta = await saveOfflineWatchVideo({
          videoId: item.videoId,
          title: item.title,
          channel: item.channel,
          viewCountText: item.viewCountText,
          publishedTimeText: item.publishedTimeText,
          lengthText: item.lengthText,
          isShort: Boolean(item.isShort),
          thumb: thumbCandidate,
          thumbDataUrl: thumbDataUrl || undefined,
          mimeType: dlResult.blob.type || 'video/mp4',
          sizeBytes: dlResult.blob.size,
          downloadSource: dlResult.source,
          quality: finalQuality,
          packVersion: dlResult.packVersion,
          durationSeconds: dlResult.durationSeconds,
          downloadedAt: Date.now(),
          videoBlob: dlResult.blob
        });

        setOfflineVideos((prev) => mergeOfflineWatchRecord(prev, savedMeta));
        onShowToast?.(
          `Saved "${item.title}" (${finalQuality} · ${formatOfflineFileSize(savedMeta.sizeBytes)}) for offline viewing!`,
          'success'
        );
        return savedMeta;
      } catch (storageErr: any) {
        if (controller.signal.aborted) {
          return null;
        }
        // If browser IndexedDB quota is tight on mobile, trigger direct .mp4 device download from the fetched verified blob
        const blobUrl = URL.createObjectURL(dlResult.blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = sanitizeOfflineVideoFilename(item.title, item.videoId);
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
        onShowToast?.(
          `Downloaded "${item.title}" (${finalQuality}) to your device Downloads folder!`,
          'success'
        );
        return {
          videoId: item.videoId,
          title: item.title,
          channel: item.channel,
          viewCountText: item.viewCountText,
          publishedTimeText: item.publishedTimeText,
          lengthText: item.lengthText,
          isShort: Boolean(item.isShort),
          thumb: thumbCandidate,
          thumbDataUrl: thumbDataUrl || undefined,
          mimeType: dlResult.blob.type || 'video/mp4',
          sizeBytes: dlResult.blob.size,
          downloadSource: dlResult.source,
          quality: finalQuality,
          packVersion: dlResult.packVersion,
          durationSeconds: dlResult.durationSeconds,
          downloadedAt: Date.now()
        };
      }
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        return null;
      }
      onShowToast?.(err?.message || 'Could not download video right now.', 'error');
      return null;
    } finally {
      if (downloadControllersRef.current[item.videoId] === controller) {
        delete downloadControllersRef.current[item.videoId];
      }
      setDownloadingMap((prev) => {
        if (prev[item.videoId] === undefined) return prev;
        const next = { ...prev };
        delete next[item.videoId];
        return next;
      });
    }
  };

  const handleExportVideoFile = async (
    item: YouTubeVideoItem | OfflineWatchVideoMeta,
    chosenQuality?: WatchDownloadQuality
  ) => {
    if (!item?.videoId) return;
    if (exportControllersRef.current[item.videoId] || exportingMap[item.videoId]) {
      handleCancelDownload(item.videoId, item.title);
      return;
    }

    const explicitQuality = chosenQuality
      ? normalizeWatchDownloadQuality(chosenQuality, selectedDownloadQuality)
      : undefined;
    const exportQuality = explicitQuality || selectedDownloadQuality;
    const targetName = sanitizeOfflineVideoFilename(item.title, item.videoId);
    const serverDownloadUrl = api.getWatchDownloadUrl(item, exportQuality);
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const preferDirectServer =
      effectiveOnline &&
      shouldUseDirectServerDownload({ url: serverDownloadUrl, userAgent: ua, isVideo: true });

    const controller = new AbortController();
    exportControllersRef.current[item.videoId] = controller;
    setExportingMap((prev) => ({ ...prev, [item.videoId]: true }));

    try {
      const existingRec = await getOfflineWatchVideoRecord(item.videoId);
      if (controller.signal.aborted) return;

      const qualityMatchesExisting =
        !explicitQuality || !existingRec?.quality || existingRec.quality === explicitQuality || !effectiveOnline;
      const hasValidBlob = Boolean(
        existingRec?.videoBlob && isVerifiedOfflineWatchRecord(existingRec) && qualityMatchesExisting
      );

      // On Android WebView / iOS / mobile browsers, fetch via chunked pipeline and save verified .mp4 attachment
      if (preferDirectServer && !hasValidBlob) {
        onShowToast?.(`Preparing ${targetName} (${exportQuality}) download...`, 'info');
        const dlResult = await api.downloadWatchVideo(
          toYouTubeVideoItem(item as OfflineWatchVideoMeta),
          (pct) => {
            if (!controller.signal.aborted) {
              setDownloadingMap((prev) => ({ ...prev, [item.videoId]: pct }));
            }
          },
          controller.signal,
          exportQuality
        );
        if (controller.signal.aborted) return;
        if (dlResult.source !== 'youtube-direct' || dlResult.blob.size <= 16384) {
          throw new Error('Only authentic original video streams can be exported.');
        }

        const blobUrl = URL.createObjectURL(dlResult.blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = targetName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
        onShowToast?.(`Downloaded ${targetName} (${dlResult.quality || exportQuality})`, 'success');
        return;
      }

      if (preferDirectServer && hasValidBlob && existingRec?.videoBlob) {
        const blobUrl = URL.createObjectURL(existingRec.videoBlob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = targetName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
        onShowToast?.(
          `Downloaded ${targetName}${existingRec.quality ? ` (${existingRec.quality})` : ''}`,
          'success'
        );
        return;
      }

      let rec = existingRec;
      if (!rec || !hasValidBlob) {
        const saved = await handleDownloadVideo(
          toYouTubeVideoItem(item as OfflineWatchVideoMeta),
          true,
          exportQuality
        );
        if (controller.signal.aborted || !saved) return;
        rec = await getOfflineWatchVideoRecord(item.videoId);
      }
      if (controller.signal.aborted) return;

      if (!rec?.videoBlob || !isVerifiedOfflineWatchRecord(rec)) {
        onShowToast?.('Verified video file is unavailable for export.', 'error');
        return;
      }
      const blobUrl = URL.createObjectURL(rec.videoBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = sanitizeOfflineVideoFilename(rec.title, rec.videoId);
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      onShowToast?.(
        `Exported ${sanitizeOfflineVideoFilename(rec.title, rec.videoId)}${rec.quality ? ` (${rec.quality})` : ''}`,
        'success'
      );
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        return;
      }
      if (err?.status >= 400 && err?.status < 500) {
        onShowToast?.(err.message || 'Direct download is blocked for this video right now.', 'error');
        return;
      }
      onShowToast?.(err?.message || 'Failed to export MP4 file.', 'error');
    } finally {
      if (exportControllersRef.current[item.videoId] === controller) {
        delete exportControllersRef.current[item.videoId];
      }
      setExportingMap((prev) => {
        if (!prev[item.videoId]) return prev;
        const next = { ...prev };
        delete next[item.videoId];
        return next;
      });
      if (!downloadControllersRef.current[item.videoId]) {
        setDownloadingMap((prev) => {
          if (prev[item.videoId] === undefined) return prev;
          const next = { ...prev };
          delete next[item.videoId];
          return next;
        });
      }
    }
  };

  const handleDeleteOfflineVideo = async (videoId: string) => {
    try {
      await deleteOfflineWatchVideo(videoId);
      setOfflineVideos((prev) => prev.filter((v) => v.videoId !== videoId));
      if (useOfflinePlayback && activeVideo.videoId === videoId) {
        setUseOfflinePlayback(false);
        revokeActiveOfflineUrl();
        if (!effectiveOnline) {
          setViewMode('downloads');
        }
      }
      onShowToast?.('Removed video from offline storage.', 'info');
    } catch {
      onShowToast?.('Could not remove offline video.', 'error');
    }
  };

  const handleClearAllOffline = async () => {
    try {
      await clearAllOfflineWatchVideos();
      setOfflineVideos([]);
      if (useOfflinePlayback) {
        setUseOfflinePlayback(false);
        revokeActiveOfflineUrl();
      }
      onShowToast?.('Cleared all downloaded offline videos.', 'info');
    } catch {
      onShowToast?.('Failed to clear offline library.', 'error');
    }
  };

  // Load saved offline videos from IndexedDB (purging any unverified audio-substituted packs) and listen for connectivity changes
  useEffect(() => {
    let mounted = true;
    purgeUnverifiedOfflineWatchVideos().then(({ verified }) => {
      if (!mounted) return;
      setOfflineVideos(verified);
      setOfflineLoaded(true);
    });

    const onOnline = () => setLocalOnline(true);
    const onOffline = () => setLocalOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      mounted = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      for (const ctrl of Object.values(downloadControllersRef.current) as AbortController[]) {
        try {
          ctrl.abort();
        } catch {}
      }
      downloadControllersRef.current = {};
      for (const ctrl of Object.values(exportControllersRef.current) as AbortController[]) {
        try {
          ctrl.abort();
        } catch {}
      }
      exportControllersRef.current = {};
      if (offlineUrlRef.current) {
        try {
          URL.revokeObjectURL(offlineUrlRef.current);
        } catch {}
      }
    };
  }, []);

  // Automatically surface Offline Downloads when connection drops
  useEffect(() => {
    if (!effectiveOnline) {
      setLoading(false);
      if (viewMode === 'home' || viewMode === 'search') {
        setViewMode('downloads');
      } else if (viewMode === 'player' && !useOfflinePlayback) {
        const hasOfflineCopy = offlineVideos.some((v) => v.videoId === activeVideo.videoId);
        if (hasOfflineCopy) {
          loadOfflineBlobForVideo(activeVideo.videoId).then((ok) => {
            if (ok) setUseOfflinePlayback(true);
          });
        }
      }
    }
  }, [effectiveOnline, offlineVideos.length]);

  // Listen to YouTube postMessage delivery & state telemetry
  useEffect(() => {
    const handleYtStateTransition = (nextState: number, prevState: number, now: number) => {
      const activeCadence = computeSmoothTurboCadence(speedRef.current);
      if (nextState === 3) {
        if (bufferStartedAtMsRef.current === 0) {
          bufferStartedAtMsRef.current = now;
        } else if (now - bufferStartedAtMsRef.current >= 4500) {
          // Only clear anchor on a long network stall; brief DASH seek buffering preserves progress
          turboAnchorWallMsRef.current = 0;
          bufferCooldownUntilMsRef.current = now + activeCadence.bufferCooldownMs;
        }
        return;
      }
      if (nextState !== 1) {
        bufferStartedAtMsRef.current = 0;
        turboAnchorWallMsRef.current = 0;
        return;
      }

      if (bufferStartedAtMsRef.current > 0) {
        const bufferedMs = Math.max(0, now - bufferStartedAtMsRef.current);
        bufferStartedAtMsRef.current = 0;
        if (turboAnchorWallMsRef.current > 0 && bufferedMs < 4500) {
          // Compensate normal buffer pause so drift stays smooth without wiping progress
          turboAnchorWallMsRef.current += Math.round(bufferedMs * 0.65);
        }
        if (bufferedMs >= 3000) {
          bufferCooldownUntilMsRef.current = now + activeCadence.bufferCooldownMs;
        }
      }

      if (prevState !== 1) {
        const plan = computeWatchHybridSpeedPlan(speedRef.current);
        const rateMismatch =
          !plan.shouldPause &&
          (confirmedYtRateRef.current === null || Math.abs(confirmedYtRateRef.current - plan.ytApiRate) > 0.05);
        if (rateMismatch) {
          lastAppliedYtRateRef.current = null;
          syncNativeRateToPlayer(speedRef.current, false, true);
        }
      }
    };

    const handleMessage = (ev: MessageEvent) => {
      if (!ev?.data) return;
      let msg: any = ev.data;
      if (typeof msg === 'string') {
        try {
          msg = JSON.parse(msg);
        } catch {
          return;
        }
      }
      if (!msg || typeof msg !== 'object') return;

      if (
        msg.event === 'infoDelivery' ||
        msg.event === 'initialDelivery' ||
        msg.event === 'apiInfoDelivery' ||
        msg.event === 'onReady' ||
        msg.event === 'onStateChange' ||
        msg.event === 'onPlaybackRateChange'
      ) {
        ytConnectedRef.current = true;
      }

      if ((msg.event === 'infoDelivery' || msg.event === 'initialDelivery' || msg.event === 'apiInfoDelivery') && msg.info) {
        const now = Date.now();
        const activePlan = computeWatchHybridSpeedPlan(speedRef.current);
        const activeCadence = computeSmoothTurboCadence(activePlan.requestedRate);
        if (typeof msg.info.currentTime === 'number' && Number.isFinite(msg.info.currentTime)) {
          const inBriefSeekGuard =
            lastSeekAtRef.current > 0 &&
            now - lastSeekAtRef.current < activeCadence.seekGuardMs &&
            msg.info.currentTime < lastSeekTargetRef.current - 0.5;
          if (!inBriefSeekGuard) {
            const prevObserved = lastObservedVideoSecRef.current;
            const justSought = lastSeekAtRef.current > 0 && now - lastSeekAtRef.current < 1800;
            if (!justSought && prevObserved > 0 && Math.abs(msg.info.currentTime - prevObserved) > 4.5) {
              turboAnchorWallMsRef.current = now;
              turboAnchorVideoSecRef.current = msg.info.currentTime;
            }
            lastObservedVideoSecRef.current = msg.info.currentTime;
            lastConfirmedYtTimeRef.current = msg.info.currentTime;
            playerTimeRef.current = msg.info.currentTime;
            playerTimeUpdatedAtRef.current = now;
            if (now - lastUiTimeSyncMsRef.current >= 900) {
              lastUiTimeSyncMsRef.current = now;
              setPlaybackTimeSec(msg.info.currentTime);
            }
          }
        }
        if (typeof msg.info.duration === 'number' && Number.isFinite(msg.info.duration) && msg.info.duration > 0) {
          playerDurationRef.current = msg.info.duration;
          setPlaybackDurationSec((prev) => (Math.abs(prev - msg.info.duration) > 0.5 ? msg.info.duration : prev));
        }
        if (typeof msg.info.playbackRate === 'number' && Number.isFinite(msg.info.playbackRate)) {
          confirmedYtRateRef.current = msg.info.playbackRate;
          setConfirmedYtRate((prev) => (prev === msg.info.playbackRate ? prev : msg.info.playbackRate));
          const rateCheck = shouldReapplyWatchNativeRate({
            desiredSpeed: speedRef.current,
            reportedNativeRate: msg.info.playbackRate,
            isPlaying: playerStateRef.current === 1
          });
          if (rateCheck.shouldApply && now - lastRateSyncSentAtRef.current >= 300) {
            lastAppliedYtRateRef.current = null;
            syncNativeRateToPlayer(speedRef.current, false, true);
          }
        }
        if (typeof msg.info.playerState === 'number') {
          const prevState = playerStateRef.current;
          playerStateRef.current = msg.info.playerState;
          const nextPlaying = msg.info.playerState === 1;
          setIsPlayerPlaying((prev) => (prev === nextPlaying ? prev : nextPlaying));
          if (msg.info.playerState === 0) {
            setVideoEnded(true);
            setPlaybackTimeSec(playerDurationRef.current || playerTimeRef.current);
          } else if (msg.info.playerState === 1) {
            setVideoEnded(false);
          }
          handleYtStateTransition(msg.info.playerState, prevState, now);
        }
      } else if (msg.event === 'onPlaybackRateChange' && typeof msg.info === 'number') {
        const now = Date.now();
        confirmedYtRateRef.current = msg.info;
        setConfirmedYtRate((prev) => (prev === msg.info ? prev : msg.info));
        const rateCheck = shouldReapplyWatchNativeRate({
          desiredSpeed: speedRef.current,
          reportedNativeRate: msg.info,
          isPlaying: playerStateRef.current === 1
        });
        if (rateCheck.shouldApply && now - lastRateSyncSentAtRef.current >= 300) {
          lastAppliedYtRateRef.current = null;
          syncNativeRateToPlayer(speedRef.current, false, true);
        }
      } else if (msg.event === 'onReady') {
        initYouTubeListening();
        if (pendingSeekTimeRef.current !== null && pendingSeekTimeRef.current > 0.4) {
          const target = pendingSeekTimeRef.current;
          pendingSeekTimeRef.current = null;
          sendYouTubeCommand('seekTo', [target, true]);
        }
        syncNativeRateToPlayer(speedRef.current, speedRef.current > 0, true);
      } else if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
        const now = Date.now();
        const prevState = playerStateRef.current;
        playerStateRef.current = msg.info;
        const nextPlaying = msg.info === 1;
        setIsPlayerPlaying((prev) => (prev === nextPlaying ? prev : nextPlaying));
        if (msg.info === 0) {
          setVideoEnded(true);
          setPlaybackTimeSec(playerDurationRef.current || playerTimeRef.current);
        } else if (msg.info === 1) {
          setVideoEnded(false);
        }
        handleYtStateTransition(msg.info, prevState, now);
      } else if (msg.event === 'onError') {
        const code = Number(msg.info);
        if (code === 100 || code === 101 || code === 150 || code === 152 || code === 153) {
          setEmbedRestricted(true);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // Re-enforce chosen playback speed whenever user leaves NOVA (or switches apps) and returns
  useEffect(() => {
    if (viewMode !== 'player' || typeof window === 'undefined') return;
    const resumeTimers: number[] = [];
    const clearResumeTimers = () => {
      while (resumeTimers.length > 0) {
        const t = resumeTimers.pop();
        if (t !== undefined) window.clearTimeout(t);
      }
    };

    const reenforceSpeedAfterResume = () => {
      const desired = speedRef.current;
      // Clear cached native rate & turbo wall anchor so return from background always resyncs cleanly
      lastAppliedYtRateRef.current = null;
      confirmedYtRateRef.current = null;
      lastRateSyncSentAtRef.current = 0;
      turboAnchorWallMsRef.current = 0;
      bufferStartedAtMsRef.current = 0;

      if (useOfflinePlaybackRef.current) {
        enforceHtml5RateNow(offlineVideoRef.current, desired);
        clearResumeTimers();
        resumeTimers.push(window.setTimeout(() => enforceHtml5RateNow(offlineVideoRef.current, speedRef.current), 250));
        resumeTimers.push(window.setTimeout(() => enforceHtml5RateNow(offlineVideoRef.current, speedRef.current), 800));
        return;
      }

      const applyYtNow = () => {
        if (useOfflinePlaybackRef.current) return;
        initYouTubeListening();
        syncNativeRateToPlayer(speedRef.current, false, true);
      };
      applyYtNow();
      clearResumeTimers();
      resumeTimers.push(window.setTimeout(applyYtNow, 250));
      resumeTimers.push(window.setTimeout(applyYtNow, 800));
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastAppliedYtRateRef.current = null;
        confirmedYtRateRef.current = null;
        turboAnchorWallMsRef.current = 0;
        clearResumeTimers();
      } else if (document.visibilityState === 'visible') {
        reenforceSpeedAfterResume();
      }
    };

    const onFocusOrPageShow = () => {
      if (document.visibilityState === 'visible') {
        reenforceSpeedAfterResume();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocusOrPageShow);
    window.addEventListener('pageshow', onFocusOrPageShow);
    return () => {
      clearResumeTimers();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocusOrPageShow);
      window.removeEventListener('pageshow', onFocusOrPageShow);
    };
  }, [viewMode, activeVideo.videoId]);

  // Reset tracking whenever player opens or switches videos
  useEffect(() => {
    ytPlayerRef.current = null;
    playerTimeRef.current = 0;
    lastConfirmedYtTimeRef.current = 0;
    playerDurationRef.current = 0;
    playerTimeUpdatedAtRef.current = Date.now();
    playerStateRef.current = -1;
    lastSeekAtRef.current = 0;
    lastSeekOriginSecRef.current = 0;
    lastSeekTargetRef.current = 0;
    turboAnchorWallMsRef.current = 0;
    turboAnchorVideoSecRef.current = 0;
    bufferCooldownUntilMsRef.current = 0;
    bufferStartedAtMsRef.current = 0;
    lastObservedVideoSecRef.current = 0;
    ytConnectedRef.current = false;
    confirmedYtRateRef.current = null;
    setConfirmedYtRate(null);
    lastAppliedYtRateRef.current = null;
    lastRateSyncSentAtRef.current = 0;
    lastAppliedMuteRef.current = null;
    turboSeekCountRef.current = 0;
    speedControlsRef.current?.setAttribute('data-turbo-seeks', '0');
    setIsPlayerPlaying(false);
    setEmbedRestricted(false);
  }, [viewMode, activeVideo.videoId, useOfflinePlayback]);

  // Attach official YouTube IFrame API controller (YT.Player) to the online iframe for rock-solid getCurrentTime/setPlaybackRate/seekTo
  useEffect(() => {
    if (viewMode !== 'player' || useOfflinePlayback || !effectiveOnline || !activeVideo.videoId) {
      ytPlayerRef.current = null;
      return;
    }
    let disposed = false;
    let boundPlayer: any = null;

    loadYouTubeIframeApi().then((YT) => {
      if (disposed || !YT?.Player || !iframeRef.current) return;
      try {
        boundPlayer = new YT.Player(iframeRef.current, {
          events: {
            onReady: (ev: any) => {
              if (disposed) return;
              const p = ev?.target || boundPlayer;
              ytPlayerRef.current = p;
              ytConnectedRef.current = true;
              try {
                const dur = p?.getDuration?.();
                if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
                  playerDurationRef.current = dur;
                  setPlaybackDurationSec(dur);
                }
                const st = p?.getPlayerState?.();
                if (typeof st === 'number' && st >= -1) {
                  playerStateRef.current = st;
                  setIsPlayerPlaying(st === 1);
                }
              } catch {}
              if (pendingSeekTimeRef.current !== null && pendingSeekTimeRef.current > 0.4) {
                const target = pendingSeekTimeRef.current;
                pendingSeekTimeRef.current = null;
                try {
                  p?.seekTo?.(target, true);
                } catch {}
              }
              syncNativeRateToPlayer(speedRef.current, speedRef.current > 0, true);
            },
            onStateChange: (ev: any) => {
              if (disposed || typeof ev?.data !== 'number') return;
              const now = Date.now();
              ytConnectedRef.current = true;
              const nextState = ev.data;
              const prevState = playerStateRef.current;
              playerStateRef.current = nextState;
              setIsPlayerPlaying(nextState === 1);
              if (nextState === 0) {
                setVideoEnded(true);
                bufferStartedAtMsRef.current = 0;
                turboAnchorWallMsRef.current = 0;
              } else if (nextState === 3) {
                if (bufferStartedAtMsRef.current === 0) {
                  bufferStartedAtMsRef.current = now;
                } else if (now - bufferStartedAtMsRef.current >= 4500) {
                  turboAnchorWallMsRef.current = 0;
                  bufferCooldownUntilMsRef.current = now + computeSmoothTurboCadence(speedRef.current).bufferCooldownMs;
                }
              } else if (nextState !== 1) {
                bufferStartedAtMsRef.current = 0;
                turboAnchorWallMsRef.current = 0;
              } else {
                setVideoEnded(false);
                if (bufferStartedAtMsRef.current > 0) {
                  const bufferedMs = Math.max(0, now - bufferStartedAtMsRef.current);
                  bufferStartedAtMsRef.current = 0;
                  if (turboAnchorWallMsRef.current > 0 && bufferedMs < 4500) {
                    turboAnchorWallMsRef.current += Math.round(bufferedMs * 0.65);
                  }
                  if (bufferedMs >= 3000) {
                    bufferCooldownUntilMsRef.current = now + computeSmoothTurboCadence(speedRef.current).bufferCooldownMs;
                  }
                }
                if (prevState !== 1) {
                  const plan = computeWatchHybridSpeedPlan(speedRef.current);
                  if (!plan.shouldPause && (confirmedYtRateRef.current === null || Math.abs(confirmedYtRateRef.current - plan.ytApiRate) > 0.05)) {
                    lastAppliedYtRateRef.current = null;
                    syncNativeRateToPlayer(speedRef.current, false, true);
                  }
                }
              }
            },
            onPlaybackRateChange: (ev: any) => {
              if (disposed || typeof ev?.data !== 'number') return;
              ytConnectedRef.current = true;
              confirmedYtRateRef.current = ev.data;
              setConfirmedYtRate((prev) => (prev === ev.data ? prev : ev.data));
              const rateCheck = shouldReapplyWatchNativeRate({
                desiredSpeed: speedRef.current,
                reportedNativeRate: ev.data,
                isPlaying: playerStateRef.current === 1
              });
              if (rateCheck.shouldApply && Date.now() - lastRateSyncSentAtRef.current >= 300) {
                lastAppliedYtRateRef.current = null;
                syncNativeRateToPlayer(speedRef.current, false, true);
              }
            },
            onError: (ev: any) => {
              if (disposed) return;
              const code = Number(ev?.data);
              if (code === 100 || code === 101 || code === 150 || code === 152 || code === 153) {
                setEmbedRestricted(true);
              }
            }
          }
        });
        ytPlayerRef.current = boundPlayer;
      } catch {}
    });

    return () => {
      disposed = true;
      ytPlayerRef.current = null;
      // Clear YT.Player's internal polling interval without calling destroy() so React keeps full ownership of <iframe>
      try {
        if (boundPlayer && typeof boundPlayer.i === 'number') {
          window.clearInterval(boundPlayer.i);
        }
      } catch {}
    };
  }, [viewMode, activeVideo.videoId, useOfflinePlayback, effectiveOnline]);

  // Wire OS Auto-PiP + MediaSession + background visibility detection for Offline downloaded videos
  useEffect(() => {
    if (viewMode !== 'player' || !useOfflinePlayback) return;
    const vid = offlineVideoRef.current;
    if (!vid) return;

    try {
      (vid as any).autoPictureInPicture = true;
    } catch {}

    const attemptStart = async () => {
      if (speedRef.current <= 0.01) return;
      enforceHtml5RateNow(vid, speedRef.current);
      try {
        await vid.play();
        enforceHtml5RateNow(vid, speedRef.current);
        setIsPlayerPlaying(true);
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') {
          try {
            vid.muted = true;
            await vid.play();
            enforceHtml5RateNow(vid, speedRef.current);
            setIsPlayerPlaying(true);
          } catch {}
        }
      }
    };
    void attemptStart();

    const tryRequestOsPip = async () => {
      try {
        if (
          document.pictureInPictureEnabled &&
          !document.pictureInPictureElement &&
          vid.readyState >= 1 &&
          !(vid as any).disablePictureInPicture
        ) {
          await vid.requestPictureInPicture();
          return true;
        }
      } catch {}
      return false;
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && !vid.paused) {
        void tryRequestOsPip();
      } else if (document.visibilityState === 'visible') {
        enforceHtml5RateNow(vid, speedRef.current);
      }
    };
    const handleLeavePip = () => {
      enforceHtml5RateNow(vid, speedRef.current);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    vid.addEventListener('leavepictureinpicture', handleLeavePip);
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: activeVideo.title,
          artist: activeVideo.channel || 'NOVA Watch',
          artwork: [
            {
              src: activeVideo.thumb || `https://i.ytimg.com/vi/${activeVideo.videoId}/hqdefault.jpg`,
              sizes: '480x360',
              type: 'image/jpeg'
            }
          ]
        });
        navigator.mediaSession.setActionHandler('enterpictureinpicture' as any, () => {
          void tryRequestOsPip();
        });
      }
    } catch {}

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      vid.removeEventListener('leavepictureinpicture', handleLeavePip);
    };
  }, [viewMode, activeVideo.videoId, useOfflinePlayback, offlinePlayerUrl]);

  // Guaranteed YouTube Handshake, Confirmed Rate Lock (0.25x–2.0x), & Smooth DASH Hybrid Speed Engine (>2.0x–4.0x)
  useEffect(() => {
    if (viewMode !== 'player' || useOfflinePlayback) return;
    const plan = computeWatchHybridSpeedPlan(playbackSpeed);
    if (plan.extraRatePerSec <= 0) {
      turboAnchorWallMsRef.current = 0;
    }

    turboAnchorWallMsRef.current = 0;
    let dutyPhaseStart = Date.now();

    const timer = setInterval(() => {
      const now = Date.now();
      const cadence = computeSmoothTurboCadence(plan.requestedRate);

      // Read live state, time, and playback rate directly from official YT.Player when attached
      const ytPlayer = ytPlayerRef.current;
      if (ytPlayer) {
        try {
          const pState = ytPlayer.getPlayerState?.();
          if (typeof pState === 'number' && pState >= -1) {
            ytConnectedRef.current = true;
            if (pState !== playerStateRef.current) {
              playerStateRef.current = pState;
              setIsPlayerPlaying(pState === 1);
            }
          }
          const pRate = ytPlayer.getPlaybackRate?.();
          if (typeof pRate === 'number' && Number.isFinite(pRate) && pRate > 0) {
            confirmedYtRateRef.current = pRate;
            setConfirmedYtRate((prev) => (prev === pRate ? prev : pRate));
          }
          const pTime = ytPlayer.getCurrentTime?.();
          const inBriefSeekGuard =
            lastSeekAtRef.current > 0 &&
            now - lastSeekAtRef.current < cadence.seekGuardMs &&
            typeof pTime === 'number' &&
            pTime < lastSeekTargetRef.current - 2.5;
          if (typeof pTime === 'number' && Number.isFinite(pTime) && pTime >= 0 && !inBriefSeekGuard) {
            lastObservedVideoSecRef.current = pTime;
            lastConfirmedYtTimeRef.current = pTime;
            playerTimeRef.current = pTime;
            playerTimeUpdatedAtRef.current = now;
            if (now - lastUiTimeSyncMsRef.current >= 900) {
              lastUiTimeSyncMsRef.current = now;
              setPlaybackTimeSec(pTime);
            }
          }
          const pDur = ytPlayer.getDuration?.();
          if (typeof pDur === 'number' && Number.isFinite(pDur) && pDur > 0) {
            playerDurationRef.current = pDur;
          }
        } catch {}
      }

      // Always verify & lock YouTube iframe native rate until YouTube actually confirms it
      const syncCheck = shouldSyncYouTubeNativeRate({
        desiredSpeed: playbackSpeed,
        ytConnected: ytConnectedRef.current,
        confirmedYtRate: confirmedYtRateRef.current,
        lastSentAtMs: lastRateSyncSentAtRef.current,
        nowMs: now,
        retryCooldownMs: 550
      });
      if (syncCheck.shouldSendHandshake || syncCheck.shouldSendRate) {
        lastRateSyncSentAtRef.current = now;
        if (syncCheck.shouldSendHandshake) {
          initYouTubeListening();
        }
        if (syncCheck.shouldSendRate && syncCheck.targetRate > 0) {
          lastAppliedYtRateRef.current = syncCheck.targetRate;
          sendYouTubeCommand('setPlaybackRate', [syncCheck.targetRate]);
        }
      }

      if (plan.shouldPause) return;

      if (plan.extraRatePerSec > 0) {
        const liveState = playerStateRef.current;

        const baseConfirmedSec = lastConfirmedYtTimeRef.current;
        let currentSec = baseConfirmedSec;
        if (liveState === 1 && playerTimeUpdatedAtRef.current > 0) {
          const tinyGapSec = Math.min(0.35, Math.max(0, (now - playerTimeUpdatedAtRef.current) / 1000));
          currentSec = baseConfirmedSec + tinyGapSec * plan.ytApiRate;
        }

        // Wait until previous seek settles (with GOP keyframe snap tolerance)
        if (
          !isTurboSeekSettled({
            nowMs: now,
            lastSeekAtMs: lastSeekAtRef.current,
            lastSeekTargetSec: lastSeekTargetRef.current,
            currentVideoTimeSec: baseConfirmedSec,
            lastSeekOriginSec: lastSeekOriginSecRef.current,
            settleTimeoutMs: cadence.settleTimeoutMs
          })
        ) {
          return;
        }

        const step = computeDriftAnchoredTurboStep({
          playerState: liveState,
          requestedRate: plan.requestedRate,
          nowMs: now,
          anchorWallMs: turboAnchorWallMsRef.current,
          anchorVideoSec: turboAnchorVideoSecRef.current,
          currentVideoTimeSec: currentSec,
          lastSeekAtMs: lastSeekAtRef.current,
          bufferCooldownUntilMs: bufferCooldownUntilMsRef.current,
          videoDurationSec: playerDurationRef.current,
          minIntervalMs: cadence.minIntervalMs,
          minDriftSec: cadence.minDriftSec,
          maxSingleHopSec: cadence.maxSingleHopSec,
          maxDriftBeforeReanchorSec: cadence.maxDriftBeforeReanchorSec
        });

        if (step.shouldReanchor) {
          turboAnchorWallMsRef.current = now;
          turboAnchorVideoSecRef.current = currentSec;
          return;
        }

        if (step.shouldSeek) {
          lastSeekOriginSecRef.current = currentSec;
          lastSeekAtRef.current = now;
          lastSeekTargetRef.current = step.targetSec;
          lastObservedVideoSecRef.current = step.targetSec;
          playerTimeUpdatedAtRef.current = now;
          turboSeekCountRef.current += 1;
          speedControlsRef.current?.setAttribute('data-turbo-seeks', String(turboSeekCountRef.current));
          if (confirmedYtRateRef.current === null || Math.abs(confirmedYtRateRef.current - 2) > 0.05) {
            lastAppliedYtRateRef.current = 2;
            lastRateSyncSentAtRef.current = now;
            sendYouTubeCommand('setPlaybackRate', [2]);
          }
          sendYouTubeCommand('seekTo', [step.targetSec, true]);
        }
        return;
      }

      if (plan.useDutyCycle) {
        const cycleMs = 600;
        const posInCycle = (now - dutyPhaseStart) % cycleMs;
        const shouldBeActive = posInCycle < cycleMs * plan.activeDutyRatio;
        if (shouldBeActive) {
          if (lastAppliedYtRateRef.current !== 0.25) {
            lastAppliedYtRateRef.current = 0.25;
            sendYouTubeCommand('setPlaybackRate', [0.25]);
          }
          sendYouTubeCommand('playVideo');
        } else {
          sendYouTubeCommand('pauseVideo');
        }
      }
    }, 250);

    return () => clearInterval(timer);
  }, [viewMode, playbackSpeed, activeVideo.videoId, useOfflinePlayback]);

  const loadVideos = async (
    query: string,
    shouldAuditLog = true,
    nextViewMode: WatchViewMode | null = null
  ) => {
    const reqId = ++latestSearchReqRef.current;
    setLoading(true);
    if (nextViewMode) setViewMode(nextViewMode);
    try {
      const res = await api.searchYouTubeVideos(query, currentUser?.uid, shouldAuditLog);
      if (reqId === latestSearchReqRef.current) {
        setChannels(Array.isArray(res.channels) ? res.channels : []);
        const split = splitWatchVideosAndShorts([
          ...(res.videos || []),
          ...(res.shorts || [])
        ]);
        const finalVideos = split.videos.length > 0 ? split.videos : res.videos;
        const finalShorts = split.shorts.length > 0 ? split.shorts : INITIAL_YOUTUBE_SHORTS;
        if (finalVideos.length > 0) setVideos(finalVideos);
        if (finalShorts.length > 0) setShorts(finalShorts);
      }
    } catch {
      // Retain responsive curated feed if upstream scraping fails
    } finally {
      if (reqId === latestSearchReqRef.current) {
        setLoading(false);
      }
    }
  };

  const openChannelProfile = async (params: {
    url?: string;
    channelId?: string;
    handle?: string;
    q?: string;
    previewChannel?: YouTubeChannelItem;
  }) => {
    if (!effectiveOnline) {
      onShowToast?.('Connect to the internet to view channel profiles.', 'info');
      return;
    }
    setViewMode('channel');
    setChannelTab('videos');
    setChannelLoading(true);
    setChannelError('');
    if (params.previewChannel) {
      setActiveChannel({
        channelId: params.previewChannel.channelId,
        title: params.previewChannel.title,
        handle: params.previewChannel.handle,
        url: params.previewChannel.url,
        avatar: params.previewChannel.avatar,
        subscriberCountText: params.previewChannel.subscriberCountText,
        videoCountText: params.previewChannel.videoCountText,
        description: params.previewChannel.description || '',
        verified: params.previewChannel.verified
      });
    } else if (params.q || params.handle) {
      setActiveChannel({
        title: params.q || params.handle || 'Channel',
        handle: params.handle || '',
        channelId: params.channelId || '',
        url: params.url || '',
        subscriberCountText: '',
        description: '',
        avatar: ''
      });
    }
    setChannelVideos([]);
    setChannelShorts([]);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const res = await api.getYouTubeChannel({
        url: params.url,
        channelId: params.channelId,
        handle: params.handle,
        q: params.q,
        uid: currentUser?.uid,
        log: true
      });
      if (res.channel) setActiveChannel(res.channel);
      setChannelVideos(res.videos || []);
      setChannelShorts(res.shorts || []);
    } catch (err: any) {
      setChannelError(err?.message || 'Could not load channel details right now.');
    } finally {
      setChannelLoading(false);
    }
  };

  const loadRecommendedHome = async () => {
    const reqId = ++latestSearchReqRef.current;
    setLoading(true);
    setViewMode('home');
    try {
      const rec = await api.getRecommendedWatchFeed(currentUser?.uid);
      if (reqId !== latestSearchReqRef.current) return;
      const localHist = getLocalWatchHistory();
      const baseVideos = rec.videos.length > 0 ? rec.videos : INITIAL_YOUTUBE_VIDEOS;
      const baseShorts = rec.shorts.length > 0 ? rec.shorts : INITIAL_YOUTUBE_SHORTS;
      if (localHist.length > 0 && !rec.historyCount) {
        const rankedV = rankWatchRecommendations({ items: baseVideos, history: localHist });
        const rankedS = rankWatchRecommendations({ items: baseShorts, history: localHist });
        setVideos(rankedV.ranked);
        setShorts(rankedS.ranked);
        setPersonalizedMeta({
          personalized: Boolean(rankedV.topInterestTopic || rankedS.topInterestTopic),
          topTopic: rankedV.topInterestTopic || rankedS.topInterestTopic
        });
      } else {
        setVideos(baseVideos);
        setShorts(baseShorts);
        setPersonalizedMeta({
          personalized: Boolean(rec.personalizedTopic || (rec.historyCount || 0) > 0),
          topTopic: rec.personalizedTopic || null
        });
      }
    } catch {
      await loadVideos(YOUTUBE_CATEGORIES[0].query, false, 'home');
    } finally {
      if (reqId === latestSearchReqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!effectiveOnline) {
      setLoading(false);
      return;
    }
    if (pendingWatchTarget || resumeSession) return;
    loadRecommendedHome();
  }, [currentUser?.uid, effectiveOnline]);

  useEffect(() => {
    if (!pendingWatchTarget) return;
    const target = pendingWatchTarget;
    onClearPendingWatchTarget?.();
    if (target.videoId) {
      void handlePlayYouTubeLink(target.videoId);
    } else if (target.channelUrl || target.channelId || target.channelName) {
      void openChannelProfile({
        url: target.channelUrl,
        channelId: target.channelId,
        q: target.channelName
      });
    }
  }, [pendingWatchTarget]);

  // Restore exact video, position & playback mode when returning from Floating PiP Mini-Player
  useEffect(() => {
    if (!resumeSession?.video?.videoId) return;
    const s = resumeSession;
    onClearResumeSession?.();
    setActiveVideo(s.video);
    setViewMode('player');
    setEmbedRestricted(false);
    setHideEndCards(false);
    setPlaybackSpeed(s.playbackSpeed || 1.0);
    speedRef.current = s.playbackSpeed || 1.0;
    pendingSeekTimeRef.current = s.currentTimeSec > 0.4 ? s.currentTimeSec : null;
    playerTimeRef.current = s.currentTimeSec || 0;
    setPlaybackTimeSec(s.currentTimeSec || 0);
    if (s.useOfflinePlayback) {
      loadOfflineBlobForVideo(s.video.videoId).then((loaded) => {
        setUseOfflinePlayback(loaded);
      });
    } else {
      setUseOfflinePlayback(false);
    }
  }, [resumeSession]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;

    const directId = extractYouTubeVideoId(q);
    if (directId) {
      await handlePlayYouTubeLink(q);
      return;
    }

    const channelIdent = extractYouTubeChannelIdentifier(q);
    if (channelIdent) {
      setLastSearchQuery(q);
      await openChannelProfile({ url: `https://www.youtube.com${channelIdent.canonicalPath}`, q });
      return;
    }

    setActiveCategory('');
    setLastSearchQuery(q);
    await loadVideos(q, true, 'search');
  };

  const handlePlayYouTubeLink = async (rawInput?: string) => {
    const candidate = (rawInput ?? urlInput).trim();
    if (!candidate) return;

    const directChannel = extractYouTubeChannelIdentifier(candidate);
    if (directChannel && !extractYouTubeVideoId(candidate)) {
      setUrlInput('');
      await openChannelProfile({ url: `https://www.youtube.com${directChannel.canonicalPath}` });
      return;
    }

    setResolvingUrl(true);
    try {
      const resolved = await api.resolveYouTubeUrl(candidate, currentUser?.uid);
      setVideos((prev) => {
        const filtered = prev.filter((v) => v.videoId !== resolved.videoId);
        return [resolved, ...filtered];
      });
      openVideoInPlayer(resolved);
      setUrlInput('');
      onShowToast?.(`Playing "${resolved.title}" from YouTube`, 'success');
    } catch (err: any) {
      onShowToast?.(err?.message || 'Enter a valid YouTube video URL, channel URL, or 11-character video ID', 'error');
    } finally {
      setResolvingUrl(false);
    }
  };

  const handleShareYouTubeLink = async () => {
    const ytUrl = `https://www.youtube.com/watch?v=${activeVideo.videoId}`;
    try {
      await navigator.clipboard?.writeText(ytUrl);
    } catch {}
    setShareCopied(true);
    onShowToast?.('YouTube video link copied!', 'info');
    setTimeout(() => setShareCopied(false), 2000);
  };

  const handleResetToHome = () => {
    setViewMode('home');
    setSearchInput('');
    setLastSearchQuery('');
    setChannels([]);
    setActiveCategory('all');
    loadRecommendedHome();
  };

  const topRecommendedVideos = useMemo(() => videos.slice(0, 3), [videos]);
  const moreRecommendedVideos = useMemo(() => videos.slice(3), [videos]);
  const queueVideos = useMemo(() => {
    return [...videos, ...shorts.filter((s) => !videos.some((v) => v.videoId === s.videoId))];
  }, [videos, shorts]);

  const handleTryNextEmbeddable = () => {
    const currentIdx = queueVideos.findIndex((v) => v.videoId === activeVideo.videoId);
    const next =
      queueVideos[currentIdx + 1] ||
      INITIAL_YOUTUBE_VIDEOS.find((v) => v.videoId !== activeVideo.videoId) ||
      INITIAL_YOUTUBE_VIDEOS[0];
    if (next) openVideoInPlayer(next);
  };

  const offlineSummary = useMemo(() => computeOfflineStorageSummary(offlineVideos), [offlineVideos]);
  const filteredOfflineVideos = useMemo(
    () => filterOfflineWatchVideos(offlineVideos, offlineQuery),
    [offlineVideos, offlineQuery]
  );
  const offlineVideoIdSet = useMemo(
    () => new Set(offlineVideos.map((v) => v.videoId)),
    [offlineVideos]
  );

  const speedStatus = getWatchSpeedEngineStatus(playbackSpeed, isPlayerPlaying);
  const speedHudDisplay = getWatchSpeedHudDisplay({
    requestedSpeed: playbackSpeed,
    useOfflinePlayback,
    isPlaying: isPlayerPlaying,
    confirmedYtRate
  });
  const isLiked = !!likedIds[activeVideo.videoId];
  const isSubscribed = !!subscribedChannels[activeVideo.channel];
  const isActiveDownloaded = offlineVideoIdSet.has(activeVideo.videoId);
  const activeDownloadProgress = downloadingMap[activeVideo.videoId];
  const isActiveExporting = !!exportingMap[activeVideo.videoId];
  const embedSrc = buildYouTubeFastEmbedUrl(
    activeVideo.videoId,
    typeof window !== 'undefined' ? window.location.origin : ''
  );

  const endScreenState = shouldShowWatchEndScreenHideControl({
    currentTimeSec: playbackTimeSec,
    durationSec: playbackDurationSec,
    ended: videoEnded,
    hideEndCards,
    useNativeStream: false,
    useOfflinePlayback
  });

  const endScreenNextVideos = useMemo(() => {
    const others = queueVideos.filter((v) => v.videoId !== activeVideo.videoId);
    if (others.length >= 2) return others.slice(0, 2);
    const fallback = INITIAL_YOUTUBE_VIDEOS.filter(
      (v) => v.videoId !== activeVideo.videoId && !others.some((o) => o.videoId === v.videoId)
    );
    return [...others, ...fallback].slice(0, 2);
  }, [queueVideos, activeVideo.videoId]);

  const handleHideEndCards = () => {
    setHideEndCards(true);
    onShowToast?.('End-screen suggestion cards hidden.', 'info');
  };

  const buildCurrentFloatingSession = (autoRequestOsPip = false): FloatingWatchSession => {
    const htmlVid = useOfflinePlayback ? offlineVideoRef.current : null;
    const liveSec = htmlVid ? htmlVid.currentTime || 0 : playerTimeRef.current || playbackTimeSec || 0;
    const livePlaying = htmlVid ? !htmlVid.paused : isPlayerPlaying || speedRef.current > 0;
    return {
      video: activeVideo,
      currentTimeSec: liveSec,
      playbackSpeed,
      useNativeStream: false,
      useOfflinePlayback: Boolean(useOfflinePlayback && offlinePlayerUrl),
      offlineBlobUrl: offlinePlayerUrl,
      isPlaying: livePlaying,
      queue: queueVideos,
      autoRequestOsPip
    };
  };

  // Publish live playback snapshot to App.tsx so navigating away or backgrounding auto-launches Floating Mini-Player
  useEffect(() => {
    if (!onActivePlaybackSnapshot) return;
    if (viewMode === 'player' && activeVideo?.videoId) {
      onActivePlaybackSnapshot(buildCurrentFloatingSession(false));
    } else {
      onActivePlaybackSnapshot(null);
    }
  }, [
    viewMode,
    activeVideo?.videoId,
    isPlayerPlaying,
    playbackSpeed,
    useOfflinePlayback,
    offlinePlayerUrl
  ]);

  const handleFloatMiniPlayerNow = async (autoOsPip = false) => {
    if (autoOsPip) {
      const htmlVid = useOfflinePlayback ? offlineVideoRef.current : null;
      if (htmlVid && document.pictureInPictureEnabled && !document.pictureInPictureElement) {
        try {
          await htmlVid.requestPictureInPicture();
          onShowToast?.('Popped video into floating Picture-in-Picture window!', 'success');
          return;
        } catch {}
      }
    }
    const snap = buildCurrentFloatingSession(autoOsPip);
    onActivePlaybackSnapshot?.(null);
    onFloatMiniPlayer?.(snap);
  };

  const handleToggleEndCardsVisibility = () => {
    if (hideEndCards) {
      setHideEndCards(false);
    } else {
      handleHideEndCards();
    }
  };

  const renderVideoCard = (item: YouTubeVideoItem, testPrefix = 'watch-video-card', eager = false) => {
    const isSaved = offlineVideoIdSet.has(item.videoId);
    const dlPct = downloadingMap[item.videoId];
    const isDownloading = dlPct !== undefined;
    const isExporting = !!exportingMap[item.videoId];
    return (
      <div
        key={item.videoId}
        style={{ contentVisibility: 'auto', containIntrinsicSize: '260px' }}
        className="group w-full flex flex-col gap-2 rounded-2xl p-1.5 hover:bg-zinc-100/80 dark:hover:bg-zinc-900/70 transition-colors duration-150"
      >
        <button
          type="button"
          data-testid={`${testPrefix}-${item.videoId}`}
          onClick={() => openVideoInPlayer(item)}
          className="text-left w-full flex flex-col gap-2.5 cursor-pointer"
        >
          <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/90">
            <img
              src={item.thumb || `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`}
              alt={item.title}
              loading={eager ? 'eager' : 'lazy'}
              decoding="async"
              onError={(e) => handleThumbError(e, item.videoId)}
              className="w-full h-full object-cover"
            />
            {isSaved && (
              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-emerald-600/95 text-white text-[10px] font-bold flex items-center gap-1 shadow">
                <i className="fa-solid fa-circle-check text-[9px]"></i>
                <span>Offline</span>
              </span>
            )}
            <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-mono font-semibold tabular-nums">
              {item.lengthText || 'HD'}
            </span>
          </div>
        </button>
        <div className="flex items-start gap-2.5 px-0.5 min-w-0">
          <button
            type="button"
            title={`Open ${item.channel} channel`}
            onClick={() =>
              openChannelProfile({
                url: item.channelUrl,
                channelId: item.channelId,
                q: item.channel
              })
            }
            className="w-9 h-9 rounded-full bg-red-600/15 hover:bg-red-600/25 text-red-500 border border-red-500/20 flex items-center justify-center font-display font-bold text-xs flex-shrink-0 mt-0.5 cursor-pointer transition-colors"
          >
            {(item.channel || 'Y').charAt(0).toUpperCase()}
          </button>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => openVideoInPlayer(item)}
              className="text-left w-full cursor-pointer"
            >
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-white line-clamp-2 leading-snug group-hover:text-red-500 transition-colors">
                {item.title}
              </h3>
            </button>
            <div className="flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400 mt-1 truncate">
              <button
                type="button"
                onClick={() =>
                  openChannelProfile({
                    url: item.channelUrl,
                    channelId: item.channelId,
                    q: item.channel
                  })
                }
                className="font-semibold hover:text-red-500 transition-colors cursor-pointer truncate max-w-[140px]"
              >
                {item.channel}
              </button>
              <span className="truncate">
                &middot; {item.viewCountText || 'Trending'}
                {item.publishedTimeText ? ` · ${item.publishedTimeText}` : ''}
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid={`watch-card-download-${item.videoId}`}
              onClick={() => {
                if (isDownloading) {
                  handleCancelDownload(item.videoId, item.title);
                } else if (isSaved) {
                  openVideoInPlayer(item, true);
                } else {
                  openDownloadQualityPrompt(item, 'offline');
                }
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                isDownloading
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25'
                  : isSaved
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 hover:bg-emerald-500/20'
                  : 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              <i className={`fa-solid ${isDownloading ? 'fa-spinner fa-spin' : isSaved ? 'fa-circle-play' : 'fa-download'} text-[10px]`}></i>
              <span>{isDownloading ? `Saving ${dlPct}%` : isSaved ? 'Play Offline' : 'Download'}</span>
            </button>
            {isDownloading && (
              <button
                type="button"
                data-testid={`watch-card-cancel-${item.videoId}`}
                aria-label={`Stop download for ${item.title}`}
                onClick={() => handleCancelDownload(item.videoId, item.title)}
                className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 hover:bg-rose-500/25 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-[10px]"></i>
                <span>Stop</span>
              </button>
            )}
          </div>
          <button
            type="button"
            aria-label={isExporting ? `Cancel MP4 export for ${item.title}` : `Save MP4 for ${item.title}`}
            onClick={() => (isExporting ? handleCancelDownload(item.videoId, item.title) : openDownloadQualityPrompt(item, 'export'))}
            className={`px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              isExporting
                ? 'bg-rose-500/15 text-rose-500 hover:bg-rose-500/25'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <i className={`fa-solid ${isExporting ? 'fa-xmark' : 'fa-file-arrow-down'} text-[11px]`}></i>
          </button>
        </div>
      </div>
    );
  };

  const renderShortsCard = (shortItem: YouTubeVideoItem, index: number) => {
    const isSaved = offlineVideoIdSet.has(shortItem.videoId);
    const dlPct = downloadingMap[shortItem.videoId];
    const isDownloading = dlPct !== undefined;
    return (
      <div
        key={`${shortItem.videoId}-${index}`}
        className="group flex-shrink-0 w-[150px] sm:w-[172px] flex flex-col gap-1.5"
      >
        <button
          type="button"
          data-testid={`watch-short-card-${shortItem.videoId}`}
          onClick={() => openVideoInPlayer({ ...shortItem, isShort: true })}
          className="w-full text-left cursor-pointer focus:outline-none"
        >
          <div className="relative w-full aspect-[9/16] rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-sm">
            <img
              src={shortItem.thumb || `https://i.ytimg.com/vi/${shortItem.videoId}/mqdefault.jpg`}
              alt={shortItem.title}
              loading={index < 6 ? 'eager' : 'lazy'}
              decoding="async"
              onError={(e) => handleThumbError(e, shortItem.videoId)}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-black/15" />
            <div className="absolute top-2.5 left-2.5 flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold tracking-wide">
              <i className="fa-solid fa-bolt text-[9px]"></i>
              <span>Shorts</span>
            </div>
            {isSaved && (
              <div className="absolute top-2.5 right-2.5 px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[9px] font-bold">
                Offline
              </div>
            )}
            <div className="absolute bottom-2.5 inset-x-2.5">
              <p className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                {shortItem.title}
              </p>
              <p className="text-[11px] text-zinc-300 mt-1 tabular-nums truncate">
                {shortItem.viewCountText || 'Shorts'}
              </p>
            </div>
          </div>
        </button>
        <button
          type="button"
          data-testid={`watch-short-download-${shortItem.videoId}`}
          onClick={() =>
            isDownloading
              ? handleCancelDownload(shortItem.videoId, shortItem.title)
              : isSaved
              ? openVideoInPlayer({ ...shortItem, isShort: true }, true)
              : openDownloadQualityPrompt({ ...shortItem, isShort: true }, 'offline')
          }
          className={`w-full py-1 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            isDownloading
              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 hover:bg-rose-500/25'
              : isSaved
              ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25'
              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
          }`}
        >
          <i className={`fa-solid ${isDownloading ? 'fa-xmark' : isSaved ? 'fa-circle-play' : 'fa-download'} text-[10px]`}></i>
          <span>{isDownloading ? `${dlPct}% · Stop` : isSaved ? 'Play Offline' : 'Download'}</span>
        </button>
      </div>
    );
  };

  return (
    <section className="p-3 sm:p-6 max-w-6xl mx-auto space-y-5">
      {/* Persistent YouTube Search + Direct URL + Category Strip */}
      <div className={isRotatedLandscape ? 'hidden' : 'bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-3.5 sm:p-4 space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="watch-brand-home-btn"
            onClick={handleResetToHome}
            className="flex items-center gap-2.5 text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center text-base flex-shrink-0">
              <i className="fa-brands fa-youtube"></i>
            </div>
            <div>
              <h2 className="font-display font-bold text-base sm:text-lg text-zinc-950 dark:text-white leading-tight group-hover:text-red-500 transition-colors">
                NOVA Watch
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Shorts, Recommended Videos &amp; Offline Downloads
              </p>
            </div>
          </button>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              data-testid="watch-downloads-tab"
              onClick={() => setViewMode('downloads')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'downloads'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white'
              }`}
            >
              <i className="fa-solid fa-cloud-arrow-down text-xs"></i>
              <span>Downloads ({offlineVideos.length})</span>
            </button>
            {viewMode !== 'home' && effectiveOnline && (
              <button
                type="button"
                data-testid="watch-back-home-btn"
                onClick={handleResetToHome}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-arrow-left text-xs"></i>
                <span>Watch Home</span>
              </button>
            )}
            {viewMode === 'player' && effectiveOnline && activeVideo.channel && (
              <button
                type="button"
                data-testid="watch-open-channel-top-btn"
                onClick={() =>
                  openChannelProfile({
                    url: activeVideo.channelUrl,
                    channelId: activeVideo.channelId,
                    q: activeVideo.channel
                  })
                }
                className="min-h-[40px] px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-tv text-[11px] text-red-500"></i>
                <span className="hidden sm:inline">View Channel</span>
              </button>
            )}
          </div>
        </div>

        {!effectiveOnline && (
          <div
            data-testid="watch-offline-banner"
            className="rounded-xl bg-amber-500/12 border border-amber-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
              <i className="fa-solid fa-wifi"></i>
              <span>
                You are offline — Access your {offlineVideos.length} downloaded video{offlineVideos.length === 1 ? '' : 's'} anytime without internet.
              </span>
            </div>
            {viewMode !== 'downloads' && (
              <button
                type="button"
                onClick={() => setViewMode('downloads')}
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                Open Downloads
              </button>
            )}
          </div>
        )}

        {effectiveOnline && (
          <>
            {/* Search & Paste URL Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
                  <input
                    type="text"
                    aria-label="Search YouTube videos"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search channel names, videos, songs, or paste URL..."
                    className="w-full min-h-[42px] pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl bg-zinc-100 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:border-red-500"
                  />
                </div>
                <button
                  type="submit"
                  data-testid="watch-youtube-search-submit"
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer flex-shrink-0"
                >
                  <i className={`fa-solid ${loading ? 'fa-spinner fa-spin' : 'fa-magnifying-glass'}`}></i>
                  <span>Search</span>
                </button>
              </form>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handlePlayYouTubeLink();
                }}
                className="flex gap-2"
              >
                <div className="relative flex-1">
                  <i className="fa-solid fa-link absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
                  <input
                    type="text"
                    aria-label="Paste YouTube URL or Video ID"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Paste any YouTube / Shorts URL..."
                    className="w-full min-h-[42px] pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl bg-zinc-100 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:border-zinc-500 font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={resolvingUrl || !urlInput.trim()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 transition-opacity cursor-pointer flex-shrink-0"
                >
                  <i className={`fa-solid ${resolvingUrl ? 'fa-spinner fa-spin' : 'fa-play'}`}></i>
                  <span>Play</span>
                </button>
              </form>
            </div>

            {/* Single-line Category Filter Strip */}
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
              {YOUTUBE_CATEGORIES.map((cat) => {
                const active = activeCategory === cat.id && viewMode === 'home';
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setActiveCategory(cat.id);
                      setSearchInput('');
                      setLastSearchQuery('');
                      loadVideos(cat.query, false, 'home');
                    }}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap flex-shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 font-semibold'
                        : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* VIEW 1: YOUTUBE HOME FEED (Recommended Row + Shorts Shelf Above-The-Fold + More Recommended) */}
      {viewMode === 'home' && (
        <div data-testid="watch-home-view" className="space-y-6">
          {/* Top Recommended Row */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display font-bold text-base sm:text-lg text-zinc-950 dark:text-white flex items-center gap-2">
                  <i className="fa-solid fa-fire text-red-500 text-sm"></i>
                  <span>Recommended Videos</span>
                </h3>
                {personalizedMeta.personalized && (
                  <span
                    data-testid="watch-personalized-badge"
                    className="px-2 py-0.5 rounded-md bg-red-600/12 border border-red-500/25 text-red-600 dark:text-red-400 text-[10px] font-bold uppercase tracking-wide"
                  >
                    {personalizedMeta.topTopic ? `For You · ${personalizedMeta.topTopic}` : 'For You'}
                  </span>
                )}
              </div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Tap any video to watch
              </span>
            </div>

            <div
              data-testid="watch-recommended-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5"
            >
              {topRecommendedVideos.map((item) => renderVideoCard(item, 'watch-home-video', true))}
            </div>
          </div>

          {/* YouTube Shorts Horizontal Shelf (Visible right on Home open!) */}
          <div
            data-testid="watch-shorts-shelf"
            className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-red-600 text-white flex items-center justify-center text-xs">
                  <i className="fa-solid fa-bolt"></i>
                </div>
                <h3 className="font-display font-bold text-base sm:text-lg text-zinc-950 dark:text-white">
                  Shorts
                </h3>
              </div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Quick vertical clips
              </span>
            </div>

            <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
              {shorts.map((shortItem, idx) => renderShortsCard(shortItem, idx))}
            </div>
          </div>

          {/* More Recommended Videos */}
          {moreRecommendedVideos.length > 0 && (
            <div data-testid="watch-recommended-more" className="space-y-3">
              <h3 className="font-display font-bold text-base text-zinc-950 dark:text-white">
                More for you
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {moreRecommendedVideos.map((item) => renderVideoCard(item, 'watch-more-video', false))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: SEARCH RESULTS LIST (Search -> Pick Any Video -> Plays in Player) */}
      {viewMode === 'search' && (
        <div data-testid="watch-search-results" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 px-4 py-3">
            <div>
              <h3 className="font-display font-bold text-sm sm:text-base text-zinc-950 dark:text-white">
                {loading ? `Searching for "${lastSearchQuery}"...` : `Results for "${lastSearchQuery}"`}
              </h3>
              {!loading && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {channels.length > 0 ? `${channels.length} channel${channels.length === 1 ? '' : 's'} · ` : ''}
                  {videos.length} videos &middot; {shorts.length} Shorts found
                </p>
              )}
            </div>
            {!loading && videos.length > 0 && (
              <button
                type="button"
                data-testid="watch-play-top-result"
                onClick={() => openVideoInPlayer(videos[0])}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-play text-xs"></i>
                <span>Play Top Result</span>
              </button>
            )}
          </div>

          {loading ? (
            <div className="py-14 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
              <i className="fa-solid fa-circle-notch fa-spin text-xl text-red-500"></i>
              <span>Searching channels &amp; videos...</span>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Matching Channels Strip */}
              {channels.length > 0 && (
                <div data-testid="watch-search-channels" className="space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-2 px-0.5">
                    <i className="fa-solid fa-users text-red-500"></i>
                    <span>Channels Matching &ldquo;{lastSearchQuery}&rdquo;</span>
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {channels.map((ch, idx) => {
                      const isChanSub = !!subscribedChannels[ch.title];
                      return (
                        <div
                          key={`${ch.channelId || ch.handle || ch.title}-${idx}`}
                          data-testid={`watch-channel-card-${idx}`}
                          className="p-3.5 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800/90 hover:border-red-500/40 transition-colors flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openChannelProfile({
                                url: ch.url,
                                channelId: ch.channelId,
                                handle: ch.handle,
                                q: ch.title,
                                previewChannel: ch
                              })
                            }
                            className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer group"
                          >
                            <div className="relative w-14 h-14 rounded-full bg-red-600/15 text-red-500 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center font-display font-bold text-lg shrink-0 overflow-hidden">
                              <span>{ch.title.charAt(0).toUpperCase()}</span>
                              {ch.avatar && (
                                <img
                                  src={ch.avatar}
                                  alt={ch.title}
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                  }}
                                  className="absolute inset-0 w-full h-full object-cover"
                                />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <h5 className="text-sm font-bold text-zinc-950 dark:text-white truncate group-hover:text-red-500 transition-colors">
                                  {ch.title}
                                </h5>
                                {ch.verified && (
                                  <i className="fa-solid fa-circle-check text-[11px] text-zinc-400 shrink-0" title="Verified Channel"></i>
                                )}
                              </div>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5 tabular-nums">
                                {[ch.handle, ch.subscriberCountText, ch.videoCountText].filter(Boolean).join(' · ') || 'YouTube Channel'}
                              </p>
                              {ch.description && (
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-1 mt-1">
                                  {ch.description}
                                </p>
                              )}
                            </div>
                          </button>

                          <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setSubscribedChannels((prev) => ({
                                  ...prev,
                                  [ch.title]: !isChanSub
                                }))
                              }
                              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                                isChanSub
                                  ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                                  : 'bg-zinc-950 dark:bg-white text-white dark:text-zinc-950'
                              }`}
                            >
                              {isChanSub ? 'Subscribed' : 'Subscribe'}
                            </button>
                            <button
                              type="button"
                              data-testid={`watch-open-channel-btn-${idx}`}
                              onClick={() =>
                                openChannelProfile({
                                  url: ch.url,
                                  channelId: ch.channelId,
                                  handle: ch.handle,
                                  q: ch.title,
                                  previewChannel: ch
                                })
                              }
                              className="px-3 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Open
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3">
                {videos.map((item, idx) => {
                  const isSaved = offlineVideoIdSet.has(item.videoId);
                  const dlPct = downloadingMap[item.videoId];
                  const isDownloading = dlPct !== undefined;
                  return (
                    <div
                      key={item.videoId}
                      className="group w-full flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-2.5 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800/90 hover:border-red-500/40 transition-colors"
                    >
                      <div className="flex-1 text-left flex flex-col sm:flex-row gap-3.5 min-w-0">
                        <button
                          type="button"
                          data-testid={`watch-search-result-${item.videoId}`}
                          onClick={() => openVideoInPlayer(item)}
                          className="relative w-full sm:w-64 aspect-video rounded-xl overflow-hidden bg-zinc-900 flex-shrink-0 cursor-pointer text-left"
                        >
                          <img
                            src={item.thumb || `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`}
                            alt={item.title}
                            loading={idx < 4 ? 'eager' : 'lazy'}
                            decoding="async"
                            onError={(e) => handleThumbError(e, item.videoId)}
                            className="w-full h-full object-cover"
                          />
                          {isSaved && (
                            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-emerald-600/95 text-white text-[10px] font-bold">
                              Offline
                            </span>
                          )}
                          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-mono font-semibold tabular-nums">
                            {item.lengthText || 'Video'}
                          </span>
                        </button>
                        <div className="flex-1 min-w-0 py-0.5">
                          <button
                            type="button"
                            onClick={() => openVideoInPlayer(item)}
                            className="text-left w-full cursor-pointer"
                          >
                            <h4 className="text-sm sm:text-base font-bold text-zinc-950 dark:text-white line-clamp-2 group-hover:text-red-500 transition-colors">
                              {item.title}
                            </h4>
                          </button>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 tabular-nums">
                            <button
                              type="button"
                              onClick={() =>
                                openChannelProfile({
                                  url: item.channelUrl,
                                  channelId: item.channelId,
                                  q: item.channel
                                })
                              }
                              className="font-semibold text-zinc-700 dark:text-zinc-300 hover:text-red-500 transition-colors cursor-pointer"
                            >
                              {item.channel}
                            </button>
                            <span>&middot; {item.viewCountText}{item.publishedTimeText ? ` · ${item.publishedTimeText}` : ''}</span>
                          </div>
                          <div className="flex items-center gap-3 mt-3">
                            <button
                              type="button"
                              onClick={() => openVideoInPlayer(item)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-500 hover:text-red-400 cursor-pointer"
                            >
                              <i className="fa-solid fa-play text-[10px]"></i>
                              <span>Watch now</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openChannelProfile({
                                  url: item.channelUrl,
                                  channelId: item.channelId,
                                  q: item.channel
                                })
                              }
                              className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                            >
                              <i className="fa-solid fa-tv text-[10px]"></i>
                              <span>Channel</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center gap-2 flex-shrink-0 sm:pr-1">
                        <button
                          type="button"
                          data-testid={`watch-search-download-${item.videoId}`}
                          onClick={() =>
                            isDownloading
                              ? handleCancelDownload(item.videoId, item.title)
                              : isSaved
                              ? openVideoInPlayer(item, true)
                              : openDownloadQualityPrompt(item, 'offline')
                          }
                          className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isDownloading
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 hover:bg-rose-500/25'
                              : isSaved
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : 'bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200'
                          }`}
                        >
                          <i className={`fa-solid ${isDownloading ? 'fa-xmark' : isSaved ? 'fa-circle-play' : 'fa-download'} text-[11px]`}></i>
                          <span>{isDownloading ? `${dlPct}% · Stop` : isSaved ? 'Play Offline' : 'Download'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {shorts.length > 0 && (
                <div className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <i className="fa-solid fa-bolt text-red-500 text-sm"></i>
                    <h4 className="font-display font-bold text-sm sm:text-base text-zinc-950 dark:text-white">
                      Related Shorts
                    </h4>
                  </div>
                  <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
                    {shorts.map((shortItem, idx) => renderShortsCard(shortItem, idx))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2.5: IN-APP CHANNEL PROFILE (Banner, Avatar, Subscribers, Videos, Shorts & About) */}
      {viewMode === 'channel' && (
        <div data-testid="watch-channel-profile" className="space-y-5">
          <div className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 overflow-hidden shadow-sm">
            {/* Banner */}
            <div className="h-32 sm:h-48 w-full bg-gradient-to-r from-zinc-900 via-red-950/70 to-zinc-900 relative overflow-hidden">
              {activeChannel?.banner && (
                <img
                  src={activeChannel.banner}
                  alt={activeChannel.title}
                  className="w-full h-full object-cover"
                />
              )}
            </div>

            {/* Channel Header Metadata */}
            <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4 min-w-0">
                <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-red-600 text-white border-2 border-white dark:border-zinc-900 flex items-center justify-center font-display font-bold text-2xl shrink-0 -mt-10 sm:-mt-12 relative z-10 shadow-lg overflow-hidden">
                  <span>{(activeChannel?.title || 'C').charAt(0).toUpperCase()}</span>
                  {activeChannel?.avatar && (
                    <img
                      src={activeChannel.avatar}
                      alt={activeChannel.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <h2
                      data-testid="watch-channel-title"
                      className="text-lg sm:text-2xl font-display font-bold text-zinc-950 dark:text-white truncate"
                    >
                      {activeChannel?.title || 'Loading Channel...'}
                    </h2>
                    {activeChannel?.verified && (
                      <i className="fa-solid fa-circle-check text-sm text-zinc-400 shrink-0" title="Verified"></i>
                    )}
                  </div>
                  <p
                    data-testid="watch-channel-stats"
                    className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 tabular-nums"
                  >
                    {[
                      activeChannel?.handle,
                      activeChannel?.subscriberCountText,
                      activeChannel?.videoCountText || (channelVideos.length > 0 ? `${channelVideos.length}+ videos` : '')
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Official Channel inside NOVA'}
                  </p>
                  {activeChannel?.description && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300 line-clamp-2 pt-0.5">
                      {activeChannel.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeChannel && (
                  <button
                    type="button"
                    data-testid="watch-channel-subscribe-btn"
                    onClick={() =>
                      setSubscribedChannels((prev) => ({
                        ...prev,
                        [activeChannel.title]: !prev[activeChannel.title]
                      }))
                    }
                    className={`min-h-[40px] px-5 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                      subscribedChannels[activeChannel.title]
                        ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                        : 'bg-red-600 hover:bg-red-700 text-white'
                    }`}
                  >
                    {subscribedChannels[activeChannel.title] ? 'Subscribed ✓' : 'Subscribe'}
                  </button>
                )}
              </div>
            </div>

            {/* Channel Navigation Tabs */}
            <div className="px-4 sm:px-6 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center gap-6">
              {(['videos', 'shorts', 'about'] as const).map((tabKey) => (
                <button
                  key={tabKey}
                  type="button"
                  data-testid={`watch-channel-tab-${tabKey}`}
                  onClick={() => setChannelTab(tabKey)}
                  className={`py-3 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer capitalize ${
                    channelTab === tabKey
                      ? 'border-red-600 text-zinc-950 dark:text-white'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  {tabKey === 'videos'
                    ? `Videos (${channelVideos.length})`
                    : tabKey === 'shorts'
                    ? `Shorts (${channelShorts.length})`
                    : 'About'}
                </button>
              ))}
            </div>
          </div>

          {channelLoading ? (
            <div className="py-16 text-center text-xs text-zinc-500 flex flex-col items-center gap-2 bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90">
              <i className="fa-solid fa-circle-notch fa-spin text-2xl text-red-500"></i>
              <span>Loading channel videos &amp; shorts inside NOVA...</span>
            </div>
          ) : channelError && channelVideos.length === 0 && channelShorts.length === 0 ? (
            <div className="p-8 text-center bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 space-y-2">
              <p className="text-sm font-bold text-zinc-900 dark:text-white">{channelError}</p>
              <button
                type="button"
                onClick={handleResetToHome}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
              >
                Back to Watch Home
              </button>
            </div>
          ) : channelTab === 'videos' ? (
            channelVideos.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-500 bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90">
                No long-form uploads found on this tab. Check Shorts or try searching a specific video title.
              </div>
            ) : (
              <div
                data-testid="watch-channel-videos-grid"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5"
              >
                {channelVideos.map((v) =>
                  renderVideoCard(
                    {
                      ...v,
                      channel: v.channel || activeChannel?.title || 'Channel',
                      channelUrl: v.channelUrl || activeChannel?.url,
                      channelId: v.channelId || activeChannel?.channelId
                    },
                    'watch-channel-video',
                    true
                  )
                )}
              </div>
            )
          ) : channelTab === 'shorts' ? (
            channelShorts.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-500 bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90">
                No Shorts found for this channel.
              </div>
            ) : (
              <div
                data-testid="watch-channel-shorts-grid"
                className="flex flex-wrap gap-4"
              >
                {channelShorts.map((s, idx) => renderShortsCard(s, idx))}
              </div>
            )
          ) : (
            <div className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-5 space-y-3">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">About {activeChannel?.title}</h3>
              <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                {activeChannel?.description || 'Verified channel accessible inside NOVA Watch.'}
              </p>
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap gap-4 text-xs text-zinc-500 dark:text-zinc-400">
                {activeChannel?.subscriberCountText && (
                  <span>Subscribers: <strong className="text-zinc-900 dark:text-white">{activeChannel.subscriberCountText}</strong></span>
                )}
                {activeChannel?.videoCountText && (
                  <span>Uploads: <strong className="text-zinc-900 dark:text-white">{activeChannel.videoCountText}</strong></span>
                )}
                {activeChannel?.handle && (
                  <span>Handle: <strong className="text-zinc-900 dark:text-white">{activeChannel.handle}</strong></span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: VIDEO / SHORTS PLAYER + OFFLINE PLAYBACK + 0.0x - 4.0x TURBO ENGINE */}
      {viewMode === 'player' && (
        <div data-testid="watch-player-view" className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-3.5">
            <div
              ref={playerStageRef}
              data-testid="watch-player-stage"
              data-landscape-active={isRotatedLandscape ? 'true' : 'false'}
              data-landscape-trigger={landscapeTrigger}
              data-rotate-deg={landscapeLayout.rotateDeg}
              onClick={() => {
                if (isRotatedLandscape) setShowRotateHud((v) => !v);
              }}
              className={
                isRotatedLandscape
                  ? 'fixed inset-0 !m-0 z-[999] bg-black flex items-center justify-center overflow-hidden'
                  : 'relative w-full rounded-2xl bg-black overflow-hidden border border-zinc-200 dark:border-zinc-800 shadow-lg flex justify-center group'
              }
            >
              <div
                style={
                  isRotatedLandscape
                    ? {
                        width: `${landscapeLayout.stageWidthPx}px`,
                        height: `${landscapeLayout.stageHeightPx}px`,
                        transform: landscapeLayout.rotateDeg ? `rotate(${landscapeLayout.rotateDeg}deg)` : undefined,
                        transformOrigin: 'center center',
                        flexShrink: 0,
                      }
                    : undefined
                }
                className={
                  isRotatedLandscape
                    ? 'relative bg-black flex items-center justify-center'
                    : activeVideo.isShort
                    ? 'w-full max-w-[360px] aspect-[9/16]'
                    : 'w-full aspect-video'
                }
              >
                {useOfflinePlayback && offlinePlayerUrl ? (
                  <video
                    ref={offlineVideoRef}
                    key={`offline-${activeVideo.videoId}`}
                    data-testid="watch-offline-video-player"
                    src={offlinePlayerUrl}
                    controls
                    autoPlay
                    playsInline
                    preload="auto"
                    style={{ transform: 'translateZ(0)' }}
                    onPlay={(e) => {
                      setIsPlayerPlaying(true);
                      setVideoEnded(false);
                      enforceHtml5RateNow(e.currentTarget, speedRef.current);
                    }}
                    onPlaying={(e) => {
                      enforceHtml5RateNow(e.currentTarget, speedRef.current);
                    }}
                    onCanPlay={(e) => {
                      enforceHtml5RateNow(e.currentTarget, speedRef.current);
                    }}
                    onRateChange={(e) => {
                      if (!programmaticHtml5RateRef.current) {
                        enforceHtml5RateNow(e.currentTarget, speedRef.current);
                      }
                    }}
                    onPause={() => setIsPlayerPlaying(false)}
                    onEnded={() => setVideoEnded(true)}
                    onTimeUpdate={(e) => {
                      const vid = e.currentTarget;
                      playerTimeRef.current = vid.currentTime || 0;
                      if (Number.isFinite(vid.duration) && vid.duration > 0) {
                        playerDurationRef.current = vid.duration;
                      }
                      const now = Date.now();
                      if (now - lastUiTimeSyncMsRef.current >= 700) {
                        lastUiTimeSyncMsRef.current = now;
                        setPlaybackTimeSec(vid.currentTime || 0);
                        if (Number.isFinite(vid.duration) && vid.duration > 0) {
                          setPlaybackDurationSec(vid.duration);
                        }
                      }
                    }}
                    onLoadedMetadata={() => {
                      if (offlineVideoRef.current) {
                        if (Number.isFinite(offlineVideoRef.current.duration) && offlineVideoRef.current.duration > 0) {
                          playerDurationRef.current = offlineVideoRef.current.duration;
                          setPlaybackDurationSec(offlineVideoRef.current.duration);
                        }
                        if (pendingSeekTimeRef.current !== null && pendingSeekTimeRef.current > 0.4) {
                          const target = pendingSeekTimeRef.current;
                          pendingSeekTimeRef.current = null;
                          try {
                            offlineVideoRef.current.currentTime = target;
                          } catch {}
                        }
                        enforceHtml5RateNow(offlineVideoRef.current, speedRef.current);
                      }
                    }}
                    onError={(e) => {
                      const mediaErr = e.currentTarget.error;
                      if (mediaErr && mediaErr.code === 1) return;
                      setIsPlayerPlaying(false);
                      if (effectiveOnline && activeVideo) {
                        setUseOfflinePlayback(false);
                        onShowToast?.('Offline copy could not play — switching back to normal online player.', 'info');
                      } else {
                        onShowToast?.('Saved video could not play on this device. Please re-download when online.', 'error');
                      }
                    }}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : !effectiveOnline ? (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-3 bg-zinc-950 text-white">
                    <i className="fa-solid fa-wifi text-3xl text-amber-400"></i>
                    <p className="text-sm font-bold">You are offline</p>
                    <p className="text-xs text-zinc-400 max-w-sm">
                      This video hasn&apos;t been downloaded yet. Open your Downloads library to play saved videos offline.
                    </p>
                    <button
                      type="button"
                      onClick={() => setViewMode('downloads')}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Go to Downloads ({offlineVideos.length})
                    </button>
                  </div>
                ) : (
                  <div className="relative w-full h-full bg-black">
                    <iframe
                      id={`nova-watch-yt-${activeVideo.videoId}`}
                      ref={iframeRef}
                      key={activeVideo.videoId}
                      src={embedSrc}
                      referrerPolicy="strict-origin-when-cross-origin"
                      onLoad={() => {
                        ytConnectedRef.current = false;
                        confirmedYtRateRef.current = null;
                        setConfirmedYtRate(null);
                        lastRateSyncSentAtRef.current = 0;
                        initYouTubeListening();
                        if (pendingSeekTimeRef.current !== null && pendingSeekTimeRef.current > 0.4) {
                          const target = pendingSeekTimeRef.current;
                          pendingSeekTimeRef.current = null;
                          setTimeout(() => sendYouTubeCommand('seekTo', [target, true]), 250);
                        }
                        syncNativeRateToPlayer(speedRef.current, speedRef.current > 0, true);
                      }}
                      onError={() => {
                        setEmbedRestricted(true);
                      }}
                      title={activeVideo.title}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                      className="w-full h-full border-0"
                    />
                  </div>
                )}

                {/* YouTube-Style End-of-Video "Hide" Pill when YouTube end-screen cards appear near video end */}
                {endScreenState.showYouTubeHidePill && (
                  <button
                    type="button"
                    data-testid="watch-hide-endscreen-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleHideEndCards();
                    }}
                    className="absolute top-3 right-3 z-30 px-3 py-1.5 rounded-full bg-black/85 hover:bg-black border border-white/25 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg cursor-pointer transition-colors"
                    title="Hide end-of-video suggestion popups (like YouTube Hide)"
                  >
                    <i className="fa-regular fa-eye-slash text-[11px]"></i>
                    <span>Hide</span>
                  </button>
                )}

                {/* Subtle Restore Chip when user hid end-of-video popups */}
                {endScreenState.showRestoreChip && (
                  <button
                    type="button"
                    data-testid="watch-show-endscreen-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHideEndCards(false);
                    }}
                    className="absolute top-3 right-3 z-30 px-2.5 py-1 rounded-full bg-black/75 hover:bg-black border border-white/20 text-white/90 text-[11px] font-semibold flex items-center gap-1.5 shadow cursor-pointer transition-colors"
                    title="Show end-of-video suggestions again"
                  >
                    <i className="fa-regular fa-eye text-[10px]"></i>
                    <span>Show</span>
                  </button>
                )}

                {/* Collapsible NOVA Up-Next End-of-Video Popup (Native/Offline Player) with YouTube-style Hide button */}
                {endScreenState.showNativeEndPopup && endScreenNextVideos.length > 0 && (
                  <div
                    data-testid="watch-endscreen-popup"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-14 right-3 left-3 sm:left-auto sm:w-[340px] z-30 rounded-2xl bg-black/90 border border-white/20 p-3 text-white shadow-2xl space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                        <i className="fa-solid fa-forward-step text-red-500 text-[10px]"></i>
                        <span>{videoEnded ? 'Up Next' : 'Ending Soon · Up Next'}</span>
                      </span>
                      <button
                        type="button"
                        data-testid="watch-hide-endscreen-btn"
                        onClick={handleHideEndCards}
                        className="px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                        title="Hide end-screen cards"
                      >
                        <i className="fa-regular fa-eye-slash text-[10px]"></i>
                        <span>Hide</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {endScreenNextVideos.map((nextVid) => (
                        <button
                          key={nextVid.videoId}
                          type="button"
                          onClick={() => openVideoInPlayer(nextVid)}
                          className="text-left group/card rounded-xl overflow-hidden bg-white/10 hover:bg-white/15 border border-white/10 transition-colors cursor-pointer"
                        >
                          <div className="relative aspect-video bg-zinc-900">
                            <img
                              src={nextVid.thumb || `https://i.ytimg.com/vi/${nextVid.videoId}/mqdefault.jpg`}
                              alt={nextVid.title}
                              className="w-full h-full object-cover"
                            />
                            {nextVid.lengthText && (
                              <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/80 text-[9px] font-mono font-bold text-white">
                                {nextVid.lengthText}
                              </span>
                            )}
                          </div>
                          <p className="p-1.5 text-[10px] font-semibold text-white line-clamp-2 leading-snug">
                            {nextVid.title}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Compact Top-Center Landscape Pill — opaque bg-black/85 for zero GPU blur lag over video */}
                {isRotatedLandscape && (
                  <div
                    data-testid="watch-landscape-hud"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5"
                  >
                    {showRotateHud ? (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/85 border border-white/15 text-white shadow-lg">
                        <span
                          data-testid="watch-landscape-speed-pill"
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums whitespace-nowrap ${
                            speedHudDisplay.isRateSyncing ? 'bg-amber-600' : 'bg-red-600'
                          }`}
                        >
                          {speedHudDisplay.pillLabel}
                        </span>
                        <button
                          type="button"
                          data-testid="watch-landscape-hide-cards-btn"
                          onClick={handleToggleEndCardsVisibility}
                          className={`px-2 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                            hideEndCards
                              ? 'bg-emerald-600 text-white'
                              : 'bg-white/15 hover:bg-white/25 text-white'
                          }`}
                          title="Hide or show end-of-video popup cards"
                        >
                          <i className={`fa-regular ${hideEndCards ? 'fa-eye' : 'fa-eye-slash'} text-[10px]`}></i>
                          <span>{hideEndCards ? 'Show' : 'Hide'}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="watch-flip-90-btn"
                          onClick={() =>
                            setManualRotate90((prev) =>
                              prev === undefined ? landscapeLayout.rotateDeg === 0 : !prev
                            )
                          }
                          className="px-2 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          title="Rotate 90 degrees"
                        >
                          <i className="fa-solid fa-rotate-right text-[10px]"></i>
                          <span>90°</span>
                        </button>
                        <button
                          type="button"
                          data-testid="watch-exit-rotate-btn"
                          onClick={() => exitLandscapeMode(true)}
                          className="px-2.5 py-1 rounded-full bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          title="Exit Landscape"
                        >
                          <i className="fa-solid fa-compress text-[10px]"></i>
                          <span>Exit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRotateHud(false)}
                          aria-label="Minimize landscape controls"
                          title="Hide bar"
                          className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-chevron-up text-[9px]"></i>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowRotateHud(true)}
                        aria-label="Show landscape controls"
                        className="px-3 py-0.5 rounded-full bg-black/80 hover:bg-black border border-white/15 text-white/90 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <i className="fa-solid fa-chevron-down text-[8px]"></i>
                        <span>Controls</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {useOfflinePlayback && offlinePlayerUrl ? (
                <div
                  data-testid="watch-playing-offline-badge"
                  className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-emerald-600/95 text-white text-[11px] font-bold flex items-center gap-1.5 shadow-lg pointer-events-none"
                >
                  <i className="fa-solid fa-circle-check text-[10px]"></i>
                  <span>
                    Offline Mode{offlinePlayerMeta ? ` · ${formatOfflineFileSize(offlinePlayerMeta.sizeBytes)}` : ''}
                  </span>
                </div>
              ) : null}
            </div>

            {embedRestricted && (
              <div
                data-testid="watch-embed-recovery"
                className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <p className="text-xs text-amber-700 dark:text-amber-300 font-medium">
                  This uploader restricted direct embed. Play inside NOVA Web Viewer, download offline, or skip to next video.
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleTryNextEmbeddable}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Play Next Video
                  </button>
                  {onOpenInAppUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenInAppUrl(`https://www.youtube.com/watch?v=${activeVideo.videoId}`, activeVideo.title)
                      }
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <span>Open In-App Browser</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 0.0x - 4.0x Playback Speed Controller */}
            <div
              ref={speedControlsRef}
              data-testid="watch-speed-controls"
              data-playback-rate={playbackSpeed}
              data-engine-mode={speedStatus.mode}
              data-smooth-engine="drift-anchored"
              data-player-playing={isPlayerPlaying ? 'true' : 'false'}
              data-turbo-seeks={turboSeekCountRef.current}
              className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <i className="fa-solid fa-gauge-high text-red-500 text-sm"></i>
                  <span className="text-xs font-bold text-zinc-900 dark:text-white">
                    Playback Speed (0.0x &ndash; 4.0x Smooth Sync)
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    data-testid="watch-hide-endcards-toggle"
                    onClick={handleToggleEndCardsVisibility}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      hideEndCards
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950'
                        : 'bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200'
                    }`}
                    title="Hide or show end-of-video suggestion popup cards (like YouTube Hide)"
                  >
                    <i className={`fa-regular ${hideEndCards ? 'fa-eye' : 'fa-eye-slash'} text-[10px]`}></i>
                    <span>{hideEndCards ? 'End Cards Hidden' : 'Hide End Popups'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="watch-rotate-btn"
                    onClick={handleToggleRotateLandscape}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      isRotatedLandscape
                        ? 'bg-red-600 text-white'
                        : 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 hover:opacity-90'
                    }`}
                    title="Rotate video to fill full landscape screen"
                  >
                    <i className="fa-solid fa-mobile-screen-button rotate-90 text-[10px]"></i>
                    <span>{isRotatedLandscape ? 'Exit Landscape' : 'Rotate Landscape'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="watch-autorotate-toggle"
                    onClick={async () => {
                      const next = !autoRotateEnabled;
                      if (next) {
                        dismissedAutoLandscapeRef.current = false;
                        // iOS 13+ requires sensor permission request inside a user click gesture
                        try {
                          const dm = (window as any).DeviceMotionEvent;
                          if (dm && typeof dm.requestPermission === 'function') {
                            await dm.requestPermission().catch(() => {});
                          }
                          const dor = (window as any).DeviceOrientationEvent;
                          if (dor && typeof dor.requestPermission === 'function') {
                            await dor.requestPermission().catch(() => {});
                          }
                        } catch {}
                      } else {
                        tiltLandscapeSideRef.current = null;
                        setTiltLandscapeSide(null);
                      }
                      setAutoRotateEnabled(next);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      autoRotateEnabled
                        ? 'bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                    }`}
                    title="Automatically switch to fullscreen landscape when you rotate your phone"
                  >
                    <i className="fa-solid fa-arrows-rotate text-[10px]"></i>
                    <span>{autoRotateEnabled ? 'Auto-Rotate On' : 'Auto-Rotate Off'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="watch-fullscreen-btn"
                    onClick={handleToggleNativeFullscreen}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    title="Toggle native fullscreen"
                  >
                    <i className={`fa-solid ${isNativeFullscreen ? 'fa-compress' : 'fa-expand'} text-[10px]`}></i>
                    <span>{isNativeFullscreen ? 'Exit Full' : 'Full Screen'}</span>
                  </button>
                  {onFloatMiniPlayer && (
                    <button
                      type="button"
                      data-testid="watch-pip-float-btn"
                      onClick={() => handleFloatMiniPlayerNow(false)}
                      className="px-2.5 py-1.5 rounded-lg bg-purple-600/15 hover:bg-purple-600/25 text-purple-600 dark:text-purple-400 border border-purple-500/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                      title="Float movable & resizable mini-player while browsing NOVA"
                    >
                      <i className="fa-solid fa-window-restore text-[10px]"></i>
                      <span>Float Mini</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="watch-pip-os-btn"
                    onClick={() => handleFloatMiniPlayerNow(true)}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    title="Pop out Picture-in-Picture window when leaving the app"
                  >
                    <i className="fa-solid fa-clone text-[10px]"></i>
                    <span>Pop Out PiP</span>
                  </button>
                  {playbackSpeed > 2.0 && (
                    <button
                      type="button"
                      data-testid="watch-turbo-mute-toggle"
                      onClick={() => {
                        const next = !muteAbove2x;
                        muteAbove2xRef.current = next;
                        setMuteAbove2x(next);
                        syncMuteForSpeed(speedRef.current, next, true);
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                        muteAbove2x
                          ? 'bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      <i className={`fa-solid ${muteAbove2x ? 'fa-volume-xmark' : 'fa-volume-high'} text-[10px]`}></i>
                      <span>{muteAbove2x ? 'Silent >2x' : 'Audio On'}</span>
                    </button>
                  )}
                  <span
                    data-testid="watch-speed-badge"
                    className={`text-xs font-extrabold tabular-nums ${
                      speedStatus.mode === 'paused'
                        ? 'text-amber-600 dark:text-amber-400'
                        : speedStatus.mode === 'turbo'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {speedStatus.label}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono text-zinc-400">0.0x</span>
                <input
                  type="range"
                  min={0}
                  max={4}
                  step={0.05}
                  value={playbackSpeed}
                  aria-label="YouTube Playback Speed"
                  data-testid="watch-speed-slider"
                  onChange={(e) => applyWatchSpeed(parseFloat(e.target.value))}
                  className="flex-1 accent-red-600 cursor-pointer"
                />
                <span className="text-[11px] font-mono text-zinc-400">4.0x</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SPEED_PRESETS.map((preset) => {
                  const isSelected = Math.abs(playbackSpeed - preset) < 0.03;
                  return (
                    <button
                      key={preset}
                      type="button"
                      data-testid={`watch-speed-preset-${preset}`}
                      onClick={() => applyWatchSpeed(preset)}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold tabular-nums transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-red-600 text-white'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {preset === 0 ? '0.0x Pause' : `${preset}x`}
                    </button>
                  );
                })}
              </div>

              {(speedHudDisplay.explanationText || speedHudDisplay.isRateSyncing) && (
                <div
                  data-testid="watch-speed-sync-banner"
                  className="rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[11px] font-bold text-zinc-900 dark:text-zinc-100">
                      {speedHudDisplay.detailBadge}
                    </p>
                    {speedHudDisplay.explanationText && (
                      <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 leading-snug">
                        {speedHudDisplay.explanationText}
                      </p>
                    )}
                  </div>
                  {playbackSpeed > 2.0 && !useOfflinePlayback && (
                    <button
                      type="button"
                      data-testid="watch-speed-offline-upgrade-btn"
                      onClick={() => {
                        if (isActiveDownloaded) {
                          const liveSec = playerTimeRef.current || lastConfirmedYtTimeRef.current || playbackTimeSec;
                          if (liveSec > 0.4) {
                            pendingSeekTimeRef.current = liveSec;
                          }
                          loadOfflineBlobForVideo(activeVideo.videoId).then((ok) => {
                            if (ok) {
                              setUseOfflinePlayback(true);
                              onShowToast?.(`Switched to native smooth ${playbackSpeed}x offline player`, 'success');
                            }
                          });
                        } else {
                          openDownloadQualityPrompt(activeVideo, 'offline');
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                    >
                      <i className={`fa-solid ${isActiveDownloaded ? 'fa-bolt' : 'fa-download'} text-[10px]`}></i>
                      <span>
                        {isActiveDownloaded
                          ? `Use Offline ${playbackSpeed}x`
                          : `Download for Smooth ${playbackSpeed}x`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-4">
              <h1 className="text-base sm:text-xl font-bold font-display text-zinc-950 dark:text-white leading-snug">
                {activeVideo.title}
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 tabular-nums">
                {activeVideo.viewCountText} &middot; {activeVideo.publishedTimeText}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3 mt-3.5 pt-3.5 border-t border-zinc-100 dark:border-zinc-800">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    data-testid="watch-player-channel-btn"
                    onClick={() =>
                      openChannelProfile({
                        url: activeVideo.channelUrl,
                        channelId: activeVideo.channelId,
                        q: activeVideo.channel
                      })
                    }
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
                  >
                    <div className="w-10 h-10 rounded-full bg-red-600/15 group-hover:bg-red-600/25 text-red-500 border border-red-500/25 flex items-center justify-center font-display font-bold text-sm flex-shrink-0 transition-colors">
                      {(activeVideo.channel || 'Y').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-zinc-950 dark:text-white group-hover:text-red-500 transition-colors truncate">
                        {activeVideo.channel}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        View Channel Videos &amp; Subscribers
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSubscribedChannels((prev) => ({
                        ...prev,
                        [activeVideo.channel]: !isSubscribed
                      }))
                    }
                    className={`min-h-[38px] ml-1 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                      isSubscribed
                        ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                        : 'bg-red-600 hover:bg-red-700 text-white'
                    }`}
                  >
                    {isSubscribed ? 'Subscribed' : 'Subscribe'}
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    data-testid="watch-player-download-btn"
                    onClick={() => {
                      if (activeDownloadProgress !== undefined) {
                        handleCancelDownload(activeVideo.videoId, activeVideo.title);
                      } else if (isActiveDownloaded) {
                        if (useOfflinePlayback && effectiveOnline) {
                          const liveSec = offlineVideoRef.current?.currentTime || playerTimeRef.current || playbackTimeSec;
                          if (liveSec > 0.4) {
                            pendingSeekTimeRef.current = liveSec;
                          }
                          setUseOfflinePlayback(false);
                          revokeActiveOfflineUrl();
                        } else {
                          const liveSec = playerTimeRef.current || lastConfirmedYtTimeRef.current || playbackTimeSec;
                          if (liveSec > 0.4) {
                            pendingSeekTimeRef.current = liveSec;
                          }
                          loadOfflineBlobForVideo(activeVideo.videoId).then((ok) => {
                            if (ok) setUseOfflinePlayback(true);
                          });
                        }
                      } else {
                        openDownloadQualityPrompt(activeVideo, 'offline');
                      }
                    }}
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                      activeDownloadProgress !== undefined
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25'
                        : isActiveDownloaded
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 hover:opacity-90'
                    }`}
                  >
                    <i
                      className={`fa-solid ${
                        activeDownloadProgress !== undefined
                          ? 'fa-spinner fa-spin'
                          : isActiveDownloaded
                          ? useOfflinePlayback
                            ? 'fa-tower-broadcast'
                            : 'fa-circle-play'
                          : 'fa-download'
                      } text-xs`}
                    ></i>
                    <span>
                      {activeDownloadProgress !== undefined
                        ? `Downloading ${activeDownloadProgress}%`
                        : isActiveDownloaded
                        ? useOfflinePlayback && effectiveOnline
                          ? 'Switch to Online'
                          : 'Play Offline Copy'
                        : 'Download Offline'}
                    </span>
                  </button>

                  {activeDownloadProgress !== undefined && (
                    <button
                      type="button"
                      data-testid="watch-player-cancel-download-btn"
                      onClick={() => handleCancelDownload(activeVideo.videoId, activeVideo.title)}
                      className="min-h-[38px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <i className="fa-solid fa-xmark text-xs"></i>
                      <span>Stop Download</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="watch-player-export-btn"
                    onClick={() =>
                      isActiveExporting
                        ? handleCancelDownload(activeVideo.videoId, activeVideo.title)
                        : openDownloadQualityPrompt(activeVideo, 'export')
                    }
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isActiveExporting
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200'
                    }`}
                  >
                    <i className={`fa-solid ${isActiveExporting ? 'fa-xmark' : 'fa-file-arrow-down'} text-xs`}></i>
                    <span>{isActiveExporting ? 'Cancel Save' : 'Save .mp4'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setLikedIds((prev) => ({
                        ...prev,
                        [activeVideo.videoId]: !isLiked
                      }))
                    }
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isLiked
                        ? 'bg-red-600 text-white'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    <i className="fa-solid fa-thumbs-up text-xs"></i>
                    <span>{isLiked ? 'Liked' : 'Like'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleShareYouTubeLink}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-share text-xs"></i>
                    <span>{shareCopied ? 'Copied!' : 'Copy Link'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* YouTube Up Next Queue (hidden during fullscreen landscape so background doesn't re-paint behind video) */}
          <div className={isRotatedLandscape ? 'hidden' : 'bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-3.5 space-y-2.5 h-fit'}>
            <div className="flex items-center justify-between px-1 pb-1 border-b border-zinc-100 dark:border-zinc-800">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
                <i className={`fa-solid ${effectiveOnline ? 'fa-play' : 'fa-cloud-arrow-down'} text-red-500 text-xs`}></i>
                <span>{effectiveOnline ? 'Up Next' : 'Offline Library'}</span>
              </h3>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                {effectiveOnline ? `${queueVideos.length} videos` : `${offlineVideos.length} saved`}
              </span>
            </div>

            {loading && effectiveOnline ? (
              <div className="py-10 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
                <i className="fa-solid fa-circle-notch fa-spin text-lg text-red-500"></i>
                <span>Loading YouTube queue...</span>
              </div>
            ) : (
              <div className="space-y-2 max-h-[580px] overflow-y-auto pr-0.5">
                {(effectiveOnline ? queueVideos : offlineVideos.map(toYouTubeVideoItem)).map((item) => {
                  const isCurrent = item.videoId === activeVideo.videoId;
                  return (
                    <button
                      key={`${item.videoId}-${item.isShort ? 's' : 'v'}`}
                      type="button"
                      onClick={() => openVideoInPlayer(item, !effectiveOnline)}
                      className={`w-full text-left flex gap-2.5 p-2 rounded-xl transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-red-500/10 border border-red-500/30'
                          : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/70 border border-transparent'
                      }`}
                    >
                      <div className="relative w-32 aspect-video rounded-lg overflow-hidden bg-zinc-900 flex-shrink-0">
                        <img
                          src={item.thumb || `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          onError={(e) => handleThumbError(e, item.videoId)}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-white text-[9px] font-mono font-semibold tabular-nums">
                          {isCurrent ? 'Playing' : item.lengthText || 'Offline'}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-xs font-semibold line-clamp-2 text-zinc-900 dark:text-zinc-100 leading-snug">
                          {item.title}
                        </h4>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 truncate">
                          {item.channel}
                        </p>
                        <p className="text-[10px] text-zinc-400 tabular-nums truncate">
                          {offlineVideoIdSet.has(item.videoId) ? 'Saved Offline' : item.viewCountText}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 4: OFFLINE DOWNLOADS LIBRARY (Accessible even when completely offline) */}
      {viewMode === 'downloads' && (
        <div data-testid="watch-downloads-view" className="space-y-5">
          <div className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-cloud-arrow-down text-emerald-500"></i>
                <h3 className="font-display font-bold text-base sm:text-lg text-zinc-950 dark:text-white">
                  Offline Video Downloads
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold tabular-nums">
                  {offlineSummary.count} {offlineSummary.count === 1 ? 'video' : 'videos'} &middot; {offlineSummary.formattedSize}
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Videos saved here stay cached in your device browser storage and play smoothly even with zero internet.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
                <input
                  type="text"
                  aria-label="Filter downloaded videos"
                  value={offlineQuery}
                  onChange={(e) => setOfflineQuery(e.target.value)}
                  placeholder="Search downloads..."
                  className="min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-xl bg-zinc-100 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
                />
              </div>
              {offlineVideos.length > 1 && (
                <button
                  type="button"
                  data-testid="watch-offline-clear-all"
                  onClick={handleClearAllOffline}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-semibold cursor-pointer transition-colors"
                >
                  Clear All
                </button>
              )}
            </div>
          </div>

          {!offlineLoaded ? (
            <div className="py-16 text-center text-xs text-zinc-500 flex flex-col items-center gap-2">
              <i className="fa-solid fa-circle-notch fa-spin text-xl text-emerald-500"></i>
              <span>Loading offline library...</span>
            </div>
          ) : filteredOfflineVideos.length === 0 ? (
            <div
              data-testid="watch-downloads-empty"
              className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 py-14 px-6 text-center space-y-3"
            >
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/12 text-emerald-500 flex items-center justify-center text-2xl">
                <i className="fa-solid fa-download"></i>
              </div>
              <h4 className="font-display font-bold text-base text-zinc-950 dark:text-white">
                {offlineVideos.length === 0 ? 'No downloaded videos yet' : 'No matching offline videos'}
              </h4>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                {offlineVideos.length === 0
                  ? 'Tap Download on any video or Short in NOVA Watch to save it to your device so you can watch anytime, even offline.'
                  : 'Try another search term or clear your filter.'}
              </p>
              {effectiveOnline && offlineVideos.length === 0 && (
                <button
                  type="button"
                  onClick={handleResetToHome}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Browse Videos to Download
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredOfflineVideos.map((meta) => (
                <div
                  key={meta.videoId}
                  data-testid={`watch-offline-card-${meta.videoId}`}
                  className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-3 flex flex-col gap-3 shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => openVideoInPlayer(toYouTubeVideoItem(meta), true)}
                    className="relative w-full aspect-video rounded-xl overflow-hidden bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 cursor-pointer group text-left"
                  >
                    {meta.thumbDataUrl ? (
                      <img
                        src={meta.thumbDataUrl}
                        alt={meta.title}
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-zinc-900 to-zinc-800 text-zinc-400 gap-1.5">
                        <i className="fa-solid fa-film text-2xl text-emerald-500"></i>
                        <span className="text-[11px] font-semibold">Saved Offline MP4</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="w-11 h-11 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-lg">
                        <i className="fa-solid fa-play text-sm ml-0.5"></i>
                      </span>
                    </div>
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-emerald-600/95 text-white text-[10px] font-bold flex items-center gap-1">
                      <i className="fa-solid fa-circle-check text-[9px]"></i>
                      <span>Offline Ready</span>
                    </span>
                    <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/85 text-white text-[10px] font-mono font-semibold tabular-nums">
                      {meta.quality ? `${meta.quality} · ` : ''}
                      {formatOfflineFileSize(meta.sizeBytes)}
                    </span>
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <h4 className="text-sm font-bold text-zinc-950 dark:text-white line-clamp-2 leading-snug">
                      {meta.title}
                    </h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate tabular-nums">
                      {meta.channel} &middot;{' '}
                      {meta.durationSeconds && meta.durationSeconds > 0
                        ? `${Math.floor(meta.durationSeconds / 60)}:${String(Math.round(meta.durationSeconds % 60)).padStart(2, '0')}`
                        : meta.isShort
                        ? 'Shorts'
                        : meta.lengthText || 'MP4'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
                    <button
                      type="button"
                      data-testid={`watch-offline-play-${meta.videoId}`}
                      onClick={() => openVideoInPlayer(toYouTubeVideoItem(meta), true)}
                      className="flex-1 min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-play text-[11px]"></i>
                      <span>Play Offline</span>
                    </button>
                    {effectiveOnline && !isVerifiedOfflineWatchRecord(meta) && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadingMap[meta.videoId] !== undefined
                            ? handleCancelDownload(meta.videoId, meta.title)
                            : handleDownloadVideo(
                                toYouTubeVideoItem(meta),
                                true,
                                meta.quality || selectedDownloadQuality
                              )
                        }
                        aria-label={
                          downloadingMap[meta.videoId] !== undefined
                            ? `Stop download ${meta.title}`
                            : `Upgrade full song ${meta.title}`
                        }
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                          downloadingMap[meta.videoId] !== undefined
                            ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-500'
                            : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-500'
                        }`}
                      >
                        <i className={`fa-solid ${downloadingMap[meta.videoId] !== undefined ? 'fa-xmark' : 'fa-arrows-rotate'} text-xs`}></i>
                        <span>{downloadingMap[meta.videoId] !== undefined ? `${downloadingMap[meta.videoId]}% · Stop` : 'Full'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`watch-offline-export-${meta.videoId}`}
                      onClick={() =>
                        exportingMap[meta.videoId]
                          ? handleCancelDownload(meta.videoId, meta.title)
                          : handleExportVideoFile(meta)
                      }
                      aria-label={exportingMap[meta.videoId] ? `Cancel MP4 export ${meta.title}` : `Save MP4 ${meta.title}`}
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                        exportingMap[meta.videoId]
                          ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-500'
                          : 'bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200'
                      }`}
                    >
                      <i className={`fa-solid ${exportingMap[meta.videoId] ? 'fa-xmark' : 'fa-file-arrow-down'} text-xs`}></i>
                      <span>{exportingMap[meta.videoId] ? 'Cancel' : '.mp4'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`watch-offline-delete-${meta.videoId}`}
                      onClick={() => handleDeleteOfflineVideo(meta.videoId)}
                      aria-label={`Delete offline video ${meta.title}`}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-semibold cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-trash text-xs"></i>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* DOWNLOAD QUALITY PICKER MODAL */}
      {qualityPromptTarget && (
        <div
          data-testid="watch-quality-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="watch-quality-modal-title"
          onClick={() => setQualityPromptTarget(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setQualityPromptTarget(null);
            }
          }}
          className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
          >
            <div className="flex items-start gap-3 p-4 border-b border-zinc-200/80 dark:border-zinc-800">
              <div className="w-20 aspect-video rounded-lg overflow-hidden bg-zinc-900 flex-shrink-0">
                <img
                  src={
                    qualityPromptTarget.item.thumb ||
                    `https://i.ytimg.com/vi/${qualityPromptTarget.item.videoId}/mqdefault.jpg`
                  }
                  alt={qualityPromptTarget.item.title}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="watch-quality-modal-title"
                  className="font-display font-bold text-sm sm:text-base text-zinc-950 dark:text-white leading-tight"
                >
                  Choose Download Quality
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-300 line-clamp-2 mt-1">
                  {qualityPromptTarget.item.title}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close quality picker"
                onClick={() => setQualityPromptTarget(null)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <div className="p-3.5 space-y-2">
              {WATCH_DOWNLOAD_QUALITY_OPTIONS.map((opt) => {
                const isSelected = selectedDownloadQuality === opt.id;
                const estSize = estimateWatchDownloadSizeLabel(
                  qualityPromptTarget.item.lengthText,
                  opt.id
                );
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`watch-quality-option-${opt.id}`}
                    onClick={() => setSelectedDownloadQuality(opt.id)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-red-500/10 border-red-500 text-zinc-950 dark:text-white'
                        : 'bg-zinc-50 dark:bg-[#191B22] border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${
                          isSelected ? 'border-red-500' : 'border-zinc-400 dark:border-zinc-600'
                        }`}
                      >
                        {isSelected && <span className="w-2 h-2 rounded-full bg-red-500" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold">{opt.label}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              opt.id === '720p'
                                ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                : opt.id === '1080p'
                                ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                            }`}
                          >
                            {opt.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                          {opt.description}
                        </p>
                      </div>
                    </div>
                    {estSize && (
                      <span className="text-xs font-mono font-semibold text-zinc-600 dark:text-zinc-300 tabular-nums flex-shrink-0">
                        {estSize}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2.5 px-4 py-3 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0e1015]">
              <button
                type="button"
                data-testid="watch-quality-cancel-btn"
                onClick={() => setQualityPromptTarget(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="watch-quality-confirm-btn"
                onClick={() => confirmDownloadQualityPrompt(selectedDownloadQuality)}
                className="min-h-[38px] px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-download text-[11px]"></i>
                <span>
                  {qualityPromptTarget.mode === 'export'
                    ? `Save .mp4 (${selectedDownloadQuality})`
                    : `Download (${selectedDownloadQuality})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
