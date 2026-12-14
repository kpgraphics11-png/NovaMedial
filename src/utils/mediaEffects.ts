export interface MediaEffectPreset {
  id: string;
  label: string;
  filter: string;
  badgeColor: string;
}

export interface CaptionEffectPreset {
  id: string;
  label: string;
  previewText: string;
  className: string;
  swatchClass: string;
}

export interface StickerItem {
  id: string;
  label: string;
  category: 'Reactions' | 'Desi Vibes' | 'Love' | 'Greetings';
  svgDataUri: string;
}

export const MEDIA_EFFECTS: MediaEffectPreset[] = [
  { id: 'normal', label: 'Normal', filter: 'none', badgeColor: 'bg-zinc-200' },
  {
    id: 'grayscale',
    label: 'Grayscale',
    filter: 'grayscale(1)',
    badgeColor: 'bg-zinc-500',
  },
  {
    id: 'sepia',
    label: 'Sepia',
    filter: 'sepia(0.85) contrast(1.06)',
    badgeColor: 'bg-amber-600',
  },
  {
    id: 'vibrant',
    label: 'Vibrant',
    filter: 'saturate(1.45) contrast(1.08) brightness(1.04)',
    badgeColor: 'bg-amber-400',
  },
  {
    id: 'golden',
    label: 'Golden Hour',
    filter: 'sepia(0.24) saturate(1.42) brightness(1.06) contrast(1.05)',
    badgeColor: 'bg-yellow-500',
  },
  {
    id: 'vintage',
    label: 'Vintage',
    filter: 'sepia(0.42) contrast(1.05) brightness(0.96)',
    badgeColor: 'bg-amber-700',
  },
  {
    id: 'noir',
    label: 'Noir B&W',
    filter: 'grayscale(1) contrast(1.22)',
    badgeColor: 'bg-zinc-900',
  },
  {
    id: 'sunset',
    label: 'Warm Sunset',
    filter: 'sepia(0.26) saturate(1.4) hue-rotate(-14deg) brightness(1.05)',
    badgeColor: 'bg-orange-500',
  },
  {
    id: 'cyber',
    label: 'Cool Cyber',
    filter: 'contrast(1.18) saturate(1.35) hue-rotate(190deg) brightness(1.03)',
    badgeColor: 'bg-cyan-500',
  },
  {
    id: 'dreamy',
    label: 'Dreamy Glow',
    filter: 'brightness(1.12) contrast(0.94) saturate(1.25)',
    badgeColor: 'bg-pink-400',
  },
  {
    id: 'cinema',
    label: 'Cinema Teal',
    filter: 'contrast(1.16) saturate(1.15) hue-rotate(-8deg)',
    badgeColor: 'bg-teal-600',
  },
  {
    id: 'fade',
    label: 'Fade Film',
    filter: 'contrast(0.88) brightness(1.08) saturate(0.84)',
    badgeColor: 'bg-slate-400',
  },
  {
    id: 'punch',
    label: 'High Contrast',
    filter: 'contrast(1.32) saturate(1.18)',
    badgeColor: 'bg-rose-500',
  },
  {
    id: 'pastel',
    label: 'Soft Pastel',
    filter: 'brightness(1.1) saturate(0.96) contrast(0.94)',
    badgeColor: 'bg-indigo-400',
  },
];

export interface HidePortionStylePreset {
  id: 'blur' | 'pixelate' | 'blackout' | 'frost';
  label: string;
  description: string;
  icon: string;
}

export const HIDE_PORTION_STYLES: HidePortionStylePreset[] = [
  { id: 'blur', label: 'Blur', description: 'Soft privacy blur', icon: 'fa-droplet' },
  { id: 'pixelate', label: 'Pixelate', description: 'Mosaic censor blocks', icon: 'fa-border-all' },
  { id: 'blackout', label: 'Solid Black', description: 'Opaque blackout bar', icon: 'fa-square' },
  { id: 'frost', label: 'Frosted', description: 'Matte frosted glass', icon: 'fa-snowflake' },
];

