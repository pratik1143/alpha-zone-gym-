'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, X, CalendarDays } from 'lucide-react';
import { useGymStore } from '@/store';
import { getISTDateStr, getCanonicalISTDate } from '@/hooks/useTodaysPayments';
import MemberAvatar from '../components/MemberAvatar';
import { memberLabel } from '@/lib/memberNumber';
import { isPtMember, ptExpiryOf } from '@/lib/ptMember';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Kind = 'all' | 'gym' | 'pt';
type Renewal = { member: any; date: string; kind: 'gym' | 'pt' };

const toDateKey = (raw: unknown): string => {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const key = getCanonicalISTDate(s);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : '';
};

const pad = (n: number) => String(n).padStart(2, '0');
const prettyDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

export default function RenewalsCalendarPage() {
  const router = useRouter();
  const { members } = useGymStore() as any;
  const todayKey = getISTDateStr();
  const [year, setYear] = useState(() => Number(todayKey.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(todayKey.slice(5, 7)) - 1); // 0-11
  const [kind, setKind] = useState<Kind>('all');
  const [pickDate, setPickDate] = useState<string | null>(null);

  // Every membership (and PT) expiry, as one list of renewals.
  const renewals = useMemo<Renewal[]>(() => {
    const out: Renewal[] = [];
    (members || []).forEach((m: any) => {
      if (m?.deleted) return;
      const gym = toDateKey(m.expiryDate);
      if (gym && kind !== 'pt') out.push({ member: m, date: gym, kind: 'gym' });
      if (kind !== 'gym' && isPtMember(m)) {
        const pt = toDateKey(ptExpiryOf(m));
        if (pt) out.push({ member: m, date: pt, kind: 'pt' });
      }
    });
    return out;
  }, [members, kind]);

  const byDate = useMemo(() => {
    const map = new Map<string, Renewal[]>();
    renewals.forEach((r) => {
      const list = map.get(r.date) || [];
      list.push(r);
      map.set(r.date, list);
    });
    return map;
  }, [renewals]);

  const monthCounts = useMemo(() => {
    const counts = Array(12).fill(0);
    renewals.forEach((r) => {
      if (Number(r.date.slice(0, 4)) === year) counts[Number(r.date.slice(5, 7)) - 1] += 1;
    });
    return counts;
  }, [renewals, year]);

  const monthKeyPrefix = `${year}-${pad(month + 1)}`;
  const monthList = useMemo(
    () => renewals.filter((r) => r.date.startsWith(monthKeyPrefix)).sort((a, b) => a.date.localeCompare(b.date)),
    [renewals, monthKeyPrefix]
  );

  // Calendar grid: blanks before the 1st, then each day.
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const goMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setMonth(m);
    setYear(y);
  };

  const openProfile = (member: any) => {
    router.push(`/dashboard/members/${encodeURIComponent(member.id || member.memberId)}`);
  };

  const onDayClick = (dateKey: string) => {
    const list = byDate.get(dateKey) || [];
    if (list.length === 0) return;
    // One renewal opens the profile directly; two or more ask which profile to open.
    if (list.length === 1) openProfile(list[0].member);
    else setPickDate(dateKey);
  };

  const pickList = pickDate ? byDate.get(pickDate) || [] : [];

  return (
    <div className="max-w-[1200px] mx-auto pb-10 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#0b5cbe]">
            <CalendarDays size={22} />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 leading-tight">Upcoming Renewals</h1>
            <p className="text-sm text-slate-500 font-medium">Kisi bhi mahine ke renewals dekho. Date par click karke member ka profile kholo.</p>
          </div>
        </div>
        <div className="flex gap-1.5 rounded-full bg-slate-100 p-1">
          {([['all', 'All'], ['gym', 'Gym'], ['pt', 'PT']] as [Kind, string][]).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`px-4 py-1.5 rounded-full text-sm font-bold cursor-pointer border-none transition-colors ${
                kind === k ? 'bg-slate-900 text-white shadow' : 'bg-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Year + month filter */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-center gap-4">
          <button type="button" onClick={() => setYear((y) => y - 1)} className="p-1.5 rounded-xl hover:bg-slate-100 cursor-pointer border-none bg-transparent text-slate-600" aria-label="Previous year">
            <ChevronLeft size={18} />
          </button>
          <span className="text-lg font-black text-slate-900 w-20 text-center">{year}</span>
          <button type="button" onClick={() => setYear((y) => y + 1)} className="p-1.5 rounded-xl hover:bg-slate-100 cursor-pointer border-none bg-transparent text-slate-600" aria-label="Next year">
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-2">
          {MONTHS.map((name, i) => (
            <button
              key={name}
              type="button"
              onClick={() => setMonth(i)}
              className={`rounded-xl px-2 py-2.5 text-sm font-extrabold cursor-pointer border transition-colors ${
                month === i
                  ? 'bg-[#0b5cbe] text-white border-[#0b5cbe] shadow'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#0b5cbe]'
              }`}
            >
              {name}
              <span className={`block text-xs font-bold ${month === i ? 'text-blue-100' : 'text-slate-400'}`}>{monthCounts[i]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Calendar */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5">
        <div className="flex items-center justify-between mb-4">
          <button type="button" onClick={() => goMonth(-1)} className="p-2 rounded-xl hover:bg-slate-100 cursor-pointer border-none bg-transparent text-slate-600" aria-label="Previous month">
            <ChevronLeft size={20} />
          </button>
          <div className="text-center">
            <h2 className="text-lg font-black text-slate-900">{MONTHS_FULL[month]} {year}</h2>
            <p className="text-sm font-semibold text-slate-500">{monthList.length} renewal{monthList.length === 1 ? '' : 's'}</p>
          </div>
          <button type="button" onClick={() => goMonth(1)} className="p-2 rounded-xl hover:bg-slate-100 cursor-pointer border-none bg-transparent text-slate-600" aria-label="Next month">
            <ChevronRight size={20} />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 text-center mb-1.5">
          {WEEKDAYS.map((d) => (
            <div key={d} className="text-xs font-extrabold uppercase tracking-wide text-slate-400">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {cells.map((day, idx) => {
            if (day === null) return <div key={`b${idx}`} />;
            const key = `${monthKeyPrefix}-${pad(day)}`;
            const list = byDate.get(key) || [];
            const isToday = key === todayKey;
            const isPast = key < todayKey;
            const has = list.length > 0;
            return (
              <button
                key={key}
                type="button"
                disabled={!has}
                onClick={() => onDayClick(key)}
                title={has ? list.map((r) => r.member.name).join(', ') : undefined}
                className={`min-h-[64px] sm:min-h-[92px] rounded-2xl border p-1.5 sm:p-2 text-left flex flex-col justify-between transition-all ${
                  has
                    ? isPast
                      ? 'bg-rose-50 border-rose-200 hover:border-rose-400 cursor-pointer'
                      : 'bg-blue-50 border-blue-200 hover:border-[#0b5cbe] hover:shadow cursor-pointer'
                    : 'bg-white border-slate-100 cursor-default'
                } ${isToday ? 'ring-2 ring-[#0b5cbe]' : ''}`}
              >
                <span className={`text-sm font-black ${isToday ? 'text-[#0b5cbe]' : has ? 'text-slate-900' : 'text-slate-400'}`}>{day}</span>
                {has && (
                  <span className="space-y-0.5">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-extrabold text-white ${isPast ? 'bg-rose-500' : 'bg-[#0b5cbe]'}`}>
                      {list.length}
                    </span>
                    <span className="hidden sm:block truncate text-xs font-semibold text-slate-600">
                      {list[0].member.name}{list.length > 1 ? ` +${list.length - 1}` : ''}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs font-semibold text-slate-400">
          Neela = aane wala renewal, laal = jo date nikal chuki hai. Ek date par 2 ya zyada members hon to popup mein se profile chuno.
        </p>
      </div>

      {/* List for the month (also handy on phones) */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-5">
        <h3 className="text-base font-black text-slate-900 mb-3">{MONTHS_FULL[month]} ke renewals</h3>
        {monthList.length === 0 ? (
          <p className="text-sm font-semibold text-slate-400 py-6 text-center">Is mahine koi renewal nahi hai.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {monthList.map((r) => (
              <button
                key={`${r.member.id}-${r.kind}-${r.date}`}
                type="button"
                onClick={() => openProfile(r.member)}
                className="w-full flex items-center gap-3 py-3 text-left cursor-pointer bg-transparent border-none hover:bg-slate-50 rounded-xl px-2"
              >
                <MemberAvatar member={r.member} size={40} className="w-10 h-10 rounded-full object-cover shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-extrabold text-slate-900 truncate">{r.member.name}</span>
                  <span className="block text-xs font-semibold text-slate-500 truncate">
                    {memberLabel(r.member)} · {r.member.phone || '-'} · {r.kind === 'pt' ? 'PT' : r.member.plan || 'Membership'}
                  </span>
                </span>
                <span className={`shrink-0 text-sm font-extrabold ${r.date < todayKey ? 'text-rose-600' : 'text-[#0b5cbe]'}`}>{prettyDate(r.date)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Popup: more than one member on the same date */}
      {pickDate && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40" onClick={() => setPickDate(null)}>
          <div className="bg-white rounded-3xl w-full max-w-md p-5 shadow-2xl border border-slate-200" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-lg font-black text-slate-900">{prettyDate(pickDate)}</h3>
                <p className="text-sm font-semibold text-slate-500">{pickList.length} members ka renewal hai. Kiska profile kholna hai?</p>
              </div>
              <button type="button" onClick={() => setPickDate(null)} className="p-1.5 rounded-xl hover:bg-slate-100 cursor-pointer border-none bg-transparent text-slate-500" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {pickList.map((r) => (
                <button
                  key={`${r.member.id}-${r.kind}`}
                  type="button"
                  onClick={() => { setPickDate(null); openProfile(r.member); }}
                  className="w-full flex items-center gap-3 rounded-2xl border border-slate-200 p-3 text-left cursor-pointer bg-white hover:border-[#0b5cbe] hover:bg-blue-50/40"
                >
                  <MemberAvatar member={r.member} size={44} className="w-11 h-11 rounded-full object-cover shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold text-slate-900 truncate">{r.member.name}</span>
                    <span className="block text-xs font-semibold text-slate-500 truncate">
                      {memberLabel(r.member)} · {r.member.phone || '-'}
                    </span>
                    <span className="block text-xs font-semibold text-slate-400 truncate">{r.kind === 'pt' ? 'PT renewal' : r.member.plan || 'Membership'}</span>
                  </span>
                  <ChevronRight size={16} className="text-slate-400 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
