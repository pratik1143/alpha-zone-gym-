'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, User, 
  ArrowRight, ArrowLeft, 
  Fingerprint, 
  ChevronRight, AlertCircle, Upload, Camera, Trash2, RefreshCw, AlertTriangle, Check
} from 'lucide-react';
import toast from '@/lib/toast';
import { useGymStore } from '@/store';
import { useRouter } from 'next/navigation';
import API from '@/services/api';
import { shrinkPhoto } from '@/lib/avatar';
import { db } from '@/lib/firebase';
import { collection, query, onSnapshot } from 'firebase/firestore';
import { z } from 'zod';
import { getActiveTrainers } from '@/services/staff.service';

interface AddMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialBiometricId?: string;
  biometricAlreadyOnDevice?: boolean;
  fingerprintDeviceId?: string;
  /** Details already known (e.g. from an enquiry) to fill the form with. */
  prefill?: { name?: string; phone?: string; email?: string; gender?: string; address?: string; age?: string | number; dob?: string };
  /** Called with the new member's id once the member is saved, before moving on to billing. */
  onCreated?: (memberId: string) => void | Promise<void>;
}

// ─── ZOD SCHEMAS ───

const step1Schema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(80, 'Full name is too long'),
  mobile: z
    .string()
    .trim()
    .regex(/^(\+91[\s-]?)?[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  email: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: 'Enter a valid email address',
    }),
  gender: z.enum(['Male', 'Female', 'Other']).default('Male'),
});

const step2Schema = z.object({
  dob: z
    .string()
    .optional()
    .refine((val) => {
      if (!val) return true;
      const d = new Date(val);
      return !isNaN(d.getTime()) && d <= new Date();
    }, { message: 'Date of birth cannot be in the future' }),
  weight: z
    .string()
    .optional()
    .refine((val) => {
      if (!val) return true;
      const num = parseFloat(val);
      return !isNaN(num) && num > 0;
    }, { message: 'Weight must be greater than 0' }),
  height: z
    .string()
    .optional()
    .refine((val) => {
      if (!val) return true;
      const num = parseFloat(val);
      return !isNaN(num) && num > 0;
    }, { message: 'Height must be greater than 0' }),
  emergencyContact: z
    .string()
    .optional()
    .refine((val) => {
      if (!val) return true;
      return /^[0-9+\s-]{10,15}$/.test(val);
    }, { message: 'Enter a valid 10-15 digit phone number' }),
  maritalStatus: z.string().optional(),
  anniversaryDate: z.string().optional(),
}).refine((data) => {
  if (data.maritalStatus === 'married') {
    return !!data.anniversaryDate && data.anniversaryDate.trim().length > 0;
  }
  return true;
}, {
  message: 'Anniversary Date is required when Married',
  path: ['anniversaryDate'],
});

const MAX_PHOTO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export default function AddMemberModal(props: AddMemberModalProps) {
  // The form exists only while open, so every new member starts blank. When it
  // stayed mounted, the last member's details and bill came back on reopening.
  return props.isOpen ? <AddMemberForm {...props} /> : null;
}

