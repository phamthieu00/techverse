import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { APP, NAMESPACE, table, terminalPanel, yamlPanel } from '../cluster-harbor/kube';
import { at, type Clock } from '../gitops-tower/argo';
import { addSeries, append, compile, markStale, runRule, seconds, valueOf, type AlertRun, type Labels, type Tsdb } from './promql';
import { ALERTMANAGER, BUDGET, budgetSpent, burnCondition, burnRate, hhmm, JOB, num, ON_CALL, pct, PERIOD_S, PROMETHEUS, ratioLines, recorded, roll, rulesYaml, utc, type AlertYaml, type Window } from './story';

/**
 * The lab: one page-worthy alert for checkout-api's 99.9% SLO, tried against
 * two days of traffic. The learner picks the windows and burn rates; the model
 * scrapes generated counters every 15 seconds, runs the recording rules and the
 * alert every minute, and evaluates the expression exactly as it is shown.
 *
 * Simplified: 50 requests per second around the clock, the three pods merged
 * into one series per status code, and Alertmanager reduced to its `group_wait`
 * of 30 seconds.
 */

const RPS = 50;
const SCRAPE_S = 15;
const EVAL_S = 60;
const GROUP_WAIT_S = 30;
const METRIC = 'http_requests_total';
const BASELINE = 0.0002;

export type LongWindow = '5m' | '1h' | '6h';
export type Burn = '1' | '6' | '14.4';
export type Hold = '0m' | '5m' | '1h';

export interface AlertSettings {
  long1: LongWindow;
  burn1: Burn;
  /** The second window pair, joined with `or`. */
  long2: LongWindow | 'none';
  burn2: Burn;
  short: boolean;
  holdFor: Hold;
  absent: boolean;
}

export const LONG_WINDOWS: readonly LongWindow[] = ['5m', '1h', '6h'];
export const BURNS: readonly Burn[] = ['1', '6', '14.4'];
export const HOLDS: readonly Hold[] = ['0m', '5m', '1h'];

/** One twelfth of the long window, but never less than four scrape intervals. */
const SHORT: Readonly<Record<LongWindow, Window>> = { '5m': '1m', '1h': '5m', '6h': '30m' };
const WINDOWS: readonly Window[] = ['1m', '5m', '30m', '1h', '6h'];

export function alertSettings(config: LabConfig): AlertSettings {
  const pick = <T extends string>(options: readonly T[], value: unknown, fallback: T) => options.find((option) => option === value) ?? fallback;
  return {
    long1: pick(LONG_WINDOWS, config.long1, '5m'),
    burn1: pick(BURNS, config.burn1, '1'),
    long2: pick([...LONG_WINDOWS, 'none' as const], config.long2, 'none'),
    burn2: pick(BURNS, config.burn2, '6'),
    short: config.short === true,
    holdFor: pick(HOLDS, config.holdFor, '5m'),
    absent: config.absent === true,
  };
}

// --- Two days of traffic -------------------------------------------------------------------------

interface Incident {
  start: Clock;
  end: Clock;
  ratio: number;
}

const START = at(20, 18, 0);
const RESTART: Incident = { start: at(21, 3, 0), end: at(21, 3, 10), ratio: 0.03 };
const EXPORT: Incident = { start: at(21, 13, 0), end: at(21, 13, 45), ratio: 0.01 };
const OUTAGE: Incident = { start: at(21, 20, 30), end: at(21, 21, 10), ratio: 0.2 };
const SLOW: Incident = { start: at(22, 8, 0), end: at(22, 16, 0), ratio: 0.009 };
const GONE = at(22, 18, 0);
const END = at(22, 19, 0);

const costOf = ({ start, end, ratio }: Incident) => budgetSpent(ratio, end - start);

const errorRatio = (t: Clock) => [RESTART, EXPORT, OUTAGE, SLOW].find(({ start, end }) => t > start && t <= end)?.ratio ?? BASELINE;

