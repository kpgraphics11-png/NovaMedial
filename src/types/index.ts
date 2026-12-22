export interface User {
  uid: string;
  fullName: string;
  username: string;
  email?: string;
  emailMatch?: boolean;
  matchedEmail?: string;
  phone?: string;
  hasPhone?: boolean;
  phoneMatch?: boolean;
  blockedUsers?: string[];
  avatar: string;
  banner?: string;
  bio?: string;
  role?: 'admin' | 'user';
  banned?: boolean;
  isPrivate?: boolean;
  lastSeenPrivacy?: 'everyone' | 'followers' | 'nobody';
  followersCount: number;
  followingCount: number;
  followers: string[];
  following: string[];
  requested?: string[];
  lastActive?: number;
  explicitOfflineAt?: number;
  isOnline?: boolean;
  activeConnections?: number;
  createdAt?: number;
  usernameChanges?: number[];
  twoStepEnabled?: boolean;
  tripleVerificationEmail?: string;
  fourthVerificationEmail?: string;
  hasTripleVerification?: boolean;
  hasFourthVerification?: boolean;
  chatHistoryControl?: {
    saveHistory: boolean;
    autoDeleteDays: 0 | 1 | 7 | 30;
  };
  category?: string;
  website?: string;
  locationLabel?: string;
  verified?: boolean;
  threadHandle?: string;
}

export interface SecurityLoginAlert {
  id: string;
  sessionId: string;
  deviceLabel: string;
  createdAt: number;
  resolved?: 'approved' | 'revoked';
  acknowledgedBySessions?: string[];
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar?: string;
  text: string;
  timestamp: number;
  editedAt?: number;
}

export interface PostLiker {
  uid: string;
  fullName: string;
  username: string;
  avatar: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  genre: 'bollywood' | 'hollywood' | 'punjabi' | 'south' | 'indie' | string;
  cover: string;
  coverUrl?: string;
  url: string;
  duration?: number; // in seconds (total track duration in catalog, or clip duration when attached)
  totalDuration?: number; // full track total duration in seconds
  isFullSong?: boolean;
  startTime?: number;
  snippetStart?: number;
  snippetEnd?: number;
}

export interface SongTimelineSegment {
  id: string;
  videoStartSec: number;
  videoEndSec: number;
  song: {
    id?: string;
    title: string;
    artist?: string;
    genre?: string;
    url: string;
    cover?: string;
    coverUrl?: string;
    duration?: number;
    totalDuration?: number;
    isFullSong?: boolean;
    startTime?: number;
    snippetStart?: number;
    snippetEnd?: number;
  };
}

export interface PostViewerRecord {
  viewerId: string;
  viewerName: string;
  viewerUsername: string;
  viewerAvatar: string;
  viewedAt: number;
  durationSeconds?: number;
  viewCount?: number;
}

export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  content: string;
  mediaUrl?: string | null;
  isVideo?: boolean;
  filter?: string;
  captionEffect?: string;
  mediaEdit?: MediaEditConfig | null;
  location?: string;
  likes: string[];
  comments: PostComment[];
  shares: string[];
  song?: {
    id?: string;
    title: string;
    artist?: string;
    genre?: string;
    url: string;
    cover?: string;
    coverUrl?: string;
    duration?: number;
    totalDuration?: number;
    isFullSong?: boolean;
    startTime?: number;
    snippetStart?: number;
    snippetEnd?: number;
  } | null;
  songSegments?: SongTimelineSegment[] | null;
  createdAt: number;
  editedAt?: number;
  viewers?: PostViewerRecord[];
  viewersCount?: number;
  totalViewsCount?: number;
}

export interface StoryViewerRecord {
  viewerId: string;
  viewerName: string;
  viewerUsername: string;
  viewerAvatar: string;
  viewedAt: number;
  durationSeconds?: number;
  viewCount?: number;
}

export interface StoryDownloadRecord {
  uid: string;
  fullName: string;
  username: string;
  avatar: string;
  downloadedAt: number;
}

export interface StoryReactionRecord {
  uid: string;
  fullName: string;
  username: string;
  avatar: string;
  emoji: string;
  reactedAt: number;
}

