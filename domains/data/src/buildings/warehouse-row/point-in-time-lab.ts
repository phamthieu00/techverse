import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { rowsPanel } from '../sql-academy/engine';
import { vnd } from '../../sim/table';
import {
  BOOKED,
  buildDim,
  DIM_COLUMNS,
  factSql,
  loadFact,
  month,
  MOVE,
  PAID,
  report,
  REPORT_COLUMNS,
  reportSql,
  rowsPerOrder,
  SCD1_SQL,
  SCD2_SQL,
  sameRows,
  sqlPacket,
  total,
  truthReport,
  type Boundary,
  type FactKey,
  type ScdType,
} from './warehouse';

/**
 * "Paid revenue by month and by the city the customer lived in when they
 * ordered." Three modelling choices decide the answer: how the customer
 * dimension handles a change, what key the fact table stores, and how the
 * point-in-time lookup compares dates.
 */

export const NODES: TraceNode[] = [
  { id: 'crm', kind: 'database', label: L('CRM customers', 'Khách hàng trong CRM'), position: { x: 0, y: 0 } },
  { id: 'orders', kind: 'database', label: L('staging.orders', 'staging.orders'), position: { x: 0, y: 220 } },
  { id: 'dim', kind: 'storage', label: same('dim_customer'), position: { x: 300, y: 0 } },
  { id: 'fact', kind: 'storage', label: same('fact_orders'), position: { x: 300, y: 220 } },
  { id: 'report', kind: 'client', label: L('Revenue by city', 'Doanh thu theo thành phố'), position: { x: 620, y: 110 } },
];

export const LINKS: TraceLink[] = [
  { id: 'crm-dim', a: 'crm', b: 'dim', logical: true },
  { id: 'orders-fact', a: 'orders', b: 'fact', logical: true },
  { id: 'dim-fact', a: 'dim', b: 'fact', logical: true },
  { id: 'fact-report', a: 'fact', b: 'report', logical: true },
  { id: 'dim-report', a: 'dim', b: 'report', logical: true },
];

const FACT_COLUMNS: Record<'natural' | 'sk', string[]> = {
  natural: ['f.order_id', 'f.customer_id', 'f.order_date', 'f.amount'],
  sk: ['f.order_id', 'f.customer_sk', 'f.order_date', 'f.amount'],
};

const rowsText = (n: number): LocalizedText => ({ en: `${n} ${n === 1 ? 'row' : 'rows'}`, vi: `${n} dòng` });

