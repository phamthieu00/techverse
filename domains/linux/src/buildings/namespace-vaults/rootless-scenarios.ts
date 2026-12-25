import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { DEPLOY, layer, lsLine, merged, OVERFLOW, remove, rootlessMap, stored, toHost, uidMapText, visible, write, type Layer } from './rootless';

/**
 * Layers that never forget, one file with three owners, and the short list
 * of things a rootless container is refused.
 */

const MODEL = '/opt/model.bin';
const DB = '/var/lib/app.db';

export function layersScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'process', kind: 'process', label: L('Process in the container', 'Tiến trình trong container'), position: { x: 0, y: 160 } },
    { id: 'merged', kind: 'service', label: same('merged'), caption: L('what the process sees as /', 'thứ tiến trình thấy là /'), position: { x: 280, y: 160 } },
    { id: 'upper', kind: 'storage', label: same('upperdir'), caption: L('this container only', 'chỉ của container này'), position: { x: 580, y: 60 } },
    { id: 'lower', kind: 'storage', label: same('lowerdir'), caption: L('image layers, read-only', 'các layer của image, chỉ đọc'), position: { x: 580, y: 260 } },
  ];
  const links: TraceLink[] = [
    { id: 'process-merged', a: 'process', b: 'merged', label: 'open()' },
    { id: 'merged-upper', a: 'merged', b: 'upper' },
    { id: 'merged-lower', a: 'merged', b: 'lower' },
    { id: 'lower-upper', a: 'lower', b: 'upper', label: 'copy-up' },
  ];
  const t = traceBuilder({ id: 'linux-overlay-copy-up', title: L('Layers do not forget', 'Layer không biết quên'), nodes, links, lanes: ['process', 'merged', 'upper', 'lower'] });
  const image: Layer[] = [layer('FROM debian:slim', { '/usr': 74 }), layer('COPY model.bin /opt/', { [MODEL]: 900 }), layer(`RUN rm ${MODEL}`, {}, [MODEL]), layer('COPY app.db /var/lib/', { [DB]: 400 })];
  let upper = layer('container');
  const panel = (): StatePanel => {
    const all = [...image, upper];
    return { id: 'layers', nodeId: 'merged', title: L('Layers, top first', 'Các layer, trên cùng trước'), columns: [same('layer'), L('MiB on disk', 'MiB trên đĩa'), L('contents', 'nội dung')], rows: [...all].reverse().map((current) => [current.name, String(Object.values(current.files).reduce((a, b) => a + b, 0)), [...Object.keys(current.files), ...current.whiteouts.map((path) => `whiteout ${path}`)].join(', ') || '-']) };
  };
  t.phase(L('The image', 'Image'));
  t.local('lower', { title: L(`${stored(image)} MiB stored, ${visible(image)} MiB visible`, `Lưu ${stored(image)} MiB, nhìn thấy ${visible(image)} MiB`), detail: L('Line 3 of the Dockerfile deletes the model. The layer below is finished and shared, so the delete can only add a marker, a whiteout. Everybody who pulls the image still downloads 900 MiB, and can take the file out again.', 'Dòng 3 của Dockerfile xoá file model. Layer bên dưới đã hoàn tất và được dùng chung, nên lệnh xoá chỉ thêm được một dấu che, gọi là whiteout. Ai kéo image về vẫn tải đủ 900 MiB, và vẫn lấy lại được file đó.'), state: [panel()] });
  t.hop('process', 'merged', { status: 'info', title: same(`ls ${MODEL}`), detail: L('No such file or directory. The kernel looks from the top down, meets the whiteout and stops.', 'No such file or directory. Kernel tìm từ trên xuống, gặp whiteout thì dừng.') });
  t.phase(L('Read and write', 'Đọc và ghi'));
  t.hop('process', 'merged', { title: L('Read app.db', 'Đọc app.db'), detail: L('Nothing is copied. Ten containers that read the same layer share it, on disk and in the page cache.', 'Không có gì được sao chép. Mười container đọc cùng một layer thì dùng chung nó, cả trên đĩa lẫn trong page cache.') });
  t.hop('merged', 'lower', { status: 'success', title: L('Found in the image', 'Tìm thấy trong image'), detail: L('The upper layer has no such file, so the lookup continues below.', 'Layer trên cùng không có file này, nên việc tìm tiếp tục xuống dưới.') });
  const change = write(image, upper, DB);
  upper = change.upper;
  t.hop('process', 'merged', { title: L('Change one byte in app.db', 'Đổi một byte trong app.db'), detail: L('Lower layers are read-only. The file has to move up before it can change.', 'Các layer dưới chỉ đọc. File phải được đưa lên trên rồi mới sửa được.') });
  t.hop('lower', 'upper', { status: 'error', duration: change.copied, title: L(`Copy-up: ${change.copied} MiB for one byte`, `Copy-up: ${change.copied} MiB cho một byte`), detail: L('overlayfs copies whole files. The first write waits for it. On file systems with reflink, such as XFS, the copy can share its blocks and is quick. chown and chmod trigger it too, which is why `chown -R` at start-up is so slow. (With `metacopy=on` only the metadata would move.)', 'overlayfs sao chép cả file. Lần ghi đầu tiên phải chờ việc này. Trên filesystem có reflink như XFS, bản sao có thể dùng chung block nên rất nhanh. chown và chmod cũng gây ra copy-up, vì thế `chown -R` lúc khởi động mới chậm đến vậy. (Với `metacopy=on` thì chỉ metadata được đưa lên.)'), state: [panel()] });
  t.phase(L('Delete to save space', 'Xoá để lấy lại chỗ'));
  const before = stored([...image, upper]);
  upper = remove(image, upper, DB);
  const after = stored([...image, upper]);
  t.hop('process', 'merged', { title: same(`rm ${DB}`), detail: L('Two things happen: the copy in the upper layer goes away, and a whiteout hides the original.', 'Có hai việc xảy ra: bản sao ở layer trên biến mất, và một whiteout che bản gốc đi.') });
  t.hop('merged', 'upper', { status: 'info', title: L(`${before} MiB before, ${after} MiB after`, `Trước ${before} MiB, sau ${after} MiB`), detail: L('The container gets back what it had copied itself, and not one byte of the image.', 'Container lấy lại được phần chính nó đã sao chép, còn của image thì không được byte nào.'), state: [panel()] });
  const lost = visible(image) - visible([...image, upper]);
  t.local('merged', { status: 'error', title: L('And with the container, everything in upperdir goes', 'Và container mất thì mọi thứ trong upperdir mất theo'), detail: L('Data that changes belongs in a volume or a bind mount. Those bypass the overlay: no copy-up, no loss.', 'Dữ liệu hay thay đổi phải nằm trong volume hoặc bind mount. Chúng không đi qua overlay: không copy-up, không mất mát.') });
  return t.build({ ok: false, code: 'nothing-freed', summary: L(`The process sees ${lost} MiB less, but the image still takes ${stored(image)} MiB.`, `Tiến trình thấy bớt ${lost} MiB, nhưng image vẫn chiếm ${stored(image)} MiB.`) }, { copied: change.copied, imageMiB: stored(image), modelVisible: merged(image)[MODEL] !== undefined });
}

