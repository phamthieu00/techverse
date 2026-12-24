import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { APP, APP_PORT, NAMESPACE, podName, shell, table, templateHash, terminalPanel, yamlPanel } from '../cluster-harbor/kube';
import { at, type Clock } from '../gitops-tower/argo';
import { addSeries, append, compile, formatMetric, instantCommand, markStale, PROM_URL, rangeCommand, rangeLines, runRule, unix, valueOf, type AlertRun, type Labels, type Series, type Tsdb } from './promql';
import { ALERTMANAGER, budgetSpent, burnCondition, hhmm, instantPanel, JOB, num, ON_CALL, pct, PODS, PROMETHEUS, ratioLines, recorded, roll, rulesYaml, utc, type AlertYaml, type Window } from './story';

/**
 * Challenge: thirty minutes of failing payments and nobody was paged. Release
 * 2.4.0 put `user_id` on the request histogram, so every customer became a new
 * set of series. Minutes later each pod exposed more than `sample_limit`
 * samples, Prometheus refused the scrapes whole, and the SLO alert compared
 * "no data" with its threshold. Every diagnostic and every fix runs on the same
 * generated requests, scrapes and rules.
 *
 * Simplified: each pod answers exactly one request per second, new pods serve
 * at once, and customers are drawn independently of what they did before.
 */

const METRIC = 'http_request_duration_seconds';
const COUNT = `${METRIC}_count`;
const SCRAPE_S = 30;
const EVAL_S = 60;
const GROUP_WAIT_S = 30;
const SAMPLE_LIMIT = 5000;
/** Eleven default buckets, +Inf, `_sum` and `_count`: what one label combination of a histogram costs. */
const SAMPLES_PER_SET = 14;
/** What the Node.js runtime exposes besides the requests. */
const RUNTIME: readonly (readonly [string, number])[] = [
  ['nodejs_gc_duration_seconds', 27],
  ['nodejs_heap_space_size_used_bytes', 8],
  ['process_resident_memory_bytes', 1],
];
const RUNTIME_SAMPLES = RUNTIME.reduce((total, [, samples]) => total + samples, 0);
const CUSTOMERS = 120_000;
/** Label combinations of a pod without `user_id`: 200 on three routes, and 500 on /checkout. */
const FIXED_SETS = 4;

const START = at(22, 8, 0);
const RELEASE = at(22, 14, 0);
const OUTAGE = { start: at(22, 14, 20), end: at(22, 14, 50) };
const NOW = at(22, 15, 10);
const FIX_AT = at(22, 15, 30);
const SECOND = { start: at(22, 16, 0), end: at(22, 16, 20) };
const BLOCKED = { start: at(22, 17, 0), end: at(22, 17, 15) };
const END = at(22, 17, 20);

type Fix = 'raise-limit' | 'labeldrop' | 'or-zero' | 'absent-only' | 'remove-label';
const FIX_IDS: Fix[] = ['raise-limit', 'labeldrop', 'or-zero', 'absent-only', 'remove-label'];

const within = (t: Clock, { start, end }: { start: Clock; end: Clock }) => t >= start && t < end;

const podsOf = (version: string) => PODS.map((pod) => podName(`${APP}-${templateHash(version)}`, pod));
const [OLD_PODS, BAD_PODS, FIXED_PODS] = [podsOf('2.3.1'), podsOf('2.4.0'), podsOf('2.4.1')];
const BAD_POD_URL = `http://10.244.1.57:${APP_PORT}/metrics`;

// --- Requests ------------------------------------------------------------------------------------

/** The label combinations of one pod since the release, each with the times it was counted. */
interface PodRequests {
  byUser: Map<string, { labels: Labels; times: Clock[] }>;
  /** When each combination appeared, ascending. */
  born: Clock[];
  all: { t: Clock; route: string; code: string }[];
}

let served: PodRequests[] | undefined;
/**
 * One request per pod and second from the release on. In an outage 30% of
 * checkouts fail: 12% of all requests. The first checkout on a new pod fails
 * too, because the pod is still connecting to its database.
 */
function requests(): PodRequests[] {
  served ??= PODS.map((pod) => {
    const mine: PodRequests = { byUser: new Map(), born: [], all: [] };
    for (let t = RELEASE; t < END; t += 1) {
      const cold = t === RELEASE || t === FIX_AT;
      const pick = cold ? 1 : roll(`route:${pod}:${t}`);
      const route = pick < 0.35 ? '/products' : pick < 0.6 ? '/cart' : '/checkout';
      const broken = cold || (route === '/checkout' && (within(t, OUTAGE) || within(t, SECOND)) && roll(`fail:${pod}:${t}`) < 0.3);
      const code = broken ? '500' : '200';
      const user = String(10_000 + Math.floor(roll(`user:${pod}:${t}`) * CUSTOMERS));
      mine.all.push({ t, route, code });
      const key = `${route} ${code} ${user}`;
      const known = mine.byUser.get(key);
      if (known) known.times.push(t);
      else {
        mine.byUser.set(key, { labels: { route, code, user_id: user }, times: [t] });
        mine.born.push(t);
      }
    }
    return mine;
  });
  return served;
}

const countBefore = (times: readonly Clock[], t: Clock) => {
  let count = 0;
  while (count < times.length && (times[count] ?? 0) < t) count += 1;
  return count;
};

/** Samples in one answer of a 2.4.0 pod: they only ever grow. */
const exposedByUser = (pod: number, t: Clock) => RUNTIME_SAMPLES + SAMPLES_PER_SET * countBefore(requests()[pod]?.born ?? [], t);

// --- What Prometheus stores ----------------------------------------------------------------------

