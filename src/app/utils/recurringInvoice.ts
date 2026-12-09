/**
 * v-recurring-invoice — the pure rules behind a recurring invoice.
 *
 * An invoice is ONE-TIME or RECURRING as a whole: a recurring invoice has
 * one frequency, one end date and one title suffix, and every item on it
 * repeats ("if frequency is Monthly, it is a recurring invoice even when
 * there are more items than one"). The API still carries it per line
 * (frequencyType, name as a template, recurringEndDate); the edit form
 * fills every line with the invoice's values, and the server bills all
 * lines of one frequency as one invoice per period.
 *
 * The server owns the schedule: it starts when the invoice goes live, and
 * a daily job turns each period into a new invoice. The client mirrors
 * its refusals so the operator hears them before a round trip, and its
 * title resolution so the operator sees what the customer will read; the
 * server stays the authority (hrs-sys-mg-api, sale/recurring:
 * RecurringInvoiceItemService.validateConfig, DynamicItemTitleService,
 * BillingPeriod, RecurringFrequency).
 *
 * Web copy of hrs-mobile-app/src/utils/recurringItems.ts (tested there,
 * recurringItems.test.ts) — keep the two in step. Only the label keys
 * differ: the web's i18n names them invoice.recurring.freq.*.
 */

export type Frequency = 'ONE_TIME' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
/** A frequency that bills again — what a recurring invoice has. */
export type RepeatFrequency = Exclude<Frequency, 'ONE_TIME'>;

/** Display order of the Recurring section's frequency chips. */
export const REPEAT_FREQUENCIES: readonly RepeatFrequency[] = ['WEEKLY', 'MONTHLY', 'YEARLY'];

/** Translation key of each frequency's one-word label. */
export const FREQUENCY_LABEL_KEY: Record<RepeatFrequency, string> = {
  WEEKLY:   'invoice.recurring.freq.WEEKLY',
  MONTHLY:  'invoice.recurring.freq.MONTHLY',
  YEARLY:   'invoice.recurring.freq.YEARLY',
};

/** Only these kinds may repeat — never a note, a medical or a tuition invoice. */
export function kindCanRepeat(kind: string | null | undefined): boolean {
  return kind === 'commercial' || kind === 'tax';
}

export function isRepeating(f: Frequency | null | undefined): f is RepeatFrequency {
  return !!f && f !== 'ONE_TIME';
}

/** A value off the wire, as a Frequency. Null / unknown → ONE_TIME,
 *  which is how the server reads an absent value too. */
export function toFrequency(v: string | null | undefined): Frequency {
  return v === 'WEEKLY' || v === 'MONTHLY' || v === 'YEARLY' ? v : 'ONE_TIME';
}

/* ---------------------------------------------------------------------
 * The title suffix — what follows every item's name on a recurring
 * invoice ("Fee" + "for {{MONTH_NAME}} {{YEAR}}" -> "Fee for November
 * 2026"). One per invoice, picked from its frequency's list; '' is None.
 * ------------------------------------------------------------------- */

/** Each frequency's suffix options, the first being its default. English,
 *  like the server's MONTH_NAME. Only the server's own tokens. */
export const SUFFIX_OPTIONS: Record<RepeatFrequency, readonly string[]> = {
  WEEKLY:  ['({{WEEK_START}} – {{WEEK_END}})', 'for week of {{WEEK_START}}'],
  MONTHLY: ['for {{MONTH_NAME}} {{YEAR}}', 'for {{MONTH_NAME}}', '({{PERIOD}})'],
  YEARLY:  ['for {{YEAR}}', '({{YEAR}})'],
};

/** The suffix a frequency starts with. */
export function defaultSuffix(f: RepeatFrequency): string {
  return SUFFIX_OPTIONS[f][0];
}

/**
 * The suffix after the frequency changes `from` -> `to`: one of the old
 * frequency's options becomes the new one's default ("for {{MONTH_NAME}}"
 * means nothing on a yearly invoice); None stays None, and anything else
 * stays as it is.
 */
export function suffixAfterFrequencyChange(suffix: string, from: RepeatFrequency, to: RepeatFrequency): string {
  if (from === to) return suffix;
  return SUFFIX_OPTIONS[from].includes(suffix) ? defaultSuffix(to) : suffix;
}

