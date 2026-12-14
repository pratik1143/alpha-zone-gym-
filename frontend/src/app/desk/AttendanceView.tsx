'use client';

import { useEffect, useState } from 'react';
import { Download, LogOut, Search } from 'lucide-react';
import API from '@/services/api';
import toast from '@/lib/toast';
import { watchGate } from '@/services/watchGate';
import { dateOf, dayOf, downloadCsv, pinOf, timeOf, type Person } from './data';
import { Avatar, Badge, CARD, Empty, INPUT, SOFT } from './ui';
import type { Visit } from './HomeView';

export default function AttendanceView({ findPerson, initialSearch, initialDays }: {
  findPerson: (visit: Visit) => Person | undefined;
  initialSearch: string;
  initialDays: number;
}) {
  const today = dayOf(Date.now());
  const [from, setFrom] = useState(() => dayOf(Date.now() - initialDays * 86400000));
  const [to, setTo] = useState(today);
  const [search, setSearch] = useState(initialSearch);
  const [rows, setRows] = useState<Visit[] | null>(null);
  const [limit, setLimit] = useState(100);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let stopped = false;
    setRows(null);
    const stop = watchGate(async () => {
      try {
        const { data } = await API.get('/attendance/records', { params: { from, to }, timeout: 40000 });
        if (!stopped) setRows(Array.isArray(data) ? data : []);
      } catch {
        if (!stopped) {
          setRows([]);
          toast.error('Could not load attendance.');
        }
      }
    });
    return () => {
      stopped = true;
      stop();
    };
  }, [from, to, reload]);

  const query = search.trim().toLowerCase();
  const list = (rows || []).filter((row) => {
    if (!query) return true;
    const person = findPerson(row);
    // A number is a machine ID and must match exactly; anything else searches the text.
    if (/^\d{1,5}$/.test(query)) return String(row.biometricId || pinOf(person)) === query;
    return `${person?.name || row.memberName || ''} ${person?.phone || row.phone || ''} ${row.memberCode || ''}`.toLowerCase().includes(query);
  });

  const checkOut = async (row: Visit) => {
    try {
      await API.post('/attendance/manual-checkout', { recordId: row.id });
      setReload((n) => n + 1);
    } catch {
      toast.error('Could not check out.');
    }
  };

  const exportCsv = () => downloadCsv(`attendance_${from}_to_${to}.csv`, [
    ['Date', 'Name', 'Machine ID', 'Phone', 'Check in', 'Check out', 'Method', 'Status'],
    ...list.map((row) => {
      const person = findPerson(row);
      return [dayOf(row.checkIn), person?.name || row.memberName || '', row.biometricId || pinOf(person), person?.phone || row.phone || '',
        timeOf(row.checkIn), row.checkOut ? timeOf(row.checkOut) : '', row.method || '', row.status || ''];
    }),
  ]);

  return (
    <div className="space-y-3">
      <div className={`${CARD} grid gap-3 p-4 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end`}>
        <label className="text-xs font-bold text-slate-500">From<input type="date" className={`${INPUT} mt-1`} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="text-xs font-bold text-slate-500">To<input type="date" className={`${INPUT} mt-1`} value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <label className="relative text-xs font-bold text-slate-500">Name, phone or machine ID
          <Search className="pointer-events-none absolute bottom-3.5 left-3.5 h-4 w-4 text-slate-400" />
          <input className={`${INPUT} mt-1 pl-10`} value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <button type="button" onClick={exportCsv} disabled={!list.length} className={SOFT}><Download className="h-4 w-4" />Export</button>
      </div>

      <p className="px-1 text-xs font-bold text-slate-500">
        {rows === null ? 'Loading…' : `${list.length} visits · ${new Set(list.map((r) => r.memberId)).size} people`}
      </p>

      <ul className={`${CARD} divide-y divide-slate-100 overflow-hidden`}>
        {list.slice(0, limit).map((row) => {
          const person = findPerson(row);
          return (
            <li key={row.id} className="flex items-center gap-3 px-4 py-3">
              <Avatar person={person || row} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-black">{person?.name || row.memberName}</div>
                <div className="truncate text-xs font-medium text-slate-500">
                  {dateOf(row.checkIn)} · ID {row.biometricId || pinOf(person) || '—'} · {row.method === 'manual' ? 'Manual' : 'Fingerprint'}
                </div>
              </div>
              {!person ? <Badge tone="amber">Not linked</Badge> : null}
              <div className="text-right text-xs font-bold tabular-nums">
                <div className="text-emerald-600">In {timeOf(row.checkIn)}</div>
                <div className="text-slate-400">{row.checkOut ? `Out ${timeOf(row.checkOut)}` : dayOf(row.checkIn) === today ? 'Inside' : '—'}</div>
              </div>
              {!row.checkOut && dayOf(row.checkIn) === today ? (
                <button type="button" onClick={() => checkOut(row)} className={SOFT} title="Check out"><LogOut className="h-4 w-4" /></button>
              ) : null}
            </li>
          );
        })}
        {rows !== null && list.length === 0 ? <li><Empty>No attendance for these dates.</Empty></li> : null}
      </ul>
      {list.length > limit ? <button type="button" onClick={() => setLimit(limit + 100)} className={`${SOFT} w-full`}>Show more ({list.length - limit} left)</button> : null}
    </div>
  );
}
