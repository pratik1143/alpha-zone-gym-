'use client';

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ClipboardList, Fingerprint, Home, LayoutGrid, LogOut, UserCog, Users, X } from 'lucide-react';
import API from '@/services/api';
import toast from '@/lib/toast';
import { useAuthStore, useGymStore } from '@/store';
import { watchGate } from '@/services/watchGate';
import AddMemberModal from '../dashboard/members/components/AddMemberModal';
import LivePunchPopup from '../dashboard/components/LivePunchPopup';
import HomeView, { type Visit } from './HomeView';
import PeopleView from './PeopleView';
import AttendanceView from './AttendanceView';
import MachineView from './MachineView';
import { dayOf, pinOf, timeOf, type MachineUser, type Person } from './data';
import { CARD, INPUT, PRIMARY } from './ui';

/** The reception screen: gate, members, staff, attendance and the machine. */
export default function DeskPage() {
  const { user, isAuthenticated } = useAuthStore();
  const [mounted, setMounted] = useState(false);

  // The stored login is only readable in the browser.
  useEffect(() => setMounted(true), []);

  if (!mounted) return null;
  return isAuthenticated && user ? <Desk /> : <SignIn />;
}

const LOGO = <img src="/gym_logo_small.png" alt="Alpha Zone Gym" className="h-full w-full scale-110 object-cover" />;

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
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-blue-50 via-white to-white p-4">
      <form onSubmit={submit} className={`${CARD} w-full max-w-sm space-y-3 p-7`}>
        <div className="mx-auto h-24 w-24 overflow-hidden rounded-3xl bg-black">{LOGO}</div>
        <h1 className="text-center text-2xl font-black text-slate-900">Alpha Zone Gym</h1>
        <p className="pb-2 text-center text-sm font-semibold text-slate-500">Front Desk sign in</p>
        <input className={INPUT} type="email" required autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className={INPUT} type="password" required autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" disabled={isLoading} className={`${PRIMARY} w-full py-3`}>
          {isLoading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

type Tab = 'home' | 'members' | 'staff' | 'attendance' | 'machine';

const TABS: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'members', label: 'Members', icon: Users },
  { id: 'staff', label: 'Staff', icon: UserCog },
  { id: 'attendance', label: 'Attendance', icon: ClipboardList },
  { id: 'machine', label: 'Machine', icon: Fingerprint },
];

