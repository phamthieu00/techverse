import { L, same, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  clock,
  DB_ID,
  eventLines,
  eventsCommand,
  FAILOVER,
  finish,
  IP,
  PROXY,
  RECOVERY_TARGET,
  REPLICA_ID,
  REPLICA_LAG_SECONDS,
  reservoirStage,
  resolvesToStandby,
  RUNBOOK,
  SETTLEMENT_SECONDS,
  survive,
  terminal,
  WORKER,
  type Attempt,
  type Connect,
  type Delivery,
  type Deployment,
  type NodeId,
  type Plan,
} from './reservoir';

/**
 * Lab: make a Java worker survive the loss of its database's primary. Half of
 * the answer is the deployment, the other half is client settings: the read
 * timeout, the JVM's DNS cache and what happens to an order whose commit was
 * never acknowledged.
 */

const DEPLOYMENTS: Deployment[] = ['replica', 'multi-az'];
const CONNECTS: Connect[] = ['endpoint', 'proxy'];
const DELIVERIES: Delivery[] = ['delete-first', 'redeliver', 'idempotent'];
const TTLS = [-1, 600, 60, 30, 5];
const MAX_SOCKET_TIMEOUT = 300;

// 2026-12-21T09:14:05Z
const FAILURE = 33_245;

function read(config: LabConfig): Plan {
  const timeout = config.socketTimeout;
  return {
    deployment: DEPLOYMENTS.find((id) => id === config.deployment) ?? 'replica',
    connect: CONNECTS.find((id) => id === config.connect) ?? 'endpoint',
    jvmTtl: TTLS.find((ttl) => String(ttl) === config.dnsTtl) ?? -1,
    socketTimeout: typeof timeout === 'number' && Number.isFinite(timeout) ? Math.min(MAX_SOCKET_TIMEOUT, Math.max(0, Math.round(timeout))) : 0,
    delivery: DELIVERIES.find((id) => id === config.delivery) ?? 'redeliver',
  };
}

const logPanel = (id: string, lines: string[]): StatePanel => terminal(id, 'app', 'kubectl logs deploy/orders-worker --since=5m', lines);

const READ_TIMED_OUT = ['org.postgresql.util.PSQLException: An I/O error occurred while sending to the backend.', 'Caused by: java.net.SocketTimeoutException: Read timed out'];
const CONNECT_TIMED_OUT = ['org.postgresql.util.PSQLException: The connection attempt failed.', 'Caused by: java.net.SocketTimeoutException: Connect timed out'];

/** The in-flight orders as the surviving database ends up with them. */
function ordersPanel(plan: Plan, node: NodeId): StatePanel {
  const survivors = plan.deployment === 'multi-az' ? WORKER.lostReply : 0;
  const rows = Array.from({ length: WORKER.pool }, (_, index) => {
    const committed = index < survivors;
    const copies = plan.delivery === 'delete-first' ? (committed ? 1 : 0) : plan.delivery === 'redeliver' && committed ? 2 : 1;
    return [String(8812 + index), String(copies)];
  });
  return { id: 'in-flight', nodeId: node, title: L('The ten in-flight orders', 'Mười đơn đang dở dang'), columns: ['order_id', 'count(*)'], rows };
}

