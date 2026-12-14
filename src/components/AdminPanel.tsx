import React, { useState, useEffect } from 'react';
import {
  User,
  AdminUserItem,
  AdminOverview,
  Post,
  BannedRecord,
  Message,
  AdminUserInspection,
  WebSearchLogEntry,
  SearchAuditMode,
  ProblemReportRecord,
  UserLocationRecord,
  EmailApprovalRequest
} from '../types/index.ts';
import { api } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import { filterWebSearchAuditLogs, buildReportGmailComposeUrl, PROBLEM_REPORT_TARGET_EMAIL } from '../utils/socialLogic.ts';
import {
  filterAndSortAdminUsers,
  formatAdminPresenceLastSeen,
  resolveAdminRowOnlineState,
  summarizeAdminPresenceCounts
} from '../utils/presence.ts';

interface AdminPanelProps {
  currentUser: User;
  onViewProfile: (uid: string) => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const AUDIT_MODE_META: Record<SearchAuditMode, { label: string; badgeClass: string }> = {
  web: { label: 'Web Search', badgeClass: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' },
  ai: { label: 'Google AI Mode', badgeClass: 'bg-sky-500/15 text-sky-400 border border-sky-500/30' },
  youtube: { label: 'YouTube Search', badgeClass: 'bg-red-500/15 text-red-400 border border-red-500/30' },
  users: { label: 'People Search', badgeClass: 'bg-indigo-500/15 text-indigo-400 border border-indigo-500/30' },
  explore: { label: 'Explore Search', badgeClass: 'bg-purple-500/15 text-purple-400 border border-purple-500/30' },
  ai_chat: { label: 'AI Chat', badgeClass: 'bg-amber-500/15 text-amber-400 border border-amber-500/30' }
};

export const AdminPanel: React.FC<AdminPanelProps> = ({
  currentUser,
  onViewProfile,
  onOpenInAppUrl,
  onShowToast
}) => {
  const [activeTab, setActiveTab] = useState<
    'active_users' | 'blocked_users' | 'posts' | 'bans' | 'search_logs' | 'locations' | 'reports' | 'email_requests' | 'security'
  >('active_users');
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [presenceFilter, setPresenceFilter] = useState<'all' | 'online' | 'offline' | 'deactivated'>('all');
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [searchLogs, setSearchLogs] = useState<WebSearchLogEntry[]>([]);
  const [logSearchFilter, setLogSearchFilter] = useState('');
  const [logModeFilter, setLogModeFilter] = useState<'all' | SearchAuditMode>('all');
  const [selectedLogIds, setSelectedLogIds] = useState<Set<string>>(new Set());

  // Non-IITDH Email Signup Requests state
  const [emailRequests, setEmailRequests] = useState<EmailApprovalRequest[]>([]);
  const [emailRequestFilter, setEmailRequestFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [decidingEmailRequestId, setDecidingEmailRequestId] = useState<string | null>(null);

  // Live User Locations & Problem Reports state
  const [locations, setLocations] = useState<UserLocationRecord[]>([]);
  const [selectedLocationUid, setSelectedLocationUid] = useState<string | null>(null);
  const [reports, setReports] = useState<ProblemReportRecord[]>([]);
  const [reportTargetGmail, setReportTargetGmail] = useState(PROBLEM_REPORT_TARGET_EMAIL);
  const [reportSmtpConfigured, setReportSmtpConfigured] = useState(false);
  const [expandedReportPhoto, setExpandedReportPhoto] = useState<string | null>(null);

  // Admin 4-Layer Gmail Security state (Triple Verification + Fourth Another Gmail)
  const [tripleGmailInput, setTripleGmailInput] = useState(currentUser.tripleVerificationEmail || '');
  const [fourthGmailInput, setFourthGmailInput] = useState(currentUser.fourthVerificationEmail || '');
  const [tripleSetupOtp, setTripleSetupOtp] = useState('');
  const [fourthSetupOtp, setFourthSetupOtp] = useState('');
  const [triplePreviewOtp, setTriplePreviewOtp] = useState('');
  const [fourthPreviewOtp, setFourthPreviewOtp] = useState('');
  const [sendingSetupLayer, setSendingSetupLayer] = useState<'triple' | 'fourth' | null>(null);
  const [savingAdminGmails, setSavingAdminGmails] = useState(false);
  const [adminSecurityStatus, setAdminSecurityStatus] = useState<{
    twoStepEnabled: boolean;
    tripleVerificationEmail: string;
    fourthVerificationEmail: string;
    smtpConfigured: boolean;
  }>({
    twoStepEnabled: !!currentUser.twoStepEnabled,
    tripleVerificationEmail: currentUser.tripleVerificationEmail || '',
    fourthVerificationEmail: currentUser.fourthVerificationEmail || '',
    smtpConfigured: false
  });

  // Ban confirmation modal
  const [banTarget, setBanTarget] = useState<AdminUserItem | null>(null);
  const [banReason, setBanReason] = useState('Violating community guidelines');
  const [isBanning, setIsBanning] = useState(false);

  // In-app delete post confirmation
  const [postToDelete, setPostToDelete] = useState<string | null>(null);
  const [isDeletingPost, setIsDeletingPost] = useState(false);

  // User Permanent Purge confirmation
  const [userToPurge, setUserToPurge] = useState<AdminUserItem | null>(null);
  const [isPurgingUser, setIsPurgingUser] = useState(false);

  // Unbanning state
  const [unbanningEmail, setUnbanningEmail] = useState<string | null>(null);
  const [isCleaningNonExistent, setIsCleaningNonExistent] = useState(false);

  // User Messages & Activity Inspection
  const [inspectionData, setInspectionData] = useState<AdminUserInspection | null>(null);
  const [loadingInspection, setLoadingInspection] = useState(false);
  const [msgFilterQuery, setMsgFilterQuery] = useState('');

  // Admin-only credentials & 2-Step password visibility toggles per uid
  const [revealedCredsUids, setRevealedCredsUids] = useState<Set<string>>(new Set());
  const toggleRevealCreds = (uid: string) => {
    setRevealedCredsUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const handleInspectUser = async (targetUid: string) => {
    setLoadingInspection(true);
    try {
      const data = await api.getAdminUserMessages(currentUser.uid, targetUid);
      setInspectionData(data);
      setMsgFilterQuery('');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to inspect user activity', 'error');
    } finally {
      setLoadingInspection(false);
    }
  };

  const handleAdminPurgeMessage = async (messageId: string) => {
    try {
      await api.adminPurgeMessage(currentUser.uid, messageId);
      onShowToast('Message permanently purged from database', 'success');
      if (inspectionData) {
        setInspectionData({
          ...inspectionData,
          messages: inspectionData.messages.filter(m => m.id !== messageId),
          totalCount: Math.max(0, inspectionData.totalCount - 1)
        });
      }
    } catch {
      onShowToast('Failed to purge message', 'error');
    }
  };

  const handleConfirmPurgeUser = async () => {
    if (!userToPurge) return;
    setIsPurgingUser(true);
    try {
      await api.adminPurgeUser(currentUser.uid, userToPurge.uid);
      onShowToast(`User @${userToPurge.username} permanently erased from NOVA!`, 'success');
      setUsers(prev => prev.filter(u => u.uid !== userToPurge.uid));
      setUserToPurge(null);
      if (inspectionData?.user.uid === userToPurge.uid) {
        setInspectionData(null);
      }
    } catch (err: any) {
      onShowToast(err.message || 'Failed to permanently purge user', 'error');
    } finally {
      setIsPurgingUser(false);
    }
  };

  // Silent server refresh helper (never overwrites existing users with partial localStorage fallback)
  const refreshAdminDirectorySilently = async () => {
    try {
      const [usersData, overviewData] = await Promise.all([
        api.getAdminUsers(currentUser.uid, { allowFallback: false }),
        api.getAdminOverview(currentUser.uid, { allowFallback: false })
      ]);
      setUsers(usersData.users);
      setOverview(overviewData);
      setNowTick(overviewData.serverTime || usersData.serverTime || Date.now());
    } catch {}
  };

  // Load admin data
  const loadAdminData = async () => {
    setLoading(true);
    try {
      const [usersData, overviewData, postsData, secData, logsData, reportsData, locationsData, emailRequestsData] = await Promise.all([
        api.getAdminUsers(currentUser.uid, { allowFallback: false }),
        api.getAdminOverview(currentUser.uid, { allowFallback: false }),
        api.getPosts(),
        api.getAdminSecurityGmails(currentUser.uid).catch(() => null),
        api.getAdminWebSearchLogs(currentUser.uid).catch(() => []),
        api.getAdminProblemReports(currentUser.uid).catch(() => ({
          reports: [],
          targetAdminEmail: PROBLEM_REPORT_TARGET_EMAIL,
          smtpConfigured: false
        })),
        api.getAdminUserLocations(currentUser.uid).catch(() => []),
        api.getAdminEmailRequests(currentUser.uid).catch(() => ({ success: false, requests: [], counts: { total: 0, pending: 0, approved: 0, rejected: 0 } }))
      ]);
      setUsers(usersData.users);
      setOverview(overviewData);
      setNowTick(overviewData.serverTime || usersData.serverTime || Date.now());
      setPosts(postsData);
      setSearchLogs(Array.isArray(logsData) ? logsData : []);
      setReports(Array.isArray(reportsData?.reports) ? reportsData.reports : []);
      setReportTargetGmail(reportsData?.targetAdminEmail || PROBLEM_REPORT_TARGET_EMAIL);
      setReportSmtpConfigured(Boolean(reportsData?.smtpConfigured));
      setEmailRequests(Array.isArray(emailRequestsData?.requests) ? emailRequestsData.requests : []);
      const locList = Array.isArray(locationsData) ? locationsData : [];
      setLocations(locList);
      if (locList.length > 0) {
        setSelectedLocationUid((prev) => (prev && locList.some((l) => l.uid === prev) ? prev : locList[0].uid));
      }
      if (secData) {
        setTripleGmailInput(secData.tripleVerificationEmail || '');
        setFourthGmailInput(secData.fourthVerificationEmail || '');
        setAdminSecurityStatus({
          twoStepEnabled: !!secData.twoStepEnabled,
          tripleVerificationEmail: secData.tripleVerificationEmail || '',
          fourthVerificationEmail: secData.fourthVerificationEmail || '',
          smtpConfigured: !!secData.smtpConfigured
        });
      }
    } catch (err: any) {
      onShowToast(err.message || 'Failed to load administrator data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdminData();

    // Instant real-time WebSocket presence & new-account push for Admin
    const unsubscribe = realtime.subscribe((evt) => {
      if (!evt) return;
      if (evt.type === 'admin:users_changed') {
        void refreshAdminDirectorySilently();
        return;
      }
      if (evt.type !== 'presence:update' || !evt.uid) return;
      const evtNow = Number(evt.serverTime || Date.now());
      setNowTick(evtNow);
      let foundExisting = false;
      setUsers((prev) => {
        const next = prev.map((u) => {
          if (u.uid !== evt.uid) return u;
          foundExisting = true;
          return {
            ...u,
            isOnline: Boolean(evt.isOnline),
            activeConnections: Number(evt.activeConnections || 0),
            lastActive: Number(evt.lastActive || u.lastActive || 0),
            explicitOfflineAt: Number(evt.explicitOfflineAt || 0)
          };
        });
        return next;
      });
      if (!foundExisting) {
        void refreshAdminDirectorySilently();
      }
      if (typeof evt.onlineUsersCount === 'number') {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                onlineUsersCount: evt.onlineUsersCount,
                offlineUsersCount: evt.offlineUsersCount ?? prev.offlineUsersCount,
                serverTime: evtNow
              }
            : prev
        );
      }
    });

    // Lightweight silent refresh every 8s (no spinner flicker) + 5s local relative clock tick
    const silentSync = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshAdminDirectorySilently();
    }, 8000);

    const clockTick = setInterval(() => {
      setNowTick(Date.now());
    }, 5000);

    return () => {
      unsubscribe();
      clearInterval(silentSync);
      clearInterval(clockTick);
    };
  }, [currentUser.uid]);

  const handleSendAdminSetupOtp = async (layer: 'triple' | 'fourth') => {
    const emailTarget = (layer === 'triple' ? tripleGmailInput : fourthGmailInput).trim().toLowerCase();
    if (!emailTarget) {
      onShowToast(
        layer === 'triple'
          ? 'Enter your Triple Verification Gmail first.'
          : 'Enter your Fourth Verification Gmail first.',
        'error'
      );
      return;
    }
    if (layer === 'fourth' && emailTarget === tripleGmailInput.trim().toLowerCase()) {
      onShowToast('Fourth Verification Gmail must be a different Gmail from Triple Verification.', 'error');
      return;
    }
    setSendingSetupLayer(layer);
    try {
      const res = await api.sendAdminSetupGmailOtp(currentUser.uid, emailTarget, layer);
      if (layer === 'triple') {
        setTriplePreviewOtp(res.code || '');
        if (res.code && !tripleSetupOtp.trim()) {
          setTripleSetupOtp(res.code);
        }
      } else {
        setFourthPreviewOtp(res.code || '');
        if (res.code && !fourthSetupOtp.trim()) {
          setFourthSetupOtp(res.code);
        }
      }
      onShowToast(res.message, res.emailSent ? 'success' : 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to dispatch verification OTP.', 'error');
    } finally {
      setSendingSetupLayer(null);
    }
  };

  const handleSaveAdminSecurityGmails = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTriple = tripleGmailInput.trim().toLowerCase();
    const cleanFourth = fourthGmailInput.trim().toLowerCase();
    if (cleanTriple && cleanFourth && cleanTriple === cleanFourth) {
      onShowToast('Fourth Verification Gmail must be a different Gmail address from Triple Verification.', 'error');
      return;
    }
    setSavingAdminGmails(true);
    try {
      const res = await api.saveAdminSecurityGmails(currentUser.uid, {
        tripleVerificationEmail: cleanTriple,
        fourthVerificationEmail: cleanFourth,
        tripleOtp: tripleSetupOtp.trim() || undefined,
        fourthOtp: fourthSetupOtp.trim() || undefined
      });
      setAdminSecurityStatus((prev) => ({
        ...prev,
        tripleVerificationEmail: res.tripleVerificationEmail,
        fourthVerificationEmail: res.fourthVerificationEmail
      }));
      setTripleSetupOtp('');
      setFourthSetupOtp('');
      setTriplePreviewOtp('');
      setFourthPreviewOtp('');
      try {
        localStorage.setItem('nova_user_session', JSON.stringify(res.user));
      } catch {}
      onShowToast(res.message, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update Admin 4-Layer Security.', 'error');
    } finally {
      setSavingAdminGmails(false);
    }
  };

  const handleCleanupNonExistent = async () => {
    setIsCleaningNonExistent(true);
    try {
      const res = await api.adminCleanupNonExistent(currentUser.uid);
      onShowToast(res.message, res.removedCount > 0 ? 'success' : 'info');
      await loadAdminData();
    } catch (err: any) {
      onShowToast(err.message || 'Failed to clean non-existent accounts', 'error');
    } finally {
      setIsCleaningNonExistent(false);
    }
  };

  // Execute 1-Click Permanent Delete & Ban
  const handleConfirmBan = async () => {
    if (!banTarget) return;
    setIsBanning(true);
    try {
      const res = await api.adminBanUser(currentUser.uid, banTarget.uid, banReason);
      onShowToast(res.message, 'success');
      setUsers(prev => prev.map(u => u.uid === banTarget.uid ? { ...u, banned: true } : u));
      setBanTarget(null);
      await loadAdminData();
    } catch (err: any) {
      onShowToast(err.message || 'Failed to suspend user account', 'error');
    } finally {
      setIsBanning(false);
    }
  };

  // Recover / Restore account
  const handleRecoverUser = async (targetUid: string) => {
    try {
      const res = await api.adminRecoverUser(currentUser.uid, targetUid);
      onShowToast(res.message, 'success');
      setUsers(prev => prev.map(u => u.uid === targetUid ? { ...u, banned: false, deactivated: false } : u));
      await loadAdminData();
    } catch (err: any) {
      onShowToast(err.message || 'Failed to restore account', 'error');
    }
  };

  // Unban email
  const handleUnbanEmail = async (email: string) => {
    setUnbanningEmail(email);
    try {
      const res = await api.adminUnbanUser(currentUser.uid, email);
      onShowToast(res.message, 'success');
      await loadAdminData();
    } catch (err: any) {
      onShowToast(err.message || 'Failed to unban email', 'error');
    } finally {
      setUnbanningEmail(null);
    }
  };

  // Delete abusive post
  const handleConfirmDeletePost = async () => {
    if (!postToDelete) return;
    setIsDeletingPost(true);
    try {
      await api.adminDeletePost(currentUser.uid, postToDelete);
      onShowToast('Post permanently deleted from platform.', 'success');
      setPosts(prev => prev.filter(p => p.id !== postToDelete));
      if (overview) {
        setOverview({ ...overview, totalPosts: Math.max(0, overview.totalPosts - 1) });
      }
      setPostToDelete(null);
    } catch (err: any) {
      onShowToast(err.message || 'Failed to delete post', 'error');
    } finally {
      setIsDeletingPost(false);
    }
  };

  const activeUsers = users.filter(u => !u.banned && !u.deleted);
  const blockedUsers = users.filter(u => u.banned || u.deleted);
  const presenceSummary = summarizeAdminPresenceCounts(activeUsers, nowTick);
  const liveOnlineCount = presenceSummary.onlineCount;
  const liveOfflineCount = presenceSummary.offlineCount;
  const deactivatedCount = presenceSummary.deactivatedCount;

  const filteredActiveUsers = filterAndSortAdminUsers(
    activeUsers,
    presenceFilter,
    searchQuery,
    nowTick
  );

  const filteredBlockedUsers = filterAndSortAdminUsers(
    blockedUsers,
    'all',
    searchQuery,
    nowTick
  );

  return (
    <div className="max-w-6xl mx-auto py-6 px-4 space-y-6">
      
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-red-950/60 via-purple-950/70 to-slate-900 border border-red-500/30 p-6 sm:p-8 shadow-2xl">
        <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-red-600 via-rose-600 to-purple-600 flex items-center justify-center text-white shadow-xl shadow-red-600/30 text-2xl flex-shrink-0">
              <i className="fa-solid fa-shield-halved"></i>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl sm:text-3xl font-extrabold text-white font-display tracking-tight">
                  Admin Authority Control Center
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">
                  MASTER ADMIN
                </span>
              </div>
              <p className="text-xs sm:text-sm text-gray-300 mt-1">
                Full authority to oversee registered members, inspect posts and stories, and permanently delete and ban abusive accounts forever.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCleanupNonExistent}
              disabled={isCleaningNonExistent || loading}
              className="px-4 py-2 rounded-xl bg-red-600/90 hover:bg-red-600 disabled:opacity-60 text-white border border-red-400/40 text-xs font-bold flex items-center gap-2 shadow-lg shadow-red-600/20 transition-all"
            >
              <i className={`fa-solid ${isCleaningNonExistent ? 'fa-spinner fa-spin' : 'fa-user-xmark'}`}></i>
              <span>{isCleaningNonExistent ? 'Cleaning...' : 'Clean Non-Existing Users'}</span>
            </button>

            <button
              type="button"
              onClick={loadAdminData}
              disabled={loading}
              className="px-4 py-2 rounded-xl bg-gray-800/80 hover:bg-gray-700 text-gray-200 border border-gray-700 text-xs font-semibold flex items-center gap-2 shadow-sm transition-all"
            >
              <i className={`fa-solid fa-arrows-rotate ${loading ? 'fa-spin' : ''}`}></i>
              <span>Refresh Platform</span>
            </button>
          </div>
        </div>

        {/* Platform Overview Metrics */}
        {overview && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-6">
            <div className="p-3.5 rounded-2xl bg-black/40 border border-white/5 backdrop-blur-sm">
              <p className="text-[11px] text-gray-400 font-medium uppercase tracking-wider">Registered Accounts</p>
              <p className="text-xl font-black text-white mt-1">{overview.totalUsers}</p>
            </div>
            <div data-testid="admin-overview-online-card" className="p-3.5 rounded-2xl bg-black/40 border border-emerald-500/20 backdrop-blur-sm">
              <p className="text-[11px] text-emerald-400 font-medium uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                <span>Online Now</span>
              </p>
              <div className="flex items-baseline gap-2 mt-1">
                <p data-testid="admin-overview-online-count" className="text-xl font-black text-emerald-400">{liveOnlineCount}</p>
                <span className="text-[10px] text-gray-400 font-semibold">/ {activeUsers.length} total · {liveOfflineCount} offline</span>
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-black/40 border border-white/5 backdrop-blur-sm">
              <p className="text-[11px] text-red-400 font-medium uppercase tracking-wider">Blocked Accounts</p>
              <p className="text-xl font-black text-red-400 mt-1">{blockedUsers.length}</p>
            </div>
            <div className="p-3.5 rounded-2xl bg-black/40 border border-white/5 backdrop-blur-sm">
              <p className="text-[11px] text-purple-400 font-medium uppercase tracking-wider">Total Posts</p>
              <p className="text-xl font-black text-purple-400 mt-1">{overview.totalPosts}</p>
            </div>
            <div className="p-3.5 rounded-2xl bg-black/40 border border-white/5 backdrop-blur-sm">
              <p className="text-[11px] text-pink-400 font-medium uppercase tracking-wider">Stories</p>
              <p className="text-xl font-black text-pink-400 mt-1">{overview.totalStories}</p>
            </div>
            <div className="p-3.5 rounded-2xl bg-black/40 border border-white/5 backdrop-blur-sm">
              <p className="text-[11px] text-indigo-400 font-medium uppercase tracking-wider">Messages</p>
              <p className="text-xl font-black text-indigo-400 mt-1">{overview.totalMessages}</p>
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 dark:border-gray-800 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('active_users')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 ${
            activeTab === 'active_users'
              ? 'bg-purple-600 text-white shadow-md shadow-purple-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-users"></i>
          <span>Active Accounts ({activeUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('blocked_users')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 ${
            activeTab === 'blocked_users'
              ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-user-lock"></i>
          <span>Blocked Accounts ({blockedUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('posts')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 ${
            activeTab === 'posts'
              ? 'bg-purple-600 text-white shadow-md shadow-purple-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-images"></i>
          <span>Content Monitor ({posts.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('bans')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 ${
            activeTab === 'bans'
              ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-ban"></i>
          <span>Banned Gmails ({overview?.bannedCount || 0})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('search_logs');
            api.getAdminWebSearchLogs(currentUser.uid).then(setSearchLogs).catch(() => {});
          }}
          data-testid="admin-tab-search-logs"
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 cursor-pointer ${
            activeTab === 'search_logs'
              ? 'bg-sky-600 text-white shadow-md shadow-sky-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-magnifying-glass-chart"></i>
          <span>Search &amp; Activity Logs ({searchLogs.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('locations');
            api.getAdminUserLocations(currentUser.uid).then((list) => {
              setLocations(list);
              if (list.length > 0) {
                setSelectedLocationUid((prev) => (prev && list.some((l) => l.uid === prev) ? prev : list[0].uid));
              }
            }).catch(() => {});
          }}
          data-testid="admin-tab-locations"
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 cursor-pointer ${
            activeTab === 'locations'
              ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-location-dot"></i>
          <span>Live Locations ({locations.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('reports');
            api.getAdminProblemReports(currentUser.uid).then((res) => {
              setReports(res.reports);
              setReportTargetGmail(res.targetAdminEmail);
              setReportSmtpConfigured(res.smtpConfigured);
            }).catch(() => {});
          }}
          data-testid="admin-tab-reports"
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 cursor-pointer ${
            activeTab === 'reports'
              ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-triangle-exclamation"></i>
          <span>Problem Reports ({reports.length})</span>
          {reports.some((r) => r.status === 'new') && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/20 text-white font-black">
              {reports.filter((r) => r.status === 'new').length} NEW
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('email_requests');
            api.getAdminEmailRequests(currentUser.uid).then((res) => {
              setEmailRequests(Array.isArray(res.requests) ? res.requests : []);
            }).catch(() => {});
          }}
          data-testid="admin-tab-email-requests"
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 cursor-pointer ${
            activeTab === 'email_requests'
              ? 'bg-amber-500 text-zinc-950 shadow-md shadow-amber-500/30'
              : 'text-gray-500 hover:text-gray-200 hover:bg-gray-800/50'
          }`}
        >
          <i className="fa-solid fa-user-check"></i>
          <span>Signup Requests ({emailRequests.length})</span>
          {emailRequests.some((r) => r.status === 'pending') && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-400 text-zinc-950 font-black">
              {emailRequests.filter((r) => r.status === 'pending').length} PENDING
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('security')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all flex-shrink-0 ${
            activeTab === 'security'
              ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-600/30'
              : 'text-emerald-400 hover:text-white hover:bg-emerald-500/15 border border-emerald-500/30'
          }`}
        >
          <i className="fa-solid fa-shield-halved"></i>
          <span>Admin Security (4-Layer)</span>
        </button>
      </div>

      {/* TAB 1: ACTIVE ACCOUNTS ONLY */}
      {activeTab === 'active_users' && (
        <div className="space-y-4">
          {/* Search bar & Real-Time Presence Filter */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white dark:bg-[#111827] p-3 rounded-2xl border border-gray-200 dark:border-gray-800">
            <div className="relative flex-1 w-full">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <i className="fa-solid fa-magnifying-glass text-xs"></i>
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search accounts by name, @username, Gmail, or phone..."
                className="w-full pl-9 pr-4 py-2 text-xs sm:text-sm rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="admin-presence-filter-all"
                onClick={() => setPresenceFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  presenceFilter === 'all'
                    ? 'bg-purple-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                All ({activeUsers.length})
              </button>
              <button
                type="button"
                data-testid="admin-presence-filter-online"
                onClick={() => setPresenceFilter('online')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  presenceFilter === 'online'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/25 hover:bg-emerald-500/20'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                <span>Online Now ({liveOnlineCount})</span>
              </button>
              <button
                type="button"
                data-testid="admin-presence-filter-offline"
                onClick={() => setPresenceFilter('offline')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  presenceFilter === 'offline'
                    ? 'bg-zinc-700 text-white'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-gray-400"></span>
                <span>Offline ({liveOfflineCount})</span>
              </button>
              {deactivatedCount > 0 && (
                <button
                  type="button"
                  data-testid="admin-presence-filter-deactivated"
                  onClick={() => setPresenceFilter('deactivated')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    presenceFilter === 'deactivated'
                      ? 'bg-amber-600 text-white'
                      : 'bg-amber-500/10 text-amber-500 border border-amber-500/25 hover:bg-amber-500/20'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
                  <span>Deactivated ({deactivatedCount})</span>
                </button>
              )}
            </div>
          </div>

          {searchQuery.trim() && filteredBlockedUsers.length > 0 && (
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              <span>
                Also found <strong>{filteredBlockedUsers.length}</strong> matching account(s) in Blocked / Suspended Accounts.
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('blocked_users')}
                className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer flex-shrink-0"
              >
                View Blocked ({filteredBlockedUsers.length})
              </button>
            </div>
          )}

          {/* Users Table / List */}
          <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 overflow-hidden shadow-xl">
            {loading ? (
              <div className="p-12 text-center text-gray-400">
                <i className="fa-solid fa-spinner fa-spin text-2xl text-purple-500 mb-2 block"></i>
                <span>Loading active account directory...</span>
              </div>
            ) : filteredActiveUsers.length === 0 ? (
              <div className="p-12 text-center text-gray-400">
                <i className="fa-solid fa-user-slash text-3xl mb-2 text-gray-600 block"></i>
                <span>No active accounts found matching "{searchQuery}"</span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 uppercase text-[10px] tracking-wider border-b border-gray-200 dark:border-gray-800">
                    <tr>
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">Registered Gmail</th>
                      <th className="py-3 px-4">Credentials & 2-Step</th>
                      <th className="py-3 px-4">Live Status</th>
                      <th className="py-3 px-4">Activity</th>
                      <th className="py-3 px-4">Joined Date</th>
                      <th className="py-3 px-4 text-right">Admin Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                    {filteredActiveUsers.map((u) => {
                      const isAdmin = u.role === 'admin';
                      const isRevealed = revealedCredsUids.has(u.uid);

                      return (
                        <tr
                          key={u.uid}
                          className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-3">
                              <img
                                src={u.avatar}
                                alt={u.fullName}
                                className="w-9 h-9 rounded-xl object-cover ring-1 ring-purple-500/40"
                              />
                              <div>
                                <p className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                                  <span>{u.fullName}</span>
                                  {isAdmin && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-red-500/20 text-red-400 border border-red-500/30 font-bold">
                                      ADMIN
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] text-purple-500 font-medium">
                                  @{u.username}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 font-mono text-[11px] text-gray-700 dark:text-gray-300">
                            {u.email}
                          </td>

                          <td className="py-3.5 px-4 text-[11px]">
                            <div className="flex items-start gap-2">
                              <div className="space-y-1 min-w-[140px]">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] text-gray-400">Pass:</span>
                                  <span className="font-mono text-gray-800 dark:text-gray-200 font-semibold">
                                    {u.loginPassword
                                      ? (isRevealed ? u.loginPassword : '••••••••')
                                      : 'Pending next login'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] text-gray-400">2-Step:</span>
                                  {u.twoStepEnabled ? (
                                    <span className="font-mono text-emerald-400 font-semibold">
                                      {isRevealed ? (u.twoStepPassword || 'Enabled') : '•••••• (On)'}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-gray-500">Skipped / Off</span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                aria-label={isRevealed ? `Hide credentials for ${u.username}` : `Show credentials for ${u.username}`}
                                onClick={() => toggleRevealCreds(u.uid)}
                                className="w-7 h-7 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-purple-600/20 text-gray-500 dark:text-gray-300 hover:text-purple-400 flex items-center justify-center flex-shrink-0 transition-colors"
                                title={isRevealed ? 'Hide passwords' : 'Show password & 2-step password'}
                              >
                                <i className={`fa-solid ${isRevealed ? 'fa-eye-slash' : 'fa-eye'} text-[11px]`}></i>
                              </button>
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            {(() => {
                              const userIsOnline = resolveAdminRowOnlineState(u, nowTick);
                              const lastSeenLabel = formatAdminPresenceLastSeen(u.lastActive, nowTick);
                              return (
                                <div
                                  data-testid={`admin-user-status-${u.uid}`}
                                  data-online={userIsOnline ? 'true' : 'false'}
                                  className="space-y-1"
                                >
                                  {u.deactivated ? (
                                    <>
                                      <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/35 text-[10px] font-bold inline-flex items-center gap-1.5 w-max">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
                                        <span>Deactivated</span>
                                      </span>
                                      <p className="text-[10px] text-gray-400 font-medium">
                                        Last seen: {lastSeenLabel}
                                      </p>
                                    </>
                                  ) : userIsOnline ? (
                                    <>
                                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/35 text-[10px] font-bold inline-flex items-center gap-1.5 w-max">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                                        <span>Online Now</span>
                                      </span>
                                      <p className="text-[10px] text-emerald-500/80 font-medium">
                                        {u.activeConnections && u.activeConnections > 1
                                          ? `${u.activeConnections} active tabs/devices`
                                          : 'Active in app'}
                                      </p>
                                    </>
                                  ) : (
                                    <>
                                      <span className="px-2.5 py-0.5 rounded-full bg-zinc-500/15 text-zinc-400 border border-zinc-500/30 text-[10px] font-bold inline-flex items-center gap-1.5 w-max">
                                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-400"></span>
                                        <span>Offline</span>
                                      </span>
                                      <p className="text-[10px] text-gray-400 font-medium">
                                        Last seen: {lastSeenLabel}
                                      </p>
                                    </>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          <td className="py-3.5 px-4 text-[11px] text-gray-400">
                            <span className="text-gray-200 font-semibold">{u.postsCount}</span> posts •{' '}
                            <span className="text-gray-200 font-semibold">{u.followersCount}</span> followers
                          </td>

                          <td className="py-3.5 px-4 text-[11px] text-gray-400">
                            {new Date(u.createdAt).toLocaleDateString()}
                          </td>

                          <td className="py-3.5 px-4 text-right">
                            {isAdmin ? (
                              <span className="text-[11px] text-gray-400 font-semibold italic">Protected Admin</span>
                            ) : (
                              <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                                <button
                                  type="button"
                                  onClick={() => onViewProfile(u.uid)}
                                  className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-semibold text-[11px]"
                                >
                                  View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleInspectUser(u.uid)}
                                  disabled={loadingInspection}
                                  className="px-2 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-400 border border-purple-500/30 font-semibold text-[11px] flex items-center gap-1 transition-colors"
                                  title="Inspect complete messages and chat history"
                                >
                                  <i className="fa-solid fa-comments"></i>
                                  <span className="hidden sm:inline">Messages</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setBanTarget(u)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] shadow-sm flex items-center gap-1 transition-all transform active:scale-95"
                                  title="Block and quarantine account"
                                >
                                  <i className="fa-solid fa-user-lock"></i>
                                  <span>Block</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUserToPurge(u)}
                                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] shadow-sm flex items-center gap-1 transition-all transform active:scale-95"
                                  title="Permanently erase account, messages, stories & posts forever"
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                  <span>Delete User</span>
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BLOCKED ACCOUNTS SECTION (PERMANENTLY SEPARATED) */}
      {activeTab === 'blocked_users' && (
        <div className="space-y-4">
          {/* Section banner */}
          <div className="p-4 rounded-3xl bg-red-950/40 border border-red-500/30 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-600/20 text-red-400 flex items-center justify-center text-lg flex-shrink-0">
              <i className="fa-solid fa-shield-halved"></i>
            </div>
            <div>
              <h3 className="font-bold text-sm text-white">
                Quarantined Blocked Accounts Section
              </h3>
              <p className="text-xs text-gray-400">
                Accounts blocked by Administrator are permanently removed from active directories and placed here. Admin can inspect all their messages or restore them.
              </p>
            </div>
          </div>

          {/* Search bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white dark:bg-[#111827] p-3 rounded-2xl border border-gray-200 dark:border-gray-800">
            <div className="relative flex-1 w-full">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                <i className="fa-solid fa-magnifying-glass text-xs"></i>
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search blocked accounts by username, name, or Gmail..."
                className="w-full pl-9 pr-4 py-2 text-xs sm:text-sm rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div className="text-xs text-gray-400 font-medium">
              Showing {filteredBlockedUsers.length} of {blockedUsers.length} blocked accounts
            </div>
          </div>

          {/* Blocked Users Table / List */}
          <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 overflow-hidden shadow-xl">
            {filteredBlockedUsers.length === 0 ? (
              <div className="p-12 text-center text-gray-400">
                <i className="fa-solid fa-shield text-3xl mb-2 text-emerald-500/40 block"></i>
                <p className="font-bold text-gray-300">No Blocked Accounts</p>
                <span className="text-xs">There are no blocked accounts matching your query. All members are in good standing.</span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800/80 text-gray-500 dark:text-gray-400 uppercase text-[10px] tracking-wider border-b border-gray-200 dark:border-gray-800">
                    <tr>
                      <th className="py-3 px-4">Blocked User</th>
                      <th className="py-3 px-4">Registered Gmail</th>
                      <th className="py-3 px-4">Quarantine Status</th>
                      <th className="py-3 px-4">Registered On</th>
                      <th className="py-3 px-4 text-right">Admin Inspection & Recovery</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                    {filteredBlockedUsers.map((u) => (
                      <tr
                        key={u.uid}
                        className="hover:bg-red-500/5 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <img
                              src={u.avatar}
                              alt={u.fullName}
                              className="w-9 h-9 rounded-xl object-cover ring-1 ring-red-500/50 opacity-80"
                            />
                            <div>
                              <p className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                                <span>{u.fullName}</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-red-500/20 text-red-400 border border-red-500/30 font-bold">
                                  BLOCKED
                                </span>
                              </p>
                              <p className="text-[11px] text-gray-400 font-medium">
                                @{u.username}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[11px] text-red-400">
                          {u.email}
                        </td>

                        <td className="py-3.5 px-4">
                          <span className="px-2.5 py-1 rounded-full bg-red-500/20 text-red-400 border border-red-500/40 text-[10px] font-bold flex items-center gap-1.5 w-max">
                            <i className="fa-solid fa-lock text-[9px]"></i>
                            <span>Suspended by Administrator</span>
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-[11px] text-gray-400">
                          {new Date(u.createdAt).toLocaleDateString()}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {/* Inspect all messages */}
                            <button
                              type="button"
                              onClick={() => handleInspectUser(u.uid)}
                              disabled={loadingInspection}
                              className="px-3 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 font-bold text-[11px] flex items-center gap-1.5 transition-colors shadow-sm"
                              title="Inspect full messages sent & received by this blocked user"
                            >
                              <i className="fa-solid fa-comments"></i>
                              <span>Inspect Messages</span>
                            </button>

                            {/* Restore account back to active directory */}
                            <button
                              type="button"
                              onClick={() => handleRecoverUser(u.uid)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] shadow-sm flex items-center gap-1.5 transition-all transform active:scale-95"
                              title="Restore and unblock this account"
                            >
                              <i className="fa-solid fa-arrow-rotate-left"></i>
                              <span>Restore</span>
                            </button>

                            {/* Permanently delete & purge user from entire platform */}
                            <button
                              type="button"
                              onClick={() => setUserToPurge(u)}
                              className="px-3 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600 text-red-400 hover:text-white border border-red-500/30 font-bold text-[11px] shadow-sm flex items-center gap-1.5 transition-all transform active:scale-95"
                              title="Permanently erase this account and all associated posts, stories, and data forever"
                            >
                              <i className="fa-solid fa-trash-can"></i>
                              <span>Permanent Purge</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CONTENT MONITOR */}
      {activeTab === 'posts' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#111827] p-4 rounded-3xl border border-gray-200 dark:border-gray-800">
            <h3 className="font-bold text-sm text-gray-900 dark:text-white mb-1">
              Platform Content Inspector
            </h3>
            <p className="text-xs text-gray-400">
              Admin has 1-click authority to delete any inappropriate or abusive posts permanently across NOVA.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {posts.map((post) => (
              <div
                key={post.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-gray-200 dark:border-gray-800 shadow-md space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={post.authorAvatar}
                      alt={post.authorName}
                      className="w-8 h-8 rounded-xl object-cover ring-1 ring-purple-500/40"
                    />
                    <div>
                      <p className="font-bold text-xs text-gray-900 dark:text-white">{post.authorName}</p>
                      <p className="text-[11px] text-gray-400">@{post.authorUsername}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPostToDelete(post.id)}
                    className="px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-600 text-red-500 hover:text-white font-bold text-[11px] transition-all flex items-center gap-1"
                  >
                    <i className="fa-solid fa-trash-can text-xs"></i>
                    <span>Delete Post</span>
                  </button>
                </div>

                <p className="text-xs text-gray-800 dark:text-gray-200 whitespace-pre-line">
                  {post.content}
                </p>

                {post.mediaUrl && (
                  <div className="rounded-xl overflow-hidden max-h-48 bg-black">
                    {post.isVideo ? (
                      <video src={post.mediaUrl} controls className="w-full h-48 object-cover" />
                    ) : (
                      <img src={post.mediaUrl} alt="Post content" className="w-full h-48 object-cover" />
                    )}
                  </div>
                )}

                <div className="text-[10px] text-gray-400 flex items-center justify-between border-t border-gray-100 dark:border-gray-800 pt-2">
                  <span>{new Date(post.createdAt).toLocaleString()}</span>
                  <span>{post.likes.length} likes • {post.comments.length} comments</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: BANNED GMAIL ADDRESSES REGISTRY */}
      {activeTab === 'bans' && (
        <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-500/20 text-red-400 flex items-center justify-center text-lg">
              <i className="fa-solid fa-user-lock"></i>
            </div>
            <div>
              <h3 className="font-bold text-base text-gray-900 dark:text-white">
                Permanently Banned Gmail Blacklist
              </h3>
              <p className="text-xs text-gray-400">
                Accounts deleted and permanently banned by Administrator appear here. They cannot sign in or register again.
              </p>
            </div>
          </div>

          {(!overview?.bannedEmails || overview.bannedEmails.length === 0) ? (
            <div className="p-8 text-center text-gray-400 text-xs">
              <i className="fa-solid fa-shield text-2xl text-emerald-500/40 mb-2 block"></i>
              <span>No Gmail addresses currently banned. Platform is clean.</span>
            </div>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
              {overview.bannedEmails.map((email, idx) => {
                const rec = (overview.bannedRecords || []).find(r => r.email.toLowerCase() === email.toLowerCase());
                return (
                  <div key={idx} className="py-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <i className="fa-solid fa-ban text-red-500 text-xs"></i>
                        <span className="font-mono text-xs text-red-400 font-bold">{email}</span>
                        <span className="text-[10px] px-2 py-0.2 rounded-full bg-red-500/10 text-red-400 font-semibold border border-red-500/20">
                          Banned Forever
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-400">
                        Reason: {rec?.reason || 'Violating community guidelines'} • Banned by: {rec?.bannedBy || 'Master Admin'}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={unbanningEmail === email}
                      onClick={() => handleUnbanEmail(email)}
                      className="px-3 py-1.5 rounded-xl bg-gray-800 hover:bg-emerald-600 hover:text-white text-gray-300 text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      {unbanningEmail === email ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                          <span>Unbanning...</span>
                        </>
                      ) : (
                        <>
                          <i className="fa-solid fa-lock-open text-xs"></i>
                          <span>Unban Gmail</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: ADMIN 4-LAYER GMAIL SECURITY (TRIPLE & FOURTH VERIFICATION) */}
      {activeTab === 'security' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-5 sm:p-6 space-y-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center text-lg">
                  <i className="fa-solid fa-shield-halved"></i>
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg text-zinc-900 dark:text-white">
                    Admin 4-Layer Account Verification
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Link a Triple Verification Gmail (Layer 3) and a separate Fourth Backup Gmail (Layer 4) so Admin access requires OTP confirmation from both Gmail inboxes.
                  </p>
                </div>
              </div>
              <span className={`px-3 py-1 rounded-full text-xs font-bold border self-start sm:self-center whitespace-nowrap flex-shrink-0 ${
                adminSecurityStatus.tripleVerificationEmail && adminSecurityStatus.fourthVerificationEmail
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30'
              }`}>
                {adminSecurityStatus.tripleVerificationEmail && adminSecurityStatus.fourthVerificationEmail
                  ? '4-Layer Protection Armed'
                  : adminSecurityStatus.tripleVerificationEmail
                  ? '3-Layer Active (Add 4th Gmail)'
                  : 'Setup Required'}
              </span>
            </div>

            {/* 4-Layer Status Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-emerald-500/30">
                <p className="text-[10px] font-bold uppercase text-emerald-500">Layer 1</p>
                <p className="font-bold text-zinc-900 dark:text-white mt-0.5">Primary Password</p>
                <p className="text-[11px] text-emerald-500 mt-1">Active</p>
              </div>
              <div className={`p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border ${adminSecurityStatus.twoStepEnabled ? 'border-emerald-500/30' : 'border-zinc-200 dark:border-zinc-800'}`}>
                <p className="text-[10px] font-bold uppercase text-violet-500">Layer 2</p>
                <p className="font-bold text-zinc-900 dark:text-white mt-0.5">2-Step Password</p>
                <p className={`text-[11px] mt-1 ${adminSecurityStatus.twoStepEnabled ? 'text-emerald-500' : 'text-zinc-500 dark:text-zinc-400'}`}>
                  {adminSecurityStatus.twoStepEnabled ? 'Enabled (Profile Settings)' : 'Optional (Enable in Profile)'}
                </p>
              </div>
              <div className={`p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border ${adminSecurityStatus.tripleVerificationEmail ? 'border-emerald-500/40' : 'border-amber-500/30'}`}>
                <p className="text-[10px] font-bold uppercase text-amber-500">Layer 3 (Triple)</p>
                <p className="font-bold text-zinc-900 dark:text-white mt-0.5">Triple Gmail OTP</p>
                <p className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300 truncate mt-1">
                  {adminSecurityStatus.tripleVerificationEmail || 'Not configured'}
                </p>
              </div>
              <div className={`p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border ${adminSecurityStatus.fourthVerificationEmail ? 'border-emerald-500/40' : 'border-amber-500/30'}`}>
                <p className="text-[10px] font-bold uppercase text-rose-500">Layer 4 (Fourth)</p>
                <p className="font-bold text-zinc-900 dark:text-white mt-0.5">Another Gmail OTP</p>
                <p className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300 truncate mt-1">
                  {adminSecurityStatus.fourthVerificationEmail || 'Not configured'}
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveAdminSecurityGmails} className="space-y-4">
              {/* Layer 3: Triple Verification Gmail */}
              <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="admin-triple-gmail-input" className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-bold flex items-center justify-center">3</span>
                    <span>Triple Verification Gmail (Layer 3)</span>
                  </label>
                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-semibold">OTP sent here on Admin Sign-In</span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="admin-triple-gmail-input"
                    type="email"
                    value={tripleGmailInput}
                    onChange={(e) => setTripleGmailInput(e.target.value)}
                    placeholder="Enter primary security Gmail (e.g. kpgraphics11@gmail.com)"
                    className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm rounded-xl bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  />
                  <button
                    type="button"
                    disabled={sendingSetupLayer === 'triple'}
                    onClick={() => handleSendAdminSetupOtp('triple')}
                    className="px-4 py-2.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-60 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer flex-shrink-0 min-h-[42px]"
                  >
                    <i className={`fa-solid ${sendingSetupLayer === 'triple' ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`}></i>
                    <span>{sendingSetupLayer === 'triple' ? 'Sending...' : 'Send Test OTP'}</span>
                  </button>
                </div>

                {(triplePreviewOtp || tripleSetupOtp) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                    {triplePreviewOtp && (
                      <button
                        type="button"
                        onClick={() => setTripleSetupOtp(triplePreviewOtp)}
                        className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs flex items-center justify-between cursor-pointer hover:bg-emerald-500/20"
                      >
                        <span className="text-emerald-700 dark:text-emerald-300 font-medium">Preview OTP (Tap to fill):</span>
                        <span className="font-mono font-black text-emerald-600 dark:text-emerald-300 tracking-widest tabular-nums">{triplePreviewOtp}</span>
                      </button>
                    )}
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={tripleSetupOtp}
                      onChange={(e) => setTripleSetupOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 6-digit OTP to verify inbox"
                      className="px-3 py-2 text-xs rounded-xl bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-white font-mono tabular-nums"
                    />
                  </div>
                )}
              </div>

              {/* Layer 4: Fourth Verification Another Gmail */}
              <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="admin-fourth-gmail-input" className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-rose-600 text-white text-xs font-bold flex items-center justify-center">4</span>
                    <span>Fourth Verification Another Gmail (Layer 4)</span>
                  </label>
                  <span className="text-[10px] text-rose-500 font-semibold">Must be a different Gmail address</span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="admin-fourth-gmail-input"
                    type="email"
                    value={fourthGmailInput}
                    onChange={(e) => setFourthGmailInput(e.target.value)}
                    placeholder="Enter another backup Gmail (e.g. admin.backup@gmail.com)"
                    className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm rounded-xl bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500 font-mono"
                  />
                  <button
                    type="button"
                    disabled={sendingSetupLayer === 'fourth'}
                    onClick={() => handleSendAdminSetupOtp('fourth')}
                    className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer flex-shrink-0 min-h-[42px]"
                  >
                    <i className={`fa-solid ${sendingSetupLayer === 'fourth' ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`}></i>
                    <span>{sendingSetupLayer === 'fourth' ? 'Sending...' : 'Send Test OTP'}</span>
                  </button>
                </div>

                {(fourthPreviewOtp || fourthSetupOtp) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                    {fourthPreviewOtp && (
                      <button
                        type="button"
                        onClick={() => setFourthSetupOtp(fourthPreviewOtp)}
                        className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs flex items-center justify-between cursor-pointer hover:bg-rose-500/20"
                      >
                        <span className="text-rose-700 dark:text-rose-300 font-medium">Preview OTP (Tap to fill):</span>
                        <span className="font-mono font-black text-rose-600 dark:text-rose-300 tracking-widest tabular-nums">{fourthPreviewOtp}</span>
                      </button>
                    )}
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={fourthSetupOtp}
                      onChange={(e) => setFourthSetupOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 6-digit OTP to verify inbox"
                      className="px-3 py-2 text-xs rounded-xl bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-white font-mono tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Admin login order: Password → 2-Step (if enabled) → Triple Gmail OTP → Fourth Backup Gmail OTP.
                </p>
                <button
                  type="submit"
                  disabled={savingAdminGmails}
                  className="w-full sm:w-auto px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs sm:text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <i className={`fa-solid ${savingAdminGmails ? 'fa-spinner fa-spin' : 'fa-shield-halved'}`}></i>
                  <span>{savingAdminGmails ? 'Saving Security...' : 'Save Admin 4-Layer Security'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB: UNIFIED SEARCH & ACTIVITY AUDIT LOGS (MASTER ADMIN ONLY) */}
      {activeTab === 'search_logs' && (
        <div className="space-y-4" data-testid="admin-search-logs-panel">
          <div className="flex flex-col gap-3 bg-white dark:bg-[#111827] p-3.5 rounded-2xl border border-gray-200 dark:border-gray-800">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                  <i className="fa-solid fa-magnifying-glass text-xs"></i>
                </span>
                <input
                  type="text"
                  value={logSearchFilter}
                  onChange={(e) => setLogSearchFilter(e.target.value)}
                  placeholder="Filter searches across Web, YouTube, Explore, People & AI by query or user..."
                  className="w-full pl-9 pr-4 py-2 text-xs sm:text-sm rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {selectedLogIds.size > 0 && (
                  <button
                    type="button"
                    data-testid="admin-delete-selected-logs-btn"
                    onClick={async () => {
                      const ids = Array.from(selectedLogIds);
                      try {
                        await api.deleteAdminWebSearchLogsBatch(currentUser.uid, ids);
                        setSearchLogs((prev) => prev.filter((l) => !selectedLogIds.has(l.id)));
                        setSelectedLogIds(new Set());
                        onShowToast(`Permanently deleted ${ids.length} search log(s)`, 'success');
                      } catch {
                        onShowToast('Failed to delete selected logs', 'error');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-trash-can"></i>
                    <span>Delete Selected ({selectedLogIds.size})</span>
                  </button>
                )}

                {searchLogs.length > 0 && (
                  <button
                    type="button"
                    data-testid="admin-clear-all-logs-btn"
                    onClick={async () => {
                      try {
                        await api.deleteAdminWebSearchLog(currentUser.uid, undefined, logModeFilter);
                        if (logModeFilter === 'all') {
                          setSearchLogs([]);
                        } else {
                          setSearchLogs((prev) => prev.filter((l) => l.mode !== logModeFilter));
                        }
                        setSelectedLogIds(new Set());
                        onShowToast(
                          logModeFilter === 'all'
                            ? 'Permanently cleared all search logs'
                            : `Cleared all ${AUDIT_MODE_META[logModeFilter]?.label || logModeFilter} logs`,
                          'info'
                        );
                      } catch {
                        onShowToast('Failed to clear logs', 'error');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-red-600/15 text-red-500 hover:bg-red-600 hover:text-white text-xs font-semibold cursor-pointer"
                  >
                    {logModeFilter === 'all' ? 'Clear All' : `Clear ${AUDIT_MODE_META[logModeFilter]?.label || logModeFilter}`}
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'All Activity' },
                  { id: 'web', label: 'Web Search' },
                  { id: 'youtube', label: 'YouTube' },
                  { id: 'ai', label: 'AI Mode' },
                  { id: 'users', label: 'People' },
                  { id: 'explore', label: 'Explore' },
                  { id: 'ai_chat', label: 'AI Chat' }
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`log-mode-filter-${m.id}`}
                  onClick={() => setLogModeFilter(m.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition ${
                    logModeFilter === m.id
                      ? 'bg-sky-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 overflow-hidden shadow-xl">
            {(() => {
              const filteredLogs = filterWebSearchAuditLogs(searchLogs, logSearchFilter, logModeFilter);
              if (filteredLogs.length === 0) {
                return (
                  <div className="p-12 text-center text-gray-400">
                    <i className="fa-solid fa-magnifying-glass text-3xl mb-2 text-gray-600 block"></i>
                    <p className="text-sm font-semibold">No search activity recorded yet for this filter</p>
                    <p className="text-xs text-gray-500 mt-1">
                      All Web Search, YouTube Search, Explore, People, and AI queries appear here with permanent delete controls.
                    </p>
                  </div>
                );
              }
              const allFilteredSelected =
                filteredLogs.length > 0 && filteredLogs.every((l) => selectedLogIds.has(l.id));
              return (
                <div>
                  <div className="px-5 py-2.5 bg-gray-50 dark:bg-gray-800/60 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedLogIds(new Set(filteredLogs.map((l) => l.id)));
                          } else {
                            setSelectedLogIds(new Set());
                          }
                        }}
                        className="rounded border-gray-400 text-sky-600 focus:ring-sky-500"
                      />
                      <span>Select All ({filteredLogs.length})</span>
                    </label>
                    <span>Click any user or delete individual / selected rows permanently</span>
                  </div>
                  <div className="divide-y divide-gray-100 dark:divide-gray-800">
                    {filteredLogs.map((log) => {
                      const modeMeta = AUDIT_MODE_META[log.mode] || AUDIT_MODE_META.web;
                      const isChecked = selectedLogIds.has(log.id);
                      return (
                        <div
                          key={log.id}
                          data-testid={`search-log-row-${log.id}`}
                          className="p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50/70 dark:hover:bg-gray-800/30"
                        >
                          <div className="flex items-start sm:items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              data-testid={`log-checkbox-${log.id}`}
                              onChange={() => {
                                setSelectedLogIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(log.id)) next.delete(log.id);
                                  else next.add(log.id);
                                  return next;
                                });
                              }}
                              className="mt-2 sm:mt-0 rounded border-gray-400 text-sky-600 focus:ring-sky-500 cursor-pointer flex-shrink-0"
                            />
                            <img
                              src={log.avatar}
                              alt={log.fullName}
                              onClick={() => onViewProfile(log.uid)}
                              className="w-9 h-9 rounded-full object-cover cursor-pointer flex-shrink-0 border border-gray-200 dark:border-gray-700"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  onClick={() => onViewProfile(log.uid)}
                                  className="text-xs font-bold text-gray-900 dark:text-white hover:underline cursor-pointer"
                                >
                                  {log.fullName}
                                </span>
                                <span className="text-[11px] text-purple-400">@{log.username}</span>
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${modeMeta.badgeClass}`}>
                                  {modeMeta.label}
                                </span>
                              </div>
                              <p className="text-xs sm:text-sm font-semibold text-gray-800 dark:text-gray-100 mt-0.5 break-all">
                                &ldquo;{log.query}&rdquo;
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 flex-shrink-0 pl-12 sm:pl-0">
                            <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                              {new Date(log.searchedAt).toLocaleString()}
                            </span>
                            <button
                              type="button"
                              data-testid={`delete-log-${log.id}`}
                              onClick={async () => {
                                try {
                                  await api.deleteAdminWebSearchLog(currentUser.uid, log.id);
                                  setSearchLogs((prev) => prev.filter((l) => l.id !== log.id));
                                  setSelectedLogIds((prev) => {
                                    const next = new Set(prev);
                                    next.delete(log.id);
                                    return next;
                                  });
                                } catch {
                                  onShowToast('Failed to delete log entry', 'error');
                                }
                              }}
                              className="w-7 h-7 rounded-lg bg-red-500/10 text-red-500 hover:bg-red-600 hover:text-white flex items-center justify-center text-xs cursor-pointer"
                              title="Permanently delete log entry"
                            >
                              <i className="fa-solid fa-trash-can"></i>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* TAB: LIVE USER LOCATIONS (ADMIN MONITOR + OPENSTREETMAP) */}
      {activeTab === 'locations' && (
        <div className="space-y-4" data-testid="admin-locations-panel">
          <div className="bg-white dark:bg-[#111827] p-4 rounded-2xl border border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-location-dot text-emerald-500"></i>
                <span>Live Member Locations Tracker (OpenStreetMap)</span>
              </h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Inspect every user&apos;s live GPS or network location on the map and remove stored location history anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  const list = await api.getAdminUserLocations(currentUser.uid);
                  setLocations(list);
                  if (list.length > 0 && !selectedLocationUid) setSelectedLocationUid(list[0].uid);
                  onShowToast('Live locations refreshed', 'info');
                } catch {
                  onShowToast('Failed to refresh locations', 'error');
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
            >
              <i className="fa-solid fa-arrows-rotate"></i>
              <span>Refresh Map Pins</span>
            </button>
          </div>

          {locations.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 p-12 text-center text-gray-400">
              <i className="fa-solid fa-map-location-dot text-3xl mb-2 text-emerald-500/40 block"></i>
              <p className="text-sm font-semibold text-gray-300">No User Locations Recorded Yet</p>
              <p className="text-xs text-gray-500 mt-1">
                As members open NOVA or visit the Live Map section, their coordinates appear here automatically.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
              {/* Selected User Map Embed */}
              <div className="lg:col-span-3 rounded-3xl overflow-hidden border border-gray-200 dark:border-gray-800 bg-zinc-950 shadow-xl">
                {(() => {
                  const activeLoc = locations.find((l) => l.uid === selectedLocationUid) || locations[0];
                  const delta = 0.03;
                  const minLon = (activeLoc.lng - delta).toFixed(5);
                  const minLat = (activeLoc.lat - delta).toFixed(5);
                  const maxLon = (activeLoc.lng + delta).toFixed(5);
                  const maxLat = (activeLoc.lat + delta).toFixed(5);
                  const mapSrc = `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${activeLoc.lat.toFixed(5)}%2C${activeLoc.lng.toFixed(5)}`;
                  return (
                    <>
                      <div className="px-4 py-3 bg-gray-900 border-b border-gray-800 flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <img
                            src={activeLoc.avatar}
                            alt={activeLoc.fullName}
                            className="w-7 h-7 rounded-full object-cover"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate">
                              {activeLoc.fullName} (@{activeLoc.username})
                            </p>
                            <p className="text-[11px] text-emerald-400 truncate">{activeLoc.displayAddress}</p>
                          </div>
                        </div>
                        <span className="text-[10px] font-mono text-gray-400 shrink-0">
                          {activeLoc.lat.toFixed(4)}, {activeLoc.lng.toFixed(4)}
                        </span>
                      </div>
                      <iframe
                        title="Admin Live User Map"
                        src={mapSrc}
                        data-testid="admin-live-location-iframe"
                        className="w-full h-[340px] lg:h-[420px] border-0 bg-zinc-900"
                      />
                    </>
                  );
                })()}
              </div>

              {/* Users Location List */}
              <div className="lg:col-span-2 bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800 overflow-y-auto max-h-[490px]">
                {locations.map((loc) => {
                  const isSelected = loc.uid === (selectedLocationUid || locations[0]?.uid);
                  return (
                    <div
                      key={loc.uid}
                      data-testid={`admin-location-row-${loc.uid}`}
                      onClick={() => setSelectedLocationUid(loc.uid)}
                      className={`p-3.5 cursor-pointer transition space-y-2 ${
                        isSelected
                          ? 'bg-emerald-500/10 border-l-4 border-emerald-500'
                          : 'hover:bg-gray-50 dark:hover:bg-gray-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="relative flex-shrink-0">
                            <img
                              src={loc.avatar}
                              alt={loc.fullName}
                              className="w-9 h-9 rounded-full object-cover"
                            />
                            {loc.isOnline && (
                              <span
                                className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-gray-900"
                                title="Online Now"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                              {loc.fullName}
                            </p>
                            <p className="text-[11px] text-purple-400">@{loc.username}</p>
                          </div>
                        </div>

                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                            loc.source === 'gps'
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                          }`}
                        >
                          {loc.source}
                        </span>
                      </div>

                      <p className="text-xs text-gray-700 dark:text-gray-200 leading-snug">
                        {loc.displayAddress}
                      </p>

                      <div className="flex items-center justify-between gap-2 text-[10px] text-gray-400">
                        <span className="font-mono">
                          {loc.lat.toFixed(4)}, {loc.lng.toFixed(4)} • {new Date(loc.updatedAt).toLocaleString()}
                        </span>
                        <button
                          type="button"
                          data-testid={`delete-location-${loc.uid}`}
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await api.deleteAdminUserLocation(currentUser.uid, loc.uid);
                              setLocations((prev) => prev.filter((item) => item.uid !== loc.uid));
                              onShowToast(`Deleted location for @${loc.username}`, 'info');
                            } catch {
                              onShowToast('Failed to delete location record', 'error');
                            }
                          }}
                          className="px-2 py-1 rounded-lg bg-red-500/10 text-red-500 hover:bg-red-600 hover:text-white font-bold cursor-pointer"
                          title="Delete location permanently"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: PROBLEM REPORTS INBOX (PHOTO + TEXT -> ADMIN GMAIL & INBOX) */}
      {activeTab === 'reports' && (
        <div className="space-y-4" data-testid="admin-reports-panel">
          <div className="bg-white dark:bg-[#111827] p-4 rounded-2xl border border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-envelope-open-text text-rose-500"></i>
                <span>User Problem Reports Inbox</span>
              </h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Target Admin Gmail: <strong className="font-mono text-gray-200">{reportTargetGmail}</strong> •{' '}
                {reportSmtpConfigured ? 'SMTP Email Auto-Forwarding Active' : 'Saved directly in Admin Inbox (configure SMTP_USER/SMTP_PASS for automatic email push)'}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await api.getAdminProblemReports(currentUser.uid);
                  setReports(res.reports);
                  onShowToast('Problem reports refreshed', 'info');
                } catch {
                  onShowToast('Failed to refresh problem reports', 'error');
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
            >
              <i className="fa-solid fa-arrows-rotate"></i>
              <span>Refresh Inbox</span>
            </button>
          </div>

          {reports.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 p-12 text-center text-gray-400">
              <i className="fa-solid fa-inbox text-3xl mb-2 text-rose-500/40 block"></i>
              <p className="text-sm font-semibold text-gray-300">No Problem Reports Submitted Yet</p>
              <p className="text-xs text-gray-500 mt-1">
                When users send a photo + problem description from App Info, it arrives right here and forwards to {reportTargetGmail}.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {reports.map((rep) => {
                const gmailReplyUrl = buildReportGmailComposeUrl({
                  targetGmail: rep.userEmail || reportTargetGmail,
                  reporterName: rep.fullName,
                  reporterUsername: rep.username,
                  reporterEmail: rep.userEmail,
                  category: `Re: ${rep.category}`,
                  message: `Hello ${rep.fullName},\n\nRegarding your report:\n"${rep.message}"\n\n`
                });
                return (
                  <div
                    key={rep.id}
                    data-testid={`admin-report-card-${rep.id}`}
                    className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-[#111827] border border-gray-200 dark:border-gray-800 shadow-lg space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={rep.avatar}
                          alt={rep.fullName}
                          onClick={() => onViewProfile(rep.uid)}
                          className="w-10 h-10 rounded-full object-cover cursor-pointer border border-gray-700"
                        />
                        <div className="min-w-0">
                          <p
                            onClick={() => onViewProfile(rep.uid)}
                            className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white hover:underline cursor-pointer truncate"
                          >
                            {rep.fullName} <span className="text-purple-400 font-normal">@{rep.username}</span>
                          </p>
                          <p className="text-[11px] font-mono text-gray-400 truncate">
                            {rep.userEmail || 'No email on profile'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
                          {rep.category}
                        </span>
                        <span className="text-[10px] text-gray-400">
                          {new Date(rep.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs sm:text-sm text-gray-800 dark:text-gray-100 whitespace-pre-wrap bg-gray-50 dark:bg-gray-900/70 rounded-2xl p-3 border border-gray-100 dark:border-gray-800">
                      {rep.message}
                    </p>

                    {rep.photoDataUrl && (
                      <div className="rounded-2xl overflow-hidden border border-gray-200 dark:border-gray-700 bg-black">
                        <img
                          src={rep.photoDataUrl}
                          alt="User report screenshot"
                          data-testid={`admin-report-photo-${rep.id}`}
                          onClick={() => setExpandedReportPhoto(rep.photoDataUrl || null)}
                          className="w-full max-h-56 object-contain cursor-zoom-in"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                      <div className="flex items-center gap-1.5">
                        {(['new', 'reviewed', 'resolved'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={async () => {
                              try {
                                const updated = await api.updateAdminProblemReportStatus(currentUser.uid, rep.id, st);
                                setReports((prev) => prev.map((r) => (r.id === rep.id ? updated : r)));
                              } catch {
                                onShowToast('Failed to update status', 'error');
                              }
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase cursor-pointer transition ${
                              rep.status === st
                                ? st === 'resolved'
                                  ? 'bg-emerald-600 text-white'
                                  : st === 'reviewed'
                                  ? 'bg-sky-600 text-white'
                                  : 'bg-amber-600 text-white'
                                : 'bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenInAppUrl?.(gmailReplyUrl, `Reply to ${rep.fullName}`)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 hover:text-white text-emerald-400 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                        >
                          <i className="fa-solid fa-envelope"></i>
                          <span>Gmail Reply</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`delete-report-${rep.id}`}
                          onClick={async () => {
                            try {
                              await api.deleteAdminProblemReport(currentUser.uid, rep.id);
                              setReports((prev) => prev.filter((r) => r.id !== rep.id));
                              onShowToast('Problem report deleted', 'info');
                            } catch {
                              onShowToast('Failed to delete problem report', 'error');
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-red-500/15 hover:bg-red-600 hover:text-white text-red-400 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition"
                        >
                          <i className="fa-solid fa-trash-can"></i>
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {expandedReportPhoto && (
            <div
              onClick={() => setExpandedReportPhoto(null)}
              className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-zoom-out"
            >
              <img
                src={expandedReportPhoto}
                alt="Expanded report screenshot"
                className="max-w-full max-h-[90vh] rounded-2xl object-contain"
              />
            </div>
          )}
        </div>
      )}

      {/* TAB: NON-IITDH EMAIL SIGNUP REQUESTS */}
      {activeTab === 'email_requests' && (
        <div className="space-y-4" data-testid="admin-email-requests-panel">
          <div className="bg-white dark:bg-[#111827] p-4 rounded-2xl border border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-user-check text-amber-400"></i>
                <span>Non-@iitdh.ac.in Email Account Creation Requests</span>
              </h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Direct signup is restricted to <strong className="font-mono text-gray-200">@iitdh.ac.in</strong>. Users requesting Gmail or other email domains can create an account only after you approve (<strong>OK</strong>) here.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'pending', 'approved', 'rejected'] as const).map((filterKey) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setEmailRequestFilter(filterKey)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold capitalize cursor-pointer transition ${
                    emailRequestFilter === filterKey
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  {filterKey}
                </button>
              ))}
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.getAdminEmailRequests(currentUser.uid);
                    setEmailRequests(res.requests);
                    onShowToast('Signup requests refreshed', 'info');
                  } catch {
                    onShowToast('Failed to refresh signup requests', 'error');
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-arrows-rotate"></i>
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {(() => {
            const visibleRequests = emailRequests.filter(
              (r) => emailRequestFilter === 'all' || r.status === emailRequestFilter
            );
            if (visibleRequests.length === 0) {
              return (
                <div className="bg-white dark:bg-[#111827] rounded-3xl border border-gray-200 dark:border-gray-800 p-12 text-center text-gray-400">
                  <i className="fa-solid fa-envelope-circle-check text-3xl mb-2 text-amber-400/40 block"></i>
                  <p className="text-sm font-semibold text-gray-300">No Email Requests in This View</p>
                  <p className="text-xs text-gray-500 mt-1">
                    When someone asks to sign up using Gmail or another non-IITDH email, their request will appear here for approval.
                  </p>
                </div>
              );
            }
            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleRequests.map((reqItem) => (
                  <div
                    key={reqItem.id}
                    data-testid={`admin-email-request-card-${reqItem.id}`}
                    className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-[#111827] border border-gray-200 dark:border-gray-800 shadow-lg space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-gray-900 dark:text-white truncate">
                          {reqItem.fullName}
                        </p>
                        <p className="text-xs font-mono text-amber-400 truncate mt-0.5">
                          {reqItem.email}
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border flex-shrink-0 ${
                          reqItem.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            : reqItem.status === 'rejected'
                            ? 'bg-red-500/15 text-red-400 border-red-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {reqItem.status}
                      </span>
                    </div>

                    {reqItem.reason && (
                      <p className="text-xs text-gray-700 dark:text-gray-200 bg-gray-50 dark:bg-gray-900/70 rounded-2xl p-3 border border-gray-100 dark:border-gray-800">
                        {reqItem.reason}
                      </p>
                    )}

                    <div className="text-[10px] text-gray-400 flex flex-wrap items-center justify-between gap-2">
                      <span>Requested: {new Date(reqItem.createdAt).toLocaleString()}</span>
                      {reqItem.decidedAt && (
                        <span>Updated: {new Date(reqItem.decidedAt).toLocaleString()}</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid={`approve-email-request-${reqItem.id}`}
                          disabled={decidingEmailRequestId === reqItem.id || reqItem.status === 'approved'}
                          onClick={async () => {
                            setDecidingEmailRequestId(reqItem.id);
                            try {
                              const res = await api.decideAdminEmailRequest(currentUser.uid, reqItem.id, 'approved');
                              setEmailRequests((prev) => prev.map((item) => (item.id === reqItem.id ? res.request : item)));
                              onShowToast(res.message, 'success');
                            } catch (err: any) {
                              onShowToast(err?.message || 'Failed to approve request', 'error');
                            } finally {
                              setDecidingEmailRequestId(null);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                            reqItem.status === 'approved'
                              ? 'bg-emerald-600/30 text-emerald-300 cursor-default'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          <i className="fa-solid fa-check"></i>
                          <span>{reqItem.status === 'approved' ? 'Approved (OK)' : 'OK / Approve'}</span>
                        </button>

                        <button
                          type="button"
                          data-testid={`reject-email-request-${reqItem.id}`}
                          disabled={decidingEmailRequestId === reqItem.id || reqItem.status === 'rejected'}
                          onClick={async () => {
                            setDecidingEmailRequestId(reqItem.id);
                            try {
                              const res = await api.decideAdminEmailRequest(currentUser.uid, reqItem.id, 'rejected');
                              setEmailRequests((prev) => prev.map((item) => (item.id === reqItem.id ? res.request : item)));
                              onShowToast(res.message, 'info');
                            } catch (err: any) {
                              onShowToast(err?.message || 'Failed to decline request', 'error');
                            } finally {
                              setDecidingEmailRequestId(null);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                            reqItem.status === 'rejected'
                              ? 'bg-red-600/20 text-red-400 cursor-default'
                              : 'bg-red-500/15 hover:bg-red-600 hover:text-white text-red-400'
                          }`}
                        >
                          <i className="fa-solid fa-xmark"></i>
                          <span>{reqItem.status === 'rejected' ? 'Declined' : 'Decline'}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        data-testid={`delete-email-request-${reqItem.id}`}
                        disabled={decidingEmailRequestId === reqItem.id}
                        onClick={async () => {
                          try {
                            await api.deleteAdminEmailRequest(currentUser.uid, reqItem.id);
                            setEmailRequests((prev) => prev.filter((item) => item.id !== reqItem.id));
                            onShowToast('Removed email request', 'info');
                          } catch {
                            onShowToast('Failed to remove email request', 'error');
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-red-600 hover:text-white text-gray-400 text-[11px] font-bold cursor-pointer transition"
                      >
                        <i className="fa-solid fa-trash-can"></i>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {/* BAN CONFIRMATION IN-APP MODAL */}
      {banTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-[#111827] rounded-3xl border border-red-500/40 p-6 shadow-2xl space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-red-600/20 text-red-500 flex items-center justify-center text-2xl flex-shrink-0">
                <i className="fa-solid fa-triangle-exclamation"></i>
              </div>
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                  Permanently Delete & Ban Account?
                </h3>
                <p className="text-xs text-red-400 font-medium">
                  Irreversible Master Administrator Action
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 space-y-2 text-xs text-gray-300">
              <p>
                Target User: <strong className="text-white">@{banTarget.username}</strong> ({banTarget.fullName})
              </p>
              <p>
                Registered Gmail: <strong className="text-white font-mono">{banTarget.email}</strong>
              </p>
              <ul className="list-disc pl-4 space-y-1 text-gray-400 text-[11px] mt-2">
                <li>Account will immediately be removed from Active Accounts table.</li>
                <li>Account will be quarantined in the Blocked Accounts section.</li>
                <li>All past chat messages are kept safe for your Admin inspection.</li>
                <li>Their Gmail address will be added to the Banned Blacklist.</li>
              </ul>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1">
                Reason for Permanent Ban (Optional)
              </label>
              <input
                type="text"
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                placeholder="e.g. Abusive behavior, spamming, bad conduct..."
                className="w-full px-3 py-2 text-xs rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-700 text-white focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setBanTarget(null)}
                disabled={isBanning}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmBan}
                disabled={isBanning}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-lg shadow-red-600/30 flex items-center gap-2 transition-all"
              >
                {isBanning ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>Blocking Account...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-user-lock"></i>
                    <span>Confirm Block & Quarantine</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP DELETE POST MODAL (NO BLOCKING CONFIRM) */}
      {postToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-sm bg-white dark:bg-[#111827] rounded-3xl border border-red-500/40 p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-gray-900 dark:text-white">
              Permanently Delete Post?
            </h3>
            <p className="text-xs text-gray-400">
              This post will be permanently removed across NOVA platform for all users.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPostToDelete(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-gray-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingPost}
                onClick={handleConfirmDeletePost}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-md"
              >
                {isDeletingPost ? 'Deleting...' : 'Delete Post'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MESSAGE & ACTIVITY INSPECTION MODAL */}
      {inspectionData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-2xl bg-white dark:bg-[#0f172a] rounded-3xl border border-purple-500/40 p-6 shadow-2xl space-y-4 max-h-[88vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-3">
                <img
                  src={inspectionData.user.avatar}
                  alt={inspectionData.user.fullName}
                  className="w-11 h-11 rounded-2xl object-cover ring-2 ring-purple-500/50"
                />
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <span>{inspectionData.user.fullName}</span>
                    <span className="text-xs text-purple-400 font-mono">@{inspectionData.user.username}</span>
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Registered Gmail: <span className="font-mono text-gray-300">{inspectionData.user.email}</span> • {inspectionData.totalCount} Total Messages Recorded
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setInspectionData(null)}
                className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {/* Filter Search */}
            <div className="relative">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs"></i>
              <input
                type="text"
                value={msgFilterQuery}
                onChange={(e) => setMsgFilterQuery(e.target.value)}
                placeholder="Search through messages content or chat partner..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-gray-50 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-purple-500"
              />
            </div>

            {/* Messages List */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 no-scrollbar min-h-[220px]">
              {inspectionData.messages.length === 0 ? (
                <div className="text-center py-12 text-xs text-gray-400">
                  <i className="fa-solid fa-comment-slash text-2xl mb-2 text-gray-600 block"></i>
                  <span>No messages recorded for this user yet.</span>
                </div>
              ) : (
                inspectionData.messages
                  .filter(m => {
                    if (!msgFilterQuery.trim()) return true;
                    const q = msgFilterQuery.toLowerCase();
                    return (
                      (m.text || '').toLowerCase().includes(q) ||
                      (m.senderName || '').toLowerCase().includes(q) ||
                      (m.senderUsername || '').toLowerCase().includes(q)
                    );
                  })
                  .map((m) => {
                    const isOutgoing = m.senderId === inspectionData.user.uid;
                    return (
                      <div
                        key={m.id}
                        className={`p-3 rounded-2xl border text-xs transition-colors ${
                          isOutgoing
                            ? 'bg-purple-500/10 border-purple-500/20'
                            : 'bg-gray-50 dark:bg-gray-800/50 border-gray-200 dark:border-gray-700/60'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-gray-900 dark:text-white">
                              {m.senderName}
                            </span>
                            <span className="text-[10px] text-purple-400 font-mono">
                              @{m.senderUsername}
                            </span>
                            <span className={`text-[9px] px-1.5 py-0.2 rounded font-semibold ${
                              isOutgoing ? 'bg-purple-500/20 text-purple-300' : 'bg-blue-500/20 text-blue-300'
                            }`}>
                              {isOutgoing ? 'SENT' : 'RECEIVED'}
                            </span>
                          </div>
                          <span className="text-[10px] text-gray-400">
                            {new Date(m.timestamp).toLocaleString()}
                          </span>
                        </div>

                        {m.deleted || m.deletedByUser ? (
                          <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-2.5 my-1.5 space-y-1.5">
                            <div className="flex items-center justify-between text-[10px] text-red-400 font-bold">
                              <span className="flex items-center gap-1.5">
                                <i className="fa-solid fa-triangle-exclamation"></i>
                                <span>[DELETED BY USER — RETAINED FOR ADMIN INSPECTION]</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAdminPurgeMessage(m.id)}
                                className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold shadow-sm flex items-center gap-1 transition-colors"
                                title="Permanently delete this message from the database"
                              >
                                <i className="fa-solid fa-trash-can"></i>
                                <span>Admin Purge</span>
                              </button>
                            </div>

                            <p className="text-xs text-red-200 font-medium">
                              Original Message: "{m.originalText || m.text}"
                            </p>

                            {(m.originalMediaUrl || m.mediaUrl) && (
                              <div className="mt-1.5 max-w-xs rounded-xl overflow-hidden border border-red-500/40">
                                {m.isVideo ? (
                                  <video src={m.originalMediaUrl || m.mediaUrl} controls className="max-h-40 w-full object-cover" />
                                ) : (
                                  <img src={m.originalMediaUrl || m.mediaUrl} alt="Deleted media" className="max-h-40 w-full object-cover" />
                                )}
                              </div>
                            )}

                            {(m.originalAudioUrl || m.audioUrl) && (
                              <div className="mt-1.5">
                                <audio src={m.originalAudioUrl || m.audioUrl} controls className="w-full h-8" />
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-800 dark:text-gray-200">
                            {m.text}
                          </p>
                        )}

                        {!m.deleted && !m.deletedByUser && m.mediaUrl && (
                          <div className="mt-2 max-w-xs rounded-xl overflow-hidden border border-gray-700">
                            {m.isVideo ? (
                              <video src={m.mediaUrl} controls className="max-h-40 w-full object-cover" />
                            ) : (
                              <img src={m.mediaUrl} alt="Attached media" className="max-h-40 w-full object-cover" />
                            )}
                          </div>
                        )}

                        {!m.deleted && !m.deletedByUser && m.audioUrl && (
                          <div className="mt-2">
                            <audio src={m.audioUrl} controls className="w-full h-8" />
                          </div>
                        )}
                      </div>
                    );
                  })
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 dark:border-gray-800 flex justify-end">
              <button
                type="button"
                onClick={() => setInspectionData(null)}
                className="px-4 py-2 rounded-xl bg-gray-200 dark:bg-gray-800 text-gray-800 dark:text-gray-200 text-xs font-semibold hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PERMANENT PURGE USER CONFIRMATION MODAL */}
      {userToPurge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-[#111827] rounded-3xl border border-red-500/50 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-red-500">
              <div className="w-12 h-12 rounded-2xl bg-red-500/20 flex items-center justify-center text-2xl">
                <i className="fa-solid fa-triangle-exclamation"></i>
              </div>
              <div>
                <h3 className="font-bold text-base text-gray-900 dark:text-white">
                  Permanently Purge & Erase User?
                </h3>
                <p className="text-xs text-red-400 font-semibold">
                  This action is permanent and cannot be reversed!
                </p>
              </div>
            </div>

            <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 text-xs space-y-2">
              <p className="text-gray-800 dark:text-gray-200">
                You are about to completely erase user <strong>{userToPurge.fullName}</strong> (@{userToPurge.username}).
              </p>
              <ul className="list-disc pl-4 space-y-1 text-gray-700 dark:text-gray-300">
                <li>Their account will be permanently erased from database.</li>
                <li>All their posts, stories, and reels will be wiped.</li>
                <li>They will be removed from all followers & following lists.</li>
                <li>This user will NEVER reappear or resurrect on app reload.</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isPurgingUser}
                onClick={() => setUserToPurge(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPurgingUser}
                onClick={handleConfirmPurgeUser}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-lg shadow-red-600/30 flex items-center gap-2 transition-all"
              >
                {isPurgingUser ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>Erasing Account...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-trash-can"></i>
                    <span>Yes, Permanently Purge User</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