export interface Story {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  mediaUrl: string;
  isVideo: boolean;
  filter?: string;
  captionEffect?: string;
  mediaEdit?: MediaEditConfig | null;
  audience: 'public' | 'followers';
  caption?: string;
  song?: {
    id?: string;
    title: string;
    artist?: string;
    genre?: string;
    url: string;
    cover?: string;
    coverUrl?: string;
    duration?: number;
    totalDuration?: number;
    isFullSong?: boolean;
    startTime?: number;
    snippetStart?: number;
    snippetEnd?: number;
  } | null;
  songSegments?: SongTimelineSegment[] | null;
  durationSec?: number;
  createdAt: number;
  viewers?: StoryViewerRecord[];
  viewersCount?: number;
  totalViewsCount?: number;
  downloads?: StoryDownloadRecord[];
  downloadsCount?: number;
  reactions?: StoryReactionRecord[];
  stickers?: StorySticker[];
  isCloseFriends?: boolean;
}

export interface ProfileNoteMusicTrack {
  id: string;
  title: string;
  artist: string;
  url: string;
  cover?: string;
  duration?: number;
  isFullSong?: boolean;
}

export interface ProfileNote {
  uid: string;
  text: string;
  moodEmoji?: string;
  musicLabel?: string;
  musicTrack?: ProfileNoteMusicTrack;
  updatedAt: number;
  expiresAt: number;
}

export interface StoryHighlight {
  id: string;
  ownerUid: string;
  title: string;
  coverUrl?: string;
  coverEmoji: string;
  coverGradient: string;
  storyIds: string[];
  createdAt: number;
}

export type StoryStickerKind =
  | 'poll'
  | 'question'
  | 'quiz'
  | 'slider'
  | 'countdown'
  | 'hashtag'
  | 'location'
  | 'mention'
  | 'link';

export interface StorySticker {
  id: string;
  kind: StoryStickerKind;
  label: string;
  xPct?: number;
  yPct?: number;
  options?: string[];
  correctIndex?: number;
  sliderEmoji?: string;
  targetTimeMs?: number;
  linkUrl?: string;
  accent?: string;
}

export interface CreatorDashboardStats {
  totalReach: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalPosts: number;
  totalReels: number;
  totalStories: number;
  engagementRatePct: number;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  receiverId: string;
  text: string;
  mediaUrl?: string;
  isVideo?: boolean;
  audioUrl?: string;
  messageType?: 'text' | 'media' | 'audio' | 'sticker' | 'call_log' | 'shared';
  sticker?: {
    id: string;
    label: string;
    category: string;
    svgDataUri: string;
  };
  deleted?: boolean;
  deletedFor?: string[];
  deletedAt?: number;
  deletedByUser?: boolean;
  originalText?: string;
  originalMediaUrl?: string;
  originalAudioUrl?: string;
  readBy?: string[];
  readAt?: number;
  deliveredAt?: number;
  reactions?: Array<{ uid: string; emoji: string }>;
  sharedContent?: {
    type: 'post' | 'reel' | 'story';
    id: string;
    authorId: string;
    authorName: string;
    authorUsername: string;
    caption?: string;
    mediaUrl?: string | null;
    isVideo?: boolean;
  };
  callLog?: {
    callId: string;
    callType: 'voice' | 'video';
    outcome: 'answered' | 'missed' | 'declined';
    durationSeconds?: number;
    initiatorId: string;
  };
  timestamp: number;
}

export interface CallSignal {
  id: string;
  seq?: number;
  callId: string;
  type: 'call_invite' | 'call_ringing' | 'call_accepted' | 'call_answer' | 'call_ice' | 'call_ended' | 'call_renegotiate_offer' | 'call_renegotiate_answer' | 'call_media_state';
  callerId?: string;
  callerName?: string;
  callerUsername?: string;
  callerAvatar?: string;
  receiverId: string;
  senderId?: string;
  callType?: 'voice' | 'video';
  calleeOnline?: boolean;
  videoEnabled?: boolean;
  audioEnabled?: boolean;
  screenSharing?: boolean;
  sdp?: any;
  candidate?: any;
  timestamp: number;
}

export interface CallHistoryItem {
  id: string;
  callId: string;
  otherUser: User;
  type: 'voice' | 'video';
  direction: 'incoming' | 'outgoing' | 'missed';
  durationSeconds: number;
  timestamp: number;
}

export interface FollowUserItem extends User {
  followsYou: boolean;
  youFollow: boolean;
}