/** Every frequency's options, longest first, so a longer option is never
 *  mistaken for a shorter one it ends with. */
const ALL_SUFFIXES: readonly string[] = Array.from(new Set(
  (Object.keys(SUFFIX_OPTIONS) as RepeatFrequency[]).flatMap(f => SUFFIX_OPTIONS[f]),
)).sort((a, b) => b.length - a.length);

/**
 * A saved title split into the item's own name and the invoice's suffix:
 * "Fee for {{MONTH_NAME}} {{YEAR}}" -> "Fee" + "for {{MONTH_NAME}} {{YEAR}}".
 * Only a known option, at the very end, after one space, counts. Anything
 * else — a custom template ("Rent {{PERIOD}}"), a suffix-like phrase in
 * the middle of a name — stays whole in `base` with suffix '', so it saves
 * back exactly as it was typed.
 *
 * composeName(splitName(t)) === t for every t (see the test).
 */
export function splitName(title: string): { base: string; suffix: string } {
  for (const s of ALL_SUFFIXES) {
    const tail = ' ' + s;
    if (!title.endsWith(tail)) continue;
    const base = title.slice(0, -tail.length);
    // composeName trims the base, so only a base it would not change is
    // split off — the round trip has to give back the same bytes.
    if (base.trim() !== '' && base === base.trim()) return { base, suffix: s };
  }
  return { base: title, suffix: '' };
}

/** The title a line is saved with: its name, then the suffix if any. */
export function composeName(base: string, suffix: string): string {
  return suffix ? `${base.trim()} ${suffix}` : base;
}

/* ---------------------------------------------------------------------
 * The invoice's recurrence, to and from its lines. The form holds it
 * once for the invoice; the API carries it on every line.
 * ------------------------------------------------------------------- */

/** A recurring invoice's one frequency, end date (YYYY-MM-DD, inclusive;
 *  '' repeats indefinitely) and title suffix ('' = None). Every item on
 *  the invoice repeats with it; null is a one-time invoice. */
export type RecurringInvoice = { frequency: RepeatFrequency; endDate: string; suffix: string };

/** What turning Recurring on starts with: monthly, no end, the
 *  frequency's default suffix. */
export function defaultRecurring(f: RepeatFrequency = 'MONTHLY'): RecurringInvoice {
  return { frequency: f, endDate: '', suffix: defaultSuffix(f) };
}

/** A saved line, as far as its recurrence goes. */
export interface SavedLine {
  frequencyType?: string | null;
  name?: string | null;
  nameTemplate?: string | null;
  recurringEndDate?: string | null;
}

/**
 * A saved line's title (`nameTemplate ?? name`) split for the form. Only
 * a repeating line's title is a template; a one-time line's name is
 * never split, so it saves back exactly as it was.
 */
export function splitSavedTitle(title: string, frequencyType: string | null | undefined): { base: string; suffix: string } {
  return isRepeating(toFrequency(frequencyType)) ? splitName(title) : { base: title, suffix: '' };
}

/** The recurring invoice saved lines describe: null unless one repeats,
 *  else the FIRST repeating line's frequency, end date and suffix. */
export function recurringOf(lines: readonly SavedLine[]): RecurringInvoice | null {
  for (const l of lines) {
    const f = toFrequency(l.frequencyType);
    if (!isRepeating(f)) continue;
    return {
      frequency: f,
      endDate: l.recurringEndDate ?? '',
      suffix: splitSavedTitle(l.nameTemplate ?? l.name ?? '', f).suffix,
    };
  }
  return null;
}

/**
 * The recurrence fields one line is saved with. `recurring` is what the
 * save sends (null = one-time): every line takes its frequency and end
 * date, and its own suffix after its name. The schedule id goes back
 * exactly as loaded. The server trims the name too, so loaded titles —
 * stored trimmed — go back byte for byte.
 */
