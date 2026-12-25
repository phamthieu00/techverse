import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage, terminal } from '../cost-observatory/observatory';
import { promoted, quorumPanel, storage, type Reader } from './upgrades';

/**
 * Visualization: the storage of Aurora while it loses copies, a failover to
 * the wrong reader, and a blue/green deployment stopped by one ALTER TABLE.
 */

export function quorumScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-rds-aurora-quorum',
    title: L('Six copies, four to write', 'Sáu bản sao, bốn để ghi'),
    nodes: [
      node('app', 'service', L('orders-app', 'orders-app'), L('commits orders', 'commit đơn hàng'), 0, 160),
      node('writer', 'database', L('Aurora writer', 'Aurora writer'), 'PostgreSQL 17', 340, 160),
      node('storage', 'storage', L('Cluster volume', 'Cluster volume'), L('two copies in each of three AZs', 'hai bản ở mỗi AZ, ba AZ'), 720, 160),
    ],
    links: [link('app', 'writer', 'SQL'), link('writer', 'storage', L('log records', 'bản ghi log'))],
  });
  const zone = storage(2);
  const more = storage(3);
  stage.t.phase(L('A normal commit', 'Một lần commit bình thường'));
  stage.hop('app', 'writer', { title: L('COMMIT', 'COMMIT'), detail: L('One order.', 'Một đơn hàng.') });
  stage.hop('writer', 'storage', { title: L('Send to all six copies', 'Gửi tới cả sáu bản sao'), detail: L('The writer does not wait for all of them. Four answers are enough.', 'Writer không chờ đủ tất cả. Bốn câu trả lời là đủ.'), state: [quorumPanel('storage', [])] });
  stage.hop('storage', 'writer', { status: 'success', title: L('Four of six confirmed', 'Bốn trên sáu đã xác nhận'), detail: L('The commit is durable. A slow copy catches up on its own.', 'Commit đã bền vững. Bản nào chậm sẽ tự đuổi kịp.') });
  stage.t.phase(L('One zone is gone', 'Mất một zone'));
  stage.local('storage', { status: 'error', title: L('eu-west-1a fails', 'eu-west-1a gặp sự cố'), detail: L('Two copies disappear at once.', 'Hai bản sao biến mất cùng lúc.'), state: [quorumPanel('storage', ['a1', 'a2'])] });
  stage.hop('writer', 'storage', { status: 'success', title: say('{n} copies left: writes go on', 'Còn {n} bản: vẫn ghi được', { n: zone.alive }), detail: L('Nothing fails over for the storage. If the writer instance lived in that zone, a reader takes over its role, and it finds the same data.', 'Tầng lưu trữ không cần failover gì cả. Nếu instance writer nằm ở zone đó, một reader sẽ nhận vai trò của nó và thấy đúng dữ liệu ấy.') });
  stage.t.phase(L('And one disk more', 'Và thêm một ổ đĩa'));
  stage.local('storage', { status: 'error', title: say('{n} copies left', 'Còn {n} bản', { n: more.alive }), detail: L('Three can prove what the latest data is, but three cannot accept a new write.', 'Ba bản chứng minh được dữ liệu mới nhất là gì, nhưng ba bản không nhận được lệnh ghi mới.'), state: [quorumPanel('storage', ['a1', 'a2', 'b1'])] });
  stage.local('storage', { status: 'success', title: L('Repair from the copies that remain', 'Sửa chữa từ các bản còn lại'), detail: L('A new copy is built from the healthy ones. With four again, writes continue. Nothing was lost, and no backup was needed.', 'Một bản mới được dựng từ các bản lành. Khi lại đủ bốn, việc ghi tiếp tục. Không mất gì, và không cần tới bản sao lưu nào.'), state: [quorumPanel('storage', ['a1', 'a2'])] });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'zone-plus-one', summary: L('Aurora keeps writing without a whole zone, and keeps the data without a zone and one more copy.', 'Aurora vẫn ghi được khi mất trọn một zone, và vẫn giữ được dữ liệu khi mất một zone cộng thêm một bản.') }, { withoutZone: zone.canWrite, plusOne: more.canWrite, readable: more.canRead });
}

/** The reporting reader was added later, with the default nobody thought about. */
export const READERS: Reader[] = [
  { id: 'orders-reader-1', tier: 1, instanceClass: 'db.r7g.2xlarge', capacity: 8000 },
  { id: 'orders-reporting', tier: 0, instanceClass: 'db.r7g.large', capacity: 2000 },
];
const WRITE_LOAD = 5200;

