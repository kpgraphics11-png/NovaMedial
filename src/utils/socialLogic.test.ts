import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterActiveUsers,
  filterStealthUsers,
  searchActiveUsers,
  getFollowRelationship,
  validateEmailAddress,
  isEmailBanned,
  canRegisterAccountWithEmail,
  canChangeUsername,
  canViewStory,
  processMessageForViewer,
  isMasterAdminUser,
  clampAudioSnippetRange,
  detectMusicGenre,
  mergeUniqueMessages,
  filterPendingCallSignals,
  computeUnreadMessageCount,
  applyFollowRequestDecision,
  applyBulkFollowRequestDecision,
  applyCancelSentFollowRequest,
  isSyntheticOrNonExistentUser,
  pruneNonExistentUserGraph,
  identifyEmailCandidate,
  isIitdhEmail,
  canEmailCreateAccount,
  upsertEmailApprovalRequest,
  decideEmailApprovalRequest,
  getApprovedEmailSet,
  computePlaybackDurationMs,
  resolveInAppBackAction,
  isStealthAdminAccount,
  canMessageUser,
  formatDeviceLabel,
  shouldShowLoginAlert,
  upsertContentViewerRecord,
  extractYouTubeVideoId,
  parseYouTubeSearchHtml,
  buildShareableContentUrl,
  canAccessSharedContent,
  isLikelyHtmlResponse,
  SHARED_PUBLIC_APP_URL,
  normalizePhoneDigits,
  buildWhatsAppChatUrl,
  buildWhatsAppDirectUrls,
  canViewViewerIdentities,
  canViewDownloadsList,
  resolveOutgoingCallStatus,
  formatCallLogMessageText,
  clampAudioSnippetBounds,
  isBlockedBetween,
  filterBlockedItemsForViewer,
  resolveDownloadPermissionState,
  type ContentViewerEntry,
  computeWatchHybridSpeedPlan,
  clampNativeVideoSpeed,
  canModifyComment,
  extractRunnableHtmlApp,
  normalizeAiImageSvg,
  computeTurboSeekStep,
  safeEvaluateMathExpression,
  convertUnitValue,
  parseGoogleInstantToolQuery,
  type UserSummary,
  type StoryItem,
  type MessageItem,
  splitWatchVideosAndShorts,
  getWatchSpeedEngineStatus,
  isMutualFollow,
  canViewPrivateFollowLists,
  upsertStoryReaction,
  getViewerStoryReaction,
  rankWatchRecommendations,
  formatWhatsAppDirectUrl,
  rewriteHtmlForInAppProxy,
  PROBLEM_REPORT_TARGET_EMAIL,
  resolveMessageReceiptStatus,
  summarizeStoryReactions,
  extractYouTubeChannelIdentifier,
  parseYouTubeSearchChannelsHtml,
  parseYouTubeChannelHtml,
  classifyNovaInAppUrl,
  extractUrlsFromText,
  normalizeSongTimelineSegmentsPayload,
  getActiveSongSegmentAtTime,
  getSongSegmentsMaxEndSec,
  formatMultiSongSummary,
  computeUploadChunkRanges,
  isPhysicalPhoneLandscape,
  resolveWatchAutoLandscapeState,
  resolveAppLogoUrl,
  detectPhoneLandscapeTilt,
  detectCookieAuthRedirect,
  sanitizeHttpDispositionAsciiFilename
} from './socialLogic.ts';
import { sha256Sync } from './pureSha256.ts';

test('filterActiveUsers excludes deactivated, deleted, and banned accounts', () => {
  const users: UserSummary[] = [
    { uid: '1', fullName: 'Alice Wonder', username: 'alice', avatar: '', followers: [], following: [] },
    { uid: '2', fullName: 'Bob Builder', username: 'bob', avatar: '', followers: [], following: [], deactivated: true },
    { uid: '3', fullName: 'Charlie Root', username: 'charlie', avatar: '', followers: [], following: [], deleted: true },
    { uid: '4', fullName: 'Bad Actor', username: 'spammer', avatar: '', followers: [], following: [], banned: true },
  ];

  const active = filterActiveUsers(users);
  assert.equal(active.length, 1);
  assert.equal(active[0].username, 'alice');
});

test('filterStealthUsers hides admin from normal users but keeps visible to admin', () => {
  const users: UserSummary[] = [
    { uid: 'admin_1', fullName: 'NOVA Administrator', username: 'admin', role: 'admin', avatar: '', followers: [], following: [] },
    { uid: 'user_1', fullName: 'Rohan Sharma', username: 'rohan', role: 'user', avatar: '', followers: [], following: [] },
  ];

  // Normal user viewing
  const normalView = filterStealthUsers(users, 'user');
  assert.equal(normalView.length, 1);
  assert.equal(normalView[0].username, 'rohan');

  // Admin viewing
  const adminView = filterStealthUsers(users, 'admin');
  assert.equal(adminView.length, 2);
});

test('searchActiveUsers hides admin from regular users and matches query', () => {
  const users: UserSummary[] = [
    { uid: '1', fullName: 'Dev Sharma', username: 'dev_sharma', avatar: '', followers: [], following: [] },
    { uid: '2', fullName: 'Dev Admin', username: 'dev_admin', role: 'admin', avatar: '', followers: [], following: [] },
    { uid: '3', fullName: 'Dev Spammer', username: 'dev_spammer', avatar: '', followers: [], following: [], banned: true },
  ];

  // Regular user search
  const regularResults = searchActiveUsers(users, 'dev', undefined, 'user');
  assert.equal(regularResults.length, 1);
  assert.equal(regularResults[0].username, 'dev_sharma');

  // Admin search
  const adminResults = searchActiveUsers(users, 'dev', undefined, 'admin');
  assert.equal(adminResults.length, 2);
});

test('canChangeUsername enforces max 2 changes per 30 days', () => {
  const now = 1000000000000;
  const dayMs = 24 * 60 * 60 * 1000;

  // 0 previous changes
  const check0 = canChangeUsername([], 2, 30, now);
  assert.equal(check0.allowed, true);
  assert.equal(check0.remaining, 2);

  // 1 previous change 5 days ago
  const check1 = canChangeUsername([now - (5 * dayMs)], 2, 30, now);
  assert.equal(check1.allowed, true);
  assert.equal(check1.remaining, 1);

  // 2 previous changes in last 30 days
  const check2 = canChangeUsername([now - (10 * dayMs), now - (2 * dayMs)], 2, 30, now);
  assert.equal(check2.allowed, false);
  assert.equal(check2.remaining, 0);
  assert.ok(check2.nextResetTimestamp! > now);

  // 2 changes, but 1 was 40 days ago (outside 30-day window)
  const check3 = canChangeUsername([now - (40 * dayMs), now - (5 * dayMs)], 2, 30, now);
  assert.equal(check3.allowed, true);
  assert.equal(check3.remaining, 1);
});

test('validateEmailAddress validates proper emails', () => {
  assert.equal(validateEmailAddress('kpgraphics11@gmail.com'), true);
  assert.equal(validateEmailAddress('user.test+nova@domain.org'), true);
  assert.equal(validateEmailAddress('invalid-email'), false);
  assert.equal(validateEmailAddress('@gmail.com'), false);
  assert.equal(validateEmailAddress(''), false);
});

test('isEmailBanned checks against banned email list case-insensitively', () => {
  const banned = ['spammer@bad.com', 'ABUSE@GMAIL.COM'];
  assert.equal(isEmailBanned('spammer@bad.com', banned), true);
  assert.equal(isEmailBanned('abuse@gmail.com', banned), true);
  assert.equal(isEmailBanned('gooduser@gmail.com', banned), false);
});

test('canRegisterAccountWithEmail enforces 1 Gmail = 1 Account and ban exclusion', () => {
  const existing = ['kpgraphics11@gmail.com', 'alice@gmail.com'];
  const banned = ['banned@gmail.com'];

  // Already existing
  const dupCheck = canRegisterAccountWithEmail('kpgraphics11@gmail.com', existing, banned);
  assert.equal(dupCheck.ok, false);
  assert.match(dupCheck.error || '', /already exists/i);

  // Banned email
  const banCheck = canRegisterAccountWithEmail('banned@gmail.com', existing, banned);
  assert.equal(banCheck.ok, false);
  assert.match(banCheck.error || '', /banned/i);

  // Invalid email
  const invalidCheck = canRegisterAccountWithEmail('not-an-email', existing, banned);
  assert.equal(invalidCheck.ok, false);

  // Fresh valid email
  const validCheck = canRegisterAccountWithEmail('brandnew@gmail.com', existing, banned);
  assert.equal(validCheck.ok, true);
});

test('getFollowRelationship correctly computes mutual, follows_you, and following', () => {
  assert.equal(getFollowRelationship('userA', 'userB', ['userB'], ['userB']), 'mutual');
  assert.equal(getFollowRelationship('userA', 'userB', [], ['userB']), 'follows_you');
  assert.equal(getFollowRelationship('userA', 'userB', ['userB'], []), 'following');
  assert.equal(getFollowRelationship('userA', 'userB', [], []), 'none');
});

test('canViewStory enforces 24h expiration, follower-only privacy, and stealth admin stories', () => {
  const now = 1000000000000;
  const expiredStory: StoryItem = {
    id: 's1',
    authorId: 'author1',
    mediaUrl: 'pic.jpg',
    isVideo: false,
    audience: 'public',
    createdAt: now - (25 * 60 * 60 * 1000)
  };
  assert.equal(canViewStory(expiredStory, 'viewer1', [], 'user', now), false);

  const adminStory: StoryItem = {
    id: 's_admin',
    authorId: 'admin_1',
    authorRole: 'admin',
    mediaUrl: 'secret.jpg',
    isVideo: false,
    audience: 'public',
    createdAt: now - 1000
  };
  // Normal user must NOT see admin story
  assert.equal(canViewStory(adminStory, 'regular_user', [], 'user', now), false);
  // Admin user CAN see own admin story
  assert.equal(canViewStory(adminStory, 'admin_1', [], 'admin', now), true);

  const followerStory: StoryItem = {
    id: 's2',
    authorId: 'author1',
    mediaUrl: 'pic.jpg',
    isVideo: false,
    audience: 'followers',
    createdAt: now - (2 * 60 * 60 * 1000)
  };
  assert.equal(canViewStory(followerStory, 'viewer1', ['otherAuthor'], 'user', now), false);
  assert.equal(canViewStory(followerStory, 'viewer1', ['author1'], 'user', now), true);
  assert.equal(canViewStory(followerStory, 'author1', [], 'user', now), true);
});

test('processMessageForViewer handles delete for everyone and delete for me', () => {
  const msg: MessageItem = {
    id: 'm1',
    senderId: 'user1',
    receiverId: 'user2',
    text: 'Secret text',
    mediaUrl: 'img.jpg',
    timestamp: 1000
  };

  const normal = processMessageForViewer(msg, 'user2');
  assert.equal(normal?.text, 'Secret text');
  assert.equal(normal?.mediaUrl, 'img.jpg');

  const deletedEveryone: MessageItem = { ...msg, deleted: true };
  const everyoneRes = processMessageForViewer(deletedEveryone, 'user2');
  assert.equal(everyoneRes?.text, '🚫 This message was deleted');

  const deletedForMe: MessageItem = { ...msg, deletedFor: ['user2'] };
  assert.equal(processMessageForViewer(deletedForMe, 'user2'), null);
  assert.notEqual(processMessageForViewer(deletedForMe, 'user1'), null);
});

test('sha256Sync produces correct deterministic RFC 6234 SHA-256 hashes', () => {
  // Check admin123
  assert.equal(sha256Sync('admin123'), '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9');
  // Check empty string
  assert.equal(sha256Sync(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  // Check common password
  assert.equal(sha256Sync('password'), '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8');
});

test('isMasterAdminUser restricts Install access strictly to Master Admin', () => {
  assert.equal(isMasterAdminUser(null), false);
  assert.equal(isMasterAdminUser(undefined), false);
  assert.equal(isMasterAdminUser({ role: 'user', email: 'rohit@gmail.com' }), false);
  assert.equal(isMasterAdminUser({ role: 'admin', email: 'other@nova.com' }), true);
  assert.equal(isMasterAdminUser({ role: 'user', email: 'KPGRAPHICS11@gmail.com' }), true);
});

test('clampAudioSnippetRange keeps start and end within 30s preview track bounds', () => {
  assert.deepEqual(clampAudioSnippetRange(0, 15, 30), { start: 0, end: 15, duration: 15, maxStart: 15 });
  assert.deepEqual(clampAudioSnippetRange(25, 15, 30), { start: 15, end: 30, duration: 15, maxStart: 15 });
  assert.deepEqual(clampAudioSnippetRange(10, 30, 30), { start: 0, end: 30, duration: 30, maxStart: 0 });
  assert.deepEqual(clampAudioSnippetRange(-5, 15, 30), { start: 0, end: 15, duration: 15, maxStart: 15 });
});

test('detectMusicGenre classifies Bollywood, Punjabi, South, and Indie tracks accurately', () => {
  assert.equal(detectMusicGenre('Punjabi Pop', 'Softly', 'Karan Aujla'), 'punjabi');
  assert.equal(detectMusicGenre('Tamil', 'Hukum', 'Anirudh Ravichander'), 'south');
  assert.equal(detectMusicGenre('Singer/Songwriter', 'Husn', 'Anuv Jain'), 'indie');
  assert.equal(detectMusicGenre('Bollywood', 'Kesariya', 'Arijit Singh'), 'bollywood');
});

test('mergeUniqueMessages idempotently merges and updates deleted messages in order', () => {
  const existing = [
    { id: 'm2', timestamp: 200, text: 'Second' },
    { id: 'm1', timestamp: 100, text: 'First' }
  ];
  const incoming = [
    { id: 'm2', timestamp: 200, text: '🚫 This message was deleted' },
    { id: 'm3', timestamp: 300, text: 'Third' }
  ];
  const merged = mergeUniqueMessages(existing, incoming);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map(m => m.id), ['m1', 'm2', 'm3']);
  assert.equal(merged[1].text, '🚫 This message was deleted');
});

test('filterPendingCallSignals avoids clock skew bugs and preserves early ICE for active callId', () => {
  const now = 1000000;
  const signals = [
    { id: 's1', seq: 1, callId: 'c1', receiverId: 'u2', type: 'call_invite', timestamp: now - 10000 },
    { id: 's2', seq: 2, callId: 'c1', receiverId: 'u2', type: 'call_ice', timestamp: now - 9500 },
    { id: 's3', seq: 3, callId: 'c_old', receiverId: 'u2', type: 'call_invite', timestamp: now - 60000 }, // expired > 45s
    { id: 's4', seq: 4, callId: 'c1', receiverId: 'u1', type: 'call_answer', timestamp: now - 1000 }
  ];

  // Active callId polling from sinceSeq 0 gets early ICE candidates even if 9.5s old
  const activeForC1 = filterPendingCallSignals(signals, 'u2', { callId: 'c1', sinceSeq: 0, now });
  assert.deepEqual(activeForC1.map(s => s.id), ['s1', 's2']);

  // Incremental seq polling skips already-seen seq <= 1
  const inc = filterPendingCallSignals(signals, 'u2', { sinceSeq: 1, now });
  assert.deepEqual(inc.map(s => s.id), ['s2']);
});

test('computeUnreadMessageCount counts unread non-deleted messages for viewer', () => {
  const msgs = [
    { senderId: 'u2', receiverId: 'u1', readBy: [] },
    { senderId: 'u2', receiverId: 'u1', readBy: ['u1'] },
    { senderId: 'u2', receiverId: 'u1', deleted: true, readBy: [] },
    { senderId: 'u2', receiverId: 'u1', deletedFor: ['u1'], readBy: [] },
    { senderId: 'u3', receiverId: 'u1', readBy: [] },
    { senderId: 'u1', receiverId: 'u2', readBy: [] }
  ];
  assert.equal(computeUnreadMessageCount(msgs, 'u1'), 2);
  assert.equal(computeUnreadMessageCount(msgs, 'u1', 'u2'), 1);
  assert.equal(computeUnreadMessageCount(msgs, 'u1', 'u3'), 1);
});

test('applyFollowRequestDecision updates requested and followers optimistically for accept & decline', () => {
  const user = {
    uid: 'u1',
    followers: ['existing_f'],
    followersCount: 1,
    requested: ['req_1', 'req_2']
  };

  const accepted = applyFollowRequestDecision(user, 'req_1', 'accept');
  assert.deepEqual(accepted.requested, ['req_2']);
  assert.deepEqual(accepted.followers, ['existing_f', 'req_1']);
  assert.equal(accepted.followersCount, 2);

  // Idempotent accept does not duplicate follower
  const acceptedAgain = applyFollowRequestDecision(accepted, 'existing_f', 'accept');
  assert.deepEqual(acceptedAgain.followers, ['existing_f', 'req_1']);

  const declined = applyFollowRequestDecision(accepted, 'req_2', 'decline');
  assert.deepEqual(declined.requested, []);
  assert.deepEqual(declined.followers, ['existing_f', 'req_1']);
  assert.equal(declined.followersCount, 2);
});

test('applyBulkFollowRequestDecision handles Accept All / Decline All without duplicates', () => {
  const user = {
    uid: 'u1',
    followers: ['req_1'],
    followersCount: 1,
    requested: ['req_1', 'req_2', 'req_3']
  };

  const acceptedAll = applyBulkFollowRequestDecision(user, ['req_1', 'req_2', 'req_3'], 'accept');
  assert.deepEqual(acceptedAll.requested, []);
  assert.deepEqual(acceptedAll.followers, ['req_1', 'req_2', 'req_3']);
  assert.equal(acceptedAll.followersCount, 3);

  const declinedAll = applyBulkFollowRequestDecision(user, ['req_1', 'req_2'], 'decline');
  assert.deepEqual(declinedAll.requested, ['req_3']);
  assert.deepEqual(declinedAll.followers, ['req_1']);
});

test('applyCancelSentFollowRequest removes cancelled outgoing request target cleanly', () => {
  const outgoing = [{ uid: 'p1', username: 'alice' }, { uid: 'p2', username: 'bob' }];
  const updated = applyCancelSentFollowRequest(outgoing, 'p1');
  assert.deepEqual(updated.map((u) => u.uid), ['p2']);
});

test('isSyntheticOrNonExistentUser flags deleted, synthetic, @test.com, @nova.local, and passwordless accounts while keeping real users and admin', () => {
  assert.equal(
    isSyntheticOrNonExistentUser({ uid: 'user_admin_kpgraphics', username: 'admin', email: 'kpgraphics11@gmail.com', role: 'admin', passwordHash: '' }),
    false
  );
  assert.equal(
    isSyntheticOrNonExistentUser({ uid: 'u1', username: 'liam', email: 'konik@gmail.com', role: 'user', passwordHash: 'abc123' }),
    false
  );
  assert.equal(
    isSyntheticOrNonExistentUser({ uid: 'u2', username: 'ghost', email: 'u2@nova.local', role: 'user', passwordHash: 'abc123' }),
    true
  );
  assert.equal(
    isSyntheticOrNonExistentUser({ uid: 'u3', username: 'req_a_123', email: 'req_a_123@test.com', role: 'user', passwordHash: 'abc123' }),
    true
  );
  assert.equal(
    isSyntheticOrNonExistentUser({ uid: 'u4', username: 'olduser', email: 'old@gmail.com', role: 'user', deleted: true, passwordHash: 'abc123' }),
    true
  );
  assert.equal(
    isSyntheticOrNonExistentUser({ uid: 'u5', username: 'nopass', email: 'nopass@gmail.com', role: 'user', passwordHash: '' }),
    true
  );
});

test('pruneNonExistentUserGraph removes non-existent users and strips dangling followers, following, requested, posts, stories, and messages', () => {
  const result = pruneNonExistentUserGraph({
    users: [
      { uid: 'admin', username: 'admin', email: 'kpgraphics11@gmail.com', role: 'admin', followers: ['ghost1'], following: ['park'], requested: [] },
      { uid: 'liam', username: 'liam', email: 'konik@gmail.com', role: 'user', passwordHash: 'h1', followers: ['park', 'ghost1'], following: ['park', 'deleted1'], requested: ['ghost1'] },
      { uid: 'park', username: 'park', email: 'parknovaserver@gmail.com', role: 'user', passwordHash: 'h2', followers: ['liam'], following: ['liam', 'ghost1'], requested: [] },
      { uid: 'ghost1', username: 'user_g1', email: 'ghost1@nova.local', role: 'user', passwordHash: '' },
      { uid: 'deleted1', username: 'del', email: 'del@gmail.com', role: 'user', deleted: true, passwordHash: 'h3' }
    ],
    posts: [
      { authorId: 'liam', likes: ['park', 'ghost1'], shares: ['deleted1'], comments: [{ authorId: 'park' }, { authorId: 'ghost1' }] },
      { authorId: 'ghost1', likes: ['liam'], shares: [], comments: [] }
    ],
    stories: [
      { authorId: 'park', viewers: [{ viewerId: 'liam' }, { viewerId: 'deleted1' }] },
      { authorId: 'deleted1', viewers: [] }
    ],
    messages: [
      { senderId: 'park', receiverId: 'liam' },
      { senderId: 'ghost1', receiverId: 'liam' },
      { senderId: 'liam', receiverId: 'deleted1' }
    ],
    callSignals: [
      { callerId: 'park', senderId: 'park', receiverId: 'liam' },
      { callerId: 'ghost1', senderId: 'ghost1', receiverId: 'liam' }
    ]
  });

  assert.deepEqual(result.removedUsers.map((u) => u.uid), ['ghost1', 'deleted1']);
  assert.deepEqual(result.users.map((u) => u.uid), ['admin', 'liam', 'park']);
  const liam = result.users.find((u) => u.uid === 'liam')!;
  assert.deepEqual(liam.followers, ['park']);
  assert.deepEqual(liam.following, ['park']);
  assert.deepEqual(liam.requested, []);
  assert.equal(result.posts.length, 1);
  assert.deepEqual(result.posts[0].likes, ['park']);
  assert.deepEqual(result.posts[0].shares, []);
  assert.deepEqual(result.posts[0].comments, [{ authorId: 'park' }]);
  assert.equal(result.stories.length, 1);
  assert.deepEqual(result.stories[0].viewers, [{ viewerId: 'liam' }]);
  assert.equal(result.messages.length, 1);
  assert.equal(result.callSignals.length, 1);
});

test('identifyEmailCandidate rejects fake/test domains, typos, bans, and duplicates while identifying valid providers', () => {
  const existing = ['konik@gmail.com'];
  const banned = ['banned@gmail.com'];

  const typo = identifyEmailCandidate('alice@gmial.com', existing, banned);
  assert.equal(typo.ok, false);
  assert.equal(typo.reason, 'typo');
  assert.match(typo.error || '', /alice@gmail\.com/);

  const testDomain = identifyEmailCandidate('bot@test.com', existing, banned);
  assert.equal(testDomain.ok, false);
  assert.equal(testDomain.reason, 'disposable');

  const dup = identifyEmailCandidate('KONIK@gmail.com', existing, banned, 'signup');
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'exists');

  const valid = identifyEmailCandidate('NewUser@Gmail.com', existing, banned, 'signup');
  assert.equal(valid.ok, true);
  assert.equal(valid.normalizedEmail, 'newuser@gmail.com');
  assert.equal(valid.domain, 'gmail.com');
  assert.equal(valid.provider, 'Google Gmail');
});

