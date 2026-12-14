export type AiAttachmentKind = 'image' | 'video';

export interface AiMediaPayloadItem {
  id?: string;
  kind?: AiAttachmentKind;
  name?: string;
  mimeType: string;
  dataUrl?: string;
  base64Data?: string;
  sizeBytes?: number;
}

export interface NormalizedAiMediaPart {
  id: string;
  kind: AiAttachmentKind;
  name: string;
  mimeType: string;
  base64Data: string;
  sizeBytes: number;
}

export const AI_MAX_ATTACHMENTS = 4;
export const AI_MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB decoded
export const AI_MAX_VIDEO_BYTES = 18 * 1024 * 1024; // 18 MB decoded (~24 MB base64, inside 30 MB Express limit)

const ALLOWED_IMAGE_MIME_RE = /^image\/(png|jpe?g|webp|gif|bmp|heic|heif|avif)$/i;
const ALLOWED_VIDEO_MIME_RE = /^video\/(mp4|webm|quicktime|x-matroska|ogg|3gpp|x-msvideo|mpeg)$/i;

export function detectAiAttachmentKind(mimeType: string): AiAttachmentKind | null {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_IMAGE_MIME_RE.test(clean) || clean.startsWith('image/')) {
    // Disallow SVG scripts being passed as raster inlineData to Gemini
    if (clean === 'image/svg+xml') return null;
    return 'image';
  }
  if (ALLOWED_VIDEO_MIME_RE.test(clean) || clean.startsWith('video/')) {
    return 'video';
  }
  return null;
}

export function extractBase64FromDataUrl(input: string): { mimeType?: string; base64Data: string } {
  const raw = String(input || '').trim();
  if (!raw) return { base64Data: '' };
  const match = raw.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/is);
  if (match) {
    return {
      mimeType: match[1].trim().toLowerCase(),
      base64Data: match[2].replace(/\s+/g, '')
    };
  }
  return { base64Data: raw.replace(/\s+/g, '') };
}

export function estimateDecodedByteLength(base64Data: string): number {
  const clean = String(base64Data || '').replace(/=+$/, '');
  if (!clean) return 0;
  return Math.floor((clean.length * 3) / 4);
}

