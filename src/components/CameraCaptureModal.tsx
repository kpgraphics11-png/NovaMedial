import React, { useEffect, useRef, useState } from 'react';
import { MEDIA_EFFECTS } from '../utils/mediaEffects.ts';
import { normalizeRecordedVideoMime } from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { SmartVideo } from './SmartVideo.tsx';

interface CameraCaptureModalProps {
  isOpen: boolean;
  mode?: 'both' | 'photo' | 'video';
  initialFilter?: string;
  title?: string;
  onClose: () => void;
  onCapture: (result: { mediaUrl: string; isVideo: boolean; durationSec?: number; filter: string }) => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  isOpen,
  mode = 'both',
  initialFilter = 'none',
  title = 'NOVA Camera Studio',
  onClose,
  onCapture
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [captureKind, setCaptureKind] = useState<'photo' | 'video'>(mode === 'video' ? 'video' : 'photo');
  const [selectedFilter, setSelectedFilter] = useState<string>(initialFilter || 'none');
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [previewMedia, setPreviewMedia] = useState<{ mediaUrl: string; isVideo: boolean; durationSec?: number } | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  useBackInterceptor(isOpen, onClose);

  const stopStream = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {}
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
  };

  const startCamera = async (targetFacing: 'user' | 'environment', needAudio: boolean) => {
    stopStream();
    setCameraError(null);
    setIsStarting(true);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setIsStarting(false);
      setCameraError('Camera access is not supported in this browser/device environment. Please upload from Gallery instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: targetFacing,
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 }
        },
        audio: needAudio
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch {
      if (needAudio) {
        // Fallback without microphone if audio permission was denied
        try {
          const videoOnlyStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: targetFacing }
          });
          streamRef.current = videoOnlyStream;
          if (videoRef.current) {
            videoRef.current.srcObject = videoOnlyStream;
            await videoRef.current.play().catch(() => {});
          }
          setIsStarting(false);
          return;
        } catch {}
      }
      setCameraError('Camera permission is blocked or no camera was detected. Allow camera permission or pick a file from Gallery.');
    } finally {
      setIsStarting(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setPreviewMedia(null);
      setIsRecording(false);
      setRecordSeconds(0);
      setCameraError(null);
      return;
    }
    setCaptureKind(mode === 'video' ? 'video' : 'photo');
    setSelectedFilter(initialFilter || 'none');
    setPreviewMedia(null);
    startCamera(facingMode, mode === 'video');
    return () => stopStream();
  }, [isOpen, facingMode, mode]);

  // Acquire audio stream cleanly when user switches Photo -> Video in 'both' mode
  useEffect(() => {
    if (!isOpen || previewMedia || isRecording || mode !== 'both') return;
    if (captureKind === 'video' && streamRef.current && streamRef.current.getAudioTracks().length === 0) {
      startCamera(facingMode, true);
    }
  }, [captureKind]);

  if (!isOpen) return null;

  const takePhoto = () => {
    const videoEl = videoRef.current;
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return;
    const canvas = document.createElement('canvas');
    const maxW = 1080;
    const scale = Math.min(1, maxW / videoEl.videoWidth);
    canvas.width = Math.round(videoEl.videoWidth * scale);
    canvas.height = Math.round(videoEl.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (selectedFilter && selectedFilter !== 'none') {
      ctx.filter = selectedFilter;
    }
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    setPreviewMedia({ mediaUrl: dataUrl, isVideo: false });
    stopStream();
  };

  const startRecording = async () => {
    if (!streamRef.current) return;
    // Ensure audio track if switching from photo mode
    if (streamRef.current.getAudioTracks().length === 0) {
      await startCamera(facingMode, true);
    }
    const activeStream = streamRef.current;
    if (!activeStream) return;

    // Wait briefly until live video stream actually has decoded frames (avoids black 0-frame recordings)
    const videoEl = videoRef.current;
    if (videoEl && (videoEl.readyState < 2 || videoEl.videoWidth === 0)) {
      await new Promise<void>((resolve) => {
        let elapsed = 0;
        const poll = setInterval(() => {
          elapsed += 60;
          if ((videoEl.readyState >= 2 && videoEl.videoWidth > 0) || elapsed >= 1500) {
            clearInterval(poll);
            resolve();
          }
        }, 60);
      });
    }

    chunksRef.current = [];
    setRecordSeconds(0);
    setCameraError(null);

    try {
      const hasAudioTrack = activeStream.getAudioTracks().length > 0;
      const preferredTypes = hasAudioTrack
        ? [
            'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
            'video/mp4',
            'video/webm;codecs=vp8,opus',
            'video/webm;codecs=vp9,opus',
            'video/webm'
          ]
        : [
            'video/mp4;codecs=avc1.42E01E',
            'video/mp4',
            'video/webm;codecs=vp8',
            'video/webm;codecs=vp9',
            'video/webm'
          ];
      const mimeType = preferredTypes.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(activeStream, {
          ...(mimeType ? { mimeType } : {}),
          videoBitsPerSecond: 2_000_000,
          ...(hasAudioTrack ? { audioBitsPerSecond: 128_000 } : {}),
        });
      } catch {
        try {
          recorder = mimeType ? new MediaRecorder(activeStream, { mimeType }) : new MediaRecorder(activeStream);
        } catch {
          recorder = new MediaRecorder(activeStream);
        }
      }
      recorderRef.current = recorder;

      let startedAt = Date.now();
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };
      recorder.onstop = () => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setIsRecording(false);
        const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const cleanMime = normalizeRecordedVideoMime(recorder.mimeType || mimeType);
        const blob = new Blob(chunksRef.current, { type: cleanMime });
        if (!blob || blob.size < 128) {
          setCameraError('Recorded video stream was empty. Please allow camera frames to load or upload from Gallery.');
          stopStream();
          return;
        }
        // Always use a native clean container Blob URL for instant, large-file-safe <video> preview;
        // api.uploadMediaDataUrlOrBlob converts blob: URLs cleanly on publish.
        const blobUrl = URL.createObjectURL(blob);
        setPreviewMedia({
          mediaUrl: blobUrl,
          isVideo: true,
          durationSec
        });
        stopStream();
      };

      startedAt = Date.now();
      recorder.start(1000);
      setIsRecording(true);
      timerRef.current = setInterval(() => {
        setRecordSeconds((prev) => {
          if (prev + 1 >= 60) {
            try {
              recorderRef.current?.requestData();
              recorderRef.current?.stop();
            } catch {}
            return 60;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      setCameraError('Video recording is not supported on this browser. Please upload a recorded video from Gallery.');
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        if (recorderRef.current.state === 'recording') {
          recorderRef.current.requestData();
        }
        recorderRef.current.stop();
      } catch {}
    }
  };

  const handleRetake = () => {
    if (previewMedia?.mediaUrl?.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(previewMedia.mediaUrl);
      } catch {}
    }
    setPreviewMedia(null);
    setRecordSeconds(0);
    startCamera(facingMode, mode === 'video' || captureKind === 'video');
  };

  const handleUseMedia = () => {
    if (!previewMedia?.mediaUrl) return;
    onCapture({
      mediaUrl: previewMedia.mediaUrl,
      isVideo: previewMedia.isVideo,
      durationSec: previewMedia.durationSec,
      // Photo already baked filter onto canvas; video keeps filter CSS for playback
      filter: previewMedia.isVideo ? selectedFilter : 'none'
    });
    onClose();
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/95 flex flex-col justify-between text-white select-none"
      data-testid="camera-capture-modal"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 py-3.5 bg-gradient-to-b from-black/80 to-transparent">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <i className="fa-solid fa-xmark"></i>
          Close
        </button>
        <div className="flex items-center gap-2">
          {isRecording && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-600 text-xs font-bold animate-pulse">
              <span className="w-2 h-2 rounded-full bg-white"></span>
              REC {formatTimer(recordSeconds)}
            </span>
          )}
          <span className="text-sm font-bold tracking-tight">{title}</span>
        </div>
        <button
          type="button"
          disabled={isRecording || !!previewMedia}
          onClick={() => setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'))}
          className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <i className="fa-solid fa-camera-rotate"></i>
          Flip
        </button>
      </div>

      {/* Camera / Preview Viewport */}
      <div className="flex-1 flex items-center justify-center px-3 overflow-hidden relative">
        {cameraError ? (
          <div className="max-w-sm w-full bg-zinc-900 border border-zinc-800 rounded-2xl p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto text-xl">
              <i className="fa-solid fa-video-slash"></i>
            </div>
            <h4 className="text-base font-bold text-white">Camera Unavailable</h4>
            <p className="text-xs text-zinc-400 leading-relaxed">{cameraError}</p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => startCamera(facingMode, captureKind === 'video')}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white cursor-pointer"
              >
                Retry Camera
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                Use Gallery
              </button>
            </div>
          </div>
        ) : previewMedia ? (
          <div className="relative max-w-md w-full h-[60vh] max-h-[65vh] rounded-2xl overflow-hidden bg-black border border-white/10 flex items-center justify-center">
            {previewMedia.isVideo ? (
              <SmartVideo
                src={previewMedia.mediaUrl}
                controls
                autoPlay
                loop
                playsInline
                preload="auto"
                filter={selectedFilter}
                fallbackLabel="Recorded Video"
                className="w-full h-full max-h-[65vh] object-contain"
              />
            ) : (
              <img
                src={previewMedia.mediaUrl}
                alt="Captured preview"
                className="w-full max-h-[65vh] object-contain"
              />
            )}
          </div>
        ) : (
          <div className="relative max-w-md w-full max-h-[65vh] aspect-[3/4] rounded-2xl overflow-hidden bg-zinc-950 border border-white/10 flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              style={{
                filter: selectedFilter,
                transform: facingMode === 'user' ? 'scaleX(-1)' : 'none'
              }}
              className="w-full h-full object-cover"
            />
            {isStarting && (
              <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2 text-xs text-zinc-300">
                <i className="fa-solid fa-spinner fa-spin text-lg"></i>
                Starting camera...
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls: Filter Strip + Mode Toggle + Shutter */}
      <div className="px-4 pb-6 pt-3 bg-gradient-to-t from-black via-black/90 to-transparent space-y-3">
        {!cameraError && (
          <div className="flex gap-2 overflow-x-auto pb-1 justify-start sm:justify-center">
            {MEDIA_EFFECTS.map((effect) => (
              <button
                key={effect.id}
                type="button"
                onClick={() => setSelectedFilter(effect.filter)}
                className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap border transition-all cursor-pointer flex items-center gap-1.5 ${
                  selectedFilter === effect.filter
                    ? 'bg-white text-zinc-900 border-white'
                    : 'bg-white/10 text-zinc-200 border-white/15 hover:bg-white/20'
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${effect.badgeColor}`}></span>
                {effect.label}
              </button>
            ))}
          </div>
        )}

        {previewMedia ? (
          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={handleRetake}
              className="px-5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-white cursor-pointer flex items-center gap-2"
            >
              <i className="fa-solid fa-rotate-left"></i>
              Retake
            </button>
            <button
              type="button"
              onClick={handleUseMedia}
              className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-sm font-bold text-white cursor-pointer flex items-center gap-2 shadow-lg"
            >
              <i className="fa-solid fa-check"></i>
              Use {previewMedia.isVideo ? 'Video' : 'Photo'}
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            {mode === 'both' && !isRecording && (
              <div className="inline-flex bg-white/10 p-1 rounded-full">
                <button
                  type="button"
                  onClick={() => setCaptureKind('photo')}
                  className={`px-4 py-1 rounded-full text-xs font-bold cursor-pointer ${
                    captureKind === 'photo' ? 'bg-white text-zinc-900' : 'text-zinc-300'
                  }`}
                >
                  Photo
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureKind('video')}
                  className={`px-4 py-1 rounded-full text-xs font-bold cursor-pointer ${
                    captureKind === 'video' ? 'bg-red-500 text-white' : 'text-zinc-300'
                  }`}
                >
                  Video
                </button>
              </div>
            )}

            <div className="flex items-center justify-center">
              {captureKind === 'photo' ? (
                <button
                  type="button"
                  disabled={!!cameraError || isStarting}
                  onClick={takePhoto}
                  data-testid="camera-shutter-photo"
                  className="w-16 h-16 rounded-full border-4 border-white flex items-center justify-center bg-white/20 hover:bg-white/30 active:scale-95 transition-all disabled:opacity-40 cursor-pointer"
                  title="Capture Photo"
                >
                  <span className="w-12 h-12 rounded-full bg-white"></span>
                </button>
              ) : isRecording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  data-testid="camera-shutter-stop"
                  className="w-16 h-16 rounded-full border-4 border-white flex items-center justify-center bg-red-600 hover:bg-red-700 active:scale-95 transition-all cursor-pointer"
                  title="Stop Recording"
                >
                  <span className="w-6 h-6 rounded-sm bg-white"></span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!!cameraError || isStarting}
                  onClick={startRecording}
                  data-testid="camera-shutter-video"
                  className="w-16 h-16 rounded-full border-4 border-white flex items-center justify-center bg-white/15 hover:bg-white/25 active:scale-95 transition-all disabled:opacity-40 cursor-pointer"
                  title="Start Video Recording"
                >
                  <span className="w-12 h-12 rounded-full bg-red-500"></span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
