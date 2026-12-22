/**
 * NOVA — WebRTC calling utilities
 *
 * Provides reusable client-side helpers for 1:1 audio/video calls:
 * - ICE/TURN configuration
 * - Track reconciliation
 * - Perfect Negotiation with negotiationId & ice-ufrag generation matching
 * - Remote video display state
 * - Media capture, bidirectional transceivers, and camera switching
 * - Throttled ICE restart recovery
 * - Remote inbound-rtp video statistics
 * - Full resource cleanup
 */

// -----------------------------------------------------------------------------
// Shared types
// -----------------------------------------------------------------------------

export type CallVideoPreset = 'natural' | 'studio_warm' | 'low_light' | 'crisp';

export type RemoteVideoDisplayState =
  | 'audio_only'
  | 'live'
  | 'connecting'
  | 'paused_by_peer';

export interface SimpleMediaTrack {
  id: string;
  kind: 'audio' | 'video' | string;
  readyState?: 'live' | 'ended' | string;
  muted?: boolean;
  enabled?: boolean;
}

/**
 * Signal messages relayed unchanged by signaling server.
 * negotiationId associates trickled ICE candidates with the SDP description
 * that created their ICE generation.
 */
export type CallSignalMessage =
  | {
      type: 'description';
      negotiationId: string;
      description: RTCSessionDescriptionInit;
    }
  | {
      type: 'candidate';
      negotiationId: string;
      candidate: RTCIceCandidateInit | null;
    };

export type SendCallSignal = (
  message: CallSignalMessage
) => void | Promise<void>;

// -----------------------------------------------------------------------------
// ICE / RTCPeerConnection configuration
// -----------------------------------------------------------------------------

/**
 * Returns public STUN servers plus TURN servers supplied by backend.
 * Never hardcode TURN secrets in frontend code.
 */
export function resolveCallIceServers(
  turnServers: RTCIceServer[] = []
): RTCIceServer[] {
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    ...turnServers
  ];
}

/** Recommended baseline configuration for a 1:1 call. */
export function createCallPeerConnectionConfiguration(
  turnServers: RTCIceServer[] = [],
  options?: { iceTransportPolicy?: RTCIceTransportPolicy }
): RTCConfiguration {
  return {
    iceServers: resolveCallIceServers(turnServers),
    iceTransportPolicy: options?.iceTransportPolicy ?? 'all',
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: 4
  };
}

/**
 * Returns true when at least one ICE server entry provides a TURN/TURNS relay
 * capable of traversing symmetric/CGNAT cross-ISP networks (e.g. Jio <-> Airtel).
 */
export function hasTurnRelayServer(
  iceServers: readonly RTCIceServer[] = []
): boolean {
  for (const server of iceServers) {
    const urls = Array.isArray(server?.urls)
      ? server.urls
      : typeof server?.urls === 'string'
        ? [server.urls]
        : [];
    if (urls.some((u) => /^turns?:/i.test(String(u || '').trim()))) {
      return true;
    }
  }
  return false;
}

/**
 * Picks the ICE transport policy for cross-ISP calling.
 * Starts with 'all' (fastest direct path when possible) and escalates to 'relay'
 * after direct P2P stalls/fails when a TURN relay server is available.
 */
export function resolveCrossIspTransportPolicy(
  hasTurnRelay: boolean,
  restartAttempts: number
): RTCIceTransportPolicy {
  return hasTurnRelay && restartAttempts >= 1 ? 'relay' : 'all';
}

// -----------------------------------------------------------------------------
// Track reconciliation
// -----------------------------------------------------------------------------

/**
 * Builds a safe plan for adding an incoming track to a persistent MediaStream.
 * Active tracks are not removed merely because a new track of the same kind
 * arrives. Replacement must be explicit through replaceTrackIds.
 */
export function planInboundTrackUpdate<T extends SimpleMediaTrack>(
  existingTracks: readonly T[],
  incomingTrack: T,
  replaceTrackIds: readonly string[] = []
): {
  removeTrackIds: string[];
  shouldAdd: boolean;
} {
  const sameIdExists = existingTracks.some(
    (track) => track.id === incomingTrack.id
  );

  const idsToReplace = new Set(replaceTrackIds);

  const removeTrackIds = existingTracks
    .filter((track) => {
      if (track.id === incomingTrack.id) return false;
      if (track.kind !== incomingTrack.kind) return false;

      return track.readyState === 'ended' || idsToReplace.has(track.id);
    })
    .map((track) => track.id);

  return {
    removeTrackIds,
    shouldAdd: !sameIdExists && incomingTrack.readyState !== 'ended'
  };
}

