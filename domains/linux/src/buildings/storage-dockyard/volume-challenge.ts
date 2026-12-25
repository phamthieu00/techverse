import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { df, enlarged, freeExtents, freshStack, growFileSystem, growpart, hasRoom, lsblk, lvextend, lvmReport, lvmSize, pvresize, type Stack, type Step } from './stack';

/**
 * Challenge: the cloud volume was enlarged from 100 to 200 GiB, the invoice
 * shows it, and the file system is full all the same. Between the disk and the
 * files lie four layers, and each has to be told.
 */

const BROKEN: Stack = enlarged(freshStack(100), 200);

const NODES: TraceNode[] = [
  { id: 'app', kind: 'service', label: same('upload-api'), caption: '/srv/data/uploads', position: { x: 0, y: 160 } },
  { id: 'fs', kind: 'storage', label: L('File system', 'File system'), caption: 'XFS', position: { x: 280, y: 160 } },
  { id: 'lv', kind: 'storage', label: L('Logical volume', 'Logical volume'), caption: 'vg0/data', position: { x: 560, y: 60 } },
  { id: 'pv', kind: 'storage', label: L('Physical volume', 'Physical volume'), caption: '/dev/vda3', position: { x: 840, y: 60 } },
  { id: 'part', kind: 'storage', label: L('Partition', 'Partition'), caption: L('GPT, number 3', 'GPT, số 3'), position: { x: 840, y: 260 } },
  { id: 'disk', kind: 'storage', label: L('Disk', 'Đĩa'), caption: '/dev/vda', position: { x: 560, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-fs', a: 'app', b: 'fs', label: 'write' },
  { id: 'fs-lv', a: 'fs', b: 'lv' },
  { id: 'lv-pv', a: 'lv', b: 'pv' },
  { id: 'pv-part', a: 'pv', b: 'part' },
  { id: 'part-disk', a: 'part', b: 'disk' },
];

const nodeOf = (command: string) => (command.startsWith('growpart') ? 'part' : command.startsWith('pvresize') ? 'pv' : command.startsWith('lvextend') ? 'lv' : 'fs');

function describe(step: Step): LocalizedText {
  const { stack, command } = step;
  if (command.startsWith('growpart')) return L('The entry in the partition table now ends near the end of the disk.', 'Mục trong bảng phân vùng giờ kết thúc ở gần cuối đĩa.');
  if (command.startsWith('pvresize')) return step.ok ? L(`The physical volume fills its partition again: ${lvmSize(stack.physical)}.`, `Physical volume lại phủ kín phân vùng của nó: ${lvmSize(stack.physical)}.`) : L('The command reports success. But the partition is as small as before, so not one extent was added.', 'Lệnh báo thành công. Nhưng phân vùng vẫn nhỏ như cũ, nên không thêm được extent nào.');
  if (command.startsWith('lvextend')) {
    if (!step.ok) return L('The volume group has no free extents, so +100%FREE means plus nothing.', 'Volume group không còn extent trống, nên +100%FREE nghĩa là cộng thêm con số không.');
    return stack.fileSystem === stack.logical ? L('The logical volume takes the free extents, and -r grows the file system along with it.', 'Logical volume nhận các extent trống, và -r mở rộng luôn file system.') : L('The logical volume has grown. The file system in it was not told.', 'Logical volume đã lớn lên. File system bên trong chưa được báo.');
  }
  return step.ok ? L('The file system fills the logical volume.', 'File system phủ kín logical volume.') : L('The file system already fills its logical volume. It can only be as large as the layer below.', 'File system vốn đã phủ kín logical volume. Nó chỉ lớn được bằng lớp bên dưới.');
}

function uploadTrace(id: string, commands: ((stack: Stack) => Step)[]): Trace {
  let stack = BROKEN;
  const t = traceBuilder({ id, title: L('An upload after the volume was enlarged', 'Một lượt tải lên sau khi volume được mở rộng'), nodes: NODES, links: LINKS, lanes: ['app', 'fs', 'lv', 'pv', 'part', 'disk'] });
  t.phase(L('In the console', 'Trên trang quản trị'));
  t.local('disk', { title: L('100 GiB become 200 GiB', '100 GiB thành 200 GiB'), detail: L('The kernel has noticed the new size, without a reboot.', 'Kernel đã nhận ra dung lượng mới mà không cần khởi động lại.') });
  if (commands.length) t.phase(L('The change', 'Thay đổi'));
  for (const command of commands) {
    const step = command(stack);
    stack = step.stack;
    t.local(nodeOf(step.command), { status: step.ok ? 'success' : 'error', title: same(step.command), detail: describe(step), state: [terminal('output', nodeOf(step.command), step.command, step.output)] });
  }
  t.phase(L('The next upload', 'Lượt tải lên kế tiếp'));
  const ok = hasRoom(stack);
  t.hop('app', 'fs', { status: ok ? 'success' : 'error', title: ok ? L('The file is written', 'File được ghi') : L('No space left on device', 'No space left on device'), detail: ok ? L('The file system has room, and nobody had to stop the service.', 'File system còn chỗ, và không ai phải dừng service.') : L('The file system is as large as it was yesterday.', 'File system vẫn to đúng như hôm qua.'), state: [terminal('df', 'fs', 'df -hT /srv/data', df(stack)), terminal('lsblk', 'disk', 'lsblk -o NAME,SIZE,TYPE,MOUNTPOINTS', lsblk(stack))] });
  return t.build({ ok, code: ok ? 'grown' : 'still-full', summary: ok ? L('All four layers have the new size.', 'Cả bốn lớp đều có dung lượng mới.') : L('The new space ends at one of the layers below the file system.', 'Dung lượng mới dừng lại ở một lớp nào đó bên dưới file system.') }, { fileSystem: stack.fileSystem, logical: stack.logical, physical: stack.physical });
}

const text = (command: string, lines: string[]) => [`$ ${command}`, ...lines].join('\n');

type FixId = 'extend' | 'pv-first' | 'growfs' | 'no-fs' | 'all';

const FIXES: Record<FixId, { commands: ((stack: Stack) => Step)[]; feedback: LocalizedText }> = {
  extend: {
    commands: [(stack) => lvextend(stack, true)],
    feedback: L('lvextend can only hand out extents that the volume group has, and VFree is 0. The new space is still outside of LVM. In front of it lies the partition.', 'lvextend chỉ chia được những extent mà volume group đang có, mà VFree là 0. Dung lượng mới vẫn nằm ngoài LVM. Chắn phía trước là phân vùng.'),
  },
  'pv-first': {
    commands: [pvresize, (stack) => lvextend(stack, true)],
    feedback: L('A physical volume grows as far as the device it lies on, and that device is /dev/vda3, not /dev/vda. Look at lsblk: the partition still has 99G. This order is right for a physical volume on a whole disk without a partition table.', 'Physical volume lớn được tới hết thiết bị mà nó nằm trên, và thiết bị đó là /dev/vda3 chứ không phải /dev/vda. Hãy xem lsblk: phân vùng vẫn là 99G. Trình tự này đúng khi physical volume nằm trên cả đĩa, không có bảng phân vùng.'),
  },
  growfs: {
    commands: [growFileSystem],
    feedback: L('The right tool for XFS, and the last step of the four. As long as the logical volume has not grown, it has nothing to do.', 'Đúng công cụ cho XFS, và là bước cuối trong bốn bước. Khi logical volume chưa lớn lên, nó không có việc gì để làm.'),
  },
  'no-fs': {
    commands: [growpart, pvresize, (stack) => lvextend(stack, false)],
    feedback: L('Three of four layers. lsblk shows the new size and df the old one, because the file system still believes in its old end. The missing step is `xfs_growfs /srv/data`, or `-r` in lvextend.', 'Được ba trên bốn lớp. lsblk hiện dung lượng mới còn df hiện dung lượng cũ, vì file system vẫn tin vào điểm kết thúc cũ. Bước còn thiếu là `xfs_growfs /srv/data`, hoặc `-r` trong lvextend.'),
  },
  all: {
    commands: [growpart, pvresize, (stack) => lvextend(stack, true)],
    feedback: L('From the bottom up: partition, physical volume, logical volume, file system. Every step was done online.', 'Từ dưới lên: phân vùng, physical volume, logical volume, file system. Bước nào cũng làm được khi đang chạy.'),
  },
};
const isFix = (id: string): id is FixId => Object.hasOwn(FIXES, id);

export const stillFull: ChallengeDefinition = {
  brief: L(
    'Uploads fail with "No space left on device". The night shift saw it coming and enlarged the volume in the console of the cloud provider, from 100 to 200 GiB. The console says "completed", and the invoice will say so too. The uploads still fail.',
    'Tải file lên thất bại với "No space left on device". Ca trực đêm đã thấy trước và mở rộng volume trên trang quản trị của nhà cung cấp cloud, từ 100 lên 200 GiB. Trang quản trị ghi "completed", hoá đơn rồi cũng sẽ ghi như thế. Vậy mà tải lên vẫn thất bại.',
  ),
  objective: L('`/srv/data` gets the new space, without downtime and without a new disk.', '`/srv/data` nhận được dung lượng mới, không ngừng dịch vụ và không thêm đĩa mới.'),
  symptom: () => uploadTrace('linux-still-full', []),
  diagnostics: [
    { id: 'df', label: L('The file system', 'File system'), command: 'df -hT /srv/data', run: () => text('df -hT /srv/data', df(BROKEN)) },
    { id: 'lsblk', label: L('All block devices and their sizes', 'Mọi block device và dung lượng'), command: 'lsblk -o NAME,SIZE,TYPE,MOUNTPOINTS', run: () => text('lsblk -o NAME,SIZE,TYPE,MOUNTPOINTS', lsblk(BROKEN)) },
    { id: 'lvm', label: L('Physical and logical volumes', 'Physical volume và logical volume'), command: 'pvs; lvs', run: () => text('sudo pvs -o pv_name,pv_size,pv_free; sudo lvs -o lv_name,vg_name,lv_attr,lv_size', lvmReport(BROKEN)) },
    { id: 'vgs', label: L('The volume group', 'Volume group'), command: 'vgs', run: () => text('sudo vgs -o vg_name,vg_size,vg_free,vg_free_count', ['  VG  VSize    VFree Free', `  vg0 ${lvmSize(BROKEN.physical)} ${lvmSize(freeExtents(BROKEN))}        ${freeExtents(BROKEN)}`]) },
    { id: 'grow', label: L('What would growpart do?', 'growpart sẽ làm gì?'), command: 'growpart --dry-run /dev/vda 3', run: () => text('sudo growpart --dry-run /dev/vda 3', growpart(BROKEN).output.map((line) => line.replace('CHANGED:', 'CHANGE:'))) },
  ],
  fixes: [
    { id: 'pv-first', label: L('`pvresize /dev/vda3`, then `lvextend -r -l +100%FREE /dev/vg0/data`', '`pvresize /dev/vda3`, rồi `lvextend -r -l +100%FREE /dev/vg0/data`') },
    { id: 'growfs', label: L('`xfs_growfs /srv/data`', '`xfs_growfs /srv/data`') },
    { id: 'no-fs', label: L('`growpart /dev/vda 3`, `pvresize /dev/vda3`, then `lvextend -l +100%FREE /dev/vg0/data`', '`growpart /dev/vda 3`, `pvresize /dev/vda3`, rồi `lvextend -l +100%FREE /dev/vg0/data`') },
    { id: 'all', label: L('`growpart /dev/vda 3`, `pvresize /dev/vda3`, then `lvextend -r -l +100%FREE /dev/vg0/data`', '`growpart /dev/vda 3`, `pvresize /dev/vda3`, rồi `lvextend -r -l +100%FREE /dev/vg0/data`') },
    { id: 'extend', label: L('`lvextend -r -l +100%FREE /dev/vg0/data`', '`lvextend -r -l +100%FREE /dev/vg0/data`') },
  ],
  attempt(fixId) {
    if (!isFix(fixId)) return { solved: false, trace: uploadTrace('linux-still-full', []), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const trace = uploadTrace(`linux-still-full-${fixId}`, FIXES[fixId].commands);
    return { solved: trace.outcome.ok, trace, feedback: FIXES[fixId].feedback };
  },
  hints: [
    L('Read `lsblk` from the top down. At which line does the size stop fitting the line above it?', 'Đọc `lsblk` từ trên xuống. Tới dòng nào thì dung lượng không còn khớp với dòng phía trên?'),
    L('Every layer can only grow as far as the one below. Start with the lowest one that is too small.', 'Mỗi lớp chỉ lớn được bằng lớp bên dưới. Hãy bắt đầu từ lớp thấp nhất đang quá nhỏ.'),
    L('After the last command, compare `lsblk` with `df`. Do both show the new size?', 'Sau lệnh cuối cùng, so sánh `lsblk` với `df`. Cả hai có hiện dung lượng mới không?'),
  ],
  solution: L(
    'The console enlarged the disk and nothing else. The partition table still said that partition 3 ends at 100 GiB, and everything above believed it. `growpart` moves the end of the partition, `pvresize` tells LVM, `lvextend` gives the extents to the volume, and `-r` grows the file system in it. All of that works while the service writes. Take a snapshot of the volume first all the same, since a mistake in a partition table is expensive. To save a step next time, put data on a disk of its own without a partition, and set the alarm at 80%, not at the first failed upload.',
    'Trang quản trị chỉ mở rộng cái đĩa. Bảng phân vùng vẫn ghi phân vùng 3 kết thúc ở 100 GiB, và mọi lớp phía trên đều tin như vậy. `growpart` dời điểm cuối của phân vùng, `pvresize` báo cho LVM, `lvextend` giao các extent cho volume, và `-r` mở rộng file system bên trong. Tất cả đều làm được trong lúc service đang ghi. Dù vậy hãy tạo snapshot của volume trước, vì một sai sót trong bảng phân vùng rất đắt. Để lần sau bớt một bước, hãy đặt dữ liệu trên một đĩa riêng không chia phân vùng, và đặt cảnh báo ở mức 80%, đừng đợi tới lượt tải lên đầu tiên thất bại.',
  ),
};
