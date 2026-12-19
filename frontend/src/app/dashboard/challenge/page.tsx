'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Trophy, Flame, Search, Users, CheckCircle2, CalendarDays, Medal, RefreshCw } from 'lucide-react';
import API from '@/services/api';
import { watchGate } from '@/services/watchGate';

const CHALLENGE_DAYS = 180;
const START_KEY = 'attendance_challenge_start';
const DAY_MS = 86400000;

const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayNum = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
};
const addDays = (s: string, n: number) => new Date((dayNum(s) + n) * DAY_MS).toISOString().slice(0, 10);

function logDate(log: any): Date | null {
  const raw = log.checkIn || log.timestamp || log.createdAt || log.date;
  if (!raw) return null;
  let d: Date;
  if (typeof raw === 'string') d = new Date(raw);
  else if (raw.seconds) d = new Date(raw.seconds * 1000);
  else if (typeof raw.toDate === 'function') d = raw.toDate();
  else d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

interface Row {
  id: string;
  name: string;
  phone: string;
  photo: string;
  days: number;
  streak: number;
  bestStreak: number;
  lastVisit: string | null;
  sinceLast: number | null;
  rank: number;
}

export default function AttendanceChallengePage() {
  const today = istDay(new Date());
  const [members, setMembers] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(START_KEY);
      if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) return saved;
    }
    return today.slice(0, 8) + '01';
  });

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const opts = { timeout: 30000 };
        const [m, a] = await Promise.all([API.get('/members', opts), API.get('/attendance/records', opts)]);
        if (stopped) return;
        setMembers(Array.isArray(m.data) ? m.data : []);
        setLogs(Array.isArray(a.data) ? a.data : []);
        setFailed(false);
      } catch {
        if (!stopped) setFailed(true);
      }
      if (!stopped) setLoading(false);
    };
    const stop = watchGate(load);
    return () => { stopped = true; stop(); };
  }, []);

  const changeStart = (v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    setStart(v);
    try { window.localStorage.setItem(START_KEY, v); } catch {}
  };

  const end = addDays(start, CHALLENGE_DAYS - 1);
  const dayOfChallenge = Math.min(CHALLENGE_DAYS, Math.max(0, dayNum(today) - dayNum(start) + 1));
  const daysLeft = Math.max(0, CHALLENGE_DAYS - dayOfChallenge);

  const rows = useMemo<Row[]>(() => {
    // member id / biometric id -> set of attended IST dates inside the challenge window
    const byMember = new Map<string, Set<string>>();
    const memberKey = new Map<string, string>();
    for (const m of members) {
      const id = String(m.id || m.memberId || '');
      if (!id) continue;
      memberKey.set(id, id);
      if (m.memberId) memberKey.set(String(m.memberId), id);
      if (m.biometricId) memberKey.set('bio:' + String(m.biometricId), id);
    }
    for (const log of logs) {
      if (log.employeeId) continue;
      const d = logDate(log);
      if (!d) continue;
      const day = istDay(d);
      if (day < start || day > end) continue;
      const id = (log.memberId && memberKey.get(String(log.memberId))) || (log.biometricId && memberKey.get('bio:' + String(log.biometricId)));
      if (!id) continue;
      if (!byMember.has(id)) byMember.set(id, new Set());
      byMember.get(id)!.add(day);
    }

    const list: Omit<Row, 'rank'>[] = [];
    for (const m of members) {
      const id = String(m.id || m.memberId || '');
      if (!id) continue;
      const status = String(m.status || '').toLowerCase();
      const set = byMember.get(id);
      // Everyone currently in the gym takes part; others only if they attended during the challenge.
      if (!set && (status === 'expired' || status === 'inactive' || status === 'deleted')) continue;
      const dates = Array.from(set || []).sort();

      let best = 0, run = 0, prev = -1;
      for (const d of dates) {
        const n = dayNum(d);
        run = n === prev + 1 ? run + 1 : 1;
        if (run > best) best = run;
        prev = n;
      }
      // Current streak: unbroken days ending today (or yesterday, if they have not come in yet today).
      let streak = 0;
      if (dates.length) {
        const last = dates[dates.length - 1];
        const gap = dayNum(today) - dayNum(last);
        if (gap <= 1) {
          streak = 1;
          for (let i = dates.length - 2; i >= 0; i--) {
            if (dayNum(dates[i]) === dayNum(dates[i + 1]) - 1) streak++;
            else break;
          }
        }
      }
      const lastVisit = dates.length ? dates[dates.length - 1] : null;
      list.push({
        id,
        name: m.name || m.fullName || 'Member',
        phone: m.phone || '',
        photo: m.photo || m.avatarUrl || m.photoURL || '',
        days: dates.length,
        streak,
        bestStreak: best,
        lastVisit,
        sinceLast: lastVisit ? dayNum(today) - dayNum(lastVisit) : null,
      });
    }

    list.sort((a, b) => b.days - a.days || b.streak - a.streak || b.bestStreak - a.bestStreak || a.name.localeCompare(b.name));
    return list.map((r, i) => ({ ...r, rank: i + 1 }));
  }, [members, logs, start, end, today]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q) || r.phone.includes(q));
  }, [rows, search]);

  const top3 = rows.slice(0, 3).filter((r) => r.days > 0);
  const completed = rows.filter((r) => r.days >= CHALLENGE_DAYS).length;
  const activeWeek = rows.filter((r) => r.sinceLast !== null && r.sinceLast <= 6).length;
  const participants = rows.filter((r) => r.days > 0).length;
  const avg = participants ? Math.round(rows.reduce((s, r) => s + r.days, 0) / participants) : 0;

  const statusOf = (r: Row) => {
    if (r.days >= CHALLENGE_DAYS) return { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    if (r.sinceLast === null) return { label: 'Not started', cls: 'bg-slate-100 text-slate-500 border-slate-200' };
    if (r.sinceLast <= 3) return { label: 'On track', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    if (r.sinceLast <= 7) return { label: 'Slipping', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    return { label: 'Dropped', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
  };

  const medal = ['text-amber-500', 'text-slate-400', 'text-orange-500'];

  return (
    <div className="max-w-6xl mx-auto pb-10 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-3">
            <Trophy className="text-amber-500" size={26} /> 180 Days Attendance Challenge
          </h1>
          <p className="text-slate-500 font-medium text-sm mt-1">
            Day {dayOfChallenge} of {CHALLENGE_DAYS} · {daysLeft} days left · ends {end}
          </p>
        </div>
        <label className="text-sm font-bold text-slate-600 flex items-center gap-2">
          <CalendarDays size={16} /> Challenge start
          <input
            type="date"
            value={start}
            onChange={(e) => changeStart(e.target.value)}
            className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold text-slate-800 outline-none focus:border-blue-600"
          />
        </label>
      </div>

      {failed && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold flex items-center gap-2">
          <RefreshCw size={14} /> Could not load the latest attendance. Showing what was loaded last.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Participants', value: participants, icon: Users },
          { label: 'Active this week', value: activeWeek, icon: Flame },
          { label: 'Avg days attended', value: avg, icon: CalendarDays },
          { label: 'Completed 180', value: completed, icon: CheckCircle2 },
        ].map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-2xl p-4">
            <c.icon size={16} className="text-blue-600 mb-2" />
            <div className="text-2xl font-black text-slate-900">{c.value}</div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">{c.label}</div>
          </div>
        ))}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-slate-400 font-bold">Loading attendance…</div>
      ) : (
        <>
          {top3.length > 0 && (
            <div className="bg-gradient-to-br from-amber-50 to-white border border-amber-200 rounded-3xl p-5">
              <h2 className="text-sm font-black text-amber-700 uppercase tracking-wider mb-3 flex items-center gap-2">
                <Medal size={16} /> Leaderboard — Top {top3.length}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {top3.map((r, i) => (
                  <Link
                    key={r.id}
                    href={`/dashboard/members/${r.id}`}
                    className={`bg-white rounded-2xl border p-4 no-underline ${i === 0 ? 'border-amber-300 shadow-md' : 'border-slate-200'}`}
                  >
                    <div className="flex items-center gap-3">
                      <Trophy size={i === 0 ? 30 : 24} className={medal[i]} />
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-400">#{r.rank}</div>
                        <div className="font-black text-slate-900 truncate">{r.name}</div>
                      </div>
                    </div>
                    <div className="mt-3 flex items-baseline gap-1">
                      <span className="text-3xl font-black text-slate-900">{r.days}</span>
                      <span className="text-xs font-bold text-slate-500">/ {CHALLENGE_DAYS} days</span>
                    </div>
                    <div className="text-xs font-bold text-orange-600 flex items-center gap-1 mt-1">
                      <Flame size={12} /> {r.streak} day streak · best {r.bestStreak}
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center gap-2">
              <Search size={16} className="text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search member by name or phone…"
                className="flex-1 bg-transparent outline-none text-sm font-semibold text-slate-800"
              />
              <span className="text-xs font-bold text-slate-400">{visible.length} members</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50">
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3 min-w-[180px]">Progress</th>
                    <th className="px-4 py-3 text-center">Streak</th>
                    <th className="px-4 py-3 text-center">Best</th>
                    <th className="px-4 py-3">Last visit</th>
                    <th className="px-4 py-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map((r) => {
                    const st = statusOf(r);
                    const pct = Math.min(100, Math.round((r.days / CHALLENGE_DAYS) * 100));
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-black text-slate-700">
                          {r.rank <= 3 && r.days > 0 ? <Trophy size={15} className={medal[r.rank - 1]} /> : `#${r.rank}`}
                        </td>
                        <td className="px-4 py-3">
                          <Link href={`/dashboard/members/${r.id}`} className="font-bold text-slate-900 hover:text-blue-700 no-underline">
                            {r.name}
                          </Link>
                          <div className="text-xs text-slate-400 font-semibold">{r.phone}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-xs font-black text-slate-700 w-16 text-right">{r.days}/{CHALLENGE_DAYS}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center font-black text-orange-600">{r.streak > 0 ? `🔥 ${r.streak}` : '—'}</td>
                        <td className="px-4 py-3 text-center font-bold text-slate-600">{r.bestStreak || '—'}</td>
                        <td className="px-4 py-3 text-slate-600 font-semibold">
                          {r.lastVisit ? (r.sinceLast === 0 ? 'Today' : `${r.sinceLast}d ago`) : '—'}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${st.cls}`}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                  {visible.length === 0 && (
                    <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400 font-bold">No members found</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
