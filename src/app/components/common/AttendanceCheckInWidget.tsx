import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { LogIn, LogOut, MapPin, Loader2, Ban, CalendarOff } from 'lucide-react';
import { toast } from 'sonner';
import * as meApi from '../../api/attendanceMe';
import { useAuth } from '../../context/AuthContext';
import { markAsked, wasAsked } from '../../utils/askOnce';
import { LOCATION_GRANTED_EVENT, locationPermission, noteLocationRead } from '../../utils/browserPermissions';

type Coords = { lat: number; lng: number; acc?: number };
type LocState =
  | { tag: 'idle' }            // not yet asked
  | { tag: 'asking' }          // permission prompt up
  | { tag: 'off' }             // not allowed yet, and not asked again (v-ask-once)
  | { tag: 'denied'; msg: string }
  | { tag: 'unavailable'; msg: string }
  | { tag: 'ok'; coords: Coords };

/**
 * Top-bar self check-in / check-out pill. Wakes up after login,
 * reads the location, then talks to /api/v1/attendance/me/* to
 * figure out which button to show (Check-In or Check-Out) based
 * on (a) whether the employee's coords are inside any office
 * geofence and (b) whether they've already punched today.
 *
 * <p>State machine:</p>
 * <pre>
 *   geolocation:  idle → asking → ok / denied / unavailable
 *                 idle → off   (asked before, still not allowed)
 *   server:       loading → pending / checked_in / checked_out /
 *                           out_of_range / no_offices
 * </pre>
 *
 * <p>v-ask-once — the browser's location question comes up on the
 * first visit only. It used to be raised on every page load while it
 * stayed undecided. After that the pill reads the position only when
 * location is allowed, and says "Location off" otherwise; Profile →
 * Account → This browser turns it on, and the pill reads straight
 * away (LOCATION_GRANTED_EVENT).</p>
 */
