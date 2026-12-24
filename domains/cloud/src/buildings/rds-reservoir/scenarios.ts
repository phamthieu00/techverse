import { L, same } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  cliTime,
  clock,
  DB_ID,
  DB_SECURITY_GROUP,
  endpointOf,
  eventLines,
  eventsCommand,
  FAILOVER,
  finish,
  IP,
  PARAMETER_GROUP,
  REGION,
  REPLICA_ID,
  REPLICA_LAG_SECONDS,
  reservoirStage,
  resolvesToStandby,
  restorable,
  RESTORED_ID,
  restoreWindow,
  SUBNET_GROUP,
  terminal,
} from './reservoir';

/**
 * Visualization: a Multi-AZ failover seen from both sides of the endpoint; a
 * read replica that lags, refuses writes and is promoted; and a point-in-time
 * restore after a bad DELETE, which always ends in a second instance.
 */

const ENDPOINT = endpointOf(DB_ID);

// 2026-12-21T09:14:05Z
const FAILURE = 33_245;

export function failoverScenario(): Trace {
  const stage = reservoirStage({ id: 'cloud-rds-multi-az-failover', title: L('A Multi-AZ failover', 'Một lần failover Multi-AZ'), nodes: ['app', 'dns', 'primary', 'standby', 'rds'] });
  const dig = (ip: string) => terminal('dig', 'dns', `dig +short ${ENDPOINT}`, [ip]);

  stage.t.phase(L('A normal commit', 'Một lần commit bình thường'));
  stage.hop('app', 'dns', { title: same(`A? ${DB_ID}.…rds.amazonaws.com`), detail: L('The application knows one name, the instance endpoint. The endpoint is a DNS record, not an address you may keep.', 'Ứng dụng chỉ biết một cái tên, là endpoint của instance. Endpoint là một bản ghi DNS, không phải địa chỉ để bạn giữ lại.') });
  stage.hop('dns', 'app', { status: 'success', title: same(IP.primary), detail: L('The record points at the primary and has a TTL of a few seconds, so that a change spreads quickly.', 'Bản ghi trỏ vào primary và có TTL vài giây, để thay đổi lan ra nhanh.'), state: [dig(IP.primary)] });
  stage.hop('app', 'primary', { title: same('INSERT …; COMMIT'), detail: L('The pool keeps this TCP connection open and reuses it for hours. The name is not looked up again until a new connection is opened.', 'Pool giữ kết nối TCP này mở và dùng lại suốt nhiều giờ. Tên miền không được phân giải lại cho tới khi có kết nối mới.') });
  stage.hop('primary', 'standby', { title: L('Replicate the write', 'Sao chép lần ghi'), detail: L('Multi-AZ replication is **synchronous**: the write must be on the standby\'s storage in eu-west-1b before the commit is acknowledged. Every commit pays for that round trip.', 'Sao chép Multi-AZ là **đồng bộ**: dữ liệu ghi phải nằm trên ổ lưu trữ của standby ở eu-west-1b thì commit mới được xác nhận. Mọi commit đều trả giá cho chặng đi về đó.') });
  stage.hop('standby', 'primary', { status: 'success', title: L('Durable in both zones', 'Đã bền vững ở cả hai zone'), detail: L('The standby does nothing else. It accepts no connections, so it cannot serve a single SELECT; for read capacity you need a read replica or a Multi-AZ DB cluster.', 'Standby không làm gì khác. Nó không nhận kết nối nào, nên không phục vụ nổi một câu SELECT; muốn thêm năng lực đọc, bạn cần read replica hoặc Multi-AZ DB cluster.') });
  stage.hop('primary', 'app', { status: 'success', title: same('COMMIT'), detail: L('Once the application sees this, the order exists in two Availability Zones.', 'Khi ứng dụng thấy dòng này, đơn hàng đã tồn tại ở hai Availability Zone.') });

  stage.t.phase(L('The primary disappears', 'Primary biến mất'));
  stage.local('primary', { status: 'error', title: L('Host unreachable', 'Không liên lạc được host'), detail: L('The host in eu-west-1a loses its network. Nobody closes the TCP connections; packets simply stop arriving.', 'Host ở eu-west-1a mất mạng. Không ai đóng các kết nối TCP; gói tin chỉ đơn giản là không tới nơi nữa.') });
  stage.mark();
  stage.hop('app', 'primary', { status: 'dropped', title: same('INSERT …'), detail: L('The pool hands out a connection that looks fine. The statement vanishes and the driver waits for a reply that will never come.', 'Pool đưa ra một kết nối trông vẫn ổn. Câu lệnh biến mất và driver chờ một phản hồi không bao giờ tới.') });

  stage.t.phase(L('RDS fails over', 'RDS thực hiện failover'));
  stage.at(FAILOVER.started);
  stage.local('rds', { title: L('Failover starts', 'Bắt đầu failover'), detail: L('RDS monitors the primary itself and needs nobody\'s approval. It also fails over for a storage failure, an instance class change and some patching.', 'RDS tự giám sát primary và không cần ai phê duyệt. Nó cũng failover khi ổ lưu trữ hỏng, khi đổi instance class và trong một số đợt vá lỗi.') });
  stage.at(FAILOVER.ready);
  stage.hop('rds', 'standby', { status: 'success', title: L('Promote the standby', 'Đưa standby lên làm primary'), detail: L('The engine starts on the standby\'s copy and runs crash recovery. This is the part that grows when a large transaction was open: AWS quotes 60 to 120 seconds as typical, not as a promise.', 'Engine khởi động trên bản sao của standby và chạy crash recovery. Đây là phần kéo dài ra khi có transaction lớn đang mở: AWS nêu 60 tới 120 giây là mức thường gặp, không phải lời hứa.') });
  stage.at(FAILOVER.dnsChanged);
  stage.hop('rds', 'dns', { title: L('Change the DNS record', 'Đổi bản ghi DNS'), detail: say('The endpoint keeps its name and now resolves to {ip}. **This is the whole switch**: there is no floating address and nothing redirects old connections.', 'Endpoint giữ nguyên tên và giờ phân giải ra {ip}. **Toàn bộ việc chuyển đổi chỉ có vậy**: không có địa chỉ nổi nào và không gì chuyển hướng các kết nối cũ.', { ip: IP.standby }), state: [dig(IP.standby)] });

  stage.t.phase(L('The application finds its way', 'Ứng dụng tìm lại đường'));
  stage.local('app', { status: 'error', title: same('Read timed out'), detail: L('Only the driver\'s own read timeout tells the application. The pool discards the dead connection and opens a new one, which is when the name is looked up again.', 'Chỉ read timeout của chính driver mới báo cho ứng dụng biết. Pool bỏ kết nối chết và mở kết nối mới, và đó là lúc tên miền được phân giải lại.'), state: [terminal('app-log', 'app', 'kubectl logs deploy/orders-app --since=2m', ['org.postgresql.util.PSQLException: An I/O error occurred while sending to the backend.', 'Caused by: java.net.SocketTimeoutException: Read timed out'])] });
  const lookupAt = 78;
  stage.at(lookupAt);
  stage.hop('app', 'dns', { title: L('Look the name up again', 'Phân giải lại tên miền'), detail: L('A JVM or a library that cached the old address would skip this step and keep dialling the dead host.', 'Một JVM hay thư viện đã cache địa chỉ cũ sẽ bỏ qua bước này và cứ gọi mãi vào host đã chết.') });
  const found = resolvesToStandby(lookupAt) ? IP.standby : IP.primary;
  stage.hop('dns', 'app', { status: 'success', title: same(found), detail: L('The old record has expired everywhere it was allowed to be cached.', 'Bản ghi cũ đã hết hạn ở mọi nơi được phép cache nó.') });
  stage.hop('app', 'standby', { title: L('New connection, INSERT retried', 'Kết nối mới, thử lại INSERT'), detail: L('Every committed row is here. The interrupted statement was not acknowledged, so the application has to retry it, and has to survive the case where it had committed after all.', 'Mọi dòng đã commit đều ở đây. Câu lệnh bị ngắt giữa chừng chưa được xác nhận, nên ứng dụng phải thử lại nó, và phải chịu được trường hợp hoá ra nó đã commit rồi.') });
  stage.hop('standby', 'app', { status: 'success', title: same('COMMIT'), detail: L('Writes are flowing again, now from eu-west-1b.', 'Việc ghi lại chạy, giờ là từ eu-west-1b.') });

  stage.t.phase(L('Afterwards', 'Sau đó'));
  stage.at(FAILOVER.completed);
  const events = [
    { at: FAILURE + FAILOVER.started, message: 'Multi-AZ instance failover started.' },
    { at: FAILURE + FAILOVER.ready, message: 'DB instance restarted.' },
    { at: FAILURE + FAILOVER.completed, message: 'Multi-AZ instance failover completed.' },
  ];
  stage.local('rds', {
    status: 'success',
    title: L('The event log', 'Nhật ký sự kiện'),
    detail: L('Subscribe to the `failover` event category through SNS: the completed event is the authoritative signal. The zone shown by `describe-db-instances` can lag behind it by several minutes.', 'Hãy đăng ký nhóm sự kiện `failover` qua SNS: sự kiện completed là tín hiệu đáng tin cậy nhất. Zone mà `describe-db-instances` cho thấy có thể trễ hơn nó vài phút.'),
    state: [terminal('events', 'rds', eventsCommand('db-instance', DB_ID, 15), eventLines(events))],
  });
  stage.hop('rds', 'primary', {
    title: L('Rebuild the other side', 'Dựng lại phía còn lại'),
    detail: L('The instance in eu-west-1a comes back as the new standby. RDS does not fail back; the roles stay swapped.', 'Instance ở eu-west-1a quay lại làm standby mới. RDS không failover ngược; hai vai trò cứ hoán đổi như vậy.'),
    state: [terminal('zones', 'rds', `aws rds describe-db-instances --db-instance-identifier ${DB_ID} --query 'DBInstances[0].[DBInstanceStatus,MultiAZ,AvailabilityZone,SecondaryAvailabilityZone]' --output text`, [`available\tTrue\t${REGION}b\t${REGION}a`])],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'failed-over', summary: L('No committed row was lost and the endpoint kept its name. The application still had to notice, look the name up again and retry.', 'Không dòng đã commit nào bị mất và endpoint giữ nguyên tên. Ứng dụng vẫn phải tự nhận ra, phân giải lại tên miền và thử lại.') }, { lookup: found, writer: IP.standby });
}

