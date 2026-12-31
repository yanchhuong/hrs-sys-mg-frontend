/**
 * Single source of truth for the app's navigation + view registry.
 *
 * Each entry binds together a stable `id` (used for the active-view state),
 * the permission `module` it gates on (matched against role_permissions in the
 * backend), the React component to render, and the sidebar metadata
 * (label, icon, optional parent group).
 *
 * Both `<Layout>` and `<App>` consume this single list:
 *   – Layout filters it by `canView(module)` to build the sidebar.
 *   – App resolves `currentView` to the entry's component and renders it
 *     when permitted.
 *
 * To add a new page:
 *   1. Append a `NavLeaf` entry here with the right `module`.
 *   2. (No other change needed — Layout shows it, App routes to it,
 *      and the permission matrix gates it.)
 */

import { ComponentType } from 'react';
import {
  LayoutDashboard, Users, Clock, TimerIcon, DollarSign, AlertCircle,
  Minus, TrendingUp, BarChart3, Settings, Briefcase, Calculator,
  FileText, UserCheck, ShoppingCart, ReceiptText, ShoppingBag, FileMinus,
  Package, Boxes, Megaphone, History, ClipboardEdit, Wallet, ArrowLeftRight, Banknote,
  Handshake,
  ClipboardCheck, ChefHat, Stethoscope, HeartPulse, CalendarClock,
  GraduationCap, FileSpreadsheet, Percent,
  CreditCard, Home, Ticket, ArrowDownLeft,
  UserSquare2, Activity,
  Landmark, TrendingDown, Stamp, Gift, BadgePercent,
  type LucideIcon,
} from 'lucide-react';
import { lazyWithReload } from '../utils/lazyWithReload';

// v-lazy-nav-views — every view referenced from the sidebar is lazy-
// loaded. Landing / login visitors never download this code; a signed-
// in user only fetches the chunk for the leaf they actually open. The
// helper adapts NAMED exports to React.lazy's default-only contract
// AND wraps the loader in the stale-chunk auto-reload guard (see
// v-lazy-reload-guard in lazyWithReload.ts) so a user with the app
// open across a deploy gets one reload instead of a broken screen.
// App.tsx wraps ViewComponent in a <Suspense> boundary; Layout
// doesn't need one because it never mounts the view directly.
// Record<string, unknown> (not ComponentType<any>) because a view
// module is free to export other named things alongside its component
// (e.g. AllLeave.tsx also exports shared category style/label maps) —
// only the one export named below needs to actually be a component.
const lazyView = <T extends string>(
  loader: () => Promise<Record<string, unknown>>,
  name: T,
): ComponentType<any> =>
  lazyWithReload(() => loader().then(m => ({ default: m[name] as ComponentType<any> })));

