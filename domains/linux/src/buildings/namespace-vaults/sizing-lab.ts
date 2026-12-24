import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal, type OomTask } from '../kernel-keep/kernel';
import { bytesOf, cpuMaxFile, memcgReport, memoryEvents, PERIOD_MS, planPeriod, type CpuControl } from './vault';

/**
 * Lab: size a runtime for its cgroup, not for the host. thumbs is a Python
 * image service in a container with 1 GiB of memory. At start it asks how
 * many CPUs there are and how much RAM, gets the host's answers (16 and
 * 64 GiB) and builds its worker pool and thumbnail cache from them. The
 * learner picks the pool, the cache and how the CPU is limited, while a
 * nightly report on the same host wants every CPU it can get.
 *
 * The model plays the import of 120 photos in 100 ms periods. Weights split
 * the CPUs, a quota then freezes the group once it is spent, and every
 * decoded photo and cached thumbnail is charged to memory.max. Page cache,
 * the 5 ms slices in which the kernel hands out quota and the GIL (the resize
 * library releases it) are left out.
 */

export const HOST_CPUS = 16;
const HOST_MEM_KB = 65_841_232;
const HOST_CACHE_MIB = Math.floor(HOST_MEM_KB / 4 / 1024);
export const MEMORY_MAX = 1024;
const QUOTA_MS = 200;

const JOBS = 120;
const JOB_CPU_MS = 150;
/** A decoded 12-megapixel photo at 4 bytes per pixel. */
const PHOTO_MIB = 46;
/** Thumbnails one photo adds to the in-process cache. */
const THUMBS_MIB = 9;
const BASE_MIB = 90;

/** The HTTP thread: one 1 ms request every 10 ms, first at 5 ms into the period. */
const REQUEST_EVERY_MS = 10;
const REQUEST_CPU_MS = 1;
const HTTP_CPUS = REQUEST_CPU_MS / REQUEST_EVERY_MS;
/** Every CPU is busy with the neighbour, so a woken thread waits about one scheduler slice. */
const WAKEUP_MS = 3;

export const P99_BUDGET_MS = 25;
export const IMPORT_BUDGET_S = 12;
export const NEIGHBOUR_CPUS = 13;

const SCOPE = 'docker-7d1e0c52b9a84f6e3b1a95c7d204e8f61c3b7a9058d2e4f6a1b0c9d8e7f60514.scope';
const PID = 20814;

export const WORKERS = ['host', '4', '2', '1'] as const;
export const CACHE = ['host', '1024', '512'] as const;
export const CPU = ['quota', 'weight-100', 'weight-20'] as const;

const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((candidate) => candidate === value) ?? fallback;

export interface Sizing {
  workers: number;
  cacheMiB: number;
  cpu: CpuControl;
}

const CONTROL: Record<(typeof CPU)[number], CpuControl> = {
  quota: { quotaMs: QUOTA_MS, weight: 100 },
  'weight-100': { weight: 100 },
  'weight-20': { weight: 20 },
};

export function sizingFrom(config: LabConfig): Sizing {
  const workers = pick(WORKERS, config.workers, 'host');
  const cache = pick(CACHE, config.cache, 'host');
  return {
    workers: workers === 'host' ? HOST_CPUS : Number(workers),
    cacheMiB: cache === 'host' ? HOST_CACHE_MIB : Number(cache),
    cpu: CONTROL[pick(CPU, config.cpu, 'quota')],
  };
}

export interface Import {
  seconds: number;
  photos: number;
  /** Photo being cached when the cgroup hit memory.max, if it did. */
  oomAt?: number;
  peakMiB: number;
  p99Ms: number;
  periods: number;
  throttled: number;
  /** Summed over the CPUs the frozen threads were queued on, as cpu.stat reports it. */
  throttledUsec: number;
  frozenAt?: number;
  neighbourCpus: number;
  serviceCpus: number;
}

/** Response times of the requests that arrive in one period, given when the group is frozen. */
export function periodLatencies(frozenAt: number | undefined): number[] {
  const latencies: number[] = [];
  let queue = 0;
  for (let arrival = REQUEST_EVERY_MS / 2; arrival < PERIOD_MS; arrival += REQUEST_EVERY_MS) {
    const done = arrival + WAKEUP_MS + REQUEST_CPU_MS;
    if (frozenAt === undefined || done <= frozenAt) {
      latencies.push(done - arrival);
      continue;
    }
    // Frozen: it runs when the next period refills the quota, behind the requests that queued before it.
    queue += 1;
    latencies.push(PERIOD_MS + WAKEUP_MS + queue * REQUEST_CPU_MS - arrival);
  }
  return latencies;
}

