import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Three processes under observation: one that leaks descriptors until
 * accept() fails, one in state D that a SIGKILL cannot reach, and one that
 * is healthy until somebody attaches strace to it.
 */

// --- Scenario 1: the leak ------------------------------------------------------------------------

const LEAK_NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Clients', 'Client'), position: { x: 0, y: 160 } },
  { id: 'app', kind: 'process', label: same('thumbd'), caption: 'PID 3120 · nofile 1024', position: { x: 240, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('lowest free number wins', 'lấy số trống nhỏ nhất'), position: { x: 480, y: 160 } },
  { id: 'fds', kind: 'storage', label: L('Descriptor table', 'Bảng descriptor'), caption: '/proc/3120/fd', position: { x: 720, y: 160 } },
];
const LEAK_LINKS: TraceLink[] = [
  { id: 'client-app', a: 'client', b: 'app', label: 'TCP' },
  { id: 'app-kernel', a: 'app', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-fds', a: 'kernel', b: 'fds', label: L('allocate', 'cấp phát') },
];

class Descriptors {
  readonly open = new Map<number, string>([[0, '/dev/null'], [1, 'socket:[40112]'], [2, 'socket:[40112]'], [3, 'anon_inode:[eventpoll]'], [4, 'socket:[40127] (LISTEN :8080)']]);
  constructor(readonly limit: number) {}

  /** The lowest free number, or -1 for EMFILE. */
  add(target: string): number {
    for (let fd = 0; fd < this.limit; fd += 1) {
      if (this.open.has(fd)) continue;
      this.open.set(fd, target);
      return fd;
    }
    return -1;
  }

  panel(id: string): StatePanel {
    const rows = [...this.open].sort(([a], [b]) => a - b).slice(-5).map(([fd, target]) => [`${fd} -> ${target}`]);
    return { id, nodeId: 'fds', title: L(`ls -l /proc/3120/fd: ${this.open.size} open, the last ones`, `ls -l /proc/3120/fd: ${this.open.size} đang mở, vài dòng cuối`), rows };
  }
}

export function leakScenario(): Trace {
  const table = new Descriptors(1024);
  const t = traceBuilder({ id: 'linux-fd-leak', title: L('One forgotten close()', 'Một close() bị quên'), nodes: LEAK_NODES, links: LEAK_LINKS, lanes: ['client', 'app', 'kernel', 'fds'] });
  t.phase(L('A good request', 'Một request bình thường'));
  const connection = table.add('socket:[51001]');
  t.hop('client', 'app', { title: same(`accept4(4, …) = ${connection}`), detail: L('A descriptor is an index into a table of this process. The kernel hands out the lowest free number.', 'Descriptor là chỉ số trong một bảng của riêng tiến trình này. Kernel luôn cấp số trống nhỏ nhất.'), state: [table.panel('accepted')] });
  const image = table.add('/var/cache/thumbd/4417.webp');
  t.hop('app', 'kernel', { title: same(`openat(…, "4417.webp", O_RDONLY) = ${image}`), detail: L('The file is read and sent, then both numbers are closed and become free again.', 'File được đọc và gửi đi, rồi cả hai số được đóng và lại trống.') });
  table.open.delete(connection);
  table.open.delete(image);

  t.phase(L('A request that fails', 'Một request thất bại'));
  table.add('/var/cache/thumbd/broken-1.webp');
  t.hop('app', 'kernel', { status: 'error', title: L('Decode error: return without close()', 'Lỗi giải mã: return mà không close()'), detail: L('The image is damaged, the function returns early, and the descriptor stays. The answer is a proper 422, so nobody is alarmed.', 'Ảnh bị hỏng, hàm return sớm, và descriptor ở lại. Câu trả lời là một mã 422 đàng hoàng, nên không ai để ý.'), state: [table.panel('one-leaked')] });
  let failures = 1;
  while (table.add(`/var/cache/thumbd/broken-${failures + 1}.webp`) !== -1) failures += 1;
  t.phase(L('Nine days later', 'Chín ngày sau'));
  t.hop('kernel', 'fds', { wait: 5000, status: 'error', title: L(`${failures} leaked descriptors: the table is full`, `${failures} descriptor bị rò: bảng đã đầy`), detail: L('Nothing else changed: CPU and memory look normal, and the limit of 1024 is reached exactly.', 'Không có gì khác thay đổi: CPU và bộ nhớ trông bình thường, và giới hạn 1024 vừa đúng bị chạm tới.'), state: [table.panel('full')] });
  const refused = table.add('socket:[99001]');
  t.hop('client', 'app', { status: 'error', title: same(`accept4(4, …) = ${refused} EMFILE (Too many open files)`), detail: L('The connection stays in the accept queue, so epoll reports the listening socket as ready again at once. Many servers now spin: 100% CPU, the same error thousands of times a second, and no request served.', 'Kết nối vẫn nằm trong accept queue, nên epoll lập tức báo socket lắng nghe đã sẵn sàng trở lại. Nhiều server lúc này quay vòng: 100% CPU, cùng một lỗi hàng nghìn lần mỗi giây, và không request nào được phục vụ.') });
  t.local('fds', { title: L('Count what is open, by target', 'Đếm những gì đang mở, theo đích'), detail: L('Group the targets and the leak names itself: hundreds of files from one directory, where there should be a handful.', 'Gom nhóm theo đích và chỗ rò tự khai tên: hàng trăm file từ cùng một thư mục, trong khi đáng lẽ chỉ có vài file.'), state: [{ id: 'grouped', nodeId: 'fds', title: same("readlink /proc/3120/fd/* | sed 's/[0-9].*//' | sort | uniq -c | sort -rn | head -n 1"), rows: [[`${String(failures).padStart(7)} /var/cache/thumbd/broken-`]] }] });
  return t.build({ ok: false, code: 'emfile', summary: L(`${failures} failed requests, one descriptor each, and the service stopped accepting.`, `${failures} request thất bại, mỗi cái một descriptor, và service ngừng nhận kết nối.`) }, { failures, open: table.open.size, refused });
}

// --- Scenario 2: uninterruptible sleep -------------------------------------------------------------

const D_NODES: TraceNode[] = [
  { id: 'admin', kind: 'user', label: L('You', 'Bạn'), caption: 'root', position: { x: 0, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'ext4 · jbd2', position: { x: 240, y: 160 } },
  { id: 'proc', kind: 'process', label: same('ledger-writer'), caption: 'PID 3310', position: { x: 480, y: 40 } },
  { id: 'volume', kind: 'storage', label: L('Network volume', 'Ổ đĩa mạng'), caption: '/dev/nvme1n1', position: { x: 480, y: 280 } },
];
const D_LINKS: TraceLink[] = [
  { id: 'admin-kernel', a: 'admin', b: 'kernel', label: 'syscall', logical: true },
  { id: 'proc-kernel', a: 'proc', b: 'kernel', label: 'fsync()', logical: true },
  { id: 'kernel-volume', a: 'kernel', b: 'volume', label: 'block I/O' },
];

export function dStateScenario(): Trace {
  const pending = (signal: number) => (1n << BigInt(signal - 1)).toString(16).padStart(16, '0');
  const status = (id: string, state: string, signal?: number): StatePanel => ({ id, nodeId: 'proc', title: same("grep -E '^(State|ShdPnd)' /proc/3310/status"), rows: [[`State:\t${state}`], [`ShdPnd:\t${signal ? pending(signal) : '0'.repeat(16)}`]] });
  const t = traceBuilder({ id: 'linux-d-state', title: L('kill -9 has no effect', 'kill -9 không có tác dụng'), nodes: D_NODES, links: D_LINKS, lanes: ['admin', 'kernel', 'proc', 'volume'] });
  t.phase(L('The volume stops answering', 'Ổ đĩa ngừng trả lời'));
  t.hop('proc', 'kernel', { title: same('fsync(6)'), detail: L('The process asks for its data to be made durable and sleeps until the journal commit is done.', 'Tiến trình yêu cầu dữ liệu phải bền vững và ngủ cho tới khi journal commit xong.') });
  t.hop('kernel', 'volume', { status: 'dropped', title: L('Write request, no answer', 'Yêu cầu ghi, không có trả lời'), detail: L('A fault in the storage network. The kernel cannot tell a slow disk from a dead one, so it waits.', 'Mạng lưu trữ gặp sự cố. Kernel không phân biệt được đĩa chậm với đĩa chết, nên nó chờ.'), state: [status('d', 'D (disk sleep)')] });
  t.hop('admin', 'kernel', {
    title: same('cat /proc/3310/stack'),
    detail: L('The kernel stack, readable by root only, says what the wait is about: a journal commit, reached from fsync.', 'Stack phía kernel, chỉ root đọc được, cho biết đang chờ điều gì: một lần journal commit, đi vào từ fsync.'),
    state: [{ id: 'stack', nodeId: 'kernel', title: same('/proc/3310/stack'), rows: [['[<0>] jbd2_log_wait_commit+0xf1/0x160'], ['[<0>] jbd2_complete_transaction+0x5c/0x90'], ['[<0>] ext4_fc_commit+0x17f/0x8a0'], ['[<0>] ext4_sync_file+0x1b0/0x3a0'], ['[<0>] do_fsync+0x38/0x70'], ['[<0>] __x64_sys_fsync+0x10/0x20'], ['[<0>] do_syscall_64+0x5c/0x90']] }],
  });
  t.phase(same('kill -9 3310'));
  t.hop('admin', 'kernel', { status: 'error', title: L('kill returns 0, the process stays', 'kill trả về 0, tiến trình vẫn còn'), detail: L('SIGKILL is recorded as pending: bit 9 is set in ShdPnd. A signal takes effect when the process wakes up, and an uninterruptible sleep ends only when the event it waits for arrives.', 'SIGKILL được ghi nhận là đang chờ: bit thứ 9 bật lên trong ShdPnd. Tín hiệu chỉ có tác dụng khi tiến trình thức dậy, mà giấc ngủ không thể ngắt chỉ kết thúc khi sự kiện nó chờ xảy ra.'), state: [status('pending', 'D (disk sleep)', 9)] });
  t.local('kernel', { wait: 120_000, status: 'error', title: same('INFO: task ledger-writer:3310 blocked for more than 120 seconds.'), detail: L('The hung-task detector writes this to dmesg. Each such process also adds 1 to the load average while the CPUs are idle. More kill commands, or a restart of the service, change nothing: look at the volume.', 'Bộ phát hiện hung task ghi dòng này vào dmesg. Mỗi tiến trình như vậy còn cộng thêm 1 vào load average trong khi CPU rảnh. Thêm lệnh kill hay restart service cũng không thay đổi gì: hãy nhìn vào ổ đĩa.') });
  t.phase(L('The volume is back', 'Ổ đĩa trở lại'));
  t.hop('volume', 'kernel', { wait: 60_000, status: 'success', title: L('The write completes', 'Lệnh ghi hoàn tất'), detail: L('The commit finishes and the sleeper is woken.', 'Commit xong và tiến trình đang ngủ được đánh thức.') });
  t.hop('kernel', 'proc', { status: 'success', title: L('Now SIGKILL is delivered: status 137', 'Giờ SIGKILL mới được giao: status 137'), detail: L('On its way back to user space the process finds the pending signal and dies. It was never immune, only out of reach.', 'Trên đường quay về user space, tiến trình gặp tín hiệu đang chờ và chết. Nó chưa bao giờ miễn nhiễm, chỉ là chưa với tới được.') });
  return t.build({ ok: false, code: 'uninterruptible', summary: L('Three minutes in state D. The cure was the storage, not the signal.', 'Ba phút ở trạng thái D. Thứ chữa được là hệ thống lưu trữ, không phải tín hiệu.') }, { pendingMask: pending(9), exitStatus: 128 + 9 });
}

// --- Scenario 3: the price of strace -----------------------------------------------------------------

const CALLS = 900;
const WORK_US = 2300;
/** One ptrace stop: switch to strace, let it read registers and memory, switch back. */
const STOP_US = 15;
export const STOPS_PER_CALL = 2;
const LOAD_RPS = 200;

export const straceMs = (traced: number) => (WORK_US + traced * STOPS_PER_CALL * STOP_US) / 1000;

const STRACE_NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Clients', 'Client'), caption: `${LOAD_RPS} req/s`, position: { x: 0, y: 160 } },
  { id: 'app', kind: 'process', label: same('worker'), caption: L(`${CALLS} system calls per request`, `${CALLS} system call mỗi request`), position: { x: 240, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: 'ptrace', position: { x: 480, y: 160 } },
  { id: 'strace', kind: 'process', label: same('strace'), position: { x: 720, y: 160 } },
];
const STRACE_LINKS: TraceLink[] = [
  { id: 'client-app', a: 'client', b: 'app', label: 'HTTP' },
  { id: 'app-kernel', a: 'app', b: 'kernel', label: 'syscall', logical: true },
  { id: 'kernel-strace', a: 'kernel', b: 'strace', label: 'ptrace', logical: true },
];

export function straceScenario(): Trace {
  const t = traceBuilder({ id: 'linux-strace-cost', title: L('What strace costs the process it watches', 'strace bắt tiến trình bị theo dõi trả giá ra sao'), nodes: STRACE_NODES, links: STRACE_LINKS, lanes: ['client', 'app', 'kernel', 'strace'] });
  const rps = (ms: number) => Math.floor(1000 / ms);
  const before = straceMs(0);
  const after = straceMs(CALLS);
  const load = (id: string, ms: number): StatePanel => ({ id, nodeId: 'app', title: L('One worker', 'Một worker'), rows: [{ label: L('time per request', 'thời gian mỗi request'), value: `${ms.toFixed(1)} ms` }, { label: L('requests per second it can serve', 'số request mỗi giây nó phục vụ được'), value: String(rps(ms)) }, { label: L('requests per second that arrive', 'số request mỗi giây đi tới'), value: String(LOAD_RPS) }] });
  t.phase(L('Before', 'Trước'));
  t.hop('client', 'app', { status: 'success', title: L(`A request takes ${before.toFixed(1)} ms`, `Một request mất ${before.toFixed(1)} ms`), detail: L('One worker easily keeps up with the traffic.', 'Một worker thừa sức theo kịp lưu lượng.'), state: [load('before', before)] });
  t.phase(same('strace -p 4551'));
  t.hop('app', 'kernel', { status: 'dropped', title: L('Stop at the entry of the call', 'Dừng ở lối vào của lời gọi'), detail: L('With ptrace attached, the kernel stops the worker before it runs the system call, and wakes strace.', 'Khi có ptrace, kernel dừng worker trước khi chạy system call, và đánh thức strace.') });
  t.hop('kernel', 'strace', { title: L('strace reads registers and memory', 'strace đọc thanh ghi và bộ nhớ'), detail: L('It decodes the arguments, prints a line, and lets the worker go on.', 'Nó giải mã các đối số, in một dòng, rồi cho worker chạy tiếp.') });
  t.hop('kernel', 'app', { status: 'dropped', title: L('Stop again at the exit', 'Lại dừng ở lối ra'), detail: L(`The return value is only known now. Two stops for each call, about ${STOPS_PER_CALL * STOP_US} µs in this model.`, `Lúc này mới biết giá trị trả về. Hai lần dừng cho mỗi lời gọi, khoảng ${STOPS_PER_CALL * STOP_US} µs trong mô hình này.`) });
  t.hop('client', 'app', { status: 'error', title: L(`A request now takes ${after.toFixed(1)} ms`, `Một request giờ mất ${after.toFixed(1)} ms`), detail: L(`${CALLS} calls, ${CALLS * STOPS_PER_CALL} stops. The worker can no longer keep up, requests queue, and clients time out. A filter such as \`-e trace=openat\` prints less but, on a process attached with -p, still stops at every call.`, `${CALLS} lời gọi, ${CALLS * STOPS_PER_CALL} lần dừng. Worker không còn theo kịp, request xếp hàng, và client bị timeout. Bộ lọc như \`-e trace=openat\` in ít hơn, nhưng với tiến trình được gắn bằng -p thì vẫn dừng ở mọi lời gọi.`), state: [load('after', after)] });
  t.local('strace', { status: 'info', title: L('Look first where it costs nothing', 'Hãy xem trước ở những chỗ không tốn gì'), detail: L('/proc/PID/wchan, status and fd are only read. If you need the calls, limit the time with `timeout 5 strace -p PID`, take one worker out of the load balancer, or use `perf trace`, which records without stopping the process.', '/proc/PID/wchan, status và fd chỉ là đọc. Nếu cần thấy các lời gọi, hãy giới hạn thời gian bằng `timeout 5 strace -p PID`, rút một worker khỏi load balancer, hoặc dùng `perf trace`, công cụ ghi lại mà không dừng tiến trình.') });
  return t.build({ ok: rps(after) >= LOAD_RPS, code: 'overloaded', summary: L(`From ${rps(before)} to ${rps(after)} requests per second, by watching.`, `Từ ${rps(before)} xuống ${rps(after)} request mỗi giây, chỉ vì bị theo dõi.`) }, { before: rps(before), after: rps(after) });
}