export function runModel(scd: ScdType, key: FactKey, boundary: Boundary): Trace {
  const t = traceBuilder({ id: `point-in-time-${scd}-${key}-${boundary}`, title: L('Revenue by the city at the time of the order', 'Doanh thu theo thành phố tại thời điểm đặt đơn'), nodes: NODES, links: LINKS });
  const dim = buildDim(scd);

  t.phase(L('Dimension', 'Dimension'));
  t.hop('crm', 'dim', {
    duration: 40,
    title: { en: `${MOVE.name} moves to ${MOVE.city} on ${MOVE.on}`, vi: `${MOVE.name} chuyển tới ${MOVE.city} ngày ${MOVE.on}` },
    detail:
      scd === 'type1'
        ? { en: `Type 1: the row is overwritten (\`UPDATE 1\`). dim_customer has ${dim.length} rows and no memory that ${MOVE.name} ever lived in ${MOVE.from}.`, vi: `Type 1: dòng bị ghi đè (\`UPDATE 1\`). dim_customer có ${dim.length} dòng và không còn nhớ rằng ${MOVE.name} từng sống ở ${MOVE.from}.` }
        : { en: `Type 2: the current version is closed with \`valid_to = '${MOVE.on}'\` (\`UPDATE 1\`) and a new version starts the same day (\`INSERT 0 1\`). dim_customer has ${dim.length} rows; ${MOVE.name} now has two surrogate keys and one natural key.`, vi: `Type 2: phiên bản hiện tại được đóng lại với \`valid_to = '${MOVE.on}'\` (\`UPDATE 1\`) và một phiên bản mới bắt đầu ngay ngày đó (\`INSERT 0 1\`). dim_customer có ${dim.length} dòng; ${MOVE.name} giờ có hai surrogate key và một natural key.` },
    packet: sqlPacket('scd', scd === 'type1' ? SCD1_SQL : SCD2_SQL),
    state: [rowsPanel('dim', same('dim_customer'), DIM_COLUMNS, dim, 'dim')],
  });

  t.phase(L('Fact load', 'Nạp fact'));
  t.hop('orders', 'fact', {
    duration: 30,
    title: { en: `${PAID.length} paid orders, rebuilt tonight`, vi: `${PAID.length} đơn đã thanh toán, dựng lại đêm nay` },
    detail: L('The fact table is rebuilt from staging in one run after the move, as it is after a backfill or a model change. Its grain is one row per paid order.', 'Bảng fact được dựng lại từ staging trong một lượt chạy sau khi khách chuyển nhà, như sau một lần backfill hay khi đổi mô hình. Grain của nó là mỗi đơn đã thanh toán một dòng.'),
    packet: sqlPacket('load', factSql(key, boundary)),
  });
  const fact = loadFact(dim, key, boundary);
  const perOrder = rowsPerOrder(fact);
  const duplicated = perOrder.filter((row) => Number(row.rows) > 1).map((row) => String(row['f.order_id']));
  t.hop('dim', 'fact', {
    status: fact.length === PAID.length ? 'delivered' : 'error',
    duration: 40,
    title: { en: `INSERT 0 ${fact.length}`, vi: `INSERT 0 ${fact.length}` },
    detail:
      key === 'natural'
        ? L('No lookup: the fact keeps the natural key `customer_id`, and the report will have to decide which version of the customer to join.', 'Không tra cứu gì: fact giữ natural key `customer_id`, và báo cáo sẽ phải tự quyết định join với phiên bản nào của khách hàng.')
        : key === 'current'
          ? L('Every order takes the surrogate key of the version that is current **now**, whatever the order date.', 'Mọi đơn đều lấy surrogate key của phiên bản đang hiện hành **lúc này**, bất kể ngày đặt đơn.')
          : duplicated.length > 0
            ? { en: `Order ${duplicated.join(', ')} was placed on ${MOVE.on}, the day one version ends and the next begins. \`BETWEEN\` includes both ends, so it matched both versions and was loaded twice.`, vi: `Đơn ${duplicated.join(', ')} được đặt ngày ${MOVE.on}, đúng ngày một phiên bản kết thúc và phiên bản kế tiếp bắt đầu. \`BETWEEN\` bao gồm cả hai đầu mút, nên đơn này khớp cả hai phiên bản và bị nạp hai lần.` }
            : L('Each order matched exactly one version: the one whose half-open interval `[valid_from, valid_to)` contains the order date.', 'Mỗi đơn khớp đúng một phiên bản: phiên bản có khoảng nửa mở `[valid_from, valid_to)` chứa ngày đặt đơn.'),
    state: [rowsPanel('fact', same('fact_orders'), FACT_COLUMNS[key === 'natural' ? 'natural' : 'sk'], fact, 'fact')],
  });

  t.phase(L('Report', 'Báo cáo'));
  const result = report(fact, dim, key);
  const expected = truthReport();
  const reportTotal = total(result);
  const febOk = sameRows(month(result, '2026-02'), month(expected, '2026-02'), REPORT_COLUMNS);
  const marOk = sameRows(month(result, '2026-03'), month(expected, '2026-03'), REPORT_COLUMNS);
  const ok = febOk && marOk && reportTotal === BOOKED;
  t.hop('fact', 'report', {
    duration: 30,
    title: rowsText(result.length),
    detail: key === 'natural' && scd === 'type2'
      ? { en: `Joined on \`customer_id\`, each of ${MOVE.name}'s orders meets both versions of ${MOVE.name} and is counted under both cities.`, vi: `Join theo \`customer_id\`, mỗi đơn của ${MOVE.name} gặp cả hai phiên bản của ${MOVE.name} và được đếm ở cả hai thành phố.` }
      : L('Revenue is summed by month and by the city on the joined dimension row.', 'Doanh thu được cộng theo tháng và theo thành phố trên dòng dimension được join.'),
    packet: sqlPacket('report', reportSql(key)),
  });
  t.local('report', {
    status: ok ? 'success' : 'error',
    duration: 30,
    title: { en: `Report total ${vnd(reportTotal)} VND, booked ${vnd(BOOKED)} VND`, vi: `Tổng báo cáo ${vnd(reportTotal)} VND, ghi sổ ${vnd(BOOKED)} VND` },
    detail: ok
      ? L('Every order is counted once, under the city the customer lived in that day.', 'Mỗi đơn được đếm đúng một lần, dưới thành phố khách hàng sống vào ngày đó.')
      : !febOk && reportTotal === BOOKED
        ? { en: `The total is right but February has moved: ${MOVE.name}'s February order now shows under ${MOVE.city}, a city ${MOVE.name} did not live in until ${MOVE.on}.`, vi: `Tổng thì đúng nhưng tháng 2 đã bị dịch chuyển: đơn tháng 2 của ${MOVE.name} giờ nằm ở ${MOVE.city}, nơi ${MOVE.name} chưa sống cho tới ${MOVE.on}.` }
        : L('Compare each month and city with the CRM’s own history.', 'Hãy so từng tháng và từng thành phố với lịch sử trong CRM.'),
    state: [rowsPanel('result', L('The report', 'Báo cáo'), REPORT_COLUMNS, result), rowsPanel('truth', L('From the CRM history', 'Theo lịch sử trong CRM'), REPORT_COLUMNS, expected)],
  });

  const summary: LocalizedText = ok
    ? { en: `Reconciled: ${vnd(reportTotal)} VND, February and March by the city at the time.`, vi: `Khớp: ${vnd(reportTotal)} VND, tháng 2 và tháng 3 theo thành phố tại thời điểm đó.` }
    : { en: `Report ${vnd(reportTotal)} VND vs booked ${vnd(BOOKED)} VND; February ${febOk ? 'right' : 'wrong'}, March ${marOk ? 'right' : 'wrong'}.`, vi: `Báo cáo ${vnd(reportTotal)} VND so với ghi sổ ${vnd(BOOKED)} VND; tháng 2 ${febOk ? 'đúng' : 'sai'}, tháng 3 ${marOk ? 'đúng' : 'sai'}.` };
  return t.build({ ok, code: ok ? 'reconciled' : 'mismatch', summary }, { dimRows: dim.length, factRows: fact.length, total: reportTotal, booked: BOOKED, february: febOk, march: marOk });
}

