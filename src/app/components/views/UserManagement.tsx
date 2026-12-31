import { memo, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { mockUsers, mockEmployees, mockDepartments } from '../../data/mockData';
import { Employee, User, UserRole } from '../../types/hrms';
import * as usersApi from '../../api/users';
import * as employeesApi from '../../api/employees';
import * as departmentsApi from '../../api/departments';
import * as rolesApi from '../../api/roles';
import { USE_MOCKS, ModuleDisabledError } from '../../api/client';
import { makeDeptName } from '../../utils/deptName';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button, PlainButton } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Checkbox } from '../ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { usePagination } from '../../hooks/usePagination';
import { Pagination } from '../common/Pagination';
import { StatCard } from '../common/StatCard';
import { StatCardsSkeleton, TableBodySkeletonRows } from '../common/LoadingSkeletons';
import { ListEmpty, ListError } from '../common/ListStates';
import { statusBadgeClass } from '../../utils/statusTones';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from '../ui/select';

import {
  ListTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { EmployeeCell } from '../common/EmployeeCell';
import { EmployeeAvatar } from '../common/EmployeeAvatar';
import { selfPhotoKey, userPhotoKey } from '../../api/profileImageCache';
import {
  Popover, PopoverContent, PopoverTrigger,
} from '../ui/popover';
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '../ui/command';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import {
  Users, UserPlus, Edit, Trash2, Shield, UserCheck, UserX, Key, Lock,
  Save, AlertTriangle, ChevronsUpDown, Check, Info, Mail, KeyRound, RotateCcw, Link2, Link2Off, Search,
} from 'lucide-react';
// v-user-invites — invite links and the Telegram sign-in column.
import * as invitesApi from '../../api/invites';
import { InvitePanel, type InviteSubject } from '../users/InvitePanel';
import { TelegramIcon, TELEGRAM_BLUE } from '../auth/TelegramIcon';
import { Textarea } from '../ui/textarea';
import { toast } from 'sonner';
import * as hrBotApi from '../../api/hrTelegramBots';
import { HrTelegramLinkCell } from '../common/HrTelegramLinkCell';
import { useI18n } from '../../i18n/I18nContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { useConfirm } from '../../context/ConfirmContext';

/** Radix Select can't hold "" — sentinel for "no department". */
const NO_DEPT = '__none__';

// ---------------------------------------------------------------------------
// Role + permission model
// ---------------------------------------------------------------------------
// Two axes share the role_permissions table:
//   Menu Access — V/C/U/D, what the role can DO on a module.
//   Data Access — O/M/A,   what RECORDS the role can see.
type MenuAction  = 'view' | 'create' | 'update' | 'delete';
type ScopeAction = 'scope_owner' | 'scope_member' | 'scope_all';
type Action      = MenuAction | ScopeAction;
const MENU_ACTIONS:  MenuAction[]  = ['view', 'create', 'update', 'delete'];
const SCOPE_ACTIONS: ScopeAction[] = ['scope_owner', 'scope_member', 'scope_all'];
const ACTIONS: Action[] = [...MENU_ACTIONS, ...SCOPE_ACTIONS];
const ACTION_LABELS: Record<Action, string> = {
  view: 'View',
  create: 'Create',
  update: 'Update',
  delete: 'Delete',
  scope_owner:  'Data — Owner (own records)',
  scope_member: 'Data — Member (direct reports)',
  scope_all:    'Data — All (tenant-wide)',
};
const ACTION_SHORT: Record<Action, string> = {
  view: 'V',
  create: 'C',
  update: 'U',
  delete: 'D',
  scope_owner:  'O',
  scope_member: 'M',
  scope_all:    'A',
};

interface ModuleDef {
  key: string;
  label: string;
  description: string;
  /** Optional parent module key. When set, this row renders indented
   *  under its parent in the Permission Matrix so admins can see at
   *  a glance which rows are sub-menus (e.g. Attendance Report is a
   *  sub-tab of Reports). Cascading behaviour is intentionally NOT
   *  applied — independent permission per sub-module is the point. */
  parent?: string;
  /** Section divider — renders as a labelled separator spanning all
   *  role columns instead of a per-action checkbox row. Used for the
   *  sidebar groups (Time Tracking, Payroll Management, Settings)
   *  that organize children but aren't real permission gates
   *  themselves. */
  header?: boolean;
  /** When set, the row is informational — it represents a sidebar
   *  item whose visibility is gated by ANOTHER module's permission
   *  (e.g. Sale Ledger / Purchase Ledger / Profit & Loss inherit
   *  from invoice/bill). Renders with a "Inherits from X" hint
   *  instead of checkbox columns, so the matrix is a complete map
   *  of the sidebar without introducing redundant permission rows. */
  inheritsFromLabel?: string;
  /** The sidebar items this one checkbox row opens, named. Use it
   *  when a single permission gates several menu leaves (E-Filing's
   *  five journals): the alternative was one informational row per
   *  leaf, which repeated the module's own name on every line and
   *  made a one-permission module look like six. Names only — the
   *  row they hang off is the thing being granted. */
  covers?: readonly string[];
}
// Matrix order mirrors the sidebar (nav.ts NAV_GROUPS + NAV_LEAVES)
// so admins reading rows top-to-bottom see the same shape they see
// in the navigation. Header rows (`header: true`) are the sidebar
// group labels — Time Tracking / Payroll Management / Settings —
// and don't carry their own permissions (no backend gate). Reports
// is a real permission module so it keeps its checkbox row + indents
// its sub-tabs underneath, same as the other parents.
const MODULES: ModuleDef[] = [
  { key: 'dashboard',         label: 'Dashboard',         description: 'Home overview and widgets' },
  { key: 'employees',         label: 'Employee',         description: 'Employee master data' },
  { key: 'employee_records',  label: 'Employee Records',  description: 'Accident, club, promotion, welfare and ceremony records. Update rights also see accident medical details.', parent: 'employees' },
  { key: 'announcements',     label: 'Announcements',     description: 'Company-wide bulletins published to Telegram + dashboard' },

  { key: 'time-tracking',     label: 'Time Tracking',     description: '',                                                            header: true },
  { key: 'attendance',        label: 'Attendance',        description: 'Daily and monthly attendance',                                parent: 'time-tracking' },
  { key: 'overtime',          label: 'Overtime',          description: 'OT requests and approvals',                                   parent: 'time-tracking' },
  { key: 'all-leave',         label: 'All Leave',         description: 'Leave requests (Annual / Sick / Special / Maternity)',       parent: 'time-tracking' },
  { key: 'exception',         label: 'Exception',         description: 'Long-term opt-outs and day exceptions',                      parent: 'time-tracking' },

  { key: 'payroll-mgmt',      label: 'Payroll Management', description: '',                                                           header: true },
  { key: 'payroll',           label: 'Payroll',           description: 'Admin: all batches & payslips. Manager / Employee: own payslip only.', parent: 'payroll-mgmt' },
  { key: 'benefit-calculator',label: 'Benefit Calculator', description: 'Severance / NSSF / FdC simulators',                          parent: 'payroll-mgmt' },
  { key: 'increase',          label: 'Increase',          description: 'Salary increases and bonuses',                                parent: 'payroll-mgmt' },
  { key: 'deduction',         label: 'Deduction',         description: 'Salary deductions',                                           parent: 'payroll-mgmt' },

  { key: 'sales',             label: 'Sale',              description: '',                                                            header: true },
  { key: 'customer',          label: 'Customers',         description: 'Individual + business customers (TIN, representative, site)', parent: 'sales' },
  { key: 'quotation',         label: 'Quotation',         description: 'Sale quotes sent to customers (convert to Invoice)',          parent: 'sales' },
  { key: 'invoice',           label: 'Invoice',           description: 'Commercial / Tax invoices + Credit / Debit notes',            parent: 'sales' },
  { key: 'pos',               label: 'POS',               description: 'Counter checkout — orders, queue, draft, checkout',           parent: 'sales' },
  { key: 'order_queue',       label: 'Order Queue',       description: 'Kitchen queue — Update = Start, Progress, Ready, Served',       parent: 'sales' },
  { key: 'voucher',           label: 'Voucher',           description: 'Free-of-charge giveaways (charity, donation, sponsorship)',   parent: 'sales' },
  { key: 'commission',        label: 'Commission',        description: 'Per-seller commission plans + accrued report + settlement payouts', parent: 'sales' },
  { key: 'invoice_template',  label: 'Templates',         description: 'Custom invoice / receipt layouts — set one as default per doc type', parent: 'sales' },
  // v-consignment-move (V309) — Consignment lives under Sale next
  // to Commission (mental model: "money owed because of what we
  // sold"). Was originally seeded under Stock; nav.ts + matrix
  // moved together 2026-08-07.
  { key: 'consignment',       label: 'Consignment',       description: 'Supplier-owned goods you hold + sell + settle (V308)',        parent: 'sales' },
  // Payment intentionally NOT a matrix row — it has no sidebar leaf
  // (the Pay button lives inside Invoice). The backend's
  // {@code @perm.allow('payment', ...)} gate is still real; admin /
  // manager role seeds carry payment grants and custom roles
  // inherit them via RoleService.copyFromBaseRole, so the matrix
  // doesn't need to expose a separate toggle.

  { key: 'receivables-group', label: 'Receivables',       description: '',                                                            header: true },
  // v-receivables-order — row order mirrors the sidebar leaves
  // (Plans → Booking → Property → Collections). See nav.ts +
  // AppLauncher for the two other surfaces that share this order.
  // v-payment-schedule-retirement: `payment_schedule` module retired.
  // The standalone Schedules page duplicated the Payment Plan detail
  // dialog, so the sidebar leaf, apps tile, and this matrix row all
  // went away together. BE side purged the module_assignments row +
  // any lingering role_permissions grants via V258.
  // V253 retired `payment_transaction` — recorded receipts are an
  // internal concept inside a plan; anyone who can update the plan
  // can log a payment against it. See BE V253 migration for the
  // matching module_assignments / role_permissions cleanup.
  { key: 'payment_plan',        label: 'Payment Plans',      description: 'Installment / rental / loan / tuition — one plan holds many expected payments', parent: 'receivables-group' },
  // v-booking-mvp (V288) — one-time purchase against the Property
  // catalogue. Own module key so a role can be granted "sell a
  // ticket" without also being able to create long-running plans.
  { key: 'booking',             label: 'Booking',            description: 'One-time purchase against the Property catalogue — buy a ticket, book a room, reserve a seat. Draft → Confirmed → Paid → Refunded.',  parent: 'receivables-group' },
  // v-property-move (V287) — Property is the picker catalogue behind
  // Payment Plans (houses, rooms, cars). Own module key so tenants
  // can grant "manage catalogue" without touching plan writes.
  { key: 'property',            label: 'Property',           description: 'Catalogue of subjects a plan / invoice can be written against — houses, rooms, cars, land, and their child options',  parent: 'receivables-group' },
  // v-collections-income — receipts ledger (plan payments + paid
  // bookings). Description updated from the old "aging report" text
  // to match the redesigned Collections page.
  { key: 'payment_collection',  label: 'Collections',        description: 'Unified income ledger — every cash receipt across Payment Plan payments + paid Bookings, filtered by date + type', parent: 'receivables-group' },

  // v-marketing-loyalty-app — Customer Marketing. Loyalty opens the
  // group; Promotion and Segments join it next, each with its own key
  // so a role can be given the rewards programme without the rest.
  { key: 'marketing-group',   label: 'Customer Marketing', description: '',                                                           header: true },
  { key: 'loyalty',           label: 'Loyalty',            description: 'Point, stamp and birthday reward programmes. Update = edit a programme or run the point-expiry sweep', parent: 'marketing-group' },
  { key: 'promotion',         label: 'Promotion',          description: 'Discount campaigns and coupon codes applied at the till. Update = edit or switch one off; the discount comes straight off the margin', parent: 'marketing-group' },

  { key: 'expenses',          label: 'Purchases',         description: '',                                                            header: true },
  { key: 'vendor',            label: 'Vendors',           description: 'Individual + business vendors (TIN, representative, site)',  parent: 'expenses' },
  { key: 'bill',              label: 'Bill',              description: 'Vendor bills + Credit / Debit notes (Accounts Payable)',     parent: 'expenses' },
  // Row keyed on the internal `receipt` module key for continuity —
  // the user-facing label is Expense (renamed 2026-07-06).
  { key: 'receipt',           label: 'Expense',           description: 'Single-amount tax expenses (WHT) tied to a vendor',           parent: 'expenses' },

  // Stock is its own sidebar group (V150) with three leaves —
  // Items is the catalog (module key 'stock' for legacy reasons),
  // Movement is the append-only audit history, Adjustment is the
  // manual correction surface.
  { key: 'stock-group',       label: 'Stock',             description: '',                                                            header: true },
  { key: 'stock',             label: 'Items',             description: 'Sellable products / services catalog',                        parent: 'stock-group' },
  { key: 'movement',          label: 'Movement',          description: 'Append-only history of every IN / OUT / Adjustment',          parent: 'stock-group' },
  { key: 'adjustment',        label: 'Adjustment',        description: 'Manual stock corrections (damaged / lost / counting error)',  parent: 'stock-group' },
  // Stock Count (V410). The four menu actions mean something specific
  // here: Update = enter quantities + submit (counting staff), Create =
  // start a count AND approve it (posts the adjustments), so only
  // grant Create to roles trusted to move stock.
  { key: 'stock_count',       label: 'Stock Count',       description: 'Physical counts. Update = count & submit; Create = start & approve (posts adjustments)', parent: 'stock-group' },
  // v-fixed-assets — Fixed Assets is its own sidebar group with the
  // register, the category list and the depreciation ledger.
  // Delete on fixed_asset is the DISPOSAL gate, not
  // just row removal: disposing of company property is the one
  // irreversible act here. Depreciation is split off so posting to
  // the books stays an accounting permission.
  { key: 'assets-group',      label: 'Fixed Assets',      description: '',                                                            header: true },
  { key: 'fixed_asset',       label: 'Assets',      description: 'Assets, categories, assignment & transfer, maintenance. Delete = dispose of an asset',     parent: 'assets-group' },
  { key: 'asset_depreciation', label: 'Depreciation',     description: 'Post a monthly period to the books; Update = reverse a posted entry',                  parent: 'assets-group' },

  // Cash Flow group (V155 / V156). One leaf for now — Transactions
  // is the unified ledger; Cash Advance + Internal Transfer ship in
  // later phases per the ERP design doc.
  { key: 'cashflow-group',    label: 'Cash Flow',         description: '',                                                            header: true },
  { key: 'transaction',       label: 'Transactions',      description: 'Unified ledger of every cash movement (in + out)',            parent: 'cashflow-group' },
  { key: 'cashadvance',       label: 'Cash Advance',      description: 'Employee advances + expense receipts + settlement',            parent: 'cashflow-group' },

  // Healthcare Business Base (V181 / v-hospital-*). Patients =
  // Customer lens filtered to kind='patient' — shares the
  // 'encounter' module gate with the Encounters page, so its row
  // is a read-only inherit of Encounters (matches the sale-ledger
  // / purchase-ledger pattern).
  { key: 'healthcare-group',  label: 'Healthcare',        description: '',                                                                            header: true },
  { key: 'patients-visible',  label: 'Patients',          description: 'Patient roster (Customer lens with kind=patient)',                            parent: 'healthcare-group', inheritsFromLabel: 'Encounters' },
  { key: 'encounter',         label: 'Encounters',        description: 'Patient visits — record services rendered, then convert to a Medical Bill', parent: 'healthcare-group' },
  { key: 'appointment',       label: 'Appointments',      description: 'Scheduled patient bookings — pair with Encounters for the daily desk',       parent: 'healthcare-group' },

  // Education Business Base (V181 seed + v-course-schedule-model +
  // v-attendance-module). Students = Customer lens filtered to
  // kind='student' — shares 'enrollment' gate with Enrollments;
  // inherit-row is a UI hint that both are one permission.
  { key: 'education-group',   label: 'Education',         description: '',                                                                            header: true },
  { key: 'students-visible',  label: 'Students',          description: 'Student roster (Customer lens with kind=student)',                            parent: 'education-group', inheritsFromLabel: 'Enrollments' },
  { key: 'enrollment',        label: 'Enrollments',        description: 'Student ↔ Course Schedule link + tuition invoice conversion',                 parent: 'education-group' },
  { key: 'class-attendance',  label: 'Attendance',        description: 'Per-session student attendance grid — the teacher\'s daily workspace',       parent: 'education-group' },

  // Membership Business Base (V-library-membership). Rows mirror the
  // sidebar leaves 1:1 so operators reading the matrix top-to-bottom
  // see the same names they navigate:
  //   Members         → member gate
  //   Payment History → book gate (paired with the library-books nav
  //                     leaf which used to reuse the member gate;
  //                     switching to `book` gives Payment History
  //                     first-class toggleability on this row)
  //   Activity        → reading gate
  // Books catalog management (StockItem lens type=book, exposed only
  // via the inline "Add book" popup on Activity) shares the `book`
  // gate — a librarian who can see Payment History can also seed
  // titles for members to log against, which matches how the
  // operator uses the surface.
  { key: 'library-group',     label: 'Membership',        description: '',                                                                            header: true },
  { key: 'member',            label: 'Members',           description: 'Member roster (Customer lens with kind=member) — profile, type, effective / expiry', parent: 'library-group' },
  { key: 'book',              label: 'Payment History',   description: 'Membership invoices + receipts, and the book catalog behind the Activity picker', parent: 'library-group' },
  { key: 'reading',           label: 'Activity',          description: 'Member activities — reading, meeting, conference, other',                       parent: 'library-group' },

  // Approval — top-level sidebar leaf (nav.ts:175). V172/V173 seeded
  // the module + default role permissions; this row makes the matrix
  // reflect that so admins can tune per-role access without SQL.
  // "create" and "delete" are backend no-ops (chains are spawned by
  // the source doc — Quotation / Bill / etc — never by the inbox
  // itself), but the columns render for shape consistency.
  { key: 'approval',          label: 'Approval',          description: 'Unified approval inbox for Cash Advance / Quotation / Voucher / Bill / Receipt / Payroll chains' },

  // v-reports-header-only — the Reports row is a section header,
  // matching the sidebar's REPORTS group. Its children (Attendance
  // Report / Payroll Report / Compliance / Sale Ledger / Purchase
  // Ledger / Profit & Loss) each own their own permission key, so
  // there's nothing to independently toggle at the parent level.
  // Legacy `reports:view` grants still open the leaves via the
  // parent-cascade helper in ReportController.
  { key: 'reports',           label: 'Reports',           description: '', header: true },
  { key: 'attendance-report', label: 'Attendance Report', description: 'Per-employee hours + late + leave used',                      parent: 'reports' },
  { key: 'payroll-report',    label: 'Payroll Report',    description: 'Monthly payroll batches and earnings breakdown',              parent: 'reports' },
  { key: 'compliance',        label: 'Compliance',        description: 'NSSF / tax / labour-law compliance summary',                  parent: 'reports' },
  // v-report-leaves-first-class (V267) — each report leaf now owns its
  // permission key. Endpoints accept the specific key OR the parent
  // (invoice / bill), so a role can be granted the report without also
  // unlocking the raw Invoice / Bill pages. Legacy tenants get seeded
  // by the V267 backfill so nothing regresses on upgrade.
  { key: 'sale-ledger',       label: 'Sale Ledger',       description: 'Customer-side invoice ledger',                                parent: 'reports' },
  { key: 'purchase-ledger',   label: 'Purchase Ledger',   description: 'Vendor-side bill ledger',                                     parent: 'reports' },
  { key: 'profit-loss',       label: 'Profit & Loss',     description: 'Sale income minus Purchase expense',                          parent: 'reports' },
  // Asset Reports is a Reports leaf that runs on the Fixed Assets
  // gate — one permission, two places in the sidebar.
  { key: 'asset-reports',     label: 'Asset Reports',     description: 'Register, depreciation schedule and disposals, read from Fixed Assets', parent: 'reports', inheritsFromLabel: 'Assets' },

  // v-efiling-journals / v-efiling-wht-salary — Cambodia GDT filing.
  // ONE key covers all five sidebar leaves: they are five views of
  // the same documents, and a role that may generate a sales journal
  // has no reason to be barred from the purchase one.
  //
  // v-matrix-one-row-per-gate — ONE row, and the five screens named
  // on it. This was a group header + a gate row + five inherit rows,
  // which printed the word "E-Filing" seven times to describe one
  // checkbox: the header and the row carried the same name, and each
  // leaf repeated it again in its "Inherits from" badge. The matrix
  // is a list of permissions, not a second copy of the menu — so the
  // row says what it opens instead of being spelled out as rows that
  // can never be ticked. See `covers` on ModuleDef.
  //
  // Update is the mark-as-filed gate, which is a statement about the
  // outside world rather than an edit of the numbers. There is no
  // delete: a generated report is evidence of what was declared, and
  // superseding it is what amendment is for.
  { key: 'efiling',           label: 'E-Filing',          description: 'Generate the four GDT journals and the filing history. Update = record one as filed with GDT',
    covers: ['Sale', 'Purchase', 'Withholding', 'Salary', 'History'] },

  // Settings group — matrix rows mirror the sidebar leaves 1:1 so the
  // admin reading this section sees the same names they navigate to.
  // Attendance / Employee / Payroll settings share the `settings` gate
  // in nav.ts (each has an additional `requireAlso` on their domain
  // module); the inherit-row pattern keeps them visible in the matrix
  // as read-only siblings of General Settings rather than adding
  // three duplicate checkbox rows the operator can't independently
  // toggle. Matches the patients-visible / students-visible playbook.
  // Settings group — the matrix rows are exactly the sidebar leaves
  // from nav.ts (NAV_LEAVES ids 'settings' / 'attendance-settings' /
  // 'employee-settings' / 'user-management' / 'payroll-categories').
  // Telegram Bot dropped 2026 — no sidebar leaf remains, so a matrix
  // row for it would be dead configuration. The `telegram` module
  // gate itself still exists on the BE for the register-bot endpoints;
  // admin roles inherit it via HIDDEN_MODULES_FOR_ADMIN_SEED below.
  { key: 'settings-group',      label: 'Setting',           description: '',                                                            header: true },
  { key: 'settings',            label: 'General Settings',   description: 'System and policy settings',                                  parent: 'settings-group' },
  { key: 'attendance-settings', label: 'Attendance Settings',description: 'Punch clock / geofence / late-grace policy',                  parent: 'settings-group', inheritsFromLabel: 'General Settings' },
  { key: 'employee-settings',   label: 'Employee Settings',  description: 'Employee master-data defaults + onboarding fields',           parent: 'settings-group', inheritsFromLabel: 'General Settings' },
  { key: 'user-management',     label: 'User Management',    description: 'Users, roles, permissions',                                   parent: 'settings-group' },
  { key: 'payroll-categories',  label: 'Payroll Categories', description: 'Salary category catalog + monthly gross flags',               parent: 'settings-group', inheritsFromLabel: 'General Settings' },
];

/** Map an inherited row's key → the module key whose checkbox state
 *  it mirrors in the matrix. Profit & Loss visibility tracks Invoice
 *  (matches the gate in nav.ts); the inheritsFromLabel string
 *  ('Invoice + Bill') reminds the admin that Bill also matters for the
 *  expense column, even though the visibility row is Invoice. */
const INHERIT_PARENT_KEY: Record<string, string> = {
  // v-report-leaves-first-class (V267) — sale-ledger / purchase-ledger /
  // profit-loss are no longer inherit-only display rows; each owns
  // its permission key and is togglable in the matrix.
  // Business Base lenses that share a module with their sibling
  // page: Patients and Students each live under Customer with a
  // kind filter, so the same gate applies to both surfaces.
  'patients-visible': 'encounter',
  'students-visible': 'enrollment',
  // Settings sub-tabs — all three sidebar leaves (Attendance /
  // Employee / Payroll settings) route through the same `settings`
  // module gate in nav.ts. Displaying them as inherit rows lets the
  // matrix mirror the sidebar without inventing three phantom
  // module keys the BE wouldn't recognise.
  'attendance-settings': 'settings',
  'employee-settings':   'settings',
  'payroll-categories':  'settings',
  // Asset Reports is the Fixed Assets gate seen from the Reports
  // group; the five E-Filing leaves are one gate seen five times.
  'asset-reports':    'fixed_asset',
};

/** v-perm-settings-tabs — the business module each Settings sub-tab
 *  also needs, as nav.ts requireAlso says for the same sidebar leaves.
 *  Without it a shop with no attendance, employees or payroll saw these
 *  three rows in the matrix while its sidebar and the mobile Settings
 *  screen hid them. */
const INHERIT_REQUIRE_ALSO: Record<string, string[]> = {
  'attendance-settings': ['attendance'],
  'employee-settings':   ['employees'],
  'payroll-categories':  ['payroll'],
};

/** Rows whose permission key differs from the key the tenant's install
 *  catalog uses. V201 dropped `receipt` from module_assignments, so the
 *  Expense page is installed as `expenses` (see nav.ts) while the API
 *  still authorizes it with @perm.allow('receipt', …). Without this the
 *  Expense row never counted as installed and vanished from the matrix
 *  even though the sidebar showed the page. */
const INSTALL_KEY: Record<string, string> = {
  receipt: 'expenses',
};

/**
 * Backend modules the matrix doesn't surface but {@code @perm.allow} still
 * checks at the API level (Contracts is the canonical example — it was
 * removed from the visible matrix to keep the grid compact, but the
 * Contracts endpoints still gate on it). Custom roles created from the
 * Admin base seed full grants on these so they don't silently 403.
 */
const HIDDEN_MODULES_FOR_ADMIN_SEED = ['contracts', 'medical-service', 'telegram'] as const;

// Default permissions per role. The Permission Matrix UI calls this for
// every (module, role, action) combo so "Reset to Defaults" produces a
// stable baseline. Admin always returns true — they're the company
// owner and not configurable here.
//
// Data Access (O/M/A) is its own axis:
//   admin   → All
//   manager → Owner + Member (own + direct reports)
//   employee → Owner only
const defaultPermissionFor = (moduleKey: string, role: UserRole, action: Action): boolean => {
  // Data Access defaults first — they're orthogonal to the per-module
  // Menu Access table below.
  if (action === 'scope_owner' || action === 'scope_member' || action === 'scope_all') {
    if (role === 'admin')   return action === 'scope_all';
    if (role === 'manager') return action === 'scope_owner' || action === 'scope_member';
    return action === 'scope_owner';
  }

  if (role === 'admin') return true;

  // Sub-modules inherit the default of their parent — Attendance
  // Report defaults to whatever Reports defaults to, Benefit
  // Calculator defaults to Payroll's defaults, etc. Skip when the
  // parent is a header (Time Tracking, Payroll Mgmt, Settings) —
  // those exist only for visual grouping and have no real defaults
  // of their own; the child should fall through to its own switch
  // case below instead of inheriting deny.
  const parentKey = MODULES.find(m => m.key === moduleKey)?.parent;
  if (parentKey) {
    const parentDef = MODULES.find(m => m.key === parentKey);
    if (parentDef && !parentDef.header) {
      return defaultPermissionFor(parentKey, role, action);
    }
  }

  // Per-module Menu Access defaults. Anything not listed → no grant
  // (Dashboard, Employees, Deduction, Increase, Reports, Contracts,
  // Settings, User Management — admin-only by default).
  if (role === 'manager') {
    switch (moduleKey) {
      case 'attendance': return action === 'view';
      case 'all-leave':  return action === 'view' || action === 'create' || action === 'update';
      case 'exception':  return true;                     // V / C / U / D
      case 'overtime':   return true;                     // V / C / U / D
      case 'payroll':    return action === 'view';        // own payslip only
      // Approval — managers are approvers by default; they need to
      // see the inbox and decide (V173 seed). "create" and "delete"
      // are backend no-ops (chains are spawned by source docs).
      case 'approval':   return action === 'view' || action === 'update';
      // Healthcare (V181 / v-hospital-*) — Manager acts as front-
      // desk / attending doctor by default: full V/C/U on encounters
      // + appointments, view-only on the service catalog.
      case 'encounter':        return action === 'view' || action === 'create' || action === 'update';
      case 'appointment':      return action === 'view' || action === 'create' || action === 'update';
      case 'medical-service':  return action === 'view';
      // Education — Manager runs the school office: full V/C/U on
      // Enrollment (register + tuition) and Attendance.
      case 'enrollment':       return action === 'view' || action === 'create' || action === 'update';
      case 'class-attendance': return action === 'view' || action === 'create' || action === 'update';
      // Membership — Manager runs the membership desk: full V/C/U
      // on Members (register + renew), Payment History (view +
      // reconcile), and Activity. Matches the Encounters /
      // Enrollment shape.
      case 'member':           return action === 'view' || action === 'create' || action === 'update';
      case 'book':             return action === 'view' || action === 'create' || action === 'update';
      case 'reading':          return action === 'view' || action === 'create' || action === 'update';
      // Receivables — Manager can see everything but only Admin
      // creates / cancels / deletes plans by default. Matches V251
      // backend seed (manager -> view only on all four).
      case 'payment_plan':
      case 'payment_collection':
                            return action === 'view';
      // Property catalogue — Manager can browse the picker library
      // but only Admin creates / deletes properties (matches how
      // Payment Plans are gated).
      case 'property':      return action === 'view';
      // Booking — Manager can browse the register and create/mark
      // paid; delete stays admin-only (matches how Plans are gated).
      case 'booking':       return action === 'view' || action === 'create' || action === 'update';
      default:           return false;
    }
  }

  // Employee — file own leave / OT, view own payslip + attendance.
  switch (moduleKey) {
    case 'attendance': return action === 'view';
    case 'all-leave':  return action === 'view' || action === 'create';
    case 'exception':  return action === 'view' || action === 'create';
    case 'overtime':   return action === 'view' || action === 'create';
    case 'payroll':    return action === 'view';
    // Any employee can be picked as a manual-assign approver on
    // Cash Advance / Quotation / Voucher / Bill / Receipt — matches
    // V173 seed.
    case 'approval':   return action === 'view' || action === 'update';
    // Healthcare — Employees (nurses, techs) can start an encounter
    // and book appointments; view the service catalog. Closing /
    // converting to a bill stays with Manager+.
    case 'encounter':        return action === 'view' || action === 'create';
    case 'appointment':      return action === 'view' || action === 'create';
    case 'medical-service':  return action === 'view';
    // Education — Employees (teachers) view Enrollment and can
    // update Attendance for their own sessions. Enroll creation
    // stays with the office (Manager+).
    case 'enrollment':       return action === 'view';
    case 'class-attendance': return action === 'view' || action === 'update';
    // Membership — Employees (front-desk / librarian assistants)
    // can view members + start activities but not edit member
    // profiles or the book catalog. Renewal (which mints an
    // invoice) stays with Manager+ via the Members update grant.
    case 'member':           return action === 'view';
    case 'reading':          return action === 'view' || action === 'create';
    case 'book':             return action === 'view';
    default:           return false;
  }
};

type PermissionMatrix = Record<string, Record<string, Record<Action, boolean>>>;
const buildDefaultMatrix = (): PermissionMatrix => {
  const m: PermissionMatrix = {};
  for (const mod of MODULES) {
    // Header rows are visual-only — they don't carry permission state.
    if (mod.header) continue;
    m[mod.key] = {};
    for (const role of ['admin', 'manager', 'employee'] as UserRole[]) {
      m[mod.key][role] = {} as Record<Action, boolean>;
      for (const action of ACTIONS) {
        m[mod.key][role][action] = defaultPermissionFor(mod.key, role, action);
      }
    }
  }
  return m;
};

interface RoleDef {
  key: string;
  name: string;
  description: string;
  icon: typeof Shield;
  badgeClass: string;
  iconColor: string;
  builtIn: boolean;
}
const BUILT_IN_ROLES: RoleDef[] = [
  { key: 'admin', name: 'Administrator', description: 'Full system access including settings, users, payroll generation, and compliance actions.', icon: Shield, badgeClass: 'bg-red-100 text-red-800', iconColor: 'text-red-600', builtIn: true },
  { key: 'manager', name: 'Manager', description: 'Approves exceptions and OT, views their team, runs reports, and processes payroll.', icon: UserCheck, badgeClass: 'bg-blue-100 text-blue-800', iconColor: 'text-blue-600', builtIn: true },
  { key: 'employee', name: 'Employee', description: 'Submits their own exceptions and OT requests, views personal payroll and attendance.', icon: Users, badgeClass: 'bg-gray-100 text-gray-800', iconColor: 'text-gray-600', builtIn: true },
];

const CUSTOM_PALETTE = [
  { badgeClass: 'bg-purple-100 text-purple-800', iconColor: 'text-purple-600' },
  { badgeClass: 'bg-amber-100 text-amber-800', iconColor: 'text-amber-600' },
  { badgeClass: 'bg-teal-100 text-teal-800', iconColor: 'text-teal-600' },
  { badgeClass: 'bg-pink-100 text-pink-800', iconColor: 'text-pink-600' },
  { badgeClass: 'bg-indigo-100 text-indigo-800', iconColor: 'text-indigo-600' },
];

const slugifyRoleKey = (name: string, existing: string[]) => {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'role';
  let key = `custom-${base}`;
  let i = 2;
  while (existing.includes(key)) {
    key = `custom-${base}-${i++}`;
  }
  return key;
};

// ---------------------------------------------------------------------------
// Adapters (live-mode → mock UI shape)
// ---------------------------------------------------------------------------
// Mirrors Employees.tsx: user-facing `id` holds the human empNo; backend UUID
// is kept on `apiId` and used only for mutating API calls.
function adaptApiEmployee(e: employeesApi.Employee): Employee {
  return {
    id: e.empNo,
    apiId: e.id,
    name: e.name,
    khmerName: e.khmerName ?? undefined,
    email: e.email,
    position: e.position,
    department: e.departmentId ?? '-',
    joinDate: e.joinDate,
    status: (e.status === 'active' ? 'active' : 'inactive') as Employee['status'],
    contactNumber: e.contactNumber ?? '',
    baseSalary: e.baseSalary,
    managerId: e.managerId ?? undefined,
    profileImage: e.profileImage ?? undefined,
    gender: (e.gender === 'male' || e.gender === 'female') ? e.gender : undefined,
    dateOfBirth: e.dateOfBirth ?? undefined,
    placeOfBirth: e.placeOfBirth ?? undefined,
    currentAddress: e.currentAddress ?? undefined,
    nffNo: e.nffNo ?? undefined,
    tid: e.tid ?? undefined,
    contractExpireDate: e.contractExpireDate ?? undefined,
  };
}

// Backend User → mock User shape. `password` and `permissions` aren't part of
// the backend DTO — keep placeholders so legacy UI continues to type-check.
function adaptApiUser(u: usersApi.User): User {
  return {
    id: u.id,
    email: u.email,
    password: '',
    role: u.role as User['role'],
    employeeId: u.employeeId ?? '',
    departmentId: u.departmentId ?? undefined,
    isActive: u.isActive,
    lastLogin: u.lastLogin ?? undefined,
    createdAt: u.createdAt ?? new Date().toISOString(),
    name: u.name ?? undefined,
    username: u.username ?? undefined,
    profileImage: u.profileImage ?? null,
    signInStatus: u.status ?? (u.isActive ? 'active' : 'inactive'),
    inviteStatus: u.inviteStatus ?? null,
    inviteExpiresAt: u.inviteExpiresAt ?? null,
    telegramLinked: !!u.telegramLinked,
    telegramUsername: u.telegramUsername ?? null,
    activatedVia: u.activatedVia ?? null,
  };
}

/**
 * V388 — the user's profile photo, else their initial. Linked to an
 * employee it is the employee's photo; otherwise the user's own. Keys
 * match useMyProfileImage for the signed-in user, so an upload in Your
 * Profile shows on their row at once.
 */
function UserAvatar({ user, employee, name }: { user: User; employee?: Employee; name: string }) {
  const { currentUser } = useAuth();
  const self = user.id === currentUser?.id;
  const key = user.employeeId ? user.employeeId : self ? selfPhotoKey(user.id) : userPhotoKey(user.id);
  const flag = self ? currentUser?.profileImage : user.employeeId ? employee?.profileImage : user.profileImage;
  return (
    <EmployeeAvatar
      employee={{ apiId: key, profileImage: flag ?? undefined, name }}
      className="h-8 w-8 rounded-md border border-gray-200 shrink-0"
      imageClassName="rounded-md"
      fallbackClassName="rounded-md bg-blue-50 text-blue-700 text-xs font-medium"
    />
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export function UserManagement() {
  const { t } = useI18n();
  const { formatDate, formatDateTime } = useDateFormat();
  const confirm = useConfirm();
  const { isModuleAvailable, isModuleEnabled, modulesLoaded, canView, canCreate, canDelete, currentUser } = useAuth();
  // /users (class-level) and /roles writes are hasRole('ADMIN') on the API,
  // even when another role is granted user-management:view.
  const isAdmin = currentUser?.role === 'admin';
  const [users, setUsers] = useState<User[]>(USE_MOCKS ? mockUsers : []);
  /* v-hr-bot-users — the HR Telegram bot is shared with system users:
   * each row can share a /start link and shows whether that user's chat
   * is connected (their own user link, else their employee's). Same
   * hr_telegram permissions as the Employees column. */
  const canViewHrTelegram = canView('hr_telegram');
  const [tgLinks, setTgLinks] = useState<hrBotApi.HrTelegramEmployee[]>([]);
  const loadTgLinks = async () => {
    if (!canViewHrTelegram) { setTgLinks([]); return; }
    try { setTgLinks(await hrBotApi.listLinkedEmployees()); }
    catch { setTgLinks([]); }
  };
  useEffect(() => { void loadTgLinks(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [canViewHrTelegram]);
  const tgLinkFor = (u: User) => tgLinks.find(l => l.userId === u.id)
    ?? (u.employeeId ? tgLinks.find(l => l.employeeId === u.employeeId) : undefined)
    ?? null;
  // One Telegram column: HR bot + sign-in together (v-telegram-one-connection).
  const tgCols = 10;
  // v-hr-bot-gate — Share also needs the company's HR bot to be set up
  // and on (there is no platform fallback for it); without one the link
  // would be refused. An unreadable status keeps Share as before.
  const [hrBotReady, setHrBotReady] = useState(true);
  useEffect(() => {
    let live = true;
    hrBotApi.myBotAvailable()
      .then(a => { if (live) setHrBotReady(a); })
      .catch(() => { /* unknown — keep Share */ });
    return () => { live = false; };
  }, []);

  const [employees, setEmployees] = useState<Employee[]>(USE_MOCKS ? mockEmployees : []);
  /** V-user-email-editable — pop-up dialog behind the popover's
   *  "Email reset link" action. Holds the user we're resetting plus
   *  the editable email address (pre-filled from the row). Setting
   *  to null closes the dialog. */
  const [emailResetDialog, setEmailResetDialog] = useState<
    { user: User; email: string; busy: boolean } | null
  >(null);
  const [deptList, setDeptList] = useState<departmentsApi.Department[]>([]);
  const [loading, setLoading] = useState<boolean>(!USE_MOCKS);
  const [usersError, setUsersError] = useState<string | null>(null);

  const deptName = makeDeptName(deptList, '');

  const loadUsers = async () => {
    if (USE_MOCKS) {
      setUsers([...mockUsers]);
      return;
    }
    try {
      // apiJson resolves to `undefined` when the module is disabled
      // for the tenant (403 + code='ModuleDisabled'). Default the
      // page to an empty array instead of crashing on `.data` —
      // happens transiently right after the admin uninstalls
      // user-management via the Apps launcher while still mounted
      // on this page.
      setUsersError(null);
      const res = await usersApi.list({ size: 200 });
      setUsers((res?.data ?? []).map(adaptApiUser));
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to load users');
    }
  };

  /* v-um-no-employees — employees and departments both sit behind the
   * employees module (TenantModuleGuard). A company without it (a POS-
   * or Sale-only tenant) still manages users here, so neither list is
   * an error: skip the call when the module is known to be off, and
   * read a "not installed" answer as "no list" when the flags were not
   * in yet. It used to show a red toast and log a warning on every open. */
  const employeesInstalled = isModuleAvailable('employees') && isModuleEnabled('employees');

  const loadEmployees = async () => {
    if (USE_MOCKS) {
      setEmployees([...mockEmployees]);
      return;
    }
    if (!employeesInstalled) { setEmployees([]); return; }
    try {
      const res = await employeesApi.list({ size: 500 });
      setEmployees((res?.content ?? []).map(adaptApiEmployee));
    } catch (err) {
      if (err instanceof ModuleDisabledError) { setEmployees([]); return; }
      toast.error(err instanceof Error ? err.message : 'Failed to load employees');
    }
  };

  const loadDepartments = async () => {
    if (USE_MOCKS) {
      setDeptList(mockDepartments.map(d => ({ id: d.id, name: d.name })));
      return;
    }
    if (!employeesInstalled) { setDeptList([]); return; }
    try {
      const list = await departmentsApi.list();
      setDeptList(list ?? []);
    } catch (err) {
      if (err instanceof ModuleDisabledError) { setDeptList([]); return; }
      console.warn('Failed to load departments', err);
    }
  };

  const [customRoles, setCustomRoles] = useState<RoleDef[]>([]);
  const [permissions, setPermissions] = useState<PermissionMatrix>(() => buildDefaultMatrix());
  // True while Save Changes is in flight — disables the button so a
  // double-click can't send two overlapping saves.
  const [savingPerms, setSavingPerms] = useState(false);
  const [roleDescriptions, setRoleDescriptions] = useState<Record<string, string>>(() =>
    Object.fromEntries(BUILT_IN_ROLES.map(r => [r.key, r.description]))
  );

  /** Permission Matrix is filtered down to the modules that are
   *  installed for the tenant (Super Admin enabled + admin hasn't
   *  uninstalled via the Apps launcher). Uninstalled rows drop out
   *  entirely so the grid only shows what's actually reachable —
   *  configuring a permission on a hidden module would just be dead
   *  config. Header rows whose children all disappeared are dropped
   *  too so we don't leave orphan section labels. */
  const visibleModules = useMemo(() => {
    const installed = (key: string) => isModuleAvailable(key) && isModuleEnabled(key);
    // First pass: keep all headers (we resolve them in pass two) +
    // installed leaves. Inherit-only rows (e.g. Sale Ledger inherits
    // from invoice) follow the parent module's installed state — they
    // don't appear as separate entries in the tenant catalog, so the
    // raw `installed(m.key)` lookup would always evict them.
    // Inherited-only rows (Sale Ledger, Profit & Loss, Patients,
    // Students…) used to render as disabled/greyed-out rows with a
    // "Inherits from X" pill — operators consistently read that as a
    // bug ("why are these checkboxes disabled?"). Since editing them
    // did nothing anyway (they mirror the parent module), drop them
    // from the matrix entirely. The parent row (Invoice / Bill /
    // Encounter / Enrollment) is where the admin makes the change.
    //
    // Settings sub-tabs (Attendance / Employee Settings, Payroll
    // Categories) are the exception: admins expect the matrix to
    // mirror the sidebar 1:1 there, so those inherit rows stay
    // visible even though editing them just mirrors General Settings.
    // If we ever ship more shared-gate sidebar leaves, add their key
    // here so they get the same allow-list treatment.
    const SHOW_INHERIT_ROWS = new Set<string>([
      'attendance-settings',
      'employee-settings',
      'payroll-categories',
      // Every other sidebar leaf that runs on a sibling's gate.
      // Hiding these made the matrix disagree with the menu —
      // Asset Reports, Patients and Students were all reachable from
      // the sidebar with no row to explain them. E-Filing's five
      // journals are named on the E-Filing row itself instead
      // (ModuleDef.covers), because they share its one permission.
      'patients-visible',
      'students-visible',
      'asset-reports',
    ]);
    const kept = MODULES.filter(m => {
      // Headers always survive pass 1 — pruned in pass 2 if orphaned.
      if (m.header) return true;
      // Inherit rows are display-only, so their own key isn't in the
      // installed catalog. Follow the parent's installed state
      // instead — if General Settings is on for this tenant, the
      // three Settings sub-tabs come along.
      if (m.inheritsFromLabel) {
        if (!SHOW_INHERIT_ROWS.has(m.key)) return false;
        const parentKey = INHERIT_PARENT_KEY[m.key];
        if (!parentKey || !installed(parentKey)) return false;
        return (INHERIT_REQUIRE_ALSO[m.key] ?? []).every(installed);
      }
      return installed(INSTALL_KEY[m.key] ?? m.key);
    });
    // Second pass: drop a header whose children all failed the install
    // filter. Matched on `parent`, not on "the next row that isn't a
    // header" — a top-level row such as Approval sits between two
    // groups, and position alone made it look like a child, which kept
    // an empty Membership header on screen.
    const result: ModuleDef[] = kept.filter(m =>
      !m.header || kept.some(c => c.parent === m.key));
    return result;
  }, [isModuleAvailable, isModuleEnabled]);

  /**
   * Load roles + their permission grids from the backend and merge into local
   * state. Custom roles (isBuiltin=false) become entries in `customRoles`.
   * Built-in roles only contribute their description and grid.
   */
  const loadRolesAndPermissions = async () => {
    if (USE_MOCKS) return;
    try {
      // Same module-disabled defensive: apiJson returns undefined when
      // the tenant has user-management uninstalled. Empty list = no
      // custom roles to render.
      const apiRoles = (await rolesApi.list()) ?? [];
      // Pull every grid in parallel; one failure shouldn't kill the others.
      const grids = await Promise.all(apiRoles.map(async r => {
        try { return [r.key, (await rolesApi.getPermissions(r.key)) ?? []] as const; }
        catch { return [r.key, [] as rolesApi.RolePermission[]] as const; }
      }));
      const gridMap = new Map(grids);

      // Custom roles → RoleDef list. Use the rotating colour palette so
      // each custom role gets a distinct icon tint.
      const customs: RoleDef[] = [];
      apiRoles.filter(r => !r.isBuiltin).forEach((r, i) => {
        const palette = CUSTOM_PALETTE[i % CUSTOM_PALETTE.length];
        customs.push({
          key: r.key,
          name: r.name,
          description: r.description ?? 'Custom role',
          icon: Key,
          badgeClass: palette.badgeClass,
          iconColor: palette.iconColor,
          builtIn: false,
        });
      });
      setCustomRoles(customs);

      // Merge grids into the permission matrix. Start from the default
      // built-in matrix so missing keys still resolve.
      setPermissions(() => {
        const next = buildDefaultMatrix();
        for (const r of apiRoles) {
          const grid = gridMap.get(r.key) ?? [];
          for (const mod of MODULES) {
            if (!next[mod.key]) next[mod.key] = {};
            if (!next[mod.key][r.key]) {
              next[mod.key][r.key] = {
                view: false, create: false, update: false, delete: false,
                scope_owner: false, scope_member: false, scope_all: false,
              };
            }
          }
          for (const p of grid) {
            const m = next[p.module];
            if (!m) continue;
            if (!m[r.key]) m[r.key] = {
              view: false, create: false, update: false, delete: false,
              scope_owner: false, scope_member: false, scope_all: false,
            };
            m[r.key][p.action as Action] = !!p.granted;
          }
        }
        return next;
      });

      // Description map covers built-in + custom roles.
      setRoleDescriptions(prev => {
        const next = { ...prev };
        apiRoles.forEach(r => { next[r.key] = r.description ?? next[r.key] ?? ''; });
        return next;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load roles');
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await Promise.all([loadUsers(), loadRolesAndPermissions()]);
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Employees + departments wait for the module list (v-um-no-employees):
  // a users-only company never has the employees module, and asking
  // before /me/modules answers sent two refused requests per open.
  useEffect(() => {
    if (!modulesLoaded) return;
    void loadEmployees();
    void loadDepartments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modulesLoaded, employeesInstalled]);

  // Memoized so this stays referentially stable across renders that
  // don't touch customRoles — ModuleRow (below) is memoized and reads
  // a filtered slice of this list, so a fresh array reference on
  // every render would defeat that memo on every permission toggle.
  const roles: RoleDef[] = useMemo(() => [...BUILT_IN_ROLES, ...customRoles], [customRoles]);
  const nonAdminRoles = useMemo(() => roles.filter(r => r.key !== 'admin'), [roles]);

  // Custom role dialog state
  const [customRoleDialogOpen, setCustomRoleDialogOpen] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDescription, setNewRoleDescription] = useState('');
  // Custom roles always start from Admin (full access). The admin then
  // refines the grid in the Permissions tab — that's the workflow per the
  // matrix screenshot, so the dialog no longer asks for a starting point.
  const [newRoleBase] = useState<'employee' | 'manager' | 'admin' | 'blank'>('admin');
  const [newRoleError, setNewRoleError] = useState<string | null>(null);

  const [deleteRoleTarget, setDeleteRoleTarget] = useState<RoleDef | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  // Which of the two Add-User paths the admin is on: link an existing
  // Employee, or create a standalone login with no Employee row.
  const [linkEmployee, setLinkEmployee] = useState(true);
  // v-user-invites — a new user gets an invite link (they choose Telegram
  // or their own password), or the admin sets a password as before.
  const [signInSetup, setSignInSetup] = useState<'invite' | 'password'>('invite');
  const [invitePanel, setInvitePanel] = useState<{ user: InviteSubject; initial: invitesApi.InviteCreated | null } | null>(null);
  const inviteSubject = (u: User, employeeName?: string): InviteSubject => ({
    id: u.id,
    name: u.name?.trim() || employeeName || u.email,
    email: u.email,
    inviteStatus: u.inviteStatus ?? null,
    inviteExpiresAt: u.inviteExpiresAt ?? null,
  });
  /** Invite links are for accounts nobody has signed in to yet. */
  const canInvite = (u: User) => u.isActive && !u.lastLogin;
  const handleUnlinkTelegram = async (u: User, label: string) => {
    if (!(await confirm({
      title: 'Unlink Telegram sign-in?',
      message: `${label} can't sign in with ${u.telegramUsername ? '@' + u.telegramUsername : 'Telegram'} until they connect it again. Their password still works.`,
      confirmLabel: 'Unlink',
      variant: 'destructive',
    }))) return;
    try {
      await invitesApi.unlinkUserTelegram(u.id);
      toast.success('Telegram unlinked');
      await loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not unlink Telegram');
    }
  };
  const [formData, setFormData] = useState({
    email: '',
    username: '',
    name: '',
    password: '',
    role: 'employee' as User['role'],
    employeeId: '',
    departmentId: '',
    isActive: true,
  });

  /**
   * Inline field errors shown on blur ("when the mouse leaves"), so a
   * clash surfaces while the admin is still looking at the field
   * instead of after they submit.
   *
   * Advisory only. The server is the authority — it re-checks
   * uniqueness inside the same transaction that writes, which is the
   * only place it can be race-free — and returns 409. This check runs
   * against the loaded roster (size: 200), so on a tenant with more
   * users than that it can miss a clash; the save still fails safely
   * with the server's message. Never treat a clean blur as permission
   * to skip the server's answer.
   */
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; username?: string }>({});

  /** Same identity rules the server applies before comparing. */
  const normEmail = (v: string) => v.trim().toLowerCase();
  const normUsername = (v: string) => v.trim().toLowerCase();

  const validateEmailOnBlur = () => {
    const value = normEmail(formData.email);
    if (!value) {
      setFieldErrors(p => ({ ...p, email: 'Email is required' }));
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      setFieldErrors(p => ({ ...p, email: 'That does not look like an email address' }));
      return;
    }
    // Exclude the row being edited — an unchanged email is not a clash.
    const clash = users.find(u =>
      u.id !== editingUser?.id && normEmail(u.email ?? '') === value);
    setFieldErrors(p => ({
      ...p,
      email: clash ? `Already used by ${clash.name || clash.email}` : undefined,
    }));
  };

  const validateUsernameOnBlur = () => {
    const value = normUsername(formData.username);
    // Blank is legitimate — it means email-only login.
    if (!value) { setFieldErrors(p => ({ ...p, username: undefined })); return; }
    const clash = users.find(u =>
      u.id !== editingUser?.id && normUsername(u.username ?? '') === value);
    setFieldErrors(p => ({
      ...p,
      username: clash ? `Taken by ${clash.name || clash.email}` : undefined,
    }));
  };

  const handleOpenDialog = (user?: User) => {
    // Errors belong to the previous subject — carrying them into a
    // freshly-opened dialog would flag a field the admin hasn't touched.
    setFieldErrors({});
    if (user) {
      setEditingUser(user);
      setLinkEmployee(!!user.employeeId);
      setFormData({
        email: user.email,
        username: user.username ?? '',
        name: user.name ?? '',
        password: '',
        role: user.role,
        employeeId: user.employeeId,
        departmentId: user.departmentId || '',
        isActive: user.isActive,
      });
    } else {
      setEditingUser(null);
      setLinkEmployee(true);
      setSignInSetup('invite');
      setFormData({
        email: '',
        username: '',
        name: '',
        password: '',
        role: 'employee',
        employeeId: '',
        departmentId: '',
        isActive: true,
      });
    }
    setDialogOpen(true);
  };

  const handleSaveUser = async () => {
    // Linking an Employee is a deliberate choice, not a role
    // consequence: an admin adds either a login FOR an existing
    // employee, or a standalone login (contractor, auditor, an owner
    // not yet on the Employees table). The backend takes a null
    // employeeId for every role, so the only rule left is "if you
    // chose the linked path, actually pick someone".
    if (!formData.email || (linkEmployee && !formData.employeeId)
        || (!editingUser && signInSetup === 'password' && !formData.password)) {
      toast.error('Please fill in all required fields');
      return;
    }

    // Re-run the blur checks on submit: a field the admin never focused
    // never blurred, so a clash typed-then-tabbed-past could otherwise
    // reach the server unchecked. Cheap, and it keeps the inline error
    // and the block in agreement.
    const emailClash = users.find(u =>
      u.id !== editingUser?.id && normEmail(u.email ?? '') === normEmail(formData.email));
    const usernameClash = formData.username.trim()
      ? users.find(u =>
          u.id !== editingUser?.id && normUsername(u.username ?? '') === normUsername(formData.username))
      : undefined;
    if (emailClash || usernameClash) {
      setFieldErrors({
        email: emailClash ? `Already used by ${emailClash.name || emailClash.email}` : undefined,
        username: usernameClash ? `Taken by ${usernameClash.name || usernameClash.email}` : undefined,
      });
      toast.error(emailClash ? 'That email is already in use' : 'That username is already taken');
      return;
    }

    if (USE_MOCKS) {
      if (editingUser) {
        setUsers(users.map(u =>
          u.id === editingUser.id
            ? {
                ...u,
                email: formData.email,
                role: formData.role,
                employeeId: formData.employeeId,
                departmentId: formData.departmentId,
                isActive: formData.isActive,
                ...(formData.password ? { password: formData.password } : {}),
              }
            : u
        ));
        toast.success('User updated successfully');
      } else {
        const newUser: User = {
          id: String(users.length + 1),
          email: formData.email,
          password: formData.password,
          role: formData.role,
          employeeId: formData.employeeId,
          departmentId: formData.departmentId,
          createdAt: new Date().toISOString(),
          isActive: formData.isActive,
        };
        setUsers([...users, newUser]);
        toast.success('User created successfully');
      }
      setDialogOpen(false);
      return;
    }

    try {
      if (editingUser) {
        // PATCH semantics — only send fields whose value diverges from the
        // current user record.
        const patch: usersApi.UpdateUserRequest = {};
        // V-user-email-editable. This used to be skipped ("not supported by
        // the backend PATCH DTO"), which left the Email box editable but
        // inert: an admin could correct a typo, hit Update User, get a
        // success toast and the old address would still be the login.
        // The server trims, lowercases and enforces per-tenant uniqueness.
        {
          const nextEmail = formData.email.trim().toLowerCase();
          if (nextEmail && nextEmail !== (editingUser.email ?? '').trim().toLowerCase()) {
            patch.email = nextEmail;
          }
        }
        if (formData.role !== editingUser.role) patch.role = formData.role as usersApi.UserRole;
        if (formData.employeeId !== (editingUser.employeeId ?? '')) {
          patch.employeeId = formData.employeeId || null;
        }
        if ((formData.departmentId || '') !== (editingUser.departmentId ?? '')) {
          patch.departmentId = formData.departmentId || null;
        }
        // Password is only sent when the admin typed a new one. The
        // form's placeholder reads 'Leave blank to keep current' so
        // the empty-string case is the explicit no-op signal. Server
        // re-hashes via BCrypt and enforces the 8-char minimum; a
        // shorter value bounces back as a 400 with the policy
        // message which we surface in the catch toast below.
        if (formData.password) {
          patch.password = formData.password;
        }
        // V146 — only patch username when the form value diverges from
        // the saved one. Empty string IS a meaningful value: it clears
        // the column server-side.
        const currentUsername = editingUser.username ?? '';
        if (formData.username.trim().toLowerCase() !== currentUsername) {
          patch.username = formData.username.trim().toLowerCase();
        }
        // V140 — same PATCH semantics for the display name. Only send
        // when it diverges from what's saved; "" is a meaningful clear.
        const currentName = editingUser.name ?? '';
        if (formData.name.trim() !== currentName) {
          patch.name = formData.name.trim();
        }
        await usersApi.update(editingUser.id, patch);
        // Status isn't part of the PATCH DTO — it has its own endpoints.
        // The form's Status select used to be ignored on save.
        if (formData.isActive !== editingUser.isActive) {
          if (formData.isActive) await usersApi.reactivate(editingUser.id);
          else await usersApi.suspend(editingUser.id);
        }
        toast.success(
          formData.password
            ? 'User updated. New password is active immediately.'
            : 'User updated successfully',
        );
      } else {
        const created = await usersApi.create({
          email: formData.email,
          role: formData.role as usersApi.UserRole,
          employeeId: linkEmployee ? (formData.employeeId || undefined) : undefined,
          departmentId: formData.departmentId || undefined,
          // v-user-invites — an invited user gets no password: they choose
          // their own (or Telegram) from the link.
          initialPassword: signInSetup === 'password' ? (formData.password || undefined) : undefined,
          // V146 — optional. Lowercased before send to match the
          // server's normalize step.
          username: formData.username.trim().toLowerCase() || undefined,
          // V140 — optional display name. Falls back to Employee.name
          // → email on the server if omitted.
          name: formData.name.trim() || undefined,
        });
        // New accounts start active; honour an "Inactive" pick.
        if (!formData.isActive && created?.id) await usersApi.suspend(created.id);
        if (signInSetup === 'invite' && formData.isActive && created?.id) {
          // Spec §12.8 — straight to the invite panel with the new link.
          const subject: InviteSubject = {
            id: created.id,
            name: formData.name.trim() || employees.find(e => e.id === formData.employeeId || (e as Employee).apiId === formData.employeeId)?.name || formData.email,
            email: formData.email,
          };
          try {
            const link = await invitesApi.createInvite(created.id);
            setInvitePanel({ user: { ...subject, inviteStatus: 'pending', inviteExpiresAt: link.expiresAt }, initial: link });
            toast.success('User created — share the invite link');
          } catch (inviteErr) {
            setInvitePanel({ user: subject, initial: null });
            toast.error(inviteErr instanceof Error ? inviteErr.message : 'User created, but the invite link failed');
          }
        } else {
          toast.success('User created successfully');
        }
      }
      setDialogOpen(false);
      await loadUsers();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save user';
      // The server is the authority on uniqueness — it checks inside the
      // writing transaction, so it catches clashes the blur check can't
      // (a user beyond the loaded page, or one created seconds ago by
      // someone else). Put its verdict on the field that caused it
      // rather than leaving a toast to explain a form that still looks
      // fine.
      const low = msg.toLowerCase();
      if (low.includes('email') && (low.includes('already') || low.includes('in use'))) {
        setFieldErrors(p => ({ ...p, email: msg }));
      } else if (low.includes('username') && (low.includes('already') || low.includes('taken'))) {
        setFieldErrors(p => ({ ...p, username: msg }));
      }
      toast.error(msg);
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (!(await confirm({
      title: 'Delete this user?',
      message: 'They lose access to the tenant immediately. Existing records they authored are kept.',
      variant: 'destructive',
      confirmLabel: 'Delete',
    }))) return;

    if (USE_MOCKS) {
      setUsers(users.filter(u => u.id !== userId));
      toast.success('User deleted successfully');
      return;
    }

    try {
      await usersApi.remove(userId);
      toast.success('User deleted successfully');
      await loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete user');
    }
  };

  const handleToggleStatus = async (userId: string) => {
    const target = users.find(u => u.id === userId);
    if (!target) return;

    if (target.isActive && !(await confirm({
      title: 'Suspend this user?',
      message: `${target.name?.trim() || target.email} won't be able to sign in until they are reactivated.`,
      variant: 'destructive',
      confirmLabel: 'Suspend',
    }))) return;

    if (USE_MOCKS) {
      setUsers(users.map(u =>
        u.id === userId ? { ...u, isActive: !u.isActive } : u
      ));
      toast.success('User status updated');
      return;
    }

    try {
      if (target.isActive) {
        await usersApi.suspend(userId);
      } else {
        await usersApi.reactivate(userId);
      }
      toast.success('User status updated');
      await loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  /** V-admin-reset-email — opens a small dialog pre-filled with the
   *  user's current email so the admin can correct a typo, update to
   *  a new address the user actually reads, or just click Send. On
   *  submit, if the email changed we PATCH the user row first then
   *  fire the reset link; if unchanged we skip straight to the reset. */
  const handleEmailResetLink = (user: User) => {
    setEmailResetDialog({ user, email: user.email || '', busy: false });
  };

  const submitEmailResetLink = async () => {
    if (!emailResetDialog) return;
    const { user, email } = emailResetDialog;
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      toast.error('Enter a valid email address');
      return;
    }
    setEmailResetDialog(d => (d ? { ...d, busy: true } : d));
    try {
      // If the admin changed the email, persist it first so the reset
      // link goes to the address they typed (not the old one) AND
      // subsequent logins use the same identifier. Backend enforces
      // per-tenant uniqueness — 409 surfaces as a toast, no reset
      // link sent.
      const changed = trimmed !== (user.email || '').trim().toLowerCase();
      if (changed && !USE_MOCKS) {
        await usersApi.update(user.id, { email: trimmed });
      }
      if (USE_MOCKS) {
        toast.success(`Reset link sent to ${trimmed}`);
      } else {
        await usersApi.resetPassword(user.id);
        toast.success(
          changed
            ? `Email updated to ${trimmed}. Reset link sent.`
            : `Reset link sent to ${trimmed}.`,
        );
      }
      setEmailResetDialog(null);
      if (!USE_MOCKS) await loadUsers();   // refresh the row so the new email shows in the table
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send reset link');
      setEmailResetDialog(d => (d ? { ...d, busy: false } : d));
    }
  };

  /** V-admin-default-password — overwrites the user's password with
   *  the well-known default {@code qwer1234!}. Admin should read the
   *  password aloud on the support call, then tell the user to change
   *  it immediately. */
  const handleResetToDefault = async (user: User) => {
    const ok = await confirm({
      title: `Set ${user.name || user.email || 'this user'}'s password to the default?`,
      message:
        `Their current password will be replaced with "${usersApi.ADMIN_DEFAULT_PASSWORD}". ` +
        `Tell them to change it immediately via Profile → Change Password after signing in. ` +
        `This is a well-known credential — anyone who learns it can log in as this user until it's changed.`,
      confirmLabel: 'Set default password',
      variant: 'destructive',
    });
    if (!ok) return;
    if (USE_MOCKS) {
      toast.success(`Password set to "${usersApi.ADMIN_DEFAULT_PASSWORD}". Tell the user to change it.`);
      return;
    }
    try {
      await usersApi.resetToDefault(user.id);
      toast.success(
        `Password set to "${usersApi.ADMIN_DEFAULT_PASSWORD}". Tell the user to change it right away.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to set default password');
    }
  };

  // Users tab search: name, user ID / email, linked employee, department
  // or role, any part, case ignored.
  const [userSearch, setUserSearch] = useState('');
  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(u => {
      const emp = employees.find(e => e.id === u.employeeId || (e as Employee).apiId === u.employeeId);
      const role = roles.find(x => x.key === u.role);
      return [u.name, u.username, u.email, emp?.name, emp?.id, deptName(u.departmentId), role?.name, u.role]
        .some(v => !!v && String(v).toLowerCase().includes(q));
    });
  }, [users, employees, roles, userSearch, deptName]);
  const usersPagination = usePagination(filteredUsers, 10);

  const getRoleBadge = (role: User['role']) => {
    const def = roles.find(r => r.key === role) || BUILT_IN_ROLES[2];
    const Icon = def.icon;
    return (
      <Badge className={def.badgeClass}>
        <Icon className="h-3 w-3 mr-1" />
        {role.charAt(0).toUpperCase() + role.slice(1)}
      </Badge>
    );
  };

  /** V-menu-view-implicit — VCUD interlock:
   *   • Turning ON create / update / delete auto-turns ON view. You
   *     can't create / edit / delete a page you can't see; leaving
   *     `view` off used to render the sidebar leaf while every API
   *     call 403'd, matching what admins misread as "role has the
   *     grant but the page is broken".
   *   • Turning OFF view auto-turns OFF create / update / delete —
   *     hiding the page but keeping write grants leaves API-only
   *     holes.
   *   • Toggling a scope axis (scope_owner / scope_member / scope_all)
   *     is independent; nothing implicit fires there. */
  // `role` is a permission-matrix key, not a fixed UserRole — this
  // page also manages custom roles (arbitrary slugifyRoleKey strings),
  // and PermissionMatrix itself already indexes by plain string.
  // useCallback (setPermissions is the only external reference, and
  // state setters are stable) so ModuleRow's memo isn't defeated by a
  // fresh function identity on every render.
  const togglePermission = useCallback((moduleKey: string, role: string, action: Action) => {
    setPermissions(prev => {
      const before = prev[moduleKey][role];
      const nextVal = !before[action];
      const next = { ...before, [action]: nextVal };
      // Only apply the interlock on the Menu Access axis; scope
      // toggles fall through as-is.
      if (action === 'view' || action === 'create' || action === 'update' || action === 'delete') {
        if (action === 'view' && !nextVal) {
          next.create = false;
          next.update = false;
          next.delete = false;
        } else if (action !== 'view' && nextVal) {
          next.view = true;
        }
      }
      return {
        ...prev,
        [moduleKey]: {
          ...prev[moduleKey],
          [role]: next,
        },
      };
    });
  }, []);

  // Same permission-matrix key story as togglePermission above.
  const toggleAllForRoleModule = useCallback((moduleKey: string, role: string, value: boolean) => {
    // "Grant all" / "Clear" only flips the Menu Access axis. Data Access
    // (O/M/A) is independent and stays as the admin set it so a quick
    // Clear doesn't wipe out a deliberate scope configuration.
    setPermissions(prev => ({
      ...prev,
      [moduleKey]: {
        ...prev[moduleKey],
        [role]: {
          ...prev[moduleKey][role],
          ...MENU_ACTIONS.reduce((acc, a) => ({ ...acc, [a]: value }), {} as Record<MenuAction, boolean>),
        },
      },
    }));
  }, []);

  /* ---------------- Reset to default (V412) ----------------
   * Per role (header icon) and per module (row icon). Both only rewrite
   * the DRAFT — the admin sees the change, then Save Changes or Discard
   * Changes as for any other edit. Defaults come from the server's
   * canonical table, fetched once per role and cached for the session;
   * a custom role resolves to its base role's defaults server-side. */
  const defaultsCache = useRef(new Map<string, Map<string, Partial<Record<Action, boolean>>>>());
  // Latest draft for change-counting without making the reset callbacks
  // depend on `permissions` (which would defeat ModuleRow's memo).
  const permissionsRef = useRef(permissions);
  permissionsRef.current = permissions;

  const loadDefaults = useCallback(async (roleKeys: string[]) => {
    const missing = roleKeys.filter(k => !defaultsCache.current.has(k));
    await Promise.all(missing.map(async k => {
      const rows = await rolesApi.getPermissionDefaults(k);
      const byModule = new Map<string, Partial<Record<Action, boolean>>>();
      for (const r of rows) {
        const m = byModule.get(r.module) ?? {};
        m[r.action as Action] = !!r.granted;
        byModule.set(r.module, m);
      }
      defaultsCache.current.set(k, byModule);
    }));
  }, []);

  /** Overwrite (module × role) cells with their defaults; returns how
   *  many checkboxes actually changed so the toast can say so. */
  const applyDefaults = useCallback((moduleKeys: string[], roleKeys: string[]): number => {
    const cur = permissionsRef.current;
    let changed = 0;
    const patch: PermissionMatrix = {};
    for (const mk of moduleKeys) {
      for (const rk of roleKeys) {
        const def = defaultsCache.current.get(rk)?.get(mk) ?? {};
        const before = cur[mk]?.[rk];
        const after = ACTIONS.reduce(
          (acc, a) => ({ ...acc, [a]: !!def[a] }), {} as Record<Action, boolean>);
        if (ACTIONS.some(a => !!before?.[a] !== after[a])) {
          changed += ACTIONS.filter(a => !!before?.[a] !== after[a]).length;
          patch[mk] = { ...(patch[mk] ?? cur[mk] ?? {}), [rk]: after };
        }
      }
    }
    if (changed > 0) setPermissions(prev => ({ ...prev, ...patch }));
    return changed;
  }, []);

  /** Real permission rows only — headers and inherited rows have no
   *  backend grant (same filter as handleSavePermissions). */
  const resettableModuleKeys = useMemo(
    () => MODULES.filter(m => !m.header && !m.inheritsFromLabel).map(m => m.key), []);

  const resetToDefault = useCallback(async (
    moduleKeys: string[], roleKeys: string[], what: string,
  ) => {
    if (USE_MOCKS) { toast.info('Reset to default needs the live API'); return; }
    try {
      await loadDefaults(roleKeys);
      const n = applyDefaults(moduleKeys, roleKeys);
      if (n === 0) toast.info(`${what} is already at default`);
      else toast.success(`${what} reset to default — ${n} change${n === 1 ? '' : 's'}. Review, then Save Changes.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load default permissions');
    }
  }, [loadDefaults, applyDefaults]);

  const resetRole = useCallback((role: RoleDef) => {
    void resetToDefault(resettableModuleKeys, [role.key], role.name);
  }, [resetToDefault, resettableModuleKeys]);

  // One app × one role — the "Reset" link beside Grant all / Clear.
  // Stable (no state deps) so ModuleRow's memo still skips untouched rows.
  const resetCell = useCallback((mod: ModuleDef, role: RoleDef) => {
    void resetToDefault([mod.key], [role.key], `${mod.label} for ${role.name}`);
  }, [resetToDefault]);

  /** Every app × every editable role — the toolbar button. */
  const resetAll = useCallback(() => {
    void resetToDefault(resettableModuleKeys, nonAdminRoles.map(r => r.key), 'All roles');
  }, [resetToDefault, resettableModuleKeys, nonAdminRoles]);

  const handleSavePermissions = async () => {
    if (USE_MOCKS) {
      toast.success('Permissions saved');
      return;
    }
    if (savingPerms) return;
    // PUT one grid per role (admin row is always full access — backend
    // rejects writes against admin, so skip it client-side too).
    const targets = roles.filter(r => r.key !== 'admin');
    setSavingPerms(true);
    try {
      await Promise.all(targets.map(role => {
        const grid: rolesApi.RolePermission[] = [];
        // Skip visual-only group headers (time-tracking / payroll-mgmt
        // / settings-group / sales / expenses) AND inherited rows
        // (sale-ledger / purchase-ledger / profit-loss). The headers
        // are section labels; the inherited rows display the parent
        // module's checkboxes read-only. Neither has a real permission
        // row on the backend — sending them trips the regex validator
        // with "module: must match …".
        for (const mod of MODULES) {
          if (mod.header || mod.inheritsFromLabel) continue;
          for (const action of ACTIONS) {
            grid.push({
              module: mod.key as rolesApi.PermissionModule,
              action: action as rolesApi.PermissionAction,
              granted: !!permissions[mod.key]?.[role.key]?.[action],
            });
          }
        }
        return rolesApi.replacePermissions(role.key, grid);
      }));
      // Reload after a successful save so the matrix reflects what
      // the server actually persisted — defends against any silent
      // server-side drop (e.g. a future validation tightening) by
      // surfacing the divergence on the very next render.
      await loadRolesAndPermissions();
      toast.success(`Saved permissions for ${targets.length} role${targets.length === 1 ? '' : 's'}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save permissions');
    } finally {
      setSavingPerms(false);
    }
  };

  const handleResetPermissions = async () => {
    if (!(await confirm({
      title: USE_MOCKS ? 'Reset permissions to defaults?' : 'Discard unsaved permission changes?',
      message: USE_MOCKS
        ? 'Every role goes back to the built-in permission set and custom roles are removed.'
        : 'The matrix goes back to the last saved permissions.',
      variant: 'destructive',
      confirmLabel: USE_MOCKS ? 'Reset' : 'Discard',
    }))) return;
    // Local-only — re-fetch is the way to discard unsaved tweaks against
    // the backend; for live mode we re-pull the saved grids.
    if (USE_MOCKS) {
      setPermissions(buildDefaultMatrix());
      setCustomRoles([]);
      toast.info('Permissions reset to defaults');
      return;
    }
    void loadRolesAndPermissions();
    toast.info('Reverted to last saved permissions');
  };

  const userCountByRole = (role: string) => users.filter(u => u.role === role).length;

  const openCustomRoleDialog = () => {
    setNewRoleName('');
    setNewRoleDescription('');
    setNewRoleError(null);
    setCustomRoleDialogOpen(true);
  };

  const handleCreateCustomRole = async () => {
    const trimmedName = newRoleName.trim();
    if (!trimmedName) {
      setNewRoleError('Role name is required');
      return;
    }
    if (roles.some(r => r.name.toLowerCase() === trimmedName.toLowerCase())) {
      setNewRoleError('A role with this name already exists');
      return;
    }

    const existingKeys = roles.map(r => r.key);
    const key = slugifyRoleKey(trimmedName, existingKeys);
    const palette = CUSTOM_PALETTE[customRoles.length % CUSTOM_PALETTE.length];
    const description = newRoleDescription.trim() || 'Custom role';
    // Backend supports baseRole=employee|manager. For "admin" (full perms)
    // and "blank" we send undefined and seed perms ourselves below.
    const baseRole: 'employee' | 'manager' | undefined =
      newRoleBase === 'employee' || newRoleBase === 'manager' ? newRoleBase : undefined;
    const fullAccess: Record<Action, boolean> = {
      view: true, create: true, update: true, delete: true,
      scope_owner: true, scope_member: true, scope_all: true,
    };
    const noAccess: Record<Action, boolean> = {
      view: false, create: false, update: false, delete: false,
      scope_owner: false, scope_member: false, scope_all: false,
    };

    if (USE_MOCKS) {
      const def: RoleDef = {
        key, name: trimmedName, description,
        icon: Key, badgeClass: palette.badgeClass, iconColor: palette.iconColor,
        builtIn: false,
      };
      // Seed permissions locally for the new role.
      setPermissions(prev => {
        const next = { ...prev };
        for (const mod of MODULES) {
          const seed: Record<Action, boolean> =
            newRoleBase === 'admin'  ? { ...fullAccess }
            : newRoleBase === 'blank' ? { ...noAccess }
            : { ...(prev[mod.key]?.[newRoleBase] ?? noAccess) };
          next[mod.key] = { ...(prev[mod.key] ?? {}), [key]: seed };
        }
        return next;
      });
      setCustomRoles([...customRoles, def]);
      setRoleDescriptions(prev => ({ ...prev, [key]: description }));
      setCustomRoleDialogOpen(false);
      toast.success(`Custom role "${trimmedName}" created`);
      return;
    }

    // Live mode — backend persists role + seeds permissions from baseRole
    // when it's employee/manager. For "admin" we create with no base, then
    // PUT the full V/C/U/D=true grid for every module.
    try {
      await rolesApi.create({ key, name: trimmedName, description, baseRole });
      if (newRoleBase === 'admin') {
        const fullGrid: rolesApi.RolePermission[] = [];
        // Visible modules from the matrix — skip visual-only group
        // headers (time-tracking / payroll-mgmt / settings-group /
        // sales / expenses) AND inherited display rows (sale-ledger /
        // purchase-ledger / profit-loss). The headers are section
        // labels and the inherited rows mirror their parent module's
        // checkboxes — neither has a real permission row on the
        // backend, so sending them trips the regex validator with
        // "module: must match …".
        for (const mod of MODULES) {
          if (mod.header || mod.inheritsFromLabel) continue;
          for (const action of ACTIONS) {
            fullGrid.push({
              module: mod.key as rolesApi.PermissionModule,
              action: action as rolesApi.PermissionAction,
              granted: true,
            });
          }
        }
        // Backend gates on a few modules that aren't shown in the matrix
        // (e.g. contracts). Without these the role would silently 403 on
        // endpoints like /api/v1/contracts even though the user picked
        // "Admin base — full access". Seed them granted by default.
        for (const modKey of HIDDEN_MODULES_FOR_ADMIN_SEED) {
          for (const action of ACTIONS) {
            fullGrid.push({
              module: modKey as rolesApi.PermissionModule,
              action: action as rolesApi.PermissionAction,
              granted: true,
            });
          }
        }
        await rolesApi.replacePermissions(key, fullGrid);
      }
      await loadRolesAndPermissions();
      setCustomRoleDialogOpen(false);
      toast.success(`Custom role "${trimmedName}" created`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create role';
      setNewRoleError(msg);
      toast.error(msg);
    }
  };

  const handleDeleteCustomRole = async () => {
    if (!deleteRoleTarget || deleteRoleTarget.builtIn) return;
    const key = deleteRoleTarget.key;
    const name = deleteRoleTarget.name;

    if (USE_MOCKS) {
      setCustomRoles(customRoles.filter(r => r.key !== key));
      setPermissions(prev => {
        const next: PermissionMatrix = {};
        for (const [modKey, roleMap] of Object.entries(prev)) {
          const { [key]: _removed, ...rest } = roleMap;
          next[modKey] = rest;
        }
        return next;
      });
      setRoleDescriptions(prev => {
        const { [key]: _removed, ...rest } = prev;
        return rest;
      });
      toast.success(`Custom role "${name}" deleted`);
      setDeleteRoleTarget(null);
      return;
    }

    try {
      await rolesApi.remove(key);
      await loadRolesAndPermissions();
      toast.success(`Custom role "${name}" deleted`);
      setDeleteRoleTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete role');
    }
  };

  return (
    <div className="space-y-6">
      <div className="page-header-strip">
        <h1 className="text-3xl font-bold">{t('page.usermgmt.title')}</h1>
        {isAdmin && (
          <Button onClick={() => handleOpenDialog()}>
            <UserPlus className="mr-2 h-4 w-4" />
            Add User
          </Button>
        )}
      </div>

      {loading && users.length === 0 ? (
        <StatCardsSkeleton cards={4} className="stat-strip stat-cols-4" />
      ) : (
        <div className="stat-strip stat-cols-4">
          <StatCard label="Total Users" hint="System accounts" value={users.length} icon={Users} tone="blue" />
          <StatCard label="Active Users" hint="Currently active" value={users.filter(u => u.isActive).length} icon={UserCheck} tone="green" />
          <StatCard label="Administrators" hint="Admin accounts" value={users.filter(u => u.role === 'admin').length} icon={Shield} tone="red" />
          <StatCard label="Inactive Users" hint="Deactivated" value={users.filter(u => !u.isActive).length} icon={UserX} tone="orange" />
        </div>
      )}

      <Tabs defaultValue="users" className="space-y-6">
        <TabsList>
          <TabsTrigger value="users">
            <Users className="mr-2 h-4 w-4" />
            Users
          </TabsTrigger>
          <TabsTrigger value="roles">
            <Key className="mr-2 h-4 w-4" />
            Roles
          </TabsTrigger>
          <TabsTrigger value="permissions">
            <Lock className="mr-2 h-4 w-4" />
            Permissions
          </TabsTrigger>
        </TabsList>

        {/* Users tab */}
        <TabsContent value="users" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <CardTitle>All Users</CardTitle>
                  <CardDescription>{users.length} system accounts</CardDescription>
                </div>
                <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                  <DialogContent className="max-w-2xl">
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2">
                        {editingUser ? 'Edit User' : 'Create New User'}
                        <TooltipProvider delayDuration={120}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span
                                className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                                aria-label={editingUser ? 'About Edit User' : 'About Create User'}
                              >
                                <Info className="h-4 w-4" />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                              {editingUser
                                ? 'Update user information and permissions'
                                : 'Create a new user account with access permissions'}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </DialogTitle>
                      {/* DialogDescription copy moved into the tooltip
                          above — kept here as sr-only so screen readers
                          announce it and Radix's a11y warning stays
                          silent. */}
                      <DialogDescription className="sr-only">
                        {editingUser ? 'Update user information and permissions' : 'Create a new user account with access permissions'}
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="email">Email *</Label>
                          <Input
                            id="email"
                            autoComplete="off"
                            type="email"
                            placeholder="user@company.com"
                            value={formData.email}
                            aria-invalid={!!fieldErrors.email}
                            aria-describedby={fieldErrors.email ? 'email-error' : undefined}
                            className={fieldErrors.email ? 'border-red-500 focus-visible:ring-red-500' : undefined}
                            onChange={(e) => {
                              // Clear on edit, re-check on blur — keeping a
                              // stale "already used" under the box while the
                              // admin is fixing it is just noise.
                              setFormData({ ...formData, email: e.target.value });
                              if (fieldErrors.email) setFieldErrors(p => ({ ...p, email: undefined }));
                            }}
                            onBlur={validateEmailOnBlur}
                          />
                          {fieldErrors.email && (
                            <p id="email-error" className="text-xs text-red-600">{fieldErrors.email}</p>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="username" className="flex items-center gap-1.5">
                            Username
                            <TooltipProvider delayDuration={120}>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span
                                    className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                                    aria-label="Username rules"
                                  >
                                    <Info className="h-3.5 w-3.5" />
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                                  Lowercase letters, digits, '.', '_', '-'. Leave blank for email-only login.
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </Label>
                          <Input
                            id="username"
                            type="text"
                            autoComplete="off"
                            placeholder="optional · login alternative"
                            value={formData.username}
                            // Lowercase + strip whitespace as the user types so
                            // the field always reflects what gets sent. Allowed
                            // glyphs match the DB CHECK ([a-z0-9._-]); other
                            // characters are filtered out client-side so an
                            // unintentional space or capital doesn't bounce as
                            // a validation error on save.
                            aria-invalid={!!fieldErrors.username}
                            aria-describedby={fieldErrors.username ? 'username-error' : undefined}
                            className={fieldErrors.username ? 'border-red-500 focus-visible:ring-red-500' : undefined}
                            onChange={(e) => {
                              setFormData({
                                ...formData,
                                username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''),
                              });
                              if (fieldErrors.username) setFieldErrors(p => ({ ...p, username: undefined }));
                            }}
                            onBlur={validateUsernameOnBlur}
                            maxLength={64}
                          />
                          {fieldErrors.username && (
                            <p id="username-error" className="text-xs text-red-600">{fieldErrors.username}</p>
                          )}
                        </div>
                      </div>

                      {/* v-user-invites — a new user sets up their own
                          sign-in from a link (Telegram or a password they
                          choose), or the admin sets a password as before. */}
                      {!editingUser && (
                        <div className="space-y-2">
                          <Label>How will they sign in?</Label>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              variant={signInSetup === 'invite' ? 'default' : 'outline'}
                              size="sm"
                              onClick={() => setSignInSetup('invite')}
                            >
                              <Link2 className="mr-1.5 h-3.5 w-3.5" /> Invite link
                            </Button>
                            <Button
                              type="button"
                              variant={signInSetup === 'password' ? 'default' : 'outline'}
                              size="sm"
                              onClick={() => setSignInSetup('password')}
                            >
                              <Key className="mr-1.5 h-3.5 w-3.5" /> Set a password
                            </Button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-4">
                        {editingUser || signInSetup === 'password' ? (
                          <div className="space-y-2">
                            <Label htmlFor="password">Password {!editingUser && '*'}</Label>
                            <Input
                              id="password"
                              type="password"
                              placeholder={editingUser ? 'Leave blank to keep current' : 'Enter password'}
                              autoComplete="new-password"
                              value={formData.password}
                              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                            />
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <Label>Password</Label>
                            <p className="pt-2 text-xs text-gray-500">They choose it, or Telegram, from the link.</p>
                          </div>
                        )}
                        <div className="space-y-2">
                          <Label htmlFor="displayName">Display Name</Label>
                          <Input
                            id="displayName"
                            type="text"
                            placeholder="Auto-filled from Employee"
                            value={formData.name}
                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                            maxLength={255}
                          />
                        </div>
                      </div>

                      {/* Two ways to add a user: for someone already on
                          the Employees table, or a standalone login
                          (contractor, auditor, an owner not yet hired
                          in). Switching to standalone clears the link
                          so a half-filled pick can't leak into save. */}
                      <div className="space-y-2">
                        <Label>Create user for</Label>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant={linkEmployee ? 'default' : 'outline'}
                            size="sm"
                            onClick={() => setLinkEmployee(true)}
                          >
                            An existing employee
                          </Button>
                          <Button
                            type="button"
                            variant={!linkEmployee ? 'default' : 'outline'}
                            size="sm"
                            onClick={() => {
                              setLinkEmployee(false);
                              setFormData(prev => ({ ...prev, employeeId: '' }));
                            }}
                          >
                            No employee
                          </Button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="employeeId">
                            Employee{linkEmployee ? ' *' : ''}
                            {!linkEmployee && (
                              <span className="ml-1 text-xs font-normal text-gray-500">
                                (not linked)
                              </span>
                            )}
                          </Label>
                          {!linkEmployee ? (
                            <p className="text-xs text-gray-500 py-2">
                              This login isn't tied to an Employee record.
                            </p>
                          ) : (
                          <>
                          <UserEmployeePicker
                            employees={employees}
                            deptName={deptName}
                            // Employees who already have a login belong to
                            // another user — leave them out. The user being
                            // edited keeps their own employee in the list.
                            takenEmployeeIds={new Set(users
                              .filter(u => u.id !== editingUser?.id && u.employeeId)
                              .map(u => u.employeeId as string))}
                            value={formData.employeeId}
                            onChange={v => {
                              // Selecting an employee pulls their email + dept
                              // onto the form — those values already live on
                              // the Employee row, so the admin doesn't retype.
                              // Email overwrites whatever was there (HR's
                              // expectation: pick employee → see their email),
                              // since a deliberate manual edit happens after
                              // picking, not before.
                              const picked = employees.find(
                                e => e.id === v || (e as Employee).apiId === v,
                              );
                              setFormData(prev => ({
                                ...prev,
                                employeeId: v,
                                departmentId: picked?.department && picked.department !== '-'
                                  ? picked.department
                                  : prev.departmentId,
                                email: picked?.email || prev.email,
                                // Auto-fill Display Name from the
                                // employee's English name — only when
                                // the field is still blank, so a
                                // deliberate manual override isn't
                                // overwritten by a subsequent picker
                                // change.
                                name: prev.name.trim() ? prev.name : (picked?.name ?? prev.name),
                              }));
                            }}
                          />
                          {formData.employeeId && (() => {
                            const picked = employees.find(
                              e => e.id === formData.employeeId || (e as Employee).apiId === formData.employeeId,
                            );
                            if (!picked) return null;
                            return (
                              <p className="text-xs text-gray-500">
                                {picked.position}
                                {picked.department && picked.department !== '-' && ` · ${deptName(picked.department)}`}
                                {picked.contactNumber && ` · ${picked.contactNumber}`}
                              </p>
                            );
                          })()}
                          </>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="departmentId">Department / Group / Team</Label>
                          <Select
                            value={formData.departmentId || NO_DEPT}
                            onValueChange={(v) => setFormData({ ...formData, departmentId: v === NO_DEPT ? '' : v })}
                          >
                            <SelectTrigger id="departmentId" className="w-full"><SelectValue placeholder="Select…" /></SelectTrigger>
                            <SelectContent>
                            <SelectItem value={NO_DEPT}>Select…</SelectItem>
                            {/* Group by type so admins see Departments, Groups,
                                and Teams in tidy stacks. The optgroup label
                                disambiguates rows that share a name across
                                types (e.g. a "Local Outsourcing" Team vs Dept). */}
                            {(['department', 'group', 'team'] as const).map(t => {
                              const bucket = deptList
                                .filter(d => ((d as { type?: string }).type ?? 'department') === t)
                                .sort((a, b) => a.name.localeCompare(b.name));
                              if (bucket.length === 0) return null;
                              const label = t === 'department' ? 'Departments'
                                : t === 'group' ? 'Groups' : 'Teams';
                              return (
                                <SelectGroup key={t}>
                                  <SelectLabel>{label}</SelectLabel>
                                  {bucket.map(dept => (
                                    <SelectItem key={dept.id} value={dept.id}>{dept.name}</SelectItem>
                                  ))}
                                </SelectGroup>
                              );
                            })}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label htmlFor="role">Role <span className="text-red-500">*</span></Label>
                          <Select
                            value={formData.role}
                            onValueChange={(v) => setFormData({ ...formData, role: v as User['role'] })}
                          >
                            <SelectTrigger id="role" className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent>
                            {/* Built-in + custom roles, sorted with built-ins first. */}
                            {roles
                              .slice()
                              .sort((a, b) => Number(b.builtIn) - Number(a.builtIn))
                              .map(role => (
                                <SelectItem key={role.key} value={role.key}>
                                  {role.name}
                                  {role.builtIn ? '' : ' (custom)'}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="isActive">Status</Label>
                          <Select
                            value={formData.isActive ? 'active' : 'inactive'}
                            onValueChange={(v) => setFormData({ ...formData, isActive: v === 'active' })}
                          >
                            <SelectTrigger id="isActive" className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="active">Active</SelectItem>
                              <SelectItem value="inactive">Inactive</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <DialogFooter className="pt-4">
                        <Button variant="outline" onClick={() => setDialogOpen(false)}>
                          Cancel
                        </Button>
                        <Button onClick={handleSaveUser}>
                          Save
                        </Button>
                      </DialogFooter>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>
            <CardContent>
              <div className="filter-strip mb-3">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
                  <Input
                    value={userSearch}
                    onChange={e => setUserSearch(e.target.value)}
                    placeholder="Search name, user ID, employee, department, role…"
                    aria-label="Search users"
                    className="h-9 pl-7 w-72 text-sm"
                  />
                </div>
                {userSearch && (
                  <Button size="sm" variant="ghost" className="h-9 shrink-0" onClick={() => setUserSearch('')}>
                    Clear
                  </Button>
                )}
              </div>
              <ListTable>
                <TableHeader>
                  <TableRow>
                    <TableHead>Display Name</TableHead>
                    <TableHead>User ID</TableHead>
                    <TableHead>Employee</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Last Login</TableHead>
                    <TableHead>Telegram</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {usersPagination.paginatedItems.length === 0 && (
                    loading && users.length === 0
                      ? <TableBodySkeletonRows rows={6} columns={tgCols} />
                      : usersError
                        ? <ListError message={usersError} onRetry={() => void loadUsers()} colSpan={tgCols} />
                        : <ListEmpty noun="users" filtered={!!userSearch.trim()} colSpan={tgCols} />
                  )}
                  {usersPagination.paginatedItems.map((user) => {
                    const employee = employees.find(
                      e => e.id === user.employeeId || (e as Employee).apiId === user.employeeId
                    );
                    return (
                      <TableRow key={user.id}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2.5">
                            <UserAvatar
                              user={user}
                              employee={employee}
                              name={user.name?.trim() || employee?.name || user.email}
                            />
                            {user.name?.trim() || employee?.name || (
                              <span className="text-gray-400">—</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-gray-700">
                          {user.username?.trim() || user.email}
                        </TableCell>
                        <TableCell>
                          {employee ? (
                            <EmployeeCell employee={employee} subtitle={employee.id} />
                          ) : (
                            <span className="text-gray-400">-</span>
                          )}
                        </TableCell>
                        <TableCell>{deptName(user.departmentId) || '—'}</TableCell>
                        <TableCell>{getRoleBadge(user.role)}</TableCell>
                        <TableCell>
                          {/* v-user-invites — Pending / Expired / Revoked
                              for invited accounts nobody has signed in to. */}
                          {(() => {
                            const s = user.signInStatus ?? (user.isActive ? 'active' : 'inactive');
                            const label = s.charAt(0).toUpperCase() + s.slice(1);
                            return (
                              <Badge
                                variant="outline"
                                className={statusBadgeClass(s)}
                                title={s === 'pending' && user.inviteExpiresAt
                                  ? `Invite link out until ${formatDateTime(user.inviteExpiresAt)}` : undefined}
                              >
                                {label}
                              </Badge>
                            );
                          })()}
                        </TableCell>
                        <TableCell className="text-sm">{formatDate(user.createdAt)}</TableCell>
                        <TableCell className="text-sm">
                          {user.lastLogin ? formatDateTime(user.lastLogin) : '-'}
                        </TableCell>
                        {/* v-telegram-one-connection (spec v1.3, BR-13) — ONE
                            Telegram column: the HR-bot link (notifications)
                            and sign-in are one connection. Unlink removes
                            both. Bot cell when there is a bot link (or none
                            at all, to share one); sign-in-only otherwise. */}
                        <TableCell className="w-[180px] whitespace-nowrap">
                          {canViewHrTelegram && (tgLinkFor(user) || !user.telegramLinked) ? (
                            <div className="flex items-center gap-1.5">
                              <HrTelegramLinkCell
                                name={user.name?.trim() || employee?.name || user.email}
                                noun="user"
                                linked={tgLinkFor(user)}
                                canShare={canCreate('hr_telegram') && hrBotReady}
                                canUnlink={canDelete('hr_telegram')}
                                generate={() => hrBotApi.generateUserLink(user.id)}
                                unlink={() => invitesApi.unlinkUserTelegram(user.id)}
                                onChanged={() => { void loadTgLinks(); void loadUsers(); }}
                              />
                              {user.telegramLinked && (
                                <span title="Signs in with Telegram" className="text-emerald-600">
                                  <KeyRound className="h-3.5 w-3.5" />
                                </span>
                              )}
                            </div>
                          ) : user.telegramLinked ? (
                            <Popover>
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-sm hover:bg-gray-100"
                                  title="Signs in with Telegram"
                                >
                                  <span style={{ color: TELEGRAM_BLUE }}><TelegramIcon className="h-3.5 w-3.5" /></span>
                                  {user.telegramUsername ? `@${user.telegramUsername}` : 'Connected'}
                                </button>
                              </PopoverTrigger>
                              <PopoverContent align="start" className="w-56 p-1">
                                <PlainButton
                                  type="button"
                                  onClick={() => void handleUnlinkTelegram(user, user.name?.trim() || employee?.name || user.email)}
                                  className="w-full flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                                >
                                  <Link2Off className="h-4 w-4" /> Unlink Telegram
                                </PlainButton>
                              </PopoverContent>
                            </Popover>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => handleOpenDialog(user)}
                              title="Edit"
                            >
                              <Edit className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className={`h-7 w-7 ${user.isActive ? 'text-amber-600 hover:text-amber-700' : 'text-emerald-600 hover:text-emerald-700'}`}
                              onClick={() => handleToggleStatus(user.id)}
                              title={user.isActive ? 'Suspend' : 'Reactivate'}
                            >
                              {user.isActive ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                            </Button>
                            {/* v-user-invites — for accounts nobody has signed in to yet. */}
                            {canInvite(user) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-blue-600 hover:text-blue-700"
                                onClick={() => setInvitePanel({ user: inviteSubject(user, employee?.name), initial: null })}
                                title="Invite link"
                              >
                                <Link2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {/* V-admin-reset-picker — click the key icon
                                to open a small chooser. Two paths:
                                (a) email a self-service reset link
                                (Mail); (b) set the password to the
                                well-known default (KeyRound) so the
                                admin can read it aloud on a call. */}
                            <Popover>
                              <PopoverTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  title="Reset password…"
                                >
                                  <Key className="h-3.5 w-3.5" />
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent align="end" className="w-64 p-1">
                                <button
                                  type="button"
                                  onClick={() => { handleEmailResetLink(user); }}
                                  className="w-full flex items-start gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-gray-100"
                                >
                                  <Mail className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
                                  <span className="min-w-0">
                                    <span className="block font-medium text-gray-900">Email reset link…</span>
                                    <span className="block text-xs text-gray-500 mt-0.5">
                                      {user.email
                                        ? `Confirm or change ${user.email} before sending`
                                        : 'Enter an email to send the reset link to'}
                                    </span>
                                  </span>
                                </button>
                                <PlainButton
                                  type="button"
                                  onClick={() => handleResetToDefault(user)}
                                  className="w-full flex items-start gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-gray-100"
                                >
                                  <KeyRound className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                                  <span className="min-w-0">
                                    <span className="block font-medium text-gray-900">
                                      Set default password
                                    </span>
                                    <span className="block text-xs text-gray-500 mt-0.5">
                                      Overwrites with{' '}
                                      <span className="font-mono text-gray-700">
                                        {usersApi.ADMIN_DEFAULT_PASSWORD}
                                      </span>{' '}
                                      — user must change on first sign-in.
                                    </span>
                                  </span>
                                </PlainButton>
                              </PopoverContent>
                            </Popover>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-red-600 hover:text-red-700"
                              onClick={() => handleDeleteUser(user.id)}
                              title="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </ListTable>
              <Pagination
                currentPage={usersPagination.currentPage}
                totalPages={usersPagination.totalPages}
                onPageChange={usersPagination.goToPage}
                startIndex={usersPagination.startIndex}
                endIndex={usersPagination.endIndex}
                totalItems={usersPagination.totalItems}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Roles tab */}
        <TabsContent value="roles" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {roles.map((role) => {
              const Icon = role.icon;
              const userCount = userCountByRole(role.key);
              // Headers are visual-only — exclude from both the
              // "modules with a grant" count and the total so the
              // X / Y summary reflects real permissions, not section
              // dividers. Walk the install-filtered list so the
              // denominator matches what the Permission Matrix
              // actually shows.
              // Skip header rows AND inherit-only rows — they aren't
              // real permission gates, so including them in the
              // denominator would understate role coverage.
              const permModules = visibleModules.filter(m => !m.header && !m.inheritsFromLabel);
              const grants = permModules.filter(m =>
                ACTIONS.some(a => permissions[m.key]?.[role.key]?.[a])
              ).length;
              return (
                <Card key={role.key}>
                  <CardHeader className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className={`h-10 w-10 rounded-lg bg-gray-50 flex items-center justify-center`}>
                          <Icon className={`h-5 w-5 ${role.iconColor}`} />
                        </div>
                        <CardTitle className="text-lg">{role.name}</CardTitle>
                      </div>
                      <Badge className={role.badgeClass}>{userCount} user{userCount !== 1 ? 's' : ''}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">Description</Label>
                      {/* Read-only: the roles API has no update endpoint, so an
                          editable box here looked saved but was lost on reload. */}
                      <p className="text-sm text-gray-700 min-h-[3.75rem] whitespace-pre-wrap">
                        {roleDescriptions[role.key]?.trim() || <span className="text-gray-400">—</span>}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-xs text-gray-500 border-t pt-3">
                      <span>Access to <strong className="text-gray-900">{grants}</strong> / {permModules.length} modules</span>
                      {role.builtIn ? (
                        <Badge variant="outline" className="text-[10px]">Built-in</Badge>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-[10px]">Custom</Badge>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-red-600 hover:text-red-700 hover:bg-red-50"
                            onClick={() => setDeleteRoleTarget(role)}
                            title="Delete role"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardContent className="py-4 flex items-center justify-between gap-4 flex-wrap">
              <div className="text-sm">
                <p className="font-medium">Need a custom role?</p>
                <p className="text-xs text-gray-500">
                  Create a role with its own tailored permission set. It starts with full access — narrow it down in the Permissions tab.
                </p>
              </div>
              {isAdmin && (
                <Button variant="outline" onClick={openCustomRoleDialog}>
                  <UserPlus className="h-4 w-4 mr-2" />
                  Add Custom Role
                </Button>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Permissions tab */}
        <TabsContent value="permissions" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    Permission Matrix
                    <TooltipProvider delayDuration={120}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            tabIndex={-1}
                            className="inline-flex items-center text-gray-400 hover:text-gray-600 cursor-help"
                            aria-label="About Administrator role"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                          <strong>Administrator</strong> is the company owner role and always has
                          full access to every module — not configurable here.
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </CardTitle>
                </div>
                {isAdmin && (
                <div className="flex gap-2">
                  {/* Whole matrix back to defaults (draft only — Save to
                      keep, Discard to undo). Mock mode already labels
                      the button beside it "Reset to Defaults". */}
                  {!USE_MOCKS && (
                    <Button variant="outline" onClick={resetAll}
                            title="Every role, every app back to default. Review, then Save Changes.">
                      <RotateCcw className="h-4 w-4 mr-2" />
                      Reset All to Default
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => handleResetPermissions()}>
                    {USE_MOCKS ? 'Reset to Defaults' : 'Discard Changes'}
                  </Button>
                  <Button onClick={handleSavePermissions} disabled={savingPerms}>
                    <Save className="h-4 w-4 mr-2" />
                    {savingPerms ? 'Saving…' : 'Save Changes'}
                  </Button>
                </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="overflow-x-auto">
                <ListTable>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[200px]">Module</TableHead>
                      {roles.filter(r => r.key !== 'admin').map(role => (
                        <TableHead key={role.key} className="text-center border-l">
                          <div className="flex items-center justify-center gap-1.5">
                            <role.icon className={`h-3.5 w-3.5 ${role.iconColor}`} />
                            {role.name}
                            {/* Reset this whole column to the role's
                                defaults (custom roles: their base
                                role's). Draft only — Save to keep. */}
                            <button
                              type="button"
                              onClick={() => resetRole(role)}
                              className="ml-0.5 rounded p-0.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50"
                              title={role.builtIn
                                ? `Reset ${role.name} to default permissions`
                                : `Reset ${role.name} to its base role's default permissions`}
                              aria-label={`Reset ${role.name} to default permissions`}
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          </div>
                          {/* Two grouped header rows. The 4 menu cells +
                              3 gaps below total 9rem; the 3 data cells +
                              2 gaps total 6.5rem. Fixed widths on the
                              labels (matching those numbers) keep the
                              divider stroke vertically aligned with the
                              border between D and O in the row below. */}
                          <div className="mt-1.5 flex justify-center gap-4 text-[9px] font-medium text-gray-500">
                            <div className="text-center" style={{ width: '9rem' }}>Menu Access</div>
                            <div className="text-center pl-2 ml-1 border-l border-gray-300" style={{ width: '6.5rem' }}>Data Access</div>
                          </div>
                          <div className="flex justify-center gap-4 mt-1 text-[10px] font-normal text-gray-400">
                            {MENU_ACTIONS.map(a => (
                              <span key={a} className="w-6 text-center" title={ACTION_LABELS[a]}>{ACTION_SHORT[a]}</span>
                            ))}
                            <span className="w-6 text-center border-l pl-2 ml-1" title={ACTION_LABELS.scope_owner}>O</span>
                            <span className="w-6 text-center" title={ACTION_LABELS.scope_member}>M</span>
                            <span className="w-6 text-center" title={ACTION_LABELS.scope_all}>A</span>
                          </div>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleModules.map((mod) => (
                      <ModuleRow
                        key={mod.key}
                        mod={mod}
                        nonAdminRoles={nonAdminRoles}
                        modulePermissions={permissions[mod.key]}
                        onToggle={togglePermission}
                        onToggleAll={toggleAllForRoleModule}
                        onReset={resetCell}
                      />
                    ))}
                  </TableBody>
                </ListTable>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

      </Tabs>

      {/* Add Custom Role dialog */}
      <Dialog open={customRoleDialogOpen} onOpenChange={setCustomRoleDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Key className="h-5 w-5" />
              Create Custom Role
            </DialogTitle>
            <DialogDescription>
              Add a role with its own tailored permission set. You can refine permissions in the Permissions tab.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="custom-role-name">
                Role Name <span className="text-red-500">*</span>
              </Label>
              <Input
                id="custom-role-name"
                value={newRoleName}
                onChange={(e) => { setNewRoleName(e.target.value); setNewRoleError(null); }}
                placeholder="e.g. HR Assistant, Auditor, Team Lead"
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="custom-role-description">Description</Label>
              <Textarea
                id="custom-role-description"
                value={newRoleDescription}
                onChange={(e) => setNewRoleDescription(e.target.value)}
                placeholder="What does this role do?"
                rows={3}
              />
            </div>

            <div className="flex items-start gap-2 p-3 rounded-md bg-blue-50 border border-blue-200">
              <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
              <p className="text-xs text-blue-800">
                The role starts with <span className="font-medium">full access</span>.
                Switch to the <span className="font-medium">Permissions</span> tab
                after creating to revoke specific menus or actions.
              </p>
            </div>

            {newRoleError && (
              <div className="flex items-start gap-2 p-3 rounded-md bg-red-50 border border-red-200">
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                <p className="text-sm text-red-800">{newRoleError}</p>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setCustomRoleDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreateCustomRole}>
              <UserPlus className="h-4 w-4 mr-2" />
              Create Role
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v-user-invites — the invite link: copy, share, QR, email. */}
      <InvitePanel
        open={!!invitePanel}
        onOpenChange={(o) => { if (!o) setInvitePanel(null); }}
        user={invitePanel?.user ?? null}
        initial={invitePanel?.initial ?? null}
        onChanged={() => { void loadUsers(); }}
      />

      {/* Delete custom role confirmation */}
      <AlertDialog open={!!deleteRoleTarget} onOpenChange={(o) => !o && setDeleteRoleTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete custom role?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleteRoleTarget?.name}" and its permission entries will be removed. Users still referencing this role will fall back to the Employee role.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteCustomRole} className="bg-red-600 hover:bg-red-700">
              Delete Role
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* V-user-email-editable — small dialog behind the popover's
          "Email reset link" action. Pre-fills the row's email so the
          admin can confirm before sending, or type a new one — the
          new value is PATCHed onto the user before the reset link
          fires, so future logins use the same address. */}
      <Dialog
        open={!!emailResetDialog}
        onOpenChange={o => { if (!o && !emailResetDialog?.busy) setEmailResetDialog(null); }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-blue-600 shrink-0" />
              <span>Email password reset link</span>
            </DialogTitle>
            <DialogDescription>
              We'll send a one-time link to the address below. Editing it
              saves the change on the user's account before sending.
            </DialogDescription>
          </DialogHeader>
          {emailResetDialog && (
            <form
              className="space-y-3"
              onSubmit={e => { e.preventDefault(); void submitEmailResetLink(); }}
            >
              <div className="text-xs text-gray-500">
                User:{' '}
                <span className="font-medium text-gray-800">
                  {emailResetDialog.user.name || emailResetDialog.user.email || emailResetDialog.user.username || 'Unnamed'}
                </span>
              </div>
              <div className="space-y-1">
                <Label htmlFor="email-reset-address" className="text-xs text-gray-600">
                  Send to
                </Label>
                <Input
                  id="email-reset-address"
                  type="email"
                  autoFocus
                  value={emailResetDialog.email}
                  disabled={emailResetDialog.busy}
                  onChange={e =>
                    setEmailResetDialog(d => (d ? { ...d, email: e.target.value } : d))
                  }
                  placeholder="user@example.com"
                />
                {emailResetDialog.user.email &&
                  emailResetDialog.email.trim().toLowerCase() !== emailResetDialog.user.email.trim().toLowerCase() && (
                    <p className="text-[11px] text-amber-700 flex items-start gap-1">
                      <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                      This will update the user's login email from{' '}
                      <span className="font-medium">{emailResetDialog.user.email}</span>{' '}
                      before sending the reset link.
                    </p>
                  )}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={emailResetDialog.busy}
                  onClick={() => setEmailResetDialog(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={emailResetDialog.busy}>
                  {emailResetDialog.busy ? 'Sending…' : 'Send reset link'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * One row of the Permission Matrix table. Memoized: `permissions` is a
 * single flat object for the whole matrix (~40-50 modules × ~6 roles),
 * and toggling one checkbox used to reconcile every row in the table.
 * `modulePermissions` (permissions[mod.key]) keeps its reference for
 * every module untouched by a given toggle (see togglePermission's
 * shallow-copy shape), so memo correctly skips rows whose own module
 * didn't change. `onToggle`/`onToggleAll`/`nonAdminRoles` are stable
 * references from the parent for the same reason.
 */
const ModuleRow = memo(function ModuleRow({
  mod, nonAdminRoles, modulePermissions, onToggle, onToggleAll, onReset,
}: {
  mod: ModuleDef;
  nonAdminRoles: RoleDef[];
  modulePermissions: Record<string, Record<Action, boolean>> | undefined;
  onToggle: (moduleKey: string, role: string, action: Action) => void;
  onToggleAll: (moduleKey: string, role: string, value: boolean) => void;
  /** Reset this module for one role to defaults (draft only). */
  onReset: (mod: ModuleDef, role: RoleDef) => void;
}) {
  // Section headers (Time Tracking, Payroll Management, Settings) span
  // every column — they're sidebar group labels, not permission gates.
  // Children render indented underneath with the regular checkbox row.
  if (mod.header) {
    // 1 label cell + N role cells, computed dynamically so adding a
    // new role doesn't break the colSpan.
    const cols = 1 + nonAdminRoles.length;
    return (
      <TableRow className="bg-gray-50 hover:bg-gray-50">
        <TableCell colSpan={cols} className="py-2">
          <p className="text-xs font-semibold text-gray-500">
            {mod.label}
          </p>
        </TableCell>
      </TableRow>
    );
  }
  // Inherited rows — the sidebar leaf exists but the permission lives
  // on the parent module (e.g. Attendance Settings routes through the
  // `settings` gate). We show the row so the matrix visually mirrors
  // the sidebar 1:1, but drop the checkbox columns entirely — earlier
  // iterations rendered disabled-but-checked boxes that admins
  // misread as "did I click that too?". Now the row is clearly
  // informational: label + tooltip + "Inherits from X" badge, and a
  // single "same as X" caption spanning every role column.
  if (mod.inheritsFromLabel) {
    return (
      <TableRow className="bg-blue-50/30">
        <TableCell>
          <div style={{ paddingLeft: 20 }}>
            <p className="font-medium text-sm flex items-center gap-2 flex-wrap">
              <span className="text-gray-300">└</span>
              <TooltipProvider delayDuration={120}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help underline decoration-dotted decoration-gray-300 underline-offset-2">
                      {mod.label}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                    <strong>{mod.label}</strong>
                    {mod.description ? ` — ${mod.description}` : ''}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              <span className="text-[10px] text-blue-700 bg-white border border-blue-200 rounded px-1.5 py-0.5 whitespace-nowrap font-normal">
                Inherits from <strong>{mod.inheritsFromLabel}</strong>
              </span>
            </p>
          </div>
        </TableCell>
        {nonAdminRoles.map(role => (
          <TableCell key={role.key} className="border-l">
            <div className="flex items-center justify-center h-full">
              <span className="text-[11px] text-gray-400 italic">
                same as {mod.inheritsFromLabel}
              </span>
            </div>
          </TableCell>
        ))}
      </TableRow>
    );
  }
  return (
    <TableRow>
      <TableCell>
        {/* Sub-modules render with a left pad + tree prefix so the
            admin can see at a glance that 'Attendance Report' belongs
            under 'Reports'. Cascading isn't applied — independent
            permission per sub-module is the whole point of splitting
            them. */}
        <div style={mod.parent ? { paddingLeft: 20 } : undefined}>
          <p className="font-medium text-sm">
            {mod.parent && <span className="text-gray-300 mr-1">└</span>}
            <TooltipProvider delayDuration={120}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-help underline decoration-dotted decoration-gray-300 underline-offset-2">
                    {mod.label}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-xs text-xs leading-relaxed">
                  <strong>{mod.label}</strong>
                  {mod.description ? ` — ${mod.description}` : ''}
                  {mod.covers?.length
                    ? ` — opens ${mod.covers.join(', ')}`
                    : ''}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </p>
          {/* The menu items this one checkbox opens, named on the row
              instead of repeated as rows of their own. Normal weight
              and muted: they are a description of the grant above, not
              five more things to grant. */}
          {mod.covers?.length ? (
            <p className="text-[11px] text-gray-400 font-normal mt-0.5">
              {mod.covers.join(' · ')}
            </p>
          ) : null}
        </div>
      </TableCell>
      {nonAdminRoles.map(role => {
        const roleState = modulePermissions?.[role.key];
        // "All" for the Grant all / Clear toggle is now only about
        // Menu Access — Data Access has its own axis that the admin
        // configures per module / role.
        const allMenuOn = MENU_ACTIONS.every(a => roleState?.[a]);
        const hasAnyMenuAccess = MENU_ACTIONS.some(a => roleState?.[a]);
        return (
          <TableCell key={role.key} className="border-l">
            <div className="flex items-center justify-center gap-4">
              {MENU_ACTIONS.map(action => (
                <div key={action} className="w-6 flex justify-center" title={`${role.name}: ${ACTION_LABELS[action]}`}>
                  <Checkbox
                    checked={!!roleState?.[action]}
                    onCheckedChange={() => onToggle(mod.key, role.key, action)}
                    aria-label={`${mod.label} ${role.name} ${ACTION_LABELS[action]}`}
                  />
                </div>
              ))}
              {/* Data Access checkboxes — editable. Visible only when
                  the role has at least one menu grant on this module
                  (scope without access is meaningless). Width is
                  reserved when hidden so the column stays aligned. */}
              {hasAnyMenuAccess ? (
                SCOPE_ACTIONS.map((action, idx) => (
                  <div
                    key={action}
                    className={`w-6 flex justify-center ${idx === 0 ? 'border-l pl-2 ml-1' : ''}`}
                    title={`${role.name}: ${ACTION_LABELS[action]}`}
                  >
                    <Checkbox
                      checked={!!roleState?.[action]}
                      onCheckedChange={() => onToggle(mod.key, role.key, action)}
                      aria-label={`${mod.label} ${role.name} ${ACTION_LABELS[action]}`}
                    />
                  </div>
                ))
              ) : (
                <>
                  <div className="w-6 border-l ml-1" />
                  <div className="w-6" />
                  <div className="w-6" />
                </>
              )}
            </div>
            <div className="flex justify-center items-center gap-1.5 mt-2">
              <button
                type="button"
                onClick={() => onToggleAll(mod.key, role.key, !allMenuOn)}
                className="text-[10px] text-blue-600 hover:underline"
              >
                {allMenuOn ? 'Clear' : 'Grant all'}
              </button>
              <span className="text-[10px] text-gray-300" aria-hidden>·</span>
              {/* Reset this one app for this one role — Menu AND Data
                  Access back to default. Draft only, like Grant all. */}
              <button
                type="button"
                onClick={() => onReset(mod, role)}
                className="text-[10px] text-gray-500 hover:text-blue-600 hover:underline"
                title={role.builtIn
                  ? `Reset ${mod.label} for ${role.name} to default`
                  : `Reset ${mod.label} for ${role.name} to its base role's default`}
              >
                Reset
              </button>
            </div>
          </TableCell>
        );
      })}
    </TableRow>
  );
});

/**
 * Searchable employee picker for the Create/Edit User dialog. Mirrors the
 * ApproverPicker / FlexibleWorkCard patterns: cmdk-powered fuzzy match
 * across name + empNo + department, active employees only, and the value
 * emitted is whatever the backend stores (UUID in live mode, empNo in
 * mock mode) via `e.apiId ?? e.id`.
 *
 * `takenEmployeeIds` are employees already linked to another user; they
 * are left out so one employee can't end up with two logins (the server
 * doesn't stop it). The current `value` always stays listed.
 */
function UserEmployeePicker({
  employees, deptName, value, onChange, takenEmployeeIds,
}: {
  employees: Employee[];
  deptName: (id?: string) => string;
  value: string;
  onChange: (v: string) => void;
  takenEmployeeIds?: Set<string>;
}) {
  const [open, setOpen] = useState(false);
  const active = employees.filter(e => {
    if (e.status !== 'active') return false;
    const key = (e as any).apiId ?? e.id;
    return key === value || !takenEmployeeIds?.has(key);
  });
  const selected = employees.find(e => ((e as any).apiId ?? e.id) === value);
  const selectedDept = deptName(selected?.department) || (selected?.department === '-' ? '' : selected?.department ?? '');
  const selectedLabel = selected
    ? `${selected.name} — ${selected.id}${selectedDept ? ` · ${selectedDept}` : ''}`
    : 'Select Employee';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal overflow-hidden"
          title={selected ? selectedLabel : undefined}
        >
          {/* min-w-0 lets the label shrink inside the flex row; without
              it a long "Name — EMPNO · Dept" runs past the trigger and
              overlaps the Department field beside it. */}
          <span className={`min-w-0 truncate ${selected ? '' : 'text-gray-400'}`}>
            {selectedLabel}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search name, ID, department…" />
          <CommandList>
            <CommandEmpty>No employees without a login match that.</CommandEmpty>
            <CommandGroup>
              {active.map(e => {
                const val = (e as any).apiId ?? e.id;
                const dept = deptName(e.department) || (e.department === '-' ? '' : e.department);
                const haystack = `${e.name} ${e.id} ${dept}`;
                return (
                  <CommandItem
                    key={val}
                    value={haystack}
                    onSelect={() => { onChange(val); setOpen(false); }}
                  >
                    <Check className={`mr-2 h-4 w-4 ${value === val ? 'opacity-100' : 'opacity-0'}`} />
                    <span className="flex-1 truncate">
                      {e.name} <span className="text-gray-400">— {e.id}</span>
                      {dept ? <span className="text-gray-400"> · {dept}</span> : null}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