test('computePlaybackDurationMs honors 15s and 30s story/reel durations instead of fixed 5s', () => {
  assert.equal(computePlaybackDurationMs({ songDurationSec: 15 }), 15000);
  assert.equal(computePlaybackDurationMs({ songDurationSec: 30 }), 30000);
  assert.equal(computePlaybackDurationMs({ selectedDurationSec: 30, songDurationSec: 15 }), 30000);
  assert.equal(computePlaybackDurationMs({ selectedDurationSec: 15 }), 15000);
  assert.equal(computePlaybackDurationMs({ isVideo: true, videoDurationSec: 22 }), 22000);
  assert.equal(computePlaybackDurationMs({ isVideo: false }), 5000);
});

test('resolveInAppBackAction closes topmost overlay or returns from reels/stories/chats to feed without exiting app', () => {
  assert.equal(
    resolveInAppBackAction({ storyViewerOpen: true, currentTab: 'feed' }),
    'close_story_viewer'
  );
  assert.equal(
    resolveInAppBackAction({ showCreatePost: true, currentTab: 'reels' }),
    'close_create_post'
  );
  assert.equal(
    resolveInAppBackAction({ hasActiveChat: true, currentTab: 'messages' }),
    'close_active_chat'
  );
  assert.equal(
    resolveInAppBackAction({ hasActiveChat: false, currentTab: 'reels' }),
    'navigate_feed'
  );
  assert.equal(
    resolveInAppBackAction({ hasViewProfile: true, currentTab: 'profile' }),
    'navigate_feed'
  );
  assert.equal(
    resolveInAppBackAction({ currentTab: 'feed' }),
    'stay_on_feed'
  );
});

test('isStealthAdminAccount catches admin role, username, and master email', () => {
  assert.equal(isStealthAdminAccount({ role: 'admin', username: 'mod', email: 'm@nova.com' }), true);
  assert.equal(isStealthAdminAccount({ role: 'user', username: 'Admin', email: 'x@gmail.com' }), true);
  assert.equal(isStealthAdminAccount({ role: 'user', username: 'kp', email: 'kpgraphics11@gmail.com' }), true);
  assert.equal(isStealthAdminAccount({ role: 'user', username: 'liam', email: 'konik@gmail.com' }), false);

  const dir: UserSummary[] = [
    { uid: 'a1', fullName: 'NOVA Administrator', username: 'admin', email: 'kpgraphics11@gmail.com', role: 'admin', avatar: '', followers: [], following: [] },
    { uid: 'u1', fullName: 'Liam', username: 'liam', email: 'konik@gmail.com', role: 'user', avatar: '', followers: [], following: [] }
  ];
  assert.equal(searchActiveUsers(dir, 'admin', 'u1', 'user').length, 0);
  assert.equal(searchActiveUsers(dir, 'liam', 'u2', 'user').length, 1);
  assert.equal(searchActiveUsers(dir, 'admin', undefined, 'admin').length, 1);
});

test('canMessageUser allows public DMs directly and requires mutual follow for private accounts', () => {
  const sender = { uid: 'u1', role: 'user', following: [] as string[], followers: [] as string[] };
  const publicRecipient = { uid: 'u2', isPrivate: false, followers: [] as string[], following: [] as string[], requested: [] as string[] };
  const privateUnfollowed = { uid: 'u3', isPrivate: true, followers: [] as string[], following: [] as string[], requested: [] as string[] };
  const privatePending = { uid: 'u3', isPrivate: true, followers: [] as string[], following: [] as string[], requested: ['u1'] };
  const privateAcceptedOneWay = { uid: 'u3', isPrivate: true, followers: ['u1'], following: [] as string[], requested: [] as string[] };
  const privateMutualFollow = { uid: 'u3', isPrivate: true, followers: ['u1'], following: ['u1'], requested: [] as string[] };

  assert.deepEqual(canMessageUser(sender, publicRecipient), { allowed: true, reason: 'ok' });
  assert.deepEqual(canMessageUser(sender, privateUnfollowed), { allowed: false, reason: 'follow_required' });
  assert.deepEqual(canMessageUser(sender, privatePending), { allowed: false, reason: 'request_pending' });
  assert.deepEqual(canMessageUser(sender, privateAcceptedOneWay), { allowed: false, reason: 'follow_back_required' });
  assert.deepEqual(canMessageUser({ uid: 'u1', role: 'user', following: ['u3'], followers: [] }, privateUnfollowed), { allowed: false, reason: 'follow_back_required' });
  assert.deepEqual(canMessageUser({ uid: 'u1', role: 'user', following: ['u3'], followers: ['u3'] }, privateMutualFollow), { allowed: true, reason: 'ok' });
});

test('formatDeviceLabel and shouldShowLoginAlert identify remote mobile logins cleanly', () => {
  assert.equal(formatDeviceLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120'), 'Android Mobile Device');
  assert.equal(formatDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), 'iPhone Mobile');
  assert.equal(shouldShowLoginAlert({ id: 'a1', sessionId: 'sess_phone_b', createdAt: 2000 }, 'sess_phone_a', 1000), true);
  assert.equal(shouldShowLoginAlert({ id: 'a1', sessionId: 'sess_phone_a', createdAt: 2000 }, 'sess_phone_a', 1000), false);
  assert.equal(shouldShowLoginAlert({ id: 'a0', sessionId: 'sess_old', createdAt: 500 }, 'sess_phone_b', 2000), false);
  assert.equal(shouldShowLoginAlert({ id: 'a1', sessionId: 'sess_phone_b', resolved: 'approved' }, 'sess_phone_a'), false);
});

import {
  resolvePublicPhoneAppUrl,
  resolveApiUrl,
  findLoginCandidateUser
} from './socialLogic';

test('resolvePublicPhoneAppUrl routes dev/localhost/file origins to shared public URL', () => {
  assert.equal(resolvePublicPhoneAppUrl('http://localhost:3000'), SHARED_PUBLIC_APP_URL);
  assert.equal(resolvePublicPhoneAppUrl('file://'), SHARED_PUBLIC_APP_URL);
  assert.equal(
    resolvePublicPhoneAppUrl('https://ais-dev-xyz.asia-east1.run.app'),
    SHARED_PUBLIC_APP_URL
  );
  assert.equal(
    resolvePublicPhoneAppUrl('https://ais-pre-custom.asia-east1.run.app/'),
    'https://ais-pre-custom.asia-east1.run.app'
  );
});

test('resolveApiUrl preserves relative URLs on http/https and resolves absolute URL on file://', () => {
  assert.equal(resolveApiUrl('/api/auth/login', 'https:'), '/api/auth/login');
  assert.equal(resolveApiUrl('/api/auth/login', 'file:'), `${SHARED_PUBLIC_APP_URL}/api/auth/login`);
});

test('findLoginCandidateUser matches trimmed username, @username, uppercase email, and phone', () => {
  const users = [
    { uid: '1', username: 'liam', email: 'konik@gmail.com', phone: '+91 98765-43210' },
    { uid: '2', username: 'ghost', email: 'ghost@gmail.com', deleted: true }
  ];
  assert.equal(findLoginCandidateUser(users, ' @Liam ')?.uid, '1');
  assert.equal(findLoginCandidateUser(users, 'KONIK@GMAIL.COM ')?.uid, '1');
  assert.equal(findLoginCandidateUser(users, '919876543210')?.uid, '1');
  assert.equal(findLoginCandidateUser(users, 'ghost'), undefined);
});

import {
  formatMusicTime,
  decodeHtmlEntities,
  isFullLengthTrack,
  normalizeSaavnSongResult
} from './socialLogic';

test('clampAudioSnippetBounds allows custom start/end part selection anywhere inside track', () => {
  const hook = clampAudioSnippetBounds(15, 30, 30, 5, 30);
  assert.equal(hook.start, 15);
  assert.equal(hook.end, 30);
  assert.equal(hook.duration, 15);

  // Even if user switches start near end when track is 30s, never locks start to 0
  const tail = clampAudioSnippetBounds(22, 35, 30, 5, 30);
  assert.equal(tail.start, 22);
  assert.equal(tail.end, 30);
  assert.equal(tail.duration, 8);

  // Full song (189s): allow scrubbing deep into track (e.g., 1:45 - 2:45)
  const longTrack = clampAudioSnippetBounds(105, 165, 189, 5, 60);
  assert.equal(longTrack.start, 105);
  assert.equal(longTrack.end, 165);
  assert.equal(longTrack.duration, 60);

  assert.equal(formatMusicTime(75), '1:15');
  assert.equal(detectMusicGenre('Pop', 'Lahore', 'Guru Randhawa'), 'punjabi');
  assert.equal(detectMusicGenre('Hip-Hop', 'Genda Phool', 'Badshah'), 'punjabi');
});

test('normalizeSaavnSongResult decodes entities, classifies genre, and extracts full 320kbps track URL & duration', () => {
  assert.equal(decodeHtmlEntities('Ishare Tere (From &quot;Single&quot;) &amp; More'), 'Ishare Tere (From "Single") & More');
  assert.equal(isFullLengthTrack(30), false);
  assert.equal(isFullLengthTrack(189), true);

  const normalized = normalizeSaavnSongResult({
    id: 'GNjFKpP5',
    name: 'Ishare Tere (From &quot;Ishare Tere&quot;)',
    duration: 189,
    language: 'punjabi',
    artists: { primary: [{ name: 'Guru Randhawa' }, { name: 'Dhvani Bhanushali' }] },
    image: [
      { quality: '50x50', url: 'https://c.saavncdn.com/small.jpg' },
      { quality: '500x500', url: 'https://c.saavncdn.com/500.jpg' }
    ],
    downloadUrl: [
      { quality: '96kbps', url: 'https://aac.saavncdn.com/song_96.mp4' },
      { quality: '320kbps', url: 'https://aac.saavncdn.com/song_320.mp4' }
    ]
  });

  assert.ok(normalized);
  assert.equal(normalized.title, 'Ishare Tere (From "Ishare Tere")');
  assert.equal(normalized.artist, 'Guru Randhawa, Dhvani Bhanushali');
  assert.equal(normalized.genre, 'punjabi');
  assert.equal(normalized.duration, 189);
  assert.equal(normalized.totalDuration, 189);
  assert.equal(normalized.isFullSong, true);
  assert.equal(normalized.url, 'https://aac.saavncdn.com/song_320.mp4');
  assert.equal(normalized.cover, 'https://c.saavncdn.com/500.jpg');
});

import { matchesArtistFilter, normalizeServerBaseUrl } from './socialLogic';

test('detectMusicGenre and matchesArtistFilter handle Birthday songs and requested Punjabi/Bollywood artists', () => {
  assert.equal(detectMusicGenre('Hindi', 'Baar Baar Din Ye Aaye', 'Mohammed Rafi'), 'birthday');
  assert.equal(detectMusicGenre('Punjabi', 'Happy Birthday To You Ji', 'Various'), 'birthday');
  assert.equal(detectMusicGenre('Pop', 'Na Na Na Na', 'J-Star'), 'punjabi');
  assert.equal(detectMusicGenre('Pop', 'Nazar Lag Jayegi', 'Millind Gaba'), 'punjabi');
  assert.equal(detectMusicGenre('Pop', '8 Parche', 'Baani Sandhu'), 'punjabi');
  assert.equal(detectMusicGenre('Pop', 'Diamond', 'Gurnam Bhullar'), 'punjabi');
  assert.equal(detectMusicGenre('Pop', 'Bapu Zimidar', 'Jassie Gill'), 'punjabi');
  assert.equal(detectMusicGenre('Hindi', 'Desi Kalakaar', 'Yo Yo Honey Singh'), 'punjabi');

  assert.equal(matchesArtistFilter({ title: 'Na Na Na Na', artist: 'J-Star', genre: 'punjabi' }, 'J Star'), true);
  assert.equal(matchesArtistFilter({ title: 'Guitar Sikhda', artist: 'Jassi Gill', genre: 'punjabi' }, 'Jassie Gill'), true);
  assert.equal(matchesArtistFilter({ title: 'Zindagi Di Paudi', artist: 'Milind Gaba', genre: 'punjabi' }, 'Millind Gaba'), true);
  assert.equal(matchesArtistFilter({ title: 'Brown Rang', artist: 'Yo Yo Honey Singh', genre: 'punjabi' }, 'Honey Singh'), true);
  assert.equal(matchesArtistFilter({ title: 'Birthday Bash', artist: 'Alfaaz', genre: 'birthday' }, 'Birthday'), true);
});

test('normalizeServerBaseUrl upgrades private ais-dev and localhost URLs to shared public phone URL', () => {
  assert.equal(normalizeServerBaseUrl(null), SHARED_PUBLIC_APP_URL);
  assert.equal(normalizeServerBaseUrl('https://ais-dev-xyz.asia-east1.run.app'), SHARED_PUBLIC_APP_URL);
  assert.equal(normalizeServerBaseUrl('http://localhost:3000'), SHARED_PUBLIC_APP_URL);
  assert.equal(normalizeServerBaseUrl('https://ais-pre-custom.asia-east1.run.app/'), 'https://ais-pre-custom.asia-east1.run.app');
});

import {
  resolveAppLinkCandidates,
  maskEmailAddress,
  validateAdminMultiGmailConfig,
  resolveAdminNextVerificationStep
} from './socialLogic';

test('resolveAppLinkCandidates exposes both active preview origin and shared public URL cleanly', () => {
  const fromPreview = resolveAppLinkCandidates('https://ais-dev-123.asia-east1.run.app/');
  assert.equal(fromPreview.isPreviewOrigin, true);
  assert.equal(fromPreview.activeOriginUrl, 'https://ais-dev-123.asia-east1.run.app');
  assert.equal(fromPreview.recommendedUrl, SHARED_PUBLIC_APP_URL);

  const fromLocal = resolveAppLinkCandidates('http://localhost:3000');
  assert.equal(fromLocal.activeOriginUrl, null);
  assert.equal(fromLocal.recommendedUrl, SHARED_PUBLIC_APP_URL);
});

test('maskEmailAddress obscures local characters safely', () => {
  assert.equal(maskEmailAddress('kpgraphics11@gmail.com'), 'kp***@gmail.com');
  assert.equal(maskEmailAddress('a@gmail.com'), 'a***@gmail.com');
  assert.equal(maskEmailAddress(''), '');
});

test('validateAdminMultiGmailConfig enforces distinct valid Gmails for Layer 3 and Layer 4', () => {
  const same = validateAdminMultiGmailConfig('admin.one@gmail.com', 'admin.one@gmail.com');
  assert.equal(same.ok, false);
  assert.match(same.error || '', /different/i);

  const missingTriple = validateAdminMultiGmailConfig('', 'admin.two@gmail.com');
  assert.equal(missingTriple.ok, false);

  const disposable = validateAdminMultiGmailConfig('admin@mailinator.com', 'admin.two@gmail.com');
  assert.equal(disposable.ok, false);

  const valid = validateAdminMultiGmailConfig(' Admin.Layer3@gmail.com ', ' Admin.Layer4@gmail.com ');
  assert.equal(valid.ok, true);
  assert.equal(valid.tripleEmail, 'admin.layer3@gmail.com');
  assert.equal(valid.fourthEmail, 'admin.layer4@gmail.com');
});

test('resolveAdminNextVerificationStep enforces strict progression through 2-Step -> Triple Gmail -> Fourth Gmail', () => {
  assert.equal(
    resolveAdminNextVerificationStep({
      twoStepEnabled: true,
      twoStepSatisfied: false,
      tripleVerificationEmail: 'layer3@gmail.com',
      fourthVerificationEmail: 'layer4@gmail.com'
    }),
    'two_step'
  );
  assert.equal(
    resolveAdminNextVerificationStep({
      twoStepEnabled: true,
      twoStepSatisfied: true,
      tripleVerificationEmail: 'layer3@gmail.com',
      tripleSatisfied: false,
      fourthVerificationEmail: 'layer4@gmail.com',
      fourthSatisfied: false
    }),
    'triple_gmail_otp'
  );
  assert.equal(
    resolveAdminNextVerificationStep({
      twoStepEnabled: false,
      tripleVerificationEmail: 'layer3@gmail.com',
      tripleSatisfied: true,
      fourthVerificationEmail: 'layer4@gmail.com',
      fourthSatisfied: false
    }),
    'fourth_gmail_otp'
  );
  assert.equal(
    resolveAdminNextVerificationStep({
      twoStepEnabled: true,
      twoStepSatisfied: true,
      tripleVerificationEmail: 'layer3@gmail.com',
      tripleSatisfied: true,
      fourthVerificationEmail: 'layer4@gmail.com',
      fourthSatisfied: true
    }),
    'complete'
  );
});

test('upsertContentViewerRecord tracks unique viewers, repeat watch counts, duration, and skips author self-views', () => {
  const authorId = 'author_1';
  const selfRes = upsertContentViewerRecord([] as ContentViewerEntry[], { viewerId: authorId, viewerName: 'Author' }, authorId);
  assert.equal(selfRes.changed, false);
  assert.equal(selfRes.viewers.length, 0);

  const first = upsertContentViewerRecord(
    [] as ContentViewerEntry[],
    { viewerId: 'u_2', viewerName: 'Aarav', viewerUsername: 'aarav', durationSeconds: 6 },
    authorId,
    { now: 1000 }
  );
  assert.equal(first.changed, true);
  assert.equal(first.viewers.length, 1);
  assert.equal(first.viewers[0].viewCount, 1);
  assert.equal(first.viewers[0].durationSeconds, 6);

  const second = upsertContentViewerRecord(
    first.viewers,
    { viewerId: 'u_2', viewerName: 'Aarav', viewerUsername: 'aarav', durationSeconds: 8 },
    authorId,
    { now: 2000 }
  );
  assert.equal(second.changed, true);
  assert.equal(second.viewers.length, 1);
  assert.equal(second.viewers[0].viewCount, 2);
  assert.equal(second.viewers[0].durationSeconds, 14);
  assert.equal(second.viewers[0].viewedAt, 2000);
});

test('extractYouTubeVideoId parses watch, youtu.be, shorts, embed, live URLs and raw 11-char IDs', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/BddP6PYo2gs?si=abc'), 'BddP6PYo2gs');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/9bZkp7q19f0'), '9bZkp7q19f0');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/embed/kJQP7kiw5Fk'), 'kJQP7kiw5Fk');
  assert.equal(extractYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://example.com/not-youtube'), null);
});

test('parseYouTubeSearchHtml extracts real videoRenderer items from YouTube ytInitialData HTML', () => {
  const sampleHtml = `<script>var ytInitialData = {"contents":{"twoColumnSearchResultsRenderer":{"primaryContents":{"sectionListRenderer":{"contents":[{"itemSectionRenderer":{"contents":[{"videoRenderer":{"videoId":"BddP6PYo2gs","title":{"runs":[{"text":"Kesariya - Full Video"}]},"ownerText":{"runs":[{"text":"Sony Music India"}]},"shortViewCountText":{"simpleText":"540M views"},"publishedTimeText":{"simpleText":"2 years ago"},"lengthText":{"simpleText":"4:28"},"thumbnail":{"thumbnails":[{"url":"https://i.ytimg.com/vi/BddP6PYo2gs/hqdefault.jpg"}]}}}]}}]}}}}};</script>`;
  const parsed = parseYouTubeSearchHtml(sampleHtml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].videoId, 'BddP6PYo2gs');
  assert.equal(parsed[0].title, 'Kesariya - Full Video');
  assert.equal(parsed[0].channel, 'Sony Music India');
  assert.equal(parsed[0].lengthText, '4:28');
});

test('buildShareableContentUrl and canAccessSharedContent enforce public-only share link rules', () => {
  const reelUrl = buildShareableContentUrl('https://ais-dev-demo.asia-east1.run.app', 'reel', 'reel_42');
  assert.equal(reelUrl, `${SHARED_PUBLIC_APP_URL}/?reel=reel_42`);

  const postUrl = buildShareableContentUrl('https://ais-pre-custom.asia-east1.run.app', 'post', 'post_99');
  assert.equal(postUrl, 'https://ais-pre-custom.asia-east1.run.app/?post=post_99');

  // Public account allows anyone
  assert.equal(canAccessSharedContent({ authorIsPrivate: false, authorId: 'a1', viewerUid: 'stranger' }).allowed, true);
  // Private account blocks non-follower
  const blocked = canAccessSharedContent({ authorIsPrivate: true, authorId: 'a1', authorFollowers: ['f1'], viewerUid: 'stranger' });
  assert.equal(blocked.allowed, false);
  // Private account allows approved follower
  assert.equal(canAccessSharedContent({ authorIsPrivate: true, authorId: 'a1', authorFollowers: ['f1'], viewerUid: 'f1' }).allowed, true);
});

test('isLikelyHtmlResponse detects HTML error/fallback pages safely', () => {
  assert.equal(isLikelyHtmlResponse('<!DOCTYPE html><html>...'), true);
  assert.equal(isLikelyHtmlResponse('  <html><body>502 Bad Gateway</body></html>'), true);
  assert.equal(isLikelyHtmlResponse('{"ok":true}'), false);
});

test('phone lookup and WhatsApp native + web direct URLs normalize user inputs properly', () => {
  assert.equal(normalizePhoneDigits('+91 98765-43210'), '919876543210');
  assert.equal(buildWhatsAppChatUrl('9876543210', 'Hi from NOVA'), 'https://wa.me/919876543210?text=Hi%20from%20NOVA');
  const direct = buildWhatsAppDirectUrls('9876543210', 'Hi from NOVA');
  assert.equal(direct.nativeUrl, 'whatsapp://send?phone=919876543210&text=Hi%20from%20NOVA');
  assert.equal(direct.webUrl, 'https://wa.me/919876543210?text=Hi%20from%20NOVA');

  const users: UserSummary[] = [
    { uid: 'u1', fullName: 'Aarav', username: 'aarav', phone: '+91 9876543210', avatar: '', followers: [], following: [] },
    { uid: 'u2', fullName: 'Meera', username: 'meera', phone: '9123456789', avatar: '', followers: [], following: [] }
  ];
  const byPhone = searchActiveUsers(users, '9876543210', 'viewer', 'user');
  assert.equal(byPhone.length, 1);
  assert.equal(byPhone[0].uid, 'u1');
});

