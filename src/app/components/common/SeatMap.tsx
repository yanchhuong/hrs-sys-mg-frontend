import { Accessibility, Briefcase, Car } from 'lucide-react';
import type * as paymentPlanItemsApi from '../../api/paymentPlanItems';
import { usePrimaryMoney } from '../../hooks/usePrimaryCurrency';

/**
 * Van/vehicle seat-map rendering shared between the Booking Create
 * dialog and the Property View popup. Both surfaces read the same
 * catalogue (`paymentPlanItemsApi`) — the picker mode uses
 * `onToggle` to flip selection; the view mode omits it and shows
 * the layout in read-only.
 *
 * Naming conventions:
 *   * Options named exactly `DRIVER`, `LUGGAGE`, or `FRONT`
 *     (case-insensitive) are decorative — placed in fixed slots
 *     around the seat grid, never selectable.
 *   * Any other option must match `<letters><separator?><digits>`
 *     — tight forms like `A1`, `B2`, `AA3` AND separator forms like
 *     `Seat-001`, `Seat_02`, `Row 1`, `A.5`. Column padding zeros
 *     are stripped so `Seat-001` == column 1. A single misfit → the
 *     parser returns `null` and the caller falls back to a
 *     flat-list rendering.
 *   * Accessibility marker is derived from the option's own text —
 *     `accessible` / `wheelchair` / `handicap` in name or
 *     description flips the icon on. No schema change needed.
 */

export interface SeatLayout {
  rowLetters: string[];
  maxCol: number;
  byRow: Record<string, Array<paymentPlanItemsApi.PaymentPlanItemOption | null>>;
  specials: paymentPlanItemsApi.PaymentPlanItemOption[];
  /** True when every parsed seat shares the same row letter (e.g.
   *  the operator generated `Seat-001..015` in bulk). We reflow
   *  such layouts into a compact 3-column grid at render time and
   *  shorten each button label to just the number, since the row
   *  letter is redundant across every seat. */
  singleFamily: boolean;
  /** Uppercased shared prefix when `singleFamily` is true — used to
   *  strip the redundant leading text from each button's caption. */
  familyPrefix: string | null;
}

/** Parse a property's options into a seat-map layout, or return
 *  null when the shape doesn't fit (empty list, non-seat name). */
export function parseSeatLayout(
  options: paymentPlanItemsApi.PaymentPlanItemOption[],
): SeatLayout | null {
  const active = options.filter(o => o.active);
  if (active.length === 0) return null;
  const specials: paymentPlanItemsApi.PaymentPlanItemOption[] = [];
  const parsed: Array<{ opt: paymentPlanItemsApi.PaymentPlanItemOption; row: string; col: number }> = [];
  for (const o of active) {
    const name = (o.name ?? '').trim();
    const upper = name.toUpperCase();
    if (upper === 'DRIVER' || upper === 'LUGGAGE' || upper === 'FRONT') {
      specials.push(o);
      continue;
    }
    // Accept tight (A1, B2) AND separator forms (Seat-001, Seat_02,
    // Row 1, A.5). Leading zeros on the column are stripped by
    // Number(), so `Seat-001` and `Seat-1` land on the same column.
    const m = /^([A-Za-z]+)[\s\-_.]*(\d+)$/.exec(name);
    if (!m) return null;
    parsed.push({ opt: o, row: m[1].toUpperCase(), col: Number(m[2]) });
  }
  if (parsed.length === 0) return null;
  const rowLetters = Array.from(new Set(parsed.map(p => p.row))).sort();
  const maxCol = parsed.reduce((m, p) => Math.max(m, p.col), 0);
  const byRow: Record<string, Array<paymentPlanItemsApi.PaymentPlanItemOption | null>> = {};
  for (const r of rowLetters) byRow[r] = Array(maxCol).fill(null);
  for (const p of parsed) byRow[p.row][p.col - 1] = p.opt;
  const singleFamily = rowLetters.length === 1;
  return {
    rowLetters, maxCol, byRow, specials,
    singleFamily,
    familyPrefix: singleFamily ? rowLetters[0] : null,
  };
}

