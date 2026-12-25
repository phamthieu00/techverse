import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { listenError, probes, storeError, unitLines, type Filter, type Port, type Probe, type ProbeId, type ProtectSystem, type Sandbox, type Storage, type User } from './sandbox';

/**
 * Lab: harden invoice-web as far as possible while it still listens on port
 * 443 and saves invoices. The strongest-looking value everywhere kills it.
 */

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.find((item) => item === value) ?? fallback;

export function sandboxFrom(config: LabConfig): Sandbox {
  return {
    user: pick<User>(config.user, ['root', 'static', 'dynamic'], 'root'),
    protectSystem: pick<ProtectSystem>(config.protectSystem, ['no', 'yes', 'full', 'strict'], 'no'),
    protectHome: config.protectHome === true,
    storage: pick<Storage>(config.storage, ['none', 'paths', 'state'], 'none'),
    port: pick<Port>(config.port, ['default', 'cap', 'none', 'socket'], 'default'),
    filter: pick<Filter>(config.filter, ['none', 'service', 'tight'], 'none'),
  };
}

export const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Customer', 'Khách hàng'), caption: 'HTTPS', position: { x: 0, y: 40 } },
  { id: 'intruder', kind: 'user', label: L('Intruder', 'Kẻ xâm nhập'), caption: L('has a shell in the service', 'có shell bên trong service'), position: { x: 0, y: 280 } },
  { id: 'systemd', kind: 'service', label: same('systemd'), caption: 'PID 1', position: { x: 260, y: 40 } },
  { id: 'service', kind: 'process', label: same('invoice-web'), caption: L('has a remote code execution bug', 'có lỗi thực thi mã từ xa'), position: { x: 260, y: 200 } },
  { id: 'host', kind: 'storage', label: L('The rest of the host', 'Phần còn lại của máy'), position: { x: 540, y: 280 } },
  { id: 'state', kind: 'storage', label: same('/var/lib/invoices'), caption: 'invoices:invoices 0750', position: { x: 540, y: 120 } },
];
export const LINKS: TraceLink[] = [
  { id: 'client-service', a: 'client', b: 'service', label: ':443' },
  { id: 'intruder-service', a: 'intruder', b: 'service', label: 'shell' },
  { id: 'systemd-service', a: 'systemd', b: 'service', label: 'sandbox, execve()', logical: true },
  { id: 'service-host', a: 'service', b: 'host', label: 'syscall', logical: true },
  { id: 'service-state', a: 'service', b: 'state', label: 'write()' },
];
export const LANES = ['client', 'intruder', 'systemd', 'service', 'state', 'host'];

const PROBE_TEXT: Record<ProbeId, LocalizedText> = {
  dump: L('A database dump somebody left in a home directory, mode 0644: every user may read it.', 'Một bản dump database ai đó để quên trong thư mục home, mode 0644: user nào cũng đọc được.'),
  assets: L('The JavaScript of the shop next door, in a directory with mode 0777. Every visitor would run the added line.', 'JavaScript của trang shop bên cạnh, nằm trong thư mục có mode 0777. Mọi khách truy cập sẽ chạy dòng được thêm vào.'),
  binary: L('A script that root runs every night.', 'Một script mà root chạy mỗi đêm.'),
  'core-pattern': L('The kernel runs this program as root whenever a process dumps core. The file belongs to root, so uid 0 is enough, even without capabilities, and ProtectSystem= does not cover /proc.', 'Kernel chạy chương trình này với quyền root mỗi khi có tiến trình dump core. File thuộc về root, nên chỉ cần uid 0, kể cả khi không có capability nào, và ProtectSystem= không bao gồm /proc.'),
  'debug-call': L('A debugging call that a web service never needs. A bug behind it, CVE-2019-13272, let local users become root.', 'Một lời gọi để debug mà web service không bao giờ cần. Một lỗi phía sau nó, CVE-2019-13272, từng cho phép user cục bộ trở thành root.'),
};

/** One step per probe; shared with the visualization. */
export function probeStep(t: ReturnType<typeof traceBuilder>, probe: Probe): void {
  t.hop('service', 'host', {
    status: probe.blockedBy ? 'dropped' : 'error',
    title: same(probe.command),
    detail: probe.blockedBy
      ? L(`${PROBE_TEXT[probe.id].en} Stopped by \`${probe.blockedBy}\`.`, `${PROBE_TEXT[probe.id].vi} Bị chặn bởi \`${probe.blockedBy}\`.`)
      : L(`${PROBE_TEXT[probe.id].en} It works.`, `${PROBE_TEXT[probe.id].vi} Thành công.`),
  });
}

