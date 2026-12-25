import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { allowed, DEPLOY, lsLine, modeText, rootlessMap, SUB_START, toHost, uidMapText, type MapLine, type Owned } from './rootless';

/**
 * Lab: run the photo service of a shop rootless, so that customers, the
 * backup job of the same user and the other users of the host all get what
 * they should. The image runs as uid 999 and keeps a private file of its own.
 */

const APP_UID = 999;
/** The highest uid that owns a file in the image: nobody. */
const HIGHEST_UID = 65_534;
const PHOTO_MODE = 0o640;

const choice = <T extends string>(value: unknown, allowedValues: readonly T[], fallback: T): T => allowedValues.find((item) => item === value) ?? fallback;

interface Setup {
  subCount: number;
  userns: 'default' | 'keep' | 'keep-999';
  directory: 'plain' | 'chown' | 'open';
  port: 'low' | 'sysctl-0' | 'sysctl-80' | 'proxy';
  linger: boolean;
}

export const setupFrom = (config: LabConfig): Setup => ({
  subCount: Number(choice(config.subuid, ['0', '1000', '65536'], '0')),
  userns: choice(config.userns, ['default', 'keep', 'keep-999'], 'default'),
  directory: choice(config.directory, ['plain', 'chown', 'open'], 'plain'),
  port: choice(config.port, ['low', 'sysctl-0', 'sysctl-80', 'proxy'], 'low'),
  linger: config.linger === true,
});

const NODES: TraceNode[] = [
  { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), caption: ':80', position: { x: 0, y: 40 } },
  { id: 'deploy', kind: 'user', label: same('deploy'), caption: 'uid 1000', position: { x: 0, y: 260 } },
  { id: 'photos', kind: 'service', label: same('photos'), caption: L('USER 999 in the image', 'USER 999 trong image'), position: { x: 320, y: 100 } },
  { id: 'dir', kind: 'storage', label: same('~/photos'), caption: L('bind mount', 'bind mount'), position: { x: 640, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'customer-photos', a: 'customer', b: 'photos', label: 'HTTP' },
  { id: 'deploy-photos', a: 'deploy', b: 'photos', label: 'podman run' },
  { id: 'photos-dir', a: 'photos', b: 'dir', label: 'write' },
  { id: 'deploy-dir', a: 'deploy', b: 'dir', label: 'backup' },
];
const LANES = ['customer', 'deploy', 'photos', 'dir'];

/** Which uid the process has inside: keep-id overrides the USER of the image. */
const insideUid = (setup: Setup) => (setup.userns === 'keep' ? DEPLOY : APP_UID);
const mapFor = (setup: Setup): MapLine[] => rootlessMap(setup.subCount, setup.userns === 'default' ? undefined : insideUid(setup));

function directoryOf(setup: Setup): Owned {
  if (setup.directory === 'open') return { uid: DEPLOY, mode: 0o777 };
  if (setup.directory === 'chown') return { uid: SUB_START + APP_UID - 1, mode: 0o750 };
  return { uid: DEPLOY, mode: 0o750 };
}

