import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, percent, say } from '../../text';
import { seeded } from '../kafka-junction/kafka';
import { pprofTop } from './profile';

/**
 * Challenge: the widest frame of the CPU profile is JSON, and it is not what
 * makes requests slow. Every pod caches the exchange rates behind one lock.
 * When they expire, the first request fetches new ones over the network while
 * it holds the lock, and everybody else queues behind it.
 */

export type WideFix = 'faster-json' | 'more-pods' | 'longer-ttl' | 'rw-lock' | 'refresh-outside';

interface Variant {
  pods: number;
  jsonMs: number;
  ttlMs: number;
  /** Readers do not exclude each other. */
  shared: boolean;
  /** One goroutine fetches while the others go on with the old rates. */
  outside: boolean;
}

const RATE = 240;
const WINDOW_S = 60;
const FETCH_MS = 180;
const HOLD_MS = 0.02;
const BEFORE_MS = 0.6;
const GZIP_MS = 0.7;
export const GOAL_P99 = 25;
const BASE: Variant = { pods: 4, jsonMs: 1.9, ttlMs: 1_000, shared: false, outside: false };
const VARIANTS: Record<WideFix, Variant> = {
  'faster-json': { ...BASE, jsonMs: 0.5 },
  'more-pods': { ...BASE, pods: 12 },
  'longer-ttl': { ...BASE, ttlMs: 5_000 },
  'rw-lock': { ...BASE, shared: true },
  'refresh-outside': { ...BASE, outside: true },
};

export interface QuoteRun {
  variant: Variant;
  requests: { pod: number; at: number; lockAt: number; gotAt: number; doneAt: number }[];
  fetches: number;
  p50: number;
  p95: number;
  p99: number;
}

export function playQuotes(variant: Variant): QuoteRun {
  const random = seeded(77);
  const requests: QuoteRun['requests'] = [];
  const pods = Array.from({ length: variant.pods }, (_, pod) => ({ freeAt: 0, validUntil: 300 + pod * 211, fetching: 0 }));
  let fetches = 0;
  let at = 0;
  while (at < WINDOW_S * 1_000) {
    at += -Math.log(1 - random()) * (1_000 / RATE);
    const index = Math.floor(random() * variant.pods);
    const pod = pods[index];
    if (!pod) continue;
    const lockAt = at + BEFORE_MS;
    // A lock is handed out in order of arrival. Shared readers wait only for a writer.
    const gotAt = Math.max(lockAt, pod.freeAt);
    let releasedAt = gotAt + HOLD_MS;
    if (gotAt >= pod.validUntil) {
      if (!variant.outside) {
        fetches += 1;
        releasedAt = gotAt + FETCH_MS;
        pod.freeAt = releasedAt;
        pod.validUntil = releasedAt + variant.ttlMs;
      } else if (gotAt >= pod.fetching) {
        fetches += 1;
        pod.fetching = gotAt + FETCH_MS;
        pod.validUntil = pod.fetching + variant.ttlMs;
      }
    } else if (!variant.shared) {
      pod.freeAt = releasedAt;
    }
    requests.push({ pod: index, at, lockAt, gotAt, doneAt: releasedAt + variant.jsonMs + GZIP_MS });
  }
  const times = requests.map((request) => request.doneAt - request.at).sort((a, b) => a - b);
  const quantile = (q: number) => Math.round((times[Math.min(times.length - 1, Math.floor(times.length * q))] ?? 0) * 10) / 10;
  return { variant, requests, fetches, p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99) };
}

const cpuOf = (variant: Variant): number => BEFORE_MS + HOLD_MS + variant.jsonMs + GZIP_MS;