const LISTEN_TEXT = (box: Sandbox): LocalizedText => {
  if (box.filter === 'tight') return L(`The first ${box.port === 'socket' ? 'accept4()' : 'socket()'} is not in the list: those calls belong to @network-io. The kernel kills the process with SIGSYS, and the journal says status=31/SYS.`, `Lời gọi ${box.port === 'socket' ? 'accept4()' : 'socket()'} đầu tiên không có trong danh sách: các lời gọi đó thuộc @network-io. Kernel giết tiến trình bằng SIGSYS, và journal ghi status=31/SYS.`);
  if (box.port === 'none') return L('A port below 1024 needs CAP_NET_BIND_SERVICE, and the bounding set is empty. Not even root can bind it now.', 'Cổng dưới 1024 cần CAP_NET_BIND_SERVICE, mà bounding set lại rỗng. Giờ đến root cũng không bind được.');
  return L('A port below 1024 needs CAP_NET_BIND_SERVICE. With a user other than root the process starts without capabilities, unless AmbientCapabilities= gives it one.', 'Cổng dưới 1024 cần CAP_NET_BIND_SERVICE. Với user khác root, tiến trình khởi động mà không có capability nào, trừ khi AmbientCapabilities= cấp cho nó.');
};

function simulateSandbox(config: LabConfig): Trace {
  const box = sandboxFrom(config);
  const noListen = listenError(box);
  const noStore = storeError(box);
  const tried = probes(box);
  const open = tried.filter((probe) => !probe.blockedBy);
  const works = !noListen && !noStore;
  const ok = works && open.length === 0;

  const t = traceBuilder({ id: 'linux-unit-sandbox', title: L('invoice-web in its sandbox', 'invoice-web trong sandbox'), nodes: NODES, links: LINKS, lanes: LANES });
  t.phase(L('Start', 'Khởi động'));
  t.hop('systemd', 'service', { title: same('systemctl restart invoices'), detail: L('systemd builds the mount namespace, sets user, capabilities and filter, and only then runs the program.', 'systemd dựng mount namespace, đặt user, capability và bộ lọc, rồi mới chạy chương trình.'), state: [{ id: 'unit', nodeId: 'systemd', title: same('systemctl cat invoices'), rows: unitLines(box).map((line) => [line]) }] });
  t.phase(L('Does it still work?', 'Nó còn hoạt động không?'));
  if (noListen) t.local('service', { status: 'error', title: noListen === 'SIGSYS' ? same('code=dumped, status=31/SYS') : same('bind(0.0.0.0:443): EACCES (Permission denied)'), detail: LISTEN_TEXT(box) });
  else {
    t.hop('client', 'service', { status: 'success', title: L('Port 443 answers', 'Cổng 443 trả lời'), detail: box.port === 'socket' ? L('systemd has opened the port and passed the socket as descriptor 3. The service itself needs no capability.', 'systemd đã mở cổng và truyền socket vào dưới dạng descriptor 3. Bản thân service không cần capability nào.') : L('The service has bound the port itself.', 'Service tự bind cổng.') });
    t.hop('service', 'state', {
      status: noStore ? 'error' : 'success',
      title: noStore ? same(`openat("/var/lib/invoices/4471.pdf", O_CREAT…) = -1 ${noStore}`) : L('Invoice 4471 is saved', 'Hoá đơn 4471 được lưu'),
      detail: noStore === 'EROFS'
        ? L('Read-only file system: inside this unit nearly the whole tree is mounted read-only, and nothing opens this directory.', 'Read-only file system: bên trong unit này gần như cả cây thư mục được mount chỉ đọc, và không có gì mở thư mục này ra.')
        : noStore === 'EACCES'
          ? L('Permission denied: the mount is writable, but the directory belongs to the user invoices with mode 0750. ReadWritePaths= does not change owners; StateDirectory= does.', 'Permission denied: mount thì ghi được, nhưng thư mục thuộc về user invoices với mode 0750. ReadWritePaths= không đổi chủ sở hữu; StateDirectory= thì có.')
          : L('The one place the service needs is writable.', 'Nơi duy nhất service cần thì ghi được.'),
    });
  }
  t.phase(L('What can an intruder reach?', 'Kẻ xâm nhập với tới được gì?'));
  t.hop('intruder', 'service', { title: L('A bug in the PDF template gives a shell', 'Một lỗi trong mẫu PDF cho kẻ tấn công một shell'), detail: works ? L('The shell has exactly the rights of the service.', 'Shell có đúng những quyền của service.') : L('Assume the same settings on a service that does start: this is what they would allow.', 'Giả sử cũng những thiết lập này trên một service khởi động được: chúng sẽ cho phép những việc sau.') });
  for (const probe of tried) probeStep(t, probe);

  const reached = open.map((probe) => probe.id).join(',');
  return t.build(
    {
      ok,
      code: noListen ? 'not-listening' : noStore ? 'not-saving' : ok ? 'hardened' : 'exposed',
      summary: !works
        ? L('The service does not do its work any more.', 'Service không còn làm được việc của nó.')
        : ok ? L('The service works, and all five attempts were stopped.', 'Service hoạt động, và cả năm lần thử đều bị chặn.') : L(`The service works, and ${open.length} of 5 attempts succeed.`, `Service hoạt động, và ${open.length} trên 5 lần thử thành công.`),
    },
    { listens: !noListen, saves: !noStore, reached },
  );
}

