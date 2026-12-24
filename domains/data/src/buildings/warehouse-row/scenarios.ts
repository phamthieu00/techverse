import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { eq, groupBy, rowsPanel, sum, where, type Row } from '../sql-academy/engine';
import { vnd } from '../../sim/table';
import { LINKS, NODES } from './point-in-time-lab';
import {
  applyMove,
  avg,
  BOOKED,
  DIM_COLUMNS,
  factSql,
  initialDim,
  loadFact,
  month,
  MOVE,
  PAID,
  report,
  REPORT_COLUMNS,
  reportSql,
  SCD1_SQL,
  SCD2_SQL,
  sameRows,
  sqlPacket,
  total,
  truthReport,
} from './warehouse';

const LANES = ['crm', 'orders', 'dim', 'fact', 'report'];
const CHANGE_COLUMNS = ['customer_id', 'name', 'city', 'changed_on'];
const CHANGE: Row[] = [{ customer_id: MOVE.customer_id, name: MOVE.name, city: MOVE.city, changed_on: MOVE.on }];
const FACT_COLUMNS = ['f.order_id', 'f.customer_sk', 'f.order_date', 'f.amount'];

const cityRevenue = (rows: Row[], city: string) => Number(rows.find((row) => row['d.city'] === city)?.revenue ?? 0);

// --- Scenario 1: SCD type 2 and a point-in-time fact load ---------------------------------