export const percentile = (values: number[], share: number): number => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * share) - 1)] ?? 0;

/** Plays the import, period by period. Pure, so the test can call it directly. */
export function playImport({ workers, cacheMiB, cpu }: Sizing): Import {
  const total = JOBS * JOB_CPU_MS;
  const latencies: number[] = [];
  let done = 0;
  let periods = 0;
  let throttled = 0;
  let throttledUsec = 0;
  let used = 0;
  let peak = BASE_MIB;
  let oomAt: number | undefined;
  let firstFrozenAt: number | undefined;
  while (done < total && oomAt === undefined) {
    const busy = Math.min(workers, Math.ceil((total - done) / JOB_CPU_MS));
    const plan = planPeriod(cpu, busy + HTTP_CPUS, HOST_CPUS);
    periods += 1;
    used += plan.usedMs;
    latencies.push(...periodLatencies(plan.frozenAt));
    if (plan.frozenAt !== undefined) {
      firstFrozenAt ??= plan.frozenAt;
      throttled += 1;
      throttledUsec += Math.round((PERIOD_MS - plan.frozenAt) * 1000) * Math.min(busy, HOST_CPUS);
    }
    const before = Math.floor(done / JOB_CPU_MS);
    done = Math.min(total, done + plan.usedMs - HTTP_CPUS * PERIOD_MS);
    for (let photo = before + 1; photo <= Math.floor(done / JOB_CPU_MS); photo += 1) {
      const resident = BASE_MIB + busy * PHOTO_MIB + Math.min(cacheMiB, photo * THUMBS_MIB);
      peak = Math.max(peak, Math.min(MEMORY_MAX, resident));
      if (resident > MEMORY_MAX) {
        oomAt = photo;
        break;
      }
    }
  }
  const serviceCpus = used / (periods * PERIOD_MS);
  return {
    seconds: (periods * PERIOD_MS) / 1000,
    photos: oomAt === undefined ? JOBS : oomAt - 1,
    ...(oomAt === undefined ? {} : { oomAt }),
    peakMiB: peak,
    p99Ms: percentile(latencies, 0.99),
    periods,
    throttled,
    throttledUsec,
    ...(firstFrozenAt === undefined ? {} : { frozenAt: firstFrozenAt }),
    neighbourCpus: HOST_CPUS - serviceCpus,
    serviceCpus,
  };
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'users', kind: 'client', label: L('Browsers', 'Trình duyệt'), caption: L('100 small requests/s', '100 request nhỏ/s'), position: { x: 0, y: 40 } },
  { id: 'thumbs', kind: 'process', label: same('thumbs'), caption: 'container · python3', position: { x: 240, y: 40 } },
  { id: 'cgroup', kind: 'stage', label: same('cgroup'), caption: 'cpu.max · cpu.weight · memory.max', position: { x: 480, y: 40 } },
  { id: 'report', kind: 'process', label: L('Nightly report', 'Báo cáo hằng đêm'), caption: L('16 busy processes · weight 100', '16 tiến trình bận · trọng số 100'), position: { x: 240, y: 260 } },
  { id: 'cpus', kind: 'server', label: same('16 CPUs'), caption: 'node03 · 64 GiB', position: { x: 480, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'users-thumbs', a: 'users', b: 'thumbs', label: 'HTTP' },
  { id: 'thumbs-cgroup', a: 'thumbs', b: 'cgroup', label: L('charged to', 'tính vào'), logical: true },
  { id: 'cgroup-cpus', a: 'cgroup', b: 'cpus', label: L('CPU time', 'thời gian CPU') },
  { id: 'report-cpus', a: 'report', b: 'cpus', label: L('CPU time', 'thời gian CPU') },
];

const ms = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

const cpuStat = (run: Import) => [`nr_periods ${run.periods}`, `nr_throttled ${run.throttled}`, `throttled_usec ${run.throttledUsec}`];

function startupPanel(): StatePanel {
  return terminal('startup', 'thumbs', "docker exec thumbs sh -c 'python3 -c \"import os; print(os.cpu_count())\"; grep MemTotal /proc/meminfo'", [String(HOST_CPUS), `MemTotal:       ${HOST_MEM_KB} kB`], L('What the runtime reads', 'Runtime đọc được gì'));
}