/** The scraped counters plus what the recording rules make of them. Built once: it never changes. */
let recordedDays: Tsdb | undefined;
function twoDays(): Tsdb {
  if (recordedDays) return recordedDays;
  const db: Tsdb = new Map();
  const ok = addSeries(db, METRIC, { job: JOB, code: '200' });
  const failed = addSeries(db, METRIC, { job: JOB, code: '500' });
  // The process has been up for a while, so the counters do not start at zero.
  let good = 48_211_904;
  let bad = 9_642;
  for (let t = START; t < GONE; t += SCRAPE_S) {
    const requests = RPS * SCRAPE_S * (0.97 + 0.06 * roll(`rps:${t}`));
    const errors = requests * errorRatio(t);
    good += requests - errors;
    bad += errors;
    append(ok, t, Math.floor(good));
    append(failed, t, Math.floor(bad));
  }
  // At 18:00 service discovery drops the target, and Prometheus marks its series stale.
  for (const series of [ok, failed]) markStale(series, GONE);

  for (const window of WINDOWS) {
    const ratio = compile(ratioLines(METRIC, window).join(' '));
    const series = addSeries(db, recorded(window), { job: JOB });
    let present = false;
    for (let now = START + EVAL_S; now <= END; now += EVAL_S) {
      const v = ratio(db, now)[0]?.v;
      if (v !== undefined) append(series, now, v);
      else if (present) markStale(series, now);
      present = v !== undefined;
    }
  }
  recordedDays = db;
  return db;
}

const conditions = new Map<string, (now: Clock) => boolean>();

/** One window pair, evaluated at every rule evaluation of the two days. */
function condition(lines: string[]): (now: Clock) => boolean {
  const expr = lines.join(' ');
  const known = conditions.get(expr);
  if (known) return known;
  const db = twoDays();
  const run = compile(expr);
  const hits = new Set<Clock>();
  for (let now = START + EVAL_S; now <= END; now += EVAL_S) if (run(db, now).length > 0) hits.add(now);
  const test = (now: Clock) => hits.has(now);
  conditions.set(expr, test);
  return test;
}

// --- The rule ------------------------------------------------------------------------------------

const ALERT = 'CheckoutErrorBudgetBurn';
const ABSENT_ALERT = 'CheckoutMetricsAbsent';
const ABSENT_EXPR = [`absent(${METRIC}{job="${JOB}"})`];
const LABELS: Labels = { job: JOB };

function pairsOf(s: AlertSettings): string[][] {
  const pair = (long: LongWindow, burn: Burn) => burnCondition(long, burn, s.short ? SHORT[long] : undefined);
  return [pair(s.long1, s.burn1), ...(s.long2 === 'none' ? [] : [pair(s.long2, s.burn2)])];
}

function windowsOf(s: AlertSettings): Window[] {
  const longs = s.long2 === 'none' ? [s.long1] : [s.long1, s.long2];
  return WINDOWS.filter((window) => longs.some((long) => long === window || (s.short && SHORT[long] === window)));
}

export function ruleFile(s: AlertSettings): { yaml: string; rules: number } {
  const recording = windowsOf(s).map((window) => ({ record: recorded(window), expr: ratioLines(METRIC, window) }));
  const wrap = (lines: string[]) => (lines.length === 1 ? lines : ['(', ...lines.map((line) => `  ${line}`), ')']);
  const pairs = pairsOf(s);
  const expr = pairs.flatMap((lines, index) => [...(index > 0 ? ['or'] : []), ...(pairs.length === 1 ? lines : wrap(lines))]);
  const alerts: AlertYaml[] = [
    { name: ALERT, expr, ...(s.holdFor === '0m' ? {} : { holdFor: s.holdFor }), severity: 'page', summary: 'checkout-api is spending its error budget too fast' },
    ...(s.absent ? [{ name: ABSENT_ALERT, expr: ABSENT_EXPR, holdFor: '5m', severity: 'page', summary: 'checkout-api has no request metrics, so its SLO alert is blind' }] : []),
  ];
  return { yaml: rulesYaml('checkout-slo', recording, alerts), rules: recording.length + alerts.length };
}

interface Result {
  burn: AlertRun[];
  blind: AlertRun[];
}

function evaluateRules(s: AlertSettings): Result {
  const pairs = pairsOf(s).map(condition);
  const burn = runRule({ active: (now) => (pairs.some((test) => test(now)) ? [LABELS] : []), holdFor: seconds(s.holdFor) }, START + EVAL_S, END, EVAL_S);
  const missing = condition(ABSENT_EXPR);
  const blind = s.absent ? runRule({ active: (now) => (missing(now) ? [LABELS] : []), holdFor: 300 }, START + EVAL_S, END, EVAL_S) : [];
  return { burn, blind };
}

