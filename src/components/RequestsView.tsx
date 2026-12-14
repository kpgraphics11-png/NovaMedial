import React, { useState, useEffect, useCallback } from 'react';
import { User, DownloadRequestItem } from '../types/index.ts';
import { api } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import {
  applyFollowRequestDecision,
  applyBulkFollowRequestDecision,
  applyCancelSentFollowRequest
} from '../utils/socialLogic.ts';

interface RequestsViewProps {
  currentUser: User;
  onUpdateCurrentUser: (user: User) => void;
  onViewProfile: (uid: string) => void;
  onStartChat: (user: User) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const RequestsView: React.FC<RequestsViewProps> = ({
  currentUser,
  onUpdateCurrentUser,
  onViewProfile,
  onStartChat,
  onShowToast
}) => {
  const [subTab, setSubTab] = useState<'incoming' | 'outgoing' | 'downloads'>('incoming');
  const [incoming, setIncoming] = useState<User[]>([]);
  const [outgoing, setOutgoing] = useState<User[]>([]);
  const [incomingDownloads, setIncomingDownloads] = useState<DownloadRequestItem[]>([]);
  const [outgoingDownloads, setOutgoingDownloads] = useState<DownloadRequestItem[]>([]);
  const [respondingDownloadId, setRespondingDownloadId] = useState<string | null>(null);
  const [removingDownloadId, setRemovingDownloadId] = useState<string | null>(null);
  const [clearingDownloads, setClearingDownloads] = useState(false);
  const [loading, setLoading] = useState(true);
  const [processingAll, setProcessingAll] = useState(false);
  const [togglingPrivacy, setTogglingPrivacy] = useState(false);

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [data, dlData] = await Promise.all([
        api.getRequestsOverview(currentUser.uid),
        api.getDownloadRequests(currentUser.uid)
      ]);
      setIncoming(data.incoming);
      setOutgoing(data.outgoing);
      setIncomingDownloads(dlData.incoming || []);
      setOutgoingDownloads(dlData.outgoing || []);
    } catch {
      if (!silent) {
        onShowToast('Failed to load follow requests', 'error');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [currentUser.uid]);

  useEffect(() => {
    loadOverview(false);
  }, [loadOverview, (currentUser.requested || []).length]);

  useEffect(() => {
    const unsubscribe = realtime.subscribe((evt) => {
      if (!evt) return;
      if (
        evt.type === 'follow:request' ||
        evt.type === 'follow:request_cancelled' ||
        evt.type === 'follow:updated' ||
        evt.type === 'download:requested' ||
        evt.type === 'download:approved' ||
        evt.type === 'download:declined' ||
        evt.type === 'download:updated' ||
        evt.type === 'download:removed' ||
        evt.type === 'download:cleared'
      ) {
        loadOverview(true);
      }
    });
    return () => unsubscribe();
  }, [loadOverview]);

  const handleRespondDownload = async (reqItem: DownloadRequestItem, action: 'approve' | 'decline') => {
    setRespondingDownloadId(reqItem.id);
    try {
      const res = await api.respondDownloadRequest(reqItem.id, currentUser.uid, action);
      setIncomingDownloads((prev) =>
        prev.map((r) => (r.id === reqItem.id ? res.request : r))
      );
      onShowToast(
        res.message ||
          (action === 'approve' ? 'Download approved!' : 'Download declined.'),
        action === 'approve' ? 'success' : 'info'
      );
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to respond to download request', 'error');
    } finally {
      setRespondingDownloadId(null);
    }
  };

  const handleRemoveDownload = async (reqItem: DownloadRequestItem) => {
    setRemovingDownloadId(reqItem.id);
    try {
      await api.removeDownloadRequest(reqItem.id, currentUser.uid);
      setIncomingDownloads((prev) => prev.filter((r) => r.id !== reqItem.id));
      setOutgoingDownloads((prev) => prev.filter((r) => r.id !== reqItem.id));
      onShowToast('Removed from download list.', 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to remove item', 'error');
    } finally {
      setRemovingDownloadId(null);
    }
  };

  const handleClearDownloads = async (scope: 'incoming' | 'outgoing' | 'all' = 'incoming') => {
    if (clearingDownloads) return;
    setClearingDownloads(true);
    try {
      if (scope === 'all') {
        await Promise.all([
          incomingDownloads.length > 0 ? api.clearDownloadRequests(currentUser.uid, 'incoming') : Promise.resolve(),
          outgoingDownloads.length > 0 ? api.clearDownloadRequests(currentUser.uid, 'outgoing') : Promise.resolve()
        ]);
        setIncomingDownloads([]);
        setOutgoingDownloads([]);
      } else {
        await api.clearDownloadRequests(currentUser.uid, scope);
        if (scope === 'incoming') setIncomingDownloads([]);
        else setOutgoingDownloads([]);
      }
      onShowToast('Download list cleared.', 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to clear download list', 'error');
    } finally {
      setClearingDownloads(false);
    }
  };

  // Instant optimistic single Accept / Decline
  const handleRespond = async (reqUser: User, action: 'accept' | 'decline') => {
    const prevIncoming = incoming;
    const prevUser = currentUser;

    // 0ms optimistic UI update
    setIncoming((prev) => prev.filter((u) => u.uid !== reqUser.uid));
    onUpdateCurrentUser(applyFollowRequestDecision(currentUser, reqUser.uid, action));
    onShowToast(
      action === 'accept'
        ? `Accepted @${reqUser.username}'s follow request`
        : `Declined @${reqUser.username}'s request`,
      action === 'accept' ? 'success' : 'info'
    );

    try {
      const res = await api.respondFollowRequest(currentUser.uid, reqUser.uid, action);
      if (res?.user) {
        onUpdateCurrentUser(res.user);
      }
    } catch (err: any) {
      // Rollback cleanly on server failure
      setIncoming(prevIncoming);
      onUpdateCurrentUser(prevUser);
      onShowToast(err?.message || 'Failed to update request', 'error');
    }
  };

  // Instant optimistic Accept All / Decline All
  const handleRespondAll = async (action: 'accept' | 'decline') => {
    if (incoming.length === 0 || processingAll) return;
    const prevIncoming = incoming;
    const prevUser = currentUser;
    const ids = incoming.map((u) => u.uid);

    setProcessingAll(true);
    setIncoming([]);
    onUpdateCurrentUser(applyBulkFollowRequestDecision(currentUser, ids, action));

    try {
      const res = await api.respondAllFollowRequests(currentUser.uid, action);
      if (res?.user) {
        onUpdateCurrentUser(res.user);
      }
      onShowToast(
        action === 'accept'
          ? `Accepted all ${ids.length} follow requests`
          : `Declined all ${ids.length} requests`,
        action === 'accept' ? 'success' : 'info'
      );
    } catch (err: any) {
      setIncoming(prevIncoming);
      onUpdateCurrentUser(prevUser);
      onShowToast(err?.message || 'Bulk action failed', 'error');
    } finally {
      setProcessingAll(false);
    }
  };

  // Instant optimistic Cancel Sent Request
  const handleCancelSent = async (targetUser: User) => {
    const prevOutgoing = outgoing;
    setOutgoing((prev) => applyCancelSentFollowRequest(prev, targetUser.uid));
    onShowToast(`Cancelled request to @${targetUser.username}`, 'info');

    try {
      const res = await api.followUser(currentUser.uid, targetUser.uid, 'cancel_request');
      if (res?.currentUser) {
        onUpdateCurrentUser(res.currentUser);
      }
    } catch (err: any) {
      setOutgoing(prevOutgoing);
      onShowToast(err?.message || 'Failed to cancel request', 'error');
    }
  };

  // 1-tap toggle between Private & Public account
  const handleTogglePrivacy = async () => {
    if (togglingPrivacy) return;
    const nextPrivate = !currentUser.isPrivate;
    const prevUser = currentUser;
    setTogglingPrivacy(true);
    onUpdateCurrentUser({ ...currentUser, isPrivate: nextPrivate });

    try {
      const res = await api.togglePrivacy(currentUser.uid, nextPrivate);
      onUpdateCurrentUser(res.user);
      onShowToast(
        res.isPrivate ? 'Account is now Private — follow requests required' : 'Account is now Public — anyone can follow',
        'success'
      );
    } catch (err: any) {
      onUpdateCurrentUser(prevUser);
      onShowToast(err?.message || 'Failed to update privacy', 'error');
    } finally {
      setTogglingPrivacy(false);
    }
  };

  return (
    <section className="p-3 sm:p-6 max-w-3xl mx-auto space-y-5">
      {/* Header & Account Privacy Quick Control */}
      <div className="p-5 rounded-3xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 to-pink-500 text-white flex items-center justify-center text-xl shadow-md shadow-purple-500/25 flex-shrink-0">
            <i className="fa-solid fa-user-check"></i>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold font-display text-gray-900 dark:text-white">
                Follow Requests
              </h2>
              {incoming.length > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-purple-600 text-white text-xs font-bold">
                  {incoming.length}
                </span>
              )}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Accept or decline people who want to follow your account
            </p>
          </div>
        </div>

        {/* Quick Private Account Switch */}
        <div className="flex items-center justify-between sm:justify-end gap-3 px-3.5 py-2.5 rounded-2xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700/70">
          <div className="flex items-center gap-2">
            <i className={`fa-solid ${currentUser.isPrivate ? 'fa-lock text-purple-500' : 'fa-globe text-emerald-500'} text-xs`}></i>
            <span className="text-xs font-bold text-gray-800 dark:text-gray-200">
              {currentUser.isPrivate ? 'Private Account' : 'Public Account'}
            </span>
          </div>
          <button
            type="button"
            aria-label="Toggle Private Account"
            disabled={togglingPrivacy}
            onClick={handleTogglePrivacy}
            className={`w-11 h-6 rounded-full transition-colors relative flex items-center px-0.5 flex-shrink-0 ${
              currentUser.isPrivate ? 'bg-purple-600' : 'bg-gray-300 dark:bg-gray-700'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full bg-white shadow-sm transform transition-transform ${
                currentUser.isPrivate ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Tabs + Quick Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 bg-gray-100 dark:bg-gray-800/80 p-1 rounded-2xl">
          <button
            type="button"
            onClick={() => setSubTab('incoming')}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 ${
              subTab === 'incoming'
                ? 'bg-white dark:bg-gray-900 shadow-sm text-purple-600 dark:text-purple-400'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <span>Incoming Requests</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
              incoming.length > 0
                ? 'bg-purple-600 text-white'
                : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
            }`}>
              {incoming.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('outgoing')}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 ${
              subTab === 'outgoing'
                ? 'bg-white dark:bg-gray-900 shadow-sm text-purple-600 dark:text-purple-400'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <span>Sent Requests</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
              {outgoing.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('downloads')}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 ${
              subTab === 'downloads'
                ? 'bg-white dark:bg-gray-900 shadow-sm text-purple-600 dark:text-purple-400'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <i className="fa-solid fa-download text-[11px]"></i>
            <span>Download Approvals</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
              incomingDownloads.filter(r => r.status === 'pending').length > 0
                ? 'bg-emerald-600 text-white'
                : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
            }`}>
              {incomingDownloads.filter(r => r.status === 'pending').length}
            </span>
          </button>
        </div>

        {/* Bulk Accept / Decline when multiple requests exist */}
        {subTab === 'incoming' && incoming.length > 1 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={processingAll}
              onClick={() => handleRespondAll('accept')}
              className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5"
            >
              <i className="fa-solid fa-check-double text-[11px]"></i>
              <span>Accept All</span>
            </button>
            <button
              type="button"
              disabled={processingAll}
              onClick={() => handleRespondAll('decline')}
              className="px-3.5 py-2 rounded-xl bg-gray-200 dark:bg-gray-800 hover:bg-gray-300 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs font-bold transition-colors"
            >
              Decline All
            </button>
          </div>
        )}
      </div>

      {/* Main Content Card */}
      <div className="bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-xs text-gray-400">
            <i className="fa-solid fa-spinner fa-spin text-2xl text-purple-500 mb-2 block"></i>
            <span>Loading requests...</span>
          </div>
        ) : subTab === 'incoming' ? (
          incoming.length === 0 ? (
            <div className="py-16 px-6 text-center">
              <div className="w-16 h-16 mx-auto mb-4 rounded-3xl bg-purple-500/10 text-purple-500 flex items-center justify-center text-2xl border border-purple-500/20">
                <i className="fa-solid fa-inbox"></i>
              </div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white mb-1">
                No Pending Follow Requests
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mx-auto leading-relaxed">
                {currentUser.isPrivate
                  ? 'Your account is Private. When people request to follow you, you can approve or decline them right here.'
                  : 'Your account is currently Public, so anyone can follow you directly. Turn on Private Account above to approve followers manually.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
              {incoming.map((reqUser) => {
                const youFollow = (currentUser.following || []).includes(reqUser.uid);
                return (
                  <div
                    key={reqUser.uid}
                    data-testid={`incoming-request-${reqUser.username}`}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
                  >
                    <div
                      onClick={() => onViewProfile(reqUser.uid)}
                      className="flex items-center gap-3.5 min-w-0 cursor-pointer group"
                    >
                      <img
                        src={reqUser.avatar}
                        alt={reqUser.fullName}
                        loading="lazy"
                        decoding="async"
                        className="w-12 h-12 rounded-2xl object-cover ring-2 ring-purple-500/30 group-hover:scale-105 transition-transform flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-gray-900 dark:text-white truncate group-hover:text-purple-500 transition-colors">
                          {reqUser.fullName}
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs text-purple-500 font-semibold">
                            @{reqUser.username}
                          </span>
                          {youFollow && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-semibold">
                              You follow
                            </span>
                          )}
                        </div>
                        {reqUser.bio && (
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5 max-w-xs">
                            {reqUser.bio}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => onStartChat(reqUser)}
                        className="w-9 h-9 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-purple-500/15 text-gray-600 dark:text-gray-300 hover:text-purple-500 flex items-center justify-center text-xs transition-colors"
                        title={`Message @${reqUser.username}`}
                      >
                        <i className="fa-regular fa-paper-plane"></i>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespond(reqUser, 'accept')}
                        className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-sm shadow-purple-600/20 active:scale-95 transition-all flex items-center gap-1.5"
                      >
                        <i className="fa-solid fa-check text-[11px]"></i>
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespond(reqUser, 'decline')}
                        className="px-3.5 py-2 rounded-xl bg-gray-200 dark:bg-gray-800 hover:bg-rose-500/15 hover:text-rose-500 text-gray-700 dark:text-gray-300 font-semibold text-xs active:scale-95 transition-all"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : subTab === 'downloads' ? (
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {incomingDownloads.length === 0 && outgoingDownloads.length === 0 ? (
              <div className="py-16 px-6 text-center">
                <div className="w-16 h-16 mx-auto mb-4 rounded-3xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center text-2xl border border-emerald-500/20">
                  <i className="fa-solid fa-shield-halved"></i>
                </div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white mb-1">
                  No Download Permission Requests
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mx-auto leading-relaxed">
                  When someone wants to download your Story, Post, or Reel, their request appears here. Once you approve, their phone downloads it automatically!
                </p>
              </div>
            ) : (
              <>
                <div className="px-4 py-3 bg-gray-50/70 dark:bg-gray-800/40 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                    {incomingDownloads.length} received • {outgoingDownloads.length} sent
                  </span>
                  <button
                    type="button"
                    data-testid="clear-download-list-btn"
                    disabled={clearingDownloads}
                    onClick={() => handleClearDownloads('all')}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-600 text-rose-500 hover:text-white text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <i className="fa-solid fa-broom text-[11px]"></i>
                    <span>{clearingDownloads ? 'Clearing...' : 'Clear List'}</span>
                  </button>
                </div>

                {incomingDownloads.map((dl) => (
                  <div
                    key={dl.id}
                    data-testid={`download-request-${dl.id}`}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={dl.requesterAvatar}
                        alt={dl.requesterName}
                        className="w-11 h-11 rounded-2xl object-cover ring-2 ring-emerald-500/30 flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-gray-900 dark:text-white truncate">
                          @{dl.requesterUsername} wants to download your {dl.contentType}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                          {dl.title || `${dl.contentType} media`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center">
                      {dl.status === 'pending' ? (
                        <>
                          <button
                            type="button"
                            disabled={respondingDownloadId === dl.id}
                            onClick={() => handleRespondDownload(dl, 'approve')}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-colors cursor-pointer"
                          >
                            Approve &amp; Allow
                          </button>
                          <button
                            type="button"
                            disabled={respondingDownloadId === dl.id}
                            onClick={() => handleRespondDownload(dl, 'decline')}
                            className="px-3.5 py-2 rounded-xl bg-gray-200 dark:bg-gray-800 hover:bg-rose-500/15 hover:text-rose-500 text-gray-700 dark:text-gray-300 font-semibold text-xs transition-colors cursor-pointer"
                          >
                            Decline
                          </button>
                        </>
                      ) : (
                        <>
                          <span
                            className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase ${
                              dl.status === 'approved'
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : 'bg-rose-500/15 text-rose-500'
                            }`}
                          >
                            {dl.status}
                          </span>
                          <button
                            type="button"
                            data-testid={`remove-download-${dl.id}`}
                            disabled={removingDownloadId === dl.id}
                            onClick={() => handleRemoveDownload(dl)}
                            className="px-2.5 py-1.5 rounded-xl bg-gray-200 dark:bg-gray-800 hover:bg-rose-500/15 hover:text-rose-500 text-gray-600 dark:text-gray-300 text-xs font-semibold transition-colors cursor-pointer"
                            title="Remove from list"
                          >
                            <i className="fa-solid fa-trash-can text-[11px]"></i>
                            <span className="ml-1">Remove</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}

                {outgoingDownloads.map((dl) => (
                  <div
                    key={dl.id}
                    className="p-4 flex items-center justify-between gap-3 bg-gray-50/50 dark:bg-gray-800/20"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={dl.ownerAvatar}
                        alt={dl.ownerName}
                        className="w-10 h-10 rounded-2xl object-cover flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                          Your request to @{dl.ownerUsername} ({dl.contentType})
                        </p>
                        <p className="text-[11px] text-gray-500 truncate">
                          {dl.status === 'approved'
                            ? 'Approved — Ready / Auto-downloaded'
                            : dl.status === 'declined'
                            ? 'Declined by uploader'
                            : 'Waiting for uploader approval...'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                          dl.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : dl.status === 'declined'
                            ? 'bg-rose-500/15 text-rose-500'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}
                      >
                        {dl.status}
                      </span>
                      <button
                        type="button"
                        data-testid={`remove-download-${dl.id}`}
                        disabled={removingDownloadId === dl.id}
                        onClick={() => handleRemoveDownload(dl)}
                        className="w-7 h-7 rounded-lg bg-gray-200 dark:bg-gray-800 hover:bg-rose-500/15 hover:text-rose-500 text-gray-500 flex items-center justify-center text-xs transition-colors cursor-pointer"
                        title="Remove"
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        ) : outgoing.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-3xl bg-gray-100 dark:bg-gray-800 text-gray-400 flex items-center justify-center text-2xl">
              <i className="fa-solid fa-paper-plane"></i>
            </div>
            <h3 className="text-base font-bold text-gray-900 dark:text-white mb-1">
              No Sent Requests
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mx-auto">
              Pending follow requests you send to private accounts will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {outgoing.map((targetUser) => (
              <div
                key={targetUser.uid}
                className="p-4 flex items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
              >
                <div
                  onClick={() => onViewProfile(targetUser.uid)}
                  className="flex items-center gap-3.5 min-w-0 cursor-pointer group"
                >
                  <img
                    src={targetUser.avatar}
                    alt={targetUser.fullName}
                    loading="lazy"
                    decoding="async"
                    className="w-11 h-11 rounded-2xl object-cover ring-2 ring-purple-500/30 flex-shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-gray-900 dark:text-white truncate group-hover:text-purple-500 transition-colors">
                      {targetUser.fullName}
                    </p>
                    <p className="text-xs text-purple-500 font-semibold">
                      @{targetUser.username} <span className="text-gray-400 font-normal">• Requested</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCancelSent(targetUser)}
                  className="px-3.5 py-2 rounded-xl bg-gray-200 dark:bg-gray-800 hover:bg-rose-500/15 hover:text-rose-500 text-gray-700 dark:text-gray-300 font-semibold text-xs active:scale-95 transition-all flex-shrink-0"
                >
                  Cancel Request
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