test('full-song and custom >60s audio durations compute and clamp without a 60s cutoff', () => {
  assert.equal(
    computePlaybackDurationMs({
      isFullSong: true,
      songTotalDurationSec: 213,
      selectedDurationSec: 15
    }),
    213000
  );
  assert.equal(
    computePlaybackDurationMs({
      songDurationSec: 120,
      selectedDurationSec: 120
    }),
    120000
  );
  const fullBounds = clampAudioSnippetBounds(0, 228, 228, 5, 1800);
  assert.equal(fullBounds.start, 0);
  assert.equal(fullBounds.end, 228);
  assert.equal(fullBounds.duration, 228);
});

test('viewer identities and downloads list are strictly limited to content uploader', () => {
  assert.equal(canViewViewerIdentities('author_1', 'author_1'), true);
  assert.equal(canViewViewerIdentities('author_1', 'other_user'), false);
  assert.equal(canViewViewerIdentities('author_1', 'user_admin_kpgraphics'), false);

  assert.equal(canViewDownloadsList('author_1', 'author_1'), true);
  assert.equal(canViewDownloadsList('author_1', 'other_user'), false);
  assert.equal(canViewDownloadsList('author_1', 'user_admin_kpgraphics'), false);
});

test('outgoing call status shows Ringing only when callee is online or acked and formats chat call logs', () => {
  assert.equal(resolveOutgoingCallStatus({ calleeOnline: false, ringingAck: false }), 'Calling...');
  assert.equal(resolveOutgoingCallStatus({ calleeOnline: true, ringingAck: false }), 'Ringing...');
  assert.equal(resolveOutgoingCallStatus({ calleeOnline: false, ringingAck: true }), 'Ringing...');
  assert.equal(resolveOutgoingCallStatus({ calleeAccepted: true, ringingAck: true }), 'Connecting...');
  assert.equal(resolveOutgoingCallStatus({ connected: true, calleeOnline: true }), 'Connected');

  assert.equal(formatCallLogMessageText({ callType: 'voice', outcome: 'answered', durationSeconds: 65 }), '📞 Voice Call — Answered (1:05)');
  assert.equal(formatCallLogMessageText({ callType: 'video', outcome: 'missed' }), '📹 Video Call — No Answer');
  assert.equal(formatCallLogMessageText({ callType: 'video', outcome: 'declined' }), '📹 Video Call — Declined');
});

test('user blocking symmetrically hides users, search results, posts, reels, and stories', () => {
  const alice: UserSummary = { uid: 'alice', fullName: 'Alice', username: 'alice', blockedUsers: ['bob'], avatar: '', followers: [], following: [] };
  const bob: UserSummary = { uid: 'bob', fullName: 'Bob', username: 'bob', blockedUsers: [], avatar: '', followers: [], following: [] };
  const charlie: UserSummary = { uid: 'charlie', fullName: 'Charlie', username: 'charlie', blockedUsers: [], avatar: '', followers: [], following: [] };

  assert.equal(isBlockedBetween(alice, bob), true);
  assert.equal(isBlockedBetween(bob, alice), true);
  assert.equal(isBlockedBetween(alice, charlie), false);

  // Search from Bob should NOT find Alice (since Alice blocked Bob), and search from Alice should NOT find Bob
  assert.equal(searchActiveUsers([alice, bob, charlie], 'alice', 'bob', 'user', bob.blockedUsers).length, 0);
  assert.equal(searchActiveUsers([alice, bob, charlie], 'bob', 'alice', 'user', alice.blockedUsers).length, 0);

  const items = [
    { id: 'p1', authorId: 'alice' },
    { id: 'p2', authorId: 'bob' },
    { id: 'p3', authorId: 'charlie' }
  ];
  const visibleToAlice = filterBlockedItemsForViewer(items, alice);
  assert.deepEqual(visibleToAlice.map((i) => i.id), ['p1', 'p3']);

  const visibleToBob = filterBlockedItemsForViewer(items, bob, (i) => i.authorId, ['alice']);
  assert.deepEqual(visibleToBob.map((i) => i.id), ['p2', 'p3']);
});

test('shouldShowLoginAlert suppresses seen, acknowledged, resolved, or same-session alerts', () => {
  const alert = {
    id: 'alert_1',
    sessionId: 'sess_other',
    createdAt: 2000,
    acknowledgedBySessions: ['sess_ack']
  };
  assert.equal(shouldShowLoginAlert(alert, 'sess_me', 1000, new Set()), true);
  assert.equal(shouldShowLoginAlert(alert, 'sess_other', 1000, new Set()), false);
  assert.equal(shouldShowLoginAlert(alert, 'sess_ack', 1000, new Set()), false);
  assert.equal(shouldShowLoginAlert(alert, 'sess_me', 1000, new Set(['alert_1'])), false);
  assert.equal(shouldShowLoginAlert(alert, 'sess_me', 3000, new Set()), false);
});

test('resolveDownloadPermissionState distinguishes owner, pending, approved, declined, and none', () => {
  assert.equal(
    resolveDownloadPermissionState({
      contentType: 'post',
      contentId: 'p1',
      ownerId: 'u1',
      viewerUid: 'u1',
      requests: []
    }),
    'owner'
  );
  assert.equal(
    resolveDownloadPermissionState({
      contentType: 'story',
      contentId: 's1',
      ownerId: 'u1',
      viewerUid: 'u2',
      requests: [{ contentType: 'story', contentId: 's1', requesterId: 'u2', status: 'pending', createdAt: 100 }]
    }),
    'pending'
  );
  assert.equal(
    resolveDownloadPermissionState({
      contentType: 'reel',
      contentId: 'r1',
      ownerId: 'u1',
      viewerUid: 'u2',
      requests: [
        { contentType: 'reel', contentId: 'r1', requesterId: 'u2', status: 'pending', createdAt: 100 },
        { contentType: 'reel', contentId: 'r1', requesterId: 'u2', status: 'approved', updatedAt: 200 }
      ]
    }),
    'approved'
  );
  assert.equal(
    resolveDownloadPermissionState({
      contentType: 'post',
      contentId: 'p9',
      ownerId: 'u1',
      viewerUid: 'u2',
      requests: []
    }),
    'none'
  );
});

import {
  upsertRecentQuery,
  removeRecentQuery,
  clearRecentQueries,
  upsertRecentPerson,
  removeRecentPerson,
  clampWatchPlaybackSpeed,
  createWebSearchAuditEntry,
  filterWebSearchAuditLogs,
  extractGroundingWebSources
} from './socialLogic.ts';

test('recent queries and people searches support permanent individual deletion and clear-all', () => {
  let qList = upsertRecentQuery([], 'Virat Kohli');
  qList = upsertRecentQuery(qList, 'React Vite');
  qList = upsertRecentQuery(qList, 'virat kohli');
  assert.deepEqual(qList, ['virat kohli', 'React Vite']);
  qList = removeRecentQuery(qList, 'VIRAT KOHLI');
  assert.deepEqual(qList, ['React Vite']);
  assert.deepEqual(clearRecentQueries(), []);

  let people = upsertRecentPerson([], { uid: 'u1', fullName: 'Liam', username: 'liam', avatar: '' });
  people = upsertRecentPerson(people, { uid: 'u2', fullName: 'Park', username: 'park', avatar: '' });
  people = removeRecentPerson(people, 'u1');
  assert.deepEqual(people.map((p) => p.uid), ['u2']);
});

test('clampWatchPlaybackSpeed supports 0.0x pause through 4.0x smoothly', () => {
  assert.deepEqual(clampWatchPlaybackSpeed(0), { requestedRate: 0, ytApiRate: 0.25, shouldPause: true });
  assert.deepEqual(clampWatchPlaybackSpeed(-0.5), { requestedRate: 0, ytApiRate: 0.25, shouldPause: true });
  assert.deepEqual(clampWatchPlaybackSpeed(1.5), { requestedRate: 1.5, ytApiRate: 1.5, shouldPause: false });
  assert.deepEqual(clampWatchPlaybackSpeed(3.25), { requestedRate: 3.25, ytApiRate: 2.0, shouldPause: false });
  assert.deepEqual(clampWatchPlaybackSpeed(6.5), { requestedRate: 4.0, ytApiRate: 2.0, shouldPause: false });
});

test('web search audit logs capture mode, filter properly, and extract grounded web sources', () => {
  const e1 = createWebSearchAuditEntry({ uid: 'u1', username: 'liam', fullName: 'Liam', query: 'AI news', mode: 'ai', searchedAt: 100 });
  const e2 = createWebSearchAuditEntry({ uid: 'u2', username: 'park', fullName: 'Park', query: 'Cricket live', mode: 'web', searchedAt: 200 });
  assert.ok(e1 && e2);
  const logs = [e1!, e2!];
  assert.equal(filterWebSearchAuditLogs(logs, 'liam', 'all').length, 1);
  assert.equal(filterWebSearchAuditLogs(logs, '', 'ai').length, 1);
  assert.equal(filterWebSearchAuditLogs(logs, 'cricket', 'web')[0].username, 'park');

  const sources = extractGroundingWebSources([
    { web: { uri: 'https://example.com/a', title: 'Example A' } },
    { web: { uri: 'https://example.com/a', title: 'Duplicate' } },
    { web: { uri: 'javascript:alert(1)', title: 'Bad' } },
    { web: { uri: 'https://news.org/b' } }
  ]);
  assert.deepEqual(sources, [
    { uri: 'https://example.com/a', title: 'Example A' },
    { uri: 'https://news.org/b', title: 'news.org' }
  ]);
});

import {
  isPublicWebUrl,
  parseReadableHtmlDocument,
  normalizeAttachedSongPayload,
  formatAttachedSongLabel
} from './socialLogic.ts';

test('isPublicWebUrl rejects local/private SSRF targets and accepts public URLs', () => {
  assert.equal(isPublicWebUrl('https://en.wikipedia.org/wiki/India'), true);
  assert.equal(isPublicWebUrl('http://example.org/article'), true);
  assert.equal(isPublicWebUrl('http://localhost:3000/secret'), false);
  assert.equal(isPublicWebUrl('http://127.0.0.1:8080/'), false);
  assert.equal(isPublicWebUrl('http://192.168.1.5/admin'), false);
  assert.equal(isPublicWebUrl('javascript:alert(1)'), false);
});

test('parseReadableHtmlDocument extracts clean article text and internal/external links', () => {
  const html = `
    <html>
      <head>
        <title>Space Discovery - Demo</title>
        <meta name="description" content="Latest discoveries across the solar system." />
        <meta property="og:site_name" content="Science Daily" />
        <meta property="og:image" content="/hero.jpg" />
        <script>console.log('ignore me');</script>
      </head>
      <body>
        <h1>Exploring Mars Surface</h1>
        <p>Scientists found new evidence of ancient water channels across the northern plains of Mars.</p>
        <a href="/wiki/Mars">Mars Article</a>
        <a href="javascript:void(0)">Ignore</a>
      </body>
    </html>
  `;
  const doc = parseReadableHtmlDocument(html, 'https://example.org/news/mars');
  assert.equal(doc.title, 'Space Discovery - Demo');
  assert.equal(doc.siteName, 'Science Daily');
  assert.equal(doc.image, 'https://example.org/hero.jpg');
  assert.equal(doc.sections[0].type, 'heading');
  assert.equal(doc.sections[0].text, 'Exploring Mars Surface');
  assert.equal(doc.sections[1].type, 'paragraph');
  assert.equal(doc.links.length, 1);
  assert.deepEqual(doc.links[0], { title: 'Mars Article', url: 'https://example.org/wiki/Mars' });
});

test('normalizeAttachedSongPayload & formatAttachedSongLabel preserve full song and custom 60s durations instead of resetting to 15s', () => {
  const full = normalizeAttachedSongPayload({
    id: 'song_full',
    title: 'Kesariya',
    artist: 'Arijit Singh',
    url: 'https://aac.saavncdn.com/test.mp4',
    duration: 211,
    totalDuration: 211,
    isFullSong: true,
    snippetStart: 0,
    snippetEnd: 211
  });
  assert.ok(full);
  assert.equal(full!.isFullSong, true);
  assert.equal(full!.duration, 211);
  assert.equal(full!.startTime, 0);
  assert.equal(full!.snippetEnd, 211);
  assert.equal(formatAttachedSongLabel(full), 'Full Song (3:31)');

  const custom60 = normalizeAttachedSongPayload({
    id: 'song_60',
    title: 'Tum Hi Ho',
    url: 'https://aac.saavncdn.com/test2.mp4',
    duration: 60,
    totalDuration: 240,
    isFullSong: false,
    snippetStart: 25,
    snippetEnd: 85
  });
  assert.ok(custom60);
  assert.equal(custom60!.isFullSong, false);
  assert.equal(custom60!.duration, 60);
  assert.equal(custom60!.snippetStart, 25);
  assert.equal(custom60!.snippetEnd, 85);
  assert.equal(formatAttachedSongLabel(custom60), '0:25 - 1:25 (60s)');
});

test('computeWatchHybridSpeedPlan drives true 0.0x to 4.0x speed via YT rate + boost', () => {
  const paused = computeWatchHybridSpeedPlan(0);
  assert.equal(paused.shouldPause, true);
  assert.equal(paused.extraRatePerSec, 0);

  const slow = computeWatchHybridSpeedPlan(0.1);
  assert.equal(slow.ytApiRate, 0.25);
  assert.equal(slow.useDutyCycle, true);
  assert.equal(slow.activeDutyRatio, 0.4);

  const normal = computeWatchHybridSpeedPlan(1.5);
  assert.equal(normal.ytApiRate, 1.5);
  assert.equal(normal.extraRatePerSec, 0);

  const quad = computeWatchHybridSpeedPlan(4.0);
  assert.equal(quad.requestedRate, 4.0);
  assert.equal(quad.ytApiRate, 2.0);
  assert.equal(quad.extraRatePerSec, 2.0);
  assert.equal(quad.shouldPause, false);

  assert.equal(clampNativeVideoSpeed(4.0), 4.0);
  assert.equal(clampNativeVideoSpeed(9.5), 4.0);
  assert.equal(clampNativeVideoSpeed(0.1), 0.25);
});

test('canModifyComment restricts edit to comment author and allows delete by comment author, post owner, or admin', () => {
  assert.deepEqual(
    canModifyComment({ commentAuthorId: 'u1', postAuthorId: 'u2', viewerUid: 'u1', viewerRole: 'user' }),
    { canEdit: true, canDelete: true }
  );
  assert.deepEqual(
    canModifyComment({ commentAuthorId: 'u1', postAuthorId: 'u2', viewerUid: 'u2', viewerRole: 'user' }),
    { canEdit: false, canDelete: true }
  );
  assert.deepEqual(
    canModifyComment({ commentAuthorId: 'u1', postAuthorId: 'u2', viewerUid: 'u3', viewerRole: 'admin' }),
    { canEdit: false, canDelete: true }
  );
  assert.deepEqual(
    canModifyComment({ commentAuthorId: 'u1', postAuthorId: 'u2', viewerUid: 'u3', viewerRole: 'user' }),
    { canEdit: false, canDelete: false }
  );
});