const limitsPanel = (cpu: CpuControl) =>
  terminal('limits', 'cgroup', "docker exec thumbs sh -c 'cd /sys/fs/cgroup; head cpu.max cpu.weight memory.max'", ['==> cpu.max <==', cpuMaxFile(cpu), '', '==> cpu.weight <==', String(cpu.weight), '', '==> memory.max <==', bytesOf(MEMORY_MAX)], L('What the kernel enforces', 'Kernel áp đặt gì'));

/** A single 100 ms period: when the threads run and when the quota is gone. */
function periodPanel(run: Import, sizing: Sizing): StatePanel {
  const frozen = run.frozenAt;
  const running = planPeriod(sizing.cpu, sizing.workers + HTTP_CPUS, HOST_CPUS).running;
  return {
    id: 'period',
    nodeId: 'cgroup',
    title: L('One 100 ms period', 'Một chu kỳ 100 ms'),
    columns: ['ms', L('threads', 'thread'), L('CPUs', 'số CPU'), L('CPU time used', 'thời gian CPU đã dùng')],
    rows:
      frozen === undefined
        ? [[`0-${PERIOD_MS}`, L('running', 'đang chạy'), running.toFixed(2), `${ms(running * PERIOD_MS)} ms`]]
        : [
            [`0-${ms(frozen)}`, L('running', 'đang chạy'), running.toFixed(2), `${ms(running * frozen)} ms`],
            [`${ms(frozen)}-${PERIOD_MS}`, L('throttled', 'bị throttle'), '0.00', '0 ms'],
          ],
  };
}

function victim(sizing: Sizing): OomTask {
  const anon = MEMORY_MAX - 6;
  return { pid: PID, uid: 1001, name: 'python3', vsz: anon + 1860 + sizing.workers * 8, anon, file: 14, swap: 0, pgtablesKb: 2560, adj: 0, unit: SCOPE };
}

