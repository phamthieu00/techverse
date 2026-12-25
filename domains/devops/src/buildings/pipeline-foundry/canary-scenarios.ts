import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { HUMAN_NOTICES_MIN, MAX_DIFFERENCE, percent, RELEASES, runRelease, TRAFFIC_PER_MIN, type Minute, type Plan, type Release, type RolloutResult } from './canary';

/**
 * The same broken release three ways: a plain rolling update, a canary whose
 * analysis catches it, and a canary that hurries past a slow leak. Weights,
 * error counts and verdicts come from `canary.ts`.
 */

export const ROLLOUT_NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Customers', 'Khách hàng'), caption: L(`${TRAFFIC_PER_MIN} requests a minute`, `${TRAFFIC_PER_MIN} request mỗi phút`), position: { x: 0, y: 0 } },
  { id: 'router', kind: 'loadbalancer', label: L('Traffic split', 'Bộ chia traffic'), caption: 'checkout-api', position: { x: 220, y: 0 } },
  { id: 'stable', kind: 'service', label: L('Stable', 'Bản ổn định'), caption: '2.7.4', position: { x: 450, y: -90 } },
  { id: 'canary', kind: 'service', label: L('New version', 'Bản mới'), caption: L('the canary', 'canary'), position: { x: 450, y: 90 } },
  { id: 'analysis', kind: 'process', label: L('Rollout controller', 'Rollout controller'), caption: L('measures every minute', 'đo mỗi phút'), position: { x: 680, y: 0 } },
];
export const ROLLOUT_LINKS: TraceLink[] = [
  { id: 'users-router', a: 'users', b: 'router', label: 'HTTPS' },
  { id: 'router-stable', a: 'router', b: 'stable' },
  { id: 'router-canary', a: 'router', b: 'canary' },
  { id: 'canary-analysis', a: 'canary', b: 'analysis', label: L('metrics', 'metric'), logical: true },
  { id: 'analysis-router', a: 'analysis', b: 'router', label: L('sets the weight', 'đặt tỷ lệ'), logical: true },
];

/** One row per minute, thinned out to at most `max` rows, always with the last one. */
export function minutesPanel(minutes: Minute[], max = 10): StatePanel {
  const every = Math.max(1, Math.ceil(minutes.length / max));
  const rows = minutes.filter((_, index) => index % every === 0 || index === minutes.length - 1);
  return {
    id: 'minutes',
    nodeId: 'analysis',
    title: L('What the controller saw', 'Những gì controller thấy'),
    columns: [L('minute', 'phút'), L('new version', 'bản mới'), L('its requests', 'request của nó'), L('its errors', 'lỗi của nó'), L('measured', 'giá trị đo'), L('verdict', 'kết luận')],
    rows: rows.map((row) => [String(row.minute), `${row.weight}%`, String(row.canaryRequests), String(row.canaryErrors), row.value === undefined ? '-' : percent(row.value), row.failed === undefined ? '-' : row.failed ? L('fail', 'trượt') : L('ok', 'đạt')]),
  };
}

const MIN = 60_000;

function start(id: string, title: LocalizedText, release: Release) {
  const nodes = ROLLOUT_NODES.map((node) => (node.id === 'canary' ? { ...node, caption: release.version } : node));
  return traceBuilder({ id: `pipeline-rollout-${id}`, title, nodes, links: ROLLOUT_LINKS, lanes: ['users', 'router', 'stable', 'canary', 'analysis'] });
}

const sum = (minutes: Minute[], key: 'canaryRequests' | 'canaryErrors') => minutes.reduce((total, row) => total + row[key], 0);

