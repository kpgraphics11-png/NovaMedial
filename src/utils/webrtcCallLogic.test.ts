import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCallNetworkQuality,
  cleanupCall,
  computeRemoteVideoDisplayState,
  createCallPeerConnectionConfiguration,
  createPerfectNegotiationController,
  ensureBidirectionalVideoTransceiver,
  formatCallClockDuration,
  getCallDiagnostics,
  getCallVideoPresetFilter,
  getRemoteVideoStats,
  hasTurnRelayServer,
  isPolitePeer,
  planInboundTrackUpdate,
  resolveBidirectionalTransceiverDirection,
  resolveCallIceServers,
  resolveCrossIspTransportPolicy,
  setupIceRecovery,
  shouldRollbackLocalOfferForGlare,
  toggleCameraFacingMode,
  type CallSignalMessage
} from './webrtcCallLogic.ts';

class MockPeerConnection {
  signalingState: RTCSignalingState = 'stable';
  iceConnectionState: RTCIceConnectionState = 'new';
  connectionState: RTCPeerConnectionState = 'new';
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  private listeners = new Map<string, Set<Function>>();
  private transceivers: any[] = [];
  private senders: any[] = [];
  public addedCandidates: any[] = [];
  public restartIceCount = 0;
  public closed = false;
  public localUfrag = 'ufrag_local_1';
  public statsMap = new Map<string, any>();

  ontrack: any = null;
  onicecandidate: any = null;
  oniceconnectionstatechange: any = null;
  onconnectionstatechange: any = null;
  onnegotiationneeded: any = null;

  addEventListener(type: string, fn: Function) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: Function) {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string, event?: any) {
    for (const fn of [...(this.listeners.get(type) || [])]) {
      fn(event);
    }
  }

  async setLocalDescription(desc?: RTCSessionDescriptionInit) {
    if (desc?.type === ('rollback' as any)) {
      this.localDescription = null;
      this.signalingState = 'stable';
      return;
    }
    if (!desc) {
      const nextType = this.signalingState === 'have-remote-offer' ? 'answer' : 'offer';
      this.localDescription = {
        type: nextType,
        sdp: `v=0\r\na=ice-ufrag:${this.localUfrag}\r\n`
      };
      this.signalingState = nextType === 'offer' ? 'have-local-offer' : 'stable';
      return;
    }
    this.localDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit) {
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
  }

  async addIceCandidate(candidate: RTCIceCandidateInit | null) {
    this.addedCandidates.push(candidate);
  }

  restartIce() {
    this.restartIceCount += 1;
  }

  getTransceivers() {
    return this.transceivers;
  }

  addTransceiver(trackOrKind: any, init: any = {}) {
    const kind = typeof trackOrKind === 'string' ? trackOrKind : trackOrKind.kind;
    const t = {
      direction: init.direction || 'sendrecv',
      stopped: false,
      receiver: { track: { kind } },
      sender: {
        track: typeof trackOrKind === 'string' ? null : trackOrKind,
        async replaceTrack(nextTrack: any) {
          t.sender.track = nextTrack;
        }
      }
    };
    this.transceivers.push(t);
    this.senders.push(t.sender);
    return t;
  }

  getSenders() {
    return this.senders;
  }

  async getStats() {
    return this.statsMap;
  }

  close() {
    this.closed = true;
    this.signalingState = 'closed';
    this.connectionState = 'closed';
  }
}