/** Six quiet hours of 2.3.1: 30 requests per scrape, and a failed checkout every 40 minutes. */
function before(db: Tsdb): void {
  OLD_PODS.forEach((pod, index) => {
    const up = addSeries(db, 'up', { job: JOB, pod });
    const series = [
      { labels: { route: '/products', code: '200' }, per: 10.5 },
      { labels: { route: '/cart', code: '200' }, per: 7.5 },
      { labels: { route: '/checkout', code: '200' }, per: 12 },
      { labels: { route: '/checkout', code: '500' }, per: 1 / 80 },
    ].map(({ labels, per }) => ({ per, one: addSeries(db, COUNT, { job: JOB, pod, ...labels }) }));
    for (let t = START, step = 0; t <= RELEASE; t += SCRAPE_S, step += 1) {
      append(up, t, 1);
      for (const { per, one } of series) append(one, t, Math.floor(172_800 * per + per * step + index / 3));
    }
    for (const one of [up, ...series.map((entry) => entry.one)]) markStale(one, RELEASE + SCRAPE_S);
  });
}

/** Scrapes that succeeded and scrapes that did not, as `up` records them. */
function recordUp(db: Tsdb, pod: string, from: Clock, to: Clock, healthy: (t: Clock) => boolean): { good: Clock[]; failed: Clock[] } {
  const up = addSeries(db, 'up', { job: JOB, pod });
  const [good, failed]: [Clock[], Clock[]] = [[], []];
  for (let t = from + SCRAPE_S; t <= to; t += SCRAPE_S) {
    append(up, t, healthy(t) ? 1 : 0);
    (healthy(t) ? good : failed).push(t);
  }
  return { good, failed };
}

/** One counter as the good scrapes saw it; a failed scrape ends the series until the next good one. */
function store(series: Series, times: readonly Clock[], { good, failed }: { good: Clock[]; failed: Clock[] }): void {
  let count = 0;
  for (const t of good) {
    while (count < times.length && (times[count] ?? 0) < t) count += 1;
    if (count > 0) append(series, t, count);
  }
  for (const t of failed) if (t > (series.t[0] ?? Infinity)) markStale(series, t);
}

interface World {
  db: Tsdb;
  /** The first scrape above the limit. */
  limitAt: Clock;
  /** Samples per answer and the number of request series in Prometheus, at the end of the day. */
  exposedAtEnd: number;
  slo: AlertRun[];
  absent: AlertRun[];
  down: AlertRun[];
}

const ABSENT_EXPR = `absent(${COUNT}{job="${JOB}"})`;
const DOWN_EXPR = `up{job="${JOB}"} == 0`;
const WINDOWS: readonly Window[] = ['5m', '30m', '1h', '6h'];
const SLO_EXPR = ['(', ...burnCondition('1h', '14.4', '5m').map((line) => `  ${line}`), ')', 'or', '(', ...burnCondition('6h', '6', '30m').map((line) => `  ${line}`), ')'];

const orZero = (window: Window) => ['(', ...ratioLines(COUNT, window).map((line) => `  ${line.replace('sum by (job) ', 'sum')}`), ')', 'or vector(0)'];

const worlds = new Map<string, World>();

function world(fix?: Fix): World {
  const known = worlds.get(fix ?? '');
  if (known) return known;
  const db: Tsdb = new Map();
  before(db);

  const unlimited = (t: Clock) => fix === 'raise-limit' && t >= FIX_AT;
  const reachable = (t: Clock) => !within(t, BLOCKED);
  const replaced = fix === 'remove-label';
  let limitAt = END;
  requests().forEach((mine, index) => {
    const pod = BAD_PODS[index] ?? '';
    const scrapes = recordUp(db, pod, RELEASE, replaced ? FIX_AT : END, (t) => {
      const fits = exposedByUser(index, t) <= SAMPLE_LIMIT;
      if (!fits) limitAt = Math.min(limitAt, t);
      return reachable(t) && (fits || unlimited(t));
    });
    // A counter that never moves between two scrapes adds exactly 0 to every sum of rates,
    // so one of them per route and code stands in for all the others.
    const standIns = new Set<string>();
    for (const { labels, times } of mine.byUser.values()) {
      const first = scrapes.good.find((t) => t > (times[0] ?? END));
      const last = scrapes.good.at(-1);
      if (first === undefined || last === undefined) continue;
      const kind = `${labels.route} ${labels.code}`;
      if (countBefore(times, first) === countBefore(times, last)) {
        if (standIns.has(kind)) continue;
        standIns.add(kind);
      }
      store(addSeries(db, COUNT, { job: JOB, pod, ...labels }), times, scrapes);
    }
    if (replaced) {
      const fresh = FIXED_PODS[index] ?? '';
      const after = recordUp(db, fresh, FIX_AT, END, reachable);
      for (const route of ['/products', '/cart', '/checkout']) {
        for (const code of ['200', '500']) {
          const times = mine.all.filter((request) => request.t >= FIX_AT && request.route === route && request.code === code).map(({ t }) => t);
          if (times.length > 0) store(addSeries(db, COUNT, { job: JOB, pod: fresh, route, code }), times, after);
        }
      }
      for (const gone of db.get('up') ?? []) if (gone.labels.pod === pod) markStale(gone, FIX_AT + SCRAPE_S);
    }
  });

  for (const window of WINDOWS) {
    const rule = compile(ratioLines(COUNT, window).join(' '));
    const patched = compile(orZero(window).join(' '));
    const series = addSeries(db, recorded(window), { job: JOB });
    for (let now = RELEASE - 1800; now <= END; now += EVAL_S) {
      const v = (fix === 'or-zero' && now >= FIX_AT ? patched : rule)(db, now)[0]?.v;
      if (v === undefined) markStale(series, now);
      else append(series, now, v);
    }
  }
  const alert = (expr: string, holdFor: number, from: Clock) => {
    const run = compile(expr);
    return runRule({ active: (now) => run(db, now).map(({ labels }) => labels), holdFor }, from, END, EVAL_S);
  };
  const built: World = {
    db,
    limitAt,
    exposedAtEnd: replaced ? RUNTIME_SAMPLES + SAMPLES_PER_SET * FIXED_SETS : exposedByUser(0, END),
    slo: alert(SLO_EXPR.join(' '), 0, RELEASE - 1800),
    absent: fix === 'absent-only' || replaced ? alert(ABSENT_EXPR, 300, FIX_AT) : [],
    down: alert(DOWN_EXPR, 600, RELEASE - 1800),
  };
  worlds.set(fix ?? '', built);
  return built;
}

