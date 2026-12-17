'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Ban, CalendarCheck, Fingerprint, History, Plus, Receipt, Search, Send } from 'lucide-react';
import API from '@/services/api';
import toast from '@/lib/toast';
import { dayOf, fingerOf, membershipOf, pinOf, recentAt, runMachineCommand, type MachineUser, type Membership, type Person, type Tone } from './data';
import { Avatar, Badge, BUTTON, CARD, Empty, INPUT, PRIMARY, SOFT } from './ui';
import { memberLabel, memberNumber } from '@/lib/memberNumber';
import { isPtMember, ptExpiryOf } from '@/lib/ptMember';

const LOOK: Record<Membership, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'green' },
  expiring: { label: 'Expiring soon', tone: 'amber' },
  expired: { label: 'Expired', tone: 'red' },
  frozen: { label: 'Frozen', tone: 'blue' },
  blocked: { label: 'Blocked', tone: 'red' },
  upcoming: { label: 'Not started', tone: 'gray' },
};

const FILTERS = [
  ['all', 'All'], ['active', 'Active'], ['expiring', 'Expiring'], ['expired', 'Expired'], ['frozen', 'Frozen'], ['upcoming', 'Not started'], ['blocked', 'Blocked'], ['nofinger', 'No finger'],
] as const;