test('extractRunnableHtmlApp and normalizeAiImageSvg extract runnable HTML and sanitize SVGs', () => {
  const fenced = "Here is your calculator:\n```html\n<!DOCTYPE html><html><head><title>Tip App</title></head><body><h1>Hi</h1></body></html>\n```";
  const app = extractRunnableHtmlApp(fenced);
  assert.equal(app.title, 'Tip App');
  assert.match(app.html, /<!DOCTYPE html>/i);

  const rawSvg = '<svg viewBox="0 0 100 100" onclick="alert(1)"><script>bad()</script><circle cx="50" cy="50" r="40" fill="red"/></svg>';
  const safeSvg = normalizeAiImageSvg(rawSvg);
  assert.ok(safeSvg);
  assert.match(safeSvg!, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.equal(/<script/i.test(safeSvg!), false);
  assert.equal(/onclick=/i.test(safeSvg!), false);
});

test('computeTurboSeekStep prevents 4x buffering stalls and only advances after real playback progress', () => {
  // Never seek while buffering (playerState === 3) or paused (2)
  const bufferingStep = computeTurboSeekStep({
    playerState: 3,
    extraRatePerSec: 2.0,
    nowMs: 5000,
    lastSeekAtMs: 1000,
    lastSeekTargetSec: 10,
    currentVideoTimeSec: 12
  });
  assert.equal(bufferingStep.shouldSeek, false);

  // Enforce min 1250ms window so YouTube plays smoothly instead of freezing
  const tooSoonStep = computeTurboSeekStep({
    playerState: 1,
    extraRatePerSec: 2.0,
    nowMs: 1500,
    lastSeekAtMs: 1000,
    lastSeekTargetSec: 10,
    currentVideoTimeSec: 11
  });
  assert.equal(tooSoonStep.shouldSeek, false);

  // Do not jump again if player stayed stuck on the same frame right after a seek
  const stuckStep = computeTurboSeekStep({
    playerState: 1,
    extraRatePerSec: 2.0,
    nowMs: 2400,
    lastSeekAtMs: 1000,
    lastSeekTargetSec: 10,
    currentVideoTimeSec: 10.05
  });
  assert.equal(stuckStep.shouldSeek, false);

  // Smooth advance once player played for >= 1250ms past lastSeekTargetSec
  const validStep = computeTurboSeekStep({
    playerState: 1,
    extraRatePerSec: 2.0,
    nowMs: 2400,
    lastSeekAtMs: 1000,
    lastSeekTargetSec: 10,
    currentVideoTimeSec: 12.8,
    videoDurationSec: 120
  });
  assert.equal(validStep.shouldSeek, true);
  assert.equal(validStep.targetSec, 15.6);
});

test('safeEvaluateMathExpression, convertUnitValue, and parseGoogleInstantToolQuery handle Google-style instant tools', () => {
  assert.equal(safeEvaluateMathExpression('25 * 48 + 120'), 1320);
  assert.equal(safeEvaluateMathExpression('18% of 2500'), 450);
  assert.equal(safeEvaluateMathExpression('sqrt(625) + 2^3'), 33);
  assert.equal(safeEvaluateMathExpression('2025'), null); // Plain year should not trigger calculator

  const tempConv = convertUnitValue(30, 'c', 'f');
  assert.ok(tempConv);
  assert.equal(tempConv!.result, 86);

  const distConv = convertUnitValue(10, 'km', 'miles');
  assert.ok(distConv);
  assert.ok(Math.abs(distConv!.result - 6.21371) < 0.001);

  assert.deepEqual(parseGoogleInstantToolQuery('100 usd to inr'), {
    kind: 'currency',
    amount: 100,
    from: 'USD',
    to: 'INR'
  });
  assert.deepEqual(parseGoogleInstantToolQuery('define serendipity'), {
    kind: 'dictionary',
    word: 'serendipity'
  });
  assert.deepEqual(parseGoogleInstantToolQuery('weather in Delhi'), {
    kind: 'weather',
    location: 'Delhi'
  });
  assert.deepEqual(parseGoogleInstantToolQuery('translate good morning to hindi'), {
    kind: 'translate',
    text: 'good morning',
    targetLang: 'hindi'
  });
});

import {
  extractDirectSiteCandidate,
  extractBingNewsRealUrl,
  rankAndMergeWebResults,
  normalizeLocationUpdatePayload,
  buildReportGmailComposeUrl
} from './socialLogic.ts';

test('extractDirectSiteCandidate, extractBingNewsRealUrl, and rankAndMergeWebResults ensure diverse real websites lead SERP', () => {
  const site1 = extractDirectSiteCandidate('flipkart.com');
  assert.ok(site1);
  assert.equal(site1!.url, 'https://flipkart.com/');
  assert.equal(site1!.domain, 'flipkart.com');

  assert.equal(extractDirectSiteCandidate('3.14'), null);
  assert.equal(extractDirectSiteCandidate('best laptops in india'), null);

  const unwrapped = extractBingNewsRealUrl(
    'http://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3a%2f%2fwww.indiatoday.in%2ftech%2fstory&c=123'
  );
  assert.equal(unwrapped, 'https://www.indiatoday.in/tech/story');

  const merged = rankAndMergeWebResults({
    officialSites: [
      { title: 'Flipkart', url: 'https://www.flipkart.com/', snippet: 'Online shopping', displayUrl: 'flipkart.com', source: 'Official Site' }
    ],
    diverseWebSites: [
      { title: 'Flipkart Deals News', url: 'https://www.indiatoday.in/tech/story', snippet: 'Sale news', displayUrl: 'indiatoday.in', source: 'India Today' }
    ],
    referenceResults: [
      { title: 'Flipkart - Wiki 1', url: 'https://en.wikipedia.org/wiki/Flipkart', snippet: 'Wiki', displayUrl: 'en.wikipedia.org', source: 'Wikipedia' },
      { title: 'E-commerce - Wiki 2', url: 'https://en.wikipedia.org/wiki/E-commerce', snippet: 'Wiki', displayUrl: 'en.wikipedia.org', source: 'Wikipedia' },
      { title: 'India - Wiki 3', url: 'https://en.wikipedia.org/wiki/India', snippet: 'Wiki', displayUrl: 'en.wikipedia.org', source: 'Wikipedia' }
    ],
    maxReference: 2
  });

  assert.equal(merged[0].url, 'https://www.flipkart.com/');
  assert.equal(merged[1].url, 'https://www.indiatoday.in/tech/story');
  assert.equal(merged.filter((r) => r.source === 'Wikipedia').length, 2);
});

test('rewriteHtmlForInAppProxy injects base URL, removes frame-blocking meta tags, and wires postMessage navigation', () => {
  const rawHtml = `<html><head><meta http-equiv="X-Frame-Options" content="DENY"><title>Demo</title></head><body><a href="/deals">Deals</a></body></html>`;
  const rewritten = rewriteHtmlForInAppProxy(rawHtml, 'https://www.flipkart.com/');
  assert.ok(rewritten.includes('<base href="https://www.flipkart.com/" target="_self">'));
  assert.ok(!/X-Frame-Options/i.test(rewritten));
  assert.ok(rewritten.includes('nova-proxy-navigate'));
});

test('normalizeLocationUpdatePayload validates coordinates and buildReportGmailComposeUrl builds kpgraphics11 Gmail URL', () => {
  assert.equal(normalizeLocationUpdatePayload({ lat: 95, lng: 77 }), null);
  const loc = normalizeLocationUpdatePayload({
    lat: 28.6139123,
    lng: 77.2090123,
    accuracyMeters: 18.4,
    city: 'New Delhi',
    country: 'India',
    source: 'gps'
  });
  assert.ok(loc);
  assert.equal(loc!.lat, 28.613912);
  assert.equal(loc!.lng, 77.209012);
  assert.equal(loc!.displayAddress, 'New Delhi, India');

  const gmailUrl = buildReportGmailComposeUrl({
    targetGmail: 'kpgraphics11@gmail.com',
    reporterName: 'Park User',
    reporterUsername: 'park',
    category: 'Web Search',
    message: 'Screenshot attached for issue'
  });
  assert.ok(gmailUrl.includes('mail.google.com/mail/'));
  assert.ok(gmailUrl.includes('kpgraphics11%40gmail.com'));

  // Unified Search Audit categories (YouTube, Explore, Users, AI, Web)
  const ytLog = createWebSearchAuditEntry({ uid: 'u1', username: 'park', query: 'arijit singh', mode: 'youtube', searchedAt: 500 });
  const expLog = createWebSearchAuditEntry({ uid: 'u1', username: 'park', query: 'rahul', mode: 'explore', searchedAt: 600 });
  assert.equal(ytLog?.mode, 'youtube');
  assert.equal(expLog?.mode, 'explore');
  assert.equal(filterWebSearchAuditLogs([ytLog!, expLog!], '', 'youtube').length, 1);
});

test('parseYouTubeSearchHtml extracts Shorts (reelItemRenderer & shortsLockupViewModel) and splits videos cleanly', () => {
  const mixedHtml = `<script>var ytInitialData = {"contents":{"twoColumnSearchResultsRenderer":{"primaryContents":{"sectionListRenderer":{"contents":[{"itemSectionRenderer":{"contents":[{"videoRenderer":{"videoId":"BddP6PYo2gs","title":{"runs":[{"text":"Kesariya Full Song"}]},"ownerText":{"runs":[{"text":"Sony Music"}]},"shortViewCountText":{"simpleText":"500M views"},"publishedTimeText":{"simpleText":"2 years ago"},"lengthText":{"simpleText":"4:28"}}},{"reelItemRenderer":{"videoId":"9bZkp7q19f0","headline":{"simpleText":"Quick Guitar Hook #shorts"},"viewCountText":{"simpleText":"1.4M views"}}},{"shortsLockupViewModel":{"onTap":{"innertubeCommand":{"commandMetadata":{"webCommandMetadata":{"url":"/shorts/dQw4w9WgXcQ"}}}},"overlayMetadata":{"primaryText":{"content":"Coding Setup Tour"},"secondaryText":{"content":"820K views"}}}}]}}]}}}}};</script>`;
  const parsed = parseYouTubeSearchHtml(mixedHtml, 20);
  assert.equal(parsed.length, 3);
  const { videos, shorts } = splitWatchVideosAndShorts(parsed);
  assert.equal(videos.length, 1);
  assert.equal(videos[0].videoId, 'BddP6PYo2gs');
  assert.equal(shorts.length, 2);
  assert.equal(shorts[0].videoId, '9bZkp7q19f0');
  assert.equal(shorts[0].isShort, true);
  assert.equal(shorts[1].videoId, 'dQw4w9WgXcQ');
  assert.equal(shorts[1].title, 'Coding Setup Tour');
});

test('getWatchSpeedEngineStatus and >2.0x turbo seek math handle 2.5x, 3.0x, 3.5x, and 4.0x smoothly', () => {
  const speeds = [2.5, 3.0, 3.5, 4.0];
  for (const rate of speeds) {
    const plan = computeWatchHybridSpeedPlan(rate);
    assert.equal(plan.ytApiRate, 2.0);
    assert.equal(plan.extraRatePerSec, Math.round((rate - 2.0) * 100) / 100);
    const status = getWatchSpeedEngineStatus(rate, true);
    assert.equal(status.mode, 'turbo');
    assert.ok(status.label.includes(`${rate.toFixed(2)}x`));
    assert.ok(status.label.includes('Turbo Engine'));

    const step = computeTurboSeekStep({
      playerState: 1,
      extraRatePerSec: plan.extraRatePerSec,
      nowMs: 3000,
      lastSeekAtMs: 1400,
      lastSeekTargetSec: 10,
      currentVideoTimeSec: 13.2,
      videoDurationSec: 300
    });
    assert.equal(step.shouldSeek, true);
    assert.ok(step.targetSec > 13.2);
  }
});

import { buildChatHistoryFilename, formatChatHistoryText } from './socialLogic.ts';

test('formatChatHistoryText and buildChatHistoryFilename generate clean formatted chat logs', () => {
  const exportedAt = Date.UTC(2026, 10, 17, 10, 30, 0);
  assert.equal(buildChatHistoryFilename('@Rahul_Dev!', exportedAt), 'nova-chat-rahul_dev-2026-11-17.txt');

  const emptyTxt = formatChatHistoryText({
    currentUser: { uid: 'u1', fullName: 'Aarav', username: 'aarav' },
    partnerUser: { uid: 'u2', fullName: 'Rahul', username: 'rahul' },
    messages: [],
    exportedAt
  });
  assert.ok(emptyTxt.includes('NOVA Encrypted Chat History'));
  assert.ok(emptyTxt.includes('Total Messages: 0'));
  assert.ok(emptyTxt.includes('No messages in this conversation yet.'));

  const txt = formatChatHistoryText({
    currentUser: { uid: 'u1', fullName: 'Aarav', username: 'aarav' },
    partnerUser: { uid: 'u2', fullName: 'Rahul', username: 'rahul' },
    exportedAt,
    messages: [
      { id: 'm2', senderId: 'u2', text: '', messageType: 'sticker', sticker: { label: 'Chai Time' }, timestamp: 2000 },
      { id: 'm1', senderId: 'u1', text: 'Hey Rahul!', timestamp: 1000 },
      { id: 'm3', senderId: 'u1', text: 'deleted', deleted: true, timestamp: 3000 },
      { id: 'm4', senderId: 'u2', text: '📷 Photo', mediaUrl: 'data:image/png;base64,abc', timestamp: 4000 }
    ]
  });

  const idx1 = txt.indexOf('Aarav (@aarav): Hey Rahul!');
  const idx2 = txt.indexOf('Rahul (@rahul): [Sticker: Chai Time]');
  const idx3 = txt.indexOf('Aarav (@aarav): [Message deleted]');
  const idx4 = txt.indexOf('Rahul (@rahul): [Photo]');
  assert.ok(idx1 > 0 && idx2 > idx1 && idx3 > idx2 && idx4 > idx3);
});

import {
  computeDriftAnchoredTurboStep,
  parseDuckDuckGoHtmlResults,
  shouldAutoTriggerWebAiOverview
} from './socialLogic.ts';

test('computeDriftAnchoredTurboStep eliminates 4x skipping, double-counting, and keyframe over-jumps', () => {
  // 1. Initializes anchor cleanly on first active tick
  const initStep = computeDriftAnchoredTurboStep({
    playerState: 1,
    requestedRate: 4.0,
    nowMs: 1000,
    anchorWallMs: 0,
    anchorVideoSec: 0,
    currentVideoTimeSec: 10,
    lastSeekAtMs: 0
  });
  assert.equal(initStep.shouldSeek, false);
  assert.equal(initStep.shouldReanchor, true);

  // 2. Does NOT seek when YT keyframe already caught up / landed ahead of wall-clock target
  const aheadStep = computeDriftAnchoredTurboStep({
    playerState: 1,
    requestedRate: 4.0,
    nowMs: 2000, // 1s elapsed -> expected = 10 + 4.0 = 14.0s
    anchorWallMs: 1000,
    anchorVideoSec: 10,
    currentVideoTimeSec: 13.8, // drift is only 0.2s (< 0.55s) -> zero skip!
    lastSeekAtMs: 1400
  });
  assert.equal(aheadStep.shouldSeek, false);
  assert.equal(aheadStep.shouldReanchor, false);

  // 3. Bounds each hop smoothly (<= 1.35s) instead of jumping 2.5s-4.4s chunks
  const smoothStep = computeDriftAnchoredTurboStep({
    playerState: 1,
    requestedRate: 4.0,
    nowMs: 2000, // 1s elapsed -> expected = 14.0s
    anchorWallMs: 1000,
    anchorVideoSec: 10,
    currentVideoTimeSec: 12.0, // native played 2.0s; drift = 2.0s -> hop capped at +1.35s (13.35s)
    lastSeekAtMs: 1300,
    videoDurationSec: 120
  });
  assert.equal(smoothStep.shouldSeek, true);
  assert.equal(smoothStep.targetSec, 13.35);

  // 4. Re-anchors after long buffer or manual scrub instead of catapulting far forward
  const scrubStep = computeDriftAnchoredTurboStep({
    playerState: 1,
    requestedRate: 4.0,
    nowMs: 10000, // expected would be 10 + 36 = 46s
    anchorWallMs: 1000,
    anchorVideoSec: 10,
    currentVideoTimeSec: 18, // drift = 28s (> 6s threshold)
    lastSeekAtMs: 2000
  });
  assert.equal(scrubStep.shouldSeek, false);
  assert.equal(scrubStep.shouldReanchor, true);

  // 5. Buffering cooldown blocks seek debt
  const cooldownStep = computeDriftAnchoredTurboStep({
    playerState: 1,
    requestedRate: 4.0,
    nowMs: 2500,
    anchorWallMs: 1000,
    anchorVideoSec: 10,
    currentVideoTimeSec: 11,
    lastSeekAtMs: 1200,
    bufferCooldownUntilMs: 3000
  });
  assert.equal(cooldownStep.shouldSeek, false);
  assert.equal(cooldownStep.shouldReanchor, true);
});

test('parseGoogleInstantToolQuery, parseDuckDuckGoHtmlResults, and shouldAutoTriggerWebAiOverview power superior Web Search', () => {
  assert.deepEqual(parseGoogleInstantToolQuery('timer 5 min'), {
    kind: 'timer',
    initialSeconds: 300,
    label: '5 min Timer',
    isStopwatch: false
  });
  assert.deepEqual(parseGoogleInstantToolQuery('stopwatch'), {
    kind: 'timer',
    initialSeconds: 0,
    label: 'Stopwatch',
    isStopwatch: true
  });
  const col = parseGoogleInstantToolQuery('#4285f4');
  assert.equal(col?.kind, 'color');
  if (col?.kind === 'color') {
    assert.equal(col.hex, '#4285f4');
    assert.equal(col.rgb, 'rgb(66, 133, 244)');
  }
  const tz = parseGoogleInstantToolQuery('time in Tokyo');
  assert.deepEqual(tz, {
    kind: 'timezone',
    city: 'Tokyo',
    timeZone: 'Asia/Tokyo',
    regionLabel: 'Japan Standard Time'
  });
  assert.deepEqual(parseGoogleInstantToolQuery('strong password 20'), {
    kind: 'password',
    defaultLength: 20
  });

  const ddgHtml = `<div class="result results_links results_links_deep web-result "><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Freact.dev%2Flearn&amp;rut=1">Learn React &amp; UI</a><a class="result__snippet">Official interactive guide to modern components.</a></div>`;
  const parsedWeb = parseDuckDuckGoHtmlResults(ddgHtml, 5);
  assert.equal(parsedWeb.length, 1);
  assert.equal(parsedWeb[0].url, 'https://react.dev/learn');
  assert.equal(parsedWeb[0].title, 'Learn React & UI');
  assert.equal(parsedWeb[0].displayUrl, 'react.dev');

  assert.equal(shouldAutoTriggerWebAiOverview({ query: 'what is quantum computing', autoOverviewEnabled: true }), true);
  assert.equal(shouldAutoTriggerWebAiOverview({ query: '25 * 48', autoOverviewEnabled: true, instantToolKind: 'calculator' }), false);
  assert.equal(shouldAutoTriggerWebAiOverview({ query: 'flipkart.com', autoOverviewEnabled: true, isDirectSiteUrl: true }), false);
});

test('isMutualFollow and canViewPrivateFollowLists enforce mutual-follow visibility on private accounts', () => {
  const userA = { uid: 'a', role: 'user', following: ['b'], followers: [] as string[] };
  const privateB_oneWay = { uid: 'b', isPrivate: true, followers: ['a'], following: [] as string[] };
  const privateB_mutual = { uid: 'b', isPrivate: true, followers: ['a'], following: ['a'] };
  const publicC = { uid: 'c', isPrivate: false, followers: [] as string[], following: [] as string[] };

  assert.equal(isMutualFollow(userA, privateB_oneWay), false);
  assert.equal(canViewPrivateFollowLists(userA, privateB_oneWay), false);

  assert.equal(isMutualFollow(userA, privateB_mutual), true);
  assert.equal(canViewPrivateFollowLists(userA, privateB_mutual), true);

  assert.equal(canViewPrivateFollowLists(userA, publicC), true);
  assert.equal(canViewPrivateFollowLists({ uid: 'admin1', role: 'admin' }, privateB_oneWay), true);
  assert.equal(canViewPrivateFollowLists(privateB_oneWay, privateB_oneWay), true);
});

test('upsertStoryReaction and getViewerStoryReaction store, update, and retrieve viewer emoji cleanly', () => {
  const first = upsertStoryReaction([], {
    uid: 'u1',
    fullName: 'Aarav',
    username: 'aarav',
    avatar: 'a.jpg',
    emoji: '🔥',
    reactedAt: 100
  });
  assert.equal(first.reactions.length, 1);
  assert.equal(getViewerStoryReaction(first.reactions, 'u1')?.emoji, '🔥');
  assert.equal(getViewerStoryReaction(first.reactions, 'u2'), null);

  const updated = upsertStoryReaction(first.reactions, {
    uid: 'u1',
    fullName: 'Aarav',
    username: 'aarav',
    avatar: 'a.jpg',
    emoji: '❤️',
    reactedAt: 200
  });
  assert.equal(updated.reactions.length, 1);
  assert.equal(getViewerStoryReaction(updated.reactions, 'u1')?.emoji, '❤️');
});

test('rankWatchRecommendations prioritizes channels, categories, and topics from watch history', () => {
  const catalog = [
    { videoId: 'v1', title: 'Cooking Pasta Easy Recipe', channel: 'Chef Kitchen', category: 'food' },
    { videoId: 'v2', title: 'TypeScript Advanced Generics Tutorial', channel: 'Fireship', category: 'coding' },
    { videoId: 'v3', title: 'Top 10 Football Goals', channel: 'Sports Hub', category: 'sports' }
  ];
  const history = [
    { videoId: 'old1', title: 'React & TypeScript Crash Course', channel: 'Fireship', category: 'coding', watchCount: 3 }
  ];
  const { ranked, topInterestTopic } = rankWatchRecommendations({
    items: catalog,
    history,
    searchQueries: ['typescript coding']
  });
  assert.equal(ranked[0].videoId, 'v2');
  assert.ok(topInterestTopic);
});

test('formatWhatsAppDirectUrl normalizes local 10-digit numbers with country code across link targets', () => {
  const waMe = formatWhatsAppDirectUrl('98765 43210', 'Hi there', '91', 'wa_me');
  assert.equal(waMe.normalizedDigits, '919876543210');
  assert.equal(waMe.href, 'https://wa.me/919876543210?text=Hi%20there');

  const webTarget = formatWhatsAppDirectUrl('+44 7700 900077', 'Hello UK', '91', 'web');
  assert.equal(webTarget.normalizedDigits, '447700900077');
  assert.equal(webTarget.href, 'https://web.whatsapp.com/send?phone=447700900077&text=Hello%20UK');

  const schemeTarget = formatWhatsAppDirectUrl('', 'Share message', '91', 'app_scheme');
  assert.equal(schemeTarget.href, 'whatsapp://send?text=Share%20message');
});

test('rewriteHtmlForInAppProxy rewrites fetch, XHR, forms, targets, and absolute proxy URLs for interactive sites', () => {
  const html = '<html><head><title>Test</title></head><body><a href="/next" target="_top">Go</a><form action="/submit"><textarea></textarea></form></body></html>';
  const rewritten = rewriteHtmlForInAppProxy(html, 'https://example.com/chat', 'http://localhost:3000/api/web-proxy', 'sess1');
  assert.match(rewritten, /<base href="https:\/\/example\.com\/chat" target="_self">/);
  assert.doesNotMatch(rewritten, /target="_top"/);
  assert.match(rewritten, /target="_self"/);
  assert.match(rewritten, /http:\/\/localhost:3000\/api\/web-proxy/);
  assert.match(rewritten, /Object\.defineProperty\(document,'cookie'/);
  assert.match(rewritten, /Object\.defineProperty\(window,'localStorage'/);
  assert.match(rewritten, /window\.fetch/);
  assert.match(rewritten, /XMLHttpRequest/);
  assert.match(rewritten, /e\.key==='Enter'/);

  const wikiMerged = rankAndMergeWebResults({
    query: 'python programming language wikipedia',
    diverseWebSites: [
      { title: 'YAML vs YML', url: 'https://stackoverflow.com/q/1', snippet: 'SO', displayUrl: 'stackoverflow.com', source: 'StackOverflow' }
    ],
    referenceResults: [
      { title: 'Python (programming language) — Wikipedia', url: 'https://en.wikipedia.org/wiki/Python_(programming_language)', snippet: 'Wiki', displayUrl: 'en.wikipedia.org', source: 'Wikipedia' }
    ]
  });
  assert.equal(wikiMerged[0]?.source, 'Wikipedia');
});

test('PROBLEM_REPORT_TARGET_EMAIL defaults to parknovaserver@gmail.com in compose URL', () => {
  assert.equal(PROBLEM_REPORT_TARGET_EMAIL, 'parknovaserver@gmail.com');
  const defaultUrl = buildReportGmailComposeUrl({
    reporterName: 'Demo User',
    reporterUsername: 'demo',
    category: 'Bug / Issue',
    message: 'Report test'
  });
  assert.ok(defaultUrl.includes('parknovaserver%40gmail.com'));
});

test('resolveMessageReceiptStatus distinguishes sending, sent, delivered, and read states accurately', () => {
  assert.equal(
    resolveMessageReceiptStatus({ id: 'temp_1', senderId: 'u1', receiverId: 'u2', readBy: ['u1'] }, 'u1', true).state,
    'sending'
  );
  assert.equal(
    resolveMessageReceiptStatus({ id: 'm1', senderId: 'u1', receiverId: 'u2', readBy: ['u1'] }, 'u1', false).state,
    'sent'
  );
  assert.equal(
    resolveMessageReceiptStatus({ id: 'm2', senderId: 'u1', receiverId: 'u2', readBy: ['u1'], deliveredAt: 1000 }, 'u1', false).state,
    'delivered'
  );
  assert.equal(
    resolveMessageReceiptStatus({ id: 'm3', senderId: 'u1', receiverId: 'u2', readBy: ['u1', 'u2'], readAt: 2000 }, 'u1', false).state,
    'read'
  );
});

test('summarizeStoryReactions groups emoji counts in descending frequency order', () => {
  const summary = summarizeStoryReactions([
    { uid: 'u1', emoji: '🔥' },
    { uid: 'u2', emoji: '❤️' },
    { uid: 'u3', emoji: '🔥' },
    { uid: 'u4', emoji: '😍' }
  ]);
  assert.equal(summary.total, 4);
  assert.deepEqual(summary.groups[0], { emoji: '🔥', count: 2 });
  assert.equal(summary.groups.length, 3);
});

test('extractYouTubeChannelIdentifier parses @handle, channelId, /c/, and /user/ inputs without matching video URLs', () => {
  assert.deepEqual(extractYouTubeChannelIdentifier('https://www.youtube.com/@Fireship/videos'), {
    type: 'handle',
    value: '@Fireship',
    canonicalPath: '/@Fireship'
  });
  assert.deepEqual(extractYouTubeChannelIdentifier('@tseries'), {
    type: 'handle',
    value: '@tseries',
    canonicalPath: '/@tseries'
  });
  assert.deepEqual(extractYouTubeChannelIdentifier('https://www.youtube.com/channel/UCsBjURrPoezykLs9EqgamOA'), {
    type: 'channelId',
    value: 'UCsBjURrPoezykLs9EqgamOA',
    canonicalPath: '/channel/UCsBjURrPoezykLs9EqgamOA'
  });
  assert.equal(extractYouTubeChannelIdentifier('https://www.youtube.com/watch?v=Tn6-PIqc4UM'), null);
});

test('parseYouTubeSearchChannelsHtml extracts channel avatar, handle, subscriber count across both YouTube layouts', () => {
  const fakeHtml = `<script>var ytInitialData = ${JSON.stringify({
    contents: {
      sectionListRenderer: {
        contents: [
          {
            channelRenderer: {
              channelId: 'UCsBjURrPoezykLs9EqgamOA',
              title: { simpleText: 'Fireship' },
              navigationEndpoint: {
                browseEndpoint: {
                  browseId: 'UCsBjURrPoezykLs9EqgamOA',
                  canonicalBaseUrl: '/@Fireship'
                }
              },
              thumbnail: {
                thumbnails: [{ url: '//yt3.ggpht.com/fireship.jpg' }]
              },
              subscriberCountText: { simpleText: '@Fireship' },
              videoCountText: { simpleText: '4.34M subscribers' },
              descriptionSnippet: { runs: [{ text: 'High-intensity code tutorials' }] },
              ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED' } }]
            }
          }
        ]
      }
    }
  })};</script>`;

  const channels = parseYouTubeSearchChannelsHtml(fakeHtml, 5);
  assert.equal(channels.length, 1);
  assert.equal(channels[0].title, 'Fireship');
  assert.equal(channels[0].handle, '@Fireship');
  assert.equal(channels[0].subscriberCountText, '4.34M subscribers');
  assert.equal(channels[0].avatar, 'https://yt3.ggpht.com/fireship.jpg');
  assert.equal(channels[0].verified, true);
  assert.equal(channels[0].url, 'https://www.youtube.com/@Fireship');
});

test('parseYouTubeChannelHtml extracts channel banner, metadata, lockupViewModel videos, and shortsLockupViewModel shorts', () => {
  const videosHtml = `<script>var ytInitialData = ${JSON.stringify({
    metadata: {
      channelMetadataRenderer: {
        title: 'Fireship',
        description: 'Tech tutorials',
        externalId: 'UCsBjURrPoezykLs9EqgamOA',
        vanityChannelUrl: 'https://www.youtube.com/@Fireship'
      }
    },
    header: {
      pageHeaderRenderer: {
        content: {
          pageHeaderViewModel: {
            title: {
              dynamicTextViewModel: {
                text: { content: 'Fireship' }
              }
            },
            banner: {
              imageBannerViewModel: {
                image: { sources: [{ url: 'https://yt3.googleusercontent.com/banner.jpg' }] }
              }
            },
            image: {
              decoratedAvatarViewModel: {
                avatar: {
                  avatarViewModel: {
                    image: { sources: [{ url: 'https://yt3.googleusercontent.com/avatar.jpg' }] }
                  }
                }
              }
            },
            metadata: {
              contentMetadataViewModel: {
                metadataRows: [
                  { metadataParts: [{ text: { content: '@Fireship' } }] },
                  { metadataParts: [{ text: { content: '4.34M subscribers' } }, { text: { content: '869 videos' } }] }
                ]
              }
            }
          }
        }
      }
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              selected: true,
              content: {
                richGridRenderer: {
                  contents: [
                    {
                      richItemRenderer: {
                        content: {
                          lockupViewModel: {
                            contentId: 'Tn6-PIqc4UM',
                            contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                            contentImage: {
                              thumbnailViewModel: {
                                image: { sources: [{ url: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/hq720.jpg' }] },
                                overlays: [
                                  {
                                    thumbnailBottomOverlayViewModel: {
                                      badges: [{ thumbnailBadgeViewModel: { text: '2:14' } }]
                                    }
                                  }
                                ]
                              }
                            },
                            metadata: {
                              lockupMetadataViewModel: {
                                title: { content: 'React in 100 Seconds' },
                                metadata: {
                                  contentMetadataViewModel: {
                                    metadataRows: [
                                      { metadataParts: [{ text: { content: '3.1M' } }, { text: { content: '2y ago' } }] }
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  ]
                }
              }
            }
          }
        ]
      }
    }
  })};</script>`;

  const shortsHtml = `<script>var ytInitialData = ${JSON.stringify({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              selected: true,
              content: {
                richGridRenderer: {
                  contents: [
                    {
                      richItemRenderer: {
                        content: {
                          shortsLockupViewModel: {
                            onTap: {
                              innertubeCommand: {
                                reelWatchEndpoint: { videoId: 'fwBIZRq-vzY' }
                              }
                            },
                            overlayMetadata: {
                              primaryText: { content: '5 Linux tips' },
                              secondaryText: { content: '1.7M views' }
                            },
                            thumbnail: { sources: [{ url: 'https://i.ytimg.com/vi/fwBIZRq-vzY/frame0.jpg' }] }
                          }
                        }
                      }
                    }
                  ]
                }
              }
            }
          }
        ]
      }
    }
  })};</script>`;

  const parsed = parseYouTubeChannelHtml(videosHtml, shortsHtml);
  assert.ok(parsed.channel);
  assert.equal(parsed.channel.title, 'Fireship');
  assert.equal(parsed.channel.handle, '@Fireship');
  assert.equal(parsed.channel.subscriberCountText, '4.34M subscribers');
  assert.equal(parsed.channel.videoCountText, '869 videos');
  assert.equal(parsed.channel.banner, 'https://yt3.googleusercontent.com/banner.jpg');
  assert.equal(parsed.videos.length, 1);
  assert.equal(parsed.videos[0].videoId, 'Tn6-PIqc4UM');
  assert.equal(parsed.videos[0].lengthText, '2:14');
  assert.equal(parsed.videos[0].viewCountText, '3.1M views');
  assert.equal(parsed.shorts.length, 1);
  assert.equal(parsed.shorts[0].videoId, 'fwBIZRq-vzY');
  assert.equal(parsed.shorts[0].isShort, true);
});

test('classifyNovaInAppUrl and extractUrlsFromText route YouTube, WhatsApp, NOVA links, and websites inside the app', () => {
  const ytVid = classifyNovaInAppUrl('https://youtu.be/Tn6-PIqc4UM');
  assert.equal(ytVid.kind, 'youtube_video');
  if (ytVid.kind === 'youtube_video') assert.equal(ytVid.videoId, 'Tn6-PIqc4UM');

  const ytChan = classifyNovaInAppUrl('https://www.youtube.com/@Fireship');
  assert.equal(ytChan.kind, 'youtube_channel');

  const waLink = classifyNovaInAppUrl('https://wa.me/919876543210?text=Hello%20NOVA');
  assert.equal(waLink.kind, 'whatsapp');
  if (waLink.kind === 'whatsapp') {
    assert.equal(waLink.phoneDigits, '919876543210');
    assert.equal(waLink.text, 'Hello NOVA');
  }

  const novaLink = classifyNovaInAppUrl('https://nova.example.com/?reel=reel_42');
  assert.equal(novaLink.kind, 'nova_shared');

  const webLink = classifyNovaInAppUrl('https://en.wikipedia.org/wiki/India');
  assert.equal(webLink.kind, 'web');

  const segments = extractUrlsFromText('Check https://youtube.com/@Fireship, or message https://wa.me/919876543210.');
  assert.deepEqual(segments, [
    { type: 'text', value: 'Check ' },
    { type: 'url', value: 'https://youtube.com/@Fireship' },
    { type: 'text', value: ', or message ' },
    { type: 'url', value: 'https://wa.me/919876543210' },
    { type: 'text', value: '.' }
  ]);
});

import {
  isCodingOrTechSearchQuery,
  parseDuckDuckGoLiteResults,
  detectUpstreamBotChallenge,
  isJinaBotStubContent,
  unwrapProxiedExternalUrl,
  extractQueryTermFromSiteUrl,
  buildDirectSiteSearchUrl,
  parseSiteScopedQuery,
  buildBotFallbackQuickLinks
} from './socialLogic.ts';

test('isCodingOrTechSearchQuery separates consumer/general queries from developer queries', () => {
  assert.equal(isCodingOrTechSearchQuery('sarkari result'), false);
  assert.equal(isCodingOrTechSearchQuery('flipkart big billion days'), false);
  assert.equal(isCodingOrTechSearchQuery('amazon india iphone 15'), false);
  assert.equal(isCodingOrTechSearchQuery('live cricket score india'), false);

  assert.equal(isCodingOrTechSearchQuery('react useEffect cleanup'), true);
  assert.equal(isCodingOrTechSearchQuery('python fastapi tutorial'), true);
  assert.equal(isCodingOrTechSearchQuery('docker compose postgres error'), true);
});

test('parseDuckDuckGoLiteResults unwraps uddg redirects and extracts snippets cleanly', () => {
  const liteHtml = `<table><tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.sarkariresult.com%2F&amp;rut=1" class='result-link'>Sarkari Result Official Portal</a></td></tr><tr><td class='result-snippet'>Latest Govt Jobs, Admit Card, Answer Key and Board Results.</td></tr></table>`;
  const parsed = parseDuckDuckGoLiteResults(liteHtml, 5);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].url, 'https://www.sarkariresult.com/');
  assert.equal(parsed[0].title, 'Sarkari Result Official Portal');
  assert.equal(parsed[0].displayUrl, 'sarkariresult.com');
  assert.match(parsed[0].snippet, /Latest Govt Jobs/);
});

test('detectUpstreamBotChallenge catches Amazon/Cloudflare/CloudFront stubs and distinguishes AI sites', () => {
  const amazonStub = detectUpstreamBotChallenge({
    status: 200,
    hostname: 'www.amazon.in',
    html: '<html><head><script>function triggerInterstitialChallenge(){xhr.open("GET","/_sec/verify?provider=interstitial")}</script></head><body>&nbsp;</body></html>'
  });
  assert.equal(amazonStub.blocked, true);
  assert.equal(amazonStub.isAiSite, false);

  const stackCf = detectUpstreamBotChallenge({
    status: 403,
    hostname: 'stackoverflow.com',
    html: '<html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue</body></html>'
  });
  assert.equal(stackCf.blocked, true);
  assert.equal(stackCf.isAiSite, false);

  const chatgptShell = detectUpstreamBotChallenge({
    status: 403,
    hostname: 'chatgpt.com',
    html: '<html><head><title>Just a moment...</title></head><body>Cloudflare</body></html>'
  });
  assert.equal(chatgptShell.blocked, true);
  assert.equal(chatgptShell.isAiSite, true);

  const realWiki = detectUpstreamBotChallenge({
    status: 200,
    hostname: 'en.wikipedia.org',
    html: `<html><head><title>India - Wikipedia</title></head><body><main>${'India is a country in South Asia. '.repeat(30)}</main></body></html>`
  });
  assert.equal(realWiki.blocked, false);
});

test('rewriteHtmlForInAppProxy shims indexedDB, history.pushState, strips SRI/crossorigin & font preloads, rewrites SVG <use>, protects SSR & skips APP_ORIGIN', () => {
  const raw = '<html><head><meta http-equiv="refresh" content="0;url=https://shop.example.com/deals"><link rel="preload" as="font" href="/fonts/roboto.woff2" crossorigin="anonymous"><link rel="stylesheet" href="/app.css" crossorigin="anonymous"><style id="antiClickjack">body{display:none!important}</style><script src="/app.js" integrity="sha384-abc" crossorigin="anonymous"></script><script type="module" src="https://cdn.example.com/mod.js"></script></head><body><svg><use href="/images/sprite_v6.svg?v=5#cb-plus" class="ico"></use></svg><div id="__next">Rich content</div></body></html>';
  const out = rewriteHtmlForInAppProxy(raw, 'https://shop.example.com/', 'https://ais-dev-example.run.app/api/web-proxy', 's1');
  assert.doesNotMatch(out, /integrity=/i);
  assert.doesNotMatch(out, /crossorigin=/i);
  assert.doesNotMatch(out, /fonts\/roboto\.woff2/i);
  assert.match(out, /https:\/\/ais-dev-example\.run\.app\/api\/px\/[A-Za-z0-9_-]+\/app\.css/);
  assert.doesNotMatch(out, /id="antiClickjack"/i);
  assert.doesNotMatch(out, /http-equiv="refresh"/i);
  assert.match(out, /https:\/\/ais-dev-example\.run\.app\/api\/px\/[A-Za-z0-9_-]+\/mod\.js/);
  assert.match(out, /data-nova-use-href="https:\/\/shop\.example\.com\/images\/sprite_v6\.svg\?v=5#cb-plus"/);
  assert.match(out, /href="#cb-plus"/);
  assert.doesNotMatch(out, /<use[^>]*\bhref="\/images\/sprite_v6\.svg/i);
  assert.match(out, /_needsIdbShim/);
  assert.match(out, /APP_ORIGIN="https:\/\/ais-dev-example\.run\.app"/);
  assert.match(out, /serviceWorker/);
  assert.match(out, /curLen<90/);
  assert.match(out, /nova-proxy-url-sync/);
  assert.match(out, /unwrapProxy/);
  assert.match(out, /Application error/);
  assert.match(out, /grey-placeholder/);
  assert.match(out, /hydrateSvgSprites/);
  assert.match(out, /https:\/\/shop\.example\.com\/deals/);

  assert.equal(
    unwrapProxiedExternalUrl('https://www.bbc.com/api/web-proxy?url=https%3A%2F%2Fwww.bbc.com%2Fnews'),
    'https://www.bbc.com/news'
  );
  assert.equal(unwrapProxiedExternalUrl('https://www.bbc.com/sport'), 'https://www.bbc.com/sport');
});

test('extractQueryTermFromSiteUrl, buildDirectSiteSearchUrl, parseSiteScopedQuery, and buildBotFallbackQuickLinks handle Amazon & bot-walled search flows', () => {
  assert.equal(extractQueryTermFromSiteUrl('https://www.amazon.com/s?k=gaming+laptop&ref=nb'), 'gaming laptop');
  assert.equal(extractQueryTermFromSiteUrl('https://www.flipkart.com/search?q=iphone+15'), 'iphone 15');
  assert.equal(extractQueryTermFromSiteUrl('https://www.amazon.com/'), '');

  assert.equal(
    buildDirectSiteSearchUrl('amazon.com', 'https://www.amazon.com', 'laptop'),
    'https://www.amazon.com/s?k=laptop'
  );
  assert.equal(
    buildDirectSiteSearchUrl('reddit.com', 'https://www.reddit.com', 'ai news'),
    'https://www.reddit.com/search/?q=ai%20news'
  );

  const parsedScope = parseSiteScopedQuery('site:amazon.com laptop');
  assert.ok(parsedScope);
  assert.equal(parsedScope.host, 'amazon.com');
  assert.equal(parsedScope.brand, 'amazon');
  assert.equal(parsedScope.term, 'laptop');
  assert.equal(parsedScope.directSearchUrl, 'https://www.amazon.com/s?k=laptop');

  const quickItems = buildBotFallbackQuickLinks('amazon.com', 'https://www.amazon.com', 'laptop');
  assert.ok(quickItems.length >= 4);
  assert.ok(quickItems[0].url.includes('amazon.com/s?k=laptop'));

  const ranked = rankAndMergeWebResults({
    query: 'site:amazon.com laptop',
    officialSites: quickItems,
    diverseWebSites: [
      { title: 'Best Laptops Blog', url: 'https://exampleblog.com/laptops', snippet: 'Blog', displayUrl: 'exampleblog.com', source: 'blog' },
      { title: 'Amazon Laptops Store', url: 'https://www.amazon.com/b?node=laptops', snippet: 'Store', displayUrl: 'amazon.com', source: 'amazon.com' }
    ],
    referenceResults: [
      { title: 'Criticism of Amazon — Wikipedia', url: 'https://en.wikipedia.org/wiki/Criticism_of_Amazon', snippet: 'Wiki', displayUrl: 'en.wikipedia.org', source: 'Wikipedia' }
    ],
    maxTotal: 10,
    maxReference: 0
  });
  assert.ok(ranked.length >= 2);
  assert.ok(ranked[0].url.includes('amazon.com'));
  assert.equal(ranked.some((r) => r.url.includes('Criticism_of_Amazon')), false);
});

test('isJinaBotStubContent rejects Amazon captcha/continue-shopping stubs and keeps real content', () => {
  const amazonStub = `Title: Amazon.in\n\nURL Source: https://www.amazon.in/\n\nMarkdown Content:\nClick the button below to continue shopping\n\nContinue shopping\n\n[Conditions of Use & Sale](https://www.amazon.in/gp/help/customer/display.html?nodeId=1)\n[Privacy Notice](https://www.amazon.in/gp/help/customer/display.html?nodeId=2)`;
  assert.equal(
    isJinaBotStubContent(amazonStub, [
      { label: 'Conditions of Use & Sale', url: 'https://www.amazon.in/gp/help/customer/display.html?nodeId=1' },
      { label: 'Privacy Notice', url: 'https://www.amazon.in/gp/help/customer/display.html?nodeId=2' }
    ]),
    true
  );

  const realArticle = `Title: BBC Home - Breaking News\n\nMarkdown Content:\n${'Top world stories and live journalism coverage from BBC News desks around the globe. '.repeat(12)}\n[World](https://www.bbc.com/news/world) [Sport](https://www.bbc.com/sport) [Business](https://www.bbc.com/business)`;
  assert.equal(
    isJinaBotStubContent(realArticle, [
      { label: 'World', url: 'https://www.bbc.com/news/world' },
      { label: 'Sport', url: 'https://www.bbc.com/sport' },
      { label: 'Business', url: 'https://www.bbc.com/business' }
    ]),
    false
  );
});

import { INDIAN_MUSIC_CATALOG } from './musicLibrary.ts';
import {
  buildBlendedMusicCatalog,
  buildHdCallAudioConstraints,
  matchesMusicSearchQuery,
  normalizeMusicSearchQuery,
  optimizeOpusCallSdp,
  parseBase64DataUri,
  normalizeRecordedVideoMime
} from './socialLogic.ts';

test('INDIAN_MUSIC_CATALOG contains 8700+ verified playable songs with 2000+ Phonk & Aura Farming, Hollywood, Bollywood, and Tollywood/South tracks', () => {
  assert.ok(INDIAN_MUSIC_CATALOG.length >= 8700, `Expected >= 8700 songs, got ${INDIAN_MUSIC_CATALOG.length}`);

  const ids = new Set(INDIAN_MUSIC_CATALOG.map((t) => t.id));
  assert.equal(ids.size, INDIAN_MUSIC_CATALOG.length, 'Song IDs must be unique');

  const phonkAuraCount = INDIAN_MUSIC_CATALOG.filter((t) => t.genre === 'phonk').length;
  const hollywoodCount = INDIAN_MUSIC_CATALOG.filter((t) => t.genre === 'hollywood' || t.genre === 'english').length;
  const bollywoodCount = INDIAN_MUSIC_CATALOG.filter((t) => t.genre === 'bollywood').length;
  const southCount = INDIAN_MUSIC_CATALOG.filter((t) => t.genre === 'south').length;
  assert.ok(phonkAuraCount >= 2000, `Expected >= 2000 Phonk & Aura Farming songs, got ${phonkAuraCount}`);
  assert.ok(hollywoodCount >= 1300, `Expected >= 1300 Hollywood/English songs, got ${hollywoodCount}`);
  assert.ok(bollywoodCount >= 1500, `Expected >= 1500 Bollywood songs, got ${bollywoodCount}`);
  assert.ok(southCount >= 700, `Expected >= 700 Tollywood/South songs, got ${southCount}`);

  // Phonk & Aura Farming tracks must also appear inside the top 50 default All Songs list
  const top50Phonk = INDIAN_MUSIC_CATALOG.slice(0, 50).filter((t) => t.genre === 'phonk').length;
  assert.ok(top50Phonk >= 10, `Expected >= 10 Phonk & Aura songs in top 50, got ${top50Phonk}`);

  // Phonetic & Hinglish spelling normalization ("fonk" -> "phonk")
  assert.equal(normalizeMusicSearchQuery('fonk'), 'phonk');
  assert.equal(normalizeMusicSearchQuery('brazilian fonk'), 'brazilian phonk');
  assert.equal(matchesMusicSearchQuery({ title: 'CHIHIRO (PHONK)', artist: 'DRIFTMANE', genre: 'phonk' }, 'fonk'), true);
  assert.equal(matchesMusicSearchQuery({ title: 'Metamorphosis', artist: 'INTERWORLD', genre: 'phonk' }, 'aura farming'), true);

  const blended = buildBlendedMusicCatalog(['b1', 'b2', 'b3', 'b4'], ['p1', 'p2', 'p3'], 2);
  assert.equal(blended.length, 7);
  assert.ok(blended.slice(0, 4).includes('p1'));

  assert.equal(detectMusicGenre('Electronic', 'Metamorphosis', 'INTERWORLD'), 'phonk');
  assert.equal(detectMusicGenre('Phonk', 'Aura Farming Edit', 'Kordhell'), 'phonk');
  assert.equal(matchesArtistFilter({ title: 'Sahara', artist: 'Hensonn', genre: 'phonk' }, 'Aura Farming'), true);
  assert.equal(detectMusicGenre('English', 'Blinding Lights', 'The Weeknd'), 'hollywood');
  assert.equal(detectMusicGenre('Hindi', 'Kesariya', 'Arijit Singh'), 'bollywood');
  assert.equal(detectMusicGenre('Telugu', 'Oo Antava', 'Devi Sri Prasad'), 'south');
  assert.equal(decodeHtmlEntities('Amazon.in&nbsp;Online Shopping'), 'Amazon.in Online Shopping');
});

test('parseBase64DataUri and normalizeRecordedVideoMime handle codec parameter lists without comma truncation', () => {
  const sampleWebmUri = 'data:video/webm;codecs=vp8,opus;base64,GkXfowEAAAAAAA';
  const parsed = parseBase64DataUri(sampleWebmUri);
  assert.deepEqual(parsed, {
    mimeType: 'video/webm',
    base64Data: 'GkXfowEAAAAAAA'
  });

  const parsedPhoto = parseBase64DataUri('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  assert.deepEqual(parsedPhoto, {
    mimeType: 'image/jpeg',
    base64Data: '/9j/4AAQSkZJRg=='
  });

  assert.equal(parseBase64DataUri('blob:http://localhost:3000/123'), null);
  assert.equal(normalizeRecordedVideoMime('video/webm;codecs=vp8,opus'), 'video/webm');
  assert.equal(normalizeRecordedVideoMime('video/mp4;codecs=avc1.42E01E,mp4a.40.2'), 'video/mp4');
  assert.equal(normalizeRecordedVideoMime('video/quicktime'), 'video/quicktime');
});

test('buildHdCallAudioConstraints and optimizeOpusCallSdp configure crystal-clear 48kHz voice audio with FEC and no DTX clipping', () => {
  const constraints = buildHdCallAudioConstraints(true);
  assert.equal(constraints.echoCancellation, true);
  assert.equal(constraints.noiseSuppression, true);
  assert.equal(constraints.autoGainControl, true);
  assert.deepEqual(constraints.sampleRate, { ideal: 48000 });
  assert.deepEqual(constraints.channelCount, { ideal: 1 });

  const sampleSdp = [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111 0',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=0',
  ].join('\r\n');
  const tuned = optimizeOpusCallSdp(sampleSdp);
  assert.match(tuned, /a=fmtp:111 /);
  assert.match(tuned, /useinbandfec=1/);
  assert.match(tuned, /usedtx=0/);
  assert.match(tuned, /maxaveragebitrate=64000/);

  const sdpNoFmtp = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=rtpmap:111 opus/48000/2'].join('\r\n');
  const tunedInserted = optimizeOpusCallSdp(sdpNoFmtp);
  assert.match(tunedInserted, /a=fmtp:111 .*useinbandfec=1.*usedtx=0/);
});

test('isIitdhEmail, canEmailCreateAccount, and identifyEmailCandidate enforce @iitdh.ac.in or admin-approved emails for signup', () => {
  assert.equal(isIitdhEmail('220010001@iitdh.ac.in'), true);
  assert.equal(isIitdhEmail('USER@IITDH.AC.IN'), true);
  assert.equal(isIitdhEmail('someone@gmail.com'), false);
  assert.equal(isIitdhEmail('fake@iitdh.ac.in.evil.com'), false);

  const direct = canEmailCreateAccount('student@iitdh.ac.in', []);
  assert.equal(direct.allowed, true);
  assert.equal(direct.isIitdh, true);

  const blockedGmail = canEmailCreateAccount('outside@gmail.com', []);
  assert.equal(blockedGmail.allowed, false);
  assert.equal(blockedGmail.reason, 'approval_required');

  const approvedGmail = canEmailCreateAccount('outside@gmail.com', ['OUTSIDE@gmail.com']);
  assert.equal(approvedGmail.allowed, true);
  assert.equal(approvedGmail.isApproved, true);

  // identifyEmailCandidate with enforceIitdhOrApproved: true
  const identifyBlocked = identifyEmailCandidate('outside@gmail.com', [], [], 'signup', {
    enforceIitdhOrApproved: true,
    approvedSignupEmails: []
  });
  assert.equal(identifyBlocked.ok, false);
  assert.equal(identifyBlocked.reason, 'approval_required');

  const identifyIitdh = identifyEmailCandidate('student@iitdh.ac.in', [], [], 'signup', {
    enforceIitdhOrApproved: true,
    approvedSignupEmails: []
  });
  assert.equal(identifyIitdh.ok, true);
  assert.equal(identifyIitdh.provider, 'IIT Dharwad (@iitdh.ac.in)');

  const identifyResetGmail = identifyEmailCandidate('outside@gmail.com', ['outside@gmail.com'], [], 'reset', {
    enforceIitdhOrApproved: true,
    approvedSignupEmails: []
  });
  assert.equal(identifyResetGmail.ok, true);
});

test('upsertEmailApprovalRequest and decideEmailApprovalRequest handle pending -> rejected -> re-request -> approved lifecycle', () => {
  const first = upsertEmailApprovalRequest([], {
    email: 'GuestUser@Gmail.com',
    fullName: 'Guest User',
    reason: 'Alumni member',
    now: 1000
  });
  assert.equal(first.records.length, 1);
  assert.equal(first.record.email, 'guestuser@gmail.com');
  assert.equal(first.record.status, 'pending');
  assert.deepEqual(getApprovedEmailSet(first.records), []);

  // Admin declines first
  const declined = decideEmailApprovalRequest(first.records, first.record.id, 'rejected', {
    adminNote: 'Please clarify details',
    now: 2000
  });
  assert.equal(declined.updated?.status, 'rejected');
  assert.deepEqual(getApprovedEmailSet(declined.records), []);

  // User re-submits request after rejection -> moves back to pending
  const resubmitted = upsertEmailApprovalRequest(declined.records, {
    email: 'guestuser@gmail.com',
    fullName: 'Guest User Alumni 2023',
    reason: 'Verified alumni batch 2023',
    now: 3000
  });
  assert.equal(resubmitted.records.length, 1);
  assert.equal(resubmitted.record.status, 'pending');
  assert.equal(resubmitted.record.adminNote, undefined);

  // Admin approves ("OK")
  const approved = decideEmailApprovalRequest(resubmitted.records, resubmitted.record.id, 'approved', {
    now: 4000
  });
  assert.equal(approved.updated?.status, 'approved');
  assert.deepEqual(getApprovedEmailSet(approved.records), ['guestuser@gmail.com']);

  // Submitting again after approval keeps approved status
  const duplicateAfterApproval = upsertEmailApprovalRequest(approved.records, {
    email: 'guestuser@gmail.com',
    fullName: 'Guest User',
    now: 5000
  });
  assert.equal(duplicateAfterApproval.duplicateApproved, true);
  assert.equal(duplicateAfterApproval.record.status, 'approved');
});

test('multi-song timeline helpers clamp segments, compute seek offsets across transitions, and handle gaps', () => {
  const segments = normalizeSongTimelineSegmentsPayload(
    [
      {
        id: 'seg_b',
        videoStartSec: 20,
        videoEndSec: 45,
        song: {
          id: 'song_b',
          title: 'Kesariya',
          artist: 'Arijit Singh',
          url: 'https://example.com/kesariya.mp4',
          snippetStart: 30,
          snippetEnd: 60,
          duration: 30,
          totalDuration: 240
        }
      },
      {
        id: 'seg_a',
        videoStartSec: 0,
        videoEndSec: 20,
        song: {
          id: 'song_a',
          title: 'Apna Bana Le',
          artist: 'Arijit Singh',
          url: 'https://example.com/apna.mp4',
          snippetStart: 15,
          snippetEnd: 30,
          duration: 15,
          totalDuration: 220
        }
      },
      {
        id: 'seg_c',
        videoStartSec: 50,
        videoEndSec: 75,
        song: {
          id: 'song_c',
          title: 'Blinding Lights',
          artist: 'The Weeknd',
          url: 'https://example.com/blinding.mp4',
          snippetStart: 10,
          snippetEnd: 40,
          duration: 30,
          totalDuration: 200
        }
      }
    ],
    60
  );

  // Sorted by videoStartSec and clamped to maxTimelineSec (60s)
  assert.equal(segments.length, 3);
  assert.equal(segments[0].id, 'seg_a');
  assert.equal(segments[1].id, 'seg_b');
  assert.equal(segments[2].videoStartSec, 50);
  assert.equal(segments[2].videoEndSec, 60);
  assert.equal(getSongSegmentsMaxEndSec(segments), 60);

  // At t=5s -> Song A (baseStart=15 + 5 = 20s)
  const at5 = getActiveSongSegmentAtTime(segments, null, 5);
  assert.ok(at5);
  assert.equal(at5!.segmentId, 'seg_a');
  assert.equal(at5!.songSeekSec, 20);

  // At t=17s -> Song A loops 15s clip (17 % 15 = 2 -> 15 + 2 = 17s)
  const at17 = getActiveSongSegmentAtTime(segments, null, 17);
  assert.ok(at17);
  assert.equal(at17!.segmentId, 'seg_a');
  assert.equal(at17!.songSeekSec, 17);

  // At t=25s -> Song B (offset 5s -> baseStart=30 + 5 = 35s)
  const at25 = getActiveSongSegmentAtTime(segments, null, 25);
  assert.ok(at25);
  assert.equal(at25!.segmentId, 'seg_b');
  assert.equal(at25!.songSeekSec, 35);

  // At t=47s -> silent gap between 45s and 50s -> null
  assert.equal(getActiveSongSegmentAtTime(segments, null, 47), null);

  // At t=55s -> Song C (offset 5s -> baseStart=10 + 5 = 15s)
  const at55 = getActiveSongSegmentAtTime(segments, null, 55);
  assert.ok(at55);
  assert.equal(at55!.segmentId, 'seg_c');
  assert.equal(at55!.songSeekSec, 15);

  // Summary formatting & playback duration helper
  assert.match(formatMultiSongSummary(segments), /3 Songs/);
  assert.equal(
    computePlaybackDurationMs({ songSegmentsMaxEndSec: 60, isVideo: true, videoDurationSec: 60 }),
    60000
  );
});

test('computeUploadChunkRanges splits large multi-hundred-MB videos into sequential byte chunks', () => {
  const chunk5MB = 5 * 1024 * 1024;
  const total212MB = 212 * 1024 * 1024 + 12345;
  const ranges = computeUploadChunkRanges(total212MB, chunk5MB);
  assert.equal(ranges.length, 43);
  assert.deepEqual(ranges[0], { index: 0, start: 0, end: chunk5MB });
  assert.equal(ranges[ranges.length - 1].end, total212MB);
  assert.equal(computeUploadChunkRanges(0).length, 0);
});

import {
  computeWatchLandscapeLayout,
  maskEmailForSearchHint,
  matchUserSearchCandidate
} from './socialLogic.ts';

test('computeWatchLandscapeLayout rotates 90deg on portrait screens and swaps viewport dimensions cleanly', () => {
  const closed = computeWatchLandscapeLayout({
    isLandscapeOpen: false,
    viewportWidth: 390,
    viewportHeight: 844
  });
  assert.equal(closed.isOverlayActive, false);
  assert.equal(closed.rotateDeg, 0);

  const portraitAuto = computeWatchLandscapeLayout({
    isLandscapeOpen: true,
    viewportWidth: 390,
    viewportHeight: 844
  });
  assert.deepEqual(portraitAuto, {
    isOverlayActive: true,
    rotateDeg: 90,
    stageWidthPx: 844,
    stageHeightPx: 390
  });

  const desktopAuto = computeWatchLandscapeLayout({
    isLandscapeOpen: true,
    viewportWidth: 1440,
    viewportHeight: 900
  });
  assert.deepEqual(desktopAuto, {
    isOverlayActive: true,
    rotateDeg: 0,
    stageWidthPx: 1440,
    stageHeightPx: 900
  });

  const desktopManualFlip = computeWatchLandscapeLayout({
    isLandscapeOpen: true,
    viewportWidth: 1440,
    viewportHeight: 900,
    manualRotate90: true
  });
  assert.deepEqual(desktopManualFlip, {
    isOverlayActive: true,
    rotateDeg: 90,
    stageWidthPx: 900,
    stageHeightPx: 1440
  });
});

test('matchUserSearchCandidate and maskEmailForSearchHint match full/partial email, username, name, and phone', () => {
  const alice = {
    username: 'alice_dev',
    fullName: 'Alice Sharma',
    email: '220010099@iitdh.ac.in',
    phone: '+91 98765 43210'
  };

  assert.equal(maskEmailForSearchHint('220010099@iitdh.ac.in'), '220******@iitdh.ac.in');
  assert.equal(maskEmailForSearchHint('ab@gmail.com'), 'a*@gmail.com');

  const fullEmail = matchUserSearchCandidate(alice, '220010099@iitdh.ac.in', normalizePhoneDigits);
  assert.equal(fullEmail.matched, true);
  assert.equal(fullEmail.matchEmail, true);
  assert.equal(fullEmail.exactEmailMatch, true);

  const partialDomainEmail = matchUserSearchCandidate(alice, '@iitdh.ac.in', normalizePhoneDigits);
  assert.equal(partialDomainEmail.matched, true);
  assert.equal(partialDomainEmail.matchEmail, true);
  assert.equal(partialDomainEmail.exactEmailMatch, true);

  const localPartQuery = matchUserSearchCandidate(alice, '220010', normalizePhoneDigits);
  assert.equal(localPartQuery.matched, true);
  assert.equal(localPartQuery.matchEmail, true);
  assert.equal(localPartQuery.exactEmailMatch, false);

  const handleQuery = matchUserSearchCandidate(alice, '@alice_dev', normalizePhoneDigits);
  assert.equal(handleQuery.matched, true);
  assert.equal(handleQuery.matchUser, true);

  const missQuery = matchUserSearchCandidate(alice, 'nonexistent@gmail.com', normalizePhoneDigits);
  assert.equal(missQuery.matched, false);
});

test('isPhysicalPhoneLandscape and resolveWatchAutoLandscapeState auto-rotate video when phone rotates and ignore desktop monitors', () => {
  // Phone in portrait -> not landscape
  assert.equal(isPhysicalPhoneLandscape({ viewportWidth: 390, viewportHeight: 844, isTouchDevice: true }), false);
  // Phone physically rotated to landscape -> true
  assert.equal(isPhysicalPhoneLandscape({ viewportWidth: 844, viewportHeight: 390, isTouchDevice: true }), true);
  // Desktop monitor -> false (must not force fullscreen overlay)
  assert.equal(isPhysicalPhoneLandscape({ viewportWidth: 1440, viewportHeight: 900, isTouchDevice: false }), false);

  // Rotating phone from portrait to landscape while in Watch player auto-enters landscape
  const autoEnter = resolveWatchAutoLandscapeState({
    isPlayerView: true,
    autoRotateEnabled: true,
    isPhysicalLandscape: true,
    isCurrentlyLandscape: false,
    trigger: 'none',
    dismissedInCurrentLandscape: false
  });
  assert.deepEqual(autoEnter, {
    nextIsLandscape: true,
    nextTrigger: 'auto',
    nextDismissedInCurrentLandscape: false,
    resetManualRotate90: true
  });

  // Rotating phone back to portrait auto-exits when entered via auto-rotate
  const autoExit = resolveWatchAutoLandscapeState({
    isPlayerView: true,
    autoRotateEnabled: true,
    isPhysicalLandscape: false,
    isCurrentlyLandscape: true,
    trigger: 'auto',
    dismissedInCurrentLandscape: false
  });
  assert.deepEqual(autoExit, {
    nextIsLandscape: false,
    nextTrigger: 'none',
    nextDismissedInCurrentLandscape: false,
    resetManualRotate90: true
  });

  // Manual landscape in portrait stays active until user exits
  const manualStay = resolveWatchAutoLandscapeState({
    isPlayerView: true,
    autoRotateEnabled: true,
    isPhysicalLandscape: false,
    isCurrentlyLandscape: true,
    trigger: 'manual',
    dismissedInCurrentLandscape: false
  });
  assert.equal(manualStay.nextIsLandscape, true);
  assert.equal(manualStay.nextTrigger, 'manual');

  // If user tapped Exit while still holding phone sideways, do not fight user
  const stayDismissed = resolveWatchAutoLandscapeState({
    isPlayerView: true,
    autoRotateEnabled: true,
    isPhysicalLandscape: true,
    isCurrentlyLandscape: false,
    trigger: 'none',
    dismissedInCurrentLandscape: true
  });
  assert.equal(stayDismissed.nextIsLandscape, false);
  assert.equal(stayDismissed.nextDismissedInCurrentLandscape, true);
});

import {
  encodeProxyOriginToken,
  decodeProxyOriginToken,
  buildPathProxyUrl,
  rewriteCssForInAppProxy,
  filterBotFallbackLinks,
  buildYouTubeFastEmbedUrl,
  shouldAutoFallbackToNativeStream
} from './socialLogic.ts';

test('path-preserving proxy tokens round-trip origins, preserve asset hierarchy, and unwrap cleanly', () => {
  const token = encodeProxyOriginToken('https://github.githubassets.com');
  assert.equal(decodeProxyOriginToken(token), 'https://github.githubassets.com');
  assert.equal(decodeProxyOriginToken('invalid!token'), null);

  const built = buildPathProxyUrl('/assets/core-123.js?v=2', 'https://github.githubassets.com/assets/app.js', 'http://localhost:3000/api/px');
  assert.equal(built, `http://localhost:3000/api/px/${token}/assets/core-123.js?v=2`);
  assert.equal(unwrapProxiedExternalUrl(built), 'https://github.githubassets.com/assets/core-123.js?v=2');
});

test('rewriteCssForInAppProxy proxies root-relative/external font & image URLs while preserving relative paths', () => {
  const css = `
    @font-face { src: url('../font/roboto/Roboto.woff2'), url('/static/font/Material.woff2'); }
    .hero { background: url("https://cdn.example.com/img/bg.png"); }
    .icon { background: url(data:image/svg+xml;utf8,<svg></svg>); }
  `;
  const out = rewriteCssForInAppProxy(css, 'https://pythonprogramming.net/static/css/site.css', '/api/px');
  assert.ok(out.includes('/api/px/'));
  assert.ok(out.includes('static/font/Material.woff2'));
  assert.ok(out.includes('url(data:image/svg+xml'));
});

test('rewriteHtmlForInAppProxy routes stylesheets and module scripts via /api/px/ and prevents XHR withCredentials errors', () => {
  const html = `<html><head><link rel="stylesheet" href="/static/css/app.css"><script type="module" src="https://cdn.site.com/assets/main.js"></script><style>.a{background:url('/img/a.png')}</style></head><body>Hello</body></html>`;
  const out = rewriteHtmlForInAppProxy(html, 'https://example.com/', 'http://localhost:3000/api/web-proxy', 's1');
  assert.match(out, /href="http:\/\/localhost:3000\/api\/px\/[A-Za-z0-9_-]+\/static\/css\/app\.css"/);
  assert.match(out, /src="http:\/\/localhost:3000\/api\/px\/[A-Za-z0-9_-]+\/assets\/main\.js"/);
  assert.match(out, /http:\/\/localhost:3000\/api\/px\/[A-Za-z0-9_-]+\/img\/a\.png/);
  assert.match(out, /this\.__novaProxiedXhr/);
});

test('filterBotFallbackLinks strips navigation chrome noise and keeps real page links', () => {
  const filtered = filterBotFallbackLinks([
    { label: 'Skip to main content', url: 'https://stackoverflow.com/#content' },
    { label: 'Terms of Service', url: 'https://stackoverflow.com/legal/terms' },
    { label: 'Log in', url: 'https://stackoverflow.com/users/login' },
    { label: 'Python async await question', url: 'https://stackoverflow.com/questions/12345' }
  ]);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].label, 'Python async await question');
});

