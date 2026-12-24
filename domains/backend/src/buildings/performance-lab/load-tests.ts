import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, join, percent, say } from '../../text';
import { seeded, terminal } from '../kafka-junction/kafka';
import { columns, duration, durationText, percentText } from '../microservice-district/services';
import { arrivalTimes, average, averageInside, countAt, exponential, latency, percentile, replay, type Plan, type Served, type Work } from './engine';

/**
 * One small service, `quote-api`: 8 workers, 10 ms of work per request on
 * average, so 800 requests a second at most. Three load tests:
 *
 * - `knee`: the same service at a rising arrival rate;
 * - `closed-loop`: 20 connections that wait for each answer (`hey`), while the
 *   service freezes for 3 s;
 * - `open-loop`: the same rate and the same freeze, but requests are sent on a
 *   fixed schedule (`vegeta`), the way independent users arrive.
 *
 * Every number comes from replaying the requests one by one.
 *
 * Simplified: service times are 2 ms plus an exponential part (many short, a
 * few long), nothing else in the service queues, the network takes no time,
 * and the client is never the bottleneck.
 */

export const WORKERS = 8;
export const SERVICE_MS = 10;
export const CAPACITY = (WORKERS / SERVICE_MS) * 1_000;
const SEED = 2_026;
/** No request takes less than this. */
const FLOOR_MS = 2;
const workTime = (random: () => number): number => FLOOR_MS + exponential(SERVICE_MS - FLOOR_MS, random);
const SERVICE: Plan = { pods: 1, pool: WORKERS, maxWaiting: Infinity, waitMs: Infinity, cores: WORKERS, contention: 0 };

const NODES: TraceNode[] = [
  { id: 'tester', kind: 'client', label: L('Load generator', 'Bộ tạo tải'), position: { x: 0, y: 100 } },
  { id: 'queue', kind: 'queue', label: L('Accept queue', 'Hàng đợi'), caption: L('first come, first served', 'đến trước, phục vụ trước'), position: { x: 260, y: 100 } },
  { id: 'api', kind: 'service', label: same('quote-api'), caption: say('{n} workers · {ms} ms each', '{n} worker · mỗi request {ms} ms', { n: WORKERS, ms: SERVICE_MS }), position: { x: 520, y: 100 } },
];

const LINKS: TraceLink[] = [
  { id: 'tester-queue', a: 'tester', b: 'queue', label: 'HTTP', logical: true },
  { id: 'queue-api', a: 'queue', b: 'api', logical: true },
  { id: 'api-tester', a: 'api', b: 'tester', logical: true },
];

const nodesFor = (caption: Label): TraceNode[] => NODES.map((node) => (node.id === 'tester' ? { ...node, caption } : node));
const LANES = ['tester', 'queue', 'api'];

// --- The knee ------------------------------------------------------------------------------

export const RATES = [400, 640, 720, 760, 784, 880] as const;
const RUN_S = 120;

export interface RateRun {
  rate: number;
  utilisation: number;
  mean: number;
  p50: number;
  p99: number;
  max: number;
  /** Requests inside the service, counted a hundred times a second. */
  inFlight: number;
}

const rateRuns = new Map<number, RateRun>();

export function runAt(rate: number): RateRun {
  const cached = rateRuns.get(rate);
  if (cached) return cached;
  const random = seeded(SEED);
  const work = arrivalTimes(rate, 0, RUN_S * 1_000, random).map((at, id): Work => ({ id, pod: 0, at, ioMs: 0, cpuMs: workTime(random) }));
  const { served } = replay(SERVICE, work);
  const times = served.map(latency);
  const run: RateRun = { rate, utilisation: rate / CAPACITY, mean: average(times), p50: percentile(times, 0.5), p99: percentile(times, 0.99), max: percentile(times, 1), inFlight: averageInside(served, RUN_S * 1_000, 10) };
  rateRuns.set(rate, run);
  return run;
}

