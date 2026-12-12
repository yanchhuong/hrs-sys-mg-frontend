/**
 * PosCategoryChips — the POS category row, sized to the screen.
 *
 * v-pos-chip-fit — every chip shows while the row has room for it; only
 * the ones that don't fit fold into "+N more". A wide screen shows the
 * whole list with no "+N more"; a narrow one folds more. The selected
 * chip always stays in view (fitChips gives it the last shown place).
 *
 * Widths come from an invisible copy of every chip, measured after
 * layout and again whenever the row or the copy resizes (window, search
 * box opening, web fonts arriving), so the row never shows a cut chip.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { catLabel, fitChips } from '../../utils/categoryChips';

/** The `.chip-row` gap (0.375rem). */
const GAP = 6;
const CHIP = 'px-3 h-7 rounded-full border text-xs font-medium whitespace-nowrap transition';
const CHIP_IDLE = 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50';
const CHIP_ON = 'border-emerald-500 bg-emerald-50 text-emerald-700';

type Fit = { shown: number[]; folded: number[] };

export function PosCategoryChips({ keys, counts, active, onChange }: {
  /** Chips in order, 'all' first, already without empty buckets. */
  keys: readonly string[];
  counts: ReadonlyMap<string, number>;
  active: string;
  onChange: (key: string) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const activeIdx = keys.indexOf(active);
  // Labels carry the counts, so a count change can change a width.
  const signature = keys.map(k => `${k}:${counts.get(k) ?? 0}`).join('|');

  useLayoutEffect(() => {
    const row = rowRef.current;
    const box = measureRef.current;
    if (!row || !box) return;
    const run = () => {
      const els = Array.from(box.children) as HTMLElement[];
      const widths = els.slice(0, keys.length).map(e => e.getBoundingClientRect().width);
      const moreW = els[keys.length]?.getBoundingClientRect().width ?? 0;
      const next = fitChips(widths, row.clientWidth, moreW, GAP, activeIdx);
      setFit(prev => (prev && sameFit(prev, next) ? prev : next));
    };
    run();
    const ro = new ResizeObserver(run);
    ro.observe(row);
    ro.observe(box);
    return () => ro.disconnect();
    // `keys` is covered by the signature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, activeIdx]);

  const chip = (key: string, measure = false) => {
    const on = key === active;
    return (
      <button
        key={key}
        type="button"
        tabIndex={measure ? -1 : undefined}
        onClick={measure ? undefined : () => onChange(key)}
        className={`${CHIP} ${on ? CHIP_ON : CHIP_IDLE}`}
      >
        {catLabel(key)}
        <span className="ml-1 text-[10px] opacity-70">({counts.get(key) ?? 0})</span>
      </button>
    );
  };

  const { shown, folded } = fit ?? { shown: keys.map((_, i) => i), folded: [] };

  return (
    <div className="relative flex-1 min-w-0 overflow-hidden">
      <div ref={rowRef} className="chip-row">
        {shown.map(i => chip(keys[i]))}
        {folded.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`${CHIP} ${CHIP_IDLE}`}
                title={`Show ${folded.length} more categor${folded.length === 1 ? 'y' : 'ies'}`}
              >
                +{folded.length} more
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-1 max-h-[60vh] overflow-y-auto hover-scroll-y">
              {folded.map(i => {
                const key = keys[i];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onChange(key)}
                    className="w-full flex items-center justify-between px-2 py-1.5 rounded text-xs text-left hover:bg-gray-100"
                  >
                    <span>{catLabel(key)}</span>
                    <span className="text-[10px] text-gray-500 tabular-nums">({counts.get(key) ?? 0})</span>
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>
        )}
      </div>
      {/* Invisible copy for measuring: every chip, then the widest "+N more". */}
      <div
        ref={measureRef}
        aria-hidden
        className="absolute left-0 top-0 flex w-max invisible pointer-events-none"
        style={{ gap: GAP }}
      >
        {keys.map(k => chip(k, true))}
        <button type="button" tabIndex={-1} className={`${CHIP} ${CHIP_IDLE}`}>+{keys.length} more</button>
      </div>
    </div>
  );
}

function sameFit(a: Fit, b: Fit): boolean {
  return a.shown.length === b.shown.length && a.shown.every((v, i) => v === b.shown[i])
    && a.folded.length === b.folded.length;
}
