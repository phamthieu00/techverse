import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, say } from '../../text';
import { terminal } from '../kafka-junction/kafka';
import { flamePanel, heapAt, heapDiff, ORDERS_ON_PAGE, orderPage, pprofTop, sample, SAMPLE_MS, total, type Segment, type TopRow } from './profile';

/** Visualization: one slow page seen by two profilers, and three heap snapshots of a process that grows. */

const GOAL_MS = 30;
const REQUESTS = 40;
const NODES: TraceNode[] = [
  { id: 'dev', kind: 'user', label: L('You', 'Bạn'), caption: same('go tool pprof'), position: { x: 0, y: 0 } },
  { id: 'api', kind: 'server', label: same('orders-api'), caption: L('Go, one pod', 'Go, một pod'), position: { x: 280, y: 0 } },
  { id: 'profiler', kind: 'process', label: L('Sampler', 'Bộ lấy mẫu'), caption: L('inside the process', 'bên trong tiến trình'), position: { x: 280, y: 200 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: L('1.6 ms per query', '1,6 ms mỗi truy vấn'), position: { x: 580, y: 0 } },
];
const LINKS: TraceLink[] = [
  { id: 'dev-api', a: 'dev', b: 'api', label: 'HTTP' },
  { id: 'dev-profiler', a: 'dev', b: 'profiler', label: '/debug/pprof', logical: true },
  { id: 'profiler-api', a: 'profiler', b: 'api', logical: true },
  { id: 'api-db', a: 'api', b: 'db', label: 'SQL' },
];
const one = (n: number) => decimal(Math.round(n * 10) / 10);
const stage = (id: string, title: ReturnType<typeof L>) => traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: ['dev', 'api', 'profiler', 'db'] });

function widest(page: Segment[], clock: 'cpu' | 'wall'): { name: string; share: number } {
  const counts = sample(page, clock, REQUESTS);
  const most = Math.max(...counts);
  return { name: page[counts.indexOf(most)]?.stack.at(-1) ?? '', share: Math.round((most / counts.reduce((sum, count) => sum + count, 0)) * 100) };
}

type Stage = ReturnType<typeof stage>;

function slowRequest(t: Stage, page: Segment[]): void {
  t.phase(L('The slow page', 'Trang chậm'));
  t.hop('dev', 'api', { title: same('GET /orders?limit=50'), detail: say('It takes {ms} ms on an idle system. The goal is {g} ms.', 'Nó mất {ms} ms trên hệ thống đang rảnh. Mục tiêu là {g} ms.', { ms: one(total(page, 'wall')), g: GOAL_MS }) });
}

function verdict(t: Stage, page: Segment[], ok: boolean, code: string, detail: ReturnType<typeof L>): Trace {
  const after = total(page, 'wall');
  t.hop('api', 'dev', { status: ok ? 'success' : 'error', title: say('Now {ms} ms', 'Giờ là {ms} ms', { ms: one(after) }), detail });
  return t.build({ ok, code, summary: detail }, { before: Math.round(total(orderPage(), 'wall') * 10) / 10, after: Math.round(after * 10) / 10, cpuShare: Math.round((total(orderPage(), 'cpu') / total(orderPage(), 'wall')) * 100) });
}