test('resolveCallIceServers & createCallPeerConnectionConfiguration include STUN, TURN, and bundle policies', () => {
  const turnServers: RTCIceServer[] = [
    { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' }
  ];
  const cfg = createCallPeerConnectionConfiguration(turnServers);
  assert.equal(cfg.iceTransportPolicy, 'all');
  assert.equal(cfg.bundlePolicy, 'max-bundle');
  assert.equal(cfg.rtcpMuxPolicy, 'require');
  assert.equal(cfg.iceCandidatePoolSize, 4);
  assert.equal(cfg.iceServers?.length, 3);
  assert.deepEqual(cfg.iceServers?.[2], turnServers[0]);
  assert.ok(resolveCallIceServers().length >= 2);
});

test('planInboundTrackUpdate preserves active tracks unless explicitly listed in replaceTrackIds or ended', () => {
  const existing = [
    { id: 'aud_1', kind: 'audio', readyState: 'live' },
    { id: 'vid_1', kind: 'video', readyState: 'live' },
    { id: 'vid_dead', kind: 'video', readyState: 'ended' }
  ];

  // Exact same track ID is not re-added
  const sameRes = planInboundTrackUpdate(existing, { id: 'vid_1', kind: 'video', readyState: 'live' });
  assert.deepEqual(sameRes.removeTrackIds, ['vid_dead']);
  assert.equal(sameRes.shouldAdd, false);

  // Additional live video track leaves vid_1 intact unless explicitly replaced
  const extraLiveRes = planInboundTrackUpdate(existing, { id: 'vid_2', kind: 'video', readyState: 'live' });
  assert.deepEqual(extraLiveRes.removeTrackIds, ['vid_dead']);
  assert.equal(extraLiveRes.shouldAdd, true);

  // Explicit replacement removes vid_1 + vid_dead while leaving aud_1 intact
  const swapRes = planInboundTrackUpdate(existing, { id: 'vid_2', kind: 'video', readyState: 'live' }, ['vid_1']);
  assert.deepEqual(swapRes.removeTrackIds, ['vid_1', 'vid_dead']);
  assert.equal(swapRes.shouldAdd, true);
});

test('isPolitePeer and shouldRollbackLocalOfferForGlare resolve collisions deterministically', () => {
  assert.equal(isPolitePeer('user_z', 'user_a'), true);
  assert.equal(isPolitePeer('user_a', 'user_z'), false);
  assert.throws(() => isPolitePeer('', 'user_a'));
  assert.throws(() => isPolitePeer('same', 'same'));

  assert.equal(shouldRollbackLocalOfferForGlare('user_z', 'user_a', 'have-local-offer'), true);
  assert.equal(shouldRollbackLocalOfferForGlare('user_a', 'user_z', 'have-local-offer'), false);
  assert.equal(shouldRollbackLocalOfferForGlare('user_z', 'user_a', 'stable'), false);
});

test('createPerfectNegotiationController queues candidates by ufrag/negotiationId and handles impolite glare', async () => {
  const pc = new MockPeerConnection();
  const sent: CallSignalMessage[] = [];
  const errors: unknown[] = [];

  // Impolite peer (polite = false)
  const controller = createPerfectNegotiationController(
    pc as unknown as RTCPeerConnection,
    false,
    (msg) => {
      sent.push(msg);
    },
    { onError: (e) => errors.push(e) }
  );

  // Trigger negotiationneeded -> creates offer and publishes description first
  pc.emit('negotiationneeded');
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'description');
  const offerNegId = sent[0].negotiationId;
  assert.equal((sent[0] as any).description.type, 'offer');

  // Local ICE candidate uses matching ufrag -> maps to offerNegId
  pc.emit('icecandidate', {
    candidate: {
      usernameFragment: 'ufrag_local_1',
      toJSON: () => ({ candidate: 'cand1', usernameFragment: 'ufrag_local_1' })
    }
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].type, 'candidate');
  assert.equal(sent[1].negotiationId, offerNegId);

  // Impolite glare: peer receives colliding remote offer while in have-local-offer -> ignored
  await controller.handleSignal({
    type: 'description',
    negotiationId: 'remote_glare_1',
    description: { type: 'offer', sdp: 'v=0\r\na=ice-ufrag:ufrag_glare\r\n' }
  });
  assert.equal(pc.remoteDescription, null);

  // Remote candidate arrives slightly before remote answer SDP -> queued, then flushed upon answer
  await controller.handleSignal({
    type: 'candidate',
    negotiationId: 'remote_ans_1',
    candidate: { candidate: 'cand_r1', usernameFragment: 'ufrag_remote_ans' }
  });
  assert.equal(pc.addedCandidates.length, 0);

  await controller.handleSignal({
    type: 'description',
    negotiationId: 'remote_ans_1',
    description: { type: 'answer', sdp: 'v=0\r\na=ice-ufrag:ufrag_remote_ans\r\n' }
  });
  assert.equal(pc.addedCandidates.length, 1);
  assert.equal(pc.addedCandidates[0].candidate, 'cand_r1');
  assert.equal(errors.length, 0);

  controller.dispose();
});

