/**
 * v-order-queue — the Order Queue app (V452). Its own module and
 * permission ('order_queue'), apart from POS, so a cook can work the
 * queue without POS rights. The orders are paid POS orders; a step moved
 * here shows on the POS Active Orders dialog and the shared kitchen board
 * too (same pos_orders.fulfillment_status).
 */
import { apiJson } from './client';
import type { PosFulfillmentStatus, PosOrder } from './pos';

const BASE = '/api/v1/order-queue';

/** Orders still being made, plus the ones served today. */
export async function listQueue(): Promise<PosOrder[]> {
  return apiJson(`${BASE}/orders`);
}

/** Move an order to another step, forward or back (undo). */
export async function setStatus(id: string, status: PosFulfillmentStatus): Promise<PosOrder> {
  return apiJson(`${BASE}/orders/${encodeURIComponent(id)}/status`, { method: 'PATCH', json: { status } });
}

/* ------------------------------------------------------------------ */
/* The board's words and grouping. Steps are the POS fulfillment chain */
/* under the Order Queue's own labels.                                  */
/* ------------------------------------------------------------------ */

/** The three statuses the board filters by. */
export type QueueGroup = 'pending' | 'progressing' | 'done';

export const QUEUE_GROUP_OF: Record<PosFulfillmentStatus, QueueGroup> = {
  requested:   'pending',
  accepted:    'progressing',
  in_progress: 'progressing',
  ready:       'done',
  done:        'done',
};

export const QUEUE_GROUP_LABEL: Record<QueueGroup, string> = {
  pending:     'Pending',
  progressing: 'Progressing',
  done:        'Done',
};

/** The four steps on every card, in order. */
export const QUEUE_STEPS: { key: Exclude<PosFulfillmentStatus, 'done'>; label: string }[] = [
  { key: 'requested',   label: 'Ordered' },
  { key: 'accepted',    label: 'Started' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'ready',       label: 'Ready' },
];

/** One line under the status pill: where the order is right now. */
export const QUEUE_STEP_HINT: Record<PosFulfillmentStatus, string> = {
  requested:   'Waiting to start',
  accepted:    'Started',
  in_progress: 'Cooking now',
  ready:       'Ready to serve',
  done:        'Served',
};

/** The one button on a card: what it says and the step it moves to. */
export const QUEUE_NEXT: Record<PosFulfillmentStatus, { label: string; to: PosFulfillmentStatus } | null> = {
  requested:   { label: 'Start',    to: 'accepted' },
  accepted:    { label: 'Progress', to: 'in_progress' },
  in_progress: { label: 'Ready',    to: 'ready' },
  ready:       { label: 'Served',   to: 'done' },
  done:        null,
};

/** The step before, for the undo button. */
export function previousStep(s: PosFulfillmentStatus): PosFulfillmentStatus | null {
  const chain: PosFulfillmentStatus[] = ['requested', 'accepted', 'in_progress', 'ready', 'done'];
  const i = chain.indexOf(s);
  return i > 0 ? chain[i - 1] : null;
}

/** Board order: first in, first out, on every tab and for every status.
 *  The order that entered the queue first (paid at the POS first) is on
 *  top; moving a step never reorders the board. Same time → lower ticket
 *  number first. The server returns the same order. */
export function queueOrder(orders: PosOrder[]): PosOrder[] {
  const inAt = (o: PosOrder) => Date.parse(o.checkedOutAt ?? o.createdAt) || 0;
  return [...orders].sort((a, b) => inAt(a) - inAt(b) || a.queueSeq - b.queueSeq);
}

/** Search over order number, customer, cashier and item names. */
export function matchesQueueSearch(o: PosOrder, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const seq = String(o.queueSeq).padStart(3, '0');
  return [o.queueNo, seq, `#${seq}`, o.customerName ?? 'walk-in', o.createdByName ?? '', ...o.items.map(i => i.name)]
    .some(v => v.toLowerCase().includes(s));
}
