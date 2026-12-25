import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { isTorn, program, reachable, survivorsText, type Fs, type Op, type SavePlan, type Survivor } from './durable';

/**
 * Where a write is at each moment: in RAM, in the journal, or in the file's
 * place on disk. The first scenario stops after write(); the second follows
 * write, fsync, rename, fsync; the third leaves both fsyncs out, on XFS.
 */

const FILE = '/srv/shop/config.json';
const SIZE = '18 KiB';

const NODES: TraceNode[] = [
  { id: 'app', kind: 'process', label: L('Program', 'Chương trình'), caption: 'config-writer', position: { x: 0, y: 160 } },
  { id: 'cache', kind: 'cache', label: same('Page cache'), caption: L('RAM', 'RAM'), position: { x: 230, y: 160 } },
  { id: 'journal', kind: 'queue', label: same('Journal'), caption: L('metadata, on disk', 'metadata, trên đĩa'), position: { x: 460, y: 60 } },
  { id: 'disk', kind: 'storage', label: L('Data blocks', 'Block dữ liệu'), caption: L('on disk', 'trên đĩa'), position: { x: 460, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-cache', a: 'app', b: 'cache', label: 'syscall', logical: true },
  { id: 'cache-journal', a: 'cache', b: 'journal', label: 'commit' },
  { id: 'cache-disk', a: 'cache', b: 'disk', label: 'writeback' },
  { id: 'journal-disk', a: 'journal', b: 'disk', label: L('points to', 'trỏ tới'), logical: true },
];

interface Where {
  data: 'ram' | 'disk';
  name: 'old' | 'ram' | 'disk';
}

const DATA: Record<Where['data'], LocalizedText> = { ram: L('only in RAM', 'chỉ trong RAM'), disk: L('on disk', 'trên đĩa') };
const NAME: Record<Where['name'], LocalizedText> = { old: L('still the old file', 'vẫn là file cũ'), ram: L('new, only in RAM', 'mới, chỉ trong RAM'), disk: L('new, on disk', 'mới, trên đĩa') };

function board(where: Where, survivors: readonly Survivor[]): StatePanel {
  return {
    id: 'where',
    nodeId: 'cache',
    title: L('If the power failed now', 'Nếu mất điện ngay bây giờ'),
    rows: [
      { label: L('new content', 'nội dung mới'), value: DATA[where.data] },
      { label: L('the name config.json', 'cái tên config.json'), value: NAME[where.name] },
      { label: L('after the reboot', 'sau khi khởi động lại'), value: survivorsText(survivors), changed: isTorn(survivors) },
    ],
  };
}

export function replaceScenario(safe: boolean): Trace {
  const fs: Fs = safe ? 'ext4' : 'xfs';
  const plan: SavePlan = { method: 'rename', fileSync: safe ? 'before' : 'none', dirSync: safe, sameFs: true, bytes: 18_432, writes: 1 };
  const ops = program(plan);
  const states = (op: Op) => reachable(ops, ops.indexOf(op) + 1, fs);
  const t = traceBuilder({ id: `linux-write-${safe ? 'safe' : 'rename-only'}`, title: safe ? L('Replace a file, the whole pattern', 'Thay một file, trọn vẹn quy trình') : L('Rename without fsync, on XFS', 'Rename mà không fsync, trên XFS'), nodes: NODES, links: LINKS, lanes: ['app', 'cache', 'journal', 'disk'] });

  t.phase(L('Write the new version beside the old one', 'Ghi bản mới bên cạnh bản cũ'));
  t.hop('app', 'cache', { title: same('openat(".config.json.tmp", O_WRONLY|O_CREAT|O_EXCL, 0644) = 7'), detail: L(`Same directory as ${FILE}, so that rename() stays inside one filesystem.`, `Cùng thư mục với ${FILE}, để rename() nằm gọn trong một filesystem.`), state: [board({ data: 'ram', name: 'old' }, states('create'))] });
  t.hop('app', 'cache', { title: same(`write(7, …, ${SIZE})`), detail: L('The kernel copies the bytes into the page cache, marks the pages dirty and returns. This took microseconds, because nothing was written to the disk.', 'Kernel chép các byte vào page cache, đánh dấu các page là dirty rồi trả về. Việc này chỉ mất vài micro giây, vì chưa có gì được ghi xuống đĩa.'), state: [board({ data: 'ram', name: 'old' }, states('write'))] });
  if (safe) {
    t.hop('cache', 'disk', { duration: 4, status: 'success', title: same('fsync(7) = 0'), detail: L('The program sleeps while the kernel writes the pages, commits the inode and flushes the cache of the drive. When it returns 0, the content is safe.', 'Chương trình ngủ trong khi kernel ghi các page, commit inode và đẩy hết cache của ổ đĩa. Khi nó trả về 0, nội dung đã an toàn.'), state: [board({ data: 'disk', name: 'old' }, states('fsync-file'))] });
  }
  t.phase(L('Switch the name', 'Chuyển cái tên'));
  t.hop('app', 'cache', {
    title: same('rename(".config.json.tmp", "config.json") = 0'),
    detail: safe ? L('For other processes the switch is atomic. On disk it is one journal entry that has not been written yet: a crash now gives the old file or the new one, both complete.', 'Với các tiến trình khác, việc chuyển là nguyên tử. Trên đĩa, nó là một mục journal chưa được ghi: mất điện lúc này cho ra file cũ hoặc file mới, cái nào cũng nguyên vẹn.') : L('For other processes the switch is atomic and everything looks fine: cat shows the new content, from RAM.', 'Với các tiến trình khác, việc chuyển là nguyên tử và mọi thứ trông đều ổn: cat hiện nội dung mới, lấy từ RAM.'),
    state: [board({ data: safe ? 'disk' : 'ram', name: 'ram' }, states('rename'))],
  });
  if (safe) {
    t.hop('cache', 'journal', { duration: 4, status: 'success', title: L('fsync(directory) = 0', 'fsync(thư mục) = 0'), detail: L('The journal transaction with the new name is written. Only now may the program say "saved".', 'Transaction của journal chứa tên mới được ghi xuống. Chỉ lúc này chương trình mới được phép nói "đã lưu".'), state: [board({ data: 'disk', name: 'disk' }, states('fsync-dir'))] });
  } else {
    t.phase(L('Five seconds later, another program calls fsync', 'Năm giây sau, một chương trình khác gọi fsync'));
    // The rename is certainly committed now; the data still is not. That is the crash table of a synced directory.
    const forced = program({ ...plan, dirSync: true });
    t.hop('cache', 'journal', { wait: 5000, duration: 4, status: 'error', title: L('The XFS log is written, with our rename in it', 'Log của XFS được ghi, kèm lần rename của ta'), detail: L('Metadata of all programs shares one log. The new name is on disk now. The new file has no data on disk yet, so the size stored for it is 0.', 'Metadata của mọi chương trình dùng chung một log. Tên mới giờ đã nằm trên đĩa. File mới chưa có dữ liệu nào trên đĩa, nên kích thước được lưu cho nó là 0.'), state: [board({ data: 'ram', name: 'disk' }, reachable(forced, forced.length, fs))] });
  }
  t.phase(L('Power cut', 'Mất điện'));
  const final: Survivor = safe ? 'new' : 'empty';
  t.local('disk', { wait: safe ? 1 : 3000, status: safe ? 'success' : 'error', title: safe ? L('config.json: new, complete', 'config.json: bản mới, nguyên vẹn') : L('config.json: 0 bytes', 'config.json: 0 byte'), detail: safe ? L('The journal is replayed at mount and the name points to content that was already there.', 'Journal được phát lại lúc mount và cái tên trỏ tới nội dung đã có sẵn ở đó.') : L('The filesystem is perfectly consistent, and the config is gone: the old inode was freed by the rename, the new one is empty. The flusher would have written the data after about 30 seconds.', 'Filesystem hoàn toàn nhất quán, còn cấu hình thì mất: inode cũ đã được giải phóng khi rename, inode mới thì rỗng. Đáng lẽ flusher sẽ ghi dữ liệu sau khoảng 30 giây.') });
  return t.build({ ok: safe, code: safe ? 'durable' : 'zero-length', summary: safe ? L('Two flushes, in the right order: the content first, the name second.', 'Hai lần đẩy xuống đĩa, đúng thứ tự: nội dung trước, cái tên sau.') : L('The name reached the disk before the content did.', 'Cái tên xuống tới đĩa trước nội dung.') }, { fs, survivor: final, afterRename: states('rename').join() });
}

export function bufferedScenario(): Trace {
  const expire = 30;
  const wake = 5;
  const cutAt = 12;
  const t = traceBuilder({ id: 'linux-write-buffered', title: L('An order that was only in RAM', 'Một đơn hàng chỉ nằm trong RAM'), nodes: NODES.map((node) => (node.id === 'app' ? { ...node, caption: 'orders' } : node)), links: LINKS, lanes: ['app', 'cache', 'journal', 'disk'] });
  const line = 'order 88121, 42.00 EUR';
  const dirty = (age: number, where: LocalizedText): StatePanel => ({ id: 'dirty', nodeId: 'cache', title: L('The new line', 'Dòng mới'), rows: [{ label: L('age', 'tuổi'), value: `${age} s` }, { label: L('where', 'ở đâu'), value: where, changed: true }] });
  t.phase(L('Append and answer', 'Ghi thêm rồi trả lời'));
  t.hop('app', 'cache', { title: same(`write(5, "${line}\\n", ${line.length + 1}) = ${line.length + 1}`), detail: L('orders.log was opened with O_APPEND. The call copies the line into a page of the page cache and returns the full length: success.', 'orders.log được mở với O_APPEND. Lời gọi chép dòng này vào một page của page cache và trả về đủ độ dài: thành công.'), state: [dirty(0, DATA.ram)] });
  t.local('app', { title: L('"201 Created" goes to the customer', '"201 Created" được gửi cho khách'), detail: L('Every process that reads the file now sees the order. The page cache is the truth while the machine runs.', 'Tiến trình nào đọc file lúc này cũng thấy đơn hàng. Khi máy còn chạy, page cache chính là sự thật.') });
  t.phase(L('The flusher takes its time', 'Flusher cứ từ từ'));
  for (const age of [wake, 2 * wake]) {
    t.local('cache', { wait: wake * 1000 - 1, title: L(`Flusher wakes up: the page is ${age} s old`, `Flusher thức dậy: page đã ${age} giây tuổi`), detail: L(`It wakes every ${wake} s (vm.dirty_writeback_centisecs) and writes pages that have been dirty for more than ${expire} s (vm.dirty_expire_centisecs). This one is too young.`, `Nó thức dậy mỗi ${wake} giây (vm.dirty_writeback_centisecs) và ghi những page đã dirty hơn ${expire} giây (vm.dirty_expire_centisecs). Page này còn quá mới.`), state: [dirty(age, DATA.ram)] });
  }
  t.hop('cache', 'journal', { duration: 4, title: L('The journal commits, without the line', 'Journal commit, nhưng không có dòng đó'), detail: L('ext4 commits its journal every 5 s. With delayed allocation the new data has no block yet, so the size of the file in the journal is still the old one.', 'ext4 commit journal mỗi 5 giây. Với delayed allocation, dữ liệu mới chưa được cấp block nào, nên kích thước file ghi trong journal vẫn là kích thước cũ.') });
  t.phase(L('Power cut', 'Mất điện'));
  t.local('disk', { wait: (cutAt - 2 * wake) * 1000, status: 'error', title: L(`After ${cutAt} s: the order never existed`, `Sau ${cutAt} giây: đơn hàng chưa từng tồn tại`), detail: L('No error, no damage, only a line that is missing. For data somebody was told is safe, call fdatasync() before you answer, and collect several orders per call if there are many.', 'Không lỗi, không hỏng hóc, chỉ thiếu một dòng. Với dữ liệu mà bạn đã báo cho người khác là an toàn, hãy gọi fdatasync() trước khi trả lời, và nếu có nhiều đơn thì gom vài đơn cho mỗi lần gọi.') });
  return t.build({ ok: false, code: 'lost', summary: L(`Acknowledged at 0 s, lost at ${cutAt} s, due on disk only after ${expire} s.`, `Đã xác nhận ở giây 0, mất ở giây ${cutAt}, mà tới sau giây ${expire} mới đến lượt xuống đĩa.`) }, { cutAt, dueAfter: expire, writtenBeforeCut: cutAt > expire });
}
