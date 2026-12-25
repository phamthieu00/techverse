import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { allowed, DEPLOY, lsLine, rootlessMap, SUB_START, toHost, uidMapText, type MapLine, type Owned } from './rootless';

/**
 * Challenge: after the move to rootless Podman the uploads belong to 100998
 * and the backup cannot read them. A cure must work for the old files, for
 * the files of tomorrow and for the application.
 */

const APP_UID = 999;
const ROOTLESS = rootlessMap(65_536);
const KEEP_999 = rootlessMap(65_536, APP_UID);
const UPLOAD_MODE = 0o600;
const SUB_OWNER = toHost(ROOTLESS, APP_UID) ?? -1;

interface Setup {
  map: MapLine[];
  /** The uid of the application in the container. */
  user: number;
  directory: Owned;
  /** The files written since the move. */
  existing: Owned;
}

const BROKEN: Setup = { map: ROOTLESS, user: APP_UID, directory: { uid: SUB_OWNER, mode: 0o755 }, existing: { uid: SUB_OWNER, mode: UPLOAD_MODE } };

const NODES: TraceNode[] = [
  { id: 'app', kind: 'service', label: same('orders-app'), caption: 'rootless Podman, USER 999', position: { x: 0, y: 60 } },
  { id: 'uploads', kind: 'storage', label: same('/srv/uploads'), caption: L('bind mount', 'bind mount'), position: { x: 320, y: 160 } },
  { id: 'backup', kind: 'process', label: L('Backup job', 'Job backup'), caption: 'deploy, uid 1000', position: { x: 640, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-uploads', a: 'app', b: 'uploads', label: '-v /srv/uploads:/data' },
  { id: 'backup-uploads', a: 'backup', b: 'uploads', label: 'tar' },
];

function resolve(setup: Setup) {
  const host = toHost(setup.map, setup.user) ?? -1;
  const fresh: Owned = { uid: host, mode: UPLOAD_MODE };
  const writes = allowed(setup.directory, host, 'write', setup.map);
  return {
    host,
    fresh,
    readsOld: allowed(setup.existing, host, 'read', setup.map),
    writes,
    backsUpOld: allowed(setup.directory, DEPLOY, 'read') && allowed(setup.existing, DEPLOY, 'read'),
    backsUpNew: writes && allowed(setup.directory, DEPLOY, 'read') && allowed(fresh, DEPLOY, 'read'),
    leaked: allowed(setup.existing, 1001, 'read'),
  };
}

function uploadsTrace(setup: Setup, id: string, applied?: LocalizedText): Trace {
  const result = resolve(setup);
  const t = traceBuilder({ id, title: L('A night with the backup job', 'Một đêm với job backup'), nodes: NODES, links: LINKS, lanes: ['app', 'uploads', 'backup'] });
  if (applied) {
    t.phase(L('The change', 'Thay đổi'));
    t.local('uploads', { title: applied, detail: L('Done in the evening, once.', 'Làm một lần, vào buổi tối.') });
  }
  t.phase(L('The application', 'Ứng dụng'));
  t.hop('app', 'uploads', { status: result.readsOld ? 'success' : 'error', title: result.readsOld ? L('Reads an upload of last week', 'Đọc một file tải lên tuần trước') : same('open("/data/88123.pdf") = EACCES'), detail: L(`uid ${setup.user} inside is ${result.host} on the host. The file belongs to ${setup.existing.uid}.`, `uid ${setup.user} bên trong là ${result.host} trên máy. File thuộc về ${setup.existing.uid}.`) });
  t.hop('app', 'uploads', { status: result.writes ? 'success' : 'error', title: result.writes ? L('Saves a new upload', 'Lưu một file tải lên mới') : same('open("/data/88470.pdf", O_CREAT) = EACCES'), detail: result.writes ? L(`Mode 0600, owner ${result.host} on the disk.`, `Mode 0600, trên đĩa chủ sở hữu là ${result.host}.`) : L(`The directory belongs to ${setup.directory.uid}, and the application is ${result.host}. Customers see an error.`, `Thư mục thuộc về ${setup.directory.uid}, còn ứng dụng là ${result.host}. Khách hàng thấy lỗi.`) });
  t.phase(L('02:00, the backup', '02:00, chạy backup'));
  t.hop('backup', 'uploads', { status: result.backsUpOld ? 'success' : 'error', title: result.backsUpOld ? L('The files from before the change', 'Các file có từ trước thay đổi') : L('The old files: Permission denied', 'Các file cũ: Permission denied'), detail: L(`Owner ${setup.existing.uid}; the job is ${DEPLOY}.`, `Chủ sở hữu ${setup.existing.uid}; job là ${DEPLOY}.`) });
  t.hop('backup', 'uploads', { status: result.backsUpNew ? 'success' : 'error', title: result.backsUpNew ? L('The files of today', 'Các file của hôm nay') : L('The files of today are missing', 'Thiếu các file của hôm nay'), detail: L('New files get the mode 0600 from the application, whatever was changed by hand before.', 'File mới nhận mode 0600 từ ứng dụng, bất kể trước đó đã sửa tay những gì.') });
  if (result.leaked) t.local('uploads', { status: 'error', title: L('Every user of the host may read the uploads', 'User nào trên máy cũng đọc được các file tải lên'), detail: L('They contain invoices and identity cards.', 'Trong đó có hoá đơn và ảnh căn cước.') });
  const works = result.readsOld && result.writes;
  const saved = result.backsUpOld && result.backsUpNew;
  const ok = works && saved && !result.leaked;
  return t.build(
    {
      ok,
      code: ok ? 'backed-up' : !works ? 'app-broken' : result.leaked ? 'leaked' : 'no-backup',
      summary: ok ? L('The application works, and the backup contains old and new uploads.', 'Ứng dụng hoạt động, và bản backup có cả file cũ lẫn file mới.') : !works ? L('The application no longer gets at its files.', 'Ứng dụng không còn truy cập được file của mình.') : L('The backup is incomplete.', 'Bản backup không đầy đủ.'),
    },
    { readsOld: result.readsOld, writes: result.writes, backsUpOld: result.backsUpOld, backsUpNew: result.backsUpNew, leaked: result.leaked },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------------------

const NAMES: [name: string, bytes: number, date: string][] = [['88123.pdf', 184_220, 'Dec 18 11:20'], ['88469.jpg', 904_113, 'Dec 24 17:55']];
const listing = (map?: MapLine[]) => [lsLine('.', BROKEN.directory, 4096, 'Dec 24 17:55', map, true), ...NAMES.map(([name, bytes, date]) => lsLine(name, BROKEN.existing, bytes, date, map))];

const backupText = () => {
  const { backsUpOld, backsUpNew } = resolve(BROKEN);
  const failed = [...(backsUpOld ? [] : ['88123.pdf']), ...(backsUpNew ? [] : ['88469.jpg'])];
  return ['$ journalctl --user -u uploads-backup -o cat -n 4', ...failed.map((name) => `tar: ./${name}: Cannot open: Permission denied`), ...(failed.length ? ['tar: Exiting with failure status due to previous errors', 'uploads-backup.service: Main process exited, code=exited, status=2/INVALIDARGUMENT'] : ['Finished uploads-backup.service.'])].join('\n');
};
const hostText = () => ['$ id', `uid=${DEPLOY}(deploy) gid=${DEPLOY}(deploy) groups=${DEPLOY}(deploy)`, '$ ls -lna /srv/uploads', ...listing()].join('\n');
const insideText = () => ['$ podman exec orders-app sh -c "id -u; ls -lna /data"', String(BROKEN.user), ...listing(BROKEN.map)].join('\n');
const mapText = () => ['$ grep deploy /etc/subuid /etc/subgid', `/etc/subuid:deploy:${SUB_START}:65536`, `/etc/subgid:deploy:${SUB_START}:65536`, '$ podman exec orders-app cat /proc/self/uid_map', ...uidMapText(BROKEN.map)].join('\n');
const unitText = () => ['$ cat ~/.config/containers/systemd/orders-app.container', '[Container]', 'Image=registry.example/orders-app:8.4', 'Volume=/srv/uploads:/data', 'PublishPort=8080:8080', '', '[Install]', 'WantedBy=default.target', '$ podman image inspect --format "{{.Config.User}}" registry.example/orders-app:8.4', String(APP_UID)].join('\n');

// --- Fixes ---------------------------------------------------------------------------------------------

type FixId = 'chown' | 'chmod' | 'keep-only' | 'root' | 'keep-and-chown';

const DEPLOYS: Pick<Setup, 'directory' | 'existing'> = { directory: { uid: DEPLOY, mode: 0o755 }, existing: { uid: DEPLOY, mode: UPLOAD_MODE } };

const FIXES: Record<FixId, { setup: Setup; applied: LocalizedText; feedback: LocalizedText }> = {
  chown: {
    setup: { ...BROKEN, ...DEPLOYS },
    applied: same('sudo chown -R deploy:deploy /srv/uploads'),
    feedback: L('The backup is happy with the old files, and the application is down. uid 999 in the container is still 100998 on the host, and that number now owns nothing here. The owner and the map have to change together.', 'Backup đọc được các file cũ, còn ứng dụng thì ngừng hoạt động. uid 999 trong container vẫn là 100998 trên máy, và con số đó giờ không sở hữu gì ở đây. Chủ sở hữu và bảng ánh xạ phải đổi cùng nhau.'),
  },
  chmod: {
    setup: { ...BROKEN, directory: { ...BROKEN.directory, mode: 0o755 }, existing: { ...BROKEN.existing, mode: 0o644 } },
    applied: same('sudo chmod -R o+rX /srv/uploads'),
    feedback: L('Tonight the old files are saved, tomorrow the new ones are missing again: the application creates every file with the mode 0600. Besides, every user of this host can now read the invoices of your customers.', 'Đêm nay các file cũ được lưu, ngày mai các file mới lại thiếu: ứng dụng tạo file nào cũng với mode 0600. Ngoài ra, giờ user nào trên máy cũng đọc được hoá đơn của khách hàng.'),
  },
  'keep-only': {
    setup: { ...BROKEN, map: KEEP_999 },
    applied: same('UserNS=keep-id:uid=999,gid=999'),
    feedback: L('The right map, but only for the future. uid 999 in the container is now deploy, number 1000 on the host. The directory and the old files still belong to 100998, which is 998 inside, so the application cannot use them.', 'Đúng bảng ánh xạ, nhưng chỉ cho tương lai. uid 999 trong container giờ là deploy, số 1000 trên máy. Thư mục và các file cũ vẫn thuộc về 100998, tức 998 ở bên trong, nên ứng dụng không dùng được chúng.'),
  },
  root: {
    setup: { ...BROKEN, user: 0 },
    applied: same('User=0'),
    feedback: L('Tempting, because container root is deploy on the host: new files would be readable. The old ones still belong to 100998 and stay out of the backup. And a program that never needed root now runs as root with Podman’s default capabilities, such as `DAC_OVERRIDE` and `CHOWN`.', 'Hấp dẫn, vì root trong container chính là deploy trên máy: file mới sẽ đọc được. Nhưng các file cũ vẫn thuộc về 100998 và vẫn nằm ngoài bản backup. Thêm nữa, một chương trình chưa từng cần root giờ chạy bằng root với các capability mặc định của Podman, như `DAC_OVERRIDE` và `CHOWN`.'),
  },
  'keep-and-chown': {
    setup: { ...BROKEN, ...DEPLOYS, map: KEEP_999 },
    applied: same('podman unshare chown -R 0:0 /srv/uploads; UserNS=keep-id:uid=999,gid=999'),
    feedback: L('Both halves fit. In the namespace of `podman unshare`, 0 is deploy, so the files change hands without sudo. With the new map, uid 999 in the container is deploy as well. From now on the application and the backup work with the same owner.', 'Hai nửa khớp nhau. Trong namespace của `podman unshare`, 0 chính là deploy, nên file đổi chủ mà không cần sudo. Với bảng ánh xạ mới, uid 999 trong container cũng là deploy. Từ nay ứng dụng và backup cùng làm việc với một chủ sở hữu.'),
  },
};
const isFix = (id: string): id is FixId => Object.hasOwn(FIXES, id);

export const strangeOwner: ChallengeDefinition = {
  brief: L(
    'A week ago `orders-app` moved from Docker with root to rootless Podman, under the user `deploy`. Customers noticed nothing. Today somebody needed a file from the backup and found that no upload has been saved since the move. The backup job runs on the host as `deploy` too, and `ls` shows a user nobody has ever created: 100998.',
    'Một tuần trước, `orders-app` chuyển từ Docker chạy bằng root sang Podman rootless, dưới user `deploy`. Khách hàng không nhận thấy gì. Hôm nay có người cần một file trong backup và phát hiện không file tải lên nào được lưu từ lúc chuyển. Job backup cũng chạy trên máy bằng `deploy`, và `ls` cho thấy một user chưa ai từng tạo: 100998.',
  ),
  objective: L('Tonight\'s backup, and every one after it, contains all uploads. The application keeps reading and writing, the files stay private, and the job does not get root.', 'Bản backup đêm nay và mọi đêm sau đều chứa đủ các file tải lên. Ứng dụng vẫn đọc và ghi được, các file vẫn riêng tư, và job không được cấp quyền root.'),
  symptom: () => uploadsTrace(BROKEN, 'linux-strange-owner'),
  diagnostics: [
    { id: 'backup', label: L('The log of the backup job', 'Log của job backup'), command: 'journalctl --user -u uploads-backup', run: backupText },
    { id: 'host', label: L('The files, seen from the host', 'Các file, nhìn từ máy'), command: 'id; ls -lna /srv/uploads', run: hostText },
    { id: 'inside', label: L('The files, seen from the container', 'Các file, nhìn từ container'), command: 'podman exec orders-app ls -lna /data', run: insideText },
    { id: 'map', label: L('The ID map', 'Bảng ánh xạ ID'), command: 'cat /etc/subuid /proc/self/uid_map', run: mapText },
    { id: 'unit', label: L('How the container is started', 'Container được khởi động thế nào'), command: 'cat orders-app.container', run: unitText },
  ],
  fixes: [
    { id: 'chown', label: L('`sudo chown -R deploy:deploy /srv/uploads`', '`sudo chown -R deploy:deploy /srv/uploads`') },
    { id: 'keep-only', label: L('Add `UserNS=keep-id:uid=999,gid=999` to the unit and restart', 'Thêm `UserNS=keep-id:uid=999,gid=999` vào unit rồi restart') },
    { id: 'chmod', label: L('`sudo chmod -R o+rX /srv/uploads`', '`sudo chmod -R o+rX /srv/uploads`') },
    { id: 'keep-and-chown', label: L('Stop the container, `podman unshare chown -R 0:0 /srv/uploads`, add `UserNS=keep-id:uid=999,gid=999`, start', 'Dừng container, `podman unshare chown -R 0:0 /srv/uploads`, thêm `UserNS=keep-id:uid=999,gid=999`, khởi động lại') },
    { id: 'root', label: L('Add `User=0` to the unit and restart', 'Thêm `User=0` vào unit rồi restart') },
  ],
  attempt(fixId) {
    if (!isFix(fixId)) return { solved: false, trace: uploadsTrace(BROKEN, 'linux-strange-owner'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const fix = FIXES[fixId];
    const trace = uploadsTrace(fix.setup, `linux-strange-owner-${fixId}`, fix.applied);
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('The same files belong to 999 in the container and to 100998 on the host. Work it out with the second line of the map: 100000 + 999 - 1.', 'Cùng những file đó thuộc về 999 trong container và 100998 trên máy. Hãy tính bằng dòng thứ hai của bảng ánh xạ: 100000 + 999 - 1.'),
    L('Somebody has to give way: either the files belong to a number that both sides are, or one side cannot read them. Which number could the application and the job share?', 'Phải có một bên nhường: hoặc file thuộc về một con số mà cả hai bên cùng là, hoặc một bên không đọc được. Ứng dụng và job có thể dùng chung con số nào?'),
    L('Changing the map moves the application to another owner. What happens to the files it already has?', 'Đổi bảng ánh xạ là chuyển ứng dụng sang một chủ sở hữu khác. Vậy những file nó đã có thì sao?'),
  ],
  solution: L(
    'Under Docker with root, uid 999 in the container was 999 on the host, and the old job ran as root. Rootless Podman maps 0 to `deploy` and 1 to 100000, so 999 becomes 100998. The job is an ordinary user and may not read the files of that number. `keep-id:uid=999,gid=999` maps `deploy` to 999 instead, and one `podman unshare chown` hands over the existing files. Alternatives: leave everything as it is and run the job as `podman unshare tar …`, where it is root in the namespace, or let a second container do the backup. And test the restore: the job had been failing for a week, and nobody was told.',
    'Với Docker chạy bằng root, uid 999 trong container cũng là 999 trên máy, và job cũ chạy bằng root. Podman rootless ánh xạ 0 thành `deploy` và 1 thành 100000, nên 999 trở thành 100998. Job là user thường nên không được đọc file của con số đó. `keep-id:uid=999,gid=999` thay vào đó ánh xạ `deploy` thành 999, và một lần `podman unshare chown` bàn giao các file đã có. Cách khác: để nguyên mọi thứ và chạy job bằng `podman unshare tar …`, ở đó nó là root trong namespace, hoặc để một container thứ hai làm backup. Và hãy thử khôi phục: job đã lỗi suốt một tuần mà không ai được báo.',
  ),
};