export const failoverLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `The worker writes again within ${RECOVERY_TARGET} s of losing the primary, without anybody's help. No acknowledged order disappears, every in-flight order is written exactly once, and the ${SETTLEMENT_SECONDS} s settlement statement still completes.`,
    `Worker ghi lại được trong vòng ${RECOVERY_TARGET} giây sau khi mất primary, không cần ai can thiệp. Không đơn nào đã được xác nhận biến mất, mỗi đơn đang dở dang được ghi đúng một lần, và câu lệnh quyết toán dài ${SETTLEMENT_SECONDS} giây vẫn chạy xong.`,
  ),
  brief: L(
    `\`orders-worker\` is a Java service that takes about ${WORKER.ratePerSecond} orders a second from an SQS queue and inserts them into \`${DB_ID}\`, an RDS for PostgreSQL instance whose primary runs in eu-west-1a. It holds a pool of ${WORKER.pool} connections, one per thread, with pgjdbc's default \`connectTimeout\` of ${WORKER.connectTimeout} s and a ${WORKER.retryPause} s pause between attempts. At second 0 the primary's host drops off the network with ${WORKER.pool} inserts in flight: ${WORKER.uncommitted} had not committed, and ${WORKER.lostReply} **had committed, but the reply was lost**. Nobody sends a TCP reset; packets just vanish. Once a night the same pool also runs a settlement statement that legitimately takes ${SETTLEMENT_SECONDS} s before the first byte comes back. The settings below are how the service runs today. If RDS cannot recover by itself, the on-call engineer needs about ${RUNBOOK.repointed / 60} minutes to promote the replica and repoint the worker, or ${RUNBOOK.restarted / 60} minutes to find and restart a stuck worker.`,
    `\`orders-worker\` là một service Java, mỗi giây lấy khoảng ${WORKER.ratePerSecond} đơn hàng từ một hàng đợi SQS rồi insert vào \`${DB_ID}\`, một instance RDS for PostgreSQL có primary chạy ở eu-west-1a. Nó giữ một pool ${WORKER.pool} kết nối, mỗi thread một kết nối, với \`connectTimeout\` mặc định của pgjdbc là ${WORKER.connectTimeout} giây và nghỉ ${WORKER.retryPause} giây giữa các lần thử. Ở giây 0, host của primary rớt khỏi mạng khi có ${WORKER.pool} lệnh insert đang dở dang: ${WORKER.uncommitted} lệnh chưa commit, còn ${WORKER.lostReply} lệnh **đã commit nhưng mất phản hồi**. Không ai gửi TCP reset; gói tin cứ thế biến mất. Mỗi đêm, chính pool đó còn chạy một câu lệnh quyết toán hợp lệ mất ${SETTLEMENT_SECONDS} giây mới trả về byte đầu tiên. Các thiết lập bên dưới là cách service đang chạy hôm nay. Nếu RDS không tự phục hồi được, kỹ sư trực cần khoảng ${RUNBOOK.repointed / 60} phút để promote replica và trỏ lại worker, hoặc ${RUNBOOK.restarted / 60} phút để tìm ra và khởi động lại một worker bị treo.`,
  ),
  params: [
    {
      id: 'deployment',
      kind: 'select',
      label: L('What stands behind the primary', 'Phía sau primary là gì'),
      options: [
        { value: 'replica', label: L('a read replica in eu-west-1b (asynchronous)', 'một read replica ở eu-west-1b (bất đồng bộ)') },
        { value: 'multi-az', label: L('Multi-AZ: a standby in eu-west-1b (synchronous)', 'Multi-AZ: một standby ở eu-west-1b (đồng bộ)') },
      ],
      default: 'replica',
    },
    {
      id: 'connect',
      kind: 'select',
      label: L('The worker connects to', 'Worker kết nối tới'),
      options: [
        { value: 'endpoint', label: L('the instance endpoint', 'endpoint của instance') },
        { value: 'proxy', label: L('an RDS Proxy in front of the instance', 'một RDS Proxy đặt trước instance') },
      ],
      default: 'endpoint',
    },
    {
      id: 'dnsTtl',
      kind: 'select',
      label: L('JVM DNS cache: networkaddress.cache.ttl', 'DNS cache của JVM: networkaddress.cache.ttl'),
      options: TTLS.map((ttl) => ({ value: String(ttl), label: ttl < 0 ? L('-1 (cache for ever)', '-1 (cache mãi mãi)') : say('{ttl} seconds', '{ttl} giây', { ttl }) })),
      default: '-1',
    },
    { id: 'socketTimeout', kind: 'number', label: L('pgjdbc socketTimeout (0 = wait for ever)', 'pgjdbc socketTimeout (0 = chờ mãi mãi)'), min: 0, max: MAX_SOCKET_TIMEOUT, step: 1, unit: 's', default: 0 },
    {
      id: 'delivery',
      kind: 'select',
      label: L('How an order leaves the queue', 'Đơn hàng rời hàng đợi thế nào'),
      options: [
        { value: 'delete-first', label: L('delete the message, then INSERT', 'xoá message, rồi INSERT') },
        { value: 'redeliver', label: L('INSERT, then delete the message', 'INSERT, rồi xoá message') },
        { value: 'idempotent', label: L('INSERT … ON CONFLICT (order_id) DO NOTHING, then delete the message', 'INSERT … ON CONFLICT (order_id) DO NOTHING, rồi xoá message') },
      ],
      default: 'redeliver',
    },
  ],
  simulate(config): Trace {
    const plan = read(config);
    const recovery = survive(plan);
    const multiAz = plan.deployment === 'multi-az';
    const proxied = plan.connect === 'proxy';
    const other: NodeId = multiAz ? 'standby' : 'replica';
    const nodes: NodeId[] = ['queue', 'app', proxied ? 'proxy' : 'dns', 'primary', other, 'rds'];
    if (recovery.manual !== 'none') nodes.push('operator');
    const stage = reservoirStage({
      id: 'cloud-rds-failover-lab',
      title: L('Losing eu-west-1a', 'Mất eu-west-1a'),
      nodes,
      labels: { app: same('orders-worker') },
      captions: { app: `pool ${WORKER.pool} · ttl ${plan.jvmTtl} · socketTimeout ${plan.socketTimeout}` },
    });

    stage.t.phase(L('A healthy order', 'Một đơn hàng bình thường'));
    stage.hop('queue', 'app', {
      title: same('ReceiveMessage'),
      detail: plan.delivery === 'delete-first'
        ? L('The worker deletes the message as soon as it has it, then starts the insert. From here on the order exists only in this thread\'s memory.', 'Worker xoá message ngay khi nhận được, rồi mới bắt đầu insert. Từ lúc này, đơn hàng chỉ tồn tại trong bộ nhớ của thread.')
        : L('The message stays in the queue, hidden, until the worker deletes it after the insert. If the worker fails, SQS delivers it again.', 'Message vẫn nằm trong hàng đợi, được ẩn đi, cho tới khi worker xoá nó sau lệnh insert. Nếu worker thất bại, SQS sẽ giao lại nó.'),
    });
    if (proxied) stage.hop('app', 'proxy', { title: same('INSERT …; COMMIT'), detail: L('The worker\'s connection ends at the proxy, which keeps its own pool of connections to the database.', 'Kết nối của worker kết thúc ở proxy, còn proxy giữ pool kết nối riêng tới cơ sở dữ liệu.') });
    stage.hop(proxied ? 'proxy' : 'app', 'primary', { title: same('INSERT …; COMMIT'), detail: L('One of about twenty a second.', 'Một trong khoảng hai mươi lệnh mỗi giây.') });
    stage.hop('primary', other, {
      title: multiAz ? L('Synchronous copy', 'Bản sao đồng bộ') : L('Asynchronous copy', 'Bản sao bất đồng bộ'),
      detail: multiAz
        ? L('The commit is acknowledged only after the standby\'s storage has it.', 'Commit chỉ được xác nhận sau khi ổ lưu trữ của standby đã có nó.')
        : say('The commit is acknowledged at once; the replica gets it about {s} s later.', 'Commit được xác nhận ngay; replica nhận được sau đó khoảng {s} giây.', { s: REPLICA_LAG_SECONDS }),
    });

    stage.t.phase(L('Second 0', 'Giây 0'));
    stage.local('primary', { status: 'error', title: L('The host is gone', 'Host biến mất'), detail: say('Ten inserts are in flight: {a} uncommitted, {b} committed with the reply lost. The worker cannot tell the two kinds apart.', 'Mười lệnh insert đang dở dang: {a} lệnh chưa commit, {b} lệnh đã commit nhưng mất phản hồi. Worker không thể phân biệt hai loại.', { a: WORKER.uncommitted, b: WORKER.lostReply }) });
    stage.mark();

    stage.t.phase(L('Failover and recovery', 'Failover và phục hồi'));
    const events: { at: number; emit: () => void }[] = [];
    if (multiAz) {
      events.push({ at: FAILOVER.started, emit: () => stage.local('rds', { title: L('Failover starts', 'Bắt đầu failover'), detail: L('`Multi-AZ instance failover started.` RDS has decided on its own.', '`Multi-AZ instance failover started.` RDS tự quyết định.') }) });
      events.push({ at: FAILOVER.ready, emit: () => stage.hop('rds', 'standby', { status: 'success', title: L('The standby takes over', 'Standby tiếp quản'), detail: say('Crash recovery is done and {ip} accepts connections, with every acknowledged commit.', 'Crash recovery đã xong và {ip} nhận kết nối, với mọi commit đã được xác nhận.', { ip: IP.standby }) }) });
      if (!proxied) events.push({ at: FAILOVER.dnsChanged, emit: () => stage.hop('rds', 'dns', { title: L('The endpoint moves', 'Endpoint được chuyển'), detail: say('The record now says {ip}. Resolvers may serve the old answer for {ttl} more seconds.', 'Bản ghi giờ là {ip}. Resolver có thể còn trả câu trả lời cũ thêm {ttl} giây.', { ip: IP.standby, ttl: FAILOVER.recordTtl }) }) });
      events.push({
        at: FAILOVER.completed,
        emit: () =>
          stage.local('rds', {
            status: 'success',
            title: L('Failover completed', 'Failover hoàn tất'),
            detail: L('As far as RDS is concerned, the incident is over.', 'Về phía RDS, sự cố đã kết thúc.'),
            state: [terminal('events', 'rds', eventsCommand('db-instance', DB_ID, 15), eventLines([{ at: FAILURE + FAILOVER.started, message: 'Multi-AZ instance failover started.' }, { at: FAILURE + FAILOVER.completed, message: 'Multi-AZ instance failover completed.' }]))],
          }),
      });
    } else {
      events.push({ at: RUNBOOK.paged, emit: () => stage.local('operator', { status: 'error', title: L('Paged', 'Nhận cảnh báo'), detail: say('RDS does not promote a read replica when its source fails. After {m} minutes an alarm on the queue\'s age wakes someone up.', 'RDS không tự promote read replica khi instance nguồn hỏng. Sau {m} phút, một cảnh báo về tuổi của hàng đợi đánh thức ai đó.', { m: RUNBOOK.paged / 60 }) }) });
      events.push({ at: RUNBOOK.decided, emit: () => stage.hop('operator', 'rds', { title: same('PromoteReadReplica'), detail: L('The decision takes time because it is one-way: whatever the replica has not received is given up.', 'Quyết định này tốn thời gian vì nó chỉ có một chiều: thứ gì replica chưa nhận được thì coi như bỏ.'), state: [terminal('promote', 'rds', `aws rds promote-read-replica --db-instance-identifier ${REPLICA_ID} --query 'DBInstance.DBInstanceStatus' --output text`, ['modifying'])] }) });
      events.push({ at: RUNBOOK.promoted, emit: () => stage.hop('rds', 'replica', { title: L('Promoted and rebooted', 'Đã promote và khởi động lại'), detail: say('A standalone instance now, under its own name `{id}`. The old endpoint still points at the dead primary.', 'Giờ là một instance độc lập, mang tên riêng `{id}`. Endpoint cũ vẫn trỏ vào primary đã chết.', { id: REPLICA_ID }) }) });
      events.push({
        at: RUNBOOK.repointed,
        emit: () => stage.hop('operator', 'app', { status: 'error', title: L('Repoint and redeploy', 'Trỏ lại và triển khai lại'), detail: proxied ? L('The proxy\'s registered target is still the dead primary; a promotion does not change that. The quickest way out is to redeploy the worker with the new instance\'s own endpoint and register a new target later.', 'Target đã đăng ký của proxy vẫn là primary đã chết; promote không thay đổi điều đó. Cách nhanh nhất là triển khai lại worker với endpoint riêng của instance mới, rồi đăng ký target mới sau.') : L('The worker is redeployed with the new endpoint. A new process also forgets its cached addresses and stuck threads.', 'Worker được triển khai lại với endpoint mới. Một process mới cũng quên luôn các địa chỉ đã cache và những thread bị treo.') }),
      });
    }

    if (recovery.errorAt === undefined) {
      events.push({ at: FAILOVER.completed + 15, emit: () => stage.local('app', { status: 'error', title: L('Ten threads still waiting', 'Mười thread vẫn đang chờ'), detail: L('With `socketTimeout=0` the driver waits for ever. Threads whose request was never acknowledged get an error when the kernel stops retransmitting, after roughly 15 minutes (`tcp_retries2`). The three whose COMMIT had been received have nothing left to retransmit and `tcpKeepAlive` is off, so nothing will ever wake them.', 'Với `socketTimeout=0`, driver chờ mãi mãi. Thread nào có request chưa được ACK sẽ nhận lỗi khi kernel ngừng truyền lại, sau khoảng 15 phút (`tcp_retries2`). Ba thread có COMMIT đã tới nơi thì không còn gì để truyền lại, và `tcpKeepAlive` đang tắt, nên không gì đánh thức chúng nữa.') }) });
    } else if (proxied) {
      const errorAt = recovery.errorAt;
      events.push({ at: errorAt, emit: () => stage.hop('proxy', 'app', { status: 'error', title: L('Mid-statement sessions dropped', 'Ngắt các session đang chạy dở'), detail: L('The proxy cannot know whether those statements committed, so it closes these client connections. Idle ones stay open and never notice.', 'Proxy không thể biết các câu lệnh đó đã commit hay chưa, nên nó đóng những kết nối client này. Các kết nối đang rảnh vẫn mở và không hề hay biết.') }) });
    } else {
      const errorAt = recovery.errorAt;
      events.push({ at: errorAt, emit: () => stage.local('app', { status: 'error', title: same('Read timed out'), detail: say('After {s} s without a byte the driver gives up and the pool throws the ten dead connections away.', 'Sau {s} giây không nhận được byte nào, driver bỏ cuộc và pool vứt đi mười kết nối đã chết.', { s: errorAt }), state: [logPanel('read-timeout', READ_TIMED_OUT)] }) });
    }

    const failed = recovery.attempts.filter((attempt) => !attempt.ok);
    const won = recovery.attempts.find((attempt) => attempt.ok);
    const seconds = (attempt: Attempt | undefined) => attempt?.at ?? 0;
    if (multiAz && !proxied && recovery.errorAt !== undefined) {
      if (plan.jvmTtl < 0) {
        events.push({ at: recovery.errorAt + WORKER.connectTimeout, emit: () => stage.hop('app', 'primary', { status: 'dropped', title: say('SYN → {ip}, for ever', 'SYN → {ip}, mãi mãi', { ip: IP.primary }), detail: L('This JVM resolved the endpoint once, when it started, and keeps that answer until it exits. The DNS change is invisible to it.', 'JVM này phân giải endpoint đúng một lần lúc khởi động và giữ câu trả lời đó tới khi thoát. Nó không hề thấy thay đổi DNS.'), state: [logPanel('connect-timeout', CONNECT_TIMED_OUT)] }) });
      } else if (failed.length > 0) {
        const first = seconds(failed[0]);
        const last = seconds(failed[failed.length - 1]);
        const stale = failed.filter((attempt) => attempt.cached && resolvesToStandby(attempt.at)).length;
        events.push({
          at: first,
          emit: () => {
            stage.hop('app', 'dns', { title: L('Look the endpoint up', 'Phân giải endpoint'), detail: say('The lookup at second {at} is too early: the record still says {ip}, and the JVM will now reuse that answer for {ttl} s.', 'Lần phân giải ở giây {at} là quá sớm: bản ghi vẫn là {ip}, và JVM giờ sẽ dùng lại câu trả lời đó trong {ttl} giây.', { at: first, ip: IP.primary, ttl: plan.jvmTtl }) });
            stage.hop('app', 'primary', { status: 'dropped', title: same(`SYN → ${IP.primary}`), detail: say('No answer. Each attempt costs {c} s of `connectTimeout` plus a {p} s pause.', 'Không có trả lời. Mỗi lần thử tốn {c} giây `connectTimeout` cộng {p} giây nghỉ.', { c: WORKER.connectTimeout, p: WORKER.retryPause }), state: [logPanel('connect-timeout', CONNECT_TIMED_OUT)] });
          },
        });
        if (last > first) {
          events.push({
            at: last,
            emit: () =>
              stage.hop('app', 'primary', {
                status: 'dropped',
                title: say('Attempt {n}: still {ip}', 'Lần thử {n}: vẫn {ip}', { n: failed.length, ip: IP.primary }),
                detail: stale > 0
                  ? say('DNS already has the new address, but the JVM answers from its cache. Attempts wasted that way: {k}.', 'DNS đã có địa chỉ mới, nhưng JVM trả lời từ cache của nó. Số lần thử lãng phí vì vậy: {k}.', { k: stale })
                  : L('The record had not moved when this attempt looked, so there was nothing better to try.', 'Bản ghi chưa đổi lúc lần thử này phân giải, nên cũng chưa có gì tốt hơn để thử.'),
              }),
          });
        }
      }
    }
    if (!multiAz) {
      if (proxied) {
        events.push({ at: PROXY.dropsAt + WORKER.retryPause + PROXY.borrowTimeout, emit: () => stage.hop('proxy', 'app', { status: 'error', title: same('ConnectionBorrowTimeout'), detail: say('The proxy held the new requests for {s} s and has no instance to hand them to. It returns an error, the worker retries, and this repeats.', 'Proxy đã giữ các yêu cầu mới suốt {s} giây mà không có instance nào để giao. Nó trả về lỗi, worker thử lại, và chuyện này lặp đi lặp lại.', { s: PROXY.borrowTimeout }) }) });
      } else if (recovery.errorAt !== undefined) {
        events.push({ at: recovery.errorAt + WORKER.connectTimeout, emit: () => stage.hop('app', 'primary', { status: 'dropped', title: same(`SYN → ${IP.primary}`), detail: L('The worker did everything right and reconnects every few seconds, but the endpoint has nowhere else to point.', 'Worker đã làm đúng mọi thứ và cứ vài giây lại thử kết nối, nhưng endpoint không còn nơi nào khác để trỏ tới.'), state: [logPanel('connect-timeout', CONNECT_TIMED_OUT)] }) });
      }
    }
    const waiting = recovery.resumedAt * WORKER.ratePerSecond;
    const backlog = L(waiting.toLocaleString('en-US'), waiting.toLocaleString('vi-VN'));
    if (recovery.manual === 'restart') {
      events.push({ at: RUNBOOK.restarted, emit: () => stage.hop('operator', 'app', { status: 'error', title: L('Someone restarts the worker', 'Có người khởi động lại worker'), detail: say('The database has been fine for {m} minutes. A new process resolves the name afresh and works at once, with {n} orders waiting.', 'Cơ sở dữ liệu đã ổn từ {m} phút trước. Process mới phân giải lại tên miền và chạy được ngay, với {n} đơn đang chờ.', { m: Math.floor((RUNBOOK.restarted - FAILOVER.completed) / 60), n: backlog }) }) });
    } else if (proxied && won) {
      events.push({ at: seconds(recovery.attempts[0]), emit: () => stage.hop('app', 'proxy', { title: L('Reconnect, and wait', 'Kết nối lại, và chờ'), detail: say('The proxy\'s own address never changed, so no DNS cache matters. It accepts the connection and holds the statement, for up to `ConnectionBorrowTimeout` ({s} s by default).', 'Địa chỉ của proxy không hề thay đổi, nên DNS cache nào cũng không quan trọng. Nó nhận kết nối và giữ câu lệnh lại, tối đa bằng `ConnectionBorrowTimeout` (mặc định {s} giây).', { s: PROXY.borrowTimeout }) }) });
      if (failed.length > 0) {
        events.push({ at: seconds(won), emit: () => stage.hop('app', 'proxy', { status: 'error', title: say('Attempt {n}', 'Lần thử {n}', { n: failed.length + 1 }), detail: say('The request was safe in the proxy\'s queue, but the driver\'s own `socketTimeout` of {t} s ran out first, again and again.', 'Yêu cầu vẫn an toàn trong hàng đợi của proxy, nhưng `socketTimeout` {t} giây của chính driver hết trước, hết lần này tới lần khác.', { t: plan.socketTimeout }) }) });
      }
      events.push({ at: recovery.resumedAt, emit: () => stage.hop('proxy', 'standby', { status: 'success', title: say('Second {s}: writing again', 'Giây {s}: ghi lại được', { s: recovery.resumedAt }), detail: say('The proxy watches the instances itself and does not wait for DNS. {n} orders are waiting in the queue.', 'Proxy tự theo dõi các instance và không chờ DNS. {n} đơn đang chờ trong hàng đợi.', { n: backlog }) }) });
    } else if (won) {
      events.push({
        at: recovery.resumedAt,
        emit: () => {
          stage.hop('app', 'dns', { title: L('A fresh lookup', 'Một lần phân giải mới'), detail: say('The answer is now {ip}.', 'Câu trả lời giờ là {ip}.', { ip: IP.standby }) });
          stage.hop('app', 'standby', { status: recovery.resumedAt <= RECOVERY_TARGET ? 'success' : 'error', title: say('Second {s}: writing again', 'Giây {s}: ghi lại được', { s: recovery.resumedAt }), detail: say('{n} orders are waiting in the queue; the worker catches up.', '{n} đơn đang chờ trong hàng đợi; worker xử lý bù.', { n: backlog }) });
        },
      });
    }
    // Array.prototype.sort is stable, so events in the same second keep the order above.
    events.sort((a, b) => a.at - b.at).forEach((event) => {
      stage.at(event.at);
      event.emit();
    });

    stage.t.phase(L('What the database holds now', 'Giờ cơ sở dữ liệu có những gì'));
    if (recovery.lostCommitted > 0) {
      stage.local(other, { status: 'error', title: say('{n} acknowledged orders are missing', 'Thiếu {n} đơn đã được xác nhận', { n: recovery.lostCommitted }), detail: say('They were committed in the last {s} s before the failure and never reached the replica. Their messages were deleted long ago, so nothing will send them again.', 'Chúng được commit trong {s} giây cuối trước sự cố và không bao giờ tới được replica. Message của chúng đã bị xoá từ lâu, nên không gì gửi lại chúng nữa.', { s: REPLICA_LAG_SECONDS }) });
    }
    const wrong = recovery.duplicates + recovery.dropped;
    const deliveryDetail: LocalizedText =
      recovery.dropped > 0
        ? say('{n} in-flight orders are written nowhere: their messages were deleted before the insert, and the only copy was in the statement that failed.', '{n} đơn đang dở dang không được ghi ở đâu cả: message của chúng bị xoá trước lệnh insert, và bản duy nhất nằm trong câu lệnh đã thất bại.', { n: recovery.dropped })
        : recovery.duplicates > 0
          ? say('SQS delivers all ten again. {n} of them had committed before the failure, so a plain INSERT writes them a second time.', 'SQS giao lại cả mười đơn. {n} đơn trong số đó đã commit trước sự cố, nên một lệnh INSERT thường ghi chúng thêm lần nữa.', { n: recovery.duplicates })
          : plan.delivery === 'idempotent'
            ? L('SQS delivers all ten again. A row that already exists answers `INSERT 0 0`, the others `INSERT 0 1`, and each order exists once.', 'SQS giao lại cả mười đơn. Dòng nào đã tồn tại thì trả về `INSERT 0 0`, các dòng khác trả về `INSERT 0 1`, và mỗi đơn chỉ tồn tại một lần.')
            : L('SQS delivers all ten again, and none of them had reached the replica, so each is written once. That is luck: with a standby that has the three committed ones, the same code writes duplicates.', 'SQS giao lại cả mười đơn, và chưa đơn nào tới được replica, nên mỗi đơn được ghi một lần. Đó là may mắn: với một standby có sẵn ba đơn đã commit, chính đoạn code này sẽ ghi trùng.');
    stage.local(other, { status: wrong > 0 ? 'error' : 'success', title: L('The ten in-flight orders', 'Mười đơn đang dở dang'), detail: deliveryDetail, state: [ordersPanel(plan, other)] });
    stage.local('app', {
      status: recovery.settlementKilled ? 'error' : 'success',
      title: L('That night: the settlement statement', 'Đêm hôm đó: câu lệnh quyết toán'),
      detail: recovery.settlementKilled
        ? say('It needs {s} s before the first byte and `socketTimeout` is {t} s. The driver cuts a healthy query off, every night, at {time}.', 'Nó cần {s} giây trước byte đầu tiên, còn `socketTimeout` là {t} giây. Driver cắt ngang một câu truy vấn khoẻ mạnh, đêm nào cũng vậy, lúc {time}.', { s: SETTLEMENT_SECONDS, t: plan.socketTimeout, time: clock(86_400 + 3600 + plan.socketTimeout) })
        : say('{s} s of silence, then the result. The read timeout leaves it alone.', '{s} giây im lặng, rồi có kết quả. Read timeout không đụng tới nó.', { s: SETTLEMENT_SECONDS }),
    });
    stage.t.phase(undefined);

    const fast = recovery.resumedAt <= RECOVERY_TARGET;
    const ok = recovery.manual === 'none' && fast && recovery.lostCommitted === 0 && wrong === 0 && !recovery.settlementKilled;
    const code = ok ? 'survived' : recovery.manual !== 'none' ? 'manual-recovery' : !fast ? 'too-slow' : wrong > 0 ? 'wrong-data' : 'healthy-query-killed';
    return finish(
      stage,
      {
        ok,
        code,
        summary: ok
          ? say('Writing again after {s} s, with nothing lost, nothing written twice and nobody woken up.', 'Ghi lại được sau {s} giây, không mất gì, không ghi trùng gì và không ai phải thức dậy.', { s: recovery.resumedAt })
          : recovery.manual !== 'none'
            ? say('The worker wrote nothing for {m} minutes, until a person stepped in.', 'Worker không ghi được gì trong {m} phút, cho tới khi có người can thiệp.', { m: Math.round(recovery.resumedAt / 60) })
            : say('The worker recovered by itself after {s} s, but not every requirement holds.', 'Worker tự phục hồi sau {s} giây, nhưng chưa đạt mọi yêu cầu.', { s: recovery.resumedAt }),
      },
      { resumedAt: recovery.resumedAt, manual: recovery.manual, lostCommitted: recovery.lostCommitted, duplicates: recovery.duplicates, dropped: recovery.dropped, settlementKilled: recovery.settlementKilled, attempts: recovery.attempts.length },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const resumedAt = Number(facts.resumedAt ?? Number.POSITIVE_INFINITY);
    const lost = Number(facts.lostCommitted ?? 0);
    const duplicates = Number(facts.duplicates ?? 0);
    const dropped = Number(facts.dropped ?? 0);
    return [
      { id: 'resume', label: say('The worker writes again within {s} s', 'Worker ghi lại được trong vòng {s} giây', { s: RECOVERY_TARGET }), passed: resumedAt <= RECOVERY_TARGET, detail: say('after {s} s', 'sau {s} giây', { s: resumedAt }) },
      {
        id: 'hands-off',
        label: L('Nobody promotes, repoints or restarts anything', 'Không ai phải promote, trỏ lại hay khởi động lại thứ gì'),
        passed: facts.manual === 'none',
        ...(facts.manual === 'promote' ? { detail: L('a person promoted the replica and redeployed the worker', 'có người phải promote replica và triển khai lại worker') } : {}),
        ...(facts.manual === 'restart' ? { detail: L('the database recovered, the worker did not', 'cơ sở dữ liệu đã phục hồi, worker thì không') } : {}),
      },
      { id: 'durable', label: L('No acknowledged order is lost', 'Không mất đơn nào đã được xác nhận'), passed: lost === 0, ...(lost > 0 ? { detail: say('{n} orders gone', 'mất {n} đơn', { n: lost }) } : {}) },
      {
        id: 'exactly-once',
        label: L('Every in-flight order is written exactly once', 'Mỗi đơn đang dở dang được ghi đúng một lần'),
        passed: duplicates === 0 && dropped === 0,
        ...(duplicates > 0 ? { detail: say('{n} written twice', '{n} đơn bị ghi hai lần', { n: duplicates }) } : {}),
        ...(dropped > 0 ? { detail: say('{n} never written', '{n} đơn không được ghi', { n: dropped }) } : {}),
      },
      { id: 'settlement', label: say('The {s} s settlement statement completes', 'Câu lệnh quyết toán {s} giây chạy xong', { s: SETTLEMENT_SECONDS }), passed: facts.settlementKilled === false },
    ];
  },
};
