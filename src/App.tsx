import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import {
  User,
  Post,
  Story,
  Reel,
  DownloadRequestItem,
  Message,
  FloatingWatchSession
} from './types/index.ts';
import { api, clearAuthToken } from './services/api.ts';
import { Splash } from './components/Splash.tsx';
import { AuthModal, DEFAULT_HUMAN_AVATAR } from './components/AuthModal.tsx';
import { Navbar } from './components/Navbar.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { FeedView } from './components/FeedView.tsx';
import { PermissionModal } from './components/PermissionModal.tsx';
import { ProblemReportSection } from './components/ProblemReportSection.tsx';
import { FloatingWatchMiniPlayer } from './components/FloatingWatchMiniPlayer.tsx';
import { NovaViewErrorBoundary } from './components/NovaViewErrorBoundary.tsx';
import {
  classifyNovaInAppUrl,
  filterBlockedItemsForViewer,
  isMasterAdminUser,
  resolveInAppBackAction
} from './utils/socialLogic.ts';
import { triggerMediaDownload } from './utils/downloadHelper.ts';
import { consumeTopBackHandler, ensureInAppBackGuard } from './utils/backNavigation.ts';
import { realtime } from './services/realtime.ts';
import {
  discardPrimedCallMediaStream,
  primeCallMediaStream,
  stopAndSuppressCallRingtone
} from './utils/callAudioManager.ts';
import {
  applyHardAppUpdate,
  getClientBuildId,
  readLastUpdateAttempt,
  shouldAutoUpdateToBuild
} from './utils/appUpdater.ts';
import { registerWatchDownloadToast } from './utils/watchDownloadManager.ts';

const ExploreView = lazy(() => import('./components/ExploreView.tsx').then((m) => ({ default: m.ExploreView })));
const ReelsView = lazy(() => import('./components/ReelsView.tsx').then((m) => ({ default: m.ReelsView })));
const WatchView = lazy(() => import('./components/WatchView.tsx').then((m) => ({ default: m.WatchView })));
const WebSearchView = lazy(() => import('./components/WebSearchView.tsx').then((m) => ({ default: m.WebSearchView })));
const MessagesView = lazy(() => import('./components/MessagesView.tsx').then((m) => ({ default: m.MessagesView })));
const SpacesView = lazy(() => import('./components/SpacesView.tsx').then((m) => ({ default: m.SpacesView })));
const ProfileView = lazy(() => import('./components/ProfileView.tsx').then((m) => ({ default: m.ProfileView })));
const StoryViewer = lazy(() => import('./components/StoryViewer.tsx').then((m) => ({ default: m.StoryViewer })));
const CreatePostModal = lazy(() => import('./components/CreatePostModal.tsx').then((m) => ({ default: m.CreatePostModal })));
const CallModal = lazy(() => import('./components/CallModal.tsx').then((m) => ({ default: m.CallModal })));
const AdminPanel = lazy(() => import('./components/AdminPanel.tsx').then((m) => ({ default: m.AdminPanel })));
const InstallModal = lazy(() => import('./components/InstallModal.tsx').then((m) => ({ default: m.InstallModal })));
const RequestsView = lazy(() => import('./components/RequestsView.tsx').then((m) => ({ default: m.RequestsView })));
const AiAssistantView = lazy(() => import('./components/AiAssistantView.tsx').then((m) => ({ default: m.AiAssistantView })));
const LiveMapView = lazy(() => import('./components/LiveMapView.tsx').then((m) => ({ default: m.LiveMapView })));
const InAppBrowserModal = lazy(() => import('./components/InAppBrowserModal.tsx').then((m) => ({ default: m.InAppBrowserModal })));

const ViewLoadingSkeleton: React.FC<{ label?: string }> = ({ label = 'Loading view...' }) => (
  <div className="max-w-3xl mx-auto px-4 py-12 flex flex-col items-center justify-center gap-3 text-zinc-500 dark:text-zinc-400">
    <div className="w-8 h-8 rounded-full border-2 border-zinc-300 dark:border-zinc-700 border-t-indigo-500 animate-spin" />
    <span className="text-xs font-medium">{label}</span>
  </div>
);

interface ToastItem {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [currentTab, setCurrentTab] = useState('feed');
  const [viewProfileUid, setViewProfileUid] = useState<string | null>(null);
  const [activeChatUser, setActiveChatUser] = useState<User | null>(null);

