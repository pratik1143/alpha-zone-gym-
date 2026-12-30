'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search, Wallet } from 'lucide-react';
import { useGymStore } from '@/store';
import { formatDate } from '@/lib/utils';
import { getCanonicalISTDate } from '@/hooks/useTodaysPayments';
import { isBalanceCollection, memberDue } from '@/lib/balanceCollect';
import CollectBalanceModal from '@/app/dashboard/components/CollectBalanceModal';

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export default function BalanceCollectPage() {
  const { members, payments, fetchMembers, fetchPayments } = useGymStore();
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<any | null>(null);

  useEffect(() => {
    fetchMembers();
    fetchPayments();
  }, [fetchMembers, fetchPayments]);

  const q = search.trim().toLowerCase();
  const matches = (...vals: any[]) => !q || vals.some((v) => String(v || '').toLowerCase().includes(q));

  const pending = useMemo(
    () =>
      (members || [])
        .filter((m: any) => m && m.status !== 'deleted' && !m.deleted && memberDue(m) > 0)
        .filter((m: any) => matches(m.name, m.phone, m.memberId, m.id))
        .sort((a: any, b: any) => memberDue(b) - memberDue(a)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [members, q]
  );

  const history = useMemo(
    () =>
      (payments || [])
        .filter((p: any) => isBalanceCollection(p) && String(p.status || '').toLowerCase() !== 'void')
        .filter((p: any) => matches(p.memberName, p.memberPhone, p.invoiceNumber))
        .sort((a: any, b: any) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payments, q]
  );

  const today = getCanonicalISTDate(new Date());
  const totalPending = pending.reduce((s: number, m: any) => s + memberDue(m), 0);
  const collectedToday = history
    .filter((p: any) => getCanonicalISTDate(p.paymentDate || p.date || p.createdAt) === today)
    .reduce((s: number, p: any) => s + (Number(p.amountPaid) || 0), 0);
  const collectedAll = history.reduce((s: number, p: any) => s + (Number(p.amountPaid) || 0), 0);

  return (
    <div className="space-y-5 p-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black text-slate-900"><Wallet size={22} className="text-emerald-600" /> Balance Collect</h1>
          <p className="text-xs font-semibold text-slate-500">Sirf pending balance collect karo. Naya package ya expiry change nahi hota.</p>
        </div>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name / phone / receipt"
            className="w-64 rounded-xl border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-[10px] font-black uppercase text-amber-700">Total Pending ({pending.length} members)</p>
          <p className="font-mono text-2xl font-black text-slate-900">{inr(totalPending)}</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="text-[10px] font-black uppercase text-emerald-700">Collected Today</p>
          <p className="font-mono text-2xl font-black text-slate-900">{inr(collectedToday)}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-[10px] font-black uppercase text-slate-500">Total Balance Collected</p>
          <p className="font-mono text-2xl font-black text-slate-900">{inr(collectedAll)}</p>
        </div>
      </div>

      <div className="flex gap-2">
        {([['pending', 'Pending Balances'], ['history', 'Collection History']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`cursor-pointer rounded-xl border px-4 py-2 text-xs font-black ${tab === key ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-3xl border border-slate-200 bg-white shadow-sm">
        {tab === 'pending' ? (
          <table className="w-full min-w-[700px] border-collapse text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                <th className="px-4 py-3">Member</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Package</th>
                <th className="px-4 py-3 text-right">Balance Due</th>
                <th className="px-4 py-3 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {pending.length === 0 ? (
                <tr><td colSpan={5} className="py-12 text-center font-bold text-slate-400">Koi pending balance nahi hai.</td></tr>
              ) : pending.map((m: any) => (
                <tr key={m.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-bold">
                    <Link href={`/dashboard/members/${m.id}`} className="text-blue-700 hover:underline">{m.name}</Link>
                  </td>
                  <td className="px-4 py-3 font-mono">{m.phone}</td>
                  <td className="px-4 py-3">{m.plan || m.packageName || '-'}</td>
                  <td className="px-4 py-3 text-right font-mono font-black text-red-600">{inr(memberDue(m))}</td>
                  <td className="px-4 py-3 text-center">
                    <button
                      onClick={() => setTarget(m)}
                      className="cursor-pointer rounded-xl border-none bg-emerald-600 px-3 py-1.5 text-xs font-black text-white hover:bg-emerald-700"
                    >
                      Collect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[800px] border-collapse text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Receipt No</th>
                <th className="px-4 py-3">Member</th>
                <th className="px-4 py-3 text-right">Collected</th>
                <th className="px-4 py-3 text-right">Balance After</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {history.length === 0 ? (
                <tr><td colSpan={7} className="py-12 text-center font-bold text-slate-400">Abhi tak koi balance collect nahi hua.</td></tr>
              ) : history.map((p: any) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono font-bold">{formatDate(p.paymentDate || p.date)}</td>
                  <td className="px-4 py-3 font-mono font-black text-emerald-700">{p.invoiceNumber}</td>
                  <td className="px-4 py-3 font-bold">
                    <Link href={`/dashboard/members/${p.memberId}`} className="text-blue-700 hover:underline">{p.memberName}</Link>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-black text-emerald-700">{inr(Number(p.amountPaid) || 0)}</td>
                  <td className="px-4 py-3 text-right font-mono">{p.balanceAfter !== undefined ? inr(Number(p.balanceAfter)) : '-'}</td>
                  <td className="px-4 py-3">{p.method || p.paymentMethod}</td>
                  <td className="px-4 py-3 text-slate-600">{p.remarks || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {target && (
        <CollectBalanceModal
          member={target}
          onClose={() => setTarget(null)}
          onCollected={() => {
            fetchMembers(true);
            fetchPayments(true);
          }}
        />
      )}
    </div>
  );
}
