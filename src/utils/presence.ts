import { User } from '../types/index.ts';

export const PRESENCE_HEARTBEAT_WINDOW_MS = 25000;

export interface PresenceStatus {
  isOnline: boolean;
  statusText: string;
  badgeColor: string; // 'bg-emerald-500' | 'bg-gray-400'
  textColor: string;  // 'text-emerald-500' | 'text-gray-400'
}

export interface LivePresenceInput {
  wsConnectedCount?: number;
  lastActive?: number;
  explicitOfflineAt?: number;
  nowMs?: number;
  thresholdMs?: number;
  isDeactivated?: boolean;
  isBanned?: boolean;
  isDeleted?: boolean;
}

/**
 * Pure server-authoritative calculation for whether a user is truly live in the app right now.
 * - Live WebSocket connections mean the user has at least one active app session open.
 * - Otherwise, a recent heartbeat inside `thresholdMs` counts as online ONLY if the user
 *   did not explicitly log out or close their tab (`explicitOfflineAt >= lastActive`).
 */
export function computeUserLiveOnline({
  wsConnectedCount = 0,
  lastActive = 0,
  explicitOfflineAt = 0,
  nowMs = Date.now(),
  thresholdMs = PRESENCE_HEARTBEAT_WINDOW_MS,
  isDeactivated = false,
  isBanned = false,
  isDeleted = false
}: LivePresenceInput): boolean {
  if (isDeactivated || isBanned || isDeleted) return false;
  if (wsConnectedCount > 0) return true;
  if (!lastActive || lastActive <= 0) return false;
  if (explicitOfflineAt > 0 && explicitOfflineAt >= lastActive) return false;
  const elapsed = nowMs - lastActive;
  return elapsed >= -5000 && elapsed < thresholdMs;
}

/**
 * Formats an exact relative last-seen string for the Admin Control Center.
 */