export function AttendanceCheckInWidget() {
  const { currentUser, isModuleAvailable } = useAuth();
  const [loc, setLoc]       = useState<LocState>({ tag: 'idle' });
  const [status, setStatus] = useState<meApi.CheckStatus | null>(null);
  const [busy, setBusy]     = useState(false);
  /** Bumped when location is turned on elsewhere → read again. */
  const [readKey, setReadKey] = useState(0);

  // Skip the whole widget — including the geolocation prompt — when
  // any of the following holds:
  //   • signed-in user has no employee profile linked (super admin,
  //     tenant admin without a roster entry, the bootstrap user…) →
  //     /attendance/me/check-status would 404 with "Linked employee
  //     profile" anyway.
  //   • tenant doesn't have the `attendance` module (e.g. School
  //     System tenant) → every /attendance/me/* call would return
  //     403 ModuleDisabled. Silent-catch handles it functionally but
  //     leaves 403 rows in DevTools which reads as breakage.
  const hasEmployee = !!currentUser?.employeeId;
  const attendanceOn = isModuleAvailable('attendance');
  const enabled = hasEmployee && attendanceOn;

  // ── 1. Read the location — asking only the first time ─────────
  useEffect(() => {
    if (!enabled) return;
    if (!navigator.geolocation) {
      setLoc({ tag: 'unavailable', msg: 'Geolocation unavailable.' });
      return;
    }
    let live = true;
    const submitOK = (pos: GeolocationPosition) => {
      noteLocationRead();
      if (live) setLoc({
        tag: 'ok',
        coords: {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          acc: pos.coords.accuracy,
        },
      });
    };
    const onError = (err: GeolocationPositionError) => {
      if (!live) return;
      if (err.code === err.PERMISSION_DENIED) {
        setLoc({ tag: 'denied', msg: 'Location permission denied.' });
      } else {
        setLoc({ tag: 'unavailable', msg: err.message });
      }
    };
    void (async () => {
      const perm = await locationPermission();
      if (!live) return;
      if (perm === 'denied') {
        setLoc({ tag: 'denied', msg: 'Location is blocked in this browser.' });
        return;
      }
      if (perm !== 'granted') {
        // v-ask-once — undecided: the browser's question comes up on
        // the first visit only.
        if (wasAsked('location')) { setLoc({ tag: 'off' }); return; }
        markAsked('location');
      }
      setLoc({ tag: 'asking' });
      // Same two-phase retry as the QR scan page — try GPS first, then
      // fall back to WiFi/IP positioning. Indoor desktops can't see
      // satellites and would otherwise timeout silently.
      navigator.geolocation.getCurrentPosition(
        submitOK,
        hiAccErr => {
          if (hiAccErr.code === hiAccErr.PERMISSION_DENIED) return onError(hiAccErr);
          navigator.geolocation.getCurrentPosition(
            submitOK, onError,
            { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
          );
        },
        { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
      );
    })();
    return () => { live = false; };
  }, [enabled, readKey]);

  // Turned on from Profile, or from the address bar's lock icon → read
  // again without a reload.
  useEffect(() => {
    if (!enabled) return;
    const again = () => setReadKey(k => k + 1);
    window.addEventListener(LOCATION_GRANTED_EVENT, again);
    let watched: PermissionStatus | null = null;
    navigator.permissions?.query({ name: 'geolocation' as PermissionName })
      .then(s => { watched = s; s.onchange = () => { if (s.state === 'granted') again(); }; })
      .catch(() => { /* not queryable in this browser */ });
    return () => {
      window.removeEventListener(LOCATION_GRANTED_EVENT, again);
      if (watched) watched.onchange = null;
    };
  }, [enabled]);

  // ── 2. Probe server for status whenever we have fresh coords ──
  useEffect(() => {
    if (loc.tag !== 'ok') return;
    let cancelled = false;
    meApi.checkStatus(loc.coords.lat, loc.coords.lng)
      .then(s => { if (!cancelled) setStatus(s); })
      .catch(() => {
        // Silent — the widget is best-effort. A failed status probe
        // shouldn't toast at the user; the next page load retries.
      });
    return () => { cancelled = true; };
  }, [loc]);

  // ── 3. Click handlers — re-fetch coords each time so a stale
  //      position from 5 minutes ago doesn't let an off-site click
  //      through. ─────────────────────────────────────────────────
  const punch = async (action: 'in' | 'out') => {
    if (loc.tag !== 'ok') return;
    setBusy(true);
    try {
      // Refresh coords first (best-accuracy, 8s) so an old reading
      // from when the widget mounted doesn't authorise an off-site
      // punch. Falls back to the previously-captured coords if the
      // refresh fails — server will reject if truly out of range.
      const fresh = await new Promise<Coords>(resolve => {
        if (!navigator.geolocation) return resolve(loc.coords);
        navigator.geolocation.getCurrentPosition(
          pos => resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            acc: pos.coords.accuracy,
          }),
          () => resolve(loc.coords),
          { enableHighAccuracy: true, timeout: 8_000, maximumAge: 5_000 },
        );
      });
      setLoc({ tag: 'ok', coords: fresh });
      const next = action === 'in'
        ? await meApi.checkIn(fresh.lat, fresh.lng)
        : await meApi.checkOut(fresh.lat, fresh.lng);
      setStatus(next);
      if (next.phase === 'checked_in' || next.phase === 'checked_out') {
        toast.success(next.message);
        // Signal any open Attendance page to refetch — the new row
        // should appear in the grid immediately, not on the next
        // manual reload. Custom DOM event keeps the widget +
        // Attendance page decoupled (no shared context).
        window.dispatchEvent(new CustomEvent('attendance:punched', {
          detail: { phase: next.phase },
        }));
      } else {
        toast.error(next.message);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Punch failed');
    } finally {
      setBusy(false);
    }
  };

  // ── render ────────────────────────────────────────────────────
  // Non-employee users (super admins, tenant admins without a roster
  // entry) and tenants without the attendance module get nothing —
  // the widget has no meaning for them and we already skipped the
  // location prompt above.
  if (!enabled) return null;
  if (loc.tag === 'idle' || loc.tag === 'asking') {
    return (
      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-100 text-gray-500 text-xs">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Locating…
      </div>
    );
  }
  if (loc.tag === 'off' || loc.tag === 'denied' || loc.tag === 'unavailable') {
    // Quiet failure mode — show a small disabled hint instead of
    // nothing, so the user knows the widget exists and that GPS is
    // the blocker. Hovering shows the reason.
    return (
      <TooltipProvider delayDuration={120}>
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-100 text-gray-400 text-xs cursor-help">
              <Ban className="h-3.5 w-3.5" />
              Location off
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-xs text-xs">
            {loc.tag === 'off'
              ? 'Location is not allowed yet. Turn it on in your Profile → Account → This browser.'
              : `${loc.msg} Tap the lock icon in your browser's address bar to allow location, then refresh.`}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }
  if (!status) {
    return null; // first status probe still flying
  }

  if (status.phase === 'no_offices') {
    return null; // tenant hasn't set this up — don't pollute the bar
  }

  // Blocked before the first punch. Each used to fall through to the
  // button below with isCheckIn=false, offering a Check-Out the server
  // then refused with "You haven't checked in yet today."
  if (status.phase === 'out_of_range' || status.phase === 'off_day'
      || status.phase === 'office_not_assigned') {
    const blocked = status.phase === 'off_day'
      ? { icon: <CalendarOff className="h-3.5 w-3.5" />, label: 'Not a work day', cls: 'bg-gray-100 text-gray-600' }
      : status.phase === 'office_not_assigned'
        ? { icon: <Ban className="h-3.5 w-3.5" />, label: 'Not your office', cls: 'bg-amber-50 text-amber-700' }
        : { icon: <MapPin className="h-3.5 w-3.5" />, label: 'Off-site', cls: 'bg-amber-50 text-amber-700' };
    return (
      <TooltipProvider delayDuration={120}>
        <Tooltip>
          <TooltipTrigger asChild>
            <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs cursor-help ${blocked.cls}`}>
              {blocked.icon}
              {blocked.label}
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-xs text-xs">
            {status.message}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  if (status.phase === 'checked_out') {
    return (
      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs">
        <LogOut className="h-3.5 w-3.5" />
        Done · {status.checkInTime ?? '—'} → {status.checkOutTime ?? '—'}
      </div>
    );
  }

  // Switch-style button — only one visible at a time. Pending →
  // Check-In; Checked-in → Check-Out.
  const isCheckIn = status.phase === 'pending';
  return (
    <Button
      size="sm"
      onClick={() => punch(isCheckIn ? 'in' : 'out')}
      disabled={busy}
      className={isCheckIn
        ? 'bg-blue-600 hover:bg-blue-700 text-white'
        : 'bg-emerald-600 hover:bg-emerald-700 text-white'}
      title={status.officeName
        ? `${status.officeName} · ${Math.round(status.distanceMeters ?? 0)}m away`
        : undefined}
    >
      {busy
        ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
        : (isCheckIn ? <LogIn className="h-3.5 w-3.5 mr-1.5" /> : <LogOut className="h-3.5 w-3.5 mr-1.5" />)}
      {isCheckIn ? 'Check-In' : 'Check-Out'}
    </Button>
  );
}