export interface AdminUserItem {
  uid: string;
  fullName: string;
  username: string;
  email: string;
  phone?: string;
  avatar: string;
  role: 'admin' | 'user';
  banned: boolean;
  deactivated: boolean;
  deleted: boolean;
  createdAt: number;
  lastActive: number;
  explicitOfflineAt?: number;
  isOnline?: boolean;
  activeConnections?: number;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  twoStepEnabled?: boolean;
}

export interface BannedRecord {
  email: string;
  bannedAt: number;
  bannedBy: string;
  reason?: string;
}

export interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  onlineUsersCount?: number;
  offlineUsersCount?: number;
  serverTime?: number;
  bannedCount: number;
  totalPosts: number;
  totalStories: number;
  totalMessages: number;
  bannedEmails: string[];
  bannedRecords?: BannedRecord[];
}

export interface ConversationItem {
  user: User;
  lastMessage: Message | null;
  unreadCount: number;
  lastActive?: number;
}

export interface ReelViewerRecord {
  viewerId: string;
  viewerName: string;
  viewerUsername: string;
  viewerAvatar: string;
  viewedAt: number;
  durationSeconds?: number;
  viewCount?: number;
}

export interface Reel {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorAvatar: string;
  videoUrl: string;
  filter?: string;
  caption: string;
  captionEffect?: string;
  mediaEdit?: MediaEditConfig | null;
  audioTitle?: string;
  song?: Story['song'];
  songSegments?: SongTimelineSegment[] | null;
  durationSec?: number;
  likes: string[];
  viewers?: ReelViewerRecord[];
  viewersCount?: number;
  totalViewsCount?: number;
  createdAt: number;
}

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  channel: string;
  channelId?: string;
  channelUrl?: string;
  viewCountText: string;
  publishedTimeText: string;
  lengthText: string;
  thumb: string;
  category?: string;
  isShort?: boolean;
  embedUrl?: string;
}

export interface YouTubeChannelItem {
  channelId: string;
  title: string;
  handle: string;
  url: string;
  subscriberCountText: string;
  videoCountText?: string;
  description?: string;
  avatar: string;
  verified?: boolean;
}

export interface YouTubeChannelProfile {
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
}

export interface AdminUserInspection {
  user: User;
  messages: Message[];
  totalCount: number;
}