const NODES = (variant: Variant): TraceNode[] => [
  { id: 'shop', kind: 'client', label: L('Checkout pages', 'Trang thanh toán'), caption: say('{n} requests/s', '{n} request/giây', { n: RATE }), position: { x: 0, y: 0 } },
  { id: 'api', kind: 'server', label: same(`quote-api ×${variant.pods}`), caption: L('Go, 2 cores each', 'Go, mỗi pod 2 core'), position: { x: 300, y: 0 } },
  { id: 'rates', kind: 'internet', label: same('rates.example'), caption: L('exchange rates', 'tỷ giá'), position: { x: 620, y: 0 } },
];
const LINKS: TraceLink[] = [
  { id: 's-a', a: 'shop', b: 'api', label: 'HTTP' },
  { id: 'a-r', a: 'api', b: 'rates', label: 'HTTPS' },
];

function simulate(fix?: WideFix): Trace {
  const run = playQuotes(fix ? VARIANTS[fix] : BASE);
  const t = traceBuilder({ id: fix ? `backend-perf-wide-frame-${fix}` : 'backend-perf-wide-frame', title: L('One minute of price quotes', 'Một phút báo giá'), nodes: NODES(run.variant), links: LINKS, lanes: ['shop', 'api', 'rates'] });
  const ok = run.p99 <= GOAL_P99;
  t.phase(L('An ordinary request', 'Một request bình thường'));
  t.hop('shop', 'api', { title: same('GET /quote?currency=EUR'), detail: L('Compute a price in the currency of the customer.', 'Tính giá theo đồng tiền của khách hàng.') });
  t.hop('api', 'shop', { duration: Math.max(1, Math.round(run.p50)), status: 'success', title: say('Median: {ms} ms', 'Trung vị: {ms} ms', { ms: decimal(run.p50) }), detail: L('Half of all requests are at least this fast.', 'Một nửa số request nhanh ít nhất bằng chừng này.') });
  t.phase(L('An unlucky request', 'Một request kém may'));
  t.hop('shop', 'api', { title: same('GET /quote?currency=EUR'), detail: L('The same request, the same pod, a moment later.', 'Vẫn request đó, vẫn pod đó, một lát sau.') });
  t.hop('api', 'shop', { duration: Math.max(1, Math.round(run.p99)), status: ok ? 'success' : 'error', title: say('p99: {ms} ms', 'p99: {ms} ms', { ms: decimal(run.p99) }), detail: say('One request in a hundred takes at least this long. The goal is {g} ms.', 'Cứ một trăm request thì có một request lâu ít nhất chừng này. Mục tiêu là {g} ms.', { g: GOAL_P99 }) });
  const summary = say('p50 {a} ms, p95 {b} ms, p99 {c} ms over {n} requests.', 'p50 {a} ms, p95 {b} ms, p99 {c} ms trên {n} request.', { a: decimal(run.p50), b: decimal(run.p95), c: decimal(run.p99), n: digits(run.requests.length) });
  return t.build({ ok, code: ok ? 'steady' : 'long-tail', summary }, { p50: run.p50, p95: run.p95, p99: run.p99, fetches: run.fetches });
}

// --- Diagnostics ------------------------------------------------------------------------------

const PROFILE_S = 30;

/** Requests of pod 0 in the first 30 seconds: what a profile of that pod covers. */
const podZero = () => playQuotes(BASE).requests.filter((request) => request.pod === 0 && request.at < PROFILE_S * 1_000);

function latency(): string {
  const run = playQuotes(BASE);
  return JSON.stringify({ count: run.requests.length, p50_ms: run.p50, p95_ms: run.p95, p99_ms: run.p99 });
}

function cpuTop(): string {
  const requests = podZero().length;
  const seconds = (ms: number) => Math.round((requests * ms) / 10) / 100;
  const whole = seconds(cpuOf(BASE));
  const rows = [
    { name: 'encoding/json.(*encodeState).marshal', flat: seconds(BASE.jsonMs), cum: seconds(BASE.jsonMs) },
    { name: 'compress/flate.(*compressor).deflate', flat: seconds(GZIP_MS), cum: seconds(GZIP_MS) },
    { name: 'main.(*API).Quote', flat: seconds(BEFORE_MS), cum: whole },
  ];
  return pprofTop('cpu', 's', rows, whole, [`Duration: ${PROFILE_S}s, Total samples = ${whole.toFixed(2)}s (${percent(whole, PROFILE_S)}%)`]).join('\n');
}

