import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import type { Node } from '../filesystem-library/fs';
import { terminal } from '../kernel-keep/kernel';
import { ALL_CAPS, capMask, decide, deliver, DOCKER_CAPS, hostWrite, outsideUid, psThrough, uidMapLine, verdictText, type PrivilegedCall, type Sandbox, type Task, type Verdict } from './vault';

/**
 * Three traces: a container assembled by hand from an overlay, a cgroup and
 * six new namespaces; what being PID 1 of a PID namespace does to signals and
 * orphans; and what "root" may do in a default container compared with a
 * user namespace. Namespace inode numbers and PIDs are illustrative.
 */

// --- 1. A container, piece by piece -------------------------------------------------------------

const BOX = '/srv/box';
const CGROUP = '/sys/fs/cgroup/box';
const HOST_SHELL = 4410;
const BOX_SHELL = 4437;

/** The inode numbers of the initial namespaces are fixed in the kernel, except mnt and net. */
const HOST_NS: [type: string, inode: number][] = [
  ['cgroup', 4026531835],
  ['ipc', 4026531839],
  ['mnt', 4026531841],
  ['net', 4026531840],
  ['pid', 4026531836],
  ['user', 4026531837],
  ['uts', 4026531838],
];
const NEW_NS = ['mnt', 'uts', 'ipc', 'pid', 'cgroup', 'net'];
const boxNs = (type: string, inode: number) => (NEW_NS.includes(type) ? 4026532401 + NEW_NS.indexOf(type) : inode);

function nsPanel(): StatePanel {
  return {
    id: 'namespaces',
    nodeId: 'kernel',
    title: L('readlink /proc/PID/ns/*: host shell and box', 'readlink /proc/PID/ns/*: shell của máy và box'),
    columns: ['ns', `/proc/${HOST_SHELL}/ns`, `/proc/${BOX_SHELL}/ns`],
    rows: HOST_NS.map(([type, inode]) => [type, `${type}:[${inode}]`, `${type}:[${boxNs(type, inode)}]`]),
  };
}

const HOST_TASKS: Task[] = [
  { hostPid: 1, stat: 'Ss', comm: 'systemd' },
  { hostPid: 2, stat: 'S', comm: 'kthreadd' },
  { hostPid: 612, stat: 'Ssl', comm: 'dockerd' },
  { hostPid: HOST_SHELL, stat: 'S', comm: 'bash' },
];
const boxTasks = (shell: string, psPid: number): Task[] => [...HOST_TASKS, { hostPid: BOX_SHELL, boxPid: 1, stat: 'S', comm: shell }, { hostPid: BOX_SHELL + psPid - 1, boxPid: psPid, stat: 'R+', comm: 'ps' }];