const bar = (value: number, full: number, width = 24): string => (value > full ? `${'█'.repeat(width)}▶` : '█'.repeat(Math.max(1, Math.round((value / full) * width))));

function ratePanel(runs: RateRun[]): StatePanel {
  return {
    id: 'rates',
    title: L('The same service, more and more traffic', 'Cùng một service, lưu lượng tăng dần'),
    columns: [L('requests/s', 'request/giây'), L('busy', 'bận'), L('mean', 'trung bình'), 'p50', 'p99', L('in flight', 'đang trong hệ thống'), L('p99, drawn', 'p99, vẽ thành thanh')],
    rows: runs.map((run) => [String(run.rate), `${Math.round(run.utilisation * 100)}%`, duration(run.mean), duration(run.p50), duration(run.p99), run.inFlight.toFixed(1), bar(run.p99, 300)]),
  };
}

const RATE_NOTES: Record<(typeof RATES)[number], LocalizedText> = {
  400: L('Half the workers are idle at any moment, so almost nobody waits. The p99 is not queueing at all: it is the slowest work.', 'Lúc nào cũng có một nửa số worker rảnh, nên gần như không ai phải chờ. p99 lúc này không phải do xếp hàng, mà là những công việc vốn đã chậm.'),
  640: L('60 % more traffic, and the p99 has barely moved. This is where a team concludes that there is plenty of room left.', 'Lưu lượng tăng 60 %, mà p99 gần như đứng yên. Đây là lúc cả nhóm kết luận rằng vẫn còn dư sức.'),
  720: L('Only 80 requests a second more than before, and now a queue forms regularly. The median has almost doubled since the first run.', 'Chỉ thêm 80 request mỗi giây so với lần trước, và giờ hàng đợi hình thành thường xuyên. Trung vị đã gần gấp đôi lần chạy đầu.'),
  760: L('Another 40 a second. A free worker is now rare, so every random cluster of arrivals has to be paid for by waiting.', 'Thêm 40 request mỗi giây nữa. Giờ hiếm khi có worker rảnh, nên mỗi lần request tình cờ đến dồn là một lần phải trả giá bằng thời gian chờ.'),
  784: L('24 a second more, and the p99 more than doubles again. Nothing about the service has changed: the same code, the same 10 ms of work.', 'Thêm 24 request mỗi giây, và p99 lại tăng hơn gấp đôi. Bản thân service không đổi gì: vẫn mã đó, vẫn 10 ms công việc đó.'),
  880: L('More arrives than can be served, so the queue grows for as long as the test runs. This row has no steady state: test for twice as long and the latency doubles.', 'Request đến nhiều hơn mức phục vụ được, nên hàng đợi dài ra suốt thời gian chạy. Dòng này không có trạng thái ổn định: chạy lâu gấp đôi thì độ trễ cũng gấp đôi.'),
};

