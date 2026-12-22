/**
 * Pure social logic helper functions for NOVA Universe
 */

export interface UserSummary {
  uid: string;
  fullName: string;
  username: string;
  email?: string;
  phone?: string;
  blockedUsers?: string[];
  avatar: string;
  banner?: string;
  bio?: string;
  role?: 'admin' | 'user';
  banned?: boolean;
  followers: string[];
  following: string[];
  deactivated?: boolean;
  deleted?: boolean;
  lastActive?: number;
  usernameChanges?: number[];
}

export interface StoryItem {
  id: string;
  authorId: string;
  authorRole?: 'admin' | 'user';
  mediaUrl: string;
  isVideo: boolean;
  audience: 'public' | 'followers';
  createdAt: number;
}

export interface MessageItem {
  id: string;
  senderId: string;
  receiverId: string;
  text: string;
  mediaUrl?: string;
  deleted?: boolean;
  deletedFor?: string[];
  timestamp: number;
}

/**
 * Filter only active, existing users.
 * Deactivated, deleted, or banned accounts must NOT appear in search or user directories.
 */
export function filterActiveUsers(users: UserSummary[]): UserSummary[] {
  return users.filter(u => !u.deleted && !u.deactivated && !u.banned);
}

/**
 * Identify whether an account belongs to a stealth Master Admin.
 */
export function isStealthAdminAccount(user?: { role?: string; username?: string; email?: string } | null): boolean {
  if (!user) return false;
  return (
    user.role === 'admin' ||
    String(user.username || '').trim().toLowerCase() === 'admin' ||
    String(user.email || '').trim().toLowerCase() === 'kpgraphics11@gmail.com'
  );
}

/**
 * Filter users respecting Admin Stealth mode:
 * Regular users must never see admin accounts in search or discover.
 */
export function filterStealthUsers(users: UserSummary[], viewerRole?: string): UserSummary[] {
  const active = filterActiveUsers(users);
  if (viewerRole === 'admin') return active;
  return active.filter(u => !isStealthAdminAccount(u));
}

/**
 * Search users by username or fullName among active users only.
 */
export function searchActiveUsers(
  users: UserSummary[],
  query: string,
  currentUid?: string,
  viewerRole?: string,
  viewerBlockedUsers: string[] = []
): UserSummary[] {
  const cleanQ = query.trim().replace(/^@/, '').toLowerCase();
  const queryDigits = normalizePhoneDigits(query);
  if (!cleanQ && queryDigits.length < 4) return [];
  const baseUsers = filterStealthUsers(users, viewerRole);
  return baseUsers.filter(u => {
    if (currentUid && u.uid === currentUid) return false;
    if (viewerBlockedUsers.includes(u.uid)) return false;
    if (currentUid && (u.blockedUsers || []).includes(currentUid)) return false;
    const matchName = cleanQ ? u.fullName.toLowerCase().includes(cleanQ) : false;
    const matchUser = cleanQ ? u.username.toLowerCase().includes(cleanQ) : false;
    const userDigits = normalizePhoneDigits(u.phone);
    const matchPhone =
      queryDigits.length >= 4 &&
      userDigits.length >= 4 &&
      (userDigits.includes(queryDigits) ||
        (queryDigits.length >= 10 && userDigits.endsWith(queryDigits.slice(-10))));
    return matchName || matchUser || matchPhone;
  });
}

export type FollowStatus = 'mutual' | 'follows_you' | 'following' | 'none';

/**
 * Determine relationship between viewer and target user
 */
export function getFollowRelationship(
  viewerUid: string,
  targetUid: string,
  viewerFollowing: string[] = [],
  viewerFollowers: string[] = []
): FollowStatus {
  const isFollowingTarget = viewerFollowing.includes(targetUid);
  const targetFollowsViewer = viewerFollowers.includes(targetUid);

  if (isFollowingTarget && targetFollowsViewer) return 'mutual';
  if (targetFollowsViewer) return 'follows_you';
  if (isFollowingTarget) return 'following';
  return 'none';
}

/**
 * Validate email address format (accepts valid standard and Gmail emails)
 */
export function validateEmailAddress(email: string): boolean {
  if (!email) return false;
  const re = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return re.test(String(email).trim().toLowerCase());
}

/**
 * Check if an email is in the permanent ban list
 */
export function isEmailBanned(email: string, bannedEmails: string[] = []): boolean {
  const clean = String(email).trim().toLowerCase();
  return bannedEmails.some(b => b.trim().toLowerCase() === clean);
}

/**
 * Enforce strict rule: 1 Gmail = 1 Account
 */
export function canRegisterAccountWithEmail(
  email: string,
  existingActiveEmails: string[] = [],
  bannedEmails: string[] = []
): { ok: boolean; error?: string } {
  const clean = String(email).trim().toLowerCase();
  if (!validateEmailAddress(clean)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (isEmailBanned(clean, bannedEmails)) {
    return { ok: false, error: 'This email address has been permanently banned by Administrator.' };
  }
  if (existingActiveEmails.some(e => e.trim().toLowerCase() === clean)) {
    return { ok: false, error: 'An account with this email already exists. Please Sign In.' };
  }
  return { ok: true };
}

/**
 * Check if username change is allowed:
 * Maximum 2 times per 30-day rolling window.
 */
export function canChangeUsername(
  usernameChanges: number[] = [],
  maxChanges = 2,
  windowDays = 30,
  now = Date.now()
): { allowed: boolean; remaining: number; nextResetTimestamp?: number } {
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const recentChanges = usernameChanges
    .filter(ts => now - ts < windowMs)
    .sort((a, b) => a - b);

  const remaining = Math.max(0, maxChanges - recentChanges.length);
  if (recentChanges.length >= maxChanges) {
    // Next reset is when the oldest change in the window falls out
    const oldest = recentChanges[0];
    const nextResetTimestamp = oldest + windowMs;
    return {
      allowed: false,
      remaining: 0,
      nextResetTimestamp
    };
  }

  return {
    allowed: true,
    remaining
  };
}

/**
 * Determine if a story should be visible to a viewer
 * (must be < 24h old AND either public or from someone the viewer follows or author's own)
 * Admin stories are secret and hidden from regular users!
 */
export function canViewStory(
  story: StoryItem,
  viewerUid: string,
  viewerFollowing: string[] = [],
  viewerRole?: string,
  now = Date.now()
): boolean {
  // 24-hour expiration
  if (now - story.createdAt > 24 * 60 * 60 * 1000) {
    return false;
  }
  // Secret Admin stories: If author is admin, regular users can NEVER view it
  if (story.authorRole === 'admin' && viewerUid !== story.authorId && viewerRole !== 'admin') {
    return false;
  }
  // Own story
  if (story.authorId === viewerUid) {
    return true;
  }
  // Public story
  if (story.audience === 'public') {
    return true;
  }
  // Follower-only: viewer must follow the author
  return viewerFollowing.includes(story.authorId);
}

/**
 * Format message after deletion
 */
export function processMessageForViewer(msg: MessageItem, viewerUid: string): MessageItem | null {
  // If deleted for this specific user
  if (msg.deletedFor && msg.deletedFor.includes(viewerUid)) {
    return null;
  }
  // If deleted for everyone
  if (msg.deleted) {
    return {
      ...msg,
      text: '🚫 This message was deleted',
      mediaUrl: undefined
    };
  }
  return msg;
}

/**
 * Strictly determine if a user is the Master Admin (only Admin can access Install/APK tools).
 */
export function isMasterAdminUser(user?: { role?: string; email?: string } | null): boolean {
  if (!user) return false;
  return user.role === 'admin' || (user.email || '').trim().toLowerCase() === 'kpgraphics11@gmail.com';
}

/**
 * Clamp snippet start and duration strictly within track duration bounds (e.g. 30s iTunes previews).
 */
export function clampAudioSnippetRange(
  startSec: number,
  clipDuration: number,
  trackDuration: number = 30
): { start: number; end: number; duration: number; maxStart: number } {
  const safeTrackDuration = Math.max(5, Math.floor(trackDuration || 30));
  const safeClipDuration = Math.min(safeTrackDuration, Math.max(5, Math.floor(clipDuration || 15)));
  const maxStart = Math.max(0, safeTrackDuration - safeClipDuration);
  const safeStart = Math.min(maxStart, Math.max(0, Math.floor(startSec || 0)));
  return {
    start: safeStart,
    end: Math.min(safeTrackDuration, safeStart + safeClipDuration),
    duration: safeClipDuration,
    maxStart
  };
}

/**
 * Clamp custom [start, end] song bounds so users can freely choose any part of a song (min 5s, up to full track duration)
 * for Stories, Reels, or Posts without ever locking the start slider.
 */
export function clampAudioSnippetBounds(
  startSec: number,
  endSec: number,
  trackDuration: number = 30,
  minLen: number = 5,
  maxLen: number = 1800
): { start: number; end: number; duration: number; maxStart: number } {
  const safeTrack = Math.max(minLen, Math.floor(trackDuration || 30));
  const safeMin = Math.min(safeTrack, Math.max(1, Math.floor(minLen)));
  const safeMax = Math.min(safeTrack, Math.max(safeMin, Math.floor(maxLen)));
  const maxStart = Math.max(0, safeTrack - safeMin);
  const start = Math.min(maxStart, Math.max(0, Math.floor(startSec || 0)));
  const desiredEnd = Math.floor(endSec || start + safeMin);
  const minAllowedEnd = Math.min(safeTrack, start + safeMin);
  const maxAllowedEnd = Math.min(safeTrack, start + safeMax);
  const end = Math.min(maxAllowedEnd, Math.max(minAllowedEnd, desiredEnd));
  return {
    start,
    end,
    duration: Math.max(1, end - start),
    maxStart
  };
}

export function formatMusicTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isFullLengthTrack(durationSec?: number | null): boolean {
  return typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 35;
}

export type MusicGenreCategory = 'birthday' | 'haryanvi' | 'bollywood' | 'hollywood' | 'punjabi' | 'south' | 'indie' | 'phonk';

const HARYANVI_ARTIST_OR_STYLE_REGEX = /\b(haryanvi|haryanavi|masoom sharma|dhanda nyoliwala|sapna choudhary|renuka panwar|raju punjabi|gulzaar chhaniwala|pranjal dahiya|khasa aala chahar|kd desi rock|ajay hooda|amit saini rohtakiya|ruchika jangid|sumit parta|vicky kajla|sheenam katholic|somvir kathurwal|bintu pabra|kp kundu|subhash faugat|md desi rockstar|rammehar mehla|52 gaj ka daman|chatak matak|solid body|bahu kale ki|teri aakhya ka yo kajal|gajban pani|russian bandana|knife brows|khatola|laad piya ke|gypsi)\b/i;

const HOLLYWOOD_ARTIST_OR_STYLE_REGEX = /\b(taylor swift|the weeknd|weeknd|ed sheeran|billie eilish|bruno mars|ariana grande|dua lipa|coldplay|imagine dragons|justin bieber|shawn mendes|eminem|drake|post malone|charlie puth|maroon 5|lady gaga|adele|katy perry|rihanna|selena gomez|sabrina carpenter|alan walker|marshmello|calvin harris|david guetta|avicii|chainsmokers|sia|hans zimmer|linkin park|olivia rodrigo|harry styles|zayn|one direction|michael jackson|pitbull|shakira|enrique iglesias|akon|kendrick lamar|sza|travis scott|doja cat|lana del rey|miley cyrus|camila cabello|billie holiday|elton john|queen|beatles|nirvana|arctic monkeys|twenty one pilots|onerepublic|jonas brothers|khalid|halsey|sam smith|lewis capaldi|lorde|benson boone|chappell roan|teddy swims)\b/i;

const PHONK_AURA_STYLE_REGEX = /(phonk(?!.*phoonk)|(?<![a-z])aura\s*farming(?![a-z])|(?<![a-z])aura\s+(?:phonk|music|edit|mode|boost)(?![a-z])|montagem|automotivo|kordhell|dvrst|hensonn|interworld|sxmpra|moondeity|ghostface playa|playaphonk|shadxwbxrn|raizhell|mista playa|mc orsen|kslv|krushfunk|mandelao)/i;

/**
 * Map raw iTunes/Saavn genre/metadata into NOVA music catalog categories.
 */
export function detectMusicGenre(
  rawGenre: string = '',
  title: string = '',
  artist: string = ''
): MusicGenreCategory {
  const combined = `${rawGenre} ${title} ${artist}`.toLowerCase();
  const rawLower = String(rawGenre || '').toLowerCase();
  if (/\bbirthday\b|janamdin|baar baar din ye aaye|happy bday/i.test(combined)) {
    return 'birthday';
  }
  if (PHONK_AURA_STYLE_REGEX.test(combined) || rawLower === 'phonk') {
    return 'phonk';
  }
  if (rawLower === 'haryanvi' || HARYANVI_ARTIST_OR_STYLE_REGEX.test(combined)) {
    return 'haryanvi';
  }
  if (/punjabi|bhangra|diljit|ap dhillon|karan aujla|sidhu moose|shubh|guru randhawa|badshah|harrdy sandhu|b praak|jass manak|ammy virk|parmish verma|mankirt aulakh|garry sandhu|babbu maan|gippy grewal|jazzy b|sharry mann|ninja|navaan sandhu|jordan sandhu|sunanda sharma|nimrat khaira|bohemia|kulwinder billa|jassi gill|jassie gill|amrit maan|millind gaba|milind gaba|baani sandhu|j[\s-]*star|gurnam bhullar|yo yo honey singh|honey singh/.test(combined)) {
    return 'punjabi';
  }
  if (/tamil|telugu|malayalam|kannada|tollywood|kollywood|anirudh|thaman|devi sri|dhanush|rrr|jailer|pushpa|leo|devara|vijay/.test(combined)) {
    return 'south';
  }
  if (
    (/\benglish\b|\bhollywood\b/.test(rawLower) && !/hindi|bollywood/.test(combined)) ||
    (HOLLYWOOD_ARTIST_OR_STYLE_REGEX.test(combined) && !/hindi|bollywood|punjabi/.test(combined))
  ) {
    return 'hollywood';
  }
  if (/indie|singer\/songwriter|anuv jain|local train|kaifi|king|aditya rikhari|prateek kuhad|mitraz|talwiinder|ali sethi|pasoori|ritviz/.test(combined) && !/bollywood|hindi/.test(combined)) {
    return 'indie';
  }
  return 'bollywood';
}

/**
 * Match a track against quick artist chips with spelling aliases (e.g., J Star <-> J-Star, Jassie Gill <-> Jassi).
 */
export function matchesArtistFilter(
  track: { title?: string; artist?: string; genre?: string },
  artistFilter: string
): boolean {
  const clean = String(artistFilter || '').trim().toLowerCase();
  if (!clean) return true;
  const hay = `${track.title || ''} ${track.artist || ''} ${track.genre || ''}`.toLowerCase();
  if (clean === 'birthday' || clean === 'birthday songs') {
    return track.genre === 'birthday' || /\bbirthday\b|janamdin|baar baar din/i.test(hay);
  }
  if (clean === 'phonk' || clean === 'phonk & aura') {
    return track.genre === 'phonk' || /phonk|montagem|automotivo/i.test(hay);
  }
  if (clean === 'aura farming') {
    return (
      track.genre === 'phonk' &&
      /aura|sigma|gigachad|metamorphosis|memory reboot|sahara|rapture|close eyes|neon blade|override|slowed/i.test(hay)
    ) || /\baura\b|sigma|gigachad|metamorphosis|memory reboot/i.test(hay);
  }
  if (clean === 'j star') {
    return /\bj[\s-]*star\b/i.test(hay);
  }
  if (clean === 'jassie gill') {
    return /\bjassi(?:e)?\s*gill\b|\bjassi\b/i.test(hay);
  }
  if (clean === 'millind gaba') {
    return /mill?ind\s+gaba/i.test(hay);
  }
  if (clean === 'honey singh') {
    return /honey\s+singh/i.test(hay);
  }
  return hay.includes(clean);
}

/**
 * Normalizes common Hinglish / phonetic music search typos such as "fonk" -> "phonk"
 * or "aurafarming" -> "aura farming" before querying online APIs or local catalogs.
 */
export function normalizeMusicSearchQuery(query: string): string {
  return String(query || '')
    .trim()
    .replace(/\bfon+k\b/gi, 'phonk')
    .replace(/\bfonk/gi, 'phonk')
    .replace(/\bphnk\b/gi, 'phonk')
    .replace(/\baura\s*farming\b/gi, 'aura farming')
    .replace(/\baurafarming\b/gi, 'aura farming')
    .replace(/\bbrazillian\b/gi, 'brazilian')
    .replace(/\bmontazem\b/gi, 'montagem')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Matches tracks against user search text including phonetic spellings (e.g. "fonk" -> "phonk")
 * and multi-word Aura Farming / Phonk queries.
 */
export function matchesMusicSearchQuery(
  track: { title?: string; artist?: string; genre?: string },
  query: string
): boolean {
  const raw = String(query || '').toLowerCase().trim();
  if (!raw) return true;

  const title = String(track.title || '').toLowerCase();
  const artist = String(track.artist || '').toLowerCase();
  const genre = String(track.genre || '').toLowerCase();
  const hay = `${title} ${artist} ${genre}`;

  if (hay.includes(raw)) return true;

  const normalized = normalizeMusicSearchQuery(raw).toLowerCase();
  if (normalized && hay.includes(normalized)) return true;

  // Support multi-word queries like "aura farming" or "brazilian fonk"
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((tok) => hay.includes(tok))) {
    return true;
  }

  // Aura farming umbrella match: also surface iconic aura/sigma phonk edits if exact phrase is absent
  if (normalized === 'aura farming' || normalized === 'aurafarming') {
    return genre === 'phonk' && /\b(aura|sigma|gigachad|metamorphosis|sahara|memory reboot|rapture|close eyes|neon blade|override)\b/i.test(hay);
  }

  if (normalized === 'phonk') {
    return genre === 'phonk' || /phonk|montagem|automotivo/i.test(hay);
  }

  return false;
}

/**
 * Interleaves top curated Phonk & Aura Farming tracks into the initial page of All Songs
 * while retaining every track in both catalogs without duplicates.
 */
export function buildBlendedMusicCatalog<T>(
  baseCatalog: T[],
  phonkCatalog: T[],
  showcaseCount = 40
): T[] {
  const safeShowcase = Math.max(0, Math.min(showcaseCount, phonkCatalog.length));
  if (safeShowcase === 0) return [...baseCatalog];

  const featuredPhonk = phonkCatalog.slice(0, safeShowcase);
  const remainingPhonk = phonkCatalog.slice(safeShowcase);
  const result: T[] = [];

  let bIdx = 0;
  let pIdx = 0;

  // Keep the first couple of base hits, then alternate every 2 base tracks with 1 top Phonk/Aura hit
  while (bIdx < baseCatalog.length && pIdx < featuredPhonk.length) {
    result.push(baseCatalog[bIdx++]);
    if (bIdx < baseCatalog.length && bIdx >= 2) {
      result.push(featuredPhonk[pIdx++]);
    }
    if (bIdx < baseCatalog.length && bIdx % 2 === 1 && pIdx < featuredPhonk.length) {
      result.push(baseCatalog[bIdx++]);
    }
  }
  while (pIdx < featuredPhonk.length) {
    result.push(featuredPhonk[pIdx++]);
  }
  while (bIdx < baseCatalog.length) {
    result.push(baseCatalog[bIdx++]);
  }
  for (let i = 0; i < remainingPhonk.length; i++) {
    result.push(remainingPhonk[i]);
  }
  return result;
}

export function normalizeSaavnSongResult(raw: any): {
  id: string;
  title: string;
  artist: string;
  genre: MusicGenreCategory;
  cover: string;
  url: string;
  duration: number;
  totalDuration: number;
  isFullSong: boolean;
  snippetStart: number;
  snippetEnd: number;
} | null {
  if (!raw || !raw.name) return null;
  const dur = Math.floor(Number(raw.duration || 0));
  if (!Number.isFinite(dur) || dur < 30 || dur > 900) return null;

  const downloads = Array.isArray(raw.downloadUrl) ? raw.downloadUrl : [];
  const picked =
    downloads.find((d: any) => d?.quality === '320kbps') ||
    downloads.find((d: any) => d?.quality === '160kbps') ||
    downloads[downloads.length - 1];
  const url = String(picked?.url || '').trim();
  if (!url) return null;

  const title = decodeHtmlEntities(String(raw.name));
  const primaryList = Array.isArray(raw.artists?.primary)
    ? raw.artists.primary.map((a: any) => decodeHtmlEntities(String(a?.name || ''))).filter(Boolean)
    : [];
  const artist = primaryList.length > 0 ? primaryList.slice(0, 3).join(', ') : 'Indian Artist';

  const images = Array.isArray(raw.image) ? raw.image : [];
  const img =
    images.find((i: any) => i?.quality === '500x500') ||
    images[images.length - 1];
  const cover = String(img?.url || DEFAULT_AUDIO_COVER_DATA_URI);
  const genre = detectMusicGenre(String(raw.language || ''), title, artist);
  const fullSong = isFullLengthTrack(dur);
  const snippetStart = fullSong ? Math.min(25, Math.floor(dur * 0.2)) : 0;
  const snippetEnd = Math.min(dur, snippetStart + 15);

  return {
    id: `${genre}_${String(raw.id || title.replace(/\W+/g, '_'))}`,
    title,
    artist,
    genre,
    cover,
    url,
    duration: dur,
    totalDuration: dur,
    isFullSong: fullSong,
    snippetStart,
    snippetEnd
  };
}

/**
 * Idempotently merge incoming chat messages into existing list (no duplicates, updates deletions).
 */
export function mergeUniqueMessages<T extends { id: string; timestamp: number }>(
  existing: T[],
  incoming: T[]
): T[] {
  const byId = new Map<string, T>();
  for (const m of existing) {
    byId.set(m.id, m);
  }
  for (const m of incoming) {
    byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Filter call signals reliably without falling prey to client/server clock skew.
 * - Uses monotonic server `seq` whenever available.
 * - Discards expired `call_invite` (> 45s old) to prevent ghost ringing.
 * - When `callId` is specified, matches signals for that active call even if early ICE arrived while ringing.
 */
export function filterPendingCallSignals<
  T extends { id: string; callId: string; receiverId: string; type: string; timestamp: number; seq?: number }
>(
  signals: T[],
  receiverUid: string,
  options: { sinceSeq?: number; sinceTs?: number; callId?: string; now?: number } = {}
): T[] {
  const now = options.now ?? Date.now();
  const sinceSeq = options.sinceSeq ?? 0;
  const sinceTs = options.sinceTs ?? 0;

  return signals.filter((s) => {
    if (s.receiverId !== receiverUid) return false;
    if (s.type === 'call_invite' && now - s.timestamp >= 45000) return false;
    if (options.callId) {
      if (s.callId !== options.callId) return false;
      if (sinceSeq > 0 && typeof s.seq === 'number') {
        return s.seq > sinceSeq;
      }
      return true;
    }
    if (sinceSeq > 0 && typeof s.seq === 'number') {
      return s.seq > sinceSeq;
    }
    if (sinceTs > 0) {
      return s.timestamp > sinceTs;
    }
    return true;
  });
}

/**
 * Compute unread message count for a viewer (optionally filtered to a specific sender).
 */
export function computeUnreadMessageCount(
  messages: Array<{
    senderId: string;
    receiverId: string;
    deleted?: boolean;
    deletedFor?: string[];
    readBy?: string[];
  }>,
  viewerUid: string,
  partnerUid?: string
): number {
  return messages.filter((m) => {
    if (m.receiverId !== viewerUid) return false;
    if (partnerUid && m.senderId !== partnerUid) return false;
    if (m.deleted) return false;
    if (m.deletedFor && m.deletedFor.includes(viewerUid)) return false;
    if (m.readBy && m.readBy.includes(viewerUid)) return false;
    return true;
  }).length;
}

/**
 * Optimistically apply a single Accept or Decline follow request decision onto the recipient's user object.
 */
export function applyFollowRequestDecision<
  T extends {
    uid: string;
    followers?: string[];
    followersCount?: number;
    requested?: string[];
  }
>(user: T, requesterUid: string, action: 'accept' | 'decline'): T {
  const nextRequested = (user.requested || []).filter((id) => id !== requesterUid);
  const currentFollowers = user.followers || [];
  let nextFollowers = currentFollowers;

  if (action === 'accept' && requesterUid && !currentFollowers.includes(requesterUid)) {
    nextFollowers = [...currentFollowers, requesterUid];
  }

  return {
    ...user,
    requested: nextRequested,
    followers: nextFollowers,
    followersCount: nextFollowers.length
  };
}

/**
 * Optimistically apply Accept All or Decline All across a batch of pending requester UIDs.
 */
export function applyBulkFollowRequestDecision<
  T extends {
    uid: string;
    followers?: string[];
    followersCount?: number;
    requested?: string[];
  }
>(user: T, requesterUids: string[], action: 'accept' | 'decline'): T {
  const removeSet = new Set(requesterUids);
  const nextRequested = (user.requested || []).filter((id) => !removeSet.has(id));
  const nextFollowers = [...(user.followers || [])];

  if (action === 'accept') {
    const existing = new Set(nextFollowers);
    for (const rid of requesterUids) {
      if (rid && !existing.has(rid)) {
        existing.add(rid);
        nextFollowers.push(rid);
      }
    }
  }

  return {
    ...user,
    requested: nextRequested,
    followers: nextFollowers,
    followersCount: nextFollowers.length
  };
}

/**
 * Remove a cancelled outgoing follow request cleanly from a list.
 */
export function applyCancelSentFollowRequest<T extends { uid: string }>(
  outgoingList: T[],
  targetUid: string
): T[] {
  return outgoingList.filter((u) => u.uid !== targetUid);
}

/**
 * Identify accounts that are deleted, incomplete, or synthetic/test ghosts rather than real registered members.
 */
export function isSyntheticOrNonExistentUser(user: {
  uid?: string;
  username?: string;
  email?: string;
  role?: string;
  deleted?: boolean;
  passwordHash?: string;
}): boolean {
  if (!user) return true;
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  if (user.role === 'admin' || cleanEmail === 'kpgraphics11@gmail.com') {
    return false;
  }
  if (user.deleted) return true;
  const cleanUid = String(user.uid || '').trim();
  const cleanUsername = String(user.username || '').trim();
  if (!cleanUid || !cleanUsername || !cleanEmail) return true;
  if (/@(nova\.local|test\.com)$/i.test(cleanEmail)) return true;
  if (/^(req_a|req_b)_/i.test(cleanUsername)) return true;
  if (user.passwordHash !== undefined && !String(user.passwordHash).trim()) return true;
  return false;
}

/**
 * Remove non-existent/synthetic users and strip all dangling UID references across users, posts, stories, reels, messages, and call signals.
 */
export function pruneNonExistentUserGraph<
  U extends {
    uid: string;
    username?: string;
    email?: string;
    role?: string;
    deleted?: boolean;
    passwordHash?: string;
    followers?: string[];
    following?: string[];
    requested?: string[];
  },
  P extends { authorId: string; likes?: string[]; shares?: string[]; comments?: Array<{ authorId: string }>; viewers?: Array<{ viewerId: string }> },
  S extends { authorId: string; viewers?: Array<{ viewerId: string }>; downloads?: Array<{ uid: string }> },
  R extends { authorId: string; likes?: string[] },
  M extends { senderId: string; receiverId: string },
  C extends { senderId?: string; callerId?: string; receiverId: string }
>(input: {
  users: U[];
  posts?: P[];
  stories?: S[];
  reels?: R[];
  messages?: M[];
  callSignals?: C[];
}) {
  const removedUsers: U[] = [];
  const survivingUsers: U[] = [];

  for (const u of input.users || []) {
    if (isSyntheticOrNonExistentUser(u)) {
      removedUsers.push(u);
    } else {
      survivingUsers.push(u);
    }
  }

  const validUids = new Set(survivingUsers.map((u) => u.uid));

  const cleanedUsers = survivingUsers.map((u) => ({
    ...u,
    followers: (u.followers || []).filter((id) => validUids.has(id) && id !== u.uid),
    following: (u.following || []).filter((id) => validUids.has(id) && id !== u.uid),
    requested: (u.requested || []).filter((id) => validUids.has(id) && id !== u.uid)
  }));

  const cleanedPosts = (input.posts || [])
    .filter((p) => validUids.has(p.authorId))
    .map((p) => ({
      ...p,
      likes: (p.likes || []).filter((id) => validUids.has(id)),
      shares: (p.shares || []).filter((id) => validUids.has(id)),
      comments: (p.comments || []).filter((c) => validUids.has(c.authorId)),
      ...(p.viewers ? { viewers: p.viewers.filter((v) => validUids.has(v.viewerId)) } : {})
    }));

  const cleanedStories = (input.stories || [])
    .filter((s) => validUids.has(s.authorId))
    .map((s) => ({
      ...s,
      ...(s.viewers ? { viewers: s.viewers.filter((v) => validUids.has(v.viewerId)) } : {}),
      ...(s.downloads ? { downloads: s.downloads.filter((d) => validUids.has(d.uid)) } : {})
    }));

  const cleanedReels = (input.reels || [])
    .filter((r) => validUids.has(r.authorId))
    .map((r) => ({
      ...r,
      likes: (r.likes || []).filter((id) => validUids.has(id))
    }));

  const cleanedMessages = (input.messages || []).filter(
    (m) => validUids.has(m.senderId) && validUids.has(m.receiverId)
  );

  const cleanedCallSignals = (input.callSignals || []).filter((s) => {
    if (!validUids.has(s.receiverId)) return false;
    if (s.senderId && !validUids.has(s.senderId)) return false;
    if (s.callerId && !validUids.has(s.callerId)) return false;
    return true;
  });

  return {
    removedUsers,
    users: cleanedUsers,
    posts: cleanedPosts,
    stories: cleanedStories,
    reels: cleanedReels,
    messages: cleanedMessages,
    callSignals: cleanedCallSignals
  };
}

const DISPOSABLE_OR_TEST_DOMAINS = new Set([
  'test.com',
  'example.com',
  'example.org',
  'example.net',
  'nova.local',
  'localhost',
  'invalid',
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'fakeinbox.com',
  'trashmail.com',
  'dispostable.com'
]);

const EMAIL_TYPO_SUGGESTIONS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmai.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmai.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com'
};

export const ALLOWED_DIRECT_SIGNUP_DOMAIN = 'iitdh.ac.in';

export type EmailApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface EmailApprovalRecord {
  id: string;
  email: string;
  fullName: string;
  reason: string;
  status: EmailApprovalStatus;
  adminNote?: string;
  createdAt: number;
  updatedAt: number;
  decidedAt?: number;
  decidedBy?: string;
}

export function isIitdhEmail(email: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!validateEmailAddress(clean)) return false;
  const domain = clean.split('@')[1] || '';
  return domain === ALLOWED_DIRECT_SIGNUP_DOMAIN;
}

export function getApprovedEmailSet(records: EmailApprovalRecord[] = []): string[] {
  return (Array.isArray(records) ? records : [])
    .filter((r) => r && r.status === 'approved' && r.email)
    .map((r) => String(r.email).trim().toLowerCase());
}

export function canEmailCreateAccount(
  email: string,
  approvedEmails: string[] = []
): {
  allowed: boolean;
  isIitdh: boolean;
  isApproved: boolean;
  normalizedEmail: string;
  reason?: 'approval_required';
  error?: string;
} {
  const clean = String(email || '').trim().toLowerCase();
  const isIitdh = isIitdhEmail(clean);
  const isApproved = (Array.isArray(approvedEmails) ? approvedEmails : []).some(
    (e) => String(e || '').trim().toLowerCase() === clean
  );

  if (!isIitdh && !isApproved) {
    return {
      allowed: false,
      isIitdh: false,
      isApproved: false,
      normalizedEmail: clean,
      reason: 'approval_required',
      error:
        'Only @iitdh.ac.in emails can create an account directly. To use Gmail or another email, open the "Email Request" tab and wait for Admin approval.'
    };
  }

  return {
    allowed: true,
    isIitdh,
    isApproved,
    normalizedEmail: clean
  };
}

export function upsertEmailApprovalRequest(
  records: EmailApprovalRecord[],
  input: { email: string; fullName: string; reason?: string; now?: number }
): {
  records: EmailApprovalRecord[];
  record: EmailApprovalRecord;
  duplicateApproved?: boolean;
  duplicatePending?: boolean;
} {
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanName = String(input.fullName || '').trim();
  const cleanReason = String(input.reason || '').trim();
  const now = typeof input.now === 'number' ? input.now : Date.now();
  const list = Array.isArray(records) ? [...records] : [];
  const existingIdx = list.findIndex((r) => String(r.email || '').trim().toLowerCase() === cleanEmail);

  if (existingIdx !== -1) {
    const existing = list[existingIdx];
    if (existing.status === 'approved') {
      return {
        records: list,
        record: existing,
        duplicateApproved: true
      };
    }

    const updated: EmailApprovalRecord = {
      ...existing,
      fullName: cleanName || existing.fullName,
      reason: cleanReason || existing.reason,
      status: 'pending',
      adminNote: existing.status === 'rejected' ? undefined : existing.adminNote,
      decidedAt: existing.status === 'rejected' ? undefined : existing.decidedAt,
      decidedBy: existing.status === 'rejected' ? undefined : existing.decidedBy,
      updatedAt: now
    };
    list.splice(existingIdx, 1);
    return {
      records: [updated, ...list],
      record: updated,
      duplicatePending: existing.status === 'pending'
    };
  }

  const created: EmailApprovalRecord = {
    id: `ereq_${now}_${Math.random().toString(36).slice(2, 7)}`,
    email: cleanEmail,
    fullName: cleanName,
    reason: cleanReason,
    status: 'pending',
    createdAt: now,
    updatedAt: now
  };

  return {
    records: [created, ...list],
    record: created
  };
}

export function decideEmailApprovalRequest(
  records: EmailApprovalRecord[],
  requestId: string,
  decision: 'approved' | 'rejected',
  opts?: { adminNote?: string; decidedBy?: string; now?: number }
): {
  records: EmailApprovalRecord[];
  updated: EmailApprovalRecord | null;
} {
  const list = Array.isArray(records) ? [...records] : [];
  const idx = list.findIndex((r) => r.id === requestId);
  if (idx === -1) {
    return { records: list, updated: null };
  }
  const now = typeof opts?.now === 'number' ? opts.now : Date.now();
  const updated: EmailApprovalRecord = {
    ...list[idx],
    status: decision,
    adminNote: opts?.adminNote ? String(opts.adminNote).trim() : undefined,
    decidedBy: opts?.decidedBy || 'Admin',
    decidedAt: now,
    updatedAt: now
  };
  list[idx] = updated;
  return { records: list, updated };
}

export function detectEmailProvider(domain: string): string {
  const d = domain.toLowerCase();
  if (d === ALLOWED_DIRECT_SIGNUP_DOMAIN) return 'IIT Dharwad (@iitdh.ac.in)';
  if (d === 'gmail.com' || d === 'googlemail.com') return 'Google Gmail';
  if (d === 'yahoo.com' || d === 'yahoo.co.in') return 'Yahoo Mail';
  if (d === 'outlook.com' || d === 'hotmail.com' || d === 'live.com') return 'Microsoft Outlook';
  if (d === 'icloud.com' || d === 'me.com') return 'Apple iCloud';
  if (d === 'proton.me' || d === 'protonmail.com') return 'Proton Mail';
  return d;
}

/**
 * Identify and validate an email address before sending OTP:
 * checks format, blocks test/disposable domains, catches typos, checks bans, existing accounts,
 * and (when enforced) restricts direct signup to @iitdh.ac.in or Admin-approved emails.
 */
export function identifyEmailCandidate(
  email: string,
  existingActiveEmails: string[] = [],
  bannedEmails: string[] = [],
  purpose: 'signup' | 'reset' = 'signup',
  options?: { approvedSignupEmails?: string[]; enforceIitdhOrApproved?: boolean }
): {
  ok: boolean;
  normalizedEmail: string;
  domain?: string;
  provider?: string;
  reason?: 'invalid_format' | 'typo' | 'disposable' | 'banned' | 'exists' | 'not_found' | 'approval_required';
  error?: string;
} {
  const clean = String(email || '').trim().toLowerCase();
  if (!validateEmailAddress(clean)) {
    return {
      ok: false,
      normalizedEmail: clean,
      reason: 'invalid_format',
      error: 'Please enter a valid email address (e.g. student@iitdh.ac.in).'
    };
  }

  const domain = clean.split('@')[1] || '';
  if (EMAIL_TYPO_SUGGESTIONS[domain]) {
    const local = clean.split('@')[0];
    return {
      ok: false,
      normalizedEmail: clean,
      domain,
      reason: 'typo',
      error: `Did you mean ${local}@${EMAIL_TYPO_SUGGESTIONS[domain]}?`
    };
  }

  if (DISPOSABLE_OR_TEST_DOMAINS.has(domain)) {
    return {
      ok: false,
      normalizedEmail: clean,
      domain,
      reason: 'disposable',
      error: 'Test or temporary email domains are not allowed. Please enter your real email.'
    };
  }

  if (isEmailBanned(clean, bannedEmails)) {
    return {
      ok: false,
      normalizedEmail: clean,
      domain,
      reason: 'banned',
      error: 'This email address has been permanently banned by Administrator.'
    };
  }

  const alreadyExists = existingActiveEmails.some((e) => e.trim().toLowerCase() === clean);
  if (purpose === 'signup' && alreadyExists) {
    return {
      ok: false,
      normalizedEmail: clean,
      domain,
      reason: 'exists',
      error: 'An account with this email already exists. Please Sign In instead.'
    };
  }

  if (purpose === 'reset' && !alreadyExists) {
    return {
      ok: false,
      normalizedEmail: clean,
      domain,
      reason: 'not_found',
      error: 'No active account found with this email address.'
    };
  }

  if (purpose === 'signup' && options?.enforceIitdhOrApproved) {
    const gate = canEmailCreateAccount(clean, options.approvedSignupEmails || []);
    if (!gate.allowed) {
      return {
        ok: false,
        normalizedEmail: clean,
        domain,
        provider: detectEmailProvider(domain),
        reason: 'approval_required',
        error: gate.error
      };
    }
  }

  return {
    ok: true,
    normalizedEmail: clean,
    domain,
    provider: detectEmailProvider(domain)
  };
}

/**
 * Compute authoritative playback duration in milliseconds for a Story or Reel.
 * Supports full-length songs and custom clip durations up to 1800s without cutting off at 60s.
 */
export function computePlaybackDurationMs(options: {
  songDurationSec?: number | null;
  selectedDurationSec?: number | null;
  videoDurationSec?: number | null;
  songSegmentsMaxEndSec?: number | null;
  isFullSong?: boolean;
  songTotalDurationSec?: number | null;
  isVideo?: boolean;
  defaultImageDurationSec?: number;
}): number {
  const {
    songDurationSec,
    selectedDurationSec,
    videoDurationSec,
    songSegmentsMaxEndSec,
    isFullSong = false,
    songTotalDurationSec,
    isVideo = false,
    defaultImageDurationSec = 5
  } = options || {};

  if (isVideo && typeof videoDurationSec === 'number' && Number.isFinite(videoDurationSec) && videoDurationSec >= 1) {
    if (typeof selectedDurationSec === 'number' && Number.isFinite(selectedDurationSec) && selectedDurationSec >= 5) {
      return Math.min(1800, Math.round(Math.max(videoDurationSec, selectedDurationSec))) * 1000;
    }
    return Math.min(1800, Math.max(3, Math.round(videoDurationSec))) * 1000;
  }
  if (typeof songSegmentsMaxEndSec === 'number' && Number.isFinite(songSegmentsMaxEndSec) && songSegmentsMaxEndSec >= 5) {
    const targetSec =
      typeof selectedDurationSec === 'number' && Number.isFinite(selectedDurationSec) && selectedDurationSec >= 5
        ? Math.max(selectedDurationSec, songSegmentsMaxEndSec)
        : songSegmentsMaxEndSec;
    return Math.min(1800, Math.round(targetSec)) * 1000;
  }
  if (isFullSong && typeof songTotalDurationSec === 'number' && Number.isFinite(songTotalDurationSec) && songTotalDurationSec >= 5) {
    return Math.min(1800, Math.round(songTotalDurationSec)) * 1000;
  }
  if (typeof selectedDurationSec === 'number' && Number.isFinite(selectedDurationSec) && selectedDurationSec >= 5) {
    return Math.min(1800, Math.round(selectedDurationSec)) * 1000;
  }
  if (typeof songDurationSec === 'number' && Number.isFinite(songDurationSec) && songDurationSec >= 5) {
    return Math.min(1800, Math.round(songDurationSec)) * 1000;
  }
  if (isVideo && typeof videoDurationSec === 'number' && Number.isFinite(videoDurationSec) && videoDurationSec >= 3) {
    return Math.min(1800, Math.max(5, Math.round(videoDurationSec))) * 1000;
  }
  return Math.max(3, Math.round(defaultImageDurationSec)) * 1000;
}

export type InAppBackAction =
  | 'close_install_modal'
  | 'close_permission_modal'
  | 'decline_incoming_call'
  | 'end_active_call'
  | 'close_story_viewer'
  | 'close_create_post'
  | 'close_active_chat'
  | 'navigate_feed'
  | 'stay_on_feed';

/**
 * Determine which topmost in-app overlay or sub-view should close on Back navigation
 * so the user returns inside NOVA cleanly instead of exiting straight out of the app.
 */
export function resolveInAppBackAction(state: {
  showInstallModal?: boolean;
  showPermissionModal?: boolean;
  incomingCallInvite?: boolean;
  activeCall?: boolean;
  storyViewerOpen?: boolean;
  showCreatePost?: boolean;
  hasActiveChat?: boolean;
  hasViewProfile?: boolean;
  currentTab?: string;
}): InAppBackAction {
  if (state.showInstallModal) return 'close_install_modal';
  if (state.showPermissionModal) return 'close_permission_modal';
  if (state.incomingCallInvite) return 'decline_incoming_call';
  if (state.activeCall) return 'end_active_call';
  if (state.storyViewerOpen) return 'close_story_viewer';
  if (state.showCreatePost) return 'close_create_post';
  if (state.hasActiveChat && state.currentTab === 'messages') return 'close_active_chat';
  if (state.hasViewProfile || (state.currentTab && state.currentTab !== 'feed')) return 'navigate_feed';
  return 'stay_on_feed';
}

export interface MessagePermissionParticipant {
  uid: string;
  role?: string;
  isPrivate?: boolean;
  followers?: string[];
  following?: string[];
  requested?: string[];
}

export function isMutualFollow(
  userA?: MessagePermissionParticipant | null,
  userB?: MessagePermissionParticipant | null
): boolean {
  if (!userA?.uid || !userB?.uid) return false;
  if (userA.uid === userB.uid) return true;
  const aFollowsB =
    (userA.following || []).includes(userB.uid) ||
    (userB.followers || []).includes(userA.uid);
  const bFollowsA =
    (userB.following || []).includes(userA.uid) ||
    (userA.followers || []).includes(userB.uid);
  return aFollowsB && bFollowsA;
}

/**
 * Private account followers & following visibility rule:
 * - Public accounts: visible to everyone.
 * - Private accounts: visible ONLY to account owner, Master Admin, or mutual followers
 *   (where viewer follows target AND private target has also followed viewer back).
 */
export function canViewPrivateFollowLists(
  viewer?: MessagePermissionParticipant | null,
  target?: MessagePermissionParticipant | null
): boolean {
  if (!target?.uid) return false;
  if (!target.isPrivate) return true;
  if (!viewer?.uid) return false;
  if (viewer.uid === target.uid || viewer.role === 'admin') return true;
  return isMutualFollow(viewer, target);
}

/**
 * Enforce Public vs Private account messaging rules:
 * - Public account (!isPrivate): any active user can send direct messages immediately.
 * - Private account (isPrivate): mutual follow is required — sender must follow recipient
 *   AND recipient must also follow sender back before viewing follow lists or messaging.
 */
export function canMessageUser(
  sender?: MessagePermissionParticipant | null,
  recipient?: MessagePermissionParticipant | null
): {
  allowed: boolean;
  reason: 'ok' | 'unavailable' | 'follow_required' | 'request_pending' | 'follow_back_required';
} {
  if (!sender?.uid || !recipient?.uid) {
    return { allowed: false, reason: 'unavailable' };
  }
  if (sender.uid === recipient.uid) {
    return { allowed: true, reason: 'ok' };
  }
  if (sender.role === 'admin') {
    return { allowed: true, reason: 'ok' };
  }
  if (!recipient.isPrivate) {
    return { allowed: true, reason: 'ok' };
  }

  const recipientFollowers = recipient.followers || [];
  const senderFollowing = sender.following || [];
  const senderFollowsRecipient =
    recipientFollowers.includes(sender.uid) || senderFollowing.includes(recipient.uid);

  if (!senderFollowsRecipient) {
    if ((recipient.requested || []).includes(sender.uid)) {
      return { allowed: false, reason: 'request_pending' };
    }
    return { allowed: false, reason: 'follow_required' };
  }

  const senderFollowers = sender.followers || [];
  const recipientFollowing = recipient.following || [];
  const recipientFollowsSender =
    recipientFollowing.includes(sender.uid) || senderFollowers.includes(recipient.uid);

  if (!recipientFollowsSender) {
    return { allowed: false, reason: 'follow_back_required' };
  }

  return { allowed: true, reason: 'ok' };
}

/**
 * Format User-Agent into a clean, readable mobile/desktop device label for login alerts.
 */
export function formatDeviceLabel(userAgent?: string | null): string {
  const ua = String(userAgent || '').trim();
  if (!ua) return 'Another Device';
  if (/android/i.test(ua)) return 'Android Mobile Device';
  if (/iphone/i.test(ua)) return 'iPhone Mobile';
  if (/ipad/i.test(ua)) return 'iPad Tablet';
  if (/macintosh|mac os/i.test(ua)) return 'Mac Desktop';
  if (/windows/i.test(ua)) return 'Windows PC';
  if (/linux/i.test(ua)) return 'Linux Browser';
  return 'Another Mobile / Browser';
}

/**
 * Determine whether a login security alert should notify the current device session.
 */
export function shouldShowLoginAlert(
  alert?: {
    id?: string;
    sessionId?: string;
    createdAt?: number;
    resolved?: string;
    acknowledgedBySessions?: string[];
  } | null,
  currentSessionId?: string | null,
  currentSessionCreatedAt?: number | null,
  seenAlertIds?: Set<string> | string[] | null
): boolean {
  if (!alert?.id || !alert?.sessionId) return false;
  if (alert.resolved) return false;
  if (currentSessionId && alert.sessionId === currentSessionId) return false;
  if (
    currentSessionId &&
    Array.isArray(alert.acknowledgedBySessions) &&
    alert.acknowledgedBySessions.includes(currentSessionId)
  ) {
    return false;
  }
  if (seenAlertIds) {
    const alreadySeen = Array.isArray(seenAlertIds)
      ? seenAlertIds.includes(alert.id)
      : seenAlertIds.has(alert.id);
    if (alreadySeen) return false;
  }
  if (
    currentSessionCreatedAt &&
    typeof alert.createdAt === 'number' &&
    alert.createdAt < currentSessionCreatedAt
  ) {
    return false;
  }
  return true;
}

export const SHARED_PUBLIC_APP_URL =
  'https://ais-pre-x2vyp6mu5hpdti3zjjfh67-676860251581.asia-east1.run.app';

/**
 * Resolve the public shareable phone URL so QR codes, WhatsApp shares, and APK fallbacks
 * always point to the public Shared App URL instead of private ais-dev / localhost / file:// origins.
 */
export function resolvePublicPhoneAppUrl(
  currentOrigin?: string | null,
  sharedOrigin: string = SHARED_PUBLIC_APP_URL
): string {
  const cleanCurrent = String(currentOrigin || '').trim().replace(/\/+$/, '');
  const cleanShared = String(sharedOrigin || SHARED_PUBLIC_APP_URL).trim().replace(/\/+$/, '');
  if (!cleanCurrent || cleanCurrent === 'null') return cleanShared;
  if (/^file:/i.test(cleanCurrent)) return cleanShared;
  if (/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(cleanCurrent)) return cleanShared;
  if (/\/\/ais-dev-/i.test(cleanCurrent)) return cleanShared;
  return cleanCurrent;
}

/**
 * Upgrade stale ais-dev / localhost / malformed saved server URLs to the live shared public URL.
 */
export function normalizeServerBaseUrl(
  savedUrl?: string | null,
  sharedOrigin: string = SHARED_PUBLIC_APP_URL
): string {
  const cleanShared = String(sharedOrigin || SHARED_PUBLIC_APP_URL).trim().replace(/\/+$/, '');
  const cleanSaved = String(savedUrl || '').trim().replace(/\/+$/, '');
  if (!cleanSaved) return cleanShared;
  if (/\/\/ais-dev-/i.test(cleanSaved)) return cleanShared;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(cleanSaved)) return cleanShared;
  if (!/^https?:\/\//i.test(cleanSaved)) return cleanShared;
  return cleanSaved;
}

/**
 * Resolve API path against live server origin when running inside a file:// WebView bundle.
 */
export function resolveApiUrl(
  path: string,
  protocol?: string | null,
  fallbackOrigin: string = SHARED_PUBLIC_APP_URL
): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (protocol === 'file:') {
    return `${normalizeServerBaseUrl(fallbackOrigin, SHARED_PUBLIC_APP_URL)}${cleanPath}`;
  }
  return cleanPath;
}