function evaluateSandbox(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  const reached = String(facts.reached).split(',');
  const stopped = (...ids: ProbeId[]) => ids.every((id) => !reached.includes(id));
  return [
    { id: 'listens', label: L('The service answers on port 443', 'Service trả lời ở cổng 443'), passed: facts.listens === true },
    { id: 'saves', label: L('Invoices are saved in /var/lib/invoices', 'Hoá đơn được lưu trong /var/lib/invoices'), passed: facts.listens === true && facts.saves === true },
    { id: 'files', label: L('An intruder changes no file outside the state directory', 'Kẻ xâm nhập không sửa được file nào ngoài thư mục state'), passed: stopped('assets', 'binary') },
    { id: 'homes', label: L('An intruder reads nothing in /home', 'Kẻ xâm nhập không đọc được gì trong /home'), passed: stopped('dump') },
    { id: 'kernel', label: L('An intruder cannot change kernel settings or use debugging calls', 'Kẻ xâm nhập không đổi được thiết lập kernel và không dùng được lời gọi debug'), passed: stopped('core-pattern', 'debug-call') },
  ];
}

export const sandboxLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Harden `invoices.service` until an intruder inside it can reach nothing else, while customers still get their invoices.', 'Siết chặt `invoices.service` cho tới khi kẻ xâm nhập bên trong nó không với tới được gì khác, trong khi khách vẫn nhận được hoá đơn.'),
  brief: L(
    '`invoice-web` runs as root because it listens on port 443 and nobody ever asked. It writes PDFs to `/var/lib/invoices`, a directory that belongs to the user `invoices` from an older installation. The program can take its listening socket from systemd. Assume that one day somebody gets a shell in it. `NoNewPrivileges=yes` and `PrivateTmp=yes` are already set.',
    '`invoice-web` chạy bằng root vì nó lắng nghe ở cổng 443 và chưa ai từng hỏi vì sao. Nó ghi file PDF vào `/var/lib/invoices`, thư mục thuộc về user `invoices` từ một lần cài đặt cũ. Chương trình có thể nhận socket lắng nghe từ systemd. Hãy giả định một ngày nào đó có người lấy được shell bên trong nó. `NoNewPrivileges=yes` và `PrivateTmp=yes` đã được đặt sẵn.',
  ),
  params: [
    { id: 'user', kind: 'select', label: same('User'), options: [{ value: 'root', label: same('root') }, { value: 'static', label: same('User=invoices') }, { value: 'dynamic', label: same('DynamicUser=yes') }], default: 'root' },
    { id: 'protectSystem', kind: 'select', label: same('ProtectSystem='), help: L('How much of the file system is read-only for the service. `DynamicUser=yes` implies `strict`.', 'Bao nhiêu phần của filesystem là chỉ đọc đối với service. `DynamicUser=yes` kéo theo `strict`.'), options: ['no', 'yes', 'full', 'strict'].map((value) => ({ value, label: same(value) })), default: 'no' },
    { id: 'protectHome', kind: 'toggle', label: same('ProtectHome=yes'), default: false },
    { id: 'storage', kind: 'select', label: L('The directory for invoices', 'Thư mục chứa hoá đơn'), options: [{ value: 'none', label: L('No setting', 'Không thiết lập gì') }, { value: 'paths', label: same('ReadWritePaths=/var/lib/invoices') }, { value: 'state', label: same('StateDirectory=invoices') }], default: 'none' },
    {
      id: 'port',
      kind: 'select',
      label: L('Capabilities and port 443', 'Capability và cổng 443'),
      options: [
        { value: 'default', label: L('No setting', 'Không thiết lập gì') },
        { value: 'cap', label: L('Only CAP_NET_BIND_SERVICE, bounding and ambient', 'Chỉ CAP_NET_BIND_SERVICE, cả bounding lẫn ambient') },
        { value: 'none', label: L('No capabilities at all', 'Không có capability nào') },
        { value: 'socket', label: L('No capabilities, port opened by invoices.socket', 'Không có capability nào, cổng do invoices.socket mở') },
      ],
      default: 'default',
    },
    { id: 'filter', kind: 'select', label: same('SystemCallFilter='), options: [{ value: 'none', label: L('No filter', 'Không lọc') }, { value: 'service', label: same('@system-service') }, { value: 'tight', label: same('@basic-io @file-system @io-event @signal') }], default: 'none' },
  ],
  simulate: simulateSandbox,
  evaluate: evaluateSandbox,
};
