import { Request, Response } from 'express';
import { db, getFirestoreDb } from '../firebase';
import { exec } from 'child_process';
import os from 'os';
import net from 'net';
import { randomUUID } from 'crypto';
import { getKolkataDateString } from '../services/followupAutomation.service';

let latestPunchEvent: any = null;

export const getLatestPunchEvent = () => latestPunchEvent;

export const getAttendanceFeed = async (req: Request, res: Response) => {
  try {
    const list = await db.getAttendance(); // This now returns attendance_logs
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getDashboardAnalyticsFeed = async (req: Request, res: Response) => {
  try {
    const analytics = await db.getDashboardAnalytics();
    res.json(analytics);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

// The newest scan is kept in memory by a listener, so screens can ask every few
// seconds without a database read each time.
let latestScan: any = null;
let scanListener: Promise<void> | null = null;
let scanPhoto: { id: string; url: string } = { id: '', url: '' };

const watchLatestScan = (firestore: any) => {
  if (!scanListener) {
    scanListener = new Promise<void>((resolve, reject) => {
      firestore.collection('device_testing').doc('live_punch').onSnapshot(
        (snap: any) => { latestScan = snap.exists ? snap.data() : null; resolve(); },
        (error: any) => { scanListener = null; reject(error); }
      );
    });
  }
  return scanListener;
};

/** The newest scan at the gate, written by cloud-server/ for the dashboard popup. */
export const getLivePunch = async (req: Request, res: Response) => {
  try {
    const firestore = getFirestoreDb();
    if (!firestore) return res.json({ punch: null });
    await watchLatestScan(firestore);
    let punch = latestScan;
    // The photo is only sent for a scan this screen has not shown yet.
    if (punch && punch.id !== req.query.seen) {
      if (scanPhoto.id !== punch.id) {
        const person = punch.memberId && punch.collection
          ? (await firestore.collection(punch.collection).doc(punch.memberId).get()).data()
          : null;
        const url = person?.profilePhotoUrl || person?.photoURL || person?.photoUrl || person?.photo ||
          person?.avatarUrl || person?.avatar || person?.image || '';
        scanPhoto = { id: punch.id, url };
      }
      punch = { ...punch, avatarUrl: scanPhoto.url || punch.avatarUrl || '', gender: punch.gender || '' };
    } else if (punch) {
      punch = { id: punch.id, timestamp: punch.timestamp };
    }
    res.json({ punch, serverTime: new Date().toISOString() });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

/**
 * Gate records for one member or staff member (?memberId=), or the latest ones.
 * Scans are in `attendance`; manual check-ins are in `attendance_logs`.
 */
export const getAttendanceRecords = async (req: Request, res: Response) => {
  try {
    const firestore = getFirestoreDb();
    if (!firestore) return res.json(await db.getAttendance());

    const iso = (value: any) => (value && typeof value.toDate === 'function' ? value.toDate().toISOString() : value);
    const read = (snap: any) => snap.docs.map((doc: any) => {
      const data = doc.data();
      // Uploaded photos are stored inside the record and would make this list huge.
      if (String(data.avatarUrl || '').startsWith('data:')) delete data.avatarUrl;
      return { ...data, id: doc.id, checkIn: iso(data.checkIn), checkOut: iso(data.checkOut), timestamp: iso(data.timestamp) };
    });

    // Every first scan is stored in both places; keep the `attendance` copy,
    // which also has the check-out and any later correction.
    const merge = (scans: any[], logs: any[]) => {
      const seen = new Set(scans.map((row: any) => `${row.memberId}_${row.checkIn}`));
      return scans.concat(logs.filter((row: any) => !seen.has(`${row.memberId}_${row.checkIn}`)));
    };

    const memberId = String(req.query.memberId || '').trim();
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    if (!memberId && day.test(from) && day.test(to)) {
      const start = new Date(`${from}T00:00:00+05:30`).toISOString();
      const end = new Date(`${to}T23:59:59.999+05:30`).toISOString();
      const between = async (collection: string) => read(await firestore.collection(collection)
        .where('checkIn', '>=', start).where('checkIn', '<=', end).orderBy('checkIn', 'desc').limit(3000).get());
      const [scans, logs] = await Promise.all([between('attendance'), between('attendance_logs')]);
      return res.json(merge(scans, logs).sort((a: any, b: any) => String(b.checkIn).localeCompare(String(a.checkIn))));
    }
    if (!memberId) {
      const [scans, manual] = await Promise.all([
        firestore.collection('attendance').orderBy('checkIn', 'desc').limit(500).get(),
        firestore.collection('attendance_logs').orderBy('checkIn', 'desc').limit(200).get()
      ]);
      return res.json(merge(read(scans), read(manual)).sort((a: any, b: any) => String(b.checkIn || '').localeCompare(String(a.checkIn || ''))));
    }

    let person: any = (await firestore.collection('members').doc(memberId).get()).data();
    if (!person) person = (await firestore.collection('employees').doc(memberId).get()).data() || {};
    const pin = String(person.biometricId || person.deviceUserId || '').trim();
    // Only exact IDs: matching by name or number fragments showed other people's visits.
    const keys = Array.from(new Set([memberId, String(person.memberId || '').trim(), pin ? `unmapped_${pin}` : ''].filter(Boolean)));
    const load = async (collection: string) =>
      (await Promise.all(keys.map(key => firestore.collection(collection).where('memberId', '==', key).get()))).flatMap(read);
    const [scans, logs] = await Promise.all([load('attendance'), load('attendance_logs')]);
    // Scans made before the ID was linked to this person count as visits too.
    res.json(merge(scans, logs).map((row: any) => (row.status === 'unmapped' ? { ...row, status: 'granted' } : row)));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

const kolkataDay = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** Marks a member or staff member present from the website, like a scan at the gate. */
export const manualCheckIn = async (req: Request, res: Response) => {
  try {
    const firestore = getFirestoreDb();
    if (!firestore) return res.status(503).json({ error: 'Database is not connected' });
    const personId = String(req.body.personId || '').trim();
    if (!personId) return res.status(400).json({ error: 'Choose a member or staff member' });

    let collection = 'members';
    let person: any = (await firestore.collection(collection).doc(personId).get()).data();
    if (!person) {
      collection = 'employees';
      person = (await firestore.collection(collection).doc(personId).get()).data();
    }
    if (!person) return res.status(404).json({ error: 'Person not found' });

    const now = new Date();
    const stamp = now.toISOString();
    const dayId = `att_${personId}_${kolkataDay(now)}`;
    const day = firestore.collection('attendance').doc(dayId);
    const before: any = (await day.get()).data();
    if (before?.checkIn && (before.status === 'granted' || before.status === 'completed')) {
      return res.json({ success: true, alreadyIn: true, checkIn: before.checkIn });
    }

    const isStaff = collection === 'employees';
    const pin = String(person.biometricId || person.deviceUserId || '');
    await day.set({
      docId: dayId, attendanceId: dayId, memberId: personId, memberName: person.name || 'Gym Member',
      memberCode: person.memberId || person.employeeId || '', biometricId: pin, deviceUserId: pin,
      phone: person.phone || '', branch: person.branch || 'Main Branch', type: isStaff ? 'Staff' : 'Member',
      timestamp: stamp, checkIn: stamp, checkOut: null, status: 'granted', reason: '', method: 'manual', createdAt: stamp
    }, { merge: true });

    if (isStaff) {
      await firestore.collection('employeeAttendance').doc(dayId).set({
        employeeId: personId, employeeName: person.name || '', biometricId: pin, date: kolkataDay(now),
        timestamp: stamp, checkIn: stamp, checkOut: null, method: 'manual'
      }, { merge: true });
    }
    res.json({ success: true, checkIn: stamp });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const manualCheckOut = async (req: Request, res: Response) => {
  try {
    const firestore = getFirestoreDb();
    if (!firestore) return res.status(503).json({ error: 'Database is not connected' });
    const recordId = String(req.body.recordId || '').trim();
    if (!recordId) return res.status(400).json({ error: 'Record is missing' });

    let record = firestore.collection('attendance').doc(recordId);
    if (!(await record.get()).exists) record = firestore.collection('attendance_logs').doc(recordId);
    const data: any = (await record.get()).data();
    if (!data) return res.status(404).json({ error: 'Attendance record not found' });

    const stamp = new Date().toISOString();
    await record.set({ checkOut: stamp, status: 'completed', updatedAt: stamp }, { merge: true });
    const staffDay = firestore.collection('employeeAttendance').doc(recordId);
    if ((await staffDay.get()).exists) await staffDay.set({ checkOut: stamp }, { merge: true });
    res.json({ success: true, checkOut: stamp });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getAttendanceSummaryFeed = async (req: Request, res: Response) => {
  try {
    const { memberId } = req.params;
    const summary = await db.getAttendanceSummary(memberId);
    res.json(summary || {});
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const createCheckIn = async (req: Request, res: Response) => {
  try {
    const { memberId, method, branch } = req.body;
    const members = await db.getMembers();
    
    // Find member by biometricId, deviceUserId, clientId, customId, memberId, phone, or name
    const mStr = String(memberId).toLowerCase().trim();
    let member = members.find(m => {
      const bioId = String(m.biometricId || '').toLowerCase().trim();
      const devId = String(m.deviceUserId || '').toLowerCase().trim();
      const cId = String(m.clientId || '').toLowerCase().trim();
      const custId = String(m.customId || '').toLowerCase().trim();
      const mId = String(m.memberId || '').toLowerCase().trim();
      const id = String(m.id || '').toLowerCase().trim();

      if (bioId && bioId === mStr) return true;
      if (devId && devId === mStr) return true;
      if (cId && cId === mStr) return true;
      if (custId && custId === mStr) return true;
      if (mId && (mId === mStr || mId.endsWith(`-${mStr}`) || mId.endsWith(`0${mStr}`))) return true;
      if (id && id === mStr) return true;
      if (m.phone && m.phone === mStr) return true;
      if (m.name && m.name.toLowerCase().trim() === mStr) return true;
      return false;
    });
    
    if (!member) {
      // DO NOT write attendance log for unmapped users (Requirement 3 & 15)
      latestPunchEvent = {
        id: 'punch_' + Date.now(),
        memberId: `unmapped_bio_${memberId}`,
        memberName: `Unmapped Biometric User #${memberId}`,
        memberCode: `ID #${memberId}`,
        status: 'unknown',
        unmapped: true,
        reason: `Biometric ID #${memberId} needs CRM mapping`,
        checkIn: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };

      return res.status(200).json({
        success: false,
        unmapped: true,
        biometricId: memberId,
        memberName: `Unmapped Biometric User #${memberId}`,
        message: 'Member not mapped'
      });
    }

    const todayStr = getKolkataDateString();
    const startDateStr = member.startDate || member.joinDate || todayStr;
    const expiryDateStr = member.expiryDate || member.membershipExpiryDate || '';
    const membershipStatuses = [member.status, member.membershipStatus].map(value => String(value || '').trim().toLowerCase());

    let status = 'granted';
    let reason = '';

    if (startDateStr && startDateStr > todayStr) {
      status = 'denied';
      const startObj = new Date(startDateStr);
      const todayObj = new Date(todayStr);
      const daysUntil = Math.ceil((startObj.getTime() - todayObj.getTime()) / (1000 * 60 * 60 * 24));
      reason = `Membership starts on ${startDateStr} (Starts in ${daysUntil} ${daysUntil === 1 ? 'day' : 'days'})`;
    } else if (membershipStatuses.includes('expired') || (expiryDateStr && String(expiryDateStr).slice(0, 10) < todayStr)) {
      status = 'denied';
      reason = 'Membership has expired';
    } else if (member.biometricBlocked === true || member.biometricBlockPending === true || membershipStatuses.some(value => ['blocked', 'blacklisted', 'inactive', 'suspended', 'cancelled', 'canceled'].includes(value))) {
      status = 'denied';
      reason = member.biometricBlockReason || 'Biometric access is blocked for this member';
    } else if (membershipStatuses.includes('frozen')) {
      status = 'denied';
      reason = 'Membership is frozen';
    }

    // Check Duplicate / Today Check-in for resolved member
    const logs = await db.getAttendance();
    const existingLog = logs.find((a: any) => a.memberId === member.id && (a.status === 'granted' || a.status === 'already_inside') && a.checkIn && String(a.checkIn).startsWith(todayStr));

    if (existingLog && status === 'granted') {
      latestPunchEvent = {
        id: 'punch_' + Date.now(),
        memberId: member.id,
        memberName: member.name,
        memberCode: member.memberId || 'AZ-2026-0001',
        avatarUrl: member.avatar || member.avatarUrl || '',
        plan: member.plan || 'Monthly Standard',
        trainer: member.trainer || 'No PT Assigned',
        expiryDate: member.expiryDate || '',
        status: 'already_inside',
        alreadyInside: true,
        reason: 'Already checked in today',
        firstCheckInTime: existingLog.checkIn,
        checkIn: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };

      return res.status(200).json({
        success: true,
        alreadyInside: true,
        member,
        firstCheckInTime: existingLog.checkIn,
        currentPunchTime: new Date().toISOString()
      });
    }

    const log = await db.addAttendance({
      memberId: member.id,
      memberName: member.name,
      checkIn: new Date().toISOString(),
      checkOut: null,
      method: method || 'biometric',
      branch: branch || member.branch || 'Mohali, Punjab',
      status,
      createdAt: new Date().toISOString()
    });

    latestPunchEvent = {
      id: log.id || 'punch_' + Date.now(),
      memberId: member.id,
      memberName: member.name,
      memberCode: member.memberId || 'AZ-2026-0001',
      avatarUrl: member.avatar || member.avatarUrl || '',
      plan: member.plan || 'Monthly Standard',
      trainer: member.trainer || 'No PT Assigned',
      expiryDate: member.expiryDate || '',
      status: log.status || status,
      reason,
      checkIn: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };

    if (status === 'denied') {
      return res.status(403).json({ success: false, access: 'denied', status: 'denied', reason, error: `Access Denied: ${reason}` });
    }

    // Biometric punches are unlocked by the persistent EasyBio service after
    // its authoritative membership check. Avoid opening a second session and
    // sending a duplicate pulse for those events.
    if (req.body?.method !== 'ESSL K90 Pro Biometric') {
      const deviceIp = process.env.EASYBIO_DEVICE_IP || '192.168.18.11';
      const devicePort = Number(process.env.EASYBIO_DEVICE_PORT || 4370);
      exec(`python -c "from zk import ZK; zk=ZK('${deviceIp}', port=${devicePort}, timeout=3); conn=zk.connect(); conn.unlock(3); conn.disconnect()"`, (err) => {
        if (err) console.warn('[CheckIn Gate Unlock Hardware Exec Warning]:', err.message);
        else console.log('[CheckIn Gate Unlock Success] Gate relay unlocked for member checkin.');
      });
    }

    res.status(201).json({ success: true, log, memberName: member.name });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const checkoutLog = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const log = await db.checkoutAttendance(id);
    if (!log) {
      return res.status(404).json({ error: 'Attendance log not found' });
    }
    res.json(log);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

let lastGateUnlockTime = 0;
let knownGateDevice = '';
const LOCAL_GATE_UNLOCK_URL = process.env.LOCAL_GATE_UNLOCK_URL || 'http://127.0.0.1:8765/unlock';

export function getLocalIpAddress(): string {
  try {
    const interfaces = os.networkInterfaces();
    for (const devName in interfaces) {
      const iface = interfaces[devName];
      if (!iface) continue;
      for (const alias of iface) {
        if (alias.family === 'IPv4' && !alias.internal && alias.address !== '127.0.0.1') {
          return alias.address;
        }
      }
    }
  } catch (e) {}
  return '127.0.0.1';
}

export const getGateStatus = async (req: Request, res: Response) => {
  try {
    const deviceIp = process.env.EASYBIO_DEVICE_IP || '192.168.18.11';
    const devicePort = Number(process.env.EASYBIO_DEVICE_PORT || 4370);
    const serverIp = getLocalIpAddress();
    const serverPort = process.env.PORT || '8000';
    const firestore = getFirestoreDb();
    const control = firestore ? (await firestore.collection('device_testing').doc('control').get()).data() : undefined;
    // In cloud mode the terminal calls cloud-server/, so it cannot be probed by
    // IP from here; its heartbeat says whether the terminal is there.
    const connected = control?.cloudMode === true
      ? control.esslConnected === true && Date.now() - Date.parse(control.lastHeartbeat || '') < 120000
      : await new Promise<boolean>((resolve) => {
      const socket = new net.Socket();
      let result = false;
      socket.setTimeout(1500);
      socket.once('connect', () => { result = true; socket.destroy(); });
      socket.once('error', () => socket.destroy());
      socket.once('timeout', () => socket.destroy());
      socket.once('close', () => resolve(result));
      socket.connect(devicePort, deviceIp);
    });

    res.json({
      device: 'EasyBio Access Control',
      ip: deviceIp,
      port: devicePort,
      connected,
      serverIp,
      serverPort,
      accessUrl: `http://${serverIp}:${serverPort}/gate-control`,
      timestamp: new Date().toISOString()
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const triggerGateUnlock = async (req: Request, res: Response) => {
  const now = Date.now();
  if (now - lastGateUnlockTime < 1000) {
    console.log('[GATE] Cooldown active. Rejecting rapid repeat unlock request.');
    return res.status(429).json({ success: false, status: 'COOLDOWN', message: 'Gate unlock in progress. Please wait 1 second before opening again.' });
  }

  const deviceIp = process.env.EASYBIO_DEVICE_IP || '192.168.18.11';
  const devicePort = Number(process.env.EASYBIO_DEVICE_PORT || 4370);
  const deviceId = process.env.EASYBIO_DEVICE_ID || 'dev_k90_main';
  const durationSeconds = 15;
  const requestId = randomUUID();
  const authenticatedUser = (req as any).user?.email || (req as any).user?.name || (req as any).user?.uid || 'Staff / Authorized LAN User';
  const firestore = getFirestoreDb();
  console.log('[GATE] Request received from ' + authenticatedUser);

  // Fast path: the local device service on this PC pulses the relay over its
  // live device connection and answers directly (~100ms). The Firestore
  // command queue below is only the fallback when that service is unreachable.
  lastGateUnlockTime = now;
  try {
    const localRes = await fetch(LOCAL_GATE_UNLOCK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, durationSeconds, source: authenticatedUser }),
      signal: AbortSignal.timeout(2500)
    });
    const local: any = await localRes.json().catch(() => ({}));
    if (localRes.ok && local.success) {
      console.log('[GATE] Local fast unlock acknowledged in ' + local.elapsedMs + 'ms.');
      return res.json({
        success: true, status: 'UNLOCK_COMMAND_ACKNOWLEDGED',
        message: 'EasyBio acknowledged the ' + durationSeconds + '-second gate relay command.',
        deviceIp, devicePort, durationSeconds, path: 'local', elapsedMs: local.elapsedMs,
        timestamp: new Date().toLocaleTimeString('en-IN')
      });
    }
    console.warn('[GATE] Local fast unlock unavailable (' + localRes.status + '): ' + (local.error || 'no detail') + '. Falling back to Firestore queue.');
  } catch (localErr: any) {
    console.warn('[GATE] Local fast unlock unreachable: ' + localErr.message + '. Falling back to Firestore queue.');
  }

  console.log('[GATE] Device IP: ' + deviceIp);
  console.log('[GATE] Device Port: ' + devicePort);
  console.log('[GATE] Connecting through the existing local device service...');
  if (!firestore) {
    console.error('[GATE ERROR] Firebase/device service bridge is unavailable.');
    return res.status(503).json({ success: false, status: 'DEVICE_SERVICE_UNAVAILABLE', message: 'Local EasyBio device service is unavailable.' });
  }

  const deviceRef = firestore.collection('devices').doc(deviceId);
  try {
    // Looked up once only: every database round trip delays the door.
    if (knownGateDevice !== deviceId && !(await deviceRef.get()).exists) {
      console.error('[GATE ERROR] Existing device record ' + deviceId + ' is missing.');
      return res.status(503).json({ success: false, status: 'DEVICE_SERVICE_UNAVAILABLE', message: 'The EasyBio device is not registered with the local device service.' });
    }

    knownGateDevice = deviceId;
    console.log('[GATE] Connected to local device service.');
    console.log('[GATE] Sending relay/door unlock command...');
    lastGateUnlockTime = now;
    await deviceRef.set({
      unlockPending: true,
      unlockRequestId: requestId,
      unlockDurationSeconds: durationSeconds,
      unlockStatus: 'pending',
      unlockRequestedAt: new Date().toISOString(),
      unlockRequestedBy: authenticatedUser,
      unlockExpiresAt: new Date(Date.now() + 30000).toISOString()
    }, { merge: true });

    const result = await new Promise<{ status: 'success' | 'failed' | 'timeout'; message?: string }>((resolve) => {
      let settled = false;
      let unsubscribe: (() => void) | undefined;
      const finish = (value: { status: 'success' | 'failed' | 'timeout'; message?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (unsubscribe) unsubscribe();
        resolve(value);
      };
      const timer = setTimeout(() => finish({ status: 'timeout', message: 'No relay command acknowledgement was received from the local device service.' }), 20000);
      unsubscribe = deviceRef.onSnapshot((snapshot) => {
        const data = snapshot.data();
        if (!data || data.unlockRequestId !== requestId) return;
        if (data.unlockStatus === 'success') finish({ status: 'success', message: data.unlockResult || 'Device acknowledged the relay command.' });
        if (data.unlockStatus === 'failed') finish({ status: 'failed', message: data.unlockError || 'Device rejected the relay command.' });
      }, (error) => finish({ status: 'failed', message: 'Device acknowledgement read failed: ' + error.message }));
    });

    if (result.status !== 'success') {
      console.error('[GATE ERROR] ' + result.status.toUpperCase() + ': ' + result.message);
      await deviceRef.set({
        unlockPending: false,
        unlockStatus: result.status,
        unlockError: result.message,
        unlockExpiresAt: new Date().toISOString()
      }, { merge: true }).catch(() => {});
      await db.addDeviceLog({
        deviceId, deviceName: 'Access Control', level: 'ERROR',
        message: '[GATE ERROR] Relay command ' + result.status + ': ' + result.message
      }).catch(() => {});
      return res.status(result.status === 'timeout' ? 504 : 502).json({
        success: false, status: result.status === 'timeout' ? 'DEVICE_ACK_TIMEOUT' : 'RELAY_COMMAND_FAILED',
        message: result.message, deviceIp, devicePort
      });
    }

    console.log('[GATE] Device response: ' + result.message);
    console.log('[GATE] Relay command result: SUCCESS');
    await db.addDeviceLog({
      deviceId, deviceName: 'Access Control', level: 'SUCCESS',
      message: '[GATE] EasyBio acknowledged ' + durationSeconds + '-second relay command (' + deviceIp + ':' + devicePort + ').'
    });
    return res.json({
      success: true, status: 'UNLOCK_COMMAND_ACKNOWLEDGED',
      message: 'EasyBio acknowledged the ' + durationSeconds + '-second gate relay command.',
      deviceIp, devicePort, durationSeconds, timestamp: new Date().toLocaleTimeString('en-IN')
    });
  } catch (error: any) {
    console.error('[GATE ERROR] ' + error.message);
    await db.addDeviceLog({
      deviceId, deviceName: 'Access Control', level: 'ERROR',
      message: '[GATE ERROR] ' + error.message
    }).catch(() => {});
    if (!res.headersSent) return res.status(502).json({ success: false, status: 'CONNECTION_FAILED', message: error.message, deviceIp, devicePort });
  }
};
export const getAccessLogs = async (req: Request, res: Response) => {
  try {
    const list = await db.getAccessLogs();
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const getDoorStatus = async (req: Request, res: Response) => {
  try {
    const list = await db.getDoorStatus();
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};
