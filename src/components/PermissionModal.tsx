import React from 'react';

import { classifyMediaPermissionError } from '../utils/socialLogic.ts';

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
  if (!isOpen) return null;

  const handleRequestMedia = async () => {
    const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const classified = classifyMediaPermissionError(new Error('mediaDevices unavailable'), {
        isSecureContext: isSecure
      });
      onShowToast(classified.reason, 'error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      stream.getTracks().forEach((t) => t.stop());
      onShowToast('Microphone & Camera permissions granted!', 'success');
      onClose();
    } catch {
      // Try audio only
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioStream.getTracks().forEach((t) => t.stop());
        onShowToast('Microphone permission granted!', 'success');
        onClose();
      } catch (err: any) {
        const classified = classifyMediaPermissionError(err, { isSecureContext: isSecure });
        onShowToast(classified.reason, 'error');
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-gray-900 border border-purple-500/40 rounded-3xl p-6 text-center shadow-2xl">
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-tr from-purple-600 to-pink-500 text-white flex items-center justify-center text-3xl shadow-lg shadow-purple-500/30">
          <i className="fa-solid fa-headset"></i>
        </div>

        <h3 className="text-xl font-bold font-display text-white">
          Call & Audio Permission Required
        </h3>
        <p className="text-xs text-gray-300 mt-2 leading-relaxed">
          Microphone and camera access are required so your voice and video come through clearly during calls.
        </p>

        <div className="mt-5 space-y-2">
          <button
            type="button"
            onClick={handleRequestMedia}
            className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-bold text-sm shadow-lg shadow-emerald-500/30 flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer"
          >
            <i className="fa-solid fa-circle-check"></i>
            <span>Allow Permission Now</span>
          </button>
        </div>

        <div className="mt-4 p-3 bg-gray-800/80 rounded-2xl border border-gray-700 text-left text-xs text-gray-400 space-y-1.5">
          <p>
            <i className="fa-solid fa-lock text-purple-400 mr-1.5"></i> If no browser popup appears, tap the <b>Lock</b> icon in the address bar.
          </p>
          <p>
            <i className="fa-solid fa-microphone text-purple-400 mr-1.5"></i> Set both <b>Microphone & Camera</b> permissions to <b>Allow</b>.
          </p>
          <p>
            <i className="fa-solid fa-shield-halved text-purple-400 mr-1.5"></i> Open the app on an <b>https://</b> link so your browser does not block media permissions.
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
