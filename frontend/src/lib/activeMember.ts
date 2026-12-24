import { membershipEngine } from '@/lib/engines/membershipEngine';

/**
 * A member counts as active when their membership has not run out and they are not frozen or
 * blocked. This is the same rule the Members list uses, so every page shows the same number.
 * The stored `status` field alone goes stale (it stays 'active' after the expiry date).
 */
export function isActiveMember(m: any): boolean {
  if (!m) return false;
  const status = String(m.status || '').toLowerCase();
  if (status === 'blocked' || status === 'blacklisted' || status === 'frozen' || status === 'deleted') return false;
  return membershipEngine.calculateDaysLeft(m.expiryDate) > 0;
}
