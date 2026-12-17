'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Snowflake } from 'lucide-react';
import API from '@/services/api';
import { useGymStore } from '@/store';
import { getTodayInIndia } from '@/lib/dateUtils';
import toast from '@/lib/toast';

const REASONS = ['Travel / Vacation', 'Injury / Medical', 'Work / Personal', 'Other'];

const field =
  'w-full bg-white border border-slate-300 rounded-xl px-4 py-3.5 text-base font-semibold text-slate-800 outline-none focus:border-blue-500 transition-colors';
const label = 'text-base font-bold text-slate-600 block mb-2';

const addDays = (day: string, n: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const nice = (day?: string) => (day ? new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

export default function FreezePage() {
  const router = useRouter();
  const params = useParams();
  const id = decodeURIComponent(String(params?.id || ''));
  const { members, fetchMembers } = useGymStore() as any;
  const member = useMemo(() => (members || []).find((m: any) => m.id === id || m.memberId === id), [members, id]);

  const today = useMemo(() => getTodayInIndia(), []);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState(REASONS[0]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!members || members.length === 0) fetchMembers();
  }, [members, fetchMembers]);

  const back = () => router.push(`/dashboard/members/${encodeURIComponent(id)}`);

  const expiry = String(member?.expiryDate || member?.membershipExpiryDate || '').slice(0, 10);
  const frozen = member?.status === 'frozen';
  const scheduled = member?.freezeScheduled === true;
  const days = from && to && to >= from ? diffDays(from, to) + 1 : 0;
  const newExpiry = expiry && days > 0 ? addDays(expiry, days) : '';

  const save = async (patch: Record<string, any>, message: string) => {
    setSaving(true);
    try {
      await API.put(`/members/${member.id}`, { ...patch, updatedAt: new Date().toISOString() }, { timeout: 20000 });
      toast.success(message);
      await fetchMembers(true);
      back();
    } catch {
      toast.error('Could not save. Please try again.');
      setSaving(false);
    }
  };

  const freeze = (e: React.FormEvent) => {
    e.preventDefault();
    if (!member || saving) return;
    if (!from || !to) return toast.error('Choose both dates.');
    if (to < from) return toast.error('The end date must be on or after the start date.');
    if (days > 365) return toast.error('A freeze can be 365 days at most.');
    const history = Array.isArray(member.freezeHistory) ? member.freezeHistory : [];
    const entry = { from, to, days, reason, oldExpiryDate: expiry || null, newExpiryDate: newExpiry || null, createdAt: new Date().toISOString() };
    const startsNow = from <= today;
    const alreadyOver = to < today;
    const patch: Record<string, any> = {
      freezeFrom: from,
      freezeUntil: to,
      freezeDays: days,
      freezeReason: reason,
      freezeHistory: [entry, ...history],
    };
    if (newExpiry) patch.expiryDate = newExpiry;
    if (alreadyOver) {
      // The break is already over: only the expiry moves.
      patch.freezeScheduled = false;
      patch.freezeUntil = null;
      patch.freezeFrom = null;
    } else if (startsNow) {
      patch.status = 'frozen';
      patch.frozenStartDate = from;
      patch.freezeScheduled = false;
    } else {
      patch.freezeScheduled = true; // The server switches it on at the start date.
    }
    save(patch, alreadyOver
      ? `Expiry moved to ${nice(newExpiry)}.`
      : startsNow
        ? `${member.name} is frozen until ${nice(to)}. New expiry ${nice(newExpiry)}.`
        : `Freeze scheduled ${nice(from)} to ${nice(to)}. New expiry ${nice(newExpiry)}.`);
  };

  // Ending early (or cancelling a scheduled freeze) takes back the days that were not used.
  const endFreeze = () => {
    if (!member || saving) return;
    const from0 = String(member.freezeFrom || member.frozenStartDate || '').slice(0, 10);
    const until = String(member.freezeUntil || '').slice(0, 10);
    let unused = 0;
    if (until) unused = scheduled ? diffDays(from0 || today, until) + 1 : Math.max(0, diffDays(today, until));
    const patch: Record<string, any> = {
      status: 'active', frozenStartDate: null, freezeFrom: null, freezeUntil: null, freezeScheduled: false,
      unfrozenAt: new Date().toISOString(),
    };
    if (unused > 0 && expiry) patch.expiryDate = addDays(expiry, -unused);
    save(patch, scheduled ? 'Scheduled freeze cancelled.' : `${member.name} can enter again.${patch.expiryDate ? ` Expiry is now ${nice(patch.expiryDate)}.` : ''}`);
  };

  return (
    <div className="max-w-2xl mx-auto pb-10 space-y-5">
      <button type="button" onClick={back} className="inline-flex items-center gap-2 text-base font-bold text-slate-600 hover:text-slate-900 cursor-pointer bg-transparent border-none p-0">
        <ArrowLeft size={18} /> Back to member
      </button>
      <h1 className="text-2xl font-black text-slate-900 flex items-center gap-3">
        <Snowflake className="text-blue-600" size={26} /> Freeze / Pause Membership
      </h1>

      {!member ? (
        <div className="bg-white border border-slate-200 rounded-3xl p-8 text-base font-semibold text-slate-500">Loading member...</div>
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-3xl p-6 text-base space-y-1.5">
            <div className="flex justify-between"><span className="font-bold text-slate-500">Member</span><span className="font-black text-slate-900">{member.name}</span></div>
            <div className="flex justify-between"><span className="font-bold text-slate-500">Current expiry</span><span className="font-bold text-slate-800">{nice(expiry)}</span></div>
            {frozen ? <div className="flex justify-between"><span className="font-bold text-slate-500">Frozen until</span><span className="font-bold text-blue-700">{nice(String(member.freezeUntil || '').slice(0, 10))}</span></div> : null}
            {scheduled ? <div className="flex justify-between"><span className="font-bold text-slate-500">Freeze scheduled</span><span className="font-bold text-blue-700">{nice(member.freezeFrom)} to {nice(member.freezeUntil)}</span></div> : null}
          </div>

          {frozen || scheduled ? (
            <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
              <p className="text-base font-semibold text-slate-600">
                {scheduled
                  ? 'Cancelling takes back the extra expiry days that were added for this freeze.'
                  : 'The freeze ends by itself on the last date. To let the member in earlier, unfreeze now — the unused days come off the expiry.'}
              </p>
              <button type="button" disabled={saving} onClick={endFreeze} className="px-7 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-900 text-base font-extrabold cursor-pointer border-none disabled:opacity-60">
                {saving ? 'Saving...' : scheduled ? 'Cancel scheduled freeze' : 'Unfreeze now'}
              </button>
            </div>
          ) : (
            <form onSubmit={freeze} className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className={label}>Freeze from <span className="text-blue-600">*</span></label>
                  <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} className={`${field} cursor-pointer`} />
                </div>
                <div>
                  <label className={label}>Freeze to <span className="text-blue-600">*</span></label>
                  <input type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} className={`${field} cursor-pointer`} />
                </div>
              </div>
              <div>
                <label className={label}>Reason</label>
                <select value={reason} onChange={(e) => setReason(e.target.value)} className={`${field} cursor-pointer`}>
                  {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>

              <div className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-base font-bold text-slate-800">
                {days > 0
                  ? <>Freeze = {days} day{days > 1 ? 's' : ''}. Expiry {nice(expiry)} → <span className="text-blue-700">{expiry ? nice(newExpiry) : 'not set'}</span></>
                  : 'Choose the dates to see the new expiry.'}
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={back} disabled={saving} className="px-6 py-3 rounded-xl border border-slate-200 text-base font-bold text-slate-700 bg-white hover:bg-slate-50 cursor-pointer disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={saving || days < 1} className="px-7 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-base font-extrabold cursor-pointer border-none disabled:opacity-60">
                  {saving ? 'Saving...' : 'Freeze Membership'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