/** Kubernetes replaces a quarter of the pods each minute; only readiness is checked. */
export function rollingUpdate(): Trace {
  const release = RELEASES.crash;
  const plan: Plan = { weights: [25, 50, 75], stepMinutes: 1, metric: 'none', failureLimit: 0 };
  const result = runRelease(plan, release);
  const t = start('rolling', L('A rolling update of a bad version', 'Rolling update một phiên bản lỗi'), release);
  t.phase(L('Rolling update', 'Rolling update'));
  t.local('canary', { duration: 20_000, title: L('The first new pod is Ready', 'Pod mới đầu tiên đã Ready'), detail: L('`GET /health` answers 200. The bug is in the refund path, which a readiness probe never calls.', '`GET /health` trả về 200. Lỗi nằm ở luồng hoàn tiền, nơi readiness probe không bao giờ gọi tới.') });
  result.minutes.forEach((row) => {
    t.hop('router', 'canary', { duration: MIN, status: 'error', title: L(`${row.weight}% of the pods are new`, `${row.weight}% số pod là bản mới`), detail: L(`Traffic follows the number of pods. ${row.canaryErrors} of ${row.canaryRequests} requests fail in this minute, and the Deployment controller does not look at that number.`, `Traffic đi theo số lượng pod. ${row.canaryErrors} trên ${row.canaryRequests} request lỗi trong phút này, và Deployment controller không nhìn vào con số đó.`) });
  });
  t.local('canary', { duration: MIN, status: 'error', title: L('Rollout complete', 'Rollout hoàn tất'), detail: L('All pods are Ready, `kubectl rollout status` reports success and the pipeline is green.', 'Mọi pod đều Ready, `kubectl rollout status` báo thành công và pipeline xanh.'), state: [minutesPanel(result.minutes)] });
  t.hop('router', 'users', { duration: HUMAN_NOTICES_MIN * MIN, status: 'error', title: L(`${HUMAN_NOTICES_MIN} minutes until somebody notices`, `${HUMAN_NOTICES_MIN} phút tới khi có người nhận ra`), detail: L('A person reads an alert, finds the release and types `kubectl rollout undo`.', 'Một người đọc cảnh báo, lần ra bản phát hành và gõ `kubectl rollout undo`.') });
  return t.build({ ok: false, code: 'noticed-late', summary: L(`About ${result.hurt} requests failed. Ready means "can take traffic", it does not mean "works".`, `Khoảng ${result.hurt} request bị lỗi. Ready nghĩa là "nhận được traffic", không có nghĩa là "chạy đúng".`) }, { hurt: result.hurt, outcome: result.outcome });
}

function canaryStory(id: string, title: LocalizedText, release: Release, plan: Plan): { t: ReturnType<typeof start>; result: RolloutResult } {
  const result = runRelease(plan, release);
  const t = start(id, title, release);
  t.phase(L('Canary', 'Canary'));
  t.hop('router', 'stable', { duration: MIN, title: L('Stable carries all traffic', 'Bản ổn định gánh toàn bộ traffic'), detail: L(`${TRAFFIC_PER_MIN} requests a minute go to 2.7.4. Its numbers are the ones the new version will be compared with.`, `${TRAFFIC_PER_MIN} request mỗi phút đi vào 2.7.4. Bản mới sẽ được so sánh với chính các con số của nó.`) });
  t.local('canary', { duration: 30_000, title: L(`${release.version} starts next to stable`, `${release.version} khởi động bên cạnh bản ổn định`), detail: L('Stable keeps all its pods. The new version gets traffic only as the controller allows it.', 'Bản ổn định giữ nguyên mọi pod. Bản mới chỉ nhận traffic theo mức controller cho phép.') });
  plan.weights.forEach((weight, step) => {
    const during = result.minutes.filter((row) => Math.floor(row.minute / plan.stepMinutes) === step);
    if (during.length === 0) return;
    const failed = during.filter((row) => row.failed).length;
    t.hop('analysis', 'router', { duration: 1000, title: L(`setWeight ${weight}`, `setWeight ${weight}`), detail: L(`One request in ${Math.round(100 / weight)} now goes to ${release.version}.`, `Giờ cứ ${Math.round(100 / weight)} request thì có một request đi tới ${release.version}.`) });
    t.hop('canary', 'analysis', {
      duration: during.length * MIN,
      status: failed > 0 ? 'error' : 'success',
      title: failed > 0 ? L(`${failed} failed measurements`, `${failed} lần đo trượt`) : L(`${during.length} clean measurements`, `${during.length} lần đo sạch`),
      detail: L(`${sum(during, 'canaryErrors')} errors in ${sum(during, 'canaryRequests')} canary requests. The analysis fails when the canary is more than ${percent(MAX_DIFFERENCE)} worse than stable in the same minute.`, `${sum(during, 'canaryErrors')} lỗi trong ${sum(during, 'canaryRequests')} request của canary. Phép phân tích trượt khi canary tệ hơn bản ổn định quá ${percent(MAX_DIFFERENCE)} trong cùng một phút.`),
      state: [minutesPanel(during)],
    });
  });
  return { t, result };
}