const HAND_NODES: TraceNode[] = [
  { id: 'shell', kind: 'user', label: L('Root shell on the host', 'Shell root trên máy'), caption: `bash · PID ${HOST_SHELL}`, position: { x: 0, y: 160 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('namespaces · cgroups · overlayfs', 'namespace · cgroup · overlayfs'), position: { x: 240, y: 160 } },
  { id: 'cgroup', kind: 'stage', label: same('cgroup'), caption: CGROUP, position: { x: 480, y: 20 } },
  { id: 'box', kind: 'process', label: L('The box', 'Chiếc hộp'), caption: L(`PID 1 inside · ${BOX_SHELL} outside`, `bên trong: PID 1 · bên ngoài: ${BOX_SHELL}`), position: { x: 480, y: 160 } },
  { id: 'rootfs', kind: 'storage', label: same('overlayfs'), caption: 'lower + upper = merged', position: { x: 480, y: 300 } },
];
const HAND_LINKS: TraceLink[] = [
  { id: 'shell-kernel', a: 'shell', b: 'kernel', label: 'mount() · unshare()', logical: true },
  { id: 'kernel-cgroup', a: 'kernel', b: 'cgroup', label: L('limits', 'giới hạn') },
  { id: 'kernel-box', a: 'kernel', b: 'box', label: L('clone() · views', 'clone() · góc nhìn'), logical: true },
  { id: 'kernel-rootfs', a: 'kernel', b: 'rootfs', label: 'VFS' },
];

export function byHandScenario(): Trace {
  const t = traceBuilder({ id: 'linux-vaults-by-hand', title: L('A container, piece by piece', 'Một container, ghép từng mảnh'), nodes: HAND_NODES, links: HAND_LINKS, lanes: ['shell', 'kernel', 'cgroup', 'box', 'rootfs'] });

  t.phase(L('A root filesystem', 'Một root filesystem'));
  t.hop('shell', 'kernel', {
    duration: 2,
    title: same(`mount -t overlay overlay -o lowerdir=…,upperdir=…,workdir=… ${BOX}/merged`),
    detail: L(
      `An image is only a directory tree. \`tar\` unpacks a small Alpine root filesystem into \`${BOX}/lower\`; the overlay mount stacks an empty, writable \`upper\` on top and shows the result at \`merged\`. \`work\` is scratch space overlayfs needs on the same filesystem as \`upper\`.`,
      `Một image chỉ là một cây thư mục. \`tar\` giải nén một root filesystem Alpine nhỏ vào \`${BOX}/lower\`; mount overlay xếp một lớp \`upper\` trống, ghi được, lên trên và hiện kết quả ở \`merged\`. \`work\` là chỗ nháp overlayfs cần, nằm cùng filesystem với \`upper\`.`,
    ),
  });
  t.hop('kernel', 'rootfs', {
    duration: 1,
    status: 'success',
    title: L('Two trees, one view', 'Hai cây, một góc nhìn'),
    detail: L('Ten containers from the same image share one `lower`; each has only its own `upper`.', 'Mười container từ cùng một image dùng chung một `lower`; mỗi cái chỉ có `upper` của riêng mình.'),
    state: [terminal('overlay', 'rootfs', `findmnt -o TARGET,FSTYPE,OPTIONS ${BOX}/merged`, ['TARGET          FSTYPE  OPTIONS', `${BOX}/merged overlay rw,relatime,lowerdir=${BOX}/lower,upperdir=${BOX}/upper,workdir=${BOX}/work`])],
  });

  t.phase(L('Limits', 'Giới hạn'));
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same(`mkdir ${CGROUP} && echo $$ > ${CGROUP}/cgroup.procs`),
    detail: L(
      'A cgroup is a directory in the cgroup2 filesystem: creating the directory creates the group, and the kernel fills it with control files. Writing a PID to `cgroup.procs` moves that process in, and every child it forks later starts there too.',
      'Một cgroup là một thư mục trong filesystem cgroup2: tạo thư mục là tạo nhóm, và kernel tự điền vào đó các file điều khiển. Ghi một PID vào `cgroup.procs` sẽ chuyển tiến trình đó vào nhóm, và mọi tiến trình con nó fork về sau cũng bắt đầu ở đó.',
    ),
  });
  t.hop('kernel', 'cgroup', {
    duration: 1,
    status: 'success',
    title: L('Half a CPU, 256 MiB, 64 tasks', 'Nửa CPU, 256 MiB, 64 task'),
    detail: L(
      'Limits are written into files and take effect at once. A cgroup limits how much a process may **use**; it does not change what the process **sees**. That is the job of namespaces.',
      'Giới hạn được ghi vào file và có hiệu lực ngay. Cgroup giới hạn một tiến trình được **dùng** bao nhiêu; nó không thay đổi những gì tiến trình **nhìn thấy**. Đó là việc của namespace.',
    ),
    state: [terminal('limits', 'cgroup', `cd ${CGROUP}; head cpu.max memory.max pids.max`, ['==> cpu.max <==', '50000 100000', '', '==> memory.max <==', String(256 * 1024 * 1024), '', '==> pids.max <==', '64'])],
  });

  t.phase(L('New namespaces', 'Namespace mới'));
  t.hop('shell', 'kernel', {
    duration: 1,
    title: same('unshare --mount --uts --ipc --pid --net --cgroup --fork bash'),
    detail: L(
      '`unshare()` gives the calling process new namespaces of the listed types. The PID namespace is the exception: it applies only to children created **afterwards**, so `--fork` is required. Without it, the first child becomes PID 1, exits, and every later fork fails with `Cannot allocate memory`.',
      '`unshare()` trao cho tiến trình gọi các namespace mới thuộc những loại được liệt kê. Riêng PID namespace là ngoại lệ: nó chỉ áp dụng cho các tiến trình con được tạo **sau đó**, nên bắt buộc có `--fork`. Thiếu nó, tiến trình con đầu tiên trở thành PID 1, thoát ra, và mọi lần fork sau đó đều thất bại với `Cannot allocate memory`.',
    ),
  });
  t.hop('kernel', 'box', {
    duration: 1,
    status: 'success',
    title: L('Same kernel, six new views', 'Cùng một kernel, sáu góc nhìn mới'),
    detail: L(
      'Two processes share a namespace when the inode numbers match. Six differ; `user` is still the host\'s, so root in this box is real root. The new network namespace holds one `lo`, and it is down: the Linux Networking Workshop on the Networking island shows how to wire it up.',
      'Hai tiến trình ở chung một namespace khi số inode trùng nhau. Sáu loại đã khác; `user` vẫn là của máy, nên root trong hộp này là root thật. Network namespace mới chỉ có một `lo` đang tắt: Linux Networking Workshop trên đảo Networking chỉ cách đấu nối nó.',
    ),
    state: [nsPanel()],
  });
  t.local('box', {
    status: 'error',
    title: L('ps still lists the host', 'ps vẫn liệt kê cả máy'),
    detail: L(
      '`ps` does not ask the kernel for "my processes"; it reads `/proc`. The mount namespace is new, but it began as a copy, so `/proc` is still the procfs mounted for the host\'s PID namespace. A PID namespace without its own `/proc` looks as if it did not work.',
      '`ps` không hỏi kernel về "các tiến trình của tôi"; nó đọc `/proc`. Mount namespace đã mới, nhưng nó bắt đầu là một bản sao, nên `/proc` vẫn là procfs được mount cho PID namespace của máy. Một PID namespace không có `/proc` riêng trông như thể nó không hoạt động.',
    ),
    state: [terminal('ps-before', 'box', 'ps -eo pid,stat,comm', psThrough('host', boxTasks('bash', 6)))],
  });

  t.phase(L('Move in', 'Dọn vào'));
  t.hop('box', 'kernel', {
    duration: 1,
    title: same(`cd ${BOX}/merged && mkdir .old && pivot_root . .old`),
    detail: L(
      '`pivot_root` swaps the root mount of this mount namespace: `merged` becomes `/` and the old root hangs under `/.old`. Unlike `chroot`, which only changes where path lookup starts for one process, the old root can then be unmounted and is really gone.',
      '`pivot_root` tráo mount gốc của mount namespace này: `merged` trở thành `/` và root cũ treo ở `/.old`. Khác với `chroot`, vốn chỉ đổi điểm bắt đầu tra đường dẫn cho một tiến trình, root cũ sau đó có thể được unmount và biến mất thật sự.',
    ),
  });
  t.hop('kernel', 'box', {
    duration: 1,
    status: 'success',
    title: same('mount -t proc proc /proc; umount -l /.old; exec sh'),
    detail: L(
      'A procfs mounted from inside belongs to the box\'s PID namespace, so `ps` now shows two processes. The host still sees both of them, under other numbers: a PID namespace hides the outside from the inside, never the inside from the outside.',
      'Procfs được mount từ bên trong thuộc về PID namespace của hộp, nên giờ `ps` chỉ thấy hai tiến trình. Máy vẫn thấy cả hai, dưới những con số khác: PID namespace che bên ngoài khỏi bên trong, chứ không bao giờ che bên trong khỏi bên ngoài.',
    ),
    state: [
      terminal('ps-after', 'box', 'ps -eo pid,stat,comm', psThrough('box', boxTasks('sh', 9)), L('ps inside the box', 'ps bên trong hộp')),
      terminal('ps-host', 'shell', 'ps -eo pid,stat,comm', psThrough('host', boxTasks('sh', 9)), L('ps on the host, at the same moment', 'ps trên máy, cùng thời điểm')),
    ],
  });

  t.phase(L('Write, then leave', 'Ghi, rồi rời đi'));
  t.hop('kernel', 'rootfs', {
    duration: 1,
    title: same('echo hello > /etc/motd; rm /etc/issue'),
    detail: L(
      'The first write to a file from `lower` copies it up into `upper` and changes the copy. A delete cannot touch `lower` either, so overlayfs records a **whiteout**: a character device 0,0 with the deleted name. That is also why deleting a file in a later image layer never makes the image smaller.',
      'Lần ghi đầu tiên vào một file của `lower` sẽ chép nó lên `upper` rồi sửa trên bản chép. Xoá cũng không chạm được vào `lower`, nên overlayfs ghi lại một **whiteout**: một character device 0,0 mang tên file bị xoá. Đó cũng là lý do xoá file ở một layer sau của image không bao giờ làm image nhỏ đi.',
    ),
    state: [terminal('upper', 'rootfs', `ls -l ${BOX}/upper/etc ${BOX}/lower/etc/issue`, [`-rw-r--r-- 1 root root   51 Nov  5 09:17 ${BOX}/lower/etc/issue`, '', `${BOX}/upper/etc:`, 'total 4', 'c--------- 2 root root 0, 0 Dec 24 10:02 issue', '-rw-r--r-- 1 root root    6 Dec 24 10:02 motd'])],
  });
  t.hop('box', 'kernel', {
    duration: 1,
    title: same('exit'),
    detail: L(
      'When PID 1 of the namespace exits, the kernel kills everything left in it, and namespaces nobody references disappear. What you created by hand stays until you remove it: the overlay mount on the host and the cgroup directory. A container runtime is, at heart, this list of steps plus careful cleanup.',
      'Khi PID 1 của namespace thoát, kernel giết mọi thứ còn lại trong đó, và những namespace không còn ai tham chiếu sẽ biến mất. Thứ bạn tự tay tạo thì vẫn còn cho tới khi bạn gỡ: mount overlay trên máy và thư mục cgroup. Về cốt lõi, một container runtime chính là danh sách bước này cộng với việc dọn dẹp cẩn thận.',
    ),
  });

  const seen = psThrough('box', boxTasks('sh', 9)).length - 1;
  return t.build(
    {
      ok: true,
      code: 'boxed',
      summary: L(`${NEW_NS.length} new namespaces, one cgroup and one overlay: the box sees ${seen} processes, the host sees them all.`, `${NEW_NS.length} namespace mới, một cgroup và một overlay: hộp thấy ${seen} tiến trình, còn máy thấy tất cả.`),
    },
    { newNamespaces: NEW_NS.length, seenInside: seen, seenBeforeProc: psThrough('host', boxTasks('bash', 6)).length - 1 },
  );
}

