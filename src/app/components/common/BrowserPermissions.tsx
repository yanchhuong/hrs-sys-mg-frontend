import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Loader2, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { useAuth } from '../../context/AuthContext';
import { refreshFcmToken, webPushSupported } from '../../hooks/useFcmToken';
import { markAsked } from '../../utils/askOnce';
import {
  locationPermission, notificationPermission, requestLocation, type BrowserPerm,
} from '../../utils/browserPermissions';

type Kind = 'loc' | 'push';

const BLOCKED_HINT: Record<Kind, string> = {
  loc: 'Blocked in this browser. Click the lock icon left of the address → Location → Allow, then reload.',
  push: 'Blocked in this browser. Click the lock icon left of the address → Notifications → Allow, then reload.',
};
const WHY: Record<Kind, string> = {
  loc: 'Needed to check in at your office.',
  push: 'Approvals, leave and payslip updates on this computer.',
};

/**
 * Profile → Account → This browser — v-ask-once's way back in. The app
 * asks for location and notifications one time; after that this is
 * where they are turned on. Each row says where it stands: On, Allow,
 * or how to unblock it (a site can't ask again once it is blocked).
 *
 * Location shows only for someone who checks in — the same gate as the
 * top-bar check-in pill.
 */
export function BrowserPermissions() {
  const { currentUser, isModuleAvailable } = useAuth();
  const needLocation = !!currentUser?.employeeId && currentUser?.role !== 'super_admin'
    && isModuleAvailable('attendance');
  const [loc, setLoc] = useState<BrowserPerm>('unsupported');
  const [push, setPush] = useState<BrowserPerm>('unsupported');
  const [busy, setBusy] = useState<Kind | null>(null);

  const refresh = useCallback(async () => {
    setLoc(needLocation ? await locationPermission() : 'unsupported');
    setPush(webPushSupported() ? notificationPermission() : 'unsupported');
  }, [needLocation]);

  // Changed from the address bar, or in another tab → follow it.
  useEffect(() => {
    void refresh();
    const again = () => { void refresh(); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [refresh]);

  const allowLocation = async () => {
    markAsked('location');
    setBusy('loc');
    try {
      const r = await requestLocation();
      if (r === 'granted') toast.success('Location is on');
      else if (r === 'denied') toast.error('Location is blocked', { description: BLOCKED_HINT.loc });
      else toast.info("Couldn't get your location", { description: 'Turn on Location Services, then try again.' });
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const allowPush = async () => {
    markAsked('push');
    setBusy('push');
    try {
      // Asked straight from the click — Safari ignores a request that
      // does not come from one.
      const answer = await Notification.requestPermission();
      if (answer === 'granted') {
        await refreshFcmToken();
        toast.success('Notifications are on in this browser');
      } else if (answer === 'denied') {
        toast.error('Notifications are blocked', { description: BLOCKED_HINT.push });
      } else {
        // Still undecided: the browser held the prompt back (Chrome does
        // after several went unanswered).
        toast.info('The browser did not show the prompt', {
          description: 'Click the lock or bell icon beside the address → Notifications → Allow, then reload.',
        });
      }
    } catch {
      /* the state refresh below shows the outcome */
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const rows: { kind: Kind; state: BrowserPerm }[] = [];
  if (loc !== 'unsupported') rows.push({ kind: 'loc', state: loc });
  if (push !== 'unsupported') rows.push({ kind: 'push', state: push });
  if (rows.length === 0) return null;

  return (
    <div className="rounded-md border p-3 space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">This browser</div>
      {rows.map(({ kind, state }) => {
        const Icon = kind === 'loc' ? MapPin : Bell;
        const label = kind === 'loc' ? 'Location' : 'Notifications';
        return (
          <div key={kind} className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <Icon className={`h-5 w-5 mt-0.5 shrink-0 ${state === 'granted' ? 'text-emerald-600' : 'text-gray-400'}`} />
              <div className="min-w-0">
                <div className="text-sm font-medium">{label}</div>
                {state !== 'granted' && (
                  <p className="text-xs text-gray-500 mt-0.5">
                    {state === 'denied' ? BLOCKED_HINT[kind] : WHY[kind]}
                  </p>
                )}
              </div>
            </div>
            {state === 'granted' ? (
              <span className="inline-flex items-center gap-1 shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" /> On
              </span>
            ) : state === 'prompt' ? (
              <Button size="sm" className="shrink-0 min-w-[72px]" disabled={busy != null}
                onClick={() => void (kind === 'loc' ? allowLocation() : allowPush())}>
                {busy === kind ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Allow'}
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