/**
 * Normalize login identifier (email, @username, or phone digits) cleanly.
 */
export function normalizeLoginIdentifier(identifier: string): {
  rawLower: string;
  cleanUsername: string;
  digitsOnly: string;
} {
  const rawLower = String(identifier || '').trim().toLowerCase();
  const cleanUsername = rawLower.replace(/^@+/, '').trim();
  const digitsOnly = rawLower.replace(/\D/g, '');
  return { rawLower, cleanUsername, digitsOnly };
}

/**
 * Match an active registered user by username, email, or registered phone number.
 */
export function findLoginCandidateUser<
  T extends { username?: string; email?: string; phone?: string; deleted?: boolean }
>(users: T[], identifier: string): T | undefined {
  const { rawLower, cleanUsername, digitsOnly } = normalizeLoginIdentifier(identifier);
  if (!rawLower) return undefined;
  return users.find((u) => {
    if (u.deleted) return false;
    const uname = String(u.username || '').trim().toLowerCase();
    const uemail = String(u.email || '').trim().toLowerCase();
    const uphoneDigits = String(u.phone || '').replace(/\D/g, '');
    if (uname && (uname === rawLower || uname === cleanUsername)) return true;
    if (uemail && uemail === rawLower) return true;
    if (digitsOnly.length >= 7 && uphoneDigits && uphoneDigits === digitsOnly) return true;
    return false;
  });
}

/**
 * Provide both the active origin URL (when HTTPS) and the shared public URL so mobile users
 * can open NOVA reliably whether shared/published or tested from an active session.
 */
export function resolveAppLinkCandidates(
  currentOrigin?: string | null,
  sharedOrigin: string = SHARED_PUBLIC_APP_URL
): {
  recommendedUrl: string;
  activeOriginUrl: string | null;
  sharedPublicUrl: string;
  isPreviewOrigin: boolean;
} {
  const cleanShared = String(sharedOrigin || SHARED_PUBLIC_APP_URL).trim().replace(/\/+$/, '');
  const cleanCurrent = String(currentOrigin || '').trim().replace(/\/+$/, '');
  const isLocalOrFile =
    !cleanCurrent ||
    cleanCurrent === 'null' ||
    /^file:/i.test(cleanCurrent) ||
    /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(cleanCurrent);
  const isPreviewOrigin = /\/\/ais-dev-/i.test(cleanCurrent);

  const activeOriginUrl = !isLocalOrFile && /^https?:\/\//i.test(cleanCurrent) ? cleanCurrent : null;
  const recommendedUrl = resolvePublicPhoneAppUrl(cleanCurrent, cleanShared);

  return {
    recommendedUrl,
    activeOriginUrl,
    sharedPublicUrl: cleanShared,
    isPreviewOrigin
  };
}

/**
 * Mask an email address for UI verification hints without exposing the full address (e.g. "kp***@gmail.com").
 */
export function maskEmailAddress(email?: string | null): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (!domain) return '';
  const visiblePrefix = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visiblePrefix}***@${domain}`;
}

/**
 * Validate Admin Triple Verification (3rd layer) and Fourth Verification (4th layer) Gmail config.
 * Ensures valid formats, blocks disposable domains, and requires the 4th Gmail to be distinct from the 3rd.
 */
export function validateAdminMultiGmailConfig(
  tripleEmail?: string | null,
  fourthEmail?: string | null
): {
  ok: boolean;
  tripleEmail: string;
  fourthEmail: string;
  error?: string;
} {
  const cleanTriple = String(tripleEmail || '').trim().toLowerCase();
  const cleanFourth = String(fourthEmail || '').trim().toLowerCase();

  if (cleanFourth && !cleanTriple) {
    return {
      ok: false,
      tripleEmail: cleanTriple,
      fourthEmail: cleanFourth,
      error: 'Please add your Triple Verification Gmail (Layer 3) before adding a Fourth Verification Gmail.'
    };
  }

  if (cleanTriple) {
    if (!validateEmailAddress(cleanTriple)) {
      return {
        ok: false,
        tripleEmail: cleanTriple,
        fourthEmail: cleanFourth,
        error: 'Please enter a valid Triple Verification Gmail address.'
      };
    }
    const tripleDomain = cleanTriple.split('@')[1] || '';
    if (DISPOSABLE_OR_TEST_DOMAINS.has(tripleDomain)) {
      return {
        ok: false,
        tripleEmail: cleanTriple,
        fourthEmail: cleanFourth,
        error: 'Temporary or test email domains cannot be used for Admin Triple Verification.'
      };
    }
  }

  if (cleanFourth) {
    if (!validateEmailAddress(cleanFourth)) {
      return {
        ok: false,
        tripleEmail: cleanTriple,
        fourthEmail: cleanFourth,
        error: 'Please enter a valid Fourth Verification Gmail address.'
      };
    }
    const fourthDomain = cleanFourth.split('@')[1] || '';
    if (DISPOSABLE_OR_TEST_DOMAINS.has(fourthDomain)) {
      return {
        ok: false,
        tripleEmail: cleanTriple,
        fourthEmail: cleanFourth,
        error: 'Temporary or test email domains cannot be used for Admin Fourth Verification.'
      };
    }
    if (cleanFourth === cleanTriple) {
      return {
        ok: false,
        tripleEmail: cleanTriple,
        fourthEmail: cleanFourth,
        error: 'Fourth Verification Gmail must be a different Gmail address from your Triple Verification Gmail.'
      };
    }
  }

  return {
    ok: true,
    tripleEmail: cleanTriple,
    fourthEmail: cleanFourth
  };
}

export type AdminVerificationNextStep =
  | 'two_step'
  | 'triple_gmail_otp'
  | 'fourth_gmail_otp'
  | 'complete';

/**
 * Determine the next required verification gate for Admin sign-in after primary password passes:
 * 1. Primary Password (already checked)
 * 2. Two-Step Verification Password (if enabled)
 * 3. Triple Verification Gmail + OTP (if configured)
 * 4. Fourth Verification Another Gmail + OTP (if configured)
 */
export function resolveAdminNextVerificationStep(state: {
  twoStepEnabled?: boolean;
  twoStepSatisfied?: boolean;
  tripleVerificationEmail?: string | null;
  tripleSatisfied?: boolean;
  fourthVerificationEmail?: string | null;
  fourthSatisfied?: boolean;
}): AdminVerificationNextStep {
  if (state.twoStepEnabled && !state.twoStepSatisfied) {
    return 'two_step';
  }
  if (String(state.tripleVerificationEmail || '').trim() && !state.tripleSatisfied) {
    return 'triple_gmail_otp';
  }
  if (String(state.fourthVerificationEmail || '').trim() && !state.fourthSatisfied) {
    return 'fourth_gmail_otp';
  }
  return 'complete';
}

export const DEFAULT_BANNER_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 400'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%23111827'/%3E%3Cstop offset='50%25' stop-color='%231e293b'/%3E%3Cstop offset='100%25' stop-color='%230f172a'/%3E%3C/linearGradient%3E%3CradialGradient id='r' cx='0.8' cy='0.2' r='0.6'%3E%3Cstop offset='0%25' stop-color='%232563eb' stop-opacity='0.25'/%3E%3Cstop offset='100%25' stop-color='%230f172a' stop-opacity='0'/%3E%3C/radialGradient%3E%3C/defs%3E%3Crect width='1200' height='400' fill='url(%23g)'/%3E%3Crect width='1200' height='400' fill='url(%23r)'/%3E%3C/svg%3E";

export const DEFAULT_AUDIO_COVER_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 240'%3E%3Cdefs%3E%3ClinearGradient id='m' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%231e293b'/%3E%3Cstop offset='100%25' stop-color='%230f172a'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='240' height='240' rx='36' fill='url(%23m)'/%3E%3Ccircle cx='120' cy='120' r='54' fill='none' stroke='%2338bdf8' stroke-width='8' opacity='0.65'/%3E%3Cpath d='M110 88v52.2a16 16 0 1 1-10-14.8V96l44-10v44.2a16 16 0 1 1-10-14.8V82l-24 6z' fill='%23f8fafc'/%3E%3C/svg%3E";

export interface ContentViewerEntry {
  viewerId: string;
  viewerName: string;
  viewerUsername: string;
  viewerAvatar: string;
  viewedAt: number;
  durationSeconds?: number;
  viewCount?: number;
}

/**
 * Record or increment a viewer's watch entry for a Post, Reel, or Story.
 * Excludes self-views (viewerId === authorId) and accumulates repeat watch counts + duration.
 */
export function upsertContentViewerRecord<T extends ContentViewerEntry>(
  viewers: T[] | undefined,
  viewerInput: {
    viewerId?: string | null;
    viewerName?: string | null;
    viewerUsername?: string | null;
    viewerAvatar?: string | null;
    durationSeconds?: number;
    defaultAvatar?: string;
  },
  authorId: string,
  options: { defaultDuration?: number; now?: number } = {}
): { viewers: T[]; changed: boolean } {
  const list = Array.isArray(viewers) ? viewers.map(v => ({ ...v })) : [];
  const cleanViewerId = String(viewerInput?.viewerId || '').trim();
  if (!cleanViewerId || cleanViewerId === authorId) {
    return { viewers: list, changed: false };
  }

  const now = options.now ?? Date.now();
  const addedDuration = Math.max(1, Math.round(Number(viewerInput?.durationSeconds) || options.defaultDuration || 4));
  const existingIdx = list.findIndex(v => v.viewerId === cleanViewerId);

  if (existingIdx >= 0) {
    const existing = list[existingIdx];
    list[existingIdx] = {
      ...existing,
      viewCount: (existing.viewCount || 1) + 1,
      durationSeconds: (existing.durationSeconds || 0) + addedDuration,
      viewedAt: now,
      ...(viewerInput?.viewerName ? { viewerName: String(viewerInput.viewerName) } : {}),
      ...(viewerInput?.viewerUsername ? { viewerUsername: String(viewerInput.viewerUsername) } : {}),
      ...(viewerInput?.viewerAvatar ? { viewerAvatar: String(viewerInput.viewerAvatar) } : {})
    };
    return { viewers: list, changed: true };
  }

  list.push({
    viewerId: cleanViewerId,
    viewerName: String(viewerInput?.viewerName || 'NOVA Member'),
    viewerUsername: String(viewerInput?.viewerUsername || 'member'),
    viewerAvatar: String(viewerInput?.viewerAvatar || viewerInput?.defaultAvatar || ''),
    viewedAt: now,
    durationSeconds: addedDuration,
    viewCount: 1
  } as T);

  return { viewers: list, changed: true };
}

/**
 * Extract an 11-character YouTube video ID from any standard YouTube URL or raw video ID.
 */
export function extractYouTubeVideoId(input?: string | null): string | null {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

  const patterns = [
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/|youtube\.com\/live\/)([A-Za-z0-9_-]{11})/i,
    /[?&]v=([A-Za-z0-9_-]{11})/i
  ];
  for (const re of patterns) {
    const match = raw.match(re);
    if (match && match[1]) return match[1];
  }
  return null;
}

/**
 * Parse video entries cleanly out of YouTube search HTML (`ytInitialData`).
 */
export function parseYouTubeSearchHtml(html: string, limit = 24): Array<{
  videoId: string;
  title: string;
  channel: string;
  channelId?: string;
  channelUrl?: string;
  viewCountText: string;
  publishedTimeText: string;
  lengthText: string;
  thumb: string;
  isShort?: boolean;
}> {
  if (!html || typeof html !== 'string') return [];
  const match =
    html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) ||
    html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
  if (!match || !match[1]) return [];

  let data: any;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return [];
  }

  const results: Array<{
    videoId: string;
    title: string;
    channel: string;
    channelId?: string;
    channelUrl?: string;
    viewCountText: string;
    publishedTimeText: string;
    lengthText: string;
    thumb: string;
    isShort?: boolean;
  }> = [];
  const seen = new Set<string>();

  const readText = (node: any): string => {
    if (!node) return '';
    if (typeof node.simpleText === 'string') return node.simpleText;
    if (typeof node.content === 'string') return node.content;
    if (Array.isArray(node.runs)) {
      return node.runs.map((r: any) => String(r?.text || '')).join('').trim();
    }
    return '';
  };

  const walk = (obj: any) => {
    if (!obj || typeof obj !== 'object' || results.length >= limit) return;
    if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
      const v = obj.videoRenderer;
      const vid = String(v.videoId || '').trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
        seen.add(vid);
        const navUrl = String(v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '');
        const lengthText = readText(v.lengthText) || 'Video';
        const isShort = navUrl.includes('/shorts/') || /^shorts$/i.test(lengthText);
        const title = readText(v.title) || 'YouTube Video';
        const channel = readText(v.ownerText) || readText(v.longBylineText) || 'YouTube Creator';
        const ownerBrowse =
          v.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint ||
          v.longBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint ||
          v.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.navigationEndpoint?.browseEndpoint;
        const channelId = String(ownerBrowse?.browseId || '').trim() || undefined;
        const rawChanPath = String(
          ownerBrowse?.canonicalBaseUrl ||
            v.ownerText?.runs?.[0]?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url ||
            ''
        ).trim();
        const channelUrl = rawChanPath
          ? rawChanPath.startsWith('http')
            ? rawChanPath
            : `https://www.youtube.com${rawChanPath.startsWith('/') ? '' : '/'}${rawChanPath}`
          : undefined;
        const viewCountText = readText(v.shortViewCountText) || readText(v.viewCountText) || 'YouTube';
        const publishedTimeText = readText(v.publishedTimeText) || 'Trending';
        const thumbs = Array.isArray(v.thumbnail?.thumbnails) ? v.thumbnail.thumbnails : [];
        const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        results.push({
          videoId: vid,
          title,
          channel,
          ...(channelId ? { channelId } : {}),
          ...(channelUrl ? { channelUrl } : {}),
          viewCountText,
          publishedTimeText,
          lengthText,
          thumb: bestThumb,
          ...(isShort ? { isShort: true } : {})
        });
      }
      return;
    }

    if (obj.reelItemRenderer && typeof obj.reelItemRenderer === 'object') {
      const r = obj.reelItemRenderer;
      const vid = String(r.videoId || r.navigationEndpoint?.reelWatchEndpoint?.videoId || '').trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
        seen.add(vid);
        const thumbs = Array.isArray(r.thumbnail?.thumbnails) ? r.thumbnail.thumbnails : [];
        const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        results.push({
          videoId: vid,
          title: readText(r.headline) || 'YouTube Short',
          channel: 'Shorts Creator',
          viewCountText: readText(r.viewCountText) || 'Shorts',
          publishedTimeText: 'Short',
          lengthText: 'Shorts',
          thumb: bestThumb,
          isShort: true
        });
      }
      return;
    }

    if (obj.shortsLockupViewModel && typeof obj.shortsLockupViewModel === 'object') {
      const s = obj.shortsLockupViewModel;
      const tapUrl = String(s.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata?.url || '');
      const vidMatch = tapUrl.match(/\/shorts\/([A-Za-z0-9_-]{11})/);
      const vid = String(
        s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || (vidMatch ? vidMatch[1] : '')
      ).trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
        seen.add(vid);
        const sources = Array.isArray(s.thumbnail?.sources) ? s.thumbnail.sources : [];
        const bestThumb = sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        results.push({
          videoId: vid,
          title: readText(s.overlayMetadata?.primaryText) || 'YouTube Short',
          channel: 'YouTube Shorts',
          viewCountText: readText(s.overlayMetadata?.secondaryText) || 'Shorts',
          publishedTimeText: 'Short',
          lengthText: 'Shorts',
          thumb: bestThumb,
          isShort: true
        });
      }
      return;
    }

    if (Array.isArray(obj)) {
      for (const item of obj) walk(item);
      return;
    }
    for (const key of Object.keys(obj)) {
      walk(obj[key]);
    }
  };

  walk(data);
  return results;
}

/**
 * Build a shareable phone deep-link URL for a Reel or Post so any user opening NOVA jumps directly to it.
 */
export function buildShareableContentUrl(
  origin: string | null | undefined,
  type: 'reel' | 'post' | 'story',
  id: string,
  sharedOrigin: string = SHARED_PUBLIC_APP_URL
): string {
  const baseUrl = resolvePublicPhoneAppUrl(origin, sharedOrigin);
  const cleanId = encodeURIComponent(String(id || '').trim());
  return `${baseUrl}/?${type}=${cleanId}`;
}

/**
 * Enforce Public-only share link policy:
 * - Public creator (!authorIsPrivate): any authenticated or link visitor can open & view.
 * - Private creator (authorIsPrivate): ONLY author, approved followers, or admin can view; outsiders are blocked.
 */
export function canAccessSharedContent(params: {
  authorIsPrivate?: boolean;
  authorId: string;
  authorFollowers?: string[];
  viewerUid?: string | null;
  viewerRole?: string | null;
}): { allowed: boolean; reason?: string } {
  const { authorIsPrivate, authorId, authorFollowers = [], viewerUid, viewerRole } = params;
  if (!authorIsPrivate) {
    return { allowed: true };
  }
  if (viewerRole === 'admin') {
    return { allowed: true };
  }
  if (viewerUid && (viewerUid === authorId || authorFollowers.includes(viewerUid))) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: 'This creator account is private. Only public accounts or approved followers can open shared links.'
  };
}

/**
 * Detect whether a raw API response body is an HTML page (404/502/SPA fallback) instead of JSON.
 */
export function isLikelyHtmlResponse(text?: string | null): boolean {
  const trimmed = String(text || '').trim().toLowerCase();
  return trimmed.startsWith('<') || trimmed.startsWith('<!doctype');
}

/**
 * Normalize phone number string down to clean digits (preserving country code if present).
 */
export function normalizePhoneDigits(phone?: string | null): string {
  return String(phone || '').replace(/\D+/g, '');
}

/**
 * Build direct WhatsApp native app protocol URI (`whatsapp://send?...`) plus clean web fallback (`https://wa.me/...`).
 * Prepends India +91 automatically for bare 10-digit mobile numbers so users can enter local numbers seamlessly.
 */
export function buildWhatsAppDirectUrls(
  phone?: string | null,
  text?: string
): { nativeUrl: string; webUrl: string } {
  let digits = normalizePhoneDigits(phone).replace(/^0+/, '');
  if (!digits) return { nativeUrl: '', webUrl: '' };
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  const encodedText = text && text.trim() ? encodeURIComponent(text.trim()) : '';
  const nativeUrl = encodedText
    ? `whatsapp://send?phone=${digits}&text=${encodedText}`
    : `whatsapp://send?phone=${digits}`;
  const webUrl = encodedText
    ? `https://wa.me/${digits}?text=${encodedText}`
    : `https://wa.me/${digits}`;
  return { nativeUrl, webUrl };
}

export function buildWhatsAppChatUrl(phone?: string | null, text?: string): string {
  return buildWhatsAppDirectUrls(phone, text).webUrl;
}

/**
 * Strictly enforce that only the content uploader can inspect who viewed their post, reel, or story.
 * Public view counts remain visible to everyone, while viewer identities are uploader-only.
 */
export function canViewViewerIdentities(ownerId?: string | null, viewerUid?: string | null): boolean {
  return Boolean(ownerId && viewerUid && String(ownerId) === String(viewerUid));
}

/**
 * Strictly enforce that only the content uploader can see download records and downloader identities.
 */
export function canViewDownloadsList(ownerId?: string | null, viewerUid?: string | null): boolean {
  return Boolean(ownerId && viewerUid && String(ownerId) === String(viewerUid));
}

/**
 * Outgoing call shows 'Ringing...' ONLY when the callee is genuinely online or has sent a ringing ack;
 * otherwise it shows 'Calling...'.
 */
export function resolveOutgoingCallStatus(params: {
  connected?: boolean;
  calleeAccepted?: boolean;
  ringingAck?: boolean;
  calleeOnline?: boolean;
}): 'Connected' | 'Connecting...' | 'Ringing...' | 'Calling...' {
  if (params.connected) return 'Connected';
  if (params.calleeAccepted) return 'Connecting...';
  if (params.ringingAck || params.calleeOnline) return 'Ringing...';
  return 'Calling...';
}

/**
 * Format a Voice/Video call event notification stored in chat messages.
 */
export function formatCallLogMessageText(params: {
  callType: 'voice' | 'video';
  outcome: 'answered' | 'missed' | 'declined';
  durationSeconds?: number;
}): string {
  const icon = params.callType === 'video' ? '📹' : '📞';
  const label = params.callType === 'video' ? 'Video Call' : 'Voice Call';
  if (params.outcome === 'answered') {
    const secs = Math.max(0, Math.floor(params.durationSeconds || 0));
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    const formatted = `${mins}:${String(rem).padStart(2, '0')}`;
    return `${icon} ${label} — Answered (${formatted})`;
  }
  if (params.outcome === 'declined') {
    return `${icon} ${label} — Declined`;
  }
  return `${icon} ${label} — No Answer`;
}

/**
 * Symmetric block check: returns true if either user has blocked the other.
 */
export function isBlockedBetween(
  userA?: { uid?: string | null; blockedUsers?: string[] | null } | null,
  userB?: { uid?: string | null; blockedUsers?: string[] | null } | null
): boolean {
  const uidA = String(userA?.uid || '').trim();
  const uidB = String(userB?.uid || '').trim();
  if (!uidA || !uidB || uidA === uidB) return false;
  if (Array.isArray(userA?.blockedUsers) && userA!.blockedUsers!.includes(uidB)) {
    return true;
  }
  if (Array.isArray(userB?.blockedUsers) && userB!.blockedUsers!.includes(uidA)) {
    return true;
  }
  return false;
}

/**
 * Filter Posts, Reels, or Stories so content from blocked accounts (in either direction) is hidden.
 */
export function filterBlockedItemsForViewer<T>(
  items: T[],
  viewer?: { uid?: string | null; blockedUsers?: string[] | null } | null,
  getAuthorId: (item: T) => string = (item: any) => String(item?.authorId || ''),
  authorsBlockedViewerIds: Set<string> | string[] = []
): T[] {
  const viewerUid = String(viewer?.uid || '').trim();
  const blockedByMe = new Set(Array.isArray(viewer?.blockedUsers) ? viewer!.blockedUsers! : []);
  const blockedMe = Array.isArray(authorsBlockedViewerIds)
    ? new Set(authorsBlockedViewerIds)
    : authorsBlockedViewerIds;

  return (items || []).filter((item) => {
    const authorId = getAuthorId(item);
    if (!authorId || authorId === viewerUid) return true;
    if (blockedByMe.has(authorId)) return false;
    if (blockedMe.has(authorId)) return false;
    return true;
  });
}

export type DownloadPermissionState = 'owner' | 'approved' | 'pending' | 'declined' | 'none';

/**
 * Resolve current user's download permission state for a Story, Post, or Reel.
 */
export function resolveDownloadPermissionState(params: {
  contentType: 'post' | 'reel' | 'story';
  contentId: string;
  ownerId: string;
  viewerUid?: string | null;
  requests?: Array<{
    contentType: string;
    contentId: string;
    requesterId: string;
    status: string;
    updatedAt?: number;
    createdAt?: number;
  }>;
}): DownloadPermissionState {
  const { contentType, contentId, ownerId, viewerUid, requests = [] } = params;
  if (!viewerUid) return 'none';
  if (viewerUid === ownerId) return 'owner';

  const matching = requests
    .filter(
      (r) =>
        r.contentType === contentType &&
        r.contentId === contentId &&
        r.requesterId === viewerUid
    )
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

  if (matching.length === 0) return 'none';
  const latest = matching[0].status;
  if (latest === 'approved') return 'approved';
  if (latest === 'pending') return 'pending';
  if (latest === 'declined') return 'declined';
  return 'none';
}

/**
 * Recent searches pure helpers (supports permanent removal of individual entries or clearing all)
 */
export function upsertRecentQuery(list: string[], query: string, maxItems = 12): string[] {
  const clean = String(query || '').trim();
  if (!clean) return Array.isArray(list) ? list.slice(0, maxItems) : [];
  const lower = clean.toLowerCase();
  const filtered = (Array.isArray(list) ? list : []).filter(
    (item) => String(item || '').trim().toLowerCase() !== lower
  );
  return [clean, ...filtered].slice(0, maxItems);
}

export function removeRecentQuery(list: string[], query: string): string[] {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return Array.isArray(list) ? list : [];
  return (Array.isArray(list) ? list : []).filter(
    (item) => String(item || '').trim().toLowerCase() !== clean
  );
}