// --- 2. PID 1 -----------------------------------------------------------------------------------

/** `docker stop`: SIGTERM, then SIGKILL after 10 s. */
const STOP_TIMEOUT_MS = 10_000;

const INIT_NODES: TraceNode[] = [
  { id: 'docker', kind: 'service', label: same('dockerd'), caption: L('host PID namespace', 'PID namespace của máy'), position: { x: 0, y: 140 } },
  { id: 'kernel', kind: 'service', label: L('Linux kernel', 'Kernel Linux'), caption: L('signal delivery', 'chuyển tín hiệu'), position: { x: 240, y: 140 } },
  { id: 'init', kind: 'process', label: L('PID 1 in the container', 'PID 1 trong container'), caption: L('app, then docker-init', 'ứng dụng, sau đó là docker-init'), position: { x: 480, y: 40 } },
  { id: 'child', kind: 'process', label: L('Other processes', 'Các tiến trình khác'), caption: L('same PID namespace', 'cùng PID namespace'), position: { x: 480, y: 240 } },
];
const INIT_LINKS: TraceLink[] = [
  { id: 'docker-kernel', a: 'docker', b: 'kernel', label: 'kill()', logical: true },
  { id: 'kernel-init', a: 'kernel', b: 'init', label: L('signals', 'tín hiệu'), logical: true },
  { id: 'kernel-child', a: 'kernel', b: 'child', label: L('signals', 'tín hiệu'), logical: true },
  { id: 'init-child', a: 'init', b: 'child', label: L('parent of orphans', 'cha của tiến trình mồ côi'), logical: true },
];