function simulate(config: LabConfig): Trace {
  const setup = setupFrom(config);
  const map = mapFor(setup);
  const t = traceBuilder({ id: 'linux-rootless-service', title: L('photos, without root', 'photos, không cần root'), nodes: NODES, links: LINKS, lanes: LANES });
  const facts = { started: false, saved: false, backup: false, private: false, serves: false, reserved: setup.port !== 'sysctl-0', survives: false };
  const fail = (code: string, summary: LocalizedText) => t.build({ ok: false, code, summary }, facts);

  t.phase(L('Start', 'Khởi động'));
  t.local('deploy', { title: same('podman pull; podman run'), detail: L('Podman unpacks the image as deploy. Every owner in it needs a number of its own on this host.', 'Podman giải nén image với tư cách deploy. Mỗi chủ sở hữu trong đó cần một con số riêng trên máy này.'), state: [terminal('subuid', 'deploy', 'cat /etc/subuid', [setup.subCount ? `deploy:${SUB_START}:${setup.subCount}` : '(empty)'])] });
  if (toHost(map, HIGHEST_UID) === undefined) {
    t.local('photos', { status: 'error', title: L(`uid ${HIGHEST_UID} has no number on the host`, `uid ${HIGHEST_UID} không có số nào trên máy`), detail: setup.subCount ? L('The range is shorter than the image needs. Most images contain a file of the user nobody.', 'Dải ID ngắn hơn mức image cần. Phần lớn image có file thuộc user nobody.') : L('Without subordinate IDs the only mapped user is deploy itself.', 'Không có ID phụ thì user duy nhất được ánh xạ là chính deploy.') });
    return fail('no-ids', L('The image cannot be unpacked.', 'Không giải nén được image.'));
  }
  const inside = insideUid(setup);
  const host = toHost(map, inside) ?? -1;
  t.hop('deploy', 'photos', { title: L(`The process has uid ${inside} inside, ${host} outside`, `Tiến trình có uid ${inside} bên trong, ${host} bên ngoài`), detail: setup.userns === 'keep' ? L('keep-id runs the process with the uid of deploy and overrides USER in the image.', 'keep-id chạy tiến trình với uid của deploy và ghi đè USER trong image.') : L('As the image demands.', 'Đúng như image yêu cầu.'), state: [terminal('uid-map', 'photos', 'cat /proc/self/uid_map', uidMapText(map))] });
  const key: Owned = { uid: toHost(map, APP_UID) ?? -1, mode: 0o400 };
  if (!allowed(key, host, 'read', map)) {
    t.local('photos', { status: 'error', title: same('open("/app/signing.key") = EACCES'), detail: L(`The key in the image belongs to ${APP_UID} and has the mode ${modeText(key.mode)}. The process is somebody else now.`, `Khoá trong image thuộc về ${APP_UID} và có mode ${modeText(key.mode)}. Tiến trình giờ là người khác.`) });
    return fail('wrong-user', L('The service stops at start-up: it cannot read its own key.', 'Service dừng ngay lúc khởi động: nó không đọc được khoá của chính mình.'));
  }
  facts.started = true;

  t.phase(L('A customer uploads a photo', 'Khách tải ảnh lên'));
  const reachable = setup.port !== 'low';
  facts.serves = reachable;
  if (reachable) t.hop('customer', 'photos', { status: 'success', title: L('Port 80 answers', 'Cổng 80 trả lời'), detail: setup.port === 'proxy' ? L('nginx on the host has port 80 and forwards to 127.0.0.1:8080.', 'nginx trên máy giữ cổng 80 và chuyển tiếp tới 127.0.0.1:8080.') : L('deploy may open the port itself.', 'deploy được phép tự mở cổng này.') });
  else t.local('photos', { status: 'error', title: L('Port 80: permission denied', 'Cổng 80: permission denied'), detail: L('Ports below 1024 are closed to ordinary users. In reality the container would not start at all; here it goes on, so that you see the rest.', 'Các cổng dưới 1024 không dành cho user thường. Thực tế container sẽ không khởi động được; ở đây nó chạy tiếp để bạn thấy phần còn lại.') });
  if (setup.port === 'sysctl-0') t.local('deploy', { status: 'error', title: L('Every user may now open every port', 'Giờ user nào cũng mở được mọi cổng'), detail: L('If sshd ever stops for a moment, any user can take port 22 and collect passwords.', 'Chỉ cần sshd dừng một thoáng, bất kỳ user nào cũng chiếm được cổng 22 và thu thập mật khẩu.') });
  const directory = directoryOf(setup);
  const canSave = allowed(directory, host, 'write', map);
  facts.saved = canSave;
  const photo: Owned = { uid: host, mode: PHOTO_MODE };
  t.hop('photos', 'dir', {
    status: canSave ? 'success' : 'error',
    title: canSave ? L('The photo is saved', 'Ảnh được lưu') : same('open("/data/4471.jpg", O_CREAT) = EACCES'),
    detail: canSave ? L(`Mode 0640, owner ${host} on the disk.`, `Mode 0640, trên đĩa chủ sở hữu là ${host}.`) : L(`The directory belongs to ${directory.uid}, the process is ${host}.`, `Thư mục thuộc về ${directory.uid}, còn tiến trình là ${host}.`),
    state: [terminal('ls', 'dir', 'ls -lna ~/photos', [lsLine('.', directory, 4096, 'Dec 24 10:02', undefined, true), ...(canSave ? [lsLine('4471.jpg', photo, 812_044, 'Dec 24 10:02')] : [])])],
  });
  const openToAll = allowed(directory, 1001, 'write');
  facts.private = !openToAll;
  if (openToAll) t.local('dir', { status: 'error', title: L('Any user of the host may delete the photos', 'User nào trên máy cũng xoá được ảnh'), detail: L('Mode 0777 lets everybody create and remove files in this directory.', 'Mode 0777 cho phép mọi người tạo và xoá file trong thư mục này.') });

  t.phase(L('Night', 'Ban đêm'));
  const canBackup = canSave && allowed(directory, DEPLOY, 'read') && allowed(photo, DEPLOY, 'read');
  facts.backup = canBackup;
  t.hop('deploy', 'dir', { status: canBackup ? 'success' : 'error', title: canBackup ? L('The backup job reads the photos', 'Job backup đọc được ảnh') : L('The backup job gets nothing', 'Job backup không lấy được gì'), detail: canBackup ? L('It runs as deploy, and the files belong to deploy.', 'Nó chạy bằng deploy, và các file thuộc về deploy.') : L('It runs as deploy, on the host, without a namespace. For it the owner is a stranger.', 'Nó chạy bằng deploy, ngay trên máy, không có namespace. Với nó, chủ sở hữu là người lạ.') });
  facts.survives = setup.linger;
  t.local('photos', { status: setup.linger ? 'success' : 'error', title: L('deploy logs out', 'deploy đăng xuất'), detail: setup.linger ? L('The user manager stays, and with it the container.', 'User manager vẫn ở lại, và container cũng vậy.') : L('systemd stops the user manager of deploy, and the container ends.', 'systemd dừng user manager của deploy, và container kết thúc.') });
  const ok = Object.values(facts).every(Boolean);
  return t.build({ ok, code: ok ? 'running' : 'incomplete', summary: ok ? L('The service runs without root, and everybody gets what they should.', 'Service chạy không cần root, và ai cũng nhận đúng phần của mình.') : L('The container runs, but not everything around it works.', 'Container chạy, nhưng không phải mọi thứ quanh nó đều ổn.') }, facts);
}

