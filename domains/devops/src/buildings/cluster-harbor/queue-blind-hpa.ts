import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { clock, recommend, settle, TICK_S, TOLERANCE, type HpaSpec, type Past } from './hpa';
import { getHpa } from './hpa-scenarios';
import { NAMESPACE, podName, shell, table } from './kube';

/**
 * Challenge: a queue grows for half an hour while the autoscaler reports that
 * all is well. The workers wait for another service most of the time, so
 * their CPU says nothing about the backlog. The autoscaler is the one from
 * `hpa.ts`; only the thing it measures differs between the fixes.
 */

const WORKER = 'invoice-worker';
const QUEUE = 'invoices';
/** One message: 200 ms, of which 10.4 ms are CPU. The rest is waiting for the PDF service. */
const MESSAGE_MS = 200;
const CPU_MS = 10.4;
const PER_WORKER_S = 1000 / MESSAGE_MS;
const USED_M = CPU_MS * PER_WORKER_S;
const ARRIVALS_S = 40;
const STARTUP_S = 30;
const MINUTES_BEFORE = 30;
const MINUTES_AFTER = 45;
const BACKLOG_LIMIT = 2000;
const PER_POD_TARGET = 100;

interface World {
  requestM: number;
  hpa: HpaSpec;
  metric: 'cpu' | 'queue';
  replicas: number;
  /** Second at which each pod is ready. */
  pods: number[];
  backlog: number;
  second: number;
  history: Past[];
}

interface Row {
  second: number;
  backlog: number;
  replicas: number;
}

const freshWorld = (): World => ({
  requestM: 250,
  hpa: { minReplicas: 2, maxReplicas: 20, target: 70, stabilizationS: 300 },
  metric: 'cpu',
  replicas: 2,
  pods: [0, 0],
  backlog: 0,
  second: 0,
  history: [],
});

const readyPods = (world: World) => world.pods.filter((readyAt) => readyAt <= world.second).length;

/** ceil(messages ÷ target per pod), unless the average is within the tolerance. */
function fromQueue(backlog: number, replicas: number): number {
  const ratio = backlog / (PER_POD_TARGET * replicas);
  return Math.abs(ratio - 1) <= TOLERANCE ? replicas : Math.ceil(backlog / PER_POD_TARGET);
}

function rawDesired(world: World): number {
  const ready = readyPods(world);
  return world.metric === 'queue' ? fromQueue(world.backlog, world.replicas) : recommend(ready, world.replicas - ready, USED_M, world.requestM, world.hpa.target).desired;
}

/** Runs the workers and the autoscaler and returns one row per minute. */
function run(world: World, minutes: number): Row[] {
  const rows: Row[] = [];
  const end = world.second + minutes * 60;
  for (; world.second < end; world.second += TICK_S) {
    while (world.pods.length < world.replicas) world.pods.push(world.second + STARTUP_S);
    world.pods = [...world.pods].sort((a, b) => a - b).slice(0, world.replicas);
    if (world.second % 60 === 0) rows.push({ second: world.second, backlog: Math.round(world.backlog), replicas: world.replicas });
    world.backlog = Math.max(0, world.backlog + (ARRIVALS_S - readyPods(world) * PER_WORKER_S) * TICK_S);
    world.replicas = settle(world.replicas, rawDesired(world), world.second, world.hpa, world.history);
  }
  return rows;
}

const utilization = (world: World) => Math.round((USED_M / world.requestM) * 100);

