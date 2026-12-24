import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  applyStatus,
  CLASS_MEMORY_8_GIB,
  clock,
  DB_ID,
  defaultMaxConnections,
  endpointOf,
  eventLines,
  fillPools,
  finish,
  INSTANCE_CLASS,
  modifyStatic,
  PARAMETER_GROUP,
  reboot,
  REPLICA_ID,
  RESERVED_SLOTS,
  reservoirStage,
  terminal,
  cliTime,
  type NodeId,
  type StaticParameter,
} from './reservoir';

/**
 * Challenge: `max_connections` was raised from 200 to 400 in the parameter
 * group four days before a sale. It is a static parameter, nobody rebooted the
 * instance, and Sunday's maintenance window came and went without applying it.
 * On Monday the deployment grows from 12 to 20 pods and the pools no longer fit.
 */

const PODS = { before: 12, after: 20 } as const;
const POOL = 15;

// Seconds on the scenario clock: Thursday 24 December 15:10, Monday 28 December 08:00 and 08:20
const CHANGED = 313_800;
const SCALED = 633_600;
const NOW = 634_800;
const DAY = 86_400;
const REBOOT_SECONDS = 40;

const WINDOW = 'sun:02:00-sun:02:30';
const REFUSED = 'FATAL: remaining connection slots are reserved for roles with privileges of the "rds_reserved" role';

const SUFFIXES = ['2xk9d', '4hq7m', '5tzrw', '6bnp8', '7vlc4', '8gjxs', '9mwf2', 'b6rkt', 'c4zqn', 'd9hvp', 'f7t2x', 'gkm5l', 'h8wds', 'jq4rb', 'k2pzn', 'l6xvc', 'mz9t7', 'n5fgh', 'p8bqw', 'r3kjd'];
const podName = (index: number) => `orders-app-7c9d8b6f4-${SUFFIXES[index] ?? index}`;
const podIp = (index: number) => `10.0.11.${41 + index}`;

export type FixId = 'immediate' | 'bigger-pool' | 'maintenance-window' | 'read-replica' | 'reboot';

interface Model {
  parameter: StaticParameter;
  pool: number;
  error?: string;
  granted: number[];
  refused: number;
}

/** The instance as it is on Monday morning: 400 saved, 200 running. */
const broken: StaticParameter = modifyStatic({ saved: 200, running: 200 }, 400, 'pending-reboot').parameter;

