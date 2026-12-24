import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, join, say } from '../../text';
import { columns, duration, durationText, percentText, spanId, traceId, traceparent, wallClock } from './services';

/**
 * `checkout-api` (Spring Boot, embedded Tomcat, 4 pods × 200 worker threads)
 * handles `POST /api/checkout` behind `edge-envoy` (route timeout 15 s, the
 * Envoy default). Each checkout calls, one after another on the request
 * thread: `inventory` (40 ms), `payments` (180 ms, the card is charged
 * here) and `loyalty` (30 ms) through a `RestTemplate` with no timeouts. The
 * mobile app retries a checkout once, 1 s after a 502, 503 or 504, without an
 * idempotency key.
 *
 * At 14:02 loyalty's database starts a reindex and every loyalty call takes
 * 25 s. Nothing fails; it is only slow. The model steps one second at a time
 * from 14:00 to 14:10 with 40 new checkouts a second: requests take a free
 * worker thread or wait in Tomcat's queue (up to `maxConnections`, 8192 per
 * pod), Envoy answers 504 once 15 s have passed since it sent the request,
 * and Tomcat still runs a request whose client has gone.
 *
 * Simplified: integer cohorts per second; service times are fixed; a request
 * holds its thread for the whole of its service time; Resilience4j's breaker
 * is evaluated on the last 100 loyalty calls with its default thresholds.
 */

export type BrownoutFix = 'scale-out' | 'gateway-timeout' | 'breaker-defaults' | 'idempotency-key' | 'isolate-loyalty';

interface Variant {
  pods: number;
  gatewayTimeoutS: number;
  idempotencyKey: boolean;
  isolate: boolean;
}

const BASE: Variant = { pods: 4, gatewayTimeoutS: 15, idempotencyKey: false, isolate: false };
const VARIANTS: Record<BrownoutFix, Variant> = {
  'scale-out': { ...BASE, pods: 8 },
  'gateway-timeout': { ...BASE, gatewayTimeoutS: 30 },
  'breaker-defaults': BASE,
  'idempotency-key': { ...BASE, idempotencyKey: true },
  'isolate-loyalty': { ...BASE, isolate: true },
};

const RATE = 40;
const THREADS = 200;
const MAX_CONNECTIONS = 8_192;
export const SLOW_FROM = 120;
export const END = 600;
export const WINDOW_FROM = 300;
const INVENTORY_S = 0.04;
const PAYMENTS_S = 0.18;
const OVERHEAD_S = 0.01;
const LOYALTY_FAST_S = 0.03;
const LOYALTY_SLOW_S = 25;
const LOYALTY_TIMEOUT_S = 0.5;
const OUTBOX_S = 0.005;
const BULKHEAD = 10;
const KEY_LOOKUP_S = 0.005;
const APP_RETRY_DELAY_S = 1;
const SLOW_CALL_S = 60;
const BREAKER_WINDOW = 100;

type Code = '201' | '409' | '503' | '504';

interface Waiting {
  arrival: number;
  n: number;
  retry: boolean;
  answered: boolean;
  originalEnd?: number;
}

interface Running {
  start: number;
  end: number;
  n: number;
  loyalty: number;
  retry: boolean;
}

interface Response {
  at: number;
  latency: number;
  n: number;
  code: Code;
  retry: boolean;
  /** When a worker thread picked the request up, if it had by the time of the response. */
  started?: number;
}

interface Sample {
  t: number;
  busy: number;
  queued: number;
}

export interface BrownoutRun {
  variant: Variant;
  responses: Response[];
  samples: Sample[];
  running: Running[];
  charges: number;
  chargeLog: { at: number; n: number }[];
  duplicates: number;
  duplicateLog: { at: number; n: number }[];
  firstDuplicate: number | undefined;
  saturatedAt: number | undefined;
  first504: number | undefined;
  fallbacks: number;
  bulkheadFull: number;
  loyaltyCalls: { done: number; seconds: number; n: number }[];
  successRate: number;
  p99: number;
}

const loyaltyLatency = (at: number) => (at >= SLOW_FROM ? LOYALTY_SLOW_S : LOYALTY_FAST_S);

const memo = new Map<string, BrownoutRun>();

