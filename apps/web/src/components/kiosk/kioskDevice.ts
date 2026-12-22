/** Remembers that this browser is a kiosk, so a reload comes back to it. The API decides what it may do. */
const KEY = 'libo.kiosk';

export const isKioskDevice = () => localStorage.getItem(KEY) !== null;

/** Reloads, so nothing of the previous session stays in memory. */
export function setKioskDevice(on: boolean) {
  if (on) localStorage.setItem(KEY, '1');
  else localStorage.removeItem(KEY);
  window.location.assign('/');
}
