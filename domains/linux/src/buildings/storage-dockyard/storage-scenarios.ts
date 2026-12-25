import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { mdstat, rebuildHours, rebuildReads, type ArrayPlan } from './raid';

export const STORAGE_TEXT = {
  rebuild: { label: L('A rebuild finds an old wound', 'Dựng lại chạm phải vết thương cũ'), description: L('RAID 5 with four disks. One dies, and the rebuild has to read all the others from end to end. It meets a sector that has been unreadable for months.', 'RAID 5 với bốn đĩa. Một đĩa chết, và việc dựng lại phải đọc toàn bộ các đĩa còn lại. Nó gặp một sector đã không đọc được từ nhiều tháng.') },
  snapshot: { label: L('A snapshot that fills up', 'Một snapshot bị đầy'), description: L('An LVM snapshot of 10 GiB before an upgrade. It protects well, until more blocks have changed than it can hold.', 'Một snapshot LVM 10 GiB trước khi nâng cấp. Nó bảo vệ tốt, cho tới khi số block thay đổi vượt sức chứa của nó.') },
  boot: { label: L('One line in fstab', 'Một dòng trong fstab'), description: L('A data disk has been removed. The same server boots twice: once with the plain line, once with nofail.', 'Một đĩa dữ liệu đã bị gỡ. Cùng một server khởi động hai lần: một lần với dòng bình thường, một lần có nofail.') },
};

// --- Rebuild -------------------------------------------------------------------------------------------

const ARRAY: ArrayPlan = { level: 5, disks: 4, terabytes: 8, spare: false, scrub: false };
const ARRAY_NODES: TraceNode[] = [
  { id: 'fs', kind: 'storage', label: L('File system', 'File system'), position: { x: 0, y: 160 } },
  { id: 'md0', kind: 'server', label: same('/dev/md0'), caption: 'RAID 5, 24 TB', position: { x: 300, y: 160 } },
  ...['sdb', 'sdc', 'sdd', 'sde'].map((name, index): TraceNode => ({ id: name, kind: 'storage', label: same(name), caption: '8 TB', position: { x: 620, y: 10 + index * 100 } })),
];
const ARRAY_LINKS: TraceLink[] = [{ id: 'fs-md0', a: 'fs', b: 'md0' }, ...['sdb', 'sdc', 'sdd', 'sde'].map((name): TraceLink => ({ id: `md0-${name}`, a: 'md0', b: name }))];