export function recurringLineFields(
  line: { itemName: string; suffix: string; recurringItemId?: string | null },
  recurring: RecurringInvoice | null,
): { name: string; frequencyType: Frequency; recurringEndDate: string | null; recurringItemId: string | null } {
  return {
    name: (recurring ? composeName(line.itemName, line.suffix) : line.itemName).trim(),
    frequencyType: recurring ? recurring.frequency : 'ONE_TIME',
    recurringEndDate: recurring && recurring.endDate ? recurring.endDate : null,
    recurringItemId: line.recurringItemId ?? null,
  };
}

/* ---------------------------------------------------------------------
 * Periods — the server's RecurringFrequency.occurrence and BillingPeriod.
 * Pure calendar arithmetic on the YYYY-MM-DD string, never a Date read in
 * local time. Every occurrence is taken from the anchor (the issue date)
 * afresh, and months and years clamp like java.time does: Jan 31 +1 month
 * is Feb 28 (29 in a leap year), Feb 29 +1 year is Feb 28.
 * ------------------------------------------------------------------- */

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function daysInMonth(y: number, m1: number): number {
  return m1 === 2 && isLeap(y) ? 29 : MONTH_DAYS[m1 - 1];
}

type Ymd = { y: number; m: number; d: number };

function parseIso(iso: string | null | undefined): Ymd | null {
  const m = ISO.exec(iso ?? '');
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo) ? { y, m: mo, d } : null;
}

