import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Message, User } from '../types/index.ts';
import { api } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import {
  buildHdCallAudioConstraints,
  classifyMediaPermissionError,
  diagnoseCallMediaFailure,
  type MediaPermissionHealth,
  NOVA_LOGO_FALLBACK_SVG,
  resolveAppLogoUrl,
  resolveOutgoingCallStatus,
  shouldPlayOutgoingRingtone
} from '../utils/socialLogic.ts';
import {
  consumePrimedCallMediaStream,
  discardPrimedCallMediaStream,
  isCallRingtoneSuppressed,
  startOutgoingCallRingtone,
  stopAndSuppressCallRingtone
} from '../utils/callAudioManager.ts';
import {
  type CallDiagnosticsSnapshot,
  type CallSignalMessage,
  type CallVideoPreset,
  type PerfectNegotiationController,
  type PreviousDiagnosticsSample,
  type RemoteVideoStats,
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
  resolveCrossIspTransportPolicy,
  setupIceRecovery,
  switchCameraTrack,
  toggleCameraFacingMode
} from '../utils/webrtcCallLogic.ts';

interface CallModalProps {
  currentUser: User;
  activeCall: {
    callId: string;
    targetUser: User;
    type: 'voice' | 'video';
    isIncoming?: boolean;
    incomingSdp?: any;
    incomingNegotiationId?: string;
  } | null;
  onEndCall: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const VOICE_WAVE_WEIGHTS = [0.35, 0.58, 0.82, 0.96, 0.72, 1.0, 0.88, 0.64, 0.92, 0.74, 0.52, 0.38];

export const CallModal: React.FC<CallModalProps> = ({
  currentUser,
  activeCall,
  onEndCall,
  onShowToast
}) => {
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [effectiveCallType, setEffectiveCallType] = useState<'voice' | 'video'>(
    activeCall?.type || 'voice'
  );
  const [isVideoEnabled, setIsVideoEnabled] = useState(activeCall?.type === 'video');
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [speakerVolume, setSpeakerVolume] = useState(1);
  const [isNoiseIsolationActive, setIsNoiseIsolationActive] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [videoPreset, setVideoPreset] = useState<CallVideoPreset>('natural');
  const [videoFitMode, setVideoFitMode] = useState<'cover' | 'contain'>('cover');
  const [isSwappedView, setIsSwappedView] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);

  const [audioLevel, setAudioLevel] = useState(0);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [callStatus, setCallStatus] = useState(
    activeCall?.isIncoming ? 'Answering call...' : 'Calling...'
  );
  const [hasConnected, setHasConnected] = useState(false);
  const [iceConnectionState, setIceConnectionState] = useState<string>('new');
  const [recoveryExhausted, setRecoveryExhausted] = useState(false);
  const [remoteStats, setRemoteStats] = useState<RemoteVideoStats | null>(null);
  const [diagnostics, setDiagnostics] = useState<CallDiagnosticsSnapshot | null>(null);
  const [hasTurnRelay, setHasTurnRelay] = useState(false);
  const [usingRelayPolicy, setUsingRelayPolicy] = useState(false);
  const turnServersRef = useRef<RTCIceServer[]>([]);
  const prevDiagSampleRef = useRef<PreviousDiagnosticsSample | null>(null);