export function formatAttachmentSizeLabel(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${Math.round(safe / 1024)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeAiAttachmentsPayload(
  rawList: unknown,
  maxItems: number = AI_MAX_ATTACHMENTS
): {
  items: NormalizedAiMediaPart[];
  rejectedReasons: string[];
} {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return { items: [], rejectedReasons: [] };
  }

  const items: NormalizedAiMediaPart[] = [];
  const rejectedReasons: string[] = [];

  for (let idx = 0; idx < rawList.length; idx++) {
    if (items.length >= maxItems) {
      rejectedReasons.push(`Maximum ${maxItems} gallery attachments allowed per prompt.`);
      break;
    }

    const entry = rawList[idx] as AiMediaPayloadItem | null | undefined;
    if (!entry || typeof entry !== 'object') continue;

    const extracted = extractBase64FromDataUrl(entry.base64Data || entry.dataUrl || '');
    const mimeType = String(entry.mimeType || extracted.mimeType || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const kind = detectAiAttachmentKind(mimeType);
    if (!kind) {
      rejectedReasons.push(`Unsupported media format "${mimeType || 'unknown'}"`);
      continue;
    }

    const base64Data = extracted.base64Data;
    if (!base64Data || !/^[A-Za-z0-9+/=_-]+$/.test(base64Data)) {
      rejectedReasons.push(`Invalid encoded data for "${entry.name || mimeType}"`);
      continue;
    }

    const decodedBytes = estimateDecodedByteLength(base64Data);
    const maxAllowed = kind === 'video' ? AI_MAX_VIDEO_BYTES : AI_MAX_IMAGE_BYTES;
    if (decodedBytes <= 0 || decodedBytes > maxAllowed) {
      rejectedReasons.push(
        `${kind === 'video' ? 'Video' : 'Photo'} "${entry.name || 'file'}" exceeds ${
          kind === 'video' ? '18 MB' : '8 MB'
        } limit`
      );
      continue;
    }

    items.push({
      id: String(entry.id || `att_${idx}_${Date.now()}`),
      kind,
      name: String(entry.name || `${kind}-${idx + 1}`).slice(0, 120),
      mimeType,
      base64Data,
      sizeBytes: decodedBytes
    });
  }

  return { items, rejectedReasons };
}

export function buildGeminiMultimodalParts(
  promptText: string,
  attachments: NormalizedAiMediaPart[] = []
): Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> {
  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
  for (const att of attachments) {
    parts.push({
      inlineData: {
        mimeType: att.mimeType,
        data: att.base64Data
      }
    });
  }
  const cleanText = String(promptText || '').trim();
  if (cleanText) {
    parts.push({ text: cleanText });
  }
  return parts;
}

export type AiReasoningLevelKey = 'fast' | 'balanced' | 'deep';

export function normalizeAiReasoningMode(raw: unknown): AiReasoningLevelKey {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'deep' || clean === 'xhigh' || clean === 'ultra') return 'deep';
  if (clean === 'balanced' || clean === 'high' || clean === 'smart') return 'balanced';
  return 'fast';
}

export function extractPublicUrlsFromPrompt(text: string, maxUrls = 3): string[] {
  const matches = String(text || '').match(/https?:\/\/[^\s<>"'`)\]]+/gi) || [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;!?]+$/, '');
    try {
      const u = new URL(cleaned);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      const host = u.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host === '0.0.0.0'
      ) {
        continue;
      }
      const norm = u.toString();
      if (!seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
        if (out.length >= maxUrls) break;
      }
    } catch {}
  }
  return out;
}

export function stripMarkdownForSpeech(text: string): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/[#*_~>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getDefaultPromptForAttachments(
  attachments: Array<{ kind: AiAttachmentKind }>,
  subMode: 'chat' | 'research' | 'app' | 'image' | 'support' = 'chat'
): string {
  const hasVideo = attachments.some((a) => a.kind === 'video');
  const hasImage = attachments.some((a) => a.kind === 'image');

  if (subMode === 'research') {
    return hasVideo
      ? 'Perform deep research on everything shown in this video: identify subjects, claims, context, and deliver a structured cited report.'
      : 'Perform deep research on everything in this uploaded photo: identify subjects, read any text, verify facts on the web, and deliver a comprehensive cited report.';
  }
  if (subMode === 'app') {
    return hasVideo
      ? 'Analyze this reference video and build a complete interactive web app inspired by what is shown.'
      : 'Analyze this uploaded photo or UI sketch and build a complete interactive web app matching it.';
  }
  if (subMode === 'image') {
    return 'Create an enhanced custom artwork inspired by the uploaded gallery photo/video.';
  }
  if (subMode === 'support') {
    return hasVideo
      ? 'Inspect this uploaded screen recording / video and help me troubleshoot and fix the issue step-by-step.'
      : 'Inspect this uploaded screenshot / photo and help me solve the problem shown step-by-step.';
  }
  if (hasVideo && hasImage) {
    return 'Search and analyze all uploaded photos and videos in detail. Identify objects, text, context, and answer clearly.';
  }
  if (hasVideo) {
    return 'Watch and analyze this gallery video completely — describe what happens, identify subjects/text, and search relevant info.';
  }
  return 'Search and analyze this gallery photo — identify what is in it, read any text, and give helpful details.';
}

const COMPLEX_TASK_PATTERNS: RegExp[] = [
  /\b(architect|architecture|system design|microservice|distributed|scalable|scalability|concurrency|deadlock|race condition)\b/i,
  /\b(algorithm|dynamic programming|big[- ]?o|time complexity|graph theory|compiler|kernel|cryptograph|blockchain|smart contract)\b/i,
  /\b(prove|proof|theorem|calculus|differential equation|integral|linear algebra|matrix|eigenvalue|quantum|thermodynamics|organic chemistry)\b/i,
  /\b(debug|root cause|stack ?trace|memory leak|refactor|security audit|vulnerability|sql injection|xss|csrf|performance bottleneck)\b/i,
  /\b(full[- ]?stack|production[- ]?ready|end[- ]?to[- ]?end|step[- ]?by[- ]?step plan|business plan|financial model|legal contract|strategy|roadmap)\b/i,
  /\b(jee|neet|upsc|gate|cat|olympiad|iit|phd|research paper|benchmark|compare .+ vs .+)\b/i,
  /\b(complex|hardest|difficult|advanced|deep dive|in[- ]?depth|mushkil|kathin|detail mein|poora code)\b/i
];

export function detectComplexReasoningTask(prompt: string, attachmentsCount: number = 0): boolean {
  const clean = String(prompt || '').trim();
  if (!clean && attachmentsCount === 0) return false;
  if (attachmentsCount >= 2) return true;
  if (clean.length >= 160) return true;
  if (clean.includes('```') || (clean.match(/\n/g) || []).length >= 3) return true;
  return COMPLEX_TASK_PATTERNS.some((re) => re.test(clean));
}

export function resolveEffectiveReasoningMode(
  requestedMode: unknown,
  prompt: string,
  isResearch: boolean = false,
  attachmentsCount: number = 0
): AiReasoningLevelKey {
  if (isResearch) return 'deep';
  const normalized = requestedMode ? normalizeAiReasoningMode(requestedMode) : 'balanced';
  if (normalized === 'deep') return 'deep';
  // Escalate balanced/smart mode automatically when the user submits a genuinely complex task
  if (normalized === 'balanced' && detectComplexReasoningTask(prompt, attachmentsCount)) {
    return 'deep';
  }
  return normalized;
}

