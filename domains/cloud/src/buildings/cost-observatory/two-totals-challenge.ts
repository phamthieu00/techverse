import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Label, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { ACCOUNTS, amortized, billLines, byAccount, byType, COST_SQL, FLEET, isUsageCharge, RESERVATION, type AccountName, type BillLine } from './bill-lines';
import { finish, link, node, observatoryStage, terminal, usd } from './observatory';

/**
 * Challenge: finance and the platform team report the same month. Their totals
 * are close enough to be waved through, because three mistakes in the platform
 * query cancel each other out; the accounts are not close at all.
 */

type FixId = 'add-negation' | 'all-fees' | 'billing-period' | 'distinct' | 'effective-cost';

const MONTH = '2026-11';
const NAMES = Object.keys(ACCOUNTS) as AccountName[];

const inFilter = (line: BillLine) => line.type.endsWith('Usage');
const before = (line: BillLine) => (inFilter(line) ? line.unblended : 0);

/** What the platform query adds up for a line, after each change. */
const VALUE: Record<FixId, (line: BillLine) => number> = {
  'add-negation': (line) => (inFilter(line) || line.type === 'SavingsPlanNegation' ? line.unblended : 0),
  'all-fees': (line) => (isUsageCharge(line) ? line.unblended : 0),
  // The dates were right and no line is stored twice: neither change moves a cent.
  'billing-period': before,
  distinct: before,
  'effective-cost': (line) => (isUsageCharge(line) ? amortized(line) : 0),
};

const finance = () => byAccount(MONTH, (line) => (isUsageCharge(line) ? amortized(line) : 0));
const platform = (fix?: FixId) => byAccount(MONTH, fix ? VALUE[fix] : before);
const total = (totals: Record<AccountName, number>) => NAMES.reduce((sum, name) => sum + totals[name], 0);
const signed = (value: number) => (Math.abs(value) < 0.005 ? usd(0) : `${value < 0 ? '-' : '+'}${usd(Math.abs(value))}`);

