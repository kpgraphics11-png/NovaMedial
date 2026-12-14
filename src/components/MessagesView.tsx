import React, { useState, useEffect, useRef } from 'react';
import { Message, User, ConversationItem } from '../types/index.ts';
import { api } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import { getUserPresenceStatus } from '../utils/presence.ts';
import {
  mergeUniqueMessages,
  canMessageUser,
  buildWhatsAppDirectUrls,
  formatWhatsAppDirectUrl,
  normalizePhoneDigits,
  isBlockedBetween,
  buildChatHistoryFilename,
  formatChatHistoryText,
  resolveMessageReceiptStatus,
  extractUrlsFromText,
  classifyMediaPermissionError
} from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { STICKER_CATEGORIES, STICKER_PACKS, StickerItem } from '../utils/mediaEffects.ts';
import { triggerMediaDownload } from '../utils/downloadHelper.ts';

interface MessagesViewProps {
  currentUser: User;
  activeTargetUser: User | null;
  onSelectUser: (user: User | null) => void;
  onUpdateCurrentUser?: (updated: User) => void;
  onInitiateCall: (targetUser: User, type: 'voice' | 'video') => void;
  onOpenSharedContent?: (shared: NonNullable<Message['sharedContent']>) => void;
  onViewProfile?: (uid: string) => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  pendingWhatsAppLaunch?: {
    phone?: string;
    text?: string;
    matchedUser?: User | null;
  } | null;
  onClearPendingWhatsAppLaunch?: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onConversationsRefresh?: () => void;
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  currentUser,
  activeTargetUser,
  onSelectUser,
  onUpdateCurrentUser,
  onInitiateCall,
  onOpenSharedContent,
  onViewProfile,
  onOpenInAppUrl,
  pendingWhatsAppLaunch,
  onClearPendingWhatsAppLaunch,
  onShowToast,
  onConversationsRefresh
}) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [searchUserQuery, setSearchUserQuery] = useState('');
  const [searchedUsers, setSearchedUsers] = useState<User[]>([]);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isPartnerTyping, setIsPartnerTyping] = useState(false);
  const [followActionLoading, setFollowActionLoading] = useState(false);

  // Integrated WhatsApp Connect (Interactive In-App Bridge) & Block state
  const [inboxMode, setInboxMode] = useState<'chats' | 'whatsapp'>('chats');
  const [waPhoneQuery, setWaPhoneQuery] = useState('');
  const [waMatchedUsers, setWaMatchedUsers] = useState<User[]>([]);
  const [waSearching, setWaSearching] = useState(false);
  const [inAppWhatsAppSession, setInAppWhatsAppSession] = useState<{
    title: string;
    phoneDigits: string;
    presetText: string;
    webUrl: string;
    nativeUrl?: string;
    matchedUser?: User | null;
  } | null>(null);
  const [waComposerText, setWaComposerText] = useState('');
  const [waPhoneDraft, setWaPhoneDraft] = useState('');
  const [waCountryCode, setWaCountryCode] = useState('91');
  const [waLocalThreads, setWaLocalThreads] = useState<
    Record<string, Array<{ id: string; text: string; sender: 'me' | 'them'; timestamp: number }>>
  >(() => {
    try {
      const raw = localStorage.getItem(`nova_wa_threads_${currentUser.uid}`);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [waLinkedMessages, setWaLinkedMessages] = useState<Message[]>([]);
  const [waSendingMsg, setWaSendingMsg] = useState(false);

  // Full Chat History Controls
  const [showHistoryControls, setShowHistoryControls] = useState(false);
  const [savingHistorySettings, setSavingHistorySettings] = useState(false);
  const [clearingAllChats, setClearingAllChats] = useState(false);
  const [unsendMineOnClear, setUnsendMineOnClear] = useState(false);
  const [unsendAllMine, setUnsendAllMine] = useState(false);

  const [blockingUser, setBlockingUser] = useState(false);
  const [blockedProfileNotice, setBlockedProfileNotice] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [stickerCategory, setStickerCategory] = useState<StickerItem['category']>('Reactions');

  // Selective chat logs deletion state & active chat WhatsApp tools
  const [selectingConvLogs, setSelectingConvLogs] = useState(false);
  const [selectedConvUids, setSelectedConvUids] = useState<string[]>([]);
  const [selectingMsgLogs, setSelectingMsgLogs] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<string[]>([]);
  const [deletingLogs, setDeletingLogs] = useState(false);
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);

  useBackInterceptor(showClearConfirm, () => setShowClearConfirm(false));
  useBackInterceptor(!!selectedMessage, () => setSelectedMessage(null));
  useBackInterceptor(showHistoryControls, () => setShowHistoryControls(false));
  useBackInterceptor(!!inAppWhatsAppSession, () => setInAppWhatsAppSession(null));

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deletedMsgIdsRef = useRef<Set<string>>(new Set());
  const tempToRealIdRef = useRef<Map<string, string>>(new Map());

  const [liveTargetUser, setLiveTargetUser] = useState<User | null>(activeTargetUser);

  // Sync and periodically refresh active target user profile for live online/last seen updates
  useEffect(() => {
    setLiveTargetUser(activeTargetUser);
    setIsPartnerTyping(false);
    setBlockedProfileNotice(false);
    setSelectingMsgLogs(false);
    setSelectedMsgIds([]);
    setShowInChatSearch(false);
    setInChatSearchQuery('');
    setShowHeaderMenu(false);
    setReactPickerMsgId(null);
    if (!activeTargetUser) {
      setMessages([]);
      return;
    }

    const refreshTargetUser = async () => {
      try {
        const res = await api.getUserProfile(activeTargetUser.uid, currentUser.uid);
        if (res && res.user) {
          setLiveTargetUser(res.user);
          setBlockedProfileNotice(false);
        }
      } catch (err: any) {
        if (/blocked|unavailable/i.test(String(err?.message || ''))) {
          setBlockedProfileNotice(true);
        }
      }
    };

    refreshTargetUser();
    const interval = setInterval(refreshTargetUser, 4000);
    return () => clearInterval(interval);
  }, [activeTargetUser?.uid, currentUser.uid]);

  // Load conversations thread list
  const fetchConversations = async () => {
    try {
      const convs = await api.getConversations(currentUser.uid);
      setConversations(convs);
      onConversationsRefresh?.();
    } catch {}
  };

  useEffect(() => {
    fetchConversations();
    const interval = setInterval(fetchConversations, 8000);
    return () => clearInterval(interval);
  }, [currentUser.uid]);

  // Load & poll messages for active conversation (WebSocket handles instant delivery)
  useEffect(() => {
    if (!activeTargetUser) return;

    const fetchChat = async () => {
      try {
        const msgs = (await api.getMessages(currentUser.uid, activeTargetUser.uid)).filter(
          (m) => !deletedMsgIdsRef.current.has(m.id)
        );
        setMessages((prev) => {
          const pendingOptimistic = prev.filter(
            (m) => m.id.startsWith('temp_') && !deletedMsgIdsRef.current.has(m.id)
          );
          const serverSynced = mergeUniqueMessages(
            prev.filter(
              (m) =>
                !m.id.startsWith('temp_') &&
                !deletedMsgIdsRef.current.has(m.id) &&
                msgs.some((s) => s.id === m.id)
            ),
            msgs
          );
          return mergeUniqueMessages(serverSynced, pendingOptimistic).filter(
            (m) => !deletedMsgIdsRef.current.has(m.id)
          );
        });
      } catch {}
    };

    fetchChat();
    const interval = setInterval(fetchChat, 5000);
    return () => clearInterval(interval);
  }, [currentUser.uid, activeTargetUser?.uid]);

  // Instant real-time WebSocket message & typing updates
  useEffect(() => {
    const unsubscribe = realtime.subscribe((evt) => {
      if (!evt) return;

      if (evt.type === 'message:new' && evt.message) {
        const incoming: Message = evt.message;
        if (deletedMsgIdsRef.current.has(incoming.id)) return;
        const isCurrentChat =
          activeTargetUser &&
          ((incoming.senderId === currentUser.uid && incoming.receiverId === activeTargetUser.uid) ||
            (incoming.senderId === activeTargetUser.uid && incoming.receiverId === currentUser.uid));

        if (isCurrentChat) {
          setMessages((prev) => mergeUniqueMessages(prev, [incoming]));
          setIsPartnerTyping(false);
          if (incoming.senderId === activeTargetUser.uid) {
            api.markMessagesRead(currentUser.uid, activeTargetUser.uid);
          }
        }
        fetchConversations();
      } else if (evt.type === 'message:deleted' && evt.messageId) {
        const removedForMe =
          deletedMsgIdsRef.current.has(evt.messageId) ||
          (Array.isArray(evt.removedForUids) && evt.removedForUids.includes(currentUser.uid));
        if (removedForMe) {
          deletedMsgIdsRef.current.add(evt.messageId);
          setMessages((prev) => prev.filter((m) => m.id !== evt.messageId));
        } else {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === evt.messageId
                ? {
                    ...m,
                    deleted: true,
                    text: '🚫 This message was deleted',
                    mediaUrl: undefined,
                    audioUrl: undefined,
                    sticker: undefined
                  }
                : m
            )
          );
        }
        fetchConversations();
      } else if (evt.type === 'messages:read' && evt.readerUid) {
        const readAtTs = Number(evt.readAt) || Date.now();
        const msgIdSet = Array.isArray(evt.messageIds) ? new Set<string>(evt.messageIds) : null;
        if (activeTargetUser && evt.readerUid === activeTargetUser.uid) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.senderId !== currentUser.uid || m.receiverId !== evt.readerUid) return m;
              if (msgIdSet && msgIdSet.size > 0 && !msgIdSet.has(m.id)) {
                return (m.readBy || []).includes(evt.readerUid) ? m : { ...m, readBy: [...(m.readBy || []), evt.readerUid], readAt: m.readAt || readAtTs };
              }
              const nextReaders = (m.readBy || []).includes(evt.readerUid)
                ? m.readBy || []
                : [...(m.readBy || []), evt.readerUid];
              return { ...m, readBy: nextReaders, readAt: m.readAt || readAtTs, deliveredAt: m.deliveredAt || readAtTs };
            })
          );
        }
        setConversations((prev) =>
          prev.map((c) => {
            if (c.user.uid !== evt.readerUid || !c.lastMessage || c.lastMessage.senderId !== currentUser.uid) return c;
            const nextReaders = (c.lastMessage.readBy || []).includes(evt.readerUid)
              ? c.lastMessage.readBy || []
              : [...(c.lastMessage.readBy || []), evt.readerUid];
            return {
              ...c,
              lastMessage: { ...c.lastMessage, readBy: nextReaders, readAt: c.lastMessage.readAt || readAtTs }
            };
          })
        );
      } else if (evt.type === 'message:reaction' && evt.messageId) {
        setMessages((prev) =>
          prev.map((m) => (m.id === evt.messageId ? { ...m, reactions: evt.reactions || [] } : m))
        );
      } else if (evt.type === 'typing' && activeTargetUser && evt.senderId === activeTargetUser.uid) {
        setIsPartnerTyping(!!evt.isTyping);
        if (evt.isTyping) {
          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          typingTimeoutRef.current = setTimeout(() => setIsPartnerTyping(false), 3000);
        }
      } else if (evt.type === 'user:blocked_updated') {
        fetchConversations();
        if (activeTargetUser && (evt.byUid === activeTargetUser.uid || evt.targetUid === activeTargetUser.uid)) {
          setBlockedProfileNotice(!!evt.blocked);
        }
      } else if (evt.type === 'follow:updated' && activeTargetUser) {
        api.getUserProfile(activeTargetUser.uid, currentUser.uid).then((res) => {
          if (res?.user) setLiveTargetUser(res.user);
        }).catch(() => {});
      }
    });

    return () => {
      unsubscribe();
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [currentUser.uid, activeTargetUser?.uid]);

  // Scroll to bottom when messages update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeTargetUser?.uid]);

  // Search users to chat with
  useEffect(() => {
    if (!searchUserQuery.trim()) {
      setSearchedUsers([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.searchUsers(searchUserQuery, currentUser.uid);
        setSearchedUsers(res.filter((u) => u.uid !== currentUser.uid));
      } catch {
        setSearchedUsers([]);
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [searchUserQuery, currentUser.uid]);

  // WhatsApp Phone Number lookup against registered NOVA accounts
  useEffect(() => {
    const digits = normalizePhoneDigits(waPhoneQuery);
    if (digits.length < 4 && waPhoneQuery.trim().length < 2) {
      setWaMatchedUsers([]);
      setWaSearching(false);
      return;
    }
    setWaSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.searchUsers(waPhoneQuery.trim(), currentUser.uid);
        setWaMatchedUsers(res.filter((u) => u.uid !== currentUser.uid));
      } catch {
        setWaMatchedUsers([]);
      } finally {
        setWaSearching(false);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [waPhoneQuery, currentUser.uid]);

  // Load server-persisted WhatsApp Workspace threads on mount
  useEffect(() => {
    let active = true;
    api.getWhatsAppThreads(currentUser.uid).then((serverThreads) => {
      if (!active || !serverThreads) return;
      setWaLocalThreads((prev) => {
        const merged: Record<string, Array<{ id: string; text: string; sender: 'me' | 'them'; timestamp: number }>> = { ...prev };
        for (const [k, list] of Object.entries(serverThreads)) {
          if (!Array.isArray(list)) continue;
          const existing = Array.isArray(merged[k]) ? merged[k] : [];
          const byId = new Map<string, { id: string; text: string; sender: 'me' | 'them'; timestamp: number }>();
          for (const item of [...existing, ...list]) {
            if (item && item.id) byId.set(item.id, item);
          }
          merged[k] = Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
        }
        try {
          localStorage.setItem(`nova_wa_threads_${currentUser.uid}`, JSON.stringify(merged));
        } catch {}
        return merged;
      });
    });
    return () => {
      active = false;
    };
  }, [currentUser.uid]);

  // Sync linked NOVA conversation when WhatsApp workspace targets a NOVA account
  useEffect(() => {
    const matched = inAppWhatsAppSession?.matchedUser;
    if (!inAppWhatsAppSession || !matched) {
      setWaLinkedMessages([]);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const msgs = await api.getMessages(currentUser.uid, matched.uid);
        if (active) setWaLinkedMessages(Array.isArray(msgs) ? msgs : []);
      } catch {}
    };
    load();
    const timer = setInterval(load, 3500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [inAppWhatsAppSession?.matchedUser?.uid, currentUser.uid]);

  const persistWaLocalThreads = (
    next: Record<string, Array<{ id: string; text: string; sender: 'me' | 'them'; timestamp: number }>>
  ) => {
    setWaLocalThreads(next);
    try {
      localStorage.setItem(`nova_wa_threads_${currentUser.uid}`, JSON.stringify(next));
    } catch {}
  };

  // Open WhatsApp INSIDE NOVA App (Interactive WhatsApp Bridge — never leaves the app)
  const openWhatsAppInsideNova = (
    phone?: string | null,
    presetText: string = 'Hey! Let us connect on NOVA.',
    matchedUser?: User | null
  ) => {
    const digits = normalizePhoneDigits(phone);
    const resolvedMatch =
      matchedUser ||
      (digits.length >= 7
        ? conversations.find((c) => {
            const cDigits = normalizePhoneDigits(c.user?.phone);
            return cDigits.length >= 7 && (cDigits === digits || cDigits.endsWith(digits.slice(-10)) || digits.endsWith(cDigits.slice(-10)));
          })?.user ||
          waMatchedUsers.find((u) => {
            const uDigits = normalizePhoneDigits(u.phone);
            return uDigits.length >= 7 && (uDigits === digits || uDigits.endsWith(digits.slice(-10)) || digits.endsWith(uDigits.slice(-10)));
          }) ||
          null
        : null);

    if (digits.length >= 7) {
      const waFormatted = formatWhatsAppDirectUrl(phone, presetText, waCountryCode, 'wa_me');
      const waNative = formatWhatsAppDirectUrl(phone, presetText, waCountryCode, 'app_scheme');
      if (!waFormatted.normalizedDigits) {
        onShowToast('Please enter a valid WhatsApp phone number.', 'error');
        return;
      }
      const normDigits = waFormatted.normalizedDigits;
      setWaPhoneDraft(`+${normDigits}`);
      setWaComposerText(presetText);
      setInAppWhatsAppSession({
        title: resolvedMatch
          ? `${resolvedMatch.fullName} (+${normDigits})`
          : `WhatsApp +${normDigits}`,
        phoneDigits: normDigits,
        presetText,
        webUrl: waFormatted.href,
        nativeUrl: waNative.href || undefined,
        matchedUser: resolvedMatch,
      });

      // Async directory match by exact phone so registered NOVA friends auto-link live
      if (!resolvedMatch) {
        api
          .searchUsers(normDigits, currentUser.uid)
          .then((found) => {
            const phoneFriend = found.find((u) => {
              const ud = normalizePhoneDigits(u.phone);
              return ud.length >= 7 && (ud === normDigits || ud.endsWith(normDigits.slice(-10)) || normDigits.endsWith(ud.slice(-10)));
            });
            if (phoneFriend) {
              setInAppWhatsAppSession((prev) =>
                prev && prev.phoneDigits === normDigits && !prev.matchedUser
                  ? {
                      ...prev,
                      title: `${phoneFriend.fullName} (+${normDigits})`,
                      matchedUser: phoneFriend
                    }
                  : prev
              );
            }
          })
          .catch(() => {});
      }
      return;
    }

    setWaPhoneDraft('');
    setWaComposerText(presetText);
    setInAppWhatsAppSession({
      title: resolvedMatch ? `${resolvedMatch.fullName} · WhatsApp Bridge` : 'WhatsApp Workspace (Inside NOVA)',
      phoneDigits: '',
      presetText,
      webUrl: formatWhatsAppDirectUrl('', presetText, waCountryCode, 'wa_me').href,
      nativeUrl: formatWhatsAppDirectUrl('', presetText, waCountryCode, 'app_scheme').href,
      matchedUser: resolvedMatch,
    });
  };

  useEffect(() => {
    if (!pendingWhatsAppLaunch) return;
    const launch = pendingWhatsAppLaunch;
    onClearPendingWhatsAppLaunch?.();
    setInboxMode('whatsapp');
    openWhatsAppInsideNova(launch.phone, launch.text || 'Hey! Connecting from NOVA.', launch.matchedUser || null);
  }, [pendingWhatsAppLaunch]);

  const handleApplyWaPhoneInModal = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = normalizePhoneDigits(waPhoneDraft);
    if (digits.length < 7) {
      onShowToast('Enter a valid phone number with country code (min 7 digits).', 'error');
      return;
    }
    const waFormatted = formatWhatsAppDirectUrl(waPhoneDraft, waComposerText || 'Hello!', waCountryCode, 'wa_me');
    const waNative = formatWhatsAppDirectUrl(waPhoneDraft, waComposerText || 'Hello!', waCountryCode, 'app_scheme');
    const normDigits = waFormatted.normalizedDigits;
    const foundUser =
      conversations.find((c) => normalizePhoneDigits(c.user?.phone) === normDigits)?.user ||
      waMatchedUsers.find((u) => normalizePhoneDigits(u.phone) === normDigits) ||
      null;
    setInAppWhatsAppSession((prev) =>
      prev
        ? {
            ...prev,
            title: foundUser ? `${foundUser.fullName} (+${normDigits})` : `WhatsApp +${normDigits}`,
            phoneDigits: normDigits,
            webUrl: waFormatted.href || prev.webUrl,
            nativeUrl: waNative.href || prev.nativeUrl,
            matchedUser: foundUser,
          }
        : null
    );
    if (!foundUser) {
      api
        .searchUsers(normDigits, currentUser.uid)
        .then((found) => {
          const phoneFriend = found.find((u) => {
            const ud = normalizePhoneDigits(u.phone);
            return ud.length >= 7 && (ud === normDigits || ud.endsWith(normDigits.slice(-10)) || normDigits.endsWith(ud.slice(-10)));
          });
          if (phoneFriend) {
            setInAppWhatsAppSession((prev) =>
              prev && prev.phoneDigits === normDigits
                ? {
                    ...prev,
                    title: `${phoneFriend.fullName} (+${normDigits})`,
                    matchedUser: phoneFriend
                  }
                : prev
            );
          }
        })
        .catch(() => {});
    }
  };

  const handleSendWhatsAppWorkspaceMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inAppWhatsAppSession || waSendingMsg) return;
    const text = waComposerText.trim();
    if (!text) return;

    const matched = inAppWhatsAppSession.matchedUser;
    if (matched) {
      setWaSendingMsg(true);
      setWaComposerText('');
      try {
        const sent = await api.sendMessage({
          senderId: currentUser.uid,
          receiverId: matched.uid,
          text,
        });
        setWaLinkedMessages((prev) => mergeUniqueMessages(prev, [sent]));
        fetchConversations();
      } catch (err: any) {
        setWaComposerText(text);
        onShowToast(err?.message || 'Unable to deliver message', 'error');
      } finally {
        setWaSendingMsg(false);
      }
      return;
    }

    const threadKey = inAppWhatsAppSession.phoneDigits || 'general_notes';
    const nextItem = {
      id: `wa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      sender: 'me' as const,
      timestamp: Date.now(),
    };
    const nextThreads = {
      ...waLocalThreads,
      [threadKey]: [...(waLocalThreads[threadKey] || []), nextItem],
    };
    persistWaLocalThreads(nextThreads);
    api
      .sendWhatsAppThreadMessage({
        uid: currentUser.uid,
        threadKey,
        phoneDigits: inAppWhatsAppSession.phoneDigits,
        text
      })
      .then((serverMsgs) => {
        if (Array.isArray(serverMsgs) && serverMsgs.length > 0) {
          persistWaLocalThreads({
            ...nextThreads,
            [threadKey]: serverMsgs
          });
        }
      })
      .catch(() => {});

    const updatedUrls = inAppWhatsAppSession.phoneDigits
      ? buildWhatsAppDirectUrls(inAppWhatsAppSession.phoneDigits, text)
      : {
          webUrl: `https://api.whatsapp.com/send/?text=${encodeURIComponent(text)}`,
          nativeUrl: `whatsapp://send?text=${encodeURIComponent(text)}`,
        };
    setInAppWhatsAppSession((prev) =>
      prev
        ? {
            ...prev,
            presetText: text,
            webUrl: updatedUrls.webUrl || prev.webUrl,
            nativeUrl: updatedUrls.nativeUrl || prev.nativeUrl,
          }
        : null
    );
    setWaComposerText('');
  };

  // Handle typing input change
  const handleInputChange = (val: string) => {
    setInputText(val);
    if (activeTargetUser) {
      realtime.sendTyping(activeTargetUser.uid, val.trim().length > 0);
    }
  };

  // Handle Send Message (0ms optimistic UI)
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !activeTargetUser || isSending) return;

    const textToSend = inputText.trim();
    const tempId = 'temp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 5);
    const optimisticMsg: Message = {
      id: tempId,
      chatId: [currentUser.uid, activeTargetUser.uid].sort().join('_'),
      senderId: currentUser.uid,
      senderName: currentUser.fullName,
      senderUsername: currentUser.username,
      senderAvatar: currentUser.avatar,
      receiverId: activeTargetUser.uid,
      text: textToSend,
      readBy: [currentUser.uid],
      timestamp: Date.now()
    };

    setInputText('');
    setMessages((prev) => mergeUniqueMessages(prev, [optimisticMsg]));
    setIsSending(true);
    realtime.sendTyping(activeTargetUser.uid, false);

    try {
      const newMsg = await api.sendMessage({
        senderId: currentUser.uid,
        receiverId: activeTargetUser.uid,
        text: textToSend
      });
      tempToRealIdRef.current.set(tempId, newMsg.id);
      if (deletedMsgIdsRef.current.has(tempId)) {
        deletedMsgIdsRef.current.add(newMsg.id);
        setMessages((prev) => prev.filter((m) => m.id !== tempId && m.id !== newMsg.id));
        api.deleteSelectedChatLogs(currentUser.uid, { messageIds: [newMsg.id] }).catch(() => {});
      } else {
        setSelectedMsgIds((prev) => prev.map((id) => (id === tempId ? newMsg.id : id)));
        setMessages((prev) => mergeUniqueMessages(prev.filter((m) => m.id !== tempId), [newMsg]));
      }
      fetchConversations();
    } catch (err: any) {
      setMessages((prev) => prev.filter(m => m.id !== tempId));
      setInputText(textToSend);
      onShowToast(err?.message || 'Failed to send message', 'error');
    } finally {
      setIsSending(false);
    }
  };

  // Handle Gallery Photo/Video Upload
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file || !activeTargetUser) return;

    const isVideo = file.type.startsWith('video');
    const reader = new FileReader();

    reader.onload = async () => {
      try {
        const mediaUrl = reader.result as string;
        const newMsg = await api.sendMessage({
          senderId: currentUser.uid,
          receiverId: activeTargetUser.uid,
          text: isVideo ? '🎥 Video' : '📷 Photo',
          mediaUrl,
          isVideo
        });
        setMessages((prev) => mergeUniqueMessages(prev, [newMsg]));
        fetchConversations();
        onShowToast(isVideo ? 'Video sent!' : 'Photo sent!', 'success');
      } catch (err: any) {
        onShowToast(err?.message || 'Failed to send media', 'error');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Send SVG Sticker
  const handleSendSticker = async (sticker: StickerItem) => {
    if (!activeTargetUser || isSending) return;
    setShowStickerPicker(false);
    setIsSending(true);
    try {
      const newMsg = await api.sendMessage({
        senderId: currentUser.uid,
        receiverId: activeTargetUser.uid,
        text: `🎭 ${sticker.label}`,
        messageType: 'sticker',
        sticker: {
          id: sticker.id,
          label: sticker.label,
          category: sticker.category,
          svgDataUri: sticker.svgDataUri
        }
      });
      setMessages((prev) => mergeUniqueMessages(prev, [newMsg]));
      fetchConversations();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to send sticker', 'error');
    } finally {
      setIsSending(false);
    }
  };

  // Block / Unblock active chat partner
  const handleToggleBlockInChat = async (target: User) => {
    if (blockingUser) return;
    const alreadyBlocked = (currentUser.blockedUsers || []).includes(target.uid);
    setBlockingUser(true);
    try {
      const res = await api.toggleBlockUser(currentUser.uid, target.uid, !alreadyBlocked);
      if (res?.user) {
        onUpdateCurrentUser?.(res.user);
      }
      onShowToast(res.message || (!alreadyBlocked ? 'User blocked.' : 'User unblocked.'), 'info');
      fetchConversations();
      if (!alreadyBlocked) {
        onSelectUser(null);
      } else {
        setBlockedProfileNotice(false);
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update block setting', 'error');
    } finally {
      setBlockingUser(false);
    }
  };

  // Export current conversation history as formatted .txt file
  const handleDownloadChatHistory = () => {
    const partner = liveTargetUser || activeTargetUser;
    if (!partner) {
      onShowToast('Open a conversation first to download its chat history.', 'info');
      return;
    }

    const txtContent = formatChatHistoryText({
      currentUser: {
        uid: currentUser.uid,
        fullName: currentUser.fullName,
        username: currentUser.username
      },
      partnerUser: {
        uid: partner.uid,
        fullName: partner.fullName,
        username: partner.username
      },
      messages
    });

    const filename = buildChatHistoryFilename(partner.username);
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onShowToast(`Downloaded chat history (${messages.length} ${messages.length === 1 ? 'message' : 'messages'})`, 'success');
  };

  // Handle Voice Recording
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = async () => {
          if (!activeTargetUser) return;
          try {
            const newMsg = await api.sendMessage({
              senderId: currentUser.uid,
              receiverId: activeTargetUser.uid,
              text: '🎤 Voice message',
              audioUrl: reader.result as string
            });
            setMessages((prev) => mergeUniqueMessages(prev, [newMsg]));
            fetchConversations();
            onShowToast('Voice note sent!', 'success');
          } catch (err: any) {
            onShowToast(err?.message || 'Failed to send audio', 'error');
          }
        };
        reader.readAsDataURL(audioBlob);
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      onShowToast('Recording voice note...', 'info');
    } catch (err: any) {
      const classified = classifyMediaPermissionError(err, {
        isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : true
      });
      onShowToast(classified.reason, 'error');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  // Message Actions: Delete for everyone (optionally also remove from my chat)
  const handleDeleteForEveryone = async (msg: Message, removeForSender = false) => {
    const realId = tempToRealIdRef.current.get(msg.id) || msg.id;
    if (realId.startsWith('temp_')) {
      onShowToast('Message is still sending, please wait a moment...', 'info');
      return;
    }
    const prevSnapshot = messages;
    if (removeForSender) {
      deletedMsgIdsRef.current.add(msg.id);
      deletedMsgIdsRef.current.add(realId);
      setMessages((prev) => prev.filter((m) => m.id !== msg.id && m.id !== realId));
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id || m.id === realId
            ? {
                ...m,
                deleted: true,
                text: '🚫 This message was deleted',
                mediaUrl: undefined,
                audioUrl: undefined,
                sticker: undefined
              }
            : m
        )
      );
    }
    setSelectedMessage(null);

    try {
      await api.deleteMessageForEveryone(realId, currentUser.uid, removeForSender);
      await fetchConversations();
      onShowToast(
        removeForSender ? 'Unsent & removed from your chat' : 'Message deleted for everyone',
        'success'
      );
    } catch (err: any) {
      if (removeForSender) {
        deletedMsgIdsRef.current.delete(msg.id);
        deletedMsgIdsRef.current.delete(realId);
      }
      setMessages(prevSnapshot);
      onShowToast(err?.message || 'Failed to delete for everyone', 'error');
    }
  };

  // Message Actions: Delete for me
  const handleDeleteForMe = async (msg: Message) => {
    const realId = tempToRealIdRef.current.get(msg.id) || msg.id;
    deletedMsgIdsRef.current.add(msg.id);
    deletedMsgIdsRef.current.add(realId);
    setMessages((prev) => prev.filter((m) => m.id !== msg.id && m.id !== realId));
    setSelectedMessage(null);
    try {
      if (!realId.startsWith('temp_')) {
        await api.deleteMessageForMe(realId, currentUser.uid);
      }
      await fetchConversations();
      onShowToast('Message deleted for you', 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete message', 'error');
    }
  };

  // Message Actions: Clear active chat (persists cleared timestamp so deleted chat stays gone)
  const handleClearChat = async () => {
    if (!activeTargetUser) return;
    const partnerUid = activeTargetUser.uid;
    messages.forEach((m) => {
      deletedMsgIdsRef.current.add(m.id);
      const realId = tempToRealIdRef.current.get(m.id);
      if (realId) deletedMsgIdsRef.current.add(realId);
    });
    setMessages([]);
    setSelectedMessage(null);
    setShowClearConfirm(false);
    setConversations((prev) => prev.filter((c) => c.user.uid !== partnerUid));
    try {
      await api.clearChat(currentUser.uid, partnerUid, unsendMineOnClear);
      setUnsendMineOnClear(false);
      await fetchConversations();
      onShowToast(
        unsendMineOnClear
          ? 'Conversation cleared & your sent messages unsent!'
          : 'Conversation cleared from your history',
        'success'
      );
    } catch (err: any) {
      await fetchConversations();
      onShowToast(err?.message || 'Failed to clear chat', 'error');
    }
  };

  // Direct single-conversation delete from Recent Chats
  const handleDeleteSingleConversation = async (otherUid: string) => {
    setConversations((prev) => prev.filter((c) => c.user.uid !== otherUid));
    try {
      await api.deleteSelectedChatLogs(currentUser.uid, { chatWithUids: [otherUid] });
      await fetchConversations();
      onShowToast('Chat removed from your history', 'success');
    } catch (err: any) {
      await fetchConversations();
      onShowToast(err?.message || 'Could not remove chat log', 'error');
    }
  };

  // Update Chat History Control Settings (Save history toggle / Auto-delete timer)
  const handleUpdateHistorySettings = async (patch: {
    saveHistory?: boolean;
    autoDeleteDays?: 0 | 1 | 7 | 30;
  }) => {
    if (savingHistorySettings) return;
    setSavingHistorySettings(true);
    try {
      const updatedUser = await api.updateChatHistorySettings(currentUser.uid, patch);
      onUpdateCurrentUser?.(updatedUser);
      await fetchConversations();
      onShowToast('Chat history settings updated!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update chat history settings', 'error');
    } finally {
      setSavingHistorySettings(false);
    }
  };

  // Clear ALL Chat History permanently across every thread
  const handleClearAllChats = async () => {
    if (clearingAllChats) return;
    setClearingAllChats(true);
    messages.forEach((m) => deletedMsgIdsRef.current.add(m.id));
    try {
      const res = await api.clearAllChats(currentUser.uid, unsendAllMine);
      setConversations([]);
      setMessages([]);
      setShowHistoryControls(false);
      setUnsendAllMine(false);
      if (activeTargetUser) onSelectUser(null);
      await fetchConversations();
      onShowToast(
        `Cleared ${res.clearedCount} message(s) from your chatting history.`,
        'success'
      );
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to clear all chat history', 'error');
    } finally {
      setClearingAllChats(false);
    }
  };

  // Selective Conversation Logs Delete (Inbox)
  const toggleConvSelection = (uid: string) => {
    setSelectedConvUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleDeleteSelectedConvLogs = async () => {
    if (selectedConvUids.length === 0 || deletingLogs) return;
    const uidsToDelete = [...selectedConvUids];
    const removeSet = new Set(uidsToDelete);
    setDeletingLogs(true);
    setConversations((prev) => prev.filter((c) => !removeSet.has(c.user.uid)));
    setSelectedConvUids([]);
    setSelectingConvLogs(false);
    try {
      const res = await api.deleteSelectedChatLogs(currentUser.uid, { chatWithUids: uidsToDelete });
      await fetchConversations();
      onShowToast(`Deleted ${res.deletedCount || removeSet.size} chat log(s).`, 'success');
    } catch (err: any) {
      await fetchConversations();
      onShowToast(err?.message || 'Failed to delete selected chat logs', 'error');
    } finally {
      setDeletingLogs(false);
    }
  };

  // Selective Message / Call Logs Delete (Active Chat)
  const toggleMsgSelection = (msgId: string) => {
    setSelectedMsgIds((prev) =>
      prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
    );
  };

  const handleDeleteSelectedMsgLogs = async () => {
    if (selectedMsgIds.length === 0 || deletingLogs) return;
    const idsToDelete = [...selectedMsgIds];
    const resolvedIds = idsToDelete.map((id) => tempToRealIdRef.current.get(id) || id);
    const removeSet = new Set<string>([...idsToDelete, ...resolvedIds]);
    removeSet.forEach((id) => deletedMsgIdsRef.current.add(id));

    setDeletingLogs(true);
    setMessages((prev) => prev.filter((m) => !removeSet.has(m.id)));
    setSelectedMsgIds([]);
    setSelectingMsgLogs(false);

    try {
      const serverIds = resolvedIds.filter((id) => !id.startsWith('temp_'));
      if (serverIds.length > 0) {
        await api.deleteSelectedChatLogs(currentUser.uid, { messageIds: serverIds });
      }
      await fetchConversations();
      onShowToast(`Removed ${idsToDelete.length} selected chat log(s).`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete selected logs', 'error');
    } finally {
      setDeletingLogs(false);
    }
  };

  // Follow private user directly from locked chat screen
  const handleSendFollowRequestFromChat = async (target: User) => {
    if (followActionLoading) return;
    setFollowActionLoading(true);
    try {
      const isPending = (target.requested || []).includes(currentUser.uid);
      const res = await api.followUser(
        currentUser.uid,
        target.uid,
        isPending ? 'cancel_request' : undefined
      );
      if (res?.targetUser) setLiveTargetUser(res.targetUser);
      if (res?.currentUser) onUpdateCurrentUser?.(res.currentUser);
      onShowToast(
        isPending
          ? `Cancelled follow request to @${target.username}`
          : `Follow request sent to @${target.username}! You can message once accepted.`,
        isPending ? 'info' : 'success'
      );
    } catch (err: any) {
      onShowToast(err?.message || 'Could not update follow request', 'error');
    } finally {
      setFollowActionLoading(false);
    }
  };

  return (
    <div className="py-2 sm:py-4 px-2 sm:px-4 flex justify-center items-start w-full">
      {/* Telegram + WhatsApp Responsive 2-Pane Desktop / 1-Pane Mobile Messenger */}
      <div
        data-testid="phone-chat-window"
        className="w-full max-w-5xl h-[calc(100dvh-7.5rem)] lg:h-[min(calc(100dvh-5.5rem),760px)] rounded-2xl sm:rounded-3xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-[340px_1fr]"
      >
        {/* ================= LEFT PANE: INBOX / CHATS + WHATSAPP ================= */}
        <div
          className={`${
            activeTargetUser ? 'hidden lg:flex' : 'flex'
          } min-h-0 flex-col border-b lg:border-b-0 lg:border-r border-zinc-200/80 dark:border-zinc-800/80 bg-white dark:bg-[#111115]`}
        >
            <div className="px-4 py-3 border-b border-zinc-200/80 dark:border-zinc-800/80 flex flex-col gap-2.5 flex-shrink-0 bg-zinc-50/80 dark:bg-[#16161B]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm">
                    <i className="fa-brands fa-whatsapp text-base"></i>
                  </div>
                  <div>
                    <h2 className="text-sm font-bold font-display text-gray-900 dark:text-white leading-tight">
                      {inboxMode === 'whatsapp' ? 'WhatsApp Connect' : 'NOVA Chats'}
                    </h2>
                    <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                      <span>Encrypted • Cross-Phone Sync</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="chat-history-controls-btn"
                    onClick={() => setShowHistoryControls(true)}
                    className="px-2.5 py-1.5 rounded-xl bg-white/90 dark:bg-black/35 border border-gray-200 dark:border-gray-700 text-[10px] font-bold text-gray-700 dark:text-gray-200 hover:border-emerald-500 flex items-center gap-1 cursor-pointer"
                    title="Manage Chatting History, Auto-Delete & Clear All"
                  >
                    <i className="fa-solid fa-clock-rotate-left text-emerald-500"></i>
                    <span>History</span>
                  </button>
                </div>
              </div>

              {/* Mode Switcher: Chats | WhatsApp */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/80 dark:bg-black/30 border border-gray-200/80 dark:border-gray-800">
                <button
                  type="button"
                  data-testid="inbox-tab-chats"
                  onClick={() => setInboxMode('chats')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    inboxMode === 'chats'
                      ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                  }`}
                >
                  <i className="fa-regular fa-comment-dots"></i>
                  <span>Chats</span>
                </button>
                <button
                  type="button"
                  data-testid="inbox-tab-whatsapp"
                  onClick={() => setInboxMode('whatsapp')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    inboxMode === 'whatsapp'
                      ? 'bg-[#25D366] text-zinc-950 shadow-sm'
                      : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                  }`}
                >
                  <i className="fa-brands fa-whatsapp text-xs"></i>
                  <span>WhatsApp</span>
                </button>
              </div>
            </div>

            {inboxMode === 'chats' && (
              <>
                {/* Search to start chat */}
                <div className="p-3 border-b border-gray-100 dark:border-gray-800 flex-shrink-0">
                  <div className="relative">
                    <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs"></i>
                    <input
                      type="text"
                      aria-label="Search name, username, email, or phone to chat"
                      value={searchUserQuery}
                      onChange={(e) => setSearchUserQuery(e.target.value)}
                      placeholder="Search name, @username, email, or phone..."
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-gray-100 dark:bg-gray-800/90 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                    />
                  </div>

                  {searchUserQuery && (
                    <div className="mt-2 space-y-1 max-h-48 overflow-y-auto no-scrollbar">
                      {searchedUsers.length === 0 ? (
                        <p className="text-[11px] text-gray-400 p-2 text-center">No registered user found</p>
                      ) : (
                        searchedUsers.map((u) => (
                          <button
                            type="button"
                            key={u.uid}
                            onClick={() => {
                              onSelectUser(u);
                              setSearchUserQuery('');
                            }}
                            className="w-full text-left p-2 rounded-xl flex items-center gap-2.5 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer transition-colors"
                          >
                            <img src={u.avatar} alt={u.fullName} className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold truncate text-gray-900 dark:text-white">{u.fullName}</p>
                              <p className="text-[10px] text-purple-500 truncate">
                                @{u.username}
                                {(u.matchedEmail || (u.emailMatch && u.email)) ? ` · ${u.matchedEmail || u.email}` : ''}
                              </p>
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded-lg bg-purple-600 text-white font-semibold">Chat</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Active Conversations Header & Selective Delete Bar */}
                {conversations.length > 0 && (
                  <div className="px-3 pt-2 pb-1 flex items-center justify-between gap-2 flex-shrink-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      {selectingConvLogs ? `${selectedConvUids.length} selected` : 'Recent Chats'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {selectingConvLogs && selectedConvUids.length > 0 && (
                        <button
                          type="button"
                          data-testid="delete-selected-conv-logs"
                          disabled={deletingLogs}
                          onClick={handleDeleteSelectedConvLogs}
                          className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {deletingLogs ? 'Deleting...' : `Delete (${selectedConvUids.length})`}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="toggle-select-conv-logs"
                        onClick={() => {
                          setSelectingConvLogs((prev) => !prev);
                          setSelectedConvUids([]);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition-colors ${
                          selectingConvLogs
                            ? 'bg-gray-200 dark:bg-gray-800 text-gray-800 dark:text-gray-200'
                            : 'bg-red-500/10 text-red-500 hover:bg-red-500/20'
                        }`}
                      >
                        {selectingConvLogs ? 'Cancel' : 'Select Logs'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Active Conversations */}
                <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1 no-scrollbar">
                  {conversations.length === 0 && !searchUserQuery && (
                    <div className="text-center py-12 text-xs text-gray-400 px-6">
                      <i className="fa-regular fa-paper-plane text-2xl text-purple-400 mb-2 block"></i>
                      <p className="font-semibold text-gray-600 dark:text-gray-300">No conversations yet</p>
                      <p className="text-[11px] mt-1 text-gray-400">
                        Search any registered member above or use WhatsApp tab!
                      </p>
                    </div>
                  )}

                  {conversations.map((c) => {
                    const u = c.user;
                    const isChecked = selectedConvUids.includes(u.uid);
                    const snippet = c.lastMessage
                      ? c.lastMessage.deleted
                        ? '🚫 Deleted message'
                        : (c.lastMessage.messageType === 'sticker' || c.lastMessage.sticker)
                        ? `🎭 ${c.lastMessage.sticker?.label || 'Sticker'}`
                        : c.lastMessage.sharedContent
                        ? `🔗 Shared ${c.lastMessage.sharedContent.type}`
                        : c.lastMessage.mediaUrl
                        ? c.lastMessage.isVideo ? '🎥 Video' : '📷 Photo'
                        : c.lastMessage.audioUrl
                        ? '🎤 Voice note'
                        : c.lastMessage.text
                      : 'Tap to chat or call';

                    const timeStr = c.lastMessage
                      ? new Date(c.lastMessage.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                      : '';

                    const isActiveChat = activeTargetUser?.uid === u.uid;

                    return (
                      <div
                        key={u.uid}
                        data-testid={`conv-row-${u.uid}`}
                        onClick={() => (selectingConvLogs ? toggleConvSelection(u.uid) : onSelectUser(u))}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (selectingConvLogs) toggleConvSelection(u.uid);
                            else onSelectUser(u);
                          }
                        }}
                        className={`w-full text-left flex items-center gap-3 p-2.5 rounded-2xl cursor-pointer transition-all group ${
                          isChecked
                            ? 'bg-red-500/10 border border-red-500/40'
                            : isActiveChat
                            ? 'bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200 dark:border-zinc-700'
                            : 'hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 border border-transparent'
                        }`}
                      >
                        {selectingConvLogs && (
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 text-[10px] ${
                              isChecked
                                ? 'bg-red-600 border-red-600 text-white'
                                : 'border-gray-400 dark:border-gray-600 bg-transparent'
                            }`}
                          >
                            {isChecked && <i className="fa-solid fa-check"></i>}
                          </span>
                        )}
                        <div className="relative flex-shrink-0">
                          <img src={u.avatar} alt={u.fullName} className="w-11 h-11 rounded-full object-cover ring-2 ring-purple-500/30" />
                          <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-[#090d16] ${getUserPresenceStatus(u, currentUser).badgeColor}`}></span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <h4 className="font-bold text-xs truncate text-gray-900 dark:text-white">
                              {u.fullName}
                            </h4>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              {timeStr && <span className="text-[10px] text-gray-400">{timeStr}</span>}
                              {!selectingConvLogs && (
                                <button
                                  type="button"
                                  data-testid={`delete-conv-${u.uid}`}
                                  aria-label={`Delete chat with ${u.fullName}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSingleConversation(u.uid);
                                  }}
                                  className="w-6 h-6 rounded-lg text-gray-400 hover:bg-red-500/15 hover:text-red-500 flex items-center justify-center text-[10px] transition-colors cursor-pointer"
                                  title="Delete this conversation"
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p className={`text-[11px] truncate flex items-center gap-1 ${c.unreadCount > 0 ? 'font-semibold text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}>
                              {c.lastMessage && c.lastMessage.senderId === currentUser.uid && !c.lastMessage.deleted && (() => {
                                const convReceipt = resolveMessageReceiptStatus(
                                  c.lastMessage,
                                  currentUser.uid,
                                  getUserPresenceStatus(u, currentUser).isOnline
                                );
                                return (
                                  <i
                                    className={`flex-shrink-0 text-[10px] ${
                                      convReceipt.state === 'sending'
                                        ? 'fa-regular fa-clock text-zinc-400'
                                        : convReceipt.state === 'sent'
                                        ? 'fa-solid fa-check text-zinc-400'
                                        : convReceipt.state === 'delivered'
                                        ? 'fa-solid fa-check-double text-zinc-400'
                                        : 'fa-solid fa-check-double text-[#53bdeb]'
                                    }`}
                                    aria-hidden="true"
                                  ></i>
                                );
                              })()}
                              <span className="truncate">{snippet}</span>
                            </p>
                            {c.unreadCount > 0 && (
                              <span className="min-w-4 h-4 px-1 rounded-full bg-[#00a884] text-white text-[9px] font-bold flex items-center justify-center flex-shrink-0">
                                {c.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {inboxMode === 'whatsapp' && (
              <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3 no-scrollbar" data-testid="whatsapp-panel">
                <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-2.5">
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <i className="fa-brands fa-whatsapp text-sm"></i>
                    <span>Open WhatsApp Inside NOVA</span>
                  </p>
                  <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                    Launch WhatsApp Web right inside NOVA without leaving the app, or enter a mobile number to message directly.
                  </p>

                  <button
                    type="button"
                    data-testid="open-whatsapp-web-inapp"
                    onClick={() => openWhatsAppInsideNova(undefined, 'Hey! Connecting from NOVA.')}
                    className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                  >
                    <i className="fa-brands fa-whatsapp text-sm"></i>
                    <span>Launch WhatsApp Inside NOVA</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Country code"
                      data-testid="whatsapp-country-code"
                      value={waCountryCode}
                      onChange={(e) => setWaCountryCode(e.target.value)}
                      className="px-2 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-gray-900 border border-emerald-500/30 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 shrink-0"
                    >
                      <option value="91">+91</option>
                      <option value="1">+1</option>
                      <option value="44">+44</option>
                      <option value="971">+971</option>
                      <option value="61">+61</option>
                      <option value="65">+65</option>
                    </select>
                    <div className="relative flex-1 min-w-0">
                      <i className="fa-solid fa-phone absolute left-3 top-1/2 -translate-y-1/2 text-emerald-500 text-xs"></i>
                      <input
                        type="tel"
                        data-testid="whatsapp-phone-input"
                        value={waPhoneQuery}
                        onChange={(e) => setWaPhoneQuery(e.target.value)}
                        placeholder="Enter 10-digit mobile number..."
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white dark:bg-gray-900 border border-emerald-500/30 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  {normalizePhoneDigits(waPhoneQuery).length >= 7 && (
                    <button
                      type="button"
                      onClick={() => openWhatsAppInsideNova(waPhoneQuery, 'Hey! Let us connect on NOVA & WhatsApp.')}
                      data-testid="open-whatsapp-direct-link"
                      className="w-full py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                    >
                      <i className="fa-brands fa-whatsapp text-sm"></i>
                      <span>
                        Chat +{formatWhatsAppDirectUrl(waPhoneQuery, '', waCountryCode).normalizedDigits} Inside NOVA
                      </span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 px-1">
                    Matching NOVA Accounts
                  </p>
                  {waSearching ? (
                    <div className="py-6 text-center text-xs text-gray-400">
                      <i className="fa-solid fa-spinner fa-spin mr-1.5"></i> Searching NOVA directory...
                    </div>
                  ) : waMatchedUsers.length === 0 ? (
                    <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-800 text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {normalizePhoneDigits(waPhoneQuery).length >= 4
                          ? 'No NOVA ID linked to this phone number yet. Open chat inside NOVA above!'
                          : 'Type at least 4 digits of a mobile number or name to find NOVA accounts.'}
                      </p>
                    </div>
                  ) : (
                    waMatchedUsers.map((u) => {
                      const hasPhone = normalizePhoneDigits(u.phone).length >= 7 || Boolean(u.hasPhone);
                      return (
                        <div
                          key={u.uid}
                          className="p-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2"
                        >
                          <div
                            onClick={() => onViewProfile?.(u.uid)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
                          >
                            <img src={u.avatar} alt={u.fullName} className="w-10 h-10 rounded-full object-cover flex-shrink-0" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-gray-900 dark:text-white truncate">{u.fullName}</p>
                              <p className="text-[10px] text-purple-500 truncate">@{u.username}</p>
                              {u.phone ? (
                                <p className="text-[10px] text-emerald-500 font-mono truncate">{u.phone}</p>
                              ) : u.hasPhone ? (
                                <p className="text-[10px] text-emerald-500/80 truncate">WhatsApp Ready</p>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            <button
                              type="button"
                              onClick={() => onSelectUser(u)}
                              className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-bold cursor-pointer"
                            >
                              NOVA Chat
                            </button>
                            {hasPhone && (
                              <button
                                type="button"
                                onClick={() => openWhatsAppInsideNova(u.phone || waPhoneQuery, `Hey ${u.fullName}!`, u)}
                                className="w-7 h-7 rounded-lg bg-[#25D366] text-zinc-950 flex items-center justify-center text-xs cursor-pointer"
                                title="Open WhatsApp inside NOVA"
                              >
                                <i className="fa-brands fa-whatsapp"></i>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Saved WhatsApp Threads Inside NOVA */}
                {Object.entries(waLocalThreads).filter(([, list]) => Array.isArray(list) && list.length > 0).length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-gray-200 dark:border-gray-800">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 px-1">
                      Recent WhatsApp Threads
                    </p>
                    {Object.entries(waLocalThreads)
                      .filter(([, list]) => Array.isArray(list) && list.length > 0)
                      .sort((a, b) => (b[1][b[1].length - 1]?.timestamp || 0) - (a[1][a[1].length - 1]?.timestamp || 0))
                      .slice(0, 6)
                      .map(([threadKey, list]) => {
                        const last = list[list.length - 1];
                        const isGeneral = threadKey === 'general_notes';
                        return (
                          <button
                            key={threadKey}
                            type="button"
                            data-testid={`wa-recent-thread-${threadKey}`}
                            onClick={() =>
                              openWhatsAppInsideNova(
                                isGeneral ? undefined : threadKey,
                                last?.text || 'Hey!'
                              )
                            }
                            className="w-full p-2.5 rounded-2xl bg-gray-50 dark:bg-gray-900 hover:bg-emerald-500/10 border border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2.5 text-left cursor-pointer transition-colors"
                          >
                            <div className="w-9 h-9 rounded-full bg-[#25D366]/15 text-[#25D366] flex items-center justify-center shrink-0">
                              <i className="fa-brands fa-whatsapp text-sm"></i>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                                {isGeneral ? 'WhatsApp Quick Notes' : `+${threadKey}`}
                              </p>
                              <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                                {last?.text || `${list.length} messages`}
                              </p>
                            </div>
                            <span className="text-[10px] font-bold text-emerald-500 shrink-0">
                              Open
                            </span>
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            )}
        </div>

        {/* ================= RIGHT PANE: ACTIVE CHAT OR DESKTOP WELCOME STAGE ================= */}
        {!activeTargetUser ? (
          <div className="hidden lg:flex flex-col items-center justify-center p-8 text-center nova-chat-canvas min-h-0">
            <div className="w-16 h-16 rounded-2xl bg-white dark:bg-[#16161B] border border-zinc-200 dark:border-zinc-800 flex items-center justify-center mb-4 shadow-sm">
              <i className="fa-regular fa-paper-plane text-2xl text-emerald-500"></i>
            </div>
            <h3 className="text-lg font-bold font-display text-zinc-950 dark:text-white">
              NOVA Encrypted Messenger
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mt-1.5 leading-relaxed">
              Pick a conversation from the left rail for instant cross-phone chat, voice notes &amp; stickers — or switch to WhatsApp Connect to chat directly inside NOVA.
            </p>
            <button
              type="button"
              onClick={() => setInboxMode('whatsapp')}
              className="mt-5 px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-zinc-950 font-bold text-xs inline-flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
            >
              <i className="fa-brands fa-whatsapp text-sm"></i>
              <span>Open WhatsApp Bridge</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-1 min-w-0 min-h-0 flex-col bg-[#efeae2] dark:bg-[#0b141a]">
            {/* Active Chat Header — WhatsApp Web Dark Style */}
            {(() => {
              const targetUserObj = liveTargetUser || activeTargetUser;
              const presence = getUserPresenceStatus(targetUserObj, currentUser);
              const msgPermission = canMessageUser(currentUser, targetUserObj);
              const isBlockedPartner = (currentUser.blockedUsers || []).includes(targetUserObj.uid);

              return (
                <>
                  <div className="relative z-20 px-3.5 py-2.5 border-b border-zinc-200/80 dark:border-[#2a3942] flex items-center justify-between gap-2 flex-shrink-0 bg-[#f0f2f5] dark:bg-[#202c33]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        aria-label="Back to chats"
                        onClick={() => onSelectUser(null)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#54656f] dark:text-[#aebac1] hover:bg-black/5 dark:hover:bg-white/10 flex-shrink-0 cursor-pointer"
                        title="Back to all chats"
                      >
                        <i className="fa-solid fa-arrow-left text-sm"></i>
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewProfile?.(targetUserObj.uid)}
                        className="relative flex-shrink-0 cursor-pointer"
                        title={`View @${targetUserObj.username} profile`}
                      >
                        <img
                          src={targetUserObj.avatar}
                          alt={targetUserObj.fullName}
                          className="w-10 h-10 rounded-full object-cover"
                        />
                        <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-[#f0f2f5] dark:ring-[#202c33] ${presence.badgeColor}`}></span>
                      </button>
                      <div className="min-w-0">
                        <h3 className="font-semibold text-[14px] leading-tight truncate text-[#111b21] dark:text-[#e9edef] flex items-center gap-1.5">
                          <span className="truncate">{targetUserObj.fullName}</span>
                          {targetUserObj.isPrivate && (
                            <i className="fa-solid fa-lock text-[10px] text-amber-400 flex-shrink-0" title="Private Account"></i>
                          )}
                        </h3>
                        <p className={`text-[11px] font-medium truncate mt-0.5 ${isPartnerTyping ? 'text-[#00a884] font-semibold' : 'text-[#667781] dark:text-[#8696a0]'}`}>
                          {isPartnerTyping ? 'typing...' : presence.isOnline ? 'online' : `@${targetUserObj.username} · ${presence.statusText}`}
                        </p>
                      </div>
                    </div>

                    {/* Top-Right WhatsApp Style Actions: Video, Voice, Search, More Menu */}
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        aria-label="Video Call"
                        onClick={() => {
                          if (!msgPermission.allowed) {
                            onShowToast(
                              msgPermission.reason === 'follow_back_required'
                                ? 'Private account: Mutual follow required before calling or messaging.'
                                : 'Private account: Follow and mutual follow required to call or message.',
                              'error'
                            );
                            return;
                          }
                          onInitiateCall(targetUserObj, 'video');
                        }}
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                          msgPermission.allowed
                            ? 'text-[#54656f] dark:text-[#aebac1] hover:bg-black/5 dark:hover:bg-white/10'
                            : 'text-zinc-400 opacity-50'
                        }`}
                        title={msgPermission.allowed ? 'Video Call' : 'Mutual follow required'}
                      >
                        <i className="fa-solid fa-video text-[15px]"></i>
                      </button>
                      <button
                        type="button"
                        aria-label="Voice Call"
                        onClick={() => {
                          if (!msgPermission.allowed) {
                            onShowToast(
                              msgPermission.reason === 'follow_back_required'
                                ? 'Private account: Mutual follow required before calling or messaging.'
                                : 'Private account: Follow and mutual follow required to call or message.',
                              'error'
                            );
                            return;
                          }
                          onInitiateCall(targetUserObj, 'voice');
                        }}
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                          msgPermission.allowed
                            ? 'text-[#54656f] dark:text-[#aebac1] hover:bg-black/5 dark:hover:bg-white/10'
                            : 'text-zinc-400 opacity-50'
                        }`}
                        title={msgPermission.allowed ? 'Voice Call' : 'Mutual follow required'}
                      >
                        <i className="fa-solid fa-phone text-[14px]"></i>
                      </button>
                      <button
                        type="button"
                        data-testid="toggle-in-chat-search"
                        aria-label="Search messages in chat"
                        onClick={() => {
                          setShowInChatSearch((prev) => {
                            if (prev) setInChatSearchQuery('');
                            return !prev;
                          });
                          setShowHeaderMenu(false);
                        }}
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                          showInChatSearch
                            ? 'bg-[#00a884]/20 text-[#00a884]'
                            : 'text-[#54656f] dark:text-[#aebac1] hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                        title="Search in conversation"
                      >
                        <i className="fa-solid fa-magnifying-glass text-[14px]"></i>
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          data-testid="chat-header-more-btn"
                          aria-label="Chat options menu"
                          onClick={() => setShowHeaderMenu((prev) => !prev)}
                          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                            showHeaderMenu
                              ? 'bg-black/10 dark:bg-white/15 text-[#111b21] dark:text-white'
                              : 'text-[#54656f] dark:text-[#aebac1] hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="More options"
                        >
                          <i className="fa-solid fa-ellipsis-vertical text-[15px]"></i>
                        </button>

                        {showHeaderMenu && (
                          <div
                            data-testid="chat-header-dropdown"
                            className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#233138] border border-zinc-200 dark:border-[#2a3942] shadow-xl py-1.5 z-40 text-xs"
                          >
                            <button
                              type="button"
                              data-testid="active-chat-whatsapp-btn"
                              onClick={() => {
                                setShowHeaderMenu(false);
                                openWhatsAppInsideNova(targetUserObj.phone, `Hey ${targetUserObj.fullName}!`, targetUserObj);
                              }}
                              className="w-full px-3.5 py-2 text-left text-[#111b21] dark:text-[#e9edef] hover:bg-zinc-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                            >
                              <i className="fa-brands fa-whatsapp text-[#25D366] w-4 text-center"></i>
                              <span>Open WhatsApp Bridge</span>
                            </button>
                            <button
                              type="button"
                              data-testid="toggle-select-msg-logs"
                              onClick={() => {
                                setShowHeaderMenu(false);
                                setSelectingMsgLogs((prev) => !prev);
                                setSelectedMsgIds([]);
                              }}
                              className="w-full px-3.5 py-2 text-left text-[#111b21] dark:text-[#e9edef] hover:bg-zinc-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                            >
                              <i className="fa-regular fa-square-check text-[#00a884] w-4 text-center"></i>
                              <span>{selectingMsgLogs ? 'Cancel Select Logs' : 'Select Chat Logs'}</span>
                            </button>
                            <button
                              type="button"
                              data-testid="download-chat-history-btn"
                              onClick={() => {
                                setShowHeaderMenu(false);
                                handleDownloadChatHistory();
                              }}
                              className="w-full px-3.5 py-2 text-left text-[#111b21] dark:text-[#e9edef] hover:bg-zinc-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                            >
                              <i className="fa-solid fa-file-arrow-down text-[#53bdeb] w-4 text-center"></i>
                              <span>Export Chat (.txt)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowHeaderMenu(false);
                                setShowClearConfirm(true);
                              }}
                              className="w-full px-3.5 py-2 text-left text-[#111b21] dark:text-[#e9edef] hover:bg-zinc-100 dark:hover:bg-[#182229] flex items-center gap-2.5 cursor-pointer"
                            >
                              <i className="fa-solid fa-broom text-amber-400 w-4 text-center"></i>
                              <span>Clear Chat</span>
                            </button>
                            {targetUserObj.role !== 'admin' && (
                              <button
                                type="button"
                                disabled={blockingUser}
                                onClick={() => {
                                  setShowHeaderMenu(false);
                                  handleToggleBlockInChat(targetUserObj);
                                }}
                                className="w-full px-3.5 py-2 text-left text-rose-500 hover:bg-rose-500/10 flex items-center gap-2.5 cursor-pointer"
                              >
                                <i className="fa-solid fa-ban w-4 text-center"></i>
                                <span>{isBlockedPartner ? 'Unblock User' : 'Block User'}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* In-Chat Search Bar */}
                  {showInChatSearch && (
                    <div className="px-3.5 py-2 bg-[#f0f2f5] dark:bg-[#111b21] border-b border-zinc-200 dark:border-[#2a3942] flex items-center gap-2 flex-shrink-0">
                      <i className="fa-solid fa-magnifying-glass text-xs text-[#667781] dark:text-[#8696a0]"></i>
                      <input
                        type="text"
                        data-testid="in-chat-search-input"
                        value={inChatSearchQuery}
                        onChange={(e) => setInChatSearchQuery(e.target.value)}
                        placeholder="Search messages in this chat..."
                        autoFocus
                        className="flex-1 min-w-0 bg-transparent text-xs text-[#111b21] dark:text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
                      />
                      {inChatSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setInChatSearchQuery('')}
                          className="text-xs text-[#8696a0] hover:text-white cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  )}
                </>
              );
            })()}

            {/* Active Chat Selective Deletion Action Bar */}
            {selectingMsgLogs && (
              <div
                data-testid="msg-logs-action-bar"
                className="px-3 py-2 bg-red-500/10 border-b border-red-500/25 flex items-center justify-between gap-2 flex-shrink-0"
              >
                <span className="text-[11px] font-bold text-red-500">
                  {selectedMsgIds.length} log{selectedMsgIds.length === 1 ? '' : 's'} selected
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMsgIds(
                        selectedMsgIds.length === messages.length ? [] : messages.map((m) => m.id)
                      )
                    }
                    className="px-2 py-1 rounded-lg bg-white/80 dark:bg-gray-800 text-[10px] font-bold text-gray-700 dark:text-gray-200 cursor-pointer"
                  >
                    {selectedMsgIds.length === messages.length ? 'Clear Selection' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    data-testid="delete-selected-msg-logs"
                    disabled={selectedMsgIds.length === 0 || deletingLogs}
                    onClick={handleDeleteSelectedMsgLogs}
                    className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    {deletingLogs ? 'Deleting...' : 'Delete Selected'}
                  </button>
                </div>
              </div>
            )}

            {/* Message Stream — WhatsApp Web Dark Wallpaper & Bubbles */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 lg:px-10 py-3 space-y-2 nova-chat-canvas">
              <div className="flex justify-center my-1.5">
                <div className="inline-flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/90 dark:bg-[#182229]/95 text-[11px] text-[#54656f] dark:text-[#8696a0] shadow-xs">
                  <span>
                    <i className="fa-solid fa-lock text-[#00a884] mr-1 text-[10px]"></i>
                    Messages are end-to-end synced across devices
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    data-testid="download-chat-history-inline-btn"
                    onClick={handleDownloadChatHistory}
                    className="inline-flex items-center gap-1 font-semibold text-[#00a884] hover:underline cursor-pointer"
                  >
                    <i className="fa-solid fa-download text-[10px]"></i>
                    <span>Export</span>
                  </button>
                </div>
              </div>

              {(() => {
                const targetUserObj = liveTargetUser || activeTargetUser;
                const partnerOnline = getUserPresenceStatus(targetUserObj, currentUser).isOnline;
                const filteredMessages = inChatSearchQuery.trim()
                  ? messages.filter((m) =>
                      (m.text || '').toLowerCase().includes(inChatSearchQuery.trim().toLowerCase())
                    )
                  : messages;

                if (inChatSearchQuery.trim() && filteredMessages.length === 0) {
                  return (
                    <div className="py-12 text-center text-xs text-[#8696a0]">
                      No messages matching "{inChatSearchQuery.trim()}"
                    </div>
                  );
                }

                return filteredMessages.map((m) => {
                  const isMine = m.senderId === currentUser.uid;
                  const receipt = resolveMessageReceiptStatus(m, currentUser.uid, partnerOnline);
                  const isMsgSelected = selectedMsgIds.includes(m.id);
                  const reactionGroups = (m.reactions || []).reduce<Record<string, number>>((acc, r) => {
                    acc[r.emoji] = (acc[r.emoji] || 0) + 1;
                    return acc;
                  }, {});
                  const reactionEntries = Object.entries(reactionGroups);
                  const hasReactions = reactionEntries.length > 0;
                  const timeLabel = new Date(m.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit'
                  });

                  const handleQuickReact = async (emoji: string) => {
                    setReactPickerMsgId(null);
                    if (m.id.startsWith('temp_')) return;
                    const updated = await api.reactToMessage(m.id, currentUser.uid, emoji);
                    if (updated) {
                      setMessages((prev) =>
                        prev.map((item) => (item.id === m.id ? { ...item, reactions: updated } : item))
                      );
                    }
                  };

                  return (
                    <div
                      key={m.id}
                      data-testid={`msg-row-${m.id}`}
                      className={`group/msg relative w-full flex items-center gap-2 ${
                        hasReactions ? 'mb-2.5' : ''
                      } ${isMine ? 'justify-end' : 'justify-start'}`}
                    >
                      {selectingMsgLogs && (
                        <button
                          type="button"
                          data-testid={`select-msg-checkbox-${m.id}`}
                          aria-label="Select chat log"
                          onClick={() => toggleMsgSelection(m.id)}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 text-[10px] cursor-pointer ${
                            isMsgSelected
                              ? 'bg-red-600 border-red-600 text-white'
                              : 'border-gray-400 dark:border-gray-600 bg-white/60 dark:bg-gray-900'
                          }`}
                        >
                          {isMsgSelected && <i className="fa-solid fa-check"></i>}
                        </button>
                      )}

                      {/* Hover Smiley Reaction Trigger (left side of outgoing bubbles) */}
                      {isMine && !m.deleted && !selectingMsgLogs && (
                        <div className="relative flex-shrink-0">
                          <button
                            type="button"
                            aria-label="React to message"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactPickerMsgId((prev) => (prev === m.id ? null : m.id));
                            }}
                            className="w-7 h-7 rounded-full flex items-center justify-center text-[#8696a0] hover:text-[#e9edef] hover:bg-black/15 dark:hover:bg-white/10 opacity-0 group-hover/msg:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                            title="React"
                          >
                            <i className="fa-regular fa-face-smile text-sm"></i>
                          </button>
                          {reactPickerMsgId === m.id && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 bottom-8 z-30 flex items-center gap-1 px-2 py-1 rounded-full bg-white dark:bg-[#233138] border border-zinc-200 dark:border-[#2a3942] shadow-lg"
                            >
                              {['👍', '❤️', '😂', '😮', '😢', '🙏'].map((emo) => (
                                <button
                                  key={emo}
                                  type="button"
                                  onClick={() => handleQuickReact(emo)}
                                  className="w-7 h-7 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-base flex items-center justify-center cursor-pointer"
                                >
                                  {emo}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Chat Bubble with WhatsApp SVG Tail & Inline Timestamp + Read Ticks */}
                      <div
                        data-testid={`msg-bubble-${m.id}`}
                        onClick={() => (selectingMsgLogs ? toggleMsgSelection(m.id) : setSelectedMessage(m))}
                        className={`relative max-w-[78%] sm:max-w-[66%] w-fit min-w-[78px] px-2.5 pt-1.5 pb-1.5 rounded-lg text-[13px] cursor-pointer transition-colors shadow-xs ${
                          isMsgSelected ? 'ring-2 ring-red-500' : ''
                        } ${
                          isMine
                            ? 'bg-[#d9fdd3] dark:bg-[#005c4b] text-[#111b21] dark:text-[#e9edef] rounded-tr-none'
                            : 'bg-white dark:bg-[#202c33] text-[#111b21] dark:text-[#e9edef] rounded-tl-none'
                        }`}
                        title={selectingMsgLogs ? 'Tap to select log' : 'Tap for options'}
                      >
                        {/* Top Corner WhatsApp Bubble Tail */}
                        {isMine ? (
                          <svg
                            viewBox="0 0 8 13"
                            width="8"
                            height="13"
                            aria-hidden="true"
                            className="absolute top-0 -right-[7px] text-[#d9fdd3] dark:text-[#005c4b] pointer-events-none"
                          >
                            <path fill="currentColor" d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z" />
                          </svg>
                        ) : (
                          <svg
                            viewBox="0 0 8 13"
                            width="8"
                            height="13"
                            aria-hidden="true"
                            className="absolute top-0 -left-[7px] text-white dark:text-[#202c33] pointer-events-none"
                          >
                            <path fill="currentColor" d="M1.533 3.568L8 12.193V1H2.812C1.042 1 .474 2.156 1.533 3.568z" />
                          </svg>
                        )}

                        {/* Hover Top-Right Chevron Options Button (a1.png style) */}
                        <button
                          type="button"
                          aria-label="Message options"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedMessage(m);
                          }}
                          className={`absolute top-1 right-1 z-10 w-5 h-5 rounded-full flex items-center justify-center text-[10px] opacity-0 group-hover/msg:opacity-100 focus:opacity-100 transition-opacity cursor-pointer ${
                            isMine
                              ? 'bg-[#d9fdd3]/90 dark:bg-[#005c4b]/90 text-[#54656f] dark:text-[#aebac1]'
                              : 'bg-white/90 dark:bg-[#202c33]/90 text-[#54656f] dark:text-[#aebac1]'
                          }`}
                        >
                          <i className="fa-solid fa-chevron-down"></i>
                        </button>

                        {m.callLog && !m.deleted ? (
                          <div className="flex items-center justify-between gap-3 py-0.5 pr-1" data-testid={`call-log-${m.id}`}>
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs flex-shrink-0 ${
                                  m.callLog.outcome === 'answered'
                                    ? 'bg-[#00a884]/20 text-[#00a884]'
                                    : 'bg-rose-500/20 text-rose-400'
                                }`}
                              >
                                <i className={`fa-solid ${m.callLog.callType === 'video' ? 'fa-video' : 'fa-phone'}`}></i>
                              </span>
                              <div className="min-w-0">
                                <p className="font-semibold text-xs leading-tight">
                                  {m.callLog.callType === 'video' ? 'Video Call' : 'Voice Call'}
                                </p>
                                <p className="text-[11px] opacity-80">{m.text}</p>
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1 text-[10px] text-[#667781] dark:text-[#ffffff99] self-end tabular-nums shrink-0">
                              <span>{timeLabel}</span>
                              {isMine && (
                                <i
                                  data-testid={`msg-read-ticks-${m.id}`}
                                  data-receipt-state={receipt.state}
                                  title={receipt.title}
                                  className={
                                    receipt.state === 'sending'
                                      ? 'fa-regular fa-clock text-[#667781] dark:text-[#ffffff99]'
                                      : receipt.state === 'sent'
                                      ? 'fa-solid fa-check text-[#667781] dark:text-[#ffffff99]'
                                      : receipt.state === 'delivered'
                                      ? 'fa-solid fa-check-double text-[#667781] dark:text-[#ffffff99]'
                                      : 'fa-solid fa-check-double text-[#53bdeb]'
                                  }
                                ></i>
                              )}
                            </span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            {/* Shared Post / Reel / Story Card */}
                            {m.sharedContent && !m.deleted && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenSharedContent?.(m.sharedContent!);
                                }}
                                data-testid={`shared-card-${m.sharedContent.type}-${m.sharedContent.id}`}
                                className="w-full text-left my-0.5 rounded-lg overflow-hidden bg-black/15 dark:bg-black/30 border border-white/10 hover:border-white/30 transition-colors cursor-pointer"
                              >
                                {m.sharedContent.mediaUrl && (
                                  <div className="max-h-40 w-full bg-black overflow-hidden">
                                    {m.sharedContent.isVideo ? (
                                      <video src={m.sharedContent.mediaUrl} muted playsInline className="w-full max-h-40 object-cover" />
                                    ) : (
                                      <img src={m.sharedContent.mediaUrl} alt="Shared content" className="w-full max-h-40 object-cover" />
                                    )}
                                  </div>
                                )}
                                <div className="p-2.5 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/15">
                                      {m.sharedContent.type}
                                    </span>
                                    <span className="text-[10px] opacity-80 truncate">
                                      @{m.sharedContent.authorUsername}
                                    </span>
                                  </div>
                                  {m.sharedContent.caption && (
                                    <p className="text-[11px] line-clamp-2 opacity-90">{m.sharedContent.caption}</p>
                                  )}
                                  <p className="text-[10px] font-bold text-[#53bdeb] flex items-center gap-1 pt-0.5">
                                    <span>Tap to open on NOVA</span>
                                    <i className="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
                                  </p>
                                </div>
                              </button>
                            )}

                            {m.mediaUrl && !m.deleted && (
                              <div className="my-0.5 rounded-lg overflow-hidden max-h-60 relative group/media">
                                {m.isVideo ? (
                                  <video
                                    src={m.mediaUrl}
                                    controls
                                    playsInline
                                    preload="auto"
                                    className="max-h-60 w-full object-cover rounded-lg bg-black"
                                  />
                                ) : (
                                  <img src={m.mediaUrl} alt="attachment" className="max-h-60 object-cover rounded-lg" />
                                )}
                                <button
                                  type="button"
                                  data-testid={`chat-media-download-${m.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    triggerMediaDownload(
                                      m.mediaUrl!,
                                      `nova_chat_${m.id}`,
                                      Boolean(m.isVideo)
                                    ).then((ok) => {
                                      onShowToast(ok ? 'Download started!' : 'Could not download media.', ok ? 'success' : 'error');
                                    });
                                  }}
                                  aria-label="Download media"
                                  className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-black/45 hover:bg-black/65 text-white text-[10px] font-semibold cursor-pointer"
                                >
                                  <i className="fa-solid fa-download text-[9px]"></i>
                                  <span>{m.isVideo ? 'Download Video' : 'Save'}</span>
                                </button>
                              </div>
                            )}

                            {m.audioUrl && !m.deleted && (
                              <div className="my-0.5">
                                <audio controls src={m.audioUrl} className="max-w-full h-8" />
                              </div>
                            )}

                            {(m.messageType === 'sticker' || m.sticker) && m.sticker && !m.deleted ? (
                              <div className="flex flex-col items-center py-1" data-testid={`sticker-bubble-${m.id}`}>
                                <img
                                  src={m.sticker.svgDataUri}
                                  alt={m.sticker.label}
                                  className="w-24 h-24 sm:w-28 sm:h-28 object-contain"
                                />
                                <div className="w-full flex items-center justify-between gap-2 mt-0.5">
                                  <span className="text-[10px] font-semibold opacity-85">{m.sticker.label}</span>
                                  <span className="inline-flex items-center gap-1 text-[10px] text-[#667781] dark:text-[#ffffff99] tabular-nums">
                                    <span>{timeLabel}</span>
                                    {isMine && (
                                      <i
                                        data-testid={`msg-read-ticks-${m.id}`}
                                        data-receipt-state={receipt.state}
                                        title={receipt.title}
                                        className={
                                          receipt.state === 'sending'
                                            ? 'fa-regular fa-clock text-[#667781] dark:text-[#ffffff99]'
                                            : receipt.state === 'sent'
                                            ? 'fa-solid fa-check text-[#667781] dark:text-[#ffffff99]'
                                            : receipt.state === 'delivered'
                                            ? 'fa-solid fa-check-double text-[#667781] dark:text-[#ffffff99]'
                                            : 'fa-solid fa-check-double text-[#53bdeb]'
                                        }
                                      ></i>
                                    )}
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-end gap-x-2.5 gap-y-0.5 pr-1">
                                <p
                                  data-testid={`msg-text-${m.id}`}
                                  className={`text-[13.5px] leading-[1.4] whitespace-pre-wrap break-words min-w-0 ${
                                    m.deleted ? 'italic opacity-70' : ''
                                  }`}
                                >
                                  {m.deleted
                                    ? m.text
                                    : extractUrlsFromText(m.text || '').map((seg, sIdx) =>
                                        seg.type === 'url' ? (
                                          <button
                                            key={sIdx}
                                            type="button"
                                            data-testid={`msg-inline-link-${m.id}-${sIdx}`}
                                            onClick={(ev) => {
                                              ev.stopPropagation();
                                              if (onOpenInAppUrl) {
                                                onOpenInAppUrl(seg.value, seg.value);
                                              }
                                            }}
                                            className="underline font-semibold text-sky-600 dark:text-[#53bdeb] hover:opacity-80 cursor-pointer break-all text-left inline"
                                          >
                                            {seg.value}
                                          </button>
                                        ) : (
                                          <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                                        )
                                      )}
                                </p>
                                <span className="ml-auto inline-flex items-center gap-1 text-[10px] leading-none text-[#667781] dark:text-[#ffffff99] select-none tabular-nums shrink-0 pb-[1px]">
                                  <span>{timeLabel}</span>
                                  {isMine && !m.deleted && (
                                    <i
                                      data-testid={`msg-read-ticks-${m.id}`}
                                      data-receipt-state={receipt.state}
                                      title={receipt.title}
                                      className={
                                        receipt.state === 'sending'
                                          ? 'fa-regular fa-clock text-[#667781] dark:text-[#ffffff99]'
                                          : receipt.state === 'sent'
                                          ? 'fa-solid fa-check text-[#667781] dark:text-[#ffffff99]'
                                          : receipt.state === 'delivered'
                                          ? 'fa-solid fa-check-double text-[#667781] dark:text-[#ffffff99]'
                                          : 'fa-solid fa-check-double text-[#53bdeb]'
                                      }
                                    ></i>
                                  )}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Inline Reaction Badge */}
                        {hasReactions && (
                          <div
                            data-testid={`msg-reactions-${m.id}`}
                            className={`absolute -bottom-3 ${isMine ? 'right-2' : 'left-2'} inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-white dark:bg-[#202c33] border border-zinc-200 dark:border-[#2a3942] shadow-sm text-[11px]`}
                          >
                            {reactionEntries.map(([emo, count]) => (
                              <span key={emo} className="inline-flex items-center gap-0.5">
                                <span>{emo}</span>
                                {count > 1 && <span className="text-[9px] text-[#8696a0] font-semibold">{count}</span>}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Hover Smiley Reaction Trigger (right side of incoming bubbles) */}
                      {!isMine && !m.deleted && !selectingMsgLogs && (
                        <div className="relative flex-shrink-0">
                          <button
                            type="button"
                            aria-label="React to message"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactPickerMsgId((prev) => (prev === m.id ? null : m.id));
                            }}
                            className="w-7 h-7 rounded-full flex items-center justify-center text-[#8696a0] hover:text-[#e9edef] hover:bg-black/15 dark:hover:bg-white/10 opacity-0 group-hover/msg:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                            title="React"
                          >
                            <i className="fa-regular fa-face-smile text-sm"></i>
                          </button>
                          {reactPickerMsgId === m.id && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute left-0 bottom-8 z-30 flex items-center gap-1 px-2 py-1 rounded-full bg-white dark:bg-[#233138] border border-zinc-200 dark:border-[#2a3942] shadow-lg"
                            >
                              {['👍', '❤️', '😂', '😮', '😢', '🙏'].map((emo) => (
                                <button
                                  key={emo}
                                  type="button"
                                  onClick={() => handleQuickReact(emo)}
                                  className="w-7 h-7 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-base flex items-center justify-center cursor-pointer"
                                >
                                  {emo}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
              <div ref={messagesEndRef} />
            </div>

            {/* Chat Input Composer (Blocked vs Private Lock vs Normal) */}
            {(() => {
              const targetUserObj = liveTargetUser || activeTargetUser;
              const blockedByMe = (currentUser.blockedUsers || []).includes(targetUserObj.uid);
              const isBlocked = blockedProfileNotice || isBlockedBetween(currentUser, targetUserObj);
              if (isBlocked) {
                return (
                  <div className="p-3 border-t border-gray-200 dark:border-[#2a3942] bg-red-500/10 text-center space-y-2 flex-shrink-0">
                    <p className="text-xs font-bold text-red-500">
                      <i className="fa-solid fa-ban mr-1"></i>
                      {blockedByMe ? `You blocked @${targetUserObj.username}` : 'Messaging is unavailable'}
                    </p>
                    {blockedByMe && (
                      <button
                        type="button"
                        disabled={blockingUser}
                        onClick={() => handleToggleBlockInChat(targetUserObj)}
                        className="px-4 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Unblock User
                      </button>
                    )}
                  </div>
                );
              }

              const msgPermission = canMessageUser(currentUser, targetUserObj);
              if (!msgPermission.allowed) {
                const isPending = msgPermission.reason === 'request_pending';
                const isFollowBackRequired = msgPermission.reason === 'follow_back_required';
                return (
                  <div
                    data-testid="private-chat-locked"
                    className="p-3 border-t border-gray-200 dark:border-[#2a3942] bg-gray-50 dark:bg-[#202c33] flex flex-col items-center text-center gap-2 flex-shrink-0"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-500">
                      <i className="fa-solid fa-lock"></i>
                      <span>Private Account</span>
                    </div>
                    <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-snug max-w-xs">
                      {isFollowBackRequired
                        ? `You follow @${targetUserObj.username}. Because their account is private, messaging and calls unlock only after they follow you back.`
                        : isPending
                        ? `Follow request sent to @${targetUserObj.username}. Mutual follow is required once they accept before messaging.`
                        : `Follow @${targetUserObj.username} — private accounts require mutual follow before messaging.`}
                    </p>
                    {isFollowBackRequired ? (
                      <div
                        data-testid="waiting-follow-back-pill"
                        className="px-4 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5"
                      >
                        <i className="fa-solid fa-user-clock text-[11px]"></i>
                        <span>Waiting for @{targetUserObj.username} to follow back</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={followActionLoading}
                        onClick={() => handleSendFollowRequestFromChat(targetUserObj)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm ${
                          isPending
                            ? 'bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-red-600 hover:text-white'
                            : 'bg-purple-600 hover:bg-purple-700 text-white shadow-purple-500/30'
                        }`}
                      >
                        <i className={`fa-solid ${isPending ? 'fa-clock' : 'fa-user-plus'} text-[11px]`}></i>
                        <span>
                          {followActionLoading
                            ? 'Updating...'
                            : isPending
                            ? 'Request Pending (Tap to Cancel)'
                            : 'Send Follow Request'}
                        </span>
                      </button>
                    )}
                  </div>
                );
              }

              return (
                <div className="relative flex-shrink-0">
                  {showStickerPicker && (
                    <div
                      data-testid="sticker-picker-drawer"
                      className="border-t border-gray-200 dark:border-[#2a3942] bg-white dark:bg-[#202c33] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                          {STICKER_CATEGORIES.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setStickerCategory(cat)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                                stickerCategory === cat
                                  ? 'bg-[#00a884] text-white'
                                  : 'bg-gray-100 dark:bg-[#2a3942] text-gray-500 dark:text-gray-300'
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowStickerPicker(false)}
                          className="w-6 h-6 rounded-full text-gray-400 hover:text-white flex items-center justify-center text-xs cursor-pointer"
                          title="Close stickers"
                        >
                          <i className="fa-solid fa-xmark"></i>
                        </button>
                      </div>

                      <div className="grid grid-cols-4 gap-2 max-h-44 overflow-y-auto no-scrollbar">
                        {STICKER_PACKS.filter((s) => s.category === stickerCategory).map((sticker) => (
                          <button
                            key={sticker.id}
                            type="button"
                            data-testid={`send-sticker-${sticker.id}`}
                            onClick={() => handleSendSticker(sticker)}
                            className="p-2 rounded-xl bg-gray-50 dark:bg-[#111b21] hover:bg-[#00a884]/15 border border-gray-200 dark:border-[#2a3942] flex flex-col items-center gap-1 transition-all cursor-pointer"
                          >
                            <img src={sticker.svgDataUri} alt={sticker.label} className="w-12 h-12 object-contain" />
                            <span className="text-[10px] font-medium text-gray-600 dark:text-gray-300 truncate w-full text-center">
                              {sticker.label}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleSendMessage} className="px-3 py-2.5 border-t border-zinc-200/80 dark:border-[#2a3942] flex items-center gap-2 flex-shrink-0 bg-[#f0f2f5] dark:bg-[#202c33]">
                    <input
                      type="file"
                      id="chat-file-picker"
                      accept="image/*,video/*"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      aria-label="Attach photo or video"
                      onClick={() => document.getElementById('chat-file-picker')?.click()}
                      className="w-9 h-9 rounded-full text-[#54656f] dark:text-[#aebac1] hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center transition-colors flex-shrink-0 cursor-pointer"
                      title="Send photo or video"
                    >
                      <i className="fa-solid fa-photo-film text-[15px]"></i>
                    </button>

                    <button
                      type="button"
                      data-testid="toggle-sticker-picker"
                      aria-label="Open stickers"
                      onClick={() => setShowStickerPicker((prev) => !prev)}
                      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors flex-shrink-0 cursor-pointer ${
                        showStickerPicker
                          ? 'bg-[#00a884] text-white'
                          : 'text-[#54656f] dark:text-[#aebac1] hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                      title="Stickers"
                    >
                      <i className="fa-regular fa-face-smile text-base"></i>
                    </button>

                    <button
                      type="button"
                      aria-label={isRecording ? 'Stop recording' : 'Record voice note'}
                      onClick={isRecording ? stopRecording : startRecording}
                      className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors flex-shrink-0 cursor-pointer ${
                        isRecording
                          ? 'bg-red-600 text-white animate-pulse'
                          : 'text-[#54656f] dark:text-[#aebac1] hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                      title={isRecording ? 'Stop and send voice note' : 'Record voice note'}
                    >
                      <i className={`fa-solid ${isRecording ? 'fa-stop' : 'fa-microphone'} text-[15px]`}></i>
                    </button>

                    <input
                      type="text"
                      aria-label="Write a message"
                      value={inputText}
                      onChange={(e) => handleInputChange(e.target.value)}
                      placeholder="Type a message"
                      className="flex-1 min-w-0 py-2.5 px-4 rounded-lg bg-white dark:bg-[#2a3942] border border-zinc-200/80 dark:border-transparent text-[#111b21] dark:text-[#e9edef] placeholder-[#667781] dark:placeholder-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#00a884]/50 text-xs sm:text-sm"
                    />

                    <button
                      type="submit"
                      aria-label="Send message"
                      disabled={isSending}
                      className="w-10 h-10 rounded-full bg-[#00a884] hover:bg-[#029474] disabled:opacity-50 text-white flex items-center justify-center shadow-sm transition-colors flex-shrink-0 cursor-pointer"
                    >
                      <i className="fa-solid fa-paper-plane text-xs"></i>
                    </button>
                  </form>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* CONFIRM CLEAR CHAT MODAL */}
      {showClearConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-2xl space-y-4">
            <div>
              <h4 className="font-bold text-base text-gray-900 dark:text-white mb-1.5">Clear Conversation?</h4>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                This will remove all messages in this thread from your history and hide it until a new message arrives.
              </p>
            </div>

            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-200 cursor-pointer">
              <input
                type="checkbox"
                checked={unsendMineOnClear}
                onChange={(e) => setUnsendMineOnClear(e.target.checked)}
                className="rounded accent-red-600"
              />
              <span>Also unsend my sent messages for everyone</span>
            </label>

            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowClearConfirm(false);
                  setUnsendMineOnClear(false);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-clear-chat-btn"
                onClick={handleClearChat}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
              >
                Clear Chat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MESSAGE OPTIONS MODAL */}
      {selectedMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-3">
              <h4 className="font-bold text-sm font-display text-gray-900 dark:text-white">
                Message Options
              </h4>
              <button
                type="button"
                onClick={() => setSelectedMessage(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-base"></i>
              </button>
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400 mb-4 line-clamp-2 italic">
              "{selectedMessage.text}"
            </p>

            <div className="space-y-2">
              {selectedMessage.senderId === currentUser.uid && !selectedMessage.deleted && (
                <>
                  <button
                    type="button"
                    data-testid="msg-delete-everyone-btn"
                    onClick={() => handleDeleteForEveryone(selectedMessage, false)}
                    className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-xs flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-trash"></i>
                    <span>Delete for everyone</span>
                  </button>
                  <button
                    type="button"
                    data-testid="msg-unsend-remove-btn"
                    onClick={() => handleDeleteForEveryone(selectedMessage, true)}
                    className="w-full py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-600 text-rose-500 hover:text-white border border-rose-500/30 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-eraser"></i>
                    <span>Unsend &amp; remove from chat</span>
                  </button>
                </>
              )}

              <button
                type="button"
                data-testid="msg-delete-me-btn"
                onClick={() => handleDeleteForMe(selectedMessage)}
                className="w-full py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-eye-slash"></i>
                <span>Delete for me</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CHATTING HISTORY CONTROL MODAL */}
      {showHistoryControls && (
        <div
          data-testid="chat-history-controls-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setShowHistoryControls(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-clock-rotate-left"></i>
                </span>
                <div>
                  <h4 className="font-bold text-sm text-gray-900 dark:text-white">Chat History Control</h4>
                  <p className="text-[10px] text-gray-500">Manage auto-delete, saving &amp; clearing</p>
                </div>
              </div>
              <button
                type="button"
                data-testid="close-history-controls-btn"
                aria-label="Close Chat History Control"
                onClick={() => setShowHistoryControls(false)}
                className="w-7 h-7 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {/* Save History Toggle */}
            <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-gray-900 dark:text-white">Save Chat History</p>
                <p className="text-[10px] text-gray-500">Keep past conversations stored in your inbox</p>
              </div>
              <button
                type="button"
                data-testid="toggle-save-chat-history"
                disabled={savingHistorySettings}
                onClick={() =>
                  handleUpdateHistorySettings({
                    saveHistory: currentUser.chatHistoryControl?.saveHistory === false ? true : false,
                  })
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  currentUser.chatHistoryControl?.saveHistory !== false
                    ? 'bg-emerald-600 text-white'
                    : 'bg-gray-300 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                }`}
              >
                {currentUser.chatHistoryControl?.saveHistory !== false ? 'Saved' : 'Paused'}
              </button>
            </div>

            {/* Disappearing / Auto-Delete Timer */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                Auto-Delete Messages After
              </p>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { days: 0 as const, label: 'Off' },
                  { days: 1 as const, label: '24h' },
                  { days: 7 as const, label: '7d' },
                  { days: 30 as const, label: '30d' },
                ].map((opt) => {
                  const activeDays = currentUser.chatHistoryControl?.autoDeleteDays ?? 0;
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      data-testid={`auto-delete-${opt.days}`}
                      disabled={savingHistorySettings}
                      onClick={() => handleUpdateHistorySettings({ autoDeleteDays: opt.days })}
                      className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        activeDays === opt.days
                          ? 'bg-purple-600 border-purple-500 text-white'
                          : 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Export Current Conversation History */}
            {activeTargetUser && (
              <button
                type="button"
                data-testid="modal-download-chat-history-btn"
                onClick={handleDownloadChatHistory}
                className="w-full py-2.5 px-3 rounded-xl bg-emerald-600/15 hover:bg-emerald-600 text-emerald-600 dark:text-emerald-400 hover:text-white border border-emerald-500/30 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-file-arrow-down"></i>
                <span>Download Chat History (@{(liveTargetUser || activeTargetUser).username})</span>
              </button>
            )}

            {/* Clear All History */}
            <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/25 space-y-2.5">
              <p className="text-xs font-bold text-red-500">Clear All Chatting History</p>
              <label className="flex items-center gap-2 text-[11px] text-gray-600 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={unsendAllMine}
                  onChange={(e) => setUnsendAllMine(e.target.checked)}
                  className="rounded accent-red-600"
                />
                <span>Also unsend all my sent messages for recipients</span>
              </label>
              <button
                type="button"
                data-testid="clear-all-chats-btn"
                disabled={clearingAllChats}
                onClick={handleClearAllChats}
                className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {clearingAllChats ? 'Clearing All History...' : 'Delete All Chat Logs'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP WHATSAPP WORKSPACE & LIVE BRIDGE */}
      {inAppWhatsAppSession && (() => {
        const activeThreadKey = inAppWhatsAppSession.phoneDigits || 'general_notes';
        const isLinkedNova = Boolean(inAppWhatsAppSession.matchedUser);
        const displayMessages = isLinkedNova
          ? waLinkedMessages
              .filter((m) => !m.deleted)
              .map((m) => ({
                id: m.id,
                text: m.text || (m.mediaUrl ? '[Media Attachment]' : ''),
                sender: (m.senderId === currentUser.uid ? 'me' : 'them') as 'me' | 'them',
                timestamp: m.timestamp,
              }))
          : waLocalThreads[activeThreadKey] || [];
        const activeDraftMsg = waComposerText.trim() || inAppWhatsAppSession.presetText || '';
        const activeSendUrl = formatWhatsAppDirectUrl(
          inAppWhatsAppSession.phoneDigits,
          activeDraftMsg,
          waCountryCode,
          'wa_me'
        ).href;
        const quickContacts = conversations.filter(
          (c) => normalizePhoneDigits(c.user?.phone).length >= 7
        );

        return (
          <div
            data-testid="in-app-whatsapp-viewer"
            className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
          >
            <div className="w-full h-full sm:h-[90vh] sm:max-w-3xl bg-[#efeae2] dark:bg-[#0b141a] sm:rounded-3xl border border-emerald-500/30 shadow-2xl flex flex-col overflow-hidden">
              {/* Top WhatsApp Header */}
              <div className="px-3.5 py-2.5 border-b border-emerald-500/25 bg-[#075E54] text-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    data-testid="close-in-app-whatsapp"
                    onClick={() => setInAppWhatsAppSession(null)}
                    className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center text-sm cursor-pointer shrink-0"
                    title="Back to NOVA Chats"
                  >
                    <i className="fa-solid fa-arrow-left"></i>
                  </button>
                  <div className="w-9 h-9 rounded-xl bg-[#25D366] text-zinc-950 flex items-center justify-center text-base shrink-0">
                    <i className="fa-brands fa-whatsapp"></i>
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs sm:text-sm font-bold truncate">{inAppWhatsAppSession.title}</h4>
                    <p className="text-[10px] text-emerald-100 truncate">
                      {isLinkedNova
                        ? 'Synced Live with NOVA Account'
                        : inAppWhatsAppSession.phoneDigits
                        ? `Ready for +${inAppWhatsAppSession.phoneDigits} inside NOVA`
                        : 'Enter a phone number below or pick a contact'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {inAppWhatsAppSession.matchedUser && (
                    <button
                      type="button"
                      onClick={() => {
                        const u = inAppWhatsAppSession.matchedUser!;
                        setInAppWhatsAppSession(null);
                        onSelectUser(u);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      NOVA Chat
                    </button>
                  )}
                  {!isLinkedNova && (waLocalThreads[activeThreadKey]?.length || 0) > 0 && (
                    <button
                      type="button"
                      data-testid="wa-clear-thread-btn"
                      onClick={() => {
                        const next = { ...waLocalThreads };
                        delete next[activeThreadKey];
                        persistWaLocalThreads(next);
                        api.clearWhatsAppThread(currentUser.uid, activeThreadKey).catch(() => {});
                        onShowToast('WhatsApp thread cleared.', 'info');
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-rose-600 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                      title="Clear WhatsApp Thread"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="wa-launch-inapp-btn"
                    onClick={() => {
                      const summaryText =
                        displayMessages.length > 0
                          ? displayMessages.map((m) => m.text).join('\n')
                          : activeDraftMsg || 'Hey! Connecting from NOVA.';
                      navigator.clipboard?.writeText(summaryText).catch(() => {});
                      onShowToast('Thread copied — WhatsApp Bridge active inside NOVA!', 'success');
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-zinc-950 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    title="Copy WhatsApp Thread"
                  >
                    <i className="fa-brands fa-whatsapp"></i>
                    <span className="hidden sm:inline">Copy Thread</span>
                    <span className="sm:hidden">Copy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInAppWhatsAppSession(null)}
                    aria-label="Close WhatsApp workspace"
                    className="w-8 h-8 rounded-xl bg-white/15 hover:bg-rose-600 flex items-center justify-center text-xs cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>
              </div>

              {/* Recipient Number Switcher + Quick Contacts */}
              <div className="px-3.5 py-2.5 bg-white dark:bg-[#111b21] border-b border-zinc-200 dark:border-zinc-800 space-y-2 shrink-0">
                <form onSubmit={handleApplyWaPhoneInModal} className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <i className="fa-solid fa-phone absolute left-3 top-1/2 -translate-y-1/2 text-emerald-500 text-xs"></i>
                    <input
                      type="tel"
                      data-testid="wa-modal-phone-input"
                      value={waPhoneDraft}
                      onChange={(e) => setWaPhoneDraft(e.target.value)}
                      placeholder="Set WhatsApp mobile number (e.g. +91 9876543210)"
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-100 dark:bg-[#1f2c34] border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <button
                    type="submit"
                    data-testid="wa-modal-set-phone-btn"
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Switch Number
                  </button>
                </form>

                {quickContacts.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    <span className="text-[10px] font-bold uppercase text-zinc-400 shrink-0 mr-1">
                      Contacts:
                    </span>
                    {quickContacts.slice(0, 8).map((c) => {
                      const cDigits = normalizePhoneDigits(c.user.phone);
                      const isActiveContact = cDigits === inAppWhatsAppSession.phoneDigits;
                      return (
                        <button
                          key={c.user.uid}
                          type="button"
                          onClick={() => openWhatsAppInsideNova(c.user.phone, '', c.user)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                            isActiveContact
                              ? 'bg-emerald-600 text-white border-emerald-500'
                              : 'bg-zinc-100 dark:bg-[#1f2c34] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:border-emerald-500'
                          }`}
                        >
                          <img src={c.user.avatar} alt="" className="w-4 h-4 rounded-full object-cover" />
                          <span>{c.user.fullName}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Interactive WhatsApp Message Stream */}
              <div
                data-testid="wa-thread-messages"
                className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-5 space-y-2.5 bg-[#efeae2] dark:bg-[#0b141a]"
              >
                <div className="max-w-md mx-auto text-center px-3 py-2 rounded-xl bg-white/85 dark:bg-[#182229] text-[11px] text-zinc-600 dark:text-zinc-300 shadow-sm">
                  {isLinkedNova
                    ? `Live messages sent here sync directly with ${inAppWhatsAppSession.matchedUser!.fullName}'s NOVA chat and can also be forwarded to WhatsApp anytime.`
                    : inAppWhatsAppSession.phoneDigits
                    ? `Chatting with +${inAppWhatsAppSession.phoneDigits} inside NOVA. Your thread stays synced across sessions inside NOVA.`
                    : 'Enter a mobile number above or send a quick message below.'}
                </div>

                {displayMessages.length === 0 ? (
                  <div className="py-10 text-center space-y-2.5">
                    <div className="w-12 h-12 rounded-2xl bg-[#25D366]/15 text-[#25D366] flex items-center justify-center mx-auto text-xl">
                      <i className="fa-brands fa-whatsapp"></i>
                    </div>
                    <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      No messages in this thread yet
                    </p>
                    <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                      {['Hey! Connecting on NOVA', 'Namaste 🙏', 'Call me when free'].map((tpl) => (
                        <button
                          key={tpl}
                          type="button"
                          onClick={() => setWaComposerText(tpl)}
                          className="px-3 py-1 rounded-full bg-white dark:bg-[#1f2c34] border border-zinc-200 dark:border-zinc-700 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:border-emerald-500 cursor-pointer"
                        >
                          {tpl}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  displayMessages.map((msg) => (
                    <div
                      key={msg.id}
                      data-testid={`wa-msg-${msg.id}`}
                      className={`flex ${msg.sender === 'me' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[82%] sm:max-w-[70%] px-3.5 py-2 rounded-2xl shadow-sm text-xs sm:text-sm space-y-1 ${
                          msg.sender === 'me'
                            ? 'bg-[#d9fdd3] dark:bg-[#005c4b] text-zinc-900 dark:text-white rounded-tr-sm'
                            : 'bg-white dark:bg-[#202c33] text-zinc-900 dark:text-white rounded-tl-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words leading-relaxed">
                          {extractUrlsFromText(msg.text || '').map((seg, sIdx) =>
                            seg.type === 'url' ? (
                              <button
                                key={sIdx}
                                type="button"
                                onClick={() => onOpenInAppUrl?.(seg.value, seg.value)}
                                className="underline font-semibold text-sky-600 dark:text-[#53bdeb] hover:opacity-80 cursor-pointer break-all text-left inline"
                              >
                                {seg.value}
                              </button>
                            ) : (
                              <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                            )
                          )}
                        </p>
                        <div className="flex items-center justify-end gap-1.5 text-[10px] opacity-65">
                          <span className="tabular-nums">
                            {new Date(msg.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {msg.sender === 'me' && (
                            <i className="fa-solid fa-check-double text-sky-400"></i>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Bottom Interactive WhatsApp Message Input Bar */}
              <form
                onSubmit={handleSendWhatsAppWorkspaceMessage}
                className="px-3 py-2.5 bg-[#f0f2f5] dark:bg-[#202c33] border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    const summary =
                      displayMessages.length > 0
                        ? displayMessages.map((m) => m.text).join('\n')
                        : waComposerText || inAppWhatsAppSession.presetText;
                    navigator.clipboard?.writeText(summary).catch(() => {});
                    onShowToast('Thread text copied!', 'success');
                  }}
                  title="Copy chat text"
                  className="w-9 h-9 rounded-full bg-white dark:bg-[#2a3942] text-zinc-600 dark:text-zinc-200 hover:text-emerald-500 flex items-center justify-center text-xs cursor-pointer shrink-0"
                >
                  <i className="fa-regular fa-copy"></i>
                </button>
                <input
                  type="text"
                  data-testid="wa-workspace-input"
                  value={waComposerText}
                  onChange={(e) => setWaComposerText(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 min-w-0 px-4 py-2.5 rounded-full bg-white dark:bg-[#2a3942] border border-zinc-200 dark:border-zinc-700 text-xs sm:text-sm text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#25D366]"
                />
                <button
                  type="submit"
                  data-testid="wa-workspace-send-btn"
                  disabled={!waComposerText.trim() || waSendingMsg}
                  aria-label="Send WhatsApp message"
                  className="w-10 h-10 rounded-full bg-[#25D366] hover:bg-[#20bd5a] disabled:opacity-45 text-zinc-950 flex items-center justify-center text-sm shadow-sm cursor-pointer shrink-0"
                >
                  <i className={`fa-solid ${waSendingMsg ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`}></i>
                </button>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