const Dashboard              = lazyView(() => import('../components/views/Dashboard'),              'Dashboard');
const Employees              = lazyView(() => import('../components/views/Employees'),              'Employees');
const Attendance             = lazyView(() => import('../components/views/Attendance'),             'Attendance');
const Overtime               = lazyView(() => import('../components/views/Overtime'),               'Overtime');
const Payroll                = lazyView(() => import('../components/views/Payroll'),                'Payroll');
const BenefitCalculator      = lazyView(() => import('../components/views/BenefitCalculator'),      'BenefitCalculator');
const UserManagement         = lazyView(() => import('../components/views/UserManagement'),         'UserManagement');
const SettingsView           = lazyView(() => import('../components/views/Settings'),               'Settings');
const AllLeave               = lazyView(() => import('../components/views/AllLeave'),               'AllLeave');
const Exception              = lazyView(() => import('../components/views/Exception'),              'Exception');
const Deduction              = lazyView(() => import('../components/views/Deduction'),              'Deduction');
const Increase               = lazyView(() => import('../components/views/Increase'),               'Increase');
const AttendanceSettings     = lazyView(() => import('../components/views/AttendanceSettings'),     'AttendanceSettings');
const EmployeeSettings       = lazyView(() => import('../components/views/EmployeeSettings'),       'EmployeeSettings');
const PayrollCategorySettings = lazyView(() => import('../components/views/PayrollCategorySettings'), 'PayrollCategorySettings');
const Reports                = lazyView(() => import('../components/views/Reports'),                'Reports');
const Customers              = lazyView(() => import('../components/views/Customers'),              'Customers');
const Vendors                = lazyView(() => import('../components/views/Vendors'),                'Vendors');
const Invoices               = lazyView(() => import('../components/views/Invoices'),               'Invoices');
const POS                    = lazyView(() => import('../components/views/POS'),                    'POS');
const OrderQueue             = lazyView(() => import('../components/views/OrderQueue'),             'OrderQueue');
const Quotations             = lazyView(() => import('../components/views/Quotations'),             'Quotations');
const Vouchers               = lazyView(() => import('../components/views/Vouchers'),               'Vouchers');
const Loyalty                = lazyView(() => import('../components/views/Loyalty'),                'Loyalty');
const Promotions             = lazyView(() => import('../components/views/Promotions'),             'Promotions');
const Commission             = lazyView(() => import('../components/views/Commission'),             'Commission');
const InvoiceTemplates       = lazyView(() => import('../components/views/InvoiceTemplates'),       'InvoiceTemplates');
const Bills                  = lazyView(() => import('../components/views/Bills'),                  'Bills');
const Receipts               = lazyView(() => import('../components/views/Receipts'),               'Receipts');
const PaymentPlans           = lazyView(() => import('../components/views/PaymentPlans'),           'PaymentPlans');
const PaymentCollections     = lazyView(() => import('../components/views/PaymentCollections'),     'PaymentCollections');
const Property               = lazyView(() => import('../components/views/Property'),               'Property');
const Bookings               = lazyView(() => import('../components/views/Bookings'),               'Bookings');
const Items                  = lazyView(() => import('../components/views/Items'),                  'Items');
const StockMovements         = lazyView(() => import('../components/views/StockMovements'),         'StockMovements');
const Transactions           = lazyView(() => import('../components/views/Transactions'),           'Transactions');
const CashAdvances           = lazyView(() => import('../components/views/CashAdvances'),           'CashAdvances');
const Approvals              = lazyView(() => import('../components/views/Approvals'),              'Approvals');
const TaxDeclarationsView    = lazyView(() => import('../components/views/TaxDeclarationsView'),    'TaxDeclarationsView');
const Encounters             = lazyView(() => import('../components/views/Encounters'),             'Encounters');
const Patients               = lazyView(() => import('../components/views/Patients'),               'Patients');
const Students               = lazyView(() => import('../components/views/Students'),               'Students');
const Enrollments            = lazyView(() => import('../components/views/Enrollments'),            'Enrollments');
// V-library-membership — leaves under the top-level Membership group.
// Books stays around so ReadingTracking's book picker + inline
// creation can reach it, but it's not a sidebar leaf on its own.
const Members                = lazyView(() => import('../components/views/library/Members'),        'Members');
const PaymentHistory         = lazyView(() => import('../components/views/library/PaymentHistory'), 'PaymentHistory');
const ReadingTracking        = lazyView(() => import('../components/views/library/ReadingTracking'),'ReadingTracking');
const Attendances            = lazyView(() => import('../components/views/Attendances'),            'Attendances');
const Appointments           = lazyView(() => import('../components/views/Appointments'),           'Appointments');
const StockAdjustments       = lazyView(() => import('../components/views/StockAdjustments'),       'StockAdjustments');
const StockCounts            = lazyView(() => import('../components/views/StockCounts'),            'StockCounts');
const Consignment            = lazyView(() => import('../components/views/Consignment'),            'Consignment');
const FixedAssets            = lazyView(() => import('../components/views/FixedAssets'),            'FixedAssets');
const AssetDepreciation      = lazyView(() => import('../components/views/AssetDepreciation'),      'AssetDepreciation');
const Announcements          = lazyView(() => import('../components/views/Announcements'),          'Announcements');
const SaleLedger             = lazyView(() => import('../components/views/LedgerReport'),           'SaleLedger');
const PurchaseLedger         = lazyView(() => import('../components/views/LedgerReport'),           'PurchaseLedger');
const ProfitLossReport       = lazyView(() => import('../components/views/ProfitLossReport'),       'ProfitLossReport');
const AssetReports           = lazyView(() => import('../components/views/AssetReports'),           'AssetReports');
const EFilingJournal         = lazyView(() => import('../components/views/EFilingJournal'),         'EFilingJournal');
const EFilingHistory         = lazyView(() => import('../components/views/EFilingHistory'),         'EFilingHistory');
// Offices + QrDisplay are no longer registered as standalone leaves.
// Both are reached through popups on the Attendance page:
//   • Offices  → the gear-icon "Manage Offices" dialog
//   • QrDisplay → the per-row "View QR" dialog inside Manage Offices
// Offices lives under views/ for OfficesDialog; the QR popup is
// QrDisplayDialog, self-contained.