export function knee(): Trace {
  const runs = RATES.map(runAt);
  const t = traceBuilder({ id: 'backend-perf-knee', title: L('One service at six arrival rates', 'Một service ở sáu mức tải'), nodes: nodesFor(L('independent users', 'người dùng độc lập với nhau')), links: LINKS, lanes: LANES });
  runs.forEach((run, index) => {
    const over = run.utilisation > 1;
    t.phase(say('{p} % busy', 'Bận {p} %', { p: Math.round(run.utilisation * 100) }));
    t.hop('tester', 'queue', {
      duration: RUN_S * 1_000,
      title: say('{n} requests a second for two minutes', '{n} request mỗi giây trong hai phút', { n: run.rate }),
      detail:
        index === 0
          ? say('Requests arrive at random moments, as they do when users do not know about each other. With {w} workers and {ms} ms of work per request, the service can finish at most {c} a second.', 'Request đến vào những thời điểm ngẫu nhiên, như khi người dùng không biết gì về nhau. Với {w} worker và {ms} ms công việc mỗi request, service hoàn thành được nhiều nhất {c} request mỗi giây.', { w: WORKERS, ms: SERVICE_MS, c: CAPACITY })
          : over
            ? say('{n} arrive every second, and at most {c} can leave.', 'Mỗi giây có {n} request đến, mà chỉ tối đa {c} request rời đi được.', { n: run.rate, c: CAPACITY })
            : say('{n} of a possible {c} a second.', '{n} trên mức tối đa {c} mỗi giây.', { n: run.rate, c: CAPACITY }),
    });
    t.local('api', {
      status: over ? 'error' : run.p99 > 100 ? 'info' : 'success',
      title: say('p50 {p50} · p99 {p99}', 'p50 {p50} · p99 {p99}', { p50: durationText(run.p50), p99: durationText(run.p99) }),
      detail: join(
        RATE_NOTES[run.rate as (typeof RATES)[number]],
        over
          ? undefined
          : say('Little’s law holds: {rate}/s × {mean} ms = {law} requests inside, and simply counting them gives {seen} on average.', 'Định luật Little đúng ở đây: {rate}/giây × {mean} ms = {law} request bên trong, còn đếm trực tiếp thì trung bình được {seen}.', { rate: run.rate, mean: decimal(Math.round(run.mean * 10) / 10), law: decimal(Math.round((run.rate * run.mean) / 100) / 10), seen: decimal(Math.round(run.inFlight * 10) / 10) }),
      ),
      state: [ratePanel(runs.slice(0, index + 1))],
    });
  });

  const at = (rate: (typeof RATES)[number]) => runAt(rate);
  const summary = say(
    'From 50 % to 80 % busy, 240 more requests a second cost {a} of p99. From 95 % to 98 %, 24 more cost {b}. Utilisation says how close you are to the edge; the percentiles say what it costs.',
    'Từ mức bận 50 % lên 80 %, thêm 240 request mỗi giây làm p99 tăng {a}. Từ 95 % lên 98 %, chỉ thêm 24 request đã làm p99 tăng {b}. Mức sử dụng cho biết bạn gần mép vực tới đâu; các phân vị cho biết cái giá phải trả.',
    { a: durationText(at(640).p99 - at(400).p99), b: durationText(at(784).p99 - at(760).p99) },
  );
  t.phase(L('Result', 'Kết quả'));
  t.local('api', { status: 'success', title: L('Latency is a curve, not a number', 'Độ trễ là một đường cong, không phải một con số'), detail: summary, state: [ratePanel(runs)] });
  return t.build({ ok: true, code: 'knee', summary }, Object.fromEntries(runs.map((run) => [`p99At${run.rate}`, Math.round(run.p99)])));
}

// --- One freeze, two testers ---------------------------------------------------------------

export const FREEZE = { from: 12_000, to: 15_000 };
const TEST_MS = 30_000;
export const TEST_RATE = 400;
const CONNECTIONS = 20;
/** `hey -q 20`: each connection takes at most one tick every 50 ms. */
const TICK_MS = (CONNECTIONS / TEST_RATE) * 1_000;

export type Model = 'closed' | 'open';

const stalls = new Map<Model, Served[]>();

export function runStall(model: Model): Served[] {
  const cached = stalls.get(model);
  if (cached) return cached;
  const random = seeded(SEED);
  const plan: Plan = { ...SERVICE, freeze: FREEZE };
  const gap = 1_000 / TEST_RATE;
  let served: Served[];
  if (model === 'open') {
    const work = Array.from({ length: (TEST_MS / 1_000) * TEST_RATE }, (_, id): Work => ({ id, pod: 0, at: id * gap, ioMs: 0, cpuMs: workTime(random) }));
    served = replay(plan, work).served;
  } else {
    let id = 0;
    const owner = new Map<number, number>();
    const usedTick = Array.from({ length: CONNECTIONS }, () => 0);
    const send = (connection: number, at: number): Work | undefined => {
      if (at >= TEST_MS) return undefined;
      const work: Work = { id, pod: 0, at, ioMs: 0, cpuMs: workTime(random) };
      owner.set(id, connection);
      id += 1;
      return work;
    };
    const first = Array.from({ length: CONNECTIONS }, (_, connection) => send(connection, connection * gap)).filter((work): work is Work => work !== undefined);
    served = replay(plan, first, (done) => {
      // The ticker keeps one missed tick and drops the rest, so a connection never catches up after a long wait.
      const connection = owner.get(done.id) ?? 0;
      const fired = Math.floor((done.doneAt - connection * gap) / TICK_MS);
      const used = usedTick[connection] ?? 0;
      usedTick[connection] = Math.max(fired, used + 1);
      return send(connection, fired > used ? done.doneAt : connection * gap + (used + 1) * TICK_MS);
    }).served;
  }
  stalls.set(model, served);
  return served;
}

