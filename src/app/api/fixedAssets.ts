import { apiJson, apiVoid } from './client';

/**
 * v-fixed-assets — the Fixed Assets module's client.
 *
 * Company property tracked one item at a time: a laptop, a van, a
 * building. Deliberately separate from stock items — an asset has an
 * identity, a holder and a book value, not a quantity.
 */

export type AssetStatus =
  | 'draft'
  | 'active'
  | 'under_maintenance'
  | 'fully_depreciated'
  | 'disposed'
  | 'written_off';

export type DepreciationMethod = 'straight_line' | 'none';
export type AssetSource = 'manual' | 'purchase' | 'opening';
export type AssetCondition = 'new' | 'good' | 'fair' | 'poor' | 'damaged';
export type DisposalType = 'sold' | 'written_off' | 'lost' | 'damaged' | 'donated' | 'other';
export type MaintenanceType = 'preventive' | 'repair' | 'inspection' | 'upgrade' | 'other';
export type MaintenanceStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

export interface PagedResponse<T> {
  content: T[];
  number: number;
  size: number;
  totalPages: number;
  totalElements: number;
}

/* ------------------------------ categories ----------------------------- */

export interface AssetCategory {
  id: string;
  categoryCode: string;
  categoryName: string;
  description?: string | null;
  defaultUsefulLifeMonths?: number | null;
  defaultDepreciationMethod: DepreciationMethod;
  defaultResidualValue?: number | null;
  assetAccountId?: string | null;
  accumulatedDepreciationAccountId?: string | null;
  depreciationExpenseAccountId?: string | null;
  active: boolean;
  /** Live assets classified here — why a delete may be refused. */
  assetCount: number;
  createdAt: string;
}

export interface AssetCategoryRequest {
  categoryCode: string;
  categoryName: string;
  description?: string | null;
  defaultUsefulLifeMonths?: number | null;
  defaultDepreciationMethod?: DepreciationMethod;
  defaultResidualValue?: number | null;
  active?: boolean;
}

export async function listCategories(activeOnly = false): Promise<AssetCategory[]> {
  return apiJson('/api/v1/asset-categories', { query: { activeOnly } });
}

export async function createCategory(req: AssetCategoryRequest): Promise<AssetCategory> {
  return apiJson('/api/v1/asset-categories', { method: 'POST', json: req });
}

export async function updateCategory(id: string, req: AssetCategoryRequest): Promise<AssetCategory> {
  return apiJson(`/api/v1/asset-categories/${id}`, { method: 'PUT', json: req });
}

export async function removeCategory(id: string): Promise<void> {
  return apiVoid(`/api/v1/asset-categories/${id}`, { method: 'DELETE' });
}

/* ------------------------------- register ------------------------------ */

export interface Asset {
  id: string;
  assetCode: string;
  assetName: string;
  categoryId: string;
  categoryName?: string | null;
  itemId?: string | null;
  itemName?: string | null;
  serialNumber?: string | null;
  description?: string | null;
  source: AssetSource;
  purchaseBillId?: string | null;
  purchaseBillNo?: string | null;
  purchaseBillItemId?: string | null;
  acquisitionDate: string;
  inServiceDate?: string | null;
  acquisitionCost: number;
  residualValue: number;
  usefulLifeMonths?: number | null;
  depreciationMethod: DepreciationMethod;
  currency: string;
  accumulatedDepreciation: number;
  /** cost − accumulated, computed server-side. */
  bookValue: number;
  status: AssetStatus;
  location?: string | null;
  notes?: string | null;
  currentEmployeeId?: string | null;
  currentEmployeeName?: string | null;
  currentDepartmentId?: string | null;
  currentDepartmentName?: string | null;
  currentAssignedDate?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetRequest {
  assetCode?: string | null;
  assetName: string;
  categoryId: string;
  itemId?: string | null;
  serialNumber?: string | null;
  description?: string | null;
  source?: AssetSource;
  acquisitionDate: string;
  inServiceDate?: string | null;
  acquisitionCost: number;
  residualValue?: number | null;
  usefulLifeMonths?: number | null;
  depreciationMethod?: DepreciationMethod;
  currency?: string | null;
  status?: 'draft' | 'active';
  location?: string | null;
  notes?: string | null;
}

export interface AssetTotals {
  assetCount: number;
  totalCost: number;
  totalAccumulatedDepreciation: number;
  totalBookValue: number;
}

export async function list(params: {
  status?: string; categoryId?: string; q?: string; page?: number; size?: number;
} = {}): Promise<PagedResponse<Asset>> {
  return apiJson('/api/v1/fixed-assets', {
    query: {
      status: params.status || undefined,
      categoryId: params.categoryId || undefined,
      q: params.q || undefined,
      page: params.page ?? 0,
      size: params.size ?? 50,
    },
  });
}

export async function totals(): Promise<AssetTotals> {
  return apiJson('/api/v1/fixed-assets/totals');
}

export async function nextCode(): Promise<{ assetCode: string }> {
  return apiJson('/api/v1/fixed-assets/next-code');
}

export async function get(id: string): Promise<Asset> {
  return apiJson(`/api/v1/fixed-assets/${id}`);
}

export async function create(req: AssetRequest): Promise<Asset> {
  return apiJson('/api/v1/fixed-assets', { method: 'POST', json: req });
}

export async function update(id: string, req: AssetRequest): Promise<Asset> {
  return apiJson(`/api/v1/fixed-assets/${id}`, { method: 'PUT', json: req });
}

export async function changeStatus(id: string, status: 'draft' | 'active' | 'under_maintenance'): Promise<Asset> {
  return apiJson(`/api/v1/fixed-assets/${id}/status`, { method: 'PATCH', json: { status } });
}

export async function remove(id: string): Promise<void> {
  return apiVoid(`/api/v1/fixed-assets/${id}`, { method: 'DELETE' });
}

/* ------------------------------ assignment ----------------------------- */

export interface Assignment {
  id: string;
  assetId: string;
  assetCode?: string | null;
  assetName?: string | null;
  employeeId?: string | null;
  employeeName?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  location?: string | null;
  assignedDate: string;
  returnedDate?: string | null;
  conditionOnAssignment?: AssetCondition | null;
  conditionOnReturn?: AssetCondition | null;
  notes?: string | null;
  open: boolean;
  createdAt: string;
}

export interface AssignmentRequest {
  employeeId?: string | null;
  departmentId?: string | null;
  location?: string | null;
  assignedDate: string;
  conditionOnAssignment?: AssetCondition | null;
  notes?: string | null;
  /** Condition the previous holder returned it in, on a transfer. */
  conditionOnReturn?: AssetCondition | null;
}

export async function assignments(assetId: string): Promise<Assignment[]> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/assignments`);
}

/** Assign, or transfer — the server closes whatever is open. */
export async function assign(assetId: string, req: AssignmentRequest): Promise<Assignment> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/assignments`, { method: 'POST', json: req });
}

