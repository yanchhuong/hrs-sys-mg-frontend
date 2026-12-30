import { apiFetch, apiJson, ApiError } from './client';

/**
 * Cambodia GDT E-Filing (v-efiling-journals, v-efiling-wht-salary).
 *
 * Four monthly sheets. Sales and purchase are annexes of the VAT
 * return and share its obligation code; withholding and salary are
 * returns of their own, filed on their own deadlines, which is why
 * the server picks the obligation from the category rather than
 * assuming one.
 */
export type JournalCategory =
  | 'sales_journal' | 'purchase_journal' | 'withholding_journal' | 'salary_journal';

/** True for the two sheets whose rows are documents with a
 *  counterparty and a VAT treatment. The other two are shaped
 *  differently enough that the screen renders different columns. */
export function isVatJournal(category: JournalCategory): boolean {
  return category === 'sales_journal' || category === 'purchase_journal';
}

/** Where a declaration is in its life. Only these five are reachable
 *  from the journals; the rest of the column's CHECK belongs to the
 *  agency workflow. */
export type DeclarationStatus =
  | 'draft' | 'generated' | 'filed' | 'amended'
  | 'prepared' | 'reviewed' | 'approved' | 'submitted' | 'accepted' | 'rejected';

export interface Declaration {
  id: string;
  obligationCode: string;
  category: JournalCategory | string;
  /** GDT month key, YYYY-MM. */
  period: string;
  status: DeclarationStatus;
  version: number;
  /** False once a later version supersedes this one. */
  current: boolean;
  /** The version this one amends, if any. */
  amendsId?: string | null;
  generatedAt?: string | null;
  filedAt?: string | null;
  /** Reconciliation tallies, frozen at generation time so a list page
   *  never recounts and a filed report's numbers never move. */
  sourceCount?: number | null;
  includedCount?: number | null;
  excludedCount?: number | null;
  /** Included rows that still need attention; blocks filing. */
  errorCount?: number | null;
  taxableTotal?: number | null;
  taxTotal?: number | null;
  currency?: string | null;

  /** Riel per USD this journal was generated at. Null on journals
   *  generated before v-efiling-rate, which used per-document rates. */
  exchangeRate?: number | string | null;
  /** 'current' (the company's configured rate) or 'manual' (entered
   *  by the filer, typically a rate a tax officer asked for). */
  exchangeRateSource?: string | null;
  /** GDT's acknowledgement reference, once the filer has one. */
  gdtReferenceNo?: string | null;
  generatedById?: string | null;
  filedById?: string | null;
  /** Filled by the shared audit-name advice: who pressed Generate. */
  generatedByName?: string | null;
  filedByName?: string | null;
}

export interface JournalRow {
  id: string;
  /** Line in the generated sheet. Null on an excluded row. */
  rowNo?: number | null;
  sourceModule: string;
  sourceDocumentId?: string | null;
  sourceDocumentNo?: string | null;
  sourceDocumentDate?: string | null;
  partyId?: string | null;
  partyName?: string | null;
  partyNameKhmer?: string | null;
  partyTin?: string | null;
  /** GDT party type: 1 taxable, 2 non-taxable, 3 overseas. */
  partyTypeCode?: string | null;
  /** GDT supply type. The sales and purchase legends are NOT the same
   *  set — purchases have 4, sales have 7 and 8. */
  supplyTypeCode?: string | null;
  /** Which sheet this row belongs to. */
  taxCategory?: string | null;
  /** WITHHOLDING column H — the 11–30 transaction legend. */
  whtTypeCode?: string | null;
  /** WITHHOLDING column D — 1 resident, 2 non-resident. Taken from the
   *  withholding rule itself, so it cannot contradict column H. */
  whtResidencyCode?: string | null;
  /** SALARY columns P, Q and R, lifted out of the stored snapshot. */
  position?: string | null;
  spouse?: string | null;
  children?: number | null;
  currency?: string | null;
  exchangeRate?: number | null;
  taxableAmount?: number | null;
  nonTaxableAmount?: number | null;
  taxRate?: number | null;
  taxAmount?: number | null;
  /** Whole riel — what the GDT sheet actually carries. */
  convertedTaxable?: number | null;
  convertedNonTaxable?: number | null;
  convertedTax?: number | null;
  description?: string | null;
  /** False = not a reportable transaction; out of the file AND the totals. */
  included: boolean;
  exclusionReason?: string | null;
  /** Advice about an INCLUDED row: an optional column left empty, a
   *  supply type that had to fall back, a discount applied after tax.
   *  Worth reading; does NOT on its own block a filing. */
  reviewNote?: string | null;
  /** The columns the GDT template marks * that this row cannot fill,
   *  as letters in sheet order ("D,E"). This is what blocks filing.
   *  The row still counts toward the totals — dropping a real
   *  transaction would understate the tax. */
  missingRequired?: string | null;
  /** The same thing as a sentence, built server-side. */
  missingRequiredText?: string | null;
}