test('computeRemoteVideoDisplayState enforces peer camera state, live frames, and audio-only mode', () => {
  assert.equal(
    computeRemoteVideoDisplayState({
      callType: 'video',
      hasRemoteVideoTrack: false,
      isConnected: false
    }),
    'connecting'
  );

  assert.equal(
    computeRemoteVideoDisplayState({
      callType: 'video',
      hasRemoteVideoTrack: true,
      trackReadyState: 'live',
      trackMuted: true,
      videoWidth: 0,
      videoHeight: 0,
      isConnected: true
    }),
    'connecting'
  );

  assert.equal(
    computeRemoteVideoDisplayState({
      callType: 'video',
      hasRemoteVideoTrack: true,
      trackReadyState: 'live',
      trackMuted: false,
      videoWidth: 1280,
      videoHeight: 720,
      isConnected: true
    }),
    'live'
  );

  assert.equal(
    computeRemoteVideoDisplayState({
      callType: 'video',
      hasRemoteVideoTrack: true,
      trackReadyState: 'live',
      remoteCameraEnabled: false,
      videoWidth: 1280,
      videoHeight: 720,
      isConnected: true
    }),
    'paused_by_peer'
  );

  assert.equal(
    computeRemoteVideoDisplayState({
      callType: 'voice',
      hasRemoteVideoTrack: false,
      isConnected: true
    }),
    'audio_only'
  );
});

test('ensureBidirectionalVideoTransceiver avoids duplicates and repairs recvonly direction', () => {
  const pc = new MockPeerConnection();
  const first = ensureBidirectionalVideoTransceiver(pc as unknown as RTCPeerConnection);
  assert.equal(first.direction, 'sendrecv');
  assert.equal(pc.getTransceivers().length, 1);

  first.direction = 'recvonly';
  const reused = ensureBidirectionalVideoTransceiver(pc as unknown as RTCPeerConnection);
  assert.equal(reused, first);
  assert.equal(reused.direction, 'sendrecv');
  assert.equal(pc.getTransceivers().length, 1);
});

test('setupIceRecovery restarts ICE after grace timer, throttles cooldown, resets on connect, and reports exhaustion', async () => {
  const pc = new MockPeerConnection();
  let exhaustedCount = 0;

  const recovery = setupIceRecovery(pc as unknown as RTCPeerConnection, {
    maxRestartAttempts: 2,
    disconnectedGraceMs: 25,
    restartCooldownMs: 0,
    onRecoveryExhausted: () => {
      exhaustedCount += 1;
    }
  });

  // Disconnected state waits for grace period before restarting
  pc.iceConnectionState = 'disconnected';
  pc.emit('iceconnectionstatechange');
  assert.equal(pc.restartIceCount, 0);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(pc.restartIceCount, 1);
  assert.equal(recovery.getRestartAttempts(), 1);

  // Connected resets attempt counter
  pc.iceConnectionState = 'connected';
  pc.emit('iceconnectionstatechange');
  assert.equal(recovery.getRestartAttempts(), 0);

  // Repeated failures trigger attempts up to maxRestartAttempts, then exhaust
  pc.iceConnectionState = 'failed';
  pc.emit('iceconnectionstatechange');
  pc.emit('iceconnectionstatechange');
  assert.equal(exhaustedCount, 0);
  pc.emit('iceconnectionstatechange');
  assert.equal(exhaustedCount, 1);

  recovery.dispose();
});