export function formatAdminPresenceLastSeen(lastActive?: number, nowMs = Date.now()): string {
  if (!lastActive || lastActive <= 0) return 'Never active';
  const diffMs = Math.max(0, nowMs - lastActive);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(lastActive).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function resolveAdminRowOnlineState(
  user: {
    isOnline?: boolean;
    activeConnections?: number;
    lastActive?: number;
    explicitOfflineAt?: number;
    deactivated?: boolean;
    banned?: boolean;
    deleted?: boolean;
  },
  nowMs = Date.now()
): boolean {
  if (user.deactivated || user.banned || user.deleted) return false;
  if (typeof user.activeConnections === 'number' || typeof user.explicitOfflineAt === 'number') {
    return computeUserLiveOnline({
      wsConnectedCount: user.activeConnections || 0,
      lastActive: user.lastActive || 0,
      explicitOfflineAt: user.explicitOfflineAt || 0,
      nowMs
    });
  }
  if (typeof user.isOnline === 'boolean') return user.isOnline;
  return computeUserLiveOnline({
    lastActive: user.lastActive || 0,
    nowMs
  });
}

export function summarizeAdminPresenceCounts(
  users: Array<{
    isOnline?: boolean;
    activeConnections?: number;
    lastActive?: number;
    explicitOfflineAt?: number;
    banned?: boolean;
    deleted?: boolean;
    deactivated?: boolean;
  }>,
  nowMs = Date.now()
): {
  totalActiveAccounts: number;
  onlineCount: number;
  offlineCount: number;
  deactivatedCount: number;
} {
  let totalActiveAccounts = 0;
  let onlineCount = 0;
  let deactivatedCount = 0;
  for (const u of users) {
    if (u.banned || u.deleted) continue;
    if (u.deactivated) {
      deactivatedCount += 1;
      continue;
    }
    totalActiveAccounts += 1;
    if (resolveAdminRowOnlineState(u, nowMs)) {
      onlineCount += 1;
    }
  }
  return {
    totalActiveAccounts,
    onlineCount,
    offlineCount: Math.max(0, totalActiveAccounts - onlineCount),
    deactivatedCount
  };
}

export function filterAndSortAdminUsers<
  T extends {
    uid: string;
    fullName?: string;
    username?: string;
    email?: string;
    phone?: string;
    isOnline?: boolean;
    activeConnections?: number;
    lastActive?: number;
    explicitOfflineAt?: number;
    deactivated?: boolean;
    banned?: boolean;
    deleted?: boolean;
  }
>(users: T[], filter: 'all' | 'online' | 'offline' | 'deactivated', searchQuery: string, nowMs = Date.now()): T[] {
  const q = String(searchQuery || '').toLowerCase().trim();
  const qNoAt = q.replace(/^@+/, '');
  const qDigits = q.replace(/\D/g, '');
  const filtered = users.filter((u) => {
    const online = resolveAdminRowOnlineState(u, nowMs);
    if (filter === 'online' && !online) return false;
    if (filter === 'offline' && (online || u.deactivated)) return false;
    if (filter === 'deactivated' && !u.deactivated) return false;
    if (!q) return true;
    const fullName = String(u.fullName || '').toLowerCase();
    const username = String(u.username || '').toLowerCase();
    const email = String(u.email || '').toLowerCase();
    const uid = String(u.uid || '').toLowerCase();
    const phoneDigits = String(u.phone || '').replace(/\D/g, '');
    return (
      fullName.includes(q) ||
      username.includes(q) ||
      (qNoAt.length > 0 && username.includes(qNoAt)) ||
      email.includes(q) ||
      uid.includes(q) ||
      (qDigits.length >= 4 && phoneDigits.includes(qDigits))
    );
  });

  return [...filtered].sort((a, b) => {
    const aOnline = resolveAdminRowOnlineState(a, nowMs) ? 1 : 0;
    const bOnline = resolveAdminRowOnlineState(b, nowMs) ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return (b.lastActive || 0) - (a.lastActive || 0);
  });
}

/**
 * Calculates live online status and last seen timestamp with privacy enforcement.
 */
export function getUserPresenceStatus(
  targetUser?: User | null,
  viewerUser?: User | null,
  nowMs = Date.now()
): PresenceStatus {
  if (!targetUser) {
    return {
      isOnline: false,
      statusText: 'Offline',
      badgeColor: 'bg-gray-400',
      textColor: 'text-gray-400'
    };
  }

  const isSelf = Boolean(viewerUser && viewerUser.uid === targetUser.uid);
  const isViewerAdmin = Boolean(viewerUser && viewerUser.role === 'admin');
  const privacy = targetUser.lastSeenPrivacy || 'everyone';

  // Privacy evaluation
  let canView = isSelf || isViewerAdmin;
  if (!canView) {
    if (privacy === 'everyone') {
      canView = true;
    } else if (privacy === 'followers') {
      const followers = targetUser.followers || [];
      const following = targetUser.following || [];
      const viewerUid = viewerUser?.uid || '';
      canView = followers.includes(viewerUid) || following.includes(viewerUid);
    } else {
      canView = false;
    }
  }

  if (!canView) {
    return {
      isOnline: false,
      statusText: 'Offline',
      badgeColor: 'bg-gray-400',
      textColor: 'text-gray-400'
    };
  }

  const lastActive = targetUser.lastActive || 0;
  const isOnline = isSelf
    ? true
    : typeof targetUser.isOnline === 'boolean' && (targetUser.activeConnections !== undefined || targetUser.explicitOfflineAt !== undefined)
      ? computeUserLiveOnline({
          wsConnectedCount: targetUser.activeConnections || 0,
          lastActive,
          explicitOfflineAt: targetUser.explicitOfflineAt || 0,
          nowMs
        })
      : computeUserLiveOnline({
          wsConnectedCount: targetUser.activeConnections || 0,
          lastActive,
          explicitOfflineAt: targetUser.explicitOfflineAt || 0,
          nowMs
        });

  if (isOnline) {
    return {
      isOnline: true,
      statusText: 'Online',
      badgeColor: 'bg-emerald-500',
      textColor: 'text-emerald-500'
    };
  }

  if (!lastActive) {
    return {
      isOnline: false,
      statusText: 'Offline',
      badgeColor: 'bg-gray-400',
      textColor: 'text-gray-400'
    };
  }

  const diffMs = Math.max(0, nowMs - lastActive);
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);

  let statusText = 'Offline';
  if (diffSec < 60) {
    statusText = 'Active just now';
  } else if (diffMin < 60) {
    statusText = `Active ${diffMin}m ago`;
  } else if (diffHours < 24) {
    statusText = `Active ${diffHours}h ago`;
  } else if (diffHours < 48) {
    statusText = 'Active yesterday';
  } else {
    statusText = `Active ${new Date(lastActive).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
  }

  return {
    isOnline: false,
    statusText,
    badgeColor: 'bg-gray-400',
    textColor: 'text-gray-400'
  };
}
