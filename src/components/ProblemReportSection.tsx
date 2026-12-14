import React, { useEffect, useState } from 'react';
import { ProblemReportRecord, User } from '../types/index.ts';
import { api } from '../services/api.ts';

interface ProblemReportSectionProps {
  currentUser: User;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onOpenMap: () => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
}

const REPORT_CATEGORIES = [
  'Bug / Glitch',
  'Search / Site Opening',
  'Video / Story / Audio',
  'Account / Login',
  'Safety / Harassment',
  'Feature Request'
];

export const ProblemReportSection: React.FC<ProblemReportSectionProps> = ({
  currentUser,
  onShowToast,
  onOpenMap,
  onOpenInAppUrl
}) => {
  const [category, setCategory] = useState(REPORT_CATEGORIES[0]);
  const [message, setMessage] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [photoName, setPhotoName] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [myReports, setMyReports] = useState<ProblemReportRecord[]>([]);
  const [lastGmailUrl, setLastGmailUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    api.getMyProblemReports(currentUser.uid).then((list) => {
      if (active) setMyReports(list);
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser.uid]);

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onShowToast('Please choose a valid image file (PNG, JPG, WEBP).', 'error');
      return;
    }
    if (file.size > 7 * 1024 * 1024) {
      onShowToast('Photo is too large. Please select an image under 7 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoDataUrl(reader.result);
        setPhotoName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = message.trim();
    if (!clean) {
      onShowToast('Please write details of the problem before sending.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.submitProblemReport({
        uid: currentUser.uid,
        category,
        message: clean,
        photoDataUrl
      });
      setMyReports((prev) => [res.report, ...prev]);
      setLastGmailUrl(res.gmailComposeUrl);
      setMessage('');
      setPhotoDataUrl(undefined);
      setPhotoName('');
      onShowToast(
        res.report.emailSent
          ? 'Problem report sent to Admin Gmail (parknovaserver@gmail.com)!'
          : 'Problem report saved & queued for parknovaserver@gmail.com!',
        'success'
      );
    } catch (err: any) {
      onShowToast(err?.message || 'Could not submit report.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 mt-5">
      {/* Shortcut Card to Live Map */}
      <div className="bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center justify-center shrink-0">
            <i className="fa-solid fa-compass text-lg"></i>
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-zinc-950 dark:text-white">Live Location Map</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              See your live location pin on OpenStreetMap &amp; search any place.
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="info-open-map-btn"
          onClick={onOpenMap}
          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0 cursor-pointer transition"
        >
          Open Map
        </button>
      </div>

      {/* Report a Problem Form (Photo + Text -> Admin Gmail parknovaserver@gmail.com) */}
      <div
        data-testid="problem-report-section"
        className="bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-500 flex items-center justify-center shrink-0">
            <i className="fa-solid fa-triangle-exclamation text-lg"></i>
          </div>
          <div>
            <h3 className="text-base font-bold text-zinc-950 dark:text-white">
              Report a Problem (Photo + Text to Admin Gmail)
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Facing an issue? Write what happened and attach a screenshot photo — it sends directly to <span className="font-mono font-semibold text-zinc-700 dark:text-zinc-200">parknovaserver@gmail.com</span> &amp; Admin Inbox.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5">
              Issue Category
            </label>
            <div className="flex flex-wrap gap-1.5">
              {REPORT_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    category === cat
                      ? 'bg-purple-600 text-white shadow-sm'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="problem-report-textarea"
              className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5"
            >
              Describe Your Problem
            </label>
            <textarea
              id="problem-report-textarea"
              data-testid="problem-report-textarea"
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Explain what problem you are facing..."
              className="w-full rounded-xl bg-zinc-50 dark:bg-[#191A22] border border-zinc-200 dark:border-zinc-700 px-3.5 py-2.5 text-sm text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          {/* Photo / Screenshot Attachment */}
          <div className="space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Attach Photo / Screenshot (Optional)
            </label>
            <div className="flex items-center gap-3 flex-wrap">
              <label className="px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-2 cursor-pointer transition">
                <i className="fa-solid fa-image text-sm text-purple-500"></i>
                <span>{photoDataUrl ? 'Change Photo' : 'Upload Photo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  data-testid="problem-report-photo-input"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
              </label>
              {photoName && (
                <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate max-w-[200px]">
                  {photoName}
                </span>
              )}
              {photoDataUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoDataUrl(undefined);
                    setPhotoName('');
                  }}
                  className="text-xs font-semibold text-rose-500 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <i className="fa-solid fa-trash-can text-xs"></i>
                  Remove
                </button>
              )}
            </div>

            {photoDataUrl && (
              <div className="mt-2 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-700 bg-black/50 max-h-52 flex items-center justify-center">
                <img
                  src={photoDataUrl}
                  alt="Attached problem screenshot"
                  data-testid="problem-report-photo-preview"
                  className="max-h-52 object-contain"
                />
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="submit"
              disabled={submitting}
              data-testid="problem-report-submit"
              className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:opacity-95 disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition"
            >
              {submitting ? <i className="fa-solid fa-spinner fa-spin text-sm"></i> : <i className="fa-solid fa-paper-plane text-sm"></i>}
              <span>{submitting ? 'Sending Report...' : 'Send Problem Report'}</span>
            </button>

            {lastGmailUrl && (
              <button
                type="button"
                onClick={() => onOpenInAppUrl?.(lastGmailUrl, 'Report via Gmail')}
                className="py-2.5 px-4 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30 text-emerald-500 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <i className="fa-solid fa-envelope text-sm"></i>
                <span>Open in Gmail</span>
              </button>
            )}
          </div>
        </form>

        {/* User's Submitted Reports History */}
        {myReports.length > 0 && (
          <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Your Sent Reports ({myReports.length})
            </p>
            <div className="space-y-2">
              {myReports.slice(0, 5).map((rep) => (
                <div
                  key={rep.id}
                  data-testid={`my-sent-report-${rep.id}`}
                  className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-zinc-900 dark:text-white">{rep.category}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
                        rep.status === 'resolved'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : rep.status === 'reviewed'
                          ? 'bg-sky-500/15 text-sky-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      <i className="fa-solid fa-circle-check text-[10px]"></i>
                      {rep.status === 'resolved' ? 'Resolved' : rep.status === 'reviewed' ? 'Reviewed' : 'Sent to Admin'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 line-clamp-2">{rep.message}</p>
                  {rep.photoDataUrl && (
                    <img
                      src={rep.photoDataUrl}
                      alt="Submitted screenshot"
                      className="h-16 w-auto rounded-lg border border-zinc-300 dark:border-zinc-700 object-cover"
                    />
                  )}
                  <p className="text-[10px] text-zinc-400">
                    {new Date(rep.createdAt).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
