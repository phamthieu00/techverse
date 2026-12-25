import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { clock, recommend, simulate, TICK_S, upLimit, type RunInput, type RunResult, type Tick } from './hpa';
import { APP, NAMESPACE, podName, table, terminalPanel } from './kube';
import { CPU_REQUEST_M } from './story';

/**
 * One autoscaler, three days: it grows in time, it has no number to work with
 * because a sidecar carries no CPU request, and it follows every wave because
 * nobody asked it to wait. Every count comes from `hpa.ts`.
 */

export const HPA_NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Customers', 'Khách hàng'), position: { x: 0, y: 0 } },
  { id: 'pods', kind: 'service', label: L('Pods', 'Các pod'), caption: APP, position: { x: 230, y: 0 } },
  { id: 'metrics', kind: 'process', label: L('Metrics API', 'Metrics API'), caption: 'metrics-server', position: { x: 460, y: 90 } },
  { id: 'hpa', kind: 'process', label: L('Autoscaler', 'Autoscaler'), caption: L('looks every 15 s', 'nhìn mỗi 15 giây'), position: { x: 690, y: 0 } },
  { id: 'deploy', kind: 'process', label: L('Deployment', 'Deployment'), caption: 'spec.replicas', position: { x: 460, y: -90 } },
];
export const HPA_LINKS: TraceLink[] = [
  { id: 'users-pods', a: 'users', b: 'pods', label: 'HTTPS' },
  { id: 'pods-metrics', a: 'pods', b: 'metrics', label: L('CPU in use', 'CPU đang dùng'), logical: true },
  { id: 'metrics-hpa', a: 'metrics', b: 'hpa', logical: true },
  { id: 'hpa-deploy', a: 'hpa', b: 'deploy', label: L('sets replicas', 'đặt số replica'), logical: true },
  { id: 'deploy-pods', a: 'deploy', b: 'pods', label: L('creates, deletes', 'tạo, xoá'), logical: true },
];

const MS = 1000;
const TARGET = 60;
const MIN = 3;
const MAX = 20;
const NORMAL_M = 450;
const RUSH_M = 1800;

/** The controller's view, thinned out to at most `max` rows. */
export function ticksPanel(ticks: Tick[], max = 10): StatePanel {
  const every = Math.max(1, Math.ceil(ticks.length / max));
  const rows = ticks.filter((_, index) => index % every === 0 || index === ticks.length - 1);
  return {
    id: 'ticks',
    nodeId: 'hpa',
    title: L('What the autoscaler saw and wrote', 'Autoscaler thấy gì và ghi gì'),
    columns: [L('time', 'lúc'), L('ready', 'sẵn sàng'), L('starting', 'đang khởi động'), L('CPU of request', 'CPU so với request'), L('formula says', 'công thức nói'), 'replicas'],
    rows: rows.map((tick) => [clock(tick.second), String(tick.ready), String(tick.starting), `${Math.round(tick.utilization)}%`, String(tick.desired), String(tick.replicas)]),
  };
}

function start(id: string, title: LocalizedText) {
  return traceBuilder({ id: `cluster-hpa-${id}`, title, nodes: HPA_NODES, links: HPA_LINKS, lanes: ['users', 'pods', 'metrics', 'hpa', 'deploy'] });
}

const at = (result: RunResult, second: number): Tick => {
  const tick = result.ticks[second / TICK_S];
  if (!tick) throw new Error(`no tick at ${second}s`);
  return tick;
};

/** `kubectl get hpa`, in the column layout of current kubectl versions. */
export function getHpa(targets: string, min: number, max: number, replicas: number, name = APP): string[] {
  return table([
    ['NAME', 'REFERENCE', 'TARGETS', 'MINPODS', 'MAXPODS', 'REPLICAS', 'AGE'],
    [name, `Deployment/${name}`, targets, String(min), String(max), String(replicas), '41d'],
  ]);
}

const RUSH: RunInput = {
  workload: { requestM: CPU_REQUEST_M, limitM: 1000, startupS: 45 },
  hpa: { minReplicas: MIN, maxReplicas: MAX, target: TARGET, stabilizationS: 300 },
  load: (second) => (second < 60 ? NORMAL_M : RUSH_M),
  seconds: 300,
  startReplicas: MIN,
};