export function cpuProfile(): Trace {
  const page = orderPage();
  const t = stage('backend-perf-cpu-view', L('What the CPU sampler sees', 'Bộ lấy mẫu CPU nhìn thấy gì'));
  slowRequest(t, page);
  t.phase(L('Sampling', 'Lấy mẫu'));
  t.hop('dev', 'profiler', { title: same('GET /debug/pprof/profile'), detail: L('For 30 s the operating system interrupts the process after every 10 ms of processor time that it has **used**.', 'Trong 30 giây, hệ điều hành ngắt tiến trình sau mỗi 10 ms thời gian CPU mà nó đã **dùng**.') });
  t.hop('profiler', 'api', { title: L('Which stack is running?', 'Call stack nào đang chạy?'), detail: say('At each interrupt the sampler notes the call stack. {n} requests used {c} ms of CPU, so there are {s} samples.', 'Ở mỗi lần ngắt, bộ lấy mẫu ghi lại call stack. {n} request đã dùng {c} ms CPU, nên có {s} mẫu.', { n: REQUESTS, c: one(total(page, 'cpu') * REQUESTS), s: sample(page, 'cpu', REQUESTS).reduce((a, b) => a + b, 0) }) });
  t.hop('api', 'db', { title: L('Waiting for the database', 'Chờ cơ sở dữ liệu'), detail: L('The goroutine sleeps. It uses no processor time, so the clock of the sampler stands still and nothing is noted.', 'Goroutine đang ngủ. Nó không dùng thời gian CPU, nên đồng hồ của bộ lấy mẫu đứng yên và không có gì được ghi.') });
  const top = widest(page, 'cpu');
  t.hop('profiler', 'dev', { title: L('The flame graph', 'Flame graph'), detail: say('The widest frame is `{f}` with {p} % of the samples. The order of the frames is alphabetical and says nothing about time.', 'Frame rộng nhất là `{f}` với {p} % số mẫu. Thứ tự các frame là theo bảng chữ cái và không nói gì về thời gian.', { f: top.name, p: top.share }), state: [flamePanel(page, 'cpu', REQUESTS)] });
  t.phase(L('The obvious fix', 'Cách sửa hiển nhiên'));
  const faster = orderPage({ encoder: 4 });
  t.local('api', { title: L('An encoder that is four times as fast', 'Một encoder nhanh gấp bốn'), detail: L('A week of work with a code generator. The micro-benchmark confirms the factor of four.', 'Một tuần làm việc với bộ sinh mã. Micro-benchmark xác nhận con số bốn lần.') });
  return verdict(t, faster, total(faster, 'wall') <= GOAL_MS, 'still-slow', say('The widest frame was {p} % of the processor time, but the processor time is only {c} % of the request. The rest is waiting, and this profile cannot show it.', 'Frame rộng nhất chiếm {p} % thời gian CPU, nhưng thời gian CPU chỉ là {c} % của request. Phần còn lại là chờ đợi, thứ mà profile này không cho thấy được.', { p: top.share, c: Math.round((total(page, 'cpu') / total(page, 'wall')) * 100) }));
}

export function wallProfile(): Trace {
  const page = orderPage();
  const t = stage('backend-perf-wall-view', L('The same page by the clock on the wall', 'Cùng trang đó, tính theo đồng hồ thật'));
  slowRequest(t, page);
  t.phase(L('Sampling', 'Lấy mẫu'));
  t.hop('profiler', 'api', { title: say('A sample every {n} ms of real time', 'Một mẫu mỗi {n} ms thời gian thực', { n: SAMPLE_MS }), detail: L('This sampler looks at the goroutine of the request, whether it runs or sleeps.', 'Bộ lấy mẫu này nhìn vào goroutine của request, dù nó đang chạy hay đang ngủ.') });
  t.hop('api', 'db', { title: same('SELECT ... WHERE id = $1'), detail: L('The goroutine waits for one customer. The sample is taken all the same.', 'Goroutine đang chờ một khách hàng. Mẫu vẫn được lấy.') });
  t.hop('db', 'api', { title: L('1 row, and the next query', '1 dòng, rồi tới truy vấn kế tiếp'), detail: say('It happens {n} times, once for each order on the page: an **N+1**.', 'Chuyện này diễn ra {n} lần, mỗi đơn hàng trên trang một lần: một **N+1**.', { n: ORDERS_ON_PAGE }) });
  const top = widest(page, 'wall');
  t.hop('profiler', 'dev', { title: L('Another flame graph', 'Một flame graph khác'), detail: say('The same request, but now `{f}` has {p} % of the width. JSON has shrunk to a narrow strip.', 'Vẫn request đó, nhưng giờ `{f}` chiếm {p} % bề rộng. JSON co lại thành một dải hẹp.', { f: top.name, p: top.share }), state: [flamePanel(page, 'wall', REQUESTS)] });
  t.phase(L('The fix', 'Cách sửa'));
  const fixed = orderPage({ batch: true });
  t.hop('api', 'db', { title: same('SELECT ... WHERE id = ANY($1)'), detail: L('One query brings all customers of the page.', 'Một truy vấn lấy mọi khách hàng của trang.') });
  return verdict(t, fixed, total(fixed, 'wall') <= GOAL_MS, 'found', say('From {a} ms to {b} ms. Now the processor time is the larger part, and the CPU profile is the right tool for the next step.', 'Từ {a} ms xuống {b} ms. Giờ thời gian CPU là phần lớn hơn, và CPU profile là công cụ đúng cho bước tiếp theo.', { a: one(total(page, 'wall')), b: one(total(fixed, 'wall')) }));
}