// --- One directory, three numbers -----------------------------------------------------------------------------

const DATE = 'Dec 24 09:12';

export function ownersScenario(): Trace {
  const map = rootlessMap(65_536);
  const nodes: TraceNode[] = [
    { id: 'root', kind: 'process', label: L('Process as uid 0', 'Tiến trình với uid 0'), caption: L('in the container', 'trong container'), position: { x: 0, y: 40 } },
    { id: 'www', kind: 'process', label: L('Process as uid 33', 'Tiến trình với uid 33'), caption: 'www-data', position: { x: 0, y: 260 } },
    { id: 'map', kind: 'nat', label: L('User namespace', 'User namespace'), caption: 'uid_map', position: { x: 300, y: 150 } },
    { id: 'dir', kind: 'storage', label: same('/home/deploy/site'), caption: L('bind mount', 'bind mount'), position: { x: 600, y: 150 } },
  ];
  const links: TraceLink[] = [
    { id: 'root-map', a: 'root', b: 'map' },
    { id: 'www-map', a: 'www', b: 'map' },
    { id: 'map-dir', a: 'map', b: 'dir', label: L('numbers on disk', 'con số trên đĩa') },
  ];
  const t = traceBuilder({ id: 'linux-subuid-owners', title: L('Whose file is it?', 'File này của ai?'), nodes, links, lanes: ['root', 'www', 'map', 'dir'] });
  const files: { name: string; uid: number; mode: number }[] = [{ name: 'notes.txt', uid: 1001, mode: 0o644 }];
  const both = (): StatePanel[] => [
    terminal('host', 'dir', 'ls -ln /home/deploy/site', files.map((file) => lsLine(file.name, file, 512, DATE)), L('On the host', 'Trên máy')),
    terminal('inside', 'map', 'ls -ln /site', files.map((file) => lsLine(file.name, file, 512, DATE, map)), L('In the container', 'Trong container')),
  ];
  const create = (from: 'root' | 'www', uid: number, name: string, detail: LocalizedText) => {
    const outside = toHost(map, uid) ?? OVERFLOW;
    t.hop(from, 'map', { title: same(`touch /site/${name}`), detail: L(`The kernel looks for ${uid} in the first column of the map.`, `Kernel tìm ${uid} trong cột đầu của bảng ánh xạ.`) });
    files.push({ name, uid: outside, mode: 0o644 });
    t.hop('map', 'dir', { status: 'success', title: L(`uid ${uid} becomes ${outside}`, `uid ${uid} thành ${outside}`), detail, state: both() });
  };
  t.phase(L('The map', 'Bảng ánh xạ'));
  t.local('map', { title: same('podman run -v ~/site:/site …'), detail: L('deploy has uid 1000 and the line `deploy:100000:65536` in /etc/subuid. Podman makes one user namespace out of both: 0 inside is deploy, 1 inside is the first subordinate ID.', 'deploy có uid 1000 và dòng `deploy:100000:65536` trong /etc/subuid. Podman ghép cả hai thành một user namespace: 0 bên trong là deploy, 1 bên trong là ID phụ đầu tiên.'), state: [terminal('uid-map', 'map', 'cat /proc/self/uid_map', uidMapText(map))] });
  t.phase(L('Two processes create files', 'Hai tiến trình tạo file'));
  create('root', 0, 'index.html', L('Root in the container is an ordinary user outside. deploy owns the file and can edit it with any editor.', 'Root trong container chỉ là user thường ở bên ngoài. deploy sở hữu file và sửa được bằng mọi trình soạn thảo.'));
  create('www', 33, 'cache.json', L('100000 + 33 - 1, because the subordinate range begins at 1 and not at 0. No account has this number, so ls prints it as it is.', '100000 + 33 - 1, vì dải ID phụ bắt đầu từ 1 chứ không phải từ 0. Không tài khoản nào có số này, nên ls in nguyên con số.'));
  t.phase(L('A file from somebody else', 'Một file của người khác'));
  t.hop('dir', 'map', { status: 'info', title: L(`uid 1001 becomes ${OVERFLOW}`, `uid 1001 thành ${OVERFLOW}`), detail: L('A colleague put notes.txt here. Her number is not in the map. The container sees nobody, and even its root cannot change the file: its power ends where the map ends.', 'Một đồng nghiệp đã đặt notes.txt ở đây. Số của cô ấy không có trong bảng ánh xạ. Container thấy nobody, và ngay cả root của nó cũng không sửa được file: quyền lực của nó dừng ở nơi bảng ánh xạ kết thúc.'), state: both() });
  t.local('dir', { status: 'success', title: same('podman unshare ls -ln ~/site'), detail: L('Enters the same namespace without a container. The way to look at such files, and to change them, without sudo.', 'Bước vào chính namespace đó mà không cần container. Đây là cách xem và sửa những file như vậy mà không cần sudo.') });
  return t.build({ ok: true, code: 'mapped', summary: L('The disk stores host numbers. Every container translates them with its own map.', 'Đĩa lưu con số của máy. Mỗi container dịch chúng bằng bảng ánh xạ của riêng nó.') }, { root: toHost(map, 0) ?? -1, www: toHost(map, 33) ?? -1, deploy: DEPLOY });
}

