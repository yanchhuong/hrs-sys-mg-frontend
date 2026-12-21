/**
 * v-order-queue — Order Queue app (V452). Its own app, apart from POS.
 *
 * Every paid order lands here as a receipt card the cook can read from a
 * step away: a big order number, who it is for, each item with its
 * quantity and notes, and how long it has waited. One button moves it on:
 *
 *   Ordered ──Start──▶ Started ──Progress──▶ In Progress ──Ready──▶ Ready ──Served──▶ (off the board)
 *
 * Statuses on the tabs group the steps:
 *   Pending      = Ordered
 *   Progressing  = Started, In Progress
 *   Done         = Ready, and the ones served today
 *
 * First in, first out on every tab: the order paid at the POS first is on
 * top, whatever its status, and a step move never reorders the board. The list refreshes every 5 s
 * while the tab is visible; a step move shows at once and rolls back if
 * the server refuses it. The small back arrow undoes a wrong tap.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChefHat, CheckCircle2, Flame, Maximize2, Minimize2, Play, Search, UtensilsCrossed, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import * as queueApi from '../../api/orderQueue';
import type { QueueGroup } from '../../api/orderQueue';
import type { PosFulfillmentStatus, PosOrder } from '../../api/pos';
import { formatCurrencyAmount } from '../../utils/format';

type Tab = 'all' | QueueGroup;

/** Colours per status: Pending amber, Progressing blue, Done green
 *  (the shared status palette). */
