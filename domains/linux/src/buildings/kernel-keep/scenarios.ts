import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { fixedLoads, freePanel, loadsText, loadTick, report, terminal, topSummary, VMSTAT_HEADER, vmstatLine, type Loads, type Memory, type TopSummary } from './kernel';

/**
 * Three short traces of the kernel at work: a program crossing into kernel
 * space through system calls, the page cache taking "free" memory and giving
 * it back, and the load average counting tasks that are not using a CPU.
 * Timings are illustrative but in proportion to a small cloud VM with an
 * NVMe-attached volume.
 */

// --- 1. System calls ----------------------------------------------------------------------------

const FILE = '/var/log/nginx/access.log.1';
const FILE_MIB = 64;
const CHUNK = 131_072;
const READS = (FILE_MIB * 1024 * 1024) / CHUNK;

interface Syscall {
  name: string;
  calls: number;
  usecs: number;
  errors?: number;
}

/** What `strace -c cat FILE > /dev/null` counts, apart from the reads and writes of the file itself. */
const STARTUP: Syscall[] = [
  { name: 'mmap', calls: 8, usecs: 3 },
  { name: 'close', calls: 4, usecs: 1 },
  { name: 'newfstatat', calls: 4, usecs: 1 },
  { name: 'pread64', calls: 4, usecs: 1 },
  { name: 'openat', calls: 3, usecs: 4 },
  { name: 'mprotect', calls: 3, usecs: 3 },
  { name: 'brk', calls: 3, usecs: 1 },
  { name: 'arch_prctl', calls: 2, usecs: 1 },
  { name: 'access', calls: 1, usecs: 4, errors: 1 },
  { name: 'execve', calls: 1, usecs: 0 },
  { name: 'munmap', calls: 1, usecs: 6 },
  { name: 'fadvise64', calls: 1, usecs: 2 },
  { name: 'set_tid_address', calls: 1, usecs: 1 },
  { name: 'set_robust_list', calls: 1, usecs: 1 },
  { name: 'rseq', calls: 1, usecs: 1 },
  { name: 'prlimit64', calls: 1, usecs: 1 },
  { name: 'getrandom', calls: 1, usecs: 1 },
];

/** strace -c's table: "%6.2f %11.6f %11lu %9lu %9.u %s", sorted by time. */
export function straceSummary(readUsecs: number): string[] {
  const calls: Syscall[] = [
    // One read of libc's ELF header by the dynamic loader, then the file, then the read that returns 0.
    { name: 'read', calls: READS + 2, usecs: readUsecs },
    { name: 'write', calls: READS, usecs: 2 },
    ...STARTUP,
  ];
  const seconds = (call: Syscall) => call.calls * call.usecs;
  const total = calls.reduce((sum, call) => sum + seconds(call), 0);
  const rule = '------ ----------- ----------- --------- --------- ----------------';
  const row = (pct: number, usec: number, perCall: number, count: number, errors: number | undefined, name: string) =>
    `${pct.toFixed(2).padStart(6)} ${(usec / 1e6).toFixed(6).padStart(11)} ${String(perCall).padStart(11)} ${String(count).padStart(9)} ${(errors ? String(errors) : '').padStart(9)} ${name}`;
  const sorted = [...calls].sort((a, b) => seconds(b) - seconds(a) || b.calls - a.calls);
  const totalCalls = calls.reduce((sum, call) => sum + call.calls, 0);
  const totalErrors = calls.reduce((sum, call) => sum + (call.errors ?? 0), 0);
  return [
    '% time     seconds  usecs/call     calls    errors syscall',
    rule,
    ...sorted.map((call) => row((seconds(call) / total) * 100, seconds(call), call.usecs, call.calls, call.errors, call.name)),
    rule,
    row(100, total, Math.round(total / totalCalls), totalCalls, totalErrors, 'total'),
  ];
}