export interface Report {
  requests: number;
  mean: number;
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
  slow: number;
}

export function reportOf(served: Served[]): Report {
  const times = served.map(latency);
  const at = (q: number) => percentile(times, q);
  return { requests: times.length, mean: average(times), p50: at(0.5), p90: at(0.9), p95: at(0.95), p99: at(0.99), max: at(1), slow: times.filter((ms) => ms > 1_000).length };
}

const seconds = (ms: number) => (ms / 1_000).toFixed(4);

/** What `hey` prints. Its template uses tabs; here they are already expanded to 8 columns. */
export function heyOutput(served: Served[]): string[] {
  const times = served.map(latency);
  const slowest = percentile(times, 1);
  const fastest = Math.min(...times);
  const total = Math.max(...served.map((item) => item.doneAt));
  const row = (label: string, value: string) => `  ${label}`.padEnd(16) + value;
  const marks = Array.from({ length: 11 }, (_, i) => (i === 10 ? slowest : fastest + ((slowest - fastest) / 10) * i));
  const counts = marks.map((mark, i) => times.filter((ms) => ms <= mark && (i === 0 || ms > (marks[i - 1] as number))).length);
  const most = Math.max(...counts);
  return [
    'Summary:',
    row('Total:', `${seconds(total)} secs`),
    row('Slowest:', `${seconds(slowest)} secs`),
    row('Fastest:', `${seconds(fastest)} secs`),
    row('Average:', `${seconds(average(times))} secs`),
    row('Requests/sec:', ((times.length / total) * 1_000).toFixed(4)),
    '',
    'Response time histogram:',
    ...marks.map((mark, i) => `${`  ${(mark / 1_000).toFixed(3)} [${counts[i]}]`.padEnd(16)}|${'■'.repeat(Math.floor(((counts[i] as number) * 40 + most / 2) / most))}`),
    '',
    'Latency distribution:',
    ...[10, 25, 50, 75, 90, 95, 99].map((p) => `  ${p}% in ${seconds(percentile(times, p / 100))} secs`),
    '',
    'Status code distribution:',
    `  [200] ${times.length} responses`,
  ];
}

/** A Go duration rounded to the next smaller unit, as vegeta prints it. */
const goDuration = (ms: number): string => (ms >= 1_000 ? `${Number((ms / 1_000).toFixed(3))}s` : `${Number(ms.toFixed(3))}ms`);
const QUOTE_BYTES = 214;

/** What `vegeta report` prints. */
export function vegetaOutput(served: Served[]): string[] {
  const report = reportOf(served);
  const attack = Math.max(...served.map((item) => item.at));
  const last = served[served.length - 1];
  const wait = last ? latency(last) : 0;
  const fastest = Math.min(...served.map(latency));
  return [
    ...columns([
      ['Requests', '[total, rate, throughput]', `${report.requests}, ${((report.requests / attack) * 1_000).toFixed(2)}, ${((report.requests / (attack + wait)) * 1_000).toFixed(2)}`],
      ['Duration', '[total, attack, wait]', [attack + wait, attack, wait].map(goDuration).join(', ')],
      ['Latencies', '[min, mean, 50, 90, 95, 99, max]', [fastest, report.mean, report.p50, report.p90, report.p95, report.p99, report.max].map(goDuration).join(', ')],
      ['Bytes In', '[total, mean]', `${report.requests * QUOTE_BYTES}, ${QUOTE_BYTES.toFixed(2)}`],
      ['Bytes Out', '[total, mean]', '0, 0.00'],
      ['Success', '[ratio]', '100.00%'],
      ['Status Codes', '[code:count]', `200:${report.requests}`],
    ]),
    'Error Set:',
  ];
}

