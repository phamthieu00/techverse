import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psql } from '../../sim/table';

/**
 * One PostgreSQL server, two databases: `catalog`, captured by Debezium and
 * almost silent, and `clickstream`, which writes 9 GB of WAL an hour and is
 * not captured. A slot belongs to one database but holds back the WAL of the
 * whole server, and with the default settings the connector confirms a
 * position only when it has a change to process. So the slot stands still at
 * the last price change while the disk fills. The model moves in hours.
 */
type FixId = 'restart' | 'cap' | 'recreate-slot' | 'bigger-disk' | 'heartbeat';

const WAL_PER_HOUR = 9;
/** WAL kept anyway between checkpoints. */
const WAL_FLOOR = 16;
const DISK = 500;
const DATA = 130;
const HORIZON = 168;
/** Hours, counted from now. Price lists are rare, and a holiday leaves a long gap after the next one. */
const LAST_CHANGE = -33;
const COMING_CHANGES = [1, 135];
const CAP = 100;

interface Plan {
  disk: number;
  /** Slot retention limit in GB; undefined is max_slot_wal_keep_size = -1. */
  cap?: number;
  /** The slot is dropped now and created again after this many hours. */
  gapHours?: number;
  heartbeat: boolean;
}

function planFor(fix?: FixId): Plan {
  const base: Plan = { disk: DISK, heartbeat: false };
  if (fix === 'cap') return { ...base, cap: CAP };
  if (fix === 'recreate-slot') return { ...base, gapHours: 2 };
  if (fix === 'bigger-disk') return { ...base, disk: DISK * 2 };
  if (fix === 'heartbeat') return { ...base, heartbeat: true };
  return base;
}

interface Hour {
  hour: number;
  /** GB of WAL on disk. */
  wal: number;
  used: number;
}

interface Outcome {
  hours: Hour[];
  fullAt?: number;
  lostAt?: number;
  missed: number[];
  peak: number;
}

const usedShare = (gb: number, disk: number) => Math.round((gb / disk) * 100);

export function simulateWeek(plan: Plan): Outcome {
  let confirmed = LAST_CHANGE;
  let lostAt: number | undefined;
  let slot = true;
  const missed: number[] = [];
  const hours: Hour[] = [];
  let fullAt: number | undefined;
  for (let hour = 0; hour <= HORIZON; hour += 1) {
    if (plan.gapHours !== undefined && hour === 0) slot = false;
    if (plan.gapHours !== undefined && hour === plan.gapHours) {
      slot = true;
      confirmed = hour;
    }
    const changed = COMING_CHANGES.includes(hour);
    if (changed && (!slot || lostAt !== undefined)) missed.push(hour);
    // A slot beyond the limit is invalidated at the next checkpoint, before anything can still be read from it.
    if (slot && lostAt === undefined && plan.cap !== undefined && (hour - confirmed) * WAL_PER_HOUR > plan.cap) {
      lostAt = hour;
      if (changed) missed.push(hour);
    }
    if (slot && lostAt === undefined && (changed || plan.heartbeat)) confirmed = hour;
    const held = slot && lostAt === undefined ? (hour - confirmed) * WAL_PER_HOUR : 0;
    const wal = WAL_FLOOR + held;
    hours.push({ hour, wal, used: DATA + wal });
    if (DATA + wal >= plan.disk) {
      fullAt = hour;
      break;
    }
  }
  return { hours, ...(fullAt !== undefined ? { fullAt } : {}), ...(lostAt !== undefined ? { lostAt } : {}), missed, peak: Math.max(...hours.map((entry) => entry.wal)) };
}

/** What the server looks like while the learner investigates. */
const NOW = { held: -LAST_CHANGE * WAL_PER_HOUR, wal: WAL_FLOOR - LAST_CHANGE * WAL_PER_HOUR };