export async function returnAsset(assetId: string, req: {
  returnedDate: string; conditionOnReturn?: AssetCondition | null; notes?: string | null;
}): Promise<Assignment> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/return`, { method: 'POST', json: req });
}

/* ----------------------------- depreciation ---------------------------- */

export interface Depreciation {
  id: string;
  assetId: string;
  assetCode?: string | null;
  assetName?: string | null;
  period: string;
  depreciationDate: string;
  openingBookValue: number;
  depreciationAmount: number;
  accumulatedDepreciation: number;
  closingBookValue: number;
  journalEntryId?: string | null;
  status: 'posted' | 'reversed' | 'reversal';
  reversesId?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface ScheduleRow {
  period: string;
  openingBookValue: number;
  depreciationAmount: number;
  accumulatedDepreciation: number;
  closingBookValue: number;
  posted: boolean;
}

export interface RunSkip {
  assetId: string;
  assetCode: string;
  assetName: string;
  reason: string;
}

export interface RunResult {
  period: string;
  posted: number;
  skipped: number;
  totalAmount: number;
  entries: Depreciation[];
  skips: RunSkip[];
}

export async function depreciationForAsset(assetId: string): Promise<Depreciation[]> {
  return apiJson(`/api/v1/asset-depreciation/asset/${assetId}`);
}

export async function schedule(assetId: string): Promise<ScheduleRow[]> {
  return apiJson(`/api/v1/asset-depreciation/asset/${assetId}/schedule`);
}

export async function depreciationForPeriod(period: string): Promise<Depreciation[]> {
  return apiJson(`/api/v1/asset-depreciation/period/${period}`);
}

/** Post a period. Safe to re-run: posted assets are skipped, not doubled. */
export async function runDepreciation(period: string, assetId?: string): Promise<RunResult> {
  return apiJson('/api/v1/asset-depreciation/run', {
    method: 'POST',
    json: { period, assetId: assetId ?? null },
  });
}

export async function reverseDepreciation(id: string, reason?: string): Promise<Depreciation> {
  return apiJson(`/api/v1/asset-depreciation/${id}/reverse`, {
    method: 'POST',
    json: { reason: reason ?? null },
  });
}

/* ------------------------------- disposal ------------------------------ */

export interface Disposal {
  id: string;
  assetId: string;
  assetCode?: string | null;
  assetName?: string | null;
  disposalDate: string;
  disposalType: DisposalType;
  saleAmount: number;
  acquisitionCostAtDisposal: number;
  accumulatedDepreciationAtDisposal: number;
  bookValueAtDisposal: number;
  /** Positive = gain, negative = loss. */
  disposalGainLoss: number;
  disposalReason?: string | null;
  buyer?: string | null;
  journalEntryId?: string | null;
  status: 'posted' | 'reversed';
  createdAt: string;
}

export interface DisposalRequest {
  disposalDate: string;
  disposalType: DisposalType;
  saleAmount?: number | null;
  disposalReason?: string | null;
  buyer?: string | null;
}

export async function disposals(assetId: string): Promise<Disposal[]> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/disposals`);
}