/** The mutex profile books the delay of the waiting goroutines on the stack that unlocks. */
function mutexTop(): string {
  const waited = podZero().reduce((sum, request) => sum + (request.gotAt - request.lockAt), 0) / 1_000;
  return pprofTop('delay', 's', [
    { name: 'sync.(*Mutex).Unlock', flat: waited, cum: waited },
    { name: 'main.(*API).Quote', flat: 0, cum: waited },
    { name: 'rates.(*Cache).Rate', flat: 0, cum: waited },
  ], waited).join('\n');
}

/** Goroutines of pod 0 at the fullest of 300 looks, one every 100 ms. */
function goroutines(): string {
  const requests = podZero();
  let best = 0;
  for (let at = 0; at < PROFILE_S * 1_000; at += 100) {
    best = Math.max(best, requests.filter((request) => request.lockAt <= at && request.gotAt > at).length);
  }
  // One goroutine per open connection reads in the background, and one listens.
  return [`${String(best + 3).padStart(7)} [IO wait]:`, `${String(best).padStart(7)} [sync.Mutex.Lock]:`, `${String(1).padStart(7)} [select]:`, `${String(1).padStart(7)} [running]:`].join('\n');
}

function outbound(): string {
  const run = playQuotes(BASE);
  return [`http_client_requests_total{host="rates.example",code="200"} ${run.fetches}`, `http_client_request_duration_seconds_sum{host="rates.example"} ${((run.fetches * FETCH_MS) / 1_000).toFixed(2)}`, `http_client_request_duration_seconds_count{host="rates.example"} ${run.fetches}`].join('\n');
}

const source = (): string => `const ttl = ${BASE.ttlMs / 1_000} * time.Second

func (c *Cache) Rate(ctx context.Context, currency string) (float64, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if time.Since(c.loadedAt) > ttl {
		table, err := c.client.Load(ctx) // GET https://rates.example/v1/latest
		if err != nil {
			return 0, err
		}
		c.table, c.loadedAt = table, time.Now()
	}
	return c.table[currency], nil
}`;

