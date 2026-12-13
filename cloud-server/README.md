# Cloud gate server

The terminal connects to this server over the internet. No PC is needed at the gym.

```
ESSL K90 Pro  --HTTP-->  cloud_gate.py (VPS)  <-->  Firestore  <-->  CRM website
```

## 1. Check the terminal first
On the device: **Menu → Comm → Cloud Server Setting** (may be called **ADMS**).
If this menu is missing, the device cannot use this server.

## 2. Google Cloud
The server runs on a small VM in Mumbai with a fixed IP. It is created in the
Firebase project the CRM uses, so no key file has to be copied.

1. Open <https://console.cloud.google.com/?cloudshell=true&project=alphagym-2d861>
   and sign in with the Google account that owns the Firebase project.
2. In Cloud Shell run:

```bash
git clone https://github.com/pratik1143/alpha-zone-gym-.git
bash alpha-zone-gym-/cloud-server/gcp-setup.sh
```

To update later: `git -C alpha-zone-gym- pull`, then run the script again. If
the repository is private, upload a zip of this folder with **⋮ → Upload** instead.

It asks for the device serial number and a new panel password, then prints the
IP address to enter on the device. Run it again to update the server.

**Cost:** Google Cloud needs billing turned on, and the VM and its IP are charged
monthly. Turning billing on for this project also moves Firebase to the
pay-as-you-go (Blaze) plan. Set a budget alert under **Billing → Budgets**.

## 3. Terminal settings
Under **Menu → Comm → Cloud Server Setting**:

| Setting | Value |
|---|---|
| Enable Domain Name | Off |
| Server Address | the VPS public IP |
| Server Port | 8081 |
| Proxy | Off |

The device also needs a working gateway and DNS under **Ethernet** / **Wi-Fi**.
Gate open time is the device's own lock delay setting.

## 4. Switch over
Stop `device_service.py` on every gym PC (and remove it from Startup). Running
both means two programs answer the same CRM commands.

Test in this order: device shows online, one punch, open gate, enroll one test
user, block it, unblock it. Only then set `AUTO_BLOCK=1`.

## How blocking works here
The terminal opens the door by itself. Blocking removes the user from the
terminal after saving the fingerprint on this server; unblocking puts it back.
With `AUTO_BLOCK=0`, **expired members can still open the gate**.

`state.json` holds fingerprint templates. Back it up and do not share it: if it
is lost, blocked members have to enroll again.

## Security
The panel and device traffic are plain HTTP. For daily use, prefer the CRM
website; if you use the panel often, put HTTPS in front of it.
