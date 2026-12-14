export interface AppUpdateCheckParams {
  clientBuildId?: string | null;
  serverBuildId?: string | null;
  alreadyAttemptedBuildId?: string | null;
  lastAttemptAt?: number;
  now?: number;
  isFileProtocol?: boolean;
  isOffline?: boolean;
  isInActiveCall?: boolean;
  cooldownMs?: number;
}

export interface AppUpdateDecision {
  shouldUpdate: boolean;
  deferUntilCallEnds: boolean;
  reason:
    | 'missing-id'
    | 'up-to-date'
    | 'offline'
    | 'file-protocol'
    | 'active-call-deferred'
    | 'already-attempted'
    | 'update-available';
}

export function isBuildMismatch(
  clientBuildId?: string | null,
  serverBuildId?: string | null
): boolean {
  const c = String(clientBuildId || '').trim();
  const s = String(serverBuildId || '').trim();
  if (!c || !s || c === 'unknown' || s === 'unknown') return false;
  return c !== s;
}

export function shouldAutoUpdateToBuild(params: AppUpdateCheckParams): AppUpdateDecision {
  const clientId = String(params.clientBuildId || '').trim();
  const serverId = String(params.serverBuildId || '').trim();
  if (!clientId || !serverId || clientId === 'unknown' || serverId === 'unknown') {
    return { shouldUpdate: false, deferUntilCallEnds: false, reason: 'missing-id' };
  }
  if (clientId === serverId) {
    return { shouldUpdate: false, deferUntilCallEnds: false, reason: 'up-to-date' };
  }
  if (params.isFileProtocol) {
    return { shouldUpdate: false, deferUntilCallEnds: false, reason: 'file-protocol' };
  }
  if (params.isOffline) {
    return { shouldUpdate: false, deferUntilCallEnds: false, reason: 'offline' };
  }
  const cooldown = Number.isFinite(params.cooldownMs) ? Number(params.cooldownMs) : 30000;
  const now = Number.isFinite(params.now) ? Number(params.now) : Date.now();
  const lastAt = Number(params.lastAttemptAt || 0);
  if (
    params.alreadyAttemptedBuildId &&
    params.alreadyAttemptedBuildId === serverId &&
    lastAt > 0 &&
    now - lastAt < cooldown
  ) {
    return { shouldUpdate: false, deferUntilCallEnds: false, reason: 'already-attempted' };
  }
  if (params.isInActiveCall) {
    return { shouldUpdate: false, deferUntilCallEnds: true, reason: 'active-call-deferred' };
  }
  return { shouldUpdate: true, deferUntilCallEnds: false, reason: 'update-available' };
}

export function isChunkLoadErrorMessage(message?: string | null): boolean {
  const msg = String(message || '');
  if (!msg) return false;
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /ChunkLoadError/i.test(msg) ||
    /Loading chunk [\w-]+ failed/i.test(msg)
  );
}

export function getClientBuildId(): string {
  try {
    if (typeof __NOVA_BUILD_ID__ === 'string' && __NOVA_BUILD_ID__.trim()) {
      return __NOVA_BUILD_ID__.trim();
    }
  } catch {}
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="nova-build-id"]')?.getAttribute('content');
    if (meta && meta.trim()) return meta.trim();
  }
  return 'unknown';
}

export const UPDATE_TARGET_STORAGE_KEY = 'nova_update_target_build';
export const UPDATE_ATTEMPT_TS_STORAGE_KEY = 'nova_update_attempt_ts';

export function readLastUpdateAttempt(): { buildId: string; timestamp: number } {
  try {
    const buildId = sessionStorage.getItem(UPDATE_TARGET_STORAGE_KEY) || '';
    const timestamp = Number(sessionStorage.getItem(UPDATE_ATTEMPT_TS_STORAGE_KEY) || 0) || 0;
    return { buildId, timestamp };
  } catch {
    return { buildId: '', timestamp: 0 };
  }
}

export async function clearAppShellCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => /workbox|nova-pages|precache|vite/i.test(k))
          .map((k) => caches.delete(k).catch(() => false))
      );
    }
  } catch {}

  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
            await reg.update();
          } catch {}
        })
      );
    }
  } catch {}
}

export async function applyHardAppUpdate(targetBuildId?: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.location.protocol === 'file:') return false;
  if (window.__novaUpdateApplying) return false;

  const target = String(targetBuildId || '').trim();
  if (target) {
    const prev = readLastUpdateAttempt();
    if (prev.buildId === target && prev.timestamp > 0 && Date.now() - prev.timestamp < 30000) {
      return false;
    }
    try {
      sessionStorage.setItem(UPDATE_TARGET_STORAGE_KEY, target);
      sessionStorage.setItem(UPDATE_ATTEMPT_TS_STORAGE_KEY, String(Date.now()));
    } catch {}
  }

  window.__novaUpdateApplying = true;
  try {
    sessionStorage.removeItem('nova_sw_reloaded_v3');
  } catch {}

  await clearAppShellCaches();

  try {
    window.location.reload();
  } catch {
    window.__novaUpdateApplying = false;
    return false;
  }
  return true;
}