const SYS_NODES: TraceNode[] = [
  { id: 'cat', kind: 'process', label: L('cat (user space)', 'cat (user space)'), caption: 'PID 7120 · ring 3', position: { x: 0, y: 140 } },
  { id: 'kernel', kind: 'service', label: L('Kernel (kernel space)', 'Kernel (kernel space)'), caption: L('syscall entry · VFS · ext4', 'điểm vào syscall · VFS · ext4'), position: { x: 230, y: 140 } },
  { id: 'cache', kind: 'cache', label: same('page cache'), caption: L('RAM, shared by every process', 'RAM, mọi tiến trình dùng chung'), position: { x: 460, y: 140 } },
  { id: 'disk', kind: 'storage', label: same('/dev/nvme0n1'), caption: 'block layer · NVMe', position: { x: 690, y: 140 } },
];
const SYS_LINKS: TraceLink[] = [
  { id: 'cat-kernel', a: 'cat', b: 'kernel', label: 'syscall / sysret', logical: true },
  { id: 'kernel-cache', a: 'kernel', b: 'cache', label: 'find_get_page()' },
  { id: 'cache-disk', a: 'cache', b: 'disk', label: 'bio · readahead' },
];

function syscallPacket(id: string, call: string, result: string, note: LocalizedText): Packet {
  return {
    id,
    summary: `${call} = ${result}`,
    tone: 'control',
    layers: [
      {
        name: 'System call',
        summary: call,
        fields: [
          { name: 'Instruction', value: 'syscall (x86-64)', note: L('Switches the CPU to kernel mode and jumps to the kernel\'s single entry point.', 'Chuyển CPU sang kernel mode và nhảy tới điểm vào duy nhất của kernel.') },
          { name: 'rax', value: call.startsWith('read') ? '0 (__NR_read)' : '257 (__NR_openat)', note },
          { name: 'Returns', value: result },
        ],
      },
    ],
  };
}