// -----------------------------------------------------------------------------
// Perfect Negotiation helpers
// -----------------------------------------------------------------------------

/** Both peers must use the same stable, unique user IDs. */
export function isPolitePeer(
  localUid: string,
  remoteUid: string
): boolean {
  if (!localUid || !remoteUid || localUid === remoteUid) {
    throw new Error('Invalid peer identifiers for negotiation.');
  }

  return String(localUid) > String(remoteUid);
}

/**
 * Compatibility helper for glare checks.
 * Prefer isPolitePeer() with createPerfectNegotiationController().
 */
export function shouldRollbackLocalOfferForGlare(
  localUid: string,
  remoteUid: string,
  signalingState: string
): boolean {
  if (signalingState !== 'have-local-offer') return false;
  return isPolitePeer(localUid, remoteUid);
}

let negotiationIdCounter = 0;

function createNegotiationId(): string {
  negotiationIdCounter += 1;

  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);

  return `${Date.now().toString(36)}-${negotiationIdCounter.toString(36)}-${randomPart}`;
}

function extractIceUfrags(sdp: string | undefined): string[] {
  if (!sdp) return [];

  const result: string[] = [];
  const expression = /^a=ice-ufrag:([^\r\n]+)/gm;
  let match: RegExpExecArray | null;

  while ((match = expression.exec(sdp)) !== null) {
    result.push(match[1].trim());
  }

  return [...new Set(result)];
}

export interface PerfectNegotiationOptions {
  onError?: (error: unknown) => void;
  onRemoteOfferApplied?: (pc: RTCPeerConnection) => void;
}

export interface PerfectNegotiationController {
  /** Pass every received description/candidate message to this method. */
  handleSignal(message: CallSignalMessage): Promise<void>;
  /** Remove this controller's event listeners and discard queued candidates. */
  dispose(): void;
}

/**
 * Installs the WebRTC Perfect Negotiation pattern.
 *
 * Requirements:
 * - Both peers must use this controller for negotiation.
 * - Your signaling server must relay CallSignalMessage objects unchanged.
 * - Do not run a second, separate offer/answer implementation alongside it.
 * - Use an ordered signaling transport where possible.
 */
