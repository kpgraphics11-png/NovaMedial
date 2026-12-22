import {
  DEFAULT_AUDIO_COVER_DATA_URI,
  detectMusicGenre,
  isSpamKaraokeArtist,
  type MusicGenreCategory
} from './socialLogic';
import type { NormalizedMusicTrack } from './fullAudioResolver';
import type { YouTubeVideoItem } from '../types';

export const NOVA_REF_PREFIX = 'nova-ref://';
export const DAILYMOTION_ID_PREFIX = 'dm_';
export const NOVA_MUSIC_ID_PREFIX = 'nm_';

const VALID_REF_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const VALID_DM_ID_RE = /^[a-zA-Z0-9]{4,16}$/;

export const ALLOWED_AUDIO_STREAM_HOST_RE =
  /(^|\.)(saavncdn\.com|mzstatic\.com|apple\.com|audius\.co|sndcdn\.com|soundcloud\.com|soundcloud\.cloud|r2\.cloudflarestorage\.com)$/i;

export function isAllowedAudioStreamHost(hostname: string): boolean {
  const clean = String(hostname || '').trim().toLowerCase();
  if (!clean) return false;
  return ALLOWED_AUDIO_STREAM_HOST_RE.test(clean);
}

export function buildNovaRefUrl(refId: string): string {
  const clean = String(refId || '').trim();
  return `${NOVA_REF_PREFIX}${clean}`;
}