const pagedIn = (runs: readonly AlertRun[], from: Clock, to: Clock) => {
  const run = runs.find(({ firedAt }) => firedAt !== undefined && firedAt >= from && firedAt < to);
  return run?.firedAt === undefined ? undefined : run.firedAt + GROUP_WAIT_S;
};

// --- Files and output ----------------------------------------------------------------------------

const SLO_ALERT = 'CheckoutErrorBudgetBurn';
const ABSENT_ALERT = 'CheckoutMetricsAbsent';
const RULES_FILE = 'checkout-slo.rules.yml';

const DOWN_RULE: AlertYaml = { name: 'TargetDown', expr: [DOWN_EXPR], holdFor: '10m', severity: 'warning', summary: `${APP} cannot be scraped` };
const ABSENT_RULE: AlertYaml = { name: ABSENT_ALERT, expr: [ABSENT_EXPR], holdFor: '5m', severity: 'page', summary: `${APP} has no request metrics, so its SLO alert is blind` };

const rulesFile = () =>
  rulesYaml(
    'checkout-slo',
    WINDOWS.map((window) => ({ record: recorded(window), expr: ratioLines(COUNT, window) })),
    [{ name: SLO_ALERT, expr: SLO_EXPR, severity: 'page', summary: `${APP} is spending its error budget too fast` }, DOWN_RULE],
  );

const TARGETS_CMD = `curl -s '${PROM_URL}/api/v1/targets?state=active' | jq -r '.data.activeTargets[] | select(.labels.job=="${JOB}") | [.labels.pod, .health, .lastError] | @tsv' | column -t -s $'\\t'`;

/** Pod, health and the last scrape error, as the targets API has them. */
function targetLines({ db }: World, now: Clock): string[] {
  const rows = (db.get('up') ?? []).flatMap(({ labels }) => {
    const pod = labels.pod ?? '';
    const value = valueOf(db, `up{pod="${pod}"}`, now);
    if (value === undefined) return [];
    return [value === 1 ? [pod, 'up'] : [pod, 'down', within(now, BLOCKED) ? 'context deadline exceeded' : 'sample limit exceeded']];
  });
  return table(rows, 2);
}

/** What `promtool check metrics --extended` prints for an answer with this many samples. */
function cardinalityLines(total: number): string[] {
  const rows = [[METRIC, total - RUNTIME_SAMPLES] as const, ...RUNTIME].map(([name, samples]) => [name, String(samples), `${((samples / total) * 100).toFixed(2)}%`]);
  return table([['Metric', 'Cardinality', 'Percentage'], ...rows, ['Total', String(total), '100%']], 4);
}

function newestSeries(pod: number, now: Clock, count: number): string[] {
  const lines = [...(requests()[pod]?.byUser.values() ?? [])].filter(({ times }) => (times[0] ?? END) < now);
  return lines.slice(-count).map(({ labels, times }) => `${formatMetric(COUNT, labels, ',')} ${countBefore(times, now)}`);
}

/** What else was sitting in the channel that afternoon. */
const NOISE: readonly (readonly [string, Clock, string])[] = [
  ['CertificateExpiringSoon', at(9, 6, 0), 'staging.shop.example expires in 21 days'],
  ['NodeDiskFilling', at(16, 22, 41), 'node-3 will be full in 4 days'],
  ['HighCpuUsage', at(18, 3, 12), 'catalog-2 above 80% CPU'],
  ['HighCpuUsage', at(21, 9, 55), 'search-0 above 80% CPU'],
  ['QueueLagHigh', at(22, 6, 30), 'email-worker is 1200 messages behind'],
];

function alertLines(down: readonly AlertRun[], now: Clock): string[] {
  const rows = [...NOISE.map(([name, since, summary]) => ({ name, since, summary })), ...down.filter(({ firedAt }) => firedAt !== undefined && firedAt <= now).map(({ firedAt = 0 }) => ({ name: DOWN_RULE.name, since: firedAt, summary: DOWN_RULE.summary }))];
  return table([['Alertname', 'Starts At', 'Summary', 'State'], ...rows.sort((a, b) => a.since - b.since).map(({ name, since, summary }) => [name, utc(since), summary, 'active'])], 2);
}

// --- The trace -----------------------------------------------------------------------------------

const TRACE_NODES: TraceNode[] = [
  { id: 'customer', kind: 'client', label: L('Customers', 'Khách hàng'), caption: '3 req/s', position: { x: 0, y: 0 } },
  { id: 'api', kind: 'service', label: same(APP), caption: L(`namespace ${NAMESPACE} · 3 pods · SLO 99.9%`, `namespace ${NAMESPACE} · 3 pod · SLO 99,9%`), position: { x: 260, y: 0 } },
  PROMETHEUS,
  ALERTMANAGER,
  ON_CALL,
  { id: 'slack', kind: 'queue', label: L('Slack #alerts', 'Slack #alerts'), caption: 'severity: warning', position: { x: 1040, y: 160 } },
];
const TRACE_LINKS: TraceLink[] = [
  { id: 'customer-api', a: 'customer', b: 'api', label: 'HTTPS' },
  { id: 'prom-api', a: 'prom', b: 'api', label: 'GET /metrics · 30s' },
  { id: 'prom-am', a: 'prom', b: 'am', label: 'POST /api/v2/alerts' },
  { id: 'am-oncall', a: 'am', b: 'oncall', label: 'severity: page' },
  { id: 'am-slack', a: 'am', b: 'slack', label: 'severity: warning' },
  { id: 'customer-oncall', a: 'customer', b: 'oncall', label: L('support', 'bộ phận hỗ trợ'), logical: true },
];

const builder = (id: string) => traceBuilder({ id, title: L('The pager that stayed silent', 'Máy nhắn tin im lặng'), nodes: TRACE_NODES, links: TRACE_LINKS, lanes: TRACE_NODES.map((node) => node.id) });

const failedIn = ({ start, end }: { start: Clock; end: Clock }) => requests().reduce((total, { all }) => total + all.filter(({ t, code }) => code === '500' && t >= start && t < end).length, 0);