export function createPerfectNegotiationController(
  pc: RTCPeerConnection,
  polite: boolean,
  sendSignal: SendCallSignal,
  options: PerfectNegotiationOptions = {}
): PerfectNegotiationController {
  let makingOffer = false;
  let isSettingRemoteAnswerPending = false;
  let isApplyingRemoteDescription = false;
  let currentRemoteNegotiationId: string | null = null;
  let activeLocalNegotiationId: string | null = null;
  let disposed = false;
  let signalQueue: Promise<void> = Promise.resolve();
  let outboundQueue: Promise<void> = Promise.resolve();
  const pendingLocalCandidates = new Map<string, Array<RTCIceCandidateInit | null>>();
  const publishedLocalDescriptionIds = new Set<string>();

  const ignoredNegotiationIds = new Set<string>();
  const acceptedRemoteNegotiationIds = new Set<string>();
  const pendingCandidates = new Map<string, Array<RTCIceCandidateInit | null>>();
  const localUfragToNegotiationId = new Map<string, string>();

  const reportError = (error: unknown): void => {
    if (options.onError) {
      options.onError(error);
    } else {
      console.error('[NOVA] WebRTC negotiation error:', error);
    }
  };

  const sendInOrder = (message: CallSignalMessage): Promise<void> => {
    const task = outboundQueue.then(() => sendSignal(message));
    outboundQueue = task.catch(reportError);
    return task;
  };

  const rememberId = (set: Set<string>, id: string): void => {
    set.add(id);
    while (set.size > 64) {
      const oldest = set.values().next().value as string | undefined;
      if (!oldest) break;
      set.delete(oldest);
    }
  };

  const queueCandidate = (
    negotiationId: string,
    candidate: RTCIceCandidateInit | null
  ): void => {
    let list = pendingCandidates.get(negotiationId);
    if (!list) {
      list = [];
      pendingCandidates.set(negotiationId, list);
    }

    // Bound memory use if a peer sends malformed or excessive candidates.
    if (list.length < 256) list.push(candidate);

    while (pendingCandidates.size > 16) {
      const oldest = pendingCandidates.keys().next().value as string | undefined;
      if (!oldest) break;
      pendingCandidates.delete(oldest);
    }
  };

  const publishLocalDescription = async (): Promise<void> => {
    const negotiationId = createNegotiationId();
    activeLocalNegotiationId = negotiationId;

    // Without arguments, the browser creates an offer or answer as appropriate.
    await pc.setLocalDescription();

    if (!pc.localDescription) {
      throw new Error('Local session description was not created.');
    }

    for (const ufrag of extractIceUfrags(pc.localDescription.sdp)) {
      localUfragToNegotiationId.set(ufrag, negotiationId);
    }

    while (localUfragToNegotiationId.size > 32) {
      const oldest = localUfragToNegotiationId.keys().next().value;
      if (!oldest) break;
      localUfragToNegotiationId.delete(oldest);
    }

    // The offer/answer must be sent before candidates for this description.
    const descriptionMessage: CallSignalMessage = {
      type: 'description',
      negotiationId,
      description: {
        type: pc.localDescription.type,
        sdp: pc.localDescription.sdp
      }
    };

    // The negotiation collision window ends once setLocalDescription succeeds;
    // do not keep makingOffer=true while waiting for the signaling transport.
    makingOffer = false;
    await sendInOrder(descriptionMessage);
    publishedLocalDescriptionIds.add(negotiationId);
    while (publishedLocalDescriptionIds.size > 64) {
      const oldest = publishedLocalDescriptionIds.values().next().value;
      if (!oldest) break;
      publishedLocalDescriptionIds.delete(oldest);
    }

    const queuedLocalCandidates = pendingLocalCandidates.get(negotiationId) ?? [];
    pendingLocalCandidates.delete(negotiationId);
    for (const candidate of queuedLocalCandidates) {
      await sendInOrder({ type: 'candidate', negotiationId, candidate });
    }
  };

  const applyRemoteCandidate = async (
    candidate: RTCIceCandidateInit | null
  ): Promise<void> => {
    await pc.addIceCandidate(candidate as RTCIceCandidateInit);
  };

  const flushPendingCandidates = async (): Promise<void> => {
    if (!pc.remoteDescription) return;

    const remoteUfrags = extractIceUfrags(pc.remoteDescription.sdp);

    for (const [negotiationId, candidates] of pendingCandidates) {
      const remaining: Array<RTCIceCandidateInit | null> = [];

      for (const candidate of candidates) {
        const candidateUfrag = candidate?.usernameFragment;
        const matchesRemoteGeneration = candidateUfrag
          ? remoteUfrags.includes(candidateUfrag)
          : negotiationId === currentRemoteNegotiationId;

        if (matchesRemoteGeneration) {
          await applyRemoteCandidate(candidate);
        } else if (
          !ignoredNegotiationIds.has(negotiationId) &&
          !acceptedRemoteNegotiationIds.has(negotiationId)
        ) {
          remaining.push(candidate);
        }
        // Candidates belonging to an ignored or obsolete generation are dropped.
      }

      if (remaining.length > 0) {
        pendingCandidates.set(negotiationId, remaining);
      } else {
        pendingCandidates.delete(negotiationId);
      }
    }
  };

  const processDescription = async (
    message: Extract<CallSignalMessage, { type: 'description' }>
  ): Promise<void> => {
    const readyForOffer =
      !makingOffer &&
      (pc.signalingState === 'stable' || isSettingRemoteAnswerPending);

    const offerCollision =
      message.description.type === 'offer' && !readyForOffer;

    if (offerCollision && !polite) {
      rememberId(ignoredNegotiationIds, message.negotiationId);
      pendingCandidates.delete(message.negotiationId);
      return;
    }

    isSettingRemoteAnswerPending = message.description.type === 'answer';
    isApplyingRemoteDescription = true;

    try {
      // Modern WebRTC implementations perform the needed rollback for a polite peer.
      await pc.setRemoteDescription(message.description);
    } finally {
      isSettingRemoteAnswerPending = false;
      isApplyingRemoteDescription = false;
    }

    currentRemoteNegotiationId = message.negotiationId;
    rememberId(acceptedRemoteNegotiationIds, message.negotiationId);

    await flushPendingCandidates();

    if (message.description.type === 'offer') {
      options.onRemoteOfferApplied?.(pc);
      await publishLocalDescription();
    }
  };

  const processCandidate = async (
    message: Extract<CallSignalMessage, { type: 'candidate' }>
  ): Promise<void> => {
    if (ignoredNegotiationIds.has(message.negotiationId)) return;

    if (!pc.remoteDescription) {
      queueCandidate(message.negotiationId, message.candidate);
      return;
    }

    const remoteUfrags = extractIceUfrags(pc.remoteDescription.sdp);
    const candidateUfrag = message.candidate?.usernameFragment;

    const matchesCurrentRemoteGeneration = candidateUfrag
      ? remoteUfrags.includes(candidateUfrag)
      : message.negotiationId === currentRemoteNegotiationId;

    if (matchesCurrentRemoteGeneration) {
      await applyRemoteCandidate(message.candidate);
      return;
    }

    // A candidate may arrive before its matching remote SDP description.
    if (!acceptedRemoteNegotiationIds.has(message.negotiationId)) {
      queueCandidate(message.negotiationId, message.candidate);
    }
    // Otherwise it belongs to an old/obsolete generation and is intentionally ignored.
  };

  const processSignal = async (message: CallSignalMessage): Promise<void> => {
    if (disposed) return;

    if (message.type === 'description') {
      if (!message.negotiationId || !message.description?.type) {
        throw new Error('Invalid description signaling message.');
      }
      await processDescription(message);
      return;
    }

    if (!message.negotiationId) {
      throw new Error('Invalid ICE candidate signaling message.');
    }

    await processCandidate(message);
  };

  const onNegotiationNeeded = (): void => {
    if (
      disposed ||
      makingOffer ||
      isApplyingRemoteDescription ||
      pc.signalingState !== 'stable'
    ) {
      return;
    }

    makingOffer = true;
    void publishLocalDescription()
      .catch(reportError)
      .finally(() => {
        makingOffer = false;
      });
  };

  const onIceCandidate = (event: RTCPeerConnectionIceEvent): void => {
    if (disposed) return;

    const usernameFragment = event.candidate?.usernameFragment ?? undefined;
    const negotiationId =
      (usernameFragment
        ? localUfragToNegotiationId.get(usernameFragment)
        : undefined) ?? activeLocalNegotiationId;

    if (!negotiationId) return;

    const candidate = event.candidate ? event.candidate.toJSON() : null;

    if (!publishedLocalDescriptionIds.has(negotiationId)) {
      let queued = pendingLocalCandidates.get(negotiationId);
      if (!queued) {
        queued = [];
        pendingLocalCandidates.set(negotiationId, queued);
      }
      if (queued.length < 256) queued.push(candidate);
      return;
    }

    void sendInOrder({ type: 'candidate', negotiationId, candidate }).catch(reportError);
  };

  pc.addEventListener('negotiationneeded', onNegotiationNeeded);
  pc.addEventListener('icecandidate', onIceCandidate);

  return {
    handleSignal(message: CallSignalMessage): Promise<void> {
      const task = signalQueue.then(() => processSignal(message));
      signalQueue = task.catch(reportError);
      return task;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      pc.removeEventListener('negotiationneeded', onNegotiationNeeded);
      pc.removeEventListener('icecandidate', onIceCandidate);
      pendingCandidates.clear();
      pendingLocalCandidates.clear();
      publishedLocalDescriptionIds.clear();
      localUfragToNegotiationId.clear();
      ignoredNegotiationIds.clear();
      acceptedRemoteNegotiationIds.clear();
    }
  };
}

