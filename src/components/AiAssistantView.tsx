import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AiChatMessage, AiMediaAttachment, AiPersona, AiReasoningMode, SupportTicketItem, User } from '../types';
import { api } from '../services/api';
import {
  AI_MAX_ATTACHMENTS,
  AI_MAX_IMAGE_BYTES,
  AI_MAX_VIDEO_BYTES,
  detectAiAttachmentKind,
  extractPublicUrlsFromPrompt,
  formatAttachmentSizeLabel,
  getDefaultPromptForAttachments,
  stripMarkdownForSpeech
} from '../utils/aiMediaLogic';

interface AiAssistantViewProps {
  mode: 'ai' | 'support';
  currentUser: User;
  onOpenInAppUrl?: (url: string, title?: string) => void;
}

type AiStudioSubMode = 'chat' | 'research' | 'app' | 'image';

const AI_PERSONAS: Array<{ id: AiPersona; label: string; icon: string }> = [
  { id: 'general', label: 'All-Rounder', icon: 'fa-sparkles' },
  { id: 'coder', label: 'Senior Coder', icon: 'fa-terminal' },
  { id: 'tutor', label: 'Teacher', icon: 'fa-graduation-cap' },
  { id: 'creator', label: 'Creator', icon: 'fa-clapperboard' },
  { id: 'strategist', label: 'Business Pro', icon: 'fa-chart-pie' },
  { id: 'hinglish', label: 'Hinglish', icon: 'fa-language' }
];

const GENERAL_SUGGESTIONS = [
  'What are today’s latest tech & AI breakthroughs worldwide?',
  'Explain quantum physics in simple Hindi + English',
  'Write a high-converting Instagram reel script for travel',
  'Compare Python FastAPI vs Node.js Express with clear examples'
];

const DEEP_RESEARCH_SUGGESTIONS = [
  'Compare EV batteries vs Hydrogen cars in 2026 with data tables & trade-offs',
  'Deep dive: Best full-stack architecture for scaling 1M+ realtime users',
  'Analyze India’s digital payments & UPI global expansion with pros & risks',
  'Summarize key benchmarks and citations on https://en.wikipedia.org/wiki/Artificial_intelligence'
];

const APP_BUILDER_SUGGESTIONS = [
  'Build a neon scientific calculator app with history',
  'Create a Pomodoro focus timer & daily task tracker app',
  'Build an interactive Tetris / arcade brick breaker mini-game',
  'Create a sleek Expense & Budget Splitter app with charts'
];

const IMAGE_STUDIO_SUGGESTIONS = [
  'Futuristic cyber-city Mumbai skyline at sunset over the Arabian Sea',
  'Minimal glowing crystal lotus on dark velvet obsidian background',
  'Astronaut meditating on Saturn rings surrounded by golden nebulas',
  'Royal Indian palace courtyard under starry monsoon night lights'
];

const IMAGE_STYLES = [
  'Cinematic Digital Art',
  'Cyberpunk Neon',
  '3D Isometric Render',
  'Minimal Vector Logo',
  'Anime Illustration',
  'Indian Heritage Art'
];

const SUPPORT_CATEGORIES = [
  'App / Account Help',
  'Tech & Device Issue',
  'Study / Career Problem',
  'Daily Life & Planning',
  'Content & Creator Help'
];

const SUPPORT_SUGGESTIONS = [
  'How do I grow my reels and keep viewers engaged?',
  'My phone battery drains very fast, how can I fix it?',
  'I feel stuck choosing between coding and design career paths',
  'How do I manage who downloads or views my NOVA stories?'
];

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadSvgAsPng(svgContent: string, filename: string, aspectRatio: string = '1:1') {
  const width = aspectRatio === '9:16' ? 720 : 1280;
  const height = aspectRatio === '16:9' ? 720 : aspectRatio === '9:16' ? 1280 : 1280;
  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(svgUrl);
    downloadTextFile(filename.replace(/\.png$/i, '.svg'), svgContent, 'image/svg+xml');
  };
  img.src = svgUrl;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

async function optimizeImageFileForAi(file: File): Promise<{ dataUrl: string; mimeType: string; sizeBytes: number }> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const cleanMime = (file.type || 'image/jpeg').split(';')[0].toLowerCase();
  if (file.size <= 1_400_000) {
    return { dataUrl: rawDataUrl, mimeType: cleanMime, sizeBytes: file.size };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1600;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: rawDataUrl, mimeType: cleanMime, sizeBytes: file.size });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.86);
        const approxBytes = Math.floor(((compressed.split(',')[1] || '').length * 3) / 4);
        resolve({ dataUrl: compressed, mimeType: 'image/jpeg', sizeBytes: approxBytes });
      } catch {
        resolve({ dataUrl: rawDataUrl, mimeType: cleanMime, sizeBytes: file.size });
      }
    };
    img.onerror = () => resolve({ dataUrl: rawDataUrl, mimeType: cleanMime, sizeBytes: file.size });
    img.src = rawDataUrl;
  });
}

function renderInlineMarkdown(
  line: string,
  onOpenInAppUrl?: (url: string, title?: string) => void
): React.ReactNode[] {
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push(line.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`b_${k++}`} className="font-bold text-zinc-950 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`c_${k++}`}
          className="px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-indigo-700 dark:text-indigo-300 font-mono text-[12px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (linkMatch) {
        parts.push(
          <button
            key={`a_${k++}`}
            type="button"
            onClick={() => onOpenInAppUrl?.(linkMatch[2], linkMatch[1])}
            className="text-blue-600 dark:text-blue-400 underline hover:opacity-80 cursor-pointer inline text-left"
          >
            {linkMatch[1]}
          </button>
        );
      } else {
        parts.push(token);
      }
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts;
}