function toIso({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
}

/** `date` moved by `days` (negative goes back). UTC, so the runner's
 *  timezone cannot move it. */
function plusDays({ y, m, d }: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Occurrence `n` from `anchor` (n = 0 is the anchor itself) — the
 *  server's plusWeeks / plusMonths / plusYears. */
function occurrence(anchor: Ymd, f: RepeatFrequency, n: number): Ymd {
  if (f === 'WEEKLY') return plusDays(anchor, 7 * n);
  const months = f === 'YEARLY' ? 12 * n : n;
  const total = anchor.m - 1 + months;
  const y = anchor.y + Math.floor(total / 12);
  const m = (total % 12) + 1;
  return { y, m, d: Math.min(anchor.d, daysInMonth(y, m)) };
}

type Period = { start: Ymd; end: Ymd };

/** The stretch of time occurrence `n` bills for, both ends inclusive:
 *  from its own date to the day before occurrence n + 1 — the server's
 *  BillingPeriod.of. */
function billingPeriod(anchor: Ymd, f: RepeatFrequency, n: number): Period {
  return { start: occurrence(anchor, f, n), end: plusDays(occurrence(anchor, f, n + 1), -1) };
}

/**
 * The date a recurring invoice first bills again: one period after its
 * issue date — the server's `occurrence(issueDate, 1)`. Null for a
 * one-time invoice or an unreadable date.
 */
export function firstRepeatDate(issueIso: string, f: Frequency): string | null {
  const anchor = parseIso(issueIso);
  if (!anchor || !isRepeating(f)) return null;
  return toIso(occurrence(anchor, f, 1));
}

/* ---------------------------------------------------------------------
 * Titles — the server's DynamicItemTitleService.resolve.
 * ------------------------------------------------------------------- */

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Placeholder name -> its value for a period. Exactly the server's set. */
const PLACEHOLDERS: Record<string, (p: Period) => string> = {
  MONTH_NAME: p => MONTH_NAMES[p.start.m - 1],
  MONTH:      p => pad(p.start.m),
  YEAR:       p => String(p.start.y),
  PERIOD:     p => `${p.start.y}-${pad(p.start.m)}`,
  DATE:       p => pad(p.start.d),
  WEEK_START: p => toIso(p.start),
  WEEK_END:   p => toIso(p.end),
};

/** Double braces around a name, spaces allowed inside — the server's
 *  `\{\{\s*([A-Za-z_]*)\s*}}`. Java's \s is ASCII-only, so it is spelled
 *  out rather than JS's wider \s. */
const TOKEN = /\{\{[ \t\n\x0B\f\r]*([A-Za-z_]*)[ \t\n\x0B\f\r]*\}\}/g;

/** Whether `title` holds a placeholder — braces a one-time line would
 *  print exactly as typed (the server saves a ONE_TIME name untouched). */
export function hasToken(title: string): boolean {
  return new RegExp(TOKEN.source).test(title);
}

/**
 * `template` as the customer reads it on the invoice for period `n` of a
 * recurring invoice issued `issueIso` (n = 0 is that invoice itself, 1
 * the first one the server bills). Names are matched case-insensitively;
 * an unknown token is left as written. A one-time title, or one with an
 * unreadable issue date, comes back untouched.
 */
export function resolveTitle(template: string, f: Frequency, issueIso: string, n = 0): string {
  if (!isRepeating(f)) return template;
  const anchor = parseIso(issueIso);
  if (!anchor || n < 0) return template;
  const period = billingPeriod(anchor, f, n);
  return template.replace(TOKEN, (whole, name: string) => {
    const value = PLACEHOLDERS[name.toUpperCase()];
    return value ? value(period) : whole;
  });
}

/**
 * Whether `endIso` is too soon for an invoice that repeats `f`, issued
 * `issueIso` — the end date is inclusive, so ending ON the first
 * repeat is fine. A blank end date (repeats indefinitely) never is.
 */
export function endsBeforeFirstRepeat(endIso: string | null | undefined, issueIso: string, f: Frequency): boolean {
  if (!endIso || !isRepeating(f)) return false;
  const first = firstRepeatDate(issueIso, f);
  return !!first && endIso < first;
}

/* ---------------------------------------------------------------------
 * Schedules — the server keeps one per line; the detail screen shows the
 * invoice's as one recurring card and acts on all of them at once.
 * ------------------------------------------------------------------- */

export type ScheduleState = 'ACTIVE' | 'PAUSED' | 'CANCELLED' | 'COMPLETED';

/** A schedule, as far as the card reads it. */
export interface ScheduleLike {
  frequencyType: RepeatFrequency;
  status: ScheduleState;
  nextRunDate: string | null;
  endDate: string | null;
  billedCount: number;
  lastError: string | null;
}

/** Still billing, or merely paused — the server's RecurringStatus.isOpen. */
export function isOpenSchedule(s: { status: ScheduleState }): boolean {
  return s.status === 'ACTIVE' || s.status === 'PAUSED';
}

/**
 * An invoice's schedules read as one: ACTIVE if any is, else PAUSED,
 * else COMPLETED, else CANCELLED; the earliest next run of the open ones;
 * the most billed. The frequency and end date both come from ONE
 * schedule — the first open one (a frequency change cancels the old
 * schedule and opens a new one), else the first — so a cancelled
 * schedule's end never dates a live one that has none. The error is the
 * first an open schedule reports, else any: a cancelled schedule never
 * runs again, so its last failure is no news on a card still billing.
 * Null when there are none.
 */
export function summarizeSchedules(schedules: readonly ScheduleLike[]): {
  frequency: RepeatFrequency; status: ScheduleState; nextRunDate: string | null;
  endDate: string | null; billedCount: number; lastError: string | null;
} | null {
  if (schedules.length === 0) return null;
  const any = (st: ScheduleState) => schedules.some(s => s.status === st);
  const open = schedules.filter(isOpenSchedule);
  const next = open.map(s => s.nextRunDate).filter((d): d is string => !!d).sort();
  const lead = open[0] ?? schedules[0];
  return {
    frequency: lead.frequencyType,
    status: any('ACTIVE') ? 'ACTIVE' : any('PAUSED') ? 'PAUSED' : any('COMPLETED') ? 'COMPLETED' : 'CANCELLED',
    nextRunDate: next[0] ?? null,
    endDate: lead.endDate ?? null,
    billedCount: Math.max(...schedules.map(s => s.billedCount)),
    lastError: (open.length > 0 ? open : schedules).find(s => s.lastError)?.lastError ?? null,
  };
}

/** The schedules an invoice-wide action applies to: Pause the ACTIVE
 *  ones, Resume the PAUSED ones, Cancel every open one. */
export function schedulesFor<S extends { status: ScheduleState }>(
  action: 'pause' | 'resume' | 'cancel', schedules: readonly S[],
): S[] {
  return schedules.filter(s => (action === 'pause' ? s.status === 'ACTIVE'
    : action === 'resume' ? s.status === 'PAUSED'
    : isOpenSchedule(s)));
}