export function typeTwo(): Trace {
  const t = traceBuilder({ id: 'warehouse-scd2', title: L('Type 2: a new version for the move', 'Type 2: một phiên bản mới cho lần chuyển nhà'), nodes: NODES, links: LINKS, lanes: LANES });
  const before = initialDim();
  t.phase(L('Change capture', 'Bắt thay đổi'));
  t.local('crm', {
    duration: 30,
    title: { en: `${MOVE.name}: ${MOVE.from} → ${MOVE.city}`, vi: `${MOVE.name}: ${MOVE.from} → ${MOVE.city}` },
    detail: L(
      'The CRM is an OLTP system: it keeps only the current address, updated in place. The nightly extract lands the change in `staging.customer_changes`, with the date it took effect.',
      'CRM là một hệ OLTP: nó chỉ giữ địa chỉ hiện tại và cập nhật tại chỗ. Bản extract hằng đêm đưa thay đổi vào `staging.customer_changes`, kèm ngày thay đổi có hiệu lực.',
    ),
    state: [rowsPanel('change', same('staging.customer_changes'), CHANGE_COLUMNS, CHANGE, 'crm')],
  });
  t.hop('crm', 'dim', {
    duration: 30,
    title: L('Before the merge', 'Trước khi merge'),
    detail: { en: `dim_customer has one version per customer, each with its own surrogate key. ${MOVE.name} is \`customer_sk = 1\`, valid from go-live to \`9999-12-31\`.`, vi: `dim_customer có mỗi khách hàng một phiên bản, mỗi phiên bản một surrogate key riêng. ${MOVE.name} là \`customer_sk = 1\`, có hiệu lực từ ngày go-live tới \`9999-12-31\`.` },
    packet: sqlPacket('scd2', SCD2_SQL),
    state: [rowsPanel('dim', same('dim_customer'), DIM_COLUMNS, before, 'dim')],
  });
  const closed = before.map((row) => (row.customer_id === MOVE.customer_id ? { ...row, valid_to: MOVE.on, is_current: 'f' } : row));
  t.local('dim', {
    duration: 30,
    title: same('UPDATE 1'),
    detail: { en: `\`city\` is a tracked attribute and it changed, so the current version is closed: \`valid_to = '${MOVE.on}'\`, \`is_current = false\`. Nothing is deleted.`, vi: `\`city\` là thuộc tính được theo dõi lịch sử và nó đã đổi, nên phiên bản hiện tại bị đóng: \`valid_to = '${MOVE.on}'\`, \`is_current = false\`. Không có gì bị xoá.` },
    state: [rowsPanel('dim', same('dim_customer'), DIM_COLUMNS, closed, 'dim')],
  });
  const after = applyMove(before, 'type2');
  const newSk = Number(after[after.length - 1].customer_sk);
  t.local('dim', {
    duration: 30,
    title: same('INSERT 0 1'),
    detail: {
      en: `A new version gets the next surrogate key, \`customer_sk = ${newSk}\`, valid from \`${MOVE.on}\`. The same \`customer_id\` now appears twice, which is why the natural key can no longer be the join key.`,
      vi: `Phiên bản mới nhận surrogate key kế tiếp, \`customer_sk = ${newSk}\`, có hiệu lực từ \`${MOVE.on}\`. Cùng một \`customer_id\` giờ xuất hiện hai lần, nên natural key không còn dùng làm khoá join được nữa.`,
    },
    state: [rowsPanel('dim', same('dim_customer'), DIM_COLUMNS, after, 'dim')],
  });

  t.phase(L('Fact load', 'Nạp fact'));
  t.hop('orders', 'fact', { duration: 30, title: { en: `${PAID.length} paid orders`, vi: `${PAID.length} đơn đã thanh toán` }, detail: L('One fact row per paid order: that is the declared grain.', 'Mỗi đơn đã thanh toán một dòng fact: đó là grain đã khai báo.'), packet: sqlPacket('load', factSql('point-in-time', 'half-open')) });
  const fact = loadFact(after, 'point-in-time', 'half-open');
  const anRows = fact.filter((row) => PAID.some((order) => order.order_id === row['f.order_id'] && order.customer_id === MOVE.customer_id));
  t.hop('dim', 'fact', {
    status: 'success',
    duration: 40,
    title: { en: `INSERT 0 ${fact.length}`, vi: `INSERT 0 ${fact.length}` },
    detail: {
      en: `Each order looks up the version whose half-open interval \`[valid_from, valid_to)\` contains its date. ${MOVE.name}'s orders: ${anRows.map((row) => `${String(row['f.order_id'])} → sk ${String(row['f.customer_sk'])}`).join(', ')}. The order placed on ${MOVE.on} belongs to the new version only.`,
      vi: `Mỗi đơn tra phiên bản có khoảng nửa mở \`[valid_from, valid_to)\` chứa ngày của nó. Các đơn của ${MOVE.name}: ${anRows.map((row) => `${String(row['f.order_id'])} → sk ${String(row['f.customer_sk'])}`).join(', ')}. Đơn đặt ngày ${MOVE.on} chỉ thuộc về phiên bản mới.`,
    },
    state: [rowsPanel('fact', same('fact_orders'), FACT_COLUMNS, fact, 'fact')],
  });

  t.phase(L('Report', 'Báo cáo'));
  const result = report(fact, after, 'point-in-time');
  const ok = sameRows(result, truthReport(), REPORT_COLUMNS);
  t.hop('fact', 'report', {
    status: ok ? 'success' : 'error',
    duration: 30,
    title: { en: `${vnd(total(result))} VND in ${result.length} rows`, vi: `${vnd(total(result))} VND trong ${result.length} dòng` },
    detail: L('The report joins on `customer_sk` and needs no date logic at all: the history was resolved once, at load time.', 'Báo cáo join theo `customer_sk` và không cần chút logic ngày tháng nào: lịch sử đã được giải quyết một lần, lúc nạp.'),
    packet: sqlPacket('report', reportSql('point-in-time')),
    state: [rowsPanel('result', L('Revenue by month and city', 'Doanh thu theo tháng và thành phố'), REPORT_COLUMNS, result)],
  });
  return t.build(
    {
      ok,
      code: ok ? 'history-kept' : 'mismatch',
      summary: { en: `${after.length} dimension rows, ${fact.length} fact rows, ${vnd(total(result))} VND, each order under the city of its day.`, vi: `${after.length} dòng dimension, ${fact.length} dòng fact, ${vnd(total(result))} VND, mỗi đơn thuộc thành phố của ngày đặt.` },
    },
    { dimRows: after.length, factRows: fact.length, total: total(result), newSk },
  );
}

// --- Scenario 2: SCD type 1 rewrites a report already published ---------------------------