const shareFailing = (period: { start: Clock; end: Clock }) => failedIn(period) / ((period.end - period.start) * PODS.length);

function outageHop(t: TraceBuilder, period: { start: Clock; end: Clock }, detail: LocalizedText): void {
  const share = pct(shareFailing(period), 0);
  t.hop('customer', 'api', { duration: 2000, status: 'error', title: L(`${share.en} of requests fail`, `${share.vi} request lỗi`), detail });
}

const SLI = `${recorded('5m')}{job="${JOB}"}`;

function symptom(): Trace {
  const { slo } = world();
  const failed = failedIn(OUTAGE);
  const cost = budgetSpent(shareFailing(OUTAGE), OUTAGE.end - OUTAGE.start);
  const looked = OUTAGE.end - 300;
  const firing = slo.filter(({ activeAt, endedAt = END }) => activeAt <= looked && endedAt > looked);
  const t = builder('observability-silent-pager');
  t.phase(L('14:00 Release 2.4.0', '14:00 Phát hành 2.4.0'));
  t.hop('prom', 'api', { duration: 300, status: 'info', title: L('An ordinary release', 'Một bản phát hành bình thường'), detail: L('Three new pods, all Ready, no errors. The release notes mention "better insight into checkout problems".', 'Ba pod mới, đều Ready, không có lỗi. Ghi chú phát hành có nhắc "nhìn rõ hơn các vấn đề khi thanh toán".') });
  t.phase(L('14:20 The payment provider fails', '14:20 Nhà cung cấp thanh toán gặp sự cố'));
  outageHop(
    t,
    OUTAGE,
    L(
      `Three out of ten checkouts end with a 500, for 30 minutes: ${num(failed).en} failed requests and ${pct(cost).en} of the monthly error budget.`,
      `Cứ mười lần thanh toán thì ba lần kết thúc bằng lỗi 500, suốt 30 phút: ${num(failed).vi} request lỗi và ${pct(cost).vi} error budget của tháng.`,
    ),
  );
  t.local('prom', {
    duration: 1000,
    status: 'dropped',
    title: L(`${SLO_ALERT}: inactive`, `${SLO_ALERT}: inactive`),
    detail: L('This is exactly the outage the burn-rate alert was written for. It was tested in November, and nobody has touched it since. `ALERTS` has one series per pending or firing alert; at 14:45 there is none.', 'Đây đúng là loại sự cố mà cảnh báo burn rate này được viết ra để bắt. Nó đã được kiểm thử hồi tháng 11, và từ đó không ai đụng vào. `ALERTS` có một series cho mỗi cảnh báo đang pending hoặc firing; lúc 14:45 không có series nào.'),
    state: [terminalPanel('prom', instantCommand(`ALERTS{alertname="${SLO_ALERT}"}`), firing.map(({ labels }) => `${formatMetric('ALERTS', { ...labels, alertname: SLO_ALERT, alertstate: 'firing', severity: 'page' })} => 1 @[${unix(looked)}]`))],
  });
  t.phase(L('14:52 Support calls', '14:52 Bộ phận hỗ trợ gọi tới'));
  t.hop('customer', 'oncall', { duration: 1000, status: 'error', title: L('The customers were the alert', 'Khách hàng chính là cảnh báo'), detail: L('By then the provider has recovered by itself. The next outage would go unnoticed as well.', 'Lúc đó nhà cung cấp đã tự hồi phục. Sự cố tiếp theo cũng sẽ trôi qua mà không ai hay.') });
  return t.build({ ok: false, code: 'nobody-paged', summary: L(`${num(failed).en} requests failed in 30 minutes and the pager stayed silent.`, `${num(failed).vi} request lỗi trong 30 phút mà máy nhắn tin vẫn im lặng.`) }, { failed, spent: Number(cost.toFixed(4)) });
}

function page(t: TraceBuilder, name: string, summary: string, paged: Clock, detail: LocalizedText, useful: boolean): void {
  const fired = paged - GROUP_WAIT_S;
  const rows = [['Alertname', 'Starts At', 'Summary', 'State'], [name, utc(fired), summary, 'active']];
  t.hop('prom', 'am', { duration: 200, title: L(`${hhmm(fired)} ${name} is firing`, `${hhmm(fired)} ${name} chuyển sang firing`), detail: L('`severity: page` is routed to the pager, not to the channel.', '`severity: page` được định tuyến tới máy nhắn tin, không phải tới kênh chat.'), state: [terminalPanel('am', `amtool alert query alertname=${name}`, table(rows, 2), 'amtool')] });
  t.hop('am', 'oncall', { duration: GROUP_WAIT_S * 1000, status: useful ? 'success' : 'info', title: L('The pager rings', 'Máy nhắn tin đổ chuông'), detail });
}

