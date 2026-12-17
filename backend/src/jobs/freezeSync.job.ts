import { admin, isFirebaseInitialized } from '../firebase';

const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/**
 * Keeps date-range freezes in step with the calendar:
 *  - a scheduled freeze starts on its first day (status becomes 'frozen'),
 *  - a freeze ends the day after its last date (status goes back to 'active').
 * The expiry date was already moved forward when the freeze was saved.
 */
export const runFreezeSync = async () => {
  if (!isFirebaseInitialized || !admin) return;
  const firestore = admin.firestore();
  const today = todayIST();
  const nowIso = new Date().toISOString();
  try {
    const frozen = await firestore.collection('members').where('status', '==', 'frozen').get();
    for (const doc of frozen.docs) {
      const until = String(doc.get('freezeUntil') || '').slice(0, 10);
      if (until && until < today) {
        await doc.ref.set({
          status: 'active', frozenStartDate: null, freezeFrom: null, freezeUntil: null,
          freezeScheduled: false, unfrozenAt: nowIso, updatedAt: nowIso,
        }, { merge: true });
        console.log(`[FreezeSync] ${doc.id} unfrozen (freeze ended ${until}).`);
      }
    }

    const scheduled = await firestore.collection('members').where('freezeScheduled', '==', true).get();
    for (const doc of scheduled.docs) {
      const from = String(doc.get('freezeFrom') || '').slice(0, 10);
      const until = String(doc.get('freezeUntil') || '').slice(0, 10);
      if (!from || from > today) continue;
      if (until && until < today) {
        // The whole break has passed without the server running: just clear the plan.
        await doc.ref.set({ freezeScheduled: false, freezeFrom: null, freezeUntil: null, updatedAt: nowIso }, { merge: true });
      } else {
        await doc.ref.set({ status: 'frozen', frozenStartDate: from, freezeScheduled: false, updatedAt: nowIso }, { merge: true });
        console.log(`[FreezeSync] ${doc.id} frozen (scheduled start ${from}).`);
      }
    }
  } catch (error: any) {
    console.error('[FreezeSync] failed:', error?.message || error);
  }
};

export const startFreezeSyncJob = () => {
  setTimeout(runFreezeSync, 20000);
  setInterval(runFreezeSync, 30 * 60 * 1000);
  console.log('[FreezeSync] Checking date-range freezes every 30 minutes.');
};