test('buildYouTubeFastEmbedUrl sets low-overhead embed flags and shouldAutoFallbackToNativeStream handles bot-blocks and errors', () => {
  const url = buildYouTubeFastEmbedUrl('Tn6-PIqc4UM', 'http://localhost:3000');
  assert.ok(url.includes('iv_load_policy=3'));
  assert.ok(url.includes('playsinline=1'));
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: true,
      playerState: -1,
      elapsedMs: 100,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false
    }),
    true
  );
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: false,
      playerState: -1,
      elapsedMs: 4200,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false
    }),
    true
  );
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: false,
      playerState: 1,
      elapsedMs: 4500,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false
    }),
    false
  );
});

import {
  isAdOrTrackerSearchUrl,
  parseBingRssSearchResults,
  shouldShowWatchEndScreenHideControl,
  resolveNovaSearchIdentityMode
} from './socialLogic.ts';

test('isAdOrTrackerSearchUrl filters DuckDuckGo y.js ads, Bing aclick, and DoubleClick trackers cleanly', () => {
  assert.equal(isAdOrTrackerSearchUrl('https://duckduckgo.com/y.js?ad_domain=amazon.com&ad_provider=bing'), true);
  assert.equal(isAdOrTrackerSearchUrl('https://www.bing.com/aclick?ld=xyz'), true);
  assert.equal(isAdOrTrackerSearchUrl('https://googleads.g.doubleclick.net/aclk?sa=L'), true);
  assert.equal(isAdOrTrackerSearchUrl('https://www.amazon.in/s?k=laptop'), false);
  assert.equal(isAdOrTrackerSearchUrl('https://www.cricbuzz.com/live-cricket-scores'), false);

  const ranked = rankAndMergeWebResults({
    query: 'amazon laptop',
    diverseWebSites: [
      {
        title: 'Sponsored Ad',
        url: 'https://duckduckgo.com/y.js?ad_domain=amazon.com',
        snippet: 'Ad link',
        displayUrl: 'duckduckgo.com',
        source: 'duckduckgo.com'
      },
      {
        title: 'Amazon India Laptops',
        url: 'https://www.amazon.in/s?k=laptop',
        snippet: 'Shop laptops online',
        displayUrl: 'amazon.in',
        source: 'amazon.in'
      }
    ]
  });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].url, 'https://www.amazon.in/s?k=laptop');
});

