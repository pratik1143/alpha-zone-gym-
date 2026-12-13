import API from '@/services/api';

/**
 * Runs `load` now, again after every new scan at the gate, and every 5 minutes.
 * Returns a stop function.
 */
export function watchGate(load: () => void) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let seen = '';
  let loadedAt = Date.now();
  load();
  const poll = async () => {
    if (document.visibilityState === 'visible') {
      try {
        const { data } = await API.get('/attendance/live-punch', { params: { seen } });
        const id = data?.punch?.id || '';
        const isNew = id !== seen;
        seen = id;
        if (!stopped && (isNew || Date.now() - loadedAt > 300000)) {
          loadedAt = Date.now();
          load();
        }
      } catch {
        // The next poll tries again.
      }
    }
    if (!stopped) timer = setTimeout(poll, 5000);
  };
  poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