const pick = <T extends string>(value: unknown, options: T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export const pointInTimeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Report paid revenue by month and by the city each customer lived in **on the day of the order**, with every order counted once.',
    'Báo cáo doanh thu đã thanh toán theo tháng và theo thành phố mà khách hàng sống **vào ngày đặt đơn**, mỗi đơn được đếm đúng một lần.',
  ),
  brief: L(
    `**${MOVE.name}** moved from ${MOVE.from} to ${MOVE.city} on \`${MOVE.on}\` and ordered again that same day. Regional managers are paid on the revenue of their city, so the February and early-March orders must stay in ${MOVE.from}. Tonight \`fact_orders\` is rebuilt from scratch. Choose how \`dim_customer\` handles the move, what key the fact stores, and how the lookup compares dates. In this dimension a closed version's \`valid_to\` equals the next version's \`valid_from\`, and a current row has \`valid_to = '9999-12-31'\`.`,
    `**${MOVE.name}** chuyển từ ${MOVE.from} tới ${MOVE.city} ngày \`${MOVE.on}\` và đặt thêm một đơn ngay hôm đó. Quản lý vùng được trả thưởng theo doanh thu thành phố của mình, nên các đơn tháng 2 và đầu tháng 3 phải ở lại ${MOVE.from}. Đêm nay \`fact_orders\` được dựng lại từ đầu. Hãy chọn cách \`dim_customer\` xử lý việc chuyển nhà, khoá mà fact lưu, và cách phép tra cứu so sánh ngày. Trong dimension này, \`valid_to\` của một phiên bản đã đóng bằng \`valid_from\` của phiên bản kế tiếp, và dòng hiện hành có \`valid_to = '9999-12-31'\`.`,
  ),
  params: [
    {
      id: 'scd',
      kind: 'select',
      label: L('When a customer changes city', 'Khi khách hàng đổi thành phố'),
      options: [
        { value: 'type1', label: L('Type 1: overwrite the row', 'Type 1: ghi đè dòng cũ') },
        { value: 'type2', label: L('Type 2: close the row, add a version', 'Type 2: đóng dòng cũ, thêm phiên bản mới') },
      ],
      default: 'type1',
    },
    {
      id: 'key',
      kind: 'select',
      label: L('What fact_orders stores', 'fact_orders lưu khoá gì'),
      options: [
        { value: 'natural', label: L('The natural key customer_id', 'Natural key customer_id') },
        { value: 'current', label: L('customer_sk of the current version', 'customer_sk của phiên bản hiện hành') },
        { value: 'point-in-time', label: L('customer_sk of the version valid on the order date', 'customer_sk của phiên bản có hiệu lực vào ngày đặt đơn') },
      ],
      default: 'natural',
    },
    {
      id: 'boundary',
      kind: 'select',
      label: L('Date test in the lookup', 'Phép so ngày trong tra cứu'),
      options: [
        { value: 'between', label: same('ordered_on BETWEEN valid_from AND valid_to') },
        { value: 'half-open', label: same('ordered_on >= valid_from AND ordered_on < valid_to') },
      ],
      default: 'between',
    },
  ],
  simulate(config: LabConfig) {
    return runModel(pick(config.scd, ['type1', 'type2'], 'type1'), pick(config.key, ['natural', 'current', 'point-in-time'], 'natural'), pick(config.boundary, ['between', 'half-open'], 'between'));
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const reportTotal = Number(facts.total ?? 0);
    return [
      {
        id: 'once',
        label: { en: `Every order counted once: total ${vnd(BOOKED)} VND`, vi: `Mỗi đơn đếm một lần: tổng ${vnd(BOOKED)} VND` },
        passed: reportTotal === BOOKED,
        detail: { en: `Report total ${vnd(reportTotal)} VND from ${Number(facts.factRows ?? 0)} fact rows`, vi: `Tổng báo cáo ${vnd(reportTotal)} VND từ ${Number(facts.factRows ?? 0)} dòng fact` },
      },
      {
        id: 'february',
        label: { en: `February stays where it happened: ${MOVE.name}'s order in ${MOVE.from}`, vi: `Tháng 2 ở đúng nơi nó xảy ra: đơn của ${MOVE.name} thuộc ${MOVE.from}` },
        passed: facts.february === true,
      },
      {
        id: 'march',
        label: { en: `March splits ${MOVE.name} at ${MOVE.on}`, vi: `Tháng 3 tách ${MOVE.name} tại ngày ${MOVE.on}` },
        passed: facts.march === true,
      },
    ];
  },
};