export interface NavLeaf {
  id: string;
  /** Translation key for the sidebar label. */
  labelKey: string;
  icon: LucideIcon;
  /** Permission module key (matches backend `role_permissions.module`). */
  module: string;
  /** Optional: the key the VIEW permission is read from, when it is
   *  not {@link #module}. Exactly one leaf needs this today —
   *  Expense is installed as `expenses` (V201 dropped `receipt`
   *  from module_assignments) but its API authorizes on `receipt`,
   *  which is also the key the Permission Matrix row writes. Without
   *  the split the matrix's Expense checkboxes had no effect on
   *  whether the menu item appeared. `module` stays the install
   *  gate; this is the permission gate. */
  permission?: string;
  component: ComponentType;
  /** Optional group id — leaves with the same group are nested in the sidebar. */
  group?: string;
  /** Optional initial view for components that render multiple
   *  sub-pages (currently just Reports). Lets one component back
   *  several sidebar leaves without duplicating the data-fetch. */
  initialView?: string;
  /** When true, the leaf is reachable via `currentView` state +
   *  programmatic onNavigate() but is NOT rendered in the sidebar.
   *  Used for sub-pages reached from a parent page's "Settings"
   *  menu (e.g. Offices + QR Display launched from the Attendance
   *  page's gear icon). */
  hideFromSidebar?: boolean;
  /** Optional additional permission modules — leaf is visible ONLY
   *  when the role can view ALL of these (AND-semantics) on top of
   *  the primary {@link #module}. Use for sub-settings whose existence
   *  is meaningful only if the parent module is also granted: e.g.
   *  Attendance Settings (settings + attendance), Employee Settings
   *  (settings + employees). */
  requireAlso?: string[];
  /** Optional tenant-feature gate resolved at render time in Layout.
   *  Unlike {@link #module} (role + tenant module catalog), this
   *  reads from `tenantFeatures` on {@code /me/modules}. Currently
   *  only {@code 'has-active-agency'} is defined — leaves the tenant
   *  should see only when an agency is actively serving them. */
  requireFeature?: 'has-active-agency';
}

export interface NavGroup {
  id: string;
  labelKey: string;
  icon: LucideIcon;
}

