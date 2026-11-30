/** Types for products, stock, point of sale and customers (mirrors the inventory, sales and security routers). */

export type StockStatus = "stockout" | "shortage" | "watch" | "optimal" | "oversupply" | "dormant" | "none";

export interface Product {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  pack_size: string | null;
  price: string;
  cost: string;
  revenue_category: string;
  reorder_days_cover: number;
  min_stock: string;
  icon: string | null;
  description: string | null;
  sourcing?: "produced" | "bought";
  supplier?: string | null;
  active: boolean;
  on_hand?: number;
  in_transit?: number;
  hq_on_hand?: number | null;
  network_on_hand?: number;
  prices?: Record<string, string>;
  days_cover?: number | null;
  daily_rate?: number | null;
  status?: StockStatus | null;
  suggested_dispatch?: number | null;
  stock_value?: number;
}

export interface Catalog {
  branch: { id: number; code: string; name: string; daily_target?: string | null; pos_enabled: boolean };
  reporting_currency: string;
  currencies: string[];
  channels: string[];
  rates: Record<string, { rate: string | null; rate_date: string | null; source: string | null }>;
  categories: string[];
  products: Product[];
}

export interface Customer {
  id: number;
  customer_type: "individual" | "company";
  name: string;
  phone: string | null;
  email: string | null;
  reference_number: string | null;
  tax_number: string | null;
  address: string | null;
  city: string | null;
  branch_id: number | null;
  branch: string | null;
  notes: string | null;
  active: boolean;
  created_at: string | null;
  purchases?: number;
  lifetime_revenue?: string | number;
  last_purchase?: string | null;
  avg_ticket?: number;
  first_purchase?: string | null;
  usual_gap_days?: number | null;
  favourite_products?: { product: string; units: number; revenue: number }[];
  recent_sales?: { id: number; receipt_no: string; business_date: string; branch: string | null; total: string; currency: string; total_reporting: string; status: string; items: string }[];
}

export interface SaleLine {
  id: number;
  product_id: number;
  sku: string;
  name: string;
  category: string;
  quantity: string;
  unit_price: string;
  line_total: string;
  line_total_reporting: string;
}

export interface Sale {
  id: number;
  receipt_no: string;
  branch_id: number;
  branch: { id: number; code: string; name: string } | null;
  business_date: string;
  occurred_at: string | null;
  cashier: string | null;
  customer: { id: number; name: string; customer_type: string; phone: string | null } | null;
  currency: string;
  fx_rate: string;
  subtotal: string;
  discount: string;
  total: string;
  total_reporting: string;
  cost_reporting: string;
  margin_reporting: string;
  payment_channel: string;
  payment_reference: string | null;
  status: "completed" | "voided";
  voided_at: string | null;
  void_reason: string | null;
  note: string | null;
  source: string;
  terminal_id: string | null;
  lines: SaleLine[];
}

export interface TodaySummary {
  branch: { id: number; code: string; name: string; daily_target?: string | null };
  business_date: string;
  currency: string;
  sales: number;
  voided: number;
  total_reporting: string;
  margin_reporting: string;
  units: string;
  customers_identified: number;
  companies: number;
  target: string | null;
  attainment_pct: number | null;
  by_category: { category: string; revenue: string }[];
  by_channel: { channel: string; revenue: string }[];
  top_products: { product: string; units: string; revenue: string }[];
  stockouts_today: { product: string; quantity: string; at: string }[];
  pos: { transactions: number; refunds: number; by_currency: Record<string, string>; total_reporting: string; submission_id: number | null; submission_status: string | null } | null;
}

export interface Transfer {
  id: number;
  reference: string;
  branch_id: number;
  branch: { id: number; code: string; name: string } | null;
  status: "dispatched" | "received" | "cancelled";
  note: string | null;
  dispatched_at: string | null;
  received_at: string | null;
  lines: { product_id: number; sku: string; name: string; unit: string; quantity: string; quantity_received: string | null; unit_cost: string | null }[];
  units: number;
  value: number;
}