export function typeOne(): Trace {
  const t = traceBuilder({ id: 'warehouse-scd1', title: L('Type 1: the overwrite that moved February', 'Type 1: lần ghi đè dời cả tháng 2'), nodes: NODES, links: LINKS, lanes: LANES });
  const before = initialDim();
  const fact = loadFact(before, 'point-in-time', 'half-open');
  const published = month(report(fact, before, 'point-in-time'), '2026-02');
  t.phase(L('1 March: February is published', 'Ngày 1/3: công bố tháng 2'));
  t.hop('fact', 'report', {
    duration: 30,
    title: { en: `February: ${MOVE.from} ${vnd(cityRevenue(published, MOVE.from))} VND`, vi: `Tháng 2: ${MOVE.from} ${vnd(cityRevenue(published, MOVE.from))} VND` },
    detail: L('The February close is sent to regional managers and their bonuses are calculated from it.', 'Báo cáo chốt tháng 2 được gửi cho quản lý vùng và thưởng của họ được tính từ đó.'),
    packet: sqlPacket('report', reportSql('point-in-time')),
    state: [rowsPanel('published', L('February, as published', 'Tháng 2, như đã công bố'), REPORT_COLUMNS, published)],
  });

  t.phase(L(`${MOVE.on}: ${MOVE.name} moves`, `${MOVE.on}: ${MOVE.name} chuyển nhà`));
  t.local('crm', { duration: 30, title: { en: `${MOVE.name}: ${MOVE.from} → ${MOVE.city}`, vi: `${MOVE.name}: ${MOVE.from} → ${MOVE.city}` }, detail: L('The same change as in the type 2 scenario.', 'Cùng thay đổi như trong kịch bản type 2.'), state: [rowsPanel('change', same('staging.customer_changes'), CHANGE_COLUMNS, CHANGE, 'crm')] });
  const after = applyMove(before, 'type1');
  t.hop('crm', 'dim', {
    status: 'error',
    duration: 30,
    title: same('UPDATE 1'),
    detail: {
      en: `Type 1 overwrites \`city\` on \`customer_sk = 1\`. Still ${after.length} rows: the old value is gone, and every fact row that points at sk 1, including February's, now reads ${MOVE.city}.`,
      vi: `Type 1 ghi đè \`city\` trên \`customer_sk = 1\`. Vẫn ${after.length} dòng: giá trị cũ đã mất, và mọi dòng fact trỏ tới sk 1, kể cả của tháng 2, giờ đều đọc ra ${MOVE.city}.`,
    },
    packet: sqlPacket('scd1', SCD1_SQL),
    state: [rowsPanel('dim', same('dim_customer'), DIM_COLUMNS, after, 'dim')],
  });

  t.phase(L('31 March: an auditor reruns February', 'Ngày 31/3: kiểm toán chạy lại tháng 2'));
  const rerun = month(report(fact, after, 'point-in-time'), '2026-02');
  const rewritten = !sameRows(rerun, published, REPORT_COLUMNS);
  t.hop('fact', 'report', {
    status: rewritten ? 'error' : 'success',
    duration: 30,
    title: { en: `February: ${MOVE.from} ${vnd(cityRevenue(rerun, MOVE.from))} VND`, vi: `Tháng 2: ${MOVE.from} ${vnd(cityRevenue(rerun, MOVE.from))} VND` },
    detail: {
      en: `Same fact rows, same query, different answer: ${vnd(cityRevenue(published, MOVE.from) - cityRevenue(rerun, MOVE.from))} VND of February revenue moved from ${MOVE.from} to ${MOVE.city}. Type 1 is right for corrections, such as a misspelt name; it is wrong for any attribute you report history by.`,
      vi: `Cùng các dòng fact, cùng câu query, câu trả lời lại khác: ${vnd(cityRevenue(published, MOVE.from) - cityRevenue(rerun, MOVE.from))} VND doanh thu tháng 2 đã chuyển từ ${MOVE.from} sang ${MOVE.city}. Type 1 đúng cho việc sửa lỗi, như một cái tên gõ sai; nó sai với mọi thuộc tính mà bạn báo cáo theo lịch sử.`,
    },
    state: [rowsPanel('published', L('February, as published', 'Tháng 2, như đã công bố'), REPORT_COLUMNS, published), rowsPanel('rerun', L('February, rerun today', 'Tháng 2, chạy lại hôm nay'), REPORT_COLUMNS, rerun)],
  });
  return t.build(
    {
      ok: !rewritten,
      code: rewritten ? 'history-rewritten' : 'stable',
      summary: { en: `February ${MOVE.from}: ${vnd(cityRevenue(published, MOVE.from))} VND when published, ${vnd(cityRevenue(rerun, MOVE.from))} VND when rerun.`, vi: `Tháng 2 ở ${MOVE.from}: ${vnd(cityRevenue(published, MOVE.from))} VND lúc công bố, ${vnd(cityRevenue(rerun, MOVE.from))} VND khi chạy lại.` },
    },
    { publishedHanoi: cityRevenue(published, MOVE.from), rerunHanoi: cityRevenue(rerun, MOVE.from), dimRows: after.length, booked: BOOKED },
  );
}