export function rebuildScenario(): Trace {
  const t = traceBuilder({ id: 'linux-raid-rebuild', title: STORAGE_TEXT.rebuild.label, nodes: ARRAY_NODES, links: ARRAY_LINKS, lanes: ['fs', 'md0', 'sdb', 'sdc', 'sdd', 'sde'] });
  t.phase(L('Healthy', 'Khoẻ mạnh'));
  t.hop('fs', 'md0', { title: L('Read a photo', 'Đọc một bức ảnh'), detail: L('Each stripe has three chunks of data and one of parity, on four different disks.', 'Mỗi stripe có ba chunk dữ liệu và một chunk parity, nằm trên bốn đĩa khác nhau.'), state: [terminal('mdstat', 'md0', 'cat /proc/mdstat', mdstat(ARRAY))] });
  t.local('sde', { status: 'info', title: L('A sector becomes unreadable', 'Một sector trở nên không đọc được'), detail: L('It belongs to a photo that nobody has opened for years. No error appears anywhere.', 'Nó thuộc về một bức ảnh nhiều năm nay không ai mở. Không lỗi nào hiện ra ở đâu cả.') });

  t.phase(L('Degraded', 'Suy giảm'));
  t.local('sdc', { status: 'error', title: L('sdc stops answering', 'sdc ngừng trả lời'), detail: L('md marks it as faulty and goes on with three disks. U_UU: the second place is empty.', 'md đánh dấu nó là hỏng và chạy tiếp với ba đĩa. U_UU: vị trí thứ hai đang trống.'), state: [terminal('mdstat', 'md0', 'cat /proc/mdstat', mdstat(ARRAY, { failed: 1 }))] });
  t.hop('md0', 'fs', { status: 'success', title: L('Reads still work', 'Đọc vẫn được'), detail: L('What was on sdc is calculated from the three others. It is slower, and from here on nothing may go wrong.', 'Phần từng nằm trên sdc được tính ra từ ba đĩa kia. Chậm hơn, và từ đây trở đi không được phép có thêm sự cố nào.') });

  t.phase(L('Rebuild', 'Dựng lại'));
  t.local('sdc', { title: same('mdadm --manage /dev/md0 --add /dev/sdc'), detail: L(`A new disk. To fill it, md has to read ${rebuildReads(ARRAY)} TB without an error, about ${Math.round(rebuildHours(ARRAY))} hours in this example.`, `Một đĩa mới. Để đổ đầy nó, md phải đọc ${rebuildReads(ARRAY)} TB không lỗi, khoảng ${Math.round(rebuildHours(ARRAY))} giờ trong ví dụ này.`) });
  t.hop('md0', 'sde', { status: 'error', title: L('Read error on sde at 73%', 'Lỗi đọc trên sde ở mức 73%'), detail: L('In a healthy array md would calculate the sector from the others and write it back. With sdc missing there is nothing to calculate from.', 'Trong một mảng khoẻ mạnh, md sẽ tính lại sector đó từ các đĩa khác rồi ghi trở lại. Thiếu sdc thì không còn gì để tính.'), state: [terminal('mdstat', 'md0', 'cat /proc/mdstat', mdstat(ARRAY, { failed: 1, percent: 73 }))] });
  t.local('md0', { status: 'error', title: L('One stripe is lost', 'Mất một stripe'), detail: L('md can note the place in its bad block list and finish the rest. The file with that stripe is damaged. Without the list, sde would be thrown out as well, and the array with it.', 'md có thể ghi vị trí này vào danh sách bad block rồi làm nốt phần còn lại. File chứa stripe đó bị hỏng. Không có danh sách này, sde cũng sẽ bị loại, và cả mảng mất theo.') });

  t.phase(L('What would have helped', 'Điều gì đã có thể giúp'));
  t.local('md0', { status: 'success', title: same('echo check > /sys/block/md0/md/sync_action'), detail: L('A scrub reads every sector while all disks are there and repairs what it cannot read. Distributions run it monthly, if you let them. A second parity, RAID 6, would have helped too.', 'Scrub đọc mọi sector khi các đĩa còn đủ và sửa những gì không đọc được. Các bản phân phối chạy nó hằng tháng, nếu bạn không tắt đi. Parity thứ hai, tức RAID 6, cũng đã có thể giúp.') });
  return t.build({ ok: false, code: 'stripe-lost', summary: L('Two small faults, months apart, and one file is gone.', 'Hai lỗi nhỏ, cách nhau nhiều tháng, và một file đã mất.') }, { read: rebuildReads(ARRAY) });
}

// --- Snapshot ------------------------------------------------------------------------------------------

const SNAPSHOT_GIB = 10;
const SNAP_NODES: TraceNode[] = [
  { id: 'db', kind: 'service', label: same('orders-db'), position: { x: 0, y: 160 } },
  { id: 'origin', kind: 'storage', label: same('vg0/data'), caption: '100 GiB', position: { x: 320, y: 60 } },
  { id: 'snap', kind: 'storage', label: same('vg0/before'), caption: L(`room for ${SNAPSHOT_GIB} GiB of changes`, `chứa được ${SNAPSHOT_GIB} GiB thay đổi`), position: { x: 640, y: 160 } },
  { id: 'admin', kind: 'user', label: L('Administrator', 'Quản trị viên'), position: { x: 320, y: 280 } },
];
const SNAP_LINKS: TraceLink[] = [
  { id: 'db-origin', a: 'db', b: 'origin', label: 'write' },
  { id: 'origin-snap', a: 'origin', b: 'snap', label: 'old blocks' },
  { id: 'admin-snap', a: 'admin', b: 'snap' },
];

function lvs(changed: number) {
  const percent = Math.min(100, (changed / SNAPSHOT_GIB) * 100);
  return ['  LV     VG  Attr       LSize   Origin Data%', `  before vg0 swi-${percent >= 100 ? 'I' : 'a'}-s---  ${SNAPSHOT_GIB}.00g data   ${percent.toFixed(2)}`, '  data   vg0 owi-aos--- 100.00g'];
}

