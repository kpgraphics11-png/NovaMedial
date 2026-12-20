import {
  DEFAULT_AUDIO_COVER_DATA_URI,
  decodeHtmlEntities,
  detectMusicGenre,
  isFullLengthTrack,
  type MusicGenreCategory
} from './socialLogic';
import {
  isLikelyHollywoodTrack,
  searchSilentMusicCatalog
} from './ytMusicCatalog';

export interface NormalizedMusicTrack {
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
}

export interface FullAudioResolution {
  streamUrl: string;
  durationSeconds: number;
  provider: 'jiosaavn' | 'soundcloud' | 'audius';
  matchedTitle: string;
  matchedArtist: string;
  isHls?: boolean;
}

const DES_IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7
];
const DES_FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25
];
const DES_E = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1
];
const DES_P = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25
];
const DES_PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4
];
const DES_PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32
];
const DES_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const DES_SBOX = [
  [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
  [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
  [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
  [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
  [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
  [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
  [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
  [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]
];

function permuteBits(bits: number[], table: number[]): number[] {
  return table.map((i) => bits[i - 1]);
}

function bytesToBits(b: Uint8Array): number[] {
  const out: number[] = [];
  for (let idx = 0; idx < b.length; idx++) {
    const byte = b[idx];
    for (let bit = 7; bit >= 0; bit--) {
      out.push((byte >> bit) & 1);
    }
  }
  return out;
}

function bitsToBytes(bits: number[]): Uint8Array {
  const out = new Uint8Array(bits.length / 8);
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) {
      v = (v << 1) | bits[i * 8 + j];
    }
    out[i] = v;
  }
  return out;
}

function generateDesSubkeys(keyStr: string): number[][] {
  const keyBytes = new TextEncoder().encode(keyStr);
  const k = permuteBits(bytesToBits(keyBytes), DES_PC1);
  let C = k.slice(0, 28);
  let D = k.slice(28);
  const subkeys: number[][] = [];
  for (let r = 0; r < 16; r++) {
    const s = DES_SHIFTS[r];
    C = C.slice(s).concat(C.slice(0, s));
    D = D.slice(s).concat(D.slice(0, s));
    subkeys.push(permuteBits(C.concat(D), DES_PC2));
  }
  return subkeys;
}

/**
 * Pure-JS DES-ECB decryptor compatible with Node 22+ (which disables OpenSSL `des-ecb`).
 * Decodes JioSaavn `encrypted_media_url` payloads to HTTPS `.mp4` stream URLs.
 */
export function decryptJioSaavnMediaUrl(encryptedBase64: string, keyStr = '38346591'): string {
  const trimmed = String(encryptedBase64 || '').trim();
  if (!trimmed) return '';

  const binStr =
    typeof Buffer !== 'undefined'
      ? Buffer.from(trimmed, 'base64')
      : Uint8Array.from(atob(trimmed), (c) => c.charCodeAt(0));
  const data = binStr instanceof Uint8Array ? binStr : new Uint8Array(binStr);
  if (data.length === 0 || data.length % 8 !== 0) return '';

  const subkeys = generateDesSubkeys(keyStr).reverse();
  const out = new Uint8Array(data.length);

  for (let off = 0; off < data.length; off += 8) {
    const block = permuteBits(bytesToBits(data.subarray(off, off + 8)), DES_IP);
    let L = block.slice(0, 32);
    let R = block.slice(32);
    for (let r = 0; r < 16; r++) {
      const exp = permuteBits(R, DES_E);
      const xored = exp.map((b, i) => b ^ subkeys[r][i]);
      const sBits: number[] = [];
      for (let s = 0; s < 8; s++) {
        const chunk = xored.slice(s * 6, s * 6 + 6);
        const row = (chunk[0] << 1) | chunk[5];
        const col = (chunk[1] << 3) | (chunk[2] << 2) | (chunk[3] << 1) | chunk[4];
        const val = DES_SBOX[s][row * 16 + col];
        for (let b = 3; b >= 0; b--) {
          sBits.push((val >> b) & 1);
        }
      }
      const f = permuteBits(sBits, DES_P);
      const nextR = L.map((b, i) => b ^ f[i]);
      L = R;
      R = nextR;
    }
    const finalBytes = bitsToBytes(permuteBits(R.concat(L), DES_FP));
    out.set(finalBytes, off);
  }

  const pad = out[out.length - 1];
  const unpadded = pad >= 1 && pad <= 8 ? out.subarray(0, out.length - pad) : out;
  const decoded = new TextDecoder('utf-8').decode(unpadded).trim();
  if (!/^https?:\/\//i.test(decoded)) return '';
  return decoded
    .replace(/_96\.mp4$/i, '_320.mp4')
    .replace(/^http:\/\//i, 'https://');
}

export function normalizeJioSaavnWebSongResult(raw: any): NormalizedMusicTrack | null {
  if (!raw || !raw.title) return null;
  const dur = Math.floor(Number(raw?.more_info?.duration || raw?.duration || 0));
  if (!Number.isFinite(dur) || dur < 30 || dur > 900) return null;

  const encUrl = String(raw?.more_info?.encrypted_media_url || '').trim();
  const decryptedUrl = encUrl ? decryptJioSaavnMediaUrl(encUrl) : '';
  const directPreview = String(raw?.more_info?.vlink || '').trim();
  const url = decryptedUrl || ( /^https?:\/\//i.test(directPreview) ? directPreview : '' );
  if (!url) return null;

  const title = decodeHtmlEntities(String(raw.title));
  const primaryArtists = Array.isArray(raw?.more_info?.artistMap?.primary_artists)
    ? raw.more_info.artistMap.primary_artists
        .map((a: any) => decodeHtmlEntities(String(a?.name || '')))
        .filter(Boolean)
    : [];
  const subtitleFallback = decodeHtmlEntities(String(raw.subtitle || '').split('-')[0] || '').trim();
  const artist =
    primaryArtists.length > 0
      ? primaryArtists.slice(0, 3).join(', ')
      : subtitleFallback || 'Indian Artist';

  const cover = String(raw.image || '')
    .replace(/-150x150\.jpg$/i, '-500x500.jpg')
    .replace(/-50x50\.jpg$/i, '-500x500.jpg') || DEFAULT_AUDIO_COVER_DATA_URI;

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
 * Extracts clean, prioritized music search queries from noisy YouTube titles and channel names.
 */
export function extractSongSearchQueries(title: string, channel = ''): string[] {
  const cleanChannel = String(channel || '')
    .replace(/vevo|official|topic|music|records|entertainment|shorts/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const segments = String(title || '')
    .split(/[|•/]+/)
    .map((s) =>
      s
        .replace(/\(official.*?\)|\[official.*?\]|\(audio.*?\)|\[audio.*?\]|\(lyrical.*?\)|\[4k.*?\]|\(full.*?\)|#shorts/gi, ' ')
        .replace(/\b(official|music video|lyrical video|full song|full video|4k|8k|hd|60fps|hdr|latest hit songs?\s*\d*|prod\.?\s*by\s+[\w\s]+)\b/gi, ' ')
        .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((s) => s.length >= 2);

  const primary = segments[0] || '';
  const queries: string[] = [];

  // Handle "Artist - Song Title" pattern cleanly
  const dashParts = primary.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (dashParts.length >= 2) {
    const [left, right] = dashParts;
    if (cleanChannel && left.toLowerCase().includes(cleanChannel.toLowerCase())) {
      queries.push(`${right} ${cleanChannel}`);
      queries.push(right);
    } else if (cleanChannel && right.toLowerCase().includes(cleanChannel.toLowerCase())) {
      queries.push(`${left} ${cleanChannel}`);
      queries.push(left);
    } else {
      queries.push(`${right} ${left}`);
      queries.push(`${left} ${right}`);
      queries.push(right);
    }
  }

  if (primary) {
    if (cleanChannel && !primary.toLowerCase().includes(cleanChannel.toLowerCase())) {
      queries.push(`${primary} ${cleanChannel}`);
    }
    queries.push(primary);
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const q of queries) {
    const norm = q.trim().replace(/\s+/g, ' ');
    if (norm.length >= 3 && !seen.has(norm.toLowerCase())) {
      seen.add(norm.toLowerCase());
      deduped.push(norm.slice(0, 75));
    }
  }
  return deduped.slice(0, 3);
}

function tokenizeWords(input: string): string[] {
  return String(input || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Scores a full-track candidate against the requested video title/channel.
 * Strongly rewards full-length tracks (90s–480s) and authentic title/artist matches,
 * while penalizing unsolicited remixes, slowed+reverb, lofi, or mashups.
 */
export function scoreFullAudioCandidate(params: {
  queryTitle: string;
  queryChannel: string;
  candidateTitle: string;
  candidateArtist: string;
  durationSeconds: number;
}): number {
  const qLower = `${params.queryTitle} ${params.queryChannel}`.toLowerCase();
  const cTitleLower = String(params.candidateTitle || '').toLowerCase();
  const cArtistLower = String(params.candidateArtist || '').toLowerCase();
  const cAllLower = `${cTitleLower} ${cArtistLower}`;
  const dur = Number(params.durationSeconds || 0);

  if (!Number.isFinite(dur) || dur < 60 || dur > 900) {
    return -100;
  }

  let score = 20;
  if (dur >= 120 && dur <= 420) score += 25;

  const qTitleTokens = tokenizeWords(extractSongSearchQueries(params.queryTitle, '')[0] || params.queryTitle);
  const cTokens = new Set(tokenizeWords(cAllLower));
  let matchedCount = 0;
  for (const tok of qTitleTokens) {
    if (cTokens.has(tok)) matchedCount++;
  }
  if (qTitleTokens.length > 0) {
    score += Math.round((matchedCount / qTitleTokens.length) * 45);
  }

  const channelTokens = tokenizeWords(params.queryChannel);
  for (const tok of channelTokens) {
    if (cArtistLower.includes(tok) || cTitleLower.includes(tok)) {
      score += 18;
    }
  }

  const variantTerms = ['slowed', 'reverb', 'lofi', 'lo-fi', 'remix', 'mashup', '8d', 'karaoke', 'instrumental', 'ringtone', 'cover'];
  for (const term of variantTerms) {
    if (cTitleLower.includes(term) && !qLower.includes(term)) {
      score -= 22;
    }
  }
  if (/\bx\b/i.test(cTitleLower) && !/\bx\b/i.test(params.queryTitle.toLowerCase())) {
    score -= 20;
  }

  return score;
}

export async function searchJioSaavnDirectSongs(
  query: string,
  limit = 20,
  page = 1
): Promise<NormalizedMusicTrack[]> {
  const q = String(query || '').trim();
  if (!q) return [];
  const safePage = Math.max(1, Math.min(200, Math.floor(Number(page) || 1)));
  const safeLimit = Math.min(40, Math.max(5, Math.floor(Number(limit) || 20)));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  try {
    const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=${safeLimit}&p=${safePage}&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      }
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const tracks: NormalizedMusicTrack[] = [];
    for (const item of results) {
      const normalized = normalizeJioSaavnWebSongResult(item);
      if (normalized) tracks.push(normalized);
    }
    return tracks;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJioSaavnTrendingSongs(
  language: 'hindi' | 'english' | 'punjabi' | 'haryanvi' | 'telugu' | 'tamil' = 'hindi',
  limit = 30
): Promise<NormalizedMusicTrack[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const url = `https://www.jiosaavn.com/api.php?__call=content.getTrending&_format=json&_marker=0&api_version=4&ctx=web6dot0&entity_type=song&entity_language=${encodeURIComponent(language)}`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      }
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const list = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
    const tracks: NormalizedMusicTrack[] = [];
    for (const item of list) {
      const normalized = normalizeJioSaavnWebSongResult(item);
      if (normalized) tracks.push(normalized);
      if (tracks.length >= limit) break;
    }
    return tracks;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function isCleanOriginalMusicTrack(track: NormalizedMusicTrack): boolean {
  const t = `${track.title} ${track.artist}`.toLowerCase();
  return !/\b(karaoke|originally perfomed|originally performed|melody karaoke|8-bit arcade|instrumental tribute|ringtone)\b/i.test(
    t
  );
}

const BOLLYWOOD_DISCOVERY_QUERIES = [
  'Bollywood Hits',
  'Arijit Singh Hits',
  'Hindi Romantic Songs',
  '90s Bollywood Evergreen',
  '2000s Bollywood Hits',
  'Kishore Kumar Hits',
  'Shreya Ghoshal Songs',
  'Pritam Bollywood',
  'Atif Aslam Songs',
  'KK Bollywood Hits',
  'Hindi Party Dance Songs',
  'Sonu Nigam Classic',
  'Lata Mangeshkar Hits',
  'A R Rahman Hindi',
  'Hindi Sad Songs',
  'New Hindi Songs 2025',
  'New Hindi Songs 2026',
  'Kumar Sanu Alka Yagnik',
  'Jubin Nautiyal Hits',
  'Udit Narayan Hits',
  'Vishal Mishra Hindi',
  'Darshan Raval Hindi',
  'B Praak Sad Songs',
  'Honey Singh Bollywood'
];

const HOLLYWOOD_DISCOVERY_QUERIES = [
  'The Weeknd',
  'Taylor Swift',
  'Ed Sheeran',
  'Eminem',
  'Justin Bieber',
  'Billie Eilish',
  'Ariana Grande',
  'Dua Lipa',
  'Coldplay',
  'Imagine Dragons',
  'Bruno Mars',
  'Drake Hits',
  'Alan Walker',
  'Maroon 5',
  'Rihanna',
  'Linkin Park',
  'Charlie Puth',
  'Shawn Mendes',
  'Post Malone',
  'Katy Perry',
  'Michael Jackson',
  'Lady Gaga',
  'Adele',
  'Hollywood Movie Songs'
];

export async function discoverLiveMusicCatalogPage(params: {
  genre?: string;
  artist?: string;
  query?: string;
  page?: number;
}): Promise<NormalizedMusicTrack[]> {
  const genre = String(params.genre || 'all').trim().toLowerCase();
  const artist = String(params.artist || '').trim();
  const customQuery = String(params.query || '').trim();
  const page = Math.max(1, Math.floor(Number(params.page) || 1));

  if (customQuery || artist) {
    const q = customQuery || artist;
    const [j1, j2, sc] = await Promise.all([
      searchJioSaavnDirectSongs(q, 30, ((page - 1) % 5) + 1),
      page === 1 ? searchJioSaavnDirectSongs(q, 30, 2) : Promise.resolve([]),
      genre === 'hollywood' ? searchSoundCloudFullTracks(q, 6) : Promise.resolve([])
    ]);
    const combined: NormalizedMusicTrack[] = [...j1, ...j2];
    for (const s of sc) {
      combined.push({
        id: `sc_live_${Buffer.from(`${s.title}_${s.artist}`).toString('base64url').slice(0, 14)}`,
        title: s.title,
        artist: s.artist,
        genre: 'hollywood',
        cover: s.cover,
        url: s.streamUrl,
        duration: s.durationSeconds,
        totalDuration: s.durationSeconds,
        isFullSong: true,
        snippetStart: Math.min(25, Math.floor(s.durationSeconds * 0.2)),
        snippetEnd: s.durationSeconds
      });
    }
    return combined;
  }

  if (genre === 'bollywood') {
    const seed = BOLLYWOOD_DISCOVERY_QUERIES[(page - 1) % BOLLYWOOD_DISCOVERY_QUERIES.length];
    const subPage = ((Math.floor((page - 1) / BOLLYWOOD_DISCOVERY_QUERIES.length)) % 3) + 1;
    const [searchList, trendingList, silentList] = await Promise.all([
      searchJioSaavnDirectSongs(seed, 30, subPage),
      page === 1 ? fetchJioSaavnTrendingSongs('hindi', 24) : Promise.resolve([]),
      searchSilentMusicCatalog(seed, 16, { gl: 'IN', preferredGenre: 'bollywood' })
    ]);
    const clean = [...trendingList, ...searchList, ...silentList].filter(isCleanOriginalMusicTrack);
    if (clean.length > 0) return clean;
    return (await searchJioSaavnDirectSongs('Arijit Singh Bollywood', 35, 1)).filter(isCleanOriginalMusicTrack);
  }

  if (genre === 'hollywood') {
    const seed = HOLLYWOOD_DISCOVERY_QUERIES[(page - 1) % HOLLYWOOD_DISCOVERY_QUERIES.length];
    const subPage = ((Math.floor((page - 1) / HOLLYWOOD_DISCOVERY_QUERIES.length)) % 3) + 1;
    const [searchList, trendingEn, silentList, scList, auList] = await Promise.all([
      searchJioSaavnDirectSongs(seed, 30, subPage),
      page === 1 ? fetchJioSaavnTrendingSongs('english', 24) : Promise.resolve([]),
      searchSilentMusicCatalog(seed, 16, { gl: 'US', preferredGenre: 'hollywood' }),
      searchSoundCloudFullTracks(seed, 6),
      searchAudiusFullTracks(seed, 6)
    ]);
    const out: NormalizedMusicTrack[] = [...trendingEn, ...searchList, ...silentList]
      .filter(isCleanOriginalMusicTrack)
      .filter(isLikelyHollywoodTrack);
    for (const s of scList) {
      const candidate: NormalizedMusicTrack = {
        id: `sc_holly_${Buffer.from(`${s.title}_${s.artist}`).toString('base64url').slice(0, 14)}`,
        title: s.title,
        artist: s.artist,
        genre: 'hollywood',
        cover: s.cover,
        url: s.streamUrl,
        duration: s.durationSeconds,
        totalDuration: s.durationSeconds,
        isFullSong: true,
        snippetStart: Math.min(25, Math.floor(s.durationSeconds * 0.2)),
        snippetEnd: s.durationSeconds
      };
      if (isLikelyHollywoodTrack(candidate)) out.push(candidate);
    }
    for (const a of auList) {
      const candidate: NormalizedMusicTrack = {
        id: `au_holly_${Buffer.from(`${a.title}_${a.artist}`).toString('base64url').slice(0, 14)}`,
        title: a.title,
        artist: a.artist,
        genre: 'hollywood',
        cover: a.cover,
        url: a.streamUrl,
        duration: a.durationSeconds,
        totalDuration: a.durationSeconds,
        isFullSong: true,
        snippetStart: Math.min(25, Math.floor(a.durationSeconds * 0.2)),
        snippetEnd: a.durationSeconds
      };
      if (isLikelyHollywoodTrack(candidate)) out.push(candidate);
    }
    if (out.length > 0) return out;
    const fallbackEn = await searchSilentMusicCatalog('Top Global Pop Hits English', 20, {
      gl: 'US',
      preferredGenre: 'hollywood'
    });
    return fallbackEn.filter(isLikelyHollywoodTrack);
  }

  // Balanced 'all' or regional genres
  if (genre === 'haryanvi' || genre === 'punjabi' || genre === 'sufi') {
    const langMap: Record<string, 'haryanvi' | 'punjabi' | 'hindi'> = {
      haryanvi: 'haryanvi',
      punjabi: 'punjabi',
      sufi: 'hindi'
    };
    const qMap: Record<string, string> = {
      haryanvi: 'Haryanvi Hits Masoom Sharma',
      punjabi: 'Punjabi Hits Diljit Sidhu',
      sufi: 'Sufi Bollywood Qawwali'
    };
    const [searchList, trend, silentList] = await Promise.all([
      searchJioSaavnDirectSongs(qMap[genre], 26, page),
      page === 1 ? fetchJioSaavnTrendingSongs(langMap[genre], 20) : Promise.resolve([]),
      searchSilentMusicCatalog(qMap[genre], 12, {
        gl: 'IN',
        preferredGenre: genre === 'sufi' ? undefined : genre
      })
    ]);
    return [...trend, ...searchList, ...silentList];
  }

  if (genre === 'south') {
    const [tel, tam, searchList] = await Promise.all([
      page === 1 ? fetchJioSaavnTrendingSongs('telugu', 15) : Promise.resolve([]),
      page === 1 ? fetchJioSaavnTrendingSongs('tamil', 15) : Promise.resolve([]),
      searchJioSaavnDirectSongs('Anirudh Tollywood Hits', 30, page)
    ]);
    return [...tel, ...tam, ...searchList];
  }

  // 'all' mixes Bollywood + Hollywood + Trending Hindi & English
  const bSeed = BOLLYWOOD_DISCOVERY_QUERIES[(page - 1) % BOLLYWOOD_DISCOVERY_QUERIES.length];
  const hSeed = HOLLYWOOD_DISCOVERY_QUERIES[(page - 1) % HOLLYWOOD_DISCOVERY_QUERIES.length];
  const subPage = Math.floor((page - 1) / BOLLYWOOD_DISCOVERY_QUERIES.length) + 1;
  const [bList, hList, bSilent, hSilent] = await Promise.all([
    searchJioSaavnDirectSongs(bSeed, 20, subPage),
    searchJioSaavnDirectSongs(hSeed, 20, subPage),
    searchSilentMusicCatalog(bSeed, 10, { gl: 'IN', preferredGenre: 'bollywood' }),
    searchSilentMusicCatalog(hSeed, 10, { gl: 'US', preferredGenre: 'hollywood' })
  ]);
  const bMerged = [...bList, ...bSilent];
  const hMerged = [...hList, ...hSilent].filter(isLikelyHollywoodTrack);
  const interleaved: NormalizedMusicTrack[] = [];
  const max = Math.max(bMerged.length, hMerged.length);
  for (let i = 0; i < max; i++) {
    if (i < bMerged.length) interleaved.push(bMerged[i]);
    if (i < hMerged.length) interleaved.push(hMerged[i]);
  }
  return interleaved;
}


let cachedScClientId = '';
let cachedScClientExpiresAt = 0;

async function getSoundCloudClientId(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedScClientId && Date.now() < cachedScClientExpiresAt) {
    return cachedScClientId;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const pageRes = await fetch('https://soundcloud.com/discover', {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (!pageRes.ok) return '';
    const html = await pageRes.text();
    const scriptUrls = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g)].map((m) => m[0]);
    for (const jsUrl of scriptUrls.slice(-4).reverse()) {
      try {
        const jsRes = await fetch(jsUrl, { signal: ctrl.signal });
        if (!jsRes.ok) continue;
        const jsText = await jsRes.text();
        const match = jsText.match(/client_id[:=]"([a-zA-Z0-9]{20,40})"/);
        if (match?.[1]) {
          cachedScClientId = match[1];
          cachedScClientExpiresAt = Date.now() + 60 * 60 * 1000;
          return cachedScClientId;
        }
      } catch {}
    }
  } catch {} finally {
    clearTimeout(timer);
  }
  return '';
}

export async function searchSoundCloudFullTracks(
  query: string,
  limit = 6
): Promise<Array<{ title: string; artist: string; durationSeconds: number; streamUrl: string; isHls: boolean; cover: string }>> {
  const q = String(query || '').trim();
  if (!q) return [];
  const clientId = await getSoundCloudClientId();
  if (!clientId) return [];

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const searchUrl = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&client_id=${encodeURIComponent(clientId)}&limit=${limit}`;
    let res = await fetch(searchUrl, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (res.status === 401 || res.status === 403) {
      const freshId = await getSoundCloudClientId(true);
      if (!freshId) return [];
      res = await fetch(
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&client_id=${encodeURIComponent(freshId)}&limit=${limit}`,
        { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } }
      );
    }
    if (!res.ok) return [];
    const data: any = await res.json();
    const collection = Array.isArray(data?.collection) ? data.collection : [];
    const out: Array<{ title: string; artist: string; durationSeconds: number; streamUrl: string; isHls: boolean; cover: string }> = [];

    for (const tr of collection) {
      const durSec = Math.round(Number(tr?.duration || 0) / 1000);
      if (durSec < 60 || durSec > 900) continue;
      if (String(tr?.policy || '').toUpperCase() === 'SNIP') continue;
      const transcodings = Array.isArray(tr?.media?.transcodings) ? tr.media.transcodings : [];
      const picked =
        transcodings.find((t: any) => t?.format?.protocol === 'progressive' && !t?.snipped) ||
        transcodings.find((t: any) => !t?.snipped);
      if (!picked?.url) continue;

      try {
        const resolveRes = await fetch(`${picked.url}?client_id=${encodeURIComponent(cachedScClientId || clientId)}`, {
          signal: ctrl.signal
        });
        if (!resolveRes.ok) continue;
        const resolvedJson: any = await resolveRes.json();
        const streamUrl = String(resolvedJson?.url || '').trim();
        if (!/^https?:\/\//i.test(streamUrl)) continue;
        out.push({
          title: String(tr.title || q),
          artist: String(tr?.user?.username || 'Artist'),
          durationSeconds: durSec,
          streamUrl,
          isHls: picked?.format?.protocol === 'hls',
          cover: String(tr.artwork_url || tr?.user?.avatar_url || DEFAULT_AUDIO_COVER_DATA_URI).replace('-large.', '-t500x500.')
        });
        if (out.length >= 3) break;
      } catch {}
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchAudiusFullTracks(
  query: string,
  limit = 6
): Promise<Array<{ title: string; artist: string; durationSeconds: number; streamUrl: string; cover: string }>> {
  const q = String(query || '').trim();
  if (!q) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=NOVA&limit=${limit}`,
      { signal: ctrl.signal }
    );
    if (!res.ok) return [];
    const data: any = await res.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    const out: Array<{ title: string; artist: string; durationSeconds: number; streamUrl: string; cover: string }> = [];
    for (const t of list) {
      const durSec = Math.round(Number(t?.duration || 0));
      if (!t?.id || !t?.is_streamable || durSec < 60 || durSec > 900) continue;
      out.push({
        title: String(t.title || q),
        artist: String(t?.user?.name || 'Artist'),
        durationSeconds: durSec,
        streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(String(t.id))}/stream?app_name=NOVA`,
        cover: String(t?.artwork?.['480x480'] || t?.artwork?.['150x150'] || DEFAULT_AUDIO_COVER_DATA_URI)
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves the highest-confidence full-length (3-6 min) audio track for a NOVA Watch video
 * when YouTube blocks direct server-side extraction. Checks JioSaavn, SoundCloud, and Audius.
 */
export async function resolveBestFullAudioForVideo(params: {
  title: string;
  channel: string;
  requireProgressive?: boolean;
}): Promise<FullAudioResolution | null> {
  const queries = extractSongSearchQueries(params.title, params.channel);
  if (queries.length === 0) return null;

  const candidates: Array<FullAudioResolution & { score: number }> = [];
  const primaryQuery = queries[0];
  const secondaryQuery = queries[1] || queries[0];

  const [saavnTracks1, scTracks, audiusTracks] = await Promise.all([
    searchJioSaavnDirectSongs(primaryQuery, 10),
    searchSoundCloudFullTracks(primaryQuery, 6),
    searchAudiusFullTracks(primaryQuery, 5)
  ]);

  let allSaavn = [...saavnTracks1];
  if (allSaavn.length === 0 && secondaryQuery !== primaryQuery) {
    allSaavn = await searchJioSaavnDirectSongs(secondaryQuery, 10);
  }

  for (const s of allSaavn) {
    const score = scoreFullAudioCandidate({
      queryTitle: params.title,
      queryChannel: params.channel,
      candidateTitle: s.title,
      candidateArtist: s.artist,
      durationSeconds: s.totalDuration
    });
    if (score > 0) {
      candidates.push({
        streamUrl: s.url,
        durationSeconds: s.totalDuration,
        provider: 'jiosaavn',
        matchedTitle: s.title,
        matchedArtist: s.artist,
        isHls: false,
        score: score + 6 // Slight boost for crisp 320kbps AAC direct MP4
      });
    }
  }

  for (const sc of scTracks) {
    if (params.requireProgressive && sc.isHls) continue;
    const score = scoreFullAudioCandidate({
      queryTitle: params.title,
      queryChannel: params.channel,
      candidateTitle: sc.title,
      candidateArtist: sc.artist,
      durationSeconds: sc.durationSeconds
    });
    if (score > 0) {
      candidates.push({
        streamUrl: sc.streamUrl,
        durationSeconds: sc.durationSeconds,
        provider: 'soundcloud',
        matchedTitle: sc.title,
        matchedArtist: sc.artist,
        isHls: sc.isHls,
        score: sc.isHls ? score - 60 : score
      });
    }
  }

  for (const au of audiusTracks) {
    const score = scoreFullAudioCandidate({
      queryTitle: params.title,
      queryChannel: params.channel,
      candidateTitle: au.title,
      candidateArtist: au.artist,
      durationSeconds: au.durationSeconds
    });
    if (score > 0) {
      candidates.push({
        streamUrl: au.streamUrl,
        durationSeconds: au.durationSeconds,
        provider: 'audius',
        matchedTitle: au.title,
        matchedArtist: au.artist,
        isHls: false,
        score: score - 4
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    streamUrl: best.streamUrl,
    durationSeconds: best.durationSeconds,
    provider: best.provider,
    matchedTitle: best.matchedTitle,
    matchedArtist: best.matchedArtist,
    isHls: best.isHls
  };
}
