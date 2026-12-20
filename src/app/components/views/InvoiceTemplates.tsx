import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBankAccounts } from '../../hooks/useBankAccounts';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button, PlainButton } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import { LEN } from '../../utils/validation';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '../ui/dialog';
import {
  FileText, Plus, RefreshCw, Trash2, Edit3, Star, StarOff, Loader2, Copy, Lock,
  AlignLeft, AlignCenter, AlignRight,
  Circle, Square, RectangleHorizontal,
  Info, Image as ImageIcon,
} from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import { useLogoTint } from '../../utils/useLogoTint';
import { useConfirm } from '../../context/ConfirmContext';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { TableRowsSkeleton } from '../common/LoadingSkeletons';
import { ListError } from '../common/ListStates';
import { hexToRgb, toBandTint } from '../../utils/logoColor';
import { useCompanyLogo, useCompanyInfo } from '../../hooks/useCompanyLogo';
import { BookInvoiceBody, type BookInvoiceData } from '../print/BookInvoiceBody';
import { usePrimaryCurrency } from '../../hooks/usePrimaryCurrency';
import { convertAmount } from '../../utils/currencyMath';
import { formatCurrencyAmount } from '../../utils/format';
import {
  invoiceTemplates, defaultTemplateConfig, withDefaults,
} from '../../api/invoiceTemplates';
import type {
  InvoiceTemplate, TemplateKind, TemplateConfig, UpsertInvoiceTemplate,
  LogoPosition, LogoShape, PaperSize,
} from '../../api/invoiceTemplates';

/** Effective paper size — resolves the paperSize field against the
 *  template's kind. Kept in one place so preview / print / editor
 *  agree on the fallback. */
function effectivePaperSize(config: TemplateConfig, kind: TemplateKind): PaperSize {
  return config.paperSize ?? (kind === 'receipt' ? '80mm' : 'A4');
}
function isThermal(size: PaperSize): boolean {
  return size === '58mm' || size === '80mm';
}
const PAPER_SIZE_META: Record<PaperSize, { label: string; hint: string; widthPx: number }> = {
  'A4':   { label: 'A4',   hint: '210 × 297 mm — standard invoice',    widthPx: 210 * 3 },
  'A5':   { label: 'A5',   hint: '148 × 210 mm — compact invoice',     widthPx: 148 * 3 },
  '80mm': { label: '80 mm', hint: 'POS thermal — standard receipt',    widthPx:  80 * 3 },
  '58mm': { label: '58 mm', hint: 'POS thermal — narrow receipt',      widthPx:  58 * 3 },
};