/** Van-shaped seat map with legend + grid. `readOnly` mode drops
 *  the hover cursor and ignores clicks — used by the Property View
 *  popup to preview a vehicle's layout. */
export function SeatMapDisplay({
  layout, selectedIds, occupiedIds, onToggle, showLegend = true,
}: {
  layout: SeatLayout;
  selectedIds: Set<string>;
  occupiedIds: Set<string>;
  onToggle?: (opt: paymentPlanItemsApi.PaymentPlanItemOption) => void;
  showLegend?: boolean;
}) {
  const readOnly = !onToggle;
  const driverOpt   = layout.specials.find(s => (s.name ?? '').trim().toUpperCase() === 'DRIVER')  ?? null;
  const frontOpt    = layout.specials.find(s => (s.name ?? '').trim().toUpperCase() === 'FRONT')   ?? null;
  const luggageOpt  = layout.specials.find(s => (s.name ?? '').trim().toUpperCase() === 'LUGGAGE') ?? null;

  const trigger = (opt: paymentPlanItemsApi.PaymentPlanItemOption) => {
    if (readOnly) return;
    onToggle!(opt);
  };

  /** Render rows — either the naive parsed shape (multi-letter
   *  properties like B1/B2 · C1/C2), or a reflowed 3-seats-per-row
   *  layout with a visual aisle between col 2 and col 3 when every
   *  seat shares one row letter. Reflow keeps buttons readable when
   *  the operator bulk-generated e.g. `Seat-001..015`, and the
   *  aisle mirrors a real van floor plan (2 seats · walkway ·
   *  1 seat). */
  const SEATS_PER_ROW = 3;
  const displayRows: Array<Array<paymentPlanItemsApi.PaymentPlanItemOption | null>> =
    layout.singleFamily
      ? (() => {
          const flat = layout.byRow[layout.rowLetters[0]].filter(x => x != null) as paymentPlanItemsApi.PaymentPlanItemOption[];
          const usableFlat = !frontOpt ? flat.slice(1) : flat;
          const rows: paymentPlanItemsApi.PaymentPlanItemOption[][] = [];
          for (let i = 0; i < usableFlat.length; i += SEATS_PER_ROW) {
            rows.push(usableFlat.slice(i, i + SEATS_PER_ROW));
          }
          return rows;
        })()
      : layout.rowLetters.map(rowLetter =>
          layout.byRow[rowLetter].map((opt, colIdx) =>
            !frontOpt && rowLetter === layout.rowLetters[0] && colIdx === 0 ? null : opt
          )
        );
  /** v-seat-map-aisle — the seat grid uses a CSS template where the
   *  third column is a narrow **aisle** (walking path). Applies to
   *  single-family reflow and to multi-letter layouts with ≥ 3
   *  columns so both surfaces read the same visually. Row F in the
   *  mockup with 4 seats and no aisle isn't achievable from the
   *  current data model without extra metadata — skip that variant
   *  for now. */
  /** Aisle only kicks in for single-family reflow — hand-crafted
   *  multi-letter layouts render as parsed so a 4-seat row like
   *  F1/F2/F3/F4 doesn't lose F3 to the walkway slot. Ops with a
   *  van floor plan naturally end up single-family via the bulk
   *  generator, so this is the common path. */
  const aisleTemplate = 'minmax(0, 1fr) minmax(0, 1fr) 0.35fr minmax(0, 1fr)';
  /** v-bus-aisle — a multi-letter layout 4+ seats wide (a 2 · 2 bus)
   *  gets a walkway INSERTED after the middle seat, so no seat is lost
   *  to it; the mobile picker draws the same cabin. */
  const busAisleAt = !layout.singleFamily && layout.maxCol >= 4 ? Math.ceil(layout.maxCol / 2) : 0;
  const busTemplate = Array.from({ length: layout.maxCol }, (_, c) =>
    (busAisleAt > 0 && c === busAisleAt ? '0.35fr ' : '') + 'minmax(0, 1fr)').join(' ');
  const gridTemplate = layout.singleFamily ? aisleTemplate : busTemplate;
  const useAisle = layout.singleFamily;

  /** v-seat-map-full-name-labels — buttons render the full option
   *  name (`Seat-001`, `Row A-1`, `B3`) instead of the previously
   *  stripped-numeric shortcut. Operators wanted the identifier
   *  they'd see on a receipt / ticket right on the seat. Long
   *  labels lean on the button's inner `truncate` + smaller font
   *  to fit; tooltip carries the full name too. */
  const shortLabel = (opt: paymentPlanItemsApi.PaymentPlanItemOption): string => opt.name;

  return (
    <div className="space-y-3">
      {showLegend && (
        <div className="rounded-xl border bg-white px-4 py-3 flex items-center gap-4 flex-wrap text-[11px] tracking-wide uppercase text-gray-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-4 w-4 rounded bg-indigo-100 border border-indigo-200" /> Available
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-4 w-4 rounded bg-indigo-600" /> Selected
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-4 w-4 rounded bg-gray-300" /> Booked
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Accessibility className="h-4 w-4 text-gray-700" /> Accessible
          </span>
        </div>
      )}

      {/* Outer wrapper hugs the van card instead of stretching to the
          full column width — the previous `flex justify-center` on
          a stretched parent left equal soft-blue strips on both
          sides. `w-fit mx-auto` sizes to content; `max-w-full`
          keeps small viewports from horizontal-scrolling. */}
      <div className="rounded-2xl bg-indigo-50/70 p-4 w-fit mx-auto max-w-full">
        <div className="bg-white rounded-t-[3rem] rounded-b-2xl shadow-sm w-full max-w-md px-6 py-5">
          <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-gray-200" />

          {/* Top strip — Driver | (blank) | aisle | Front.
              Uses the same 4-slot template as the seat grid below
              when the aisle is active, so DRIVER lands at col 1
              and FRONT lands at col 4 with a visible walkway
              between them (matches the mockup's van cabin). */}
          <div
            className="grid gap-2 pb-3 border-b border-gray-100 items-end"
            style={{ gridTemplateColumns: useAisle
              ? aisleTemplate
              : busAisleAt > 0 ? busTemplate : `repeat(${Math.max(3, layout.maxCol)}, minmax(0, 1fr))` }}
          >
            <DriverCell hasOpt={!!driverOpt} />
            {useAisle ? (
              <>
                <div />
                <div />
              </>
            ) : (
              Array.from({ length: Math.max(0, layout.maxCol - 2 + (busAisleAt > 0 ? 1 : 0)) }, (_, i) => (
                <div key={`gap-${i}`} />
              ))
            )}
            <FrontCell
              opt={frontOpt ?? (layout.byRow[layout.rowLetters[0]]?.[0] ?? null)}
              selectedIds={selectedIds}
              occupiedIds={occupiedIds}
              onClick={trigger}
              readOnly={readOnly}
            />
          </div>

          {/* Seat grid — multi-letter properties render row-by-row as
              parsed; single-family (bulk-generated) properties are
              reflowed into groups of 3 seats. Both surfaces use the
              same 4-column template with col 3 as an aisle when
              ≥ 3 columns are present, so the walking path lines up
              vertically across all rows. */}
          <div className="pt-4 space-y-2.5">
            {displayRows.map((row, rowIdx) => (
              <div
                key={`row-${rowIdx}`}
                className="grid gap-2"
                style={{ gridTemplateColumns: gridTemplate }}
              >
                {useAisle ? (
                  <>
                    <SeatSlot opt={row[0] ?? null} shortLabel={shortLabel} selectedIds={selectedIds} occupiedIds={occupiedIds} readOnly={readOnly} trigger={trigger} />
                    <SeatSlot opt={row[1] ?? null} shortLabel={shortLabel} selectedIds={selectedIds} occupiedIds={occupiedIds} readOnly={readOnly} trigger={trigger} />
                    <div />
                    <SeatSlot opt={row[layout.singleFamily ? 2 : row.length - 1] ?? null} shortLabel={shortLabel} selectedIds={selectedIds} occupiedIds={occupiedIds} readOnly={readOnly} trigger={trigger} />
                  </>
                ) : (
                  row.flatMap((opt, colIdx) => [
                    ...(busAisleAt > 0 && colIdx === busAisleAt ? [<div key={`aisle-${rowIdx}`} />] : []),
                    <SeatSlot
                      key={`${rowIdx}-${colIdx}`}
                      opt={opt}
                      shortLabel={shortLabel}
                      selectedIds={selectedIds}
                      occupiedIds={occupiedIds}
                      readOnly={readOnly}
                      trigger={trigger}
                    />,
                  ])
                )}
              </div>
            ))}
            {luggageOpt && (
              <div className="flex justify-center pt-1">
                <LuggageCell />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Small render helper — either a SeatButton or a blank grid cell.
 *  Keeps the main JSX branch above readable when a row's slot is
 *  null (aisle padding, past-end-of-row). */
function SeatSlot({
  opt, shortLabel, selectedIds, occupiedIds, readOnly, trigger,
}: {
  opt: paymentPlanItemsApi.PaymentPlanItemOption | null;
  shortLabel: (o: paymentPlanItemsApi.PaymentPlanItemOption) => string;
  selectedIds: Set<string>;
  occupiedIds: Set<string>;
  readOnly: boolean;
  trigger: (o: paymentPlanItemsApi.PaymentPlanItemOption) => void;
}) {
  if (!opt) return <div />;
  const isSelected = selectedIds.has(opt.id);
  const isOccupied = occupiedIds.has(opt.id);
  const isAccessible = /(accessible|wheelchair|handicap)/i.test(
    (opt.description ?? '') + ' ' + (opt.name ?? '')
  );
  return (
    <SeatButton
      opt={opt}
      label={shortLabel(opt)}
      selected={isSelected}
      occupied={isOccupied}
      accessible={isAccessible}
      readOnly={readOnly}
      onClick={() => trigger(opt)}
    />
  );
}

function SeatButton({
  opt, label, selected, occupied, accessible, readOnly, onClick,
}: {
  opt: paymentPlanItemsApi.PaymentPlanItemOption;
  /** Display caption. Defaults to `opt.name`; the grid passes a
   *  shortened label when the layout is single-family (e.g. `1`
   *  instead of `Seat-001`). Tooltip always shows the full name. */
  label?: string;
  selected: boolean;
  occupied: boolean;
  accessible: boolean;
  readOnly: boolean;
  onClick: () => void;
}) {
  // Seat prices carry no currency: the company's own money, in its primary.
  const money = usePrimaryMoney();
  const cls = occupied
    ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
    : selected
      ? 'bg-indigo-600 text-white shadow-sm'
      : readOnly
        ? 'bg-indigo-100 text-indigo-700 cursor-default'
        : 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={occupied || readOnly}
      title={`${opt.name} — ${opt.price == null ? '—' : money(Number(opt.price))}${occupied ? ' (booked)' : ''}${accessible ? ' · accessible' : ''}`}
      className={`relative h-10 rounded-lg text-[11px] font-semibold tabular-nums transition px-1 flex items-center justify-center ${cls}`}
    >
      <span className="truncate leading-tight">{label ?? opt.name}</span>
      {accessible && (
        <Accessibility className="absolute bottom-0.5 right-0.5 h-3 w-3 opacity-70" />
      )}
    </button>
  );
}

function DriverCell({ hasOpt }: { hasOpt: boolean }) {
  return (
    <div className={`h-14 rounded-xl border border-gray-200 bg-gray-50 flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold tracking-wider text-gray-600 ${hasOpt ? '' : ''}`}>
      <Car className="h-5 w-5 text-gray-600" />
      <span>DRIVER</span>
    </div>
  );
}

function FrontCell({
  opt, label, selectedIds, occupiedIds, onClick, readOnly,
}: {
  opt: paymentPlanItemsApi.PaymentPlanItemOption | null;
  label?: string;
  selectedIds: Set<string>;
  occupiedIds: Set<string>;
  onClick: (opt: paymentPlanItemsApi.PaymentPlanItemOption) => void;
  readOnly: boolean;
}) {
  const money = usePrimaryMoney();
  if (!opt) {
    return (
      <div className="h-14 rounded-xl border border-dashed border-gray-200 flex items-center justify-center text-[10px] text-gray-400 uppercase tracking-wider">
        Front
      </div>
    );
  }
  const isSelected = selectedIds.has(opt.id);
  const isOccupied = occupiedIds.has(opt.id);
  const cls = isOccupied
    ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
    : isSelected
      ? 'bg-indigo-600 text-white shadow-sm'
      : readOnly
        ? 'bg-indigo-100 text-indigo-700 cursor-default'
        : 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200';
  return (
    <button
      type="button"
      onClick={() => onClick(opt)}
      disabled={isOccupied || readOnly}
      title={`${opt.name} — ${opt.price == null ? '—' : money(Number(opt.price))}${isOccupied ? ' (booked)' : ''}`}
      className={`relative h-14 rounded-xl text-sm font-semibold tabular-nums transition flex flex-col items-center justify-center gap-0.5 ${cls}`}
    >
      <span className="text-sm">{label ?? opt.name}</span>
      <span className={`text-[9px] font-semibold tracking-wider ${isSelected ? 'text-indigo-100' : 'text-gray-500'}`}>FRONT</span>
    </button>
  );
}

function LuggageCell() {
  return (
    <div className="h-10 w-16 rounded-lg border border-dashed border-gray-300 flex items-center justify-center bg-gray-50">
      <Briefcase className="h-4 w-4 text-gray-400" />
    </div>
  );
}

/* ─────────── CinemaSeatMap (V298 category=entertainment) ───────────
 *
 * Cinema-style layout used when a Property's category is
 * `entertainment`. Shape mirrors a screening room, not a vehicle:
 *
 *   ┌──────────────── SCREEN ────────────────┐
 *
 *   VIP RECLINERS
 *   A  [1][2][3][4]   [5][6][7][8]
 *   B  [1][2][3][4]   [5][6][7][8]
 *
 *   STANDARD SEATING
 *   C  [1][2][3][4][5][6]   [7][8][9][10][11][12]
 *   …
 *
 * Each Group on the property renders as one titled section. Rows come
 * from the same regex parser as the van layout (`<letters><digits>`),
 * so operators can bulk-generate seats via the group's own bulk tool.
 * A vertical aisle appears near the middle of a section when the max
 * column count is ≥ 6, matching the screening-room mental model.
 * Ungrouped options (legacy rows) render as one implicit section.
 */

export function CinemaSeatMap({
  property, selectedIds, occupiedIds, onToggle, showLegend = true,
}: {
  property: paymentPlanItemsApi.PaymentPlanItem;
  selectedIds: Set<string>;
  occupiedIds: Set<string>;
  onToggle?: (opt: paymentPlanItemsApi.PaymentPlanItemOption) => void;
  showLegend?: boolean;
}) {
  const readOnly = !onToggle;
  const trigger = (opt: paymentPlanItemsApi.PaymentPlanItemOption) => {
    if (!readOnly) onToggle!(opt);
  };

  // Section list = each active group + (if any) an implicit
  // "Seating" section for ungrouped options. Sections with no
  // active options are dropped so the SCREEN block doesn't have
  // a titled but empty slab below it.
  const sections: Array<{ id: string; label: string; options: paymentPlanItemsApi.PaymentPlanItemOption[] }> = [];
  const ungrouped = (property.options ?? []).filter(o => o.active);
  if (ungrouped.length > 0) sections.push({ id: '__ungrouped', label: 'Seating', options: ungrouped });
  for (const g of property.optionGroups ?? []) {
    if (!g.active) continue;
    const opts = (g.options ?? []).filter(o => o.active);
    if (opts.length > 0) sections.push({ id: g.id, label: g.name, options: opts });
  }

  return (
    <div className="space-y-4">
      {showLegend && (
        <div className="rounded-xl border bg-white px-4 py-3 flex items-center gap-4 flex-wrap text-[11px] tracking-wide uppercase text-gray-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-4 w-4 rounded bg-indigo-100 border border-indigo-200" /> Available
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-4 w-4 rounded bg-indigo-600" /> Selected
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-4 w-4 rounded bg-gray-300" /> Booked
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Accessibility className="h-4 w-4 text-gray-700" /> Accessible
          </span>
        </div>
      )}

      <div className="rounded-2xl bg-gray-50/60 p-5 space-y-6">
        {/* SCREEN banner — curved gradient bar mimics the audience-
            facing edge of a projection screen. Kept subtle so the
            seat grid stays the primary read. */}
        <div className="mx-auto max-w-md">
          <div className="h-2 rounded-t-full bg-gradient-to-r from-indigo-300 via-indigo-500 to-indigo-300" />
          <div className="text-center text-[10px] font-semibold tracking-[0.3em] text-gray-500 pt-2">
            SCREEN
          </div>
        </div>

        {sections.map(s => (
          <CinemaSection
            key={s.id}
            label={s.label}
            options={s.options}
            selectedIds={selectedIds}
            occupiedIds={occupiedIds}
            readOnly={readOnly}
            onToggle={trigger}
          />
        ))}
      </div>
    </div>
  );
}

function CinemaSection({
  label, options, selectedIds, occupiedIds, readOnly, onToggle,
}: {
  label: string;
  options: paymentPlanItemsApi.PaymentPlanItemOption[];
  selectedIds: Set<string>;
  occupiedIds: Set<string>;
  readOnly: boolean;
  onToggle: (opt: paymentPlanItemsApi.PaymentPlanItemOption) => void;
}) {
  // V299 — prefer explicit (gridRow, gridCol) when set; fall back to
  // parsing the seat's name (`A1`, `Seat-01`) for legacy rows. Both
  // branches produce the same `rows: Map<label, Array<opt|null>>`
  // shape so the render loop stays uniform.
  const rows: Map<string, Array<paymentPlanItemsApi.PaymentPlanItemOption | null>> = new Map();
  const misfits: paymentPlanItemsApi.PaymentPlanItemOption[] = [];
  let maxCol = 0;
  const seatRe = /^([A-Za-z]+)[\s\-_.]*(\d+)$/;
  const anyPlaced = options.some(o => o.gridRow != null && o.gridCol != null);
  for (const o of options) {
    if (anyPlaced) {
      // Grid-coord path — respect exactly what the editor stored.
      if (o.gridRow == null || o.gridCol == null) { misfits.push(o); continue; }
      // Row labels are letters A..Z... starting at 65; wraps past
      // Z as AA/BB but the editor caps at MAX_ROWS = 30 so single
      // letters cover every case in practice.
      const row = String.fromCharCode(65 + o.gridRow);
      const col = o.gridCol + 1;   // 1-indexed for display parity with names
      if (col > maxCol) maxCol = col;
      if (!rows.has(row)) rows.set(row, []);
      const arr = rows.get(row)!;
      while (arr.length < col) arr.push(null);
      arr[col - 1] = o;
    } else {
      const m = seatRe.exec((o.name ?? '').trim());
      if (!m) { misfits.push(o); continue; }
      const row = m[1].toUpperCase();
      const col = Number(m[2]);
      if (col > maxCol) maxCol = col;
      if (!rows.has(row)) rows.set(row, []);
      const arr = rows.get(row)!;
      while (arr.length < col) arr.push(null);
      arr[col - 1] = o;
    }
  }
  // Normalise every row to the section's maxCol so aisle alignment
  // is consistent across rows.
  for (const [k, arr] of rows) {
    while (arr.length < maxCol) arr.push(null);
    rows.set(k, arr);
  }
  const rowLetters = Array.from(rows.keys()).sort();
  // Aisle position: centred split when ≥ 6 seats wide, otherwise
  // no aisle (small sections look better solid).
  const aisleAt = maxCol >= 6 ? Math.ceil(maxCol / 2) : 0;
  // CSS template — one column per seat plus a narrow aisle column
  // inserted at `aisleAt` when set. Small size-fit units keep the
  // grid readable on mobile.
  const cols: string[] = [];
  for (let c = 0; c < maxCol; c++) {
    if (aisleAt > 0 && c === aisleAt) cols.push('0.4fr');
    cols.push('minmax(0, 1fr)');
  }
  const gridTemplate = cols.join(' ');

  return (
    <div className="space-y-2">
      {label && (
        <div className="text-center text-[11px] font-semibold tracking-widest text-gray-500 uppercase">
          {label}
        </div>
      )}
      <div className="w-fit max-w-full mx-auto">
        {rowLetters.length === 0 ? (
          <div className="text-[11px] italic text-gray-400 text-center py-2">
            No seats parsed in this section.
          </div>
        ) : (
          rowLetters.map(rl => {
            const arr = rows.get(rl)!;
            return (
              <div key={rl} className="flex items-center gap-2 py-1">
                <div className="w-4 text-[10px] font-semibold text-gray-400 text-center">{rl}</div>
                <div className="grid gap-1.5" style={{ gridTemplateColumns: gridTemplate }}>
                  {arr.map((opt, colIdx) => {
                    const cells: JSX.Element[] = [];
                    if (aisleAt > 0 && colIdx === aisleAt) {
                      cells.push(<div key={`aisle-${rl}-${colIdx}`} />);
                    }
                    cells.push(
                      <CinemaSeat
                        key={`${rl}-${colIdx}`}
                        opt={opt}
                        colLabel={colIdx + 1}
                        selectedIds={selectedIds}
                        occupiedIds={occupiedIds}
                        readOnly={readOnly}
                        onToggle={onToggle}
                      />
                    );
                    return cells;
                  })}
                </div>
              </div>
            );
          })
        )}
        {misfits.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 justify-center">
            {misfits.map(o => (
              <CinemaSeat
                key={o.id}
                opt={o}
                colLabel={o.name}
                selectedIds={selectedIds}
                occupiedIds={occupiedIds}
                readOnly={readOnly}
                onToggle={onToggle}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CinemaSeat({
  opt, colLabel, selectedIds, occupiedIds, readOnly, onToggle,
}: {
  opt: paymentPlanItemsApi.PaymentPlanItemOption | null;
  colLabel: number | string;
  selectedIds: Set<string>;
  occupiedIds: Set<string>;
  readOnly: boolean;
  onToggle: (opt: paymentPlanItemsApi.PaymentPlanItemOption) => void;
}) {
  const money = usePrimaryMoney();
  if (!opt) {
    return <div className="h-8 w-8 rounded-md" aria-hidden="true" />;
  }
  const isSelected = selectedIds.has(opt.id);
  const isOccupied = occupiedIds.has(opt.id);
  const isAccessible = /(accessible|wheelchair|handicap)/i.test(
    (opt.description ?? '') + ' ' + (opt.name ?? '')
  );
  const cls = isOccupied
    ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
    : isSelected
      ? 'bg-indigo-600 text-white'
      : readOnly
        ? 'bg-indigo-100 text-indigo-700 cursor-default'
        : 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200';
  return (
    <button
      type="button"
      onClick={() => onToggle(opt)}
      disabled={isOccupied || readOnly}
      title={`${opt.name} — ${opt.price == null ? '—' : money(Number(opt.price))}${isOccupied ? ' (booked)' : ''}${isAccessible ? ' · accessible' : ''}`}
      className={`relative h-8 w-8 rounded-md text-[10px] font-semibold tabular-nums transition flex items-center justify-center ${cls}`}
    >
      {typeof colLabel === 'number' ? colLabel : opt.name}
      {isAccessible && (
        <Accessibility className="absolute -bottom-0.5 -right-0.5 h-3 w-3 opacity-80" />
      )}
    </button>
  );
}
