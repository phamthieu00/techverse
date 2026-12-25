import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { overview, solve, type Bottleneck, type Host, type Service } from './pressure';

/**
 * Lab: remove one bottleneck after the other until a service carries the
 * sale. Each cure uncovers the next limit, and buying the largest of
 * everything does not fit the budget.
 */

export const OFFERED = 900;
const BUDGET = 100;
const TARGET_MS = 40;
const INSTANCE_COST: Record<string, number> = { '4': 40, '8': 75, '16': 150 };
const IOPS_COST: Record<string, number> = { '3000': 0, '6000': 15, '16000': 60 };

const choice = (value: unknown, allowed: readonly string[], fallback: string) => allowed.find((item) => item === value) ?? fallback;

export function setupFrom(config: LabConfig): { host: Host; service: Service; cost: number } {
  const vcpus = choice(config.vcpus, ['4', '8', '16'], '4');
  const iops = choice(config.iops, ['3000', '6000', '16000'], '3000');
  const quota = choice(config.quota, ['200', '400', '600', 'none'], '200');
  const memory = choice(config.memory, ['2', '4', '8'], '2');
  return {
    host: { cpus: Number(vcpus), volume: { name: 'nvme0n1', maxIops: Number(iops), serviceMs: 0.8 } },
    service: {
      workers: typeof config.workers === 'number' ? Math.max(1, Math.round(config.workers)) : 64,
      cpuMs: 5,
      waitMs: 20,
      readsPerRequest: 12,
      writesPerRequest: 1,
      workingSetMiB: 6000,
      baseMiB: 400,
      perWorkerMiB: 24,
      limitMiB: Number(memory) * 1024,
      ...(quota === 'none' ? {} : { quotaCpus: Number(quota) / 100 }),
    },
    cost: (INSTANCE_COST[vcpus] ?? 0) + (IOPS_COST[iops] ?? 0),
  };
}

const NODES: TraceNode[] = [
  { id: 'shoppers', kind: 'client', label: L('Shoppers', 'Khách mua hàng'), caption: L(`${OFFERED} requests/s`, `${OFFERED} yêu cầu/giây`), position: { x: 0, y: 160 } },
  { id: 'service', kind: 'process', label: same('orders-app'), caption: L('a pool of workers', 'một nhóm worker'), position: { x: 260, y: 160 } },
  { id: 'cpu', kind: 'server', label: same('CPU'), position: { x: 540, y: 20 } },
  { id: 'cache', kind: 'cache', label: same('Page cache'), caption: L('6,000 MiB of hot data', '6.000 MiB dữ liệu nóng'), position: { x: 540, y: 160 } },
  { id: 'disk', kind: 'storage', label: L('Network volume', 'Volume qua mạng'), position: { x: 780, y: 160 } },
  { id: 'payment', kind: 'service', label: L('Payment API', 'API thanh toán'), caption: L('answers in 20 ms', 'trả lời sau 20 ms'), position: { x: 540, y: 300 } },
];
const LINKS: TraceLink[] = [
  { id: 'shoppers-service', a: 'shoppers', b: 'service', label: 'HTTP' },
  { id: 'service-cpu', a: 'service', b: 'cpu', logical: true },
  { id: 'service-cache', a: 'service', b: 'cache', label: 'pread()' },
  { id: 'cache-disk', a: 'cache', b: 'disk', label: L('on a miss', 'khi không có sẵn') },
  { id: 'service-payment', a: 'service', b: 'payment', label: 'HTTPS' },
];

const LIMITED_BY: Record<Exclude<Bottleneck, 'none'>, { title: LocalizedText; detail: LocalizedText }> = {
  workers: { title: L('The workers are the limit', 'Worker là giới hạn'), detail: L('No hardware is saturated. Every worker is busy, mostly waiting for the payment API, and requests queue outside. This wait is state S: it appears neither in the load nor in the pressure files.', 'Không phần cứng nào bão hoà. Worker nào cũng bận, phần lớn là chờ API thanh toán, còn yêu cầu xếp hàng bên ngoài. Kiểu chờ này là trạng thái S: nó không xuất hiện trong load, cũng không trong các file pressure.') },
  cpu: { title: L('The CPUs are the limit', 'CPU là giới hạn'), detail: L('No idle time, and pressure on cpu: runnable tasks wait in the run queue.', 'Không còn thời gian rảnh, và có pressure trên cpu: các task sẵn sàng chạy đang chờ trong run queue.') },
  quota: { title: L('The CPU quota is the limit', 'CPU quota là giới hạn'), detail: L('The host has idle CPUs that this unit may not use. Throttled tasks are not even counted in the load.', 'Máy còn CPU rảnh mà unit này không được phép dùng. Task bị throttle thậm chí không được tính vào load.') },
  disk: { title: L('The volume is the limit', 'Volume là giới hạn'), detail: L('await rises far above 0.8 ms. Before you buy operations, ask why the service reads so much: compare the pressure on memory with the pressure on io.', 'await tăng vượt xa 0,8 ms. Trước khi mua thêm IOPS, hãy hỏi vì sao service đọc nhiều đến thế: so pressure của memory với pressure của io.') },
};

