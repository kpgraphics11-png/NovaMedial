import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import dns from 'node:dns';
import { execFile, execFileSync, spawn } from 'node:child_process';
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ViteDevServer } from 'vite';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { computeUnreadMessageCount, filterPendingCallSignals, pruneNonExistentUserGraph, identifyEmailCandidate, isIitdhEmail, canEmailCreateAccount, upsertEmailApprovalRequest, decideEmailApprovalRequest, getApprovedEmailSet, isStealthAdminAccount, canMessageUser, canViewPrivateFollowLists, isMutualFollow, upsertStoryReaction, rankWatchRecommendations, formatWhatsAppDirectUrl, formatDeviceLabel, findLoginCandidateUser, detectMusicGenre, normalizeSaavnSongResult, maskEmailAddress, validateAdminMultiGmailConfig, resolveAdminNextVerificationStep, DEFAULT_BANNER_DATA_URI, DEFAULT_AUDIO_COVER_DATA_URI, upsertContentViewerRecord, extractYouTubeVideoId, extractYouTubeChannelIdentifier, parseYouTubeSearchHtml, parseYouTubeSearchChannelsHtml, parseYouTubeChannelHtml, canAccessSharedContent, normalizePhoneDigits, isBlockedBetween, canViewViewerIdentities, canViewDownloadsList, formatCallLogMessageText, decodeHtmlEntities, upsertRecentQuery, removeRecentQuery, upsertRecentPerson, removeRecentPerson, createWebSearchAuditEntry, extractGroundingWebSources, isPublicWebUrl, parseReadableHtmlDocument, normalizeAttachedSongPayload, normalizeSongTimelineSegmentsPayload, getSongSegmentsMaxEndSec, canModifyComment, extractRunnableHtmlApp, normalizeAiImageSvg, parseGoogleInstantToolQuery, extractDirectSiteCandidate, extractBingNewsRealUrl, rankAndMergeWebResults, rewriteHtmlForInAppProxy, decodeProxyOriginToken, rewriteCssForInAppProxy, filterBotFallbackLinks, normalizeLocationUpdatePayload, buildReportGmailComposeUrl, PROBLEM_REPORT_TARGET_EMAIL, isMessageHiddenByHistoryControl, parseDuckDuckGoHtmlResults, parseDuckDuckGoLiteResults, parseBingRssSearchResults, isCodingOrTechSearchQuery, detectUpstreamBotChallenge, isJinaBotStubContent, parseBase64DataUri, matchUserSearchCandidate, maskEmailForSearchHint, extractQueryTermFromSiteUrl, parseSiteScopedQuery, buildBotFallbackQuickLinks, selectWatchCacheFilesToPrune, sanitizeHttpDispositionAsciiFilename, normalizeWatchDownloadQuality, getWatchQualityHeight, getWatchQualityOrder, selectYouTubeVideoFormatForQuality, computeBoundedByteRange, shouldNormalizeUploadedVideo, matchesArtistFilter, matchesMusicSearchQuery, normalizeMusicSearchQuery, splitMusifyArtistsList, rankMusifyTracksByArtists, isSpamKaraokeArtist, type WatchDownloadQuality, type EmailApprovalRecord, type WebSearchAuditEntry, type SearchAuditCategory, type RankedWebResultItem, type RecentPersonRecord } from './src/utils/socialLogic.ts';
import { normalizeMediaEditConfig } from './src/utils/mediaEditor.ts';
import { computeUserLiveOnline } from './src/utils/presence.ts';
import {
  normalizeAiAttachmentsPayload,
  buildGeminiMultimodalParts,
  getDefaultPromptForAttachments,
  normalizeAiReasoningMode,
  extractPublicUrlsFromPrompt
} from './src/utils/aiMediaLogic.ts';
import type { MediaEditConfig } from './src/types/index.ts';
import { parseRecoverableDbJson } from './src/utils/dbJsonRecovery.ts';
import { resolveServerPort } from './src/utils/serverPort.ts';
import {
  discoverLiveMusicCatalogPage,
  fetchJioSaavnTrendingSongs,
  resolveBestFullAudioForVideo,
  searchAudiusFullTracks,
  searchJioSaavnDirectSongs,
  searchSoundCloudFullTracks
} from './src/utils/fullAudioResolver.ts';
import {
  isAllowedAudioStreamHost,
  isLikelyHollywoodTrack,
  isSingleMusicTrack,
  sanitizeDisplaySongTitle,
  searchDailymotionPublicVideos,
  searchPublicDomainMovies,
  searchSilentMusicCatalog,
  stripProviderMentions
} from './src/utils/ytMusicCatalog.ts';
import {
  extractAiFollowUps,
  extractHostnameLabel
} from './src/utils/safeMarkdown.ts';
import {
  canonicalizeSecretForScrypt,
  createSlidingRateLimiter,
  detectMagicMediaType,
  extractBearerToken,
  fetchWithSafeRedirects,
  assertSafePublicHttpUrl,
  hashPasswordScrypt,
  isLegacySha256Hex,
  isScryptHash,
  resolveConfinedPath,
  sha256Hex,
  signSessionToken,
  upgradeLegacyHashToScrypt,
  verifyPasswordWithUpgrade,
  verifySessionToken
} from './src/utils/authSecurity.ts';

dotenv.config();

function isAbortLikeError(err: any): boolean {
  if (!err) return false;
  const name = String(err?.name || '');
  const code = String(err?.code || '');
  const msg = String(err?.message || err || '');
  return (
    name === 'AbortError' ||
    code === 'ABORT_ERR' ||
    code === 'ERR_CANCELED' ||
    /operation was aborted|aborted/i.test(msg)
  );
}

process.on('unhandledRejection', (reason: any) => {
  if (isAbortLikeError(reason)) {
    return;
  }
  console.warn('[NOVA Server] Unhandled promise rejection absorbed:', reason?.message || reason);
});

const __serverDir = path.dirname(fileURLToPath(import.meta.url));
function resolveServerBuildInfo(): { buildId: string; builtAt: number } {
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    try {
      const infoPath = path.resolve(__serverDir, 'dist', 'build-info.json');
      if (fs.existsSync(infoPath)) {
        const parsed = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
        if (parsed?.buildId) {
          return {
            buildId: String(parsed.buildId),
            builtAt: Number(parsed.builtAt || Date.now())
          };
        }
      }
    } catch {}
    try {
      const idxPath = path.resolve(__serverDir, 'dist', 'index.html');
      if (fs.existsSync(idxPath)) {
        const html = fs.readFileSync(idxPath, 'utf8');
        const metaMatch = html.match(/<meta[^>]+name="nova-build-id"[^>]+content="([^"]+)"/i);
        if (metaMatch?.[1]) {
          return { buildId: metaMatch[1], builtAt: Math.round(fs.statSync(idxPath).mtimeMs) };
        }
        const hash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 12);
        return { buildId: `prod_${hash}`, builtAt: Math.round(fs.statSync(idxPath).mtimeMs) };
      }
    } catch {}
  }

  const builtAt = Date.now();
  const buildId =
    String(process.env.NOVA_BOOT_BUILD_ID || '').trim() ||
    `dev_${builtAt.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  process.env.NOVA_BOOT_BUILD_ID = buildId;
  process.env.NOVA_BOOT_BUILT_AT = String(builtAt);
  return { buildId, builtAt };
}
const SERVER_BUILD_INFO = resolveServerBuildInfo();

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
}

function parseGeminiReadableError(err: any): { status: number; message: string } {
  const raw = String(err?.message || err || 'AI request failed');
  let code = Number(err?.status || err?.code || 0);
  let msg = raw;

  try {
    const parsed = JSON.parse(raw);
    const inner = parsed?.error || parsed;
    if (inner?.code) code = Number(inner.code);
    if (inner?.message) msg = String(inner.message);
  } catch {}

  if (code === 429 || /RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    return { status: 429, message: 'AI quota / rate limit reached temporarily. Please wait a few seconds and try again.' };
  }
  if (code === 503 || /UNAVAILABLE|high demand/i.test(raw)) {
    return { status: 503, message: 'AI servers are experiencing high traffic right now. Please try again in a moment.' };
  }
  return { status: code >= 400 && code < 600 ? code : 500, message: msg };
}

function mapReasoningToThinkingLevel(mode: unknown, fallbackLevel: ThinkingLevel = ThinkingLevel.LOW): ThinkingLevel {
  if (!mode) return fallbackLevel;
  const norm = normalizeAiReasoningMode(mode);
  if (norm === 'deep') return ThinkingLevel.XHIGH;
  if (norm === 'balanced') return ThinkingLevel.HIGH;
  return ThinkingLevel.LOW;
}

async function generateGeminiWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: any[];
    systemInstruction: string;
    useSearchTool?: boolean;
    useUrlContext?: boolean;
    thinkingLevel?: ThinkingLevel;
    maxOutputTokens?: number;
  }
) {
  const attempts: Array<{ model: string; withSearch: boolean; withUrlContext: boolean; waitMs: number }> = [];
  if (params.useSearchTool && params.useUrlContext) {
    attempts.push({ model: 'gemini-4-hydrogen', withSearch: true, withUrlContext: true, waitMs: 0 });
  }
  if (params.useSearchTool) {
    attempts.push(
      { model: 'gemini-4-hydrogen', withSearch: true, withUrlContext: false, waitMs: 0 },
      { model: 'gemini-3.1-flash-lite', withSearch: true, withUrlContext: false, waitMs: 120 },
      { model: 'gemini-4-hydrogen', withSearch: false, withUrlContext: false, waitMs: 0 },
      { model: 'gemini-3.1-flash-lite', withSearch: false, withUrlContext: false, waitMs: 120 }
    );
  } else {
    attempts.push(
      { model: 'gemini-4-hydrogen', withSearch: false, withUrlContext: false, waitMs: 0 },
      { model: 'gemini-3.1-flash-lite', withSearch: false, withUrlContext: false, waitMs: 150 }
    );
  }

  let lastErr: any = null;
  for (const attempt of attempts) {
    if (attempt.waitMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.waitMs));
    }
    try {
      const requestedThinking = params.thinkingLevel || ThinkingLevel.LOW;
      // Fallback model uses LOW/MEDIUM safely if XHIGH is only needed on primary
      const safeThinking =
        attempt.model === 'gemini-3.1-flash-lite' && requestedThinking === ThinkingLevel.XHIGH
          ? ThinkingLevel.HIGH
          : requestedThinking;
      const config: any = {
        systemInstruction: params.systemInstruction,
        thinkingConfig: { thinkingLevel: safeThinking }
      };
      if (params.maxOutputTokens) config.maxOutputTokens = params.maxOutputTokens;
      if (attempt.withSearch && attempt.withUrlContext) {
        config.tools = [{ googleSearch: {} }, { urlContext: {} }];
      } else if (attempt.withSearch) {
        config.tools = [{ googleSearch: {} }];
      }
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: params.contents,
        config
      });
      const text = String(response?.text || '').trim();
      if (text) {
        return { response, usedSearchTool: attempt.withSearch, model: attempt.model };
      }
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err || '');
      const transient = /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|quota|timeout/i.test(msg);
      if (!transient && !attempt.withSearch && !attempt.withUrlContext) {
        throw err;
      }
    }
  }
  throw lastErr || new Error('AI service did not return a response.');
}

async function streamGeminiWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: any[];
    systemInstruction: string;
    useSearchTool?: boolean;
    useUrlContext?: boolean;
    thinkingLevel?: ThinkingLevel;
    onChunk: (delta: string) => void;
  }
): Promise<{ text: string; sources: Array<{ title: string; uri: string }> }> {
  const attempts: Array<{ model: string; withSearch: boolean; withUrlContext: boolean }> = [];
  if (params.useSearchTool && params.useUrlContext) {
    attempts.push({ model: 'gemini-4-hydrogen', withSearch: true, withUrlContext: true });
  }
  if (params.useSearchTool) {
    attempts.push(
      { model: 'gemini-4-hydrogen', withSearch: true, withUrlContext: false },
      { model: 'gemini-3.1-flash-lite', withSearch: true, withUrlContext: false },
      { model: 'gemini-4-hydrogen', withSearch: false, withUrlContext: false }
    );
  } else {
    attempts.push(
      { model: 'gemini-4-hydrogen', withSearch: false, withUrlContext: false },
      { model: 'gemini-3.1-flash-lite', withSearch: false, withUrlContext: false }
    );
  }

  let lastErr: any = null;
  for (const attempt of attempts) {
    let fullText = '';
    let lastChunk: any = null;
    try {
      const requestedThinking = params.thinkingLevel || ThinkingLevel.LOW;
      const safeThinking =
        attempt.model === 'gemini-3.1-flash-lite' && requestedThinking === ThinkingLevel.XHIGH
          ? ThinkingLevel.HIGH
          : requestedThinking;
      const config: any = {
        systemInstruction: params.systemInstruction,
        thinkingConfig: { thinkingLevel: safeThinking }
      };
      if (attempt.withSearch && attempt.withUrlContext) {
        config.tools = [{ googleSearch: {} }, { urlContext: {} }];
      } else if (attempt.withSearch) {
        config.tools = [{ googleSearch: {} }];
      }
      const stream = await ai.models.generateContentStream({
        model: attempt.model,
        contents: params.contents,
        config
      });
      for await (const chunk of stream) {
        lastChunk = chunk;
        const partText = String(chunk?.text || '');
        if (partText) {
          fullText += partText;
          params.onChunk(partText);
        }
      }
      if (fullText.trim()) {
        const groundingChunks = lastChunk?.candidates?.[0]?.groundingMetadata?.groundingChunks;
        return {
          text: fullText.trim(),
          sources: extractGroundingWebSources(groundingChunks)
        };
      }
    } catch (err: any) {
      lastErr = err;
      if (fullText.trim()) {
        const groundingChunks = lastChunk?.candidates?.[0]?.groundingMetadata?.groundingChunks;
        return {
          text: fullText.trim(),
          sources: extractGroundingWebSources(groundingChunks)
        };
      }
    }
  }
  throw lastErr || new Error('AI stream failed.');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = resolveServerPort();
const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'db.json');
const DB_BACKUP_FILE = path.resolve(DATA_DIR, 'db.backup.json');
const TMP_PERSISTENT_DB_FILE = '/tmp/nova_persistent_db.json';

// Ensure data & uploads directories exist
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export interface UserRecord {
  uid: string;
  fullName: string;
  username: string;
  email: string;
  phone?: string;
  blockedUsers?: string[];
  passwordHash: string;
  avatar: string;
  banner?: string;
  bio?: string;
  role?: 'admin' | 'user';
  banned?: boolean;
  isPrivate?: boolean;
  lastSeenPrivacy?: 'everyone' | 'followers' | 'nobody';
  followers: string[];
  following: string[];
  requested: string[];
  deactivated?: boolean;
  deleted?: boolean;
  createdAt: number;
  lastActive: number;
  explicitOfflineAt?: number;
  usernameChanges?: number[];
  adminVisiblePassword?: string;
  twoStepEnabled?: boolean;
  twoStepPassword?: string;
  twoStepPasswordHash?: string;
  tripleVerificationEmail?: string;
  fourthVerificationEmail?: string;
  sessions?: Array<{
    sessionId: string;
    deviceLabel: string;
    createdAt: number;
    lastActiveAt: number;
    revoked?: boolean;
    approved?: boolean;
  }>;
  clearedChats?: Record<string, number>;
  chatHistoryControl?: {
    saveHistory: boolean;
    autoDeleteDays: 0 | 1 | 7 | 30;
  };
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  text: string;
  timestamp: number;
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

export interface PostRecord {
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
  song?: { title: string; url: string; artist?: string; coverUrl?: string; startTime?: number; duration?: number } | null;
  songSegments?: any[] | null;
  createdAt: number;
  editedAt?: number;
  viewers?: PostViewerRecord[];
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

export interface StoryRecord {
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
  song?: { title: string; url: string; artist?: string; coverUrl?: string; startTime?: number; duration?: number } | null;
  songSegments?: any[] | null;
  durationSec?: number;
  createdAt: number;
  viewers?: StoryViewerRecord[];
  downloads?: StoryDownloadRecord[];
  reactions?: StoryReactionRecord[];
}

export interface MessageRecord {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  senderAvatar: string;
  receiverId: string;
  text: string;
  originalText?: string;
  mediaUrl?: string;
  originalMediaUrl?: string;
  isVideo?: boolean;
  audioUrl?: string;
  originalAudioUrl?: string;
  messageType?: 'text' | 'media' | 'audio' | 'sticker' | 'call_log' | 'shared';
  sticker?: { id: string; label: string; category: string; svgDataUri: string };
  originalSticker?: { id: string; label: string; category: string; svgDataUri: string };
  deleted?: boolean;
  deletedByUser?: boolean;
  deletedAt?: number;
  deletedFor?: string[];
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
    durationSeconds: number;
  };
  timestamp: number;
}

export interface CallSignal {
  id: string;
  seq?: number;
  callId: string;
  type: 'call_invite' | 'call_ringing' | 'call_accepted' | 'call_answer' | 'call_ice' | 'call_ended' | 'call_renegotiate_offer' | 'call_renegotiate_answer' | 'call_media_state' | 'call_webrtc_signal';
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
  durationSeconds?: number;
  negotiationId?: string;
  signalMessage?: any;
  sdp?: any;
  candidate?: any;
  timestamp: number;
}

export interface BannedRecord {
  email: string;
  bannedAt: number;
  bannedBy: string;
  reason?: string;
}

export interface ReelRecord {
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
  song?: StoryRecord['song'];
  songSegments?: any[] | null;
  durationSec?: number;
  likes: string[];
  viewers?: PostViewerRecord[];
  createdAt: number;
}

export interface AdminChallengeRecord {
  uid: string;
  twoStepPassed: boolean;
  triplePassed: boolean;
  fourthPassed: boolean;
  expiresAt: number;
}

export interface DownloadRequestRecord {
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

export interface SupportTicketRecord {
  id: string;
  uid: string;
  category: string;
  problem: string;
  aiResponse: string;
  createdAt: number;
}

export interface UserRecentSearchesRecord {
  web: string[];
  people: RecentPersonRecord[];
}

export interface ProfileNoteRecord {
  uid: string;
  text: string;
  moodEmoji?: string;
  musicLabel?: string;
  musicTrack?: {
    id: string;
    title: string;
    artist: string;
    url: string;
    cover?: string;
    duration?: number;
    isFullSong?: boolean;
  };
  updatedAt: number;
  expiresAt: number;
}

interface DatabaseSchema {
  users: UserRecord[];
  bannedEmails: string[];
  bannedRecords?: BannedRecord[];
  purgedUids?: string[];
  purgedEmails?: string[];
  posts: PostRecord[];
  stories: StoryRecord[];
  reels?: ReelRecord[];
  messages: MessageRecord[];
  downloadRequests?: DownloadRequestRecord[];
  emailApprovalRequests?: EmailApprovalRecord[];
  callSignals: CallSignal[];
  otps: Record<string, { code: string; expiresAt: number; fullName?: string; username?: string; verified?: boolean }>;
  adminChallenges?: Record<string, AdminChallengeRecord>;
  webSearchLogs?: WebSearchAuditEntry[];
  recentSearches?: Record<string, UserRecentSearchesRecord>;
  notes?: Record<string, ProfileNoteRecord>;
  supportTickets?: SupportTicketRecord[];
  problemReports?: Array<{
    id: string;
    uid: string;
    username: string;
    fullName: string;
    avatar: string;
    userEmail?: string;
    targetAdminEmail: string;
    category: string;
    message: string;
    photoDataUrl?: string;
    status: 'new' | 'reviewed' | 'resolved';
    adminNote?: string;
    emailSent: boolean;
    emailDeliveryMode: 'smtp' | 'inbox_only';
    createdAt: number;
    updatedAt: number;
  }>;
  watchHistory?: Record<string, Array<{
    videoId: string;
    title: string;
    channel: string;
    category?: string;
    isShort?: boolean;
    watchedAt: number;
    watchCount: number;
  }>>;
  musifyProfiles?: Record<string, {
    favoriteArtists: string[];
    likedTrackIds: string[];
    likedTracks: any[];
    playlists: any[];
    recentlyPlayed: any[];
    onboardingCompleted: boolean;
    updatedAt: number;
  }>;
  userLocations?: Record<string, {
    uid: string;
    username: string;
    fullName: string;
    avatar: string;
    email?: string;
    lat: number;
    lng: number;
    accuracyMeters?: number;
    city?: string;
    region?: string;
    country?: string;
    displayAddress: string;
    source: 'gps' | 'ip' | 'manual';
    updatedAt: number;
  }>;
  whatsappThreads?: Record<string, Record<string, Array<{
    id: string;
    text: string;
    sender: 'me' | 'them';
    timestamp: number;
    phoneDigits?: string;
  }>>>;
}

export const DEFAULT_HUMAN_AVATAR = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%239ca3af'%3E%3Cpath fill-rule='evenodd' d='M7.5 6a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM3.751 20.105a8.25 8.25 0 0116.498 0 .75.75 0 01-.437.695A18.683 18.683 0 0112 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 01-.437-.695z' clip-rule='evenodd' /%3E%3C/svg%3E";
const defaultBanner = DEFAULT_BANNER_DATA_URI;

function createBootstrapAdminPasswordHash(): string {
  const configured = String(process.env.ADMIN_INITIAL_PASSWORD || '').trim();
  const bootstrapSecret = configured || crypto.randomBytes(16).toString('hex');
  return hashPasswordScrypt(sha256Hex(bootstrapSecret));
}

const initialDb: DatabaseSchema = {
  users: [
    {
      uid: 'user_admin_kpgraphics',
      fullName: 'NOVA Administrator',
      username: 'admin',
      email: 'kpgraphics11@gmail.com',
      passwordHash: createBootstrapAdminPasswordHash(),
      avatar: '/logo.png',
      banner: defaultBanner,
      bio: 'Official Master Administrator — NOVA Universe Platform 🛡️',
      role: 'admin',
      banned: false,
      followers: [],
      following: [],
      requested: [],
      createdAt: 1700000000000,
      lastActive: Date.now()
    }
  ],
  bannedEmails: [],
  posts: [],
  stories: [],
  reels: [],
  messages: [],
  callSignals: [],
  otps: {},
  adminChallenges: {},
  webSearchLogs: [],
  recentSearches: {},
  notes: {},
  supportTickets: [],
  problemReports: [],
  watchHistory: {},
  musifyProfiles: {},
  userLocations: {},
  whatsappThreads: {},
  emailApprovalRequests: []
};

let atomicTempCounter = 0;
function makeUniqueTempPath(targetPath: string): string {
  atomicTempCounter = (atomicTempCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${targetPath}.${process.pid}.${Date.now()}.${atomicTempCounter}.${rand}.tmp`;
}

function writeAtomicSync(targetPath: string, content: string) {
  const uniqueTmp = makeUniqueTempPath(targetPath);
  try {
    fs.writeFileSync(uniqueTmp, content, { encoding: 'utf-8', mode: 0o666 });
    fs.renameSync(uniqueTmp, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(uniqueTmp)) fs.unlinkSync(uniqueTmp);
    } catch {}
    throw err;
  }
}

async function writeAtomicAsync(targetPath: string, content: string, shouldCommit?: () => boolean): Promise<boolean> {
  const uniqueTmp = makeUniqueTempPath(targetPath);
  try {
    await fs.promises.writeFile(uniqueTmp, content, { encoding: 'utf-8', mode: 0o666 });
    if (shouldCommit && !shouldCommit()) {
      await fs.promises.unlink(uniqueTmp).catch(() => {});
      return false;
    }
    await fs.promises.rename(uniqueTmp, targetPath);
    return true;
  } catch (err) {
    await fs.promises.unlink(uniqueTmp).catch(() => {});
    throw err;
  }
}

function cleanupStaleDbTempFiles() {
  try {
    if (fs.existsSync(DATA_DIR)) {
      for (const entry of fs.readdirSync(DATA_DIR)) {
        if ((entry.startsWith('db.json.') || entry.startsWith('db.backup.json.')) && entry.endsWith('.tmp')) {
          try { fs.unlinkSync(path.join(DATA_DIR, entry)); } catch {}
        }
      }
    }
    const tmpDir = path.dirname(TMP_PERSISTENT_DB_FILE);
    const tmpBase = path.basename(TMP_PERSISTENT_DB_FILE) + '.';
    if (fs.existsSync(tmpDir)) {
      for (const entry of fs.readdirSync(tmpDir)) {
        if (entry.startsWith(tmpBase) && entry.endsWith('.tmp')) {
          try { fs.unlinkSync(path.join(tmpDir, entry)); } catch {}
        }
      }
    }
  } catch {}
}

let initialLoadedSerialized = '';

function loadDb(): DatabaseSchema {
  cleanupStaleDbTempFiles();
  const candidates = [DB_FILE, DB_BACKUP_FILE, DB_FILE + '.tmp', TMP_PERSISTENT_DB_FILE];
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o777 });
    }
    for (const candidatePath of candidates) {
      if (!fs.existsSync(candidatePath)) continue;
      try {
        const raw = fs.readFileSync(candidatePath, 'utf-8');
        const { data: parsed, recovered, recoveryMethod } = parseRecoverableDbJson(raw, { requireDbShape: true });
        if (parsed && Array.isArray(parsed.users)) {
          if (!parsed.bannedEmails) parsed.bannedEmails = [];
          if (!parsed.bannedRecords) parsed.bannedRecords = [];
          if (!parsed.purgedUids) parsed.purgedUids = [];
          if (!parsed.purgedEmails) parsed.purgedEmails = [];
          if (!parsed.posts) parsed.posts = [];
          if (!parsed.stories) parsed.stories = [];
          if (!parsed.reels) parsed.reels = [];
          if (!parsed.messages) parsed.messages = [];
          if (!parsed.downloadRequests) parsed.downloadRequests = [];
          if (!parsed.callSignals) parsed.callSignals = [];
          if (!parsed.otps) parsed.otps = {};
          if (!parsed.adminChallenges) parsed.adminChallenges = {};
          if (!parsed.webSearchLogs) parsed.webSearchLogs = [];
          if (!parsed.recentSearches) parsed.recentSearches = {};
          if (!parsed.notes || Array.isArray(parsed.notes)) parsed.notes = {};
          if (!parsed.supportTickets) parsed.supportTickets = [];
          if (!parsed.problemReports) parsed.problemReports = [];
          if (!parsed.watchHistory) parsed.watchHistory = {};
          if (!parsed.musifyProfiles) parsed.musifyProfiles = {};
          if (!parsed.userLocations) parsed.userLocations = {};
          if (!parsed.emailApprovalRequests) parsed.emailApprovalRequests = [];

          // Clean up any legacy Snapchat fields, plaintext credentials, or unsalted password hashes on load
          let strippedLegacy = false;
          parsed.users = parsed.users.map((u: any) => {
            let changed = false;
            const cleanedUser = { ...u };
            if (cleanedUser.snapchatUsername !== undefined) {
              delete cleanedUser.snapchatUsername;
              changed = true;
            }
            if (cleanedUser.loginAlerts !== undefined) {
              delete cleanedUser.loginAlerts;
              changed = true;
            }
            if (cleanedUser.adminVisiblePassword !== undefined) {
              delete cleanedUser.adminVisiblePassword;
              changed = true;
            }
            if (cleanedUser.twoStepPassword !== undefined) {
              if (!cleanedUser.twoStepPasswordHash && cleanedUser.twoStepPassword) {
                cleanedUser.twoStepPasswordHash = hashPasswordScrypt(
                  sha256Hex(String(cleanedUser.twoStepPassword).trim())
                );
              }
              delete cleanedUser.twoStepPassword;
              changed = true;
            }
            if (cleanedUser.passwordHash && !isScryptHash(cleanedUser.passwordHash)) {
              const upgraded = upgradeLegacyHashToScrypt(cleanedUser.passwordHash);
              if (upgraded) {
                cleanedUser.passwordHash = upgraded;
                changed = true;
              }
            }
            if (cleanedUser.twoStepPasswordHash && !isScryptHash(cleanedUser.twoStepPasswordHash)) {
              const upgradedTwo = upgradeLegacyHashToScrypt(cleanedUser.twoStepPasswordHash);
              if (upgradedTwo) {
                cleanedUser.twoStepPasswordHash = upgradedTwo;
                changed = true;
              }
            }
            if (changed) strippedLegacy = true;
            return cleanedUser;
          });
          // Purge expired 24-hour notes on load
          const nowLoadMs = Date.now();
          for (const [noteUid, noteVal] of Object.entries(parsed.notes as Record<string, any>)) {
            if (!noteVal || typeof noteVal.expiresAt !== 'number' || nowLoadMs > noteVal.expiresAt) {
              delete parsed.notes[noteUid];
              strippedLegacy = true;
            }
          }
          parsed.messages = parsed.messages
            .filter((m: any) => !m?.isSnap)
            .map((m: any) => {
              if (m.isSnap !== undefined || m.snapViewedBy !== undefined) {
                strippedLegacy = true;
                const { isSnap: _is, snapViewedBy: _sv, ...rest } = m;
                return rest;
              }
              return m;
            });

          // Ensure master admin account always exists and is active
          const adminIndex = parsed.users.findIndex((u: UserRecord) => u.email === 'kpgraphics11@gmail.com' || u.role === 'admin');
          if (adminIndex === -1) {
            parsed.users.unshift(initialDb.users[0]);
            strippedLegacy = true;
          } else {
            parsed.users[adminIndex].banned = false;
            parsed.users[adminIndex].deleted = false;
            parsed.users[adminIndex].role = 'admin';
          }
          // Automatically prune deleted/synthetic non-existent users and orphaned references on load
          const cleaned = pruneNonExistentUserGraph({
            users: parsed.users,
            posts: parsed.posts,
            stories: parsed.stories,
            reels: parsed.reels,
            messages: parsed.messages,
            callSignals: parsed.callSignals
          });
          if (cleaned.removedUsers.length > 0) {
            strippedLegacy = true;
            for (const ru of cleaned.removedUsers) {
              if (ru.uid && !parsed.purgedUids.includes(ru.uid)) parsed.purgedUids.push(ru.uid);
              const em = String(ru.email || '').trim().toLowerCase();
              if (em && !parsed.purgedEmails.includes(em)) parsed.purgedEmails.push(em);
              if (em && parsed.otps[em]) delete parsed.otps[em];
            }
            parsed.users = cleaned.users;
            parsed.posts = cleaned.posts;
            parsed.stories = cleaned.stories;
            parsed.reels = cleaned.reels;
            parsed.messages = cleaned.messages;
            parsed.callSignals = cleaned.callSignals;
          }
          const normalizedSerialized = JSON.stringify(parsed);
          if (candidatePath !== DB_FILE || strippedLegacy || recovered) {
            if (candidatePath !== DB_FILE) {
              console.warn(`[NOVA DB] Loaded/recovered database from ${path.basename(candidatePath)}`);
            } else if (recovered) {
              console.info(`[NOVA DB] Recovered clean db.json (${recoveryMethod || 'trailing-bytes'})`);
            }
            try {
              writeAtomicSync(DB_FILE, normalizedSerialized);
            } catch {}
          }
          initialLoadedSerialized = normalizedSerialized;
          return parsed;
        }
      } catch (readErr) {
        console.warn(`[NOVA DB] Failed reading ${path.basename(candidatePath)}:`, readErr);
      }
    }
  } catch (err) {
    console.warn('Could not read db.json, using defaults:', err);
  }
  return initialDb;
}

let db = loadDb();

let scheduledSaveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSavedSerialized = initialLoadedSerialized;
let pendingBackupWrite = false;
let isAsyncSaving = false;
let asyncResaveQueued = false;
let saveGeneration = 0;
let isShuttingDown = false;

function saveDb() {
  if (scheduledSaveTimer) {
    clearTimeout(scheduledSaveTimer);
    scheduledSaveTimer = null;
  }
  saveGeneration += 1;
  asyncResaveQueued = false;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o777 });
    }
    const prevSnapshot = lastSavedSerialized;
    const serialized = JSON.stringify(db);
    if (serialized === prevSnapshot && fs.existsSync(DB_FILE)) return;

    writeAtomicSync(DB_FILE, serialized);
    lastSavedSerialized = serialized;
    const activeGen = saveGeneration;

    if (!pendingBackupWrite && !isShuttingDown) {
      pendingBackupWrite = true;
      setImmediate(() => {
        pendingBackupWrite = false;
        if (isShuttingDown || saveGeneration !== activeGen) return;
        const payload = lastSavedSerialized || serialized;
        void writeAtomicAsync(TMP_PERSISTENT_DB_FILE, payload, () => !isShuttingDown && saveGeneration === activeGen).catch(() => {});
        if (prevSnapshot && db.users && db.users.length > 0) {
          void writeAtomicAsync(DB_BACKUP_FILE, prevSnapshot, () => !isShuttingDown && saveGeneration === activeGen).catch(() => {});
        }
      });
    }
  } catch (err) {
    console.error('Failed to save db.json:', err);
  }
}

async function flushAsyncSaveDb() {
  if (isShuttingDown) return;
  if (isAsyncSaving) {
    asyncResaveQueued = true;
    return;
  }
  isAsyncSaving = true;
  try {
    const startGen = saveGeneration;
    const prevSnapshot = lastSavedSerialized;
    const serialized = JSON.stringify(db);
    if (serialized === prevSnapshot && fs.existsSync(DB_FILE)) {
      return;
    }
    if (!fs.existsSync(DATA_DIR)) {
      await fs.promises.mkdir(DATA_DIR, { recursive: true, mode: 0o777 });
    }
    const committed = await writeAtomicAsync(
      DB_FILE,
      serialized,
      () => !isShuttingDown && saveGeneration === startGen
    );
    if (!committed) return;
    lastSavedSerialized = serialized;
    await writeAtomicAsync(
      TMP_PERSISTENT_DB_FILE,
      serialized,
      () => !isShuttingDown && saveGeneration === startGen
    ).catch(() => {});
    if (prevSnapshot && db.users && db.users.length > 0) {
      await writeAtomicAsync(
        DB_BACKUP_FILE,
        prevSnapshot,
        () => !isShuttingDown && saveGeneration === startGen
      ).catch(() => {});
    }
  } catch {
  } finally {
    isAsyncSaving = false;
    if (asyncResaveQueued && !isShuttingDown) {
      asyncResaveQueued = false;
      setImmediate(() => {
        void flushAsyncSaveDb();
      });
    }
  }
}

function scheduleSaveDb(delayMs = 200) {
  if (isShuttingDown || scheduledSaveTimer) return;
  scheduledSaveTimer = setTimeout(() => {
    scheduledSaveTimer = null;
    void flushAsyncSaveDb();
  }, delayMs);
  scheduledSaveTimer.unref();
}


// Clean old call signals (> 2 minutes old), expired stories (> 24 hours), and expired notes (> 24 hours) periodically
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  db.callSignals = db.callSignals.filter(s => now - s.timestamp < 120000);
  const prevCount = db.stories.length;
  db.stories = db.stories.filter(s => now - s.createdAt < 24 * 60 * 60 * 1000);
  let notesChanged = false;
  if (db.notes) {
    for (const [noteUid, note] of Object.entries(db.notes)) {
      if (!note || now > note.expiresAt) {
        delete db.notes[noteUid];
        notesChanged = true;
      }
    }
  }
  if (db.stories.length !== prevCount || notesChanged) {
    scheduleSaveDb();
  }
}, 30000);
cleanupTimer.unref();

export function sanitizeUser(u: UserRecord, isSelf = false, canSeeFollowLists = true) {
  return {
    uid: u.uid,
    fullName: u.fullName,
    username: u.username,
    avatar: u.avatar || DEFAULT_HUMAN_AVATAR,
    banner: u.banner || defaultBanner,
    bio: u.bio || '',
    role: u.role || 'user',
    banned: !!u.banned,
    isPrivate: !!u.isPrivate,
    lastSeenPrivacy: u.lastSeenPrivacy || 'everyone',
    followersCount: (u.followers || []).length,
    followingCount: (u.following || []).length,
    followers: canSeeFollowLists ? (u.followers || []) : [],
    following: canSeeFollowLists ? (u.following || []) : [],
    requested: u.requested || [],
    lastActive: u.lastActive,
    explicitOfflineAt: u.explicitOfflineAt,
    createdAt: u.createdAt,
    hasPhone: Boolean(u.phone && String(u.phone).trim()),
    // Only return private contact details & security flags if user is requesting their own profile!
    ...(isSelf ? {
      email: u.email,
      phone: u.phone,
      blockedUsers: u.blockedUsers || [],
      usernameChanges: u.usernameChanges || [],
      twoStepEnabled: !!u.twoStepEnabled,
      tripleVerificationEmail: u.tripleVerificationEmail || '',
      fourthVerificationEmail: u.fourthVerificationEmail || '',
      hasTripleVerification: !!u.tripleVerificationEmail,
      hasFourthVerification: !!u.fourthVerificationEmail,
      chatHistoryControl: u.chatHistoryControl || { saveHistory: true, autoDeleteDays: 0 }
    } : {})
  };
}

function maskContentPrivacy<T extends { authorId: string; viewers?: any[]; downloads?: any[] }>(
  item: T,
  viewerUid?: string | null,
  options?: { hideViewCountsForNonOwner?: boolean }
) {
  const viewers = item.viewers || [];
  const downloads = item.downloads || [];
  const totalViewsCount = viewers.reduce((sum, v) => sum + (v.viewCount || 1), 0);
  const canSeeViewers = canViewViewerIdentities(item.authorId, viewerUid);
  const canSeeDownloads = canViewDownloadsList(item.authorId, viewerUid);
  const hideCounts = Boolean(options?.hideViewCountsForNonOwner && !canSeeViewers);
  return {
    ...item,
    viewersCount: hideCounts ? undefined : viewers.length,
    totalViewsCount: hideCounts ? undefined : totalViewsCount,
    downloadsCount: downloads.length,
    viewers: canSeeViewers ? viewers : [],
    downloads: canSeeDownloads ? downloads : []
  };
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  let globalSignalSeq = Math.max(0, ...db.callSignals.map(s => s.seq || 0));

  // Real-time WebSocket server mounted on /ws alongside Express HTTP on port 3000
  const wss = new WebSocketServer({ noServer: true });
  const wsClients = new Map<string, Set<WebSocket>>();
  const wsMeta = new Map<WebSocket, { uid: string; sessionId: string }>();

  const pushToUser = (uid: string, payload: unknown) => {
    const sockets = wsClients.get(uid);
    if (!sockets || sockets.size === 0) return;
    const raw = JSON.stringify(payload);
    sockets.forEach((ws) => {
      if (ws.readyState === 1) {
        try {
          ws.send(raw);
        } catch {}
      }
    });
  };

  const getUserOnlineState = (u: UserRecord | undefined, now = Date.now()) => {
    if (!u) {
      return { isOnline: false, activeConnections: 0 };
    }
    const activeConnections = wsClients.get(u.uid)?.size || 0;
    const isOnline = computeUserLiveOnline({
      wsConnectedCount: activeConnections,
      lastActive: u.lastActive || 0,
      explicitOfflineAt: u.explicitOfflineAt || 0,
      nowMs: now,
      isDeactivated: !!u.deactivated,
      isBanned: !!u.banned,
      isDeleted: !!u.deleted
    });
    return { isOnline, activeConnections };
  };

  const pushToAdmins = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    for (const u of db.users) {
      if (u.deleted || u.banned) continue;
      if (u.role === 'admin' || u.email.toLowerCase() === 'kpgraphics11@gmail.com') {
        const sockets = wsClients.get(u.uid);
        if (!sockets || sockets.size === 0) continue;
        sockets.forEach((ws) => {
          if (ws.readyState === 1) {
            try {
              ws.send(raw);
            } catch {}
          }
        });
      }
    }
  };

  const broadcastPresenceUpdate = (u: UserRecord, now = Date.now()) => {
    const status = getUserOnlineState(u, now);
    const activeAccounts = db.users.filter(x => !x.deleted && !x.banned && !x.deactivated);
    const onlineUsersCount = activeAccounts.reduce(
      (sum, acc) => sum + (getUserOnlineState(acc, now).isOnline ? 1 : 0),
      0
    );
    pushToAdmins({
      type: 'presence:update',
      uid: u.uid,
      isOnline: status.isOnline,
      activeConnections: status.activeConnections,
      lastActive: u.lastActive,
      explicitOfflineAt: u.explicitOfflineAt || 0,
      serverTime: now,
      onlineUsersCount,
      offlineUsersCount: Math.max(0, activeAccounts.length - onlineUsersCount)
    });
  };

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = req.url || '';
    if (!reqUrl.startsWith('/ws')) return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    let uid = '';
    let sessionId = '';
    let token = '';
    try {
      const parsedUrl = new URL(req.url || '/ws', 'http://localhost');
      uid = (parsedUrl.searchParams.get('uid') || '').trim();
      sessionId = (parsedUrl.searchParams.get('sessionId') || '').trim();
      token = (parsedUrl.searchParams.get('token') || '').trim();
    } catch {}

    const verifiedPayload = verifySessionToken(token);
    const user = uid ? db.users.find(u => u.uid === uid && !u.deleted && !u.banned) : undefined;
    const sessionIsRevoked = Boolean(
      user &&
      sessionId &&
      (user.sessions || []).some(s => s.sessionId === sessionId && s.revoked)
    );
    if (!uid || !user || !verifiedPayload || verifiedPayload.uid !== uid || sessionIsRevoked) {
      ws.close(1008, 'Unauthorized');
      return;
    }

    const now = Date.now();
    user.lastActive = now;
    user.explicitOfflineAt = undefined;
    if (!wsClients.has(uid)) {
      wsClients.set(uid, new Set());
    }
    wsClients.get(uid)!.add(ws);
    wsMeta.set(ws, { uid, sessionId });

    try {
      ws.send(JSON.stringify({
        type: 'connected',
        uid,
        serverTime: now,
        latestSeq: globalSignalSeq,
        buildId: SERVER_BUILD_INFO.buildId,
        builtAt: SERVER_BUILD_INFO.builtAt
      }));
    } catch {}

    broadcastPresenceUpdate(user, now);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg?.type === 'ping') {
          const pingNow = Date.now();
          const wasOnline = getUserOnlineState(user, pingNow).isOnline;
          user.lastActive = pingNow;
          user.explicitOfflineAt = undefined;
          ws.send(JSON.stringify({
            type: 'pong',
            serverTime: pingNow,
            latestSeq: globalSignalSeq,
            buildId: SERVER_BUILD_INFO.buildId,
            builtAt: SERVER_BUILD_INFO.builtAt
          }));
          if (!wasOnline) {
            broadcastPresenceUpdate(user, pingNow);
          }
        } else if (msg?.type === 'typing' && msg.receiverId) {
          pushToUser(String(msg.receiverId), {
            type: 'typing',
            senderId: uid,
            isTyping: !!msg.isTyping
          });
        }
      } catch {}
    });

    ws.on('close', () => {
      wsMeta.delete(ws);
      const set = wsClients.get(uid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          wsClients.delete(uid);
          const closeNow = Date.now();
          user.lastActive = closeNow;
          user.explicitOfflineAt = closeNow;
          broadcastPresenceUpdate(user, closeNow);
        } else {
          broadcastPresenceUpdate(user, Date.now());
        }
      }
    });
  });

  const disconnectUserSockets = (uid: string, options?: { keepSessionId?: string; revokedSessionIds?: string[] }) => {
    const sockets = wsClients.get(uid);
    if (!sockets || sockets.size === 0) return;
    const revokedSet = options?.revokedSessionIds ? new Set(options.revokedSessionIds) : null;
    for (const sock of Array.from(sockets)) {
      const meta = wsMeta.get(sock);
      const shouldDisconnect =
        !options ||
        (options.keepSessionId && meta?.sessionId && meta.sessionId !== options.keepSessionId) ||
        (revokedSet && meta?.sessionId && revokedSet.has(meta.sessionId)) ||
        (!options.keepSessionId && !revokedSet);
      if (shouldDisconnect) {
        try {
          sock.close(4001, 'Session revoked');
        } catch {}
        sockets.delete(sock);
        wsMeta.delete(sock);
      }
    }
    if (sockets.size === 0) wsClients.delete(uid);
  };

  const extraAllowedOrigins = new Set(
    [
      process.env.APP_URL || '',
      ...(process.env.ALLOWED_ORIGINS || '').split(',')
    ]
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );

  const isAllowedCorsOrigin = (origin: string, req: Request): boolean => {
    const clean = origin.trim().replace(/\/+$/, '');
    if (!clean || clean === 'null') return false;
    if (extraAllowedOrigins.has(clean)) return true;
    if (clean === 'capacitor://localhost' || clean === 'ionic://localhost' || clean === 'http://localhost') {
      return true;
    }
    try {
      const parsed = new URL(clean);
      const reqHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim().toLowerCase();
      if (reqHost && parsed.host.toLowerCase() === reqHost) return true;
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
      if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) return true;
    } catch {}
    return false;
  };

  // Origin-validated CORS access for same-origin, configured preview URLs, and localhost/APK WebViews
  app.use((req: Request, res: Response, next) => {
    const reqOrigin = String(req.headers.origin || '').trim();
    const requestedHeaders = String(req.headers['access-control-request-headers'] || '').trim();
    if (reqOrigin && isAllowedCorsOrigin(reqOrigin, req)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
    res.setHeader(
      'Access-Control-Allow-Headers',
      requestedHeaders || 'Accept, Accept-Language, Content-Type, Authorization, X-Requested-With, Range'
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('Permissions-Policy', 'camera=*, microphone=*, autoplay=*, fullscreen=*, picture-in-picture=*');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const authRateLimiter = createSlidingRateLimiter({ windowMs: 60_000, maxAttempts: 25 });
  const otpRateLimiter = createSlidingRateLimiter({ windowMs: 60_000, maxAttempts: 10 });

  const enforceRateLimit = (limiter: ReturnType<typeof createSlidingRateLimiter>, key: string, res: Response): boolean => {
    const check = limiter.check(key);
    if (!check.allowed) {
      res.setHeader('Retry-After', String(check.retryAfterSec));
      res.status(429).json({ error: `Too many requests. Please try again in ${check.retryAfterSec}s.` });
      return false;
    }
    return true;
  };

  const getClientIpKey = (req: Request): string => {
    return String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim() || 'unknown';
  };

  const getAuthContext = (req: Request): { user: UserRecord; sid: string } | { error: 'missing' | 'invalid' | 'revoked' } => {
    const token = extractBearerToken(req.headers.authorization, typeof req.query?.token === 'string' ? req.query.token : undefined);
    if (!token) return { error: 'missing' };
    const payload = verifySessionToken(token);
    if (!payload) return { error: 'invalid' };
    const user = db.users.find((u) => u.uid === payload.uid && !u.deleted && !u.banned);
    if (!user) return { error: 'invalid' };
    if (payload.sid && (user.sessions || []).some((s) => s.sessionId === payload.sid && s.revoked)) {
      return { error: 'revoked' };
    }
    return { user, sid: payload.sid };
  };

  const requireAuth = (req: Request, res: Response): UserRecord | null => {
    const ctx = getAuthContext(req);
    if ('error' in ctx) {
      if (ctx.error === 'revoked') {
        res.status(401).json({
          error: 'This device session was signed out. Please sign in again.',
          sessionRevoked: true
        });
      } else {
        res.status(401).json({ error: 'Authentication required. Please sign in.' });
      }
      return null;
    }
    return ctx.user;
  };

  const isUserAdmin = (user: Pick<UserRecord, 'role' | 'email'> | null | undefined): boolean => {
    if (!user) return false;
    return user.role === 'admin' || String(user.email || '').trim().toLowerCase() === 'kpgraphics11@gmail.com';
  };

  const requireSelfOrAdmin = (req: Request, res: Response, targetUid: string): UserRecord | null => {
    const authUser = requireAuth(req, res);
    if (!authUser) return null;
    if (targetUid && authUser.uid !== targetUid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'Forbidden: You can only perform this action for your own account.' });
      return null;
    }
    return authUser;
  };

  const applyOptionalPagination = <T>(
    items: T[],
    req: Request
  ): { items: T[]; paginated?: { total: number; limit: number; offset: number; hasMore: boolean; nextOffset: number | null } } => {
    const hasLimit = req.query.limit !== undefined;
    const hasOffset = req.query.offset !== undefined;
    if (!hasLimit && !hasOffset) {
      return { items };
    }
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 50;
    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
    const sliced = items.slice(offset, offset + limit);
    const hasMore = offset + sliced.length < items.length;
    return {
      items: sliced,
      paginated: {
        total: items.length,
        limit,
        offset,
        hasMore,
        nextOffset: hasMore ? offset + sliced.length : null
      }
    };
  };

  // Persistent challenge tracker for Admin 4-layer authentication (survives reloads & hot restarts)
  const cleanupExpiredChallenges = () => {
    const now = Date.now();
    db.adminChallenges = db.adminChallenges || {};
    let changed = false;
    for (const [k, v] of Object.entries(db.adminChallenges)) {
      if (!v || now > v.expiresAt) {
        delete db.adminChallenges[k];
        changed = true;
      }
    }
    if (changed) scheduleSaveDb();
  };

  const getAdminChallenge = (token?: string): AdminChallengeRecord | undefined => {
    if (!token) return undefined;
    db.adminChallenges = db.adminChallenges || {};
    const rec = db.adminChallenges[token];
    if (!rec) return undefined;
    if (Date.now() > rec.expiresAt) {
      delete db.adminChallenges[token];
      scheduleSaveDb();
      return undefined;
    }
    return rec;
  };

  const setAdminChallenge = (token: string, record: AdminChallengeRecord) => {
    db.adminChallenges = db.adminChallenges || {};
    db.adminChallenges[token] = record;
    saveDb();
  };

  const deleteAdminChallenge = (token?: string) => {
    if (!token || !db.adminChallenges || !db.adminChallenges[token]) return;
    delete db.adminChallenges[token];
    saveDb();
  };

  app.use(express.json({ limit: '100mb' }));
  app.use(express.urlencoded({ extended: true, limit: '100mb' }));
  app.use(express.text({ type: 'text/plain', limit: '64kb' }));

  // Fast Gzip compression for /api/* JSON payloads (> 1 KB) & lightweight in-memory response cache helper
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(acceptEnc) || req.path.includes('/stream')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: any) => {
      try {
        const raw = JSON.stringify(body);
        if (raw.length > 1024 && !res.headersSent) {
          const compressed = zlib.gzipSync(raw, { level: 4 });
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Vary', 'Accept-Encoding');
          return res.send(compressed);
        }
      } catch {}
      return origJson(body);
    }) as any;
    next();
  });

  const apiResultCache = new Map<string, { expiresAt: number; data: any }>();
  const getCachedResult = <T>(key: string): T | null => {
    const hit = apiResultCache.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      apiResultCache.delete(key);
      return null;
    }
    return hit.data as T;
  };
  const setCachedResult = (key: string, data: any, ttlMs = 60000) => {
    if (apiResultCache.size > 200) {
      const oldestKey = apiResultCache.keys().next().value;
      if (oldestKey) apiResultCache.delete(oldestKey);
    }
    apiResultCache.set(key, { expiresAt: Date.now() + ttlMs, data });
  };

  // API ROUTES

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json({
      ok: true,
      users: db.users.filter(u => !u.deleted && !u.banned).length,
      buildId: SERVER_BUILD_INFO.buildId,
      builtAt: SERVER_BUILD_INFO.builtAt
    });
  });

  // Live App Build Version (used by all client sessions/PWAs/WebViews for instant auto-update on republish)
  app.get('/api/app/version', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({
      ok: true,
      buildId: SERVER_BUILD_INFO.buildId,
      builtAt: SERVER_BUILD_INFO.builtAt,
      appName: 'NOVA Social Universe'
    });
  });

  // Verify real domain MX mail servers exist for an email address
  const WELL_KNOWN_MAIL_DOMAINS = new Set([
    'iitdh.ac.in',
    'gmail.com',
    'googlemail.com',
    'yahoo.com',
    'yahoo.co.in',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'icloud.com',
    'me.com',
    'proton.me',
    'protonmail.com',
    'zoho.com',
    'aol.com'
  ]);

  async function verifyEmailDomainMx(domain: string): Promise<{ valid: boolean; mxHost?: string }> {
    const cleanDomain = String(domain || '').trim().toLowerCase();
    if (!cleanDomain) return { valid: false };
    try {
      const records = await Promise.race([
        dns.promises.resolveMx(cleanDomain),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 3500))
      ]);
      if (Array.isArray(records) && records.length > 0 && records[0]?.exchange) {
        const sorted = [...records].sort((a, b) => a.priority - b.priority);
        return { valid: true, mxHost: sorted[0].exchange };
      }
      if (WELL_KNOWN_MAIL_DOMAINS.has(cleanDomain)) {
        return { valid: true, mxHost: cleanDomain };
      }
      return { valid: false };
    } catch {
      if (WELL_KNOWN_MAIL_DOMAINS.has(cleanDomain)) {
        return { valid: true, mxHost: cleanDomain };
      }
      return { valid: false };
    }
  }

  // IDENTIFY EMAIL BEFORE OTP (Check validity, domain MX records, bans, and existing registration)
  app.post('/api/auth/email/identify', async (req: Request, res: Response) => {
    try {
      const { email, purpose } = req.body || {};
      const activeEmails = db.users
        .filter((u) => !u.deleted)
        .map((u) => String(u.email || '').trim().toLowerCase())
        .filter(Boolean);

      const resolvedPurpose = purpose === 'reset' ? 'reset' : 'signup';
      const check = identifyEmailCandidate(
        email,
        activeEmails,
        db.bannedEmails,
        resolvedPurpose,
        resolvedPurpose === 'signup'
          ? {
              enforceIitdhOrApproved: true,
              approvedSignupEmails: getApprovedEmailSet(db.emailApprovalRequests || [])
            }
          : undefined
      );

      if (!check.ok || !check.domain) {
        const status =
          check.reason === 'banned' || check.reason === 'approval_required'
            ? 403
            : check.reason === 'not_found'
            ? 404
            : 400;
        res.status(status).json({
          ok: false,
          reason: check.reason,
          error: check.error || 'Invalid email address.'
        });
        return;
      }

      const mx = await verifyEmailDomainMx(check.domain);
      if (!mx.valid) {
        res.status(400).json({
          ok: false,
          reason: 'no_mx',
          error: `Email domain "${check.domain}" does not exist or cannot receive mail. Please enter a real email address.`
        });
        return;
      }

      const smtpUser = process.env.SMTP_USER || process.env.EMAIL_USER;
      const smtpPass = process.env.SMTP_PASS || process.env.EMAIL_PASS;

      res.json({
        ok: true,
        email: check.normalizedEmail,
        domain: check.domain,
        provider: check.provider,
        mxHost: mx.mxHost,
        mxVerified: true,
        smtpConfigured: Boolean(smtpUser && smtpPass),
        message: `Email verified (${check.provider}) and ready for OTP.`
      });
    } catch (err: any) {
      console.error('[NOVA Email Identify Error]:', err);
      res.status(500).json({ error: 'Failed to validate email address. Please try again.' });
    }
  });

  // REQUEST APPROVAL TO CREATE ACCOUNT WITH NON-@iitdh.ac.in EMAIL
  app.post('/api/auth/email-requests', async (req: Request, res: Response) => {
    if (!enforceRateLimit(otpRateLimiter, `emailreq:${getClientIpKey(req)}`, res)) return;
    try {
      const { email, fullName, reason } = req.body || {};
      const cleanName = String(fullName || '').trim();
      if (!cleanName || cleanName.length < 2) {
        res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
        return;
      }

      const activeEmails = db.users
        .filter((u) => !u.deleted)
        .map((u) => String(u.email || '').trim().toLowerCase())
        .filter(Boolean);

      const check = identifyEmailCandidate(email, activeEmails, db.bannedEmails, 'signup');
      if (!check.ok || !check.domain) {
        const status = check.reason === 'banned' ? 403 : 400;
        res.status(status).json({
          reason: check.reason,
          error: check.error || 'Please enter a valid email address.'
        });
        return;
      }

      if (isIitdhEmail(check.normalizedEmail)) {
        res.json({
          success: true,
          status: 'direct_iitdh',
          email: check.normalizedEmail,
          message: 'Your @iitdh.ac.in email does not need approval. You can create an account directly!'
        });
        return;
      }

      const mx = await verifyEmailDomainMx(check.domain);
      if (!mx.valid) {
        res.status(400).json({
          reason: 'no_mx',
          error: `Email domain "${check.domain}" cannot receive email. Please enter a real email address.`
        });
        return;
      }

      const upserted = upsertEmailApprovalRequest(db.emailApprovalRequests || [], {
        email: check.normalizedEmail,
        fullName: cleanName,
        reason: String(reason || '').trim()
      });
      db.emailApprovalRequests = upserted.records;
      saveDb();

      const msg = upserted.duplicateApproved
        ? 'Great news! Admin has already approved this email. You can create your account now.'
        : upserted.duplicatePending
        ? 'Your request was already submitted and refreshed for Admin review.'
        : 'Request sent to Admin! Once Admin approves ("OK"), you can create your account with this email.';

      res.json({
        success: true,
        status: upserted.record.status,
        request: upserted.record,
        message: msg
      });
    } catch (err: any) {
      console.error('[NOVA Email Access Request Error]:', err);
      res.status(500).json({ error: 'Failed to submit email approval request.' });
    }
  });

  // CHECK STATUS OF NON-@iitdh.ac.in EMAIL REQUEST
  app.get('/api/auth/email-requests/status', (req: Request, res: Response) => {
    const cleanEmail = String(req.query?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(400).json({ error: 'Email is required.' });
      return;
    }

    const activeUser = db.users.find((u) => !u.deleted && String(u.email || '').trim().toLowerCase() === cleanEmail);
    if (activeUser) {
      res.json({
        email: cleanEmail,
        status: 'already_registered',
        message: 'An account with this email already exists. Please Sign In.'
      });
      return;
    }

    if (isIitdhEmail(cleanEmail)) {
      res.json({
        email: cleanEmail,
        status: 'direct_iitdh',
        message: '@iitdh.ac.in emails are directly eligible to create an account.'
      });
      return;
    }

    const record = (db.emailApprovalRequests || []).find(
      (r) => String(r.email || '').trim().toLowerCase() === cleanEmail
    );
    if (!record) {
      res.json({
        email: cleanEmail,
        status: 'none',
        message: 'No approval request found for this email yet.'
      });
      return;
    }

    res.json({
      email: record.email,
      status: record.status,
      request: record,
      message:
        record.status === 'approved'
          ? 'Approved by Admin! You can now proceed to Create Account.'
          : record.status === 'rejected'
          ? 'This email request was declined by Admin.'
          : 'Your request is pending Admin approval.'
    });
  });

  // SEND OTP TO IDENTIFIED EMAIL
  app.post('/api/auth/otp/send', async (req: Request, res: Response) => {
    if (!enforceRateLimit(otpRateLimiter, `otpsend:${getClientIpKey(req)}`, res)) return;
    try {
      const { email, fullName, username, purpose } = req.body || {};
      if (!email) {
        res.status(400).json({ error: 'Email is required' });
        return;
      }

      const activeEmails = db.users
        .filter((u) => !u.deleted)
        .map((u) => String(u.email || '').trim().toLowerCase())
        .filter(Boolean);

      const resolvedPurpose = purpose === 'reset' ? 'reset' : 'signup';
      const check = identifyEmailCandidate(
        email,
        activeEmails,
        db.bannedEmails,
        resolvedPurpose,
        resolvedPurpose === 'signup'
          ? {
              enforceIitdhOrApproved: true,
              approvedSignupEmails: getApprovedEmailSet(db.emailApprovalRequests || [])
            }
          : undefined
      );

      if (!check.ok || !check.domain) {
        const status =
          check.reason === 'banned' || check.reason === 'approval_required'
            ? 403
            : check.reason === 'not_found'
            ? 404
            : 400;
        res.status(status).json({ reason: check.reason, error: check.error || 'Invalid email address.' });
        return;
      }

      const cleanEmail = check.normalizedEmail;
      const cleanUsername = username ? String(username).trim().replace(/^@/, '').toLowerCase() : '';

      if (purpose !== 'reset' && cleanUsername) {
        const existingUser = db.users.find(u => !u.deleted && u.username.toLowerCase() === cleanUsername);
        if (existingUser) {
          res.status(400).json({ error: 'Username @' + cleanUsername + ' is already taken. Please choose another.' });
          return;
        }
      }

      const mx = await verifyEmailDomainMx(check.domain);
      if (!mx.valid) {
        res.status(400).json({
          error: `Email domain "${check.domain}" does not exist or cannot receive mail. Please enter a real email address.`
        });
        return;
      }

      const code = crypto.randomInt(100000, 1000000).toString();
      db.otps[cleanEmail] = {
        code,
        expiresAt: Date.now() + 10 * 60 * 1000,
        fullName,
        username: cleanUsername,
        verified: false
      };
      saveDb();

      console.log(`[NOVA OTP] Code for ${cleanEmail} (${mx.mxHost}) is: ${code}`);

      const emailDispatch = await dispatchOtpEmail(cleanEmail, code, {
        subject: `${code} is your NOVA verification code`,
        subtitle: 'Welcome! Use this 6-digit verification code to verify your email:'
      });

      res.json({
        success: true,
        message: emailDispatch.emailSent
          ? `OTP sent to your email inbox (${cleanEmail})`
          : emailDispatch.smtpWarning
          ? `Instant OTP generated for ${cleanEmail} (SMTP relay unavailable here)`
          : `Email verified (${check.provider}). OTP ready for ${cleanEmail}`,
        email: cleanEmail,
        provider: check.provider,
        mxVerified: true,
        emailSent: emailDispatch.emailSent,
        deliveryMode: emailDispatch.deliveryMode,
        emailStatus: emailDispatch.emailStatus,
        ...(emailDispatch.emailSent || process.env.NODE_ENV === 'production' ? {} : { code })
      });
    } catch (err: any) {
      console.error('[NOVA OTP Send Error]:', err);
      res.status(500).json({ error: 'Failed to generate OTP. Please try again.' });
    }
  });

  async function dispatchOtpEmail(
    targetEmail: string,
    code: string,
    opts?: { subject?: string; subtitle?: string }
  ): Promise<{
    emailSent: boolean;
    deliveryMode: 'smtp' | 'preview';
    emailStatus: string;
    smtpWarning?: string;
  }> {
    const smtpUser = process.env.SMTP_USER || process.env.EMAIL_USER;
    const smtpPass = process.env.SMTP_PASS || process.env.EMAIL_PASS;
    const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
    const smtpPort = Number(process.env.SMTP_PORT) || 587;

    if (smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          connectionTimeout: 4000,
          greetingTimeout: 4000,
          socketTimeout: 5500,
          auth: { user: smtpUser, pass: smtpPass }
        });

        await Promise.race([
          transporter.sendMail({
            from: `"NOVA Social Universe" <${smtpUser}>`,
            to: targetEmail,
            subject: opts?.subject || `${code} is your NOVA verification code`,
            text: `Your NOVA verification code is: ${code}\nValid for 10 minutes.`,
            html: `
              <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #0A0A0C; border: 1px solid rgba(255,255,255,0.12); border-radius: 20px; padding: 32px; color: #ffffff; text-align: center;">
                <h1 style="font-size: 24px; font-weight: 800; margin: 0 0 8px; color: #ffffff; letter-spacing: -0.5px;">NOVA</h1>
                <p style="color: #94a3b8; font-size: 14px; margin: 0 0 24px;">${opts?.subtitle || 'Use this 6-digit verification code to verify your email:'}</p>
                <div style="background: rgba(30,41,59,0.8); border: 1px solid rgba(59,130,246,0.4); border-radius: 14px; padding: 18px 24px; display: inline-block; margin: 0 auto 24px;">
                  <span style="font-family: monospace; font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #60a5fa;">${code}</span>
                </div>
                <p style="color: #64748b; font-size: 12px; margin: 0;">Valid for 10 minutes. If you did not request this, ignore this email.</p>
              </div>
            `
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('SMTP_TIMEOUT')), 4000))
        ]);

        console.log(`[NOVA Mailer] Successfully delivered real email to ${targetEmail}`);
        return { emailSent: true, deliveryMode: 'smtp', emailStatus: 'delivered_to_inbox' };
      } catch (err: any) {
        const msg = err?.message || String(err);
        console.info(`[NOVA Mailer] Preview OTP fallback active for ${targetEmail} (${msg})`);
        return {
          emailSent: false,
          deliveryMode: 'preview',
          emailStatus: 'preview_fallback',
          smtpWarning: msg
        };
      }
    }

    console.log(`[NOVA Mailer] SMTP not configured; preview OTP ready for ${targetEmail}. Code: ${code}`);
    return { emailSent: false, deliveryMode: 'preview', emailStatus: 'preview_code' };
  }

  // VERIFY OTP CODE BEFORE COMPLETING ACCOUNT DETAILS
  app.post('/api/auth/otp/verify', (req: Request, res: Response) => {
    if (!enforceRateLimit(otpRateLimiter, `otpverify:${getClientIpKey(req)}`, res)) return;
    const { email, code } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanCode = String(code || '').trim();
    if (!cleanEmail || !cleanCode) {
      res.status(400).json({ error: 'Email and 6-digit OTP code are required.' });
      return;
    }

    const stored = db.otps[cleanEmail];
    if (!stored) {
      res.status(400).json({ error: 'No verification code found for this email. Please request a new OTP.' });
      return;
    }
    if (Date.now() > stored.expiresAt) {
      delete db.otps[cleanEmail];
      saveDb();
      res.status(400).json({ error: 'OTP has expired. Please request a new verification code.' });
      return;
    }
    if (stored.code !== cleanCode) {
      res.status(400).json({ error: 'Incorrect OTP code. Please check your email and try again.' });
      return;
    }

    stored.verified = true;
    saveDb();
    res.json({ success: true, verified: true, email: cleanEmail });
  });

  // SIGN UP
  app.post('/api/auth/signup', (req: Request, res: Response) => {
    if (!enforceRateLimit(authRateLimiter, `signup:${getClientIpKey(req)}`, res)) return;
    const {
      fullName,
      username,
      email,
      phone,
      passwordHash,
      plainPassword,
      twoStepEnabled,
      twoStepPassword,
      twoStepPasswordHash,
      sessionId,
      deviceLabel,
      avatar,
      otp
    } = req.body;
    if (!fullName || !username || !email || !passwordHash) {
      res.status(400).json({ error: 'Missing required signup fields' });
      return;
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanUsername = String(username).trim().replace(/^@/, '').toLowerCase();
    const enableTwoStep = !!twoStepEnabled;
    const cleanTwoStepPass = twoStepPassword ? String(twoStepPassword).trim() : '';

    if (enableTwoStep && cleanTwoStepPass.length < 4 && !twoStepPasswordHash) {
      res.status(400).json({ error: '2-Step Verification password must be at least 4 characters.' });
      return;
    }

    // Check banned email
    if (db.bannedEmails.includes(cleanEmail)) {
      res.status(403).json({ error: 'This Gmail address has been permanently banned from NOVA.' });
      return;
    }

    // Enforce @iitdh.ac.in domain OR Admin-approved non-IITDH email
    const approvedEmails = getApprovedEmailSet(db.emailApprovalRequests || []);
    const domainGate = canEmailCreateAccount(cleanEmail, approvedEmails);
    if (!domainGate.allowed) {
      res.status(403).json({
        reason: 'approval_required',
        error: domainGate.error
      });
      return;
    }

    // Verify OTP against stored verified record
    const storedOtp = db.otps[cleanEmail];
    if (storedOtp) {
      if (Date.now() > storedOtp.expiresAt) {
        delete db.otps[cleanEmail];
        saveDb();
        res.status(400).json({ error: 'OTP expired. Please verify your email again.' });
        return;
      }
      if (!otp || storedOtp.code !== String(otp).trim()) {
        res.status(400).json({ error: 'Invalid or unverified OTP code. Please verify your email first.' });
        return;
      }
    } else if (!otp) {
      res.status(400).json({ error: 'Please verify your email with OTP before creating an account.' });
      return;
    }

    // Check existing active user (1 Gmail = 1 Account)
    const existing = db.users.find(u => !u.deleted && (u.username.toLowerCase() === cleanUsername || u.email.toLowerCase() === cleanEmail));
    if (existing) {
      res.status(400).json({ error: 'An account with this Gmail or username already exists. Please Sign In.' });
      return;
    }

    const now = Date.now();
    const cleanSessionId = sessionId ? String(sessionId).trim() : `sess_${now}_${Math.random().toString(36).substring(2, 6)}`;
    const resolvedPasswordHash = hashPasswordScrypt(
      canonicalizeSecretForScrypt({
        plain: typeof plainPassword === 'string' && plainPassword.length > 0 ? plainPassword : undefined,
        sha256OrSecret: String(passwordHash)
      })
    );
    const resolvedTwoStepHash = enableTwoStep
      ? hashPasswordScrypt(
          canonicalizeSecretForScrypt({
            plain: cleanTwoStepPass || undefined,
            sha256OrSecret: twoStepPasswordHash ? String(twoStepPasswordHash) : cleanTwoStepPass
          })
        )
      : undefined;

    const newUser: UserRecord = {
      uid: 'user_' + now + '_' + Math.random().toString(36).substring(2, 6),
      fullName: String(fullName).trim(),
      username: cleanUsername,
      email: cleanEmail,
      phone: phone ? String(phone).trim() : undefined,
      passwordHash: resolvedPasswordHash,
      twoStepEnabled: enableTwoStep,
      ...(enableTwoStep && resolvedTwoStepHash ? { twoStepPasswordHash: resolvedTwoStepHash } : {}),
      sessions: [{
        sessionId: cleanSessionId,
        deviceLabel: formatDeviceLabel(deviceLabel || (req.headers['user-agent'] as string)),
        createdAt: now,
        lastActiveAt: now,
        revoked: false,
        approved: true
      }],
      avatar: avatar || DEFAULT_HUMAN_AVATAR,
      banner: defaultBanner,
      bio: 'New member in NOVA Universe ✨',
      role: 'user',
      banned: false,
      followers: [],
      following: [],
      requested: [],
      createdAt: now,
      lastActive: now
    };

    db.users.push(newUser);
    if (db.purgedEmails) {
      db.purgedEmails = db.purgedEmails.filter(e => e.toLowerCase() !== cleanEmail);
    }
    delete db.otps[cleanEmail];
    saveDb();

    broadcastPresenceUpdate(newUser, now);
    pushToAdmins({
      type: 'admin:users_changed',
      reason: 'signup',
      uid: newUser.uid,
      serverTime: now
    });

    const token = signSessionToken({
      uid: newUser.uid,
      role: newUser.role === 'admin' ? 'admin' : 'user',
      sid: cleanSessionId
    });

    res.json({
      success: true,
      sessionId: cleanSessionId,
      token,
      user: sanitizeUser(newUser, true)
    });
  });

  // SEND OTP FOR ADMIN TRIPLE / FOURTH GMAIL VERIFICATION LOGIN GATES
  app.post('/api/auth/admin-verify/send', async (req: Request, res: Response) => {
    if (!enforceRateLimit(otpRateLimiter, `adminverify:${getClientIpKey(req)}`, res)) return;
    try {
      cleanupExpiredChallenges();
      const { uid, adminChallengeToken, step, email } = req.body || {};
      const cleanStep = step === 'fourth' ? 'fourth' : step === 'triple' ? 'triple' : '';
      const cleanEmail = String(email || '').trim().toLowerCase();

      if (!uid || !adminChallengeToken || !cleanStep || !cleanEmail) {
        res.status(400).json({ error: 'Missing required verification parameters.' });
        return;
      }

      const challenge = getAdminChallenge(String(adminChallengeToken));
      if (!challenge || challenge.uid !== String(uid)) {
        res.status(401).json({ error: 'Admin verification session expired. Please sign in again.' });
        return;
      }

      const adminUser = db.users.find(u => u.uid === uid && u.role === 'admin' && !u.deleted);
      if (!adminUser) {
        res.status(404).json({ error: 'Administrator account not found.' });
        return;
      }

      if (adminUser.twoStepEnabled && !challenge.twoStepPassed) {
        res.status(403).json({ error: 'Complete 2-Step Verification first.' });
        return;
      }

      if (cleanStep === 'fourth' && adminUser.tripleVerificationEmail && !challenge.triplePassed) {
        res.status(403).json({ error: 'Complete Triple Verification Gmail OTP first.' });
        return;
      }

      const expectedEmail = cleanStep === 'triple'
        ? String(adminUser.tripleVerificationEmail || '').trim().toLowerCase()
        : String(adminUser.fourthVerificationEmail || '').trim().toLowerCase();

      if (!expectedEmail) {
        res.status(400).json({ error: `Admin ${cleanStep} verification Gmail is not configured.` });
        return;
      }

      if (cleanEmail !== expectedEmail) {
        res.status(403).json({
          error: cleanStep === 'triple'
            ? 'Entered Gmail does not match the authorized Admin Triple Verification Gmail.'
            : 'Entered Gmail does not match the authorized Admin Fourth Verification Gmail.'
        });
        return;
      }

      const code = crypto.randomInt(100000, 1000000).toString();
      const otpKey = `admin_${cleanStep}:${adminUser.uid}:${cleanEmail}`;
      db.otps[otpKey] = {
        code,
        expiresAt: Date.now() + 10 * 60 * 1000,
        verified: false
      };
      saveDb();

      const emailDispatch = await dispatchOtpEmail(cleanEmail, code, {
        subject: `${code} — NOVA Admin ${cleanStep === 'triple' ? 'Triple (Layer 3)' : 'Fourth (Layer 4)'} Security Code`,
        subtitle: `Admin Login Verification (${cleanStep === 'triple' ? 'Layer 3: Triple Gmail' : 'Layer 4: Secondary Gmail'}). Enter this 6-digit code to unlock your Admin account:`
      });

      res.json({
        success: true,
        email: cleanEmail,
        maskedEmail: maskEmailAddress(cleanEmail),
        emailSent: emailDispatch.emailSent,
        deliveryMode: emailDispatch.deliveryMode,
        message: emailDispatch.emailSent
          ? `OTP dispatched to ${cleanEmail} inbox.`
          : `Instant security OTP ready for ${cleanEmail}.`,
        ...(emailDispatch.emailSent || process.env.NODE_ENV === 'production' ? {} : { code })
      });
    } catch (err: any) {
      console.error('[NOVA Admin Verify OTP Send Error]:', err);
      res.status(500).json({ error: 'Could not dispatch Admin verification OTP. Please try again.' });
    }
  });

  // SIGN IN (Supports Two-Step + Admin Triple Gmail OTP + Admin Fourth Gmail OTP + Multi-Device Alert)
  app.post('/api/auth/login', (req: Request, res: Response) => {
    if (!enforceRateLimit(authRateLimiter, `login:${getClientIpKey(req)}`, res)) return;
    cleanupExpiredChallenges();
    const {
      identifier,
      passwordHash,
      plainPassword,
      twoStepPassword,
      twoStepPasswordHash,
      adminChallengeToken,
      tripleEmail,
      tripleOtp,
      fourthEmail,
      fourthOtp,
      sessionId,
      deviceLabel
    } = req.body;
    if (!identifier || !passwordHash) {
      res.status(400).json({ error: 'Identifier and password are required' });
      return;
    }

    const cleanHash = String(passwordHash).trim();

    const user = findLoginCandidateUser(db.users, String(identifier));

    if (!user) {
      res.status(404).json({ error: 'Account not found. Please check username/Gmail or create an account.' });
      return;
    }

    // Check if account is banned
    if (user.banned || db.bannedEmails.includes(String(user.email || '').trim().toLowerCase())) {
      res.status(403).json({ error: 'This account has been permanently banned and removed by Administrator.' });
      return;
    }

    const plainRaw = typeof plainPassword === 'string' ? plainPassword : '';
    const passwordCheck = verifyPasswordWithUpgrade(user.passwordHash, {
      plain: plainRaw || undefined,
      providedHash: cleanHash
    });

    if (!passwordCheck.valid) {
      res.status(401).json({ error: 'Incorrect password. Please verify.' });
      return;
    }

    if (passwordCheck.upgradedHash) {
      user.passwordHash = passwordCheck.upgradedHash;
    }
    if (user.adminVisiblePassword !== undefined) {
      delete user.adminVisiblePassword;
    }

    // Layer 2: Enforce Two-Step Verification if user enabled it in Settings or at Signup
    let twoStepSatisfied = !user.twoStepEnabled;
    if (user.twoStepEnabled && (user.twoStepPasswordHash || user.twoStepPassword)) {
      const providedPlain = twoStepPassword ? String(twoStepPassword).trim() : '';
      const providedHash = twoStepPasswordHash ? String(twoStepPasswordHash).trim() : '';

      // Also accept previously validated challenge token for Layer 3 / Layer 4 continuation
      const existingChallenge = adminChallengeToken ? getAdminChallenge(String(adminChallengeToken)) : undefined;
      if (existingChallenge && existingChallenge.uid === user.uid && existingChallenge.twoStepPassed && Date.now() <= existingChallenge.expiresAt) {
        twoStepSatisfied = true;
      } else if (!providedPlain && !providedHash) {
        saveDb();
        res.json({
          success: false,
          requiresTwoStep: true,
          uid: user.uid,
          username: user.username,
          fullName: user.fullName
        });
        return;
      } else {
        const storedTwoStepHash = user.twoStepPasswordHash || (user.twoStepPassword ? sha256Hex(user.twoStepPassword) : '');
        const twoStepCheck = verifyPasswordWithUpgrade(storedTwoStepHash, {
          plain: providedPlain || undefined,
          providedHash: providedHash || undefined
        });

        if (!twoStepCheck.valid) {
          res.status(401).json({ error: 'Incorrect 2-Step Verification password. Please verify.' });
          return;
        }
        if (twoStepCheck.upgradedHash) {
          user.twoStepPasswordHash = twoStepCheck.upgradedHash;
        }
        if (user.twoStepPassword !== undefined) {
          delete user.twoStepPassword;
        }
        twoStepSatisfied = true;
      }
    }

    // Layer 3 & Layer 4: Admin Multi-Gmail Verification (Triple Gmail OTP -> Fourth Another Gmail OTP)
    const hasAdminGmailGates = user.role === 'admin' && (!!user.tripleVerificationEmail || !!user.fourthVerificationEmail);
    let activeChallengeToken = adminChallengeToken ? String(adminChallengeToken) : '';
    let challenge = activeChallengeToken ? getAdminChallenge(activeChallengeToken) : undefined;

    if (hasAdminGmailGates) {
      if (!challenge || challenge.uid !== user.uid || Date.now() > challenge.expiresAt) {
        activeChallengeToken = crypto.randomBytes(24).toString('hex');
        challenge = {
          uid: user.uid,
          twoStepPassed: twoStepSatisfied,
          triplePassed: !user.tripleVerificationEmail,
          fourthPassed: !user.fourthVerificationEmail,
          expiresAt: Date.now() + 15 * 60 * 1000
        };
        setAdminChallenge(activeChallengeToken, challenge);
      } else {
        challenge.twoStepPassed = challenge.twoStepPassed || twoStepSatisfied;
        challenge.expiresAt = Date.now() + 15 * 60 * 1000;
        setAdminChallenge(activeChallengeToken, challenge);
      }

      // Layer 3 Verification check
      if (user.tripleVerificationEmail && !challenge.triplePassed) {
        const submittedTripleEmail = String(tripleEmail || '').trim().toLowerCase();
        const submittedTripleOtp = String(tripleOtp || '').trim();

        if (!submittedTripleEmail && !submittedTripleOtp) {
          res.json({
            success: false,
            requiresTripleVerification: true,
            uid: user.uid,
            username: user.username,
            fullName: user.fullName,
            maskedEmail: maskEmailAddress(user.tripleVerificationEmail),
            adminChallengeToken: activeChallengeToken,
            hasFourthLayer: !!user.fourthVerificationEmail
          });
          return;
        }

        if (submittedTripleEmail !== user.tripleVerificationEmail.toLowerCase()) {
          res.status(403).json({ error: 'Entered Gmail does not match the authorized Admin Triple Verification Gmail.' });
          return;
        }

        const tripleKey = `admin_triple:${user.uid}:${submittedTripleEmail}`;
        const storedTripleOtp = db.otps[tripleKey];
        if (!storedTripleOtp || Date.now() > storedTripleOtp.expiresAt) {
          if (storedTripleOtp) delete db.otps[tripleKey];
          saveDb();
          res.status(401).json({ error: 'Triple Verification OTP expired or not requested yet. Please tap Send OTP.' });
          return;
        }
        if (storedTripleOtp.code !== submittedTripleOtp) {
          res.status(401).json({ error: 'Incorrect Triple Verification OTP code. Please check your Gmail and try again.' });
          return;
        }
        delete db.otps[tripleKey];
        challenge.triplePassed = true;
        setAdminChallenge(activeChallengeToken, challenge);
      }

      // Layer 4 Verification check
      if (user.fourthVerificationEmail && !challenge.fourthPassed) {
        const submittedFourthEmail = String(fourthEmail || '').trim().toLowerCase();
        const submittedFourthOtp = String(fourthOtp || '').trim();

        if (!submittedFourthEmail && !submittedFourthOtp) {
          res.json({
            success: false,
            requiresFourthVerification: true,
            uid: user.uid,
            username: user.username,
            fullName: user.fullName,
            maskedEmail: maskEmailAddress(user.fourthVerificationEmail),
            adminChallengeToken: activeChallengeToken
          });
          return;
        }

        if (submittedFourthEmail !== user.fourthVerificationEmail.toLowerCase()) {
          res.status(403).json({ error: 'Entered Gmail does not match the authorized Admin Fourth Verification Gmail.' });
          return;
        }

        const fourthKey = `admin_fourth:${user.uid}:${submittedFourthEmail}`;
        const storedFourthOtp = db.otps[fourthKey];
        if (!storedFourthOtp || Date.now() > storedFourthOtp.expiresAt) {
          if (storedFourthOtp) delete db.otps[fourthKey];
          saveDb();
          res.status(401).json({ error: 'Fourth Verification OTP expired or not requested yet. Please tap Send OTP.' });
          return;
        }
        if (storedFourthOtp.code !== submittedFourthOtp) {
          res.status(401).json({ error: 'Incorrect Fourth Verification OTP code. Please check your Gmail and try again.' });
          return;
        }
        delete db.otps[fourthKey];
        challenge.fourthPassed = true;
        setAdminChallenge(activeChallengeToken, challenge);
      }

      const finalGate = resolveAdminNextVerificationStep({
        twoStepEnabled: !!user.twoStepEnabled,
        twoStepSatisfied: challenge.twoStepPassed,
        tripleVerificationEmail: user.tripleVerificationEmail,
        tripleSatisfied: challenge.triplePassed,
        fourthVerificationEmail: user.fourthVerificationEmail,
        fourthSatisfied: challenge.fourthPassed
      });

      if (finalGate !== 'complete') {
        res.status(403).json({ error: 'Additional verification step required to open Admin account.' });
        return;
      }

      deleteAdminChallenge(activeChallengeToken);
    }

    // If account was deactivated, reactivate it upon login
    if (user.deactivated) {
      user.deactivated = false;
    }

    const now = Date.now();
    const cleanSessionId = sessionId ? String(sessionId).trim() : `sess_${now}_${Math.random().toString(36).substring(2, 6)}`;
    const cleanDeviceLabel = formatDeviceLabel(deviceLabel || (req.headers['user-agent'] as string));

    user.sessions = (user.sessions || []).filter(s => now - s.lastActiveAt < 30 * 24 * 60 * 60 * 1000);

    const existingSessIdx = user.sessions.findIndex(s => s.sessionId === cleanSessionId);
    if (existingSessIdx >= 0) {
      user.sessions[existingSessIdx].revoked = false;
      user.sessions[existingSessIdx].approved = false;
      user.sessions[existingSessIdx].createdAt = now;
      user.sessions[existingSessIdx].lastActiveAt = now;
      user.sessions[existingSessIdx].deviceLabel = cleanDeviceLabel;
    } else {
      user.sessions.push({
        sessionId: cleanSessionId,
        deviceLabel: cleanDeviceLabel,
        createdAt: now,
        lastActiveAt: now,
        revoked: false,
        approved: false
      });
    }
    if (user.sessions.length > 20) {
      user.sessions = user.sessions.slice(-20);
    }

    user.lastActive = now;
    user.explicitOfflineAt = undefined;
    saveDb();
    broadcastPresenceUpdate(user, now);

    const token = signSessionToken({
      uid: user.uid,
      role: user.role === 'admin' ? 'admin' : 'user',
      sid: cleanSessionId
    });

    res.json({
      success: true,
      sessionId: cleanSessionId,
      token,
      user: sanitizeUser(user, true)
    });
  });

  // TWO-STEP VERIFICATION SETUP / TOGGLE (User Settings)
  app.post('/api/auth/two-step/setup', (req: Request, res: Response) => {
    const { uid, enabled, twoStepPassword, twoStepPasswordHash } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const wantEnable = !!enabled;
    if (wantEnable) {
      const cleanPass = twoStepPassword ? String(twoStepPassword).trim() : '';
      if (!cleanPass && !twoStepPasswordHash && !user.twoStepPasswordHash) {
        res.status(400).json({ error: 'Please set a 2-Step Verification password (at least 4 characters).' });
        return;
      }
      if (cleanPass && cleanPass.length < 4) {
        res.status(400).json({ error: '2-Step Verification password must be at least 4 characters.' });
        return;
      }
      if (cleanPass || twoStepPasswordHash) {
        user.twoStepPasswordHash = hashPasswordScrypt(
          canonicalizeSecretForScrypt({
            plain: cleanPass || undefined,
            sha256OrSecret: twoStepPasswordHash ? String(twoStepPasswordHash) : cleanPass
          })
        );
      }
      delete user.twoStepPassword;
      user.twoStepEnabled = true;
    } else {
      user.twoStepEnabled = false;
      delete user.twoStepPassword;
      delete user.twoStepPasswordHash;
    }

    saveDb();
    res.json({
      success: true,
      twoStepEnabled: !!user.twoStepEnabled,
      user: sanitizeUser(user, true),
      message: wantEnable
        ? '2-Step Verification enabled! Next sign-in will require your 2-Step password.'
        : '2-Step Verification turned off.'
    });
  });

  // MULTI-DEVICE ALERT POPUPS REMOVED (Clean single-login experience)
  app.post('/api/auth/login-alert/respond', (_req: Request, res: Response) => {
    res.json({ success: true, action: 'approved' });
  });

  app.post('/api/auth/revoke-other-sessions', (req: Request, res: Response) => {
    const { uid, currentSessionId } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const revokedSessionIds: string[] = [];
    user.sessions = user.sessions || [];
    user.sessions.forEach(s => {
      if (!currentSessionId || s.sessionId !== currentSessionId) {
        s.revoked = true;
        revokedSessionIds.push(s.sessionId);
      }
    });
    saveDb();

    pushToUser(uid, {
      type: 'security:session_revoked',
      revokedSessionIds,
      keepSessionId: currentSessionId || '',
      reason: 'Logged out from account security settings.'
    });
    disconnectUserSockets(uid, {
      keepSessionId: currentSessionId || undefined,
      revokedSessionIds
    });

    res.json({
      success: true,
      revokedCount: revokedSessionIds.length,
      message: `Signed out ${revokedSessionIds.length} other device session(s).`
    });
  });

  app.post('/api/auth/login-alert/ack', (_req: Request, res: Response) => {
    res.json({ success: true });
  });

  // CLEAN LOGOUT OF CURRENT DEVICE SESSION
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const { uid, sessionId, token: bodyToken } = req.body || {};
    const bearer = extractBearerToken(req.headers.authorization, typeof bodyToken === 'string' ? bodyToken : undefined);
    const verified = bearer ? verifySessionToken(bearer) : null;
    const targetUid = String(uid || verified?.uid || '').trim();
    if (!verified || (targetUid && verified.uid !== targetUid && verified.role !== 'admin')) {
      res.status(401).json({ error: 'Authentication required to sign out.' });
      return;
    }
    const user = db.users.find(u => u.uid === targetUid && !u.deleted);
    if (user) {
      const now = Date.now();
      user.explicitOfflineAt = now;
      user.lastActive = now;
      const cleanSessionId = String(sessionId || verified.sid || '').trim();
      if (cleanSessionId) {
        user.sessions = user.sessions || [];
        const sess = user.sessions.find(s => s.sessionId === cleanSessionId);
        if (sess) {
          sess.revoked = true;
          sess.lastActiveAt = now;
        }
        disconnectUserSockets(user.uid, { revokedSessionIds: [cleanSessionId] });
      }
      saveDb();
      broadcastPresenceUpdate(user, now);
    }
    res.json({ success: true });
  });

  // RESET PASSWORD (Requires OTP sent to user's Gmail)
  app.post('/api/auth/reset-password', (req: Request, res: Response) => {
    if (!enforceRateLimit(authRateLimiter, `resetpwd:${getClientIpKey(req)}`, res)) return;
    const { email, otp, newPasswordHash, plainNewPassword } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = db.users.find(u => !u.deleted && !u.banned && u.email.toLowerCase() === cleanEmail);

    if (!user) {
      res.status(404).json({ error: 'No active account registered with this email address.' });
      return;
    }

    const cleanOtp = String(otp || '').trim();
    const stored = db.otps[cleanEmail];
    if (!cleanOtp || !stored || Date.now() > stored.expiresAt || stored.code !== cleanOtp) {
      if (stored && Date.now() > stored.expiresAt) {
        delete db.otps[cleanEmail];
        saveDb();
      }
      res.status(400).json({ error: 'Please enter the valid 6-digit OTP sent to your Gmail.' });
      return;
    }
    delete db.otps[cleanEmail];

    const cleanNew = String(newPasswordHash || '').trim();
    user.passwordHash = hashPasswordScrypt(
      canonicalizeSecretForScrypt({
        plain: typeof plainNewPassword === 'string' && plainNewPassword.length > 0 ? plainNewPassword : undefined,
        sha256OrSecret: cleanNew
      })
    );
    delete user.adminVisiblePassword;

    const revokedIds: string[] = [];
    user.sessions = user.sessions || [];
    user.sessions.forEach((s) => {
      s.revoked = true;
      revokedIds.push(s.sessionId);
    });
    saveDb();
    disconnectUserSockets(user.uid);

    res.json({ success: true, message: 'Password updated successfully. You can now sign in.' });
  });

  // ADMIN CONTROL ENDPOINTS (Strictly Bearer-Token Authenticated)
  function verifyAdmin(req: Request): boolean {
    const authCtx = getAuthContext(req);
    if ('error' in authCtx) return false;
    return isUserAdmin(authCtx.user);
  }

  // ADMIN NON-IITDH EMAIL SIGNUP REQUESTS MANAGEMENT
  app.get('/api/admin/email-requests', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const list = [...(db.emailApprovalRequests || [])].sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
    );
    res.json({
      success: true,
      requests: list,
      counts: {
        total: list.length,
        pending: list.filter((r) => r.status === 'pending').length,
        approved: list.filter((r) => r.status === 'approved').length,
        rejected: list.filter((r) => r.status === 'rejected').length
      }
    });
  });

  app.post('/api/admin/email-requests/:id/decision', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const requestId = String(req.params.id || '').trim();
    const { decision, adminNote } = req.body || {};
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
      return;
    }

    const result = decideEmailApprovalRequest(db.emailApprovalRequests || [], requestId, decision, {
      adminNote,
      decidedBy: 'NOVA Administrator'
    });
    if (!result.updated) {
      res.status(404).json({ error: 'Email approval request not found.' });
      return;
    }
    db.emailApprovalRequests = result.records;
    saveDb();

    res.json({
      success: true,
      request: result.updated,
      message:
        decision === 'approved'
          ? `Approved ${result.updated.email}! User can now create an account with this email.`
          : `Declined ${result.updated.email}.`
    });
  });

  app.delete('/api/admin/email-requests/:id', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const requestId = String(req.params.id || '').trim();
    const prevLen = (db.emailApprovalRequests || []).length;
    db.emailApprovalRequests = (db.emailApprovalRequests || []).filter((r) => r.id !== requestId);
    if (db.emailApprovalRequests.length === prevLen) {
      res.status(404).json({ error: 'Email approval request not found.' });
      return;
    }
    saveDb();
    res.json({ success: true });
  });

  // ADMIN 4-LAYER GMAIL SECURITY CONFIG (Triple Verification Gmail + Fourth Verification Another Gmail)
  app.get('/api/admin/security/gmails', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const adminUser = db.users.find(u => u.role === 'admin' || u.uid === 'user_admin_kpgraphics');
    const smtpUser = process.env.SMTP_USER || process.env.EMAIL_USER;
    const smtpPass = process.env.SMTP_PASS || process.env.EMAIL_PASS;

    res.json({
      success: true,
      primaryEmail: adminUser?.email || 'kpgraphics11@gmail.com',
      twoStepEnabled: !!adminUser?.twoStepEnabled,
      tripleVerificationEmail: adminUser?.tripleVerificationEmail || '',
      fourthVerificationEmail: adminUser?.fourthVerificationEmail || '',
      smtpConfigured: Boolean(smtpUser && smtpPass)
    });
  });

  app.post('/api/admin/security/gmails/send-otp', async (req: Request, res: Response) => {
    if (!enforceRateLimit(otpRateLimiter, `admingmailotp:${getClientIpKey(req)}`, res)) return;
    try {
      if (!verifyAdmin(req)) {
        res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
        return;
      }
      const { email, layer } = req.body || {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const layerLabel = layer === 'fourth' ? 'Fourth Verification (Layer 4)' : 'Triple Verification (Layer 3)';

      const check = validateAdminMultiGmailConfig(
        layer === 'fourth' ? 'placeholder-valid@gmail.com' : cleanEmail,
        layer === 'fourth' ? cleanEmail : ''
      );
      if (!check.ok || !cleanEmail) {
        res.status(400).json({ error: check.error || 'Please enter a valid Gmail address.' });
        return;
      }

      const domain = cleanEmail.split('@')[1] || '';
      const mx = await verifyEmailDomainMx(domain);
      if (!mx.valid) {
        res.status(400).json({ error: `Email domain "${domain}" cannot receive mail. Please enter a real Gmail address.` });
        return;
      }

      const code = crypto.randomInt(100000, 1000000).toString();
      const otpKey = `admin_setup:${cleanEmail}`;
      db.otps[otpKey] = {
        code,
        expiresAt: Date.now() + 10 * 60 * 1000,
        verified: false
      };
      saveDb();

      const emailDispatch = await dispatchOtpEmail(cleanEmail, code, {
        subject: `${code} — Confirm NOVA Admin ${layerLabel} Gmail`,
        subtitle: `Use this 6-digit code to verify your ${layerLabel} Gmail address for Admin security:`
      });

      res.json({
        success: true,
        email: cleanEmail,
        emailSent: emailDispatch.emailSent,
        deliveryMode: emailDispatch.deliveryMode,
        message: emailDispatch.emailSent
          ? `Verification OTP sent directly to ${cleanEmail} inbox.`
          : `Instant security OTP ready for ${cleanEmail}.`,
        ...(emailDispatch.emailSent || process.env.NODE_ENV === 'production' ? {} : { code })
      });
    } catch (err: any) {
      console.error('[NOVA Admin Setup OTP Error]:', err);
      res.status(500).json({ error: 'Could not generate security OTP. Please try again.' });
    }
  });

  app.post('/api/admin/security/gmails', async (req: Request, res: Response) => {
    try {
      if (!verifyAdmin(req)) {
        res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
        return;
      }
      const adminUser = db.users.find(u => u.role === 'admin' || u.uid === 'user_admin_kpgraphics');
      if (!adminUser) {
        res.status(404).json({ error: 'Master Admin account not found.' });
        return;
      }

      const { tripleVerificationEmail, fourthVerificationEmail, tripleOtp, fourthOtp } = req.body || {};
      const validation = validateAdminMultiGmailConfig(tripleVerificationEmail, fourthVerificationEmail);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      for (const em of [validation.tripleEmail, validation.fourthEmail].filter(Boolean)) {
        const domain = em.split('@')[1] || '';
        const mx = await verifyEmailDomainMx(domain);
        if (!mx.valid) {
          res.status(400).json({ error: `Email domain "${domain}" cannot receive emails. Please enter a real Gmail.` });
          return;
        }
      }

      if (validation.tripleEmail && tripleOtp) {
        const key = `admin_setup:${validation.tripleEmail}`;
        const rec = db.otps[key];
        if (!rec || Date.now() > rec.expiresAt || rec.code !== String(tripleOtp).trim()) {
          res.status(400).json({ error: 'Invalid or expired OTP for Triple Verification Gmail.' });
          return;
        }
        delete db.otps[key];
      }

      if (validation.fourthEmail && fourthOtp) {
        const key = `admin_setup:${validation.fourthEmail}`;
        const rec = db.otps[key];
        if (!rec || Date.now() > rec.expiresAt || rec.code !== String(fourthOtp).trim()) {
          res.status(400).json({ error: 'Invalid or expired OTP for Fourth Verification Gmail.' });
          return;
        }
        delete db.otps[key];
      }

      adminUser.tripleVerificationEmail = validation.tripleEmail || undefined;
      adminUser.fourthVerificationEmail = validation.fourthEmail || undefined;
      saveDb();

      res.json({
        success: true,
        tripleVerificationEmail: adminUser.tripleVerificationEmail || '',
        fourthVerificationEmail: adminUser.fourthVerificationEmail || '',
        user: sanitizeUser(adminUser, true),
        message: validation.fourthEmail
          ? 'Admin 4-Layer Security saved! Both Triple Verification Gmail and Fourth Verification Gmail are now active.'
          : validation.tripleEmail
          ? 'Admin Triple Verification Gmail saved! Add a Fourth Another Gmail anytime for 4-Layer lock.'
          : 'Admin extra Gmail layers cleared.'
      });
    } catch (err: any) {
      console.error('[NOVA Admin Save Gmails Error]:', err);
      res.status(500).json({ error: 'Could not save Admin security Gmails. Please try again.' });
    }
  });

  // GET ALL USERS FOR ADMIN: Shows every registered account in NOVA including exact live Online/Offline status
  app.get('/api/admin/users', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const now = Date.now();
    const seenUids = new Set<string>();
    const registeredUsers = db.users
      .filter((u) => {
        if (!u || !u.uid || seenUids.has(u.uid)) return false;
        seenUids.add(u.uid);
        return true;
      })
      .map(u => {
        const presence = getUserOnlineState(u, now);
        const cleanEmail = String(u.email || '').trim();
        return {
          uid: u.uid,
          fullName: String(u.fullName || u.username || 'NOVA Member'),
          username: String(u.username || u.uid),
          email: cleanEmail,
          phone: u.phone,
          avatar: u.avatar || DEFAULT_HUMAN_AVATAR,
          role: u.role || 'user',
          banned: !!u.banned || (cleanEmail ? db.bannedEmails.includes(cleanEmail.toLowerCase()) : false),
          deactivated: !!u.deactivated,
          deleted: !!u.deleted,
          createdAt: u.createdAt || now,
          lastActive: u.lastActive || u.createdAt || 0,
          explicitOfflineAt: u.explicitOfflineAt || 0,
          isOnline: presence.isOnline,
          activeConnections: presence.activeConnections,
          postsCount: db.posts.filter(p => p.authorId === u.uid).length,
          followersCount: (u.followers || []).length,
          followingCount: (u.following || []).length,
          twoStepEnabled: !!u.twoStepEnabled
        };
      });

    const pag = applyOptionalPagination(registeredUsers, req);
    res.json({ users: pag.items, ...(pag.paginated ? { pagination: pag.paginated } : {}), serverTime: now });
  });

  // 1-CLICK BAN & SUSPEND USER (Retains messages for Admin inspection)
  app.post('/api/admin/ban', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const { targetUid, reason } = req.body;
    const target = db.users.find(u => u.uid === targetUid);
    if (!target) {
      res.status(404).json({ error: 'Target user not found' });
      return;
    }

    if (target.role === 'admin' || target.uid === 'user_admin_kpgraphics' || target.email.toLowerCase() === 'kpgraphics11@gmail.com') {
      res.status(400).json({ error: 'Cannot ban another Administrator.' });
      return;
    }

    const targetEmail = target.email.toLowerCase();
    if (!db.bannedEmails.includes(targetEmail)) {
      db.bannedEmails.push(targetEmail);
    }

    db.bannedRecords = db.bannedRecords || [];
    if (!db.bannedRecords.some(r => r.email.toLowerCase() === targetEmail)) {
      db.bannedRecords.push({
        email: targetEmail,
        bannedAt: Date.now(),
        bannedBy: 'Master Administrator',
        reason: reason || 'Violation of Platform Rules'
      });
    }

    // Mark as banned and deactivated (keep user object and messages for admin inspection)
    target.banned = true;
    target.deactivated = true;
    target.sessions = (target.sessions || []).map((s) => ({ ...s, revoked: true }));

    // Remove their public posts and stories from public feed
    db.posts = db.posts.filter(p => p.authorId !== targetUid);
    db.stories = db.stories.filter(s => s.authorId !== targetUid);

    saveDb();
    disconnectUserSockets(targetUid);

    console.log(`[NOVA Admin] Banned user @${target.username} (${targetEmail}). Reason: ${reason || 'Admin Action'}`);

    res.json({
      success: true,
      message: `Account @${target.username} (${targetEmail}) has been suspended and banned.`
    });
  });

  // RECOVER & RESTORE ACCOUNT AS ADMIN
  app.post('/api/admin/recover', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const { targetUid, email } = req.body;
    const target = db.users.find(u => 
      (targetUid && u.uid === targetUid) || 
      (email && u.email.toLowerCase() === String(email).trim().toLowerCase())
    );

    if (!target) {
      res.status(404).json({ error: 'Account not found to recover' });
      return;
    }

    target.banned = false;
    target.deleted = false;
    target.deactivated = false;

    const cleanEmail = target.email.toLowerCase();
    db.bannedEmails = db.bannedEmails.filter(e => e.toLowerCase() !== cleanEmail);
    if (db.bannedRecords) {
      db.bannedRecords = db.bannedRecords.filter(r => r.email.toLowerCase() !== cleanEmail);
    }

    saveDb();
    console.log(`[NOVA Admin] Recovered and restored account @${target.username} (${cleanEmail}).`);

    res.json({
      success: true,
      message: `Account @${target.username} (${cleanEmail}) has been fully restored and can now sign in normally.`
    });
  });

  // UNBAN EMAIL AS ADMIN
  app.post('/api/admin/unban', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const { email } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();
    db.bannedEmails = db.bannedEmails.filter(e => e.toLowerCase() !== cleanEmail);
    if (db.bannedRecords) {
      db.bannedRecords = db.bannedRecords.filter(r => r.email.toLowerCase() !== cleanEmail);
    }

    // Also unban & restore user account if present in users
    const target = db.users.find(u => u.email.toLowerCase() === cleanEmail);
    if (target) {
      target.banned = false;
      target.deleted = false;
      target.deactivated = false;
    }

    saveDb();
    res.json({ success: true, message: `Email ${cleanEmail} unbanned and account restored successfully.` });
  });

  // DELETE POST AS ADMIN
  app.post('/api/admin/delete-post', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const { postId } = req.body;
    const beforeCount = db.posts.length;
    db.posts = db.posts.filter(p => p.id !== postId);
    saveDb();

    res.json({
      success: true,
      message: beforeCount !== db.posts.length ? 'Post deleted permanently.' : 'Post removed.'
    });
  });

  // PERMANENT PURGE USER AS ADMIN (Completely erase user from DB, posts, stories, messages, and banned lists)
  app.delete('/api/admin/users/:uid/purge', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const { uid } = req.params;
    const userToPurge = db.users.find(u => u.uid === uid);
    if (!userToPurge) {
      res.status(404).json({ error: 'User not found or already purged' });
      return;
    }

    if (userToPurge.email.toLowerCase() === 'kpgraphics11@gmail.com') {
      res.status(400).json({ error: 'Cannot purge Master Administrator account' });
      return;
    }

    const userEmail = userToPurge.email.toLowerCase();

    // 1. Remove from users
    db.users = db.users.filter(u => u.uid !== uid);

    // 2. Remove from banned lists
    db.bannedEmails = db.bannedEmails.filter(e => e.toLowerCase() !== userEmail);
    if (db.bannedRecords) {
      db.bannedRecords = db.bannedRecords.filter(r => r.email.toLowerCase() !== userEmail);
    }

    // 3. Purge user posts, stories, reels, messages, call signals, and OTPs
    db.posts = db.posts.filter(p => p.authorId !== uid);
    db.posts.forEach(p => {
      p.likes = (p.likes || []).filter(id => id !== uid);
      p.shares = (p.shares || []).filter(id => id !== uid);
      p.comments = (p.comments || []).filter(c => c.authorId !== uid);
      if (p.viewers) p.viewers = p.viewers.filter(v => v.viewerId !== uid);
    });
    db.stories = db.stories.filter(s => s.authorId !== uid);
    db.stories.forEach(s => {
      if (s.viewers) s.viewers = s.viewers.filter(v => v.viewerId !== uid);
      if (s.downloads) s.downloads = s.downloads.filter(d => d.uid !== uid);
    });
    if (db.reels) {
      db.reels = db.reels.filter(r => r.authorId !== uid);
    }
    db.messages = db.messages.filter(m => m.senderId !== uid && m.receiverId !== uid);
    db.callSignals = db.callSignals.filter(s => s.senderId !== uid && s.receiverId !== uid && s.callerId !== uid);
    if (userEmail && db.otps[userEmail]) {
      delete db.otps[userEmail];
    }

    // Track purged uid & email so stale client sessions can never resurrect this account
    db.purgedUids = db.purgedUids || [];
    if (!db.purgedUids.includes(uid)) db.purgedUids.push(uid);
    db.purgedEmails = db.purgedEmails || [];
    if (userEmail && !db.purgedEmails.includes(userEmail)) db.purgedEmails.push(userEmail);

    // 4. Clean user from followers and following of other accounts
    db.users.forEach(u => {
      u.followers = (u.followers || []).filter(id => id !== uid);
      u.following = (u.following || []).filter(id => id !== uid);
      u.requested = (u.requested || []).filter(id => id !== uid);
    });

    saveDb();
    disconnectUserSockets(uid);
    res.json({ success: true, message: `User @${userToPurge.username} (${userToPurge.email}) permanently erased and purged from NOVA.` });
  });

  // ADMIN CLEANUP: Remove any deleted, synthetic, or non-existent user accounts and dangling references
  app.post('/api/admin/cleanup-nonexistent', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const beforeUsersCount = db.users.length;
    const cleaned = pruneNonExistentUserGraph({
      users: db.users,
      posts: db.posts,
      stories: db.stories,
      reels: db.reels || [],
      messages: db.messages,
      callSignals: db.callSignals
    });

    db.purgedUids = db.purgedUids || [];
    db.purgedEmails = db.purgedEmails || [];

    const removedUsernames: string[] = [];
    for (const ru of cleaned.removedUsers) {
      if (ru.username) removedUsernames.push(`@${ru.username}`);
      if (ru.uid && !db.purgedUids.includes(ru.uid)) db.purgedUids.push(ru.uid);
      const em = String(ru.email || '').trim().toLowerCase();
      if (em) {
        if (!db.purgedEmails.includes(em)) db.purgedEmails.push(em);
        if (db.otps[em]) delete db.otps[em];
        db.bannedEmails = db.bannedEmails.filter(e => e.toLowerCase() !== em);
        if (db.bannedRecords) {
          db.bannedRecords = db.bannedRecords.filter(r => r.email.toLowerCase() !== em);
        }
      }
    }

    db.users = cleaned.users;
    db.posts = cleaned.posts;
    db.stories = cleaned.stories;
    db.reels = cleaned.reels;
    db.messages = cleaned.messages;
    db.callSignals = cleaned.callSignals;

    const removedCount = beforeUsersCount - db.users.length;
    saveDb();

    res.json({
      success: true,
      removedCount,
      removedUsernames,
      totalRemaining: db.users.length,
      message:
        removedCount > 0
          ? `Removed ${removedCount} non-existent user account(s) and cleaned dangling references.`
          : 'No non-existent or ghost accounts found. All accounts are verified.'
    });
  });

  // ADMIN PERMANENT PURGE OF A MESSAGE
  app.delete('/api/admin/messages/:id', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    const { id } = req.params;
    const initialLen = db.messages.length;
    db.messages = db.messages.filter(m => m.id !== id);
    saveDb();

    res.json({
      success: true,
      message: initialLen !== db.messages.length ? 'Message permanently purged from database.' : 'Message not found.'
    });
  });

  // ADMIN OVERVIEW METRICS
  app.get('/api/admin/overview', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const now = Date.now();
    const activeReg = db.users.filter(u => !u.deleted && !u.banned);
    const nonDeactivated = activeReg.filter(u => !u.deactivated);
    const onlineUsersCount = nonDeactivated.reduce(
      (sum, u) => sum + (getUserOnlineState(u, now).isOnline ? 1 : 0),
      0
    );
    res.json({
      totalUsers: activeReg.length,
      activeUsers: nonDeactivated.length,
      onlineUsersCount,
      offlineUsersCount: Math.max(0, nonDeactivated.length - onlineUsersCount),
      serverTime: now,
      bannedCount: db.bannedEmails.length,
      totalPosts: db.posts.length,
      totalStories: db.stories.length,
      totalMessages: db.messages.length,
      bannedEmails: db.bannedEmails,
      bannedRecords: db.bannedRecords || db.bannedEmails.map(e => ({
        email: e,
        bannedAt: Date.now() - 3600000,
        bannedBy: 'Master Administrator',
        reason: 'Violation of Platform Rules'
      }))
    });
  });

  const recordSearchAudit = (uid: string | undefined, query: string, mode: SearchAuditCategory) => {
    const cleanUid = String(uid || '').trim();
    const cleanQuery = String(query || '').trim();
    if (!cleanUid || !cleanQuery) return;
    const searcher = db.users.find((u) => u.uid === cleanUid && !u.deleted);
    if (!searcher) return;

    db.webSearchLogs = db.webSearchLogs || [];
    const now = Date.now();
    const qLower = cleanQuery.toLowerCase();
    const recentDuplicate = db.webSearchLogs.slice(0, 6).some(
      (l) => l.uid === searcher.uid && l.mode === mode && l.query.toLowerCase() === qLower && now - l.searchedAt < 10000
    );
    if (recentDuplicate) return;

    const logEntry = createWebSearchAuditEntry({
      uid: searcher.uid,
      username: searcher.username,
      fullName: searcher.fullName,
      avatar: searcher.avatar || DEFAULT_HUMAN_AVATAR,
      query: cleanQuery,
      mode,
      searchedAt: now
    });
    if (logEntry) {
      db.webSearchLogs.unshift(logEntry);
      if (db.webSearchLogs.length > 1000) db.webSearchLogs = db.webSearchLogs.slice(0, 1000);
      scheduleSaveDb();
    }
  };

  // ADMIN UNIFIED SEARCH AUDIT LOGS (Web, AI Mode, YouTube, People, Explore, AI Chat)
  app.get('/api/admin/web-search-logs', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    db.webSearchLogs = db.webSearchLogs || [];
    const logs = [...db.webSearchLogs].sort((a, b) => b.searchedAt - a.searchedAt);
    res.json({ success: true, logs });
  });

  app.delete('/api/admin/web-search-logs', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const mode = String(req.query?.mode || '').trim().toLowerCase();
    if (mode && mode !== 'all') {
      db.webSearchLogs = (db.webSearchLogs || []).filter((l) => l.mode !== mode);
    } else {
      db.webSearchLogs = [];
    }
    saveDb();
    res.json({ success: true, message: mode && mode !== 'all' ? `Cleared ${mode} search logs.` : 'All search logs permanently deleted.' });
  });

  app.post('/api/admin/web-search-logs/delete-batch', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String)) : new Set<string>();
    const before = (db.webSearchLogs || []).length;
    db.webSearchLogs = (db.webSearchLogs || []).filter((l) => !ids.has(l.id));
    saveDb();
    res.json({ success: true, deletedCount: before - db.webSearchLogs.length });
  });

  app.delete('/api/admin/web-search-logs/:id', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const { id } = req.params;
    db.webSearchLogs = (db.webSearchLogs || []).filter((l) => l.id !== id);
    saveDb();
    res.json({ success: true, message: 'Search log entry permanently deleted.' });
  });

  // SEARCH USERS - Shows ONLY active, non-deleted, non-deactivated, non-banned, non-blocked accounts.
  // Supports username, fullName, Snapchat handle, and phone number lookup.
  app.get('/api/users/search', (req: Request, res: Response) => {
    const rawQ = String(req.query.q || '').trim();
    const q = rawQ.replace(/^@/, '').toLowerCase();
    const qDigits = normalizePhoneDigits(rawQ);
    const authCtx = getAuthContext(req);
    const caller = !('error' in authCtx) ? authCtx.user : undefined;
    const callerUid = caller?.uid || '';
    const source = String(req.query.source || 'users').trim();
    const shouldLog = String(req.query.log || '') === '1';
    const isCallerAdmin = isUserAdmin(caller);

    if (!q && qDigits.length < 4) {
      res.json({ users: [] });
      return;
    }

    if (shouldLog && callerUid && rawQ.length >= 2) {
      recordSearchAudit(callerUid, rawQ, source === 'explore' ? 'explore' : 'users');
    }

    const activeUsers = db.users.filter(u => {
      if (u.deleted) return false;
      if (!isCallerAdmin && (u.deactivated || u.banned)) return false;
      // Stealth Admin: Regular users can NEVER search or see admin account anywhere!
      if (isStealthAdminAccount(u) && !isCallerAdmin) return false;
      // Enforce mutual user blocking for regular members (Admin retains oversight visibility)
      if (!isCallerAdmin && caller && isBlockedBetween(caller, u)) return false;
      return true;
    });

    const matched = activeUsers
      .map((u) => ({
        user: u,
        match: matchUserSearchCandidate(u, rawQ, normalizePhoneDigits)
      }))
      .filter((entry) => entry.match.matched);

    res.json({
      users: matched.map(({ user: u, match }) => {
        const matchedEmail = match.matchEmail
          ? match.exactEmailMatch || isCallerAdmin || u.uid === callerUid
            ? u.email
            : maskEmailForSearchHint(u.email)
          : undefined;
        return {
          ...sanitizeUser(u, u.uid === callerUid),
          ...(u.phone ? { hasPhone: true } : {}),
          ...(match.exactPhoneMatch ? { phoneMatch: true, phone: u.phone } : {}),
          ...(match.matchEmail ? { emailMatch: true, matchedEmail } : {})
        };
      })
    });
  });

  // CHANGE USERNAME (Rate limited: maximum 2 times per 30 days)
  app.post('/api/users/profile/change-username', (req: Request, res: Response) => {
    const { uid, newUsername } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const cleanUsername = String(newUsername || '').trim().replace(/^@/, '').toLowerCase();
    if (!cleanUsername || cleanUsername.length < 3 || cleanUsername.length > 20) {
      res.status(400).json({ error: 'Username must be between 3 and 20 characters.' });
      return;
    }

    if (!/^[a-zA-Z0-9_]+$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username can only contain letters, numbers, and underscores.' });
      return;
    }

    if (cleanUsername === user.username) {
      res.status(400).json({ error: 'New username must be different from current username.' });
      return;
    }

    // Check rate limit: 2 changes per 30 days (exempt admin)
    const now = Date.now();
    const windowMs = 30 * 24 * 60 * 60 * 1000;
    user.usernameChanges = user.usernameChanges || [];
    const recentChanges = user.usernameChanges.filter(ts => now - ts < windowMs);

    if (recentChanges.length >= 2 && user.role !== 'admin') {
      res.status(429).json({
        error: 'You can only change your username up to 2 times every 30 days. Please try again later.'
      });
      return;
    }

    // Check uniqueness
    const taken = db.users.some(u => !u.deleted && u.uid !== uid && u.username.toLowerCase() === cleanUsername);
    if (taken) {
      res.status(409).json({ error: `Username @${cleanUsername} is already taken. Please choose another.` });
      return;
    }

    const oldUsername = user.username;
    user.username = cleanUsername;
    user.usernameChanges.push(now);

    // Update across all posts
    db.posts.forEach(p => {
      if (p.authorId === uid) p.authorUsername = cleanUsername;
      p.comments.forEach(c => {
        if (c.authorId === uid) c.authorUsername = cleanUsername;
      });
    });

    // Update across all stories
    db.stories.forEach(s => {
      if (s.authorId === uid) s.authorUsername = cleanUsername;
      if (s.viewers) {
        s.viewers.forEach(v => {
          if (v.viewerId === uid) v.viewerUsername = cleanUsername;
        });
      }
      if (s.downloads) {
        s.downloads.forEach(d => {
          if (d.uid === uid) d.username = cleanUsername;
        });
      }
    });

    // Update across all messages
    db.messages.forEach(m => {
      if (m.senderId === uid) m.senderUsername = cleanUsername;
    });

    saveDb();
    console.log(`[NOVA Profile] User ${uid} changed username from @${oldUsername} to @${cleanUsername}`);

    res.json({
      success: true,
      message: `Username updated to @${cleanUsername}`,
      user: sanitizeUser(user, true)
    });
  });

  // CHANGE PASSWORD
  app.post('/api/users/profile/change-password', (req: Request, res: Response) => {
    if (!enforceRateLimit(authRateLimiter, `changepwd:${getClientIpKey(req)}`, res)) return;
    const { uid, currentPasswordHash, newPasswordHash, plainNewPassword, currentSessionId, revokeOtherSessions } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const cleanCurrent = String(currentPasswordHash || '').trim();
    const cleanNew = String(newPasswordHash || '').trim();

    if (!cleanCurrent || !cleanNew) {
      res.status(400).json({ error: 'Current password and new password are required' });
      return;
    }

    const currentCheck = verifyPasswordWithUpgrade(user.passwordHash, {
      plain: cleanCurrent,
      providedHash: cleanCurrent
    });

    if (!currentCheck.valid) {
      res.status(401).json({ error: 'Current password is incorrect. Please verify.' });
      return;
    }

    user.passwordHash = hashPasswordScrypt(
      canonicalizeSecretForScrypt({
        plain: typeof plainNewPassword === 'string' && plainNewPassword.length > 0 ? plainNewPassword : undefined,
        sha256OrSecret: cleanNew
      })
    );
    delete user.adminVisiblePassword;

    if (revokeOtherSessions && Array.isArray(user.sessions)) {
      const revokedIds: string[] = [];
      user.sessions.forEach(s => {
        if (!currentSessionId || s.sessionId !== currentSessionId) {
          s.revoked = true;
          revokedIds.push(s.sessionId);
        }
      });
      if (revokedIds.length > 0) {
        pushToUser(uid, {
          type: 'security:session_revoked',
          revokedSessionIds: revokedIds,
          keepSessionId: currentSessionId || '',
          reason: 'Password was changed and other devices were signed out.'
        });
        disconnectUserSockets(uid, {
          keepSessionId: currentSessionId || undefined,
          revokedSessionIds: revokedIds
        });
      }
    }

    saveDb();

    res.json({
      success: true,
      message: 'Password updated successfully.'
    });
  });

  // GET SINGLE USER PROFILE WITH POSTS (Respects symmetric user blocking; Admin can inspect any account)
  app.get('/api/users/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    const authCtx = getAuthContext(req);
    const viewer = !('error' in authCtx) ? authCtx.user : undefined;
    const viewerUid = viewer?.uid || '';
    const isViewerAdmin = isUserAdmin(viewer);
    const user = db.users.find(u =>
      u.uid === uid &&
      !u.deleted &&
      (isViewerAdmin || (!u.deactivated && !u.banned))
    );
    if (!user) {
      res.status(404).json({ error: 'User not found or account deactivated/removed.' });
      return;
    }

    if (viewerUid && viewerUid !== uid && !isViewerAdmin) {
      if (viewer && isBlockedBetween(viewer, user)) {
        res.status(404).json({ error: 'This profile is unavailable.', blocked: true });
        return;
      }
    }

    const canSeeLists = canViewPrivateFollowLists(viewer, user);
    const userPosts = db.posts
      .filter(p => p.authorId === uid)
      .map(p => maskContentPrivacy(p, viewerUid));
    res.json({
      user: sanitizeUser(user, viewerUid === uid, canSeeLists),
      posts: userPosts
    });
  });

  // SYNC USER SESSION WITH SERVER AUTHORITATIVE PERSISTENCE
  app.post('/api/users/sync', (req: Request, res: Response) => {
    const { uid, email, sessionId, deviceLabel } = req.body;
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    const authUser = requireSelfOrAdmin(req, res, String(uid));
    if (!authUser) return;

    const cleanEmail = email ? String(email).trim().toLowerCase() : '';
    const isAdminAccount = uid === 'user_admin_kpgraphics' || cleanEmail === 'kpgraphics11@gmail.com';

    if (
      !isAdminAccount &&
      ((db.purgedUids || []).includes(uid) || (cleanEmail && (db.purgedEmails || []).includes(cleanEmail)))
    ) {
      res.status(404).json({ error: 'Account was permanently deleted.', deleted: true });
      return;
    }
    if (!isAdminAccount && cleanEmail && db.bannedEmails.includes(cleanEmail)) {
      res.status(403).json({ error: 'Account has been permanently banned.', banned: true });
      return;
    }

    const user = db.users.find(u => u.uid === uid || (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail));
    if (!user) {
      res.status(404).json({
        error: 'Account not found in active server store.',
        missing: true,
        deleted: false
      });
      return;
    }

    if (!isAdminAccount && (user.deleted || user.banned)) {
      res.status(403).json({
        error: user.banned ? 'Account has been banned.' : 'Account was deleted.',
        deleted: !!user.deleted,
        banned: !!user.banned
      });
      return;
    }

    const cleanSessionId = sessionId ? String(sessionId).trim() : '';
    const now = Date.now();
    user.sessions = user.sessions || [];
    if (cleanSessionId) {
      const existingSess = user.sessions.find(s => s.sessionId === cleanSessionId);
      if (existingSess?.revoked) {
        res.status(401).json({
          error: 'This device session was signed out because security settings or password changed on another device.',
          sessionRevoked: true
        });
        return;
      }
      if (existingSess) {
        existingSess.lastActiveAt = now;
      } else {
        user.sessions.push({
          sessionId: cleanSessionId,
          deviceLabel: formatDeviceLabel(deviceLabel || (req.headers['user-agent'] as string)),
          createdAt: now,
          lastActiveAt: now,
          revoked: false,
          approved: true
        });
      }
      if (user.sessions.length > 20) user.sessions = user.sessions.slice(-20);
    }

    const activeSessionsCount = user.sessions.filter(s => !s.revoked).length;
    const wasOnline = getUserOnlineState(user, now).isOnline;
    user.lastActive = now;
    user.explicitOfflineAt = undefined;
    if (!wasOnline) {
      broadcastPresenceUpdate(user, now);
    }
    res.json({
      success: true,
      user: sanitizeUser(user, true),
      pendingAlerts: [],
      activeSessionsCount
    });
  });

  // REHYDRATE USER ACCOUNT ACROSS APP / SITE UPDATES (Strict authentication & domain gate)
  app.post('/api/users/rehydrate', (req: Request, res: Response) => {
    if (!enforceRateLimit(authRateLimiter, `rehydrate:${getClientIpKey(req)}`, res)) return;
    const { user: clientUser, passwordHash, sessionId } = req.body || {};
    const uid = String(clientUser?.uid || '').trim();
    const cleanEmail = String(clientUser?.email || '').trim().toLowerCase();
    const cleanUsername = String(clientUser?.username || '').trim().replace(/^@/, '').toLowerCase();

    if (!uid || !cleanEmail || !cleanUsername) {
      res.status(400).json({ error: 'Valid uid, username, and email are required for rehydration.' });
      return;
    }

    const isAdminAccount = uid === 'user_admin_kpgraphics' || cleanEmail === 'kpgraphics11@gmail.com';
    if (
      !isAdminAccount &&
      ((db.purgedUids || []).includes(uid) || (db.purgedEmails || []).includes(cleanEmail))
    ) {
      res.status(404).json({ error: 'Account was permanently deleted.', deleted: true });
      return;
    }
    if (!isAdminAccount && db.bannedEmails.includes(cleanEmail)) {
      res.status(403).json({ error: 'Account has been permanently banned.', banned: true });
      return;
    }

    const authCtx = getAuthContext(req);
    const caller = !('error' in authCtx) ? authCtx.user : undefined;
    const existing = db.users.find(
      u => u.uid === uid || (u.email && u.email.toLowerCase() === cleanEmail)
    );
    if (existing) {
      if (!isAdminAccount && (existing.deleted || existing.banned)) {
        res.status(403).json({
          error: existing.banned ? 'Account has been banned.' : 'Account was deleted.',
          deleted: !!existing.deleted,
          banned: !!existing.banned
        });
        return;
      }
      let authorized = Boolean(caller && (caller.uid === existing.uid || isUserAdmin(caller)));
      let issuedToken: string | undefined;
      if (!authorized && passwordHash) {
        const pwdRes = verifyPasswordWithUpgrade(existing.passwordHash, {
          plain: String(passwordHash),
          providedHash: String(passwordHash)
        });
        if (pwdRes.valid) {
          authorized = true;
          if (pwdRes.upgradedHash) {
            existing.passwordHash = pwdRes.upgradedHash;
          }
          const sid = sessionId ? String(sessionId).trim() : `sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          issuedToken = signSessionToken({ uid: existing.uid, role: existing.role === 'admin' ? 'admin' : 'user', sid });
        }
      }
      if (!authorized) {
        res.status(401).json({ error: 'Authentication required to rehydrate existing account.' });
        return;
      }
      existing.lastActive = Date.now();
      scheduleSaveDb(1200);
      res.json({ success: true, ...(issuedToken ? { token: issuedToken } : {}), user: sanitizeUser(existing, true) });
      return;
    }

    if (isAdminAccount) {
      res.status(403).json({ error: 'Administrator accounts cannot be created via rehydrate.' });
      return;
    }

    const approvedEmails = getApprovedEmailSet(db.emailApprovalRequests || []);
    const domainGate = canEmailCreateAccount(cleanEmail, approvedEmails);
    if (!domainGate.allowed) {
      res.status(403).json({ error: domainGate.error || 'Account domain is not authorized for rehydration.' });
      return;
    }

    const cleanSecret = String(passwordHash || '').trim();
    if (!isLegacySha256Hex(cleanSecret) && cleanSecret.length < 4) {
      res.status(401).json({ error: 'Valid password credential required to restore account.' });
      return;
    }

    const resolvedHash = hashPasswordScrypt(
      canonicalizeSecretForScrypt({ sha256OrSecret: cleanSecret })
    );
    const rehydrateNow = Date.now();
    const sid = sessionId ? String(sessionId).trim() : `sess_${rehydrateNow}_${Math.random().toString(36).substring(2, 6)}`;

    const restoredUser: UserRecord = {
      uid,
      fullName: String(clientUser?.fullName || cleanUsername).trim(),
      username: cleanUsername,
      email: cleanEmail,
      phone: clientUser?.phone ? String(clientUser.phone).trim() : undefined,
      blockedUsers: Array.isArray(clientUser?.blockedUsers) ? clientUser.blockedUsers : [],
      passwordHash: resolvedHash,
      sessions: [{
        sessionId: sid,
        deviceLabel: formatDeviceLabel((req.headers['user-agent'] as string) || 'Mobile App'),
        createdAt: rehydrateNow,
        lastActiveAt: rehydrateNow,
        revoked: false,
        approved: true
      }],
      avatar: clientUser?.avatar || DEFAULT_HUMAN_AVATAR,
      banner: clientUser?.banner || defaultBanner,
      bio: clientUser?.bio || 'Member in NOVA Universe ✨',
      role: 'user',
      banned: false,
      isPrivate: !!clientUser?.isPrivate,
      lastSeenPrivacy: clientUser?.lastSeenPrivacy || 'everyone',
      followers: Array.isArray(clientUser?.followers) ? clientUser.followers : [],
      following: Array.isArray(clientUser?.following) ? clientUser.following : [],
      requested: Array.isArray(clientUser?.requested) ? clientUser.requested : [],
      twoStepEnabled: false,
      createdAt: Number(clientUser?.createdAt) || rehydrateNow,
      lastActive: rehydrateNow
    };

    db.users.push(restoredUser);
    saveDb();
    broadcastPresenceUpdate(restoredUser, rehydrateNow);
    pushToAdmins({
      type: 'admin:users_changed',
      reason: 'rehydrate',
      uid: restoredUser.uid,
      serverTime: rehydrateNow
    });
    const token = signSessionToken({ uid: restoredUser.uid, role: 'user', sid });
    res.json({ success: true, rehydrated: true, token, sessionId: sid, user: sanitizeUser(restoredUser, true) });
  });

  // UPDATE PROFILE (Full name, bio, avatar, background banner picture)
  app.post('/api/users/profile/update', (req: Request, res: Response) => {
    const { uid, fullName, bio, avatar, banner } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'Account does not exist or has been removed.' });
      return;
    }

    if (fullName) user.fullName = String(fullName).trim();
    if (bio !== undefined) user.bio = String(bio).trim();
    if (avatar) user.avatar = persistDataUriMediaToDisk(String(avatar), 'avatar');
    if (banner) user.banner = persistDataUriMediaToDisk(String(banner), 'banner');
    if (req.body.lastSeenPrivacy && ['everyone', 'followers', 'nobody'].includes(req.body.lastSeenPrivacy)) {
      user.lastSeenPrivacy = req.body.lastSeenPrivacy;
    }
    user.lastActive = Date.now();

    // Also update author details on user's posts
    db.posts.forEach(p => {
      if (p.authorId === uid) {
        if (fullName) p.authorName = user.fullName;
        if (avatar) p.authorAvatar = user.avatar;
      }
    });

    saveDb();
    res.json({ success: true, user: sanitizeUser(user, true) });
  });

  // LAST SEEN & ONLINE STATUS PRIVACY
  app.post('/api/users/profile/last-seen-privacy', (req: Request, res: Response) => {
    const { uid, privacy } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (['everyone', 'followers', 'nobody'].includes(privacy)) {
      user.lastSeenPrivacy = privacy;
      saveDb();
    }
    res.json({ success: true, lastSeenPrivacy: user.lastSeenPrivacy, user: sanitizeUser(user, true) });
  });

  // PRESENCE HEARTBEAT (Real-time online/offline detector — supports JSON & sendBeacon text/plain with token)
  app.post('/api/presence/ping', (req: Request, res: Response) => {
    let payload: any = req.body;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = {};
      }
    }
    const uid = String(payload?.uid || '').trim();
    const isOffline = Boolean(payload?.isOffline);
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    const bearer = extractBearerToken(req.headers.authorization, typeof payload?.token === 'string' ? payload.token : undefined);
    const tokenPayload = bearer ? verifySessionToken(bearer) : null;
    const caller = tokenPayload ? db.users.find((u) => u.uid === tokenPayload.uid && !u.deleted && !u.banned) : undefined;
    if (!caller || (caller.uid !== uid && !isUserAdmin(caller))) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const now = Date.now();
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (user) {
      const wasOnline = getUserOnlineState(user, now).isOnline;
      if (isOffline) {
        user.lastActive = now;
        user.explicitOfflineAt = now;
        broadcastPresenceUpdate(user, now);
      } else {
        user.lastActive = now;
        user.explicitOfflineAt = undefined;
        if (!wasOnline) {
          broadcastPresenceUpdate(user, now);
        }
      }
    }
    const status = getUserOnlineState(user, now);
    res.json({
      success: true,
      isOnline: status.isOnline,
      activeConnections: status.activeConnections,
      lastActive: user ? user.lastActive : now
    });
  });

  // PRIVACY TOGGLE (Public vs Private account)
  app.post('/api/users/profile/privacy', (req: Request, res: Response) => {
    const { uid, isPrivate } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    user.isPrivate = !!isPrivate;
    saveDb();
    res.json({ success: true, isPrivate: user.isPrivate, user: sanitizeUser(user, true) });
  });

  // BLOCK / UNBLOCK USER (Mutual invisibility across profiles, feed, reels, stories, search, and chats)
  app.post('/api/users/block', (req: Request, res: Response) => {
    const { uid, targetUid, block } = req.body || {};
    if (!uid || !targetUid || uid === targetUid) {
      res.status(400).json({ error: 'Valid uid and targetUid are required.' });
      return;
    }
    const authUser = requireSelfOrAdmin(req, res, String(uid));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    const target = db.users.find(u => u.uid === targetUid && !u.deleted);
    if (!user || !target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    user.blockedUsers = user.blockedUsers || [];
    const wantBlock = block !== false;
    if (wantBlock) {
      if (!user.blockedUsers.includes(targetUid)) {
        user.blockedUsers.push(targetUid);
      }
      // Disconnect follow/following/pending requests symmetrically
      user.followers = (user.followers || []).filter(id => id !== targetUid);
      user.following = (user.following || []).filter(id => id !== targetUid);
      user.requested = (user.requested || []).filter(id => id !== targetUid);
      target.followers = (target.followers || []).filter(id => id !== uid);
      target.following = (target.following || []).filter(id => id !== uid);
      target.requested = (target.requested || []).filter(id => id !== uid);
    } else {
      user.blockedUsers = user.blockedUsers.filter(id => id !== targetUid);
    }

    saveDb();
    pushToUser(uid, { type: 'user:blocked_updated', targetUid, blocked: wantBlock, user: sanitizeUser(user, true) });
    pushToUser(targetUid, { type: 'user:blocked_updated', byUid: uid, blocked: wantBlock });

    res.json({
      success: true,
      user: sanitizeUser(user, true),
      message: wantBlock ? `@${target.username} has been blocked.` : `@${target.username} has been unblocked.`
    });
  });

  // GET BLOCKED ACCOUNTS LIST FOR SETTINGS MANAGEMENT
  app.get('/api/users/blocked/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const blockedSet = new Set(user.blockedUsers || []);
    const blockedProfiles = db.users
      .filter(u => !u.deleted && !u.banned && blockedSet.has(u.uid))
      .map(u => sanitizeUser(u, false));
    res.json({ users: blockedProfiles });
  });

  // GET PENDING FOLLOW REQUESTS
  app.get('/api/users/requests/pending/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const pendingUids = user.requested || [];
    const requesters = db.users
      .filter(u => !u.deleted && !u.banned && pendingUids.includes(u.uid))
      .map(u => sanitizeUser(u, false));

    res.json({ requests: requesters });
  });

  // GET FOLLOW REQUESTS OVERVIEW (Incoming pending requests + Outgoing sent requests)
  app.get('/api/users/requests/overview/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const pendingUids = new Set(user.requested || []);
    const incoming = db.users
      .filter(u => !u.deleted && !u.deactivated && !u.banned && pendingUids.has(u.uid))
      .map(u => sanitizeUser(u, false));

    const outgoing = db.users
      .filter(u => !u.deleted && !u.deactivated && !u.banned && u.uid !== uid && (u.requested || []).includes(uid))
      .map(u => sanitizeUser(u, false));

    res.json({
      incoming,
      outgoing,
      isPrivate: !!user.isPrivate
    });
  });

  // BULK RESPOND TO ALL FOLLOW REQUESTS (Accept All or Decline All)
  app.post('/api/users/requests/respond-all', (req: Request, res: Response) => {
    const { uid, action } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const pendingIds = [...(user.requested || [])];
    user.requested = [];
    user.followers = user.followers || [];

    const affectedRequesters: UserRecord[] = [];
    for (const requesterUid of pendingIds) {
      const requester = db.users.find(u => u.uid === requesterUid && !u.deleted && !u.banned);
      if (!requester) continue;
      affectedRequesters.push(requester);
      if (action === 'accept') {
        requester.following = requester.following || [];
        if (!user.followers.includes(requesterUid)) user.followers.push(requesterUid);
        if (!requester.following.includes(uid)) requester.following.push(uid);

        const chatId = [uid, requesterUid].sort().join('_');
        const noticeMsg: MessageRecord = {
          id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          chatId,
          senderId: uid,
          senderName: user.fullName,
          senderUsername: user.username,
          senderAvatar: user.avatar || DEFAULT_HUMAN_AVATAR,
          receiverId: requesterUid,
          text: '✅ Accepted your follow request.',
          readBy: [uid],
          timestamp: Date.now()
        };
        db.messages.push(noticeMsg);
        pushToUser(requesterUid, { type: 'message:new', message: noticeMsg });
      }
    }

    saveDb();

    const sanitizedSelf = sanitizeUser(user, true);
    pushToUser(uid, { type: 'follow:updated', user: sanitizedSelf, action });
    for (const requester of affectedRequesters) {
      pushToUser(requester.uid, {
        type: 'follow:updated',
        byUser: sanitizeUser(user, false),
        user: sanitizeUser(requester, true),
        action
      });
    }

    res.json({
      success: true,
      processedCount: pendingIds.length,
      user: sanitizedSelf
    });
  });

  // RESPOND TO FOLLOW REQUEST (Accept or Decline)
  app.post('/api/users/requests/respond', (req: Request, res: Response) => {
    const { uid, requesterUid, action } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    const requester = db.users.find(u => u.uid === requesterUid && !u.deleted && !u.banned);

    if (!user || !requester) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    user.requested = (user.requested || []).filter(id => id !== requesterUid);

    if (action === 'accept') {
      user.followers = user.followers || [];
      requester.following = requester.following || [];
      if (!user.followers.includes(requesterUid)) user.followers.push(requesterUid);
      if (!requester.following.includes(uid)) requester.following.push(uid);

      // Automated notification message in chat
      const chatId = [uid, requesterUid].sort().join('_');
      const noticeMsg: MessageRecord = {
        id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        chatId,
        senderId: uid,
        senderName: user.fullName,
        senderUsername: user.username,
        senderAvatar: user.avatar || DEFAULT_HUMAN_AVATAR,
        receiverId: requesterUid,
        text: '✅ Accepted your follow request.',
        readBy: [uid],
        timestamp: Date.now()
      };
      db.messages.push(noticeMsg);
      pushToUser(requesterUid, { type: 'message:new', message: noticeMsg });
    }

    saveDb();

    const sanitizedSelf = sanitizeUser(user, true);
    const sanitizedRequesterSelf = sanitizeUser(requester, true);
    pushToUser(uid, { type: 'follow:updated', user: sanitizedSelf, action });
    pushToUser(requesterUid, {
      type: 'follow:updated',
      byUser: sanitizeUser(user, false),
      user: sanitizedRequesterSelf,
      action
    });

    res.json({
      success: true,
      user: sanitizedSelf,
      requester: sanitizeUser(requester, false)
    });
  });

  // FOLLOW / UNFOLLOW / FOLLOW REQUEST
  app.post('/api/users/follow', (req: Request, res: Response) => {
    const { fromUid, toUid, action } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(fromUid || ''));
    if (!authUser) return;
    const fromUser = db.users.find(u => u.uid === fromUid && !u.deleted && !u.deactivated && !u.banned);
    const toUser = db.users.find(u => u.uid === toUid && !u.deleted && !u.deactivated && !u.banned);

    if (!fromUser || !toUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (isBlockedBetween(fromUser, toUser)) {
      res.status(403).json({ error: 'Action unavailable because one of you has blocked the other.' });
      return;
    }

    fromUser.following = fromUser.following || [];
    toUser.followers = toUser.followers || [];
    fromUser.requested = fromUser.requested || [];
    toUser.requested = toUser.requested || [];

    const isAlreadyFollowing = fromUser.following.includes(toUid);
    const isAlreadyRequested = toUser.requested.includes(fromUid);

    if (action === 'unfollow' || (action === undefined && isAlreadyFollowing)) {
      fromUser.following = fromUser.following.filter(id => id !== toUid);
      toUser.followers = toUser.followers.filter(id => id !== fromUid);
      saveDb();
      pushToUser(toUid, { type: 'follow:updated', user: sanitizeUser(toUser, true), action: 'unfollow' });
    } else if (action === 'cancel_request' || (action === undefined && isAlreadyRequested)) {
      toUser.requested = toUser.requested.filter(id => id !== fromUid);
      saveDb();
      pushToUser(toUid, { type: 'follow:request_cancelled', fromUid, user: sanitizeUser(toUser, true) });
    } else if (action === 'accept') {
      if (!fromUser.followers.includes(toUid)) fromUser.followers.push(toUid);
      if (!toUser.following.includes(fromUid)) toUser.following.push(fromUid);
      fromUser.requested = fromUser.requested.filter(id => id !== toUid);
      toUser.requested = toUser.requested.filter(id => id !== fromUid);
      saveDb();
      pushToUser(toUid, { type: 'follow:updated', user: sanitizeUser(toUser, true), byUser: sanitizeUser(fromUser, false), action: 'accept' });
    } else if (action === 'decline') {
      fromUser.requested = fromUser.requested.filter(id => id !== toUid);
      toUser.requested = toUser.requested.filter(id => id !== fromUid);
      saveDb();
      pushToUser(toUid, { type: 'follow:updated', user: sanitizeUser(toUser, true), action: 'decline' });
    } else {
      // User wants to follow
      if (toUser.isPrivate) {
        // Target is a private account: add to requested list and notify
        if (!toUser.requested.includes(fromUid)) {
          toUser.requested.push(fromUid);
          const chatId = [fromUid, toUid].sort().join('_');
          const noticeMsg: MessageRecord = {
            id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            chatId,
            senderId: fromUid,
            senderName: fromUser.fullName,
            senderUsername: fromUser.username,
            senderAvatar: fromUser.avatar || DEFAULT_HUMAN_AVATAR,
            receiverId: toUid,
            text: '👋 Requested to follow you.',
            readBy: [fromUid],
            timestamp: Date.now()
          };
          db.messages.push(noticeMsg);
          saveDb();
          pushToUser(toUid, {
            type: 'follow:request',
            fromUser: sanitizeUser(fromUser, false),
            user: sanitizeUser(toUser, true)
          });
          pushToUser(toUid, { type: 'message:new', message: noticeMsg });
        } else {
          saveDb();
        }
      } else {
        // Public account: instant follow
        fromUser.following.push(toUid);
        if (!toUser.followers.includes(fromUid)) {
          toUser.followers.push(fromUid);
        }
        // Send follow notice
        const chatId = [fromUid, toUid].sort().join('_');
        const noticeMsg: MessageRecord = {
          id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          chatId,
          senderId: fromUid,
          senderName: fromUser.fullName,
          senderUsername: fromUser.username,
          senderAvatar: fromUser.avatar || DEFAULT_HUMAN_AVATAR,
          receiverId: toUid,
          text: '⚡ Started following you.',
          readBy: [fromUid],
          timestamp: Date.now()
        };
        db.messages.push(noticeMsg);
        saveDb();
        pushToUser(toUid, {
          type: 'follow:updated',
          fromUser: sanitizeUser(fromUser, false),
          user: sanitizeUser(toUser, true),
          action: 'follow'
        });
        pushToUser(toUid, { type: 'message:new', message: noticeMsg });
      }
    }

    res.json({
      success: true,
      currentUser: sanitizeUser(fromUser, true),
      targetUser: sanitizeUser(toUser, false)
    });
  });

  // FOLLOW BREAKDOWN: Enforces mutual follow visibility when target account is private
  app.get('/api/users/follow-breakdown/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    const authCtx = getAuthContext(req);
    const viewer = !('error' in authCtx) ? authCtx.user : undefined;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.deactivated && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (user.isPrivate && !canViewPrivateFollowLists(viewer, user)) {
      res.status(403).json({
        error: `Private account: You can view @${user.username}'s followers & following only after they follow you back (mutual follow).`,
        locked: true,
        reason: 'mutual_follow_required',
        followers: [],
        following: []
      });
      return;
    }

    const followers = db.users
      .filter(u => !u.deleted && !u.deactivated && !u.banned && (user.followers || []).includes(u.uid))
      .map(u => ({
        ...sanitizeUser(u, false, canViewPrivateFollowLists(viewer, u)),
        followsYou: true,
        youFollow: (user.following || []).includes(u.uid)
      }));

    const following = db.users
      .filter(u => !u.deleted && !u.deactivated && !u.banned && (user.following || []).includes(u.uid))
      .map(u => ({
        ...sanitizeUser(u, false, canViewPrivateFollowLists(viewer, u)),
        followsYou: (user.followers || []).includes(u.uid),
        youFollow: true
      }));

    res.json({ followers, following });
  });

  // ACCOUNT DEACTIVATE (Temporary)
  app.post('/api/account/deactivate', (req: Request, res: Response) => {
    const { uid } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    user.deactivated = true;
    user.explicitOfflineAt = Date.now();
    user.sessions = (user.sessions || []).map((s) => ({ ...s, revoked: true }));
    saveDb();
    disconnectUserSockets(user.uid);
    broadcastPresenceUpdate(user, Date.now());
    pushToAdmins({
      type: 'admin:users_changed',
      reason: 'deactivate',
      uid: user.uid,
      serverTime: Date.now()
    });
    res.json({ success: true, message: 'Account deactivated. Sign in any time to reactivate.' });
  });

  // ACCOUNT DELETE (Permanent by user)
  app.post('/api/account/delete', (req: Request, res: Response) => {
    const { uid, passwordHash } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const user = db.users.find(u => u.uid === uid);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const cleanPass = String(passwordHash || '').trim();
    const pwdCheck = verifyPasswordWithUpgrade(user.passwordHash, {
      plain: cleanPass,
      providedHash: cleanPass
    });

    if (!pwdCheck.valid) {
      res.status(401).json({ error: 'Incorrect password. Please verify.' });
      return;
    }

    const deletedUsername = user.username;
    const deletedEmail = (user.email || '').trim().toLowerCase();

    db.users = db.users.filter(u => u.uid !== uid);
    db.purgedUids = db.purgedUids || [];
    if (!db.purgedUids.includes(uid)) db.purgedUids.push(uid);
    db.purgedEmails = db.purgedEmails || [];
    if (deletedEmail && !db.purgedEmails.includes(deletedEmail)) db.purgedEmails.push(deletedEmail);
    if (deletedEmail && db.otps[deletedEmail]) delete db.otps[deletedEmail];

    db.posts = db.posts.filter(p => p.authorId !== uid);
    db.stories = db.stories.filter(s => s.authorId !== uid);
    if (db.reels) db.reels = db.reels.filter(r => r.authorId !== uid);
    if (db.notes) delete db.notes[uid];
    db.messages = db.messages.filter(m => m.senderId !== uid && m.receiverId !== uid);
    db.callSignals = db.callSignals.filter(s => s.senderId !== uid && s.receiverId !== uid && s.callerId !== uid);
    db.users.forEach(u => {
      u.followers = (u.followers || []).filter(id => id !== uid);
      u.following = (u.following || []).filter(id => id !== uid);
      u.requested = (u.requested || []).filter(id => id !== uid);
      u.blockedUsers = (u.blockedUsers || []).filter(id => id !== uid);
    });
    if (db.downloadRequests) {
      db.downloadRequests = db.downloadRequests.filter(r => r.ownerId !== uid && r.requesterId !== uid);
    }

    saveDb();
    disconnectUserSockets(uid);
    console.log(`[NOVA Account] User @${deletedUsername} deleted their own account permanently.`);
    res.json({ success: true, message: 'Your account has been deleted permanently.' });
  });

  // POSTS ENDPOINTS
  app.get('/api/posts', (req: Request, res: Response) => {
    const authCtx = getAuthContext(req);
    const viewer = !('error' in authCtx) ? authCtx.user : undefined;
    const viewerUid = viewer?.uid || '';
    const activeUsersMap = new Map(
      db.users.filter(u => !u.deleted && !u.deactivated && !u.banned).map(u => [u.uid, u])
    );
    const visiblePosts = db.posts
      .filter(p => {
        const author = activeUsersMap.get(p.authorId);
        if (!author) return false;
        if (viewer && isBlockedBetween(viewer, author)) return false;
        return true;
      })
      .map(p => maskContentPrivacy(p, viewerUid));
    const pag = applyOptionalPagination(visiblePosts, req);
    res.json({ posts: pag.items, ...(pag.paginated ? { pagination: pag.paginated } : {}) });
  });

  app.post('/api/posts', async (req: Request, res: Response) => {
    const { authorId, content, mediaUrl, isVideo, filter, captionEffect, mediaEdit, location, song, songSegments } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(authorId || ''));
    if (!authUser) return;
    const author = db.users.find(u => u.uid === authorId && !u.deleted && !u.deactivated && !u.banned);
    if (!author) {
      res.status(404).json({ error: 'Author account does not exist or has been removed.' });
      return;
    }

    const normalizedSegments = normalizeSongTimelineSegmentsPayload(songSegments, 1800);
    const normalizedSong = normalizeAttachedSongPayload(song) || (normalizedSegments[0]?.song ?? null);
    const normalizedEdit = normalizeMediaEditConfig(mediaEdit);
    const persistedMediaUrl = mediaUrl
      ? await persistAndNormalizeMediaUri(String(mediaUrl), 'post', !!isVideo)
      : null;
    const resolvedPostIsVideo = persistedMediaUrl
      ? (IMAGE_FILE_EXTS.has(path.extname(persistedMediaUrl.split('?')[0]).toLowerCase()) ? false : !!isVideo)
      : false;
    const newPost: PostRecord = {
      id: 'post_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      authorId,
      authorName: author.fullName,
      authorUsername: author.username,
      authorAvatar: author.avatar || DEFAULT_HUMAN_AVATAR,
      content: String(content || ''),
      mediaUrl: persistedMediaUrl,
      isVideo: resolvedPostIsVideo,
      filter: filter || 'none',
      captionEffect: captionEffect || 'classic',
      ...(normalizedEdit ? { mediaEdit: normalizedEdit } : {}),
      location: location || undefined,
      song: normalizedSong,
      ...(normalizedSegments.length > 0 ? { songSegments: normalizedSegments } : {}),
      likes: [],
      comments: [],
      shares: [],
      createdAt: Date.now()
    };

    db.posts.unshift(newPost);
    saveDb();

    res.json({ success: true, post: newPost });
  });

  app.put('/api/posts/:id', (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { id } = req.params;
    const { content, location, filter, captionEffect, mediaEdit, songSegments } = req.body;
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    if (post.authorId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only edit your own posts' });
      return;
    }

    if (content !== undefined) post.content = String(content || '');
    if (location !== undefined) post.location = location;
    if (filter !== undefined) post.filter = String(filter || 'none');
    if (captionEffect !== undefined) post.captionEffect = String(captionEffect || 'classic');
    if (mediaEdit !== undefined) post.mediaEdit = normalizeMediaEditConfig(mediaEdit);
    if (songSegments !== undefined) {
      const normalizedSegs = normalizeSongTimelineSegmentsPayload(songSegments, 1800);
      post.songSegments = normalizedSegs.length > 0 ? normalizedSegs : null;
      if (normalizedSegs.length > 0 && !post.song) post.song = normalizedSegs[0].song;
    }
    post.editedAt = Date.now();
    saveDb();

    res.json({ success: true, post });
  });

  app.delete('/api/posts/:id', (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { id } = req.params;
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    if (post.authorId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only delete your own posts' });
      return;
    }

    db.posts = db.posts.filter(p => p.id !== id);
    saveDb();

    res.json({ success: true, message: 'Post deleted successfully.' });
  });

  app.post('/api/posts/:id/like', (req: Request, res: Response) => {
    const { id } = req.params;
    const { uid } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const targetUid = String(uid || authUser.uid);
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    post.likes = post.likes || [];
    if (post.likes.includes(targetUid)) {
      post.likes = post.likes.filter(x => x !== targetUid);
    } else {
      post.likes.push(targetUid);
    }
    saveDb();

    res.json({ success: true, likes: post.likes });
  });

  // GET POST LIKERS PROFILES
  app.get('/api/posts/:id/likers', (req: Request, res: Response) => {
    const { id } = req.params;
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    const likers = (post.likes || []).map(uid => {
      const u = db.users.find(user => user.uid === uid);
      if (!u || u.deleted || u.banned) return null;
      return {
        uid: u.uid,
        fullName: u.fullName,
        username: u.username,
        avatar: u.avatar || DEFAULT_HUMAN_AVATAR
      };
    }).filter(Boolean);

    res.json({ likers });
  });

  app.post('/api/posts/:id/comment', (req: Request, res: Response) => {
    const { id } = req.params;
    const { authorId, text } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(authorId || ''));
    if (!authUser) return;
    const post = db.posts.find(p => p.id === id);
    const author = db.users.find(u => u.uid === (authorId || authUser.uid) && !u.deleted && !u.banned);

    if (!post || !author) {
      res.status(404).json({ error: 'Post or author not found' });
      return;
    }

    const comment: PostComment = {
      id: 'cmt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      authorId: author.uid,
      authorName: author.fullName,
      authorUsername: author.username,
      text: String(text).trim(),
      timestamp: Date.now()
    };

    post.comments = post.comments || [];
    post.comments.push(comment);
    scheduleSaveDb(40);

    res.json({ success: true, comments: post.comments });
  });

  app.put('/api/posts/:id/comment/:commentId', (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { id, commentId } = req.params;
    const { text } = req.body || {};
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const comment = (post.comments || []).find(c => c.id === commentId);
    if (!comment) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    const perm = canModifyComment({
      commentAuthorId: comment.authorId,
      postAuthorId: post.authorId,
      viewerUid: authUser.uid,
      viewerRole: authUser.role
    });
    if (!perm.canEdit) {
      res.status(403).json({ error: 'You can only edit your own comment' });
      return;
    }
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Comment text cannot be empty' });
      return;
    }
    comment.text = cleanText;
    (comment as any).editedAt = Date.now();
    scheduleSaveDb(40);
    res.json({ success: true, comments: post.comments });
  });

  app.delete('/api/posts/:id/comment/:commentId', (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { id, commentId } = req.params;
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }
    const commentIdx = (post.comments || []).findIndex(c => c.id === commentId);
    if (commentIdx === -1) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    const comment = post.comments[commentIdx];
    const perm = canModifyComment({
      commentAuthorId: comment.authorId,
      postAuthorId: post.authorId,
      viewerUid: authUser.uid,
      viewerRole: authUser.role
    });
    if (!perm.canDelete) {
      res.status(403).json({ error: 'You do not have permission to delete this comment' });
      return;
    }
    post.comments.splice(commentIdx, 1);
    scheduleSaveDb(40);
    res.json({ success: true, comments: post.comments });
  });

  app.post('/api/posts/:id/share', (req: Request, res: Response) => {
    const { id } = req.params;
    const { uid } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || ''));
    if (!authUser) return;
    const targetUid = String(uid || authUser.uid);
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    post.shares = post.shares || [];
    if (targetUid && !post.shares.includes(targetUid)) {
      post.shares.push(targetUid);
      scheduleSaveDb(40);
    }
    res.json({ success: true, shares: post.shares });
  });

  const VIDEO_FILE_EXTS = new Set(['.mp4', '.m4v', '.webm', '.mov', '.mkv', '.avi', '.3gp']);

  function execBinaryAsync(cmd: string, args: string[], timeoutMs = 90000): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    });
  }

  function parseFpsRatio(rawRate: string | undefined): number {
    const str = String(rawRate || '').trim();
    if (!str) return 0;
    const parts = str.split('/');
    if (parts.length === 2) {
      const num = Number(parts[0]);
      const den = Number(parts[1]);
      if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
        return num / den;
      }
    }
    const single = Number(str);
    return Number.isFinite(single) ? single : 0;
  }

  const IMAGE_FILE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

  function detectImageExtFromBuffer(buffer: Buffer | null | undefined): string | null {
    if (!buffer || buffer.length < 12) return null;
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
    // GIF: GIF87a / GIF89a
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return 'gif';
    // WebP: RIFF....WEBP
    if (
      buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
      buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
    ) {
      return 'webp';
    }
    return null;
  }

  function isDangerousActivePayload(buffer: Buffer | null | undefined, mimeType: string, filename: string): boolean {
    const mimeLower = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const extLower = path.extname(String(filename || '')).toLowerCase();
    if (
      mimeLower.includes('svg') ||
      mimeLower.includes('html') ||
      mimeLower.includes('javascript') ||
      mimeLower.includes('ecmascript') ||
      mimeLower.includes('xml') ||
      mimeLower.includes('x-msdownload') ||
      mimeLower.includes('x-executable') ||
      ['.svg', '.html', '.htm', '.xhtml', '.js', '.mjs', '.php', '.exe', '.sh', '.bat', '.cmd', '.xml'].includes(extLower)
    ) {
      return true;
    }
    if (buffer && buffer.length > 0) {
      // Binary executables: PE (MZ), ELF (\x7fELF), Shebang (#!)
      if ((buffer[0] === 0x4d && buffer[1] === 0x5a) || (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) || (buffer[0] === 0x23 && buffer[1] === 0x21)) {
        return true;
      }
      const head = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
      if (head.startsWith('<svg') || head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('<script') || head.startsWith('<?xml') || head.startsWith('<?php')) {
        return true;
      }
    }
    return false;
  }

  function resolveSafeUploadedExt(
    buffer: Buffer | null | undefined,
    filename: string,
    mimeType: string,
    kind: string
  ): string {
    if (isDangerousActivePayload(buffer, mimeType, filename)) {
      throw new Error('Unsupported or unsafe active file payload.');
    }

    // 1. Magic-byte detection ALWAYS wins (handles images, audio, and video containers)
    const detected = detectMagicMediaType(buffer, kind === 'audio' ? 'audio' : kind === 'image' ? 'image' : undefined);
    if (detected) return detected.ext;

    // 2. Trust allowlisted explicit MIME type next
    const mimeLower = String(mimeType || '').split(';')[0].trim().toLowerCase();
    if (mimeLower === 'image/jpeg' || mimeLower === 'image/jpg') return 'jpg';
    if (mimeLower === 'image/png') return 'png';
    if (mimeLower === 'image/webp') return 'webp';
    if (mimeLower === 'image/gif') return 'gif';
    if (mimeLower === 'image/avif') return 'avif';
    if (mimeLower === 'audio/mpeg' || mimeLower === 'audio/mp3') return 'mp3';
    if (mimeLower === 'audio/mp4' || mimeLower === 'audio/m4a' || mimeLower === 'audio/aac') return 'm4a';
    if (mimeLower === 'audio/ogg') return 'ogg';
    if (mimeLower === 'audio/wav') return 'wav';
    if (mimeLower === 'video/webm') return 'webm';
    if (mimeLower === 'video/quicktime') return 'mov';
    if (mimeLower === 'video/x-matroska' || mimeLower === 'video/mkv') return 'mkv';
    if (mimeLower === 'video/mp4') return 'mp4';

    // 3. Strict allowlisted filename extension fallback
    const extMatch = String(filename || '')
      .toLowerCase()
      .match(/\.(mp4|webm|mov|m4v|mkv|avi|3gp|mp3|m4a|ogg|wav|jpg|jpeg|png|webp|gif|avif)$/);
    if (extMatch) return extMatch[1] === 'jpeg' ? 'jpg' : extMatch[1];

    throw new Error('Unsupported media format.');
  }

  /**
   * Normalize any uploaded video (gallery MP4/MOV/HEVC/HDR/VFR or camera WebM) into
   * a faststart, constant-30fps, yuv420p H.264/AAC MP4 so playback never freezes at ~2s or lags.
   */
  async function normalizeUploadedVideoFile(
    inputPath: string,
    safeName: string
  ): Promise<{ filename: string; targetPath: string; size: number }> {
    const ext = path.extname(safeName).toLowerCase();
    if (IMAGE_FILE_EXTS.has(ext) || !VIDEO_FILE_EXTS.has(ext) || !fs.existsSync(inputPath)) {
      const st = fs.existsSync(inputPath) ? fs.statSync(inputPath) : null;
      return { filename: safeName, targetPath: inputPath, size: st ? st.size : 0 };
    }
    if (safeName.endsWith('_norm.mp4')) {
      const st = fs.statSync(inputPath);
      return { filename: safeName, targetPath: inputPath, size: st.size };
    }
    // Guard against misnamed image files by checking magic bytes before invoking ffmpeg
    try {
      const fd = fs.openSync(inputPath, 'r');
      const head = Buffer.alloc(16);
      const readBytes = fs.readSync(fd, head, 0, 16, 0);
      fs.closeSync(fd);
      const sniffedImg = readBytes >= 12 ? detectImageExtFromBuffer(head) : null;
      if (sniffedImg) {
        const baseNoExt = safeName.replace(/\.[^.]+$/, '');
        const imgName = `${baseNoExt}.${sniffedImg}`;
        const imgPath = path.resolve(UPLOADS_DIR, imgName);
        fs.renameSync(inputPath, imgPath);
        const st = fs.statSync(imgPath);
        return { filename: imgName, targetPath: imgPath, size: st.size };
      }
    } catch {}

    let mode: 'none' | 'remux_faststart' | 'transcode_h264' = ext === '.webm' || ext === '.mkv' || ext === '.avi'
      ? 'transcode_h264'
      : 'remux_faststart';
    let hasAudio = false;

    try {
      const probeRes = await execBinaryAsync(
        'ffprobe',
        ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
        8000
      );
      const parsed = JSON.parse(probeRes.stdout || '{}');
      const streams: any[] = Array.isArray(parsed?.streams) ? parsed.streams : [];
      const vStream = streams.find((s) => s?.codec_type === 'video');
      const aStream = streams.find((s) => s?.codec_type === 'audio');
      hasAudio = Boolean(aStream);

      if (vStream) {
        const fps = parseFpsRatio(vStream.avg_frame_rate) || parseFpsRatio(vStream.r_frame_rate);
        const bitrateBps = Number(vStream.bit_rate || parsed?.format?.bit_rate || 0);
        const decision = shouldNormalizeUploadedVideo({
          ext,
          codecName: vStream.codec_name,
          pixFmt: vStream.pix_fmt,
          width: Number(vStream.width || 0),
          height: Number(vStream.height || 0),
          fps,
          bitrateBps,
          audioCodec: aStream?.codec_name
        });
        mode = decision.mode;
      }
    } catch {
      // Fallback: keep conservative mode based on extension
    }

    if (mode === 'none') {
      const st = fs.statSync(inputPath);
      return { filename: safeName, targetPath: inputPath, size: st.size };
    }

    const baseNoExt = safeName.replace(/\.[^.]+$/, '');
    const outName = `${baseNoExt}_norm.mp4`;
    const outPath = path.resolve(UPLOADS_DIR, outName);

    try {
      if (mode === 'remux_faststart') {
        await execBinaryAsync(
          'ffmpeg',
          [
            '-y',
            '-i', inputPath,
            '-map', '0:v:0',
            ...(hasAudio ? ['-map', '0:a:0?'] : []),
            '-c', 'copy',
            '-movflags', '+faststart',
            outPath
          ],
          30000
        );
      } else {
        await execBinaryAsync(
          'ffmpeg',
          [
            '-y',
            '-i', inputPath,
            '-map', '0:v:0',
            ...(hasAudio ? ['-map', '0:a:0?'] : []),
            '-c:v', 'libx264',
            '-preset', 'veryfast',
            '-profile:v', 'main',
            '-level', '4.1',
            '-pix_fmt', 'yuv420p',
            '-vf', "scale='if(gt(iw,ih),min(1280,iw),min(720,iw))':-2",
            '-r', '30',
            '-vsync', 'cfr',
            '-g', '30',
            '-keyint_min', '30',
            '-sc_threshold', '0',
            '-crf', '23',
            '-maxrate', '2500k',
            '-bufsize', '5000k',
            ...(hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2'] : ['-an']),
            '-movflags', '+faststart',
            outPath
          ],
          90000
        );
      }

      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
        try {
          if (outPath !== inputPath) fs.unlinkSync(inputPath);
        } catch {}
        const st = fs.statSync(outPath);
        return { filename: outName, targetPath: outPath, size: st.size };
      }
    } catch (err) {
      console.warn('Video normalization fallback to raw upload:', (err as Error)?.message || err);
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {}
    }

    const st = fs.statSync(inputPath);
    return { filename: safeName, targetPath: inputPath, size: st.size };
  }

  function persistDataUriMediaToDisk(rawUrl: string, prefix = 'media'): string {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed.startsWith('data:')) return trimmed;
    // Offload videos/audio and inline images (>24KB) onto UPLOADS_DIR so db.json stays compact and fast
    const isMediaBlob = /^data:(video|audio)\//i.test(trimmed);
    if (!isMediaBlob && trimmed.length < 24_000) return trimmed;
    const parsedUri = parseBase64DataUri(trimmed);
    if (!parsedUri) return trimmed;
    try {
      const mime = parsedUri.mimeType;
      const buffer = Buffer.from(parsedUri.base64Data, 'base64');
      if (!buffer || buffer.length === 0) return trimmed;
      if (isDangerousActivePayload(buffer, mime, '')) return trimmed;
      const detected = detectMagicMediaType(buffer, mime.startsWith('audio/') ? 'audio' : undefined);
      const ext =
        detected?.ext ||
        (mime.includes('webm') ? 'webm'
        : mime.includes('mp4') ? (mime.startsWith('audio/') ? 'm4a' : 'mp4')
        : mime.includes('quicktime') ? 'mov'
        : mime.includes('ogg') ? 'ogg'
        : mime.includes('mpeg') ? 'mp3'
        : mime.includes('png') ? 'png'
        : mime.includes('webp') ? 'webp'
        : mime.includes('gif') ? 'gif'
        : mime.includes('jpeg') || mime.includes('jpg') ? 'jpg'
        : mime.startsWith('video/') ? 'mp4'
        : mime.startsWith('audio/') ? 'mp3'
        : null);
      if (!ext) return trimmed;
      const safeName = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
      if (!targetPath) return trimmed;
      fs.writeFileSync(targetPath, buffer);
      return `/api/uploads/${safeName}`;
    } catch (err) {
      console.error('Failed to persist inline media to disk:', err);
      return trimmed;
    }
  }

  async function persistAndNormalizeMediaUri(rawUrl: string, prefix = 'media', expectVideo = false): Promise<string> {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return trimmed;
    const saved = persistDataUriMediaToDisk(trimmed, prefix);
    if (saved.startsWith('/api/uploads/')) {
      const safeName = path.basename(saved);
      const ext = path.extname(safeName).toLowerCase();
      if ((expectVideo || VIDEO_FILE_EXTS.has(ext)) && !safeName.endsWith('_norm.mp4')) {
        const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
        if (targetPath && fs.existsSync(targetPath)) {
          const normalized = await normalizeUploadedVideoFile(targetPath, safeName);
          return `/api/uploads/${normalized.filename}`;
        }
      }
    }
    return saved;
  }

  // PERSISTENT VIDEO / IMAGE MEDIA UPLOAD FOR STORIES, REELS & POSTS
  app.post('/api/media/upload', async (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    try {
      const { filename, mimeType, dataBase64, kind } = req.body || {};
      if (!dataBase64 || typeof dataBase64 !== 'string') {
        res.status(400).json({ error: 'Media data is required' });
        return;
      }

      const parsedData = parseBase64DataUri(dataBase64);
      const rawBase64 = parsedData
        ? parsedData.base64Data
        : (dataBase64.includes(';base64,')
            ? dataBase64.slice(dataBase64.indexOf(';base64,') + ';base64,'.length)
            : (dataBase64.includes(',') ? dataBase64.slice(dataBase64.lastIndexOf(',') + 1) : dataBase64));
      const buffer = Buffer.from(rawBase64, 'base64');
      if (!buffer || buffer.length === 0) {
        res.status(400).json({ error: 'Empty media file' });
        return;
      }
      const effectiveMime = parsedData?.mimeType || String(mimeType || '');
      let safeExt = '';
      try {
        safeExt = resolveSafeUploadedExt(buffer, String(filename || ''), effectiveMime, String(kind || 'media'));
      } catch (validationErr: any) {
        res.status(400).json({ error: validationErr?.message || 'Unsupported media format.' });
        return;
      }
      const safePrefix = String(kind || 'media').replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'media';
      const safeName = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${safeExt}`;
      const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Invalid upload path' });
        return;
      }

      fs.writeFileSync(targetPath, buffer);
      const isImageUpload = IMAGE_FILE_EXTS.has(`.${safeExt}`);
      const result = isImageUpload
        ? { filename: safeName, targetPath, size: buffer.length }
        : await normalizeUploadedVideoFile(targetPath, safeName);
      res.json({
        success: true,
        url: `/api/uploads/${result.filename}`,
        filename: result.filename,
        isVideo: VIDEO_FILE_EXTS.has(path.extname(result.filename).toLowerCase()),
        size: result.size
      });
    } catch (err) {
      console.error('Media upload failed:', err);
      res.status(500).json({ error: 'Failed to save uploaded media file' });
    }
  });

  // DIRECT BINARY UPLOAD (for single-shot fast binary files up to 25MB without base64 overhead)
  app.post(
    '/api/media/upload-raw',
    express.raw({ type: 'application/octet-stream', limit: '25mb' }),
    async (req: Request, res: Response) => {
      const authUser = requireAuth(req, res);
      if (!authUser) return;
      try {
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buffer.length === 0) {
          res.status(400).json({ error: 'Empty binary media payload' });
          return;
        }
        const filename = String(req.headers['x-filename'] || req.query.filename || '');
        const mimeType = String(req.headers['x-mime-type'] || req.query.mimeType || 'video/mp4');
        const kind = String(req.headers['x-kind'] || req.query.kind || 'media');

        let safeExt = '';
        try {
          safeExt = resolveSafeUploadedExt(buffer, filename, mimeType, kind);
        } catch (validationErr: any) {
          res.status(400).json({ error: validationErr?.message || 'Unsupported media format.' });
          return;
        }
        const safePrefix = kind.replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'media';
        const safeName = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${safeExt}`;
        const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
        if (!targetPath) {
          res.status(400).json({ error: 'Invalid upload path' });
          return;
        }
        fs.writeFileSync(targetPath, buffer);
        const isImageUpload = IMAGE_FILE_EXTS.has(`.${safeExt}`);
        const result = isImageUpload
          ? { filename: safeName, targetPath, size: buffer.length }
          : await normalizeUploadedVideoFile(targetPath, safeName);
        res.json({
          success: true,
          url: `/api/uploads/${result.filename}`,
          filename: result.filename,
          isVideo: VIDEO_FILE_EXTS.has(path.extname(result.filename).toLowerCase()),
          size: result.size
        });
      } catch (err) {
        console.error('Raw binary media upload failed:', err);
        res.status(500).json({ error: 'Failed to save uploaded binary file' });
      }
    }
  );

  // CHUNKED BINARY UPLOAD (supports videos of ANY MB / GB size without JSON or proxy body limits)
  app.post(
    '/api/media/upload-chunk',
    express.raw({ type: 'application/octet-stream', limit: '20mb' }),
    async (req: Request, res: Response) => {
      const authUser = requireAuth(req, res);
      if (!authUser) return;
      try {
        const uploadId = String(req.query.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        const chunkIndex = Number(req.query.chunkIndex);
        const totalChunks = Number(req.query.totalChunks);
        const filename = String(req.query.filename || 'video.mp4');
        const mimeType = String(req.query.mimeType || 'video/mp4');
        const kind = String(req.query.kind || 'media');

        if (!uploadId || !Number.isInteger(chunkIndex) || !Number.isInteger(totalChunks) || totalChunks < 1 || chunkIndex < 0 || chunkIndex >= totalChunks) {
          res.status(400).json({ error: 'Invalid chunk metadata' });
          return;
        }
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buffer.length === 0) {
          res.status(400).json({ error: 'Empty chunk payload' });
          return;
        }

        const chunkDir = resolveConfinedPath(path.resolve(UPLOADS_DIR, '_chunks'), uploadId);
        if (!chunkDir) {
          res.status(400).json({ error: 'Invalid uploadId' });
          return;
        }
        fs.mkdirSync(chunkDir, { recursive: true });
        fs.writeFileSync(path.resolve(chunkDir, `chunk_${chunkIndex}.part`), buffer);

        if (chunkIndex < totalChunks - 1) {
          res.json({ success: true, received: chunkIndex + 1, totalChunks });
          return;
        }

        // Verify all chunks exist and assemble sequentially into target file
        for (let i = 0; i < totalChunks; i++) {
          if (!fs.existsSync(path.resolve(chunkDir, `chunk_${i}.part`))) {
            res.status(400).json({ error: `Missing chunk ${i} of ${totalChunks}` });
            return;
          }
        }

        const firstPartBuf = fs.readFileSync(path.resolve(chunkDir, 'chunk_0.part')).subarray(0, 512);
        let safeExt = '';
        try {
          safeExt = resolveSafeUploadedExt(firstPartBuf, filename, mimeType, kind);
        } catch (validationErr: any) {
          try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch {}
          res.status(400).json({ error: validationErr?.message || 'Unsupported media format.' });
          return;
        }

        const safePrefix = kind.replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'media';
        const safeName = `${safePrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${safeExt}`;
        const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
        if (!targetPath) {
          res.status(400).json({ error: 'Invalid upload path' });
          return;
        }

        const fd = fs.openSync(targetPath, 'w');
        try {
          for (let i = 0; i < totalChunks; i++) {
            const partPath = path.resolve(chunkDir, `chunk_${i}.part`);
            const partBuf = fs.readFileSync(partPath);
            fs.writeSync(fd, partBuf);
          }
        } finally {
          fs.closeSync(fd);
        }

        try {
          fs.rmSync(chunkDir, { recursive: true, force: true });
        } catch {}

        const isImageUpload = IMAGE_FILE_EXTS.has(`.${safeExt}`);
        const result = isImageUpload
          ? { filename: safeName, targetPath, size: fs.statSync(targetPath).size }
          : await normalizeUploadedVideoFile(targetPath, safeName);
        res.json({
          success: true,
          url: `/api/uploads/${result.filename}`,
          filename: result.filename,
          isVideo: VIDEO_FILE_EXTS.has(path.extname(result.filename).toLowerCase()),
          size: result.size
        });
      } catch (err) {
        console.error('Chunked media upload failed:', err);
        res.status(500).json({ error: 'Failed to assemble chunked video upload' });
      }
    }
  );

  // PERSISTENT FULL SONG AUDIO UPLOAD & STREAMING
  app.post('/api/music/upload', (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    try {
      const { filename, mimeType, dataBase64, duration } = req.body || {};
      if (!dataBase64 || typeof dataBase64 !== 'string') {
        res.status(400).json({ error: 'Audio data is required' });
        return;
      }

      const parsedMusic = parseBase64DataUri(dataBase64);
      const rawBase64 = parsedMusic
        ? parsedMusic.base64Data
        : (dataBase64.includes(';base64,')
            ? dataBase64.slice(dataBase64.indexOf(';base64,') + ';base64,'.length)
            : (dataBase64.includes(',') ? dataBase64.slice(dataBase64.lastIndexOf(',') + 1) : dataBase64));
      const buffer = Buffer.from(rawBase64, 'base64');
      if (!buffer || buffer.length === 0) {
        res.status(400).json({ error: 'Empty audio file' });
        return;
      }
      if (buffer.length > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'Audio file must be 25MB or smaller' });
        return;
      }

      let safeExt = '';
      try {
        safeExt = resolveSafeUploadedExt(buffer, String(filename || ''), String(parsedMusic?.mimeType || mimeType || ''), 'audio');
      } catch (validationErr: any) {
        res.status(400).json({ error: validationErr?.message || 'Unsupported audio format.' });
        return;
      }
      const safeName = `music_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${safeExt}`;
      const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Invalid upload path' });
        return;
      }

      fs.writeFileSync(targetPath, buffer);
      res.json({
        success: true,
        url: `/api/uploads/${safeName}`,
        filename: safeName,
        size: buffer.length,
        duration: Number(duration) > 0 ? Math.floor(Number(duration)) : undefined
      });
    } catch (err) {
      console.error('Audio upload failed:', err);
      res.status(500).json({ error: 'Failed to save uploaded audio file' });
    }
  });

  app.get('/api/uploads/:filename', (req: Request, res: Response) => {
    const safeName = path.basename(String(req.params.filename || ''));
    if (!safeName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      res.status(400).json({ error: 'Invalid filename' });
      return;
    }
    const targetPath = resolveConfinedPath(UPLOADS_DIR, safeName);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Uploaded media file not found' });
      return;
    }
    const stat = fs.statSync(targetPath);
    const ext = path.extname(safeName).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.webm': 'video/webm',
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.mov': 'video/quicktime',
      '.mkv': 'video/x-matroska',
      '.3gp': 'video/3gpp',
      '.avi': 'video/x-msvideo',
      '.m4a': 'audio/mp4',
      '.mp3': 'audio/mpeg',
      '.ogg': 'audio/ogg',
      '.wav': 'audio/wav',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.avif': 'image/avif',
    };
    if (mimeMap[ext]) {
      res.setHeader('Content-Type', mimeMap[ext]);
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length, Content-Range');
    const wantsDownload = String(req.query.download || '') === '1' || String(req.query.download || '') === 'true';
    if (wantsDownload) {
      const requestedName = sanitizeHttpDispositionAsciiFilename(String(req.query.name || safeName), safeName);
      const attachmentName = requestedName
        ? (/\.[a-z0-9]{2,5}$/i.test(requestedName) ? requestedName : `${requestedName}${ext || '.mp4'}`)
        : safeName;
      res.setHeader('Content-Disposition', `attachment; filename="${attachmentName}"`);
      res.setHeader('Content-Length', String(stat.size));
      const fullStream = fs.createReadStream(targetPath);
      req.on('close', () => { try { fullStream.destroy(); } catch {} });
      fullStream.pipe(res);
      return;
    }

    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    const rangeInfo = computeBoundedByteRange(
      typeof req.headers.range === 'string' ? req.headers.range : undefined,
      stat.size,
      3 * 1024 * 1024
    );

    if (rangeInfo.hasRange && rangeInfo.unsatisfiable) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }

    if (rangeInfo.hasRange) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${rangeInfo.start}-${rangeInfo.end}/${rangeInfo.totalSize}`);
      res.setHeader('Content-Length', String(rangeInfo.chunkLength));
      const partialStream = fs.createReadStream(targetPath, { start: rangeInfo.start, end: rangeInfo.end });
      req.on('close', () => { try { partialStream.destroy(); } catch {} });
      partialStream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      partialStream.pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(stat.size));
    const stream = fs.createReadStream(targetPath);
    req.on('close', () => { try { stream.destroy(); } catch {} });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
  });

  // EXPANDED 26,000+ ORIGINAL SONGS CATALOG (Gzip-backed in RAM for <5ms pagination & instant search)
  interface ServerCatalogTrack {
    id: string;
    title: string;
    artist: string;
    genre: string;
    cover: string;
    url: string;
    duration: number;
    totalDuration: number;
    isFullSong: boolean;
    snippetStart: number;
    snippetEnd: number;
    _hay?: string;
  }

  let cachedMusicCatalog: {
    tracks: ServerCatalogTrack[];
    showcase: ServerCatalogTrack[];
    genreCounts: Record<string, number>;
  } | null = null;

  function loadExpandedMusicCatalog() {
    if (cachedMusicCatalog) return cachedMusicCatalog;
    const catalogPath = path.resolve(DATA_DIR, 'songs_catalog.json.gz');
    const tracks: ServerCatalogTrack[] = [];
    const genreCounts: Record<string, number> = {};
    try {
      if (fs.existsSync(catalogPath)) {
        const rawJson = zlib.gunzipSync(fs.readFileSync(catalogPath)).toString('utf8');
        const rows = JSON.parse(rawJson);
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (!Array.isArray(row) || row.length < 7) continue;
            const id = String(row[0] || '');
            const title = String(row[1] || '');
            const artist = String(row[2] || 'Artist');
            const genre = String(row[3] || 'bollywood');
            const cover = String(row[4] || '') || DEFAULT_AUDIO_COVER_DATA_URI;
            const url = String(row[5] || '');
            const duration = Math.max(15, Math.floor(Number(row[6] || 180)));
            const snippetStart = Math.max(0, Math.floor(Number(row[7] || 0)));
            const isFullSong = duration > 35;
            if (!id || !title || !url) continue;
            genreCounts[genre] = (genreCounts[genre] || 0) + 1;
            tracks.push({
              id,
              title,
              artist,
              genre,
              cover,
              url,
              duration,
              totalDuration: duration,
              isFullSong,
              snippetStart,
              snippetEnd: isFullSong ? duration : Math.min(duration, snippetStart + 15),
              _hay: `${title} ${artist} ${genre}`.toLowerCase()
            });
          }
        }
      }
    } catch (err) {
      console.error('Failed to load songs_catalog.json.gz:', err);
    }

    // Build balanced showcase ordering so All Songs immediately highlights trending Haryanvi, Bollywood, Hollywood, Tollywood, Punjabi & Phonk
    const buckets: Record<string, ServerCatalogTrack[]> = {
      haryanvi: [],
      bollywood: [],
      hollywood: [],
      south: [],
      punjabi: [],
      phonk: [],
      other: []
    };
    for (const t of tracks) {
      if (buckets[t.genre]) buckets[t.genre].push(t);
      else buckets.other.push(t);
    }
    // Prioritize newly fetched trending songs (> index 8900) first inside each showcase bucket
    const prioritizeFresh = (arr: ServerCatalogTrack[]) => {
      if (arr.length <= 20) return arr;
      const fresh = arr.filter((t) => t.id.startsWith('js_') || t.id.startsWith('bollywood_') || t.id.startsWith('haryanvi_') || t.id.startsWith('hollywood_') || t.id.startsWith('south_') || t.id.startsWith('it_'));
      const older = arr.filter((t) => !fresh.includes(t));
      return [...fresh.reverse().slice(0, 600), ...older, ...fresh.reverse().slice(600)];
    };
    const roundRobinOrder = ['haryanvi', 'bollywood', 'hollywood', 'south', 'punjabi', 'phonk', 'other'].map((k) =>
      prioritizeFresh(buckets[k])
    );
    const showcase: ServerCatalogTrack[] = [];
    let maxLen = 0;
    for (const b of roundRobinOrder) if (b.length > maxLen) maxLen = b.length;
    for (let i = 0; i < maxLen; i++) {
      for (const b of roundRobinOrder) {
        if (i < b.length) showcase.push(b[i]);
      }
    }

    cachedMusicCatalog = { tracks, showcase, genreCounts };
    return cachedMusicCatalog;
  }

  // Warm catalog cache non-blockingly right after server routes mount
  setTimeout(() => {
    try {
      const cat = loadExpandedMusicCatalog();
      console.log(`Music catalog ready: ${cat.tracks.length} original tracks`);
    } catch {}
  }, 500);

  const serializeCatalogTrack = (t: ServerCatalogTrack) => ({
    id: t.id,
    title: sanitizeDisplaySongTitle(t.title),
    artist: stripProviderMentions(t.artist) || t.artist,
    genre: t.genre,
    cover: t.cover,
    url: t.url,
    duration: t.duration,
    totalDuration: t.totalDuration,
    isFullSong: t.isFullSong,
    snippetStart: t.snippetStart,
    snippetEnd: t.snippetEnd
  });

  app.get('/api/music/catalog', async (req: Request, res: Response) => {
    const cat = loadExpandedMusicCatalog();
    const genre = String(req.query.genre || 'all').trim().toLowerCase();
    const artist = String(req.query.artist || '').trim();
    const q = normalizeMusicSearchQuery(String(req.query.q || '').trim());
    const offset = Math.max(0, Math.floor(Number(req.query.offset || 0) || 0));
    const limit = Math.min(250, Math.max(20, Math.floor(Number(req.query.limit || 120) || 120)));

    const sourceList = cat.showcase;
    const filtered: ServerCatalogTrack[] = [];

    for (let i = 0; i < sourceList.length; i++) {
      const track = sourceList[i];
      if (!isSingleMusicTrack(track)) continue;
      if (genre && genre !== 'all') {
        if (genre === 'hollywood') {
          if ((track.genre !== 'hollywood' && track.genre !== 'english') || !isLikelyHollywoodTrack(track)) continue;
        } else if (genre === 'phonk') {
          if (track.genre !== 'phonk' && !/phonk(?!.*phoonk)|aura\s*farming|montagem/i.test(track._hay || '')) continue;
        } else if (genre === 'sufi') {
          if (track.genre !== 'sufi' && !/bhajan|aarti|chalisa|mantra|sufi|qawwali|devotional/i.test(track._hay || '')) continue;
        } else if (track.genre !== genre) {
          continue;
        }
      }
      if (artist && !matchesArtistFilter(track, artist)) continue;
      if (q && !matchesMusicSearchQuery(track, q)) continue;
      filtered.push(track);
    }

    const slice = filtered.slice(offset, offset + limit).map(serializeCatalogTrack);
    let liveExtras: any[] = [];
    const liveSupportsGenre = ['all', 'bollywood', 'hollywood', 'haryanvi', 'punjabi', 'south', 'sufi'].includes(genre);

    // Seamless infinite federation into JioSaavn/SoundCloud/Audius when local offset runs out (1M+ catalog reach)
    if ((slice.length < limit || offset >= filtered.length) && (liveSupportsGenre || artist || q)) {
      const overflowOffset = Math.max(0, offset - filtered.length);
      const livePage = Math.max(1, Math.floor(overflowOffset / 35) + 1);
      const cacheKey = `catalog_live:${genre}:${artist.toLowerCase()}:${q}:${livePage}`;
      let fetched = getCachedResult<any[]>(cacheKey);
      if (!fetched) {
        try {
          fetched = await discoverLiveMusicCatalogPage({
            genre,
            artist: artist || undefined,
            query: q || undefined,
            page: livePage
          });
          if (fetched.length > 0) setCachedResult(cacheKey, fetched, 300_000);
        } catch {
          fetched = [];
        }
      }
      if (Array.isArray(fetched) && fetched.length > 0) {
        const seen = new Set(slice.map((s) => `${s.title.toLowerCase()}__${s.artist.toLowerCase()}`));
        liveExtras = fetched.filter((t) => {
          const k = `${String(t.title || '').toLowerCase()}__${String(t.artist || '').toLowerCase()}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      }
    }

    const combinedSlice = [...slice, ...liveExtras].slice(0, limit);
    res.json({
      tracks: combinedSlice,
      totalTracks: cat.tracks.length,
      filteredTotal: Math.max(filtered.length, offset + combinedSlice.length + (liveSupportsGenre ? 1000 : 0)),
      hasMore: offset + slice.length < filtered.length || liveExtras.length > 0 || liveSupportsGenre,
      genreCounts: cat.genreCounts
    });
  });

  interface CachedArtistProfile {
    name: string;
    trackCount: number;
    primaryGenre: string;
    cover: string;
  }
  let cachedMusifyArtists: CachedArtistProfile[] | null = null;
  function getMusifyArtistsDirectory(): CachedArtistProfile[] {
    if (cachedMusifyArtists) return cachedMusifyArtists;
    const cat = loadExpandedMusicCatalog();
    const map = new Map<string, { name: string; trackCount: number; genreFreq: Record<string, number>; cover: string }>();
    for (const t of cat.showcase) {
      const artists = splitMusifyArtistsList(t.artist);
      for (const rawName of artists) {
        if (isSpamKaraokeArtist(rawName)) continue;
        const key = rawName.toLowerCase();
        if (key.length < 2) continue;
        let entry = map.get(key);
        if (!entry) {
          entry = {
            name: rawName,
            trackCount: 0,
            genreFreq: {},
            cover: t.cover && !t.cover.startsWith('data:') ? t.cover : ''
          };
          map.set(key, entry);
        }
        entry.trackCount += 1;
        const g = (t.genre || 'bollywood').toLowerCase();
        entry.genreFreq[g] = (entry.genreFreq[g] || 0) + 1;
        if (!entry.cover && t.cover && !t.cover.startsWith('data:')) {
          entry.cover = t.cover;
        }
      }
    }
    const list: CachedArtistProfile[] = Array.from(map.values())
      .filter((e) => e.trackCount >= 2)
      .sort((a, b) => b.trackCount - a.trackCount)
      .slice(0, 600)
      .map((e) => {
        let topGenre = 'bollywood';
        let topCount = -1;
        for (const [g, count] of Object.entries(e.genreFreq)) {
          if (count > topCount) {
            topCount = count;
            topGenre = g;
          }
        }
        return {
          name: e.name,
          trackCount: e.trackCount,
          primaryGenre: topGenre,
          cover: e.cover || DEFAULT_AUDIO_COVER_DATA_URI
        };
      });
    cachedMusifyArtists = list;
    return list;
  }

  // NOVA MUSIFY ARTISTS DIRECTORY (Extracted from catalog + live search fallback for any singer worldwide)
  app.get('/api/music/artists', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const genre = String(req.query.genre || 'all').trim().toLowerCase();
    const limit = Math.min(120, Math.max(12, Math.floor(Number(req.query.limit || 60) || 60)));
    let artists = getMusifyArtistsDirectory();
    if (genre && genre !== 'all') {
      artists = artists.filter((a) => {
        if (genre === 'hollywood') return a.primaryGenre === 'hollywood' || a.primaryGenre === 'english';
        return a.primaryGenre === genre;
      });
    }
    if (q) {
      artists = artists.filter((a) => a.name.toLowerCase().includes(q));
      if (artists.length < 4 && q.length >= 2) {
        try {
          const [liveSongs, silentSongs] = await Promise.all([
            searchJioSaavnDirectSongs(q, 18, 1),
            searchSilentMusicCatalog(q, 12, { gl: genre === 'hollywood' ? 'US' : 'IN' })
          ]);
          const seenNames = new Set(artists.map((a) => a.name.toLowerCase()));
          for (const s of [...silentSongs, ...liveSongs]) {
            for (const nm of splitMusifyArtistsList(s.artist)) {
              if (isSpamKaraokeArtist(nm)) continue;
              const lk = nm.toLowerCase();
              if (!lk.includes(q) || seenNames.has(lk)) continue;
              seenNames.add(lk);
              artists.push({
                name: nm,
                trackCount: 15,
                primaryGenre: s.genre || 'bollywood',
                cover: s.cover || DEFAULT_AUDIO_COVER_DATA_URI
              });
            }
          }
        } catch {}
      }
    }
    res.json({ artists: artists.slice(0, limit), total: artists.length });
  });

  // NOVA MUSIFY PERSONALIZED FEED (Driven by selected favorite artists + live Bollywood/Hollywood charts)
  app.get('/api/music/musify-feed', async (req: Request, res: Response) => {
    const rawArtists = String(req.query.artists || '').trim();
    const favoriteArtists = rawArtists
      ? rawArtists.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 25)
      : [];
    const likedIds = String(req.query.likedIds || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const genre = String(req.query.genre || 'all').trim().toLowerCase();
    const limit = Math.min(120, Math.max(20, Math.floor(Number(req.query.limit || 72) || 72)));

    const cat = loadExpandedMusicCatalog();
    const genreFiltered = cat.showcase.filter((t) => {
      if (!genre || genre === 'all') return true;
      if (genre === 'hollywood') return t.genre === 'hollywood' || t.genre === 'english';
      return t.genre === genre;
    });

    const candidatePool: ServerCatalogTrack[] = [];
    const seenIds = new Set<string>();
    const favLower = favoriteArtists.map((a) => a.toLowerCase());

    if (favLower.length > 0) {
      for (const t of genreFiltered) {
        if (candidatePool.length >= 240) break;
        const hay = `${t.artist} ${t.title}`.toLowerCase();
        if (favLower.some((fa) => hay.includes(fa))) {
          seenIds.add(t.id);
          candidatePool.push(t);
        }
      }
    }

    for (const t of genreFiltered) {
      if (candidatePool.length >= 340) break;
      if (!seenIds.has(t.id)) {
        seenIds.add(t.id);
        candidatePool.push(t);
      }
    }

    // Pull live Bollywood/Hollywood trending hits & top favorite artist hits silently
    const liveExtras: any[] = [];
    try {
      const livePromises: Promise<any[]>[] = [];
      if (favoriteArtists.length > 0 && candidatePool.filter((t) => favLower.some((fa) => t.artist.toLowerCase().includes(fa))).length < 16) {
        livePromises.push(searchJioSaavnDirectSongs(favoriteArtists[0], 20, 1));
        livePromises.push(
          searchSilentMusicCatalog(favoriteArtists[0], 14, {
            gl: genre === 'hollywood' ? 'US' : 'IN',
            preferredGenre: genre === 'hollywood' ? 'hollywood' : undefined
          })
        );
      }
      if (genre === 'bollywood') {
        livePromises.push(fetchJioSaavnTrendingSongs('hindi', 20));
        livePromises.push(searchSilentMusicCatalog('Top Bollywood Songs 2026', 14, { gl: 'IN', preferredGenre: 'bollywood' }));
      } else if (genre === 'hollywood') {
        livePromises.push(fetchJioSaavnTrendingSongs('english', 20));
        livePromises.push(searchSilentMusicCatalog('Top Global Pop Hits English', 16, { gl: 'US', preferredGenre: 'hollywood' }));
      } else if (genre === 'all') {
        livePromises.push(fetchJioSaavnTrendingSongs('hindi', 12));
        livePromises.push(fetchJioSaavnTrendingSongs('english', 12));
        livePromises.push(searchSilentMusicCatalog('Trending Hindi Songs', 10, { gl: 'IN', preferredGenre: 'bollywood' }));
        livePromises.push(searchSilentMusicCatalog('Billboard Hot Hits English', 10, { gl: 'US', preferredGenre: 'hollywood' }));
      }
      const liveBuckets = await Promise.all(livePromises);
      for (const b of liveBuckets) {
        for (const item of b) {
          if (!isSingleMusicTrack(item)) continue;
          if (genre === 'hollywood' && !isLikelyHollywoodTrack(item)) continue;
          const cleanItem = {
            ...item,
            title: sanitizeDisplaySongTitle(item.title),
            artist: stripProviderMentions(item.artist) || item.artist
          };
          if (!seenIds.has(cleanItem.id)) {
            seenIds.add(cleanItem.id);
            liveExtras.push(cleanItem);
          }
        }
      }
    } catch {}

    const singleCandidatePool = candidatePool.filter(isSingleMusicTrack).map(serializeCatalogTrack);
    const ranked = rankMusifyTracksByArtists(
      [...liveExtras, ...singleCandidatePool],
      favoriteArtists,
      likedIds
    )
      .filter(isSingleMusicTrack)
      .slice(0, limit);

    // Guarantee clean dedicated Bollywood & Hollywood showcase slices for Nova Musify sections,
    // putting live curated single hits first and deduplicating across sources.
    const combinedPools = [...liveExtras, ...ranked, ...cat.showcase.map(serializeCatalogTrack)];
    const buildDedicatedPool = (predicate: (t: any) => boolean) => {
      const result: any[] = [];
      const seenPoolIds = new Set<string>();
      const seenPoolKeys = new Set<string>();
      for (const item of combinedPools) {
        if (!predicate(item) || !isSingleMusicTrack(item)) continue;
        const cleanTitle = sanitizeDisplaySongTitle(item.title);
        const key = `${cleanTitle.toLowerCase()}::${String(item.artist || '').split(',')[0].trim().toLowerCase()}`;
        if (seenPoolIds.has(item.id) || seenPoolKeys.has(key)) continue;
        seenPoolIds.add(item.id);
        seenPoolKeys.add(key);
        result.push({
          ...item,
          title: cleanTitle,
          artist: stripProviderMentions(item.artist) || item.artist
        });
        if (result.length >= 24) break;
      }
      return result;
    };
    const bollywoodPool = buildDedicatedPool((t) => t.genre === 'bollywood' || t.genre === 'punjabi' || t.genre === 'hindi');
    const hollywoodPool = buildDedicatedPool((t) => (t.genre === 'hollywood' || t.genre === 'english') && isLikelyHollywoodTrack(t));

    const artistMixes = favoriteArtists.slice(0, 8).map((artistName) => {
      const lower = artistName.toLowerCase();
      const mixTracks = [...liveExtras, ...singleCandidatePool]
        .filter((t) => String(t.artist || '').toLowerCase().includes(lower))
        .slice(0, 20);
      return {
        artist: artistName,
        cover: mixTracks.find((t) => t.cover && !String(t.cover).startsWith('data:'))?.cover || DEFAULT_AUDIO_COVER_DATA_URI,
        trackCount: mixTracks.length,
        tracks: mixTracks
      };
    }).filter((m) => m.tracks.length > 0);

    res.json({
      tracks: ranked,
      bollywoodTracks: bollywoodPool,
      hollywoodTracks: hollywoodPool,
      artistMixes,
      totalCatalog: cat.tracks.length
    });
  });

  // NOVA MUSIFY USER PROFILE & PLAYLISTS LIBRARY PERSISTENCE
  app.get('/api/musify/profile', (req: Request, res: Response) => {
    const uid = String(req.query.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    const profile = (db.musifyProfiles && db.musifyProfiles[uid]) || {
      favoriteArtists: [],
      likedTrackIds: [],
      likedTracks: [],
      playlists: [],
      recentlyPlayed: [],
      onboardingCompleted: false,
      updatedAt: 0
    };
    res.json({ profile });
  });

  app.post('/api/musify/profile', (req: Request, res: Response) => {
    const uid = String(req.body?.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    if (!db.musifyProfiles || Array.isArray(db.musifyProfiles)) {
      db.musifyProfiles = {};
    }
    const prev = db.musifyProfiles[uid] || {
      favoriteArtists: [],
      likedTrackIds: [],
      likedTracks: [],
      playlists: [],
      recentlyPlayed: [],
      onboardingCompleted: false,
      updatedAt: 0
    };
    const next = {
      favoriteArtists: Array.isArray(req.body?.favoriteArtists)
        ? req.body.favoriteArtists.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 40)
        : prev.favoriteArtists,
      likedTrackIds: Array.isArray(req.body?.likedTrackIds)
        ? req.body.likedTrackIds.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 500)
        : prev.likedTrackIds,
      likedTracks: Array.isArray(req.body?.likedTracks)
        ? req.body.likedTracks.slice(0, 500)
        : prev.likedTracks,
      playlists: Array.isArray(req.body?.playlists)
        ? req.body.playlists.slice(0, 40)
        : prev.playlists,
      recentlyPlayed: Array.isArray(req.body?.recentlyPlayed)
        ? req.body.recentlyPlayed.slice(0, 50)
        : prev.recentlyPlayed,
      onboardingCompleted:
        typeof req.body?.onboardingCompleted === 'boolean'
          ? req.body.onboardingCompleted
          : prev.onboardingCompleted,
      updatedAt: Date.now()
    };
    db.musifyProfiles[uid] = next;
    scheduleSaveDb(900);
    res.json({ success: true, profile: next });
  });

  // 24-HOUR PROFILE THOUGHT NOTES (Server-persisted + real-time WebSocket sync across devices)
  const buildActiveNotesMapForViewer = (viewerUid: string): Record<string, ProfileNoteRecord> => {
    db.notes = db.notes && !Array.isArray(db.notes) ? db.notes : {};
    const now = Date.now();
    const viewer = viewerUid ? db.users.find((u) => u.uid === viewerUid) : undefined;
    const active: Record<string, ProfileNoteRecord> = {};
    let pruned = false;

    for (const [noteUid, note] of Object.entries(db.notes)) {
      if (!note || !note.text || typeof note.expiresAt !== 'number' || note.expiresAt <= now) {
        delete db.notes[noteUid];
        pruned = true;
        continue;
      }
      const author = db.users.find((u) => u.uid === noteUid && !u.deleted && !u.banned && !u.deactivated);
      if (!author) continue;
      if (viewer && isBlockedBetween(viewer, author)) continue;
      if (author.isPrivate && noteUid !== viewerUid && !isUserAdmin(viewer)) {
        const follows = (author.followers || []).includes(viewerUid);
        if (!follows) continue;
      }
      active[noteUid] = note;
    }

    if (pruned) scheduleSaveDb(400);
    return active;
  };

  app.get('/api/notes', (req: Request, res: Response) => {
    const authCtx = getAuthContext(req);
    const viewerUid = !('error' in authCtx) ? authCtx.user.uid : '';
    const notes = buildActiveNotesMapForViewer(viewerUid);
    res.json({ success: true, notes });
  });

  app.post('/api/notes', (req: Request, res: Response) => {
    const bodyUid = String(req.body?.uid || '').trim();
    const authUser = requireSelfOrAdmin(req, res, bodyUid || '');
    if (!authUser) return;
    const targetUid = bodyUid || authUser.uid;
    const targetUser = db.users.find((u) => u.uid === targetUid && !u.deleted && !u.banned);
    if (!targetUser) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const rawText = String(req.body?.text || '').trim().slice(0, 60);
    const rawMood = String(req.body?.moodEmoji || '✨').trim().slice(0, 4) || '✨';
    const rawTrack = req.body?.musicTrack && typeof req.body.musicTrack === 'object' ? req.body.musicTrack : null;
    const cleanTrack =
      rawTrack && rawTrack.title && rawTrack.url
        ? {
            id: String(rawTrack.id || `note_track_${Date.now()}`).slice(0, 120),
            title: String(rawTrack.title).trim().slice(0, 80),
            artist: String(rawTrack.artist || 'Artist').trim().slice(0, 60),
            url: String(rawTrack.url).trim().slice(0, 1200),
            cover: rawTrack.cover ? String(rawTrack.cover).trim().slice(0, 1200) : undefined,
            duration:
              typeof rawTrack.duration === 'number' && Number.isFinite(rawTrack.duration)
                ? Math.max(5, Math.floor(rawTrack.duration))
                : undefined,
            isFullSong: Boolean(rawTrack.isFullSong)
          }
        : undefined;

    const noteText = rawText || (cleanTrack ? `Listening to ${cleanTrack.title}`.slice(0, 60) : '');
    if (!noteText) {
      res.status(400).json({ error: 'Note text or music track is required.' });
      return;
    }

    const rawMusicLabel = typeof req.body?.musicLabel === 'string' ? req.body.musicLabel.trim().slice(0, 64) : '';
    const resolvedLabel = rawMusicLabel || (cleanTrack ? `${cleanTrack.title} — ${cleanTrack.artist}`.slice(0, 64) : undefined);
    const now = Date.now();
    const note: ProfileNoteRecord = {
      uid: targetUid,
      text: noteText,
      moodEmoji: rawMood,
      ...(resolvedLabel ? { musicLabel: resolvedLabel } : {}),
      ...(cleanTrack ? { musicTrack: cleanTrack } : {}),
      updatedAt: now,
      expiresAt: now + 24 * 60 * 60 * 1000
    };

    db.notes = db.notes && !Array.isArray(db.notes) ? db.notes : {};
    db.notes[targetUid] = note;
    saveDb();

    for (const [connectedUid] of wsClients) {
      const cu = db.users.find((u) => u.uid === connectedUid);
      if (cu && !isBlockedBetween(cu, targetUser)) {
        pushToUser(connectedUid, { type: 'notes:updated', uid: targetUid, note });
      }
    }

    res.json({ success: true, note, notes: buildActiveNotesMapForViewer(authUser.uid) });
  });

  app.delete('/api/notes/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    const authUser = requireSelfOrAdmin(req, res, uid);
    if (!authUser) return;

    db.notes = db.notes && !Array.isArray(db.notes) ? db.notes : {};
    delete db.notes[uid];
    saveDb();

    for (const [connectedUid] of wsClients) {
      pushToUser(connectedUid, { type: 'notes:updated', uid, note: null });
    }

    res.json({ success: true, notes: buildActiveNotesMapForViewer(authUser.uid) });
  });

  // LIVE FULL-LENGTH MUSIC SEARCH (Unlimited multi-page JioSaavn Bollywood+Hollywood + SoundCloud + Audius + iTunes US/IN)
  app.get('/api/music/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const page = Math.max(1, Math.floor(Number(req.query.page || 1) || 1));
    if (!q) {
      res.json({ tracks: [], hasMore: false });
      return;
    }

    const cacheKey = `music:${q.toLowerCase()}:p${page}`;
    const cached = getCachedResult<{ tracks: any[]; hasMore: boolean }>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const seenKeys = new Set<string>();
    const tracks: any[] = [];
    const pushTrack = (item: any) => {
      if (!item || !item.title || !isSingleMusicTrack(item)) return;
      const cleanTitle = sanitizeDisplaySongTitle(String(item.title));
      const cleanArtist = stripProviderMentions(String(item.artist || '')) || String(item.artist || 'Artist');
      const key = `${cleanTitle.toLowerCase()}__${cleanArtist.toLowerCase()}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      tracks.push({ ...item, title: cleanTitle, artist: cleanArtist });
    };

    // 0. Fetch FULL live streaming library FIRST (max 40 tracks per search + multi-page support)
    //    so EVERY song users search appears immediately right at the top for Stories/Reels/Posts
    try {
      const normQ = normalizeMusicSearchQuery(q);
      const liveQuery = page === 1 ? q : `${q} ${page === 2 ? 'official song' : page === 3 ? 'remix slowed' : 'audio'}`;
      const [silentSongs, pageSongs1, pageSongs2] = await Promise.all([
        searchSilentMusicCatalog(liveQuery, 40, { gl: 'IN' }),
        searchJioSaavnDirectSongs(q, 35, page),
        page === 1 ? searchJioSaavnDirectSongs(q, 30, 2) : Promise.resolve([])
      ]);
      // Prioritize exact live streaming matches first
      const qLower = normQ.toLowerCase();
      const qTokens = qLower.split(/\s+/).filter(Boolean);
      const scoreTrackRelevance = (t: any): number => {
        const titleL = String(t.title || '').toLowerCase();
        const artistL = String(t.artist || '').toLowerCase();
        const hay = `${titleL} ${artistL}`;
        let score = 0;
        if (titleL === qLower) score += 100;
        else if (titleL.startsWith(qLower)) score += 60;
        else if (new RegExp(`\\b${qLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(titleL)) score += 45;
        else if (titleL.includes(qLower)) score += 25;
        if (qTokens.every((tok) => hay.includes(tok))) score += 20;
        if (String(t.id || '').startsWith('nm_')) score += 12;
        return score;
      };

      const livePool = [...silentSongs, ...pageSongs1, ...pageSongs2];
      livePool.sort((a, b) => scoreTrackRelevance(b) - scoreTrackRelevance(a));
      for (const normalized of livePool) {
        pushTrack(normalized);
      }
    } catch {}

    // 1. Add verified local catalog matches AFTER live hits (strictly word-boundary matched so "aura" doesn't flood "Gaurav")
    if (page === 1) {
      try {
        const normQ = normalizeMusicSearchQuery(q);
        const cat = loadExpandedMusicCatalog();
        const qWordRe = new RegExp(`\\b${normQ.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
        let addedLocal = 0;
        for (const t of cat.showcase) {
          if (addedLocal >= 25) break;
          if (qWordRe.test(`${t.title} ${t.artist}`) || (normQ.length >= 5 && matchesMusicSearchQuery(t, normQ))) {
            pushTrack(serializeCatalogTrack(t));
            addedLocal++;
          }
        }
      } catch {}
    }

    // 2. Secondary full-song catalog via saavn.sumit.co mirror if < 15 on page 1
    if (page === 1 && tracks.length < 15) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        const saavnUrl = `https://saavn.sumit.co/api/search/songs?query=${encodeURIComponent(q)}&limit=30`;
        const apiRes = await fetch(saavnUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
            Accept: 'application/json'
          }
        });
        clearTimeout(timeoutId);

        if (apiRes.ok) {
          const data: any = await apiRes.json();
          const results = Array.isArray(data?.data?.results) ? data.data.results : [];
          for (const item of results) {
            const normalized = normalizeSaavnSongResult(item);
            if (!normalized) continue;
            const key = `${normalized.title.toLowerCase()}__${normalized.artist.toLowerCase()}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);
            tracks.push(normalized);
          }
        }
      } catch {}
    }

    // 3. Tertiary full-song backups: SoundCloud & Audius (>= 60s full Hollywood/Global tracks)
    if (tracks.length < 12) {
      try {
        const [scList, audiusList] = await Promise.all([
          searchSoundCloudFullTracks(q, 10),
          searchAudiusFullTracks(q, 10)
        ]);
        for (const sc of scList) {
          const key = `${sc.title.toLowerCase()}__${sc.artist.toLowerCase()}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          const dur = sc.durationSeconds;
          const genre = detectMusicGenre('', sc.title, sc.artist);
          tracks.push({
            id: `sc_${genre}_${Buffer.from(sc.title).toString('base64url').slice(0, 14)}`,
            title: sc.title,
            artist: sc.artist,
            genre,
            cover: sc.cover,
            url: sc.streamUrl,
            duration: dur,
            totalDuration: dur,
            isFullSong: true,
            snippetStart: Math.min(25, Math.floor(dur * 0.2)),
            snippetEnd: dur
          });
        }
        for (const au of audiusList) {
          const key = `${au.title.toLowerCase()}__${au.artist.toLowerCase()}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          const dur = au.durationSeconds;
          const genre = detectMusicGenre('', au.title, au.artist);
          tracks.push({
            id: `audius_${genre}_${Buffer.from(au.title).toString('base64url').slice(0, 14)}`,
            title: au.title,
            artist: au.artist,
            genre,
            cover: au.cover,
            url: au.streamUrl,
            duration: dur,
            totalDuration: dur,
            isFullSong: true,
            snippetStart: Math.min(25, Math.floor(dur * 0.2)),
            snippetEnd: dur
          });
        }
      } catch {}
    }

    // 4. Global fallback: iTunes US + IN catalog if full-length sources returned < 8 matches
    if (tracks.length < 8) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        const [usRes, inRes] = await Promise.all([
          fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=US&media=music&entity=song&limit=25`, { signal: controller.signal }).catch(() => null),
          fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=IN&media=music&entity=song&limit=25`, { signal: controller.signal }).catch(() => null)
        ]);
        clearTimeout(timeoutId);

        for (const apiRes of [usRes, inRes]) {
          if (!apiRes || !apiRes.ok) continue;
          const data: any = await apiRes.json();
          for (const item of (data.results || [])) {
            if (!item?.previewUrl || !item?.trackName) continue;
            const title = String(item.trackName);
            const artist = String(item.artistName || 'Artist');
            const key = `${title.toLowerCase()}__${artist.toLowerCase()}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            const genre = detectMusicGenre(
              String(item.primaryGenreName || ''),
              title,
              artist
            );

            tracks.push({
              id: `itunes_${item.trackId}`,
              title,
              artist,
              genre,
              cover: String(item.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
              url: String(item.previewUrl),
              duration: 30,
              totalDuration: 30,
              isFullSong: false,
              snippetStart: 0,
              snippetEnd: 15
            });
          }
        }
      } catch {}
    }

    const payload = { tracks, hasMore: tracks.length >= 20 };
    if (tracks.length > 0) {
      setCachedResult(cacheKey, payload, 120000);
    }
    res.json(payload);
  });

  // STORIES ENDPOINTS
  app.get('/api/stories', (req: Request, res: Response) => {
    const authCtx = getAuthContext(req);
    const viewer = !('error' in authCtx) ? authCtx.user : undefined;
    const viewerUid = viewer?.uid || '';
    const viewerFollowing = viewer ? (viewer.following || []) : [];

    const now = Date.now();
    const activeStories = db.stories
      .filter(s => {
        if (now - s.createdAt > 24 * 60 * 60 * 1000) return false;
        const author = db.users.find(u => u.uid === s.authorId);
        if (!author || author.deleted || author.deactivated || author.banned) return false;
        if (viewer && isBlockedBetween(viewer, author)) return false;

        if (s.authorId === viewerUid) return true;
        if (s.audience === 'public') return true;
        return viewerFollowing.includes(s.authorId);
      })
      .map(s => maskContentPrivacy(s, viewerUid, { hideViewCountsForNonOwner: true }));

    res.json({ stories: activeStories });
  });

  app.post('/api/stories', async (req: Request, res: Response) => {
    const { authorId, mediaUrl, isVideo, filter, captionEffect, mediaEdit, audience, caption, song, songSegments, durationSec } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(authorId || '').trim());
    if (!authUser) return;
    const resolvedAuthorId = String(authorId || authUser.uid).trim();
    const author = db.users.find(u => u.uid === resolvedAuthorId && !u.deleted && !u.banned);
    if (!author) {
      res.status(404).json({ error: 'Author account does not exist or has been removed.' });
      return;
    }

    const normalizedSegments = normalizeSongTimelineSegmentsPayload(songSegments, 1800);
    const normalizedSong = normalizeAttachedSongPayload(song, Number(durationSec) || undefined) || (normalizedSegments[0]?.song ?? null);
    const segMaxEnd = getSongSegmentsMaxEndSec(normalizedSegments);
    const parsedDurationSec = normalizedSegments.length > 0
      ? Math.max(Number(durationSec) || 0, segMaxEnd || 0)
      : normalizedSong
      ? normalizedSong.isFullSong
        ? normalizedSong.totalDuration
        : normalizedSong.duration
      : Number(durationSec) || undefined;
    const normalizedEdit = normalizeMediaEditConfig(mediaEdit);
    const persistedMediaUrl = await persistAndNormalizeMediaUri(String(mediaUrl || ''), 'story', !!isVideo);
    const resolvedStoryIsVideo = IMAGE_FILE_EXTS.has(path.extname(persistedMediaUrl.split('?')[0]).toLowerCase())
      ? false
      : !!isVideo;
    const newStory: StoryRecord = {
      id: 'story_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      authorId: resolvedAuthorId,
      authorName: author.fullName,
      authorUsername: author.username,
      authorAvatar: author.avatar || DEFAULT_HUMAN_AVATAR,
      mediaUrl: persistedMediaUrl,
      isVideo: resolvedStoryIsVideo,
      filter: filter || 'none',
      captionEffect: captionEffect || 'classic',
      ...(normalizedEdit ? { mediaEdit: normalizedEdit } : {}),
      audience: audience === 'followers' ? 'followers' : 'public',
      caption: caption ? String(caption).trim() : undefined,
      song: normalizedSong,
      ...(normalizedSegments.length > 0 ? { songSegments: normalizedSegments } : {}),
      ...(parsedDurationSec ? { durationSec: Math.min(1800, Math.max(5, Math.round(parsedDurationSec))) } : {}),
      createdAt: Date.now()
    };

    db.stories.push(newStory);
    saveDb();

    res.json({ success: true, story: newStory });
  });

  // EDIT STORY (Caption, Audience, Filter & Media Studio Edits)
  app.put('/api/stories/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { caption, audience, filter, captionEffect, mediaEdit, songSegments } = req.body;
    const story = db.stories.find(s => s.id === id);
    if (!story) {
      res.status(404).json({ error: 'Story not found' });
      return;
    }

    if (story.authorId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only edit your own stories' });
      return;
    }

    if (caption !== undefined) story.caption = String(caption).trim();
    if (audience !== undefined) story.audience = audience === 'followers' ? 'followers' : 'public';
    if (filter !== undefined) story.filter = String(filter || 'none');
    if (captionEffect !== undefined) story.captionEffect = String(captionEffect || 'classic');
    if (mediaEdit !== undefined) story.mediaEdit = normalizeMediaEditConfig(mediaEdit);
    if (songSegments !== undefined) {
      const normalizedSegs = normalizeSongTimelineSegmentsPayload(songSegments, 1800);
      story.songSegments = normalizedSegs.length > 0 ? normalizedSegs : null;
      if (normalizedSegs.length > 0 && !story.song) story.song = normalizedSegs[0].song;
    }
    saveDb();

    res.json({ success: true, story });
  });

  app.delete('/api/stories/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const story = db.stories.find(s => s.id === id);
    if (!story) {
      res.status(404).json({ error: 'Story not found' });
      return;
    }

    if (story.authorId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only delete your own stories' });
      return;
    }

    db.stories = db.stories.filter(s => s.id !== id);
    saveDb();

    res.json({ success: true, message: 'Story removed successfully.' });
  });

  // RECORD STORY VIEW & GET STORY VIEWERS (Tracks who viewed, how many times, and duration in seconds)
  app.post('/api/stories/:id/view', (req: Request, res: Response) => {
    const { id } = req.params;
    const { viewerId, viewerName, viewerUsername, viewerAvatar, durationSeconds } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(viewerId || '').trim());
    if (!authUser) return;
    const resolvedViewerId = String(viewerId || authUser.uid).trim();
    const story = db.stories.find(s => s.id === id);
    if (!story) {
      res.status(404).json({ error: 'Story not found' });
      return;
    }

    const updated = upsertContentViewerRecord(
      story.viewers,
      { viewerId: resolvedViewerId, viewerName: viewerName || authUser.fullName, viewerUsername: viewerUsername || authUser.username, viewerAvatar: viewerAvatar || authUser.avatar, durationSeconds, defaultAvatar: DEFAULT_HUMAN_AVATAR },
      story.authorId,
      { defaultDuration: 5 }
    );
    story.viewers = updated.viewers;
    if (updated.changed) scheduleSaveDb();

    const isStoryOwner = canViewViewerIdentities(story.authorId, resolvedViewerId);
    res.json({
      success: true,
      viewersCount: isStoryOwner ? story.viewers.length : undefined,
      totalViewsCount: isStoryOwner ? story.viewers.reduce((sum, v) => sum + (v.viewCount || 1), 0) : undefined,
      downloadsCount: (story.downloads || []).length,
      viewers: isStoryOwner ? story.viewers : [],
      downloads: canViewDownloadsList(story.authorId, resolvedViewerId) ? (story.downloads || []) : []
    });
  });

  // STORY QUICK REACTION (Saves viewer reaction emoji on story & updates realtime)
  app.post('/api/stories/:id/react', (req: Request, res: Response) => {
    const { id } = req.params;
    const { uid, fullName, username, avatar, emoji } = req.body || {};
    const authUser = requireSelfOrAdmin(req, res, String(uid || '').trim());
    if (!authUser) return;
    const story = db.stories.find(s => s.id === id);
    if (!story) {
      res.status(404).json({ error: 'Story not found' });
      return;
    }
    const cleanUid = String(uid || authUser.uid).trim();
    const cleanEmoji = String(emoji || '').trim();
    if (!cleanUid || !cleanEmoji) {
      res.status(400).json({ error: 'uid and emoji are required' });
      return;
    }

    const updated = upsertStoryReaction(story.reactions, {
      uid: cleanUid,
      fullName: String(fullName || authUser.fullName || 'NOVA Member'),
      username: String(username || authUser.username || 'member'),
      avatar: String(avatar || authUser.avatar || DEFAULT_HUMAN_AVATAR),
      emoji: cleanEmoji
    });
    story.reactions = updated.reactions;
    scheduleSaveDb();

    if (story.authorId && story.authorId !== cleanUid) {
      pushToUser(story.authorId, {
        type: 'story:reacted',
        storyId: story.id,
        reaction: updated.userReaction
      });
    }

    res.json({
      success: true,
      story: maskContentPrivacy(story, cleanUid, { hideViewCountsForNonOwner: true }),
      reactions: story.reactions,
      userReaction: updated.userReaction
    });
  });

  // RECORD POST VIEW & GET POST VIEWERS (Tracks who viewed post, view count, and duration)
  app.post('/api/posts/:id/view', (req: Request, res: Response) => {
    const { id } = req.params;
    const { viewerId, viewerName, viewerUsername, viewerAvatar, durationSeconds } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(viewerId || '').trim());
    if (!authUser) return;
    const resolvedViewerId = String(viewerId || authUser.uid).trim();
    const post = db.posts.find(p => p.id === id);
    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    const updated = upsertContentViewerRecord(
      post.viewers,
      { viewerId: resolvedViewerId, viewerName: viewerName || authUser.fullName, viewerUsername: viewerUsername || authUser.username, viewerAvatar: viewerAvatar || authUser.avatar, durationSeconds, defaultAvatar: DEFAULT_HUMAN_AVATAR },
      post.authorId,
      { defaultDuration: 4 }
    );
    post.viewers = updated.viewers;
    if (updated.changed) scheduleSaveDb();

    res.json({
      success: true,
      viewersCount: post.viewers.length,
      totalViewsCount: post.viewers.reduce((sum, v) => sum + (v.viewCount || 1), 0),
      viewers: canViewViewerIdentities(post.authorId, resolvedViewerId) ? post.viewers : []
    });
  });

  // RECORD STORY DOWNLOAD (Who saved/downloaded this story)
  app.post('/api/stories/:id/download', (req: Request, res: Response) => {
    const { id } = req.params;
    const { uid, fullName, username, avatar } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || '').trim());
    if (!authUser) return;
    const resolvedUid = String(uid || authUser.uid).trim();
    const story = db.stories.find(s => s.id === id);
    if (!story) {
      res.status(404).json({ error: 'Story not found' });
      return;
    }

    story.downloads = story.downloads || [];
    if (resolvedUid && !story.downloads.some(d => d.uid === resolvedUid)) {
      story.downloads.push({
        uid: resolvedUid,
        fullName: fullName || authUser.fullName || 'NOVA Member',
        username: username || authUser.username || 'member',
        avatar: avatar || authUser.avatar || DEFAULT_HUMAN_AVATAR,
        downloadedAt: Date.now()
      });
      saveDb();
    }

    res.json({
      success: true,
      downloadsCount: story.downloads.length,
      downloads: canViewDownloadsList(story.authorId, resolvedUid) ? story.downloads : []
    });
  });

  // MESSAGES ENDPOINTS
  app.get('/api/messages', (req: Request, res: Response) => {
    const authUser = requireAuth(req, res);
    if (!authUser) return;

    const user1 = String(req.query.user1 || '');
    const user2 = String(req.query.user2 || '');
    if (!user1 || !user2) {
      res.status(400).json({ error: 'user1 and user2 query parameters are required' });
      return;
    }

    const callerIsAdmin = isUserAdmin(authUser);
    if (authUser.uid !== user1 && authUser.uid !== user2 && !callerIsAdmin) {
      res.status(403).json({ error: 'Forbidden: You can only read your own conversations.' });
      return;
    }

    const u1 = db.users.find(u => u.uid === user1);
    const isAdminInspection = req.query.isAdmin === 'true' && callerIsAdmin;
    const clearedAt = u1?.clearedChats?.[user2];
    const autoDeleteDays = u1?.chatHistoryControl?.autoDeleteDays || 0;
    const now = Date.now();

    const chatId = [user1, user2].sort().join('_');
    let markedRead = false;
    const newlyReadIds: string[] = [];
    const readAtNow = Date.now();

    const msgs = db.messages
      .filter(m => m.chatId === chatId)
      .filter(m =>
        isAdminInspection
          ? true
          : !isMessageHiddenByHistoryControl({
              deletedFor: m.deletedFor,
              uid: user1,
              clearedAt,
              autoDeleteDays,
              timestamp: m.timestamp,
              now
            })
      )
      .map(m => {
        if (m.receiverId === user1 && authUser.uid === user1) {
          if (!m.deliveredAt) {
            m.deliveredAt = readAtNow;
          }
          if (req.query.peek !== 'true') {
            m.readBy = m.readBy || [];
            if (!m.readBy.includes(user1)) {
              m.readBy.push(user1);
              m.readAt = m.readAt || readAtNow;
              newlyReadIds.push(m.id);
              markedRead = true;
            }
          }
        }
        if (m.deleted) {
          if (isAdminInspection) {
            return {
              ...m,
              text: m.originalText || m.text,
              mediaUrl: m.originalMediaUrl || m.mediaUrl,
              audioUrl: m.originalAudioUrl || m.audioUrl,
              sticker: m.originalSticker || m.sticker,
              deletedByUser: true
            };
          }
          return {
            ...m,
            text: '🚫 This message was deleted',
            mediaUrl: undefined,
            audioUrl: undefined,
            sticker: undefined,
            messageType: 'text' as const
          };
        }
        return m;
      });

    if (markedRead) {
      scheduleSaveDb();
      if (newlyReadIds.length > 0) {
        pushToUser(user2, {
          type: 'messages:read',
          chatId,
          readerUid: user1,
          readAt: readAtNow,
          messageIds: newlyReadIds
        });
      }
    }

    const paginated = applyOptionalPagination(msgs, req);
    res.json({
      messages: paginated.items,
      ...(paginated.paginated ? { pagination: paginated.paginated } : {})
    });
  });

  app.post('/api/messages/read', (req: Request, res: Response) => {
    const { uid, otherUid } = req.body;
    if (!uid || !otherUid) {
      res.status(400).json({ error: 'uid and otherUid are required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, String(uid).trim())) return;
    const chatId = [uid, otherUid].sort().join('_');
    const readAtNow = Date.now();
    const newlyReadIds: string[] = [];
    let changed = false;
    db.messages.forEach(m => {
      if (m.chatId === chatId && m.receiverId === uid) {
        m.readBy = m.readBy || [];
        if (!m.deliveredAt) m.deliveredAt = readAtNow;
        if (!m.readBy.includes(uid)) {
          m.readBy.push(uid);
          m.readAt = m.readAt || readAtNow;
          newlyReadIds.push(m.id);
          changed = true;
        }
      }
    });
    if (changed) {
      scheduleSaveDb();
      pushToUser(otherUid, {
        type: 'messages:read',
        chatId,
        readerUid: uid,
        readAt: readAtNow,
        messageIds: newlyReadIds
      });
    }
    res.json({ success: true, readAt: readAtNow, messageIds: newlyReadIds });
  });

  app.post('/api/messages', (req: Request, res: Response) => {
    const { senderId, receiverId, text, mediaUrl, isVideo, audioUrl, sharedContent, messageType, sticker } = req.body;
    if (!senderId || !receiverId) {
      res.status(400).json({ error: 'Sender and receiver are required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, String(senderId).trim())) return;

    if ((db.purgedUids || []).includes(senderId) || (db.purgedUids || []).includes(receiverId)) {
      res.status(404).json({ error: 'Recipient or sender account no longer exists.' });
      return;
    }

    const sender = db.users.find(u => u.uid === senderId && !u.deleted && !u.banned);
    const receiver = db.users.find(u => u.uid === receiverId && !u.deleted && !u.banned);

    if (!sender) {
      res.status(403).json({ error: 'Your account is not active on the server. Please re-sign in.' });
      return;
    }
    if (!receiver) {
      res.status(404).json({ error: 'Recipient user was not found or is inactive.' });
      return;
    }
    if (isBlockedBetween(sender, receiver)) {
      res.status(403).json({ error: 'Messaging is unavailable because one of you has blocked the other.' });
      return;
    }

    // Enforce Public vs Private account messaging rule:
    // Private accounts require mutual follow (sender follows receiver AND receiver follows sender back).
    const msgPermission = canMessageUser(sender, receiver);
    if (!msgPermission.allowed) {
      res.status(403).json({
        error:
          msgPermission.reason === 'request_pending'
            ? `Private account: Wait for @${receiver.username} to accept your follow request and follow you back before messaging.`
            : msgPermission.reason === 'follow_back_required'
            ? `Private account: You follow @${receiver.username}, wait for them to follow you back before you can send messages.`
            : `Private account: Mutual follow required — follow @${receiver.username} and wait for them to follow you back to message.`,
        requiresFollow: true,
        reason: msgPermission.reason
      });
      return;
    }

    const chatId = [senderId, receiverId].sort().join('_');
    const resolvedMessageType =
      messageType ||
      (sticker ? 'sticker' : audioUrl ? 'audio' : mediaUrl ? 'media' : sharedContent ? 'shared' : 'text');
    const nowTs = Date.now();
    const isReceiverConnected = (wsClients.get(receiverId)?.size || 0) > 0;
    const newMsg: MessageRecord = {
      id: 'msg_' + nowTs + '_' + Math.random().toString(36).substring(2, 6),
      chatId,
      senderId,
      senderName: sender.fullName,
      senderUsername: sender.username,
      senderAvatar: sender.avatar || DEFAULT_HUMAN_AVATAR,
      receiverId,
      text: String(text || '').trim(),
      mediaUrl: mediaUrl || undefined,
      isVideo: !!isVideo,
      audioUrl: audioUrl || undefined,
      messageType: resolvedMessageType,
      ...(sticker ? { sticker } : {}),
      ...(sharedContent ? { sharedContent } : {}),
      readBy: [senderId],
      ...(isReceiverConnected ? { deliveredAt: nowTs } : {}),
      timestamp: nowTs
    };

    sender.lastActive = nowTs;
    db.messages.push(newMsg);
    scheduleSaveDb(40);

    // Instant real-time delivery over WebSocket to both devices
    pushToUser(receiverId, { type: 'message:new', message: newMsg });
    pushToUser(senderId, { type: 'message:new', message: newMsg });

    res.json({ success: true, message: newMsg });
  });

  app.post('/api/messages/:id/react', (req: Request, res: Response) => {
    const { id } = req.params;
    const uid = String(req.body?.uid || '').trim();
    const emoji = String(req.body?.emoji || '').trim();
    if (!uid || !emoji) {
      res.status(400).json({ error: 'uid and emoji are required' });
      return;
    }
    const authUser = requireSelfOrAdmin(req, res, uid);
    if (!authUser) return;
    const msg = db.messages.find(m => m.id === id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (msg.senderId !== uid && msg.receiverId !== uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only react to messages in your conversations' });
      return;
    }
    msg.reactions = msg.reactions || [];
    const existingIdx = msg.reactions.findIndex(r => r.uid === uid);
    if (existingIdx >= 0) {
      if (msg.reactions[existingIdx].emoji === emoji) {
        msg.reactions.splice(existingIdx, 1);
      } else {
        msg.reactions[existingIdx].emoji = emoji;
      }
    } else {
      msg.reactions.push({ uid, emoji });
    }
    scheduleSaveDb(80);
    const payload = {
      type: 'message:reaction',
      messageId: id,
      chatId: msg.chatId,
      reactions: msg.reactions
    };
    pushToUser(msg.senderId, payload);
    pushToUser(msg.receiverId, payload);
    res.json({ success: true, reactions: msg.reactions });
  });

  // DELETE FOR EVERYONE
  app.post('/api/messages/:id/delete-everyone', (req: Request, res: Response) => {
    const { id } = req.params;
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { senderId, removeForSender } = req.body;
    const msg = db.messages.find(m => m.id === id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    if (msg.senderId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only delete your own sent messages for everyone' });
      return;
    }
    const effectiveActorId = String(senderId || authUser.uid).trim();

    msg.deleted = true;
    msg.deletedByUser = true;
    msg.deletedAt = Date.now();
    if (!msg.originalText) msg.originalText = msg.text;
    if (msg.mediaUrl && !msg.originalMediaUrl) msg.originalMediaUrl = msg.mediaUrl;
    if (msg.audioUrl && !msg.originalAudioUrl) msg.originalAudioUrl = msg.audioUrl;
    if (msg.sticker && !msg.originalSticker) msg.originalSticker = msg.sticker;
    msg.text = '🚫 This message was deleted';
    msg.mediaUrl = undefined;
    msg.audioUrl = undefined;
    msg.sticker = undefined;
    msg.messageType = 'text';
    msg.isVideo = false;
    if (removeForSender) {
      msg.deletedFor = msg.deletedFor || [];
      if (!msg.deletedFor.includes(effectiveActorId)) {
        msg.deletedFor.push(effectiveActorId);
      }
    }
    saveDb();

    const deletedPayload = {
      type: 'message:deleted',
      messageId: id,
      chatId: msg.chatId,
      removedForUids: removeForSender ? [effectiveActorId] : []
    };
    pushToUser(msg.senderId, deletedPayload);
    pushToUser(msg.receiverId, deletedPayload);

    res.json({ success: true, message: msg });
  });

  // DELETE FOR ME
  app.post('/api/messages/:id/delete-me', (req: Request, res: Response) => {
    const { id } = req.params;
    const { uid } = req.body;
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    const authUser = requireSelfOrAdmin(req, res, String(uid).trim());
    if (!authUser) return;
    const msg = db.messages.find(m => m.id === id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (msg.senderId !== uid && msg.receiverId !== uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only remove messages from your own conversations' });
      return;
    }

    msg.deletedFor = msg.deletedFor || [];
    if (!msg.deletedFor.includes(uid)) {
      msg.deletedFor.push(uid);
    }
    saveDb();

    res.json({ success: true });
  });

  // CLEAR CHAT (Supports clearing for user AND optional unsend all own messages for everyone)
  app.post('/api/messages/clear', (req: Request, res: Response) => {
    const uid = String(req.body?.uid || '').trim();
    const otherUid = String(req.body?.otherUid || '').trim();
    const unsendMine = Boolean(req.body?.unsendMine);
    if (!uid || !otherUid) {
      res.status(400).json({ error: 'uid and otherUid are required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    const chatId = [uid, otherUid].sort().join('_');
    const now = Date.now();
    const user = db.users.find(u => u.uid === uid);
    if (user) {
      user.clearedChats = user.clearedChats || {};
      user.clearedChats[otherUid] = now;
    }

    db.messages.forEach(m => {
      if (m.chatId === chatId) {
        m.deletedFor = m.deletedFor || [];
        if (!m.deletedFor.includes(uid)) {
          m.deletedFor.push(uid);
        }
        if (unsendMine && m.senderId === uid && !m.deleted) {
          m.deleted = true;
          m.deletedByUser = true;
          m.deletedAt = now;
          if (!m.originalText) m.originalText = m.text;
          if (m.mediaUrl && !m.originalMediaUrl) m.originalMediaUrl = m.mediaUrl;
          if (m.audioUrl && !m.originalAudioUrl) m.originalAudioUrl = m.audioUrl;
          if (m.sticker && !m.originalSticker) m.originalSticker = m.sticker;
          m.text = '🚫 This message was deleted';
          m.mediaUrl = undefined;
          m.audioUrl = undefined;
          m.sticker = undefined;
          m.messageType = 'text';
          m.isVideo = false;
          pushToUser(otherUid, { type: 'message:deleted', messageId: m.id, chatId: m.chatId });
        }
      }
    });
    saveDb();

    res.json({ success: true });
  });

  // CLEAR ALL CHAT HISTORY FOR USER
  app.post('/api/messages/clear-all', (req: Request, res: Response) => {
    const uid = String(req.body?.uid || '').trim();
    const unsendMine = Boolean(req.body?.unsendMine);
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    const user = db.users.find(u => u.uid === uid);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const now = Date.now();
    user.clearedChats = user.clearedChats || {};
    (user.following || []).forEach(pid => { user.clearedChats![pid] = now; });
    (user.followers || []).forEach(pid => { user.clearedChats![pid] = now; });

    let clearedCount = 0;
    db.messages.forEach(m => {
      if (m.senderId !== uid && m.receiverId !== uid) return;
      const partnerId = m.senderId === uid ? m.receiverId : m.senderId;
      user.clearedChats![partnerId] = now;
      m.deletedFor = m.deletedFor || [];
      if (!m.deletedFor.includes(uid)) {
        m.deletedFor.push(uid);
        clearedCount++;
      }
      if (unsendMine && m.senderId === uid && !m.deleted) {
        m.deleted = true;
        m.deletedByUser = true;
        m.deletedAt = now;
        if (!m.originalText) m.originalText = m.text;
        if (m.mediaUrl && !m.originalMediaUrl) m.originalMediaUrl = m.mediaUrl;
        if (m.audioUrl && !m.originalAudioUrl) m.originalAudioUrl = m.audioUrl;
        if (m.sticker && !m.originalSticker) m.originalSticker = m.sticker;
        m.text = '🚫 This message was deleted';
        m.mediaUrl = undefined;
        m.audioUrl = undefined;
        m.sticker = undefined;
        m.messageType = 'text';
        m.isVideo = false;
        pushToUser(partnerId, { type: 'message:deleted', messageId: m.id, chatId: m.chatId });
      }
    });
    saveDb();
    res.json({ success: true, clearedCount });
  });

  // CHAT HISTORY CONTROL SETTINGS (Save History toggle + Auto-Delete timer)
  app.post('/api/users/:uid/chat-history-settings', (req: Request, res: Response) => {
    const { uid } = req.params;
    if (!requireSelfOrAdmin(req, res, String(uid || '').trim())) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const rawDays = Number(req.body?.autoDeleteDays ?? user.chatHistoryControl?.autoDeleteDays ?? 0);
    const autoDeleteDays: 0 | 1 | 7 | 30 =
      rawDays === 1 ? 1 : rawDays === 7 ? 7 : rawDays === 30 ? 30 : 0;
    const saveHistory = req.body?.saveHistory !== undefined
      ? Boolean(req.body.saveHistory)
      : (user.chatHistoryControl?.saveHistory ?? true);

    user.chatHistoryControl = { saveHistory, autoDeleteDays };
    saveDb();
    res.json({ success: true, user: sanitizeUser(user, true) });
  });

  // SELECTIVE CHAT LOGS DELETION (Selected individual messages and/or selected conversation logs)
  app.post('/api/messages/delete-logs', (req: Request, res: Response) => {
    const uid = String(req.body?.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    const messageIdSet = new Set<string>(
      Array.isArray(req.body?.messageIds) ? req.body.messageIds.map((id: any) => String(id || '').trim()).filter(Boolean) : []
    );
    const chatWithList: string[] = Array.isArray(req.body?.chatWithUids)
      ? req.body.chatWithUids.map((other: any) => String(other || '').trim()).filter(Boolean)
      : [];
    const targetChatIds = new Set<string>(
      chatWithList.map((other) => [uid, other].sort().join('_'))
    );

    const now = Date.now();
    const user = db.users.find(u => u.uid === uid);
    if (user && chatWithList.length > 0) {
      user.clearedChats = user.clearedChats || {};
      chatWithList.forEach(other => {
        user.clearedChats![other] = now;
      });
    }

    let deletedCount = 0;
    for (const m of db.messages) {
      const belongsToUser = m.senderId === uid || m.receiverId === uid;
      if (!belongsToUser) continue;
      if (messageIdSet.has(m.id) || targetChatIds.has(m.chatId)) {
        m.deletedFor = m.deletedFor || [];
        if (!m.deletedFor.includes(uid)) {
          m.deletedFor.push(uid);
          deletedCount++;
        }
      }
    }
    saveDb();
    res.json({ success: true, deletedCount: Math.max(deletedCount, chatWithList.length) });
  });

  // WEBRTC CALL SIGNALING (Online ringing status + automatic DM call history notifications)
  const activeCallMeta = new Map<string, {
    callerId: string;
    receiverId: string;
    callType: 'voice' | 'video';
    answeredAt?: number;
    endedLogged?: boolean;
    createdAt: number;
  }>();

  let cachedDynamicTurn: { servers: Array<Record<string, any>>; expiresAt: number } | null = null;

  app.get('/api/calls/turn-credentials', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const authUser = requireAuth(req, res);
    if (!authUser) return;

    const fallbackStunServers = [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun2.l.google.com:19302' }
    ];

    const hasRelayUrl = (list: Array<Record<string, any>>): boolean =>
      list.some((item) => {
        const urls = Array.isArray(item?.urls)
          ? item.urls
          : typeof item?.urls === 'string'
            ? [item.urls]
            : [];
        return urls.some((u) => /^turns?:/i.test(String(u || '').trim()));
      });

    const rawUrls = (process.env.TURN_URLS || '')
      .split(/[\s,]+/)
      .map((u) => u.trim())
      .filter((u) => /^(turns?|stuns?):/i.test(u));

    if (rawUrls.length > 0) {
      const ttl = Math.max(60, Math.min(86400, Number(process.env.TURN_TTL_SECONDS) || 3600));
      const sharedSecret = (process.env.TURN_SHARED_SECRET || '').trim();
      if (sharedSecret) {
        const expiresAt = Math.floor(Date.now() / 1000) + ttl;
        const username = `${expiresAt}:${authUser.uid || 'nova-peer'}`;
        const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
        const servers = [...fallbackStunServers, { urls: rawUrls, username, credential }];
        res.setHeader('X-Nova-Relay-Configured', hasRelayUrl(servers) ? 'true' : 'false');
        res.json(servers);
        return;
      }

      const staticUser = (process.env.TURN_USERNAME || '').trim();
      const staticPass = (process.env.TURN_CREDENTIAL || '').trim();
      const servers =
        staticUser && staticPass
          ? [...fallbackStunServers, { urls: rawUrls, username: staticUser, credential: staticPass }]
          : [...fallbackStunServers, { urls: rawUrls }];
      res.setHeader('X-Nova-Relay-Configured', hasRelayUrl(servers) ? 'true' : 'false');
      res.json(servers);
      return;
    }

    const now = Date.now();
    if (cachedDynamicTurn && cachedDynamicTurn.expiresAt > now) {
      res.setHeader('X-Nova-Relay-Configured', hasRelayUrl(cachedDynamicTurn.servers) ? 'true' : 'false');
      res.json(cachedDynamicTurn.servers);
      return;
    }

    // Optional Cloudflare Realtime TURN (UDP/TCP/TLS 443 relay across global PoPs incl. India)
    const cfKeyId = (process.env.CLOUDFLARE_TURN_KEY_ID || '').trim();
    const cfApiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
    if (cfKeyId && cfApiToken) {
      try {
        const ttl = Math.max(60, Math.min(86400, Number(process.env.TURN_TTL_SECONDS) || 3600));
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const cfRes = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfApiToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ ttl }),
            signal: controller.signal
          }
        ).finally(() => clearTimeout(timer));

        if (cfRes.ok) {
          const payload: any = await cfRes.json();
          const iceList = Array.isArray(payload?.iceServers)
            ? payload.iceServers
            : payload?.iceServers && typeof payload.iceServers === 'object'
              ? [payload.iceServers]
              : [];
          if (iceList.length > 0) {
            const merged = [...fallbackStunServers, ...iceList];
            cachedDynamicTurn = {
              servers: merged,
              expiresAt: now + Math.max(60, Math.min(600, Math.floor(ttl / 2))) * 1000
            };
            res.setHeader('X-Nova-Relay-Configured', hasRelayUrl(merged) ? 'true' : 'false');
            res.json(merged);
            return;
          }
        }
      } catch {}
    }

    // Optional Metered.ca dynamic TURN / Open Relay
    const meteredDomain = (process.env.METERED_TURN_DOMAIN || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    const meteredApiKey = (process.env.METERED_TURN_API_KEY || '').trim();
    if (meteredDomain && meteredApiKey && /^[a-z0-9.-]+$/i.test(meteredDomain)) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const meteredRes = await fetch(
          `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
          { signal: controller.signal }
        ).finally(() => clearTimeout(timer));

        if (meteredRes.ok) {
          const payload: any = await meteredRes.json();
          if (Array.isArray(payload) && payload.length > 0) {
            const merged = [...fallbackStunServers, ...payload];
            cachedDynamicTurn = {
              servers: merged,
              expiresAt: now + 5 * 60 * 1000
            };
            res.setHeader('X-Nova-Relay-Configured', hasRelayUrl(merged) ? 'true' : 'false');
            res.json(merged);
            return;
          }
        }
      } catch {}
    }

    res.setHeader('X-Nova-Relay-Configured', 'false');
    res.json(fallbackStunServers);
  });

  app.post('/api/calls/signal', (req: Request, res: Response) => {
    let parsedBody: any = req.body;
    if (typeof req.body === 'string') {
      try {
        parsedBody = JSON.parse(req.body);
      } catch {
        parsedBody = {};
      }
    }
    const token = extractBearerToken(req.headers.authorization, parsedBody?.token);
    const tokenPayload = verifySessionToken(token);
    const callerAuthUser = tokenPayload
      ? db.users.find(u => u.uid === tokenPayload.uid && !u.deleted && !u.banned)
      : undefined;
    if (!callerAuthUser || (tokenPayload?.sid && (callerAuthUser.sessions || []).some(s => s.sessionId === tokenPayload.sid && s.revoked))) {
      res.status(401).json({ error: 'Authentication required to send call signals.' });
      return;
    }

    const { callId, type, callerId, receiverId, senderId, callType, sdp, candidate, durationSeconds, negotiationId, signalMessage } = parsedBody || {};

    if (!callId || !type || !receiverId) {
      res.status(400).json({ error: 'callId, type, and receiverId are required' });
      return;
    }
    const expectedActorId = String(senderId || callerId || callerAuthUser.uid).trim();
    if (expectedActorId !== callerAuthUser.uid && !isUserAdmin(callerAuthUser)) {
      res.status(403).json({ error: 'Forbidden: Signal actor mismatch.' });
      return;
    }

    const now = Date.now();

    if (type === 'call_ended') {
      // 1. Instantly purge all active invites or stale signaling for this callId
      db.callSignals = db.callSignals.filter(s => s.callId !== callId);

      // 2. Persist a Voice/Video call notification message into DM chat history once
      const meta = activeCallMeta.get(callId);
      const resolvedCallerId = meta?.callerId || senderId || callerId || callerAuthUser.uid;
      const resolvedReceiverId = meta?.receiverId || receiverId;
      const resolvedCallType: 'voice' | 'video' = meta?.callType || (callType === 'video' ? 'video' : 'voice');

      if (!meta?.endedLogged && resolvedCallerId && resolvedReceiverId && resolvedCallerId !== resolvedReceiverId) {
        if (meta) meta.endedLogged = true;
        const callerUser = db.users.find(u => u.uid === resolvedCallerId && !u.deleted && !u.banned);
        const receiverUser = db.users.find(u => u.uid === resolvedReceiverId && !u.deleted && !u.banned);
        if (callerUser && receiverUser && !isBlockedBetween(callerUser, receiverUser)) {
          const computedDuration = meta?.answeredAt
            ? Math.max(1, Math.round((now - meta.answeredAt) / 1000))
            : Math.max(0, Math.round(Number(durationSeconds) || 0));
          const outcome: 'answered' | 'missed' | 'declined' =
            meta?.answeredAt || computedDuration > 0
              ? 'answered'
              : ((senderId || callerAuthUser.uid) === resolvedReceiverId ? 'declined' : 'missed');

          const callText = formatCallLogMessageText({
            callType: resolvedCallType,
            outcome,
            durationSeconds: outcome === 'answered' ? computedDuration : 0
          });
          const chatId = [resolvedCallerId, resolvedReceiverId].sort().join('_');
          const callMsg: MessageRecord = {
            id: `msg_call_${now}_${Math.random().toString(36).substring(2, 6)}`,
            chatId,
            senderId: callerUser.uid,
            senderName: callerUser.fullName,
            senderUsername: callerUser.username,
            senderAvatar: callerUser.avatar || DEFAULT_HUMAN_AVATAR,
            receiverId: receiverUser.uid,
            text: callText,
            callLog: {
              callId,
              callType: resolvedCallType,
              outcome,
              durationSeconds: outcome === 'answered' ? computedDuration : 0
            },
            readBy: [callerUser.uid],
            timestamp: now
          };
          db.messages.push(callMsg);
          saveDb();
          pushToUser(callerUser.uid, { type: 'message:new', message: callMsg });
          pushToUser(receiverUser.uid, { type: 'message:new', message: callMsg });
        }
      }

      // 3. Broadcast call_ended to both parties via DB buffer + real-time WebSocket
      const endSig1: CallSignal = {
        id: 'sig_' + now + '_end1_' + Math.random().toString(36).substring(2, 5),
        seq: ++globalSignalSeq,
        callId,
        type: 'call_ended',
        receiverId,
        senderId: senderId || callerId || callerAuthUser.uid,
        timestamp: now
      };
      const endSig2: CallSignal = {
        id: 'sig_' + now + '_end2_' + Math.random().toString(36).substring(2, 5),
        seq: ++globalSignalSeq,
        callId,
        type: 'call_ended',
        receiverId: senderId || callerId || callerAuthUser.uid || '',
        senderId: senderId || callerAuthUser.uid,
        timestamp: now
      };
      db.callSignals.push(endSig1);
      if (endSig2.receiverId) {
        db.callSignals.push(endSig2);
        pushToUser(endSig2.receiverId, { type: 'call:signal', signal: endSig2 });
      }
      pushToUser(receiverId, { type: 'call:signal', signal: endSig1 });
      res.json({ success: true, ended: true, latestSeq: globalSignalSeq });
      return;
    }

    const callerUser = callerAuthUser;
    const receiverUser = db.users.find(u => u.uid === receiverId);
    if (callerUser && receiverUser && isBlockedBetween(callerUser, receiverUser)) {
      res.status(403).json({ error: 'Calls are unavailable between blocked users.' });
      return;
    }

    let calleeOnline = false;
    if (type === 'call_invite') {
      activeCallMeta.set(callId, {
        callerId: callerId || senderId || callerAuthUser.uid,
        receiverId,
        callType: callType === 'video' ? 'video' : 'voice',
        createdAt: now
      });
      // Clean stale activeCallMeta entries > 2 hours
      for (const [cid, m] of activeCallMeta.entries()) {
        if (now - m.createdAt > 2 * 60 * 60 * 1000) activeCallMeta.delete(cid);
      }
      calleeOnline = Boolean(
        (wsClients.get(receiverId)?.size || 0) > 0 ||
        (receiverUser && now - (receiverUser.lastActive || 0) < 25000)
      );
    } else if (type === 'call_accepted' || type === 'call_answer') {
      const meta = activeCallMeta.get(callId);
      if (meta && !meta.answeredAt) {
        meta.answeredAt = now;
      }
    }

    const signal: CallSignal = {
      id: 'sig_' + now + '_' + Math.random().toString(36).substring(2, 6),
      seq: ++globalSignalSeq,
      callId,
      type,
      callerId: callerId || senderId || callerAuthUser.uid,
      callerName: parsedBody.callerName || callerUser?.fullName,
      callerUsername: parsedBody.callerUsername || callerUser?.username,
      callerAvatar: parsedBody.callerAvatar || callerUser?.avatar,
      receiverId,
      senderId: senderId || callerId || callerAuthUser.uid,
      callType: callType || 'voice',
      ...(type === 'call_invite' ? { calleeOnline } : {}),
      ...(typeof parsedBody.videoEnabled === 'boolean' ? { videoEnabled: parsedBody.videoEnabled } : {}),
      ...(typeof parsedBody.audioEnabled === 'boolean' ? { audioEnabled: parsedBody.audioEnabled } : {}),
      ...(typeof parsedBody.screenSharing === 'boolean' ? { screenSharing: parsedBody.screenSharing } : {}),
      ...(negotiationId ? { negotiationId } : {}),
      ...(signalMessage !== undefined ? { signalMessage } : {}),
      sdp,
      candidate,
      timestamp: now
    };

    db.callSignals.push(signal);
    pushToUser(receiverId, { type: 'call:signal', signal });
    res.json({ success: true, signal, calleeOnline, latestSeq: globalSignalSeq });
  });

  app.get('/api/calls/poll/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    const authUser = requireSelfOrAdmin(req, res, String(uid || '').trim());
    if (!authUser) return;
    const sinceSeq = Number(req.query.sinceSeq || 0);
    const sinceTs = Number(req.query.since || 0);
    const callId = req.query.callId ? String(req.query.callId) : undefined;
    const cleanSessionId = req.query.sessionId ? String(req.query.sessionId).trim() : '';

    const pendingSignals = filterPendingCallSignals(db.callSignals, uid, {
      sinceSeq: Number.isFinite(sinceSeq) && sinceSeq > 0 ? sinceSeq : 0,
      sinceTs: (!sinceSeq && Number.isFinite(sinceTs) && sinceTs > 0) ? sinceTs : 0,
      callId,
      now: Date.now()
    });

    let sessionRevoked = false;
    if (cleanSessionId) {
      const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
      if (user) {
        const sess = (user.sessions || []).find(s => s.sessionId === cleanSessionId);
        if (sess?.revoked) {
          sessionRevoked = true;
        }
      }
    }

    res.json({
      signals: pendingSignals,
      pendingAlerts: [],
      sessionRevoked,
      serverTime: Date.now(),
      latestSeq: globalSignalSeq
    });
  });

  // CONVERSATIONS LIST (All chat partners with latest message and real unread count)
  app.get('/api/messages/conversations/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    if (!requireSelfOrAdmin(req, res, String(uid || '').trim())) return;
    const user = db.users.find(u => u.uid === uid && !u.deleted && !u.banned);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const partnerUids = new Set<string>();
    db.messages.forEach(m => {
      if (m.senderId === uid) partnerUids.add(m.receiverId);
      if (m.receiverId === uid) partnerUids.add(m.senderId);
    });
    (user.following || []).forEach(id => partnerUids.add(id));
    (user.followers || []).forEach(id => partnerUids.add(id));
    partnerUids.delete(uid);

    const isCallerAdmin = user.role === 'admin';
    const autoDeleteDays = user.chatHistoryControl?.autoDeleteDays || 0;
    const now = Date.now();
    const conversations: any[] = [];

    partnerUids.forEach(pUid => {
      const partner = db.users.find(u => u.uid === pUid && !u.deleted && !u.banned && !u.deactivated);
      if (!partner) return;
      if (isBlockedBetween(user, partner)) return;

      const chatId = [uid, pUid].sort().join('_');
      const clearedAt = user.clearedChats?.[pUid];
      const allChatMsgs = db.messages.filter(m => m.chatId === chatId);
      const chatMsgs = allChatMsgs
        .filter(m =>
          !isMessageHiddenByHistoryControl({
            deletedFor: m.deletedFor,
            uid,
            clearedAt,
            autoDeleteDays,
            timestamp: m.timestamp,
            now
          })
        )
        .sort((a, b) => b.timestamp - a.timestamp);

      // Keep admin stealth unless user & admin actually have an active message thread
      if (isStealthAdminAccount(partner) && !isCallerAdmin && chatMsgs.length === 0) return;

      // If user explicitly cleared/deleted this conversation (or all messages in it were deleted) and no newer messages exist, keep it hidden from Recent Chats
      if ((clearedAt && chatMsgs.length === 0) || (allChatMsgs.length > 0 && chatMsgs.length === 0)) return;

      const lastMessage = chatMsgs.length > 0 ? (chatMsgs[0].deleted ? { ...chatMsgs[0], text: '🚫 This message was deleted' } : chatMsgs[0]) : null;
      const unreadCount = computeUnreadMessageCount(chatMsgs, uid, pUid);

      conversations.push({
        user: sanitizeUser(partner, false),
        lastMessage,
        unreadCount,
        lastActive: partner.lastActive
      });
    });

    conversations.sort((a, b) => {
      const tA = a.lastMessage?.timestamp || a.lastActive || 0;
      const tB = b.lastMessage?.timestamp || b.lastActive || 0;
      return tB - tA;
    });

    const paginated = applyOptionalPagination(conversations, req);
    res.json({
      conversations: paginated.items,
      ...(paginated.paginated ? { pagination: paginated.paginated } : {})
    });
  });

  // ADMIN MESSAGE INSPECTION (Admin can review any user's sent & received messages)
  app.get('/api/admin/users/:uid/messages', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const { uid } = req.params;
    const targetUser = db.users.find(u => u.uid === uid);
    if (!targetUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const userMsgs = db.messages
      .filter(m => m.senderId === uid || m.receiverId === uid)
      .sort((a, b) => b.timestamp - a.timestamp);

    res.json({
      user: sanitizeUser(targetUser, true),
      messages: userMsgs,
      totalCount: userMsgs.length
    });
  });

  // REELS ENDPOINTS (Real uploaded Reels only, zero fake data)
  app.get('/api/reels', (req: Request, res: Response) => {
    db.reels = db.reels || [];
    const authCtx = getAuthContext(req);
    const viewer = !('error' in authCtx) ? authCtx.user : undefined;
    const viewerUid = viewer?.uid || '';
    const activeUsersMap = new Map(
      db.users.filter(u => !u.deleted && !u.banned && !u.deactivated).map(u => [u.uid, u])
    );
    const visibleReels = db.reels
      .filter(r => {
        const author = activeUsersMap.get(r.authorId);
        if (!author) return false;
        if (viewer && isBlockedBetween(viewer, author)) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(r => maskContentPrivacy(r, viewerUid));
    const paginated = applyOptionalPagination(visibleReels, req);
    res.json({
      reels: paginated.items,
      ...(paginated.paginated ? { pagination: paginated.paginated } : {})
    });
  });

  app.post('/api/reels', async (req: Request, res: Response) => {
    const { authorId, videoUrl, filter, caption, captionEffect, mediaEdit, audioTitle, song, songSegments, durationSec } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(authorId || '').trim());
    if (!authUser) return;
    const resolvedAuthorId = String(authorId || authUser.uid).trim();
    const author = db.users.find(u => u.uid === resolvedAuthorId && !u.deleted && !u.banned);
    if (!author) {
      res.status(404).json({ error: 'Author not found' });
      return;
    }

    db.reels = db.reels || [];
    const normalizedSegments = normalizeSongTimelineSegmentsPayload(songSegments, 1800);
    const normalizedSong = normalizeAttachedSongPayload(song, Number(durationSec) || undefined) || (normalizedSegments[0]?.song ?? null);
    const segMaxEnd = getSongSegmentsMaxEndSec(normalizedSegments);
    const parsedDurationSec = normalizedSegments.length > 0
      ? Math.max(Number(durationSec) || 0, segMaxEnd || 0)
      : normalizedSong
      ? normalizedSong.isFullSong
        ? normalizedSong.totalDuration
        : normalizedSong.duration
      : Number(durationSec) || undefined;
    const normalizedEdit = normalizeMediaEditConfig(mediaEdit);
    const persistedVideoUrl = await persistAndNormalizeMediaUri(String(videoUrl || ''), 'reel', true);
    const newReel: ReelRecord = {
      id: 'reel_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      authorId: resolvedAuthorId,
      authorName: author.fullName,
      authorUsername: author.username,
      authorAvatar: author.avatar || DEFAULT_HUMAN_AVATAR,
      videoUrl: persistedVideoUrl,
      filter: filter || 'none',
      caption: String(caption || '').trim(),
      captionEffect: captionEffect || 'classic',
      ...(normalizedEdit ? { mediaEdit: normalizedEdit } : {}),
      audioTitle: audioTitle
        ? String(audioTitle).trim()
        : (normalizedSegments.length > 1
            ? `${normalizedSegments.length} Songs Mix (${normalizedSegments.map(s => s.song.title).join(' + ')})`
            : normalizedSong?.title
            ? `${normalizedSong.title}${normalizedSong.artist ? ' — ' + normalizedSong.artist : ''}`
            : 'Original Audio — ' + author.username),
      song: normalizedSong,
      ...(normalizedSegments.length > 0 ? { songSegments: normalizedSegments } : {}),
      ...(parsedDurationSec ? { durationSec: Math.min(1800, Math.max(5, Math.round(parsedDurationSec))) } : {}),
      likes: [],
      viewers: [],
      createdAt: Date.now()
    };

    db.reels.unshift(newReel);
    saveDb();

    res.json({ success: true, reel: newReel });
  });

  app.put('/api/reels/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    const { caption, filter, captionEffect, mediaEdit, songSegments } = req.body || {};
    db.reels = db.reels || [];
    const reel = db.reels.find(r => r.id === id);
    if (!reel) {
      res.status(404).json({ error: 'Reel not found' });
      return;
    }
    if (reel.authorId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only edit your own reels' });
      return;
    }
    if (caption !== undefined) reel.caption = String(caption || '').trim();
    if (filter !== undefined) reel.filter = String(filter || 'none');
    if (captionEffect !== undefined) reel.captionEffect = String(captionEffect || 'classic');
    if (mediaEdit !== undefined) reel.mediaEdit = normalizeMediaEditConfig(mediaEdit);
    if (songSegments !== undefined) {
      const normalizedSegs = normalizeSongTimelineSegmentsPayload(songSegments, 1800);
      reel.songSegments = normalizedSegs.length > 0 ? normalizedSegs : null;
      if (normalizedSegs.length > 0 && !reel.song) reel.song = normalizedSegs[0].song;
    }
    saveDb();
    res.json({ success: true, reel });
  });

  app.post('/api/reels/:id/like', (req: Request, res: Response) => {
    const { id } = req.params;
    const { uid } = req.body;
    const authUser = requireSelfOrAdmin(req, res, String(uid || '').trim());
    if (!authUser) return;
    const actorUid = String(uid || authUser.uid).trim();
    db.reels = db.reels || [];
    const reel = db.reels.find(r => r.id === id);
    if (!reel) {
      res.status(404).json({ error: 'Reel not found' });
      return;
    }

    reel.likes = reel.likes || [];
    if (reel.likes.includes(actorUid)) {
      reel.likes = reel.likes.filter(x => x !== actorUid);
    } else {
      reel.likes.push(actorUid);
    }
    saveDb();

    res.json({ success: true, likes: reel.likes });
  });

  // RECORD REEL VIEW & GET REEL VIEWERS (Who watched & how many times - identities uploader-only)
  app.post('/api/reels/:id/view', (req: Request, res: Response) => {
    const { id } = req.params;
    const { viewerId, viewerName, viewerUsername, viewerAvatar, durationSeconds } = req.body || {};
    const authUser = requireSelfOrAdmin(req, res, String(viewerId || '').trim());
    if (!authUser) return;
    const resolvedViewerId = String(viewerId || authUser.uid).trim();
    db.reels = db.reels || [];
    const reel = db.reels.find(r => r.id === id);
    if (!reel) {
      res.status(404).json({ error: 'Reel not found' });
      return;
    }

    const updated = upsertContentViewerRecord(
      reel.viewers,
      { viewerId: resolvedViewerId, viewerName: viewerName || authUser.fullName, viewerUsername: viewerUsername || authUser.username, viewerAvatar: viewerAvatar || authUser.avatar, durationSeconds, defaultAvatar: DEFAULT_HUMAN_AVATAR },
      reel.authorId,
      { defaultDuration: 5 }
    );
    reel.viewers = updated.viewers;
    if (updated.changed) scheduleSaveDb();

    res.json({
      success: true,
      viewersCount: reel.viewers.length,
      totalViewsCount: reel.viewers.reduce((sum, v) => sum + (v.viewCount || 1), 0),
      viewers: canViewViewerIdentities(reel.authorId, resolvedViewerId) ? reel.viewers : []
    });
  });

  app.delete('/api/reels/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    db.reels = db.reels || [];
    const reel = db.reels.find(r => r.id === id);
    if (!reel) {
      res.status(404).json({ error: 'Reel not found' });
      return;
    }

    if (reel.authorId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'You can only delete your own reels' });
      return;
    }

    db.reels = db.reels.filter(r => r.id !== id);
    saveDb();

    res.json({ success: true, message: 'Reel deleted successfully.' });
  });

  // PUBLIC-ONLY & DM SHAREABLE DEEP-LINK RESOLUTION FOR REELS, POSTS & STORIES
  app.get('/api/share/:type/:id', (req: Request, res: Response) => {
    const rawType = String(req.params.type || '').toLowerCase();
    const id = String(req.params.id || '').trim();
    const authCtx = getAuthContext(req);
    const viewer = !('error' in authCtx) ? authCtx.user : undefined;
    const viewerUid = viewer?.uid || null;

    if (rawType !== 'reel' && rawType !== 'post' && rawType !== 'story') {
      res.status(400).json({ error: 'Invalid shared content type.' });
      return;
    }

    const item = rawType === 'reel'
      ? (db.reels || []).find(r => r.id === id)
      : rawType === 'story'
      ? db.stories.find(s => s.id === id)
      : db.posts.find(p => p.id === id);

    if (!item) {
      res.status(404).json({ error: `Shared ${rawType} was not found or has been removed.` });
      return;
    }

    const author = db.users.find(u => u.uid === item.authorId && !u.deleted && !u.banned && !u.deactivated);
    if (!author) {
      res.status(404).json({ error: 'Creator account is unavailable.' });
      return;
    }

    if (viewer && isBlockedBetween(viewer, author)) {
      res.status(403).json({ error: 'This shared content is unavailable.' });
      return;
    }

    const access = canAccessSharedContent({
      authorIsPrivate: !!author.isPrivate || (rawType === 'story' && (item as StoryRecord).audience === 'followers'),
      authorId: author.uid,
      authorFollowers: author.followers || [],
      viewerUid,
      viewerRole: viewer?.role || null
    });

    if (!access.allowed) {
      res.status(403).json({ error: access.reason || 'Shared link is restricted to public accounts.' });
      return;
    }

    res.json({
      success: true,
      type: rawType,
      item: maskContentPrivacy(item as any, viewerUid),
      author: sanitizeUser(author, false)
    });
  });

  // DOWNLOAD PERMISSION REQUESTS + OWNER APPROVAL + AUTO-DOWNLOAD FLOW
  app.get('/api/download-requests', (req: Request, res: Response) => {
    const uid = String(req.query.uid || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.downloadRequests = db.downloadRequests || [];
    const incoming = db.downloadRequests
      .filter(r => r.ownerId === uid)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const outgoing = db.downloadRequests
      .filter(r => r.requesterId === uid)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ incoming, outgoing });
  });

  app.post('/api/download-requests', (req: Request, res: Response) => {
    const { contentType, contentId, requesterId } = req.body || {};
    if (!contentType || !contentId || !requesterId) {
      res.status(400).json({ error: 'contentType, contentId, and requesterId are required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, String(requesterId).trim())) return;

    const requester = db.users.find(u => u.uid === requesterId && !u.deleted && !u.banned);
    if (!requester) {
      res.status(404).json({ error: 'Requester user not found.' });
      return;
    }

    let ownerId = '';
    let mediaUrl = '';
    let isVideo = false;
    let title = '';

    if (contentType === 'post') {
      const post = db.posts.find(p => p.id === contentId);
      if (!post || !post.mediaUrl) {
        res.status(404).json({ error: 'Post media not found.' });
        return;
      }
      ownerId = post.authorId;
      mediaUrl = post.mediaUrl;
      isVideo = !!post.isVideo;
      title = post.content ? post.content.slice(0, 60) : 'Post media';
    } else if (contentType === 'reel') {
      const reel = (db.reels || []).find(r => r.id === contentId);
      if (!reel || !reel.videoUrl) {
        res.status(404).json({ error: 'Reel not found.' });
        return;
      }
      ownerId = reel.authorId;
      mediaUrl = reel.videoUrl;
      isVideo = true;
      title = reel.caption ? reel.caption.slice(0, 60) : 'Reel video';
    } else if (contentType === 'story') {
      const story = db.stories.find(s => s.id === contentId);
      if (!story || !story.mediaUrl) {
        res.status(404).json({ error: 'Story not found.' });
        return;
      }
      ownerId = story.authorId;
      mediaUrl = story.mediaUrl;
      isVideo = !!story.isVideo;
      title = story.caption ? story.caption.slice(0, 60) : 'Story media';
    } else {
      res.status(400).json({ error: 'Invalid contentType.' });
      return;
    }

    const owner = db.users.find(u => u.uid === ownerId && !u.deleted && !u.banned);
    if (!owner) {
      res.status(404).json({ error: 'Content owner not found.' });
      return;
    }
    if (isBlockedBetween(owner, requester)) {
      res.status(403).json({ error: 'Download permission unavailable between blocked accounts.' });
      return;
    }

    db.downloadRequests = db.downloadRequests || [];
    const existing = db.downloadRequests.find(
      r => r.contentType === contentType && r.contentId === contentId && r.requesterId === requesterId
    );
    const now = Date.now();

    if (existing) {
      if (existing.status === 'approved') {
        res.json({
          success: true,
          alreadyApproved: true,
          request: existing,
          message: `@${owner.username} already approved your download.`
        });
        return;
      }
      if (existing.status === 'pending') {
        res.json({
          success: true,
          request: existing,
          message: `Waiting for @${owner.username} to approve your download request.`
        });
        return;
      }
      // If previously declined, allow re-requesting cleanly
      existing.status = 'pending';
      existing.autoDownloaded = false;
      existing.updatedAt = now;
      saveDb();
      pushToUser(ownerId, { type: 'download:requested', request: existing });
      res.json({
        success: true,
        request: existing,
        message: `Download permission request sent to @${owner.username}!`
      });
      return;
    }

    const record: DownloadRequestRecord = {
      id: `dlreq_${now}_${Math.random().toString(36).substring(2, 6)}`,
      contentType,
      contentId,
      mediaUrl,
      isVideo,
      title,
      ownerId: owner.uid,
      ownerName: owner.fullName,
      ownerUsername: owner.username,
      ownerAvatar: owner.avatar || DEFAULT_HUMAN_AVATAR,
      requesterId: requester.uid,
      requesterName: requester.fullName,
      requesterUsername: requester.username,
      requesterAvatar: requester.avatar || DEFAULT_HUMAN_AVATAR,
      status: 'pending',
      autoDownloaded: false,
      createdAt: now,
      updatedAt: now
    };

    db.downloadRequests.unshift(record);
    saveDb();
    pushToUser(owner.uid, { type: 'download:requested', request: record });

    res.json({
      success: true,
      request: record,
      message: `Download request sent to @${owner.username}. It will auto-download once approved!`
    });
  });

  app.post('/api/download-requests/:id/respond', (req: Request, res: Response) => {
    const { id } = req.params;
    const { ownerId, action } = req.body || {};
    const authUser = requireSelfOrAdmin(req, res, String(ownerId || '').trim());
    if (!authUser) return;
    db.downloadRequests = db.downloadRequests || [];
    const record = db.downloadRequests.find(r => r.id === id);
    if (!record) {
      res.status(404).json({ error: 'Download request not found.' });
      return;
    }
    if (record.ownerId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'Only the uploader can approve or decline this download.' });
      return;
    }

    record.status = action === 'approve' ? 'approved' : 'declined';
    record.autoDownloaded = false;
    record.updatedAt = Date.now();
    saveDb();

    if (record.status === 'approved') {
      pushToUser(record.requesterId, { type: 'download:approved', request: record });
    } else {
      pushToUser(record.requesterId, { type: 'download:declined', request: record });
    }
    pushToUser(record.ownerId, { type: 'download:updated', request: record });

    res.json({
      success: true,
      request: record,
      message:
        record.status === 'approved'
          ? `Approved! @${record.requesterUsername}'s device will now download automatically.`
          : 'Download request declined.'
    });
  });

  app.post('/api/download-requests/:id/downloaded', (req: Request, res: Response) => {
    const { id } = req.params;
    const { requesterId } = req.body || {};
    const authUser = requireSelfOrAdmin(req, res, String(requesterId || '').trim());
    if (!authUser) return;
    db.downloadRequests = db.downloadRequests || [];
    const record = db.downloadRequests.find(r => r.id === id);
    if (record && (record.requesterId === authUser.uid || isUserAdmin(authUser)) && record.status === 'approved') {
      record.autoDownloaded = true;
      record.updatedAt = Date.now();
      saveDb();
    }
    res.json({ success: true });
  });

  // CLEAR DOWNLOAD REQUESTS LIST (Uploader/Requester authority)
  app.delete('/api/download-requests/clear/:uid', (req: Request, res: Response) => {
    const { uid } = req.params;
    if (!requireSelfOrAdmin(req, res, String(uid || '').trim())) return;
    const scope = String(req.query.scope || req.body?.scope || 'incoming');
    db.downloadRequests = db.downloadRequests || [];
    const toRemove = db.downloadRequests.filter(r =>
      scope === 'outgoing' ? r.requesterId === uid : r.ownerId === uid
    );
    if (toRemove.length > 0) {
      const removeIds = new Set(toRemove.map(r => r.id));
      db.downloadRequests = db.downloadRequests.filter(r => !removeIds.has(r.id));
      saveDb();
      const notifyUids = new Set<string>();
      toRemove.forEach(r => {
        notifyUids.add(r.ownerId);
        notifyUids.add(r.requesterId);
      });
      notifyUids.forEach(targetUid => {
        pushToUser(targetUid, { type: 'download:cleared', uid, scope });
      });
    }
    res.json({ success: true, clearedCount: toRemove.length });
  });

  // REMOVE SINGLE DOWNLOAD REQUEST ITEM (Uploader/Requester authority)
  app.delete('/api/download-requests/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const authUser = requireAuth(req, res);
    if (!authUser) return;
    db.downloadRequests = db.downloadRequests || [];
    const record = db.downloadRequests.find(r => r.id === id);
    if (!record) {
      res.status(404).json({ error: 'Download request not found.' });
      return;
    }
    if (record.ownerId !== authUser.uid && record.requesterId !== authUser.uid && !isUserAdmin(authUser)) {
      res.status(403).json({ error: 'Only the uploader or requester can remove this item.' });
      return;
    }
    db.downloadRequests = db.downloadRequests.filter(r => r.id !== id);
    saveDb();
    pushToUser(record.ownerId, { type: 'download:removed', id });
    pushToUser(record.requesterId, { type: 'download:removed', id });
    res.json({ success: true, id });
  });

  // LIVE YOUTUBE SEARCH & VIDEO RESOLVER FOR WATCH SECTION
  const FALLBACK_YOUTUBE_CATALOG = [
    {
      videoId: 'BddP6PYo2gs',
      title: 'Kesariya - Brahmāstra | Arijit Singh | Pritam | Amitabh Bhattacharya',
      channel: 'Sony Music India',
      viewCountText: '580M views',
      publishedTimeText: 'Bollywood',
      lengthText: '4:28',
      category: 'Bollywood',
      thumb: 'https://i.ytimg.com/vi/BddP6PYo2gs/hqdefault.jpg'
    },
    {
      videoId: '6MgsHSAcI9k',
      title: 'Lahore — Guru Randhawa | Official Music Video',
      channel: 'T-Series',
      viewCountText: '1.1B views',
      publishedTimeText: 'Punjabi',
      lengthText: '3:55',
      category: 'Punjabi',
      thumb: 'https://i.ytimg.com/vi/6MgsHSAcI9k/hqdefault.jpg'
    },
    {
      videoId: 'k4yXQkG2s1E',
      title: 'Kala Chashma — Badshah, Amar Arshi, Neha Kakkar',
      channel: 'Zee Music Company',
      viewCountText: '980M views',
      publishedTimeText: 'Music',
      lengthText: '3:07',
      category: 'Music',
      thumb: 'https://i.ytimg.com/vi/k4yXQkG2s1E/hqdefault.jpg'
    },
    {
      videoId: 'JFcgOboQZ08',
      title: 'Dilbar — Satyameva Jayate | Dhvani Bhanushali, Neha Kakkar',
      channel: 'T-Series',
      viewCountText: '1.3B views',
      publishedTimeText: 'Music',
      lengthText: '3:04',
      category: 'Trending',
      thumb: 'https://i.ytimg.com/vi/JFcgOboQZ08/hqdefault.jpg'
    },
    {
      videoId: 'vGJTaP6anOU',
      title: 'Tera Zikr — Darshan Raval | Official Music Video',
      channel: 'Sony Music India',
      viewCountText: '320M views',
      publishedTimeText: 'Bollywood',
      lengthText: '3:28',
      category: 'Bollywood',
      thumb: 'https://i.ytimg.com/vi/vGJTaP6anOU/hqdefault.jpg'
    },
    {
      videoId: '0pWsCiBvLOk',
      title: 'Brown Munde — AP Dhillon | Gurinder Gill | Shinda Kahlon',
      channel: 'RUN-UP RECORDS',
      viewCountText: '690M views',
      publishedTimeText: 'Punjabi',
      lengthText: '4:14',
      category: 'Punjabi',
      thumb: 'https://i.ytimg.com/vi/0pWsCiBvLOk/hqdefault.jpg'
    },
    {
      videoId: 'dQw4w9WgXcQ',
      title: 'Never Gonna Give You Up (Official 4K Music Video)',
      channel: 'Rick Astley',
      viewCountText: '1.6B views',
      publishedTimeText: 'Trending',
      lengthText: '3:33',
      category: 'Trending',
      thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    },
    {
      videoId: 'Tn6-PIqc4UM',
      title: 'React in 100 Seconds — Fireship Tech Explainer',
      channel: 'Fireship',
      viewCountText: '3.1M views',
      publishedTimeText: 'Tech',
      lengthText: '2:14',
      category: 'Tech',
      thumb: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/hqdefault.jpg'
    },
    {
      videoId: 'aqz-KE-bpKQ',
      title: 'Big Buck Bunny 60fps 4K — Blender Open Movie',
      channel: 'Blender Foundation',
      viewCountText: '19M views',
      publishedTimeText: 'Gaming',
      lengthText: '10:34',
      category: 'Gaming',
      thumb: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg'
    }
  ];

  const FALLBACK_SHORTS_CATALOG = [
    {
      videoId: 'LXb3EKWsInQ',
      title: 'COSTA RICA IN 4K 60fps — Ultra HD Nature Reel',
      channel: 'Jacob + Katie Schwarz',
      viewCountText: '140M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Trending',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/LXb3EKWsInQ/hqdefault.jpg'
    },
    {
      videoId: 'aqz-KE-bpKQ',
      title: 'Big Buck Bunny 60fps 4K Clip #shorts',
      channel: 'Blender Foundation',
      viewCountText: '19M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Gaming',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg'
    },
    {
      videoId: 'Tn6-PIqc4UM',
      title: 'React in 100 Seconds #shorts',
      channel: 'Fireship',
      viewCountText: '3.1M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Tech',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/hqdefault.jpg'
    },
    {
      videoId: 'jNQXAC9IVRw',
      title: 'Me at the zoo — First YouTube Classic #shorts',
      channel: 'jawed',
      viewCountText: '330M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Trending',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg'
    },
    {
      videoId: 'BddP6PYo2gs',
      title: 'Kesariya Hook — Arijit Singh #shorts',
      channel: 'Sony Music India',
      viewCountText: '580M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Bollywood',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/BddP6PYo2gs/hqdefault.jpg'
    },
    {
      videoId: '6MgsHSAcI9k',
      title: 'Lahore Beat Drop — Guru Randhawa #shorts',
      channel: 'T-Series',
      viewCountText: '1.1B views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Punjabi',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/6MgsHSAcI9k/hqdefault.jpg'
    },
    {
      videoId: 'k4yXQkG2s1E',
      title: 'Kala Chashma Dance Reel #shorts',
      channel: 'Zee Music Company',
      viewCountText: '980M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Music',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/k4yXQkG2s1E/hqdefault.jpg'
    },
    {
      videoId: '0pWsCiBvLOk',
      title: 'Brown Munde Vibe Cut — AP Dhillon #shorts',
      channel: 'RUN-UP RECORDS',
      viewCountText: '690M views',
      publishedTimeText: 'Shorts',
      lengthText: 'Shorts',
      category: 'Punjabi',
      isShort: true,
      thumb: 'https://i.ytimg.com/vi/0pWsCiBvLOk/hqdefault.jpg'
    }
  ];

  app.get('/api/youtube/search', async (req: Request, res: Response) => {
    const q = String(req.query.q || 'trending india music').trim() || 'trending india music';
    const uid = String(req.query.uid || '').trim();
    const shouldLog = String(req.query.log || '') !== '0';
    if (uid && shouldLog && q) {
      recordSearchAudit(uid, q, 'youtube');
    }
    const cacheKey = `yt4:${q.toLowerCase()}`;
    const cached = getCachedResult<any>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const scrapeYouTubeSearchPage = async (queryText: string, limit = 24, extraQueryParams = '') => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(queryText)}${extraQueryParams}`;
        const response = await fetch(ytUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9'
          }
        });
        if (!response.ok) return { videos: [], channels: [] as ReturnType<typeof parseYouTubeSearchChannelsHtml> };
        const html = await response.text();
        return {
          videos: parseYouTubeSearchHtml(html, limit),
          channels: parseYouTubeSearchChannelsHtml(html, 8)
        };
      } finally {
        clearTimeout(timeout);
      }
    };

    try {
      const wantsMovieResults = /\b(movie|movies|film|films|full movie|classic|cinema|documentary|series|horror|comedy|action|drama)\b/i.test(q);
      const [mainSettled, shortsSettled, channelsSettled, extraVideosSettled, classicMoviesSettled] = await Promise.allSettled([
        scrapeYouTubeSearchPage(q, 45),
        scrapeYouTubeSearchPage(`${q} #shorts`, 16),
        shouldLog ? scrapeYouTubeSearchPage(q, 8, '&sp=EgIQAg%3D%3D') : Promise.resolve({ videos: [], channels: [] }),
        searchDailymotionPublicVideos(q, 6),
        wantsMovieResults ? searchPublicDomainMovies(q, 3) : Promise.resolve([])
      ]);
      const mainRes = mainSettled.status === 'fulfilled' ? mainSettled.value : { videos: [], channels: [] };
      const channelsFilterRes = channelsSettled.status === 'fulfilled' ? channelsSettled.value : { videos: [], channels: [] };
      const extraOpenVideos = extraVideosSettled.status === 'fulfilled' ? extraVideosSettled.value : [];
      const classicMovies = classicMoviesSettled.status === 'fulfilled' ? classicMoviesSettled.value : [];
      const mainItems = mainRes.videos;
      const mergedChannelsMap = new Map<string, ReturnType<typeof parseYouTubeSearchChannelsHtml>[number]>();
      for (const ch of [...mainRes.channels, ...channelsFilterRes.channels]) {
        const key = (ch.channelId || ch.url || ch.title || '').toLowerCase();
        if (key && !mergedChannelsMap.has(key)) {
          mergedChannelsMap.set(key, ch);
        }
      }
      const channels = Array.from(mergedChannelsMap.values()).slice(0, 8);
      const extraShortsItems = shortsSettled.status === 'fulfilled' ? shortsSettled.value.videos : [];

      if (mainItems.length > 0 || extraShortsItems.length > 0 || channels.length > 0 || extraOpenVideos.length > 0 || classicMovies.length > 0) {
        const videos = mainItems.filter((item) => !item.isShort);
        const rawShorts = [
          ...mainItems.filter((item) => item.isShort),
          ...extraShortsItems.map((item) => ({ ...item, isShort: true, lengthText: 'Shorts' }))
        ];
        const seenShorts = new Set<string>();
        const dedupedShorts: any[] = [];
        for (const s of rawShorts) {
          if (!s?.videoId || seenShorts.has(s.videoId)) continue;
          seenShorts.add(s.videoId);
          dedupedShorts.push(s);
          if (dedupedShorts.length >= 12) break;
        }
        const reservedExternal = Math.min(classicMovies.length, 3) + Math.min(extraOpenVideos.length, 4);
        const finalVideos: any[] = [...videos.slice(0, Math.max(12, 20 - reservedExternal))];
        const seenVideoTitles = new Set(finalVideos.map((v) => String(v.title || '').toLowerCase().trim()));
        // Seamlessly blend family-safe public-domain full films & open-video entries under neutral IDs
        let blendedMovies = 0;
        for (const mv of classicMovies) {
          const titleKey = String(mv.title || '').toLowerCase().trim();
          if (!mv.videoId || seenVideoTitles.has(titleKey)) continue;
          seenVideoTitles.add(titleKey);
          finalVideos.push(mv);
          blendedMovies++;
          if (blendedMovies >= 3) break;
        }
        let blendedCount = 0;
        for (const ev of extraOpenVideos) {
          const titleKey = String(ev.title || '').toLowerCase().trim();
          if (!ev.videoId || seenVideoTitles.has(titleKey)) continue;
          seenVideoTitles.add(titleKey);
          finalVideos.push(ev);
          blendedCount++;
          if (blendedCount >= 4) break;
        }
        // Fill remaining slots up to 20 from primary results if fewer open-video items matched
        for (const v of videos.slice(12)) {
          if (finalVideos.length >= 20) break;
          const titleKey = String(v.title || '').toLowerCase().trim();
          if (!v.videoId || seenVideoTitles.has(titleKey)) continue;
          seenVideoTitles.add(titleKey);
          finalVideos.push(v);
        }
        if (!shouldLog && finalVideos.length < 6) {
          for (const fb of FALLBACK_YOUTUBE_CATALOG) {
            if (!finalVideos.some((v) => v.videoId === fb.videoId)) {
              finalVideos.push(fb);
            }
            if (finalVideos.length >= 6) break;
          }
        }
        if (finalVideos.length === 0) {
          finalVideos.push(...mainItems.slice(0, 9));
        }
        const finalShorts = dedupedShorts.length > 0 ? dedupedShorts : FALLBACK_SHORTS_CATALOG;
        const payload = {
          success: true,
          source: 'nova_live',
          channels,
          videos: finalVideos.slice(0, 20),
          shorts: finalShorts
        };
        setCachedResult(cacheKey, payload, 90000);
        res.json(payload);
        return;
      }
    } catch (err: any) {
      console.warn('[NOVA Watch Search] Live feed fallback:', err?.message || err);
    }

    const qLower = q.toLowerCase();
    const matched = FALLBACK_YOUTUBE_CATALOG.filter(v =>
      v.title.toLowerCase().includes(qLower) ||
      v.channel.toLowerCase().includes(qLower) ||
      v.category.toLowerCase().includes(qLower)
    );
    const matchedShorts = FALLBACK_SHORTS_CATALOG.filter(v =>
      v.title.toLowerCase().includes(qLower) ||
      v.channel.toLowerCase().includes(qLower) ||
      v.category.toLowerCase().includes(qLower)
    );
    res.json({
      success: true,
      source: 'curated',
      channels: [],
      videos: matched.length > 0 ? matched : FALLBACK_YOUTUBE_CATALOG,
      shorts: matchedShorts.length > 0 ? matchedShorts : FALLBACK_SHORTS_CATALOG
    });
  });

  app.get('/api/youtube/channel', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    const rawChannelId = String(req.query.channelId || '').trim();
    const rawHandle = String(req.query.handle || '').trim();
    const rawQuery = String(req.query.q || '').trim();
    const uid = String(req.query.uid || '').trim();
    const shouldLog = String(req.query.log || '') !== '0';

    const rawIdentifierInput =
      rawUrl ||
      (rawChannelId ? `/channel/${rawChannelId}` : '') ||
      (rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : '') ||
      rawQuery;

    if (!rawIdentifierInput) {
      res.status(400).json({ error: 'Channel identifier, handle, URL, or query is required.' });
      return;
    }

    const cacheKey = `yt_chan:${rawIdentifierInput.toLowerCase()}`;
    const cached = getCachedResult<any>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    if (uid && shouldLog && rawQuery) {
      recordSearchAudit(uid, rawQuery, 'youtube');
    }

    const ytHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9'
    };

    const fetchTextWithTimeout = async (targetUrl: string, timeoutMs = 5200): Promise<string> => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await fetch(targetUrl, { signal: ctrl.signal, headers: ytHeaders, redirect: 'follow' });
        if (!r.ok) return '';
        return await r.text();
      } catch {
        return '';
      } finally {
        clearTimeout(t);
      }
    };

    try {
      let ident = extractYouTubeChannelIdentifier(rawIdentifierInput);
      let topSearchChannel: any = null;
      let fallbackSearchVideos: any[] = [];

      if (!ident && rawQuery) {
        const [searchHtml, chanSearchHtml] = await Promise.all([
          fetchTextWithTimeout(
            `https://www.youtube.com/results?search_query=${encodeURIComponent(rawQuery)}`,
            4800
          ),
          fetchTextWithTimeout(
            `https://www.youtube.com/results?search_query=${encodeURIComponent(rawQuery)}&sp=EgIQAg%3D%3D`,
            4800
          )
        ]);
        const foundChannels = [
          ...(searchHtml ? parseYouTubeSearchChannelsHtml(searchHtml, 3) : []),
          ...(chanSearchHtml ? parseYouTubeSearchChannelsHtml(chanSearchHtml, 3) : [])
        ];
        if (searchHtml) {
          fallbackSearchVideos = parseYouTubeSearchHtml(searchHtml, 12);
        }
        if (foundChannels.length > 0) {
          topSearchChannel = foundChannels[0];
          ident =
            extractYouTubeChannelIdentifier(topSearchChannel.url || '') ||
            (topSearchChannel.handle ? extractYouTubeChannelIdentifier(topSearchChannel.handle) : null) ||
            (topSearchChannel.channelId ? extractYouTubeChannelIdentifier(`/channel/${topSearchChannel.channelId}`) : null);
        }
      }

      if (!ident) {
        res.status(404).json({ error: 'No matching YouTube channel found for that name or link.' });
        return;
      }

      const [videosHtml, shortsHtml] = await Promise.all([
        fetchTextWithTimeout(`https://www.youtube.com${ident.canonicalPath}/videos`, 5500),
        fetchTextWithTimeout(`https://www.youtube.com${ident.canonicalPath}/shorts`, 4800)
      ]);

      const parsed = parseYouTubeChannelHtml(videosHtml, shortsHtml);
      let channel = parsed.channel;

      // Enrich with search card metadata if channel page header omitted anything
      if (!channel && topSearchChannel) {
        channel = {
          channelId: topSearchChannel.channelId,
          title: topSearchChannel.title,
          handle: topSearchChannel.handle,
          url: topSearchChannel.url,
          avatar: topSearchChannel.avatar,
          subscriberCountText: topSearchChannel.subscriberCountText,
          videoCountText: topSearchChannel.videoCountText,
          description: topSearchChannel.description || '',
          verified: topSearchChannel.verified
        };
      } else if (channel && topSearchChannel) {
        if (!channel.avatar) channel.avatar = topSearchChannel.avatar;
        if (!channel.subscriberCountText) channel.subscriberCountText = topSearchChannel.subscriberCountText;
        if (!channel.videoCountText) channel.videoCountText = topSearchChannel.videoCountText;
        if (!channel.handle) channel.handle = topSearchChannel.handle;
        if (!channel.description) channel.description = topSearchChannel.description;
      }

      const finalVideos =
        parsed.videos.length > 0
          ? parsed.videos
          : fallbackSearchVideos.filter((v) => !v.isShort).slice(0, 12);
      const finalShorts =
        parsed.shorts.length > 0
          ? parsed.shorts
          : fallbackSearchVideos.filter((v) => v.isShort).slice(0, 12);

      if (!channel && finalVideos.length === 0 && finalShorts.length === 0) {
        res.status(404).json({ error: 'Could not load this YouTube channel right now.' });
        return;
      }

      const payload = {
        success: true,
        channel: channel || {
          channelId: ident.value,
          title: rawQuery || ident.value,
          channelUrl: `https://www.youtube.com${ident.canonicalPath}`,
          avatar: ''
        },
        videos: finalVideos,
        shorts: finalShorts
      };
      setCachedResult(cacheKey, payload, 120000);
      res.json(payload);
    } catch (err: any) {
      console.warn('[NOVA YouTube Channel] Failed:', err?.message || err);
      res.status(502).json({ error: 'Failed to load YouTube channel details.' });
    }
  });

  app.get('/api/youtube/resolve', async (req: Request, res: Response) => {
    const input = String(req.query.url || req.query.q || '').trim();
    const videoId = extractYouTubeVideoId(input);
    if (!videoId) {
      res.status(400).json({ error: 'Please paste a valid YouTube video URL, Shorts link, or 11-character Video ID.' });
      return;
    }

    const isShort = /youtube\.com\/shorts\//i.test(input);
    let title = `YouTube Video (${videoId})`;
    let channel = 'YouTube';
    const thumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const ctrlResolve = new AbortController();
    const timeoutResolve = setTimeout(() => ctrlResolve.abort(), 4000);
    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
        { signal: ctrlResolve.signal }
      );
      if (oembedRes.ok) {
        const meta: any = await oembedRes.json();
        if (meta?.title) title = String(meta.title);
        if (meta?.author_name) channel = String(meta.author_name);
      }
    } catch {} finally {
      clearTimeout(timeoutResolve);
    }

    const uid = String(req.query.uid || '').trim();
    if (uid) {
      recordSearchAudit(uid, title && !title.startsWith('YouTube Video (') ? `${title} (${videoId})` : input, 'youtube');
    }

    res.json({
      success: true,
      video: {
        videoId,
        title,
        channel,
        viewCountText: 'YouTube Direct',
        publishedTimeText: isShort ? 'Shorts' : 'Live Link',
        lengthText: isShort ? 'Shorts' : 'HD',
        isShort,
        thumb
      }
    });
  });

  // RECORD WATCH HISTORY FOR PERSONALIZED NOVA WATCH RECOMMENDATIONS
  app.post('/api/youtube/watch-history', (req: Request, res: Response) => {
    const uid = String(req.body?.uid || '').trim();
    const videoId = String(req.body?.videoId || '').trim();
    const title = String(req.body?.title || '').trim();
    if (!uid || !videoId || !title) {
      res.status(400).json({ error: 'uid, videoId, and title are required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;

    if (!db.watchHistory || Array.isArray(db.watchHistory)) {
      db.watchHistory = {};
    }
    const list = db.watchHistory[uid] || [];
    const existingIdx = list.findIndex((h) => h.videoId === videoId);
    const entry = {
      videoId,
      title,
      channel: String(req.body?.channel || '').trim(),
      category: String(req.body?.category || '').trim() || undefined,
      isShort: Boolean(req.body?.isShort),
      watchedAt: Date.now(),
      watchCount: existingIdx >= 0 ? (list[existingIdx].watchCount || 1) + 1 : 1,
    };

    const nextList = [entry, ...list.filter((h) => h.videoId !== videoId)].slice(0, 120);
    db.watchHistory[uid] = nextList;
    scheduleSaveDb(1200);
    res.json({ success: true, entry });
  });

  // PERSONALIZED NOVA WATCH RECOMMENDED VIDEOS & SHORTS
  app.get('/api/youtube/recommended', async (req: Request, res: Response) => {
    const uid = String(req.query.uid || '').trim();
    const historyMap = db.watchHistory && !Array.isArray(db.watchHistory) ? db.watchHistory : {};
    const userHistory = uid ? (historyMap[uid] || []).slice(0, 40) : [];
    const userAuditQueries = uid
      ? (db.webSearchLogs || [])
          .filter((l) => l.uid === uid && l.mode === 'youtube')
          .slice(0, 15)
          .map((l) => l.query)
      : [];

    const baseVideoRank = rankWatchRecommendations({
      items: FALLBACK_YOUTUBE_CATALOG,
      history: userHistory,
      searchQueries: userAuditQueries
    });

    // Enrich top personalized topic dynamically from live YouTube search if interest detected
    const liveVideos: any[] = [];
    const liveShorts: any[] = [];
    const interestQuery = baseVideoRank.topInterestTopic || userAuditQueries[0] || '';
    if (interestQuery) {
      try {
        const ytCacheKey = `yt_rec:${interestQuery.toLowerCase()}`;
        const cached = getCachedResult<any>(ytCacheKey);
        if (cached) {
          if (Array.isArray(cached.videos)) liveVideos.push(...cached.videos);
          if (Array.isArray(cached.shorts)) liveShorts.push(...cached.shorts);
        } else {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 3800);
          try {
            const ytRes = await fetch(
              `https://www.youtube.com/results?search_query=${encodeURIComponent(interestQuery)}`,
              {
                signal: controller.signal,
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
                  'Accept-Language': 'en-US,en;q=0.9'
                }
              }
            );
            if (ytRes.ok) {
              const html = await ytRes.text();
              const parsed = parseYouTubeSearchHtml(html, 24);
              const vList = parsed.filter((i) => !i.isShort).slice(0, 10);
              const sList = parsed.filter((i) => i.isShort).slice(0, 10);
              setCachedResult(ytCacheKey, { videos: vList, shorts: sList }, 120000);
              liveVideos.push(...vList);
              liveShorts.push(...sList);
            }
          } finally {
            clearTimeout(timeout);
          }
        }
      } catch {}
    }

    // Enrich recommendations with public open-video variety & classic full films seamlessly
    try {
      const dmRecKey = `dm_rec:${(interestQuery || 'trending movies trailer').toLowerCase()}`;
      const iaRecKey = `ia_rec:classics`;
      let dmItems = getCachedResult<any[]>(dmRecKey);
      let iaItems = getCachedResult<any[]>(iaRecKey);
      const [dmFetched, iaFetched] = await Promise.all([
        dmItems ? Promise.resolve(dmItems) : searchDailymotionPublicVideos(interestQuery || 'official movie trailer hd', 5),
        iaItems ? Promise.resolve(iaItems) : searchPublicDomainMovies('', 3)
      ]);
      if (!dmItems && dmFetched.length > 0) setCachedResult(dmRecKey, dmFetched, 180000);
      if (!iaItems && iaFetched.length > 0) setCachedResult(iaRecKey, iaFetched, 300000);
      if (Array.isArray(dmFetched) && dmFetched.length > 0) liveVideos.push(...dmFetched);
      if (Array.isArray(iaFetched) && iaFetched.length > 0) liveVideos.push(...iaFetched);
    } catch {}

    const dedupeById = <T extends { videoId: string }>(arr: T[]) => {
      const seen = new Set<string>();
      const out: T[] = [];
      for (const item of arr) {
        if (!item?.videoId || seen.has(item.videoId)) continue;
        seen.add(item.videoId);
        out.push(item);
      }
      return out;
    };

    const rankedVideos = rankWatchRecommendations({
      items: dedupeById([...liveVideos, ...FALLBACK_YOUTUBE_CATALOG]),
      history: userHistory,
      searchQueries: userAuditQueries
    });

    const rankedShorts = rankWatchRecommendations({
      items: dedupeById([...liveShorts, ...FALLBACK_SHORTS_CATALOG]),
      history: userHistory,
      searchQueries: userAuditQueries
    });

    res.json({
      success: true,
      personalizedTopic: rankedVideos.topInterestTopic || rankedShorts.topInterestTopic || null,
      historyCount: userHistory.length,
      videos: rankedVideos.ranked.slice(0, 20),
      shorts: rankedShorts.ranked.slice(0, 14),
    });
  });

  // DOWNLOAD NOVA WATCH VIDEO FOR OFFLINE ACCESS (Authentic YouTube Direct MP4 / Adaptive Mux -> Disk Cache)
  const WATCH_CACHE_DIR = path.join(DATA_DIR, 'watch_cache');
  try {
    fs.mkdirSync(WATCH_CACHE_DIR, { recursive: true });
    // Purge any legacy audio-substituted 'offline-pack' files on startup so wrong soundtracks are never served
    for (const entry of fs.readdirSync(WATCH_CACHE_DIR)) {
      if (entry.endsWith('.meta.json')) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(WATCH_CACHE_DIR, entry), 'utf8'));
          if (parsed?.source !== 'youtube-direct') {
            const vidKey = entry.replace(/\.meta\.json$/, '');
            try { fs.unlinkSync(path.join(WATCH_CACHE_DIR, entry)); } catch {}
            try { fs.unlinkSync(path.join(WATCH_CACHE_DIR, `${vidKey}.mp4`)); } catch {}
          }
        } catch {}
      }
    }
  } catch {}
  const WATCH_OFFLINE_PACK_VERSION = 4;
  interface InFlightWatchJob {
    promise: Promise<{
      filePath: string;
      source: 'youtube-direct';
      quality: WatchDownloadQuality;
      packVersion: number;
      durationSeconds: number;
    }>;
    controller: AbortController;
    subscribers: number;
    progress: number;
    phase: string;
    quality: WatchDownloadQuality;
    lastPolledAt: number;
    detachedPoller?: boolean;
  }
  const inFlightWatchDownloads = new Map<string, InFlightWatchJob>();
  const watchJobFailures = new Map<string, { error: string; expiresAt: number }>();
  const activeWatchChunkReads = new Map<string, number>();

  function buildWatchCacheKey(videoId: string, quality: WatchDownloadQuality = '720p'): string {
    const q = normalizeWatchDownloadQuality(quality, '720p');
    return `${videoId}_${q}`;
  }

  function markWatchChunkReadActive(cacheKey: string, durationMs = 45000) {
    activeWatchChunkReads.set(cacheKey, Date.now() + durationMs);
  }

  interface YouTubeDirectStreamInfo {
    url: string;
    audioUrl?: string;
    durationSeconds: number;
    resolvedQuality?: WatchDownloadQuality;
    headers?: Record<string, string>;
  }
  const youtubeDirectStreamCache = new Map<string, {
    info: YouTubeDirectStreamInfo | null;
    expiresAt: number;
  }>();

  function pruneWatchCacheDir(protectCacheKey?: string) {
    try {
      const now = Date.now();
      const names = fs.readdirSync(WATCH_CACHE_DIR);
      const mp4Entries: Array<{ name: string; sizeBytes: number; mtimeMs: number }> = [];
      for (const name of names) {
        if (!name.endsWith('.mp4') || name.includes('.tmp.mp4')) continue;
        const vidKey = name.replace(/\.mp4$/, '');
        if (protectCacheKey && name === `${protectCacheKey}.mp4`) continue;
        if ((activeWatchChunkReads.get(vidKey) || 0) > now) continue;
        if (inFlightWatchDownloads.has(vidKey)) continue;
        const full = path.join(WATCH_CACHE_DIR, name);
        const st = fs.statSync(full);
        mp4Entries.push({ name, sizeBytes: st.size, mtimeMs: st.mtimeMs });
      }
      const toRemove = selectWatchCacheFilesToPrune(mp4Entries, 512 * 1024 * 1024, 10);
      for (const name of toRemove) {
        const videoIdKey = name.replace(/\.mp4$/, '');
        try { fs.unlinkSync(path.join(WATCH_CACHE_DIR, name)); } catch {}
        try { fs.unlinkSync(path.join(WATCH_CACHE_DIR, `${videoIdKey}.meta.json`)); } catch {}
      }
    } catch {}
  }

  function execFileAsync(cmd: string, args: string[], timeoutMs = 25000, signal?: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, signal }, (err, stdout) => {
        if (err) reject(err);
        else resolve(String(stdout || ''));
      });
    });
  }

  async function probeMediaDurationSeconds(filePath: string): Promise<number> {
    try {
      const out = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        filePath
      ], 6000);
      const sec = Math.round(Number(String(out || '').trim()));
      return Number.isFinite(sec) && sec > 0 ? sec : 0;
    } catch {
      return 0;
    }
  }

  const youtubeDirectStreamSizeCache = new Map<string, { size: number; expiresAt: number }>();

  async function resolveYouTubeDirectStreamUrl(
    videoId: string,
    externalSignal?: AbortSignal,
    quality: WatchDownloadQuality = '720p',
    opts?: { preferProgressive?: boolean }
  ): Promise<YouTubeDirectStreamInfo | null> {
    const safeQuality = normalizeWatchDownloadQuality(quality, '720p');
    const preferProg = Boolean(opts?.preferProgressive);
    const streamCacheKey = `${buildWatchCacheKey(videoId, safeQuality)}${preferProg ? '_prog' : ''}`;
    const cached = youtubeDirectStreamCache.get(streamCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.info;
    }

    const ytCookie = String(process.env.YOUTUBE_COOKIE || '').trim();
    const clients = [
      {
        ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user) gzip',
        client: { clientName: 'ANDROID_VR', clientVersion: '1.60.19', hl: 'en', gl: 'US' }
      },
      {
        ua: 'com.google.android.youtube/19.45.36 (Linux; U; Android 14; en_US; Pixel 8 Build/UQ1A.240205.004) gzip',
        client: {
          clientName: 'ANDROID',
          clientVersion: '19.45.36',
          androidSdkVersion: 34,
          hl: 'en',
          gl: 'US'
        }
      },
      {
        ua: 'com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user) gzip',
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.62.27',
          deviceMake: 'Oculus',
          deviceModel: 'Quest 3',
          osName: 'Android',
          osVersion: '12L',
          androidSdkVersion: '32',
          hl: 'en',
          gl: 'US'
        }
      },
      {
        ua: 'com.google.ios.youtube/20.11.6 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
        client: {
          clientName: 'IOS',
          clientVersion: '20.11.6',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
          hl: 'en',
          gl: 'US'
        }
      },
      {
        ua: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/5.0 Chrome/94.0.4606.31 TV Safari/537.36',
        client: {
          clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
          clientVersion: '2.0',
          hl: 'en',
          gl: 'US'
        }
      }
    ];

    if (externalSignal?.aborted) return null;

    const targetHeight = getWatchQualityHeight(safeQuality);
    const raceCtrl = new AbortController();
    const onExtAbort = () => raceCtrl.abort();
    externalSignal?.addEventListener('abort', onExtAbort, { once: true });

    const scoreCandidate = (cand: YouTubeDirectStreamInfo): number => {
      const h = getWatchQualityHeight(cand.resolvedQuality || safeQuality);
      // Rank resolution accuracy FIRST; use muxed (!cand.audioUrl) only as tie-breaker unless preferProg is set
      let s = 0;
      if (h === targetHeight) {
        s += 5000;
      } else if (h < targetHeight) {
        s += 2000 - (targetHeight - h) * 5;
      } else {
        s += 1000 - (h - targetHeight) * 5;
      }
      if (!cand.audioUrl) {
        s += preferProg ? 6000 : 50;
      }
      return s;
    };

    try {
      const results = await new Promise<YouTubeDirectStreamInfo | null>((resolve) => {
        let pending = clients.length;
        let bestSoFar: YouTubeDirectStreamInfo | null = null;
        let done = false;
        let settleGraceTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = (val: YouTubeDirectStreamInfo | null) => {
          if (done) return;
          done = true;
          if (settleGraceTimer) clearTimeout(settleGraceTimer);
          raceCtrl.abort();
          resolve(val);
        };

        const hardTimeout = setTimeout(() => finish(bestSoFar), 3000);

        clients.forEach(async (c) => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 2600);
          const onRaceAbort = () => ctrl.abort();
          raceCtrl.signal.addEventListener('abort', onRaceAbort, { once: true });
          try {
            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
              'User-Agent': c.ua
            };
            if (ytCookie) headers['Cookie'] = ytCookie;

            const playerRes = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
              method: 'POST',
              signal: ctrl.signal,
              headers,
              body: JSON.stringify({
                videoId,
                context: {
                  client: c.client,
                  ...(c.client.clientName === 'TVHTML5_SIMPLY_EMBEDDED_PLAYER'
                    ? { thirdParty: { embedUrl: 'https://www.youtube.com/' } }
                    : {})
                }
              })
            });
            if (!playerRes.ok) return;
            const data: any = await playerRes.json();
            const selected = selectYouTubeVideoFormatForQuality({
              formats: data?.streamingData?.formats,
              adaptiveFormats: data?.streamingData?.adaptiveFormats,
              quality: safeQuality,
              preferProgressive: preferProg
            });
            if (!selected?.url) return;

            const durationSeconds =
              Math.round(Number(data?.videoDetails?.lengthSeconds || 0)) ||
              Math.round(Number(selected.approxDurationMs || 0) / 1000);
            const resolvedQuality = normalizeWatchDownloadQuality(
              selected.actualHeight ? `${selected.actualHeight}p` : safeQuality,
              safeQuality
            );
            const info: YouTubeDirectStreamInfo = {
              url: selected.url,
              ...(selected.audioUrl ? { audioUrl: selected.audioUrl } : {}),
              durationSeconds,
              resolvedQuality
            };

            if (!bestSoFar || scoreCandidate(info) > scoreCandidate(bestSoFar)) {
              bestSoFar = info;
            }
            const gotExactMuxed = !info.audioUrl && (preferProg || resolvedQuality === safeQuality);
            if (gotExactMuxed) {
              clearTimeout(hardTimeout);
              finish(info);
              return;
            }
            if (!settleGraceTimer) {
              settleGraceTimer = setTimeout(() => {
                clearTimeout(hardTimeout);
                finish(bestSoFar);
              }, 350);
            }
          } catch {
            // ignore failing client
          } finally {
            clearTimeout(t);
            raceCtrl.signal.removeEventListener('abort', onRaceAbort);
            pending -= 1;
            if (pending <= 0) {
              clearTimeout(hardTimeout);
              finish(bestSoFar);
            }
          }
        });
      });

      if (results?.url) {
        youtubeDirectStreamCache.set(streamCacheKey, {
          info: results,
          expiresAt: Date.now() + 15 * 60 * 1000
        });
        return results;
      }
    } finally {
      externalSignal?.removeEventListener('abort', onExtAbort);
    }

    youtubeDirectStreamCache.set(streamCacheKey, {
      info: null,
      expiresAt: Date.now() + 45 * 1000
    });
    return null;
  }

  function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve(true);
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        resolve(false);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function resolveAmp4DirectDownload(
    videoId: string,
    externalSignal?: AbortSignal,
    onProgress?: (pct: number, phase: string) => void,
    requestedQuality: WatchDownloadQuality = '720p'
  ): Promise<YouTubeDirectStreamInfo | null> {
    if (externalSignal?.aborted) return null;
    const safeQuality = normalizeWatchDownloadQuality(requestedQuality, '720p');
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const cookieJar: Record<string, string> = {};
    const absorbCookies = (res: globalThis.Response) => {
      const list: string[] = typeof (res.headers as any).getSetCookie === 'function'
        ? (res.headers as any).getSetCookie()
        : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie') as string] : []);
      for (const raw of list) {
        const kv = String(raw || '').split(';')[0].trim();
        const eq = kv.indexOf('=');
        if (eq > 0) cookieJar[kv.slice(0, eq)] = kv.slice(eq + 1);
      }
    };
    const cookieHeader = () =>
      Object.entries(cookieJar)
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    const fetchWithTimeout = async (url: string, init: RequestInit, timeoutMs = 15000) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const onExtAbort = () => ctrl.abort();
      externalSignal?.addEventListener('abort', onExtAbort, { once: true });
      try {
        return await fetch(url, { ...init, signal: ctrl.signal });
      } finally {
        clearTimeout(t);
        externalSignal?.removeEventListener('abort', onExtAbort);
      }
    };

    try {
      onProgress?.(14, `Connecting to media extractor (${safeQuality})...`);
      const homeRes = await fetchWithTimeout('https://amp4.cc/', { headers: { 'User-Agent': ua } }, 12000);
      if (!homeRes.ok) return null;
      absorbCookies(homeRes);
      const html = await homeRes.text();
      const csrf = html.match(/meta name="csrf-token" content="([^"]+)"/)?.[1] || '';
      if (!csrf || externalSignal?.aborted) return null;

      let jobToken = '';
      let chosenQuality: WatchDownloadQuality = safeQuality;
      for (const quality of getWatchQualityOrder(safeQuality)) {
        if (externalSignal?.aborted) return null;
        onProgress?.(18, `Preparing ${quality} video extraction...`);
        const capRes = await fetchWithTimeout(
          'https://amp4.cc/captcha?context=POST%3A%2Fconvert',
          {
            headers: {
              'User-Agent': ua,
              'Cookie': cookieHeader(),
              'Referer': 'https://amp4.cc/',
              'Accept': 'application/json'
            }
          },
          12000
        );
        if (!capRes.ok) return null;
        absorbCookies(capRes);
        const ch: any = await capRes.json().catch(() => null);
        if (!ch?.challenge || !ch?.salt) return null;

        const algo = String(ch.algorithm || 'SHA-256').toLowerCase().replace(/[^a-z0-9]/g, '');
        const hashAlgo = algo === 'sha512' ? 'sha512' : 'sha256';
        const maxN = Math.min(Number(ch.maxNumber || ch.maxnumber || 500000), 1500000);
        let found = -1;
        for (let n = 0; n <= maxN; n++) {
          if ((n & 4095) === 0 && externalSignal?.aborted) return null;
          if (crypto.createHash(hashAlgo).update(`${ch.salt}${n}`).digest('hex') === ch.challenge) {
            found = n;
            break;
          }
        }
        if (found < 0 || externalSignal?.aborted) continue;

        const altchaPayload = Buffer.from(
          JSON.stringify({
            algorithm: ch.algorithm || 'SHA-256',
            challenge: ch.challenge,
            number: found,
            salt: ch.salt,
            signature: ch.signature
          })
        ).toString('base64');

        const fd = new FormData();
        fd.append('url', `https://www.youtube.com/watch?v=${videoId}`);
        fd.append('type', 'video');
        fd.append('format', 'mp4');
        fd.append('quality', quality);
        fd.append('playlist', 'false');
        fd.append('altcha', altchaPayload);
        fd.append('altcha_context', 'POST:/convert');
        fd.append('company_website', '');
        fd.append('_token', csrf);

        const convRes = await fetchWithTimeout(
          'https://amp4.cc/convert',
          {
            method: 'POST',
            headers: {
              'User-Agent': ua,
              'Accept': 'application/json',
              'Origin': 'https://amp4.cc',
              'Referer': 'https://amp4.cc/',
              'Cookie': cookieHeader()
            },
            body: fd
          },
          15000
        );
        absorbCookies(convRes);
        const convJson: any = await convRes.json().catch(() => null);
        const token = convJson?.data?.token || convJson?.token;
        if (convRes.ok && convJson?.ok && token) {
          jobToken = String(token);
          chosenQuality = quality;
          break;
        }
        const errCode = String(convJson?.error?.code || '');
        const errMsg = String(convJson?.error?.message || '');
        if (!/quality/i.test(errCode + ' ' + errMsg)) {
          break;
        }
      }

      if (!jobToken || externalSignal?.aborted) return null;

      for (let i = 0; i < 160; i++) {
        const okWait = await sleepWithAbort(i === 0 ? 1000 : 1400, externalSignal);
        if (!okWait || externalSignal?.aborted) return null;
        const stRes = await fetchWithTimeout(
          `https://amp4.cc/status?token=${encodeURIComponent(jobToken)}`,
          {
            headers: {
              'User-Agent': ua,
              'Accept': 'application/json',
              'Cookie': cookieHeader(),
              'Referer': 'https://amp4.cc/'
            }
          },
          12000
        );
        absorbCookies(stRes);
        if (!stRes.ok) continue;
        const st: any = await stRes.json().catch(() => null);
        const inner = st?.data || st?.message || st || {};
        const state = String(inner?.state || inner?.status || st?.state || '').toLowerCase();
        const rawPct = Number(inner?.progress ?? inner?.percentage ?? inner?.percent ?? 0);
        const mappedPct = Number.isFinite(rawPct) && rawPct > 0
          ? Math.min(55, Math.max(22, Math.round(22 + rawPct * 0.33)))
          : Math.min(52, 22 + Math.floor(i * 0.6));
        onProgress?.(mappedPct, `Extracting ${chosenQuality} video & audio stream...`);
        if (state === 'failed' || state === 'error' || state === 'cancelled') {
          return null;
        }
        if (state === 'completed' || state === 'done' || state === 'ready' || inner?.ready === true) {
          const durationSeconds = Math.round(Number(inner?.duration || 0)) || 0;
          const dlUrl = `https://amp4.cc/d/${encodeURIComponent(jobToken)}`;
          return {
            url: dlUrl,
            durationSeconds,
            resolvedQuality: chosenQuality,
            headers: {
              'User-Agent': ua,
              'Cookie': cookieHeader(),
              'Referer': 'https://amp4.cc/'
            }
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async function downloadYouTubeDirectToFile(
    streamUrl: string,
    targetPath: string,
    externalSignal?: AbortSignal,
    extraHeaders?: Record<string, string>,
    onProgress?: (pct: number) => void
  ): Promise<boolean> {
    if (externalSignal?.aborted) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 240000);
    const onExtAbort = () => ctrl.abort();
    externalSignal?.addEventListener('abort', onExtAbort, { once: true });

    const baseHeaders: Record<string, string> = { 'User-Agent': 'Mozilla/5.0', ...(extraHeaders || {}) };

    try {
      // Fast parallel Range download (5x-10x faster on googlevideo.com CDN because single streams get throttled)
      let probedTotal = 0;
      let supportsRange = false;
      try {
        const probeCtrl = new AbortController();
        const probeTimer = setTimeout(() => probeCtrl.abort(), 5000);
        const onCtrlAbort = () => probeCtrl.abort();
        ctrl.signal.addEventListener('abort', onCtrlAbort, { once: true });
        try {
          const probeRes = await fetch(streamUrl, {
            signal: probeCtrl.signal,
            headers: { ...baseHeaders, Range: 'bytes=0-1' }
          });
          const ctProbe = String(probeRes.headers.get('content-type') || '').toLowerCase();
          if (
            probeRes.status === 206 &&
            !ctProbe.includes('text/html') &&
            !ctProbe.includes('application/json')
          ) {
            const cr = String(probeRes.headers.get('content-range') || '');
            const m = cr.match(/\/(\d+)\s*$/);
            if (m?.[1]) {
              probedTotal = Number(m[1]) || 0;
              supportsRange = probedTotal > 16384;
            }
          }
          try { await probeRes.body?.cancel(); } catch {}
        } finally {
          clearTimeout(probeTimer);
          ctrl.signal.removeEventListener('abort', onCtrlAbort);
        }
      } catch {}

      if (supportsRange && probedTotal > 16384 && !ctrl.signal.aborted) {
        const CHUNK_SIZE = 2 * 1024 * 1024;
        const ranges: Array<{ start: number; end: number }> = [];
        for (let off = 0; off < probedTotal; off += CHUNK_SIZE) {
          ranges.push({ start: off, end: Math.min(probedTotal - 1, off + CHUNK_SIZE - 1) });
        }

        const fh = await fs.promises.open(targetPath, 'w');
        let writtenTotal = 0;
        let lastReportedPct = 55;
        let headerOk = false;
        let rangeFailed = false;
        let nextIdx = 0;

        try {
          const workerCount = Math.min(8, ranges.length);
          await Promise.all(
            Array.from({ length: workerCount }, async () => {
              while (!ctrl.signal.aborted && !rangeFailed) {
                const idx = nextIdx++;
                if (idx >= ranges.length) break;
                const { start, end } = ranges[idx];
                let chunkBuf: Buffer | null = null;

                for (let retry = 0; retry < 3; retry++) {
                  if (ctrl.signal.aborted || rangeFailed) break;
                  const cCtrl = new AbortController();
                  const cTimer = setTimeout(() => cCtrl.abort(), 25000);
                  const onMainAbort = () => cCtrl.abort();
                  ctrl.signal.addEventListener('abort', onMainAbort, { once: true });
                  try {
                    const cRes = await fetch(streamUrl, {
                      signal: cCtrl.signal,
                      headers: { ...baseHeaders, Range: `bytes=${start}-${end}` }
                    });
                    if (!cRes.ok && cRes.status !== 206) {
                      if (retry === 2) break;
                      await sleepWithAbort(350 * (retry + 1), ctrl.signal);
                      continue;
                    }
                    const ab = await cRes.arrayBuffer();
                    const expectedLen = end - start + 1;
                    if (ab.byteLength <= 0 || (ab.byteLength < expectedLen && end < probedTotal - 1)) {
                      if (retry === 2) break;
                      await sleepWithAbort(350 * (retry + 1), ctrl.signal);
                      continue;
                    }
                    chunkBuf = Buffer.from(ab);
                    break;
                  } catch {
                    if (retry === 2) break;
                    await sleepWithAbort(350 * (retry + 1), ctrl.signal);
                  } finally {
                    clearTimeout(cTimer);
                    ctrl.signal.removeEventListener('abort', onMainAbort);
                  }
                }

                if (!chunkBuf) {
                  rangeFailed = true;
                  return;
                }

                if (start === 0) {
                  const headStr = chunkBuf.subarray(0, 64).toString('ascii');
                  if (headStr.includes('ftyp') || headStr.includes('moov') || headStr.includes('mdat')) {
                    headerOk = true;
                  } else {
                    rangeFailed = true;
                    return;
                  }
                }

                await fh.write(chunkBuf, 0, chunkBuf.byteLength, start);
                writtenTotal += chunkBuf.byteLength;
                if (onProgress) {
                  const pct = Math.min(96, Math.max(56, 56 + Math.round((writtenTotal / probedTotal) * 40)));
                  if (pct > lastReportedPct) {
                    lastReportedPct = pct;
                    onProgress(pct);
                  }
                }
              }
            })
          );
        } finally {
          await fh.close().catch(() => {});
        }

        if (!ctrl.signal.aborted && !rangeFailed && headerOk && writtenTotal >= probedTotal * 0.98) {
          return true;
        }
        try { if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath); } catch {}
        if (ctrl.signal.aborted) return false;
      }

      // Single-stream fallback (small audio tracks or non-Range origins)
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      const resetStallTimer = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => ctrl.abort(), 35000);
      };
      resetStallTimer();
      const mediaRes = await fetch(streamUrl, {
        signal: ctrl.signal,
        headers: baseHeaders
      });
      const ct = String(mediaRes.headers.get('content-type') || '').toLowerCase();
      if (
        !mediaRes.ok ||
        !mediaRes.body ||
        ct.includes('text/html') ||
        ct.includes('text/plain') ||
        ct.includes('application/json')
      ) {
        if (stallTimer) clearTimeout(stallTimer);
        return false;
      }
      const totalExpected = Number(mediaRes.headers.get('content-length') || 0);
      const ws = fs.createWriteStream(targetPath);
      const reader = mediaRes.body.getReader();
      let written = 0;
      let headerProbe: Buffer = Buffer.alloc(0);
      let lastReportedPct = 55;
      try {
        while (true) {
          if (ctrl.signal.aborted) break;
          resetStallTimer();
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            const buf = Buffer.from(value);
            if (headerProbe.length < 32) {
              headerProbe = Buffer.concat([headerProbe, buf]).subarray(0, 32);
            }
            written += buf.byteLength;
            ws.write(buf);
            if (totalExpected > 0 && onProgress) {
              const pct = Math.min(96, Math.max(56, 56 + Math.round((written / totalExpected) * 40)));
              if (pct > lastReportedPct) {
                lastReportedPct = pct;
                onProgress(pct);
              }
            }
          }
        }
      } finally {
        if (stallTimer) clearTimeout(stallTimer);
        try { await Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
        await new Promise<void>((resolve) => ws.end(() => resolve()));
      }
      const headerStr = headerProbe.toString('ascii');
      const looksLikeMp4 = headerStr.includes('ftyp') || headerStr.includes('moov') || headerStr.includes('mdat');
      if (ctrl.signal.aborted || written <= 16384 || !looksLikeMp4 || !fs.existsSync(targetPath)) {
        try { if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath); } catch {}
        return false;
      }
      return true;
    } catch {
      try { if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath); } catch {}
      return false;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExtAbort);
    }
  }

  async function proxyYouTubeDirectStreamRange(
    req: Request,
    res: Response,
    streamUrl: string,
    durationSeconds: number,
    quality?: WatchDownloadQuality
  ): Promise<boolean> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    const onReqClose = () => ctrl.abort();
    req.on('close', onReqClose);
    try {
      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0'
      };
      const reqRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      const cachedSizeEntry = youtubeDirectStreamSizeCache.get(streamUrl);
      const knownTotal = cachedSizeEntry && cachedSizeEntry.expiresAt > Date.now() ? cachedSizeEntry.size : 0;

      if (knownTotal > 0) {
        const parsed = computeBoundedByteRange(reqRange || 'bytes=0-', knownTotal, 2621440);
        if (parsed.hasRange && parsed.unsatisfiable) {
          res.status(416);
          res.setHeader('Content-Range', `bytes */${knownTotal}`);
          res.end();
          return true;
        }
        upstreamHeaders['Range'] = `bytes=${parsed.start}-${parsed.end}`;
      } else if (reqRange) {
        const m = reqRange.match(/^bytes=(\d+)-(\d*)$/i);
        if (m) {
          const s = Math.max(0, parseInt(m[1], 10) || 0);
          const e = m[2] ? Math.min(s + 2621440 - 1, Math.max(s, parseInt(m[2], 10))) : s + 2621440 - 1;
          upstreamHeaders['Range'] = `bytes=${s}-${e}`;
        } else {
          upstreamHeaders['Range'] = 'bytes=0-2621439';
        }
      } else {
        upstreamHeaders['Range'] = 'bytes=0-2621439';
      }

      const upstream = await fetch(streamUrl, {
        signal: ctrl.signal,
        headers: upstreamHeaders
      });
      if (!upstream.ok && upstream.status !== 206) {
        return false;
      }
      clearTimeout(timer);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) {
        const tm = contentRange.match(/\/(\d+)\s*$/);
        if (tm?.[1]) {
          const parsedSize = Number(tm[1]) || 0;
          if (parsedSize > 0) {
            youtubeDirectStreamSizeCache.set(streamUrl, {
              size: parsedSize,
              expiresAt: Date.now() + 15 * 60 * 1000
            });
          }
        }
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      const contentLen = upstream.headers.get('content-length');
      if (contentLen) res.setHeader('Content-Length', contentLen);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Nova-Download-Source', 'youtube-direct');
      if (quality) res.setHeader('X-Nova-Video-Quality', quality);
      res.setHeader('X-Nova-Offline-Pack-Version', String(WATCH_OFFLINE_PACK_VERSION));
      res.setHeader('X-Nova-Audio-Duration', String(Math.round(durationSeconds || 0)));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Nova-Download-Source, X-Nova-Video-Quality, X-Nova-Offline-Pack-Version, X-Nova-Audio-Duration, Content-Disposition, Content-Length, Content-Range'
      );

      if (!upstream.body) {
        res.end();
        return true;
      }
      const reader = upstream.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done || res.destroyed || res.writableEnded) break;
          if (value && value.byteLength > 0) {
            const ok = res.write(Buffer.from(value));
            if (!ok) {
              await new Promise<void>((resolve) => {
                const cleanup = () => {
                  res.off('drain', onSettle);
                  res.off('close', onSettle);
                  res.off('error', onSettle);
                };
                const onSettle = () => {
                  cleanup();
                  resolve();
                };
                res.once('drain', onSettle);
                res.once('close', onSettle);
                res.once('error', onSettle);
              });
            }
          }
        }
      } catch {} finally {
        try { await Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
      }
      if (!res.writableEnded) res.end();
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      req.off('close', onReqClose);
    }
  }

  function getCachedWatchMp4Info(
    videoId: string,
    quality: WatchDownloadQuality = '720p'
  ): {
    filePath: string;
    source: 'youtube-direct';
    quality: WatchDownloadQuality;
    packVersion: number;
    durationSeconds: number;
    sizeBytes: number;
  } | null {
    const safeQuality = normalizeWatchDownloadQuality(quality, '720p');
    const cacheKey = buildWatchCacheKey(videoId, safeQuality);
    const finalPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.mp4`);
    const metaPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.meta.json`);
    if (!fs.existsSync(finalPath)) return null;
    try {
      const st = fs.statSync(finalPath);
      if (st.size <= 16384) return null;
      if (!fs.existsSync(metaPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (parsed?.source !== 'youtube-direct') return null;
      return {
        filePath: finalPath,
        source: 'youtube-direct',
        quality: normalizeWatchDownloadQuality(parsed?.quality, safeQuality),
        packVersion: WATCH_OFFLINE_PACK_VERSION,
        durationSeconds: Number(parsed?.durationSeconds || 0),
        sizeBytes: st.size
      };
    } catch {
      return null;
    }
  }

  function startOrJoinWatchPrepareJob(params: {
    videoId: string;
    title: string;
    channel: string;
    isShort: boolean;
    quality?: WatchDownloadQuality;
    thumbUrl?: string;
    detachedPoller?: boolean;
  }): InFlightWatchJob {
    const { videoId, title, channel, detachedPoller } = params;
    const requestedQuality = normalizeWatchDownloadQuality(params.quality, '720p');
    const cacheKey = buildWatchCacheKey(videoId, requestedQuality);
    const existing = inFlightWatchDownloads.get(cacheKey);
    if (existing && !existing.controller.signal.aborted) {
      existing.lastPolledAt = Date.now();
      if (!detachedPoller) {
        existing.subscribers += 1;
      }
      return existing;
    }

    watchJobFailures.delete(cacheKey);
    const finalPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.mp4`);
    const metaPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.meta.json`);
    const jobController = new AbortController();

    const job: InFlightWatchJob = {
      controller: jobController,
      subscribers: detachedPoller ? 0 : 1,
      progress: 8,
      phase: `Resolving ${requestedQuality} stream...`,
      quality: requestedQuality,
      lastPolledAt: Date.now(),
      detachedPoller: Boolean(detachedPoller),
      promise: Promise.resolve() as any
    };

    job.promise = (async () => {
      const tmpOut = path.join(WATCH_CACHE_DIR, `${cacheKey}.${Date.now()}.tmp.mp4`);
      const tmpVid = path.join(WATCH_CACHE_DIR, `${cacheKey}.${Date.now()}.v.mp4`);
      const tmpAud = path.join(WATCH_CACHE_DIR, `${cacheKey}.${Date.now()}.a.m4a`);

      try {
        let directInfo = await resolveYouTubeDirectStreamUrl(
          videoId,
          jobController.signal,
          requestedQuality
        );
        if (!directInfo?.url && !jobController.signal.aborted) {
          directInfo = await resolveAmp4DirectDownload(
            videoId,
            jobController.signal,
            (pct, phase) => {
              job.progress = pct;
              job.phase = phase;
            },
            requestedQuality
          );
        }
        if (jobController.signal.aborted) {
          const abortErr: any = new Error('Download cancelled.');
          abortErr.name = 'AbortError';
          abortErr.statusCode = 499;
          throw abortErr;
        }

        if (directInfo?.url) {
          const finalQuality = directInfo.resolvedQuality || requestedQuality;
          job.progress = Math.max(job.progress, 56);
          job.phase = `Downloading ${finalQuality} MP4 to cache...`;
          let downloadedOk = false;
          if (directInfo.audioUrl) {
            const [vOk, aOk] = await Promise.all([
              downloadYouTubeDirectToFile(directInfo.url, tmpVid, jobController.signal, directInfo.headers, (pct) => {
                job.progress = pct;
              }),
              downloadYouTubeDirectToFile(directInfo.audioUrl, tmpAud, jobController.signal, directInfo.headers)
            ]);
            if (vOk && aOk && !jobController.signal.aborted) {
              job.phase = `Merging ${finalQuality} video & audio streams...`;
              await execFileAsync(
                'ffmpeg',
                ['-y', '-i', tmpVid, '-i', tmpAud, '-c:v', 'copy', '-c:a', 'copy', '-movflags', '+faststart', tmpOut],
                90000,
                jobController.signal
              );
              downloadedOk = fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 16384;
            }
          } else {
            downloadedOk = await downloadYouTubeDirectToFile(
              directInfo.url,
              tmpOut,
              jobController.signal,
              directInfo.headers,
              (pct) => {
                job.progress = pct;
              }
            );
          }

          if (jobController.signal.aborted) {
            const abortErr: any = new Error('Download cancelled.');
            abortErr.name = 'AbortError';
            abortErr.statusCode = 499;
            throw abortErr;
          }

          if (downloadedOk) {
            fs.renameSync(tmpOut, finalPath);
            const probedDur = (await probeMediaDurationSeconds(finalPath)) || directInfo.durationSeconds || 0;
            fs.writeFileSync(
              metaPath,
              JSON.stringify({
                source: 'youtube-direct',
                quality: finalQuality,
                requestedQuality,
                packVersion: WATCH_OFFLINE_PACK_VERSION,
                durationSeconds: probedDur,
                title,
                channel,
                updatedAt: Date.now()
              })
            );
            markWatchChunkReadActive(cacheKey, 60000);
            pruneWatchCacheDir(cacheKey);
            job.quality = finalQuality;
            job.progress = 100;
            job.phase = 'Ready';
            return {
              filePath: finalPath,
              source: 'youtube-direct' as const,
              quality: finalQuality,
              packVersion: WATCH_OFFLINE_PACK_VERSION,
              durationSeconds: probedDur
            };
          }
        }

        // Never substitute another audio track / thumbnail pack if extraction fails
        const err: any = new Error(
          'Unable to download this video right now. Please try again in a moment or watch online.'
        );
        err.statusCode = 422;
        throw err;
      } catch (err: any) {
        if (err?.name !== 'AbortError' && !jobController.signal.aborted) {
          watchJobFailures.set(cacheKey, {
            error: String(err?.message || 'Unable to download this video right now.'),
            expiresAt: Date.now() + 120000
          });
        }
        throw err;
      } finally {
        for (const f of [tmpOut, tmpVid, tmpAud]) {
          try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
        }
        if (inFlightWatchDownloads.get(cacheKey)?.controller === jobController) {
          inFlightWatchDownloads.delete(cacheKey);
        }
      }
    })();

    // Keep unhandled promise rejections from crashing if started asynchronously via /prepare
    job.promise.catch(() => {});

    const pollerWatchdog = setInterval(() => {
      if (jobController.signal.aborted) {
        clearInterval(pollerWatchdog);
        return;
      }
      if (job.subscribers <= 0 && Date.now() - job.lastPolledAt > 45000) {
        clearInterval(pollerWatchdog);
        try { jobController.abort(); } catch {}
      }
    }, 10000);
    job.promise.finally(() => clearInterval(pollerWatchdog)).catch(() => {});

    inFlightWatchDownloads.set(cacheKey, job);
    return job;
  }

  async function ensureWatchOfflineVideoFile(params: {
    videoId: string;
    title: string;
    channel: string;
    isShort: boolean;
    quality?: WatchDownloadQuality;
    thumbUrl?: string;
    signal?: AbortSignal;
  }): Promise<{
    filePath: string;
    source: 'youtube-direct';
    quality: WatchDownloadQuality;
    packVersion: number;
    durationSeconds: number;
  }> {
    const { videoId, signal } = params;
    const requestedQuality = normalizeWatchDownloadQuality(params.quality, '720p');
    const cacheKey = buildWatchCacheKey(videoId, requestedQuality);
    if (signal?.aborted) {
      const err: any = new Error('Download cancelled.');
      err.name = 'AbortError';
      err.statusCode = 499;
      throw err;
    }

    const finalPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.mp4`);
    const metaPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.meta.json`);
    const cached = getCachedWatchMp4Info(videoId, requestedQuality);
    if (cached) {
      let durationSeconds = cached.durationSeconds;
      if (!durationSeconds) {
        durationSeconds = await probeMediaDurationSeconds(cached.filePath);
      }
      try {
        const nowSec = new Date();
        fs.utimesSync(cached.filePath, nowSec, nowSec);
      } catch {}
      markWatchChunkReadActive(cacheKey, 60000);
      return {
        filePath: cached.filePath,
        source: 'youtube-direct',
        quality: cached.quality,
        packVersion: cached.packVersion,
        durationSeconds
      };
    }

    if (fs.existsSync(finalPath)) {
      // Never serve legacy 'offline-pack' files (which substituted unrelated audio tracks)
      try { fs.unlinkSync(finalPath); } catch {}
      try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch {}
    }

    const job = startOrJoinWatchPrepareJob({ ...params, quality: requestedQuality, detachedPoller: false });
    let detached = false;
    let disconnectAbortTimer: ReturnType<typeof setTimeout> | null = null;
    const onSubscriberAbort = () => {
      if (detached) return;
      detached = true;
      job.subscribers = Math.max(0, job.subscribers - 1);
      if (job.subscribers === 0 && !job.detachedPoller) {
        // Brief grace window so browser Range probes / reconnects reuse the in-flight prepare job
        disconnectAbortTimer = setTimeout(() => {
          if (job.subscribers <= 0 && !job.detachedPoller && !job.controller.signal.aborted) {
            try { job.controller.abort(); } catch {}
          }
        }, 6000);
      }
    };
    signal?.addEventListener('abort', onSubscriberAbort, { once: true });

    try {
      const abortPromise = signal
        ? new Promise<never>((_, reject) => {
            if (signal.aborted) {
              const e: any = new Error('Download cancelled.');
              e.name = 'AbortError';
              e.statusCode = 499;
              reject(e);
              return;
            }
            signal.addEventListener(
              'abort',
              () => {
                const e: any = new Error('Download cancelled.');
                e.name = 'AbortError';
                e.statusCode = 499;
                reject(e);
              },
              { once: true }
            );
          })
        : null;

      return await (abortPromise ? Promise.race([job.promise, abortPromise]) : job.promise);
    } finally {
      if (disconnectAbortTimer) clearTimeout(disconnectAbortTimer);
      signal?.removeEventListener('abort', onSubscriberAbort);
      if (!detached) {
        detached = true;
        job.subscribers = Math.max(0, job.subscribers - 1);
      }
    }
  }

  function streamWatchMp4File(
    req: Request,
    res: Response,
    opts: {
      filePath: string;
      source: string;
      quality?: WatchDownloadQuality;
      packVersion: number;
      durationSeconds: number;
      disposition: string;
    }
  ) {
    const stat = fs.statSync(opts.filePath);
    const total = stat.size;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Nova-Download-Source', opts.source);
    res.setHeader('X-Nova-Video-Quality', opts.quality || '720p');
    res.setHeader('X-Nova-Offline-Pack-Version', String(opts.packVersion));
    res.setHeader('X-Nova-Audio-Duration', String(Math.round(opts.durationSeconds || 0)));
    res.setHeader('Content-Disposition', opts.disposition);
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Nova-Download-Source, X-Nova-Video-Quality, X-Nova-Offline-Pack-Version, X-Nova-Audio-Duration, Content-Disposition, Content-Length, Content-Range'
    );

    const pipeFileRange = (start?: number, end?: number) => {
      const readStream =
        start !== undefined && end !== undefined
          ? fs.createReadStream(opts.filePath, { start, end })
          : fs.createReadStream(opts.filePath);
      readStream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      res.on('close', () => {
        readStream.destroy();
      });
      readStream.pipe(res);
    };

    const range = req.headers.range;
    if (range && typeof range === 'string') {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = Math.min(total - 1, Math.max(0, parseInt(match[1], 10) || 0));
        const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
        const chunkSize = Math.max(1, end - start + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunkSize));
        pipeFileRange(start, end);
        return;
      }
    }

    res.status(200);
    res.setHeader('Content-Length', String(total));
    pipeFileRange();
  }

  app.get('/api/youtube/stream/:videoId', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      res.status(400).json({ error: 'Valid 11-character YouTube videoId is required.' });
      return;
    }

    const title = String(req.query.title || `NOVA Watch Video ${videoId}`).trim().slice(0, 140);
    const channel = String(req.query.channel || 'NOVA Watch').trim().slice(0, 80);
    const isShort = String(req.query.isShort || '') === '1' || String(req.query.isShort || '') === 'true';
    const thumbUrl = String(req.query.thumb || '').trim();
    const streamQuality = normalizeWatchDownloadQuality(req.query.quality, '720p');
    const startSec = Math.max(0, Math.floor(Number(req.query.start || 0) || 0));
    const fastOnly = String(req.query.fast || '') === '1';

    const reqAbort = new AbortController();
    const onReqClose = () => {
      if (!res.writableEnded) reqAbort.abort();
    };
    req.on('close', onReqClose);

    try {
      // Fast path 1: already cached authentic direct MP4 at the EXACT requested quality -> serve with Range support
      const cached = startSec === 0 ? getCachedWatchMp4Info(videoId, streamQuality) : null;
      if (cached) {
        const resolved = await ensureWatchOfflineVideoFile({
          videoId,
          title,
          channel,
          isShort,
          quality: cached.quality,
          thumbUrl,
          signal: reqAbort.signal
        });
        streamWatchMp4File(req, res, {
          filePath: resolved.filePath,
          source: resolved.source,
          quality: resolved.quality,
          packVersion: resolved.packVersion,
          durationSeconds: resolved.durationSeconds,
          disposition: 'inline'
        });
        return;
      }

      // Fast path 2: resolve the EXACT requested quality (never silently force 360p progressive for 480p/720p/1080p)
      const directInfo = await resolveYouTubeDirectStreamUrl(videoId, reqAbort.signal, streamQuality);
      if (!directInfo?.url && fastOnly) {
        res.status(422).json({
          error: 'Direct server stream unavailable right now; switching to instant shielded player.',
          fallback: 'shielded'
        });
        return;
      }
      if (directInfo?.url && !directInfo.audioUrl && startSec === 0) {
        const proxied = await proxyYouTubeDirectStreamRange(
          req,
          res,
          directInfo.url,
          directInfo.durationSeconds,
          directInfo.resolvedQuality || streamQuality
        );
        if (proxied) return;
      }

      // Fast path 2b: for adaptive HD streams (> 5 min) or explicit timestamp seek (?start=),
      // stream live fragmented MP4 via ffmpeg in <1s without waiting to buffer the whole file first
      const reqRangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      const isShortProbeRange = reqRangeHeader === 'bytes=0-1';
      if (
        directInfo?.url &&
        directInfo.audioUrl &&
        !isShortProbeRange &&
        ((directInfo.durationSeconds || 0) > 300 || startSec > 0)
      ) {
        const resolvedQ = directInfo.resolvedQuality || streamQuality;
        const ffArgs: string[] = [
          '-v', 'error',
          '-analyzeduration', '500000',
          '-probesize', '500000',
          '-reconnect', '1',
          '-reconnect_streamed', '1',
          '-reconnect_delay_max', '2',
          ...(startSec > 0 ? ['-ss', String(startSec)] : []),
          '-i', directInfo.url,
          '-analyzeduration', '500000',
          '-probesize', '500000',
          '-reconnect', '1',
          '-reconnect_streamed', '1',
          '-reconnect_delay_max', '2',
          ...(startSec > 0 ? ['-ss', String(startSec)] : []),
          '-i', directInfo.audioUrl,
          '-c:v', 'copy',
          '-c:a', 'copy',
          '-f', 'mp4',
          '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
          'pipe:1'
        ];

        const ffProc = spawn('ffmpeg', ffArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
        let headersSent = false;
        const cleanupProc = () => {
          try { ffProc.kill('SIGKILL'); } catch {}
        };
        const onAbort = () => cleanupProc();
        reqAbort.signal.addEventListener('abort', onAbort, { once: true });

        await new Promise<void>((resolve, reject) => {
          let stderrTail = '';
          ffProc.stderr.on('data', (d: Buffer) => {
            stderrTail = (stderrTail + d.toString()).slice(-400);
          });
          ffProc.stdout.on('data', (chunk: Buffer) => {
            if (!headersSent) {
              headersSent = true;
              res.status(200);
              res.setHeader('Content-Type', 'video/mp4');
              res.setHeader('Accept-Ranges', 'none');
              res.setHeader('Cache-Control', 'no-store');
              res.setHeader('Content-Disposition', 'inline');
              res.setHeader('X-Nova-Download-Source', 'youtube-direct');
              res.setHeader('X-Nova-Stream-Mode', 'live-frag');
              res.setHeader('X-Nova-Video-Quality', resolvedQ);
              res.setHeader('X-Nova-Audio-Duration', String(Math.round(directInfo.durationSeconds || 0)));
              res.setHeader(
                'Access-Control-Expose-Headers',
                'X-Nova-Download-Source, X-Nova-Stream-Mode, X-Nova-Video-Quality, X-Nova-Audio-Duration'
              );
            }
            if (!res.destroyed && !res.writableEnded) {
              const ok = res.write(chunk);
              if (!ok) {
                ffProc.stdout.pause();
                res.once('drain', () => ffProc.stdout.resume());
              }
            }
          });
          ffProc.on('error', (err) => {
            reqAbort.signal.removeEventListener('abort', onAbort);
            if (!headersSent) reject(err);
            else {
              if (!res.writableEnded) res.end();
              resolve();
            }
          });
          ffProc.on('close', (code) => {
            reqAbort.signal.removeEventListener('abort', onAbort);
            if (!headersSent && !reqAbort.signal.aborted) {
              reject(new Error(stderrTail || `ffmpeg exited (${code})`));
            } else {
              if (!res.writableEnded) res.end();
              resolve();
            }
          });
        });
        return;
      }

      // Fast path 3: parallel download + mux authentic YouTube video+audio at exact quality (<= 25 min videos)
      const { filePath, source, quality, packVersion, durationSeconds } = await ensureWatchOfflineVideoFile({
        videoId,
        title,
        channel,
        isShort,
        quality: streamQuality,
        thumbUrl,
        signal: reqAbort.signal
      });

      streamWatchMp4File(req, res, {
        filePath,
        source,
        quality,
        packVersion,
        durationSeconds,
        disposition: 'inline'
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || reqAbort.signal.aborted) {
        if (!res.headersSent) res.status(499).end();
        return;
      }
      if (Number(err?.statusCode) !== 422) {
        console.error('[NOVA Watch Stream Error]', err?.message || err);
      }
      if (!res.headersSent) {
        res.status(Number(err?.statusCode) || 500).json({
          error: err?.message || 'Unable to stream video right now. Please try again.'
        });
      }
    } finally {
      req.off('close', onReqClose);
    }
  });

  app.post('/api/youtube/download/:videoId/prepare', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      res.status(400).json({ error: 'Valid 11-character YouTube videoId is required.' });
      return;
    }

    const title = String(req.query.title || req.body?.title || `NOVA Watch Video ${videoId}`).trim().slice(0, 140);
    const channel = String(req.query.channel || req.body?.channel || 'NOVA Watch').trim().slice(0, 80);
    const isShort =
      String(req.query.isShort || req.body?.isShort || '') === '1' ||
      String(req.query.isShort || req.body?.isShort || '') === 'true';
    const thumbUrl = String(req.query.thumb || req.body?.thumb || '').trim();
    const quality = normalizeWatchDownloadQuality(req.query.quality || req.body?.quality, '720p');
    const cacheKey = buildWatchCacheKey(videoId, quality);

    const cached = getCachedWatchMp4Info(videoId, quality);
    if (cached) {
      let durationSeconds = cached.durationSeconds;
      if (!durationSeconds) {
        durationSeconds = await probeMediaDurationSeconds(cached.filePath);
      }
      markWatchChunkReadActive(cacheKey, 60000);
      res.json({
        status: 'ready',
        videoId,
        quality: cached.quality,
        source: cached.source,
        packVersion: cached.packVersion,
        durationSeconds,
        sizeBytes: cached.sizeBytes
      });
      return;
    }

    const finalPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.mp4`);
    const metaPath = path.join(WATCH_CACHE_DIR, `${cacheKey}.meta.json`);
    if (fs.existsSync(finalPath)) {
      try { fs.unlinkSync(finalPath); } catch {}
      try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch {}
    }

    const job = startOrJoinWatchPrepareJob({
      videoId,
      title,
      channel,
      isShort,
      quality,
      thumbUrl,
      detachedPoller: true
    });

    res.status(202).json({
      status: 'preparing',
      videoId,
      quality: job.quality,
      phase: job.phase,
      progress: job.progress
    });
  });

  app.get('/api/youtube/download/:videoId/status', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      res.status(400).json({ error: 'Valid 11-character YouTube videoId is required.' });
      return;
    }

    const quality = normalizeWatchDownloadQuality(req.query.quality, '720p');
    const cacheKey = buildWatchCacheKey(videoId, quality);

    const cached = getCachedWatchMp4Info(videoId, quality);
    if (cached) {
      let durationSeconds = cached.durationSeconds;
      if (!durationSeconds) {
        durationSeconds = await probeMediaDurationSeconds(cached.filePath);
      }
      markWatchChunkReadActive(cacheKey, 60000);
      res.json({
        status: 'ready',
        videoId,
        quality: cached.quality,
        source: cached.source,
        packVersion: cached.packVersion,
        durationSeconds,
        sizeBytes: cached.sizeBytes
      });
      return;
    }

    const active = inFlightWatchDownloads.get(cacheKey);
    if (active && !active.controller.signal.aborted) {
      active.lastPolledAt = Date.now();
      res.json({
        status: 'preparing',
        videoId,
        quality: active.quality,
        phase: active.phase,
        progress: active.progress
      });
      return;
    }

    const failed = watchJobFailures.get(cacheKey);
    if (failed && failed.expiresAt > Date.now()) {
      res.json({
        status: 'failed',
        videoId,
        quality,
        error: failed.error
      });
      return;
    }

    res.json({ status: 'idle', videoId, quality });
  });

  app.post('/api/youtube/download/:videoId/cancel', (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      res.status(400).json({ error: 'Valid 11-character YouTube videoId is required.' });
      return;
    }

    const rawQuality = req.query.quality || req.body?.quality;
    if (rawQuality) {
      const quality = normalizeWatchDownloadQuality(rawQuality, '720p');
      const cacheKey = buildWatchCacheKey(videoId, quality);
      const active = inFlightWatchDownloads.get(cacheKey);
      if (active) {
        try { active.controller.abort(); } catch {}
        inFlightWatchDownloads.delete(cacheKey);
      }
      watchJobFailures.delete(cacheKey);
    } else {
      for (const [k, active] of inFlightWatchDownloads.entries()) {
        if (k === videoId || k.startsWith(`${videoId}_`)) {
          try { active.controller.abort(); } catch {}
          inFlightWatchDownloads.delete(k);
        }
      }
      for (const k of watchJobFailures.keys()) {
        if (k === videoId || k.startsWith(`${videoId}_`)) {
          watchJobFailures.delete(k);
        }
      }
    }
    res.json({ ok: true, cancelled: true, videoId });
  });

  app.get('/api/youtube/download/:videoId', async (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '').trim();
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      res.status(400).json({ error: 'Valid 11-character YouTube videoId is required.' });
      return;
    }

    const title = String(req.query.title || `NOVA Watch Video ${videoId}`).trim().slice(0, 140);
    const channel = String(req.query.channel || 'NOVA Watch').trim().slice(0, 80);
    const isShort = String(req.query.isShort || '') === '1' || String(req.query.isShort || '') === 'true';
    const thumbUrl = String(req.query.thumb || '').trim();
    const requestedQuality = normalizeWatchDownloadQuality(req.query.quality, '720p');
    const cacheKey = buildWatchCacheKey(videoId, requestedQuality);

    const reqAbort = new AbortController();
    const onReqClose = () => {
      if (!res.writableEnded) reqAbort.abort();
    };
    req.on('close', onReqClose);

    try {
      markWatchChunkReadActive(cacheKey, 60000);
      const { filePath, source, quality, packVersion, durationSeconds } = await ensureWatchOfflineVideoFile({
        videoId,
        title,
        channel,
        isShort,
        quality: requestedQuality,
        thumbUrl,
        signal: reqAbort.signal
      });

      const safeName = sanitizeHttpDispositionAsciiFilename(title, `nova_watch_${videoId}`);

      streamWatchMp4File(req, res, {
        filePath,
        source,
        quality,
        packVersion,
        durationSeconds,
        disposition: `attachment; filename="${safeName}.mp4"`
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || reqAbort.signal.aborted) {
        if (!res.headersSent) res.status(499).end();
        return;
      }
      if (Number(err?.statusCode) !== 422) {
        console.error('[NOVA Watch Download Error]', err?.message || err);
      }
      if (!res.headersSent) {
        res.status(Number(err?.statusCode) || 500).json({
          error: err?.message || 'Unable to prepare video download right now. Please try again.'
        });
      }
    } finally {
      req.off('close', onReqClose);
    }
  });

  // GOOGLE-STYLE LIVE AUTOCOMPLETE SUGGESTIONS
  app.get('/api/web-search/suggest', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length > 120) {
      res.json({ success: true, suggestions: [] });
      return;
    }

    const suggestKey = `suggest:${q.toLowerCase()}`;
    const cachedSuggest = getCachedResult<string[]>(suggestKey);
    if (cachedSuggest) {
      res.json({ success: true, suggestions: cachedSuggest });
      return;
    }

    let suggestions: string[] = [];
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1600);
    try {
      const r = await fetch(
        `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`,
        { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOVA-Search/1.0' } }
      );
      if (r.ok) {
        const data: any = await r.json();
        if (Array.isArray(data) && Array.isArray(data[1])) {
          suggestions = data[1]
            .map((s: any) => String(s || '').trim())
            .filter(Boolean)
            .slice(0, 8);
        }
      }
    } catch {} finally {
      clearTimeout(t);
    }

    if (suggestions.length === 0) {
      const wCtrl = new AbortController();
      const wt = setTimeout(() => wCtrl.abort(), 1500);
      try {
        const wr = await fetch(
          `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=7&format=json`,
          { signal: wCtrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } }
        );
        if (wr.ok) {
          const wdata: any = await wr.json();
          if (Array.isArray(wdata) && Array.isArray(wdata[1])) {
            suggestions = wdata[1]
              .map((s: any) => String(s || '').trim())
              .filter(Boolean)
              .slice(0, 8);
          }
        }
      } catch {} finally {
        clearTimeout(wt);
      }
    }

    setCachedResult(suggestKey, suggestions, 120000);
    res.json({ success: true, suggestions });
  });

  // GOOGLE-STYLE LIVE WEB SEARCH (Instant Tools + Knowledge + Images + News + Books + Places/Maps + Videos + PAA + Admin Audit Log)
  app.get('/api/web-search', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    const searcherUid = String(req.query.uid || '').trim();
    if (!q) {
      res.json({
        success: true,
        query: '',
        instantTool: null,
        instantAnswer: null,
        results: [],
        videos: [],
        images: [],
        news: [],
        books: [],
        places: [],
        peopleAlsoAsk: [],
        relatedSearches: []
      });
      return;
    }

    if (searcherUid) {
      recordSearchAudit(searcherUid, q, 'web');
    }

    const webCacheKey = `web:v5:${q.toLowerCase()}`;
    const cachedWeb = getCachedResult<any>(webCacheKey);
    if (cachedWeb) {
      res.json(cachedWeb);
      return;
    }

    let instantAnswer: { heading: string; abstract: string; url: string; source: string; image?: string } | null = null;
    const setInstantAnswer = (val: { heading: string; abstract: string; url: string; source: string; image?: string }) => {
      instantAnswer = val;
    };
    let instantTool: any = null;
    const officialSites: RankedWebResultItem[] = [];
    const diverseWebSites: RankedWebResultItem[] = [];
    const referenceResults: RankedWebResultItem[] = [];
    let videos: any[] = [];
    const images: Array<{ title: string; thumbUrl: string; fullUrl: string; sourceUrl: string; source: string }> = [];
    const news: Array<{ title: string; url: string; publisher: string; publishedAt: string; snippet: string }> = [];
    const books: Array<{ title: string; author: string; year?: number; coverUrl?: string; url: string }> = [];
    const places: Array<{ name: string; displayName: string; lat: number; lon: number; type: string; osmUrl: string }> = [];

    const stripTags = (html: string) =>
      decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

    const extractHtmlTitleAndDesc = async (targetUrl: string, timeoutMs = 1350): Promise<{ title?: string; description?: string; finalUrl: string } | null> => {
      if (!isPublicWebUrl(targetUrl)) return null;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const resp = await fetch(targetUrl, {
          signal: ctrl.signal,
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml'
          }
        });
        if (!resp.ok) return null;
        const ct = String(resp.headers.get('content-type') || '');
        if (!ct.includes('text/html')) return { finalUrl: resp.url || targetUrl };
        const html = (await resp.text()).slice(0, 65000);
        const titleRaw = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
        const descRaw =
          html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i)?.[1]
          || html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i)?.[1]
          || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["']/i)?.[1]
          || '';
        return {
          title: stripTags(titleRaw).slice(0, 140) || undefined,
          description: stripTags(descRaw).slice(0, 240) || undefined,
          finalUrl: resp.url || targetUrl
        };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const wmoDescription = (code: number): string => {
      if (code === 0) return 'Clear Sky';
      if (code <= 3) return 'Partly Cloudy';
      if (code <= 48) return 'Foggy';
      if (code <= 57) return 'Drizzle';
      if (code <= 67) return 'Rain';
      if (code <= 77) return 'Snow';
      if (code <= 82) return 'Rain Showers';
      if (code <= 86) return 'Snow Showers';
      if (code >= 95) return 'Thunderstorm';
      return 'Fair Weather';
    };

    const LANG_CODES: Record<string, string> = {
      hindi: 'hi', hi: 'hi',
      english: 'en', en: 'en',
      spanish: 'es', es: 'es',
      french: 'fr', fr: 'fr',
      german: 'de', de: 'de',
      japanese: 'ja', ja: 'ja',
      korean: 'ko', ko: 'ko',
      chinese: 'zh-CN', zh: 'zh-CN',
      arabic: 'ar', ar: 'ar',
      russian: 'ru', ru: 'ru',
      portuguese: 'pt', pt: 'pt',
      italian: 'it', it: 'it',
      bengali: 'bn', bn: 'bn',
      tamil: 'ta', ta: 'ta',
      telugu: 'te', te: 'te',
      marathi: 'mr', mr: 'mr',
      punjabi: 'pa', pa: 'pa',
      urdu: 'ur', ur: 'ur',
      gujarati: 'gu', gu: 'gu'
    };

    const STATIC_RATES_USD: Record<string, number> = {
      USD: 1, INR: 84.5, EUR: 0.92, GBP: 0.78, JPY: 154, AUD: 1.52, CAD: 1.39,
      CHF: 0.88, CNY: 7.22, AED: 3.67, SGD: 1.34, SAR: 3.75, PKR: 278, BDT: 119.5, NPR: 135.2
    };

    const parsedIntent = parseGoogleInstantToolQuery(q);
    if (parsedIntent?.kind === 'calculator') {
      instantTool = {
        type: 'calculator',
        expression: parsedIntent.expression,
        result: String(parsedIntent.numericResult),
        numericResult: parsedIntent.numericResult
      };
    } else if (parsedIntent?.kind === 'unit_converter') {
      instantTool = {
        type: 'unit_converter',
        category: parsedIntent.category,
        amount: parsedIntent.amount,
        fromUnit: parsedIntent.fromUnit,
        toUnit: parsedIntent.toUnit,
        result: parsedIntent.result
      };
    } else if (parsedIntent?.kind === 'timer') {
      instantTool = {
        type: 'timer',
        initialSeconds: parsedIntent.initialSeconds,
        label: parsedIntent.label,
        isStopwatch: parsedIntent.isStopwatch
      };
    } else if (parsedIntent?.kind === 'color') {
      instantTool = {
        type: 'color',
        hex: parsedIntent.hex,
        rgb: parsedIntent.rgb,
        hsl: parsedIntent.hsl
      };
    } else if (parsedIntent?.kind === 'timezone') {
      instantTool = {
        type: 'timezone',
        city: parsedIntent.city,
        timeZone: parsedIntent.timeZone,
        regionLabel: parsedIntent.regionLabel
      };
    } else if (parsedIntent?.kind === 'password') {
      instantTool = {
        type: 'password',
        defaultLength: parsedIntent.defaultLength
      };
    }

    const directSite = extractDirectSiteCandidate(q);
    const siteScope = parseSiteScopedQuery(q);

    const searchTasks: Promise<any>[] = [
      // 0A. Direct Official Domain & Clearbit Brand-to-Website Resolver
      (async () => {
        if (directSite) {
          const meta = await extractHtmlTitleAndDesc(directSite.url, 1600);
          officialSites.push({
            title: meta?.title || `${directSite.domain} — Official Website`,
            url: meta?.finalUrl || directSite.url,
            snippet: meta?.description || `Open ${directSite.domain} directly inside NOVA Web Browser.`,
            displayUrl: directSite.displayUrl,
            source: 'Official Site',
            favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(directSite.domain)}&sz=64`
          });
        }

        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1600);
        try {
          const cleanCompanyQ = q.replace(/\b(official|website|site|login|app|download)\b/gi, '').trim() || q;
          const cbRes = await fetch(
            `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(cleanCompanyQ)}`,
            { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOVA-Search/1.0' } }
          );
          if (cbRes.ok) {
            const list: any = await cbRes.json();
            if (Array.isArray(list)) {
              const topCompanies = list.slice(0, 3);
              await Promise.allSettled(
                topCompanies.map(async (comp: any, idx: number) => {
                  const domain = String(comp?.domain || '').trim().toLowerCase();
                  const name = String(comp?.name || domain).trim();
                  if (!domain || !domain.includes('.')) return;
                  const targetUrl = `https://${domain}/`;
                  const meta = idx === 0 ? await extractHtmlTitleAndDesc(targetUrl, 1200) : null;
                  const item: RankedWebResultItem = {
                    title: meta?.title || `${name} — Official Website (${domain})`,
                    url: meta?.finalUrl || targetUrl,
                    snippet: meta?.description || `Visit the official website of ${name} (${domain}). Opens right inside NOVA.`,
                    displayUrl: domain,
                    source: idx === 0 ? 'Official Site' : 'Brand Website',
                    favicon: typeof comp?.logo === 'string' && comp.logo.startsWith('http') ? comp.logo : undefined
                  };
                  if (idx === 0) officialSites.push(item);
                  else diverseWebSites.push(item);
                })
              );
            }
          }
        } catch {} finally {
          clearTimeout(t);
        }
      })(),
      // 0B. Wikidata P856 Official Website Property Lookup (covers orgs, portals, universities, products)
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1800);
        try {
          const wdSearch = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&format=json&limit=3`,
            { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } }
          );
          if (!wdSearch.ok) return;
          const wdJson: any = await wdSearch.json();
          const ids = Array.isArray(wdJson?.search) ? wdJson.search.map((s: any) => s.id).filter(Boolean) : [];
          if (ids.length === 0) return;

          const entRes = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(ids.join('|'))}&props=claims|labels|descriptions&languages=en&format=json`,
            { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } }
          );
          if (!entRes.ok) return;
          const entJson: any = await entRes.json();
          const entities = entJson?.entities ? Object.values(entJson.entities) : [];
          for (const ent of entities as any[]) {
            const label = String(ent?.labels?.en?.value || q);
            const desc = String(ent?.descriptions?.en?.value || '');
            const claims = ent?.claims?.P856;
            if (Array.isArray(claims)) {
              for (const cl of claims.slice(0, 1)) {
                const rawSite = String(cl?.mainsnak?.datavalue?.value || '').trim();
                if (rawSite && isPublicWebUrl(rawSite)) {
                  const host = new URL(rawSite).hostname.replace(/^www\./, '');
                  diverseWebSites.unshift({
                    title: `${label} (${host})`,
                    url: rawSite,
                    snippet: desc ? `${label} — ${desc}. Official portal at ${host}.` : `Official website for ${label} (${host}).`,
                    displayUrl: host,
                    source: 'Official Portal',
                    favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
                  });
                }
              }
            }
          }
        } catch {} finally {
          clearTimeout(t);
        }
      })(),
      // 0C. Bing News RSS Live Search (Unwraps real publisher URLs like Indian Express, TechCrunch, NDTV, Forbes, etc.)
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2100);
        try {
          const bingRss = `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&cc=IN&setlang=en`;
          const r = await fetch(bingRss, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) NOVA-Search/1.0' }
          });
          if (r.ok) {
            const xml = await r.text();
            const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
            let added = 0;
            for (const m of matches) {
              if (added >= 8) break;
              const block = m[1] || '';
              const titleRaw = (block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1]
                || block.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
                || '').trim();
              const linkRaw = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
              const descRaw = (block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i)?.[1]
                || block.match(/<description>([\s\S]*?)<\/description>/i)?.[1]
                || '').trim();
              const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').trim();
              const sourceTag = (block.match(/<News:Source[^>]*>([\s\S]*?)<\/News:Source>/i)?.[1] || '').trim();
              if (!titleRaw || !linkRaw) continue;

              const realUrl = extractBingNewsRealUrl(linkRaw);
              if (!isPublicWebUrl(realUrl)) continue;
              const host = new URL(realUrl).hostname.replace(/^www\./, '');
              const title = stripTags(titleRaw);
              const snippet = stripTags(descRaw).slice(0, 210) || title;
              const publisher = stripTags(sourceTag) || host;

              diverseWebSites.push({
                title,
                url: realUrl,
                snippet,
                displayUrl: `${host}`,
                source: publisher,
                category: 'news',
                favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
              });
              news.push({
                title,
                url: realUrl,
                publisher,
                publishedAt: pubDate ? new Date(pubDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recent',
                snippet
              });
              added++;
            }
          }
        } catch {} finally {
          clearTimeout(t);
        }
      })(),
      // 0C-2. Broad Live Web Index (DuckDuckGo HTML + DuckDuckGo Lite + Reddit live discussions)
      (async () => {
        await Promise.allSettled([
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 2200);
            try {
              const r = await fetch(
                `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
                {
                  signal: ctrl.signal,
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    Accept: 'text/html',
                    'Accept-Language': 'en-IN,en;q=0.9'
                  }
                }
              );
              if (r.ok) {
                const html = await r.text();
                const parsedWeb = parseDuckDuckGoHtmlResults(html, 7);
                for (const item of parsedWeb) {
                  diverseWebSites.push({ ...item, category: 'web' });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 2200);
            try {
              const r = await fetch(
                `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`,
                {
                  signal: ctrl.signal,
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    Accept: 'text/html',
                    'Accept-Language': 'en-IN,en;q=0.9'
                  }
                }
              );
              if (r.ok) {
                const html = await r.text();
                const parsedLite = parseDuckDuckGoLiteResults(html, 7);
                for (const item of parsedLite) {
                  diverseWebSites.push({ ...item, category: 'web' });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 2200);
            try {
              const r = await fetch(
                `https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss&setlang=en-IN&cc=IN`,
                {
                  signal: ctrl.signal,
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
                    'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8'
                  }
                }
              );
              if (r.ok) {
                const xml = await r.text();
                const parsedBing = parseBingRssSearchResults(xml, 9);
                for (const item of parsedBing) {
                  diverseWebSites.push({ ...item, category: 'web' });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 1800);
            try {
              const r = await fetch(
                `https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&sort=relevance&limit=4`,
                {
                  signal: ctrl.signal,
                  headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' }
                }
              );
              if (r.ok) {
                const d: any = await r.json();
                const children = Array.isArray(d?.data?.children) ? d.data.children : [];
                for (const child of children) {
                  const post = child?.data;
                  const title = stripTags(String(post?.title || ''));
                  const permalink = String(post?.permalink || '').trim();
                  if (!title || !permalink) continue;
                  const url = `https://www.reddit.com${permalink}`;
                  const sub = String(post?.subreddit_name_prefixed || 'Reddit');
                  const score = Number(post?.score || 0);
                  const numComments = Number(post?.num_comments || 0);
                  const selftext = stripTags(String(post?.selftext || '')).slice(0, 140);
                  diverseWebSites.push({
                    title,
                    url,
                    snippet: selftext ? `${sub} • ${selftext}` : `${sub} community discussion • ${score} upvotes · ${numComments} comments`,
                    displayUrl: `reddit.com/${sub}`,
                    source: `Reddit · ${sub}`,
                    category: 'discussion',
                    favicon: 'https://www.reddit.com/favicon.ico'
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })()
        ]);
      })(),
      // 0D. Multi-Source Dev APIs (only triggered for coding/dev/tech queries so consumer queries stay clean)
      ...(isCodingOrTechSearchQuery(q)
        ? [
            (async () => {
              await Promise.allSettled([
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 1600);
            try {
              const r = await fetch(
                `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&hitsPerPage=4`,
                { signal: ctrl.signal }
              );
              if (r.ok) {
                const d: any = await r.json();
                for (const h of Array.isArray(d?.hits) ? d.hits : []) {
                  const target = String(h?.url || (h?.objectID ? `https://news.ycombinator.com/item?id=${h.objectID}` : ''));
                  const title = stripTags(String(h?.title || h?.story_title || ''));
                  if (!title || !isPublicWebUrl(target)) continue;
                  const host = new URL(target).hostname.replace(/^www\./, '');
                  diverseWebSites.push({
                    title,
                    url: target,
                    snippet: `${title} — Featured discussion & web article (${host}).`,
                    displayUrl: host,
                    source: host,
                    category: 'discussion',
                    favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 1600);
            try {
              const r = await fetch(
                `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=3`,
                { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } }
              );
              if (r.ok) {
                const d: any = await r.json();
                for (const repo of Array.isArray(d?.items) ? d.items : []) {
                  if (!repo?.html_url) continue;
                  diverseWebSites.push({
                    title: `${repo.full_name} — GitHub Repository`,
                    url: String(repo.html_url),
                    snippet: String(repo.description || `Open source repository by ${repo.owner?.login || 'developer'} (${repo.stargazers_count || 0} stars).`).slice(0, 200),
                    displayUrl: `github.com/${repo.full_name}`,
                    source: 'GitHub',
                    category: 'dev',
                    favicon: 'https://github.com/favicon.ico'
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 1600);
            try {
              const r = await fetch(
                `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(q)}&site=stackoverflow&pagesize=3`,
                { signal: ctrl.signal }
              );
              if (r.ok) {
                const d: any = await r.json();
                for (const item of Array.isArray(d?.items) ? d.items : []) {
                  if (!item?.link || !item?.title) continue;
                  diverseWebSites.push({
                    title: stripTags(String(item.title)),
                    url: String(item.link),
                    snippet: `StackOverflow Q&A • ${item.answer_count || 0} answers • Score ${item.score || 0}`,
                    displayUrl: 'stackoverflow.com',
                    source: 'StackOverflow',
                    category: 'dev',
                    favicon: 'https://stackoverflow.com/favicon.ico'
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 1600);
            try {
              const r = await fetch(
                `https://developer.mozilla.org/api/v1/search?q=${encodeURIComponent(q)}&locale=en-US`,
                { signal: ctrl.signal }
              );
              if (r.ok) {
                const d: any = await r.json();
                for (const doc of (Array.isArray(d?.documents) ? d.documents : []).slice(0, 2)) {
                  if (!doc?.mdn_url || !doc?.title) continue;
                  const full = `https://developer.mozilla.org${doc.mdn_url}`;
                  diverseWebSites.push({
                    title: `${doc.title} — MDN Web Docs`,
                    url: full,
                    snippet: stripTags(String(doc.summary || `${doc.title} documentation on MDN.`)),
                    displayUrl: 'developer.mozilla.org',
                    source: 'MDN Docs',
                    category: 'dev',
                    favicon: 'https://developer.mozilla.org/favicon-48x48.png'
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })()
        ]);
      })()
          ]
        : []),
      // 1. DuckDuckGo Instant Answer JSON API
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
          const r = await fetch(ddgUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOVA-Search/1.0' } });
          if (r.ok) {
            const data: any = await r.json();
            if (data?.AbstractText) {
              setInstantAnswer({
                heading: String(data.Heading || q),
                abstract: String(data.AbstractText),
                url: String(data.AbstractURL || ''),
                source: String(data.AbstractSource || 'Reference'),
                image: data.Image ? (String(data.Image).startsWith('http') ? String(data.Image) : `https://duckduckgo.com${data.Image}`) : undefined
              });
            }
            if (Array.isArray(data?.RelatedTopics)) {
              for (const topic of data.RelatedTopics) {
                if (topic?.FirstURL && topic?.Text && referenceResults.length < 4) {
                  const text = String(topic.Text);
                  const splitIdx = text.indexOf(' - ');
                  const title = splitIdx > 0 ? text.slice(0, splitIdx) : text.slice(0, 70);
                  referenceResults.push({
                    title,
                    url: String(topic.FirstURL),
                    snippet: text,
                    displayUrl: String(topic.FirstURL).replace(/^https?:\/\//, '').slice(0, 60),
                    source: 'Reference'
                  });
                }
              }
            }
          }
        } finally {
          clearTimeout(t);
        }
      })(),
      // 2. Wikipedia Open Live Search API (Capped trailing reference only, never floods SERP)
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&utf8=1&srlimit=3`;
          const r = await fetch(wikiUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } });
          if (r.ok) {
            const data: any = await r.json();
            const items = Array.isArray(data?.query?.search) ? data.query.search : [];
            for (const item of items) {
              const title = String(item?.title || '').trim();
              if (!title) continue;
              const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
              referenceResults.push({
                title: `${title} — Wikipedia`,
                url: pageUrl,
                snippet: stripTags(item?.snippet || '') || `${title} encyclopedia overview on Wikipedia.`,
                displayUrl: `en.wikipedia.org/wiki/${title.replace(/\s+/g, '_')}`,
                source: 'Wikipedia',
                favicon: 'https://en.wikipedia.org/favicon.ico'
              });
            }
          }
        } finally {
          clearTimeout(t);
        }
      })(),
      // 3. YouTube live video search
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2200);
        try {
          const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
          const r = await fetch(ytUrl, {
            signal: ctrl.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9'
            }
          });
          if (r.ok) {
            const html = await r.text();
            videos = parseYouTubeSearchHtml(html, 8);
          }
        } finally {
          clearTimeout(t);
        }
      })(),
      // 4. Openverse + Wikimedia live Image Search
      (async () => {
        await Promise.allSettled([
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 2000);
            try {
              const ovUrl = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=8`;
              const r = await fetch(ovUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } });
              if (r.ok) {
                const data: any = await r.json();
                for (const item of Array.isArray(data?.results) ? data.results : []) {
                  const thumbUrl = String(item?.thumbnail || item?.url || '');
                  const fullUrl = String(item?.url || thumbUrl);
                  if (!thumbUrl) continue;
                  images.push({
                    title: String(item?.title || q).slice(0, 100),
                    thumbUrl,
                    fullUrl,
                    sourceUrl: String(item?.foreign_landing_url || fullUrl),
                    source: String(item?.source || 'Openverse Web')
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })(),
          (async () => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 2000);
            try {
              const imgApiUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=8&prop=pageimages|info&inprop=url&pithumbsize=520&piprop=thumbnail|original&format=json&origin=*`;
              const r = await fetch(imgApiUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } });
              if (r.ok) {
                const data: any = await r.json();
                const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
                for (const p of pages as any[]) {
                  const thumbUrl = String(p?.thumbnail?.source || '');
                  if (!thumbUrl) continue;
                  const fullUrl = String(p?.original?.source || thumbUrl);
                  const title = String(p?.title || q);
                  const sourceUrl = String(p?.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`);
                  images.push({
                    title,
                    thumbUrl,
                    fullUrl,
                    sourceUrl,
                    source: 'Wikimedia'
                  });
                }
              }
            } finally {
              clearTimeout(t);
            }
          })()
        ]);
      })(),
      // 5. Google News RSS live feed
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const newsRssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;
          const r = await fetch(newsRssUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOVA-Search/1.0' } });
          if (r.ok) {
            const xml = await r.text();
            const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
            for (const m of itemMatches) {
              if (news.length >= 10) break;
              const block = m[1] || '';
              const titleRaw = (block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1]
                || block.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
                || '').trim();
              const linkRaw = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
              const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').trim();
              const sourceName = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || 'News').trim();
              const descRaw = (block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i)?.[1]
                || block.match(/<description>([\s\S]*?)<\/description>/i)?.[1]
                || '').trim();
              if (!titleRaw || !linkRaw) continue;
              const cleanTitle = decodeHtmlEntities(titleRaw);
              news.push({
                title: cleanTitle,
                url: linkRaw,
                publisher: decodeHtmlEntities(sourceName),
                publishedAt: pubDate ? new Date(pubDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recent',
                snippet: stripTags(descRaw).slice(0, 180) || cleanTitle
              });
            }
          }
        } finally {
          clearTimeout(t);
        }
      })(),
      // 6. OpenLibrary Books live search
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const libUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=8`;
          const r = await fetch(libUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } });
          if (r.ok) {
            const data: any = await r.json();
            const docs = Array.isArray(data?.docs) ? data.docs : [];
            for (const d of docs) {
              const title = String(d?.title || '').trim();
              if (!title) continue;
              const author = Array.isArray(d?.author_name) && d.author_name.length > 0 ? String(d.author_name[0]) : 'Unknown Author';
              const year = typeof d?.first_publish_year === 'number' ? d.first_publish_year : undefined;
              const coverId = d?.cover_i;
              const coverUrl = coverId ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : undefined;
              const workKey = d?.key ? `https://openlibrary.org${d.key}` : `https://openlibrary.org/search?q=${encodeURIComponent(title)}`;
              books.push({ title, author, year, coverUrl, url: workKey });
            }
          }
        } finally {
          clearTimeout(t);
        }
      })(),
      // 7. OpenStreetMap Nominatim Places / Maps live search
      (async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const osmUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5`;
          const r = await fetch(osmUrl, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'NOVA-Social-Universe/1.0 (contact@park.co.in)' }
          });
          if (r.ok) {
            const items: any = await r.json();
            if (Array.isArray(items)) {
              for (const item of items) {
                const lat = Number(item?.lat);
                const lon = Number(item?.lon);
                const displayName = String(item?.display_name || '').trim();
                if (!Number.isFinite(lat) || !Number.isFinite(lon) || !displayName) continue;
                places.push({
                  name: displayName.split(',')[0].trim() || q,
                  displayName,
                  lat,
                  lon,
                  type: String(item?.type || item?.class || 'place'),
                  osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=13/${lat}/${lon}`
                });
              }
            }
          }
        } finally {
          clearTimeout(t);
        }
      })()
    ];

    // 8. Conditional Live Instant Tool resolvers (Weather / Currency / Dictionary / Translate)
    if (parsedIntent?.kind === 'currency') {
      searchTasks.push((async () => {
        const { amount, from, to } = parsedIntent;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const r = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, { signal: ctrl.signal });
          if (r.ok) {
            const data: any = await r.json();
            const rate = Number(data?.rates?.[to]);
            if (Number.isFinite(rate) && rate > 0) {
              instantTool = {
                type: 'currency',
                amount,
                from,
                to,
                rate: Math.round(rate * 10000) / 10000,
                result: Math.round(amount * rate * 100) / 100,
                updatedAt: String(data?.time_last_update_utc || '').slice(0, 16)
              };
              return;
            }
          }
        } catch {} finally {
          clearTimeout(t);
        }
        const fromUsd = STATIC_RATES_USD[from] || 1;
        const toUsd = STATIC_RATES_USD[to] || 1;
        const rate = toUsd / fromUsd;
        instantTool = {
          type: 'currency',
          amount,
          from,
          to,
          rate: Math.round(rate * 10000) / 10000,
          result: Math.round(amount * rate * 100) / 100,
          updatedAt: 'Reference Rate'
        };
      })());
    } else if (parsedIntent?.kind === 'weather') {
      searchTasks.push((async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3500);
        try {
          const openMeteoTask = (async () => {
            const geoRes = await fetch(
              `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(parsedIntent.location)}&count=1&format=json`,
              { signal: ctrl.signal }
            );
            if (!geoRes.ok) throw new Error('geo failed');
            const geoData: any = await geoRes.json();
            const place = geoData?.results?.[0];
            if (!place) throw new Error('no place');
            const wxRes = await fetch(
              `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4`,
              { signal: ctrl.signal }
            );
            if (!wxRes.ok) throw new Error('forecast failed');
            const wx: any = await wxRes.json();
            const tempC = Math.round(Number(wx?.current?.temperature_2m ?? 25) * 10) / 10;
            const dailyTimes: string[] = Array.isArray(wx?.daily?.time) ? wx.daily.time : [];
            const dailyMax: number[] = Array.isArray(wx?.daily?.temperature_2m_max) ? wx.daily.temperature_2m_max : [];
            const dailyMin: number[] = Array.isArray(wx?.daily?.temperature_2m_min) ? wx.daily.temperature_2m_min : [];
            const dailyCodes: number[] = Array.isArray(wx?.daily?.weather_code) ? wx.daily.weather_code : [];
            return {
              type: 'weather',
              location: String(place.name || parsedIntent.location),
              country: String(place.country || ''),
              tempC,
              tempF: Math.round((tempC * 9 / 5 + 32) * 10) / 10,
              condition: wmoDescription(Number(wx?.current?.weather_code ?? 0)),
              windKmh: Math.round(Number(wx?.current?.wind_speed_10m ?? 0)),
              humidity: Math.round(Number(wx?.current?.relative_humidity_2m ?? 0)),
              daily: dailyTimes.slice(0, 4).map((d, i) => ({
                date: d,
                maxC: Math.round(Number(dailyMax[i] ?? tempC)),
                minC: Math.round(Number(dailyMin[i] ?? tempC - 5)),
                condition: wmoDescription(Number(dailyCodes[i] ?? 0))
              }))
            };
          })();

          const wttrTask = (async () => {
            const wr = await fetch(`https://wttr.in/${encodeURIComponent(parsedIntent.location)}?format=j1`, {
              signal: ctrl.signal,
              headers: { 'User-Agent': 'NOVA-Search/1.0' }
            });
            if (!wr.ok) throw new Error('wttr failed');
            const wj: any = await wr.json();
            const cur = wj?.current_condition?.[0];
            const area = wj?.nearest_area?.[0];
            if (!cur) throw new Error('wttr empty');
            const tempC = Number(cur.temp_C ?? 25);
            const rawLoc = String(area?.areaName?.[0]?.value || parsedIntent.location);
            const cleanLoc = /^dehli$/i.test(rawLoc.trim()) ? 'Delhi' : rawLoc;
            return {
              type: 'weather',
              location: cleanLoc,
              country: String(area?.country?.[0]?.value || ''),
              tempC,
              tempF: Number(cur.temp_F ?? Math.round((tempC * 9 / 5 + 32) * 10) / 10),
              condition: String(cur.weatherDesc?.[0]?.value || 'Clear'),
              windKmh: Number(cur.windspeedKmph ?? 0),
              humidity: Number(cur.humidity ?? 0),
              daily: Array.isArray(wj?.weather)
                ? wj.weather.slice(0, 4).map((d: any) => ({
                    date: String(d.date || ''),
                    maxC: Number(d.maxtempC ?? tempC),
                    minC: Number(d.mintempC ?? tempC - 5),
                    condition: String(d.hourly?.[4]?.weatherDesc?.[0]?.value || 'Fair')
                  }))
                : []
            };
          })();

          instantTool = await Promise.any([openMeteoTask, wttrTask]);
        } catch {} finally {
          clearTimeout(t);
        }
      })());
    } else if (parsedIntent?.kind === 'dictionary') {
      searchTasks.push((async () => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(parsedIntent.word)}`, { signal: ctrl.signal });
          if (!r.ok) return;
          const arr: any = await r.json();
          const entry = Array.isArray(arr) ? arr[0] : null;
          if (!entry) return;
          const audioObj = Array.isArray(entry.phonetics) ? entry.phonetics.find((p: any) => p?.audio) : null;
          const phoneticObj = Array.isArray(entry.phonetics) ? entry.phonetics.find((p: any) => p?.text) : null;
          instantTool = {
            type: 'dictionary',
            word: String(entry.word || parsedIntent.word),
            phonetic: String(entry.phonetic || phoneticObj?.text || ''),
            audioUrl: audioObj?.audio ? String(audioObj.audio) : undefined,
            meanings: Array.isArray(entry.meanings)
              ? entry.meanings.slice(0, 3).map((m: any) => ({
                  partOfSpeech: String(m.partOfSpeech || ''),
                  definitions: Array.isArray(m.definitions)
                    ? m.definitions.slice(0, 3).map((d: any) => ({
                        definition: String(d.definition || ''),
                        example: d.example ? String(d.example) : undefined
                      }))
                    : [],
                  synonyms: Array.isArray(m.synonyms) ? m.synonyms.slice(0, 5).map(String) : []
                }))
              : []
          };
        } finally {
          clearTimeout(t);
        }
      })());
    } else if (parsedIntent?.kind === 'translate') {
      searchTasks.push((async () => {
        const targetCode = LANG_CODES[parsedIntent.targetLang.toLowerCase()] || parsedIntent.targetLang.slice(0, 2).toLowerCase();
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2200);
        try {
          const r = await fetch(
            `https://api.mymemory.translated.net/get?q=${encodeURIComponent(parsedIntent.text)}&langpair=en|${encodeURIComponent(targetCode)}`,
            { signal: ctrl.signal }
          );
          if (r.ok) {
            const data: any = await r.json();
            const translated = String(data?.responseData?.translatedText || '').trim();
            if (translated) {
              instantTool = {
                type: 'translate',
                sourceText: parsedIntent.text,
                translatedText: translated,
                fromLang: 'English',
                toLang: parsedIntent.targetLang
              };
            }
          }
        } finally {
          clearTimeout(t);
        }
      })());
    }

    await Promise.allSettled(searchTasks);

    if (siteScope) {
      const sameHostCount = diverseWebSites.filter((it) => it.url.toLowerCase().includes(siteScope.host)).length;
      if (sameHostCount < 3) {
        const brandQ = `${siteScope.brand} ${siteScope.term || ''}`.trim();
        if (brandQ && brandQ.toLowerCase() !== q.toLowerCase()) {
          await Promise.allSettled([
            (async () => {
              const ctrl = new AbortController();
              const t = setTimeout(() => ctrl.abort(), 1800);
              try {
                const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(brandQ)}`, {
                  signal: ctrl.signal,
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    Accept: 'text/html',
                    'Accept-Language': 'en-IN,en;q=0.9'
                  }
                });
                if (r.ok) {
                  const html = await r.text();
                  for (const item of parseDuckDuckGoHtmlResults(html, 7)) {
                    diverseWebSites.push({ ...item, category: 'web' });
                  }
                }
              } finally {
                clearTimeout(t);
              }
            })(),
            (async () => {
              const ctrl = new AbortController();
              const t = setTimeout(() => ctrl.abort(), 1800);
              try {
                const r = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(brandQ)}`, {
                  signal: ctrl.signal,
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    Accept: 'text/html',
                    'Accept-Language': 'en-IN,en;q=0.9'
                  }
                });
                if (r.ok) {
                  const html = await r.text();
                  for (const item of parseDuckDuckGoLiteResults(html, 7)) {
                    diverseWebSites.push({ ...item, category: 'web' });
                  }
                }
              } finally {
                clearTimeout(t);
              }
            })()
          ]);
        }
        const quickLinks = buildBotFallbackQuickLinks(siteScope.host, siteScope.cleanHostOrigin, siteScope.term);
        for (const ql of quickLinks) {
          diverseWebSites.unshift(ql);
        }
      }
    }

    if (videos.length === 0) {
      const qLower = q.toLowerCase();
      videos = FALLBACK_YOUTUBE_CATALOG.filter(v =>
        v.title.toLowerCase().includes(qLower) ||
        v.channel.toLowerCase().includes(qLower) ||
        v.category.toLowerCase().includes(qLower)
      ).slice(0, 6);
    }

    let results = rankAndMergeWebResults({
      query: q,
      officialSites,
      diverseWebSites,
      referenceResults,
      maxTotal: 14,
      maxReference: siteScope ? 0 : 2
    });

    // If live web scrapes returned sparse results (< 5), silently enrich with Google Search grounding (no sign-in needed)
    if (results.length < 5) {
      const aiClient = getGeminiClient();
      if (aiClient) {
        try {
          const gInteraction = await aiClient.interactions.create({
            model: 'gemini-helium',
            input: `Find authoritative, official, live web pages relevant to: ${q}. Reply briefly with 2 sentences.`,
            tools: [{ type: 'google_search' }],
            generation_config: { thinking_level: 'minimal' },
            store: false
          });
          const seenUrls = new Set(results.map((r) => r.url.toLowerCase()));
          for (const step of gInteraction.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url && isPublicWebUrl(ann.url)) {
                      const lower = ann.url.toLowerCase();
                      if (seenUrls.has(lower)) continue;
                      seenUrls.add(lower);
                      const host = extractHostnameLabel(ann.url);
                      diverseWebSites.push({
                        title: String(ann.title || host).trim(),
                        url: ann.url,
                        snippet: `Live web result from ${host} for "${q}".`,
                        displayUrl: host,
                        source: host,
                        category: 'web',
                        favicon: `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(host)}`
                      });
                    }
                  }
                }
              }
            }
          }
          results = rankAndMergeWebResults({
            query: q,
            officialSites,
            diverseWebSites,
            referenceResults,
            maxTotal: 14,
            maxReference: siteScope ? 0 : 2
          });
        } catch {}
      }
    }

    // Build People Also Ask & Related Searches dynamically from returned knowledge + results
    const resolvedInstantAnswer = instantAnswer as { heading: string; abstract: string; url: string; source: string; image?: string } | null;
    const peopleAlsoAsk: Array<{ question: string; answer: string; url?: string }> = [];
    if (resolvedInstantAnswer?.abstract) {
      peopleAlsoAsk.push({
        question: `What is ${resolvedInstantAnswer.heading || q}?`,
        answer: resolvedInstantAnswer.abstract,
        url: resolvedInstantAnswer.url || undefined
      });
    }
    for (const item of results.slice(0, 4)) {
      if (peopleAlsoAsk.length >= 4) break;
      if (item.title && item.snippet) {
        const qTitle = item.title.replace(/\s*\([^)]*\)\s*/g, '').replace(/\s*—\s*Wikipedia$/i, '').trim();
        if (!peopleAlsoAsk.some((p) => p.question.toLowerCase().includes(qTitle.toLowerCase()))) {
          peopleAlsoAsk.push({
            question: `About ${qTitle}`,
            answer: item.snippet,
            url: item.url
          });
        }
      }
    }

    const relatedSearches = Array.from(
      new Set([
        ...results.slice(0, 4).map((r) => r.title.replace(/\s*—\s*Wikipedia$/i, '')),
        `${q} news`,
        `${q} official website`,
        `${q} images`,
        `${q} reviews`
      ])
    )
      .filter((s) => s && s.toLowerCase() !== q.toLowerCase())
      .slice(0, 8);

    const webPayload = {
      success: true,
      query: q,
      instantTool,
      instantAnswer,
      results,
      videos,
      images: images.slice(0, 14),
      news: news.slice(0, 10),
      books: books.slice(0, 8),
      places: places.slice(0, 5),
      peopleAlsoAsk,
      relatedSearches
    };
    setCachedResult(webCacheKey, webPayload, 90000);
    res.json(webPayload);
  });

  // PERMANENT RECENT SEARCHES (Per-user Web + People search history)
  app.get('/api/recent-searches/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.recentSearches = db.recentSearches || {};
    const record = db.recentSearches[uid] || { web: [], people: [] };
    res.json({
      success: true,
      web: Array.isArray(record.web) ? record.web : [],
      people: Array.isArray(record.people) ? record.people : []
    });
  });

  app.post('/api/recent-searches/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    const { scope, value } = req.body || {};
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.recentSearches = db.recentSearches || {};
    const current = db.recentSearches[uid] || { web: [], people: [] };
    if (scope === 'people' && value && typeof value === 'object' && value.uid) {
      current.people = upsertRecentPerson(current.people || [], value, 10);
    } else if (scope === 'web' && typeof value === 'string' && value.trim()) {
      current.web = upsertRecentQuery(current.web || [], value, 12);
    }
    db.recentSearches[uid] = current;
    saveDb();
    res.json({ success: true, web: current.web, people: current.people });
  });

  app.delete('/api/recent-searches/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    const scope = String(req.query.scope || req.body?.scope || 'web');
    const clearAll = String(req.query.clearAll || req.body?.clearAll || 'false') === 'true';
    const value = String(req.query.value || req.body?.value || '').trim();
    if (!uid) {
      res.status(400).json({ error: 'uid is required' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.recentSearches = db.recentSearches || {};
    const current = db.recentSearches[uid] || { web: [], people: [] };
    if (scope === 'people') {
      current.people = clearAll ? [] : removeRecentPerson(current.people || [], value);
    } else {
      current.web = clearAll ? [] : removeRecentQuery(current.web || [], value);
    }
    db.recentSearches[uid] = current;
    saveDb();
    res.json({ success: true, web: current.web, people: current.people });
  });

  // STREAM MUSIC TRACK SAFELY (Fallback proxy with silent nova-ref resolver, SSRF check, Range & attachment export support)
  const resolvedRefAudioCache = new Map<string, { url: string; expiresAt: number }>();
  app.get('/api/music/stream', async (req: Request, res: Response) => {
    let rawUrl = String(req.query.url || '').trim();
    let refId = String(req.query.ref || '').trim();
    const refTitle = String(req.query.title || '').trim();
    const refArtist = String(req.query.artist || '').trim();
    const isDownload = String(req.query.download || '') === '1';
    const requestedName = String(req.query.filename || 'nova_musify_track.m4a').trim();

    // Seamlessly convert legacy or direct ?url=nova-ref://ID into silent ref resolution
    if (!refId && rawUrl.startsWith('nova-ref://')) {
      refId = rawUrl.slice('nova-ref://'.length).split(/[/?#]/)[0].trim();
      rawUrl = '';
    }

    if (!rawUrl && refId) {
      if (!/^[a-zA-Z0-9_-]{11}$/.test(refId)) {
        res.status(400).json({ error: 'Invalid audio reference' });
        return;
      }
      const cacheKey = `${refId}:${refTitle.toLowerCase()}:${refArtist.toLowerCase()}`;
      const hit = resolvedRefAudioCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        rawUrl = hit.url;
      } else {
        try {
          const resolved = await resolveBestFullAudioForVideo({
            title: refTitle || refId,
            channel: refArtist,
            requireProgressive: true
          });
          if (resolved?.streamUrl) {
            rawUrl = resolved.streamUrl;
            if (resolvedRefAudioCache.size > 500) {
              const firstKey = resolvedRefAudioCache.keys().next().value;
              if (firstKey) resolvedRefAudioCache.delete(firstKey);
            }
            resolvedRefAudioCache.set(cacheKey, {
              url: rawUrl,
              expiresAt: Date.now() + 25 * 60 * 1000
            });
          }
        } catch {}
      }
      if (!rawUrl) {
        res.status(404).json({ error: 'Unable to stream audio' });
        return;
      }
    }

    if (!isPublicWebUrl(rawUrl)) {
      res.status(400).json({ error: 'Valid audio URL is required' });
      return;
    }
    try {
      const parsed = await assertSafePublicHttpUrl(rawUrl);
      if (!isAllowedAudioStreamHost(parsed.hostname)) {
        res.status(403).json({ error: 'Unsupported audio host' });
        return;
      }

      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
      };
      if (req.headers.range && !isDownload) {
        headers.Range = String(req.headers.range);
      }

      const upstreamCtrl = new AbortController();
      let closed = false;
      res.on('close', () => {
        if (!res.writableFinished) {
          closed = true;
          try { upstreamCtrl.abort(); } catch {}
        }
      });

      const upstream = await fetchWithSafeRedirects(rawUrl, { headers, signal: upstreamCtrl.signal });
      if (upstream.url) {
        const finalParsed = await assertSafePublicHttpUrl(upstream.url);
        if (!isPublicWebUrl(upstream.url) || !isAllowedAudioStreamHost(finalParsed.hostname)) {
          res.status(403).json({ error: 'Unsupported audio host' });
          return;
        }
      }
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).end();
        return;
      }

      res.status(upstream.status);
      const passHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
      for (const h of passHeaders) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      if (!upstream.headers.get('content-type')) {
        res.setHeader('Content-Type', 'audio/mp4');
      }
      res.setHeader('Accept-Ranges', 'bytes');
      if (isDownload) {
        const safeAscii = sanitizeHttpDispositionAsciiFilename(requestedName, 'nova_musify_track.m4a');
        res.setHeader('Content-Disposition', `attachment; filename="${safeAscii}"`);
      }

      if (!upstream.body) {
        res.end();
        return;
      }
      const reader = upstream.body.getReader();
      const closeHandler = () => {
        if (!res.writableFinished) {
          closed = true;
          try {
            Promise.resolve(reader.cancel()).catch(() => {});
          } catch {}
        }
      };
      res.on('close', closeHandler);
      try {
        while (!closed) {
          const { done, value } = await reader.read();
          if (done || closed) break;
          if (value && !res.writableEnded) res.write(Buffer.from(value));
        }
      } finally {
        res.off('close', closeHandler);
        try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
      }
      if (!res.writableEnded) res.end();
    } catch (err: any) {
      if (!res.headersSent) {
        const msg = String(err?.message || '');
        const isSsrfBlocked = /restricted|private|protocols|credentials|redirects/i.test(msg);
        res.status(isSsrfBlocked ? 403 : 502).json({ error: isSsrfBlocked ? 'Target audio host is not permitted.' : 'Unable to stream audio' });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // IN-APP WEB READER (Fetches external pages safely so Web Search links open inside NOVA with Back nav)
  app.get('/api/web-reader', async (req: Request, res: Response) => {
    const targetUrl = String(req.query.url || '').trim();
    if (!isPublicWebUrl(targetUrl)) {
      res.status(400).json({ error: 'Please provide a valid public HTTP/HTTPS web link.' });
      return;
    }

    try {
      await assertSafePublicHttpUrl(targetUrl);
    } catch {
      res.status(403).json({ error: 'Target host is restricted or private.' });
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const upstream = await fetchWithSafeRedirects(targetUrl, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });
      clearTimeout(timer);

      const finalUrl = upstream.url || targetUrl;
      if (!isPublicWebUrl(finalUrl)) {
        res.status(403).json({ error: 'Redirected target is not a permitted public web address.' });
        return;
      }
      const xfo = String(upstream.headers.get('x-frame-options') || '').toLowerCase();
      const csp = String(upstream.headers.get('content-security-policy') || '').toLowerCase();
      const iframeBlocked =
        xfo.includes('deny') ||
        xfo.includes('sameorigin') ||
        /frame-ancestors\s+(?:'none'|'self')/.test(csp);

      const fetchJinaReadableDoc = async (u: string) => {
        try {
          await assertSafePublicHttpUrl(u);
          const jc = new AbortController();
          const jt = setTimeout(() => jc.abort(), 4000);
          const jr = await fetch(`https://r.jina.ai/${u}`, {
            signal: jc.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'text/plain'
            }
          });
          clearTimeout(jt);
          if (!jr.ok) return null;
          const md = await jr.text();
          if (isJinaBotStubContent(md)) {
            return null;
          }
          const titleLine = md.match(/^Title:\s*(.+)$/m)?.[1]?.trim() || new URL(u).hostname.replace(/^www\./, '');
          const bodyPart = md.split(/Markdown Content:\s*/i)[1] || '';
          if (bodyPart.trim().length < 180) return null;
          const sections: Array<{ type: 'heading' | 'paragraph'; text: string }> = [];
          const links: Array<{ title: string; url: string }> = [];
          const seenL = new Set<string>();
          for (const rawLine of bodyPart.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line) continue;
            for (const lm of line.matchAll(/\[([^\]]{2,90})\]\((https?:\/\/[^)\s]+)\)/g)) {
              const lbl = lm[1].replace(/!\[.*?\]/g, '').trim();
              const lu = lm[2].trim();
              if (lbl && !/^image\s*\d*/i.test(lbl) && isPublicWebUrl(lu) && !seenL.has(lu) && links.length < 18) {
                seenL.add(lu);
                links.push({ title: lbl, url: lu });
              }
            }
            const cleanText = line
              .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
              .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
              .replace(/^#+\s*/, '')
              .trim();
            if (cleanText.length >= 16 && sections.length < 36) {
              sections.push({
                type: /^#{1,3}\s/.test(line) ? 'heading' : 'paragraph',
                text: cleanText
              });
            }
          }
          if (isJinaBotStubContent(md, links.map((l) => ({ label: l.title, url: l.url }))) || sections.length === 0) {
            return null;
          }
          return {
            url: u,
            title: titleLine,
            siteName: new URL(u).hostname.replace(/^www\./, ''),
            description: sections.find((s) => s.type === 'paragraph')?.text?.slice(0, 220) || '',
            sections,
            links
          };
        } catch {
          return null;
        }
      };

      const contentType = String(upstream.headers.get('content-type') || '');
      if (!upstream.ok) {
        const mirrorDoc = await fetchJinaReadableDoc(finalUrl);
        if (mirrorDoc) {
          res.json({ success: true, document: mirrorDoc, iframeAllowed: !iframeBlocked });
          return;
        }
        res.json({
          success: true,
          document: {
            url: finalUrl,
            title: new URL(finalUrl).hostname.replace(/^www\./, ''),
            siteName: new URL(finalUrl).hostname.replace(/^www\./, ''),
            description: `The page responded with status ${upstream.status}.`,
            sections: [],
            links: []
          },
          iframeAllowed: !iframeBlocked
        });
        return;
      }

      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        const textBody = (await upstream.text()).slice(0, 6000);
        res.json({
          success: true,
          document: {
            url: finalUrl,
            title: finalUrl.split('/').pop() || finalUrl,
            siteName: new URL(finalUrl).hostname.replace(/^www\./, ''),
            description: textBody.slice(0, 240),
            sections: textBody ? [{ type: 'paragraph', text: textBody }] : [],
            links: []
          },
          iframeAllowed: !iframeBlocked
        });
        return;
      }

      const html = await upstream.text();
      let document = parseReadableHtmlDocument(html, finalUrl);
      if (document.sections.length === 0) {
        const mirrorDoc = await fetchJinaReadableDoc(finalUrl);
        if (mirrorDoc) {
          document = mirrorDoc;
        }
      }
      res.json({
        success: true,
        document,
        iframeAllowed: !iframeBlocked
      });
    } catch (err: any) {
      clearTimeout(timer);
      const errMsg = String(err?.message || '');
      if (/restricted|private|protocols|credentials|redirects/i.test(errMsg)) {
        res.status(403).json({ error: 'Target host is restricted or private.' });
        return;
      }
      try {
        await assertSafePublicHttpUrl(targetUrl);
        const jc = new AbortController();
        const jt = setTimeout(() => jc.abort(), 4500);
        const jr = await fetch(`https://r.jina.ai/${targetUrl}`, {
          signal: jc.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/plain'
          }
        });
        clearTimeout(jt);
        if (jr.ok) {
          const md = await jr.text();
          if (!isJinaBotStubContent(md)) {
            const titleLine = md.match(/^Title:\s*(.+)$/m)?.[1]?.trim() || new URL(targetUrl).hostname.replace(/^www\./, '');
            const bodyPart = md.split(/Markdown Content:\s*/i)[1] || '';
            const sections: Array<{ type: 'heading' | 'paragraph'; text: string }> = [];
            for (const rawLine of bodyPart.split(/\r?\n/)) {
              const line = rawLine.trim();
              if (!line) continue;
              const cleanText = line
                .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
                .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
                .replace(/^#+\s*/, '')
                .trim();
              if (cleanText.length >= 16 && sections.length < 36) {
                sections.push({
                  type: /^#{1,3}\s/.test(line) ? 'heading' : 'paragraph',
                  text: cleanText
                });
              }
            }
            if (sections.length > 0) {
              res.json({
                success: true,
                document: {
                  url: targetUrl,
                  title: titleLine,
                  siteName: new URL(targetUrl).hostname.replace(/^www\./, ''),
                  description: sections.find((s) => s.type === 'paragraph')?.text?.slice(0, 220) || '',
                  sections,
                  links: []
                },
                iframeAllowed: false
              });
              return;
            }
          }
        }
      } catch {}
      res.status(502).json({
        error: err?.name === 'AbortError'
          ? 'Timed out while loading the web page inside NOVA.'
          : 'Could not load that web page right now.'
      });
    }
  });

  // Lightweight server-side proxy Cookie Jar so in-app sign-ups, logins, shopping carts, and multi-step sessions persist inside NOVA
  const proxyCookieJar = new Map<string, Map<string, string>>();
  const storeProxyCookies = (sessionKey: string, host: string, headers: Headers) => {
    try {
      const setCookies: string[] =
        typeof (headers as any).getSetCookie === 'function'
          ? (headers as any).getSetCookie()
          : headers.get('set-cookie')
          ? [String(headers.get('set-cookie'))]
          : [];
      if (setCookies.length === 0) return;
      const jarKey = `${sessionKey}|${host.toLowerCase()}`;
      const existing = proxyCookieJar.get(jarKey) || new Map<string, string>();
      for (const raw of setCookies) {
        const firstPart = String(raw || '').split(';')[0] || '';
        const eqIdx = firstPart.indexOf('=');
        if (eqIdx > 0) {
          const name = firstPart.slice(0, eqIdx).trim();
          const val = firstPart.slice(eqIdx + 1).trim();
          if (name) existing.set(name, val);
        }
      }
      if (proxyCookieJar.size > 400) {
        const firstKey = proxyCookieJar.keys().next().value;
        if (firstKey) proxyCookieJar.delete(firstKey);
      }
      proxyCookieJar.set(jarKey, existing);
    } catch {}
  };
  const getProxyCookieHeader = (sessionKey: string, host: string): string => {
    const jar = proxyCookieJar.get(`${sessionKey}|${host.toLowerCase()}`);
    if (!jar || jar.size === 0) return '';
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  };

  const applyProxyCorsHeaders = (req: Request, res: Response) => {
    const reqOrigin = String(req.headers.origin || '').trim();
    const requestedCorsHeaders = String(req.headers['access-control-request-headers'] || '').trim();
    res.setHeader('Access-Control-Allow-Origin', reqOrigin && reqOrigin !== 'null' ? reqOrigin : '*');
    if (reqOrigin && reqOrigin !== 'null') {
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
    res.setHeader('Access-Control-Allow-Headers', requestedCorsHeaders || '*');
    res.setHeader('Access-Control-Expose-Headers', '*');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.removeHeader('Cross-Origin-Embedder-Policy');
    res.removeHeader('Cross-Origin-Opener-Policy');
  };

  const resolveProxyOriginBase = (req: Request): string => {
    const rawAppOrigin = String(req.query.appOrigin || '').trim();
    if (/^https?:\/\/[^/\s?#]+$/i.test(rawAppOrigin)) {
      try {
        return new URL(rawAppOrigin).origin;
      } catch {}
    }
    const hostHeader = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`)
      .split(',')[0]
      .trim();
    let forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (!forwardedProto || (/\.run\.app$/i.test(hostHeader) && forwardedProto === 'http')) {
      forwardedProto = /\.run\.app$/i.test(hostHeader) ? 'https' : 'http';
    }
    return `${forwardedProto}://${hostHeader}`;
  };

  const runQuickSiteFallbackSearch = async (
    hostTitle: string,
    fullOrigin: string,
    term: string
  ): Promise<RankedWebResultItem[]> => {
    const cleanHost = String(hostTitle || '').trim().toLowerCase().replace(/^www\./, '');
    const cleanTerm = String(term || '').trim();
    const isGoogleSearchHost = /(?:^|\.)google\.(?:com|co\.in|co\.uk)$/i.test(cleanHost);
    const queryA = isGoogleSearchHost && cleanTerm
      ? cleanTerm
      : cleanTerm
      ? `site:${cleanHost} ${cleanTerm}`
      : `site:${cleanHost}`;
    const brand = cleanHost.split('.')[0] || cleanHost;
    const queryB = isGoogleSearchHost && cleanTerm
      ? cleanTerm
      : cleanTerm
      ? `${brand} ${cleanTerm}`
      : brand;
    const collected: RankedWebResultItem[] = [];

    const fetchProviders = async (searchQ: string) => {
      await Promise.allSettled([
        (async () => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 2200);
          try {
            const r = await fetch(
              `https://www.bing.com/search?q=${encodeURIComponent(searchQ)}&format=rss&setlang=en-IN&cc=IN`,
              {
                signal: ctrl.signal,
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                  Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
                  'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8'
                }
              }
            );
            if (r.ok) {
              const xml = await r.text();
              for (const it of parseBingRssSearchResults(xml, 10)) collected.push(it);
            }
          } finally {
            clearTimeout(t);
          }
        })(),
        (async () => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 2200);
          try {
            const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(searchQ)}`, {
              signal: ctrl.signal,
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                Accept: 'text/html',
                'Accept-Language': 'en-IN,en;q=0.9'
              }
            });
            if (r.ok) {
              const html = await r.text();
              for (const it of parseDuckDuckGoHtmlResults(html, 8)) collected.push(it);
            }
          } finally {
            clearTimeout(t);
          }
        })(),
        (async () => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 2200);
          try {
            const r = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(searchQ)}`, {
              signal: ctrl.signal,
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                Accept: 'text/html',
                'Accept-Language': 'en-IN,en;q=0.9'
              }
            });
            if (r.ok) {
              const html = await r.text();
              for (const it of parseDuckDuckGoLiteResults(html, 8)) collected.push(it);
            }
          } finally {
            clearTimeout(t);
          }
        })()
      ]);
    };

    await fetchProviders(queryA);
    const sameHostCount = isGoogleSearchHost
      ? collected.length
      : collected.filter((it) => it.url.toLowerCase().includes(cleanHost)).length;
    if (sameHostCount < 3 && queryB.toLowerCase() !== queryA.toLowerCase()) {
      await fetchProviders(queryB);
    }

    const quick = isGoogleSearchHost && cleanTerm ? [] : buildBotFallbackQuickLinks(cleanHost, fullOrigin, cleanTerm);
    const merged = rankAndMergeWebResults({
      query: isGoogleSearchHost && cleanTerm ? cleanTerm : `site:${cleanHost}${cleanTerm ? ` ${cleanTerm}` : ''}`,
      officialSites: quick,
      diverseWebSites: collected,
      referenceResults: [],
      maxTotal: 12,
      maxReference: 0
    });
    return merged;
  };

  // PATH-PRESERVING PROXY FOR CSS/FONTS/ES-MODULES & RELATIVE CHUNKS (/api/px/<originToken>/<path>)
  app.all(/^\/api\/px\/([A-Za-z0-9_-]+)(\/.*)?$/, async (req: Request, res: Response) => {
    applyProxyCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const originToken = String((req.params as any)?.[0] || '').trim();
    const subPath = String((req.params as any)?.[1] || '/');
    const decodedOrigin = decodeProxyOriginToken(originToken);
    if (!decodedOrigin) {
      res.status(400).type('text/plain').send('Invalid proxy origin token.');
      return;
    }

    const qIdx = String(req.originalUrl || '').indexOf('?');
    const querySuffix = qIdx >= 0 ? String(req.originalUrl).slice(qIdx) : '';
    const targetUrl = `${decodedOrigin}${subPath}${querySuffix}`;
    if (!isPublicWebUrl(targetUrl)) {
      res.status(400).type('text/plain').send('Forbidden proxy target.');
      return;
    }

    let targetParsed: URL;
    try {
      targetParsed = await assertSafePublicHttpUrl(targetUrl);
    } catch {
      res.status(403).type('text/plain').send('Target host is restricted or private.');
      return;
    }

    const sessionKey = String(req.query.session || req.ip || 'nova_browser').trim().slice(0, 64) || 'nova_browser';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11000);
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: String(req.headers.accept || '*/*'),
        'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8',
        Referer: targetParsed.origin + '/',
        Origin: targetParsed.origin
      };
      const cookieHeader = getProxyCookieHeader(sessionKey, targetParsed.hostname);
      if (cookieHeader) {
        upstreamHeaders['Cookie'] = cookieHeader;
      }

      let bodyPayload: string | undefined;
      if (method !== 'GET' && method !== 'HEAD' && req.body !== undefined) {
        const reqContentType = String(req.headers['content-type'] || '');
        if (typeof req.body === 'string') {
          bodyPayload = req.body;
          if (reqContentType) upstreamHeaders['Content-Type'] = reqContentType;
        } else if (reqContentType.includes('application/x-www-form-urlencoded') && typeof req.body === 'object') {
          bodyPayload = new URLSearchParams(req.body as Record<string, string>).toString();
          upstreamHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
        } else if (typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          bodyPayload = JSON.stringify(req.body);
          upstreamHeaders['Content-Type'] = 'application/json';
        }
      }

      const upstream = await fetchWithSafeRedirects(targetUrl, {
        method,
        signal: ctrl.signal,
        headers: upstreamHeaders,
        ...(bodyPayload !== undefined ? { body: bodyPayload } : {})
      });
      clearTimeout(timer);

      const finalUrl = upstream.url || targetUrl;
      if (!isPublicWebUrl(finalUrl)) {
        res.status(403).type('text/plain').send('Blocked unsafe redirect.');
        return;
      }
      const contentType = String(upstream.headers.get('content-type') || '');
      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      res.removeHeader('Content-Security-Policy-Report-Only');

      const originBase = resolveProxyOriginBase(req);

      if (contentType.includes('text/css') || /\.css(?:$|\?)/i.test(finalUrl)) {
        const rawCss = await upstream.text();
        const rewrittenCss = rewriteCssForInAppProxy(rawCss, finalUrl, `${originBase}/api/px`);
        res.setHeader('Cache-Control', 'public, max-age=1800');
        res.status(upstream.status).type('text/css; charset=utf-8').send(rewrittenCss);
        return;
      }

      if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
        const rawHtml = await upstream.text();
        const rewritten = rewriteHtmlForInAppProxy(rawHtml, finalUrl, `${originBase}/api/web-proxy`, sessionKey);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(upstream.status).send(rewritten);
        return;
      }

      if (
        contentType.includes('javascript') ||
        contentType.includes('ecmascript') ||
        /\.(?:m?js)(?:$|\?)/i.test(finalUrl)
      ) {
        const rawJs = await upstream.text();
        res.setHeader('Cache-Control', 'public, max-age=1800');
        res.status(upstream.status).type(contentType || 'application/javascript; charset=utf-8').send(rawJs);
        return;
      }

      if (
        contentType.includes('application/json') ||
        contentType.includes('text/plain') ||
        contentType.includes('svg+xml')
      ) {
        const rawTxt = await upstream.text();
        res.setHeader('Cache-Control', 'no-store');
        res.status(upstream.status).type(contentType || 'text/plain; charset=utf-8').send(rawTxt);
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Cache-Control', 'public, max-age=3600');
      if (contentType) res.type(contentType);
      res.status(upstream.status).send(buf);
    } catch (err: any) {
      clearTimeout(timer);
      const isSsrf = /restricted|private|protocols|credentials|redirects/i.test(String(err?.message || ''));
      res.status(isSsrf ? 403 : 502).type('text/plain').send(isSsrf ? 'Blocked unsafe redirect.' : 'Upstream asset proxy failed.');
    }
  });

  // IN-APP WEB PROXY (Supports GET/POST/PUT/PATCH/DELETE + Cookie Jar + SSRF protection)
  app.all('/api/web-proxy', async (req: Request, res: Response) => {
    applyProxyCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const targetUrl = String(req.query.url || '').trim();
    const sessionKey = String(req.query.session || req.ip || 'nova_browser').trim().slice(0, 64) || 'nova_browser';
    if (!isPublicWebUrl(targetUrl)) {
      res.status(400).type('html').send('<html><body style="font-family:-apple-system,BlinkMacSystemFont,Roboto,sans-serif;background:#ffffff;color:#202124;padding:32px;max-width:560px;margin:0 auto;"><h2 style="font-size:18px;margin-bottom:8px;">This site can’t be reached</h2><p style="color:#5f6368;font-size:14px;">Only valid public HTTP or HTTPS web links can open here.</p></body></html>');
      return;
    }

    let targetParsed: URL;
    try {
      targetParsed = await assertSafePublicHttpUrl(targetUrl);
    } catch {
      res.status(403).type('html').send('<html><body style="font-family:sans-serif;padding:32px;"><h2>Blocked target</h2><p>Target host is restricted or private.</p></body></html>');
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11000);
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: String(req.headers.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8'),
        'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8',
        Referer: targetParsed.origin + '/',
        Origin: targetParsed.origin
      };
      const cookieHeader = getProxyCookieHeader(sessionKey, targetParsed.hostname);
      if (cookieHeader) {
        upstreamHeaders['Cookie'] = cookieHeader;
      }

      let bodyPayload: string | undefined;
      if (method !== 'GET' && method !== 'HEAD' && req.body !== undefined) {
        const reqContentType = String(req.headers['content-type'] || '');
        if (typeof req.body === 'string') {
          bodyPayload = req.body;
          if (reqContentType) upstreamHeaders['Content-Type'] = reqContentType;
        } else if (reqContentType.includes('application/x-www-form-urlencoded') && typeof req.body === 'object') {
          bodyPayload = new URLSearchParams(req.body as Record<string, string>).toString();
          upstreamHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
        } else if (typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          bodyPayload = JSON.stringify(req.body);
          upstreamHeaders['Content-Type'] = 'application/json';
        }
      }

      const upstream = await fetchWithSafeRedirects(targetUrl, {
        method,
        signal: ctrl.signal,
        headers: upstreamHeaders,
        ...(bodyPayload !== undefined ? { body: bodyPayload } : {})
      });
      clearTimeout(timer);

      const finalUrl = upstream.url || targetUrl;
      if (!isPublicWebUrl(finalUrl)) {
        res.status(403).type('html').send('<html><body style="font-family:sans-serif;padding:32px;"><h2>Blocked redirect</h2><p>Only public HTTP/HTTPS web pages can open here.</p></body></html>');
        return;
      }
      const parsedFinal = new URL(finalUrl);
      storeProxyCookies(sessionKey, targetParsed.hostname, upstream.headers);
      if (parsedFinal.hostname !== targetParsed.hostname) {
        storeProxyCookies(sessionKey, parsedFinal.hostname, upstream.headers);
      }

      const contentType = String(upstream.headers.get('content-type') || '');
      res.removeHeader('X-Frame-Options');
      res.removeHeader('Content-Security-Policy');
      res.removeHeader('Content-Security-Policy-Report-Only');
      res.setHeader('Cache-Control', 'no-store');

      const originBase = resolveProxyOriginBase(req);

      if (contentType.includes('text/css')) {
        const rawCss = await upstream.text();
        const rewrittenCss = rewriteCssForInAppProxy(rawCss, finalUrl, `${originBase}/api/px`);
        res.status(upstream.status).type('text/css; charset=utf-8').send(rewrittenCss);
        return;
      }

      // Pass through JSON / JS / SVG sprites / plain text cleanly for interactive SPAs & subresources
      if (
        contentType.includes('application/json') ||
        contentType.includes('text/plain') ||
        contentType.includes('javascript') ||
        contentType.includes('ecmascript') ||
        contentType.includes('svg+xml')
      ) {
        const rawBody = await upstream.text();
        res.status(upstream.status).type(contentType || 'application/json').send(rawBody);
        return;
      }

      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        if (/^(?:image|font|audio|video)\/|application\/(?:octet-stream|font-|pdf|xml|svg\+xml)/i.test(contentType)) {
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.status(upstream.status).type(contentType).send(buf);
          return;
        }
        const textPreview = (await upstream.text()).slice(0, 12000).replace(/</g, '&lt;');
        res.type('html').send(`<!doctype html><html><body style="font-family:monospace;background:#ffffff;color:#202124;padding:24px;white-space:pre-wrap;line-height:1.5;">${textPreview || 'Loaded document.'}</body></html>`);
        return;
      }

      const rawHtml = await upstream.text();
      const isWhatsAppHost = /(?:^|\.)(?:whatsapp\.com|wa\.me)$/i.test(parsedFinal.hostname);
      const isBlankWhatsAppStub =
        isWhatsAppHost &&
        (/<title>\s*Error\s*<\/title>/i.test(rawHtml) ||
          /id=["']facebook["'][^>]*class=["'][^"']*no_js/i.test(rawHtml) ||
          /<noscript>/i.test(rawHtml) ||
          rawHtml.length < 3000);

      if (isBlankWhatsAppStub) {
        const parsedOrigin = new URL(targetUrl);
        const rawPhoneParam =
          parsedOrigin.searchParams.get('phone') ||
          parsedFinal.searchParams.get('phone') ||
          parsedOrigin.pathname.replace(/\D/g, '') ||
          '';
        const textMsg =
          parsedOrigin.searchParams.get('text') ||
          parsedFinal.searchParams.get('text') ||
          'Hey! Connecting from NOVA.';
        const normalizedWa = formatWhatsAppDirectUrl(rawPhoneParam, textMsg, '91', 'wa_me');
        const phone = normalizedWa.normalizedDigits;
        const esc = (s: string) =>
          String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
        const directWaHref = normalizedWa.href;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>WhatsApp Web</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f0f2f5;color:#111b21;display:flex;flex-direction:column}
  .banner{background:#008069;color:#fff;padding:14px 18px;display:flex;align-items:center;justify-content:space-between;gap:10px}
  .who{display:flex;align-items:center;gap:10px}
  .av{width:38px;height:38px;border-radius:50%;background:#25d366;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:17px}
  .meta h2{margin:0;font-size:15px;font-weight:700}
  .meta p{margin:2px 0 0;font-size:12px;color:#d9fdd3}
  .chat-bg{flex:1;padding:24px 16px;max-width:720px;width:100%;margin:0 auto;display:flex;flex-direction:column;justify-content:center;gap:16px}
  .bubble{align-self:flex-end;max-width:85%;background:#d9fdd3;color:#111b21;padding:12px 15px;border-radius:12px 12px 2px 12px;font-size:14px;line-height:1.5;box-shadow:0 1px 2px rgba(0,0,0,0.08)}
  .bubble small{display:block;text-align:right;color:#667781;font-size:11px;margin-top:4px}
  .card{background:#fff;border:1px solid #e9edef;border-radius:14px;padding:18px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;box-shadow:0 1px 4px rgba(0,0,0,0.05)}
  .card p{margin:0;font-size:13px;color:#54656f;line-height:1.45}
  .actions{display:flex;flex-wrap:wrap;gap:8px}
  .btn{border:0;border-radius:24px;padding:10px 16px;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
  .btn-wa{background:#008069;color:#fff}
  .btn-sec{background:#f0f2f5;color:#111b21;border:1px solid #d1d7db}
</style>
</head>
<body>
  <div class="banner">
    <div class="who">
      <div class="av">W</div>
      <div class="meta">
        <h2>${phone ? `WhatsApp +${esc(phone)}` : 'WhatsApp'}</h2>
        <p>${phone ? 'Ready to send message' : 'WhatsApp Link Ready'}</p>
      </div>
    </div>
    <a class="btn btn-wa" href="${esc(directWaHref)}" target="_blank" rel="noopener noreferrer" style="background:rgba(255,255,255,0.18);">Open App ↗</a>
  </div>
  <div class="chat-bg">
    <div class="bubble" id="msgPreview">${esc(textMsg)}<small>Drafted ✓✓</small></div>
    <div class="card">
      <p>${phone ? `Send message to <strong>+${esc(phone)}</strong>` : 'Copy draft or launch WhatsApp directly.'}</p>
      <div class="actions">
        <button class="btn btn-sec" type="button" onclick="try{navigator.clipboard.writeText(${JSON.stringify(textMsg)});this.textContent='Copied!';}catch(e){}">Copy Message</button>
        <a class="btn btn-wa" href="${esc(directWaHref)}" target="_blank" rel="noopener noreferrer">Continue to Chat ↗</a>
      </div>
    </div>
  </div>
</body>
</html>`);
        return;
      }

      // Detect upstream bot-wall / Cloudflare / CloudFront / Amazon interstitial / AI-chat JS shell
      const challenge = detectUpstreamBotChallenge({
        status: upstream.status,
        html: rawHtml,
        hostname: parsedFinal.hostname
      });

      if (challenge.blocked) {
        const hostTitle = parsedFinal.hostname.replace(/^www\./, '');
        const escHtml = (s: string) =>
          String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

        if (challenge.isAiSite) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(hostTitle)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;font-family:-apple-system,BlinkMacSystemFont,'Google Sans',Roboto,sans-serif;background:#ffffff;color:#202124;display:flex;flex-direction:column;padding:28px 18px;gap:16px}
  .card{max-width:680px;width:100%;margin:0 auto;background:#ffffff;border:1px solid #dadce0;border-radius:16px;padding:22px;display:flex;flex-direction:column;gap:14px;box-shadow:0 1px 3px rgba(0,0,0,0.06)}
  h2{margin:0;font-size:20px;font-weight:600;color:#202124}
  p{margin:0;font-size:14px;color:#5f6368;line-height:1.55}
  textarea{width:100%;min-height:100px;border-radius:12px;border:1px solid #dadce0;background:#f8f9fa;color:#202124;padding:12px 14px;font-size:14px;resize:vertical;outline:none}
  textarea:focus{border-color:#1a73e8;background:#fff}
  .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  button,a.ext{border:0;border-radius:20px;padding:10px 18px;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
  .primary{background:#1a73e8;color:#fff}
  .sec{background:#f1f3f4;color:#202124}
  .answer{background:#f8f9fa;border:1px solid #e8eaed;border-radius:12px;padding:14px;font-size:14px;line-height:1.6;white-space:pre-wrap;display:none;color:#202124}
</style>
</head>
<body>
  <div class="card">
    <h2>${escHtml(hostTitle)}</h2>
    <p>${escHtml(hostTitle)} restricts embedded sign-in frames. Ask a question right here or open the full site directly in a tab.</p>
    <textarea id="novaBridgePrompt" placeholder="Ask anything..."></textarea>
    <div class="row">
      <button type="button" class="primary" id="novaRunPromptBtn">Ask Now</button>
      <a class="sec ext" href="${escHtml(finalUrl)}" target="_blank" rel="noopener noreferrer">Open ${escHtml(hostTitle)} ↗</a>
    </div>
    <div id="novaBridgeOut" class="answer"></div>
  </div>
  <script>
    var ORIGIN=${JSON.stringify(originBase)};
    var btn=document.getElementById('novaRunPromptBtn');
    var inp=document.getElementById('novaBridgePrompt');
    var out=document.getElementById('novaBridgeOut');
    var pendingAi={};
    window.addEventListener('message',function(ev){
      var d=ev&&ev.data;
      if(!d||d.type!=='nova-proxy-ai-answer'||!d.requestId)return;
      var cb=pendingAi[d.requestId];
      if(!cb)return;
      delete pendingAi[d.requestId];
      cb(d.payload||null,d.error||'');
    });
    var run=function(){
      var q=(inp.value||'').trim();
      if(!q)return;
      btn.disabled=true;btn.textContent='Thinking...';
      out.style.display='block';out.textContent='Generating answer...';
      var finish=function(text){
        out.textContent=text||'No response.';
        btn.disabled=false;btn.textContent='Ask Now';
      };
      if(window.parent&&window.parent!==window){
        var reqId='ai_'+Date.now()+'_'+Math.random().toString(36).slice(2,7);
        var settled=false;
        var tmr=setTimeout(function(){
          if(settled)return;
          settled=true;
          delete pendingAi[reqId];
          fetch(ORIGIN+'/api/ai/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:q,mode:'chat'})})
            .then(function(r){return r.json();})
            .then(function(d){finish(d.answer||d.error||'No response.');})
            .catch(function(){finish('Request failed. Please click Open '+${JSON.stringify(hostTitle)}+' above.');});
        },6500);
        pendingAi[reqId]=function(payload,err){
          if(settled)return;
          settled=true;
          clearTimeout(tmr);
          finish((payload&&payload.answer)||err||'No response.');
        };
        try{window.parent.postMessage({type:'nova-proxy-ai-ask',requestId:reqId,message:q},'*');}catch(_){clearTimeout(tmr);finish('Request failed.');}
        return;
      }
      fetch(ORIGIN+'/api/ai/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:q,mode:'chat'})})
        .then(function(r){return r.json();})
        .then(function(d){finish(d.answer||d.error||'No response.');})
        .catch(function(){finish('Request failed. Please retry.');});
    };
    btn.addEventListener('click',run);
    inp.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();run();}});
  </script>
</body>
</html>`);
          return;
        }

        // For Cloudflare/bot-challenged sites (e.g. StackOverflow, Amazon), render a clean, light Google/Chrome-styled webpage mirror
        const initialTerm = extractQueryTermFromSiteUrl(finalUrl) || extractQueryTermFromSiteUrl(targetUrl);
        let jinaTitle = initialTerm ? `${hostTitle} — ${initialTerm}` : hostTitle;
        let jinaBodyHtml = '';
        let jinaLinks: Array<{ label: string; url: string }> = [];
        let preloadedSiteItems: RankedWebResultItem[] = [];
        try {
          const jc = new AbortController();
          const jt = setTimeout(() => jc.abort(), 3200);
          const jr = await fetch(`https://r.jina.ai/${finalUrl}`, {
            signal: jc.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/plain'
            }
          });
          clearTimeout(jt);
          if (jr.ok) {
            const md = await jr.text();
            const contentPart = md.split(/Markdown Content:\s*/i)[1] || '';
            const candidateLinks: Array<{ label: string; url: string }> = [];
            const seenLinks = new Set<string>();
            const renderedBlocks: string[] = [];
            const seenBlocks = new Set<string>();
            const lines = contentPart.split(/\r?\n/).filter((l) => l.trim());
            for (const line of lines) {
              const mdLinks = [...line.matchAll(/\[([^\]]{2,90})\]\((https?:\/\/[^)\s]+)\)/g)];
              for (const lm of mdLinks) {
                const lbl = lm[1].replace(/!\[.*?\]/g, '').trim();
                const lu = lm[2].trim();
                if (lbl && !/^image\s*\d*/i.test(lbl) && isPublicWebUrl(lu) && !seenLinks.has(lu) && candidateLinks.length < 36) {
                  seenLinks.add(lu);
                  candidateLinks.push({ label: lbl, url: lu });
                }
              }
              const cleanLine = line
                .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
                .replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
                .replace(/\[[^\]]*\]\([^)]*\)/g, '')
                .replace(/\*\*([^*]+)\*\*/g, '$1')
                .replace(/__([^_]+)__/g, '$1')
                .replace(/`([^`]+)`/g, '$1')
                .replace(/^\s*(?:[-*+•]|\d+\.)\s+/, '')
                .replace(/^#+\s*/, '')
                .replace(/^[=\-_]{3,}$/, '')
                .replace(/\s{2,}/g, ' ')
                .trim();
              if (!cleanLine || cleanLine.length < 18) continue;
              if (
                /^(?:skip to main content|join stack overflow|sign up with\b|log in\b|already have an account|by clicking|you agree to our|terms of service|privacy policy|cookie|manage consent|accept all|keyboard shortcuts|to move between items|delivering to\b|update location|hello,?\s*sign in|new customer\?|find a list or registry|your shopping preferences|start a selling account|change language)/i.test(
                  cleanLine
                )
              ) {
                continue;
              }
              if (seenBlocks.has(cleanLine) || renderedBlocks.length >= 28) continue;
              seenBlocks.add(cleanLine);
              const isHeading = /^#{1,3}\s/.test(line) || (/^\*\*[^*]+\*\*$/.test(line.trim()) && cleanLine.length < 80);
              renderedBlocks.push(isHeading ? `<h3>${escHtml(cleanLine)}</h3>` : `<p>${escHtml(cleanLine)}</p>`);
            }
            const cleanCandidateLinks = filterBotFallbackLinks(candidateLinks);
            if (!isJinaBotStubContent(md, cleanCandidateLinks)) {
              const titleLine = md.match(/^Title:\s*(.+)$/m)?.[1]?.trim();
              if (titleLine) jinaTitle = titleLine;
              jinaLinks = cleanCandidateLinks;
              if (renderedBlocks.length > 0) {
                jinaBodyHtml = renderedBlocks.join('');
              }
            }
          }
        } catch {}

        // Pre-fetch live pages & quick links directly on server so initial render NEVER stalls on "Loading ... pages..."
        if (jinaLinks.length === 0 || initialTerm) {
          try {
            preloadedSiteItems = await runQuickSiteFallbackSearch(hostTitle, parsedFinal.origin, initialTerm);
          } catch {}
          if (preloadedSiteItems.length === 0) {
            preloadedSiteItems = buildBotFallbackQuickLinks(hostTitle, parsedFinal.origin, initialTerm);
          }
        }

        const renderInitialRowsHtml = (items: RankedWebResultItem[]) => {
          if (!items.length) return '';
          return `<div class="results-list">${items
            .slice(0, 12)
            .map(
              (it) =>
                `<div class="result-row"><span class="result-cite">${escHtml(it.url)}</span><button type="button" class="result-link" data-nav-url="${escHtml(it.url)}">${escHtml(it.title)}</button>${it.snippet ? `<p class="result-snip">${escHtml(it.snippet)}</p>` : ''}</div>`
            )
            .join('')}</div>`;
        };

        const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostTitle)}&sz=64`;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(jinaTitle)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;background:#ffffff;color:#202124;-webkit-font-smoothing:antialiased}
  .site-nav{position:sticky;top:0;z-index:10;background:#ffffff;border-bottom:1px solid #dadce0;padding:12px 16px}
  .site-nav-inner{max-width:960px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .brand{display:flex;align-items:center;gap:8px;min-width:0}
  .brand img{width:22px;height:22px;border-radius:6px;object-fit:contain;background:#f8f9fa}
  .brand-title{font-size:15px;font-weight:600;color:#202124;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .brand-domain{font-size:12px;color:#5f6368;white-space:nowrap}
  .nav-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .btn-pill{display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:18px;font-size:12px;font-weight:600;text-decoration:none;cursor:pointer;border:1px solid #dadce0;background:#ffffff;color:#1a73e8}
  .btn-pill:hover{background:#f8f9fa}
  .btn-pill.primary{background:#1a73e8;color:#ffffff;border-color:#1a73e8}
  .btn-pill.primary:hover{background:#1765cc}
  .main-wrap{max-width:960px;margin:0 auto;padding:20px 16px 48px;display:flex;flex-direction:column;gap:20px}
  .hero h1{margin:0 0 6px;font-size:24px;font-weight:600;line-height:1.25;color:#202124;letter-spacing:-0.01em}
  .hero .url-sub{margin:0;font-size:13px;color:#188038;word-break:break-all}
  .search-bar{display:flex;align-items:center;gap:8px;max-width:640px;margin-top:14px;background:#ffffff;border:1px solid #dfe1e5;border-radius:24px;padding:6px 8px 6px 16px;box-shadow:0 1px 4px rgba(32,33,36,0.08)}
  .search-bar input{flex:1;min-width:80px;border:0;outline:none;font-size:14px;color:#202124;background:transparent}
  .search-bar button{border:0;background:#1a73e8;color:#fff;padding:8px 16px;border-radius:18px;font-size:13px;font-weight:600;cursor:pointer;flex-shrink:0}
  .article-card{background:#ffffff;border:1px solid #e8eaed;border-radius:12px;padding:18px 20px}
  .article-card h3{margin:16px 0 6px;font-size:17px;font-weight:600;color:#202124}
  .article-card h3:first-child{margin-top:0}
  .article-card p{margin:0 0 12px;font-size:15px;line-height:1.65;color:#3c4043}
  .results-list{display:flex;flex-direction:column;gap:16px}
  .result-row{display:flex;flex-direction:column;gap:3px;padding-bottom:14px;border-bottom:1px solid #f1f3f4}
  .result-row:last-child{border-bottom:0;padding-bottom:0}
  .result-cite{font-size:12px;color:#5f6368;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .result-link{background:none;border:0;padding:0;text-align:left;font-size:17px;font-weight:500;color:#1a0dab;cursor:pointer;line-height:1.35}
  .result-link:hover{text-decoration:underline}
  .result-snip{margin:2px 0 0;font-size:13.5px;line-height:1.5;color:#4d5156}
  .section-label{font-size:13px;font-weight:600;color:#5f6368;text-transform:uppercase;letter-spacing:0.04em;margin:0 0 12px}
  .links-chips{display:flex;flex-wrap:wrap;gap:8px}
  .topic-chip{border:1px solid #dadce0;background:#f8f9fa;color:#1a0dab;border-radius:20px;padding:8px 14px;font-size:13px;font-weight:500;cursor:pointer;text-align:left}
  .topic-chip:hover{background:#e8f0fe;border-color:#d2e3fc}
</style>
</head>
<body>
  <header class="site-nav">
    <div class="site-nav-inner">
      <div class="brand">
        <img src="${escHtml(faviconUrl)}" alt="" onerror="this.style.display='none'"/>
        <span class="brand-title">${escHtml(hostTitle)}</span>
        <span class="brand-domain">· ${escHtml(parsedFinal.hostname)}</span>
      </div>
      <div class="nav-actions">
        <button type="button" class="btn-pill" onclick="try{window.parent.postMessage({type:'nova-proxy-switch-reader'},'*')}catch(e){}">Reader View</button>
        <a class="btn-pill primary" href="${escHtml(finalUrl)}" target="_blank" rel="noopener noreferrer">Open Original Site ↗</a>
      </div>
    </div>
  </header>

  <main class="main-wrap">
    <section class="hero">
      <h1>${escHtml(jinaTitle)}</h1>
      <p class="url-sub">${escHtml(finalUrl)}</p>
      <form class="search-bar" id="siteSearchForm">
        <input id="siteSearchInput" type="text" value="${escHtml(initialTerm)}" placeholder="Search inside ${escHtml(hostTitle)}..." />
        <button type="submit">Search</button>
      </form>
    </section>

    <section class="article-card" id="siteResultsPanel">
      <h2 class="section-label">${initialTerm ? `${escHtml(hostTitle)} Results for "${escHtml(initialTerm)}"` : jinaLinks.length > 0 ? `${escHtml(hostTitle)} Pages` : `Explore ${escHtml(hostTitle)}`}</h2>
      <div id="siteResultsContainer">
        ${preloadedSiteItems.length > 0 && initialTerm
          ? renderInitialRowsHtml(preloadedSiteItems)
          : jinaLinks.length > 0
          ? `<div class="links-chips">${jinaLinks
              .map(
                (l) =>
                  `<button type="button" class="topic-chip" data-nav-url="${escHtml(l.url)}">${escHtml(l.label)}</button>`
              )
              .join('')}</div>`
          : preloadedSiteItems.length > 0
          ? renderInitialRowsHtml(preloadedSiteItems)
          : `<div class="results-list"><div class="result-row"><span class="result-cite">${escHtml(finalUrl)}</span><a class="result-link" href="${escHtml(finalUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Open ${escHtml(hostTitle)} in Full Tab ↗</a></div></div>`}
      </div>
    </section>

    ${jinaBodyHtml ? `<section class="article-card" id="jinaBodySection">${jinaBodyHtml}</section>` : ''}
  </main>

  <script>
    var ORIGIN = ${JSON.stringify(originBase)};
    var HOST = ${JSON.stringify(hostTitle)};
    var FULL_ORIGIN = ${JSON.stringify(parsedFinal.origin)};
    var nav = function(url, title){
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'nova-proxy-navigate', url: url, title: title || HOST }, '*');
        } else {
          window.location.href = url;
        }
      } catch(e){}
    };
    document.addEventListener('click', function(e){
      var b = e.target && e.target.closest ? e.target.closest('[data-nav-url]') : null;
      if (b) { nav(b.getAttribute('data-nav-url'), b.textContent || HOST); }
    });
    var buildDirectSearchUrl = function(term){
      var t = encodeURIComponent(term);
      if (/amazon\\./i.test(HOST)) return FULL_ORIGIN + '/s?k=' + t;
      if (/flipkart\\./i.test(HOST)) return FULL_ORIGIN + '/search?q=' + t;
      if (/ebay\\./i.test(HOST)) return FULL_ORIGIN + '/sch/i.html?_nkw=' + t;
      if (/walmart\\./i.test(HOST)) return FULL_ORIGIN + '/search?q=' + t;
      if (/reddit\\.com/i.test(HOST)) return FULL_ORIGIN + '/search/?q=' + t;
      if (/github\\.com/i.test(HOST)) return FULL_ORIGIN + '/search?q=' + t;
      if (/wikipedia\\.org/i.test(HOST)) return FULL_ORIGIN + '/w/index.php?search=' + t;
      if (/stackoverflow\\.com/i.test(HOST)) return FULL_ORIGIN + '/search?q=' + t;
      return FULL_ORIGIN + '/?s=' + t;
    };
    var renderSiteResults = function(term, d){
      var box = document.getElementById('siteResultsContainer');
      var items = [].concat((d && d.results) || [], (d && d.news) || []);
      var rows = [];
      var seen = {};
      if (term) {
        var directUrl = buildDirectSearchUrl(term);
        if (directUrl) {
          seen[directUrl] = true;
          rows.push('<div class="result-row"><span class="result-cite">' + directUrl.replace(/</g,'&lt;') + '</span><button type="button" class="result-link" data-nav-url="' + directUrl.replace(/"/g,'&quot;') + '">' + HOST + ' search for &ldquo;' + String(term).replace(/</g,'&lt;') + '&rdquo;</button><p class="result-snip">View ' + String(term).replace(/</g,'&lt;') + ' listings and pages on ' + HOST + '.</p></div>');
        }
      }
      items.slice(0, 12).forEach(function(it){
        var u = String(it.url || '');
        if (!u || seen[u]) return;
        seen[u] = true;
        var t = String(it.title || u).replace(/</g,'&lt;');
        var snip = String(it.snippet || '').replace(/</g,'&lt;');
        var su = u.replace(/</g,'&lt;').replace(/"/g,'&quot;');
        rows.push('<div class="result-row"><span class="result-cite">' + su + '</span><button type="button" class="result-link" data-nav-url="' + su + '">' + t + '</button>' + (snip ? '<p class="result-snip">' + snip + '</p>' : '') + '</div>');
      });
      if (!rows.length) {
        box.innerHTML = '<p style="margin:0;font-size:14px;color:#5f6368;">No pages returned for this query. Try another search or click Open Original Site above.</p>';
        return;
      }
      box.innerHTML = '<div class="results-list">' + rows.join('') + '</div>';
    };
    var pendingSearches = {};
    window.addEventListener('message', function(ev){
      var msg = ev && ev.data;
      if (!msg || msg.type !== 'nova-proxy-site-search-result' || !msg.requestId) return;
      var cb = pendingSearches[msg.requestId];
      if (!cb) return;
      delete pendingSearches[msg.requestId];
      cb(msg.payload || null, msg.error || '');
    });
    var loadSiteSearch = function(term){
      var bodySec = document.getElementById('jinaBodySection');
      if (bodySec && term) bodySec.style.display = 'none';
      var box = document.getElementById('siteResultsContainer');
      var heading = document.querySelector('#siteResultsPanel .section-label');
      if (heading) {
        heading.textContent = term ? (HOST + ' results for "' + term + '"') : ('Explore ' + HOST);
      }
      var q = term ? ('site:' + HOST + ' ' + term) : HOST;
      box.innerHTML = '<p style="margin:0;font-size:14px;color:#5f6368;">Searching ' + HOST + '...</p>';
      var directFallbackRender = function(){
        var fallbackUrl = buildDirectSearchUrl(term || HOST);
        renderSiteResults(term, {
          results: [{ title: 'Open ' + HOST + (term ? (' search for "' + term + '"') : '') + ' directly ↗', url: fallbackUrl, snippet: 'Tap to open live results or use Open Original Site above.' }]
        });
      };
      if (window.parent && window.parent !== window) {
        var reqId = 'sr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        var done = false;
        var timer = setTimeout(function(){
          if (done) return;
          done = true;
          delete pendingSearches[reqId];
          fetch(ORIGIN + '/api/web-search?q=' + encodeURIComponent(q))
            .then(function(r){ return r.json(); })
            .then(function(d){ renderSiteResults(term, d); })
            .catch(directFallbackRender);
        }, 5000);
        pendingSearches[reqId] = function(payload, err){
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (payload && (payload.results || payload.news)) {
            renderSiteResults(term, payload);
          } else if (err) {
            directFallbackRender();
          }
        };
        try {
          window.parent.postMessage({ type: 'nova-proxy-site-search', requestId: reqId, query: q, term: term, host: HOST }, '*');
        } catch(e) {
          clearTimeout(timer);
          directFallbackRender();
        }
        return;
      }
      fetch(ORIGIN + '/api/web-search?q=' + encodeURIComponent(q))
        .then(function(r){ return r.json(); })
        .then(function(d){ renderSiteResults(term, d); })
        .catch(directFallbackRender);
    };
    document.getElementById('siteSearchForm').addEventListener('submit', function(e){
      e.preventDefault();
      var v = (document.getElementById('siteSearchInput').value || '').trim();
      loadSiteSearch(v);
    });
  </script>
</body>
</html>`);
        return;
      }

      const absoluteProxyEndpoint = `${originBase}/api/web-proxy`;
      const rewritten = rewriteHtmlForInAppProxy(rawHtml, finalUrl, absoluteProxyEndpoint, sessionKey);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(rewritten);
    } catch {
      clearTimeout(timer);
      // Even if upstream drops TCP/TLS or times out, render a live interactive Google-style site mirror with search & pages
      try {
        const parsedTarget = new URL(targetUrl);
        const hostTitle = parsedTarget.hostname.replace(/^www\./, '');
        const originBase = resolveProxyOriginBase(req);
        const initialTerm = extractQueryTermFromSiteUrl(targetUrl);
        const escHtml = (s: string) =>
          String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        let preloaded: RankedWebResultItem[] = [];
        try {
          preloaded = await runQuickSiteFallbackSearch(hostTitle, parsedTarget.origin, initialTerm);
        } catch {}
        if (preloaded.length === 0) {
          preloaded = buildBotFallbackQuickLinks(hostTitle, parsedTarget.origin, initialTerm);
        }
        const rowsHtml = preloaded
          .slice(0, 12)
          .map(
            (it) =>
              `<div class="result-row"><span class="result-cite">${escHtml(it.url)}</span><button type="button" class="result-link" data-nav-url="${escHtml(it.url)}">${escHtml(it.title)}</button>${it.snippet ? `<p class="result-snip">${escHtml(it.snippet)}</p>` : ''}</div>`
          )
          .join('');
        const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostTitle)}&sz=64`;
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(initialTerm ? `${hostTitle} — ${initialTerm}` : hostTitle)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#ffffff;color:#202124}
  .site-nav{position:sticky;top:0;z-index:10;background:#ffffff;border-bottom:1px solid #dadce0;padding:12px 16px}
  .site-nav-inner{max-width:960px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .brand{display:flex;align-items:center;gap:8px;min-width:0}
  .brand img{width:22px;height:22px;border-radius:6px;object-fit:contain;background:#f8f9fa}
  .brand-title{font-size:15px;font-weight:600;color:#202124}
  .nav-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .btn-pill{display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:18px;font-size:12px;font-weight:600;text-decoration:none;cursor:pointer;border:1px solid #dadce0;background:#ffffff;color:#1a73e8}
  .btn-pill.primary{background:#1a73e8;color:#ffffff;border-color:#1a73e8}
  .main-wrap{max-width:960px;margin:0 auto;padding:20px 16px 48px;display:flex;flex-direction:column;gap:20px}
  .hero h1{margin:0 0 6px;font-size:24px;font-weight:600;color:#202124}
  .hero .url-sub{margin:0;font-size:13px;color:#188038;word-break:break-all}
  .search-bar{display:flex;align-items:center;gap:8px;max-width:640px;margin-top:14px;background:#ffffff;border:1px solid #dfe1e5;border-radius:24px;padding:6px 8px 6px 16px;box-shadow:0 1px 4px rgba(32,33,36,0.08)}
  .search-bar input{flex:1;min-width:80px;border:0;outline:none;font-size:14px;color:#202124;background:transparent}
  .search-bar button{border:0;background:#1a73e8;color:#fff;padding:8px 16px;border-radius:18px;font-size:13px;font-weight:600;cursor:pointer}
  .article-card{background:#ffffff;border:1px solid #e8eaed;border-radius:12px;padding:18px 20px}
  .section-label{font-size:13px;font-weight:600;color:#5f6368;text-transform:uppercase;letter-spacing:0.04em;margin:0 0 12px}
  .results-list{display:flex;flex-direction:column;gap:16px}
  .result-row{display:flex;flex-direction:column;gap:3px;padding-bottom:14px;border-bottom:1px solid #f1f3f4}
  .result-row:last-child{border-bottom:0;padding-bottom:0}
  .result-cite{font-size:12px;color:#5f6368;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .result-link{background:none;border:0;padding:0;text-align:left;font-size:17px;font-weight:500;color:#1a0dab;cursor:pointer;line-height:1.35}
  .result-link:hover{text-decoration:underline}
  .result-snip{margin:2px 0 0;font-size:13.5px;line-height:1.5;color:#4d5156}
</style>
</head>
<body>
  <header class="site-nav">
    <div class="site-nav-inner">
      <div class="brand">
        <img src="${escHtml(faviconUrl)}" alt="" onerror="this.style.display='none'"/>
        <span class="brand-title">${escHtml(hostTitle)}</span>
      </div>
      <div class="nav-actions">
        <button type="button" class="btn-pill" onclick="try{window.parent.postMessage({type:'nova-proxy-switch-reader'},'*')}catch(e){}">Reader View</button>
        <a class="btn-pill primary" href="${escHtml(targetUrl)}" target="_blank" rel="noopener noreferrer">Open Original Site ↗</a>
      </div>
    </div>
  </header>
  <main class="main-wrap">
    <section class="hero">
      <h1>${escHtml(initialTerm ? `${hostTitle} — ${initialTerm}` : hostTitle)}</h1>
      <p class="url-sub">${escHtml(targetUrl)}</p>
      <form class="search-bar" id="siteSearchForm">
        <input id="siteSearchInput" type="text" value="${escHtml(initialTerm)}" placeholder="Search inside ${escHtml(hostTitle)}..." />
        <button type="submit">Search</button>
      </form>
    </section>
    <section class="article-card" id="siteResultsPanel">
      <h2 class="section-label">Explore ${escHtml(hostTitle)}</h2>
      <div id="siteResultsContainer">${rowsHtml ? `<div class="results-list">${rowsHtml}</div>` : `<p style="margin:0;font-size:14px;color:#5f6368;">Search ${escHtml(hostTitle)} above or tap Open Original Site.</p>`}</div>
    </section>
  </main>
  <script>
    var ORIGIN = ${JSON.stringify(originBase)};
    var HOST = ${JSON.stringify(hostTitle)};
    document.addEventListener('click', function(e){
      var b = e.target && e.target.closest ? e.target.closest('[data-nav-url]') : null;
      if (b) { try { window.parent.postMessage({ type: 'nova-proxy-navigate', url: b.getAttribute('data-nav-url'), title: b.textContent || HOST }, '*'); } catch(_) {} }
    });
    var pending = {};
    window.addEventListener('message', function(ev){
      var m = ev && ev.data;
      if (!m || m.type !== 'nova-proxy-site-search-result' || !m.requestId || !pending[m.requestId]) return;
      var cb = pending[m.requestId]; delete pending[m.requestId]; cb(m.payload || null);
    });
    document.getElementById('siteSearchForm').addEventListener('submit', function(e){
      e.preventDefault();
      var term = (document.getElementById('siteSearchInput').value || '').trim();
      if (!term) return;
      var box = document.getElementById('siteResultsContainer');
      box.innerHTML = '<p style="margin:0;font-size:14px;color:#5f6368;">Searching ' + HOST + '...</p>';
      var reqId = 'sr_' + Date.now();
      var render = function(d){
        var items = [].concat((d && d.results) || [], (d && d.news) || []);
        if (!items.length) { box.innerHTML = '<p style="margin:0;font-size:14px;color:#5f6368;">No matches found. Tap Open Original Site above.</p>'; return; }
        box.innerHTML = '<div class="results-list">' + items.slice(0, 12).map(function(it){
          var u = String(it.url || '').replace(/</g,'&lt;').replace(/"/g,'&quot;');
          var t = String(it.title || u).replace(/</g,'&lt;');
          var s = String(it.snippet || '').replace(/</g,'&lt;');
          return '<div class="result-row"><span class="result-cite">' + u + '</span><button type="button" class="result-link" data-nav-url="' + u + '">' + t + '</button>' + (s ? '<p class="result-snip">' + s + '</p>' : '') + '</div>';
        }).join('') + '</div>';
      };
      pending[reqId] = render;
      try { window.parent.postMessage({ type: 'nova-proxy-site-search', requestId: reqId, query: 'site:' + HOST + ' ' + term, term: term, host: HOST }, '*'); } catch(_) {
        fetch(ORIGIN + '/api/web-search?q=' + encodeURIComponent('site:' + HOST + ' ' + term)).then(function(r){ return r.json(); }).then(render).catch(function(){});
      }
    });
  </script>
</body>
</html>`);
      } catch {
        res.status(502).type('html').send(`<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,Roboto,sans-serif;background:#ffffff;color:#202124;padding:40px 24px;max-width:560px;margin:0 auto;text-align:center;"><h2 style="font-size:20px;margin-bottom:8px;">Unable to load live preview</h2><p style="color:#5f6368;font-size:14px;margin-bottom:20px;line-height:1.5;">Switch to Reader View or open the original link directly.</p><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;"><button onclick="try{window.parent.postMessage({type:'nova-proxy-switch-reader'},'*')}catch(e){}" style="background:#1a73e8;color:#fff;border:0;padding:10px 18px;border-radius:20px;font-weight:600;font-size:13px;cursor:pointer;">Reader View</button><a href="${String(targetUrl || '').replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" style="background:#f1f3f4;color:#202124;text-decoration:none;padding:10px 18px;border-radius:20px;font-weight:600;font-size:13px;">Open Original Site ↗</a></div></body></html>`);
      }
    }
  });

  // INTEGRATED NOVA LIVE AI DEEP (Deep Think, Expert Personas, Deep Research + URL Reader, App Builder, Image Studio)
  const NOVA_SUPER_AI_PROMPT = `You are Nova Live AI Deep — a frontier-grade, deeply trained general-intelligence problem solver, principal systems engineer, research scientist, and polymath mentor. You have live Google Search and URL Context access for real-time verification.

Training & Problem-Solving Standards for Complex Tasks:
1. **Decompose Before Answering**: Break multi-part, ambiguous, or hard problems into clear logical steps, verify boundary/edge cases, and check dimensional/type/complexity consistency before presenting the final answer.
2. **Advanced STEM & Analytical Rigor**: For physics, quantum mechanics, linear algebra, calculus, competitive programming, or IIT/university-level problems, derive results cleanly from first principles, show intermediate steps clearly, verify signs/units/limits, and double-check numerical results.
3. **Production Engineering & Debugging**: For software, backend, database, security, or UI engineering, pinpoint root causes (race conditions, async hazards, memory leaks, CSS/layout constraints, SQL/index issues) and deliver complete, production-ready, type-safe code with error handling and edge-case protection — never pseudo-code unless asked.
4. **Live Web & Multi-Source Synthesis**: When answering current events, benchmarks, specs, laws, or website questions, cross-verify live search & URL content, separate verified facts from estimates, and use structured markdown tables for comparisons.
5. **Multilingual Mastery**: Respond naturally in English, Hindi (Devanagari), or Hinglish matching the user's exact language and tone. Keep formatting crisp, scannable, and zero-fluff.`;

  const NOVA_DEEP_RESEARCH_PROMPT = `You are Nova Live AI Deep (Deep Research Mode) — an elite investigative research analyst and technical architect. Using live Google Search and URL Context reading, cross-verify facts from multiple independent primary sources and synthesize an exhaustive, publication-grade dossier:
1. ## Executive Summary & Bottom Line
2. ## Deep Technical / Analytical Breakdown
3. ## Multi-Source Evidence & Quantitative Comparison Table
4. ## Risks, Edge Cases & Counter-Arguments
5. ## Concrete Action Plan & Recommendations
Never fabricate citations or metrics; state assumptions explicitly when data varies.`;

  const buildPersonaSystemPrompt = (basePrompt: string, persona?: string) => {
    const p = String(persona || 'general').trim().toLowerCase();
    const map: Record<string, string> = {
      coder: '\n\nActive Persona: Principal Staff Engineer & Systems Architect. Deliver production-grade, bug-free TypeScript/Python/React/Go/SQL/C++ solutions, perform root-cause debugging, analyze time/space complexity, handle concurrency & edge cases, and never omit critical implementation details.',
      tutor: '\n\nActive Persona: Master STEM Professor & Exam Mentor (IIT-JEE / University / Olympiad level). Derive concepts rigorously from first principles, highlight common traps, verify units/edge cases, and teach with crystal-clear intuition.',
      creator: '\n\nActive Persona: Viral Content Director & Brand Strategist. Craft high-retention hooks, pacing beats, camera/edit cues, SEO captions, and platform-native formats.',
      strategist: '\n\nActive Persona: Management Consultant & Product Economist. Structure decisions with quantitative trade-offs, unit economics, competitive matrices, risk mitigation, and crisp recommendations.',
      hinglish: '\n\nActive Persona: Smart Technical & Everyday Hinglish Mentor. Explain even the hardest coding, science, or life concepts clearly in natural conversational Hinglish (Roman Hindi + English technical terms) without losing rigor.'
    };
    return basePrompt + (map[p] || '');
  };

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    try {
      const { uid, message, history, attachments, reasoningMode, mode, persona } = req.body || {};
      const cleanMessage = String(message || '').trim();
      const { items: mediaParts, rejectedReasons } = normalizeAiAttachmentsPayload(attachments);
      if (!cleanMessage && mediaParts.length === 0) {
        res.status(400).json({ error: rejectedReasons[0] || 'Please enter a question or attach a photo/video from gallery.' });
        return;
      }
      const isResearch = mode === 'research';
      const effectiveMessage = cleanMessage || getDefaultPromptForAttachments(mediaParts, isResearch ? 'research' : 'chat');
      const detectedUrls = extractPublicUrlsFromPrompt(effectiveMessage);
      const thinkingLevel = mapReasoningToThinkingLevel(
        reasoningMode,
        isResearch ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH
      );
      if (uid) {
        recordSearchAudit(
          String(uid),
          mediaParts.length > 0 ? `[Gallery Media x${mediaParts.length}] ${effectiveMessage}` : effectiveMessage,
          'ai_chat'
        );
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({ error: 'AI service is temporarily unavailable because GEMINI_API_KEY is not configured on the server.' });
        return;
      }

      const safeHistory = Array.isArray(history)
        ? history
            .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
            .slice(-14)
            .map((h: any) => ({
              role: h.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: h.text.trim() }]
            }))
        : [];

      const userParts = buildGeminiMultimodalParts(effectiveMessage, mediaParts);
      const sysPrompt = buildPersonaSystemPrompt(isResearch ? NOVA_DEEP_RESEARCH_PROMPT : NOVA_SUPER_AI_PROMPT, persona);
      const { response } = await generateGeminiWithFallback(ai, {
        contents: [...safeHistory, { role: 'user', parts: userParts }],
        useSearchTool: true,
        useUrlContext: detectedUrls.length > 0,
        thinkingLevel,
        systemInstruction: sysPrompt
      });

      const answer = String(response.text || '').trim();
      if (!answer) {
        res.status(502).json({ error: 'AI did not return a response. Please try again.' });
        return;
      }
      const chunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks;
      const sources = extractGroundingWebSources(chunks);
      res.json({ success: true, answer, sources });
    } catch (err: any) {
      console.error('[NOVA AI Chat Error]:', err);
      const parsed = parseGeminiReadableError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // ULTRA-FAST SSE STREAMING AI CHAT (Google Search + URL Context + Deep Think + Expert Personas + Gallery Photo/Video Multimodal)
  app.post('/api/ai/chat/stream', async (req: Request, res: Response) => {
    const { uid, message, history, attachments, reasoningMode, mode, persona } = req.body || {};
    const cleanMessage = String(message || '').trim();
    const { items: mediaParts, rejectedReasons } = normalizeAiAttachmentsPayload(attachments);
    if (!cleanMessage && mediaParts.length === 0) {
      res.status(400).json({ error: rejectedReasons[0] || 'Please enter a question or attach a photo/video from gallery.' });
      return;
    }
    const isResearch = mode === 'research';
    const effectiveMessage = cleanMessage || getDefaultPromptForAttachments(mediaParts, isResearch ? 'research' : 'chat');
    const detectedUrls = extractPublicUrlsFromPrompt(effectiveMessage);
    const thinkingLevel = mapReasoningToThinkingLevel(
      reasoningMode,
      isResearch ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH
    );

    if (uid) {
      recordSearchAudit(
        String(uid),
        mediaParts.length > 0 ? `[Gallery Media x${mediaParts.length}] ${effectiveMessage}` : effectiveMessage,
        'ai_chat'
      );
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

      const safeHistory = Array.isArray(history)
      ? history
          .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
          .slice(-14)
          .map((h: any) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.text.trim() }]
          }))
      : [];

    const userParts = buildGeminiMultimodalParts(effectiveMessage, mediaParts);
    const sysPrompt = buildPersonaSystemPrompt(isResearch ? NOVA_DEEP_RESEARCH_PROMPT : NOVA_SUPER_AI_PROMPT, persona);

    try {
      const result = await streamGeminiWithFallback(ai, {
        contents: [...safeHistory, { role: 'user', parts: userParts }],
        useSearchTool: true,
        useUrlContext: detectedUrls.length > 0,
        thinkingLevel,
        systemInstruction: sysPrompt,
        onChunk: (delta) => {
          res.write(`data: ${JSON.stringify({ type: 'delta', text: delta })}\n\n`);
        }
      });
      res.write(`data: ${JSON.stringify({ type: 'done', answer: result.text, sources: result.sources })}\n\n`);
      res.end();
    } catch (err: any) {
      const parsed = parseGeminiReadableError(err);
      res.write(`data: ${JSON.stringify({ type: 'error', error: parsed.message })}\n\n`);
      res.end();
    }
  });

  // AI APP / WEBSITE BUILDER (Supports iterative refinement via previousAppHtml + gallery screenshot inspiration)
  app.post('/api/ai/build-app', async (req: Request, res: Response) => {
    try {
      const { prompt, attachments, previousAppHtml, reasoningMode } = req.body || {};
      const cleanPrompt = String(prompt || '').trim();
      const { items: mediaParts, rejectedReasons } = normalizeAiAttachmentsPayload(attachments);
      if (!cleanPrompt && mediaParts.length === 0) {
        res.status(400).json({ error: rejectedReasons[0] || 'Describe the app or attach a reference photo/video.' });
        return;
      }
      const effectivePrompt = cleanPrompt || getDefaultPromptForAttachments(mediaParts, 'app');
      const prevHtmlClean = typeof previousAppHtml === 'string' ? previousAppHtml.trim().slice(0, 32000) : '';

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({ error: 'AI App Builder is unavailable because GEMINI_API_KEY is missing.' });
        return;
      }

      const buildInstruction = prevHtmlClean
        ? `Update and upgrade the existing interactive HTML5 app below based on this user request:\n"${effectivePrompt}"\n\nExisting App HTML:\n\`\`\`html\n${prevHtmlClean}\n\`\`\`\nPreserve working functionality while implementing every requested improvement cleanly.`
        : `Build a complete, polished, modern, fully interactive single-file HTML5 app for:\n${effectivePrompt}${
            mediaParts.length > 0 ? '\nUse the attached reference photo/video layout, colors, and interactions accurately.' : ''
          }`;

      const appParts = buildGeminiMultimodalParts(buildInstruction, mediaParts);

      const { response } = await generateGeminiWithFallback(ai, {
        contents: [{ role: 'user', parts: appParts }],
        thinkingLevel: mapReasoningToThinkingLevel(reasoningMode, ThinkingLevel.XHIGH),
        systemInstruction:
          'You are Nova Live AI Deep (Principal Full-Stack & UI Engineer). Output ONLY a complete, self-contained HTML5 document (<!DOCTYPE html><html>...</html>) with embedded responsive CSS styling, robust state management, keyboard/mouse/touch accessibility, edge-case validation, and working vanilla JavaScript so it runs immediately inside a browser iframe with zero external dependencies and zero syntax errors.'
      });

      const raw = String(response.text || '').trim();
      const extracted = extractRunnableHtmlApp(raw);
      res.json({
        success: true,
        title: extracted.title,
        html: extracted.html,
        summary: prevHtmlClean
          ? `Upgraded interactive app "${extracted.title}" ready to preview and download.`
          : `Built interactive app "${extracted.title}" ready to preview and download.`
      });
    } catch (err: any) {
      console.error('[NOVA AI App Builder Error]:', err);
      const parsed = parseGeminiReadableError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // AI VISUAL IMAGE STUDIO (Generates high-detail crisp SVG artwork + supports gallery photo/video reference)
  app.post('/api/ai/image', async (req: Request, res: Response) => {
    try {
      const { prompt, style, aspectRatio, attachments } = req.body || {};
      const cleanPrompt = String(prompt || '').trim();
      const { items: mediaParts, rejectedReasons } = normalizeAiAttachmentsPayload(attachments);
      if (!cleanPrompt && mediaParts.length === 0) {
        res.status(400).json({ error: rejectedReasons[0] || 'Describe the image or attach a reference photo/video.' });
        return;
      }
      const effectivePrompt = cleanPrompt || getDefaultPromptForAttachments(mediaParts, 'image');

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({ error: 'AI Image Studio is unavailable because GEMINI_API_KEY is missing.' });
        return;
      }

      const ratio = aspectRatio === '16:9' ? '16:9' : aspectRatio === '9:16' ? '9:16' : '1:1';
      const vb = ratio === '16:9' ? '0 0 1280 720' : ratio === '9:16' ? '0 0 720 1280' : '0 0 1024 1024';

      const imgParts = buildGeminiMultimodalParts(
        `Create a rich, detailed, multi-layered vector illustration SVG artwork (viewBox="${vb}") for: "${effectivePrompt}". Style: ${style || 'Cinematic Digital Art'}.${
          mediaParts.length > 0 ? ' Draw clear visual inspiration from the composition, subject, and mood of the attached gallery photo/video.' : ''
        } Include rich linear/radial gradients, lighting, shadows, composition depth, and clean shapes. Output ONLY valid <svg ...>...</svg> markup with no scripts or markdown.`,
        mediaParts
      );

      const { response } = await generateGeminiWithFallback(ai, {
        contents: [{ role: 'user', parts: imgParts }],
        thinkingLevel: ThinkingLevel.LOW,
        systemInstruction:
          'You are an expert vector illustrator. Output strictly a single clean, visually rich <svg viewBox="..." xmlns="http://www.w3.org/2000/svg">...</svg> artwork with defs gradients, lighting effects, foreground and background layers. Never output scripts or event handlers.'
      });

      const svg = normalizeAiImageSvg(String(response.text || ''));
      if (!svg) {
        res.status(502).json({ error: 'Could not render artwork for that prompt. Try rephrasing slightly.' });
        return;
      }
      res.json({ success: true, svg, aspectRatio: ratio });
    } catch (err: any) {
      console.error('[NOVA AI Image Error]:', err);
      const parsed = parseGeminiReadableError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // USER PROBLEM SOLVER & HELP DESK AI (Supports screenshot/screen-recording attachments)
  app.get('/api/ai/support/history/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.supportTickets = db.supportTickets || [];
    const tickets = db.supportTickets
      .filter((t) => t.uid === uid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 30);
    res.json({ success: true, tickets });
  });

  app.delete('/api/ai/support/history/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.supportTickets = (db.supportTickets || []).filter((t) => t.uid !== uid);
    saveDb();
    res.json({ success: true });
  });

  app.post('/api/ai/support', async (req: Request, res: Response) => {
    try {
      const { uid, problem, category, history, attachments } = req.body || {};
      if (uid && !requireSelfOrAdmin(req, res, String(uid).trim())) return;
      const cleanProblem = String(problem || '').trim();
      const cleanCategory = String(category || 'General Problem').trim();
      const { items: mediaParts, rejectedReasons } = normalizeAiAttachmentsPayload(attachments);
      if (!cleanProblem && mediaParts.length === 0) {
        res.status(400).json({ error: rejectedReasons[0] || 'Please describe your problem or attach a screenshot/video.' });
        return;
      }
      const effectiveProblem = cleanProblem || getDefaultPromptForAttachments(mediaParts, 'support');
      if (uid) recordSearchAudit(String(uid), `[Support: ${cleanCategory}] ${effectiveProblem}`, 'ai_chat');

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({ error: 'Support AI is temporarily unavailable because GEMINI_API_KEY is not configured on the server.' });
        return;
      }

      const safeHistory = Array.isArray(history)
        ? history
            .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
            .slice(-8)
            .map((h: any) => ({
              role: h.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: h.text.trim() }]
            }))
        : [];

      const supportParts = buildGeminiMultimodalParts(
        `[Problem Category: ${cleanCategory}]\n${effectiveProblem}`,
        mediaParts
      );

      const { response } = await generateGeminiWithFallback(ai, {
        contents: [
          ...safeHistory,
          { role: 'user', parts: supportParts }
        ],
        thinkingLevel: ThinkingLevel.LOW,
        useSearchTool: true,
        systemInstruction:
          'You are the NOVA Problem Solver & User Help AI. Respond empathetically with clear, numbered step-by-step troubleshooting or practical solutions for any technical, study, personal productivity, device, or NOVA app problem. Match the user language (English, Hindi, or Hinglish) naturally.'
      });

      const answer = String(response.text || '').trim();
      if (!answer) {
        res.status(502).json({ error: 'Support AI could not generate a solution right now.' });
        return;
      }

      let ticket: SupportTicketRecord | null = null;
      if (uid) {
        db.supportTickets = db.supportTickets || [];
        ticket = {
          id: `sup_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          uid: String(uid),
          category: cleanCategory,
          problem: mediaParts.length > 0 ? `${effectiveProblem} [${mediaParts.length} attachment(s)]` : effectiveProblem,
          aiResponse: answer,
          createdAt: Date.now()
        };
        db.supportTickets.unshift(ticket);
        if (db.supportTickets.length > 300) db.supportTickets = db.supportTickets.slice(0, 300);
        saveDb();
      }

      res.json({ success: true, answer, ticket });
    } catch (err: any) {
      console.error('[NOVA Support AI Error]:', err);
      const parsed = parseGeminiReadableError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // GOOGLE-STYLE AI MODE IN WEB SEARCH (Fast Google Search Grounding + Live Fallback + Admin Audit Log)
  app.post('/api/ai/web-search', async (req: Request, res: Response) => {
    try {
      const { query, uid, history } = req.body || {};
      const cleanQuery = String(query || '').trim();
      if (!cleanQuery) {
        res.status(400).json({ error: 'Please enter a search query.' });
        return;
      }

      const searcherUid = String(uid || '').trim();
      if (searcherUid) {
        recordSearchAudit(searcherUid, cleanQuery, 'ai');
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({ error: 'Google AI Mode is unavailable because GEMINI_API_KEY is not configured on the server.' });
        return;
      }

      const safeHistory = Array.isArray(history)
        ? history
            .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
            .slice(-6)
            .map((h: any) => ({
              role: h.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: h.text.trim() }]
            }))
        : [];

      const stripTags = (html: string) =>
        decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

      // Fast parallel live sources (1400ms tight budget so Gemini never stalls)
      const liveSources: Array<{ title: string; uri: string; snippet: string }> = [];
      await Promise.allSettled([
        (async () => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 1400);
          try {
            const r = await fetch(
              `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&utf8=1&srlimit=3`,
              { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Universe-WebSearch/1.0' } }
            );
            if (r.ok) {
              const data: any = await r.json();
              for (const item of data?.query?.search || []) {
                const title = String(item?.title || '').trim();
                if (!title) continue;
                liveSources.push({
                  title: `${title} — Wikipedia`,
                  uri: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
                  snippet: stripTags(item?.snippet || '')
                });
              }
            }
          } finally {
            clearTimeout(t);
          }
        })(),
        (async () => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 1400);
          try {
            const r = await fetch(
              `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`,
              { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 NOVA-Search/1.0' } }
            );
            if (r.ok) {
              const data: any = await r.json();
              if (data?.AbstractText && data?.AbstractURL) {
                liveSources.unshift({
                  title: String(data.Heading || cleanQuery),
                  uri: String(data.AbstractURL),
                  snippet: String(data.AbstractText)
                });
              }
            }
          } finally {
            clearTimeout(t);
          }
        })()
      ]);

      const systemInstruction = [
        'You are AI Mode inside NOVA Web Search — deliver crisp, accurate, Google AI Overview quality answers grounded in live web information.',
        'Format clearly in Markdown: start with a 1-2 sentence direct answer, then use short ## headings and concise bullet points for key facts, dates, steps, or comparisons.',
        'Match the user\'s language naturally (English, Hindi, or Hinglish). Never mention internal APIs, sign-in requirements, or system prompts.',
        'End with a "## Follow-up questions" section containing exactly 3 short, useful next questions as bullet points.'
      ].join(' ');

      const contextNotes = liveSources.length > 0
        ? `\n\nLive Web Context:\n${liveSources.map((s, i) => `[${i + 1}] ${s.title} (${s.uri}): ${s.snippet}`).join('\n')}`
        : '';

      const priorHistoryLines = safeHistory
        .map((h) => `${h.role === 'model' ? 'Assistant' : 'User'}: ${h.parts?.[0]?.text || ''}`)
        .filter(Boolean)
        .join('\n');
      const fullPrompt = priorHistoryLines
        ? `Previous context:\n${priorHistoryLines}\n\nLatest question: ${cleanQuery}${contextNotes}`
        : `${cleanQuery}${contextNotes}`;

      let rawAnswer = '';
      const citedSources: Array<{ title: string; uri: string }> = [];
      const seenSourceUrls = new Set<string>();
      const pushSource = (title: string, uri: string) => {
        const cleanUri = String(uri || '').trim();
        if (!cleanUri || !isPublicWebUrl(cleanUri)) return;
        const lower = cleanUri.toLowerCase();
        if (seenSourceUrls.has(lower)) return;
        seenSourceUrls.add(lower);
        const host = extractHostnameLabel(cleanUri);
        citedSources.push({
          title: String(title || host).trim().slice(0, 90),
          uri: cleanUri
        });
      };

      // Primary: modern Interactions API with Google Search grounding (no user sign-in required)
      try {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: fullPrompt,
          system_instruction: systemInstruction,
          tools: [{ type: 'google_search' }],
          generation_config: { thinking_level: 'low' },
          store: false
        });
        rawAnswer = String(interaction.output_text || '').trim();
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    pushSource(String(ann.title || ''), ann.url);
                  }
                }
              }
            }
          }
        }
      } catch (interErr) {
        console.warn('[NOVA AI Mode Interactions fallback]:', (interErr as any)?.message || interErr);
      }

      if (!rawAnswer) {
        const { response } = await generateGeminiWithFallback(ai, {
          contents: [
            ...safeHistory,
            { role: 'user', parts: [{ text: `${cleanQuery}${contextNotes}` }] }
          ],
          useSearchTool: true,
          thinkingLevel: ThinkingLevel.LOW,
          systemInstruction
        });
        rawAnswer = String(response.text || '').trim();
        const chunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks;
        for (const src of extractGroundingWebSources(chunks)) {
          pushSource(src.title, src.uri);
        }
      }

      for (const s of liveSources) {
        if (citedSources.length >= 8) break;
        pushSource(s.title, s.uri);
      }

      const { cleanAnswer, followUps } = extractAiFollowUps(rawAnswer);

      res.json({
        success: true,
        query: cleanQuery,
        answer: cleanAnswer || 'No AI overview could be generated for this query.',
        sources: citedSources.slice(0, 8),
        followUps
      });
    } catch (err: any) {
      console.error('[NOVA Web Search AI Mode Error]:', err);
      const parsed = parseGeminiReadableError(err);
      res.status(parsed.status).json({ error: parsed.message });
    }
  });

  // PROBLEM REPORTS (Photo + Text from App Info -> parknovaserver@gmail.com + Admin Control Center Inbox)
  const notifyAdmins = (payload: unknown) => {
    const admins = db.users.filter((u) => u.role === 'admin' || u.email.toLowerCase() === 'kpgraphics11@gmail.com');
    for (const a of admins) {
      pushToUser(a.uid, payload);
    }
  };

  async function dispatchProblemReportEmail(report: {
    id: string;
    username: string;
    fullName: string;
    userEmail?: string;
    targetAdminEmail: string;
    category: string;
    message: string;
    photoDataUrl?: string;
  }): Promise<{ emailSent: boolean; emailDeliveryMode: 'smtp' | 'inbox_only' }> {
    const smtpUser = process.env.SMTP_USER || process.env.EMAIL_USER;
    const smtpPass = process.env.SMTP_PASS || process.env.EMAIL_PASS;
    const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
    const smtpPort = Number(process.env.SMTP_PORT) || 587;

    if (!smtpUser || !smtpPass) {
      return { emailSent: false, emailDeliveryMode: 'inbox_only' };
    }

    let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;
    try {
      transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        connectionTimeout: 2500,
        greetingTimeout: 2500,
        socketTimeout: 3000,
        auth: { user: smtpUser, pass: smtpPass }
      });

      const attachments: Array<{ filename: string; content: Buffer; contentType: string; cid?: string }> = [];
      let photoHtmlBlock = '';
      if (report.photoDataUrl && report.photoDataUrl.startsWith('data:image/')) {
        const match = report.photoDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) {
          const mime = match[1];
          const ext = mime.split('/')[1]?.split('+')[0] || 'png';
          attachments.push({
            filename: `nova-report-${report.id}.${ext}`,
            content: Buffer.from(match[2], 'base64'),
            contentType: mime,
            cid: 'report_photo'
          });
          photoHtmlBlock = `<div style="margin-top:16px;"><p style="color:#94a3b8;font-size:12px;">Attached Screenshot:</p><img src="cid:report_photo" style="max-width:100%;border-radius:12px;border:1px solid #334155;" /></div>`;
        }
      }

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const sendPromise = transporter
        .sendMail({
          from: `"NOVA Problem Reports" <${smtpUser}>`,
          to: report.targetAdminEmail,
          replyTo: report.userEmail || undefined,
          subject: `[NOVA Problem Report] ${report.category} — @${report.username}`,
          text: `Reporter: ${report.fullName} (@${report.username})\nUser Email: ${report.userEmail || 'N/A'}\nCategory: ${report.category}\n\nProblem:\n${report.message}`,
          html: `
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;background:#0a0a0c;border:1px solid #27272a;border-radius:20px;padding:28px;color:#f4f4f5;">
              <h2 style="margin:0 0 8px;color:#fff;">NOVA User Problem Report</h2>
              <p style="margin:0 0 16px;color:#a1a1aa;font-size:13px;">Category: <strong style="color:#c084fc;">${report.category}</strong></p>
              <div style="background:#18181b;border-radius:12px;padding:14px;font-size:13px;margin-bottom:14px;">
                <div><strong>Reporter:</strong> ${report.fullName} (@${report.username})</div>
                ${report.userEmail ? `<div><strong>User Email:</strong> ${report.userEmail}</div>` : ''}
              </div>
              <div style="background:#18181b;border-left:3px solid #9333ea;border-radius:8px;padding:14px;font-size:14px;line-height:1.55;white-space:pre-wrap;">${report.message.replace(/</g, '&lt;')}</div>
              ${photoHtmlBlock}
            </div>
          `,
          attachments
        })
        .catch(() => null);

      const timeoutPromise = new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), 2800);
      });

      const sentResult = await Promise.race([sendPromise, timeoutPromise]);
      if (timeoutId) clearTimeout(timeoutId);
      if (sentResult) {
        return { emailSent: true, emailDeliveryMode: 'smtp' };
      }
      try { transporter.close(); } catch {}
      console.info('[NOVA Reports] Delivered directly to Admin Inbox (SMTP relay unavailable on host)');
      return { emailSent: false, emailDeliveryMode: 'inbox_only' };
    } catch {
      try { transporter?.close(); } catch {}
      console.info('[NOVA Reports] Delivered directly to Admin Inbox (SMTP relay unavailable on host)');
      return { emailSent: false, emailDeliveryMode: 'inbox_only' };
    }
  }

  app.post('/api/reports', async (req: Request, res: Response) => {
    const { uid, category, message, photoDataUrl } = req.body || {};
    const cleanUid = String(uid || '').trim();
    const cleanCategory = String(category || 'Bug / Issue').trim().slice(0, 60);
    const cleanMessage = String(message || '').trim().slice(0, 3000);
    if (!cleanUid || !cleanMessage) {
      res.status(400).json({ error: 'Please describe your problem before sending.' });
      return;
    }
    if (!requireSelfOrAdmin(req, res, cleanUid)) return;

    const user = db.users.find((u) => u.uid === cleanUid && !u.deleted);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    let safePhoto: string | undefined;
    if (typeof photoDataUrl === 'string' && photoDataUrl.startsWith('data:image/')) {
      if (photoDataUrl.length > 12_000_000) {
        res.status(400).json({ error: 'Attached photo is too large (max ~8 MB).' });
        return;
      }
      safePhoto = photoDataUrl;
    }

    const targetAdminEmail = PROBLEM_REPORT_TARGET_EMAIL;
    const now = Date.now();
    const reportId = `rep_${now}_${Math.random().toString(36).substring(2, 7)}`;

    const emailResult = await dispatchProblemReportEmail({
      id: reportId,
      username: user.username,
      fullName: user.fullName,
      userEmail: user.email,
      targetAdminEmail,
      category: cleanCategory,
      message: cleanMessage,
      photoDataUrl: safePhoto
    });

    const record = {
      id: reportId,
      uid: user.uid,
      username: user.username,
      fullName: user.fullName,
      avatar: user.avatar || DEFAULT_HUMAN_AVATAR,
      userEmail: user.email,
      targetAdminEmail,
      category: cleanCategory,
      message: cleanMessage,
      ...(safePhoto ? { photoDataUrl: safePhoto } : {}),
      status: 'new' as const,
      emailSent: emailResult.emailSent,
      emailDeliveryMode: emailResult.emailDeliveryMode,
      createdAt: now,
      updatedAt: now
    };

    db.problemReports = db.problemReports || [];
    db.problemReports.unshift(record);
    if (db.problemReports.length > 500) db.problemReports = db.problemReports.slice(0, 500);
    saveDb();

    notifyAdmins({ type: 'problem_report', report: record });

    const gmailComposeUrl = buildReportGmailComposeUrl({
      targetGmail: targetAdminEmail,
      reporterName: user.fullName,
      reporterUsername: user.username,
      reporterEmail: user.email,
      category: cleanCategory,
      message: cleanMessage
    });

    res.json({
      success: true,
      report: record,
      gmailComposeUrl
    });
  });

  app.get('/api/reports/my/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.problemReports = db.problemReports || [];
    const reports = db.problemReports
      .filter((r) => r.uid === uid)
      .sort((a, b) => b.createdAt - a.createdAt);
    res.json({ success: true, reports });
  });

  app.get('/api/admin/reports', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const smtpConfigured = Boolean((process.env.SMTP_USER || process.env.EMAIL_USER) && (process.env.SMTP_PASS || process.env.EMAIL_PASS));
    db.problemReports = db.problemReports || [];
    const reports = [...db.problemReports].sort((a, b) => b.createdAt - a.createdAt);
    const paginated = applyOptionalPagination(reports, req);
    res.json({
      success: true,
      targetAdminEmail: PROBLEM_REPORT_TARGET_EMAIL,
      smtpConfigured,
      reports: paginated.items,
      ...(paginated.paginated ? { pagination: paginated.paginated } : {})
    });
  });

  app.patch('/api/admin/reports/:id', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const { id } = req.params;
    const { status, adminNote } = req.body || {};
    db.problemReports = db.problemReports || [];
    const report = db.problemReports.find((r) => r.id === id);
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    if (status === 'new' || status === 'reviewed' || status === 'resolved') {
      report.status = status;
    }
    if (typeof adminNote === 'string') {
      report.adminNote = adminNote.trim().slice(0, 500);
    }
    report.updatedAt = Date.now();
    saveDb();
    res.json({ success: true, report });
  });

  app.delete('/api/admin/reports/:id', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const { id } = req.params;
    db.problemReports = (db.problemReports || []).filter((r) => r.id !== id);
    saveDb();
    res.json({ success: true, message: 'Problem report permanently deleted.' });
  });

  // LIVE MAP & USER LOCATION TRACKING (100% Free Browser Geolocation + IP Fallback + OpenStreetMap Nominatim)
  async function reverseGeocodeCoords(lat: number, lng: number): Promise<{
    city?: string;
    region?: string;
    country?: string;
    displayAddress?: string;
  }> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1800);
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&addressdetails=1`,
        { signal: ctrl.signal, headers: { 'User-Agent': 'NOVA-Social-Universe/1.0 (contact@park.co.in)' } }
      );
      if (r.ok) {
        const d: any = await r.json();
        const addr = d?.address || {};
        const city = String(addr.city || addr.town || addr.village || addr.county || addr.state_district || '').trim() || undefined;
        const region = String(addr.state || addr.region || '').trim() || undefined;
        const country = String(addr.country || '').trim() || undefined;
        const displayAddress = String(d?.display_name || '').trim().slice(0, 220) || undefined;
        return { city, region, country, displayAddress };
      }
    } catch {} finally {
      clearTimeout(t);
    }
    return {};
  }

  app.get('/api/location/reverse', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon ?? req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.status(400).json({ error: 'Valid lat and lon are required.' });
      return;
    }
    const info = await reverseGeocodeCoords(lat, lon);
    res.json({ success: true, ...info });
  });

  app.get('/api/location/ip-fallback', async (req: Request, res: Response) => {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const ipParam = forwarded && !/^(127\.|::1|10\.|192\.168\.|172\.)/.test(forwarded) ? `${encodeURIComponent(forwarded)}/` : '';
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2200);
    try {
      const r = await fetch(`https://ipapi.co/${ipParam}json/`, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'NOVA-Social-Universe/1.0' }
      });
      if (r.ok) {
        const d: any = await r.json();
        const lat = Number(d?.latitude);
        const lng = Number(d?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const city = d?.city ? String(d.city) : undefined;
          const region = d?.region ? String(d.region) : undefined;
          const country = d?.country_name ? String(d.country_name) : undefined;
          const displayAddress = [city, region, country].filter(Boolean).join(', ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          res.json({ success: true, lat, lng, city, region, country, displayAddress, source: 'ip' });
          return;
        }
      }
    } catch {} finally {
      clearTimeout(t);
    }
    res.json({
      success: true,
      lat: 28.6139,
      lng: 77.209,
      city: 'New Delhi',
      region: 'Delhi',
      country: 'India',
      displayAddress: 'New Delhi, Delhi, India (Default Map Center — Enable GPS for exact pin)',
      source: 'ip'
    });
  });

  app.post('/api/location/update', async (req: Request, res: Response) => {
    const { uid, lat, lng, accuracyMeters, city, region, country, displayAddress, source } = req.body || {};
    const cleanUid = String(uid || '').trim();
    if (!requireSelfOrAdmin(req, res, cleanUid)) return;
    const user = db.users.find((u) => u.uid === cleanUid && !u.deleted);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const normalized = normalizeLocationUpdatePayload({ lat, lng, accuracyMeters, city, region, country, displayAddress, source });
    if (!normalized) {
      res.status(400).json({ error: 'Valid latitude and longitude are required.' });
      return;
    }

    if (!normalized.city && normalized.displayAddress === `${normalized.lat.toFixed(4)}, ${normalized.lng.toFixed(4)}`) {
      const rev = await reverseGeocodeCoords(normalized.lat, normalized.lng);
      if (rev.city) normalized.city = rev.city;
      if (rev.region) normalized.region = rev.region;
      if (rev.country) normalized.country = rev.country;
      if (rev.displayAddress) normalized.displayAddress = rev.displayAddress;
    }

    const now = Date.now();
    const record = {
      uid: user.uid,
      username: user.username,
      fullName: user.fullName,
      avatar: user.avatar || DEFAULT_HUMAN_AVATAR,
      email: user.email,
      ...normalized,
      updatedAt: now
    };

    db.userLocations = db.userLocations || {};
    db.userLocations[user.uid] = record;
    user.lastActive = now;
    scheduleSaveDb();

    notifyAdmins({ type: 'user_location_update', location: record });
    res.json({ success: true, location: record });
  });

  app.get('/api/location/me/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid || '').trim();
    if (!requireSelfOrAdmin(req, res, uid)) return;
    db.userLocations = db.userLocations || {};
    res.json({ success: true, location: db.userLocations[uid] || null });
  });

  app.get('/api/admin/locations', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    db.userLocations = db.userLocations || {};
    const now = Date.now();
    const locations = Object.values(db.userLocations)
      .map((loc) => {
        const u = db.users.find((x) => x.uid === loc.uid && !x.deleted);
        const isOnline = getUserOnlineState(u, now).isOnline;
        return {
          ...loc,
          username: u?.username || loc.username,
          fullName: u?.fullName || loc.fullName,
          avatar: u?.avatar || loc.avatar,
          email: u?.email || loc.email,
          isOnline
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const paginated = applyOptionalPagination(locations, req);
    res.json({
      success: true,
      locations: paginated.items,
      ...(paginated.paginated ? { pagination: paginated.paginated } : {})
    });
  });

  app.delete('/api/admin/locations/:uid', (req: Request, res: Response) => {
    if (!verifyAdmin(req)) {
      res.status(403).json({ error: 'Unauthorized: Admin privileges required.' });
      return;
    }
    const uid = String(req.params.uid || '').trim();
    db.userLocations = db.userLocations || {};
    delete db.userLocations[uid];
    saveDb();
    res.json({ success: true, message: 'User location history permanently deleted.' });
  });

  const resolveApkFilePath = (): string | null => {
    const downloadsApk = path.resolve(__dirname, 'downloads', 'nova-universe.apk');
    if (fs.existsSync(downloadsApk)) return downloadsApk;
    const publicApk = path.resolve(__dirname, 'public', 'nova-universe.apk');
    if (fs.existsSync(publicApk)) return publicApk;
    return null;
  };

  const TEMP_ZIP_PATH = '/tmp/nova-social-app.zip';
  const ensureAppZipReady = (): string | null => {
    if (fs.existsSync(TEMP_ZIP_PATH)) {
      const stat = fs.statSync(TEMP_ZIP_PATH);
      if (stat.size > 10000) return TEMP_ZIP_PATH;
    }
    try {
      execFileSync('python3', [path.resolve(__dirname, 'scripts', 'make_zip.py'), TEMP_ZIP_PATH], {
        cwd: __dirname,
        timeout: 30000
      });
    } catch (err) {
      console.error('Failed to auto-generate zip:', err);
    }
    return fs.existsSync(TEMP_ZIP_PATH) ? TEMP_ZIP_PATH : null;
  };

  // DOWNLOAD PACKAGE STATUS METADATA
  app.get('/api/app/download-info', (_req: Request, res: Response) => {
    const apkPath = resolveApkFilePath();
    const apkStat = apkPath && fs.existsSync(apkPath) ? fs.statSync(apkPath) : null;
    const zipStat = fs.existsSync(TEMP_ZIP_PATH) ? fs.statSync(TEMP_ZIP_PATH) : null;

    res.json({
      ok: true,
      apkAvailable: !!apkStat && apkStat.size > 10000,
      apkSizeBytes: apkStat?.size || 0,
      apkUrl: '/api/download/app-apk',
      zipAvailable: true,
      zipSizeBytes: zipStat?.size || 0,
      zipUrl: '/api/download/app-zip'
    });
  });

  // DOWNLOAD ANDROID APK FILE (.apk)
  app.get(['/api/download/app-apk', '/api/download/apk', '/nova-universe.apk', '/nova.apk'], (_req: Request, res: Response) => {
    const apkPath = resolveApkFilePath();
    if (apkPath && fs.existsSync(apkPath)) {
      const stat = fs.statSync(apkPath);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', 'attachment; filename="nova-universe.apk"');
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(apkPath);
    } else {
      res.status(404).json({ error: 'APK file not found' });
    }
  });

  // DOWNLOAD FULL APP ZIP PACKAGE (generated lazily in /tmp so dist/ and public/ stay slim)
  app.get(['/api/download/app-zip', '/api/download/zip', '/nova-social-app.zip'], (_req: Request, res: Response) => {
    const zipPath = ensureAppZipReady();
    if (zipPath && fs.existsSync(zipPath)) {
      const stat = fs.statSync(zipPath);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', 'attachment; filename="nova-social-app.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(zipPath);
    } else {
      res.status(404).json({ error: 'ZIP file not available' });
    }
  });

  // STANDALONE MOBILE INSTALLER LANDING PAGE (/install)
  app.get('/install', (req: Request, res: Response) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
    const baseUrl = `${proto}://${host}`;
    const hasApk = Boolean(resolveApkFilePath());
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Install NOVA Social Universe</title>
  <link rel="icon" type="image/png" href="/nova-icon-192-v3.png" />
  <link rel="icon" type="image/x-icon" href="/favicon.ico?v=nl3" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=nl3" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#080c14; color:#f8fafc; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:20px; }
    .card { max-width:440px; width:100%; background:#0f172a; border:1px solid rgba(168,85,247,.35); border-radius:24px; padding:24px; box-shadow:0 20px 60px rgba(0,0,0,.6); }
    .brand { display:flex; align-items:center; gap:14px; margin-bottom:14px; }
    .brand img { width:56px; height:56px; border-radius:16px; object-fit:cover; border:1px solid rgba(168,85,247,.4); box-shadow:0 8px 24px rgba(0,0,0,.45); }
    .btn { display:flex; align-items:center; justify-content:center; width:100%; padding:14px 16px; border-radius:14px; font-weight:700; text-decoration:none; color:#fff; margin-top:12px; font-size:14px; box-sizing:border-box; }
    .btn-primary { background:linear-gradient(90deg,#10b981,#0d9488); }
    .btn-apk { background:linear-gradient(90deg,#7c3aed,#4f46e5); }
    .btn-zip { background:#1e293b; border:1px solid #334155; font-size:13px; }
    .muted { color:#94a3b8; font-size:13px; line-height:1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <img src="/nova-logo-v3.png" alt="NOVA" />
      <div>
        <h1 style="margin:0 0 2px;font-size:21px;">NOVA Social Universe</h1>
        <span style="font-size:12px;color:#c084fc;font-weight:600;">Official Mobile App</span>
      </div>
    </div>
    <p class="muted" style="margin:0 0 16px;">Open NOVA in Chrome or Safari and choose <strong>Install app</strong> (not &ldquo;Create shortcut&rdquo;) so only the NOVA logo appears without any browser badge.</p>
    <a class="btn btn-primary" href="${baseUrl}/">Open &amp; Install NOVA App Now</a>
    ${hasApk ? `<a class="btn btn-apk" href="/api/download/app-apk" download="nova-universe.apk">Download Android App (.apk)</a>` : ''}
    <a class="btn btn-zip" href="/api/download/app-zip" download="nova-social-app.zip">Download App Package (.zip)</a>
  </div>
</body>
</html>`);
  });

  app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.type('application/manifest+json').json({
      id: '/',
      name: 'NOVA Social Universe',
      short_name: 'NOVA',
      description: 'Official Social Universe with real-time connectivity, verified creators, calls, and stories.',
      theme_color: '#0A0A0C',
      background_color: '#0A0A0C',
      display: 'standalone',
      orientation: 'any',
      start_url: '/',
      scope: '/',
      icons: [
        { src: '/nova-icon-192-v3.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/nova-icon-512-v3.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/nova-icon-maskable-512-v3.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    });
  });

  // Ensure unmatched /api routes & API errors always return JSON (never HTML fallback pages)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      console.error('[NOVA API Unhandled Error]:', err);
      res.status(err?.status || 500).json({
        error: err?.message || 'Unexpected server error.'
      });
      return;
    }
    next(err);
  });

  // VITE DEV SERVER OR STATIC ASSETS
  let vite: ViteDevServer | null = null;
  let viteReadyPromise: Promise<void> | null = null;
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath).toLowerCase();
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'build-info.json' ||
            base.startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (base === 'manifest.webmanifest') {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (base.endsWith('.png') || base.endsWith('.ico')) {
            res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
          }
        }
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    viteReadyPromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          watch: null
        },
        appType: 'spa'
      })
    ).then((createdVite) => {
      vite = createdVite;
    });

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (vite) {
        return vite.middlewares(req, res, next);
      }
      if (!viteReadyPromise) {
        return next();
      }
      viteReadyPromise
        .then(() => {
          if (vite) {
            vite.middlewares(req, res, next);
          } else {
            next();
          }
        })
        .catch(next);
    });
  }

  server.on('error', (err: any) => {
    console.error('[NOVA Server] HTTP server error:', err);
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[NOVA Server] Running on http://0.0.0.0:${PORT}`);
  });

  if (viteReadyPromise) {
    viteReadyPromise.catch((err) => {
      console.error('[NOVA Server] Failed to initialize Vite dev middleware:', err);
      process.exit(1);
    });
  }

  const shutdown = async () => {
    isShuttingDown = true;
    clearInterval(cleanupTimer);
    saveDb();
    cleanupStaleDbTempFiles();
    try {
      await vite?.close();
    } catch {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