const NODES: TraceNode[] = [
  { id: 'clicks', kind: 'server', label: L('Click collector', 'Bộ thu click'), caption: L('database clickstream', 'database clickstream'), position: { x: 0, y: 0 } },
  { id: 'shop', kind: 'server', label: L('Catalogue app', 'Ứng dụng danh mục'), caption: 'database catalog', position: { x: 0, y: 220 } },
  { id: 'pg', kind: 'database', label: same('PostgreSQL 17'), caption: 'pg_wal', position: { x: 320, y: 110 } },
  { id: 'connector', kind: 'process', label: L('Debezium connector', 'Debezium connector'), caption: 'slot dbz_catalog', position: { x: 640, y: 110 } },
  { id: 'topic', kind: 'queue', label: same('Kafka'), caption: 'shop.public.prices', position: { x: 940, y: 110 } },
];
const LINKS: TraceLink[] = [
  { id: 'clicks-pg', a: 'clicks', b: 'pg', label: 'INSERT' },
  { id: 'shop-pg', a: 'shop', b: 'pg', label: 'UPDATE' },
  { id: 'pg-connector', a: 'pg', b: 'connector', label: L('logical replication', 'logical replication') },
  { id: 'connector-topic', a: 'connector', b: 'topic' },
];

function diskPanel(rows: Hour[], disk: number): StatePanel {
  return {
    id: 'disk',
    nodeId: 'pg',
    title: L('Disk over time', 'Đĩa theo thời gian'),
    columns: [L('Hour', 'Giờ'), 'pg_wal', L('Used', 'Đã dùng'), L('Share', 'Tỷ lệ')],
    rows: rows.map((entry): Label[] => [`+${entry.hour} h`, `${entry.wal} GB`, `${entry.used} / ${disk} GB`, `${usedShare(entry.used, disk)}%`]),
  };
}

const FIX_STEP: Record<FixId, { title: LocalizedText; detail: LocalizedText }> = {
  restart: { title: L('Restart the connector', 'Khởi động lại connector'), detail: L('It reconnects to the slot and continues from the position it had stored.', 'Nó kết nối lại vào slot và tiếp tục từ vị trí đã lưu.') },
  cap: { title: same(`max_slot_wal_keep_size = ${CAP}GB`), detail: L('A reload is enough. The limit is enforced at the next checkpoint.', 'Chỉ cần reload. Giới hạn được áp dụng ở checkpoint kế tiếp.') },
  'recreate-slot': { title: same('pg_drop_replication_slot'), detail: L('The connector is stopped, the slot dropped, and two hours later the connector is started with `snapshot.mode=no_data` and creates a new slot at the current position.', 'Connector bị dừng, slot bị xoá, và hai giờ sau connector được chạy lại với `snapshot.mode=no_data`, tạo một slot mới ở vị trí hiện tại.') },
  'bigger-disk': { title: L(`Grow the disk to ${DISK * 2} GB`, `Tăng đĩa lên ${DISK * 2} GB`), detail: L('The cloud volume is extended online.', 'Volume trên cloud được mở rộng khi đang chạy.') },
  heartbeat: { title: L('Turn on heartbeats with a query', 'Bật heartbeat kèm một câu query'), detail: L('Every minute the connector updates one row of `debezium_heartbeat` in `catalog`. The table is part of the publication, so the update comes back through the slot as a change to process, and to confirm.', 'Mỗi phút connector cập nhật một dòng của `debezium_heartbeat` trong `catalog`. Bảng này nằm trong publication, nên lần cập nhật quay lại qua slot như một thay đổi cần xử lý, và cần xác nhận.') },
};