// --- Scenario 3: additive, semi-additive and non-additive measures ------------------------

export const DAYS = ['2026-03-16', '2026-03-17', '2026-03-18', '2026-03-19', '2026-03-20', '2026-03-21', '2026-03-22'];
const STOCK: Record<string, { on_hand: number[]; ordered: number[]; shipped: number[] }> = {
  'HN-01': { on_hand: [1200, 1150, 1080, 1320, 1260, 1190, 1140], ordered: [60, 55, 70, 65, 50, 40, 60], shipped: [60, 54, 68, 64, 50, 38, 58] },
  'HCM-01': { on_hand: [900, 860, 820, 780, 1010, 970, 930], ordered: [6, 5, 8, 4, 7, 5, 5], shipped: [5, 4, 6, 3, 5, 4, 3] },
};

/** fact_inventory_daily: one row per warehouse per day, a periodic snapshot. */
export const INVENTORY: Row[] = Object.entries(STOCK).flatMap(([warehouse, series]) =>
  DAYS.map((day, index) => ({
    'i.warehouse': warehouse,
    'i.snapshot_date': day,
    'i.on_hand': series.on_hand[index],
    'i.units_ordered': series.ordered[index],
    'i.units_shipped': series.shipped[index],
    'i.fill_rate': Math.round((1000 * series.shipped[index]) / series.ordered[index]) / 10,
  })),
);

const round1 = (value: number) => Math.round(value * 10) / 10;

const SNAPSHOT_NODES: TraceNode[] = [
  { id: 'snapshot', kind: 'storage', label: same('fact_inventory_daily'), caption: L(`${INVENTORY.length} rows`, `${INVENTORY.length} dòng`), position: { x: 0, y: 100 } },
  { id: 'query', kind: 'stage', label: L('Query', 'Truy vấn'), position: { x: 300, y: 100 } },
  { id: 'dashboard', kind: 'client', label: L('Stock dashboard', 'Dashboard tồn kho'), position: { x: 600, y: 100 } },
];
const SNAPSHOT_LINKS: TraceLink[] = [
  { id: 'snapshot-query', a: 'snapshot', b: 'query', logical: true },
  { id: 'query-dashboard', a: 'query', b: 'dashboard', logical: true },
];

const WEEK = `snapshot_date BETWEEN '${DAYS[0]}' AND '${DAYS[DAYS.length - 1]}'`;