export const CATEGORY_LABELS: Record<JournalCategory, string> = {
  sales_journal: 'Sales journal',
  purchase_journal: 'Purchase journal',
  withholding_journal: 'Withholding journal',
  salary_journal: 'Salary journal',
};

/** GDT party type legend, from the workbooks' shared NOTED sheet.
 *  Sales and purchase only — the withholding sheet's column E uses the
 *  digits 1 and 2 for something else entirely. */
export const PARTY_TYPE_LABELS: Record<string, string> = {
  '1': 'Taxable person',
  '2': 'Non-taxable person',
  '3': 'Overseas company',
};

/** WITHHOLDING column E (ប្រភេទអ្នកជាប់ពន្ធ). A different legend from
 *  PARTY_TYPE_LABELS that happens to share its digits — the reason
 *  they are two constants rather than one. */
export const PAYEE_TYPE_LABELS: Record<string, string> = {
  '1': 'Natural person',
  '2': 'Legal person',
};

/** WITHHOLDING column D (ប្រភេទពន្ធកាត់ទុក), and SALARY column O. */
export const RESIDENCY_LABELS: Record<string, string> = {
  '1': 'Resident',
  '2': 'Non-resident',
};

/** WITHHOLDING column H (ប្រភេទប្រតិបត្តិការកាត់ទុក), the NOTED legend
 *  in full. V459 seeded the same twenty codes with their rates; this is
 *  only how they read on screen. */
export const WHT_TYPE_LABELS: Record<string, string> = {
  '11': 'Services 15%',
  '12': 'Interest 15%',
  '13': 'Interest 6%',
  '14': 'Interest 4%',
  '15': 'Rent — natural person 10%',
  '16': 'Rent — legal person 10%',
  '17': 'Non-resident dividend 14%',
  '18': 'Non-resident interest 14%',
  '19': 'Non-resident royalty / rent 14%',
  '20': 'Non-resident management / technical 14%',
  '21': 'DTA management / technical 10%',
  '22': 'DTA interest 0%',
  '23': 'DTA interest 10%',
  '24': 'DTA royalty / rent 10%',
  '25': 'DTA dividend 10%',
  '26': 'Prakas 525 non-resident interest 5%',
  '27': 'Prakas 525 non-resident interest 10%',
  '28': 'Prakas 525 interest 5%',
  '29': 'Prakas 525 interest 10%',
  '30': 'Non-resident other services 14%',
};

/** Sales supply legend (Sales_*.xlsx NOTED). There is no code 4. */
export const SALE_SUPPLY_LABELS: Record<string, string> = {
  '1': 'VAT 10%',
  '2': 'VAT 0%',
  '3': 'Not subject to VAT',
  '5': 'VAT borne by the State 10%',
  '6': 'VAT 10% and not subject',
  '7': 'VAT 10% and VAT 0%',
  '8': 'VAT withheld by the Treasury',
};

/** Purchase supply legend. Code 4 has no equivalent on the sales side. */
export const PURCHASE_SUPPLY_LABELS: Record<string, string> = {
  '1': 'VAT 10%',
  '2': 'VAT 0%',
  '3': 'Not subject to VAT',
  '4': 'Input credit not allowed',
  '5': 'VAT borne by the State 10%',
  '6': 'VAT 10% and not subject',
};

export function supplyLabels(category: JournalCategory): Record<string, string> {
  return category === 'purchase_journal' ? PURCHASE_SUPPLY_LABELS : SALE_SUPPLY_LABELS;
}

export async function list(): Promise<Declaration[]> {
  return apiJson('/api/v1/efiling/declarations');
}

/** Every version of one journal, newest first. */
export async function history(category: JournalCategory, period: string): Promise<Declaration[]> {
  return apiJson('/api/v1/efiling/declarations/history', { query: { category, period } });
}

export async function get(id: string): Promise<Declaration> {
  return apiJson(`/api/v1/efiling/declarations/${id}`);
}

export async function rows(id: string): Promise<JournalRow[]> {
  return apiJson(`/api/v1/efiling/declarations/${id}/rows`);
}

/**
 * Generates or regenerates one journal.
 *
 * `exchangeRate` is optional. Left out, the server keeps the rate the
 * journal already ran at (or takes the company's configured one), so
 * pressing Generate twice never moves the figures by itself. Sent, it is
 * the filer's deliberate choice — what "the tax officer wants 4,050"
 * looks like.
 */
