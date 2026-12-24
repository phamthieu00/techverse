import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, same, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'linux';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'citadel',
  status: 'live',
  name: L('Linux Citadel', 'Thành trì Linux'),
  tagline: L('Underneath every container, cloud and pipeline there is a kernel. Learn to talk to it.', 'Bên dưới mọi container, đám mây và pipeline đều có một kernel. Hãy học cách trò chuyện với nó.'),
  description: L(
    'Almost everything in this universe runs on Linux. In the citadel you climb from the terminal to the kernel: files and permissions, processes and signals, services, the network stack, and the isolation primitives that containers are made of.',
    'Gần như mọi thứ trong vũ trụ này đều chạy trên Linux. Trong thành trì, bạn leo từ terminal lên tới kernel: file và quyền truy cập, tiến trình và tín hiệu, service, network stack, cùng các cơ chế cô lập tạo nên container.',
  ),
  palette: { primary: '#8be36b', accent: '#d6ff7a', glow: '#6fd96b' },
  map: { x: 900, y: 400 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['shell-gatehouse', 'filesystem-library', 'process-hall', 'systemd-clockworks', 'kernel-keep', 'network-barracks', 'namespace-vaults'],
  districts: [
    {
      id: 'terminal-towers',
      name: L('Terminal Towers', 'Tháp Terminal'),
      description: L(
        'Where you first meet the system: a prompt, a tree of files, and rules about who may touch what.',
        'Nơi bạn gặp hệ thống lần đầu: một dấu nhắc lệnh, một cây thư mục và các quy tắc về việc ai được chạm vào thứ gì.',
      ),
      buildings: [
        {
          id: 'shell-gatehouse',
          site: 'shell-gatehouse',
          status: 'open',
          name: L('Shell Gatehouse', 'Cổng thành Shell'),
          summary: L('The command line: how to ask the system for anything.', 'Dòng lệnh: cách yêu cầu hệ thống làm bất cứ điều gì.'),
          topics: [L('Linux fundamentals: distributions, users and the terminal', 'Nền tảng Linux: bản phân phối, người dùng và terminal'), L('Commands, pipes and redirection', 'Lệnh, pipe và chuyển hướng'), L('Environment variables and PATH', 'Biến môi trường và PATH'), L('Shell scripting with Bash', 'Viết shell script với Bash'), L('Exit codes and error handling', 'Exit code và xử lý lỗi')],
          load: () => import('./buildings/shell-gatehouse').then((m) => m.content),
          units: [
            unit('shell-gatehouse', 'shell-primer', 'theory', 10, L('How the shell runs a command', 'Shell chạy một lệnh như thế nào'), L('PATH lookup, file descriptors, redirection, pipes and exit statuses.', 'Tìm lệnh theo PATH, file descriptor, chuyển hướng, pipe và exit status.')),
            unit('shell-gatehouse', 'pipeline-anatomy', 'visualization', 8, L('Anatomy of a pipeline', 'Giải phẫu một pipeline'), L('Follow bash through pipe(), fork(), dup2() and execve() for one command line, and see where $? comes from.', 'Theo chân bash qua pipe(), fork(), dup2() và execve() cho một dòng lệnh, và xem $? đến từ đâu.')),
            unit('shell-gatehouse', 'path-lab', 'lab', 10, L('Which deploy runs?', 'deploy nào được chạy?'), L('Set PATH and a file mode so the new release runs, without letting the current directory decide what ls is.', 'Đặt PATH và mode của file để bản mới được chạy, mà không để thư mục hiện tại quyết định ls là gì.')),
            unit('shell-gatehouse', 'always-succeeds', 'challenge', 15, L('The backup that always succeeds', 'Bản backup lúc nào cũng thành công'), L('A nightly backup has been green for nine days and every file is empty. Find out why the script never fails.', 'Bản backup hằng đêm đã xanh suốt chín ngày mà file nào cũng rỗng. Hãy tìm hiểu vì sao script không bao giờ báo lỗi.')),
          ],
        },
        {
          id: 'filesystem-library',
          site: 'filesystem-library',
          status: 'open',
          name: L('Filesystem Library', 'Thư viện Filesystem'),
          summary: L('Everything is a file: where things live and who may read them.', 'Mọi thứ đều là file: chúng nằm ở đâu và ai được đọc.'),
          topics: [L('The filesystem hierarchy', 'Cấu trúc cây thư mục'), L('Inodes, hard links and symlinks', 'Inode, hard link và symlink'), L('Permissions: users, groups and mode bits', 'Quyền truy cập: user, group và mode bit'), L('setuid, sticky bit and umask', 'setuid, sticky bit và umask'), L('Mounts and block devices', 'Mount và block device')],
          load: () => import('./buildings/filesystem-library').then((m) => m.content),
          units: [
            unit('filesystem-library', 'fs-primer', 'theory', 12, L('Files, inodes and permissions', 'File, inode và quyền truy cập'), L('The directory tree, inodes and links, mode bits with setgid, sticky and umask, mounts, and the two ways a disk fills up.', 'Cây thư mục, inode và link, mode bit cùng setgid, sticky và umask, mount, và hai cách một ổ đĩa bị đầy.')),
            unit('filesystem-library', 'under-the-names', 'visualization', 9, L('Under the file names', 'Bên dưới tên file'), L('Follow the inode table through hard links and symlinks, a deleted file that is still open, and data hidden under a mount point.', 'Theo dõi bảng inode qua hard link và symlink, một file đã xoá mà vẫn mở, và dữ liệu bị che dưới một điểm mount.')),
            unit('filesystem-library', 'shared-dir-lab', 'lab', 12, L('A directory the team can share', 'Một thư mục cả nhóm dùng chung'), L('Choose the group, the mode bits and the umask so teammates can edit each other\'s files but not delete them, and outsiders see nothing.', 'Chọn group, mode bit và umask để đồng đội sửa được file của nhau nhưng không xoá được, còn người ngoài không thấy gì.')),
            unit('filesystem-library', 'no-space-left', 'challenge', 15, L('No space left, with space left', 'Hết chỗ, dù vẫn còn chỗ'), L('Writes fail with ENOSPC while df -h shows gigabytes free. Find what ran out and free it without breaking anything.', 'Các lần ghi thất bại với ENOSPC trong khi df -h vẫn còn nhiều gigabyte trống. Hãy tìm thứ đã cạn và giải phóng nó mà không làm hỏng gì.')),
          ],
        },
      ],
    },
    {
      id: 'process-ward',
      name: L('Process Ward', 'Khu Điều khiển Tiến trình'),
      description: L(
        'Where programs come alive: how processes are created, signalled and stopped, and how systemd keeps services running.',
        'Nơi chương trình trở nên sống động: tiến trình được tạo, nhận tín hiệu và dừng lại ra sao, và systemd giữ cho các service luôn chạy như thế nào.',
      ),
      buildings: [
        {
          id: 'process-hall',
          site: 'process-hall',
          status: 'open',
          name: L('Process Hall', 'Sảnh Tiến trình'),
          summary: L('How a program becomes a process, and how it is asked, or forced, to stop.', 'Một chương trình trở thành tiến trình ra sao, và nó được yêu cầu, hoặc bị buộc, dừng lại như thế nào.'),
          topics: [L('fork, exec and wait', 'fork, exec và wait'), L('Process states and the process table', 'Trạng thái tiến trình và bảng tiến trình'), L('Signals: SIGTERM, SIGKILL and the rest', 'Tín hiệu: SIGTERM, SIGKILL và những tín hiệu khác'), L('Zombies and orphans', 'Zombie và tiến trình mồ côi'), L('Exit status', 'Exit status')],
          load: () => import('./buildings/process-hall').then((m) => m.content),
          units: [
            unit('process-hall', 'process-primer', 'theory', 8, L('Processes and signals', 'Tiến trình và tín hiệu'), L('fork, exec, wait, zombies and the signals that stop a process.', 'fork, exec, wait, zombie và những tín hiệu dùng để dừng một tiến trình.')),
            unit('process-hall', 'process-lifecycle', 'visualization', 7, L('The life of a process', 'Vòng đời của một tiến trình'), L('Watch a server being forked, executed, signalled and reaped, politely and then by force.', 'Xem một server được fork, exec, nhận tín hiệu rồi được thu dọn, lúc nhẹ nhàng, lúc cưỡng bức.')),
            unit('process-hall', 'graceful-stop', 'lab', 12, L('Stop it without losing work', 'Dừng mà không mất việc'), L('Choose the signal handling, the shutdown timeout and the grace period so a server finishes its last request and is reaped cleanly.', 'Chọn cách xử lý tín hiệu, shutdown timeout và thời gian ân hạn để server làm xong yêu cầu cuối và được thu dọn gọn gàng.')),
            unit('process-hall', 'zombie-horde', 'challenge', 15, L('The zombie horde', 'Bầy zombie'), L('A job runner cannot fork any more although the machine is idle. Find out who is holding the PIDs.', 'Một trình chạy job không fork được nữa dù máy đang rảnh. Hãy tìm xem ai đang giữ các PID.')),
          ],
        },
        {
          id: 'systemd-clockworks',
          site: 'systemd-clockworks',
          status: 'open',
          name: L('systemd Clockworks', 'Xưởng Đồng hồ systemd'),
          summary: L('The first process, and how it starts, orders and restarts everything else.', 'Tiến trình đầu tiên, và cách nó khởi động, sắp thứ tự và khởi động lại mọi thứ khác.'),
          topics: [L('systemd units and targets', 'Unit và target của systemd'), L('Service lifecycle and restart policies', 'Vòng đời service và chính sách restart'), L('Dependencies and ordering', 'Phụ thuộc và thứ tự khởi động'), L('journald and logs', 'journald và log'), L('Timers', 'Timer')],
          load: () => import('./buildings/systemd-clockworks').then((m) => m.content),
          units: [
            unit('systemd-clockworks', 'systemd-primer', 'theory', 14, L('Units, ordering and restarts', 'Unit, thứ tự và restart'), L('Unit files and their sections, service types, Wants= versus After=, restart policies and the start limit, drop-ins and daemon-reload, timers and the journal.', 'File unit và các section, các loại service, Wants= so với After=, chính sách restart và start limit, drop-in và daemon-reload, timer và journal.')),
            unit('systemd-clockworks', 'boot-ordering', 'visualization', 8, L('Started too early', 'Khởi động quá sớm'), L('Boot the same VM with After=network.target and with network-online.target, and see what "Started" really promises.', 'Khởi động cùng một VM với After=network.target và với network-online.target, và xem "Started" thực sự hứa hẹn điều gì.')),
            unit('systemd-clockworks', 'restart-policy', 'lab', 12, L('Ride out a database restart', 'Vượt qua một lần database restart'), L('Choose Restart=, RestartSec= and the start limit so a service comes back after a 25 s outage instead of failing with start-limit-hit.', 'Chọn Restart=, RestartSec= và start limit để service tự quay lại sau 25 giây gián đoạn thay vì thất bại với start-limit-hit.')),
            unit('systemd-clockworks', 'missed-backups', 'challenge', 15, L('The backups that stopped', 'Những bản backup ngừng chạy'), L('A nightly backup timer is enabled and active, but there has been no backup for two weeks. Find out what the timer forgot.', 'Một timer backup hằng đêm vẫn được enable và đang active, nhưng đã hai tuần không có bản backup nào. Hãy tìm xem timer đã quên điều gì.')),
          ],
        },
      ],
    },
    {
      id: 'kernel-fortress',
      name: L('Kernel Fortress', 'Pháo đài Kernel'),
      description: L(
        'The innermost walls: the kernel itself, its network stack, and the namespaces and cgroups that turn one machine into many.',
        'Những lớp tường trong cùng: chính kernel, network stack của nó, cùng namespace và cgroup biến một máy thành nhiều máy.',
      ),
      buildings: [
        {
          id: 'kernel-keep',
          site: 'kernel-keep',
          status: 'open',
          name: L('Kernel Keep', 'Tháp chính Kernel'),
          summary: L('What the kernel does for every program, and the narrow door programs use to ask.', 'Kernel làm gì cho mọi chương trình, và cánh cửa hẹp mà chương trình dùng để nhờ nó.'),
          topics: [L('Kernel fundamentals: user space and kernel space', 'Nền tảng kernel: user space và kernel space'), L('System calls', 'System call'), L('The scheduler', 'Bộ lập lịch'), L('Virtual memory and the page cache', 'Bộ nhớ ảo và page cache'), L('/proc, /sys and kernel modules', '/proc, /sys và kernel module')],
          load: () => import('./buildings/kernel-keep').then((m) => m.content),
          units: [
            unit('kernel-keep', 'kernel-primer', 'theory', 16, L('Memory, CPU and the syscall door', 'Bộ nhớ, CPU và cánh cửa syscall'), L('User and kernel space, system calls, VSZ and RSS, the page cache and "available", overcommit and the OOM killer, swap, load average and nice, sysctl, /proc, /sys, modules and dmesg.', 'User space và kernel space, system call, VSZ và RSS, page cache và "available", overcommit và OOM killer, swap, load average và nice, sysctl, /proc, /sys, module và dmesg.')),
            unit('kernel-keep', 'kernel-at-work', 'visualization', 9, L('The kernel at work', 'Kernel đang làm việc'), L('Follow cat through its system calls, watch the page cache swallow free memory and give it back, and see a load of 12 while the CPUs mostly wait for the disk.', 'Theo chân cat qua các system call, xem page cache nuốt bộ nhớ trống rồi trả lại, và thấy load 12 trong khi CPU chủ yếu ngồi chờ đĩa.')),
            unit('kernel-keep', 'oom-lab', 'lab', 12, L('Choose who the OOM killer takes', 'Chọn ai sẽ bị OOM killer hạ'), L('A runaway job will exhaust memory tonight. Set oom_score_adj and swap so the kernel kills the job quickly, not the session store.', 'Một job mất kiểm soát sẽ vét cạn bộ nhớ đêm nay. Hãy đặt oom_score_adj và swap để kernel giết job đó thật nhanh, chứ không phải kho session.')),
            unit('kernel-keep', 'out-of-commit', 'challenge', 15, L('Out of memory, with memory available', 'Hết bộ nhớ, dù bộ nhớ vẫn còn'), L('A nightly job dies with MemoryError while free shows 5 GiB available and dmesg shows no OOM kill. Find the setting and fix it so it survives a reboot.', 'Một job hằng đêm chết với MemoryError trong khi free báo còn 5 GiB khả dụng và dmesg không có lần OOM kill nào. Hãy tìm ra cấu hình đó và sửa sao cho nó sống sót qua lần reboot.')),
          ],
        },
        {
          id: 'network-barracks',
          site: 'network-barracks',
          status: 'open',
          name: L('Network Barracks', 'Doanh trại Mạng'),
          summary: L('The network stack as one host sees it: interfaces, sockets, routes and filters.', 'Network stack dưới góc nhìn của một máy: giao diện mạng, socket, tuyến và bộ lọc.'),
          topics: [L('Linux networking: interfaces, addresses and routes with ip', 'Mạng trên Linux: giao diện, địa chỉ và tuyến với ip'), L('Sockets, ports and connection states with ss', 'Socket, cổng và trạng thái kết nối với ss'), L('Accept queue, ephemeral ports and conntrack limits', 'Accept queue, cổng ephemeral và giới hạn conntrack'), L('Host filtering with nftables and iptables', 'Lọc gói trên máy với nftables và iptables'), L('Name resolution on a host', 'Phân giải tên trên một máy')],
          load: () => import('./buildings/network-barracks').then((m) => m.content),
          units: [
            unit('network-barracks', 'host-network-primer', 'theory', 16, L('One host\'s view of the network', 'Mạng dưới góc nhìn của một máy'), L('ip and what survives a reboot, listening addresses, TIME-WAIT and CLOSE-WAIT, the accept queue, ephemeral ports and conntrack, the INPUT chain, and how a name is resolved.', 'ip và những gì còn lại sau reboot, địa chỉ lắng nghe, TIME-WAIT và CLOSE-WAIT, accept queue, cổng ephemeral và conntrack, chain INPUT, và cách một cái tên được phân giải.')),
            unit('network-barracks', 'sockets-and-names', 'visualization', 9, L('Sockets and names', 'Socket và tên máy'), L('A service bound to the wrong address, a connection nobody closes, and a name that dig and the application resolve differently.', 'Một service gắn nhầm địa chỉ, một kết nối không ai đóng, và một cái tên mà dig và ứng dụng phân giải khác nhau.')),
            unit('network-barracks', 'accept-queue', 'lab', 12, L('Survive the nine o\'clock burst', 'Trụ vững trước đợt dồn dập lúc chín giờ'), L('900 tills connect within 300 ms. Choose somaxconn, the listen backlog and the number of workers so that no connection is dropped and nobody waits too long.', '900 máy tính tiền kết nối trong vòng 300 ms. Hãy chọn somaxconn, listen backlog và số worker để không kết nối nào bị bỏ và không ai phải chờ quá lâu.')),
            unit('network-barracks', 'out-of-ports', 'challenge', 15, L('No ports left to call from', 'Hết cổng để gọi đi'), L('Calls to a healthy service fail with "Cannot assign requested address" on an idle host. Find what ran out before the peak at 21:00.', 'Các lần gọi tới một service khoẻ mạnh thất bại với "Cannot assign requested address" trên một máy đang rảnh. Hãy tìm xem thứ gì đã cạn trước đỉnh tải lúc 21:00.')),
          ],
        },
        {
          id: 'namespace-vaults',
          site: 'namespace-vaults',
          status: 'open',
          name: L('Namespace Vaults', 'Hầm Namespace'),
          summary: L('The kernel features that every container is built from.', 'Những tính năng của kernel tạo nên mọi container.'),
          topics: [L('Namespaces: PID, mount, UTS, IPC, user and cgroup', 'Namespace: PID, mount, UTS, IPC, user và cgroup'), L('cgroups v2: CPU, memory, process and I/O limits', 'cgroup v2: giới hạn CPU, bộ nhớ, số tiến trình và I/O'), L('OOM kills inside a cgroup', 'OOM kill bên trong một cgroup'), L('Building a container by hand', 'Tự tay dựng một container'), L('Capabilities and seccomp', 'Capability và seccomp')],
          load: () => import('./buildings/namespace-vaults').then((m) => m.content),
          units: [
            unit('namespace-vaults', 'container-primitives', 'theory', 18, L('What a container is made of', 'Container được làm từ gì'), L('Namespaces and PID 1, user namespaces, overlayfs and pivot_root, cgroup v2 limits and throttling, cgroup OOM versus host OOM, runtimes that misread their limits, capabilities and seccomp.', 'Namespace và PID 1, user namespace, overlayfs và pivot_root, giới hạn và throttling của cgroup v2, OOM trong cgroup so với OOM toàn máy, những runtime đọc sai giới hạn, capability và seccomp.')),
            unit('namespace-vaults', 'piece-by-piece', 'visualization', 10, L('A container, piece by piece', 'Một container, ghép từng mảnh'), L('Build a container by hand, see why PID 1 ignores SIGTERM, and compare root in a default container with root in a user namespace.', 'Tự tay dựng một container, xem vì sao PID 1 phớt lờ SIGTERM, và so sánh root trong container mặc định với root trong user namespace.')),
            unit('namespace-vaults', 'size-to-cgroup', 'lab', 12, L('Sixteen CPUs that are not yours', 'Mười sáu CPU không phải của bạn'), L('A service sizes itself from the host and gets throttled and OOM-killed. Choose the worker pool, the cache limit and quota or weight so it fits its cgroup.', 'Một service tự chọn cỡ theo thông số của máy rồi bị throttle và bị OOM kill. Hãy chọn worker pool, giới hạn cache, và quota hay trọng số để nó vừa với cgroup của mình.')),
            unit('namespace-vaults', 'exit-137', 'challenge', 15, L('Exit 137, and the host is fine', 'Exit 137, trong khi máy vẫn khoẻ'), L('A worker is killed every morning although the host has memory to spare and its RSS never grows. Find out what the cgroup is really charged for.', 'Sáng nào một worker cũng bị giết dù máy còn thừa bộ nhớ và RSS của nó không hề tăng. Hãy tìm xem cgroup thực sự đang bị tính cho những gì.')),
          ],
        },
      ],
    },
  ],
  links: [
    {
      to: 'cloud',
      title: L('Every instance is a Linux machine', 'Mỗi instance là một máy Linux'),
      relation: L(
        'A cloud instance is a Linux host you rent by the second: you reach it over SSH, it configures itself with cloud-init, and its services run under systemd. The cloud changes who owns the hardware, not how the operating system works.',
        'Một instance trên cloud là máy Linux bạn thuê theo giây: bạn vào bằng SSH, nó tự cấu hình bằng cloud-init, và các service chạy dưới systemd. Cloud chỉ thay đổi ai sở hữu phần cứng, không thay đổi cách hệ điều hành hoạt động.',
      ),
      concepts: [L('SSH and key pairs', 'SSH và cặp khoá'), same('cloud-init'), L('systemd services', 'Service của systemd'), L('Block devices and mounts', 'Block device và mount')],
    },
    {
      to: 'security',
      title: L('Hardening the host', 'Gia cố máy chủ'),
      relation: L(
        'Most controls that protect a server are Linux mechanisms: users and permissions, capabilities, seccomp filters, namespaces and audit logs. Least privilege begins with knowing exactly what a process is allowed to do.',
        'Phần lớn biện pháp bảo vệ một máy chủ là cơ chế của Linux: user và quyền truy cập, capability, bộ lọc seccomp, namespace và audit log. Nguyên tắc đặc quyền tối thiểu bắt đầu từ việc biết chính xác một tiến trình được phép làm gì.',
      ),
      concepts: [L('File permissions', 'Quyền trên file'), L('Capabilities', 'Capability'), same('seccomp'), L('sudo and privilege escalation', 'sudo và leo thang đặc quyền')],
    },
  ],
};
