import { collection, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import API from '@/services/api';
import { getCanonicalISTDate } from '@/hooks/useTodaysPayments';

/** Transaction type of a payment that only collects an old balance (no new package, no new expiry). */
export const BALANCE_COLLECTION_TYPE = 'collect_due';

export const isBalanceCollection = (p: any): boolean =>
  p?.transactionType === BALANCE_COLLECTION_TYPE || p?.isBalanceCollection === true;

/** Money a member still owes. Same rule as the Members list. */
export const memberDue = (m: any): number =>
  Math.max(0, Number(m?.outstandingBalance ?? m?.balance ?? m?.balanceAmount ?? 0) || 0);

export interface CollectBalanceInput {
  member: any;
  amount: number;
  method: string;
  remarks?: string;
  staffName?: string;
  /** Balance to use when the member record itself does not carry it. */
  due?: number;
}

/**
 * Saves one separate "balance collected" payment and lowers the member's balance.
 * It never touches the membership plan, the expiry date or the original bills.
 */
export async function collectBalance({ member, amount, method, remarks, staffName, due: dueGiven }: CollectBalanceInput) {
  const due = dueGiven !== undefined ? Math.max(0, Number(dueGiven) || 0) : memberDue(member);
  const paid = Math.round(Number(amount) * 100) / 100;
  if (!member?.id) throw new Error('Member not found');
  if (!(paid > 0)) throw new Error('Enter an amount more than 0');
  if (paid > due) throw new Error(`Amount cannot be more than the balance (₹${due.toLocaleString('en-IN')})`);

  const left = Math.max(0, Math.round((due - paid) * 100) / 100);
  const today = getCanonicalISTDate(new Date());
  const id = doc(collection(db, 'payments')).id;
  const invoiceNumber = `BAL-${today.replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
  const now = new Date().toISOString();

  const payment = {
    id,
    invoiceNumber,
    invoice: invoiceNumber,
    transactionId: invoiceNumber,
    memberId: member.id,
    memberName: member.name || '',
    memberPhone: member.phone || '',
    transactionType: BALANCE_COLLECTION_TYPE,
    isBalanceCollection: true,
    billingType: 'membership',
    plan: 'Balance Collection',
    packageName: 'Balance Collection',
    // Nothing new is sold; only money against the old balance comes in.
    originalAmount: 0,
    packagePrice: 0,
    discountAmount: 0,
    discount: 0,
    netPayable: 0,
    amount: 0,
    amountPaid: paid,
    paid,
    balanceCollected: paid,
    previousBalance: due,
    balanceAfter: left,
    pendingAmount: 0,
    balanceAmount: 0,
    outstandingAmount: 0,
    method,
    paymentMethod: method,
    remarks: (remarks || '').trim(),
    status: 'paid',
    paymentStatus: 'paid',
    paymentDate: today,
    invoiceDate: today,
    date: today,
    billingDate: today,
    transactionDate: today,
    createdAt: now,
    updatedAt: now,
    isHistorical: false,
    imported: false,
    createdByName: staffName || '',
    notes: `Balance collected: ₹${paid.toLocaleString('en-IN')}${remarks?.trim() ? ` - ${remarks.trim()}` : ''}`,
  };

  const totalPaid = (Number(member.totalPaid) || 0) + paid;
  const memberUpdates = {
    totalPaid,
    paidAmount: totalPaid,
    outstandingBalance: left,
    balance: left,
    balanceAmount: left,
    paymentStatus: left <= 0 ? 'paid' : 'partial',
    updatedAt: now,
  };

  await API.post('/billing/record', { payment, memberUpdates });
  return { payment, memberUpdates };
}