test('getRemoteVideoStats and cleanupCall inspect inbound-rtp stats and release all resources', async () => {
  const pc = new MockPeerConnection();
  pc.statsMap.set('v1', {
    type: 'inbound-rtp',
    kind: 'video',
    framesPerSecond: 30,
    frameWidth: 1280,
    frameHeight: 720,
    packetsLost: 1,
    jitter: 0.012,
    bytesReceived: 524288,
    framesDecoded: 900
  });

  const stats = await getRemoteVideoStats(pc as unknown as RTCPeerConnection);
  assert.deepEqual(stats, {
    fps: 30,
    width: 1280,
    height: 720,
    packetsLost: 1,
    jitter: 0.012,
    bytesReceived: 524288,
    framesDecoded: 900
  });

  let localStopped = 0;
  let removedTrackCount = 0;
  let pausedCount = 0;

  const mockLocalTrack = { id: 'l1', stop: () => { localStopped += 1; } };
  const mockLocalStream = { getTracks: () => [mockLocalTrack] } as unknown as MediaStream;

  const mockRemoteTrack = { id: 'r1' };
  const mockRemoteStream = {
    getTracks: () => [mockRemoteTrack],
    removeTrack: () => { removedTrackCount += 1; }
  } as unknown as MediaStream;

  const mockMediaEl = {
    srcObject: mockRemoteStream,
    pause: () => { pausedCount += 1; }
  } as unknown as HTMLMediaElement;

  cleanupCall(
    pc as unknown as RTCPeerConnection,
    mockLocalStream,
    mockRemoteStream,
    [mockMediaEl]
  );

  assert.equal(localStopped, 1);
  assert.equal(removedTrackCount, 1);
  assert.equal(pausedCount, 1);
  assert.equal(mockMediaEl.srcObject, null);
  assert.equal(pc.closed, true);
});

test('call formatting, ICE config, facing toggle, and presets behave cleanly', () => {
  assert.equal(formatCallClockDuration(0), '00:00');
  assert.equal(formatCallClockDuration(66), '01:06');
  assert.equal(formatCallClockDuration(3665), '1:01:05');

  assert.equal(toggleCameraFacingMode('user'), 'environment');
  assert.equal(toggleCameraFacingMode('environment'), 'user');

  assert.equal(resolveBidirectionalTransceiverDirection(), 'sendrecv');
  assert.ok(resolveCallIceServers().length >= 2);
  assert.equal(getCallVideoPresetFilter('natural').cssFilter, 'none');
  assert.ok(getCallVideoPresetFilter('low_light').cssFilter.includes('brightness'));
});

