export type Role = "branch_user" | "reviewer" | "management" | "admin";
export type SubmissionStatus = "draft" | "submitted" | "queried" | "returned" | "approved";
export type RowStatus = SubmissionStatus | "pending" | "overdue";
export type SubmissionSource = "manual" | "import" | "pos";

export interface Branch {
  id: number;
  code: string;
  name: string;
  region: string | null;
  address?: string | null;
  manager_name?: string | null;
  phone?: string | null;
  daily_target?: string | null;
  pos_enabled: boolean;
  active: boolean;
  opened_on?: string | null;
  retired_on?: string | null;
  retire_reason?: string | null;
}

export interface User {
  id: number;
  username: string;
  full_name: string;
  email: string | null;
  role: Role;
  branch_id: number | null;
  branch: Branch | null;
  active: boolean;
  must_change_password?: boolean;
  last_login_at: string | null;
}

export interface UserBrief {
  id: number;
  full_name: string;
  username: string;
}

export interface Line {
  id?: number;
  currency: string;
  category: string;
  payment_channel: string;
  gross_amount: string;
  refunds: string;
  net_amount?: string;
  transaction_count: number | null;
  fx_rate?: string;
  reporting_amount?: string;
}

export interface LineInput {
  currency: string;
  category: string;
  payment_channel: string;
  gross_amount: string;
  refunds: string;
  transaction_count: string;
}

export interface Submission {
  id: number;
  reference: string;
  branch: Branch;
  reporting_date: string;
  status: SubmissionStatus;
  source: SubmissionSource;
  version: number;
  reporting_currency: string;
  total_reporting: string;
  gross_reporting: string;
  refunds_reporting: string;
  totals_by_currency: Record<string, string> | null;
  transaction_count: number | null;
  customer_count: number | null;
  staff_on_duty: number | null;
  trading_hours: string | null;
  opening_time: string | null;
  closing_time: string | null;
  source_reference: string | null;
  comments: string | null;
  submitted_by: UserBrief;
  submitted_at: string;
  updated_at: string;
  reviewed_by: UserBrief | null;
  reviewed_at: string | null;
  review_note: string | null;
  reconciled_at: string | null;
  reconciliation_reference: string | null;
  reconciled_amount: string | null;
  lines: Line[];
}

export interface Revision {
  version: number;
  total_reporting: string;
  snapshot: { lines?: Line[]; totals_by_currency?: Record<string, string>; [k: string]: unknown };
  reason: string | null;
  changed_by: UserBrief;
  changed_at: string;
}

export interface SubmissionDetail extends Submission {
  revisions: Revision[];
}

export interface SubmissionPage {
  items: Submission[];
  total: number;
}

export interface BranchRow {
  branch: Branch;
  amount: string;
  by_currency: Record<string, string>;
  status: RowStatus;
  submission_id: number | null;
  reference: string | null;
  submitted_at: string | null;
  submitted_by: string | null;
  online: boolean;
  pos_live: string | null;
  pos_transactions: number | null;
  target: string | null;
  attainment: number | null;
}

export interface TrendPoint {
  date: string;
  amount: string;
  approved_amount: string;
  branches_reported: number;
}

export interface Presence {
  connections: number;
  branches_online: number[];
  head_office_online: number;
}

export interface RateInfo {
  rate: string | null;
  rate_date: string | null;
  source: string | null;
}

export interface Dashboard {
  date: string;
  today: string;
  deadline: string;
  past_deadline: boolean;
  currency: string;
  total: string;
  approved_total: string;
  pos_live_total: string;
  by_currency: Record<string, string>;
  rates: Record<string, RateInfo>;
  branches_total: number;
  branches_reported: number;
  awaiting_review: number;
  queried: number;
  overdue: number;
  week_to_date: string;
  month_to_date: string;
  previous_day_total: string;
  target_total: string | null;
  rows: BranchRow[];
  trend: TrendPoint[];
  presence: Presence;
  feeds?: { period: string; produced: number; bought: number; distributed: number; sold: number; intake: number; bought_share_pct: number; sold_value: number; bought_value: number; top_categories: { category: string; produced: number; bought: number; distributed: number; sold: number }[] } | null;
}

export interface ReportRow {
  period: string;
  period_start: string;
  period_end: string;
  branch: Branch | null;
  submissions: number;
  approved: number;
  amount: string;
  approved_amount: string;
  gross: string;
  refunds: string;
  transactions: number;
  by_currency: Record<string, string>;
}

export interface Report {
  granularity: string;
  date_from: string;
  date_to: string;
  currency: string;
  rows: ReportRow[];
  by_category: { group: string; value: number }[];
  by_channel: { group: string; value: number }[];
  by_currency: { group: string; value: number; native: number; share: number }[];
  grand_total: string;
  grand_approved: string;
  grand_gross: string;
  grand_refunds: string;
  grand_transactions: number;
}

export interface AuditEntry {
  id: number;
  at: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: number | null;
  branch_id: number | null;
  summary: string;
  details: Record<string, unknown> | null;
  ip_address: string | null;
}

export interface Notification {
  id: number;
  created_at: string;
  kind: string;
  title: string;
  message: string;
  ref_date: string | null;
  submission_id: number | null;
  branch_id: number | null;
  read: boolean;
}