export function syscallScenario(): Trace {
  const t = traceBuilder({ id: 'linux-kernel-syscalls', title: L('Crossing into the kernel', 'Bước qua ranh giới vào kernel'), nodes: SYS_NODES, links: SYS_LINKS, lanes: ['cat', 'kernel', 'cache', 'disk'] });
  const coldUsecs = 180;
  const warmUsecs = 14;

  t.phase(L('User space asks', 'User space yêu cầu'));
  t.hop('cat', 'kernel', {
    duration: 2,
    title: same(`openat(AT_FDCWD, "${FILE}", O_RDONLY) = 3`),
    detail: L(
      'cat runs in user mode: it can compute, but it cannot touch a disk, another process\'s memory or the page tables. To open a file it puts the call number and arguments in registers and executes `syscall`; the CPU switches to kernel mode, and the kernel checks the path and permissions on its behalf and returns a file descriptor.',
      'cat chạy ở user mode: nó tính toán được, nhưng không được chạm vào ổ đĩa, bộ nhớ của tiến trình khác hay page table. Để mở file, nó đặt số hiệu lời gọi và các đối số vào thanh ghi rồi thực thi lệnh `syscall`; CPU chuyển sang kernel mode, kernel thay nó kiểm tra đường dẫn và quyền truy cập, rồi trả về một file descriptor.',
    ),
    packet: syscallPacket('openat', `openat(AT_FDCWD, "${FILE}", O_RDONLY)`, '3', L('Each system call has a number; the kernel uses it to index its syscall table.', 'Mỗi system call có một số hiệu; kernel dùng nó để tra bảng syscall.')),
  });

  t.phase(L('First run: the cache is cold', 'Lần chạy đầu: cache còn nguội'));
  t.hop('cat', 'kernel', {
    duration: 1,
    title: same(`read(3, 0x7f3a1c000000, ${CHUNK})`),
    detail: L('cat asks for 128 KiB. The buffer address is in cat\'s own virtual address space; the kernel will copy into it.', 'cat xin 128 KiB. Địa chỉ buffer nằm trong không gian địa chỉ ảo của chính cat; kernel sẽ chép dữ liệu vào đó.'),
    packet: syscallPacket('read-cold', `read(3, 0x7f3a1c000000, ${CHUNK})`, String(CHUNK), L('Arguments travel in rdi, rsi and rdx.', 'Các đối số đi trong rdi, rsi và rdx.')),
  });
  t.hop('kernel', 'cache', { duration: 1, status: 'dropped', title: L('Page cache: miss', 'Page cache: miss'), detail: L('None of the file\'s pages are in memory yet.', 'Chưa trang nào của file nằm trong bộ nhớ.') });
  t.hop('cache', 'disk', {
    duration: 6,
    title: L('Read 128 KiB, plus readahead', 'Đọc 128 KiB, cộng thêm readahead'),
    detail: L(
      'The kernel submits the I/O and puts cat to sleep in state D, uninterruptible, until the device answers. While it waits, cat uses no CPU, yet it counts toward the load average. Seeing a sequential read, the kernel also reads ahead so the next calls find their pages already there.',
      'Kernel gửi yêu cầu I/O và cho cat ngủ ở trạng thái D, không thể ngắt, cho tới khi thiết bị trả lời. Trong lúc chờ, cat không dùng CPU, nhưng vẫn được tính vào load average. Thấy đây là đọc tuần tự, kernel còn đọc trước để các lời gọi tiếp theo thấy sẵn trang của mình.',
    ),
  });
  t.hop('disk', 'cache', { duration: 1, status: 'success', title: L('Pages filled', 'Các trang đã được nạp'), detail: L('The data now lives in the page cache, where every process can use it.', 'Giờ dữ liệu nằm trong page cache, nơi mọi tiến trình đều dùng được.') });
  t.hop('kernel', 'cat', {
    duration: 1,
    status: 'success',
    title: same(`= ${CHUNK}`),
    detail: L(
      `The kernel copies 128 KiB into cat's buffer and returns to user mode with \`sysret\`. cat repeats this ${READS} times, writes each chunk to stdout, and gets 0 from the last read: end of file.`,
      `Kernel chép 128 KiB vào buffer của cat rồi quay về user mode bằng \`sysret\`. cat lặp lại việc này ${READS} lần, ghi từng khúc ra stdout, và nhận 0 từ lần đọc cuối: hết file.`,
    ),
    state: [terminal('strace-cold', 'cat', `strace -c cat ${FILE} > /dev/null`, straceSummary(coldUsecs), L('strace -c, cold cache', 'strace -c, cache nguội'))],
  });

  t.phase(L('Second run: the cache is warm', 'Lần chạy thứ hai: cache đã ấm'));
  t.hop('cat', 'kernel', { duration: 1, title: same(`read(3, 0x7f3a1c000000, ${CHUNK})`), detail: L('A new cat process, the same file.', 'Một tiến trình cat mới, cùng file đó.') });
  t.hop('kernel', 'cache', {
    duration: 1,
    status: 'success',
    title: L('Page cache: hit', 'Page cache: hit'),
    detail: L(
      `Every page is still cached, so a read is just a copy: about ${warmUsecs} µs instead of ${coldUsecs} µs. The disk is not touched at all. This is why a second \`grep\` over the same logs is so much faster, and why "free" memory shrinks after it.`,
      `Mọi trang vẫn còn trong cache, nên mỗi lần đọc chỉ là một lần chép: khoảng ${warmUsecs} µs thay vì ${coldUsecs} µs. Ổ đĩa hoàn toàn không bị đụng tới. Đó là lý do lệnh \`grep\` thứ hai trên cùng đám log nhanh hơn hẳn, và cũng là lý do bộ nhớ "free" co lại sau đó.`,
    ),
  });
  t.hop('kernel', 'cat', {
    duration: 1,
    status: 'success',
    title: same(`= ${CHUNK}`),
    detail: L('The same calls, the same counts; only the time spent inside read() changed. `strace -c` tells you where a program spends its time in the kernel, at the price of slowing every call down.', 'Cùng các lời gọi, cùng số lần; chỉ thời gian nằm trong read() là thay đổi. `strace -c` cho bạn biết chương trình tốn thời gian ở đâu trong kernel, với cái giá là mọi lời gọi đều chậm đi.'),
    state: [terminal('strace-warm', 'cat', `strace -c cat ${FILE} > /dev/null`, straceSummary(warmUsecs), L('strace -c, warm cache', 'strace -c, cache ấm'))],
  });

  return t.build(
    {
      ok: true,
      code: 'cached',
      summary: L(`${READS + 2} reads both times: ${coldUsecs} µs each from disk, ${warmUsecs} µs each from the page cache.`, `Cả hai lần đều ${READS + 2} lần đọc: mỗi lần ${coldUsecs} µs khi từ đĩa, ${warmUsecs} µs khi từ page cache.`),
    },
    { reads: READS + 2, coldUsecs, warmUsecs },
  );
}

// --- 2. The page cache --------------------------------------------------------------------------