const APP_ALONE = { isInit: true, hasHandler: false };
const TINI = { isInit: true, hasHandler: true };
const APP_UNDER_TINI = { isInit: false, hasHandler: false };

/** Exit code as the shell and Docker report a death by signal. */
const EXIT = { SIGTERM: 128 + 15, SIGKILL: 128 + 9 } as const;

function stopContainer(init: { isInit: boolean; hasHandler: boolean }, app: { isInit: boolean; hasHandler: boolean }): { ms: number; exit: number } {
  const receiver = init.hasHandler ? app : init;
  return deliver('SIGTERM', receiver, init.hasHandler ? 'inside' : 'ancestor') === 'killed' ? { ms: 30, exit: EXIT.SIGTERM } : { ms: STOP_TIMEOUT_MS, exit: EXIT.SIGKILL };
}

const psPanel = (id: string, rows: string[], title: LocalizedText) => terminal(id, 'init', 'ps -eo pid,ppid,stat,comm', ['    PID    PPID STAT COMMAND', ...rows], title);
const psRow = (pid: number, ppid: number, stat: string, comm: string) => `${String(pid).padStart(7)} ${String(ppid).padStart(7)} ${stat.padEnd(4)} ${comm}`;

export function pidOneScenario(): Trace {
  const t = traceBuilder({ id: 'linux-vaults-pid-one', title: L('The burden of being PID 1', 'Gánh nặng của PID 1'), nodes: INIT_NODES, links: INIT_LINKS, lanes: ['docker', 'kernel', 'init', 'child'] });
  const alone = stopContainer(APP_ALONE, APP_ALONE);
  const withInit = stopContainer(TINI, APP_UNDER_TINI);

  t.phase(L('The app is PID 1', 'Ứng dụng là PID 1'));
  t.local('init', {
    title: same('CMD ["report-server"]'),
    detail: L(
      'The first process in a PID namespace is its init, whether or not it was written to be one. `report-server` installs no signal handlers. On the host, that would not matter: SIGTERM\'s default action is to end the process.',
      'Tiến trình đầu tiên trong một PID namespace là init của nó, dù nó có được viết để làm việc đó hay không. `report-server` không cài signal handler nào. Trên máy thì điều đó chẳng sao: hành động mặc định của SIGTERM là kết thúc tiến trình.',
    ),
  });
  t.hop('child', 'kernel', { duration: 1, title: same('docker exec reports kill -9 1'), detail: L('Someone inside the container tries to kill it the hard way.', 'Ai đó bên trong container thử giết nó theo cách mạnh tay.') });
  t.hop('kernel', 'init', {
    duration: 1,
    status: 'dropped',
    title: L('SIGKILL from inside: dropped', 'SIGKILL từ bên trong: bị bỏ'),
    detail: L(
      'The kernel protects a namespace\'s init: any signal it has no handler for is dropped, and from inside the namespace that includes SIGKILL. `kill` reports success and nothing happens.',
      'Kernel bảo vệ init của một namespace: tín hiệu nào nó không có handler đều bị bỏ, và nếu gửi từ bên trong namespace thì kể cả SIGKILL. `kill` báo thành công mà chẳng có gì xảy ra.',
    ),
  });

  t.phase(L('An orphan arrives', 'Một tiến trình mồ côi xuất hiện'));
  t.hop('child', 'init', {
    duration: 2,
    status: 'error',
    title: L('A dead orphan nobody reaps', 'Một tiến trình mồ côi đã chết mà không ai thu dọn'),
    detail: L(
      'A shell started a converter in the background and exited, so the converter was re-parented to PID 1 **of this namespace**, not to the host\'s systemd. When it finishes, only PID 1 can reap it. `report-server` never calls `wait()` for a child it does not know about, so the zombie stays and counts toward `pids.max`.',
      'Một shell khởi động trình chuyển đổi ở chế độ nền rồi thoát, nên trình đó được chuyển sang làm con của PID 1 **trong namespace này**, không phải của systemd trên máy. Khi nó kết thúc, chỉ PID 1 mới thu dọn được. `report-server` không bao giờ gọi `wait()` cho một tiến trình con mà nó không biết, nên zombie ở lại và vẫn bị tính vào `pids.max`.',
    ),
    state: [psPanel('ps-zombie', [psRow(1, 0, 'Ssl', 'report-server'), psRow(31, 1, 'Z', 'pdf-convert')], L('ps inside the container', 'ps bên trong container'))],
  });

  t.phase(same('docker stop'));
  t.hop('docker', 'kernel', { duration: 1, title: same('kill(PID, SIGTERM)'), detail: L('dockerd asks politely first.', 'dockerd yêu cầu một cách lịch sự trước.') });
  t.hop('kernel', 'init', {
    duration: 1,
    status: 'dropped',
    title: L('SIGTERM: dropped as well', 'SIGTERM: cũng bị bỏ'),
    detail: L('No handler, so the default action would apply, and for PID 1 the default action does not. The server keeps running and never learns that it was asked to stop.', 'Không có handler thì đáng lẽ hành động mặc định sẽ áp dụng, nhưng với PID 1 thì không. Server chạy tiếp và không bao giờ biết mình đã được yêu cầu dừng.'),
  });
  t.hop('docker', 'kernel', {
    wait: STOP_TIMEOUT_MS,
    duration: 1,
    status: 'error',
    title: L(`${STOP_TIMEOUT_MS / 1000} s later: kill(PID, SIGKILL)`, `${STOP_TIMEOUT_MS / 1000} giây sau: kill(PID, SIGKILL)`),
    detail: L('The grace period runs out. Every deploy and every scale-down now takes ten seconds longer than it should.', 'Hết thời gian ân hạn. Giờ mỗi lần deploy và mỗi lần giảm số bản sao đều lâu hơn mười giây so với mức cần thiết.'),
  });
  t.hop('kernel', 'init', {
    duration: 1,
    status: 'error',
    title: L(`Killed from outside: exit ${alone.exit}`, `Bị giết từ bên ngoài: exit ${alone.exit}`),
    detail: L('SIGKILL from an **ancestor** namespace cannot be ignored. In-flight requests are cut off.', 'SIGKILL từ một namespace **tổ tiên** thì không thể bỏ qua. Các request đang xử lý bị cắt ngang.'),
  });
  t.hop('kernel', 'child', {
    duration: 1,
    title: L('Everyone else dies too', 'Mọi tiến trình khác cũng chết theo'),
    detail: L('When a PID namespace loses its init, the kernel sends SIGKILL to every process left in it, and no new process can be created there.', 'Khi một PID namespace mất init, kernel gửi SIGKILL cho mọi tiến trình còn lại trong đó, và không thể tạo thêm tiến trình nào ở đó nữa.'),
  });

  t.phase(same('docker run --init'));
  t.local('init', {
    title: L('A small init takes the job', 'Một init nhỏ nhận việc này'),
    detail: L(
      '`--init` starts `docker-init` (tini) as PID 1 and the app as its child. tini has two duties: forward signals to the app and reap every orphan. An app with its own SIGTERM handler solves the first duty by itself, not the second.',
      '`--init` khởi động `docker-init` (tini) làm PID 1 và ứng dụng làm con của nó. tini có hai nhiệm vụ: chuyển tiếp tín hiệu cho ứng dụng và thu dọn mọi tiến trình mồ côi. Ứng dụng tự có handler cho SIGTERM thì tự lo được việc thứ nhất, chứ không lo được việc thứ hai.',
    ),
    state: [psPanel('ps-init', [psRow(1, 0, 'Ss', 'docker-init'), psRow(7, 1, 'Sl', 'report-server')], L('ps inside the container', 'ps bên trong container'))],
  });
  t.hop('kernel', 'init', { duration: 1, status: 'success', title: L('SIGTERM: handled by tini', 'SIGTERM: được tini xử lý'), detail: L('tini receives it and sends the same signal to PID 7.', 'tini nhận nó và gửi cùng tín hiệu đó tới PID 7.') });
  t.hop('init', 'child', {
    duration: withInit.ms,
    status: 'success',
    title: L(`The app exits at once: ${withInit.exit}`, `Ứng dụng thoát ngay: ${withInit.exit}`),
    detail: L(
      `PID 7 is an ordinary process, so SIGTERM's default action works again and \`docker stop\` returns in milliseconds. The exit code is ${withInit.exit} (128 + 15), not ${alone.exit}. It is quick, not graceful: finishing the last request still takes a handler, which the Process Hall covers.`,
      `PID 7 là một tiến trình bình thường, nên hành động mặc định của SIGTERM lại có tác dụng và \`docker stop\` trả về trong vài mili giây. Exit code là ${withInit.exit} (128 + 15), không phải ${alone.exit}. Như thế là nhanh, chưa phải êm đẹp: muốn làm xong request cuối thì vẫn cần một handler, điều Sảnh Tiến trình đã bàn.`,
    ),
  });

  return t.build(
    {
      ok: true,
      code: 'init',
      summary: L(`docker stop: ${alone.ms / 1000} s and exit ${alone.exit} with the app as PID 1; ${withInit.ms} ms and exit ${withInit.exit} under an init.`, `docker stop: ${alone.ms / 1000} giây và exit ${alone.exit} khi ứng dụng là PID 1; ${withInit.ms} ms và exit ${withInit.exit} khi có init.`),
    },
    { aloneMs: alone.ms, aloneExit: alone.exit, initMs: withInit.ms, initExit: withInit.exit, killFromInside: deliver('SIGKILL', APP_ALONE, 'inside') },
  );
}

