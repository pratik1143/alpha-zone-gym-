'use client';

import React, { useState, useEffect } from 'react';
import {
  Shield, User, Fingerprint, Database, Zap, Upload, Check, Building2, Download, RefreshCw, Wifi
} from 'lucide-react';
import { useAuthStore, useGymStore } from '@/store';
import toast from '@/lib/toast';
import { useRouter } from 'next/navigation';
import { db as fDb, isFirebaseReady } from '@/lib/firebase';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import BiometricMappingModal from '../members/components/BiometricMappingModal';
import MachineConnection from './MachineConnection';

export default function SettingsGodLevelPage() {
  const router = useRouter();
  const { user, setUser } = useAuthStore();
  const [gymName, setGymName] = useState('Alpha Zone Gym');
  const [operatorName, setOperatorName] = useState(user?.name || 'Gym Owner');
  const [contactEmail, setContactEmail] = useState(user?.email || 'admin@alphazone.com');
  const [contactPhone, setContactPhone] = useState('+91 98765 43210');
  const [savingBranch, setSavingBranch] = useState(false);
  const [activeTab, setActiveTab] = useState<'connection' | 'branch' | 'data-tools'>('connection');
  const [showBiometricMappingModal, setShowBiometricMappingModal] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab');
      // Older links to the hardware tabs land on the connection tab.
      if (tabParam === 'branch' || tabParam === 'data-tools') setActiveTab(tabParam);
    }
  }, []);

  const handleExportCSV = () => {
    const members = useGymStore.getState().members || [];
    if (members.length === 0) {
      toast.error("No member records available to export");
      return;
    }
    const HEADERS = ["ID", "Name", "Phone", "Email", "Gender", "Age", "Plan", "Branch", "Trainer", "Status", "Join Date", "Expiry Date", "Address"];
    const escape = (val: any) => String(val ?? "").replace(/"/g, '""');
    const rows = members.map((m: any) =>
      [
        escape(m.id),
        escape(m.name),
        escape(m.phone),
        escape(m.email),
        escape(m.gender),
        escape(m.age),
        escape(m.plan),
        escape(m.branch || "Mohali, Punjab"),
        escape(m.trainer),
        escape(m.status),
        escape(m.joinDate ? new Date(m.joinDate).toLocaleDateString("en-IN") : ""),
        escape(m.expiryDate ? new Date(m.expiryDate).toLocaleDateString("en-IN") : ""),
        escape((m.address || "").replace(/,/g, ";")),
      ].map((v) => '"' + v + '"').join(",")
    );
    const csv = [HEADERS.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "alpha-zone-members-" + new Date().toISOString().split("T")[0] + ".csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Exported ${members.length} member records to CSV!`);
  };

  // Load saved branch settings on mount
  useEffect(() => {
    const loadBranchSettings = async () => {
      if (isFirebaseReady && fDb) {
        try {
          const snap = await getDoc(doc(fDb, 'gymSettings', 'branch'));
          if (snap.exists()) {
            const data = snap.data();
            if (data.gymName) setGymName(data.gymName);
            if (data.operatorName) setOperatorName(data.operatorName);
            if (data.contactEmail) setContactEmail(data.contactEmail);
            if (data.contactPhone) setContactPhone(data.contactPhone);
            return;
          }
        } catch (e) {
          console.warn('Could not load branch settings from Firestore:', e);
        }
      }
      try {
        const saved = localStorage.getItem('alphezone_branch_settings');
        if (saved) {
          const data = JSON.parse(saved);
          if (data.gymName) setGymName(data.gymName);
          if (data.operatorName) setOperatorName(data.operatorName);
          if (data.contactEmail) setContactEmail(data.contactEmail);
          if (data.contactPhone) setContactPhone(data.contactPhone);
        }
      } catch (e) {}
    };
    loadBranchSettings();
  }, []);

  const handleSaveGym = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBranch(true);
    const payload = { gymName, operatorName, contactEmail, contactPhone, updatedAt: new Date().toISOString() };
    let savedToCloud = false;

    if (isFirebaseReady && fDb) {
      try {
        await setDoc(doc(fDb, 'gymSettings', 'branch'), payload, { merge: true });
        savedToCloud = true;
      } catch (err: any) {}
    }

    try {
      localStorage.setItem('alphezone_branch_settings', JSON.stringify(payload));
    } catch (e) {}

    if (user) {
      setUser({ ...user, name: operatorName, email: contactEmail });
    }

    setSavingBranch(false);
    toast.success(`✨ Settings saved! Operator updated to "${operatorName}"`);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] p-4 lg:p-6 font-sans text-slate-800 pb-32">
      
      {/* ── 1. HEADER CONTROL CENTER CARD ──────────────────────────────────────── */}
      <div className="bg-white rounded-[32px] p-6 lg:p-8 border border-slate-100 shadow-[0_4px_25px_rgba(0,0,0,0.02)] mb-6 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500/5 rounded-full blur-3xl pointer-events-none -translate-y-1/2 translate-x-1/3" />
        
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div>
            <h1 className="text-3xl lg:text-4xl font-black text-slate-900 tracking-tight">
              Settings
            </h1>
            <p className="text-xs lg:text-sm font-semibold text-slate-500 mt-1">
              Fingerprint machine connection, branch profile and member data tools.
            </p>
          </div>

          <button
            onClick={() => router.push('/dashboard/settings/member-migration')}
            className="px-5 py-3 bg-[#d4ff00] hover:bg-[#c2eb00] text-slate-950 rounded-2xl text-xs font-black transition-all shadow-md flex items-center gap-2 cursor-pointer border border-[#c2eb00]"
          >
            <Upload size={16} /> CSV Member Import
          </button>
        </div>
      </div>

      {/* ── 2. NAVIGATION TABS ───────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 overflow-x-auto pb-4 mb-6">
        {[
          { id: 'connection', label: 'Machine Connection', icon: Wifi },
          { id: 'branch', label: 'Branch & Operator Profile', icon: Building2 },
          { id: 'data-tools', label: 'Member Data & Biometric Tools', icon: Database },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-black transition-all cursor-pointer whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-slate-900 text-white shadow-md'
                : 'bg-white text-slate-500 hover:bg-slate-100 border border-slate-100'
            }`}
          >
            <tab.icon size={14} className={activeTab === tab.id ? 'text-[#d4ff00]' : 'text-slate-400'} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── 3. TAB CONTENT ───────────────────────────────────────────────────────── */}

      {activeTab === 'connection' && <MachineConnection />}

      {/* ── TAB 3: BRANCH & OPERATOR PROFILE ───────────────────────────────────── */}
      {activeTab === 'branch' && (
        <div className="bg-white rounded-3xl p-6 lg:p-8 border border-slate-100 shadow-[0_2px_15px_rgba(0,0,0,0.02)]">
          <h3 className="text-lg font-black text-slate-900 pb-4 mb-6 border-b border-slate-100 flex items-center gap-2">
            <Building2 size={20} className="text-blue-600" /> Branch & Operator Profile
          </h3>

          <form onSubmit={handleSaveGym} className="space-y-6 max-w-3xl">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block mb-2">Gym Branch Name</label>
                <input
                  type="text"
                  value={gymName}
                  onChange={e => setGymName(e.target.value)}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block mb-2">Operator Display Name</label>
                <input
                  type="text"
                  value={operatorName}
                  onChange={e => setOperatorName(e.target.value)}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block mb-2">Contact Email</label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={e => setContactEmail(e.target.value)}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block mb-2">Support Helpline Phone</label>
                <input
                  type="text"
                  value={contactPhone}
                  onChange={e => setContactPhone(e.target.value)}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="submit"
                disabled={savingBranch}
                className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs font-bold transition-all shadow-md cursor-pointer flex items-center gap-2"
              >
                {savingBranch ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />} Save Profile Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── TAB 5: MEMBER DATA & BIOMETRIC TOOLS ── */}
      {activeTab === 'data-tools' && (
        <div className="bg-white rounded-3xl p-6 lg:p-8 border border-slate-100 shadow-[0_2px_15px_rgba(0,0,0,0.02)] space-y-6">
          <div className="pb-5 border-b border-slate-100">
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <Database className="text-indigo-600" size={20} /> MEMBER DATA &amp; BIOMETRIC TOOLS
            </h3>
            <p className="text-xs font-semibold text-slate-400 mt-0.5">
              Administrative member data mapping, legacy biometric sync, and data exports.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* 1. Map Biometric ID Card */}
            <div className="bg-slate-50/70 border border-slate-200/80 hover:border-indigo-300 rounded-3xl p-6 space-y-4 transition-all flex flex-col justify-between">
              <div className="space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center">
                  <Fingerprint size={24} />
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">Map Biometric ID</h4>
                  <p className="text-xs text-slate-500 font-medium mt-1 leading-relaxed">
                    Map biometric device slot IDs directly to existing gym members in the system.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBiometricMappingModal(true)}
                className="w-full py-3 bg-[#d4ff00] hover:bg-[#c4ef00] text-slate-950 rounded-xl text-xs font-black transition-all shadow-sm border border-[#c4ef00] cursor-pointer flex items-center justify-center gap-2"
              >
                <Fingerprint size={16} /> ⚡ Map Biometric ID
              </button>
            </div>

            {/* 2. Auto Map Legacy Data Card */}
            <div className="bg-slate-50/70 border border-slate-200/80 hover:border-blue-300 rounded-3xl p-6 space-y-4 transition-all flex flex-col justify-between">
              <div className="space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center">
                  <Zap size={24} />
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">Auto Map Legacy Data</h4>
                  <p className="text-xs text-slate-500 font-medium mt-1 leading-relaxed">
                    Automatically map legacy biometric records using available member information and phone numbers.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => router.push('/dashboard/import')}
                className="w-full py-3 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black transition-all shadow-sm border-none cursor-pointer flex items-center justify-center gap-2"
              >
                <Zap size={16} /> Auto Map Legacy Data
              </button>
            </div>

            {/* 3. Export Members CSV Card */}
            <div className="bg-slate-50/70 border border-slate-200/80 hover:border-emerald-300 rounded-3xl p-6 space-y-4 transition-all flex flex-col justify-between">
              <div className="space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center">
                  <Download size={24} />
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">Export Members CSV</h4>
                  <p className="text-xs text-slate-500 font-medium mt-1 leading-relaxed">
                    Export complete gym member records, package status, and contact details as a CSV spreadsheet.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportCSV}
                className="w-full py-3 bg-white hover:bg-slate-100 text-slate-800 rounded-xl text-xs font-black transition-all shadow-sm border border-slate-200 cursor-pointer flex items-center justify-center gap-2"
              >
                <Download size={16} /> Export Members CSV
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── BIOMETRIC MAPPING MODAL ── */}
      <BiometricMappingModal
        isOpen={showBiometricMappingModal}
        onClose={() => setShowBiometricMappingModal(false)}
      />

    </div>
  );
}