/** Four times the load: 3 pods, 7, then 12, and no second wave ordered by mistake. */
export function growsInTime(): Trace {
  const result = simulate(RUSH);
  const [calm, first, second, settled] = [at(result, 45), at(result, 60), at(result, 75), at(result, 135)];
  const t = start('grows', L('Four times the load', 'Tải tăng gấp bốn'));
  t.phase(L('Normal load', 'Tải bình thường'));
  t.hop('users', 'pods', { duration: 45 * MS, title: L(`${NORMAL_M}m of work for ${MIN} pods`, `${NORMAL_M}m công việc cho ${MIN} pod`), detail: L(`Each pod uses ${NORMAL_M / MIN}m. Its request is ${CPU_REQUEST_M}m, so utilization is ${Math.round(calm.utilization)}%, exactly the target.`, `Mỗi pod dùng ${NORMAL_M / MIN}m. Request của nó là ${CPU_REQUEST_M}m, nên utilization là ${Math.round(calm.utilization)}%, đúng bằng mục tiêu.`) });
  t.phase(L('The rush', 'Giờ cao điểm'));
  t.hop('users', 'pods', { duration: 5 * MS, title: L(`Now ${RUSH_M}m of work`, `Giờ là ${RUSH_M}m công việc`), detail: L('The pods may use more than they requested, up to their limit, as long as the node has spare CPU. That is what carries the first minute.', 'Pod được dùng nhiều hơn mức đã request, tới limit của nó, chừng nào node còn CPU rảnh. Chính điều đó gánh được phút đầu tiên.') });
  t.hop('pods', 'metrics', { duration: 5 * MS, title: L(`${Math.round(first.utilization)}% of the request`, `${Math.round(first.utilization)}% của request`), detail: L(`${RUSH_M}m ÷ ${first.ready} pods ÷ ${CPU_REQUEST_M}m. Percentages above 100 are normal: the request is a promise, not a ceiling.`, `${RUSH_M}m ÷ ${first.ready} pod ÷ ${CPU_REQUEST_M}m. Tỷ lệ trên 100 là bình thường: request là lời hứa, không phải trần.`) });
  t.hop('metrics', 'hpa', { duration: 5 * MS, title: L(`ceil(${first.ready} × ${Math.round(first.utilization)} ÷ ${TARGET}) = ${first.desired}`, `ceil(${first.ready} × ${Math.round(first.utilization)} ÷ ${TARGET}) = ${first.desired}`), detail: L('Current replicas, times current value, divided by target, rounded up.', 'Số replica hiện tại, nhân giá trị hiện tại, chia mục tiêu, làm tròn lên.') });
  t.hop('hpa', 'deploy', { duration: 1 * MS, title: L(`replicas: ${first.replicas}, not ${first.desired}`, `replicas: ${first.replicas}, chưa phải ${first.desired}`), detail: L(`The default policy allows the larger of 100% and 4 pods in 15 seconds. From ${MIN} that is ${upLimit(MIN)}.`, `Chính sách mặc định cho phép mức lớn hơn giữa 100% và 4 pod trong 15 giây. Từ ${MIN} thì được ${upLimit(MIN)}.`) });
  t.hop('deploy', 'pods', { duration: 14 * MS, title: L(`${first.replicas - first.ready} pods start`, `${first.replicas - first.ready} pod khởi động`), detail: L('Scheduling, image pull, application start, readiness probe: 45 seconds here. Until then they take no traffic.', 'Lập lịch, kéo image, khởi động ứng dụng, readiness probe: ở đây là 45 giây. Trước đó chúng không nhận traffic.') });
  t.hop('hpa', 'deploy', { duration: 45 * MS, title: L(`replicas: ${second.replicas}`, `replicas: ${second.replicas}`), detail: L(`Utilization still reads ${Math.round(second.utilization)}%, because only ${second.ready} pods work. The ${second.starting} starting ones are counted as if they used 0%, so the answer stays ${second.desired} and does not double again.`, `Utilization vẫn đọc ra ${Math.round(second.utilization)}%, vì chỉ ${second.ready} pod đang làm việc. ${second.starting} pod đang khởi động được tính như dùng 0%, nên kết quả vẫn là ${second.desired} chứ không nhân đôi lần nữa.`) });
  t.hop('pods', 'metrics', { duration: 60 * MS, status: 'success', title: L(`${settled.ready} pods at ${Math.round(settled.utilization)}%`, `${settled.ready} pod ở mức ${Math.round(settled.utilization)}%`), detail: L(`${settled.second - first.second} seconds after the rush began the new pods carry their share.`, `${settled.second - first.second} giây sau khi cao điểm bắt đầu, các pod mới đã gánh phần của mình.`), state: [ticksPanel(result.ticks)] });
  return t.build({ ok: result.lostShare === 0, code: 'scaled-in-time', summary: L(`From ${MIN} to ${settled.replicas} pods, and nothing was lost: the old pods had room up to their limit while the new ones started.`, `Từ ${MIN} lên ${settled.replicas} pod, không mất gì: các pod cũ còn chỗ tới limit trong lúc pod mới khởi động.`) }, { replicas: settled.replicas, lost: result.lostShare });
}

const PEAK_M = 4500;