// --- 3. Root inside -----------------------------------------------------------------------------

/** `docker run` with nothing added: real uid 0, fourteen capabilities, a seccomp filter. */
export const DOCKER_DEFAULT: Sandbox = { caps: DOCKER_CAPS, seccomp: true, uidMap: { inside: 0, outside: 0, count: 4294967295 } };
/** `unshare --user --map-root-user --mount --uts --net` by uid 1000: every capability, over almost nothing. */
export const USERNS_BOX: Sandbox = { caps: ALL_CAPS, seccomp: false, uidMap: { inside: 0, outside: 1000, count: 1 } };

const CRON_DIR: Node = { type: 'dir', mode: 0o755, owner: 'root', group: 'root' };

/** `gated` follows Docker's published default profile. Netlink and ioctl calls pass the filter: it cannot see what they ask for. */
export const CALLS: Record<'mount' | 'hostname' | 'link' | 'clock' | 'module', PrivilegedCall> = {
  mount: { command: 'mount -t tmpfs tmpfs /mnt', cap: 'sys_admin', gated: true, resource: 'namespace' },
  hostname: { command: 'hostname vault', cap: 'sys_admin', gated: true, resource: 'namespace' },
  link: { command: 'ip link set lo down', cap: 'net_admin', gated: false, resource: 'namespace' },
  clock: { command: "date -s '2030-01-01'", cap: 'sys_time', gated: true, resource: 'host' },
  module: { command: 'insmod dummy.ko', cap: 'sys_module', gated: true, resource: 'host' },
};

