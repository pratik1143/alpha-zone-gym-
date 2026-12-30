'use client';

import React, { useState } from 'react';
import { X, Wallet } from 'lucide-react';
import toast from '@/lib/toast';
import { useAuthStore } from '@/store';
import { collectBalance, memberDue } from '@/lib/balanceCollect';

const METHODS = ['Cash', 'UPI', 'Card', 'Bank Transfer'];

interface Props {
  member: any;
  /** Balance to collect against; defaults to the member's own balance. */
  due?: number;
  onClose: () => void;
  onCollected?: (memberUpdates: Record<string, any>) => void;
}

/** Takes money against a member's pending balance only. Nothing else about the member changes. */
export default function CollectBalanceModal({ member, due: dueProp, onClose, onCollected }: Props) {
  const due = dueProp !== undefined ? dueProp : memberDue(member);
  const [amount, setAmount] = useState<string>(String(due || ''));
  const [method, setMethod] = useState('Cash');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  const value = Number(amount) || 0;
  const left = Math.max(0, due - value);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const { memberUpdates } = await collectBalance({
        member,
        amount: value,
        method,
        remarks,
        due,
        staffName: useAuthStore.getState().user?.name || '',
      });
      toast.success(`₹${value.toLocaleString('en-IN')} balance collected`);
      onCollected?.(memberUpdates);
      onClose();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Could not collect the balance');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="flex items-center justify-between bg-emerald-600 px-5 py-4 text-white">
          <div className="flex items-center gap-2">
            <Wallet size={18} />
            <div>
              <p className="text-sm font-black">Collect Balance</p>
              <p className="text-[11px] text-emerald-100 font-medium">{member?.name}{member?.phone ? ` · ${member.phone}` : ''}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="border-none bg-transparent text-white cursor-pointer"><X size={18} /></button>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <span className="text-xs font-black uppercase text-amber-700">Balance Due</span>
            <span className="font-mono text-lg font-black text-slate-900">₹{due.toLocaleString('en-IN')}</span>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Amount received</label>
            <input
              type="number"
              min={1}
              max={due}
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 font-mono text-sm font-bold outline-none focus:border-emerald-500"
              autoFocus
            />
            <p className="mt-1 text-[11px] font-semibold text-slate-500">
              Balance after this: <span className="font-mono text-slate-800">₹{left.toLocaleString('en-IN')}</span>
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Payment method</label>
            <div className="flex flex-wrap gap-2">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-black ${method === m ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Remarks (optional)</label>
            <textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              maxLength={300}
              rows={2}
              className="w-full resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500"
            />
          </div>

          <p className="text-[11px] font-semibold text-slate-500">
            Isse sirf balance kam hoga. Package aur expiry date change nahi hogi.
          </p>

          <button
            type="submit"
            disabled={saving || value <= 0 || value > due}
            className="w-full cursor-pointer rounded-xl border-none bg-emerald-600 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {saving ? 'Saving...' : `Collect ₹${value.toLocaleString('en-IN')}`}
          </button>
        </div>
      </form>
    </div>
  );
}