const FEEDBACK: Record<WideFix, (run: QuoteRun) => LocalizedText> = {
  'faster-json': (run) =>
    say(
      'The median falls to {a} ms, the CPU bill as well, and the p99 is still {c} ms. JSON was the widest frame of a profile that covers computing only. The slow requests do not compute more than the fast ones. They wait, and waiting has no frame there.',
      'Trung vị giảm còn {a} ms, chi phí CPU cũng giảm, còn p99 vẫn là {c} ms. JSON là frame rộng nhất của một profile chỉ tính phần tính toán. Request chậm không tính toán nhiều hơn request nhanh. Chúng chờ, mà việc chờ thì không có frame nào ở đó.',
      { a: decimal(run.p50), c: decimal(run.p99) },
    ),
  'more-pods': (run) =>
    say(
      'Every pod has its own cache and its own lock, so each of the twelve now stands still for its own refresh. The share of the time in which a pod is blocked is the same, and so is the p99: {c} ms. The processors were nearly idle before, too. You also call the rates service about three times as often.',
      'Mỗi pod có cache riêng và lock riêng, nên giờ cả mười hai pod đều đứng yên trong lần làm mới của chính mình. Tỷ lệ thời gian mà một pod bị chặn vẫn như cũ, và p99 cũng vậy: {c} ms. Trước đó CPU vốn đã gần như rảnh. Bạn còn gọi dịch vụ tỷ giá nhiều gấp khoảng ba lần.',
      { c: decimal(run.p99) },
    ),
  'longer-ttl': (run) =>
    say(
      'The p95 looks good now ({b} ms), the p99 does not: {c} ms. A pod still stands still for 180 ms in every 5.2 s, which is more than 3 % of the time. A longer TTL makes the stop rarer and the rates older. It does not make the stop shorter.',
      'p95 giờ trông ổn ({b} ms), p99 thì không: {c} ms. Cứ mỗi 5,2 giây, một pod vẫn đứng yên 180 ms, tức hơn 3 % thời gian. TTL dài hơn khiến lần dừng hiếm hơn và tỷ giá cũ hơn. Nó không làm lần dừng ngắn lại.',
      { b: decimal(run.p95), c: decimal(run.p99) },
    ),
  'rw-lock': (run) =>
    say(
      'Readers no longer exclude each other, but they never had a problem: a read holds the lock for 0.02 ms. The refresh needs the write lock, holds it during the network call as before, and all readers wait. The p99 stays at {c} ms.',
      'Các lượt đọc không còn loại trừ nhau, nhưng chúng vốn chưa từng là vấn đề: mỗi lượt đọc chỉ giữ lock 0,02 ms. Lượt làm mới cần write lock, vẫn giữ nó suốt lời gọi mạng như trước, và mọi lượt đọc phải chờ. p99 vẫn là {c} ms.',
      { c: decimal(run.p99) },
    ),
  'refresh-outside': (run) =>
    say(
      'The lock now protects a pointer and not a network call. One goroutine fetches, everybody else goes on with rates that are a fraction of a second older, and the p99 falls to {c} ms. The CPU profile looks exactly as before, with JSON as its widest frame.',
      'Giờ lock bảo vệ một con trỏ chứ không phải một lời gọi mạng. Một goroutine đi lấy, những goroutine khác tiếp tục với tỷ giá cũ hơn vài phần giây, và p99 giảm còn {c} ms. CPU profile trông y như trước, với JSON là frame rộng nhất.',
      { c: decimal(run.p99) },
    ),
};

