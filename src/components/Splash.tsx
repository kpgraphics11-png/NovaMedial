import React, { useEffect, useState } from 'react';
import { NOVA_LOGO_FALLBACK_SVG, resolveAppLogoUrl } from '../utils/socialLogic.ts';

interface SplashProps {
  onFinish: () => void;
}

export const Splash: React.FC<SplashProps> = ({ onFinish }) => {
  const [showPowered, setShowPowered] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => {
      setShowPowered(true);
    }, 60);

    const t2 = setTimeout(() => {
      setFadeOut(true);
    }, 280);

    const t3 = setTimeout(() => {
      onFinish();
    }, 480);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [onFinish]);

  return (
    <div
      className={`fixed inset-0 z-50 bg-[#070a12] flex flex-col items-center justify-center transition-opacity duration-200 pointer-events-none ${
        fadeOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div className="relative flex flex-col items-center">
        {/* Animated Brand Glow */}
        <div className="absolute -inset-6 bg-gradient-to-r from-purple-600 via-pink-600 to-indigo-600 rounded-full blur-3xl opacity-35 animate-pulse"></div>

        {/* Official NOVA Logo Badge */}
        <div className="relative w-32 h-32 sm:w-40 sm:h-40 rounded-3xl bg-[#141720] shadow-2xl shadow-purple-600/40 overflow-hidden flex items-center justify-center border border-purple-500/35">
          <img
            src={resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.dataset.fallbackTried) {
                img.dataset.fallbackTried = '1';
                img.src = NOVA_LOGO_FALLBACK_SVG;
              }
            }}
            alt="NOVA Universe Logo"
            className="w-full h-full object-cover"
          />
        </div>

        <h1 className="mt-5 text-4xl sm:text-5xl font-black tracking-tight font-display bg-gradient-to-r from-purple-300 via-pink-300 to-indigo-300 bg-clip-text text-transparent">
          NOVA
        </h1>
        <p className="text-xs sm:text-sm text-gray-400 tracking-widest font-semibold mt-1 uppercase">
          Social Universe
        </p>

        {/* "Powered by park.co.in" Tag */}
        <div
          className={`mt-8 text-xs text-gray-400 tracking-wide transition-opacity duration-200 flex items-center gap-1.5 ${
            showPowered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span>Powered by</span>
          <span className="font-bold text-purple-300 bg-purple-500/15 px-3 py-1 rounded-full border border-purple-500/30 shadow-sm">
            park.co.in
          </span>
        </div>
      </div>
    </div>
  );
};