export interface DownloadRequestItem {
  id: string;
  contentType: 'post' | 'reel' | 'story';
  contentId: string;
  mediaUrl: string;
  isVideo?: boolean;
  title?: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  ownerAvatar: string;
  requesterId: string;
  requesterName: string;
  requesterUsername: string;
  requesterAvatar: string;
  status: 'pending' | 'approved' | 'declined';
  autoDownloaded?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RecentPersonSearch {
  uid: string;
  fullName: string;
  username: string;
  avatar: string;
}

export type SearchAuditMode = 'web' | 'ai' | 'youtube' | 'explore' | 'users' | 'ai_chat';

export interface WebSearchLogEntry {
  id: string;
  uid: string;
  username: string;
  fullName: string;
  avatar: string;
  query: string;
  mode: SearchAuditMode;
  searchedAt: number;
}

export interface AiGroundingSource {
  title: string;
  uri: string;
}

export interface AiMediaAttachment {
  id: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export type AiReasoningMode = 'fast' | 'balanced' | 'deep';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: AiMediaAttachment[];
  sources?: AiGroundingSource[];
  reasoningMode?: AiReasoningMode;
  appTitle?: string;
  appHtml?: string;
  imageSvg?: string;
  imageAspectRatio?: string;
  modeTag?: 'chat' | 'research' | 'app' | 'image';
  timestamp: number;
}

export interface SupportTicketItem {
  id: string;
  uid: string;
  category: string;
  problem: string;
  aiResponse: string;
  createdAt: number;
}

export interface WebImageResult {
  title: string;
  thumbUrl: string;
  fullUrl: string;
  sourceUrl: string;
  source: string;
}

export interface WebNewsResult {
  title: string;
  url: string;
  publisher: string;
  publishedAt: string;
  snippet: string;
}

export interface WebBookResult {
  title: string;
  author: string;
  year?: number;
  coverUrl?: string;
  url: string;
}

export interface WebPlaceResult {
  name: string;
  displayName: string;
  lat: number;
  lon: number;
  type: string;
  osmUrl: string;
}

export interface WebBookmarkItem {
  url: string;
  title: string;
  displayUrl: string;
  savedAt: number;
}

export type WebInstantToolResult =
  | {
      type: 'calculator';
      expression: string;
      result: string;
      numericResult: number;
    }
  | {
      type: 'unit_converter';
      category: string;
      amount: number;
      fromUnit: string;
      toUnit: string;
      result: number;
    }
  | {
      type: 'currency';
      amount: number;
      from: string;
      to: string;
      result: number;
      rate: number;
      updatedAt?: string;
    }
  | {
      type: 'weather';
      location: string;
      country?: string;
      tempC: number;
      tempF: number;
      condition: string;
      windKmh: number;
      humidity?: number;
      daily: Array<{ date: string; maxC: number; minC: number; condition: string }>;
    }
  | {
      type: 'dictionary';
      word: string;
      phonetic?: string;
      audioUrl?: string;
      meanings: Array<{
        partOfSpeech: string;
        definitions: Array<{ definition: string; example?: string }>;
        synonyms?: string[];
      }>;
    }
  | {
      type: 'translate';
      sourceText: string;
      translatedText: string;
      fromLang: string;
      toLang: string;
    }
  | {
      type: 'timer';
      initialSeconds: number;
      label: string;
      isStopwatch?: boolean;
    }
  | {
      type: 'color';
      hex: string;
      rgb: string;
      hsl: string;
    }
  | {
      type: 'timezone';
      city: string;
      timeZone: string;
      regionLabel?: string;
    }
  | {
      type: 'password';
      defaultLength: number;
    };

export interface ProblemReportRecord {
  id: string;
  uid: string;
  username: string;
  fullName: string;
  userEmail?: string;
  avatar: string;
  category: string;
  message: string;
  photoDataUrl?: string;
  targetAdminEmail: string;
  emailSent: boolean;
  emailDeliveryMode?: 'smtp' | 'inbox_only' | 'admin_inbox';
  deliveryMethod?: 'smtp' | 'admin_inbox';
  gmailComposeUrl?: string;
  adminNote?: string;
  status: 'new' | 'reviewed' | 'resolved';
  createdAt: number;
  updatedAt?: number;
}

export interface UserLocationRecord {
  uid: string;
  username: string;
  fullName: string;
  email?: string;
  avatar: string;
  lat: number;
  lng: number;
  accuracyMeters?: number;
  city?: string;
  region?: string;
  country?: string;
  displayAddress: string;
  source: 'gps' | 'ip' | 'manual';
  updatedAt: number;
  isOnline?: boolean;
}

export type MediaCropAspect = 'original' | '1:1' | '4:5' | '9:16' | '16:9';

export type MediaHideStyle = 'blur' | 'pixelate' | 'blackout' | 'frost';

export interface MediaOverlayItem {
  id: string;
  kind: 'sticker' | 'caption' | 'hide';
  xPct: number;
  yPct: number;
  scale: number;
  rotationDeg: number;
  widthPct?: number;
  heightPct?: number;
  hideStyle?: MediaHideStyle;
  stickerId?: string;
  stickerUrl?: string;
  label?: string;
  emoji?: string;
  text?: string;
  color?: string;
  bgColor?: string;
  effect?: string;
}

export interface MediaTransformConfig {
  cropAspect: MediaCropAspect;
  zoom: number;
  offsetX: number;
  offsetY: number;
  tiltDeg: number;
  rotateDeg: number;
}

export interface MediaVideoTrimConfig {
  startSec: number;
  endSec: number;
}

export interface MediaEditConfig {
  transform: MediaTransformConfig;
  overlays: MediaOverlayItem[];
  videoTrim?: MediaVideoTrimConfig;
}

export type AiPersona =
  | 'general'
  | 'coder'
  | 'architect'
  | 'scientist'
  | 'debugger'
  | 'tutor'
  | 'creator'
  | 'strategist'
  | 'hinglish';

export interface WatchHistoryEntry {
  videoId: string;
  title: string;
  channel: string;
  category?: string;
  isShort?: boolean;
  watchedAt: number;
  watchCount: number;
}

export interface EmailApprovalRequest {
  id: string;
  email: string;
  fullName: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote?: string;
  createdAt: number;
  updatedAt: number;
  decidedAt?: number;
  decidedBy?: string;
}

export interface FloatingWatchSession {
  video: YouTubeVideoItem;
  currentTimeSec: number;
  playbackSpeed: number;
  useNativeStream: boolean;
  useOfflinePlayback: boolean;
  offlineBlobUrl?: string | null;
  isPlaying: boolean;
  queue?: YouTubeVideoItem[];
  autoRequestOsPip?: boolean;
}