export function snapshotScenario(): Trace {
  const t = traceBuilder({ id: 'linux-lvm-snapshot', title: STORAGE_TEXT.snapshot.label, nodes: SNAP_NODES, links: SNAP_LINKS, lanes: ['db', 'origin', 'snap', 'admin'] });
  const panel = (changed: number) => ({ state: [terminal('lvs', 'snap', 'sudo lvs vg0', lvs(changed))] });
  t.phase(L('Before the upgrade', 'Trước khi nâng cấp'));
  t.hop('admin', 'snap', { title: same('lvcreate -s -L 10G -n before vg0/data'), detail: L('Done in a moment, because nothing is copied yet. The snapshot is a promise to keep the old version of every block that changes from now on.', 'Xong ngay lập tức, vì chưa sao chép gì. Snapshot là lời hứa giữ lại phiên bản cũ của mọi block thay đổi từ giờ trở đi.'), ...panel(0) });
  t.phase(L('The upgrade', 'Nâng cấp'));
  t.hop('db', 'origin', { title: L('The migration rewrites 4 GiB', 'Migration ghi lại 4 GiB'), detail: L('Before a block is overwritten for the first time, LVM copies the old one into the snapshot. That is why writes are slower as long as it exists.', 'Trước khi một block bị ghi đè lần đầu, LVM chép bản cũ sang snapshot. Vì thế việc ghi chậm đi chừng nào nó còn tồn tại.') });
  t.hop('origin', 'snap', { status: 'success', title: L('4 GiB of old blocks', '4 GiB block cũ'), detail: L('The way back is still open: merging the snapshot would restore the volume.', 'Đường lui vẫn mở: gộp snapshot vào sẽ khôi phục volume.'), ...panel(4) });
  t.phase(L('The night', 'Ban đêm'));
  t.hop('db', 'origin', { title: L('A job rebuilds the indexes, 8 GiB more', 'Một job dựng lại index, thêm 8 GiB'), detail: L('Nobody had thought of it. The upgrade was finished hours ago.', 'Không ai nghĩ tới nó. Việc nâng cấp đã xong từ mấy giờ trước.') });
  t.hop('origin', 'snap', { status: 'error', title: L('The snapshot is full, and becomes invalid', 'Snapshot đầy và trở nên không hợp lệ'), detail: L('One old block has no place, so the picture of the past has a hole. LVM gives up the whole snapshot. The volume itself is unharmed, and the database notices nothing.', 'Một block cũ không còn chỗ, nên bức ảnh của quá khứ bị thủng. LVM bỏ luôn cả snapshot. Bản thân volume không sao, và database không nhận thấy gì.'), ...panel(12) });
  t.phase(L('The morning', 'Buổi sáng'));
  t.hop('admin', 'snap', { status: 'error', title: same('lvconvert --merge vg0/before'), detail: L('The upgrade has to be undone, and there is nothing to go back to.', 'Cần huỷ bản nâng cấp, mà không còn gì để quay lại.') });
  t.local('admin', { status: 'success', title: L('Next time', 'Lần sau'), detail: L('Watch Data%, extend the snapshot with lvextend while it is still valid, or set snapshot_autoextend_threshold below 100. Remove it as soon as the decision is made. And keep a backup: the snapshot lies on the same disks.', 'Theo dõi Data%, mở rộng snapshot bằng lvextend khi nó còn hợp lệ, hoặc đặt snapshot_autoextend_threshold dưới 100. Xoá nó ngay khi đã quyết định xong. Và hãy có backup: snapshot nằm trên cùng những đĩa đó.') });
  return t.build({ ok: false, code: 'snapshot-invalid', summary: L('A snapshot has a size, and it is used up by changes, not by time.', 'Snapshot có dung lượng, và thứ dùng hết nó là thay đổi, không phải thời gian.') }, { changed: 12, room: SNAPSHOT_GIB });
}

// --- Boot ----------------------------------------------------------------------------------------------

const BOOT_NODES: TraceNode[] = [
  { id: 'systemd', kind: 'server', label: same('systemd'), caption: 'PID 1', position: { x: 0, y: 160 } },
  { id: 'mount', kind: 'storage', label: same('srv-data.mount'), caption: '/srv/data', position: { x: 320, y: 40 } },
  { id: 'local-fs', kind: 'process', label: same('local-fs.target'), position: { x: 320, y: 160 } },
  { id: 'sshd', kind: 'service', label: same('sshd'), position: { x: 640, y: 100 } },
  { id: 'app', kind: 'service', label: same('upload-api'), position: { x: 640, y: 240 } },
];
const BOOT_LINKS: TraceLink[] = [
  { id: 'systemd-mount', a: 'systemd', b: 'mount' },
  { id: 'mount-local', a: 'mount', b: 'local-fs' },
  { id: 'local-sshd', a: 'local-fs', b: 'sshd' },
  { id: 'local-app', a: 'local-fs', b: 'app' },
  { id: 'mount-app', a: 'mount', b: 'app' },
];
const UUID = 'UUID=7c1f2a9e-52d4-4b0e-9b61-0f6a3c2d8e11';