function Desk() {
  const { logout } = useAuthStore();
  const { members, fetchMembers } = useGymStore();
  const [tab, setTab] = useState<Tab>('home');
  const [filter, setFilter] = useState('all');
  const [history, setHistory] = useState({ search: '', days: 0 });
  const [staff, setStaff] = useState<Person[]>([]);
  const [machine, setMachine] = useState<Map<string, MachineUser>>(new Map());
  const [visits, setVisits] = useState<Visit[]>([]);
  const [online, setOnline] = useState<boolean | null>(null);
  const [lastSeen, setLastSeen] = useState('');
  const [opening, setOpening] = useState(false);
  const [enrolling, setEnrolling] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [staffForm, setStaffForm] = useState(false);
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

  const loadMachine = useCallback(async () => {
    try {
      const { data } = await API.get('/devices/testing/device-users', { timeout: 30000 });
      if (Array.isArray(data)) setMachine(new Map(data.map((u: MachineUser) => [String(u.userId), u])));
    } catch {
      // Fingerprint badges fall back to the CRM records.
    }
  }, []);

  const loadVisits = useCallback(async () => {
    try {
      const today = dayOf(Date.now());
      const { data } = await API.get('/attendance/records', { params: { from: today, to: today }, timeout: 30000 });
      if (Array.isArray(data)) setVisits(data);
    } catch {
      // The next scan or refresh tries again.
    }
  }, []);

  useEffect(() => {
    fetchMembers(true);
    loadStaff();
    loadMachine();
    const check = async () => {
      try {
        const [status, health] = await Promise.all([API.get('/gate/status', { timeout: 30000 }), API.get('/system/health', { timeout: 30000 })]);
        setOnline(status.data?.connected === true);
        setLastSeen(health.data?.lastHeartbeat ? timeOf(health.data.lastHeartbeat) : '');
      } catch {
        setOnline(null);
      }
    };
    check();
    const timer = setInterval(check, 20000);
    const stop = watchGate(loadVisits);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [fetchMembers, loadStaff, loadMachine, loadVisits]);

  // Finds the member or staff member behind a gate record.
  const findPerson = useMemo(() => {
    const index = new Map<string, Person>();
    for (const person of [...members, ...staff]) {
      index.set(String(person.id), person);
      if (pinOf(person)) index.set(`pin:${pinOf(person)}`, person);
    }
    return (visit: Visit) => index.get(String(visit.memberId)) || index.get(`pin:${visit.biometricId}`);
  }, [members, staff]);

  const refresh = () => {
    fetchMembers(true);
    loadStaff();
    loadMachine();
    loadVisits();
  };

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

  const enroll = async (person: Person) => {
    const isEmployee = tab === 'staff';
    const id = `enroll-${person.id}`;
    setEnrolling(person.id);
    toast.loading(`Ask ${person.name} to scan the same finger 3 times on the machine…`, { id });
    try {
      const body = isEmployee ? { employeeId: person.id, isEmployee: true } : { memberId: person.id };
      // The answer only comes after the finger has been scanned.
      const { data } = await API.post('/devices/biometric/enroll-fingerprint', body, { timeout: 330000 });
      if (!data?.success) throw new Error(data?.error);
      toast.success(`Fingerprint enrolled for ${person.name}.`, { id });
      refresh();
    } catch (error: any) {
      toast.error(error?.response?.data?.error || error?.message || 'Enrollment failed. Try again.', { id });
    } finally {
      setEnrolling('');
    }
  };

  // Block keeps the saved fingerprint but stops the machine from letting the member in.
  const block = async (member: Person) => {
    const pin = pinOf(member);
    if (!pin) {
      toast.error(`${member.name} has no machine ID yet.`);
      return;
    }
    const blocking = member.biometricBlocked !== true;
    const id = toast.loading(blocking ? `Blocking ${member.name}…` : `Unblocking ${member.name}…`);
    try {
      const queued = await API.post('/devices/biometric/access', {
        memberId: member.id, biometricId: Number(pin), enabled: !blocking, isEmployee: false,
      }, { timeout: 20000 });
      const commandId = queued.data?.enrollmentDocId;
      if (!commandId) throw new Error('The machine command was not queued.');
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        const result = await API.get(`/devices/biometric/command/${encodeURIComponent(commandId)}`, { timeout: 10000 });
        if (result.data?.status === 'success') {
          toast.success(blocking ? `${member.name} is blocked. Their finger will not open the gate.` : `${member.name} can enter again.`, { id });
          fetchMembers(true);
          return;
        }
        if (result.data?.status === 'failed') throw new Error(result.data?.message || 'The machine rejected the change.');
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error('The machine has not confirmed yet. Check it is online and try again.');
    } catch (error: any) {
      toast.error(error?.response?.data?.error || error?.message || 'Could not change the block. Try again.', { id });
      fetchMembers(true);
    }
  };

  const addStaff = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingStaff(true);
    try {
      await API.post('/employees', { ...newStaff, type: newStaff.role.toLowerCase(), biometricId: 'auto' }, { timeout: 30000 });
      toast.success(`${newStaff.name} added. Now press Enroll.`);
      setNewStaff({ name: '', phone: '', role: 'Trainer' });
      setStaffForm(false);
      await loadStaff();
    } catch (error: any) {
      toast.error(error?.response?.data?.error || 'Could not add this staff member.');
    } finally {
      setSavingStaff(false);
    }
  };

  const show = (next: Tab, nextFilter?: string) => {
    setTab(next);
    setFilter(nextFilter || 'all');
    // A bill may have been made on another screen since the list was loaded.
    if (next === 'members') fetchMembers(true);
    setHistory({ search: '', days: 0 });
    window.scrollTo({ top: 0 });
  };

  const openHistory = (person: Person) => {
    setHistory({ search: pinOf(person) || person.name, days: 30 });
    setTab('attendance');
    window.scrollTo({ top: 0 });
  };

  const present = new Set<string>(visits.map((v) => String(v.memberId)));

  return (
    <div className="min-h-screen bg-gradient-to-b from-blue-50/70 via-white to-white text-slate-900">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-3 py-3 sm:gap-3 sm:px-4">
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-2xl bg-black shadow-md sm:h-12 sm:w-12">{LOGO}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-black leading-tight tracking-tight sm:text-lg">ALPHA ZONE <span className="text-blue-600">GYM</span></div>
            <div className="text-[11px] font-bold uppercase tracking-[.18em] text-slate-400">Front Desk</div>
          </div>
          <button type="button" onClick={() => show('machine')} aria-label={online ? 'Machine online' : 'Machine offline'} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${online ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
            <span className={`h-2 w-2 rounded-full ${online ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
            <span className="hidden sm:inline">Machine {online === null ? 'checking…' : online ? 'online' : 'offline'}</span>
          </button>
          <Link href="/dashboard/overview" title="Full CRM" className="rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:text-blue-600"><LayoutGrid className="h-4 w-4" /></Link>
          <button type="button" onClick={() => logout()} title="Sign out" className="cursor-pointer rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:text-rose-600"><LogOut className="h-4 w-4" /></button>
        </div>
        <nav className="mx-auto hidden max-w-5xl gap-1 px-4 pb-2 md:flex">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} onClick={() => show(id)} className={`flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${tab === id ? 'bg-blue-600 text-white shadow-sm shadow-blue-200' : 'text-slate-500 hover:bg-blue-50 hover:text-blue-700'}`}>
              <Icon className="h-4 w-4" />{label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-5xl p-4 pb-28 md:pb-10">
        {tab === 'home' ? <HomeView visits={visits} members={members} findPerson={findPerson} opening={opening} onOpenGate={openGate} onShow={show} /> : null}
        {tab === 'members' || tab === 'staff' ? (
          <PeopleView
            key={tab}
            kind={tab}
            people={tab === 'members' ? members : staff}
            machine={machine}
            present={present}
            filter={filter}
            onFilter={setFilter}
            enrolling={enrolling}
            onEnroll={enroll}
            onBlock={block}
            onAdd={() => (tab === 'members' ? setAddOpen(true) : setStaffForm(true))}
            onHistory={openHistory}
            onChanged={refresh}
          />
        ) : null}
        {tab === 'attendance' ? <AttendanceView key={history.search} findPerson={findPerson} initialSearch={history.search} initialDays={history.days} /> : null}
        {tab === 'machine' ? <MachineView online={online} lastSeen={lastSeen} machine={machine} members={members} staff={staff} opening={opening} onOpenGate={openGate} onChanged={refresh} /> : null}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white md:hidden">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button type="button" key={id} onClick={() => show(id)} className={`flex cursor-pointer flex-col items-center gap-1 py-2.5 text-[10px] font-bold ${tab === id ? 'text-blue-600' : 'text-slate-400'}`}>
            <Icon className="h-5 w-5" />{label}
          </button>
        ))}
      </nav>

      {staffForm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form onSubmit={addStaff} className={`${CARD} w-full max-w-sm space-y-3 p-6`}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black">Add staff</h2>
              <button type="button" onClick={() => setStaffForm(false)} aria-label="Close" className="cursor-pointer text-slate-400"><X className="h-5 w-5" /></button>
            </div>
            <input className={INPUT} required placeholder="Staff name" value={newStaff.name} onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })} />
            <input className={INPUT} required inputMode="tel" placeholder="Phone" value={newStaff.phone} onChange={(e) => setNewStaff({ ...newStaff, phone: e.target.value })} />
            <select className={INPUT} value={newStaff.role} onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}>
              {['Trainer', 'Receptionist', 'Manager', 'Cleaner'].map((role) => <option key={role}>{role}</option>)}
            </select>
            <button type="submit" disabled={savingStaff} className={`${PRIMARY} w-full py-3`}>{savingStaff ? 'Saving…' : 'Add staff'}</button>
          </form>
        </div>
      ) : null}
      <AddMemberModal isOpen={addOpen} onClose={() => { setAddOpen(false); setFilter('all'); fetchMembers(true); }} />
      <LivePunchPopup />
    </div>
  );
}