const NODES: TraceNode[] = [
  { id: 'shop', kind: 'service', label: L('Shop', 'Cửa hàng'), caption: L(`${ARRIVALS_S} invoices a second`, `${ARRIVALS_S} hoá đơn mỗi giây`), position: { x: 0, y: 0 } },
  { id: 'queue', kind: 'queue', label: L('Queue', 'Hàng đợi'), caption: QUEUE, position: { x: 210, y: 0 } },
  { id: 'workers', kind: 'service', label: L('Workers', 'Worker'), caption: WORKER, position: { x: 430, y: 0 } },
  { id: 'pdf', kind: 'service', label: L('PDF service', 'Dịch vụ PDF'), position: { x: 660, y: 0 } },
  { id: 'hpa', kind: 'process', label: L('Autoscaler', 'Autoscaler'), position: { x: 430, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'shop-queue', a: 'shop', b: 'queue' },
  { id: 'queue-workers', a: 'queue', b: 'workers' },
  { id: 'workers-pdf', a: 'workers', b: 'pdf', label: 'HTTPS' },
  { id: 'hpa-workers', a: 'hpa', b: 'workers', label: 'replicas', logical: true },
  { id: 'queue-hpa', a: 'queue', b: 'hpa', label: L('messages', 'số message'), logical: true },
];

function rowsPanel(rows: Row[]): StatePanel {
  const every = Math.max(1, Math.ceil(rows.length / 9));
  return {
    id: 'backlog',
    nodeId: 'queue',
    title: L('Backlog and workers', 'Hàng tồn và số worker'),
    columns: [L('time', 'lúc'), L('messages waiting', 'message đang chờ'), L('workers', 'worker')],
    rows: rows.filter((_, index) => index % every === 0 || index === rows.length - 1).map((row) => [clock(row.second), String(row.backlog), String(row.replicas)]),
  };
}

function incident(id: string) {
  const world = freshWorld();
  const rows = run(world, MINUTES_BEFORE);
  const t = traceBuilder({ id: `cluster-queue-${id}`, title: L('The queue nobody scales for', 'Hàng đợi không ai scale theo'), nodes: NODES, links: LINKS, lanes: ['shop', 'queue', 'workers', 'pdf', 'hpa'] });
  t.phase(L('The evening run', 'Đợt chạy buổi tối'));
  t.hop('shop', 'queue', { duration: 60_000, title: L(`${ARRIVALS_S} messages a second arrive`, `${ARRIVALS_S} message đến mỗi giây`), detail: L('Every order of the day gets its invoice now.', 'Mọi đơn hàng trong ngày được xuất hoá đơn vào lúc này.') });
  t.hop('workers', 'pdf', { duration: MINUTES_BEFORE * 60_000, status: 'error', title: L(`${world.replicas} workers, ${MINUTES_BEFORE} minutes`, `${world.replicas} worker, ${MINUTES_BEFORE} phút`), detail: L('The backlog grows in a straight line and the number of workers does not change.', 'Hàng tồn tăng theo đường thẳng còn số worker không đổi.'), state: [rowsPanel(rows)] });
  return { world, t };
}

function finish(world: World, t: ReturnType<typeof traceBuilder>): Trace {
  const before = Math.round(world.backlog);
  const rows = run(world, MINUTES_AFTER);
  const after = Math.round(world.backlog);
  const most = Math.max(...rows.map((row) => row.replicas));
  const ok = after <= BACKLOG_LIMIT;
  t.hop('hpa', 'workers', { duration: MINUTES_AFTER * 60_000, status: ok ? 'success' : 'error', title: L(`${MINUTES_AFTER} minutes later: ${world.replicas} workers`, `${MINUTES_AFTER} phút sau: ${world.replicas} worker`), detail: L(`At most ${most} workers ran in this time.`, `Trong khoảng này có nhiều nhất ${most} worker chạy.`), state: [rowsPanel(rows)] });
  t.hop('queue', 'workers', { duration: 1000, status: ok ? 'success' : 'error', title: L(`${after} messages waiting`, `${after} message đang chờ`), detail: L(`It was ${before} at the start of these minutes.`, `Lúc bắt đầu khoảng này là ${before}.`) });
  return t.build(
    {
      ok,
      code: ok ? 'drained' : 'still-growing',
      summary: ok ? L(`The backlog went from ${before} to ${after} messages, and the autoscaler now follows it by itself.`, `Hàng tồn giảm từ ${before} xuống ${after} message, và giờ autoscaler tự bám theo nó.`) : L(`${after} messages wait for ${world.replicas} workers, and the number keeps growing.`, `${after} message đang chờ ${world.replicas} worker, và con số vẫn tăng.`),
    },
    { before, after, workers: world.replicas, most },
  );
}

// --- Diagnostics ------------------------------------------------------------------------------

const broken = () => incident('diag').world;
const workerPods = (world: World) => world.pods.map((_, index) => podName(`${WORKER}-6f7d9c5b84`, `worker-${index}`));

function describeHpa(world: World): string[] {
  const few = rawDesired(world) < world.hpa.minReplicas;
  return [
    `Reference:                                             Deployment/${WORKER}`,
    'Metrics:                                               ( current / target )',
    `  resource cpu on pods  (as a percentage of request):  ${utilization(world)}% (${Math.round(USED_M)}m) / ${world.hpa.target}%`,
    `Min replicas:                                          ${world.hpa.minReplicas}`,
    `Max replicas:                                          ${world.hpa.maxReplicas}`,
    `Deployment pods:                                       ${world.replicas} current / ${world.replicas} desired`,
    'Conditions:',
    ...table([
      ['  Type', 'Status', 'Reason', 'Message'],
      ['  ----', '------', '------', '-------'],
      ['  AbleToScale', 'True', 'ReadyForNewScale', 'recommended size matches current size'],
      ['  ScalingActive', 'True', 'ValidMetricFound', 'the HPA was able to successfully calculate a replica count from cpu resource utilization (percentage of request)'],
      few ? ['  ScalingLimited', 'True', 'TooFewReplicas', 'the desired replica count is less than the minimum replica count'] : ['  ScalingLimited', 'False', 'DesiredWithinRange', 'the desired count is within the acceptable range'],
    ], 2),
    'Events:           <none>',
  ];
}

// --- Fixes ------------------------------------------------------------------------------------

type Fix = 'lower-target' | 'raise-max' | 'halve-request' | 'scale-by-hand' | 'queue-metric';
const FIXES: readonly Fix[] = ['lower-target', 'raise-max', 'halve-request', 'scale-by-hand', 'queue-metric'];

function apply(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const { world, t } = incident(fix);
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  const local = (title: LocalizedText, detail: LocalizedText) => t.local('hpa', { duration: 1000, title, detail });
  switch (fix) {
    case 'lower-target':
      world.hpa.target = 20;
      local(same('averageUtilization: 20'), L(`${utilization(world)}% measured against a target of ${world.hpa.target}%.`, `Đo được ${utilization(world)}% so với mục tiêu ${world.hpa.target}%.`));
      return { trace: finish(world, t), feedback: L('21 ÷ 20 is 1.05, inside the tolerance of 10%, so the autoscaler stays put. Going lower makes it worse in the other direction: each worker uses 21% whether ten messages wait or fifty thousand, so with a target of 10% the pods climb to the maximum and never come back. No CPU target can follow a queue the CPU does not feel.', '21 ÷ 20 là 1,05, nằm trong tolerance 10%, nên autoscaler đứng yên. Hạ thấp nữa thì hỏng theo hướng ngược lại: mỗi worker dùng 21% dù có mười message hay năm mươi nghìn message đang chờ, nên với mục tiêu 10%, số pod leo tới mức tối đa và không bao giờ xuống. Không mục tiêu CPU nào bám được một hàng đợi mà CPU không cảm thấy.') };
    case 'raise-max':
      world.hpa.maxReplicas = 50;
      local(same('maxReplicas: 50'), L('The ceiling moves up.', 'Trần được nâng lên.'));
      return { trace: finish(world, t), feedback: L('The autoscaler was never near its ceiling of 20. It sits on the floor, and `ScalingLimited` said so: it would like even fewer pods than the minimum.', 'Autoscaler chưa bao giờ tới gần trần 20. Nó đang nằm ở sàn, và `ScalingLimited` đã nói vậy: nó còn muốn ít pod hơn cả mức tối thiểu.') };
    case 'halve-request':
      world.requestM = 125;
      local(same('requests.cpu: 125m'), L(`The same ${Math.round(USED_M)}m are now ${utilization(world)}% of the request.`, `Vẫn ${Math.round(USED_M)}m ấy giờ là ${utilization(world)}% của request.`));
      return { trace: finish(world, t), feedback: L('The percentage doubles and is still far below 70%. The smaller request is closer to what the worker uses, which is worth doing for the bill, but it cannot make CPU tell you about the queue.', 'Tỷ lệ tăng gấp đôi và vẫn thấp hơn 70% rất nhiều. Request nhỏ hơn sát với mức worker dùng thật, đáng làm để tiết kiệm, nhưng nó không thể khiến CPU kể cho bạn về hàng đợi.') };
    case 'scale-by-hand':
      world.replicas = 12;
      local(same(`kubectl scale deployment ${WORKER} --replicas=12`), L('Twelve workers are more than enough, on paper.', 'Mười hai worker là thừa đủ, trên giấy.'));
      return { trace: finish(world, t), feedback: L('`spec.replicas` has an owner. At its next looks the autoscaler sees low CPU and writes its own number over yours. In an emergency raise `minReplicas` instead, which it respects. That buys tonight, and tomorrow night the queue grows again.', '`spec.replicas` đã có chủ. Ở những lần nhìn kế tiếp, autoscaler thấy CPU thấp và ghi con số của nó đè lên số của bạn. Khi khẩn cấp hãy nâng `minReplicas`, thứ nó tôn trọng. Cách đó cứu được tối nay, còn tối mai hàng đợi lại dài ra.') };
    case 'queue-metric':
      world.metric = 'queue';
      world.history = [];
      t.hop('queue', 'hpa', { duration: 1000, title: L(`Target: ${PER_POD_TARGET} messages per worker`, `Mục tiêu: ${PER_POD_TARGET} message mỗi worker`), detail: L(`An adapter publishes the queue length as an external metric. ${Math.round(world.backlog)} ÷ ${PER_POD_TARGET} asks for far more than the maximum, so all ${world.hpa.maxReplicas} start.`, `Một adapter công bố độ dài hàng đợi thành external metric. ${Math.round(world.backlog)} ÷ ${PER_POD_TARGET} đòi nhiều hơn hẳn mức tối đa, nên cả ${world.hpa.maxReplicas} worker cùng khởi động.`) });
      return { trace: finish(world, t), feedback: L('Fixed. The autoscaler now measures the thing that hurts. It goes to the maximum while the backlog is large and settles at the number of workers that keeps up with the arrivals.', 'Đã sửa xong. Giờ autoscaler đo đúng thứ đang gây đau. Nó lên tối đa khi hàng tồn còn lớn, rồi dừng ở số worker vừa đủ theo kịp lượng đến.') };
  }
}

export const queueBlindHpa: ChallengeDefinition = {
  brief: L(
    `Customers write that their invoices are late. **${WORKER}** takes them from a queue, and an autoscaler with a range of 2 to 20 workers looks after it. The evening run began ${MINUTES_BEFORE} minutes ago, the queue has been growing ever since, and there are still two workers. Nothing has crashed and the autoscaler reports no error.`,
    `Khách hàng phản ánh hoá đơn tới trễ. **${WORKER}** lấy chúng từ một hàng đợi, và một autoscaler với khoảng từ 2 tới 20 worker trông coi nó. Đợt chạy buổi tối bắt đầu từ ${MINUTES_BEFORE} phút trước, hàng đợi dài ra từ lúc đó, mà vẫn chỉ có hai worker. Không có gì crash và autoscaler không báo lỗi nào.`,
  ),
  objective: L(`${MINUTES_AFTER} minutes after your change at most ${BACKLOG_LIMIT} messages wait, without anyone scaling by hand.`, `${MINUTES_AFTER} phút sau thay đổi của bạn, nhiều nhất ${BACKLOG_LIMIT} message đang chờ, mà không ai phải scale bằng tay.`),
  symptom: () => {
    const { world, t } = incident('symptom');
    return finish(world, t);
  },
  diagnostics: [
    { id: 'hpa', label: L('The autoscaler in one line', 'Autoscaler trong một dòng'), command: `kubectl get hpa ${WORKER}`, run: () => { const world = broken(); return shell(`kubectl get hpa ${WORKER} -n ${NAMESPACE}`, getHpa(`cpu: ${utilization(world)}%/${world.hpa.target}%`, world.hpa.minReplicas, world.hpa.maxReplicas, world.replicas, WORKER)); } },
    { id: 'describe', label: L('Its conditions', 'Các condition của nó'), command: `kubectl describe hpa ${WORKER}`, run: () => shell(`kubectl describe hpa ${WORKER} -n ${NAMESPACE}`, describeHpa(broken())) },
    { id: 'top', label: L('CPU of the workers', 'CPU của các worker'), command: `kubectl top pods -l app=${WORKER}`, run: () => shell(`kubectl top pods -n ${NAMESPACE} -l app=${WORKER}`, table([['NAME', 'CPU(cores)', 'MEMORY(bytes)'], ...workerPods(broken()).map((name) => [name, `${Math.round(USED_M)}m`, '96Mi'])])) },
    { id: 'queue', label: L('The queue', 'Hàng đợi'), command: 'rabbitmqctl list_queues name messages consumers', run: () => { const world = broken(); return shell('kubectl exec -n shop rabbitmq-0 -- rabbitmqctl -q list_queues name messages consumers', ['name\tmessages\tconsumers', `${QUEUE}\t${Math.round(world.backlog)}\t${readyPods(world)}`]); } },
    { id: 'logs', label: L('What one message costs', 'Một message tốn gì'), command: `kubectl logs deploy/${WORKER} --tail=3`, run: () => shell(`kubectl logs -n ${NAMESPACE} deploy/${WORKER} --tail=3`, [81224, 81226, 81228].map((id) => `level=info msg="invoice done" order=${id} total_ms=${MESSAGE_MS} cpu_ms=${CPU_MS} pdf_wait_ms=${(MESSAGE_MS - CPU_MS).toFixed(1)}`)) },
  ],
  fixes: [
    { id: 'raise-max', label: L('Raise maxReplicas from 20 to 50', 'Nâng maxReplicas từ 20 lên 50') },
    { id: 'lower-target', label: L('Lower the CPU target from 70% to 20%, just under what is measured', 'Hạ mục tiêu CPU từ 70% xuống 20%, ngay dưới mức đo được') },
    { id: 'queue-metric', label: L('Scale on the number of waiting messages per worker', 'Scale theo số message đang chờ trên mỗi worker') },
    { id: 'halve-request', label: L('Halve the CPU request so that the percentage doubles', 'Giảm nửa CPU request để tỷ lệ tăng gấp đôi') },
    { id: 'scale-by-hand', label: L('Run kubectl scale with 12 replicas', 'Chạy kubectl scale với 12 replica') },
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
    L('The autoscaler works. Put its formula next to the numbers it sees: how many workers does it believe are needed?', 'Autoscaler vẫn hoạt động. Hãy đặt công thức của nó cạnh những con số nó thấy: nó tin là cần bao nhiêu worker?'),
    L('Look at where a worker spends the time of one message. Would its CPU change if a million messages were waiting?', 'Hãy xem worker tiêu thời gian của một message vào đâu. CPU của nó có đổi không nếu có một triệu message đang chờ?'),
    L('The formula accepts any number that falls when pods are added. Which number in this system does that, and is the one the customers feel?', 'Công thức chấp nhận mọi con số giảm đi khi có thêm pod. Trong hệ thống này số nào như vậy, và là thứ khách hàng cảm nhận được?'),
  ],
  solution: L(
    `Each message takes ${MESSAGE_MS} ms and ${CPU_MS} ms of that are CPU. A worker that never rests uses ${Math.round(USED_M)}m, 21% of its request, so the formula says \`ceil(2 × 21 ÷ 70) = 1\` and the minimum of 2 applies. That is a correct answer to the wrong question. An autoscaler needs a metric that **rises with demand and falls when pods are added**. For a queue that is the backlog per worker: an \`External\` metric with an \`AverageValue\` target, provided by KEDA or by an adapter in front of Prometheus. Set \`maxReplicas\` from what the PDF service can take, because twenty workers call it ten times as often as two. And add an alert on the age of the oldest message: it would have caught this in five minutes, whatever the autoscaler thinks.`,
    `Mỗi message mất ${MESSAGE_MS} ms, trong đó CPU chỉ chiếm 10,4 ms. Một worker không nghỉ phút nào dùng ${Math.round(USED_M)}m, tức 21% request, nên công thức ra \`ceil(2 × 21 ÷ 70) = 1\` và mức tối thiểu 2 được áp dụng. Đó là câu trả lời đúng cho một câu hỏi sai. Autoscaler cần một metric **tăng theo nhu cầu và giảm khi thêm pod**. Với hàng đợi, đó là lượng tồn trên mỗi worker: một metric \`External\` với mục tiêu \`AverageValue\`, do KEDA hoặc một adapter đứng trước Prometheus cung cấp. Hãy đặt \`maxReplicas\` theo sức chịu của dịch vụ PDF, vì hai mươi worker gọi nó nhiều gấp mười lần hai worker. Và thêm cảnh báo theo tuổi của message cũ nhất: nó đã bắt được chuyện này trong năm phút, bất kể autoscaler nghĩ gì.`,
  ),
};
