import { chargeHour, COMMITTED, egressCost, INSTANCES, PRICE } from './prices';

/**
 * Three months of a Cost and Usage Report for a small organization, and the
 * ways to add it up. One line here stands for thousands of hourly rows; types
 * and columns behave as AWS documents them for CUR 2.0:
 *
 *   - usage under a Savings Plan appears at its On-Demand price and is taken
 *     away again by a negation line; the money is in the recurring fee, and
 *     the effective cost says which usage it paid for;
 *   - usage under a Reserved Instance has an unblended cost of 0, and an upfront
 *     payment is one Fee line on the day of purchase;
 *   - tax, credits and refunds are lines of their own.
 *
 * Which account a shared plan covers first is decided by AWS; the split between
 * the two teams here is fixed. The upfront price of the reservation is made up.
 */

export type Month = '2026-09' | '2026-10' | '2026-11';
export const MONTHS: Month[] = ['2026-09', '2026-10', '2026-11'];
const DAYS: Record<Month, number> = { '2026-09': 30, '2026-10': 31, '2026-11': 30 };

export type LineType = 'Usage' | 'SavingsPlanCoveredUsage' | 'SavingsPlanNegation' | 'SavingsPlanRecurringFee' | 'DiscountedUsage' | 'RIFee' | 'Fee' | 'Tax' | 'Credit' | 'Refund';
export const LINE_TYPES: LineType[] = ['Usage', 'SavingsPlanCoveredUsage', 'SavingsPlanNegation', 'SavingsPlanRecurringFee', 'DiscountedUsage', 'RIFee', 'Fee', 'Tax', 'Credit', 'Refund'];

export type Owner = 'checkout' | 'search' | 'platform';
export const ACCOUNTS = { payer: '111122223333', checkout: '123456789012', search: '333344445555', platform: '777788889999' } as const;
export type AccountName = keyof typeof ACCOUNTS;

export interface BillLine {
  id: string;
  account: AccountName;
  type: LineType;
  usageType: string;
  /** The value of the `team` tag, when the resource had one. */
  tag?: Owner;
  unblended: number;
  /** `savings_plan_savings_plan_effective_cost` or `reservation_effective_cost`. */
  effective: number;
  /** Commitment that no usage took, on the fee lines. */
  unused: number;
}

const RATE = COMMITTED['m7g.large'].computeSp;
const ON_DEMAND = INSTANCES['m7g.large'].onDemand;

/** The two fleets of m7g.large, and the plan they share. */
export const FLEET = {
  checkout: 20,
  /** Search runs for twelve hours a day. A new ranking model needed more of them in November. */
  searchByDay: { '2026-09': 20, '2026-10': 20, '2026-11': 26 } as Record<Month, number>,
  planInstances: 28,
  commitment: 28 * RATE,
  /** Instances of checkout that an Auto Scaling group started without tags. */
  checkoutUntagged: 5,
} as const;

/** An All Upfront reservation for the orders database, renewed every 1 November. */
export const RESERVATION = { upfront: 1800, days: 365, boughtIn: '2026-11' as Month } as const;
export const INDEX_VOLUME_GB = 4000;
export const CREDIT = 500;
export const TAX_RATE = 0.2;

/** Thousands of orders. */
export const ORDERS: Record<Month, number> = { '2026-09': 300, '2026-10': 310, '2026-11': 300 };