export interface ReplenishmentRow {
  branch_id: number; branch: string; code: string; product_id: number; sku: string; product: string; category: string; unit: string;
  daily_rate: number; demand_14d: number; trend_pct: number; sigma: number; unmet_28d: number; on_hand: number; in_transit: number; days_cover: number;
  safety_stock: number; target_stock: number; suggested_dispatch: number; excess_units: number; excess_value: number; status: StockStatus; lost_revenue_28d: number;
}

export interface ReplenishmentPlan {
  as_of: string; window_days: number; lead_time_days: number; service_level: number;
  summary: Record<string, number>;
  rows: ReplenishmentRow[];
  warehouse: { product_id: number; sku: string; product: string; category: string; unit: string; hq_on_hand: number; suggested_dispatch_total: number; shortfall: number; network_daily_rate: number; hq_days_cover: number; production_needed_14d: number }[];
  by_branch: { branch_id: number; branch: string; code: string; shortages: number; oversupplied: number; units_to_dispatch: number; lost_revenue_28d: number; stock_value: number }[];
}

export interface InventoryOverview {
  as_of: string;
  branches: { id: number; code: string; name: string }[];
  products: number;
  matrix: { product_id: number; sku: string; product: string; category: string; unit: string; price: string; cost: string; hq: number; branches: Record<string, { on_hand: number; days_cover: number | null; status: StockStatus; suggested: number; in_transit: number }> }[];
  kpis: Record<string, number>;
  plan_by_branch: ReplenishmentPlan["by_branch"];
  warehouse: ReplenishmentPlan["warehouse"];
}

export interface ProductPerformance {
  as_of: string; window_days: number; total_revenue: number; total_units: number;
  products: { product_id: number; sku: string; product: string; category: string; unit: string; units: number; revenue: number; share_pct: number; margin: number; margin_pct: number; avg_price: number; baskets: number; units_per_day: number }[];
  matrix: { branch_id: number; branch: string; code: string; product_id: number; sku: string; product: string; category: string; units: number; revenue: number; share_of_branch_pct: number; share_of_product_pct: number; affinity_index: number }[];
  product_leaders: { product: string; sku: string; leading_branch: string; units: number; share_of_product_pct: number; strongest_affinity: string; affinity_index: number }[];
  branch_top: { branch_id: number; branch: string; revenue: number; units: number; top_products: { product: string; revenue: number; share_of_branch_pct: number }[] }[];
  category_mix: { category: string; revenue: number; share_pct: number }[];
  stockouts: { branch_id: number; branch: string; product_id: number; product: string; events: number; units: number; lost_revenue: number }[];
  lost_revenue: number;
  slow_movers: { product_id: number; sku: string; product: string; units_per_day: number; branch_stock: number; stock_value: number }[];
}

export interface CustomerInsights {
  as_of: string; window_days: number; total_revenue: number; sales: number;
  segments: { segment: string; revenue: number; share_pct: number; sales: number; customers: number; avg_ticket: number }[];
  identified_share_pct: number; repeat_rate_pct: number; active_customers: number; new_customers_this_month: number;
  top_customers: { customer_id: number; name: string; customer_type: string; revenue: number; purchases: number; share_pct: number; branches: number; last_purchase: string }[];
  at_risk: { customer_id: number; name: string; customer_type: string; purchases: number; revenue: number; usual_gap_days: number; days_silent: number; last_purchase: string }[];
}

export interface Quotation {
  id: number; quote_no: string; branch_id: number; branch: { id: number; code: string; name: string } | null; business_date: string; created_at: string | null; prepared_by: string | null;
  customer: { id: number; name: string; customer_type: string; phone: string | null } | null; customer_name: string | null; customer_phone: string | null;
  currency: string; fx_rate: string; subtotal: string; discount: string; total: string; total_reporting: string; valid_until: string | null;
  status: "open" | "converted" | "declined" | "expired"; note: string | null; outcome_reason: string | null; stock_short: boolean; converted_sale_id: number | null; closed_at: string | null;
  lines: { product_id: number; sku: string; name: string; quantity: string; unit_price: string; line_total: string; on_hand_at_quote: string | null }[];
  pdf: string;
}

