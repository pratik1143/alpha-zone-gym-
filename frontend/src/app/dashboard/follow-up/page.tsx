'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Phone, 
  MessageCircle, 
  Clock, 
  CheckCircle2, 
  Calendar, 
  Filter, 
  Search, 
  Plus, 
  Trash2, 
  MoreVertical,
  Check,
  AlertCircle,
  AlertTriangle,
  MessageSquare,
  Sparkles,
  Layers,
  PenLine,
  X,
  History,
  UserX,
  ArrowRight,
  FileText,
  UserCheck,
  UserPlus,
  RotateCcw
} from 'lucide-react';
import toast from '@/lib/toast';
import confetti from 'canvas-confetti';
import { z } from 'zod';
import { db } from '@/lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import API from '@/services/api';
import { useGymStore } from '@/store';
import { useFollowups } from '@/hooks/useFollowups';
import { followupService, FollowUpItem, FollowUpHistoryEvent } from '@/services/followup.service';
import { getTodayInIndia, isTodayInIndia, isOverdueInIndia, isUpcomingInIndia, formatIndianDate, formatRenewalCountdown } from '@/lib/dateUtils';
import { getFollowUpTypeStyle } from '@/lib/followupUtils';
import MemberAvatar from './components/MemberAvatar';
import AddMemberModal from '../members/components/AddMemberModal';
import FollowUpPhoneNumber from './components/FollowUpPhoneNumber';
import { memberLabel } from '@/lib/memberNumber';

// Helper: Resolve memberId safely for navigation (Data Safety enforced)
export function getValidMemberId(task: FollowUpItem | any, membersList: any[] = []): string | null {
  if (!task) return null;
  const rawId = task.memberId || task.member_id || task.clientId || task.client_id;
  if (!rawId) {
    if (process.env.NODE_ENV !== 'production' && task.id) {
      console.warn(`[Follow-Up Manager] Task "${task.id}" (${task.memberName || task.name || 'Unnamed'}) has no valid memberId.`);
    }
    return null;
  }
  
  const strId = String(rawId).trim();
  if (!strId || strId === 'null' || strId === 'undefined') {
    if (process.env.NODE_ENV !== 'production' && task.id) {
      console.warn(`[Follow-Up Manager] Task "${task.id}" has invalid memberId value:`, rawId);
    }
    return null;
  }

  // Check against gym store members if available to resolve exact primary key
  if (Array.isArray(membersList) && membersList.length > 0) {
    const matched = membersList.find((m: any) => String(m.id).trim() === strId || String(m.memberId || '').trim() === strId);
    if (matched && matched.id) {
      return String(matched.id).trim();
    }
  }

  return strId;
}

// Helper: Normalize & classify Follow-up Source from real database record
export function getFollowupSourceInfo(task: FollowUpItem | any) {
  const rawSource = String(task?.source || '').trim().toLowerCase();
  
  // 1. Explicit source values
  if (rawSource === 'manual' || rawSource === 'staff' || rawSource === 'user') {
    return {
      type: 'manual',
      label: 'MANUAL',
      title: 'Staff Created',
      iconText: '✎',
      badgeClass: 'bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs font-extrabold'
    };
  }
  
  if (rawSource === 'auto' || rawSource === 'automatic' || rawSource === 'system' || rawSource === 'rule') {
    return {
      type: 'auto',
      label: 'AUTO',
      title: 'System Generated',
      iconText: '✦',
      badgeClass: 'bg-blue-50 text-[#0b5cbe] border border-blue-200 shadow-2xs font-extrabold'
    };
  }

  // 2. Safe Fallback for legacy records:
  if (task?.automationKey?.startsWith('AUTO_') || task?.id?.startsWith('AUTO_') || task?.type === 'GYM MEMBERSHIP RENEWAL' || task?.type === 'PT RENEWAL' || task?.type === 'PENDING BALANCE') {
    return {
      type: 'auto',
      label: 'AUTO',
      title: 'System Generated',
      iconText: '✦',
      badgeClass: 'bg-blue-50 text-[#0b5cbe] border border-blue-200 shadow-2xs font-extrabold'
    };
  }

  return {
    type: 'manual',
    label: 'MANUAL',
    title: 'Staff Created',
    iconText: '✎',
    badgeClass: 'bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs font-extrabold'
  };
}

// Zod Schema for validation
type FollowUpCategory = 'general' | 'enquiry' | 'payment' | 'renewal' | 'birthday' | 'anniversary';

/** The side-menu group a follow-up belongs to. */
function categoryOf(task: FollowUpItem): FollowUpCategory {
  const type = String(task.type || '').toUpperCase();
  if (type === 'BIRTHDAY') return 'birthday';
  if (type === 'ANNIVERSARY') return 'anniversary';
  const key = getFollowUpTypeStyle(task).key;
  if (key === 'enquiry') return 'enquiry';
  if (key === 'balance') return 'payment';
  if (key === 'renewal' || key === 'expired') return 'renewal';
  return 'general';
}