// -----------------------------------------------------------------------------
// Remote video display state
// -----------------------------------------------------------------------------

export function computeRemoteVideoDisplayState(input: {
  callType: 'voice' | 'video';
  hasRemoteVideoTrack: boolean;
  trackReadyState?: string;
  trackMuted?: boolean;
  videoWidth?: number;
  videoHeight?: number;
  isConnected?: boolean;
  /** Must be received from peer signaling; track.muted is not camera-off state. */
  remoteCameraEnabled?: boolean;
}): RemoteVideoDisplayState {
  if (input.callType === 'voice') return 'audio_only';

  if (input.remoteCameraEnabled === false) return 'paused_by_peer';
  if (!input.hasRemoteVideoTrack) return 'connecting';
  if (input.trackReadyState === 'ended') return 'connecting';
  if (input.trackReadyState && input.trackReadyState !== 'live') {
    return 'connecting';
  }
  if (input.trackMuted) return 'connecting';

  const hasRenderedFrames =
    (input.videoWidth ?? 0) > 0 && (input.videoHeight ?? 0) > 0;

  return hasRenderedFrames ? 'live' : 'connecting';
}

// -----------------------------------------------------------------------------
// Timer / camera / visual presets
// -----------------------------------------------------------------------------

/** Format seconds as MM:SS, or H:MM:SS after one hour. */
export function formatCallClockDuration(totalSeconds: number): string {
  const safe = Math.max(
    0,
    Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0)
  );

  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Toggle front ('user') and rear ('environment') camera preference. */