function run(fix?: FixId): Trace {
  const plan = planFor(fix);
  const week = simulateWeek(plan);
  const t = traceBuilder({ id: fix ? `cdc-wal-disk-${fix}` : 'cdc-wal-disk', title: L('A week on the database server', 'Một tuần trên máy chủ cơ sở dữ liệu'), nodes: NODES, links: LINKS, lanes: ['clicks', 'shop', 'pg', 'connector', 'topic'] });
  t.phase(L('Now', 'Hiện tại'));
  t.local('pg', { status: 'error', title: L(`pg_wal holds ${NOW.wal} GB`, `pg_wal chiếm ${NOW.wal} GB`), detail: L(`The disk is ${usedShare(DATA + NOW.wal, DISK)}% full. The two databases together are only ${DATA} GB.`, `Đĩa đã đầy ${usedShare(DATA + NOW.wal, DISK)}%. Hai database cộng lại chỉ có ${DATA} GB.`) });
  if (fix) {
    const step = FIX_STEP[fix];
    t.local(fix === 'cap' || fix === 'bigger-disk' ? 'pg' : 'connector', step);
  }
  t.phase(L('The next seven days', 'Bảy ngày tới'));
  t.hop('clicks', 'pg', { title: L(`${WAL_PER_HOUR} GB of WAL an hour`, `${WAL_PER_HOUR} GB WAL mỗi giờ`), detail: L('The click collector never stops writing.', 'Bộ thu click không lúc nào ngừng ghi.') });
  if (plan.heartbeat) {
    t.hop('connector', 'pg', { title: L('Heartbeat, every minute', 'Heartbeat, mỗi phút'), detail: L('`heartbeat.action.query` writes one row.', '`heartbeat.action.query` ghi một dòng.') });
    t.hop('pg', 'connector', { title: L('The row comes back as a change', 'Dòng đó quay lại như một thay đổi'), detail: L('The connector processes it and confirms its position. PostgreSQL may now remove older WAL.', 'Connector xử lý nó và xác nhận vị trí. PostgreSQL giờ được phép xoá WAL cũ hơn.') });
  }
  if (week.lostAt !== undefined) {
    t.local('pg', { status: 'error', title: L('The slot is invalidated', 'Slot bị vô hiệu hoá'), detail: L('`wal_status` becomes `lost` with `invalidation_reason` `wal_removed`. The space comes back, and the connector can never read from this slot again.', '`wal_status` thành `lost` với `invalidation_reason` là `wal_removed`. Dung lượng được trả lại, và connector không bao giờ đọc được từ slot này nữa.') });
  }
  const last = week.hours[week.hours.length - 1];
  const samples = week.hours.filter((entry) => entry.hour % 24 === 0 || entry === last);
  t.local('pg', {
    status: week.fullAt === undefined ? 'info' : 'error',
    title: week.fullAt === undefined ? L(`Highest WAL size: ${week.peak} GB`, `WAL cao nhất: ${week.peak} GB`) : L(`Disk full after ${week.fullAt} hours`, `Đĩa đầy sau ${week.fullAt} giờ`),
    detail: week.fullAt === undefined ? L('The disk does not fill up this week.', 'Tuần này đĩa không đầy.') : L('PostgreSQL cannot write WAL any more and shuts down with a PANIC. Both applications are down.', 'PostgreSQL không ghi được WAL nữa và dừng với một PANIC. Cả hai ứng dụng đều ngừng hoạt động.'),
    state: [diskPanel(samples, plan.disk)],
  });
  const reached = COMING_CHANGES.filter((hour) => (week.fullAt === undefined || hour < week.fullAt) && !week.missed.includes(hour)).length;
  t.hop('shop', 'pg', { title: L('Price lists', 'Các bảng giá'), detail: L(`${COMING_CHANGES.length} price lists are due this week.`, `Tuần này có ${COMING_CHANGES.length} bảng giá.`) });
  const delivered = reached === COMING_CHANGES.length;
  if (week.lostAt === undefined && reached > 0) t.hop('pg', 'connector', { title: L('Price changes decoded', 'Giải mã các thay đổi giá'), detail: L('The slot delivers them.', 'Slot giao chúng.') });
  t.hop('connector', 'topic', { status: delivered ? 'success' : 'error', title: L(`${reached} of ${COMING_CHANGES.length} price lists arrive`, `${reached} trên ${COMING_CHANGES.length} bảng giá tới nơi`), detail: delivered ? L('Search and recommendations see every new price.', 'Tìm kiếm và gợi ý thấy mọi giá mới.') : L('Consumers keep the old prices and nothing tells them so.', 'Các consumer giữ giá cũ và không gì báo cho chúng biết.') });
  t.phase(undefined);
  const ok = week.fullAt === undefined && delivered;
  return t.build(
    {
      ok,
      code: week.fullAt !== undefined ? 'disk-full' : ok ? 'steady' : 'changes-lost',
      summary: ok
        ? L(`pg_wal stays at ${week.peak} GB or less and every price change arrives.`, `pg_wal không vượt quá ${week.peak} GB và mọi thay đổi giá đều tới nơi.`)
        : week.fullAt !== undefined
          ? L(`The disk is full after ${week.fullAt} hours.`, `Đĩa đầy sau ${week.fullAt} giờ.`)
          : L(`The disk is safe, but ${COMING_CHANGES.length - reached} of ${COMING_CHANGES.length} price lists never arrive.`, `Đĩa an toàn, nhưng ${COMING_CHANGES.length - reached} trên ${COMING_CHANGES.length} bảng giá không bao giờ tới nơi.`),
    },
    { peakWal: week.peak, fullAt: week.fullAt ?? -1, slotLost: week.lostAt !== undefined, missed: week.missed.length },
  );
}

// --- Diagnostics -----------------------------------------------------------------------------------