/** The rest of the afternoon: a second provider outage, then a NetworkPolicy that cuts Prometheus off. */
function afternoon(t: TraceBuilder, w: World): Trace {
  const working = valueOf(w.db, `sum(up{job="${JOB}"})`, SECOND.start - 60) === PODS.length;
  t.hop('prom', 'api', {
    duration: 300,
    status: working ? 'success' : 'dropped',
    title: working ? L('The targets are up again', 'Các target đã lên lại') : L('Every scrape is still refused', 'Mọi lần scrape vẫn bị từ chối'),
    detail: working ? L(`${num(w.exposedAtEnd).en} samples per pod at the end of the day.`, `${num(w.exposedAtEnd).vi} sample mỗi pod vào cuối ngày.`) : L('A scrape that exceeds the limit is thrown away whole, not cut off at the limit.', 'Một lần scrape vượt giới hạn bị bỏ toàn bộ, chứ không phải cắt bớt tới giới hạn.'),
    state: [terminalPanel('prom', TARGETS_CMD, targetLines(w, SECOND.start - 60), 'targets')],
  });

  t.phase(L('16:00 The provider fails again', '16:00 Nhà cung cấp lại gặp sự cố'));
  outageHop(t, SECOND, L('The same failure as at 14:20, this time for 20 minutes.', 'Đúng lỗi như lúc 14:20, lần này kéo dài 20 phút.'));
  const paged = pagedIn(w.slo, SECOND.start, SECOND.end);
  const delay = paged === undefined ? undefined : paged - SECOND.start;
  const inTime = delay !== undefined && delay <= 600;
  const looked = SECOND.start + 600;
  const sli = valueOf(w.db, SLI, looked);
  const share = pct(shareFailing(SECOND), 0);
  const panels: StatePanel[] = [instantPanel(w.db, SLI, looked)];
  if (working) panels.push(instantPanel(w.db, `sum(rate(${COUNT}{job="${JOB}", code=~"5.."}[5m]))`, looked, 'errors'));
  t.local('prom', {
    duration: 1000,
    status: inTime ? 'success' : 'error',
    title: sli === undefined ? L('The error ratio has no value', 'Tỷ lệ lỗi không có giá trị') : L(`The error ratio reads ${pct(sli, 2).en}`, `Tỷ lệ lỗi hiện ${pct(sli, 2).vi}`),
    detail: inTime ? L('Prometheus sees what the customers see.', 'Prometheus thấy đúng những gì khách hàng thấy.') : L(`Customers see ${share.en}.`, `Khách hàng thấy ${share.vi}.`),
    state: panels,
  });
  if (paged !== undefined && delay !== undefined) page(t, SLO_ALERT, `${APP} is spending its error budget too fast`, paged, L(`${num(delay / 60, 1).en} minutes after the first failed checkout.`, `${num(delay / 60, 1).vi} phút sau lần thanh toán lỗi đầu tiên.`), inTime);
  else t.local('oncall', { duration: 100, status: 'error', title: L('Nobody is paged for the outage', 'Không ai được gọi vì sự cố'), detail: L('Again.', 'Thêm lần nữa.') });

  let noticed = false;
  if (working) {
    t.phase(L('17:00 A NetworkPolicy blocks the scrapes', '17:00 Một NetworkPolicy chặn các lần scrape'));
    t.hop('prom', 'api', { duration: 10_000, status: 'dropped', title: L('Timeout on all three pods', 'Hết thời gian ở cả ba pod'), detail: L('Customers are not affected. But for as long as this lasts, nobody would notice if they were.', 'Khách hàng không bị ảnh hưởng. Nhưng chừng nào chuyện này còn kéo dài, có ảnh hưởng thì cũng không ai biết.'), state: [terminalPanel('prom', TARGETS_CMD, targetLines(w, BLOCKED.start + 300), 'targets')] });
    const blind = pagedIn(w.absent, BLOCKED.start, BLOCKED.end);
    noticed = blind !== undefined;
    if (blind !== undefined) page(t, ABSENT_ALERT, ABSENT_RULE.summary, blind, L('Not an outage, but it is a reason to act now: the SLO is unguarded.', 'Không phải sự cố, nhưng là lý do để làm ngay: SLO đang không có ai canh.'), true);
    else t.local('oncall', { duration: 100, status: 'error', title: L('Nobody hears about it', 'Không ai hay biết'), detail: L('`TargetDown` joins the other warnings in the channel, as it did at 14:16.', '`TargetDown` lại nằm chung với các cảnh báo khác trong kênh chat, y như lúc 14:16.') });
  }

  const bounded = w.exposedAtEnd <= SAMPLE_LIMIT;
  const ok = inTime && noticed && bounded;
  return t.build(
    {
      ok,
      code: ok ? 'watching' : working && !bounded ? 'exploding' : 'still-blind',
      summary: ok
        ? L(`The second outage paged someone after ${num((delay ?? 0) / 60, 1).en} minutes, the blocked scrapes did too, and a pod exposes ${num(w.exposedAtEnd).en} samples however many customers come.`, `Sự cố thứ hai gọi được người sau ${num((delay ?? 0) / 60, 1).vi} phút, các lần scrape bị chặn cũng vậy, và mỗi pod chỉ đưa ra ${num(w.exposedAtEnd).vi} sample dù có bao nhiêu khách.`)
        : working
          ? L(`The targets are up, but the second outage ${paged === undefined ? 'paged nobody' : 'was seen by luck'}, and each pod now exposes ${num(w.exposedAtEnd).en} samples and counting.`, `Các target đã lên, nhưng sự cố thứ hai ${paged === undefined ? 'không gọi được ai' : 'chỉ được phát hiện nhờ may'}, còn mỗi pod giờ đưa ra ${num(w.exposedAtEnd).vi} sample và vẫn đang tăng.`)
          : L('Prometheus still has no request metrics, and the second outage paged nobody.', 'Prometheus vẫn không có metric nào về request, và sự cố thứ hai không gọi được ai.'),
    },
    { targetsUp: working, pagedAfterS: delay ?? -1, noticed, samplesPerScrape: w.exposedAtEnd },
  );
}

// --- Fixes ---------------------------------------------------------------------------------------

const FIX_PHASE = L('15:30 Your fix', '15:30 Cách sửa của bạn');

