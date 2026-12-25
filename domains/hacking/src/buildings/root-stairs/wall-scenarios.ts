import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { findings, HARDENED, ownsHost, plain, uidOutside, type Workload } from './workloads';

/**
 * The same question asked of three containers: somebody runs code in here, so
 * what is left between them and the machine? The attacker's requests stay
 * general. What matters is which wall answers.
 */

export const WALLED = plain('shop', 'orders-app', { ...HARDENED, ownUsers: true });
export const PRIVILEGED = plain('shop', 'disk-monitor', { privileged: true, seccomp: 'Unconfined' });
export const SOCKET = plain('shop', 'dashboard', { ...HARDENED, mounts: [{ path: '/var/run/docker.sock', readOnly: true }] });

function builder(id: string, title: LocalizedText, workload: Workload): TraceBuilder {
  return traceBuilder({
    id: `hacking-container-walls-${id}`,
    title,
    nodes: [
      { id: 'intruder', kind: 'user', label: L('Intruder', 'Kẻ xâm nhập'), caption: L('runs code in the container', 'chạy được mã trong container'), position: { x: 0, y: 110 } },
      { id: 'container', kind: 'process', label: same('Container'), caption: workload.name, position: { x: 260, y: 110 } },
      { id: 'runtime', kind: 'service', label: same('Container runtime'), caption: L('runs as root', 'chạy với quyền root'), position: { x: 540, y: 0 } },
      { id: 'kernel', kind: 'firewall', label: L('Host kernel', 'Kernel của máy chủ'), caption: L('shared by all', 'mọi container dùng chung'), position: { x: 540, y: 220 } },
      { id: 'host', kind: 'server', label: L('The machine', 'Máy chủ'), caption: 'node-3', position: { x: 820, y: 110 } },
    ],
    links: [
      { id: 'intruder-container', a: 'intruder', b: 'container' },
      { id: 'container-runtime', a: 'container', b: 'runtime', label: 'socket' },
      { id: 'container-kernel', a: 'container', b: 'kernel', label: L('system calls', 'lời gọi hệ thống') },
      { id: 'runtime-host', a: 'runtime', b: 'host' },
      { id: 'kernel-host', a: 'kernel', b: 'host' },
    ],
    lanes: ['intruder', 'container', 'runtime', 'kernel', 'host'],
  });
}

const settings = (workload: Workload): StatePanel => ({
  id: 'settings',
  nodeId: 'container',
  title: L('Settings of the container', 'Cấu hình của container'),
  rows: [
    { label: 'privileged', value: String(workload.privileged) },
    { label: 'capabilities', value: workload.privileged ? L('all', 'tất cả') : workload.dropAll ? L('none', 'không có') : L('default set', 'bộ mặc định') },
    { label: 'seccomp', value: workload.seccomp },
    { label: L('user', 'người dùng'), value: workload.runAsRoot ? 'root' : '10001' },
    { label: 'hostUsers', value: String(!workload.ownUsers) },
    { label: 'hostPath', value: workload.mounts.map((mount) => `${mount.path}${mount.readOnly ? ' (ro)' : ''}`).join(', ') || L('none', 'không có') },
  ],
});

const audit = (workload: Workload): StatePanel => {
  const found = findings(workload);
  return {
    id: 'audit',
    nodeId: 'container',
    title: L('What an audit finds', 'Kết quả rà soát'),
    columns: [L('setting', 'thiết lập'), L('weight', 'mức độ')],
    rows: found.length > 0 ? found.map((finding) => [finding.field, finding.severity === 'host' ? L('hands over the machine', 'trao luôn cả máy') : L('one wall fewer', 'mất một bức tường')]) : [[L('nothing', 'không có gì'), '']],
  };
};

const arrival = (t: TraceBuilder, workload: Workload, detail: LocalizedText): void => {
  t.phase(L('A hole in the application', 'Một lỗ hổng trong ứng dụng'));
  t.hop('intruder', 'container', { title: L('Code runs in the container', 'Mã lạ chạy trong container'), detail, state: [settings(workload)] });
};

const finish = (t: TraceBuilder, workload: Workload, summary: LocalizedText): Trace => {
  const lost = ownsHost(workload);
  return t.build({ ok: !lost, code: lost ? 'host-lost' : 'contained', summary }, { hostLost: lost, uidOutside: uidOutside(workload), findings: findings(workload).length });
};

