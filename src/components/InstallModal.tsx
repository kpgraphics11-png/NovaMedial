import React, { useEffect, useState } from 'react';
import { api } from '../services/api.ts';
import {
  NOVA_LOGO_FALLBACK_SVG,
  resolveAppLinkCandidates,
  resolveAppLogoUrl
} from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';

interface InstallModalProps {
  isOpen: boolean;
  isAdmin?: boolean;
  onClose: () => void;
  deferredPrompt: any;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  onOpenWhatsAppInsideNova?: (phone?: string, text?: string) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const InstallModal: React.FC<InstallModalProps> = ({
  isOpen,
  isAdmin = false,
  onClose,
  deferredPrompt,
  onOpenInAppUrl,
  onOpenWhatsAppInsideNova,
  onShowToast
}) => {
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [activeTab, setActiveTab] = useState<'webapk' | 'apk' | 'zip'>('webapk');
  const [copiedLink, setCopiedLink] = useState(false);
  const [linkMode, setLinkMode] = useState<'active' | 'shared'>('active');
  const [downloadMeta, setDownloadMeta] = useState<{
    apkAvailable: boolean;
    apkSizeBytes: number;
    zipAvailable: boolean;
    zipSizeBytes: number;
  } | null>(null);

  useBackInterceptor(isOpen && isAdmin, onClose);

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    api.getDownloadInfo().then((info) => {
      if (info) {
        setDownloadMeta({
          apkAvailable: info.apkAvailable,
          apkSizeBytes: info.apkSizeBytes,
          zipAvailable: info.zipAvailable,
          zipSizeBytes: info.zipSizeBytes
        });
      }
    });
  }, [isOpen, isAdmin]);

  if (!isOpen || !isAdmin) return null;

  const isStandaloneInstalled =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const isIOS =
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const linkInfo = resolveAppLinkCandidates(currentOrigin);
  const hasSeparateActiveOrigin =
    !!linkInfo.activeOriginUrl && linkInfo.activeOriginUrl !== linkInfo.sharedPublicUrl;

  const selectedPhoneUrl =
    hasSeparateActiveOrigin && linkMode === 'active'
      ? linkInfo.activeOriginUrl!
      : linkInfo.sharedPublicUrl;

  const installLandingUrl = `${selectedPhoneUrl}/install`;
  const directApkAbsoluteUrl = `${selectedPhoneUrl}/api/download/app-apk`;
  const directZipAbsoluteUrl = `${selectedPhoneUrl}/api/download/app-zip`;

  const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(
    selectedPhoneUrl
  )}&margin=8`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(
    `Open NOVA Social Universe in Chrome or Safari: ${selectedPhoneUrl}`
  )}`;

  const formatMb = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '';
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  // 1-Tap Native PWA / WebAPK install
  const handleNativeInstall = async () => {
    const promptObj =
      deferredPrompt || (typeof window !== 'undefined' ? (window as any).__novaDeferredPrompt : null);
    if (promptObj) {
      try {
        await promptObj.prompt();
        const choice = await promptObj.userChoice;
        if (choice?.outcome === 'accepted') {
          onShowToast('NOVA Phone App installation started!', 'success');
          onClose();
          return;
        }
      } catch {}
    }
    onShowToast(
      isIOS
        ? 'Tap Share at the bottom of Safari, then select "Add to Home Screen".'
        : 'Open the App Link below in Google Chrome, tap Menu (⋮) and choose "Install app".',
      'info'
    );
  };

  const handleCopyText = async (textToCopy: string, label: string) => {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      }
    } catch {}

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = textToCopy;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {}
    }

    if (copied) {
      setCopiedLink(true);
      onShowToast(`${label} copied!`, 'success');
      setTimeout(() => setCopiedLink(false), 3000);
    } else {
      onShowToast('Tap and hold the link box to copy it.', 'info');
    }
  };

  const handleOpenLinkInTab = (targetUrl: string) => {
    if (onOpenInAppUrl) {
      onClose();
      onOpenInAppUrl(targetUrl, 'NOVA App Link');
      return;
    }
    handleCopyText(targetUrl, 'App Link');
  };

  // Reliable Blob download with verification (works in desktop/mobile Chrome and handles iframe sandbox cleanly)
  const handleReliableDownload = async (
    url: string,
    filename: string,
    setBusy: (val: boolean) => void
  ) => {
    setBusy(true);
    onShowToast(`Preparing ${filename} download...`, 'info');
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Server returned ${res.status}`);
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error('Server returned web page instead of installer file.');
      }

      const blob = await res.blob();
      if (blob.size < 10000) {
        throw new Error(`File incomplete (${blob.size} bytes).`);
      }

      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setTimeout(() => {
        window.URL.revokeObjectURL(blobUrl);
      }, 15000);

      onShowToast(`Downloaded ${filename} (${formatMb(blob.size)})!`, 'success');
    } catch (err: any) {
      onShowToast(
        err?.message
          ? `${err.message} Tap "Open Direct Download in Browser" below.`
          : 'Download blocked in preview frame. Tap "Open Direct Download in Browser" below.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Install NOVA Phone App"
    >
      <div className="relative w-full max-w-md bg-white dark:bg-[#0d131f] rounded-3xl border border-purple-500/30 p-4 sm:p-6 shadow-2xl space-y-4 text-gray-900 dark:text-white max-h-[92dvh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-pink-500 p-0.5 shadow-md flex items-center justify-center flex-shrink-0">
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
                className="w-full h-full rounded-2xl object-cover"
              />
            </div>
            <div>
              <h3 className="font-bold text-base font-display">Install &amp; Download NOVA</h3>
              <p className="text-[11px] text-emerald-500 dark:text-emerald-400 font-medium">
                Live Mobile App • Latest Logo &amp; Auto-Updates
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Install Modal"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-gray-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Clear Install Tabs */}
        <div
          className={`grid ${downloadMeta?.apkAvailable ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-2xl bg-gray-100 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700/50 text-[11px]`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('webapk')}
            className={`py-2 px-1.5 rounded-xl font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'webapk'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <i className="fa-solid fa-mobile-screen-button text-xs"></i>
            <span>Phone App</span>
          </button>
          {downloadMeta?.apkAvailable && (
            <button
              type="button"
              onClick={() => setActiveTab('apk')}
              className={`py-2 px-1.5 rounded-xl font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                activeTab === 'apk'
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <i className="fa-brands fa-android text-sm"></i>
              <span>Android APK</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('zip')}
            className={`py-2 px-1.5 rounded-xl font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
              activeTab === 'zip'
                ? 'bg-purple-600 text-white shadow-md'
                : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <i className="fa-solid fa-file-zipper text-xs"></i>
            <span>App ZIP</span>
          </button>
        </div>

        {/* TAB 1: PHONE APP LINK & 1-TAP INSTALL */}
        {activeTab === 'webapk' && (
          <div className="space-y-4 animate-fade-in">
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5 text-xs">
              <p className="font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <i className="fa-solid fa-circle-check"></i>
                <span>Works on Every Android &amp; iPhone • Zero Warning</span>
              </p>
              <p className="text-[11px] text-gray-700 dark:text-gray-300 leading-relaxed">
                Install directly in Chrome or Safari for full-screen app mode, the latest NOVA icon, instant login, and automatic updates.
              </p>
            </div>

            {!isStandaloneInstalled ? (
              <button
                type="button"
                onClick={handleNativeInstall}
                className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:opacity-95 text-white font-black text-xs sm:text-sm shadow-xl shadow-emerald-600/30 flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
              >
                <i className="fa-solid fa-mobile-screen-button text-lg"></i>
                <span>
                  {deferredPrompt
                    ? '1-Tap Install App on Phone'
                    : isIOS
                    ? 'Install on iPhone (Safari Guide)'
                    : 'Install NOVA App Now'}
                </span>
              </button>
            ) : (
              <div className="p-3 rounded-2xl bg-emerald-600/20 border border-emerald-500/40 text-center text-xs font-bold text-emerald-300 flex items-center justify-center gap-2">
                <i className="fa-solid fa-check-double"></i>
                <span>NOVA is already installed on this device!</span>
              </div>
            )}

            {/* Working App Link Card with Active/Shared Switcher */}
            <div className="p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/20 space-y-3 text-center">
              {hasSeparateActiveOrigin && (
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-gray-900/80 border border-purple-500/20 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setLinkMode('active')}
                    className={`py-1.5 px-2 rounded-lg font-bold transition-all cursor-pointer ${
                      linkMode === 'active'
                        ? 'bg-purple-600 text-white'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    Active Live Link
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinkMode('shared')}
                    className={`py-1.5 px-2 rounded-lg font-bold transition-all cursor-pointer ${
                      linkMode === 'shared'
                        ? 'bg-purple-600 text-white'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    Shared App Link
                  </button>
                </div>
              )}

              <div className="text-left">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-300">
                    {hasSeparateActiveOrigin && linkMode === 'active'
                      ? 'Current Live App Link'
                      : 'Official Public Phone Link'}
                  </p>
                  <span className="text-[10px] text-emerald-400 font-semibold flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                    Live
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenLinkInTab(selectedPhoneUrl)}
                  className="block w-full text-left px-3 py-2 rounded-xl bg-gray-900 border border-purple-500/30 text-[11px] font-mono text-purple-200 hover:text-white underline break-all cursor-pointer"
                >
                  {selectedPhoneUrl}
                </button>
                {hasSeparateActiveOrigin && linkMode === 'shared' && (
                  <p className="text-[10px] text-amber-400 mt-1.5 leading-snug">
                    Note: If Shared App Link shows 404 before publishing, switch to &quot;Active Live Link&quot; or click Share in AI Studio.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenLinkInTab(selectedPhoneUrl)}
                  className="py-2.5 px-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow-md transition-all active:scale-95 cursor-pointer"
                >
                  <i className="fa-solid fa-arrow-up-right-from-square"></i>
                  <span>Open</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyText(selectedPhoneUrl, 'App Link')}
                  className="py-2.5 px-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow-md transition-all active:scale-95 cursor-pointer"
                >
                  <i className={`fa-solid ${copiedLink ? 'fa-check' : 'fa-copy'}`}></i>
                  <span>{copiedLink ? 'Copied!' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const shareText = `Open NOVA Social Universe in Chrome or Safari: ${selectedPhoneUrl}`;
                    if (onOpenWhatsAppInsideNova) {
                      onClose();
                      onOpenWhatsAppInsideNova('', shareText);
                    } else if (onOpenInAppUrl) {
                      onClose();
                      onOpenInAppUrl(whatsappUrl, 'WhatsApp');
                    } else {
                      handleCopyText(shareText, 'WhatsApp Invite');
                    }
                  }}
                  className="py-2.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow-md transition-all cursor-pointer"
                >
                  <i className="fa-brands fa-whatsapp text-sm"></i>
                  <span>Share</span>
                </button>
              </div>

              <div className="w-36 h-36 mx-auto bg-white p-2 rounded-2xl shadow-lg border-2 border-purple-400/40 flex items-center justify-center">
                <img
                  src={qrCodeUrl}
                  alt="QR Code to Open NOVA App"
                  className="w-full h-full object-contain"
                  loading="lazy"
                />
              </div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Scan QR with your phone camera, open in Chrome/Safari, and tap Install app.
              </p>
            </div>

            {/* Quick Direct APK Download Shortcut (only shown if fresh APK exists) */}
            {downloadMeta?.apkAvailable && (
              <button
                type="button"
                onClick={() => setActiveTab('apk')}
                className="w-full py-2.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-600 dark:text-amber-300 font-bold text-xs flex items-center justify-between gap-2 transition-all cursor-pointer"
              >
                <span className="flex items-center gap-2 text-left">
                  <i className="fa-brands fa-android text-base flex-shrink-0"></i>
                  <span>Android .APK Installer</span>
                </span>
                <span className="text-[11px] underline whitespace-nowrap flex-shrink-0">
                  Download {downloadMeta?.apkSizeBytes ? `(${formatMb(downloadMeta.apkSizeBytes)})` : ''} →
                </span>
              </button>
            )}
          </div>
        )}

        {/* TAB 2: ANDROID APK DIRECT DOWNLOAD */}
        {activeTab === 'apk' && (
          <div className="space-y-4 animate-fade-in">
            <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 space-y-1.5 text-xs">
              <p className="font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <i className="fa-brands fa-android"></i>
                <span>
                  Android APK Package{' '}
                  {downloadMeta?.apkSizeBytes ? `(${formatMb(downloadMeta.apkSizeBytes)})` : ''}
                </span>
              </p>
              <p className="text-[11px] text-gray-700 dark:text-gray-200 leading-relaxed">
                Tap below to download <code>nova-universe.apk</code> directly to your device. If your preview frame blocks file downloads, use the &quot;Open Direct Download in Browser&quot; button right below it.
              </p>
            </div>

            <button
              type="button"
              disabled={downloadingApk}
              onClick={() =>
                handleReliableDownload(api.getDownloadApkUrl(), 'nova-universe.apk', setDownloadingApk)
              }
              className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-amber-600 to-orange-600 hover:opacity-95 disabled:opacity-60 text-white font-bold text-xs sm:text-sm shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
            >
              <i className={`fa-solid ${downloadingApk ? 'fa-spinner fa-spin' : 'fa-download'} text-base`}></i>
              <span>{downloadingApk ? 'Downloading APK...' : 'Download Android APK (nova-universe.apk)'}</span>
            </button>

            <a
              href={directApkAbsoluteUrl}
              download="nova-universe.apk"
              className="w-full py-2.5 px-4 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <i className="fa-solid fa-file-arrow-down text-amber-400"></i>
              <span>Direct APK File Link</span>
            </a>

            <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-800 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-gray-500 dark:text-gray-400">Mobile Installer Page</span>
                <button
                  type="button"
                  onClick={() => handleCopyText(installLandingUrl, 'Installer Link')}
                  className="text-purple-400 hover:text-purple-300 font-bold cursor-pointer"
                >
                  Copy /install Link
                </button>
              </div>
              <p className="text-[11px] font-mono text-gray-600 dark:text-gray-300 break-all">
                {directApkAbsoluteUrl}
              </p>
            </div>
          </div>
        )}

        {/* TAB 3: SOURCE & APP PACKAGE (.ZIP) */}
        {activeTab === 'zip' && (
          <div className="space-y-4 animate-fade-in">
            <div className="p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/30 space-y-1.5 text-xs">
              <p className="font-bold text-purple-600 dark:text-purple-300 flex items-center gap-1.5">
                <i className="fa-solid fa-file-zipper"></i>
                <span>
                  Complete NOVA Package (.zip){' '}
                  {downloadMeta?.zipSizeBytes ? `(${formatMb(downloadMeta.zipSizeBytes)})` : ''}
                </span>
              </p>
              <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                Download the complete bundled NOVA application archive directly to your device.
              </p>
            </div>

            <button
              type="button"
              disabled={downloadingZip}
              onClick={() =>
                handleReliableDownload(api.getDownloadZipUrl(), 'nova-social-app.zip', setDownloadingZip)
              }
              className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 hover:opacity-95 disabled:opacity-60 text-white font-bold text-xs sm:text-sm shadow-xl shadow-purple-600/30 flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
            >
              <i className={`fa-solid ${downloadingZip ? 'fa-spinner fa-spin' : 'fa-download'} text-base`}></i>
              <span>{downloadingZip ? 'Downloading ZIP...' : 'Download Full App Package (.zip)'}</span>
            </button>

            <a
              href={directZipAbsoluteUrl}
              download="nova-social-app.zip"
              className="w-full py-2.5 px-4 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <i className="fa-solid fa-file-arrow-down text-purple-400"></i>
              <span>Direct ZIP Archive Link</span>
            </a>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-gray-200 dark:bg-gray-800 hover:bg-gray-300 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-semibold transition-colors cursor-pointer"
        >
          Close
        </button>
      </div>
    </div>
  );
};