function model(fix?: FixId): Model {
  const pool = fix === 'bigger-pool' ? 25 : POOL;
  const immediate = fix === 'immediate' ? modifyStatic(broken, broken.saved, 'immediate') : undefined;
  const parameter = fix === 'reboot' ? reboot(broken) : (immediate?.parameter ?? broken);
  return { parameter, pool, ...(immediate?.error ? { error: immediate.error } : {}), ...fillPools(PODS.after, pool, parameter.running) };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

const parameterCommand = (method: string) => `aws rds modify-db-parameter-group --db-parameter-group-name ${PARAMETER_GROUP} --parameters ParameterName=max_connections,ParameterValue=${broken.saved},ApplyMethod=${method}`;
const statusCommand = `aws rds describe-db-instances --db-instance-identifier ${DB_ID} --query 'DBInstances[0].DBParameterGroups[0].ParameterApplyStatus' --output text`;
const showCommand = `psql -h ${endpointOf(DB_ID)} -Atc 'SHOW max_connections'`;

function run(fix?: FixId): Trace {
  const m = model(fix);
  const nodes: NodeId[] = ['app', 'app-new', 'primary', 'rds'];
  if (fix) nodes.push('operator');
  if (fix === 'read-replica') nodes.push('replica');
  const stage = reservoirStage({
    id: fix ? `cloud-rds-pending-reboot-${fix}` : 'cloud-rds-pending-reboot',
    title: L('Twenty pools and one parameter', 'Hai mươi pool và một tham số'),
    nodes,
    labels: { app: say('Pods 1 to {n}', 'Pod 1 tới {n}', { n: PODS.before }), 'app-new': say('Pods {a} to {b}', 'Pod {a} tới {b}', { a: PODS.before + 1, b: PODS.after }), primary: L('Primary', 'Primary') },
    captions: { app: `orders-app · pool ${m.pool}`, 'app-new': `orders-app · pool ${m.pool}`, primary: `${DB_ID} · ${INSTANCE_CLASS}` },
  });

  if (fix) stage.t.phase(L('The change', 'Thay đổi'));
  const status = () => terminal('apply-status', 'rds', statusCommand, [applyStatus(m.parameter)]);
  switch (fix) {
    case 'immediate':
      stage.hop('operator', 'rds', { status: 'error', title: same('ModifyDBParameterGroup'), detail: L('The API validates the apply method against the parameter\'s type. `max_connections` sizes shared memory, which PostgreSQL allocates only at start.', 'API đối chiếu apply method với loại tham số. `max_connections` quyết định kích cỡ shared memory, thứ PostgreSQL chỉ cấp phát lúc khởi động.'), state: [terminal('modify', 'rds', parameterCommand('immediate'), [m.error ?? ''])] });
      break;
    case 'bigger-pool':
      stage.hop('operator', 'app', { title: same(`maximumPoolSize: ${m.pool}`), detail: say('The rollout asks for {n} connections instead of {old}.', 'Đợt triển khai này đòi {n} kết nối thay vì {old}.', { n: PODS.after * m.pool, old: PODS.after * POOL }) });
      break;
    case 'maintenance-window':
      stage.local('rds', { wait: 1000, status: 'error', title: L('Sunday 3 January, 02:00', 'Chủ nhật 3/1, 02:00'), detail: L('The window opens and closes. RDS uses it for changes you queued on the instance and for required patches; a static parameter waiting for a reboot is neither, and RDS does not reboot for it.', 'Window mở ra rồi đóng lại. RDS dùng nó cho các thay đổi bạn đã xếp hàng trên instance và các bản vá bắt buộc; một tham số static đang chờ reboot không thuộc loại nào, và RDS không reboot vì nó.'), state: [status()] });
      break;
    case 'read-replica':
      stage.hop('operator', 'rds', { title: same('CreateDBInstanceReadReplica'), detail: L('The replica gets the source\'s parameter group.', 'Replica nhận parameter group của instance nguồn.') });
      stage.hop('rds', 'replica', { duration: 900_000, title: say('`{id}` boots', '`{id}` khởi động', { id: REPLICA_ID }), detail: say('It starts for the first time, so it reads the group and runs with {n}. The primary has not restarted and still runs with {old}.', 'Nó khởi động lần đầu nên đọc parameter group và chạy với {n}. Primary chưa khởi động lại và vẫn chạy với {old}.', { n: m.parameter.saved, old: m.parameter.running }) });
      break;
    case 'reboot':
      stage.hop('operator', 'rds', { title: same('RebootDBInstance'), detail: L('A plain reboot, without `--force-failover`.', 'Một lần reboot thường, không có `--force-failover`.'), state: [terminal('reboot', 'rds', `aws rds reboot-db-instance --db-instance-identifier ${DB_ID} --query 'DBInstance.DBInstanceStatus' --output text`, ['rebooting'])] });
      stage.hop('rds', 'primary', { duration: REBOOT_SECONDS * 1000, title: L('PostgreSQL restarts', 'PostgreSQL khởi động lại'), detail: say('For about {s} s every connection is refused. On the way up the engine reads the parameter group again.', 'Trong khoảng {s} giây, mọi kết nối đều bị từ chối. Khi khởi động, engine đọc lại parameter group.', { s: REBOOT_SECONDS }), state: [terminal('reboot-events', 'rds', `aws rds describe-events --source-type db-instance --source-identifier ${DB_ID} --duration 10 --query 'Events[].[Date,Message]' --output text`, eventLines([{ at: NOW + 12, message: 'DB instance shutdown.' }, { at: NOW + REBOOT_SECONDS, message: 'DB instance restarted.' }]))] });
      stage.hop('rds', 'operator', { status: 'success', title: same(applyStatus(m.parameter)), detail: L('The group and the running engine agree again.', 'Parameter group và engine đang chạy lại khớp nhau.'), state: [status()] });
      break;
    case undefined:
      break;
  }

  stage.t.phase(L('Pools fill up', 'Các pool lấp đầy'));
  const older = sum(m.granted.slice(0, PODS.before));
  const newer = sum(m.granted.slice(PODS.before));
  const group = (from: 'app' | 'app-new', got: number, wanted: number) => {
    const missing = wanted - got;
    stage.hop(from, 'primary', {
      status: missing > 0 ? 'error' : 'success',
      title: say('{got} of {wanted} connections', '{got} trên {wanted} kết nối', { got, wanted }),
      detail:
        missing > 0
          ? say('{n} attempts end in `{message}`. Requests that wait for a pooled connection time out after 30 s.', '{n} lần thử kết thúc với `{message}`. Các yêu cầu chờ kết nối từ pool bị timeout sau 30 giây.', { n: missing, message: REFUSED })
          : L('Every pool is full and idle connections stay open, ready for the next request.', 'Pool nào cũng đầy, và các kết nối rảnh vẫn mở, sẵn sàng cho yêu cầu tiếp theo.'),
    });
  };
  group('app', older, PODS.before * m.pool);
  group('app-new', newer, (PODS.after - PODS.before) * m.pool);
  stage.local('primary', {
    status: m.refused > 0 ? 'error' : 'success',
    title: same(`max_connections = ${m.parameter.running}`),
    detail: say('The running engine has {max} slots and keeps {r} of them back for administrators and RDS itself, so ordinary roles can use {free}. The pods ask for {wanted}.', 'Engine đang chạy có {max} slot và giữ lại {r} slot cho quản trị viên và chính RDS, nên các role thường dùng được {free}. Các pod đòi {wanted}.', { max: m.parameter.running, r: RESERVED_SLOTS, free: m.parameter.running - RESERVED_SLOTS, wanted: PODS.after * m.pool }),
    state: [terminal('show', 'primary', showCommand, [String(m.parameter.running)])],
  });
  stage.t.phase(undefined);
  const ok = m.refused === 0;
  return finish(
    stage,
    {
      ok,
      code: ok ? 'pools-full' : 'slots-exhausted',
      summary: ok
        ? say('All {n} pods hold their full pools: {used} connections out of {max}.', 'Cả {n} pod đều có pool đầy đủ: {used} kết nối trên {max}.', { n: PODS.after, used: sum(m.granted), max: m.parameter.running })
        : say('{refused} of {wanted} connections are refused, and checkout fails on the pods that are missing them.', '{refused} trên {wanted} kết nối bị từ chối, và việc thanh toán thất bại trên những pod thiếu kết nối.', { refused: m.refused, wanted: PODS.after * m.pool }),
    },
    { saved: m.parameter.saved, running: m.parameter.running, refused: m.refused, rejected: m.error !== undefined },
  );
}

// --- Diagnostics -------------------------------------------------------------------------------

function parametersOutput(): string {
  const m = model();
  return ['[', '    {', '        "Name": "max_connections",', `        "Value": "${m.parameter.saved}",`, '        "ApplyType": "static",', '        "ApplyMethod": "pending-reboot"', '    }', ']'].join('\n');
}

function instanceOutput(): string {
  const m = model();
  return [
    '{',
    '    "Status": "available",',
    `    "Class": "${INSTANCE_CLASS}",`,
    `    "MaintenanceWindow": "${WINDOW}",`,
    '    "PendingModifiedValues": {},',
    '    "ParameterGroups": [',
    '        {',
    `            "DBParameterGroupName": "${PARAMETER_GROUP}",`,
    `            "ParameterApplyStatus": "${applyStatus(m.parameter)}"`,
    '        }',
    '    ]',
    '}',
  ].join('\n');
}

/** Four days of events: the parameter change and the nightly backups, and no restart among them. */
function eventsOutput(): string {
  const change = `${cliTime(CHANGED)}\t${PARAMETER_GROUP}\tUpdated parameter max_connections to ${broken.saved} with apply method pending-reboot.`;
  const backups = [4, 5, 6, 7].flatMap((day) => [`${cliTime(day * DAY + 4210)}\t${DB_ID}\tBacking up DB instance.`, `${cliTime(day * DAY + 4391)}\t${DB_ID}\tFinished DB instance backup.`]);
  return [change, ...backups].join('\n');
}

function connectionsOutput(): string {
  const before = sum(fillPools(PODS.before, POOL, broken.running).granted);
  const now = sum(model().granted);
  return [SCALED - 600, SCALED - 300, SCALED, SCALED + 300, SCALED + 600].map((at) => `${cliTime(at)}\t${(at < SCALED ? before : now).toFixed(1)}`).join('\n');
}

function activityOutput(): string {
  const rows = model()
    .granted.map((count, index) => ({ ip: podIp(index), count }))
    .filter((row) => row.count > 0);
  return [' client_addr | count', '-------------+-------', ...rows.map((row) => ` ${row.ip.padEnd(11)} | ${String(row.count).padStart(5)}`), `(${rows.length} rows)`].join('\n');
}

/** Each pool tries every connection it is missing once a minute. */
function logsOutput(): string {
  return model()
    .granted.map((count, index) => ({ pod: podName(index), missing: POOL - count }))
    .filter((row) => row.missing > 0)
    .map((row) => `${String(row.missing).padStart(7)} [pod/${row.pod}/app] ${REFUSED}`)
    .join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  immediate: L(
    'RDS refuses the call: `cannot use immediate apply method for static parameter`. Only **dynamic** parameters, such as `log_min_duration_statement`, can be applied to a running engine. The value 400 was already saved, so there was nothing to change in the group anyway; the engine has to start again to read it.',
    'RDS từ chối lời gọi: `cannot use immediate apply method for static parameter`. Chỉ tham số **dynamic**, ví dụ `log_min_duration_statement`, mới áp dụng được lên engine đang chạy. Giá trị 400 vốn đã được lưu, nên cũng chẳng có gì phải đổi trong parameter group; engine cần khởi động lại để đọc nó.',
  ),
  'bigger-pool': L(
    'Worse: 20 pods now ask for 500 connections and the engine still has 191 to give, so 309 are refused instead of 109. The first eight pods to start take everything. A pool does not create capacity, it only decides who holds it.',
    'Tệ hơn: 20 pod giờ đòi 500 kết nối trong khi engine vẫn chỉ có 191 để cấp, nên 309 kết nối bị từ chối thay vì 109. Tám pod khởi động đầu tiên lấy hết. Pool không tạo ra năng lực, nó chỉ quyết định ai đang giữ.',
  ),
  'maintenance-window': L(
    'Nothing happens on Sunday, and nothing happened last Sunday either: the change was saved on Thursday 24 December, the window passed on the 27th, and the status is still `pending-reboot`. AWS documents that this status does not lead to an automatic reboot in the maintenance window. The shop also stays broken for six days.',
    'Chủ nhật không có gì xảy ra, và Chủ nhật vừa rồi cũng vậy: thay đổi được lưu hôm thứ Năm 24/12, window trôi qua hôm 27/12, và trạng thái vẫn là `pending-reboot`. AWS ghi rõ trạng thái này không dẫn tới reboot tự động trong maintenance window. Cửa hàng còn bị hỏng thêm sáu ngày.',
  ),
  'read-replica': L(
    'The replica starts fresh and runs with 400, which proves the parameter group is right, but the pods still connect to the primary and checkout is all writes. The primary keeps refusing 109 connections. A replica adds read capacity, not write connections.',
    'Replica khởi động mới tinh và chạy với 400, chứng tỏ parameter group đúng, nhưng các pod vẫn kết nối tới primary và việc thanh toán toàn là lệnh ghi. Primary vẫn từ chối 109 kết nối. Replica thêm năng lực đọc, không thêm kết nối để ghi.',
  ),
  reboot: L(
    'After about 40 s of refused connections the engine comes back with `max_connections = 400`, the status changes to `in-sync`, and all 300 connections fit. Next time, reboot in a quiet hour right after changing a static parameter, and verify with `SHOW` on the database rather than with the parameter group.',
    'Sau khoảng 40 giây từ chối kết nối, engine quay lại với `max_connections = 400`, trạng thái chuyển thành `in-sync`, và cả 300 kết nối đều vừa. Lần sau, hãy reboot vào giờ vắng ngay sau khi đổi một tham số static, và kiểm chứng bằng `SHOW` trên cơ sở dữ liệu chứ không phải bằng parameter group.',
  ),
};

export const pendingRebootChallenge: ChallengeDefinition = {
  brief: L(
    `The winter sale opened on Monday 28 December at 08:00. The team had prepared: on Thursday they raised \`max_connections\` from 200 to 400 in the parameter group \`${PARAMETER_GROUP}\` of the RDS for PostgreSQL instance \`${DB_ID}\` (${INSTANCE_CLASS}, 8 GiB), checked that the group showed 400, and closed the ticket. This morning they scaled \`orders-app\` from ${PODS.before} to ${PODS.after} pods, each with a pool of ${POOL} connections. That makes 300 connections, well under 400. Yet since 08:00 the new pods log connection errors and about a third of checkouts fail, while CPU and memory on the instance are low.`,
    `Đợt giảm giá mùa đông mở lúc 08:00 thứ Hai 28/12. Đội đã chuẩn bị: hôm thứ Năm, họ nâng \`max_connections\` từ 200 lên 400 trong parameter group \`${PARAMETER_GROUP}\` của instance RDS for PostgreSQL \`${DB_ID}\` (${INSTANCE_CLASS}, 8 GiB), kiểm tra thấy group ghi 400, rồi đóng ticket. Sáng nay họ tăng \`orders-app\` từ ${PODS.before} lên ${PODS.after} pod, mỗi pod có pool ${POOL} kết nối. Tổng cộng là 300 kết nối, còn thấp hơn 400 nhiều. Vậy mà từ 08:00, các pod mới ghi log lỗi kết nối và khoảng một phần ba lượt thanh toán thất bại, trong khi CPU và bộ nhớ của instance đều thấp.`,
  ),
  objective: L(
    `All ${PODS.after} pods hold their full pool of ${POOL} connections and none is refused. The shop can afford a minute of errors now, but not another day like this.`,
    `Cả ${PODS.after} pod có đủ pool ${POOL} kết nối và không kết nối nào bị từ chối. Cửa hàng chịu được một phút lỗi ngay bây giờ, nhưng không chịu được thêm một ngày như thế này.`,
  ),
  symptom: () => run(),
  diagnostics: [
    { id: 'logs', label: L('Connection errors per pod, last minute', 'Lỗi kết nối theo từng pod, một phút gần nhất'), command: 'kubectl logs -l app=orders-app --prefix --since=1m --tail=-1 --max-log-requests=20 | grep FATAL | sort | uniq -c', run: logsOutput },
    { id: 'parameters', label: L('Parameters changed in the parameter group', 'Các tham số đã đổi trong parameter group'), command: `aws rds describe-db-parameters --db-parameter-group-name ${PARAMETER_GROUP} --source user --query 'Parameters[].{Name: ParameterName, Value: ParameterValue, ApplyType: ApplyType, ApplyMethod: ApplyMethod}'`, run: parametersOutput },
    { id: 'show', label: L('What the running engine uses', 'Giá trị engine đang chạy dùng'), command: showCommand, run: () => String(model().parameter.running) },
    { id: 'instance', label: L('The instance\'s status and parameter group', 'Trạng thái và parameter group của instance'), command: `aws rds describe-db-instances --db-instance-identifier ${DB_ID} --query 'DBInstances[0].{Status: DBInstanceStatus, Class: DBInstanceClass, MaintenanceWindow: PreferredMaintenanceWindow, PendingModifiedValues: PendingModifiedValues, ParameterGroups: DBParameterGroups}'`, run: instanceOutput },
    { id: 'events', label: L('RDS events of the last four days', 'Sự kiện RDS trong bốn ngày gần nhất'), command: "aws rds describe-events --duration 5760 --query 'Events[].[Date,SourceIdentifier,Message]' --output text", run: eventsOutput },
    { id: 'connections', label: L('DatabaseConnections around the scale-out', 'DatabaseConnections quanh lúc tăng số pod'), command: `aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name DatabaseConnections --dimensions Name=DBInstanceIdentifier,Value=${DB_ID} --start-time ${clock(SCALED - 600)} --end-time ${clock(SCALED + 900)} --period 300 --statistics Maximum --query 'sort_by(Datapoints, &Timestamp)[].[Timestamp,Maximum]' --output text`, run: connectionsOutput },
    { id: 'activity', label: L('Who holds the connections', 'Ai đang giữ kết nối'), command: `psql -h ${endpointOf(DB_ID)} -c "SELECT client_addr, count(*) FROM pg_stat_activity WHERE usename = 'orders_app' GROUP BY 1 ORDER BY 1"`, run: activityOutput },
  ],
  fixes: [
    { id: 'immediate', label: L('Save `max_connections=400` again, this time with `ApplyMethod=immediate`', 'Lưu lại `max_connections=400`, lần này với `ApplyMethod=immediate`') },
    { id: 'bigger-pool', label: L('Raise `maximumPoolSize` from 15 to 25 so that pods stop waiting for connections', 'Tăng `maximumPoolSize` từ 15 lên 25 để pod khỏi phải chờ kết nối') },
    { id: 'maintenance-window', label: say('Wait for the next maintenance window (`{w}`) to apply the change', 'Chờ maintenance window tiếp theo (`{w}`) áp dụng thay đổi', { w: WINDOW }) },
    { id: 'read-replica', label: L('Create a read replica to take load off the instance', 'Tạo một read replica để giảm tải cho instance') },
    { id: 'reboot', label: say('Run `aws rds reboot-db-instance --db-instance-identifier {id}`', 'Chạy `aws rds reboot-db-instance --db-instance-identifier {id}`', { id: DB_ID }) },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The connection count stops at a round-looking ceiling. Work out which limit it corresponds to, and whether that is the limit you were told about.', 'Số kết nối dừng ở một mức trần. Hãy tính xem nó ứng với giới hạn nào, và đó có phải giới hạn mà người ta nói với bạn không.'),
    L('A parameter group is a file on a shelf. Compare what the group says with what the running engine says.', 'Parameter group giống như một tập tin nằm trên kệ. Hãy so sánh điều group ghi với điều engine đang chạy nói.'),
    L('`max_connections` has the apply type `static`. Look for the last time this instance restarted.', '`max_connections` có apply type là `static`. Hãy tìm lần gần nhất instance này khởi động lại.'),
  ],
  solution: say(
    '`max_connections` is a **static** parameter: PostgreSQL reads it once, at start, because it sizes shared memory. Changing it in the parameter group saves the value and marks the instance `pending-reboot`; the engine kept running with 200. With {r} slots reserved, ordinary roles can use 191, so 12 pods (180 connections) fitted and 20 pods (300) do not. Three places could have shown it: `SHOW max_connections`, `ParameterApplyStatus`, and the event log, which has a parameter change and no restart after it. `PendingModifiedValues` stays empty, because it lists changes to the instance, not to its parameter group, and the maintenance window does not reboot for a pending parameter. A reboot applies the value. Before raising it further, look at memory: each connection is a process, and the RDS default for this class would be about {d}. If the number of pods keeps growing, put RDS Proxy or PgBouncer in between instead, so that many client connections share few database connections.',
    '`max_connections` là tham số **static**: PostgreSQL đọc nó một lần lúc khởi động, vì nó quyết định kích cỡ shared memory. Đổi nó trong parameter group chỉ lưu giá trị và đánh dấu instance là `pending-reboot`; engine vẫn chạy với 200. Với {r} slot được giữ lại, các role thường dùng được 191, nên 12 pod (180 kết nối) thì vừa còn 20 pod (300) thì không. Có ba nơi cho thấy điều này: `SHOW max_connections`, `ParameterApplyStatus`, và nhật ký sự kiện, nơi có một lần đổi tham số mà sau đó không có lần khởi động lại nào. `PendingModifiedValues` vẫn trống, vì nó liệt kê thay đổi trên instance chứ không phải trên parameter group, và maintenance window không reboot vì một tham số đang chờ. Một lần reboot sẽ áp dụng giá trị. Trước khi nâng cao hơn nữa, hãy xem bộ nhớ: mỗi kết nối là một process, và mặc định của RDS cho class này vào khoảng {d}. Nếu số pod còn tăng, hãy đặt RDS Proxy hoặc PgBouncer ở giữa, để nhiều kết nối từ client dùng chung ít kết nối tới cơ sở dữ liệu.',
    { r: RESERVED_SLOTS, d: defaultMaxConnections(CLASS_MEMORY_8_GIB) },
  ),
};