function attemptFix(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const w = world(fix);
  const t = builder(`observability-silent-pager-${fix}`);
  t.phase(FIX_PHASE);
  const lines = exposedByUser(0, FIX_AT);
  switch (fix) {
    case 'raise-limit': {
      t.local('prom', {
        duration: 500,
        title: L('No limit any more', 'Không còn giới hạn'),
        detail: L(`\`sample_limit: 0\` is the default and means unlimited. Prometheus now accepts all ${num(lines).en} samples of a pod, twice a minute.`, `\`sample_limit: 0\` là giá trị mặc định, nghĩa là không giới hạn. Prometheus giờ nhận hết ${num(lines).vi} sample của mỗi pod, hai lần mỗi phút.`),
        state: [yamlPanel('prom', same('prometheus.yml'), [`  - job_name: ${JOB}`, '    scrape_interval: 30s', '    sample_limit: 0'].join('\n'))],
      });
      const trace = afternoon(t, w);
      const looked = SECOND.start + 600;
      const seen = valueOf(w.db, `sum(rate(${COUNT}{job="${JOB}", code=~"5.."}[5m]))`, looked) ?? 0;
      const real = failedIn({ start: looked - 300, end: looked }) / 300;
      const perHour = PODS.reduce((total, _, pod) => total + exposedByUser(pod, SECOND.start) - exposedByUser(pod, SECOND.start - 3600), 0);
      return {
        trace,
        feedback: L(
          `The targets are green, and that is all. Every customer has their own counter, which appears with the value 1 and usually never moves again. \`rate()\` needs an increase between two scrapes, so at 16:10 it saw ${num(seen, 2).en} failed requests per second while ${num(real, 2).en} were failing. And the three pods add ${num(perHour).en} series per hour, without end. The limit was not the fault: it protected the Prometheus that watches everybody else.`,
          `Các target đã xanh, và chỉ có thế. Mỗi khách hàng có một counter riêng, xuất hiện với giá trị 1 rồi thường không bao giờ nhúc nhích nữa. \`rate()\` cần có mức tăng giữa hai lần scrape, nên lúc 16:10 nó chỉ thấy ${num(seen, 2).vi} request lỗi mỗi giây trong khi thực tế là ${num(real, 2).vi}. Và ba pod thêm ${num(perHour).vi} series mỗi giờ, không có điểm dừng. Giới hạn không phải là lỗi: nó đã bảo vệ chính Prometheus đang canh cho tất cả các service khác.`,
        ),
      };
    }
    case 'labeldrop': {
      t.local('prom', {
        duration: 500,
        title: L('Prometheus drops the label', 'Prometheus bỏ label đi'),
        detail: L('`metric_relabel_configs` runs on every sample after the scrape and before storage.', '`metric_relabel_configs` chạy trên từng sample, sau khi scrape và trước khi lưu.'),
        state: [yamlPanel('prom', same('prometheus.yml'), [`  - job_name: ${JOB}`, '    scrape_interval: 30s', `    sample_limit: ${SAMPLE_LIMIT}`, '    metric_relabel_configs:', '      - action: labeldrop', '        regex: user_id'].join('\n'))],
      });
      return {
        trace: afternoon(t, w),
        feedback: L(
          `Relabelling renames samples, it does not add them up. The pod still sends ${num(lines).en} lines, each line still counts towards \`sample_limit\`, and the scrape is still refused. Raising the limit as well would not save it: thousands of lines would now claim to be the same few series, Prometheus would keep the first of each and discard the rest, and the "request counter" would be that of one customer. The documentation warns about exactly this: series must stay unique after \`labeldrop\`. Only the application can count without the label.`,
          `Relabel chỉ đổi tên sample chứ không cộng chúng lại. Pod vẫn gửi ${num(lines).vi} dòng, mỗi dòng vẫn tính vào \`sample_limit\`, và lần scrape vẫn bị từ chối. Tăng thêm giới hạn cũng không cứu được: hàng nghìn dòng giờ cùng tự nhận là vài series giống nhau, Prometheus giữ dòng đầu tiên của mỗi series và bỏ phần còn lại, nên "bộ đếm request" sẽ là của đúng một khách hàng. Tài liệu cảnh báo chính điều này: các series phải còn duy nhất sau \`labeldrop\`. Chỉ có ứng dụng mới đếm được mà không cần label đó.`,
        ),
      };
    }
    case 'or-zero': {
      t.local('prom', {
        duration: 500,
        title: L('No result now counts as zero errors', 'Không có kết quả giờ được tính là không có lỗi'),
        detail: L('The recording rules always return a number, so the dashboard has a line again.', 'Các recording rule luôn trả về một con số, nên dashboard lại có đường biểu diễn.'),
        state: [yamlPanel('prom', same(RULES_FILE), [`      - record: ${recorded('5m')}`, '        expr: |', ...orZero('5m').map((line) => `          ${line}`), '        labels:', `          job: ${JOB}`].join('\n'))],
      });
      return {
        trace: afternoon(t, w),
        feedback: L(
          'Now the graph shows a calm 0% in the middle of an outage. "No data" was the only honest thing this rule still said, and `or vector(0)` replaces it with good news. The idiom has its place around the **numerator** alone, for a service that has not failed yet and so has no 5xx series. Around the whole ratio it turns a blind alert into a blind alert with a green dashboard.',
          'Giờ biểu đồ hiện 0% bình yên ngay giữa sự cố. "Không có dữ liệu" là điều trung thực duy nhất mà rule này còn nói được, và `or vector(0)` thay nó bằng một tin tốt. Cách viết này có chỗ dùng khi chỉ bọc quanh **tử số**, cho một service chưa từng lỗi nên chưa có series 5xx nào. Bọc quanh cả tỷ lệ thì nó biến một cảnh báo mù thành một cảnh báo mù có dashboard màu xanh.',
        ),
      };
    }
    case 'absent-only': {
      t.local('prom', { duration: 500, title: L('An alert for missing data', 'Một cảnh báo cho việc thiếu dữ liệu'), detail: L('`absent()` returns 1 when its selector matches nothing.', '`absent()` trả về 1 khi selector của nó không khớp gì.'), state: [yamlPanel('prom', same(RULES_FILE), rulesYaml('checkout-meta', [], [ABSENT_RULE]))] });
      const paged = pagedIn(w.absent, FIX_AT, SECOND.start);
      if (paged !== undefined) page(t, ABSENT_ALERT, ABSENT_RULE.summary, paged, L('It works at once: the metrics are missing right now. But the page does not bring them back.', 'Có tác dụng ngay: lúc này metric đang thiếu thật. Nhưng cuộc gọi không làm metric quay lại.'), true);
      return {
        trace: afternoon(t, w),
        feedback: L(
          `This alert should have existed in the morning, and it does its job: at ${hhmm(paged ?? FIX_AT)} someone learns that the SLO is unguarded. But it reports the blindness, it does not cure it. The scrapes still fail, so the second outage paged nobody, and the alert that has been firing since ${hhmm(paged ?? FIX_AT)} cannot fire again to say that something new is wrong. Keep it, and fix what it is telling you about.`,
          `Cảnh báo này đáng lẽ phải có từ sáng, và nó làm đúng việc của mình: lúc ${hhmm(paged ?? FIX_AT)} có người biết SLO đang không ai canh. Nhưng nó chỉ báo là đang mù chứ không chữa. Các lần scrape vẫn thất bại, nên sự cố thứ hai không gọi được ai, còn cảnh báo đã firing từ ${hhmm(paged ?? FIX_AT)} thì không thể firing thêm lần nữa để nói rằng có chuyện mới. Hãy giữ nó, và sửa điều mà nó đang báo.`,
        ),
      };
    }
    case 'remove-label': {
      t.local('api', {
        duration: 2000,
        title: L('Release 2.4.1: the metric counts, the log line names', 'Phát hành 2.4.1: metric để đếm, dòng log để gọi tên'),
        detail: L('`user_id` moves to the log line and to a span attribute, where one more value costs nothing extra. The metric keeps `route` and `code`.', '`user_id` chuyển sang dòng log và một attribute của span, nơi thêm một giá trị không tốn thêm gì. Metric giữ lại `route` và `code`.'),
        state: [
          terminalPanel('api', `curl -s http://10.244.1.63:${APP_PORT}/metrics | promtool check metrics --extended`, cardinalityLines(w.exposedAtEnd), 'extended'),
          yamlPanel('prom', same(RULES_FILE), rulesYaml('checkout-meta', [], [ABSENT_RULE])),
        ],
      });
      const trace = afternoon(t, w);
      const samples = num(w.exposedAtEnd);
      return {
        trace,
        feedback: L(
          `Fixed. The number of series now depends on your code (three routes, two status codes) and not on how many customers you have: at most ${samples.en} samples per pod instead of ${num(lines).en}. The SLO alert sees the second outage, \`sample_limit\` stays as a fuse, and when the fuse blows or the target goes away, \`absent()\` calls a person instead of adding a line to a channel. "Which customer?" is still answered, by the logs and traces.`,
          `Đã sửa xong. Số series giờ phụ thuộc vào mã nguồn của bạn (ba route, hai mã trạng thái) chứ không phụ thuộc số khách hàng: nhiều nhất ${samples.vi} sample mỗi pod thay vì ${num(lines).vi}. Cảnh báo SLO thấy được sự cố thứ hai, \`sample_limit\` vẫn ở đó như một cầu chì, và khi cầu chì đứt hoặc target biến mất, \`absent()\` gọi một con người thay vì thêm một dòng vào kênh chat. Câu hỏi "khách hàng nào?" vẫn có lời đáp, trong log và trace.`,
        ),
      };
    }
  }
}

