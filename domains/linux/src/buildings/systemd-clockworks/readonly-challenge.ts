import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { mergeUnit, mountedReadOnly, type ProtectSystem, type UnitFile } from './sandbox';

/**
 * Challenge: "Read-only file system" on a disk that is mounted read-write.
 * A new drop-in empties ReadWritePaths= and an older one no longer counts.
 * The merge, the mounts inside the unit and every fix come from the model.
 */

const DIR = '/etc/systemd/system/feed-writer.service.d';
const EXPORTS = '/srv/exports';
const NEIGHBOUR = '/srv/shop/assets';
const PID = 1841;
const LISTS = ['ReadWritePaths'];

const FILES: readonly UnitFile[] = [
  { path: '/etc/systemd/system/feed-writer.service', lines: ['[Unit]', 'Description=Product feed for partners', '', '[Service]', 'User=feeds', 'ExecStart=/usr/bin/python3 /opt/feeds/writer.py', 'Restart=on-failure', '', '[Install]', 'WantedBy=multi-user.target'] },
  { path: `${DIR}/10-hardening.conf`, lines: ['[Service]', 'NoNewPrivileges=yes', 'ProtectSystem=strict', 'ProtectHome=yes', 'PrivateTmp=yes', `ReadWritePaths=${EXPORTS}`] },
  { path: `${DIR}/50-paths.conf`, lines: ['# added Dec 22: cursor file moved to /var/lib/feeds', '[Service]', 'ReadWritePaths=', 'ReadWritePaths=/var/lib/feeds'] },
];

interface Setup {
  added?: UnitFile;
  reload: boolean;
  restart: boolean;
}

interface Result {
  /** Settings systemd has loaded. */
  mode: ProtectSystem;
  writable: string[];
  /** Mounts of the running process: fixed when it was started. */
  exportsReadOnly: boolean;
  neighbourReadOnly: boolean;
}

const settings = (files: readonly UnitFile[]) => {
  const merged = mergeUnit(files, LISTS);
  return { mode: (merged.get('ProtectSystem')?.[0] ?? 'no') as ProtectSystem, writable: merged.get('ReadWritePaths') ?? [] };
};

function resolve(setup: Setup): Result {
  const before = settings(FILES);
  const loaded = setup.reload && setup.added ? settings([...FILES, setup.added]) : before;
  const running = setup.restart ? loaded : before;
  return { ...loaded, exportsReadOnly: mountedReadOnly(EXPORTS, running.mode, running.writable), neighbourReadOnly: mountedReadOnly(NEIGHBOUR, running.mode, running.writable) };
}

const BROKEN: Setup = { reload: true, restart: true };