function simulate(config: LabConfig): Trace {
  const { host, service, cost } = setupFrom(config);
  const state = solve(host, service, OFFERED);
  const t = traceBuilder({ id: 'linux-next-bottleneck', title: L('orders-app during the sale', 'orders-app trong đợt giảm giá'), nodes: NODES, links: LINKS, lanes: ['shoppers', 'service', 'cache', 'disk', 'cpu', 'payment'] });
  t.phase(L('Load arrives', 'Tải đổ vào'));
  t.hop('shoppers', 'service', {
    title: L(`${service.workers} workers for ${OFFERED} requests a second`, `${service.workers} worker cho ${OFFERED} yêu cầu mỗi giây`),
    detail: L('Each request needs 5 ms of CPU, 12 page reads, one synchronous write and one call to the payment API.', 'Mỗi yêu cầu cần 5 ms CPU, 12 lần đọc trang, một lần ghi đồng bộ và một lời gọi tới API thanh toán.'),
    state: [{ id: 'memory', nodeId: 'service', title: L('Memory of the unit, MiB', 'Bộ nhớ của unit, MiB'), rows: [{ label: 'MemoryMax', value: String(service.limitMiB) }, { label: L('workers (anonymous)', 'worker (anonymous)'), value: String(state.anonMiB) }, { label: L('left for page cache', 'còn lại cho page cache'), value: String(Math.round(state.cacheMiB)) }] }],
  });
  if (state.oom) {
    t.local('service', { status: 'error', title: same('Memory cgroup out of memory'), detail: L('The workers alone need more than MemoryMax. The kernel kills one of them, the service starts it again, and so on.', 'Riêng các worker đã cần nhiều hơn MemoryMax. Kernel giết một worker, service khởi động lại nó, và cứ thế.') });
  } else {
    const hit = Math.round((1 - state.missShare) * 100);
    t.phase(L('One request on its way', 'Một yêu cầu trên đường đi'));
    t.hop('service', 'cache', { status: state.missShare > 0 ? 'info' : 'success', title: L(`${hit}% of the pages are in memory`, `${hit}% số trang có sẵn trong bộ nhớ`), detail: state.missShare > 0 ? L('The rest was evicted to stay within MemoryMax and has to be read again. The kernel calls that a refault.', 'Phần còn lại đã bị đẩy ra để giữ trong MemoryMax và phải đọc lại. Kernel gọi đó là refault.') : L('The whole working set fits.', 'Toàn bộ working set nằm vừa trong bộ nhớ.') });
    t.hop('cache', 'disk', { status: state.bottleneck === 'disk' ? 'error' : 'info', title: L(`${Math.round(state.iops)} of ${host.volume.maxIops} IOPS`, `${Math.round(state.iops)} trên ${host.volume.maxIops} IOPS`), detail: L('Misses and synchronous writes together.', 'Gồm các lần không có sẵn trong cache và các lần ghi đồng bộ.') });
    t.hop('service', 'cpu', { status: state.bottleneck === 'cpu' || state.bottleneck === 'quota' ? 'error' : 'info', title: L(`${state.running.toFixed(1)} CPUs in use`, `Đang dùng ${state.running.toFixed(1)} CPU`), detail: service.quotaCpus === undefined ? L(`The host has ${host.cpus}, and the unit has no quota.`, `Máy có ${host.cpus}, và unit không có quota.`) : L(`The host has ${host.cpus}, the unit may use ${service.quotaCpus}.`, `Máy có ${host.cpus}, unit được dùng ${service.quotaCpus}.`) });
    t.hop('service', 'payment', { title: L('20 ms for the payment API', '20 ms cho API thanh toán'), detail: L('The worker sleeps. It costs no CPU, but it occupies a worker.', 'Worker ngủ. Việc này không tốn CPU nhưng vẫn chiếm một worker.') });
    t.phase(L('The whole host', 'Toàn bộ máy'));
    const limited = state.bottleneck === 'none' ? undefined : LIMITED_BY[state.bottleneck];
    t.local('service', {
      status: limited ? 'error' : 'success',
      title: limited?.title ?? L('Nothing is saturated', 'Không có gì bão hoà'),
      detail: limited?.detail ?? L('Every request finds a free worker, and no resource has a lasting queue.', 'Yêu cầu nào cũng có worker rảnh, và không tài nguyên nào có hàng đợi kéo dài.'),
      state: [overview('use', 'service', host, state)],
    });
  }
  const served = Math.round(state.rps);
  const ok = checks(state.oom, state.rps, state.responseMs, state.iops / host.volume.maxIops, state.running / Math.min(host.cpus, service.quotaCpus ?? host.cpus), cost).every(Boolean);
  return t.build(
    {
      ok,
      code: state.oom ? 'oom' : state.bottleneck === 'none' ? (ok ? 'served' : 'tight') : state.bottleneck,
      summary: state.oom ? L('The unit is killed for its memory again and again.', 'Unit liên tục bị giết vì bộ nhớ.') : L(`${served} of ${OFFERED} requests a second, ${Math.round(state.responseMs)} ms in a worker, cost ${cost} of ${BUDGET}.`, `${served} trên ${OFFERED} yêu cầu mỗi giây, ${Math.round(state.responseMs)} ms trong worker, chi phí ${cost} trên ${BUDGET}.`),
    },
    { oom: state.oom, rps: state.rps, responseMs: state.responseMs, diskShare: state.iops / host.volume.maxIops, cpuShare: state.running / Math.min(host.cpus, service.quotaCpus ?? host.cpus), cost },
  );
}