export function tierScenario(): Trace {
  const next = promoted(READERS);
  const stage = observatoryStage({
    id: 'cloud-rds-aurora-tier',
    title: L('The wrong reader is promoted', 'Reader sai được promote'),
    nodes: [
      node('app', 'service', L('orders-app', 'orders-app'), L('cluster endpoint', 'cluster endpoint'), 0, 160),
      node('writer', 'database', L('orders-writer', 'orders-writer'), 'db.r7g.2xlarge', 340, 20),
      node('reader', 'database', L('orders-reader-1', 'orders-reader-1'), L('2xlarge, tier 1', '2xlarge, tier 1'), 340, 160),
      node('reporting', 'database', L('orders-reporting', 'orders-reporting'), L('large, tier 0', 'large, tier 0'), 340, 300),
      node('storage', 'storage', L('Cluster volume', 'Cluster volume'), L('shared by all three', 'cả ba dùng chung'), 720, 160),
    ],
    links: [link('app', 'writer', L('writes', 'ghi')), link('app', 'reader', L('reads', 'đọc')), link('app', 'reporting', L('writes after failover', 'ghi sau failover')), link('writer', 'storage', L('log', 'log')), link('reader', 'storage', L('pages', 'page')), link('reporting', 'storage', L('pages', 'page'))],
  });
  const load = (value: number, capacity: number): StatePanel => ({ id: 'load', nodeId: 'reporting', title: L('Load on the writer role', 'Tải trên vai trò writer'), rows: [{ label: L('Queries a second', 'Truy vấn mỗi giây'), value: String(value) }, { label: L('This class carries', 'Loại này gánh được'), value: String(capacity), changed: true }] });
  stage.t.phase(L('Before', 'Trước đó'));
  stage.hop('app', 'writer', { title: say('{n} queries a second', '{n} truy vấn mỗi giây', { n: WRITE_LOAD }), detail: L('The writer is a 2xlarge and has room to spare.', 'Writer là một 2xlarge và còn dư sức.') });
  stage.hop('app', 'reader', { title: L('Reads use the reader endpoint', 'Lệnh đọc đi qua reader endpoint'), detail: L('That endpoint spreads new **connections** over the readers, not queries. A pool that opened its connections before a reader joined keeps ignoring it.', 'Endpoint đó chia các **kết nối** mới cho các reader, không chia truy vấn. Một pool đã mở kết nối từ trước khi có reader mới thì vẫn không biết tới nó.') });
  stage.hop('reporting', 'storage', { title: L('Reports read the same volume', 'Báo cáo đọc cùng volume đó'), detail: L('A small reader was added last month. It has no copy of its own, so it was ready within minutes.', 'Một reader nhỏ được thêm tháng trước. Nó không có bản dữ liệu riêng, nên sẵn sàng sau vài phút.') });
  stage.t.phase(L('Failover', 'Failover'));
  stage.local('writer', { status: 'error', title: L('The writer fails', 'Writer gặp sự cố'), detail: L('Aurora looks for a reader to promote: the lowest tier number wins, and only within one tier does the size count.', 'Aurora tìm một reader để promote: số tier thấp nhất thắng, và chỉ trong cùng một tier thì kích cỡ mới được tính.') });
  stage.local('reporting', { status: 'info', title: say('{r} wins with tier {t}', '{r} thắng với tier {t}', { r: next.id, t: next.tier }), detail: L('No data has to move. The cluster endpoint points to it in well under a minute.', 'Không phải chuyển dữ liệu nào. Cluster endpoint trỏ sang nó trong chưa tới một phút.'), state: [load(0, next.capacity)] });
  stage.hop('app', 'reporting', { status: 'error', title: L('The database is up, and drowning', 'Cơ sở dữ liệu đã lên, và đang chết chìm'), detail: say('A {c} takes over the work of a 2xlarge. The failover succeeded. The outage goes on.', 'Một {c} nhận việc của một 2xlarge. Failover thành công. Sự cố thì vẫn tiếp diễn.', { c: next.instanceClass }), state: [load(WRITE_LOAD, next.capacity)] });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'promoted-too-small', summary: L('Give tier 0 and 1 to readers as large as the writer, and tier 15 to the ones that must never take over.', 'Hãy dành tier 0 và 1 cho các reader lớn bằng writer, và tier 15 cho những cái không bao giờ nên lên thay.') }, { promoted: next.id, capacity: next.capacity, load: WRITE_LOAD });
}