/** A sidecar without a CPU request: no percentage exists, so nothing is ever scaled. */
export function neverScales(): Trace {
  const limit = RUSH.workload.limitM;
  const lost = (PEAK_M - MIN * limit) / PEAK_M;
  const pod = podName(`${APP}-7c9d8b6f54`, 'hpa-a');
  const reason = `missing request for cpu in container log-shipper of Pod ${pod}`;
  const t = start('unknown', L('The autoscaler without a number', 'Autoscaler không có con số'));
  t.phase(L('A harmless change', 'Một thay đổi vô hại'));
  t.local('deploy', { duration: 60 * MS, title: L('A sidecar joins the pod', 'Thêm một sidecar vào pod'), detail: L('`log-shipper` uses 5m of CPU and was added without `resources`. The rollout is green, all pods are Ready.', '`log-shipper` dùng 5m CPU và được thêm vào mà không có `resources`. Rollout xanh, mọi pod đều Ready.') });
  t.hop('pods', 'metrics', { duration: 15 * MS, title: L('Usage is reported as always', 'Mức dùng vẫn được báo như thường'), detail: L('`kubectl top pods` shows normal numbers. metrics-server is healthy.', '`kubectl top pods` hiện số bình thường. metrics-server khoẻ mạnh.') });
  t.hop('metrics', 'hpa', { duration: 15 * MS, status: 'error', title: L('Utilization cannot be computed', 'Không tính được utilization'), detail: L('Utilization is usage divided by the request of the whole pod. One container has no request, so there is no such number, and the autoscaler takes no action for this metric.', 'Utilization là mức dùng chia cho request của cả pod. Một container không có request nên không tồn tại con số đó, và autoscaler không làm gì với metric này.'), state: [terminalPanel('hpa', `kubectl get hpa -n ${NAMESPACE}`, getHpa(`cpu: <unknown>/${TARGET}%`, MIN, MAX, MIN))] });
  t.phase(L('Three weeks later', 'Ba tuần sau'));
  t.hop('users', 'pods', { duration: 60 * MS, title: L(`The sale begins: ${PEAK_M}m of work`, `Đợt sale bắt đầu: ${PEAK_M}m công việc`), detail: L(`With numbers the formula would ask for ${recommend(MIN, 0, limit, CPU_REQUEST_M, TARGET).desired} pods now.`, `Nếu có số liệu, lúc này công thức đã đòi ${recommend(MIN, 0, limit, CPU_REQUEST_M, TARGET).desired} pod.`) });
  t.local('hpa', { duration: 300 * MS, status: 'error', title: L('Five minutes, no action', 'Năm phút, không hành động'), detail: L('No crash and no alert. The only trace is a warning event that repeats.', 'Không crash, không cảnh báo. Dấu vết duy nhất là một event cảnh báo lặp đi lặp lại.'), state: [terminalPanel('hpa', `kubectl describe hpa ${APP}`, ['Events:', '  Type     Reason                   Message', `  Warning  FailedGetResourceMetric  failed to get cpu utilization: ${reason}`])] });
  t.hop('pods', 'users', { duration: 60 * MS, status: 'error', title: L(`${Math.round(lost * 100)}% of the work is refused`, `${Math.round(lost * 100)}% công việc bị từ chối`), detail: L(`${MIN} pods at their limit of ${limit}m do ${MIN * limit}m. The rest waits until it times out.`, `${MIN} pod chạm limit ${limit}m làm được ${MIN * limit}m. Phần còn lại chờ tới khi hết hạn.`) });
  return t.build({ ok: false, code: 'no-metric', summary: L('The HPA was broken for three weeks and nobody knew. Give every container a request, and alert when an HPA has no metric.', 'HPA đã hỏng ba tuần mà không ai biết. Hãy đặt request cho mọi container, và cảnh báo khi một HPA không có metric.') }, { replicas: MIN, lost });
}

const WAVE_S = 120;
const WAVES: Omit<RunInput, 'hpa'> = {
  workload: { requestM: CPU_REQUEST_M, limitM: CPU_REQUEST_M, startupS: 45 },
  load: (second) => (Math.floor(second / WAVE_S) % 2 === 0 ? RUSH_M : RUSH_M / 2),
  seconds: 8 * WAVE_S,
  startReplicas: 12,
};