function evaluate(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  return [
    { id: 'saves', label: L('The service starts and saves photos', 'Service khởi động và lưu được ảnh'), passed: facts.started === true && facts.saved === true },
    { id: 'backup', label: L('The backup job of deploy reads them, without sudo', 'Job backup của deploy đọc được ảnh mà không cần sudo'), passed: facts.backup === true },
    { id: 'serves', label: L('Customers reach port 80', 'Khách vào được cổng 80'), passed: facts.serves === true },
    { id: 'private', label: L('Other users of the host can neither change the photos nor take over the port of sshd', 'Các user khác trên máy không sửa được ảnh, cũng không chiếm được cổng của sshd'), passed: facts.started === true && facts.private === true && facts.reserved === true },
    { id: 'survives', label: L('The container is still there after deploy has logged out', 'Container vẫn còn sau khi deploy đăng xuất'), passed: facts.survives === true },
  ];
}

export const rootlessLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Run the `photos` container as the ordinary user `deploy`, with working uploads, backups and port 80.', 'Chạy container `photos` bằng user thường `deploy`, sao cho tải ảnh lên, backup và cổng 80 đều hoạt động.'),
  brief: L(
    'The image runs as uid 999 (`USER 999`) and contains a signing key that only 999 may read. Photos go to `~/photos`, mounted at `/data`, with the mode 0640. At night a backup job runs on the host as `deploy` (uid 1000). The host has other users too. Read the numbers in the panels: on the disk only the host\'s numbers count.',
    'Image chạy với uid 999 (`USER 999`) và chứa một khoá ký mà chỉ 999 được đọc. Ảnh được lưu vào `~/photos`, mount tại `/data`, với mode 0640. Ban đêm một job backup chạy trên máy bằng `deploy` (uid 1000). Máy còn có những user khác. Hãy đọc các con số trong bảng: trên đĩa chỉ có con số của máy là đáng kể.',
  ),
  params: [
    { id: 'subuid', kind: 'select', label: L('/etc/subuid and /etc/subgid', '/etc/subuid và /etc/subgid'), options: [{ value: '0', label: L('No line for deploy', 'Không có dòng nào cho deploy') }, { value: '1000', label: same('deploy:100000:1000') }, { value: '65536', label: same('deploy:100000:65536') }], default: '0' },
    { id: 'userns', kind: 'select', label: same('--userns'), options: [{ value: 'default', label: L('Not set', 'Không đặt') }, { value: 'keep', label: same('keep-id') }, { value: 'keep-999', label: same('keep-id:uid=999,gid=999') }], default: 'default' },
    { id: 'directory', kind: 'select', label: L('The directory ~/photos', 'Thư mục ~/photos'), options: [{ value: 'plain', label: L('Belongs to deploy, 0750', 'Thuộc về deploy, 0750') }, { value: 'chown', label: same('podman unshare chown 999:999 ~/photos') }, { value: 'open', label: same('chmod 0777 ~/photos') }], default: 'plain' },
    {
      id: 'port',
      kind: 'select',
      label: L('Port 80', 'Cổng 80'),
      options: [
        { value: 'low', label: same('-p 80:8080') },
        { value: 'sysctl-0', label: same('-p 80:8080, ip_unprivileged_port_start=0') },
        { value: 'sysctl-80', label: same('-p 80:8080, ip_unprivileged_port_start=80') },
        { value: 'proxy', label: L('-p 127.0.0.1:8080:8080 behind the nginx of the host', '-p 127.0.0.1:8080:8080 phía sau nginx của máy') },
      ],
      default: 'low',
    },
    { id: 'linger', kind: 'toggle', label: same('loginctl enable-linger deploy'), default: false },
  ],
  simulate,
  evaluate,
};