/** Sidebar groups (collapsible parent menus). */
export const NAV_GROUPS: NavGroup[] = [
  { id: 'time-tracking',  labelKey: 'nav.time_tracking', icon: Clock },
  { id: 'payroll-mgmt',   labelKey: 'nav.payroll_mgmt',  icon: DollarSign },
  { id: 'sales-group',    labelKey: 'nav.sales',         icon: ShoppingCart },
  { id: 'receivables-group', labelKey: 'nav.receivables', icon: CreditCard },
  // v-marketing-loyalty-app — Customer Marketing. Its own group, not a
  // Sale leaf: Sale records what a customer already bought, Marketing
  // decides what makes them come back, and the two answer to different
  // people. Loyalty opens it; Promotion and Segments join it next, each
  // with its own module key so a tenant can take one without the rest.
  // Auto-hides when none of them is installed, like the other
  // single-vertical groups.
  { id: 'marketing-group', labelKey: 'nav.marketing',   icon: Megaphone },
  { id: 'purchases',      labelKey: 'nav.purchases',     icon: ShoppingBag },
  { id: 'stock-group',    labelKey: 'nav.stock',         icon: Boxes },
  // v-fixed-assets — company property, its own group rather than a
  // Stock leaf: an asset is not inventory and the two must not read
  // as variations of the same list.
  { id: 'assets-group',   labelKey: 'nav.assets',        icon: Landmark },
  { id: 'cashflow-group', labelKey: 'nav.cashflow',      icon: Wallet },
  // Healthcare — Hospital Business Base (V181). All leaves gate on
  // their own module keys; when a tenant hasn't enabled any of them
  // (i.e. Business Base isn't Hospital), Layout auto-hides the whole
  // group. Same collapsed-when-empty behaviour as Stock / Cashflow.
  { id: 'healthcare-group', labelKey: 'nav.healthcare',    icon: HeartPulse },
  // Education — School Business Base. Auto-hides when the tenant
  // has no School modules enabled; same collapsed-when-empty
  // behaviour as Healthcare.
  { id: 'education-group', labelKey: 'nav.education',    icon: GraduationCap },
  // V-library-membership — Membership vertical. Auto-hides when the
  // tenant doesn't have any of the three modules enabled; same
  // collapsed-when-empty behaviour as the other vertical groups above.
  { id: 'library-group',   labelKey: 'nav.library',      icon: UserSquare2 },
  // v-efiling-journals — Cambodia GDT filing. Its own group rather
  // than a Reports leaf: a report is something you read, and these
  // produce a document you submit to a tax authority and then have to
  // live with. Auto-hides when the tenant has not installed efiling,
  // like the other single-module groups.
  { id: 'efiling-group',  labelKey: 'nav.efiling',       icon: Stamp },
  { id: 'reports-group',  labelKey: 'nav.reports',       icon: BarChart3 },
  { id: 'settings-group', labelKey: 'nav.setting',       icon: Settings },
];

