import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../ui/card';
import { Button } from '../../ui/button';
import { Input } from '../../ui/input';
import { Badge } from '../../ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../../ui/select';
import { Layers, Save, RotateCcw, Building2, Link2, Search, X, LayoutGrid, Plus, Minus, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import * as platformApi from '../../../api/platform';
import { NAV_LEAVES } from '../../../config/nav';
import { useConfirm } from '../../../context/ConfirmContext';
import { StatCardsSkeleton } from '../../common/LoadingSkeletons';

/**
 * v-tenant-modules-icons — module → nav-leaf icon lookup so every
 * tile carries the same identity glyph the tenant sees in their
 * sidebar + AppLauncher. Falls back to a neutral grid icon when a
 * module has no leaf (settings-only keys). Prefers non-derived
 * leaves so "Students" (inherits `enrollment`) doesn't hijack the
 * Enrollment glyph.
 */
const MODULE_ICON: Record<string, LucideIcon> = (() => {
  const map: Record<string, LucideIcon> = {};
  for (const leaf of NAV_LEAVES) {
    if (!leaf.module || !leaf.icon) continue;
    // First leaf per module wins so we don't overwrite the canonical
    // one with a derived view.
    if (!map[leaf.module]) map[leaf.module] = leaf.icon;
  }
  return map;
})();

/**
 * v-tenant-modules-menu-alignment — the "Modules & Apps" grid renders
 * from the code-module registry (module_assignments), but the sidebar
 * the tenant actually sees is nav-driven. Two nav items are derived
 * views over another module's controllers and have no independent
 * gate: Students (inherits Enrollment) and Patients (inherits
 * Encounter). One code module has no sidebar entry: Medical Service
 * (managed inline from Encounter's detail dialog).
 *
 * Rather than adding synthetic module_assignments rows for the derived
 * views (which would create toggles that flip nothing on the backend)
 * or hiding Medical Service via a status='draft' migration (which
 * lies about its state), we shape display purely on the FE:
 *
 *   HIDDEN_MODULE_KEYS — dropped from the grid entirely.
 *   INHERIT_TILES      — read-only tiles injected before a specific
 *                        gate module, mirroring the Permission Matrix
 *                        inherit-row pattern.
 *   LABEL_OVERRIDES    — display labels that don't match the raw key.
 */
const HIDDEN_MODULE_KEYS = new Set([
  // Data-model helpers with no user-facing app tile — permission
  // gates only. Toggling them here would mislead the operator into
  // thinking there's a sidebar leaf to enable.
  'medical-service',
  // Settings-only modules: no page in the sidebar, no Apps-launcher
  // tile. They gate a slice of admin actions inside another app:
  //   * hr_telegram   — Telegram bot config (admin sub-setting
  //                     under Employees/Settings)
  //   * qr_attendance — QR / Offices management (dialog off the
  //                     Attendance page, V116). The Attendance leaf
  //                     itself is `attendance`; this row is the
  //                     admin gate on the Manage Offices dialog.
  //   * office        — same offices concept, retired standalone
  //                     leaf (see nav.ts comment); kept as a
  //                     permission key so back-end @perm.allow calls
  //                     don't break.
  'hr_telegram',
  'qr_attendance',
  'office',
  // Display-only module rows — no nav leaf reads them as a gate, so
  // the toggle here has no effect. Kept in module_assignments (so
  // Module Categories still lists them) but hidden from the tenant
  // grid to stop operators asking why the toggle "does nothing":
  //   * payment       — historical row from V80 / V203 (module
  //                     'payment' with category 'accounting'). No
  //                     nav leaf uses module:'payment' — the real
  //                     payment surfaces are `payment_plan` and
  //                     `payment_collection`, each with their own
  //                     dedicated toggle.
  //   * time-tracking — sidebar grouping label (nav.ts uses it as a
  //                     `group` id, never as a leaf's `module`). Its
  //                     children (attendance / overtime / all-leave
  //                     / exception) each carry the real gate.
  'payment',
  'time-tracking',
  //   * item — a manual row under Stock that no page or endpoint reads;
  //     the Items page is gated by `stock` (shown as the Items tile).
  'item',
]);

const LABEL_OVERRIDES: Record<string, string> = {
  enrollment:         'Enrollments',
  'class-attendance': 'Attendance',
};

/**
 * Menus vs apps. A catalog row with children is a MENU: it renders as a
 * heading and its children as app tiles, each installed on its own.
 *   - If the menu's own key also gates a page (a nav leaf uses it), that
 *     page is an app too and gets its own tile under the heading — e.g.
 *     `expenses`: the Purchases menu over Vendors / Bill, whose key is
 *     the Expense page's gate (its own row was dropped in V201).
 *   - Otherwise the key gates no page (Sale, Payroll Management, Reports…)
 *     and has no tile: it follows its children — on while any is on — so
 *     a server-side gate on it (/api/v1/reports) never blocks an
 *     installed child.
 * A row with no children (Approval, Quotation…) is simply an app.
 */
const NAV_MODULE_KEYS = new Set(NAV_LEAVES.map(l => l.module).filter((m): m is string => !!m));
/** Tile label when a menu's own page reads differently from the menu. */
const SELF_TILE_LABEL: Record<string, string> = {
  expenses: 'Expense',
  stock:    'Items',
};

interface InheritTile {
  key: string;         // synthetic display key (not a real module)
  label: string;
  inheritsFrom: string;// real module key whose enabled-state we mirror
}
const INHERIT_TILES: Record<string, InheritTile[]> = {
  // Injected at the START of each category's tile list.
  education:  [{ key: 'students', label: 'Students', inheritsFrom: 'enrollment' }],
  healthcare: [{ key: 'patients', label: 'Patients', inheritsFrom: 'encounter'  }],
};
// A tile renders in whichever category holds its parent module, not by
// the category key above: categories are renamed / re-keyed in Module
// Categories per deployment, and the tile must follow its switch.
const ALL_INHERIT_TILES: InheritTile[] = Object.values(INHERIT_TILES).flat();

/**
 * Super Admin → Tenant Modules. Pick a company, toggle which menu
 * modules they have access to. Saved values write to {@code tenant_modules}
 * (V73) and gate both the sidebar visibility (via /me/modules on the
 * tenant side) and the API surface (via TenantModuleGuard on the
 * backend). Absence of a row = enabled, so new tenants start with
 * every module on by default.
 */
export function TenantModules() {
  const [tenants, setTenants] = useState<platformApi.PlatformTenant[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [catalog, setCatalog] = useState<string[]>([]);
  const [categories, setCategories] = useState<platformApi.ModuleCategory[]>([]);
  const [original, setOriginal] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [loadingTenants, setLoadingTenants] = useState(false);
  const [loadingFlags, setLoadingFlags] = useState(false);
  const [saving, setSaving] = useState(false);
  // Client-side filters — the tenant's module catalog is small enough
  // (a few dozen rows), so we don't need server-side filtering. Search
  // matches the display label (case-insensitive), and stateFilter
  // narrows to enabled/disabled tiles only.
  //
  // Default = 'enabled' — an SA opening the page usually wants to see
  // what a tenant CURRENTLY has (to audit or turn off), not the full
  // catalog of every possible module. The "All" chip is one click away
  // when they need to grant a new module.
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'enabled' | 'disabled'>('enabled');
  const confirm = useConfirm();

  useEffect(() => {
    (async () => {
      setLoadingTenants(true);
      try {
        const list = await platformApi.tenants.list({ lite: true });
        // Hide the synthetic 'platform' tenant — it's the super-admin
        // workspace, not a customer site, and has no menus to gate.
        const customer = list.filter(t => t.slug !== 'platform');
        setTenants(customer);
        if (customer.length > 0 && !selectedTenantId) {
          setSelectedTenantId(customer[0].id);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Failed to load companies');
      } finally {
        setLoadingTenants(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedTenantId) return;
    (async () => {
      setLoadingFlags(true);
      try {
        const res = await platformApi.tenantModules.get(selectedTenantId);
        setCatalog(res.catalog);
        // Fallback when backend predates categories: render every module
        // under a single ungrouped pseudo-category so the UI still works.
        setCategories(res.categories ?? [
          {
            key: 'all', label: 'Modules',
            modules: res.catalog.map(k => ({
              key: k, label: k, status: 'complete' as const, source: 'code' as const, children: [],
            })),
          },
        ]);
        setOriginal(res.modules);
        setDraft(res.modules);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Failed to load modules');
      } finally {
        setLoadingFlags(false);
      }
    })();
  }, [selectedTenantId]);

  const dirty = useMemo(
    () => catalog.some(k => Boolean(draft[k]) !== Boolean(original[k])),
    [catalog, draft, original],
  );

  /** Switching company reloads the flags and would silently drop any
   *  unsaved toggles — ask first. Cancel keeps the current company. */
  const handleTenantChange = async (id: string) => {
    if (id === selectedTenantId) return;
    if (dirty && !(await confirm({
      title: 'Discard unsaved changes?',
      message: `Your module changes for ${tenants.find(t => t.id === selectedTenantId)?.name ?? 'this company'} have not been saved. Switching company discards them.`,
      confirmLabel: 'Discard',
      variant: 'destructive',
    }))) return;
    setSelectedTenantId(id);
  };

  /** Menus with no page of their own (see NAV_MODULE_KEYS), deepest
   *  first, each with every key beneath it. */
  const followerMenus = useMemo(() => {
    const out: Array<{ key: string; below: string[] }> = [];
    const walk = (ns: platformApi.ModuleNode[]): string[] => {
      const keys: string[] = [];
      for (const n of ns) {
        keys.push(n.key);
        if (n.children?.length) {
          const below = walk(n.children);
          keys.push(...below);
          if (!NAV_MODULE_KEYS.has(n.key)) out.push({ key: n.key, below });
        }
      }
      return keys;
    };
    for (const c of categories) walk(c.modules);
    return out;
  }, [categories]);

  /** A page-less menu is on while any app beneath it is on. */
  const withMenus = (d: Record<string, boolean>) => {
    const out = { ...d };
    for (const m of followerMenus) out[m.key] = m.below.some(k => Boolean(out[k]));
    return out;
  };

  const handleToggle = (key: string) =>
    setDraft(d => withMenus({ ...d, [key]: !d[key] }));

  /**
   * Flatten a category's module tree to its leaf keys for the toggle
   * grid. Tree position (parent module / sub-menu) is a planning
   * concept managed in Module Categories; here we just enumerate
   * every togglable key so a tenant admin can flip each one.
   */
  const flattenModules = (nodes: platformApi.ModuleNode[]): Array<{ key: string; label: string }> => {
    const out: Array<{ key: string; label: string }> = [];
    const walk = (ns: platformApi.ModuleNode[]) => {
      for (const n of ns) {
        // Preserve the BE-supplied label (module_assignments.label) so
        // the display picks up SA edits + V253-style DB renames without
        // any client-side transform. Falls back to key-derived title
        // case at render time when the BE omits label (older deploys).
        out.push({ key: n.key, label: n.label });
        if (n.children?.length) walk(n.children);
      }
    };
    walk(nodes);
    return out;
  };

  /** Fallback for when the BE omits label. Handles BOTH kebab (`-`)
   *  AND snake (`_`) separators so keys like `payment_plan` don't
   *  render as `Payment_plan` (the previous regex only replaced `-`,
   *  leaving the underscore intact — flagged by an operator). */
  const prettifyKey = (key: string): string =>
    key.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  /**
   * Parent (category) toggle: bulk-flip every child to the same state.
   * Click semantics:
   *   - All children currently ON  → turn all OFF
   *   - Any child currently OFF    → turn all ON
   * Matches the most common pattern users expect from a "select all"
   * checkbox in spreadsheet UIs.
   */
  const handleCategoryToggle = (keys: string[]) => {
    // v-tenant-modules-category-visible-count — caller passes the
    // currently-visible (post-filter) keys so the bulk flip only
    // touches what the operator sees. Callers must pass a non-empty
    // list; the render skips categories with no visible tiles.
    if (keys.length === 0) return;
    const allOn = keys.every(k => Boolean(draft[k]));
    const next = !allOn;
    setDraft(d => {
      const out = { ...d };
      for (const k of keys) out[k] = next;
      return withMenus(out);
    });
  };

  const handleReset = () => setDraft(original);

  const handleSave = async () => {
    if (!selectedTenantId || !dirty) return;
    setSaving(true);
    try {
      // Send only the changed keys — the backend's setAll() leaves
      // absent keys untouched, so this minimises both write volume
      // and the chance of clobbering a concurrent edit on a flag we
      // didn't actually toggle in this session.
      const changed: Record<string, boolean> = {};
      for (const k of catalog) {
        if (Boolean(draft[k]) !== Boolean(original[k])) changed[k] = Boolean(draft[k]);
      }
      const res = await platformApi.tenantModules.set(selectedTenantId, changed);
      setOriginal(res.modules);
      setDraft(res.modules);
      toast.success('Module access updated');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save modules');
    } finally {
      setSaving(false);
    }
  };

  // Global enabled/disabled counters exclude HIDDEN_MODULE_KEYS so the
  // top-of-page badge matches what the operator actually sees below.
  // Without this, adding a new hidden entry silently drifted the total.
  const visibleCatalog = catalog.filter(k => !HIDDEN_MODULE_KEYS.has(k));
  const enabledCount = visibleCatalog.filter(k => draft[k]).length;
  const disabledCount = visibleCatalog.length - enabledCount;
  const selectedTenant = tenants.find(t => t.id === selectedTenantId);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3 space-y-3">
          <div className="filter-strip items-end justify-between">
            <div className="flex-1 min-w-[260px] shrink-0">
              <label className="text-xs font-medium text-gray-600 mb-1.5 block flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5" /> Company
              </label>
              <Select value={selectedTenantId} onValueChange={v => void handleTenantChange(v)} disabled={loadingTenants}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={loadingTenants ? 'Loading…' : 'Pick a company'} />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map(t => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} <span className="text-gray-400 ml-1">({t.slug})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge variant="outline" className="border-emerald-300 text-emerald-700 bg-emerald-50">
                {enabledCount} enabled
              </Badge>
              <Badge variant="outline" className="border-slate-300 text-slate-700 bg-slate-50">
                {disabledCount} disabled
              </Badge>
            </div>
          </div>
          {/* Search + state filter row — same shape as the list-page
              filter-strip so operators recognise the pattern. Chips
              swap state via a single controlled var; empty categories
              are hidden further below in the render pass. */}
          <div className="filter-strip">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <Input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search modules by name…"
                className="h-9 pl-8 pr-8 text-sm"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  aria-label="Clear search"
                  title="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {(['all', 'enabled', 'disabled'] as const).map(k => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStateFilter(k)}
                  className={`h-9 px-3 rounded-md text-xs font-medium border transition-colors capitalize ${
                    stateFilter === k
                      ? k === 'enabled'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                        : k === 'disabled'
                          ? 'border-slate-300 bg-slate-100 text-slate-700'
                          : 'border-blue-300 bg-blue-50 text-blue-700'
                      : 'border-transparent bg-gray-50 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            {(search || stateFilter !== 'all') && (
              <Button
                variant="ghost" size="sm"
                onClick={() => { setSearch(''); setStateFilter('all'); }}
                className="h-9 text-xs text-gray-500 hover:text-gray-700 shrink-0"
                title="Clear filters"
              >
                Clear
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loadingFlags || (loadingTenants && tenants.length === 0) ? (
            <StatCardsSkeleton cards={8} className="grid grid-cols-2 md:grid-cols-4 gap-3" />
          ) : selectedTenant == null ? (
            <p className="text-sm text-gray-500">No company selected.</p>
          ) : (
            <div className="space-y-4">
              {(() => {
                // Precompute term + filter matchers once per render.
                // The tile-level filter narrows what shows in each
                // category; the category header still shows totals
                // for the FULL category so the "N / M enabled" badge
                // stays a truthful audit, not a filtered ratio.
                const term = search.trim().toLowerCase();
                const matchesSearch = (label: string, key: string) =>
                  !term || label.toLowerCase().includes(term) || key.toLowerCase().includes(term);
                const matchesState = (on: boolean) =>
                  stateFilter === 'all'
                  || (stateFilter === 'enabled'  && on)
                  || (stateFilter === 'disabled' && !on);
                const rendered: ReactNode[] = [];
                for (const cat of categories) {
                  // Sections: loose apps first, then one heading per menu.
                  type TileItem = { key: string; label: string };
                  const labelOf = (key: string, label: string) =>
                    LABEL_OVERRIDES[key] ?? (label && label.trim() ? label : prettifyKey(key));
                  const loose: TileItem[] = [];
                  const menus: Array<{ key: string; label: string; tiles: TileItem[] }> = [];
                  for (const n of cat.modules) {
                    if (!n.children?.length) {
                      loose.push({ key: n.key, label: labelOf(n.key, n.label) });
                      continue;
                    }
                    const tiles: TileItem[] = [];
                    if (NAV_MODULE_KEYS.has(n.key)) {
                      tiles.push({ key: n.key, label: SELF_TILE_LABEL[n.key] ?? labelOf(n.key, n.label) });
                    }
                    for (const c of flattenModules(n.children)) tiles.push({ key: c.key, label: labelOf(c.key, c.label) });
                    menus.push({ key: n.key, label: labelOf(n.key, n.label), tiles });
                  }
                  const shown = (t: TileItem, menuLabel = '') =>
                    !HIDDEN_MODULE_KEYS.has(t.key)
                    && (matchesSearch(t.label, t.key) || (!!menuLabel && matchesSearch(menuLabel, '')))
                    && matchesState(Boolean(draft[t.key]));
                  const visibleLoose = loose.filter(t => shown(t));
                  const visibleMenus = menus
                    .map(m => ({ ...m, tiles: m.tiles.filter(t => shown(t, m.label)) }))
                    .filter(m => m.tiles.length > 0);
                  const tileKeys = [...loose, ...menus.flatMap(m => m.tiles)].map(t => t.key);
                  const inheritTiles = ALL_INHERIT_TILES.filter(t => tileKeys.includes(t.inheritsFrom));
                  // Apply search + state filter to the inherit tiles.
                  const visibleInheritTiles = inheritTiles.filter(t => {
                    const parentOn = Boolean(draft[t.inheritsFrom]);
                    return matchesSearch(t.label, t.key) && matchesState(parentOn);
                  });
                  // Skip categories where the filter left nothing to render.
                  if (visibleInheritTiles.length === 0 && visibleLoose.length === 0 && visibleMenus.length === 0) continue;
                  // v-tenant-modules-category-visible-count — the
                  // header badge + Install all / Uninstall all button
                  // must reflect what the operator actually SEES after
                  // the state filter. Only real app tiles count; inherit
                  // tiles mirror their parent and menus follow their
                  // children.
                  const visibleKeys = [...visibleLoose, ...visibleMenus.flatMap(m => m.tiles)].map(t => t.key);
                  const total = visibleKeys.length;
                  const on = visibleKeys.filter(k => draft[k]).length;
                  const allOn = on === total && total > 0;
                  const noneOn = on === 0;
                  const renderInherit = (tile: InheritTile) => {
                    const parentOn = Boolean(draft[tile.inheritsFrom]);
                    const parentLabel = LABEL_OVERRIDES[tile.inheritsFrom]
                      ?? tile.inheritsFrom.replace(/-/g, ' ');
                    const Icon = MODULE_ICON[tile.inheritsFrom] ?? Link2;
                    return (
                      // v-tenant-modules-drawer-tile — matching
                      // drawer density for inherit tiles.
                      // Non-clickable (read-only) with a Link2
                      // corner chip signalling their derived
                      // state.
                      <div
                        key={tile.key}
                        title={`Inherits from ${parentLabel} — no independent toggle`}
                        className="relative flex flex-col items-center justify-start gap-1.5 rounded-lg p-2"
                      >
                        <span className="absolute top-1 right-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-200 text-slate-500 shadow-sm">
                          <Link2 className="h-2.5 w-2.5" />
                        </span>
                        <span className={`h-12 w-12 rounded-xl flex items-center justify-center shadow-sm border border-dashed ${
                          parentOn
                            ? 'bg-gradient-to-br from-blue-50 to-indigo-50 text-blue-600 border-blue-200'
                            : 'bg-gradient-to-br from-slate-50 to-slate-100 text-slate-400 border-slate-300 grayscale'
                        }`}>
                          <Icon className="h-5 w-5" />
                        </span>
                        <span
                          className={`text-[11px] leading-tight text-center line-clamp-2 w-full ${
                            parentOn ? 'text-slate-900 font-medium' : 'text-slate-500'
                          }`}
                        >
                          {tile.label}
                        </span>
                      </div>
                    );
                  };
                  const renderTile = ({ key, label: displayLabel }: TileItem) => {
                    // v-tenant-modules-install-button — every tile
                    // reads as an app-store card. Draft-side only; the
                    // Save panel below commits the batched changes.
                    const Icon = MODULE_ICON[key] ?? LayoutGrid;
                    const on = Boolean(draft[key]);
                    return (
                      // v-tenant-modules-drawer-tile — the whole
                      // tile is the button. Installed apps show
                      // a colorful icon; not-installed apps are
                      // muted with a corner "+" hint. Hovering
                      // reveals the install/uninstall verb.
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleToggle(key)}
                        title={on ? `Uninstall ${displayLabel}` : `Install ${displayLabel}`}
                        className="group relative flex flex-col items-center justify-start gap-1.5 rounded-lg p-2 transition-colors hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-200"
                        aria-label={on ? `Uninstall ${displayLabel} for ${selectedTenant.name}` : `Install ${displayLabel} for ${selectedTenant.name}`}
                      >
                        {/* Corner action chip — quiet by default,
                            brightens on hover / focus so the toggle
                            intent is discoverable without adding a
                            permanent button. */}
                        <span className={`absolute top-1 right-1 inline-flex h-4 w-4 items-center justify-center rounded-full shadow-sm transition-opacity duration-150 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 ${
                          on ? 'bg-rose-500 text-white' : 'bg-emerald-500 text-white'
                        }`}>
                          {on
                            ? <Minus className="h-2.5 w-2.5" />
                            : <Plus className="h-2.5 w-2.5" />}
                        </span>
                        <span className={`h-12 w-12 rounded-xl flex items-center justify-center shadow-sm ${
                          on
                            ? 'bg-gradient-to-br from-blue-100 to-indigo-100 text-blue-700'
                            : 'bg-gradient-to-br from-slate-100 to-slate-200 text-slate-400 grayscale'
                        }`}>
                          <Icon className="h-5 w-5" />
                        </span>
                        <span
                          className={`text-[11px] leading-tight text-center line-clamp-2 w-full ${
                            on ? 'text-slate-900 font-medium' : 'text-slate-500'
                          }`}
                        >
                          {displayLabel}
                        </span>
                      </button>
                    );
                  };
                  const GRID = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3';
                  rendered.push(
                  <div
                    key={cat.key}
                    className={`rounded-lg border ${
                      allOn ? 'border-emerald-200' : noneOn ? 'border-slate-200' : 'border-amber-200'
                    }`}
                  >
                    {/* Parent header — bulk-flip toggle + counter. The
                        category-level switch is the "App" gate the admin
                        flips when they want every sub-module on or off
                        in one click. */}
                    <div
                      className={`flex items-center justify-between px-4 py-3 rounded-t-lg ${
                        allOn ? 'bg-emerald-50/60' : noneOn ? 'bg-slate-50' : 'bg-amber-50/60'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Layers className={`h-4 w-4 shrink-0 ${
                          allOn ? 'text-emerald-600' : noneOn ? 'text-slate-400' : 'text-amber-600'
                        }`} />
                        <p className="text-sm font-semibold">{cat.label}</p>
                        <Badge
                          variant="outline"
                          className={`text-[11px] ${
                            allOn
                              ? 'border-emerald-300 text-emerald-700 bg-emerald-50'
                              : noneOn
                              ? 'border-slate-300 text-slate-700 bg-slate-100'
                              : 'border-amber-300 text-amber-700 bg-amber-50'
                          }`}
                        >
                          {on} / {total} enabled
                        </Badge>
                      </div>
                      {/* v-tenant-modules-install-button — category
                          bulk action mirrors the per-tile buttons.
                          When fully installed shows Uninstall All;
                          otherwise Install All flips every child on
                          (partial-state is treated as "not fully
                          installed" per the previous Switch's
                          semantics). */}
                      {allOn ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleCategoryToggle(visibleKeys)}
                          className="h-7 text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                          aria-label={`Uninstall all in ${cat.label} for ${selectedTenant.name}`}
                        >
                          <Minus className="h-3.5 w-3.5 mr-1" /> Uninstall all
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleCategoryToggle(visibleKeys)}
                          className="h-7 border-emerald-300 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                          aria-label={`Install all in ${cat.label} for ${selectedTenant.name}`}
                        >
                          <Plus className="h-3.5 w-3.5 mr-1" /> Install all
                        </Button>
                      )}
                    </div>

                    {/* Apps — every tile installs on its own. Loose apps
                        first (Students / Patients inherit tiles lead),
                        then one block per menu: its heading, then its
                        apps. Only tiles that survive the search + state
                        filter render; hidden ones keep their state. */}
                    {(visibleInheritTiles.length > 0 || visibleLoose.length > 0) && (
                      <div className={`${GRID} p-3`}>
                        {visibleInheritTiles.map(renderInherit)}
                        {visibleLoose.map(renderTile)}
                      </div>
                    )}
                    {visibleMenus.map(m => (
                      <div key={m.key} className="border-t border-slate-100 px-3 pb-3 pt-2">
                        <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{m.label}</p>
                        <div className={GRID}>{m.tiles.map(renderTile)}</div>
                      </div>
                    ))}
                  </div>
                  );
                }
                if (rendered.length === 0) {
                  return (
                    <p className="text-sm text-gray-500 py-6 text-center">
                      No modules match the current filter.
                    </p>
                  );
                }
                return rendered;
              })()}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Save changes</CardTitle>
          <CardDescription className="text-xs">
            Changes take effect on the tenant's next page load. Already-open
            tabs will get 403 from the gated endpoints until they refresh.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2">
            <Button onClick={handleSave} disabled={!dirty || saving}>
              <Save className="h-4 w-4 mr-1.5" />
              {saving ? 'Saving…' : 'Save'}
            </Button>
            <Button variant="outline" onClick={handleReset} disabled={!dirty || saving}>
              <RotateCcw className="h-4 w-4 mr-1.5" />
              Reset
            </Button>
            {dirty && (
              <span className="text-xs text-amber-600 ml-2">Unsaved changes</span>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