/** The first run that started firing in the period. */
const firedIn = (runs: readonly AlertRun[], from: Clock, to: Clock) => runs.find(({ firedAt }) => firedAt !== undefined && firedAt >= from && firedAt < to);

/** When the pager rings: Alertmanager waits `group_wait` for related alerts first. */
const pagedAt = (run: AlertRun) => (run.firedAt ?? 0) + GROUP_WAIT_S;

// --- The trace -----------------------------------------------------------------------------------

const API: TraceNode = { id: 'api', kind: 'service', label: same(APP), caption: L(`namespace ${NAMESPACE} · 50 req/s · SLO 99.9%`, `namespace ${NAMESPACE} · 50 req/s · SLO 99,9%`), position: { x: 260, y: 0 } };
const LAB_NODES: TraceNode[] = [API, PROMETHEUS, ALERTMANAGER, ON_CALL];
const LAB_LINKS: TraceLink[] = [
  { id: 'prom-api', a: 'prom', b: 'api', label: 'GET /metrics' },
  { id: 'prom-am', a: 'prom', b: 'am', label: 'POST /api/v2/alerts' },
  { id: 'am-oncall', a: 'am', b: 'oncall', label: L('page', 'gọi người') },
];

/** The windows of the rule, as error ratio and burn rate at one moment. */
function burnPanel(s: AlertSettings, now: Clock): StatePanel {
  const db = twoDays();
  const rows = windowsOf(s).map((window) => {
    const ratio = valueOf(db, `${recorded(window)}{job="${JOB}"}`, now);
    return [recorded(window), ratio === undefined ? L('no data', 'không có dữ liệu') : ratio.toFixed(5), ratio === undefined ? '-' : `${burnRate(ratio).toFixed(1)}x`];
  });
  return { id: 'burn', nodeId: 'prom', title: L(`Error ratio and burn rate at ${hhmm(now)}`, `Tỷ lệ lỗi và burn rate lúc ${hhmm(now)}`), columns: ['record', L('ratio', 'tỷ lệ lỗi'), 'burn rate'], rows };
}

function alertPanel(name: string, run: AlertRun): StatePanel {
  const rows = [['Alertname', 'Starts At', 'Summary', 'State'], [name, utc(run.firedAt ?? run.activeAt), name === ALERT ? 'checkout-api is spending its error budget too fast' : 'checkout-api has no request metrics, so its SLO alert is blind', 'active']];
  return terminalPanel('am', 'amtool alert query', table(rows, 2), 'amtool');
}

function page(t: TraceBuilder, name: string, run: AlertRun, status: 'success' | 'error', detail: LocalizedText): void {
  t.hop('prom', 'am', {
    duration: 200,
    title: L(`${hhmm(run.firedAt ?? 0)} ${name} is firing`, `${hhmm(run.firedAt ?? 0)} ${name} chuyển sang firing`),
    detail: L(
      `The expression first returned a result at ${hhmm(run.activeAt)}. Prometheus sends the alert to Alertmanager and keeps sending it for as long as it fires.`,
      `Biểu thức trả về kết quả lần đầu lúc ${hhmm(run.activeAt)}. Prometheus gửi cảnh báo tới Alertmanager, và gửi lại đều đặn chừng nào nó còn firing.`,
    ),
    state: [alertPanel(name, run)],
  });
  t.hop('am', 'oncall', { duration: GROUP_WAIT_S * 1000, status, title: L('The pager rings', 'Máy nhắn tin đổ chuông'), detail });
}

