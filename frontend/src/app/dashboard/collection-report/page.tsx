'use client';

import { useMemo, useState } from 'react';
import { Printer, Search } from 'lucide-react';
import { useTodaysPayments, getCanonicalISTDate, PaymentRecord } from '@/hooks/useTodaysPayments';

const inr = (n: number) =>
  'Rs.' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dmy = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
};

const payDateOf = (p: PaymentRecord) =>
  getCanonicalISTDate(p.paymentDate || p.invoiceDate || p.billingDate || p.date || p.transactionDate || p.createdAt);

const paidOf = (p: PaymentRecord): number => {
  const v =
    p.isUpgrade || p.transactionType === 'membership_upgrade'
      ? (p.additionalAmountPaid ?? p.amountPaid ?? 0)
      : (p.amountPaid ?? p.paid ?? p.amount ?? 0);
  const n = Number(v);
  return isNaN(n) ? 0 : n;
};

const isPt = (p: PaymentRecord) =>
  /pt/i.test(String(p.invoiceType || p.billingType || p.transactionType || p.packageType || ''));

const paymentType = (p: PaymentRecord) => {
  const t = String(p.transactionType || '');
  if (t === 'membership_renewal') return 'Renewal';
  if (t === 'membership_upgrade') return 'Upgrade';
  if (t === 'collect_due' || t === 'due_collection') return 'Due collected';
  return 'New payment';
};

const isOnline = (m: string) => !/cash/i.test(m);

export default function CollectionReportPage() {
  const { allPayments, todayStr, loading } = useTodaysPayments();
  const [date, setDate] = useState(todayStr);
  const [search, setSearch] = useState('');
  const [includeImported, setIncludeImported] = useState(false);

  const rows = useMemo(() => {
    return allPayments
      .filter((p) => {
        if (p.isSample || p.isMock) return false;
        if (!includeImported && (p.isHistorical === true || p.imported === true || p.isLegacyImport === true)) return false;
        const st = String(p.status || p.paymentStatus || '').toLowerCase();
        if (st !== 'paid' && st !== 'partial' && st !== 'pending') return false;
        return payDateOf(p) === date;
      })
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }, [allPayments, date, includeImported]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((p) =>
      [p.invoiceNumber, p.invoice, p.memberName, p.plan, p.method, p.createdByName]
        .map((x) => String(x || '').toLowerCase())
        .some((x) => x.includes(q))
    );
  }, [rows, search]);

  const totals = useMemo(() => {
    let sale = 0, pending = 0, collection = 0, cash = 0, online = 0;
    shown.forEach((p) => {
      const paid = paidOf(p);
      const net = Number(p.netPayable ?? p.amount ?? paid) || 0;
      const pend = Number(p.pendingAmount ?? 0) || 0;
      sale += net;
      pending += pend;
      collection += paid;
      const m = String(p.method || p.paymentMethod || '');
      if (isOnline(m)) online += paid; else cash += paid;
    });
    return { sale, pending, collection, cash, online };
  }, [shown]);

  return (
    <div className="max-w-[1400px] mx-auto pb-10">
      <style>{`@media print { .no-print { display: none !important; } body { background: #fff !important; } aside, nav, header { display: none !important; } }`}</style>

      <div className="rounded-t-xl bg-[#1976e8] px-6 py-4">
        <h1 className="text-lg font-bold text-white">Collection report</h1>
      </div>

      <div className="bg-white border border-slate-200 rounded-b-xl p-4 sm:p-6">
        <div className="no-print flex flex-wrap items-end justify-between gap-4 mb-5">
          <div className="flex flex-wrap items-end gap-3">
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded bg-[#ff2d78] px-5 py-2.5 text-sm font-bold uppercase text-white hover:opacity-90"
            >
              <Printer size={16} /> Print
            </button>
            <label className="text-xs font-bold text-slate-600">
              Date
              <input
                type="date"
                value={date}
                max={todayStr}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                className="block mt-1 rounded border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800"
              />
            </label>
            <button onClick={() => setDate(todayStr)} className="rounded border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
              Today
            </button>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 pb-2">
              <input type="checkbox" checked={includeImported} onChange={(e) => setIncludeImported(e.target.checked)} />
              Imported (old Excel) bills bhi dikhao
            </label>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search"
              className="rounded-full border border-slate-300 pl-8 pr-4 py-2 text-sm w-56"
            />
          </div>
        </div>

        <p className="hidden print:block mb-3 text-sm font-bold">Collection report: {dmy(date)}</p>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-[#1976e8] text-white text-left">
                {['Bill ID', 'Payment Type', 'Bill Type', 'Package', 'Customer Name', 'Payment mode', 'Payment Date', 'Employee', 'Amount'].map((h) => (
                  <th key={h} className="px-3 py-3 font-bold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-500">Loading...</td></tr>
              )}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-500">{dmy(date)} ko koi payment nahi mili.</td></tr>
              )}
              {shown.map((p) => (
                <tr key={p.id} className="border-b border-slate-200">
                  <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-800">{String(p.invoiceNumber || p.invoice || p.id).replace(/^INV-/, '')}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{paymentType(p)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{isPt(p) ? 'PT' : 'GYM'}</td>
                  <td className="px-3 py-2.5">{String(p.plan || p.packageName || '-')}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap underline">{String(p.memberName || '-')}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{isOnline(String(p.method || p.paymentMethod || '')) ? (String(p.method || p.paymentMethod || '').replace(/^UPI$/i, 'Online Payment') || 'Online Payment') : 'Cash'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{dmy(payDateOf(p))}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{String(p.createdByName || p.editedBy || '-')}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{inr(paidOf(p))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {[
                ['New sale:', totals.sale],
                ['New pending:', totals.pending],
                ['Total collection:', totals.collection],
                ['Cash Collection:', totals.cash],
                ['Online Payment Collection:', totals.online],
              ].map(([label, val]) => (
                <tr key={String(label)} className="border-b border-slate-100">
                  <td colSpan={7} />
                  <td className="px-3 py-2.5 font-bold whitespace-nowrap">{label}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{inr(Number(val))}</td>
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Showing {shown.length} of {rows.length} entries</p>
      </div>
    </div>
  );
}
