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
  clampNativeVideoSpeed,
  clampWatchPlaybackSpeed,
  WatchDownloadQuality,
  WATCH_DOWNLOAD_QUALITY_OPTIONS,
  computeSmoothTurboCadence,
  computeWatchAudioGainConfig,
  computeWatchGestureLevel,
  computeWatchHybridSpeedPlan,
  computeWatchLandscapeLayout,
  detectPhoneLandscapeTilt,
  detectWatchActualQualityLabel,
  estimateWatchDownloadSizeLabel,
  extractYouTubeChannelIdentifier,
  extractYouTubeVideoId,
  getWatchSpeedEngineStatus,
  getWatchSpeedHudDisplay,
  isPhysicalPhoneLandscape,
  isTurboSeekSettled,
  mapWatchBrightnessPercentToVisualStyle,
  mapWatchSwipeDeltasToVisualAxes,
  normalizeWatchDownloadQuality,
  parseWatchLengthToSeconds,
  rankWatchRecommendations,
  resolveWatchAutoLandscapeState,
  resolveWatchSwipeGestureSide,
  shouldEnforceHtml5PlaybackRate,
  shouldReapplyWatchNativeRate,
  shouldSyncYouTubeNativeRate,
  splitWatchVideosAndShorts,
  type PhoneLandscapeTiltSide,
  type WatchLandscapeTrigger
} from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import {
  clearAllOfflineWatchVideos,
  computeOfflineStorageSummary,
  deleteOfflineWatchVideo,
  filterOfflineWatchVideos,
  formatOfflineFileSize,
  getOfflineWatchVideoRecord,
  isVerifiedOfflineWatchRecord,
  mergeOfflineWatchRecord,
  OfflineWatchVideoMeta,
  purgeUnverifiedOfflineWatchVideos,
  toYouTubeVideoItem
} from '../utils/watchOffline.ts';
import {
  cancelWatchDownloadJob,
  getWatchDownloadSnapshot,
  isWatchDownloadActive,
  registerWatchDownloadToast,
  startWatchExportDownload,
  startWatchOfflineDownload,
  subscribeWatchDownloads,
  subscribeWatchSavedOffline,
  summarizeActiveWatchDownloads,
  type WatchDownloadSnapshot
} from '../utils/watchDownloadManager.ts';
import {
  isAllowedExternalEmbedUrl,
  isEmbedOnlyVideoId
} from '../utils/ytMusicCatalog.ts';
import { applyStudioAudioEnhancement, resumeSharedBoostAudioContext } from '../utils/webAudioBoost.ts';
import { NovaMusifyView } from './NovaMusifyView.tsx';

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

type WatchViewMode = 'home' | 'search' | 'channel' | 'player' | 'downloads' | 'musify';

const YOUTUBE_CATEGORIES = [
  { id: 'all', label: 'All', query: 'Trending India songs tech 2025' },
  { id: 'music', label: 'Music', query: 'Bollywood Punjabi latest hit songs' },
  { id: 'bollywood', label: 'Bollywood', query: 'Arijit Singh Darshan Raval hits' },
  { id: 'punjabi', label: 'Punjabi', query: 'Guru Randhawa Badshah Punjabi songs' },
  { id: 'tech', label: 'Tech', query: 'Latest smartphone technology review' },
  { id: 'gaming', label: 'Gaming', query: 'Trending gaming highlights' },
  { id: 'podcasts', label: 'Podcasts', query: 'Top Hindi English podcasts' }
];

const SPEED_PRESETS = [0, 0.25, 0.5, 1, 1.25, 1.5, 2, 2.25, 2.5, 3, 3.5, 4];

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
    title: 'Me at the zoo — Original Classic',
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
    title: 'Me at the zoo — First Classic Clip',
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

function formatWatchTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function mapQualityToYouTubeKey(q: WatchDownloadQuality): 'hd1080' | 'hd720' | 'large' | 'medium' {
  if (q === '1080p') return 'hd1080';
  if (q === '720p') return 'hd720';
  if (q === '480p') return 'large';
  return 'medium';
}

