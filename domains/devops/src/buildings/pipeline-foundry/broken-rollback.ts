import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { MAX_ERROR_RATE, percent } from './canary';

/**
 * Challenge: a canary is aborted as designed, and the errors stay. The
 * pipeline ran the new version's migration first, and it renamed a column the
 * stable version still reads. What each version answers is computed from the
 * schema and the rows.
 */

const STABLE = '2.8.3';
const CANARY = '2.9.0';
const ORDERS_TOTAL = 48_210;
const ORDERS_SINCE_BACKUP = 1_274;
/** Share of requests that show or write an order's phone number. */
const PHONE_SHARE = 0.35;
/** 2.9.0 has a bug of its own, which is why the analysis stopped it. */
const CANARY_BUG = 0.04;

interface Orders {
  /** Text columns that hold a phone number, with how many rows have one. */
  phone?: number;
  phone_number?: number;
  rows: number;
}

interface World {
  orders: Orders;
  migrations: string[];
  /** Percent of traffic on 2.9.0. */
  weight: number;
}

const READS: Record<string, 'phone' | 'phone_number'> = { [STABLE]: 'phone', [CANARY]: 'phone_number' };

function errorRate(world: World, version: string): number {
  const column = READS[version] ?? 'phone';
  const own = version === CANARY ? CANARY_BUG : 0;
  return world.orders[column] === undefined ? PHONE_SHARE + own : own;
}

/** Orders whose phone number the running version shows as empty. */
function hiddenPhones(world: World): number {
  const column = READS[world.weight === 100 ? CANARY : STABLE] ?? 'phone';
  const filled = world.orders[column];
  return filled === undefined ? world.orders.rows : world.orders.rows - filled;
}

function serviceRate(world: World): number {
  return (errorRate(world, CANARY) * world.weight + errorRate(world, STABLE) * (100 - world.weight)) / 100;
}

const NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Customers', 'Khách hàng'), position: { x: 0, y: 0 } },
  { id: 'router', kind: 'loadbalancer', label: L('Traffic split', 'Bộ chia traffic'), caption: 'checkout-api', position: { x: 210, y: 0 } },
  { id: 'stable', kind: 'service', label: L('Stable', 'Bản ổn định'), caption: STABLE, position: { x: 430, y: -90 } },
  { id: 'canary', kind: 'service', label: L('Canary', 'Canary'), caption: CANARY, position: { x: 430, y: 90 } },
  { id: 'db', kind: 'database', label: L('Orders database', 'Cơ sở dữ liệu đơn hàng'), caption: 'PostgreSQL 17', position: { x: 660, y: 0 } },
  { id: 'pipeline', kind: 'stage', label: L('Deploy job', 'Job deploy'), caption: L('migrate, then roll out', 'migrate rồi rollout'), position: { x: 430, y: 230 } },
];
const LINKS: TraceLink[] = [
  { id: 'users-router', a: 'users', b: 'router', label: 'HTTPS' },
  { id: 'router-stable', a: 'router', b: 'stable' },
  { id: 'router-canary', a: 'router', b: 'canary' },
  { id: 'stable-db', a: 'stable', b: 'db', label: 'SQL' },
  { id: 'canary-db', a: 'canary', b: 'db', label: 'SQL' },
  { id: 'pipeline-db', a: 'pipeline', b: 'db', label: 'migrate', logical: true },
  { id: 'pipeline-router', a: 'pipeline', b: 'router', label: L('weight', 'tỷ lệ'), logical: true },
];

function ratesPanel(world: World): StatePanel {
  return {
    id: 'rates',
    nodeId: 'router',
    title: L('Errors by version', 'Lỗi theo phiên bản'),
    columns: [L('version', 'phiên bản'), L('traffic', 'traffic'), L('error rate', 'tỷ lệ lỗi')],
    rows: [
      [STABLE, `${100 - world.weight}%`, world.weight === 100 ? '-' : percent(errorRate(world, STABLE))],
      [CANARY, `${world.weight}%`, world.weight === 0 ? '-' : percent(errorRate(world, CANARY))],
    ],
  };
}

