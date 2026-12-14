import React, { useEffect, useRef, useState } from 'react';
import { User } from '../types/index.ts';
import { api } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import {
  buildHdCallAudioConstraints,
  classifyMediaPermissionError,
  type MediaPermissionHealth,
  NOVA_LOGO_FALLBACK_SVG,
  optimizeOpusCallSdp,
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

interface CallModalProps {
  currentUser: User;
  activeCall: {
    callId: string;
    targetUser: User;
    type: 'voice' | 'video';
    isIncoming?: boolean;
    incomingSdp?: any;
  } | null;
  onEndCall: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const CallModal: React.FC<CallModalProps> = ({
  currentUser,
  activeCall,
  onEndCall,
  onShowToast
}) => {
  const [callSeconds, setCallSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoEnabled, setIsVideoEnabled] = useState(true);
  const [isNoiseIsolationActive, setIsNoiseIsolationActive] = useState(true);
  const [audioLevel, setAudioLevel] = useState(0);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [callStatus, setCallStatus] = useState(
    activeCall?.isIncoming ? 'Answering call...' : 'Calling...'
  );
  const [hasConnected, setHasConnected] = useState(false);
  const [micPermissionState, setMicPermissionState] = useState<MediaPermissionHealth>('checking');
  const [camPermissionState, setCamPermissionState] = useState<MediaPermissionHealth>(
    activeCall?.type === 'video' ? 'checking' : 'granted'
  );
  const [permissionHelpOpen, setPermissionHelpOpen] = useState(false);
  const [requestingPermissions, setRequestingPermissions] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState('');

  const onEndCallRef = useRef(onEndCall);
  const onShowToastRef = useRef(onShowToast);
  const callSecondsRef = useRef(0);
  const hasConnectedRef = useRef(false);
  const calleeAcceptedRef = useRef(false);
  const ringtoneSuppressedRef = useRef(Boolean(activeCall?.isIncoming));
  const micPermStateRef = useRef<MediaPermissionHealth>('checking');
  const camPermStateRef = useRef<MediaPermissionHealth>(activeCall?.type === 'video' ? 'checking' : 'granted');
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
    hasConnectedRef.current = hasConnected;
    if (hasConnected) {
      ringtoneSuppressedRef.current = true;
      calleeAcceptedRef.current = true;
      stopAndSuppressCallRingtone(activeCall?.callId);
    }
  }, [hasConnected, activeCall?.callId]);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingRemoteAnswerSdpRef = useRef<any>(null);
  const seenSigIdsRef = useRef<Set<string>>(new Set());
  const endedRemotelyRef = useRef(false);
  const endedLocallyRef = useRef(false);
  const callTypeRef = useRef<'voice' | 'video'>(activeCall?.type || 'voice');
  callTypeRef.current = activeCall?.type || 'voice';

  const stopRingingSound = (suppressForever = false) => {
    if (suppressForever) {
      ringtoneSuppressedRef.current = true;
    }
    stopAndSuppressCallRingtone(suppressForever ? activeCall?.callId : undefined);
  };

  // Single-instance bounded ringback tone for outgoing caller ONLY until callee picks up or call ends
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
    setCallStatus('Connected — Live Call Active');
    setHasConnected(true);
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

  const acquireMediaWithFallback = async (
    requestedType: 'voice' | 'video',
    opts?: { skipPrimed?: boolean }
  ): Promise<{
    stream: MediaStream | null;
    micState: MediaPermissionHealth;
    camState: MediaPermissionHealth;
    lastErr: any;
  }> => {
    const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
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

    // Reuse primed stream captured inside the synchronous Call/Accept tap gesture when complete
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
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
        });
        setMicPermissionState('granted');
        setCamPermissionState('granted');
        setIsVideoEnabled(true);
        setPermissionMessage('');
        return { stream: s, micState: 'granted', camState: 'granted', lastErr: null };
      } catch (err1: any) {
        lastErr = err1;
        // Fallback: try basic unconstrained video+audio (handles mobile OverconstrainedError)
        try {
          const sBasic = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          setMicPermissionState('granted');
          setCamPermissionState('granted');
          setIsVideoEnabled(true);
          setPermissionMessage('');
          return { stream: sBasic, micState: 'granted', camState: 'granted', lastErr: null };
        } catch (err2: any) {
          lastErr = err2;
          camFailure = classifyMediaPermissionError(err2, { isSecureContext: isSecure });
          setCamPermissionState(camFailure.state);
          setIsVideoEnabled(false);
        }
      }
    }

    // Audio-only HD constraints fallback
    try {
      const sAudioHd = await navigator.mediaDevices.getUserMedia({
        audio: hdAudio,
        video: false
      });
      setMicPermissionState('granted');
      if (requestedType === 'voice') setCamPermissionState('granted');
      setPermissionMessage(
        requestedType === 'video'
          ? camFailure.state === 'unavailable'
            ? 'Camera busy or unavailable — voice is active. Close other camera apps and tap Allow Mic & Camera.'
            : 'Camera permission needed — voice is active. Tap Allow Mic & Camera to enable video.'
          : ''
      );
      return {
        stream: sAudioHd,
        micState: 'granted',
        camState: requestedType === 'video' ? camFailure.state : 'granted',
        lastErr: null
      };
    } catch (err3: any) {
      lastErr = err3;
      // Plain minimal audio fallback for strict Android/iOS WebViews
      try {
        const sAudioBasic = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false
        });
        setMicPermissionState('granted');
        if (requestedType === 'voice') setCamPermissionState('granted');
        setPermissionMessage(
          requestedType === 'video'
            ? 'Camera permission needed — voice is active. Tap Allow Mic & Camera to enable video.'
            : ''
        );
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

        // Video-only fallback in case camera IS allowed while microphone is blocked
        if (requestedType === 'video') {
          try {
            const sVideoOnly = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
            setCamPermissionState('granted');
            setIsVideoEnabled(true);
            setPermissionMessage(
              'Microphone permission needed — camera is active. Tap Allow Mic & Camera so they can hear you.'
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
            setPermissionMessage(audioFailure.reason);
            return {
              stream: null,
              micState: audioFailure.state,
              camState: videoFailure.state,
              lastErr: err4
            };
          }
        }

        setPermissionMessage(audioFailure.reason);
        return {
          stream: null,
          micState: audioFailure.state,
          camState: 'granted',
          lastErr: err4
        };
      }
    }
  };

  const attachLocalStreamToPeer = async (stream: MediaStream, triggerRenegotiate: boolean) => {
    const pc = pcRef.current;
    if (!pc || pc.signalingState === 'closed') return;

    const senders = pc.getSenders();
    const transceivers = typeof pc.getTransceivers === 'function' ? pc.getTransceivers() : [];

    for (const track of stream.getTracks()) {
      const matchingSender = senders.find((s) => {
        if (s.track && s.track.kind === track.kind) return true;
        const tMatch = transceivers.find((t) => t.sender === s);
        return Boolean(tMatch && (tMatch.receiver?.track?.kind === track.kind || (tMatch as any).mid));
      });

      if (matchingSender && typeof matchingSender.replaceTrack === 'function') {
        try {
          await matchingSender.replaceTrack(track);
          const matchingTransceiver = transceivers.find((t) => t.sender === matchingSender);
          if (matchingTransceiver && matchingTransceiver.direction === 'recvonly') {
            matchingTransceiver.direction = 'sendrecv';
          }
        } catch {
          pc.addTrack(track, stream);
        }
      } else {
        pc.addTrack(track, stream);
      }
    }

    if (triggerRenegotiate && activeCall && pc.signalingState === 'stable') {
      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: activeCall.type === 'video'
        });
        const tunedOfferSdp = optimizeOpusCallSdp(offer.sdp || '');
        const finalOffer = { type: offer.type, sdp: tunedOfferSdp };
        await pc.setLocalDescription(finalOffer);
        await api.sendCallSignal({
          callId: activeCall.callId,
          type: 'call_renegotiate_offer',
          receiverId: activeCall.targetUser.uid,
          senderId: currentUser.uid,
          sdp: finalOffer
        });
      } catch {}
    }
  };

  const handleRequestAllowPermissions = async (options?: { silent?: boolean }) => {
    if (!activeCall || requestingPermissions) return;
    setRequestingPermissions(true);
    try {
      const { stream, micState, camState } = await acquireMediaWithFallback(activeCall.type, {
        skipPrimed: true
      });
      if (!stream || stream.getTracks().length === 0) {
        setPermissionHelpOpen(true);
        if (!options?.silent) {
          onShowToast(
            activeCall.type === 'video'
              ? 'Browser blocked Mic/Camera — follow the Lock-icon Allow steps below.'
              : 'Browser blocked Microphone — follow the Lock-icon Allow steps below.',
            'error'
          );
        }
        return;
      }

      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      rawStreamRef.current = stream;
      setIsMuted(stream.getAudioTracks().length === 0);

      if (localVideoRef.current && stream.getVideoTracks().length > 0) {
        localVideoRef.current.srcObject = stream;
        localVideoRef.current.play().catch(() => {});
      }
      startVoiceLevelAnalyser(stream);
      await attachLocalStreamToPeer(stream, Boolean(pcRef.current));

      const stillNeedsCamera = activeCall.type === 'video' && camState !== 'granted';
      const stillNeedsMic = micState !== 'granted';
      if (stillNeedsCamera || stillNeedsMic) {
        setPermissionHelpOpen(true);
        if (!options?.silent) {
          onShowToast(
            stillNeedsMic
              ? 'Camera is live, but Microphone is still blocked — tap Lock icon to allow Microphone.'
              : 'Microphone is live, but Camera is still blocked — tap Lock icon to allow Camera.',
            'info'
          );
        }
      } else {
        setPermissionHelpOpen(false);
        if (!options?.silent) {
          onShowToast(
            stream.getVideoTracks().length > 0 ? 'Microphone & Camera allowed and live!' : 'Microphone allowed and live!',
            'success'
          );
        }
      }
    } finally {
      setRequestingPermissions(false);
    }
  };

  const flushPendingIce = async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    const queued = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {}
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
    if (rawStreamRef.current) {
      rawStreamRef.current.getTracks().forEach((t) => t.stop());
      rawStreamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    pendingIceRef.current = [];
    pendingRemoteAnswerSdpRef.current = null;
  };

  // Process a signaling message (from either WebSocket push or HTTP poll)
  const processSignal = async (sig: any) => {
    if (!sig || !activeCall || sig.callId !== activeCall.callId) return;
    if (sig.id && seenSigIdsRef.current.has(sig.id)) return;
    if (sig.id) seenSigIdsRef.current.add(sig.id);

    if (sig.type === 'call_accepted' && !activeCall.isIncoming) {
      // Callee tapped Accept: silence caller ringback tone instantaneously before SDP settles
      markCalleeAcceptedSynchronously();
    } else if (sig.type === 'call_answer' && !activeCall.isIncoming) {
      // Immediately suppress ringtone synchronously BEFORE async SDP or pc initialization
      markConnectedSynchronously();
      if (!pcRef.current) {
        pendingRemoteAnswerSdpRef.current = sig.sdp;
        return;
      }
      try {
        if (!pcRef.current.currentRemoteDescription && sig.sdp) {
          const tunedRemoteSdp = optimizeOpusCallSdp(sig.sdp?.sdp || sig.sdp || '');
          await pcRef.current.setRemoteDescription(
            new RTCSessionDescription({
              type: sig.sdp?.type || 'answer',
              sdp: tunedRemoteSdp
            })
          );
          await flushPendingIce(pcRef.current);
        }
      } catch {}
    } else if (sig.type === 'call_renegotiate_offer' && pcRef.current && sig.sdp) {
      stopRingingSound(true);
      try {
        if (pcRef.current.signalingState === 'have-local-offer') {
          // Polite peer rolls back local offer to resolve simultaneous renegotiation glare
          if (currentUser.uid > activeCall.targetUser.uid) {
            await pcRef.current.setLocalDescription({ type: 'rollback' } as any);
          } else {
            return;
          }
        }
        const remoteSdpStr = optimizeOpusCallSdp(sig.sdp?.sdp || sig.sdp || '');
        await pcRef.current.setRemoteDescription(
          new RTCSessionDescription({
            type: sig.sdp?.type || 'offer',
            sdp: remoteSdpStr
          })
        );
        await flushPendingIce(pcRef.current);
        const answer = await pcRef.current.createAnswer();
        const tunedAnswer = { type: answer.type, sdp: optimizeOpusCallSdp(answer.sdp || '') };
        await pcRef.current.setLocalDescription(tunedAnswer);
        await api.sendCallSignal({
          callId: activeCall.callId,
          type: 'call_renegotiate_answer',
          receiverId: activeCall.targetUser.uid,
          senderId: currentUser.uid,
          sdp: tunedAnswer
        });
      } catch {}
    } else if (sig.type === 'call_renegotiate_answer' && pcRef.current && sig.sdp) {
      stopRingingSound(true);
      try {
        const remoteSdpStr = optimizeOpusCallSdp(sig.sdp?.sdp || sig.sdp || '');
        await pcRef.current.setRemoteDescription(
          new RTCSessionDescription({
            type: sig.sdp?.type || 'answer',
            sdp: remoteSdpStr
          })
        );
        await flushPendingIce(pcRef.current);
      } catch {}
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
    } else if (sig.type === 'call_ice' && sig.candidate) {
      if (pcRef.current && pcRef.current.remoteDescription) {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(sig.candidate)).catch(() => {});
      } else {
        pendingIceRef.current.push(sig.candidate);
      }
    } else if (sig.type === 'call_ended') {
      endedRemotelyRef.current = true;
      calleeAcceptedRef.current = true;
      stopRingingSound(true);
      onShowToastRef.current('Call ended', 'info');
      handleCleanup();
      onEndCallRef.current();
    }
  };

  // Real-time WebSocket signaling + monotonic seq HTTP polling backup (immune to clock skew)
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

  // Live Permissions API watcher: auto-upgrades mic/camera streams immediately if user switches site permission to Allow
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
            name === 'camera' && activeCall.type === 'video' && camPermStateRef.current !== 'granted';
          if (needsMicUpgrade || needsCamUpgrade) {
            handleRequestAllowPermissions({ silent: true });
          }
        };
        status.onchange = onChange;
        listeners.push({ status, fn: onChange });
      } catch {}
    };

    watchPermission('microphone');
    if (activeCall.type === 'video') {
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
  }, [activeCall?.callId, activeCall?.type]);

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

  // WebRTC Setup with graceful media fallback + live permission status
  useEffect(() => {
    if (!activeCall) return;
    endedRemotelyRef.current = false;
    endedLocallyRef.current = false;
    calleeAcceptedRef.current = Boolean(activeCall.isIncoming);
    ringtoneSuppressedRef.current = Boolean(activeCall.isIncoming);
    hasConnectedRef.current = false;
    setHasConnected(false);
    setCallSeconds(0);
    setCallStatus(activeCall.isIncoming ? 'Answering call...' : 'Calling...');
    seenSigIdsRef.current.clear();
    pendingIceRef.current = [];
    pendingRemoteAnswerSdpRef.current = null;
    setMicPermissionState('checking');
    setCamPermissionState(activeCall.type === 'video' ? 'checking' : 'granted');
    setPermissionHelpOpen(false);
    setPermissionMessage('');

    let cancelled = false;

    const setupCall = async () => {
      try {
        const { stream: rawStream } = await acquireMediaWithFallback(activeCall.type);
        if (cancelled) {
          rawStream?.getTracks().forEach((t) => t.stop());
          return;
        }
        rawStreamRef.current = rawStream;

        if (rawStream && rawStream.getAudioTracks().length > 0) {
          startVoiceLevelAnalyser(rawStream);
        }

        if (localVideoRef.current && rawStream && rawStream.getVideoTracks().length > 0) {
          localVideoRef.current.srcObject = rawStream;
          localVideoRef.current.play().catch(() => {});
        }

        const pc = new RTCPeerConnection({
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun3.l.google.com:19302' },
            { urls: 'stun:stun4.l.google.com:19302' }
          ],
          iceCandidatePoolSize: 4
        });
        pcRef.current = pc;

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
            pc.addTransceiver('audio', { direction: 'recvonly' });
          }
          if (activeCall.type === 'video' && rawStream.getVideoTracks().length === 0) {
            pc.addTransceiver('video', { direction: 'recvonly' });
          }
        } else {
          // Ensure offer/answer negotiation still works while waiting for user to tap Allow Mic & Camera
          pc.addTransceiver('audio', { direction: 'recvonly' });
          if (activeCall.type === 'video') {
            pc.addTransceiver('video', { direction: 'recvonly' });
          }
        }

        const inboundAudioStream = new MediaStream();
        const inboundVideoStream = new MediaStream();
        remoteStreamRef.current = inboundAudioStream;

        pc.ontrack = (event) => {
          const track = event.track;
          const streamTracks = event.streams[0]?.getTracks() || [track];

          for (const t of streamTracks) {
            if (t.kind === 'audio' && !inboundAudioStream.getTracks().some((x) => x.id === t.id)) {
              inboundAudioStream.addTrack(t);
            } else if (t.kind === 'video' && !inboundVideoStream.getTracks().some((x) => x.id === t.id)) {
              inboundVideoStream.addTrack(t);
            }
          }

          if (track.kind === 'audio' && event.receiver && 'jitterBufferTarget' in event.receiver) {
            try {
              (event.receiver as any).jitterBufferTarget = 40;
            } catch {}
          }

          if (remoteAudioRef.current && inboundAudioStream.getAudioTracks().length > 0) {
            if (remoteAudioRef.current.srcObject !== inboundAudioStream) {
              remoteAudioRef.current.srcObject = inboundAudioStream;
            }
            remoteAudioRef.current.muted = false;
            remoteAudioRef.current.volume = 1.0;
            remoteAudioRef.current.play().catch(() => setAutoplayBlocked(true));
          }

          if (activeCall.type === 'video' && remoteVideoRef.current && inboundVideoStream.getVideoTracks().length > 0) {
            if (remoteVideoRef.current.srcObject !== inboundVideoStream) {
              remoteVideoRef.current.srcObject = inboundVideoStream;
            }
            remoteVideoRef.current.play().catch(() => {});
          }

          markConnectedSynchronously();
        };

        pc.oniceconnectionstatechange = () => {
          const st = pc.iceConnectionState;
          if (st === 'connected' || st === 'completed') {
            markConnectedSynchronously();
          } else if (st === 'failed') {
            try {
              pc.restartIce();
            } catch {}
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            markConnectedSynchronously();
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate && !cancelled) {
            api.sendCallSignal({
              callId: activeCall.callId,
              type: 'call_ice',
              receiverId: activeCall.targetUser.uid,
              senderId: currentUser.uid,
              candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
            });
          }
        };

        if (activeCall.isIncoming) {
          calleeAcceptedRef.current = true;
          stopRingingSound(true);
          setCallStatus('Connecting audio & video...');
          if (activeCall.incomingSdp) {
            const incomingSdpStr = optimizeOpusCallSdp(activeCall.incomingSdp.sdp || activeCall.incomingSdp || '');
            await pc.setRemoteDescription(
              new RTCSessionDescription({
                type: activeCall.incomingSdp.type || 'offer',
                sdp: incomingSdpStr
              })
            );
            await flushPendingIce(pc);

            const answer = await pc.createAnswer();
            const tunedAnswerSdp = optimizeOpusCallSdp(answer.sdp || '');
            const finalAnswer = { type: answer.type, sdp: tunedAnswerSdp };
            await pc.setLocalDescription(finalAnswer);

            await api.sendCallSignal({
              callId: activeCall.callId,
              type: 'call_answer',
              receiverId: activeCall.targetUser.uid,
              senderId: currentUser.uid,
              sdp: finalAnswer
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

          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: activeCall.type === 'video'
          });
          const tunedOfferSdp = optimizeOpusCallSdp(offer.sdp || '');
          const finalOffer = { type: offer.type, sdp: tunedOfferSdp };
          await pc.setLocalDescription(finalOffer);

          // Apply early queued remote answer if callee somehow answered synchronously before setup finished
          if (pendingRemoteAnswerSdpRef.current && !pc.currentRemoteDescription) {
            const earlySdp = pendingRemoteAnswerSdpRef.current;
            pendingRemoteAnswerSdpRef.current = null;
            const tunedRemoteSdp = optimizeOpusCallSdp(earlySdp?.sdp || earlySdp || '');
            await pc.setRemoteDescription(
              new RTCSessionDescription({
                type: earlySdp?.type || 'answer',
                sdp: tunedRemoteSdp
              })
            );
            await flushPendingIce(pc);
            markConnectedSynchronously();
            return;
          }

          const inviteRes = await api.sendCallSignal({
            callId: activeCall.callId,
            type: 'call_invite',
            callerId: currentUser.uid,
            callerName: currentUser.fullName,
            callerUsername: currentUser.username,
            callerAvatar: currentUser.avatar,
            receiverId: activeCall.targetUser.uid,
            callType: activeCall.type,
            sdp: finalOffer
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
        api.sendCallSignal({
          callId: activeCall.callId,
          type: 'call_ended',
          receiverId: activeCall.targetUser.uid,
          senderId: currentUser.uid,
          durationSeconds: hasConnectedRef.current ? callSecondsRef.current : 0
        }).catch(() => {});
      }
      handleCleanup();
    };
  }, [activeCall?.callId, currentUser.uid]);

  const handleEnd = async () => {
    endedLocallyRef.current = true;
    calleeAcceptedRef.current = true;
    stopRingingSound(true);
    if (activeCall) {
      await api.sendCallSignal({
        callId: activeCall.callId,
        type: 'call_ended',
        receiverId: activeCall.targetUser.uid,
        senderId: currentUser.uid,
        durationSeconds: hasConnectedRef.current ? callSecondsRef.current : 0
      }).catch(() => {});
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
    onShowToast(nextState ? 'Microphone muted' : 'Microphone unmuted', 'info');
  };

  const toggleVideo = () => {
    const videoTrack = rawStreamRef.current?.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
      setIsVideoEnabled(videoTrack.enabled);
      onShowToast(videoTrack.enabled ? 'Camera turned on' : 'Camera turned off', 'info');
    } else {
      handleRequestAllowPermissions();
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
      nextVal ? '✨ Hardware Noise Shield Enabled' : 'Noise Shield Off (Raw Mic)',
      nextVal ? 'success' : 'info'
    );
  };

  const resumeRemoteMedia = () => {
    setAutoplayBlocked(false);
    if (activeCall?.type === 'video' && remoteVideoRef.current) {
      remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.play().catch(() => {});
    }
  };

  if (!activeCall) return null;

  const minutes = String(Math.floor(callSeconds / 60)).padStart(2, '0');
  const seconds = String(callSeconds % 60).padStart(2, '0');
  const needsPermissionRecovery =
    micPermissionState === 'denied' ||
    micPermissionState === 'unavailable' ||
    (activeCall.type === 'video' && (camPermissionState === 'denied' || camPermissionState === 'unavailable'));

  return (
    <div
      data-testid="call-modal-overlay"
      className="fixed inset-0 z-50 bg-[#070a12]/95 backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 overflow-y-auto w-full max-w-full"
    >
      <audio ref={remoteAudioRef} autoPlay playsInline />

      <div className="relative w-full max-w-[390px] bg-[#0f172a] border border-purple-500/30 rounded-[28px] p-5 sm:p-6 shadow-2xl flex flex-col items-center text-center overflow-hidden my-auto">
        <div className="flex items-center gap-2 mb-3">
          <div className="w-6 h-6 rounded-lg bg-[#141720] overflow-hidden border border-purple-500/30 flex items-center justify-center">
            <img
              src={resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.dataset.fallbackTried) {
                  img.dataset.fallbackTried = '1';
                  img.src = NOVA_LOGO_FALLBACK_SVG;
                }
              }}
              alt="NOVA"
              className="w-full h-full object-cover"
            />
          </div>
          <span className="text-xs font-bold text-purple-300 uppercase tracking-wider">
            NOVA {activeCall.type === 'video' ? 'HD Video Call' : 'Instant Voice Call'}
          </span>
        </div>

        {/* Inline Actionable Mic / Camera Permission Card (whenever permission is denied or unavailable) */}
        {needsPermissionRecovery && (
          <div
            data-testid="call-permission-recovery-card"
            className="w-full mb-3.5 p-3 rounded-2xl bg-amber-500/15 border border-amber-400/40 text-left space-y-2.5"
          >
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-microphone-lines"></i>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-amber-200 leading-tight">
                  {micPermissionState !== 'granted'
                    ? 'Microphone Permission Needed'
                    : 'Camera Permission Needed'}
                </p>
                <p className="text-[11px] text-amber-100/80 mt-0.5 leading-snug">
                  {permissionMessage || 'Tap Allow below so your voice and video can connect live.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="call-allow-permission-btn"
                disabled={requestingPermissions}
                onClick={() => handleRequestAllowPermissions()}
                className="flex-1 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-colors"
              >
                <i className={`fa-solid ${requestingPermissions ? 'fa-spinner fa-spin' : 'fa-circle-check'}`}></i>
                <span>{requestingPermissions ? 'Requesting...' : activeCall.type === 'video' ? 'Allow Mic & Camera' : 'Allow Microphone'}</span>
              </button>
              <button
                type="button"
                data-testid="call-permission-help-btn"
                onClick={() => setPermissionHelpOpen((v) => !v)}
                className="py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-100 text-[11px] font-semibold cursor-pointer transition-colors"
              >
                {permissionHelpOpen ? 'Hide Guide' : 'Unlock Steps'}
              </button>
            </div>

            {permissionHelpOpen && (
              <div
                data-testid="call-permission-help-guide"
                className="p-2.5 rounded-xl bg-black/45 border border-white/10 text-[11px] text-zinc-200 space-y-1 leading-snug"
              >
                <p>1. Tap the <b>Lock / Tune</b> icon left of the browser URL bar.</p>
                <p>2. Open <b>Permissions</b> and set <b>{activeCall.type === 'video' ? 'Microphone & Camera' : 'Microphone'}</b> to <b>Allow</b>.</p>
                <p>3. Come back and tap <b>{activeCall.type === 'video' ? 'Allow Mic & Camera' : 'Allow Microphone'}</b>.</p>
              </div>
            )}
          </div>
        )}

        {activeCall.type === 'video' ? (
          <div className="relative w-full aspect-[4/3] rounded-2xl bg-black overflow-hidden mb-4 border border-gray-800 shadow-inner">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-20 h-28 object-cover rounded-xl border-2 border-purple-500 absolute top-2.5 right-2.5 shadow-lg z-20 bg-gray-900"
            />
          </div>
        ) : (
          <div className="relative my-3">
            <div className="w-24 h-24 rounded-full p-1 bg-gradient-to-tr from-purple-500 via-pink-500 to-emerald-400 animate-pulse shadow-xl shadow-purple-600/30">
              <img
                src={activeCall.targetUser.avatar}
                alt={activeCall.targetUser.fullName}
                className="w-full h-full rounded-full object-cover"
              />
            </div>
            <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center text-xs ring-4 ring-gray-900 shadow-md">
              <i className="fa-solid fa-microphone-lines"></i>
            </div>
          </div>
        )}

        <h3 className="text-xl font-bold font-display text-white mb-0.5">
          {activeCall.targetUser.fullName}
        </h3>
        <p className="text-xs text-purple-400 font-mono mb-2">
          @{activeCall.targetUser.username}
        </p>

        <div
          data-testid="call-status-pill"
          className="flex items-center gap-2 mb-3 px-3 py-1 rounded-full bg-black/40 border border-purple-500/20"
        >
          <span className={`w-2.5 h-2.5 rounded-full ${hasConnected ? 'bg-emerald-400 animate-ping' : 'bg-amber-400 animate-pulse'}`}></span>
          <span className="text-xs font-medium text-gray-200 tabular-nums">
            {hasConnected ? `${minutes}:${seconds}` : callStatus}
          </span>
        </div>

        {autoplayBlocked && (
          <button
            type="button"
            onClick={resumeRemoteMedia}
            className="mb-3 px-4 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md cursor-pointer"
          >
            Tap to Enable Speaker Audio
          </button>
        )}

        <button
          type="button"
          onClick={toggleNoiseIsolation}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold mb-4 transition-all duration-300 border ${
            isNoiseIsolationActive
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 shadow-sm shadow-emerald-500/20'
              : 'bg-gray-800/80 border-gray-700 text-gray-400'
          }`}
          title="Toggle Hardware Noise Shield"
        >
          <span className={`w-2 h-2 rounded-full ${isNoiseIsolationActive ? 'bg-emerald-400 animate-pulse' : 'bg-gray-500'}`}></span>
          <span>{isNoiseIsolationActive ? 'Noise Shield Active' : 'Noise Shield Off'}</span>
        </button>

        <div className="w-full max-w-[200px] mb-5 flex flex-col items-center gap-1">
          <div className="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-75 rounded-full ${
                audioLevel > 60
                  ? 'bg-gradient-to-r from-emerald-400 via-yellow-400 to-rose-500'
                  : 'bg-gradient-to-r from-purple-500 to-emerald-400'
              }`}
              style={{ width: `${Math.max(6, isMuted ? 0 : audioLevel)}%` }}
            />
          </div>
          <span className="text-[10px] text-gray-400 font-mono">
            {micPermissionState !== 'granted'
              ? 'Tap Allow above to enable mic'
              : isMuted
              ? 'Mic Muted'
              : audioLevel > 10
              ? 'Voice Active'
              : 'Listening...'}
          </span>
        </div>

        <div className="flex items-center justify-center gap-3 sm:gap-4 w-full">
          <button
            type="button"
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            onClick={toggleMute}
            className={`w-12 h-12 rounded-full flex items-center justify-center text-lg transition-all cursor-pointer ${
              micPermissionState !== 'granted'
                ? 'bg-amber-500 text-white shadow-lg shadow-amber-500/30'
                : isMuted
                ? 'bg-red-500 text-white shadow-lg shadow-red-500/30'
                : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
            }`}
            title={micPermissionState !== 'granted' ? 'Allow Microphone' : isMuted ? 'Unmute' : 'Mute'}
          >
            <i className={`fa-solid ${isMuted || micPermissionState !== 'granted' ? 'fa-microphone-slash' : 'fa-microphone'}`}></i>
          </button>

          <button
            type="button"
            aria-label="End Call"
            data-testid="call-end-btn"
            onClick={handleEnd}
            className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center text-xl shadow-xl shadow-red-600/40 transform active:scale-95 transition-all cursor-pointer"
            title="End Call"
          >
            <i className="fa-solid fa-phone-slash"></i>
          </button>

          {activeCall.type === 'video' && (
            <button
              type="button"
              aria-label={isVideoEnabled ? 'Turn off camera' : 'Turn on camera'}
              onClick={toggleVideo}
              className={`w-12 h-12 rounded-full flex items-center justify-center text-lg transition-all cursor-pointer ${
                !isVideoEnabled || camPermissionState !== 'granted'
                  ? 'bg-red-500 text-white'
                  : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
              }`}
              title={camPermissionState !== 'granted' ? 'Allow Camera' : isVideoEnabled ? 'Turn off video' : 'Turn on video'}
            >
              <i className={`fa-solid ${isVideoEnabled && camPermissionState === 'granted' ? 'fa-video' : 'fa-video-slash'}`}></i>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