export async function dispose(assetId: string, req: DisposalRequest): Promise<Disposal> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/dispose`, { method: 'POST', json: req });
}

export async function reverseDisposal(disposalId: string): Promise<Disposal> {
  return apiJson(`/api/v1/fixed-assets/disposals/${disposalId}/reverse`, { method: 'POST' });
}

export async function disposalReport(from?: string, to?: string): Promise<Disposal[]> {
  return apiJson('/api/v1/fixed-assets/reports/disposals', {
    query: { from: from || undefined, to: to || undefined },
  });
}

/* ------------------------------ maintenance ---------------------------- */

export interface Maintenance {
  id: string;
  assetId: string;
  assetCode?: string | null;
  assetName?: string | null;
  maintenanceDate: string;
  maintenanceType: MaintenanceType;
  description?: string | null;
  serviceProvider?: string | null;
  maintenanceCost: number;
  currency: string;
  nextMaintenanceDate?: string | null;
  status: MaintenanceStatus;
  notes?: string | null;
  createdAt: string;
}

export interface MaintenanceRequest {
  maintenanceDate: string;
  maintenanceType?: MaintenanceType;
  description?: string | null;
  serviceProvider?: string | null;
  maintenanceCost?: number | null;
  currency?: string | null;
  nextMaintenanceDate?: string | null;
  status?: MaintenanceStatus;
  notes?: string | null;
}

export async function maintenanceFor(assetId: string): Promise<Maintenance[]> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/maintenance`);
}

export async function addMaintenance(assetId: string, req: MaintenanceRequest): Promise<Maintenance> {
  return apiJson(`/api/v1/fixed-assets/${assetId}/maintenance`, { method: 'POST', json: req });
}

export async function updateMaintenance(id: string, req: MaintenanceRequest): Promise<Maintenance> {
  return apiJson(`/api/v1/fixed-assets/maintenance/${id}`, { method: 'PUT', json: req });
}

export async function removeMaintenance(id: string): Promise<void> {
  return apiVoid(`/api/v1/fixed-assets/maintenance/${id}`, { method: 'DELETE' });
}

/* -------------------------------- reports ------------------------------ */

export interface CategorySummary {
  categoryId: string;
  categoryName?: string | null;
  assetCount: number;
  totalCost: number;
  totalAccumulatedDepreciation: number;
  totalBookValue: number;
}

export interface HolderSummary {
  holderId?: string | null;
  holderName?: string | null;
  assetCount: number;
  totalCost: number;
  totalBookValue: number;
  assets: Asset[];
}

export async function byCategory(): Promise<CategorySummary[]> {
  return apiJson('/api/v1/fixed-assets/reports/by-category');
}

export async function byHolder(groupBy: 'employee' | 'department' | 'location'): Promise<HolderSummary[]> {
  return apiJson('/api/v1/fixed-assets/reports/by-holder', { query: { groupBy } });
}

/* -------------------------- purchase integration ----------------------- */

export interface BillLine {
  billItemId: string;
  name: string;
  description?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  destination: 'inventory' | 'fixed_asset' | 'expense';
  assetId?: string | null;
  assetCode?: string | null;
}

export interface BillCapitalisation {
  billId: string;
  billNo: string;
  lines: BillLine[];
}

export interface CapitaliseRequest {
  billItemId: string;
  categoryId: string;
  count?: number | null;
  assetName?: string | null;
  inServiceDate?: string | null;
  usefulLifeMonths?: number | null;
  residualValue?: number | null;
  depreciationMethod?: DepreciationMethod;
  location?: string | null;
}

export async function fromBill(billId: string): Promise<BillCapitalisation> {
  return apiJson(`/api/v1/fixed-assets/from-bill/${billId}`);
}

export async function capitalise(req: CapitaliseRequest): Promise<Asset[]> {
  return apiJson('/api/v1/fixed-assets/capitalise', { method: 'POST', json: req });
}

/* -------------------------------- labels ------------------------------- */

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  draft:             'Draft',
  active:            'In service',
  under_maintenance: 'In maintenance',
  fully_depreciated: 'Fully depreciated',
  disposed:          'Disposed',
  written_off:       'Written off',
};

export const DISPOSAL_TYPE_LABELS: Record<DisposalType, string> = {
  sold:        'Sold',
  written_off: 'Written off',
  lost:        'Lost',
  damaged:     'Damaged',
  donated:     'Donated',
  other:       'Other',
};

export const MAINTENANCE_TYPE_LABELS: Record<MaintenanceType, string> = {
  preventive: 'Preventive',
  repair:     'Repair',
  inspection: 'Inspection',
  upgrade:    'Upgrade',
  other:      'Other',
};

export const CONDITION_LABELS: Record<AssetCondition, string> = {
  new:     'New',
  good:    'Good',
  fair:    'Fair',
  poor:    'Poor',
  damaged: 'Damaged',
};
