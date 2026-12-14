import { useGymStore } from '@/store';

/**
 * Members are numbered 1, 2, 3... in the order they joined: first the ones
 * imported from the old software (in its ID order), then the ones added here
 * (AZ-2026-0001 and so on). The saved IDs stay as they are; only what is shown
 * changes, so old invoices and records still match.
 */
function joinOrder(member: any): number {
  const added = /^AZ-(\d{4})-(\d+)$/.exec(String(member.memberId || ''));
  if (added) return Number(added[1]) * 1e6 + Number(added[2]);
  const old = String(member.clientId || member.memberId || '').match(/\d+/);
  return old ? Number(old[0]) : 0;
}

let numberedList: any[] | null = null;
let numbers = new Map<string, number>();

/** The member's serial number, or 0 while the member list is not loaded. */
export function memberNumber(member: any): number {
  const members: any[] = useGymStore.getState().members;
  if (members !== numberedList) {
    numberedList = members;
    numbers = new Map();
    [...members]
      .sort((a, b) => joinOrder(a) - joinOrder(b) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
      .forEach((m, index) => {
        for (const key of [m.id, m.memberId]) if (key) numbers.set(String(key), index + 1);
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
