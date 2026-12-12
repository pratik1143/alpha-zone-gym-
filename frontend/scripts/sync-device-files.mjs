// Copies the gym PC service into public/ so CRM Settings serves the current version.
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

for (const name of ['device_service.py', 'desktop_popup.py', 'requirements.txt']) {
  const source = fileURLToPath(new URL(`../../device-service/${name}`, import.meta.url));
  const target = fileURLToPath(new URL(`../public/device-setup/${name}`, import.meta.url));
  // Deployments that only contain frontend/ keep the committed copy.
  if (existsSync(source)) copyFileSync(source, target);
}