/** Load in waves of two minutes: without a window the pods are always the ones the last wave needed. */
export function followsEveryWave(): Trace {
  const hpa = { minReplicas: MIN, maxReplicas: MAX, target: TARGET };
  const eager = simulate({ ...WAVES, hpa: { ...hpa, stabilizationS: 0 } });
  const patient = simulate({ ...WAVES, hpa: { ...hpa, stabilizationS: 300 } });
  const [dip, rise] = [at(eager, WAVE_S), at(eager, 2 * WAVE_S)];
  const wave = eager.ticks.filter((tick) => tick.second >= 2 * WAVE_S && tick.second < 3 * WAVE_S);
  const lostInWave = wave.reduce((sum, tick) => sum + tick.lostM, 0) / wave.reduce((sum, tick) => sum + tick.loadM, 0);
  const t = start('waves', L('Chasing every wave', 'Đuổi theo từng đợt sóng'));
  t.phase(L('First dip', 'Lần giảm đầu'));
  t.hop('users', 'pods', { duration: WAVE_S * MS, title: L('A marketing push every four minutes', 'Cứ bốn phút một đợt thông báo'), detail: L(`Two minutes with ${RUSH_M}m of work, two minutes with ${RUSH_M / 2}m. ${WAVES.startReplicas} pods are right for the high part. The nodes are busy, so a pod gets its request and no more.`, `Hai phút có ${RUSH_M}m công việc, hai phút có ${RUSH_M / 2}m. ${WAVES.startReplicas} pod là vừa cho phần cao. Các node đang bận nên mỗi pod chỉ được đúng request của nó.`) });
  t.hop('metrics', 'hpa', { duration: 15 * MS, title: L(`${Math.round(dip.utilization)}% of the request`, `${Math.round(dip.utilization)}% của request`), detail: L(`The formula says ${dip.desired}. Somebody set \`stabilizationWindowSeconds: 0\` for scaling down, to save money.`, `Công thức nói ${dip.desired}. Ai đó đã đặt \`stabilizationWindowSeconds: 0\` cho chiều giảm để tiết kiệm.`) });
  t.hop('hpa', 'deploy', { duration: 105 * MS, title: L(`replicas: ${dip.replicas}`, `replicas: ${dip.replicas}`), detail: L('Half the pods are deleted at the first quiet reading.', 'Một nửa số pod bị xoá ngay ở lần đọc yên ắng đầu tiên.') });
  t.phase(L('The next wave', 'Đợt sóng kế tiếp'));
  t.hop('users', 'pods', { duration: 15 * MS, status: 'error', title: L(`${RUSH_M}m again, for ${rise.ready} pods`, `Lại ${RUSH_M}m, cho ${rise.ready} pod`), detail: L(`They can do ${rise.ready * CPU_REQUEST_M}m. Pods that were deleted two minutes ago are needed now.`, `Chúng làm được ${rise.ready * CPU_REQUEST_M}m. Những pod vừa bị xoá hai phút trước giờ lại cần tới.`) });
  t.hop('hpa', 'deploy', { duration: 60 * MS, status: 'error', title: L('Up again, and late', 'Lại tăng, và trễ'), detail: L(`New pods need 45 seconds. ${Math.round(lostInWave * 100)}% of the work in this wave is lost, and two minutes later they are deleted again.`, `Pod mới cần 45 giây. ${Math.round(lostInWave * 100)}% công việc của đợt này bị mất, và hai phút sau chúng lại bị xoá.`), state: [ticksPanel(wave)] });
  t.phase(L('Sixteen minutes', 'Mười sáu phút'));
  t.local('hpa', { duration: 720 * MS, status: 'error', title: L(`${eager.reversals} changes of direction`, `${eager.reversals} lần đổi chiều`), detail: L('Each one costs image pulls, cold caches and new database connections.', 'Mỗi lần là thêm lượt kéo image, cache nguội và kết nối cơ sở dữ liệu mới.'), state: [ticksPanel(eager.ticks, 16)] });
  t.local('hpa', { duration: 1 * MS, status: 'info', title: L('The same waves with a window of 300 s', 'Cùng những đợt sóng với cửa sổ 300 giây'), detail: L(`It scales down only to the highest recommendation of the last five minutes: ${patient.reversals} changes of direction, ${Math.round(patient.lostShare * 100)}% lost, for ${Math.round(patient.coreMinutes)} requested core-minutes instead of ${Math.round(eager.coreMinutes)}.`, `Nó chỉ giảm xuống mức khuyến nghị cao nhất của năm phút gần nhất: ${patient.reversals} lần đổi chiều, mất ${Math.round(patient.lostShare * 100)}%, với ${Math.round(patient.coreMinutes)} phút-core được request thay vì ${Math.round(eager.coreMinutes)}.`) });
  return t.build({ ok: false, code: 'flapping', summary: L('An autoscaler that forgets the last wave is always one wave late. The default window of five minutes exists for this.', 'Autoscaler quên mất đợt sóng vừa rồi thì luôn trễ một đợt. Cửa sổ mặc định năm phút tồn tại vì lẽ đó.') }, { reversals: eager.reversals, patientReversals: patient.reversals, lost: eager.lostShare, patientLost: patient.lostShare });
}