export default function FollowUpManager() {
  const router = useRouter();
  const { 
    followups, 
    todaysFollowups, 
    overdueFollowups, 
    activeFollowups, 
    completedTodayFollowups, 
    todaysCount, 
    overdueCount, 
    completedTodayCount, 
    totalActiveCount, 
    loading, 
    createFollowup, 
    completeFollowup, 
    rescheduleFollowup,
    addFollowupNote,
    markFollowupLost,
    snoozeFollowup, 
    cancelFollowup, 
    removeFollowup 
  } = useFollowups();

  const { members, fetchMembers } = useGymStore();
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [convertEnquiry, setConvertEnquiry] = useState<any | null>(null);
  const [employees, setEmployees] = useState<any[]>([]);

  // Default to today in Asia/Kolkata timezone
  const todayDateStr = useMemo(() => getTodayInIndia(), []);

  // Tabs: 'today' (Default) | 'active' | 'overdue' | 'history' | 'balance'
  const [activeTab, setActiveTab] = useState<'today' | 'active' | 'overdue' | 'history' | 'balance'>('today');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('All');
  const [category, setCategory] = useState<'all' | 'general' | 'enquiry' | 'payment' | 'renewal' | 'birthday' | 'anniversary'>('all');
  const [filterSource, setFilterSource] = useState('All');
  const [filterStaff, setFilterStaff] = useState('All');
  const [filterPriority, setFilterPriority] = useState('All');
  const [filterStartDate, setFilterStartDate] = useState(todayDateStr);
  const [filterEndDate, setFilterEndDate] = useState(todayDateStr);
  const [isCustomDateFilterActive, setIsCustomDateFilterActive] = useState(false);
  const [balanceFilterStatus, setBalanceFilterStatus] = useState<'All' | 'Balance Due' | 'Follow-Up Scheduled' | 'Overdue' | 'Cleared'>('All');

  // Balance Follow-Up Specific States
  const [showScheduleBalanceModal, setShowScheduleBalanceModal] = useState<{ member: any; invoice?: any } | null>(null);
  const [scheduleBalanceDate, setScheduleBalanceDate] = useState(() => getTodayInIndia());
  const [scheduleBalanceTime, setScheduleBalanceTime] = useState('11:00');
  const [scheduleBalanceRemarks, setScheduleBalanceRemarks] = useState('');
  const [scheduleBalancePriority, setScheduleBalancePriority] = useState('Medium');
  const [scheduleBalanceAssignedTo, setScheduleBalanceAssignedTo] = useState('Receptionist');
  const [scheduleBalanceSelectedInvoice, setScheduleBalanceSelectedInvoice] = useState<string>('');
  const [isSchedulingBalance, setIsSchedulingBalance] = useState(false);
  const [balanceModalDuplicateWarning, setBalanceModalDuplicateWarning] = useState<FollowUpItem | null>(null);
  const [allowDuplicateBalanceFollowup, setAllowDuplicateBalanceFollowup] = useState(false);

  // Balance Completion Modal State
  const [showBalanceCompleteModal, setShowBalanceCompleteModal] = useState<{ task: FollowUpItem; member: any } | null>(null);
  const [completeBalanceOutcome, setCompleteBalanceOutcome] = useState('Payment Received');
  const [completeBalanceRemarks, setCompleteBalanceRemarks] = useState('');
  const [completeBalanceAmountReceived, setCompleteBalanceAmountReceived] = useState<number>(0);
  const [completeBalanceMethod, setCompleteBalanceMethod] = useState('UPI');
  const [isCompletingBalance, setIsCompletingBalance] = useState(false);

  // Selection
  const [selectedTasks, setSelectedTasks] = useState<string[]>([]);
  const [selectAll, setSelectAll] = useState(false);

  // Modals & Drawers State
  const [showAddModal, setShowAddModal] = useState(false);
  const [showCompleteModal, setShowCompleteModal] = useState<FollowUpItem | null>(null);
  const [showRescheduleModal, setShowRescheduleModal] = useState<FollowUpItem | null>(null);
  const [showAddNoteModal, setShowAddNoteModal] = useState<FollowUpItem | null>(null);
  const [showLostModal, setShowLostModal] = useState<FollowUpItem | null>(null);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState<FollowUpItem | null>(null);
  const [deleteConfirmTask, setDeleteConfirmTask] = useState<FollowUpItem | null>(null);
  const [openActionDropdown, setOpenActionDropdown] = useState<string | null>(null);

  // Complete Form State
  const [completeRemarks, setCompleteRemarks] = useState('');
  const [completeOutcome, setCompleteOutcome] = useState('Connected');

  // Reschedule Form State
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('10:00');
  const [rescheduleReason, setRescheduleReason] = useState('Customer requested later callback');
  const [rescheduleNote, setRescheduleNote] = useState('');
  const [isRescheduling, setIsRescheduling] = useState(false);

  // Add Note Form State
  const [newNoteText, setNewNoteText] = useState('');
  const [newNoteNextDate, setNewNoteNextDate] = useState('');
  const [newNoteNextTime, setNewNoteNextTime] = useState('');
  const [isSavingNote, setIsSavingNote] = useState(false);

  // Mark Lost Form State
  const [lostReason, setLostReason] = useState('Not interested');
  const [lostNote, setLostNote] = useState('');
  const [isSavingLost, setIsSavingLost] = useState(false);

  // Close floating actions menu on outside click
  useEffect(() => {
    if (!openActionDropdown) return;
    const handleClose = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target?.closest('.followup-action-menu-container')) return;
      setOpenActionDropdown(null);
    };
    document.addEventListener('mousedown', handleClose);
    return () => document.removeEventListener('mousedown', handleClose);
  }, [openActionDropdown]);

  // Deep-linking & State Restoration support (from URL params or sessionStorage)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    
    const tabParam = params.get('tab');
    if (tabParam && ['today', 'active', 'overdue', 'history', 'balance'].includes(tabParam)) {
      setActiveTab(tabParam as any);
    }

    const searchParam = params.get('search');
    if (searchParam !== null) setSearchQuery(searchParam);

    const typeParam = params.get('type');
    if (typeParam !== null) setFilterType(typeParam);

    const sourceParam = params.get('source');
    if (sourceParam !== null) setFilterSource(sourceParam);

    const staffParam = params.get('staff');
    if (staffParam !== null) setFilterStaff(staffParam);

    const priorityParam = params.get('priority');
    if (priorityParam !== null) setFilterPriority(priorityParam);

    const startDateParam = params.get('startDate');
    const endDateParam = params.get('endDate');
    if (startDateParam && endDateParam) {
      setFilterStartDate(startDateParam);
      setFilterEndDate(endDateParam);
      setIsCustomDateFilterActive(true);
    }

    // Fallback: Read from sessionStorage if URL has no specific filter parameters
    if (!window.location.search) {
      try {
        const saved = sessionStorage.getItem('followup_page_filters');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.activeTab && ['today', 'active', 'overdue', 'history', 'balance'].includes(parsed.activeTab)) {
            setActiveTab(parsed.activeTab);
          }
          if (typeof parsed.searchQuery === 'string') setSearchQuery(parsed.searchQuery);
          if (parsed.filterType) setFilterType(parsed.filterType);
          if (parsed.filterSource) setFilterSource(parsed.filterSource);
          if (parsed.filterStaff) setFilterStaff(parsed.filterStaff);
          if (parsed.filterPriority) setFilterPriority(parsed.filterPriority);
          if (parsed.filterStartDate && parsed.filterEndDate) {
            setFilterStartDate(parsed.filterStartDate);
            setFilterEndDate(parsed.filterEndDate);
            if (typeof parsed.isCustomDateFilterActive === 'boolean') {
              setIsCustomDateFilterActive(parsed.isCustomDateFilterActive);
            }
          }
        }
      } catch (_) {}
    }
  }, []);

  // State Synchronization Effect: Sync current filters to sessionStorage & URL search string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stateToSave = {
      activeTab,
      searchQuery,
      filterType,
      filterSource,
      filterStaff,
      filterPriority,
      filterStartDate,
      filterEndDate,
      isCustomDateFilterActive
    };

    try {
      sessionStorage.setItem('followup_page_filters', JSON.stringify(stateToSave));
    } catch (_) {}

    const params = new URLSearchParams();
    if (activeTab !== 'today') params.set('tab', activeTab);
    if (searchQuery) params.set('search', searchQuery);
    if (filterType !== 'All') params.set('type', filterType);
    if (filterSource !== 'All') params.set('source', filterSource);
    if (filterStaff !== 'All') params.set('staff', filterStaff);
    if (filterPriority !== 'All') params.set('priority', filterPriority);
    if (isCustomDateFilterActive) {
      params.set('startDate', filterStartDate);
      params.set('endDate', filterEndDate);
    }
    const queryString = params.toString();
    const newUrl = `${window.location.pathname}${queryString ? `?${queryString}` : ''}`;
    window.history.replaceState(null, '', newUrl);
  }, [
    activeTab, 
    searchQuery, 
    filterType, 
    filterSource, 
    filterStaff, 
    filterPriority, 
    filterStartDate, 
    filterEndDate, 
    isCustomDateFilterActive
  ]);

  // Fetch Dependencies
  useEffect(() => {
    fetchMembers();

    const fetchEnquiries = async () => {
      try {
        const snap = await getDocs(collection(db, 'enquiries'));
        setEnquiries(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (_) {
        try {
          const res = await API.get('/enquiries');
          setEnquiries(res.data || []);
        } catch (_) {}
      }
    };

    const fetchEmployees = async () => {
      try {
        const snap = await getDocs(collection(db, 'employees'));
        setEmployees(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (_) {
        try {
          const res = await API.get('/employees');
          setEmployees(res.data || []);
        } catch (_) {}
      }
    };

    fetchEnquiries();
    fetchEmployees();
  }, [fetchMembers]);

  // Client Details Resolver (Maps memberId → member.photo)
  const getClientDetails = (task: any) => {
    let name = task.name || task.memberName || task.clientName || '';
    let phone = task.phone || task.memberPhone || task.clientPhone || '';
    let plan = task.plan || 'Standard';
    let photo: string | null = task.photo || task.photoURL || task.avatarUrl || task.avatar || task.profilePhotoUrl || task.profilePhoto || null;
    let gender: string | null = task.gender || null;

    const targetMemberId = task.memberId || task.member_id;
    let matchedMember: any = null;

    if (targetMemberId) {
      const cleanId = String(targetMemberId).trim();
      matchedMember = members.find((x: any) => 
        String(x.id).trim() === cleanId || 
        (x.memberId && String(x.memberId).trim() === cleanId) ||
        (x.clientId && String(x.clientId).trim() === cleanId)
      );
    }

    if (!matchedMember && phone && phone !== 'N/A') {
      const cleanPhone = String(phone).replace(/\D/g, '');
      if (cleanPhone.length >= 10) {
        matchedMember = members.find((x: any) => x.phone && String(x.phone).replace(/\D/g, '').includes(cleanPhone.slice(-10)));
      }
    }

    if (!matchedMember && name) {
      const cleanName = name.trim().toLowerCase();
      matchedMember = members.find((x: any) => x.name && x.name.trim().toLowerCase() === cleanName);
    }

    if (matchedMember) {
      name = matchedMember.name || name;
      phone = matchedMember.phone || phone;
      plan = matchedMember.plan || plan;
      // Always resolve member's profile photo directly from their member profile record
      photo = matchedMember.photo || matchedMember.avatarUrl || matchedMember.avatar || matchedMember.photoURL || matchedMember.profilePhotoUrl || matchedMember.profilePhoto || photo;
      gender = matchedMember.gender || gender;
    } else if (task.enquiryId) {
      const cleanEnqId = String(task.enquiryId).trim();
      const e = enquiries.find((x: any) => String(x.id).trim() === cleanEnqId);
      if (e) {
        name = e.name || name;
        phone = e.phone || phone;
        plan = e.plan || plan;
        photo = e.photo || e.avatarUrl || e.avatar || e.photoURL || e.profilePhotoUrl || e.profilePhoto || photo;
        gender = e.gender || gender;
      }
    }

    if (!name || name === 'Member' || name === 'Unknown') {
      name = task.title ? task.title.replace('Membership Renewal:', '').replace('Followup:', '').replace('Follow-up', '').trim() : '';
    }

    return { 
      name: name || 'Gym Member', 
      phone: phone && phone !== 'N/A' ? phone : '9876543210', 
      plan: plan || 'Standard',
      photo: (photo && typeof photo === 'string' && photo.trim() !== '') ? photo.trim() : null,
      gender: gender || null,
    };
  };

  // Memoized Pending Balance Members List
  const pendingBalanceMembers = useMemo(() => {
    if (!members) return [];
    return members
      .filter((m: any) => {
        const rawBalance = Number(m.outstandingBalance ?? m.balance ?? m.balanceAmount ?? 0);
        const calculatedBalance = Math.max(0, (Number(m.totalBilled) || 0) - (Number(m.totalPaid) || 0));
        const pendingAmount = Math.max(rawBalance, m.paymentStatus === 'partial' || m.paymentStatus === 'pending' ? calculatedBalance : 0);
        return pendingAmount > 0;
      })
      .map((m: any) => {
        const mId = m.id || m.memberId;
        const rawBalance = Number(m.outstandingBalance ?? m.balance ?? m.balanceAmount ?? 0);
        const calculatedBalance = Math.max(0, (Number(m.totalBilled) || 0) - (Number(m.totalPaid) || 0));
        const pendingAmount = Math.max(rawBalance, m.paymentStatus === 'partial' || m.paymentStatus === 'pending' ? calculatedBalance : 0);

        const existingFollowup = followups.find((f: any) => 
          (f.memberId === mId || f.phone === m.phone) &&
          (f.type === 'BALANCE' || f.type === 'PENDING BALANCE' || (f.type && f.type.toLowerCase().includes('balance'))) &&
          (f.status !== 'Completed' && f.status !== 'Cancelled' && f.status !== 'Lost')
        );

        const cleanDueDate = existingFollowup?.dueDate || existingFollowup?.scheduledDate || '';
        const isTaskOverdue = cleanDueDate ? isOverdueInIndia(cleanDueDate) : false;

        const invoiceNo = m.invoiceNumber || m.invoice || (m.clientId ? `INV-LEG-${m.clientId}` : (m.memberId ? `INV-MEM-${m.memberId.replace('AZ-2026-', '')}` : 'INV-MEM-12345'));
        const invoiceDate = m.startDate || m.joinDate || todayDateStr;
        const totalAmount = Number(m.totalBilled || (m.totalPaid ? Number(m.totalPaid) + pendingAmount : pendingAmount));
        const amountPaid = Number(m.totalPaid || 0);

        return {
          ...m,
          pendingAmount,
          outstandingBalance: pendingAmount,
          invoiceNumber: invoiceNo,
          invoiceDate,
          totalAmount,
          amountPaid,
          hasScheduledFollowUp: !!existingFollowup,
          activeFollowup: existingFollowup || null,
          isOverdue: isTaskOverdue
        };
      });
  }, [members, followups, todayDateStr]);

  const filteredBalanceMembers = useMemo(() => {
    let result = [...pendingBalanceMembers];

    if (balanceFilterStatus === 'Balance Due') {
      result = result.filter(m => !m.hasScheduledFollowUp);
    } else if (balanceFilterStatus === 'Follow-Up Scheduled') {
      result = result.filter(m => m.hasScheduledFollowUp && !m.isOverdue);
    } else if (balanceFilterStatus === 'Overdue') {
      result = result.filter(m => m.hasScheduledFollowUp && m.isOverdue);
    }

    if (searchQuery) {
      const sq = searchQuery.toLowerCase();
      result = result.filter(m => {
        const name = (m.name || '').toLowerCase();
        const phone = String(m.phone || '').toLowerCase();
        const id = (m.memberId || m.id || '').toLowerCase();
        const inv = (m.invoiceNumber || '').toLowerCase();
        return name.includes(sq) || phone.includes(sq) || id.includes(sq) || inv.includes(sq);
      });
    }

    return result;
  }, [pendingBalanceMembers, balanceFilterStatus, searchQuery]);

  // Filter Logic based on Active Tab & Search/Dropdowns
  const filteredTasks = useMemo(() => {
    let result: FollowUpItem[] = [];

    if (isCustomDateFilterActive && filterStartDate && filterEndDate) {
      // When date range is explicitly selected, filter from all relevant tasks matching that date range
      const baseList = activeTab === 'history' 
        ? followups.filter(f => f.status === 'Completed' || f.status === 'Cancelled' || f.status === 'Lost')
        : followups.filter(f => f.status !== 'Completed' && f.status !== 'Cancelled' && f.status !== 'Lost');

      result = baseList.filter(f => {
        const itemDate = (f.dueDate || f.scheduledDate || f.date || '').split('T')[0];
        return itemDate >= filterStartDate && itemDate <= filterEndDate;
      });
    } else {
      if (activeTab === 'today') {
        result = todaysFollowups;
      } else if (activeTab === 'active') {
        result = activeFollowups;
      } else if (activeTab === 'overdue') {
        result = overdueFollowups;
      } else if (activeTab === 'history') {
        result = followups.filter(f => f.status === 'Completed' || f.status === 'Cancelled' || f.status === 'Lost');
      }
    }

    if (category !== 'all') {
      result = result.filter(f => categoryOf(f) === category);
    }

    if (filterType !== 'All') {
      result = result.filter(f => {
        const style = getFollowUpTypeStyle(f);
        const ft = filterType.toLowerCase();
        if (ft.includes('enquiry')) return style.key === 'enquiry';
        if (ft.includes('renewal') || ft.includes('membership')) return style.key === 'renewal';
        if (ft.includes('expired')) return style.key === 'expired';
        if (ft.includes('balance') || ft.includes('pending') || ft.includes('payment')) return style.key === 'balance';
        return f.type === filterType;
      });
    }

    if (filterSource !== 'All') {
      result = result.filter(f => getFollowupSourceInfo(f).type === filterSource);
    }

    if (filterStaff !== 'All') {
      result = result.filter(f => f.assignedTo === filterStaff);
    }

    if (filterPriority !== 'All') {
      result = result.filter(f => (f.priority || '').toLowerCase() === filterPriority.toLowerCase());
    }

    if (searchQuery) {
      const sq = searchQuery.toLowerCase();
      result = result.filter(f => {
        const client = getClientDetails(f);
        return (
          client.name.toLowerCase().includes(sq) || 
          client.phone.includes(sq) || 
          (f.title || '').toLowerCase().includes(sq) ||
          (f.reason || '').toLowerCase().includes(sq) ||
          (f.notes || '').toLowerCase().includes(sq) ||
          (f.lastNote || '').toLowerCase().includes(sq)
        );
      });
    }

    return result;
  }, [
    activeTab, 
    todaysFollowups, 
    activeFollowups, 
    overdueFollowups, 
    followups, 
    isCustomDateFilterActive, 
    filterStartDate, 
    filterEndDate, 
    filterType, 
    category,
    filterSource,
    filterStaff, 
    filterPriority, 
    searchQuery, 
    members, 
    enquiries
  ]);

  // Open follow-ups per side-menu group, for the counts next to each menu item.
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0, general: 0, enquiry: 0, payment: 0, renewal: 0, birthday: 0, anniversary: 0 };
    for (const f of followups) {
      if (f.status === 'Completed' || f.status === 'Cancelled' || f.status === 'Lost') continue;
      counts.all++;
      counts[categoryOf(f)]++;
    }
    return counts;
  }, [followups]);

  // Select all handling
  useEffect(() => {
    if (selectAll) {
      setSelectedTasks(filteredTasks.map(t => t.id));
    } else {
      setSelectedTasks([]);
    }
  }, [selectAll, filteredTasks]);

  const toggleSelect = (id: string) => {
    setSelectedTasks(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const triggerConfetti = () => {
    confetti({ particleCount: 80, spread: 60, origin: { y: 0.6 } });
  };

  // ─── ACTION HANDLERS ───

  // Open Schedule Balance Follow-Up dialog
  const openScheduleBalanceModal = (memberItem: any) => {
    const mId = memberItem.id || memberItem.memberId;
    const existingTask = followups.find((f: any) => 
      (f.memberId === mId || f.phone === memberItem.phone) &&
      (f.type === 'BALANCE' || f.type === 'PENDING BALANCE' || (f.type && f.type.toLowerCase().includes('balance'))) &&
      (f.status !== 'Completed' && f.status !== 'Cancelled' && f.status !== 'Lost')
    );

    setBalanceModalDuplicateWarning(existingTask || null);
    setAllowDuplicateBalanceFollowup(false);
    setScheduleBalanceDate(todayDateStr);
    setScheduleBalanceTime('11:00');
    setScheduleBalanceRemarks('');
    setScheduleBalancePriority('Medium');
    setScheduleBalanceAssignedTo(memberItem.trainer || 'Receptionist');
    setScheduleBalanceSelectedInvoice(memberItem.invoiceNumber || '');
    setShowScheduleBalanceModal({ member: memberItem });
  };

  const submitScheduleBalanceFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showScheduleBalanceModal) return;
    if (!scheduleBalanceDate) {
      toast.error('Follow-Up Date is required');
      return;
    }
    if (!scheduleBalanceRemarks.trim()) {
      toast.error('Remarks / Last Note is required');
      return;
    }

    const memberItem = showScheduleBalanceModal.member;
    const memberId = memberItem.id || memberItem.memberId || '';
    const memberName = memberItem.name || 'Member';
    const phone = memberItem.phone || '';
    const invoiceId = scheduleBalanceSelectedInvoice || memberItem.invoiceNumber || '';
    const pendingAmount = memberItem.pendingAmount || memberItem.outstandingBalance || 0;

    setIsSchedulingBalance(true);
    try {
      const ts = new Date(`${scheduleBalanceDate}T${scheduleBalanceTime}:00+05:30`).getTime() || Date.now();
      const opId = `fol_bal_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      const payload = {
        id: opId,
        memberId,
        invoiceId,
        memberName,
        memberPhone: phone,
        name: memberName,
        phone,
        title: 'BALANCE FOLLOW-UP',
        reason: scheduleBalanceRemarks.trim(),
        notes: scheduleBalanceRemarks.trim(),
        description: `Balance Due: ₹${pendingAmount.toLocaleString('en-IN')} - ${scheduleBalanceRemarks.trim()}`,
        lastNote: scheduleBalanceRemarks.trim(),
        pendingAmount,
        plan: memberItem.plan || memberItem.packageName || 'Membership',
        priority: scheduleBalancePriority,
        assignedTo: scheduleBalanceAssignedTo,
        dueDate: scheduleBalanceDate,
        scheduledDate: scheduleBalanceDate,
        scheduledTime: scheduleBalanceTime,
        scheduledTimestamp: ts,
        status: 'pending',
        type: 'BALANCE',
        source: 'manual',
        createdAt: new Date().toISOString(),
        history: [
          {
            id: `evt_init_${opId}`,
            eventType: 'CREATED',
            timestamp: new Date().toISOString(),
            performedBy: scheduleBalanceAssignedTo || 'Staff',
            note: scheduleBalanceRemarks.trim()
          }
        ]
      };

      await followupService.create(payload);

      toast.success('✓ Balance Follow-Up Scheduled', {
        description: `Follow-up scheduled for ${formatIndianDate(scheduleBalanceDate)} at ${scheduleBalanceTime}.`
      });

      setShowScheduleBalanceModal(null);
      fetchMembers();
    } catch (err: any) {
      toast.error('Failed to schedule Balance Follow-Up: ' + (err.message || 'Error occurred'));
    } finally {
      setIsSchedulingBalance(false);
    }
  };

  // Open Balance Completion Modal
  const openCompleteBalanceDialog = (task: FollowUpItem) => {
    const m = members.find((x: any) => x.id === task.memberId || x.memberId === task.memberId);
    const pendingAmt = task.pendingAmount || (m ? (Number(m.outstandingBalance) || (Number(m.totalBilled || 0) - Number(m.totalPaid || 0))) : 2000);
    
    setShowBalanceCompleteModal({
      task,
      member: m || { id: task.memberId, name: task.memberName, phone: task.phone, outstandingBalance: pendingAmt }
    });
    setCompleteBalanceOutcome('Payment Received');
    setCompleteBalanceRemarks('');
    setCompleteBalanceAmountReceived(pendingAmt > 0 ? pendingAmt : 0);
    setCompleteBalanceMethod('UPI');
  };

  const submitCompleteBalanceFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showBalanceCompleteModal) return;
    if (!completeBalanceRemarks.trim()) {
      toast.error('Remarks are required');
      return;
    }

    const { task, member } = showBalanceCompleteModal;
    const memberId = task.memberId || member.id || member.memberId;
    const currentPending = task.pendingAmount || member.outstandingBalance || member.pendingAmount || 0;

    setIsCompletingBalance(true);
    try {
      let newBalance = currentPending;

      if (completeBalanceOutcome === 'Payment Received' && completeBalanceAmountReceived > 0 && memberId) {
        const paidAmt = Number(completeBalanceAmountReceived);
        
        try {
          await API.post('/billing', {
            memberId,
            memberName: task.memberName || member.name,
            memberPhone: task.phone || member.phone,
            amount: paidAmt,
            amountPaid: paidAmt,
            paid: paidAmt,
            method: completeBalanceMethod,
            notes: `Balance Follow-Up Payment: ${completeBalanceRemarks.trim()}`,
            date: todayDateStr,
            transactionType: 'membership_payment'
          });
        } catch (apiErr) {
          console.warn('Backend payment API warning, continuing local sync:', apiErr);
        }

        newBalance = Math.max(0, currentPending - paidAmt);
      }

      const completionNote = completeBalanceOutcome === 'Payment Received'
        ? `Payment Received: ₹${Number(completeBalanceAmountReceived).toLocaleString('en-IN')} (${completeBalanceMethod}). ${completeBalanceRemarks.trim()}`
        : `${completeBalanceOutcome}: ${completeBalanceRemarks.trim()}`;

      const isCleared = newBalance <= 0;
      const finalOutcome = isCleared ? 'Balance Cleared' : completeBalanceOutcome;

      await followupService.complete(
        task.id,
        completionNote,
        finalOutcome,
        memberId,
        null,
        task
      );

      if (!isCleared) {
        await followupService.update(task.id, { pendingAmount: newBalance, lastNote: completionNote });
      }

      toast.success(isCleared ? '✓ Balance Cleared & Follow-Up Completed' : '✓ Balance Follow-Up Updated');
      triggerConfetti();

      setShowBalanceCompleteModal(null);
      fetchMembers();
    } catch (err: any) {
      toast.error('Failed to complete Balance Follow-Up: ' + (err.message || 'Error occurred'));
    } finally {
      setIsCompletingBalance(false);
    }
  };

  // 1. Complete Task
  const submitCompleteTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showCompleteModal) return;
    
    const task = showCompleteModal;
    const targetId = task.id;
    const remarksLog = completeRemarks;
    const outcomeLog = completeOutcome;
    const memberIdLog = task.memberId;
    const enquiryIdLog = task.enquiryId;

    setShowCompleteModal(null);
    setCompleteRemarks('');
    setCompleteOutcome('Connected');
    setOpenActionDropdown(null);

    await completeFollowup(targetId, remarksLog, outcomeLog, memberIdLog, enquiryIdLog, task);
    toast.success('✓ Follow-Up completed');
    triggerConfetti();
  };

  // 2. Reschedule Task (Updates SAME record, no duplicate created)
  const openRescheduleDialog = (task: FollowUpItem) => {
    setOpenActionDropdown(null);
    router.push(`/dashboard/follow-up/reschedule?id=${encodeURIComponent(task.id)}`);
  };

  // 3. Add Note Action
  const openAddNoteDialog = (task: FollowUpItem) => {
    setOpenActionDropdown(null);
    setNewNoteText('');
    setNewNoteNextDate('');
    setNewNoteNextTime('');
    setShowAddNoteModal(task);
  };

  const submitAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showAddNoteModal || !newNoteText.trim()) {
      toast.error('Please enter a note');
      return;
    }

    setIsSavingNote(true);
    try {
      await addFollowupNote(
        showAddNoteModal,
        newNoteText.trim(),
        newNoteNextDate || undefined,
        newNoteNextTime || undefined
      );
      toast.success('✓ Note added successfully');
      setShowAddNoteModal(null);
    } catch (err: any) {
      toast.error('✕ Unable to save note');
    } finally {
      setIsSavingNote(false);
    }
  };

  // 4. Mark as Lost
  const openLostDialog = (task: FollowUpItem) => {
    setOpenActionDropdown(null);
    setLostReason('Not interested');
    setLostNote('');
    setShowLostModal(task);
  };

  const submitMarkLost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showLostModal) return;

    setIsSavingLost(true);
    try {
      const fullReason = lostNote.trim() ? `${lostReason}: ${lostNote.trim()}` : lostReason;
      await markFollowupLost(showLostModal, fullReason);
      toast.success('✓ Follow-Up marked as lost');
      setShowLostModal(null);
    } catch (err: any) {
      toast.error('✕ Unable to update Follow-Up');
    } finally {
      setIsSavingLost(false);
    }
  };

  // 5. Delete Task
  const confirmDeleteTask = async () => {
    if (!deleteConfirmTask) return;
    const targetId = deleteConfirmTask.id;
    setDeleteConfirmTask(null);
    try {
      await removeFollowup(targetId);
      setSelectedTasks(prev => prev.filter(x => x !== targetId));
      toast.success('✓ Follow-Up deleted');
    } catch (err) {
      toast.error('✕ Unable to delete task');
    }
  };

  // 6. Snooze Task
  const handleSnooze = async (task: FollowUpItem) => {
    setOpenActionDropdown(null);
    const { nextHourStr } = await snoozeFollowup(task);
    toast.success(`Task snoozed by 1 hour (Scheduled: ${nextHourStr})`, { icon: '⏰' });
  };

  // Bulk Actions
  const handleBulkComplete = async () => {
    try {
      toast.loading('Completing selected...', { id: 'bulk' });
      await Promise.allSettled(
        selectedTasks.map(id => completeFollowup(id, 'Bulk Completed', 'Connected'))
      );
      setSelectedTasks([]);
      toast.success('Selected tasks completed!', { id: 'bulk' });
      triggerConfetti();
    } catch (e) {
      toast.error('Failed to complete selected tasks.');
    }
  };

  const handleBulkDelete = async () => {
    if (!window.confirm(`Are you sure you want to delete ${selectedTasks.length} selected tasks?`)) return;
    try {
      toast.loading('Deleting selected...', { id: 'bulk' });
      await Promise.allSettled(selectedTasks.map(id => removeFollowup(id)));
      setSelectedTasks([]);
      toast.success('Selected tasks deleted!', { id: 'bulk' });
    } catch (e) {
      toast.error('Failed to delete selected tasks.');
    }
  };

  return (
    <div className="space-y-6 pb-12 w-full text-slate-800 text-left font-sans">
      
      {/* 1. TOP HEADER & METRIC SUMMARY */}
      <div className="bg-white rounded-3xl p-6 lg:p-8 border border-slate-100 shadow-[0_4px_25px_rgba(0,0,0,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-4 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-blue-500/5 rounded-full blur-3xl pointer-events-none -translate-y-1/2 translate-x-1/3" />
        
        <div className="space-y-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="px-3 py-1 bg-gradient-to-r from-[#0b5cbe] to-blue-600 text-white text-[10px] font-black uppercase tracking-widest rounded-full shadow-2xs">
              Task Engine v5.0
            </span>
            <span className="text-xs text-slate-400 font-mono font-bold">AZ-CRM</span>
          </div>
          <h1 className="text-2xl lg:text-3xl font-black tracking-tight text-slate-900 font-display">
            Follow-Up Manager
          </h1>
          <p className="text-xs text-slate-500 font-medium">
            Manage automated renewals, lead callbacks, and staff-scheduled touchpoints
          </p>
        </div>

        {/* Action Buttons: Schedule Balance Follow-Up & General Follow-Up */}
        <div className="flex items-center gap-2.5 shrink-0 self-start md:self-auto flex-wrap">
          <button
            onClick={() => {
              const firstPending = pendingBalanceMembers[0] || members.find((m: any) => Number(m.outstandingBalance) > 0) || members[0];
              if (firstPending) {
                openScheduleBalanceModal(firstPending);
              } else {
                router.push('/dashboard/follow-up/new');
              }
            }}
            className="px-4.5 py-2.5 bg-[#D97706] hover:bg-amber-700 text-white text-xs font-bold rounded-2xl transition-all shadow-md shadow-amber-600/20 flex items-center gap-2 border-none cursor-pointer"
          >
            <FileText size={16} /> + Schedule Balance Follow-Up
          </button>

          <button
            onClick={() => router.push('/dashboard/follow-up/new')}
            className="px-4.5 py-2.5 bg-[#0b5cbe] hover:bg-blue-700 text-white text-xs font-bold rounded-2xl transition-all shadow-md shadow-blue-500/20 flex items-center gap-2 border-none cursor-pointer"
          >
            <Plus size={16} /> Schedule General Follow-Up
          </button>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-5 items-start">
      {/* SIDE MENU: each kind of follow-up on its own */}
      <aside className="w-full lg:w-60 shrink-0 bg-white rounded-3xl border border-slate-200 p-3 lg:sticky lg:top-4">
        <nav className="flex lg:flex-col gap-1 overflow-x-auto text-sm font-bold">
          {([
            { id: 'all', label: 'Quick Manage (All)' },
            { id: 'general', label: 'Follow-ups' },
            { id: 'enquiry', label: 'Pending Enquiries' },
            { id: 'payment', label: 'Pending Payments' },
            { id: 'renewal', label: 'Upcoming Renewals' },
            { id: 'birthday', label: 'Birthdays' },
            { id: 'anniversary', label: 'Anniversary' },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setCategory(item.id);
                if (activeTab === 'balance') setActiveTab('active');
                setIsCustomDateFilterActive(false);
              }}
              className={`flex items-center justify-between gap-2 whitespace-nowrap px-3.5 py-2.5 rounded-xl border-none cursor-pointer text-left transition-colors ${
                category === item.id ? 'bg-gradient-to-r from-[#0b5cbe] to-blue-500 text-white shadow-md' : 'bg-transparent text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>{item.label}</span>
              <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${category === item.id ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-500'}`}>
                {categoryCounts[item.id] || 0}
              </span>
            </button>
          ))}
          <Link href="/dashboard/inconsistent" className="flex items-center px-3.5 py-2.5 rounded-xl text-slate-700 hover:bg-slate-100 no-underline whitespace-nowrap">
            Inconsistent Clients
          </Link>
          <button
            type="button"
            onClick={() => { setCategory('all'); setActiveTab('today'); setIsCustomDateFilterActive(false); }}
            className="flex items-center px-3.5 py-2.5 rounded-xl text-slate-700 hover:bg-slate-100 bg-transparent border-none cursor-pointer text-left whitespace-nowrap"
          >
            Today&apos;s Schedule
          </button>
        </nav>
      </aside>
      <div className="flex-1 min-w-0 w-full space-y-6">

      {/* 2. STATS CARDS BAR */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
        {/* Card 1: Today's Queue */}
        <div 
          onClick={() => { setActiveTab('today'); setIsCustomDateFilterActive(false); }}
          className={`bg-white p-5 rounded-2xl border transition-all cursor-pointer shadow-xs hover:shadow-md ${
            activeTab === 'today' && !isCustomDateFilterActive ? 'border-blue-600 ring-2 ring-blue-500/20' : 'border-slate-200/80 hover:border-blue-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-400 block tracking-wider">Today's Queue</span>
              <span className="text-2xl font-black text-slate-900 mt-1 block">{todaysCount}</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
              <Clock size={22} />
            </div>
          </div>
          <span className="text-[10px] text-blue-600 font-bold mt-2 block">
            {activeTab === 'today' && !isCustomDateFilterActive ? '● Showing Today\'s Queue' : 'Click to view today →'}
          </span>
        </div>

        {/* Card 2: Overdue Tasks */}
        <div 
          onClick={() => { setActiveTab('overdue'); setIsCustomDateFilterActive(false); }}
          className={`bg-white p-5 rounded-2xl border transition-all cursor-pointer shadow-xs hover:shadow-md ${
            activeTab === 'overdue' && !isCustomDateFilterActive ? 'border-red-600 ring-2 ring-red-500/20' : 'border-slate-200/80 hover:border-red-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-400 block tracking-wider">Overdue Tasks</span>
              <span className="text-2xl font-black text-red-600 mt-1 block">{overdueCount}</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center font-bold">
              <AlertTriangle size={22} />
            </div>
          </div>
          <span className="text-[10px] text-red-600 font-bold mt-2 block">
            {activeTab === 'overdue' && !isCustomDateFilterActive ? '● Showing Overdue Tasks' : 'Click to view overdue →'}
          </span>
        </div>

        {/* Card 3: Balance Follow-Up */}
        <div 
          onClick={() => { setActiveTab('balance'); setIsCustomDateFilterActive(false); }}
          className={`bg-white p-5 rounded-2xl border transition-all cursor-pointer shadow-xs hover:shadow-md ${
            activeTab === 'balance' && !isCustomDateFilterActive ? 'border-amber-500 ring-2 ring-amber-500/20' : 'border-slate-200/80 hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-400 block tracking-wider">Balance Queue</span>
              <span className="text-2xl font-black text-amber-600 mt-1 block">{pendingBalanceMembers.length}</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold border border-amber-200">
              <FileText size={22} />
            </div>
          </div>
          <span className="text-[10px] text-amber-600 font-bold mt-2 block">
            {activeTab === 'balance' && !isCustomDateFilterActive ? '● Showing Balance Queue' : 'Click to view balance due →'}
          </span>
        </div>

        {/* Card 4: Completed History */}
        <div 
          onClick={() => { setActiveTab('history'); setIsCustomDateFilterActive(false); }}
          className={`bg-white p-5 rounded-2xl border transition-all cursor-pointer shadow-xs hover:shadow-md ${
            activeTab === 'history' && !isCustomDateFilterActive ? 'border-emerald-600 ring-2 ring-emerald-500/20' : 'border-slate-200/80 hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-400 block tracking-wider">Completed History</span>
              <span className="text-2xl font-black text-emerald-600 mt-1 block">{completedTodayCount}</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
              <CheckCircle2 size={22} />
            </div>
          </div>
          <span className="text-[10px] text-emerald-600 font-bold mt-2 block">
            {activeTab === 'history' && !isCustomDateFilterActive ? '● Showing Completed History' : 'Click to view history →'}
          </span>
        </div>

        {/* Card 5: Total Active */}
        <div 
          onClick={() => { setActiveTab('active'); setIsCustomDateFilterActive(false); }}
          className={`bg-white p-5 rounded-2xl border transition-all cursor-pointer shadow-xs hover:shadow-md ${
            activeTab === 'active' && !isCustomDateFilterActive ? 'border-blue-600 ring-2 ring-blue-500/20' : 'border-slate-200/80 hover:border-blue-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-400 block tracking-wider">Total Active</span>
              <span className="text-2xl font-black text-blue-600 mt-1 block">{totalActiveCount}</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
              <MessageSquare size={22} />
            </div>
          </div>
          <span className="text-[10px] text-blue-600 font-bold mt-2 block">
            {activeTab === 'active' && !isCustomDateFilterActive ? '● Showing All Active' : 'Click to view all active →'}
          </span>
        </div>
      </div>

      {/* 3. CLEAN FILTER BAR & FOLLOW-UP TYPE LEGEND */}
      <div className="space-y-3">
        {/* Follow-up Type & Source Legend */}
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">FOLLOW-UP TYPES:</span>
            <div className="flex items-center gap-2 flex-wrap font-bold text-[11px]">
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EFF6FF] text-[#2563EB] border border-[#BFDBFE]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" /> Enquiry
              </span>
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F0FDF4] text-[#16A34A] border border-[#BBF7D0]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#16A34A]" /> Membership Renewal
              </span>
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFFBEB] text-[#D97706] border border-[#FDE68A]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" /> Balance
              </span>
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F3E8FF] text-[#9333EA] border border-[#E9D5FF]">
                <span className="w-2.5 h-2.5 rounded-full bg-[#9333EA]" /> Other
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 border-t md:border-t-0 pt-2 md:pt-0 border-slate-100">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">SOURCE:</span>
            <span className="text-[9.5px] font-black px-2 py-0.5 rounded bg-blue-50 text-[#0b5cbe] border border-blue-200 flex items-center gap-1">
              <Sparkles size={9.5} className="shrink-0" /> AUTO
            </span>
            <span className="text-[9.5px] font-black px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1">
              <PenLine size={9.5} className="shrink-0" /> MANUAL
            </span>
          </div>
        </div>

        {/* Filter Bar Controls */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            {/* Search Box */}
            <div className="relative min-w-[200px] flex-1">
              <Search size={14} className="absolute left-3.5 top-3 text-slate-400" />
              <input 
                type="text" 
                placeholder="Search member name, phone, notes or reason..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 text-xs font-semibold text-slate-800 rounded-xl border border-slate-200 outline-none focus:border-blue-600 transition-all placeholder-slate-400"
              />
            </div>

            {/* Date Range Picker */}
            <div className="flex items-center gap-1.5 bg-slate-50 p-1 rounded-xl border border-slate-200">
              <input 
                type="date" 
                value={filterStartDate}
                onChange={(e) => { setFilterStartDate(e.target.value); setIsCustomDateFilterActive(true); }}
                className="px-2.5 py-1 text-xs font-bold text-slate-700 bg-transparent outline-none cursor-pointer"
              />
              <span className="text-xs text-slate-400 font-bold">to</span>
              <input 
                type="date" 
                value={filterEndDate}
                onChange={(e) => { setFilterEndDate(e.target.value); setIsCustomDateFilterActive(true); }}
                className="px-2.5 py-1 text-xs font-bold text-slate-700 bg-transparent outline-none cursor-pointer"
              />
              {isCustomDateFilterActive && (
                <button
                  type="button"
                  onClick={() => {
                    setIsCustomDateFilterActive(false);
                    setFilterStartDate(todayDateStr);
                    setFilterEndDate(todayDateStr);
                  }}
                  className="px-1.5 py-0.5 text-[10px] font-extrabold text-blue-600 hover:bg-blue-100 rounded-lg border-none cursor-pointer"
                  title="Reset to default"
                >
                  Reset
                </button>
              )}
            </div>

            {/* Source Filter Dropdown */}
            <select 
              className="px-3 py-2 text-xs font-bold text-slate-700 bg-slate-50 rounded-xl border border-slate-200 outline-none cursor-pointer focus:border-blue-600"
              value={filterSource} onChange={e => setFilterSource(e.target.value)}
            >
              <option value="All">All Sources</option>
              <option value="auto">✦ Auto Generated (White)</option>
              <option value="manual">✎ Staff Created (Light Blue)</option>
            </select>

            {/* Type Filter */}
            <select 
              className="px-3 py-2 text-xs font-bold text-slate-700 bg-slate-50 rounded-xl border border-slate-200 outline-none cursor-pointer focus:border-blue-600"
              value={filterType} onChange={e => setFilterType(e.target.value)}
            >
              <option value="All">All Types</option>
              <option value="GYM MEMBERSHIP RENEWAL">GYM MEMBERSHIP RENEWAL</option>
              <option value="PT RENEWAL">PT RENEWAL</option>
              <option value="PENDING BALANCE">PENDING BALANCE</option>
              <option value="Enquiry">Enquiry</option>
              <option value="General">General</option>
              <option value="Custom">Custom</option>
            </select>

            {/* Priority Filter */}
            <select 
              className="px-3 py-2 text-xs font-bold text-slate-700 bg-slate-50 rounded-xl border border-slate-200 outline-none cursor-pointer focus:border-blue-600"
              value={filterPriority} onChange={e => setFilterPriority(e.target.value)}
            >
              <option value="All">All Priority</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
        </div>
      </div>

      {/* 4. MAIN TASK LIST */}
      {activeTab === 'balance' ? (
        <div className="space-y-4">
          {/* Balance Queue Header & Filter Controls */}
          <div className="bg-white p-4 rounded-2xl border border-amber-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
                <FileText size={18} />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">Balance Follow-Up Queue</h3>
                <p className="text-xs text-slate-500">Members with pending billing balances requiring follow-up</p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-slate-400">Status:</span>
              {(['All', 'Balance Due', 'Follow-Up Scheduled', 'Overdue'] as const).map(statusOpt => (
                <button
                  key={statusOpt}
                  type="button"
                  onClick={() => setBalanceFilterStatus(statusOpt)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    balanceFilterStatus === statusOpt
                      ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {statusOpt}
                </button>
              ))}
            </div>
          </div>

          {/* Pending Balance Members Table / List */}
          {filteredBalanceMembers.length === 0 ? (
            <div className="bg-white rounded-3xl p-12 text-center border border-slate-200/80 shadow-xs space-y-3">
              <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto font-bold">
                <CheckCircle2 size={24} />
              </div>
              <h3 className="text-base font-bold text-slate-800">No Pending Balances Found</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto font-medium">
                {searchQuery ? "No members matching your search query have pending balances." : "Great job! All members have cleared their billing balances."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredBalanceMembers.map((m: any) => {
                const validMemberId = getValidMemberId({ memberId: m.id || m.memberId }, members);

                return (
                  <motion.div
                    key={m.id || m.memberId}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className={`rounded-2xl p-5 border transition-all shadow-xs hover:shadow-md relative bg-[#FFFBEB] ${
                      m.isOverdue ? 'border-red-300 border-l-4 border-l-red-600' : 'border-[#FDE68A] border-l-4 border-l-[#D97706]'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      
                      {/* Left: Member DP + Details */}
                      <div className="flex items-start lg:items-center gap-3.5 flex-1 min-w-0">
                        <MemberAvatar
                          photoUrl={m.photo || m.avatarUrl || m.avatar}
                          gender={m.gender}
                          name={m.name}
                          size={52}
                        />

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {validMemberId ? (
                              <Link
                                href={`/dashboard/members/${encodeURIComponent(validMemberId)}`}
                                className="text-sm font-black text-slate-900 hover:text-[#0b5cbe] hover:underline underline-offset-2 transition-colors truncate no-underline"
                              >
                                {m.name}
                              </Link>
                            ) : (
                              <h3 className="text-sm font-black text-slate-900 truncate">{m.name}</h3>
                            )}

                            <span className="text-[10px] font-mono font-bold text-slate-400">
                              {memberLabel(m)}
                            </span>

                            {m.phone && (
                              <FollowUpPhoneNumber phone={m.phone} />
                            )}

                            {/* Status Badges */}
                            {m.isOverdue ? (
                              <span className="text-[10px] font-black px-2.5 py-0.5 rounded-md uppercase bg-red-600 text-white shadow-2xs">
                                OVERDUE BALANCE FOLLOW-UP
                              </span>
                            ) : m.hasScheduledFollowUp ? (
                              <span className="text-[10px] font-black px-2.5 py-0.5 rounded-md uppercase bg-blue-600 text-white shadow-2xs">
                                FOLLOW-UP SCHEDULED
                              </span>
                            ) : (
                              <span className="text-[10px] font-black px-2.5 py-0.5 rounded-md uppercase bg-[#FEF3C7] text-[#B45309] border border-[#FCD34D] shadow-2xs">
                                BALANCE DUE
                              </span>
                            )}
                          </div>

                          {/* Invoice Summary */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-600 font-semibold pt-1">
                            <div>
                              <span className="text-[10px] font-bold text-slate-400 block uppercase">Membership</span>
                              <span className="font-bold text-slate-800 truncate block">{m.plan || m.packageName || 'Monthly Standard'}</span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold text-slate-400 block uppercase">Invoice No</span>
                              <span className="font-mono font-bold text-slate-700">{m.invoiceNumber}</span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold text-slate-400 block uppercase">Total / Paid</span>
                              <span className="font-mono font-bold text-slate-700">₹{m.totalAmount?.toLocaleString('en-IN')} / ₹{m.amountPaid?.toLocaleString('en-IN')}</span>
                            </div>
                            <div>
                              <span className="text-[10px] font-bold text-amber-800 block uppercase">Balance Due</span>
                              <span className="font-mono font-black text-amber-700 text-sm">₹{m.pendingAmount?.toLocaleString('en-IN')}</span>
                            </div>
                          </div>

                          {/* Scheduled details */}
                          {m.activeFollowup && (
                            <div className="mt-2 bg-white/90 p-2.5 rounded-xl border border-slate-200/80 text-xs text-slate-700 flex items-start gap-2">
                              <Clock size={13} className="text-amber-600 shrink-0 mt-0.5" />
                              <div className="flex-1 min-w-0">
                                <span className="font-bold text-slate-900">Scheduled Due: </span>
                                <span>{formatIndianDate(m.activeFollowup.dueDate || m.activeFollowup.scheduledDate)} at {m.activeFollowup.scheduledTime || '11:00 AM'}</span>
                                {m.activeFollowup.lastNote && (
                                  <p className="text-[11px] text-slate-600 italic mt-0.5 truncate">
                                    "{m.activeFollowup.lastNote}"
                                  </p>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                        <a
                          href={`tel:${m.phone}`}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 no-underline shadow-xs"
                        >
                          <Phone size={13} /> Call
                        </a>

                        <a
                          href={`https://wa.me/91${String(m.phone || '').replace(/[^0-9]/g, '')}`}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 no-underline border border-emerald-200"
                        >
                          <MessageCircle size={13} /> WhatsApp
                        </a>

                        {m.activeFollowup ? (
                          <>
                            <button
                              onClick={() => openRescheduleDialog(m.activeFollowup)}
                              className="px-3 py-1.5 bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-xs font-bold rounded-xl transition-all border border-slate-200 cursor-pointer"
                            >
                              <Calendar size={13} /> Reschedule
                            </button>
                            <button
                              onClick={() => openCompleteBalanceDialog(m.activeFollowup)}
                              className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border-none cursor-pointer shadow-xs"
                            >
                              <CheckCircle2 size={13} /> Complete
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => openScheduleBalanceModal(m)}
                            className="px-4 py-1.5 bg-[#D97706] hover:bg-amber-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border-none cursor-pointer shadow-xs"
                          >
                            <Plus size={13} /> Set Follow-Up
                          </button>
                        )}
                      </div>

                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTasks.length > 0 && (
            <div className="flex items-center justify-between px-2 py-1">
              <div className="flex items-center gap-2">
                <input 
                  type="checkbox" 
                  checked={selectAll} 
                  onChange={(e) => setSelectAll(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-600">
                  Select All ({filteredTasks.length} tasks)
                </span>
              </div>
              {selectedTasks.length > 0 && (
                <span className="text-xs font-bold text-blue-600">
                  {selectedTasks.length} selected
                </span>
              )}
            </div>
          )}

          {filteredTasks.length === 0 ? (
            <div className="bg-white rounded-3xl p-12 text-center border border-slate-200/80 shadow-xs space-y-3">
              <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto font-bold">
                <Check size={24} />
              </div>
              <h3 className="text-base font-bold text-slate-800">
                {activeTab === 'today' ? "No Follow-ups Due Today" : "No Follow-up Tasks Found"}
              </h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto font-medium">
                {activeTab === 'today' 
                  ? "All caught up! There are currently no renewal or lead follow-ups due today." 
                  : activeTab === 'history' 
                  ? "No completed or lost follow-up records found." 
                  : "No matching follow-up tasks for the selected view."}
              </p>
            </div>
          ) : (
            filteredTasks.map((task) => {
              const client = getClientDetails(task);
              const validMemberId = getValidMemberId(task, members);
              const isSelected = selectedTasks.includes(task.id);
              const sourceInfo = getFollowupSourceInfo(task);
              const typeStyle = getFollowUpTypeStyle(task);

              let displayReason = task.reason || task.description || task.notes || task.title || '';

              const expiryDate = task.expiryDate || (client as any)?.expiryDate || (client as any)?.membershipExpiry;

              if (
                typeStyle.key === 'renewal' ||
                typeStyle.key === 'expired' ||
                task.type === 'GYM MEMBERSHIP RENEWAL' ||
                task.type === 'Renewal' ||
                task.automationKey?.startsWith('AUTO_RENEWAL_')
              ) {
                if (expiryDate) {
                  const countdown = formatRenewalCountdown(expiryDate, todayDateStr);
                  displayReason = countdown.displayText;
                } else if (!task.reason || task.reason === 'Membership Renewal' || task.reason === 'GYM MEMBERSHIP RENEWAL') {
                  displayReason = 'Membership renewal due';
                }
              } else if (typeStyle.key === 'balance' && (!task.reason || task.reason === 'Pending Balance')) {
                const pendingAmtStr = task.pendingAmount ? `₹${Number(task.pendingAmount).toLocaleString('en-IN')}` : '';
                displayReason = pendingAmtStr ? `${pendingAmtStr} pending` : 'Pending membership balance';
              }

              const normPriority = (task.priority || 'Medium').toLowerCase();
              const isHighPriority = normPriority === 'high' || normPriority === 'critical' || normPriority === 'urgent';
              const priorityBadgeClass = isHighPriority 
                ? 'bg-rose-50 text-rose-700 font-bold border border-rose-200' 
                : normPriority === 'medium'
                ? 'bg-blue-50 text-[#0b5cbe] font-bold border border-blue-200'
                : 'bg-slate-100 text-slate-600 font-medium border border-slate-200';

              const cleanDueDate = (task.dueDate || task.scheduledDate || '').split('T')[0];
              const isDueToday = cleanDueDate === todayDateStr;
              const isTaskOverdue = isOverdueInIndia(cleanDueDate);

              return (
                <motion.div
                  key={task.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className={`rounded-2xl p-5 border transition-all shadow-xs hover:shadow-md relative ${typeStyle.bgClass} ${typeStyle.borderClass} ${typeStyle.leftBorderClass} ${isSelected ? 'ring-2 ring-blue-500' : ''}`}
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    
                    {/* Left: Checkbox + Client Avatar + Details */}
                    <div className="flex items-start md:items-center gap-3 flex-1 min-w-0">
                      <input 
                        type="checkbox" 
                        checked={isSelected}
                        onChange={() => toggleSelect(task.id)}
                        className="w-4 h-4 mt-1 md:mt-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                      />

                      <MemberAvatar
                        photoUrl={client.photo}
                        gender={client.gender}
                        name={client.name}
                        size={48}
                      />

                      <div className="min-w-0 flex-1">
                        {/* Badge Hierarchy: [ TYPE ] [ ✦ AUTO / ✎ MANUAL ] [ PRIORITY ] */}
                        <div className="flex items-center gap-2 flex-wrap">
                          {validMemberId ? (
                            <Link
                              href={`/dashboard/members/${encodeURIComponent(validMemberId)}`}
                              className="text-sm font-black text-slate-900 hover:text-[#0b5cbe] hover:underline underline-offset-2 decoration-blue-500/50 transition-colors cursor-pointer truncate no-underline"
                              title={`View profile of ${client.name}`}
                            >
                              {client.name}
                            </Link>
                          ) : (
                            <h3 className="text-sm font-black text-slate-900 truncate">
                              {client.name}
                            </h3>
                          )}
                          
                          {/* 1. Follow-Up Type Badge */}
                          <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-md uppercase tracking-wider ${typeStyle.badgeClass}`}>
                            {typeStyle.badgeText}
                          </span>

                          {/* 2. Source Badge (✦ AUTO / ✎ MANUAL) */}
                          <span 
                            className={`text-[9.5px] font-black px-2 py-0.5 rounded-md flex items-center gap-1 uppercase tracking-wider ${sourceInfo.badgeClass}`}
                            title={sourceInfo.title}
                          >
                            {sourceInfo.type === 'auto' ? (
                              <Sparkles size={10} className="shrink-0 text-[#0b5cbe]" />
                            ) : (
                              <PenLine size={10} className="shrink-0 text-indigo-600" />
                            )}
                            <span>{sourceInfo.label}</span>
                          </span>

                          {/* 3. Priority Badge */}
                          <span className={`text-[10px] px-2 py-0.5 rounded-md flex items-center gap-1 uppercase tracking-wider ${priorityBadgeClass}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${isHighPriority ? 'bg-rose-500' : 'bg-blue-500'}`} />
                            {task.priority || 'Medium'}
                          </span>

                          {task.status === 'Completed' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                              Completed
                            </span>
                          )}

                          {task.status === 'Lost' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200">
                              Lost
                            </span>
                          )}
                        </div>

                        {/* Display Reason */}
                        <p className="text-xs font-semibold text-slate-700 mt-1">
                          {displayReason}
                        </p>

                        <div className="flex items-center gap-3 text-xs text-slate-500 font-semibold mt-1 flex-wrap">
                          <FollowUpPhoneNumber phone={client.phone} />
                          <span>•</span>
                          <span className={`flex items-center gap-1 font-bold ${isTaskOverdue ? 'text-rose-600' : isDueToday ? 'text-blue-700 font-black' : 'text-slate-700'}`}>
                            📅 {isDueToday ? 'Due Today' : `Due: ${formatIndianDate(cleanDueDate)}`} {task.scheduledTime ? `· ${task.scheduledTime}` : ''}
                          </span>
                          <span>•</span>
                          <span>Assigned: {task.assignedTo || 'Receptionist'}</span>
                        </div>

                        {/* Balance Due Display on Card */}
                        {(task.pendingAmount !== undefined && task.pendingAmount !== null && Number(task.pendingAmount) > 0) && (
                          <div className="mt-2 text-xs font-black text-amber-800 bg-amber-100/90 px-3 py-1 rounded-xl border border-amber-300 inline-flex items-center gap-1.5 shadow-2xs">
                            <span>Balance Due:</span>
                            <span className="font-mono text-xs font-black text-amber-900">₹{Number(task.pendingAmount).toLocaleString('en-IN')}</span>
                          </div>
                        )}

                        {/* Last Note Display on Card */}
                        {task.lastNote && 
                          !task.lastNote.includes('Membership renewal due in 7 days') &&
                          !task.lastNote.includes('Gym membership renewal due') &&
                          task.lastNote !== 'GYM MEMBERSHIP RENEWAL' && (
                          <div className="mt-2.5 bg-white/90 p-2.5 rounded-xl border border-slate-200/80 text-xs text-slate-700 font-medium flex items-start gap-2 shadow-2xs">
                            <FileText size={13} className={`${typeStyle.iconColor} shrink-0 mt-0.5`} />
                            <div>
                              <span className="font-bold text-slate-800">Last Note:</span> "{task.lastNote}"
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right: Quick Action Buttons */}
                    <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                      <a
                        href={`tel:${client.phone}`}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 no-underline shadow-xs"
                      >
                        <Phone size={13} /> Call
                      </a>

                      <a
                        href={`https://wa.me/91${client.phone.replace(/[^0-9]/g, '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 no-underline border border-emerald-200"
                      >
                        <MessageCircle size={13} /> WhatsApp
                      </a>

                      {task.enquiryId && !task.memberId && task.status !== 'Completed' && task.status !== 'Lost' && (() => {
                        const enq = enquiries.find((x: any) => String(x.id).trim() === String(task.enquiryId).trim());
                        if (enq && String(enq.status || '').toLowerCase() === 'converted') return null;
                        return (
                          <button
                            onClick={() => setConvertEnquiry(enq || { id: task.enquiryId, name: task.memberName, phone: task.phone })}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border-none cursor-pointer shadow-xs"
                          >
                            <UserPlus size={13} /> Convert to Member
                          </button>
                        );
                      })()}

                      {task.status !== 'Completed' && task.status !== 'Lost' && (
                        <button
                          onClick={() => openRescheduleDialog(task)}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border border-slate-200 cursor-pointer"
                        >
                          <Calendar size={13} /> Reschedule
                        </button>
                      )}

                      {task.status !== 'Completed' && task.status !== 'Lost' && (
                        <button
                          onClick={() => {
                            if (task.type === 'BALANCE' || task.type === 'PENDING BALANCE' || typeStyle.key === 'balance') {
                              openCompleteBalanceDialog(task);
                            } else {
                              setShowCompleteModal(task);
                            }
                          }}
                          className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 border-none cursor-pointer shadow-xs"
                        >
                          <CheckCircle2 size={13} /> Complete
                        </button>
                      )}

                      {/* More Menu Dropdown */}
                      <div className="relative followup-action-menu-container">
                        <button 
                          onClick={() => setOpenActionDropdown(openActionDropdown === task.id ? null : task.id)}
                          className="p-2 rounded-xl hover:bg-slate-100 border border-slate-200 text-slate-500 cursor-pointer transition-colors bg-white"
                        >
                          <MoreVertical size={14} />
                        </button>

                        {openActionDropdown === task.id && (
                          <div className="absolute right-0 bottom-full mb-2 w-48 bg-white border border-slate-200 shadow-2xl rounded-2xl z-50 py-1.5 flex flex-col text-xs font-semibold text-left">
                            {task.status !== 'Completed' && task.status !== 'Lost' && (
                              <button 
                                onClick={() => openRescheduleDialog(task)} 
                                className="px-3.5 py-2 hover:bg-blue-50 text-slate-700 hover:text-blue-700 w-full transition-colors flex items-center gap-2.5 border-none cursor-pointer text-left"
                              >
                                <Calendar size={14} className="text-blue-600"/> Reschedule
                              </button>
                            )}

                            <button 
                              onClick={() => openAddNoteDialog(task)} 
                              className="px-3.5 py-2 hover:bg-blue-50 text-slate-700 hover:text-blue-700 w-full transition-colors flex items-center gap-2.5 border-none cursor-pointer text-left"
                            >
                              <PenLine size={14} className="text-indigo-600"/> Add Note
                            </button>

                            <button 
                              onClick={() => { setOpenActionDropdown(null); setShowHistoryDrawer(task); }} 
                              className="px-3.5 py-2 hover:bg-blue-50 text-slate-700 hover:text-blue-700 w-full transition-colors flex items-center gap-2.5 border-none cursor-pointer text-left"
                            >
                              <History size={14} className="text-purple-600"/> View History
                            </button>

                            {task.status !== 'Completed' && task.status !== 'Lost' && (
                              <button 
                                onClick={() => handleSnooze(task)} 
                                className="px-3.5 py-2 hover:bg-slate-50 text-slate-700 w-full transition-colors flex items-center gap-2.5 border-none cursor-pointer text-left"
                              >
                                <Clock size={14} className="text-amber-600"/> Snooze 1 Hour
                              </button>
                            )}

                            {task.status !== 'Completed' && task.status !== 'Lost' && (
                              <button 
                                onClick={() => openLostDialog(task)} 
                                className="px-3.5 py-2 hover:bg-rose-50 text-rose-700 w-full transition-colors flex items-center gap-2.5 border-none cursor-pointer text-left"
                              >
                                <UserX size={14} className="text-rose-600"/> Mark as Lost
                              </button>
                            )}

                            <div className="h-px bg-slate-100 my-1" />

                            <button 
                              onClick={() => { setOpenActionDropdown(null); setDeleteConfirmTask(task); }} 
                              className="px-3.5 py-2 hover:bg-red-50 text-red-600 w-full transition-colors flex items-center gap-2.5 border-none cursor-pointer text-left font-bold"
                            >
                              <Trash2 size={14} className="text-red-500"/> Delete Task
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                  </div>
                </motion.div>
              );
            })
          )}
        </div>
      )}

      {/* 5. FLOATING BULK ACTIONS BAR */}
      <AnimatePresence>
        {selectedTasks.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[90] bg-slate-900 text-white rounded-2xl px-6 py-3.5 flex items-center gap-4 shadow-2xl"
          >
            <span className="text-xs font-bold text-blue-400">
              ⚡ {selectedTasks.length} Tasks Selected
            </span>
            <div className="h-4 w-px bg-slate-700" />
            <button
              onClick={handleBulkComplete}
              className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl transition-all border-none cursor-pointer"
            >
              Mark Complete
            </button>
            <button
              onClick={handleBulkDelete}
              className="px-3.5 py-1.5 bg-red-500 hover:bg-red-600 text-white text-xs font-bold rounded-xl transition-all border-none cursor-pointer"
            >
              Delete
            </button>
            <button
              onClick={() => setSelectedTasks([])}
              className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl transition-all border-none cursor-pointer"
            >
              Cancel
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── 7. ADD NOTE MODAL ── */}
      <AnimatePresence>
        {showAddNoteModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4 text-left"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <PenLine className="text-indigo-600" size={18} /> Add Follow-Up Note
                </h3>
                <button 
                  onClick={() => setShowAddNoteModal(null)} 
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 border-none cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/80 text-xs">
                <span className="font-bold text-slate-500">Member: </span>
                <span className="font-black text-slate-900">{getClientDetails(showAddNoteModal).name}</span>
              </div>

              <form onSubmit={submitAddNote} className="space-y-3.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Note <span className="text-blue-600">*</span>
                  </label>
                  <textarea
                    rows={3}
                    value={newNoteText}
                    onChange={(e) => setNewNoteText(e.target.value)}
                    placeholder="e.g. Customer asked to call after 6 PM. Interested in 3 month plan."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800 outline-none focus:border-blue-600 resize-none"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                      Next Follow-Up Date (Optional)
                    </label>
                    <input 
                      type="date" 
                      value={newNoteNextDate}
                      onChange={(e) => setNewNoteNextDate(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                      Next Time (Optional)
                    </label>
                    <input 
                      type="time" 
                      value={newNoteNextTime}
                      onChange={(e) => setNewNoteNextTime(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button 
                    type="button" 
                    onClick={() => setShowAddNoteModal(null)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    disabled={isSavingNote}
                    className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-md shadow-indigo-500/20 border-none cursor-pointer disabled:opacity-50"
                  >
                    {isSavingNote ? 'Saving...' : 'Save Note'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── 8. MARK AS LOST MODAL ── */}
      <AnimatePresence>
        {showLostModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4 text-left"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-black text-rose-600 flex items-center gap-2">
                  <UserX size={18} /> Mark Follow-Up as Lost
                </h3>
                <button 
                  onClick={() => setShowLostModal(null)} 
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 border-none cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <p className="text-xs text-slate-500">
                This task will be moved to History as <strong>Lost</strong>. The record and timeline will remain intact.
              </p>

              <form onSubmit={submitMarkLost} className="space-y-3.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Reason <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-rose-600 cursor-pointer"
                  >
                    <option value="Customer not interested">Customer not interested</option>
                    <option value="Price / Budget too high">Price / Budget too high</option>
                    <option value="Joined another gym">Joined another gym</option>
                    <option value="Relocated / Moved out of city">Relocated / Moved out of city</option>
                    <option value="Medical / Health reason">Medical / Health reason</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Additional Details
                  </label>
                  <textarea
                    rows={2}
                    value={lostNote}
                    onChange={(e) => setLostNote(e.target.value)}
                    placeholder="Enter reason details..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800 outline-none focus:border-rose-600 resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button 
                    type="button" 
                    onClick={() => setShowLostModal(null)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    disabled={isSavingLost}
                    className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-all shadow-md shadow-rose-500/20 border-none cursor-pointer disabled:opacity-50"
                  >
                    {isSavingLost ? 'Saving...' : 'Mark Lost'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── 9. COMPLETE TASK MODAL ── */}
      <AnimatePresence>
        <AddMemberModal
          isOpen={!!convertEnquiry}
          onClose={() => setConvertEnquiry(null)}
          prefill={convertEnquiry ? {
            name: convertEnquiry.name,
            phone: convertEnquiry.phone,
            email: convertEnquiry.email,
            gender: convertEnquiry.gender,
            address: convertEnquiry.address,
            age: convertEnquiry.age,
            dob: convertEnquiry.dob,
          } : undefined}
          onCreated={async (memberId) => {
            if (convertEnquiry?.id) {
              await API.put(`/enquiries/${convertEnquiry.id}`, { status: 'Converted', convertedMemberId: memberId }).catch(() => {});
            }
          }}
        />
        {showCompleteModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4 text-left"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="text-emerald-500" size={18} /> Complete Follow-Up
                </h3>
                <button onClick={() => setShowCompleteModal(null)} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 border-none cursor-pointer">
                  <X size={16} />
                </button>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/80 text-xs">
                <span className="font-bold text-slate-500">Member: </span>
                <span className="font-black text-slate-900">{getClientDetails(showCompleteModal).name}</span>
              </div>

              <form onSubmit={submitCompleteTask} className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Call / Conversation Outcome <span className="text-blue-600">*</span>
                  </label>
                  <select
                    value={completeOutcome}
                    onChange={e => setCompleteOutcome(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-800 outline-none focus:border-blue-600 cursor-pointer"
                  >
                    <option value="Connected">Connected · Positive</option>
                    <option value="Membership Renewed">Membership Renewed / Purchased</option>
                    <option value="Interested - Follow Up Later">Interested - Follow Up Later</option>
                    <option value="Busy / Call Later">Busy / Call Later</option>
                    <option value="No Answer / Switched Off">No Answer / Switched Off</option>
                    <option value="Not Interested">Not Interested</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Completion Remarks / Note
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Enter details of conversation..."
                    value={completeRemarks}
                    onChange={e => setCompleteRemarks(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800 outline-none focus:border-blue-600 resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowCompleteModal(null)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 text-xs font-bold text-white bg-emerald-500 hover:bg-emerald-600 rounded-xl transition-all shadow-md shadow-emerald-500/20 border-none cursor-pointer"
                  >
                    Mark as Completed
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── 10. DELETE CONFIRMATION DIALOG ── */}
      <AnimatePresence>
        {deleteConfirmTask && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl border border-slate-200 space-y-4 text-left"
            >
              <div className="flex items-center gap-3 text-red-600">
                <div className="w-10 h-10 rounded-2xl bg-red-50 flex items-center justify-center font-bold shrink-0">
                  <Trash2 size={20} />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">Delete Follow-Up?</h3>
                  <p className="text-xs text-slate-500 font-medium">This will remove the active task.</p>
                </div>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-2xl border border-slate-200/80">
                Are you sure you want to delete follow-up for <strong>{getClientDetails(deleteConfirmTask).name}</strong>?
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmTask(null)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteTask}
                  className="px-5 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-all shadow-md shadow-red-500/20 border-none cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── 11. RIGHT-SIDE HISTORY TIMELINE DRAWER ── */}
      <AnimatePresence>
        {showHistoryDrawer && (
          <div className="fixed inset-0 z-[100] flex justify-end bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, x: '100%' }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="bg-white w-full sm:w-[480px] h-full shadow-2xl border-l border-slate-200 flex flex-col text-left relative overflow-hidden"
            >
              {/* Drawer Header */}
              <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-blue-50 text-[#0b5cbe] flex items-center justify-center font-bold border border-blue-200">
                    <History size={20} />
                  </div>
                  <div>
                    <h2 className="text-base font-black text-slate-900">Follow-Up History</h2>
                    <p className="text-xs text-slate-500 font-medium">Complete chronological activity timeline</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowHistoryDrawer(null)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 border-none cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Task Summary Card */}
              <div className="p-6 pb-2">
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    {(() => {
                      const drawerClient = getClientDetails(showHistoryDrawer);
                      const validDrawerMemberId = getValidMemberId(showHistoryDrawer, members);
                      return validDrawerMemberId ? (
                        <Link
                          href={`/dashboard/members/${encodeURIComponent(validDrawerMemberId)}`}
                          className="text-sm font-black text-slate-900 hover:text-[#0b5cbe] hover:underline underline-offset-2 decoration-blue-500/50 transition-colors cursor-pointer truncate no-underline"
                          title={`View profile of ${drawerClient.name}`}
                        >
                          {drawerClient.name}
                        </Link>
                      ) : (
                        <h3 className="text-sm font-black text-slate-900">{drawerClient.name}</h3>
                      );
                    })()}
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border ${
                      showHistoryDrawer.status === 'Completed' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                      showHistoryDrawer.status === 'Lost' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                      'bg-blue-50 text-[#0b5cbe] border-blue-200'
                    }`}>
                      {showHistoryDrawer.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pt-1 border-t border-slate-200/60">
                    <div>
                      <span className="font-medium text-slate-400 block text-[10px]">Phone</span>
                      <span className="font-bold">{getClientDetails(showHistoryDrawer).phone}</span>
                    </div>
                    <div>
                      <span className="font-medium text-slate-400 block text-[10px]">Type</span>
                      <span className="font-bold">{showHistoryDrawer.type || 'General'}</span>
                    </div>
                    <div>
                      <span className="font-medium text-slate-400 block text-[10px]">Assigned Staff</span>
                      <span className="font-bold">{showHistoryDrawer.assignedTo || 'Receptionist'}</span>
                    </div>
                    <div>
                      <span className="font-medium text-slate-400 block text-[10px]">Current Due Date</span>
                      <span className="font-bold">{formatIndianDate(showHistoryDrawer.dueDate || showHistoryDrawer.scheduledDate)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Chronological Timeline */}
              <div className="flex-1 overflow-y-auto p-6 pt-2 space-y-4 custom-scrollbar">
                <div className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
                  Activity Timeline
                </div>

                <div className="relative pl-6 space-y-6 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
                  {(() => {
                    const rawEvents: FollowUpHistoryEvent[] = Array.isArray(showHistoryDrawer.history) && showHistoryDrawer.history.length > 0
                      ? [...showHistoryDrawer.history]
                      : [
                          {
                            id: 'init_event',
                            eventType: 'CREATED',
                            timestamp: showHistoryDrawer.createdAt || new Date().toISOString(),
                            performedBy: showHistoryDrawer.createdBy || (showHistoryDrawer.source === 'auto' || showHistoryDrawer.source === 'automatic' ? 'System Engine' : 'Staff'),
                            note: showHistoryDrawer.notes || showHistoryDrawer.description || showHistoryDrawer.reason || 'Follow-up created'
                          }
                        ];

                    return rawEvents.map((evt, idx) => {
                      const eventType = (evt.eventType || 'NOTE_ADDED').toUpperCase();
                      const dateStr = evt.timestamp ? new Date(evt.timestamp).toLocaleString('en-IN', {
                        day: '2-digit', month: 'short', year: 'numeric',
                        hour: '2-digit', minute: '2-digit', hour12: true
                      }) : '';

                      let nodeIcon = <Sparkles size={11} className="text-blue-600" />;
                      let nodeBg = 'bg-blue-100 border-blue-300';
                      let nodeTitle = 'Activity';

                      if (eventType === 'CREATED') {
                        nodeIcon = <Sparkles size={11} className="text-blue-600" />;
                        nodeBg = 'bg-blue-100 border-blue-300';
                        nodeTitle = 'Follow-Up Created';
                      } else if (eventType === 'RESCHEDULED') {
                        nodeIcon = <Calendar size={11} className="text-indigo-600" />;
                        nodeBg = 'bg-indigo-100 border-indigo-300';
                        nodeTitle = 'Rescheduled';
                      } else if (eventType === 'NOTE_ADDED') {
                        nodeIcon = <PenLine size={11} className="text-amber-600" />;
                        nodeBg = 'bg-amber-100 border-amber-300';
                        nodeTitle = 'Note Added';
                      } else if (eventType === 'COMPLETED') {
                        nodeIcon = <CheckCircle2 size={11} className="text-emerald-600" />;
                        nodeBg = 'bg-emerald-100 border-emerald-300';
                        nodeTitle = 'Completed';
                      } else if (eventType === 'LOST') {
                        nodeIcon = <UserX size={11} className="text-rose-600" />;
                        nodeBg = 'bg-rose-100 border-rose-300';
                        nodeTitle = 'Marked as Lost';
                      }

                      return (
                        <div key={evt.id || idx} className="relative group">
                          {/* Circle on line */}
                          <div className={`absolute -left-[27px] top-1 w-5 h-5 rounded-full border flex items-center justify-center bg-white ${nodeBg} shadow-2xs`}>
                            {nodeIcon}
                          </div>

                          <div className="bg-slate-50/80 p-3.5 rounded-2xl border border-slate-200/80 space-y-1.5 hover:bg-slate-100/80 transition-colors">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-black text-slate-900">{nodeTitle}</span>
                              <span className="text-[10.5px] font-medium text-slate-400 font-mono">{dateStr}</span>
                            </div>

                            {/* Reschedule Diff */}
                            {evt.oldValue && evt.newValue && (
                              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 bg-white p-2 rounded-xl border border-slate-200/70">
                                <span>{evt.oldValue}</span>
                                <ArrowRight size={12} className="text-indigo-600" />
                                <span className="text-indigo-700">{evt.newValue}</span>
                              </div>
                            )}

                            {/* Reason */}
                            {evt.reason && (
                              <p className="text-xs text-slate-600 font-medium">
                                <span className="font-bold text-slate-700">Reason:</span> {evt.reason}
                              </p>
                            )}

                            {/* Note */}
                            {evt.note && (
                              <p className="text-xs text-slate-700 bg-white/80 p-2 rounded-xl border border-slate-200/60 font-medium">
                                "{evt.note}"
                              </p>
                            )}

                            {/* Performed by */}
                            {evt.performedBy && (
                              <p className="text-[10px] font-bold text-slate-400">
                                By: <span className="text-slate-600">{evt.performedBy}</span>
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>

              {/* Drawer Footer */}
              <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end">
                <button
                  onClick={() => setShowHistoryDrawer(null)}
                  className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-xl border-none cursor-pointer"
                >
                  Close History
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── 11.1 SCHEDULE BALANCE FOLLOW-UP MODAL ── */}
      <AnimatePresence>
        {showScheduleBalanceModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-slate-200 space-y-4 text-left"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-black text-amber-700 flex items-center gap-2">
                  <FileText size={18} /> Schedule Balance Follow-Up
                </h3>
                <button 
                  onClick={() => setShowScheduleBalanceModal(null)} 
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 border-none cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Select Member Dropdown */}
              <div>
                <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                  Select Member <span className="text-amber-600">*</span>
                </label>
                <SearchableMemberSelect
                  members={pendingBalanceMembers.length > 0 ? pendingBalanceMembers : members}
                  selectedMemberId={showScheduleBalanceModal.member.id || showScheduleBalanceModal.member.memberId}
                  onSelect={(m) => {
                    openScheduleBalanceModal(m);
                  }}
                />
              </div>

              {/* Member Summary Header */}
              {(() => {
                const modalMember = showScheduleBalanceModal.member;
                const mId = modalMember?.id || modalMember?.memberId || modalMember?.member_id;
                const matchedStoreMember = members.find((x: any) => 
                  (mId && (String(x.id).trim() === String(mId).trim() || String(x.memberId || '').trim() === String(mId).trim())) ||
                  (x.phone && modalMember.phone && x.phone === modalMember.phone)
                );
                const liveMember = matchedStoreMember || modalMember;
                const photo = liveMember?.photo || liveMember?.avatarUrl || liveMember?.avatar || liveMember?.photoURL || modalMember?.photo || modalMember?.avatarUrl || null;
                const gender = liveMember?.gender || modalMember?.gender || null;
                const name = liveMember?.name || modalMember?.name || 'Member';
                const phone = liveMember?.phone || modalMember?.phone || 'No Phone';
                const invoiceNumber = modalMember?.invoiceNumber || liveMember?.invoiceNumber || 'N/A';
                const pendingAmt = Number(modalMember?.pendingAmount || modalMember?.outstandingBalance || liveMember?.outstandingBalance || 0);

                return (
                  <div className="p-3.5 bg-amber-50/70 rounded-2xl border border-amber-200/80 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3">
                      <MemberAvatar
                        key={String(mId || name)}
                        photoUrl={photo}
                        gender={gender}
                        name={name}
                        size={40}
                      />
                      <div>
                        <h4 className="font-black text-slate-900">{name}</h4>
                        <p className="text-slate-500 font-mono text-[11px]">{phone} · Invoice: {invoiceNumber}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-[10px] font-bold text-amber-800 uppercase block">Balance Due</span>
                      <span className="text-sm font-black text-amber-700 font-mono">₹{pendingAmt.toLocaleString('en-IN')}</span>
                    </div>
                  </div>
                );
              })()}

              {/* Requirement #19: Duplicate Protection Warning */}
              {balanceModalDuplicateWarning && !allowDuplicateBalanceFollowup && (
                <div className="p-3.5 bg-amber-100/80 border border-amber-300 rounded-2xl text-xs space-y-2">
                  <div className="flex items-center gap-2 text-amber-900 font-bold">
                    <AlertTriangle size={16} className="text-amber-700 shrink-0" />
                    <span>An active Balance Follow-Up already exists for this invoice.</span>
                  </div>
                  <p className="text-[11px] text-amber-800">
                    Due date: {formatIndianDate(balanceModalDuplicateWarning.dueDate || balanceModalDuplicateWarning.scheduledDate)} at {balanceModalDuplicateWarning.scheduledTime || '11:00 AM'}.
                  </p>
                  <div className="flex items-center gap-2 pt-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const target = balanceModalDuplicateWarning;
                        setShowScheduleBalanceModal(null);
                        setShowHistoryDrawer(target);
                      }}
                      className="px-2.5 py-1 bg-white hover:bg-slate-50 text-slate-800 text-[11px] font-bold rounded-lg border border-slate-300 cursor-pointer"
                    >
                      View Existing
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = balanceModalDuplicateWarning;
                        setShowScheduleBalanceModal(null);
                        openRescheduleDialog(target);
                      }}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold rounded-lg border-none cursor-pointer"
                    >
                      Reschedule Existing
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllowDuplicateBalanceFollowup(true)}
                      className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold rounded-lg border-none cursor-pointer"
                    >
                      Create Another
                    </button>
                  </div>
                </div>
              )}

              {/* Form */}
              {(!balanceModalDuplicateWarning || allowDuplicateBalanceFollowup) && (
                <form onSubmit={submitScheduleBalanceFollowup} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                        Follow-Up Date <span className="text-amber-600">*</span>
                      </label>
                      <input 
                        type="date" 
                        value={scheduleBalanceDate}
                        onChange={(e) => setScheduleBalanceDate(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-600 cursor-pointer"
                        required
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                        Follow-Up Time
                      </label>
                      <input 
                        type="time" 
                        value={scheduleBalanceTime}
                        onChange={(e) => setScheduleBalanceTime(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-600 cursor-pointer"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                      Remarks / Last Note <span className="text-amber-600">*</span>
                    </label>
                    <textarea
                      rows={3}
                      value={scheduleBalanceRemarks}
                      onChange={(e) => setScheduleBalanceRemarks(e.target.value)}
                      placeholder='e.g. "Customer said remaining ₹2,000 will be paid after salary."'
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800 outline-none focus:border-amber-600 resize-none"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1.5 block">Priority</label>
                      <select 
                        value={scheduleBalancePriority} 
                        onChange={e => setScheduleBalancePriority(e.target.value)} 
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-600 cursor-pointer"
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1.5 block">Assigned Staff</label>
                      <select 
                        value={scheduleBalanceAssignedTo} 
                        onChange={e => setScheduleBalanceAssignedTo(e.target.value)} 
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-600 cursor-pointer"
                      >
                        <option value="Receptionist">Receptionist</option>
                        <option value="Veer Chand (manager)">Veer Chand (manager)</option>
                        <option value="Tanya Mehra">Tanya Mehra</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                    <button 
                      type="button" 
                      onClick={() => setShowScheduleBalanceModal(null)}
                      className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button 
                      type="submit" 
                      disabled={isSchedulingBalance}
                      className="px-5 py-2 text-xs font-bold text-white bg-[#D97706] hover:bg-amber-700 rounded-xl transition-all shadow-md shadow-amber-600/20 border-none cursor-pointer disabled:opacity-50"
                    >
                      {isSchedulingBalance ? 'Scheduling...' : 'Schedule Follow-Up'}
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── 11.2 BALANCE FOLLOW-UP COMPLETION MODAL ── */}
      <AnimatePresence>
        {showBalanceCompleteModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4 text-left"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="text-emerald-500" size={18} /> Balance Follow-Up Completion
                </h3>
                <button onClick={() => setShowBalanceCompleteModal(null)} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 border-none cursor-pointer">
                  <X size={16} />
                </button>
              </div>

              <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-200 text-xs flex justify-between items-center">
                <div>
                  <span className="font-bold text-slate-500 block">Member:</span>
                  <span className="font-black text-slate-900 text-sm">{showBalanceCompleteModal.task.memberName || showBalanceCompleteModal.member.name}</span>
                </div>
                <div className="text-right">
                  <span className="font-bold text-amber-800 block text-[10px] uppercase">Balance Due</span>
                  <span className="font-mono font-black text-amber-700 text-sm">₹{Number(showBalanceCompleteModal.task.pendingAmount || showBalanceCompleteModal.member.outstandingBalance || 0).toLocaleString('en-IN')}</span>
                </div>
              </div>

              <form onSubmit={submitCompleteBalanceFollowup} className="space-y-3.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Outcome <span className="text-emerald-600">*</span>
                  </label>
                  <select
                    value={completeBalanceOutcome}
                    onChange={e => setCompleteBalanceOutcome(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-emerald-600 cursor-pointer"
                  >
                    <option value="Payment Received">Payment Received</option>
                    <option value="Customer Promised Payment">Customer Promised Payment</option>
                    <option value="Call Back Later">Call Back Later</option>
                    <option value="No Response">No Response</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                {completeBalanceOutcome === 'Payment Received' && (
                  <div className="grid grid-cols-2 gap-3 p-3 bg-emerald-50/60 rounded-2xl border border-emerald-200">
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1 block">
                        Amount Received (₹) <span className="text-emerald-600">*</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={completeBalanceAmountReceived}
                        onChange={e => setCompleteBalanceAmountReceived(Number(e.target.value))}
                        className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
                        required
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1 block">Payment Method</label>
                      <select
                        value={completeBalanceMethod}
                        onChange={e => setCompleteBalanceMethod(e.target.value)}
                        className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600 cursor-pointer"
                      >
                        <option value="UPI">UPI / GPay / PhonePe</option>
                        <option value="Cash">Cash</option>
                        <option value="Card">Credit / Debit Card</option>
                        <option value="Net Banking">Net Banking</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1.5 block">
                    Remarks <span className="text-emerald-600">*</span>
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Enter completion remarks..."
                    value={completeBalanceRemarks}
                    onChange={e => setCompleteBalanceRemarks(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800 outline-none focus:border-emerald-600 resize-none"
                    required
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowBalanceCompleteModal(null)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isCompletingBalance}
                    className="px-5 py-2 text-xs font-bold text-white bg-emerald-500 hover:bg-emerald-600 rounded-xl transition-all shadow-md shadow-emerald-500/20 border-none cursor-pointer disabled:opacity-50"
                  >
                    {isCompletingBalance ? 'Processing...' : 'Complete Follow-Up'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      </div>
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
        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-semibold text-slate-800 flex items-center justify-between cursor-pointer focus:border-blue-600"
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
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold outline-none focus:border-blue-600"
            autoFocus
          />
          <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto custom-scrollbar">
            {filtered.map((m: any) => (
              <div 
                key={m.id || m.memberId}
                onClick={() => { onSelect(m); setIsOpen(false); }}
                className="p-2 hover:bg-blue-50 text-xs font-bold text-slate-800 cursor-pointer rounded-xl flex items-center justify-between"
              >
                <span>{m.name || 'Unnamed'}</span>
                <span className="text-slate-400 text-[11px] font-mono">{m.phone || m.memberId}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