export function runBrownout(fix?: BrownoutFix): BrownoutRun {
  const key = fix ?? 'none';
  const cached = memo.get(key);
  if (cached) return cached;
  const variant = fix ? VARIANTS[fix] : BASE;
  const timeout = variant.gatewayTimeoutS;
  const threads = variant.pods * THREADS;

  let waiting: Waiting[] = [];
  let running: Running[] = [];
  const retries = new Map<number, Waiting[]>();
  const responses: Response[] = [];
  const samples: Sample[] = [];
  const loyaltyCalls: BrownoutRun['loyaltyCalls'] = [];
  let charges = 0;
  let duplicates = 0;
  const duplicateLog: { at: number; n: number }[] = [];
  const chargeLog: { at: number; n: number }[] = [];
  let firstDuplicate: number | undefined;
  let saturatedAt: number | undefined;
  let first504: number | undefined;
  let fallbacks = 0;
  let bulkheadFull = 0;

  const respond = (response: Response) => {
    responses.push(response);
    if (response.code === '504' && first504 === undefined) first504 = response.at;
  };
  const scheduleRetry = (at: number, n: number, originalEnd: number | undefined) => {
    const when = Math.ceil(at) + APP_RETRY_DELAY_S;
    if (when >= END) return;
    retries.set(when, [...(retries.get(when) ?? []), { arrival: when, n, retry: true, answered: false, ...(originalEnd !== undefined ? { originalEnd } : {}) }]);
  };

  for (let t = 0; t < END; t += 1) {
    running = running.filter((portion) => portion.end > t);

    // Envoy gives up on requests still waiting for a thread.
    for (const portion of waiting) {
      if (!portion.answered && portion.arrival + timeout <= t) {
        portion.answered = true;
        respond({ at: portion.arrival + timeout, latency: timeout, n: portion.n, code: '504', retry: portion.retry });
        if (!portion.retry) scheduleRetry(portion.arrival + timeout, portion.n, undefined);
      }
    }

    const arrivals: Waiting[] = [{ arrival: t, n: RATE, retry: false, answered: false }, ...(retries.get(t) ?? [])];
    const room = variant.pods * MAX_CONNECTIONS - waiting.reduce((sum, portion) => sum + portion.n, 0);
    let left = Math.max(0, room);
    for (const arrival of arrivals) {
      const accepted = Math.min(left, arrival.n);
      left -= accepted;
      if (accepted < arrival.n) {
        const refused = arrival.n - accepted;
        respond({ at: t + 0.001, latency: 0.001, n: refused, code: '503', retry: arrival.retry });
        if (!arrival.retry) scheduleRetry(t, refused, undefined);
      }
      if (accepted > 0) waiting.push({ ...arrival, n: accepted });
    }

    let free = threads - running.reduce((sum, portion) => sum + portion.n, 0);
    // A bulkhead of 10 concurrent calls per pod, each held at most 500 ms, admits 20 calls per pod per second.
    let bulkheadRoom = (variant.pods * BULKHEAD) / LOYALTY_TIMEOUT_S;
    const next: Waiting[] = [];
    for (const portion of waiting) {
      if (free <= 0) {
        next.push(portion);
        continue;
      }
      const n = Math.min(free, portion.n);
      free -= n;
      if (n < portion.n) next.push({ ...portion, n: portion.n - n });
      const wait = t - portion.arrival;

      if (portion.retry && variant.idempotencyKey) {
        // The retry carries the original's Idempotency-Key: answered from the key store, nothing charged.
        const done = portion.originalEnd !== undefined && portion.originalEnd <= t;
        running.push({ start: t, end: t + KEY_LOOKUP_S, n, loyalty: 0, retry: true });
        if (!portion.answered) {
          const total = wait + KEY_LOOKUP_S;
          if (total <= timeout) respond({ at: t + KEY_LOOKUP_S, latency: total, n, code: done ? '201' : '409', retry: true, started: t });
          else respond({ at: portion.arrival + timeout, latency: timeout, n, code: '504', retry: true, started: t });
        }
        continue;
      }

      const raw = loyaltyLatency(t + INVENTORY_S + PAYMENTS_S);
      // Time the request spends in the loyalty call, and in its fallback.
      let loyalty = raw;
      let extra = 0;
      if (variant.isolate) {
        const admitted = Math.max(0, Math.min(n, Math.floor(bulkheadRoom)));
        bulkheadRoom -= admitted;
        bulkheadFull += n - admitted;
        if (admitted < n || raw > LOYALTY_TIMEOUT_S) {
          // BulkheadFullException or a read timeout: either way the award goes to the outbox.
          loyalty = admitted < n ? 0 : LOYALTY_TIMEOUT_S;
          extra = OUTBOX_S;
          fallbacks += n;
        }
      }
      const service = INVENTORY_S + PAYMENTS_S + loyalty + extra + OVERHEAD_S;
      const end = t + service;
      running.push({ start: t, end, n, loyalty, retry: portion.retry });
      if (loyalty > 0) loyaltyCalls.push({ done: t + INVENTORY_S + PAYMENTS_S + loyalty, seconds: loyalty, n });
      charges += n;
      chargeLog.push({ at: t, n });
      if (portion.retry) {
        // The retry is a new checkout: the card is charged again a few hundred milliseconds in.
        duplicates += n;
        duplicateLog.push({ at: t + INVENTORY_S + PAYMENTS_S, n });
        if (firstDuplicate === undefined) firstDuplicate = t + INVENTORY_S + PAYMENTS_S;
      }
      if (portion.answered) continue;
      const total = wait + service;
      if (total <= timeout) {
        respond({ at: t + service, latency: total, n, code: '201', retry: portion.retry, started: t });
      } else {
        respond({ at: portion.arrival + timeout, latency: timeout, n, code: '504', retry: portion.retry, started: t });
        if (!portion.retry) scheduleRetry(portion.arrival + timeout, n, end);
      }
    }
    waiting = next;
    // Saturated: requests are left waiting for a worker thread at the end of the second.
    if (saturatedAt === undefined && waiting.some((portion) => portion.n > 0)) saturatedAt = t;
    samples.push({ t, busy: running.filter((portion) => portion.start <= t && portion.end > t).reduce((sum, portion) => sum + portion.n, 0), queued: waiting.reduce((sum, portion) => sum + portion.n, 0) });
  }

  const window = responses.filter((response) => response.at >= WINDOW_FROM && response.at < END);
  const total = window.reduce((sum, response) => sum + response.n, 0);
  const ok = window.filter((response) => response.code === '201').reduce((sum, response) => sum + response.n, 0);
  const run: BrownoutRun = {
    variant,
    responses,
    samples,
    running,
    charges,
    chargeLog,
    duplicates,
    duplicateLog,
    firstDuplicate,
    saturatedAt,
    first504,
    fallbacks,
    bulkheadFull,
    loyaltyCalls,
    successRate: total === 0 ? 0 : ok / total,
    p99: quantile(window, 0.99),
  };
  memo.set(key, run);
  return run;
}

function quantile(responses: Response[], q: number): number {
  const sorted = [...responses].sort((a, b) => a.latency - b.latency);
  const total = sorted.reduce((sum, response) => sum + response.n, 0);
  let seen = 0;
  for (const response of sorted) {
    seen += response.n;
    if (seen >= q * total) return response.latency;
  }
  return 0;
}

export function brownoutVerdict(run: BrownoutRun) {
  const ok = run.successRate >= 0.99 && run.p99 < 2 && run.duplicates === 0;
  return { ok, code: ok ? 'isolated' : run.successRate >= 0.99 && run.duplicates === 0 ? 'slow' : run.duplicates > 0 ? 'double-charged' : 'failing' };
}

/** Resilience4j's default count-based breaker over the last 100 completed loyalty calls. */
export function breakerStats(run: BrownoutRun) {
  const done = run.loyaltyCalls.filter((call) => call.done <= END).sort((a, b) => a.done - b.done);
  let remaining = BREAKER_WINDOW;
  let slow = 0;
  for (let i = done.length - 1; i >= 0 && remaining > 0; i -= 1) {
    const call = done[i];
    if (!call) break;
    const n = Math.min(remaining, call.n);
    remaining -= n;
    if (call.seconds >= SLOW_CALL_S) slow += n;
  }
  const calls = BREAKER_WINDOW - remaining;
  return { calls, slowRate: calls === 0 ? 0 : (slow / calls) * 100, failureRate: 0, state: calls >= BREAKER_WINDOW && slow / calls >= 1 ? 'OPEN' : 'CLOSED' };
}

// --- Diagnostics (always the system as it is now) ------------------------------------------

const POD_NAMES = ['checkout-api-7c9f8d6b5-2xkqp', 'checkout-api-7c9f8d6b5-8hm4z', 'checkout-api-7c9f8d6b5-qv7rn', 'checkout-api-7c9f8d6b5-wd2jt'];
const ENVOY_DATE = '2026-12-23T';

