import {
  CreatorDashboardStats,
  Post,
  ProfileNote,
  Reel,
  Story,
  StoryHighlight,
  StorySticker,
  StoryStickerKind
} from '../types/index.ts';

const NOTE_STORAGE_KEY = 'nova_super_notes_v1';
const HIGHLIGHTS_STORAGE_KEY = 'nova_super_highlights_v1';
const SAVED_POSTS_KEY = 'nova_super_saved_posts_v1';
const SAVED_REELS_KEY = 'nova_super_saved_reels_v1';
const REPOSTS_KEY = 'nova_super_reposts_v1';
const STICKER_STATE_KEY = 'nova_super_story_stickers_v1';
const GIFT_COUNTS_KEY = 'nova_super_reel_gifts_v1';
const SUBSCRIBERS_KEY = 'nova_super_creator_subs_v1';
const CLOSE_FRIENDS_KEY = 'nova_super_close_friends_v1';
const STICKERS_BY_STORY_KEY = 'nova_super_story_attached_stickers_v1';

export const NOTE_TTL_MS = 24 * 60 * 60 * 1000;

export const HIGHLIGHT_PRESETS = [
  { id: 'aurora', emoji: '✨', gradient: 'from-rose-500 via-fuchsia-500 to-indigo-500' },
  { id: 'emerald', emoji: '🌿', gradient: 'from-emerald-500 via-teal-500 to-cyan-500' },
  { id: 'sunset', emoji: '🌅', gradient: 'from-amber-500 via-orange-500 to-rose-500' },
  { id: 'ocean', emoji: '🌊', gradient: 'from-sky-500 via-blue-500 to-indigo-600' },
  { id: 'studio', emoji: '🎧', gradient: 'from-zinc-700 via-zinc-900 to-emerald-700' },
  { id: 'love', emoji: '❤️', gradient: 'from-pink-500 via-rose-500 to-red-500' }
];

export const STICKER_DRAWER_ITEMS: Array<{
  kind: StoryStickerKind;
  title: string;
  defaultLabel: string;
  accent: string;
  badgeText: string;
}> = [
  { kind: 'poll', title: 'Poll', defaultLabel: 'Which vibe today?', accent: 'from-rose-500 to-orange-500', badgeText: 'POLL' },
  { kind: 'question', title: 'Questions', defaultLabel: 'Ask me anything!', accent: 'from-fuchsia-500 to-purple-600', badgeText: 'Q&A' },
  { kind: 'quiz', title: 'Quiz', defaultLabel: 'Quick challenge!', accent: 'from-emerald-500 to-teal-600', badgeText: 'QUIZ' },
  { kind: 'slider', title: 'Emoji Slider', defaultLabel: 'Rate this moment', accent: 'from-pink-500 to-rose-500', badgeText: 'RATE' },
  { kind: 'countdown', title: 'Countdown', defaultLabel: 'Big drop soon', accent: 'from-sky-500 to-indigo-600', badgeText: 'TIMER' },
  { kind: 'hashtag', title: 'Hashtag', defaultLabel: '#NOVACreator', accent: 'from-amber-500 to-pink-500', badgeText: '#TAG' },
  { kind: 'location', title: 'Location', defaultLabel: 'New Delhi, India', accent: 'from-indigo-500 to-sky-500', badgeText: 'LOC' },
  { kind: 'mention', title: 'Mention', defaultLabel: '@nova_community', accent: 'from-orange-500 to-amber-500', badgeText: '@TAG' },
  { kind: 'link', title: 'Link', defaultLabel: 'Check this out', accent: 'from-cyan-500 to-blue-600', badgeText: 'LINK' }
];

export interface StoryStickerInteractions {
  pollVotes: Record<string, Record<string, number>>; // stickerId -> { uid: optionIdx }
  quizVotes: Record<string, Record<string, number>>; // stickerId -> { uid: optionIdx }
  sliderValues: Record<string, Record<string, number>>; // stickerId -> { uid: 0..100 }
  questionReplies: Record<
    string,
    Array<{ id: string; uid: string; name: string; text: string; createdAt: number }>
  >;
}

const EMPTY_STICKER_INTERACTIONS: StoryStickerInteractions = {
  pollVotes: {},
  quizVotes: {},
  sliderValues: {},
  questionReplies: {}
};

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