function incident(id: string) {
  const world: World = { orders: { phone: ORDERS_TOTAL, rows: ORDERS_TOTAL }, migrations: ['0117_add_delivery_slot'], weight: 0 };
  const t = traceBuilder({ id: `pipeline-rollback-${id}`, title: L('The rollback that did not help', 'Lượt rollback không giúp được gì'), nodes: NODES, links: LINKS, lanes: ['users', 'router', 'stable', 'canary', 'db', 'pipeline'] });
  t.phase(L('Release 2.9.0', 'Phát hành 2.9.0'));
  world.orders = { phone_number: ORDERS_TOTAL, rows: ORDERS_TOTAL };
  world.migrations.push('0118_phone_number');
  t.hop('pipeline', 'db', { duration: 2000, title: L('Migration 0118', 'Migration 0118'), detail: L('The deploy job runs the migrations of the new version before the first canary pod starts. It finishes in milliseconds.', 'Job deploy chạy migration của bản mới trước khi pod canary đầu tiên khởi động. Nó xong trong vài mili giây.') });
  world.weight = 5;
  t.hop('router', 'canary', { duration: 120_000, status: 'error', title: L('5% of traffic to 2.9.0', '5% traffic vào 2.9.0'), detail: L(`The canary fails ${percent(errorRate(world, CANARY))} of its requests, over the limit of ${percent(MAX_ERROR_RATE, 0)}.`, `Canary làm hỏng ${percent(errorRate(world, CANARY))} request của nó, vượt giới hạn ${percent(MAX_ERROR_RATE, 0)}.`), state: [ratesPanel(world)] });
  t.phase(L('Automatic rollback', 'Rollback tự động'));
  world.weight = 0;
  t.hop('pipeline', 'router', { duration: 1000, title: L('Abort: all traffic to 2.8.3', 'Huỷ: toàn bộ traffic về 2.8.3'), detail: L('Exactly what the plan says. 2.8.3 ran without a problem for two weeks.', 'Đúng như kế hoạch. 2.8.3 đã chạy hai tuần không có vấn đề gì.') });
  return { world, t };
}

function finish(world: World, t: ReturnType<typeof traceBuilder>, lostOrders = 0): Trace {
  const rate = serviceRate(world);
  const hidden = hiddenPhones(world);
  const ok = rate < MAX_ERROR_RATE && hidden === 0 && lostOrders === 0;
  const running = world.weight === 100 ? 'canary' : 'stable';
  t.hop('router', running, { duration: 60_000, title: L('Traffic a minute later', 'Traffic một phút sau'), detail: L(`${percent(rate)} of requests fail.`, `${percent(rate)} request bị lỗi.`), status: rate < MAX_ERROR_RATE ? 'delivered' : 'error', state: [ratesPanel(world)] });
  t.hop(running, 'db', { duration: 10, title: same('SELECT … FROM orders'), detail: world.orders[READS[world.weight === 100 ? CANARY : STABLE] ?? 'phone'] === undefined ? L('PostgreSQL rejects every statement that names a missing column.', 'PostgreSQL từ chối mọi câu lệnh nhắc tới một cột không tồn tại.') : L(`Orders shown without a phone number: ${hidden}.`, `Số đơn hàng hiện ra mà không có số điện thoại: ${hidden}.`), status: ok ? 'success' : 'error' });
  const code = ok ? 'recovered' : lostOrders > 0 ? 'orders-lost' : rate >= PHONE_SHARE ? 'stable-broken' : rate >= MAX_ERROR_RATE ? 'new-bug' : 'data-hidden';
  const summary: Record<string, LocalizedText> = {
    recovered: L('2.8.3 finds the column it reads, every phone number is there, and no order was lost.', '2.8.3 tìm thấy cột nó cần đọc, mọi số điện thoại đều còn, và không mất đơn hàng nào.'),
    'orders-lost': L(`The service answers again, without the ${lostOrders} orders placed since the backup.`, `Service trả lời lại được, nhưng thiếu ${lostOrders} đơn hàng đặt sau bản backup.`),
    'stable-broken': L(`${percent(rate, 0)} of requests fail on the version that was supposed to be safe.`, `${percent(rate, 0)} request bị lỗi trên chính phiên bản đáng lẽ an toàn.`),
    'new-bug': L(`Everybody is on 2.9.0 and its own bug: ${percent(rate, 0)} of requests fail.`, `Mọi người đều ở trên 2.9.0 cùng lỗi riêng của nó: ${percent(rate, 0)} request bị lỗi.`),
    'data-hidden': L(`No errors, but ${hidden} orders have no phone number for the courier.`, `Không có lỗi, nhưng ${hidden} đơn hàng không có số điện thoại cho người giao hàng.`),
  };
  return t.build({ ok, code, summary: summary[code] ?? L('Not fixed.', 'Chưa sửa được.') }, { rate, hidden, lostOrders });
}

// --- Diagnostics ------------------------------------------------------------------------------

