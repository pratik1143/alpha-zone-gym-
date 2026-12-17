import { useGymStore } from '@/store';

/**
 * The number shown for a member is the same number saved on the fingerprint
 * machine (the member's biometric / device ID, which equals the old client ID),
 * so staff see one ID everywhere. The saved IDs stay as they are; only what is
 * shown changes, so old invoices and records still match.
 *
 * A member with no machine ID yet falls back to a running serial placed after the
 * highest machine ID, so it never clashes with a number already on the machine.
 */
function machineId(member: any): number {
  for (const raw of [member?.biometricId, member?.deviceUserId, member?.clientId]) {
    const digits = String(raw ?? '').match(/^\d+$/);
    if (digits && Number(digits[0]) > 0) return Number(digits[0]);
  }
  return 0;
}

let numberedList: any[] | null = null;
let numbers = new Map<string, number>();

/** The member's number (same as on the machine), or 0 while the member list is not loaded. */
export function memberNumber(member: any): number {
  const members: any[] = useGymStore.getState().members;
  if (members !== numberedList) {
    numberedList = members;
    numbers = new Map();
    let highest = 0;
    members.forEach((m) => { highest = Math.max(highest, machineId(m)); });
    [...members]
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
      .forEach((m) => {
        const own = machineId(m);
        const number = own || ++highest;
        for (const key of [m.id, m.memberId]) if (key) numbers.set(String(key), number);
      });
  }
  const keys = typeof member === 'string' ? [member] : [member?.id, member?.memberId, member?.memberCode];
  for (const key of keys) {
    const found = key && numbers.get(String(key));
    if (found) return found;
  }
  return 0;
}

/** "Member 12"; falls back to the saved ID for someone not in the list. */
export function memberLabel(member: any): string {
  const number = memberNumber(member);
  if (number) return `Member ${number}`;
  return String((typeof member === 'string' ? member : member?.memberId || member?.memberCode || member?.clientId) || '');
}