function verdict(facts: { quiet: boolean; outage: boolean; resolved: boolean; slow: boolean; blind: boolean }): LabCheckResult[] {
  const noise = pct(costOf(RESTART) + costOf(EXPORT));
  return [
    { id: 'quiet', label: L('Nobody is paged for the rolling restart or the export job','Không ai bị gọi vì đợt khởi động lại hay vì job export'), passed: facts.quiet, detail: L(`Together they cost ${noise.en} of the month's budget.`, `Cả hai cộng lại chỉ tốn ${noise.vi} budget của tháng.`) },
    { id: 'outage', label: L('The outage pages someone within 8 minutes', 'Sự cố khiến có người được gọi trong vòng 8 phút'), passed: facts.outage },
    { id: 'resolved', label: L('That page is over within 45 minutes of the fix', 'Cảnh báo đó tắt trong vòng 45 phút sau khi sửa xong'), passed: facts.resolved },
    { id: 'slow', label: L('The slow burn pages before 6% of the budget is gone', 'Đợt cháy chậm khiến có người được gọi trước khi mất 6% budget'), passed: facts.slow },
    { id: 'blind', label: L('Someone is paged when the metrics disappear', 'Có người được gọi khi metric biến mất'), passed: facts.blind },
  ];
}

function runBurnLab(s: AlertSettings): Trace {
  const { burn, blind } = evaluateRules(s);
  const { yaml, rules } = ruleFile(s);
  const t = traceBuilder({ id: 'observability-burn-lab', title: L('One alert, two days of production', 'Một cảnh báo, hai ngày production'), nodes: LAB_NODES, links: LAB_LINKS, lanes: LAB_NODES.map((node) => node.id) });

  t.local('prom', {
    duration: 300,
    title: L('The rule file you wrote', 'File rule bạn đã viết'),
    detail: L(
      `Prometheus runs this group every minute. The budget is ${pct(BUDGET).en} of requests over 30 days: at ${RPS} requests per second, ${num(BUDGET * PERIOD_S * RPS).en} failed requests, or ${num((BUDGET * PERIOD_S) / 60, 1).en} minutes of complete outage.`,
      `Prometheus chạy nhóm rule này mỗi phút. Budget là ${pct(BUDGET).vi} số request trong 30 ngày: với ${RPS} request mỗi giây, đó là ${num(BUDGET * PERIOD_S * RPS).vi} request lỗi, hay ${num((BUDGET * PERIOD_S) / 60, 1).vi} phút sập hoàn toàn.`,
    ),
    state: [yamlPanel('prom', same('checkout-slo.rules.yml'), yaml), terminalPanel('prom', 'promtool check rules checkout-slo.rules.yml', ['Checking checkout-slo.rules.yml', `  SUCCESS: ${rules} rules found`], 'check')],
  });

  // --- Two things nobody should wake up for ---------------------------------------------
  const noises: { incident: Incident; until: Clock; phase: LocalizedText; title: LocalizedText; detail: LocalizedText }[] = [
    {
      incident: RESTART,
      until: EXPORT.start,
      phase: L('Mon 03:00 A rolling restart', 'Thứ Hai 03:00 Khởi động lại lần lượt'),
      title: L('3% errors for 10 minutes', '3% lỗi trong 10 phút'),
      detail: L(`Nodes are patched and pods move. It heals by itself and costs ${pct(costOf(RESTART)).en} of the budget.`, `Các node được vá và pod phải chuyển chỗ. Nó tự lành, và tốn ${pct(costOf(RESTART)).vi} budget.`),
    },
    {
      incident: EXPORT,
      until: OUTAGE.start,
      phase: L('Mon 13:00 The export job', 'Thứ Hai 13:00 Job export'),
      title: L('1% errors for 45 minutes', '1% lỗi trong 45 phút'),
      detail: L(`A reporting job slows the database down, as it does every day. It costs ${pct(costOf(EXPORT)).en} of the budget. That is worth a ticket, not a phone call.`, `Một job báo cáo làm chậm cơ sở dữ liệu, như mọi ngày. Nó tốn ${pct(costOf(EXPORT)).vi} budget. Chuyện này đáng một ticket, không đáng một cuộc gọi.`),
    },
  ];
  for (const { incident, until, phase, title, detail } of noises) {
    t.phase(phase);
    t.hop('prom', 'api', { duration: 300, title, detail, state: [burnPanel(s, incident.end)] });
    const run = firedIn(burn, incident.start, until);
    if (run) {
      page(t, ALERT, run, 'error', L('Someone gets up, looks, and finds nothing to do. After a few of these, people stop looking.', 'Có người phải dậy, xem, và không thấy gì để làm. Sau vài lần như vậy, người ta thôi không xem nữa.'));
    } else {
      t.local('prom', { duration: 100, status: 'success', title: L('No page', 'Không ai bị gọi'), detail: L('No window pair is above its threshold for long enough.', 'Không cặp cửa sổ nào vượt ngưỡng đủ lâu.') });
    }
  }

  // --- The outage -----------------------------------------------------------------------
  t.phase(L('Mon 20:30 A real outage', 'Thứ Hai 20:30 Sự cố thật'));
  const outage = firedIn(burn, OUTAGE.start, SLOW.start);
  const outageDelay = outage ? pagedAt(outage) - OUTAGE.start : undefined;
  const outageOk = outageDelay !== undefined && outageDelay <= 8 * 60;
  t.hop('prom', 'api', {
    duration: 300,
    status: 'error',
    title: L('20% of requests fail', '20% request lỗi'),
    detail: L(`That is a burn rate of ${num(burnRate(OUTAGE.ratio)).en}: the whole month's budget would last 3.6 hours. The team fixes it at ${hhmm(OUTAGE.end)}, after 40 minutes and ${pct(costOf(OUTAGE)).en} of the budget.`, `Đó là burn rate ${num(burnRate(OUTAGE.ratio)).vi}: budget của cả tháng chỉ đủ cho 3,6 giờ. Đội xử lý xong lúc ${hhmm(OUTAGE.end)}, sau 40 phút và ${pct(costOf(OUTAGE)).vi} budget.`),
    state: [burnPanel(s, OUTAGE.start + 300)],
  });
  if (outage && outageDelay !== undefined) {
    page(
      t,
      ALERT,
      outage,
      outageOk ? 'success' : 'error',
      L(`${num(outageDelay / 60, 1).en} minutes after the first errors.${outageOk ? '' : ' Customers noticed first.'}`, `${num(outageDelay / 60, 1).vi} phút sau những lỗi đầu tiên.${outageOk ? '' : ' Khách hàng đã phát hiện trước.'}`),
    );
  } else {
    t.local('prom', { duration: 100, status: 'error', title: L('No page at all', 'Không ai được gọi'), detail: L('The outage was over before the rule had been true for long enough. Support found out from customers.', 'Sự cố đã kết thúc trước khi rule đúng đủ lâu. Bộ phận hỗ trợ biết tin từ khách hàng.') });
  }
  // Every run that was still firing when the fix went out has to end soon after it.
  const lingering = burn.filter(({ firedAt, endedAt }) => firedAt !== undefined && firedAt < SLOW.start && (endedAt ?? END) > OUTAGE.end);
  const over = Math.max(OUTAGE.end, ...lingering.map(({ endedAt }) => endedAt ?? END));
  const overAfter = over - OUTAGE.end;
  const resolved = outage !== undefined && overAfter <= 45 * 60;
  if (outage) {
    t.local('prom', {
      duration: 100,
      wait: overAfter * 1000,
      status: resolved ? 'success' : 'error',
      title: L(`Resolved ${num(overAfter / 60).en} minutes after the fix`, `Hết cảnh báo ${num(overAfter / 60).vi} phút sau khi sửa xong`),
      detail: s.short
        ? L('The short window forgets the outage quickly, and `and` needs both windows to be true. The slower pair, if there is one, decides when it ends.', 'Cửa sổ ngắn quên sự cố rất nhanh, mà `and` đòi cả hai cửa sổ cùng đúng. Nếu có cặp chậm hơn thì cặp đó quyết định lúc kết thúc.')
        : resolved
          ? L('This window is short enough to forget the outage by itself.', 'Cửa sổ này đủ ngắn để tự quên sự cố.')
          : L('Without a short window the alert keeps firing until the outage has slid out of the long one. Whoever is on call cannot tell whether the fix worked.', 'Không có cửa sổ ngắn, cảnh báo cứ firing cho tới khi sự cố trượt ra khỏi cửa sổ dài. Người trực không biết được bản sửa đã có tác dụng hay chưa.'),
      state: [burnPanel(s, over)],
    });
  }

  // --- The slow burn --------------------------------------------------------------------
  t.phase(L('Tue 08:00 A slow burn', 'Thứ Ba 08:00 Cháy chậm'));
  const slow = firedIn(burn, SLOW.start, GONE);
  const spent = slow ? budgetSpent(SLOW.ratio, Math.min(pagedAt(slow), SLOW.end) - SLOW.start) : costOf(SLOW);
  const slowOk = slow !== undefined && spent < 0.06;
  t.hop('prom', 'api', {
    duration: 300,
    title: L('0.9% errors for 8 hours', '0,9% lỗi trong 8 giờ'),
    detail: L(`A bad cache node fails a few requests, all day. No graph looks alarming, but at a burn rate of 9 it costs ${pct(costOf(SLOW)).en} of the month in one shift.`, `Một node cache hỏng làm lỗi vài request, suốt cả ngày. Không biểu đồ nào trông đáng sợ, nhưng với burn rate 9, một ca trực đã tốn ${pct(costOf(SLOW)).vi} budget của tháng.`),
    state: [burnPanel(s, SLOW.start + 4 * 3600)],
  });
  if (slow) {
    page(t, ALERT, slow, slowOk ? 'success' : 'error', L(`${pct(spent).en} of the monthly budget is gone by now.`, `Tới lúc này đã mất ${pct(spent).vi} budget của tháng.`));
  } else {
    t.local('prom', { duration: 100, status: 'error', title: L('Nobody hears about it', 'Không ai hay biết'), detail: L('The error ratio never reaches the threshold in any window of this rule.', 'Tỷ lệ lỗi không bao giờ chạm ngưỡng trong bất kỳ cửa sổ nào của rule này.') });
  }

  // --- The metrics disappear ------------------------------------------------------------
  t.phase(L('Tue 18:00 The metrics are gone', 'Thứ Ba 18:00 Metric biến mất'));
  const absent = firedIn(blind, GONE, END + 1);
  t.hop('prom', 'api', {
    duration: 300,
    status: 'dropped',
    title: L('Service discovery finds no target', 'Service discovery không tìm thấy target nào'),
    detail: L(
      `Somebody renamed a label on the Service, so its ServiceMonitor selects nothing. There is no failed scrape, and no \`up\` series that could be 0. \`${recorded('5m')}\` has no data, and \`no data > ${BUDGET}\` returns nothing: to an alert that looks exactly like good health.`,
      `Ai đó đổi tên một label trên Service, nên ServiceMonitor không còn chọn được gì. Không có lần scrape nào thất bại, cũng không còn series \`up\` nào để bằng 0. \`${recorded('5m')}\` không có dữ liệu, mà \`không có dữ liệu > ${BUDGET}\` thì không trả về gì: với một cảnh báo, điều đó trông y hệt như mọi thứ đều khoẻ.`,
    ),
    state: [burnPanel(s, GONE + 600)],
  });
  if (absent) {
    page(t, ABSENT_ALERT, absent, 'success', L('`absent()` returns 1 when its selector matches nothing. It turns silence into a signal.', '`absent()` trả về 1 khi selector của nó không khớp gì. Nó biến sự im lặng thành tín hiệu.'));
  } else {
    t.local('prom', { duration: 100, status: 'error', title: L('Silence', 'Im lặng'), detail: L('From now on every outage goes unnoticed, and nothing says so.', 'Từ giờ mọi sự cố đều trôi qua mà không ai biết, và cũng không có gì báo điều đó.') });
  }

  const checks = verdict({ quiet: firedIn(burn, RESTART.start, OUTAGE.start) === undefined, outage: outageOk, resolved, slow: slowOk, blind: absent !== undefined });
  const ok = checks.every((check) => check.passed);
  const pages = [...burn, ...blind].filter(({ firedAt }) => firedAt !== undefined).length;
  return t.build(
    {
      ok,
      code: ok ? 'trusted' : 'not-yet',
      summary: {
        en: checks.map((check) => `${check.label.en}: ${check.passed ? 'yes' : 'no'}`).join(' · '),
        vi: checks.map((check) => `${check.label.vi}: ${check.passed ? 'có' : 'không'}`).join(' · '),
      },
    },
    {
      pages,
      outageDelayS: outageDelay ?? -1,
      resolvedAfterS: outage ? overAfter : -1,
      slowSpent: slow ? Number(spent.toFixed(4)) : -1,
      ...Object.fromEntries(checks.map((check) => [check.id, check.passed])),
    },
  );
}