export default function PeopleView({ kind, people, machine, present, filter, onFilter, enrolling, onEnroll, onBlock, onAdd, onHistory, onChanged }: {
  kind: 'members' | 'staff';
  people: Person[];
  machine: Map<string, MachineUser>;
  present: Set<string>;
  filter: string;
  onFilter: (filter: string) => void;
  enrolling: string;
  onEnroll: (person: Person) => void;
  onBlock: (person: Person) => void;
  onAdd: () => void;
  onHistory: (person: Person) => void;
  onChanged: () => void;
}) {
  const staff = kind === 'staff';
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(30);
  const [busy, setBusy] = useState('');

  const matchesFilter = (person: Person, name: string) => {
    if (staff || name === 'all') return true;
    if (name === 'nofinger') return !fingerOf(person, machine).saved;
    const state = membershipOf(person);
    return name === 'active' ? state === 'active' || state === 'expiring' : state === name;
  };

  const query = search.trim().toLowerCase();
  const list = people.filter((p) => matchesFilter(p, filter)
    && (!query || `${p.name || ''} ${p.phone || ''} ${p.memberId || ''} ${pinOf(p)}`.toLowerCase().includes(query)
      || (!staff && String(memberNumber(p)) === query)))
    // The newest joining or bill comes first, ready to be enrolled.
    .sort((a, b) => recentAt(b) - recentAt(a) || memberNumber(b) - memberNumber(a));
  const today = dayOf(Date.now());

  const send = async (person: Person) => {
    if (!pinOf(person)) {
      toast.error('This person has no machine ID yet. Press Enroll first.');
      return;
    }
    setBusy(person.id);
    const sent = await runMachineCommand(`Sending ${person.name}`, () => API.post('/devices/biometric/sync', { memberId: person.id, memberName: person.name, biometricId: pinOf(person) }));
    if (sent) onChanged();
    setBusy('');
  };

  const markPresent = async (person: Person) => {
    setBusy(person.id);
    try {
      const { data } = await API.post('/attendance/manual', { personId: person.id });
      toast.success(data?.alreadyIn ? `${person.name} is already marked today.` : `${person.name} marked present.`);
      onChanged();
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Could not mark attendance.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className={`${INPUT} pl-10`} placeholder="Search name, phone or ID" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(30); }} />
        </label>
        <button type="button" onClick={onAdd} className={PRIMARY}><Plus className="h-4 w-4" />{staff ? 'Add staff' : 'New member'}</button>
      </div>

      {!staff ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map(([name, label]) => (
            <button type="button" key={name} onClick={() => { onFilter(name); setLimit(30); }} className={`shrink-0 cursor-pointer rounded-full border px-4 py-2 text-xs font-bold transition ${filter === name ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300'}`}>
              {label} <span className={filter === name ? 'text-blue-100' : 'text-slate-400'}>{people.filter((p) => matchesFilter(p, name)).length}</span>
            </button>
          ))}
        </div>
      ) : null}

      <ul className={`${CARD} divide-y divide-slate-100 overflow-hidden`}>
        {list.slice(0, limit).map((person) => {
          const finger = fingerOf(person, machine);
          const state = LOOK[membershipOf(person)];
          const blocked = membershipOf(person) === 'blocked';
          const pt = !staff && isPtMember(person);
          const ptEnds = pt ? ptExpiryOf(person) : '';
          return (
            <li
              key={person.id}
              className={`flex flex-col gap-3 px-4 py-4 transition lg:flex-row lg:flex-wrap lg:items-center ${pt ? 'bg-amber-50/70 hover:bg-amber-100/70' : 'hover:bg-slate-50/70'}`}
              style={pt ? { boxShadow: 'inset 4px 0 0 #f59e0b' } : undefined}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Avatar person={person} size={48} />
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-black">{person.name}</div>
                  <div className="truncate text-xs font-medium text-slate-500">
                    {[staff ? '' : memberLabel(person), person.phone, staff ? person.role : person.plan, pinOf(person) ? `Machine ID ${pinOf(person)}` : ''].filter(Boolean).join(' · ')}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {pt ? <Badge tone="amber">PT member{ptEnds ? ` · till ${ptEnds}` : ''}</Badge> : null}
                    {recentAt(person) && dayOf(recentAt(person)) === today ? <Badge tone="blue">New today</Badge> : null}
                    {staff
                      ? <Badge tone={present.has(person.id) ? 'green' : 'gray'}>{present.has(person.id) ? 'Present today' : 'Absent'}</Badge>
                      : <Badge tone={state.tone}>{state.label}{person.expiryDate ? ` · ${String(person.expiryDate).slice(0, 10)}` : ''}</Badge>}
                    <Badge tone={finger.tone}>{finger.label}</Badge>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" disabled={Boolean(enrolling)} onClick={() => onEnroll(person)} className={PRIMARY}>
                  <Fingerprint className="h-4 w-4" />{enrolling === person.id ? 'Scanning…' : finger.saved ? 'Re-enroll' : 'Enroll'}
                </button>
                <button type="button" disabled={busy === person.id} onClick={() => send(person)} className={SOFT} title="Send this person to the machine"><Send className="h-4 w-4" />Send</button>
                <button type="button" disabled={busy === person.id} onClick={() => markPresent(person)} className={SOFT} title="Mark present without a fingerprint"><CalendarCheck className="h-4 w-4" />Present</button>
                <button type="button" onClick={() => onHistory(person)} className={SOFT}><History className="h-4 w-4" />History</button>
                {!staff ? (
                  <>
                    <button type="button" onClick={() => onBlock(person)} title="Block: the saved finger stays, but the machine will not let this member in" className={`${BUTTON} border ${blocked ? 'border-red-600 bg-red-600 text-white' : 'border-slate-200 bg-white text-red-600 hover:bg-red-50'}`}>
                      <Ban className="h-4 w-4" />{blocked ? 'Unblock' : 'Block'}
                    </button>
                    <Link href={`/dashboard/members/${person.id}`} className={SOFT}><Receipt className="h-4 w-4" />Bill</Link>
                  </>
                ) : null}
              </div>
            </li>
          );
        })}
        {list.length === 0 ? <li><Empty>Nothing to show.</Empty></li> : null}
      </ul>
      {list.length > limit ? (
        <button type="button" onClick={() => setLimit(limit + 30)} className={`${SOFT} w-full`}>Show more ({list.length - limit} left)</button>
      ) : null}
    </div>
  );
}