export const CAPTION_EFFECTS: CaptionEffectPreset[] = [
  {
    id: 'classic',
    label: 'Classic',
    previewText: 'Clean Text',
    className: '',
    swatchClass: 'bg-zinc-100 text-zinc-800 border-zinc-200',
  },
  {
    id: 'neon',
    label: 'Neon Glow',
    previewText: 'NEON',
    className:
      'font-extrabold tracking-wide text-cyan-300 drop-shadow-[0_0_10px_rgba(34,211,238,0.85)] bg-zinc-950/85 px-2.5 py-1 rounded-lg inline-block',
    swatchClass: 'bg-zinc-950 text-cyan-300 border-cyan-500/40',
  },
  {
    id: 'gradient_fire',
    label: 'Fire Gradient',
    previewText: 'FIRE',
    className:
      'font-black bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 bg-clip-text text-transparent',
    swatchClass: 'bg-zinc-900 text-orange-400 border-orange-500/40',
  },
  {
    id: 'retro_shadow',
    label: 'Retro Pop',
    previewText: 'RETRO',
    className:
      'font-black tracking-tight text-amber-300 drop-shadow-[2px_2px_0px_#e11d48] bg-rose-950/80 px-2.5 py-0.5 rounded-md inline-block',
    swatchClass: 'bg-rose-950 text-amber-300 border-rose-500/40',
  },
  {
    id: 'bold_editorial',
    label: 'Editorial',
    previewText: 'HEADLINE',
    className:
      'font-serif italic font-semibold tracking-wide bg-zinc-900 text-white px-3 py-1 rounded-md inline-block',
    swatchClass: 'bg-zinc-900 text-white border-zinc-700',
  },
  {
    id: 'typewriter',
    label: 'Typewriter',
    previewText: 'mono_type',
    className:
      'font-mono font-semibold bg-amber-50 text-zinc-900 border border-amber-300 px-2.5 py-0.5 rounded inline-block',
    swatchClass: 'bg-amber-50 text-zinc-900 border-amber-300',
  },
  {
    id: 'rainbow',
    label: 'Prism',
    previewText: 'PRISM',
    className:
      'font-extrabold bg-gradient-to-r from-indigo-500 via-fuchsia-500 to-emerald-500 bg-clip-text text-transparent',
    swatchClass: 'bg-white text-fuchsia-600 border-fuchsia-300',
  },
];

export function getCaptionEffectClass(effectId?: string | null): string {
  if (!effectId || effectId === 'classic') return '';
  const match = CAPTION_EFFECTS.find((preset) => preset.id === effectId);
  return match ? match.className : '';
}

