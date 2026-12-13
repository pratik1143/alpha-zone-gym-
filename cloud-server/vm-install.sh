#!/usr/bin/env bash
# Runs on the virtual machine; gcp-setup.sh copies it there and starts it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv >/dev/null
id alphazone >/dev/null 2>&1 || useradd --system alphazone

install -d -m 750 /opt/alphazone
install -m 640 cloud_gate.py requirements.txt /opt/alphazone/
[ -f env ] && install -m 600 env /opt/alphazone/.env
[ -x /opt/alphazone/venv/bin/pip ] || python3 -m venv /opt/alphazone/venv
/opt/alphazone/venv/bin/pip install -q -r /opt/alphazone/requirements.txt
chown -R alphazone: /opt/alphazone

install -m 644 alphazone-gate.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q alphazone-gate
systemctl restart alphazone-gate
rm -f env