const PC_NODES: TraceNode[] = [
  { id: 'backup', kind: 'process', label: same('tar (backup)'), caption: L('reads 5 GiB of /srv', 'đọc 5 GiB từ /srv'), position: { x: 0, y: 40 } },
  { id: 'app', kind: 'process', label: L('Java service', 'Service Java'), caption: '-Xms3g -XX:+AlwaysPreTouch', position: { x: 0, y: 240 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'mm · kswapd', position: { x: 240, y: 140 } },
  { id: 'ram', kind: 'storage', label: same('RAM'), caption: '8 GiB', position: { x: 480, y: 140 } },
  { id: 'disk', kind: 'storage', label: same('/dev/nvme1n1'), caption: '/srv · gp3', position: { x: 720, y: 140 } },
];
const PC_LINKS: TraceLink[] = [
  { id: 'backup-kernel', a: 'backup', b: 'kernel', label: 'read()', logical: true },
  { id: 'app-kernel', a: 'app', b: 'kernel', label: L('page faults', 'page fault'), logical: true },
  { id: 'kernel-ram', a: 'kernel', b: 'ram', label: L('page frames', 'page frame') },
  { id: 'ram-disk', a: 'ram', b: 'disk', label: 'block I/O' },
];

const BOOTED: Memory = { anon: 1100, kernel: 380, cache: 520, shared: 14, swapTotal: 0, swapUsed: 0 };
const AFTER_BACKUP: Memory = { ...BOOTED, cache: BOOTED.cache + 5120 };
const APP_HEAP = 3100;
/** kswapd stops once free memory is back above the high watermark. */
const HIGH_WMARK = 120;
const AFTER_APP: Memory = { ...BOOTED, anon: BOOTED.anon + APP_HEAP, cache: 7851 - BOOTED.anon - APP_HEAP - BOOTED.kernel - HIGH_WMARK };
const AFTER_DROP: Memory = { ...AFTER_APP, cache: 200 };

const avail = (memory: Memory) => report(memory).available;
const free = (memory: Memory) => report(memory).free;

export function pageCacheScenario(): Trace {
  const t = traceBuilder({ id: 'linux-kernel-page-cache', title: L('Where did the free memory go?', 'Bộ nhớ trống đi đâu rồi?'), nodes: PC_NODES, links: PC_LINKS, lanes: ['backup', 'app', 'kernel', 'ram', 'disk'] });

  t.phase(L('07:00, just booted', '07:00, vừa khởi động'));
  t.local('ram', {
    title: L(`${free(BOOTED)} MiB free`, `${free(BOOTED)} MiB trống`),
    detail: L('Freshly booted, most of RAM is simply unused. Unused RAM does nothing for anyone.', 'Vừa khởi động, phần lớn RAM chỉ đơn giản là chưa dùng tới. RAM không dùng chẳng giúp được ai.'),
    state: [freePanel('ram', BOOTED)],
  });

  t.phase(L('07:10, the backup reads 5 GiB', '07:10, bản backup đọc 5 GiB'));
  t.hop('backup', 'kernel', { duration: 2, title: same('read(4, …, 131072) × 40960'), detail: L('tar reads every file under /srv once.', 'tar đọc mọi file trong /srv một lần.') });
  t.hop('kernel', 'ram', {
    duration: 4,
    title: L('Every page read stays cached', 'Mọi trang đã đọc đều được giữ trong cache'),
    detail: L(
      `The kernel keeps file pages after the read, in case anyone wants them again. \`free\` drops to ${free(AFTER_BACKUP)} MiB and a dashboard that graphs it turns red. But \`available\` is still ${avail(AFTER_BACKUP)} MiB: clean cached pages can be dropped instantly, because their data is already on disk.`,
      `Kernel giữ lại các trang file sau khi đọc, phòng khi có ai cần lại. \`free\` tụt xuống ${free(AFTER_BACKUP)} MiB và dashboard nào vẽ con số này đều chuyển đỏ. Nhưng \`available\` vẫn là ${avail(AFTER_BACKUP)} MiB: các trang cache sạch có thể bỏ ngay lập tức, vì dữ liệu của chúng đã nằm trên đĩa.`,
    ),
    state: [freePanel('ram', AFTER_BACKUP)],
  });

  t.phase(L('07:30, an application needs 3 GiB', '07:30, một ứng dụng cần 3 GiB'));
  t.hop('app', 'kernel', {
    duration: 2,
    title: L(`Page faults for a ${APP_HEAP} MiB heap`, `Page fault cho một heap ${APP_HEAP} MiB`),
    detail: L('The JVM touches its whole heap at start (AlwaysPreTouch), so it needs real pages now.', 'JVM chạm vào toàn bộ heap ngay khi khởi động (AlwaysPreTouch), nên nó cần trang thật ngay bây giờ.'),
  });
  t.hop('kernel', 'ram', {
    duration: 4,
    status: 'success',
    title: L('kswapd evicts cold cache', 'kswapd đẩy cache nguội ra'),
    detail: L(
      `Free memory runs out, kswapd wakes up and drops the least recently used file pages, the backup's, until free memory is back above the high watermark. Nothing is written: the pages were clean. The application never waits for disk. \`used\` rises to ${report(AFTER_APP).used} MiB, buff/cache falls to ${AFTER_APP.cache} MiB, and \`available\` (${avail(AFTER_APP)} MiB) fell by about what the heap took.`,
      `Bộ nhớ trống cạn, kswapd thức dậy và bỏ các trang file ít được dùng gần đây nhất, tức của bản backup, cho tới khi bộ nhớ trống trở lại trên high watermark. Không có gì phải ghi: các trang đều sạch. Ứng dụng không bao giờ phải chờ đĩa. \`used\` tăng lên ${report(AFTER_APP).used} MiB, buff/cache giảm xuống ${AFTER_APP.cache} MiB, và \`available\` (${avail(AFTER_APP)} MiB) giảm đúng khoảng bằng phần heap đã lấy.`,
    ),
    state: [freePanel('ram', AFTER_APP)],
  });

  t.phase(L('The myth: drop the caches', 'Lầm tưởng: bỏ hết cache'));
  t.local('kernel', {
    status: 'error',
    title: same('sync; echo 3 > /proc/sys/vm/drop_caches'),
    detail: L(
      `Someone "frees memory". \`free\` jumps to ${free(AFTER_DROP)} MiB, but \`available\` is ${avail(AFTER_DROP)} MiB, exactly what it was: the kernel would have given that cache up the moment anyone asked. Nothing was gained, and the warm data is gone.`,
      `Ai đó "giải phóng bộ nhớ". \`free\` nhảy lên ${free(AFTER_DROP)} MiB, nhưng \`available\` là ${avail(AFTER_DROP)} MiB, y như trước: kernel vốn sẽ nhả chỗ cache đó ngay khi có ai cần. Không được lợi gì, mà dữ liệu đang ấm thì mất.`,
    ),
    state: [freePanel('ram', AFTER_DROP)],
  });
  t.hop('ram', 'disk', {
    duration: 6,
    status: 'error',
    title: L('Everything is read from disk again', 'Mọi thứ lại phải đọc từ đĩa'),
    detail: L('The next request for a configuration file, a library or yesterday\'s log goes to the disk. Dropping caches is a benchmarking tool, not a fix.', 'Lần tới cần một file cấu hình, một thư viện hay file log hôm qua, yêu cầu lại phải xuống đĩa. Bỏ cache là công cụ để đo benchmark, không phải cách sửa lỗi.'),
  });

  return t.build(
    {
      ok: true,
      code: 'available',
      summary: L(
        `free went ${free(BOOTED)} → ${free(AFTER_BACKUP)} → ${free(AFTER_APP)} → ${free(AFTER_DROP)} MiB; available went ${avail(BOOTED)} → ${avail(AFTER_BACKUP)} → ${avail(AFTER_APP)} → ${avail(AFTER_DROP)} MiB. Watch available.`,
        `free đi từ ${free(BOOTED)} → ${free(AFTER_BACKUP)} → ${free(AFTER_APP)} → ${free(AFTER_DROP)} MiB; available đi từ ${avail(BOOTED)} → ${avail(AFTER_BACKUP)} → ${avail(AFTER_APP)} → ${avail(AFTER_DROP)} MiB. Hãy nhìn available.`,
      ),
    },
    { freeAfterBackup: free(AFTER_BACKUP), availableAfterBackup: avail(AFTER_BACKUP), availableBeforeDrop: avail(AFTER_APP), availableAfterDrop: avail(AFTER_DROP) },
  );
}

// --- 3. Load average ----------------------------------------------------------------------------

const LOAD_NODES: TraceNode[] = [
  { id: 'jobs', kind: 'process', label: L('Workload', 'Khối lượng công việc'), caption: 'gzip · rsync', position: { x: 0, y: 140 } },
  { id: 'sched', kind: 'service', label: L('Scheduler', 'Bộ lập lịch'), caption: L('run queues · nice weights', 'run queue · trọng số nice'), position: { x: 240, y: 140 } },
  { id: 'cpu', kind: 'server', label: same('4 vCPUs'), caption: 'CPU 0–3', position: { x: 480, y: 40 } },
  { id: 'disk', kind: 'storage', label: same('/dev/nvme1n1'), caption: 'gp3 · 3000 IOPS', position: { x: 480, y: 260 } },
];
const LOAD_LINKS: TraceLink[] = [
  { id: 'jobs-sched', a: 'jobs', b: 'sched', label: L('runnable / blocked', 'sẵn sàng chạy / bị chặn'), logical: true },
  { id: 'sched-cpu', a: 'sched', b: 'cpu', label: L('context switch', 'chuyển ngữ cảnh') },
  { id: 'sched-disk', a: 'sched', b: 'disk', label: L('D: waiting on I/O', 'D: đang chờ I/O'), logical: true },
];

interface LoadPhase {
  seconds: number;
  /** Tasks counted by the load average: R plus D. */
  active: number;
  running: number;
  top: Omit<TopSummary, 'loads' | 'clock' | 'up' | 'users' | 'memory' | 'tasks'>;
  vmstat: { r: number; b: number; bi: number; us: number; sy: number; id: number; wa: number; cs: number; in: number };
}

const LOAD_MEMORY: Memory = { anon: 2210, kernel: 410, cache: 4600, shared: 18, swapTotal: 0, swapUsed: 0 };
const TOTAL_TASKS = 187;

function advance(loads: Loads, phase: LoadPhase): Loads {
  let next = loads;
  for (let tick = 0; tick < phase.seconds / 5; tick += 1) next = loadTick(next, phase.active);
  return next;
}

function loadPanels(loads: Loads, elapsed: number, phase: LoadPhase): StatePanel[] {
  // The trace starts at 10:04:00.
  const clock = `10:${String(4 + Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  const top = topSummary({
    clock,
    up: [41, 3, 12 + Math.floor(elapsed / 60)],
    users: 2,
    loads,
    tasks: { total: TOTAL_TASKS, running: phase.running, sleeping: TOTAL_TASKS - phase.running, stopped: 0, zombie: 0 },
    cpu: phase.top.cpu,
    memory: LOAD_MEMORY,
  });
  const r = report(LOAD_MEMORY);
  const vm = vmstatLine({ ...phase.vmstat, swpd: 0, free: r.free * 1024, buff: 88_312, cache: (LOAD_MEMORY.cache * 1024) - 88_312, si: 0, so: 0, bo: 140, st: 0 });
  return [terminal('top', 'sched', 'top -bn1 | head -5', top), terminal('vmstat', 'sched', 'vmstat 5 2 | tail -1', [...VMSTAT_HEADER, vm])];
}

const PHASES: Record<'cpu' | 'nice' | 'io', LoadPhase> = {
  cpu: {
    seconds: 60,
    active: 4,
    running: 4,
    top: { cpu: { us: 99.2, sy: 0.6, ni: 0, id: 0.2, wa: 0, hi: 0, si: 0, st: 0 } },
    vmstat: { r: 4, b: 0, bi: 6200, us: 99, sy: 1, id: 0, wa: 0, cs: 412, in: 4120 },
  },
  nice: {
    seconds: 60,
    active: 8,
    running: 8,
    top: { cpu: { us: 89.9, sy: 0.6, ni: 9.3, id: 0.2, wa: 0, hi: 0, si: 0, st: 0 } },
    vmstat: { r: 8, b: 0, bi: 12_100, us: 99, sy: 1, id: 0, wa: 0, cs: 980, in: 4210 },
  },
  io: {
    seconds: 120,
    active: 13,
    running: 1,
    top: { cpu: { us: 1.8, sy: 1.6, ni: 0, id: 24.9, wa: 71.4, hi: 0, si: 0.3, st: 0 } },
    vmstat: { r: 1, b: 12, bi: 47_800, us: 2, sy: 2, id: 25, wa: 71, cs: 6100, in: 9020 },
  },
};

/** Share of one CPU for a nice-0 task paired with a nice-10 task: weights 1024 and 110. */
const NICE0 = 1024;
const NICE10 = 110;

export function loadScenario(): Trace {
  const t = traceBuilder({ id: 'linux-kernel-load', title: L('Load average is not CPU usage', 'Load average không phải mức dùng CPU'), nodes: LOAD_NODES, links: LOAD_LINKS, lanes: ['jobs', 'sched', 'cpu', 'disk'] });
  let loads = fixedLoads([0.15, 0.1, 0.05]);
  let elapsed = 0;

  t.phase(L('Four CPU-bound jobs on four CPUs', 'Bốn job nặng CPU trên bốn CPU'));
  t.hop('jobs', 'sched', { duration: 2, title: same('gzip -9 × 4'), detail: L('Four compressors, always runnable: state R.', 'Bốn trình nén, lúc nào cũng sẵn sàng chạy: trạng thái R.') });
  loads = advance(loads, PHASES.cpu);
  elapsed += PHASES.cpu.seconds;
  t.hop('sched', 'cpu', {
    duration: 6,
    status: 'success',
    title: L(`After 60 s: load ${loadsText(loads)}`, `Sau 60 giây: load ${loadsText(loads)}`),
    detail: L(
      'Every 5 seconds the kernel counts tasks that are running or waiting for a CPU, plus tasks in uninterruptible sleep, and folds the count into three exponentially damped averages. After a full minute of exactly 4 busy tasks the 1-minute figure is still well short of 4: it is a moving average, not a meter. Four tasks on four CPUs means fully used, no queue.',
      'Cứ mỗi 5 giây, kernel đếm số task đang chạy hoặc đang chờ CPU, cộng các task đang ngủ không thể ngắt, rồi gộp con số đó vào ba trung bình giảm dần theo hàm mũ. Sau trọn một phút với đúng 4 task bận, con số 1 phút vẫn còn kém xa 4: đó là trung bình trượt, không phải đồng hồ đo tức thời. Bốn task trên bốn CPU nghĩa là dùng hết, không có hàng đợi.',
    ),
    state: loadPanels(loads, elapsed, PHASES.cpu),
  });

  t.phase(L('Eight jobs, four of them at nice 10', 'Tám job, bốn trong số đó ở nice 10'));
  t.hop('jobs', 'sched', { duration: 2, title: same('nice -n 10 gzip -9 × 4'), detail: L('Four more compressors start, at lower priority.', 'Thêm bốn trình nén khởi động, với độ ưu tiên thấp hơn.') });
  loads = advance(loads, PHASES.nice);
  elapsed += PHASES.nice.seconds;
  const share = (NICE0 / (NICE0 + NICE10)) * 100;
  t.hop('sched', 'cpu', {
    duration: 6,
    status: 'info',
    title: L(`After 60 s: load ${loadsText(loads)}`, `Sau 60 giây: load ${loadsText(loads)}`),
    detail: L(
      `The scheduler gives each runnable task CPU time in proportion to its weight: ${NICE0} at nice 0, ${NICE10} at nice 10. Sharing a CPU, the nice-0 job gets ${share.toFixed(1)}% and the nice-10 job the rest, which top shows as \`ni\`. But load counts tasks, not weights: 8 runnable tasks on 4 CPUs is a load heading for 8 whatever their nice values, and it means half of them are waiting at any moment.`,
      `Bộ lập lịch chia thời gian CPU cho mỗi task sẵn sàng chạy theo tỉ lệ trọng số của nó: ${NICE0} ở nice 0, ${NICE10} ở nice 10. Khi dùng chung một CPU, job nice 0 được ${share.toFixed(1)}% còn job nice 10 nhận phần còn lại, mà top hiển thị là \`ni\`. Nhưng load đếm số task, không đếm trọng số: 8 task sẵn sàng chạy trên 4 CPU sẽ đưa load về 8 bất kể giá trị nice, và nghĩa là lúc nào cũng có một nửa trong số đó đang phải chờ.`,
    ),
    state: loadPanels(loads, elapsed, PHASES.nice),
  });

  t.phase(L('Twelve copies stuck on a slow disk', 'Mười hai bản sao kẹt trên một ổ đĩa chậm'));
  t.hop('jobs', 'sched', { duration: 2, title: same('rsync × 12'), detail: L('The compressors finish. Twelve rsync processes start copying many small files off a volume that is at its IOPS limit.', 'Các trình nén chạy xong. Mười hai tiến trình rsync bắt đầu chép rất nhiều file nhỏ từ một volume đang chạm giới hạn IOPS.') });
  t.hop('sched', 'disk', {
    duration: 6,
    status: 'info',
    title: L('12 tasks in state D', '12 task ở trạng thái D'),
    detail: L(
      'Each rsync issues a read and sleeps in uninterruptible state until the device completes it. They use almost no CPU, but Linux, unlike most other Unix systems, counts D-state tasks in the load average, because they are waiting for a resource just as surely as a runnable task waits for a CPU.',
      'Mỗi rsync gửi một yêu cầu đọc rồi ngủ ở trạng thái không thể ngắt cho tới khi thiết bị hoàn tất. Chúng gần như không dùng CPU, nhưng Linux, khác với phần lớn các hệ Unix khác, tính các task ở trạng thái D vào load average, vì chúng cũng đang chờ một tài nguyên y như một task sẵn sàng chạy đang chờ CPU.',
    ),
  });
  loads = advance(loads, PHASES.io);
  elapsed += PHASES.io.seconds;
  t.hop('sched', 'cpu', {
    duration: 6,
    status: 'error',
    title: L(`After 2 min: load ${loadsText(loads)}, CPUs ${PHASES.io.top.cpu.id}% idle`, `Sau 2 phút: load ${loadsText(loads)}, CPU rảnh ${PHASES.io.top.cpu.id}%`),
    detail: L(
      `A load of ${loadsText(loads).split(', ')[0]} on 4 CPUs looks like an overloaded machine, yet the CPUs are mostly in \`wa\`: idle, with I/O outstanding. vmstat's \`b\` column shows the ${PHASES.io.vmstat.b} blocked tasks. Adding CPUs would change nothing; the bottleneck is the disk. Always read load next to \`%Cpu(s)\`, \`wa\` and the \`r\` and \`b\` columns.`,
      `Load ${loadsText(loads).split(', ')[0]} trên 4 CPU trông như một máy quá tải, vậy mà CPU chủ yếu nằm ở \`wa\`: đang rảnh, trong khi còn I/O chưa xong. Cột \`b\` của vmstat cho thấy ${PHASES.io.vmstat.b} task đang bị chặn. Thêm CPU sẽ không thay đổi gì; nút thắt là ổ đĩa. Luôn đọc load cùng với \`%Cpu(s)\`, \`wa\`, và hai cột \`r\`, \`b\`.`,
    ),
    state: loadPanels(loads, elapsed, PHASES.io),
  });

  return t.build(
    {
      ok: true,
      code: 'io-bound',
      summary: L(`Final load ${loadsText(loads)} with the CPUs ${PHASES.io.top.cpu.id}% idle and ${PHASES.io.top.cpu.wa}% in iowait.`, `Load cuối cùng ${loadsText(loads)} trong khi CPU rảnh ${PHASES.io.top.cpu.id}% và ${PHASES.io.top.cpu.wa}% ở iowait.`),
    },
    { load1: loadsText(loads).split(', ')[0] ?? '', idle: PHASES.io.top.cpu.id },
  );
}

export const SCENARIO_TEXT: Record<'syscalls' | 'page-cache' | 'load', { label: LocalizedText; description: LocalizedText }> = {
  syscalls: {
    label: L('Crossing into the kernel', 'Bước qua ranh giới vào kernel'),
    description: L('cat reads a 64 MiB file twice: system calls, a sleep in state D, the page cache, and what `strace -c` reports.', 'cat đọc một file 64 MiB hai lần: system call, một lần ngủ ở trạng thái D, page cache, và những gì `strace -c` báo cáo.'),
  },
  'page-cache': {
    label: L('Where did the free memory go?', 'Bộ nhớ trống đi đâu rồi?'),
    description: L('A backup fills the cache, an application takes it back, and someone drops the caches for nothing.', 'Một bản backup lấp đầy cache, một ứng dụng lấy lại chỗ đó, và ai đó bỏ hết cache mà chẳng được gì.'),
  },
  load: {
    label: L('Load average is not CPU usage', 'Load average không phải mức dùng CPU'),
    description: L('Four busy jobs, eight jobs with nice, then twelve tasks stuck in D: what load counts and what it does not.', 'Bốn job bận, tám job có nice, rồi mười hai task kẹt ở D: load đếm gì và không đếm gì.'),
  },
};
