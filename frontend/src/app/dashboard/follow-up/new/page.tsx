'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Calendar, MoreVertical } from 'lucide-react';
import { z } from 'zod';
import toast from '@/lib/toast';
import { db } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import API from '@/services/api';
import { useGymStore } from '@/store';
import { useFollowups } from '@/hooks/useFollowups';
import { followupService } from '@/services/followup.service';
import { getTodayInIndia } from '@/lib/dateUtils';

const followUpFormSchema = z.object({
  memberId: z.string().min(1, 'Please select a member'),
  reason: z.string().min(2, 'Reason must be at least 2 characters'),
  date: z.string().min(1, 'Date is required'),
  time: z.string().optional(),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent'], { message: 'Select priority' })
});

export default function NewFollowUpPage() {
  const router = useRouter();
  const { createFollowup, followups } = useFollowups();
  const { members, fetchMembers } = useGymStore();
  const [employees, setEmployees] = useState<any[]>([]);

  useEffect(() => {
    fetchMembers();
    (async () => {
      try {
        const snap = await getDocs(collection(db, 'employees'));
        setEmployees(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (_) {
        try {
          const res = await API.get('/employees');
          setEmployees(res.data || []);
        } catch (_) {}
      }
    })();
  }, [fetchMembers]);

  const back = () => router.push('/dashboard/follow-up');

  return (
    <div className="max-w-3xl mx-auto pb-10 space-y-5">
      <button type="button" onClick={back} className="inline-flex items-center gap-2 text-base font-bold text-slate-600 hover:text-slate-900 cursor-pointer bg-transparent border-none p-0">
        <ArrowLeft size={18} /> Back to follow-ups
      </button>
      <h1 className="text-2xl font-black text-slate-900 flex items-center gap-3">
        <Calendar className="text-[#0b5cbe]" size={26} /> Schedule New Follow-Up
      </h1>
      <div className="bg-white border border-slate-200 rounded-3xl overflow-visible">
        <AddFollowUpWizardForm members={members} employees={employees} existingFollowups={followups || []} createFollowup={createFollowup} onClose={back} />
      </div>
    </div>
  );
}

// ── Searchable Member Select Subcomponent ──
function SearchableMemberSelect({ members, selectedMemberId, onSelect }: { members: any[]; selectedMemberId: string; onSelect: (m: any) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const selected = members.find((m: any) => (m.id === selectedMemberId || m.memberId === selectedMemberId));

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    if (!search) return members.slice(0, 30);
    const q = search.toLowerCase();
    return members.filter((m: any) => {
      const name = (m.name || m.fullName || '').toLowerCase();
      const phone = String(m.phone || '').replace(/\D/g, '');
      const id = (m.memberId || m.id || '').toLowerCase();
      return name.includes(q) || phone.includes(q) || id.includes(q);
    }).slice(0, 30);
  }, [members, search]);

  return (
    <div ref={wrapperRef} className="relative w-full">
      <div 
        onClick={() => setIsOpen(!isOpen)}
        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-base font-semibold text-slate-800 flex items-center justify-between cursor-pointer focus:border-blue-600"
      >
        <span className={selected ? 'text-slate-900 font-bold' : 'text-slate-400'}>
          {selected ? `${selected.name || 'Member'} (${selected.phone || 'No Phone'})` : 'Select a member...'}
        </span>
        <MoreVertical size={14} className="text-slate-400" />
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 shadow-2xl rounded-2xl z-50 p-2 space-y-2 max-h-60 overflow-y-auto">
          <input 
            type="text" 
            placeholder="Type name, phone or member ID..." 
            value={search} 
            onChange={e => setSearch(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-base font-semibold outline-none focus:border-blue-600"
            autoFocus
          />
          <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto custom-scrollbar">
            {filtered.map((m: any) => (
              <div 
                key={m.id || m.memberId}
                onClick={() => { onSelect(m); setIsOpen(false); }}
                className="p-2 hover:bg-blue-50 text-base font-bold text-slate-800 cursor-pointer rounded-xl flex items-center justify-between"
              >
                <span>{m.name || 'Unnamed'}</span>
                <span className="text-slate-400 text-sm font-mono">{m.phone || m.memberId}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Add Follow-up Form Subcomponent ──
const REASON_OPTIONS = [
  'Balance Follow-Up (Billing Amount)',
  'Membership Renewal',
  'Pending Balance Collection',
  'Personal Training Inquiry / Renewal',
  'Diet & Nutrition Check-in',
  'Workout Plan & Progress Review',
  'Member Attendance Follow-up',
  'General Inquiry / Callback',
  'Custom'
];

function AddFollowUpWizardForm({ 
  members, 
  employees,
  existingFollowups,
  createFollowup,
  onClose
}: {
  members: any[];
  employees: any[];
  existingFollowups: any[];
  createFollowup: (d: any) => Promise<any>; 
  onClose: () => void;
}) {
  const [selectedMember, setSelectedMember] = useState<any | null>(null);
  const [reason, setReason] = useState(REASON_OPTIONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [date, setDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 86400000);
    return getTodayInIndia(tomorrow);
  });
  const [time, setTime] = useState('10:00');
  const [priority, setPriority] = useState('Medium');
  const [assignedTo, setAssignedTo] = useState('Receptionist');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const staffOptions = useMemo(() => {
    const list = employees.map((e: any) => e.name || e.fullName).filter(Boolean);
    const combined = ['Receptionist', 'Veer Chand (manager)', 'Tanya Mehra', ...list];
    return Array.from(new Set(combined));
  }, [employees]);

  // Open follow-up already holding the selected member's number (last 10 digits).
  const duplicateFollowup = useMemo(() => {
    const digits = String(selectedMember?.phone || '').replace(/\D/g, '').slice(-10);
    if (digits.length < 10) return null;
    return existingFollowups.find((f: any) => {
      const st = String(f.status || '').toLowerCase();
      if (st === 'completed' || st === 'cancelled' || st === 'done') return false;
      return String(f.phone || f.memberPhone || '').replace(/\D/g, '').slice(-10) === digits;
    }) || null;
  }, [selectedMember, existingFollowups]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErrors({});

    const finalReason = reason === 'Custom' ? customReason.trim() : reason;
    const memberId = selectedMember?.id || selectedMember?.memberId || '';
    const memberName = selectedMember?.name || selectedMember?.fullName || 'Client';
    const phone = selectedMember?.phone || '9876543210';

    const result = followUpFormSchema.safeParse({
      memberId,
      reason: finalReason,
      date,
      time,
      priority
    });

    if (!result.success) {
      const errMap: Record<string, string> = {};
      result.error.issues.forEach((issue) => {
        const fieldName = issue.path[0] as string;
        errMap[fieldName] = issue.message;
      });
      setFormErrors(errMap);
      return;
    }

    // Same rule as enrollment: one number, one open follow-up. Completed/cancelled ones don't count.
    if (duplicateFollowup) {
      setFormErrors({ memberId: `A follow-up already exists for this number (${duplicateFollowup.reason || duplicateFollowup.title || 'open follow-up'}, ${duplicateFollowup.scheduledDate || duplicateFollowup.dueDate || ''}). Complete or reschedule it instead.` });
      toast.error('A follow-up already exists for this number');
      return;
    }

    setIsSubmitting(true);
    try {
      // Time is optional: with no time given the follow-up is set for 10:00 that day.
      const timeToUse = time || '10:00';
      const ts = new Date(`${date}T${timeToUse}:00+05:30`).getTime() || Date.now();
      const operationId = `fol_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      let followUpType = 'General';
      if (finalReason.includes('Balance') || finalReason.includes('Payment')) {
        followUpType = 'BALANCE';
      } else if (finalReason === 'Membership Renewal' || finalReason.includes('Renewal') || finalReason.includes('Membership')) {
        followUpType = 'GYM MEMBERSHIP RENEWAL';
      } else if (finalReason.includes('Personal Training') || finalReason.includes('PT')) {
        followUpType = 'PT RENEWAL';
      }

      const pendingAmt = selectedMember ? (Number(selectedMember.outstandingBalance) || Number(selectedMember.pendingAmount) || null) : null;

      const payload = {
        id: operationId,
        memberId,
        memberName,
        phone,
        priority: priority as any,
        title: finalReason,
        reason: finalReason,
        notes: `Follow-up for ${memberName}: ${finalReason}`,
        description: `Follow-up for ${memberName}: ${finalReason}`,
        lastNote: `Follow-up scheduled: ${finalReason}`,
        assignedTo,
        dueDate: date,
        scheduledDate: date,
        scheduledTime: timeToUse,
        scheduledTimestamp: ts,
        status: 'Pending' as const,
        type: followUpType,
        pendingAmount: pendingAmt,
        source: 'manual' as const,
        createdAt: new Date().toISOString(),
        history: [
          {
            id: `evt_init_${operationId}`,
            eventType: 'CREATED',
            timestamp: new Date().toISOString(),
            performedBy: 'Staff',
            note: `Follow-up scheduled: ${finalReason}`
          }
        ]
      };

      const createFn = createFollowup || followupService.create;
      await createFn(payload);

      toast.success('✓ Manual follow-up scheduled successfully');
      onClose();
    } catch (err: any) {
      toast.error('Failed to schedule follow-up: ' + (err.response?.data?.error || err.message || 'Error occurred'));
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="p-6 space-y-4 text-left">
      {/* 1. Member Selector */}
      <div>
        <label className="text-base font-bold text-slate-700 mb-1.5 block">
          Member <span className="text-blue-600">*</span>
        </label>
        <SearchableMemberSelect 
          members={members} 
          selectedMemberId={selectedMember?.id || selectedMember?.memberId || ''} 
          onSelect={(m) => { setSelectedMember(m); if (formErrors.memberId) setFormErrors(prev => ({ ...prev, memberId: '' })); }} 
        />
        {duplicateFollowup && (
          <p className="text-sm font-semibold text-red-500 mt-1 flex items-center gap-1">
            <AlertCircle size={12} /> Number already exists: a follow-up ({duplicateFollowup.reason || duplicateFollowup.title || 'open'}) is already scheduled for {duplicateFollowup.scheduledDate || duplicateFollowup.dueDate}.
          </p>
        )}
        {formErrors.memberId && (
          <p className="text-sm font-semibold text-red-500 mt-1 flex items-center gap-1">
            <AlertCircle size={12} /> {formErrors.memberId}
          </p>
        )}
      </div>

      {/* 2. Reason */}
      <div>
        <label className="text-base font-bold text-slate-700 mb-1.5 block">
          Reason <span className="text-blue-600">*</span>
        </label>
        <select 
          value={reason} 
          onChange={e => { setReason(e.target.value); if (formErrors.reason) setFormErrors(prev => ({ ...prev, reason: '' })); }} 
          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3.5 text-base font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer"
        >
          {REASON_OPTIONS.map(opt => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>

        {reason === 'Custom' && (
          <input 
            type="text" 
            placeholder="Enter custom follow-up reason..." 
            value={customReason} 
            onChange={e => { setCustomReason(e.target.value); if (formErrors.reason) setFormErrors(prev => ({ ...prev, reason: '' })); }} 
            className={`w-full mt-2 bg-slate-50 border ${formErrors.reason ? 'border-red-500' : 'border-slate-200'} rounded-xl px-4 py-2 text-base font-semibold text-slate-800 outline-none focus:border-blue-600`}
          />
        )}

        {formErrors.reason && (
          <p className="text-sm font-semibold text-red-500 mt-1 flex items-center gap-1">
            <AlertCircle size={12} /> {formErrors.reason}
          </p>
        )}
      </div>

      {/* 3. Schedule Date & Time */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-base font-bold text-slate-700 mb-1.5 block">
            Date <span className="text-blue-600">*</span>
          </label>
          <input 
            type="date" 
            value={date} 
            onChange={e => { setDate(e.target.value); if (formErrors.date) setFormErrors(prev => ({ ...prev, date: '' })); }} 
            className={`w-full bg-slate-50 border ${formErrors.date ? 'border-red-500' : 'border-slate-200'} rounded-xl px-3 py-3.5 text-base font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer`}
          />
        </div>
        <div>
          <label className="text-base font-bold text-slate-700 mb-1.5 block">
            Time <span className="text-slate-400 font-semibold">(optional)</span>
          </label>
          <input
            type="time"
            value={time}
            onChange={e => { setTime(e.target.value); if (formErrors.time) setFormErrors(prev => ({ ...prev, time: '' })); }} 
            className={`w-full bg-slate-50 border ${formErrors.time ? 'border-red-500' : 'border-slate-200'} rounded-xl px-3 py-3.5 text-base font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer`}
          />
        </div>
      </div>

      {/* 4. Priority & Assigned Staff */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-base font-bold text-slate-700 mb-1.5 block">
            Priority <span className="text-blue-600">*</span>
          </label>
          <select 
            value={priority} 
            onChange={e => setPriority(e.target.value as any)} 
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3.5 text-base font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer"
          >
            <option value="Low">Low</option>
            <option value="Medium">Medium</option>
            <option value="High">High</option>
            <option value="Urgent">Urgent</option>
          </select>
        </div>

        <div>
          <label className="text-base font-bold text-slate-700 mb-1.5 block">Assigned Staff</label>
          <select 
            value={assignedTo} 
            onChange={e => setAssignedTo(e.target.value)} 
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3.5 text-base font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer"
          >
            {staffOptions.map(staff => (
              <option key={staff} value={staff}>{staff}</option>
            ))}
          </select>
        </div>
      </div>

      {/* 5. Action Buttons */}
      <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
        <button 
          type="button" 
          onClick={onClose} 
          className="px-6 py-3 text-base font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
        >
          Cancel
        </button>
        <button 
          type="submit" 
          disabled={isSubmitting}
          className="px-7 py-3 text-base font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-all shadow-md shadow-blue-500/20 border-none cursor-pointer disabled:opacity-50"
        >
          {isSubmitting ? 'Scheduling...' : 'Schedule Follow-Up'}
        </button>
      </div>
    </form>
  );
}