export function billLines(month: Month): BillLine[] {
  const hours = DAYS[month] * 24;
  const half = hours / 2;
  const orders = ORDERS[month];
  const searchFleet = FLEET.searchByDay[month];
  const day = chargeHour(FLEET.checkout + searchFleet, FLEET.commitment, RATE, ON_DEMAND);
  const night = chargeHour(FLEET.checkout, FLEET.commitment, RATE, ON_DEMAND);
  const searchCovered = day.covered - FLEET.checkout;
  const line = (id: string, account: AccountName, type: LineType, usageType: string, unblended: number, extra: Partial<BillLine> = {}): BillLine => ({ id, account, type, usageType, unblended, effective: 0, unused: 0, ...extra });
  const box = 'EU-BoxUsage:m7g.large';
  const covered = (id: string, account: AccountName, instances: number, h: number, tag?: Owner): BillLine[] => [
    line(id, account, 'SavingsPlanCoveredUsage', box, instances * h * ON_DEMAND, { effective: instances * h * RATE, ...(tag ? { tag } : {}) }),
    line(`${id}-negation`, account, 'SavingsPlanNegation', box, -instances * h * ON_DEMAND, tag ? { tag } : {}),
  ];
  const usage: BillLine[] = [
    ...covered('checkout-tagged', 'checkout', FLEET.checkout - FLEET.checkoutUntagged, hours, 'checkout'),
    ...covered('checkout-untagged', 'checkout', FLEET.checkoutUntagged, hours),
    line('orders-db', 'checkout', 'DiscountedUsage', 'EU-InstanceUsage:db.r7g.large', 0, { effective: (RESERVATION.upfront / RESERVATION.days) * DAYS[month], tag: 'checkout' }),
    line('egress', 'checkout', 'Usage', 'EU-DataTransfer-Out-Bytes', egressCost(orders * 10)),
    ...covered('search-day', 'search', searchCovered, half, 'search'),
    line('search-evening', 'search', 'Usage', box, (searchFleet - searchCovered) * half * ON_DEMAND, { tag: 'search' }),
    line('cross-zone', 'search', 'Usage', 'EU-DataTransfer-Regional-Bytes', 2000 * PRICE.crossZoneGB),
    line('index-volumes', 'platform', 'Usage', 'EU-EBS:VolumeUsage.gp3', INDEX_VOLUME_GB * PRICE.gp3GBMonth, { tag: 'search' }),
    line('nat-hours', 'platform', 'Usage', 'EU-NatGateway-Hours', 3 * hours * PRICE.natHour, { tag: 'platform' }),
    line('nat-bytes', 'platform', 'Usage', 'EU-NatGateway-Bytes', orders * 30 * PRICE.natGB, { tag: 'platform' }),
    line('plan-fee', 'payer', 'SavingsPlanRecurringFee', 'ComputeSP:1yrNoUpfront', FLEET.commitment * hours, { unused: (day.unused + night.unused) * half }),
    line('reservation-fee', 'checkout', 'RIFee', 'EU-HeavyUsage:db.r7g.large', 0),
  ];
  const fees = month === RESERVATION.boughtIn ? [line('reservation-upfront', 'checkout', 'Fee', 'EU-HeavyUsage:db.r7g.large', RESERVATION.upfront)] : [];
  const beforeTax = [...usage, ...fees].reduce((sum, entry) => sum + entry.unblended, 0);
  return [
    ...usage,
    ...fees,
    line('tax', 'payer', 'Tax', '', beforeTax * TAX_RATE),
    ...(month === '2026-11' ? [line('credit', 'search', 'Credit', box, -CREDIT)] : []),
    ...(month === '2026-10' ? [line('refund', 'checkout', 'Refund', 'EU-DataTransfer-Out-Bytes', -60)] : []),
  ];
}

// --- Cost columns ---------------------------------------------------------------------------

/** What the usage of a line cost, with commitments spread over the usage they paid for. */
export function amortized(line: BillLine): number {
  switch (line.type) {
    case 'SavingsPlanCoveredUsage':
    case 'DiscountedUsage':
      return line.effective;
    case 'SavingsPlanRecurringFee':
    case 'RIFee':
      return line.unused;
    case 'SavingsPlanNegation':
    case 'Fee':
      return 0;
    default:
      return line.unblended;
  }
}

const NOT_USAGE: LineType[] = ['Tax', 'Credit', 'Refund'];

export type CostColumn = 'unblended' | 'effective-only' | 'amortized' | 'amortized-plus-fee';
export type Charges = 'all' | 'no-tax' | 'usage-only';
export type OwnerRule = 'tag' | 'account' | 'tag-then-account';
export type SplitRule = 'none' | 'even' | 'proportional';

export interface Query {
  column: CostColumn;
  charges: Charges;
  owner: OwnerRule;
  split: SplitRule;
  /** Whether unused commitment joins the shared cost or stays with the management account. */
  shareUnused: boolean;
}

export const cost: Record<CostColumn, (line: BillLine) => number> = {
  unblended: (line) => line.unblended,
  'effective-only': (line) => line.effective,
  amortized,
  // The effective cost of the usage and the whole fee that paid for it: the same money twice.
  'amortized-plus-fee': (line) => (line.type === 'SavingsPlanRecurringFee' || line.type === 'Fee' ? line.unblended : amortized(line)),
};

function included(charges: Charges, line: BillLine): boolean {
  if (charges === 'all') return true;
  return charges === 'no-tax' ? line.type !== 'Tax' : !NOT_USAGE.includes(line.type);
}

const BY_ACCOUNT: Partial<Record<AccountName, Owner>> = { checkout: 'checkout', search: 'search', platform: 'platform' };

export function ownerOf(rule: OwnerRule, line: BillLine): Owner | undefined {
  if (rule === 'tag') return line.tag;
  if (rule === 'account') return BY_ACCOUNT[line.account];
  return line.tag ?? BY_ACCOUNT[line.account];
}

export interface Report {
  month: Month;
  /** Direct cost, before the shared part is divided. */
  own: Record<Owner, number>;
  unallocated: number;
  total: number;
  /** Final cost of the two product teams. */
  checkout: number;
  search: number;
  /** USD per thousand orders. */
  unit: { checkout: number; search: number };
  /** Who the search index volumes in the platform account were charged to. */
  volumesTo: Owner | 'nobody';
}