export function wallsStand(): Trace {
  const workload = WALLED;
  const t = builder('standing', L('A container with its walls in place', 'Một container còn đủ tường'), workload);
  arrival(t, workload, L('We start from the bad day: the application had a bug and somebody else now decides what runs in it.', 'Ta bắt đầu từ ngày xấu trời: ứng dụng có lỗi, và giờ kẻ khác quyết định trong đó chạy cái gì.'));
  t.phase(L('Asking for more', 'Đòi thêm quyền'));
  t.local('container', { title: L('Looking for other processes', 'Tìm các tiến trình khác'), detail: L('The PID namespace holds only the processes of this container. There is nothing else to look at or to steer.', 'PID namespace chỉ chứa tiến trình của container này. Không có gì khác để nhìn hay để điều khiển.') });
  t.hop('container', 'kernel', { status: 'dropped', title: L('Mount a file system', 'Gắn một hệ thống file'), detail: L('Refused by seccomp before the kernel looks at anything else: the default profile does not let this system call through.', 'Bị seccomp từ chối trước khi kernel xét tới thứ khác: profile mặc định không cho lời gọi hệ thống này đi qua.') });
  t.hop('container', 'kernel', { status: 'dropped', title: L('Load a kernel module', 'Nạp một module kernel'), detail: L('Two walls at once: the system call is filtered, and the process does not have the capability `CAP_SYS_MODULE`.', 'Hai bức tường cùng lúc: lời gọi hệ thống bị lọc, và tiến trình không có capability `CAP_SYS_MODULE`.') });
  t.local('container', { status: 'success', title: L('Looking for a socket or a host directory', 'Tìm socket hay thư mục của máy chủ'), detail: L('None is mounted, so the runtime cannot even be addressed.', 'Không có gì được gắn vào, nên tới việc bắt chuyện với runtime cũng không làm được.') });
  t.phase(L('And if there is a bug after all?', 'Còn nếu vẫn có lỗi thì sao?'));
  t.hop('kernel', 'host', {
    status: 'info',
    title: { en: `Outside, the process is user ${uidOutside(workload)}`, vi: `Ra ngoài, tiến trình là user ${uidOutside(workload)}` },
    detail: L('Walls are software, and now and then one has a hole. Then it matters who arrives. With a user namespace the number outside belongs to nobody: no file is owned by it and no capability counts.', 'Tường cũng là phần mềm, và thỉnh thoảng có một bức bị thủng. Khi đó, ai bước ra mới là điều quan trọng. Với user namespace, con số ở ngoài không thuộc về ai: không file nào là của nó, không capability nào có giá trị.'),
    state: [{ id: 'mapping', nodeId: 'host', title: L('The same process, two numbers', 'Cùng một tiến trình, hai con số'), rows: [{ label: L('inside', 'bên trong'), value: '10001' }, { label: L('outside', 'bên ngoài'), value: String(uidOutside(workload)), changed: true }] }],
  });
  t.local('container', { status: 'success', title: L('The audit finds nothing', 'Rà soát không thấy gì'), detail: L('The application is still broken into, and its own data and passwords are at risk. The machine and its other containers are not.', 'Ứng dụng vẫn bị đột nhập, dữ liệu và mật khẩu của riêng nó vẫn gặp nguy. Nhưng máy chủ và các container khác thì không.'), state: [audit(workload)] });
  return finish(t, workload, L('The intruder has one application, not the machine.', 'Kẻ xâm nhập chiếm được một ứng dụng, không phải cả máy.'));
}