export function simulateImport(config: LabConfig): Trace {
  const sizing = sizingFrom(config);
  const run = playImport(sizing);
  const { cpu, workers, cacheMiB } = sizing;
  const t = traceBuilder({ id: 'linux-vaults-sizing', title: L('Sixteen CPUs that are not yours', 'Mười sáu CPU không phải của bạn'), nodes: NODES, links: LINKS, lanes: ['users', 'thumbs', 'cgroup', 'cpus', 'report'] });

  t.phase(L('Start-up', 'Khởi động'));
  t.local('thumbs', {
    title: same(`workers=${workers} · cache=${cacheMiB} MiB`),
    detail: L(
      `\`os.cpu_count()\` says ${HOST_CPUS} and \`/proc/meminfo\` says 64 GiB. Neither is namespaced: they describe the host. ${workers === HOST_CPUS ? 'thumbs starts one worker per CPU it was told about.' : `You set the pool to ${workers} instead.`} ${cacheMiB === HOST_CACHE_MIB ? `Its cache limit, a quarter of "all memory", is ${HOST_CACHE_MIB} MiB.` : `You capped the cache at ${cacheMiB} MiB.`}`,
      `\`os.cpu_count()\` báo ${HOST_CPUS} và \`/proc/meminfo\` báo 64 GiB. Cả hai đều không thuộc namespace nào: chúng mô tả cả máy. ${workers === HOST_CPUS ? 'thumbs khởi động mỗi CPU được báo một worker.' : `Bạn đặt pool là ${workers} worker.`} ${cacheMiB === HOST_CACHE_MIB ? `Giới hạn cache của nó, một phần tư "toàn bộ bộ nhớ", là ${HOST_CACHE_MIB} MiB.` : `Bạn giới hạn cache ở ${cacheMiB} MiB.`}`,
    ),
    state: [startupPanel()],
  });
  t.local('cgroup', {
    title: same(`cpu.max ${cpuMaxFile(cpu)} · cpu.weight ${cpu.weight} · memory.max ${MEMORY_MAX} MiB`),
    detail:
      cpu.quotaMs === undefined
        ? L(
            `There is no quota. Under contention the kernel divides CPU time by weight: ${cpu.weight} for thumbs against 100 for the report, so thumbs may take up to ${((HOST_CPUS * cpu.weight) / (cpu.weight + 100)).toFixed(1)} CPUs, and more if the report is idle.`,
            `Không có quota. Khi tranh chấp, kernel chia thời gian CPU theo trọng số: ${cpu.weight} cho thumbs so với 100 cho báo cáo, nên thumbs được lấy tối đa ${((HOST_CPUS * cpu.weight) / (cpu.weight + 100)).toFixed(1)} CPU, và nhiều hơn nếu báo cáo đang rảnh.`,
          )
        : L(
            `\`cpu.max\` is a budget, not a set of CPUs: ${cpu.quotaMs} ms of CPU time per ${PERIOD_MS} ms, spent on any of the ${HOST_CPUS} CPUs. That is what \`docker run --cpus 2\` writes.`,
            `\`cpu.max\` là một ngân sách, không phải một nhóm CPU: ${cpu.quotaMs} ms thời gian CPU cho mỗi ${PERIOD_MS} ms, tiêu trên CPU nào trong ${HOST_CPUS} CPU cũng được. Đó là thứ \`docker run --cpus 2\` ghi ra.`,
          ),
    state: [limitsPanel(cpu)],
  });

  t.phase(L('One period of the import', 'Một chu kỳ trong đợt nhập ảnh'));
  t.hop('report', 'cpus', { duration: 1, title: L('The report wants every CPU', 'Báo cáo muốn mọi CPU'), detail: L('Sixteen busy processes compete for the same CPUs.', 'Mười sáu tiến trình bận cùng tranh những CPU này.') });
  t.hop('cgroup', 'cpus', {
    duration: Math.max(1, Math.round(run.frozenAt ?? PERIOD_MS)),
    title: L(`${workers} workers run`, `${workers} worker chạy`),
    detail: L(
      `Decoding and resizing is pure CPU work, so every worker wants a whole CPU. Together with the HTTP thread, thumbs runs on ${planPeriod(cpu, workers + HTTP_CPUS, HOST_CPUS).running.toFixed(1)} CPUs at once.`,
      `Giải mã và thu nhỏ ảnh là việc thuần CPU, nên mỗi worker muốn trọn một CPU. Cộng với thread HTTP, thumbs chạy trên ${planPeriod(cpu, workers + HTTP_CPUS, HOST_CPUS).running.toFixed(1)} CPU cùng lúc.`,
    ),
    state: [periodPanel(run, sizing)],
  });
  const slow = run.p99Ms > P99_BUDGET_MS;
  if (run.frozenAt !== undefined) {
    t.hop('cpus', 'cgroup', {
      duration: Math.max(1, Math.round(PERIOD_MS - run.frozenAt)),
      status: slow ? 'error' : 'info',
      title: L(`Quota gone at ${ms(run.frozenAt)} ms: everyone freezes`, `Hết quota ở ${ms(run.frozenAt)} ms: tất cả đóng băng`),
      detail: slow
        ? L(
            `The budget for the whole period is spent, so the kernel takes **every** thread of the cgroup off the CPU for the next ${ms(PERIOD_MS - run.frozenAt)} ms, including the HTTP thread, which used almost none of it. More threads do not finish more work; they only reach the wall sooner.`,
            `Ngân sách của cả chu kỳ đã tiêu hết, nên kernel đưa **mọi** thread của cgroup ra khỏi CPU trong ${ms(PERIOD_MS - run.frozenAt)} ms tiếp theo, kể cả thread HTTP vốn gần như chẳng tiêu gì. Nhiều thread hơn không làm được nhiều việc hơn; chúng chỉ đâm vào tường sớm hơn.`,
          )
        : L(
            `Two workers plus the HTTP thread want slightly more than two CPUs, so the last ${ms(PERIOD_MS - run.frozenAt)} ms of the period are lost. \`nr_throttled\` counts it every time, and it hurts nobody: look at how long the freeze is, not only how often it happens.`,
            `Hai worker cộng thread HTTP muốn nhiều hơn hai CPU một chút, nên mất ${ms(PERIOD_MS - run.frozenAt)} ms cuối chu kỳ. Lần nào \`nr_throttled\` cũng đếm, mà chẳng hại ai: hãy xem mỗi lần đóng băng kéo dài bao lâu, đừng chỉ xem nó xảy ra bao nhiêu lần.`,
          ),
    });
  }
  t.hop('thumbs', 'users', {
    duration: Math.max(1, Math.round(run.p99Ms)),
    status: slow ? 'error' : 'success',
    title: L(`Small requests: p99 ${ms(run.p99Ms)} ms`, `Request nhỏ: p99 ${ms(run.p99Ms)} ms`),
    detail: slow
      ? L('A cached thumbnail costs 1 ms of CPU, but a request that arrives during the freeze waits for the next period. Average CPU use looks normal on every dashboard.', 'Một thumbnail có sẵn trong cache chỉ tốn 1 ms CPU, nhưng request nào đến lúc đang đóng băng đều phải chờ chu kỳ sau. Trên mọi dashboard, mức dùng CPU trung bình trông vẫn bình thường.')
      : L('The HTTP thread gets a CPU within a few milliseconds of waking up.', 'Thread HTTP được cấp CPU chỉ vài mili giây sau khi thức dậy.'),
  });

  t.phase(L('The whole import', 'Toàn bộ đợt nhập ảnh'));
  const starved = run.neighbourCpus < NEIGHBOUR_CPUS;
  t.hop('cpus', 'report', {
    duration: 100,
    status: starved ? 'error' : 'success',
    title: L(`The report gets ${run.neighbourCpus.toFixed(1)} CPUs`, `Báo cáo nhận được ${run.neighbourCpus.toFixed(1)} CPU`),
    detail: starved
      ? L('Equal weights and enough threads let thumbs take a full equal share. Nobody limited it, so nobody protected the neighbour.', 'Trọng số bằng nhau và đủ thread cho phép thumbs lấy trọn phần chia đều. Không ai giới hạn nó, nên không ai bảo vệ hàng xóm.')
      : L('Whatever thumbs does not use goes to the report: weights are work-conserving, and a quota caps thumbs from above.', 'Phần thumbs không dùng thì báo cáo lấy: trọng số không để CPU nằm không, còn quota chặn thumbs từ phía trên.'),
    state: [terminal('cpu-stat', 'cgroup', "docker exec thumbs grep -E 'periods|throttled' /sys/fs/cgroup/cpu.stat", cpuStat(run))],
  });
  if (run.oomAt !== undefined) {
    const task = victim(sizing);
    t.local('cgroup', {
      status: 'error',
      title: L(`Photo ${run.oomAt}: memory.max reached`, `Ảnh thứ ${run.oomAt}: chạm memory.max`),
      detail: L(
        `${BASE_MIB} MiB for the process, ${workers} × ${PHOTO_MIB} MiB of decoded photos and a cache still far below its own limit add up to ${MEMORY_MAX} MiB. The cache believes it may grow to ${cacheMiB} MiB, so it never evicts. The kernel kills thumbs, while the host still has tens of GiB free.`,
        `${BASE_MIB} MiB cho tiến trình, ${workers} × ${PHOTO_MIB} MiB ảnh đã giải mã và một cache vẫn chưa tới giới hạn của chính nó cộng lại thành ${MEMORY_MAX} MiB. Cache tin rằng nó được lớn tới ${cacheMiB} MiB, nên không bao giờ dọn bớt. Kernel giết thumbs, trong khi máy vẫn còn trống hàng chục GiB.`,
      ),
      state: [
        terminal('dmesg', 'cgroup', 'dmesg', memcgReport(51_207.318442 + run.seconds, task, [task], task, { scope: SCOPE, limitMiB: MEMORY_MAX, failcnt: 412 })),
        terminal('events', 'cgroup', 'cat memory.events', memoryEvents({ high: 0, max: 412, oomKill: 1 })),
      ],
    });
    t.hop('cgroup', 'thumbs', { duration: 1, status: 'error', title: same('SIGKILL · exit 137'), detail: L(`The import stops after ${run.photos} of ${JOBS} photos, and every cached thumbnail is gone.`, `Đợt nhập dừng sau ${run.photos}/${JOBS} ảnh, và mọi thumbnail trong cache đều mất.`) });
  } else {
    const late = run.seconds > IMPORT_BUDGET_S;
    t.hop('thumbs', 'cgroup', {
      duration: 100,
      status: late ? 'error' : 'success',
      title: L(`${JOBS} photos in ${run.seconds.toFixed(1)} s, peak ${run.peakMiB} MiB`, `${JOBS} ảnh trong ${run.seconds.toFixed(1)} giây, đỉnh ${run.peakMiB} MiB`),
      detail: late
        ? L(`On average thumbs used ${run.serviceCpus.toFixed(1)} CPUs and left the rest of its budget unspent.`, `Trung bình thumbs dùng ${run.serviceCpus.toFixed(1)} CPU và bỏ phí phần ngân sách còn lại.`)
        : L(`The pool matches the CPU time available (${run.serviceCpus.toFixed(1)} CPUs on average) and the memory adds up to less than \`memory.max\`.`, `Pool khớp với thời gian CPU có được (trung bình ${run.serviceCpus.toFixed(1)} CPU) và tổng bộ nhớ thấp hơn \`memory.max\`.`),
      state: [terminal('events', 'cgroup', 'cat memory.events', memoryEvents({ high: 0, max: 0, oomKill: 0 }))],
    });
  }

  const imported = run.oomAt === undefined && run.seconds <= IMPORT_BUDGET_S;
  const ok = imported && !slow && !starved;
  return t.build(
    {
      ok,
      code: ok ? 'fits' : run.oomAt !== undefined ? 'oom-killed' : slow ? 'throttled' : starved ? 'noisy-neighbour' : 'slow-import',
      summary: L(
        `${run.photos}/${JOBS} photos in ${run.seconds.toFixed(1)} s, p99 ${ms(run.p99Ms)} ms, throttled in ${run.throttled} of ${run.periods} periods, report on ${run.neighbourCpus.toFixed(1)} CPUs${run.oomAt === undefined ? '' : ', OOM-killed'}.`,
        `${run.photos}/${JOBS} ảnh trong ${run.seconds.toFixed(1)} giây, p99 ${ms(run.p99Ms)} ms, bị throttle ${run.throttled}/${run.periods} chu kỳ, báo cáo dùng ${run.neighbourCpus.toFixed(1)} CPU${run.oomAt === undefined ? '' : ', bị OOM kill'}.`,
      ),
    },
    {
      oomKilled: run.oomAt !== undefined,
      photos: run.photos,
      seconds: run.seconds,
      peakMiB: run.peakMiB,
      p99Ms: Math.round(run.p99Ms * 10) / 10,
      throttled: run.throttled,
      neighbourCpus: Math.round(run.neighbourCpus * 10) / 10,
    },
  );
}

