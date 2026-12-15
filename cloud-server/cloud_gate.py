"""Alpha Zone cloud gate server.

The ESSL terminal connects to this server itself (ADMS / "Cloud Server" mode),
so no PC is needed at the gym. The CRM talks to it through the same Firestore
documents the old device_service.py used, and / serves a small control panel.

The terminal opens the door on its own for every user it holds. Blocking a
member therefore means removing them from the terminal, after their
fingerprint has been backed up here so that unblocking can put it back.
"""
import base64
import hmac
import html
import json
import logging
import os
import threading
import time
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

BASE_DIR = Path(__file__).resolve().parent
MAX_BODY = 10 * 1024 * 1024
LONG_POLL = 5  # Seconds; short, so a terminal waiting here does not delay its scans for long.
ATTENDANCE_MAX_AGE = timedelta(days=7)  # Scans held by the terminal during an internet cut.


def utc_iso(moment=None):
    return (moment or datetime.now(timezone.utc)).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'


def clean(value, length=24):
    """Device commands are tab/newline delimited; keep both out of values."""
    return ''.join(c for c in str(value or '') if c.isprintable()).strip()[:length]


def valid_pin(value):
    text = str(value or '').strip()
    return str(int(text)) if text.isdigit() and 1 <= int(text) <= 65535 else None


def fields_of(line):
    pairs = (part.split('=', 1) for part in line.split('\t') if '=' in part)
    return {key.strip().lower(): value for key, value in pairs}


def parse_membership_date(value):
    if not value:
        return None
    try:
        if callable(getattr(value, 'date', None)):
            return value.date()
        if isinstance(value, (int, float)):
            return datetime.fromtimestamp(value / 1000 if value > 10_000_000_000 else value).date()
        return datetime.strptime(str(value).strip()[:10], '%Y-%m-%d').date()
    except (TypeError, ValueError):
        return None


def membership_allows_access(data, today, explicit_unblock=False):
    """Same rules as membership_allows_terminal_access in device_service.py."""
    statuses = {str(data.get(k) or '').strip().casefold() for k in ('status', 'membershipStatus')}
    unblocking = (explicit_unblock and data.get('biometricBlockPending') is True
                  and data.get('biometricBlockAction') == 'unblock')
    if ((data.get('biometricBlocked') is True and not unblocking)
            or data.get('isBlocked') is True or data.get('blacklisted') is True
            or statuses & {'blocked', 'blacklisted', 'frozen', 'expired', 'inactive',
                           'suspended', 'cancelled', 'canceled'}):
        return False
    start = parse_membership_date(data.get('startDate') or data.get('membershipStartDate') or data.get('joinDate'))
    expiry = parse_membership_date(data.get('expiryDate') or data.get('membershipExpiryDate') or data.get('endDate'))
    return not (start and today < start) and not (expiry and today > expiry)


EXPLICIT_HOLDS = {'frozen', 'blocked', 'blacklisted', 'suspended', 'cancelled', 'canceled'}


def staff_hold(data):
    """Freeze / block actions taken by staff; enforced even when auto block is off."""
    statuses = {str(data.get(k) or '').strip().casefold() for k in ('status', 'membershipStatus')}
    return bool(statuses & EXPLICIT_HOLDS) or data.get('isBlocked') is True or data.get('blacklisted') is True


class State:
    """Data that must survive a restart, including fingerprint templates."""

    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.RLock()
        self.users, self.templates, self.blocked, self.stamps, self.seen = {}, {}, {}, {}, {}
        self.doomed = {}  # IDs to delete once the terminal is reachable
        if self.path.exists():
            saved = json.loads(self.path.read_text(encoding='utf-8'))
            for name in ('users', 'templates', 'blocked', 'stamps', 'seen', 'doomed'):
                getattr(self, name).update(saved.get(name, {}))

    def save(self):
        with self.lock:
            data = {n: getattr(self, n) for n in ('users', 'templates', 'blocked', 'stamps', 'seen', 'doomed')}
            temp = self.path.with_suffix('.tmp')
            descriptor = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(descriptor, 'w', encoding='utf-8') as handle:
                json.dump(data, handle)
            os.replace(temp, self.path)


class Command:
    def __init__(self, number, text, ttl):
        self.number, self.text = number, text
        self.expires = time.monotonic() + ttl
        self.done = threading.Event()
        self.code = None