const checks = (oom: boolean, rps: number, responseMs: number, diskShare: number, cpuShare: number, cost: number): [boolean, boolean, boolean, boolean] => [
  !oom && rps >= OFFERED,
  !oom && responseMs <= TARGET_MS,
  !oom && diskShare <= 0.8 && cpuShare <= 0.8,
  cost <= BUDGET,
];

function evaluate(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const [all, fast, headroom, budget] = checks(facts.oom === true, Number(facts.rps), Number(facts.responseMs), Number(facts.diskShare), Number(facts.cpuShare), Number(facts.cost));
  return [
    { id: 'all', label: L(`All ${OFFERED} requests a second are served`, `Phục vụ được cả ${OFFERED} yêu cầu mỗi giây`), passed: all },
    { id: 'fast', label: L(`A request spends at most ${TARGET_MS} ms in a worker`, `Mỗi yêu cầu ở trong worker không quá ${TARGET_MS} ms`), passed: fast },
    { id: 'headroom', label: L('CPU and volume stay at or below 80% of what the unit may use', 'CPU và volume không vượt quá 80% mức mà unit được dùng'), passed: headroom },
    { id: 'budget', label: L(`The cost stays within ${BUDGET} units a month`, `Chi phí không vượt quá ${BUDGET} đơn vị mỗi tháng`), passed: budget },
  ];
}

export const bottleneckLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Carry 900 requests a second through the sale, with room to spare and within the budget.', 'Phục vụ 900 yêu cầu mỗi giây suốt đợt giảm giá, còn dư sức và trong ngân sách.'),
  brief: L(
    'Tonight `orders-app` must serve 900 requests a second. It reads 12 pages per request from a data file with 6,000 MiB of hot data, and page cache counts against `MemoryMax=`. The service needs 400 MiB plus 24 MiB for each worker. Run it, find the saturated resource, change that one, run it again. Expect the bottleneck to move. The host has enough RAM for every choice of `MemoryMax=`.',
    'Tối nay `orders-app` phải phục vụ 900 yêu cầu mỗi giây. Mỗi yêu cầu đọc 12 trang từ một file dữ liệu có 6.000 MiB dữ liệu nóng, và page cache bị tính vào `MemoryMax=`. Service cần 400 MiB cộng 24 MiB cho mỗi worker. Hãy chạy thử, tìm tài nguyên bị bão hoà, đổi đúng thứ đó, rồi chạy lại. Nút thắt sẽ di chuyển. Máy có đủ RAM cho mọi lựa chọn của `MemoryMax=`.',
  ),
  params: [
    { id: 'vcpus', kind: 'select', label: L('Instance', 'Instance'), options: Object.entries(INSTANCE_COST).map(([value, cost]) => ({ value, label: L(`${value} vCPU, ${cost} units`, `${value} vCPU, ${cost} đơn vị`) })), default: '4' },
    { id: 'quota', kind: 'select', label: same('CPUQuota='), options: [...['200', '400', '600'].map((value) => ({ value, label: same(`${value}%`) })), { value: 'none', label: L('No quota', 'Không có quota') }], default: '200' },
    { id: 'memory', kind: 'select', label: same('MemoryMax='), options: ['2', '4', '8'].map((value) => ({ value, label: same(`${value}G`) })), default: '2' },
    { id: 'iops', kind: 'select', label: L('IOPS of the volume', 'IOPS của volume'), options: Object.entries(IOPS_COST).map(([value, cost]) => ({ value, label: L(`${Number(value).toLocaleString('en-US')}, ${cost} units`, `${Number(value).toLocaleString('vi-VN')}, ${cost} đơn vị`) })), default: '3000' },
    { id: 'workers', kind: 'number', label: L('Workers', 'Số worker'), min: 8, max: 160, step: 8, default: 64 },
  ],
  simulate,
  evaluate,
};