export function toggleCameraFacingMode(
  current: 'user' | 'environment'
): 'user' | 'environment' {
  return current === 'user' ? 'environment' : 'user';
}

export function getCallVideoPresetFilter(
  preset: CallVideoPreset
): { label: string; cssFilter: string } {
  switch (preset) {
    case 'studio_warm':
      return {
        label: 'Studio Warm',
        cssFilter: 'brightness(1.06) contrast(1.04) saturate(1.12) sepia(0.08)'
      };
    case 'low_light':
      return {
        label: 'Low-Light Boost',
        cssFilter: 'brightness(1.22) contrast(1.08) saturate(1.05)'
      };
    case 'crisp':
      return {
        label: 'Crisp HD',
        cssFilter: 'contrast(1.1) saturate(1.08) brightness(1.02)'
      };
    case 'natural':
    default:
      return { label: 'Natural', cssFilter: 'none' };
  }
}

// -----------------------------------------------------------------------------
// Media capture and transceivers
// -----------------------------------------------------------------------------

export function resolveBidirectionalTransceiverDirection(): RTCRtpTransceiverDirection {
  return 'sendrecv';
}

/** Find or create a video transceiver capable of sending and receiving video. */
export function ensureBidirectionalVideoTransceiver(
  pc: RTCPeerConnection
): RTCRtpTransceiver {
  let transceiver = pc.getTransceivers().find(
    (item) => !(item as RTCRtpTransceiver & { stopped?: boolean }).stopped &&
      item.receiver.track.kind === 'video'
  );

  if (!transceiver) {
    transceiver = pc.addTransceiver('video', {
      direction: resolveBidirectionalTransceiverDirection()
    });
  } else if (transceiver.direction !== 'sendrecv') {
    transceiver.direction = 'sendrecv';
  }

  return transceiver;
}

/**
 * Capture local media. Video calls capture audio and video; voice calls capture audio only.
 * Browser/device capability may result in lower resolution or frame rate.
 */
export async function acquireCallMedia(
  callType: 'voice' | 'video',
  facingMode: 'user' | 'environment' = 'user'
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera/microphone capture is not supported in this browser.');
  }

  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    },
    video:
      callType === 'video'
        ? {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 30 }
          }
        : false
  });
}

/**
 * Switch the active camera without stopping the old camera until the new track
 * has successfully replaced it. A successful replaceTrack normally avoids SDP
 * renegotiation when the new track is compatible.
 */