const broken = () => incident('diag').world;

function describeOrders(orders: Orders): string {
  const row = (name: string, type: string, nullable: string) => ` ${name.padEnd(13)}| ${type.padEnd(25)}|           | ${nullable.padEnd(9)}|`;
  return [
    '                         Table "public.orders"',
    '    Column    |           Type           | Collation | Nullable | Default',
    '--------------+--------------------------+-----------+----------+---------',
    row('id', 'bigint', 'not null'),
    row('customer', 'text', 'not null'),
    ...(orders.phone === undefined ? [] : [row('phone', 'text', '')]),
    ...(orders.phone_number === undefined ? [] : [row('phone_number', 'text', '')]),
    row('created_at', 'timestamp with time zone', 'not null'),
  ].join('\n');
}

function logs(world: World, version: string): string {
  const column = READS[version] ?? 'phone';
  const lines: string[] = [];
  if (world.orders[column] === undefined) lines.push(`ERROR:  column "${column}" does not exist`, `STATEMENT:  SELECT id, customer, ${column} FROM orders WHERE id = $1`);
  if (version === CANARY) lines.push("TypeError: Cannot read properties of undefined (reading 'reason')", '    at refund (/app/dist/refund.js:41:27)');
  return lines.join('\n');
}

const shell = (command: string, output: string) => `$ ${command}\n${output}`;

// --- Fixes ------------------------------------------------------------------------------------

type Fix = 'abort-again' | 'promote' | 'empty-column' | 'restore' | 'rename-back';
const FIXES: readonly Fix[] = ['abort-again', 'promote', 'empty-column', 'restore', 'rename-back'];

function apply(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const { world, t } = incident(fix);
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  switch (fix) {
    case 'abort-again':
      t.hop('pipeline', 'router', { duration: 60_000, title: L('Roll back and restart 2.8.3', 'Rollback và khởi động lại 2.8.3'), detail: L('The weight is already 0 and the pods come back as they were.', 'Tỷ lệ vốn đã là 0 và các pod quay lại y như cũ.') });
      return { trace: finish(world, t), feedback: L('Rolling back moves traffic and images. It does not touch the database, and the change that hurts 2.8.3 is there. A restart gives you the same code in front of the same table.', 'Rollback chỉ di chuyển traffic và image. Nó không đụng tới cơ sở dữ liệu, mà thay đổi làm hỏng 2.8.3 lại nằm ở đó. Khởi động lại chỉ cho bạn cùng đoạn mã đứng trước cùng một bảng.') };
    case 'promote':
      world.weight = 100;
      t.hop('pipeline', 'router', { duration: 1000, title: L('Promote 2.9.0 to 100%', 'Đưa 2.9.0 lên 100%'), detail: L('2.9.0 matches the new schema.', '2.9.0 khớp với schema mới.') });
      return { trace: finish(world, t), feedback: L('Fewer errors than now, and still twice the limit, for every customer: the analysis stopped 2.9.0 for its refund bug, which has nothing to do with the column. Rolling forward is a good answer when you have a fixed version to roll to.', 'Ít lỗi hơn lúc này, nhưng vẫn gấp đôi giới hạn, và với mọi khách hàng: phép phân tích đã chặn 2.9.0 vì lỗi hoàn tiền, chuyện không liên quan gì tới cột kia. Đi tiếp lên bản mới là câu trả lời tốt khi bạn có sẵn một bản đã sửa.') };
    case 'empty-column':
      world.orders.phone = 0;
      t.hop('pipeline', 'db', { duration: 1000, title: same('ALTER TABLE orders ADD COLUMN phone text'), detail: L('A new, empty column with the old name.', 'Một cột mới, trống, mang tên cũ.') });
      return { trace: finish(world, t), feedback: L('The errors stop, which makes this one dangerous: 2.8.3 now reads an empty column, so existing orders have no phone number and couriers cannot call anybody. The numbers sit next to it in `phone_number`. An added column needs its data copied, and two columns need to be kept in step.', 'Lỗi biến mất, và chính vì thế cách này nguy hiểm: 2.8.3 giờ đọc một cột trống, nên các đơn hiện có không có số điện thoại và người giao hàng không gọi được cho ai. Các số ấy nằm ngay bên cạnh, trong `phone_number`. Thêm cột thì phải chép dữ liệu sang, và hai cột phải được giữ đồng bộ.') };
    case 'restore':
      world.orders = { phone: ORDERS_TOTAL - ORDERS_SINCE_BACKUP, rows: ORDERS_TOTAL - ORDERS_SINCE_BACKUP };
      t.hop('pipeline', 'db', { duration: 25 * 60_000, status: 'error', title: L("Restore last night's backup", 'Khôi phục bản backup đêm qua'), detail: L('The schema of yesterday returns, together with the rows of yesterday.', 'Schema của hôm qua quay lại, cùng với dữ liệu của hôm qua.') });
      return { trace: finish(world, t, ORDERS_SINCE_BACKUP), feedback: L(`The column is back and ${ORDERS_SINCE_BACKUP} orders are gone, paid ones among them. A restore is for lost data. Here no data is lost, one name is different.`, `Cột đã trở lại còn ${ORDERS_SINCE_BACKUP} đơn hàng thì mất, trong đó có cả đơn đã thanh toán. Khôi phục backup dành cho lúc mất dữ liệu. Ở đây không mất dữ liệu nào, chỉ có một cái tên khác đi.`) };
    case 'rename-back':
      world.orders = { phone: ORDERS_TOTAL, rows: ORDERS_TOTAL };
      world.migrations.push('0119_phone_number_undo');
      t.hop('pipeline', 'db', { duration: 1000, status: 'success', title: L('Migration 0119: rename the column back', 'Migration 0119: đổi tên cột về như cũ'), detail: L('`ALTER TABLE orders RENAME COLUMN phone_number TO phone`. It changes one catalog entry, whatever the size of the table.', '`ALTER TABLE orders RENAME COLUMN phone_number TO phone`. Lệnh này chỉ đổi một mục trong catalog, bảng to nhỏ ra sao cũng vậy.') });
      return { trace: finish(world, t), feedback: L('Fixed. Nobody runs 2.9.0 any more, so the old name can return at once, and it takes every value with it. Shipping it as a migration keeps the history of the schema in line with the schema.', 'Đã sửa xong. Không còn ai chạy 2.9.0, nên tên cũ có thể trở lại ngay, mang theo mọi giá trị. Đưa nó đi dưới dạng migration giúp lịch sử schema khớp với schema thật.') };
  }
}