function sumWhere(run: BrownoutRun, from: number, to: number, code: Code) {
  return run.responses.filter((response) => response.at >= from && response.at < to && response.code === code).reduce((sum, response) => sum + response.n, 0);
}

function envoyOutput(run: BrownoutRun): string {
  const counts: [Code, string][] = [
    ['504', 'UT'],
    ['201', '-'],
    ['409', '-'],
    ['503', 'UF'],
  ];
  const rows = counts
    .map(([code, flag]) => ({ code, flag, n: sumWhere(run, WINDOW_FROM, END, code) }))
    .filter((row) => row.n > 0)
    .sort((a, b) => b.n - a.n);
  const flags: Record<Code, string> = { '201': '-', '409': '-', '503': 'UF', '504': 'UT' };
  // Envoy logs a request when it finishes, so the last two lines are the last two responses.
  const lastTwo = run.responses
    .filter((response) => response.at >= WINDOW_FROM && response.at < END)
    .sort((a, b) => a.at - b.at)
    .slice(-2);
  const line = (response: Response, id: number) => {
    const flag = flags[response.code];
    const start = response.at - response.latency;
    const ms = Math.round(response.latency * 1000);
    const upstream = response.code === '504' ? '-' : String(ms - 1);
    const stamp = `${ENVOY_DATE}${wallClock(start)}.${String(Math.round((start % 1) * 1000)).padStart(3, '0')}Z`;
    return `[${stamp}] "POST /api/checkout HTTP/1.1" ${response.code} ${flag} 412 ${response.code === '504' ? 24 : 311} ${ms} ${upstream} "100.64.3.18" "ShopApp/7.12 (iOS 18.1)" "${traceId(900 + id).slice(0, 8)}-1f3c-4a7e-9b2d-${traceId(900 + id).slice(8, 20)}" "api.shop.example" "${response.code === '504' ? '10.0.5.31:8080' : '10.0.5.32:8080'}"`;
  };
  return [
    "$ kubectl logs deploy/edge-envoy --since=5m | grep '\"POST /api/checkout' | awk '{print $5, $6}' | sort | uniq -c | sort -rn",
    ...rows.map((row) => `${String(row.n).padStart(7)} ${row.code} ${row.flag}`),
    "$ kubectl logs deploy/edge-envoy --since=5m | grep '\"POST /api/checkout' | tail -n 2",
    ...(lastTwo.length > 0 ? lastTwo.map((response, i) => line(response, i + 1)) : ['(no output)']),
  ].join('\n');
}

function threadsOutput(run: BrownoutRun): string {
  const last = run.samples[run.samples.length - 1];
  const busy = Math.min(THREADS, Math.round((last?.busy ?? 0) / run.variant.pods));
  const metric = (name: string, value: number) => `{"name":"${name}","baseUnit":"threads","measurements":[{"statistic":"VALUE","value":${value.toFixed(1)}}],"availableTags":[{"tag":"name","values":["http-nio-8080"]}]}`;
  return [
    `$ kubectl exec ${POD_NAMES[0]} -- curl -s localhost:8080/actuator/metrics/tomcat.threads.busy`,
    metric('tomcat.threads.busy', busy),
    `$ kubectl exec ${POD_NAMES[0]} -- curl -s localhost:8080/actuator/metrics/tomcat.threads.config.max`,
    metric('tomcat.threads.config.max', THREADS),
    `$ kubectl top pod -l app=checkout-api`,
    ...columns([['NAME', 'CPU(cores)', 'MEMORY(bytes)'], ...POD_NAMES.map((name, i) => [name, `${busy >= THREADS ? 38 + i * 3 : 410 + i * 12}m`, `${busy >= THREADS ? 1460 + i * 17 : 690 + i * 9}Mi`])]),
  ].join('\n');
}

function phaseOf(portion: Running, now: number): string {
  const elapsed = now - portion.start;
  if (elapsed < INVENTORY_S) return 'com.shop.checkout.client.InventoryClient.reserve(InventoryClient.java:38)';
  if (elapsed < INVENTORY_S + PAYMENTS_S) return 'com.shop.checkout.client.PaymentsClient.charge(PaymentsClient.java:51)';
  if (elapsed < INVENTORY_S + PAYMENTS_S + portion.loyalty) return 'com.shop.checkout.client.LoyaltyClient.awardPoints(LoyaltyClient.java:42)';
  return 'com.shop.checkout.CheckoutService.complete(CheckoutService.java:97)';
}