class Bridge:
    def __init__(self, state, db=None, device_id='dev_k90_main', auto_block=False,
                 tz_minutes=330, branch='Main Branch'):
        self.state, self.db = state, db
        self.device_id, self.auto_block, self.branch = device_id, auto_block, branch
        self.tz = timezone(timedelta(minutes=tz_minutes))
        self.tz_minutes = tz_minutes
        self.lock = threading.Lock()
        self.template_arrived = threading.Condition()
        self.queued, self.sent = [], {}
        # The terminal's "any command?" request is held open so a command leaves at once.
        self.work, self.poll = threading.Condition(self.lock), 0
        self.next_number = int(time.time())
        self.last_seen = 0.0
        self.device_ip = self.serial = ''
        self.records = {'members': {}, 'employees': {}}
        self.records_ready = set()
        self.retry_after = {}
        self.access_lock = threading.Lock()
        self.events = []
        self.claimed = set()
        self.roster_changed = threading.Event()
        self.asked_for_users = False

    # ── device command queue ────────────────────────────────────────────
    def log(self, message):
        logging.info(message)
        self.events = (self.events + [f'{datetime.now(self.tz):%d-%m %H:%M:%S}  {message}'])[-30:]

    def online(self):
        return time.time() - self.last_seen < 60

    def claim(self, key):
        """True only for the first caller, so one CRM request runs once."""
        with self.lock:
            if key in self.claimed:
                return False
            self.claimed.add(key)
            return True

    def has_card(self, pin):
        return bool(self.state.users.get(pin, {}).get('card', '').strip('[] 0'))

    def run(self, text, timeout=30):
        """Sends one command to the terminal and waits for its result."""
        if not self.online():
            raise RuntimeError('Device is offline: it has not contacted the cloud server.')
        with self.lock:
            self.next_number += 1
            command = Command(self.next_number, text, timeout)
            # A person is standing at the door: it goes ahead of any backlog.
            self.queued.insert(0 if text == 'AC_UNLOCK' else len(self.queued), command)
            self.work.notify_all()
        name = text.split()[0] if not text.startswith('DATA') else ' '.join(text.split()[:3])
        if not command.done.wait(timeout):
            with self.lock:
                if command in self.queued:
                    self.queued.remove(command)
                self.sent.pop(command.number, None)
            raise RuntimeError(f'Device did not answer {name} within {int(timeout)}s.')
        if command.code is None or command.code < 0:
            raise RuntimeError(f'Device rejected {name} (code {command.code}).')

    def take_commands(self, hold=0):
        with self.work:
            self.poll += 1
            mine = self.poll
            self.work.notify_all()  # An older waiting request is abandoned.
            self.work.wait_for(lambda: self.queued or self.poll != mine, hold)
            if self.poll != mine:
                return 'OK'  # Never give commands to a connection the terminal left.
            now = time.monotonic()
            ready = [c for c in self.queued if c.expires > now]
            self.queued = []
            for command in ready:
                self.sent[command.number] = command
        return ''.join(f'C:{c.number}:{c.text}\n' for c in ready) or 'OK'

    def command_results(self, body):
        for line in body.splitlines():
            values = parse_qs(line.strip())
            try:
                number, code = int(values['ID'][0]), int(values['Return'][0])
            except (KeyError, ValueError):
                continue
            with self.lock:
                command = self.sent.pop(number, None)
            if command:
                command.code = code
                command.done.set()

    def request_users(self):
        """Once per run, asks the terminal to upload everyone it already holds."""
        with self.lock:
            if self.asked_for_users:
                return
            self.asked_for_users = True
            for text in ('DATA QUERY USERINFO', 'DATA QUERY FINGERTMP'):
                self.next_number += 1
                self.queued.append(Command(self.next_number, text, 600))

    def publish_users(self, pins):
        """Keeps the CRM's deviceUsers list in step with the terminal."""
        if self.db is None:
            return
        for pin in pins:
            ref = self.db.collection('deviceUsers').document(f'dev_{self.device_id}_usr_{pin}')
            user = self.state.users.get(pin)
            if user is None and pin not in self.state.templates:
                ref.delete()
                continue
            user = user or {}
            count = len(self.state.templates.get(pin, {}))
            status = 'Blocked' if pin in self.state.blocked else 'Enrolled' if count else 'Card Only' if self.has_card(pin) else 'No Fingerprint'
            ref.set({'deviceId': self.device_id, 'deviceName': 'ESSL K90 Pro', 'userId': int(pin), 'uid': int(pin),
                     'userName': user.get('name', ''), 'privilege': int(user.get('pri') or 0),
                     'fingerprintsCount': count, 'enrollmentStatus': status, 'lastActivity': utc_iso()}, merge=True)

    # ── data uploaded by the terminal ───────────────────────────────────
    def device_data(self, body):
        """Stores user records and fingerprint templates sent by the terminal."""
        changed = set()
        for line in body.splitlines():
            kind, _, rest = line.partition(' ')
            values = fields_of(rest)
            pin = valid_pin(values.get('pin'))
            if not pin:
                continue
            if kind == 'USER':
                with self.state.lock:
                    self.state.users[pin] = {k: values.get(k, '') for k in ('name', 'pri', 'passwd', 'card', 'grp')}
                changed.add(pin)
            elif kind == 'FP' and values.get('tmp'):
                with self.state.lock:
                    self.state.templates.setdefault(pin, {})[values.get('fid', '0')] = {
                        'size': values.get('size') or str(len(base64.b64decode(values['tmp']))),
                        'valid': values.get('valid', '1'),
                        'tmp': values['tmp'],
                    }
                changed.add(pin)
        if changed:
            self.state.save()
            with self.template_arrived:
                self.template_arrived.notify_all()
            try:
                self.publish_users(changed)
            except Exception as error:
                logging.error(f'Could not update the CRM device user list: {error}')

    def wait_for_template(self, pin, fid, previous, timeout):
        """Waits for a template that differs from the one held before."""
        def fresh():
            current = self.state.templates.get(pin, {})
            if fid is None:
                return bool(current)
            return fid in current and current[fid]['tmp'] != previous
        with self.template_arrived:
            return self.template_arrived.wait_for(fresh, timeout)

    # ── terminal operations ─────────────────────────────────────────────
    def open_gate(self):
        self.run('AC_UNLOCK', 15)
        self.log('Gate open command accepted by the device.')

    def put_user(self, pin, name):
        known = self.state.users.get(pin, {})
        parts = [f'PIN={pin}', f"Name={clean(name or known.get('name'))}", f"Pri={known.get('pri') or 0}"]
        for key, label in (('passwd', 'Passwd'), ('card', 'Card'), ('grp', 'Grp')):
            if known.get(key):
                parts.append(f'{label}={known[key]}')
        self.run('DATA UPDATE USERINFO ' + '\t'.join(parts))
        with self.state.lock:
            self.state.users[pin] = {**known, 'name': clean(name or known.get('name')), 'pri': known.get('pri') or '0'}
        self.state.save()

    def enroll(self, pin, name, fid=0, progress=lambda status, message: None):
        pin = valid_pin(pin)
        if not pin or not 0 <= int(fid) <= 9:
            raise RuntimeError('Biometric ID must be 1..65535 and finger 0..9.')
        held = self.state.templates.get(pin, {})
        if str(fid) in held:
            # Keep the working finger; put the new scan in a free slot.
            fid = next((n for n in range(10) if str(n) not in held), fid)
        fid = str(fid)
        previous = held.get(fid, {}).get('tmp')
        progress('connecting', 'Sending the user to the device...')
        self.put_user(pin, name)
        progress('scanning', 'Place the finger on the device 3 times.')
        self.run(f'ENROLL_FP PIN={pin}\tFID={fid}\tRETRY=3\tOVERWRITE=1', 90)
        if not self.wait_for_template(pin, fid, previous, 90):
            raise RuntimeError('The device did not send a new fingerprint. Scan was not completed.')
        with self.state.lock:
            self.state.blocked.pop(pin, None)
        self.state.save()
        self.publish_users([pin])
        self.log(f'Fingerprint enrolled for ID {pin} ({clean(name)}).')
        return int(fid)

    def block(self, pin, by='manual'):
        pin = valid_pin(pin)
        if not pin:
            raise RuntimeError('Invalid biometric ID.')
        with self.access_lock:
            if pin in self.state.blocked:
                if by == 'manual':  # A manual block must outlive a renewal.
                    self.state.blocked[pin]['by'] = by
                    self.state.save()
                return
            try:  # Refresh the backup so fingers added at the terminal are kept.
                self.run(f'DATA QUERY FINGERTMP PIN={pin}', 20)
            except RuntimeError as error:
                logging.warning(error)
            if not self.wait_for_template(pin, None, None, 10) and not self.has_card(pin):
                raise RuntimeError(f'No fingerprint backup for ID {pin}, so it was NOT removed from the device.')
            self.run(f'DATA DELETE USERINFO PIN={pin}')
            with self.state.lock:
                self.state.blocked[pin] = {'at': utc_iso(), 'by': by}
            self.state.save()
        self.publish_users([pin])
        self.log(f'ID {pin} blocked (removed from device, fingerprint saved on server).')

    def unblock(self, pin, name=''):
        pin = valid_pin(pin)
        if not pin:
            raise RuntimeError('Invalid biometric ID.')
        with self.access_lock:
            self.put_user(pin, name)
            templates = self.state.templates.get(pin, {})
            for fid, item in templates.items():
                self.run(f"DATA UPDATE FINGERTMP PIN={pin}\tFID={fid}\tSize={item['size']}"
                         f"\tValid={item['valid']}\tTMP={item['tmp']}")
            if not templates and not self.has_card(pin):
                raise RuntimeError(f'ID {pin} added to the device, but no saved fingerprint. Enroll again.')
            with self.state.lock:
                self.state.blocked.pop(pin, None)
            self.state.save()
        self.publish_users([pin])
        self.log(f'ID {pin} unblocked.')

    def move_user(self, old, new, name, remove_old=False):
        """Puts a person's saved fingerprints under a new ID. The old ID stays unless remove_old is set,
        and is removed only after the new one is fully written."""
        if not old or not new or old == new:
            raise RuntimeError('Old and new IDs are both required and must differ.')
        if old in self.state.blocked or new in self.state.blocked:
            raise RuntimeError('One of these IDs is blocked; unblock it first.')
        with self.access_lock:
            saved = dict(self.state.templates.get(old, {}))
            if old not in self.state.users and not saved:
                raise RuntimeError(f'ID {old} is not known to the server. Read users from the machine first.')
            if self.state.templates.get(new):
                raise RuntimeError(f'ID {new} already has a fingerprint; nothing was changed.')
            self.put_user(new, name or self.state.users.get(old, {}).get('name'))
            for fid, item in saved.items():
                self.run(f"DATA UPDATE FINGERTMP PIN={new}\tFID={fid}\tSize={item['size']}"
                         f"\tValid={item['valid']}\tTMP={item['tmp']}")
            with self.state.lock:
                if saved:
                    self.state.templates[new] = {fid: dict(item) for fid, item in saved.items()}
            self.state.save()
        self.publish_users([new])
        self.log(f'ID {old} copied to ID {new} ({clean(name)}), {len(saved)} fingerprint(s).')
        if remove_old:
            self.delete(old)

    def delete(self, pin):
        pin = valid_pin(pin)
        if not pin:
            raise RuntimeError('Invalid biometric ID.')
        with self.access_lock:
            self.run(f'DATA DELETE USERINFO PIN={pin}')
            with self.state.lock:
                for store in (self.state.users, self.state.templates, self.state.blocked, self.state.doomed):
                    store.pop(pin, None)
            self.state.save()
        self.publish_users([pin])
        self.log(f'ID {pin} deleted from device and server.')

    # ── attendance ──────────────────────────────────────────────────────
    def find_record(self, pin):
        for collection in ('members', 'employees'):
            for doc_id, data in list(self.records[collection].items()):
                if pin in (valid_pin(data.get('biometricId')), valid_pin(data.get('deviceUserId'))):
                    return collection, doc_id, data
        return None, None, None

    def attendance(self, body):
        if self.db is not None and not {'members', 'employees'} <= self.records_ready:
            raise RuntimeError('CRM roster is still loading; the device will send again.')
        for line in body.splitlines():
            columns = line.split('\t')
            pin = valid_pin(columns[0]) if len(columns) > 1 else None
            if not pin:
                continue
            try:
                local = datetime.strptime(columns[1].strip(), '%Y-%m-%d %H:%M:%S').replace(tzinfo=self.tz)
            except ValueError:
                continue
            key = f'{pin}_{columns[1].strip()}'
            age = datetime.now(self.tz) - local
            if key in self.state.seen or age > ATTENDANCE_MAX_AGE:
                continue
            if age < -timedelta(hours=1):
                self.log(f'Ignored a scan dated {local:%Y-%m-%d %H:%M}: check the date and time on the machine.')
                continue
            self.record_punch(pin, local)
            with self.state.lock:
                self.state.seen[key] = time.time()
                cutoff = time.time() - 8 * 86400
                for old in [k for k, v in self.state.seen.items() if v < cutoff]:
                    del self.state.seen[old]
            self.state.save()

    def record_punch(self, pin, local):
        collection, doc_id, data = self.find_record(pin)
        # For an unlinked ID, the name typed into the machine helps staff map it.
        held = str((self.state.users.get(pin) or {}).get('name') or '').strip()
        name = data.get('name', 'Gym Member') if data else (f'{held} (machine ID {pin})' if held else f'Unmapped Biometric User #{pin}')
        member_id = doc_id or f'unmapped_{pin}'
        status, reason = 'granted', ''
        if not data:
            status = 'unmapped'
        elif not membership_allows_access(data, local.date()):
            expiry = parse_membership_date(data.get('expiryDate') or data.get('membershipExpiryDate') or data.get('endDate'))
            frozen = 'frozen' in {str(data.get(k) or '').casefold() for k in ('status', 'membershipStatus')}
            status = 'frozen' if frozen else 'expired' if expiry and local.date() > expiry else 'denied'
            reason = {'frozen': 'Membership is frozen', 'expired': 'Membership has expired'}.get(status, 'Access is blocked')
        self.log(f'Punch: {name} (ID {pin}) {status}')
        if self.db is None:
            return
        stamp = utc_iso(local.astimezone(timezone.utc))
        day_id = f'att_{member_id}_{local:%Y-%m-%d}'
        data = data or {}
        record = {
            'docId': day_id, 'attendanceId': day_id, 'fingerprint': f'{self.device_id}_{pin}_{stamp[:16]}',
            'memberId': member_id, 'biometricId': pin, 'deviceUserId': pin, 'memberName': name,
            'memberCode': data.get('memberId', f'ID #{pin}'),
            'avatarUrl': data.get('avatarUrl') or data.get('avatar') or '',
            'deviceId': self.device_id, 'deviceName': 'Main Gate', 'branch': self.branch,
            'timestamp': stamp, 'checkIn': stamp, 'checkOut': None, 'status': status, 'reason': reason,
            'method': 'biometric', 'membership': data.get('plan', 'Standard Membership'), 'createdAt': stamp,
        }
        live = {'id': f'{pin}_{stamp}', 'timestamp': stamp, 'biometricId': pin, 'status': status, 'reason': reason,
                'memberName': name, 'memberId': '' if collection is None else doc_id,
                'collection': collection or '', 'memberCode': record['memberCode'],
                'avatarUrl': record['avatarUrl'], 'plan': data.get('plan') or data.get('role') or '',
                'expiryDate': str(data.get('expiryDate') or data.get('membershipExpiryDate') or '')[:10],
                'phone': data.get('phone', '')}
        day = self.db.collection('attendance').document(day_id)
        existing = day.get()
        before = (existing.to_dict() or {}) if existing.exists else {}
        # A later scan on the same day never moves the check-in time, whatever the
        # membership status; renewing during the day turns the entry into a visit.
        if before.get('checkIn') and status != 'unmapped':
            live['firstCheckIn'] = before['checkIn']
            if status == 'granted':
                live['status'] = 'already_inside'
            if status == 'granted' and before.get('status') not in ('granted', 'completed'):
                day.set({'status': 'granted', 'reason': ''}, merge=True)
            start = datetime.fromisoformat(str(before['checkIn']).replace('Z', '+00:00'))
            start = start if start.tzinfo else start.replace(tzinfo=timezone.utc)
            if (local - start).total_seconds() >= 600:
                day.set({'checkOut': stamp, 'updatedAt': stamp,
                         **({'status': 'completed'} if status == 'granted' else {})}, merge=True)
                if status == 'granted':
                    live['status'] = 'checked_out'
        else:
            day.set(record, merge=True)
            self.db.collection('attendance_logs').document(
                f'log_{self.device_id}_{pin}_{int(local.timestamp())}').set(record)
        if collection == 'employees':
            staff = self.db.collection('employeeAttendance').document(f'att_{doc_id}_{local:%Y-%m-%d}')
            earlier = staff.get()
            if earlier.exists:
                first = datetime.fromisoformat((earlier.to_dict() or {})['checkIn'].replace('Z', '+00:00'))
                if (local - first).total_seconds() >= 600:  # A double tap is not leaving.
                    staff.set({'checkOut': stamp}, merge=True)
            else:
                staff.set({'employeeId': doc_id, 'employeeName': name, 'biometricId': pin, 'date': f'{local:%Y-%m-%d}',
                           'timestamp': stamp, 'checkIn': stamp, 'checkOut': None, 'method': 'biometric'})
        self.db.collection('device_testing').document('live_punch').set(live)
        self.db.collection('device_testing').document('control').set({'lastPunchDetails': {
            'biometricId': pin, 'timestamp': f'{local:%Y-%m-%d %H:%M:%S}',
            'device': 'Main Gate', 'syncResult': 'Success' if status == 'granted' else 'Failed'}}, merge=True)

    # ── CRM commands (same Firestore contract as device_service.py) ─────
    def handle_unlock(self, data):
        request_id = data.get('unlockRequestId') or 'legacy'
        if not data.get('unlockPending') or not self.claim(f'unlock:{request_id}'):
            return
        ref = self.db.collection('devices').document(self.device_id)

        def finish(status, **extra):
            ref.set({'unlockPending': False, 'unlockStatus': status,
                     'unlockCompletedAt': utc_iso(), **extra}, merge=True)
        try:
            expires = data.get('unlockExpiresAt')
            if expires and datetime.fromisoformat(str(expires).replace('Z', '+00:00')) <= datetime.now(timezone.utc):
                return finish('failed', unlockError='Unlock request expired before the device processed it.')
            self.open_gate()  # Nothing is written first: every write delays the door.
            if data.get('unlockRequestedAt'):
                asked = datetime.fromisoformat(str(data['unlockRequestedAt']).replace('Z', '+00:00'))
                self.log(f'Gate answered {(datetime.now(timezone.utc) - asked).total_seconds():.2f}s after the button.')
            finish('success', unlockResult='Device acknowledged the gate open command.', unlockError=None)
        except Exception as error:
            self.log(f'Gate open failed: {error}')
            finish('failed', unlockError=str(error))

    def handle_command(self, doc_id, data):
        if data.get('status') != 'pending' or not self.claim(f'command:{doc_id}'):
            return
        ref = self.db.collection('biometric_enrollment').document(doc_id)

        def push(status, message, **extra):
            ref.set({'status': status, 'message': message, 'updatedAt': utc_iso(), **extra}, merge=True)

        command = data.get('command')
        member_id = str(data.get('memberId') or '').strip()
        name = data.get('memberName') or 'Gym Member'
        pin = valid_pin(data.get('biometricId'))
        collection = data.get('targetCollection')
        if collection not in ('members', 'employees'):
            collection = 'employees' if data.get('isEmployee') or data.get('targetType') == 'EMPLOYEE' else 'members'
        try:
            if command == 'reboot':
                self.run('REBOOT', 20)
                return push('success', 'The machine is restarting. It reconnects in about a minute.')
            if command == 'read_users':
                if not self.online():
                    raise RuntimeError('Device is offline: it has not contacted the cloud server.')
                with self.lock:
                    self.asked_for_users = False
                self.request_users()
                return push('success', 'The machine is sending its user list again.')
            if not pin:
                raise RuntimeError('Biometric ID must be 1..65535.')
            target = self.db.collection(collection).document(member_id) if member_id else None
            if command == 'enroll_fingerprint':
                created = str(data.get('createdAt') or '')
                if created and datetime.fromisoformat(created.replace('Z', '+00:00')) < datetime.now(timezone.utc) - timedelta(minutes=10):
                    raise RuntimeError('Old enrollment request; start it again from the CRM.')
                fid = self.enroll(pin, name, data.get('fingerIndex') or 0,
                                  lambda status, message: push(status, message, scan=0))
                now = utc_iso()
                target.set({'biometricId': int(pin), 'deviceUserId': pin, 'biometricEnrolled': True,
                            'fingerprintStatus': 'ENROLLED', 'fingerprintEnrolled': True,
                            'fingerprintEnrolledAt': now, 'fingerprintDeviceId': self.device_id,
                            'fingerprintMappingSource': 'CLOUD_ENROLLMENT', 'lastBiometricSync': now}, merge=True)
                self.db.collection('biometric_profiles').document(member_id).set(
                    {'memberId': member_id, 'memberName': name, 'biometricId': int(pin), 'fingerIndex': fid,
                     'fingerprintStatus': 'ENROLLED', 'enrollmentDate': now, 'lastSync': now}, merge=True)
                push('success', f'Fingerprint enrolled for device user {pin}.', scan=3, biometricId=pin,
                     deviceEnrolled=True, templateVerified=True, completedAt=now)
            elif command == 'set_user_access':
                self.set_access(doc_id, target, pin, name, data.get('enabled') is True, push)
            elif command == 'delete_biometric':
                try:
                    self.delete(pin)
                except RuntimeError as error:  # Offline or busy: keep trying, never forget a removal.
                    with self.state.lock:
                        self.state.doomed[pin] = utc_iso()
                    self.state.save()
                    self.log(str(error))
                    return push('success', f'{name} will be removed as soon as the device connects.')
                if target and target.get().exists:
                    target.set({'biometricEnrolled': False, 'fingerprintStatus': 'not_enrolled'}, merge=True)
                push('success', f'Biometric data deleted for {name}')
            elif command == 'sync_to_device':
                if pin in self.state.blocked:
                    raise RuntimeError('This ID is blocked; unblock it instead of syncing.')
                self.put_user(pin, name)
                saved = self.state.templates.get(pin, {})
                for fid, item in saved.items():  # Fingers kept on the server go back too.
                    self.run(f"DATA UPDATE FINGERTMP PIN={pin}\tFID={fid}\tSize={item['size']}"
                             f"\tValid={item['valid']}\tTMP={item['tmp']}")
                self.publish_users([pin])
                push('success', f'{name} sent to the machine' + (' with fingerprint.' if saved else '. No saved fingerprint: enroll one.'))
            elif command == 'move_user':
                self.move_user(valid_pin(data.get('fromPin')), pin, name, bool(data.get('removeOld')))
                push('success', f'{name} moved from ID {data.get("fromPin")} to ID {pin}.')
            else:
                push('failed', f'Unsupported command: {command}')
        except Exception as error:
            self.log(f'{command} failed for {name}: {error}')
            push('failed', str(error))

    def set_access(self, command_id, target, pin, name, enabled, push):
        snapshot = target.get() if target else None
        record = (snapshot.to_dict() or {}) if snapshot and snapshot.exists else None
        if record is None or record.get('biometricBlockCommandId') != command_id:
            return push('cancelled', 'This access command was superseded by a newer action.')
        settled = {'biometricBlockPending': False, 'biometricBlockAction': None}
        try:
            if enabled:
                if not membership_allows_access(record, datetime.now(self.tz).date(), explicit_unblock=True):
                    target.set({'biometricBlocked': True, **settled}, merge=True)
                    return push('failed', 'Membership is not eligible; renew or activate it first.')
                self.unblock(pin, name)
            else:
                self.block(pin)
        except Exception:
            # Report the real device state: a failed block has not removed anyone.
            target.set({'biometricBlocked': enabled, **settled}, merge=True)
            raise
        target.set({'biometricBlocked': not enabled, 'biometricBlockCommandId': None,
                    'biometricBlockedAt': None if enabled else utc_iso(),
                    'biometricBlockReason': None if enabled else 'Manually blocked from gate control',
                    **settled}, merge=True)
        push('success', f"Access {'enabled' if enabled else 'disabled'} for {name}.", enabled=enabled)

    def apply_membership_policy(self):
        """Removes frozen/blocked (and, with auto block, expired) people; restores them afterwards."""
        if not self.online():
            return
        for pin in list(self.state.doomed):
            if time.time() < self.retry_after.get(pin, 0):
                continue
            try:
                self.delete(pin)
            except RuntimeError as error:
                self.retry_after[pin] = time.time() + 300
                self.log(str(error))
        if self.records_ready < {'members', 'employees'}:
            return
        allowed, names = {}, {}
        today = datetime.now(self.tz).date()
        for collection in ('members', 'employees'):
            for data in list(self.records[collection].values()):
                pin = valid_pin(data.get('biometricId') or data.get('deviceUserId'))
                if pin:
                    ok = not staff_hold(data) and (not self.auto_block or membership_allows_access(data, today))
                    allowed[pin] = allowed.get(pin, True) and ok
                    names[pin] = data.get('name', '')
        for pin, ok in allowed.items():
            blocked = self.state.blocked.get(pin)
            user = self.state.users.get(pin)
            if ok:  # Only undo blocks this policy made; manual ones stay.
                wanted = bool(blocked) and blocked['by'] == 'policy'
            else:  # Never remove a terminal administrator automatically.
                wanted = not blocked and user is not None and user.get('pri', '0') in ('', '0')
            if not wanted or time.time() < self.retry_after.get((pin, ok), 0):
                continue
            try:
                self.unblock(pin, names[pin]) if ok else self.block(pin, by='policy')
            except RuntimeError as error:
                self.retry_after[(pin, ok)] = time.time() + 600
                self.log(str(error))

    # ── background work ─────────────────────────────────────────────────
    def heartbeat(self):
        online, now = self.online(), utc_iso()
        self.db.collection('device_testing').document('control').set({
            'cloudMode': True, 'pythonConnected': True, 'esslConnected': online,
            'attendanceListenerRunning': online, 'gateControlEnabled': online, 'internetConnected': True,
            'firebaseStatus': 'Connected', 'lastHeartbeat': now, 'updatedAt': now, 'deviceName': 'ESSL K90 Pro',
            'deviceIp': self.device_ip, 'devicePort': 4370}, merge=True)
        self.db.collection('devices').document(self.device_id).set({
            'status': 'connected' if online else 'offline',
            'connectionHealth': 98 if online else 0, 'lastSync': now}, merge=True)

    def watch_firestore(self):
        def spawn(function, *args):
            threading.Thread(target=function, args=args, daemon=True).start()

        def on_device(snapshots, changes, read_time):
            for doc in snapshots:
                spawn(self.handle_unlock, doc.to_dict() or {})

        def on_commands(snapshots, changes, read_time):
            for change in changes:
                if change.type.name in ('ADDED', 'MODIFIED'):
                    spawn(self.handle_command, change.document.id, change.document.to_dict() or {})

        def roster(collection):
            def on_change(snapshots, changes, read_time):
                for change in changes:
                    if change.type.name == 'REMOVED':
                        self.records[collection].pop(change.document.id, None)
                    else:
                        self.records[collection][change.document.id] = change.document.to_dict() or {}
                self.records_ready.add(collection)
                self.roster_changed.set()
            return on_change

        for collection in ('members', 'employees'):
            self.db.collection(collection).on_snapshot(roster(collection))
        self.db.collection('devices').document(self.device_id).on_snapshot(on_device)
        self.db.collection('biometric_enrollment').on_snapshot(on_commands)

        def repeat(function, seconds):
            while True:
                try:
                    function()
                except Exception as error:
                    logging.error(f'{function.__name__} failed: {error}')
                time.sleep(seconds)

        def enforce():
            while True:  # Runs right after a CRM change (freeze, renew) and every 30s.
                self.roster_changed.wait(30)
                self.roster_changed.clear()
                try:
                    self.apply_membership_policy()
                except Exception as error:
                    logging.error(f'Access policy failed: {error}')
                time.sleep(2)

        spawn(repeat, self.heartbeat, 12)
        spawn(enforce)


