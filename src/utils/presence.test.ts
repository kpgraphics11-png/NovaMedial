import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeUserLiveOnline,
  filterAndSortAdminUsers,
  formatAdminPresenceLastSeen,
  getUserPresenceStatus,
  PRESENCE_HEARTBEAT_WINDOW_MS,
  summarizeAdminPresenceCounts
} from './presence.ts';

describe('Presence & Admin Live Active Tracking Logic', () => {
  const baseNow = 1_700_000_000_000;

  it('marks user online when WebSocket connection count > 0', () => {
    assert.equal(
      computeUserLiveOnline({
        wsConnectedCount: 1,
        lastActive: baseNow - 120_000,
        explicitOfflineAt: baseNow - 60_000,
        nowMs: baseNow
      }),
      true
    );
  });

  it('immediately marks user offline on disconnect/logout even inside 25s heartbeat window', () => {
    assert.equal(
      computeUserLiveOnline({
        wsConnectedCount: 0,
        lastActive: baseNow - 4_000,
        explicitOfflineAt: baseNow - 2_000,
        nowMs: baseNow
      }),
      false
    );
  });

  it('recovers online status if a fresh heartbeat arrives after previous disconnect', () => {
    assert.equal(
      computeUserLiveOnline({
        wsConnectedCount: 0,
        lastActive: baseNow - 2_000,
        explicitOfflineAt: baseNow - 10_000,
        nowMs: baseNow
      }),
      true
    );
  });

  it('marks user offline after heartbeat window expires', () => {
    assert.equal(
      computeUserLiveOnline({
        wsConnectedCount: 0,
        lastActive: baseNow - (PRESENCE_HEARTBEAT_WINDOW_MS + 100),
        explicitOfflineAt: 0,
        nowMs: baseNow
      }),
      false
    );
  });

  it('never marks banned, deleted, or deactivated users as online', () => {
    assert.equal(computeUserLiveOnline({ wsConnectedCount: 2, isBanned: true, nowMs: baseNow }), false);
    assert.equal(computeUserLiveOnline({ wsConnectedCount: 2, isDeactivated: true, nowMs: baseNow }), false);
    assert.equal(computeUserLiveOnline({ wsConnectedCount: 2, isDeleted: true, nowMs: baseNow }), false);
  });

  it('formats Admin relative last-seen labels accurately', () => {
    assert.equal(formatAdminPresenceLastSeen(0, baseNow), 'Never active');
    assert.equal(formatAdminPresenceLastSeen(baseNow - 5_000, baseNow), 'Just now');
    assert.equal(formatAdminPresenceLastSeen(baseNow - 42_000, baseNow), '42s ago');
    assert.equal(formatAdminPresenceLastSeen(baseNow - 5 * 60_000, baseNow), '5m ago');
    assert.equal(formatAdminPresenceLastSeen(baseNow - 3 * 3_600_000, baseNow), '3h ago');
    assert.equal(formatAdminPresenceLastSeen(baseNow - 28 * 3_600_000, baseNow), 'Yesterday');
  });

  it('summarizes online, offline, and deactivated counts excluding banned accounts', () => {
    const counts = summarizeAdminPresenceCounts(
      [
        { activeConnections: 1, lastActive: baseNow },
        { activeConnections: 0, lastActive: baseNow - 3_000, explicitOfflineAt: baseNow - 1_000 },
        { activeConnections: 0, lastActive: baseNow - 90_000 },
        { activeConnections: 1, lastActive: baseNow, banned: true },
        { activeConnections: 0, lastActive: baseNow, deactivated: true }
      ],
      baseNow
    );
    assert.deepEqual(counts, {
      totalActiveAccounts: 3,
      onlineCount: 1,
      offlineCount: 2,
      deactivatedCount: 1
    });
  });

  it('filters by online/offline/deactivated/search (including @username and phone) and sorts online members first', () => {
    const users = [
      {
        uid: 'u_off_recent',
        fullName: 'Offline Recent',
        username: 'offline_recent',
        email: 'a@iitdh.ac.in',
        phone: '+91 98765 43210',
        activeConnections: 0,
        lastActive: baseNow - 2_000,
        explicitOfflineAt: baseNow - 1_000
      },
      {
        uid: 'u_on',
        fullName: 'Online User',
        username: 'online_user',
        email: 'b@iitdh.ac.in',
        activeConnections: 1,
        lastActive: baseNow - 5_000
      },
      {
        uid: 'u_off_old',
        fullName: 'Offline Old',
        username: 'offline_old',
        email: 'c@iitdh.ac.in',
        activeConnections: 0,
        lastActive: baseNow - 120_000
      },
      {
        uid: 'u_deact',
        fullName: 'Deactivated Member',
        username: 'deact_member',
        email: 'd@iitdh.ac.in',
        deactivated: true,
        activeConnections: 0,
        lastActive: baseNow - 10_000
      }
    ];

    const allSorted = filterAndSortAdminUsers(users, 'all', '', baseNow);
    assert.deepEqual(allSorted.map((u) => u.uid), ['u_on', 'u_off_recent', 'u_deact', 'u_off_old']);

    const onlyOnline = filterAndSortAdminUsers(users, 'online', '', baseNow);
    assert.deepEqual(onlyOnline.map((u) => u.uid), ['u_on']);

    const onlyOffline = filterAndSortAdminUsers(users, 'offline', '', baseNow);
    assert.deepEqual(onlyOffline.map((u) => u.uid), ['u_off_recent', 'u_off_old']);

    const onlyDeactivated = filterAndSortAdminUsers(users, 'deactivated', '', baseNow);
    assert.deepEqual(onlyDeactivated.map((u) => u.uid), ['u_deact']);

    const emailMatch = filterAndSortAdminUsers(users, 'all', 'b@iitdh', baseNow);
    assert.deepEqual(emailMatch.map((u) => u.uid), ['u_on']);

    const atUsernameMatch = filterAndSortAdminUsers(users, 'all', '@online_user', baseNow);
    assert.deepEqual(atUsernameMatch.map((u) => u.uid), ['u_on']);

    const phoneMatch = filterAndSortAdminUsers(users, 'all', '9876543210', baseNow);
    assert.deepEqual(phoneMatch.map((u) => u.uid), ['u_off_recent']);
  });

  it('allows admin to see exact status even when user privacy is nobody, and respects disconnect', () => {
    const admin = {
      uid: 'user_admin',
      fullName: 'Admin',
      username: 'admin',
      avatar: '',
      role: 'admin' as const,
      followersCount: 0,
      followingCount: 0,
      followers: [],
      following: []
    };
    const member = {
      uid: 'u1',
      fullName: 'Member',
      username: 'member',
      avatar: '',
      lastSeenPrivacy: 'nobody' as const,
      activeConnections: 0,
      lastActive: baseNow - 5_000,
      explicitOfflineAt: baseNow - 2_000,
      followersCount: 0,
      followingCount: 0,
      followers: [],
      following: []
    };

    const statusForAdmin = getUserPresenceStatus(member, admin, baseNow);
    assert.equal(statusForAdmin.isOnline, false);
    assert.equal(statusForAdmin.statusText, 'Active just now');
  });
});