export function parseNovaRefId(rawUrl: string): string | null {
  const clean = String(rawUrl || '').trim();
  if (!clean.startsWith(NOVA_REF_PREFIX)) return null;
  const candidate = clean.slice(NOVA_REF_PREFIX.length).split(/[?#]/)[0].trim();
  return VALID_REF_ID_RE.test(candidate) ? candidate : null;
}

export const ARCHIVE_MOVIE_ID_PREFIX = 'ia_';

export function isEmbedOnlyVideoId(videoId: string): boolean {
  const id = String(videoId || '');
  return id.startsWith(DAILYMOTION_ID_PREFIX) || id.startsWith(ARCHIVE_MOVIE_ID_PREFIX);
}

export function isAllowedExternalEmbedUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname === 'www.dailymotion.com' && parsed.pathname.startsWith('/embed/video/')) {
      return true;
    }
    if (parsed.hostname === 'archive.org' && parsed.pathname.startsWith('/embed/')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function parseDurationTextToSeconds(text: string): number {
  const raw = String(text || '').trim();
  if (!raw || !/^\d{1,2}(:\d{2}){1,2}$/.test(raw)) return 0;
  const parts = raw.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function formatVideoLengthText(seconds: number): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (total === 0) return '0:00';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatCompactViews(views: number): string {
  const n = Math.max(0, Math.floor(Number(views) || 0));
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B views`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M views`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K views`;
  if (n > 0) return `${n} views`;
  return 'Featured';
}

export function upscaleYtMusicThumb(url: string): string {
  const clean = String(url || '').trim();
  if (!clean) return DEFAULT_AUDIO_COVER_DATA_URI;
  if (!/^https?:\/\//i.test(clean)) return DEFAULT_AUDIO_COVER_DATA_URI;
  return clean
    .replace(/^http:\/\//i, 'https://')
    .replace(/=w\d+-h\d+([^&\s]*)/i, '=w544-h544$1')
    .replace(/=s\d+(-[a-z0-9-]+)?$/i, '=s544$1');
}

function isClutterMusicTitle(title: string, artist: string): boolean {
  const combined = `${title} ${artist}`.toLowerCase();
  if (isSpamKaraokeArtist(artist)) return true;
  return /\b(karaoke|8-bit|ringtone|instrumental tribute|piano cover|lullaby version|slowed \+ reverb|music box)\b/i.test(
    combined
  );
}

/**
 * Checks whether a normalized track belongs cleanly to the Hollywood / English pop catalog.
 * Filters out Bollywood movie tracks (`(From "...")`, Devanagari, common Hindi markers).
 */
export function isLikelyHollywoodTrack(track: {
  title?: string;
  artist?: string;
  genre?: string;
}): boolean {
  const title = String(track.title || '');
  const artist = String(track.artist || '');
  const genre = String(track.genre || '').toLowerCase();
  const combined = `${title} ${artist}`;
  const lower = combined.toLowerCase();

  // Reject Devanagari / Tamil / Telugu / Gurmukhi scripts
  if (/[\u0900-\u097F\u0A00-\u0A7F\u0B80-\u0BFF\u0C00-\u0C7F]/.test(combined)) {
    return false;
  }

  // Reject unmistakable Bollywood / Indian regional song indicators
  const hindiSignals =
    /\b(arijit|pritam|shreya ghoshal|atif aslam|sonu nigam|kumar sanu|alka yagnik|udit narayan|kishore kumar|lata mangeshkar|jubin nautiyal|vishal mishra|b praak|neha kakkar|badshah|honey singh|diljit|sidhu moose|masoom sharma|anirudh|rahman|bollywood|hindi|punjabi|haryanvi|bhojpuri|tollywood|kollywood|tu mil jaaye|tum hi ho|kesariya|channa mereya|dilbar|kaun tujhe|tera hone|tujhe kitna|ishq|pyaar|pyar|dil |zindagi|mohabbat|sanam|bewafa|yaar|jatt|desh)\b/i;
  if (hindiSignals.test(lower)) {
    return false;
  }

  if (/\(from\s+["']?king["']?\)/i.test(lower)) {
    return false;
  }

  if (genre === 'bollywood' || genre === 'haryanvi' || genre === 'punjabi' || genre === 'south' || genre === 'sufi' || genre === 'bhojpuri') {
    return false;
  }

  return true;
}

const COMPILATION_MIX_RE =
  /\b(top\s*\d+\s*(pop\s+|english\s+|hindi\s+|bollywood\s+|hollywood\s+)?songs?|playlist\s*\d{0,4}|billboard\s*top\s*\d+|non[- ]?stop|jukebox|megamix|best\s+(pop|english|hindi|bollywood|hollywood)\s+hits|songs\s+of\s+the\s+decade|viral\s+tiktok\s+hits|mashup\s+mix|back\s+to\s+back|\d+\s+hour(s)?\s+(mix|songs|music)|hits\s+20\d{2})\b/i;

export function stripProviderMentions(text: string): string {
  return String(text || '')
    .replace(/\b(youtube music|yt music|youtube|spotify|apple music|jiosaavn|saavn|wynk|gaana|hungama|soundcloud|audius|dailymotion|itunes|nova stream)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Clean noisy video-upload title spam (`Full Song:`, `| Official Video | New Song 2026 | ...`, `#shorts`)
 * into a crisp streaming song title while keeping genuine subtitle/film context.
 */
export function sanitizeDisplaySongTitle(rawTitle: string): string {
  let clean = stripProviderMentions(String(rawTitle || ''))
    .replace(/#[\w\d_]+/g, ' ')
    .replace(/^(full\s*(video\s*)?song|official\s*(music\s*)?video|lyrical\s*video|new\s*(hindi\s*|punjabi\s*|haryanvi\s*|english\s*)?song\s*\d{0,4})\s*[:\-|]+\s*/i, '')
    .replace(/\[[^\]]*(official|lyrical|video|audio|4k|8k|hd|full\s*song|new\s*song)[^\]]*\]/gi, ' ')
    .replace(/\((official\s*(music\s*)?video|lyrical\s*video|full\s*video(\s*song)?|video\s*song|audio\s*song|hd\s*video|4k\s*video)\)/gi, ' ');

  if (clean.includes('|')) {
    const segments = clean
      .split('|')
      .map((s) => s.trim())
      .filter((s) => {
        if (!s) return false;
        if (/^(new\s*(hindi|punjabi|haryanvi|english)?\s*song(\s*\d{4})?|song\s*new|official\s*(music\s*)?video|lyrical(\s*video)?|hindi\s*love\s*song|romantic\s*song|full\s*(video\s*)?song|4k\s*video|8k\s*full\s*video\s*song|audio)$/i.test(s)) {
          return false;
        }
        return true;
      });
    if (segments.length > 0) {
      const meaningful = segments.filter(
        (s) => !/^(lyrics|lyrical|t-?series|sony music|tips official|zee music|love song\s*\d{0,4})$/i.test(s)
      );
      const pool = meaningful.length > 0 ? meaningful : segments;
      clean = pool.slice(0, 2).join(' · ');
      // If first segment was just the artist name and second is the real title, keep second first
      if (pool.length >= 2 && pool[0].split(/\s+/).length <= 3 && pool[1].length >= 4 && !/^(official|lyrics|new song)/i.test(pool[1])) {
        const p0Lower = pool[0].toLowerCase();
        const looksLikeArtistOnly = /^(arijit|shreya|pritam|diljit|kk|atif|sonu|neha|jubin|vishal|masoom|shubh|badshah|honey|the weeknd|taylor swift)/i.test(p0Lower);
        if (looksLikeArtistOnly) {
          clean = pool.slice(1, 3).join(' · ');
        }
      }
    }
  }

  clean = clean
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-·:|]+|[\s\-·:|]+$/g, '')
    .trim();

  return clean || String(rawTitle || '').trim();
}

/**
 * Ensures only genuine single music tracks (<= 15 min, non-compilation/playlist mixes) appear in feeds.
 */
export function isSingleMusicTrack(track: {
  title?: string;
  artist?: string;
  duration?: number;
  totalDuration?: number;
}): boolean {
  const title = String(track?.title || '').trim();
  const artist = String(track?.artist || '').trim();
  if (!title) return false;
  if (isClutterMusicTitle(title, artist)) return false;
  if (COMPILATION_MIX_RE.test(title) || COMPILATION_MIX_RE.test(`${title} ${artist}`)) {
    return false;
  }
  const dur = Number(track?.duration || track?.totalDuration || 0);
  if (Number.isFinite(dur) && dur > 0 && (dur < 15 || dur > 900)) {
    return false;
  }
  return true;
}

/**
 * Rich vinyl + acoustic-wave fallback artwork per artist (replaces flat 2-letter monogram circles).
 */
export function buildArtistAvatarFallbackUri(artistName: string): string {
  const clean = String(artistName || 'Artist').trim() || 'Artist';
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  const palettes: Array<[string, string, string]> = [
    ['#10b981', '#0f766e', '#042f2e'],
    ['#8b5cf6', '#6d28d9', '#1e1b4b'],
    ['#f43f5e', '#be123c', '#2e1018'],
    ['#06b6d4', '#0369a1', '#082f49'],
    ['#f59e0b', '#b45309', '#291504'],
    ['#ec4899', '#9d174d', '#2b091c']
  ];
  const [c1, c2, bg] = palettes[hash % palettes.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="ag" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="160" height="160" rx="80" fill="${bg}"/><circle cx="80" cy="80" r="68" fill="none" stroke="url(#ag)" stroke-width="4" opacity="0.75"/><circle cx="80" cy="80" r="46" fill="none" stroke="url(#ag)" stroke-width="2" opacity="0.45"/><circle cx="80" cy="80" r="24" fill="url(#ag)" opacity="0.9"/><circle cx="80" cy="80" r="7" fill="${bg}"/><path d="M44 106 Q62 84 80 106 T116 106" fill="none" stroke="#ffffff" stroke-opacity="0.65" stroke-width="3" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function collectShelfItems(json: any): any[] {
  const collected: any[] = [];
  const tabs = json?.contents?.tabbedSearchResultsRenderer?.tabs;
  if (!Array.isArray(tabs)) return collected;

  for (const tab of tabs) {
    const sections = tab?.tabRenderer?.content?.sectionListRenderer?.contents;
    if (!Array.isArray(sections)) continue;
    for (const sec of sections) {
      const shelfContents = sec?.musicShelfRenderer?.contents;
      if (Array.isArray(shelfContents)) {
        collected.push(...shelfContents);
      }
      const cardShelf = sec?.musicCardShelfRenderer;
      if (cardShelf?.onTap?.watchEndpoint?.videoId) {
        collected.push({ musicCardShelfRenderer: cardShelf });
      }
    }
  }
  return collected;
}

export function parseYtMusicSearchResults(
  json: any,
  limit = 20,
  preferredGenre?: MusicGenreCategory
): NormalizedMusicTrack[] {
  const items = collectShelfItems(json);
  const out: NormalizedMusicTrack[] = [];
  const seen = new Set<string>();

  for (const entry of items) {
    let videoId = '';
    let title = '';
    let artist = '';
    let durationSec = 0;
    let thumbUrl = '';

    const renderer = entry?.musicResponsiveListItemRenderer;
    const card = entry?.musicCardShelfRenderer;

    if (renderer) {
      videoId =
        String(renderer?.playlistItemData?.videoId || '').trim() ||
        String(renderer?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId || '').trim();

      const flexCols = Array.isArray(renderer.flexColumns) ? renderer.flexColumns : [];
      const titleRuns = flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
      if (Array.isArray(titleRuns) && titleRuns.length > 0) {
        title = titleRuns.map((r: any) => String(r?.text || '')).join('').trim();
        if (!videoId) {
          videoId = String(titleRuns[0]?.navigationEndpoint?.watchEndpoint?.videoId || '').trim();
        }
      }

      const metaRuns = flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
      if (Array.isArray(metaRuns) && metaRuns.length > 0) {
        const artistParts: string[] = [];
        for (const r of metaRuns) {
          const txt = String(r?.text || '').trim();
          if (!txt || txt === '•' || txt === '·' || txt === ',') continue;
          const parsedDur = parseDurationTextToSeconds(txt);
          if (parsedDur > 0) {
            durationSec = parsedDur;
            continue;
          }
          if (/^(song|video|single|album|ep|\d+(\.\d+)?[kmb]?\s+plays?)$/i.test(txt)) continue;
          if (/^(views?)$/i.test(txt)) continue;
          if (r?.navigationEndpoint?.browseEndpoint) {
            const pageType = String(
              r.navigationEndpoint.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || ''
            );
            if (pageType.includes('ALBUM')) continue;
            artistParts.push(txt);
          } else if (artistParts.length === 0) {
            artistParts.push(txt);
          }
        }
        artist = artistParts.slice(0, 3).join(', ').trim();
      }

      const thumbs = renderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      if (Array.isArray(thumbs) && thumbs.length > 0) {
        thumbUrl = String(thumbs[thumbs.length - 1]?.url || '').trim();
      }
    } else if (card) {
      videoId = String(card?.onTap?.watchEndpoint?.videoId || '').trim();
      const titleRuns = card?.title?.runs;
      if (Array.isArray(titleRuns)) {
        title = titleRuns.map((r: any) => String(r?.text || '')).join('').trim();
      }
      const subRuns = card?.subtitle?.runs;
      if (Array.isArray(subRuns)) {
        const parts: string[] = [];
        for (const r of subRuns) {
          const txt = String(r?.text || '').trim();
          if (!txt || txt === '•' || txt === '·') continue;
          const parsedDur = parseDurationTextToSeconds(txt);
          if (parsedDur > 0) {
            durationSec = parsedDur;
            continue;
          }
          if (/^(song|video|single|album|ep)$/i.test(txt)) continue;
          parts.push(txt);
        }
        artist = parts[0] || '';
      }
      const thumbs = card?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      if (Array.isArray(thumbs) && thumbs.length > 0) {
        thumbUrl = String(thumbs[thumbs.length - 1]?.url || '').trim();
      }
    }

    if (!VALID_REF_ID_RE.test(videoId) || seen.has(videoId)) continue;
    title = sanitizeDisplaySongTitle(title);
    artist = stripProviderMentions(artist) || 'Featured Artist';
    if (!title) continue;
    if (!isSingleMusicTrack({ title, artist, duration: durationSec })) continue;

    seen.add(videoId);
    const dur = durationSec > 0 ? durationSec : 210;
    const detectedGenre = preferredGenre || detectMusicGenre('', title, artist);
    const snippetStart = Math.min(25, Math.floor(dur * 0.2));

    out.push({
      id: `${NOVA_MUSIC_ID_PREFIX}${videoId}`,
      title,
      artist,
      genre: detectedGenre,
      cover: upscaleYtMusicThumb(thumbUrl),
      url: buildNovaRefUrl(videoId),
      duration: dur,
      totalDuration: dur,
      isFullSong: true,
      snippetStart,
      snippetEnd: dur
    });

    if (out.length >= limit) break;
  }

  return out;
}

export async function searchSilentMusicCatalog(
  query: string,
  limit = 20,
  options?: { gl?: string; preferredGenre?: MusicGenreCategory }
): Promise<NormalizedMusicTrack[]> {
  const q = String(query || '').trim();
  if (!q) return [];
  const safeLimit = Math.max(5, Math.min(40, Math.floor(Number(limit) || 20)));
  const gl = String(options?.gl || 'IN').toUpperCase();

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  try {
    const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/'
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20250115.01.00',
            hl: 'en',
            gl
          }
        },
        query: q,
        // Songs filter token
        params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D'
      })
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const parsed = parseYtMusicSearchResults(data, safeLimit, options?.preferredGenre);
    if (options?.preferredGenre === 'hollywood') {
      return parsed.filter(isLikelyHollywoodTrack);
    }
    return parsed;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export function parseDailymotionVideos(json: any, limit = 8): YouTubeVideoItem[] {
  const list = Array.isArray(json?.list) ? json.list : [];
  const out: YouTubeVideoItem[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    const rawId = String(item?.id || '').trim();
    if (!VALID_DM_ID_RE.test(rawId) || seen.has(rawId)) continue;
    const title = stripProviderMentions(String(item?.title || '').trim());
    const duration = Math.max(0, Math.floor(Number(item?.duration || 0)));
    const thumb = String(item?.thumbnail_480_url || item?.thumbnail_360_url || item?.thumbnail_240_url || '').trim();
    if (!title || !/^https:\/\//i.test(thumb)) continue;
    // Skip very short broken clips or multi-hour streams
    if (duration > 0 && (duration < 15 || duration > 14400)) continue;

    seen.add(rawId);
    const channel = stripProviderMentions(String(item?.['owner.screenname'] || item?.owner_screenname || 'NOVA Creator'));
    const views = Number(item?.views_total || 0);
    const embedUrl = `https://www.dailymotion.com/embed/video/${encodeURIComponent(rawId)}?ui-logo=0&sharing-enable=0&endscreen-enable=0&queue-enable=0&ui-start-screen-info=0&autoplay=1`;

    out.push({
      videoId: `${DAILYMOTION_ID_PREFIX}${rawId}`,
      title,
      channel: channel || 'NOVA Creator',
      viewCountText: formatCompactViews(views),
      publishedTimeText: 'HD Stream',
      lengthText: duration > 0 ? formatVideoLengthText(duration) : 'HD',
      thumb,
      isShort: duration > 0 && duration <= 60,
      embedUrl
    });

    if (out.length >= limit) break;
  }

  return out;
}

export async function searchDailymotionPublicVideos(
  query: string,
  limit = 6
): Promise<YouTubeVideoItem[]> {
  const q = String(query || '').trim();
  if (!q) return [];
  const safeLimit = Math.max(1, Math.min(20, Math.floor(Number(limit) || 6)));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const url = `https://api.dailymotion.com/videos?search=${encodeURIComponent(q)}&fields=id,title,duration,thumbnail_480_url,owner.screenname,views_total&flags=no_live&family_filter=true&limit=${safeLimit * 2}`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      }
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    return parseDailymotionVideos(data, safeLimit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const VALID_ARCHIVE_ID_RE = /^[a-zA-Z0-9._-]{3,100}$/;
const UNSAFE_MOVIE_TITLE_RE =
  /\b(sex|sexual|porn|erotic|erotica|nude|nudity|xxx|nsfw|adult only|stag film|marijuana madness|reefer madness|strip|playboy|hentai|fetish)\b/i;

export function parseArchiveMovies(json: any, limit = 5): YouTubeVideoItem[] {
  const docs = Array.isArray(json?.response?.docs) ? json.response.docs : [];
  const out: YouTubeVideoItem[] = [];
  const seen = new Set<string>();

  for (const doc of docs) {
    const rawId = String(doc?.identifier || '').trim();
    if (!VALID_ARCHIVE_ID_RE.test(rawId) || seen.has(rawId)) continue;
    const rawTitle = Array.isArray(doc?.title) ? doc.title[0] : doc?.title;
    const title = stripProviderMentions(String(rawTitle || '').trim());
    if (!title || title.length < 3) continue;
    const rawCreator = Array.isArray(doc?.creator) ? doc.creator[0] : doc?.creator;
    const combined = `${rawId} ${title} ${String(rawCreator || '')}`;
    if (UNSAFE_MOVIE_TITLE_RE.test(combined)) continue;

    seen.add(rawId);
    const downloads = Number(doc?.downloads || 0);
    const year = String(doc?.year || '').trim();
    const channel = stripProviderMentions(String(rawCreator || 'Classic Cinema')) || 'Classic Cinema';

    out.push({
      videoId: `${ARCHIVE_MOVIE_ID_PREFIX}${rawId}`,
      title: year && !title.includes(year) ? `${title} (${year})` : title,
      channel: channel.slice(0, 48),
      viewCountText: formatCompactViews(downloads),
      publishedTimeText: 'Full Film',
      lengthText: 'Movie',
      thumb: `https://archive.org/services/img/${encodeURIComponent(rawId)}`,
      isShort: false,
      embedUrl: `https://archive.org/embed/${encodeURIComponent(rawId)}?autoplay=1`
    });

    if (out.length >= limit) break;
  }

  return out;
}

export async function searchPublicDomainMovies(
  query: string,
  limit = 4
): Promise<YouTubeVideoItem[]> {
  const q = String(query || '').trim();
  const safeLimit = Math.max(1, Math.min(12, Math.floor(Number(limit) || 4)));
  const cleanedQ = q
    .replace(/\b(full movie|full film|hd|4k|hindi dubbed|download|free|watch online|moviebox|netpro|netlify)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const searchClause = cleanedQ
    ? `mediatype:movies AND collection:(feature_films OR moviesandfilms OR classic_tv) AND (${cleanedQ}) AND -subject:erotica AND -subject:adult AND -title:sex`
    : `mediatype:movies AND collection:feature_films AND -subject:erotica AND -subject:adult AND -title:sex`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(searchClause)}&fl[]=identifier,title,creator,downloads,year&sort[]=downloads+desc&rows=${safeLimit * 4}&output=json`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'NOVA-Watch/1.0',
        Accept: 'application/json'
      }
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    return parseArchiveMovies(data, safeLimit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
