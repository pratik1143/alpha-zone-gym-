'use client';

import { useState } from 'react';
import { Link2, LockOpen, Power, RefreshCw, Send, Users } from 'lucide-react';
import API from '@/services/api';
import toast from '@/lib/toast';
import { useGymStore } from '@/store';
import { pinOf, runMachineCommand, type MachineUser, type Person } from './data';
import { Badge, CARD, Empty, INPUT, PRIMARY, SOFT } from './ui';

export default function MachineView({ online, lastSeen, machine, members, staff, opening, onOpenGate, onChanged }: {
  online: boolean | null;
  lastSeen: string;
  machine: Map<string, MachineUser>;
  members: Person[];
  staff: Person[];
  opening: boolean;
  onOpenGate: () => void;
  onChanged: () => void;
}) {
  const { updateMember, fetchMembers } = useGymStore();
  const [confirmReboot, setConfirmReboot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(20);

  const linked = new Set([...members, ...staff].flatMap((p) => [String(p.biometricId || ''), String(p.deviceUserId || '')]));
  const users = [...machine.values()];
  const unlinked = users.filter((u) => !linked.has(u.userId)).sort((a, b) => Number(a.userId) - Number(b.userId));

  const command = async (label: string, name: 'reboot' | 'read_users') => {
    setBusy(true);
    if (await runMachineCommand(label, () => API.post('/devices/machine/command', { command: name }))) {
      setTimeout(onChanged, 5000);
    }
    setBusy(false);
  };

  const reboot = () => {
    if (!confirmReboot) {
      setConfirmReboot(true);
      setTimeout(() => setConfirmReboot(false), 5000);
      return;
    }
    setConfirmReboot(false);
    command('Restarting the machine', 'reboot');
  };

  const sendStaff = async () => {
    setBusy(true);
    let sent = 0;
    for (const person of staff.filter((p) => pinOf(p))) {
      const ok = await runMachineCommand(`Sending ${person.name}`, () => API.post('/devices/biometric/sync', { memberId: person.id, memberName: person.name, biometricId: pinOf(person) }));
      if (!ok) break;
      sent += 1;
    }
    if (sent) toast.success(`${sent} staff sent to the machine.`);
    onChanged();
    setBusy(false);
  };

  const link = async (user: MachineUser, member: Person) => {
    try {
      await updateMember(member.id, { biometricId: user.userId, deviceUserId: user.userId });
      await fetchMembers(true);
      toast.success(`ID ${user.userId} linked to ${member.name}.`);
      setLinking('');
      setSearch('');
    } catch {
      toast.error('Could not link this ID.');
    }
  };

  const query = search.trim().toLowerCase();
  const matches = query.length >= 2
    ? members.filter((m) => `${m.name || ''} ${m.phone || ''} ${m.memberId || ''}`.toLowerCase().includes(query)).slice(0, 5)
    : [];

  const stats = [
    { label: 'Users on machine', value: users.length },
    { label: 'With fingerprint', value: users.filter((u) => u.fingerprintCount > 0).length },
    { label: 'Not linked to anyone', value: unlinked.length },
  ];

  return (
    <div className="space-y-3">
      <section className={`${CARD} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black">ESSL K90 Pro · Main gate</h2>
            <p className="text-xs font-semibold text-slate-500">{lastSeen ? `Server signal ${lastSeen}` : 'Waiting for the server…'}</p>
          </div>
          <Badge tone={online ? 'green' : online === null ? 'gray' : 'red'}>{online ? 'ONLINE' : online === null ? 'CHECKING' : 'OFFLINE'}</Badge>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl bg-slate-50 p-3">
              <div className="text-2xl font-black text-slate-900">{s.value}</div>
              <div className="text-[11px] font-bold text-slate-500">{s.label}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onOpenGate} disabled={opening} className={PRIMARY}><LockOpen className="h-4 w-4" />Open gate</button>
          <button type="button" onClick={() => command('Reading the machine', 'read_users')} disabled={busy} className={SOFT}><RefreshCw className="h-4 w-4" />Refresh from machine</button>
          <button type="button" onClick={sendStaff} disabled={busy} className={SOFT}><Send className="h-4 w-4" />Send all staff</button>
          <button type="button" onClick={reboot} disabled={busy} className={confirmReboot ? `${PRIMARY} !bg-rose-600` : SOFT}><Power className="h-4 w-4" />{confirmReboot ? 'Press again to restart' : 'Restart machine'}</button>
        </div>
      </section>

      <section className={CARD}>
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
          <Users className="h-4 w-4 text-amber-600" />
          <h2 className="text-base font-black">Fingerprints not linked to anyone ({unlinked.length})</h2>
        </div>
        {unlinked.length === 0 ? <Empty>Every ID on the machine is linked.</Empty> : (
          <ul className="divide-y divide-slate-100">
            {unlinked.slice(0, limit).map((user) => (
              <li key={user.userId} className="px-5 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-black">{user.name || 'No name on machine'}</div>
                    <div className="text-xs font-medium text-slate-500">Machine ID {user.userId} · {user.fingerprintCount} finger{user.fingerprintCount === 1 ? '' : 's'}</div>
                  </div>
                  <button type="button" onClick={() => { setLinking(linking === user.userId ? '' : user.userId); setSearch(user.name || ''); }} className={SOFT}><Link2 className="h-4 w-4" />Link</button>
                </div>
                {linking === user.userId ? (
                  <div className="mt-2 space-y-1">
                    <input autoFocus className={INPUT} placeholder="Search member name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
                    {matches.map((member) => (
                      <button type="button" key={member.id} onClick={() => link(user, member)} className="block w-full cursor-pointer rounded-xl px-3 py-2 text-left text-sm font-bold hover:bg-blue-50">
                        {member.name} <span className="font-medium text-slate-500">· {member.phone}{pinOf(member) ? ` · now ID ${pinOf(member)}` : ''}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {unlinked.length > limit ? <button type="button" onClick={() => setLimit(limit + 20)} className="w-full cursor-pointer py-3 text-xs font-bold text-blue-600">Show more ({unlinked.length - limit} left)</button> : null}
      </section>
    </div>
  );
}