export const brokenRollback: ChallengeDefinition = {
  brief: L(
    `The canary of ${CANARY} was aborted after two minutes, as designed: it broke refunds. All traffic is back on ${STABLE}, which ran for two weeks without trouble. But the alert did not clear, it got louder: a third of all requests now fail, on the version you trust.`,
    `Canary của ${CANARY} bị huỷ sau hai phút, đúng như thiết kế: nó làm hỏng chức năng hoàn tiền. Toàn bộ traffic đã về ${STABLE}, bản đã chạy hai tuần không trục trặc. Nhưng cảnh báo không tắt mà còn to hơn: một phần ba số request giờ bị lỗi, trên chính phiên bản bạn tin tưởng.`,
  ),
  objective: L(`${STABLE} serves all traffic with less than ${percent(MAX_ERROR_RATE, 0)} errors, and no order or phone number is lost.`, `${STABLE} phục vụ toàn bộ traffic với dưới ${percent(MAX_ERROR_RATE, 0)} lỗi, và không mất đơn hàng hay số điện thoại nào.`),
  symptom: () => {
    const { world, t } = incident('symptom');
    return finish(world, t);
  },
  diagnostics: [
    { id: 'rates', label: L('Error rate by version', 'Tỷ lệ lỗi theo phiên bản'), command: 'promtool query instant … error ratio by version', run: () => { const world = broken(); return shell('promtool query instant http://prometheus:9090 \'version:http_error_ratio:rate1m{app="checkout-api"}\'', `version:http_error_ratio:rate1m{app="checkout-api", version="${STABLE}"} => ${errorRate(world, STABLE)}`); } },
    { id: 'rollout', label: L('State of the rollout', 'Trạng thái rollout'), command: 'kubectl argo rollouts get rollout checkout-api', run: () => { const world = broken(); return shell('kubectl argo rollouts get rollout checkout-api', ['Name:            checkout-api', 'Status:          ✖ Degraded', 'Message:         RolloutAborted', 'Strategy:        Canary', `  SetWeight:     ${world.weight}`, `  ActualWeight:  ${world.weight}`, `Images:          registry.example.com/shop/checkout-api:${STABLE} (stable)`].join('\n')); } },
    { id: 'logs', label: L('Logs of the stable version', 'Log của bản ổn định'), command: 'kubectl logs deploy/checkout-api-stable --since=1m', run: () => shell('kubectl logs -l app=checkout-api,track=stable --since=1m | sort -u', logs(broken(), STABLE)) },
    { id: 'canary-logs', label: L('Logs the canary left', 'Log canary để lại'), command: 'logcli query … version 2.9.0', run: () => shell(`logcli query '{app="checkout-api", version="${CANARY}"} |= "Error"' --limit 2 -o raw`, logs(broken(), CANARY)) },
    { id: 'table', label: L('The orders table', 'Bảng orders'), command: 'psql shop -c "\\d orders"', run: () => shell('psql shop -c "\\d orders"', describeOrders(broken().orders)) },
    { id: 'migrations', label: L('Applied migrations', 'Các migration đã áp dụng'), command: 'psql shop -c "select version from schema_migrations"', run: () => { const rows = broken().migrations; return shell('psql shop -At -c "SELECT version FROM schema_migrations ORDER BY 1 DESC LIMIT 5"', [...rows].reverse().join('\n')); } },
  ],
  fixes: [
    { id: 'abort-again', label: L('Roll back once more and restart the stable pods', 'Rollback thêm lần nữa và khởi động lại các pod ổn định') },
    { id: 'promote', label: L('Promote 2.9.0 to all traffic, it fits the new schema', 'Đưa 2.9.0 ra toàn bộ traffic, nó khớp với schema mới') },
    { id: 'empty-column', label: L('Add the missing column', 'Thêm cột đang thiếu') },
    { id: 'restore', label: L("Restore last night's database backup", 'Khôi phục bản backup cơ sở dữ liệu đêm qua') },
    { id: 'rename-back', label: L('Ship a migration that renames the column back', 'Phát hành một migration đổi tên cột về như cũ') },
  ],
  attempt(fixId) {
    const fix = FIXES.find((id) => id === fixId);
    if (!fix) {
      const { world, t } = incident('symptom');
      return { solved: false, trace: finish(world, t), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const { trace, feedback } = apply(fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('2.8.3 is the same image as this morning. What around it is not the same as this morning?', '2.8.3 vẫn là image của sáng nay. Thứ gì xung quanh nó không còn như sáng nay?'),
    L('Compare the statement in the stable log with the columns of the table. Then look at which migration ran last, and for which version.', 'Hãy so câu lệnh trong log của bản ổn định với các cột của bảng. Rồi xem migration nào chạy cuối cùng, và cho phiên bản nào.'),
    L('The data is complete, it answers to another name. What is the smallest change that gives 2.8.3 its name back, values included?', 'Dữ liệu vẫn đủ, chỉ mang một cái tên khác. Thay đổi nhỏ nhất nào trả lại cho 2.8.3 cái tên của nó, kèm theo giá trị?'),
  ],
  solution: L(
    `During a canary two versions share one database, and after an abort the old one is alone with it. Migration 0118 renamed \`phone\` to \`phone_number\` in one step, which fits only ${CANARY}: it broke ${STABLE} the moment it ran, during the canary already, when 95% of traffic was on it. The abort then moved the last 5% to the broken side. Renaming the column back is right now because nothing reads the new name any more. The release itself has to be cut into steps that each work with the version before and the version after: **expand** (add \`phone_number\`, write both columns, copy the old rows in batches), switch reading over, and only when no old version can come back, **contract** (drop \`phone\`). A rule for the pipeline follows from this: a migration that drops or renames something never ships in the same release as the code that stops using it.`,
    `Trong lúc canary, hai phiên bản dùng chung một cơ sở dữ liệu, và sau khi huỷ thì chỉ còn bản cũ đối diện với nó. Migration 0118 đổi tên \`phone\` thành \`phone_number\` trong một bước, thứ chỉ hợp với ${CANARY}: nó làm hỏng ${STABLE} ngay lúc chạy, tức là từ khi còn canary, lúc 95% traffic đang ở đó. Lượt huỷ sau đó đưa nốt 5% cuối sang phía đã hỏng. Đổi tên cột về như cũ là đúng vào lúc này vì không còn gì đọc tên mới. Bản thân lần phát hành phải được cắt thành các bước mà bước nào cũng chạy được với phiên bản liền trước và liền sau: **expand** (thêm \`phone_number\`, ghi vào cả hai cột, chép dữ liệu cũ theo từng lô), chuyển việc đọc sang cột mới, và chỉ khi không bản cũ nào có thể quay lại nữa mới **contract** (xoá \`phone\`). Từ đó có một quy tắc cho pipeline: migration xoá hoặc đổi tên thứ gì đó không bao giờ đi cùng bản phát hành với đoạn mã ngừng dùng thứ đó.`,
  ),
};