export function degradedScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-rds-blue-green-degraded',
    title: L('Blue, green and one ALTER TABLE', 'Blue, green và một lệnh ALTER TABLE'),
    nodes: [
      node('app', 'service', L('orders-app', 'orders-app'), L('and its migrations', 'và các migration của nó'), 0, 160),
      node('blue', 'database', L('Blue: production', 'Blue: production'), 'PostgreSQL 14', 360, 160),
      node('green', 'database', L('Green: staged copy', 'Green: bản dựng sẵn'), 'PostgreSQL 17', 740, 160),
      node('team', 'user', L('Platform team', 'Đội platform'), L('plans the switch', 'lên kế hoạch chuyển'), 740, 340),
    ],
    links: [link('app', 'blue', 'SQL'), link('blue', 'green', L('logical replication', 'logical replication')), link('team', 'green', L('tests, switchover', 'kiểm thử, switchover'))],
  });
  const row = (columns: string, state: string): StatePanel => ({ id: 'state', nodeId: 'green', title: L('Green environment', 'Môi trường green'), rows: [{ label: L('Columns of orders', 'Các cột của orders'), value: columns }, { label: L('Replication', 'Replication'), value: state, changed: true }] });
  stage.t.phase(L('Monday: create', 'Thứ hai: tạo'));
  stage.hop('blue', 'green', { title: L('Copy and upgrade', 'Sao chép và nâng cấp'), detail: L('RDS builds green from a snapshot, upgrades it to 17, and starts logical replication. Production does not notice.', 'RDS dựng green từ một snapshot, nâng lên 17 rồi bắt đầu logical replication. Production không hay biết gì.'), state: [row('id, status, total', 'Replicating')] });
  stage.hop('team', 'green', { title: L('Run ANALYZE and replay read queries', 'Chạy ANALYZE và phát lại các truy vấn đọc'), detail: L('Statistics are rebuilt and the storage is warm before any customer arrives.', 'Thống kê được dựng lại và ổ đĩa được làm nóng trước khi có khách.') });
  stage.t.phase(L('Tuesday: business as usual', 'Thứ ba: mọi việc như thường'));
  stage.hop('app', 'blue', { title: L('INSERT, UPDATE, DELETE', 'INSERT, UPDATE, DELETE'), detail: L('Ordinary work on production.', 'Công việc bình thường trên production.') });
  stage.hop('blue', 'green', { status: 'success', title: L('Rows follow', 'Các dòng đi theo'), detail: L('Changes of rows are exactly what logical replication carries.', 'Thay đổi trên các dòng đúng là thứ logical replication chuyển đi.') });
  stage.hop('app', 'blue', { status: 'info', title: L('A release adds a column', 'Một bản phát hành thêm một cột'), detail: L('`ALTER TABLE orders ADD COLUMN gift_note text`, sent by a pipeline that knows nothing of the upgrade.', '`ALTER TABLE orders ADD COLUMN gift_note text`, do một pipeline không biết gì về đợt nâng cấp gửi đi.') });
  stage.hop('blue', 'green', { status: 'error', title: L('The schema does not follow', 'Schema thì không đi theo'), detail: L('DDL is not replicated. RDS notices it and marks the green side as **Replication degraded**.', 'DDL không được sao chép. RDS nhận ra điều đó và đánh dấu phía green là **Replication degraded**.'), state: [row('id, status, total', 'Replication degraded')] });
  stage.t.phase(L('Wednesday: switch', 'Thứ tư: chuyển'));
  stage.hop('team', 'green', { status: 'error', title: L('Switchover is not available', 'Không thể switchover'), detail: L('Adding the column to green by hand does not clear the state. The way out is to delete the green environment and build a new one.', 'Tự tay thêm cột vào green không xoá được trạng thái này. Lối ra là xoá môi trường green rồi dựng cái mới.'), state: [terminal('switch', 'green', 'psql -h blue -c "SELECT version FROM migrations ORDER BY 1 DESC LIMIT 1"', [' 2026_12_22_add_gift_note'])] });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'replication-degraded', summary: L('Production was never in danger, but two days are lost. Freeze schema changes from creation to switchover.', 'Production chưa lúc nào gặp nguy hiểm, nhưng mất hai ngày. Hãy ngừng mọi thay đổi schema từ lúc tạo tới lúc switchover.') }, { blocked: true });
}