export function bootScenario(): Trace {
  const t = traceBuilder({ id: 'linux-fstab-boot', title: STORAGE_TEXT.boot.label, nodes: BOOT_NODES, links: BOOT_LINKS, lanes: ['systemd', 'mount', 'local-fs', 'sshd', 'app'] });
  t.phase(L('Boot 1: defaults', 'Lần 1: defaults'));
  t.hop('systemd', 'mount', { title: L('fstab becomes a mount unit', 'fstab trở thành một mount unit'), detail: L('systemd turns every line of fstab into a unit. Without nofail, local-fs.target requires it.', 'systemd biến mỗi dòng fstab thành một unit. Không có nofail thì local-fs.target bắt buộc phải có nó.'), state: [terminal('fstab', 'mount', 'cat /etc/fstab', ['UUID=0b7d…  /          ext4  defaults  0 1', `${UUID}  /srv/data  xfs  defaults  0 0`])] });
  t.local('mount', { status: 'error', title: L('90 seconds of waiting for a disk that is gone', '90 giây chờ một cái đĩa đã không còn'), detail: L('The device with this UUID never appears, and the unit fails.', 'Thiết bị có UUID này không bao giờ xuất hiện, và unit thất bại.') });
  t.hop('mount', 'local-fs', { status: 'error', title: L('local-fs.target fails', 'local-fs.target thất bại'), detail: L('Its reaction to a failure is emergency.target: a root shell on the console, and nothing else.', 'Khi thất bại, nó chuyển sang emergency.target: một root shell trên console, và không gì khác.') });
  t.local('sshd', { status: 'dropped', title: L('sshd is never started', 'sshd không hề được khởi động'), detail: L('A data disk was missing, and the whole server is unreachable. Only the console of the hypervisor helps now, if root has a password.', 'Chỉ thiếu một đĩa dữ liệu mà cả server không truy cập được. Giờ chỉ còn console của hypervisor giúp được, nếu root có mật khẩu.') });

  t.phase(L('Boot 2: nofail', 'Lần 2: nofail'));
  t.hop('systemd', 'mount', { status: 'info', title: same('defaults,nofail,x-systemd.device-timeout=10s'), detail: L('Now the mount is only wanted. The boot does not wait for it.', 'Giờ mount này chỉ là mong muốn. Quá trình khởi động không chờ nó.'), state: [terminal('fstab', 'mount', 'cat /etc/fstab', ['UUID=0b7d…  /          ext4  defaults  0 1', `${UUID}  /srv/data  xfs  defaults,nofail,x-systemd.device-timeout=10s  0 0`])] });
  t.hop('local-fs', 'sshd', { status: 'success', title: L('sshd runs', 'sshd chạy'), detail: L('You can log in and look for the disk.', 'Bạn đăng nhập được và đi tìm cái đĩa.') });
  t.hop('local-fs', 'app', { status: 'error', title: L('And the application starts as well', 'Và ứng dụng cũng khởi động'), detail: L('/srv/data is now an empty directory on the root disk. Uploads go there, the old files seem to be gone, and the root disk fills up.', '/srv/data giờ là một thư mục rỗng trên đĩa gốc. File tải lên rơi vào đó, các file cũ có vẻ đã biến mất, và đĩa gốc đầy dần.') });

  t.phase(L('The missing half', 'Nửa còn thiếu'));
  t.hop('mount', 'app', { status: 'success', title: same('RequiresMountsFor=/srv/data'), detail: L('In the unit of the application. It ties this one service to the mount: no disk, no service, but the server is there.', 'Đặt trong unit của ứng dụng. Nó buộc riêng service này vào mount: không có đĩa thì không có service, nhưng server vẫn còn đó.') });
  return t.build({ ok: true, code: 'reachable', summary: L('nofail for the server, RequiresMountsFor for the service that needs the data.', 'nofail cho server, RequiresMountsFor cho service cần dữ liệu.') }, { waited: 90 });
}
