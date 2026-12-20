import {
  computeWatchAudioGainConfig,
  MUSIFY_EQ_FREQUENCIES
} from './socialLogic.ts';

interface MediaBoostChain {
  preamp: GainNode;
  bassShelf: BiquadFilterNode;
  clarityPeak: BiquadFilterNode;
  eqFilters: BiquadFilterNode[];
  limiter: DynamicsCompressorNode;
}

const sharedMediaChainMap = new WeakMap<HTMLMediaElement, MediaBoostChain>();
let sharedAudioContext: AudioContext | null = null;

function getOrCreateSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

export function resumeSharedBoostAudioContext(): void {
  try {
    if (sharedAudioContext && sharedAudioContext.state === 'suspended') {
      sharedAudioContext.resume().catch(() => {});
    }
  } catch {}
}

/**
 * Applies native volume + real Web Audio 200% loudness enhancement (+10.1 dB preamp,
 * warm bass shelf, vocal clarity boost, optional 5-band EQ, and peak-only -1.5 dB limiter)
 * without squashing normal audio dynamics.
 */
export function applyStudioAudioEnhancement(
  mediaEl: HTMLMediaElement | null,
  rawPercent: number,
  options?: {
    muted?: boolean;
    eqBandsDb?: readonly number[];
  }
): { boosted: boolean; gain: number } {
  if (!mediaEl) return { boosted: false, gain: 1 };
  const cfg = computeWatchAudioGainConfig(rawPercent);
  try {
    mediaEl.volume = cfg.elementVolume;
    if (typeof options?.muted === 'boolean') {
      mediaEl.muted = options.muted;
    }
  } catch {}

  const eqBands = options?.eqBandsDb || [];
  const hasCustomEq = eqBands.some((db) => Math.abs(db || 0) > 0.05);

  try {
    let chain = sharedMediaChainMap.get(mediaEl);
    if (!chain && (cfg.needsWebAudioBoost || hasCustomEq)) {
      const ctx = getOrCreateSharedAudioContext();
      if (ctx) {
        const src = ctx.createMediaElementSource(mediaEl);
        const preamp = ctx.createGain();

        const bassShelf = ctx.createBiquadFilter();
        bassShelf.type = 'lowshelf';
        bassShelf.frequency.value = 110;

        const clarityPeak = ctx.createBiquadFilter();
        clarityPeak.type = 'peaking';
        clarityPeak.frequency.value = 2800;
        clarityPeak.Q.value = 0.9;

        const eqFilters = MUSIFY_EQ_FREQUENCIES.map((freq, idx) => {
          const f = ctx.createBiquadFilter();
          f.type = idx === 0 ? 'lowshelf' : idx === MUSIFY_EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.0;
          f.gain.value = 0;
          return f;
        });

        // Peak-only soft brickwall limiter (-1.5 dB) prevents digital clipping without crushing loudness
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = cfg.limiterThresholdDb;
        limiter.knee.value = 3;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.001;
        limiter.release.value = 0.12;

        src.connect(preamp);
        preamp.connect(bassShelf);
        bassShelf.connect(clarityPeak);
        let tail: AudioNode = clarityPeak;
        for (const eqNode of eqFilters) {
          tail.connect(eqNode);
          tail = eqNode;
        }
        tail.connect(limiter);
        limiter.connect(ctx.destination);

        chain = { preamp, bassShelf, clarityPeak, eqFilters, limiter };
        sharedMediaChainMap.set(mediaEl, chain);
      }
    }

    if (chain) {
      resumeSharedBoostAudioContext();
      const ctx = sharedAudioContext;
      const now = ctx ? ctx.currentTime : 0;
      if (ctx && typeof chain.preamp.gain.setTargetAtTime === 'function') {
        chain.preamp.gain.setTargetAtTime(cfg.webAudioGain, now, 0.02);
        chain.bassShelf.gain.setTargetAtTime(cfg.bassGainDb, now, 0.02);
        chain.clarityPeak.gain.setTargetAtTime(cfg.clarityGainDb, now, 0.02);
        chain.eqFilters.forEach((node, i) => {
          node.gain.setTargetAtTime(Number(eqBands[i] || 0), now, 0.02);
        });
      } else {
        chain.preamp.gain.value = cfg.webAudioGain;
        chain.bassShelf.gain.value = cfg.bassGainDb;
        chain.clarityPeak.gain.value = cfg.clarityGainDb;
        chain.eqFilters.forEach((node, i) => {
          node.gain.value = Number(eqBands[i] || 0);
        });
      }
      return { boosted: cfg.needsWebAudioBoost || hasCustomEq, gain: cfg.webAudioGain };
    }
  } catch {}

  return { boosted: false, gain: 1 };
}