function evaluateImport(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const seconds = Number(facts.seconds);
  const p99 = Number(facts.p99Ms);
  const neighbour = Number(facts.neighbourCpus);
  const killed = facts.oomKilled === true;
  const memory: LocalizedText = killed
    ? L(`Killed after ${String(facts.photos)} photos: the cgroup reached ${MEMORY_MAX} MiB`, `Bị giết sau ${String(facts.photos)} ảnh: cgroup chạm ${MEMORY_MAX} MiB`)
    : L(`Peak ${String(facts.peakMiB)} MiB of ${MEMORY_MAX} MiB`, `Đỉnh ${String(facts.peakMiB)} MiB trên ${MEMORY_MAX} MiB`);
  return [
    { id: 'no-oom', label: L('`oom_kill` in `memory.events` stays 0', '`oom_kill` trong `memory.events` vẫn là 0'), passed: !killed, detail: memory },
    {
      id: 'import-done',
      label: L(`All ${JOBS} photos are imported within ${IMPORT_BUDGET_S} s`, `Cả ${JOBS} ảnh được nhập trong vòng ${IMPORT_BUDGET_S} giây`),
      passed: !killed && seconds <= IMPORT_BUDGET_S,
      detail: killed ? L('The import never finished', 'Đợt nhập không bao giờ xong') : L(`Finished in ${seconds.toFixed(1)} s`, `Xong trong ${seconds.toFixed(1)} giây`),
    },
    {
      id: 'latency',
      label: L(`Small requests stay under ${P99_BUDGET_MS} ms at p99`, `p99 của request nhỏ dưới ${P99_BUDGET_MS} ms`),
      passed: p99 <= P99_BUDGET_MS,
      detail: L(`p99 ${ms(p99)} ms, throttled in ${String(facts.throttled)} periods`, `p99 ${ms(p99)} ms, bị throttle trong ${String(facts.throttled)} chu kỳ`),
    },
    {
      id: 'neighbour',
      label: L(`The nightly report keeps at least ${NEIGHBOUR_CPUS} of ${HOST_CPUS} CPUs`, `Báo cáo hằng đêm giữ được ít nhất ${NEIGHBOUR_CPUS}/${HOST_CPUS} CPU`),
      passed: neighbour >= NEIGHBOUR_CPUS,
      detail: L(`It got ${neighbour.toFixed(1)} CPUs`, `Nó nhận được ${neighbour.toFixed(1)} CPU`),
    },
  ];
}

