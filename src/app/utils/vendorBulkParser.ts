/**
 * Vendor bulk-upload parser + template writer.
 *
 * Purchase-side twin of {@code customerBulkParser.ts}. Vendors have a
 * slimmer shape — no email / CID column — and since V467 the same
 * business rule as customers: a {@code business} row picks a Business
 * Type, and only a {@code taxable} one must carry a TIN (see
 * VendorService.validate). A representative is no longer required.
 * Bulk rows are never reported to GDT on arrival — {@code efiling}
 * stays off, so none of the annex fields are asked for here.
 */
import { loadXlsx } from './xlsxLoader';
import type {
  Vendor, VendorRequest, VendorType, VendorBusinessType,
} from '../api/vendors';

export interface ParsedVendorRow {
  rowNumber: number;
  data: VendorRequest;
  errors: string[];
  warnings: string[];
}

export interface ParsedVendorData {
  vendors: ParsedVendorRow[];
  errors: string[];
  totalVendors: number;
  validVendors: number;
}

const HEADERS = [
  'Type',           // A — individual | business (blank → individual)
  'Name',           // B — required
  'Phone',          // C
  'Address',        // D
  'Business Type',  // E — required for business vendors
  'TIN',            // F — required for taxable business vendors
  'Representative', // G — optional
  'Site',           // H — optional business website
] as const;

const ALLOWED_TYPES: ReadonlySet<string> =
  new Set<VendorType>(['individual', 'business']);

/** 'non_taxable' is accepted so a sheet exported before V467 still
 *  loads; the form no longer offers it. */
const ALLOWED_BIZ_TYPES: ReadonlySet<string> =
  new Set<VendorBusinessType>(['non_taxable', 'taxable', 'oversee']);

function readString(v: unknown): string {
  if (v == null) return '';
  return String(v).trim();
}

/* -------------------------------------------------------------------------
 * Parse + validate
 * ------------------------------------------------------------------------- */

export function parseVendorsExcel(
  file: File,
  existingVendors: Vendor[] = [],
): Promise<ParsedVendorData> {
  return loadXlsx().then(XLSX => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const workbook = XLSX.read(e.target?.result, { type: 'binary' });
        const sheetName = workbook.SheetNames.find(n => n.toLowerCase() === 'vendors')
          ?? workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) {
          resolve({ vendors: [], errors: ['No sheet found in workbook.'], totalVendors: 0, validVendors: 0 });
          return;
        }
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' }) as Record<string, unknown>[];
        resolve(buildVendors(rows, existingVendors));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsBinaryString(file);
  }));
}

function buildVendors(
  rows: Record<string, unknown>[],
  existing: Vendor[],
): ParsedVendorData {
  const out: ParsedVendorRow[] = [];
  const existingNames = new Set(existing.map(v => v.name.toLowerCase().trim()).filter(Boolean));
  const existingTins  = new Set(existing.map(v => (v.tin ?? '').trim()).filter(Boolean));

  rows.forEach((row, idx) => {
    const excelRow = idx + 2;
    const isBlank = HEADERS.every(h => readString(row[h]) === '');
    if (isBlank) return;
    out.push(parseRow(row, excelRow, existingNames, existingTins));
  });

  // Within-file dedup — same policy as the Customer parser: repeat
  // Names are warnings (branches are legitimate); repeat TINs are
  // hard errors (a TIN can only belong to one legal entity).
  const seenName = new Map<string, number>();
  const seenTin  = new Map<string, number>();
  for (const rec of out) {
    const nameKey = rec.data.name.toLowerCase().trim();
    if (nameKey) {
      if (seenName.has(nameKey)) {
        rec.warnings.push(`Duplicate Name — same as row ${seenName.get(nameKey)} in this file.`);
      } else {
        seenName.set(nameKey, rec.rowNumber);
      }
    }
    const tin = (rec.data.tin ?? '').trim();
    if (tin) {
      if (seenTin.has(tin)) {
        rec.errors.push(`Duplicate TIN "${tin}" — also used by row ${seenTin.get(tin)} in this file.`);
      } else {
        seenTin.set(tin, rec.rowNumber);
      }
    }
  }

  const validVendors = out.filter(r => r.errors.length === 0).length;
  return { vendors: out, errors: [], totalVendors: out.length, validVendors };
}