export function report(query: Query, month: Month): Report {
  const own: Record<Owner, number> = { checkout: 0, search: 0, platform: 0 };
  let unallocated = 0;
  let volumesTo: Report['volumesTo'] = 'nobody';
  for (const line of billLines(month)) {
    if (!included(query.charges, line)) continue;
    const value = cost[query.column](line);
    const owner = line.type === 'SavingsPlanRecurringFee' && query.shareUnused ? 'platform' : ownerOf(query.owner, line);
    if (owner) own[owner] += value;
    else unallocated += value;
    if (line.id === 'index-volumes') volumesTo = owner ?? 'nobody';
  }
  const direct = own.checkout + own.search;
  const share = query.split === 'even' ? 0.5 : query.split === 'proportional' && direct > 0 ? own.checkout / direct : 0;
  const toSearch = query.split === 'none' ? 0 : 1 - share;
  const checkout = own.checkout + own.platform * share;
  const search = own.search + own.platform * toSearch;
  const left = unallocated + (query.split === 'none' ? own.platform : 0);
  return {
    month,
    own,
    unallocated: left,
    total: direct + own.platform + unallocated,
    checkout,
    search,
    unit: { checkout: checkout / ORDERS[month], search: search / ORDERS[month] },
    volumesTo,
  };
}

/** The cost of what was used in a month: amortized, without tax, credits and refunds. */
export const usageCost = (month: Month) => billLines(month).filter((line) => !NOT_USAGE.includes(line.type)).reduce((sum, line) => sum + amortized(line), 0);

export interface TypeTotal {
  type: LineType;
  unblended: number;
  amortized: number;
}

export function byType(month: Month): TypeTotal[] {
  const lines = billLines(month);
  return LINE_TYPES.filter((type) => lines.some((line) => line.type === type)).map((type) => {
    const matching = lines.filter((line) => line.type === type);
    return { type, unblended: matching.reduce((sum, line) => sum + line.unblended, 0), amortized: matching.reduce((sum, line) => sum + amortized(line), 0) };
  });
}

// --- The query as SQL -----------------------------------------------------------------------

/** The cost expression, one line per row, as it goes into Athena. */
export const COST_SQL: Record<CostColumn, string[]> = {
  unblended: ['line_item_unblended_cost'],
  'effective-only': ['savings_plan_savings_plan_effective_cost', '  + reservation_effective_cost'],
  amortized: [
    'CASE line_item_line_item_type',
    "  WHEN 'SavingsPlanCoveredUsage' THEN savings_plan_savings_plan_effective_cost",
    "  WHEN 'SavingsPlanRecurringFee' THEN savings_plan_total_commitment_to_date - savings_plan_used_commitment",
    "  WHEN 'SavingsPlanNegation'     THEN 0",
    "  WHEN 'SavingsPlanUpfrontFee'   THEN 0",
    "  WHEN 'DiscountedUsage'         THEN reservation_effective_cost",
    "  WHEN 'RIFee'                   THEN reservation_unused_amortized_upfront_fee_for_billing_period + reservation_unused_recurring_fee",
    "  WHEN 'Fee'                     THEN IF(reservation_reservation_a_r_n <> '', 0, line_item_unblended_cost)",
    '  ELSE line_item_unblended_cost END',
  ],
  'amortized-plus-fee': [
    'CASE line_item_line_item_type',
    "  WHEN 'SavingsPlanCoveredUsage' THEN savings_plan_savings_plan_effective_cost",
    "  WHEN 'SavingsPlanNegation'     THEN 0",
    "  WHEN 'DiscountedUsage'         THEN reservation_effective_cost",
    '  ELSE line_item_unblended_cost END',
  ],
};

const OWNER_SQL: Record<OwnerRule, string[]> = {
  tag: ["element_at(resource_tags, 'user_team')"],
  account: ['line_item_usage_account_name'],
  'tag-then-account': ["COALESCE(NULLIF(element_at(resource_tags, 'user_team'), ''), line_item_usage_account_name)"],
};

const FILTER_SQL: Record<Charges, string[]> = {
  all: [],
  'no-tax': ["WHERE line_item_line_item_type <> 'Tax'"],
  'usage-only': ["WHERE line_item_line_item_type NOT IN ('Tax', 'Credit', 'Refund')"],
};

const indent = (lines: string[], by: string) => lines.map((text) => `${by}${text}`);

/** The Athena query behind `report`, before the shared cost is divided. */
export function querySql(query: Query): string[] {
  const owner = OWNER_SQL[query.owner];
  return [
    "SELECT date_format(bill_billing_period_start_date, '%Y-%m') AS month,",
    ...(query.shareUnused
      ? ["  CASE WHEN line_item_line_item_type = 'SavingsPlanRecurringFee' THEN 'platform'", ...indent(owner, '    ELSE '), '  END AS owner,']
      : indent(owner, '  ').map((text) => `${text} AS owner,`)),
    '  sum(',
    ...indent(COST_SQL[query.column], '    '),
    '  ) AS cost',
    'FROM billing.cur2',
    ...FILTER_SQL[query.charges],
    'GROUP BY 1, 2 ORDER BY 1, 2',
  ];
}

/** Totals of one month per account, for any way of valuing a line. */
export function byAccount(month: Month, value: (line: BillLine) => number): Record<AccountName, number> {
  const totals: Record<AccountName, number> = { payer: 0, checkout: 0, search: 0, platform: 0 };
  for (const line of billLines(month)) totals[line.account] += value(line);
  return totals;
}

export const isUsageCharge = (line: BillLine) => !NOT_USAGE.includes(line.type);