const sum = (rows: TopRow[]) => rows.reduce((all, row) => all + row.flat, 0);
const heapPanel = (id: string, command: string, rows: TopRow[], whole: number) => terminal(id, 'dev', L('Terminal', 'Terminal'), command, pprofTop('inuse_space', 'MB', rows, whole));

export function heapSnapshots(): Trace {
  const t = stage('backend-perf-heap', L('Three snapshots of a growing heap', 'Ba snapshot của một heap đang phình ra'));
  t.phase(same('10:00'));
  t.local('api', { title: L('Memory grows by about 37 MB an hour', 'Bộ nhớ tăng khoảng 37 MB mỗi giờ'), detail: L('The pod is killed at its memory limit every few hours and starts again. Traffic has not changed.', 'Cứ vài giờ pod lại bị kill vì chạm giới hạn bộ nhớ rồi khởi động lại. Lưu lượng không đổi.') });
  t.hop('profiler', 'dev', { title: L('First snapshot', 'Snapshot đầu tiên'), detail: say('`{f}` holds the most. That is a question of size. A leak is a question of **growth**, and one snapshot cannot show it.', '`{f}` giữ nhiều nhất. Đó là chuyện kích thước. Rò rỉ là chuyện **tăng trưởng**, và một snapshot không cho thấy được.', { f: heapAt(0)[0]?.name ?? '' }), state: [heapPanel('h0', "go tool pprof -top 'http://orders-api-0:6060/debug/pprof/heap?gc=1'", heapAt(0), sum(heapAt(0)))] });
  t.phase(same('11:00'));
  t.hop('profiler', 'dev', { title: L('Second snapshot, minus the first', 'Snapshot thứ hai, trừ snapshot đầu'), detail: L('The cache is gone from the list, because it did not grow. Two functions are left. One of them may just have been busy at this moment.', 'Cache biến khỏi danh sách, vì nó không tăng. Còn lại hai hàm. Một trong hai có thể chỉ tình cờ đang bận vào lúc này.'), state: [heapPanel('h1', 'go tool pprof -top -diff_base=10h.pb.gz 11h.pb.gz', heapDiff(0, 1), sum(heapAt(0)))] });
  t.phase(same('12:00'));
  const second = heapDiff(1, 2);
  const leak = second.find((row) => row.flat > 0);
  t.hop('profiler', 'dev', { title: L('Third snapshot, minus the second', 'Snapshot thứ ba, trừ snapshot thứ hai'), detail: say('The buffers have shrunk again. `{f}` grew by {n} MB in both hours: that is the leak.', 'Các buffer đã co lại. `{f}` tăng {n} MB trong cả hai giờ: đó chính là chỗ rò rỉ.', { f: leak?.name ?? '', n: leak?.flat ?? 0 }), state: [heapPanel('h2', 'go tool pprof -top -diff_base=11h.pb.gz 12h.pb.gz', second, sum(heapAt(1)))] });
  t.phase(L('The cause', 'Nguyên nhân'));
  t.local('api', { title: L('A map with one entry per session', 'Một map mỗi session một phần tử'), detail: L('`Record` adds every session id to a map and nobody ever deletes one. The collector can only free what is no longer reachable, and the map still reaches everything.', '`Record` thêm mọi session id vào một map và không ai xoá bao giờ. Bộ gom rác chỉ giải phóng được những gì không còn với tới được, mà map thì vẫn với tới tất cả.') });
  t.local('api', { status: 'success', title: L('A limit and an expiry', 'Một giới hạn và một thời hạn'), detail: L('Entries leave after 30 minutes, and there are never more than 100,000. Every cache needs both, or it is a leak with a hit rate.', 'Phần tử rời đi sau 30 phút, và không bao giờ có quá 100.000. Cache nào cũng cần cả hai, nếu không nó là một chỗ rò rỉ có hit rate.') });
  const summary = L('The largest entry was innocent. The entry that grew in every interval was the leak.', 'Mục lớn nhất thì vô can. Mục tăng lên trong mọi khoảng đo mới là chỗ rò rỉ.');
  return t.build({ ok: leak !== undefined && leak.name !== heapAt(2)[0]?.name, code: 'leak-found', summary }, { largest: heapAt(2)[0]?.name ?? '', growing: leak?.name ?? '' });
}
