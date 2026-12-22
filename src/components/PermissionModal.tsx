import React, { useState } from 'react';

import { diagnoseCallMediaFailure } from '../utils/socialLogic.ts';

interface PermissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const PermissionModal: React.FC<PermissionModalProps> = ({
  isOpen,
  onClose,
  onShowToast
}) => {
  const [requesting, setRequesting] = useState(false);
  const [diagnosis, setDiagnosis] = useState<{
    headline: string;
    detail: string;
    shouldShowOpenTab: boolean;
  } | null>(null);

  if (!isOpen) return null;

  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const detectHardware = async (): Promise<{ hasMic?: boolean; hasCam?: boolean }> => {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
        return {};
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      if (!Array.isArray(list) || list.length === 0) return {};
      return {
        hasMic: list.some((d) => d.kind === 'audioinput'),
        hasCam: list.some((d) => d.kind === 'videoinput')
      };
    } catch {
      return {};
    }
  };

  const handleRequestMedia = async () => {
    if (requesting) return;
    setRequesting(true);
    const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const diag = diagnoseCallMediaFailure({
          err: new Error('mediaDevices unavailable'),
          callType: 'video',
          isSecureContext: isSecure,
          isInIframe
        });
        setDiagnosis(diag);
        onShowToast(diag.toastMessage, 'error');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        stream.getTracks().forEach((t) => t.stop());
        setDiagnosis(null);
        onShowToast('Microphone & Camera permissions granted!', 'success');
        onClose();
      } catch {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          audioStream.getTracks().forEach((t) => t.stop());
          setDiagnosis(null);
          onShowToast('Microphone permission granted!', 'success');
          onClose();
        } catch (err: any) {
          const hw = await detectHardware();
          const diag = diagnoseCallMediaFailure({
            err,
            callType: 'video',
            isSecureContext: isSecure,
            isInIframe,
            hasMicHardware: hw.hasMic,
            hasCamHardware: hw.hasCam
          });
          setDiagnosis({
            headline: diag.headline,
            detail: diag.detail,
            shouldShowOpenTab: diag.shouldShowOpenTab
          });
          onShowToast(diag.toastMessage, 'error');
        }
      }
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-gray-900 border border-purple-500/40 rounded-3xl p-6 text-center shadow-2xl">
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-tr from-purple-600 to-pink-500 text-white flex items-center justify-center text-3xl shadow-lg shadow-purple-500/30">
          <i className="fa-solid fa-headset"></i>
        </div>

        <h3 className="text-xl font-bold font-display text-white">
          {diagnosis ? diagnosis.headline : 'Call & Audio Permission Required'}
        </h3>
        <p className="text-xs text-gray-300 mt-2 leading-relaxed">
          {diagnosis
            ? diagnosis.detail
            : 'Microphone and camera access are required so your voice and video come through clearly during calls.'}
        </p>

        <div className="mt-5 space-y-2">
          <button
            type="button"
            disabled={requesting}
            onClick={handleRequestMedia}
            className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 disabled:opacity-60 text-white font-bold text-sm shadow-lg shadow-emerald-500/30 flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer"
          >
            <i className={`fa-solid ${requesting ? 'fa-spinner fa-spin' : 'fa-circle-check'}`}></i>
            <span>{requesting ? 'Requesting Access...' : 'Allow Permission Now'}</span>
          </button>

          {(diagnosis?.shouldShowOpenTab || isInIframe) && typeof window !== 'undefined' && (
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 rounded-xl bg-purple-600/20 hover:bg-purple-600/30 border border-purple-400/40 text-purple-200 font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
            >
              <i className="fa-solid fa-arrow-up-right-from-square"></i>
              <span>Open NOVA in Full Browser Tab</span>
            </a>
          )}
        </div>

        <div className="mt-4 p-3 bg-gray-800/80 rounded-2xl border border-gray-700 text-left text-xs text-gray-400 space-y-1.5">
          <p>
            <i className="fa-solid fa-lock text-purple-400 mr-1.5"></i> If no browser popup appears, tap the <b>Lock / Tune</b> icon in the address bar.
          </p>
          <p>
            <i className="fa-solid fa-microphone text-purple-400 mr-1.5"></i> Set both <b>Microphone & Camera</b> permissions to <b>Allow</b>.
          </p>
          <p>
            <i className="fa-solid fa-shield-halved text-purple-400 mr-1.5"></i> Use an <b>https://</b> full tab if embedded preview permissions are restricted.
          </p>
        </div>

        <div className="flex gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 font-medium text-xs cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