function secondsPanel(served: Served[], until: number): StatePanel {
  const rows: string[][] = [];
  for (let second = 10; second < until; second += 1) {
    const sent = served.filter((item) => item.at >= second * 1_000 && item.at < (second + 1) * 1_000);
    const answered = served.filter((item) => item.doneAt >= second * 1_000 && item.doneAt < (second + 1) * 1_000).length;
    const worst = percentile(sent.map(latency), 1);
    rows.push([`${second} s`, String(sent.length), String(answered), sent.length === 0 ? '-' : duration(worst), sent.length === 0 ? '' : bar(worst, 3_200)]);
  }
  return { id: 'seconds', title: L('Second by second', 'Theo từng giây'), columns: [L('second', 'giây'), L('sent', 'đã gửi'), L('answered', 'đã trả lời'), L('slowest of those sent', 'chậm nhất trong số đã gửi'), ''], rows };
}

function comparePanel(): StatePanel {
  const closed = reportOf(runStall('closed'));
  const open = reportOf(runStall('open'));
  const row = (name: Label, read: (report: Report) => number, print: (value: number) => string) => [name, print(read(closed)), print(read(open))];
  const count = (value: number) => String(value);
  return {
    id: 'compare',
    title: L('Two reports about the same 30 seconds', 'Hai bản báo cáo về cùng 30 giây'),
    columns: ['', L('closed (hey)', 'mô hình đóng (hey)'), L('open (vegeta)', 'mô hình mở (vegeta)')],
    rows: [
      row(L('requests sent', 'request đã gửi'), (r) => r.requests, count),
      row(L('mean', 'trung bình'),(r) => r.mean, duration),
      row('p50', (r) => r.p50, duration),
      row('p90', (r) => r.p90, duration),
      row('p99', (r) => r.p99, duration),
      row(L('max', 'lớn nhất'), (r) => r.max, duration),
      row(L('over 1 s', 'trên 1 giây'),(r) => r.slow, count),
    ],
  };
}