// --- Diagnostics ---------------------------------------------------------------------------------

const SINCE = at(22, 13, 45);
const UP = `sum(up{job="${JOB}"})`;
const EXTENDED_CMD = `curl -s ${BAD_POD_URL} | promtool check metrics --extended`;
const GREP_CMD = `curl -s ${BAD_POD_URL} | grep ${COUNT} | tail -4`;
const ALERTS_CMD = 'amtool alert query';
const ROUTE_CMD = 'amtool config routes test --config.file=alertmanager.yml severity=warning';
const SCRAPE_CONFIG = [`  - job_name: ${JOB}`, '    scrape_interval: 30s', `    sample_limit: ${SAMPLE_LIMIT}`, '    kubernetes_sd_configs:', '      - role: pod'];
const CONFIG_CMD = `grep -A4 'job_name: ${JOB}' prometheus.yml`;

export const silentPager: ChallengeDefinition = {
  brief: L(
    `Release 2.4.0 of \`${APP}\` went out at 14:00. From 14:20 to 14:50 the payment provider had an outage and 12% of all requests failed. The SLO alert \`${SLO_ALERT}\` pages on exactly that, and it stayed silent; support heard about it from customers. Alertmanager is healthy, and other teams were paged today. It is 15:10, checkout works again, and nobody knows whether the next outage would be noticed.`,
    `Bản 2.4.0 của \`${APP}\` lên lúc 14:00. Từ 14:20 đến 14:50, nhà cung cấp thanh toán gặp sự cố và 12% tổng số request bị lỗi. Cảnh báo SLO \`${SLO_ALERT}\` sinh ra để gọi người đúng trong trường hợp này, vậy mà nó im lặng; bộ phận hỗ trợ biết tin từ khách hàng. Alertmanager vẫn khoẻ, và hôm nay các đội khác vẫn nhận được cuộc gọi. Bây giờ là 15:10, thanh toán đã chạy lại, và không ai biết sự cố kế tiếp có được phát hiện hay không.`,
  ),
  objective: L(
    'When the provider fails again at 16:00, someone is paged within 10 minutes. When the metrics themselves go missing, someone is paged too. And the number of series does not depend on the number of customers.',
    'Khi nhà cung cấp lại gặp sự cố lúc 16:00, có người được gọi trong vòng 10 phút. Khi chính metric biến mất, cũng có người được gọi. Và số series không phụ thuộc vào số khách hàng.',
  ),
  symptom,
  diagnostics: [
    { id: 'sli', label: L('The error ratio the alert looks at', 'Tỷ lệ lỗi mà cảnh báo nhìn vào'), command: rangeCommand(SLI, SINCE, NOW, '10m'), run: () => shell(rangeCommand(SLI, SINCE, NOW, '10m'), rangeLines(world().db, SLI, SINCE, NOW, '10m')) },
    { id: 'up', label: L('How many targets answered', 'Bao nhiêu target trả lời'), command: rangeCommand(UP, SINCE, NOW, '10m'), run: () => shell(rangeCommand(UP, SINCE, NOW, '10m'), rangeLines(world().db, UP, SINCE, NOW, '10m')) },
    { id: 'targets', label: L('What Prometheus says about each target', 'Prometheus nói gì về từng target'), command: TARGETS_CMD, run: () => shell(TARGETS_CMD, targetLines(world(), NOW)) },
    { id: 'rules', label: L('The rule file', 'File rule'), command: `cat ${RULES_FILE}`, run: () => shell(`cat ${RULES_FILE}`, rulesFile().split('\n')) },
    { id: 'config', label: L('The scrape configuration', 'Cấu hình scrape'), command: CONFIG_CMD, run: () => shell(CONFIG_CMD, SCRAPE_CONFIG) },
    { id: 'metrics', label: L('What one pod exposes', 'Một pod đưa ra những gì'), command: EXTENDED_CMD, run: () => `${shell(EXTENDED_CMD, cardinalityLines(exposedByUser(0, NOW)))}\n\n${shell(GREP_CMD, newestSeries(0, NOW, 4))}` },
    { id: 'alerts', label: L('Which alerts did fire, and where warnings go', 'Cảnh báo nào đã firing, và warning đi đâu'), command: ALERTS_CMD, run: () => `${shell(ALERTS_CMD, alertLines(world().down, NOW))}\n\n${shell(ROUTE_CMD, ['slack-alerts'])}` },
  ],
  fixes: [
    { id: 'raise-limit', label: L(`Set \`sample_limit: 0\` for the \`${JOB}\` job, so that its scrapes succeed again`, `Đặt \`sample_limit: 0\` cho job \`${JOB}\` để các lần scrape thành công trở lại`) },
    { id: 'labeldrop', label: L('Drop the label in Prometheus: `metric_relabel_configs` with `action: labeldrop`, `regex: user_id`', 'Bỏ label trong Prometheus: `metric_relabel_configs` với `action: labeldrop`, `regex: user_id`') },
    { id: 'or-zero', label: L('Add `or vector(0)` to the recording rules, so that the error ratio always has a value', 'Thêm `or vector(0)` vào các recording rule để tỷ lệ lỗi luôn có giá trị') },
    { id: 'absent-only', label: L(`Add an alert with \`severity: page\` on \`${ABSENT_EXPR}\``, `Thêm một cảnh báo \`severity: page\` trên \`${ABSENT_EXPR}\``) },
    { id: 'remove-label', label: L('Release 2.4.1 with `user_id` in the logs and spans instead of the metric, keep the limit, and page on `absent(…)`', 'Phát hành 2.4.1 với `user_id` nằm trong log và span thay vì metric, giữ giới hạn, và gọi người dựa trên `absent(…)`') },
  ],
  attempt(fixId) {
    if (!FIX_IDS.includes(fixId as Fix)) return { solved: false, trace: symptom(), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { trace, feedback } = attemptFix(fixId as Fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('The alert compares the error ratio with a threshold. Look at the ratio over the afternoon: is it low, or is it not there? Those are different answers.', 'Cảnh báo so tỷ lệ lỗi với một ngưỡng. Hãy xem tỷ lệ đó suốt buổi chiều: nó thấp, hay là nó không có? Đó là hai câu trả lời khác nhau.'),
    L('The targets were lost some minutes after the release, not at the release. What grows for a while and then hits something? Compare the scrape configuration with what a pod exposes.', 'Các target mất đi vài phút sau khi phát hành, không phải ngay lúc phát hành. Cái gì lớn dần một lúc rồi đụng trần? Hãy so cấu hình scrape với những gì một pod đưa ra.'),
    L('Two things went wrong: a label whose values never end, and a warning nobody reads. A fix has to stop the growth at its source, and make missing metrics reach a person.', 'Có hai thứ hỏng: một label có giá trị không bao giờ hết, và một warning không ai đọc. Cách sửa phải chặn sự phình to ngay tại nguồn, và làm cho việc mất metric tới được một con người.'),
  ],
  solution: L(
    `Release 2.4.0 added \`user_id\` to \`${METRIC}\`. A histogram costs ${SAMPLES_PER_SET} series per label combination, so every new customer added ${SAMPLES_PER_SET} lines to \`/metrics\`, and within minutes each pod was above \`sample_limit: ${SAMPLE_LIMIT}\`. Prometheus does not trim such a scrape, it fails it: \`up\` became 0 and every request series was marked stale. From then on the recording rules returned nothing, and nothing is never greater than a threshold, so \`${SLO_ALERT}\` stayed inactive through a 30-minute outage. (The ratio was already broken before that: at 14:05 it was \`NaN\`, because counters that appear with the value 1 and never move all have a rate of 0, and 0/0 is not above any threshold either.) \`TargetDown\` did fire, as a warning, into a channel where five other alerts had been sitting for up to two weeks. Take the label off the metric: a label may only have values you could list. The customer id belongs in log lines and span attributes. Keep the limit, because it did its job. And let \`absent(${COUNT}{job="${JOB}"})\` page: it catches a failed scrape, a target that service discovery lost and a renamed metric alike, where \`up == 0\` sees only the first.`,
    `Bản 2.4.0 thêm \`user_id\` vào \`${METRIC}\`. Một histogram tốn ${SAMPLES_PER_SET} series cho mỗi tổ hợp label, nên mỗi khách hàng mới thêm ${SAMPLES_PER_SET} dòng vào \`/metrics\`, và chỉ sau vài phút mỗi pod đã vượt \`sample_limit: ${SAMPLE_LIMIT}\`. Prometheus không cắt bớt một lần scrape như vậy mà coi là thất bại: \`up\` thành 0 và mọi series về request bị đánh dấu stale. Từ đó các recording rule không trả về gì, mà "không có gì" thì không bao giờ lớn hơn một ngưỡng, nên \`${SLO_ALERT}\` cứ inactive suốt 30 phút sự cố. (Thật ra tỷ lệ này đã hỏng từ trước đó: lúc 14:05 nó là \`NaN\`, vì các counter xuất hiện với giá trị 1 rồi không nhúc nhích đều có rate bằng 0, mà 0/0 cũng không vượt ngưỡng nào cả.) \`TargetDown\` thật ra có firing, ở mức warning, vào một kênh chat nơi năm cảnh báo khác đã nằm đó tới hai tuần. Hãy bỏ label này khỏi metric: một label chỉ nên có những giá trị mà bạn liệt kê ra được. Mã khách hàng thuộc về dòng log và attribute của span. Hãy giữ giới hạn, vì nó đã làm đúng việc. Và để \`absent(${COUNT}{job="${JOB}"})\` gọi người: nó bắt được cả lần scrape thất bại, target mà service discovery đánh mất, lẫn metric bị đổi tên, trong khi \`up == 0\` chỉ thấy trường hợp đầu.`,
  ),
};