export function measures(): Trace {
  const t = traceBuilder({ id: 'warehouse-measures', title: L('What may be summed, and over what', 'Được phép cộng cái gì, và cộng theo chiều nào'), nodes: SNAPSHOT_NODES, links: SNAPSHOT_LINKS });
  const last = DAYS[DAYS.length - 1];
  t.phase(L('The snapshot', 'Bảng snapshot'));
  t.local('snapshot', {
    duration: 30,
    title: { en: `${INVENTORY.length} rows: ${Object.keys(STOCK).length} warehouses × ${DAYS.length} days`, vi: `${INVENTORY.length} dòng: ${Object.keys(STOCK).length} kho × ${DAYS.length} ngày` },
    detail: L(
      'A **periodic snapshot** fact: its grain is one warehouse on one day. `on_hand` is a level measured at midnight; `units_ordered` and `units_shipped` are flows that happened during the day; `fill_rate` is a ratio stored per row.',
      'Một fact dạng **periodic snapshot**: grain là một kho trong một ngày. `on_hand` là mức tồn đo lúc nửa đêm; `units_ordered` và `units_shipped` là lưu lượng phát sinh trong ngày; `fill_rate` là một tỉ lệ lưu trên từng dòng.',
    ),
    state: [rowsPanel('inventory', same('fact_inventory_daily'), ['i.warehouse', 'i.snapshot_date', 'i.on_hand', 'i.units_ordered', 'i.units_shipped', 'i.fill_rate'], INVENTORY, 'snapshot')],
  });

  t.phase(L('Semi-additive: stock on hand', 'Semi-additive: tồn kho'));
  const summed = groupBy(INVENTORY, ['i.warehouse'], { week_sum: sum('i.on_hand') });
  const summedSql = `SELECT warehouse, SUM(on_hand) AS on_hand\nFROM fact_inventory_daily\nWHERE ${WEEK}\nGROUP BY warehouse;`;
  const peak = Math.max(...INVENTORY.map((row) => Number(row['i.on_hand'])));
  t.hop('snapshot', 'query', { duration: 20, title: L('SUM(on_hand) over the week', 'SUM(on_hand) cho cả tuần'), detail: L('The dashboard’s first draft.', 'Bản nháp đầu tiên của dashboard.'), packet: sqlPacket('summed', summedSql) });
  t.local('query', {
    status: 'error',
    duration: 30,
    title: { en: `HN-01: ${String(summed[0].week_sum)} units`, vi: `HN-01: ${String(summed[0].week_sum)} đơn vị` },
    detail: {
      en: `No warehouse ever held more than ${peak} units. Summing a level across time counts the same boxes once per day they sat on the shelf. \`on_hand\` is **semi-additive**: it adds across warehouses, never across days.`,
      vi: `Chưa kho nào từng chứa quá ${peak} đơn vị. Cộng một mức tồn theo thời gian là đếm cùng những thùng hàng một lần cho mỗi ngày chúng nằm trên kệ. \`on_hand\` là **semi-additive**: cộng được theo kho, không bao giờ cộng theo ngày.`,
    },
    state: [rowsPanel('summed', L('SUM over days (wrong)', 'SUM theo ngày (sai)'), ['i.warehouse', 'week_sum'], summed)],
  });
  const closing = where(INVENTORY, (row) => eq(row['i.snapshot_date'], last));
  const closingTotal = Number(sum('i.on_hand')(closing));
  const average = groupBy(INVENTORY, ['i.warehouse'], { avg_on_hand: avg('i.on_hand') }).map((row) => ({ ...row, avg_on_hand: round1(Number(row.avg_on_hand)) }));
  const closingRows = [...closing.map((row) => ({ 'i.warehouse': row['i.warehouse'], closing: row['i.on_hand'] })), { 'i.warehouse': 'total', closing: closingTotal }];
  t.local('query', {
    status: 'success',
    duration: 30,
    title: { en: `Closing stock ${closingTotal} units; average per warehouse`, vi: `Tồn cuối kỳ ${closingTotal} đơn vị; trung bình theo kho` },
    detail: {
      en: `Across time, take the value at one point (\`WHERE snapshot_date = '${last}'\`, the closing stock) or an average (\`round(AVG(on_hand), 1)\`). Across warehouses on that one day, \`SUM\` is fine: ${closing.map((row) => String(row['i.on_hand'])).join(' + ')} = ${closingTotal}. A bank balance behaves the same way.`,
      vi: `Theo thời gian, hãy lấy giá trị tại một thời điểm (\`WHERE snapshot_date = '${last}'\`, tồn cuối kỳ) hoặc lấy trung bình (\`round(AVG(on_hand), 1)\`). Theo kho trong cùng ngày đó thì \`SUM\` vẫn đúng: ${closing.map((row) => String(row['i.on_hand'])).join(' + ')} = ${closingTotal}. Số dư tài khoản ngân hàng cũng y như vậy.`,
    },
    state: [rowsPanel('closing', { en: `Closing stock, ${last}`, vi: `Tồn cuối kỳ, ${last}` }, ['i.warehouse', 'closing'], closingRows), rowsPanel('average', L('Average daily stock', 'Tồn kho trung bình mỗi ngày'), ['i.warehouse', 'avg_on_hand'], average)],
  });

  t.phase(L('Additive and non-additive', 'Additive và non-additive'));
  const shipped = Number(sum('i.units_shipped')(INVENTORY));
  const ordered = Number(sum('i.units_ordered')(INVENTORY));
  const avgOfRatios = round1(Number(avg('i.fill_rate')(INVENTORY)));
  const ratioOfSums = round1((100 * shipped) / ordered);
  t.hop('snapshot', 'query', {
    duration: 20,
    title: L('Fill rate for the week', 'Fill rate của cả tuần'),
    detail: L('`units_shipped` is fully **additive**: sum it over any dimension. `fill_rate` is **non-additive**: neither a sum nor an average of it means anything.', '`units_shipped` là **additive** hoàn toàn: cộng theo chiều nào cũng được. `fill_rate` là **non-additive**: cả tổng lẫn trung bình của nó đều vô nghĩa.'),
    packet: sqlPacket('fill', `SELECT round(AVG(fill_rate), 1)                                 AS avg_of_ratios,\n       round(100.0 * SUM(units_shipped) / SUM(units_ordered), 1) AS ratio_of_sums\nFROM fact_inventory_daily\nWHERE ${WEEK};`),
  });
  t.local('query', {
    status: 'success',
    duration: 30,
    title: { en: `${avgOfRatios}% vs ${ratioOfSums}%`, vi: `${avgOfRatios}% so với ${ratioOfSums}%` },
    detail: {
      en: `Averaging the daily ratios gives HCM-01's handful of units the same weight as HN-01's hundreds. Store the numerator and denominator, which are additive, and divide at the end: ${shipped} / ${ordered} = ${ratioOfSums}%.`,
      vi: `Lấy trung bình các tỉ lệ theo ngày khiến vài đơn vị ở HCM-01 nặng ngang hàng trăm đơn vị ở HN-01. Hãy lưu tử số và mẫu số, vốn là additive, rồi chia ở bước cuối: ${shipped} / ${ordered} = ${ratioOfSums}%.`,
    },
    state: [{ id: 'fill', nodeId: 'query', title: L('Fill rate', 'Fill rate'), columns: ['avg_of_ratios', 'ratio_of_sums'], rows: [[`${avgOfRatios}`, `${ratioOfSums}`]] }],
  });
  t.hop('query', 'dashboard', {
    status: 'success',
    duration: 20,
    title: L('Each measure aggregated by its own rule', 'Mỗi measure được tổng hợp theo quy tắc của nó'),
    detail: L('Semantic layers such as LookML or dbt metrics exist partly to encode these rules once, so that nobody drags a SUM onto a balance again.', 'Các semantic layer như LookML hay dbt metrics ra đời một phần để mã hoá những quy tắc này một lần, để không ai còn kéo SUM vào một số dư nữa.'),
  });
  const summary: LocalizedText = {
    en: `on_hand: ${String(summed[0].week_sum)} summed vs ${closingTotal} closing; fill rate ${avgOfRatios}% averaged vs ${ratioOfSums}% from sums.`,
    vi: `on_hand: cộng dồn ra ${String(summed[0].week_sum)} so với tồn cuối ${closingTotal}; fill rate trung bình ${avgOfRatios}% so với ${ratioOfSums}% tính từ tổng.`,
  };
  return t.build({ ok: true, code: 'measures-classified', summary }, { summedHanoi: Number(summed[0].week_sum), closing: closingTotal, avgOfRatios, ratioOfSums });
}