function AddMemberForm({ isOpen, onClose, initialBiometricId = '', biometricAlreadyOnDevice = false, fingerprintDeviceId = '', prefill, onCreated }: AddMemberModalProps) {
  const { addMember, members, fetchNextBiometricId } = useGymStore();

  const router = useRouter();
  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  // Field Errors State
  const [step1Errors, setStep1Errors] = useState<Record<string, string>>({});
  const [step2Errors, setStep2Errors] = useState<Record<string, string>>({});
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Step 1: Basic Bio Information (NO payment/billing fields here!)
  const [fullName, setFullName] = useState(prefill?.name || '');
  const [mobile, setMobile] = useState(String(prefill?.phone || '').replace(/\D/g, '').slice(-10));
  const [email, setEmail] = useState(prefill?.email || '');
  const [gender, setGender] = useState(['Male', 'Female', 'Other'].includes(prefill?.gender || '') ? (prefill!.gender as string) : 'Male');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);

  // Live Camera Capture Modal State
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Canonical Active Trainers Query for Personal Trainer Selection
  const [trainersList, setTrainersList] = useState<any[]>([]);
  const [selectedTrainerId, setSelectedTrainerId] = useState('');

  useEffect(() => {
    if (!isOpen) return;

    const fetchActiveTrainers = async () => {
      try {
        const activeTrns = await getActiveTrainers();
        setTrainersList(activeTrns);
      } catch (err) {
        console.warn("Failed to fetch active trainers via service:", err);
      }
    };

    fetchActiveTrainers();

    const qEmp = query(collection(db, 'employees'));
    const unsub = onSnapshot(qEmp, async () => {
      try {
        const activeTrns = await getActiveTrainers();
        setTrainersList(activeTrns);
      } catch (err) {
        console.warn("Realtime active trainers sync notice:", err);
      }
    }, (err) => {
      console.warn("Employees query listener notice in AddMemberModal:", err);
    });

    return () => unsub();
  }, [isOpen]);

  const selectedTrainerObj = useMemo(() => {
    if (!selectedTrainerId) return null;
    return trainersList.find(t => [t.employeeId, t.id].some((key: any) => key && String(key) === selectedTrainerId)) || null;
  }, [selectedTrainerId, trainersList]);

  // Step 2: Personal & Health Details
  const [age, setAge] = useState(prefill?.age ? String(prefill.age) : '');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [dob, setDob] = useState(prefill?.dob || '');
  const [maritalStatus, setMaritalStatus] = useState<'single' | 'married'>('single');
  const [anniversaryDate, setAnniversaryDate] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [occupation, setOccupation] = useState('');
  const [address, setAddress] = useState(prefill?.address || '');

  // Step 3: Biometric Fingerprint Enrollment
  const [biometricId, setBiometricId] = useState('');
  const [isRefreshingBiometricId, setIsRefreshingBiometricId] = useState(false);
  const [enrollStatus, setEnrollStatus] = useState<'idle' | 'enrolling' | 'success' | 'failed'>('idle');
  const [enrollMsg, setEnrollMsg] = useState('');

  // Lock body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Turns the camera off if the form is closed while it is running.
  useEffect(() => () => cameraStream?.getTracks().forEach((track) => track.stop()), [cameraStream]);

  // Auto-generate permanent sequential Biometric ID
  useEffect(() => {
    let active = true;
    if (isOpen) {
      if (/^\d{1,5}$/.test(initialBiometricId) && Number(initialBiometricId) > 0) {
        setBiometricId(initialBiometricId);
      } else {
        fetchNextBiometricId().then((nextId) => {
          if (active && nextId) setBiometricId(nextId);
        }).catch(() => {});
      }
    }
    return () => { active = false; };
  }, [isOpen, fetchNextBiometricId, initialBiometricId]);

  // Check duplicate phone
  const duplicateMember = useMemo(() => {
    if (!mobile || mobile.trim().length < 10) return null;
    const rawDigits = mobile.replace(/\D/g, '').slice(-10);
    return members.find((m: any) => {
      const mDigits = String(m.phone || '').replace(/\D/g, '').slice(-10);
      return mDigits === rawDigits;
    });
  }, [mobile, members]);

  // Photo File Upload Handler
  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setPhotoError(null);
    const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      setPhotoError('Only JPG, PNG, and WEBP formats are allowed.');
      return;
    }
    if (file.size > MAX_PHOTO_SIZE_BYTES) {
      setPhotoError('File size must be less than 5 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      shrinkPhoto(reader.result as string).then(setPhotoPreview);
    };
    reader.readAsDataURL(file);
  };

  // Webcam Camera Stream Handlers
  const startCameraCapture = async () => {
    setCameraError(null);
    setIsCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false
      });
      setCameraStream(stream);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err: any) {
      setCameraError('Camera access denied or unavailable. Please upload a photo instead.');
    }
  };

  const stopCameraCapture = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
      setCameraStream(null);
    }
    setIsCameraOpen(false);
  };

  const takeSnapshot = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const size = Math.min(video.videoWidth, video.videoHeight) || 400;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const startX = (video.videoWidth - size) / 2;
      const startY = (video.videoHeight - size) / 2;
      ctx.drawImage(video, startX, startY, size, size, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      shrinkPhoto(dataUrl).then(setPhotoPreview);
      setPhotoError(null);
      stopCameraCapture();
      toast.success('Photo captured successfully!');
    }
  };

  // Step 1 Validation Trigger
  const validateStep1 = () => {
    const parseRes = step1Schema.safeParse({
      fullName,
      gender: gender as any,
      mobile,
      email: email || undefined,
    });

    if (!parseRes.success) {
      const errors: Record<string, string> = {};
      parseRes.error.issues.forEach((err) => {
        if (err.path[0]) {
          errors[err.path[0].toString()] = err.message;
        }
      });
      setStep1Errors(errors);
      return false;
    }

    setStep1Errors({});
    return true;
  };

  // Step 2 Validation Trigger
  const validateStep2 = () => {
    const parseRes = step2Schema.safeParse({
      dob: dob || undefined,
      weight: weight || undefined,
      height: height || undefined,
      emergencyContact: emergencyContact || undefined,
      maritalStatus,
      anniversaryDate: anniversaryDate || undefined,
    });

    if (!parseRes.success) {
      const errors: Record<string, string> = {};
      parseRes.error.issues.forEach((err) => {
        if (err.path[0]) {
          errors[err.path[0].toString()] = err.message;
        }
      });
      setStep2Errors(errors);
      return false;
    }

    setStep2Errors({});
    return true;
  };

  // Biometric Enrollment Trigger
  // The terminal can only enroll a saved member, so remember the choice and
  // start the scan right after the member is created.
  const enrollSavedMember = async (memberId: string, memberName: string) => {
    const id = `enroll-${memberId}`;
    toast.loading(`Ask ${memberName} to scan the same finger 3 times on the machine...`, { id });
    try {
      const res = await API.post('/devices/biometric/enroll-fingerprint', { memberId }, { timeout: 330000 });
      if (!res.data?.success) throw new Error(res.data?.error);
      toast.success(`Fingerprint enrolled for ${memberName}.`, { id });
    } catch (error: any) {
      toast.error(error?.response?.data?.error || error?.message || 'Enrollment failed. Retry from Gate Control.', { id });
    }
  };

  const validateBiometricId = () => {
    const value = biometricId.trim();
    if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
      toast.error('Biometric ID must be a number from 1 to 65535.');
      return false;
    }
    const duplicate = members.find((m: any) => {
      const ids = [m.biometricId, m.deviceUserId].filter(Boolean).map((id: any) => Number(id));
      return ids.includes(Number(value));
    });
    if (duplicate) {
      toast.error(`Biometric ID ${value} is already linked to ${duplicate.name || 'another member'}.`);
      return false;
    }
    return true;
  };

  const handleUseNextBiometricId = async () => {
    setIsRefreshingBiometricId(true);
    try {
      const nextId = await fetchNextBiometricId();
      if (nextId) {
        setBiometricId(String(nextId));
        setEnrollStatus('idle');
        setEnrollMsg('');
      } else {
        toast.error('Could not load the next available biometric ID. Check the server connection.');
      }
    } catch {
      toast.error('Could not load the next available biometric ID. Check the server connection.');
    } finally {
      setIsRefreshingBiometricId(false);
    }
  };

  // Next Step Action
  const handleNextStep = () => {
    if (step === 1) {
      if (!validateStep1()) {
        toast.error('Please complete required demographic details');
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!validateStep2()) {
        toast.error('Please fix the validation errors on Step 2');
        return;
      }
      setStep(3);
    }
  };

  // Saves the member, then opens the same New Bill page that every other bill uses.
  const handleSubmitFinal = async (enrollFinger: boolean) => {
    if (isSubmitting) return;
    if (!validateBiometricId()) {
      setStep(3);
      return;
    }
    setIsSubmitting(true);
    setBackendError(null);

    try {
      const cleanMobile = mobile.replace(/\D/g, '');
      const normalizedPhone = cleanMobile.length === 12 && cleanMobile.startsWith('91') 
        ? cleanMobile.slice(2) 
        : cleanMobile.slice(-10);
      const normalizedEmail = (email || `${normalizedPhone}@alphagym.com`).toLowerCase().trim();
      const trnName = selectedTrainerObj?.name || (selectedTrainerId ? 'Assigned Trainer' : 'Unassigned');

      const resData: any = await addMember({
        billLater: true,
        name: fullName.trim(),
        phone: normalizedPhone,
        email: normalizedEmail,
        photo: photoPreview || '',
        biometricId: biometricId,
        deviceUserId: biometricId,
        fingerprintDeviceId: biometricAlreadyOnDevice ? (fingerprintDeviceId || 'dev_k90_main') : null,
        trainerId: selectedTrainerId || 'null',
        trainer: trnName,
        trainerName: trnName,
        gender,
        isRealTimeToday: true,
        age, height, weight, dob, maritalStatus,
        anniversaryDate: maritalStatus === 'married' ? anniversaryDate : null,
        emergencyContact, occupation, address
      } as any);

      const createdId = resData?.member?.id || resData?.id;
      if (enrollFinger && !biometricAlreadyOnDevice && createdId) {
        void enrollSavedMember(createdId, resData?.member?.name || resData?.name || 'the member');
      }
      if (onCreated && createdId) {
        try { await onCreated(String(createdId)); } catch (e) { console.warn('onCreated failed:', e); }
      }
      onClose();

      // A server that has not updated yet makes its own bill; a second one must not be made.
      if (resData?.invoice) {
        toast.info(`${fullName.trim()} added. A bill was made with it, check it on the member profile.`);
        return;
      }
      toast.success(`${fullName.trim()} added. Now make the bill.`);
      const query = new URLSearchParams({ mode: 'new', id: String(createdId) });
      if (selectedTrainerObj) {
        query.set('trainer', String(selectedTrainerObj.employeeId || selectedTrainerObj.id || ''));
        query.set('trainerName', String(selectedTrainerObj.name || ''));
      }
      if (window.location.pathname.startsWith('/desk')) query.set('from', 'desk');
      router.push(`/dashboard/billing/create?${query}`);
    } catch (err: any) {
      console.error('Member creation failed:', err);
      const message = err?.response?.data?.error || err?.message || 'Failed to create member record. Please try again.';
      setBackendError(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAttemptClose = () => {
    if (fullName || mobile || email || photoPreview) {
      setShowDiscardConfirm(true);
    } else {
      onClose();
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const totalStepCount = 3;

  return createPortal((
    <AnimatePresence>
      <div className="fixed inset-0 z-[10000] flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-950/45 p-3 sm:p-5">
        
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-slate-900/60 backdrop-blur-xs"
          onClick={handleAttemptClose}
        />

        {/* Modal Window — Max 1050px, Max 90vh */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 15 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          className="w-full max-w-6xl bg-white text-slate-900 rounded-[28px] shadow-2xl border border-slate-200 relative overflow-hidden flex flex-col h-[90dvh] max-h-[900px] min-h-0 z-10 font-sans text-left"
        >
          {/* Header Bar */}
          <div className="px-6 sm:px-8 py-4 sm:py-5 bg-gradient-to-r from-blue-600 via-blue-700 to-indigo-800 text-white flex justify-between items-center shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-white/20 border border-white/30 flex items-center justify-center text-white shadow-inner shrink-0">
                <User size={20} />
              </div>
              <div>
                <h2 className="text-lg sm:text-xl font-black tracking-tight text-white leading-tight">New Member Onboarding</h2>
                <p className="text-xs text-blue-100 font-medium">Create a complete member profile, membership and biometric record.</p>
              </div>
            </div>

            <button 
              onClick={handleAttemptClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all flex items-center justify-center border-none cursor-pointer shrink-0"
              title="Close Onboarding"
            >
              <X size={18} />
            </button>
          </div>

          {/* Modern Step Progress Header */}
          <div className="px-6 sm:px-8 py-3.5 bg-slate-50 border-b border-slate-200 shrink-0 select-none">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-blue-600">
                Step {step} of {totalStepCount}
              </span>
              <span className="text-[11px] font-bold text-slate-500">
                {step === 1 && 'Profile'}
                {step === 2 && 'Health & Personal'}
                {step === 3 && 'Biometrics'}
              </span>
            </div>

            <div className="flex items-center justify-between relative max-w-3xl mx-auto pt-1">
              <div className="absolute left-0 top-1/2 -translate-y-1/2 w-full h-1 bg-slate-200 rounded-full z-0 overflow-hidden">
                <motion.div 
                  className="h-full bg-blue-600" 
                  initial={{ width: 0 }}
                  animate={{ width: `${((step - 1) / (totalStepCount - 1)) * 100}%` }}
                  transition={{ duration: 0.4 }}
                />
              </div>

              {[
                { s: 1, l: 'Profile' },
                { s: 2, l: 'Health & Personal' },
                { s: 3, l: 'Biometrics' }
              ].map((st) => {
                const isPassed = step > st.s;
                const isCurrent = step === st.s;

                return (
                  <div key={st.s} className="relative z-10 flex flex-col items-center">
                    <div 
                      className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-xs font-black transition-all ${
                        isPassed 
                          ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30' 
                          : isCurrent 
                          ? 'bg-blue-600 text-white ring-4 ring-blue-100 shadow-md'
                          : 'bg-white border-2 border-slate-300 text-slate-400'
                      }`}
                    >
                      {isPassed ? <Check size={14} strokeWidth={3} /> : st.s}
                    </div>
                    <span className={`text-[9px] font-black tracking-wider uppercase mt-1 hidden sm:block ${
                      isCurrent ? 'text-blue-700 font-extrabold' : isPassed ? 'text-slate-700 font-bold' : 'text-slate-400'
                    }`}>
                      {st.l}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Scrollable Form Body */}
          <div className="flex-1 overflow-y-auto p-6 sm:p-8">
            
            {/* ── STEP 1: Profile Photo & Demographic Bio Info ONLY ── */}
            {step === 1 && (
              <motion.div 
                initial={{ opacity: 0, x: 15 }} 
                animate={{ opacity: 1, x: 0 }} 
                exit={{ opacity: 0, x: -15 }}
                className="max-w-4xl mx-auto space-y-6"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8 items-start">
                  
                  {/* ── LEFT COLUMN: UNIFIED PROFILE PHOTO SYSTEM ── */}
                  <div className="md:col-span-1 bg-slate-50 p-6 rounded-3xl border border-slate-200/80 flex flex-col items-center text-center space-y-4 shadow-xs">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Profile Photo</span>

                    {/* Single Avatar Circle */}
                    <div className="w-32 h-32 rounded-full bg-white border-4 border-slate-200 shadow-md overflow-hidden flex flex-col items-center justify-center relative group shrink-0">
                      {photoPreview ? (
                        <img 
                          src={photoPreview} 
                          alt="Member preview" 
                          className="w-full h-full object-cover" 
                        />
                      ) : (
                        <div className="flex flex-col items-center text-slate-300">
                          <User size={52} strokeWidth={1.5} />
                          <span className="text-[10px] font-bold text-slate-400 mt-1">No Photo</span>
                        </div>
                      )}
                    </div>

                    <input 
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePhotoFileChange}
                      className="hidden"
                      id="member-photo-file-input"
                    />

                    {/* Unified Actions: Upload / Camera */}
                    <div className="w-full space-y-2">
                      {!photoPreview ? (
                        <div className="grid grid-cols-2 gap-2 w-full">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs border-none cursor-pointer"
                          >
                            <Upload size={14} /> Upload
                          </button>
                          <button
                            type="button"
                            onClick={startCameraCapture}
                            className="py-2.5 px-3 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 border-none cursor-pointer"
                          >
                            <Camera size={14} /> Camera
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-2 w-full">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="flex-1 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold transition-all border-none cursor-pointer flex items-center justify-center gap-1"
                          >
                            <RefreshCw size={12} /> Change Photo
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPhotoPreview(null);
                              setPhotoError(null);
                            }}
                            className="px-3 py-2 bg-red-50 text-red-600 hover:bg-red-100 rounded-xl text-xs font-bold transition-all border-none cursor-pointer"
                            title="Remove Photo"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      )}
                    </div>

                    <p className="text-[10px] font-bold text-slate-400 leading-tight">
                      JPG / PNG / WEBP • Max 5 MB
                    </p>

                    {photoError && (
                      <p className="text-[10px] font-bold text-red-500 mt-1 flex items-center justify-center gap-1 bg-red-50 p-2 rounded-xl border border-red-200 w-full">
                        <AlertCircle size={12} /> {photoError}
                      </p>
                    )}
                  </div>

                  {/* ── RIGHT COLUMN: DEMOGRAPHIC / PERSONAL BIO DATA ── */}
                  <div className="md:col-span-2 space-y-4">
                    <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200/80 mb-2">
                      <h4 className="text-xs font-black uppercase text-slate-700 tracking-wider">Demographic Profile Information</h4>
                      <p className="text-[11px] text-slate-500 font-medium mt-0.5">Basic member bio details. The bill is made on the New Bill page after saving.</p>
                    </div>

                    {/* Full Name & Gender */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Full Name *</label>
                        <input 
                          type="text" 
                          value={fullName} 
                          onChange={(e) => {
                            setFullName(e.target.value);
                            if (step1Errors.fullName) setStep1Errors(prev => ({ ...prev, fullName: '' }));
                          }}
                          placeholder="e.g. Rahul Sharma"
                          className={`w-full h-11 bg-slate-50 border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all ${
                            step1Errors.fullName ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600 focus:bg-white'
                          }`}
                        />
                        {step1Errors.fullName && (
                          <p className="text-[10px] font-bold text-red-500 mt-1 flex items-center gap-1">
                            <AlertCircle size={11} /> {step1Errors.fullName}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Gender *</label>
                        <div className="flex h-11 bg-slate-100/80 border border-slate-300 rounded-xl p-1 gap-1">
                          {(['Male', 'Female', 'Other'] as const).map((g) => (
                            <button
                              key={g}
                              type="button"
                              onClick={() => setGender(g)}
                              className={`flex-1 rounded-lg text-xs font-black transition-all border-none cursor-pointer ${
                                gender === g
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'bg-transparent text-slate-600 hover:bg-slate-200/60'
                              }`}
                            >
                              {g}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Mobile Number & Email */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Mobile Number *</label>
                        <div className="relative flex items-center">
                          <span className="absolute left-3 font-mono font-black text-xs text-slate-500 border-r border-slate-300 pr-2 pointer-events-none">
                            +91
                          </span>
                          <input 
                            type="tel" 
                            value={mobile} 
                            onChange={(e) => {
                              const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                              setMobile(val);
                              if (step1Errors.mobile) setStep1Errors(prev => ({ ...prev, mobile: '' }));
                            }}
                            placeholder="9876543210"
                            className={`w-full h-11 pl-14 bg-slate-50 border rounded-xl pr-3 text-xs font-mono font-black text-slate-900 focus:outline-none transition-all ${
                              step1Errors.mobile ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600 focus:bg-white'
                            }`}
                          />
                        </div>
                        {step1Errors.mobile ? (
                          <p className="text-[10px] font-bold text-red-500 mt-1 flex items-center gap-1">
                            <AlertCircle size={11} /> {step1Errors.mobile}
                          </p>
                        ) : (
                          <span className="text-[9px] font-bold text-slate-400 mt-1 block">10 digits required</span>
                        )}

                        {duplicateMember && (
                          <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-[10px] font-bold flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1">
                              <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                              <span>Member already exists with this phone!</span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Email Address */}
                      <div>
                        <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Email Address (Optional)</label>
                        <input 
                          type="email" 
                          value={email} 
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (step1Errors.email) setStep1Errors(prev => ({ ...prev, email: '' }));
                          }}
                          placeholder="rahul@example.com"
                          className={`w-full h-11 bg-slate-50 border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all ${
                            step1Errors.email ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600 focus:bg-white'
                          }`}
                        />
                        {step1Errors.email && (
                          <p className="text-[10px] font-bold text-red-500 mt-1 flex items-center gap-1">
                            <AlertCircle size={11} /> {step1Errors.email}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Optional Personal Trainer Selection */}
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Personal Trainer (Optional)</label>
                      <select 
                        value={selectedTrainerId} 
                        onChange={(e) => setSelectedTrainerId(e.target.value)}
                        className="w-full h-11 bg-slate-50 border border-slate-300 rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white transition-all cursor-pointer"
                      >
                        <option value="">No Personal Trainer Assigned</option>
                        {trainersList.map((t: any) => (
                          <option key={t.employeeId || t.id} value={t.employeeId || t.id}>
                            {t.name} ({t.employeeId || (t.biometricId ? `#${t.biometricId}` : 'EMP-TRN')}) — {t.specialization || t.role || 'Trainer'}
                          </option>
                        ))}
                      </select>
                    </div>

                  </div>
                </div>
              </motion.div>
            )}

            {/* ── STEP 2: Health & Personal Details ── */}
            {step === 2 && (
              <motion.div 
                initial={{ opacity: 0, x: 15 }} 
                animate={{ opacity: 1, x: 0 }} 
                exit={{ opacity: 0, x: -15 }}
                className="max-w-2xl mx-auto space-y-6"
              >
                <div className="text-center mb-4">
                  <span className="px-3 py-1 bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-extrabold uppercase tracking-widest rounded-full inline-block mb-1">
                    Personal & Physical Parameters
                  </span>
                  <h3 className="text-xl font-black text-slate-900 tracking-tight">Personal & Physical Health Details</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Fill physical metrics for workout & diet customization, or proceed to next step</p>
                </div>

                {/* Section 1: Personal Information */}
                <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-4">
                  <h4 className="text-xs font-black uppercase text-slate-700 tracking-wider">Personal Information</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Gender</label>
                      <select 
                        value={gender} 
                        onChange={(e) => setGender(e.target.value)}
                        className="w-full h-11 bg-white border border-slate-300 rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-600 transition-all cursor-pointer"
                      >
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Date of Birth</label>
                      <input 
                        type="date" 
                        value={dob} 
                        onChange={(e) => {
                          setDob(e.target.value);
                          if (step2Errors.dob) setStep2Errors(prev => ({ ...prev, dob: '' }));
                        }}
                        className={`w-full h-11 bg-white border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all cursor-pointer ${
                          step2Errors.dob ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600'
                        }`}
                      />
                      {step2Errors.dob && (
                        <p className="text-[10px] font-bold text-red-500 mt-1 flex items-center gap-1">
                          <AlertCircle size={11} /> {step2Errors.dob}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Occupation</label>
                      <input 
                        type="text" 
                        value={occupation} 
                        onChange={(e) => setOccupation(e.target.value)}
                        placeholder="e.g. Software Engineer, Doctor"
                        className="w-full h-11 bg-white border border-slate-300 rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-600 transition-all"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Marital Status</label>
                      <select 
                        value={maritalStatus} 
                        onChange={(e) => setMaritalStatus(e.target.value as any)}
                        className="w-full h-11 bg-white border border-slate-300 rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-600 transition-all cursor-pointer"
                      >
                        <option value="single">Single</option>
                        <option value="married">Married</option>
                      </select>
                    </div>
                  </div>

                  {maritalStatus === 'married' && (
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Anniversary Date *</label>
                      <input 
                        type="date"
                        value={anniversaryDate}
                        onChange={(e) => {
                          setAnniversaryDate(e.target.value);
                          if (step2Errors.anniversaryDate) setStep2Errors(prev => ({ ...prev, anniversaryDate: '' }));
                        }}
                        className={`w-full h-11 bg-white border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all cursor-pointer ${
                          step2Errors.anniversaryDate ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600'
                        }`}
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Residential Address</label>
                    <input 
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street, City, Pin code"
                      className="w-full h-11 bg-white border border-slate-300 rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-600 transition-all"
                    />
                  </div>
                </div>

                {/* Section 2: Physical Parameters */}
                <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-4">
                  <h4 className="text-xs font-black uppercase text-slate-700 tracking-wider">Physical & Health Parameters</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Body Weight (kg)</label>
                      <input 
                        type="number" 
                        value={weight} 
                        onChange={(e) => {
                          setWeight(e.target.value);
                          if (step2Errors.weight) setStep2Errors(prev => ({ ...prev, weight: '' }));
                        }}
                        placeholder="72"
                        className={`w-full h-11 bg-white border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all ${
                          step2Errors.weight ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600'
                        }`}
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Height (cm)</label>
                      <input 
                        type="number" 
                        value={height} 
                        onChange={(e) => {
                          setHeight(e.target.value);
                          if (step2Errors.height) setStep2Errors(prev => ({ ...prev, height: '' }));
                        }}
                        placeholder="175"
                        className={`w-full h-11 bg-white border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all ${
                          step2Errors.height ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600'
                        }`}
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">Emergency Phone</label>
                      <input 
                        type="tel" 
                        value={emergencyContact} 
                        onChange={(e) => {
                          setEmergencyContact(e.target.value);
                          if (step2Errors.emergencyContact) setStep2Errors(prev => ({ ...prev, emergencyContact: '' }));
                        }}
                        placeholder="9876543210"
                        className={`w-full h-11 bg-white border rounded-xl px-4 text-xs font-bold text-slate-900 focus:outline-none transition-all ${
                          step2Errors.emergencyContact ? 'border-red-500 bg-red-50/20' : 'border-slate-300 focus:border-blue-600'
                        }`}
                      />
                    </div>
                  </div>
                </div>

              </motion.div>
            )}

            {/* ── STEP 3: Biometric Fingerprint Enrollment ── */}
            {step === 3 && (
              <motion.div 
                initial={{ opacity: 0, x: 15 }} 
                animate={{ opacity: 1, x: 0 }} 
                exit={{ opacity: 0, x: -15 }}
                className="max-w-xl mx-auto space-y-6 text-center"
              >
                <div className="w-16 h-16 rounded-full bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center mx-auto shadow-md">
                  <Fingerprint size={32} />
                </div>

                <div>
                  <span className="px-3 py-1 bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-extrabold uppercase tracking-widest rounded-full inline-block mb-1">
                    ESSL Hardware Integration
                  </span>
                  <h3 className="text-xl font-black text-slate-900 tracking-tight">Biometric Gate ID Enrollment</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {biometricAlreadyOnDevice
                      ? `Biometric ID #${biometricId} was read from the EasyBio terminal. Saving this member will link the existing device user; no second fingerprint scan is needed.`
                      : 'Assign a unique numeric Biometric User ID for physical ESSL K90 Pro / Access Control Gate scanners'}
                  </p>
                </div>

                <div className="bg-slate-50 p-6 rounded-3xl border border-slate-200/80 space-y-4">
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <label htmlFor="new-member-biometric-id" className="text-xs font-black uppercase tracking-wider text-slate-500">Biometric User ID:</label>
                    <input
                      id="new-member-biometric-id"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={5}
                      value={biometricId}
                      readOnly={biometricAlreadyOnDevice}
                      onChange={(event) => {
                        const nextValue = event.target.value.replace(/\D/g, '').slice(0, 5);
                        setBiometricId(nextValue);
                        setEnrollStatus('idle');
                        setEnrollMsg('');
                      }}
                      aria-label="Biometric user ID"
                      className={`w-36 h-11 border rounded-xl text-center font-mono text-base font-black text-blue-700 shadow-xs ${biometricAlreadyOnDevice ? 'bg-slate-100 border-slate-300 cursor-not-allowed' : 'bg-white border-blue-300 focus:outline-none focus:ring-4 focus:ring-blue-100'}`}
                    />
                    {!biometricAlreadyOnDevice && (
                      <button
                        type="button"
                        onClick={handleUseNextBiometricId}
                        disabled={isRefreshingBiometricId}
                        className="h-10 px-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 text-xs font-bold inline-flex items-center gap-2 hover:bg-blue-100 disabled:opacity-60"
                      >
                        <RefreshCw size={14} className={isRefreshingBiometricId ? 'animate-spin' : ''} />
                        {isRefreshingBiometricId ? 'Loading…' : 'Next available'}
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-500 font-medium max-w-md mx-auto">
                    {biometricAlreadyOnDevice ? 'Existing terminal ID ' : 'Choose a unique ID or keep the suggested sequence number. '}<strong className="text-blue-700 font-bold">#{biometricId || '—'}</strong>{biometricAlreadyOnDevice ? ' will stay mapped to this member.' : '. IDs must be 1–65535 and cannot already belong to a member, employee, or device user.'}
                  </p>

                  <div className="pt-2 flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleSubmitFinal(!biometricAlreadyOnDevice)}
                      disabled={isSubmitting || enrollStatus === 'enrolling'}
                      className="px-5 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs font-black transition-all shadow-md border-none cursor-pointer inline-flex items-center gap-2 disabled:opacity-60"
                    >
                      <Fingerprint size={16} />
                      <span>{isSubmitting ? 'SAVING...' : biometricAlreadyOnDevice ? 'LINK ID & MAKE BILL' : 'ENROLL FINGER & MAKE BILL'}</span>
                    </button>

                    {!biometricAlreadyOnDevice && <button
                      type="button"
                      onClick={() => handleSubmitFinal(false)}
                      disabled={isSubmitting}
                      className="px-5 py-3 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-2xl text-xs font-black transition-all border-none cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <span>SKIP FINGER, MAKE BILL</span>
                      <ChevronRight size={14} />
                    </button>}
                  </div>

                  {enrollMsg && (
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded-2xl text-blue-800 text-xs font-bold animate-pulse">
                      {enrollMsg}
                    </div>
                  )}
                </div>
              </motion.div>
            )}

          </div>

          {backendError && (
            <div className="px-6 sm:px-8 py-2 bg-red-50 text-red-600 text-xs font-bold border-t border-red-200">{backendError}</div>
          )}

          {/* Sticky Footer Controls */}
            <div className="px-6 sm:px-8 py-4 bg-slate-50 border-t border-slate-200 flex justify-between items-center shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (step > 1) setStep(step - 1);
                  else handleAttemptClose();
                }}
                className="px-5 py-2.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold transition-all border-none cursor-pointer flex items-center gap-1.5"
              >
                <ArrowLeft size={14} /> {step === 1 ? 'Cancel' : 'Back'}
              </button>

              {step < 3 && (
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black transition-all shadow-md border-none cursor-pointer flex items-center gap-2 active:scale-95"
                >
                  <span>Next Step</span>
                  <ArrowRight size={14} />
                </button>
              )}
            </div>

        </motion.div>
      </div>

      {/* ── LIVE CAMERA CAPTURE MODAL ── */}
      {isCameraOpen && (
        <div className="fixed inset-0 z-[10010] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
          <div className="bg-slate-900 text-white rounded-3xl p-6 max-w-md w-full space-y-4 text-center border border-slate-800 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-sm font-black flex items-center gap-2">
                <Camera size={16} className="text-blue-400" /> Take Member Photo
              </h3>
              <button onClick={stopCameraCapture} className="text-slate-400 hover:text-white bg-transparent border-none cursor-pointer p-1">
                ✕
              </button>
            </div>

            {cameraError ? (
              <div className="p-4 bg-red-950/50 border border-red-800 text-red-300 text-xs rounded-2xl">
                {cameraError}
              </div>
            ) : (
              <div className="relative w-64 h-64 mx-auto rounded-full overflow-hidden border-4 border-blue-500 shadow-2xl bg-black">
                <video 
                  ref={videoRef} 
                  autoPlay 
                  playsInline 
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <canvas ref={canvasRef} className="hidden" />

            <div className="flex justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={stopCameraCapture}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl border-none cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={takeSnapshot}
                disabled={Boolean(cameraError)}
                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-black rounded-xl border-none cursor-pointer flex items-center gap-2 shadow-lg disabled:opacity-50"
              >
                <Camera size={16} /> Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discard Confirmation Modal */}
      {showDiscardConfirm && (
        <div className="fixed inset-0 z-[10010] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 text-center shadow-2xl border border-slate-200">
            <AlertCircle size={36} className="text-amber-500 mx-auto" />
            <h3 className="text-base font-black text-slate-900">Discard Member Registration?</h3>
            <p className="text-xs text-slate-500 font-medium">You have unsaved form data. Are you sure you want to exit without saving?</p>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDiscardConfirm(false)}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-200 border-none cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDiscardConfirm(false);
                  onClose();
                }}
                className="flex-1 py-2.5 bg-red-600 text-white rounded-xl text-xs font-bold hover:bg-red-700 border-none cursor-pointer"
              >
                Discard & Close
              </button>
            </div>
          </div>
        </div>
      )}
    </AnimatePresence>
  ), document.body);
}