export interface QuotationAnalytics {
  as_of: string; window_days: number; quotes: number; converted: number; declined: number; open: number; expired: number; conversion_pct: number; value_quoted: number; value_won: number; value_lost_stock: number; avg_quote: number;
  products: { product_id: number; product: string; sku: string; quotes: number; units_quoted: number; units_won: number; value_quoted: number; value_won: number; short_quotes: number; conversion_pct: number; unconverted_units: number }[];
  by_branch: { branch: string; quotes: number; converted: number; value: number; won_value: number; stock_short: number }[];
  decline_reasons: { reason: string; count: number }[];
  by_customer_type: { segment: string; quotes: number; converted: number; value: number }[];
  most_requested_not_bought: QuotationAnalytics["products"];
}

export interface FeedFlow {
  date_from: string; date_to: string; branch_id: number | null;
  totals: { produced: number; bought: number; distributed: number; sold: number; sold_value: number; bought_value: number; intake: number; bought_share_pct: number };
  by_category: { category: string; produced: number; bought: number; distributed: number; sold: number }[];
  by_product: { product_id: number; product: string; sku: string; category: string; unit: string; sourcing: string; produced: number; bought: number; distributed: number; sold: number; sold_value: number; bought_value: number }[];
  sourcing_mix: { produced_skus: number; bought_skus: number };
}

export interface SecurityOverview {
  window_days: number; date_from: string; date_to: string;
  kpis: Record<string, number>;
  activity: { date: string; logins: number; failed: number; denied: number }[];
  findings: { rule: string; severity: "high" | "medium" | "low"; title: string; detail: string; at: string; actor: string | null; branch_id: number | null; count: number; evidence: number[] }[];
  accounts: { id: number; username: string; full_name: string; role: string; branch: string | null; active: boolean; locked: boolean; locked_until: string | null; failed_logins: number; last_login_at: string | null; last_login_ip: string | null; must_change_password: boolean; token_version: number; online: boolean }[];
  action_counts: { action: string; count: number }[];
}

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = { stockout: "Out of stock", shortage: "Shortage", watch: "Watch", optimal: "Optimal", oversupply: "Oversupplied", dormant: "Dormant", none: "—" };
export const STOCK_STATUS_TAG: Record<StockStatus, "red" | "magenta" | "warm-gray" | "green" | "purple" | "cool-gray" | "gray"> = { stockout: "red", shortage: "magenta", watch: "warm-gray", optimal: "green", oversupply: "purple", dormant: "cool-gray", none: "gray" };
export const PRODUCT_ICON: Record<string, string> = { poultry: "/pos/poultry.svg", cattle: "/pos/cattle.svg", pig: "/pos/pig.svg", goat: "/pos/goat.svg", dog: "/pos/dog.svg", horse: "/pos/horse.svg", medicine: "/pos/medicine.svg", supplement: "/pos/supplement.svg", equipment: "/pos/equipment.svg" };
export function productImage(p: { icon?: string | null; category?: string }): string {
  if (p.icon && PRODUCT_ICON[p.icon]) return PRODUCT_ICON[p.icon];
  const c = (p.category ?? "").toLowerCase();
  if (c.includes("poultry")) return PRODUCT_ICON.poultry;
  if (c.includes("cattle")) return PRODUCT_ICON.cattle;
  if (c.includes("pig")) return PRODUCT_ICON.pig;
  if (c.includes("small") || c.includes("goat")) return PRODUCT_ICON.goat;
  if (c.includes("pet") || c.includes("horse")) return PRODUCT_ICON.dog;
  if (c.includes("medic")) return PRODUCT_ICON.medicine;
  if (c.includes("supple")) return PRODUCT_ICON.supplement;
  return PRODUCT_ICON.equipment;
}
