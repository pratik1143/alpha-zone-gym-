'use client';

import { AlertTriangle, LockOpen, Loader2 } from 'lucide-react';
import { membershipOf, timeOf, type Person } from './data';
import { Avatar, Badge, CARD, Empty } from './ui';
import { memberLabel, memberNumber } from '@/lib/memberNumber';

export type Visit = any;

export default function HomeView({ visits, members, findPerson, opening, onOpenGate, onShow }: {
  visits: Visit[];
  members: Person[];
  findPerson: (visit: Visit) => Person | undefined;
  opening: boolean;
  onOpenGate: () => void;
  onShow: (tab: 'members' | 'attendance' | 'machine', filter?: string) => void;
}) {
  const states = members.map(membershipOf);
  const count = (state: string) => states.filter((s) => s === state).length;
  const present = new Set(visits.map((v) => v.memberId)).size;
  const inside = new Set(visits.filter((v) => !v.checkOut).map((v) => v.memberId)).size;
  const unlinked = new Set(visits.filter((v) => !findPerson(v)).map((v) => v.biometricId)).size;

  const stats = [
    { label: 'Present today', value: present, accent: 'text-blue-600', go: () => onShow('attendance') },
    { label: 'Inside now', value: inside, accent: 'text-emerald-600', go: () => onShow('attendance') },
    { label: 'Expiring in 7 days', value: count('expiring'), accent: 'text-amber-600', go: () => onShow('members', 'expiring') },
    { label: 'Expired members', value: count('expired'), accent: 'text-rose-600', go: () => onShow('members', 'expired') },
  ];

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onOpenGate}
        disabled={opening}
        className="group flex w-full cursor-pointer items-center justify-center gap-4 rounded-3xl bg-gradient-to-r from-blue-700 via-blue-600 to-cyan-500 py-9 text-white shadow-xl shadow-blue-200 transition hover:shadow-2xl active:scale-[.99] disabled:opacity-80"
      >
        <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/30 transition group-hover:bg-white/25">
          {opening ? <Loader2 className="h-8 w-8 animate-spin" /> : <LockOpen className="h-8 w-8" />}
        </span>
        <span className="text-left">
          <span className="block text-3xl font-black tracking-tight">{opening ? 'Opening…' : 'OPEN GATE'}</span>
          <span className="block text-sm font-semibold text-blue-50">Press to unlock the main door</span>
        </span>
      </button>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <button type="button" key={stat.label} onClick={stat.go} className={`${CARD} cursor-pointer p-4 text-left transition hover:-translate-y-0.5`}>
            <span className={`block text-3xl font-black ${stat.accent}`}>{stat.value}</span>
            <span className="mt-1 block text-xs font-bold text-slate-500">{stat.label}</span>
          </button>
        ))}
      </div>

      {unlinked > 0 ? (
        <button type="button" onClick={() => onShow('machine')} className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left text-sm font-bold text-amber-800">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          {unlinked} fingerprint ID{unlinked > 1 ? 's' : ''} punched today without a linked member. Tap to link.
        </button>
      ) : null}

      <section className={CARD}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-black">Today at the gate</h2>
          <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-600">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /> Live
          </span>
        </div>
        {visits.length === 0 ? <Empty>No punches yet today.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {visits.slice(0, 12).map((visit) => {
              const person = findPerson(visit);
              return (
                <li key={visit.id} className="flex items-center gap-3 px-5 py-3">
                  <Avatar person={person || visit} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-black">{person?.name || visit.memberName}</div>
                    <div className="truncate text-xs font-medium text-slate-500">
                      {[memberNumber(person) ? memberLabel(person) : visit.memberCode, person?.plan || person?.role, visit.method === 'manual' ? 'manual' : ''].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {!person ? <Badge tone="amber">Not linked</Badge> : visit.status === 'denied' || visit.status === 'expired' ? <Badge tone="red">{visit.status}</Badge> : null}
                  <div className="text-right">
                    <div className="text-sm font-black tabular-nums">{timeOf(visit.checkIn)}</div>
                    <div className="text-[11px] font-semibold text-slate-400">{visit.checkOut ? `out ${timeOf(visit.checkOut)}` : 'inside'}</div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