const ROOT_NODES: TraceNode[] = [
  { id: 'root', kind: 'user', label: L('root, uid 0', 'root, uid 0'), caption: L('the same shell, two sandboxes', 'cùng một shell, hai sandbox'), position: { x: 0, y: 140 } },
  { id: 'seccomp', kind: 'firewall', label: L('seccomp filter', 'Bộ lọc seccomp'), caption: L('BPF on the syscall number', 'BPF xét số hiệu syscall'), position: { x: 220, y: 140 } },
  { id: 'caps', kind: 'stage', label: L('Capability check', 'Kiểm tra capability'), caption: 'ns_capable(owner, CAP_…)', position: { x: 440, y: 140 } },
  { id: 'host', kind: 'server', label: L('The machine', 'Chiếc máy'), caption: L('files · clock · modules', 'file · đồng hồ · module'), position: { x: 660, y: 140 } },
];
const ROOT_LINKS: TraceLink[] = [
  { id: 'root-seccomp', a: 'root', b: 'seccomp', label: 'syscall', logical: true },
  { id: 'seccomp-caps', a: 'seccomp', b: 'caps', label: L('allowed', 'được phép') },
  { id: 'caps-host', a: 'caps', b: 'host', label: L('performed', 'được thực hiện') },
];

const statusPanel = (id: string, sandbox: Sandbox): StatePanel =>
  terminal(id, 'root', "cat /proc/self/uid_map; grep -E '^(CapEff|Seccomp):' /proc/self/status", [uidMapLine(sandbox), `CapEff:\t${capMask(sandbox.caps)}`, `Seccomp:\t${sandbox.seccomp ? 2 : 0}`]);

const by = (verdict: Verdict): Label => (verdict.ok ? '-' : verdict.by === 'kernel' ? L('mode bits', 'mode bit') : verdict.by);

export function rootMatrix(): Label[][] {
  const row = (command: string, docker: Verdict, userns: Verdict) => [command, verdictText(docker), by(docker), verdictText(userns), by(userns)];
  return [
    row('touch /host/etc/cron.d/x', hostWrite(DOCKER_DEFAULT, CRON_DIR, 0), hostWrite(USERNS_BOX, CRON_DIR, 0)),
    ...Object.values(CALLS).map((call) => row(call.command, decide(call, DOCKER_DEFAULT), decide(call, USERNS_BOX))),
  ];
}