PANEL_PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alpha Zone Gate</title><style>body{{font-family:system-ui;max-width:640px;margin:24px auto;padding:0 16px}}
form{{border:1px solid #ddd;border-radius:12px;padding:12px;margin:12px 0}}input{{padding:8px;margin:4px}}
button{{padding:10px 18px;font-weight:700;cursor:pointer}}pre{{white-space:pre-wrap;background:#f4f4f4;padding:12px}}</style>
<h2>Alpha Zone Gate</h2><p>Device: <b>{status}</b><br>Users known: {users} | Fingerprint backups: {backups} | Blocked IDs: {blocked}</p>
<form method="post" action="/panel/open"><button>Open gate</button></form>
<form method="post" action="/panel/enroll"><b>Enroll fingerprint</b><br><input name="pin" placeholder="Biometric ID" required>
<input name="name" placeholder="Name" required><input name="finger" value="0" size="2"><button>Start</button></form>
<form method="post" action="/panel/block"><input name="pin" placeholder="Biometric ID" required><button>Block</button></form>
<form method="post" action="/panel/unblock"><input name="pin" placeholder="Biometric ID" required><button>Unblock</button></form>
<p><a href="/">Refresh</a></p><pre>{events}</pre>"""


def make_handler(bridge, serials, password, allowed_ips=()):
    class Handler(BaseHTTPRequestHandler):
        timeout = 30

        def log_message(self, fmt, *args):
            pass

        def reply(self, code, text, content_type='text/plain; charset=utf-8', headers=()):
            data = text.encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(data)))
            for key, value in headers:
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(data)

        def body(self):
            length = int(self.headers.get('Content-Length') or 0)
            if not 0 <= length <= MAX_BODY:
                raise ValueError('Request too large')
            return self.rfile.read(length).decode('utf-8', errors='replace')

        def do_GET(self):
            self.route('GET')

        def do_POST(self):
            self.route('POST')

        def route(self, method):
            url = urlsplit(self.path)
            try:
                if url.path.startswith('/iclock/'):
                    self.device(method, url.path, {k: v[0] for k, v in parse_qs(url.query).items()})
                elif password:
                    self.panel(method, url.path)
                else:
                    self.reply(404, 'Not found')
            except Exception as error:
                logging.error(f'{method} {url.path} failed: {error}')
                # A non-OK answer makes the terminal send its data again later.
                self.reply(500, 'ERROR')

        def device(self, method, path, query):
            serial, address = query.get('SN', ''), self.client_address[0]
            # Some firmware, including this K90 Pro, asks for /iclock/getrequest.aspx.
            path = path.removesuffix('.aspx')
            if serial not in serials or (allowed_ips and address not in allowed_ips):
                logging.warning(f'Rejected device SN="{clean(serial, 40)}" from {address}. '
                                'Add the serial to ALLOWED_SERIALS if it is yours.')
                return self.reply(403, 'Forbidden')
            returned = not bridge.online()
            if returned:
                bridge.log(f'Device {serial} connected from {address}.')
            bridge.last_seen, bridge.device_ip, bridge.serial = time.time(), address, serial
            if returned:  # Apply anything that was waiting for the terminal right away.
                bridge.roster_changed.set()
            bridge.request_users()

            if path == '/iclock/cdata' and method == 'GET':
                stamps = bridge.state.stamps
                return self.reply(200, '\n'.join([
                    f'GET OPTION FROM: {serial}', f"ATTLOGStamp={stamps.get('ATTLOG', '0')}",
                    f"OPERLOGStamp={stamps.get('OPERLOG', '0')}", 'ATTPHOTOStamp=None', 'ErrorDelay=30',
                    'Delay=1', 'TransTimes=00:00;12:00', 'TransInterval=1',
                    'TransFlag=TransData AttLog\tOpLog\tEnrollUser\tChgUser\tEnrollFP\tChgFP',
                    f'TimeZone={bridge.tz_minutes}', 'Realtime=1', 'Encrypt=None']) + '\n')
            if path == '/iclock/cdata':
                table, body = query.get('table', '').upper(), self.body()
                if table == 'ATTLOG':
                    bridge.attendance(body)
                else:
                    bridge.device_data(body)
                if query.get('Stamp') and table in ('ATTLOG', 'OPERLOG'):
                    bridge.state.stamps[table] = clean(query['Stamp'], 32)
                    bridge.state.save()
                return self.reply(200, f'OK: {len(body.splitlines())}')
            if path == '/iclock/getrequest':
                return self.reply(200, bridge.take_commands(LONG_POLL))
            if path == '/iclock/devicecmd':
                bridge.command_results(self.body())
            return self.reply(200, 'OK')

        def panel(self, method, path):
            expected = self.headers.get('Authorization', '')
            try:
                given = base64.b64decode(expected.split(' ', 1)[1]).decode('utf-8').split(':', 1)[1]
            except (IndexError, ValueError):
                given = None
            if given is None or not hmac.compare_digest(given.encode(), password.encode()):
                if given is not None:
                    time.sleep(2)
                return self.reply(401, 'Password required', headers=[('WWW-Authenticate', 'Basic realm="Gate"')])
            if method == 'POST':
                origin = self.headers.get('Origin') or self.headers.get('Referer') or ''
                if urlsplit(origin).netloc != self.headers.get('Host'):
                    return self.reply(403, 'Cross-site request refused')
                form = {k: v[0] for k, v in parse_qs(self.body()).items()}
                actions = {
                    '/panel/open': lambda: bridge.open_gate(),
                    '/panel/enroll': lambda: bridge.enroll(form.get('pin'), form.get('name'), form.get('finger') or 0),
                    '/panel/block': lambda: bridge.block(form.get('pin')),
                    '/panel/unblock': lambda: bridge.unblock(form.get('pin')),
                }
                if path not in actions:
                    return self.reply(404, 'Not found')

                def act():
                    try:
                        actions[path]()
                    except Exception as error:
                        bridge.log(f'Failed: {error}')
                bridge.log(f'Panel: {path.rsplit("/", 1)[1]} requested.')
                threading.Thread(target=act, daemon=True).start()
                time.sleep(1)
                return self.reply(303, '', headers=[('Location', '/')])
            if path != '/':
                return self.reply(404, 'Not found')
            self.reply(200, PANEL_PAGE.format(
                status=f'online ({html.escape(bridge.serial)})' if bridge.online() else 'OFFLINE',
                users=len(bridge.state.users), backups=len(bridge.state.templates),
                blocked=', '.join(sorted(bridge.state.blocked, key=int)) or 'none',
                events=html.escape('\n'.join(reversed(bridge.events)))), 'text/html; charset=utf-8')

    return Handler


def connect_firestore():
    key = Path(os.getenv('FIREBASE_CREDENTIALS_PATH') or BASE_DIR / 'serviceAccountKey.json')
    project = os.getenv('FIREBASE_PROJECT_ID', '')
    if not key.exists() and not project:
        logging.warning(f'No {key.name} and no FIREBASE_PROJECT_ID: running without the CRM (panel only).')
        return None
    import firebase_admin
    from firebase_admin import credentials, firestore
    if key.exists():
        firebase_admin.initialize_app(credentials.Certificate(str(key)))
    else:  # On a Google Cloud VM the attached service account is used; no key file.
        firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def main():
    logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
    serials = {s.strip() for s in os.getenv('ALLOWED_SERIALS', '').split(',') if s.strip()}
    ips = {s.strip() for s in os.getenv('ALLOWED_DEVICE_IPS', '').split(',') if s.strip()}
    password = os.getenv('PANEL_PASSWORD', '')
    if password and len(password) < 10:
        raise SystemExit('PANEL_PASSWORD must be at least 10 characters: it opens your gate.')
    bridge = Bridge(State(os.getenv('STATE_FILE') or BASE_DIR / 'state.json'), connect_firestore(),
                    device_id=os.getenv('DEVICE_ID', 'dev_k90_main'),
                    auto_block=os.getenv('AUTO_BLOCK') == '1')
    if bridge.db is not None:
        bridge.watch_firestore()
    port = int(os.getenv('PORT', '8081'))
    if not serials:
        logging.warning('ALLOWED_SERIALS is empty: every device is rejected. Its serial will be logged.')
    logging.info(f'Listening on port {port}. Auto block is {"ON" if bridge.auto_block else "OFF"}.')
    ThreadingHTTPServer(('0.0.0.0', port), make_handler(bridge, serials, password, ips)).serve_forever()


if __name__ == '__main__':
    main()
