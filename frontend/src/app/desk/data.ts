import API from '@/services/api';
import toast from '@/lib/toast';

export type Person = any;
export type MachineUser = { userId: string; name: string; fingerprintCount: number; status: string };
export type Tone = 'green' | 'red' | 'amber' | 'blue' | 'gray';

export const dayOf = (value: any) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const timeOf = (value: any) => (value
  ? new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
  : '—');
export const dateOf = (value: any) => (value
  ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })
  : '—');

/** When this person joined or was last billed, whichever is later. */
export function recentAt(person: Person): number {
  const time = (value: any) => {
    // Firestore timestamps arrive from the API as { _seconds }.
    const seconds = value?._seconds ?? value?.seconds;
    const ms = seconds ? seconds * 1000 : value ? new Date(value).getTime() : 0;
    return Number.isFinite(ms) ? ms : 0;
  };
  // Imported members were all "created" at import time, so that says nothing about them.
  return Math.max(time(person.lastBilledAt), person.clientId ? 0 : time(person.createdAt));
}

export const pinOf = (person: Person) => String(person?.biometricId || person?.deviceUserId || '').trim();

export type Membership = 'active' | 'expiring' | 'expired' | 'frozen' | 'blocked' | 'upcoming';

/** The saved status is not updated when a membership runs out, so the dates decide too. */
export function membershipOf(member: Person): Membership {
  const status = String(member.status || member.membershipStatus || '').toLowerCase();
  if (status === 'frozen') return 'frozen';
  if (status === 'blocked' || status === 'blacklisted' || member.biometricBlocked === true) return 'blocked';
  const today = dayOf(Date.now());
  const expiry = String(member.expiryDate || member.membershipExpiryDate || '').slice(0, 10);
  const start = String(member.startDate || '').slice(0, 10);
  if (status === 'expired' || (expiry && expiry < today)) return 'expired';
  if (start && start > today) return 'upcoming';
  if (expiry && expiry <= dayOf(Date.now() + 7 * 86400000)) return 'expiring';
  return 'active';
}

export function fingerOf(person: Person, machine: Map<string, MachineUser>): { label: string; tone: Tone; saved: boolean } {
  const user = machine.get(pinOf(person));
  if (user?.status === 'blocked') return { label: 'Removed from machine', tone: 'amber', saved: true };
  if (user && user.fingerprintCount > 0) return { label: 'Finger saved', tone: 'green', saved: true };
  if (user) return { label: 'No finger', tone: 'red', saved: false };
  // Until the machine has sent its list, trust the CRM record.
  if (machine.size === 0 && person.fingerprintEnrolled) return { label: 'Finger saved', tone: 'green', saved: true };
  return { label: 'Not on machine', tone: 'gray', saved: false };
}

/** Sends a command to the machine and reports what it actually answered. */
export async function runMachineCommand(label: string, start: () => Promise<any>): Promise<boolean> {
  const id = `machine-${label}`;
  toast.loading(`${label}…`, { id });
  try {
    const { data } = await start();
    const commandId = data?.enrollmentDocId;
    if (!commandId) throw new Error(data?.error || 'The command was not queued.');
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const { data: result } = await API.get(`/devices/biometric/command/${commandId}`, { timeout: 20000 });
      if (result?.status === 'success') {
        toast.success(result.message || `${label} done.`, { id });
        return true;
      }
      if (result?.status === 'failed') throw new Error(result.message || `${label} failed.`);
    }
    throw new Error('The machine did not answer. Check that it is online.');
  } catch (error: any) {
    toast.error(error?.response?.data?.error || error?.message || `${label} failed.`, { id });
    return false;
  }
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  // A leading =, +, - or @ would run as a formula in Excel.
  const cell = (value: string | number) => {
    const text = String(value ?? '');
    return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  const blob = new Blob(['﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