const RichAiMarkdown: React.FC<{
  text: string;
  copiedKey: string | null;
  onCopyCode: (key: string, code: string) => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
}> = ({ text, copiedKey, onCopyCode, onOpenInAppUrl }) => {
  const segments = String(text || '').split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2 text-sm leading-relaxed break-words">
      {segments.map((segment, segIdx) => {
        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline > -1 ? inner.slice(0, firstNewline).trim() : 'code';
          const codeBody = firstNewline > -1 ? inner.slice(firstNewline + 1) : inner;
          const blockKey = `code_${segIdx}_${codeBody.length}`;
          return (
            <div
              key={blockKey}
              className="rounded-xl overflow-hidden border border-zinc-300 dark:border-zinc-700 bg-zinc-950 my-2"
            >
              <div className="px-3 py-1.5 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between text-[11px] text-zinc-400">
                <span className="font-mono uppercase tracking-wider">{lang || 'code'}</span>
                <button
                  type="button"
                  onClick={() => onCopyCode(blockKey, codeBody)}
                  className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <i className={`fa-solid ${copiedKey === blockKey ? 'fa-check text-emerald-400' : 'fa-copy'}`}></i>
                  <span>{copiedKey === blockKey ? 'Copied' : 'Copy Code'}</span>
                </button>
              </div>
              <pre className="p-3 overflow-x-auto text-[12px] leading-relaxed text-emerald-300 font-mono">
                <code>{codeBody}</code>
              </pre>
            </div>
          );
        }

        const lines = segment.split('\n');
        return (
          <div key={`txt_${segIdx}`} className="space-y-1.5">
            {lines.map((rawLine, lineIdx) => {
              const line = rawLine.trimEnd();
              if (!line.trim()) {
                return <div key={lineIdx} className="h-1" />;
              }
              if (line.startsWith('### ')) {
                return (
                  <h4 key={lineIdx} className="text-sm font-extrabold text-zinc-950 dark:text-white pt-1">
                    {renderInlineMarkdown(line.slice(4), onOpenInAppUrl)}
                  </h4>
                );
              }
              if (line.startsWith('## ')) {
                return (
                  <h3 key={lineIdx} className="text-base font-extrabold text-zinc-950 dark:text-white pt-1.5">
                    {renderInlineMarkdown(line.slice(3), onOpenInAppUrl)}
                  </h3>
                );
              }
              if (line.startsWith('# ')) {
                return (
                  <h2 key={lineIdx} className="text-base sm:text-lg font-extrabold text-zinc-950 dark:text-white pt-1.5">
                    {renderInlineMarkdown(line.slice(2), onOpenInAppUrl)}
                  </h2>
                );
              }
              if (/^[-*•]\s+/.test(line.trimStart())) {
                const content = line.trimStart().replace(/^[-*•]\s+/, '');
                return (
                  <div key={lineIdx} className="flex items-start gap-2 pl-1">
                    <span className="text-indigo-500 font-bold mt-0.5">•</span>
                    <div className="flex-1 min-w-0">{renderInlineMarkdown(content, onOpenInAppUrl)}</div>
                  </div>
                );
              }
              const numMatch = line.trimStart().match(/^(\d+\.)\s+(.+)$/);
              if (numMatch) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2 pl-1">
                    <span className="text-indigo-600 dark:text-indigo-400 font-bold tabular-nums shrink-0">
                      {numMatch[1]}
                    </span>
                    <div className="flex-1 min-w-0">{renderInlineMarkdown(numMatch[2], onOpenInAppUrl)}</div>
                  </div>
                );
              }
              return (
                <p key={lineIdx} className="leading-relaxed">
                  {renderInlineMarkdown(line, onOpenInAppUrl)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({ mode, currentUser, onOpenInAppUrl }) => {
  const isSupport = mode === 'support';

  const [aiSubMode, setAiSubMode] = useState<AiStudioSubMode>('chat');
  const [reasoningMode, setReasoningMode] = useState<AiReasoningMode>('deep');
  const [aiPersona, setAiPersona] = useState<AiPersona>('general');
  const [refineLastApp, setRefineLastApp] = useState(true);
  const [fullscreenApp, setFullscreenApp] = useState<{ title: string; html: string } | null>(null);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<AiMediaAttachment[]>([]);
  const [isDraggingMedia, setIsDraggingMedia] = useState(false);
  const [isProcessingMedia, setIsProcessingMedia] = useState(false);
  const [category, setCategory] = useState(SUPPORT_CATEGORIES[0]);
  const [imageStyle, setImageStyle] = useState(IMAGE_STYLES[0]);
  const [imageAspectRatio, setImageAspectRatio] = useState<'1:1' | '16:9' | '9:16'>('1:1');
  const [appViewTabByMsg, setAppViewTabByMsg] = useState<Record<string, 'preview' | 'code'>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const detectedUrlsInPrompt = useMemo(() => extractPublicUrlsFromPrompt(input), [input]);
  const latestGeneratedApp = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].appHtml) {
        return messages[i];
      }
    }
    return null;
  }, [messages]);

  useEffect(() => {
    setError(null);
    setInput('');
    setPendingAttachments([]);
    setMessages([]);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
    if (isSupport && currentUser?.uid) {
      api.getSupportHistory(currentUser.uid).then(setTickets).catch(() => {});
    }
  }, [isSupport, currentUser?.uid]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  const handleFilesSelected = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setError(null);
    setIsProcessingMedia(true);

    try {
      const availableSlots = Math.max(0, AI_MAX_ATTACHMENTS - pendingAttachments.length);
      if (availableSlots <= 0) {
        setError(`Maximum ${AI_MAX_ATTACHMENTS} gallery photos/videos can be attached at once.`);
        return;
      }

      const nextItems: AiMediaAttachment[] = [];
      const errors: string[] = [];

      for (const file of files.slice(0, availableSlots)) {
        const mimeType = String(file.type || '').split(';')[0].trim().toLowerCase();
        const kind = detectAiAttachmentKind(mimeType);
        if (!kind) {
          errors.push(`"${file.name}" is not a supported gallery photo or video format.`);
          continue;
        }

        if (kind === 'video') {
          if (file.size > AI_MAX_VIDEO_BYTES) {
            errors.push(`Video "${file.name}" is larger than 18 MB. Please choose a shorter clip.`);
            continue;
          }
          const dataUrl = await readFileAsDataUrl(file);
          nextItems.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'video',
            name: file.name || 'gallery-video.mp4',
            mimeType: mimeType || 'video/mp4',
            dataUrl,
            sizeBytes: file.size
          });
        } else {
          const optimized = await optimizeImageFileForAi(file);
          if (optimized.sizeBytes > AI_MAX_IMAGE_BYTES) {
            errors.push(`Photo "${file.name}" exceeds 8 MB limit even after compression.`);
            continue;
          }
          nextItems.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'image',
            name: file.name || 'gallery-photo.jpg',
            mimeType: optimized.mimeType,
            dataUrl: optimized.dataUrl,
            sizeBytes: optimized.sizeBytes
          });
        }
      }

      if (files.length > availableSlots) {
        errors.push(`Only ${AI_MAX_ATTACHMENTS} gallery items can be attached per prompt.`);
      }

      if (nextItems.length > 0) {
        setPendingAttachments((prev) => [...prev, ...nextItems].slice(0, AI_MAX_ATTACHMENTS));
      }
      if (errors.length > 0) {
        setError(errors[0]);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load gallery media.');
    } finally {
      setIsProcessingMedia(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const executeAiAction = async (
    clean: string,
    targetSubMode: AiStudioSubMode,
    priorMessages: AiChatMessage[],
    baseHistoryForState: AiChatMessage[],
    attachmentsPayload: AiMediaAttachment[] = [],
    overrideReasoning?: AiReasoningMode
  ) => {
    const activeReasoning =
      overrideReasoning || (targetSubMode === 'research' ? 'deep' : reasoningMode);

    const historyPayload = priorMessages.map((m) => ({
      role: m.role,
      text:
        m.attachments && m.attachments.length > 0
          ? `[Attached ${m.attachments.map((a) => `${a.kind}: ${a.name}`).join(', ')}]\n${m.text}`
          : m.text
    }));

    if (isSupport) {
      const res = await api.askAiSupport(
        currentUser.uid,
        clean,
        category,
        historyPayload,
        attachmentsPayload
      );
      const aiMsg: AiChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        timestamp: Date.now()
      };
      setMessages([...baseHistoryForState, aiMsg]);
      if (res.ticket) {
        setTickets((prev) => [res.ticket!, ...prev.filter((t) => t.id !== res.ticket!.id)]);
      }
      return;
    }

    if (targetSubMode === 'app') {
      const previousApp = refineLastApp
        ? [...priorMessages].reverse().find((m) => Boolean(m.appHtml))?.appHtml
        : undefined;
      const appRes = await api.buildAiApp(currentUser.uid, clean, attachmentsPayload, {
        previousAppHtml: previousApp,
        reasoningMode: activeReasoning
      });
      const aiMsg: AiChatMessage = {
        id: `app_${Date.now()}`,
        role: 'assistant',
        text: appRes.summary,
        appTitle: appRes.title,
        appHtml: appRes.html,
        modeTag: 'app',
        reasoningMode: activeReasoning,
        timestamp: Date.now()
      };
      setMessages([...baseHistoryForState, aiMsg]);
      return;
    }

    if (targetSubMode === 'image') {
      const imgRes = await api.generateAiImage(
        currentUser.uid,
        clean,
        imageStyle,
        imageAspectRatio,
        attachmentsPayload
      );
      const aiMsg: AiChatMessage = {
        id: `img_${Date.now()}`,
        role: 'assistant',
        text: `Generated ${imageStyle} artwork (${imgRes.aspectRatio}) for "${clean}"`,
        imageSvg: imgRes.svg,
        imageAspectRatio: imgRes.aspectRatio,
        modeTag: 'image',
        timestamp: Date.now()
      };
      setMessages([...baseHistoryForState, aiMsg]);
      return;
    }

    // Nova Live AI Deep / Deep Research + URL Web Reader SSE Streaming
    const streamId = `ai_${Date.now()}`;
    const placeholderMsg: AiChatMessage = {
      id: streamId,
      role: 'assistant',
      text: '',
      modeTag: targetSubMode === 'research' ? 'research' : 'chat',
      reasoningMode: activeReasoning,
      timestamp: Date.now()
    };
    setMessages([...baseHistoryForState, placeholderMsg]);

    const streamRes = await api.askAiChatStream(
      currentUser.uid,
      clean,
      historyPayload,
      (partialText) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === streamId ? { ...m, text: partialText } : m))
        );
      },
      attachmentsPayload,
      {
        reasoningMode: activeReasoning,
        mode: targetSubMode === 'research' ? 'research' : 'chat',
        persona: aiPersona
      }
    );

    setMessages((prev) =>
      prev.map((m) =>
        m.id === streamId
          ? {
              ...m,
              text: streamRes.answer || m.text,
              sources: streamRes.sources
            }
          : m
      )
    );
  };

  const handleVoiceDictation = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setError('Voice dictation is not supported in this browser.');
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setIsListeningVoice(true);
      rec.onresult = (event: any) => {
        const transcript = String(event?.results?.[0]?.[0]?.transcript || '').trim();
        setIsListeningVoice(false);
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => setIsListeningVoice(false);
      rec.onend = () => setIsListeningVoice(false);
      rec.start();
    } catch {
      setIsListeningVoice(false);
    }
  };

  const toggleSpeakMessage = (msgId: string, rawText: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speakingMsgId === msgId) {
      window.speechSynthesis.cancel();
      setSpeakingMsgId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const spoken = stripMarkdownForSpeech(rawText);
    if (!spoken) return;
    const utter = new SpeechSynthesisUtterance(spoken.slice(0, 3500));
    utter.lang = 'en-IN';
    utter.onend = () => setSpeakingMsgId(null);
    utter.onerror = () => setSpeakingMsgId(null);
    setSpeakingMsgId(msgId);
    window.speechSynthesis.speak(utter);
  };

  const retryLastPrompt = async () => {
    if (loading || messages.length === 0) return;
    const lastUserIdx = [...messages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const actualIdx = messages.length - 1 - lastUserIdx;
    const targetMsg = messages[actualIdx];
    const promptText = targetMsg.text;
    const attachmentsPayload = targetMsg.attachments || [];
    const priorMessages = messages.slice(0, actualIdx);
    const baseState = messages.slice(0, actualIdx + 1);

    setError(null);
    setLoading(true);
    try {
      await executeAiAction(promptText, aiSubMode, priorMessages, baseState, attachmentsPayload);
    } catch (err: any) {
      setError(err?.message || 'Could not reach AI assistant right now.');
    } finally {
      setLoading(false);
    }
  };

  const refineMessageDeeply = async (assistantMsgIndex: number) => {
    if (loading) return;
    let userIdx = -1;
    for (let i = assistantMsgIndex - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx === -1) return;
    const userMsg = messages[userIdx];
    setReasoningMode('deep');
    setError(null);
    setLoading(true);
    try {
      await executeAiAction(
        userMsg.text,
        userMsg.modeTag === 'research' ? 'research' : 'chat',
        messages.slice(0, userIdx),
        messages,
        userMsg.attachments || [],
        'deep'
      );
    } catch (err: any) {
      setError(err?.message || 'Deep refinement failed.');
    } finally {
      setLoading(false);
    }
  };

  const sendPrompt = async (customText?: string, overrideSubMode?: AiStudioSubMode) => {
    const targetMode = overrideSubMode || aiSubMode;
    const typedText = (customText !== undefined ? customText : input).trim();
    const attachmentsToSend = pendingAttachments;
    if ((!typedText && attachmentsToSend.length === 0) || loading) return;

    const effectiveText =
      typedText ||
      getDefaultPromptForAttachments(attachmentsToSend, isSupport ? 'support' : targetMode);

    setError(null);
    if (customText === undefined) setInput('');
    setPendingAttachments([]);

    const userMsg: AiChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: effectiveText,
      attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
      modeTag: !isSupport ? targetMode : undefined,
      reasoningMode: !isSupport ? reasoningMode : undefined,
      timestamp: Date.now()
    };
    const priorMessages = messages;
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setLoading(true);

    try {
      await executeAiAction(effectiveText, targetMode, priorMessages, nextHistory, attachmentsToSend);
    } catch (err: any) {
      setError(err?.message || 'Could not reach AI assistant right now.');
      setMessages(nextHistory);
    } finally {
      setLoading(false);
    }
  };

  const handleClearSupportHistory = async () => {
    await api.clearSupportHistory(currentUser.uid);
    setTickets([]);
  };

  const activeSuggestions = isSupport
    ? SUPPORT_SUGGESTIONS
    : aiSubMode === 'research'
    ? DEEP_RESEARCH_SUGGESTIONS
    : aiSubMode === 'app'
    ? APP_BUILDER_SUGGESTIONS
    : aiSubMode === 'image'
    ? IMAGE_STUDIO_SUGGESTIONS
    : GENERAL_SUGGESTIONS;

  const hasPendingVideo = pendingAttachments.some((a) => a.kind === 'video');

  const quickMediaActions = isSupport
    ? [
        { label: 'Diagnose & Fix Issue', prompt: 'Inspect this photo/video carefully and give step-by-step troubleshooting fixes.' },
        { label: 'Explain Error Shown', prompt: 'Explain what this screenshot or video shows and how to solve it.' }
      ]
    : aiSubMode === 'research'
    ? [
        { label: 'Deep Research Brief', prompt: 'Analyze everything in this media, verify facts on the web, and write a structured deep research brief with citations.' },
        { label: 'Fact-Check Claims', prompt: 'Inspect all visual/text claims in this media and fact-check them against live web sources.' }
      ]
    : aiSubMode === 'app'
    ? [
        { label: 'Turn Into Live App', prompt: 'Turn this uploaded design/screenshot into a full working interactive HTML app.' },
        { label: 'Clone UI + Dark Mode', prompt: 'Rebuild this UI layout cleanly in modern dark/glass styling with interactive controls.' }
      ]
    : aiSubMode === 'image'
    ? [
        { label: 'Stylize This Scene', prompt: 'Create a detailed vector artwork inspired by the composition and colors of this media.' },
        { label: 'Poster Illustration', prompt: 'Turn the subject of this photo/video into a cinematic poster illustration.' }
      ]
    : [
        { label: 'Visual Web Search', prompt: 'Identify what is shown in this photo/video and search real-world details about it.' },
        { label: 'Extract & Translate Text', prompt: 'Extract all visible text from this photo/video and explain/translate it clearly.' },
        { label: 'Solve / Explain', prompt: 'Explain or solve everything shown in this photo/video step by step.' },
        ...(hasPendingVideo
          ? [{ label: 'Summarize Video', prompt: 'Watch this video completely and summarize key moments, actions, and spoken/visual info.' }]
          : [])
      ];

  return (
    <div
      className="max-w-4xl mx-auto px-4 py-6 pb-24 sm:pb-8 space-y-4"
      data-testid={isSupport ? 'support-ai-view' : 'nova-ai-view'}
    >
      {/* Hidden Gallery Photo/Video Picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        data-testid="ai-gallery-file-input"
        aria-label="Choose photo or video from gallery"
        className="hidden"
        onChange={(e) => handleFilesSelected(e.target.files)}
      />

      {/* Header Banner */}
      <div className="bg-white dark:bg-[#121318] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-sm shrink-0 ${
              isSupport
                ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                : 'bg-gradient-to-br from-indigo-600 via-purple-600 to-rose-600'
            }`}
          >
            <i className={`fa-solid ${isSupport ? 'fa-life-ring' : 'fa-wand-magic-sparkles'} text-xl`}></i>
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-extrabold text-zinc-900 dark:text-white tracking-tight">
                {isSupport ? 'User Problem Solver & AI Help Desk' : 'Nova Live AI Deep'}
              </h2>
              {!isSupport && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
                  Deep Reasoning • Live Web + URL Reader • Apps • Art
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {isSupport
                ? 'Share any app, tech, study, or personal problem — attach a screenshot or video for step-by-step fixes.'
                : 'Deep Research, URL reader, voice prompts, gallery photos & videos, iterative App Builder, and Art Studio.'}
            </p>
          </div>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setPendingAttachments([]);
              setError(null);
            }}
            className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-semibold cursor-pointer"
          >
            New Chat
          </button>
        )}
      </div>

      {/* Supercharged AI Mode Switcher + Intelligence Selector */}
      {!isSupport && (
        <div className="bg-white dark:bg-[#121318] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-2 shadow-xs space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <button
              type="button"
              data-testid="ai-mode-chat"
              onClick={() => setAiSubMode('chat')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                aiSubMode === 'chat'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <i className="fa-solid fa-atom text-xs"></i>
              <span>Nova Live AI Deep</span>
            </button>
            <button
              type="button"
              data-testid="ai-mode-research"
              onClick={() => {
                setAiSubMode('research');
                setReasoningMode('deep');
              }}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                aiSubMode === 'research'
                  ? 'bg-cyan-600 text-white shadow-sm'
                  : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <i className="fa-solid fa-microscope text-xs"></i>
              <span>Deep Research</span>
            </button>
            <button
              type="button"
              data-testid="ai-mode-app"
              onClick={() => setAiSubMode('app')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                aiSubMode === 'app'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <i className="fa-solid fa-code text-xs"></i>
              <span>App Builder</span>
            </button>
            <button
              type="button"
              data-testid="ai-mode-image"
              onClick={() => setAiSubMode('image')}
              className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                aiSubMode === 'image'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              <i className="fa-solid fa-palette text-xs"></i>
              <span>Image Studio</span>
            </button>
          </div>

          {aiSubMode !== 'image' && (
            <div className="px-1.5 pt-1.5 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mr-1">
                  Intelligence:
                </span>
                {([
                  { id: 'fast' as const, label: 'Fast', icon: 'fa-bolt' },
                  { id: 'balanced' as const, label: 'Smart', icon: 'fa-brain' },
                  { id: 'deep' as const, label: 'Deep Think', icon: 'fa-atom' }
                ]).map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    data-testid={`ai-reasoning-${lvl.id}`}
                    onClick={() => setReasoningMode(lvl.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                      reasoningMode === lvl.id
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950'
                        : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <i className={`fa-solid ${lvl.icon} text-[10px]`}></i>
                    <span>{lvl.label}</span>
                  </button>
                ))}
              </div>

              {aiSubMode === 'app' && latestGeneratedApp && (
                <button
                  type="button"
                  data-testid="ai-app-refine-toggle"
                  onClick={() => setRefineLastApp((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer border ${
                    refineLastApp
                      ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/30'
                      : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-500 border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  <i className={`fa-solid ${refineLastApp ? 'fa-wand-sparkles' : 'fa-plus'} text-[10px]`}></i>
                  <span>{refineLastApp ? `Upgrading: ${latestGeneratedApp.appTitle || 'Last App'}` : 'Building Fresh App'}</span>
                </button>
              )}

              {(aiSubMode === 'chat' || aiSubMode === 'research') && (
                <div className="w-full pt-1.5 mt-1 border-t border-zinc-100 dark:border-zinc-800/70 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mr-1 shrink-0">
                    Expert:
                  </span>
                  {AI_PERSONAS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`ai-persona-${p.id}`}
                      onClick={() => setAiPersona(p.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        aiPersona === p.id
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <i className={`fa-solid ${p.icon} text-[10px]`}></i>
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {aiSubMode === 'image' && (
            <div className="px-1 pt-1 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {IMAGE_STYLES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setImageStyle(st)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                      imageStyle === st
                        ? 'bg-rose-600 text-white'
                        : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {(['1:1', '16:9', '9:16'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setImageAspectRatio(ratio)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      imageAspectRatio === ratio
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950'
                        : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-500'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Category Chips for Support Mode */}
      {isSupport && (
        <div className="bg-white dark:bg-[#121318] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-3.5 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
            Select Problem Category
          </div>
          <div className="flex flex-wrap gap-2">
            {SUPPORT_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  category === cat
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Conversation Surface (supports drag-and-drop gallery photos & videos) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDraggingMedia) setIsDraggingMedia(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsDraggingMedia(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingMedia(false);
          if (e.dataTransfer?.files?.length) {
            handleFilesSelected(e.dataTransfer.files);
          }
        }}
        className={`relative bg-white dark:bg-[#121318] border rounded-2xl shadow-xs overflow-hidden flex flex-col min-h-[340px] max-h-[60vh] sm:min-h-[430px] sm:max-h-[68vh] transition-colors ${
          isDraggingMedia
            ? 'border-indigo-500 ring-2 ring-indigo-500/25'
            : 'border-zinc-200/80 dark:border-zinc-800'
        }`}
      >
        {isDraggingMedia && (
          <div className="absolute inset-0 z-20 bg-indigo-950/75 backdrop-blur-xs flex flex-col items-center justify-center text-white pointer-events-none p-6 text-center">
            <div className="w-14 h-14 rounded-2xl bg-indigo-500/30 border border-indigo-400/50 flex items-center justify-center mb-3">
              <i className="fa-solid fa-photo-film text-2xl text-indigo-200"></i>
            </div>
            <p className="text-sm font-bold">Drop photos or videos from your gallery</p>
            <p className="text-xs text-indigo-200 mt-1">Search objects, read text, build UIs, or summarize clips</p>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {messages.length === 0 ? (
            <div className="py-5 text-center space-y-4">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                <i
                  className={`fa-solid ${
                    isSupport
                      ? 'fa-hand-holding-heart'
                      : aiSubMode === 'research'
                      ? 'fa-microscope'
                      : aiSubMode === 'app'
                      ? 'fa-cubes'
                      : aiSubMode === 'image'
                      ? 'fa-wand-sparkles'
                      : 'fa-bolt'
                  } text-lg`}
                ></i>
              </div>
              <div>
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                  {isSupport
                    ? 'What problem can we solve for you today?'
                    : aiSubMode === 'research'
                    ? 'Deep Research Mode: Multi-source synthesis, comparisons & URL reading'
                    : aiSubMode === 'app'
                    ? 'Describe any App, Tool, Calculator, or Game — or attach a UI Photo'
                    : aiSubMode === 'image'
                    ? 'Describe any Artwork, Poster, or Logo — or attach a Reference Photo'
                    : `Hi ${currentUser.fullName.split(' ')[0]}, search or ask with text, URLs, gallery photos & videos`}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  Tap a starter below, paste any public link to read it live, speak by mic, or attach gallery photos/videos.
                </p>
              </div>

              {/* Direct Gallery Upload Callout Card */}
              <div className="max-w-2xl mx-auto">
                <button
                  type="button"
                  data-testid="ai-empty-gallery-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full p-3 rounded-xl border border-dashed border-indigo-400/70 dark:border-indigo-500/50 bg-indigo-50/60 dark:bg-indigo-950/25 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                      <i className="fa-solid fa-photo-film text-sm"></i>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                        Upload Photo or Video from Gallery
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        Visual web search, scan notes, analyze videos, or turn screenshots into apps (up to {AI_MAX_ATTACHMENTS} files)
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold shrink-0">
                    Browse Gallery
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left max-w-2xl mx-auto">
                {activeSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => sendPrompt(s)}
                    className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-blue-400 hover:bg-blue-50/40 dark:hover:bg-zinc-800/70 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-all cursor-pointer flex items-start gap-2"
                  >
                    <i
                      className={`fa-solid ${
                        isSupport
                          ? 'fa-circle-question text-emerald-600'
                          : aiSubMode === 'app'
                          ? 'fa-code text-purple-500'
                          : aiSubMode === 'image'
                          ? 'fa-palette text-rose-500'
                          : 'fa-sparkles text-indigo-500'
                      } mt-0.5`}
                    ></i>
                    <span>{s}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, msgIdx) => {
              const isUser = msg.role === 'user';
              const isLatestAssistant = !isUser && msgIdx === messages.length - 1;
              const activeAppTab = appViewTabByMsg[msg.id] || 'preview';

              return (
                <div
                  key={msg.id}
                  data-testid={`ai-msg-${msg.role}`}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      isUser
                        ? `max-w-[85%] space-y-2.5 ${
                            isSupport
                              ? 'bg-emerald-600 text-white rounded-br-sm'
                              : 'bg-blue-600 text-white rounded-br-sm'
                          }`
                        : 'w-full max-w-[95%] bg-zinc-100 dark:bg-[#191B22] text-zinc-900 dark:text-zinc-100 rounded-bl-sm border border-zinc-200/70 dark:border-zinc-800 space-y-3'
                    }`}
                  >
                    {msg.modeTag && !isUser && (
                      <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                        <span>
                          {msg.modeTag === 'research'
                            ? 'Deep Research'
                            : msg.modeTag === 'app'
                            ? 'App Builder'
                            : msg.modeTag === 'image'
                            ? 'Image Studio'
                            : 'Nova Live AI Deep'}
                          {msg.reasoningMode ? ` • ${msg.reasoningMode}` : ''}
                        </span>
                      </div>
                    )}

                    {/* Gallery Photos & Videos Attached to User Message */}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div
                        data-testid="ai-msg-attachments"
                        className={`grid gap-2 ${
                          msg.attachments.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                        }`}
                      >
                        {msg.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="relative flex flex-col justify-between rounded-xl overflow-hidden bg-zinc-950 border border-white/15"
                          >
                            {att.kind === 'video' ? (
                              <video
                                src={att.dataUrl}
                                controls
                                playsInline
                                preload="metadata"
                                className="w-full h-40 sm:h-44 object-contain bg-black"
                              />
                            ) : (
                              <img
                                src={att.dataUrl}
                                alt={att.name}
                                className="w-full h-40 sm:h-44 object-cover"
                              />
                            )}
                            <div className="px-2 py-1 text-[10px] bg-black/75 text-white/90 flex items-center justify-between gap-2">
                              <span className="truncate">{att.name}</span>
                              <span className="shrink-0 uppercase font-bold">{att.kind}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Text response (Rich Markdown + Copyable Code Blocks) */}
                    {msg.text ? (
                      isUser ? (
                        <div className="whitespace-pre-wrap">{msg.text}</div>
                      ) : (
                        <RichAiMarkdown
                          text={msg.text}
                          copiedKey={copiedId}
                          onOpenInAppUrl={onOpenInAppUrl}
                          onCopyCode={(k, code) => {
                            navigator.clipboard?.writeText(code).catch(() => {});
                            setCopiedId(k);
                            setTimeout(() => setCopiedId(null), 1600);
                          }}
                        />
                      )
                    ) : !isUser && loading ? (
                      <span className="text-xs text-zinc-500 flex items-center gap-2">
                        <i className="fa-solid fa-spinner fa-spin"></i> Streaming instant response...
                      </span>
                    ) : null}

                    {/* Clickable Google Grounding Source Chips (Open Inside NOVA) */}
                    {msg.sources && msg.sources.length > 0 && (
                      <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800 flex flex-wrap gap-1.5">
                        {msg.sources.map((src, idx) => (
                          <button
                            key={`${src.uri}_${idx}`}
                            type="button"
                            data-testid={`ai-grounding-source-${idx}`}
                            onClick={() => onOpenInAppUrl?.(src.uri, src.title || 'Web Source')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300 hover:border-indigo-400 transition-colors cursor-pointer"
                          >
                            <i className="fa-solid fa-globe text-[10px]"></i>
                            <span className="truncate max-w-[180px]">{src.title || 'Web Source'}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Assistant Message Action Bar + Quick Follow-ups */}
                    {!isUser && msg.text && !msg.appHtml && !msg.imageSvg && (!loading || !isLatestAssistant) && (
                      <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800/80 space-y-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(msg.text).catch(() => {});
                              setCopiedId(`msg_${msg.id}`);
                              setTimeout(() => setCopiedId(null), 1600);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:border-indigo-400 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
                          >
                            <i className={`fa-solid ${copiedId === `msg_${msg.id}` ? 'fa-check text-emerald-500' : 'fa-copy'}`}></i>
                            <span>{copiedId === `msg_${msg.id}` ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleSpeakMessage(msg.id, msg.text)}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                              speakingMsgId === msg.id
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 hover:border-indigo-400 text-zinc-700 dark:text-zinc-200'
                            }`}
                          >
                            <i className={`fa-solid ${speakingMsgId === msg.id ? 'fa-stop' : 'fa-volume-high'}`}></i>
                            <span>{speakingMsgId === msg.id ? 'Stop' : 'Listen'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(`nova-ai-${Date.now()}.md`, msg.text, 'text/markdown')
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:border-indigo-400 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1 cursor-pointer"
                          >
                            <i className="fa-solid fa-download"></i>
                            <span>Save .md</span>
                          </button>
                          {!isSupport && (
                            <button
                              type="button"
                              onClick={() => refineMessageDeeply(msgIdx)}
                              disabled={loading}
                              className="px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 text-[11px] font-bold text-cyan-700 dark:text-cyan-300 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <i className="fa-solid fa-atom"></i>
                              <span>Refine Deeply</span>
                            </button>
                          )}
                        </div>

                        {isLatestAssistant && !loading && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {[
                              'Summarize in 3 crisp bullets',
                              'Explain simply in Hinglish',
                              'Show a real practical example'
                            ].map((follow) => (
                              <button
                                key={follow}
                                type="button"
                                onClick={() => sendPrompt(follow)}
                                className="px-2.5 py-1 rounded-full bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold cursor-pointer transition-colors"
                              >
                                {follow}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Interactive App Builder Card */}
                    {msg.appHtml && (
                      <div
                        data-testid="ai-app-builder-card"
                        className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 overflow-hidden"
                      >
                        <div className="px-3 py-2 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                            {msg.appTitle || 'Interactive App'}
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                setAppViewTabByMsg((prev) => ({ ...prev, [msg.id]: 'preview' }))
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                activeAppTab === 'preview'
                                  ? 'bg-purple-600 text-white'
                                  : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              Live Preview
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setAppViewTabByMsg((prev) => ({ ...prev, [msg.id]: 'code' }))
                              }
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                activeAppTab === 'code'
                                  ? 'bg-purple-600 text-white'
                                  : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              Code
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setFullscreenApp({
                                  title: msg.appTitle || 'NOVA AI App',
                                  html: msg.appHtml!
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-[11px] font-semibold cursor-pointer flex items-center gap-1"
                            >
                              <i className="fa-solid fa-expand text-[10px]"></i>
                              <span>Fullscreen</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(msg.appHtml!).catch(() => {});
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1600);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-[11px] font-semibold cursor-pointer"
                            >
                              {copiedId === msg.id ? 'Copied!' : 'Copy'}
                            </button>
                            <button
                              type="button"
                              data-testid="ai-app-download-btn"
                              onClick={() =>
                                downloadTextFile(
                                  `${(msg.appTitle || 'nova-app').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`,
                                  msg.appHtml!,
                                  'text/html'
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Download .html
                            </button>
                          </div>
                        </div>

                        {activeAppTab === 'preview' ? (
                          <iframe
                            title={msg.appTitle || 'NOVA AI App'}
                            data-testid="ai-app-preview-iframe"
                            srcDoc={msg.appHtml}
                            sandbox="allow-scripts allow-modals"
                            className="w-full h-80 sm:h-96 bg-white"
                          />
                        ) : (
                          <pre className="p-3 text-[11px] leading-relaxed overflow-x-auto max-h-80 bg-zinc-950 text-emerald-300 font-mono">
                            {msg.appHtml}
                          </pre>
                        )}
                      </div>
                    )}

                    {/* Custom AI Vector SVG Artwork + PNG Download */}
                    {msg.imageSvg && (
                      <div
                        data-testid="ai-image-studio-card"
                        className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-950 overflow-hidden p-3 space-y-2.5"
                      >
                        <div
                          className={`mx-auto rounded-xl overflow-hidden bg-zinc-900 flex items-center justify-center ${
                            msg.imageAspectRatio === '16:9'
                              ? 'aspect-video w-full'
                              : msg.imageAspectRatio === '9:16'
                              ? 'aspect-[9/16] max-h-96 w-auto'
                              : 'aspect-square max-w-sm w-full'
                          }`}
                        >
                          <img
                            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(msg.imageSvg)}`}
                            alt="NOVA AI generated artwork"
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            data-testid="ai-image-download-svg"
                            onClick={() =>
                              downloadTextFile(`nova-art-${Date.now()}.svg`, msg.imageSvg!, 'image/svg+xml')
                            }
                            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Download SVG
                          </button>
                          <button
                            type="button"
                            data-testid="ai-image-download-png"
                            onClick={() =>
                              downloadSvgAsPng(
                                msg.imageSvg!,
                                `nova-art-${Date.now()}.png`,
                                msg.imageAspectRatio || '1:1'
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Download PNG
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {loading && messages[messages.length - 1]?.role === 'user' && (
            <div className="flex justify-start">
              <div className="bg-zinc-100 dark:bg-[#191B22] border border-zinc-200/70 dark:border-zinc-800 rounded-2xl rounded-bl-sm px-4 py-3 text-xs text-zinc-600 dark:text-zinc-300 flex items-center gap-2">
                <i className="fa-solid fa-spinner fa-spin"></i>
                {isSupport
                  ? 'Analyzing your problem & preparing steps...'
                  : aiSubMode === 'research'
                  ? 'Running Deep Research across live web sources...'
                  : aiSubMode === 'app'
                  ? 'Building interactive web app...'
                  : aiSubMode === 'image'
                  ? 'Creating high-detail artwork...'
                  : 'Thinking with live web & media intelligence...'}
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <i className="fa-solid fa-circle-exclamation"></i>
                <span>{error}</span>
              </div>
              {messages.some((m) => m.role === 'user') && (
                <button
                  type="button"
                  data-testid="ai-retry-btn"
                  onClick={retryLastPrompt}
                  disabled={loading}
                  className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  Retry
                </button>
              )}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Staged Gallery Photos & Videos Preview Tray + Quick Actions */}
        {(pendingAttachments.length > 0 || isProcessingMedia) && (
          <div
            data-testid="ai-pending-media-tray"
            className="px-3.5 pt-3 pb-2 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-[#11131a] space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5">
                <i className="fa-solid fa-photo-film text-indigo-500"></i>
                {isProcessingMedia
                  ? 'Loading gallery media...'
                  : `Gallery Media (${pendingAttachments.length}/${AI_MAX_ATTACHMENTS})`}
              </span>
              {pendingAttachments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPendingAttachments([])}
                  className="text-[11px] font-semibold text-zinc-500 hover:text-red-500 cursor-pointer"
                >
                  Clear all
                </button>
              )}
            </div>

            {pendingAttachments.length > 0 && (
              <>
                <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                  {pendingAttachments.map((att) => (
                    <div
                      key={att.id}
                      data-testid={`ai-staged-media-${att.kind}`}
                      className="relative group shrink-0 w-24 h-24 rounded-xl overflow-hidden border border-zinc-300 dark:border-zinc-700 bg-zinc-900"
                    >
                      {att.kind === 'video' ? (
                        <>
                          <video
                            src={att.dataUrl}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-cover"
                          />
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                            <span className="w-7 h-7 rounded-full bg-white/20 backdrop-blur-xs border border-white/30 flex items-center justify-center text-white text-[10px]">
                              <i className="fa-solid fa-play ml-0.5"></i>
                            </span>
                          </div>
                        </>
                      ) : (
                        <img
                          src={att.dataUrl}
                          alt={att.name}
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-white uppercase">
                        {att.kind === 'video' ? 'VID' : 'IMG'} • {formatAttachmentSizeLabel(att.sizeBytes)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePendingAttachment(att.id)}
                        aria-label={`Remove ${att.name}`}
                        data-testid={`ai-remove-staged-${att.id}`}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/80 hover:bg-red-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                  ))}
                  {pendingAttachments.length < AI_MAX_ATTACHMENTS && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Add more photos or videos from gallery"
                      className="shrink-0 w-24 h-24 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-indigo-500 text-zinc-500 dark:text-zinc-400 hover:text-indigo-500 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
                    >
                      <i className="fa-solid fa-plus text-sm"></i>
                      <span>Add More</span>
                    </button>
                  )}
                </div>

                {/* Quick Task Pills for Attached Photo / Video */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {quickMediaActions.map((act) => (
                    <button
                      key={act.label}
                      type="button"
                      onClick={() => sendPrompt(act.prompt)}
                      disabled={loading}
                      className="px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 text-[11px] font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      {act.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* URL Web Reader Detection Badge */}
        {!isSupport && detectedUrlsInPrompt.length > 0 && (
          <div
            data-testid="ai-url-reader-badge"
            className="px-3.5 py-1.5 border-t border-zinc-200 dark:border-zinc-800 bg-cyan-500/10 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 flex items-center gap-2"
          >
            <i className="fa-solid fa-link"></i>
            <span>URL Web Reader Active ({detectedUrlsInPrompt.length} link{detectedUrlsInPrompt.length > 1 ? 's' : ''} will be read live)</span>
          </div>
        )}

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt();
          }}
          className="p-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0e1015] flex items-end gap-2"
        >
          <button
            type="button"
            data-testid="ai-attach-media-btn"
            aria-label="Add photo or video from gallery"
            title="Add photo or video from gallery"
            disabled={loading || isProcessingMedia}
            onClick={() => fileInputRef.current?.click()}
            className={`px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              pendingAttachments.length > 0
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'bg-white dark:bg-[#191B22] border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-300'
            }`}
          >
            <i className="fa-solid fa-photo-film text-sm"></i>
            <span className="hidden sm:inline">
              {pendingAttachments.length > 0 ? `Gallery (${pendingAttachments.length})` : 'Photo / Video'}
            </span>
          </button>

          <button
            type="button"
            data-testid="ai-voice-prompt-btn"
            aria-label="Speak prompt with microphone"
            title="Speak prompt with microphone"
            disabled={loading}
            onClick={handleVoiceDictation}
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              isListeningVoice
                ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                : 'bg-white dark:bg-[#191B22] border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-indigo-500 hover:text-indigo-600'
            }`}
          >
            <i className="fa-solid fa-microphone text-sm"></i>
          </button>

          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const items = e.clipboardData?.files;
              if (items && items.length > 0) {
                const mediaFiles = Array.from(items).filter((f) => detectAiAttachmentKind(f.type) !== null);
                if (mediaFiles.length > 0) {
                  e.preventDefault();
                  handleFilesSelected(mediaFiles);
                }
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendPrompt();
              }
            }}
            rows={1}
            placeholder={
              pendingAttachments.length > 0
                ? 'Ask to search, explain, extract text, or work on your photo/video...'
                : isSupport
                ? 'Describe problem or attach a screenshot/video...'
                : aiSubMode === 'research'
                ? 'Topic, comparison, or paste any https:// link for Deep Research...'
                : aiSubMode === 'app'
                ? refineLastApp && latestGeneratedApp
                  ? `Ask changes to upgrade ${latestGeneratedApp.appTitle || 'your app'}...`
                  : 'Describe the app or attach a UI photo/video...'
                : aiSubMode === 'image'
                ? 'Describe artwork or attach a reference photo...'
                : 'Ask anything, paste https:// URLs, or attach gallery photos/videos...'
            }
            data-testid={isSupport ? 'support-ai-input' : 'nova-ai-input'}
            className="flex-1 min-w-0 bg-white dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-700 rounded-xl px-3.5 py-2.5 text-sm text-zinc-900 dark:text-white outline-none focus:border-blue-500 resize-none max-h-28"
          />
          <button
            type="submit"
            disabled={(!input.trim() && pendingAttachments.length === 0) || loading || isProcessingMedia}
            data-testid={isSupport ? 'support-ai-submit' : 'nova-ai-submit'}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold text-white disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shrink-0 ${
              isSupport
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : aiSubMode === 'research'
                ? 'bg-cyan-600 hover:bg-cyan-700'
                : aiSubMode === 'app'
                ? 'bg-purple-600 hover:bg-purple-700'
                : aiSubMode === 'image'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            <i className="fa-solid fa-paper-plane text-xs"></i>
            <span>
              {isSupport
                ? 'Solve'
                : aiSubMode === 'research'
                ? 'Research'
                : aiSubMode === 'app'
                ? refineLastApp && latestGeneratedApp
                  ? 'Upgrade'
                  : 'Build'
                : aiSubMode === 'image'
                ? 'Generate'
                : 'Ask'}
            </span>
          </button>
        </form>
      </div>

      {/* Fullscreen App Builder Modal */}
      {fullscreenApp && (
        <div
          data-testid="ai-app-fullscreen-modal"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full h-full sm:h-[92vh] sm:max-w-5xl bg-white dark:bg-[#121318] sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <span className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                {fullscreenApp.title}
              </span>
              <button
                type="button"
                aria-label="Close fullscreen preview"
                onClick={() => setFullscreenApp(null)}
                className="px-3 py-1.5 rounded-xl bg-zinc-200 dark:bg-zinc-800 hover:bg-red-500 hover:text-white text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
            <iframe
              title={fullscreenApp.title}
              srcDoc={fullscreenApp.html}
              sandbox="allow-scripts allow-modals"
              className="flex-1 w-full bg-white border-0"
            />
          </div>
        </div>
      )}

      {/* Saved Problem History for Support Mode */}
      {isSupport && tickets.length > 0 && (
        <div className="bg-white dark:bg-[#121318] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
              <i className="fa-solid fa-clock-rotate-left text-emerald-600"></i>
              Your Solved Problems History
            </h3>
            <button
              type="button"
              onClick={handleClearSupportHistory}
              className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
            >
              Clear History
            </button>
          </div>
          <div className="space-y-2.5 max-h-64 overflow-y-auto">
            {tickets.map((t) => (
              <div
                key={t.id}
                className="p-3 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#191B22] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 font-semibold">
                    {t.category}
                  </span>
                  <span className="text-zinc-400">
                    {new Date(t.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs font-bold text-zinc-900 dark:text-white">{t.problem}</p>
                <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-wrap line-clamp-4">
                  {t.aiResponse}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