export function clearRecentQueries(): string[] {
  return [];
}

export interface RecentPersonRecord {
  uid: string;
  fullName: string;
  username: string;
  avatar: string;
}

export function upsertRecentPerson<T extends { uid: string }>(
  list: T[],
  person: T,
  maxItems = 10
): T[] {
  if (!person?.uid) return Array.isArray(list) ? list.slice(0, maxItems) : [];
  const filtered = (Array.isArray(list) ? list : []).filter((p) => p.uid !== person.uid);
  return [person, ...filtered].slice(0, maxItems);
}

export function removeRecentPerson<T extends { uid: string }>(list: T[], uid: string): T[] {
  if (!uid) return Array.isArray(list) ? list : [];
  return (Array.isArray(list) ? list : []).filter((p) => p.uid !== uid);
}

/**
 * Clamp and normalize Watch video speed strictly between 0.0x and 4.0x.
 * Returns both requested speed (UI 0.0x - 4.0x) and safe YT IFrame API rate (0.25x - 2.0x),
 * along with shouldPause when speed is near 0.0x.
 */
export function clampWatchPlaybackSpeed(rate: number): {
  requestedRate: number;
  ytApiRate: number;
  shouldPause: boolean;
} {
  const numeric = typeof rate === 'number' && Number.isFinite(rate) ? rate : 1;
  const clamped = Math.min(4.0, Math.max(0.0, Math.round(numeric * 100) / 100));
  if (clamped <= 0.01) {
    return { requestedRate: 0, ytApiRate: 0.25, shouldPause: true };
  }
  const ytApiRate = Math.min(2.0, Math.max(0.25, clamped));
  return {
    requestedRate: clamped,
    ytApiRate,
    shouldPause: false
  };
}

export type SearchAuditCategory = 'web' | 'ai' | 'youtube' | 'explore' | 'users' | 'ai_chat';

export interface WebSearchAuditEntry {
  id: string;
  uid: string;
  username: string;
  fullName: string;
  avatar: string;
  query: string;
  mode: SearchAuditCategory;
  searchedAt: number;
}

const VALID_AUDIT_MODES = new Set<SearchAuditCategory>([
  'web',
  'ai',
  'youtube',
  'explore',
  'users',
  'ai_chat'
]);

export function createWebSearchAuditEntry(params: {
  uid: string;
  username?: string;
  fullName?: string;
  avatar?: string;
  query: string;
  mode?: SearchAuditCategory | string;
  searchedAt?: number;
}): WebSearchAuditEntry | null {
  const query = String(params.query || '').trim();
  const uid = String(params.uid || '').trim();
  if (!query || !uid) return null;
  const searchedAt = params.searchedAt || Date.now();
  const rawMode = String(params.mode || 'web').trim().toLowerCase() as SearchAuditCategory;
  const mode: SearchAuditCategory = VALID_AUDIT_MODES.has(rawMode) ? rawMode : 'web';
  return {
    id: `wlog_${searchedAt}_${Math.random().toString(36).substring(2, 7)}`,
    uid,
    username: String(params.username || 'member').trim(),
    fullName: String(params.fullName || 'NOVA Member').trim(),
    avatar: String(params.avatar || ''),
    query,
    mode,
    searchedAt
  };
}

export function filterWebSearchAuditLogs<
  T extends { username?: string; fullName?: string; query?: string; mode?: string }
>(
  logs: T[],
  filterText: string,
  modeFilter: 'all' | SearchAuditCategory = 'all'
): T[] {
  const q = String(filterText || '').trim().toLowerCase();
  return (logs || []).filter((entry) => {
    if (modeFilter !== 'all' && entry.mode !== modeFilter) return false;
    if (!q) return true;
    return (
      String(entry.query || '').toLowerCase().includes(q) ||
      String(entry.username || '').toLowerCase().includes(q) ||
      String(entry.fullName || '').toLowerCase().includes(q) ||
      String(entry.mode || '').toLowerCase().includes(q)
    );
  });
}

