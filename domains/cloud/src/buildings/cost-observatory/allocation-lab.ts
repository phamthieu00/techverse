import { L, same, type LocalizedText } from '@techverse/i18n';
import type { Label, LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { FLEET, INDEX_VOLUME_GB, MONTHS, ORDERS, querySql, report, RESERVATION, usageCost, type Charges, type CostColumn, type OwnerRule, type Query, type Report, type SplitRule } from './bill-lines';
import { MONTH_NAME } from './bill-scenarios';
import { finish, link, node, observatoryStage, percent, terminal, usd } from './observatory';

/**
 * Lab: write the monthly cost report of an organization. The settings are the
 * parts of one Athena query and of the split that follows it; the checks look
 * only at the numbers that come out for three months.
 */

export const MAX_UNALLOCATED = 0.05;
/** A change of checkout's unit cost above this would be a false alarm. */
export const STEADY = 0.05;
/** Search really became this much more expensive per order. */
export const REAL_RISE = 0.1;

function read(config: LabConfig): Query {
  const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
  return {
    column: pick<CostColumn>(config.column, ['unblended', 'effective-only', 'amortized', 'amortized-plus-fee'], 'unblended'),
    charges: pick<Charges>(config.charges, ['all', 'no-tax', 'usage-only'], 'all'),
    owner: pick<OwnerRule>(config.owner, ['tag', 'account', 'tag-then-account'], 'account'),
    split: pick<SplitRule>(config.split, ['none', 'even', 'proportional'], 'none'),
    shareUnused: config.shareUnused === true,
  };
}

/** The sign makes a rise and a fall readable in both languages. */
function change(value: number): LocalizedText {
  const text = percent(Math.abs(value));
  const sign = value < 0 ? '-' : '+';
  return L(`${sign}${text.en}`, `${sign}${text.vi}`);
}

export const allocationLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'The report matches the cost of usage in all three months, gives every team its fair part with at most {u} left over, stays calm about checkout and shows what really changed in search.',
    'Báo cáo khớp với chi phí sử dụng ở cả ba tháng, giao cho mỗi đội phần công bằng với tối đa {u} còn sót, không báo động nhầm về checkout và cho thấy điều thật sự đã thay đổi ở search.',
    { u: percent(MAX_UNALLOCATED, 0) },
  ),
  brief: say(
    '`books.example` has four accounts. The **payer** account buys one Compute Savings Plan of ${c} an hour. **checkout** runs {n} instances around the clock, a database with an All Upfront reservation (**{r}**, renewed on 1 November), and all traffic to customers; an Auto Scaling group started {x} of its instances without tags. **search** runs {s} instances by day. **platform** owns the shared NAT gateways, tagged `team=platform`, and also holds {g} GB of index volumes that belong to search and carry `team=search`. Taxes are on the bill, a refund arrived in October and a promotional credit in November. Orders: {a}, {b} and {d} thousand. Build the query and the split, then compare September, October and November.',
    '`books.example` có bốn tài khoản. Tài khoản **payer** mua một Compute Savings Plan ${c} mỗi giờ. **checkout** chạy {n} instance suốt ngày đêm, một cơ sở dữ liệu với reservation All Upfront (**{r}**, gia hạn ngày 1/11), và toàn bộ lưu lượng tới khách hàng; một Auto Scaling group đã khởi động {x} instance của nó mà không có tag. **search** chạy {s} instance ban ngày. **platform** sở hữu các NAT gateway dùng chung, gắn `team=platform`, và giữ cả {g} GB volume chỉ mục thuộc về search, gắn `team=search`. Hoá đơn có thuế, tháng 10 có một khoản hoàn tiền và tháng 11 có một credit khuyến mãi. Số đơn hàng: {a}, {b} và {d} nghìn. Hãy dựng câu truy vấn và cách chia, rồi so sánh tháng 9, tháng 10 và tháng 11.',
    { c: FLEET.commitment.toFixed(3), n: FLEET.checkout, r: usd(RESERVATION.upfront), x: FLEET.checkoutUntagged, s: FLEET.searchByDay['2026-09'], g: INDEX_VOLUME_GB, a: ORDERS['2026-09'], b: ORDERS['2026-10'], d: ORDERS['2026-11'] },
  ),
  params: [
    {
      id: 'column',
      kind: 'select',
      label: L('What a line costs', 'Một dòng tốn bao nhiêu'),
      options: [
        { value: 'unblended', label: same('line_item_unblended_cost') },
        { value: 'effective-only', label: L('the two effective cost columns, added', 'hai cột effective cost, cộng lại') },
        { value: 'amortized-plus-fee', label: L('effective cost for covered usage, unblended for the rest', 'effective cost cho phần được phủ, unblended cho phần còn lại') },
        { value: 'amortized', label: L('effective cost for covered usage, only the unused part of fees, unblended for the rest', 'effective cost cho phần được phủ, chỉ phần không dùng của các khoản phí, unblended cho phần còn lại') },
      ],
      default: 'unblended',
    },
    {
      id: 'charges',
      kind: 'select',
      label: L('Line types to keep', 'Loại dòng được giữ lại'),
      options: [
        { value: 'all', label: L('all of them', 'tất cả') },
        { value: 'no-tax', label: L('all except Tax', 'tất cả trừ Tax') },
        { value: 'usage-only', label: L('all except Tax, Credit and Refund', 'tất cả trừ Tax, Credit và Refund') },
      ],
      default: 'all',
    },
    {
      id: 'owner',
      kind: 'select',
      label: L('Who owns a line', 'Dòng này của ai'),
      options: [
        { value: 'account', label: L('the account it was used in', 'tài khoản nơi nó được dùng') },
        { value: 'tag', label: L('its team tag', 'tag team của nó') },
        { value: 'tag-then-account', label: L('its team tag; without one, the account', 'tag team của nó; không có thì theo tài khoản') },
      ],
      default: 'account',
    },
    {
      id: 'split',
      kind: 'select',
      label: L('Cost of the platform team', 'Chi phí của đội platform'),
      options: [
        { value: 'none', label: L('leave it as shared', 'để nguyên là chi phí chung') },
        { value: 'even', label: L('half to each product team', 'mỗi đội sản phẩm một nửa') },
        { value: 'proportional', label: L('in proportion to the direct cost of each team', 'theo tỷ lệ chi phí trực tiếp của mỗi đội') },
      ],
      default: 'none',
    },
    { id: 'shareUnused', kind: 'toggle', label: L('Add Savings Plan fee lines to the platform cost', 'Đưa các dòng phí Savings Plan vào chi phí platform'), default: false },
  ],
  simulate(config): Trace {
    const query = read(config);
    const reports = MONTHS.map((month) => report(query, month));
    const gaps = MONTHS.map((month, index) => (reports[index]?.total ?? 0) - usageCost(month));
    const worstGap = Math.max(...gaps.map(Math.abs));
    // The sum of the absolute parts, so that a negative credit cannot hide a gap.
    const leftOver = Math.max(...reports.map((entry) => Math.abs(entry.unallocated) / Math.abs(entry.total)));
    const [, october, november] = reports;
    const rise = (team: 'checkout' | 'search') => (october && november ? november.unit[team] / october.unit[team] - 1 : 0);
    const shared = (entry: Report, team: 'checkout' | 'search') => (entry.own[team] === 0 ? 0 : (entry[team] - entry.own[team]) / entry.own[team]);
    const fair = query.split !== 'none' && reports.every((entry) => Math.abs(shared(entry, 'checkout') - shared(entry, 'search')) < 0.01);
    const volumesTo = november?.volumesTo ?? 'nobody';
    const matches = worstGap < 1;
    const allocated = leftOver <= MAX_UNALLOCATED;
    const calm = Math.abs(rise('checkout')) <= STEADY;
    const found = rise('search') >= REAL_RISE;
    const ok = matches && allocated && fair && calm && found && volumesTo === 'search';

    const stage = observatoryStage({
      id: 'cloud-cost-allocation-lab',
      title: L('Three months, one query', 'Ba tháng, một câu truy vấn'),
      nodes: [
        node('analyst', 'user', L('You', 'Bạn'), L('payer account', 'tài khoản payer'), 0, 160),
        node('athena', 'service', same('Athena'), 'billing.cur2', 300, 160),
        node('export', 'database', same('CUR 2.0'), 'S3 · Parquet', 300, 330),
        node('report', 'process', L('Cost report', 'Báo cáo chi phí'), L('after the split', 'sau khi chia'), 600, 160),
        node('finance', 'user', L('Finance', 'Tài chính'), L('checks the total', 'kiểm tra tổng'), 900, 20),
        node('checkout', 'user', same('Checkout'), L('product team', 'đội sản phẩm'), 900, 160),
        node('search', 'user', same('Search'), L('product team', 'đội sản phẩm'), 900, 300),
      ],
      links: [link('analyst', 'athena', 'SQL'), link('athena', 'export', L('scan', 'quét')), link('athena', 'report', L('rows', 'các dòng')), link('report', 'finance', L('total', 'tổng')), link('report', 'checkout', L('their part', 'phần của họ')), link('report', 'search', L('their part', 'phần của họ'))],
    });

    stage.t.phase(L('Query', 'Truy vấn'));
    stage.hop('analyst', 'athena', { title: L('Run the query', 'Chạy câu truy vấn'), detail: L('Your settings as SQL. The split of the platform cost happens afterwards, on this result.', 'Các lựa chọn của bạn dưới dạng SQL. Việc chia chi phí platform diễn ra sau đó, trên kết quả này.'), state: [terminal('sql', 'athena', 'cat report.sql', querySql(query))] });
    stage.hop('athena', 'export', { title: L('Read three billing periods', 'Đọc ba kỳ hoá đơn'), detail: L('The export of the management account holds the lines of all member accounts.', 'Bản export của management account chứa các dòng của mọi tài khoản thành viên.') });

    stage.t.phase(L('Result', 'Kết quả'));
    reports.forEach((entry, index) => {
      const gap = gaps[index] ?? 0;
      stage.hop('athena', 'report', {
        title: MONTH_NAME[entry.month],
        detail: Math.abs(gap) < 1 ? say('{t} in all.', 'Tổng cộng {t}.', { t: usd(entry.total) }) : say('{t} in all, {g} {w} than the usage of this month cost.', 'Tổng cộng {t}, {w} {g} so với chi phí sử dụng của tháng này.', { t: usd(entry.total), g: usd(Math.abs(gap)), w: gap > 0 ? L('more', 'nhiều hơn') : L('less', 'ít hơn') }),
        state: [
          {
            id: 'result',
            nodeId: 'report',
            title: MONTH_NAME[entry.month],
            columns: [L('Team', 'Đội'), L('Direct', 'Trực tiếp'), L('With shared part', 'Kèm phần chung'), L('Per 1,000 orders', 'Trên 1.000 đơn')],
            rows: [
              ...(['checkout', 'search'] as const).map((team): Label[] => [team, usd(entry.own[team]), usd(entry[team]), usd(entry.unit[team])]),
              ['platform', usd(entry.own.platform), '-', '-'],
              [L('Left over', 'Còn sót'), usd(entry.unallocated), '-', '-'],
            ],
          },
        ],
      });
    });

    stage.t.phase(L('Readers', 'Người đọc'));
    stage.hop('report', 'finance', {
      status: matches && allocated ? 'success' : 'error',
      title: matches ? L('The total matches', 'Tổng khớp') : say('Up to {g} off', 'Lệch tới {g}', { g: usd(worstGap) }),
      detail: matches ? (allocated ? L('Finance compares it with amortized costs in Cost Explorer and signs.', 'Bộ phận tài chính so với chi phí amortized trong Cost Explorer và ký.') : say('But up to {l} of a month belongs to nobody.', 'Nhưng có tháng tới {l} không thuộc về ai.', { l: percent(leftOver) })) : L('Finance compares it with amortized costs in Cost Explorer and sends it back.', 'Bộ phận tài chính so với chi phí amortized trong Cost Explorer và gửi trả lại.'),
    });
    stage.hop('report', 'checkout', {
      status: calm ? 'success' : 'error',
      title: say('Checkout: {c} per order in November', 'Checkout: {c} trên mỗi đơn trong tháng 11', { c: change(rise('checkout')) }),
      detail: calm ? L('Nothing changed in checkout, and the report says so.', 'Checkout không có gì thay đổi, và báo cáo nói đúng như vậy.') : L('Nothing changed in checkout. The team will spend a week looking for a cause that is in the report, not in the system.', 'Checkout không có gì thay đổi. Đội này sẽ mất một tuần đi tìm một nguyên nhân nằm trong báo cáo chứ không nằm trong hệ thống.'),
    });
    stage.hop('report', 'search', {
      status: found && volumesTo === 'search' ? 'success' : 'error',
      title: say('Search: {c} per order in November', 'Search: {c} trên mỗi đơn trong tháng 11', { c: change(rise('search')) }),
      detail: volumesTo !== 'search' ? L('Their index volumes are on another team\'s account, so the report says nothing about them here.', 'Các volume chỉ mục của họ nằm ở tài khoản của đội khác, nên ở đây báo cáo không nói gì về chúng.') : found ? L('The new ranking model needs more instances by day. Now the team knows what it costs.', 'Mô hình xếp hạng mới cần thêm instance vào ban ngày. Giờ đội biết nó tốn bao nhiêu.') : L('The new ranking model needs more instances by day, and the report hides it.', 'Mô hình xếp hạng mới cần thêm instance vào ban ngày, và báo cáo giấu mất điều đó.'),
    });
    stage.t.phase(undefined);
    return finish(
      stage,
      {
        ok,
        code: ok ? 'trusted' : matches ? 'unfair' : 'does-not-reconcile',
        summary: ok ? L('One report that finance signs and both teams can act on.', 'Một báo cáo mà tài chính chịu ký và cả hai đội đều dùng được để hành động.') : matches ? L('The total is right. The way it is divided is not.', 'Tổng thì đúng. Cách chia thì chưa.') : L('The report does not add up to what the usage cost.', 'Báo cáo không cộng ra đúng chi phí sử dụng.'),
      },
      { worstGap: Math.round(worstGap * 100) / 100, leftOver, fair, volumesTo, checkoutRise: rise('checkout'), searchRise: rise('search') },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const fact = (name: string) => Number(trace.facts?.[name] ?? 0);
    const volumesTo = String(trace.facts?.volumesTo ?? 'nobody');
    return [
      { id: 'reconciles', label: L('Every month adds up to the amortized cost of its usage', 'Tháng nào cũng cộng ra đúng chi phí amortized của phần sử dụng'), passed: fact('worstGap') < 1, detail: say('largest gap {g}', 'lệch nhiều nhất {g}', { g: usd(fact('worstGap')) }) },
      { id: 'allocated', label: say('At most {u} of a month has no product team', 'Tối đa {u} của mỗi tháng không thuộc đội sản phẩm nào', { u: percent(MAX_UNALLOCATED, 0) }), passed: fact('leftOver') <= MAX_UNALLOCATED, detail: say('up to {l}', 'tới {l}', { l: percent(fact('leftOver')) }) },
      { id: 'volumes', label: L('The index volumes are charged to search', 'Các volume chỉ mục được tính cho search'), passed: volumesTo === 'search', detail: volumesTo === 'nobody' ? L('charged to nobody', 'không tính cho ai') : say('charged to {t}', 'tính cho {t}', { t: volumesTo }) },
      { id: 'fair-share', label: L('Both teams carry the same shared cost per dollar of their own', 'Hai đội gánh phần chung như nhau trên mỗi đô la của riêng mình'), passed: trace.facts?.fair === true },
      { id: 'no-false-alarm', label: say('Checkout\'s cost per order moves by at most {s} in November', 'Chi phí trên mỗi đơn của checkout thay đổi tối đa {s} trong tháng 11', { s: percent(STEADY, 0) }), passed: Math.abs(fact('checkoutRise')) <= STEADY, detail: change(fact('checkoutRise')) },
      { id: 'regression', label: say('Search\'s rise per order is visible: {r} or more', 'Thấy được mức tăng trên mỗi đơn của search: {r} trở lên', { r: percent(REAL_RISE, 0) }), passed: fact('searchRise') >= REAL_RISE, detail: change(fact('searchRise')) },
    ];
  },
};