test('parseBingRssSearchResults extracts clean ad-free entries and unwraps Bing redirect links', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
  <rss version="2.0"><channel>
    <item>
      <title><![CDATA[Cricbuzz Live Scores]]></title>
      <link>https://www.cricbuzz.com/cricket-match/live-scores</link>
      <description><![CDATA[Live cricket scorecards and commentary.]]></description>
    </item>
    <item>
      <title>Sponsored Tracker</title>
      <link>https://www.bing.com/aclick?ld=123</link>
      <description>Ad</description>
    </item>
  </channel></rss>`;
  const items = parseBingRssSearchResults(xml, 10);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Cricbuzz Live Scores');
  assert.equal(items[0].url, 'https://www.cricbuzz.com/cricket-match/live-scores');
  assert.equal(items[0].displayUrl, 'cricbuzz.com');
});

test('detectUpstreamBotChallenge catches Google JS redirect stubs, empty SPA shells, and anti-frame social login walls', () => {
  const googleStub = detectUpstreamBotChallenge({
    status: 200,
    hostname: 'www.google.com',
    html: '<html><head><title>Google Search</title></head><body><script src="/httpservice/retry/enablejs"></script>Please click <a href="/search">here</a> if you are not redirected.</body></html>'
  });
  assert.equal(googleStub.blocked, true);

  const instaEmptySpa = detectUpstreamBotChallenge({
    status: 200,
    hostname: 'www.instagram.com',
    html: `<html><head><title>Instagram</title></head><body><div id="mount_0_0"></div><script>${'var x=1;'.repeat(2000)}</script></body></html>`
  });
  assert.equal(instaEmptySpa.blocked, true);
  assert.equal(instaEmptySpa.reason, 'spa-empty-shell');

  const xLoginWall = detectUpstreamBotChallenge({
    status: 200,
    hostname: 'x.com',
    html: '<html><head><title>X</title></head><body><div>Happening now. Join today. Continue with Google. Sign in to X.</div></body></html>'
  });
  assert.equal(xLoginWall.blocked, true);
  assert.equal(xLoginWall.reason, 'social-login-wall');

  const realArticle = detectUpstreamBotChallenge({
    status: 200,
    hostname: 'www.bbc.com',
    html: `<html><head><title>BBC News</title></head><body><main><article><h1>Breaking Tech News</h1><p>${'Real journalism content '.repeat(30)}</p></article></main></body></html>`
  });
  assert.equal(realArticle.blocked, false);
});

test('shouldShowWatchEndScreenHideControl toggles YouTube Hide pill, Native Up Next popup, and Show restore chip accurately', () => {
  const mid = shouldShowWatchEndScreenHideControl({
    currentTimeSec: 45,
    durationSec: 210,
    ended: false,
    hideEndCards: false,
    useNativeStream: false,
    useOfflinePlayback: false
  });
  assert.equal(mid.isNearEnd, false);
  assert.equal(mid.showYouTubeHidePill, false);
  assert.equal(mid.showNativeEndPopup, false);

  const ytEnd = shouldShowWatchEndScreenHideControl({
    currentTimeSec: 192,
    durationSec: 210,
    ended: false,
    hideEndCards: false,
    useNativeStream: false,
    useOfflinePlayback: false
  });
  assert.equal(ytEnd.isNearEnd, true);
  assert.equal(ytEnd.showYouTubeHidePill, true);
  assert.equal(ytEnd.showRestoreChip, false);

  const nativeEnd = shouldShowWatchEndScreenHideControl({
    currentTimeSec: 200,
    durationSec: 210,
    ended: false,
    hideEndCards: false,
    useNativeStream: true,
    useOfflinePlayback: false
  });
  assert.equal(nativeEnd.showNativeEndPopup, true);

  const nativeHidden = shouldShowWatchEndScreenHideControl({
    currentTimeSec: 200,
    durationSec: 210,
    ended: false,
    hideEndCards: true,
    useNativeStream: true,
    useOfflinePlayback: false
  });
  assert.equal(nativeHidden.showNativeEndPopup, false);
  assert.equal(nativeHidden.showYouTubeHidePill, false);
  assert.equal(nativeHidden.showRestoreChip, true);
});

test('resolveNovaSearchIdentityMode cleanly switches between With-Email and Without-Email Guest modes', () => {
  const withEmail = resolveNovaSearchIdentityMode({
    currentUser: { uid: 'u_123', email: 'student@iitdh.ac.in', fullName: 'Student Name', username: 'student' },
    useWithoutEmail: false
  });
  assert.equal(withEmail.mode, 'email');
  assert.equal(withEmail.effectiveUid, 'u_123');
  assert.equal(withEmail.displayEmail, 'student@iitdh.ac.in');
  assert.equal(withEmail.syncToAccount, true);
  assert.equal(withEmail.recentStorageKey, 'nova_recent_web_u_123');

  const signedInButWithoutEmail = resolveNovaSearchIdentityMode({
    currentUser: { uid: 'u_123', email: 'student@iitdh.ac.in', fullName: 'Student Name', username: 'student' },
    useWithoutEmail: true
  });
  assert.equal(signedInButWithoutEmail.mode, 'guest');
  assert.equal(signedInButWithoutEmail.effectiveUid, undefined);
  assert.equal(signedInButWithoutEmail.syncToAccount, false);
  assert.equal(signedInButWithoutEmail.recentStorageKey, 'nova_recent_web_guest');

  const unauthenticatedGuest = resolveNovaSearchIdentityMode({
    currentUser: null,
    useWithoutEmail: false
  });
  assert.equal(unauthenticatedGuest.mode, 'guest');
  assert.equal(unauthenticatedGuest.effectiveUid, undefined);
  assert.equal(unauthenticatedGuest.label, 'Without Email');
});

import {
  getWatchPipPresetWidth,
  computeNextWatchPipSizePreset,
  clampWatchPipRect,
  detectImageBufferExtension
} from './socialLogic.ts';

test('Watch PiP size presets and stepping support small, medium, and large cleanly across mobile and desktop', () => {
  const mSmall = getWatchPipPresetWidth('small', 390);
  const mMed = getWatchPipPresetWidth('medium', 390);
  const mLarge = getWatchPipPresetWidth('large', 390);
  assert.ok(mSmall < mMed && mMed < mLarge);
  assert.ok(mLarge <= 370);

  const dSmall = getWatchPipPresetWidth('small', 1440);
  const dMed = getWatchPipPresetWidth('medium', 1440);
  const dLarge = getWatchPipPresetWidth('large', 1440);
  assert.ok(dSmall < dMed && dMed < dLarge);
  assert.ok(dLarge >= 500);

  assert.equal(computeNextWatchPipSizePreset('small', 'bigger'), 'medium');
  assert.equal(computeNextWatchPipSizePreset('medium', 'bigger'), 'large');
  assert.equal(computeNextWatchPipSizePreset('large', 'bigger'), 'large');
  assert.equal(computeNextWatchPipSizePreset('large', 'smaller'), 'medium');
  assert.equal(computeNextWatchPipSizePreset('small', 'smaller'), 'small');
  assert.equal(computeNextWatchPipSizePreset('large', 'cycle'), 'small');
});

test('clampWatchPipRect keeps dragged, resized, and minimized floating windows strictly inside the viewport', () => {
  const clampedOffscreen = clampWatchPipRect({
    x: 9999,
    y: -50,
    width: 360,
    viewportWidth: 1280,
    viewportHeight: 800,
    margin: 12
  });
  assert.equal(clampedOffscreen.x, 1280 - 360 - 12);
  assert.equal(clampedOffscreen.y, 12);

  const clampedMobileLarge = clampWatchPipRect({
    x: 500,
    y: 900,
    width: 600,
    viewportWidth: 390,
    viewportHeight: 844,
    margin: 12
  });
  assert.ok(clampedMobileLarge.width <= 390 - 24);
  assert.ok(clampedMobileLarge.x + clampedMobileLarge.width <= 390 - 12);
  assert.ok(clampedMobileLarge.y + clampedMobileLarge.height <= 844 - 12);

  const minimizedPill = clampWatchPipRect({
    x: -100,
    y: 1200,
    width: 240,
    height: 54,
    viewportWidth: 390,
    viewportHeight: 844,
    margin: 12,
    minimized: true
  });
  assert.equal(minimizedPill.x, 12);
  assert.equal(minimizedPill.y, 844 - 54 - 12);
});

test('detectImageBufferExtension validates JPEG, PNG, and WEBP magic bytes and rejects HTML/corrupt payloads', () => {
  assert.deepEqual(
    detectImageBufferExtension(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
    { valid: true, ext: 'jpg' }
  );
  assert.deepEqual(
    detectImageBufferExtension(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])),
    { valid: true, ext: 'png' }
  );
  assert.deepEqual(
    detectImageBufferExtension(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    { valid: true, ext: 'webp' }
  );
  assert.deepEqual(
    detectImageBufferExtension(new TextEncoder().encode('<!DOCTYPE html><html>404</html>')),
    { valid: false, ext: null }
  );
});
import {
  shouldPlayOutgoingRingtone,
  classifyMediaPermissionError,
  diagnoseCallMediaFailure
} from './socialLogic.ts';

test('shouldPlayOutgoingRingtone strictly blocks ringing once call is answered, incoming, or ended', () => {
  assert.equal(
    shouldPlayOutgoingRingtone({ isIncoming: false, isConnected: false, ended: false }),
    true
  );
  assert.equal(
    shouldPlayOutgoingRingtone({ isIncoming: false, isConnected: true, ended: false }),
    false
  );
  assert.equal(
    shouldPlayOutgoingRingtone({ isIncoming: false, isConnected: false, ended: false, ringtoneSuppressed: true }),
    false
  );
  assert.equal(
    shouldPlayOutgoingRingtone({ isIncoming: true, isConnected: false, ended: false }),
    false
  );
  assert.equal(
    shouldPlayOutgoingRingtone({ isIncoming: false, isConnected: false, ended: true }),
    false
  );
  assert.equal(
    shouldPlayOutgoingRingtone({ isIncoming: false, isConnected: false, ended: false, calleeAccepted: true }),
    false
  );
});

test('classifyMediaPermissionError surfaces actionable Allow button for denied, busy, overconstrained, missing media, and insecure contexts', () => {
  const denied = classifyMediaPermissionError({ name: 'NotAllowedError', message: 'Permission denied' });
  assert.equal(denied.state, 'denied');
  assert.equal(denied.shouldShowAllowAction, true);

  const busy = classifyMediaPermissionError({ name: 'NotReadableError', message: 'Device in use' });
  assert.equal(busy.state, 'unavailable');
  assert.equal(busy.shouldShowAllowAction, true);
  assert.match(busy.reason, /busy/i);

  const missing = classifyMediaPermissionError({ name: 'NotFoundError', message: 'Requested device not found' });
  assert.equal(missing.state, 'unavailable');
  assert.equal(missing.shouldShowAllowAction, true);

  const insecure = classifyMediaPermissionError(null, { isSecureContext: false });
  assert.equal(insecure.state, 'unavailable');
  assert.equal(insecure.shouldShowAllowAction, true);
  assert.match(insecure.reason, /HTTPS/i);
});

import {
  buildUploadDownloadUrl,
  shouldUseDirectServerDownload,
  selectWatchCacheFilesToPrune
} from './socialLogic.ts';

test('shouldAutoFallbackToNativeStream fails over when embed stalls in buffering/paused/cued without playing', () => {
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: false,
      playerState: 3, // BUFFERING
      elapsedMs: 3300,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false,
      hasReachedPlaying: false,
      stallTimeoutMs: 3200
    }),
    true
  );

  // If embed already played successfully before buffering, do not prematurely kill embed
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: false,
      playerState: 3,
      elapsedMs: 3300,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false,
      hasReachedPlaying: true,
      stallTimeoutMs: 3200
    }),
    false
  );

  // If paused/cued before ever playing and elapsed exceeds stallTimeoutMs -> fallback
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: false,
      playerState: 5,
      elapsedMs: 3400,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false,
      hasReachedPlaying: false
    }),
    true
  );

  // Immediate fail-over when embed is restricted
  assert.equal(
    shouldAutoFallbackToNativeStream({
      embedRestricted: true,
      playerState: -1,
      elapsedMs: 100,
      isOnline: true,
      useOfflinePlayback: false,
      alreadyNativeStream: false
    }),
    true
  );
});

test('buildUploadDownloadUrl and shouldUseDirectServerDownload generate safe direct server download links', () => {
  const url = buildUploadDownloadUrl('https://park.co.in/api/uploads/reel-123.mp4', 'nova reel @user!', true);
  assert.equal(url, 'https://park.co.in/api/uploads/reel-123.mp4?download=1&name=nova_reel_user.mp4');

  // Preserve data/blob URLs untouched
  assert.equal(buildUploadDownloadUrl('blob:https://park.co.in/abc', 'clip', true), 'blob:https://park.co.in/abc');
  assert.equal(buildUploadDownloadUrl(url, 'ignored', true), url);

  assert.equal(
    shouldUseDirectServerDownload({
      url: '/api/youtube/download/dQw4w9WgXcQ?title=Demo',
      userAgent: 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36',
      isVideo: true
    }),
    true
  );
  assert.equal(
    shouldUseDirectServerDownload({
      url: '/api/uploads/clip.mp4?download=1',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0',
      isVideo: true
    }),
    true
  );
  assert.equal(
    shouldUseDirectServerDownload({
      url: '/api/uploads/photo.jpg?download=1',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0',
      isVideo: false
    }),
    false
  );
});

test('selectWatchCacheFilesToPrune enforces byte and count limits using newest-first LRU order', () => {
  const toPrune = selectWatchCacheFilesToPrune(
    [
      { name: 'newest.mp4', sizeBytes: 15_000_000, mtimeMs: 5000 },
      { name: 'second.mp4', sizeBytes: 15_000_000, mtimeMs: 4000 },
      { name: 'third.mp4', sizeBytes: 10_000_000, mtimeMs: 3000 },
      { name: 'oldest.mp4', sizeBytes: 5_000_000, mtimeMs: 1000 }
    ],
    35_000_000,
    5
  );
  assert.deepEqual(toPrune, ['third.mp4', 'oldest.mp4']);
});

test('resolveAppLogoUrl returns v3 relative logo on file:// and absolute v3 logo on http/https', () => {
  assert.equal(resolveAppLogoUrl('https:'), '/nova-logo-v3.png');
  assert.equal(resolveAppLogoUrl('http:'), '/nova-logo-v3.png');
  assert.equal(resolveAppLogoUrl(''), '/nova-logo-v3.png');
  assert.equal(resolveAppLogoUrl('file:'), './nova-logo-v3.png');
});

test('detectPhoneLandscapeTilt detects left/right landscape tilts and upright portrait with hysteresis', () => {
  // Upright portrait (gravity along Y)
  assert.equal(detectPhoneLandscapeTilt({ accelX: 0.4, accelY: 9.7, accelZ: 0.2, prevLandscapeSide: null }), null);
  // Tilted left (left edge down)
  assert.equal(detectPhoneLandscapeTilt({ accelX: 8.6, accelY: 1.5, accelZ: 0.5, prevLandscapeSide: null }), 'left');
  // Tilted right (right edge down)
  assert.equal(detectPhoneLandscapeTilt({ accelX: -8.8, accelY: 1.2, accelZ: 0.3, prevLandscapeSide: null }), 'right');
  // Flat on table preserves previous state without jitter
  assert.equal(detectPhoneLandscapeTilt({ accelX: 0.5, accelY: 0.4, accelZ: 9.6, prevLandscapeSide: 'left' }), 'left');
  // Returning upright exits landscape
  assert.equal(detectPhoneLandscapeTilt({ accelX: 1.0, accelY: 9.4, accelZ: 0.5, prevLandscapeSide: 'left' }), null);
  // DeviceOrientation gamma/beta fallback when accelerometer absent
  assert.equal(detectPhoneLandscapeTilt({ gamma: -72, beta: 10, prevLandscapeSide: null }), 'left');
  assert.equal(detectPhoneLandscapeTilt({ gamma: 70, beta: 12, prevLandscapeSide: null }), 'right');
  assert.equal(detectPhoneLandscapeTilt({ gamma: 8, beta: 75, prevLandscapeSide: 'right' }), null);
});

test('computeWatchLandscapeLayout supports -90deg tilt rotation on portrait-locked screens and 0deg when viewport itself is landscape', () => {
  const rightTiltPortrait = computeWatchLandscapeLayout({
    isLandscapeOpen: true,
    viewportWidth: 390,
    viewportHeight: 844,
    preferredRotateDeg: -90
  });
  assert.equal(rightTiltPortrait.isOverlayActive, true);
  assert.equal(rightTiltPortrait.rotateDeg, -90);
  assert.equal(rightTiltPortrait.stageWidthPx, 844);
  assert.equal(rightTiltPortrait.stageHeightPx, 390);

  const osLandscape = computeWatchLandscapeLayout({
    isLandscapeOpen: true,
    viewportWidth: 844,
    viewportHeight: 390,
    preferredRotateDeg: -90
  });
  assert.equal(osLandscape.rotateDeg, 0);
  assert.equal(osLandscape.stageWidthPx, 844);
  assert.equal(osLandscape.stageHeightPx, 390);
});

test('detectCookieAuthRedirect catches Cloud Run __cookie_check HTML redirects without false positives on JSON API errors', () => {
  assert.equal(
    detectCookieAuthRedirect({
      responseUrl: 'https://ais-pre-example.run.app/__cookie_check.html?return_url=%2Fapi%2Fauth%2Flogin',
      isHtml: true,
      status: 200,
      bodySnippet: '<!doctype html><html><body>Redirecting...</body></html>'
    }),
    true
  );
  assert.equal(
    detectCookieAuthRedirect({
      responseUrl: 'https://ais-pre-example.run.app/api/auth/login',
      isHtml: false,
      status: 401,
      bodySnippet: '{"error":"Incorrect password"}'
    }),
    false
  );
});

test('sanitizeHttpDispositionAsciiFilename transliterates diacritics and strips non-ASCII chars safely', () => {
  assert.equal(
    sanitizeHttpDispositionAsciiFilename('Kesariya - Brahmāstra | Ranbir Kapoor (4K)', 'nova_watch_BddP6PYo2gs'),
    'Kesariya_-_Brahmastra_Ranbir_Kapoor_4K'
  );
  assert.equal(
    sanitizeHttpDispositionAsciiFilename('हिंदी गाना 🎵', 'nova_watch_abc12345678'),
    'nova_watch_abc12345678'
  );
});

import {
  computeSmoothTurboCadence,
  isTurboSeekSettled,
  shouldEnforceHtml5PlaybackRate,
  shouldReapplyWatchNativeRate
} from './socialLogic.ts';

test('computeSmoothTurboCadence spaces >2x hops cleanly on keyframe boundaries so video stops lagging', () => {
  const cadence25 = computeSmoothTurboCadence(2.5);
  assert.ok(cadence25.minIntervalMs >= 2200);
  assert.ok(cadence25.minDriftSec >= 1.0);

  const cadence40 = computeSmoothTurboCadence(4.0);
  assert.ok(cadence40.minIntervalMs >= 1800);
  assert.ok(cadence40.maxSingleHopSec >= 3.5);
  assert.ok(cadence40.seekGuardMs >= 850);
});

test('isTurboSeekSettled waits until the player reaches the previous seek target before jumping again', () => {
  assert.equal(
    isTurboSeekSettled({
      nowMs: 2500,
      lastSeekAtMs: 1000,
      lastSeekTargetSec: 25.0,
      currentVideoTimeSec: 22.0,
      settleTimeoutMs: 4200
    }),
    false
  );
  assert.equal(
    isTurboSeekSettled({
      nowMs: 2500,
      lastSeekAtMs: 1000,
      lastSeekTargetSec: 25.0,
      currentVideoTimeSec: 24.8,
      settleTimeoutMs: 4200
    }),
    true
  );
  assert.equal(
    isTurboSeekSettled({
      nowMs: 6000,
      lastSeekAtMs: 1000,
      lastSeekTargetSec: 25.0,
      currentVideoTimeSec: 22.0,
      settleTimeoutMs: 4200
    }),
    true
  );
});

test('shouldReapplyWatchNativeRate and shouldEnforceHtml5PlaybackRate catch silent 1x background resets', () => {
  // User left at 2x, YouTube resumed and reported playbackRate: 1 -> must force 2x!
  assert.deepEqual(
    shouldReapplyWatchNativeRate({ desiredSpeed: 2.0, reportedNativeRate: 1.0, isPlaying: true }),
    { shouldApply: true, targetNativeRate: 2.0 }
  );
  // User left at 3x (native 2x), YouTube reported playbackRate: 1 -> must force 2x!
  assert.deepEqual(
    shouldReapplyWatchNativeRate({ desiredSpeed: 3.0, reportedNativeRate: 1.0, isPlaying: true }),
    { shouldApply: true, targetNativeRate: 2.0 }
  );
  // Rate already matches -> no redundant command needed
  assert.deepEqual(
    shouldReapplyWatchNativeRate({ desiredSpeed: 2.0, reportedNativeRate: 2.0, isPlaying: true }),
    { shouldApply: false, targetNativeRate: 2.0 }
  );
  // HTML5 <video> dropped from 2.5x back to 1.0x after returning to app
  assert.deepEqual(
    shouldEnforceHtml5PlaybackRate({ desiredSpeed: 2.5, currentElementRate: 1.0 }),
    { shouldApply: true, targetRate: 2.5 }
  );
  assert.deepEqual(
    shouldEnforceHtml5PlaybackRate({ desiredSpeed: 2.5, currentElementRate: 2.5 }),
    { shouldApply: false, targetRate: 2.5 }
  );
});

import {
  WATCH_DOWNLOAD_QUALITY_OPTIONS,
  normalizeWatchDownloadQuality,
  getWatchQualityOrder,
  parseWatchLengthToSeconds,
  estimateWatchDownloadSizeLabel,
  selectYouTubeVideoFormatForQuality,
  detectWatchActualQualityLabel
} from './socialLogic.ts';

test('Watch download quality helpers normalize quality inputs, order fallbacks safely, and estimate file sizes', () => {
  assert.equal(WATCH_DOWNLOAD_QUALITY_OPTIONS.length, 4);
  assert.equal(normalizeWatchDownloadQuality('1080p'), '1080p');
  assert.equal(normalizeWatchDownloadQuality('360'), '360p');
  assert.equal(normalizeWatchDownloadQuality('480P'), '480p');
  assert.equal(normalizeWatchDownloadQuality('unknown', '720p'), '720p');

  assert.deepEqual(getWatchQualityOrder('1080p'), ['1080p', '720p', '480p', '360p']);
  assert.deepEqual(getWatchQualityOrder('720p'), ['720p', '480p', '360p']);
  assert.deepEqual(getWatchQualityOrder('480p'), ['480p', '360p']);
  assert.deepEqual(getWatchQualityOrder('360p'), ['360p', '480p']);

  assert.equal(parseWatchLengthToSeconds('4:00'), 240);
  assert.equal(parseWatchLengthToSeconds('1:02:10'), 3730);
  assert.equal(parseWatchLengthToSeconds('Shorts'), 0);

  const label1080 = estimateWatchDownloadSizeLabel('4:00', '1080p');
  const label360 = estimateWatchDownloadSizeLabel('4:00', '360p');
  assert.ok(label1080 && label1080.includes('MB'));
  assert.ok(label360 && label360.includes('MB'));
  assert.equal(estimateWatchDownloadSizeLabel('Shorts', '720p'), null);
});

test('selectYouTubeVideoFormatForQuality selects progressive or adaptive MP4 matching requested resolution', () => {
  const sampleFormats = [
    { itag: 18, url: 'https://cdn/prog-360.mp4', mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', height: 360 }
  ];
  const sampleAdaptive = [
    { itag: 137, url: 'https://cdn/adap-1080.mp4', mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080 },
    { itag: 136, url: 'https://cdn/adap-720.mp4', mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 720 },
    { itag: 135, url: 'https://cdn/adap-480.mp4', mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 480 },
    { itag: 140, url: 'https://cdn/audio.m4a', mimeType: 'audio/mp4; codecs="mp4a.40.2"' }
  ];

  const pick360 = selectYouTubeVideoFormatForQuality({ formats: sampleFormats, adaptiveFormats: sampleAdaptive, quality: '360p' });
  assert.equal(pick360?.url, 'https://cdn/prog-360.mp4');
  assert.equal(pick360?.audioUrl, undefined);
  assert.equal(pick360?.actualHeight, 360);

  const pick480 = selectYouTubeVideoFormatForQuality({ formats: sampleFormats, adaptiveFormats: sampleAdaptive, quality: '480p' });
  assert.equal(pick480?.url, 'https://cdn/adap-480.mp4');
  assert.equal(pick480?.audioUrl, 'https://cdn/audio.m4a');
  assert.equal(pick480?.actualHeight, 480);

  const pick720 = selectYouTubeVideoFormatForQuality({ formats: sampleFormats, adaptiveFormats: sampleAdaptive, quality: '720p' });
  assert.equal(pick720?.url, 'https://cdn/adap-720.mp4');
  assert.equal(pick720?.audioUrl, 'https://cdn/audio.m4a');
  assert.equal(pick720?.actualHeight, 720);

  const pick1080 = selectYouTubeVideoFormatForQuality({ formats: sampleFormats, adaptiveFormats: sampleAdaptive, quality: '1080p' });
  assert.equal(pick1080?.url, 'https://cdn/adap-1080.mp4');
  assert.equal(pick1080?.audioUrl, 'https://cdn/audio.m4a');
  assert.equal(pick1080?.actualHeight, 1080);
});

import {
  getWatchSpeedHudDisplay,
  shouldSyncYouTubeNativeRate
} from './socialLogic.ts';

test('shouldSyncYouTubeNativeRate enforces handshake and retries setPlaybackRate until YouTube confirms target speed', () => {
  // 1. Not connected yet -> must send handshake + setPlaybackRate(2)
  assert.deepEqual(
    shouldSyncYouTubeNativeRate({
      desiredSpeed: 2.0,
      ytConnected: false,
      confirmedYtRate: null,
      lastSentAtMs: 0,
      nowMs: 1000
    }),
    { shouldSendHandshake: true, shouldSendRate: true, targetRate: 2.0 }
  );

  // 2. Cooldown throttles rapid duplicate retries
  assert.deepEqual(
    shouldSyncYouTubeNativeRate({
      desiredSpeed: 2.0,
      ytConnected: false,
      confirmedYtRate: null,
      lastSentAtMs: 1000,
      nowMs: 1200
    }),
    { shouldSendHandshake: false, shouldSendRate: false, targetRate: 2.0 }
  );

  // 3. Connected, but YouTube reported 1.0 instead of 2.0 -> resend setPlaybackRate(2)
  assert.deepEqual(
    shouldSyncYouTubeNativeRate({
      desiredSpeed: 4.0,
      ytConnected: true,
      confirmedYtRate: 1.0,
      lastSentAtMs: 1000,
      nowMs: 1700
    }),
    { shouldSendHandshake: false, shouldSendRate: true, targetRate: 2.0 }
  );

  // 4. Connected and confirmed at 2.0 -> zero extra messages
  assert.deepEqual(
    shouldSyncYouTubeNativeRate({
      desiredSpeed: 4.0,
      ytConnected: true,
      confirmedYtRate: 2.0,
      lastSentAtMs: 1000,
      nowMs: 5000
    }),
    { shouldSendHandshake: false, shouldSendRate: false, targetRate: 2.0 }
  );
});

test('getWatchSpeedHudDisplay clarifies online YT 2x+Skip vs native offline 4x and sync state', () => {
  const online4x = getWatchSpeedHudDisplay({
    requestedSpeed: 4.0,
    useOfflinePlayback: false,
    isPlaying: true,
    confirmedYtRate: 2.0
  });
  assert.equal(online4x.pillLabel, '4x (YT 2x+Skip)');
  assert.equal(online4x.isHybridAbove2x, true);
  assert.equal(online4x.isRateSyncing, false);
  assert.ok(online4x.explanationText && online4x.explanationText.includes('2x'));

  const syncing2x = getWatchSpeedHudDisplay({
    requestedSpeed: 2.0,
    useOfflinePlayback: false,
    isPlaying: true,
    confirmedYtRate: 1.0
  });
  assert.equal(syncing2x.isRateSyncing, true);

  const offline4x = getWatchSpeedHudDisplay({
    requestedSpeed: 4.0,
    useOfflinePlayback: true,
    isPlaying: true,
    confirmedYtRate: null
  });
  assert.equal(offline4x.pillLabel, '4x · Native');
  assert.equal(offline4x.isHybridAbove2x, false);
  assert.equal(offline4x.isRateSyncing, false);
});

test('4x smooth DASH turbo cadence achieves true ~4x progress without tiny-drift reanchor deadlocks', () => {
  const cadence = computeSmoothTurboCadence(4.0);
  assert.ok(cadence.minIntervalMs >= 2000 && cadence.minIntervalMs <= 2600);
  assert.ok(cadence.maxSingleHopSec >= 5.0);
  assert.ok(cadence.maxDriftBeforeReanchorSec >= 18.0);

  // Simulate 2.4s of uninterrupted 2x playback (advanced 100s -> 104.8s)
  const step = computeDriftAnchoredTurboStep({
    playerState: 1,
    requestedRate: 4.0,
    nowMs: 3400,
    anchorWallMs: 1000,
    anchorVideoSec: 100,
    currentVideoTimeSec: 104.8,
    lastSeekAtMs: 1000,
    videoDurationSec: 3600,
    minIntervalMs: cadence.minIntervalMs,
    minDriftSec: cadence.minDriftSec,
    maxSingleHopSec: cadence.maxSingleHopSec,
    maxDriftBeforeReanchorSec: cadence.maxDriftBeforeReanchorSec
  });
  assert.equal(step.shouldReanchor, false);
  assert.equal(step.shouldSeek, true);
  assert.equal(step.targetSec, 109.6); // 100 + 2.4s * 4 = 109.6s (exact 4.0x!)

  // Keyframe snap 1.2s before target still counts as settled once progress passed origin + 0.8s
  assert.equal(
    isTurboSeekSettled({
      nowMs: 3950,
      lastSeekAtMs: 3400,
      lastSeekOriginSec: 104.8,
      lastSeekTargetSec: 109.6,
      currentVideoTimeSec: 108.4,
      settleTimeoutMs: cadence.settleTimeoutMs
    }),
    true
  );
});

import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import {
  computeBoundedByteRange,
  sanitizeVideoTrimRange,
  shouldNormalizeUploadedVideo
} from './socialLogic.ts';

test('detectMusicGenre classifies Haryanvi tracks accurately', () => {
  assert.equal(detectMusicGenre('Haryanvi', '2 Khatole', 'Masoom Sharma'), 'haryanvi');
  assert.equal(detectMusicGenre('Pop', 'Russian Bandana', 'Dhanda Nyoliwala'), 'haryanvi');
  assert.equal(detectMusicGenre('Pop', 'Teri Aakhya Ka Yo Kajal', 'Sapna Choudhary'), 'haryanvi');
  assert.equal(detectMusicGenre('Pop', '52 Gaj Ka Daman', 'Renuka Panwar'), 'haryanvi');
});

test('computeBoundedByteRange bounds open-ended Range requests and handles closed/suffix/416 cases', () => {
  const fileSize = 20 * 1024 * 1024; // 20 MiB
  const maxChunk = 3 * 1024 * 1024; // 3 MiB

  // Open-ended range: bytes=0- caps at maxOpenChunkBytes - 1
  assert.deepEqual(computeBoundedByteRange('bytes=0-', fileSize, maxChunk), {
    hasRange: true,
    unsatisfiable: false,
    start: 0,
    end: maxChunk - 1,
    chunkLength: maxChunk,
    totalSize: fileSize
  });

  // Closed small range respected exactly
  assert.deepEqual(computeBoundedByteRange('bytes=100-500', fileSize, maxChunk), {
    hasRange: true,
    unsatisfiable: false,
    start: 100,
    end: 500,
    chunkLength: 401,
    totalSize: fileSize
  });

  // Suffix range: bytes=-1024
  assert.deepEqual(computeBoundedByteRange('bytes=-1024', fileSize, maxChunk), {
    hasRange: true,
    unsatisfiable: false,
    start: fileSize - 1024,
    end: fileSize - 1,
    chunkLength: 1024,
    totalSize: fileSize
  });

  // Unsatisfiable range
  assert.deepEqual(computeBoundedByteRange(`bytes=${fileSize + 100}-`, fileSize, maxChunk), {
    hasRange: true,
    unsatisfiable: true,
    totalSize: fileSize
  });
});

test('sanitizeVideoTrimRange prevents premature ~2s freeze trims while preserving intentional user trims', () => {
  // Accidental 0..2s auto-trim on a 15s video must be ignored so full 15s plays!
  assert.equal(
    sanitizeVideoTrimRange({ startSec: 0, endSec: 2 }, 15),
    null
  );

  // Intentional explicit 0..2s trim is preserved when user explicitly confirmed it
  assert.deepEqual(
    sanitizeVideoTrimRange({ startSec: 0, endSec: 2, explicit: true }, 15),
    { startSec: 0, endSec: 2 }
  );

  // Genuine 2s trim on a 2.5s video (not prematurely truncated) is preserved
  assert.deepEqual(
    sanitizeVideoTrimRange({ startSec: 0, endSec: 2 }, 2.5),
    { startSec: 0, endSec: 2 }
  );

  // Valid 5..20s trim on a 45s video is preserved cleanly
  assert.deepEqual(
    sanitizeVideoTrimRange({ startSec: 5, endSec: 20 }, 45),
    { startSec: 5, endSec: 20 }
  );
});

test('shouldNormalizeUploadedVideo detects WebM, HEVC, 10-bit, high-fps, and compliant faststart MP4 correctly', () => {
  // In-app WebM recording -> must transcode to H.264 CFR 30fps MP4
  assert.deepEqual(
    shouldNormalizeUploadedVideo({
      codecName: 'vp8',
      pixFmt: 'yuv420p',
      width: 720,
      height: 1280,
      fps: 30,
      ext: '.webm'
    }),
    { mode: 'transcode_h264' }
  );

  // Gallery 10-bit HEVC 60fps MOV -> must transcode to 8-bit yuv420p H.264
  assert.deepEqual(
    shouldNormalizeUploadedVideo({
      codecName: 'hevc',
      pixFmt: 'yuv420p10le',
      width: 1080,
      height: 1920,
      fps: 60,
      ext: '.mov'
    }),
    { mode: 'transcode_h264' }
  );

  // Compliant H.264 8-bit 30fps 720x1280 MP4 under bitrate limit -> faststart remux only
  assert.deepEqual(
    shouldNormalizeUploadedVideo({
      codecName: 'h264',
      pixFmt: 'yuv420p',
      width: 720,
      height: 1280,
      fps: 30,
      bitrateBps: 1_800_000,
      ext: '.mp4'
    }),
    { mode: 'remux_faststart' }
  );
});

test('expanded original song catalog has >= 20,000 unique playable tracks across Haryanvi, Bollywood, Hollywood, Tollywood & Punjabi', () => {
  const gzPath = path.resolve(process.cwd(), 'data', 'songs_catalog.json.gz');
  assert.ok(fs.existsSync(gzPath), 'data/songs_catalog.json.gz must exist');

  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf-8')) as any[];
  assert.ok(Array.isArray(raw) && raw.length >= 20000, `Expected >= 20000 songs, got ${raw.length}`);

  const genreCounts: Record<string, number> = {};
  const seenIds = new Set<string>();
  for (const row of raw) {
    assert.ok(Array.isArray(row) && row.length >= 7);
    const [id, title, artist, genre, , url, duration] = row;
    assert.ok(typeof id === 'string' && id.length > 0);
    assert.ok(typeof title === 'string' && title.length > 0);
    assert.ok(typeof artist === 'string' && artist.length > 0);
    assert.ok(typeof url === 'string' && /^https?:\/\//i.test(url));
    assert.ok(typeof duration === 'number' && duration >= 15);
    assert.ok(!seenIds.has(id), `Duplicate track id: ${id}`);
    seenIds.add(id);
    genreCounts[genre] = (genreCounts[genre] || 0) + 1;
  }

  for (const g of ['haryanvi', 'bollywood', 'hollywood', 'south', 'punjabi', 'phonk']) {
    assert.ok((genreCounts[g] || 0) >= 1500, `Expected >= 1500 songs for ${g}, got ${genreCounts[g] || 0}`);
  }
});

import {
  getWatchDownloadSnapshot,
  isWatchDownloadActive,
  summarizeActiveWatchDownloads
} from './watchDownloadManager.ts';

test('selectYouTubeVideoFormatForQuality supports preferProgressive for fast native playback vs exact resolution download', () => {
  const formats = [
    { itag: 18, url: 'https://cdn/prog-360.mp4', mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', height: 360 }
  ];
  const adaptiveFormats = [
    { itag: 135, url: 'https://cdn/adap-480.mp4', mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 480 },
    { itag: 136, url: 'https://cdn/adap-720.mp4', mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 720 },
    { itag: 140, url: 'https://cdn/audio.m4a', mimeType: 'audio/mp4; codecs="mp4a.40.2"' }
  ];

  // Streaming mode prefers instant progressive combined MP4
  const streamPick = selectYouTubeVideoFormatForQuality({
    formats,
    adaptiveFormats,
    quality: '480p',
    preferProgressive: true
  });
  assert.equal(streamPick?.url, 'https://cdn/prog-360.mp4');
  assert.equal(streamPick?.actualHeight, 360);

  // Download mode preserves exact requested 480p / 720p quality with separate audio
  const downloadPick = selectYouTubeVideoFormatForQuality({
    formats,
    adaptiveFormats,
    quality: '480p',
    preferProgressive: false
  });
  assert.equal(downloadPick?.url, 'https://cdn/adap-480.mp4');
  assert.equal(downloadPick?.audioUrl, 'https://cdn/audio.m4a');
  assert.equal(downloadPick?.actualHeight, 480);
});

test('getWatchSpeedHudDisplay reports smooth native >2x speeds (2.25x, 2.5x, 4x) without YT skip fallback', () => {
  for (const spd of [2.25, 2.5, 3, 3.5, 4]) {
    const hud = getWatchSpeedHudDisplay({
      requestedSpeed: spd,
      useOfflinePlayback: false,
      useNativeStream: true,
      isPlaying: true,
      confirmedYtRate: spd
    });
    assert.equal(hud.isHybridAbove2x, false);
    assert.equal(hud.isRateSyncing, false);
    assert.equal(hud.explanationText, null);
    assert.ok(!hud.pillLabel.includes('Skip'));
    assert.ok(hud.detailBadge.includes('Native'));
  }
});

test('watchDownloadManager summarizes active downloads and stays decoupled from component lifecycle', () => {
  assert.deepEqual(summarizeActiveWatchDownloads([]), {
    count: 0,
    averageProgress: 0,
    primaryTitle: ''
  });

  const summary = summarizeActiveWatchDownloads([
    {
      videoId: 'vid1',
      title: 'First Video',
      channel: 'NOVA',
      mode: 'offline',
      quality: '720p',
      progress: 40,
      startedAt: 100
    },
    {
      videoId: 'vid2',
      title: 'Second Video',
      channel: 'NOVA',
      mode: 'export',
      quality: '1080p',
      progress: 80,
      startedAt: 200
    }
  ]);
  assert.deepEqual(summary, {
    count: 2,
    averageProgress: 60,
    primaryTitle: 'First Video'
  });

  const snap = getWatchDownloadSnapshot();
  assert.ok(Array.isArray(snap.jobs));
  assert.equal(isWatchDownloadActive('nonexistent-id'), false);
});

test('selectYouTubeVideoFormatForQuality picks true 480p/720p/1080p on vertical Shorts and detectWatchActualQualityLabel reads decoded dims', () => {
  const shortFormats = [
    { itag: 18, url: 'https://cdn/short-prog-360.mp4', mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', width: 360, height: 640 }
  ];
  const shortAdaptive = [
    { itag: 135, url: 'https://cdn/short-480.mp4', mimeType: 'video/mp4; codecs="avc1.4D401E"', width: 480, height: 854, qualityLabel: '480p' },
    { itag: 136, url: 'https://cdn/short-720.mp4', mimeType: 'video/mp4; codecs="avc1.4D401F"', width: 720, height: 1280, qualityLabel: '720p' },
    { itag: 137, url: 'https://cdn/short-1080.mp4', mimeType: 'video/mp4; codecs="avc1.640028"', width: 1080, height: 1920, qualityLabel: '1080p' },
    { itag: 140, url: 'https://cdn/short-audio.m4a', mimeType: 'audio/mp4; codecs="mp4a.40.2"' }
  ];

  const p480 = selectYouTubeVideoFormatForQuality({ formats: shortFormats, adaptiveFormats: shortAdaptive, quality: '480p' });
  const p720 = selectYouTubeVideoFormatForQuality({ formats: shortFormats, adaptiveFormats: shortAdaptive, quality: '720p' });
  const p1080 = selectYouTubeVideoFormatForQuality({ formats: shortFormats, adaptiveFormats: shortAdaptive, quality: '1080p' });
  assert.equal(p480?.actualHeight, 480);
  assert.equal(p480?.url, 'https://cdn/short-480.mp4');
  assert.equal(p720?.actualHeight, 720);
  assert.equal(p720?.url, 'https://cdn/short-720.mp4');
  assert.equal(p1080?.actualHeight, 1080);
  assert.equal(p1080?.url, 'https://cdn/short-1080.mp4');

  assert.equal(detectWatchActualQualityLabel(1920, 1080), '1080p');
  assert.equal(detectWatchActualQualityLabel(1280, 720), '720p');
  assert.equal(detectWatchActualQualityLabel(720, 1280), '720p');
  assert.equal(detectWatchActualQualityLabel(854, 480), '480p');
  assert.equal(detectWatchActualQualityLabel(640, 360), '360p');
});

import {
  computeWatchAudioGainConfig,
  computeWatchGestureLevel,
  mapWatchBrightnessPercentToVisualStyle,
  mapWatchSwipeDeltasToVisualAxes,
  resolveWatchSwipeGestureSide
} from './socialLogic.ts';

test('Watch swipe gestures resolve left=brightness and right=volume accurately in portrait and rotated landscape modes', () => {
  const portraitRect = { left: 0, top: 100, width: 400, height: 225 };
  assert.deepEqual(
    resolveWatchSwipeGestureSide({ clientX: 90, clientY: 200, rect: portraitRect, rotateDeg: 0 }),
    { side: 'brightness', visualHeightPx: 225 }
  );
  assert.deepEqual(
    resolveWatchSwipeGestureSide({ clientX: 310, clientY: 200, rect: portraitRect, rotateDeg: 0 }),
    { side: 'volume', visualHeightPx: 225 }
  );
  assert.deepEqual(
    mapWatchSwipeDeltasToVisualAxes({ dxScreen: 4, dyScreen: -80, rotateDeg: 0 }),
    { visualRightPx: 4, visualUpPx: 80 }
  );

  // Rotated +90deg landscape: top of screen = video's left half (brightness), rightward drag = swipe UP
  const rotRect = { left: 0, top: 0, width: 390, height: 844 };
  assert.deepEqual(
    resolveWatchSwipeGestureSide({ clientX: 200, clientY: 180, rect: rotRect, rotateDeg: 90 }),
    { side: 'brightness', visualHeightPx: 390 }
  );
  assert.deepEqual(
    resolveWatchSwipeGestureSide({ clientX: 200, clientY: 660, rect: rotRect, rotateDeg: 90 }),
    { side: 'volume', visualHeightPx: 390 }
  );
  assert.equal(
    mapWatchSwipeDeltasToVisualAxes({ dxScreen: 120, dyScreen: 5, rotateDeg: 90 }).visualUpPx,
    120
  );

  // Rotated -90deg landscape: bottom of screen = video's left half (brightness), leftward drag = swipe UP
  assert.deepEqual(
    resolveWatchSwipeGestureSide({ clientX: 200, clientY: 660, rect: rotRect, rotateDeg: -90 }),
    { side: 'brightness', visualHeightPx: 390 }
  );
  assert.equal(
    mapWatchSwipeDeltasToVisualAxes({ dxScreen: -110, dyScreen: 2, rotateDeg: -90 }).visualUpPx,
    110
  );

  // Level adjustment & brightness visual style clamping (and 200% volume max)
  assert.equal(computeWatchGestureLevel({ startPercent: 50, visualUpPx: 90, visualHeightPx: 250 }), 100);
  assert.equal(computeWatchGestureLevel({ startPercent: 100, visualUpPx: 180, visualHeightPx: 250, maxPercent: 200 }), 200);
  assert.equal(computeWatchGestureLevel({ startPercent: 50, visualUpPx: -120, visualHeightPx: 250 }), 0);

  const neutral = mapWatchBrightnessPercentToVisualStyle(80);
  assert.equal(neutral.cssBrightness, 1);
  assert.equal(neutral.dimOverlayOpacity, 0);

  const dimmed = mapWatchBrightnessPercentToVisualStyle(20);
  assert.ok(dimmed.cssBrightness < 0.6 && dimmed.dimOverlayOpacity > 0.4);

  const boosted = mapWatchBrightnessPercentToVisualStyle(100);
  assert.ok(boosted.cssBrightness > 1.3 && boosted.dimOverlayOpacity === 0);

  assert.deepEqual(computeWatchAudioGainConfig(65), {
    clampedPercent: 65,
    elementVolume: 0.65,
    webAudioGain: 1,
    needsWebAudioBoost: false,
    ytVolumePercent: 65,
    bassGainDb: 0,
    clarityGainDb: 0,
    limiterThresholdDb: -1.5
  });
  const boost200 = computeWatchAudioGainConfig(200);
  assert.equal(boost200.clampedPercent, 200);
  assert.equal(boost200.elementVolume, 1);
  assert.ok(boost200.webAudioGain >= 3.0);
  assert.equal(boost200.needsWebAudioBoost, true);
  assert.equal(boost200.ytVolumePercent, 100);
  assert.ok(boost200.clarityGainDb > 0 && boost200.bassGainDb > 0);
  assert.ok(boost200.limiterThresholdDb >= -2);
});

import {
  buildMusifyShuffleOrder,
  clampMusicSeekTime,
  computeMusicProgressPercent,
  computeNextMusifyTrackIndex,
  isSpamKaraokeArtist,
  rankMusifyTracksByArtists,
  resolveMusifyOnboardingCompleted,
  splitMusifyArtistsList,
  stepMusicSeekTime
} from './socialLogic.ts';

test('NOVA Musify splits collaborators, prioritizes favorite artists, and manages continuous flow queue', () => {
  assert.deepEqual(splitMusifyArtistsList('Arijit Singh, Pritam & Nikhita Gandhi'), [
    'Arijit Singh',
    'Pritam',
    'Nikhita Gandhi'
  ]);

  const tracks = [
    { id: 't1', title: 'Track 1', artist: 'Someone Else', genre: 'pop', url: '/1.mp4' },
    { id: 't2', title: 'Track 2', artist: 'Masoom Sharma, Manisha Sharma', genre: 'haryanvi', url: '/2.mp4' },
    { id: 't3', title: 'Track 3', artist: 'Pritam, Arijit Singh', genre: 'bollywood', url: '/3.mp4' },
    { id: 't4', title: 'Track 4', artist: 'Arijit Singh', genre: 'bollywood', url: '/4.mp4' }
  ];

  const ranked = rankMusifyTracksByArtists(tracks, ['Arijit Singh', 'Masoom Sharma'], ['t2']);
  assert.equal(ranked[0].id, 't2');
  assert.equal(ranked[1].id, 't4');
  assert.equal(ranked[2].id, 't3');
  assert.equal(ranked[3].id, 't1');

  const shuffled = buildMusifyShuffleOrder(tracks, 't3');
  assert.equal(shuffled[0].id, 't3');
  assert.equal(shuffled.length, 4);

  assert.equal(
    computeNextMusifyTrackIndex({ currentIndex: 1, queueLength: 4, repeatMode: 'off', direction: 'next' }),
    2
  );
  assert.equal(
    computeNextMusifyTrackIndex({ currentIndex: 3, queueLength: 4, repeatMode: 'off', direction: 'next' }),
    null
  );
  assert.equal(
    computeNextMusifyTrackIndex({ currentIndex: 3, queueLength: 4, repeatMode: 'all', direction: 'next' }),
    0
  );
  assert.equal(
    computeNextMusifyTrackIndex({ currentIndex: 2, queueLength: 4, repeatMode: 'one', direction: 'next', manual: false }),
    2
  );
  assert.equal(
    computeNextMusifyTrackIndex({ currentIndex: 2, queueLength: 4, repeatMode: 'one', direction: 'next', manual: true }),
    3
  );
});

test('NOVA Musify seek cursor clamping/stepping, one-time onboarding persistence, and artist spam filter work', () => {
  assert.equal(clampMusicSeekTime(-5, 240), 0);
  assert.equal(clampMusicSeekTime(123.456, 240), 123.46);
  assert.equal(clampMusicSeekTime(999, 240), 240);

  assert.equal(stepMusicSeekTime(4, -10, 240), 0);
  assert.equal(stepMusicSeekTime(50, 10, 240), 60);
  assert.equal(stepMusicSeekTime(235, 10, 240), 240);

  assert.equal(computeMusicProgressPercent(0, 0), 0);
  assert.equal(computeMusicProgressPercent(60, 240), 25);
  assert.equal(computeMusicProgressPercent(300, 240), 100);

  // Never re-prompt once local or server completed, or artists already picked
  assert.equal(
    resolveMusifyOnboardingCompleted({
      localCompleted: true,
      serverCompleted: false,
      localFavoriteArtists: [],
      serverFavoriteArtists: []
    }),
    true
  );
  assert.equal(
    resolveMusifyOnboardingCompleted({
      localCompleted: false,
      serverCompleted: false,
      localFavoriteArtists: [],
      serverFavoriteArtists: ['Taylor Swift']
    }),
    true
  );
  assert.equal(
    resolveMusifyOnboardingCompleted({
      localCompleted: false,
      serverCompleted: false,
      localFavoriteArtists: [],
      serverFavoriteArtists: []
    }),
    false
  );

  assert.equal(isSpamKaraokeArtist('ZZang KARAOKE'), true);
  assert.equal(isSpamKaraokeArtist('Covered Up'), true);
  assert.equal(isSpamKaraokeArtist('The Weeknd'), false);
  assert.equal(isSpamKaraokeArtist('Arijit Singh'), false);
});

test('diagnoseCallMediaFailure differentiates hardware missing, busy, iframe restriction, and insecure context', () => {
  const noCam = diagnoseCallMediaFailure({
    err: { name: 'NotFoundError', message: 'Requested device not found' },
    callType: 'video',
    isSecureContext: true,
    hasMicHardware: true,
    hasCamHardware: false
  });
  assert.equal(noCam.canTryVoiceOnly, true);
  assert.equal(noCam.shouldShowUnlockSteps, false);
  assert.match(noCam.headline, /Camera Not Found/i);

  const iframeBlocked = diagnoseCallMediaFailure({
    err: { name: 'NotAllowedError', message: 'Permission denied' },
    callType: 'video',
    isSecureContext: true,
    isInIframe: true
  });
  assert.equal(iframeBlocked.shouldShowOpenTab, true);
  assert.equal(iframeBlocked.shouldShowUnlockSteps, true);

  const busy = diagnoseCallMediaFailure({
    err: { name: 'NotReadableError', message: 'Could not start video source' },
    callType: 'video',
    isSecureContext: true
  });
  assert.match(busy.headline, /Busy/i);
  assert.equal(busy.canTryVoiceOnly, true);
});
