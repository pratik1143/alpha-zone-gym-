'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, UserPlus } from 'lucide-react';
import toast from '@/lib/toast';
import { enquiryService, EnquiryItem } from '@/services/enquiry.service';
import { followupService } from '@/services/followup.service';
import { getTodayInIndia, getTomorrowInIndia } from '@/lib/dateUtils';
import {
  createEnquirySchema,
  ENQUIRY_PLANS,
  ENQUIRY_SOURCES,
  cleanPhoneDigits,
} from '@/lib/validations/enquirySchemas';

const DEFAULT_STAFF_LIST = ['Veer Chand (manager)', 'Tanya Mehra', 'Ujjval Peet Kaur', 'Karan Verma', 'Dev Rana', 'Sneha Kapoor', 'Reception Desk'];

const input =
  'w-full bg-[#fdfdfd] border rounded-xl px-4 py-3.5 text-base font-semibold text-slate-800 outline-none transition-colors';
const labelCls = 'font-bold text-slate-700 block mb-1.5 text-base';

export default function NewEnquiryPage() {
  const router = useRouter();
  const todayStr = useMemo(() => getTodayInIndia(), []);

  const [enquiries, setEnquiries] = useState<EnquiryItem[]>([]);
  const [saving, setSaving] = useState(false);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [contact, setContact] = useState('');
  const [inquiryFor, setInquiryFor] = useState('');
  const [enquiryDate, setEnquiryDate] = useState(todayStr);
  const [followupDate, setFollowupDate] = useState(() => getTomorrowInIndia());
  const [followupTime, setFollowupTime] = useState('');
  const [attendedBy, setAttendedBy] = useState('');
  const [source, setSource] = useState('Walk-in');
  const [remarks, setRemarks] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Existing enquiries are needed for the duplicate-number check and the staff list.
  useEffect(() => {
    const unsubscribe = enquiryService.subscribe(
      (data) => setEnquiries(data),
      () => {}
    );
    return () => unsubscribe();
  }, []);

  const staffList = useMemo(() => {
    const fromData = enquiries.map((e) => e.assignedTo?.trim()).filter(Boolean) as string[];
    return Array.from(new Set([...DEFAULT_STAFF_LIST, ...fromData])).sort();
  }, [enquiries]);

  const goBack = () => router.push('/dashboard/enquiries');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const parsed = createEnquirySchema.safeParse({
      firstName,
      lastName,
      contact,
      altContact: '',
      email: '',
      gender: 'Male',
      address: '',
      inquiryFor,
      enquiryDate,
      followupDate,
      followupTime,
      attendedBy,
      priority: 'Warm',
      source,
      remarks,
    });

    const found: Record<string, string> = {};
    if (!parsed.success) {
      parsed.error.issues.forEach((i) => {
        const k = String(i.path[0]);
        if (!found[k]) found[k] = i.message;
      });
    }
    const clean = cleanPhoneDigits(contact);
    if (clean && enquiries.some((x) => cleanPhoneDigits(x.phone) === clean)) {
      found.contact = 'An enquiry with this mobile number already exists.';
    }
    if (Object.keys(found).length > 0 || !parsed.success) {
      setErrors(found);
      toast.error('Please resolve the highlighted errors');
      return;
    }
    setErrors({});
    setSaving(true);

    try {
      const data = parsed.data;
      const first = data.firstName.charAt(0).toUpperCase() + data.firstName.slice(1);
      const last = data.lastName ? data.lastName.charAt(0).toUpperCase() + data.lastName.slice(1) : '';
      const fullName = `${first} ${last}`.trim();
      // Time is optional: with no time given the follow-up is set for 10:00 that day.
      const timeToUse = data.followupTime || '10:00';

      const payload: Partial<EnquiryItem> = {
        name: fullName,
        firstName: first,
        lastName: last,
        phone: data.contact,
        altPhone: '',
        email: '',
        gender: data.gender,
        address: '',
        enquiryDate: data.enquiryDate || todayStr,
        nextFollowUpDate: data.followupDate,
        nextFollowUp: data.followupDate,
        followUpTime: timeToUse,
        status: 'Pending',
        assignedTo: data.attendedBy,
        priority: data.priority,
        source: data.source || 'Walk-in',
        interestedPlan: data.inquiryFor,
        duration: data.inquiryFor,
        remarks: (data.remarks || '').trim(),
        createdAt: new Date().toISOString(),
      };

      const created = await enquiryService.create(payload);
      const record = created || ({ id: payload.id || `enq_${Date.now()}`, ...payload } as EnquiryItem);

      if (data.followupDate) {
        const day = data.followupDate.trim().split('T')[0];
        const key = `ENQUIRY_FOLLOWUP_${record.id}_${day}`;
        await followupService.create({
          id: key,
          automationKey: key,
          enquiryId: record.id,
          memberId: null,
          memberName: fullName,
          phone: data.contact,
          type: 'Enquiry',
          title: `Enquiry Follow-Up: ${fullName}`,
          reason: 'New enquiry follow-up',
          description: `Initial enquiry callback for ${fullName}${data.inquiryFor ? ` (${data.inquiryFor})` : ''}`,
          notes: (data.remarks || '').trim() || `New enquiry follow-up for ${fullName}`,
          priority: 'Medium',
          dueDate: day,
          scheduledDate: day,
          scheduledTime: timeToUse,
          assignedTo: data.attendedBy || 'Reception Desk',
          status: 'Pending',
          source: 'manual',
          plan: data.inquiryFor,
        });
      }

      toast.success('✓ Enquiry lead & follow-up created successfully');
      router.push(`/dashboard/enquiries?id=${encodeURIComponent(record.id)}`);
    } catch (err: any) {
      toast.error('Unable to create enquiry: ' + (err?.message || 'Please try again.'));
      setSaving(false);
    }
  };

  const border = (key: string) => (errors[key] ? 'border-rose-400 bg-rose-50/20' : 'border-slate-200 focus:border-[#0b5cbe]');
  const err = (key: string) =>
    errors[key] ? (
      <p className="text-sm text-rose-600 font-bold mt-1 flex items-center gap-1">
        <AlertCircle size={14} className="shrink-0" /> <span>{errors[key]}</span>
      </p>
    ) : null;

  return (
    <div className="max-w-3xl mx-auto pb-10 space-y-5">
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-2 text-base font-bold text-slate-600 hover:text-slate-900 cursor-pointer bg-transparent border-none p-0"
      >
        <ArrowLeft size={18} /> Back to enquiries
      </button>

      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-[#0b5cbe] shrink-0">
          <UserPlus size={24} />
        </div>
        <div>
          <h1 className="text-2xl font-black text-slate-900 leading-tight">New Enquiry Lead</h1>
          <p className="text-base text-slate-500 font-medium">Create and schedule a new enquiry follow-up.</p>
        </div>
      </div>

      <form onSubmit={submit} className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className={labelCls}>First Name <span className="text-rose-500">*</span></label>
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="e.g. Rahul" className={`${input} ${border('firstName')}`} />
            {err('firstName')}
          </div>
          <div>
            <label className={labelCls}>Last Name</label>
            <input value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="e.g. Sharma" className={`${input} ${border('lastName')}`} />
            {err('lastName')}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className={labelCls}>Mobile Number <span className="text-rose-500">*</span></label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={contact}
              onChange={(e) => setContact(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="9876543210"
              className={`${input} ${border('contact')}`}
            />
            {err('contact')}
          </div>
          <div>
            <label className={labelCls}>Interested Plan <span className="text-rose-500">*</span></label>
            <select value={inquiryFor} onChange={(e) => setInquiryFor(e.target.value)} className={`${input} ${border('inquiryFor')} cursor-pointer`}>
              <option value="">Select Plan...</option>
              {ENQUIRY_PLANS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            {err('inquiryFor')}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className={labelCls}>Enquiry Date <span className="text-rose-500">*</span></label>
            <input type="date" value={enquiryDate} onChange={(e) => setEnquiryDate(e.target.value)} className={`${input} ${border('enquiryDate')}`} />
            {err('enquiryDate')}
          </div>
          <div>
            <label className={labelCls}>Follow-up Date <span className="text-rose-500">*</span></label>
            <input type="date" value={followupDate} onChange={(e) => setFollowupDate(e.target.value)} className={`${input} ${border('followupDate')}`} />
            {err('followupDate')}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className={labelCls}>Follow-up Time <span className="text-slate-400 font-semibold">(optional)</span></label>
            <input type="time" value={followupTime} onChange={(e) => setFollowupTime(e.target.value)} className={`${input} ${border('followupTime')}`} />
          </div>
          <div>
            <label className={labelCls}>Representative <span className="text-rose-500">*</span></label>
            <select value={attendedBy} onChange={(e) => setAttendedBy(e.target.value)} className={`${input} ${border('attendedBy')} cursor-pointer`}>
              <option value="">Select Representative...</option>
              {staffList.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            {err('attendedBy')}
          </div>
        </div>

        <div>
          <label className={labelCls}>Source</label>
          <select value={source} onChange={(e) => setSource(e.target.value)} className={`${input} ${border('source')} cursor-pointer`}>
            {ENQUIRY_SOURCES.filter((s) => s !== 'Excel Import' && s !== 'Phone Inquiry').map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        <div>
          <div className="flex justify-between items-center mb-1.5">
            <label className="font-bold text-slate-700 text-base">Remarks</label>
            <span className="text-sm font-mono font-bold text-slate-400">{remarks.length} / 500</span>
          </div>
          <textarea
            rows={4}
            maxLength={500}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Enter notes about client inquiry..."
            className={`${input} ${border('remarks')} resize-none font-medium`}
          />
          {err('remarks')}
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
          <button type="button" onClick={goBack} disabled={saving} className="px-6 py-3 rounded-xl border border-slate-200 text-base font-bold text-slate-700 bg-white hover:bg-slate-50 cursor-pointer disabled:opacity-50">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-7 py-3 rounded-xl bg-[#0b5cbe] hover:bg-blue-700 text-white text-base font-extrabold cursor-pointer border-none disabled:opacity-60">
            {saving ? 'Creating...' : 'Create Enquiry'}
          </button>
        </div>
      </form>
    </div>
  );
}