/** Hours relative to now, where now is 2026-04-16 15:00 UTC. */
function clock(hour: number): string {
  return new Date(Date.UTC(2026, 3, 16, 15 + hour)).toISOString().slice(0, 16).replace('T', ' ');
}

const CONNECTOR_CONFIG = {
  'connector.class': 'io.debezium.connector.postgresql.PostgresConnector',
  'database.dbname': 'catalog',
  'plugin.name': 'pgoutput',
  'slot.name': 'dbz_catalog',
  'publication.name': 'dbz_catalog_pub',
  'table.include.list': 'public.prices',
  'topic.prefix': 'shop',
  'snapshot.mode': 'initial',
};

const FEEDBACK: Record<FixId, LocalizedText> = {
  restart: L(
    'Nothing changes. The connector was healthy: it reconnects, continues from the same position and again waits for a change in `catalog`. The price list due in an hour will move the slot and free the space, which is exactly why this incident seems to "fix itself" and then comes back.',
    'Không có gì thay đổi. Connector vốn khoẻ mạnh: nó kết nối lại, tiếp tục từ đúng vị trí cũ và lại chờ một thay đổi trong `catalog`. Bảng giá tới hạn sau một giờ nữa sẽ đẩy slot đi và giải phóng dung lượng, đó chính là lý do sự cố này có vẻ "tự khỏi" rồi lại quay về.',
  ),
  cap: L(
    'The disk is saved, at the price of the slot. It was already far beyond the limit, so the next checkpoint invalidates it, the connector fails, and no price change arrives until somebody takes a new snapshot. As a last line of defence this setting is a good idea; it should fire before the disk is full, not in normal operation.',
    'Đĩa được cứu, đổi bằng chính slot. Nó đã vượt xa giới hạn, nên checkpoint kế tiếp vô hiệu hoá nó, connector thất bại, và không thay đổi giá nào tới nơi cho tới khi có người chụp snapshot mới. Làm tuyến phòng thủ cuối cùng thì đây là thiết lập tốt; nó nên kích hoạt trước khi đĩa đầy, chứ không phải trong vận hành bình thường.',
  ),
  'recreate-slot': L(
    'The space is back within minutes, but a new slot starts at the current position. The price list written while there was no slot is gone for the consumers, since `no_data` takes no snapshot of the rows. And the cause is untouched: the new slot stands still between price lists just like the old one.',
    'Dung lượng trở lại sau vài phút, nhưng một slot mới bắt đầu ở vị trí hiện tại. Bảng giá được ghi trong lúc không có slot coi như mất với các consumer, vì `no_data` không chụp snapshot các dòng. Và nguyên nhân vẫn còn nguyên: slot mới cũng đứng yên giữa hai bảng giá y như slot cũ.',
  ),
  'bigger-disk': L(
    'It buys time and costs money every month. The WAL still grows by 9 GB an hour whenever the catalogue is quiet, so the longest quiet period decides how large the disk must be, and this holiday is already long enough to fill the larger one.',
    'Cách này mua thêm thời gian và tốn tiền mỗi tháng. WAL vẫn tăng 9 GB mỗi giờ hễ danh mục im ắng, nên khoảng im ắng dài nhất quyết định đĩa phải to cỡ nào, và kỳ nghỉ này đã đủ dài để làm đầy cả chiếc đĩa lớn hơn.',
  ),
  heartbeat: L(
    'Now `catalog` produces a change every minute, whatever the shop does. The connector processes it, confirms its position, and PostgreSQL recycles the WAL. The slot is never more than a minute behind and no price change is lost.',
    'Giờ `catalog` tạo ra một thay đổi mỗi phút, bất kể cửa hàng làm gì. Connector xử lý nó, xác nhận vị trí, và PostgreSQL tái sử dụng WAL. Slot không bao giờ chậm quá một phút và không thay đổi giá nào bị mất.',
  ),
};