export function rootInsideScenario(): Trace {
  const t = traceBuilder({ id: 'linux-vaults-root', title: L('Which root are you?', 'Bạn là root nào?'), nodes: ROOT_NODES, links: ROOT_LINKS, lanes: ['root', 'seccomp', 'caps', 'host'] });

  t.phase(L('A default container', 'Một container mặc định'));
  t.local('root', {
    title: same('docker run -it -v /:/host alpine sh'),
    detail: L(
      `Root's power is split into 41 **capabilities** on this kernel. Docker leaves ${DOCKER_CAPS.length} of them in the container, and \`CapEff\` is the bitmask. \`Seccomp: 2\` means a filter is attached. But the uid map is the identity: uid 0 in here **is** uid 0 on the host.`,
      `Quyền lực của root được chia thành 41 **capability** trên kernel này. Docker để lại ${DOCKER_CAPS.length} cái trong container, và \`CapEff\` là bitmask của chúng. \`Seccomp: 2\` nghĩa là có gắn một bộ lọc. Nhưng uid map là ánh xạ đồng nhất: uid 0 ở đây **chính là** uid 0 trên máy.`,
    ),
    state: [statusPanel('docker-status', DOCKER_DEFAULT)],
  });
  t.hop('root', 'seccomp', { duration: 1, title: same(CALLS.mount.command), detail: L('`mount()` needs CAP_SYS_ADMIN.', '`mount()` cần CAP_SYS_ADMIN.') });
  t.hop('seccomp', 'root', {
    duration: 1,
    status: 'dropped',
    title: L('EPERM, from the filter', 'EPERM, từ bộ lọc'),
    detail: L(
      'A seccomp filter is a small BPF program that sees the syscall number and its raw arguments before the kernel runs the call. For each call it answers allow, return an errno, or kill the process. Docker\'s profile returns EPERM for `mount()` unless the container was given CAP_SYS_ADMIN, so the capability check is never reached.',
      'Bộ lọc seccomp là một chương trình BPF nhỏ, nhìn thấy số hiệu syscall và các đối số thô trước khi kernel chạy lời gọi. Với mỗi lời gọi, nó trả lời: cho qua, trả về một errno, hoặc giết tiến trình. Profile của Docker trả về EPERM cho `mount()` trừ khi container được cấp CAP_SYS_ADMIN, nên phép kiểm tra capability còn chưa kịp chạy.',
    ),
  });
  t.hop('root', 'seccomp', { duration: 1, title: same(CALLS.link.command), detail: L('Changing an interface needs CAP_NET_ADMIN, but the request travels in an ordinary `ioctl()` or netlink message.', 'Đổi một interface cần CAP_NET_ADMIN, nhưng yêu cầu lại đi trong một `ioctl()` hay một thông điệp netlink bình thường.') });
  t.hop('seccomp', 'caps', { duration: 1, title: L('Allowed by the filter', 'Bộ lọc cho qua'), detail: L('A filter cannot follow a pointer or read a socket\'s payload, so it lets the call pass. Now the kernel looks at the process\'s effective set.', 'Bộ lọc không thể lần theo con trỏ hay đọc nội dung gửi qua socket, nên nó cho lời gọi đi qua. Giờ kernel nhìn vào effective set của tiến trình.') });
  t.local('caps', {
    status: 'dropped',
    title: L('EPERM, from the capability check', 'EPERM, từ phép kiểm tra capability'),
    detail: L('The same errno from a different guard. From the error alone you cannot tell which one refused you; read `CapEff` and `Seccomp` in `/proc/PID/status`.', 'Cùng một errno nhưng từ một người gác khác. Chỉ nhìn lỗi thì bạn không thể biết ai đã từ chối; hãy đọc `CapEff` và `Seccomp` trong `/proc/PID/status`.'),
  });
  t.hop('root', 'seccomp', { duration: 1, title: same('touch /host/etc/cron.d/x'), detail: L('No privileged call here, only an open on a bind-mounted host directory.', 'Ở đây không có lời gọi đặc quyền nào, chỉ là mở file trong một thư mục của máy được bind mount.') });
  t.hop('seccomp', 'caps', { duration: 1, title: same('openat(…, O_CREAT)'), detail: L('Every program needs `openat()`; no filter blocks it.', 'Chương trình nào cũng cần `openat()`; không bộ lọc nào chặn nó.') });
  t.hop('caps', 'host', {
    duration: 1,
    status: 'error',
    title: L('Written, as the host\'s root', 'Ghi được, với tư cách root của máy'),
    detail: L('Host uid 0 owns the directory and the container still has CAP_DAC_OVERRIDE. A cron file planted here runs as root on the host: the bind mount undid every namespace.', 'Uid 0 của máy sở hữu thư mục này và container vẫn có CAP_DAC_OVERRIDE. Một file cron cài vào đây sẽ chạy với quyền root trên máy: cái bind mount đã vô hiệu hoá mọi namespace.'),
  });

  t.phase(L('A user namespace', 'Một user namespace'));
  t.local('root', {
    title: same('$ unshare --user --map-root-user --mount --uts --net bash'),
    detail: L(
      `Run by uid 1000, without sudo. The new shell is uid 0 with **all** capabilities (\`${capMask(ALL_CAPS)}\`), but they count only over things its user namespace owns. Outside, uid ${outsideUid(USERNS_BOX, 0) ?? ''} is still uid ${outsideUid(USERNS_BOX, 0) ?? ''}.`,
      `Do uid 1000 chạy, không cần sudo. Shell mới là uid 0 với **đủ mọi** capability (\`${capMask(ALL_CAPS)}\`), nhưng chúng chỉ có giá trị với những thứ user namespace của nó sở hữu. Ở bên ngoài, uid ${outsideUid(USERNS_BOX, 0) ?? ''} vẫn là uid ${outsideUid(USERNS_BOX, 0) ?? ''}.`,
    ),
    state: [statusPanel('userns-status', USERNS_BOX)],
  });
  t.hop('root', 'seccomp', { duration: 1, title: same(`${CALLS.mount.command}; ${CALLS.hostname.command}; ${CALLS.link.command}`), detail: L('No filter is attached here.', 'Ở đây không gắn bộ lọc nào.') });
  t.hop('seccomp', 'caps', {
    duration: 1,
    status: 'success',
    title: L('All three succeed', 'Cả ba đều thành công'),
    detail: L('The mount, UTS and network namespaces were created together with the user namespace, so it owns them, and its capabilities over them are real. This is how rootless containers set themselves up.', 'Mount, UTS và network namespace được tạo cùng với user namespace, nên nó sở hữu chúng, và capability của nó trên chúng là thật. Đây là cách container rootless tự dựng nên mình.'),
  });
  t.hop('root', 'seccomp', { duration: 1, title: same(`${CALLS.clock.command}; touch /etc/cron.d/x`), detail: L('Now things that belong to the machine.', 'Giờ tới những thứ thuộc về cả máy.') });
  t.hop('seccomp', 'caps', { duration: 1, title: same('clock_settime(); openat()'), detail: L('The clock belongs to the initial user namespace, and so does the file\'s owner.', 'Đồng hồ thuộc về user namespace gốc, và chủ của file cũng vậy.') });
  t.local('caps', {
    status: 'success',
    title: same('EPERM · EACCES'),
    detail: L('Root inside, nobody in particular outside. The table sums up both sandboxes; which settings to choose for a real workload is the subject of the Container Ramparts on the Security island.', 'Root ở bên trong, một người bình thường ở bên ngoài. Bảng này tóm tắt cả hai sandbox; còn chọn thiết lập nào cho workload thật là chủ đề của Container Ramparts trên đảo Security.'),
    state: [{ id: 'matrix', nodeId: 'caps', title: L('The same root, two sandboxes', 'Cùng là root, hai sandbox'), columns: [L('command', 'lệnh'), 'docker run', L('refused by', 'bị chặn bởi'), 'unshare --user', L('refused by', 'bị chặn bởi')], rows: rootMatrix() }],
  });

  const docker = hostWrite(DOCKER_DEFAULT, CRON_DIR, 0);
  const userns = hostWrite(USERNS_BOX, CRON_DIR, 0);
  return t.build(
    {
      ok: true,
      code: 'mapped',
      summary: L(
        `Default container: ${DOCKER_CAPS.length} capabilities, yet it can write host files as root. User namespace: all ${ALL_CAPS.length} capabilities, and host files answer ${userns.errno ?? 'ok'}.`,
        `Container mặc định: ${DOCKER_CAPS.length} capability, vậy mà ghi được file của máy với quyền root. User namespace: đủ ${ALL_CAPS.length} capability, còn file của máy trả về ${userns.errno ?? 'ok'}.`,
      ),
    },
    { dockerCaps: capMask(DOCKER_CAPS), dockerWritesHost: docker.ok, usernsWritesHost: userns.ok, mountRefusedBy: decide(CALLS.mount, DOCKER_DEFAULT).by, linkRefusedBy: decide(CALLS.link, DOCKER_DEFAULT).by },
  );
}

