export type InlineMdToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; url: string };

export type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'blockquote'; text: string }
  | { type: 'code_block'; lang: string; code: string };

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(String(raw || '').trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function extractHostnameLabel(rawUrl: string): string {
  try {
    return new URL(String(rawUrl || '').trim()).hostname.replace(/^www\./i, '');
  } catch {
    return 'Source';
  }
}

export function parseInlineMarkdown(line: string): InlineMdToken[] {
  const input = String(line || '');
  const tokens: InlineMdToken[] = [];
  // Matches: [text](url), `code`, **bold**, *italic*
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|(?<!\*)\*([^*]+)\*(?!\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', text: input.slice(lastIndex, match.index) });
    }
    if (match[1] && match[2]) {
      if (isSafeHttpUrl(match[2])) {
        tokens.push({ type: 'link', text: match[1], url: match[2] });
      } else {
        tokens.push({ type: 'text', text: match[1] });
      }
    } else if (match[3] !== undefined) {
      tokens.push({ type: 'code', text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: 'bold', text: match[4] });
    } else if (match[5] !== undefined) {
      tokens.push({ type: 'italic', text: match[5] });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', text: input.slice(lastIndex) });
  }
  return tokens.length > 0 ? tokens : [{ type: 'text', text: input }];
}

export function parseSafeMarkdown(markdown: string): MdBlock[] {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code_block', lang, code: codeLines.join('\n') });
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join(' ').trim() });
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph (join contiguous non-structural lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('```') ||
        next.startsWith('>') ||
        /^#{1,3}\s+/.test(next) ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.)]\s+/.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

export function extractAiFollowUps(rawText: string): { cleanAnswer: string; followUps: string[] } {
  const text = String(rawText || '').trim();
  const markerRe = /(?:^|\n)(?:##?\s*)?(?:follow[- ]?up questions|suggested follow[- ]?ups|related questions)\s*:?\s*\n([\s\S]+)$/i;
  const match = text.match(markerRe);
  if (!match) {
    return { cleanAnswer: text, followUps: [] };
  }
  const cleanAnswer = text.slice(0, match.index).trim();
  const followUps = match[1]
    .split('\n')
    .map((line) => line.trim().replace(/^[-*•\d.)]+\s*/, '').replace(/^["']|["']$/g, '').trim())
    .filter((line) => line.length >= 6 && line.length <= 120)
    .slice(0, 4);

  return {
    cleanAnswer: cleanAnswer || text,
    followUps
  };
}