// --- Profile Notes (24h floating thought bubble) ---
export function isNoteActive(note: ProfileNote | null | undefined, nowMs = Date.now()): boolean {
  if (!note || !note.text.trim()) return false;
  return note.expiresAt > nowMs;
}

export function createProfileNote(
  uid: string,
  text: string,
  moodEmoji = '✨',
  musicLabel?: string,
  nowMs = Date.now(),
  musicTrack?: ProfileNote['musicTrack']
): ProfileNote {
  const cleanTrack =
    musicTrack && musicTrack.title && musicTrack.url
      ? {
          id: String(musicTrack.id || `note_track_${nowMs}`),
          title: String(musicTrack.title).trim().slice(0, 80),
          artist: String(musicTrack.artist || 'Artist').trim().slice(0, 60),
          url: String(musicTrack.url).trim(),
          cover: musicTrack.cover ? String(musicTrack.cover).trim() : undefined,
          duration:
            typeof musicTrack.duration === 'number' && Number.isFinite(musicTrack.duration)
              ? Math.max(5, Math.floor(musicTrack.duration))
              : undefined,
          isFullSong: Boolean(musicTrack.isFullSong)
        }
      : undefined;
  const resolvedLabel =
    musicLabel && musicLabel.trim()
      ? musicLabel.trim().slice(0, 64)
      : cleanTrack
      ? `${cleanTrack.title} — ${cleanTrack.artist}`.slice(0, 64)
      : undefined;
  return {
    uid,
    text: text.trim().slice(0, 60),
    moodEmoji: moodEmoji.slice(0, 4),
    musicLabel: resolvedLabel,
    ...(cleanTrack ? { musicTrack: cleanTrack } : {}),
    updatedAt: nowMs,
    expiresAt: nowMs + NOTE_TTL_MS
  };
}

export function getAllActiveNotes(nowMs = Date.now()): Record<string, ProfileNote> {
  const raw = safeReadJson<Record<string, ProfileNote>>(NOTE_STORAGE_KEY, {});
  const active: Record<string, ProfileNote> = {};
  for (const [uid, note] of Object.entries(raw || {})) {
    if (isNoteActive(note, nowMs)) active[uid] = note;
  }
  return active;
}

export function saveProfileNote(note: ProfileNote): Record<string, ProfileNote> {
  const raw = safeReadJson<Record<string, ProfileNote>>(NOTE_STORAGE_KEY, {});
  const next = { ...raw, [note.uid]: note };
  safeWriteJson(NOTE_STORAGE_KEY, next);
  return getAllActiveNotes();
}

export function clearProfileNote(uid: string): Record<string, ProfileNote> {
  const raw = safeReadJson<Record<string, ProfileNote>>(NOTE_STORAGE_KEY, {});
  delete raw[uid];
  safeWriteJson(NOTE_STORAGE_KEY, raw);
  return getAllActiveNotes();
}

export function setAllActiveNotesCache(
  notes: Record<string, ProfileNote>,
  nowMs = Date.now()
): Record<string, ProfileNote> {
  const active: Record<string, ProfileNote> = {};
  for (const [uid, note] of Object.entries(notes || {})) {
    if (isNoteActive(note, nowMs)) active[uid] = note;
  }
  safeWriteJson(NOTE_STORAGE_KEY, active);
  return active;
}

// --- Story Highlights ---
export function getHighlightsForUser(ownerUid: string): StoryHighlight[] {
  const all = safeReadJson<Record<string, StoryHighlight[]>>(HIGHLIGHTS_STORAGE_KEY, {});
  return Array.isArray(all[ownerUid]) ? all[ownerUid] : [];
}