export async function generate(
  category: JournalCategory, period: string, exchangeRate?: number | null,
): Promise<Declaration> {
  return apiJson('/api/v1/efiling/journals/generate', {
    method: 'POST',
    json: exchangeRate != null ? { category, period, exchangeRate } : { category, period },
  });
}

export interface SuggestedRate {
  rate: number | string | null;
  source: string | null;
}

/** What the rate box prefills with before anything has been generated. */
export async function suggestedRate(
  category: JournalCategory, period: string,
): Promise<SuggestedRate> {
  return apiJson('/api/v1/efiling/journals/suggested-rate', { query: { category, period } });
}

export async function markFiled(
  id: string, body: { gdtReferenceNo?: string; notes?: string } = {},
): Promise<Declaration> {
  return apiJson(`/api/v1/efiling/declarations/${id}/filed`, { method: 'POST', json: body });
}


/**
 * Downloads the official GDT workbook for a declaration.
 *
 * <p>The server builds it from the stored snapshot rows into the real
 * GDT template and records the export, so this is a POST even though
 * nothing about the declaration changes. The filename comes back on
 * Content-Disposition, which the server exposes to fetch explicitly;
 * if a proxy strips it, we fall back to a name built the same way.
 */
export async function downloadExcel(d: Declaration): Promise<void> {
  const path = `/api/v1/efiling/declarations/${d.id}/export`;
  const res = await apiFetch(path, { method: 'POST' });
  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.message) message = body.message;
    } catch { /* a non-JSON error body tells us nothing useful */ }
    throw new ApiError(message, res.status, path);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFrom(res.headers.get('content-disposition'))
    ?? `${JOURNAL_FILE_STEM[d.category as JournalCategory] ?? 'Sales'}-journal-${d.period}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Deferred so Safari finishes the download before the blob URL dies.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Matches the server's own naming in GdtExcelExportService, and is
 *  only a fallback: the download normally takes its name from the
 *  response's content-disposition. */
export const JOURNAL_FILE_STEM: Record<JournalCategory, string> = {
  sales_journal: 'Sales',
  purchase_journal: 'Purchase',
  withholding_journal: 'Withholding',
  salary_journal: 'Salary',
};

function fileNameFrom(header: string | null): string | null {
  if (!header) return null;
  const m = /filename="?([^";]+)"?/i.exec(header);
  return m ? m[1] : null;
}


/**
 * What this system calls each GDT column that carries an asterisk in
 * the official template. The server decides which are missing; this is
 * only how they are named on screen.
 *
 * Columns F (Khmer name) and G (Latin name) are deliberately absent —
 * the template does not mark them, so a missing name is worth saying
 * and never worth blocking a filing over.
 */
export function gdtColumnLabel(letter: string, category: JournalCategory): string {
  if (category === 'withholding_journal') {
    return ({
      A: 'Line number',
      B: 'Receipt date',
      C: 'Receipt number',
      D: 'Withholding type',
      E: 'Payee type',
      F: 'Payee identifier',
      H: 'Transaction type',
      I: 'Amount paid',
    } as Record<string, string>)[letter] ?? letter;
  }
  if (category === 'salary_journal') {
    return ({
      A: 'Line number',
      // B, C and D are one question, and the chip names the
      // question: GDT wants a national ID, a TID or a passport
      // number, not all three. Mirrors GdtRequiredColumns.SALARY_LABELS.
      B: 'National ID or passport number',
      C: 'TID (tax identification number)',
      D: 'Passport number',
      E: 'Surname (Khmer)',
      F: 'Given name (Khmer)',
      G: 'Surname (Latin)',
      H: 'Given name (Latin)',
      I: 'Sex',
      J: 'Nationality',
      K: 'Ethnicity',
      L: 'Date of birth',
      O: 'Employee type',
      P: 'Position',
      Q: 'Spouse',
      R: 'Dependent children',
      S: 'Salary',
    } as Record<string, string>)[letter] ?? letter;
  }
  const party = category === 'purchase_journal' ? 'Supplier' : 'Buyer';
  const doc = category === 'purchase_journal' ? 'Bill' : 'Invoice';
  const labels: Record<string, string> = {
    A: 'Line number',
    B: `${doc} date`,
    C: `${doc} number`,
    D: `${party} type`,
    E: `${party} tax ID`,
    H: 'Supply type',
    I: 'Taxable total',
  };
  return labels[letter] ?? letter;
}

/** "D,E" → ['D','E'] */
export function missingColumns(row: JournalRow): string[] {
  return (row.missingRequired ?? '').split(',').map(x => x.trim()).filter(Boolean);
}
