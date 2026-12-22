import { buildHdCallAudioConstraints } from './socialLogic.ts';

interface RingSession {
  callId: string;
  ctx: AudioContext;
  intervalId: ReturnType<typeof setInterval>;
  activeNodes: Set<{ osc: OscillatorNode; gain: GainNode }>;
}

const suppressedCallIds = new Set<string>();
let activeRingSession: RingSession | null = null;
const primedMediaPromises = new Map<string, Promise<MediaStream | null>>();

/**
 * Stop any active ringtone oscillator, clear its timer, close AudioContext,
 * and (if callId provided) permanently suppress future ringing for that callId.
 */
export function stopAndSuppressCallRingtone(callId?: string): void {
  if (callId) {
    suppressedCallIds.add(callId);
    if (suppressedCallIds.size > 100) {
      const oldest = suppressedCallIds.values().next().value;
      if (oldest) suppressedCallIds.delete(oldest);
    }
  }

  const session = activeRingSession;
  activeRingSession = null;
  if (!session) return;

  try {
    clearInterval(session.intervalId);
  } catch {}

  for (const node of session.activeNodes) {
    try {
      node.gain.gain.cancelScheduledValues(session.ctx.currentTime);
      node.gain.gain.setValueAtTime(0, session.ctx.currentTime);
      node.gain.disconnect();
    } catch {}
    try {
      node.osc.stop();
      node.osc.disconnect();
    } catch {}
  }
  session.activeNodes.clear();

  try {
    if (session.ctx.state !== 'closed') {
      session.ctx.suspend().catch(() => {});
      session.ctx.close().catch(() => {});
    }
  } catch {}
}

export function isCallRingtoneSuppressed(callId: string): boolean {
  return suppressedCallIds.has(callId);
}

/**
 * Play soft, bounded, self-terminating ringback pulses ONLY while caller is actively waiting
 * for callee pickup. Each pulse stops automatically after 340ms and checks suppression before every tick,
 * eliminating continuous/leaked beep-beep sounds after call pickup.
 */
export function startOutgoingCallRingtone(callId: string, canStillRing: () => boolean): void {
  if (!callId || suppressedCallIds.has(callId) || !canStillRing()) {
    return;
  }
  if (activeRingSession && activeRingSession.callId === callId) {
    return;
  }

  // Stop any stale session from an earlier call without permanently suppressing this new callId
  stopAndSuppressCallRingtone();

  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return;

  let ctx: AudioContext;
  try {
    ctx = new AudioCtx();
  } catch {
    return;
  }

  const activeNodes = new Set<{ osc: OscillatorNode; gain: GainNode }>();

  const triggerSinglePulse = async () => {
    if (
      !activeRingSession ||
      activeRingSession.callId !== callId ||
      suppressedCallIds.has(callId) ||
      !canStillRing() ||
      ctx.state === 'closed'
    ) {
      stopAndSuppressCallRingtone(suppressedCallIds.has(callId) ? callId : undefined);
      return;
    }

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return;
      }
      // Re-verify AFTER awaiting resume() in case call was picked up during resume
      if (
        !activeRingSession ||
        activeRingSession.callId !== callId ||
        suppressedCallIds.has(callId) ||
        !canStillRing() ||
        String(ctx.state) !== 'running'
      ) {
        stopAndSuppressCallRingtone(suppressedCallIds.has(callId) ? callId : undefined);
        return;
      }
    }

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);

      // Gentle ramp in & out to avoid speaker clicks; strict 0.34s finite burst
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.022, now + 0.03);
      gain.gain.setValueAtTime(0.022, now + 0.28);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

      osc.connect(gain);
      gain.connect(ctx.destination);

      const entry = { osc, gain };
      activeNodes.add(entry);
      osc.onended = () => {
        activeNodes.delete(entry);
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {}
      };

      osc.start(now);
      osc.stop(now + 0.35);
    } catch {}
  };

  const intervalId = setInterval(() => {
    triggerSinglePulse();
  }, 1900);

  activeRingSession = { callId, ctx, intervalId, activeNodes };
  triggerSinglePulse();
}

/**
 * Synchronously start getUserMedia inside a Call or Accept button click handler so mobile browsers
 * (iOS Safari / Android Chrome) preserve the user-activation gesture for permissions and audio playback.
 */
export function primeCallMediaStream(callId: string, type: 'voice' | 'video'): void {
  if (!callId || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
  if (primedMediaPromises.has(callId)) return;

  const hdAudio = buildHdCallAudioConstraints(true);
  const promise: Promise<MediaStream | null> = (async () => {
    try {
      if (type === 'video') {
        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: hdAudio,
            video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
          });
        } catch {
          try {
            return await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: { facingMode: 'user' }
            });
          } catch {
            try {
              return await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
            } catch {
              try {
                return await navigator.mediaDevices.getUserMedia({ audio: hdAudio, video: false });
              } catch {
                return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              }
            }
          }
        }
      }
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: hdAudio, video: false });
      } catch {
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
    } catch {
      return null;
    }
  })();

  primedMediaPromises.set(callId, promise);
  // Safety expiry if CallModal never consumes it
  setTimeout(() => {
    const p = primedMediaPromises.get(callId);
    if (p === promise) {
      primedMediaPromises.delete(callId);
      p.then((s) => s?.getTracks().forEach((t) => t.stop())).catch(() => {});
    }
  }, 15000);
}

export async function consumePrimedCallMediaStream(callId: string): Promise<MediaStream | null> {
  const promise = primedMediaPromises.get(callId);
  if (!promise) return null;
  primedMediaPromises.delete(callId);
  try {
    return await promise;
  } catch {
    return null;
  }
}

export function discardPrimedCallMediaStream(callId: string): void {
  const promise = primedMediaPromises.get(callId);
  if (!promise) return;
  primedMediaPromises.delete(callId);
  promise.then((s) => s?.getTracks().forEach((t) => t.stop())).catch(() => {});
}