function makeStickerSvg(bg: string, accent: string, emoji: string, title: string, subtitle?: string): string {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeSub = (subtitle || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220" viewBox="0 0 220 220">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg}"/>
        <stop offset="100%" stop-color="${accent}"/>
      </linearGradient>
    </defs>
    <rect x="10" y="10" width="200" height="200" rx="44" fill="url(#g)" stroke="#ffffff" stroke-width="6"/>
    <circle cx="110" cy="86" r="46" fill="rgba(255,255,255,0.22)"/>
    <text x="110" y="104" text-anchor="middle" font-size="58" font-family="Apple Color Emoji,Segoe UI Emoji,Noto Color Emoji,sans-serif">${emoji}</text>
    <text x="110" y="162" text-anchor="middle" font-size="23" font-weight="800" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" letter-spacing="0.5">${safeTitle}</text>
    ${safeSub ? `<text x="110" y="186" text-anchor="middle" font-size="13" font-weight="700" fill="rgba(255,255,255,0.9)" font-family="system-ui,-apple-system,sans-serif">${safeSub}</text>` : ''}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const STICKER_CATEGORIES: StickerItem['category'][] = [
  'Reactions',
  'Desi Vibes',
  'Love',
  'Greetings',
];

export const STICKER_PACKS: StickerItem[] = [
  // Reactions
  {
    id: 'stk_fire',
    label: 'OP / Fire!',
    category: 'Reactions',
    svgDataUri: makeStickerSvg('#f97316', '#e11d48', '🔥', 'FULL FIRE!', 'Next Level'),
  },
  {
    id: 'stk_lol',
    label: 'Haha LOL',
    category: 'Reactions',
    svgDataUri: makeStickerSvg('#eab308', '#ea580c', '😂', 'HAHAHA!', 'Too Funny'),
  },
  {
    id: 'stk_mindblown',
    label: 'Mind Blown',
    category: 'Reactions',
    svgDataUri: makeStickerSvg('#6366f1', '#7c3aed', '🤯', 'MIND BLOWN', 'Unreal!'),
  },
  {
    id: 'stk_100',
    label: '100% Real',
    category: 'Reactions',
    svgDataUri: makeStickerSvg('#10b981', '#059669', '💯', '100% LEGIT', 'Agreed'),
  },
  // Desi Vibes
  {
    id: 'stk_mast',
    label: 'Mast Hai!',
    category: 'Desi Vibes',
    svgDataUri: makeStickerSvg('#ec4899', '#8b5cf6', '😎', 'MAST HAI!', 'Ek Number'),
  },
  {
    id: 'stk_chai',
    label: 'Chai Pe Charcha',
    category: 'Desi Vibes',
    svgDataUri: makeStickerSvg('#b45309', '#d97706', '☕', 'CHAI TIME', 'Aaja Bhai'),
  },
  {
    id: 'stk_wah',
    label: 'Wah Ustad!',
    category: 'Desi Vibes',
    svgDataUri: makeStickerSvg('#0ea5e9', '#2563eb', '🙌', 'WAH USTAD!', 'Kamaal'),
  },
  {
    id: 'stk_shabash',
    label: 'Shabash!',
    category: 'Desi Vibes',
    svgDataUri: makeStickerSvg('#14b8a6', '#0f766e', '🏆', 'SHABASH!', 'Well Done'),
  },
  // Love
  {
    id: 'stk_dilse',
    label: 'Dil Se',
    category: 'Love',
    svgDataUri: makeStickerSvg('#f43f5e', '#be123c', '❤️', 'DIL SE', 'Pure Love'),
  },
  {
    id: 'stk_hug',
    label: 'Warm Hug',
    category: 'Love',
    svgDataUri: makeStickerSvg('#fb7185', '#db2777', '🤗', 'BIG HUG!', 'Always Here'),
  },
  {
    id: 'stk_star',
    label: 'Superstar',
    category: 'Love',
    svgDataUri: makeStickerSvg('#f59e0b', '#d97706', '🌟', 'SUPERSTAR', 'Shining'),
  },
  {
    id: 'stk_miss',
    label: 'Miss You',
    category: 'Love',
    svgDataUri: makeStickerSvg('#a855f7', '#ec4899', '🥺', 'MISS YOU', 'Reply Jaldi'),
  },
  // Greetings
  {
    id: 'stk_namaste',
    label: 'Namaste!',
    category: 'Greetings',
    svgDataUri: makeStickerSvg('#f97316', '#f59e0b', '🙏', 'NAMASTE!', 'Swagat Hai'),
  },
  {
    id: 'stk_gm',
    label: 'Good Morning',
    category: 'Greetings',
    svgDataUri: makeStickerSvg('#38bdf8', '#f59e0b', '☀️', 'GOOD MORNING', 'Fresh Day'),
  },
  {
    id: 'stk_gn',
    label: 'Good Night',
    category: 'Greetings',
    svgDataUri: makeStickerSvg('#1e1b4b', '#4338ca', '🌙', 'GOOD NIGHT', 'Sweet Dreams'),
  },
  {
    id: 'stk_party',
    label: 'Celebrate!',
    category: 'Greetings',
    svgDataUri: makeStickerSvg('#8b5cf6', '#ec4899', '🥳', 'PARTY TIME', 'Celebration'),
  },
];