function parseRow(
  row: Record<string, unknown>,
  excelRow: number,
  existingNames: Set<string>,
  existingTins: Set<string>,
): ParsedVendorRow {
  const rawType = readString(row['Type']).toLowerCase();
  const type: VendorType = (rawType as VendorType) || 'individual';
  const name = readString(row['Name']);
  const phone = readString(row['Phone']);
  const address = readString(row['Address']);
  const bizRaw = readString(row['Business Type']).toLowerCase();
  const tin = readString(row['TIN']);
  const representative = readString(row['Representative']);
  const site = readString(row['Site']);

  const rec: ParsedVendorRow = {
    rowNumber: excelRow,
    data: {
      type,
      name,
      phone: phone || undefined,
      address: address || undefined,
      businessType: type === 'business' && bizRaw
        ? (bizRaw as VendorBusinessType)
        : undefined,
      tin: tin || undefined,
      representative: representative || undefined,
      site: site || undefined,
    },
    errors: [],
    warnings: [],
  };

  if (!name) rec.errors.push('Name is required.');
  if (rawType && !ALLOWED_TYPES.has(rawType)) {
    rec.errors.push(`Type "${row['Type']}" is not one of individual / business.`);
  }
  if (type === 'business') {
    if (!bizRaw) {
      rec.errors.push('Business Type is required for business vendors (taxable / oversee).');
    } else if (!ALLOWED_BIZ_TYPES.has(bizRaw)) {
      rec.errors.push(`Business Type "${row['Business Type']}" is not one of taxable / oversee.`);
    }
    if (bizRaw === 'taxable' && !tin) {
      rec.errors.push('TIN is required for Taxable business vendors.');
    }
  }

  if (name && existingNames.has(name.toLowerCase().trim())) {
    rec.warnings.push(`Name "${name}" already exists in the roster.`);
  }
  if (tin && existingTins.has(tin.trim())) {
    rec.errors.push(`TIN "${tin}" already exists on another vendor.`);
  }

  return rec;
}

/* -------------------------------------------------------------------------
 * Template writer
 * ------------------------------------------------------------------------- */

export function downloadVendorTemplate(): void {
  void loadXlsx().then(XLSX => {
    const wb = XLSX.utils.book_new();

    const sample: (string | number)[][] = [
      ['individual', 'Sok Panha',                '+855-12-000-111', 'Phnom Penh',              '',        '',                '',                ''],
      ['business',   'Global Supplies Co., Ltd', '+855-23-000-222', 'Toul Kork, Phnom Penh',   'taxable', 'V0001-000000001', 'Mr. Vireak Chan', 'https://globalsupplies.kh'],
      ['business',   'Peripheral Depot',         '+855-23-000-333', 'Chamkarmon, Phnom Penh',  'oversee', 'SG-99887766',     'Ms. Sophea Kim',  ''],
    ];

    const ws = XLSX.utils.aoa_to_sheet([HEADERS as unknown as string[], ...sample]);
    ws['!cols'] = HEADERS.map((h) => ({ wch: Math.max(h.length + 2, 16) }));
    XLSX.utils.book_append_sheet(wb, ws, 'Vendors');

    const guide: (string | number)[][] = [
      ['Field',          'Rule'],
      ['Type',           'individual (default when blank) or business.'],
      ['Name',           'Required. Free text.'],
      ['Phone',          'Optional.'],
      ['Address',        'Optional. Free text.'],
      ['Business Type',  'Required for business vendors: taxable (registered for VAT) or oversee (company outside Cambodia).'],
      ['TIN',            'Required for Taxable business vendors. For an Overseas one, put its foreign tax ID here.'],
      ['Representative', 'Optional. Name of the contact person.'],
      ['Site',           'Optional. Business website URL.'],
      ['', ''],
      ['Duplicates',     'A repeat Name is a warning only (some tenants list branches separately). A repeat TIN blocks the row — TINs are meant to be unique per tenant.'],
    ];
    const gws = XLSX.utils.aoa_to_sheet(guide);
    gws['!cols'] = [{ wch: 18 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(wb, gws, 'Guide');

    XLSX.writeFile(wb, 'Vendors-Template.xlsx');
  });
}

export function toVendorRequest(rec: ParsedVendorRow): VendorRequest {
  return { ...rec.data };
}