export async function switchCameraTrack(
  pc: RTCPeerConnection,
  localStream: MediaStream,
  facingMode: 'user' | 'environment'
): Promise<MediaStreamTrack> {
  const newStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 }
    }
  });

  const newTrack = newStream.getVideoTracks()[0];
  if (!newTrack) {
    newStream.getTracks().forEach((track) => track.stop());
    throw new Error('The requested camera did not provide a video track.');
  }

  try {
    let transceiver = pc.getTransceivers().find(
      (item) => !(item as RTCRtpTransceiver & { stopped?: boolean }).stopped &&
        item.receiver.track.kind === 'video'
    );

    let oldTrack: MediaStreamTrack | null = null;

    if (!transceiver) {
      transceiver = pc.addTransceiver(newTrack, {
        direction: 'sendrecv',
        streams: [localStream]
      });
    } else {
      if (transceiver.direction !== 'sendrecv') {
        transceiver.direction = 'sendrecv';
      }
      oldTrack = transceiver.sender.track;
      await transceiver.sender.replaceTrack(newTrack);
    }

    if (oldTrack) localStream.removeTrack(oldTrack);
    if (!localStream.getTracks().some((track) => track.id === newTrack.id)) {
      localStream.addTrack(newTrack);
    }

    oldTrack?.stop();
    return newTrack;
  } catch (error) {
    newStream.getTracks().forEach((track) => track.stop());
    throw error;
  }
}

// -----------------------------------------------------------------------------
// ICE recovery
// -----------------------------------------------------------------------------

export interface IceRecoveryOptions {
  maxRestartAttempts?: number;
  disconnectedGraceMs?: number;
  restartCooldownMs?: number;
  checkingTimeoutMs?: number;
  onBeforeRestart?: (attempt: number) => void | Promise<void>;
  onStateChange?: (state: RTCIceConnectionState) => void;
  onRecoveryExhausted?: () => void;
  onError?: (error: unknown) => void;
}

/**
 * Attempts ICE restart after a persistent disconnected state, checking stall,
 * or failed state. restartIce() triggers negotiationneeded; keep Perfect Negotiation installed.
 */
export function setupIceRecovery(
  pc: RTCPeerConnection,
  options: IceRecoveryOptions = {}
): { dispose: () => void; getRestartAttempts: () => number } {
  const maxAttempts = options.maxRestartAttempts ?? 3;
  const graceMs = options.disconnectedGraceMs ?? 4000;
  const cooldownMs = options.restartCooldownMs ?? 5000;
  const checkingTimeoutMs = options.checkingTimeoutMs;

  let attempts = 0;
  let lastRestartAt = 0;
  let disconnectedTimer: ReturnType<typeof setTimeout> | null = null;
  let checkingTimer: ReturnType<typeof setTimeout> | null = null;
  let restartInFlight = false;
  let disposed = false;
  let recoveryExhaustedReported = false;

  const clearDisconnectedTimer = (): void => {
    if (disconnectedTimer !== null) {
      clearTimeout(disconnectedTimer);
      disconnectedTimer = null;
    }
  };

  const clearCheckingTimer = (): void => {
    if (checkingTimer !== null) {
      clearTimeout(checkingTimer);
      checkingTimer = null;
    }
  };

  const requestRestart = (): void => {
    if (disposed || restartInFlight || pc.connectionState === 'closed') return;

    if (attempts >= maxAttempts) {
      if (!recoveryExhaustedReported) {
        recoveryExhaustedReported = true;
        options.onRecoveryExhausted?.();
      }
      return;
    }

    const now = Date.now();
    if (now - lastRestartAt < cooldownMs) return;

    attempts += 1;
    lastRestartAt = now;
    const currentAttempt = attempts;

    const triggerRestart = (): void => {
      if (disposed || pc.connectionState === 'closed') return;
      try {
        pc.restartIce();
      } catch (error) {
        options.onError?.(error);
      }
    };

    if (!options.onBeforeRestart) {
      triggerRestart();
      return;
    }

    restartInFlight = true;
    Promise.resolve()
      .then(() => options.onBeforeRestart?.(currentAttempt))
      .catch((error) => {
        options.onError?.(error);
      })
      .finally(() => {
        restartInFlight = false;
        triggerRestart();
      });
  };

  const onIceStateChange = (): void => {
    if (disposed) return;

    const state = pc.iceConnectionState;
    options.onStateChange?.(state);

    if (state === 'connected' || state === 'completed') {
      clearDisconnectedTimer();
      clearCheckingTimer();
      attempts = 0;
      lastRestartAt = 0;
      recoveryExhaustedReported = false;
      return;
    }

    if (state === 'checking') {
      clearDisconnectedTimer();
      if (
        typeof checkingTimeoutMs === 'number' &&
        checkingTimeoutMs > 0 &&
        checkingTimer === null
      ) {
        checkingTimer = setTimeout(() => {
          checkingTimer = null;
          if (pc.iceConnectionState === 'checking') requestRestart();
        }, checkingTimeoutMs);
      }
      return;
    }

    clearCheckingTimer();

    if (state === 'disconnected') {
      if (disconnectedTimer === null) {
        disconnectedTimer = setTimeout(() => {
          disconnectedTimer = null;
          if (pc.iceConnectionState === 'disconnected') requestRestart();
        }, graceMs);
      }
      return;
    }

    if (state === 'failed') {
      clearDisconnectedTimer();
      requestRestart();
    }
  };

  pc.addEventListener('iceconnectionstatechange', onIceStateChange);

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearDisconnectedTimer();
      clearCheckingTimer();
      pc.removeEventListener('iceconnectionstatechange', onIceStateChange);
    },
    getRestartAttempts(): number {
      return attempts;
    }
  };
}

