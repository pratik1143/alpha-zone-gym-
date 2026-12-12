'use client';

import { useState } from 'react';
import { Download, Laptop } from 'lucide-react';

const FILES = [
  { name: 'start-device.bat', info: 'Double-click this to start the listener' },
  { name: 'device_service.py', info: 'Reads punches from the biometric device' },
  { name: 'desktop_popup.py', info: 'Shows the member popup on the laptop' },
  { name: 'requirements.txt', info: 'Python packages, installed by the bat file' }
];

function saveFile(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export default function DeviceSetupSection() {
  const [deviceIp, setDeviceIp] = useState('192.168.18.11');
  const [devicePort, setDevicePort] = useState('4370');

  const downloadConfig = () => {
    const lines = [
      '# Alpha Zone gym PC settings',
      `EASYBIO_DEVICE_IP=${deviceIp.trim()}`,
      `EASYBIO_DEVICE_PORT=${devicePort.trim()}`,
      'EASYBIO_DEVICE_ID=dev_k90_main',
      `CRM_BASE_URL=${window.location.origin}`
    ];
    const url = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/plain' }));
    saveFile(url, 'config.txt');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadAll = () => {
    downloadConfig();
    FILES.forEach(file => saveFile(`/device-setup/${file.name}`, file.name));
  };

  const validIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(deviceIp.trim());
  const validPort = /^\d{1,5}$/.test(devicePort.trim());
  const inputClass = 'w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800';
  const buttonClass = 'flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <div className="bg-white rounded-3xl p-6 lg:p-8 border border-slate-100 shadow-[0_2px_15px_rgba(0,0,0,0.02)] space-y-6">
      <div className="pb-5 border-b border-slate-100">
        <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
          <Laptop className="text-blue-600" size={20} /> Gym Laptop Setup
        </h3>
        <p className="text-xs font-semibold text-slate-400 mt-0.5">
          Download these files into one folder on the laptop that is on the same network as the biometric device.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="text-[11px] font-bold text-slate-700">
          Device IP address
          <input value={deviceIp} onChange={e => setDeviceIp(e.target.value)} className={`${inputClass} mt-1`} />
        </label>
        <label className="text-[11px] font-bold text-slate-700">
          Device port
          <input value={devicePort} onChange={e => setDevicePort(e.target.value)} className={`${inputClass} mt-1`} />
        </label>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-slate-100">
          <div>
            <div className="text-xs font-black text-slate-900">config.txt</div>
            <div className="text-[11px] font-semibold text-slate-400">Device IP and port from the boxes above</div>
          </div>
          <button type="button" onClick={downloadConfig} disabled={!validIp || !validPort} className={`${buttonClass} bg-slate-100 text-slate-700`}>
            <Download size={14} /> Download
          </button>
        </div>
        {FILES.map(file => (
          <div key={file.name} className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-slate-100">
            <div>
              <div className="text-xs font-black text-slate-900">{file.name}</div>
              <div className="text-[11px] font-semibold text-slate-400">{file.info}</div>
            </div>
            <a href={`/device-setup/${file.name}`} download={file.name} className={`${buttonClass} bg-slate-100 text-slate-700`}>
              <Download size={14} /> Download
            </a>
          </div>
        ))}
      </div>

      <button type="button" onClick={downloadAll} disabled={!validIp || !validPort} className={`${buttonClass} bg-slate-900 text-white`}>
        <Download size={14} /> Download all files
      </button>

      <ol className="list-decimal pl-5 space-y-1 text-xs font-semibold text-slate-600">
        <li>Install Python on the laptop and tick &quot;Add python.exe to PATH&quot;.</li>
        <li>Put all downloaded files in one folder, for example C:\AlphaZone.</li>
        <li>Add serviceAccountKey.json to the same folder (Firebase Console → Project Settings → Service Accounts). It is a secret key, so it is not downloadable from here. Never share it.</li>
        <li>Stop the listener on any other computer, then double-click start-device.bat.</li>
        <li>If the device IP has changed, the listener searches the same network and finds it. With more than one device, set each IP in the device list of this CRM.</li>
      </ol>
    </div>
  );
}
