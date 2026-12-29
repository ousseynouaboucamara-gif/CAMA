import { useState } from 'react';
import { isSafeDisplayUrl } from '../lib/epgMatch.ts';

interface ChannelLogoProps {
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
}

const FALLBACK_TONES = [
  'bg-emerald-950/70 text-emerald-200 border-emerald-800/40',
  'bg-amber-950/60 text-amber-200 border-amber-800/40',
  'bg-slate-800/90 text-slate-200 border-slate-700/60',
  'bg-sky-950/70 text-sky-200 border-sky-800/40',
  'bg-teal-950/70 text-teal-200 border-teal-800/40',
  'bg-stone-800/90 text-stone-200 border-stone-700/60',
];

function getInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'TV';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function getToneIndex(name: string): number {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) {
    sum = (sum + name.charCodeAt(i)) % FALLBACK_TONES.length;
  }
  return sum;
}

export function ChannelLogo({ name, src, size = 'md' }: ChannelLogoProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = isSafeDisplayUrl(src);

  const dims =
    size === 'sm'
      ? 'w-8 h-8 rounded-md text-[10px]'
      : size === 'lg'
        ? 'w-12 h-12 rounded-lg text-sm'
        : 'w-10 h-10 rounded-lg text-xs';

  if (!safeSrc || failed) {
    const tone = FALLBACK_TONES[getToneIndex(name)];
    return (
      <div
        className={`${dims} ${tone} shrink-0 flex items-center justify-center border font-semibold tracking-wide select-none`}
        aria-hidden="true"
      >
        {getInitials(name)}
      </div>
    );
  }

  return (
    <div
      className={`${dims} shrink-0 overflow-hidden bg-[#18202A] border border-white/10 flex items-center justify-center p-1`}
    >
      <img
        src={safeSrc}
        alt={`Logo ${name}`}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}