// -----------------------------------------------------------------------------
// Basic remote video quality statistics
// -----------------------------------------------------------------------------

export interface RemoteVideoStats {
  fps: number;
  width: number;
  height: number;
  packetsLost: number;
  /** Jitter is reported in seconds by WebRTC stats. */
  jitter: number;
  bytesReceived: number;
  framesDecoded: number;
}

export async function getRemoteVideoStats(
  pc: RTCPeerConnection
): Promise<RemoteVideoStats | null> {
  const stats = await pc.getStats();

  type VideoInboundReport = RTCInboundRtpStreamStats & {
    type: string;
    kind?: string;
    mediaType?: string;
    framesPerSecond?: number;
    frameWidth?: number;
    frameHeight?: number;
  };

  const videoReports: VideoInboundReport[] = [];
  stats.forEach((report) => videoReports.push(report as VideoInboundReport));
  const video = videoReports.find(
    (report) =>
      report.type === 'inbound-rtp' &&
      (report.kind === 'video' || report.mediaType === 'video')
  );

  if (!video) return null;

  return {
    fps: video.framesPerSecond ?? 0,
    width: video.frameWidth ?? 0,
    height: video.frameHeight ?? 0,
    packetsLost: video.packetsLost ?? 0,
    jitter: video.jitter ?? 0,
    bytesReceived: video.bytesReceived ?? 0,
    framesDecoded: video.framesDecoded ?? 0
  };
}

export type CallNetworkQuality = 'good' | 'fair' | 'poor' | 'unknown';

export interface CallDiagnosticsSnapshot {
  rttMs: number | null;
  jitterMs: number | null;
  packetsLost: number;
  bitrateKbps: number | null;
  width: number;
  height: number;
  fps: number;
  candidateType: string;
  remoteCandidateType: string;
  iceConnectionState: string;
  connectionState: string;
  signalingState: string;
  networkQuality: CallNetworkQuality;
  bytesReceived: number;
  sampledAt: number;
}

export interface PreviousDiagnosticsSample {
  bytesReceived: number;
  sampledAt: number;
}

export function classifyCallNetworkQuality(input: {
  rttMs: number | null;
  jitterMs: number | null;
  packetsLost: number;
  iceConnectionState?: string;
}): CallNetworkQuality {
  if (input.iceConnectionState === 'failed' || input.iceConnectionState === 'disconnected') {
    return 'poor';
  }
  if (input.rttMs === null && input.jitterMs === null && input.packetsLost === 0) {
    return 'unknown';
  }
  const rtt = input.rttMs ?? 0;
  const jitter = input.jitterMs ?? 0;
  if (rtt >= 300 || jitter >= 50 || input.packetsLost >= 40) {
    return 'poor';
  }
  if (rtt >= 140 || jitter >= 25 || input.packetsLost >= 10) {
    return 'fair';
  }
  return 'good';
}

