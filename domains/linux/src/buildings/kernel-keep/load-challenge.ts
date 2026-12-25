import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { hostCpu, iostatLines, mpstatLines, overview, pressureLines, solve, type Host, type Service, type Steady } from './pressure';

/**
 * Challenge: a load of 40 on a host with idle CPUs. The disk is saturated,
 * but only because the unit may not keep its working set in memory.
 */

const OFFERED = 900;
const RAM_MIB = 31_790;
/** Anonymous memory of everything else on the host, and what the kernel holds. */
const OTHERS_MIB = 4210;
const READ_KIB = 16;

interface Setup {
  host: Host;
  service: Service;
}

const BROKEN: Setup = {
  host: { cpus: 8, volume: { name: 'nvme1n1', maxIops: 3000, serviceMs: 0.8 } },
  service: { workers: 40, cpuMs: 4, waitMs: 0, readsPerRequest: 12, writesPerRequest: 0, workingSetMiB: 9216, baseMiB: 400, perWorkerMiB: 24, limitMiB: 3072 },
};

const NODES: TraceNode[] = [
  { id: 'shop', kind: 'client', label: L('Shop front', 'Trang shop'), caption: L(`${OFFERED} requests/s`, `${OFFERED} yêu cầu/giây`), position: { x: 0, y: 160 } },
  { id: 'catalog', kind: 'process', label: same('catalog.service'), position: { x: 260, y: 160 } },
  { id: 'cache', kind: 'cache', label: same('Page cache'), position: { x: 520, y: 160 } },
  { id: 'disk', kind: 'storage', label: same('nvme1n1'), caption: L('network volume', 'volume qua mạng'), position: { x: 780, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'shop-catalog', a: 'shop', b: 'catalog', label: 'HTTP' },
  { id: 'catalog-cache', a: 'catalog', b: 'cache', label: 'pread()' },
  { id: 'cache-disk', a: 'cache', b: 'disk', label: 'read' },
];

const stateOf = (setup: Setup): Steady => solve(setup.host, setup.service, OFFERED);

function loadTrace(setup: Setup, id: string, applied?: LocalizedText): Trace {
  const state = stateOf(setup);
  const ok = state.rps >= OFFERED;
  const t = traceBuilder({ id, title: L('A load of 40', 'Load 40'), nodes: NODES, links: LINKS, lanes: ['shop', 'catalog', 'cache', 'disk'] });
  if (applied) {
    t.phase(L('The change', 'Thay đổi'));
    t.local('catalog', { title: applied, detail: L('Ten minutes later, under the same traffic:', 'Mười phút sau, với cùng lưu lượng:') });
  }
  t.phase(L('Under load', 'Khi có tải'));
  t.hop('shop', 'catalog', { title: L(`${OFFERED} requests a second`, `${OFFERED} yêu cầu mỗi giây`), detail: L(`${setup.service.workers} workers take them.`, `${setup.service.workers} worker nhận xử lý.`) });
  t.hop('catalog', 'cache', { title: L('12 page reads per request', '12 lần đọc trang cho mỗi yêu cầu'), detail: L('Most should be answered from memory.', 'Phần lớn đáng lẽ được trả lời từ bộ nhớ.') });
  t.hop('cache', 'disk', { status: ok ? 'success' : 'error', title: L(`${Math.round(state.iops)} reads a second reach the volume`, `${Math.round(state.iops)} lần đọc mỗi giây xuống tới volume`), detail: state.bottleneck === 'disk' ? L('The volume is at its limit. Workers wait in state D, and the load average counts them.', 'Volume đã chạm giới hạn. Các worker chờ ở trạng thái D, và load average tính cả chúng.') : L('The volume keeps up.', 'Volume theo kịp.') });
  t.local('catalog', {
    status: ok ? 'success' : 'error',
    title: L(`Load ${state.load.toFixed(1)}, ${Math.round(state.rps)} answers a second`, `Load ${state.load.toFixed(1)}, ${Math.round(state.rps)} câu trả lời mỗi giây`),
    detail: ok ? L('Everything that comes in is answered.', 'Yêu cầu nào đến cũng được trả lời.') : L('The rest waits outside until the shop gives up.', 'Phần còn lại chờ bên ngoài cho tới khi trang shop bỏ cuộc.'),
    state: [overview('use', 'catalog', setup.host, state)],
  });
  return t.build(
    { ok, code: ok ? 'serving' : 'starved', summary: ok ? L(`All ${OFFERED} requests a second are answered, at a load of ${state.load.toFixed(1)}.`, `Cả ${OFFERED} yêu cầu mỗi giây đều được trả lời, với load ${state.load.toFixed(1)}.`) : L(`Only ${Math.round(state.rps)} of ${OFFERED} requests a second are answered.`, `Chỉ ${Math.round(state.rps)} trên ${OFFERED} yêu cầu mỗi giây được trả lời.`) },
    { load: state.load, rps: state.rps, bottleneck: state.bottleneck },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------------------

const broken = () => stateOf(BROKEN);
const col = (value: number | string, width = 12) => String(value).padStart(width);
/** Two decimals, wobbling a little between the three averages, as a settled load does. */
const loadText = (state: Steady) => [state.load + 0.21, state.load - 0.06, state.load - 0.34].map((value) => value.toFixed(2)).join(', ');

const uptimeText = () => {
  const state = broken();
  return ['$ uptime', ` 20:41:07 up 63 days,  4:12,  1 user,  load average: ${loadText(state)}`, '$ mpstat 5 1 | tail -n 2     # columns shortened', ...mpstatLines(hostCpu(BROKEN.host, state))].join('\n');
};

const statesText = () => {
  const state = broken();
  const waiting = Math.round(state.inDisk);
  return ['$ ps -L -o stat=,wchan:22= -p "$(pgrep -d, -f catalog-worker)" | sort | uniq -c', `${col(waiting, 7)} Dl   folio_wait_bit_common`, `${col(BROKEN.service.workers - waiting, 7)} Rl   -`].join('\n');
};

const iostatText = () => {
  const state = broken();
  return ['$ iostat -dxs 5', ...iostatLines(BROKEN.host.volume, state.iops, (state.inDisk * 1000) / state.iops, READ_KIB)].join('\n');
};

const pressureText = () => {
  const state = broken();
  return ['$ grep -H . /proc/pressure/*     # avg300 and total left out', ...pressureLines('/proc/pressure/cpu:', state.cpuPressure), ...pressureLines('/proc/pressure/io:', state.ioPressure), ...pressureLines('/proc/pressure/memory:', state.memoryPressure)].join('\n');
};

const freeText = () => {
  const state = broken();
  const used = OTHERS_MIB + state.anonMiB;
  const cache = Math.round(state.cacheMiB) + 2870;
  const free = RAM_MIB - used - cache;
  return ['$ free -m', `${''.padEnd(8)}${['total', 'used', 'free', 'shared', 'buff/cache', 'available'].map((name) => col(name)).join('')}`, `Mem:    ${[RAM_MIB, used, free, 38, cache, free + cache - 260].map((value) => col(value)).join('')}`, `Swap:   ${[0, 0, 0].map((value) => col(value)).join('')}`].join('\n');
};

const cgroupText = () => {
  const state = broken();
  const bytes = (mib: number) => Math.round(mib * 1024 * 1024);
  const first = 318_402_116;
  // Every read brings back pages that had been in memory shortly before.
  const later = first + Math.round(state.readIops * 10 * (READ_KIB / 4));
  return [
    '$ cd /sys/fs/cgroup/system.slice/catalog.service',
    '$ cat memory.max memory.current',
    String(bytes(BROKEN.service.limitMiB)),
    String(bytes(state.anonMiB + state.cacheMiB) - 1_437_696),
    "$ grep -E '^(anon|file|workingset_refault_file) ' memory.stat; sleep 10; grep ^workingset_refault_file memory.stat",
    `anon ${bytes(state.anonMiB)}`,
    `file ${bytes(state.cacheMiB)}`,
    `workingset_refault_file ${first}`,
    `workingset_refault_file ${later}`,
    '$ du -sm --apparent-size /srv/catalog/hot',
    `${BROKEN.service.workingSetMiB}\t/srv/catalog/hot`,
  ].join('\n');
};

// --- Fixes ---------------------------------------------------------------------------------------------

type FixId = 'cpus' | 'workers' | 'memory' | 'iops' | 'swap';

const FIXES: Record<FixId, { setup: Setup; applied: LocalizedText; feedback: LocalizedText }> = {
  cpus: {
    setup: { ...BROKEN, host: { ...BROKEN.host, cpus: 16 } },
    applied: L('16 vCPUs instead of 8', '16 vCPU thay vì 8'),
    feedback: L('The same load, the same number of answers. Little more than one CPU was in use before. A load of 40 meant 40 tasks that could not go on, and nearly all of them were in state D, not in the run queue.', 'Load vẫn thế, số câu trả lời vẫn thế. Trước đó chỉ có hơn một CPU được dùng. Load 40 nghĩa là 40 task không đi tiếp được, và gần như tất cả đều ở trạng thái D, không phải trong run queue.'),
  },
  workers: {
    setup: { ...BROKEN, service: { ...BROKEN.service, workers: 10 } },
    applied: L('10 workers instead of 40', '10 worker thay vì 40'),
    feedback: L('The load falls to 10 and the alarm goes silent, but the shop still gets little more than a third of its answers. You have shortened the queue in front of the disk, not the work it has to do. Load is a symptom; count the answers.', 'Load giảm còn 10 và cảnh báo im tiếng, nhưng trang shop vẫn chỉ nhận được hơn một phần ba số câu trả lời một chút. Bạn đã rút ngắn hàng đợi trước ổ đĩa chứ không bớt việc nó phải làm. Load là triệu chứng; hãy đếm số câu trả lời.'),
  },
  memory: {
    setup: { ...BROKEN, service: { ...BROKEN.service, limitMiB: 12_288 } },
    applied: same('systemctl set-property catalog MemoryMax=12G'),
    feedback: L('The hot data now stays in memory, the reads disappear, and so does the queue in front of the volume. The load falls to the number of CPUs that really work. The host had this memory all the time.', 'Dữ liệu nóng giờ nằm lại trong bộ nhớ, các lần đọc biến mất, và hàng đợi trước volume cũng vậy. Load giảm về đúng số CPU thật sự làm việc. Máy vốn có sẵn bộ nhớ này từ đầu.'),
  },
  iops: {
    setup: { ...BROKEN, host: { ...BROKEN.host, volume: { ...BROKEN.host.volume, maxIops: 6000 } } },
    applied: L('6,000 provisioned IOPS instead of 3,000', '6.000 IOPS được cấp thay vì 3.000'),
    feedback: L('Twice the operations, twice the answers, and still a third of the shoppers wait. You are paying every month to read the same data again and again. The pressure on memory was the hint that these reads should not exist.', 'Gấp đôi số thao tác, gấp đôi số câu trả lời, mà vẫn còn một phần ba khách phải chờ. Bạn trả tiền hằng tháng để đọc đi đọc lại cùng một dữ liệu. Pressure trên memory chính là dấu hiệu cho thấy những lần đọc này đáng lẽ không tồn tại.'),
  },
  swap: {
    // Only anonymous memory can go to swap, and this service uses all of its own.
    setup: BROKEN,
    applied: same('fallocate -l 8G /swapfile; mkswap; swapon'),
    feedback: L('Nothing changes. Swap takes in anonymous memory that nobody uses. What this service is missing is room for file pages, and its anonymous memory is in constant use. The host is not short of memory anyway: look at `available`.', 'Không có gì thay đổi. Swap chỉ chứa phần bộ nhớ anonymous không ai dùng. Thứ service này thiếu là chỗ cho các trang của file, còn bộ nhớ anonymous của nó thì luôn được dùng. Vả lại máy đâu có thiếu bộ nhớ: hãy nhìn `available`.'),
  },
};
const isFix = (id: string): id is FixId => Object.hasOwn(FIXES, id);

export const loadForty: ChallengeDefinition = {
  brief: L(
    'The load alarm of the catalogue host reports 40 on 8 CPUs, and the shop front complains about timeouts. The last deployment of the code was three weeks ago. On Tuesday operations gave every service on this host a set of resource limits, and the product catalogue has grown steadily through the autumn. A colleague has already opened the page for ordering a larger instance.',
    'Cảnh báo load của máy catalogue báo 40 trên 8 CPU, và trang shop phàn nàn về timeout. Lần deploy code gần nhất là ba tuần trước. Hôm thứ Ba, đội vận hành đặt giới hạn tài nguyên cho mọi service trên máy này, còn danh mục sản phẩm thì lớn dần suốt mùa thu. Một đồng nghiệp đã mở sẵn trang đặt instance lớn hơn.',
  ),
  objective: L(`The service answers all ${OFFERED} requests a second again. A lower load alone does not count.`, `Service lại trả lời được cả ${OFFERED} yêu cầu mỗi giây. Chỉ giảm load thì không tính.`),
  symptom: () => loadTrace(BROKEN, 'linux-load-forty'),
  diagnostics: [
    { id: 'uptime', label: L('Load and CPU time', 'Load và thời gian CPU'), command: 'uptime; mpstat 5 1', run: uptimeText },
    { id: 'states', label: L('What the workers are doing', 'Các worker đang làm gì'), command: 'ps -L -o stat=,wchan:22=', run: statesText },
    { id: 'iostat', label: L('The volume', 'Volume'), command: 'iostat -dxs 5', run: iostatText },
    { id: 'pressure', label: L('Pressure on the host', 'Pressure trên máy'), command: 'grep -H . /proc/pressure/*', run: pressureText },
    { id: 'free', label: L('Memory of the host', 'Bộ nhớ của máy'), command: 'free -m', run: freeText },
    { id: 'cgroup', label: L('Memory of the service', 'Bộ nhớ của service'), command: 'cat memory.max memory.current memory.stat', run: cgroupText },
  ],
  fixes: [
    { id: 'cpus', label: L('Move to an instance with 16 vCPUs', 'Chuyển sang instance có 16 vCPU') },
    { id: 'workers', label: L('Reduce the pool from 40 to 10 workers', 'Giảm từ 40 xuống 10 worker') },
    { id: 'iops', label: L('Double the provisioned IOPS of the volume', 'Tăng gấp đôi IOPS được cấp cho volume') },
    { id: 'swap', label: L('Add 8 GiB of swap', 'Thêm 8 GiB swap') },
    { id: 'memory', label: L('Raise `MemoryMax=` of the service from 3G to 12G', 'Nâng `MemoryMax=` của service từ 3G lên 12G') },
  ],
  attempt(fixId) {
    if (!isFix(fixId)) return { solved: false, trace: loadTrace(BROKEN, 'linux-load-forty'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const fix = FIXES[fixId];
    const trace = loadTrace(fix.setup, `linux-load-forty-${fixId}`, fix.applied);
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('The load counts tasks in state R and in state D. Which of the two do you see, and what is `wchan` waiting for?', 'Load đếm cả task ở trạng thái R lẫn trạng thái D. Bạn thấy loại nào, và `wchan` đang chờ cái gì?'),
    L('The volume is saturated, but that is not the end of the question. Three files describe the pressure on the host. Two of them are high.', 'Volume đã bão hoà, nhưng câu hỏi chưa dừng ở đó. Có ba file mô tả pressure trên máy. Hai trong số đó đang cao.'),
    L('A refault is a page that was in memory a moment ago. The host has plenty of memory available. Who does not let the service use it?', 'Refault là một trang vừa mới còn ở trong bộ nhớ. Máy còn rất nhiều bộ nhớ khả dụng. Ai đang không cho service dùng?'),
  ],
  solution: L(
    'Two changes met. The hot data had grown to 9 GiB, and on Tuesday the unit got `MemoryMax=3G`. Page cache counts against that limit, so less than a fifth of the hot data could stay in memory. The kernel evicted pages and read them again seconds later (`workingset_refault_file`), which filled the 3,000 IOPS of the volume and left almost all 40 workers in state D. The disk was the place where it hurt, memory was the cause, and more than 20 GiB lay unused. With 12G the reads stop. Measure the working set before you set a limit, prefer `MemoryHigh=` as the first line, and raise an alarm on pressure instead of load.',
    'Hai thay đổi đã gặp nhau. Dữ liệu nóng đã lớn tới 9 GiB, và hôm thứ Ba unit nhận `MemoryMax=3G`. Page cache bị tính vào giới hạn đó, nên chưa tới một phần năm dữ liệu nóng nằm lại được trong bộ nhớ. Kernel đẩy trang ra rồi vài giây sau lại đọc vào (`workingset_refault_file`), việc này dùng hết 3.000 IOPS của volume và khiến gần như cả 40 worker nằm ở trạng thái D. Ổ đĩa là chỗ đau, bộ nhớ mới là nguyên nhân, trong khi hơn 20 GiB nằm không. Với 12G, các lần đọc dừng lại. Hãy đo working set trước khi đặt giới hạn, ưu tiên `MemoryHigh=` làm tuyến đầu, và đặt cảnh báo theo pressure thay vì load.',
  ),
};
