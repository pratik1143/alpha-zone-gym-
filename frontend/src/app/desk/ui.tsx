'use client';

/* eslint-disable @next/next/no-img-element */
import { fastAvatarUrl, originalAvatarUrl, resolveAvatarUrl } from '@/lib/avatar';
import type { Person, Tone } from './data';

export const INPUT = 'w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100';
export const BUTTON = 'inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[13px] font-bold transition cursor-pointer active:scale-[.98] disabled:opacity-50 disabled:cursor-wait';
export const PRIMARY = `${BUTTON} bg-blue-600 text-white shadow-sm shadow-blue-200 hover:bg-blue-700`;
export const SOFT = `${BUTTON} border border-slate-200 bg-white text-slate-700 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700`;
export const CARD = 'rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,.04),0_8px_24px_-12px_rgba(15,23,42,.10)]';

const TONES: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  red: 'bg-rose-50 text-rose-700 ring-rose-600/15',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/15',
  gray: 'bg-slate-100 text-slate-600 ring-slate-500/15',
};

export function Badge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset ${TONES[tone]}`}>{children}</span>;
}

export function Avatar({ person, size = 44 }: { person: Person; size?: number }) {
  return (
    <img
      src={fastAvatarUrl(resolveAvatarUrl(person), size)}
      decoding="async"
      onError={(e) => {
        const original = originalAvatarUrl(e.currentTarget.getAttribute('src') || '');
        if (original !== e.currentTarget.getAttribute('src')) { e.currentTarget.src = original; return; }
        e.currentTarget.onerror = null;
        e.currentTarget.src = '/gym_logo_small.png';
      }}
      alt=""
      loading="lazy"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full border border-slate-200 bg-slate-100 object-cover"
    />
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-10 text-center text-sm font-medium text-slate-400">{children}</p>;
}