// --- What is refused --------------------------------------------------------------------------------------------

export function refusedScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'podman', kind: 'process', label: L('Rootless Podman', 'Podman rootless'), caption: 'deploy, uid 1000', position: { x: 0, y: 150 } },
    { id: 'kernel', kind: 'service', label: same('Kernel'), position: { x: 320, y: 60 } },
    { id: 'systemd', kind: 'service', label: same('systemd'), caption: 'user@1000.service', position: { x: 320, y: 260 } },
  ];
  const links: TraceLink[] = [
    { id: 'podman-kernel', a: 'podman', b: 'kernel', label: 'syscall' },
    { id: 'podman-systemd', a: 'podman', b: 'systemd', label: 'D-Bus' },
  ];
  const t = traceBuilder({ id: 'linux-rootless-refused', title: L('What a rootless container is refused', 'Container rootless bị từ chối những gì'), nodes, links, lanes: ['podman', 'kernel', 'systemd'] });
  /** The controllers systemd hands to user sessions by default, since version 252. */
  const delegated = ['cpu', 'memory', 'pids'];
  let refused = 0;
  const refuse = (to: 'kernel' | 'systemd', phase: LocalizedText, title: string, detail: LocalizedText, remedy: LocalizedText, why: LocalizedText, state?: StatePanel[]) => {
    refused += 1;
    t.phase(phase);
    t.hop('podman', to, { status: 'error', title: same(title), detail, ...(state ? { state } : {}) });
    t.local(to, { status: 'success', title: remedy, detail: why });
  };
  refuse('kernel', L('Low ports', 'Cổng thấp'), 'podman run -p 80:8080 …', L('Permission denied. The port is opened on the host by a process of deploy, and ports below `net.ipv4.ip_unprivileged_port_start` (1024) need CAP_NET_BIND_SERVICE in the namespace of the host.', 'Permission denied. Cổng được mở trên máy bởi một tiến trình của deploy, và các cổng dưới `net.ipv4.ip_unprivileged_port_start` (1024) cần CAP_NET_BIND_SERVICE trong namespace của máy.'), L('A proxy in front, or a lower limit', 'Một proxy phía trước, hoặc hạ giới hạn'), L('Publish 8080 and let the web server of the host forward to it. Or set the sysctl to 80. It then applies to every user on the host, so do not set it to 0.', 'Publish 8080 và để web server của máy chuyển tiếp vào. Hoặc đặt sysctl này thành 80. Khi đó nó áp dụng cho mọi user trên máy, nên đừng đặt thành 0.'));
  refuse('kernel', L('Mounts and devices', 'Mount và thiết bị'), 'mount /dev/sdb1 /mnt', L('Operation not permitted, even for root in the container and even with --privileged. A block device can only be mounted with rights over the whole machine. Allowed are bind mounts, tmpfs, proc and overlay (since Linux 5.11).', 'Operation not permitted, kể cả với root trong container và kể cả khi có --privileged. Chỉ ai có quyền trên toàn máy mới mount được block device. Những thứ được phép là bind mount, tmpfs, proc và overlay (từ Linux 5.11).'), L('Mount on the host, bind into the container', 'Mount trên máy, bind vào container'), L('An administrator mounts the disk once in /etc/fstab. The container gets the directory with -v.', 'Quản trị viên mount đĩa một lần trong /etc/fstab. Container nhận thư mục đó qua -v.'));
  refuse('systemd', L('Limits', 'Giới hạn'), 'podman run --cpuset-cpus 0-3 …', L('The controller cpuset is not available here. A user may only use the cgroup controllers that systemd has delegated to the session: cpu, memory and pids by default. Before systemd 252 cpu was missing as well, and --cpus failed in the same way.', 'Controller cpuset không có ở đây. User chỉ được dùng những cgroup controller mà systemd đã uỷ quyền cho phiên của mình: mặc định là cpu, memory và pids. Trước systemd 252, cpu cũng thiếu, và --cpus thất bại y như vậy.'), same('Delegate=cpu cpuset io memory pids'), L('In a drop-in for user@.service. Needs an administrator, once.', 'Trong một drop-in cho user@.service. Cần quản trị viên làm một lần.'), [terminal('controllers', 'systemd', 'cat …/user@1000.service/cgroup.controllers', [delegated.join(' ')])]);
  refuse('systemd', L('Logging out', 'Đăng xuất'), 'exit', L('The last session of deploy ends, systemd stops the user manager, and the container goes with it.', 'Phiên cuối cùng của deploy kết thúc, systemd dừng user manager, và container dừng theo.'), same('loginctl enable-linger deploy'), L('Starts the user manager at boot and keeps it running without a login. Together with a unit in ~/.config, the container survives a reboot too.', 'Khởi động user manager ngay khi máy boot và giữ nó chạy mà không cần ai đăng nhập. Cùng với một unit trong ~/.config, container sống sót cả qua reboot.'));
  return t.build({ ok: false, code: 'refused', summary: L(`${refused} refusals. Each has a remedy, most of them with the help of an administrator, once.`, `${refused} lần bị từ chối. Lần nào cũng có cách xử lý, phần lớn nhờ quản trị viên làm một lần.`) }, { refused });
}

export const ROOTLESS_TEXT = {
  layers: { label: L('Layers do not forget', 'Layer không biết quên'), description: L('A file deleted in an image, one byte changed in a container, and what the disk makes of it.', 'Một file bị xoá trong image, một byte bị đổi trong container, và chuyện gì xảy ra trên đĩa.') },
  owners: { label: L('Whose file is it?', 'File này của ai?'), description: L('One directory, seen from the host and from a rootless container.', 'Một thư mục, nhìn từ máy và từ một container rootless.') },
  refused: { label: L('What is refused', 'Những gì bị từ chối'), description: L('Low ports, mounts, some limits and staying alive after a logout, each with its remedy.', 'Cổng thấp, mount, một số giới hạn và việc sống sót sau khi đăng xuất, mỗi thứ kèm cách xử lý.') },
};
