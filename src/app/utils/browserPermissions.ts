/**
 * v-ask-once — where this browser's location and notification
 * permissions stand, read WITHOUT asking, plus the one location ask
 * Profile makes. The check-in pill reads through here so a page load
 * never raises the location question after the first time.
 */

export type BrowserPerm = 'granted' | 'prompt' | 'denied' | 'unsupported';

/** Profile's Allow turned location on → the top-bar pill reads now. */
export const LOCATION_GRANTED_EVENT = 'hrms:location-granted';

/** A position was read in this page session. Safari's Permissions API
 *  can go on saying 'prompt' for a site it is already sharing with. */
let readOk = false;
export function noteLocationRead(): void { readOk = true; }

export async function locationPermission(): Promise<BrowserPerm> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unsupported';
  if (readOk) return 'granted';
  try {
    const r = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (r?.state === 'granted' || r?.state === 'denied') return r.state;
  } catch { /* no Permissions API — treat as not decided */ }
  return 'prompt';
}

export function notificationPermission(): BrowserPerm {
  if (typeof Notification === 'undefined') return 'unsupported';
  const p = Notification.permission;
  return p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt';
}

/** Ask for location from a click. 'nofix' = allowed, but no position
 *  came back (Location Services off, or indoors with no signal). */
export function requestLocation(): Promise<'granted' | 'denied' | 'nofix'> {
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve('denied');
    navigator.geolocation.getCurrentPosition(
      () => {
        noteLocationRead();
        window.dispatchEvent(new Event(LOCATION_GRANTED_EVENT));
        resolve('granted');
      },
      e => resolve(e.code === e.PERMISSION_DENIED ? 'denied' : 'nofix'),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}