const NODES: TraceNode[] = [
  { id: 'systemd', kind: 'service', label: same('systemd'), caption: 'PID 1', position: { x: 0, y: 160 } },
  { id: 'writer', kind: 'process', label: same('feed-writer'), caption: 'User=feeds', position: { x: 270, y: 160 } },
  { id: 'exports', kind: 'storage', label: same(EXPORTS), caption: 'feeds:feeds 0755', position: { x: 560, y: 60 } },
  { id: 'neighbour', kind: 'storage', label: same(NEIGHBOUR), caption: L('mode 0777, not ours', 'mode 0777, không phải của ta'), position: { x: 560, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'systemd-writer', a: 'systemd', b: 'writer', label: 'mount namespace, execve()', logical: true },
  { id: 'writer-exports', a: 'writer', b: 'exports', label: 'openat()' },
  { id: 'writer-neighbour', a: 'writer', b: 'neighbour', label: 'openat()' },
];

function exportTrace(setup: Setup, id: string, applied?: LocalizedText): Trace {
  const result = resolve(setup);
  const ok = !result.exportsReadOnly && result.neighbourReadOnly;
  const t = traceBuilder({ id, title: L('A feed on a read-only disk', 'Feed trên một đĩa chỉ đọc'), nodes: NODES, links: LINKS, lanes: ['systemd', 'writer', 'exports', 'neighbour'] });
  if (applied) {
    t.phase(L('The fix', 'Cách sửa'));
    t.local('systemd', { status: 'info', title: applied, detail: setup.restart ? L('The service is restarted and gets a new mount namespace.', 'Service được restart và có mount namespace mới.') : L('The process keeps running, in the mount namespace it was started with.', 'Tiến trình vẫn chạy tiếp, trong mount namespace có từ lúc nó khởi động.') });
  }
  t.phase(L('Settings and mounts', 'Thiết lập và mount'));
  t.hop('systemd', 'writer', {
    title: same(`ProtectSystem=${result.mode}`),
    detail: L('systemd reads the unit, then the drop-ins in the order of their file names. The mounts are made when the process starts.', 'systemd đọc unit, rồi các drop-in theo thứ tự tên file. Các mount được tạo lúc tiến trình khởi động.'),
    state: [{ id: 'loaded', nodeId: 'systemd', title: same('systemctl show feed-writer'), rows: [[`ProtectSystem=${result.mode}`], [`ReadWritePaths=${result.writable.join(' ')}`]] }],
  });
  t.phase(L('The next feed', 'Lần ghi feed kế tiếp'));
  t.hop('writer', 'exports', {
    status: result.exportsReadOnly ? 'error' : 'success',
    title: result.exportsReadOnly ? same('openat(…) = -1 EROFS (Read-only file system)') : L('partners.xml is written', 'partners.xml được ghi'),
    detail: result.exportsReadOnly ? L('The mount is checked, not the mode bits. Owner and permissions are fine and do not matter here.', 'Thứ bị kiểm tra là mount, không phải mode bit. Chủ sở hữu và quyền đều ổn, và không liên quan ở đây.') : L('The path is mounted writable for this unit.', 'Đường dẫn này được mount ghi được cho unit này.'),
  });
  t.hop('writer', 'neighbour', {
    status: result.neighbourReadOnly ? 'dropped' : 'error',
    title: result.neighbourReadOnly ? L('Everything else stays read-only', 'Mọi thứ khác vẫn chỉ đọc') : L('The shop next door is writable too', 'Trang shop bên cạnh cũng ghi được'),
    detail: L('The security team tests this path: a hijacked feed writer must not be able to change the shop.', 'Đội bảo mật kiểm tra đường dẫn này: một feed writer bị chiếm quyền không được phép sửa trang shop.'),
  });
  return t.build(
    {
      ok,
      code: result.exportsReadOnly ? 'read-only' : ok ? 'exported' : 'unprotected',
      summary: result.exportsReadOnly ? L('No feed: the export directory is read-only for this service.', 'Không có feed: thư mục export là chỉ đọc đối với service này.') : ok ? L('The feed is written, and nothing else is writable.', 'Feed được ghi, và không nơi nào khác ghi được.') : L('The feed is written, but the protection is gone.', 'Feed được ghi, nhưng lớp bảo vệ đã mất.'),
    },
    { exportsReadOnly: result.exportsReadOnly, neighbourReadOnly: result.neighbourReadOnly },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------------------

const journalText = () => {
  const failed = resolve(BROKEN).exportsReadOnly;
  return [
    '$ journalctl -u feed-writer -n 4 -o short-iso',
    '2026-12-23T01:45:00+07:00 web-3 python3[977]: wrote /srv/exports/partners.xml (18204 products)',
    '2026-12-23T01:52:10+07:00 web-3 systemd[1]: Started feed-writer.service - Product feed for partners.',
    `2026-12-23T02:00:00+07:00 web-3 python3[${PID}]: ${failed ? "OSError: [Errno 30] Read-only file system: '/srv/exports/partners.xml.new'" : 'wrote /srv/exports/partners.xml (18204 products)'}`,
    `2026-12-23T02:15:00+07:00 web-3 python3[${PID}]: ${failed ? "OSError: [Errno 30] Read-only file system: '/srv/exports/partners.xml.new'" : 'wrote /srv/exports/partners.xml (18204 products)'}`,
  ].join('\n');
};

const shellText = () => [
  '$ ls -ld /srv/exports',
  'drwxr-xr-x 2 feeds feeds 4096 Dec 23 01:45 /srv/exports',
  '$ sudo -u feeds touch /srv/exports/test && echo ok',
  'ok',
  '$ findmnt -T /srv/exports -o TARGET,FSTYPE,OPTIONS',
  'TARGET FSTYPE OPTIONS',
  '/      ext4   rw,relatime',
].join('\n');

const namespaceText = () => {
  const { exportsReadOnly } = resolve(BROKEN);
  return [
    '# the same question, asked in the mount namespace of the service',
    `$ sudo findmnt -N ${PID} -T /srv/exports -o TARGET,FSTYPE,OPTIONS`,
    ...(exportsReadOnly ? ['TARGET FSTYPE OPTIONS', '/      ext4   ro,relatime'] : ['TARGET       FSTYPE OPTIONS', '/srv/exports ext4   rw,relatime']),
  ].join('\n');
};

const catText = () => ['$ systemctl cat feed-writer', ...FILES.flatMap((file, index) => [...(index ? [''] : []), `# ${file.path}`, ...file.lines])].join('\n');

const showText = () => {
  const { mode, writable } = resolve(BROKEN);
  return ['$ systemctl show feed-writer -p ProtectSystem -p ReadWritePaths -p NeedDaemonReload -p MainPID', `MainPID=${PID}`, `ReadWritePaths=${writable.join(' ')}`, `ProtectSystem=${mode}`, 'NeedDaemonReload=no'].join('\n');
};

// --- Fixes ---------------------------------------------------------------------------------------------

type FixId = 'chmod' | 'early' | 'no-restart' | 'full' | 'late';

const dropIn = (name: string, line: string): UnitFile => ({ path: `${DIR}/${name}`, lines: ['[Service]', line] });

const FIXES: Record<FixId, { setup: Setup; applied: LocalizedText; feedback: LocalizedText }> = {
  chmod: {
    setup: { reload: false, restart: true },
    applied: same('chmod 0777 /srv/exports'),
    feedback: L('Still "Read-only file system". Missing permissions would give EACCES, "Permission denied". EROFS comes from the mount, and no mode bit changes a mount. Now every user on the host may write the feed: set the mode back.', 'Vẫn là "Read-only file system". Thiếu quyền thì lỗi phải là EACCES, "Permission denied". EROFS đến từ mount, và không mode bit nào thay đổi được mount. Giờ thì user nào trên máy cũng ghi được feed: hãy đặt mode về như cũ.'),
  },
  early: {
    setup: { added: dropIn('20-exports.conf', `ReadWritePaths=${EXPORTS}`), reload: true, restart: true },
    applied: same('20-exports.conf, daemon-reload, restart'),
    feedback: L('The right line in the wrong place. Drop-ins are read in the order of their names, so 50-paths.conf comes after yours, and its empty `ReadWritePaths=` throws away everything collected so far. `systemctl show` still lists only /var/lib/feeds.', 'Đúng dòng nhưng sai chỗ. Drop-in được đọc theo thứ tự tên, nên 50-paths.conf đến sau file của bạn, và dòng `ReadWritePaths=` rỗng trong đó vứt bỏ mọi thứ đã gom được. `systemctl show` vẫn chỉ liệt kê /var/lib/feeds.'),
  },
  'no-restart': {
    setup: { added: dropIn('90-exports.conf', `ReadWritePaths=${EXPORTS}`), reload: true, restart: false },
    applied: same('90-exports.conf, daemon-reload'),
    feedback: L('`systemctl show` now looks right, and the feed still fails. daemon-reload changes what systemd knows, not a process that is already running: its mounts were made when it started. `findmnt -N` on the PID would still say ro.', '`systemctl show` giờ trông đã đúng, mà feed vẫn lỗi. daemon-reload thay đổi những gì systemd biết, không thay đổi một tiến trình đang chạy: các mount của nó được tạo từ lúc khởi động. `findmnt -N` trên PID đó vẫn sẽ báo ro.'),
  },
  full: {
    setup: { added: dropIn('90-protect.conf', 'ProtectSystem=full'), reload: true, restart: true },
    applied: same('ProtectSystem=full, daemon-reload, restart'),
    feedback: L('The feed is back, and so is the risk. `full` protects /usr, /boot, /efi and /etc only, so /srv, /var and /opt are writable again, the shop next door included. One path was missing, and you opened them all.', 'Feed đã trở lại, và rủi ro cũng vậy. `full` chỉ bảo vệ /usr, /boot, /efi và /etc, nên /srv, /var và /opt lại ghi được, kể cả trang shop bên cạnh. Chỉ thiếu một đường dẫn, mà bạn đã mở tất cả.'),
  },
  late: {
    setup: { added: dropIn('90-exports.conf', `ReadWritePaths=${EXPORTS}`), reload: true, restart: true },
    applied: same('90-exports.conf, daemon-reload, restart'),
    feedback: L('90 is read after 50, so the path is added to the list and stays there. The restart builds a new mount namespace with two writable paths, and the rest of the host remains read-only.', '90 được đọc sau 50, nên đường dẫn được thêm vào danh sách và ở lại đó. Restart dựng một mount namespace mới với hai đường dẫn ghi được, và phần còn lại của máy vẫn chỉ đọc.'),
  },
};
const isFix = (id: string): id is FixId => Object.hasOwn(FIXES, id);

export const readOnlyFeed: ChallengeDefinition = {
  brief: L(
    'Every 15 minutes `feed-writer` writes a product feed for partners to `/srv/exports`. Since a deployment on the night of Dec 23 it fails with "Read-only file system". The disk is healthy and mounted read-write, and when you try it by hand as the same user, writing works.',
    'Cứ 15 phút, `feed-writer` ghi một feed sản phẩm cho đối tác vào `/srv/exports`. Từ một lần deploy đêm 23/12, nó thất bại với lỗi "Read-only file system". Đĩa vẫn khoẻ và được mount đọc ghi, và khi bạn thử bằng tay với cùng user đó thì ghi được.',
  ),
  objective: L('The feed is written again, and the service still cannot write anywhere it does not need to.', 'Feed được ghi trở lại, và service vẫn không ghi được vào nơi nào nó không cần.'),
  symptom: () => exportTrace(BROKEN, 'linux-read-only-feed'),
  diagnostics: [
    { id: 'journal', label: L('What the service logs', 'Service ghi log gì'), command: 'journalctl -u feed-writer', run: journalText },
    { id: 'shell', label: L('The directory, seen from your shell', 'Thư mục, nhìn từ shell của bạn'), command: 'ls -ld; sudo -u feeds touch; findmnt', run: shellText },
    { id: 'namespace', label: L('The directory, seen from the service', 'Thư mục, nhìn từ service'), command: `findmnt -N ${PID} -T /srv/exports`, run: namespaceText },
    { id: 'cat', label: L('The unit and its drop-ins', 'Unit và các drop-in'), command: 'systemctl cat feed-writer', run: catText },
    { id: 'show', label: L('The settings after merging', 'Thiết lập sau khi gộp'), command: 'systemctl show feed-writer', run: showText },
  ],
  fixes: [
    { id: 'chmod', label: L('`chmod 0777 /srv/exports`, then restart the service', '`chmod 0777 /srv/exports`, rồi restart service') },
    { id: 'early', label: L('A drop-in `20-exports.conf` with `ReadWritePaths=/srv/exports`; daemon-reload; restart', 'Một drop-in `20-exports.conf` với `ReadWritePaths=/srv/exports`; daemon-reload; restart') },
    { id: 'no-restart', label: L('A drop-in `90-exports.conf` with `ReadWritePaths=/srv/exports`; daemon-reload, no restart, to avoid an interruption', 'Một drop-in `90-exports.conf` với `ReadWritePaths=/srv/exports`; daemon-reload, không restart, để tránh gián đoạn') },
    { id: 'full', label: L('A drop-in `90-protect.conf` with `ProtectSystem=full`; daemon-reload; restart', 'Một drop-in `90-protect.conf` với `ProtectSystem=full`; daemon-reload; restart') },
    { id: 'late', label: L('A drop-in `90-exports.conf` with `ReadWritePaths=/srv/exports`; daemon-reload; restart', 'Một drop-in `90-exports.conf` với `ReadWritePaths=/srv/exports`; daemon-reload; restart') },
  ],
  attempt(fixId) {
    if (!isFix(fixId)) return { solved: false, trace: exportTrace(BROKEN, 'linux-read-only-feed'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const fix = FIXES[fixId];
    const trace = exportTrace(fix.setup, `linux-read-only-feed-${fixId}`, fix.applied);
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('Your shell and the service disagree about the same directory. What can differ between two processes on one host, apart from the user?', 'Shell của bạn và service bất đồng về cùng một thư mục. Ngoài user, còn điều gì có thể khác nhau giữa hai tiến trình trên cùng một máy?'),
    L('Compare the drop-ins with the merged result in `systemctl show`. One line of 10-hardening.conf is missing there.', 'Hãy so các drop-in với kết quả đã gộp trong `systemctl show`. Có một dòng của 10-hardening.conf không còn ở đó.'),
    L('An empty assignment empties a list. Your correction must be read after it, and a running process does not notice new mounts.', 'Phép gán rỗng làm rỗng danh sách. Phần sửa của bạn phải được đọc sau nó, và một tiến trình đang chạy thì không biết đến các mount mới.'),
  ],
  solution: L(
    'ProtectSystem=strict makes nearly the whole file system read-only inside the unit, and ReadWritePaths= lists the exceptions. 10-hardening.conf allowed /srv/exports. The new 50-paths.conf wanted to add /var/lib/feeds, but began with an empty `ReadWritePaths=`, which resets the list, so the older exception was lost. A drop-in that is read later adds it again, and a restart builds the new mounts. Tidier in the long run: delete the empty line from 50-paths.conf, and use StateDirectory=feeds for /var/lib/feeds.',
    'ProtectSystem=strict khiến gần như cả filesystem thành chỉ đọc bên trong unit, và ReadWritePaths= liệt kê các ngoại lệ. 10-hardening.conf đã cho phép /srv/exports. File 50-paths.conf mới muốn thêm /var/lib/feeds, nhưng lại mở đầu bằng một dòng `ReadWritePaths=` rỗng, dòng này xoá sạch danh sách, nên ngoại lệ cũ bị mất. Một drop-in được đọc sau đó sẽ thêm lại, và restart dựng các mount mới. Về lâu dài, gọn hơn là xoá dòng rỗng khỏi 50-paths.conf, và dùng StateDirectory=feeds cho /var/lib/feeds.',
  ),
};