export interface Config {
  setup_complete: boolean;
  organisation_name: string;
  trading_name: string;
  registration_number: string;
  tax_number: string;
  vat_number: string;
  address: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  website: string;
  logo_url: string | null;
  logo_dark_url?: string | null;
  fiscal_year_start_month: number;
  reporting_currency: string;
  currencies: string[];
  categories: string[];
  channels: string[];
  product_categories?: string[];
  units?: string[];
  deadline_time: string;
  pos_auto_close: boolean;
  require_source_reference: boolean;
  analytics_window_days: number;
  forecast_horizon_days: number;
  timezone: string;
  ai_enabled: boolean;
  ai_model: string | null;
}

export interface Branding {
  organisation_name: string;
  trading_name: string;
  logo_url: string | null;
  logo_dark_url?: string | null;
  reporting_currency: string;
  app_name: string;
  setup_complete: boolean;
}

export interface SetupStatus {
  setup_complete: boolean;
  has_users: boolean;
  organisation_name: string;
  logo_url: string | null;
  demo_available: boolean;
}

export interface Rate {
  id: number;
  currency: string;
  rate_date: string;
  rate: string;
  source: string;
  note: string | null;
  created_at: string;
}

export interface ApiKey {
  id: number;
  name: string;
  prefix: string;
  branch_id: number | null;
  branch: Branch | null;
  scopes: string[];
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  request_count: number;
}

export interface PosTransaction {
  id: number;
  branch_id: number;
  external_id: string;
  occurred_at: string;
  business_date: string;
  currency: string;
  amount: string;
  payment_channel: string;
  category: string;
  terminal_id: string | null;
  cashier: string | null;
  items: { name?: string; sku?: string; qty?: number; unit_price?: number }[] | null;
}

export interface PosSummary {
  branch: Branch;
  business_date: string;
  transactions: number;
  refunds: number;
  by_currency: Record<string, string>;
  total_reporting: string;
  last_transaction_at: string | null;
  submission_id: number | null;
  submission_status: string | null;
  rates: Record<string, RateInfo>;
}

export interface ImportPreview {
  batch_id: number;
  kind: string;
  filename: string;
  rows_total: number;
  rows_valid: number;
  rows_invalid: number;
  errors: { row: number; field: string; message: string }[];
  sample: Record<string, unknown>[];
  summary: Record<string, unknown>;
}

export interface ImportHistory {
  id: number;
  kind: string;
  filename: string;
  status: string;
  created_at: string;
  rows_total: number;
  rows_valid: number;
  rows_invalid: number;
  result: Record<string, unknown> | null;
}

export interface Narrative {
  narrative: string;
  model: string | null;
  cached: boolean;
  generated_at: string;
  ai_enabled: boolean;
}

export interface LeagueRow {
  rank?: number;
  branch_id: number;
  branch: string;
  code: string;
  region?: string | null;
  total: number;
  share_pct: number;
  avg_per_day?: number | null;
  median_per_day?: number | null;
  volatility_cv_pct?: number | null;
  growth_28d_pct?: number | null;
  days_reported: number;
  coverage_pct: number;
  on_time_pct?: number | null;
  approved_pct?: number | null;
  queried_or_returned?: number;
  avg_approval_lag_h?: number | null;
  amendment_rate_pct?: number | null;
  daily_target?: number | null;
  target_attainment_pct?: number | null;
  avg_ticket?: number | null;
  refund_rate_pct?: number | null;
  pos_share_pct?: number | null;
  note?: string;
}

export interface Anomaly {
  branch_id: number;
  branch: string;
  date: string;
  amount: number;
  expected: number;
  deviation_pct: number | null;
  robust_z: number;
  direction: "spike" | "dip";
  weekday: string;
}

export interface Metrics {
  as_of: string;
  window_days: number;
  window_start: string;
  currency: string;
  scope: string;
  branches_in_scope: number;
  submissions_in_window: number;
  data_quality: Record<string, unknown>;
  headline: Record<string, any>;
  periods: Record<string, any>;
  branches: LeagueRow[];
  concentration: Record<string, any>;
  mix: { category?: MixRow[]; channel?: MixRow[] };
  fx: { reporting_currency: string; currencies: { currency: string; native_total: number; reporting_total: number; share_pct: number; avg_rate_used: number }[]; rate_moves?: Record<string, any> };
  anomalies: Anomaly[];
  compliance: Record<string, any>;
  forecast: {
    ok: boolean;
    reason?: string;
    method?: string;
    training_days?: number;
    trend_pct_per_week?: number;
    sigma?: number;
    seasonal_index?: Record<string, number>;
    forecast?: { date: string; point: number; low80: number; high80: number }[];
    fitted?: { date: string; actual: number; fitted: number }[];
    history?: { date: string; amount: number }[];
    backtest?: Record<string, any>;
    horizon_days?: number;
    next_7_days_point?: number;
    next_7_days_vs_last_7_pct?: number;
  };
  month_projection: Record<string, any>;
  integrity: Record<string, any>;
}

export interface MixRow {
  group: string;
  amount: number;
  share_pct: number;
  prior_share_pct: number | null;
  shift_pp: number | null;
}

export interface LiveEvent {
  seq?: number;
  event: string;
  at?: string;
  branch_id?: number | null;
  data: Record<string, unknown>;
}

export const HQ_ROLES: Role[] = ["reviewer", "management", "admin"];
export const REVIEW_ROLES: Role[] = ["reviewer", "admin"];

export const ROLE_LABEL: Record<Role, string> = {
  branch_user: "Branch user",
  reviewer: "Finance reviewer",
  management: "Management",
  admin: "Administrator",
};
