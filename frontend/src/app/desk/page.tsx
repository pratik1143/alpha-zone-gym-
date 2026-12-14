'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import API from '@/services/api';
import toast from '@/lib/toast';
import { useAuthStore, useGymStore } from '@/store';
import AddMemberModal from '../dashboard/members/components/AddMemberModal';
import LivePunchPopup from '../dashboard/components/LivePunchPopup';

/** One simple screen for the reception: gate, members and staff. */
export default function DeskPage() {
  const { user, isAuthenticated } = useAuthStore();
  const [mounted, setMounted] = useState(false);

  // The stored login is only readable in the browser.
  useEffect(() => setMounted(true), []);

  if (!mounted) return null;
  return isAuthenticated && user ? <Desk /> : <SignIn />;
}

const INPUT = 'w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base';
const BUTTON = 'rounded-xl px-4 py-2.5 text-sm font-bold cursor-pointer disabled:opacity-50 disabled:cursor-wait';

function SignIn() {
  const { login, isLoading } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await login({ email: email.trim(), password });
    } catch {
      toast.error('Wrong email or password.');
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-3xl bg-white p-6 shadow-lg">
        <h1 className="text-2xl font-black text-slate-900">Alpha Zone Front Desk</h1>
        <input className={INPUT} type="email" required autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={INPUT} type="password" required autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" disabled={isLoading} className={`${BUTTON} w-full bg-blue-600 text-white`}>
          {isLoading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

function Desk() {
  const { logout } = useAuthStore();
  const { members, fetchMembers, toggleFreeze } = useGymStore();
  const [tab, setTab] = useState<'members' | 'staff'>('members');
  const [search, setSearch] = useState('');
  const [staff, setStaff] = useState<any[]>([]);
  const [online, setOnline] = useState<boolean | null>(null);
  const [opening, setOpening] = useState(false);
  const [enrolling, setEnrolling] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [newStaff, setNewStaff] = useState({ name: '', phone: '', role: 'Trainer' });
  const [savingStaff, setSavingStaff] = useState(false);

  const loadStaff = useCallback(async () => {
    try {
      const { data } = await API.get('/employees', { timeout: 30000 });
      setStaff(Array.isArray(data) ? data : []);
    } catch {
      toast.error('Could not load staff. Refresh the page.');
    }
  }, []);

  useEffect(() => {
    fetchMembers(true);
    loadStaff();
    const check = async () => {
      try {
        const { data } = await API.get('/gate/status', { timeout: 30000 });
        setOnline(data?.connected === true);
      } catch {
        setOnline(null);
      }
    };
    check();
    const timer = setInterval(check, 20000);
    return () => clearInterval(timer);
  }, [fetchMembers, loadStaff]);

  const openGate = async () => {
    setOpening(true);
    try {
      const { data } = await API.post('/gate/open', {}, { timeout: 40000 });
      if (!data?.success) throw new Error(data?.message);
      toast.success('Gate opened.');
    } catch (error: any) {
      toast.error(error?.response?.data?.message || error?.message || 'The gate did not open.');
    } finally {
      setOpening(false);
    }
  };

  const enroll = async (person: any, isEmployee: boolean) => {
    const id = `enroll-${person.id}`;
    setEnrolling(person.id);
    toast.loading(`Ask ${person.name} to scan the same finger 3 times on the machine…`, { id });
    try {
      const body = isEmployee ? { employeeId: person.id, isEmployee: true } : { memberId: person.id };
      // The answer only comes after the finger has been scanned.
      const { data } = await API.post('/devices/biometric/enroll-fingerprint', body, { timeout: 330000 });
      if (!data?.success) throw new Error(data?.error);
      toast.success(`Fingerprint enrolled for ${person.name}.`, { id });
      if (isEmployee) await loadStaff();
      else await fetchMembers(true);
    } catch (error: any) {
      toast.error(error?.response?.data?.error || error?.message || 'Enrollment failed. Try again.', { id });
    } finally {
      setEnrolling('');
    }
  };

  const freeze = async (member: any) => {
    try {
      await toggleFreeze(member.id);
      toast.success(member.status === 'frozen' ? `${member.name} can enter again.` : `${member.name} is frozen.`);
    } catch {
      toast.error('Could not change the freeze. Try again.');
    }
  };

  const addStaff = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingStaff(true);
    try {
      await API.post('/employees', { ...newStaff, type: newStaff.role.toLowerCase(), biometricId: 'auto' }, { timeout: 30000 });
      toast.success(`${newStaff.name} added. Now press Enroll finger.`);
      setNewStaff({ name: '', phone: '', role: 'Trainer' });
      await loadStaff();
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Could not add this staff member.');
    } finally {
      setSavingStaff(false);
    }
  };

  const query = search.trim().toLowerCase();
  const matches = (p: any) => !query
    || `${p.name || ''} ${p.phone || ''} ${p.memberId || ''} ${p.biometricId || ''}`.toLowerCase().includes(query);
  const people = (tab === 'members' ? members : staff).filter(matches);
  const shown = people.slice(0, 40);

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <div className="mx-auto max-w-3xl space-y-4 p-4 pb-24">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-black">Front Desk</h1>
          <div className="flex items-center gap-3 text-sm font-bold">
            <span className={online ? 'text-emerald-600' : 'text-amber-600'}>
              ● Machine {online === null ? 'checking…' : online ? 'connected' : 'offline'}
            </span>
            <Link href="/dashboard/overview" className="text-blue-700">Full CRM</Link>
            <button type="button" onClick={() => logout()} className="cursor-pointer text-slate-500">Sign out</button>
          </div>
        </header>

        <button type="button" onClick={openGate} disabled={opening} className="w-full cursor-pointer rounded-3xl bg-emerald-600 py-8 text-3xl font-black text-white shadow-lg disabled:opacity-60">
          {opening ? 'Opening…' : '🔓 OPEN GATE'}
        </button>

        <div className="grid grid-cols-2 gap-2">
          {(['members', 'staff'] as const).map((name) => (
            <button type="button" key={name} onClick={() => { setTab(name); setSearch(''); }} className={`${BUTTON} text-base ${tab === name ? 'bg-slate-900 text-white' : 'bg-white'}`}>
              {name === 'members' ? `Members (${members.length})` : `Staff (${staff.length})`}
            </button>
          ))}
        </div>

        <input className={INPUT} placeholder="Search name, phone or ID" value={search} onChange={(e) => setSearch(e.target.value)} />

        {tab === 'members' ? (
          <button type="button" onClick={() => setAddOpen(true)} className={`${BUTTON} w-full bg-blue-600 text-white`}>+ New member</button>
        ) : (
          <form onSubmit={addStaff} className="grid gap-2 sm:grid-cols-4">
            <input className={INPUT} required placeholder="Staff name" value={newStaff.name} onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })} />
            <input className={INPUT} required inputMode="tel" placeholder="Phone" value={newStaff.phone} onChange={(e) => setNewStaff({ ...newStaff, phone: e.target.value })} />
            <select className={INPUT} value={newStaff.role} onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}>
              {['Trainer', 'Receptionist', 'Manager', 'Cleaner'].map((role) => <option key={role}>{role}</option>)}
            </select>
            <button type="submit" disabled={savingStaff} className={`${BUTTON} bg-blue-600 text-white`}>+ Add staff</button>
          </form>
        )}

        <ul className="space-y-2">
          {shown.map((person: any) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm">
              <div>
                <div className="font-black">{person.name}</div>
                <div className="text-sm text-slate-500">
                  {[person.phone, tab === 'members' ? person.plan : person.role, person.biometricId ? `ID ${person.biometricId}` : ''].filter(Boolean).join(' · ')}
                </div>
                {tab === 'members' ? (
                  (() => {
                    // The saved status is not updated when a membership runs out.
                    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                    const ended = Boolean(person.expiryDate) && String(person.expiryDate).slice(0, 10) < today;
                    const status = ended && person.status !== 'frozen' ? 'expired' : person.status;
                    return (
                      <div className={`text-sm font-bold ${status === 'frozen' || status === 'expired' ? 'text-red-600' : 'text-emerald-600'}`}>
                        {[status, person.expiryDate ? `till ${person.expiryDate}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    );
                  })()
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={Boolean(enrolling)} onClick={() => enroll(person, tab === 'staff')} className={`${BUTTON} bg-blue-50 text-blue-700`}>
                  {enrolling === person.id ? 'Scanning…' : person.fingerprintEnrolled ? 'Enroll again' : 'Enroll finger'}
                </button>
                {tab === 'members' ? (
                  <>
                    <button type="button" onClick={() => freeze(person)} className={`${BUTTON} bg-amber-50 text-amber-700`}>
                      {person.status === 'frozen' ? 'Unfreeze' : 'Freeze'}
                    </button>
                    <Link href={`/dashboard/members/${person.id}`} className={`${BUTTON} bg-slate-100 text-slate-700`}>Renew / Bill</Link>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {people.length > shown.length ? <p className="text-center text-sm text-slate-500">Showing {shown.length} of {people.length}. Search to find others.</p> : null}
        {people.length === 0 ? <p className="text-center text-sm text-slate-500">Nothing to show.</p> : null}
      </div>
      <AddMemberModal isOpen={addOpen} onClose={() => setAddOpen(false)} />
      <LivePunchPopup />
    </main>
  );
}
