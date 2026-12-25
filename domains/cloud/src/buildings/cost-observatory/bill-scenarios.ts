import { L, same, type LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { byType, FLEET, MONTHS, ORDERS, report, RESERVATION, usageCost, type Month, type Query } from './bill-lines';
import { finish, link, node, observatoryStage, percent, terminal, usd, type ObservatoryStage } from './observatory';
import { chargeHour, COMMITTED, INSTANCES } from './prices';

/**
 * Visualization: one hour of a Savings Plan as the lines it leaves in the
 * export, three months seen through two cost columns, and a query that counts
 * the same money twice.
 */

const ON_DEMAND = INSTANCES['m7g.large'].onDemand;
const RATE = COMMITTED['m7g.large'].computeSp;

export const MONTH_NAME: Record<Month, LocalizedText> = { '2026-09': L('September', 'Tháng 9'), '2026-10': L('October', 'Tháng 10'), '2026-11': L('November', 'Tháng 11') };

/** The report this building recommends: amortized, usage only, tag before account, shared cost in proportion. */
export const GOOD_QUERY: Query = { column: 'amortized', charges: 'usage-only', owner: 'tag-then-account', split: 'proportional', shareUnused: true };

const dollars = (value: number) => (value < 0 ? `-$${(-value).toFixed(3)}` : `$${value.toFixed(3)}`);
const signedUsd = (value: number) => (value < 0 ? `-${usd(-value)}` : usd(value));

function billStage(id: string, title: LocalizedText): ObservatoryStage {
  return observatoryStage({
    id,
    title,
    nodes: [
      node('fleet', 'server', L('Usage', 'Phần sử dụng'), L('checkout and search', 'checkout và search'), 0, 60),
      node('plan', 'service', same('Compute Savings Plan'), say('${c} per hour', '${c} mỗi giờ', { c: FLEET.commitment.toFixed(3) }), 0, 260),
      node('export', 'database', same('Data Exports'), 'CUR 2.0 · Parquet · S3', 340, 160),
      node('athena', 'service', same('Athena'), 'SQL', 640, 160),
      node('reader', 'user', L('The person who asked', 'Người đặt câu hỏi'), L('one number, please', 'xin một con số'), 920, 160),
    ],
    links: [link('fleet', 'export', L('usage lines', 'dòng usage')), link('plan', 'export', L('fee lines', 'dòng phí')), link('export', 'athena', L('scan', 'quét')), link('athena', 'reader', L('result', 'kết quả'))],
  });
}

// --- One hour ---------------------------------------------------------------------------------

type HourLine = [type: Label, unblended: number, amortized: number];

/** The lines one hour of the plan leaves behind, for a number of running instances. */
export function hourLines(instances: number): HourLine[] {
  const hour = chargeHour(instances, FLEET.commitment, RATE, ON_DEMAND);
  return [
    ['SavingsPlanCoveredUsage', hour.covered * ON_DEMAND, hour.used],
    ['SavingsPlanNegation', -hour.covered * ON_DEMAND, 0],
    ['SavingsPlanRecurringFee', FLEET.commitment, hour.unused],
    ...(hour.overflow > 0 ? [['Usage', hour.overflow, hour.overflow] satisfies HourLine] : []),
  ];
}

function hourPanel(lines: HourLine[], shown: number): StatePanel {
  const visible = lines.slice(0, shown);
  const sum = (index: 1 | 2) => visible.reduce((total, line) => total + line[index], 0);
  return {
    id: 'hour',
    nodeId: 'export',
    title: L('Lines of this hour', 'Các dòng của giờ này'),
    columns: ['line_item_type', 'unblended', 'amortized'],
    rows: [...visible.map(([type, unblended, value]): Label[] => [type, dollars(unblended), dollars(value)]), [L('Sum so far', 'Cộng tới đây'), dollars(sum(1)), dollars(sum(2))]],
  };
}

export function oneHourScenario(): Trace {
  const stage = billStage('cloud-cost-one-hour', L('One hour, four kinds of line', 'Một giờ, bốn loại dòng'));
  const night = hourLines(FLEET.checkout);
  const day = hourLines(FLEET.checkout + FLEET.searchByDay['2026-09']);
  const unused = night[2]?.[2] ?? 0;
  const total = (lines: HourLine[]) => lines.reduce((sum, line) => sum + line[1], 0);

  stage.t.phase(L('03:00, twenty instances', '03:00, hai mươi instance'));
  stage.hop('fleet', 'export', {
    title: same('SavingsPlanCoveredUsage'),
    detail: say('{n} instances run, all covered by the plan. Each line shows what the hour **would** have cost: the unblended cost is the On-Demand price. The price under the plan is in another column, the effective cost.', '{n} instance đang chạy, tất cả được plan phủ. Mỗi dòng cho thấy giờ đó **đáng lẽ** tốn bao nhiêu: chi phí unblended là giá On-Demand. Giá theo plan nằm ở cột khác, cột effective cost.', { n: FLEET.checkout }),
    state: [hourPanel(night, 1)],
  });
  stage.hop('plan', 'export', {
    title: same('SavingsPlanNegation'),
    detail: L('A second line takes the On-Demand amount away again. Leave these lines out of a sum of unblended costs, and you count money that nobody paid.', 'Một dòng thứ hai trừ lại đúng số tiền On-Demand đó. Bỏ các dòng này ra khỏi một phép cộng unblended là bạn đang đếm tiền không ai trả.'),
    state: [hourPanel(night, 2)],
  });
  stage.hop('plan', 'export', {
    title: same('SavingsPlanRecurringFee'),
    detail: say('The commitment itself: {c} for this hour, whatever runs. In the unblended column this is the only real money. In the amortized view the usage already carries its part, so only the unused {u} is left here.', 'Bản thân cam kết: {c} cho giờ này, dù có gì chạy hay không. Trong cột unblended, đây là khoản tiền thật duy nhất. Trong cách nhìn amortized, phần sử dụng đã mang phần của nó, nên ở đây chỉ còn {u} không dùng tới.', { c: dollars(FLEET.commitment), u: dollars(unused) }),
    state: [hourPanel(night, 3)],
  });
  stage.local('export', { status: 'success', title: L('Two columns, one sum', 'Hai cột, một tổng'), detail: say('Both views add up to {x}. They disagree about **where** the money sits: unblended leaves it on the plan, in the account that bought it; amortized moves it to the usage that consumed it.', 'Cả hai cách nhìn đều cộng ra {x}. Chúng khác nhau ở chỗ tiền nằm **ở đâu**: unblended để nó ở plan, trong tài khoản đã mua; amortized chuyển nó về phần sử dụng đã tiêu thụ nó.', { x: dollars(total(night)) }) });

  stage.t.phase(L('15:00, forty instances', '15:00, bốn mươi instance'));
  stage.hop('fleet', 'export', {
    title: L('Usage beyond the plan', 'Phần sử dụng vượt quá plan'),
    detail: say('The plan covers {n} instances. The other {m} appear as plain `Usage` at the On-Demand price, equal in both columns.', 'Plan phủ {n} instance. {m} cái còn lại hiện ra là `Usage` thường theo giá On-Demand, giống nhau ở cả hai cột.', { n: FLEET.planInstances, m: FLEET.checkout + FLEET.searchByDay['2026-09'] - FLEET.planInstances }),
    state: [hourPanel(day, day.length)],
  });
  stage.hop('export', 'athena', { title: say('{x} for the hour', '{x} cho giờ này', { x: dollars(total(day)) }), detail: L('An hour later the same thing is written again, per resource. That is why nobody reads this export by eye, and why SQL is the tool for it.', 'Một giờ sau, tất cả lại được ghi thêm lần nữa, cho từng tài nguyên. Vì thế không ai đọc file này bằng mắt, và SQL là công cụ cho nó.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'same-sum', summary: L('Unblended and amortized agree on the total of the hour and disagree on who carries it.', 'Unblended và amortized đồng ý về tổng của giờ đó và bất đồng về việc ai gánh nó.') }, { night: total(night), day: total(day) });
}

// --- Three months -----------------------------------------------------------------------------

function trendPanel(query: Query, until: number): StatePanel {
  return {
    id: 'trend',
    nodeId: 'reader',
    title: query.column === 'amortized' ? L('Amortized cost', 'Chi phí amortized') : L('Unblended cost', 'Chi phí unblended'),
    columns: [L('Month', 'Tháng'), L('Total', 'Tổng'), L('Checkout, per 1,000 orders', 'Checkout, trên 1.000 đơn'), L('Search, per 1,000 orders', 'Search, trên 1.000 đơn')],
    rows: MONTHS.slice(0, until).map((month): Label[] => {
      const value = report(query, month);
      return [MONTH_NAME[month], usd(value.total), usd(value.unit.checkout), usd(value.unit.search)];
    }),
  };
}

export function threeMonthsScenario(): Trace {
  const stage = billStage('cloud-cost-three-months', L('A spike that is no problem, and a problem that is no spike', 'Một cú vọt không phải vấn đề, và một vấn đề không có cú vọt'));
  const unblended: Query = { ...GOOD_QUERY, column: 'unblended' };
  const [, october, november] = MONTHS.map((month) => report(GOOD_QUERY, month));
  const rise = november && october ? november.unit.search / october.unit.search - 1 : 0;
  const november26 = MONTHS[2] ?? '2026-11';

  stage.t.phase(L('Unblended', 'Unblended'));
  stage.hop('export', 'athena', { title: L('Sum of line_item_unblended_cost', 'Tổng của line_item_unblended_cost'), detail: L('The first query everyone writes. Tax, credits and refunds are already filtered out.', 'Câu truy vấn đầu tiên mà ai cũng viết. Thuế, credit và hoàn tiền đã được lọc ra.') });
  stage.hop('athena', 'reader', { title: L('September and October look calm', 'Tháng 9 và tháng 10 trông yên ả'), detail: say('{a} thousand orders, then {b} thousand. Costs follow.', '{a} nghìn đơn hàng, rồi {b} nghìn. Chi phí đi theo.', { a: ORDERS['2026-09'], b: ORDERS['2026-10'] }), state: [trendPanel(unblended, 2)] });
  stage.hop('athena', 'reader', {
    status: 'error',
    title: L('November: checkout explodes', 'Tháng 11: checkout bùng nổ'),
    detail: say('Checkout costs more than four times as much per order, and search looks cheaper than before. A meeting is called. Which deployment did this?', 'Checkout tốn hơn gấp bốn lần trên mỗi đơn, còn search trông rẻ hơn trước. Một cuộc họp được triệu tập. Lần triển khai nào gây ra chuyện này?'),
    state: [trendPanel(unblended, 3)],
  });
  stage.hop('athena', 'export', {
    title: L('Group November by line type', 'Nhóm tháng 11 theo loại dòng'),
    detail: say('None did. One `Fee` line of {f}: the All Upfront reservation of the orders database was renewed on 1 November and paid for a whole year.', 'Không lần nào. Một dòng `Fee` trị giá {f}: reservation trả hết trước (All Upfront) cho cơ sở dữ liệu orders được gia hạn ngày 1/11 và trả cho cả năm.', { f: usd(RESERVATION.upfront) }),
    state: [terminal('types', 'export', 'athena: SELECT line_item_line_item_type, sum(line_item_unblended_cost) … GROUP BY 1', byType(november26).map((entry) => `${entry.type.padEnd(26)}${signedUsd(entry.unblended).padStart(11)}`))],
  });
  stage.t.phase(L('Amortized', 'Amortized'));
  stage.hop('export', 'athena', { title: L('The same months with effective costs', 'Vẫn những tháng đó, với effective cost'), detail: say('The payment is spread over {d} days, and covered usage carries its Savings Plan price in the account that ran it.', 'Khoản trả trước được rải ra {d} ngày, và phần sử dụng được phủ mang giá Savings Plan của nó trong tài khoản đã chạy nó.', { d: RESERVATION.days }) });
  stage.hop('athena', 'reader', {
    status: 'error',
    title: say('Search costs {p} more per order', 'Search tốn thêm {p} trên mỗi đơn', { p: percent(rise) }),
    detail: say('Checkout is flat. The change is in the team that nobody invited: from November, search runs {b} instances by day instead of {a}, and the extra ones are On-Demand.', 'Checkout đi ngang. Thay đổi nằm ở đội không ai mời họp: từ tháng 11, ban ngày search chạy {b} instance thay vì {a}, và số thêm vào là On-Demand.', { a: FLEET.searchByDay['2026-10'], b: FLEET.searchByDay['2026-11'] }),
    state: [trendPanel(GOOD_QUERY, 3)],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'regression-found', summary: L('Unblended answers "what are we charged this month?". Amortized answers "what does our work cost?". Trends need the second.', 'Unblended trả lời "tháng này bị tính bao nhiêu?". Amortized trả lời "công việc của ta tốn bao nhiêu?". Muốn xem xu hướng thì cần câu thứ hai.') }, { rise });
}

// --- Counted twice ----------------------------------------------------------------------------

export function countedTwiceScenario(): Trace {
  const stage = billStage('cloud-cost-counted-twice', L('The same money, counted twice', 'Cùng một món tiền, đếm hai lần'));
  const month: Month = '2026-10';
  const wrong = report({ ...GOOD_QUERY, column: 'amortized-plus-fee' }, month).total;
  const right = usageCost(month);
  const fee = byType(month).find((entry) => entry.type === 'SavingsPlanRecurringFee');
  const used = (fee?.unblended ?? 0) - (fee?.amortized ?? 0);
  const row = (label: LocalizedText, value: number): Label[] => [label, usd(value)];

  stage.t.phase(L('A better query', 'Một câu truy vấn tốt hơn'));
  stage.hop('fleet', 'export', { title: L('Covered usage, with an effective cost', 'Phần được phủ, có effective cost'), detail: L('The analyst has learned the lesson and replaces the unblended cost of covered usage by its effective cost.', 'Người phân tích đã rút kinh nghiệm và thay chi phí unblended của phần được phủ bằng effective cost của nó.') });
  stage.hop('plan', 'export', { title: L('Recurring fee, untouched', 'Phí định kỳ, để nguyên'), detail: L('For every type that the `CASE` does not mention, `ELSE line_item_unblended_cost` applies. The recurring fee is one of them.', 'Với mọi loại mà `CASE` không nhắc tới, `ELSE line_item_unblended_cost` được áp dụng. Phí định kỳ là một trong số đó.') });
  stage.hop('export', 'athena', { title: L('Sum for October', 'Tổng của tháng 10'), detail: L('The query runs without an error and returns a plausible number. SQL has no opinion about accounting.', 'Câu truy vấn chạy không lỗi và trả về một con số nghe hợp lý. SQL không có ý kiến gì về kế toán.') });
  stage.hop('athena', 'reader', { title: say('{x} in October', '{x} trong tháng 10', { x: usd(wrong) }), detail: L('It goes into the slides.', 'Nó đi thẳng vào slide.') });
  stage.t.phase(L('The control total', 'Tổng đối chiếu'));
  stage.hop('reader', 'athena', {
    status: 'error',
    title: say('Cost Explorer says {x}', 'Cost Explorer nói {x}', { x: usd(right) }),
    detail: L('Same month, amortized costs, without tax, credits and refunds. A query about money is finished when it matches a total that somebody else computed.', 'Cùng tháng, chi phí amortized, không gồm thuế, credit và hoàn tiền. Một câu truy vấn về tiền chỉ xong khi nó khớp với một tổng do nơi khác tính.'),
  });
  stage.local('athena', {
    status: 'error',
    title: say('{x} too much', 'Thừa {x}', { x: usd(wrong - right) }),
    detail: L('The difference is exactly the used part of the commitment. It is in the effective cost of the usage and again in the fee that paid for it. The fee line must count only what was **not** used: total commitment minus used commitment.', 'Phần chênh đúng bằng phần cam kết đã dùng. Nó nằm trong effective cost của phần sử dụng, rồi lại nằm trong khoản phí đã trả cho phần đó. Dòng phí chỉ được đếm phần **không** dùng tới: tổng cam kết trừ cam kết đã dùng.'),
    state: [{ id: 'gap', nodeId: 'athena', title: L('Where the gap comes from', 'Phần chênh từ đâu ra'), columns: [L('Part', 'Phần'), 'USD'], rows: [row(L('Recurring fee', 'Phí định kỳ'), fee?.unblended ?? 0), row(L('Of it unused', 'Trong đó không dùng'), fee?.amortized ?? 0), row(L('Of it used, counted twice', 'Trong đó đã dùng, bị đếm hai lần'), used)] }],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'does-not-reconcile', summary: say('The report shows {w} for a month that cost {r}.', 'Báo cáo cho ra {w} cho một tháng tốn {r}.', { w: usd(wrong), r: usd(right) }) }, { wrong, right, used });
}
