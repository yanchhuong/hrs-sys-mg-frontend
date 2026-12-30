import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import {
  ListTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../ui/table';
import { StatCard } from '../common/StatCard';
import { FilterSelect } from '../common/FilterSelect';
import { FilterStrip } from '../common/FilterStrip';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { PageHeading } from '../common/PageHeading';
import { Pagination } from '../common/Pagination';
import { usePagination } from '../../hooks/usePagination';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { exportListToExcel } from '../../utils/excelExport';
import { compactCurrencyAmount } from '../../utils/compactMoney';
import * as api from '../../api/efiling';
import { toast } from 'sonner';
import {
  FileSpreadsheet, RefreshCw, Play, CheckCircle2, AlertTriangle,
  FileText, Receipt, Landmark, History, Download, Search, X,
} from 'lucide-react';

/**
 * E-Filing → the four GDT journals (v-efiling-journals,
 * v-efiling-wht-salary).
 *
 * One component, four leaves: Sales, Purchase, Withholding and
 * Salary differ only in which documents they read and which columns
 * the sheet carries — picking a month, generating, reading what GDT
 * will refuse and downloading the workbook is one job. Four copies of
 * that reconciliation panel would drift apart within a month, so the
 * per-sheet parts live in JOURNALS and TRAILING and nowhere else.
 *
 * The screen's job is to make the three questions answerable at a
 * glance:
 *   What is in the file?      — the included rows, in sheet order.
 *   What was left out, and why? — the excluded rows, with the reason.
 *   What still blocks filing?  — the flagged rows, which ARE in the
 *                                totals but are missing a column GDT
 *                                requires.
 */

type Props = { initialView?: string };

type RowFilter = 'all' | 'included' | 'flagged' | 'excluded';

/** A GDT month is rarely huge, but a busy shop's is. */
const ROWS_PER_PAGE = 25;

const ROW_FILTERS = [
  { value: 'all',      label: 'All rows' },
  { value: 'included', label: 'In the file' },
  { value: 'flagged',  label: 'Missing a required column' },
  { value: 'excluded', label: 'Left out' },
];

/** This month, as the GDT period key. */
function currentPeriod(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Whole riel, exact. The GDT workbooks carry no decimals — every NOTED
 *  sheet says so — and a row of a tax return is the one place a figure
 *  must be read exactly, so this never shortens. Symbol, space, number,
 *  U+2212 for a negative: the same shape as every other money string in
 *  the app (see utils/compactMoney). */
const khr = (v: number | null | undefined) => {
  const n = Number(v || 0);
  const body = `៛ ${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  return n < 0 ? `− ${body}` : body;
};

/** Tiles shorten — a month of riel runs to eight digits and would wrap. */
const khrShort = (v: number | null | undefined) => compactCurrencyAmount(Number(v || 0), 'KHR');

const STATUS_TONE: Record<string, string> = {
  draft:     'bg-slate-100 text-slate-700',
  generated: 'bg-amber-100 text-amber-800',
  filed:     'bg-green-100 text-green-800',
  amended:   'bg-slate-100 text-slate-600',
};

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', generated: 'Generated', filed: 'Filed', amended: 'Amended',
};

/**
 * What each sheet is, in the words of the screen: the title, the line
 * under it, and the two nouns the rest of the page builds its sentences
 * out of (v-efiling-wht-salary).
 *
 * One component serves all four because the work is the same work —
 * pick a month, generate, read what GDT will refuse, download the
 * workbook — and four copies of that would drift apart within a month.
 * The columns differ, and only the columns.
 */
const JOURNALS: Record<api.JournalCategory, {
  title: string; subtitle: string; party: string; doc: string; source: string;
  /** What a row that cannot fill a mandatory column has to be fixed in. */
  fix: string;
  /** The search box's placeholder: the three things this sheet is
   *  searched by, in its own words. */
  search: string;
}> = {
  sales_journal: {
    title: 'Sales Journal',
    subtitle: 'Output VAT, read from sale invoices. Filed as an annex of the monthly VAT return.',
    party: 'Buyer', doc: 'Invoice', source: 'invoice', fix: 'customers and invoices',
    search: 'Invoice no, buyer, TIN…',
  },
  purchase_journal: {
    title: 'Purchase Journal',
    subtitle: 'Input VAT, read from purchase bills. Filed as an annex of the monthly VAT return.',
    party: 'Supplier', doc: 'Bill', source: 'bill', fix: 'suppliers and bills',
    search: 'Bill no, supplier, TIN…',
  },
  withholding_journal: {
    title: 'Withholding Journal',
    subtitle: 'Tax withheld on payments, read from the expenses that chose a withholding tax. '
      + 'Its own monthly return, not an annex of the VAT one.',
    party: 'Payee', doc: 'Receipt', source: 'expense', fix: 'vendors and expenses',
    search: 'Receipt no, payee, ID…',
  },
  salary_journal: {
    title: 'Salary Journal',
    subtitle: 'Every salary paid in the month, read from payroll. Filed with Tax on Salary; '
      + 'GDT computes the tax itself from the pay and the dependants.',
    party: 'Employee', doc: 'Employee', source: 'payslip',
    fix: 'employee records and payroll',
    search: 'Employee no, name, ID…',
  },
};

/** The columns each sheet shows, after the four every sheet shares. */
type TrailingKey =
  | 'supply' | 'rate' | 'taxable' | 'nonTaxable' | 'vat'
  | 'whtType' | 'paid' | 'withheld'
  | 'position' | 'spouse' | 'children' | 'salary';

const TRAILING: Record<api.JournalCategory, { key: TrailingKey; label: string; w: string; right?: boolean }[]> = {
  sales_journal: [
    { key: 'supply',     label: 'Supply',      w: 'w-[150px]' },
    { key: 'rate',       label: 'Rate',        w: 'w-[86px]',  right: true },
    { key: 'taxable',    label: 'Taxable',     w: 'w-[120px]', right: true },
    { key: 'nonTaxable', label: 'Non-taxable', w: 'w-[126px]', right: true },
    { key: 'vat',        label: 'VAT',         w: 'w-[112px]', right: true },
  ],
  purchase_journal: [
    { key: 'supply',     label: 'Supply',      w: 'w-[150px]' },
    { key: 'rate',       label: 'Rate',        w: 'w-[86px]',  right: true },
    { key: 'taxable',    label: 'Taxable',     w: 'w-[120px]', right: true },
    { key: 'nonTaxable', label: 'Non-taxable', w: 'w-[126px]', right: true },
    { key: 'vat',        label: 'VAT',         w: 'w-[112px]', right: true },
  ],
  withholding_journal: [
    { key: 'whtType',  label: 'Transaction', w: 'w-[230px]' },
    { key: 'rate',     label: 'Rate',        w: 'w-[86px]',  right: true },
    { key: 'paid',     label: 'Amount paid', w: 'w-[130px]', right: true },
    { key: 'withheld', label: 'Withheld',    w: 'w-[120px]', right: true },
  ],
  salary_journal: [
    { key: 'position', label: 'Position', w: 'w-[150px]' },
    { key: 'spouse',   label: 'Spouse',   w: 'w-[78px]' },
    { key: 'children', label: 'Children', w: 'w-[86px]',  right: true },
    { key: 'salary',   label: 'Salary',   w: 'w-[140px]', right: true },
  ],
};

export function EFilingJournal({ initialView }: Props = {}) {
  const category: api.JournalCategory =
    initialView && initialView in JOURNALS
      ? initialView as api.JournalCategory
      : 'sales_journal';
  const sheet = JOURNALS[category];
  const isPurchase = category === 'purchase_journal';
  const isWht = category === 'withholding_journal';
  const isSalary = category === 'salary_journal';
  const partyNoun = sheet.party;
  const docNoun = sheet.doc;
  const trailing = TRAILING[category];
  /** Four shared columns plus this sheet's own. Every colSpan on the
   *  page reads this, so adding a column cannot leave an empty state
   *  spanning the wrong width. */
  const colCount = 4 + trailing.length;

  const { canCreate, canUpdate } = useAuth();
  const canGenerate = canCreate('efiling');
  const canFile = canUpdate('efiling');
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();

  const [period, setPeriod] = useState(currentPeriod());
  const [decl, setDecl] = useState<api.Declaration | null>(null);
  const [rows, setRows] = useState<api.JournalRow[] | null>(null);
  const [versions, setVersions] = useState<api.Declaration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [search, setSearch] = useState('');
  /** The rate box. Kept as a string so a half-typed "40" is not read as
   *  a rate of forty; parsed only when Generate is pressed. */
  const [rateInput, setRateInput] = useState('');
  const [fileOpen, setFileOpen] = useState(false);
  const [gdtRef, setGdtRef] = useState('');
  const [filing, setFiling] = useState(false);

  const supplyLabels = api.supplyLabels(category);

  /** Which legend the type chip beside a party name reads. Three maps,
   *  not one: the sheets reuse the digits 1 and 2 for different
   *  questions, and showing "Non-taxable person" next to a payee that
   *  GDT calls a legal person would be a confident wrong answer. */
  const partyTypeLabels: Record<string, string> =
    isWht ? api.PAYEE_TYPE_LABELS
    : isSalary ? api.RESIDENCY_LABELS
    : api.PARTY_TYPE_LABELS;

  /** One cell of this sheet's own columns. */
  const cellFor = (r: api.JournalRow, key: TrailingKey) => {
    switch (key) {
      case 'supply':
        return r.supplyTypeCode
          ? <><span className="font-mono">{r.supplyTypeCode}</span>{' '}
              {supplyLabels[r.supplyTypeCode] ?? ''}</>
          : <span className={r.included ? 'text-amber-700' : 'text-gray-400'}>—</span>;
      case 'whtType':
        return r.whtTypeCode
          ? <span className="text-gray-600">
              <span className="font-mono">{r.whtTypeCode}</span>{' '}
              {api.WHT_TYPE_LABELS[r.whtTypeCode] ?? ''}
            </span>
          : <span className={r.included ? 'text-amber-700' : 'text-gray-400'}>—</span>;
      case 'rate':
        return r.exchangeRate != null
          ? <span className="text-gray-600"
              title={`${r.currency ?? ''} converted at ${Number(r.exchangeRate)}`}>
              {Number(r.exchangeRate).toLocaleString('en-US')}
            </span>
          : <span className="text-gray-400" title="Already in riel — nothing converted">—</span>;
      case 'taxable':
      case 'paid':
      case 'salary':
        return khr(r.convertedTaxable);
      case 'nonTaxable':
        return khr(r.convertedNonTaxable);
      case 'vat':
      case 'withheld':
        return khr(r.convertedTax);
      case 'position':
        return r.position
          ? <span className="text-gray-600">{r.position}</span>
          : <span className="text-gray-400">—</span>;
      case 'spouse':
        // Y/N is what the sheet carries; spelling it out here would
        // make the screen and the file disagree on sight.
        return <span className="font-mono text-gray-600">{r.spouse ?? '—'}</span>;
      case 'children':
        return <span className="text-gray-600">{r.children ?? '—'}</span>;
      default:
        return null;
    }
  };

  /** Loads the live version for the period, with its rows. A period
   *  that was never generated is not an error — it is the normal
   *  starting state, and the empty view says so. */
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const all = await api.history(category, period);
      setVersions(all);
      const live = all.find(d => d.current) ?? null;
      setDecl(live);
      setRows(live ? await api.rows(live.id) : null);
      // What this period would run at if the filer changed nothing:
      // the journal's own rate once it has one, the company's until then.
      const sug = await api.suggestedRate(category, period);
      setRateInput(sug.rate == null ? '' : String(Number(sug.rate)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load the journal');
    } finally {
      setLoading(false);
    }
  }, [category, period]);

  useEffect(() => { void load(); }, [load]);

  const generate = async () => {
    // Regenerating a filed report is an amendment, not an edit — it
    // inserts a new version and supersedes the old one. Worth saying
    // out loud before it happens.
    if (decl && (decl.status === 'filed' || decl.status === 'submitted' || decl.status === 'accepted')) {
      const ok = await confirm({
        title: `Amend the ${period} ${api.CATEGORY_LABELS[category].toLowerCase()}?`,
        message:
          `Version ${decl.version} was already filed. Generating again creates version `
          + `${decl.version + 1} and marks the filed one as amended. The filed version keeps `
          + 'its rows exactly as they were.',
        confirmLabel: 'Create amendment',
      });
      if (!ok) return;
    }
    const typed = rateInput.trim();
    const rate = typed === '' ? null : Number(typed);
    if (rate != null && (!Number.isFinite(rate) || rate <= 0)) {
      toast.error('Exchange rate must be a number greater than zero');
      return;
    }
    setGenerating(true);
    try {
      const d = await api.generate(category, period, rate);
      setDecl(d);
      setRows(await api.rows(d.id));
      setVersions(await api.history(category, period));
      setRateInput(d.exchangeRate == null ? '' : String(Number(d.exchangeRate)));
      toast.success(
        d.version > 1
          ? `Amendment v${d.version} generated — ${d.includedCount ?? 0} rows`
          : `Generated — ${d.includedCount ?? 0} rows in the file`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate');
    } finally {
      setGenerating(false);
    }
  };

  const submitFiled = async () => {
    if (!decl) return;
    setFiling(true);
    try {
      const d = await api.markFiled(decl.id, gdtRef.trim() ? { gdtReferenceNo: gdtRef.trim() } : {});
      setDecl(d);
      setVersions(await api.history(category, period));
      setFileOpen(false);
      setGdtRef('');
      toast.success(`Recorded as filed with GDT`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to record the filing');
    } finally {
      setFiling(false);
    }
  };

  /* ------------------------------- derived -------------------------------- */

  /** Rows GDT would reject: an asterisked column they cannot fill.
   *  A review note alone is advice and does not count here, because the
   *  template is what decides whether a file is acceptable. */
  const flaggedCount = useMemo(
    () => (rows ?? []).filter(r => r.included && r.missingRequired).length,
    [rows],
  );

  const visibleRows = useMemo(() => {
    const all = rows ?? [];
    const byState =
      rowFilter === 'included' ? all.filter(r => r.included)
      : rowFilter === 'flagged' ? all.filter(r => r.included && r.reviewNote)
      : rowFilter === 'excluded' ? all.filter(r => !r.included)
      : all;
    const q = search.trim().toLowerCase();
    if (!q) return byState;
    // Everything a person would have in hand when they come looking: a
    // document number, a name in either script, a TIN, or the reason a
    // row is flagged or left out.
    return byState.filter(r => [
      r.sourceDocumentNo, r.partyName, r.partyNameKhmer, r.partyTin,
      r.description, r.reviewNote, r.exclusionReason,
    ].some(v => (v ?? '').toLowerCase().includes(q)));
  }, [rows, rowFilter, search]);

  /** A rate typed but not yet generated at. Saying so beats letting
   *  someone read a figure that the box above it no longer describes. */
  const ratePending = useMemo(() => {
    const typed = rateInput.trim();
    if (!decl || typed === '') return false;
    return Number(typed) !== Number(decl.exchangeRate ?? NaN);
  }, [rateInput, decl]);

  const pagination = usePagination(visibleRows, ROWS_PER_PAGE);
  // A new filter or search term must not leave the reader on page 7 of a
  // list that now has two pages.
  useEffect(() => { pagination.goToPage(1); /* eslint-disable-next-line */ }, [rowFilter, search, period]);

  /** Tiles read the declaration's frozen tallies, not a recount of the
   *  rows: a filed report's numbers must not move because a source
   *  invoice was voided afterwards. */
  const totals = {
    source: decl?.sourceCount ?? 0,
    included: decl?.includedCount ?? 0,
    excluded: decl?.excludedCount ?? 0,
    errors: decl?.errorCount ?? 0,
    taxable: Number(decl?.taxableTotal ?? 0),
    tax: Number(decl?.taxTotal ?? 0),
  };

  /**
   * The deliverable: the official GDT workbook, built server-side from
   * the stored rows. Separate from the worksheet below because they are
   * different documents — this one is uploaded to GDT, that one is read
   * by whoever reviews the month.
   */
  const downloadGdtFile = async () => {
    if (!decl) { toast.error('Generate the journal first'); return; }
    if ((decl.includedCount ?? 0) === 0) {
      toast.error('Nothing is in the file for this period yet');
      return;
    }
    setDownloading(true);
    try {
      await api.downloadExcel(decl);
      toast.success('GDT file downloaded');
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not build the GDT file');
    } finally {
      setDownloading(false);
    }
  };

  /** The review copy: every row, excluded ones included, with reasons. */
  const exportRows = () => {
    if (!visibleRows.length) { toast.error('Nothing to export yet'); return; }
    /** The worksheet mirrors the screen, which mirrors the sheet: the
     *  middle block is this journal's own columns, so a withholding
     *  export never carries an empty "VAT" column and a salary export
     *  never carries a tax column the sheet does not have. */
    const middle: { header: string; value: (r: api.JournalRow) => string | number; width: number }[] =
      isSalary ? [
        { header: 'Position',        value: r => r.position ?? '',                               width: 18 },
        { header: 'Spouse',          value: r => r.spouse ?? '',                                 width: 10 },
        { header: 'Dependent children', value: r => (r.children == null ? '' : Number(r.children)), width: 18 },
        { header: 'Salary (KHR)',    value: r => Number(r.convertedTaxable ?? 0),                width: 16 },
      ] : isWht ? [
        { header: 'Transaction type', value: r => r.whtTypeCode ?? '',                           width: 14 },
        { header: 'Rate (៛/$)',      value: r => (r.exchangeRate == null ? '' : Number(r.exchangeRate)), width: 12 },
        { header: 'Amount paid (KHR)', value: r => Number(r.convertedTaxable ?? 0),              width: 18 },
        { header: 'Withheld (KHR)',  value: r => Number(r.convertedTax ?? 0),                    width: 16 },
      ] : [
        { header: 'Supply type',     value: r => r.supplyTypeCode ?? '',                         width: 12 },
        { header: 'Rate (៛/$)',      value: r => (r.exchangeRate == null ? '' : Number(r.exchangeRate)), width: 12 },
        { header: 'Taxable (KHR)',   value: r => Number(r.convertedTaxable ?? 0),                width: 16 },
        { header: 'Non-taxable (KHR)', value: r => Number(r.convertedNonTaxable ?? 0),           width: 18 },
        { header: 'VAT (KHR)',       value: r => Number(r.convertedTax ?? 0),                    width: 14 },
      ];
    exportListToExcel({
      filename: `${api.JOURNAL_FILE_STEM[category]}-journal-${period}`,
      sheetName: api.CATEGORY_LABELS[category],
      rows: visibleRows,
      columns: [
        { header: 'No',              value: r => r.rowNo ?? '',                                   width: 8 },
        { header: isSalary ? 'Paid' : 'Date', value: r => r.sourceDocumentDate ?? '',             width: 12 },
        { header: isSalary ? 'Employee no' : `${docNoun} no`, value: r => r.sourceDocumentNo ?? '', width: 20 },
        { header: `${partyNoun} type`, value: r => r.partyTypeCode ?? '',                         width: 12 },
        { header: isSalary ? 'National ID / Passport' : isWht ? `${partyNoun} ID` : `${partyNoun} TIN`,
          value: r => r.partyTin ?? '',                                                           width: 18 },
        { header: `${partyNoun} (KH)`, value: r => r.partyNameKhmer ?? '',                        width: 28 },
        { header: `${partyNoun} (EN)`, value: r => r.partyName ?? '',                             width: 28 },
        ...middle,
        { header: 'Description',     value: r => r.description ?? '',                             width: 30 },
        { header: 'In the file',     value: r => (r.included ? 'Yes' : 'No'),                     width: 12 },
        { header: 'GDT requires',    value: r => r.missingRequiredText ?? '',                     width: 46 },
        { header: 'Note',            value: r => r.exclusionReason ?? r.reviewNote ?? '',         width: 60 },
      ],
    });
  };

  /* -------------------------------- render -------------------------------- */

  const title = sheet.title;
  const subtitle = sheet.subtitle;

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <PageHeading title={title} description={subtitle} />
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="h-9"
            onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" className="h-9"
            onClick={exportRows} disabled={!visibleRows.length}>
            <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Worksheet
          </Button>
          {/* Hidden, not disabled, when the period has nothing to file:
              an action that could only ever produce an empty sheet is
              not an action. */}
          {decl && (decl.includedCount ?? 0) > 0 && (
          <Button variant="outline" size="sm" className="h-9"
            onClick={() => void downloadGdtFile()} disabled={downloading}>
            <Download className="h-4 w-4 mr-1.5" />
            {downloading ? 'Building…' : 'GDT file'}
          </Button>
          )}
          {canGenerate && (
            <Button size="sm" className="h-9" onClick={() => void generate()} disabled={generating}>
              <Play className="h-4 w-4 mr-1.5" />
              {generating ? 'Generating…' : decl ? 'Regenerate' : 'Generate'}
            </Button>
          )}
        </div>
      </div>

      {loading && !decl ? (
        <StatCardsSkeleton cards={4} className="stat-strip stat-cols-4" />
      ) : (
        <div className="stat-strip stat-cols-4">
          <StatCard
            label={isSalary ? 'Payslips in the period'
                 : isWht ? 'Expenses in the period'
                 : `${docNoun}s in the period`}
            icon={FileText} tone="purple"
            value={totals.source.toLocaleString('en-US')}
            hint={`${totals.included} in the file · ${totals.excluded} left out`} />
          <StatCard label="Missing a required column" icon={AlertTriangle}
            tone={totals.errors > 0 ? 'red' : 'green'}
            value={totals.errors.toLocaleString('en-US')}
            hint={totals.errors > 0 ? 'Blocks filing' : 'Ready to file'} />
          <StatCard
            label={isSalary ? 'Salaries declared' : isWht ? 'Payments' : 'Taxable supplies'}
            icon={Receipt} tone="blue"
            value={khrShort(totals.taxable)} />
          {/* The salary sheet has no tax column at all: GDT computes
              the salary tax itself from the pay and the dependants, so
              a figure here would be an answer to a question the sheet
              never asks. The count of people is what a payroll officer
              checks instead. */}
          {isSalary ? (
            <StatCard label="Employees in the file" icon={Landmark} tone="amber"
              value={totals.included.toLocaleString('en-US')}
              hint="GDT computes the tax from the pay and the dependants" />
          ) : (
            <StatCard
              label={isWht ? 'Tax withheld' : isPurchase ? 'Input VAT' : 'Output VAT'}
              icon={Landmark} tone="amber"
              value={khrShort(totals.tax)} />
          )}
        </div>
      )}

      {/* The flagged rows are the only thing standing between a
          generated report and a filed one, so they get said plainly
          rather than hidden behind a filter nobody opens. */}
      {decl && flaggedCount > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
          <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-900">
            {flaggedCount === 1
              ? '1 row cannot fill a column the GDT sheet marks mandatory. It still counts toward the totals — leaving it out would understate the tax — '
              : `${flaggedCount} rows cannot fill a column the GDT sheet marks mandatory. They still count toward the totals — leaving them out would understate the tax — `}
            but the journal cannot be filed until the underlying{' '}
            {sheet.fix} are fixed.
            {' '}
            <button type="button" className="underline font-medium"
              onClick={() => setRowFilter('flagged')}>
              Show them
            </button>
          </p>
        </div>
      )}

      <Card>
        {/* The list card carries its own filters, the way Items and
            Fixed Assets do: one horizontally-scrolling row in the card
            header, search pushed to the right with ml-auto, a ghost
            Clear that appears only once something is filtered. A list
            then reads the same whichever module it is in
            ([[feedback-filter-row-uxpattern]]). */}
        <CardHeader className="block space-y-0">
          <FilterStrip>
            <Label className="text-xs text-gray-500 shrink-0" htmlFor="efiling-period">Period</Label>
            {/* w-48, not w-40: at 160px the native month field's own
                calendar button is pushed onto the border and reads as
                clipped. September is the longest month name, so the box
                is sized for that one. */}
            <Input id="efiling-period" type="month" className="h-9 w-48 shrink-0" value={period}
              onChange={e => setPeriod(e.target.value)} />
            <FilterSelect value={rowFilter} aria-label="Row filter"
              onChange={v => setRowFilter(v as RowFilter)} options={ROW_FILTERS} />
            {/* One rate for the whole file. The GDT sheet reports in
                riel while most documents here are booked in dollars, so
                without this the month converts at a dozen different
                rates and nobody can say what the file is at. Editable
                because a tax officer may require a particular one. */}
            <Label className="text-xs text-gray-500 shrink-0" htmlFor="efiling-rate">Rate ៛/$</Label>
            <Input id="efiling-rate" type="number" inputMode="decimal" min="0" step="1"
              className="h-9 w-28 shrink-0" value={rateInput} placeholder="4100"
              onChange={e => setRateInput(e.target.value)} />
            {/* Period and rate are what the file IS, not a filter, so
                Clear leaves them alone and resets only the two things
                that hide rows. */}
            {(rowFilter !== 'all' || !!search) && (
              <Button size="sm" variant="ghost" className="h-9 shrink-0"
                onClick={() => { setRowFilter('all'); setSearch(''); }}>
                Clear
              </Button>
            )}
            <div className="relative ml-auto shrink-0">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input id="efiling-search" className="h-9 w-64 pl-8 pr-8"
                placeholder={sheet.search}
                value={search} onChange={e => setSearch(e.target.value)} />
              {search && (
                <button type="button" aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  onClick={() => setSearch('')}>
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </FilterStrip>

          {/* The version's own state, on its own line. It is a sentence
              about what exists, not a control, and crowding it into the
              filter row pushed the search box off the end. */}
          {decl && (
            <div className="flex flex-wrap items-center gap-2 pt-3 mt-3 border-t">
              <Badge className={STATUS_TONE[decl.status] ?? 'bg-slate-100 text-slate-700'}>
                {STATUS_LABEL[decl.status] ?? decl.status}
              </Badge>
              <Badge variant="outline" className="font-mono">v{decl.version}</Badge>
              {decl.generatedAt && (
                <span className="text-xs text-gray-500">
                  generated {formatDate(decl.generatedAt)}
                  {decl.generatedByName ? ` by ${decl.generatedByName}` : ''}
                </span>
              )}
              {decl.filedAt && (
                <span className="text-xs text-green-700">
                  filed {formatDate(decl.filedAt)}
                </span>
              )}
              {decl.exchangeRate != null && (
                <span className="text-xs text-gray-500">
                  at ៛{Number(decl.exchangeRate).toLocaleString('en-US')}
                  {decl.exchangeRateSource === 'manual' ? ' (entered)' : ' (company rate)'}
                </span>
              )}
              {ratePending && (
                <span className="text-xs text-amber-700">
                  new rate — regenerate to apply
                </span>
              )}
              {decl.status === 'generated' && canFile && (
                <Button size="sm" variant="outline" className="h-8 ml-auto"
                  onClick={() => setFileOpen(true)}>
                  <CheckCircle2 className="h-4 w-4 mr-1.5" /> Mark as filed
                </Button>
              )}
            </div>
          )}
        </CardHeader>
        <CardContent className="pt-0">
          {/* The nine GDT columns do not fit a narrow window, and
              squeezing them turns every amount into a wrapped stack.
              The box scrolls instead — .list-table is overflow:auto. */}
          <ListTable tableClassName="min-w-[1092px]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[48px] text-right">No</TableHead>
                <TableHead className="w-[100px]">{isSalary ? 'Paid' : 'Date'}</TableHead>
                <TableHead className="w-[150px]">{isSalary ? 'Employee no' : `${docNoun} no`}</TableHead>
                {/* Party type is a property of the party, so it rides in
                    the party cell rather than costing a column of its
                    own — the figure that matters has to stay on screen. */}
                <TableHead className="min-w-[200px]">{partyNoun}</TableHead>
                {/* The rest of the row is this sheet's own. The rate
                    column shows what each row was converted at; a riel
                    document shows nothing, because nothing was
                    multiplied and a number there would say otherwise. */}
                {trailing.map(c => (
                  <TableHead key={c.key} className={`${c.w}${c.right ? ' text-right' : ''}`}>
                    {c.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableBodySkeletonRows rows={6} columns={colCount} />
              ) : error ? (
                <ListError message={error} onRetry={() => void load()} colSpan={colCount} />
              ) : !decl ? (
                <ListEmpty noun={`${period} journal rows`} colSpan={colCount}>
                  <p className="text-sm text-gray-500 mt-1">
                    {canGenerate
                      ? `Generate reads every ${sheet.source} in ${period} and builds the sheet. Nothing is sent anywhere.`
                      : `Nobody has generated the ${period} journal yet.`}
                  </p>
                </ListEmpty>
              ) : visibleRows.length === 0 ? (
                <ListEmpty noun="rows" filtered={rowFilter !== 'all' || search.trim() !== ''} colSpan={colCount}>
                  {rowFilter === 'all' && !search.trim() && (
                    <p className="text-sm text-gray-500 mt-1">
                      {`No ${sheet.source}s in ${period}.`}
                    </p>
                  )}
                </ListEmpty>
              ) : pagination.paginatedItems.map(r => (
                <TableRow key={r.id} className={r.included ? '' : 'opacity-60'}>
                  <TableCell className="text-right text-sm text-gray-500">
                    {r.rowNo ?? '—'}
                  </TableCell>
                  <TableCell className="text-sm">
                    {r.sourceDocumentDate ? formatDate(r.sourceDocumentDate) : '—'}
                  </TableCell>
                  <TableCell className="text-sm font-mono">
                    {r.sourceDocumentNo ?? '—'}
                    {!r.included && (
                      <div className="font-sans text-[11px] text-gray-500 leading-tight mt-0.5 truncate"
                        title={r.exclusionReason ?? ''}>
                        {r.exclusionReason}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm max-w-[280px]">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{r.partyName ?? '—'}</span>
                      {/* The digits are not one legend. On the sales and
                          purchase sheets 2 is a non-taxable person; on
                          the withholding sheet column E's 2 is a legal
                          person — the opposite kind of counterparty — and
                          on the salary sheet it is a non-resident. Three
                          maps, picked by the sheet. */}
                      {r.partyTypeCode ? (
                        <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600"
                          title={partyTypeLabels[r.partyTypeCode] ?? ''}>
                          <span className="font-mono">{r.partyTypeCode}</span>{' '}
                          {partyTypeLabels[r.partyTypeCode] ?? ''}
                        </span>
                      ) : null}
                      {r.included && r.missingRequired && (
                        <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0" />
                      )}
                    </div>
                    {r.partyNameKhmer && (
                      <div className="text-[11px] text-gray-500 leading-tight truncate">
                        {r.partyNameKhmer}
                      </div>
                    )}
                    {/* The columns the GDT template marks * that this row
                        cannot fill. Named, not merely counted: "Buyer tax
                        ID" tells someone what to go and fix; "needs
                        attention" does not. */}
                    {r.included && r.missingRequired && (
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        <span className="text-[11px] text-red-700 font-medium">
                          GDT requires
                        </span>
                        {api.missingColumns(r).map(letter => (
                          <span key={letter}
                            className="rounded bg-red-50 border border-red-200 px-1.5 py-0.5 text-[11px] text-red-700"
                            title={`Column ${letter} of the GDT sheet is mandatory`}>
                            {api.gdtColumnLabel(letter, category)}
                          </span>
                        ))}
                      </div>
                    )}
                    {/* One line while scanning the whole journal, in full
                        once the reader has filtered down to the rows that
                        need fixing. The title carries it either way. */}
                    {r.included && r.reviewNote && (
                      <div
                        className={`text-[11px] text-amber-700 leading-tight mt-0.5 ${
                          rowFilter === 'flagged'
                            // TableCell is whitespace-nowrap, so the full
                            // note has to be told to wrap or it runs out
                            // under the next column.
                            ? 'whitespace-normal break-words'
                            : 'truncate'
                        }`}
                        title={r.reviewNote}
                      >
                        {r.reviewNote}
                      </div>
                    )}
                  </TableCell>
                  {trailing.map(c => (
                    <TableCell key={c.key}
                      className={`text-sm${c.right ? ' text-right' : ''}${
                        c.key === 'vat' || c.key === 'withheld' || c.key === 'salary'
                          ? ' font-medium' : ''}`}>
                      {cellFor(r, c.key)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </ListTable>
          {pagination.totalPages > 1 && (
            <Pagination
              currentPage={pagination.currentPage}
              totalPages={pagination.totalPages}
              onPageChange={pagination.goToPage}
              startIndex={pagination.startIndex}
              endIndex={pagination.endIndex}
              totalItems={visibleRows.length}
            />
          )}
        </CardContent>
      </Card>

      {/* Earlier versions, when there are any. A filed report is never
          rewritten, so this is the evidence trail for the period. */}
      {versions.length > 1 && (
        <Card>
          <CardContent className="pt-6 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
              <History className="h-4 w-4" /> Versions of {period}
            </div>
            <div className="divide-y rounded-md border">
              {versions.map(v => (
                <div key={v.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <Badge variant="outline" className="font-mono shrink-0">v{v.version}</Badge>
                  <Badge className={`${STATUS_TONE[v.status] ?? 'bg-slate-100 text-slate-700'} shrink-0`}>
                    {STATUS_LABEL[v.status] ?? v.status}
                  </Badge>
                  <span className="text-gray-600">
                    {v.includedCount ?? 0} rows · {khrShort(v.taxTotal)} VAT
                  </span>
                  <span className="ml-auto text-xs text-gray-500">
                    {v.filedAt ? `filed ${formatDate(v.filedAt)}`
                      : v.generatedAt ? `generated ${formatDate(v.generatedAt)}` : ''}
                  </span>
                  {v.current && <Badge variant="outline" className="shrink-0">Current</Badge>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Marking filed is a statement about the outside world, never a
          side effect of generating — the spec is explicit about it. */}
      <Dialog open={fileOpen} onOpenChange={setFileOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record this journal as filed</DialogTitle>
            <DialogDescription>
              Only after it has actually been submitted to GDT. This does not send anything —
              it records that you did.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="gdt-ref" className="text-xs">GDT reference number</Label>
            <Input id="gdt-ref" value={gdtRef} onChange={e => setGdtRef(e.target.value)}
              placeholder="Optional — GDT's acknowledgement" maxLength={128} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFileOpen(false)} disabled={filing}>
              Cancel
            </Button>
            <Button onClick={() => void submitFiled()} disabled={filing}>
              {filing ? 'Saving…' : 'Record as filed'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default EFilingJournal;