const windowOptions = (values: readonly LongWindow[]) => values.map((value) => ({ value, label: same(value) }));
const burnOptions = [
  { value: '1', label: L('1 (error ratio above 0.1%)', '1 (tỷ lệ lỗi trên 0,1%)') },
  { value: '6', label: L('6 (above 0.6%)', '6 (trên 0,6%)') },
  { value: '14.4', label: L('14.4 (above 1.44%)', '14,4 (trên 1,44%)') },
];

export const burnLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'One alert that wakes people for the outage and for the slow burn, stays quiet for the small stuff, ends soon after the fix, and notices when it has gone blind.',
    'Một cảnh báo gọi người dậy vì sự cố thật và vì đợt cháy chậm, im lặng trước chuyện nhỏ, tắt sớm sau khi sửa xong, và nhận ra khi chính nó bị mù.',
  ),
  brief: L(
    `\`${APP}\` promises that 99.9% of requests succeed over 30 days, so its error budget is 0.1%. Write the alert that guards it, then replay two days: a 10-minute rolling restart, a 45-minute export job, a 40-minute outage, eight hours of 0.9% errors, and finally a renamed label that makes the metrics disappear. A **burn rate** of 1 uses the budget up in exactly 30 days. The defaults are the rule almost everyone writes first: error ratio over the SLO, for five minutes.`,
    `\`${APP}\` cam kết 99,9% request thành công trong 30 ngày, nên error budget của nó là 0,1%. Hãy viết cảnh báo bảo vệ cam kết đó, rồi phát lại hai ngày: một đợt khởi động lại lần lượt 10 phút, một job export 45 phút, một sự cố 40 phút, tám giờ với 0,9% lỗi, và cuối cùng là một label bị đổi tên làm metric biến mất. **Burn rate** bằng 1 tiêu hết budget trong đúng 30 ngày. Giá trị mặc định là rule mà hầu như ai cũng viết đầu tiên: tỷ lệ lỗi vượt SLO, trong năm phút.`,
  ),
  params: [
    { id: 'long1', kind: 'select', label: L('Window', 'Cửa sổ'), help: L('The range the error ratio is computed over.', 'Khoảng thời gian dùng để tính tỷ lệ lỗi.'), options: windowOptions(LONG_WINDOWS), default: '5m' },
    { id: 'burn1', kind: 'select', label: L('Burn rate threshold', 'Ngưỡng burn rate'), options: burnOptions, default: '1' },
    { id: 'long2', kind: 'select', label: L('Second window (or …)', 'Cửa sổ thứ hai (or …)'), help: L('Another condition in the same alert, joined with "or".', 'Thêm một điều kiện trong cùng cảnh báo, nối bằng "or".'), options: [{ value: 'none', label: L('(none)', '(không có)') }, ...windowOptions(LONG_WINDOWS)], default: 'none' },
    { id: 'burn2', kind: 'select', label: L('Its burn rate threshold', 'Ngưỡng burn rate của nó'), options: burnOptions, default: '6' },
    { id: 'short', kind: 'toggle', label: L('… and a short window (1/12 of each)', '… and một cửa sổ ngắn (1/12 mỗi cửa sổ)'), help: L('5m for 1h, 30m for 6h, 1m for 5m. Both must be above the threshold.', '5m cho 1h, 30m cho 6h, 1m cho 5m. Cả hai phải cùng vượt ngưỡng.'), default: false },
    { id: 'holdFor', kind: 'select', label: same('for:'), help: L('How long the expression must stay true before the alert fires.', 'Biểu thức phải đúng liên tục bao lâu thì cảnh báo mới firing.'), options: HOLDS.map((value) => ({ value, label: value === '0m' ? L('(not set)', '(không đặt)') : same(value) })), default: '5m' },
    { id: 'absent', kind: 'toggle', label: L('A second alert on absent()', 'Thêm một cảnh báo dùng absent()'), help: L('Pages when the request counter has no data for 5 minutes.', 'Gọi người khi bộ đếm request không có dữ liệu trong 5 phút.'), default: false },
  ],
  simulate: (config) => runBurnLab(alertSettings(config)),
  evaluate: (trace) => {
    const facts = trace.facts ?? {};
    return verdict({ quiet: facts.quiet === true, outage: facts.outage === true, resolved: facts.resolved === true, slow: facts.slow === true, blind: facts.blind === true });
  },
};