export function saveHighlightForUser(
  ownerUid: string,
  highlight: Omit<StoryHighlight, 'id' | 'ownerUid' | 'createdAt'>,
  nowMs = Date.now()
): StoryHighlight[] {
  const all = safeReadJson<Record<string, StoryHighlight[]>>(HIGHLIGHTS_STORAGE_KEY, {});
  const current = Array.isArray(all[ownerUid]) ? all[ownerUid] : [];
  const nextItem: StoryHighlight = {
    id: `hl_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
    ownerUid,
    title: highlight.title.trim().slice(0, 20) || 'Highlight',
    coverUrl: highlight.coverUrl,
    coverEmoji: highlight.coverEmoji || '✨',
    coverGradient: highlight.coverGradient || HIGHLIGHT_PRESETS[0].gradient,
    storyIds: Array.from(new Set(highlight.storyIds)),
    createdAt: nowMs
  };
  const updated = [nextItem, ...current].slice(0, 16);
  all[ownerUid] = updated;
  safeWriteJson(HIGHLIGHTS_STORAGE_KEY, all);
  return updated;
}

export function deleteHighlightForUser(ownerUid: string, highlightId: string): StoryHighlight[] {
  const all = safeReadJson<Record<string, StoryHighlight[]>>(HIGHLIGHTS_STORAGE_KEY, {});
  const current = Array.isArray(all[ownerUid]) ? all[ownerUid] : [];
  const updated = current.filter((h) => h.id !== highlightId);
  all[ownerUid] = updated;
  safeWriteJson(HIGHLIGHTS_STORAGE_KEY, all);
  return updated;
}

// --- Saved Posts, Saved Reels & Reposts ---
function toggleIdInUserMap(key: string, uid: string, targetId: string): string[] {
  const map = safeReadJson<Record<string, string[]>>(key, {});
  const current = Array.isArray(map[uid]) ? map[uid] : [];
  const exists = current.includes(targetId);
  const next = exists ? current.filter((id) => id !== targetId) : [targetId, ...current];
  map[uid] = next;
  safeWriteJson(key, map);
  return next;
}

export function getSavedPostIds(uid: string): string[] {
  const map = safeReadJson<Record<string, string[]>>(SAVED_POSTS_KEY, {});
  return Array.isArray(map[uid]) ? map[uid] : [];
}

export function toggleSavedPost(uid: string, postId: string): string[] {
  return toggleIdInUserMap(SAVED_POSTS_KEY, uid, postId);
}

export function getSavedReelIds(uid: string): string[] {
  const map = safeReadJson<Record<string, string[]>>(SAVED_REELS_KEY, {});
  return Array.isArray(map[uid]) ? map[uid] : [];
}

export function toggleSavedReel(uid: string, reelId: string): string[] {
  return toggleIdInUserMap(SAVED_REELS_KEY, uid, reelId);
}

export function getRepostedPostIds(uid: string): string[] {
  const map = safeReadJson<Record<string, string[]>>(REPOSTS_KEY, {});
  return Array.isArray(map[uid]) ? map[uid] : [];
}

export function toggleRepostPost(uid: string, postId: string): string[] {
  return toggleIdInUserMap(REPOSTS_KEY, uid, postId);
}

// --- Exclusive / Subscribers & Close Friends ---
export function getSubscribedCreatorIds(uid: string): string[] {
  const map = safeReadJson<Record<string, string[]>>(SUBSCRIBERS_KEY, {});
  return Array.isArray(map[uid]) ? map[uid] : [];
}

export function toggleCreatorSubscription(uid: string, creatorUid: string): string[] {
  return toggleIdInUserMap(SUBSCRIBERS_KEY, uid, creatorUid);
}

export function getCloseFriendIds(uid: string): string[] {
  const map = safeReadJson<Record<string, string[]>>(CLOSE_FRIENDS_KEY, {});
  return Array.isArray(map[uid]) ? map[uid] : [];
}

export function toggleCloseFriend(uid: string, friendUid: string): string[] {
  return toggleIdInUserMap(CLOSE_FRIENDS_KEY, uid, friendUid);
}

// --- Reel Gift Appreciation Counters ---
export function getReelGiftCounts(): Record<string, number> {
  return safeReadJson<Record<string, number>>(GIFT_COUNTS_KEY, {});
}

export function incrementReelGift(reelId: string): number {
  const map = getReelGiftCounts();
  const next = (map[reelId] || 0) + 1;
  map[reelId] = next;
  safeWriteJson(GIFT_COUNTS_KEY, map);
  return next;
}

// --- Story Attached Stickers Fallback Cache (merges cleanly with server stickers) ---
export function getStoryStickers(story: Story | null | undefined): StorySticker[] {
  if (!story) return [];
  if (Array.isArray(story.stickers) && story.stickers.length > 0) return story.stickers;
  const map = safeReadJson<Record<string, StorySticker[]>>(STICKERS_BY_STORY_KEY, {});
  return Array.isArray(map[story.id]) ? map[story.id] : [];
}

export function saveStoryStickersLocal(storyId: string, stickers: StorySticker[]): void {
  if (!storyId || stickers.length === 0) return;
  const map = safeReadJson<Record<string, StorySticker[]>>(STICKERS_BY_STORY_KEY, {});
  map[storyId] = stickers;
  safeWriteJson(STICKERS_BY_STORY_KEY, map);
}

export function attachStickerDraft(
  existing: StorySticker[],
  kind: StoryStickerKind,
  label: string,
  extra?: {
    options?: string[];
    correctIndex?: number;
    sliderEmoji?: string;
    hoursFromNow?: number;
    linkUrl?: string;
  },
  nowMs = Date.now()
): StorySticker {
  const meta = STICKER_DRAWER_ITEMS.find((i) => i.kind === kind);
  const safeLabel = label.trim().slice(0, 80) || meta?.defaultLabel || 'Sticker';
  const yBase = Math.min(72, 22 + existing.length * 16);
  return {
    id: `stk_${kind}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    label: safeLabel,
    xPct: 50,
    yPct: yBase,
    accent: meta?.accent || 'from-rose-500 to-indigo-500',
    options:
      kind === 'poll'
        ? (extra?.options && extra.options.length >= 2 ? extra.options.slice(0, 2) : ['YES', 'NO'])
        : kind === 'quiz'
        ? (extra?.options && extra.options.length >= 3 ? extra.options.slice(0, 3) : ['Option A', 'Option B', 'Option C'])
        : undefined,
    correctIndex: kind === 'quiz' ? Math.max(0, Math.min(2, extra?.correctIndex ?? 0)) : undefined,
    sliderEmoji: kind === 'slider' ? (extra?.sliderEmoji || '😍') : undefined,
    targetTimeMs:
      kind === 'countdown'
        ? nowMs + Math.max(1, extra?.hoursFromNow ?? 24) * 60 * 60 * 1000
        : undefined,
    linkUrl:
      kind === 'link' && extra?.linkUrl && /^https?:\/\//i.test(extra.linkUrl.trim())
        ? extra.linkUrl.trim()
        : undefined
  };
}