/** All views the app exposes. Order here drives the order in the sidebar. */
export const NAV_LEAVES: NavLeaf[] = [
  { id: 'dashboard',          labelKey: 'nav.home',                  icon: LayoutDashboard, module: 'dashboard',       component: Dashboard },
  { id: 'employees',          labelKey: 'nav.employee',              icon: Users,           module: 'employees',       component: Employees },
  { id: 'announcements',      labelKey: 'nav.announcements',         icon: Megaphone,       module: 'announcements',   component: Announcements },

  { id: 'attendance',         labelKey: 'nav.attendance',            icon: Clock,           module: 'attendance',      component: Attendance,    group: 'time-tracking' },
  { id: 'overtime',           labelKey: 'nav.overtime',              icon: TimerIcon,       module: 'overtime',        component: Overtime,      group: 'time-tracking' },
  { id: 'all-leave',          labelKey: 'nav.allleave',              icon: AlertCircle,     module: 'all-leave',       component: AllLeave,      group: 'time-tracking' },
  { id: 'exception',          labelKey: 'nav.exception',             icon: AlertCircle,     module: 'exception',       component: Exception,     group: 'time-tracking' },
  // QR-attendance (V116) is *not* registered here. Office CRUD lives
  // in the OfficesDialog popup launched from the Attendance gear
  // icon, and the per-office QR lives in the QrDisplayDialog popup
  // launched from each row inside that dialog. No leaf needed.

  { id: 'payroll',            labelKey: 'nav.payroll',               icon: DollarSign,      module: 'payroll',            component: Payroll,           group: 'payroll-mgmt' },
  { id: 'benefit-calculator', labelKey: 'nav.benefit_calculator',    icon: Calculator,      module: 'benefit-calculator', component: BenefitCalculator, group: 'payroll-mgmt' },
  { id: 'increase',           labelKey: 'nav.increase',              icon: TrendingUp,      module: 'increase',        component: Increase,          group: 'payroll-mgmt' },
  { id: 'deduction',          labelKey: 'nav.deduction',             icon: Minus,           module: 'deduction',       component: Deduction,         group: 'payroll-mgmt' },

  { id: 'customers',         labelKey: 'nav.customers',              icon: UserCheck,       module: 'customer',           component: Customers,                group: 'sales-group' },
  { id: 'quotations',        labelKey: 'nav.quotations',             icon: FileText,        module: 'quotation',          component: Quotations,               group: 'sales-group' },
  { id: 'invoices',          labelKey: 'nav.invoices',               icon: ReceiptText,     module: 'invoice',            component: Invoices,                 group: 'sales-group' },
  // POS (V130). Counter-style sale that spawns a Commercial / Tax
  // invoice on checkout — sits next to Invoices so the cashier can
  // jump between counter sales and the invoice ledger without
  // switching context.
  { id: 'pos',               labelKey: 'nav.pos',                    icon: ShoppingCart,    module: 'pos',                component: POS,                      group: 'sales-group' },
  // v-order-queue (V452) — the kitchen's own app: paid orders as receipt
  // cards, Start → Progress → Ready → Served. Own module, apart from POS.
  { id: 'order-queue',       labelKey: 'nav.order_queue',            icon: ChefHat,         module: 'order_queue',        component: OrderQueue,               group: 'sales-group' },
  { id: 'vouchers',          labelKey: 'nav.vouchers',               icon: FileText,        module: 'voucher',            component: Vouchers,                 group: 'sales-group' },
  // v-commission-mvp — sales-commission REPORT (accrued per seller +
  // Settlement tab). The Commission Plans configuration lives in POS
  // → Settings → Commission Plans; only the report belongs in the
  // sidebar. Reuses the `invoice` module gate so tenants with a Sale
  // side see it.
  { id: 'commission',        labelKey: 'nav.commission',             icon: Percent,         module: 'commission',         component: Commission,               group: 'sales-group' },
  // Consignment lives under Sale next to Commission — same UX
  // shape (two tabs: report + settlement) and the same operator
  // mental model ("money owed to X because of what we sold").
  // Was originally under Stock; moved 2026-08-07 so Sale-side
  // operators find it where they'd expect.
  { id: 'consignment',       labelKey: 'nav.consignment',            icon: Handshake,       module: 'consignment',        component: Consignment,              group: 'sales-group' },
  // v-invoice-template-mvp — per-tenant custom invoice / receipt
  // layouts. Sits under Sale next to Commission; own module key
  // `invoice_template` (V256) so tenants can toggle it independently
  // of the Invoice module.
  { id: 'invoice-templates', labelKey: 'nav.templates',              icon: FileText,        module: 'invoice_template',   component: InvoiceTemplates,         group: 'sales-group' },
  // v-marketing-loyalty-app — Loyalty was a POS Settings section until
  // 2026-12-31. It is its own app now, under Customer Marketing: a
  // rewards programme is a liability to customers and a decision the
  // business makes, not a till preference, and it needs a permission
  // of its own so a shop supervisor can run it without being made a
  // manager of everything else.
  { id: 'loyalty',           labelKey: 'nav.loyalty',                icon: Gift,            module: 'loyalty',            component: Loyalty,                  group: 'marketing-group' },
  // v-marketing-promotion (V472) — short-run offers that come off the
  // price at the till. Its own module key, so a shop can run campaigns
  // without running a points programme, or the other way round.
  { id: 'promotions',        labelKey: 'nav.promotions',             icon: BadgePercent,    module: 'promotion',          component: Promotions,               group: 'marketing-group' },

  // Receivables — Payment Plans / Business Agreements. Each leaf has
  // its own module key so Super Admin can promote them independently
  // (see V251 migration). Auto-hides for tenants without any of the
  // four keys enabled, matching the Stock / Cashflow behaviour.
  // v-receivables-order — Plans → Booking → Property → Collections
  // mirrors the operational flow: sign up a recurring plan OR take a
  // one-shot booking, both drawing from the Property catalogue, with
  // Collections as the receipts ledger at the end.
  { id: 'payment-plans',       labelKey: 'nav.receivables.plans',        icon: CreditCard,     module: 'payment_plan',         component: PaymentPlans,       group: 'receivables-group' },
  // v-booking-mvp (V288) — one-time purchase against the Property
  // catalogue. Own module key so Super Admin can gate it separately.
  { id: 'booking',             labelKey: 'nav.receivables.booking',      icon: Ticket,         module: 'booking',              component: Bookings,           group: 'receivables-group' },
  // v-property-move — Property catalogue (V287). Was the "Items"
  // tab of the Payment Plans settings dialog; promoted to its own
  // page under Receivables so operators can curate the picker
  // outside the Plans flow and Super Admin can gate it separately.
  { id: 'property',            labelKey: 'nav.receivables.property',     icon: Home,           module: 'property',             component: Property,           group: 'receivables-group' },
  // v-collections-income — receipts ledger (Plan payments + paid
  // Bookings). Icon matches the in-page header (ArrowDownLeft
  // conveys "cash coming in"); previously AlertTriangle, a
  // holdover from when this page was the aging/overdue report.
  { id: 'payment-collections', labelKey: 'nav.receivables.collections',  icon: ArrowDownLeft,  module: 'payment_collection',   component: PaymentCollections, group: 'receivables-group' },

  { id: 'vendors',           labelKey: 'nav.vendors',                icon: UserCheck,       module: 'vendor',             component: Vendors,                  group: 'purchases' },
  { id: 'bills',             labelKey: 'nav.bills',                  icon: FileMinus,       module: 'bill',               component: Bills,                    group: 'purchases' },
  // V201 dropped the 'receipt' row from module_assignments — the
  // Expense page is now gated by the parent 'expenses' module only.
  // Using 'receipt' here would leave the nav item hidden even after
  // a tenant installs the Expense app from the marketplace.
  { id: 'receipts',          labelKey: 'nav.receipts',               icon: FileText,        module: 'expenses',           permission: 'receipt', component: Receipts,     group: 'purchases' },

  { id: 'items',             labelKey: 'nav.items',                  icon: Package,         module: 'stock',              component: Items,                    group: 'stock-group' },
  { id: 'stock-movement',    labelKey: 'nav.stock.movement',         icon: History,         module: 'movement',           component: StockMovements,           group: 'stock-group' },
  { id: 'stock-adjustment',  labelKey: 'nav.stock.adjustment',       icon: ClipboardEdit,   module: 'adjustment',         component: StockAdjustments,         group: 'stock-group' },
  // v-stock-count-phase1 — physical verification. Sits after
  // Adjustment because that is the order of the work: you count, then
  // approving the count produces the adjustment.
  { id: 'stock-count',       labelKey: 'nav.stock.count',            icon: ClipboardCheck,  module: 'stock_count',        component: StockCounts,              group: 'stock-group' },
  { id: 'fixed-assets',      labelKey: 'nav.assets.register',        icon: Landmark,        module: 'fixed_asset',        component: FixedAssets,              group: 'assets-group' },
  { id: 'asset-depreciation', labelKey: 'nav.assets.depreciation',   icon: TrendingDown,    module: 'asset_depreciation', component: AssetDepreciation,        group: 'assets-group' },
  { id: 'transactions',      labelKey: 'nav.cashflow.transactions',  icon: ArrowLeftRight,  module: 'transaction',        component: Transactions,             group: 'cashflow-group' },
  { id: 'cash-advances',     labelKey: 'nav.cashflow.advance',       icon: Banknote,        module: 'cashadvance',        component: CashAdvances,             group: 'cashflow-group' },
  // Hospital Business Base leaves (V181 / v-hospital-fe +
  // v-hospital-patients-view). Each gates on its own module key —
  // a POS-only tenant sees none of them and the healthcare-group
  // header hides.
  //
  // Patients is a Hospital-branded lens over the {@code customer}
  // module — same data as the Sale > Customers leaf, different
  // labeling. Gated on 'encounter' (not 'customer') so it only
  // appears when Hospital Base is on; the Sale > Customers leaf
  // stays visible for POS tenants who need the retail terminology.
  { id: 'patients',          labelKey: 'nav.patients',               icon: Users,           module: 'encounter',          component: Patients,                 group: 'healthcare-group' },
  { id: 'encounters',        labelKey: 'nav.encounters',             icon: Stethoscope,     module: 'encounter',          component: Encounters,               group: 'healthcare-group' },
  { id: 'appointments',      labelKey: 'nav.appointments',           icon: CalendarClock,   module: 'appointment',        component: Appointments,             group: 'healthcare-group' },
  // Education — School Business Base (v-school-students). Students
  // is a School-branded lens over the customers table, same pattern
  // as Patients. Gates on 'enrollment' — the School Base activator
  // module. Enrollments + Classes + tuition-invoice conversion land
  // in later versions.
  { id: 'students',          labelKey: 'nav.students',               icon: GraduationCap,   module: 'enrollment',         component: Students,                 group: 'education-group' },
  // Classes no longer surfaces as its own sidebar entry — as of
  // v-class-time-slots-and-popups it's managed through the
  // Enrollment Settings dialog (Classes tab). Kept the component
  // + module gate around in case we want it back later.
  // Enrollments — student ↔ class link + tuition invoice flow
  // (v-school-enrollment). Gated on the same `enrollment` module
  // as Students since they share a workflow.
  { id: 'enrollments',       labelKey: 'nav.enrollments',            icon: ClipboardCheck,  module: 'enrollment',         component: Enrollments,              group: 'education-group' },
  // Attendance — per-session student attendance grid
  // (v-attendance-module). Gates on 'class-attendance' — a distinct
  // key from the HR 'attendance' module so the two toggles don't
  // collide (v-education-attendance-split-from-hr).
  { id: 'attendances',       labelKey: 'nav.attendances',            icon: CalendarClock,   module: 'class-attendance',   component: Attendances,              group: 'education-group' },
  // V-library-membership — Library vertical leaves. Members reuses
  // the customer primitive (kind='member'); Books reuses stock_items
  // (type='book'); Reading Tracking is a new transactional table.
  { id: 'library-members',   labelKey: 'nav.libraryMembers',         icon: UserSquare2,     module: 'member',             component: Members,                  group: 'library-group' },
  // Payment History — the old Books leaf slot. Membership renewal
  // invoices land in Sales → Invoices; this page consolidates the
  // resulting payments for the membership vertical. Gates on `book`
  // so the matrix row labeled "Payment History" directly controls
  // this leaf's visibility (v-membership-permission-matrix); the
  // `book` gate also covers the inline Add-book popup that lives on
  // the Activity page.
  { id: 'library-books',     labelKey: 'nav.libraryBooks',           icon: ReceiptText,     module: 'book',               component: PaymentHistory,           group: 'library-group' },
  // v-activity-view-only — Activity leaf shows whenever `reading:view`
  // is granted. Missing `member:view` / `book:view` no longer hides
  // the leaf; instead the page renders in read-only mode (list works,
  // "+ New Activity" is disabled) so a role granted read-only reading
  // access still lands on a usable page.
  { id: 'library-reading',   labelKey: 'nav.libraryReading',         icon: Activity,        module: 'reading',            component: ReadingTracking,          group: 'library-group' },
  { id: 'approvals',         labelKey: 'nav.approvals',              icon: ClipboardCheck,  module: 'approval',           component: Approvals },
  // v-agency-fe-9 — read-only view of the agency's tax
  // declaration pipeline for this tenant. Complements the
  // calendar (which shows filed / due state) with the
  // workflow behind each filing (draft → submitted → accepted).
  { id: 'tax-declarations',  labelKey: 'nav.taxDeclarations',        icon: FileSpreadsheet, module: 'settings',           component: TaxDeclarationsView, requireFeature: 'has-active-agency' },
  // Warehouse CRUD lives inside Item Settings → Warehouse section
  // (the gear popup on the Items page). No standalone sidebar leaf —
  // one surface is enough; duplicating both was confusing.

  // Reports sits just above Settings (moved from under Payroll so it
  // no longer lands right below Dashboard for Sale-only tenants).
  // Reports has been split into one leaf per sub-module (V77). Each
  // leaf's `module` is the sub-module key so the Permission Matrix
  // gates them independently (a custom role can be granted Attendance
  // Report but not Compliance). Same key drives both gates: canView
  // (role permission) AND isModuleAvailable (tenant catalog).
  { id: 'attendance-report', labelKey: 'nav.reports.attendance',     icon: Clock,           module: 'attendance-report',  component: Reports, group: 'reports-group', initialView: 'attendance' },
  { id: 'payroll-report',    labelKey: 'nav.reports.payroll',        icon: DollarSign,      module: 'payroll-report',     component: Reports, group: 'reports-group', initialView: 'payroll' },
  { id: 'compliance-report', labelKey: 'nav.reports.compliance',     icon: FileText,        module: 'compliance',         component: Reports, group: 'reports-group', initialView: 'compliance' },
  // Sale / Purchase Ledger reports — gated by the parent module
  // (`invoice` / `bill`) so they show up whenever Super Admin has
  // enabled the Sale or Purchase side for the tenant, without
  // needing a separate flag in the tenant module catalog.
  // v-report-leaves-first-class — each report leaf gates on its own
  // permission key now (V267 seeded these for existing tenants that
  // already had invoice/bill grants).
  { id: 'sale-ledger',       labelKey: 'nav.reports.sale_ledger',     icon: FileText,        module: 'sale-ledger',        component: SaleLedger,     group: 'reports-group' },
  { id: 'purchase-ledger',   labelKey: 'nav.reports.purchase_ledger', icon: FileText,        module: 'purchase-ledger',    component: PurchaseLedger, group: 'reports-group' },
  // Profit & Loss — pulls income from the Sale side and expenses from
  // the Purchase side. Gated on `invoice` for visibility (matches Sale
  // Ledger); the backend additionally requires bill.view so a Sales-
  // only user can't see the expense numbers.
  // v-report-leaves-first-class — P&L gates on its own key now.
  // requireAlso dropped: the endpoint's OR clause accepts the
  // profit-loss key on its own (no need to also have invoice + bill).
  { id: 'profit-loss',       labelKey: 'nav.reports.profit_loss',     icon: TrendingUp,      module: 'profit-loss',        component: ProfitLossReport, group: 'reports-group' },
  { id: 'asset-reports',     labelKey: 'nav.reports.assets',          icon: Landmark,        module: 'fixed_asset',        component: AssetReports,     group: 'reports-group' },

  // v-efiling-journals / v-efiling-wht-salary — one component serves
  // all four sheets; they differ only in which documents they read
  // and which legend applies, so initialView picks the category.
  { id: 'efiling-sales',     labelKey: 'nav.efiling.sales',           icon: ReceiptText,     module: 'efiling',            component: EFilingJournal,   group: 'efiling-group', initialView: 'sales_journal' },
  { id: 'efiling-purchase',  labelKey: 'nav.efiling.purchase',        icon: ShoppingBag,     module: 'efiling',            component: EFilingJournal,   group: 'efiling-group', initialView: 'purchase_journal' },
  { id: 'efiling-wht',       labelKey: 'nav.efiling.withholding',     icon: Percent,         module: 'efiling',            component: EFilingJournal,   group: 'efiling-group', initialView: 'withholding_journal' },
  { id: 'efiling-salary',    labelKey: 'nav.efiling.salary',          icon: Banknote,        module: 'efiling',            component: EFilingJournal,   group: 'efiling-group', initialView: 'salary_journal' },
  { id: 'efiling-history',   labelKey: 'nav.efiling.history',         icon: History,         module: 'efiling',            component: EFilingHistory,   group: 'efiling-group' },

  { id: 'settings',           labelKey: 'nav.setting.general',       icon: Settings,        module: 'settings',        component: SettingsView,            group: 'settings-group' },
  // Attendance / Employee Settings only make sense when the role
  // actually has the corresponding business module — there's no
  // attendance to configure if you can't see Attendance. Gated on
  // BOTH settings + the parent module via requireAlso (AND-semantics).
  { id: 'attendance-settings',labelKey: 'nav.setting.attendance',    icon: Clock,           module: 'settings',        component: AttendanceSettings,      group: 'settings-group', requireAlso: ['attendance'] },
  { id: 'employee-settings',  labelKey: 'nav.setting.empset',        icon: Briefcase,       module: 'settings',        component: EmployeeSettings,        group: 'settings-group', requireAlso: ['employees'] },
  { id: 'user-management',    labelKey: 'nav.setting.usermgmt',      icon: Users,           module: 'user-management', component: UserManagement,          group: 'settings-group' },
  { id: 'payroll-categories', labelKey: 'nav.setting.payrollcat',    icon: DollarSign,      module: 'settings',        component: PayrollCategorySettings, group: 'settings-group', requireAlso: ['payroll'] },
];

/** Map for O(1) lookup by id. */
export const NAV_BY_ID: Record<string, NavLeaf> = NAV_LEAVES.reduce((acc, l) => {
  acc[l.id] = l;
  return acc;
}, {} as Record<string, NavLeaf>);
