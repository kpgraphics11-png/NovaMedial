export interface DbJsonRecoveryResult<T = any> {
  data: T;
  recovered: boolean;
  recoveryMethod?: 'error-position' | 'brace-scan' | 'tail-search' | 'nul-trim';
}

/**
 * Strips UTF-8 BOM, leading/trailing whitespace, and trailing NUL bytes that can
 * appear after interrupted disk flushes.
 */
export function normalizeRawDbJson(raw: string): { text: string; strippedNulOrBom: boolean } {
  let text = String(raw ?? '');
  const hadBom = text.charCodeAt(0) === 0xfeff;
  if (hadBom) {
    text = text.slice(1);
  }
  const hadTrailingNul = /\u0000+$/.test(text);
  text = text.replace(/\u0000+$/g, '').trim();
  return {
    text,
    strippedNulOrBom: hadBom || hadTrailingNul
  };
}

/**
 * Scans a JSON string starting at the first `{` and returns the inclusive index
 * of its matching closing `}` while properly ignoring braces inside quoted strings
 * and escaped characters. Returns -1 if no balanced root object exists.
 */
export function findFirstJsonObjectEnd(raw: string): number {
  const start = raw.indexOf('{');
  if (start === -1) return -1;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === 92 /* '\\' */) {
        escaped = true;
      } else if (ch === 34 /* '"' */) {
        inString = false;
      }
      continue;
    }

    if (ch === 34 /* '"' */) {
      inString = true;
    } else if (ch === 123 /* '{' */) {
      depth++;
    } else if (ch === 125 /* '}' */) {
      depth--;
      if (depth === 0) {
        return i;
      }
      if (depth < 0) {
        return -1;
      }
    }
  }

  return -1;
}

function isValidDbCandidate(candidate: any, requireDbShape: boolean): boolean {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return false;
  }
  if (!requireDbShape) return true;
  return Array.isArray(candidate.users);
}

/**
 * Parses a NOVA `db.json` payload, transparently recovering from trailing torn
 * or duplicated bytes after the root JSON object (regardless of how many `}`
 * braces appear in the trailing tail).
 */
export function parseRecoverableDbJson<T = any>(
  raw: string,
  options: { requireDbShape?: boolean } = {}
): DbJsonRecoveryResult<T> {
  const requireDbShape = options.requireDbShape ?? true;
  const { text: trimmed, strippedNulOrBom } = normalizeRawDbJson(raw);
  if (!trimmed) {
    throw new Error('Empty database file');
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (isValidDbCandidate(parsed, requireDbShape)) {
      return {
        data: parsed as T,
        recovered: strippedNulOrBom,
        recoveryMethod: strippedNulOrBom ? 'nul-trim' : undefined
      };
    }
  } catch (primaryErr: any) {
    if (!trimmed.startsWith('{')) {
      throw primaryErr;
    }

    // 1. Fast O(1) recovery using V8's exact trailing-character offset if present
    const msg = String(primaryErr?.message || '');
    const posMatch = /position\s+(\d+)/i.exec(msg);
    if (posMatch) {
      const pos = Number(posMatch[1]);
      if (Number.isFinite(pos) && pos > 1 && pos < trimmed.length) {
        try {
          const candidate = JSON.parse(trimmed.slice(0, pos));
          if (isValidDbCandidate(candidate, requireDbShape)) {
            return {
              data: candidate as T,
              recovered: true,
              recoveryMethod: 'error-position'
            };
          }
        } catch {}
      }
    }

    // 2. Deterministic single-pass string-aware brace scan from start of object
    const exactEnd = findFirstJsonObjectEnd(trimmed);
    if (exactEnd > 0 && exactEnd + 1 < trimmed.length) {
      try {
        const candidate = JSON.parse(trimmed.slice(0, exactEnd + 1));
        if (isValidDbCandidate(candidate, requireDbShape)) {
          return {
            data: candidate as T,
            recovered: true,
            recoveryMethod: 'brace-scan'
          };
        }
      } catch {}
    }

    // 3. Fallback tail scan across up to 64 closing braces
    let idx = trimmed.lastIndexOf('}');
    for (let attempts = 0; attempts < 64 && idx > 0; attempts++) {
      try {
        const candidate = JSON.parse(trimmed.slice(0, idx + 1));
        if (isValidDbCandidate(candidate, requireDbShape)) {
          return {
            data: candidate as T,
            recovered: true,
            recoveryMethod: 'tail-search'
          };
        }
      } catch {}
      idx = trimmed.lastIndexOf('}', idx - 1);
    }

    throw primaryErr;
  }

  throw new Error('Database JSON missing required root shape');
}