// --- Interactive Story Sticker Responses ---
export function getStickerInteractions(): StoryStickerInteractions {
  const data = safeReadJson<Partial<StoryStickerInteractions>>(STICKER_STATE_KEY, {});
  return {
    pollVotes: data.pollVotes || {},
    quizVotes: data.quizVotes || {},
    sliderValues: data.sliderValues || {},
    questionReplies: data.questionReplies || {}
  };
}

export function recordPollVote(
  state: StoryStickerInteractions,
  stickerId: string,
  uid: string,
  optionIndex: number
): StoryStickerInteractions {
  const next: StoryStickerInteractions = {
    ...state,
    pollVotes: {
      ...state.pollVotes,
      [stickerId]: { ...(state.pollVotes[stickerId] || {}), [uid]: optionIndex }
    }
  };
  safeWriteJson(STICKER_STATE_KEY, next);
  return next;
}

export function computePollPercentages(
  votesMap: Record<string, number> | undefined,
  optionCount = 2
): { counts: number[]; percentages: number[]; total: number } {
  const counts = new Array(optionCount).fill(0);
  if (votesMap) {
    for (const idx of Object.values(votesMap)) {
      if (typeof idx === 'number' && idx >= 0 && idx < optionCount) counts[idx] += 1;
    }
  }
  const total = counts.reduce((a, b) => a + b, 0);
  const percentages = counts.map((c) => (total === 0 ? 0 : Math.round((c / total) * 100)));
  return { counts, percentages, total };
}

export function recordQuizVote(
  state: StoryStickerInteractions,
  stickerId: string,
  uid: string,
  optionIndex: number
): StoryStickerInteractions {
  const next: StoryStickerInteractions = {
    ...state,
    quizVotes: {
      ...state.quizVotes,
      [stickerId]: { ...(state.quizVotes[stickerId] || {}), [uid]: optionIndex }
    }
  };
  safeWriteJson(STICKER_STATE_KEY, next);
  return next;
}