const GROUP_TONE: Record<QueueGroup, { pill: string; dot: string; badge: string }> = {
  pending:     { pill: 'bg-amber-50 text-amber-800 ring-amber-200',       dot: 'bg-amber-500',   badge: 'bg-amber-400 text-amber-950' },
  progressing: { pill: 'bg-blue-50 text-blue-700 ring-blue-200',          dot: 'bg-blue-500',    badge: 'bg-blue-600 text-white' },
  done:        { pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500', badge: 'bg-emerald-600 text-white' },
};

/** The button colour leads to the colour of the step it moves into. */
const ACTION_TONE: Record<PosFulfillmentStatus, string> = {
  requested:   'bg-blue-600 hover:bg-blue-700 text-white',
  accepted:    'bg-orange-500 hover:bg-orange-600 text-white',
  in_progress: 'bg-emerald-600 hover:bg-emerald-700 text-white',
  ready:       'bg-white hover:bg-gray-50 text-gray-800 ring-1 ring-gray-300',
  done:        '',
};

const REFRESH_MS = 5000;

export function OrderQueue() {
  const { canUpdate } = useAuth();
  const mayMove = canUpdate('order_queue');

  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [fullscreen, setFullscreen] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  // Moves in flight: a poll that lands meanwhile keeps the local step.
  const pending = useRef(new Map<string, PosFulfillmentStatus>());

  const load = useCallback(async () => {
    try {
      const rows = await queueApi.listQueue();
      setOrders(rows.map(o => {
        const p = pending.current.get(o.id);
        return p ? { ...o, fulfillmentStatus: p } : o;
      }));
    } catch (e) {
      // Only the first load complains; a missed refresh retries in 5 s.
      if (!loadedRef.current) toast.error(e instanceof Error ? e.message : 'Could not load the queue');
    } finally {
      loadedRef.current = true;
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const poll = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  // One shared clock for every card's waiting time.
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement != null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void boardRef.current?.requestFullscreen?.();
  };

  const move = async (o: PosOrder, to: PosFulfillmentStatus) => {
    const before = o.fulfillmentStatus;
    pending.current.set(o.id, to);
    setBusyIds(s => new Set(s).add(o.id));
    const stamp = new Date().toISOString();
    setOrders(list => list.map(x => (x.id === o.id ? { ...x, fulfillmentStatus: to, updatedAt: stamp } : x)));
    try {
      const saved = await queueApi.setStatus(o.id, to);
      setOrders(list => list.map(x => (x.id === o.id ? saved : x)));
    } catch (e) {
      setOrders(list => list.map(x => (x.id === o.id ? { ...x, fulfillmentStatus: before } : x)));
      toast.error(e instanceof Error ? e.message : 'Could not move the order');
    } finally {
      pending.current.delete(o.id);
      setBusyIds(s => { const n = new Set(s); n.delete(o.id); return n; });
    }
  };

  const counts = useMemo(() => {
    const c = { all: orders.length, pending: 0, progressing: 0, done: 0 };
    for (const o of orders) c[queueApi.QUEUE_GROUP_OF[o.fulfillmentStatus]]++;
    return c;
  }, [orders]);

  const visible = useMemo(() => queueApi.queueOrder(orders.filter(o =>
    (tab === 'all' || queueApi.QUEUE_GROUP_OF[o.fulfillmentStatus] === tab)
    && queueApi.matchesQueueSearch(o, search))), [orders, tab, search]);

  const tabs: { key: Tab; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: queueApi.QUEUE_GROUP_LABEL.pending },
    { key: 'progressing', label: queueApi.QUEUE_GROUP_LABEL.progressing },
    { key: 'done', label: queueApi.QUEUE_GROUP_LABEL.done },
  ];

  return (
    <div ref={boardRef} className={`space-y-4 ${fullscreen ? 'bg-gray-50 p-4 overflow-auto' : ''}`} data-order-queue>
      {/* One row: status tabs, then search and full screen. */}
      <div className="flex items-center gap-2 overflow-x-auto hover-scroll-x">
        <div role="tablist" aria-label="Order status" className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-white p-1 ring-1 ring-gray-200">
          {tabs.map(t => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition ${
                  active ? 'bg-teal-700 text-white shadow-sm' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {t.key !== 'all' && <span className={`h-1.5 w-1.5 rounded-full ${GROUP_TONE[t.key].dot}`} />}
                {t.label}
                <span className={`text-xs tabular-nums ${active ? 'text-teal-100' : 'text-gray-400'}`}>{counts[t.key]}</span>
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search a name, order or item"
              className="h-10 w-full rounded-xl bg-white pl-9 pr-8 text-sm ring-1 ring-gray-200 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-teal-600/40"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-600">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button type="button" onClick={toggleFullscreen}
            title={fullscreen ? 'Exit full screen' : 'Full screen (kitchen screen)'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50">
            {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {!loaded ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2].map(i => <div key={i} className="h-80 animate-pulse rounded-2xl bg-white ring-1 ring-gray-100" />)}
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl bg-white py-20 text-center ring-1 ring-gray-100">
          <ChefHat className="h-10 w-10 text-gray-300" />
          <p className="mt-3 text-sm font-medium text-gray-700">
            {search ? 'No order matches your search' : tab === 'done' ? 'Nothing done yet today' : 'No orders waiting'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {visible.map(o => (
            <QueueCard key={o.id} order={o} nowMs={nowMs} canMove={mayMove}
              busy={busyIds.has(o.id)} onMove={to => void move(o, to)} />
          ))}
        </div>
      )}
    </div>
  );
}

/** How long an order has waited, readable at a glance:
 *  under an hour "07:42" (ticking seconds), under a day "2h 05m",
 *  then "66d 5h" — never "1589:03h". */
function waited(fromIso: string, nowMs: number): string {
  const secs = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 1000));
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60), s = secs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${pad(m)}m`;
  return `${pad(m)}:${pad(s)}`;
}

function QueueCard({ order: o, nowMs, canMove, busy, onMove }: {
  order: PosOrder;
  nowMs: number;
  canMove: boolean;
  busy: boolean;
  onMove: (to: PosFulfillmentStatus) => void;
}) {
  const group = queueApi.QUEUE_GROUP_OF[o.fulfillmentStatus];
  const tone = GROUP_TONE[group];
  const served = o.fulfillmentStatus === 'done';
  const next = queueApi.QUEUE_NEXT[o.fulfillmentStatus];
  const back = queueApi.previousStep(o.fulfillmentStatus);
  const stepIdx = served ? queueApi.QUEUE_STEPS.length : queueApi.QUEUE_STEPS.findIndex(s => s.key === o.fulfillmentStatus);
  const paidAt = o.checkedOutAt ?? o.createdAt;
  const waitedMin = (nowMs - Date.parse(paidAt)) / 60000;
  // Still in the queue for long: the clock turns amber at 15 min, red at 30.
  const clockTone = waitedMin >= 30 ? 'text-red-600' : waitedMin >= 15 ? 'text-amber-600' : 'text-gray-900';
  const isNew = o.fulfillmentStatus === 'requested' && waitedMin < 1;
  const seq = String(o.queueSeq).padStart(3, '0');
  const paid = new Date(paidAt);
  const crossed = group === 'done';

  return (
    <article
      data-queue-card={o.id}
      className={`flex flex-col rounded-2xl bg-white shadow-sm ring-1 transition ${
        isNew ? 'ring-2 ring-amber-400' : 'ring-gray-100'} ${served ? 'opacity-70' : ''}`}
    >
      {/* Who and which order. */}
      <header className="flex items-start gap-3 p-4 pb-3">
        <div className={`flex h-12 w-14 shrink-0 items-center justify-center rounded-xl text-lg font-bold tabular-nums ${tone.badge}`}>
          {seq}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold text-gray-900">{o.customerName || 'Walk-in'}</div>
          <div className="truncate text-xs text-gray-500">
            Order {o.queueNo}{o.createdByName ? ` · ${o.createdByName}` : ''}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${tone.pill}`}>
            {group === 'pending' && <UtensilsCrossed className="h-3 w-3" />}
            {group === 'progressing' && <Flame className="h-3 w-3" />}
            {group === 'done' && <CheckCircle2 className="h-3 w-3" />}
            {queueApi.QUEUE_GROUP_LABEL[group]}
          </span>
          <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-gray-500">
            <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
            {queueApi.QUEUE_STEP_HINT[o.fulfillmentStatus]}
          </div>
        </div>
      </header>

      {/* When it was paid, and how long it has waited. */}
      <div className="mx-4 flex items-center justify-between border-b border-dashed border-gray-200 pb-3 text-xs text-gray-500">
        <span>
          {paid.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
          {' · '}
          {paid.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
        </span>
        {group === 'done' ? (
          // Finished: when it was ready or served, not a clock still running.
          <span className="text-xs font-medium text-gray-500">
            {served ? 'Served' : 'Ready'}{' '}
            {new Date(o.updatedAt ?? paidAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
          </span>
        ) : (
          <span className={`text-base font-bold tabular-nums ${clockTone}`} title="Waiting since paid">
            {waited(paidAt, nowMs)}
          </span>
        )}
      </div>

      {/* The receipt: every item, its quantity, and the cook's notes. */}
      <div className="flex-1 px-4 py-3">
        <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-gray-400">
          <span>Items</span><span className="text-center">Qty</span><span className="text-right">Price</span>
        </div>
        <ul className="space-y-2">
          {o.items.map((it, i) => {
            const notes = (it.notes ?? '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
            return (
              <li key={it.id ?? i}>
                <div className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-4">
                  <span className={`text-[15px] font-medium leading-snug ${crossed ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                    {it.name}
                  </span>
                  <span className={`min-w-[2rem] text-center text-[15px] font-bold tabular-nums ${crossed ? 'text-gray-400' : 'text-gray-900'}`}>
                    ×{it.quantity}
                  </span>
                  <span className="text-right text-xs tabular-nums text-gray-500">
                    {formatCurrencyAmount(it.lineTotal, o.currency)}
                  </span>
                </div>
                {notes.length > 0 && !crossed && (
                  <ul className="mt-0.5 space-y-0.5">
                    {notes.map((n, j) => <li key={j} className="text-xs font-medium text-rose-600">· {n}</li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {o.notes && !crossed && (
          <p className="mt-3 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700">{o.notes}</p>
        )}
      </div>

      <div className="mx-4 flex items-center justify-between border-t border-gray-100 py-3">
        <span className="text-sm text-gray-500">Total</span>
        <span className="text-lg font-bold tabular-nums text-gray-900">{formatCurrencyAmount(o.total, o.currency)}</span>
      </div>

      {/* The four steps: done ticked, current coloured, the rest grey. */}
      <ol className="mx-4 grid grid-cols-4 gap-1" aria-label="Steps">
        {queueApi.QUEUE_STEPS.map((s, i) => {
          const state = i < stepIdx ? 'done' : i === stepIdx ? 'current' : 'todo';
          return (
            <li key={s.key} aria-current={state === 'current' ? 'step' : undefined}
              className={`inline-flex h-6 min-w-0 items-center justify-center gap-0.5 truncate rounded-md px-1 text-[10px] font-semibold uppercase ${
                state === 'current' ? `${tone.pill} ring-1`
                  : state === 'done' ? 'bg-gray-50 text-gray-500'
                  : 'border border-dashed border-gray-200 text-gray-300'}`}>
              {state === 'done' && <Check className="h-3 w-3 shrink-0 text-emerald-600" strokeWidth={3} />}
              <span className="truncate">{s.label}</span>
            </li>
          );
        })}
      </ol>

      {canMove && (next || back) && (
        <div className="flex gap-2 p-4 pt-3">
          {back && (
            <button type="button" disabled={busy} onClick={() => onMove(back)}
              title="Back a step" aria-label="Back a step"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-gray-600 hover:bg-gray-200 disabled:opacity-50">
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          {next && (
            <button type="button" disabled={busy} onClick={() => onMove(next.to)}
              data-queue-action={next.to}
              className={`inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition disabled:opacity-60 ${ACTION_TONE[o.fulfillmentStatus]}`}>
              {o.fulfillmentStatus === 'requested' && <Play className="h-4 w-4" />}
              {o.fulfillmentStatus === 'accepted' && <Flame className="h-4 w-4" />}
              {o.fulfillmentStatus === 'in_progress' && <CheckCircle2 className="h-4 w-4" />}
              {o.fulfillmentStatus === 'ready' && <Check className="h-4 w-4" />}
              {next.label}
            </button>
          )}
        </div>
      )}
      {(!canMove || (!next && !back)) && <div className="h-4" />}
    </article>
  );
}