function mapYouTubeKeyToQuality(ytKey: string | undefined): WatchDownloadQuality | null {
  const k = String(ytKey || '').toLowerCase();
  if (k === 'hd1080' || k === 'hd1440' || k === 'hd2160' || k === 'highres') return '1080p';
  if (k === 'hd720') return '720p';
  if (k === 'large') return '480p';
  if (k === 'medium' || k === 'small' || k === 'tiny') return '360p';
  return null;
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
  const [isPlayerPlaying, setIsPlayerPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [playerBuffering, setPlayerBuffering] = useState<boolean>(false);
  const [streamError, setStreamError] = useState<boolean>(false);
  const [streamRetryTick, setStreamRetryTick] = useState<number>(0);
  const [playerEngine, setPlayerEngine] = useState<'native' | 'shielded'>('native');
  const [ytReloadNonce, setYtReloadNonce] = useState<number>(0);
  const [ytStartAnchorSec, setYtStartAnchorSec] = useState<number>(0);
  const [confirmedYtRate, setConfirmedYtRate] = useState<number | null>(null);
  const [muteAbove2x, setMuteAbove2x] = useState<boolean>(false);
  const [showWatchSettings, setShowWatchSettings] = useState<boolean>(false);
  const [watchSettingsPage, setWatchSettingsPage] = useState<'main' | 'speed' | 'quality'>('main');
  const [showPlayerHud, setShowPlayerHud] = useState<boolean>(true);
  const [playerBrightness, setPlayerBrightness] = useState<number>(80);
  const [playerVolume, setPlayerVolume] = useState<number>(100);
  const [gestureOverlay, setGestureOverlay] = useState<{
    type: 'brightness' | 'volume';
    value: number;
  } | null>(null);
  const [hasOpenedMusify, setHasOpenedMusify] = useState<boolean>(false);
  const [musifyExternalPauseTick, setMusifyExternalPauseTick] = useState<number>(0);
  const [streamQuality, setStreamQuality] = useState<WatchDownloadQuality>(() => {
    try {
      return normalizeWatchDownloadQuality(localStorage.getItem('nova_watch_stream_quality'), '720p');
    } catch {
      return '720p';
    }
  });
  const [actualVideoQuality, setActualVideoQuality] = useState<WatchDownloadQuality | null>(null);
  const [streamStartOffsetSec, setStreamStartOffsetSec] = useState<number>(0);
  const [backgroundPlayEnabled, setBackgroundPlayEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nova_watch_bg_pip') !== 'false';
    } catch {
      return true;
    }
  });
  const [personalizedMeta, setPersonalizedMeta] = useState<{
    personalized: boolean;
    topTopic: string | null;
  }>({ personalized: false, topTopic: null });

  // Offline Downloads & App-Wide Persistent Download Snapshot
  const [offlineVideos, setOfflineVideos] = useState<OfflineWatchVideoMeta[]>([]);
  const [offlineLoaded, setOfflineLoaded] = useState<boolean>(false);
  const [downloadSnapshot, setDownloadSnapshot] = useState<WatchDownloadSnapshot>(() =>
    getWatchDownloadSnapshot()
  );
  const downloadingMap = downloadSnapshot.downloadingMap;
  const exportingMap = downloadSnapshot.exportingMap;
  const [offlineQuery, setOfflineQuery] = useState<string>('');
  const [useOfflinePlayback, setUseOfflinePlayback] = useState<boolean>(false);
  const [playbackTimeSec, setPlaybackTimeSec] = useState<number>(0);
  const [playbackDurationSec, setPlaybackDurationSec] = useState<number>(0);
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

  const pendingSeekTimeRef = useRef<number | null>(null);
  const lastUiTimeSyncMsRef = useRef<number>(0);
  const playerStageRef = useRef<HTMLDivElement | null>(null);
  const speedControlsRef = useRef<HTMLDivElement | null>(null);
  const offlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const offlineUrlRef = useRef<string | null>(null);
  const useOfflinePlaybackRef = useRef<boolean>(false);
  const playerEngineRef = useRef<'native' | 'shielded'>('native');
  const nativeLoadedRef = useRef<boolean>(false);
  const ytConnectedRef = useRef<boolean>(false);
  const confirmedYtRateRef = useRef<number | null>(null);
  const lastYtRateSyncAtRef = useRef<number>(0);
  const ytLastSeekAtRef = useRef<number>(0);
  const ytLastSeekTargetRef = useRef<number>(0);
  const ytLastSeekOriginRef = useRef<number>(0);
  const ytBufferingCooldownUntilRef = useRef<number>(0);
  const ytTurboIdealTimeRef = useRef<number>(0);
  const ytTurboLastTickAtRef = useRef<number>(0);
  const speedRef = useRef<number>(1.0);
  const muteAbove2xRef = useRef<boolean>(false);
  const manualMuteRef = useRef<boolean>(false);
  const backgroundPlayEnabledRef = useRef<boolean>(true);
  const userPausedRef = useRef<boolean>(false);
  const playerTimeRef = useRef<number>(0);
  const playerDurationRef = useRef<number>(0);
  const streamStartOffsetRef = useRef<number>(0);
  const programmaticHtml5RateRef = useRef<boolean>(false);
  const autoRetriedStreamRef = useRef<string>('');
  const hudHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playerBrightnessRef = useRef<number>(80);
  const playerVolumeRef = useRef<number>(100);
  const suppressNextStageClickRef = useRef<boolean>(false);
  const swipeGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    rotateDeg: number;
    side: 'brightness' | 'volume';
    visualHeightPx: number;
    startValue: number;
    lockedAxis: 'pending' | 'vertical' | 'horizontal';
  } | null>(null);
  const latestSearchReqRef = useRef<number>(0);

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

  useEffect(() => {
    playerEngineRef.current = playerEngine;
  }, [playerEngine]);

  const sendYtCommand = (func: string, args: unknown[] = []) => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
    } catch {}
  };

  const sendYtListeningHandshake = () => {
    const win = ytIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      for (const evt of ['onReady', 'onStateChange', 'onPlaybackRateChange', 'onPlaybackQualityChange', 'onError']) {
        win.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: [evt] }), '*');
      }
    } catch {}
  };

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
  useBackInterceptor(showWatchSettings, () => {
    if (watchSettingsPage !== 'main') {
      setWatchSettingsPage('main');
    } else {
      setShowWatchSettings(false);
    }
  });
  useBackInterceptor(Boolean(qualityPromptTarget), () => setQualityPromptTarget(null));

  const openWatchSettingsMenu = (initialPage: 'main' | 'speed' | 'quality' = 'main') => {
    setWatchSettingsPage(initialPage);
    setShowWatchSettings(true);
    setShowPlayerHud(true);
  };

  const closeWatchSettingsMenu = () => {
    setShowWatchSettings(false);
    setWatchSettingsPage('main');
  };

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

  const applyVideoVolumeAndBoostNow = (
    vid: HTMLVideoElement | null,
    rawPercent = playerVolumeRef.current,
    effectiveMute?: boolean
  ) => {
    applyStudioAudioEnhancement(vid, rawPercent, { muted: effectiveMute });
  };

  const syncMuteForSpeed = (rawRate: number, shouldMuteAbove2x = muteAbove2xRef.current) => {
    const cfg = computeWatchAudioGainConfig(playerVolumeRef.current);
    const effectiveMute =
      manualMuteRef.current ||
      cfg.clampedPercent <= 0 ||
      (rawRate > 2.0 && shouldMuteAbove2x);
    setIsMuted(effectiveMute);
    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      sendYtCommand(effectiveMute ? 'mute' : 'unMute');
      sendYtCommand('setVolume', [cfg.ytVolumePercent]);
      return;
    }
    applyVideoVolumeAndBoostNow(offlineVideoRef.current, cfg.clampedPercent, effectiveMute);
  };

  const applyWatchVolume = (rawPercent: number) => {
    const cfg = computeWatchAudioGainConfig(rawPercent);
    playerVolumeRef.current = cfg.clampedPercent;
    setPlayerVolume(cfg.clampedPercent);
    const shouldMute = cfg.clampedPercent === 0 || (speedRef.current > 2.0 && muteAbove2xRef.current);
    manualMuteRef.current = cfg.clampedPercent === 0;
    setIsMuted(shouldMute);

    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      sendYtCommand('setVolume', [cfg.ytVolumePercent]);
      sendYtCommand(shouldMute ? 'mute' : 'unMute');
      return;
    }
    applyVideoVolumeAndBoostNow(offlineVideoRef.current, cfg.clampedPercent, shouldMute);
  };

  const showGestureOverlayHud = (type: 'brightness' | 'volume', value: number, autoHideAfterMs?: number) => {
    if (gestureHideTimerRef.current) {
      clearTimeout(gestureHideTimerRef.current);
      gestureHideTimerRef.current = null;
    }
    setGestureOverlay({ type, value });
    if (typeof autoHideAfterMs === 'number' && autoHideAfterMs > 0) {
      gestureHideTimerRef.current = setTimeout(() => {
        setGestureOverlay(null);
        gestureHideTimerRef.current = null;
      }, autoHideAfterMs);
    }
  };

  const brightnessVisual = mapWatchBrightnessPercentToVisualStyle(playerBrightness);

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
    setPlaybackSpeed(requestedRate);

    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      if (requestedRate <= 0.01) {
        userPausedRef.current = true;
        sendYtCommand('pauseVideo');
        setIsPlayerPlaying(false);
      } else {
        userPausedRef.current = false;
        const plan = computeWatchHybridSpeedPlan(requestedRate);
        lastYtRateSyncAtRef.current = Date.now();
        sendYtCommand('setPlaybackRate', [plan.ytApiRate]);
        syncMuteForSpeed(requestedRate, muteAbove2xRef.current);
        sendYtCommand('playVideo');
        setIsPlayerPlaying(true);
        ytTurboIdealTimeRef.current = playerTimeRef.current;
        ytTurboLastTickAtRef.current = Date.now();
      }
      return;
    }

    const vid = offlineVideoRef.current;
    if (!vid) return;

    try {
      if (requestedRate <= 0.01) {
        userPausedRef.current = true;
        vid.pause();
        setIsPlayerPlaying(false);
      } else {
        userPausedRef.current = false;
        enforceHtml5RateNow(vid, requestedRate);
        syncMuteForSpeed(requestedRate, muteAbove2xRef.current);
        vid.play().then(() => setIsPlayerPlaying(true)).catch(() => {});
      }
    } catch {}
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

  const pauseWatchVideoForMusify = () => {
    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      userPausedRef.current = true;
      sendYtCommand('pauseVideo');
      setIsPlayerPlaying(false);
    } else if (offlineVideoRef.current && !offlineVideoRef.current.paused) {
      userPausedRef.current = true;
      offlineVideoRef.current.pause();
      setIsPlayerPlaying(false);
    }
  };

  const openVideoInPlayer = async (item: YouTubeVideoItem, forceOffline = false) => {
    setMusifyExternalPauseTick((t) => t + 1);
    setActiveVideo(item);
    setViewMode('player');
    setStreamError(false);
    setStreamRetryTick(0);
    nativeLoadedRef.current = false;
    setPlayerEngine('native');
    playerEngineRef.current = 'native';
    ytConnectedRef.current = false;
    confirmedYtRateRef.current = null;
    setConfirmedYtRate(null);
    setYtStartAnchorSec(0);
    setYtReloadNonce(0);
    setPlayerBuffering(true);
    setShowWatchSettings(false);
    setShowPlayerHud(true);
    setPlaybackTimeSec(0);
    setPlaybackDurationSec(parseWatchLengthToSeconds(item.lengthText));
    setActualVideoQuality(null);
    setStreamStartOffsetSec(0);
    streamStartOffsetRef.current = 0;
    pendingSeekTimeRef.current = null;
    playerTimeRef.current = 0;
    playerDurationRef.current = parseWatchLengthToSeconds(item.lengthText);
    autoRetriedStreamRef.current = '';
    userPausedRef.current = speedRef.current <= 0.01;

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
    cancelWatchDownloadJob(videoId, title, onShowToast);
  };

  const openDownloadQualityPrompt = (
    item: YouTubeVideoItem,
    mode: 'offline' | 'export',
    forceRefresh = false
  ) => {
    if (!item?.videoId) return;
    if (isWatchDownloadActive(item.videoId)) {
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
    if (!effectiveOnline) {
      onShowToast?.('You are offline. Connect to download new videos.', 'error');
      return null;
    }
    const alreadySaved = offlineVideos.find((v) => v.videoId === item.videoId) || null;
    return startWatchOfflineDownload({
      item,
      quality: normalizeWatchDownloadQuality(chosenQuality, '720p'),
      forceRefresh,
      existingSaved: alreadySaved,
      onToast: onShowToast
    });
  };

  const handleExportVideoFile = async (
    item: YouTubeVideoItem | OfflineWatchVideoMeta,
    chosenQuality?: WatchDownloadQuality
  ) => {
    if (!item?.videoId) return;
    if (isWatchDownloadActive(item.videoId)) {
      handleCancelDownload(item.videoId, item.title);
      return;
    }
    const exportQuality = chosenQuality
      ? normalizeWatchDownloadQuality(chosenQuality, selectedDownloadQuality)
      : selectedDownloadQuality;
    await startWatchExportDownload({
      item,
      quality: exportQuality,
      isOnline: effectiveOnline,
      onToast: onShowToast
    });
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

  // Load saved offline videos, subscribe to app-wide download manager, and listen for connectivity
  useEffect(() => {
    let mounted = true;
    purgeUnverifiedOfflineWatchVideos().then(({ verified }) => {
      if (!mounted) return;
      setOfflineVideos(verified);
      setOfflineLoaded(true);
    });

    registerWatchDownloadToast(onShowToast || null);
    const unsubDownloads = subscribeWatchDownloads((snap) => {
      if (mounted) setDownloadSnapshot(snap);
    });
    const unsubSaved = subscribeWatchSavedOffline((savedMeta) => {
      if (!mounted) return;
      setOfflineVideos((prev) => mergeOfflineWatchRecord(prev, savedMeta));
    });

    const onOnline = () => setLocalOnline(true);
    const onOffline = () => setLocalOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      mounted = false;
      unsubDownloads();
      unsubSaved();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (hudHideTimerRef.current) {
        clearTimeout(hudHideTimerRef.current);
      }
      if (gestureHideTimerRef.current) {
        clearTimeout(gestureHideTimerRef.current);
      }
      if (offlineUrlRef.current) {
        try {
          URL.revokeObjectURL(offlineUrlRef.current);
        } catch {}
      }
    };
  }, []);

  useEffect(() => {
    registerWatchDownloadToast(onShowToast || null);
  }, [onShowToast]);

  useEffect(() => {
    backgroundPlayEnabledRef.current = backgroundPlayEnabled;
  }, [backgroundPlayEnabled]);

  useEffect(() => {
    muteAbove2xRef.current = muteAbove2x;
  }, [muteAbove2x]);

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

  useEffect(() => {
    streamStartOffsetRef.current = streamStartOffsetSec;
  }, [streamStartOffsetSec]);

  const activeStreamUrl = useMemo(() => {
    if (useOfflinePlayback && offlinePlayerUrl) {
      return offlinePlayerUrl;
    }
    if (!effectiveOnline || !activeVideo?.videoId) return '';
    if (isEmbedOnlyVideoId(activeVideo.videoId) && activeVideo.embedUrl) return '';
    const base = api.getWatchStreamUrl(activeVideo, streamQuality, streamStartOffsetSec);
    return streamRetryTick > 0
      ? `${base}${base.includes('?') ? '&' : '?'}retry=${streamRetryTick}`
      : base;
  }, [
    useOfflinePlayback,
    offlinePlayerUrl,
    effectiveOnline,
    activeVideo?.videoId,
    activeVideo?.title,
    activeVideo?.channel,
    activeVideo?.isShort,
    activeVideo?.thumb,
    streamQuality,
    streamStartOffsetSec,
    streamRetryTick
  ]);

  const handleTogglePlayPause = () => {
    resumeSharedBoostAudioContext();
    setShowPlayerHud(true);
    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      if (isPlayerPlaying) {
        userPausedRef.current = true;
        sendYtCommand('pauseVideo');
        setIsPlayerPlaying(false);
      } else {
        setMusifyExternalPauseTick((t) => t + 1);
        userPausedRef.current = false;
        if (speedRef.current <= 0.01) {
          applyWatchSpeed(1.0);
          return;
        }
        const plan = computeWatchHybridSpeedPlan(speedRef.current);
        sendYtCommand('setPlaybackRate', [plan.ytApiRate]);
        sendYtCommand('playVideo');
        setIsPlayerPlaying(true);
        ytTurboIdealTimeRef.current = playerTimeRef.current;
        ytTurboLastTickAtRef.current = Date.now();
      }
      return;
    }

    const vid = offlineVideoRef.current;
    if (!vid) return;
    if (vid.paused) {
      setMusifyExternalPauseTick((t) => t + 1);
      userPausedRef.current = false;
      if (speedRef.current <= 0.01) {
        applyWatchSpeed(1.0);
        return;
      }
      enforceHtml5RateNow(vid, speedRef.current);
      vid.play().then(() => setIsPlayerPlaying(true)).catch(() => {});
    } else {
      userPausedRef.current = true;
      vid.pause();
      setIsPlayerPlaying(false);
    }
  };

  const handleSeekToAbsolute = (targetSec: number) => {
    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      const expectedDur =
        playerDurationRef.current || parseWatchLengthToSeconds(activeVideo?.lengthText);
      const safeSec = Math.max(
        0,
        expectedDur > 0 ? Math.min(expectedDur - 0.5, targetSec) : targetSec
      );
      ytLastSeekAtRef.current = Date.now();
      ytLastSeekTargetRef.current = safeSec;
      ytLastSeekOriginRef.current = playerTimeRef.current;
      ytTurboIdealTimeRef.current = safeSec;
      ytTurboLastTickAtRef.current = Date.now();
      playerTimeRef.current = safeSec;
      setPlaybackTimeSec(safeSec);
      sendYtCommand('seekTo', [safeSec, true]);
      return;
    }

    const vid = offlineVideoRef.current;
    if (!vid) return;
    const expectedDur =
      Number.isFinite(vid.duration) && vid.duration > 0
        ? vid.duration
        : playerDurationRef.current || parseWatchLengthToSeconds(activeVideo?.lengthText);
    const safeSec = Math.max(0, expectedDur > 0 ? Math.min(expectedDur - 0.1, targetSec) : targetSec);
    const offset = streamStartOffsetRef.current;
    if (!useOfflinePlayback && !Number.isFinite(vid.duration)) {
      const localTarget = safeSec - offset;
      let canSeekBuffered = false;
      try {
        for (let i = 0; i < vid.seekable.length; i += 1) {
          if (localTarget >= vid.seekable.start(i) && localTarget <= vid.seekable.end(i)) {
            canSeekBuffered = true;
            break;
          }
        }
      } catch {}
      if (canSeekBuffered && localTarget >= 0) {
        try {
          vid.currentTime = localTarget;
          playerTimeRef.current = safeSec;
          setPlaybackTimeSec(safeSec);
        } catch {}
      } else {
        const nextAnchor = Math.floor(safeSec);
        pendingSeekTimeRef.current = null;
        streamStartOffsetRef.current = nextAnchor;
        setStreamStartOffsetSec(nextAnchor);
        setPlayerBuffering(true);
        playerTimeRef.current = nextAnchor;
        setPlaybackTimeSec(nextAnchor);
      }
      return;
    }
    try {
      vid.currentTime = safeSec;
      playerTimeRef.current = safeSec;
      setPlaybackTimeSec(safeSec);
    } catch {}
  };

  const handleSeekBy = (deltaSec: number) => {
    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      handleSeekToAbsolute((playerTimeRef.current || 0) + deltaSec);
      return;
    }
    const vid = offlineVideoRef.current;
    if (!vid) return;
    const currentAbs = streamStartOffsetRef.current + (vid.currentTime || 0);
    handleSeekToAbsolute(currentAbs + deltaSec);
  };

  const handleToggleMute = () => {
    resumeSharedBoostAudioContext();
    const next = !isMuted;
    manualMuteRef.current = next;
    setIsMuted(next);
    if (!next && playerVolumeRef.current === 0) {
      playerVolumeRef.current = 50;
      setPlayerVolume(50);
    }
    const cfg = computeWatchAudioGainConfig(playerVolumeRef.current);
    if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
      sendYtCommand(next ? 'mute' : 'unMute');
      if (!next) sendYtCommand('setVolume', [cfg.ytVolumePercent]);
      return;
    }
    applyVideoVolumeAndBoostNow(offlineVideoRef.current, cfg.clampedPercent, next);
  };

  const handleVideoStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    resumeSharedBoostAudioContext();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (showWatchSettings || streamError) return;
    if (!activeStreamUrl && !(effectiveOnline && playerEngine === 'shielded')) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, input, a, [data-no-gesture="true"]')) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const { side, visualHeightPx } = resolveWatchSwipeGestureSide({
      clientX: e.clientX,
      clientY: e.clientY,
      rect,
      rotateDeg: landscapeLayout.rotateDeg
    });

    const startValue =
      side === 'brightness'
        ? playerBrightnessRef.current
        : isMuted
        ? 0
        : playerVolumeRef.current;

    swipeGestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      rotateDeg: landscapeLayout.rotateDeg,
      side,
      visualHeightPx,
      startValue,
      lockedAxis: 'pending'
    };
  };

  const handleVideoStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = swipeGestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const { visualRightPx, visualUpPx } = mapWatchSwipeDeltasToVisualAxes({
      dxScreen: e.clientX - g.startX,
      dyScreen: e.clientY - g.startY,
      rotateDeg: g.rotateDeg
    });

    if (g.lockedAxis === 'pending') {
      const dist = Math.max(Math.abs(visualUpPx), Math.abs(visualRightPx));
      if (dist < 10) return;
      if (Math.abs(visualUpPx) >= Math.abs(visualRightPx) * 1.1) {
        g.lockedAxis = 'vertical';
        suppressNextStageClickRef.current = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
      } else {
        g.lockedAxis = 'horizontal';
        return;
      }
    }

    if (g.lockedAxis !== 'vertical') return;

    const nextValue = computeWatchGestureLevel({
      startPercent: g.startValue,
      visualUpPx,
      visualHeightPx: g.visualHeightPx,
      maxPercent: g.side === 'volume' ? 200 : 100
    });

    if (g.side === 'brightness') {
      playerBrightnessRef.current = nextValue;
      setPlayerBrightness(nextValue);
      showGestureOverlayHud('brightness', nextValue);
    } else {
      applyWatchVolume(nextValue);
      showGestureOverlayHud('volume', nextValue);
    }
  };

  const handleVideoStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = swipeGestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    swipeGestureRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    if (g.lockedAxis === 'vertical') {
      const latestVal =
        g.side === 'brightness' ? playerBrightnessRef.current : isMuted ? 0 : playerVolumeRef.current;
      showGestureOverlayHud(g.side, latestVal, 850);
      window.setTimeout(() => {
        suppressNextStageClickRef.current = false;
      }, 80);
    }
  };

  // Auto-hide player HUD smoothly while playing (unless Settings panel is open)
  useEffect(() => {
    if (hudHideTimerRef.current) {
      clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
    if (viewMode === 'player' && isPlayerPlaying && showPlayerHud && !showWatchSettings) {
      hudHideTimerRef.current = setTimeout(() => {
        setShowPlayerHud(false);
      }, 3600);
    }
    return () => {
      if (hudHideTimerRef.current) {
        clearTimeout(hudHideTimerRef.current);
        hudHideTimerRef.current = null;
      }
    };
  }, [viewMode, isPlayerPlaying, showPlayerHud, showWatchSettings]);

  // Unified Native Video Lifecycle: OS Auto-PiP, full MediaSession, background play guard & return speed lock
  useEffect(() => {
    if (viewMode !== 'player' || !activeStreamUrl) return;
    const vid = offlineVideoRef.current;
    if (!vid) return;

    try {
      (vid as any).autoPictureInPicture = backgroundPlayEnabled;
      (vid as any).preservesPitch = true;
      (vid as any).mozPreservesPitch = true;
      (vid as any).webkitPreservesPitch = true;
    } catch {}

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

    const resumeTimers: number[] = [];
    const clearResumeTimers = () => {
      while (resumeTimers.length > 0) {
        const t = resumeTimers.pop();
        if (t !== undefined) window.clearTimeout(t);
      }
    };

    const syncMediaSessionMetadata = () => {
      try {
        if (!('mediaSession' in navigator)) return;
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
        navigator.mediaSession.setActionHandler('play', () => {
          userPausedRef.current = false;
          enforceHtml5RateNow(vid, speedRef.current);
          vid.play().then(() => setIsPlayerPlaying(true)).catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          userPausedRef.current = true;
          vid.pause();
          setIsPlayerPlaying(false);
        });
        navigator.mediaSession.setActionHandler('seekbackward', (details) => {
          const skip = Number(details?.seekOffset) || 10;
          try {
            vid.currentTime = Math.max(0, (vid.currentTime || 0) - skip);
          } catch {}
        });
        navigator.mediaSession.setActionHandler('seekforward', (details) => {
          const skip = Number(details?.seekOffset) || 10;
          try {
            const dur = Number.isFinite(vid.duration) ? vid.duration : Infinity;
            vid.currentTime = Math.min(dur, (vid.currentTime || 0) + skip);
          } catch {}
        });
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details?.seekTime === 'number' && Number.isFinite(details.seekTime)) {
            try {
              vid.currentTime = Math.max(0, details.seekTime);
            } catch {}
          }
        });
        navigator.mediaSession.setActionHandler('enterpictureinpicture' as any, () => {
          void tryRequestOsPip();
        });
      } catch {}
    };

    syncMediaSessionMetadata();

    const attemptStart = async () => {
      if (speedRef.current <= 0.01 || userPausedRef.current) return;
      enforceHtml5RateNow(vid, speedRef.current);
      syncMuteForSpeed(speedRef.current, muteAbove2xRef.current);
      try {
        await vid.play();
        enforceHtml5RateNow(vid, speedRef.current);
        setIsPlayerPlaying(true);
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') {
          try {
            vid.muted = true;
            setIsMuted(true);
            await vid.play();
            enforceHtml5RateNow(vid, speedRef.current);
            setIsPlayerPlaying(true);
          } catch {}
        }
      }
    };
    void attemptStart();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearResumeTimers();
        if (backgroundPlayEnabledRef.current && !userPausedRef.current && speedRef.current > 0.01) {
          void tryRequestOsPip();
          // Guard against mobile browsers auto-pausing inline playback right as the app leaves foreground
          resumeTimers.push(
            window.setTimeout(() => {
              if (
                document.visibilityState === 'hidden' &&
                backgroundPlayEnabledRef.current &&
                !userPausedRef.current &&
                speedRef.current > 0.01
              ) {
                enforceHtml5RateNow(vid, speedRef.current);
                if (vid.paused) {
                  vid.play().catch(() => {});
                }
                void tryRequestOsPip();
              }
            }, 140)
          );
          resumeTimers.push(
            window.setTimeout(() => {
              if (
                document.visibilityState === 'hidden' &&
                backgroundPlayEnabledRef.current &&
                !userPausedRef.current &&
                speedRef.current > 0.01 &&
                vid.paused &&
                !document.pictureInPictureElement
              ) {
                vid.play().catch(() => {});
              }
            }, 420)
          );
        }
      } else if (document.visibilityState === 'visible') {
        clearResumeTimers();
        enforceHtml5RateNow(vid, speedRef.current);
        resumeTimers.push(window.setTimeout(() => enforceHtml5RateNow(vid, speedRef.current), 250));
        resumeTimers.push(window.setTimeout(() => enforceHtml5RateNow(vid, speedRef.current), 700));
      }
    };

    const onFocusOrPageShow = () => {
      if (document.visibilityState === 'visible') {
        enforceHtml5RateNow(vid, speedRef.current);
        setTimeout(() => enforceHtml5RateNow(vid, speedRef.current), 220);
      }
    };

    const onLeavePip = () => {
      enforceHtml5RateNow(vid, speedRef.current);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocusOrPageShow);
    window.addEventListener('pageshow', onFocusOrPageShow);
    vid.addEventListener('leavepictureinpicture', onLeavePip);

    return () => {
      clearResumeTimers();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocusOrPageShow);
      window.removeEventListener('pageshow', onFocusOrPageShow);
      vid.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [viewMode, activeVideo.videoId, activeStreamUrl, backgroundPlayEnabled, playerEngine, useOfflinePlayback]);

  // Fast 5s watchdog: if native stream stalls on server-side bot protection or upstream slowness, auto-switch to Shielded Player
  useEffect(() => {
    if (
      viewMode !== 'player' ||
      useOfflinePlayback ||
      !effectiveOnline ||
      playerEngine !== 'native' ||
      !activeStreamUrl
    ) {
      return;
    }
    nativeLoadedRef.current = false;
    const timer = window.setTimeout(() => {
      if (
        !nativeLoadedRef.current &&
        playerEngineRef.current === 'native' &&
        !useOfflinePlaybackRef.current
      ) {
        const resumeAt = Math.floor(
          streamStartOffsetRef.current + (offlineVideoRef.current?.currentTime || playerTimeRef.current || 0)
        );
        setYtStartAnchorSec(resumeAt);
        setPlayerEngine('shielded');
        playerEngineRef.current = 'shielded';
        setStreamError(false);
        setPlayerBuffering(true);
      }
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [
    viewMode,
    useOfflinePlayback,
    effectiveOnline,
    playerEngine,
    activeVideo.videoId,
    activeStreamUrl,
    streamQuality,
    streamStartOffsetSec,
    streamRetryTick
  ]);

  // Shielded Unblocked Player Lifecycle: bidirectional postMessage sync, Quality & 0.25x-2x Speed Lock
  useEffect(() => {
    if (
      viewMode !== 'player' ||
      useOfflinePlayback ||
      !effectiveOnline ||
      playerEngine !== 'shielded' ||
      !activeVideo?.videoId
    ) {
      return;
    }

    ytConnectedRef.current = false;
    confirmedYtRateRef.current = null;
    setConfirmedYtRate(null);
    lastYtRateSyncAtRef.current = 0;

    const targetYtQuality = mapQualityToYouTubeKey(streamQuality);
    const bufferingSafetyTimer = window.setTimeout(() => {
      setPlayerBuffering(false);
    }, 2200);

    const applyShieldedQualityAndRate = () => {
      const plan = computeWatchHybridSpeedPlan(speedRef.current);
      sendYtCommand('setPlaybackQualityRange', [targetYtQuality, targetYtQuality]);
      sendYtCommand('setPlaybackQuality', [targetYtQuality]);
      sendYtCommand('setVolume', [playerVolumeRef.current]);
      if (plan.shouldPause) {
        sendYtCommand('pauseVideo');
      } else {
        lastYtRateSyncAtRef.current = Date.now();
        sendYtCommand('setPlaybackRate', [plan.ytApiRate]);
        syncMuteForSpeed(speedRef.current, muteAbove2xRef.current);
        if (!userPausedRef.current) {
          sendYtCommand('playVideo');
        }
      }
    };

    const onYtMessage = (ev: MessageEvent) => {
      if (typeof ev.origin === 'string' && !ev.origin.includes('youtube')) return;
      let payload: any = null;
      if (typeof ev.data === 'string') {
        try {
          payload = JSON.parse(ev.data);
        } catch {
          return;
        }
      } else if (ev.data && typeof ev.data === 'object') {
        payload = ev.data;
      }
      if (!payload) return;

      if (payload.event === 'onReady') {
        ytConnectedRef.current = true;
        setPlayerBuffering(false);
        setStreamError(false);
        applyShieldedQualityAndRate();
        return;
      }

      if (payload.event === 'onPlaybackQualityChange' && typeof payload.info === 'string') {
        const mapped = mapYouTubeKeyToQuality(payload.info);
        if (mapped) setActualVideoQuality(mapped);
      }

      if (payload.event === 'infoDelivery' && payload.info) {
        const info = payload.info;
        if (!ytConnectedRef.current) {
          ytConnectedRef.current = true;
          setStreamError(false);
        }
        if (typeof info.playerState === 'number') {
          if (info.playerState === 1) {
            setIsPlayerPlaying(true);
            setPlayerBuffering(false);
          } else if (info.playerState === 2) {
            setIsPlayerPlaying(false);
            setPlayerBuffering(false);
          } else if (info.playerState === 3) {
            setPlayerBuffering(true);
            ytBufferingCooldownUntilRef.current = Date.now() + 900;
          } else if (info.playerState === 0) {
            setIsPlayerPlaying(false);
            setPlayerBuffering(false);
            setShowPlayerHud(true);
          }
        }
        if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
          playerDurationRef.current = info.duration;
          setPlaybackDurationSec(info.duration);
        }
        if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
          playerTimeRef.current = info.currentTime;
          const now = Date.now();
          if (now - lastUiTimeSyncMsRef.current >= 350) {
            lastUiTimeSyncMsRef.current = now;
            setPlaybackTimeSec(info.currentTime);
          }
        }
        if (typeof info.playbackQuality === 'string') {
          const mapped = mapYouTubeKeyToQuality(info.playbackQuality);
          if (mapped) setActualVideoQuality(mapped);
        }
        if (typeof info.playbackRate === 'number' && Number.isFinite(info.playbackRate)) {
          confirmedYtRateRef.current = info.playbackRate;
          setConfirmedYtRate(info.playbackRate);
          const check = shouldReapplyWatchNativeRate({
            desiredSpeed: speedRef.current,
            reportedNativeRate: info.playbackRate,
            isPlaying: info.playerState === 1
          });
          if (check.shouldApply) {
            lastYtRateSyncAtRef.current = Date.now();
            sendYtCommand('setPlaybackRate', [check.targetNativeRate]);
          }
        }
      }
    };

    const syncInterval = window.setInterval(() => {
      const syncDecision = shouldSyncYouTubeNativeRate({
        desiredSpeed: speedRef.current,
        ytConnected: ytConnectedRef.current,
        confirmedYtRate: confirmedYtRateRef.current,
        lastSentAtMs: lastYtRateSyncAtRef.current,
        nowMs: Date.now()
      });
      if (syncDecision.shouldSendHandshake) {
        sendYtListeningHandshake();
      }
      if (syncDecision.shouldSendRate) {
        lastYtRateSyncAtRef.current = Date.now();
        sendYtCommand('setPlaybackQualityRange', [targetYtQuality, targetYtQuality]);
        sendYtCommand('setPlaybackQuality', [targetYtQuality]);
        sendYtCommand('setPlaybackRate', [syncDecision.targetRate]);
      }
    }, 450);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (backgroundPlayEnabledRef.current && !userPausedRef.current && speedRef.current > 0.01) {
          window.setTimeout(() => sendYtCommand('playVideo'), 180);
          window.setTimeout(() => sendYtCommand('playVideo'), 450);
        }
      } else {
        applyShieldedQualityAndRate();
      }
    };

    window.addEventListener('message', onYtMessage);
    document.addEventListener('visibilitychange', onVisibility);
    sendYtListeningHandshake();

    return () => {
      window.clearTimeout(bufferingSafetyTimer);
      window.clearInterval(syncInterval);
      window.removeEventListener('message', onYtMessage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    viewMode,
    useOfflinePlayback,
    effectiveOnline,
    playerEngine,
    activeVideo.videoId,
    streamQuality,
    ytReloadNonce
  ]);

  // Smooth >2.0x Hybrid Cadence for Shielded Engine (locks 2x native + pre-buffered forward hops for 2.25x-4.0x)
  useEffect(() => {
    if (
      viewMode !== 'player' ||
      useOfflinePlayback ||
      playerEngine !== 'shielded' ||
      !isPlayerPlaying ||
      playbackSpeed <= 2.05
    ) {
      return;
    }

    const cadence = computeSmoothTurboCadence(playbackSpeed);
    ytTurboIdealTimeRef.current = playerTimeRef.current;
    ytTurboLastTickAtRef.current = Date.now();

    const turboTimer = window.setInterval(() => {
      if (userPausedRef.current) return;
      const now = Date.now();
      const dtSec = Math.max(0, Math.min(2.0, (now - ytTurboLastTickAtRef.current) / 1000));
      ytTurboLastTickAtRef.current = now;
      ytTurboIdealTimeRef.current += dtSec * speedRef.current;

      const currentSec = playerTimeRef.current || 0;
      const dur = playerDurationRef.current || 0;
      if (dur > 0 && currentSec >= dur - 1.5) return;

      const drift = ytTurboIdealTimeRef.current - currentSec;
      if (drift > cadence.maxDriftBeforeReanchorSec || drift < -4) {
        ytTurboIdealTimeRef.current = currentSec;
        return;
      }

      if (now < ytBufferingCooldownUntilRef.current) return;
      if (now - ytLastSeekAtRef.current < cadence.minIntervalMs) return;

      const settled = isTurboSeekSettled({
        nowMs: now,
        lastSeekAtMs: ytLastSeekAtRef.current,
        lastSeekTargetSec: ytLastSeekTargetRef.current,
        currentVideoTimeSec: currentSec,
        lastSeekOriginSec: ytLastSeekOriginRef.current,
        settleTimeoutMs: cadence.settleTimeoutMs
      });
      if (!settled) return;

      if (drift >= cadence.minDriftSec) {
        const hop = Math.min(cadence.maxSingleHopSec, Math.max(cadence.minDriftSec, drift));
        const target = dur > 0 ? Math.min(dur - 0.8, currentSec + hop) : currentSec + hop;
        ytLastSeekAtRef.current = now;
        ytLastSeekTargetRef.current = target;
        ytLastSeekOriginRef.current = currentSec;
        sendYtCommand('seekTo', [target, true]);
      }
    }, 350);

    return () => window.clearInterval(turboTimer);
  }, [viewMode, useOfflinePlayback, playerEngine, isPlayerPlaying, playbackSpeed]);

  // Smooth sub-0.25x duty cycle (between 0.05x and 0.20x) where native floor is 0.25x
  useEffect(() => {
    if (viewMode !== 'player' || (!activeStreamUrl && playerEngine !== 'shielded')) return;
    const plan = computeWatchHybridSpeedPlan(playbackSpeed);
    if (!plan.useDutyCycle) return;

    let dutyPhaseStart = Date.now();
    const timer = window.setInterval(() => {
      if (userPausedRef.current) return;
      const now = Date.now();
      const cycleMs = 600;
      const posInCycle = (now - dutyPhaseStart) % cycleMs;
      const shouldPlay = posInCycle < cycleMs * plan.activeDutyRatio;
      if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
        if (shouldPlay) {
          sendYtCommand('setPlaybackRate', [0.25]);
          sendYtCommand('playVideo');
        } else {
          sendYtCommand('pauseVideo');
        }
        return;
      }
      const vid = offlineVideoRef.current;
      if (!vid) return;
      if (shouldPlay) {
        enforceHtml5RateNow(vid, 0.25);
        if (vid.paused) vid.play().catch(() => {});
      } else if (!vid.paused) {
        vid.pause();
      }
    }, 150);

    return () => window.clearInterval(timer);
  }, [viewMode, playbackSpeed, activeStreamUrl, playerEngine, useOfflinePlayback]);

  // Publish MediaSession playback state & position cleanly while playing
  useEffect(() => {
    try {
      if (!('mediaSession' in navigator)) return;
      navigator.mediaSession.playbackState = isPlayerPlaying ? 'playing' : 'paused';
      if (
        typeof navigator.mediaSession.setPositionState === 'function' &&
        Number.isFinite(playbackDurationSec) &&
        playbackDurationSec > 0
      ) {
        navigator.mediaSession.setPositionState({
          duration: playbackDurationSec,
          playbackRate: clampNativeVideoSpeed(playbackSpeed || 1.0),
          position: Math.max(0, Math.min(playbackDurationSec, playbackTimeSec || 0))
        });
      }
    } catch {}
  }, [isPlayerPlaying, playbackSpeed, playbackTimeSec, playbackDurationSec]);

  // Reset tracking whenever switching videos or stream mode
  useEffect(() => {
    nativeLoadedRef.current = false;
    playerTimeRef.current = 0;
    playerDurationRef.current = 0;
    setPlayerBuffering(true);
    setStreamError(false);
    setIsPlayerPlaying(false);
  }, [viewMode, activeVideo.videoId, useOfflinePlayback]);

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

  // Restore exact video, position & playback mode when returning to Watch
  useEffect(() => {
    if (!resumeSession?.video?.videoId) return;
    const s = resumeSession;
    onClearResumeSession?.();
    setActiveVideo(s.video);
    setViewMode('player');
    setStreamError(false);
    nativeLoadedRef.current = false;
    setPlayerEngine('native');
    playerEngineRef.current = 'native';
    ytConnectedRef.current = false;
    confirmedYtRateRef.current = null;
    setConfirmedYtRate(null);
    setYtStartAnchorSec(Math.floor(s.currentTimeSec || 0));
    setPlaybackSpeed(s.playbackSpeed || 1.0);
    speedRef.current = s.playbackSpeed || 1.0;
    userPausedRef.current = s.isPlaying === false;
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
      onShowToast?.(`Playing "${resolved.title}"`, 'success');
    } catch (err: any) {
      onShowToast?.(err?.message || 'Enter a valid video URL, channel URL, or video ID', 'error');
    } finally {
      setResolvingUrl(false);
    }
  };

  const handleShareYouTubeLink = async () => {
    const shareUrl = isEmbedOnlyVideoId(activeVideo.videoId) && activeVideo.embedUrl
      ? activeVideo.embedUrl
      : `https://www.youtube.com/watch?v=${activeVideo.videoId}`;
    try {
      await navigator.clipboard?.writeText(shareUrl);
    } catch {}
    setShareCopied(true);
    onShowToast?.('Video link copied!', 'info');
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
    useNativeStream: !useOfflinePlayback && playerEngine === 'native',
    isPlaying: isPlayerPlaying,
    confirmedYtRate: playerEngine === 'shielded' ? confirmedYtRate : clampNativeVideoSpeed(playbackSpeed)
  });
  const isLiked = !!likedIds[activeVideo.videoId];
  const isSubscribed = !!subscribedChannels[activeVideo.channel];
  const isActiveDownloaded = offlineVideoIdSet.has(activeVideo.videoId);
  const activeDownloadProgress = downloadingMap[activeVideo.videoId];
  const isActiveExporting = !!exportingMap[activeVideo.videoId];
  const activeDownloadsSummary = useMemo(
    () => summarizeActiveWatchDownloads(downloadSnapshot.jobs),
    [downloadSnapshot.jobs]
  );

  const buildCurrentFloatingSession = (autoRequestOsPip = false): FloatingWatchSession => {
    const htmlVid = offlineVideoRef.current;
    const liveSec = htmlVid ? htmlVid.currentTime || 0 : playerTimeRef.current || playbackTimeSec || 0;
    const livePlaying = htmlVid ? !htmlVid.paused : isPlayerPlaying || speedRef.current > 0;
    return {
      video: activeVideo,
      currentTimeSec: liveSec,
      playbackSpeed,
      useNativeStream: !useOfflinePlayback && playerEngine === 'native',
      useOfflinePlayback: Boolean(useOfflinePlayback && offlinePlayerUrl),
      offlineBlobUrl: offlinePlayerUrl,
      isPlaying: livePlaying,
      queue: queueVideos,
      autoRequestOsPip
    };
  };

  // Publish live playback snapshot to App.tsx so navigating away or backgrounding continues smoothly
  useEffect(() => {
    if (!onActivePlaybackSnapshot) return;
    if (viewMode === 'player' && activeVideo?.videoId && backgroundPlayEnabled) {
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
    offlinePlayerUrl,
    backgroundPlayEnabled
  ]);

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
        {!isEmbedOnlyVideoId(item.videoId) && (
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
        )}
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
        {!isEmbedOnlyVideoId(shortItem.videoId) && (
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
        )}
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
              <i className="fa-solid fa-play"></i>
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
              data-testid="watch-musify-tab"
              onClick={() => {
                setHasOpenedMusify(true);
                setViewMode('musify');
              }}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'musify'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20'
              }`}
            >
              <i className="fa-solid fa-headphones text-xs"></i>
              <span>NOVA Musify</span>
            </button>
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

        {!effectiveOnline && viewMode !== 'musify' && (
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

        {effectiveOnline && viewMode !== 'musify' && (
          <>
            {/* Search & Paste URL Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
                  <input
                    type="text"
                    aria-label="Search NOVA Watch videos"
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
                    aria-label="Paste video URL or ID"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Paste any video or reel link..."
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

        {/* Active Background Downloads Bar — never stops when searching or opening another video */}
        {viewMode !== 'musify' && activeDownloadsSummary.count > 0 && (
          <div
            data-testid="watch-active-downloads-strip"
            className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex flex-col gap-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <div className="flex items-center gap-2 min-w-0">
                <i className="fa-solid fa-cloud-arrow-down animate-pulse"></i>
                <span className="truncate">
                  {activeDownloadsSummary.count === 1
                    ? `Downloading "${activeDownloadsSummary.primaryTitle}" in background (${activeDownloadsSummary.averageProgress}%)`
                    : `Downloading ${activeDownloadsSummary.count} videos in background (${activeDownloadsSummary.averageProgress}% avg)`}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                Keep searching freely
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {downloadSnapshot.jobs.map((job) => (
                <div
                  key={job.videoId}
                  className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-zinc-900/90 border border-emerald-500/25 text-[11px]"
                >
                  <span className="font-semibold text-zinc-900 dark:text-white truncate max-w-[160px]">
                    {job.title}
                  </span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {job.quality} &middot; {job.progress}%
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCancelDownload(job.videoId, job.title)}
                    aria-label={`Cancel download for ${job.title}`}
                    className="w-4 h-4 rounded-full bg-rose-500/15 hover:bg-rose-500/30 text-rose-500 flex items-center justify-center cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark text-[9px]"></i>
                  </button>
                </div>
              ))}
            </div>
          </div>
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
                                {[ch.handle, ch.subscriberCountText, ch.videoCountText].filter(Boolean).join(' · ') || 'Creator Channel'}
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

      {/* VIEW 3: UNIFIED NATIVE NOVA PLAYER (Zero YouTube Branding, True 0.25x-4.0x Speed, Auto OS PiP, Unified Settings) */}
      {viewMode === 'player' && (
        <div data-testid="watch-player-view" className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 space-y-3.5">
            <div
              ref={playerStageRef}
              data-testid="watch-player-stage"
              data-landscape-active={isRotatedLandscape ? 'true' : 'false'}
              data-landscape-trigger={landscapeTrigger}
              data-rotate-deg={landscapeLayout.rotateDeg}
              data-brightness={playerBrightness}
              data-volume={isMuted ? 0 : playerVolume}
              onClick={() => {
                if (suppressNextStageClickRef.current) {
                  suppressNextStageClickRef.current = false;
                  return;
                }
                if (isRotatedLandscape) {
                  setShowRotateHud((v) => !v);
                }
                setShowPlayerHud((v) => !v);
              }}
              className={
                isRotatedLandscape
                  ? 'fixed inset-0 !m-0 z-[999] bg-black flex items-center justify-center overflow-hidden select-none'
                  : 'relative w-full rounded-2xl bg-black overflow-hidden border border-zinc-200 dark:border-zinc-800 shadow-lg flex justify-center group select-none'
              }
            >
              <div
                onPointerDown={handleVideoStagePointerDown}
                onPointerMove={handleVideoStagePointerMove}
                onPointerUp={handleVideoStagePointerEnd}
                onPointerCancel={handleVideoStagePointerEnd}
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
                    ? 'relative bg-black flex items-center justify-center touch-none'
                    : activeVideo.isShort
                    ? 'relative w-full max-w-[360px] aspect-[9/16] touch-none'
                    : 'relative w-full aspect-video touch-none'
                }
              >
                <div
                  className="relative w-full h-full"
                  style={
                    brightnessVisual.cssBrightness !== 1
                      ? { filter: `brightness(${brightnessVisual.cssBrightness})` }
                      : undefined
                  }
                >
                {effectiveOnline && isEmbedOnlyVideoId(activeVideo.videoId) && activeVideo.embedUrl && isAllowedExternalEmbedUrl(activeVideo.embedUrl) && !useOfflinePlayback ? (
                  <iframe
                    key={`ext-embed-${activeVideo.videoId}-${streamRetryTick}`}
                    data-testid="watch-external-embed-player"
                    title={activeVideo.title}
                    src={activeVideo.embedUrl}
                    allow="autoplay; fullscreen; picture-in-picture"
                    sandbox="allow-scripts allow-same-origin allow-presentation"
                    referrerPolicy="no-referrer-when-downgrade"
                    onLoad={() => {
                      setPlayerBuffering(false);
                      setStreamError(false);
                    }}
                    className="w-full h-full border-0 bg-black"
                  />
                ) : activeStreamUrl && (useOfflinePlayback || playerEngine === 'native') ? (
                  <video
                    ref={offlineVideoRef}
                    key={`${useOfflinePlayback ? 'offline' : 'native'}-${activeVideo.videoId}-${streamQuality}-${streamStartOffsetSec}-${streamRetryTick}`}
                    data-testid={useOfflinePlayback ? 'watch-offline-video-player' : 'watch-native-video-player'}
                    data-requested-quality={streamQuality}
                    data-actual-quality={actualVideoQuality || streamQuality}
                    src={activeStreamUrl}
                    poster={activeVideo.thumb || `https://i.ytimg.com/vi/${activeVideo.videoId}/hqdefault.jpg`}
                    autoPlay={playbackSpeed > 0.01}
                    playsInline
                    preload="auto"
                    style={{ transform: 'translateZ(0)' }}
                    onWaiting={() => setPlayerBuffering(true)}
                    onLoadedData={() => {
                      nativeLoadedRef.current = true;
                      setPlayerBuffering(false);
                      setStreamError(false);
                    }}
                    onResize={(e) => {
                      const vid = e.currentTarget;
                      const detected = detectWatchActualQualityLabel(vid.videoWidth, vid.videoHeight, null);
                      if (detected) setActualVideoQuality(detected);
                    }}
                    onPlay={(e) => {
                      nativeLoadedRef.current = true;
                      setIsPlayerPlaying(true);
                      setPlayerBuffering(false);
                      setStreamError(false);
                      applyVideoVolumeAndBoostNow(
                        e.currentTarget,
                        playerVolumeRef.current,
                        manualMuteRef.current ||
                          playerVolumeRef.current <= 0 ||
                          (speedRef.current > 2.0 && muteAbove2xRef.current)
                      );
                      enforceHtml5RateNow(e.currentTarget, speedRef.current);
                    }}
                    onPlaying={(e) => {
                      nativeLoadedRef.current = true;
                      setIsPlayerPlaying(true);
                      setPlayerBuffering(false);
                      setStreamError(false);
                      enforceHtml5RateNow(e.currentTarget, speedRef.current);
                    }}
                    onCanPlay={(e) => {
                      nativeLoadedRef.current = true;
                      setPlayerBuffering(false);
                      setStreamError(false);
                      enforceHtml5RateNow(e.currentTarget, speedRef.current);
                    }}
                    onRateChange={(e) => {
                      if (!programmaticHtml5RateRef.current) {
                        enforceHtml5RateNow(e.currentTarget, speedRef.current);
                      }
                    }}
                    onPause={(e) => {
                      const vid = e.currentTarget;
                      if (
                        typeof document !== 'undefined' &&
                        document.visibilityState === 'hidden' &&
                        backgroundPlayEnabledRef.current &&
                        !userPausedRef.current &&
                        !document.pictureInPictureElement &&
                        speedRef.current > 0.01
                      ) {
                        vid.play().catch(() => {});
                        return;
                      }
                      setIsPlayerPlaying(false);
                    }}
                    onEnded={() => {
                      setIsPlayerPlaying(false);
                      setShowPlayerHud(true);
                    }}
                    onTimeUpdate={(e) => {
                      const vid = e.currentTarget;
                      const absTime = streamStartOffsetRef.current + (vid.currentTime || 0);
                      playerTimeRef.current = absTime;
                      const fallbackDur = parseWatchLengthToSeconds(activeVideo?.lengthText);
                      const validDur =
                        Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : fallbackDur;
                      if (validDur > 0) {
                        playerDurationRef.current = validDur;
                      }
                      const now = Date.now();
                      if (now - lastUiTimeSyncMsRef.current >= 450) {
                        lastUiTimeSyncMsRef.current = now;
                        setPlaybackTimeSec(absTime);
                        if (validDur > 0) {
                          setPlaybackDurationSec(validDur);
                        }
                      }
                    }}
                    onLoadedMetadata={() => {
                      const vid = offlineVideoRef.current;
                      if (!vid) return;
                      nativeLoadedRef.current = true;
                      const detected = detectWatchActualQualityLabel(vid.videoWidth, vid.videoHeight, null);
                      if (detected) setActualVideoQuality(detected);
                      const fallbackDur = parseWatchLengthToSeconds(activeVideo?.lengthText);
                      const validDur =
                        Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : fallbackDur;
                      if (validDur > 0) {
                        playerDurationRef.current = validDur;
                        setPlaybackDurationSec(validDur);
                      }
                      if (pendingSeekTimeRef.current !== null && pendingSeekTimeRef.current > 0.4) {
                        const target = pendingSeekTimeRef.current;
                        pendingSeekTimeRef.current = null;
                        if (Number.isFinite(vid.duration) && vid.duration > 0) {
                          try {
                            vid.currentTime = Math.min(vid.duration - 0.1, target);
                          } catch {}
                        }
                      }
                      applyVideoVolumeAndBoostNow(
                        vid,
                        playerVolumeRef.current,
                        manualMuteRef.current ||
                          playerVolumeRef.current <= 0 ||
                          (speedRef.current > 2.0 && muteAbove2xRef.current)
                      );
                      enforceHtml5RateNow(vid, speedRef.current);
                    }}
                    onError={(e) => {
                      const mediaErr = e.currentTarget.error;
                      if (mediaErr && mediaErr.code === 1) return;
                      setIsPlayerPlaying(false);
                      if (useOfflinePlayback) {
                        setPlayerBuffering(false);
                        if (effectiveOnline && activeVideo) {
                          setUseOfflinePlayback(false);
                          onShowToast?.('Offline copy could not play — switching back to online stream.', 'info');
                        } else {
                          setStreamError(true);
                          onShowToast?.('Saved video could not play on this device.', 'error');
                        }
                        return;
                      }
                      if (effectiveOnline && activeVideo?.videoId) {
                        nativeLoadedRef.current = false;
                        const resumeAt = Math.floor(
                          streamStartOffsetRef.current + (e.currentTarget.currentTime || playerTimeRef.current || 0)
                        );
                        setYtStartAnchorSec(resumeAt);
                        setPlayerEngine('shielded');
                        playerEngineRef.current = 'shielded';
                        setStreamError(false);
                        setPlayerBuffering(true);
                        return;
                      }
                      setPlayerBuffering(false);
                      setStreamError(true);
                    }}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : effectiveOnline && activeVideo?.videoId && playerEngine === 'shielded' && !useOfflinePlayback ? (
                  <div className="relative w-full h-full bg-black overflow-hidden">
                    <iframe
                      ref={ytIframeRef}
                      key={`shielded-${activeVideo.videoId}-${streamQuality}-${ytStartAnchorSec}-${ytReloadNonce}`}
                      data-testid="watch-shielded-player"
                      data-requested-quality={streamQuality}
                      data-actual-quality={actualVideoQuality || streamQuality}
                      title={activeVideo.title}
                      src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(activeVideo.videoId)}?enablejsapi=1&controls=0&modestbranding=1&rel=0&iv_load_policy=3&disablekb=1&fs=0&playsinline=1&cc_load_policy=0&autoplay=${
                        playbackSpeed > 0.01 && !userPausedRef.current ? 1 : 0
                      }&start=${ytStartAnchorSec}&vq=${mapQualityToYouTubeKey(streamQuality)}&origin=${encodeURIComponent(
                        typeof window !== 'undefined' ? window.location.origin : ''
                      )}`}
                      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                      referrerPolicy="strict-origin-when-cross-origin"
                      onLoad={() => {
                        sendYtListeningHandshake();
                        window.setTimeout(() => sendYtListeningHandshake(), 300);
                        window.setTimeout(() => setPlayerBuffering(false), 1200);
                      }}
                      className="w-full h-full border-0 pointer-events-none select-none bg-black"
                    />
                    {/* Paused / Ending Mask so YouTube paused logo, title bar, and end-cards stay hidden */}
                    {(!isPlayerPlaying ||
                      (playbackDurationSec > 15 && playbackDurationSec - playbackTimeSec <= 9)) && (
                      <div className="pointer-events-none absolute inset-0 bg-black/75 backdrop-blur-[2px] z-10" />
                    )}
                    {/* Top gradient guard masking transient embed title/channel chrome */}
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/85 via-black/40 to-transparent z-10" />
                  </div>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-3 bg-zinc-950 text-white">
                    <i className="fa-solid fa-wifi text-3xl text-amber-400"></i>
                    <p className="text-sm font-bold">You are offline</p>
                    <p className="text-xs text-zinc-400 max-w-sm">
                      This video hasn&apos;t been downloaded yet. Open your Downloads library to play saved videos offline.
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewMode('downloads');
                      }}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Go to Downloads ({offlineVideos.length})
                    </button>
                  </div>
                )}
                {brightnessVisual.dimOverlayOpacity > 0 && (
                  <div
                    data-testid="watch-brightness-dim-layer"
                    className="pointer-events-none absolute inset-0 bg-black z-[11]"
                    style={{ opacity: brightnessVisual.dimOverlayOpacity }}
                  />
                )}
                </div>

                {/* Live Left/Right Swipe Gesture HUD (Brightness / Volume up to 200%) */}
                {gestureOverlay && (
                  <div
                    data-testid="watch-gesture-hud"
                    data-gesture-type={gestureOverlay.type}
                    data-gesture-value={gestureOverlay.value}
                    className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 px-4 py-2.5 rounded-2xl bg-black/85 backdrop-blur-md border border-white/15 text-white shadow-2xl flex items-center gap-3 min-w-[195px]"
                  >
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        gestureOverlay.type === 'brightness'
                          ? 'bg-amber-400/20 text-amber-300'
                          : gestureOverlay.value > 100
                          ? 'bg-amber-500/25 text-amber-300'
                          : 'bg-red-500/20 text-red-400'
                      }`}
                    >
                      <i
                        className={`fa-solid text-sm ${
                          gestureOverlay.type === 'brightness'
                            ? gestureOverlay.value <= 20
                              ? 'fa-moon'
                              : 'fa-sun'
                            : gestureOverlay.value === 0
                            ? 'fa-volume-xmark'
                            : gestureOverlay.value < 50
                            ? 'fa-volume-low'
                            : 'fa-volume-high'
                        }`}
                      ></i>
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                        <span className="text-zinc-200 flex items-center gap-1">
                          <span>
                            {gestureOverlay.type === 'brightness'
                              ? 'Brightness'
                              : gestureOverlay.value > 100
                              ? 'Volume Boost'
                              : 'Volume'}
                          </span>
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            gestureOverlay.type === 'volume' && gestureOverlay.value > 100
                              ? 'text-amber-300'
                              : 'text-white'
                          }`}
                        >
                          {gestureOverlay.value}%
                        </span>
                      </div>
                      <div className="relative w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-[width] duration-75 ${
                            gestureOverlay.type === 'brightness'
                              ? 'bg-amber-400'
                              : gestureOverlay.value > 100
                              ? 'bg-gradient-to-r from-red-500 via-orange-500 to-amber-400'
                              : 'bg-red-500'
                          }`}
                          style={{
                            width: `${
                              gestureOverlay.type === 'volume'
                                ? Math.min(100, gestureOverlay.value / 2)
                                : gestureOverlay.value
                            }%`
                          }}
                        />
                        {gestureOverlay.type === 'volume' && (
                          <span
                            title="100% Standard"
                            className="absolute top-0 bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-white/80"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Buffering indicator */}
                {(activeStreamUrl || playerEngine === 'shielded') && playerBuffering && !streamError && (
                  <div className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/80 text-white text-[11px] font-semibold flex items-center gap-1.5 z-10">
                    <i className="fa-solid fa-circle-notch fa-spin text-red-500"></i>
                    <span>Loading...</span>
                  </div>
                )}

                {/* Native Stream Error Recovery Overlay */}
                {activeStreamUrl && streamError && (
                  <div
                    data-testid="watch-stream-error"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-0 z-30 bg-black/90 flex flex-col items-center justify-center gap-3 p-5 text-center text-white"
                  >
                    <i className="fa-solid fa-circle-exclamation text-2xl text-amber-400"></i>
                    <p className="text-xs sm:text-sm font-bold max-w-sm">
                      Stream could not load cleanly right now. Retry or play the next video.
                    </p>
                    <div className="flex items-center gap-2 flex-wrap justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setStreamError(false);
                          setPlayerBuffering(true);
                          setStreamRetryTick((t) => t + 1);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Retry Video
                      </button>
                      <button
                        type="button"
                        onClick={handleTryNextEmbeddable}
                        className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Play Next Video
                      </button>
                    </div>
                  </div>
                )}

                {/* Custom NOVA Video Player Overlay HUD (Zero YouTube Branding) */}
                {(activeStreamUrl || (effectiveOnline && playerEngine === 'shielded')) && !streamError && (showPlayerHud || !isPlayerPlaying) && (
                  <div
                    data-testid="watch-custom-player-hud"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-0 z-20 flex flex-col justify-between bg-gradient-to-t from-black/85 via-black/15 to-black/45 p-2.5 sm:p-3.5 pointer-events-none"
                  >
                    {/* Top Row */}
                    <div className="flex items-center justify-between gap-2 pointer-events-auto">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                            useOfflinePlayback ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
                          }`}
                        >
                          {playbackSpeed <= 0.01 ? '0x' : `${Number(playbackSpeed.toFixed(2))}x`}
                        </span>
                        <button
                          type="button"
                          onClick={() => !useOfflinePlayback && openWatchSettingsMenu('quality')}
                          className="px-2 py-0.5 rounded-full bg-black/70 hover:bg-black/90 text-zinc-200 text-[10px] font-semibold cursor-pointer"
                          title={useOfflinePlayback ? 'Playing offline saved copy' : 'Change video quality'}
                        >
                          {useOfflinePlayback
                            ? actualVideoQuality
                              ? `Offline · ${actualVideoQuality}`
                              : 'Offline'
                            : actualVideoQuality || streamQuality}
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="watch-overlay-settings-btn"
                          onClick={() =>
                            showWatchSettings ? closeWatchSettingsMenu() : openWatchSettingsMenu('main')
                          }
                          aria-label="Open player settings"
                          className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-all ${
                            showWatchSettings
                              ? 'bg-red-600 text-white rotate-45'
                              : 'bg-black/75 hover:bg-black text-white border border-white/15'
                          }`}
                          title="Settings"
                        >
                          <i className="fa-solid fa-gear text-xs"></i>
                        </button>
                      </div>
                    </div>

                    {/* Center Transport Controls (-10s, Play/Pause, +10s) */}
                    <div className="flex items-center justify-center gap-5 sm:gap-8 pointer-events-auto">
                      <button
                        type="button"
                        aria-label="Rewind 10 seconds"
                        onClick={() => handleSeekBy(-10)}
                        className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white flex flex-col items-center justify-center cursor-pointer transition-transform active:scale-95"
                      >
                        <i className="fa-solid fa-backward text-xs"></i>
                        <span className="text-[8px] font-bold leading-none mt-0.5">10s</span>
                      </button>

                      <button
                        type="button"
                        data-testid="watch-overlay-play-pause-btn"
                        aria-label={isPlayerPlaying ? 'Pause video' : 'Play video'}
                        onClick={handleTogglePlayPause}
                        className="w-13 h-13 sm:w-14 sm:h-14 rounded-full bg-red-600/95 hover:bg-red-600 text-white flex items-center justify-center shadow-xl cursor-pointer transition-transform active:scale-95"
                      >
                        <i className={`fa-solid ${isPlayerPlaying ? 'fa-pause' : 'fa-play ml-0.5'} text-lg sm:text-xl`}></i>
                      </button>

                      <button
                        type="button"
                        aria-label="Forward 10 seconds"
                        onClick={() => handleSeekBy(10)}
                        className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white flex flex-col items-center justify-center cursor-pointer transition-transform active:scale-95"
                      >
                        <i className="fa-solid fa-forward text-xs"></i>
                        <span className="text-[8px] font-bold leading-none mt-0.5">10s</span>
                      </button>
                    </div>

                    {/* Bottom Seek Bar & Quick Actions */}
                    <div className="space-y-1.5 pointer-events-auto">
                      <input
                        type="range"
                        aria-label="Seek video timeline"
                        min={0}
                        max={playbackDurationSec > 0 ? playbackDurationSec : 100}
                        step={0.1}
                        value={Math.min(playbackTimeSec, playbackDurationSec > 0 ? playbackDurationSec : 100)}
                        onChange={(e) => handleSeekToAbsolute(parseFloat(e.target.value))}
                        className="w-full h-1.5 accent-red-600 cursor-pointer"
                      />
                      <div className="flex items-center justify-between gap-2 text-white text-[11px]">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-semibold tabular-nums">
                            {formatWatchTimestamp(playbackTimeSec)} / {formatWatchTimestamp(playbackDurationSec)}
                          </span>
                          <button
                            type="button"
                            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                            onClick={handleToggleMute}
                            className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                          >
                            <i className={`fa-solid ${isMuted ? 'fa-volume-xmark' : 'fa-volume-high'} text-[11px]`}></i>
                          </button>
                          {playerVolume > 100 && !isMuted && (
                            <button
                              type="button"
                              data-testid="watch-hud-volume-boost-pill"
                              onClick={() => openWatchSettingsMenu('main')}
                              title="200% Volume Boost Active — tap to adjust"
                              className="px-1.5 py-0.5 rounded-full bg-amber-500/25 border border-amber-400/50 text-amber-300 text-[10px] font-extrabold tabular-nums cursor-pointer"
                            >
                              {playerVolume}%
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openWatchSettingsMenu('speed')}
                            className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 font-bold tabular-nums cursor-pointer"
                            title="Playback Speed"
                          >
                            {playbackSpeed === 0 ? 'Paused' : `${Number(playbackSpeed.toFixed(2))}x`}
                          </button>
                          <button
                            type="button"
                            aria-label={isRotatedLandscape ? 'Exit Landscape' : 'Rotate Landscape'}
                            onClick={handleToggleRotateLandscape}
                            className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                          >
                            <i className={`fa-solid ${isRotatedLandscape ? 'fa-compress' : 'fa-expand'} text-[11px]`}></i>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Compact Top-Center Landscape HUD */}
                {isRotatedLandscape && (
                  <div
                    data-testid="watch-landscape-hud"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5"
                  >
                    {showRotateHud ? (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/85 border border-white/15 text-white shadow-lg">
                        <button
                          type="button"
                          data-testid="watch-landscape-speed-pill"
                          onClick={() => openWatchSettingsMenu('speed')}
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums whitespace-nowrap bg-red-600 cursor-pointer"
                        >
                          {playbackSpeed <= 0.01 ? '0x' : `${Number(playbackSpeed.toFixed(2))}x`}
                        </button>
                        <button
                          type="button"
                          data-testid="watch-landscape-settings-btn"
                          onClick={() =>
                            showWatchSettings ? closeWatchSettingsMenu() : openWatchSettingsMenu('main')
                          }
                          className={`px-2 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                            showWatchSettings ? 'bg-red-600 text-white' : 'bg-white/15 hover:bg-white/25 text-white'
                          }`}
                          title="Open Watch Settings"
                        >
                          <i className="fa-solid fa-gear text-[10px]"></i>
                          <span>Settings</span>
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
                        <span>Settings</span>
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

              {/* YouTube-Style Settings Sheet Modal (Rendered inside playerStageRef so it also works in Fullscreen) */}
              {showWatchSettings && (
                <div
                  data-testid="watch-settings-backdrop"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeWatchSettingsMenu();
                  }}
                  className="fixed inset-0 z-[1050] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-2 sm:p-4"
                >
                  <div
                    ref={speedControlsRef}
                    data-testid="watch-settings-menu"
                    data-playback-rate={playbackSpeed}
                    data-engine-mode={speedStatus.mode}
                    data-player-playing={isPlayerPlaying ? 'true' : 'false'}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full max-w-md rounded-3xl bg-[#18191e] border border-white/15 text-white shadow-2xl overflow-hidden max-h-[85vh] overflow-y-auto"
                  >
                    {/* Grab Handle */}
                    <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
                      <span className="w-10 h-1 rounded-full bg-white/25" />
                    </div>

                    {watchSettingsPage === 'main' && (
                      <div className="p-2.5 space-y-0.5">
                        <div className="flex items-center justify-between px-3 py-2 border-b border-white/10 mb-1">
                          <span className="text-sm font-bold text-white flex items-center gap-2">
                            <i className="fa-solid fa-gear text-zinc-300 text-sm"></i>
                            <span>Player Settings</span>
                          </span>
                          <button
                            type="button"
                            onClick={closeWatchSettingsMenu}
                            aria-label="Close settings"
                            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer text-zinc-300"
                          >
                            <i className="fa-solid fa-xmark text-xs"></i>
                          </button>
                        </div>

                        {/* Row 1: Playback Speed (submenu) */}
                        <button
                          type="button"
                          data-testid="watch-settings-speed-row"
                          onClick={() => setWatchSettingsPage('speed')}
                          className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <i className="fa-solid fa-gauge-high w-5 text-center text-zinc-300 text-sm"></i>
                            <span className="text-sm font-medium text-white">Playback speed</span>
                          </div>
                          <div className="flex items-center gap-2 text-xs text-zinc-400 shrink-0">
                            <span
                              data-testid="watch-speed-badge"
                              className="font-semibold text-white tabular-nums"
                            >
                              {playbackSpeed === 0
                                ? 'Paused'
                                : Math.abs(playbackSpeed - 1) < 0.02
                                ? 'Normal'
                                : `${Number(playbackSpeed.toFixed(2))}x`}
                            </span>
                            <i className="fa-solid fa-chevron-right text-[10px]"></i>
                          </div>
                        </button>

                        {/* Row 2: Quality (submenu, when streaming online) */}
                        {!useOfflinePlayback && (
                          <button
                            type="button"
                            data-testid="watch-settings-quality-row"
                            onClick={() => setWatchSettingsPage('quality')}
                            className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <i className="fa-solid fa-sliders w-5 text-center text-zinc-300 text-sm"></i>
                              <span className="text-sm font-medium text-white">Quality</span>
                            </div>
                            <div className="flex items-center gap-2 text-xs text-zinc-400 shrink-0">
                              <span className="font-semibold text-white">
                                {actualVideoQuality && actualVideoQuality !== streamQuality
                                  ? `${streamQuality} (${actualVideoQuality})`
                                  : streamQuality}
                              </span>
                              <i className="fa-solid fa-chevron-right text-[10px]"></i>
                            </div>
                          </button>
                        )}

                        {/* Row 2b: Volume & 200% Loudness Boost */}
                        <div className="px-3 py-3 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5 my-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <i
                                className={`fa-solid ${
                                  isMuted || playerVolume === 0 ? 'fa-volume-xmark text-zinc-400' : 'fa-volume-high text-amber-300'
                                } w-5 text-center text-sm`}
                              ></i>
                              <span className="text-sm font-medium text-white">Volume &amp; Boost</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {playerVolume > 100 && !isMuted && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 text-[10px] font-bold uppercase tracking-wide">
                                  Boost
                                </span>
                              )}
                              <span
                                data-testid="watch-volume-value-label"
                                className="text-xs font-bold tabular-nums text-white"
                              >
                                {isMuted ? 'Muted' : `${playerVolume}%`}
                              </span>
                            </div>
                          </div>
                          <input
                            type="range"
                            data-testid="watch-volume-slider"
                            aria-label="Volume and 200 percent loudness boost"
                            min={0}
                            max={200}
                            step={5}
                            value={isMuted ? 0 : playerVolume}
                            onChange={(e) => applyWatchVolume(Number(e.target.value))}
                            className="w-full h-1.5 accent-amber-400 cursor-pointer"
                          />
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] text-zinc-400">0%</span>
                            <div className="flex items-center gap-1.5">
                              {[100, 150, 200].map((preset) => {
                                const active = !isMuted && playerVolume === preset;
                                return (
                                  <button
                                    key={preset}
                                    type="button"
                                    data-testid={`watch-volume-preset-${preset}`}
                                    onClick={() => applyWatchVolume(preset)}
                                    className={`px-2 py-0.5 rounded-lg text-[11px] font-bold tabular-nums cursor-pointer transition-colors ${
                                      active
                                        ? preset > 100
                                          ? 'bg-amber-500 text-black'
                                          : 'bg-white text-black'
                                        : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                                    }`}
                                  >
                                    {preset}%
                                  </button>
                                );
                              })}
                            </div>
                            <span className="text-[10px] text-amber-300 font-semibold">200% Max</span>
                          </div>
                          {playerEngine === 'shielded' && !useOfflinePlayback && playerVolume > 100 && (
                            <p className="text-[10px] text-amber-300/90 leading-snug">
                              Embed mode caps at 100% — use Download for full 200% boost.
                            </p>
                          )}
                        </div>

                        {/* Row 3: Rotate Screen */}
                        <button
                          type="button"
                          data-testid="watch-rotate-btn"
                          onClick={() => {
                            closeWatchSettingsMenu();
                            handleToggleRotateLandscape();
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <i className="fa-solid fa-mobile-screen-button rotate-90 w-5 text-center text-zinc-300 text-sm"></i>
                            <span className="text-sm font-medium text-white">
                              {isRotatedLandscape ? 'Exit Landscape' : 'Rotate to Landscape'}
                            </span>
                          </div>
                          <span className="text-xs font-semibold text-zinc-400 shrink-0">
                            {isRotatedLandscape ? 'Landscape' : 'Portrait'}
                          </span>
                        </button>

                        {/* Row 4: Full Screen */}
                        <button
                          type="button"
                          data-testid="watch-fullscreen-btn"
                          onClick={() => {
                            closeWatchSettingsMenu();
                            handleToggleNativeFullscreen();
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <i className={`fa-solid ${isNativeFullscreen ? 'fa-compress' : 'fa-expand'} w-5 text-center text-zinc-300 text-sm`}></i>
                            <span className="text-sm font-medium text-white">Full screen</span>
                          </div>
                          <span className="text-xs font-semibold text-zinc-400 shrink-0">
                            {isNativeFullscreen ? 'On' : 'Off'}
                          </span>
                        </button>

                        {/* Row 5: Auto-Rotate Toggle */}
                        <button
                          type="button"
                          data-testid="watch-autorotate-toggle"
                          onClick={async () => {
                            const next = !autoRotateEnabled;
                            if (next) {
                              dismissedAutoLandscapeRef.current = false;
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
                          className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <i className="fa-solid fa-arrows-rotate w-5 text-center text-zinc-300 text-sm"></i>
                            <span className="text-sm font-medium text-white">Auto-rotate screen</span>
                          </div>
                          <span
                            className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                              autoRotateEnabled ? 'bg-red-600 justify-end' : 'bg-zinc-600 justify-start'
                            }`}
                          >
                            <span className="w-4 h-4 rounded-full bg-white shadow" />
                          </span>
                        </button>

                        {/* Row 6: Background Play & Small-Screen PiP Toggle */}
                        <button
                          type="button"
                          data-testid="watch-bg-pip-toggle"
                          onClick={() => {
                            const next = !backgroundPlayEnabled;
                            setBackgroundPlayEnabled(next);
                            backgroundPlayEnabledRef.current = next;
                            try {
                              localStorage.setItem('nova_watch_bg_pip', next ? 'true' : 'false');
                            } catch {}
                            if (offlineVideoRef.current) {
                              try {
                                (offlineVideoRef.current as any).autoPictureInPicture = next;
                              } catch {}
                            }
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <i className="fa-solid fa-clone w-5 text-center text-zinc-300 text-sm"></i>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-white">Background &amp; mini PiP</p>
                              <p className="text-[11px] text-zinc-400">Keep playing when leaving app</p>
                            </div>
                          </div>
                          <span
                            className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                              backgroundPlayEnabled ? 'bg-red-600 justify-end' : 'bg-zinc-600 justify-start'
                            }`}
                          >
                            <span className="w-4 h-4 rounded-full bg-white shadow" />
                          </span>
                        </button>

                        {/* Row 7: Silent Above 2x Toggle */}
                        <button
                          type="button"
                          data-testid="watch-turbo-mute-toggle"
                          onClick={() => {
                            const next = !muteAbove2x;
                            muteAbove2xRef.current = next;
                            setMuteAbove2x(next);
                            syncMuteForSpeed(speedRef.current, next);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <i className={`fa-solid ${muteAbove2x ? 'fa-volume-xmark' : 'fa-volume-high'} w-5 text-center text-zinc-300 text-sm`}></i>
                            <span className="text-sm font-medium text-white">Mute audio above 2x</span>
                          </div>
                          <span
                            className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                              muteAbove2x ? 'bg-red-600 justify-end' : 'bg-zinc-600 justify-start'
                            }`}
                          >
                            <span className="w-4 h-4 rounded-full bg-white shadow" />
                          </span>
                        </button>
                      </div>
                    )}

                    {watchSettingsPage === 'speed' && (
                      <div className="p-4 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setWatchSettingsPage('main')}
                            className="flex items-center gap-2 text-sm font-bold text-white hover:text-zinc-300 cursor-pointer"
                          >
                            <i className="fa-solid fa-arrow-left text-xs"></i>
                            <span>Playback speed</span>
                          </button>
                          <button
                            type="button"
                            onClick={closeWatchSettingsMenu}
                            aria-label="Close speed settings"
                            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer text-zinc-300"
                          >
                            <i className="fa-solid fa-xmark text-xs"></i>
                          </button>
                        </div>

                        {/* YouTube-style Center Speed Value */}
                        <div className="text-center py-1">
                          <span className="text-2xl font-bold font-display tabular-nums text-white">
                            {playbackSpeed === 0 ? 'Paused' : `${Number(playbackSpeed.toFixed(2))}x`}
                          </span>
                          <p className="text-[11px] text-zinc-400 mt-0.5">
                            {speedHudDisplay.detailBadge}
                          </p>
                        </div>

                        {/* YouTube-style (-) [Slider] (+) */}
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            aria-label="Decrease speed"
                            onClick={() => applyWatchSpeed(Math.max(0, Number((playbackSpeed - 0.25).toFixed(2))))}
                            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <i className="fa-solid fa-minus text-xs"></i>
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={4}
                            step={0.05}
                            value={playbackSpeed}
                            aria-label="Playback Speed"
                            data-testid="watch-speed-slider"
                            onChange={(e) => applyWatchSpeed(parseFloat(e.target.value))}
                            className="flex-1 accent-white cursor-pointer"
                          />
                          <button
                            type="button"
                            aria-label="Increase speed"
                            onClick={() => applyWatchSpeed(Math.min(4, Number((playbackSpeed + 0.25).toFixed(2))))}
                            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <i className="fa-solid fa-plus text-xs"></i>
                          </button>
                        </div>

                        {/* Clean Preset Grid */}
                        <div className="grid grid-cols-4 gap-2 pt-1">
                          {SPEED_PRESETS.map((preset) => {
                            const isSelected = Math.abs(playbackSpeed - preset) < 0.03;
                            return (
                              <button
                                key={preset}
                                type="button"
                                data-testid={`watch-speed-preset-${preset}`}
                                onClick={() => applyWatchSpeed(preset)}
                                className={`py-2 px-2 rounded-full text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-white text-black'
                                    : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                                }`}
                              >
                                {preset === 0 ? '0.0x' : preset === 1 ? '1x Normal' : `${preset}x`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {watchSettingsPage === 'quality' && (
                      <div className="p-3 space-y-1">
                        <div className="flex items-center justify-between px-2 py-2 border-b border-white/10 mb-1">
                          <button
                            type="button"
                            onClick={() => setWatchSettingsPage('main')}
                            className="flex items-center gap-2 text-sm font-bold text-white hover:text-zinc-300 cursor-pointer"
                          >
                            <i className="fa-solid fa-arrow-left text-xs"></i>
                            <span>Quality</span>
                          </button>
                          <button
                            type="button"
                            onClick={closeWatchSettingsMenu}
                            aria-label="Close quality settings"
                            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer text-zinc-300"
                          >
                            <i className="fa-solid fa-xmark text-xs"></i>
                          </button>
                        </div>

                        {([
                          { id: '1080p', label: '1080p Full HD', desc: 'Crispest Full HD picture' },
                          { id: '720p', label: '720p HD', desc: 'Sharp HD picture quality' },
                          { id: '480p', label: '480p Standard', desc: 'Clear quality & balanced data' },
                          { id: '360p', label: '360p Data Saver', desc: 'Fastest load & low data use' }
                        ] as const).map((opt) => {
                          const active = streamQuality === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`watch-stream-quality-${opt.id}`}
                              onClick={() => {
                                if (playerEngineRef.current === 'shielded' && !useOfflinePlaybackRef.current) {
                                  const absTime = Math.floor(playerTimeRef.current || 0);
                                  const ytKey = mapQualityToYouTubeKey(opt.id);
                                  setYtStartAnchorSec(absTime);
                                  setActualVideoQuality(null);
                                  setStreamError(false);
                                  setPlayerBuffering(true);
                                  setStreamQuality(opt.id);
                                  setYtReloadNonce((n) => n + 1);
                                  sendYtCommand('setPlaybackQualityRange', [ytKey, ytKey]);
                                  sendYtCommand('setPlaybackQuality', [ytKey]);
                                } else {
                                  const vid = offlineVideoRef.current;
                                  const absTime = streamStartOffsetRef.current + (vid?.currentTime || 0);
                                  const isUnseekableLiveFrag = Boolean(vid && !Number.isFinite(vid.duration));
                                  if (isUnseekableLiveFrag && absTime >= 1) {
                                    const anchor = Math.floor(absTime);
                                    pendingSeekTimeRef.current = null;
                                    streamStartOffsetRef.current = anchor;
                                    setStreamStartOffsetSec(anchor);
                                  } else {
                                    pendingSeekTimeRef.current = absTime > 0.4 ? absTime : null;
                                    streamStartOffsetRef.current = 0;
                                    setStreamStartOffsetSec(0);
                                  }
                                  autoRetriedStreamRef.current = '';
                                  nativeLoadedRef.current = false;
                                  setActualVideoQuality(null);
                                  setStreamError(false);
                                  setPlayerBuffering(true);
                                  setStreamRetryTick(0);
                                  setStreamQuality(opt.id);
                                }
                                try {
                                  localStorage.setItem('nova_watch_stream_quality', opt.id);
                                } catch {}
                                closeWatchSettingsMenu();
                                onShowToast?.(`Switching video quality to ${opt.id}...`, 'info');
                              }}
                              className="w-full flex items-center justify-between gap-3 px-3 py-3 rounded-2xl hover:bg-white/10 transition-colors cursor-pointer text-left"
                            >
                              <div>
                                <p className="text-sm font-semibold text-white">{opt.label}</p>
                                <p className="text-[11px] text-zinc-400">{opt.desc}</p>
                              </div>
                              {active && <i className="fa-solid fa-check text-white text-sm"></i>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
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
                    data-testid="watch-player-settings-toggle"
                    onClick={() => openWatchSettingsMenu('main')}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-gear text-xs"></i>
                    <span>
                      Settings ({playbackSpeed === 0 ? 'Paused' : `${Number(playbackSpeed.toFixed(2))}x`})
                    </span>
                  </button>
                  {!isEmbedOnlyVideoId(activeVideo.videoId) && (
                  <>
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
                          nativeLoadedRef.current = false;
                          setPlayerEngine('native');
                          playerEngineRef.current = 'native';
                          setYtStartAnchorSec(Math.floor(liveSec || 0));
                          setUseOfflinePlayback(false);
                          revokeActiveOfflineUrl();
                        } else {
                          const liveSec = offlineVideoRef.current?.currentTime || playerTimeRef.current || playbackTimeSec;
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
                  </>
                  )}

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
                <span>Loading video queue...</span>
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

      {/* VIEW 6: NOVA MUSIFY SECTION (Mounted once opened so music continues in background flow) */}
      {(hasOpenedMusify || viewMode === 'musify') && (
        <div className={viewMode === 'musify' ? 'block' : 'hidden'}>
          <NovaMusifyView
            currentUser={currentUser}
            isOnline={effectiveOnline}
            externalPauseTick={musifyExternalPauseTick}
            onMusifyPlaybackStart={pauseWatchVideoForMusify}
            onShowToast={onShowToast}
          />
        </div>
      )}
    </section>
  );
};