export const sizingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Size the worker pool, the cache and the CPU control of `thumbs` so the import finishes on time, small requests stay fast, the kernel kills nothing and the neighbour keeps its CPUs.',
    'Chọn cỡ worker pool, cỡ cache và cách giới hạn CPU cho `thumbs` sao cho đợt nhập xong đúng hạn, request nhỏ vẫn nhanh, kernel không phải giết ai và hàng xóm giữ được CPU của mình.',
  ),
  brief: L(
    `**thumbs** runs in a container on **node03**, a host with ${HOST_CPUS} CPUs and 64 GiB of RAM. The container may use 1 GiB (\`memory.max\`). An import of ${JOBS} photos is about to start: each photo takes ${JOB_CPU_MS} ms of CPU, needs ${PHOTO_MIB} MiB while it is decoded, and leaves ${THUMBS_MIB} MiB of thumbnails in an in-process cache. A single HTTP thread keeps answering browsers with cached thumbnails. The nightly report is running on the same host. By default thumbs sizes itself from \`os.cpu_count()\` and from the \`MemTotal\` line of \`/proc/meminfo\`. Run it like that first and read \`cpu.stat\` and \`memory.events\`.`,
    `**thumbs** chạy trong một container trên **node03**, một máy có ${HOST_CPUS} CPU và 64 GiB RAM. Container được dùng 1 GiB (\`memory.max\`). Một đợt nhập ${JOBS} ảnh sắp bắt đầu: mỗi ảnh tốn ${JOB_CPU_MS} ms CPU, cần ${PHOTO_MIB} MiB trong lúc giải mã, và để lại ${THUMBS_MIB} MiB thumbnail trong một cache nằm ngay trong tiến trình. Một thread HTTP duy nhất vẫn trả thumbnail có sẵn cho trình duyệt. Báo cáo hằng đêm đang chạy trên cùng máy. Mặc định, thumbs tự chọn cỡ theo \`os.cpu_count()\` và dòng \`MemTotal\` của \`/proc/meminfo\`. Hãy chạy như vậy trước, rồi đọc \`cpu.stat\` và \`memory.events\`.`,
  ),
  params: [
    {
      id: 'workers',
      kind: 'select',
      label: L('Worker threads', 'Số worker thread'),
      help: L('Each worker decodes one photo at a time on one CPU.', 'Mỗi worker giải mã một ảnh mỗi lần, trên một CPU.'),
      options: WORKERS.map((value) => ({ value, label: value === 'host' ? same(`os.cpu_count() = ${HOST_CPUS}`) : same(value) })),
      default: 'host',
    },
    {
      id: 'cache',
      kind: 'select',
      label: L('Thumbnail cache limit', 'Giới hạn cache thumbnail'),
      help: L('The cache evicts old thumbnails only when it reaches this limit.', 'Cache chỉ loại thumbnail cũ khi chạm giới hạn này.'),
      options: CACHE.map((value) => ({ value, label: value === 'host' ? L(`25% of MemTotal = ${HOST_CACHE_MIB} MiB`, `25% của MemTotal = ${HOST_CACHE_MIB} MiB`) : same(`${value} MiB`) })),
      default: 'host',
    },
    {
      id: 'cpu',
      kind: 'select',
      label: L('CPU control', 'Cách giới hạn CPU'),
      help: L('A quota is a hard ceiling. A weight only matters while others want the CPU too; the report has 100.', 'Quota là trần cứng. Trọng số chỉ có ý nghĩa khi người khác cũng cần CPU; báo cáo có trọng số 100.'),
      options: [
        { value: 'quota', label: same('cpu.max 200000 100000 (--cpus 2)') },
        { value: 'weight-100', label: L('no quota, cpu.weight 100 (default)', 'không quota, cpu.weight 100 (mặc định)') },
        { value: 'weight-20', label: L('no quota, cpu.weight 20', 'không quota, cpu.weight 20') },
      ],
      default: 'quota',
    },
  ],
  simulate: simulateImport,
  evaluate: evaluateImport,
};
