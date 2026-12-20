import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Copy, ExternalLink, RefreshCw, Loader2, Share2, Info, Eye, AlertCircle, ShoppingCart, Utensils, Image as ImageIcon } from 'lucide-react';
import { Switch } from '../ui/switch';
import * as shopApi from '../../api/shop';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { ManageTablesDialog } from './ManageTablesDialog';
import { ShopSpinSection } from './ShopSpinSection';

/**
 * "Share menu" popup launched from the POS header. Surfaces the
 * tenant's 5-char public-shop code, the resolved /shop/{code} URL,
 * a QR for printing, plus rotate / copy / open actions.
 *
 * The first time it opens it minted the code via {@link shopApi.getMyShopLink}
 * (idempotent on the server). The QR is rendered client-side so we
 * don't need a per-tenant QR-as-PNG endpoint.
 */

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function ShareShopDialog({ open, onOpenChange }: Props) {
  const confirm = useConfirm();
  // Rotate + Order Available toggle are POST /pos/shop-link/* → pos:update.
  const { canUpdate } = useAuth();
  const canManageLink = canUpdate('pos');
  const [info, setInfo] = useState<shopApi.ShopLinkInfo | null>(null);
  const [loading, setLoading] = useState(false);
  /** Why the link didn't load — shown in the dialog with a Retry,
   *  instead of an empty dialog behind a toast. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [rotating, setRotating] = useState(false);
  /** v-shop-ordering-toggle — busy flag for the Order Available
   *  switch so the operator can't spam-flip while the request is
   *  in flight. */
  const [orderingBusy, setOrderingBusy] = useState(false);
  const [wallBusy, setWallBusy] = useState(false);
  /** V315 — nested dialog for per-table QR management. */
  const [tablesOpen, setTablesOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Compose the full URL the customer will hit. The API returns either
  // an absolute URL (when PUBLIC_BASE_URL is set on the server) or a
  // relative /shop/{code} we wrap with the browser origin so the QR
  // works whether or not the deploy supplied a base URL.
  const composedUrl = info
    ? (info.url.startsWith('http') ? info.url : `${window.location.origin}${info.url}`)
    : '';

  // First-load mint. Re-fetch on every open in case the previous
  // session rotated the code — keeps the dialog truthy without a
  // page reload.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const r = await shopApi.getMyShopLink();
        if (!cancelled) setInfo(r);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error && e.message ? e.message : 'Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, reloadTick]);

  // Repaint the QR whenever the composed URL changes — and whenever a
  // fresh canvas appears: the canvas is swapped for a spinner while the
  // link loads, so on re-opening the dialog a NEW, blank canvas mounts
  // with the SAME url, and keying on the url alone left it blank.
  // Canvas-first (instead of a data-URL <img>) so the QR stays crisp at
  // print resolutions when the user prints the dialog directly.
  useEffect(() => {
    if (!open || loading || !composedUrl || !canvasRef.current) return;
    void QRCode.toCanvas(canvasRef.current, composedUrl, {
      width: 220,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    }).catch(() => {
      // Don't surface a toast — the dialog still shows the URL + code
      // so the operator can hand-type if the canvas paint failed.
    });
  }, [open, loading, info, composedUrl]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(composedUrl);
      toast.success('Link copied');
    } catch {
      toast.error('Clipboard not available — long-press to copy');
    }
  };

  const rotate = async () => {
    if (rotating) return;
    if (!(await confirm({
      title: 'Rotate the shop code?',
      message: 'The current QR / link will stop working. Printed posters need to be reissued.',
      variant: 'destructive',
      confirmLabel: 'Rotate',
    }))) return;
    setRotating(true);
    try {
      setInfo(await shopApi.rotateShopLink());
      toast.success('New code minted');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Rotate failed');
    } finally {
      setRotating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-blue-600" />
            Share your menu
            {/* Moved from a full DialogDescription paragraph into a
                hover-info tooltip so the dialog header stays compact.
                Same copy — surfaces on hover / tap-focus over the (i) */}
            <TooltipProvider delayDuration={120}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help">
                    <Info className="h-3.5 w-3.5" />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
                  Customers can scan this QR or visit the link to view your menu.
                  Browse-only — no online ordering on this code.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="py-10 flex items-center gap-2 justify-center text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        ) : loadError && !info ? (
          <div className="py-8 flex flex-col items-center gap-2 text-center">
            <AlertCircle className="h-6 w-6 text-red-500" />
            <div className="text-sm font-medium text-gray-800">Couldn't load the shop link</div>
            <div className="text-xs text-gray-500">{loadError}</div>
            <Button variant="outline" size="sm" className="mt-1" onClick={() => setReloadTick(t => t + 1)}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Retry
            </Button>
          </div>
        ) : info ? (
          <div className="space-y-4">
            {/* QR card */}
            <div className="rounded-md border bg-white p-4 flex flex-col items-center gap-2">
              <canvas ref={canvasRef} className="rounded" />
              <div className="text-center">
                <div className="text-xs uppercase text-gray-500 tracking-wide">Shop code</div>
                <div className="text-2xl tabular-nums font-bold tracking-widest text-slate-900">
                  {info.code}
                </div>
              </div>
              {/* v-shop-link-view-count — customer-facing views on the
                  /shop/{code} page. Muted eye + tabular-nums count so
                  the row scans at a glance. Hover reveals when the
                  last view landed. */}
              <TooltipProvider delayDuration={120}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="mt-1 inline-flex items-center gap-1.5 text-xs text-gray-500 cursor-default">
                      <Eye className="h-3.5 w-3.5" />
                      <span className="tabular-nums font-medium text-gray-700">
                        {Number(info.viewCount ?? 0).toLocaleString()}
                      </span>
                      <span>{(info.viewCount ?? 0) === 1 ? 'view' : 'views'}</span>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-xs">
                    {info.lastViewedAt
                      ? `Last viewed ${new Date(info.lastViewedAt).toLocaleString()}`
                      : 'No one has scanned this code yet'}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>

            {/* URL row */}
            <div className="space-y-1.5">
              <label className="text-xs text-gray-600">Public link</label>
              <div className="flex gap-1.5">
                <Input value={composedUrl} readOnly className="tabular-nums text-xs" />
                <Button type="button" variant="outline" size="sm" onClick={copy} title="Copy">
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button" variant="outline" size="sm" title="Open"
                  onClick={() => window.open(composedUrl, '_blank', 'noopener,noreferrer')}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </div>
              {!info.enabled && (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                  This shop link is disabled. The public page will 404 until you re-enable it.
                </p>
              )}
            </div>

            {/* Read-only roles: the switches below are greyed out,
                which otherwise reads as "still loading". */}
            {!canManageLink && (
              <div className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500 inline-flex items-center gap-1.5 w-full">
                <Eye className="h-3.5 w-3.5 shrink-0" />
                View only — ask an admin to change these settings.
              </div>
            )}

            {/* v-shop-ordering-toggle — Order Available switch.
                When off the public /shop/{code} page still renders
                items but hides add-to-cart / cart / checkout. When
                on the current ordering flow keeps working. Flipped
                via a small POST; local state updates optimistically
                and reverts on failure. */}
            <div className="rounded-md border bg-white p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-gray-800 inline-flex items-center gap-1.5">
                  <ShoppingCart className="h-3.5 w-3.5 text-blue-600" />
                  Order Available
                </div>
                <div className="text-[11px] text-gray-500 mt-0.5">
                  {info.orderingEnabled
                    ? 'Customers can add items to cart and place orders.'
                    : 'Menu is view-only — no cart, no checkout on the public page.'}
                </div>
              </div>
              <Switch
                checked={info.orderingEnabled}
                disabled={orderingBusy || rotating || loading || !canManageLink}
                onCheckedChange={async (next) => {
                  if (!info) return;
                  const prev = info.orderingEnabled;
                  setInfo({ ...info, orderingEnabled: next });
                  setOrderingBusy(true);
                  try {
                    const fresh = await shopApi.setShopLinkOrderingEnabled(next);
                    setInfo(fresh);
                    toast.success(next ? 'Ordering turned on' : 'Ordering turned off');
                  } catch (e) {
                    setInfo({ ...info, orderingEnabled: prev });
                    toast.error(e instanceof Error ? e.message : 'Failed to update');
                  } finally {
                    setOrderingBusy(false);
                  }
                }}
              />
            </div>

            {/* V433 — Photo wall: on, the public page shows only the item
                photos (Pinterest-style; a tap opens the item to order). Off,
                item cards like the POS grid — photo, name, price and a + to
                order from the list. Same optimistic flip as Order Available.
                Absent on an older API = on. */}
            <div className="rounded-md border bg-white p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-gray-800 inline-flex items-center gap-1.5">
                  <ImageIcon className="h-3.5 w-3.5 text-blue-600" />
                  Photo wall
                </div>
                <div className="text-[11px] text-gray-500 mt-0.5">
                  {info.photoWall !== false
                    ? 'Photos only — customers tap a photo to see the price and order.'
                    : 'Item cards with name, price and + to order, like the POS.'}
                </div>
              </div>
              <Switch
                checked={info.photoWall !== false}
                disabled={wallBusy || rotating || loading || !canManageLink}
                onCheckedChange={async (next) => {
                  if (!info) return;
                  const prev = info.photoWall !== false;
                  setInfo({ ...info, photoWall: next });
                  setWallBusy(true);
                  try {
                    const fresh = await shopApi.setShopLinkPhotoWall(next);
                    setInfo(fresh);
                    toast.success(next ? 'Photo wall turned on' : 'Photo wall turned off');
                  } catch (e) {
                    setInfo({ ...info, photoWall: prev });
                    toast.error(e instanceof Error ? e.message : 'Failed to update');
                  } finally {
                    setWallBusy(false);
                  }
                }}
              />
            </div>

            {/* V358 — Spin & Win: on/off, the wheel, and coupon redemption. */}
            <ShopSpinSection />
          </div>
        ) : null}

        <DialogFooter className="gap-2">
          {/* V315 — Manage tables opens a sibling dialog for per-table
              QR codes. Left of Rotate so operators reach for it first
              (rotate is a rare / destructive action). */}
          {/* Every table action (add / edit / rotate / remove) is pos:update. */}
          {canManageLink && (
            <Button variant="outline" size="sm" onClick={() => setTablesOpen(true)}>
              <Utensils className="h-3.5 w-3.5 mr-1.5" />
              Manage tables
            </Button>
          )}
          {canManageLink && (
            <Button variant="outline" size="sm" onClick={rotate} disabled={rotating || loading || !info}>
              {rotating ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <RefreshCw className="h-3.5 w-3.5 mr-1.5" />}
              Rotate code
            </Button>
          )}
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>

        <ManageTablesDialog open={tablesOpen} onOpenChange={setTablesOpen} />
      </DialogContent>
    </Dialog>
  );
}
