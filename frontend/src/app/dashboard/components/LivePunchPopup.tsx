'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import API from '@/services/api';
import toast from '@/lib/toast';
import { useGymStore } from '@/store';
import { resolveAvatarUrl } from '@/lib/avatar';
import { memberLabel, memberNumber } from '@/lib/memberNumber';

const LOOKS: Record<string, { title: string; color: string }> = {
  granted: { title: 'Welcome', color: '#16a34a' },
  already_inside: { title: 'Already inside', color: '#2563eb' },
  checked_out: { title: 'Checked out', color: '#2563eb' },
  expired: { title: 'Membership expired', color: '#dc2626' },
  frozen: { title: 'Membership frozen', color: '#d97706' },
  denied: { title: 'Access blocked', color: '#dc2626' },
  unmapped: { title: 'Unknown fingerprint', color: '#d97706' },
};

/** Shows every scan at the gate on any screen that has the CRM open. */
export default function LivePunchPopup({ onPunch }: { onPunch?: () => void }) {
  const { members, fetchMembers, updateMember } = useGymStore();
  const [punch, setPunch] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const lastId = useRef('');
  const openedAt = useRef(Date.now());
  const sound = useRef(onPunch);
  sound.current = onPunch;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const { data } = await API.get('/attendance/live-punch', { params: { seen: lastId.current } });
          const next = data?.punch;
          if (next?.id && next.id !== lastId.current) {
            lastId.current = next.id;
            // Compare with the server clock, so a wrong PC clock does not hide scans.
            const age = Date.parse(data.serverTime) - Date.parse(next.timestamp);
            if (age < 30000 || Date.parse(next.timestamp) > openedAt.current) {
              setSearch('');
              setPunch(next);
              sound.current?.();
            }
          }
        } catch {
          // The next poll tries again.
        }
      }
      if (!stopped) timer = setTimeout(poll, 2500);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const unmapped = punch?.status === 'unmapped';

  useEffect(() => {
    if (!punch) return;
    if (unmapped) {
      fetchMembers();
      return; // Stays open until staff map it or close it.
    }
    const timer = setTimeout(() => setPunch(null), 6000);
    return () => clearTimeout(timer);
  }, [punch, unmapped, fetchMembers]);

  const map = useCallback(async (member: any) => {
    setSaving(true);
    try {
      await updateMember(member.id, { biometricId: punch.biometricId, deviceUserId: punch.biometricId });
      await fetchMembers();
      toast.success(`ID #${punch.biometricId} mapped to ${member.name}`);
      setPunch(null);
    } catch {
      toast.error('Could not map this ID. Please try again.');
    } finally {
      setSaving(false);
    }
  }, [punch, updateMember, fetchMembers]);

  if (!punch) return null;
  const look = LOOKS[punch.status] || LOOKS.denied;
  const query = search.trim().toLowerCase();
  const matches = unmapped && query.length >= 2
    ? members.filter((m: any) => `${m.name || ''} ${m.phone || ''} ${m.memberId || ''}`.toLowerCase().includes(query)).slice(0, 6)
    : [];

  return (
    <div role="alert" style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 200, width: 'min(360px, calc(100vw - 32px))', background: '#fff', color: '#0f172a', borderRadius: 16, boxShadow: '0 20px 50px rgba(0,0,0,.3)', overflow: 'hidden' }}>
      <div style={{ background: look.color, color: '#fff', padding: '10px 16px', display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}>
        <span>{look.title}</span>
        <button type="button" onClick={() => setPunch(null)} aria-label="Close" style={{ cursor: 'pointer' }}>✕</button>
      </div>
      <div style={{ padding: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={resolveAvatarUrl(punch)}
          onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = '/gym_logo_small.png'; }}
          alt={punch.memberName}
          width={96}
          height={96}
          style={{ width: 96, height: 96, borderRadius: 16, objectFit: 'cover', flexShrink: 0, border: `3px solid ${look.color}`, background: '#f1f5f9' }}
        />
        <div style={{ fontSize: 13 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{punch.memberName}</div>
          <div>{[memberNumber(punch) ? memberLabel(punch) : punch.memberCode, punch.plan].filter(Boolean).join(' · ')}</div>
          {punch.expiryDate ? <div>Expiry: {punch.expiryDate}</div> : null}
          {punch.reason ? <div style={{ color: look.color, fontWeight: 700 }}>{punch.reason}</div> : null}
          <div style={{ color: '#64748b' }}>{new Date(punch.timestamp).toLocaleTimeString('en-IN')}</div>
        </div>
      </div>
      {unmapped ? (
        <div style={{ padding: '0 16px 16px', fontSize: 13 }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Map to member: name or phone" style={{ width: '100%', padding: 8, border: '1px solid #cbd5e1', borderRadius: 8 }} />
          {matches.map((m: any) => (
            <button type="button" key={m.id} disabled={saving} onClick={() => map(m)} style={{ display: 'block', width: '100%', textAlign: 'left', padding: 8, borderBottom: '1px solid #e2e8f0', cursor: 'pointer' }}>
              {m.name} · {m.phone}{m.biometricId ? ` · now #${m.biometricId}` : ''}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
