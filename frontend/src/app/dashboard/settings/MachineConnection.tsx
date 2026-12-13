'use client';

import { useCallback, useEffect, useState } from 'react';
import API from '@/services/api';
import toast from '@/lib/toast';

const SETTINGS = [
  ['Server Mode', 'ADMS'],
  ['Enable Domain Name', 'OFF'],
  ['Server Address', '34.16.55.139'],
  ['Server Port', '8081'],
  ['Enable Proxy Server', 'OFF']
];

type Check = { label: string; ok: boolean; help: string };

/** Asks the live system; nothing here is assumed. */
async function readConnection(): Promise<Check[]> {
  let status: any = null;
  try {
    status = (await API.get('/system/health', { timeout: 30000, params: { t: Date.now() } })).data;
  } catch {
    // Reported by the first check.
  }
  const database = status?.firebaseStatus === 'Connected';
  const cloud = database && status?.pythonConnected === true;
  return [
    { label: 'Website se server', ok: Boolean(status), help: 'Internet check karo. Server soya ho to 1 minute baad dobara Test dabao.' },
    { label: 'Database', ok: database, help: 'Server database tak nahi pahunch raha. Thodi der baad dobara Test karo.' },
    { label: 'Google Cloud gate server chalu', ok: cloud, help: 'Cloud server band hai. Google Cloud mein VM "alphazone-gate" start karo.' },
    { label: 'Fingerprint machine judi hui', ok: cloud && status?.esslConnected === true, help: 'Machine cloud tak nahi aayi. Neeche ki guide ke steps check karo.' }
  ];
}

export default function MachineConnection() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [lastPunch, setLastPunch] = useState<any>(null);
  const [opening, setOpening] = useState(false);

  const test = useCallback(async () => {
    setTesting(true);
    setChecks(await readConnection());
    try {
      setLastPunch((await API.get('/attendance/live-punch', { timeout: 30000 })).data?.punch || null);
    } catch {
      setLastPunch(null);
    }
    setTesting(false);
  }, []);

  useEffect(() => {
    test();
    const timer = setInterval(test, 15000);
    return () => clearInterval(timer);
  }, [test]);

  const connected = checks?.[3]?.ok === true;
  const firstProblem = checks?.find((check) => !check.ok);

  const openGate = async () => {
    setOpening(true);
    try {
      const { data } = await API.post('/gate/open', {}, { timeout: 40000 });
      if (!data?.success) throw new Error(data?.message);
      toast.success('Machine ne gate kholne ka jawab diya.');
    } catch (error: any) {
      toast.error(error?.response?.data?.message || error?.message || 'Gate nahi khula.');
    } finally {
      setOpening(false);
    }
  };

  const card = 'bg-white rounded-3xl p-6 border border-slate-100 shadow-[0_2px_15px_rgba(0,0,0,0.02)] space-y-4';

  return (
    <div className="space-y-6">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className={`text-xl font-black ${!checks ? 'text-slate-500' : connected ? 'text-emerald-600' : 'text-red-600'}`}>
            ● {!checks ? 'Checking…' : connected ? 'Machine connected' : 'Machine NOT connected'}
          </h3>
          <div className="flex gap-2">
            <button type="button" onClick={test} disabled={testing} className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50">
              {testing ? 'Testing…' : 'Test connection'}
            </button>
            <button type="button" onClick={openGate} disabled={!connected || opening} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
              {opening ? 'Opening…' : 'Test gate open'}
            </button>
          </div>
        </div>
        <ul className="space-y-2 text-sm">
          {checks?.map((check) => (
            <li key={check.label} className="flex gap-2">
              <span>{check.ok ? '✅' : '❌'}</span>
              <span>
                <b>{check.label}</b>
                {check === firstProblem ? <span className="block text-slate-500">{check.help}</span> : null}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">
          Aakhri punch: {lastPunch ? `${lastPunch.memberName}, ${new Date(lastPunch.timestamp).toLocaleString('en-IN')}` : 'abhi tak koi nahi'}
        </p>
      </div>

      <div className={card}>
        <h3 className="text-lg font-black text-slate-900">Machine ko cloud se jodne ki guide</h3>
        <ol className="list-decimal pl-5 space-y-2 text-sm text-slate-700">
          <li>Machine mein LAN cable lagao jo gym ke internet router se judi ho.</li>
          <li><b>Menu &gt; Comm &gt; Ethernet</b> kholo, DHCP <b>ON</b> karo. IP Address 0.0.0.0 nahi hona chahiye.</li>
          <li>
            <b>Menu &gt; Comm &gt; Cloud Server Setting</b> mein ye bharo:
            <dl className="my-2 max-w-sm">
              {SETTINGS.map(([name, value]) => (
                <div key={name} className="flex justify-between border-b border-slate-100 py-1.5">
                  <dt className="text-slate-500">{name}</dt>
                  <dd className="font-mono font-bold text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
          </li>
          <li>Save karke machine ko ek baar band karke chalu karo.</li>
          <li>1 minute ruko, phir upar <b>Test connection</b> dabao. Chaaron ✅ aane chahiye.</li>
          <li><b>Test gate open</b> dabao, phir ek member ko enroll karke punch karao.</li>
        </ol>
        <p className="text-sm text-slate-500">
          Phir bhi ❌ ho to: purane laptop ka listener band rakho, router ka internet check karo, aur dekho ki machine ka serial number CUB7253700540 hi hai. Cloud server sirf isi machine ko leta hai.
        </p>
      </div>
    </div>
  );
}