export function recordSliderValue(
  state: StoryStickerInteractions,
  stickerId: string,
  uid: string,
  value: number
): StoryStickerInteractions {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const next: StoryStickerInteractions = {
    ...state,
    sliderValues: {
      ...state.sliderValues,
      [stickerId]: { ...(state.sliderValues[stickerId] || {}), [uid]: clamped }
    }
  };
  safeWriteJson(STICKER_STATE_KEY, next);
  return next;
}

export function computeSliderAverage(valuesMap: Record<string, number> | undefined): number | null {
  if (!valuesMap) return null;
  const vals = Object.values(valuesMap).filter((v) => typeof v === 'number' && isFinite(v));
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((sum, v) => sum + v, 0) / vals.length);
}

export function addQuestionReply(
  state: StoryStickerInteractions,
  stickerId: string,
  uid: string,
  name: string,
  text: string,
  nowMs = Date.now()
): StoryStickerInteractions {
  const clean = text.trim().slice(0, 180);
  if (!clean) return state;
  const current = state.questionReplies[stickerId] || [];
  const next: StoryStickerInteractions = {
    ...state,
    questionReplies: {
      ...state.questionReplies,
      [stickerId]: [
        { id: `qr_${nowMs}_${Math.random().toString(36).slice(2, 5)}`, uid, name, text: clean, createdAt: nowMs },
        ...current
      ].slice(0, 50)
    }
  };
  safeWriteJson(STICKER_STATE_KEY, next);
  return next;
}

export function resetStickerInteractionsForTests(): StoryStickerInteractions {
  return { ...EMPTY_STICKER_INTERACTIONS };
}

// --- Countdown Timer Formatting ---
export function formatCountdownParts(
  targetTimeMs: number | undefined,
  nowMs = Date.now()
): { hours: string; minutes: string; seconds: string; expired: boolean } {
  if (!targetTimeMs || !isFinite(targetTimeMs) || targetTimeMs <= nowMs) {
    return { hours: '00', minutes: '00', seconds: '00', expired: true };
  }
  const diffSec = Math.floor((targetTimeMs - nowMs) / 1000);
  const hours = Math.min(99, Math.floor(diffSec / 3600));
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return {
    hours: String(hours).padStart(2, '0'),
    minutes: String(minutes).padStart(2, '0'),
    seconds: String(seconds).padStart(2, '0'),
    expired: false
  };
}

// --- Creator Professional Dashboard (Strictly Real Computed Stats) ---
export function computeCreatorDashboardStats(params: {
  uid: string;
  posts: Post[];
  reels: Reel[];
  stories: Story[];
}): CreatorDashboardStats {
  const { uid, posts, reels, stories } = params;
  const ownPosts = posts.filter((p) => p.authorId === uid);
  const ownReels = reels.filter((r) => r.authorId === uid);
  const ownStories = stories.filter((s) => s.authorId === uid);

  const postViews = ownPosts.reduce((sum, p) => sum + (p.totalViewsCount || p.viewersCount || p.viewers?.length || 0), 0);
  const reelViews = ownReels.reduce((sum, r) => sum + (r.totalViewsCount || r.viewersCount || r.viewers?.length || 0), 0);
  const storyViews = ownStories.reduce((sum, s) => sum + (s.totalViewsCount || s.viewersCount || s.viewers?.length || 0), 0);

  const totalLikes =
    ownPosts.reduce((sum, p) => sum + (p.likes?.length || 0), 0) +
    ownReels.reduce((sum, r) => sum + (r.likes?.length || 0), 0);
  const totalComments = ownPosts.reduce((sum, p) => sum + (p.comments?.length || 0), 0);
  const totalShares = ownPosts.reduce((sum, p) => sum + (p.shares?.length || 0), 0);

  const totalReach = Math.max(postViews + reelViews + storyViews, totalLikes + totalComments + totalShares);
  const engagementTotal = totalLikes + totalComments + totalShares;
  const engagementRatePct = totalReach > 0 ? Math.min(100, Math.round((engagementTotal / totalReach) * 1000) / 10) : 0;

  return {
    totalReach,
    totalLikes,
    totalComments,
    totalShares,
    totalPosts: ownPosts.length,
    totalReels: ownReels.length,
    totalStories: ownStories.length,
    engagementRatePct
  };
}

export function formatCompactCount(num: number): string {
  if (!isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(num >= 10_000_000 ? 0 : 1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(num >= 10_000 ? 0 : 1)}K`;
  return String(Math.round(num));
}