export const wideFrame: ChallengeDefinition = {
  brief: L(
    'The checkout shows prices in the currency of the customer. `quote-api` answers in about 3 ms, but its p99 is near 180 ms and the checkout team complains. The pods are nearly idle and nothing is logged. A colleague has taken a CPU profile, and the flame graph has one very wide frame: `encoding/json`. A ticket "replace the JSON library" is already planned for the next sprint. You have an hour to find out whether it will help.',
    'Trang thanh toán hiển thị giá theo đồng tiền của khách. `quote-api` trả lời trong khoảng 3 ms, nhưng p99 của nó gần 180 ms và đội thanh toán đang phàn nàn. Các pod gần như rảnh và log không có gì. Một đồng nghiệp đã lấy CPU profile, và flame graph có một frame rất rộng: `encoding/json`. Ticket "thay thư viện JSON" đã được xếp vào sprint tới. Bạn có một tiếng để tìm xem nó có giúp được không.',
  ),
  objective: L(`Bring the p99 of \`quote-api\` to ${GOAL_P99} ms or less at the same traffic, with rates that are never older than a few seconds.`, `Đưa p99 của \`quote-api\` xuống không quá ${GOAL_P99} ms với cùng lưu lượng, và tỷ giá không bao giờ cũ hơn vài giây.`),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'latency', label: L('Latency percentiles of the last minute', 'Các phân vị độ trễ của phút vừa qua'), command: './latency.sh quote-api 1m', run: latency },
    { id: 'cpu', label: L('CPU profile of one pod', 'CPU profile của một pod'), command: "go tool pprof -top 'http://quote-api-0:6060/debug/pprof/profile?seconds=30'", run: cpuTop },
    { id: 'goroutines', label: L('What are the goroutines doing? (fullest of 300 looks)', 'Các goroutine đang làm gì? (lần đông nhất trong 300 lần xem)'), command: "curl -s 'http://quote-api-0:6060/debug/pprof/goroutine?debug=2' | grep '^goroutine' | cut -d' ' -f3- | sort | uniq -c | sort -rn", run: goroutines },
    { id: 'mutex', label: L('Mutex profile of the same pod', 'Mutex profile của cùng pod đó'), command: "go tool pprof -top 'http://quote-api-0:6060/debug/pprof/mutex?seconds=30'", run: mutexTop },
    { id: 'outbound', label: L('Outgoing calls of all pods in one minute', 'Các lời gọi ra ngoài của mọi pod trong một phút'), command: "curl -s 'http://quote-api:9090/metrics' | grep http_client", run: outbound },
    { id: 'source', label: L('Read the code that looks up a rate', 'Đọc đoạn mã tra tỷ giá'), command: 'cat internal/rates/cache.go', run: source },
  ],
  fixes: [
    { id: 'faster-json', label: L('Replace `encoding/json` with a generated encoder', 'Thay `encoding/json` bằng một encoder sinh sẵn') },
    { id: 'more-pods', label: L('Scale from 4 to 12 pods', 'Tăng từ 4 lên 12 pod') },
    { id: 'longer-ttl', label: L('Raise the TTL of the rates from 1 to 5 seconds', 'Tăng TTL của tỷ giá từ 1 lên 5 giây') },
    { id: 'rw-lock', label: L('Replace the `sync.Mutex` with a `sync.RWMutex`', 'Thay `sync.Mutex` bằng `sync.RWMutex`') },
    { id: 'refresh-outside', label: L('Fetch new rates in one goroutine without holding the lock, and serve the old ones meanwhile', 'Lấy tỷ giá mới trong một goroutine mà không giữ lock, và trong lúc đó vẫn phục vụ tỷ giá cũ') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as WideFix[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known](playQuotes(VARIANTS[known])) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('How many seconds of CPU did the pod use in the 30 seconds of the profile? Can computing explain a request of 180 ms?', 'Trong 30 giây của profile, pod đã dùng bao nhiêu giây CPU? Việc tính toán có giải thích được một request 180 ms không?'),
    L('Look for the profiles that show waiting. What are the goroutines waiting for, and who makes them wait?', 'Hãy tìm những profile cho thấy việc chờ. Các goroutine đang chờ cái gì, và ai bắt chúng chờ?'),
    L('Divide the sum of the outgoing calls by their number and compare it with the p99. Which line of the code runs between `Lock` and `Unlock`?', 'Lấy tổng thời gian các lời gọi ra ngoài chia cho số lời gọi rồi so với p99. Dòng mã nào chạy giữa `Lock` và `Unlock`?'),
  ],
  solution: L(
    'A CPU profile answers "what do we compute?". The question was "why do some requests take 180 ms?", and those requests were asleep. Goroutine dumps and the mutex profile show waiting, and they led to a lock that was held during a network call. The rule behind the fix: hold a lock only to read or swap memory, never across I/O. In Go, `golang.org/x/sync/singleflight` or a background ticker gives you one refresh at a time, and an `atomic.Pointer` to an immutable table needs no lock for the readers at all. Set a timeout for the fetch, and decide how old the rates may become if the service is down. The JSON ticket can stay in the backlog: it saves processor time, which is a different goal.',
    'CPU profile trả lời câu "ta tính toán những gì?". Còn câu hỏi ở đây là "vì sao có request mất 180 ms?", và những request đó đang ngủ. Goroutine dump và mutex profile cho thấy việc chờ, và chúng dẫn tới một lock bị giữ suốt một lời gọi mạng. Quy tắc đằng sau cách sửa: chỉ giữ lock để đọc hoặc đổi bộ nhớ, không bao giờ giữ qua I/O. Trong Go, `golang.org/x/sync/singleflight` hay một ticker chạy nền cho bạn mỗi lúc chỉ một lần làm mới, và một `atomic.Pointer` tới bảng bất biến thì bên đọc không cần lock nào cả. Hãy đặt timeout cho việc lấy tỷ giá, và quyết định tỷ giá được phép cũ tới đâu khi dịch vụ kia sập. Ticket JSON cứ để trong backlog: nó tiết kiệm thời gian CPU, và đó là một mục tiêu khác.',
  ),
};