export async function getCallDiagnostics(
  pc: RTCPeerConnection,
  prev?: PreviousDiagnosticsSample | null
): Promise<CallDiagnosticsSnapshot> {
  const stats = await pc.getStats();
  const sampledAt = Date.now();

  let videoInbound: any = null;
  let audioInbound: any = null;
  let selectedPair: any = null;
  const candidates = new Map<string, any>();

  stats.forEach((report: any) => {
    if (!report || typeof report !== 'object') return;
    if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
      candidates.set(report.id, report);
      return;
    }
    if (report.type === 'candidate-pair') {
      if (report.nominated || report.state === 'succeeded') {
        if (!selectedPair || report.nominated || report.selected) {
          selectedPair = report;
        }
      }
      return;
    }
    if (report.type === 'inbound-rtp') {
      const kind = report.kind || report.mediaType;
      if (kind === 'video') {
        videoInbound = report;
      } else if (kind === 'audio') {
        audioInbound = report;
      }
    }
  });

  const localCand = selectedPair?.localCandidateId ? candidates.get(selectedPair.localCandidateId) : null;
  const remoteCand = selectedPair?.remoteCandidateId ? candidates.get(selectedPair.remoteCandidateId) : null;

  const rttMs =
    typeof selectedPair?.currentRoundTripTime === 'number' && Number.isFinite(selectedPair.currentRoundTripTime)
      ? Math.round(selectedPair.currentRoundTripTime * 1000)
      : null;

  const rawJitter =
    typeof videoInbound?.jitter === 'number'
      ? videoInbound.jitter
      : typeof audioInbound?.jitter === 'number'
        ? audioInbound.jitter
        : null;
  const jitterMs = rawJitter !== null && Number.isFinite(rawJitter) ? Math.round(rawJitter * 1000) : null;

  const packetsLost = (Number(videoInbound?.packetsLost) || 0) + (Number(audioInbound?.packetsLost) || 0);
  const bytesReceived = (Number(videoInbound?.bytesReceived) || 0) + (Number(audioInbound?.bytesReceived) || 0);

  let bitrateKbps: number | null = null;
  if (prev && sampledAt > prev.sampledAt && bytesReceived >= prev.bytesReceived) {
    const deltaBytes = bytesReceived - prev.bytesReceived;
    const deltaSec = (sampledAt - prev.sampledAt) / 1000;
    if (deltaSec > 0) {
      bitrateKbps = Math.round((deltaBytes * 8) / deltaSec / 1000);
    }
  }

  const iceConnectionState = String(pc.iceConnectionState || 'unknown');
  const connectionState = String(pc.connectionState || 'unknown');
  const signalingState = String(pc.signalingState || 'unknown');

  return {
    rttMs,
    jitterMs,
    packetsLost,
    bitrateKbps,
    width: Number(videoInbound?.frameWidth) || 0,
    height: Number(videoInbound?.frameHeight) || 0,
    fps: Math.round(Number(videoInbound?.framesPerSecond) || 0),
    candidateType: String(localCand?.candidateType || 'unknown'),
    remoteCandidateType: String(remoteCand?.candidateType || 'unknown'),
    iceConnectionState,
    connectionState,
    signalingState,
    networkQuality: classifyCallNetworkQuality({
      rttMs,
      jitterMs,
      packetsLost,
      iceConnectionState
    }),
    bytesReceived,
    sampledAt
  };
}


// -----------------------------------------------------------------------------
// Call cleanup
// -----------------------------------------------------------------------------

/**
 * Stop local capture, detach media elements, clear the remote stream container,
 * and close the peer connection. Dispose negotiation/recovery controllers too.
 */
export function cleanupCall(
  pc: RTCPeerConnection | null,
  localStream: MediaStream | null,
  remoteStream: MediaStream | null = null,
  mediaElements: HTMLMediaElement[] = []
): void {
  mediaElements.forEach((element) => {
    element.pause();
    element.srcObject = null;
  });

  localStream?.getTracks().forEach((track) => track.stop());

  if (remoteStream) {
    remoteStream.getTracks().forEach((track) => {
      remoteStream.removeTrack(track);
    });
  }

  if (pc) {
    // Stop any sender tracks that were not included in localStream.
    pc.getSenders().forEach((sender) => {
      const track = sender.track;
      if (track && !localStream?.getTracks().some((item) => item.id === track.id)) {
        track.stop();
      }
    });

    pc.ontrack = null;
    pc.onicecandidate = null;
    pc.oniceconnectionstatechange = null;
    pc.onconnectionstatechange = null;
    pc.onnegotiationneeded = null;

    if (pc.signalingState !== 'closed') pc.close();
  }
}
