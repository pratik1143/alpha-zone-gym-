#!/usr/bin/env bash
# Creates the Alpha Zone gate server on Google Cloud, or updates it if it exists.
# Run it in Google Cloud Shell:   bash gcp-setup.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

PROJECT="${PROJECT:-alphagym-2d861}"   # The Firebase project the CRM uses.
REGION="${REGION:-asia-south1}"        # Mumbai
ZONE="${ZONE:-$REGION-a}"
NAME=alphazone-gate
PORT=8081
SA="$NAME@$PROJECT.iam.gserviceaccount.com"

say() { printf '\n== %s\n' "$*"; }
fail() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
gc() { gcloud --project "$PROJECT" --quiet "$@"; }
remote() { gc compute ssh "$NAME" --zone="$ZONE" --command="$1"; }
retry() {  # Google Cloud needs a moment before something new is usable.
  local attempt
  for attempt in $(seq 1 12); do
    "$@" && return 0
    sleep 10
  done
  return 1
}

FILES=(cloud_gate.py requirements.txt alphazone-gate.service vm-install.sh)
for file in "${FILES[@]}"; do
  [ -f "$file" ] || fail "$file is missing. Keep all the cloud-server files in one folder."
done

say "Project $PROJECT"
gc services enable compute.googleapis.com iam.googleapis.com ||
  fail "Turn on billing first: https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT"

say "Service account (the server reads and writes Firestore without a key file)"
gc iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gc iam service-accounts create "$NAME" --display-name="Alpha Zone gate server"
retry gc projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" \
  --role=roles/datastore.user --condition=None >/dev/null || fail "Could not give Firestore access."

say "Fixed IP address"
gc compute addresses describe "$NAME" --region="$REGION" >/dev/null 2>&1 ||
  gc compute addresses create "$NAME" --region="$REGION"
IP=$(gc compute addresses describe "$NAME" --region="$REGION" --format='value(address)')

say "Firewall: port $PORT"
gc compute firewall-rules describe "$NAME" >/dev/null 2>&1 ||
  gc compute firewall-rules create "$NAME" --allow="tcp:$PORT" --target-tags="$NAME"

say "Virtual machine"
gc compute instances describe "$NAME" --zone="$ZONE" >/dev/null 2>&1 ||
  retry gc compute instances create "$NAME" --zone="$ZONE" --machine-type=e2-micro \
    --image-family=debian-12 --image-project=debian-cloud --address="$IP" --tags="$NAME" \
    --service-account="$SA" --scopes=cloud-platform

say "Waiting for the machine to start"
retry remote true >/dev/null 2>&1 || fail "Could not connect to the machine. Run this script again."

upload=$(mktemp -d)
trap 'rm -rf "$upload"' EXIT
cp "${FILES[@]}" "$upload"/

if [ "${RESET:-0}" != 1 ] && remote 'sudo test -f /opt/alphazone/.env' >/dev/null 2>&1; then
  say "Keeping the existing serial number and password (RESET=1 to change them)"
else
  say "Settings"
  read -rp "Device serial number (device: System Info > Device Info): " SERIAL
  [[ "$SERIAL" =~ ^[A-Za-z0-9]{6,30}$ ]] || fail "That does not look like a serial number."
  read -rsp "New panel password (10 or more: letters, numbers, @#%+=_.!-): " PASSWORD
  echo
  [[ "$PASSWORD" =~ ^[A-Za-z0-9@#%+=_.!-]{10,}$ ]] || fail "Password not accepted. Run the script again."
  (umask 077 && printf 'PORT=%s\nALLOWED_SERIALS=%s\nPANEL_PASSWORD=%s\nFIREBASE_PROJECT_ID=%s\nAUTO_BLOCK=0\n' \
    "$PORT" "$SERIAL" "$PASSWORD" "$PROJECT" > "$upload/env")
fi

say "Installing the server"
remote 'rm -rf gate-upload && mkdir -m 700 gate-upload'
gc compute scp --zone="$ZONE" "$upload"/* "$NAME:gate-upload/"
remote 'sudo bash gate-upload/vm-install.sh'

say "Checking"
status=000
for attempt in $(seq 1 12); do
  status=$(curl -s -o /dev/null -w '%{http_code}' -m 5 "http://$IP:$PORT/" || true)
  [ "$status" = 401 ] && break
  sleep 5
done
if [ "$status" != 401 ]; then
  remote 'sudo journalctl -u alphazone-gate -n 30 --no-pager' || true
  fail "The server did not answer (HTTP $status). Send the log above."
fi

cat <<EOF

DONE.

Panel:   http://$IP:$PORT/        (any user name + your password)

On the device: Menu > Comm > Cloud Server Setting
   Server Mode      ADMS
   Domain Name      OFF
   Server Address   $IP
   Server Port      $PORT
   Proxy            OFF

Live log:  gcloud compute ssh $NAME --zone $ZONE --project $PROJECT --command 'sudo journalctl -u alphazone-gate -f'
EOF