/** A canary with patience: the analysis stops the bad version at the first step. */
export function canaryCatches(): Trace {
  const release = RELEASES.crash;
  const { t, result } = canaryStory('canary', L('A canary catches the bad version', 'Canary bắt được phiên bản lỗi'), release, { weights: [5, 25], stepMinutes: 10, metric: 'compare', failureLimit: 1 });
  t.phase(L('Abort', 'Huỷ bỏ'));
  t.hop('analysis', 'router', { duration: 1000, status: 'success', title: L('Abort: setWeight 0', 'Huỷ: setWeight 0'), detail: L('Stable never lost a pod, so the way back is one change in the router. No image is pulled and nothing has to start.', 'Bản ổn định chưa mất pod nào, nên đường lui chỉ là một thay đổi ở bộ định tuyến. Không phải kéo image, không phải chờ gì khởi động.') });
  t.hop('router', 'stable', { duration: MIN, title: L('Everybody is back on 2.7.4', 'Mọi người trở lại 2.7.4'), detail: L('The release is marked Degraded and the team has the metrics of the failed step to look at.', 'Bản phát hành bị đánh dấu Degraded, và đội có sẵn metric của bước thất bại để xem.') });
  return t.build({ ok: result.outcome === 'aborted', code: 'aborted-early', summary: L(`Stopped after ${result.endedAt} minutes with about ${result.hurt} failed requests.`, `Dừng sau ${result.endedAt} phút với khoảng ${result.hurt} request lỗi.`) }, { hurt: result.hurt, outcome: result.outcome });
}

/** A hurried canary: every step is clean because the leak needs more time than the whole release. */
export function canaryTooFast(): Trace {
  const release = RELEASES.leak;
  const { t, result } = canaryStory('too-fast', L('A canary in a hurry', 'Một canary vội vàng'), release, { weights: [5, 25, 50], stepMinutes: 2, metric: 'compare', failureLimit: 1 });
  t.phase(L('Promoted', 'Được đưa lên 100%'));
  t.hop('analysis', 'router', { duration: 1000, title: L('Promote: 100%', 'Promote: 100%'), detail: L(`Every measurement passed, ${result.endedAt} minutes after the start. The oldest canary pod is ${result.endedAt} minutes old.`, `Lần đo nào cũng đạt, ${result.endedAt} phút sau khi bắt đầu. Pod canary già nhất mới ${result.endedAt} phút tuổi.`) });
  t.hop('router', 'canary', { duration: HUMAN_NOTICES_MIN * MIN, status: 'error', title: L('The connection pool runs dry', 'Connection pool cạn kiệt'), detail: L('Each request leaks a little. After eight minutes the pool is empty, on every pod and for all customers, and the analysis is long over.', 'Mỗi request rò rỉ một ít. Sau tám phút pool cạn sạch, trên mọi pod và với mọi khách hàng, còn phép phân tích thì đã kết thúc từ lâu.') });
  return t.build({ ok: false, code: 'promoted-bad', summary: L(`About ${result.hurt} requests failed. A canary only finds what shows up while it is still a canary.`, `Khoảng ${result.hurt} request bị lỗi. Canary chỉ tìm ra những gì lộ diện khi nó vẫn còn là canary.`) }, { hurt: result.hurt, outcome: result.outcome });
}