export function wallsRemoved(): Trace {
  const workload = PRIVILEGED;
  const t = builder('privileged', L('One word removes them all', 'Một từ gỡ sạch mọi bức tường'), workload);
  arrival(t, workload, L('This container only shows how full the disks are. Reading the disk status once failed with a permission error, and `privileged: true` made the error go away.', 'Container này chỉ hiển thị ổ đĩa đầy bao nhiêu. Hồi trước việc đọc trạng thái ổ đĩa bị báo lỗi quyền, và `privileged: true` đã làm lỗi biến mất.'));
  t.phase(L('What the word means', 'Từ đó nghĩa là gì'));
  t.local('container', { status: 'error', title: L('Every capability', 'Mọi capability'), detail: L('Not the one that was missing, but all of them, including those for modules, mounts and devices.', 'Không chỉ cái bị thiếu mà là tất cả, gồm cả những cái dành cho module, mount và thiết bị.') });
  t.local('container', { status: 'error', title: L('Every device of the machine', 'Mọi thiết bị của máy'), detail: L('The disks of the host appear in the container. Who may read a disk does not need permission for the files on it.', 'Ổ đĩa của máy chủ hiện ra trong container. Ai đọc được cả ổ đĩa thì không cần quyền trên từng file trong đó.') });
  t.hop('container', 'kernel', { status: 'error', title: L('No seccomp filter', 'Không còn bộ lọc seccomp'), detail: L('Privileged containers always run unconfined in Kubernetes. A profile written next to the setting is not applied.', 'Trong Kubernetes, container privileged luôn chạy unconfined. Có ghi profile cạnh đó cũng không được áp dụng.') });
  t.phase(L('What is left', 'Còn lại gì'));
  t.hop('kernel', 'host', { status: 'error', title: L('Root on the machine', 'Root trên máy chủ'), detail: L('No bug was needed. Namespaces still hide things, but a process with these rights may simply leave them. All other containers on this machine fall with it, along with the credentials of the node.', 'Không cần lỗi nào cả. Namespace vẫn che bớt, nhưng tiến trình có chừng ấy quyền thì cứ thế mà bước ra. Mọi container khác trên máy này sụp theo, cùng với thông tin xác thực của node.') });
  t.local('container', { status: 'error', title: L('The audit needs one line', 'Rà soát chỉ cần một dòng'), detail: L('For the disk status a read-only view or a small agent on the host would have been enough. Find out which single right is missing, instead of granting all of them.', 'Để xem trạng thái ổ đĩa, chỉ cần một góc nhìn chỉ đọc hoặc một agent nhỏ trên máy chủ là đủ. Hãy tìm xem thiếu đúng quyền nào, thay vì cấp hết.'), state: [audit(workload)] });
  return finish(t, workload, L('A monitoring page has become root on the machine.', 'Một trang giám sát đã thành root trên cả máy.'));
}

export function wallsWalkedAround(): Trace {
  const workload = SOCKET;
  const t = builder('socket', L('All walls standing, one door open', 'Tường còn đủ, một cánh cửa mở'), workload);
  arrival(t, workload, L('A dashboard that lists containers. It is hardened by the book: not root, no capabilities, the default seccomp profile. It also has the socket of the runtime, read-only, and the group that may use it.', 'Một dashboard liệt kê các container. Nó được gia cố đúng sách vở: không phải root, không capability, profile seccomp mặc định. Nó còn có socket của runtime, gắn chỉ đọc, kèm nhóm được phép dùng socket đó.'));
  t.phase(L('The walls hold', 'Các bức tường vẫn đứng'));
  t.hop('container', 'kernel', { status: 'dropped', title: L('Mount a file system', 'Gắn một hệ thống file'), detail: L('Refused, as in the first scenario.', 'Bị từ chối, như ở kịch bản đầu.') });
  t.phase(L('Nobody needs them to fall', 'Chẳng cần tường nào phải đổ'));
  t.hop('container', 'runtime', { status: 'error', title: L('A request to the runtime', 'Một yêu cầu gửi runtime'), detail: L('`readOnly` protects the file: it cannot be deleted or replaced. Connecting to a socket and sending a request is not a change to the file, so everything still gets through.', '`readOnly` bảo vệ file: không xoá, không thay được. Còn kết nối vào socket rồi gửi yêu cầu thì không làm thay đổi file, nên mọi thứ vẫn đi qua.') });
  t.hop('runtime', 'host', { status: 'error', title: L('A second container, without walls', 'Một container thứ hai, không tường'), detail: L('The runtime is root and asks only whether the caller may write to its socket. The new container has whatever settings the request asks for, including those of the previous scenario.', 'Runtime là root và chỉ hỏi bên gọi có được ghi vào socket hay không. Container mới có bất cứ thiết lập nào mà yêu cầu đòi, kể cả những thiết lập ở kịch bản trước.') });
  t.local('host', { status: 'error', title: L('Root on the machine', 'Root trên máy chủ'), detail: L('The hardening of the dashboard was real and never came into play. A user namespace would not have helped either, because the work is done by the runtime.', 'Việc gia cố dashboard là thật, nhưng chưa từng có dịp phát huy. User namespace cũng không giúp được, vì người ra tay là runtime.') });
  t.local('container', { status: 'error', title: L('One finding outweighs all the good ones', 'Một phát hiện nặng hơn mọi điểm tốt'), detail: L('Whoever may talk to the runtime is root. Take the socket away and give the dashboard a small service that answers only the one question it has.', 'Ai nói chuyện được với runtime thì người đó là root. Hãy gỡ socket đi và cho dashboard một dịch vụ nhỏ chỉ trả lời đúng một câu nó cần hỏi.'), state: [audit(workload)] });
  return finish(t, workload, L('A hardened container, and still the machine is lost.', 'Container được gia cố, vậy mà vẫn mất cả máy.'));
}