  // Data
  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [reels, setReels] = useState<Reel[]>([]);
  const [storyViewerIndex, setStoryViewerIndex] = useState<number | null>(null);
  const [focusedReelId, setFocusedReelId] = useState<string | null>(null);
  const [focusedPostId, setFocusedPostId] = useState<string | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState<{
    type: 'reel' | 'post' | 'story';
    id: string;
  } | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const reelId = params.get('reel');
      if (reelId) return { type: 'reel', id: reelId };
      const postId = params.get('post');
      if (postId) return { type: 'post', id: postId };
      const storyId = params.get('story');
      if (storyId) return { type: 'story', id: storyId };
    } catch {}
    return null;
  });

  // Modals & Universal In-App Routing
  const [floatingWatchSession, setFloatingWatchSession] = useState<FloatingWatchSession | null>(null);
  const [resumeWatchSession, setResumeWatchSession] = useState<FloatingWatchSession | null>(null);
  const watchSnapshotRef = useRef<FloatingWatchSession | null>(null);
  const [showCreatePost, setShowCreatePost] = useState(false);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [inAppBrowserTarget, setInAppBrowserTarget] = useState<{ url: string; title?: string } | null>(null);
  const [pendingWatchTarget, setPendingWatchTarget] = useState<{
    videoId?: string;
    channelUrl?: string;
    channelName?: string;
    channelId?: string;
  } | null>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isStandaloneInstalled, setIsStandaloneInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true)
  );
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Download Permissions (incoming requests to approve & outgoing requests for auto-download)
  const [downloadRequests, setDownloadRequests] = useState<{
    incoming: DownloadRequestItem[];
    outgoing: DownloadRequestItem[];
  }>({ incoming: [], outgoing: [] });

  // Calling
  const [activeCall, setActiveCall] = useState<{
    callId: string;
    targetUser: User;
    type: 'voice' | 'video';
    isIncoming?: boolean;
    incomingSdp?: any;
    incomingNegotiationId?: string;
  } | null>(null);

  const [incomingCallInvite, setIncomingCallInvite] = useState<{
    callId: string;
    callerId: string;
    callerName: string;
    callerUsername?: string;
    callerAvatar: string;
    callType: 'voice' | 'video';
    sdp: any;
    negotiationId?: string;
  } | null>(null);

  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [pendingAppUpdateBuildId, setPendingAppUpdateBuildId] = useState<string | null>(null);
  const [isApplyingAppUpdate, setIsApplyingAppUpdate] = useState(false);

  const lastSeqRef = useRef(0);
  const activeCallRef = useRef<any>(null);
  const incomingCallInviteRef = useRef<any>(null);
  const currentTabRef = useRef(currentTab);
  const activeChatUserRef = useRef(activeChatUser);
  const triggeredAutoDownloadIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    incomingCallInviteRef.current = incomingCallInvite;
  }, [incomingCallInvite]);

  useEffect(() => {
    currentTabRef.current = currentTab;
  }, [currentTab]);

  useEffect(() => {
    activeChatUserRef.current = activeChatUser;
  }, [activeChatUser]);

  // Centralized in-app Back navigation guard: backing out of Reels, Stories, Modals, Chats,
  // or Profile always navigates cleanly inside NOVA instead of exiting straight out of the app.
  const appBackState = {
    showInstallModal,
    showPermissionModal,
    incomingCallInvite: !!incomingCallInvite,
    activeCall: !!activeCall,
    storyViewerOpen: storyViewerIndex !== null,
    showCreatePost,
    hasActiveChat: !!activeChatUser,
    hasViewProfile: !!viewProfileUid,
    currentTab
  };
  const appBackStateRef = useRef(appBackState);
  appBackStateRef.current = appBackState;

  useEffect(() => {
    if (!currentUser) return;
    if (resolveInAppBackAction(appBackState) !== 'stay_on_feed') {
      ensureInAppBackGuard();
    }
  }, [
    currentUser?.uid,
    showInstallModal,
    showPermissionModal,
    incomingCallInvite,
    activeCall,
    storyViewerIndex,
    showCreatePost,
    activeChatUser,
    viewProfileUid,
    currentTab
  ]);

  useEffect(() => {
    if (!currentUser) return;
    const handlePopState = () => {
      if (consumeTopBackHandler()) {
        // Re-arm guard if another sub-view/modal remains open underneath
        setTimeout(() => {
          if (resolveInAppBackAction(appBackStateRef.current) !== 'stay_on_feed') {
            ensureInAppBackGuard();
          }
        }, 0);
        return;
      }

      const action = resolveInAppBackAction(appBackStateRef.current);
      if (action === 'close_install_modal') {
        setShowInstallModal(false);
      } else if (action === 'close_permission_modal') {
        setShowPermissionModal(false);
      } else if (action === 'decline_incoming_call') {
        setIncomingCallInvite(null);
      } else if (action === 'end_active_call') {
        setActiveCall(null);
      } else if (action === 'close_story_viewer') {
        setStoryViewerIndex(null);
      } else if (action === 'close_create_post') {
        setShowCreatePost(false);
      } else if (action === 'close_active_chat') {
        setActiveChatUser(null);
      } else if (action === 'navigate_feed') {
        setViewProfileUid(null);
        setCurrentTab('feed');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentUser?.uid]);

  // Show Toast helper
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = 'toast_' + Date.now() + '_' + Math.random().toString(36).substring(2, 5);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  useEffect(() => {
    registerWatchDownloadToast(showToast);
    return () => registerWatchDownloadToast(null);
  }, []);

  // Global listener for revoked/expired HMAC session tokens from API or WebSocket close 4001
  useEffect(() => {
    const handleSessionRevoked = (evt: Event) => {
      const detail = (evt as CustomEvent<{ reason?: string }>).detail;
      realtime.disconnect();
      clearAuthToken();
      if (activeCallRef.current?.callId) {
        stopAndSuppressCallRingtone(activeCallRef.current.callId);
        discardPrimedCallMediaStream(activeCallRef.current.callId);
      }
      setActiveCall(null);
      setIncomingCallInvite(null);
      setShowCreatePost(false);
      setStoryViewerIndex(null);
      setFloatingWatchSession(null);
      watchSnapshotRef.current = null;
      localStorage.removeItem('nova_user_session');
      setCurrentUser(null);
      setUnreadMessagesCount(0);
      showToast(detail?.reason || 'Your session expired. Please sign in again.', 'error');
    };
    window.addEventListener('nova:session-revoked', handleSessionRevoked);
    return () => window.removeEventListener('nova:session-revoked', handleSessionRevoked);
  }, []);

  const executeAutoDownloadIfNeeded = (reqs: DownloadRequestItem[], uid: string) => {
    for (const r of reqs) {
      if (
        r &&
        r.status === 'approved' &&
        !r.autoDownloaded &&
        !triggeredAutoDownloadIdsRef.current.has(r.id) &&
        r.mediaUrl
      ) {
        triggeredAutoDownloadIdsRef.current.add(r.id);
        showToast(
          `✅ @${r.ownerUsername || 'uploader'} approved your download! Auto-downloading...`,
          'success'
        );
        triggerMediaDownload(
          r.mediaUrl,
          `nova_${r.contentType}_${r.ownerUsername || 'media'}_${r.contentId}`,
          r.isVideo
        )
          .then(() => {
            api.markDownloadCompleted(r.id, uid).catch(() => {});
            setDownloadRequests((prev) => ({
              ...prev,
              outgoing: prev.outgoing.map((item) =>
                item.id === r.id ? { ...item, autoDownloaded: true } : item
              )
            }));
          })
          .catch(() => {});
      }
    }
  };

  // Restore saved session from localStorage on initial load & sync authoritative state from server
  useEffect(() => {
    const saved = localStorage.getItem('nova_user_session');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setCurrentUser(parsed);
        api
          .syncUser(parsed)
          .then((syncRes) => {
            if (syncRes && syncRes.user) {
              setCurrentUser(syncRes.user);
              localStorage.setItem('nova_user_session', JSON.stringify(syncRes.user));
            }
          })
          .catch((err: any) => {
            if (err?.revoked) {
              realtime.disconnect();
              localStorage.removeItem('nova_user_session');
              setCurrentUser(null);
              showToast(err.message || 'Your session is no longer active.', 'error');
            }
          });
      } catch {
        localStorage.removeItem('nova_user_session');
      }
    }
  }, []);

  // Periodic presence heartbeat, visibility focus ping, and reliable unload beacon cleanup
  useEffect(() => {
    if (!currentUser) return;
    const uid = currentUser.uid;

    const sendHeartbeat = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      api.pingPresence(uid, false).catch(() => {});
    };

    // Ping presence immediately and every 10 seconds while visible
    sendHeartbeat();
    const heartbeat = setInterval(sendHeartbeat, 10000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        realtime.connect(uid);
        api.pingPresence(uid, false).catch(() => {});
      }
    };

    const handleUnload = () => {
      api.pingPresenceOfflineBeacon(uid);
      realtime.disconnect();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [currentUser?.uid]);

  // Gently sync coarse/GPS location once per browser session for Live Map & Admin oversight
  useEffect(() => {
    if (!currentUser?.uid) return;
    const syncKey = `nova_loc_synced_${currentUser.uid}`;
    try {
      if (sessionStorage.getItem(syncKey)) return;
      sessionStorage.setItem(syncKey, '1');
    } catch {}

    let cancelled = false;
    const syncIp = async () => {
      try {
        const ipLoc = await api.getIpLocationFallback();
        if (cancelled) return;
        await api.updateUserLocation({
          uid: currentUser.uid,
          lat: ipLoc.lat,
          lng: ipLoc.lng,
          city: ipLoc.city,
          region: ipLoc.region,
          country: ipLoc.country,
          displayAddress: ipLoc.displayAddress,
          source: 'ip'
        });
      } catch {}
    };

    (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
          if (perm.state === 'granted' && 'geolocation' in navigator) {
            navigator.geolocation.getCurrentPosition(
              async (pos) => {
                if (cancelled) return;
                try {
                  const rev = await api.reverseGeocodeLocation(pos.coords.latitude, pos.coords.longitude);
                  await api.updateUserLocation({
                    uid: currentUser.uid,
                    lat: pos.coords.latitude,
                    lng: pos.coords.longitude,
                    accuracyMeters: pos.coords.accuracy,
                    city: rev.city,
                    region: rev.region,
                    country: rev.country,
                    displayAddress: rev.displayAddress,
                    source: 'gps'
                  });
                } catch {
                  await syncIp();
                }
              },
              () => {
                syncIp();
              },
              { enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }
            );
            return;
          }
        }
      } catch {}
      await syncIp();
    })();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid]);

  // Capture PWA beforeinstallprompt / appinstalled events and online connectivity
  useEffect(() => {
    const existingPrompt = (window as any).__novaDeferredPrompt;
    if (existingPrompt) {
      setDeferredPrompt(existingPrompt);
    }
    const handleReady = () => {
      if ((window as any).__novaDeferredPrompt) {
        setDeferredPrompt((window as any).__novaDeferredPrompt);
      }
    };
    const handleBeforeInstall = (e: any) => {
      e.preventDefault();
      (window as any).__novaDeferredPrompt = e;
      setDeferredPrompt(e);
    };
    const handleAppInstalled = () => {
      (window as any).__novaDeferredPrompt = null;
      setDeferredPrompt(null);
      setIsStandaloneInstalled(true);
      showToast('NOVA Phone App installed successfully!', 'success');
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('nova-pwa-ready', handleReady);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('nova-pwa-ready', handleReady);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleServerBuildId = (serverBuildId?: string | null) => {
    if (!serverBuildId) return;
    const prevAttempt = readLastUpdateAttempt();
    const decision = shouldAutoUpdateToBuild({
      clientBuildId: getClientBuildId(),
      serverBuildId,
      alreadyAttemptedBuildId: prevAttempt.buildId,
      lastAttemptAt: prevAttempt.timestamp,
      isFileProtocol: typeof window !== 'undefined' && window.location.protocol === 'file:',
      isOffline: typeof navigator !== 'undefined' && !navigator.onLine,
      isInActiveCall: Boolean(activeCallRef.current || incomingCallInviteRef.current)
    });

    if (decision.deferUntilCallEnds) {
      setPendingAppUpdateBuildId(serverBuildId);
      return;
    }

    if (decision.shouldUpdate) {
      setPendingAppUpdateBuildId(null);
      setIsApplyingAppUpdate(true);
      setTimeout(() => {
        applyHardAppUpdate(serverBuildId).catch(() => setIsApplyingAppUpdate(false));
      }, 900);
    }
  };

  // Automatic self-updater across all versions: detects republishes via /api/app/version polling,
  // focus/visibility resume, and reconnect events
  useEffect(() => {
    let cancelled = false;
    const checkVersion = async () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (typeof window !== 'undefined' && window.location.protocol === 'file:') return;
      const info = await api.getAppVersion();
      if (!cancelled && info?.buildId) {
        handleServerBuildId(info.buildId);
      }
    };

    const bootTimer = setTimeout(checkVersion, 2200);
    const pollTimer = setInterval(checkVersion, 45000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        checkVersion();
      }
    };
    const onFocusOrOnline = () => {
      checkVersion();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);
    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
    };
  }, []);

  // Apply deferred app update immediately as soon as any active voice/video call ends
  useEffect(() => {
    if (!activeCall && !incomingCallInvite && pendingAppUpdateBuildId) {
      handleServerBuildId(pendingAppUpdateBuildId);
    }
  }, [activeCall, incomingCallInvite, pendingAppUpdateBuildId]);

  // Load unread messages badge count
  const refreshUnreadCount = async (uid: string) => {
    try {
      const convs = await api.getConversations(uid);
      const total = convs.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
      setUnreadMessagesCount(total);
    } catch {}
  };

  // Fetch posts, stories, reels, download permissions & periodically sync active session without jittery re-renders
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    let lastPostsSig = '';
    let lastStoriesSig = '';
    let lastReelsSig = '';
    let lastUserSig = '';

    const loadFeedData = async (forceFull = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!forceFull && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const onWatchTab = !forceFull && currentTabRef.current === 'watch';
      try {
        if (onWatchTab) {
          // While watching video, keep network/CPU footprint minimal: only unread badge + lightweight session check
          const [convs, syncRes] = await Promise.all([
            api.getConversations(currentUser.uid),
            api.syncUser(currentUser)
          ]);
          if (cancelled) return;
          const nextUnread = convs.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
          setUnreadMessagesCount((prev) => (prev === nextUnread ? prev : nextUnread));
          if (syncRes?.user) {
            const { lastActive: _la, ...restUser } = syncRes.user;
            const userSig = JSON.stringify(restUser);
            if (userSig !== lastUserSig) {
              lastUserSig = userSig;
              setCurrentUser(syncRes.user);
              localStorage.setItem('nova_user_session', JSON.stringify(syncRes.user));
            }
          }
          return;
        }

        const [postsData, storiesData, reelsData, convs, dlData, syncRes] = await Promise.all([
          api.getPosts(currentUser.uid),
          api.getStories(currentUser.uid),
          api.getReels(currentUser.uid),
          api.getConversations(currentUser.uid),
          api.getDownloadRequests(currentUser.uid).catch(() => ({ incoming: [], outgoing: [] })),
          api.syncUser(currentUser)
        ]);
        if (cancelled) return;

        const postsSig = postsData.map((p) => `${p.id}:${p.editedAt || p.createdAt}:${p.likes?.length || 0}:${p.comments?.length || 0}:${p.totalViewsCount || 0}`).join('|');
        if (postsSig !== lastPostsSig) {
          lastPostsSig = postsSig;
          setPosts(postsData);
        }

        const storiesSig = storiesData.map((s) => `${s.id}:${s.createdAt}:${s.viewersCount || 0}:${s.totalViewsCount || 0}:${s.reactions?.length || 0}`).join('|');
        if (storiesSig !== lastStoriesSig) {
          lastStoriesSig = storiesSig;
          setStories(storiesData);
        }

        const reelsSig = reelsData.map((r) => `${r.id}:${r.createdAt}:${r.likes?.length || 0}:${r.totalViewsCount || 0}`).join('|');
        if (reelsSig !== lastReelsSig) {
          lastReelsSig = reelsSig;
          setReels(reelsData);
        }

        const nextUnread = convs.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
        setUnreadMessagesCount((prev) => (prev === nextUnread ? prev : nextUnread));
        setDownloadRequests((prev) => {
          const prevSig = JSON.stringify(prev);
          const nextSig = JSON.stringify(dlData);
          return prevSig === nextSig ? prev : dlData;
        });
        executeAutoDownloadIfNeeded(dlData.outgoing || [], currentUser.uid);

        if (syncRes?.user) {
          const { lastActive: _la, ...restUser } = syncRes.user;
          const userSig = JSON.stringify(restUser);
          if (userSig !== lastUserSig) {
            lastUserSig = userSig;
            setCurrentUser(syncRes.user);
            localStorage.setItem('nova_user_session', JSON.stringify(syncRes.user));
          }
        }
      } catch (err: any) {
        if (err?.revoked) {
          realtime.disconnect();
          localStorage.removeItem('nova_user_session');
          setCurrentUser(null);
          showToast(err.message || 'This session was signed out.', 'error');
        }
      }
    };

    loadFeedData(true);
    const interval = setInterval(() => loadFeedData(false), 12000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [currentUser?.uid]);

  // Real-time WebSocket + monotonic seq HTTP polling for calls and incoming messages
  useEffect(() => {
    if (!currentUser) {
      realtime.disconnect();
      return;
    }

    realtime.connect(currentUser.uid);
    const seenInviteIds = new Set<string>();

    const handleCallSignal = (sig: any, batchEndedCallIds?: Set<string>) => {
      if (!sig || sig.receiverId !== currentUser.uid) return;
      if (typeof sig.seq === 'number') {
        lastSeqRef.current = Math.max(lastSeqRef.current, sig.seq);
      }

      if (sig.type === 'call_invite') {
        if (seenInviteIds.has(sig.callId)) return;
        const wasEnded = batchEndedCallIds?.has(sig.callId);
        if (!wasEnded && !activeCallRef.current && !incomingCallInviteRef.current) {
          seenInviteIds.add(sig.callId);
          const invite = {
            callId: sig.callId,
            callerId: sig.callerId || sig.senderId,
            callerName: sig.callerName || 'NOVA Member',
            callerUsername: sig.callerUsername || 'member',
            callerAvatar: sig.callerAvatar || DEFAULT_HUMAN_AVATAR,
            callType: sig.callType || 'voice',
            sdp: sig.sdp,
            negotiationId: sig.negotiationId || sig.signalMessage?.negotiationId
          };
          incomingCallInviteRef.current = invite;
          setIncomingCallInvite(invite);
          // Notify caller immediately that callee's device is online and ringing
          api.sendCallSignal({
            callId: sig.callId,
            type: 'call_ringing',
            receiverId: invite.callerId,
            senderId: currentUser.uid
          }).catch(() => {});
        }
      } else if (sig.type === 'call_ended') {
        stopAndSuppressCallRingtone(sig.callId);
        discardPrimedCallMediaStream(sig.callId);
        if (incomingCallInviteRef.current && incomingCallInviteRef.current.callId === sig.callId) {
          incomingCallInviteRef.current = null;
          setIncomingCallInvite(null);
          showToast('Call ended by caller', 'info');
        }
        if (activeCallRef.current && activeCallRef.current.callId === sig.callId) {
          activeCallRef.current = null;
          setActiveCall(null);
          showToast('Call ended', 'info');
        }
      }
    };

    const unsubscribe = realtime.subscribe((evt) => {
      if (!evt) return;
      if (evt.type === 'call:signal' && evt.signal) {
        handleCallSignal(evt.signal);
      } else if (evt.type === 'message:new' && evt.message) {
        const msg = evt.message;
        if (msg.receiverId === currentUser.uid && msg.senderId !== currentUser.uid) {
          const isViewingThisChat =
            currentTabRef.current === 'messages' &&
            activeChatUserRef.current?.uid === msg.senderId;
          const isAutoFollowNotice =
            msg.text === '👋 Requested to follow you.' ||
            msg.text === '✅ Accepted your follow request.' ||
            msg.text === '⚡ Started following you.';
          if (!isViewingThisChat) {
            setUnreadMessagesCount((c) => c + 1);
            if (!isAutoFollowNotice) {
              showToast(`💬 ${msg.senderName}: ${msg.text || 'Sent an attachment'}`, 'info');
            }
          }
        }
      } else if (evt.type === 'follow:request' && evt.user) {
        setCurrentUser(evt.user);
        localStorage.setItem('nova_user_session', JSON.stringify(evt.user));
        if (evt.fromUser?.username) {
          showToast(`🔔 @${evt.fromUser.username} requested to follow you`, 'info');
        }
      } else if (evt.type === 'follow:request_cancelled' && evt.user) {
        setCurrentUser(evt.user);
        localStorage.setItem('nova_user_session', JSON.stringify(evt.user));
      } else if (evt.type === 'follow:updated' && evt.user) {
        setCurrentUser(evt.user);
        localStorage.setItem('nova_user_session', JSON.stringify(evt.user));
        if (evt.action === 'accept' && evt.byUser?.username) {
          showToast(`✅ @${evt.byUser.username} accepted your follow request!`, 'success');
        }
      } else if (evt.type === 'download:requested' && evt.request) {
        const reqItem = evt.request as DownloadRequestItem;
        setDownloadRequests((prev) => ({
          ...prev,
          incoming: [reqItem, ...prev.incoming.filter((r) => r.id !== reqItem.id)]
        }));
        showToast(
          `📥 @${reqItem.requesterUsername} requested permission to download your ${reqItem.contentType}`,
          'info'
        );
      } else if (evt.type === 'download:approved' && evt.request) {
        const reqItem = evt.request as DownloadRequestItem;
        setDownloadRequests((prev) => ({
          ...prev,
          outgoing: [reqItem, ...prev.outgoing.filter((r) => r.id !== reqItem.id)]
        }));
        executeAutoDownloadIfNeeded([reqItem], currentUser.uid);
      } else if (evt.type === 'download:declined' && evt.request) {
        const reqItem = evt.request as DownloadRequestItem;
        setDownloadRequests((prev) => ({
          ...prev,
          outgoing: [reqItem, ...prev.outgoing.filter((r) => r.id !== reqItem.id)]
        }));
        showToast(
          `❌ @${reqItem.ownerUsername || 'uploader'} declined your download request.`,
          'error'
        );
      } else if (evt.type === 'download:updated' && evt.request) {
        const reqItem = evt.request as DownloadRequestItem;
        setDownloadRequests((prev) => ({
          incoming: prev.incoming.map((r) => (r.id === reqItem.id ? reqItem : r)),
          outgoing: prev.outgoing.map((r) => (r.id === reqItem.id ? reqItem : r))
        }));
      } else if (evt.type === 'download:removed' && evt.id) {
        setDownloadRequests((prev) => ({
          incoming: prev.incoming.filter((r) => r.id !== evt.id),
          outgoing: prev.outgoing.filter((r) => r.id !== evt.id)
        }));
      } else if (evt.type === 'download:cleared') {
        api.getDownloadRequests(currentUser.uid).then(setDownloadRequests).catch(() => {});
      } else if (evt.type === 'user:blocked_updated') {
        const blockedId = evt.targetUid || evt.byUid;
        if (blockedId && evt.action === 'block') {
          setPosts((prev) => prev.filter((p) => p.authorId !== blockedId));
          setStories((prev) => prev.filter((s) => s.authorId !== blockedId));
          setReels((prev) => prev.filter((r) => r.authorId !== blockedId));
        }
        api
          .syncUser(currentUser)
          .then((syncRes) => {
            if (syncRes?.user) {
              setCurrentUser(syncRes.user);
              localStorage.setItem('nova_user_session', JSON.stringify(syncRes.user));
            }
          })
          .catch(() => {});
      } else if ((evt.type === 'connected' || evt.type === 'pong') && evt.buildId) {
        handleServerBuildId(String(evt.buildId));
      }
    });

    const pollSignals = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        const { signals, sessionRevoked, latestSeq } = await api.pollCallSignals(currentUser.uid, {
          sinceSeq: lastSeqRef.current
        });
        if (sessionRevoked) {
          realtime.disconnect();
          localStorage.removeItem('nova_user_session');
          setCurrentUser(null);
          showToast('You were signed out because your session was ended from settings.', 'error');
          return;
        }
        if (latestSeq > lastSeqRef.current && signals.length === 0) {
          lastSeqRef.current = latestSeq;
        }
        if (!signals || signals.length === 0) return;

        const batchEnded = new Set<string>(
          signals.filter((s: any) => s.type === 'call_ended').map((s: any) => s.callId)
        );
        for (const sig of signals) {
          handleCallSignal(sig, batchEnded);
        }
      } catch {}
    };

    pollSignals();
    const interval = setInterval(pollSignals, 500);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [currentUser?.uid]);

  // Resolve pending shared Reel, Post, or Story deep link once user is signed in
  useEffect(() => {
    if (!currentUser || !pendingDeepLink) return;
    const link = pendingDeepLink;
    setPendingDeepLink(null);
    try {
      const cleanUrl = window.location.pathname || '/';
      window.history.replaceState({}, '', cleanUrl);
    } catch {}

    api
      .getSharedContent(link.type, link.id, currentUser.uid)
      .then((res) => {
        if (link.type === 'reel' && res?.item) {
          const sharedReel = res.item as Reel;
          setReels((prev) => [sharedReel, ...prev.filter((r) => r.id !== sharedReel.id)]);
          setFocusedReelId(sharedReel.id);
          setCurrentTab('reels');
        } else if (link.type === 'post' && res?.item) {
          const sharedPost = res.item as Post;
          setPosts((prev) => [sharedPost, ...prev.filter((p) => p.id !== sharedPost.id)]);
          setFocusedPostId(sharedPost.id);
          setCurrentTab('feed');
        } else if (link.type === 'story' && res?.item) {
          const sharedStory = res.item as Story;
          setStories((prev) => [sharedStory, ...prev.filter((s) => s.id !== sharedStory.id)]);
          setStoryViewerIndex(0);
        }
      })
      .catch((err: any) => {
        showToast(err?.message || 'Unable to open shared link.', 'error');
      });
  }, [currentUser?.uid, pendingDeepLink]);

  // Handle Auth Success
  const handleAuthSuccess = (user: User) => {
    setCurrentUser(user);
    localStorage.setItem('nova_user_session', JSON.stringify(user));
  };

  // Handle Logout
  const handleLogout = () => {
    const uid = currentUser?.uid;
    if (uid) {
      api.logoutSession(uid).catch(() => {});
    }
    realtime.disconnect();
    clearAuthToken();
    setActiveCall(null);
    setIncomingCallInvite(null);
    setCurrentUser(null);
    setUnreadMessagesCount(0);
    setFloatingWatchSession(null);
    watchSnapshotRef.current = null;
    localStorage.removeItem('nova_user_session');
    showToast('Signed out successfully.', 'info');
  };

  // Navigate to tab (automatically keeps Watch video floating when moving to another tab)
  const handleNavigate = (tab: string) => {
    if (currentTab === 'watch' && tab !== 'watch' && watchSnapshotRef.current) {
      setFloatingWatchSession(watchSnapshotRef.current);
      watchSnapshotRef.current = null;
    }
    if (tab === 'watch' && floatingWatchSession) {
      setResumeWatchSession(floatingWatchSession);
      setFloatingWatchSession(null);
    }
    setCurrentTab(tab);
    setViewProfileUid(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // View a user profile
  const handleViewProfile = (uid: string) => {
    setViewProfileUid(uid);
    setCurrentTab('profile');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Start chat with user
  const handleStartChat = (targetUser: User) => {
    setActiveChatUser(targetUser);
    setCurrentTab('messages');
    setViewProfileUid(null);
  };

  // Initiate Call (prime mic/camera synchronously inside the user tap gesture)
  const handleInitiateCall = (targetUser: User, type: 'voice' | 'video') => {
    if (activeCallRef.current || incomingCallInviteRef.current) {
      showToast('A call is already active. End the current call first.', 'info');
      return;
    }
    const callId = 'call_' + Date.now() + '_' + Math.random().toString(36).substring(2, 5);
    primeCallMediaStream(callId, type);
    setActiveCall({
      callId,
      targetUser,
      type
    });
  };

  // Accept Incoming Call (stop caller ringing immediately via call_accepted + prime media synchronously)
  const handleAcceptIncomingCall = async () => {
    if (!incomingCallInvite) return;
    const callId = incomingCallInvite.callId;
    stopAndSuppressCallRingtone(callId);
    primeCallMediaStream(callId, incomingCallInvite.callType);

    if (currentUser) {
      api
        .sendCallSignal({
          callId,
          type: 'call_accepted',
          receiverId: incomingCallInvite.callerId,
          senderId: currentUser.uid
        })
        .catch(() => {});
    }

    const caller: User = {
      uid: incomingCallInvite.callerId,
      fullName: incomingCallInvite.callerName,
      username: incomingCallInvite.callerUsername || 'member',
      avatar: incomingCallInvite.callerAvatar,
      followersCount: 0,
      followingCount: 0,
      followers: [],
      following: []
    };

    setActiveCall({
      callId,
      targetUser: caller,
      type: incomingCallInvite.callType,
      isIncoming: true,
      incomingSdp: incomingCallInvite.sdp,
      incomingNegotiationId: incomingCallInvite.negotiationId
    });

    setIncomingCallInvite(null);
  };

  // Decline Incoming Call
  const handleDeclineIncomingCall = async () => {
    if (!incomingCallInvite || !currentUser) return;
    stopAndSuppressCallRingtone(incomingCallInvite.callId);
    discardPrimedCallMediaStream(incomingCallInvite.callId);
    try {
      await api.sendCallSignal({
        callId: incomingCallInvite.callId,
        type: 'call_ended',
        receiverId: incomingCallInvite.callerId,
        senderId: currentUser.uid
      });
    } catch {
      // silent
    }
    setIncomingCallInvite(null);
    showToast('Call declined', 'info');
  };

  const isAdmin = isMasterAdminUser(currentUser);
  const allDownloadRequests = [...downloadRequests.incoming, ...downloadRequests.outgoing];
  const pendingDownloadsCount = downloadRequests.incoming.filter((r) => r.status === 'pending').length;
  const visibleStories = currentUser ? filterBlockedItemsForViewer(stories, currentUser) : stories;

  const handleDownloadRequestCreated = (reqItem: DownloadRequestItem) => {
    setDownloadRequests((prev) => ({
      ...prev,
      outgoing: [reqItem, ...prev.outgoing.filter((r) => r.id !== reqItem.id)]
    }));
  };

  const handleDownloadCompleted = (requestId: string) => {
    setDownloadRequests((prev) => ({
      ...prev,
      outgoing: prev.outgoing.map((r) => (r.id === requestId ? { ...r, autoDownloaded: true } : r))
    }));
  };

  const handleOpenSharedContent = async (shared: NonNullable<Message['sharedContent']>) => {
    if (!currentUser) return;
    try {
      const res = await api.getSharedContent(shared.type, shared.id, currentUser.uid);
      if (shared.type === 'reel' && res?.item) {
        const sharedReel = res.item as Reel;
        setReels((prev) => [sharedReel, ...prev.filter((r) => r.id !== sharedReel.id)]);
        setFocusedReelId(sharedReel.id);
        handleNavigate('reels');
        return;
      }
      if (shared.type === 'post' && res?.item) {
        const sharedPost = res.item as Post;
        setPosts((prev) => [sharedPost, ...prev.filter((p) => p.id !== sharedPost.id)]);
        setFocusedPostId(sharedPost.id);
        handleNavigate('feed');
        return;
      }
      if (shared.type === 'story' && res?.item) {
        const sharedStory = res.item as Story;
        setStories((prev) => [sharedStory, ...prev.filter((s) => s.id !== sharedStory.id)]);
        setStoryViewerIndex(0);
      }
    } catch (err: any) {
      showToast(err?.message || 'Unable to open shared content.', 'error');
    }
  };

  const openUrlInsideNova = (rawUrl: string, title?: string): boolean => {
    const cls = classifyNovaInAppUrl(rawUrl);
    if (cls.kind === 'invalid') {
      showToast('Invalid or unsupported link.', 'error');
      return false;
    }
    if (cls.kind === 'nova_shared') {
      setInAppBrowserTarget(null);
      handleOpenSharedContent({ type: cls.contentType, id: cls.id } as any);
      return true;
    }
    if (cls.kind === 'youtube_video') {
      setInAppBrowserTarget(null);
      setPendingWatchTarget({ videoId: cls.videoId });
      handleNavigate('watch');
      return true;
    }
    if (cls.kind === 'youtube_channel') {
      setInAppBrowserTarget(null);
      setPendingWatchTarget({
        channelUrl: cls.url,
        channelId: cls.identifier.type === 'channelId' ? cls.identifier.value : undefined,
        channelName: cls.identifier.value
      });
      handleNavigate('watch');
      return true;
    }
    setInAppBrowserTarget({ url: cls.url, title });
    return true;
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[#F8F9FA] dark:bg-[#0A0A0C] text-zinc-900 dark:text-zinc-100 font-sans antialiased selection:bg-[#0095F6] selection:text-white transition-colors duration-200">
      
      {/* 1. Splash Screen with Logo and "Powered by park.co.in" */}
      {showSplash && <Splash onFinish={() => setShowSplash(false)} />}

      {/* 2. Authentication Modal (Login required before accessing any NOVA section, including Search) */}
      {!currentUser ? (
        <AuthModal
          onAuthSuccess={handleAuthSuccess}
          onShowToast={showToast}
        />
      ) : (
        <div className="min-h-screen min-h-[100dvh] flex flex-col w-full max-w-full overflow-x-clip bg-[#F8F9FA] dark:bg-[#0A0A0C] text-zinc-900 dark:text-zinc-100 transition-colors duration-200">
          {/* Top Navigation */}
          <Navbar
            currentUser={currentUser}
            unreadMessagesCount={unreadMessagesCount}
            pendingRequestsCount={(currentUser.requested || []).length + pendingDownloadsCount}
            onUpdateCurrentUser={(updated) => {
              setCurrentUser(updated);
              localStorage.setItem('nova_user_session', JSON.stringify(updated));
            }}
            onNavigate={handleNavigate}
            onViewProfile={handleViewProfile}
            onStartChat={handleStartChat}
            onOpenCreatePost={() => setShowCreatePost(true)}
            onOpenInstallModal={isAdmin ? () => setShowInstallModal(true) : undefined}
            onInstallPwaApp={
              !isStandaloneInstalled
                ? async () => {
                    const p =
                      deferredPrompt ||
                      (typeof window !== 'undefined' ? (window as any).__novaDeferredPrompt : null);
                    if (p && typeof p.prompt === 'function') {
                      try {
                        await p.prompt();
                        const choice = await p.userChoice;
                        if (choice?.outcome === 'accepted') {
                          setDeferredPrompt(null);
                          (window as any).__novaDeferredPrompt = null;
                        }
                        return;
                      } catch {}
                    }
                    const isIos =
                      typeof navigator !== 'undefined' &&
                      /iphone|ipad|ipod/i.test(navigator.userAgent);
                    showToast(
                      isIos
                        ? 'Safari mein Share dabayein aur "Add to Home Screen" chunein.'
                        : 'Chrome menu (⋮) kholein aur "Install app" chunein ("Create shortcut" nahi) taaki sirf NOVA logo dikhe.',
                      'info'
                    );
                  }
                : undefined
            }
            onLogout={handleLogout}
            onShowToast={showToast}
          />

          {/* Main App Layout */}
          <div className="flex-1 max-w-7xl w-full max-w-full mx-auto flex overflow-x-clip pt-0">
            {/* Desktop Left Sidebar & Mobile Bottom Navigation */}
            <Sidebar
              currentTab={currentTab}
              currentUser={currentUser}
              unreadMessagesCount={unreadMessagesCount}
              pendingRequestsCount={(currentUser.requested || []).length + pendingDownloadsCount}
              onNavigate={handleNavigate}
              onViewProfile={handleViewProfile}
              onOpenCreatePost={() => setShowCreatePost(true)}
            />

            {/* Dynamic View Panels */}
            <main id="main-content" className="flex-1 min-w-0 max-w-full overflow-x-clip pb-24 lg:pb-8">
              <NovaViewErrorBoundary key={currentTab} viewName={currentTab}>
                <Suspense fallback={<ViewLoadingSkeleton />}>
                  {currentTab === 'feed' && (
                <FeedView
                  currentUser={currentUser}
                  posts={posts}
                  stories={visibleStories}
                  reels={reels}
                  downloadRequests={allDownloadRequests}
                  onDownloadRequestCreated={handleDownloadRequestCreated}
                  onDownloadCompleted={handleDownloadCompleted}
                  focusedPostId={focusedPostId}
                  onClearFocusedPost={() => setFocusedPostId(null)}
                  onOpenStoryViewer={(idx) => setStoryViewerIndex(idx)}
                  onOpenReel={(reelId) => {
                    setFocusedReelId(reelId);
                    handleNavigate('reels');
                  }}
                  onViewProfile={handleViewProfile}
                  onOpenCreatePost={() => setShowCreatePost(true)}
                  onNavigate={handleNavigate}
                  onOpenInAppUrl={openUrlInsideNova}
                  onPostCreated={(newP) => setPosts((prev) => [newP, ...prev])}
                  onPostUpdated={(upP) =>
                    setPosts((prev) => prev.map((p) => (p.id === upP.id ? upP : p)))
                  }
                  onPostDeleted={(pid) =>
                    setPosts((prev) => prev.filter((p) => p.id !== pid))
                  }
                  onStoryCreated={(newS) => setStories((prev) => [newS, ...prev])}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'websearch' && (
                <WebSearchView
                  currentUser={currentUser}
                  onOpenInAppUrl={openUrlInsideNova}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'ai' && (
                <AiAssistantView mode="ai" currentUser={currentUser} onOpenInAppUrl={openUrlInsideNova} />
              )}

              {currentTab === 'support' && (
                <AiAssistantView mode="support" currentUser={currentUser} onOpenInAppUrl={openUrlInsideNova} />
              )}

              {currentTab === 'explore' && (
                <ExploreView
                  currentUser={currentUser}
                  posts={posts}
                  reels={reels}
                  onOpenReel={(reelId) => {
                    setFocusedReelId(reelId);
                    setCurrentTab('reels');
                  }}
                  onOpenPost={(postId) => {
                    setFocusedPostId(postId);
                    setCurrentTab('feed');
                  }}
                  onViewProfile={handleViewProfile}
                  onStartChat={handleStartChat}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'reels' && (
                <ReelsView
                  currentUser={currentUser}
                  reels={reels}
                  downloadRequests={allDownloadRequests}
                  onDownloadRequestCreated={handleDownloadRequestCreated}
                  onDownloadCompleted={handleDownloadCompleted}
                  onReelsChange={setReels}
                  initialReelId={focusedReelId}
                  onClearInitialReel={() => setFocusedReelId(null)}
                  onBackToFeed={() => handleNavigate('feed')}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'watch' && (
                <WatchView
                  currentUser={currentUser}
                  isOnline={isOnline}
                  pendingWatchTarget={pendingWatchTarget}
                  onClearPendingWatchTarget={() => setPendingWatchTarget(null)}
                  resumeSession={resumeWatchSession}
                  onClearResumeSession={() => setResumeWatchSession(null)}
                  onFloatMiniPlayer={(session) => {
                    watchSnapshotRef.current = null;
                    setFloatingWatchSession(session);
                    setCurrentTab('feed');
                  }}
                  onActivePlaybackSnapshot={(snapshot) => {
                    watchSnapshotRef.current = snapshot;
                  }}
                  onOpenInAppUrl={openUrlInsideNova}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'map' && (
                <LiveMapView currentUser={currentUser} showToast={showToast} />
              )}

              {currentTab === 'messages' && (
                <MessagesView
                  currentUser={currentUser}
                  activeTargetUser={activeChatUser}
                  onSelectUser={(u) => {
                    setActiveChatUser(u);
                    if (currentUser) refreshUnreadCount(currentUser.uid);
                  }}
                  onInitiateCall={(user, type) => handleInitiateCall(user, type)}
                  onUpdateCurrentUser={(updated) => {
                    setCurrentUser(updated);
                    localStorage.setItem('nova_user_session', JSON.stringify(updated));
                  }}
                  onOpenSharedContent={handleOpenSharedContent}
                  onViewProfile={handleViewProfile}
                  onOpenInAppUrl={openUrlInsideNova}
                  onShowToast={showToast}
                  onConversationsRefresh={() => {
                    if (currentUser) refreshUnreadCount(currentUser.uid);
                  }}
                />
              )}

              {currentTab === 'requests' && (
                <RequestsView
                  currentUser={currentUser}
                  onUpdateCurrentUser={(updated) => {
                    setCurrentUser(updated);
                    localStorage.setItem('nova_user_session', JSON.stringify(updated));
                  }}
                  onViewProfile={handleViewProfile}
                  onStartChat={handleStartChat}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'spaces' && (
                <SpacesView onShowToast={showToast} />
              )}

              {currentTab === 'profile' && (
                <ProfileView
                  targetUid={viewProfileUid || currentUser.uid}
                  currentUser={currentUser}
                  allPosts={posts}
                  allReels={reels}
                  allStories={stories}
                  onOpenReel={(reelId) => {
                    setFocusedReelId(reelId);
                    setCurrentTab('reels');
                  }}
                  onUpdateCurrentUser={(updated) => {
                    setCurrentUser(updated);
                    localStorage.setItem('nova_user_session', JSON.stringify(updated));
                  }}
                  onStartChat={handleStartChat}
                  onLogout={handleLogout}
                  onOpenInAppUrl={openUrlInsideNova}
                  onShowToast={showToast}
                />
              )}

              {currentTab === 'info' && (
                <section
                  data-testid="app-info-section"
                  aria-label="App Information"
                  className="max-w-2xl mx-auto px-4 py-6 sm:py-10"
                >
                  <div className="bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 sm:p-8 shadow-sm text-center space-y-3">
                    <p className="text-base font-bold text-zinc-950 dark:text-white">
                      Welcomes you to NOVA Medial
                    </p>
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      Made by park.co.in
                    </p>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
                      Admin Email: parknovaserver@gmail.com
                    </p>
                  </div>

                  <ProblemReportSection
                    currentUser={currentUser}
                    onShowToast={showToast}
                    onOpenMap={() => handleNavigate('map')}
                    onOpenInAppUrl={openUrlInsideNova}
                  />
                </section>
              )}

                  {currentTab === 'admin' && currentUser?.role === 'admin' && (
                    <AdminPanel
                      currentUser={currentUser}
                      onViewProfile={handleViewProfile}
                      onOpenInAppUrl={openUrlInsideNova}
                      onShowToast={showToast}
                    />
                  )}
                </Suspense>
              </NovaViewErrorBoundary>
            </main>
          </div>
        </div>
      )}

      {/* Fullscreen Uncropped Story Viewer */}
      {storyViewerIndex !== null && currentUser && (
        <NovaViewErrorBoundary viewName="Story Viewer">
          <Suspense fallback={null}>
            <StoryViewer
              stories={visibleStories}
              currentIndex={storyViewerIndex}
              currentUser={currentUser}
              downloadRequests={allDownloadRequests}
              onDownloadRequestCreated={handleDownloadRequestCreated}
              onDownloadCompleted={handleDownloadCompleted}
              onClose={() => setStoryViewerIndex(null)}
              onStoryUpdated={(upS) => {
                setStories((prev) => prev.map((s) => (s.id === upS.id ? upS : s)));
              }}
              onStoryDeleted={(sid) => {
                setStories((prev) => prev.filter((s) => s.id !== sid));
              }}
              onSendMessage={async (receiverId, text) => {
                await api.sendMessage({
                  senderId: currentUser.uid,
                  receiverId,
                  text
                });
              }}
              onShowToast={showToast}
            />
          </Suspense>
        </NovaViewErrorBoundary>
      )}

      {/* Create Post Modal */}
      {showCreatePost && currentUser && (
        <NovaViewErrorBoundary viewName="Create Post">
          <Suspense fallback={null}>
            <CreatePostModal
              currentUser={currentUser}
              onClose={() => setShowCreatePost(false)}
              onPostCreated={(newP) => setPosts((prev) => [newP, ...prev])}
              onShowToast={showToast}
            />
          </Suspense>
        </NovaViewErrorBoundary>
      )}

      {/* Permission Guide Modal */}
      <PermissionModal
        isOpen={showPermissionModal}
        onClose={() => setShowPermissionModal(false)}
        onShowToast={showToast}
      />

      {/* Active Call Modal */}
      {activeCall && currentUser && (
        <NovaViewErrorBoundary viewName="Call Studio">
          <Suspense fallback={null}>
            <CallModal
              currentUser={currentUser}
              activeCall={activeCall}
              onEndCall={() => {
                stopAndSuppressCallRingtone(activeCall.callId);
                discardPrimedCallMediaStream(activeCall.callId);
                setActiveCall(null);
              }}
              onShowToast={showToast}
            />
          </Suspense>
        </NovaViewErrorBoundary>
      )}

      {/* Incoming Call Studio Ringing Overlay */}
      {incomingCallInvite && (
        <div
          data-testid="incoming-call-overlay"
          className="fixed inset-0 z-50 h-[100dvh] w-full bg-[#090d16]/96 backdrop-blur-2xl flex flex-col items-center justify-between px-6 py-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] text-white"
          style={{
            background:
              'radial-gradient(circle at 50% 38%, rgba(56, 189, 248, 0.14), rgba(15, 23, 42, 0.65) 45%, #090d16 82%)'
          }}
        >
          <div className="flex items-center gap-2 text-xs text-slate-300/90">
            <i className="fa-solid fa-lock text-[10px] text-emerald-400"></i>
            <span>End-to-end encrypted</span>
            <span aria-hidden="true">·</span>
            <span>Incoming {incomingCallInvite.callType === 'video' ? 'HD Video' : 'HD Voice'} Call</span>
          </div>

          <div className="flex flex-col items-center text-center my-auto">
            <div className="relative w-32 h-32 sm:w-36 sm:h-36 mb-6">
              <div className="absolute -inset-3 rounded-full border border-emerald-400/25 bg-emerald-500/10 animate-ping" />
              <img
                src={incomingCallInvite.callerAvatar}
                alt={incomingCallInvite.callerName}
                className="w-full h-full rounded-full object-cover ring-2 ring-white/25 relative z-10 shadow-2xl"
              />
            </div>

            <h3 className="text-2xl sm:text-3xl font-bold font-display text-white tracking-tight">
              {incomingCallInvite.callerName}
            </h3>
            <p className="text-sm text-slate-400 mt-1">
              @{incomingCallInvite.callerUsername || 'member'}
            </p>
          </div>

          <div className="flex items-center justify-center gap-12 sm:gap-16">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                data-testid="incoming-call-decline-btn"
                aria-label="Decline call"
                onClick={handleDeclineIncomingCall}
                className="w-16 h-16 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center text-xl shadow-xl shadow-rose-600/35 active:scale-95 transition-all cursor-pointer"
                title="Decline"
              >
                <i className="fa-solid fa-phone-slash"></i>
              </button>
              <span className="text-xs font-medium text-slate-300">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                data-testid="incoming-call-accept-btn"
                aria-label="Accept call"
                onClick={handleAcceptIncomingCall}
                className="w-16 h-16 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center text-xl shadow-xl shadow-emerald-500/35 active:scale-95 transition-all cursor-pointer"
                title="Accept Call"
              >
                <i className={`fa-solid ${incomingCallInvite.callType === 'video' ? 'fa-video' : 'fa-phone'}`}></i>
              </button>
              <span className="text-xs font-medium text-slate-200">Accept</span>
            </div>
          </div>
        </div>
      )}

      {/* Offline Status Banner */}
      {!isOnline && (
        <div
          data-testid="app-offline-banner"
          className="fixed bottom-20 lg:bottom-5 left-4 lg:left-auto lg:right-6 z-50 flex items-center gap-2.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-white shadow-lg"
        >
          <span className="h-2 w-2 rounded-full bg-white" />
          <span>Offline Mode</span>
          <button
            type="button"
            data-testid="app-offline-watch-btn"
            onClick={() => handleNavigate('watch')}
            className="px-2 py-0.5 rounded-lg bg-black/25 hover:bg-black/40 text-[11px] font-bold cursor-pointer transition-colors"
          >
            Offline Videos
          </button>
        </div>
      )}

      {/* Safe Phone App & Admin Package Install Modal (Admin Only) */}
      {isAdmin && showInstallModal && (
        <Suspense fallback={null}>
          <InstallModal
            isOpen={showInstallModal}
            isAdmin={isAdmin}
            onClose={() => setShowInstallModal(false)}
            deferredPrompt={deferredPrompt}
            onOpenInAppUrl={openUrlInsideNova}
            onShowToast={showToast}
          />
        </Suspense>
      )}

      {/* Global In-App Browser Modal (Opens any web/external link inside NOVA) */}
      {inAppBrowserTarget && (
        <Suspense fallback={null}>
          <InAppBrowserModal
            target={inAppBrowserTarget}
            onClose={() => setInAppBrowserTarget(null)}
            onRouteSpecialUrl={(u, t) => openUrlInsideNova(u, t)}
            onShowToast={showToast}
          />
        </Suspense>
      )}

      {/* YouTube-Style Floating Movable/Resizable PiP Mini-Player */}
      {currentUser && floatingWatchSession && currentTab !== 'watch' && (
        <FloatingWatchMiniPlayer
          session={floatingWatchSession}
          onClose={() => setFloatingWatchSession(null)}
          onReturnToWatch={(updated) => {
            setFloatingWatchSession(null);
            setResumeWatchSession(updated);
            setCurrentTab('watch');
            setViewProfileUid(null);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onShowToast={showToast}
        />
      )}

      {/* Auto-Update Notice Banner (Shown briefly while updating or deferred during active calls) */}
      {(isApplyingAppUpdate || pendingAppUpdateBuildId) && (
        <div
          data-testid="nova-auto-update-banner"
          className="fixed bottom-20 sm:bottom-6 right-4 z-[60] max-w-xs w-auto bg-zinc-900/95 border border-purple-500/40 text-zinc-100 rounded-xl shadow-2xl px-3.5 py-2.5 flex items-center gap-3 backdrop-blur-md"
        >
          <i className={`fa-solid ${isApplyingAppUpdate ? 'fa-rotate fa-spin text-purple-400' : 'fa-arrow-up-from-bracket text-emerald-400'} text-sm`} />
          <div className="text-xs leading-snug">
            <div className="font-semibold">
              {isApplyingAppUpdate ? 'Updating NOVA to latest version...' : 'New NOVA update ready'}
            </div>
            {!isApplyingAppUpdate && (
              <div className="text-[11px] text-zinc-400">Will apply automatically after your call</div>
            )}
          </div>
          {!isApplyingAppUpdate && pendingAppUpdateBuildId && (
            <button
              type="button"
              onClick={() => {
                setIsApplyingAppUpdate(true);
                applyHardAppUpdate(pendingAppUpdateBuildId).catch(() => setIsApplyingAppUpdate(false));
              }}
              className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-semibold cursor-pointer shrink-0"
            >
              Update
            </button>
          )}
        </div>
      )}

      {/* Toast Notification Container */}
      <div className="fixed top-16 sm:top-20 right-4 z-50 flex flex-col gap-2 pointer-events-none max-w-sm w-full px-3">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`px-4 py-3 rounded-2xl shadow-xl flex items-center gap-3 text-xs font-semibold pointer-events-auto transform transition-all duration-300 animate-slide-in ${
              toast.type === 'success'
                ? 'bg-emerald-600 text-white'
                : toast.type === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-purple-600 text-white'
            }`}
          >
            <i
              className={`fa-solid ${
                toast.type === 'success'
                  ? 'fa-circle-check'
                  : toast.type === 'error'
                  ? 'fa-triangle-exclamation'
                  : 'fa-bolt'
              }`}
            ></i>
            <span className="flex-1">{toast.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