const ORDER = 8812;

export function replicaScenario(): Trace {
  const stage = reservoirStage({ id: 'cloud-rds-replica-lag', title: L('A read replica: lag, then promotion', 'Read replica: độ trễ, rồi promotion'), nodes: ['operator', 'app', 'primary', 'replica', 'rds'] });
  const order = (id: string, node: 'primary' | 'replica', found: boolean): StatePanel => terminal(id, node, `psql -h ${node === 'primary' ? ENDPOINT : endpointOf(REPLICA_ID)} -c 'SELECT id, status FROM orders WHERE id = ${ORDER}'`, found ? ['  id  | status', '------+--------', ` ${ORDER} | paid`, '(1 row)'] : [' id | status', '----+--------', '(0 rows)']);

  stage.t.phase(L('Write here, read there', 'Ghi chỗ này, đọc chỗ kia'));
  stage.hop('app', 'primary', { title: same(`INSERT … (${ORDER}, 'paid'); COMMIT`), detail: L('Writes go to the primary\'s endpoint.', 'Lệnh ghi đi tới endpoint của primary.') });
  stage.hop('primary', 'app', { status: 'success', title: same('COMMIT'), detail: L('The primary does not wait for the replica. Replication to a read replica is **asynchronous**.', 'Primary không chờ replica. Sao chép sang read replica là **bất đồng bộ**.') });
  stage.mark();
  stage.hop('app', 'replica', { title: same(`SELECT … WHERE id = ${ORDER}`), detail: L('The confirmation page loads 200 ms later and reads from the replica, which has its own endpoint, to take load off the primary.', 'Trang xác nhận tải sau 200 ms và đọc từ replica, vốn có endpoint riêng, để giảm tải cho primary.') });
  stage.hop('replica', 'app', { status: 'error', title: same('0 rows'), detail: L('No error, just an old answer. The customer has paid and sees "order not found".', 'Không có lỗi nào, chỉ là một câu trả lời cũ. Khách hàng đã trả tiền và thấy "không tìm thấy đơn hàng".'), state: [order('stale', 'replica', false)] });
  stage.hop('app', 'primary', { title: L('Read your own writes', 'Đọc lại chính thứ vừa ghi'), detail: L('Reads that must see a write that was just made go to the primary. Reports, search and lists can live with the replica.', 'Những lần đọc phải thấy dữ liệu vừa ghi thì đi tới primary. Báo cáo, tìm kiếm và danh sách thì dùng replica được.') });
  stage.hop('primary', 'app', { status: 'success', title: same('1 row'), detail: L('The primary always has the latest committed data.', 'Primary luôn có dữ liệu đã commit mới nhất.'), state: [order('fresh', 'primary', true)] });
  stage.at(REPLICA_LAG_SECONDS);
  stage.hop('primary', 'replica', { title: L('The WAL arrives', 'WAL tới nơi'), detail: say('The replica is {s} seconds behind today. Alarm on the CloudWatch metric `ReplicaLag`: a long query on the replica or a burst of writes on the primary can turn seconds into minutes.', 'Hôm nay replica trễ {s} giây. Hãy đặt cảnh báo trên metric `ReplicaLag` của CloudWatch: một câu truy vấn dài trên replica hay một đợt ghi dồn dập trên primary có thể biến vài giây thành vài phút.', { s: REPLICA_LAG_SECONDS }), state: [terminal('lag', 'replica', `psql -h ${endpointOf(REPLICA_ID)} -Atc 'SELECT now() - pg_last_xact_replay_timestamp()'`, [`00:00:0${REPLICA_LAG_SECONDS}.013847`])] });

  stage.t.phase(L('A write sent to the wrong endpoint', 'Một lệnh ghi gửi nhầm endpoint'));
  stage.hop('app', 'replica', { title: same('INSERT …'), detail: L('A new service is configured with the replica\'s endpoint.', 'Một service mới được cấu hình với endpoint của replica.') });
  stage.hop('replica', 'app', { status: 'error', title: L('Refused: read-only', 'Bị từ chối: chỉ đọc'), detail: L('PostgreSQL is in recovery on the replica: `ERROR: cannot execute INSERT in a read-only transaction`.', 'PostgreSQL trên replica đang ở chế độ recovery: `ERROR: cannot execute INSERT in a read-only transaction`.') });

  stage.t.phase(L('Promotion', 'Promotion'));
  stage.hop('operator', 'rds', { title: same('PromoteReadReplica'), detail: L('Someone decides to promote. RDS never does this by itself when the source fails; for automatic failover you want Multi-AZ.', 'Ai đó quyết định promote. RDS không bao giờ tự làm việc này khi instance nguồn hỏng; muốn failover tự động thì phải dùng Multi-AZ.'), state: [terminal('promote', 'rds', `aws rds promote-read-replica --db-instance-identifier ${REPLICA_ID} --backup-retention-period 7 --query 'DBInstance.[DBInstanceIdentifier,DBInstanceStatus]' --output text`, [`${REPLICA_ID}\tmodifying`])] });
  stage.hop('rds', 'replica', { duration: 300_000, title: L('Stop replication and reboot', 'Ngừng sao chép và khởi động lại'), detail: L('Promotion takes several minutes and cannot be undone. Writes that had not arrived when replication stopped are not on this instance.', 'Promotion mất vài phút và không thể hoàn tác. Những lần ghi chưa tới nơi lúc ngừng sao chép sẽ không có trên instance này.') });
  stage.hop('operator', 'replica', { status: 'success', title: same('pg_is_in_recovery() = f'), detail: say('It is now an independent, writable instance. Its endpoint is still `{replica}`: nothing repoints `{db}` for you, so every client needs new configuration.', 'Giờ nó là một instance độc lập, ghi được. Endpoint của nó vẫn là `{replica}`: không ai trỏ lại `{db}` giúp bạn, nên mọi client đều cần cấu hình mới.', { replica: REPLICA_ID, db: DB_ID }), state: [terminal('recovery', 'replica', `psql -h ${endpointOf(REPLICA_ID)} -Atc 'SELECT pg_is_in_recovery()'`, ['f'])] });
  stage.hop('app', 'replica', { status: 'success', title: same('INSERT 0 1'), detail: L('The same INSERT that was refused before now works. Two writable databases exist, and they drift apart from here.', 'Chính lệnh INSERT bị từ chối lúc nãy giờ chạy được. Có hai cơ sở dữ liệu cùng ghi được, và từ đây chúng ngày càng khác nhau.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'promoted', summary: L('A read replica scales reads and tolerates stale ones. Promoting it is a manual, one-way step, not a failover.', 'Read replica giúp mở rộng việc đọc, miễn là chấp nhận dữ liệu cũ. Promote nó là một bước thủ công, một chiều, không phải failover.') }, { lagSeconds: REPLICA_LAG_SECONDS, writers: 2 });
}

// 10:42:07 the DELETE, 10:42:00 the restore target, 10:51:30 the moment someone reaches for the CLI
const BAD_DELETE = 38_527;
const RESTORE_TO = 38_520;
const NOW = 39_090;
const RETENTION_DAYS = 7;
const DELETED_ROWS = 18_214;
/** Orders opened on production while the restore was running. */
const NEW_ROWS = 731;

export function restoreScenario(): Trace {
  const stage = reservoirStage({ id: 'cloud-rds-point-in-time', title: L('Point-in-time recovery after a bad DELETE', 'Khôi phục theo thời điểm sau một lệnh DELETE sai'), nodes: ['operator', 'primary', 'restored', 'rds', 'backups'] });
  const window = restoreWindow(NOW, RETENTION_DAYS);
  const count = (id: string, node: 'primary' | 'restored', rows: number) => terminal(id, node, `psql -h ${node === 'primary' ? ENDPOINT : endpointOf(RESTORED_ID)} -Atc "SELECT count(*) FROM orders WHERE status = 'open'"`, [String(rows)]);

  stage.t.phase(L('What RDS has been keeping', 'Thứ RDS vẫn luôn cất giữ'));
  stage.hop('primary', 'backups', { title: L('Daily snapshot, then WAL', 'Snapshot hằng ngày, rồi WAL'), detail: L('Automated backups are one storage snapshot a day in the backup window plus the transaction logs, uploaded every five minutes. Together they can rebuild any second inside the retention period.', 'Sao lưu tự động gồm một snapshot ổ lưu trữ mỗi ngày trong backup window, cộng với transaction log được tải lên năm phút một lần. Ghép lại, chúng dựng lại được bất kỳ giây nào trong thời hạn lưu giữ.') });

  stage.t.phase(L('The mistake', 'Sai lầm'));
  stage.hop('operator', 'primary', { status: 'error', title: same(`DELETE ${DELETED_ROWS}`), detail: say('At {time} a cleanup script that should remove stale open orders runs without its condition on `created_at`, deletes every open order, and commits. Multi-AZ does not help: the standby deleted the same rows, synchronously.', 'Lúc {time}, một script dọn dẹp vốn chỉ xoá các đơn mở đã cũ lại chạy thiếu điều kiện trên `created_at`, xoá mọi đơn đang mở, rồi commit. Multi-AZ không giúp được gì: standby cũng đã xoá đúng các dòng đó, một cách đồng bộ.', { time: clock(BAD_DELETE) }), state: [count('after-delete', 'primary', 0)] });

  stage.t.phase(L('Restore', 'Khôi phục'));
  stage.hop('operator', 'rds', {
    title: same('DescribeDBInstances'),
    detail: L('First, how recent can a restore be? The latest restorable time trails the present by up to about five minutes, and the target must lie before it and inside the retention period.', 'Trước hết, có thể khôi phục tới lúc nào? Thời điểm khôi phục gần nhất trễ hơn hiện tại tối đa khoảng năm phút, và thời điểm muốn khôi phục phải nằm trước nó và trong thời hạn lưu giữ.'),
    state: [terminal('window', 'rds', `aws rds describe-db-instances --db-instance-identifier ${DB_ID} --query 'DBInstances[0].{Retention: BackupRetentionPeriod, Latest: LatestRestorableTime}'`, ['{', `    "Retention": ${RETENTION_DAYS},`, `    "Latest": "${cliTime(window?.latest ?? 0)}"`, '}'])],
  });
  stage.hop('operator', 'rds', {
    title: same('RestoreDBInstanceToPointInTime'),
    detail: say('Seven seconds before the DELETE. A restore **always creates a new instance** and never rewinds the existing one. Without the last three options it would get the default parameter group and the VPC\'s default security group, and the application could not reach it.', 'Bảy giây trước lệnh DELETE. Khôi phục **luôn tạo một instance mới** và không bao giờ tua ngược instance đang có. Thiếu ba tuỳ chọn cuối, nó sẽ nhận parameter group mặc định và security group mặc định của VPC, và ứng dụng không kết nối tới được.'),
    state: [
      terminal('restore', 'rds', `aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier ${DB_ID} --target-db-instance-identifier ${RESTORED_ID} --restore-time ${clock(RESTORE_TO)} --db-subnet-group-name ${SUBNET_GROUP} --vpc-security-group-ids ${DB_SECURITY_GROUP} --db-parameter-group-name ${PARAMETER_GROUP} --query 'DBInstance.[DBInstanceIdentifier,DBInstanceStatus]' --output text`, [`${RESTORED_ID}\tcreating`]),
    ],
  });
  stage.hop('backups', 'restored', { duration: 1_380_000, title: L('Snapshot, then replay the WAL', 'Dựng từ snapshot, rồi phát lại WAL'), detail: L('RDS creates a volume from last night\'s snapshot and replays the logs up to the requested second. Here it takes 23 minutes; it depends on the size and on how much there is to replay. The first reads are slow while blocks still load from S3.', 'RDS tạo một volume từ snapshot đêm qua và phát lại log tới đúng giây được yêu cầu. Ở đây mất 23 phút; thời gian tuỳ vào kích cỡ và lượng log phải phát lại. Những lần đọc đầu còn chậm trong khi các block vẫn đang tải từ S3.') });
  stage.hop('rds', 'restored', { status: 'success', title: same('available'), detail: L('The new instance has its own name, its own endpoint and its own bill.', 'Instance mới có tên riêng, endpoint riêng và hoá đơn riêng.'), state: [terminal('restore-events', 'restored', eventsCommand('db-instance', RESTORED_ID, 60), eventLines([{ at: NOW + 1380, message: `Restored from DB instance ${DB_ID} to ${RESTORED_ID}.` }]))] });
  stage.hop('operator', 'restored', { status: 'success', title: L('The rows are there', 'Các dòng vẫn còn đó'), detail: L('Check the data before touching production.', 'Hãy kiểm tra dữ liệu trước khi động vào production.'), state: [count('restored-count', 'restored', DELETED_ROWS)] });

  stage.t.phase(L('Put the rows back', 'Đưa các dòng về chỗ cũ'));
  stage.hop('restored', 'primary', { title: same(`COPY ${DELETED_ROWS}`), detail: say('`{db}` has been taking new orders all this time, so switching to the restored copy would lose them. Copy only the missing rows across, with `\\copy` or `postgres_fdw`. If the whole database were ruined, you would rename the two instances instead, so that the new one takes over the endpoint name.', '`{db}` vẫn nhận đơn mới suốt thời gian đó, nên chuyển sang bản khôi phục sẽ làm mất chúng. Chỉ chép những dòng bị thiếu sang, bằng `\\copy` hoặc `postgres_fdw`. Nếu cả cơ sở dữ liệu đã hỏng, bạn sẽ đổi tên hai instance để instance mới nhận lại tên endpoint.', { db: DB_ID }) });
  stage.hop('operator', 'primary', { status: 'success', title: L('Verify', 'Kiểm chứng'), detail: say('Production has its open orders back, together with the {n} opened since the mistake.', 'Production có lại các đơn đang mở, cùng với {n} đơn mới mở từ lúc xảy ra sai lầm.', { n: NEW_ROWS }), state: [count('after-copy', 'primary', DELETED_ROWS + NEW_ROWS)] });
  stage.hop('operator', 'rds', { title: same('DeleteDBInstance'), detail: L('The restored instance bills by the hour like any other, so delete it. `--skip-final-snapshot` is fine for a copy; for a real database, ask for the final snapshot.', 'Instance khôi phục bị tính tiền theo giờ như mọi instance khác, nên hãy xoá nó đi. `--skip-final-snapshot` ổn với một bản sao; với cơ sở dữ liệu thật, hãy yêu cầu snapshot cuối cùng.'), state: [terminal('cleanup', 'rds', `aws rds delete-db-instance --db-instance-identifier ${RESTORED_ID} --skip-final-snapshot --query 'DBInstance.DBInstanceStatus' --output text`, ['deleting'])] });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'rows-restored', summary: L('The deleted rows came back from a second instance, and the original never stopped serving.', 'Các dòng đã xoá quay về từ một instance thứ hai, còn instance gốc không hề ngừng phục vụ.') }, { restorable: restorable(RESTORE_TO, NOW, RETENTION_DAYS), latest: window?.latest ?? -1, rows: DELETED_ROWS });
}