function threadDumpOutput(run: BrownoutRun): string {
  const now = END - 0.5;
  const byFrame = new Map<string, number>();
  for (const portion of run.running) {
    if (portion.start > now || portion.end <= now) continue;
    const frame = portion.retry && run.variant.idempotencyKey && portion.loyalty === 0 && portion.end - portion.start < 0.01 ? 'com.shop.checkout.IdempotencyStore.lookup(IdempotencyStore.java:27)' : phaseOf(portion, now);
    byFrame.set(frame, (byFrame.get(frame) ?? 0) + portion.n);
  }
  // One pod's share, as `jcmd` runs inside one JVM.
  const rows = [...byFrame.entries()].map(([frame, n]): [string, number] => [frame, Math.round(n / run.variant.pods)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const busy = rows.reduce((sum, [, n]) => sum + n, 0);
  return [
    `$ kubectl exec ${POD_NAMES[0]} -- jcmd 1 Thread.print | grep -c '^"http-nio-8080-exec-'`,
    String(THREADS),
    `$ kubectl exec ${POD_NAMES[0]} -- jcmd 1 Thread.print | awk '/^"http-nio-8080-exec-/{t=1} t && /at com\\.shop\\./{print; t=0}' | sort | uniq -c | sort -rn`,
    ...(rows.length > 0 ? rows.map(([frame, n]) => `${String(Math.min(n, THREADS)).padStart(7)} \tat ${frame}`) : ['(no output)']),
    `$ kubectl exec ${POD_NAMES[0]} -- jcmd 1 Thread.print | grep -A6 '"http-nio-8080-exec-17"'`,
    ...(busy > 0 && rows[0]?.[0].includes('LoyaltyClient')
      ? [
          '"http-nio-8080-exec-17" #63 daemon prio=5 os_prio=0 cpu=912.51ms elapsed=21604.18s tid=0x00007f3a4c01e800 nid=0x5b runnable  [0x00007f39f8bfd000]',
          '   java.lang.Thread.State: RUNNABLE',
          '\tat sun.nio.ch.Net.poll(java.base@17.0.13/Native Method)',
          '\tat sun.nio.ch.NioSocketImpl.park(java.base@17.0.13/NioSocketImpl.java:191)',
          '\tat sun.nio.ch.NioSocketImpl.implRead(java.base@17.0.13/NioSocketImpl.java:309)',
          '\tat sun.nio.ch.NioSocketImpl.read(java.base@17.0.13/NioSocketImpl.java:346)',
        ]
      : ['"http-nio-8080-exec-17" #63 daemon prio=5 os_prio=0 cpu=912.51ms elapsed=21604.18s tid=0x00007f3a4c01e800 nid=0x5b waiting on condition  [0x00007f39f8bfd000]', '   java.lang.Thread.State: WAITING (parking)']),
  ].join('\n');
}

function traceOutput(run: BrownoutRun): string {
  const failed = [...run.responses].reverse().find((response) => response.code === '504' && !response.retry && response.started !== undefined);
  const trace = traceId(4242);
  const search = `$ curl -s "http://tempo:3200/api/search?tags=service.name%3Dedge-envoy%20http.status_code%3D504&limit=1" | jq -r '.traces[0].traceID'`;
  if (!failed || failed.started === undefined) return [search, '(no output)'].join('\n');
  const arrival = failed.at - failed.latency;
  const queuedMs = Math.round((failed.started - arrival) * 1000);
  const loyalty = loyaltyLatency(failed.started + INVENTORY_S + PAYMENTS_S);
  const serverMs = (INVENTORY_S + PAYMENTS_S + loyalty + OVERHEAD_S) * 1000;
  const rows = [
    ['SPAN', 'SERVICE', 'START', 'DURATION', 'STATUS'],
    ['ingress POST /api/checkout', 'edge-envoy', '+0 ms', duration(failed.latency * 1000), 'Error (504 UT)'],
    ['POST /api/checkout', 'checkout-api', `+${queuedMs} ms`, duration(serverMs), 'Unset (201, client gone)'],
    ['POST /v1/reservations', 'checkout-api', `+${queuedMs + 1} ms`, duration(INVENTORY_S * 1000), 'Unset (200)'],
    ['POST /v1/charges', 'checkout-api', `+${queuedMs + 41} ms`, duration(PAYMENTS_S * 1000), 'Unset (201)'],
    ['POST /v1/points', 'checkout-api', `+${queuedMs + 221} ms`, duration(loyalty * 1000), 'Unset (200)'],
  ];
  return [
    search,
    trace,
    `$ curl -s "http://tempo:3200/api/traces/${trace}" | jq -r '…spans as name, service, start offset, duration, status…' | column -t -s $'\\t'`,
    ...columns(rows),
    `$ kubectl logs ${POD_NAMES[1]} | grep ${trace} | tail -n 1`,
    `2026-12-23T${wallClock(failed.started + serverMs / 1000)}.231Z  WARN 1 --- [http-nio-8080-exec-88] [${trace}-${spanId(4243)}] o.a.c.c.C.[.[.[/].[dispatcherServlet] : Failed to complete request: org.apache.catalina.connector.ClientAbortException: java.io.IOException: Broken pipe`,
    `# outbound header on the loyalty call: traceparent: ${traceparent(trace, spanId(4244))}`,
  ].join('\n');
}

function latencyOutput(run: BrownoutRun): string {
  const recent = run.loyaltyCalls.filter((call) => call.done > END - 60 && call.done <= END);
  const loyaltyMax = recent.reduce((max, call) => Math.max(max, call.seconds), 0);
  const completed = recent.reduce((sum, call) => sum + call.n, 0) / 60;
  const started = run.chargeLog.filter((charge) => charge.at >= END - 60 && charge.at < END).reduce((sum, charge) => sum + charge.n, 0) / 60;
  // 2026-12-23T14:10:00Z
  const at = `@[1798035000]`;
  return [
    `$ promtool query instant http://prometheus:9090 'max by (uri) (http_client_requests_seconds_max{application="checkout-api"})'`,
    `{uri="/v1/charges"} => ${(PAYMENTS_S + 0.031).toFixed(3)} ${at}`,
    `{uri="/v1/points"} => ${(loyaltyMax === 0 ? LOYALTY_SLOW_S : loyaltyMax + 0.004).toFixed(3)} ${at}`,
    `{uri="/v1/reservations"} => ${(INVENTORY_S + 0.012).toFixed(3)} ${at}`,
    `$ promtool query instant http://prometheus:9090 'sum by (uri, status) (rate(http_client_requests_seconds_count{application="checkout-api"}[1m]))'`,
    `{status="201", uri="/v1/charges"} => ${started.toFixed(2)} ${at}`,
    `{status="200", uri="/v1/points"} => ${completed.toFixed(2)} ${at}`,
    `{status="200", uri="/v1/reservations"} => ${started.toFixed(2)} ${at}`,
  ].join('\n');
}

function configOutput(): string {
  return [
    `$ kubectl exec ${POD_NAMES[0]} -- cat /app/config/application.yaml`,
    'server:',
    '  tomcat:',
    '    threads:',
    '      max: 200            # default',
    '    accept-count: 100     # default',
    '    max-connections: 8192 # default',
    'shop:',
    '  clients:',
    '    inventory: { base-url: http://inventory:8080, read-timeout: 2s }',
    '    payments:  { base-url: http://payments:8080,  read-timeout: 5s }',
    '    loyalty:   { base-url: http://loyalty:8080 }',
    "$ grep -rn -A3 'loyaltyRestTemplate' src/main/java/com/shop/checkout/client/ClientConfig.java",
    '41:  @Bean RestTemplate loyaltyRestTemplate(RestTemplateBuilder builder, ClientProps props) {',
    '42-    return builder.rootUri(props.loyalty().baseUrl()).build();',
    '43-  }',
    "$ grep -c resilience4j build.gradle.kts",
    '0',
  ].join('\n');
}

// --- Trace ---------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: L('Mobile app', 'Ứng dụng di động'), caption: L('retries once on 5xx', 'retry một lần khi gặp 5xx'), position: { x: 0, y: 140 } },
  { id: 'envoy', kind: 'loadbalancer', label: same('edge-envoy'), caption: 'route timeout', position: { x: 200, y: 140 } },
  { id: 'checkout', kind: 'service', label: same('checkout-api'), caption: 'Spring Boot · Tomcat', position: { x: 420, y: 140 } },
  { id: 'inventory', kind: 'service', label: same('inventory'), caption: '40 ms', position: { x: 660, y: 0 } },
  { id: 'payments', kind: 'service', label: same('payments'), caption: L('180 ms · charges the card', '180 ms · trừ tiền thẻ'), position: { x: 660, y: 140 } },
  { id: 'loyalty', kind: 'service', label: same('loyalty'), caption: L('points · non-critical', 'điểm thưởng · không quan trọng'), position: { x: 660, y: 280 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-envoy', a: 'app', b: 'envoy', label: 'HTTPS', logical: true },
  { id: 'envoy-checkout', a: 'envoy', b: 'checkout', label: 'HTTP/1.1', logical: true },
  { id: 'checkout-inventory', a: 'checkout', b: 'inventory', label: 'HTTP', logical: true },
  { id: 'checkout-payments', a: 'checkout', b: 'payments', label: 'HTTP', logical: true },
  { id: 'checkout-loyalty', a: 'checkout', b: 'loyalty', label: 'HTTP', logical: true },
];

const pct = percentText;

function minutePanel(run: BrownoutRun, t: number): StatePanel {
  const sample = run.samples[Math.min(t, END - 1)];
  const threads = run.variant.pods * THREADS;
  const from = t - 60;
  return {
    id: 'minute',
    title: say('{from}–{to}', '{from}–{to}', { from: wallClock(from), to: wallClock(t) }),
    rows: [
      { label: L('Tomcat threads busy', 'thread Tomcat đang bận'), value: `${Math.min(threads, sample?.busy ?? 0)} / ${threads}`, changed: (sample?.busy ?? 0) >= threads },
      { label: L('waiting for a thread', 'đang chờ thread'), value: String(sample?.queued ?? 0), changed: (sample?.queued ?? 0) > 0 },
      { label: '201 Created', value: String(sumWhere(run, from, t, '201')) },
      { label: '504 UT (upstream timeout)', value: String(sumWhere(run, from, t, '504')), changed: sumWhere(run, from, t, '504') > 0 },
      { label: '409 Conflict', value: String(sumWhere(run, from, t, '409')) },
      { label: '503 UF', value: String(sumWhere(run, from, t, '503')) },
      { label: L('cards charged twice (total)', 'thẻ bị trừ tiền hai lần (tổng cộng)'), value: String(duplicatesUntil(run, t)), changed: duplicatesUntil(run, t) > 0 },
    ],
  };
}

function duplicatesUntil(run: BrownoutRun, t: number): number {
  return run.duplicateLog.filter((charge) => charge.at < t).reduce((sum, charge) => sum + charge.n, 0);
}

export function brownoutTrace(run: BrownoutRun, id: string): Trace {
  const t = traceBuilder({ id, title: L('Checkout stops answering', 'Checkout ngừng trả lời'), nodes: NODES, links: LINKS, lanes: ['app', 'envoy', 'checkout', 'inventory', 'payments', 'loyalty'] });
  const wait = (at: number) => Math.max(0, Math.round(at * 1000) - t.now);
  const { pods, gatewayTimeoutS, idempotencyKey, isolate } = run.variant;

  t.phase(L('14:00', '14:00'));
  t.hop('app', 'envoy', { duration: 20, title: same('POST /api/checkout'), detail: L('40 checkouts a second, normal for a weekday afternoon.', '40 lượt checkout mỗi giây, bình thường với một buổi chiều ngày thường.') });
  t.hop('envoy', 'checkout', {
    duration: 2,
    title: same('POST /api/checkout'),
    detail: say('Route timeout {s} s. `checkout-api` runs {pods} pods with 200 Tomcat worker threads each{extra}.', 'Route timeout {s} giây. `checkout-api` chạy {pods} pod, mỗi pod 200 worker thread của Tomcat{extra}.', {
      s: gatewayTimeoutS,
      pods,
      extra: isolate ? L('; loyalty sits behind a bulkhead of 10 calls per pod with a 500 ms timeout and a fallback', '; loyalty nằm sau một bulkhead 10 lời gọi mỗi pod, có timeout 500 ms và fallback') : idempotencyKey ? L('; the app now sends an `Idempotency-Key` with every checkout', '; ứng dụng giờ gửi `Idempotency-Key` kèm mỗi lượt checkout') : '',
    }),
  });
  t.hop('checkout', 'inventory', { duration: 40, status: 'success', title: same('POST /v1/reservations'), detail: L('Stock reserved.', 'Đã giữ hàng.') });
  t.hop('checkout', 'payments', { duration: 180, status: 'success', title: same('POST /v1/charges'), detail: L('The card is charged here, before loyalty is called.', 'Thẻ bị trừ tiền ở bước này, trước khi gọi loyalty.') });
  t.hop('checkout', 'loyalty', { duration: 30, status: 'success', title: same('POST /v1/points'), detail: L('Points for the order. Nice to have: nobody would cancel a purchase over missing points.', 'Cộng điểm cho đơn hàng. Có thì tốt: không ai huỷ mua hàng vì thiếu điểm.') });
  t.hop('envoy', 'app', { duration: 20, status: 'success', title: same('201 Created · 260 ms'), detail: L('Healthy.', 'Khoẻ mạnh.'), state: [minutePanel(run, 60)] });

  type Event = { at: number; order: number; emit: () => void };
  const events: Event[] = [];
  events.push({
    at: SLOW_FROM,
    order: 0,
    emit: () =>
      t.local('loyalty', {
        wait: wait(SLOW_FROM),
        status: 'error',
        title: L('Loyalty answers in 25 s', 'Loyalty trả lời sau 25 giây'),
        detail: L('Its database started a reindex. Every call still returns `200 OK`, just 25 s later. No error rate alarm fires anywhere.', 'Cơ sở dữ liệu của nó bắt đầu reindex. Mọi lời gọi vẫn trả về `200 OK`, chỉ có điều trễ 25 giây. Không cảnh báo tỉ lệ lỗi nào kêu.'),
      }),
  });
  if (isolate) {
    events.push({
      at: SLOW_FROM + 1,
      order: 1,
      emit: () =>
        t.hop('checkout', 'loyalty', {
          wait: wait(SLOW_FROM + 1),
          duration: 500,
          status: 'dropped',
          title: same('POST /v1/points · read timed out after 500 ms'),
          detail: L('The loyalty client gives up at 500 ms. The fallback writes the award to a `loyalty_outbox` table in the order’s transaction; a worker replays it when loyalty is healthy. The thread is free again within a second.', 'Client loyalty bỏ cuộc ở 500 ms. Fallback ghi phần thưởng vào bảng `loyalty_outbox` trong cùng transaction của đơn hàng; một worker sẽ phát lại khi loyalty khoẻ lại. Thread được giải phóng trong chưa tới một giây.'),
        }),
    });
  }
  if (run.saturatedAt !== undefined) {
    const at = run.saturatedAt;
    events.push({
      at,
      order: 2,
      emit: () =>
        t.local('checkout', {
          wait: wait(at),
          status: 'error',
          title: say('All {n} worker threads busy', 'Toàn bộ {n} worker thread đều bận', { n: pods * THREADS }),
          detail: say('Little’s law: 40 checkouts a second × 25.2 s each needs about 1,010 threads, and there are {n}. Every thread is parked in a socket read inside `LoyaltyClient.awardPoints`; new checkouts, including ones that never needed loyalty to be fast, wait in Tomcat’s queue.', 'Định luật Little: 40 lượt checkout mỗi giây × 25,2 giây mỗi lượt cần khoảng 1.010 thread, mà chỉ có {n}. Mọi thread đều đang nằm chờ đọc socket bên trong `LoyaltyClient.awardPoints`; các lượt checkout mới, kể cả những lượt chẳng cần loyalty phải nhanh, phải xếp hàng trong queue của Tomcat.', { n: pods * THREADS }),
          state: [minutePanel(run, Math.min(END, Math.ceil(at / 60) * 60))],
        }),
    });
  }
  if (run.first504 !== undefined) {
    const at = run.first504;
    events.push({
      at,
      order: 3,
      emit: () =>
        t.hop('envoy', 'app', {
          wait: wait(at),
          duration: 20,
          status: 'error',
          title: say('504 upstream request timeout · {s} s', '504 upstream request timeout · {s} giây', { s: gatewayTimeoutS }),
          detail: L('Envoy stops waiting. On the server the checkout carries on: the card has been charged and the order will be committed when loyalty finally answers. The user sees an error and the app retries.', 'Envoy thôi chờ. Ở phía server lượt checkout vẫn tiếp tục: thẻ đã bị trừ tiền và đơn hàng sẽ được commit khi loyalty cuối cùng cũng trả lời. Người dùng thấy lỗi và ứng dụng retry.'),
        }),
    });
  }
  if (run.firstDuplicate !== undefined) {
    const at = run.firstDuplicate;
    events.push({
      at,
      order: 4,
      emit: () =>
        t.local('payments', {
          wait: wait(at),
          status: 'error',
          title: L('Same basket, second charge', 'Cùng giỏ hàng, trừ tiền lần hai'),
          detail: L('The retry is a brand-new `POST /api/checkout`. Nothing tells `checkout-api` it is the same purchase, so `payments` charges the card again.', 'Lần retry là một `POST /api/checkout` hoàn toàn mới. Không có gì cho `checkout-api` biết đây là cùng một lượt mua, nên `payments` trừ tiền thẻ thêm lần nữa.'),
        }),
    });
  }
  for (let minute = 120; minute <= END; minute += 60) {
    events.push({
      at: minute,
      order: 5,
      emit: () => {
        const ok = sumWhere(run, minute - 60, minute, '201');
        const all = run.responses.filter((response) => response.at >= minute - 60 && response.at < minute).reduce((sum, response) => sum + response.n, 0);
        t.local('envoy', {
          wait: wait(minute),
          status: all > 0 && ok / all >= 0.99 ? 'success' : 'error',
          title: say('{clock} · {ok} of checkouts succeeded in the last minute', '{clock} · {ok} lượt checkout thành công trong phút vừa qua', { clock: wallClock(minute).slice(0, 5), ok: pct(all === 0 ? 0 : ok / all) }),
          detail: L('Envoy’s view of the last 60 seconds.', 'Góc nhìn của Envoy về 60 giây vừa qua.'),
          state: [minutePanel(run, minute)],
        });
      },
    });
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  let phase = '';
  for (const event of events) {
    const label = wallClock(event.at).slice(0, 5);
    if (label !== phase) {
      t.phase(same(label));
      phase = label;
    }
    event.emit();
  }

  const verdict = brownoutVerdict(run);
  const summary = join(
    say('From 14:05 to 14:10: {ok} of checkout responses were `201 Created`, p99 {p99}. {dups} customers were charged twice.', 'Từ 14:05 tới 14:10: {ok} phản hồi checkout là `201 Created`, p99 {p99}. {dups} khách hàng bị trừ tiền hai lần.', {
      ok: pct(run.successRate),
      p99: durationText(run.p99 * 1000),
      dups: digits(run.duplicates),
    }),
    run.fallbacks > 0 ? say('{n} loyalty awards were queued in the outbox for later.', '{n} lượt cộng điểm loyalty được xếp vào outbox để xử lý sau.', { n: digits(run.fallbacks) }) : undefined,
  );
  t.phase(L('14:10', '14:10'));
  t.local('checkout', { wait: wait(END) + 1, status: verdict.ok ? 'success' : 'error', title: L('Ten minutes in', 'Sau mười phút'), detail: summary, state: [minutePanel(run, END)] });
  return t.build(
    { ok: verdict.ok, code: verdict.code, summary },
    { successRate: Math.round(run.successRate * 10_000) / 10_000, p99Ms: Math.round(run.p99 * 1000), duplicates: run.duplicates, fallbacks: run.fallbacks, saturatedAt: run.saturatedAt ?? -1, bulkheadFull: run.bulkheadFull },
  );
}

// --- Challenge -----------------------------------------------------------------------------

const FEEDBACK: Record<BrownoutFix, (run: BrownoutRun) => LocalizedText> = {
  'scale-out': (run) =>
    say(
      'Twice the pods means 1,600 threads, more than the 1,010 that 40 checkouts a second at 25 s each would need, so for a minute nothing queues. But every checkout still takes 25 s, so Envoy still answers 504 at 15 s, the app retries, and the retries double the demand to about 2,000 threads. The new pods fill up too: {ok} success, p99 {p99}, {dups} double charges. Capacity cannot outrun a dependency with no timeout; it only changes how long it takes to fill.',
      'Gấp đôi số pod nghĩa là 1.600 thread, nhiều hơn 1.010 thread mà 40 lượt checkout mỗi giây, mỗi lượt 25 giây, cần tới, nên trong một phút không có gì phải xếp hàng. Nhưng lượt checkout nào cũng vẫn mất 25 giây, nên Envoy vẫn trả 504 ở giây 15, ứng dụng retry, và các lần retry làm nhu cầu tăng gấp đôi lên khoảng 2.000 thread. Các pod mới cũng đầy nốt: {ok} thành công, p99 {p99}, {dups} lượt trừ tiền hai lần. Thêm năng lực không thể chạy nhanh hơn một dependency không có timeout; nó chỉ thay đổi thời gian để bị lấp đầy.',
      { ok: pct(run.successRate), p99: durationText(run.p99 * 1000), dups: digits(run.duplicates) },
    ),
  'gateway-timeout': (run) =>
    say(
      'With 30 s at the edge, a checkout that takes 25.2 s can succeed, so for a moment some users get `201` after waiting half a minute. Meanwhile each one holds a thread for those 25 s: the pool is exhausted, the queue in front of it grows, and once queueing plus 25 s passes 30 s the 504s and retries come back. {ok} success, p99 {p99}. Raising the outer timeout makes every caller wait longer for an inner call that should have been cut short.',
      'Với 30 giây ở biên mạng, một lượt checkout mất 25,2 giây có thể thành công, nên trong chốc lát một số người dùng nhận `201` sau nửa phút chờ. Trong lúc đó mỗi lượt giữ một thread suốt 25 giây: pool cạn, hàng đợi trước nó dài ra, và khi thời gian xếp hàng cộng 25 giây vượt 30 giây thì 504 và retry quay trở lại. {ok} thành công, p99 {p99}. Nâng timeout bên ngoài chỉ bắt mọi bên gọi chờ lâu hơn cho một lời gọi bên trong lẽ ra phải bị cắt sớm.',
      { ok: pct(run.successRate), p99: durationText(run.p99 * 1000) },
    ),
  'breaker-defaults': (run) => {
    const stats = breakerStats(run);
    return say(
      'Resilience4j with its defaults opens on a 50 % failure rate or a 100 % slow-call rate, where “slow” means at least `slowCallDurationThreshold` = 60 s. Loyalty’s calls take 25 s and return 200: over the last {calls} calls the failure rate is {fail} % and the slow-call rate {slow} %. `resilience4j_circuitbreaker_state{name="loyalty",state="closed"} 1`. The breaker never sees a problem, and even if it opened, `CallNotPermittedException` with no fallback would fail every checkout. {ok} success.',
      'Resilience4j với cấu hình mặc định sẽ mở khi tỉ lệ lỗi đạt 50 % hoặc tỉ lệ lời gọi chậm đạt 100 %, trong đó “chậm” nghĩa là từ `slowCallDurationThreshold` = 60 giây trở lên. Các lời gọi loyalty mất 25 giây và trả về 200: trên {calls} lời gọi gần nhất, tỉ lệ lỗi là {fail} % và tỉ lệ chậm là {slow} %. `resilience4j_circuitbreaker_state{name="loyalty",state="closed"} 1`. Breaker không bao giờ thấy vấn đề, và kể cả nếu nó mở, `CallNotPermittedException` mà không có fallback sẽ làm hỏng mọi lượt checkout. {ok} thành công.',
      { calls: stats.calls, fail: decimal(stats.failureRate), slow: decimal(stats.slowRate), ok: pct(run.successRate) },
    );
  },
  'idempotency-key': (run) =>
    say(
      'Keep this change: with an `Idempotency-Key` the retry finds the original checkout still in progress and gets `409 Conflict` instead of charging the card again, so double charges drop to {dups}. But it treats a symptom of the 504s, not their cause. Checkouts still take 25 s, threads are still exhausted, and users still cannot pay: {ok} success, p99 {p99}.',
      'Hãy giữ thay đổi này: với `Idempotency-Key`, lần retry thấy lượt checkout gốc vẫn đang chạy và nhận `409 Conflict` thay vì trừ tiền thẻ thêm lần nữa, nên số lượt trừ tiền hai lần giảm còn {dups}. Nhưng nó chữa triệu chứng của 504, không phải nguyên nhân. Checkout vẫn mất 25 giây, thread vẫn cạn, và người dùng vẫn không thanh toán được: {ok} thành công, p99 {p99}.',
      { dups: digits(run.duplicates), ok: pct(run.successRate), p99: durationText(run.p99 * 1000) },
    ),
  'isolate-loyalty': (run) =>
    say(
      'Loyalty now has a 500 ms read timeout, at most 10 concurrent calls per pod, and a fallback that records the award in `loyalty_outbox` in the order’s own transaction. A checkout holds its thread for about 735 ms, so 40 a second need about 30 threads of 800. {ok} success, p99 {p99}, no 504s, no retries and no double charges; {n} awards wait in the outbox for loyalty to recover.',
      'Loyalty giờ có read timeout 500 ms, tối đa 10 lời gọi đồng thời mỗi pod, và một fallback ghi phần thưởng vào `loyalty_outbox` trong chính transaction của đơn hàng. Một lượt checkout giữ thread khoảng 735 ms, nên 40 lượt mỗi giây chỉ cần khoảng 30 trên 800 thread. {ok} thành công, p99 {p99}, không 504, không retry và không trừ tiền hai lần; {n} phần thưởng nằm chờ trong outbox cho tới khi loyalty hồi phục.',
      { ok: pct(run.successRate), p99: durationText(run.p99 * 1000), n: digits(run.fallbacks) },
    ),
};

const FIX_IDS = Object.keys(FEEDBACK) as BrownoutFix[];

export const loyaltyBrownout: ChallengeDefinition = {
  brief: L(
    'Since 14:02 checkout has been failing: the app shows “Something went wrong” after 15 seconds, and support is getting tickets from customers charged twice for one basket. Payments and inventory dashboards are green, no `checkout-api` deploy went out today, and its error log has no exceptions from payments or inventory. The only change anyone can find is that the loyalty team started a database reindex at 14:02.',
    'Từ 14:02 checkout liên tục thất bại: ứng dụng hiện “Đã xảy ra lỗi” sau 15 giây, và bộ phận hỗ trợ nhận ticket từ khách hàng bị trừ tiền hai lần cho một giỏ hàng. Dashboard của payments và inventory đều xanh, hôm nay không có lần deploy nào cho `checkout-api`, và log lỗi của nó không có exception nào từ payments hay inventory. Thay đổi duy nhất mà mọi người tìm được là nhóm loyalty bắt đầu reindex cơ sở dữ liệu lúc 14:02.',
  ),
  objective: L(
    'While loyalty stays slow, from 14:05 to 14:10: at least 99 % of checkouts return `201`, p99 latency under 2 s, and no customer is charged twice.',
    'Trong lúc loyalty vẫn chậm, từ 14:05 tới 14:10: ít nhất 99 % lượt checkout trả về `201`, p99 dưới 2 giây, và không khách hàng nào bị trừ tiền hai lần.',
  ),
  symptom: () => brownoutTrace(runBrownout(), 'backend-ms-loyalty-brownout'),
  diagnostics: [
    { id: 'envoy', label: L('Edge responses for checkout', 'Phản hồi của biên mạng cho checkout'), command: "kubectl logs deploy/edge-envoy | awk '{print $5, $6}' | uniq -c", run: () => envoyOutput(runBrownout()) },
    { id: 'threads', label: L('Tomcat worker threads', 'Worker thread của Tomcat'), command: 'curl localhost:8080/actuator/metrics/tomcat.threads.busy', run: () => threadsOutput(runBrownout()) },
    { id: 'thread-dump', label: L('Where the threads are', 'Các thread đang ở đâu'), command: 'jcmd 1 Thread.print', run: () => threadDumpOutput(runBrownout()) },
    { id: 'trace', label: L('A trace of one failed checkout', 'Trace của một lượt checkout thất bại'), command: 'curl tempo:3200/api/traces/<trace-id>', run: () => traceOutput(runBrownout()) },
    { id: 'latency', label: L('Outbound call latency by dependency', 'Độ trễ lời gọi ra ngoài theo dependency'), command: 'http_client_requests_seconds_max by (uri)', run: () => latencyOutput(runBrownout()) },
    { id: 'config', label: L('Server and client configuration', 'Cấu hình server và client'), command: 'cat application.yaml', run: () => configOutput() },
  ],
  fixes: [
    { id: 'scale-out', label: L('Scale `checkout-api` from 4 to 8 pods', 'Scale `checkout-api` từ 4 lên 8 pod') },
    { id: 'gateway-timeout', label: L('Raise the Envoy route timeout for `/api/checkout` from 15 s to 30 s', 'Tăng route timeout của Envoy cho `/api/checkout` từ 15 giây lên 30 giây') },
    { id: 'breaker-defaults', label: L('Wrap the loyalty call in a Resilience4j circuit breaker with default settings', 'Bọc lời gọi loyalty trong một circuit breaker Resilience4j với cấu hình mặc định') },
    { id: 'idempotency-key', label: L('Make the app send an `Idempotency-Key` with each checkout and have the server honour it', 'Cho ứng dụng gửi `Idempotency-Key` kèm mỗi lượt checkout và để server tôn trọng nó') },
    { id: 'isolate-loyalty', label: L('Give loyalty its own bulkhead (10 calls per pod), a 500 ms timeout and a fallback that queues the points in an outbox', 'Cho loyalty một bulkhead riêng (10 lời gọi mỗi pod), timeout 500 ms và một fallback xếp điểm vào outbox') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    const run = runBrownout(fix);
    const trace = brownoutTrace(run, `backend-ms-loyalty-brownout-${fix ?? 'none'}`);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FEEDBACK[fix](run) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Nothing is returning errors, yet every thread is busy. Ask the thread dump where they are waiting, and the client latency metric how long that call takes.', 'Không có gì trả lỗi, vậy mà thread nào cũng bận. Hãy hỏi thread dump xem chúng đang chờ ở đâu, và metric độ trễ client xem lời gọi đó mất bao lâu.'),
    L('Little’s law: threads in use = arrival rate × time each request holds a thread. Which term can you change without touching the loyalty team’s database?', 'Định luật Little: số thread đang dùng = tốc độ request đến × thời gian mỗi request giữ thread. Bạn đổi được vế nào mà không phải đụng tới cơ sở dữ liệu của nhóm loyalty?'),
    L('Loyalty points are not worth failing a purchase over. What should checkout do when loyalty does not answer in time, and how do you stop loyalty from taking every thread while it waits?', 'Điểm loyalty không đáng để làm hỏng một lượt mua hàng. Checkout nên làm gì khi loyalty không trả lời kịp, và làm sao để loyalty không chiếm hết thread trong lúc chờ?'),
  ],
  solution: L(
    'The loyalty client is a `RestTemplate` built with no timeouts, so each call waits as long as loyalty takes. When the reindex made loyalty answer in 25 s, every checkout held a Tomcat worker thread for 25 s: 40 checkouts a second need about 1,010 threads and the four pods have 800, so all of them ended up parked in `LoyaltyClient.awardPoints` and the rest of checkout, which was healthy, could not get a thread. Envoy answered 504 at 15 s while the server carried on, and because the card is charged before loyalty is called, the app’s automatic retry charged customers a second time. Slow is worse than down here: nothing failed, so no error-rate alarm fired, and Resilience4j’s defaults would only call a call slow at 60 s. More pods fill up in the same way once the retries arrive; a longer edge timeout makes users wait longer for the same exhaustion; an idempotency key stops the double charges (ship it as well) but not the brownout. The fix is to stop a non-critical dependency from holding the critical path: a short timeout on the loyalty call (500 ms, a few times its normal p99), a bulkhead so it can only ever occupy a few threads per pod, and a fallback that records the award in an outbox in the order’s transaction so a worker can replay it later. Then add the idempotency key, move loyalty off the request path entirely (an `OrderPlaced` event), and put a deadline on every remaining client.',
    'Client loyalty là một `RestTemplate` được tạo mà không có timeout nào, nên mỗi lời gọi chờ đúng bằng thời gian loyalty cần. Khi việc reindex khiến loyalty trả lời sau 25 giây, mỗi lượt checkout giữ một worker thread của Tomcat suốt 25 giây: 40 lượt checkout mỗi giây cần khoảng 1.010 thread trong khi bốn pod chỉ có 800, nên tất cả rốt cuộc đều nằm chờ trong `LoyaltyClient.awardPoints` và phần còn lại của checkout, vốn vẫn khoẻ, không giành được thread nào. Envoy trả 504 ở giây 15 trong khi server vẫn chạy tiếp, và vì thẻ bị trừ tiền trước khi gọi loyalty, lần retry tự động của ứng dụng đã trừ tiền khách hàng lần thứ hai. Ở đây chậm còn tệ hơn sập: không có gì lỗi, nên không cảnh báo tỉ lệ lỗi nào kêu, và cấu hình mặc định của Resilience4j chỉ coi một lời gọi là chậm khi tới 60 giây. Thêm pod thì cũng đầy theo cùng một cách khi các lần retry ập tới; timeout biên mạng dài hơn chỉ bắt người dùng chờ lâu hơn cho cùng một tình trạng cạn kiệt; idempotency key chặn được việc trừ tiền hai lần (hãy triển khai nó luôn) nhưng không chặn được sự cố. Cách sửa là không để một dependency không quan trọng giữ chân đường găng: một timeout ngắn cho lời gọi loyalty (500 ms, vài lần p99 bình thường của nó), một bulkhead để nó chỉ chiếm được vài thread mỗi pod, và một fallback ghi phần thưởng vào outbox trong transaction của đơn hàng để một worker phát lại sau. Sau đó thêm idempotency key, đưa loyalty ra khỏi đường xử lý request hẳn (qua một sự kiện `OrderPlaced`), và đặt deadline cho mọi client còn lại.',
  ),
};