function stallTrace(model: Model): Trace {
  const served = runStall(model);
  const report = reportOf(served);
  const users = reportOf(runStall('open'));
  const closed = model === 'closed';
  const sentIn = (from: number, to: number) => served.filter((item) => item.at >= from && item.at < to);
  const during = sentIn(FREEZE.from, FREEZE.to).length;
  const planned = ((FREEZE.to - FREEZE.from) / 1_000) * TEST_RATE;
  const before = served.filter((item) => item.doneAt < FREEZE.from).map(latency);
  const waiting = countAt(served, FREEZE.to - 0.001);
  const stuck = waiting.waiting + waiting.running;
  // The queue is gone when a request once more finds a free worker.
  const drainedAt = served.find((item) => item.at >= FREEZE.to && item.startedAt === item.at)?.at ?? TEST_MS;
  const t = traceBuilder({
    id: `backend-perf-${model}`,
    title: closed ? L('A load test that waits for its answers', 'Bài test tải biết chờ câu trả lời') : L('A load test that keeps its schedule', 'Bài test tải giữ đúng lịch gửi'),
    nodes: nodesFor(closed ? say('hey · {n} connections', 'hey · {n} kết nối', { n: CONNECTIONS }) : `vegeta · ${TEST_RATE}/s`),
    links: LINKS,
    lanes: LANES,
  });
  const until = (ms: number) => Math.max(0, ms - t.now);

  t.phase(L('Second 0 to 12: a normal day', 'Giây 0 tới 12: một ngày bình thường'));
  t.hop('tester', 'queue', {
    duration: FREEZE.from - 100,
    title: same(closed ? `hey -z 30s -c ${CONNECTIONS} -q ${TEST_RATE / CONNECTIONS}` : `vegeta attack -rate=${TEST_RATE} -duration=30s`),
    detail: closed
      ? say('A **closed** model: {c} connections, each sending {q} requests a second and never more than one at a time. Together {r} a second, half of what the service can do.', 'Mô hình **đóng** (closed model): {c} kết nối, mỗi kết nối gửi {q} request mỗi giây và không bao giờ gửi quá một request cùng lúc. Tổng cộng {r} mỗi giây, bằng một nửa khả năng của service.', { c: CONNECTIONS, q: TEST_RATE / CONNECTIONS, r: TEST_RATE })
      : say('An **open** model: one request every {g} ms, whatever happened to the previous ones. Users behave like this: they do not know that others are waiting.', 'Mô hình **mở** (open model): cứ {g} ms gửi một request, bất kể các request trước ra sao. Người dùng thật cũng vậy: họ không biết người khác đang phải chờ.', { g: decimal(1_000 / TEST_RATE) }),
  });
  t.hop('api', 'tester', { duration: 10, status: 'success', title: say('200 OK · p99 {p99}', '200 OK · p99 {p99}', { p99: durationText(percentile(before, 0.99)) }), detail: L('So far both kinds of test would report the same.', 'Tới lúc này, cả hai kiểu test đều cho kết quả như nhau.') });

  t.phase(L('Second 12 to 15: the freeze', 'Giây 12 tới 15: đứng hình'));
  t.local('api', { wait: until(FREEZE.from), status: 'error', title: L('A full garbage collection stops everything', 'Một lần full GC làm mọi thứ đứng lại'), detail: L('For three seconds no worker makes progress. It could just as well be a table lock, a disk that stalls or a failover.', 'Suốt ba giây, không worker nào nhích được. Nguyên nhân cũng có thể là một table lock, một ổ đĩa bị nghẽn hay một lần failover.') });
  t.hop('tester', 'queue', {
    duration: FREEZE.to - FREEZE.from - 100,
    status: closed ? 'info' : 'delivered',
    title: say('{n} requests sent in 3 s', '{n} request được gửi trong 3 giây', { n: digits(during) }),
    detail: closed
      ? say('Every connection sends one request, gets no answer and falls silent. {m} of the {p} requests it had planned are never sent, so nobody ever measures how long they would have waited. The tester has politely stopped looking at the worst moment: **coordinated omission**.', 'Mỗi kết nối gửi một request, không nhận được câu trả lời rồi im lặng. {m} trên {p} request theo kế hoạch không bao giờ được gửi, nên không ai đo được chúng sẽ phải chờ bao lâu. Bộ tạo tải đã lịch sự ngừng quan sát đúng vào lúc tệ nhất: đó là **coordinated omission**.', { m: digits(planned - during), p: digits(planned) })
      : say('The schedule does not care. All {p} requests go out on time and pile up in the queue, each with its own clock running.', 'Lịch gửi không quan tâm chuyện đó. Cả {p} request đều đi đúng giờ và dồn lại trong hàng đợi, mỗi request có đồng hồ riêng đang chạy.', { p: digits(planned) }),
    state: [secondsPanel(served, 15)],
  });

  t.phase(L('From second 15: catching up', 'Từ giây 15: chạy bù'));
  t.hop('api', 'tester', {
    wait: until(FREEZE.to),
    duration: Math.max(1, Math.round(drainedAt - FREEZE.to)),
    status: 'info',
    title: say('{n} requests were stuck inside', '{n} request bị kẹt bên trong', { n: digits(stuck) }),
    detail: closed
      ? say('One per connection. They are answered within {d}, and the test carries on as if nothing had happened.', 'Mỗi kết nối một request. Chúng được trả lời trong vòng {d}, và bài test chạy tiếp như chưa có chuyện gì.', { d: durationText(drainedAt - FREEZE.to) })
      : say('The service works at full speed, {c} a second, but {r} more arrive every second. The queue is only empty after another {d}: a 3 s freeze hurts for much longer than 3 s.', 'Service chạy hết công suất, {c} request mỗi giây, nhưng mỗi giây lại có thêm {r} request đến. Phải thêm {d} nữa hàng đợi mới cạn: 3 giây đứng hình gây đau lâu hơn 3 giây nhiều.', { c: CAPACITY, r: TEST_RATE, d: durationText(drainedAt - FREEZE.to) }),
    state: [secondsPanel(served, 21)],
  });

  t.phase(L('The report', 'Báo cáo'));
  t.local('tester', {
    wait: until(TEST_MS),
    title: say('p99 {p99}, max {max}', 'p99 {p99}, tối đa {max}', { p99: durationText(report.p99), max: durationText(report.max) }),
    detail: closed
      ? say('{slow} slow answers among {n} are {share}, too few to reach the 99th percentile. The only trace of the freeze is the `Slowest` line and an average that is a little higher.', '{slow} câu trả lời chậm trong {n} chỉ là {share}, quá ít để chạm tới phân vị 99. Dấu vết duy nhất của lần đứng hình là dòng `Slowest` và một giá trị trung bình nhích lên chút ít.', { slow: report.slow, n: digits(report.requests), share: percentText(report.slow / report.requests) })
      : say('{slow} of {n} requests took longer than a second. The median still says {p50}: half of the users noticed nothing at all.', '{slow} trên {n} request mất hơn một giây. Trung vị vẫn là {p50}: một nửa người dùng không hề nhận ra điều gì.', { slow: digits(report.slow), n: digits(report.requests), p50: durationText(report.p50) }),
    state: [
      closed
        ? terminal('report', 'tester', L('What hey prints', 'hey in ra gì'), `hey -z 30s -c ${CONNECTIONS} -q ${TEST_RATE / CONNECTIONS} http://quote-api:8080/quote`, heyOutput(served))
        : terminal('report', 'tester', L('What vegeta prints', 'vegeta in ra gì'), `echo "GET http://quote-api:8080/quote" | vegeta attack -rate=${TEST_RATE} -duration=30s | vegeta report`, vegetaOutput(served)),
    ],
  });
  // A report is honest here if its p99 is at least in the neighbourhood of what independent users saw.
  const ok = report.p99 >= users.p99 / 2;
  const summary = ok
    ? say('p99 {p99}: {pct} of the requests met the freeze or its queue. Same service, same 3 s, same rate as the closed test, and a report that agrees with the users.', 'p99 {p99}: {pct} số request gặp phải lần đứng hình hoặc hàng đợi của nó. Cùng service, cùng 3 giây, cùng mức tải với bài test đóng, và một bản báo cáo khớp với trải nghiệm của người dùng.', { p99: durationText(report.p99), pct: percentText(served.filter((item) => latency(item) > 100).length / served.length) })
    : say('The report says p99 {p99}. Users who arrive on their own would have seen {users}. Nothing in the tool is broken; it answered a different question.', 'Báo cáo ghi p99 {p99}. Người dùng tự đến theo ý mình thì đã thấy {users}. Công cụ không hỏng gì cả; nó chỉ trả lời một câu hỏi khác.', { p99: durationText(report.p99), users: durationText(users.p99) });
  t.local('tester', { status: ok ? 'success' : 'error', title: ok ? L('The report matches what users felt', 'Báo cáo khớp với điều người dùng cảm nhận') : L('The report hides the freeze', 'Báo cáo che mất lần đứng hình'), detail: summary, state: [comparePanel()] });
  return t.build({ ok, code: ok ? 'honest' : 'coordinated-omission', summary }, { requests: report.requests, p99: Math.round(report.p99), max: Math.round(report.max), slow: report.slow, omitted: planned - during, slowShare: percent(report.slow, report.requests) });
}

export const closedLoop = (): Trace => stallTrace('closed');
export const openLoop = (): Trace => stallTrace('open');