test('classifyCallNetworkQuality and getCallDiagnostics compute RTT, jitter, loss, bitrate, and candidate types', async () => {
  assert.equal(
    classifyCallNetworkQuality({ rttMs: null, jitterMs: null, packetsLost: 0, iceConnectionState: 'connected' }),
    'unknown'
  );
  assert.equal(
    classifyCallNetworkQuality({ rttMs: 42, jitterMs: 8, packetsLost: 1, iceConnectionState: 'connected' }),
    'good'
  );
  assert.equal(
    classifyCallNetworkQuality({ rttMs: 185, jitterMs: 14, packetsLost: 4, iceConnectionState: 'connected' }),
    'fair'
  );
  assert.equal(
    classifyCallNetworkQuality({ rttMs: 360, jitterMs: 20, packetsLost: 2, iceConnectionState: 'connected' }),
    'poor'
  );
  assert.equal(
    classifyCallNetworkQuality({ rttMs: 30, jitterMs: 5, packetsLost: 0, iceConnectionState: 'disconnected' }),
    'poor'
  );

  const pc = new MockPeerConnection();
  pc.iceConnectionState = 'connected';
  pc.connectionState = 'connected';
  pc.signalingState = 'stable';
  pc.statsMap.set('lc1', { id: 'lc1', type: 'local-candidate', candidateType: 'srflx' });
  pc.statsMap.set('rc1', { id: 'rc1', type: 'remote-candidate', candidateType: 'relay' });
  pc.statsMap.set('cp1', {
    id: 'cp1',
    type: 'candidate-pair',
    state: 'succeeded',
    nominated: true,
    localCandidateId: 'lc1',
    remoteCandidateId: 'rc1',
    currentRoundTripTime: 0.064
  });
  pc.statsMap.set('v1', {
    id: 'v1',
    type: 'inbound-rtp',
    kind: 'video',
    frameWidth: 1280,
    frameHeight: 720,
    framesPerSecond: 29.6,
    packetsLost: 2,
    jitter: 0.011,
    bytesReceived: 125_000
  });
  pc.statsMap.set('a1', {
    id: 'a1',
    type: 'inbound-rtp',
    kind: 'audio',
    packetsLost: 1,
    jitter: 0.005,
    bytesReceived: 25_000
  });

  const diag = await getCallDiagnostics(pc as unknown as RTCPeerConnection, {
    bytesReceived: 50_000,
    sampledAt: Date.now() - 1000
  });
  assert.equal(diag.rttMs, 64);
  assert.equal(diag.jitterMs, 11);
  assert.equal(diag.packetsLost, 3);
  assert.equal(diag.width, 1280);
  assert.equal(diag.height, 720);
  assert.equal(diag.fps, 30);
  assert.equal(diag.candidateType, 'srflx');
  assert.equal(diag.remoteCandidateType, 'relay');
  assert.equal(diag.networkQuality, 'good');
  assert.ok(diag.bitrateKbps !== null && diag.bitrateKbps > 600);
});

test('hasTurnRelayServer detects TURN/TURNS URLs across string and array entries', () => {
  assert.equal(hasTurnRelayServer([]), false);
  assert.equal(hasTurnRelayServer([{ urls: 'stun:stun.l.google.com:19302' }]), false);
  assert.equal(hasTurnRelayServer([{ urls: 'turn:relay.example.com:3478?transport=udp' }]), true);
  assert.equal(
    hasTurnRelayServer([{ urls: ['stun:stun.cloudflare.com:3478', 'turns:turn.cloudflare.com:443?transport=tcp'] }]),
    true
  );
});

test('resolveCrossIspTransportPolicy and createCallPeerConnectionConfiguration escalate to relay only when TURN exists', () => {
  assert.equal(resolveCrossIspTransportPolicy(false, 0), 'all');
  assert.equal(resolveCrossIspTransportPolicy(false, 2), 'all');
  assert.equal(resolveCrossIspTransportPolicy(true, 0), 'all');
  assert.equal(resolveCrossIspTransportPolicy(true, 1), 'relay');

  const cfg = createCallPeerConnectionConfiguration(
    [{ urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'p' }],
    { iceTransportPolicy: 'relay' }
  );
  assert.equal(cfg.iceTransportPolicy, 'relay');
});

test('setupIceRecovery triggers onBeforeRestart and restarts ICE when stuck in checking state', async () => {
  const pc = new MockPeerConnection();
  const events: string[] = [];
  const recovery = setupIceRecovery(pc as unknown as RTCPeerConnection, {
    maxRestartAttempts: 2,
    checkingTimeoutMs: 40,
    restartCooldownMs: 0,
    onBeforeRestart: async (attempt) => {
      events.push(`before:${attempt}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  });

  pc.iceConnectionState = 'checking';
  pc.emit('iceconnectionstatechange');
  await new Promise((r) => setTimeout(r, 90));

  assert.deepEqual(events, ['before:1']);
  assert.equal(pc.restartIceCount, 1);
  assert.equal(recovery.getRestartAttempts(), 1);
  recovery.dispose();
});