  // Remote media visibility & track readiness states
  const [remoteVideoStreamState, setRemoteVideoStreamState] = useState<MediaStream | null>(null);
  const [remoteAudioStreamState, setRemoteAudioStreamState] = useState<MediaStream | null>(null);
  const [localStreamState, setLocalStreamState] = useState<MediaStream | null>(null);
  const [remoteVideoVersion, setRemoteVideoVersion] = useState(0);
  const [remoteHasVideoTrack, setRemoteHasVideoTrack] = useState(false);
  const [remoteTrackMuted, setRemoteTrackMuted] = useState(true);
  const [remoteTrackReadyState, setRemoteTrackReadyState] = useState<string>('live');
  const [remoteVideoDims, setRemoteVideoDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0
  });
  const [peerVideoEnabled, setPeerVideoEnabled] = useState<boolean>(
    activeCall?.type === 'video'
  );
  const [peerAudioMuted, setPeerAudioMuted] = useState<boolean>(false);
  const [peerScreenSharing, setPeerScreenSharing] = useState<boolean>(false);

  // Permissions state
  const [micPermissionState, setMicPermissionState] = useState<MediaPermissionHealth>('checking');
  const [camPermissionState, setCamPermissionState] = useState<MediaPermissionHealth>(
    activeCall?.type === 'video' ? 'checking' : 'granted'
  );
  const [permissionHelpOpen, setPermissionHelpOpen] = useState(false);
  const [requestingPermissions, setRequestingPermissions] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState('');
  const [mediaDiagnosis, setMediaDiagnosis] = useState<ReturnType<typeof diagnoseCallMediaFailure> | null>(null);

  // Side / Sheet Studio Panel (In-Call Messages + Audio/Video Studio)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'messages' | 'studio' | 'diagnostics'>('messages');
  const [inCallMessages, setInCallMessages] = useState<Message[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [unreadInCallCount, setUnreadInCallCount] = useState(0);

  const onEndCallRef = useRef(onEndCall);
  const onShowToastRef = useRef(onShowToast);
  const callSecondsRef = useRef(0);
  const hasConnectedRef = useRef(false);
  const calleeAcceptedRef = useRef(false);
  const ringtoneSuppressedRef = useRef(Boolean(activeCall?.isIncoming));
  const micPermStateRef = useRef<MediaPermissionHealth>('checking');
  const camPermStateRef = useRef<MediaPermissionHealth>(
    activeCall?.type === 'video' ? 'checking' : 'granted'
  );
  const effectiveCallTypeRef = useRef<'voice' | 'video'>(activeCall?.type || 'voice');
  const drawerOpenRef = useRef(drawerOpen);
  const drawerTabRef = useRef(drawerTab);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onEndCallRef.current = onEndCall;
    onShowToastRef.current = onShowToast;
  }, [onEndCall, onShowToast]);
  useEffect(() => {
    callSecondsRef.current = callSeconds;
  }, [callSeconds]);
  useEffect(() => {
    micPermStateRef.current = micPermissionState;
  }, [micPermissionState]);
  useEffect(() => {
    camPermStateRef.current = camPermissionState;
  }, [camPermissionState]);
  useEffect(() => {
    effectiveCallTypeRef.current = effectiveCallType;
  }, [effectiveCallType]);
  useEffect(() => {
    drawerOpenRef.current = drawerOpen;
    drawerTabRef.current = drawerTab;
    if (drawerOpen && drawerTab === 'messages') {
      setUnreadInCallCount(0);
    }
  }, [drawerOpen, drawerTab]);
  useEffect(() => {
    hasConnectedRef.current = hasConnected;
    if (hasConnected) {
      ringtoneSuppressedRef.current = true;
      calleeAcceptedRef.current = true;
      stopAndSuppressCallRingtone(activeCall?.callId);
    }
  }, [hasConnected, activeCall?.callId]);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);
  const remoteVideoStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const negotiationRef = useRef<PerfectNegotiationController | null>(null);
  const iceRecoveryRef = useRef<{ dispose: () => void; getRestartAttempts: () => number } | null>(null);
  const pendingSignalsRef = useRef<CallSignalMessage[]>([]);
  const inviteSentRef = useRef<boolean>(Boolean(activeCall?.isIncoming));
  const seenSigIdsRef = useRef<Set<string>>(new Set());
  const endedRemotelyRef = useRef(false);
  const endedLocallyRef = useRef(false);

  const supportsScreenShare =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const stopRingingSound = (suppressForever = false) => {
    if (suppressForever) {
      ringtoneSuppressedRef.current = true;
    }
    stopAndSuppressCallRingtone(suppressForever ? activeCall?.callId : undefined);
  };

  const startRingingSound = () => {
    if (!activeCall?.callId) return;
    const callId = activeCall.callId;
    if (isCallRingtoneSuppressed(callId)) return;
    startOutgoingCallRingtone(callId, () =>
      shouldPlayOutgoingRingtone({
        isIncoming: Boolean(activeCall?.isIncoming),
        isConnected: hasConnectedRef.current,
        ended: endedLocallyRef.current || endedRemotelyRef.current,
        calleeAccepted: calleeAcceptedRef.current,
        ringtoneSuppressed: ringtoneSuppressedRef.current || isCallRingtoneSuppressed(callId)
      })
    );
  };

  const markCalleeAcceptedSynchronously = () => {
    calleeAcceptedRef.current = true;
    ringtoneSuppressedRef.current = true;
    stopAndSuppressCallRingtone(activeCall?.callId);
    if (!hasConnectedRef.current) {
      setCallStatus(resolveOutgoingCallStatus({ calleeAccepted: true }));
    }
  };

  const markConnectedSynchronously = () => {
    calleeAcceptedRef.current = true;
    ringtoneSuppressedRef.current = true;
    hasConnectedRef.current = true;
    stopAndSuppressCallRingtone(activeCall?.callId);
    setCallStatus('Connected');
    setHasConnected(true);
  };

  const sendMediaStateSignal = (patch: {
    videoEnabled?: boolean;
    audioEnabled?: boolean;
    screenSharing?: boolean;
  }) => {
    if (!activeCall) return;
    api
      .sendCallSignal({
        callId: activeCall.callId,
        type: 'call_media_state',
        receiverId: activeCall.targetUser.uid,
        senderId: currentUser.uid,
        ...patch
      })
      .catch(() => {});
  };

  const startVoiceLevelAnalyser = (stream: MediaStream) => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (!stream || stream.getAudioTracks().length === 0) {
      setAudioLevel(0);
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const audioCtx = new AudioCtx();
      audioContextRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateLevel = () => {
        if (endedLocallyRef.current || endedRemotelyRef.current) return;
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        const avg = sum / dataArray.length;
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
        animFrameRef.current = requestAnimationFrame(updateLevel);
      };
      updateLevel();
    } catch {}
  };

  // Keep <audio> bound to inbound remote audio stream and user speaker settings
  useEffect(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    if (remoteAudioStreamState && remoteAudioStreamState.getAudioTracks().length > 0) {
      if (audioEl.srcObject !== remoteAudioStreamState) {
        audioEl.srcObject = remoteAudioStreamState;
      }
      audioEl.muted = !isSpeakerOn;
      audioEl.volume = isSpeakerOn ? Math.max(0, Math.min(1, speakerVolume)) : 0;
      audioEl.play().catch(() => setAutoplayBlocked(true));
    }
  }, [remoteAudioStreamState, remoteVideoVersion, isSpeakerOn, speakerVolume, hasConnected]);

  // Keep main and PIP <video> elements cleanly bound across swaps, connects, track unmutes, and drawer toggles
  useEffect(() => {
    const bindVideo = (el: HTMLVideoElement | null, stream: MediaStream | null) => {
      if (!el) return;
      el.muted = true;
      el.playsInline = true;
      el.autoplay = true;
      if (!stream || stream.getVideoTracks().length === 0) {
        if (el.srcObject) el.srcObject = null;
        return;
      }
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (el.paused) {
        el.play().catch(() => {});
      }
    };

    const primaryStream = isSwappedView ? localStreamState : remoteVideoStreamState;
    const secondaryStream = isSwappedView ? remoteVideoStreamState : localStreamState;

    bindVideo(mainVideoRef.current, primaryStream);
    bindVideo(pipVideoRef.current, secondaryStream);
  }, [
    remoteVideoStreamState,
    localStreamState,
    remoteVideoVersion,
    isSwappedView,
    effectiveCallType,
    isMinimized,
    drawerOpen,
    hasConnected,
    iceConnectionState
  ]);

  const syncDimensionsFromVideoEl = (el: HTMLVideoElement | null, isRemoteEl: boolean) => {
    if (!el || !isRemoteEl) return;
    const w = el.videoWidth || 0;
    const h = el.videoHeight || 0;
    if (w > 0 && h > 0) {
      setRemoteVideoDims((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      setRemoteTrackMuted(false);
    }
  };

  const acquireMediaWithFallback = async (
    requestedType: 'voice' | 'video',
    opts?: { skipPrimed?: boolean; preferredFacing?: 'user' | 'environment' }
  ): Promise<{
    stream: MediaStream | null;
    micState: MediaPermissionHealth;
    camState: MediaPermissionHealth;
    lastErr: any;
  }> => {
    const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
    const facing = opts?.preferredFacing || facingMode;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const classified = classifyMediaPermissionError(new Error('mediaDevices unavailable'), {
        isSecureContext: isSecure
      });
      setMicPermissionState(classified.state);
      if (requestedType === 'video') setCamPermissionState(classified.state);
      setPermissionMessage(
        isSecure
          ? 'This browser view does not expose microphone/camera devices. Open NOVA in Chrome or Safari over HTTPS.'
          : classified.reason
      );
      return {
        stream: null,
        micState: classified.state,
        camState: requestedType === 'video' ? classified.state : 'granted',
        lastErr: new Error('mediaDevices unavailable')
      };
    }

    const isInIframe =
      typeof window !== 'undefined' &&
      (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();

    const detectCallHardware = async (): Promise<{ hasMic?: boolean; hasCam?: boolean }> => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return {};
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!Array.isArray(devices) || devices.length === 0) return {};
        return {
          hasMic: devices.some((d) => d.kind === 'audioinput'),
          hasCam: devices.some((d) => d.kind === 'videoinput')
        };
      } catch {
        return {};
      }
    };

    if (!opts?.skipPrimed && activeCall?.callId) {
      const primed = await consumePrimedCallMediaStream(activeCall.callId);
      if (primed) {
        const hasAudio = primed.getAudioTracks().length > 0;
        const hasVideo = primed.getVideoTracks().length > 0;
        if ((requestedType === 'voice' && hasAudio) || (requestedType === 'video' && hasAudio && hasVideo)) {
          setMicPermissionState('granted');
          setCamPermissionState('granted');
          setIsVideoEnabled(hasVideo);
          setPermissionMessage('');
          setMediaDiagnosis(null);
          return { stream: primed, micState: 'granted', camState: 'granted', lastErr: null };
        }
        primed.getTracks().forEach((t) => t.stop());
      }
    }

    const hdAudio = buildHdCallAudioConstraints(isNoiseIsolationActive);
    let lastErr: any = null;
    let camFailure = classifyMediaPermissionError(null, { isSecureContext: isSecure });

    if (requestedType === 'video') {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: hdAudio,
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        setMicPermissionState('granted');
        setCamPermissionState('granted');
        setIsVideoEnabled(true);
        setPermissionMessage('');
        setMediaDiagnosis(null);
        return { stream: s, micState: 'granted', camState: 'granted', lastErr: null };
      } catch (err1: any) {
        lastErr = err1;
        // Brief pause in case a previous primed track just stopped and camera hardware is releasing
        if (err1?.name === 'NotReadableError' || err1?.name === 'AbortError') {
          await new Promise((r) => setTimeout(r, 220));
        }
        try {
          const sBasic = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          setMicPermissionState('granted');
          setCamPermissionState('granted');
          setIsVideoEnabled(true);
          setPermissionMessage('');
          setMediaDiagnosis(null);
          return { stream: sBasic, micState: 'granted', camState: 'granted', lastErr: null };
        } catch (err2: any) {
          lastErr = err2;
          camFailure = classifyMediaPermissionError(err2, { isSecureContext: isSecure });
          setCamPermissionState(camFailure.state);
          setIsVideoEnabled(false);
        }
      }
    }

    try {
      const sAudioHd = await navigator.mediaDevices.getUserMedia({
        audio: hdAudio,
        video: false
      });
      setMicPermissionState('granted');
      if (requestedType === 'voice') {
        setCamPermissionState('granted');
        setMediaDiagnosis(null);
        setPermissionMessage('');
      } else {
        const hw = await detectCallHardware();
        const diag = diagnoseCallMediaFailure({
          err: lastErr,
          callType: 'video',
          isSecureContext: isSecure,
          isInIframe,
          hasMicHardware: true,
          hasCamHardware: hw.hasCam
        });
        setMediaDiagnosis(diag);
        setPermissionMessage(diag.detail);
      }
      return {
        stream: sAudioHd,
        micState: 'granted',
        camState: requestedType === 'video' ? camFailure.state : 'granted',
        lastErr: null
      };
    } catch (err3: any) {
      lastErr = err3;
      try {
        const sAudioBasic = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false
        });
        setMicPermissionState('granted');
        if (requestedType === 'voice') {
          setCamPermissionState('granted');
          setMediaDiagnosis(null);
          setPermissionMessage('');
        } else {
          const hw = await detectCallHardware();
          const diag = diagnoseCallMediaFailure({
            err: lastErr,
            callType: 'video',
            isSecureContext: isSecure,
            isInIframe,
            hasMicHardware: true,
            hasCamHardware: hw.hasCam
          });
          setMediaDiagnosis(diag);
          setPermissionMessage(diag.detail);
        }
        return {
          stream: sAudioBasic,
          micState: 'granted',
          camState: requestedType === 'video' ? camFailure.state : 'granted',
          lastErr: null
        };
      } catch (err4: any) {
        lastErr = err4;
        const audioFailure = classifyMediaPermissionError(err4, { isSecureContext: isSecure });
        setMicPermissionState(audioFailure.state);

        if (requestedType === 'video') {
          try {
            const sVideoOnly = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
            setCamPermissionState('granted');
            setIsVideoEnabled(true);
            const hw = await detectCallHardware();
            const diag = diagnoseCallMediaFailure({
              err: err4,
              callType: 'voice',
              isSecureContext: isSecure,
              isInIframe,
              hasMicHardware: hw.hasMic,
              hasCamHardware: true
            });
            setMediaDiagnosis(diag);
            setPermissionMessage(
              hw.hasMic === false
                ? diag.detail
                : 'Microphone access needed — camera is active. Tap Allow Mic & Camera so they can hear you.'
            );
            return {
              stream: sVideoOnly,
              micState: audioFailure.state,
              camState: 'granted',
              lastErr: err4
            };
          } catch (err5: any) {
            const videoFailure = classifyMediaPermissionError(err5, { isSecureContext: isSecure });
            setCamPermissionState(videoFailure.state);
            setIsVideoEnabled(false);
            const hw = await detectCallHardware();
            const diag = diagnoseCallMediaFailure({
              err: err4,
              callType: 'video',
              isSecureContext: isSecure,
              isInIframe,
              hasMicHardware: hw.hasMic,
              hasCamHardware: hw.hasCam
            });
            setMediaDiagnosis(diag);
            setPermissionMessage(diag.detail);
            return {
              stream: null,
              micState: audioFailure.state,
              camState: videoFailure.state,
              lastErr: err4
            };
          }
        }

        const hw = await detectCallHardware();
        const diag = diagnoseCallMediaFailure({
          err: err4,
          callType: requestedType,
          isSecureContext: isSecure,
          isInIframe,
          hasMicHardware: hw.hasMic,
          hasCamHardware: hw.hasCam
        });
        setMediaDiagnosis(diag);
        setPermissionMessage(diag.detail);
        return {
          stream: null,
          micState: audioFailure.state,
          camState: 'granted',
          lastErr: err4
        };
      }
    }
  };

  const attachLocalStreamToPeer = async (stream: MediaStream) => {
    const pc = pcRef.current;
    if (!pc || pc.signalingState === 'closed') return;

    const senders = pc.getSenders();
    const transceivers = typeof pc.getTransceivers === 'function' ? pc.getTransceivers() : [];

    for (const track of stream.getTracks()) {
      const matchingSender = senders.find((s) => {
        if (s.track && s.track.kind === track.kind) return true;
        const tMatch = transceivers.find((t) => t.sender === s);
        return Boolean(
          tMatch &&
            !(tMatch as RTCRtpTransceiver & { stopped?: boolean }).stopped &&
            (tMatch.receiver?.track?.kind === track.kind ||
              (tMatch as any).sender?.track?.kind === track.kind)
        );
      });

      if (matchingSender && typeof matchingSender.replaceTrack === 'function') {
        try {
          await matchingSender.replaceTrack(track);
          const matchingTransceiver = transceivers.find((t) => t.sender === matchingSender);
          if (matchingTransceiver && matchingTransceiver.direction !== 'sendrecv') {
            matchingTransceiver.direction = resolveBidirectionalTransceiverDirection();
          }
        } catch {
          pc.addTrack(track, stream);
        }
      } else if (track.kind === 'video') {
        const videoTransceiver = ensureBidirectionalVideoTransceiver(pc);
        await videoTransceiver.sender.replaceTrack(track);
      } else {
        pc.addTrack(track, stream);
      }
    }
  };

  const handleRequestAllowPermissions = async (options?: {
    silent?: boolean;
    forceVideo?: boolean;
  }) => {
    if (!activeCall || requestingPermissions) return;
    const targetType = options?.forceVideo ? 'video' : effectiveCallTypeRef.current;
    setRequestingPermissions(true);
    try {
      const { stream, micState, camState, lastErr } = await acquireMediaWithFallback(targetType, {
        skipPrimed: true
      });
      if (!stream || stream.getTracks().length === 0) {
        const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
        const isInIframe =
          typeof window !== 'undefined' &&
          (() => {
            try {
              return window.self !== window.top;
            } catch {
              return true;
            }
          })();
        const diag = diagnoseCallMediaFailure({
          err: lastErr,
          callType: targetType,
          isSecureContext: isSecure,
          isInIframe
        });
        setMediaDiagnosis((prev) => prev || diag);
        setPermissionHelpOpen(Boolean(diag.shouldShowUnlockSteps));
        if (!options?.silent) {
          onShowToast(diag.toastMessage, 'error');
        }
        return;
      }

      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      rawStreamRef.current = stream;
      setLocalStreamState(stream);
      setIsMuted(stream.getAudioTracks().length === 0);
      const hasCam = stream.getVideoTracks().length > 0;
      if (hasCam) {
        setEffectiveCallType('video');
        setIsVideoEnabled(true);
      }

      startVoiceLevelAnalyser(stream);
      await attachLocalStreamToPeer(stream);
      sendMediaStateSignal({ videoEnabled: hasCam, audioEnabled: stream.getAudioTracks().length > 0 });

      const stillNeedsCamera = targetType === 'video' && camState !== 'granted';
      const stillNeedsMic = micState !== 'granted';
      if (stillNeedsCamera || stillNeedsMic) {
        setPermissionHelpOpen(Boolean(mediaDiagnosis?.shouldShowUnlockSteps));
        if (!options?.silent) {
          onShowToast(
            stillNeedsMic
              ? 'Camera is live, but Microphone needs access — tap Allow below or check mic hardware.'
              : 'Microphone is live — voice works now. Connect camera or allow camera access for video.',
            'info'
          );
        }
      } else {
        setPermissionHelpOpen(false);
        setMediaDiagnosis(null);
        if (!options?.silent) {
          onShowToast(
            hasCam ? 'Microphone & Camera allowed and live!' : 'Microphone allowed and live!',
            'success'
          );
        }
      }
    } finally {
      setRequestingPermissions(false);
    }
  };

  const handleCleanup = () => {
    calleeAcceptedRef.current = true;
    stopRingingSound(true);
    if (activeCall?.callId) {
      discardPrimedCallMediaStream(activeCall.callId);
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (negotiationRef.current) {
      negotiationRef.current.dispose();
      negotiationRef.current = null;
    }
    if (iceRecoveryRef.current) {
      iceRecoveryRef.current.dispose();
      iceRecoveryRef.current = null;
    }
    const mediaElements = [
      remoteAudioRef.current,
      mainVideoRef.current,
      pipVideoRef.current
    ].filter(Boolean) as HTMLMediaElement[];
    cleanupCall(pcRef.current, rawStreamRef.current, remoteVideoStreamRef.current, mediaElements);
    if (remoteAudioStreamRef.current) {
      remoteAudioStreamRef.current.getTracks().forEach((t) => {
        remoteAudioStreamRef.current?.removeTrack(t);
      });
    }
    rawStreamRef.current = null;
    pcRef.current = null;
    pendingSignalsRef.current = [];
  };

  // Process incoming WebRTC & call state signaling
  const dispatchNegotiationSignal = async (msg: CallSignalMessage) => {
    if (msg.type === 'description' && msg.description?.type === 'answer' && !activeCall?.isIncoming) {
      markConnectedSynchronously();
    }
    if (negotiationRef.current) {
      await negotiationRef.current.handleSignal(msg);
    } else {
      pendingSignalsRef.current.push(msg);
    }
  };

  const processSignal = async (sig: any) => {
    if (!sig || !activeCall || sig.callId !== activeCall.callId) return;
    if (sig.id && seenSigIdsRef.current.has(sig.id)) return;
    if (sig.id) seenSigIdsRef.current.add(sig.id);

    if (sig.type === 'call_accepted' && !activeCall.isIncoming) {
      markCalleeAcceptedSynchronously();
    } else if (sig.type === 'call_media_state') {
      if (typeof sig.videoEnabled === 'boolean') {
        setPeerVideoEnabled(sig.videoEnabled);
        if (sig.videoEnabled && effectiveCallTypeRef.current === 'voice') {
          setEffectiveCallType('video');
        }
      }
      if (typeof sig.audioEnabled === 'boolean') {
        setPeerAudioMuted(!sig.audioEnabled);
      }
      if (typeof sig.screenSharing === 'boolean') {
        setPeerScreenSharing(sig.screenSharing);
        if (sig.screenSharing && effectiveCallTypeRef.current === 'voice') {
          setEffectiveCallType('video');
        }
      }
    } else if (sig.type === 'call_webrtc_signal' && sig.signalMessage) {
      stopRingingSound(true);
      await dispatchNegotiationSignal(sig.signalMessage as CallSignalMessage);
    } else if (
      (sig.type === 'call_answer' ||
        sig.type === 'call_renegotiate_offer' ||
        sig.type === 'call_renegotiate_answer') &&
      sig.sdp
    ) {
      stopRingingSound(true);
      await dispatchNegotiationSignal({
        type: 'description',
        negotiationId: sig.negotiationId || `legacy_${activeCall.callId}`,
        description: {
          type: sig.type === 'call_renegotiate_offer' ? 'offer' : 'answer',
          sdp: sig.sdp?.sdp || sig.sdp
        }
      });
    } else if (sig.type === 'call_ice' && sig.candidate) {
      await dispatchNegotiationSignal({
        type: 'candidate',
        negotiationId: sig.negotiationId || `legacy_${activeCall.callId}`,
        candidate: sig.candidate
      });
    } else if (
      sig.type === 'call_ringing' &&
      !isCallRingtoneSuppressed(activeCall.callId) &&
      shouldPlayOutgoingRingtone({
        isIncoming: Boolean(activeCall.isIncoming),
        isConnected: hasConnectedRef.current,
        ended: endedLocallyRef.current || endedRemotelyRef.current,
        calleeAccepted: calleeAcceptedRef.current,
        ringtoneSuppressed: ringtoneSuppressedRef.current
      })
    ) {
      startRingingSound();
      setCallStatus(resolveOutgoingCallStatus({ ringingAck: true }));
    } else if (sig.type === 'call_ended') {
      endedRemotelyRef.current = true;
      calleeAcceptedRef.current = true;
      stopRingingSound(true);
      onShowToastRef.current('Call ended', 'info');
      handleCleanup();
      onEndCallRef.current();
    }
  };

  // Load & sync live in-call chat messages with the call peer
  useEffect(() => {
    if (!activeCall) return;
    let cancelled = false;
    api
      .getMessages(currentUser.uid, activeCall.targetUser.uid)
      .then((msgs) => {
        if (!cancelled && Array.isArray(msgs)) {
          setInCallMessages(msgs.slice(-40));
        }
      })
      .catch(() => {});

    const unsubMsg = realtime.subscribe((evt) => {
      if (cancelled || evt?.type !== 'message:new' || !evt.message) return;
      const m = evt.message as Message;
      const isThisChat =
        (m.senderId === currentUser.uid && m.receiverId === activeCall.targetUser.uid) ||
        (m.senderId === activeCall.targetUser.uid && m.receiverId === currentUser.uid);
      if (!isThisChat) return;
      setInCallMessages((prev) => {
        if (prev.some((x) => x.id === m.id)) return prev;
        return [...prev, m];
      });
      if (
        m.senderId === activeCall.targetUser.uid &&
        !(drawerOpenRef.current && drawerTabRef.current === 'messages')
      ) {
        setUnreadInCallCount((c) => c + 1);
      }
    });

    return () => {
      cancelled = true;
      unsubMsg();
    };
  }, [activeCall?.callId, activeCall?.targetUser.uid, currentUser.uid]);

  useEffect(() => {
    if (drawerOpen && drawerTab === 'messages') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [inCallMessages.length, drawerOpen, drawerTab]);

  // Real-time WebSocket signaling + monotonic seq HTTP polling backup
  useEffect(() => {
    if (!activeCall) return;

    let sinceSeq = 0;
    let cancelled = false;

    const unsubscribe = realtime.subscribe((evt) => {
      if (cancelled || evt?.type !== 'call:signal' || !evt.signal) return;
      const sig = evt.signal;
      if (sig.callId === activeCall.callId && typeof sig.seq === 'number') {
        sinceSeq = Math.max(sinceSeq, sig.seq);
      }
      processSignal(sig);
    });

    const pollNow = async () => {
      if (cancelled) return;
      try {
        const { signals, latestSeq } = await api.pollCallSignals(currentUser.uid, {
          sinceSeq,
          callId: activeCall.callId
        });
        for (const sig of signals) {
          if (typeof sig.seq === 'number') {
            sinceSeq = Math.max(sinceSeq, sig.seq);
          }
          await processSignal(sig);
        }
        if (latestSeq > sinceSeq && signals.length === 0) {
          sinceSeq = latestSeq;
        }
      } catch {}
    };

    pollNow();
    const interval = setInterval(pollNow, 450);

    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(interval);
    };
  }, [activeCall?.callId, currentUser.uid]);

  // Live Permissions API watcher
  useEffect(() => {
    if (!activeCall || typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let cancelled = false;
    const listeners: Array<{ status: PermissionStatus; fn: () => void }> = [];

    const watchPermission = async (name: 'microphone' | 'camera') => {
      try {
        const status = await navigator.permissions.query({ name: name as PermissionName });
        if (cancelled) return;
        const onChange = () => {
          if (cancelled || status.state !== 'granted') return;
          const needsMicUpgrade = name === 'microphone' && micPermStateRef.current !== 'granted';
          const needsCamUpgrade =
            name === 'camera' && effectiveCallTypeRef.current === 'video' && camPermStateRef.current !== 'granted';
          if (needsMicUpgrade || needsCamUpgrade) {
            handleRequestAllowPermissions({ silent: true });
          }
        };
        status.onchange = onChange;
        listeners.push({ status, fn: onChange });
      } catch {}
    };

    watchPermission('microphone');
    if (effectiveCallType === 'video') {
      watchPermission('camera');
    }

    return () => {
      cancelled = true;
      for (const item of listeners) {
        if (item.status.onchange === item.fn) {
          item.status.onchange = null;
        }
      }
    };
  }, [activeCall?.callId, effectiveCallType]);

  // Call duration timer
  useEffect(() => {
    if (!hasConnected) return;
    calleeAcceptedRef.current = true;
    stopRingingSound(true);
    const timer = setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [hasConnected]);

  // WebRTC PeerConnection Setup (TURN + Perfect Negotiation + ICE Recovery + Track Reconciliation)
  useEffect(() => {
    if (!activeCall) return;
    endedRemotelyRef.current = false;
    endedLocallyRef.current = false;
    calleeAcceptedRef.current = Boolean(activeCall.isIncoming);
    ringtoneSuppressedRef.current = Boolean(activeCall.isIncoming);
    inviteSentRef.current = Boolean(activeCall.isIncoming);
    hasConnectedRef.current = false;
    setHasConnected(false);
    setCallSeconds(0);
    setIceConnectionState('new');
    setRecoveryExhausted(false);
    setRemoteStats(null);
    setEffectiveCallType(activeCall.type);
    setIsVideoEnabled(activeCall.type === 'video');
    setPeerVideoEnabled(activeCall.type === 'video');
    setPeerAudioMuted(false);
    setPeerScreenSharing(false);
    setIsScreenSharing(false);
    setIsSwappedView(false);
    setIsMinimized(false);
    setRemoteHasVideoTrack(false);
    setRemoteTrackMuted(true);
    setRemoteTrackReadyState('live');
    setRemoteVideoDims({ width: 0, height: 0 });
    setCallStatus(activeCall.isIncoming ? 'Answering call...' : 'Calling...');
    seenSigIdsRef.current.clear();
    pendingSignalsRef.current = [];
    setMicPermissionState('checking');
    setCamPermissionState(activeCall.type === 'video' ? 'checking' : 'granted');
    setPermissionHelpOpen(false);
    setPermissionMessage('');
    setMediaDiagnosis(null);

    let cancelled = false;

    const setupCall = async () => {
      try {
        const [{ stream: rawStream }, turnServers] = await Promise.all([
          acquireMediaWithFallback(activeCall.type),
          api.getCallTurnCredentials(currentUser.uid)
        ]);
        if (cancelled) {
          rawStream?.getTracks().forEach((t) => t.stop());
          return;
        }
        turnServersRef.current = turnServers;
        const relayAvailable = hasTurnRelayServer(turnServers);
        setHasTurnRelay(relayAvailable);
        setUsingRelayPolicy(false);

        rawStreamRef.current = rawStream;
        setLocalStreamState(rawStream);

        if (rawStream && rawStream.getAudioTracks().length > 0) {
          startVoiceLevelAnalyser(rawStream);
        }

        const pc = new RTCPeerConnection(createCallPeerConnectionConfiguration(turnServers));
        pcRef.current = pc;

        const inboundAudioStream = new MediaStream();
        const inboundVideoStream = new MediaStream();
        remoteAudioStreamRef.current = inboundAudioStream;
        remoteVideoStreamRef.current = inboundVideoStream;
        setRemoteAudioStreamState(inboundAudioStream);
        setRemoteVideoStreamState(inboundVideoStream);

        const integrateRemoteTrack = (track: MediaStreamTrack) => {
          const targetStream = track.kind === 'video' ? inboundVideoStream : inboundAudioStream;
          const activeReceiverTrackIds = new Set(
            pc.getReceivers()
              .map((r) => r.track?.id)
              .filter(Boolean)
          );
          const replaceTrackIds = targetStream
            .getTracks()
            .filter(
              (existing) =>
                existing.kind === track.kind &&
                existing.id !== track.id &&
                !activeReceiverTrackIds.has(existing.id)
            )
            .map((existing) => existing.id);

          const plan = planInboundTrackUpdate(targetStream.getTracks(), track, replaceTrackIds);

          for (const deadId of plan.removeTrackIds) {
            const oldTrack = targetStream.getTracks().find((x) => x.id === deadId);
            if (oldTrack) {
              targetStream.removeTrack(oldTrack);
            }
          }
          if (plan.shouldAdd) {
            targetStream.addTrack(track);
          }

          if (track.kind === 'video') {
            setRemoteHasVideoTrack(true);
            setRemoteTrackMuted(Boolean(track.muted));
            setRemoteTrackReadyState(track.readyState);
            setPeerVideoEnabled(true);
            if (effectiveCallTypeRef.current === 'voice') {
              setEffectiveCallType('video');
            }

            track.onunmute = () => {
              if (cancelled) return;
              setRemoteTrackMuted(false);
              setRemoteTrackReadyState(track.readyState);
              setRemoteVideoVersion((v) => v + 1);
            };
            track.onmute = () => {
              if (cancelled) return;
              setRemoteTrackMuted(true);
            };
            track.onended = () => {
              if (cancelled) return;
              setRemoteTrackReadyState('ended');
              setRemoteVideoVersion((v) => v + 1);
            };
            setRemoteVideoVersion((v) => v + 1);
          } else {
            track.onunmute = () => {
              if (cancelled) return;
              setRemoteVideoVersion((v) => v + 1);
            };
          }
        };

        pc.ontrack = (event) => {
          const primaryTrack = event.track;
          if (primaryTrack) {
            integrateRemoteTrack(primaryTrack);
          }
          if (event.streams && event.streams[0]) {
            for (const sTrack of event.streams[0].getTracks()) {
              if (!primaryTrack || sTrack.kind === primaryTrack.kind || sTrack.id !== primaryTrack.id) {
                integrateRemoteTrack(sTrack);
              }
            }
          }

          if (primaryTrack?.kind === 'audio' && event.receiver && 'jitterBufferTarget' in event.receiver) {
            try {
              (event.receiver as any).jitterBufferTarget = 40;
            } catch {}
          }

          if (remoteAudioRef.current && inboundAudioStream.getAudioTracks().length > 0) {
            if (remoteAudioRef.current.srcObject !== inboundAudioStream) {
              remoteAudioRef.current.srcObject = inboundAudioStream;
            }
            remoteAudioRef.current.muted = !isSpeakerOn;
            remoteAudioRef.current.volume = isSpeakerOn ? speakerVolume : 0;
            remoteAudioRef.current.play().catch(() => setAutoplayBlocked(true));
          }

          if (activeCall.isIncoming || pc.currentRemoteDescription) {
            markConnectedSynchronously();
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setRecoveryExhausted(false);
            markConnectedSynchronously();
            setRemoteVideoVersion((v) => v + 1);
          }
        };

        const refreshIceConfigForAttempt = async (attempt: number) => {
          if (cancelled || pc.connectionState === 'closed' || pc.signalingState === 'closed') return;
          try {
            const freshServers = await api.getCallTurnCredentials(currentUser.uid);
            if (cancelled || pcRef.current !== pc) return;
            if (freshServers.length > 0) {
              turnServersRef.current = freshServers;
            }
            const relayReady = hasTurnRelayServer(turnServersRef.current);
            setHasTurnRelay(relayReady);
            const nextPolicy = resolveCrossIspTransportPolicy(relayReady, attempt);
            setUsingRelayPolicy(nextPolicy === 'relay');
            if (typeof pc.setConfiguration === 'function') {
              pc.setConfiguration(
                createCallPeerConnectionConfiguration(turnServersRef.current, {
                  iceTransportPolicy: nextPolicy
                })
              );
            }
          } catch {}
        };

        const recovery = setupIceRecovery(pc, {
          maxRestartAttempts: 3,
          disconnectedGraceMs: 4000,
          checkingTimeoutMs: 12000,
          restartCooldownMs: 5000,
          onBeforeRestart: async (attempt) => {
            if (cancelled) return;
            setCallStatus(
              hasTurnRelayServer(turnServersRef.current)
                ? 'Routing via relay...'
                : 'Reconnecting...'
            );
            await refreshIceConfigForAttempt(attempt);
          },
          onStateChange: (state) => {
            if (cancelled) return;
            setIceConnectionState(state);
            if (state === 'connected' || state === 'completed') {
              setRecoveryExhausted(false);
              markConnectedSynchronously();
              setRemoteVideoVersion((v) => v + 1);
              if (remoteAudioRef.current && remoteAudioRef.current.paused) {
                remoteAudioRef.current.play().catch(() => {});
              }
            }
          },
          onRecoveryExhausted: () => {
            if (cancelled) return;
            setRecoveryExhausted(true);
            setCallStatus('Reconnecting...');
          },
          onError: () => {}
        });
        iceRecoveryRef.current = recovery;

        const sendNegotiationSignal = async (message: CallSignalMessage) => {
          if (cancelled || endedLocallyRef.current || endedRemotelyRef.current) return;

          if (
            !activeCall.isIncoming &&
            !inviteSentRef.current &&
            message.type === 'description' &&
            message.description.type === 'offer'
          ) {
            inviteSentRef.current = true;
            const inviteRes = await api.sendCallSignal({
              callId: activeCall.callId,
              type: 'call_invite',
              callerId: currentUser.uid,
              callerName: currentUser.fullName,
              callerUsername: currentUser.username,
              callerAvatar: currentUser.avatar,
              receiverId: activeCall.targetUser.uid,
              callType: activeCall.type,
              negotiationId: message.negotiationId,
              signalMessage: message,
              sdp: message.description
            });

            if (
              !cancelled &&
              !isCallRingtoneSuppressed(activeCall.callId) &&
              shouldPlayOutgoingRingtone({
                isIncoming: false,
                isConnected: hasConnectedRef.current,
                ended: endedLocallyRef.current || endedRemotelyRef.current,
                calleeAccepted: calleeAcceptedRef.current,
                ringtoneSuppressed: ringtoneSuppressedRef.current
              })
            ) {
              if (inviteRes?.calleeOnline) {
                startRingingSound();
                setCallStatus(resolveOutgoingCallStatus({ calleeOnline: true }));
              } else {
                setCallStatus(resolveOutgoingCallStatus({ calleeOnline: false }));
              }
            }
            return;
          }

          await api.sendCallSignal({
            callId: activeCall.callId,
            type: 'call_webrtc_signal',
            receiverId: activeCall.targetUser.uid,
            senderId: currentUser.uid,
            negotiationId: message.negotiationId,
            signalMessage: message
          });
        };

        const polite = isPolitePeer(currentUser.uid, activeCall.targetUser.uid);
        const negotiation = createPerfectNegotiationController(pc, polite, sendNegotiationSignal, {
          onError: () => {},
          onRemoteOfferApplied: (peerConn) => {
            if (effectiveCallTypeRef.current === 'video') {
              ensureBidirectionalVideoTransceiver(peerConn);
            }
          }
        });
        negotiationRef.current = negotiation;

        if (rawStream && rawStream.getTracks().length > 0) {
          rawStream.getTracks().forEach((track) => {
            const sender = pc.addTrack(track, rawStream);
            if (track.kind === 'audio' && sender?.getParameters && sender?.setParameters) {
              try {
                const params = sender.getParameters();
                if (!params.encodings || params.encodings.length === 0) {
                  params.encodings = [{}];
                }
                params.encodings[0].maxBitrate = 64000;
                (params.encodings[0] as any).networkPriority = 'high';
                sender.setParameters(params).catch(() => {});
              } catch {}
            }
          });
          if (rawStream.getAudioTracks().length === 0) {
            pc.addTransceiver('audio', { direction: resolveBidirectionalTransceiverDirection() });
          }
          if (!activeCall.isIncoming && activeCall.type === 'video' && rawStream.getVideoTracks().length === 0) {
            ensureBidirectionalVideoTransceiver(pc);
          }
        } else {
          pc.addTransceiver('audio', { direction: resolveBidirectionalTransceiverDirection() });
          if (!activeCall.isIncoming && activeCall.type === 'video') {
            ensureBidirectionalVideoTransceiver(pc);
          }
        }

        if (activeCall.isIncoming) {
          calleeAcceptedRef.current = true;
          stopRingingSound(true);
          setCallStatus('Connecting...');
          if (activeCall.incomingSdp) {
            await negotiation.handleSignal({
              type: 'description',
              negotiationId: activeCall.incomingNegotiationId || `invite_${activeCall.callId}`,
              description: {
                type: activeCall.incomingSdp.type || 'offer',
                sdp: activeCall.incomingSdp.sdp || activeCall.incomingSdp
              }
            });
            markConnectedSynchronously();
          }
        } else {
          setCallStatus(
            resolveOutgoingCallStatus({
              connected: hasConnectedRef.current,
              calleeAccepted: calleeAcceptedRef.current,
              calleeOnline: false
            })
          );
        }

        // Flush any signaling messages that arrived while TURN/media initialization was in flight
        if (pendingSignalsRef.current.length > 0) {
          const queued = [...pendingSignalsRef.current];
          pendingSignalsRef.current = [];
          for (const queuedMsg of queued) {
            await negotiation.handleSignal(queuedMsg);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          stopRingingSound(true);
          onShowToastRef.current('Could not start call: ' + (err?.message || 'Connection error'), 'error');
          onEndCallRef.current();
        }
      }
    };

    setupCall();

    return () => {
      cancelled = true;
      stopRingingSound(true);
      if (!endedRemotelyRef.current && !endedLocallyRef.current && activeCall) {
        api
          .sendCallSignal({
            callId: activeCall.callId,
            type: 'call_ended',
            receiverId: activeCall.targetUser.uid,
            senderId: currentUser.uid,
            durationSeconds: hasConnectedRef.current ? callSecondsRef.current : 0
          })
          .catch(() => {});
      }
      handleCleanup();
    };
  }, [activeCall?.callId, currentUser.uid]);

  // Ensure peer receives call_ended beacon and media tracks stop on tab close / pagehide
  useEffect(() => {
    if (!activeCall) return;
    const handlePageExit = () => {
      if (endedLocallyRef.current || endedRemotelyRef.current) return;
      api.sendCallEndedBeacon({
        callId: activeCall.callId,
        receiverId: activeCall.targetUser.uid,
        senderId: currentUser.uid,
        durationSeconds: hasConnectedRef.current ? callSecondsRef.current : 0
      });
      rawStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
    window.addEventListener('beforeunload', handlePageExit);
    window.addEventListener('pagehide', handlePageExit);
    return () => {
      window.removeEventListener('beforeunload', handlePageExit);
      window.removeEventListener('pagehide', handlePageExit);
    };
  }, [activeCall?.callId, activeCall?.targetUser.uid, currentUser.uid]);

  // Poll live WebRTC diagnostics & remote video stats during active calls
  useEffect(() => {
    if (!activeCall || !hasConnected) {
      setRemoteStats(null);
      setDiagnostics(null);
      prevDiagSampleRef.current = null;
      return;
    }
    let cancelled = false;
    const pollStats = async () => {
      const pc = pcRef.current;
      if (cancelled || !pc || pc.signalingState === 'closed') return;
      try {
        const [stats, diag] = await Promise.all([
          effectiveCallType === 'video' ? getRemoteVideoStats(pc) : Promise.resolve(null),
          getCallDiagnostics(pc, prevDiagSampleRef.current)
        ]);
        if (cancelled) return;
        prevDiagSampleRef.current = {
          bytesReceived: diag.bytesReceived,
          sampledAt: diag.sampledAt
        };
        setDiagnostics(diag);
        if (effectiveCallType === 'video') {
          setRemoteStats(stats);
          if (stats && stats.width > 0 && stats.height > 0) {
            setRemoteVideoDims((prev) =>
              prev.width === 0 || prev.height === 0
                ? { width: stats.width, height: stats.height }
                : prev
            );
          }
        }
      } catch {}
    };
    void pollStats();
    const timer = setInterval(() => void pollStats(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeCall?.callId, hasConnected, effectiveCallType]);

  const handleEnd = async () => {
    endedLocallyRef.current = true;
    calleeAcceptedRef.current = true;
    stopRingingSound(true);
    if (activeCall) {
      await api
        .sendCallSignal({
          callId: activeCall.callId,
          type: 'call_ended',
          receiverId: activeCall.targetUser.uid,
          senderId: currentUser.uid,
          durationSeconds: hasConnectedRef.current ? callSecondsRef.current : 0
        })
        .catch(() => {});
    }
    handleCleanup();
    onEndCall();
  };

  const toggleMute = () => {
    const rawAudio = rawStreamRef.current?.getAudioTracks()[0];
    if (!rawAudio) {
      handleRequestAllowPermissions();
      return;
    }
    const nextState = !isMuted;
    rawAudio.enabled = !nextState;
    setIsMuted(nextState);
    sendMediaStateSignal({ audioEnabled: !nextState });
    onShowToast(nextState ? 'Microphone muted' : 'Microphone unmuted', 'info');
  };

  const toggleSpeaker = () => {
    const nextSpeaker = !isSpeakerOn;
    setIsSpeakerOn(nextSpeaker);
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = !nextSpeaker;
      remoteAudioRef.current.volume = nextSpeaker ? speakerVolume : 0;
    }
    onShowToast(nextSpeaker ? 'Speaker audio on' : 'Speaker muted', 'info');
  };

  const toggleVideo = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }
    const videoTrack = rawStreamRef.current?.getVideoTracks()[0];
    if (videoTrack) {
      const nextEnabled = !videoTrack.enabled;
      videoTrack.enabled = nextEnabled;
      setIsVideoEnabled(nextEnabled);
      sendMediaStateSignal({ videoEnabled: nextEnabled });
      onShowToast(nextEnabled ? 'Camera turned on' : 'Camera turned off', 'info');
    } else {
      await handleRequestAllowPermissions({ forceVideo: true });
    }
  };

  const handleFlipCamera = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing = toggleCameraFacingMode(facingMode);
    try {
      const pc = pcRef.current;
      const baseStream = rawStreamRef.current;
      if (pc && baseStream) {
        await switchCameraTrack(pc, baseStream, nextFacing);
        const refreshedStream = new MediaStream(baseStream.getTracks());
        rawStreamRef.current = refreshedStream;
        setLocalStreamState(refreshedStream);
      } else {
        const camStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        const newVideoTrack = camStream.getVideoTracks()[0];
        if (!newVideoTrack) {
          camStream.getTracks().forEach((t) => t.stop());
          onShowToast('Only one camera available on this device', 'info');
          return;
        }
        const oldTracks = rawStreamRef.current?.getVideoTracks() || [];
        const currentAudio = rawStreamRef.current?.getAudioTracks() || [];
        const updatedStream = new MediaStream([...currentAudio, newVideoTrack]);
        oldTracks.forEach((t) => t.stop());
        rawStreamRef.current = updatedStream;
        setLocalStreamState(updatedStream);
      }
      setFacingMode(nextFacing);
      setIsVideoEnabled(true);
      setEffectiveCallType('video');
      sendMediaStateSignal({ videoEnabled: true, screenSharing: false });
      onShowToast(nextFacing === 'environment' ? 'Rear camera active' : 'Front camera active', 'info');
    } catch {
      onShowToast('Unable to switch camera on this device', 'info');
    }
  };

  const stopScreenShare = async () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setIsScreenSharing(false);
    const camTrack = rawStreamRef.current?.getVideoTracks()[0];
    if (camTrack && rawStreamRef.current) {
      setLocalStreamState(rawStreamRef.current);
      setIsVideoEnabled(camTrack.enabled);
      await attachLocalStreamToPeer(rawStreamRef.current);
      sendMediaStateSignal({ screenSharing: false, videoEnabled: camTrack.enabled });
    } else {
      sendMediaStateSignal({ screenSharing: false, videoEnabled: false });
    }
  };

  const handleToggleScreenShare = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
      onShowToast('Screen sharing stopped', 'info');
      return;
    }
    if (!supportsScreenShare) {
      onShowToast('Screen sharing is not supported in this browser', 'info');
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStreamRef.current = displayStream;
      setIsScreenSharing(true);
      setEffectiveCallType('video');
      setIsVideoEnabled(true);

      const audioTracks = rawStreamRef.current?.getAudioTracks() || [];
      const outgoingStream = new MediaStream([...audioTracks, screenTrack]);
      setLocalStreamState(outgoingStream);
      await attachLocalStreamToPeer(outgoingStream);
      sendMediaStateSignal({ screenSharing: true, videoEnabled: true });

      screenTrack.onended = () => {
        stopScreenShare();
      };
      onShowToast('Sharing screen live', 'success');
    } catch {
      // User cancelled screen picker
    }
  };

  const toggleNoiseIsolation = async () => {
    const nextVal = !isNoiseIsolationActive;
    const rawAudio = rawStreamRef.current?.getAudioTracks()[0];
    if (rawAudio?.applyConstraints) {
      try {
        await rawAudio.applyConstraints({
          noiseSuppression: nextVal,
          echoCancellation: true,
          autoGainControl: nextVal
        });
      } catch {}
    }
    setIsNoiseIsolationActive(nextVal);
    onShowToast(
      nextVal ? 'Noise Shield enabled' : 'Noise Shield off',
      nextVal ? 'success' : 'info'
    );
  };

  const resumeRemoteMedia = () => {
    setAutoplayBlocked(false);
    if (mainVideoRef.current && mainVideoRef.current.srcObject) {
      mainVideoRef.current.play().catch(() => {});
    }
    if (pipVideoRef.current && pipVideoRef.current.srcObject) {
      pipVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = !isSpeakerOn;
      remoteAudioRef.current.volume = isSpeakerOn ? speakerVolume : 0;
      remoteAudioRef.current.play().catch(() => {});
    }
  };

  const handleManualReconnect = async () => {
    const pc = pcRef.current;
    if (!pc || pc.signalingState === 'closed') return;
    try {
      setRecoveryExhausted(false);
      setCallStatus('Reconnecting...');
      const freshServers = await api.getCallTurnCredentials(currentUser.uid);
      if (freshServers.length > 0) {
        turnServersRef.current = freshServers;
      }
      const relayReady = hasTurnRelayServer(turnServersRef.current);
      setHasTurnRelay(relayReady);
      const nextPolicy = resolveCrossIspTransportPolicy(relayReady, 1);
      setUsingRelayPolicy(nextPolicy === 'relay');
      if (typeof pc.setConfiguration === 'function' && pc.connectionState !== 'closed') {
        pc.setConfiguration(
          createCallPeerConnectionConfiguration(turnServersRef.current, {
            iceTransportPolicy: nextPolicy
          })
        );
      }
      pc.restartIce();
      onShowToast(
        relayReady ? 'Reconnecting via cross-network relay...' : 'Reconnecting call...',
        'info'
      );
    } catch {}
  };

  const handleSendInCallMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCall || sendingChat) return;
    const clean = chatDraft.trim();
    if (!clean) return;
    setSendingChat(true);
    try {
      const saved = await api.sendMessage({
        senderId: currentUser.uid,
        receiverId: activeCall.targetUser.uid,
        text: clean,
        messageType: 'text'
      });
      setChatDraft('');
      setInCallMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
    } catch (err: any) {
      onShowToast(err?.message || 'Could not send message', 'error');
    } finally {
      setSendingChat(false);
    }
  };

  const presetInfo = useMemo(() => getCallVideoPresetFilter(videoPreset), [videoPreset]);

  const remoteDisplayState = computeRemoteVideoDisplayState({
    callType: effectiveCallType,
    hasRemoteVideoTrack: remoteHasVideoTrack,
    trackReadyState: remoteTrackReadyState,
    trackMuted: remoteTrackMuted,
    videoWidth: remoteVideoDims.width,
    videoHeight: remoteVideoDims.height,
    isConnected: hasConnected,
    remoteCameraEnabled: peerVideoEnabled
  });

  if (!activeCall) return null;

  const formattedClock = formatCallClockDuration(callSeconds);
  const needsPermissionRecovery =
    micPermissionState === 'denied' ||
    micPermissionState === 'unavailable' ||
    (effectiveCallType === 'video' && (camPermissionState === 'denied' || camPermissionState === 'unavailable'));

  const showVideoStage = effectiveCallType === 'video' || remoteDisplayState === 'live' || isScreenSharing;
  const mainIsLocal = isSwappedView;
  const localVideoAvailable = Boolean(localStreamState && localStreamState.getVideoTracks().length > 0 && isVideoEnabled);

  return (
    <>
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {isMinimized ? (
        <div
          data-testid="call-minimized-bar"
          className="fixed top-3 right-3 z-50 flex items-center gap-3 rounded-2xl bg-[#0e1420]/95 backdrop-blur-xl border border-white/15 px-3 py-2 shadow-2xl text-white max-w-[calc(100vw-24px)]"
        >
          <button
            type="button"
            onClick={() => setIsMinimized(false)}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
            aria-label="Expand active call"
          >
            <img
              src={activeCall.targetUser.avatar}
              alt={activeCall.targetUser.fullName}
              className="w-9 h-9 rounded-full object-cover ring-2 ring-emerald-400/60 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate max-w-[130px]">{activeCall.targetUser.fullName}</p>
              <p className="text-[11px] text-emerald-300 font-mono tabular-nums">
                {hasConnected ? formattedClock : callStatus}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs transition-colors cursor-pointer ${
              isMuted ? 'bg-rose-500/25 text-rose-300' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            <i className={`fa-solid ${isMuted ? 'fa-microphone-slash' : 'fa-microphone'}`}></i>
          </button>

          <button
            type="button"
            onClick={() => setIsMinimized(false)}
            aria-label="Expand call studio"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-xs text-white cursor-pointer"
          >
            <i className="fa-solid fa-up-right-and-down-left-from-center"></i>
          </button>

          <button
            type="button"
            onClick={handleEnd}
            aria-label="End call"
            className="w-9 h-9 rounded-xl bg-rose-600 hover:bg-rose-500 flex items-center justify-center text-xs text-white cursor-pointer"
          >
            <i className="fa-solid fa-phone-slash"></i>
          </button>
        </div>
      ) : (
        <div
          data-testid="call-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`${effectiveCallType === 'video' ? 'Video' : 'Voice'} call with ${activeCall.targetUser.fullName}`}
          className="fixed inset-0 z-50 h-[100dvh] w-full bg-[#090d16] text-white flex flex-col md:flex-row overflow-hidden select-none"
        >
          {/* Main Video / Voice Stage */}
          <div className="relative flex-1 flex flex-col h-full min-w-0 overflow-hidden bg-[#0a0f1a]">
            {/* Top Scrim Header */}
            <header className="relative z-30 flex items-center justify-between gap-3 px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3 md:px-6 md:py-4 bg-gradient-to-b from-black/75 via-black/40 to-transparent">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setIsMinimized(true)}
                  aria-label="Minimize call"
                  className="min-w-[44px] min-h-[44px] rounded-2xl bg-white/10 hover:bg-white/18 backdrop-blur-md border border-white/10 flex items-center justify-center text-white transition-colors cursor-pointer shrink-0"
                  title="Minimize Call"
                >
                  <i className="fa-solid fa-chevron-down text-sm"></i>
                </button>

                <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 overflow-hidden shrink-0 hidden sm:flex items-center justify-center">
                  <img
                    src={showVideoStage ? activeCall.targetUser.avatar : resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallbackTried) {
                        img.dataset.fallbackTried = '1';
                        img.src = NOVA_LOGO_FALLBACK_SVG;
                      }
                    }}
                    alt={activeCall.targetUser.fullName}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-bold font-display text-white truncate leading-tight">
                    {activeCall.targetUser.fullName}
                  </h2>
                  <div
                    data-testid="call-status-pill"
                    className="flex items-center gap-1.5 text-xs text-slate-300/90 mt-0.5 truncate"
                  >
                    <i className="fa-solid fa-lock text-[10px] text-emerald-400"></i>
                    <span className="truncate">End-to-end encrypted</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-white font-medium">
                      {hasConnected ? formattedClock : callStatus}
                    </span>
                    {peerAudioMuted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-300 whitespace-nowrap">Muted</span>
                      </>
                    )}
                    {peerScreenSharing && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-sky-300 whitespace-nowrap">Presenting</span>
                      </>
                    )}
                    {hasConnected && diagnostics && diagnostics.networkQuality !== 'unknown' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          data-testid="call-quality-badge"
                          onClick={() => {
                            setDrawerTab('diagnostics');
                            setDrawerOpen(true);
                          }}
                          className={`inline-flex items-center gap-1 whitespace-nowrap cursor-pointer hover:underline ${
                            diagnostics.networkQuality === 'good'
                              ? 'text-emerald-300'
                              : diagnostics.networkQuality === 'fair'
                              ? 'text-amber-300'
                              : 'text-rose-300'
                          }`}
                          title="Open live call diagnostics"
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              diagnostics.networkQuality === 'good'
                                ? 'bg-emerald-400'
                                : diagnostics.networkQuality === 'fair'
                                ? 'bg-amber-400'
                                : 'bg-rose-400'
                            }`}
                          />
                          <span>
                            {diagnostics.networkQuality === 'good'
                              ? 'Good'
                              : diagnostics.networkQuality === 'fair'
                              ? 'Fair'
                              : 'Poor'}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Quick Actions (Mobile vertical stack option or clean top-right bar) */}
              <div className="flex items-center gap-2 shrink-0">
                {showVideoStage && (
                  <button
                    type="button"
                    onClick={handleFlipCamera}
                    aria-label="Flip camera"
                    title="Flip Camera"
                    className="min-w-[44px] min-h-[44px] rounded-2xl bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-camera-rotate text-sm"></i>
                  </button>
                )}

                {supportsScreenShare && (
                  <button
                    type="button"
                    onClick={handleToggleScreenShare}
                    aria-label={isScreenSharing ? 'Stop screen share' : 'Share screen'}
                    title={isScreenSharing ? 'Stop Screen Share' : 'Share Screen'}
                    className={`hidden sm:flex min-w-[44px] min-h-[44px] rounded-2xl backdrop-blur-md border items-center justify-center transition-colors cursor-pointer ${
                      isScreenSharing
                        ? 'bg-sky-500 border-sky-400 text-white'
                        : 'bg-white/10 hover:bg-white/20 border-white/10 text-white'
                    }`}
                  >
                    <i className="fa-solid fa-display text-sm"></i>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="call-chat-toggle-btn"
                  onClick={() => {
                    if (drawerOpen && drawerTab === 'messages') {
                      setDrawerOpen(false);
                    } else {
                      setDrawerTab('messages');
                      setDrawerOpen(true);
                      setUnreadInCallCount(0);
                    }
                  }}
                  aria-label="Toggle in-call messages"
                  title="In-Call Messages"
                  className={`relative min-w-[44px] min-h-[44px] rounded-2xl backdrop-blur-md border flex items-center justify-center transition-colors cursor-pointer ${
                    drawerOpen && drawerTab === 'messages'
                      ? 'bg-indigo-600 border-indigo-400 text-white'
                      : 'bg-white/10 hover:bg-white/20 border-white/10 text-white'
                  }`}
                >
                  <i className="fa-solid fa-comment-dots text-sm"></i>
                  {unreadInCallCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadInCallCount}
                    </span>
                  )}
                </button>
              </div>
            </header>

            {/* Permission Recovery Banner (Only when mic/camera blocked or unavailable) */}
            {needsPermissionRecovery && (
              <div className="relative z-30 mx-4 md:mx-6 mt-1">
                <div
                  data-testid="call-permission-recovery-card"
                  className="max-w-lg mx-auto p-3 rounded-2xl bg-amber-500/15 backdrop-blur-xl border border-amber-400/35 text-left space-y-2.5 shadow-xl"
                >
                  <div className="flex items-start gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                      <i className={`fa-solid ${effectiveCallType === 'video' && micPermissionState === 'granted' ? 'fa-video' : 'fa-microphone-lines'}`}></i>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-amber-200 leading-tight">
                        {mediaDiagnosis?.headline ||
                          (micPermissionState !== 'granted'
                            ? 'Microphone Permission Needed'
                            : 'Camera Permission Needed')}
                      </p>
                      <p className="text-[11px] text-amber-100/85 mt-0.5 leading-snug">
                        {permissionMessage || mediaDiagnosis?.detail || 'Tap Allow below so your voice and video can connect live.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="call-allow-permission-btn"
                      disabled={requestingPermissions}
                      onClick={() => handleRequestAllowPermissions()}
                      className="flex-1 min-w-[140px] min-h-[40px] py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-colors"
                    >
                      <i className={`fa-solid ${requestingPermissions ? 'fa-spinner fa-spin' : 'fa-circle-check'}`}></i>
                      <span>
                        {requestingPermissions
                          ? 'Requesting...'
                          : effectiveCallType === 'video'
                          ? 'Allow Mic & Camera'
                          : 'Allow Microphone'}
                      </span>
                    </button>

                    {(mediaDiagnosis?.canTryVoiceOnly || (effectiveCallType === 'video' && micPermissionState === 'granted')) && (
                      <button
                        type="button"
                        data-testid="call-switch-voice-btn"
                        onClick={() => {
                          setEffectiveCallType('voice');
                          setIsVideoEnabled(false);
                          setCamPermissionState('granted');
                          if (rawStreamRef.current) {
                            sendMediaStateSignal({
                              videoEnabled: false,
                              audioEnabled: rawStreamRef.current.getAudioTracks().length > 0
                            });
                          } else {
                            void handleRequestAllowPermissions({ forceVideo: false });
                          }
                        }}
                        className="min-h-[40px] py-2 px-3 rounded-xl bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 text-sky-100 text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        Switch to Voice Call
                      </button>
                    )}

                    {mediaDiagnosis?.shouldShowOpenTab && typeof window !== 'undefined' && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="call-open-full-tab-link"
                        className="min-h-[40px] py-2 px-3 rounded-xl bg-purple-500/25 hover:bg-purple-500/35 border border-purple-400/40 text-purple-100 text-[11px] font-bold flex items-center gap-1.5 transition-colors"
                      >
                        <i className="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                        <span>Open in Full Tab</span>
                      </a>
                    )}

                    <button
                      type="button"
                      data-testid="call-permission-help-btn"
                      onClick={() => setPermissionHelpOpen((v) => !v)}
                      className="min-h-[40px] py-2 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-amber-100 text-[11px] font-semibold cursor-pointer transition-colors"
                    >
                      {permissionHelpOpen ? 'Hide Guide' : 'Unlock Steps'}
                    </button>
                  </div>

                  {permissionHelpOpen && (
                    <div
                      data-testid="call-permission-help-guide"
                      className="p-2.5 rounded-xl bg-black/55 border border-white/10 text-[11px] text-zinc-200 space-y-1 leading-snug"
                    >
                      <p>1. Tap the <b>Lock / Tune</b> icon left of the browser URL bar.</p>
                      <p>2. Open <b>Permissions</b> and set <b>{effectiveCallType === 'video' ? 'Microphone & Camera' : 'Microphone'}</b> to <b>Allow</b>.</p>
                      <p>3. If embedded inside a preview window, tap <b>Open in Full Tab</b> or tap <b>{effectiveCallType === 'video' ? 'Allow Mic & Camera' : 'Allow Microphone'}</b>.</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ICE Recovery Exhausted Reconnect Prompt */}
            {recoveryExhausted && (
              <div className="relative z-30 mx-4 md:mx-6 mt-2">
                <div
                  data-testid="call-recovery-banner"
                  role="alert"
                  className="max-w-xl mx-auto p-3.5 rounded-2xl bg-rose-500/20 backdrop-blur-xl border border-rose-400/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-rose-100">Connection interrupted</p>
                    <p className="text-[11px] text-rose-100/85 mt-0.5 leading-snug">
                      Unable to establish a reliable connection. Please check your network or try again later.
                    </p>
                    {!hasTurnRelay && (
                      <p className="text-[10px] text-amber-200/90 mt-1 leading-snug">
                        Cross-ISP calls (e.g. Jio &harr; Airtel) need a TURN relay server configured in environment settings.
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid="call-manual-reconnect-btn"
                      onClick={handleManualReconnect}
                      className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold cursor-pointer transition-colors"
                    >
                      Retry ICE
                    </button>
                    <button
                      type="button"
                      data-testid="call-recovery-end-btn"
                      onClick={handleEnd}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer transition-colors"
                    >
                      End Call
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Center Viewport: Fullscreen Video Stage OR Ambient Voice Studio */}
            {showVideoStage ? (
              <div className="absolute inset-0 z-10 overflow-hidden bg-[#090d16]">
                {/* Primary Video Layer (Remote Peer by default, Local if tapped to swap) */}
                <video
                  ref={mainVideoRef}
                  data-testid={mainIsLocal ? 'call-local-video' : 'call-remote-video'}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={(e) => syncDimensionsFromVideoEl(e.currentTarget, !mainIsLocal)}
                  onLoadedData={(e) => syncDimensionsFromVideoEl(e.currentTarget, !mainIsLocal)}
                  onResize={(e) => syncDimensionsFromVideoEl(e.currentTarget, !mainIsLocal)}
                  onPlaying={(e) => syncDimensionsFromVideoEl(e.currentTarget, !mainIsLocal)}
                  style={{
                    filter: presetInfo.cssFilter !== 'none' ? presetInfo.cssFilter : undefined
                  }}
                  className={`w-full h-full ${
                    videoFitMode === 'contain' ? 'object-contain' : 'object-cover'
                  } ${mainIsLocal && facingMode === 'user' && !isScreenSharing ? 'scale-x-[-1]' : ''} transition-opacity duration-300`}
                />

                {/* Clean Connecting / Camera-Paused Overlay (never shows dead silent black frame!) */}
                {!mainIsLocal && remoteDisplayState !== 'live' && (
                  <div
                    data-testid="call-remote-connecting-overlay"
                    className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b101b]/92 px-6 text-center pointer-events-none"
                  >
                    <div className="relative mb-5">
                      <div
                        className="w-28 h-28 sm:w-32 sm:h-32 rounded-full p-1 bg-white/10 border border-white/15 shadow-2xl transition-transform duration-150"
                        style={{
                          transform: `scale(${1 + Math.min(0.12, (isMuted ? 0 : audioLevel) / 900)})`
                        }}
                      >
                        <img
                          src={activeCall.targetUser.avatar}
                          alt={activeCall.targetUser.fullName}
                          className="w-full h-full rounded-full object-cover"
                        />
                      </div>
                    </div>
                    <p className="text-base sm:text-lg font-semibold text-white">
                      {activeCall.targetUser.fullName}
                    </p>
                    <p className="text-xs sm:text-sm text-slate-400 mt-1">
                      {remoteDisplayState === 'paused_by_peer' || !peerVideoEnabled
                        ? 'Camera paused — voice audio is live'
                        : hasConnected
                        ? 'Connecting video stream...'
                        : callStatus}
                    </p>
                  </div>
                )}

                {mainIsLocal && !localVideoAvailable && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b101b]/95 text-center pointer-events-none">
                    <i className="fa-solid fa-video-slash text-3xl text-slate-400 mb-3"></i>
                    <p className="text-sm font-medium text-slate-300">Your camera is paused</p>
                  </div>
                )}

                {/* Live Voice Indicator + Preset Strip (Bottom-Left above dock, non-obstructive) */}
                <div className="absolute left-4 bottom-24 md:bottom-28 z-20 hidden sm:flex items-center gap-2.5 bg-black/45 backdrop-blur-md border border-white/10 rounded-xl px-3 py-1.5 pointer-events-none">
                  <div className="flex items-end gap-0.5 h-3.5" aria-hidden="true">
                    {[0.4, 0.8, 1.0, 0.6].map((w, idx) => {
                      const barPct = isMuted ? 18 : Math.max(20, Math.min(100, Math.round(audioLevel * w)));
                      return (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-all duration-100 ${
                            isMuted ? 'bg-rose-400/70' : 'bg-emerald-400'
                          }`}
                          style={{ height: `${barPct}%` }}
                        />
                      );
                    })}
                  </div>
                  <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
                    {isMuted
                      ? 'Mic Muted'
                      : isNoiseIsolationActive
                      ? 'Noise Shield On'
                      : 'Raw Mic'}
                  </span>
                </div>

                {/* Floating Local/Swapped Self-View PIP (Tap to Swap Main <-> PIP) */}
                <button
                  type="button"
                  onClick={() => setIsSwappedView((v) => !v)}
                  aria-label="Swap main video and self preview"
                  title="Tap to swap views"
                  data-testid="call-pip-swap-btn"
                  className="absolute right-4 bottom-24 md:bottom-28 md:right-6 z-20 w-24 sm:w-28 md:w-36 aspect-[3/4] rounded-2xl overflow-hidden bg-[#131a29] border border-white/20 shadow-2xl hover:border-white/40 transition-transform active:scale-95 cursor-pointer group"
                >
                  <video
                    ref={pipVideoRef}
                    data-testid={mainIsLocal ? 'call-remote-video' : 'call-local-video'}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={(e) => syncDimensionsFromVideoEl(e.currentTarget, mainIsLocal)}
                    onLoadedData={(e) => syncDimensionsFromVideoEl(e.currentTarget, mainIsLocal)}
                    onResize={(e) => syncDimensionsFromVideoEl(e.currentTarget, mainIsLocal)}
                    className={`w-full h-full object-cover ${
                      !mainIsLocal && facingMode === 'user' && !isScreenSharing ? 'scale-x-[-1]' : ''
                    }`}
                  />
                  {!mainIsLocal && !localVideoAvailable && (
                    <div className="absolute inset-0 bg-[#131a29] flex flex-col items-center justify-center p-2">
                      <img
                        src={currentUser.avatar}
                        alt={currentUser.fullName}
                        className="w-10 h-10 rounded-full object-cover opacity-75 mb-1"
                      />
                      <span className="text-[10px] text-slate-400">Camera Off</span>
                    </div>
                  )}
                  <div className="absolute bottom-1.5 inset-x-1.5 flex items-center justify-between px-1.5 py-0.5 rounded-lg bg-black/55 backdrop-blur-sm text-[10px] text-white/90">
                    <span className="truncate font-medium">{mainIsLocal ? activeCall.targetUser.fullName.split(' ')[0] : 'You'}</span>
                    <i className="fa-solid fa-repeat text-[9px] opacity-75 group-hover:opacity-100"></i>
                  </div>
                </button>
              </div>
            ) : (
              /* Voice Call Studio Stage */
              <div
                data-testid="call-voice-stage"
                className="relative flex-1 flex flex-col items-center justify-center px-6 pb-28 text-center"
                style={{
                  background:
                    'radial-gradient(circle at 50% 42%, rgba(56, 189, 248, 0.12), rgba(15, 23, 42, 0.45) 42%, #090d16 78%)'
                }}
              >
                {/* Audio-Reactive Aura + Peer Portrait */}
                <div className="relative flex items-center justify-center mb-6">
                  <div
                    className="absolute w-44 h-44 sm:w-52 sm:h-52 rounded-full border border-sky-400/20 bg-sky-500/5 transition-transform duration-150"
                    style={{
                      transform: `scale(${1 + Math.min(0.22, (isMuted ? 0 : audioLevel) / 380)})`
                    }}
                  />
                  <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-full p-1 bg-white/10 border border-white/20 shadow-2xl relative z-10">
                    <img
                      src={activeCall.targetUser.avatar}
                      alt={activeCall.targetUser.fullName}
                      className="w-full h-full rounded-full object-cover"
                    />
                  </div>
                </div>

                <h3 className="text-2xl sm:text-3xl font-bold font-display text-white tracking-tight">
                  {activeCall.targetUser.fullName}
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  @{activeCall.targetUser.username} · {isNoiseIsolationActive ? 'Noise Shield Active' : 'HD Voice'}
                </p>

                {/* Live Sound Spectrum Bars (synced strictly to live WebAudio level) */}
                <div className="mt-7 flex items-center justify-center gap-1.5 h-10" aria-hidden="true">
                  {VOICE_WAVE_WEIGHTS.map((weight, i) => {
                    const hPct = isMuted
                      ? 16
                      : Math.max(18, Math.min(100, Math.round(audioLevel * weight * 1.15)));
                    return (
                      <div
                        key={i}
                        className={`w-1.5 rounded-full transition-all duration-100 ${
                          isMuted
                            ? 'bg-rose-400/40'
                            : audioLevel > 12
                            ? 'bg-sky-400'
                            : 'bg-slate-600'
                        }`}
                        style={{ height: `${hPct}%` }}
                      />
                    );
                  })}
                </div>
                <span className="mt-2 text-[11px] font-medium text-slate-400">
                  {micPermissionState !== 'granted'
                    ? 'Allow microphone to speak'
                    : isMuted
                    ? 'Microphone muted'
                    : audioLevel > 10
                    ? 'Voice active'
                    : 'Audio channel ready'}
                </span>
              </div>
            )}

            {/* Autoplay Blocked Unblock Button */}
            {autoplayBlocked && (
              <div className="relative z-30 flex justify-center mb-2">
                <button
                  type="button"
                  onClick={resumeRemoteMedia}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg cursor-pointer"
                >
                  Tap to Enable Speaker Audio
                </button>
              </div>
            )}

            {/* Bottom Floating Glass Control Dock */}
            <div className="relative z-30 mt-auto flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent pointer-events-none">
              <div className="pointer-events-auto flex items-center justify-center gap-2 sm:gap-3 px-3.5 py-2.5 rounded-[28px] bg-zinc-900/80 backdrop-blur-xl border border-white/12 shadow-2xl">
                {/* Effects / Audio Studio Settings */}
                <button
                  type="button"
                  onClick={() => {
                    if (drawerOpen && drawerTab === 'studio') {
                      setDrawerOpen(false);
                    } else {
                      setDrawerTab('studio');
                      setDrawerOpen(true);
                    }
                  }}
                  aria-label="Audio and video studio settings"
                  title="Studio & Effects"
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center text-base transition-colors cursor-pointer ${
                    drawerOpen && drawerTab === 'studio'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  <i className="fa-solid fa-sliders"></i>
                </button>

                {/* Speaker Toggle */}
                <button
                  type="button"
                  onClick={toggleSpeaker}
                  aria-label={isSpeakerOn ? 'Mute speaker' : 'Unmute speaker'}
                  title={isSpeakerOn ? 'Speaker On' : 'Speaker Off'}
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center text-base transition-colors cursor-pointer ${
                    isSpeakerOn
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'bg-white/10 hover:bg-white/20 text-slate-300'
                  }`}
                >
                  <i className={`fa-solid ${isSpeakerOn ? 'fa-volume-high' : 'fa-volume-xmark'}`}></i>
                </button>

                {/* Camera Toggle / Upgrade to Video */}
                <button
                  type="button"
                  data-testid="call-video-toggle-btn"
                  onClick={toggleVideo}
                  aria-label={
                    effectiveCallType === 'voice'
                      ? 'Switch to video call'
                      : isVideoEnabled
                      ? 'Turn off camera'
                      : 'Turn on camera'
                  }
                  title={
                    effectiveCallType === 'voice'
                      ? 'Turn On Video'
                      : isVideoEnabled
                      ? 'Turn Off Camera'
                      : 'Turn On Camera'
                  }
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center text-base transition-colors cursor-pointer ${
                    effectiveCallType === 'voice'
                      ? 'bg-white/10 hover:bg-white/20 text-slate-200'
                      : !isVideoEnabled || camPermissionState !== 'granted'
                      ? 'bg-rose-500/85 text-white'
                      : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  <i
                    className={`fa-solid ${
                      effectiveCallType === 'video' && isVideoEnabled && camPermissionState === 'granted'
                        ? 'fa-video'
                        : 'fa-video-slash'
                    }`}
                  ></i>
                </button>

                {/* Microphone Mute Toggle */}
                <button
                  type="button"
                  data-testid="call-mute-toggle-btn"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  title={
                    micPermissionState !== 'granted'
                      ? 'Allow Microphone'
                      : isMuted
                      ? 'Unmute'
                      : 'Mute'
                  }
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center text-base transition-colors cursor-pointer ${
                    micPermissionState !== 'granted'
                      ? 'bg-amber-500 text-white'
                      : isMuted
                      ? 'bg-rose-500 text-white'
                      : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  <i
                    className={`fa-solid ${
                      isMuted || micPermissionState !== 'granted' ? 'fa-microphone-slash' : 'fa-microphone'
                    }`}
                  ></i>
                </button>

                {/* End Call */}
                <button
                  type="button"
                  aria-label="End Call"
                  data-testid="call-end-btn"
                  onClick={handleEnd}
                  className="w-14 h-12 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center text-lg shadow-lg shadow-rose-600/35 active:scale-95 transition-all cursor-pointer"
                  title="End Call"
                >
                  <i className="fa-solid fa-phone-slash"></i>
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible In-Call Studio & Messages Drawer (Desktop Right Column / Mobile Bottom Sheet) */}
          {drawerOpen && (
            <aside
              data-testid="call-studio-drawer"
              className="fixed inset-x-0 bottom-0 z-40 h-[62dvh] rounded-t-3xl md:static md:h-full md:w-[360px] xl:w-[390px] md:rounded-none bg-[#0f1623] border-t md:border-t-0 md:border-l border-white/10 flex flex-col shadow-2xl"
            >
              {/* Drawer Header & Tabs */}
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/10 shrink-0">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-white/5 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerTab('messages');
                      setUnreadInCallCount(0);
                    }}
                    className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      drawerTab === 'messages'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Messages ({inCallMessages.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('studio')}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      drawerTab === 'studio'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Studio
                  </button>
                  <button
                    type="button"
                    data-testid="call-diagnostics-tab-btn"
                    onClick={() => setDrawerTab('diagnostics')}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      drawerTab === 'diagnostics'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Diagnostics
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close side panel"
                  className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300 cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              {drawerTab === 'messages' ? (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
                    {inCallMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center py-8 text-slate-400">
                        <i className="fa-regular fa-comments text-2xl mb-2 opacity-60"></i>
                        <p className="text-xs font-medium">Send links or notes during your call</p>
                      </div>
                    ) : (
                      inCallMessages.map((msg) => {
                        const mine = msg.senderId === currentUser.uid;
                        return (
                          <div key={msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                            <div
                              className={`max-w-[82%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                                mine
                                  ? 'bg-indigo-600 text-white rounded-br-sm'
                                  : 'bg-white/10 text-slate-100 rounded-bl-sm'
                              }`}
                            >
                              <p className="break-words">{msg.text || (msg.mediaUrl ? 'Media attachment' : '')}</p>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  <form
                    onSubmit={handleSendInCallMessage}
                    className="p-3 border-t border-white/10 flex items-center gap-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                  >
                    <input
                      type="text"
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder={`Message ${activeCall.targetUser.fullName.split(' ')[0]}...`}
                      className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-white/8 border border-white/10 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-400"
                    />
                    <button
                      type="submit"
                      disabled={sendingChat || !chatDraft.trim()}
                      aria-label="Send message"
                      className="w-10 h-10 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <i className="fa-solid fa-paper-plane text-xs"></i>
                    </button>
                  </form>
                </div>
              ) : drawerTab === 'studio' ? (
                <div className="flex-1 overflow-y-auto p-4 space-y-5">
                  {/* Noise Shield */}
                  <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/10">
                    <div>
                      <p className="text-sm font-semibold text-white">Hardware Noise Shield</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Suppresses background wind, traffic, and fan noise
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={toggleNoiseIsolation}
                      title="Toggle Hardware Noise Shield"
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                        isNoiseIsolationActive
                          ? 'bg-emerald-500 text-white'
                          : 'bg-white/10 text-slate-300 hover:bg-white/20'
                      }`}
                    >
                      {isNoiseIsolationActive ? 'On' : 'Off'}
                    </button>
                  </div>

                  {/* Speaker Volume */}
                  <div className="pb-4 border-b border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">Speaker Volume</span>
                      <span className="font-mono tabular-nums text-slate-300">
                        {isSpeakerOn ? `${Math.round(speakerVolume * 100)}%` : 'Muted'}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={isSpeakerOn ? Math.round(speakerVolume * 100) : 0}
                      onChange={(e) => {
                        const pct = Number(e.target.value);
                        const vol = pct / 100;
                        setSpeakerVolume(vol);
                        setIsSpeakerOn(pct > 0);
                        if (remoteAudioRef.current) {
                          remoteAudioRef.current.muted = pct === 0;
                          remoteAudioRef.current.volume = vol;
                        }
                      }}
                      aria-label="Speaker volume"
                      className="w-full accent-indigo-500 cursor-pointer"
                    />
                  </div>

                  {/* Video Framing & Lighting */}
                  <div className="pb-4 border-b border-white/10 space-y-3">
                    <p className="text-xs font-semibold text-white">Video Lighting & Clarity</p>
                    <div className="grid grid-cols-2 gap-2">
                      {(['natural', 'studio_warm', 'low_light', 'crisp'] as CallVideoPreset[]).map((pKey) => {
                        const info = getCallVideoPresetFilter(pKey);
                        const active = videoPreset === pKey;
                        return (
                          <button
                            key={pKey}
                            type="button"
                            onClick={() => setVideoPreset(pKey)}
                            className={`py-2 px-3 rounded-xl text-xs font-medium border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-indigo-600/25 border-indigo-400 text-white'
                                : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            {info.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs text-slate-300">Video Frame Fit</span>
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-white/5">
                        <button
                          type="button"
                          onClick={() => setVideoFitMode('cover')}
                          className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                            videoFitMode === 'cover' ? 'bg-white text-slate-900' : 'text-slate-300'
                          }`}
                        >
                          Fill
                        </button>
                        <button
                          type="button"
                          onClick={() => setVideoFitMode('contain')}
                          className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                            videoFitMode === 'contain' ? 'bg-white text-slate-900' : 'text-slate-300'
                          }`}
                        >
                          Fit
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Quick Hardware Actions */}
                  <div className="space-y-2">
                    {showVideoStage && (
                      <button
                        type="button"
                        onClick={handleFlipCamera}
                        className="w-full py-2.5 px-3.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white flex items-center justify-between cursor-pointer"
                      >
                        <span>Switch Front / Back Camera</span>
                        <i className="fa-solid fa-camera-rotate"></i>
                      </button>
                    )}

                    {supportsScreenShare && (
                      <button
                        type="button"
                        onClick={handleToggleScreenShare}
                        className="w-full py-2.5 px-3.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white flex items-center justify-between cursor-pointer"
                      >
                        <span>{isScreenSharing ? 'Stop Screen Share' : 'Share Your Screen'}</span>
                        <i className="fa-solid fa-display"></i>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setIsSwappedView((v) => !v)}
                      className="w-full py-2.5 px-3.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white flex items-center justify-between cursor-pointer"
                    >
                      <span>Swap Self & Peer View</span>
                      <i className="fa-solid fa-repeat"></i>
                    </button>

                    {remoteStats && remoteStats.width > 0 && (
                      <div className="pt-2 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400">
                        <span>Incoming Video Quality</span>
                        <span className="font-mono tabular-nums text-emerald-300">
                          {remoteStats.width}x{remoteStats.height} · {Math.round(remoteStats.fps || 0)} fps
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
              {drawerTab === 'diagnostics' && (
                <div data-testid="call-diagnostics-panel" className="flex-1 overflow-y-auto p-4 space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-white/10">
                    <div>
                      <p className="text-sm font-semibold text-white">Live Connection Diagnostics</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Real-time WebRTC peer metrics</p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wide ${
                        diagnostics?.networkQuality === 'good'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                          : diagnostics?.networkQuality === 'fair'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                          : diagnostics?.networkQuality === 'poor'
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                          : 'bg-white/10 text-slate-300 border border-white/10'
                      }`}
                    >
                      {diagnostics?.networkQuality || 'waiting'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">RTT Latency</p>
                      <p className="text-sm font-mono tabular-nums font-bold text-white mt-0.5">
                        {diagnostics?.rttMs !== null && diagnostics?.rttMs !== undefined ? `${diagnostics.rttMs} ms` : '—'}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Jitter</p>
                      <p className="text-sm font-mono tabular-nums font-bold text-white mt-0.5">
                        {diagnostics?.jitterMs !== null && diagnostics?.jitterMs !== undefined ? `${diagnostics.jitterMs} ms` : '—'}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Packets Lost</p>
                      <p className="text-sm font-mono tabular-nums font-bold text-white mt-0.5">
                        {diagnostics ? diagnostics.packetsLost : 0}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Bitrate</p>
                      <p className="text-sm font-mono tabular-nums font-bold text-white mt-0.5">
                        {diagnostics?.bitrateKbps !== null && diagnostics?.bitrateKbps !== undefined
                          ? `${diagnostics.bitrateKbps} kbps`
                          : '—'}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-xl bg-white/5 border border-white/10 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Video Stream</span>
                      <span className="font-mono tabular-nums text-white">
                        {diagnostics && diagnostics.width > 0
                          ? `${diagnostics.width}x${diagnostics.height} @ ${diagnostics.fps} fps`
                          : effectiveCallType === 'voice'
                          ? 'Audio only'
                          : 'Waiting for frames'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Local Candidate</span>
                      <span className="font-mono text-white">{diagnostics?.candidateType || '—'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Remote Candidate</span>
                      <span className="font-mono text-white">{diagnostics?.remoteCandidateType || '—'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">ICE State</span>
                      <span className="font-mono text-emerald-300">{diagnostics?.iceConnectionState || iceConnectionState}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Peer State</span>
                      <span className="font-mono text-sky-300">{diagnostics?.connectionState || 'new'}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Signaling State</span>
                      <span className="font-mono text-slate-200">{diagnostics?.signalingState || 'stable'}</span>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-white/10">
                      <span className="text-slate-400">Cross-ISP Relay</span>
                      <span className={`font-mono ${hasTurnRelay ? 'text-emerald-300' : 'text-amber-300'}`}>
                        {hasTurnRelay
                          ? usingRelayPolicy
                            ? 'TURN Forced'
                            : 'TURN Ready'
                          : 'STUN Only'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleManualReconnect}
                    className="w-full py-2.5 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <i className="fa-solid fa-rotate"></i>
                    <span>Restart ICE Connection</span>
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </>
  );
};