export const SCENARIO_TEXT: Record<'by-hand' | 'pid-one' | 'root-inside', { label: LocalizedText; description: LocalizedText }> = {
  'by-hand': {
    label: L('A container, piece by piece', 'Một container, ghép từng mảnh'),
    description: L('An overlay, a cgroup, six new namespaces, `pivot_root` and a fresh `/proc`: everything `docker run` does, by hand.', 'Một overlay, một cgroup, sáu namespace mới, `pivot_root` và một `/proc` mới: mọi thứ `docker run` làm, bằng tay.'),
  },
  'pid-one': {
    label: L('The burden of being PID 1', 'Gánh nặng của PID 1'),
    description: L('Signals that are dropped, orphans nobody reaps, a ten-second `docker stop`, and what a small init changes.', 'Những tín hiệu bị bỏ, tiến trình mồ côi không ai thu dọn, một lần `docker stop` mất mười giây, và một init nhỏ thay đổi điều gì.'),
  },
  'root-inside': {
    label: L('Which root are you?', 'Bạn là root nào?'),
    description: L('The same uid 0 in a default container and in a user namespace: capabilities, a seccomp filter, and a uid map.', 'Cùng là uid 0 trong một container mặc định và trong một user namespace: capability, bộ lọc seccomp và uid map.'),
  },
};