export const walDiskChallenge: ChallengeDefinition = {
  brief: L(
    `One PostgreSQL 17 server holds two databases. \`catalog\` has the price list, which changes once or twice a week, and a Debezium connector streams \`public.prices\` to Kafka. \`clickstream\` was moved to this server last month; nobody captures it. Tonight the disk alert fired: \`pg_wal\` has grown to ${NOW.wal} GB on a ${DISK} GB disk. The connector is RUNNING, there is no error in its log and the consumers have no lag. One price list is due in an hour, the next only after the holiday, in five and a half days. A colleague remembers that "the same thing happened last week and went away by itself".`,
    `Một máy chủ PostgreSQL 17 chứa hai database. \`catalog\` có bảng giá, thay đổi một hoặc hai lần mỗi tuần, và một Debezium connector đẩy \`public.prices\` sang Kafka. \`clickstream\` được chuyển về máy chủ này tháng trước; không ai capture nó. Tối nay cảnh báo đĩa kêu: \`pg_wal\` đã phình lên ${NOW.wal} GB trên chiếc đĩa ${DISK} GB. Connector đang RUNNING, log của nó không có lỗi nào và các consumer không bị lag. Một giờ nữa có một bảng giá mới, bảng kế tiếp phải đợi hết kỳ nghỉ, năm ngày rưỡi nữa. Một đồng nghiệp nhớ rằng "tuần trước cũng vậy, rồi tự hết".`,
  ),
  objective: L('For the whole next week the disk does not fill, and every price change reaches Kafka, without anyone taking a new snapshot.', 'Trong suốt tuần tới đĩa không đầy, và mọi thay đổi giá đều tới Kafka, mà không ai phải chụp snapshot mới.'),
  symptom: () => run(),
  diagnostics: [
    {
      id: 'slots',
      label: L('How much WAL each slot holds back', 'Mỗi slot đang giữ lại bao nhiêu WAL'),
      command: "SELECT slot_name, database, active, wal_status, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained, safe_wal_size FROM pg_replication_slots;",
      run: () => psql(['slot_name', 'database', 'active', 'wal_status', 'retained', 'safe_wal_size'], [['dbz_catalog', 'catalog', 't', 'extended', `${NOW.held} GB`, '']]),
    },
    {
      id: 'databases',
      label: L('Rows written per database since the counters were reset yesterday', 'Số dòng ghi theo database kể từ khi reset bộ đếm hôm qua'),
      command: "SELECT datname, tup_inserted, tup_updated, tup_deleted, stats_reset FROM pg_stat_database WHERE datname IN ('catalog', 'clickstream') ORDER BY datname;",
      run: () => psql(['datname', 'tup_inserted', 'tup_updated', 'tup_deleted', 'stats_reset'], [['catalog', 0, 0, 0, clock(-24)], ['clickstream', 24 * WAL_PER_HOUR * 1_900_000, 0, 0, clock(-24)]]),
    },
    {
      id: 'status',
      label: L('Ask Kafka Connect for the connector\'s state', 'Hỏi Kafka Connect trạng thái của connector'),
      command: "curl -s http://connect:8083/connectors/catalog-prices/status | jq '{connector: .connector.state, task: .tasks[0].state}'",
      run: () => JSON.stringify({ connector: 'RUNNING', task: 'RUNNING' }, null, 2),
    },
    { id: 'config', label: L('Read the connector\'s configuration', 'Đọc cấu hình của connector'), command: 'curl -s http://connect:8083/connectors/catalog-prices/config | jq .', run: () => JSON.stringify(CONNECTOR_CONFIG, null, 2) },
    {
      id: 'last-event',
      label: L('When was the last price change captured?', 'Thay đổi giá gần nhất được bắt lúc nào?'),
      command: 'SELECT now()::timestamp(0) AS now, max(updated_at) AS last_price_change, now() - max(updated_at) AS quiet_for FROM prices;',
      run: () => psql(['now', 'last_price_change', 'quiet_for'], [[clock(0), clock(LAST_CHANGE), `${Math.floor(-LAST_CHANGE / 24)} day ${String(-LAST_CHANGE % 24).padStart(2, '0')}:00:00`]]),
    },
    {
      id: 'settings',
      label: L('Read the server\'s WAL limits', 'Đọc các giới hạn WAL của máy chủ'),
      command: "SELECT name, setting, unit FROM pg_settings WHERE name IN ('max_slot_wal_keep_size', 'max_wal_size', 'wal_keep_size') ORDER BY name;",
      run: () => psql(['name', 'setting', 'unit'], [['max_slot_wal_keep_size', '-1', 'MB'], ['max_wal_size', String(WAL_FLOOR * 1024), 'MB'], ['wal_keep_size', '0', 'MB']]),
    },
  ],
  fixes: [
    { id: 'restart', label: L('Restart the connector so that it catches up', 'Khởi động lại connector để nó đuổi kịp') },
    { id: 'cap', label: L(`Set \`max_slot_wal_keep_size = ${CAP}GB\` and reload PostgreSQL`, `Đặt \`max_slot_wal_keep_size = ${CAP}GB\` và reload PostgreSQL`) },
    { id: 'recreate-slot', label: L('Stop the connector, drop the slot, and start again with `snapshot.mode=no_data`', 'Dừng connector, xoá slot, rồi chạy lại với `snapshot.mode=no_data`') },
    { id: 'bigger-disk', label: L(`Extend the disk from ${DISK} GB to ${DISK * 2} GB`, `Mở rộng đĩa từ ${DISK} GB lên ${DISK * 2} GB`) },
    { id: 'heartbeat', label: L('Add a small table to the publication, and set `heartbeat.interval.ms=60000` with a `heartbeat.action.query` that updates it', 'Thêm một bảng nhỏ vào publication, và đặt `heartbeat.interval.ms=60000` cùng một `heartbeat.action.query` cập nhật bảng đó') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Something on this server refuses to let old WAL go. Find out what, and how much it holds back.', 'Có thứ gì đó trên máy chủ này không chịu buông WAL cũ. Hãy tìm xem đó là gì và nó giữ lại bao nhiêu.'),
    L('The slot is active and the connector is healthy. Compare how long the slot has been standing still with the time of the last price change, and with who writes the WAL.', 'Slot đang active và connector khoẻ mạnh. Hãy so thời gian slot đứng yên với thời điểm của thay đổi giá gần nhất, và với việc ai đang ghi WAL.'),
    L('WAL belongs to the whole server; a logical slot sees one database. With no change to process, the connector has nothing to confirm. How could it get one regularly?', 'WAL thuộc về cả máy chủ; một logical slot chỉ thấy một database. Không có thay đổi để xử lý thì connector không có gì để xác nhận. Làm sao để nó đều đặn có một thay đổi?'),
  ],
  solution: L(
    `A replication slot promises its consumer that no WAL is removed before the consumer has confirmed it. The promise covers the WAL of the whole server, while the consumer of a logical slot only receives changes of its own database. With \`lsn.flush.mode=connector\`, the default, Debezium confirms a position when it has processed a change. \`catalog\` had been quiet for ${-LAST_CHANGE} hours, so the slot stood still at the last price list while \`clickstream\` wrote ${WAL_PER_HOUR} GB of WAL an hour. The next price list would have released everything, which is why the problem disappeared by itself last week. A heartbeat with an action query gives the captured database a small, regular change, so the position moves whatever the business does. Recent Debezium versions offer another way: \`lsn.flush.mode=connector_and_driver\` also confirms positions the server reports in keep-alive messages; read the notes on \`offset.mismatch.strategy\` before using it. Whichever you choose, watch the retained WAL of every slot, set \`max_slot_wal_keep_size\` as a last resort so that a dead consumer costs you a snapshot and not the database, and drop slots nobody reads.`,
    `Một replication slot hứa với consumer của nó rằng WAL nào chưa được consumer xác nhận thì chưa bị xoá. Lời hứa đó bao trùm WAL của cả máy chủ, trong khi consumer của một logical slot chỉ nhận thay đổi từ database của nó. Với \`lsn.flush.mode=connector\`, giá trị mặc định, Debezium xác nhận một vị trí khi nó đã xử lý xong một thay đổi. \`catalog\` im ắng suốt ${-LAST_CHANGE} giờ, nên slot đứng yên ở bảng giá gần nhất trong khi \`clickstream\` ghi ${WAL_PER_HOUR} GB WAL mỗi giờ. Bảng giá kế tiếp đáng lẽ sẽ giải phóng tất cả, vì vậy tuần trước vấn đề mới tự biến mất. Heartbeat kèm action query cho database được capture một thay đổi nhỏ và đều đặn, nên vị trí luôn tiến lên bất kể việc kinh doanh ra sao. Các phiên bản Debezium gần đây có một cách khác: \`lsn.flush.mode=connector_and_driver\` xác nhận cả những vị trí máy chủ báo trong các message keep-alive; hãy đọc phần nói về \`offset.mismatch.strategy\` trước khi dùng. Dù chọn cách nào, hãy theo dõi lượng WAL mỗi slot giữ lại, đặt \`max_slot_wal_keep_size\` làm phương án cuối để một consumer chết chỉ khiến bạn mất công chụp snapshot chứ không mất cơ sở dữ liệu, và xoá những slot không ai đọc.`,
  ),
};
