import Link from 'next/link';

const SETTINGS = [
  ['Server Mode', 'ADMS'],
  ['Domain Name', 'OFF'],
  ['Server Address', '34.16.55.139'],
  ['Server Port', '8081'],
  ['Proxy', 'OFF']
];

export default function DeviceSetupSection() {
  return (
    <div className="bg-white rounded-3xl p-6 lg:p-8 border border-slate-100 shadow-[0_2px_15px_rgba(0,0,0,0.02)] space-y-4">
      <h3 className="text-lg font-black text-slate-900">Machine Setup</h3>
      <p className="text-xs font-semibold text-slate-500">
        On the fingerprint machine open Menu &gt; Comm &gt; Cloud Server Setting and enter these. No gym computer is needed.
      </p>
      <dl className="text-sm">
        {SETTINGS.map(([name, value]) => (
          <div key={name} className="flex justify-between border-b border-slate-100 py-2">
            <dt className="text-slate-500">{name}</dt>
            <dd className="font-mono font-bold text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      <Link href="/desk" className="inline-block rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white">Open Front Desk</Link>
    </div>
  );
}