const KIND_META: Record<TemplateKind, { label: string; cls: string }> = {
  invoice: { label: 'Invoice', cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  receipt: { label: 'Receipt', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
};

/**
 * Starter presets — the operator picks one from the gallery when
 * they hit "New template" instead of starting on a blank canvas.
 * Each preset is (a) a full TemplateConfig, (b) a name we pre-fill
 * the editor with, and (c) a short description explaining who this
 * layout fits. Adding a new preset here is a one-liner change; no
 * plumbing needed downstream.
 */
type TemplatePreset = {
  id: string;
  name: string;
  description: string;
  kind: TemplateKind;
  config: TemplateConfig;
  /** Flag the built-in "recommended" starting points — one per kind.
   *  The gallery highlights these two above the other samples so a
   *  tenant landing here for the first time knows where to start. */
  isRecommendedDefault?: boolean;
};

const SAMPLE_PRESETS: TemplatePreset[] = [
  {
    id: 'classic-bilingual',
    name: 'Classic Bilingual',
    description: 'Cambodian formal layout — logo left, full column set, signatures. Matches today\'s built-in default. Best for B2B commercial invoices.',
    kind: 'invoice',
    config: defaultTemplateConfig(),
    isRecommendedDefault: true,
  },
  {
    id: 'shop-book-a5',
    name: 'Shop Book · A5',
    description: 'Like a carbon-copy invoice book: your shop name large in Khmer, payment QRs in the top corners, numbered rows down to the total, the date line and Buyer / Seller signatures. Type the shop name and tagline under Header.',
    kind: 'invoice',
    config: {
      ...defaultTemplateConfig(),
      layout: 'book',
      paperSize: 'A5',
      header: { ...defaultTemplateConfig().header, accentColor: '#1e40af', shopName: '', tagline: '' },
    },
  },
  {
    id: 'thermal-80-receipt',
    name: 'Thermal 80 mm · Receipt',
    description: 'Standard 80 mm POS thermal roll — narrow strip with Item / Amount, red PAID stamp, thank-you footer. Good for coffee shops and small retail.',
    kind: 'receipt',
    config: {
      paperSize: '80mm',
      header: {
        showLogo: false, logoPosition: 'middle', logoShape: 'rectangle', logoSize: 40,
        showCompanyBlock: true, title: 'Receipt', accentColor: '#dc2626',
      },
      columns:      { item: true, uom: false, quantity: true, unitPrice: true, total: true },
      columnLabels: { item: 'Item', quantity: 'Qty', unitPrice: 'Price', total: 'Amount' },
      footer: {
        showBanking: false, showTerms: false, showThankYou: true,
        thankYouText: 'Thank you!',
        showCustomerSignature: false, showSellerSignature: false,
      },
    },
    isRecommendedDefault: true,
  },
  {
    id: 'centered-logo-formal',
    name: 'Centered Logo — Formal',
    description: 'Logo centered above the company name for a more ceremonial look. All columns on, both signature blocks, terms + thank-you printed.',
    kind: 'invoice',
    config: {
      header: {
        showLogo: true, logoPosition: 'middle', logoShape: 'square', logoSize: 80,
        showCompanyBlock: true, title: 'Invoice', accentColor: '#0f172a',
      },
      columns:      { item: true, uom: true, quantity: true, unitPrice: true, total: true },
      columnLabels: { item: 'Description', uom: 'UOM', quantity: 'Qty', unitPrice: 'Unit Price', total: 'Amount' },
      footer: {
        showBanking: true, showTerms: true, showThankYou: true,
        thankYouText: 'Thank you for your business.',
        showCustomerSignature: true, showSellerSignature: true,
      },
    },
  },
  {
    id: 'branded-premium',
    name: 'Branded Premium',
    description: 'Larger logo (right-aligned), navy accent, all columns, full footer with banking + terms + both signatures. For a polished corporate look.',
    kind: 'invoice',
    config: {
      header: {
        showLogo: true, logoPosition: 'right', logoShape: 'square', logoSize: 96,
        showCompanyBlock: true, title: 'Invoice', accentColor: '#1e40af',
      },
      columns:      { item: true, uom: true, quantity: true, unitPrice: true, total: true },
      columnLabels: { item: 'Description', uom: 'Unit', quantity: 'Quantity', unitPrice: 'Unit Price', total: 'Line Total' },
      footer: {
        showBanking: true, showTerms: true, showThankYou: true,
        thankYouText: 'Thank you for your business!',
        showCustomerSignature: true, showSellerSignature: true,
      },
    },
  },
  {
    id: 'e-invoice-no-signature',
    name: 'E-Invoice · No Signature',
    description: 'For emailed / PDF-only invoices. Signature blocks removed (no wet-ink needed), banking front-and-center, thank-you line, terms printed.',
    kind: 'invoice',
    config: {
      header: {
        showLogo: true, logoPosition: 'left', logoShape: 'circle', logoSize: 60,
        showCompanyBlock: true, title: 'Invoice', accentColor: '#7c3aed',
      },
      columns:      { item: true, uom: true, quantity: true, unitPrice: true, total: true },
      columnLabels: { item: 'Description', uom: 'UOM', quantity: 'Qty', unitPrice: 'Unit Price', total: 'Amount' },
      footer: {
        showBanking: true, showTerms: true, showThankYou: true,
        thankYouText: 'Thank you — payment details below.',
        showCustomerSignature: false, showSellerSignature: false,
      },
    },
  },
  {
    id: 'thermal-58-narrow',
    name: 'Thermal 58 mm · Narrow',
    description: 'Ultra-narrow 58 mm receipt roll. Only Item + Amount lines with a qty×price sub-line. Fits handheld POS printers and mini kiosks.',
    kind: 'receipt',
    config: {
      paperSize: '58mm',
      header: {
        showLogo: false, logoPosition: 'middle', logoShape: 'rectangle', logoSize: 32,
        showCompanyBlock: true, title: 'Receipt', accentColor: '#111827',
      },
      columns:      { item: true, uom: false, quantity: true, unitPrice: true, total: true },
      columnLabels: { item: 'Item', quantity: 'Qty', total: 'Amount' },
      footer: {
        showBanking: false, showTerms: false, showThankYou: true,
        thankYouText: 'Thank you!',
        showCustomerSignature: false, showSellerSignature: false,
      },
    },
  },
];

/**
 * Card tile for a single template row (built-in or custom). Renders
 * a REAL scaled-down TemplatePreview thumbnail so the operator can
 * eyeball each layout at a glance without opening a modal. Same
 * shape as the gallery-preset cards so the two UIs feel like one
 * system. Clicking the thumbnail fires `onThumbnailClick` (usually
 * opens the full-size preview).
 */
function TemplateCard({
  variant,
  title,
  caption,
  config,
  kind = 'invoice',
  kindBadge,
  isDefault,
  onSetDefault,
  onClearDefault,
  onThumbnailClick,
  actions,
  landscape = false,
}: {
  /** Thumbnail on the left, details on the right — one card fills a
   *  section's width instead of leaving most of it empty. Used by the
   *  template lists; the gallery keeps the upright card. */
  landscape?: boolean;
  variant: 'builtin' | 'custom';
  title: string;
  caption: string;
  /** Live config powering the thumbnail. Required — the schematic
   *  mock we used before hid meaningful differences between rows. */
  config: TemplateConfig;
  /** Drives paper-size fallback when config.paperSize is unset. */
  kind?: TemplateKind;
  kindBadge: React.ReactNode;
  isDefault: boolean;
  onSetDefault?: () => void;
  onClearDefault?: () => void;
  onThumbnailClick?: () => void;
  actions: React.ReactNode;
}) {
  const isBuiltin = variant === 'builtin';
  return (
    <div className={`group relative rounded-lg border bg-white overflow-hidden flex ${
      landscape ? 'flex-col sm:flex-row' : 'flex-col'
    } transition hover:shadow-md ${
      isDefault ? 'ring-2 ring-emerald-300 border-emerald-200' : 'border-gray-200'
    }`}>
      {/* Live-preview thumbnail — a scaled render of the actual
          template config. Upright: full card width at 0.42. Landscape:
          a fixed 220 px column at 0.28, so a whole A4 sheet's width
          (≈ 790 px) still fits and the receipt strip shows top to
          bottom further. */}
      <button
        type="button"
        onClick={onThumbnailClick}
        disabled={!onThumbnailClick}
        title={onThumbnailClick ? 'Click to preview' : undefined}
        className={`relative bg-gray-50 p-2 text-left overflow-hidden shrink-0 ${
          landscape ? 'w-full sm:w-[220px] border-b sm:border-b-0 sm:border-r' : 'w-full border-b'
        } ${onThumbnailClick ? 'cursor-zoom-in' : 'cursor-default'}`}
        style={{ height: landscape ? 210 : 200 }}
      >
        <div style={{
          transform: `scale(${landscape ? 0.28 : 0.42})`, transformOrigin: 'top left',
          width: landscape ? '357%' : '238%', pointerEvents: 'none',
        }}>
          <TemplatePreview config={config} kind={kind} />
        </div>
        {isDefault && (
          <div className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-emerald-500 text-white px-2 py-0.5 text-[10px] font-semibold shadow">
            <Star className="h-3 w-3 fill-current" /> Default
          </div>
        )}
      </button>

      {/* Body */}
      <div className={`p-3 flex flex-col gap-2 flex-1 min-w-0 ${landscape ? 'sm:p-4' : ''}`}>
        <div className="flex items-start justify-between gap-2">
          {/* flex-1 + min-w-0 so a long name truncates before the kind
              badge instead of running underneath it. */}
          <div className="min-w-0 flex-1">
            <div className="font-medium text-sm flex items-center gap-1.5 min-w-0" title={title}>
              {isBuiltin && <Lock className="h-3 w-3 text-gray-400 shrink-0" />}
              <span className="truncate">{title}</span>
            </div>
            <div className="text-[11px] text-gray-500 mt-0.5 line-clamp-2">{caption}</div>
          </div>
          <div className="shrink-0">{kindBadge}</div>
        </div>

        {/* Default toggle line — clickable state chip. */}
        <div className="text-[11px]">
          {isDefault ? (
            onClearDefault ? (
              <button
                type="button"
                onClick={onClearDefault}
                className="inline-flex items-center gap-1 rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-200 transition"
                title={isBuiltin ? 'Built-in is currently active' : 'Unset default — built-in template will take over'}
              >
                <Star className="h-3 w-3 fill-current" /> Active default
                {!isBuiltin && <span className="opacity-70">· unset</span>}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold">
                <Star className="h-3 w-3 fill-current" /> Active default
              </span>
            )
          ) : isBuiltin ? (
            <button
              type="button"
              onClick={onClearDefault}
              className="text-blue-600 hover:underline inline-flex items-center gap-1"
              title="Switch back to the built-in default"
            >
              <StarOff className="h-3 w-3" /> Overridden · restore
            </button>
          ) : onSetDefault ? (
            <button
              type="button"
              onClick={onSetDefault}
              className="text-blue-600 hover:underline inline-flex items-center gap-1"
              title="Make this the default for its kind"
            >
              <StarOff className="h-3 w-3" /> Set as default
            </button>
          ) : null}
        </div>

        {/* Actions pinned to the bottom of the card. */}
        <div className="mt-auto pt-2 border-t flex flex-wrap gap-1">
          {actions}
        </div>
      </div>
    </div>
  );
}

/**
 * v-invoice-template-mvp — Sale → Templates. List page + form-based
 * editor with a live sample preview. Print path reads the default
 * template per kind (wired in a follow-up).
 */
export function InvoiceTemplates() {
  const [rows, setRows]     = useState<InvoiceTemplate[]>([]);
  const [loading, setLoad]  = useState(false);
  const [open, setOpen]     = useState(false);
  const [editing, setEdit]  = useState<InvoiceTemplate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();
  const { canCreate, canUpdate, canDelete } = useAuth();
  const canAdd    = canCreate('invoice_template');
  // Set / unset default is a PATCH → invoice_template:update.
  const canEdit   = canUpdate('invoice_template');
  const canRemove = canDelete('invoice_template');
  /** Sample-gallery dialog — opens when the operator hits
   *  "New template" so they pick a starting preset instead of a
   *  blank canvas. Null = closed. */
  const [pickingSample, setPickingSample] = useState(false);
  /** Full-size preview for a specific preset (from the gallery) or
   *  a saved custom template (from a Card's Preview action). Null =
   *  closed. The dialog offers a "Use this" action that seeds the
   *  editor with the previewed preset. */
  const [previewingConfig, setPreviewingConfig] = useState<{
    title: string;
    config: TemplateConfig;
    kind: TemplateKind;
    preset?: TemplatePreset;    // gallery preset — enables "Use this"
    kindBadge?: React.ReactNode;
  } | null>(null);

  /** Seed the editor from a gallery preset — creates an unsaved
   *  draft row that behaves like a duplicate (has no id yet, so
   *  submit() flows through the create path). */
  const startFromPreset = (preset: TemplatePreset) => {
    setPickingSample(false);
    setEdit({
      id: '', name: `New — ${preset.name}`, kind: preset.kind, isDefault: false,
      config: preset.config,
      createdAt: '', updatedAt: '',
    } as InvoiceTemplate);
    setOpen(true);
  };


  const load = useCallback(async () => {
    setLoad(true);
    setLoadError(null);
    try {
      setRows(await invoiceTemplates.list());
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load templates');
    } finally { setLoad(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const doDelete = async (r: InvoiceTemplate) => {
    if (!(await confirm({
      title: `Delete "${r.name}"?`,
      message: 'Documents printed with this template stay unchanged; only future prints use another.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    }))) return;
    try {
      await invoiceTemplates.remove(r.id);
      toast.success('Template deleted');
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Delete failed'); }
  };

  const setDefault = async (r: InvoiceTemplate) => {
    try {
      await invoiceTemplates.update(r.id, { name: r.name, kind: r.kind, isDefault: true });
      toast.success(`${r.name} is now the default ${r.kind}`);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Set default failed'); }
  };

  /** Un-promote a custom template so the built-in fallback takes
   *  over for that kind. Sends isDefault=false on the currently-
   *  default row for the same kind; the BE happily accepts the
   *  clear (see InvoiceTemplateController.update). */
  const clearDefault = async (r: InvoiceTemplate) => {
    try {
      await invoiceTemplates.update(r.id, { name: r.name, kind: r.kind, isDefault: false });
      toast.success(`${r.name} no longer default — built-in ${r.kind} template takes over`);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Clear default failed'); }
  };

  return (
    <div className="space-y-4">
      <div className="page-header-strip">
        <div className="flex items-center gap-2">
          <h1 className="text-3xl font-bold">Templates</h1>
          <TooltipProvider delayDuration={120}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                  aria-label="What Templates are"
                >
                  <Info className="h-4 w-4" />
                </span>
              </TooltipTrigger>
              <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                Custom invoice / receipt layouts — set one as the default per doc type.
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" onClick={load} disabled={loading} title="Refresh">
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canAdd && (
            <Button onClick={() => setPickingSample(true)}>
              <Plus className="h-4 w-4 mr-1.5" /> New template
            </Button>
          )}
        </div>
      </div>
      <div>
          {/* Two independent Cards side-by-side — "Invoice templates"
           *  and "POS Receipt templates" — each with its own CardTitle
           *  so the kind label reads as a proper heading. Each kind
           *  has its OWN active-default slot (V255 partial unique
           *  index on (tenant_id, kind)); both can be live at once.
           *  Collapses to a single column on narrow viewports. */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {(['invoice', 'receipt'] as const).map(kindKey => {
            const kindRows     = rows.filter(r => r.kind === kindKey);
            const activeRow    = kindRows.find(r => r.isDefault);
            const sectionLabel = kindKey === 'invoice' ? 'Invoice templates' : 'POS Receipt templates';
            const builtinName  = kindKey === 'invoice' ? 'Classic Bilingual (A4)' : 'Thermal 80 mm';
            return (
              <Card key={kindKey} className="border-gray-200">
                <CardHeader className="flex flex-row items-center gap-3 py-3">
                  <CardTitle className="text-base">{sectionLabel}</CardTitle>
                  {activeRow && !canEdit ? (
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold">
                      <Star className="h-3 w-3 fill-current" /> Active: {activeRow.name}
                    </span>
                  ) : activeRow ? (
                    <PlainButton
                      type="button"
                      onClick={() => clearDefault(activeRow)}
                      className="inline-flex items-center gap-1 rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-200 transition"
                      title="Unset — the built-in fallback will take over"
                    >
                      <Star className="h-3 w-3 fill-current" /> Active: {activeRow.name}
                      <span className="opacity-70 ml-1">· unset</span>
                    </PlainButton>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 rounded bg-gray-100 text-gray-600 px-2 py-0.5 text-[11px] font-medium"
                      title="No custom template promoted — printing uses the system default"
                    >
                      <Lock className="h-3 w-3" /> Using built-in {builtinName}
                    </span>
                  )}
                </CardHeader>
                <CardContent>
                  {loading && rows.length === 0 ? (
                    <TableRowsSkeleton rows={3} columns={3} />
                  ) : loadError && rows.length === 0 ? (
                    <ListError message={loadError} onRetry={() => void load()} />
                  ) : kindRows.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-8 text-center border-2 border-dashed rounded-lg bg-gray-50">
                      <FileText className="h-8 w-8 text-gray-300 mb-2" />
                      <div className="text-sm text-gray-600">
                        No custom {kindKey === 'invoice' ? 'Invoice' : 'Receipt'} templates yet
                      </div>
                      <p className="text-[11px] text-gray-500 mt-1 max-w-sm">
                        Printing uses the built-in {builtinName} layout. Use “New template” above to customise.
                      </p>
                    </div>
                  ) : (
                    // One landscape card per row: the section's full width
                    // instead of a narrow upright card beside empty space.
                    <div className="grid grid-cols-1 gap-3">
                      {kindRows.map(r => (
                        <TemplateCard
                          key={r.id}
                          landscape
                          variant="custom"
                          title={r.name}
                          caption={`${KIND_META[r.kind].label} layout · updated ${formatDate(r.updatedAt)}`}
                          config={r.config ?? defaultTemplateConfig()}
                          kind={r.kind}
                          kindBadge={
                            <Badge variant="outline" className={KIND_META[r.kind].cls}>
                              {KIND_META[r.kind].label}
                            </Badge>
                          }
                          isDefault={r.isDefault}
                          onSetDefault={canEdit ? () => setDefault(r) : undefined}
                          onClearDefault={canEdit ? () => clearDefault(r) : undefined}
                          onThumbnailClick={() => setPreviewingConfig({
                            title: r.name,
                            config: r.config ?? defaultTemplateConfig(),
                            kind: r.kind,
                            kindBadge: <Badge variant="outline" className={KIND_META[r.kind].cls}>{KIND_META[r.kind].label}</Badge>,
                          })}
                          actions={
                            <>
                              <Button
                                variant="outline" size="sm"
                                onClick={() => setPreviewingConfig({
                                  title: r.name,
                                  config: r.config ?? defaultTemplateConfig(),
                                  kind: r.kind,
                                  kindBadge: <Badge variant="outline" className={KIND_META[r.kind].cls}>{KIND_META[r.kind].label}</Badge>,
                                })}
                                title="Preview this template"
                              >
                                <FileText className="h-3.5 w-3.5 mr-1" /> Preview
                              </Button>
                              {canEdit && (
                                <Button variant="outline" size="sm" onClick={() => { setEdit(r); setOpen(true); }} title="Edit template">
                                  <Edit3 className="h-3.5 w-3.5 mr-1" /> Edit
                                </Button>
                              )}
                              {canRemove && (
                                <Button
                                  variant="ghost" size="icon"
                                  className="h-7 w-7 text-red-600 hover:text-red-700"
                                  onClick={() => doDelete(r)}
                                  title="Delete template"
                                  aria-label="Delete template"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </>
                          }
                        />
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
          </div>
      </div>

      <TemplateEditorDialog
        open={open}
        onOpenChange={setOpen}
        editing={editing}
        rows={rows}
        onSaved={() => { setOpen(false); void load(); }}
      />

      {/* Sample gallery — first step of "New template". Presents
          the operator with a grid of pre-designed starting points so
          they never begin from a blank canvas. Selecting a card
          seeds the editor with that preset's config; the editor
          takes over from there. */}
      <Dialog open={pickingSample} onOpenChange={setPickingSample}>
        <DialogContent className="sm:max-w-5xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            {/* Helper copy moved off-canvas into a hover tooltip so
                the gallery grid starts higher on the page. */}
            <DialogTitle className="flex items-center gap-2">
              Choose a starting template
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button type="button" aria-label="What is this?" className="text-gray-400 hover:text-gray-600 transition">
                      <Info className="h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs text-xs leading-relaxed">
                    Pick a preset that's closest to what you need — you'll be able to edit anything (name, colours, columns, footer) on the next screen.
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </DialogTitle>
          </DialogHeader>
          {/* Group presets: "Recommended defaults" (2 rows, one per
              kind — the tenant's real starting points) render at the
              top, then a divider, then the rest as "More sample
              layouts". First-time visitors focus on the two
              recommended cards before scrolling to explore variants. */}
          {(() => {
            const recommended = SAMPLE_PRESETS.filter(p => p.isRecommendedDefault);
            const others      = SAMPLE_PRESETS.filter(p => !p.isRecommendedDefault);
            const renderCard  = (p: TemplatePreset) => (
              <div
                key={p.id}
                className={`text-left border rounded-lg overflow-hidden bg-white hover:shadow-md hover:border-blue-300 transition flex flex-col group ${
                  p.isRecommendedDefault ? 'ring-2 ring-emerald-200' : ''
                }`}
              >
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setPreviewingConfig({
                      title: p.name, config: p.config, kind: p.kind, preset: p,
                      kindBadge: <Badge variant="outline" className={KIND_META[p.kind].cls}>{KIND_META[p.kind].label}</Badge>,
                    })}
                    className="bg-gray-50 p-2 border-b overflow-hidden text-left w-full"
                    style={{ height: 200 }}
                    title="Click to preview"
                  >
                    <div style={{ transform: 'scale(0.42)', transformOrigin: 'top left', width: '238%', pointerEvents: 'none' }}>
                      <TemplatePreview config={p.config} kind={p.kind} />
                    </div>
                  </button>
                  {p.isRecommendedDefault && (
                    <div className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-emerald-500 text-white px-2 py-0.5 text-[10px] font-semibold shadow">
                      <Star className="h-3 w-3 fill-current" /> Recommended
                    </div>
                  )}
                </div>
                <div className="p-3 flex-1 flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{p.name}</span>
                    <Badge variant="outline" className={KIND_META[p.kind].cls}>{KIND_META[p.kind].label}</Badge>
                  </div>
                  <p className="text-[11px] text-gray-600 leading-relaxed flex-1">{p.description}</p>
                  <div className="mt-auto pt-2 border-t flex gap-1">
                    <Button
                      variant="outline" size="sm" className="flex-1"
                      onClick={() => setPreviewingConfig({
                        title: p.name, config: p.config, kind: p.kind, preset: p,
                        kindBadge: <Badge variant="outline" className={KIND_META[p.kind].cls}>{KIND_META[p.kind].label}</Badge>,
                      })}
                    >
                      <FileText className="h-3.5 w-3.5 mr-1" /> Preview
                    </Button>
                    <Button size="sm" className="flex-1" onClick={() => startFromPreset(p)}>
                      Use this
                    </Button>
                  </div>
                </div>
              </div>
            );
            return (
              <>
                {recommended.length > 0 && (
                  <>
                    <div className="text-xs uppercase tracking-wide text-emerald-700 font-semibold mt-2 mb-1">
                      Recommended defaults
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {recommended.map(renderCard)}
                    </div>
                  </>
                )}
                {others.length > 0 && (
                  <>
                    <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mt-5 mb-1">
                      More sample layouts
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {others.map(renderCard)}
                    </div>
                  </>
                )}
              </>
            );
          })()}
          <DialogFooter className="mt-3">
            <Button variant="outline" onClick={() => setPickingSample(false)}>Cancel</Button>
            {/* Escape hatch — for operators who really want to start
                with the bare minimum. Seeds an empty-name row using
                the built-in default config. */}
            <Button
              variant="secondary"
              onClick={() => { setPickingSample(false); setEdit(null); setOpen(true); }}
              title="Start from a blank editor with the built-in defaults"
            >
              Start blank
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Universal preview modal — used by gallery preset cards and
          custom template cards alike. Shows the config rendered
          full-size (same TemplatePreview the editor uses). When the
          source is a gallery preset, offers a "Use this preset"
          primary action; otherwise it's read-only. */}
      <Dialog open={!!previewingConfig} onOpenChange={o => { if (!o) setPreviewingConfig(null); }}>
        {/* Close button removed (by request) — the X is the close control.
            The X is `absolute` on DialogContent, so DialogContent must NOT be
            the scroll container or a full-size preview scrolls the X off the
            top (why Close was once restored). Only the preview body scrolls;
            header + X stay put. Footer only for "Use this preset". */}
        <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {previewingConfig?.title}
              {previewingConfig?.kindBadge}
              <span className="text-xs font-normal text-gray-500">· Preview</span>
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {previewingConfig && <TemplatePreview config={previewingConfig.config} kind={previewingConfig.kind} />}
          </div>
          {previewingConfig?.preset && (
            <DialogFooter>
              <Button
                onClick={() => {
                  const p = previewingConfig.preset!;
                  setPreviewingConfig(null);
                  startFromPreset(p);
                }}
              >
                <Copy className="h-4 w-4 mr-1.5" /> Use this preset
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ------------------------------------------------------------ */
/* Editor dialog — form on the left, live preview on the right  */
/* ------------------------------------------------------------ */

function TemplateEditorDialog({
  open, onOpenChange, editing, rows, onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: InvoiceTemplate | null;
  /** The saved templates — to name the one that prints when this one is not active. */
  rows: InvoiceTemplate[];
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TemplateKind>('invoice');
  const [isDefault, setDefault] = useState(false);
  const [config, setConfig] = useState<TemplateConfig>(defaultTemplateConfig());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? 'New template');
      setKind(editing?.kind ?? 'invoice');
      // Documents print with the active template only. A new one starts
      // active when its kind has none yet: saved inactive, it never
      // printed and nothing said so.
      const k = editing?.kind ?? 'invoice';
      setDefault(editing?.id ? editing.isDefault
        : (editing?.isDefault || !rows.some(r => r.kind === k && r.isDefault)));
      // An invoice template opens as it prints (withDefaults), so a
      // switch reads off only when the print leaves the part out. The
      // receipt prints through its own path and keeps the plain merge.
      setConfig(k === 'invoice'
        ? withDefaults(editing?.config)
        : { ...defaultTemplateConfig(), ...(editing?.config ?? {}) });
    }
  }, [open, editing]);

  const patchHeader = (p: Partial<TemplateConfig['header']>) =>
    setConfig(c => ({ ...c, header: { ...c.header, ...p } }));
  const patchColumns = (p: Partial<TemplateConfig['columns']>) =>
    setConfig(c => ({ ...c, columns: { ...c.columns, ...p } }));
  const patchColumnLabels = (p: Partial<TemplateConfig['columnLabels']>) =>
    setConfig(c => ({ ...c, columnLabels: { ...c.columnLabels, ...p } }));
  const patchFooter = (p: Partial<TemplateConfig['footer']>) =>
    setConfig(c => ({ ...c, footer: { ...c.footer, ...p } }));

  const submit = async () => {
    if (!name.trim()) { toast.error('Name is required'); return; }
    setSaving(true);
    try {
      const body: UpsertInvoiceTemplate = { name: name.trim(), kind, isDefault, config };
      // editing?.id === '' → duplicate flow (built-in seeded), still a
      // create. Real edits carry a non-empty id.
      if (editing && editing.id) {
        await invoiceTemplates.update(editing.id, body);
        toast.success('Template updated');
      } else {
        await invoiceTemplates.create(body);
        toast.success('Template created');
      }
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {/* Duplicate flow (editing has no id) reads as "New" —
                we're creating a fresh row seeded with the built-in
                config, not editing an existing one. */}
            {editing?.id
              ? `Edit ${editing.name}`
              : editing
                ? 'New template (from Default)'
                : 'New template'}
          </DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-4">
          {/* Left — form */}
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Name <span className="text-red-500">*</span></Label>
                <Input value={name} onChange={e => setName(e.target.value)} maxLength={120} />
              </div>
              <div className="space-y-1">
                <Label>Kind</Label>
                <Select
                  value={kind}
                  onValueChange={v => {
                    const next = v as TemplateKind;
                    setKind(next);
                    // Kind flip auto-updates the paperSize default so
                    // invoice→receipt lands on 80mm instead of A4
                    // (and the reverse). Manual override still wins.
                    setConfig(c => ({
                      ...c,
                      paperSize: next === 'receipt' ? '80mm' : 'A4',
                    }));
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="invoice">Invoice</SelectItem>
                    <SelectItem value="receipt">Receipt</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Paper size — segmented picker, showing only what the
                chosen kind supports: A4 / A5 for invoices, 80mm/58mm
                for receipts.

                A5 prints the A4 layout scaled down to the sheet, not a
                separate design (the invoice print <style> in
                Invoices.tsx), which is why the preview routes both to
                the same component. */}
            <div className="space-y-1">
              <Label className="text-xs">Paper size</Label>
              <div className="inline-flex items-center gap-1 rounded-md border p-1 bg-white">
                {(kind === 'receipt' ? (['80mm', '58mm'] as const) : (['A4', 'A5'] as const)).map(sz => {
                  const active = (config.paperSize ?? (kind === 'receipt' ? '80mm' : 'A4')) === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      title={PAPER_SIZE_META[sz].hint}
                      onClick={() => setConfig(c => ({ ...c, paperSize: sz }))}
                      className={`px-3 h-8 text-xs rounded transition ${
                        active
                          ? 'bg-blue-600 text-white font-medium'
                          : 'text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      {PAPER_SIZE_META[sz].label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-gray-500">
                {PAPER_SIZE_META[(config.paperSize ?? (kind === 'receipt' ? '80mm' : 'A4')) as PaperSize].hint}
              </p>
            </div>

            {/* v-template-book — the page design. Standard is today's
                letterhead; Book is the carbon-copy invoice book. */}
            {kind === 'invoice' && (
              <div className="space-y-1">
                <Label className="text-xs">Layout</Label>
                <div className="inline-flex items-center gap-1 rounded-md border p-1 bg-white">
                  {([['standard', 'Standard'], ['book', 'Book']] as const).map(([v, label]) => {
                    const active = (config.layout ?? 'standard') === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setConfig(c => ({ ...c, layout: v }))}
                        className={`px-3 h-8 text-xs rounded transition ${
                          active ? 'bg-blue-600 text-white font-medium' : 'text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-gray-500">
                  {(config.layout ?? 'standard') === 'book'
                    ? 'Like an invoice book: shop name large, payment QRs in the top corners, numbered rows down to the total. The logo (Show logo) sits centred above the shop name. Notes, terms and the thank-you band are not printed.'
                    : 'The bilingual letterhead: logo, company block, customer details, notes and the thank-you band.'}
                </p>
              </div>
            )}

            {(() => {
              const docs = kind === 'invoice' ? 'Invoices' : 'Receipts';
              const other = rows.find(r => r.kind === kind && r.isDefault && r.id !== editing?.id);
              return (
                <div className="space-y-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <Switch checked={isDefault} onCheckedChange={setDefault} />
                    <span className="text-sm">Active for {kind}</span>
                  </label>
                  {isDefault ? (
                    <p className="text-xs text-gray-500">
                      {docs} print with this template{other ? ` — it replaces “${other.name}” when saved` : ''}.
                    </p>
                  ) : (
                    <p className="text-xs text-amber-700">
                      Not active — {docs.toLowerCase()} print with {other ? `“${other.name}”` : 'the built-in layout'}.
                      Turn this on to print with this template.
                    </p>
                  )}
                </div>
              );
            })()}

            <div className="border rounded-md p-3 space-y-3">
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Header</div>
              {/* The bilingual print header doesn't use a dark bar,
                  so background/text-colour pickers have been removed
                  as no-ops. Accent still drives table header text +
                  section labels in the preview and print. */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Doc title</Label>
                  <Input value={config.header?.title ?? ''} onChange={e => patchHeader({ title: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Accent colour</Label>
                  <Input type="color" value={config.header?.accentColor ?? '#2563eb'} onChange={e => patchHeader({ accentColor: e.target.value })} className="h-9 p-1" />
                </div>
              </div>
              {kind === 'invoice' && config.layout === 'book' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Shop name (large, Khmer)</Label>
                    <Input value={config.header?.shopName ?? ''} placeholder="Company name" onChange={e => patchHeader({ shopName: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Tagline</Label>
                    <Input value={config.header?.tagline ?? ''} placeholder="What the shop sells" onChange={e => patchHeader({ tagline: e.target.value })} />
                  </div>
                  <div className="col-span-2">
                    <SwitchRow label="Show legal name under the shop name" checked={config.header?.showLegalName !== false} onChange={v => patchHeader({ showLegalName: v })} />
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <SwitchRow label="Show logo"          checked={!!config.header?.showLogo}         onChange={v => patchHeader({ showLogo: v })} />
                <SwitchRow label="Show company block" checked={!!config.header?.showCompanyBlock} onChange={v => patchHeader({ showCompanyBlock: v })} />
              </div>
              {/* v-invoice-template-logo-position — segmented picker
                  for where the logo sits inside the header bar.
                  Doc title + company block re-flow around it (see
                  TemplatePreview below). */}
              {config.header?.showLogo && (
                <div className={`grid ${kind === 'receipt' ? 'grid-cols-1' : 'grid-cols-2'} gap-3`}>
                  {/* Logo position — hidden for Receipt because thermal
                      paper is too narrow to sit the logo left / right;
                      the thermal preview always centers regardless of
                      this setting, so we drop the picker on that kind
                      to keep the editor honest. */}
                  {kind !== 'receipt' && (
                    <div className="space-y-1">
                      <Label className="text-xs">Logo position</Label>
                      <div
                        role="radiogroup"
                        aria-label="Logo position"
                        className="inline-flex items-center gap-1 rounded-md border p-1 bg-white"
                      >
                        {([
                          { key: 'left',   Icon: AlignLeft,   label: 'Left'   },
                          { key: 'middle', Icon: AlignCenter, label: 'Middle' },
                          { key: 'right',  Icon: AlignRight,  label: 'Right'  },
                        ] as const).map(({ key, Icon, label }) => {
                          const active = (config.header?.logoPosition ?? 'left') === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              title={label}
                              onClick={() => patchHeader({ logoPosition: key as LogoPosition })}
                              className={`inline-flex items-center justify-center h-8 w-9 rounded transition ${
                                active
                                  ? 'bg-blue-600 text-white'
                                  : 'text-gray-600 hover:bg-gray-100'
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {/* Logo shape — icon-radio row.
                      Circle → 1:1 pill radius, Square → 1:1 small
                      radius, Rectangle → landscape (today's default). */}
                  <div className="space-y-1">
                    <Label className="text-xs">Logo shape</Label>
                    <div
                      role="radiogroup"
                      aria-label="Logo shape"
                      className="inline-flex items-center gap-1 rounded-md border p-1 bg-white"
                    >
                      {([
                        { key: 'circle',    Icon: Circle,               label: 'Circle'    },
                        { key: 'square',    Icon: Square,               label: 'Square'    },
                        { key: 'rectangle', Icon: RectangleHorizontal,  label: 'Rectangle' },
                      ] as const).map(({ key, Icon, label }) => {
                        const active = (config.header?.logoShape ?? 'rectangle') === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            title={label}
                            onClick={() => patchHeader({ logoShape: key as LogoShape })}
                            className={`inline-flex items-center justify-center h-8 w-9 rounded transition ${
                              active
                                ? 'bg-blue-600 text-white'
                                : 'text-gray-600 hover:bg-gray-100'
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
              {/* Logo size — pixel slider (24..160). Circle/Square use
                  this for w+h; Rectangle uses it as HEIGHT, the width
                  following the logo up to 90:40. */}
              {config.header?.showLogo && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">Logo size</Label>
                    <span className="text-[11px] text-gray-500 tabular-nums">
                      {config.header?.logoSize ?? 60}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={24}
                    max={160}
                    step={2}
                    value={config.header?.logoSize ?? 60}
                    onChange={e => patchHeader({ logoSize: Number(e.target.value) })}
                    className="w-full accent-blue-600"
                    aria-label="Logo size in pixels"
                  />
                </div>
              )}
            </div>

            <div className="border rounded-md p-3 space-y-3">
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Line-item columns</div>
              {/* Description merges name + specification onto two
                  lines inside a single column (matches the print).
                  Specification is no longer a standalone toggle.
                  On Receipt kind the toggles are locked ON — a POS
                  thermal receipt without an amount column is not
                  useful, so we don't let the operator strip them. */}
              <div className="grid grid-cols-2 gap-2">
                {(['item', 'quantity', 'uom', 'unitPrice', 'total'] as const).map(col => {
                  const isReceipt = kind === 'receipt';
                  return (
                    <div key={col} className="flex items-center gap-2">
                      <Switch
                        checked={isReceipt ? true : !!config.columns?.[col]}
                        disabled={isReceipt}
                        onCheckedChange={v => patchColumns({ [col]: v })}
                      />
                      <Input
                        value={config.columnLabels?.[col] ?? ''}
                        onChange={e => patchColumnLabels({ [col]: e.target.value })}
                        placeholder={col === 'item' ? 'Description' : col}
                        className="h-8 text-xs"
                      />
                    </div>
                  );
                })}
              </div>
              {/* v-print-item-image — one evidence photo: the first pictured
                  item's, under its name. A4 / A5 only: a thermal strip
                  prints no images. */}
              <SwitchRow
                label="Show item images (up to 3, as evidence)"
                checked={kind === 'receipt' ? false : !!config.columns?.image}
                onChange={v => patchColumns({ image: v })}
                disabled={kind === 'receipt'}
                title={kind === 'receipt' ? 'Not available on thermal receipts' : 'Prints up to 3 item photos, in line order, in the space left of the totals. Item rows print names only.'}
              />
              <p className="text-[11px] text-gray-500">
                {kind === 'receipt'
                  ? 'Receipt columns are locked on — labels are still editable.'
                  : 'Description shows the item name on line 1 and its specification on line 2. Quantity and UOM print in one column ("5 m"), under the Quantity label. Toggle the switch to include the column; label lets you rename it.'}
              </p>
            </div>

            <div className="border rounded-md p-3 space-y-2">
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Footer</div>
              {/* Banking / terms / signatures don't fit on a thermal
                  receipt roll — the strip is too narrow and there's
                  no wet-ink workflow on POS. Toggles stay visible so
                  the operator understands they exist, but they're
                  locked off + disabled on Receipt kind. */}
              {(() => {
                const isReceipt = kind === 'receipt';
                const noThermal = isReceipt ? 'Not available on thermal receipts' : undefined;
                return (
                  <>
                    <SwitchRow
                      label="Show banking / payment info"
                      checked={isReceipt ? false : !!config.footer?.showBanking}
                      onChange={v => patchFooter({ showBanking: v })}
                      disabled={isReceipt}
                      title={noThermal}
                    />
                    {/* The Notes heading + the document's own notes.
                        The exchange rate shares that column and is
                        not covered: an invoice states its rate
                        whatever the template says about notes. */}
                    <SwitchRow
                      label="Show notes"
                      checked={isReceipt ? false : (config.footer?.showNotes !== false)}
                      onChange={v => patchFooter({ showNotes: v })}
                      disabled={isReceipt}
                      title={noThermal}
                    />
                    {!isReceipt && (
                      <div className="space-y-1">
                        <Label className="text-xs">Default note</Label>
                        <Textarea
                          rows={2}
                          value={config.footer?.notesText ?? ''}
                          onChange={e => patchFooter({ notesText: e.target.value })}
                          disabled={config.footer?.showNotes === false}
                          placeholder="Printed under Notes on every invoice, above the invoice's own note"
                          maxLength={LEN.longText}
                          className="resize-none text-sm"
                        />
                      </div>
                    )}
                    <SwitchRow
                      label="Show terms & conditions"
                      checked={isReceipt ? false : !!config.footer?.showTerms}
                      onChange={v => patchFooter({ showTerms: v })}
                      disabled={isReceipt}
                      title={noThermal}
                    />
                    <SwitchRow
                      label="Show thank-you line"
                      checked={!!config.footer?.showThankYou}
                      onChange={v => patchFooter({ showThankYou: v })}
                    />
                    {/* The thank-you prints as a band across the foot
                        of the page; this is the small name at its other
                        end. Tied to the thank-you toggle because there
                        is no band to put it on without one. */}
                    <SwitchRow
                      label="Show name on the thank-you band"
                      checked={config.footer?.showPageName !== false}
                      onChange={v => patchFooter({ showPageName: v })}
                      disabled={!config.footer?.showThankYou}
                    />

                    {/* Where the band's colour comes from. 'Logo'
                        reads the brand hue off the company logo; it
                        quietly stays on the template colour when the
                        logo has no colour to give (a black-and-white
                        mark) or cannot be read. */}
                    <div className="space-y-1">
                      <Label className="text-xs">Band colour</Label>
                      <Select
                        value={config.footer?.bandColorMode ?? 'theme'}
                        onValueChange={v => patchFooter({ bandColorMode: v as 'theme' | 'logo' })}
                        disabled={!config.footer?.showThankYou}
                      >
                        <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="theme">Template colour</SelectItem>
                          <SelectItem value="logo">From company logo</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] text-gray-500">
                        A logo with no colour in it keeps the template colour.
                      </p>
                    </div>

                    {/* Which end the payment QR / bank cards sit at.
                        Thermal receipts are too narrow to have a side,
                        so the choice is Invoice-only. */}
                    <div className="space-y-1">
                      <Label className="text-xs">Payment QR position</Label>
                      <Select
                        value={config.footer?.qrPosition ?? 'right'}
                        onValueChange={v => patchFooter({ qrPosition: v as 'left' | 'right' })}
                        disabled={isReceipt || !config.footer?.showBanking}
                      >
                        <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="left">Left</SelectItem>
                          <SelectItem value="right">Right</SelectItem>
                        </SelectContent>
                      </Select>
                      {!isReceipt && !config.footer?.showBanking && (
                        <p className="text-[11px] text-gray-500">
                          Turn on banking / payment info to place the QR.
                        </p>
                      )}
                    </div>

                    {/* How many bank cards print. Capped at two by
                        bank settings already; this narrows it to one
                        without making the operator untick an account
                        they still want on file. */}
                    <div className="space-y-1">
                      <Label className="text-xs">Payment QR count</Label>
                      <Select
                        value={String(config.footer?.qrCount ?? 2)}
                        onValueChange={v => patchFooter({ qrCount: Number(v) as 1 | 2 })}
                        disabled={isReceipt || !config.footer?.showBanking}
                      >
                        <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1">1 — larger</SelectItem>
                          <SelectItem value="2">2 — side by side</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] text-gray-500">
                        A single QR prints bigger, in the same place.
                      </p>
                    </div>
                    {/* Signature toggles — a POS thermal receipt never
                        has a hand-signature block, so both are forced
                        off + disabled on Receipt kind. On Invoice the
                        undefined default is still "true" so legacy
                        rows keep printing both. */}
                    <div className="pt-2 border-t mt-2 grid grid-cols-2 gap-2">
                      <SwitchRow
                        label="Customer signature"
                        checked={isReceipt ? false : (config.footer?.showCustomerSignature !== false)}
                        onChange={v => patchFooter({ showCustomerSignature: v })}
                        disabled={isReceipt}
                        title={noThermal}
                      />
                      <SwitchRow
                        label="Seller signature"
                        checked={isReceipt ? false : (config.footer?.showSellerSignature !== false)}
                        onChange={v => patchFooter({ showSellerSignature: v })}
                        disabled={isReceipt}
                        title={noThermal}
                      />
                    </div>

                    {/* Both of the band's wordings, last in the
                        section under their own rule: the message at
                        one end of the printed band and the name at
                        the other. Kept together because they are
                        edited together, and placed last so the panel
                        reads in the order the page does. Both stay
                        tied to the toggles above. */}
                    <div className="space-y-3 pt-2 border-t mt-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Thank-you text</Label>
                        <Input
                          value={config.footer?.thankYouText ?? ''}
                          onChange={e => patchFooter({ thankYouText: e.target.value })}
                          disabled={!config.footer?.showThankYou}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Band name</Label>
                        <Input
                          value={config.footer?.pageName ?? ''}
                          placeholder="Company name"
                          onChange={e => patchFooter({ pageName: e.target.value })}
                          disabled={!config.footer?.showThankYou || config.footer?.showPageName === false}
                        />
                        <p className="text-[11px] text-gray-500">
                          Blank uses the company name.
                        </p>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>

          {/* Right — live preview */}
          <div className="space-y-2">
            <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Preview</div>
            <TemplatePreview config={config} kind={kind} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchRow({ label, checked, onChange, disabled, title }: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label
      className={`flex items-center gap-2 text-xs ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
      title={title}
    >
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
      {label}
    </label>
  );
}

/* ------------------------------------------------------------ */
/* Live preview — same shape the print path will read           */
/* ------------------------------------------------------------ */

/**
 * Top-level preview dispatcher — inspects the effective paper size
 * and hands off to whichever preview component matches the physical
 * medium:
 *   - A4 / A5      → A4InvoicePreview (bilingual full-page format)
 *   - 58mm / 80mm  → ThermalReceiptPreview (narrow POS strip)
 * Call sites don't need to know which one they're rendering; they
 * just pass config + kind.
 */
function TemplatePreview({ config, kind = 'invoice' }: { config: TemplateConfig; kind?: TemplateKind }) {
  const size = effectivePaperSize(config, kind);
  if (isThermal(size)) return <ThermalReceiptPreview config={config} paperSize={size} />;
  if (config.layout === 'book') return <FitToPage><BookTemplatePreview config={config} /></FitToPage>;
  return <FitToPage><A4InvoicePreview config={config} /></FitToPage>;
}

/** The preview's stand-in for a logo when the company has none uploaded
 *  (Settings → Company): a dashed LOGO box, as the standard preview draws. */
const logoPlaceholder = (shape: 'circle' | 'square' | 'rectangle') => {
  const [w, h] = shape === 'rectangle' ? [90, 40] : [60, 60];
  const frame = shape === 'circle'
    ? '<circle cx="30" cy="30" r="29"'
    : `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="4"`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${frame} fill="#f9fafb" stroke="#9ca3af" stroke-width="1.5" stroke-dasharray="4 3"/>`
    + `<text x="${w / 2}" y="${h / 2 + 4}" font-size="11" text-anchor="middle" fill="#9ca3af" font-family="sans-serif" font-weight="600">LOGO</text></svg>`);
};

/** A stand-in for a corner QR in the preview when no payment QR is set up. */
/** Under a QR in the Book preview until the bank's own name is there. */
const BANK_NAME_PLACEHOLDER = 'Bank name';
const QR_PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="2" y="2" width="96" height="96" fill="none" stroke="#94a3b8" stroke-width="3" stroke-dasharray="8 6"/><text x="50" y="58" font-size="22" text-anchor="middle" fill="#94a3b8" font-family="sans-serif">QR</text></svg>');

/**
 * v-template-book — the Book layout's preview: the print's own
 * BookInvoiceBody (components/print), fed the company's details, its
 * payment QRs and the same sample lines as the standard preview.
 */
function BookTemplatePreview({ config: stored }: { config: TemplateConfig }) {
  const config = withDefaults(stored);
  const h = config.header ?? {};
  const f = config.footer ?? {};
  const company = useCompanyInfo();
  const companyLogo = useCompanyLogo();
  const ccy = usePrimaryCurrency();
  const rate = ccy.rate && ccy.rate > 0 ? ccy.rate : 4100;
  const money = (usd: number) => formatCurrencyAmount(convertAmount(usd, 'USD', ccy.primary, rate) ?? usd, ccy.primary);
  const sample = [
    { name: 'ធុងទឹកជ័រ 20L', qty: 2, unit: 4.5 },
    { name: 'កន្ត្រកជ័រ', qty: 5, unit: 1.2 },
    { name: 'ចានជ័រ (12)', qty: 3, unit: 2.0 },
  ];
  const total = sample.reduce((s, x) => s + x.qty * x.unit, 0);
  const saleBanks = useBankAccounts('sale');
  const banks = f.showBanking === false ? [] : saleBanks.filter(b => !!b.qrDataUrl).slice(0, 2);
  // Each QR carries its bank's name (else the card's account name) under
  // it; until a bank KHQR with a name is added the preview shows "Bank name".
  const qrs = banks.length > 0
    ? banks.map(b => ({ src: b.qrDataUrl as string, caption: b.bankName?.trim() || b.accountName?.trim() || BANK_NAME_PLACEHOLDER }))
    : f.showBanking === false ? [] : [
        { src: QR_PLACEHOLDER, caption: BANK_NAME_PLACEHOLDER },
        { src: QR_PLACEHOLDER, caption: BANK_NAME_PLACEHOLDER },
      ];
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const d: BookInvoiceData = {
    logo: h.showLogo
      ? { src: companyLogo || logoPlaceholder(h.logoShape ?? 'rectangle'), size: Math.min(160, Math.max(24, h.logoSize ?? 60)), shape: h.logoShape ?? 'rectangle' }
      : undefined,
    size: config.paperSize === 'A5' ? 'A5' : 'A4',
    shopName: (h.shopName ?? '').trim() || company?.name?.trim() || company?.legalName?.trim() || 'ឈ្មោះហាង',
    legalName: h.showLegalName === false ? undefined : (company?.legalName?.trim() || 'Sample Legal Name Co., Ltd.'),
    tagline: (h.tagline ?? '').trim() || undefined,
    accent: h.accentColor ?? '#2563eb',
    qrs,
    // Samples until the company fills its own in (Settings → Company), so
    // the preview shows where they print.
    address: company?.address || 'ផ្ទះលេខ ១២ ផ្លូវ ២៧១, ភ្នំពេញ (sample address)',
    phone: company?.phone || '012 345 678 / 098 765 432',
    title: { kh: 'វិក្កយបត្រ', en: ((h.title ?? '').trim() || 'INVOICE').toUpperCase() },
    docNo: 'INV-0001',
    dateText: `${dd}-${mm}-${now.getFullYear()}`,
    customer: 'Sample Customer',
    seller: 'Sample Seller',
    lines: sample.map(x => ({ name: x.name, qty: String(x.qty), unitPrice: money(x.unit), amount: money(x.qty * x.unit) })),
    totals: [{ label: 'សរុប Total:', value: money(total), bold: true }],
    dateParts: { d: dd, m: mm, y: String(now.getFullYear()) },
    showBuyer: f.showCustomerSignature !== false,
    showSeller: f.showSellerSignature !== false,
    fillRows: true,
  };
  return (
    <div className="border rounded-md bg-white overflow-clip" style={{
      padding: '20px 24px', color: '#000', fontSize: 11,
      fontFamily: "'Battambang','Noto Sans Khmer',system-ui,sans-serif",
      aspectRatio: '210 / 297',
    }}>
      <BookInvoiceBody d={d} />
    </div>
  );
}

/**
 * Width the A4 preview is laid out at, padding included — the page the
 * print styles are calibrated against: 459px inside the padding prints
 * as 688px with text x1.3 and the logo x1.5 (Invoices.tsx largerText,
 * mobile lib/print.web.ts). The preview is laid out at this width and
 * zoomed to the space it is given. Laid out at the container's width
 * instead, the wide Preview dialog showed the logo and text far smaller
 * against the page than they print, and wrapped lines differently.
 */
const PREVIEW_PAGE_W = 459 + 48;

/**
 * The print's text runs 1.69x the template's sizes (Invoices.tsx
 * PRINT_TEXT_SCALE) — 1.3x more than the 1.3x this page width is
 * calibrated for — so the preview's text is raised by that much too, the
 * same way (each inline size restated), or it would show smaller text
 * than prints. The VAT TIN digits stay, as they do in print.
 */
const PREVIEW_TEXT_BOOST = 1.69 / 1.3;
const PREVIEW_TEXT_CSS = [
  ...[8, 9, 10, 11, 12, 13, 18].map(px =>
    `.tpl-a4-page [style*="font-size: ${px}px"] { font-size: ${+(px * PREVIEW_TEXT_BOOST).toFixed(1)}px !important; }`),
  '.tpl-a4-page [style*="tabular-nums"] { font-size: 9px !important; }',
  // The Book layout's company name grows by this, as the boosted sizes do.
  `.tpl-a4-page { --book-text-scale: ${PREVIEW_TEXT_BOOST}; }`,
].join('\n');

/** Lays `children` out PREVIEW_PAGE_W wide and zooms them to fill the width given. */
function FitToPage({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => { if (el.clientWidth > 0) setZoom(el.clientWidth / PREVIEW_PAGE_W); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref}>
      <style>{PREVIEW_TEXT_CSS}</style>
      <div className="tpl-a4-page" style={{ width: PREVIEW_PAGE_W, zoom }}>{children}</div>
    </div>
  );
}

function A4InvoicePreview({ config: stored }: { config: TemplateConfig }) {
  // As the print reads it: the list thumbnails pass a stored config,
  // where an unsaved key must still show as its default.
  const config = withDefaults(stored);
  const h = config.header  ?? {};
  const c = config.columns ?? {};
  const l = config.columnLabels ?? {};
  const f = config.footer  ?? {};

  /* The same chain the printed document uses, fed the same logo, so
   * the band previews in the colour it will actually print. The
   * header draws that logo too, at its printed size; a dashed LOGO
   * box stands in only when the company has none. */
  const companyLogo = useCompanyLogo();
  const logoTint = useLogoTint(companyLogo, f.bandColorMode === 'logo');
  /* Explicit override → a wash of the template's accent → the stock
   * cream. The accent step is what makes "Template colour" mean
   * anything: it is the one colour the editor actually exposes.
   * Washed out rather than used raw — the band carries near-black
   * text, and a saturated accent behind it is unreadable. A
   * malformed hex gives null, not black, so it falls through. */
  const accentRgb  = h.accentColor ? hexToRgb(h.accentColor) : null;
  const accentTint = accentRgb ? toBandTint(accentRgb) : null;
  const bandBackground = logoTint || h.headerBackgroundColor || accentTint || '#F3EFE9';

  /* Sample lines chosen to mirror the real invoice — bilingual
   * Khmer / English cells with USD unit prices, so the operator
   * sees exactly what a printed row will look like. */
  const SAMPLE_LINES = [
    { name: 'Americano',   spec: 'អាមេរីកាណូ',        qty: 1, unit: 1.50 },
    { name: 'Macha Latte', spec: 'ម៉ាឆាឡាតេ',        qty: 1, unit: 1.50 },
    { name: 'Cappuccino',  spec: 'កាហ្វេកាពូជីណូ',  qty: 2, unit: 2.00 },
  ];
  const subtotal = SAMPLE_LINES.reduce((s, x) => s + x.qty * x.unit, 0);
  const accent   = h.accentColor ?? '#2563eb';
  /* v-primary-currency-everywhere — the sample prints in the company's
   * primary (a new invoice's currency), with the Grand Total again in
   * the other currency, as a real invoice prints. The sample prices
   * are dollars, converted at the company rate. */
  const ccy = usePrimaryCurrency();
  const sampleCur = ccy.primary;
  // Only a company with a second currency prints a second Grand Total.
  const otherCur = ccy.secondary;
  const sampleRate = ccy.rate && ccy.rate > 0 ? ccy.rate : 4100;
  const inSample = (usd: number) => convertAmount(usd, 'USD', sampleCur, sampleRate) ?? usd;
  const sampleMoney = (usd: number) => formatCurrencyAmount(inSample(usd), sampleCur);
  const otherTotal = otherCur ? convertAmount(inSample(subtotal), sampleCur, otherCur, sampleRate) : null;

  const logoShape = h.logoShape ?? 'rectangle';
  /** Base size scales the logo box. Circle/Square use it for both
   *  dimensions; Rectangle treats it as HEIGHT and derives width
   *  from the 90:40 landscape aspect used by today's print output. */
  const size = Math.min(160, Math.max(24, h.logoSize ?? 60));
  const logoDims =
    logoShape === 'circle'   ? { width: size, height: size, borderRadius: 9999 }
    : logoShape === 'square' ? { width: size, height: size, borderRadius: 4 }
    :                          { width: Math.round(size * 90 / 40), height: size, borderRadius: 4 };

  const th: React.CSSProperties = {
    borderTop: '1px solid #000', borderLeft: '1px solid #000',
    padding: '3px 4px', fontWeight: 600, textAlign: 'center', color: accent,
    fontSize: 10, lineHeight: 1.2,
  };
  const td: React.CSSProperties = {
    borderTop: '1px solid #000', borderLeft: '1px solid #000',
    padding: '3px 4px', fontSize: 10, lineHeight: 1.3,
  };

  const BiLbl = ({ kh, en }: { kh: string; en: string }) => (
    <span style={{ display: 'inline-block', lineHeight: 1.15 }}>
      <span style={{
        display: 'block', fontSize: 10,
        fontFamily: "'Battambang','Noto Sans Khmer',serif",
      }}>{kh}</span>
      <span style={{ display: 'block', fontSize: 9, color: accent }}>{en}</span>
    </span>
  );

  /* The VAT TIN prints as one bordered cell per character — a GDT
   * convention, not decoration — and the preview was showing it as
   * plain monospace text, the one part of the header that did not
   * look like the page it describes.
   *
   * MIRROR OF: Invoices.tsx VatTinBoxes, scaled to the preview's
   * smaller type. Same inline-block cells rather than flex, for the
   * renderer-consistency reasons documented there; keeping the shape
   * identical also means the label + boxes wrap off the phone line
   * here exactly as they do on paper. */
  const TinBoxes = ({ tin }: { tin: string }) => {
    const chars = tin.trim().split('');
    return (
      <span style={{ display: 'inline-block', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
        {chars.map((ch, i) => (
          <span
            key={i}
            style={{
              display: 'inline-block',
              width: 13,
              height: 15,
              fontSize: 9,
              lineHeight: '15px',
              // Tabular numerals on a fixed advance width, so every
              // cell lines up however the glyph falls.
              fontFamily: 'Arial, sans-serif',
              fontVariantNumeric: 'tabular-nums',
              textAlign: 'center',
              verticalAlign: 'middle',
              // The separator is not a digit, so it gets no box.
              border: ch === '-' ? 'none' : '1px solid #000',
              boxSizing: 'border-box',
              marginRight: i < chars.length - 1 ? 2 : 0,
            }}
          >
            {ch}
          </span>
        ))}
      </span>
    );
  };

  return (
    <div
      className="border rounded-md bg-white overflow-clip"
      style={{
        padding: '20px 24px', color: '#000', fontSize: 11,
        fontFamily: "'Battambang','Noto Sans Khmer',system-ui,sans-serif",
        // Paper-shaped and a column, so the thank-you band can be
        // pushed to the foot with margin-top:auto exactly as it is on
        // the printed sheet. aspect-ratio yields to content, so a
        // preview with more than fits simply grows, as the printed
        // invoice runs onto a second sheet — but only while the box is
        // not a scroll container: overflow-hidden pinned it to the
        // ratio and cut off the notes and payment block. overflow-clip
        // keeps the rounded corners without that.
        display: 'flex', flexDirection: 'column',
        aspectRatio: '210 / 297',
      }}
    >
      {/* Company header — MIRROR OF: Invoices.tsx PrintTaxInvoice.
       *  Logo left or right: flush to that edge, company block
       *  left-aligned beside it with labelled VAT TIN / Address /
       *  Telephone rows. Middle, or no logo: the logo sits ABOVE the
       *  centred company block. */}
      {(() => {
        const logoPos = h.logoPosition ?? 'left';
        // The company's own logo, sized by the print's rule (Invoices.tsx
        // PrintTaxInvoice): Rectangle is the height, the width following
        // the image up to the 90:40 box. The full-width dashed box made a
        // square logo look twice as wide as it prints, so a size chosen
        // here came out small on paper. The box stays for no logo.
        const LogoBox = () => companyLogo ? (
          <img
            src={companyLogo}
            alt=""
            style={logoShape === 'rectangle'
              ? { width: 'auto', height: size, maxWidth: logoDims.width, borderRadius: 4, objectFit: 'contain' }
              : { ...logoDims, objectFit: 'contain' }}
          />
        ) : (
          <div
            style={{
              ...logoDims,
              background: 'rgba(0,0,0,0.05)', border: '1px dashed #bbb',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#666', fontWeight: 700, letterSpacing: 1, fontSize: 9,
            }}
          >
            LOGO
          </div>
        );
        const CompanyBlock = () => !h.showCompanyBlock ? null : (
          <div style={{ textAlign: 'center' }}>
            <div style={{
              fontSize: 18, fontWeight: 400, lineHeight: 1.15,
              // v-print-company-title-muol-light — prefer the lighter
              // Khmer OS Muol Light for the company name so the header
              // reads elegant instead of dominant. Google's 'Moul'
              // stays as the web fallback for machines without the
              // system font (still the same script style, just heavier).
              fontFamily: "'Khmer OS Muol Light','Moul','Battambang','Noto Sans Khmer',serif",
            }}>ហាងគំរូ</div>
            <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>Store-Demo</div>
            <div style={{ marginTop: 4, fontSize: 10, lineHeight: 1.4 }}>
              #C168 (Tela Office Building 2nd Floor), Russian Federation Blvd, Phnom Penh
            </div>
            <div style={{
              marginTop: 2, fontSize: 10, display: 'inline-flex',
              alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'center',
            }}>
              <span>(+855) 23 900 530</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <BiLbl kh="លេខអត្តសញ្ញាណកម្ម អតប" en="VAT TIN" />
                <TinBoxes tin="L001-105018384" />
              </span>
            </div>
          </div>
        );
        if (h.showLogo && logoPos !== 'middle') {
          return (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 14,
              flexDirection: logoPos === 'right' ? 'row-reverse' : 'row',
            }}>
              <div style={{ flexShrink: 0 }}><LogoBox /></div>
              {h.showCompanyBlock && (
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: 18, fontWeight: 400, lineHeight: 1.15,
                    fontFamily: "'Khmer OS Muol Light','Moul','Battambang','Noto Sans Khmer',serif",
                  }}>ហាងគំរូ</div>
                  <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>Store-Demo</div>
                  <div style={{
                    display: 'grid', gridTemplateColumns: 'auto auto 1fr',
                    columnGap: 6, rowGap: 3, alignItems: 'start',
                    marginTop: 5, fontSize: 10, lineHeight: 1.4,
                  }}>
                    <BiLbl kh="លេខអត្តសញ្ញាណកម្ម អតប" en="VAT TIN" />
                    <div style={{ alignSelf: 'center' }}>:</div>
                    <div style={{ alignSelf: 'center' }}><TinBoxes tin="L001-105018384" /></div>
                    <BiLbl kh="អាសយដ្ឋាន" en="Address" />
                    <div>:</div>
                    <div>#C168 (Tela Office Building 2nd Floor), Russian Federation Blvd, Phnom Penh</div>
                    <BiLbl kh="ទូរស័ព្ទលេខ" en="Telephone" />
                    <div>:</div>
                    <div>(+855) 23 900 530</div>
                  </div>
                </div>
              )}
            </div>
          );
        }
        return (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', gap: 6, minHeight: 50,
          }}>
            {h.showLogo && <LogoBox />}
            <CompanyBlock />
          </div>
        );
      })()}

      {/* Bilingual title with side rules — same as the print. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '12px 0' }}>
        <div style={{ flex: 1, borderTop: '1px solid #000' }} />
        <div style={{ textAlign: 'center' }}>
          <div style={{
            fontSize: 18, fontWeight: 400,
            fontFamily: "'Moul','Battambang','Noto Sans Khmer',serif",
          }}>វិក្កយបត្រ</div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.5 }}>{(h.title || 'INVOICE').toUpperCase()}</div>
        </div>
        <div style={{ flex: 1, borderTop: '1px solid #000' }} />
      </div>

      {/* Bilingual customer / invoice meta grid. */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 24, rowGap: 4, fontSize: 10, marginBottom: 10 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ minWidth: 120 }}><BiLbl kh="ឈ្មោះក្រុមហ៊ុន ឬ អតិថិជន" en="Company / Customer" /></div>
          <div>:</div>
          <div style={{ fontWeight: 600 }}>Enterprise Corp.</div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ minWidth: 100 }}><BiLbl kh="លេខរៀងវិក្កយបត្រ" en="Invoice N°" /></div>
          <div>:</div>
          <div style={{ fontFamily: 'monospace' }}>INV-2026-001</div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ minWidth: 120 }}><BiLbl kh="អាសយដ្ឋាន" en="Address" /></div>
          <div>:</div>
          <div>Chamkarmon, Phnom Penh</div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <div style={{ minWidth: 100 }}><BiLbl kh="កាលបរិច្ឆេទ" en="Issue Date" /></div>
          <div>:</div>
          <div>20-07-2026</div>
        </div>
      </div>

      {/* Items table — bilingual headers, honours column toggles /
          labels from the template config. */}
      <table style={{
        width: '100%', borderCollapse: 'collapse', borderSpacing: 0,
        borderBottom: '1px solid #000', borderRight: '1px solid #000',
        fontSize: 10,
      }}>
        <thead>
          <tr>
            <th style={{ ...th, width: 32 }}><BiLbl kh="ល.រ." en="N°" /></th>
            {c.item      && <th colSpan={c.image ? 2 : undefined} style={{ ...th, textAlign: 'left' }}><BiLbl kh="បរិយាយមុខទំនិញ ឬ សេវាកម្ម" en={l.item ?? 'Description'} /></th>}
            {/* Qty and UOM share one column — "1 m" reads as the quantity it
                is. The template's two toggles still decide what goes in it. */}
            {c.quantity  && <th style={th}><BiLbl kh="បរិមាណ" en={l.quantity ?? 'Quantity'} /></th>}
            {!c.quantity && c.uom && <th style={th}><BiLbl kh="ឯកតា" en={l.uom ?? 'UOM'} /></th>}
            {c.unitPrice && <th style={{ ...th, textAlign: 'right' }}><BiLbl kh="ថ្លៃឯកតា" en={l.unitPrice ?? 'Unit Price'} /></th>}
            {c.total     && <th style={{ ...th, textAlign: 'right' }}><BiLbl kh="ថ្លៃទំនិញ" en={l.total ?? 'Amount'} /></th>}
          </tr>
        </thead>
        <tbody>
          {SAMPLE_LINES.map((row, i) => (
            <tr key={i}>
              <td style={{ ...td, textAlign: 'center' }}>{i + 1}</td>
              {c.item && (
                <td style={td} colSpan={c.image ? 2 : undefined}>
                  {/* Two-line description: name on line 1, spec on
                      line 2 (smaller + muted). Matches the real
                      invoice print output. With "Show item image" the
                      Description spans one more column, the one the
                      evidence photos take left of the totals. */}
                  <div>{row.name}</div>
                  <div style={{ fontSize: 9, color: '#555' }}>{row.spec}</div>
                </td>
              )}
              {(c.quantity || c.uom) && (
                <td style={{ ...td, textAlign: 'center', whiteSpace: 'nowrap' }}>
                  {[c.quantity ? row.qty : null, c.uom ? 'ea' : null].filter(v => v != null).join(' ')}
                </td>
              )}
              {c.unitPrice && <td style={{ ...td, textAlign: 'right' }}>{sampleMoney(row.unit)}</td>}
              {c.total     && <td style={{ ...td, textAlign: 'right' }}>{sampleMoney(row.qty * row.unit)}</td>}
            </tr>
          ))}
          {(() => {
            const photo = !!c.image && !!c.item;
            const dataCols =
              (c.item ? 1 : 0) + (c.quantity || c.uom ? 1 : 0) +
              (c.unitPrice ? 1 : 0) + (photo ? 1 : 0);
            const totalsSpan = 1 + Math.max(dataCols, 1);
            // The evidence photos' place, as on the print: left of the
            // totals, over N° and their share of Description, all rows —
            // up to 3 side by side.
            const labelSpan = photo ? totalsSpan - 2 : totalsSpan;
            return (
              <>
                <tr>
                  {photo && (
                    <td rowSpan={3} colSpan={2} style={{ ...td, padding: 6 }}>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        {[0, 1, 2].map(k => (
                          <div key={k} style={{
                            width: 42, height: 42, flexShrink: 0, borderRadius: 4, background: '#f3f4f6',
                            border: '1px solid #e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            <ImageIcon className="h-4 w-4 text-gray-400" aria-hidden />
                          </div>
                        ))}
                      </div>
                    </td>
                  )}
                  <td colSpan={labelSpan} style={{ ...td, textAlign: 'right' }}>សរុប ({sampleCur}) / Sub Total ({sampleCur})</td>
                  {c.total && <td style={{ ...td, textAlign: 'right' }}>{sampleMoney(subtotal)}</td>}
                </tr>
                <tr>
                  <td colSpan={labelSpan} style={{ ...td, textAlign: 'right', fontWeight: 700 }}>សរុបរួម ({sampleCur}) / Grand Total ({sampleCur})</td>
                  {c.total && <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{sampleMoney(subtotal)}</td>}
                </tr>
                {otherCur && (
                  <tr>
                    <td colSpan={labelSpan} style={{ ...td, textAlign: 'right', fontWeight: 700 }}>សរុបរួម ({otherCur}) / Grand Total ({otherCur})</td>
                    {c.total && <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{otherTotal == null ? '—' : formatCurrencyAmount(otherTotal, otherCur)}</td>}
                  </tr>
                )}
              </>
            );
          })()}
        </tbody>
      </table>

      {/* Notes and the KHQR cards as opposite columns, reversing with
          the QR-position setting — the same arrangement the printed
          document uses, so the preview is not describing a different
          layout from the one that comes out of the printer. */}
      <div style={{
        marginTop: 10, fontSize: 10, lineHeight: 1.5,
        display: 'flex', gap: 12, alignItems: 'flex-start',
        flexDirection: f.qrPosition === 'left' ? 'row-reverse' : 'row',
      }}>
        {/* Notes column, aligned to the outer edge away from the
            QR, exactly as it prints. */}
        <div style={{
          flex: 1, minWidth: 0,
          textAlign: f.qrPosition === 'left' ? 'right' : 'left',
        }}>
          {f.showNotes !== false && (
            <>
              <div style={{ fontWeight: 600 }}>សម្គាល់ / Notes</div>
              {/* Fine print, as on the printed page (Invoices.tsx). */}
              {!!f.notesText?.trim() && (
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 8, lineHeight: 1.45, color: '#444' }}>{f.notesText}</div>
              )}
            </>
          )}
          {otherCur && <div>អត្រាប្តូរប្រាក់ / Exchange rate : {sampleRate.toFixed(4)}</div>}
          {f.showTerms && (
            <div style={{ marginTop: 6, fontStyle: 'italic', color: '#666' }}>Terms &amp; Conditions apply.</div>
          )}
        </div>
        {/* Payment column — the heading belongs over the cards, as it
            prints. It used to be rendered inside the Notes column and
            right-aligned to fake the position, which put it on the
            wrong side of the gap and above the wrong block whenever
            the notes ran long. Placeholder cards; the real ones come
            from bank settings on the actual print. */}
        {f.showBanking && (
          <div style={{ flexShrink: 0 }}>
            <div style={{
              color: '#555',
              textAlign: f.qrPosition === 'left' ? 'left' : 'right',
            }}>** គណនីសម្រាប់បង់ប្រាក់ / Payment method:</div>
            <div style={{
              display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 6,
              justifyContent: f.qrPosition === 'left' ? 'flex-start' : 'flex-end',
            }}>
              {Array.from({ length: f.qrCount === 1 ? 1 : 2 }, (_, i) => (
                <div
                  key={i}
                  style={{
                    // Mirrors the print: one card is drawn wider.
                    width: f.qrCount === 1 ? 62 : 68,
                    textAlign: 'center', display: 'flex',
                    flexDirection: 'column', alignItems: 'center', gap: 3,
                  }}
                >
                  <div style={{ fontSize: 8, fontWeight: 600, color: '#1e3a8a' }}>Bank {i + 1}</div>
                  <div
                    style={{
                      width: '100%', aspectRatio: '1 / 1',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: '#999', fontSize: 8, border: '1px dashed #ccc', borderRadius: 6,
                    }}
                  >
                    KHQR
                  </div>
                  <div style={{ fontFamily: 'monospace', fontSize: 8, color: '#666' }}>0000-0000</div>
                  <div style={{ fontSize: 8, fontWeight: 600, color: '#333', textTransform: 'uppercase' }}>Account</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bilingual signature lines — column count collapses when
          one side is hidden so the remaining block stays anchored
          to the full width. */}
      {(() => {
        const showCust = f.showCustomerSignature !== false;
        const showSell = f.showSellerSignature   !== false;
        if (!showCust && !showSell) return null;
        return (
          <div style={{
            display: 'grid',
            gridTemplateColumns: (showCust && showSell) ? '1fr 1fr' : '1fr',
            gap: 48, marginTop: 70, fontSize: 10, textAlign: 'center',
          }}>
            {showCust && (
              <div style={{ borderTop: '1px solid #000', paddingTop: 6 }}>
                <div>ហត្ថលេខា និងឈ្មោះអ្នកទិញ</div>
                <div style={{ fontSize: 9, color: '#555' }}>Customer&apos;s Signature &amp; Name</div>
              </div>
            )}
            {showSell && (
              <div style={{ borderTop: '1px solid #000', paddingTop: 6 }}>
                <div>ហត្ថលេខា និងឈ្មោះអ្នកលក់</div>
                <div style={{ fontSize: 9, color: '#555' }}>Seller&apos;s Signature &amp; Name</div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Thank-you band — a page footer, so it is drawn at the foot of
          the preview sheet rather than as a line inside Notes, which
          is where it used to sit and is not where it prints. */}
      {f.showThankYou !== false && (
        <div style={{
          marginTop: 'auto',
          // Mirrors the print band (v-print-compact).
          padding: '4px 6px',
          background: bandBackground,
          display: 'flex', alignItems: 'baseline',
          justifyContent: 'space-between', gap: 8,
        }}>
          <div style={{ fontSize: 9, fontWeight: 600 }}>
            {f.thankYouText ?? 'Thank you for your business!'}
          </div>
          {f.showPageName !== false && (
            <div style={{ fontSize: 8, color: '#555' }}>
              {(f.pageName ?? '').trim() || 'Company name'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Thermal-receipt preview — narrow strip layout for POS printers.
 * Mirrors the PDF a customer would tear off a real thermal printer:
 *   · Centered header (title, SHOP NAME, cashier line)
 *   · Meta rows (Customer / Receipt No / Date)
 *   · Two-column line items (Item / Amount) with a small qty×price
 *     sub-line under each
 *   · Totals block (Total Due, Paid, Method)
 *   · PAID stamp + thank-you footer
 * Everything scales with `paperSize` so 58mm ends up narrower than
 * 80mm; no bilingual columns, no signature blocks — those don't
 * belong on a thermal print.
 */
function ThermalReceiptPreview({ config, paperSize }: { config: TemplateConfig; paperSize: PaperSize }) {
  const h = config.header ?? {};
  const c = config.columns ?? {};
  const f = config.footer  ?? {};
  const accent = h.accentColor ?? '#dc2626';
  const company = useCompanyInfo();

  // Width matches the physical paper (approx px = mm * 3). We render
  // the strip on a light gray canvas so the operator can see the
  // paper edges — thermal receipts are white-on-white against a
  // white dialog, so without a gray backdrop the strip vanishes.
  const paperWidth = PAPER_SIZE_META[paperSize].widthPx;

  const SAMPLE_LINES = [
    { code: 'PR-003', name: 'Macha Latte',        qty: 2, unit: 1.50 },
    { code: 'SNK-01', name: 'Chocolate Croissant', qty: 2, unit: 2.00 },
    { code: 'PR-001', name: 'Cappuccino',         qty: 2, unit: 1.50 },
  ];
  const subtotal = SAMPLE_LINES.reduce((s, x) => s + x.qty * x.unit, 0);
  /* The sample prints in the company's primary, as the A4 sample does
   * (the prices are dollars, converted at the company rate); the second
   * total only for a company with a second currency. */
  const ccy = usePrimaryCurrency();
  const sampleCur = ccy.primary;
  const otherCur = ccy.secondary;
  const sampleRate = ccy.rate && ccy.rate > 0 ? ccy.rate : 4100;
  const inSample = (usd: number) => convertAmount(usd, 'USD', sampleCur, sampleRate) ?? usd;
  const money = (usd: number) => formatCurrencyAmount(inSample(usd), sampleCur);
  const otherTotal = otherCur ? convertAmount(inSample(subtotal), sampleCur, otherCur, sampleRate) : null;

  return (
    <div
      className="border rounded-md bg-gray-100 p-4 flex justify-center"
      style={{ fontFamily: "'Battambang','Noto Sans Khmer',system-ui,sans-serif" }}
    >
      <div
        className="bg-white shadow-sm"
        style={{
          width: paperWidth, maxWidth: '100%',
          padding: paperSize === '58mm' ? '10px 8px' : '14px 12px',
          fontSize: paperSize === '58mm' ? 10 : 11,
          color: '#000',
        }}
      >
        {/* Header — logo (if enabled) centered at the very top,
            then title, shop name, cashier. Thermal receipts always
            center the logo regardless of logoPosition: the paper's
            too narrow for left/right slots. logoSize is clamped so
            an 80px+ logo on a 58mm roll doesn't blow the layout. */}
        {h.showLogo && (() => {
          const shape   = h.logoShape ?? 'rectangle';
          const rawSize = Math.min(120, Math.max(24, h.logoSize ?? 40));
          const maxLogo = paperSize === '58mm' ? 60 : 80;
          const size    = Math.min(rawSize, maxLogo);
          const dims =
            shape === 'circle'   ? { width: size, height: size, borderRadius: 9999 }
            : shape === 'square' ? { width: size, height: size, borderRadius: 4 }
            :                      { width: Math.round(size * 90 / 40), height: size, borderRadius: 4 };
          return (
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
              <div
                style={{
                  ...dims,
                  background: 'rgba(0,0,0,0.05)', border: '1px dashed #bbb',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: '#666', fontWeight: 700, letterSpacing: 1, fontSize: 9,
                }}
              >
                LOGO
              </div>
            </div>
          );
        })()}
        <div style={{ textAlign: 'center', marginBottom: 6 }}>
          <div style={{ fontSize: 13 }}>{h.title || 'Receipt'}</div>
          {h.showCompanyBlock !== false && (
            <>
              <div style={{ fontWeight: 700, marginTop: 2 }}>{company?.name?.trim() || 'SHOP NAME'}</div>
              {/* The company's own contact — address then phone, as the
                  printed receipts carry it. Real values when set in
                  Settings → Company, otherwise a sample so the operator
                  sees where they go. */}
              <div style={{ color: '#444', fontSize: 9, whiteSpace: 'pre-line', lineHeight: 1.35, marginTop: 1 }}>
                {company?.address?.trim() || '#12, St. 271, Phnom Penh'}
              </div>
              <div style={{ color: '#444', fontSize: 9 }}>
                Tel: {company?.phone?.trim() || '012 345 678'}
              </div>
              <div style={{ color: '#555', fontSize: 10, marginTop: 2 }}>Cashier: Chheng Udam</div>
            </>
          )}
        </div>
        <div style={{ borderTop: '1px dashed #999', margin: '6px 0' }} />

        {/* Amount + date banner */}
        <div style={{ color: accent, fontWeight: 700, fontSize: 20 }}>{money(subtotal)}</div>
        <div style={{ color: '#555', fontSize: 10 }}>Date 07/20/2026 · 01:54 PM</div>

        {/* Meta lines */}
        <div style={{ marginTop: 8, fontSize: 10, lineHeight: 1.55 }}>
          {/* Customer name, then their phone / address (printed only when
              the customer record has them). The date isn't repeated —
              it sits once under the total. */}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Customer</span><span>Sok Dara</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Phone</span><span>098 765 432</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ flexShrink: 0 }}>Address</span>
            <span style={{ textAlign: 'right' }}>#45, St. 63, Boeng Keng Kang, Phnom Penh</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Receipt No</span><span>#002</span>
          </div>
        </div>

        <div style={{ borderTop: '1px solid #000', margin: '8px 0 4px' }} />

        {/* Items — Item / Amount two-column, with qty×price under each */}
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 10 }}>
          <span>Item</span><span>Amount</span>
        </div>
        <div style={{ borderTop: '1px solid #ccc', margin: '4px 0' }} />
        {SAMPLE_LINES.map((row, i) => (
          <div key={i} style={{ marginBottom: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{c.item !== false ? `${row.code} ${row.name}` : row.name}</span>
              <span>{money(row.qty * row.unit)}</span>
            </div>
            {c.quantity !== false && c.unitPrice !== false && (
              <div style={{ color: '#666', fontSize: 9 }}>{row.qty} × {money(row.unit)}</div>
            )}
          </div>
        ))}

        <div style={{ borderTop: '1px solid #000', margin: '8px 0' }} />

        {/* Totals */}
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
          <span>Total Due</span><span>{money(subtotal)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555', marginTop: 3 }}>
          <span>Paid Amount</span><span>{money(subtotal)}</span>
        </div>
        {otherCur && otherTotal != null && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555', marginTop: 2 }}>
            <span>Total {otherCur} (@ {sampleRate.toLocaleString('en-US')})</span><span>{formatCurrencyAmount(otherTotal, otherCur)}</span>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555', marginTop: 2 }}>
          <span>Method</span><span>CASH</span>
        </div>

        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ color: accent, fontWeight: 700 }}>07/20/2026</span>
          <span
            style={{
              color: accent, fontWeight: 700, letterSpacing: 3, fontSize: 12,
              border: `1.5px solid ${accent}`, padding: '2px 8px',
              transform: 'rotate(-6deg)', display: 'inline-block',
            }}
          >
            PAID
          </span>
        </div>

        {f.showThankYou !== false && (
          <div style={{ textAlign: 'center', marginTop: 14, fontSize: 10 }}>
            <div>{f.thankYouText ?? 'Thank you!'}</div>
            <div style={{ color: '#666', marginTop: 2 }}>#002</div>
          </div>
        )}
      </div>
    </div>
  );
}