export function extractGroundingWebSources(
  groundingChunks: any[] | undefined | null
): Array<{ title: string; uri: string }> {
  if (!Array.isArray(groundingChunks)) return [];
  const seen = new Set<string>();
  const sources: Array<{ title: string; uri: string }> = [];
  for (const chunk of groundingChunks) {
    const uri = String(chunk?.web?.uri || '').trim();
    if (!uri || !/^https?:\/\//i.test(uri)) continue;
    if (seen.has(uri)) continue;
    seen.add(uri);
    const title = String(chunk?.web?.title || '').trim() || uri.replace(/^https?:\/\//i, '').split('/')[0];
    sources.push({ title, uri });
  }
  return sources;
}

export function isPublicWebUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::' ||
      host === '::1' ||
      host.startsWith('::ffff:') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa') ||
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      (!host.includes('.') && !host.includes(':')) ||
      /^(0x[0-9a-f]+|\d+)$/i.test(host) ||
      /^0\./.test(host) ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^192\.0\.(0|2)\./.test(host) ||
      /^198\.(1[89]|51\.100)\./.test(host) ||
      /^203\.0\.113\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^(22[4-9]|23\d|24\d|25[0-5])\./.test(host) ||
      /^(fc|fd)[0-9a-f]{2}:/i.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      /^ff[0-9a-f]{2}:/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export interface ReadableWebSection {
  type: 'heading' | 'paragraph';
  text: string;
}

export interface ReadableWebLink {
  title: string;
  url: string;
}

export interface ReadableWebDocument {
  url: string;
  title: string;
  siteName: string;
  description: string;
  image?: string;
  sections: ReadableWebSection[];
  links: ReadableWebLink[];
}

export function parseReadableHtmlDocument(html: string, baseUrl: string): ReadableWebDocument {
  const sourceHtml = String(html || '');
  let hostname = '';
  try {
    hostname = new URL(baseUrl).hostname.replace(/^www\./, '');
  } catch {
    hostname = 'Web Page';
  }

  const withoutScripts = sourceHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');

  const strip = (s: string) =>
    decodeHtmlEntities(String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

  const titleMatch = withoutScripts.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitleMatch =
    withoutScripts.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    withoutScripts.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const descMatch =
    withoutScripts.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
    withoutScripts.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const siteMatch = withoutScripts.match(
    /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i
  );
  const imgMatch = withoutScripts.match(
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i
  );

  const title = strip(ogTitleMatch?.[1] || titleMatch?.[1] || hostname) || hostname;
  const description = strip(descMatch?.[1] || '');
  const siteName = strip(siteMatch?.[1] || hostname) || hostname;

  let image: string | undefined;
  if (imgMatch?.[1]) {
    try {
      image = new URL(imgMatch[1], baseUrl).toString();
    } catch {}
  }

  const sections: ReadableWebSection[] = [];
  const seenText = new Set<string>();
  const blockRegex = /<(h1|h2|h3|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(withoutScripts)) !== null && sections.length < 40) {
    const tag = match[1].toLowerCase();
    const cleanText = strip(match[2]);
    if (!cleanText) continue;
    const isHeading = tag === 'h1' || tag === 'h2' || tag === 'h3';
    if (!isHeading && cleanText.length < 28) continue;
    if (isHeading && cleanText.length < 3) continue;
    const key = cleanText.toLowerCase();
    if (seenText.has(key)) continue;
    seenText.add(key);
    sections.push({
      type: isHeading ? 'heading' : 'paragraph',
      text: cleanText
    });
  }

  const links: ReadableWebLink[] = [];
  const seenLinks = new Set<string>();
  const linkRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((match = linkRegex.exec(withoutScripts)) !== null && links.length < 18) {
    const rawHref = String(match[1] || '').trim();
    const text = strip(match[2]);
    if (!rawHref || !text || text.length < 4 || text.length > 100) continue;
    if (/^(javascript:|mailto:|tel:)/i.test(rawHref)) continue;
    try {
      const resolved = new URL(rawHref, baseUrl).toString();
      if (!isPublicWebUrl(resolved)) continue;
      if (resolved === baseUrl || seenLinks.has(resolved)) continue;
      seenLinks.add(resolved);
      links.push({ title: text, url: resolved });
    } catch {}
  }

  return {
    url: baseUrl,
    title,
    siteName,
    description,
    image,
    sections,
    links
  };
}

export interface NormalizedAttachedSong {
  id?: string;
  title: string;
  artist?: string;
  genre?: string;
  url: string;
  cover?: string;
  coverUrl?: string;
  startTime: number;
  snippetStart: number;
  snippetEnd: number;
  duration: number;
  totalDuration: number;
  isFullSong: boolean;
}

export function normalizeAttachedSongPayload(
  rawSong: any,
  fallbackDurationSec?: number
): NormalizedAttachedSong | null {
  if (!rawSong || typeof rawSong !== 'object' || !String(rawSong.url || rawSong.title || '').trim()) {
    return null;
  }

  const rawTotal = Number(rawSong.totalDuration);
  const rawDur = Number(rawSong.duration);
  const rawStart = Math.max(0, Math.floor(Number(rawSong.snippetStart ?? rawSong.startTime ?? 0) || 0));
  const rawEnd = Math.floor(Number(rawSong.snippetEnd ?? 0) || 0);

  const inferredTotal =
    Number.isFinite(rawTotal) && rawTotal >= 5
      ? Math.min(1800, Math.floor(rawTotal))
      : Number.isFinite(rawDur) && rawDur >= 5
      ? Math.min(1800, Math.floor(rawDur))
      : Math.max(15, Math.min(1800, Math.floor(Number(fallbackDurationSec) || 180)));

  const requestedDur =
    Number.isFinite(rawDur) && rawDur >= 5
      ? Math.min(1800, Math.floor(rawDur))
      : rawEnd > rawStart
      ? Math.min(1800, rawEnd - rawStart)
      : Math.max(5, Math.min(1800, Math.floor(Number(fallbackDurationSec) || 15)));

  const explicitFull = Boolean(
    rawSong.isFullSong && (requestedDur >= inferredTotal - 1 || (rawStart === 0 && rawEnd >= inferredTotal - 1))
  );

  if (explicitFull) {
    return {
      ...(rawSong.id ? { id: String(rawSong.id) } : {}),
      title: String(rawSong.title || 'Music Track'),
      ...(rawSong.artist ? { artist: String(rawSong.artist) } : {}),
      ...(rawSong.genre ? { genre: String(rawSong.genre) } : {}),
      url: String(rawSong.url || ''),
      ...(rawSong.cover ? { cover: String(rawSong.cover) } : {}),
      ...(rawSong.coverUrl || rawSong.cover ? { coverUrl: String(rawSong.coverUrl || rawSong.cover) } : {}),
      startTime: 0,
      snippetStart: 0,
      snippetEnd: inferredTotal,
      duration: inferredTotal,
      totalDuration: inferredTotal,
      isFullSong: true
    };
  }

  const clamped = clampAudioSnippetBounds(
    rawStart,
    rawEnd > rawStart ? rawEnd : rawStart + requestedDur,
    Math.max(inferredTotal, rawStart + requestedDur),
    5,
    1800
  );

  const reachedFull = clamped.start === 0 && clamped.duration >= inferredTotal - 1;
  return {
    ...(rawSong.id ? { id: String(rawSong.id) } : {}),
    title: String(rawSong.title || 'Music Track'),
    ...(rawSong.artist ? { artist: String(rawSong.artist) } : {}),
    ...(rawSong.genre ? { genre: String(rawSong.genre) } : {}),
    url: String(rawSong.url || ''),
    ...(rawSong.cover ? { cover: String(rawSong.cover) } : {}),
    ...(rawSong.coverUrl || rawSong.cover ? { coverUrl: String(rawSong.coverUrl || rawSong.cover) } : {}),
    startTime: clamped.start,
    snippetStart: clamped.start,
    snippetEnd: clamped.end,
    duration: clamped.duration,
    totalDuration: Math.max(inferredTotal, clamped.end),
    isFullSong: reachedFull
  };
}

export function formatAttachedSongLabel(song?: {
  duration?: number;
  totalDuration?: number;
  isFullSong?: boolean;
  startTime?: number;
  snippetStart?: number;
  snippetEnd?: number;
} | null): string {
  if (!song) return '';
  const start = Math.max(0, Math.floor(song.snippetStart ?? song.startTime ?? 0));
  const dur = Math.max(5, Math.floor(song.duration || 15));
  const total = Math.max(dur, Math.floor(song.totalDuration || dur));
  const end = Math.min(total, Math.floor(song.snippetEnd ?? start + dur));
  const isFull = Boolean(song.isFullSong && dur >= total - 1);
  if (isFull) {
    return `Full Song (${formatMusicTime(dur)})`;
  }
  return `${formatMusicTime(start)} - ${formatMusicTime(end)} (${dur}s)`;
}

/**
 * Compute hybrid YouTube playback engine plan supporting true 0.0x to 4.0x:
 * - YouTube IFrame API natively supports 0.25x..2.0x.
 * - For >2.0x up to 4.0x, native plays at 2.0x while `extraRatePerSec` drives smooth seek advancement.
 * - For 0.01x..0.24x, native plays at 0.25x with play/pause duty-cycle ratio `activeDutyRatio`.
 */
export function computeWatchHybridSpeedPlan(rate: number): {
  requestedRate: number;
  ytApiRate: number;
  shouldPause: boolean;
  extraRatePerSec: number;
  useDutyCycle: boolean;
  activeDutyRatio: number;
} {
  const base = clampWatchPlaybackSpeed(rate);
  if (base.shouldPause) {
    return {
      ...base,
      extraRatePerSec: 0,
      useDutyCycle: false,
      activeDutyRatio: 0
    };
  }
  if (base.requestedRate > 2.0) {
    const extraRatePerSec = Math.round((base.requestedRate - 2.0) * 100) / 100;
    return {
      ...base,
      ytApiRate: 2.0,
      extraRatePerSec,
      useDutyCycle: false,
      activeDutyRatio: 1
    };
  }
  if (base.requestedRate < 0.25) {
    const ratio = Math.max(0.08, Math.min(1, Math.round((base.requestedRate / 0.25) * 100) / 100));
    return {
      ...base,
      ytApiRate: 0.25,
      extraRatePerSec: 0,
      useDutyCycle: true,
      activeDutyRatio: ratio
    };
  }
  return {
    ...base,
    extraRatePerSec: 0,
    useDutyCycle: false,
    activeDutyRatio: 1
  };
}

export function clampNativeVideoSpeed(rate: number): number {
  const numeric = typeof rate === 'number' && Number.isFinite(rate) ? rate : 1;
  return Math.min(4.0, Math.max(0.25, Math.round(numeric * 100) / 100));
}

export function canModifyComment(params: {
  commentAuthorId?: string;
  postAuthorId?: string;
  viewerUid?: string;
  viewerRole?: string;
}): { canEdit: boolean; canDelete: boolean } {
  const viewer = String(params.viewerUid || '').trim();
  const commentAuthor = String(params.commentAuthorId || '').trim();
  const postAuthor = String(params.postAuthorId || '').trim();
  if (!viewer) return { canEdit: false, canDelete: false };
  const isCommentAuthor = !!commentAuthor && viewer === commentAuthor;
  const isPostAuthor = !!postAuthor && viewer === postAuthor;
  const isAdmin = params.viewerRole === 'admin';
  return {
    canEdit: isCommentAuthor,
    canDelete: isCommentAuthor || isPostAuthor || isAdmin
  };
}

export function extractRunnableHtmlApp(rawText: string): { title: string; html: string } {
  const text = String(rawText || '').trim();
  let code = text;

  const fencedHtml = text.match(/```html\s*([\s\S]*?)```/i) || text.match(/```\s*([\s\S]*?)```/);
  if (fencedHtml?.[1]) {
    code = fencedHtml[1].trim();
  } else {
    const docIdx = text.search(/<!doctype\s+html/i);
    const htmlIdx = text.search(/<html[\s>]/i);
    const startIdx = docIdx >= 0 ? docIdx : htmlIdx;
    if (startIdx >= 0) {
      const endHtml = text.search(/<\/html>/i);
      code = endHtml >= startIdx ? text.slice(startIdx, endHtml + 7).trim() : text.slice(startIdx).trim();
    }
  }

  if (!/<html[\s>]/i.test(code)) {
    code = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>NOVA AI App</title><style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;padding:16px;background:#0f172a;color:#f8fafc;}</style></head><body>${code}</body></html>`;
  }

  const titleMatch = code.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '').replace(/\s+/g, ' ').trim() || 'NOVA AI Web App';
  return { title, html: code };
}

export function normalizeAiImageSvg(rawInput: string): string | null {
  const text = String(rawInput || '').trim();
  const svgMatch = text.match(/<svg[\s\S]*?<\/svg>/i);
  if (!svgMatch) return null;
  let svg = svgMatch[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<foreignObject[^>]*\/>/gi, '')
    .replace(/<(iframe|object|embed|applet|frame|frameset|link|meta|base)[\s\S]*?(<\/\1>|\/?>)/gi, '')
    .replace(/<set\b[^>]*attributeName\s*=\s*(['"])?(xlink:)?href\b[^>]*>/gi, '')
    .replace(/<animate\b[^>]*attributeName\s*=\s*(['"])?(xlink:)?href\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/\s(xlink:)?href\s*=\s*(['"])\s*(javascript:|vbscript:|data:text\/html|https?:\/\/|\/\/)[\s\S]*?\2/gi, '')
    .replace(/javascript:/gi, '');
  if (!/xmlns=/.test(svg)) {
    svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

/**
 * Buffer-safe turbo cadence planner for >2.0x YouTube Watch playback.
 * Prevents the player from stalling on a single frame by:
 * 1) Never seeking when playerState !== 1 (buffering/paused/ended)
 * 2) Enforcing a real-time playback window (>= 1250ms) between jumps
 * 3) Ensuring time genuinely moved forward after the previous seek (or safety timeout)
 */
export function computeTurboSeekStep(params: {
  playerState: number;
  extraRatePerSec: number;
  nowMs: number;
  lastSeekAtMs: number;
  lastSeekTargetSec: number;
  currentVideoTimeSec: number;
  videoDurationSec?: number;
  minIntervalMs?: number;
  recoveryTimeoutMs?: number;
}): { shouldSeek: boolean; targetSec: number } {
  const {
    playerState,
    extraRatePerSec,
    nowMs,
    lastSeekAtMs,
    lastSeekTargetSec,
    currentVideoTimeSec,
    videoDurationSec,
    minIntervalMs = 1250,
    recoveryTimeoutMs = 2600
  } = params;

  if (playerState !== 1 || extraRatePerSec <= 0) {
    return { shouldSeek: false, targetSec: currentVideoTimeSec };
  }

  const elapsedMs = Math.max(0, nowMs - lastSeekAtMs);
  if (lastSeekAtMs > 0 && elapsedMs < minIntervalMs) {
    return { shouldSeek: false, targetSec: currentVideoTimeSec };
  }

  // Wait until YouTube actually resumed playing past the previous seek (unless recovery timeout exceeded)
  const hasMovedPastLastSeek =
    lastSeekTargetSec <= 0 ||
    currentVideoTimeSec >= lastSeekTargetSec + 0.35 ||
    elapsedMs >= recoveryTimeoutMs;
  if (!hasMovedPastLastSeek) {
    return { shouldSeek: false, targetSec: currentVideoTimeSec };
  }

  const effectiveWindowSec = lastSeekAtMs > 0 ? Math.min(2.2, elapsedMs / 1000) : 1.25;
  let nextSec = Math.max(0, currentVideoTimeSec + extraRatePerSec * effectiveWindowSec);
  if (typeof videoDurationSec === 'number' && Number.isFinite(videoDurationSec) && videoDurationSec > 2) {
    nextSec = Math.min(nextSec, Math.max(0, videoDurationSec - 0.5));
  }
  return {
    shouldSeek: true,
    targetSec: Math.round(nextSec * 100) / 100
  };
}

/**
 * Wall-clock drift-anchored smooth micro-step engine for >2.0x to 4.0x YouTube Watch playback.
 * Eliminates double-counting skips and multi-second jumps by:
 * 1) Measuring exact drift against real elapsed wall clock * requestedRate
 * 2) Bounding every micro-hop (<= maxSingleHopSec)
 * 3) Skipping seeks when keyframe already caught up (drift < minDriftSec)
 * 4) Re-anchoring seamlessly after buffering stalls, pauses, or manual scrubs
 */
export function computeDriftAnchoredTurboStep(params: {
  playerState: number;
  requestedRate: number;
  nowMs: number;
  anchorWallMs: number;
  anchorVideoSec: number;
  currentVideoTimeSec: number;
  lastSeekAtMs: number;
  bufferCooldownUntilMs?: number;
  videoDurationSec?: number;
  minIntervalMs?: number;
  minDriftSec?: number;
  maxSingleHopSec?: number;
  maxDriftBeforeReanchorSec?: number;
}): {
  shouldSeek: boolean;
  shouldReanchor: boolean;
  targetSec: number;
  expectedSec: number;
  driftSec: number;
} {
  const {
    playerState,
    requestedRate,
    nowMs,
    anchorWallMs,
    anchorVideoSec,
    currentVideoTimeSec,
    lastSeekAtMs,
    bufferCooldownUntilMs = 0,
    videoDurationSec,
    minIntervalMs = 520,
    minDriftSec = 0.55,
    maxSingleHopSec = 1.35,
    maxDriftBeforeReanchorSec = 6.0
  } = params;

  const safeCurrent = Math.max(0, Number.isFinite(currentVideoTimeSec) ? currentVideoTimeSec : 0);

  if (playerState !== 1 || requestedRate <= 2.0) {
    return {
      shouldSeek: false,
      shouldReanchor: false,
      targetSec: safeCurrent,
      expectedSec: safeCurrent,
      driftSec: 0
    };
  }

  if (anchorWallMs <= 0 || nowMs < bufferCooldownUntilMs) {
    return {
      shouldSeek: false,
      shouldReanchor: true,
      targetSec: safeCurrent,
      expectedSec: safeCurrent,
      driftSec: 0
    };
  }

  const elapsedSec = Math.max(0, (nowMs - anchorWallMs) / 1000);
  const expectedSec = Math.max(0, anchorVideoSec + elapsedSec * requestedRate);
  const driftSec = expectedSec - safeCurrent;

  if (Math.abs(driftSec) > maxDriftBeforeReanchorSec) {
    return {
      shouldSeek: false,
      shouldReanchor: true,
      targetSec: safeCurrent,
      expectedSec: safeCurrent,
      driftSec: Math.round(driftSec * 100) / 100
    };
  }

  if (lastSeekAtMs > 0 && nowMs - lastSeekAtMs < minIntervalMs) {
    return {
      shouldSeek: false,
      shouldReanchor: false,
      targetSec: safeCurrent,
      expectedSec: Math.round(expectedSec * 100) / 100,
      driftSec: Math.round(driftSec * 100) / 100
    };
  }

  if (driftSec < minDriftSec) {
    return {
      shouldSeek: false,
      shouldReanchor: false,
      targetSec: safeCurrent,
      expectedSec: Math.round(expectedSec * 100) / 100,
      driftSec: Math.round(driftSec * 100) / 100
    };
  }

  let nextSec = Math.min(expectedSec, safeCurrent + maxSingleHopSec);
  if (typeof videoDurationSec === 'number' && Number.isFinite(videoDurationSec) && videoDurationSec > 2) {
    nextSec = Math.min(nextSec, Math.max(0, videoDurationSec - 0.5));
  }

  if (nextSec <= safeCurrent + 0.15) {
    return {
      shouldSeek: false,
      shouldReanchor: false,
      targetSec: safeCurrent,
      expectedSec: Math.round(expectedSec * 100) / 100,
      driftSec: Math.round(driftSec * 100) / 100
    };
  }

  return {
    shouldSeek: true,
    shouldReanchor: false,
    targetSec: Math.round(nextSec * 100) / 100,
    expectedSec: Math.round(expectedSec * 100) / 100,
    driftSec: Math.round(driftSec * 100) / 100
  };
}

/**
 * DASH read-ahead seek cadence for smooth >2.0x YouTube playback without MSE decoder stalls.
 * Hops stay within YouTube's pre-buffered forward window (2.2s–2.8s play bursts) so seeks
 * hit already-downloaded chunks and maintain true 2.5x–4.0x average pace.
 */
export function computeSmoothTurboCadence(requestedRate: number): {
  minIntervalMs: number;
  minDriftSec: number;
  maxSingleHopSec: number;
  seekGuardMs: number;
  settleTimeoutMs: number;
  bufferCooldownMs: number;
  maxDriftBeforeReanchorSec: number;
} {
  const clamped = Math.min(4.0, Math.max(2.0, Number.isFinite(requestedRate) ? requestedRate : 2.0));
  if (clamped <= 2.55) {
    return {
      minIntervalMs: 2800,
      minDriftSec: 1.15,
      maxSingleHopSec: 2.2,
      seekGuardMs: 850,
      settleTimeoutMs: 3600,
      bufferCooldownMs: 900,
      maxDriftBeforeReanchorSec: 14.0
    };
  }
  if (clamped <= 3.25) {
    return {
      minIntervalMs: 2500,
      minDriftSec: 1.8,
      maxSingleHopSec: 3.6,
      seekGuardMs: 850,
      settleTimeoutMs: 3600,
      bufferCooldownMs: 900,
      maxDriftBeforeReanchorSec: 16.0
    };
  }
  return {
    minIntervalMs: 2200,
    minDriftSec: 2.4,
    maxSingleHopSec: 5.5,
    seekGuardMs: 850,
    settleTimeoutMs: 3600,
    bufferCooldownMs: 900,
    maxDriftBeforeReanchorSec: 18.0
  };
}

/**
 * Prevents stacking another seekTo while YouTube is still settling the previous keyframe jump,
 * while tolerating normal 1-2s GOP keyframe snaps when origin progress is already verified.
 */
export function isTurboSeekSettled(params: {
  nowMs: number;
  lastSeekAtMs: number;
  lastSeekTargetSec: number;
  currentVideoTimeSec: number;
  lastSeekOriginSec?: number;
  settleTimeoutMs?: number;
}): boolean {
  const {
    nowMs,
    lastSeekAtMs,
    lastSeekTargetSec,
    currentVideoTimeSec,
    lastSeekOriginSec,
    settleTimeoutMs = 3600
  } = params;
  if (!lastSeekAtMs || lastSeekAtMs <= 0 || lastSeekTargetSec <= 0) return true;
  const elapsedMs = Math.max(0, nowMs - lastSeekAtMs);
  if (elapsedMs >= settleTimeoutMs) return true;
  if (currentVideoTimeSec >= lastSeekTargetSec - 0.35) return true;
  if (
    typeof lastSeekOriginSec === 'number' &&
    Number.isFinite(lastSeekOriginSec) &&
    elapsedMs >= 450 &&
    lastSeekTargetSec > lastSeekOriginSec + 1.0
  ) {
    // Allow keyframe snap up to 2.2s before target as long as playback genuinely jumped past origin
    return (
      currentVideoTimeSec >= lastSeekOriginSec + 0.8 &&
      currentVideoTimeSec >= lastSeekTargetSec - 2.2
    );
  }
  return false;
}

/**
 * Detects when YouTube / Chromium silently resets playbackRate back to 1.0 after leaving/re-entering the app.
 */
export function shouldReapplyWatchNativeRate(params: {
  desiredSpeed: number;
  reportedNativeRate?: number | null;
  isPlaying?: boolean;
}): { shouldApply: boolean; targetNativeRate: number } {
  const plan = computeWatchHybridSpeedPlan(params.desiredSpeed);
  if (plan.shouldPause) {
    return { shouldApply: false, targetNativeRate: 0 };
  }
  const reported = params.reportedNativeRate;
  if (typeof reported === 'number' && Number.isFinite(reported) && reported > 0) {
    if (Math.abs(reported - plan.ytApiRate) > 0.05) {
      return { shouldApply: true, targetNativeRate: plan.ytApiRate };
    }
    return { shouldApply: false, targetNativeRate: plan.ytApiRate };
  }
  return { shouldApply: Boolean(params.isPlaying), targetNativeRate: plan.ytApiRate };
}

/**
 * Detects when HTML5 <video> element playbackRate drifts from the user's selected NOVA Watch speed.
 */
export function shouldEnforceHtml5PlaybackRate(params: {
  desiredSpeed: number;
  currentElementRate?: number | null;
}): { shouldApply: boolean; targetRate: number } {
  const { desiredSpeed, currentElementRate } = params;
  if (!Number.isFinite(desiredSpeed) || desiredSpeed <= 0.01) {
    return { shouldApply: false, targetRate: 1.0 };
  }
  const targetRate = clampNativeVideoSpeed(desiredSpeed);
  if (typeof currentElementRate !== 'number' || !Number.isFinite(currentElementRate)) {
    return { shouldApply: true, targetRate };
  }
  return {
    shouldApply: Math.abs(currentElementRate - targetRate) > 0.05,
    targetRate
  };
}

/**
 * Determines whether NOVA needs to resend the YouTube IFrame API listening handshake
 * or `setPlaybackRate` command because the iframe hasn't connected or hasn't confirmed the target rate yet.
 */
export function shouldSyncYouTubeNativeRate(params: {
  desiredSpeed: number;
  ytConnected: boolean;
  confirmedYtRate: number | null;
  lastSentAtMs: number;
  nowMs: number;
  retryCooldownMs?: number;
}): {
  shouldSendHandshake: boolean;
  shouldSendRate: boolean;
  targetRate: number;
} {
  const plan = computeWatchHybridSpeedPlan(params.desiredSpeed);
  const cooldown = typeof params.retryCooldownMs === 'number' && params.retryCooldownMs >= 200 ? params.retryCooldownMs : 550;
  const elapsed = Math.max(0, params.nowMs - (params.lastSentAtMs || 0));
  const canRetry = params.lastSentAtMs <= 0 || elapsed >= cooldown;

  if (plan.shouldPause) {
    return {
      shouldSendHandshake: !params.ytConnected && canRetry,
      shouldSendRate: false,
      targetRate: 0
    };
  }

  const confirmed = params.confirmedYtRate;
  const isConfirmedMatch =
    typeof confirmed === 'number' && Number.isFinite(confirmed) && confirmed > 0 && Math.abs(confirmed - plan.ytApiRate) <= 0.05;

  if (!params.ytConnected) {
    return {
      shouldSendHandshake: canRetry,
      shouldSendRate: canRetry,
      targetRate: plan.ytApiRate
    };
  }

  if (!isConfirmedMatch) {
    return {
      shouldSendHandshake: false,
      shouldSendRate: canRetry,
      targetRate: plan.ytApiRate
    };
  }

  return {
    shouldSendHandshake: false,
    shouldSendRate: false,
    targetRate: plan.ytApiRate
  };
}

/**
 * Computes transparent speed labels so users immediately understand the difference
 * between YouTube's internal 2x cap and NOVA's 2.5x–4.0x engine or native offline 4x playback.
 */
export function getWatchSpeedHudDisplay(params: {
  requestedSpeed: number;
  useOfflinePlayback: boolean;
  useNativeStream?: boolean;
  isPlaying: boolean;
  confirmedYtRate?: number | null;
}): {
  pillLabel: string;
  detailBadge: string;
  explanationText: string | null;
  isHybridAbove2x: boolean;
  isRateSyncing: boolean;
  ytTargetRate: number;
} {
  const plan = computeWatchHybridSpeedPlan(params.requestedSpeed);
  const speedText = Number.isInteger(plan.requestedRate)
    ? `${plan.requestedRate}`
    : `${Math.round(plan.requestedRate * 100) / 100}`;

  if (plan.shouldPause) {
    return {
      pillLabel: '0x',
      detailBadge: 'Paused',
      explanationText: null,
      isHybridAbove2x: false,
      isRateSyncing: false,
      ytTargetRate: 0
    };
  }

  if (params.useOfflinePlayback) {
    return {
      pillLabel: `${speedText}x · Native`,
      detailBadge: `Native ${speedText}x Smooth`,
      explanationText:
        plan.requestedRate > 2.0
          ? `Playing offline MP4 natively at smooth ${speedText}x audio & video (zero seek lag).`
          : null,
      isHybridAbove2x: false,
      isRateSyncing: false,
      ytTargetRate: plan.requestedRate
    };
  }

  if (params.useNativeStream) {
    return {
      pillLabel: `${speedText}x`,
      detailBadge: `${speedText}x Smooth Native`,
      explanationText: null,
      isHybridAbove2x: false,
      isRateSyncing: false,
      ytTargetRate: plan.requestedRate
    };
  }

  const confirmed = params.confirmedYtRate;
  const hasConfirmed = typeof confirmed === 'number' && Number.isFinite(confirmed) && confirmed > 0;
  const isConfirmedMatch = hasConfirmed && Math.abs(confirmed - plan.ytApiRate) <= 0.05;
  const isRateSyncing = !isConfirmedMatch && (params.isPlaying || hasConfirmed);

  if (plan.extraRatePerSec > 0) {
    return {
      pillLabel: isRateSyncing ? `${speedText}x (Syncing 2x)` : `${speedText}x (YT 2x+Skip)`,
      detailBadge: isRateSyncing
        ? `Locking YouTube 2x...`
        : `YT 2x + Smart Skip = ${speedText}x`,
      explanationText: `YouTube limits online embeds to 2x max. NOVA locks YouTube at 2x and adds smooth smart-skips to reach ${speedText}x — or download offline for lag-free native ${speedText}x audio.`,
      isHybridAbove2x: true,
      isRateSyncing,
      ytTargetRate: plan.ytApiRate
    };
  }

  return {
    pillLabel: `${speedText}x`,
    detailBadge: isRateSyncing ? `Syncing ${plan.ytApiRate}x...` : `${plan.ytApiRate}x Active`,
    explanationText: null,
    isHybridAbove2x: false,
    isRateSyncing,
    ytTargetRate: plan.ytApiRate
  };
}

/**
 * Safe recursive-descent math expression evaluator (supports +, -, *, /, %, ^, parens, sqrt, abs, sin, cos, tan, log, pi, e).
 * Zero eval() usage.
 */
export function safeEvaluateMathExpression(rawExpr: string): number | null {
  let expr = String(rawExpr || '').trim();
  if (!expr || expr.length > 140) return null;

  // Handle "18% of 2500" or "25 percent of 400"
  const pctMatch = expr.match(/^\s*(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:\.\d+)?)\s*$/i);
  if (pctMatch) {
    const p = Number(pctMatch[1]);
    const base = Number(pctMatch[2]);
    if (Number.isFinite(p) && Number.isFinite(base)) {
      return Math.round(((p / 100) * base) * 1e9) / 1e9;
    }
  }

  expr = expr
    .replace(/^(?:calc(?:ulate)?|eval(?:uate)?|what\s+is|solve)\s+/i, '')
    .replace(/[×xX](?=\s*[\d(])/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\^/g, '**')
    .replace(/(\d+(?:\.\d+)?)%/g, '($1/100)')
    .trim();

  if (!expr) return null;

  type Tok =
    | { t: 'num'; v: number }
    | { t: 'id'; v: string }
    | { t: 'op'; v: string }
    | { t: 'lp' }
    | { t: 'rp' };

  const tokens: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/\d|\./.test(ch)) {
      let j = i;
      while (j < expr.length && /[\d.]/.test(expr[j])) j++;
      const num = Number(expr.slice(i, j));
      if (!Number.isFinite(num)) return null;
      tokens.push({ t: 'num', v: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[a-zA-Z]/.test(expr[j])) j++;
      tokens.push({ t: 'id', v: expr.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === '*' && expr[i + 1] === '*') {
      tokens.push({ t: 'op', v: '**' });
      i += 2;
      continue;
    }
    if ('+-*/%'.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ t: 'lp' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ t: 'rp' });
      i++;
      continue;
    }
    return null;
  }

  if (tokens.length === 0) return null;
  // Require at least one operator, function, or parens so plain integers like "2025" aren't hijacked as calculator
  const hasOpOrFunc = tokens.some((tok) => tok.t === 'op' || tok.t === 'id' || tok.t === 'lp');
  if (!hasOpOrFunc) return null;

  let pos = 0;
  const peek = (): Tok | undefined => tokens[pos];
  const consume = (): Tok | undefined => tokens[pos++];

  const parseExpr = (): number => {
    let val = parseTerm();
    while (peek()?.t === 'op' && (peek() as any).v !== '*' && (peek() as any).v !== '/' && (peek() as any).v !== '%' && (peek() as any).v !== '**') {
      const op = (consume() as any).v;
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parsePower();
    while (peek()?.t === 'op' && ['*', '/', '%'].includes((peek() as any).v)) {
      const op = (consume() as any).v;
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('Division by zero');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('Modulo by zero');
        val %= rhs;
      }
    }
    return val;
  };

  const parsePower = (): number => {
    let val = parseUnary();
    if (peek()?.t === 'op' && (peek() as any).v === '**') {
      consume();
      const rhs = parsePower();
      val = Math.pow(val, rhs);
    }
    return val;
  };

  const parseUnary = (): number => {
    if (peek()?.t === 'op' && ((peek() as any).v === '-' || (peek() as any).v === '+')) {
      const op = (consume() as any).v;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = consume();
    if (!tok) throw new Error('Unexpected end');
    if (tok.t === 'num') return tok.v;
    if (tok.t === 'lp') {
      const val = parseExpr();
      const close = consume();
      if (!close || close.t !== 'rp') throw new Error('Unmatched paren');
      return val;
    }
    if (tok.t === 'id') {
      if (tok.v === 'pi') return Math.PI;
      if (tok.v === 'e') return Math.E;
      const lp = consume();
      if (!lp || lp.t !== 'lp') throw new Error('Expected function parens');
      const arg = parseExpr();
      const rp = consume();
      if (!rp || rp.t !== 'rp') throw new Error('Expected closing paren');
      switch (tok.v) {
        case 'sqrt': return Math.sqrt(arg);
        case 'abs': return Math.abs(arg);
        case 'sin': return Math.sin(arg);
        case 'cos': return Math.cos(arg);
        case 'tan': return Math.tan(arg);
        case 'log': return Math.log10(arg);
        case 'ln': return Math.log(arg);
        case 'round': return Math.round(arg);
        case 'floor': return Math.floor(arg);
        case 'ceil': return Math.ceil(arg);
        default: throw new Error('Unknown function');
      }
    }
    throw new Error('Unexpected token');
  };

  try {
    const res = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(res)) return null;
    return Math.round(res * 1e9) / 1e9;
  } catch {
    return null;
  }
}

const UNIT_ALIASES: Record<string, { norm: string; cat: string; toBase: number }> = {
  km: { norm: 'km', cat: 'Length', toBase: 1000 },
  kilometer: { norm: 'km', cat: 'Length', toBase: 1000 },
  kilometers: { norm: 'km', cat: 'Length', toBase: 1000 },
  m: { norm: 'm', cat: 'Length', toBase: 1 },
  meter: { norm: 'm', cat: 'Length', toBase: 1 },
  meters: { norm: 'm', cat: 'Length', toBase: 1 },
  cm: { norm: 'cm', cat: 'Length', toBase: 0.01 },
  mm: { norm: 'mm', cat: 'Length', toBase: 0.001 },
  mi: { norm: 'miles', cat: 'Length', toBase: 1609.344 },
  mile: { norm: 'miles', cat: 'Length', toBase: 1609.344 },
  miles: { norm: 'miles', cat: 'Length', toBase: 1609.344 },
  yd: { norm: 'yd', cat: 'Length', toBase: 0.9144 },
  ft: { norm: 'ft', cat: 'Length', toBase: 0.3048 },
  feet: { norm: 'ft', cat: 'Length', toBase: 0.3048 },
  foot: { norm: 'ft', cat: 'Length', toBase: 0.3048 },
  in: { norm: 'in', cat: 'Length', toBase: 0.0254 },
  inch: { norm: 'in', cat: 'Length', toBase: 0.0254 },
  inches: { norm: 'in', cat: 'Length', toBase: 0.0254 },
  kg: { norm: 'kg', cat: 'Weight', toBase: 1000 },
  kilogram: { norm: 'kg', cat: 'Weight', toBase: 1000 },
  kilograms: { norm: 'kg', cat: 'Weight', toBase: 1000 },
  g: { norm: 'g', cat: 'Weight', toBase: 1 },
  gram: { norm: 'g', cat: 'Weight', toBase: 1 },
  grams: { norm: 'g', cat: 'Weight', toBase: 1 },
  mg: { norm: 'mg', cat: 'Weight', toBase: 0.001 },
  lb: { norm: 'lbs', cat: 'Weight', toBase: 453.59237 },
  lbs: { norm: 'lbs', cat: 'Weight', toBase: 453.59237 },
  pound: { norm: 'lbs', cat: 'Weight', toBase: 453.59237 },
  pounds: { norm: 'lbs', cat: 'Weight', toBase: 453.59237 },
  oz: { norm: 'oz', cat: 'Weight', toBase: 28.349523125 },
  b: { norm: 'B', cat: 'Digital Storage', toBase: 1 },
  kb: { norm: 'KB', cat: 'Digital Storage', toBase: 1024 },
  mb: { norm: 'MB', cat: 'Digital Storage', toBase: 1024 ** 2 },
  gb: { norm: 'GB', cat: 'Digital Storage', toBase: 1024 ** 3 },
  tb: { norm: 'TB', cat: 'Digital Storage', toBase: 1024 ** 4 },
  s: { norm: 'sec', cat: 'Time', toBase: 1 },
  sec: { norm: 'sec', cat: 'Time', toBase: 1 },
  second: { norm: 'sec', cat: 'Time', toBase: 1 },
  seconds: { norm: 'sec', cat: 'Time', toBase: 1 },
  min: { norm: 'min', cat: 'Time', toBase: 60 },
  mins: { norm: 'min', cat: 'Time', toBase: 60 },
  minute: { norm: 'min', cat: 'Time', toBase: 60 },
  minutes: { norm: 'min', cat: 'Time', toBase: 60 },
  hr: { norm: 'hr', cat: 'Time', toBase: 3600 },
  hrs: { norm: 'hr', cat: 'Time', toBase: 3600 },
  hour: { norm: 'hr', cat: 'Time', toBase: 3600 },
  hours: { norm: 'hr', cat: 'Time', toBase: 3600 },
  day: { norm: 'days', cat: 'Time', toBase: 86400 },
  days: { norm: 'days', cat: 'Time', toBase: 86400 },
  c: { norm: '°C', cat: 'Temperature', toBase: 1 },
  celsius: { norm: '°C', cat: 'Temperature', toBase: 1 },
  f: { norm: '°F', cat: 'Temperature', toBase: 1 },
  fahrenheit: { norm: '°F', cat: 'Temperature', toBase: 1 },
  k: { norm: 'K', cat: 'Temperature', toBase: 1 },
  kelvin: { norm: 'K', cat: 'Temperature', toBase: 1 }
};

export function convertUnitValue(
  amount: number,
  fromRaw: string,
  toRaw: string
): { category: string; fromUnit: string; toUnit: string; result: number } | null {
  if (!Number.isFinite(amount)) return null;
  const fromDef = UNIT_ALIASES[String(fromRaw || '').trim().toLowerCase()];
  const toDef = UNIT_ALIASES[String(toRaw || '').trim().toLowerCase()];
  if (!fromDef || !toDef || fromDef.cat !== toDef.cat) return null;

  if (fromDef.cat === 'Temperature') {
    let celsius = amount;
    if (fromDef.norm === '°F') celsius = ((amount - 32) * 5) / 9;
    else if (fromDef.norm === 'K') celsius = amount - 273.15;

    let out = celsius;
    if (toDef.norm === '°F') out = (celsius * 9) / 5 + 32;
    else if (toDef.norm === 'K') out = celsius + 273.15;
    return {
      category: 'Temperature',
      fromUnit: fromDef.norm,
      toUnit: toDef.norm,
      result: Math.round(out * 10000) / 10000
    };
  }

  const baseVal = amount * fromDef.toBase;
  const converted = baseVal / toDef.toBase;
  return {
    category: fromDef.cat,
    fromUnit: fromDef.norm,
    toUnit: toDef.norm,
    result: Math.round(converted * 100000) / 100000
  };
}

const CURRENCY_CODES = new Set([
  'USD', 'INR', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'AED', 'SGD', 'SAR', 'PKR', 'BDT', 'NPR'
]);

const CITY_TIMEZONES: Record<string, { city: string; timeZone: string; regionLabel: string }> = {
  delhi: { city: 'New Delhi', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  'new delhi': { city: 'New Delhi', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  mumbai: { city: 'Mumbai', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  bangalore: { city: 'Bengaluru', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  bengaluru: { city: 'Bengaluru', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  kolkata: { city: 'Kolkata', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  chennai: { city: 'Chennai', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  hyderabad: { city: 'Hyderabad', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  india: { city: 'India', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (IST)' },
  ist: { city: 'IST', timeZone: 'Asia/Kolkata', regionLabel: 'India Standard Time (UTC+5:30)' },
  london: { city: 'London', timeZone: 'Europe/London', regionLabel: 'United Kingdom' },
  uk: { city: 'London', timeZone: 'Europe/London', regionLabel: 'United Kingdom' },
  'new york': { city: 'New York', timeZone: 'America/New_York', regionLabel: 'US Eastern Time' },
  nyc: { city: 'New York', timeZone: 'America/New_York', regionLabel: 'US Eastern Time' },
  'los angeles': { city: 'Los Angeles', timeZone: 'America/Los_Angeles', regionLabel: 'US Pacific Time' },
  sanfrancisco: { city: 'San Francisco', timeZone: 'America/Los_Angeles', regionLabel: 'US Pacific Time' },
  'san francisco': { city: 'San Francisco', timeZone: 'America/Los_Angeles', regionLabel: 'US Pacific Time' },
  chicago: { city: 'Chicago', timeZone: 'America/Chicago', regionLabel: 'US Central Time' },
  toronto: { city: 'Toronto', timeZone: 'America/Toronto', regionLabel: 'Canada Eastern' },
  tokyo: { city: 'Tokyo', timeZone: 'Asia/Tokyo', regionLabel: 'Japan Standard Time' },
  japan: { city: 'Tokyo', timeZone: 'Asia/Tokyo', regionLabel: 'Japan Standard Time' },
  dubai: { city: 'Dubai', timeZone: 'Asia/Dubai', regionLabel: 'UAE Gulf Standard Time' },
  singapore: { city: 'Singapore', timeZone: 'Asia/Singapore', regionLabel: 'Singapore Time' },
  paris: { city: 'Paris', timeZone: 'Europe/Paris', regionLabel: 'Central European Time' },
  berlin: { city: 'Berlin', timeZone: 'Europe/Berlin', regionLabel: 'Central European Time' },
  sydney: { city: 'Sydney', timeZone: 'Australia/Sydney', regionLabel: 'Australian Eastern Time' },
  melbourne: { city: 'Melbourne', timeZone: 'Australia/Melbourne', regionLabel: 'Australian Eastern Time' },
  seoul: { city: 'Seoul', timeZone: 'Asia/Seoul', regionLabel: 'Korea Standard Time' },
  beijing: { city: 'Beijing', timeZone: 'Asia/Shanghai', regionLabel: 'China Standard Time' },
  shanghai: { city: 'Shanghai', timeZone: 'Asia/Shanghai', regionLabel: 'China Standard Time' },
  hongkong: { city: 'Hong Kong', timeZone: 'Asia/Hong_Kong', regionLabel: 'Hong Kong Time' },
  'hong kong': { city: 'Hong Kong', timeZone: 'Asia/Hong_Kong', regionLabel: 'Hong Kong Time' },
  bangkok: { city: 'Bangkok', timeZone: 'Asia/Bangkok', regionLabel: 'Indochina Time' },
  riyadh: { city: 'Riyadh', timeZone: 'Asia/Riyadh', regionLabel: 'Arabia Standard Time' },
  karachi: { city: 'Karachi', timeZone: 'Asia/Karachi', regionLabel: 'Pakistan Standard Time' },
  dhaka: { city: 'Dhaka', timeZone: 'Asia/Dhaka', regionLabel: 'Bangladesh Standard Time' },
  kathmandu: { city: 'Kathmandu', timeZone: 'Asia/Kathmandu', regionLabel: 'Nepal Time' },
  moscow: { city: 'Moscow', timeZone: 'Europe/Moscow', regionLabel: 'Moscow Standard Time' },
  cairo: { city: 'Cairo', timeZone: 'Africa/Cairo', regionLabel: 'Eastern European Time' },
  utc: { city: 'UTC', timeZone: 'UTC', regionLabel: 'Coordinated Universal Time' },
  gmt: { city: 'GMT', timeZone: 'UTC', regionLabel: 'Greenwich Mean Time' }
};

export function resolveCityTimezoneInfo(rawCity: string): {
  city: string;
  timeZone: string;
  regionLabel: string;
} | null {
  const clean = String(rawCity || '').trim().toLowerCase().replace(/[?!.]+$/, '');
  if (!clean) return null;
  return CITY_TIMEZONES[clean] || null;
}

export function normalizeColorToolInput(raw: string): { hex: string; rgb: string; hsl: string } | null {
  const q = String(raw || '').trim();
  const hexMatch = q.match(/#([0-9a-f]{3}|[0-9a-f]{6})\b/i);
  const rgbMatch = q.match(/rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/i);

  let r = 66;
  let g = 133;
  let b = 244;

  if (hexMatch?.[1]) {
    let hexDigits = hexMatch[1].toLowerCase();
    if (hexDigits.length === 3) {
      hexDigits = hexDigits.split('').map((c) => c + c).join('');
    }
    r = parseInt(hexDigits.slice(0, 2), 16);
    g = parseInt(hexDigits.slice(2, 4), 16);
    b = parseInt(hexDigits.slice(4, 6), 16);
  } else if (rgbMatch) {
    r = Math.min(255, Math.max(0, Number(rgbMatch[1])));
    g = Math.min(255, Math.max(0, Number(rgbMatch[2])));
    b = Math.min(255, Math.max(0, Number(rgbMatch[3])));
  } else if (/^(?:color\s*picker|hex\s*(?:to|converter)|rgb\s*picker|colour\s*picker)$/i.test(q)) {
    // Default Google-blue studio color
  } else {
    return null;
  }

  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break;
      case gn: h = (bn - rn) / d + 2; break;
      default: h = (rn - gn) / d + 4; break;
    }
    h /= 6;
  }
  return {
    hex,
    rgb: `rgb(${r}, ${g}, ${b})`,
    hsl: `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
  };
}

export type ParsedGoogleInstantIntent =
  | { kind: 'calculator'; expression: string; numericResult: number }
  | { kind: 'unit_converter'; category: string; amount: number; fromUnit: string; toUnit: string; result: number }
  | { kind: 'currency'; amount: number; from: string; to: string }
  | { kind: 'weather'; location: string }
  | { kind: 'dictionary'; word: string }
  | { kind: 'translate'; text: string; targetLang: string }
  | { kind: 'timer'; initialSeconds: number; label: string; isStopwatch?: boolean }
  | { kind: 'color'; hex: string; rgb: string; hsl: string }
  | { kind: 'timezone'; city: string; timeZone: string; regionLabel: string }
  | { kind: 'password'; defaultLength: number }
  | null;

export function parseGoogleInstantToolQuery(rawQuery: string): ParsedGoogleInstantIntent {
  const q = String(rawQuery || '').trim();
  if (!q) return null;

  // 0A. Timer & Stopwatch: "timer 5 min", "set timer 30 sec", "stopwatch"
  if (/^(?:online\s+)?stopwatch$/i.test(q)) {
    return { kind: 'timer', initialSeconds: 0, label: 'Stopwatch', isStopwatch: true };
  }
  const timerMatch =
    q.match(/^(?:set\s+)?(?:a\s+)?(?:timer|countdown)\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/i) ||
    q.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\s+(?:timer|countdown)$/i);
  if (timerMatch?.[1]) {
    const num = Number(timerMatch[1]);
    const unit = String(timerMatch[2] || 'min').toLowerCase();
    if (Number.isFinite(num) && num > 0) {
      const mult = unit.startsWith('h') ? 3600 : unit.startsWith('s') ? 1 : 60;
      const secs = Math.min(86400, Math.max(1, Math.round(num * mult)));
      return {
        kind: 'timer',
        initialSeconds: secs,
        label: `${num} ${unit.startsWith('h') ? 'hr' : unit.startsWith('s') ? 'sec' : 'min'} Timer`,
        isStopwatch: false
      };
    }
  }
  if (/^(?:online\s+)?timer$/i.test(q)) {
    return { kind: 'timer', initialSeconds: 300, label: '5 min Timer', isStopwatch: false };
  }

  // 0B. Color Picker / HEX-RGB Studio
  const colorInfo = normalizeColorToolInput(q);
  if (colorInfo) {
    return { kind: 'color', ...colorInfo };
  }

  // 0C. World Clock / Timezone: "time in Tokyo", "current time in London"
  const tzMatch = q.match(/^(?:what\s+is\s+the\s+|current\s+)?time\s+(?:in|at)\s+([a-zA-Z\s]{2,32})[?]?$/i);
  if (tzMatch?.[1]) {
    const resolved = resolveCityTimezoneInfo(tzMatch[1]);
    if (resolved) {
      return { kind: 'timezone', ...resolved };
    }
  }

  // 0D. Strong Password Generator
  const pwMatch = q.match(/^(?:generate\s+)?(?:a\s+)?(?:strong\s+|random\s+|secure\s+)?password(?:\s+generator)?(?:\s+(\d{1,2}))?$/i);
  if (pwMatch) {
    const len = Math.min(32, Math.max(8, Number(pwMatch[1] || 16)));
    return { kind: 'password', defaultLength: len };
  }

  // 1. Unit Conversion: "100 km to miles" or "32 c in f"
  const unitMatch = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*([a-zA-Z]+)\s+(?:to|in|into)\s+([a-zA-Z]+)\s*$/i);
  if (unitMatch) {
    const amount = Number(unitMatch[1]);
    const fromCode = unitMatch[2].toUpperCase();
    const toCode = unitMatch[3].toUpperCase();
    if (CURRENCY_CODES.has(fromCode) && CURRENCY_CODES.has(toCode)) {
      return { kind: 'currency', amount, from: fromCode, to: toCode };
    }
    const conv = convertUnitValue(amount, unitMatch[2], unitMatch[3]);
    if (conv) {
      return {
        kind: 'unit_converter',
        category: conv.category,
        amount,
        fromUnit: conv.fromUnit,
        toUnit: conv.toUnit,
        result: conv.result
      };
    }
  }

  // 2. Dictionary: "define serendipity" or "meaning of resilience"
  const defineMatch = q.match(/^(?:define|meaning\s+of|definition\s+of)\s+([a-zA-Z-]{2,32})$/i)
    || q.match(/^([a-zA-Z-]{2,32})\s+(?:meaning|definition)$/i);
  if (defineMatch?.[1]) {
    return { kind: 'dictionary', word: defineMatch[1].toLowerCase() };
  }

  // 3. Weather: "weather in Delhi" / "Delhi weather"
  const weatherMatch = q.match(/^(?:weather|forecast|temperature)\s+(?:in|of|for)?\s*([a-zA-Z\s,.-]{2,45})$/i)
    || q.match(/^([a-zA-Z\s,.-]{2,45})\s+(?:weather|forecast|temperature)$/i);
  if (weatherMatch?.[1]) {
    const loc = weatherMatch[1].trim();
    if (loc && !/^(today|tomorrow|app|api)$/i.test(loc)) {
      return { kind: 'weather', location: loc };
    }
  }

  // 4. Translate: "translate hello world to hindi"
  const translateMatch = q.match(/^translate\s+(.+?)\s+(?:to|in|into)\s+([a-zA-Z]{2,20})$/i);
  if (translateMatch?.[1] && translateMatch?.[2]) {
    return {
      kind: 'translate',
      text: translateMatch[1].replace(/^["']|["']$/g, '').trim(),
      targetLang: translateMatch[2].trim()
    };
  }

  // 5. Calculator: "25 * 48 + 120", "18% of 2500", "sqrt(625)"
  const mathVal = safeEvaluateMathExpression(q);
  if (mathVal !== null) {
    return { kind: 'calculator', expression: q, numericResult: mathVal };
  }

  return null;
}

export function shouldAutoTriggerWebAiOverview(params: {
  query: string;
  autoOverviewEnabled: boolean;
  instantToolKind?: string | null;
  isDirectSiteUrl?: boolean;
}): boolean {
  if (!params.autoOverviewEnabled) return false;
  const q = String(params.query || '').trim();
  if (q.length < 3) return false;
  if (params.isDirectSiteUrl) return false;
  const skipTools = new Set(['calculator', 'unit_converter', 'timer', 'color', 'password']);
  if (params.instantToolKind && skipTools.has(params.instantToolKind)) return false;
  return true;
}

export function isAdOrTrackerSearchUrl(rawUrl: string): boolean {
  const input = String(rawUrl || '').trim();
  if (!input) return true;
  try {
    const parsed = new URL(input);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    const qs = parsed.search.toLowerCase();
    if (
      host.includes('duckduckgo.com') &&
      (path.includes('/y.js') || qs.includes('ad_domain=') || qs.includes('ad_provider='))
    ) {
      return true;
    }
    if (
      host.includes('doubleclick.net') ||
      host.includes('googleadservices.com') ||
      host.includes('adservice.google.') ||
      host.includes('googlesyndication.com')
    ) {
      return true;
    }
    if (host.includes('bing.com') && (path.startsWith('/aclick') || path.startsWith('/aclk'))) {
      return true;
    }
    if (path === '/aclk' || qs.includes('ad_domain=')) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function parseDuckDuckGoHtmlResults(html: string, maxItems = 8): Array<{
  title: string;
  url: string;
  snippet: string;
  displayUrl: string;
  source: string;
  favicon?: string;
}> {
  const out: Array<{
    title: string;
    url: string;
    snippet: string;
    displayUrl: string;
    source: string;
    favicon?: string;
  }> = [];
  const rawHtml = String(html || '');
  if (!rawHtml) return out;

  const stripHtml = (s: string) =>
    decodeHtmlEntities(String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

  const blocks = rawHtml.split(/<div[^>]+class="[^"]*results_links[^"]*"/i).slice(1);
  for (const block of blocks) {
    if (out.length >= maxItems) break;
    if (/result--ad|badge--ad/i.test(block.slice(0, 260))) continue;
    const anchorMatch = block.match(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!anchorMatch) continue;
    let href = decodeHtmlEntities(anchorMatch[1] || '').trim();
    const title = stripHtml(anchorMatch[2] || '');
    if (!title || !href) continue;

    // Unwrap DuckDuckGo uddg redirect links
    if (href.startsWith('//')) href = `https:${href}`;
    try {
      const parsed = new URL(href, 'https://html.duckduckgo.com');
      const uddg = parsed.searchParams.get('uddg');
      if (uddg && /^https?:\/\//i.test(uddg)) {
        href = uddg;
      } else if (parsed.hostname.includes('duckduckgo.com')) {
        continue;
      }
    } catch {
      continue;
    }

    if (!isPublicWebUrl(href) || isAdOrTrackerSearchUrl(href)) continue;
    let host = '';
    try {
      host = new URL(href).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    const snippetMatch = block.match(/<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    const snippet = stripHtml(snippetMatch?.[1] || '') || `${title} — ${host}`;

    out.push({
      title,
      url: href,
      snippet: snippet.slice(0, 220),
      displayUrl: host,
      source: host,
      favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
    });
  }
  return out;
}

/**
 * Determine whether a web query is coding/developer/tech-focused so developer sources
 * (StackOverflow, GitHub, MDN, HackerNews) only appear when relevant rather than polluting
 * everyday consumer/news/government searches (e.g. "sarkari result", "flipkart", "amazon").
 */
export function isCodingOrTechSearchQuery(query: string): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  return /\b(?:javascript|typescript|react|reactjs|nextjs|next\.js|vue|angular|svelte|node|nodejs|python|django|flask|fastapi|java|spring|kotlin|swift|rust|golang|c\+\+|cpp|csharp|c#|php|laravel|ruby|rails|html|css|tailwind|sql|postgres|mysql|mongodb|redis|docker|kubernetes|k8s|aws|azure|gcp|linux|bash|git|github|gitlab|npm|yarn|pnpm|vite|webpack|api|sdk|json|regex|algorithm|leetcode|stackoverflow|mdn|localhost|cors|oauth|jwt|graphql|grpc|bug|exception|stacktrace|compiler|syntax|tutorial|code|programming|coding|developer)\b/i.test(q);
}

/**
 * Parse DuckDuckGo Lite (https://lite.duckduckgo.com/lite/?q=...) HTML results cleanly.
 */
export function parseDuckDuckGoLiteResults(html: string, maxItems = 8): Array<{
  title: string;
  url: string;
  snippet: string;
  displayUrl: string;
  source: string;
  favicon?: string;
}> {
  const out: Array<{
    title: string;
    url: string;
    snippet: string;
    displayUrl: string;
    source: string;
    favicon?: string;
  }> = [];
  const rawHtml = String(html || '');
  if (!rawHtml) return out;

  const stripHtml = (s: string) =>
    decodeHtmlEntities(String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

  const linkRe = /<a[^>]+(?:href=["']([^"']+)["'][^>]+class=["'][^"']*result-link[^"']*["']|class=["'][^"']*result-link[^"']*["'][^>]+href=["']([^"']+)["'])[^>]*>([\s\S]*?)<\/a>/gi;
  const matches = [...rawHtml.matchAll(linkRe)];
  for (let i = 0; i < matches.length && out.length < maxItems; i++) {
    const m = matches[i];
    let href = decodeHtmlEntities(m[1] || m[2] || '').trim();
    const title = stripHtml(m[3] || '');
    if (!href || !title) continue;

    if (href.startsWith('//')) href = `https:${href}`;
    try {
      const parsed = new URL(href, 'https://lite.duckduckgo.com');
      const uddg = parsed.searchParams.get('uddg');
      if (uddg && /^https?:\/\//i.test(uddg)) {
        href = uddg;
      } else if (parsed.hostname.includes('duckduckgo.com')) {
        continue;
      }
    } catch {
      continue;
    }

    if (!isPublicWebUrl(href) || isAdOrTrackerSearchUrl(href)) continue;
    let host = '';
    try {
      host = new URL(href).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }

    const startIdx = m.index ?? 0;
    const nextIdx = i + 1 < matches.length ? (matches[i + 1].index ?? rawHtml.length) : Math.min(rawHtml.length, startIdx + 2200);
    const windowHtml = rawHtml.slice(startIdx, nextIdx);
    const snipMatch = windowHtml.match(/class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
    const snippet = stripHtml(snipMatch?.[1] || '') || `${title} — ${host}`;

    out.push({
      title,
      url: href,
      snippet: snippet.slice(0, 220),
      displayUrl: host,
      source: host,
      favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
    });
  }
  return out;
}

/**
 * Parse Bing RSS search feed (https://www.bing.com/search?q=...&format=rss) into clean ad-free web results.
 */
export function parseBingRssSearchResults(xml: string, maxItems = 10): Array<{
  title: string;
  url: string;
  snippet: string;
  displayUrl: string;
  source: string;
  favicon?: string;
}> {
  const out: Array<{
    title: string;
    url: string;
    snippet: string;
    displayUrl: string;
    source: string;
    favicon?: string;
  }> = [];
  const raw = String(xml || '');
  if (!raw) return out;

  const stripCdataAndHtml = (s: string) =>
    decodeHtmlEntities(
      String(s || '')
        .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );

  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(raw)) !== null && out.length < maxItems) {
    const block = match[1] || '';
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '';
    const descRaw = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '';
    const title = stripCdataAndHtml(titleRaw);
    let url = stripCdataAndHtml(linkRaw);
    if (!title || !url) continue;

    // Unwrap bing redirect URL if present
    try {
      const parsed = new URL(url);
      if (parsed.hostname.includes('bing.com') && parsed.searchParams.get('u')) {
        const uParam = parsed.searchParams.get('u') || '';
        if (/^a1/i.test(uParam)) {
          const b64 = uParam.slice(2).replace(/-/g, '+').replace(/_/g, '/');
          const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
          const decoded =
            typeof atob === 'function' ? atob(b64 + pad) : Buffer.from(b64 + pad, 'base64').toString('utf8');
          if (/^https?:\/\//i.test(decoded)) {
            url = decoded;
          }
        }
      }
    } catch {
      continue;
    }

    if (!isPublicWebUrl(url) || isAdOrTrackerSearchUrl(url)) continue;
    let host = '';
    try {
      host = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    const snippet = stripCdataAndHtml(descRaw) || `${title} — ${host}`;
    out.push({
      title,
      url,
      snippet: snippet.slice(0, 220),
      displayUrl: host,
      source: host,
      favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
    });
  }
  return out;
}

export function isAiChatDomain(hostname: string): boolean {
  return /(?:^|\.)(?:chatgpt\.com|openai\.com|claude\.ai|anthropic\.com|perplexity\.ai|gemini\.google\.com|poe\.com|copilot\.microsoft\.com)$/i.test(
    String(hostname || '').trim().toLowerCase()
  );
}

/**
 * Detect upstream Cloudflare/CloudFront/Akamai/Amazon bot challenges, HTTP 202/403/429/503 blocks,
 * Google JS redirect stubs, client-only blank SPA shells (Instagram/Facebook/TikTok), or social login walls
 * so NOVA never renders a blank white page or broken iframe.
 */
export function detectUpstreamBotChallenge(params: {
  status: number;
  html: string;
  hostname?: string;
}): {
  blocked: boolean;
  reason: string;
  isAiSite: boolean;
} {
  const status = Number(params.status || 200);
  const rawHtml = String(params.html || '');
  const hostname = String(params.hostname || '').toLowerCase();
  const isAiSite = isAiChatDomain(hostname);

  const visibleText = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const bodyVisibleText = rawHtml
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<title[\s\S]*?<\/title>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const hasChallengeMarker =
    /cf-browser-verification|just a moment\.\.\.|attention required!\s*\|\s*cloudflare|verify you are human|triggerInterstitialChallenge|\/_sec\/verify\?provider=interstitial|ERROR:\s*The request could not be satisfied|access denied\s*\|\s*.*cloudflare|robot or human\?|px-captcha|datadome|httpservice\/retry\/enablejs|google\.com\/sorry|please click\s*<a[^>]*>here<\/a>\s*if you are not redirected|如果系統沒有在數秒鐘後將您重新導向|javascript is not available/i.test(
      rawHtml
    );

  if (isAiSite && (status >= 400 || hasChallengeMarker || rawHtml.length < 15000)) {
    return { blocked: true, reason: 'ai-shell', isAiSite: true };
  }

  if (status === 202 || status === 429) {
    return { blocked: true, reason: `http-${status}`, isAiSite };
  }

  if ((status === 401 || status === 403 || status === 503) && (hasChallengeMarker || visibleText.length < 400 || rawHtml.length < 6000)) {
    return { blocked: true, reason: `http-${status}`, isAiSite };
  }

  if (hasChallengeMarker && visibleText.length < 520) {
    return { blocked: true, reason: 'js-challenge', isAiSite };
  }

  if (visibleText.length < 30 && rawHtml.length < 4500 && !/<meta[^>]+http-equiv=["']?refresh/i.test(rawHtml)) {
    return { blocked: true, reason: 'empty-challenge', isAiSite };
  }

  // Client-side-only empty SPA shell (e.g. Instagram/Facebook/Threads/TikTok/Spotify returning 500KB of scripts & 0 body text)
  const hasMetaRefresh = /<meta[^>]+http-equiv=["']?refresh/i.test(rawHtml);
  const hasRealContentMedia = /<(?:article|main|table|form)\b/i.test(rawHtml) && bodyVisibleText.length >= 25;
  if (!hasMetaRefresh && !hasRealContentMedia && bodyVisibleText.length < 45 && /<script\b/i.test(rawHtml)) {
    return { blocked: true, reason: 'spa-empty-shell', isAiSite };
  }

  // Social / anti-frame login walls that fail under opaque iframe origin
  const isStrictAntiFrameSocial =
    /(?:^|\.)(?:instagram\.com|x\.com|twitter\.com|facebook\.com|threads\.net|linkedin\.com|tiktok\.com|quora\.com|pinterest\.com)$/i.test(
      hostname
    );
  if (
    isStrictAntiFrameSocial &&
    bodyVisibleText.length < 1300 &&
    /(?:log\s*in|sign\s*in|create\s*(?:an?\s*)?account|happening now|登入|註冊|join\s+linkedin|continue with google)/i.test(
      visibleText
    )
  ) {
    return { blocked: true, reason: 'social-login-wall', isAiSite };
  }

  return { blocked: false, reason: 'ok', isAiSite };
}

/**
 * Detect when r.jina.ai returned an interstitial / captcha / bot-check stub (e.g. Amazon
 * "Click the button below to continue shopping" + Conditions of Use & Privacy Notice) instead of real page content.
 */
export function isJinaBotStubContent(
  markdownText: string,
  extractedLinks: Array<{ label?: string; url?: string }> = []
): boolean {
  const md = String(markdownText || '');
  const headSlice = md.slice(0, 1500);
  if (
    /request could not be satisfied|access denied|attention required|verify you are human|403:\s*forbidden|robot or human|click the button below to continue shopping|make sure you(?:'|’)re not a robot|enter the characters you see below|pardon our interruption|enable javascript and cookies to continue/i.test(
      headSlice
    )
  ) {
    return true;
  }

  const bodyPart = (md.split(/Markdown Content:\s*/i)[1] || md).trim();
  if (bodyPart.length < 220) return true;

  if (bodyPart.length < 1000 && extractedLinks.length <= 4) {
    const substantiveLinks = extractedLinks.filter((l) => {
      const lbl = String(l?.label || '').trim();
      if (!lbl) return false;
      return !/conditions of use|privacy notice|terms of (?:use|service)|cookie|accessibility|learn more|help\s*&?\s*customer/i.test(
        lbl
      );
    });
    if (substantiveLinks.length < 2) {
      return true;
    }
  }

  return false;
}

/**
 * Detect if user searched a direct URL or domain (e.g. "flipkart.com", "https://github.com/openai", "amazon.in").
 */
export function extractDirectSiteCandidate(rawQuery: string): {
  url: string;
  domain: string;
  displayUrl: string;
} | null {
  const q = String(rawQuery || '').trim();
  if (!q || /\s/.test(q)) return null;
  const withProto = /^https?:\/\//i.test(q) ? q : `https://${q}`;
  try {
    const u = new URL(withProto);
    const host = u.hostname.toLowerCase();
    // Require a valid TLD of >= 2 letters (avoid treating decimals like "3.14" or "node.v2" as sites)
    const parts = host.split('.');
    const tld = parts[parts.length - 1] || '';
    if (parts.length < 2 || !/^[a-z]{2,12}$/i.test(tld)) return null;
    if (!isPublicWebUrl(u.toString())) return null;
    return {
      url: u.toString(),
      domain: host.replace(/^www\./, ''),
      displayUrl: `${host.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`
    };
  } catch {
    return null;
  }
}

/**
 * Unwrap Bing News RSS tracking redirect links (?url=https%3a%2f%2f...) into the real publisher URL.
 */
export function extractBingNewsRealUrl(rawLink: string): string {
  const clean = decodeHtmlEntities(String(rawLink || '').trim());
  try {
    const parsed = new URL(clean);
    const embedded = parsed.searchParams.get('url');
    if (embedded && /^https?:\/\//i.test(embedded)) {
      return embedded;
    }
    return parsed.toString();
  } catch {
    return clean;
  }
}

export interface RankedWebResultItem {
  title: string;
  url: string;
  snippet: string;
  displayUrl: string;
  source: string;
  favicon?: string;
  category?: 'web' | 'news' | 'dev' | 'discussion' | 'reference';
}

export function extractQueryTermFromSiteUrl(rawUrl: string): string {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const keys = ['k', 'q', 'query', 'search', 's', 'keyword', 'keywords', 'search_query', 'field-keywords', 'text'];
    for (const key of keys) {
      const val = parsed.searchParams.get(key);
      if (val && val.trim()) return val.trim().slice(0, 120);
    }
  } catch {}
  return '';
}

export function buildDirectSiteSearchUrl(host: string, fullOrigin: string, term: string): string {
  const cleanHost = String(host || '').trim().toLowerCase().replace(/^www\./, '');
  const origin = String(fullOrigin || (cleanHost ? `https://www.${cleanHost}` : '')).replace(/\/+$/, '');
  const cleanTerm = String(term || '').trim();
  if (!cleanTerm || !origin) return '';
  const enc = encodeURIComponent(cleanTerm);
  if (/(?:^|\.)amazon\./i.test(cleanHost)) return `${origin}/s?k=${enc}`;
  if (/(?:^|\.)flipkart\./i.test(cleanHost)) return `${origin}/search?q=${enc}`;
  if (/(?:^|\.)ebay\./i.test(cleanHost)) return `${origin}/sch/i.html?_nkw=${enc}`;
  if (/(?:^|\.)walmart\./i.test(cleanHost)) return `${origin}/search?q=${enc}`;
  if (/(?:^|\.)bestbuy\./i.test(cleanHost)) return `${origin}/site/searchpage.jsp?st=${enc}`;
  if (/(?:^|\.)target\./i.test(cleanHost)) return `${origin}/s?searchTerm=${enc}`;
  if (/(?:^|\.)reddit\.com$/i.test(cleanHost)) return `${origin}/search/?q=${enc}`;
  if (/(?:^|\.)medium\.com$/i.test(cleanHost)) return `${origin}/search?q=${enc}`;
  if (/(?:^|\.)quora\.com$/i.test(cleanHost)) return `${origin}/search?q=${enc}`;
  if (/(?:^|\.)github\.com$/i.test(cleanHost)) return `${origin}/search?q=${enc}`;
  if (/(?:^|\.)wikipedia\.org$/i.test(cleanHost)) return `${origin}/w/index.php?search=${enc}`;
  if (/(?:^|\.)stackoverflow\.com$/i.test(cleanHost)) return `${origin}/search?q=${enc}`;
  if (/(?:^|\.)youtube\.com$/i.test(cleanHost)) return `${origin}/results?search_query=${enc}`;
  return `${origin}/?s=${enc}`;
}

export function parseSiteScopedQuery(rawQuery: string): {
  host: string;
  brand: string;
  term: string;
  cleanHostOrigin: string;
  directSearchUrl: string;
} | null {
  const q = String(rawQuery || '').trim();
  const match = q.match(/^site:([^\s]+)(?:\s+([\s\S]+))?$/i);
  if (!match) return null;
  const host = String(match[1] || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!host || !host.includes('.')) return null;
  const term = String(match[2] || '').trim();
  const brand = host.split('.')[0] || host;
  const cleanHostOrigin = `https://www.${host}`;
  const directSearchUrl = buildDirectSiteSearchUrl(host, cleanHostOrigin, term);
  return { host, brand, term, cleanHostOrigin, directSearchUrl };
}

export function buildBotFallbackQuickLinks(host: string, fullOrigin: string, term: string): RankedWebResultItem[] {
  const cleanHost = String(host || '').trim().toLowerCase().replace(/^www\./, '');
  const origin = String(fullOrigin || `https://www.${cleanHost}`).replace(/\/+$/, '');
  const cleanTerm = String(term || '').trim();
  const items: RankedWebResultItem[] = [];
  const favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanHost)}&sz=64`;

  if (cleanTerm) {
    const directUrl = buildDirectSiteSearchUrl(cleanHost, origin, cleanTerm);
    if (directUrl) {
      items.push({
        title: `${cleanHost} results for "${cleanTerm}"`,
        url: directUrl,
        snippet: `Open live "${cleanTerm}" results directly inside ${cleanHost}.`,
        displayUrl: `${cleanHost}`,
        source: cleanHost,
        favicon,
        category: 'web'
      });
    }
  }

  if (/^amazon\./i.test(cleanHost)) {
    const tld = cleanHost.split('.').slice(1).join('.') || 'com';
    const base = `https://www.amazon.${tld}`;
    const qSuffix = cleanTerm ? `&k=${encodeURIComponent(cleanTerm)}` : '';
    const catalogLinks: Array<[string, string, string]> = cleanTerm
      ? [
          [`Shop ${cleanTerm} on Amazon`, `${base}/s?k=${encodeURIComponent(cleanTerm)}`, `Browse top-rated ${cleanTerm} listings, prices, and customer reviews on Amazon.`],
          [`Amazon ${cleanTerm} Best Sellers`, `${base}/s?k=${encodeURIComponent(cleanTerm)}&s=exact-aware-popularity-rank`, `Most popular ${cleanTerm} picks ordered by customer demand on Amazon.`],
          [`${cleanTerm} Deals & Discounts`, `${base}/s?k=${encodeURIComponent(cleanTerm)}&rh=p_n_deal_type%3A23566064011${qSuffix}`, `Explore discounted ${cleanTerm} offers on Amazon.`],
          [`4★ & Up ${cleanTerm} on Amazon`, `${base}/s?k=${encodeURIComponent(cleanTerm)}&rh=p_72%3A1248879011`, `Highest-rated ${cleanTerm} products reviewed 4 stars and above.`]
        ]
      : [
          ['Amazon Best Sellers', `${base}/gp/bestsellers/`, 'Discover the most popular products across electronics, books, home & fashion.'],
          ["Today's Deals on Amazon", `${base}/deals`, 'Limited-time lightning deals and daily price drops on Amazon.'],
          ['Shop Laptops & Electronics', `${base}/s?k=laptop`, 'Browse laptops, smartphones, headphones, and accessories on Amazon.'],
          ['Amazon New Releases', `${base}/gp/new-releases/`, 'Explore newest arrivals and trending launches on Amazon.']
        ];
    for (const [title, url, snippet] of catalogLinks) {
      items.push({ title, url, snippet, displayUrl: `amazon.${tld}`, source: `amazon.${tld}`, favicon, category: 'web' });
    }
  } else if (/^reddit\.com$/i.test(cleanHost)) {
    const subs = cleanTerm
      ? [
          [`Reddit discussions: ${cleanTerm}`, `https://www.reddit.com/search/?q=${encodeURIComponent(cleanTerm)}`, `Community threads and opinions about "${cleanTerm}" on Reddit.`]
        ]
      : [
          ['Reddit Popular Posts', 'https://www.reddit.com/r/popular/', 'Trending conversations across Reddit communities.'],
          ['Reddit Technology (r/technology)', 'https://www.reddit.com/r/technology/', 'News and discussions about technology and computing.'],
          ['Reddit AskReddit (r/AskReddit)', 'https://www.reddit.com/r/AskReddit/', 'Open-ended questions and community answers on Reddit.']
        ];
    for (const [title, url, snippet] of subs) {
      items.push({ title, url, snippet, displayUrl: 'reddit.com', source: 'Reddit', favicon, category: 'discussion' });
    }
  } else if (/^stackoverflow\.com$/i.test(cleanHost)) {
    const links: Array<[string, string, string]> = cleanTerm
      ? [
          [`Stack Overflow questions: ${cleanTerm}`, `https://stackoverflow.com/search?q=${encodeURIComponent(cleanTerm)}`, `Developer Q&A threads matching "${cleanTerm}".`]
        ]
      : [
          ['Newest Questions — Stack Overflow', 'https://stackoverflow.com/questions', 'Browse recent developer questions and accepted solutions.'],
          ['Popular Tags — Stack Overflow', 'https://stackoverflow.com/tags', 'Explore JavaScript, Python, TypeScript, React, and C++ discussions.']
        ];
    for (const [title, url, snippet] of links) {
      items.push({ title, url, snippet, displayUrl: 'stackoverflow.com', source: 'StackOverflow', favicon, category: 'dev' });
    }
  } else if (/^medium\.com$/i.test(cleanHost)) {
    const target = cleanTerm ? `https://medium.com/search?q=${encodeURIComponent(cleanTerm)}` : 'https://medium.com/tag/technology';
    items.push({
      title: cleanTerm ? `Medium stories about "${cleanTerm}"` : 'Technology Stories on Medium',
      url: target,
      snippet: cleanTerm ? `Articles and deep-dives covering ${cleanTerm} on Medium.` : 'Read featured engineering and design essays on Medium.',
      displayUrl: 'medium.com',
      source: 'Medium',
      favicon,
      category: 'web'
    });
  } else if (/^sarkariresult\.com$/i.test(cleanHost)) {
    const links: Array<[string, string, string]> = [
      ['Sarkari Result — Latest Government Jobs', 'https://www.sarkariresult.com/latestjob/', 'Browse latest SSC, UPSC, Railway, Banking, and State Govt job notifications.'],
      ['Sarkari Result — Exam Results', 'https://www.sarkariresult.com/result/', 'Check newly declared competitive exam results and merit lists.'],
      ['Sarkari Result — Admit Cards', 'https://www.sarkariresult.com/admitcard/', 'Download upcoming exam hall tickets and admit cards.'],
      ['Sarkari Result — Answer Keys & Syllabus', 'https://www.sarkariresult.com/answerkey/', 'Official exam answer keys, cut-offs, and syllabus PDFs.']
    ];
    for (const [title, url, snippet] of links) {
      items.push({ title, url, snippet, displayUrl: 'sarkariresult.com', source: 'sarkariresult.com', favicon, category: 'web' });
    }
  } else if (/^canva\.com$/i.test(cleanHost)) {
    const links: Array<[string, string, string]> = [
      ['Canva Templates — Presentations, Posters & Social', 'https://www.canva.com/templates/', 'Explore free customizable templates for slides, resumes, flyers, and Reels.'],
      ['Canva Free Resume Builder', 'https://www.canva.com/create/resumes/', 'Design ATS-friendly modern resumes and CVs with Canva.'],
      ['Canva Free Video Editor', 'https://www.canva.com/video-editor/', 'Edit short videos, Reels, and intros right in the browser.']
    ];
    for (const [title, url, snippet] of links) {
      items.push({ title, url, snippet, displayUrl: 'canva.com', source: 'canva.com', favicon, category: 'web' });
    }
  } else if (/^imdb\.com$/i.test(cleanHost)) {
    const links: Array<[string, string, string]> = [
      ['IMDb Top 250 Movies', 'https://www.imdb.com/chart/top/', 'Highest rated movies of all time as voted by IMDb users.'],
      ['Most Popular Movies Right Now — IMDb', 'https://www.imdb.com/chart/moviemeter/', 'Trending theatrical and streaming releases worldwide.'],
      ['Top Rated Indian Movies — IMDb', 'https://www.imdb.com/india/top-rated-indian-movies/', 'Top Bollywood, Tollywood, Kollywood, and Indian cinema classics.']
    ];
    for (const [title, url, snippet] of links) {
      items.push({ title, url, snippet, displayUrl: 'imdb.com', source: 'imdb.com', favicon, category: 'web' });
    }
  } else if (/^(?:instagram\.com|x\.com|twitter\.com|linkedin\.com|quora\.com)$/i.test(cleanHost)) {
    const label = cleanHost.split('.')[0];
    const cap = label.charAt(0).toUpperCase() + label.slice(1);
    items.push({
      title: cleanTerm ? `${cap} pages for "${cleanTerm}"` : `${cap} Official Home`,
      url: origin,
      snippet: `Browse public ${cap} pages or tap Open Original Site above to sign in directly.`,
      displayUrl: cleanHost,
      source: cap,
      favicon,
      category: 'web'
    });
  }

  return items;
}

/**
 * Merge and rank web search results from direct official sites, multi-site web/news/dev results,
 * and Wikipedia reference entries—guaranteeing real websites lead and Wikipedia never floods the SERP.
 */
export function rankAndMergeWebResults(
  params: {
    query?: string;
    officialSites?: RankedWebResultItem[];
    diverseWebSites?: RankedWebResultItem[];
    referenceResults?: RankedWebResultItem[];
    maxTotal?: number;
    maxReference?: number;
  }
): RankedWebResultItem[] {
  const maxTotal = params.maxTotal ?? 14;
  const maxReference = params.maxReference ?? 2;
  const wantsWikipedia = /\b(wikipedia|wiki)\b/i.test(String(params.query || ''));
  const siteScope = parseSiteScopedQuery(String(params.query || ''));
  const out: RankedWebResultItem[] = [];
  const seenUrls = new Set<string>();

  const normUrlKey = (u: string) => {
    try {
      const p = new URL(u);
      const qKeep = p.searchParams.get('k') || p.searchParams.get('q') || p.searchParams.get('rh') || p.searchParams.get('s') || '';
      return `${p.hostname.replace(/^www\./, '').toLowerCase()}${p.pathname.replace(/\/+$/, '')}${qKeep ? `?${qKeep}` : ''}`;
    } catch {
      return u.toLowerCase();
    }
  };

  const tryPush = (item: RankedWebResultItem) => {
    if (!item?.url || !isPublicWebUrl(item.url) || isAdOrTrackerSearchUrl(item.url)) return false;
    const key = normUrlKey(item.url);
    if (seenUrls.has(key)) return false;
    seenUrls.add(key);
    out.push(item);
    return true;
  };

  const prioritizedDiverse = siteScope
    ? [...(params.diverseWebSites || [])].sort((a, b) => {
        const aMatches = a.url.toLowerCase().includes(siteScope.host) ? 0 : 1;
        const bMatches = b.url.toLowerCase().includes(siteScope.host) ? 0 : 1;
        return aMatches - bMatches;
      })
    : params.diverseWebSites || [];

  for (const item of params.officialSites || []) {
    if (out.length >= maxTotal) break;
    tryPush(item);
  }

  let refAdded = 0;
  if (wantsWikipedia) {
    for (const item of params.referenceResults || []) {
      if (out.length >= maxTotal || refAdded >= maxReference) break;
      if (tryPush(item)) refAdded++;
    }
  }

  for (const item of prioritizedDiverse) {
    if (out.length >= maxTotal) break;
    tryPush(item);
  }

  // Only append trailing Wikipedia references if not a site-scoped search that already has enough real web results
  if (!(siteScope && out.length >= 2)) {
    for (const item of params.referenceResults || []) {
      if (out.length >= maxTotal || refAdded >= maxReference) break;
      if (tryPush(item)) refAdded++;
    }
  }

  return out;
}

/**
 * Rewrite an external HTML document so it renders cleanly inside NOVA's sandboxed in-app browser:
 * - Injects `<base href="...">` so CSS/images/relative assets resolve
 * - Removes `frame-ancestors`, `X-Frame-Options`, `crossorigin`, anti-clickjacking hides & SRI `integrity` attrs
 * - Proxies ES module `<script type="module">` URLs through `/api/web-proxy` so CORS passes in opaque `'null'` origin
 * - Installs early `<head>` shims for cookie, storage, indexedDB, fetch, XHR, history.pushState, and meta-refresh
 * - Preserves SSR content (Next.js/Nuxt/BBC) if client-side hydration crashes over proxy URL path mismatch
 * - Hydrates cross-origin SVG `<use>` sprites cleanly inside NOVA and keeps all links/forms in-app
 */
export function encodeProxyOriginToken(origin: string): string {
  const clean = String(origin || '').trim().replace(/\/+$/, '');
  const bytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(clean)
      : Uint8Array.from(clean.split('').map((c) => c.charCodeAt(0) & 0xff));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeProxyOriginToken(token: string): string | null {
  const clean = String(token || '').trim();
  if (!clean || !/^[A-Za-z0-9_-]+$/.test(clean)) return null;
  try {
    const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
    const std = clean.replace(/-/g, '+').replace(/_/g, '/') + pad;
    let decoded = '';
    if (typeof atob === 'function') {
      const bin = atob(std);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      decoded = typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(bytes) : bin;
    } else {
      decoded = Buffer.from(std, 'base64').toString('utf8');
    }
    const u = new URL(decoded);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!isPublicWebUrl(u.origin + '/')) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function buildPathProxyUrl(
  rawUrl: string,
  baseUrl: string,
  pxPrefix = '/api/px'
): string {
  const input = decodeHtmlEntities(String(rawUrl || '').trim());
  if (!input || /^(?:data:|blob:|javascript:|mailto:|tel:|#)/i.test(input)) return rawUrl;
  if (input.includes('/api/px/') || input.includes('/api/web-proxy')) return rawUrl;
  try {
    const abs = new URL(input, baseUrl);
    if ((abs.protocol !== 'http:' && abs.protocol !== 'https:') || !isPublicWebUrl(abs.href)) {
      return rawUrl;
    }
    const token = encodeProxyOriginToken(abs.origin);
    const cleanPrefix = String(pxPrefix || '/api/px').replace(/\/+$/, '');
    return `${cleanPrefix}/${token}${abs.pathname}${abs.search}${abs.hash}`;
  } catch {
    return rawUrl;
  }
}

export function rewriteCssForInAppProxy(
  cssText: string,
  cssBaseUrl: string,
  pxPrefix = '/api/px'
): string {
  const source = String(cssText || '');
  if (!source) return '';

  const maybeProxyCssUrl = (rawRef: string): string | null => {
    const ref = String(rawRef || '').trim();
    if (!ref || /^(?:data:|blob:|#)/i.test(ref)) return null;
    if (ref.includes('/api/px/') || ref.includes('/api/web-proxy')) return null;
    // Preserve pure relative URLs (e.g. "../fonts/roboto.woff2") when already served under /api/px/
    // Rewrite root-relative ("/..."), protocol-relative ("//..."), or absolute ("https://...") URLs cleanly
    const isRelativeNonRoot =
      !ref.startsWith('/') && !/^https?:\/\//i.test(ref);
    if (isRelativeNonRoot && !cssBaseUrl) return null;
    try {
      const abs = new URL(ref, cssBaseUrl);
      if (!isPublicWebUrl(abs.href)) return null;
      return buildPathProxyUrl(abs.href, cssBaseUrl, pxPrefix);
    } catch {
      return null;
    }
  };

  let out = source.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi,
    (match, q1, q2, uq) => {
      const rawRef = q1 ?? q2 ?? uq ?? '';
      const proxied = maybeProxyCssUrl(rawRef);
      if (!proxied) return match;
      return `url("${proxied}")`;
    }
  );

  out = out.replace(
    /@import\s+(?:"([^"]+)"|'([^']+)')/gi,
    (match, q1, q2) => {
      const rawRef = q1 ?? q2 ?? '';
      const proxied = maybeProxyCssUrl(rawRef);
      if (!proxied) return match;
      return `@import "${proxied}"`;
    }
  );

  return out;
}

export function filterBotFallbackLinks(
  links: Array<{ label?: string; url?: string }>
): Array<{ label: string; url: string }> {
  const noiseRe =
    /^(?:skip to (?:main )?content|terms(?: of (?:service|use))?|privacy(?: policy| notice)?|cookie(?:s| policy| settings)?|log\s*in|sign\s*(?:in|up)|register|accessibility|help|about(?: the company)?|current community|more communities|conditions of use)$/i;
  const seen = new Set<string>();
  const clean: Array<{ label: string; url: string }> = [];
  for (const item of links || []) {
    const label = String(item?.label || '').replace(/\s+/g, ' ').trim();
    const url = String(item?.url || '').trim();
    if (!label || label.length < 2 || !url || !isPublicWebUrl(url)) continue;
    if (noiseRe.test(label)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    clean.push({ label, url });
    if (clean.length >= 18) break;
  }
  return clean;
}

export function unwrapProxiedExternalUrl(rawUrl: string): string {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  try {
    if (input.includes('/api/web-proxy')) {
      const parsed = input.startsWith('http://') || input.startsWith('https://')
        ? new URL(input)
        : new URL(input, 'http://localhost');
      const inner = parsed.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) {
        return inner;
      }
    }
    const pxMatch = input.match(/\/api\/px\/([A-Za-z0-9_-]+)(\/[^#?]*(?:\?[^#]*)?)?/);
    if (pxMatch) {
      const orig = decodeProxyOriginToken(pxMatch[1]);
      if (orig) {
        return `${orig}${pxMatch[2] || '/'}`;
      }
    }
  } catch {
    // ignore malformed URL
  }
  return input;
}

export function rewriteHtmlForInAppProxy(
  html: string,
  baseUrl: string,
  proxyEndpoint = '/api/web-proxy',
  sessionKey = ''
): string {
  const safeBase = String(baseUrl || '').replace(/"/g, '&quot;');
  let metaRefreshTarget = '';
  const pxPrefix = String(proxyEndpoint || '/api/web-proxy').replace(/\/api\/web-proxy\/?$/, '/api/px');

  const makeProxyHref = (rawUrl: string): string => {
    try {
      const abs = new URL(decodeHtmlEntities(rawUrl), baseUrl).href;
      if (!/^https?:\/\//i.test(abs)) return abs;
      return `${proxyEndpoint}?url=${encodeURIComponent(abs)}${sessionKey ? `&session=${encodeURIComponent(sessionKey)}` : ''}`;
    } catch {
      return rawUrl;
    }
  };

  let cleanHtml = String(html || '')
    .replace(/<meta[^>]+http-equiv=["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url\s*=\s*([^"'>\s]+)[^"']*["'][^>]*>/gi, (_m, u) => {
      if (!metaRefreshTarget && u) metaRefreshTarget = decodeHtmlEntities(String(u).replace(/^['"]|['"]$/g, '').trim());
      return '';
    })
    .replace(/\s+integrity=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+crossorigin(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
    .replace(/<style[^>]+id=["']antiClickjack["'][^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/\starget=(?:"(?:_blank|_top|_parent)"|'(?:_blank|_top|_parent)'|(?:_blank|_top|_parent)(?=[\s>]))/gi, ' target="_self"');

  // Rewrite external SVG <use href="/images/sprite.svg#id"> at parse time so Chromium never blocks cross-origin <use>
  cleanHtml = cleanHtml.replace(/<use\b([^>]*)>/gi, (fullTag, attrs) => {
    let updatedAttrs = String(attrs || '');
    let absSource = '';
    updatedAttrs = updatedAttrs.replace(/\s+(xlink:href|href)=(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi, (m, attrName, v1, v2, v3) => {
      const rawVal = v1 ?? v2 ?? v3 ?? '';
      const q = v1 !== undefined ? '"' : v2 !== undefined ? "'" : '"';
      const trimmed = decodeHtmlEntities(String(rawVal).trim());
      if (!trimmed || trimmed.startsWith('#') || /^data:/i.test(trimmed)) {
        return m;
      }
      try {
        const abs = new URL(trimmed, baseUrl).href;
        const hashIdx = abs.indexOf('#');
        if (hashIdx > 0) {
          absSource = abs;
          const symHash = abs.slice(hashIdx);
          return ` ${attrName}=${q}${symHash.replace(/"/g, '&quot;')}${q}`;
        }
      } catch {
        // leave untouched if invalid URL
      }
      return m;
    });
    if (absSource && !/\bdata-nova-use-href=/i.test(updatedAttrs)) {
      return `<use data-nova-use-href="${absSource.replace(/"/g, '&quot;')}"${updatedAttrs}>`;
    }
    return absSource ? `<use${updatedAttrs}>` : fullTag;
  });

  // Strip font preloads whose crossorigin is removed (rewritten @font-face CSS loads all fonts cleanly via /api/px/ without credentials-mode mismatch),
  // and route stylesheets/style/module preloads via path-preserving /api/px/ so relative fonts & webpack chunks resolve accurately.
  cleanHtml = cleanHtml.replace(/<link\b([^>]*)>/gi, (fullTag, attrs) => {
    const attrStr = String(attrs || '');
    if (/\brel=["']?preload["']?/i.test(attrStr) && /\bas=["']?font["']?/i.test(attrStr)) {
      return '';
    }
    if (!/\brel=["']?(?:stylesheet|preload|modulepreload|manifest)["']?/i.test(attrStr)) {
      return fullTag;
    }
    const updated = attrStr.replace(/\bhref=(["'])([^"']+)\1/i, (_hm, q, hrefVal) => {
      if (!hrefVal || /^data:|^blob:/i.test(hrefVal) || hrefVal.includes('/api/px/') || hrefVal.includes(proxyEndpoint)) {
        return `href=${q}${hrefVal}${q}`;
      }
      const proxied = buildPathProxyUrl(hrefVal, baseUrl, pxPrefix);
      return `href=${q}${proxied.replace(/"/g, '&quot;')}${q}`;
    });
    return `<link${updated}>`;
  });

  // Rewrite inline <style> @import and url(...) references through /api/px/ so inline fonts & CSS backgrounds resolve cleanly
  cleanHtml = cleanHtml.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs, cssBody) => {
    const rewrittenCss = rewriteCssForInAppProxy(String(cssBody || ''), baseUrl, pxPrefix);
    return `<style${attrs}>${rewrittenCss}</style>`;
  });

  // Proxy ES module <script type="module" src="..."> via path-preserving /api/px/ so webpack/vite relative dynamic chunks resolve accurately
  cleanHtml = cleanHtml.replace(/<script([^>]*\btype=["']?module["']?[^>]*)>/gi, (fullTag, attrs) => {
    const updatedAttrs = String(attrs).replace(/\bsrc=(["'])([^"']+)\1/i, (_sm, q, srcUrl) => {
      if (!srcUrl || /^data:|^blob:/i.test(srcUrl) || srcUrl.includes('/api/px/') || srcUrl.includes(proxyEndpoint)) {
        return `src=${q}${srcUrl}${q}`;
      }
      return `src=${q}${buildPathProxyUrl(srcUrl, baseUrl, pxPrefix).replace(/"/g, '&quot;')}${q}`;
    });
    return `<script${updatedAttrs}>`;
  });

  const jsSafeBase = JSON.stringify(String(baseUrl || ''));
  const jsSafeEndpoint = JSON.stringify(String(proxyEndpoint || '/api/web-proxy'));
  const jsSafePxPrefix = JSON.stringify(pxPrefix);
  const jsSafeSession = JSON.stringify(String(sessionKey || 'default'));
  const jsSafeRefresh = JSON.stringify(metaRefreshTarget);
  let computedAppOrigin = '';
  try {
    if (/^https?:\/\//i.test(proxyEndpoint)) {
      computedAppOrigin = new URL(proxyEndpoint).origin;
    }
  } catch {}
  const jsSafeAppOrigin = JSON.stringify(computedAppOrigin);

  const headShim = `<script>(function(){try{
var BASE=${jsSafeBase};
var PROXY_EP=${jsSafeEndpoint};
var PX_PREFIX=${jsSafePxPrefix};
var APP_ORIGIN=${jsSafeAppOrigin};
var SESSION=${jsSafeSession};
var isAppInternal=function(u){var s=String(u||'');if(!s)return false;if(s.indexOf('/api/web-proxy')!==-1||s.indexOf('/api/px/')!==-1||s.indexOf('/api/web-search')!==-1||s.indexOf('/api/ai/')!==-1)return true;if(APP_ORIGIN&&s.indexOf(APP_ORIGIN)===0&&(s.indexOf('/api/')!==-1))return true;return /^https?:\\/\\/[^/]*localhost(?::\\d+)?\\//i.test(s);};
var unwrapProxy=function(u){try{var s=String(u||'');if(s.indexOf(PROXY_EP)!==-1||s.indexOf('/api/web-proxy')!==-1){var qIdx=s.indexOf('?');if(qIdx>=0){var inner=new URLSearchParams(s.slice(qIdx)).get('url');if(inner&&/^https?:\\/\\//i.test(inner))return inner;}return '';}}catch(_){}return String(u||'');};
var toAbs=function(u){try{var uw=unwrapProxy(u);if(!uw)return '';return new URL(uw,BASE).href;}catch(_){return String(u||'');}};
var toProxy=function(u){var abs=toAbs(u);if(!/^https?:\\/\\//i.test(abs))return abs;return PROXY_EP+'?url='+encodeURIComponent(abs)+(SESSION?'&session='+encodeURIComponent(SESSION):'')+(APP_ORIGIN?'&appOrigin='+encodeURIComponent(APP_ORIGIN):'');};
var postNav=function(url,title){try{var clean=unwrapProxy(url);if(!/^https?:\\/\\//i.test(clean)||isAppInternal(clean))return;window.parent.postMessage({type:'nova-proxy-navigate',url:clean,title:(title||clean).trim().slice(0,120)},'*');}catch(_){}};
var postSync=function(url){try{var clean=unwrapProxy(url);if(!/^https?:\\/\\//i.test(clean)||isAppInternal(clean))return;window.parent.postMessage({type:'nova-proxy-url-sync',url:clean},'*');}catch(_){}};
window.__novaToAbs=toAbs;window.__novaToProxy=toProxy;window.__novaPostNav=postNav;
try{void document.cookie;}catch(_e){var _ck={};Object.defineProperty(document,'cookie',{configurable:true,get:function(){return Object.keys(_ck).map(function(k){return k+'='+_ck[k];}).join('; ');},set:function(v){var p=String(v||'').split(';')[0]||'';var eq=p.indexOf('=');if(eq>0){_ck[p.slice(0,eq).trim()]=p.slice(eq+1).trim();}}});}
var _mk=function(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s={};},key:function(i){return Object.keys(s)[i]||null;},get length(){return Object.keys(s).length;}};};
try{void window.localStorage;}catch(_e){Object.defineProperty(window,'localStorage',{configurable:true,value:_mk()});}
try{void window.sessionStorage;}catch(_e){Object.defineProperty(window,'sessionStorage',{configurable:true,value:_mk()});}
try{
  var _idbMem={};
  var _mkReq=function(res){var _ls={};var r={result:res,error:null,source:null,transaction:null,readyState:'done',onsuccess:null,onerror:null,onupgradeneeded:null,addEventListener:function(t,cb){if(typeof cb==='function'){_ls[t]=_ls[t]||[];_ls[t].push(cb);}},removeEventListener:function(t,cb){if(_ls[t]){_ls[t]=_ls[t].filter(function(fn){return fn!==cb;});}}};setTimeout(function(){try{var ev={target:r,type:'upgradeneeded'};if(typeof r.onupgradeneeded==='function')r.onupgradeneeded(ev);(_ls.upgradeneeded||[]).forEach(function(fn){fn(ev);});var sev={target:r,type:'success'};if(typeof r.onsuccess==='function')r.onsuccess(sev);(_ls.success||[]).forEach(function(fn){fn(sev);});}catch(_){}},0);return r;};
  var _mkStore=function(){var st={};return{createIndex:function(){return _mkStore();},index:function(){return _mkStore();},get:function(k){return _mkReq(st[k]);},put:function(v,k){if(k!==undefined)st[k]=v;return _mkReq(k||1);},add:function(v,k){if(k!==undefined)st[k]=v;return _mkReq(k||1);},delete:function(k){delete st[k];return _mkReq(undefined);},clear:function(){st={};return _mkReq(undefined);},getAll:function(){return _mkReq(Object.keys(st).map(function(k){return st[k];}));},count:function(){return _mkReq(Object.keys(st).length);},openCursor:function(){return _mkReq(null);}};};
  var _mkDb=function(name){var stores={};return{name:name,version:1,objectStoreNames:{contains:function(n){return Boolean(stores[n]);},get length(){return Object.keys(stores).length;}},createObjectStore:function(n){stores[n]=stores[n]||_mkStore();return stores[n];},deleteObjectStore:function(n){delete stores[n];},transaction:function(){return{objectStore:function(n){stores[n]=stores[n]||_mkStore();return stores[n];},oncomplete:null,onerror:null,onabort:null,abort:function(){},addEventListener:function(){}};},close:function(){},addEventListener:function(){}};};
  var _idbShim={open:function(n){var key=String(n||'nova_idb');_idbMem[key]=_idbMem[key]||_mkDb(key);return _mkReq(_idbMem[key]);},deleteDatabase:function(n){delete _idbMem[String(n||'')];return _mkReq(undefined);},cmp:function(a,b){return a===b?0:(a>b?1:-1);},databases:function(){return Promise.resolve(Object.keys(_idbMem).map(function(n){return{name:n,version:1};}));}};
  var _needsIdbShim=false;
  try{if(!window.indexedDB||typeof window.indexedDB.open!=='function'||window.origin==='null'){_needsIdbShim=true;}else{var _pr=window.indexedDB.open('__nova_probe');if(!_pr)_needsIdbShim=true;}}catch(_e){_needsIdbShim=true;}
  if(_needsIdbShim){Object.defineProperty(window,'indexedDB',{configurable:true,value:_idbShim});}
}catch(_){}
try{
  var _needsCaches=false;try{if(!window.caches||window.origin==='null')_needsCaches=true;}catch(_e){_needsCaches=true;}
  if(_needsCaches){var _cMem={};Object.defineProperty(window,'caches',{configurable:true,value:{open:function(n){_cMem[n]=_cMem[n]||{match:function(){return Promise.resolve(undefined);},put:function(){return Promise.resolve();},delete:function(){return Promise.resolve(true);},keys:function(){return Promise.resolve([]);}};return Promise.resolve(_cMem[n]);},match:function(){return Promise.resolve(undefined);},has:function(n){return Promise.resolve(Boolean(_cMem[n]));},delete:function(n){delete _cMem[n];return Promise.resolve(true);},keys:function(){return Promise.resolve(Object.keys(_cMem));}}});}
}catch(_){}
try{
  if(navigator&&(!navigator.serviceWorker||window.origin==='null')){
    try{Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{register:function(){return Promise.resolve({scope:'/',unregister:function(){return Promise.resolve(true);}});},getRegistration:function(){return Promise.resolve(undefined);},getRegistrations:function(){return Promise.resolve([]);},addEventListener:function(){},removeEventListener:function(){},ready:new Promise(function(){})}});}catch(_e){}
  }
}catch(_){}
try{window.open=function(u){try{var abs=toAbs(u);postNav(abs,abs);}catch(_){}return null;};}catch(_){}
try{if(window.fetch){var origFetch=window.fetch.bind(window);window.fetch=function(input,init){try{var rawUrl=typeof input==='string'?input:(input&&input.url?input.url:'');if(rawUrl&&!/^data:|^blob:/i.test(rawUrl)&&!isAppInternal(rawUrl)){var absF=toAbs(rawUrl);if(absF&&!isAppInternal(absF)){var proxied=toProxy(absF);var cleanInit=init&&init.credentials==='include'?Object.assign({},init,{credentials:'omit'}):init;if(typeof input==='string'){return origFetch(proxied,cleanInit);}return origFetch(new Request(proxied,input),cleanInit);}}}catch(_){}return origFetch(input,init);};}}catch(_){}
try{if(window.XMLHttpRequest){var origXhrOpen=window.XMLHttpRequest.prototype.open;var origXhrSend=window.XMLHttpRequest.prototype.send;window.XMLHttpRequest.prototype.open=function(method,url){try{if(url&&!/^data:|^blob:/i.test(String(url))&&!isAppInternal(String(url))){var absX=toAbs(String(url));if(absX&&!isAppInternal(absX)){arguments[1]=toProxy(absX);this.__novaProxiedXhr=true;}}}catch(_){}return origXhrOpen.apply(this,arguments);};window.XMLHttpRequest.prototype.send=function(){try{if(this.__novaProxiedXhr&&this.withCredentials){this.withCredentials=false;}}catch(_){}return origXhrSend.apply(this,arguments);};}}catch(_){}
try{if(window.history){var origPush=window.history.pushState.bind(window.history);var origRepl=window.history.replaceState.bind(window.history);window.history.pushState=function(st,t,u){try{if(u){var rawU=String(u);if(isAppInternal(rawU)){var innerP=unwrapProxy(rawU);if(innerP)postSync(innerP);return origPush(st,t,u);}var absU=toAbs(rawU);if(absU&&!isAppInternal(absU)){postSync(absU);return origPush(st,t,toProxy(absU));}}return origPush(st,t,u);}catch(_){return;}};window.history.replaceState=function(st,t,u){try{if(u){var rawR=String(u);if(isAppInternal(rawR)){var innerR=unwrapProxy(rawR);if(innerR)postSync(innerR);return origRepl(st,t,u);}var absR=toAbs(rawR);if(absR&&!isAppInternal(absR)){postSync(absR);return origRepl(st,t,toProxy(absR));}}return origRepl(st,t,u);}catch(_){return;}};}}catch(_){}
}catch(_){}})();</script>`;

  const navScript = `<script>(function(){try{
var BASE=${jsSafeBase};
var REFRESH=${jsSafeRefresh};
var PROXY_EP=${jsSafeEndpoint};
var toAbs=window.__novaToAbs||function(u){try{return new URL(String(u||''),BASE).href;}catch(_){return String(u||'');}};
var toProxy=window.__novaToProxy||function(u){return u;};
var postNav=window.__novaPostNav||function(url,title){try{if(!/^https?:\\/\\//i.test(url))return;window.parent.postMessage({type:'nova-proxy-navigate',url:url,title:(title||url).trim().slice(0,120)},'*');}catch(_){}};
if(REFRESH){setTimeout(function(){postNav(toAbs(REFRESH),REFRESH);},50);}
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;var raw=a.getAttribute('href')||'';if(!raw||raw.charAt(0)==='#'||/^javascript:/i.test(raw)||/^mailto:/i.test(raw)||/^tel:/i.test(raw))return;var abs=toAbs(raw);if(!/^https?:\\/\\//i.test(abs))return;e.preventDefault();postNav(abs,a.innerText||a.title||abs);},true);
document.addEventListener('submit',function(e){var f=e.target;if(!f||!f.tagName||f.tagName.toLowerCase()!=='form')return;var method=String(f.getAttribute('method')||'get').toLowerCase();var rawAction=f.getAttribute('action')||BASE;var actionUrl=new URL(rawAction,BASE);if(method==='get'){e.preventDefault();try{var fd=new FormData(f);fd.forEach(function(v,k){actionUrl.searchParams.set(String(k),String(v));});postNav(actionUrl.href,actionUrl.hostname||actionUrl.href);}catch(_){}}else{f.setAttribute('action',toProxy(actionUrl.href));}},true);
document.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){var el=e.target;if(!el)return;var tag=(el.tagName||'').toLowerCase();if((tag==='textarea'||el.isContentEditable)&&el.closest&&el.closest('form')){var btn=el.closest('form').querySelector('button[type="submit"],button:not([type])');if(btn){e.preventDefault();btn.click();}}}},true);
var hydrateSvgSprites=function(){try{
  window.__novaLoadedSprites=window.__novaLoadedSprites||{};
  var uses=document.querySelectorAll('svg use');
  if(!uses||!uses.length)return;
  var byFile={};
  for(var i=0;i<uses.length;i++){
    var u=uses[i];
    var href=u.getAttribute('data-nova-use-href')||u.getAttribute('href')||u.getAttribute('xlink:href')||'';
    if(!href||href.charAt(0)==='#')continue;
    var hashIdx=href.indexOf('#');
    if(hashIdx<=0)continue;
    var absFile=toAbs(href.slice(0,hashIdx));
    var symId=href.slice(hashIdx);
    if(!/^https?:\\/\\//i.test(absFile))continue;
    u.setAttribute('href',symId);
    if(u.hasAttribute('xlink:href'))u.setAttribute('xlink:href',symId);
    u.removeAttribute('data-nova-use-href');
    if(!window.__novaLoadedSprites[absFile]){
      byFile[absFile]=true;
    }
  }
  Object.keys(byFile).forEach(function(absFile){
    window.__novaLoadedSprites[absFile]=true;
    fetch(toProxy(absFile)).then(function(r){return r.ok?r.text():'';}).then(function(svgTxt){
      if(!svgTxt||svgTxt.indexOf('<svg')===-1)return;
      var host=document.getElementById('__nova_svg_sprites');
      if(!host){host=document.createElement('div');host.id='__nova_svg_sprites';host.style.display='none';document.body.appendChild(host);}
      var doc=new DOMParser().parseFromString(svgTxt,'image/svg+xml');
      if(doc&&doc.documentElement&&doc.documentElement.nodeName==='svg'){
        host.appendChild(document.importNode(doc.documentElement,true));
      }
    }).catch(function(){});
  });
}catch(_){}};
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',hydrateSvgSprites);}else{hydrateSvgSprites();}
var _svgTimer=0;
if(typeof MutationObserver!=='undefined'&&document.documentElement){
  try{
    var _svgObs=new MutationObserver(function(){if(_svgTimer)return;_svgTimer=setTimeout(function(){_svgTimer=0;hydrateSvgSprites();},120);});
    _svgObs.observe(document.documentElement,{childList:true,subtree:true});
  }catch(_){}
}
try{
  var ssrTarget=document.getElementById('__next')||document.getElementById('__nuxt')||document.getElementById('root')||document.body;
  var ssrInitialText=(ssrTarget&&ssrTarget.innerText)?ssrTarget.innerText.replace(/\\s+/g,'').length:0;
  var ssrHtmlSnapshot=(ssrTarget&&ssrInitialText>350)?ssrTarget.innerHTML:'';
  var ssrTitle=document.title||'';
  if(ssrHtmlSnapshot){
    var errorRe=/Application error:\\s*a client-side exception|a client-side exception has occurred|while loading localhost|__next_error__|404:\\s*This page could not be found/i;
    var restoring=false;
    var checkAndRestoreSsr=function(){
      if(restoring)return;
      var txt=(document.body&&document.body.innerText)||'';
      var tTitle=document.title||'';
      var curLen=txt.replace(/\\s+/g,'').length;
      if(errorRe.test(txt)||errorRe.test(tTitle)||(ssrInitialText>450&&curLen<90)){
        restoring=true;
        try{
          var el=document.getElementById('__next')||document.getElementById('__nuxt')||document.getElementById('root')||document.body;
          if(el){
            el.innerHTML=ssrHtmlSnapshot.replace(/<script[\\s\\S]*?<\\/script>/gi,'');
            try{
              el.querySelectorAll('img.hide-when-no-script, img[src*="grey-placeholder"]').forEach(function(ph){ph.style.display='none';});
              el.querySelectorAll('img[srcset], img[src]').forEach(function(im){if(String(im.src||'').indexOf('grey-placeholder')===-1){im.style.opacity='1';im.removeAttribute('loading');}});
              el.querySelectorAll('[data-component="ad-slot"], [data-testid="ad-unit"]').forEach(function(ad){ad.style.display='none';});
            }catch(_imgErr){}
            hydrateSvgSprites();
            if(ssrTitle&&errorRe.test(document.title||'')){document.title=ssrTitle;}
          }
        }catch(_){}
        setTimeout(function(){restoring=false;},120);
      }
    };
    window.addEventListener('error',function(){setTimeout(checkAndRestoreSsr,30);},true);
    if(typeof MutationObserver!=='undefined'){
      var obs=new MutationObserver(function(){checkAndRestoreSsr();});
      obs.observe(document.documentElement,{childList:true,subtree:true});
      setTimeout(function(){try{obs.disconnect();}catch(_){}},6500);
    }
    setTimeout(checkAndRestoreSsr,180);
    setTimeout(checkAndRestoreSsr,700);
    setTimeout(checkAndRestoreSsr,1800);
  }
}catch(_){}
}catch(_){}})();</script>`;

  let result = cleanHtml;
  if (/<head[\s>]/i.test(result)) {
    if (!/<base\s/i.test(result)) {
      result = result.replace(/<head([^>]*)>/i, `<head$1><base href="${safeBase}" target="_self">${headShim}`);
    } else {
      result = result.replace(/<head([^>]*)>/i, `<head$1>${headShim}`);
    }
  } else {
    result = `<head><base href="${safeBase}" target="_self">${headShim}</head>${result}`;
  }

  if (/<\/body>/i.test(result)) {
    result = result.replace(/<\/body>/i, `${navScript}</body>`);
  } else {
    result += navScript;
  }
  return result;
}

export function resolveWebAddressInput(rawInput: string): string | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return isPublicWebUrl(trimmed) ? trimmed : null;
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#].*)?$/i.test(trimmed)) {
    const candidate = `https://${trimmed}`;
    return isPublicWebUrl(candidate) ? candidate : null;
  }
  return null;
}

export function isMessageHiddenByHistoryControl(params: {
  deletedFor?: string[];
  uid: string;
  clearedAt?: number;
  autoDeleteDays?: number;
  timestamp: number;
  now?: number;
}): boolean {
  const uid = String(params.uid || '').trim();
  if (uid && Array.isArray(params.deletedFor) && params.deletedFor.includes(uid)) {
    return true;
  }
  if (typeof params.clearedAt === 'number' && params.clearedAt > 0 && params.timestamp <= params.clearedAt) {
    return true;
  }
  const days = Number(params.autoDeleteDays || 0);
  if (days > 0) {
    const now = params.now ?? Date.now();
    if (now - params.timestamp > days * 24 * 60 * 60 * 1000) {
      return true;
    }
  }
  return false;
}

export function normalizeLocationUpdatePayload(input: {
  lat?: any;
  lng?: any;
  accuracyMeters?: any;
  city?: any;
  region?: any;
  country?: any;
  displayAddress?: any;
  source?: any;
}): {
  lat: number;
  lng: number;
  accuracyMeters?: number;
  city?: string;
  region?: string;
  country?: string;
  displayAddress: string;
  source: 'gps' | 'ip' | 'manual';
} | null {
  const latNum = Number(input?.lat);
  const lngNum = Number(input?.lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return null;
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) return null;

  const lat = Math.round(latNum * 1e6) / 1e6;
  const lng = Math.round(lngNum * 1e6) / 1e6;
  const accRaw = Number(input?.accuracyMeters);
  const accuracyMeters = Number.isFinite(accRaw) && accRaw >= 0 ? Math.round(accRaw) : undefined;
  const city = String(input?.city || '').trim().slice(0, 80) || undefined;
  const region = String(input?.region || '').trim().slice(0, 80) || undefined;
  const country = String(input?.country || '').trim().slice(0, 80) || undefined;
  const rawAddr = String(input?.displayAddress || '').trim().slice(0, 220);
  const fallbackAddr = [city, region, country].filter(Boolean).join(', ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  const rawSource = String(input?.source || 'gps').toLowerCase();
  const source: 'gps' | 'ip' | 'manual' =
    rawSource === 'ip' ? 'ip' : rawSource === 'manual' ? 'manual' : 'gps';

  return {
    lat,
    lng,
    ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
    ...(city ? { city } : {}),
    ...(region ? { region } : {}),
    ...(country ? { country } : {}),
    displayAddress: rawAddr || fallbackAddr,
    source
  };
}

export const PROBLEM_REPORT_TARGET_EMAIL = 'parknovaserver@gmail.com';

export function buildReportGmailComposeUrl(
  params: {
    targetGmail?: string;
    reporterName: string;
    reporterUsername: string;
    reporterEmail?: string;
    category: string;
    message: string;
  }
): string {
  const to = String(params.targetGmail || PROBLEM_REPORT_TARGET_EMAIL).trim();
  const subject = `[NOVA Problem Report] ${params.category || 'General'} - @${params.reporterUsername || 'member'}`;
  const body = [
    `Reporter: ${params.reporterName || 'NOVA Member'} (@${params.reporterUsername || 'member'})`,
    params.reporterEmail ? `User Email: ${params.reporterEmail}` : '',
    `Category: ${params.category || 'General'}`,
    '',
    'Problem Description:',
    String(params.message || '').trim()
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function splitWatchVideosAndShorts<
  T extends { videoId: string; isShort?: boolean; lengthText?: string }
>(items: T[]): { videos: T[]; shorts: T[] } {
  const videos: T[] = [];
  const shorts: T[] = [];
  const seen = new Set<string>();
  for (const item of items || []) {
    if (!item?.videoId || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    const len = String(item.lengthText || '').trim().toLowerCase();
    const isShort = Boolean(item.isShort) || len === 'shorts' || len === 'short';
    if (isShort) {
      shorts.push({ ...item, isShort: true });
    } else {
      videos.push(item);
    }
  }
  return { videos, shorts };
}

export function getWatchSpeedEngineStatus(
  rate: number,
  isPlaying: boolean
): {
  mode: 'paused' | 'slow-duty' | 'native' | 'turbo';
  label: string;
} {
  const plan = computeWatchHybridSpeedPlan(rate);
  if (plan.shouldPause) {
    return { mode: 'paused', label: '0.00x (Paused)' };
  }
  if (plan.extraRatePerSec > 0) {
    return {
      mode: 'turbo',
      label: `${plan.requestedRate.toFixed(2)}x (${isPlaying ? 'Turbo Engine' : 'Turbo Ready'})`
    };
  }
  if (plan.useDutyCycle) {
    return {
      mode: 'slow-duty',
      label: `${plan.requestedRate.toFixed(2)}x (Ultra Slow)`
    };
  }
  return { mode: 'native', label: `${plan.requestedRate.toFixed(2)}x` };
}

export interface ChatHistoryExportMessage {
  id: string;
  senderId: string;
  text?: string;
  mediaUrl?: string;
  isVideo?: boolean;
  audioUrl?: string;
  messageType?: string;
  sticker?: { label?: string };
  sharedContent?: { type?: string; title?: string };
  deleted?: boolean;
  timestamp: number;
}

export function buildChatHistoryFilename(partnerUsername: string, exportedAt = Date.now()): string {
  const cleanUser = String(partnerUsername || 'contact')
    .trim()
    .replace(/^@/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'contact';
  const dateStr = new Date(exportedAt).toISOString().slice(0, 10);
  return `nova-chat-${cleanUser}-${dateStr}.txt`;
}

export function formatChatHistoryText(params: {
  currentUser: { uid: string; fullName: string; username: string };
  partnerUser: { uid: string; fullName: string; username: string };
  messages: ChatHistoryExportMessage[];
  exportedAt?: number;
}): string {
  const exportedAt = params.exportedAt ?? Date.now();
  const sorted = [...(params.messages || [])].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  const formatStamp = (ts: number) => {
    const d = new Date(ts || 0);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const lines: string[] = [
    'NOVA Encrypted Chat History',
    `Participants: ${params.currentUser.fullName} (@${params.currentUser.username}) <-> ${params.partnerUser.fullName} (@${params.partnerUser.username})`,
    `Exported: ${new Date(exportedAt).toISOString()}`,
    `Total Messages: ${sorted.length}`,
    '----------------------------------------'
  ];

  if (sorted.length === 0) {
    lines.push('No messages in this conversation yet.');
    return lines.join('\n');
  }

  for (const m of sorted) {
    const isMine = m.senderId === params.currentUser.uid;
    const senderLabel = isMine
      ? `${params.currentUser.fullName} (@${params.currentUser.username})`
      : `${params.partnerUser.fullName} (@${params.partnerUser.username})`;

    let body = '';
    if (m.deleted) {
      body = '[Message deleted]';
    } else if (m.messageType === 'sticker' || m.sticker) {
      body = `[Sticker: ${m.sticker?.label || 'Sticker'}]`;
    } else if (m.audioUrl) {
      body = m.text && m.text !== '🎤 Voice message' ? `[Voice note] ${m.text}` : '[Voice note]';
    } else if (m.mediaUrl) {
      const kind = m.isVideo ? 'Video' : 'Photo';
      body = m.text && !/^(📷 Photo|🎥 Video)$/.test(m.text) ? `[${kind}] ${m.text}` : `[${kind}]`;
    } else if (m.sharedContent) {
      body = `[Shared ${m.sharedContent.type || 'content'}${m.sharedContent.title ? `: ${m.sharedContent.title}` : ''}]${m.text ? ` ${m.text}` : ''}`;
    } else {
      body = String(m.text || '').trim() || '[Empty message]';
    }

    lines.push(`[${formatStamp(m.timestamp)}] ${senderLabel}: ${body}`);
  }

  return lines.join('\n');
}

export interface StoryReactionInput {
  uid: string;
  fullName: string;
  username: string;
  avatar: string;
  emoji: string;
  reactedAt?: number;
}

export function upsertStoryReaction(
  existing: StoryReactionInput[] | undefined,
  reaction: StoryReactionInput
): {
  reactions: Array<Required<StoryReactionInput>>;
  userReaction: Required<StoryReactionInput>;
} {
  const cleanEmoji = String(reaction.emoji || '').trim().slice(0, 12) || '❤️';
  const entry: Required<StoryReactionInput> = {
    uid: String(reaction.uid || '').trim(),
    fullName: String(reaction.fullName || 'NOVA Member').trim(),
    username: String(reaction.username || 'member').trim(),
    avatar: String(reaction.avatar || ''),
    emoji: cleanEmoji,
    reactedAt: Number(reaction.reactedAt) || Date.now()
  };
  const next = Array.isArray(existing)
    ? existing
        .filter((r) => r && r.uid && r.uid !== entry.uid)
        .map((r) => ({
          uid: r.uid,
          fullName: r.fullName,
          username: r.username,
          avatar: r.avatar,
          emoji: r.emoji,
          reactedAt: Number(r.reactedAt) || Date.now()
        }))
    : [];
  next.unshift(entry);
  return { reactions: next, userReaction: entry };
}

export function getViewerStoryReaction(
  reactions: Array<{ uid: string; emoji: string; reactedAt?: number }> | undefined,
  viewerUid?: string | null
): { emoji: string; reactedAt?: number } | null {
  if (!viewerUid || !Array.isArray(reactions)) return null;
  const hit = reactions.find((r) => r && r.uid === viewerUid && r.emoji);
  return hit ? { emoji: hit.emoji, reactedAt: hit.reactedAt } : null;
}

export function rankWatchRecommendations<
  T extends { videoId: string; title: string; channel: string; category?: string; isShort?: boolean }
>(params: {
  items: T[];
  history: Array<{ videoId: string; title: string; channel: string; category?: string; watchCount?: number; watchedAt?: number }>;
  searchQueries?: string[];
}): { ranked: T[]; topInterestTopic: string | null } {
  const items = Array.isArray(params.items) ? params.items : [];
  const history = Array.isArray(params.history) ? params.history : [];
  const queries = Array.isArray(params.searchQueries) ? params.searchQueries : [];

  if (history.length === 0 && queries.length === 0) {
    return { ranked: [...items], topInterestTopic: null };
  }

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'from', 'official', 'video', 'shorts', 'short',
    'new', 'full', 'song', 'songs', 'best', 'top', 'latest', '2024', '2025', '2026', 'hindi', 'in', 'of', 'on', 'to', 'a'
  ]);

  const keywordWeights = new Map<string, number>();
  const channelWeights = new Map<string, number>();
  const watchedIds = new Set<string>();

  const bumpWords = (text: string, weight: number) => {
    const tokens = String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stopWords.has(w));
    for (const w of tokens) {
      keywordWeights.set(w, (keywordWeights.get(w) || 0) + weight);
    }
  };

  for (const h of history) {
    if (h.videoId) watchedIds.add(h.videoId);
    const mult = Math.min(5, Math.max(1, Number(h.watchCount || 1)));
    const ch = String(h.channel || '').trim().toLowerCase();
    if (ch) channelWeights.set(ch, (channelWeights.get(ch) || 0) + 4 * mult);
    if (h.category) bumpWords(h.category, 3 * mult);
    bumpWords(h.title, 2 * mult);
  }

  for (const q of queries) {
    bumpWords(q, 2.5);
  }

  let topInterestTopic: string | null = null;
  let bestWordWeight = 0;
  for (const [word, weight] of keywordWeights.entries()) {
    if (weight > bestWordWeight) {
      bestWordWeight = weight;
      topInterestTopic = word;
    }
  }

  const scored = items.map((item, idx) => {
    let score = Math.max(0, items.length - idx) * 0.05;
    const ch = String(item.channel || '').trim().toLowerCase();
    if (ch && channelWeights.has(ch)) {
      score += channelWeights.get(ch)!;
    }
    const text = `${item.title || ''} ${item.category || ''}`.toLowerCase();
    for (const [kw, w] of keywordWeights.entries()) {
      if (text.includes(kw)) score += w;
    }
    // Slightly demote already-watched exact IDs so fresh related picks surface first
    if (watchedIds.has(item.videoId)) {
      score -= 1.5;
    }
    return { item, score, idx };
  });

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
  return {
    ranked: scored.map((s) => s.item),
    topInterestTopic
  };
}

export function formatWhatsAppDirectUrl(
  rawPhone?: string | null,
  text?: string | null,
  defaultCountryCode = '91',
  target: 'wa_me' | 'web' | 'app_scheme' = 'wa_me'
): { normalizedDigits: string; href: string } {
  let digits = String(rawPhone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10) {
    digits = `${String(defaultCountryCode || '91').replace(/\D/g, '')}${digits}`;
  }
  const message = String(text || '').trim();
  if (target === 'web') {
    const base = digits
      ? `https://web.whatsapp.com/send?phone=${encodeURIComponent(digits)}${message ? `&text=${encodeURIComponent(message)}` : ''}`
      : `https://web.whatsapp.com/`;
    return { normalizedDigits: digits, href: base };
  }
  if (target === 'app_scheme') {
    const base = digits
      ? `whatsapp://send?phone=${encodeURIComponent(digits)}${message ? `&text=${encodeURIComponent(message)}` : ''}`
      : `whatsapp://send${message ? `?text=${encodeURIComponent(message)}` : ''}`;
    return { normalizedDigits: digits, href: base };
  }
  const base = digits
    ? `https://wa.me/${encodeURIComponent(digits)}${message ? `?text=${encodeURIComponent(message)}` : ''}`
    : `https://wa.me/${message ? `?text=${encodeURIComponent(message)}` : ''}`;
  return { normalizedDigits: digits, href: base };
}

export type MessageReceiptState = 'sending' | 'sent' | 'delivered' | 'read';

export function resolveMessageReceiptStatus(
  msg: {
    id?: string;
    senderId: string;
    receiverId: string;
    readBy?: string[];
    readAt?: number;
    deliveredAt?: number;
  },
  currentUid: string,
  isPartnerOnline: boolean = false
): {
  state: MessageReceiptState;
  label: string;
  title: string;
} {
  if (!msg || msg.senderId !== currentUid) {
    return { state: 'sent', label: '', title: '' };
  }
  if (typeof msg.id === 'string' && msg.id.startsWith('temp_')) {
    return { state: 'sending', label: 'Sending', title: 'Sending message...' };
  }
  const readers = Array.isArray(msg.readBy) ? msg.readBy : [];
  const isRead =
    Boolean(msg.readAt) ||
    readers.includes(msg.receiverId) ||
    readers.filter((u) => u && u !== msg.senderId).length > 0;
  if (isRead) {
    const timeLabel = msg.readAt
      ? new Date(msg.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
    return {
      state: 'read',
      label: 'Read',
      title: timeLabel ? `Read at ${timeLabel}` : 'Read by recipient'
    };
  }
  if (msg.deliveredAt || isPartnerOnline) {
    return { state: 'delivered', label: 'Delivered', title: 'Delivered to recipient' };
  }
  return { state: 'sent', label: 'Sent', title: 'Sent to server' };
}

export function summarizeStoryReactions(
  reactions: Array<{ uid: string; emoji: string }> | undefined
): {
  total: number;
  groups: Array<{ emoji: string; count: number }>;
} {
  if (!Array.isArray(reactions) || reactions.length === 0) {
    return { total: 0, groups: [] };
  }
  const counts = new Map<string, number>();
  let total = 0;
  for (const r of reactions) {
    const emoji = String(r?.emoji || '').trim();
    if (!emoji) continue;
    total += 1;
    counts.set(emoji, (counts.get(emoji) || 0) + 1);
  }
  const groups = Array.from(counts.entries())
    .map(([emoji, count]) => ({ emoji, count }))
    .sort((a, b) => b.count - a.count);
  return { total, groups };
}

function normalizeYouTubeMediaUrl(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  return s;
}

function extractYtInitialDataJson(html: string): any | null {
  if (!html || typeof html !== 'string') return null;
  const match =
    html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) ||
    html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
  if (!match || !match[1]) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function readYtNodeText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node.trim();
  if (typeof node.simpleText === 'string') return node.simpleText.trim();
  if (typeof node.content === 'string') return node.content.trim();
  if (Array.isArray(node.runs)) {
    return node.runs.map((r: any) => String(r?.text || '')).join('').trim();
  }
  return '';
}

export interface ParsedYouTubeChannelIdentifier {
  type: 'handle' | 'channelId' | 'custom' | 'user';
  value: string;
  canonicalPath: string;
}

export function extractYouTubeChannelIdentifier(
  input?: string | null
): ParsedYouTubeChannelIdentifier | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  if (/^@[A-Za-z0-9_.-]{2,80}$/.test(raw)) {
    return { type: 'handle', value: raw, canonicalPath: `/${raw}` };
  }

  if (/^UC[A-Za-z0-9_-]{18,30}$/.test(raw)) {
    return { type: 'channelId', value: raw, canonicalPath: `/channel/${raw}` };
  }

  const handleMatch = raw.match(/(?:youtube\.com)\/(@[A-Za-z0-9_.-]{2,80})/i);
  if (handleMatch && handleMatch[1]) {
    return { type: 'handle', value: handleMatch[1], canonicalPath: `/${handleMatch[1]}` };
  }

  const chanIdMatch = raw.match(/(?:youtube\.com)\/channel\/(UC[A-Za-z0-9_-]{18,30})/i);
  if (chanIdMatch && chanIdMatch[1]) {
    return {
      type: 'channelId',
      value: chanIdMatch[1],
      canonicalPath: `/channel/${chanIdMatch[1]}`
    };
  }

  const customMatch = raw.match(/(?:youtube\.com)\/(c|user)\/([A-Za-z0-9_.-]{2,80})/i);
  if (customMatch && customMatch[2]) {
    const kind = customMatch[1].toLowerCase() === 'user' ? 'user' : 'custom';
    return {
      type: kind,
      value: customMatch[2],
      canonicalPath: `/${customMatch[1].toLowerCase()}/${customMatch[2]}`
    };
  }

  return null;
}

export function parseYouTubeSearchChannelsHtml(
  html: string,
  limit = 6
): Array<{
  channelId: string;
  title: string;
  handle: string;
  url: string;
  subscriberCountText: string;
  videoCountText?: string;
  description?: string;
  avatar: string;
  verified?: boolean;
}> {
  const data = extractYtInitialDataJson(html);
  if (!data) return [];

  const channels: Array<{
    channelId: string;
    title: string;
    handle: string;
    url: string;
    subscriberCountText: string;
    videoCountText?: string;
    description?: string;
    avatar: string;
    verified?: boolean;
  }> = [];
  const seen = new Set<string>();

  const walk = (obj: any) => {
    if (!obj || typeof obj !== 'object' || channels.length >= limit) return;
    if (obj.channelRenderer && typeof obj.channelRenderer === 'object') {
      const c = obj.channelRenderer;
      const cid = String(c.channelId || c.navigationEndpoint?.browseEndpoint?.browseId || '').trim();
      const title = readYtNodeText(c.title) || 'YouTube Channel';
      if ((cid || title) && !seen.has(cid || title.toLowerCase())) {
        seen.add(cid || title.toLowerCase());
        const canon = String(
          c.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl ||
            c.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url ||
            (cid ? `/channel/${cid}` : '')
        ).trim();
        const textA = readYtNodeText(c.subscriberCountText);
        const textB = readYtNodeText(c.videoCountText);
        const candidates = [textA, textB].filter(Boolean);
        let handle = '';
        let subscriberCountText = '';
        let videoCountText = '';

        for (const t of candidates) {
          if (t.startsWith('@') && !handle) handle = t;
          else if (/subscriber/i.test(t) && !subscriberCountText) subscriberCountText = t;
          else if (/video/i.test(t) && !videoCountText) videoCountText = t;
        }
        if (!handle && canon.startsWith('/@')) {
          handle = canon.slice(1);
        }
        if (!subscriberCountText && textA && !textA.startsWith('@')) {
          subscriberCountText = textA;
        }
        if (!subscriberCountText) {
          subscriberCountText = 'YouTube Channel';
        }

        const thumbs = Array.isArray(c.thumbnail?.thumbnails) ? c.thumbnail.thumbnails : [];
        const avatar = normalizeYouTubeMediaUrl(thumbs[thumbs.length - 1]?.url || thumbs[0]?.url);
        const description = readYtNodeText(c.descriptionSnippet);
        const verified = Array.isArray(c.ownerBadges) && c.ownerBadges.length > 0;
        const url = canon
          ? canon.startsWith('http')
            ? canon
            : `https://www.youtube.com${canon.startsWith('/') ? '' : '/'}${canon}`
          : cid
          ? `https://www.youtube.com/channel/${cid}`
          : '';

        channels.push({
          channelId: cid || handle || title,
          title,
          handle: handle || (cid ? cid : ''),
          url,
          subscriberCountText,
          ...(videoCountText ? { videoCountText } : {}),
          ...(description ? { description } : {}),
          avatar,
          ...(verified ? { verified } : {})
        });
      }
      return;
    }

    if (Array.isArray(obj)) {
      for (const item of obj) walk(item);
      return;
    }
    for (const key of Object.keys(obj)) {
      walk(obj[key]);
    }
  };

  walk(data);
  return channels;
}

export function parseYouTubeChannelHtml(
  videosHtml: string,
  shortsHtml?: string
): {
  channel: {
    channelId: string;
    title: string;
    handle: string;
    url: string;
    subscriberCountText: string;
    videoCountText?: string;
    description: string;
    avatar: string;
    banner?: string;
    verified?: boolean;
  } | null;
  videos: Array<{
    videoId: string;
    title: string;
    channel: string;
    channelId?: string;
    channelUrl?: string;
    viewCountText: string;
    publishedTimeText: string;
    lengthText: string;
    thumb: string;
    isShort?: boolean;
  }>;
  shorts: Array<{
    videoId: string;
    title: string;
    channel: string;
    channelId?: string;
    channelUrl?: string;
    viewCountText: string;
    publishedTimeText: string;
    lengthText: string;
    thumb: string;
    isShort?: boolean;
  }>;
} {
  const data = extractYtInitialDataJson(videosHtml) || extractYtInitialDataJson(shortsHtml || '');
  if (!data) {
    return { channel: null, videos: [], shorts: [] };
  }

  const meta = data.metadata?.channelMetadataRenderer || {};
  const ph = data.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || null;
  const c4 = data.header?.c4TabbedHeaderRenderer || null;

  const title =
    readYtNodeText(ph?.title?.dynamicTextViewModel?.text) ||
    readYtNodeText(c4?.title) ||
    String(meta.title || data.header?.pageHeaderRenderer?.pageTitle || '').trim() ||
    'YouTube Channel';

  const channelId = String(meta.externalId || c4?.channelId || '').trim();
  const ownerUrl = Array.isArray(meta.ownerUrls) && meta.ownerUrls[0] ? String(meta.ownerUrls[0]).replace(/^http:\/\//i, 'https://') : '';
  const vanityUrl = String(meta.vanityChannelUrl || '').replace(/^http:\/\//i, 'https://');

  let handle = '';
  let subscriberCountText = '';
  let videoCountText = '';

  const rows = ph?.metadata?.contentMetadataViewModel?.metadataRows;
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const parts = Array.isArray(row?.metadataParts) ? row.metadataParts : [];
      for (const part of parts) {
        const textVal = readYtNodeText(part?.text);
        if (!textVal) continue;
        if (textVal.startsWith('@') && !handle) handle = textVal;
        else if (/subscriber/i.test(textVal) && !subscriberCountText) subscriberCountText = textVal;
        else if (/video/i.test(textVal) && !videoCountText) videoCountText = textVal;
      }
    }
  }

  if (c4) {
    const c4Handle = readYtNodeText(c4.channelHandleText);
    const c4Sub = readYtNodeText(c4.subscriberCountText);
    const c4Vid = readYtNodeText(c4.videosCountText);
    if (!handle && c4Handle) handle = c4Handle;
    if (!subscriberCountText && c4Sub) subscriberCountText = c4Sub;
    if (!videoCountText && c4Vid) videoCountText = c4Vid;
  }

  if (!handle) {
    const matchHandle = (vanityUrl || ownerUrl).match(/\/(@[A-Za-z0-9_.-]+)/);
    if (matchHandle) handle = matchHandle[1];
  }

  const phAvatarSources = ph?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources;
  const c4AvatarSources = c4?.avatar?.thumbnails;
  const metaAvatarSources = meta?.avatar?.thumbnails;
  const avatarArr = Array.isArray(phAvatarSources) && phAvatarSources.length > 0
    ? phAvatarSources
    : Array.isArray(c4AvatarSources) && c4AvatarSources.length > 0
    ? c4AvatarSources
    : Array.isArray(metaAvatarSources)
    ? metaAvatarSources
    : [];
  const avatar = normalizeYouTubeMediaUrl(avatarArr[avatarArr.length - 1]?.url || avatarArr[0]?.url);

  const phBannerSources = ph?.banner?.imageBannerViewModel?.image?.sources;
  const c4BannerSources = c4?.banner?.thumbnails;
  const bannerArr = Array.isArray(phBannerSources) && phBannerSources.length > 0
    ? phBannerSources
    : Array.isArray(c4BannerSources)
    ? c4BannerSources
    : [];
  const banner = normalizeYouTubeMediaUrl(bannerArr[bannerArr.length - 1]?.url || bannerArr[0]?.url);

  const description =
    readYtNodeText(ph?.description?.descriptionPreviewViewModel?.description) ||
    String(meta.description || '').trim();

  const attachmentRuns = ph?.title?.dynamicTextViewModel?.text?.attachmentRuns;
  const verified =
    (Array.isArray(attachmentRuns) && attachmentRuns.some((a: any) => JSON.stringify(a).includes('CHECK_CIRCLE'))) ||
    (Array.isArray(c4?.badges) && c4.badges.length > 0);

  const canonicalUrl =
    vanityUrl ||
    ownerUrl ||
    (handle ? `https://www.youtube.com/${handle.startsWith('@') ? handle : `@${handle}`}` : '') ||
    (channelId ? `https://www.youtube.com/channel/${channelId}` : '');

  const channelProfile = {
    channelId: channelId || handle || title,
    title,
    handle: handle || channelId || title,
    url: canonicalUrl,
    subscriberCountText: subscriberCountText || 'Creator Channel',
    ...(videoCountText ? { videoCountText } : {}),
    description,
    avatar,
    ...(banner ? { banner } : {}),
    ...(verified ? { verified } : {})
  };

  const videos: Array<{
    videoId: string;
    title: string;
    channel: string;
    channelId?: string;
    channelUrl?: string;
    viewCountText: string;
    publishedTimeText: string;
    lengthText: string;
    thumb: string;
    isShort?: boolean;
  }> = [];
  const seenVideos = new Set<string>();

  const walkVideos = (obj: any) => {
    if (!obj || typeof obj !== 'object' || videos.length >= 30) return;

    if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
      const l = obj.lockupViewModel;
      const vid = String(
        l.contentId || l.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId || ''
      ).trim();
      const contentType = String(l.contentType || '');
      if (
        /^[A-Za-z0-9_-]{11}$/.test(vid) &&
        (!contentType || contentType.includes('VIDEO')) &&
        !seenVideos.has(vid)
      ) {
        seenVideos.add(vid);
        const lm = l.metadata?.lockupMetadataViewModel;
        const vidTitle = readYtNodeText(lm?.title) || 'YouTube Video';
        const metaRows = Array.isArray(lm?.metadata?.contentMetadataViewModel?.metadataRows)
          ? lm.metadata.contentMetadataViewModel.metadataRows
          : [];
        const flatParts: string[] = [];
        for (const r of metaRows) {
          const parts = Array.isArray(r?.metadataParts) ? r.metadataParts : [];
          for (const p of parts) {
            const t = readYtNodeText(p?.text);
            if (t) flatParts.push(t);
          }
        }
        const viewCountText = flatParts[0] ? (/view/i.test(flatParts[0]) ? flatParts[0] : `${flatParts[0]} views`) : 'YouTube';
        const publishedTimeText = flatParts[1] || 'Recent';

        let lengthText = 'HD';
        const overlays = l.contentImage?.thumbnailViewModel?.overlays;
        if (Array.isArray(overlays)) {
          for (const ov of overlays) {
            const badgeText = readYtNodeText(
              ov?.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel?.text
            );
            if (badgeText) {
              lengthText = badgeText;
              break;
            }
          }
        }

        const sources = Array.isArray(l.contentImage?.thumbnailViewModel?.image?.sources)
          ? l.contentImage.thumbnailViewModel.image.sources
          : [];
        const thumb = normalizeYouTubeMediaUrl(
          sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
        );

        videos.push({
          videoId: vid,
          title: vidTitle,
          channel: title,
          channelId: channelProfile.channelId,
          channelUrl: canonicalUrl,
          viewCountText,
          publishedTimeText,
          lengthText,
          thumb
        });
      }
      return;
    }

    const vr = obj.videoRenderer || obj.gridVideoRenderer;
    if (vr && typeof vr === 'object') {
      const vid = String(vr.videoId || '').trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seenVideos.has(vid)) {
        seenVideos.add(vid);
        const thumbs = Array.isArray(vr.thumbnail?.thumbnails) ? vr.thumbnail.thumbnails : [];
        const thumb = normalizeYouTubeMediaUrl(
          thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
        );
        const lengthText = readYtNodeText(vr.lengthText) || 'HD';
        videos.push({
          videoId: vid,
          title: readYtNodeText(vr.title) || 'YouTube Video',
          channel: title,
          channelId: channelProfile.channelId,
          channelUrl: canonicalUrl,
          viewCountText: readYtNodeText(vr.shortViewCountText) || readYtNodeText(vr.viewCountText) || 'YouTube',
          publishedTimeText: readYtNodeText(vr.publishedTimeText) || 'Recent',
          lengthText,
          thumb
        });
      }
      return;
    }

    if (Array.isArray(obj)) {
      for (const item of obj) walkVideos(item);
      return;
    }
    for (const key of Object.keys(obj)) {
      walkVideos(obj[key]);
    }
  };

  walkVideos(data.contents || data);

  const shortsSourceData = (shortsHtml && extractYtInitialDataJson(shortsHtml)) || data;
  const shorts: Array<{
    videoId: string;
    title: string;
    channel: string;
    channelId?: string;
    channelUrl?: string;
    viewCountText: string;
    publishedTimeText: string;
    lengthText: string;
    thumb: string;
    isShort?: boolean;
  }> = [];
  const seenShorts = new Set<string>();

  const walkShorts = (obj: any) => {
    if (!obj || typeof obj !== 'object' || shorts.length >= 24) return;
    if (obj.shortsLockupViewModel && typeof obj.shortsLockupViewModel === 'object') {
      const s = obj.shortsLockupViewModel;
      const tapUrl = String(s.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata?.url || '');
      const vidMatch = tapUrl.match(/\/shorts\/([A-Za-z0-9_-]{11})/);
      const vid = String(
        s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || (vidMatch ? vidMatch[1] : '')
      ).trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seenShorts.has(vid)) {
        seenShorts.add(vid);
        const sources = Array.isArray(s.thumbnail?.sources) ? s.thumbnail.sources : [];
        const thumb = normalizeYouTubeMediaUrl(
          sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
        );
        shorts.push({
          videoId: vid,
          title: readYtNodeText(s.overlayMetadata?.primaryText) || 'YouTube Short',
          channel: title,
          channelId: channelProfile.channelId,
          channelUrl: canonicalUrl,
          viewCountText: readYtNodeText(s.overlayMetadata?.secondaryText) || 'Shorts',
          publishedTimeText: 'Short',
          lengthText: 'Shorts',
          thumb,
          isShort: true
        });
      }
      return;
    }

    if (obj.reelItemRenderer && typeof obj.reelItemRenderer === 'object') {
      const r = obj.reelItemRenderer;
      const vid = String(r.videoId || r.navigationEndpoint?.reelWatchEndpoint?.videoId || '').trim();
      if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seenShorts.has(vid)) {
        seenShorts.add(vid);
        const thumbs = Array.isArray(r.thumbnail?.thumbnails) ? r.thumbnail.thumbnails : [];
        const thumb = normalizeYouTubeMediaUrl(
          thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
        );
        shorts.push({
          videoId: vid,
          title: readYtNodeText(r.headline) || 'YouTube Short',
          channel: title,
          channelId: channelProfile.channelId,
          channelUrl: canonicalUrl,
          viewCountText: readYtNodeText(r.viewCountText) || 'Shorts',
          publishedTimeText: 'Short',
          lengthText: 'Shorts',
          thumb,
          isShort: true
        });
      }
      return;
    }

    if (Array.isArray(obj)) {
      for (const item of obj) walkShorts(item);
      return;
    }
    for (const key of Object.keys(obj)) {
      walkShorts(obj[key]);
    }
  };

  walkShorts(shortsSourceData.contents || shortsSourceData);

  return {
    channel: channelProfile,
    videos,
    shorts
  };
}

export type NovaInAppUrlAction =
  | { kind: 'nova_shared'; contentType: 'reel' | 'post' | 'story'; id: string; url: string }
  | { kind: 'youtube_video'; videoId: string; url: string }
  | { kind: 'youtube_channel'; identifier: ParsedYouTubeChannelIdentifier; url: string }
  | { kind: 'whatsapp'; phoneDigits: string; text: string; url: string }
  | { kind: 'web'; url: string }
  | { kind: 'invalid'; url: string };

export function classifyNovaInAppUrl(rawInput?: string | null): NovaInAppUrlAction {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return { kind: 'invalid', url: '' };

  if (/^whatsapp:\/\//i.test(trimmed)) {
    try {
      const fake = new URL(trimmed.replace(/^whatsapp:\/\//i, 'https://whatsapp.local/'));
      const phoneDigits = normalizePhoneDigits(fake.searchParams.get('phone'));
      const text = fake.searchParams.get('text') || '';
      return { kind: 'whatsapp', phoneDigits, text, url: trimmed };
    } catch {
      return { kind: 'whatsapp', phoneDigits: '', text: '', url: trimmed };
    }
  }

  const resolvedUrl = resolveWebAddressInput(trimmed) || (/^https?:\/\//i.test(trimmed) ? trimmed : '');
  if (!resolvedUrl) {
    const bareChannel = extractYouTubeChannelIdentifier(trimmed);
    if (bareChannel) {
      return {
        kind: 'youtube_channel',
        identifier: bareChannel,
        url: `https://www.youtube.com${bareChannel.canonicalPath}`
      };
    }
    return { kind: 'invalid', url: trimmed };
  }

  try {
    const parsed = new URL(resolvedUrl);
    const host = parsed.hostname.toLowerCase();

    // 1. NOVA deep links (?reel= / ?post= / ?story=)
    const reelId = parsed.searchParams.get('reel');
    if (reelId) return { kind: 'nova_shared', contentType: 'reel', id: reelId, url: resolvedUrl };
    const postId = parsed.searchParams.get('post');
    if (postId) return { kind: 'nova_shared', contentType: 'post', id: postId, url: resolvedUrl };
    const storyId = parsed.searchParams.get('story');
    if (storyId) return { kind: 'nova_shared', contentType: 'story', id: storyId, url: resolvedUrl };

    // 2. WhatsApp links (wa.me, api.whatsapp.com, web.whatsapp.com)
    if (/(?:^|\.)(?:wa\.me|whatsapp\.com)$/i.test(host)) {
      const pathDigits = host === 'wa.me' ? normalizePhoneDigits(parsed.pathname) : '';
      const phoneDigits = normalizePhoneDigits(parsed.searchParams.get('phone')) || pathDigits;
      const text = parsed.searchParams.get('text') || '';
      return { kind: 'whatsapp', phoneDigits, text, url: resolvedUrl };
    }

    // 3. YouTube Video or Channel
    if (/(?:^|\.)(?:youtube\.com|youtu\.be)$/i.test(host)) {
      const ytVid = extractYouTubeVideoId(resolvedUrl);
      if (ytVid) {
        return { kind: 'youtube_video', videoId: ytVid, url: resolvedUrl };
      }
      const ytChan = extractYouTubeChannelIdentifier(resolvedUrl);
      if (ytChan) {
        return { kind: 'youtube_channel', identifier: ytChan, url: resolvedUrl };
      }
    }

    return { kind: 'web', url: resolvedUrl };
  } catch {
    return { kind: 'invalid', url: trimmed };
  }
}

export function extractUrlsFromText(
  text?: string | null
): Array<{ type: 'text' | 'url'; value: string }> {
  const raw = String(text || '');
  if (!raw) return [];
  const urlRe = /(?:https?:\/\/|whatsapp:\/\/)[^\s<>"{}|\\^`[\]]+/gi;
  const parts: Array<{ type: 'text' | 'url'; value: string }> = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  const pushText = (val: string) => {
    if (!val) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.type === 'text') {
      prev.value += val;
    } else {
      parts.push({ type: 'text', value: val });
    }
  };

  while ((m = urlRe.exec(raw)) !== null) {
    if (m.index > lastIndex) {
      pushText(raw.slice(lastIndex, m.index));
    }
    let cleanUrl = m[0];
    let trailing = '';
    while (/[.,!?;:)\]]$/.test(cleanUrl)) {
      if (cleanUrl.endsWith(')') && (cleanUrl.match(/\(/g) || []).length >= (cleanUrl.match(/\)/g) || []).length) {
        break;
      }
      trailing = cleanUrl.slice(-1) + trailing;
      cleanUrl = cleanUrl.slice(0, -1);
    }
    if (cleanUrl) {
      parts.push({ type: 'url', value: cleanUrl });
    }
    if (trailing) {
      pushText(trailing);
    }
    lastIndex = urlRe.lastIndex;
  }

  if (lastIndex < raw.length) {
    pushText(raw.slice(lastIndex));
  }
  return parts;
}

/**
 * High-clarity WebRTC voice/video call audio capture constraints (48kHz mono speech + hardware AEC).
 */
export function buildHdCallAudioConstraints(noiseIsolation: boolean): MediaTrackConstraints {
  return {
    echoCancellation: true,
    noiseSuppression: Boolean(noiseIsolation),
    autoGainControl: Boolean(noiseIsolation),
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
  };
}

/**
 * Tunes the WebRTC Opus codec fmtp line for clear full-band speech:
 * - minptime=10 for low latency
 * - useinbandfec=1 to mask packet loss without robotic choppiness
 * - usedtx=0 so silence suppression never clips word starts or breaths
 * - maxaveragebitrate=64000 for crisp voice fidelity alongside video
 */
export function optimizeOpusCallSdp(sdp: string): string {
  const raw = String(sdp || '');
  if (!raw) return raw;
  const lineSep = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);

  let opusPayloadType = '';
  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPayloadType = match[1];
      break;
    }
  }
  if (!opusPayloadType) return raw;

  const opusParams: Array<[string, string]> = [
    ['minptime', '10'],
    ['useinbandfec', '1'],
    ['usedtx', '0'],
    ['maxaveragebitrate', '64000'],
    ['cbr', '0'],
  ];

  const mergeFmtpParams = (existingParams: string): string => {
    const parts = existingParams
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const kv = new Map<string, string>();
    for (const part of parts) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        kv.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
      }
    }
    for (const [k, v] of opusParams) {
      kv.set(k, v);
    }
    return Array.from(kv.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join(';');
  };

  let foundFmtp = false;
  const updated = lines.map((line) => {
    const fmtpRe = new RegExp(`^a=fmtp:${opusPayloadType}\\s+(.*)$`, 'i');
    const m = line.match(fmtpRe);
    if (m) {
      foundFmtp = true;
      return `a=fmtp:${opusPayloadType} ${mergeFmtpParams(m[1])}`;
    }
    return line;
  });

  if (!foundFmtp) {
    const rtpmapIdx = updated.findIndex((l) =>
      new RegExp(`^a=rtpmap:${opusPayloadType}\\s+opus\\/48000`, 'i').test(l)
    );
    if (rtpmapIdx >= 0) {
      updated.splice(
        rtpmapIdx + 1,
        0,
        `a=fmtp:${opusPayloadType} ${mergeFmtpParams('')}`
      );
    }
  }

  return updated.join(lineSep);
}

/**
 * Parse a `data:<mime>[;params];base64,<payload>` URI safely even when MIME params
 * contain commas (such as `data:video/webm;codecs=vp8,opus;base64,...`).
 */
export function parseBase64DataUri(raw: string): { mimeType: string; base64Data: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const markerIdx = trimmed.indexOf(';base64,');
  if (trimmed.startsWith('data:') && markerIdx > 5) {
    const header = trimmed.slice(5, markerIdx);
    const mimeType = header.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
    const base64Data = trimmed.slice(markerIdx + ';base64,'.length);
    return base64Data ? { mimeType, base64Data } : null;
  }
  return null;
}

/**
 * Strip codec parameter lists (e.g. `video/webm;codecs=vp8,opus`) down to a clean
 * container MIME (`video/webm`, `video/mp4`, `video/quicktime`) for reliable `<video>` playback.
 */
export function normalizeRecordedVideoMime(rawMime?: string | null): 'video/webm' | 'video/mp4' | 'video/quicktime' {
  const m = String(rawMime || '').toLowerCase();
  if (m.includes('mp4')) return 'video/mp4';
  if (m.includes('quicktime')) return 'video/quicktime';
  return 'video/webm';
}

export interface SongTimelineSegmentValue {
  id: string;
  videoStartSec: number;
  videoEndSec: number;
  song: NormalizedAttachedSong;
}

/**
 * Normalize and clamp an array of timed song segments across a video or story timeline.
 * Allows users to assign e.g. 0s-20s Song A, 20s-45s Song B, 45s-60s Song C.
 */
export function normalizeSongTimelineSegmentsPayload(
  rawSegments: any,
  maxTimelineSec: number = 1800
): SongTimelineSegmentValue[] {
  if (!Array.isArray(rawSegments) || rawSegments.length === 0) return [];
  const safeMax = Number.isFinite(maxTimelineSec) && maxTimelineSec > 1 ? Math.min(1800, maxTimelineSec) : 1800;
  const result: SongTimelineSegmentValue[] = [];

  for (let i = 0; i < rawSegments.length && result.length < 24; i++) {
    const item = rawSegments[i];
    if (!item || typeof item !== 'object') continue;
    const rawStart = Number(item.videoStartSec ?? 0);
    const rawEnd = Number(item.videoEndSec ?? 0);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawEnd <= rawStart) continue;

    const videoStartSec = Math.round(Math.min(Math.max(0, safeMax - 1), Math.max(0, rawStart)) * 10) / 10;
    const videoEndSec = Math.round(
      Math.min(safeMax, Math.max(videoStartSec + 1, rawEnd)) * 10
    ) / 10;
    if (videoEndSec <= videoStartSec) continue;

    const segmentDuration = Math.max(5, Math.round(videoEndSec - videoStartSec));
    const normalizedSong = normalizeAttachedSongPayload(item.song, segmentDuration);
    if (!normalizedSong || !normalizedSong.url) continue;

    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 64)
        : `seg_${i}_${Math.round(videoStartSec * 10)}_${Math.round(videoEndSec * 10)}`;

    result.push({
      id,
      videoStartSec,
      videoEndSec,
      song: normalizedSong
    });
  }

  return result.sort((a, b) => a.videoStartSec - b.videoStartSec || a.videoEndSec - b.videoEndSec);
}

/**
 * Determine which song (and exact offset inside that song) should be playing at `timelineSec`.
 * Returns null if `timelineSec` falls in a silent gap or no songs exist.
 */
export function getActiveSongSegmentAtTime(
  segments: Array<{ id?: string; videoStartSec: number; videoEndSec: number; song: any }> | null | undefined,
  fallbackSong: any | null | undefined,
  timelineSec: number
): {
  segmentId: string;
  segmentIndex: number;
  videoStartSec: number;
  videoEndSec: number;
  song: NormalizedAttachedSong;
  offsetInSegmentSec: number;
  songSeekSec: number;
} | null {
  const safeTime = Math.max(0, Number.isFinite(timelineSec) ? timelineSec : 0);
  const normalizedSegments = normalizeSongTimelineSegmentsPayload(segments);

  if (normalizedSegments.length > 0) {
    let matchedIdx = -1;
    for (let i = 0; i < normalizedSegments.length; i++) {
      const seg = normalizedSegments[i];
      if (safeTime >= seg.videoStartSec && safeTime < seg.videoEndSec) {
        matchedIdx = i;
      }
    }
    if (matchedIdx === -1) return null;
    const matched = normalizedSegments[matchedIdx];
    const offsetInSegmentSec = Math.max(0, safeTime - matched.videoStartSec);
    const baseStart = Math.max(0, matched.song.snippetStart ?? matched.song.startTime ?? 0);
    const span = matched.song.isFullSong
      ? Math.max(10, matched.song.totalDuration || matched.song.duration || 180)
      : Math.max(1, matched.song.duration || 15);
    const wrappedOffset = offsetInSegmentSec % span;
    const maxTrackDur = Math.max(baseStart + 1, matched.song.totalDuration || baseStart + span);
    const songSeekSec = Math.round(Math.min(maxTrackDur - 0.5, baseStart + wrappedOffset) * 10) / 10;

    return {
      segmentId: matched.id,
      segmentIndex: matchedIdx,
      videoStartSec: matched.videoStartSec,
      videoEndSec: matched.videoEndSec,
      song: matched.song,
      offsetInSegmentSec,
      songSeekSec
    };
  }

  const normalizedFallback = fallbackSong ? normalizeAttachedSongPayload(fallbackSong) : null;
  if (!normalizedFallback || !normalizedFallback.url) return null;

  const baseStart = Math.max(0, normalizedFallback.snippetStart ?? normalizedFallback.startTime ?? 0);
  const span = normalizedFallback.isFullSong
    ? Math.max(10, normalizedFallback.totalDuration || normalizedFallback.duration || 180)
    : Math.max(1, normalizedFallback.duration || 15);
  const wrappedOffset = safeTime % span;
  const maxTrackDur = Math.max(baseStart + 1, normalizedFallback.totalDuration || baseStart + span);

  return {
    segmentId: `single_${normalizedFallback.id || normalizedFallback.title}`,
    segmentIndex: 0,
    videoStartSec: 0,
    videoEndSec: span,
    song: normalizedFallback,
    offsetInSegmentSec: safeTime,
    songSeekSec: Math.round(Math.min(maxTrackDur - 0.5, baseStart + wrappedOffset) * 10) / 10
  };
}

export function getSongSegmentsMaxEndSec(
  segments?: Array<{ videoEndSec?: number }> | null
): number | undefined {
  if (!Array.isArray(segments) || segments.length === 0) return undefined;
  let maxEnd = 0;
  for (const s of segments) {
    const e = Number(s?.videoEndSec || 0);
    if (Number.isFinite(e) && e > maxEnd) maxEnd = e;
  }
  return maxEnd > 0 ? Math.round(maxEnd) : undefined;
}

export function formatMultiSongSummary(
  segments?: Array<{ videoStartSec: number; videoEndSec: number; song?: { title?: string } }> | null,
  fallbackSong?: { title?: string; artist?: string; duration?: number; totalDuration?: number; isFullSong?: boolean; startTime?: number; snippetStart?: number; snippetEnd?: number } | null
): string {
  if (Array.isArray(segments) && segments.length > 0) {
    if (segments.length === 1) {
      const s = segments[0];
      return `${s.song?.title || 'Song'} (${formatMusicTime(s.videoStartSec)}–${formatMusicTime(s.videoEndSec)})`;
    }
    return `${segments.length} Songs • ${segments
      .map((s) => `${formatMusicTime(s.videoStartSec)}–${formatMusicTime(s.videoEndSec)} ${s.song?.title || 'Track'}`)
      .join(' | ')}`;
  }
  if (fallbackSong?.title) {
    return `${fallbackSong.title} • ${formatAttachedSongLabel(fallbackSong)}`;
  }
  return '';
}

export function computeUploadChunkRanges(
  totalBytes: number,
  chunkSizeBytes: number = 5 * 1024 * 1024
): Array<{ index: number; start: number; end: number }> {
  const safeTotal = Math.max(0, Math.floor(Number(totalBytes) || 0));
  if (safeTotal === 0) return [];
  const safeChunk = Math.max(1024, Math.floor(Number(chunkSizeBytes) || 5 * 1024 * 1024));
  const ranges: Array<{ index: number; start: number; end: number }> = [];
  let index = 0;
  for (let start = 0; start < safeTotal; start += safeChunk) {
    ranges.push({
      index,
      start,
      end: Math.min(safeTotal, start + safeChunk)
    });
    index += 1;
  }
  return ranges;
}

export interface WatchLandscapeLayout {
  isOverlayActive: boolean;
  rotateDeg: 0 | 90 | -90;
  stageWidthPx: number;
  stageHeightPx: number;
}

/**
 * Compute optimal full-viewport Watch player dimensions and rotation angle.
 * On portrait screens (height > width) in landscape mode, rotates +90deg or -90deg and swaps dimensions
 * so 16:9 videos fill the full screen cleanly even when OS orientation lock is active.
 */
export function computeWatchLandscapeLayout(params: {
  isLandscapeOpen: boolean;
  viewportWidth: number;
  viewportHeight: number;
  manualRotate90?: boolean;
  preferredRotateDeg?: 0 | 90 | -90;
}): WatchLandscapeLayout {
  const vw = Math.max(240, Math.round(Number(params.viewportWidth) || 390));
  const vh = Math.max(240, Math.round(Number(params.viewportHeight) || 844));
  if (!params.isLandscapeOpen) {
    return {
      isOverlayActive: false,
      rotateDeg: 0,
      stageWidthPx: vw,
      stageHeightPx: vh
    };
  }
  const isPortraitViewport = vh > vw;
  const shouldRotate90 = params.manualRotate90 !== undefined
    ? Boolean(params.manualRotate90)
    : isPortraitViewport;

  const angle: 90 | -90 = params.preferredRotateDeg === -90 ? -90 : 90;

  return {
    isOverlayActive: true,
    rotateDeg: shouldRotate90 ? angle : 0,
    stageWidthPx: shouldRotate90 ? vh : vw,
    stageHeightPx: shouldRotate90 ? vw : vh
  };
}

export function isPhysicalPhoneLandscape(params: {
  viewportWidth: number;
  viewportHeight: number;
  screenOrientationType?: string | null;
  isTouchDevice?: boolean;
}): boolean {
  const vw = Math.max(0, Number(params.viewportWidth) || 0);
  const vh = Math.max(0, Number(params.viewportHeight) || 0);
  if (vw <= vh || vw === 0 || vh === 0) return false;
  // Compact landscape height covers virtually all phones held sideways (e.g. 844x390, 932x430, 800x360)
  if (vh <= 540 && vw <= 1180) return true;
  // Touch devices reporting native landscape screen orientation (e.g. larger phones / phablets / foldables)
  const orient = String(params.screenOrientationType || '').toLowerCase();
  if (params.isTouchDevice && orient.startsWith('landscape') && vh <= 760) {
    return true;
  }
  return false;
}

export type WatchLandscapeTrigger = 'none' | 'manual' | 'auto';

export interface WatchAutoLandscapeDecision {
  nextIsLandscape: boolean;
  nextTrigger: WatchLandscapeTrigger;
  nextDismissedInCurrentLandscape: boolean;
  resetManualRotate90: boolean;
}

/**
 * Pure state-transition resolver for automatic phone-rotation fullscreen playback in NOVA Watch.
 * - Physically rotating phone to landscape auto-opens full-screen landscape (0deg CSS rotation).
 * - Rotating back to portrait auto-exits if entered automatically.
 * - Respects user tapping Exit while still holding phone sideways until rotated back to portrait.
 */
export function resolveWatchAutoLandscapeState(params: {
  isPlayerView: boolean;
  autoRotateEnabled: boolean;
  isPhysicalLandscape: boolean;
  isCurrentlyLandscape: boolean;
  trigger: WatchLandscapeTrigger;
  dismissedInCurrentLandscape: boolean;
}): WatchAutoLandscapeDecision {
  if (!params.isPlayerView) {
    return {
      nextIsLandscape: false,
      nextTrigger: 'none',
      nextDismissedInCurrentLandscape: false,
      resetManualRotate90: true
    };
  }

  if (!params.isPhysicalLandscape) {
    if (params.isCurrentlyLandscape && params.trigger === 'auto') {
      return {
        nextIsLandscape: false,
        nextTrigger: 'none',
        nextDismissedInCurrentLandscape: false,
        resetManualRotate90: true
      };
    }
    return {
      nextIsLandscape: params.isCurrentlyLandscape,
      nextTrigger: params.isCurrentlyLandscape ? params.trigger : 'none',
      nextDismissedInCurrentLandscape: false,
      resetManualRotate90: false
    };
  }

  // Phone is physically in landscape
  if (params.isCurrentlyLandscape) {
    return {
      nextIsLandscape: true,
      nextTrigger: params.trigger === 'none' ? 'auto' : params.trigger,
      nextDismissedInCurrentLandscape: false,
      resetManualRotate90: true
    };
  }

  if (params.autoRotateEnabled && !params.dismissedInCurrentLandscape) {
    return {
      nextIsLandscape: true,
      nextTrigger: 'auto',
      nextDismissedInCurrentLandscape: false,
      resetManualRotate90: true
    };
  }

  return {
    nextIsLandscape: false,
    nextTrigger: 'none',
    nextDismissedInCurrentLandscape: params.dismissedInCurrentLandscape,
    resetManualRotate90: false
  };
}

export function maskEmailForSearchHint(email?: string | null): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  const visible = local.slice(0, Math.min(3, Math.max(2, Math.floor(local.length / 2))));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

export function matchUserSearchCandidate(
  user: { username?: string; fullName?: string; email?: string; phone?: string },
  rawQuery: string,
  normalizePhoneDigitsFn: (raw?: string | null) => string
): {
  matched: boolean;
  matchUser: boolean;
  matchName: boolean;
  matchEmail: boolean;
  exactEmailMatch: boolean;
  matchPhone: boolean;
  exactPhoneMatch: boolean;
} {
  const cleanRaw = String(rawQuery || '').trim();
  const rawLower = cleanRaw.toLowerCase();
  const q = cleanRaw.replace(/^@/, '').toLowerCase();
  const qDigits = normalizePhoneDigitsFn(cleanRaw);

  const usernameLower = String(user.username || '').toLowerCase();
  const fullNameLower = String(user.fullName || '').toLowerCase();
  const emailLower = String(user.email || '').trim().toLowerCase();

  const matchUser = q ? usernameLower.includes(q) : false;
  const matchName = q ? fullNameLower.includes(q) : false;
  const matchEmail = Boolean(
    emailLower &&
      ((rawLower.length >= 2 && emailLower.includes(rawLower)) || (q.length >= 2 && emailLower.includes(q)))
  );
  const exactEmailMatch = Boolean(
    emailLower &&
      q.length >= 3 &&
      (emailLower === rawLower ||
        emailLower === q ||
        (rawLower.includes('@') && emailLower.includes(rawLower)) ||
        (q.includes('@') && emailLower.includes(q)))
  );

  const uDigits = normalizePhoneDigitsFn(user.phone);
  const matchPhone =
    qDigits.length >= 4 &&
    uDigits.length >= 4 &&
    (uDigits.includes(qDigits) || (qDigits.length >= 10 && uDigits.endsWith(qDigits.slice(-10))));
  const exactPhoneMatch =
    qDigits.length >= 7 &&
    uDigits.length >= 7 &&
    (uDigits === qDigits || uDigits.endsWith(qDigits.slice(-10)) || qDigits.endsWith(uDigits.slice(-10)));

  return {
    matched: matchUser || matchName || matchEmail || matchPhone,
    matchUser,
    matchName,
    matchEmail,
    exactEmailMatch,
    matchPhone,
    exactPhoneMatch
  };
}

export function buildYouTubeFastEmbedUrl(videoId: string, pageOrigin?: string): string {
  const id = String(videoId || '').trim();
  const originParam =
    pageOrigin && /^https?:/i.test(pageOrigin)
      ? `&origin=${encodeURIComponent(pageOrigin)}`
      : '';
  return `https://www.youtube.com/embed/${encodeURIComponent(
    id
  )}?autoplay=1&rel=0&playsinline=1&modestbranding=1&iv_load_policy=3&fs=1&enablejsapi=1&widgetid=1${originParam}`;
}

export function shouldAutoFallbackToNativeStream(params: {
  embedRestricted: boolean;
  playerState: number;
  elapsedMs: number;
  isOnline: boolean;
  useOfflinePlayback: boolean;
  alreadyNativeStream: boolean;
  timeoutMs?: number;
  hasReachedPlaying?: boolean;
  stallTimeoutMs?: number;
}): boolean {
  if (!params.isOnline || params.useOfflinePlayback || params.alreadyNativeStream) {
    return false;
  }
  if (params.embedRestricted) {
    return true;
  }
  const thresholdMs = typeof params.timeoutMs === 'number' && params.timeoutMs >= 800 ? params.timeoutMs : 3800;
  // If after thresholdMs the YouTube embed hasn't entered PLAYING (1), PAUSED (2), or BUFFERING (3),
  // it's likely showing a bot-gate, Error 153/150, or broken mobile iframe
  if (params.elapsedMs >= thresholdMs && params.playerState !== 1 && params.playerState !== 2 && params.playerState !== 3) {
    return true;
  }
  // If iframe stalls in BUFFERING (3), PAUSED (2), or CUED (5) without ever reaching PLAYING (1),
  // fail over to Fast Native Stream so the video actually starts playing
  const stallMs = typeof params.stallTimeoutMs === 'number' && params.stallTimeoutMs >= 1500 ? params.stallTimeoutMs : 3200;
  if (!params.hasReachedPlaying && params.playerState !== 1 && params.elapsedMs >= stallMs) {
    return true;
  }
  return false;
}

export function buildUploadDownloadUrl(mediaUrl: string, baseName: string, isVideo?: boolean): string {
  const clean = String(mediaUrl || '').trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('blob:')) {
    return clean;
  }
  const hasUploadPath = /\/api\/uploads\/[^/?#]+/i.test(clean);
  if (!hasUploadPath) {
    return clean;
  }
  const pathWithoutQuery = clean.split('?')[0].split('#')[0];
  const extFromPath = pathWithoutQuery.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() || '';
  const ext = extFromPath || (isVideo ? 'mp4' : 'jpg');
  const cleanBase = String(baseName || 'nova_media')
    .replace(/\.(mp4|webm|mov|m4v|mkv|3gp|jpg|jpeg|png|webp|mp3|m4a)$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'nova_media';
  const filename = `${cleanBase}.${ext}`;
  const sep = clean.includes('?') ? '&' : '?';
  if (/([?&])download=(1|true)\b/i.test(clean)) {
    return clean;
  }
  return `${clean}${sep}download=1&name=${encodeURIComponent(filename)}`;
}

export function shouldUseDirectServerDownload(params: {
  url: string;
  userAgent?: string;
  isVideo?: boolean;
}): boolean {
  const clean = String(params.url || '').trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('blob:')) {
    return false;
  }
  const isNovaServerMedia = /\/api\/(uploads|youtube\/download)\//i.test(clean);
  if (!isNovaServerMedia) {
    return false;
  }
  const ua = String(params.userAgent || '').toLowerCase();
  const isMobileOrWebView =
    /\b(android|iphone|ipad|ipod|wv|webview|mobile)\b/i.test(ua);
  // On mobile/WebView (blob: downloads fail on Android DownloadManager & iOS), and for server videos,
  // direct HTTP Content-Disposition: attachment downloads stream natively without RAM buffering.
  return isMobileOrWebView || Boolean(params.isVideo);
}

export function selectWatchCacheFilesToPrune(
  entries: Array<{ name: string; sizeBytes: number; mtimeMs: number }>,
  maxTotalBytes = 35 * 1024 * 1024,
  maxFiles = 6
): string[] {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && e.name && Number.isFinite(e.sizeBytes) && e.sizeBytes >= 0)
    .slice()
    .sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

  const toDelete: string[] = [];
  let runningBytes = 0;
  let keptCount = 0;
  let budgetExhausted = false;

  for (const entry of list) {
    const exceedsFiles = keptCount >= Math.max(1, maxFiles);
    const exceedsBytes = keptCount > 0 && runningBytes + entry.sizeBytes > Math.max(1024, maxTotalBytes);
    if (budgetExhausted || exceedsFiles || exceedsBytes) {
      budgetExhausted = true;
      toDelete.push(entry.name);
    } else {
      keptCount += 1;
      runningBytes += entry.sizeBytes;
    }
  }
  return toDelete;
}

/**
 * Compute whether NOVA Watch should display the YouTube-style "Hide" control for end-of-video
 * cards/popups and whether the collapsible native Up Next end-screen overlay should be visible.
 */
export function shouldShowWatchEndScreenHideControl(params: {
  currentTimeSec: number;
  durationSec: number;
  ended: boolean;
  hideEndCards: boolean;
  useNativeStream: boolean;
  useOfflinePlayback: boolean;
}): {
  isNearEnd: boolean;
  remainingSec: number;
  showYouTubeHidePill: boolean;
  showNativeEndPopup: boolean;
  showRestoreChip: boolean;
} {
  const duration = Number.isFinite(params.durationSec) && params.durationSec > 0 ? params.durationSec : 0;
  const current = Number.isFinite(params.currentTimeSec) && params.currentTimeSec >= 0 ? params.currentTimeSec : 0;
  const remainingSec = duration > 0 ? Math.max(0, duration - current) : params.ended ? 0 : Infinity;
  const isNearEnd = Boolean(params.ended || (duration >= 12 && remainingSec <= 25));
  const isNativeOrOffline = Boolean(params.useNativeStream || params.useOfflinePlayback);

  const showYouTubeHidePill = !isNativeOrOffline && isNearEnd && !params.hideEndCards;
  const isNativePopupWindow = Boolean(params.ended || (duration >= 12 && remainingSec <= 15));
  const showNativeEndPopup = isNativeOrOffline && isNativePopupWindow && !params.hideEndCards;
  const showRestoreChip = isNearEnd && params.hideEndCards;

  return {
    isNearEnd,
    remainingSec,
    showYouTubeHidePill,
    showNativeEndPopup,
    showRestoreChip
  };
}

/**
 * Resolve NOVA Search identity mode — lets users search WITH their email account (synced history
 * & bookmarks) or WITHOUT an email (Google-style guest search with zero account history tracking).
 */
export function resolveNovaSearchIdentityMode(params: {
  currentUser?: { uid?: string; email?: string; fullName?: string; username?: string } | null;
  useWithoutEmail?: boolean;
}): {
  mode: 'email' | 'guest';
  effectiveUid: string | undefined;
  displayEmail: string | null;
  displayName: string;
  label: string;
  recentStorageKey: string;
  bookmarksStorageKey: string;
  syncToAccount: boolean;
} {
  const uid = String(params.currentUser?.uid || '').trim();
  const email = String(params.currentUser?.email || '').trim();
  const useGuest = !uid || Boolean(params.useWithoutEmail);

  if (useGuest) {
    return {
      mode: 'guest',
      effectiveUid: undefined,
      displayEmail: null,
      displayName: 'Guest',
      label: 'Without Email',
      recentStorageKey: 'nova_recent_web_guest',
      bookmarksStorageKey: 'nova_web_bookmarks_guest',
      syncToAccount: false
    };
  }

  return {
    mode: 'email',
    effectiveUid: uid,
    displayEmail: email || null,
    displayName: params.currentUser?.fullName || params.currentUser?.username || email || 'Signed in',
    label: email || `@${params.currentUser?.username || 'account'}`,
    recentStorageKey: `nova_recent_web_${uid}`,
    bookmarksStorageKey: `nova_web_bookmarks_${uid}`,
    syncToAccount: true
  };
}

export type WatchPipSizePreset = 'small' | 'medium' | 'large';

/**
 * Resolve responsive width (px) for YouTube-style Floating PiP Watch window presets (small/medium/large).
 */
export function getWatchPipPresetWidth(preset: WatchPipSizePreset, viewportWidth: number): number {
  const vw = Math.max(300, Math.round(Number(viewportWidth) || 390));
  const isCompactMobile = vw <= 640;
  if (isCompactMobile) {
    if (preset === 'small') return Math.min(184, vw - 24);
    if (preset === 'large') return Math.min(350, vw - 20);
    return Math.min(256, vw - 24);
  }
  if (preset === 'small') return 264;
  if (preset === 'large') return Math.min(540, vw - 48);
  return Math.min(368, vw - 48);
}

/**
 * Step between Small / Medium / Large floating PiP sizes.
 */
export function computeNextWatchPipSizePreset(
  current: WatchPipSizePreset,
  direction: 'bigger' | 'smaller' | 'cycle'
): WatchPipSizePreset {
  const order: WatchPipSizePreset[] = ['small', 'medium', 'large'];
  const idx = Math.max(0, order.indexOf(current));
  if (direction === 'bigger') return order[Math.min(order.length - 1, idx + 1)];
  if (direction === 'smaller') return order[Math.max(0, idx - 1)];
  return order[(idx + 1) % order.length];
}

/**
 * Clamp floating Watch PiP window (x, y, width, height) strictly inside the visible viewport
 * so dragging, resizing, or rotating the device never loses the player off-screen.
 */
export function clampWatchPipRect(params: {
  x: number;
  y: number;
  width: number;
  height?: number;
  aspectRatio?: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
  minWidth?: number;
  maxWidth?: number;
  minimized?: boolean;
}): { x: number; y: number; width: number; height: number } {
  const vw = Math.max(280, Math.round(Number(params.viewportWidth) || 390));
  const vh = Math.max(320, Math.round(Number(params.viewportHeight) || 844));
  const margin = Math.max(6, Math.round(Number(params.margin ?? 12)));

  if (params.minimized) {
    const pillW = Math.min(Math.max(196, Math.round(Number(params.width) || 228)), Math.max(180, vw - margin * 2));
    const pillH = Math.max(48, Math.round(Number(params.height) || 56));
    const maxX = Math.max(margin, vw - pillW - margin);
    const maxY = Math.max(margin, vh - pillH - margin);
    return {
      x: Math.round(Math.min(maxX, Math.max(margin, Number(params.x) || margin))),
      y: Math.round(Math.min(maxY, Math.max(margin, Number(params.y) || margin))),
      width: pillW,
      height: pillH
    };
  }

  const aspect = Number.isFinite(params.aspectRatio) && (params.aspectRatio || 0) > 0.4 ? Number(params.aspectRatio) : 16 / 9;
  const minW = Math.max(160, Math.round(Number(params.minWidth ?? (vw <= 640 ? 172 : 220))));
  const maxW = Math.max(minW, Math.min(Math.round(Number(params.maxWidth ?? (vw <= 640 ? vw - margin * 2 : 580))), vw - margin * 2));
  const width = Math.round(Math.min(maxW, Math.max(minW, Number(params.width) || minW)));
  const rawHeight = params.height && params.height > 80 ? Math.round(params.height) : Math.round(width / aspect) + 38;
  const maxH = Math.max(140, vh - margin * 2);
  const height = Math.min(maxH, rawHeight);

  const maxX = Math.max(margin, vw - width - margin);
  const maxY = Math.max(margin, vh - height - margin);
  const x = Math.round(Math.min(maxX, Math.max(margin, Number(params.x) || margin)));
  const y = Math.round(Math.min(maxY, Math.max(margin, Number(params.y) || margin)));

  return { x, y, width, height };
}

/**
 * Inspect image buffer magic bytes so server-side ffmpeg packaging never chokes on HTML/404/corrupt thumbnails.
 */
export function detectImageBufferExtension(buf?: Uint8Array | null): {
  valid: boolean;
  ext: 'jpg' | 'png' | 'webp' | null;
} {
  if (!buf || buf.length < 12) {
    return { valid: false, ext: null };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { valid: true, ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { valid: true, ext: 'png' };
  }
  // WEBP: "RIFF" .... "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { valid: true, ext: 'webp' };
  }
  return { valid: false, ext: null };
}

/**
 * Synchronous guard ensuring outgoing ringtone NEVER starts or restarts once a call is answered,
 * incoming, connected, or ended. Prevents post-pickup "beep-beep" leaks.
 */
export function shouldPlayOutgoingRingtone(params: {
  isIncoming: boolean;
  isConnected: boolean;
  ended: boolean;
  calleeAccepted?: boolean;
  ringtoneSuppressed?: boolean;
}): boolean {
  if (
    params.isIncoming ||
    params.isConnected ||
    params.ended ||
    params.calleeAccepted ||
    params.ringtoneSuppressed
  ) {
    return false;
  }
  return true;
}

export type MediaPermissionHealth = 'checking' | 'granted' | 'denied' | 'unavailable';

/**
 * Classify navigator.mediaDevices.getUserMedia failure into clear UI recovery state & actionable message.
 */
export function classifyMediaPermissionError(
  err: any,
  opts?: { isSecureContext?: boolean }
): {
  state: Exclude<MediaPermissionHealth, 'checking' | 'granted'>;
  shouldShowAllowAction: boolean;
  reason: string;
} {
  if (opts?.isSecureContext === false) {
    return {
      state: 'unavailable',
      shouldShowAllowAction: true,
      reason: 'Browser blocked Mic & Camera because this page is not on HTTPS. Open the HTTPS link to enable calls.'
    };
  }
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    /permission|denied|not allowed/i.test(msg)
  ) {
    return {
      state: 'denied',
      shouldShowAllowAction: true,
      reason: 'Permission denied by browser. Tap Allow below or unlock permissions in your address bar.'
    };
  }
  if (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    name === 'AbortError' ||
    /in use|hardware|could not start|busy/i.test(msg)
  ) {
    return {
      state: 'unavailable',
      shouldShowAllowAction: true,
      reason: 'Microphone or camera is busy in another app or tab. Close other media apps and tap Allow below.'
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return {
      state: 'unavailable',
      shouldShowAllowAction: true,
      reason: 'Microphone or camera hardware unavailable. Check device connection and tap Allow below to retry.'
    };
  }
  return {
    state: 'denied',
    shouldShowAllowAction: true,
    reason: 'Could not access microphone/camera. Tap Allow below to grant access.'
  };
}

export function diagnoseCallMediaFailure(params: {
  err: any;
  callType: 'voice' | 'video';
  isSecureContext: boolean;
  isInIframe?: boolean;
  hasMicHardware?: boolean;
  hasCamHardware?: boolean;
}): {
  headline: string;
  detail: string;
  toastMessage: string;
  canTryVoiceOnly: boolean;
  shouldShowOpenTab: boolean;
  shouldShowUnlockSteps: boolean;
} {
  const { err, callType, isSecureContext, isInIframe, hasMicHardware, hasCamHardware } = params;
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();

  if (!isSecureContext) {
    return {
      headline: 'HTTPS Required for Mic & Camera',
      detail: 'Browsers disable microphone and camera on non-HTTPS links. Open NOVA over HTTPS to place calls.',
      toastMessage: 'Open NOVA on an HTTPS link to allow Microphone & Camera.',
      canTryVoiceOnly: false,
      shouldShowOpenTab: Boolean(isInIframe),
      shouldShowUnlockSteps: false
    };
  }

  if (
    hasMicHardware === false ||
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    /device not found|requested device not found/i.test(msg)
  ) {
    const missingBoth = hasMicHardware === false && hasCamHardware === false;
    return {
      headline: missingBoth ? 'No Microphone or Camera Detected' : callType === 'video' && hasMicHardware !== false ? 'Camera Not Found — Voice Ready' : 'Microphone Not Detected',
      detail:
        missingBoth
          ? 'Connect a headset, mic, or webcam to this device, then tap Retry.'
          : callType === 'video' && hasMicHardware !== false
          ? 'Your camera could not be detected, but you can switch to Voice Call or reconnect your camera.'
          : 'No active microphone was found on this device. Plug in a mic or check system sound input.',
      toastMessage:
        callType === 'video' && hasMicHardware !== false
          ? 'Camera not found — tap Switch to Voice Call or connect a camera.'
          : 'No microphone hardware detected on this device.',
      canTryVoiceOnly: callType === 'video' && hasMicHardware !== false,
      shouldShowOpenTab: false,
      shouldShowUnlockSteps: false
    };
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      headline: 'Adjusting Media Quality',
      detail: 'Your device rejected HD camera constraints. Tap Allow below to connect in compatible mode.',
      toastMessage: 'Camera resolution unsupported — retrying standard mode.',
      canTryVoiceOnly: callType === 'video',
      shouldShowOpenTab: false,
      shouldShowUnlockSteps: false
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || /in use|busy|could not start/i.test(msg)) {
    return {
      headline: 'Mic or Camera Busy in Another App',
      detail: 'Close other video/recording tabs or apps using your mic/camera, then tap Allow below.',
      toastMessage: 'Microphone/Camera is busy in another app — close it and retry.',
      canTryVoiceOnly: callType === 'video',
      shouldShowOpenTab: false,
      shouldShowUnlockSteps: false
    };
  }

  if (isInIframe && (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError' || /permission|denied|not allowed/i.test(msg))) {
    return {
      headline: 'Permission Blocked Inside Preview Frame',
      detail: 'Your browser blocked Mic/Camera inside this embedded frame. Tap Unlock Steps or open NOVA in a Full Tab to allow permissions.',
      toastMessage: 'Browser blocked Mic/Camera in this frame — open in Full Tab or allow via browser Lock icon.',
      canTryVoiceOnly: callType === 'video',
      shouldShowOpenTab: true,
      shouldShowUnlockSteps: true
    };
  }

  const base = classifyMediaPermissionError(err, { isSecureContext });
  return {
    headline: callType === 'video' ? 'Mic & Camera Permission Needed' : 'Microphone Permission Needed',
    detail: base.reason,
    toastMessage: base.reason,
    canTryVoiceOnly: callType === 'video',
    shouldShowOpenTab: Boolean(isInIframe),
    shouldShowUnlockSteps: true
  };
}

export const NOVA_LOGO_VERSION = 'nl3';

export const NOVA_LOGO_FALLBACK_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='%2322d3ee'/%3E%3Cstop offset='50%25' stop-color='%238b5cf6'/%3E%3Cstop offset='100%25' stop-color='%23fb7185'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' rx='28' fill='%2311141d'/%3E%3Cpath d='M36 94V34h16l24 36V34h16v60H76L52 58v36H36z' fill='url(%23g)'/%3E%3C/svg%3E";

/**
 * Resolve the latest cache-busted NOVA logo asset path cleanly on both HTTP/HTTPS and file:// WebViews.
 */
export function resolveAppLogoUrl(protocol?: string | null): string {
  const p = String(protocol || '').trim().toLowerCase();
  if (p === 'file:') {
    return './nova-logo-v3.png';
  }
  return '/nova-logo-v3.png';
}

export type PhoneLandscapeTiltSide = 'left' | 'right' | null;

/**
 * Pure phone-tilt detector using accelerometer (preferred) or DeviceOrientation gamma/beta
 * with hysteresis so physical phone rotation switches Watch into fullscreen landscape
 * even when the user's phone has OS Rotation Lock enabled.
 * - 'left': phone rotated counter-clockwise (left edge down) -> +90deg CSS rotation when portrait-locked
 * - 'right': phone rotated clockwise (right edge down) -> -90deg CSS rotation when portrait-locked
 * - null: phone held upright in portrait (or flat on table)
 */
export function detectPhoneLandscapeTilt(params: {
  accelX?: number | null;
  accelY?: number | null;
  accelZ?: number | null;
  gamma?: number | null;
  beta?: number | null;
  prevLandscapeSide?: PhoneLandscapeTiltSide;
}): PhoneLandscapeTiltSide {
  const prev = params.prevLandscapeSide ?? null;

  const hasAccel =
    typeof params.accelX === 'number' &&
    Number.isFinite(params.accelX) &&
    typeof params.accelY === 'number' &&
    Number.isFinite(params.accelY);

  if (hasAccel) {
    const ax = params.accelX as number;
    const ay = params.accelY as number;
    const az = typeof params.accelZ === 'number' && Number.isFinite(params.accelZ) ? params.accelZ : 0;
    // Ignore when phone is resting nearly flat on a table (gravity mostly along Z)
    const planarMag = Math.hypot(ax, ay);
    if (Math.abs(az) > 8.6 && planarMag < 3.6) {
      return prev;
    }
    const absX = Math.abs(ax);
    const absY = Math.abs(ay);
    // Enter landscape when lateral gravity clearly dominates vertical gravity
    const enterThreshold = 6.2;
    const exitThreshold = 4.2;
    if (absX >= enterThreshold && absX > absY * 1.35) {
      return ax > 0 ? 'left' : 'right';
    }
    if (absY >= 6.0 && absY > absX * 1.35) {
      return null;
    }
    if (prev && absX >= exitThreshold && absX > absY) {
      return ax > 0 ? 'left' : 'right';
    }
    return prev && absY < 5.2 ? prev : null;
  }

  const hasOrientation =
    typeof params.gamma === 'number' &&
    Number.isFinite(params.gamma) &&
    typeof params.beta === 'number' &&
    Number.isFinite(params.beta);

  if (hasOrientation) {
    const gamma = params.gamma as number;
    const beta = params.beta as number;
    const absGamma = Math.abs(gamma);
    const absBeta = Math.abs(beta);
    // Ignore flat-on-table reading
    if (absBeta < 12 && absGamma < 25) {
      return prev;
    }
    if (absGamma >= 48 && absBeta <= 58) {
      return gamma < 0 ? 'left' : 'right';
    }
    if (absGamma <= 26 && absBeta >= 35) {
      return null;
    }
    if (prev && absGamma >= 32) {
      return gamma < 0 ? 'left' : 'right';
    }
    return prev;
  }

  return prev;
}

/**
 * Detect whether a fetch response was intercepted by an upstream Cloud Run / AI Studio
 * preview cookie-check gateway (e.g. 302 -> /__cookie_check.html or HTML interstitial).
 */
export function detectCookieAuthRedirect(params: {
  responseUrl?: string | null;
  isHtml?: boolean;
  status?: number;
  bodySnippet?: string | null;
}): boolean {
  const url = String(params.responseUrl || '').toLowerCase();
  if (url.includes('__cookie_check') || url.includes('accounts.google.com')) {
    return true;
  }
  const snippet = String(params.bodySnippet || '').toLowerCase();
  if (
    params.isHtml &&
    (snippet.includes('__cookie_check') ||
      snippet.includes('cookie_check') ||
      snippet.includes('redirecting') ||
      (params.status !== undefined && (params.status === 200 || params.status === 302 || params.status === 401 || params.status === 403)))
  ) {
    return true;
  }
  return false;
}

/**
 * Normalize any video/post title into a pure ASCII Content-Disposition safe filename.
 * Transliterates combining diacritics (e.g. "Brahmāstra" -> "Brahmastra") and strips non-ASCII chars
 * so Node.js res.setHeader('Content-Disposition', ...) never throws ERR_INVALID_CHAR.
 */
export function sanitizeHttpDispositionAsciiFilename(rawTitle?: string | null, fallback = 'nova_media'): string {
  const normalized = String(rawTitle || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return normalized || fallback;
}

export type WatchDownloadQuality = '360p' | '480p' | '720p' | '1080p';

export interface WatchDownloadQualityOption {
  id: WatchDownloadQuality;
  height: number;
  label: string;
  badge: string;
  description: string;
  approxMbps: number;
}

export const WATCH_DOWNLOAD_QUALITY_OPTIONS: ReadonlyArray<WatchDownloadQualityOption> = [
  {
    id: '1080p',
    height: 1080,
    label: '1080p Full HD',
    badge: 'Full HD',
    description: 'Sharpest detail for big screens',
    approxMbps: 2.2
  },
  {
    id: '720p',
    height: 720,
    label: '720p HD',
    badge: 'Recommended',
    description: 'Crisp HD clarity & balanced size',
    approxMbps: 1.15
  },
  {
    id: '480p',
    height: 480,
    label: '480p Standard',
    badge: 'SD',
    description: 'Smooth playback on mobile',
    approxMbps: 0.65
  },
  {
    id: '360p',
    height: 360,
    label: '360p Data Saver',
    badge: 'Fastest',
    description: 'Smallest file & saves mobile data',
    approxMbps: 0.38
  }
];

export function normalizeWatchDownloadQuality(
  raw?: unknown,
  fallback: WatchDownloadQuality = '720p'
): WatchDownloadQuality {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === '1080p' || clean === '1080' || clean === 'fhd' || clean === 'fullhd') return '1080p';
  if (clean === '720p' || clean === '720' || clean === 'hd') return '720p';
  if (clean === '480p' || clean === '480' || clean === 'sd') return '480p';
  if (clean === '360p' || clean === '360' || clean === 'low' || clean === 'datasaver') return '360p';
  return fallback;
}

export function getWatchQualityHeight(quality: WatchDownloadQuality): number {
  switch (quality) {
    case '1080p':
      return 1080;
    case '720p':
      return 720;
    case '480p':
      return 480;
    case '360p':
    default:
      return 360;
  }
}

export function getWatchQualityOrder(quality: WatchDownloadQuality): WatchDownloadQuality[] {
  switch (quality) {
    case '1080p':
      return ['1080p', '720p', '480p', '360p'];
    case '720p':
      return ['720p', '480p', '360p'];
    case '480p':
      return ['480p', '360p'];
    case '360p':
    default:
      return ['360p', '480p'];
  }
}

export function parseWatchLengthToSeconds(lengthText?: string | null): number {
  const clean = String(lengthText || '').trim();
  if (!clean || !/^\d+(?::\d{1,2}){1,2}$/.test(clean)) return 0;
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

export function estimateWatchDownloadSizeLabel(
  lengthText?: string | null,
  quality: WatchDownloadQuality = '720p'
): string | null {
  const sec = parseWatchLengthToSeconds(lengthText);
  if (sec <= 0) return null;
  const opt =
    WATCH_DOWNLOAD_QUALITY_OPTIONS.find((o) => o.id === quality) ||
    WATCH_DOWNLOAD_QUALITY_OPTIONS[1];
  const mb = (sec * opt.approxMbps) / 8;
  if (mb < 1) return '< 1 MB';
  if (mb >= 1024) return `~${(mb / 1024).toFixed(1)} GB`;
  return `~${mb >= 20 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export function detectWatchActualQualityLabel(
  videoWidth?: number | null,
  videoHeight?: number | null,
  fallback?: WatchDownloadQuality | null
): WatchDownloadQuality | null {
  const w = Number(videoWidth || 0);
  const h = Number(videoHeight || 0);
  if (w <= 0 && h <= 0) return fallback ?? null;
  const shortEdge = w > 0 && h > 0 ? Math.min(w, h) : Math.max(w, h);
  if (shortEdge >= 1000) return '1080p';
  if (shortEdge >= 680) return '720p';
  if (shortEdge >= 440) return '480p';
  if (shortEdge > 0) return '360p';
  return fallback ?? null;
}

export function selectYouTubeVideoFormatForQuality(params: {
  formats?: any[];
  adaptiveFormats?: any[];
  quality?: unknown;
  preferProgressive?: boolean;
}): {
  url: string;
  audioUrl?: string;
  actualHeight: number;
  approxDurationMs?: number;
} | null {
  const targetQuality = normalizeWatchDownloadQuality(params.quality, '720p');
  const targetHeight = getWatchQualityHeight(targetQuality);
  const progressive = (Array.isArray(params.formats) ? params.formats : []).filter(
    (f: any) => typeof f?.url === 'string' && String(f?.mimeType || '').includes('video/mp4')
  );
  const adaptiveList = Array.isArray(params.adaptiveFormats) ? params.adaptiveFormats : [];
  const adaptiveVideos = adaptiveList.filter((f: any) => {
    const mime = String(f?.mimeType || '');
    return (
      typeof f?.url === 'string' &&
      mime.includes('video/mp4') &&
      (mime.includes('avc1') || mime.includes('av01') || mime.includes('mp4v'))
    );
  });
  const audioCandidates = adaptiveList.filter(
    (f: any) => typeof f?.url === 'string' && String(f?.mimeType || '').includes('audio/mp4')
  );
  const adaptiveAudio =
    audioCandidates.find((f: any) => String(f?.mimeType || '').includes('mp4a')) || audioCandidates[0];

  const getFmtHeight = (f: any): number => {
    // 1. Prefer explicit qualityLabel (accurately reflects 360p/480p/720p/1080p for both 16:9 and 9:16 vertical Shorts)
    const ql = String(f?.qualityLabel || '').match(/(\d{3,4})p/);
    if (ql?.[1]) return Number(ql[1]);
    // 2. For vertical videos (width < height), resolution tier matches the short edge (e.g. 720x1280 -> 720p)
    const w = Number(f?.width || 0);
    const h = Number(f?.height || 0);
    if (w > 0 && h > 0) return Math.min(w, h);
    if (h > 0) return h;
    const itag = Number(f?.itag);
    if (itag === 18 || itag === 134 || itag === 396) return 360;
    if (itag === 135 || itag === 397) return 480;
    if (itag === 22 || itag === 136 || itag === 398) return 720;
    if (itag === 137 || itag === 399) return 1080;
    return 0;
  };

  // 1. Exact progressive MP4 match (fastest, zero muxing needed)
  const exactProg = progressive.find((f: any) => getFmtHeight(f) === targetHeight);
  if (exactProg?.url) {
    return {
      url: exactProg.url,
      actualHeight: getFmtHeight(exactProg) || targetHeight,
      approxDurationMs: Number(exactProg?.approxDurationMs || 0) || undefined
    };
  }

  // 1b. When live-streaming (<video> src), prefer any ready progressive MP4 over adaptive muxing for <500ms playback start
  if (params.preferProgressive && progressive.length > 0) {
    const sortedProg = [...progressive].sort((a: any, b: any) => {
      const ha = getFmtHeight(a) || 360;
      const hb = getFmtHeight(b) || 360;
      const diffA = Math.abs(ha - targetHeight) + (ha > targetHeight ? 150 : 0);
      const diffB = Math.abs(hb - targetHeight) + (hb > targetHeight ? 150 : 0);
      return diffA - diffB;
    });
    const bestProg = sortedProg[0];
    if (bestProg?.url) {
      return {
        url: bestProg.url,
        actualHeight: getFmtHeight(bestProg) || 360,
        approxDurationMs: Number(bestProg?.approxDurationMs || 0) || undefined
      };
    }
  }

  // 2. Best adaptive H.264/MP4 + audio whose height <= targetHeight (so 1080p/480p aren't downgraded to progressive 360p)
  if (adaptiveAudio?.url && adaptiveVideos.length > 0) {
    const sortedAdaptive = [...adaptiveVideos]
      .filter((f: any) => {
        const h = getFmtHeight(f);
        return h > 0 && h <= targetHeight;
      })
      .sort((a: any, b: any) => {
        const ha = getFmtHeight(a);
        const hb = getFmtHeight(b);
        if (hb !== ha) return hb - ha;
        const aAvc = String(a?.mimeType || '').includes('avc1') ? 1 : 0;
        const bAvc = String(b?.mimeType || '').includes('avc1') ? 1 : 0;
        return bAvc - aAvc;
      });
    const bestAdaptive = sortedAdaptive[0];
    if (bestAdaptive?.url) {
      const h = getFmtHeight(bestAdaptive);
      // Only prefer adaptive over progressive if adaptive matches closer to targetHeight than progressive below target
      const bestProgBelow = [...progressive]
        .filter((f: any) => getFmtHeight(f) <= targetHeight)
        .sort((a: any, b: any) => getFmtHeight(b) - getFmtHeight(a))[0];
      const progH = bestProgBelow ? getFmtHeight(bestProgBelow) : 0;
      if (!bestProgBelow || h > progH) {
        return {
          url: bestAdaptive.url,
          audioUrl: adaptiveAudio.url,
          actualHeight: h || targetHeight,
          approxDurationMs: Number(bestAdaptive?.approxDurationMs || 0) || undefined
        };
      }
      return {
        url: bestProgBelow.url,
        actualHeight: progH || 360,
        approxDurationMs: Number(bestProgBelow?.approxDurationMs || 0) || undefined
      };
    }
  }

  // 3. Best progressive <= targetHeight, then lowest available above targetHeight, then any progressive
  const bestProgBelow = [...progressive]
    .filter((f: any) => getFmtHeight(f) <= targetHeight)
    .sort((a: any, b: any) => getFmtHeight(b) - getFmtHeight(a))[0];
  if (bestProgBelow?.url) {
    return {
      url: bestProgBelow.url,
      actualHeight: getFmtHeight(bestProgBelow) || 360,
      approxDurationMs: Number(bestProgBelow?.approxDurationMs || 0) || undefined
    };
  }

  if (progressive[0]?.url) {
    return {
      url: progressive[0].url,
      actualHeight: getFmtHeight(progressive[0]) || 360,
      approxDurationMs: Number(progressive[0]?.approxDurationMs || 0) || undefined
    };
  }

  if (adaptiveAudio?.url && adaptiveVideos.length > 0) {
    const smallestAdaptive = [...adaptiveVideos].sort((a: any, b: any) => getFmtHeight(a) - getFmtHeight(b))[0];
    if (smallestAdaptive?.url) {
      return {
        url: smallestAdaptive.url,
        audioUrl: adaptiveAudio.url,
        actualHeight: getFmtHeight(smallestAdaptive) || 360,
        approxDurationMs: Number(smallestAdaptive?.approxDurationMs || 0) || undefined
      };
    }
  }

  return null;
}

/**
 * Parse HTTP Range header safely and bound open-ended video streaming requests
 * (e.g. `Range: bytes=0-`) so reverse proxies never stall or disconnect mid-stream.
 */
export function computeBoundedByteRange(
  rangeHeader: string | undefined,
  fileSize: number,
  maxOpenChunkBytes = 3 * 1024 * 1024
):
  | { hasRange: false; start: 0; end: number; chunkLength: number; totalSize: number }
  | { hasRange: true; unsatisfiable: true; totalSize: number }
  | { hasRange: true; unsatisfiable: false; start: number; end: number; chunkLength: number; totalSize: number } {
  const total = Math.max(0, Math.floor(fileSize || 0));
  if (!rangeHeader || total === 0) {
    return {
      hasRange: false,
      start: 0,
      end: Math.max(0, total - 1),
      chunkLength: total,
      totalSize: total
    };
  }
  const match = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) {
    return { hasRange: true, unsatisfiable: true, totalSize: total };
  }
  const rawStart = match[1];
  const rawEnd = match[2];
  let start = 0;
  let end = total - 1;

  if (!rawStart && rawEnd) {
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return { hasRange: true, unsatisfiable: true, totalSize: total };
    }
    start = Math.max(0, total - suffixLen);
    end = total - 1;
  } else if (rawStart) {
    start = Number(rawStart);
    if (!Number.isFinite(start) || start < 0 || start >= total) {
      return { hasRange: true, unsatisfiable: true, totalSize: total };
    }
    if (rawEnd) {
      const parsedEnd = Number(rawEnd);
      if (!Number.isFinite(parsedEnd) || parsedEnd < start) {
        return { hasRange: true, unsatisfiable: true, totalSize: total };
      }
      end = Math.min(total - 1, parsedEnd);
    } else {
      end = Math.min(total - 1, start + Math.max(262144, maxOpenChunkBytes) - 1);
    }
  } else {
    return { hasRange: true, unsatisfiable: true, totalSize: total };
  }

  return {
    hasRange: true,
    unsatisfiable: false,
    start,
    end,
    chunkLength: end - start + 1,
    totalSize: total
  };
}

/**
 * Guard against premature 2-second auto-trim lockouts caused by initial WebM/stream probe metadata.
 */
export function sanitizeVideoTrimRange(
  trim: { startSec: number; endSec: number; explicit?: boolean } | null | undefined,
  actualDurationSec?: number | null
): { startSec: number; endSec: number } | null {
  if (!trim) return null;
  const start = Number(trim.startSec);
  const end = Number(trim.endSec);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 0.5 || start < 0) {
    return null;
  }
  const hasActual = typeof actualDurationSec === 'number' && Number.isFinite(actualDurationSec) && actualDurationSec > 0.5;
  if (
    hasActual &&
    !trim.explicit &&
    actualDurationSec > 4.2 &&
    start === 0 &&
    end <= 3.1 &&
    end < actualDurationSec - 1.5
  ) {
    return null;
  }
  const safeEnd = hasActual ? Math.min(actualDurationSec as number, end) : end;
  const safeStart = Math.min(Math.max(0, start), Math.max(0, safeEnd - 0.5));
  if (safeEnd - safeStart < 0.5) return null;
  return {
    startSec: Number(safeStart.toFixed(2)),
    endSec: Number(safeEnd.toFixed(2))
  };
}

/**
 * Decide whether an uploaded video needs full H.264/yuv420p/CFR transcode vs faststart remux.
 */
export function shouldNormalizeUploadedVideo(probe: {
  ext?: string;
  codecName?: string;
  pixFmt?: string;
  width?: number;
  height?: number;
  fps?: number;
  bitrateBps?: number;
  audioCodec?: string;
}): { mode: 'none' | 'remux_faststart' | 'transcode_h264' } {
  const ext = String(probe.ext || '').toLowerCase().replace(/^\./, '');
  const codec = String(probe.codecName || '').toLowerCase();
  const pixFmt = String(probe.pixFmt || '').toLowerCase();
  const width = Number(probe.width || 0);
  const height = Number(probe.height || 0);
  const fps = Number(probe.fps || 0);
  const bitrate = Number(probe.bitrateBps || 0);
  const audioCodec = String(probe.audioCodec || '').toLowerCase();

  const nonUniversalContainer = ext !== 'mp4' && ext !== 'm4v';
  const nonUniversalVideoCodec = codec !== 'h264';
  const nonStandardPixFmt = Boolean(pixFmt && pixFmt !== 'yuv420p');
  const oversizedResolution = width > 1280 || height > 1920;
  const highOrUnboundedFps = fps > 32 || fps <= 0;
  const highBitrate = bitrate > 3_800_000;
  const incompatibleAudio = Boolean(audioCodec && audioCodec !== 'aac' && audioCodec !== 'mp3');

  if (
    nonUniversalVideoCodec ||
    nonStandardPixFmt ||
    oversizedResolution ||
    highOrUnboundedFps ||
    highBitrate ||
    incompatibleAudio ||
    ext === 'webm' ||
    ext === 'mkv' ||
    ext === 'avi'
  ) {
    return { mode: 'transcode_h264' };
  }
  if (nonUniversalContainer || ext === 'mp4' || ext === 'm4v') {
    return { mode: 'remux_faststart' };
  }
  return { mode: 'none' };
}

export type WatchGestureSide = 'brightness' | 'volume';

export function resolveWatchSwipeGestureSide(params: {
  clientX: number;
  clientY: number;
  rect: { left: number; top: number; width: number; height: number };
  rotateDeg?: number;
}): {
  side: WatchGestureSide;
  visualHeightPx: number;
} {
  const { clientX, clientY, rect, rotateDeg = 0 } = params;
  const w = Math.max(1, rect.width || 1);
  const h = Math.max(1, rect.height || 1);

  if (rotateDeg === 90) {
    const relY = (clientY - rect.top) / h;
    return {
      side: relY < 0.5 ? 'brightness' : 'volume',
      visualHeightPx: w
    };
  }
  if (rotateDeg === -90) {
    const relY = (clientY - rect.top) / h;
    return {
      side: relY >= 0.5 ? 'brightness' : 'volume',
      visualHeightPx: w
    };
  }
  const relX = (clientX - rect.left) / w;
  return {
    side: relX < 0.5 ? 'brightness' : 'volume',
    visualHeightPx: h
  };
}

export function mapWatchSwipeDeltasToVisualAxes(params: {
  dxScreen: number;
  dyScreen: number;
  rotateDeg?: number;
}): { visualRightPx: number; visualUpPx: number } {
  const { dxScreen, dyScreen, rotateDeg = 0 } = params;
  if (rotateDeg === 90) {
    return {
      visualRightPx: dyScreen,
      visualUpPx: dxScreen
    };
  }
  if (rotateDeg === -90) {
    return {
      visualRightPx: -dyScreen,
      visualUpPx: -dxScreen
    };
  }
  return {
    visualRightPx: dxScreen,
    visualUpPx: -dyScreen
  };
}

export function computeWatchGestureLevel(params: {
  startPercent: number;
  visualUpPx: number;
  visualHeightPx: number;
  maxPercent?: number;
}): number {
  const maxPct =
    typeof params.maxPercent === 'number' && Number.isFinite(params.maxPercent) && params.maxPercent > 0
      ? Math.round(params.maxPercent)
      : 100;
  const start = Math.max(0, Math.min(maxPct, Math.round(params.startPercent)));
  const span = Math.max(120, Math.min(340, (params.visualHeightPx || 240) * 0.72));
  const deltaPct = Math.round((params.visualUpPx / span) * 100);
  return Math.max(0, Math.min(maxPct, start + deltaPct));
}

export function computeWatchAudioGainConfig(volumePercent: number): {
  clampedPercent: number;
  elementVolume: number;
  webAudioGain: number;
  needsWebAudioBoost: boolean;
  ytVolumePercent: number;
  bassGainDb: number;
  clarityGainDb: number;
  limiterThresholdDb: number;
} {
  const clamped = Math.max(
    0,
    Math.min(200, Number.isFinite(volumePercent) ? Math.round(volumePercent) : 100)
  );
  const needsBoost = clamped > 100;
  const boostRatio = needsBoost ? (clamped - 100) / 100 : 0;
  // Perceived loudness is logarithmic: +10.1 dB (3.2x linear gain) at 200% feels genuinely 2x louder,
  // paired with a peak-only limiter at -1.5 dB (never -14 dB) so volume is never squashed back down.
  const webAudioGain = needsBoost ? Number((1 + boostRatio * 2.2).toFixed(3)) : 1;
  return {
    clampedPercent: clamped,
    elementVolume: Number(Math.min(1, clamped / 100).toFixed(3)),
    webAudioGain,
    needsWebAudioBoost: needsBoost,
    ytVolumePercent: Math.min(100, clamped),
    bassGainDb: Number((boostRatio * 2.4).toFixed(2)),
    clarityGainDb: Number((boostRatio * 3.0).toFixed(2)),
    limiterThresholdDb: -1.5
  };
}

export function mapWatchBrightnessPercentToVisualStyle(percent: number): {
  clampedPercent: number;
  cssBrightness: number;
  dimOverlayOpacity: number;
} {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? Math.round(percent) : 80));
  if (clamped === 80) {
    return { clampedPercent: 80, cssBrightness: 1, dimOverlayOpacity: 0 };
  }
  if (clamped < 80) {
    const ratio = clamped / 80;
    return {
      clampedPercent: clamped,
      cssBrightness: Number((0.25 + 0.75 * ratio).toFixed(3)),
      dimOverlayOpacity: Number(((1 - ratio) * 0.65).toFixed(3))
    };
  }
  const boostRatio = (clamped - 80) / 20;
  return {
    clampedPercent: clamped,
    cssBrightness: Number((1 + boostRatio * 0.4).toFixed(3)),
    dimOverlayOpacity: 0
  };
}

export type MusifyRepeatMode = 'off' | 'all' | 'one';
export type MusifyEqPresetId =
  | 'flat'
  | 'bassBoost'
  | 'vocal'
  | 'bollywoodClub'
  | 'phonkNight'
  | 'acoustic';

export const MUSIFY_EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const;

export const MUSIFY_EQ_PRESETS: Record<
  MusifyEqPresetId,
  { label: string; bands: [number, number, number, number, number] }
> = {
  flat: { label: 'Flat', bands: [0, 0, 0, 0, 0] },
  bassBoost: { label: 'Bass Boost', bands: [6, 4, 0, 1, 2] },
  vocal: { label: 'Vocal Clarity', bands: [-1, 1, 3, 4.5, 2.5] },
  bollywoodClub: { label: 'Club Party', bands: [5, 2.5, -0.5, 3, 4] },
  phonkNight: { label: 'Phonk & Gym', bands: [7, 4.5, -1, 2.5, 3.5] },
  acoustic: { label: 'Acoustic Warmth', bands: [2, 3, 1.5, 2, 1] }
};

export interface MusifyTrackLike {
  id: string;
  title: string;
  artist: string;
  genre?: string;
  cover?: string;
  url: string;
  duration?: number;
  totalDuration?: number;
  isFullSong?: boolean;
}

export function splitMusifyArtistsList(artistField: string): string[] {
  const raw = String(artistField || '').trim();
  if (!raw) return [];
  const parts = raw
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\band\b|\|)\s*/i)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 2 && !/^(unknown|artist|various artists|indian artist)$/i.test(p));
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(part);
  }
  return unique;
}

export function rankMusifyTracksByArtists<T extends MusifyTrackLike>(
  tracks: T[],
  favoriteArtists: string[],
  likedTrackIds: string[] = []
): T[] {
  const favClean = (favoriteArtists || [])
    .map((a) => String(a || '').trim().toLowerCase())
    .filter(Boolean);
  const favSet = new Set(favClean);
  const likedSet = new Set(likedTrackIds || []);

  if (favSet.size === 0 && likedSet.size === 0) {
    return [...tracks];
  }

  const preferredGenres = new Map<string, number>();
  if (favSet.size > 0) {
    for (const t of tracks) {
      const artists = splitMusifyArtistsList(t.artist).map((a) => a.toLowerCase());
      if (artists.some((a) => favSet.has(a)) && t.genre) {
        preferredGenres.set(t.genre.toLowerCase(), (preferredGenres.get(t.genre.toLowerCase()) || 0) + 1);
      }
    }
  }

  return tracks
    .map((track, idx) => {
      const artists = splitMusifyArtistsList(track.artist).map((a) => a.toLowerCase());
      let score = 0;
      if (artists.length > 0 && favSet.has(artists[0])) {
        score += 120;
      }
      for (const a of artists) {
        if (favSet.has(a)) {
          score += 60;
        } else {
          for (const fav of favClean) {
            if (fav.length >= 4 && a.includes(fav)) score += 35;
          }
        }
      }
      if (likedSet.has(track.id)) {
        score += 25;
      }
      const gKey = String(track.genre || '').toLowerCase();
      if (gKey && preferredGenres.has(gKey)) {
        score += Math.min(18, preferredGenres.get(gKey)! * 2);
      }
      return { track, score, idx };
    })
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
    .map((row) => row.track);
}

export function buildMusifyShuffleOrder<T extends { id: string }>(
  tracks: T[],
  anchorTrackId?: string
): T[] {
  const list = Array.isArray(tracks) ? [...tracks] : [];
  if (list.length <= 1) return list;
  let anchor: T | null = null;
  const rest: T[] = [];
  for (const item of list) {
    if (anchorTrackId && !anchor && item.id === anchorTrackId) {
      anchor = item;
    } else {
      rest.push(item);
    }
  }
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j];
    rest[j] = tmp;
  }
  return anchor ? [anchor, ...rest] : rest;
}

export function computeNextMusifyTrackIndex(params: {
  currentIndex: number;
  queueLength: number;
  repeatMode: MusifyRepeatMode;
  direction: 'next' | 'prev';
  manual?: boolean;
}): number | null {
  const { currentIndex, queueLength, repeatMode, direction, manual = false } = params;
  if (!Number.isFinite(queueLength) || queueLength <= 0) return null;
  const idx = Math.max(0, Math.min(queueLength - 1, Math.floor(currentIndex)));

  if (!manual && repeatMode === 'one') {
    return idx;
  }

  if (direction === 'prev') {
    if (idx > 0) return idx - 1;
    return repeatMode === 'all' || manual ? queueLength - 1 : 0;
  }

  if (idx + 1 < queueLength) {
    return idx + 1;
  }
  if (repeatMode === 'all') {
    return 0;
  }
  return null;
}

export function clampMusicSeekTime(targetSec: number, durationSec: number): number {
  const maxDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const raw = Number.isFinite(targetSec) ? targetSec : 0;
  if (maxDur <= 0) return Math.max(0, raw);
  return Math.max(0, Math.min(maxDur, Number(raw.toFixed(2))));
}

export function stepMusicSeekTime(currentSec: number, deltaSec: number, durationSec: number): number {
  const cur = Number.isFinite(currentSec) ? currentSec : 0;
  const delta = Number.isFinite(deltaSec) ? deltaSec : 0;
  return clampMusicSeekTime(cur + delta, durationSec);
}

export function computeMusicProgressPercent(currentSec: number, durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const clamped = clampMusicSeekTime(currentSec, durationSec);
  return Math.max(0, Math.min(100, Number(((clamped / durationSec) * 100).toFixed(2))));
}

export function resolveMusifyOnboardingCompleted(params: {
  localCompleted: boolean;
  serverCompleted?: boolean;
  localFavoriteArtists?: string[];
  serverFavoriteArtists?: string[];
}): boolean {
  if (params.localCompleted || Boolean(params.serverCompleted)) return true;
  if (Array.isArray(params.localFavoriteArtists) && params.localFavoriteArtists.length > 0) return true;
  if (Array.isArray(params.serverFavoriteArtists) && params.serverFavoriteArtists.length > 0) return true;
  return false;
}

export function isSpamKaraokeArtist(name: string): boolean {
  const lower = String(name || '').trim().toLowerCase();
  if (!lower || lower.length < 2) return true;
  return /\b(karaoke|covered up|basston|hyperave|backing tracks?|atlantic notes|luke muzzic|tribute band|prosound karaoke|ameritz|arcade player|8-bit arcade|piano tribute|lullaby)\b/i.test(
    lower
  );
}
