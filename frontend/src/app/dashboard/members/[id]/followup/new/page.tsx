'use client';

import React, { useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useGymStore } from '@/store';
import toast from '@/lib/toast';

const TAGS = ['FOLLOWUP AGAIN', 'SUCCESSFUL FOLLOWUP', 'RATE TO HIGH', 'WRONG NUMBER', 'OTHER'];

const field =
  'w-full bg-white border border-slate-300 rounded-xl px-4 py-3 text-base text-slate-800 outline-none focus:border-blue-500 transition-colors';
const label = 'text-base font-bold text-slate-600 block mb-2';

export default function AddFollowupPage() {
  const router = useRouter();
  const params = useParams();
  const id = decodeURIComponent(String(params?.id || ''));
  const { members } = useGymStore() as any;
  const member = useMemo(
    () => (members || []).find((m: any) => m.id === id || m.memberId === id),
    [members, id]
  );

  const [type, setType] = useState('Renewal');
  const [method, setMethod] = useState('Manual');
  const [required, setRequired] = useState<'Yes' | 'No'>('Yes');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);

  const back = () => router.push(`/dashboard/members/${encodeURIComponent(id)}?tab=Communication`);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!member) {
      toast.error('Member not found');
      return;
    }
    setSaving(true);
    try {
      await addDoc(collection(db, 'communications'), {
        memberId: member.id,
        type,
        method,
        content: feedback,
        outcome: required === 'Yes' ? 'Follow-up Scheduled' : 'Completed',
        timestamp: serverTimestamp(),
        author: 'Admin',
      });

      if (required === 'Yes' && date) {
        // Time is optional: with no time given the follow-up is set for the morning of that day.
        const timeToUse = time || '09:00';
        await addDoc(collection(db, 'followups'), {
          memberId: member.id,
          enquiryId: null,
          employeeId: null,
          type,
          priority: 'Medium',
          title: `${type} Follow-up: ${member.name}`,
          description: feedback,
          assignedTo: 'Admin',
          method,
          phone: member.phone || '',
          scheduledDate: date,
          scheduledTime: timeToUse,
          scheduledTimestamp: new Date(`${date}T${timeToUse}`).getTime(),
          status: 'Pending',
          notificationSent: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      toast.success('Follow-up saved successfully!');
      back();
    } catch {
      toast.error('Failed to save follow-up');
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto pb-10 space-y-5">
      <button
        type="button"
        onClick={back}
        className="inline-flex items-center gap-2 text-base font-bold text-slate-600 hover:text-slate-900 cursor-pointer bg-transparent border-none p-0"
      >
        <ArrowLeft size={18} /> Back to member
      </button>

      <div className="rounded-t-2xl bg-blue-600 px-6 py-5">
        <h1 className="text-xl font-black text-white">Add followup</h1>
        <p className="text-sm font-semibold text-blue-100">{member ? `${member.name} · ${member.phone || ''}` : 'Loading member...'}</p>
      </div>

      <form onSubmit={save} className="-mt-5 bg-white border border-slate-200 rounded-b-2xl p-6 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className={label}>Followup type</label>
            <select value={type} onChange={(e) => setType(e.target.value)} className={field}>
              {['Renewal', 'General', 'Feedback', 'Attendance', 'Payment'].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>Followup method</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)} className={field}>
              <option value="Manual">Manual (Popup)</option>
              <option value="WhatsApp">WhatsApp (Auto-Send)</option>
              <option value="Call">Call</option>
              <option value="SMS">SMS</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <span className="text-base font-bold text-slate-600">Schedule followup required</span>
          {(['Yes', 'No'] as const).map((v) => (
            <label key={v} className="flex items-center gap-2 cursor-pointer text-base font-bold text-slate-800">
              <input type="radio" name="required" checked={required === v} onChange={() => setRequired(v)} className="w-5 h-5" /> {v}
            </label>
          ))}
        </div>

        {required === 'Yes' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className={label}>Schedule followup date</label>
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={field} />
            </div>
            <div>
              <label className={label}>Time (optional)</label>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} />
            </div>
          </div>
        )}

        <div>
          <label className={label}>Response / feedback</label>
          <textarea
            required
            rows={5}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            className={`${field} resize-none`}
          />
        </div>

        <div className="flex flex-wrap gap-3">
          {TAGS.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setFeedback((prev) => (prev ? `${prev} | ${tag}` : tag))}
              className="bg-rose-500 hover:bg-rose-600 text-white px-4 py-2.5 rounded-lg text-sm font-bold cursor-pointer border-none"
            >
              {tag}
            </button>
          ))}
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
          <button type="button" onClick={back} className="px-6 py-3 rounded-xl border border-slate-200 text-base font-bold text-slate-700 bg-white hover:bg-slate-50 cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-7 py-3 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-base font-extrabold cursor-pointer border-none disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'ADD FOLLOWUP'}
          </button>
        </div>
      </form>
    </div>
  );
}
