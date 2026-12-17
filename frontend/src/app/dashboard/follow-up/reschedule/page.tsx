'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Calendar } from 'lucide-react';
import toast from '@/lib/toast';
import { useFollowups } from '@/hooks/useFollowups';
import { getTodayInIndia, formatIndianDate } from '@/lib/dateUtils';

const REASONS = [
  'Customer requested later callback',
  'Call not answered / Switched off',
  'Requested callback after salary date',
  'Busy with work / Traveling',
  'Asked for detailed plan over WhatsApp first',
  'Other',
];

const field = 'w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-base font-bold text-slate-800 outline-none focus:border-blue-600';
const label = 'text-base font-bold text-slate-700 mb-1.5 block';

function RescheduleForm() {
  const router = useRouter();
  const id = useSearchParams()?.get('id') || '';
  const { followups, loading, rescheduleFollowup } = useFollowups();
  const task: any = (followups || []).find((f: any) => f.id === id);

  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [reason, setReason] = useState(REASONS[0]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!task || ready) return;
    const today = getTodayInIndia();
    const tomorrow = getTodayInIndia(new Date(Date.now() + 86400000));
    setDate(task.dueDate && task.dueDate > today ? task.dueDate : tomorrow);
    setTime(task.scheduledTime || '10:00');
    setReady(true);
  }, [task, ready]);

  const back = () => router.push('/dashboard/follow-up');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task || !date) {
      toast.error('Please select a new follow-up date');
      return;
    }
    setSaving(true);
    try {
      await rescheduleFollowup(task, date, time || '10:00', reason, note);
      toast.success('✓ Follow-Up rescheduled successfully');
      back();
    } catch (_) {
      toast.error('✕ Unable to reschedule Follow-Up');
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto pb-10 space-y-5">
      <button type="button" onClick={back} className="inline-flex items-center gap-2 text-base font-bold text-slate-600 hover:text-slate-900 cursor-pointer bg-transparent border-none p-0">
        <ArrowLeft size={18} /> Back to follow-ups
      </button>
      <h1 className="text-2xl font-black text-slate-900 flex items-center gap-3">
        <Calendar className="text-[#0b5cbe]" size={26} /> Reschedule Follow-Up
      </h1>

      {!task ? (
        <div className="bg-white border border-slate-200 rounded-3xl p-8 text-base font-semibold text-slate-500">
          {loading ? 'Loading follow-up...' : 'Ye follow-up nahi mila. Wapas jaakar dobara try karein.'}
        </div>
      ) : (
        <form onSubmit={submit} className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 space-y-5">
          <div className="bg-slate-50 border border-slate-100 rounded-2xl p-5 space-y-2 text-base">
            <div className="flex justify-between"><span className="font-bold text-slate-500">Member:</span><span className="font-black text-slate-900">{task.memberName || task.name || 'Client'}</span></div>
            <div className="flex justify-between"><span className="font-bold text-slate-500">Current Date:</span><span className="font-bold text-slate-700">{formatIndianDate(task.dueDate || task.scheduledDate)} · {task.scheduledTime || '10:00'}</span></div>
            <div className="flex justify-between"><span className="font-bold text-slate-500">Type:</span><span className="font-bold text-slate-700">{task.type || 'General'}</span></div>
            <div className="flex justify-between"><span className="font-bold text-slate-500">Assigned:</span><span className="font-bold text-slate-700">{task.assignedTo || 'Receptionist'}</span></div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className={label}>New Date <span className="text-blue-600">*</span></label>
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={`${field} cursor-pointer`} />
            </div>
            <div>
              <label className={label}>New Time <span className="text-slate-400 font-semibold">(optional)</span></label>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${field} cursor-pointer`} />
            </div>
          </div>

          <div>
            <label className={label}>Reason for Rescheduling</label>
            <select value={reason} onChange={(e) => setReason(e.target.value)} className={`${field} cursor-pointer`}>
              {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>

          <div>
            <label className={label}>Note / Remarks (Optional)</label>
            <textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Enter conversation note..." className={`${field} resize-none font-semibold`} />
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
            <button type="button" onClick={back} disabled={saving} className="px-6 py-3 text-base font-bold text-slate-600 hover:bg-slate-100 rounded-xl border-none cursor-pointer bg-transparent disabled:opacity-50">Cancel</button>
            <button type="submit" disabled={saving} className="px-7 py-3 text-base font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl border-none cursor-pointer disabled:opacity-50">
              {saving ? 'Rescheduling...' : 'Reschedule Follow-Up'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function ReschedulePage() {
  return (
    <Suspense fallback={null}>
      <RescheduleForm />
    </Suspense>
  );
}