function run(fix?: FixId): Trace {
  const left = finance();
  const right = platform(fix);
  const gap = total(right) - total(left);
  const apart = Math.max(...NAMES.map((name) => Math.abs(right[name] - left[name])));
  const ok = apart < 1;
  const table = (id: string, nodeId: string, title: LocalizedText, totals: Record<AccountName, number>) => ({
    id,
    nodeId,
    title,
    columns: [L('Account', 'Tài khoản'), 'USD'],
    rows: [...NAMES.map((name): Label[] => [name, usd(totals[name])]), [L('Total', 'Tổng'), usd(total(totals))] as Label[]],
  });
  const stage = observatoryStage({
    id: fix ? `cloud-cost-two-totals-${fix}` : 'cloud-cost-two-totals',
    title: L('November, twice', 'Tháng 11, hai lần'),
    nodes: [
      node('finance', 'user', L('Finance', 'Tài chính'), same('Cost Explorer'), 0, 40),
      node('platform', 'user', L('Platform team', 'Đội platform'), same('Athena'), 0, 280),
      node('explorer', 'service', same('Cost Explorer'), 'AmortizedCost', 340, 40),
      node('athena', 'service', same('Athena'), 'billing.cur2', 340, 280),
      node('review', 'process', L('Cost review', 'Buổi rà soát chi phí'), L('one slide per account', 'mỗi tài khoản một slide'), 700, 160),
    ],
    links: [link('finance', 'explorer', L('group by account', 'nhóm theo tài khoản')), link('platform', 'athena', 'SQL'), link('explorer', 'review', L('total', 'tổng')), link('athena', 'review', L('total', 'tổng'))],
  });
  stage.t.phase(L('Two reports', 'Hai báo cáo'));
  stage.hop('finance', 'explorer', { title: L('November, amortized costs', 'Tháng 11, chi phí amortized'), detail: L('Finance groups by linked account and excludes the charge types Tax, Credit and Refund.', 'Bộ phận tài chính nhóm theo tài khoản và loại các charge type Tax, Credit và Refund.') });
  stage.hop('explorer', 'review', { title: say('Finance: {t}', 'Tài chính: {t}', { t: usd(total(left)) }), detail: L('The number that has been used in every review so far.', 'Con số được dùng trong mọi buổi rà soát tới nay.'), state: [table('finance', 'explorer', L('Finance', 'Tài chính'), left)] });
  stage.hop('platform', 'athena', { title: L('November, from the export', 'Tháng 11, từ bản export'), detail: L('The platform team wants costs per resource, so it queries the CUR.', 'Đội platform cần chi phí theo từng tài nguyên, nên họ truy vấn CUR.'), state: [terminal('sql', 'athena', 'cat november.sql', sql(fix))] });
  stage.hop('athena', 'review', { title: say('Platform: {t}', 'Platform: {t}', { t: usd(total(right)) }), detail: say('{g} against finance.', '{g} so với bên tài chính.', { g: signed(gap) }), state: [table('platform', 'athena', L('Platform team', 'Đội platform'), right)] });
  stage.t.phase(L('Account by account', 'Từng tài khoản một'));
  stage.local('review', {
    status: ok ? 'success' : 'error',
    title: ok ? L('Every account matches', 'Tài khoản nào cũng khớp') : say('Up to {a} apart in one account', 'Lệch tới {a} ở một tài khoản', { a: usd(apart) }),
    detail: ok ? L('Now the detailed report can replace the summary, resource by resource.', 'Giờ báo cáo chi tiết có thể thay cho bản tóm tắt, tới từng tài nguyên.') : L('The account owners cannot act on either number until they know which one is true.', 'Chủ các tài khoản không thể hành động theo con số nào cho tới khi biết con số nào đúng.'),
    state: [{ id: 'gap', nodeId: 'review', title: L('Platform minus finance', 'Platform trừ tài chính'), columns: [L('Account', 'Tài khoản'), 'USD'], rows: NAMES.map((name): Label[] => [name, signed(right[name] - left[name])]) }],
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    {
      ok,
      code: ok ? 'reconciled' : 'two-totals',
      summary: ok ? say('Both reports say {t}, in total and for each account.', 'Cả hai báo cáo đều nói {t}, cả tổng lẫn từng tài khoản.', { t: usd(total(left)) }) : say('Finance says {a}, the platform team {b}. One account differs by {c}.', 'Tài chính nói {a}, đội platform nói {b}. Có tài khoản lệch {c}.', { a: usd(total(left)), b: usd(total(right)), c: usd(apart) }),
    },
    { finance: total(left), platform: total(right), apart },
  );
}

function sql(fix?: FixId): string[] {
  const cost = fix === 'effective-cost' ? COST_SQL.amortized : COST_SQL.unblended;
  const filter: Partial<Record<FixId, string>> = {
    'add-negation': "  AND line_item_line_item_type IN ('Usage', 'SavingsPlanCoveredUsage', 'DiscountedUsage', 'SavingsPlanNegation')",
    'all-fees': "  AND line_item_line_item_type NOT IN ('Tax', 'Credit', 'Refund')",
    'effective-cost': "  AND line_item_line_item_type NOT IN ('Tax', 'Credit', 'Refund')",
  };
  return [
    ...(fix === 'distinct' ? ['WITH lines AS (SELECT DISTINCT * FROM billing.cur2)'] : []),
    'SELECT line_item_usage_account_name AS account,',
    '  sum(',
    ...cost.map((text) => `    ${text}`),
    '  ) AS cost',
    fix === 'distinct' ? 'FROM lines' : 'FROM billing.cur2',
    ...(fix === 'billing-period' ? ["WHERE bill_billing_period_start_date = TIMESTAMP '2026-11-01 00:00:00'"] : ["WHERE line_item_usage_start_date >= TIMESTAMP '2026-11-01 00:00:00'", "  AND line_item_usage_start_date <  TIMESTAMP '2026-12-01 00:00:00'"]),
    (fix ? filter[fix] : undefined) ?? "  AND line_item_line_item_type LIKE '%Usage'",
    'GROUP BY 1',
  ];
}

// --- Diagnostics ----------------------------------------------------------------------------

function sideBySide(): string {
  const left = finance();
  const right = platform();
  const row = (name: string, a: number, b: number) => `${name.padEnd(12)}${usd(a).padStart(12)}${usd(b).padStart(12)}${signed(b - a).padStart(12)}`;
  return [`${'account'.padEnd(12)}${'finance'.padStart(12)}${'platform'.padStart(12)}${'gap'.padStart(12)}`, ...NAMES.map((name) => row(name, left[name], right[name])), row('total', total(left), total(right))].join('\n');
}

function lineTypes(): string {
  const cell = (value: number) => (value < 0 ? `-${usd(-value)}` : usd(value)).padStart(12);
  const effective = (type: string) => billLines(MONTH).filter((line) => line.type === type).reduce((sum, line) => sum + line.effective, 0);
  return [`${'type'.padEnd(26)}${'unblended'.padStart(12)}${'sp effective'.padStart(14)}${'ri effective'.padStart(14)}`, ...byType(MONTH).map((entry) => `${entry.type.padEnd(26)}${cell(entry.unblended)}${cell(entry.type === 'DiscountedUsage' ? 0 : effective(entry.type)).padStart(14)}${cell(entry.type === 'DiscountedUsage' ? effective(entry.type) : 0).padStart(14)}`)].join('\n');
}

function planUse(): string {
  const fee = billLines(MONTH).find((line) => line.type === 'SavingsPlanRecurringFee');
  const whole = fee?.unblended ?? 0;
  const unused = fee?.unused ?? 0;
  return ['account   commitment        used      unused', `payer   ${usd(whole).padStart(12)}${usd(whole - unused).padStart(12)}${usd(unused).padStart(12)}`].join('\n');
}

function duplicates(): string {
  const ids = billLines(MONTH).map((line) => line.id);
  return new Set(ids).size === ids.length ? 'line_item_id   time_interval   copies\n(0 rows)' : 'duplicate rows found';
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'add-negation': L(
    'Now the covered usage cancels itself out and costs nothing at all. Checkout looks almost free. The negation removes the On-Demand price, but the money that replaced it is in the recurring fee, which the filter still drops.',
    'Giờ phần sử dụng được phủ tự triệt tiêu và không tốn đồng nào. Checkout trông gần như miễn phí. Dòng negation bỏ đi giá On-Demand, nhưng khoản tiền thay cho nó nằm ở phí định kỳ, mà bộ lọc vẫn đang vứt đi.',
  ),
  'all-fees': say(
    'This is a correct sum of a different thing: what was charged in November before tax and credits. It holds the whole {r} reservation in one month and leaves the Savings Plan in the payer account. It answers finance\'s question about cash, not the question about cost.',
    'Đây là tổng đúng của một thứ khác: số tiền bị tính trong tháng 11 trước thuế và credit. Nó dồn cả {r} của reservation vào một tháng và để Savings Plan nằm ở tài khoản payer. Nó trả lời câu hỏi về dòng tiền, không phải câu hỏi về chi phí.',
    { r: usd(RESERVATION.upfront) },
  ),
  'billing-period': L('Not a cent has moved. The start date is inclusive and the query already took 1 November up to, and without, 1 December, in UTC like the export.', 'Không một xu nào thay đổi. Ngày bắt đầu tính cả chính nó và câu truy vấn vốn đã lấy từ 1/11 tới trước 1/12, theo UTC giống như bản export.'),
  distinct: L('Not a cent has moved. The export holds each line once. `DISTINCT` would even be dangerous without the identity columns, because two honest lines can look the same.', 'Không một xu nào thay đổi. Bản export chứa mỗi dòng đúng một lần. `DISTINCT` còn nguy hiểm nếu thiếu các cột identity, vì hai dòng đều đúng có thể trông giống hệt nhau.'),
  'effective-cost': L('Covered usage now has the price it was really paid at, the reservation shows one month instead of zero, and the unused commitment appears where the plan was bought. All accounts match.', 'Phần sử dụng được phủ giờ mang đúng giá đã trả, reservation hiện một tháng thay vì số không, và phần cam kết bỏ phí xuất hiện ở nơi mua plan. Mọi tài khoản đều khớp.'),
};

export const twoTotalsChallenge: ChallengeDefinition = {
  brief: say(
    '`books.example` reviews November. Finance brings {a} from Cost Explorer. The platform team brings {b} from its new Athena query on the Cost and Usage Report. "One percent, call it rounding", says somebody. But the owner of the checkout account has seen both slides, and hers are much further apart. Finance has checked its settings: amortized costs, without tax, credits and refunds, and that is the definition the company wants. The organization has one Savings Plan, bought in the payer account, and a reservation for the orders database. Make the query agree with finance.',
    '`books.example` rà soát tháng 11. Bộ phận tài chính mang tới {a} từ Cost Explorer. Đội platform mang tới {b} từ câu truy vấn Athena mới của họ trên Cost and Usage Report. Có người nói: "Một phần trăm, coi như làm tròn". Nhưng chủ tài khoản checkout đã xem cả hai slide, và hai con số của chị ấy cách nhau xa hơn nhiều. Bộ phận tài chính đã kiểm tra thiết lập của mình: chi phí amortized, không gồm thuế, credit và hoàn tiền, và đó là định nghĩa mà công ty muốn. Tổ chức có một Savings Plan, mua ở tài khoản payer, và một reservation cho cơ sở dữ liệu orders. Hãy làm câu truy vấn khớp với bên tài chính.',
    { a: usd(total(finance())), b: usd(total(platform())) },
  ),
  objective: L('Both reports agree on November, in total and for every account, to the dollar.', 'Hai báo cáo thống nhất về tháng 11, cả tổng lẫn từng tài khoản, tới từng đô la.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'side', label: L('Put both reports side by side', 'Đặt hai báo cáo cạnh nhau'), command: 'paste finance.tsv platform.tsv', run: sideBySide },
    { id: 'query', label: L('Read the platform team\'s query', 'Đọc câu truy vấn của đội platform'), command: 'cat november.sql', run: () => sql().join('\n') },
    { id: 'types', label: L('Total November by line item type', 'Cộng tháng 11 theo loại dòng'), command: 'athena: SELECT line_item_line_item_type, sum(line_item_unblended_cost), sum(savings_plan_savings_plan_effective_cost), sum(reservation_effective_cost) … GROUP BY 1', run: lineTypes },
    { id: 'plan', label: L('How much of the Savings Plan was used', 'Savings Plan được dùng bao nhiêu'), command: "athena: SELECT line_item_usage_account_name, sum(savings_plan_total_commitment_to_date), sum(savings_plan_used_commitment), … WHERE line_item_line_item_type = 'SavingsPlanRecurringFee' GROUP BY 1", run: planUse },
    { id: 'copies', label: L('Look for lines that are stored twice', 'Tìm những dòng bị lưu hai lần'), command: 'athena: SELECT identity_line_item_id, identity_time_interval, count(*) … GROUP BY 1, 2 HAVING count(*) > 1', run: duplicates },
  ],
  fixes: [
    { id: 'distinct', label: L('Read from `SELECT DISTINCT *`, in case the export delivered lines twice', 'Đọc từ `SELECT DISTINCT *`, phòng khi bản export gửi dòng hai lần') },
    { id: 'add-negation', label: L('Also keep the `SavingsPlanNegation` lines, so that covered usage is not counted at On-Demand prices', 'Giữ thêm các dòng `SavingsPlanNegation`, để phần được phủ không bị đếm theo giá On-Demand') },
    { id: 'effective-cost', label: L('Use effective costs for covered usage, count only the unused part of commitment fees, and exclude just Tax, Credit and Refund', 'Dùng effective cost cho phần được phủ, chỉ đếm phần không dùng tới của phí cam kết, và chỉ loại Tax, Credit và Refund') },
    { id: 'billing-period', label: L('Filter on `bill_billing_period_start_date` instead of the usage dates', 'Lọc theo `bill_billing_period_start_date` thay vì ngày sử dụng') },
    { id: 'all-fees', label: L('Keep summing unblended costs, but over every type except Tax, Credit and Refund', 'Vẫn cộng chi phí unblended, nhưng trên mọi loại trừ Tax, Credit và Refund') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A small gap in the total can be several large gaps with different signs. Compare the accounts, the payer account included.', 'Một chênh lệch nhỏ ở tổng có thể là vài chênh lệch lớn trái dấu nhau. Hãy so từng tài khoản, kể cả tài khoản payer.'),
    L('Read the totals by line item type. What price does the unblended column give to usage under a Savings Plan? And to usage under a reservation?', 'Hãy đọc tổng theo loại dòng. Cột unblended cho phần sử dụng thuộc Savings Plan mức giá nào? Và cho phần sử dụng thuộc reservation?'),
    L('`LIKE \'%Usage\'` drops the fees, where the real money of both commitments is. The amortized answer takes the effective cost of covered usage and adds the part of the commitment that nothing used.', '`LIKE \'%Usage\'` vứt đi các khoản phí, nơi có tiền thật của cả hai cam kết. Câu trả lời amortized lấy effective cost của phần được phủ rồi cộng phần cam kết không ai dùng tới.'),
  ],
  solution: (() => {
    const lines = billLines(MONTH);
    const sum = (pick: (line: BillLine) => number) => lines.reduce((all, line) => all + pick(line), 0);
    const over = sum((line) => (line.type === 'SavingsPlanCoveredUsage' ? line.unblended - line.effective : 0));
    const reserved = sum((line) => (line.type === 'DiscountedUsage' ? line.effective : 0));
    const unused = sum((line) => line.unused);
    return say(
      'The query made three mistakes that almost cancel out. Usage under the Savings Plan was counted at the On-Demand price, {over} too much. Database hours under the reservation have an unblended cost of $0.00, so {ri} was missing. And with the fee lines gone, nobody saw the {un} of commitment that expired at night, when fewer than {n} instances ran. The amortized `CASE` repairs all three. The habit to keep: reconcile a new cost query against a second source, per account and not only in total, before anyone acts on it.',
      'Câu truy vấn mắc ba lỗi gần như triệt tiêu nhau. Phần sử dụng thuộc Savings Plan bị đếm theo giá On-Demand, thừa {over}. Các giờ cơ sở dữ liệu thuộc reservation có chi phí unblended là $0.00, nên thiếu {ri}. Và khi các dòng phí bị bỏ đi, không ai thấy {un} cam kết hết hạn vào ban đêm, lúc có ít hơn {n} instance chạy. Biểu thức `CASE` amortized sửa cả ba. Thói quen nên giữ: đối chiếu một câu truy vấn chi phí mới với một nguồn thứ hai, theo từng tài khoản chứ không chỉ theo tổng, trước khi ai đó hành động dựa vào nó.',
      { over: usd(over), ri: usd(reserved), un: usd(unused), n: FLEET.planInstances },
    );
  })(),
};
