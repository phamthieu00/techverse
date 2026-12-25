import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { callText, program, survivorsText, sweep, sweepRows, type Names, type SavePlan } from './durable';

/**
 * Challenge: the price file that is empty after a power cut. The pricing
 * agent on each till writes a temporary file and renames it, on XFS, without
 * any fsync. The journal is pushed out every few seconds by the sales
 * database on the same filesystem, so the rename gets to disk long before the
 * data does. How many tills are hit is computed from when each last saved.
 */

const NAMES: Names = { dir: '/var/lib/till', target: '/var/lib/till/prices.json', temp: '/var/lib/till/prices.json.new' };
const BYTES = 18_432;
const BASE: SavePlan = { method: 'rename', fileSync: 'none', dirSync: false, sameFs: true, bytes: BYTES, writes: 1 };

export interface Kernel {
  /** vm.dirty_expire_centisecs and vm.dirty_writeback_centisecs. */
  expire: number;
  writeback: number;
}
const DEFAULT_KERNEL: Kernel = { expire: 3000, writeback: 500 };

const TILLS = 400;
const SAVE_EVERY_S = 300;
/** The sales database on the same filesystem calls fsync() for each sale, which pushes the journal. */
const SALE_EVERY_S = 5;

/** Longest time that data can sit in the page cache: it expires, then waits for the flusher to wake up. */
export const dirtyWindowS = (kernel: Kernel) => (kernel.expire + kernel.writeback) / 100;

/** Sizes of prices.json over all tills after a power cut that hits them at the same moment. */
export function fleetSizes(kernel: Kernel = DEFAULT_KERNEL): Map<number, number> {
  const sizes = new Map<number, number>([[0, 0], [BYTES, 0]]);
  for (let till = 0; till < TILLS; till += 1) {
    const age = (till * SAVE_EVERY_S) / TILLS;
    const empty = age >= SALE_EVERY_S && age < dirtyWindowS(kernel);
    const size = empty ? 0 : BYTES;
    sizes.set(size, (sizes.get(size) ?? 0) + 1);
  }
  return sizes;
}

// --- Diagnostics ---------------------------------------------------------------------------------

const listing = () => {
  const worst = sweep(program(BASE), 'xfs').torn ? 0 : BYTES;
  return ['till-0217$ ls -l /var/lib/till/', 'total 8200', '-rw-r--r-- 1 till till 8396800 Dec 22 17:42 sales.db', `-rw-r--r-- 1 till till ${String(worst).padStart(7)} Dec 22 17:42 prices.json`].join('\n');
};

const centralLog = () =>
  [
    'logs01$ grep till-0217 /var/log/tills/2026-12-22.log | tail -n 5',
    `17:37:08 till-0217 pricing-agent[812]: saved ${NAMES.target} (${BYTES} bytes)`,
    `17:42:08 till-0217 pricing-agent[812]: saved ${NAMES.target} (${BYTES} bytes)`,
    '17:42:26 till-0217 till-ui[790]: sale 88121 committed',
    '17:46:51 till-0217 systemd[1]: Started till-ui.service - Till user interface.',
    '17:46:51 till-0217 till-ui[688]: load prices: unexpected end of JSON input',
  ].join('\n');

const straceText = (plan: SavePlan) => [`till-0218$ sudo strace -e trace=openat,write,fsync,fdatasync,rename,close -p "$(pidof pricing-agent)"`, 'strace: Process 805 attached', ...program(plan).flatMap((op) => callText(op, plan, NAMES).split('\n'))].join('\n');

const mountText = () => ['till-0217$ findmnt -T /var/lib/till -o TARGET,SOURCE,FSTYPE', 'TARGET SOURCE         FSTYPE', '/      /dev/nvme0n1p2 xfs', 'till-0217$ sudo dmesg | grep -i xfs', 'XFS (nvme0n1p2): Mounting V5 Filesystem', 'XFS (nvme0n1p2): Starting recovery (logdev: internal)', 'XFS (nvme0n1p2): Ending recovery (logdev: internal)'].join('\n');

const sysctlText = (kernel: Kernel) => ['till-0218$ sysctl vm.dirty_expire_centisecs vm.dirty_writeback_centisecs', `vm.dirty_expire_centisecs = ${kernel.expire}`, `vm.dirty_writeback_centisecs = ${kernel.writeback}`].join('\n');

const fleetText = (kernel: Kernel) =>
  ['admin$ for t in $(cat tills.txt); do ssh -n "$t" stat -c %s /var/lib/till/prices.json; done | sort -n | uniq -c', ...[...fleetSizes(kernel)].filter(([, count]) => count > 0).map(([size, count]) => `${String(count).padStart(7)} ${size}`)].join('\n');

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'agent', kind: 'process', label: same('pricing-agent'), caption: L('saves every 5 minutes', 'lưu mỗi 5 phút'), position: { x: 0, y: 160 } },
  { id: 'cache', kind: 'cache', label: same('Page cache'), caption: L('RAM', 'RAM'), position: { x: 240, y: 160 } },
  { id: 'disk', kind: 'storage', label: L('Disk', 'Đĩa'), caption: 'XFS · /dev/nvme0n1p2', position: { x: 480, y: 160 } },
  { id: 'ui', kind: 'client', label: same('till-ui'), caption: L('reads prices at start', 'đọc giá lúc khởi động'), position: { x: 720, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'agent-cache', a: 'agent', b: 'cache', label: 'syscall', logical: true },
  { id: 'cache-disk', a: 'cache', b: 'disk', label: 'writeback' },
  { id: 'disk-ui', a: 'disk', b: 'ui', label: 'read()' },
];

function crashTrace(plan: SavePlan, kernel: Kernel, id: string): Trace {
  const ops = program(plan);
  const result = sweep(ops, 'xfs');
  const ok = !result.torn && !result.lostAfterReport;
  const t = traceBuilder({ id, title: L('Prices after a power cut', 'Bảng giá sau khi cúp điện'), nodes: NODES, links: LINKS, lanes: ['agent', 'cache', 'disk', 'ui'] });
  t.phase(L('One save', 'Một lần lưu'));
  for (const op of ops) {
    const flush = op === 'fsync-file' || op === 'fsync-dir';
    const title = same(callText(op, plan, NAMES).split('\n').join('; '));
    if (op === 'report') t.local('agent', { title: L('Logs "saved"', 'Ghi log "saved"'), detail: L('From this moment the operators believe the new prices are safe.', 'Từ lúc này, người vận hành tin rằng bảng giá mới đã an toàn.') });
    else if (flush) t.hop('cache', 'disk', { status: 'success', duration: 4, title, detail: op === 'fsync-file' ? L('The data of the file is on stable storage before the next call starts.', 'Dữ liệu của file đã nằm trên thiết bị lưu trữ trước khi lời gọi kế tiếp bắt đầu.') : L('The journal is written, and the new name with it.', 'Journal được ghi xuống, kèm theo tên mới.') });
    else t.hop('agent', 'cache', { duration: 1, title, detail: L('Done in memory. The disk has not been asked for anything.', 'Xong trong bộ nhớ. Đĩa chưa được yêu cầu làm gì.') });
  }
  t.phase(L('Cut the power at every moment', 'Cúp điện ở mọi thời điểm'));
  t.local('disk', {
    status: ok ? 'success' : 'error',
    title: L('What the disk can hold afterwards', 'Sau đó đĩa có thể chứa gì'),
    detail: L(`Unsynced data can stay in memory for up to ${dirtyWindowS(kernel)} s, while the sales database pushes the journal, and every rename in it, about every ${SALE_EVERY_S} s.`, `Dữ liệu chưa sync có thể nằm trong bộ nhớ tới ${dirtyWindowS(kernel)} giây, trong khi database bán hàng đẩy journal, cùng mọi lần rename trong đó, khoảng ${SALE_EVERY_S} giây một lần.`),
    state: [{ id: 'sweep', nodeId: 'disk', title: L('Power cut right after…', 'Cúp điện ngay sau…'), columns: [L('call', 'lời gọi'), 'prices.json'], rows: sweepRows(result) }],
  });
  t.phase(L('Next morning', 'Sáng hôm sau'));
  t.hop('disk', 'ui', {
    status: ok ? 'success' : 'error',
    title: ok ? L('Prices load on every till', 'Máy nào cũng nạp được bảng giá') : result.torn ? same('load prices: unexpected end of JSON input') : L('Some tills use yesterday\'s prices', 'Một số máy dùng bảng giá cũ'),
    detail: ok ? L('Before the rename the old file is there, after it the new one, always complete.', 'Trước rename là file cũ, sau rename là file mới, lúc nào cũng nguyên vẹn.') : L('There is at least one moment in each save when a power cut ruins the file.', 'Trong mỗi lần lưu có ít nhất một thời điểm mà cúp điện sẽ làm hỏng file.'),
  });
  const last = result.points[result.points.length - 1]?.states ?? [];
  return t.build(
    { ok, code: ok ? 'crash-safe' : result.torn ? 'torn' : 'lost', summary: L(`After "saved", a power cut can leave: ${survivorsText(last).en}.`, `Sau khi báo "saved", cúp điện có thể để lại: ${survivorsText(last).vi}.`) },
    { torn: result.torn, lostAfterReport: result.lostAfterReport, windowS: plan.fileSync === 'none' ? dirtyWindowS(kernel) : 0 },
  );
}

type FixId = 'dir-only' | 'expire' | 'in-place' | 'fsync-late' | 'fsync-first';

const FIXES: Record<FixId, { plan: SavePlan; kernel: Kernel; label: LocalizedText; feedback: LocalizedText }> = {
  'dir-only': {
    plan: { ...BASE, dirSync: true },
    kernel: DEFAULT_KERNEL,
    label: L('After `rename()`, `fsync()` the directory `/var/lib/till`', 'Sau `rename()`, gọi `fsync()` trên thư mục `/var/lib/till`'),
    feedback: L('This makes it worse. The new name is now on disk at once, every time, while the data it points to is still only in memory. Order matters: the content must be safe before the name is allowed to point to it.', 'Cách này còn tệ hơn. Tên mới giờ lần nào cũng xuống đĩa ngay, trong khi dữ liệu mà nó trỏ tới vẫn chỉ nằm trong bộ nhớ. Thứ tự rất quan trọng: nội dung phải an toàn trước khi cái tên được phép trỏ tới nó.'),
  },
  expire: {
    plan: BASE,
    kernel: { expire: 100, writeback: 100 },
    label: L('Write dirty pages sooner: `sysctl vm.dirty_expire_centisecs=100 vm.dirty_writeback_centisecs=100`', 'Ghi dirty page sớm hơn: `sysctl vm.dirty_expire_centisecs=100 vm.dirty_writeback_centisecs=100`'),
    feedback: L('The window shrinks from 35 seconds to about 2, for every program on the till, at the price of many more small writes. It is still open, and with 400 tills somebody will hit it. A setting that makes a bug rarer also makes it harder to find.', 'Khoảng nguy hiểm thu từ 35 giây xuống còn khoảng 2 giây, cho mọi chương trình trên máy, đổi lại là nhiều lần ghi nhỏ hơn hẳn. Nó vẫn còn đó, và với 400 máy thì sẽ có máy dính. Một thiết lập làm bug hiếm đi cũng làm nó khó tìm hơn.'),
  },
  'in-place': {
    plan: { ...BASE, method: 'in-place', fileSync: 'before', dirSync: true },
    kernel: DEFAULT_KERNEL,
    label: L('Drop the temporary file: open `prices.json` with `O_TRUNC`, write, then `fsync()`', 'Bỏ file tạm: mở `prices.json` với `O_TRUNC`, ghi, rồi `fsync()`'),
    feedback: L('After `fsync()` returns the new prices are safe, but between `O_TRUNC` and that moment neither version is on disk. The old file is destroyed first and replaced second. The temporary file was the good part of the original code.', 'Sau khi `fsync()` trả về thì bảng giá mới an toàn, nhưng từ `O_TRUNC` tới lúc đó, trên đĩa không có bản nào nguyên vẹn. File cũ bị huỷ trước rồi mới được thay. File tạm chính là phần đúng của đoạn code ban đầu.'),
  },
  'fsync-late': {
    plan: { ...BASE, fileSync: 'after', dirSync: true },
    kernel: DEFAULT_KERNEL,
    label: L('Keep the code and add `fsync()` on the file, then on the directory, after `rename()`', 'Giữ nguyên code và thêm `fsync()` trên file, rồi trên thư mục, sau `rename()`'),
    feedback: L('Once the agent logs "saved" everything is on disk, but the rename has already happened when the data is flushed. If the journal is written in between, and another process can cause that at any time, the name points to an empty file. The same call one line earlier closes the gap.', 'Khi agent ghi log "saved" thì mọi thứ đã nằm trên đĩa, nhưng lúc dữ liệu được đẩy xuống thì rename đã xảy ra rồi. Nếu journal được ghi vào đúng khoảng giữa, và tiến trình khác có thể gây ra việc đó bất cứ lúc nào, cái tên sẽ trỏ tới một file rỗng. Cùng lời gọi đó, đặt sớm hơn một dòng, sẽ bịt được khe hở.'),
  },
  'fsync-first': {
    plan: { ...BASE, fileSync: 'before', dirSync: true },
    kernel: DEFAULT_KERNEL,
    label: L('`fsync()` the temporary file before `rename()`, and the directory after it', '`fsync()` file tạm trước `rename()`, và `fsync()` thư mục sau đó'),
    feedback: L('Write, flush, rename, flush the directory. Before the rename is on disk a crash leaves the old prices; after it, the new ones, whose data was already there. The second flush is what makes the word "saved" true.', 'Ghi, đẩy xuống đĩa, rename, đẩy thư mục xuống đĩa. Khi rename chưa xuống đĩa, sự cố để lại bảng giá cũ; khi đã xuống, bảng giá mới, mà dữ liệu của nó đã có sẵn ở đó. Lần đẩy thứ hai là thứ làm cho chữ "saved" trở thành sự thật.'),
  },
};

const FIX_IDS = Object.keys(FIXES) as FixId[];

export const emptyPrices: ChallengeDefinition = {
  brief: L(
    `A storm cut the power to a whole district at 17:42. When the ${TILLS} tills of the shop chain came back, some of them refused to start: \`prices.json\` exists and is 0 bytes long. The disks are healthy, the filesystem recovered without a complaint, and the pricing agent had logged "saved" on those tills shortly before the cut. The developer is sure the code is safe, because it writes a temporary file and renames it.`,
    `Một cơn bão làm mất điện cả một khu lúc 17:42. Khi ${TILLS} máy tính tiền của chuỗi cửa hàng bật lại, một số máy không chịu khởi động: \`prices.json\` vẫn tồn tại nhưng dài 0 byte. Đĩa không hỏng, filesystem phục hồi mà không kêu ca gì, và pricing-agent đã ghi log "saved" trên chính các máy đó ngay trước lúc mất điện. Lập trình viên tin chắc code an toàn, vì nó ghi vào file tạm rồi mới rename.`,
  ),
  objective: L('Whenever the power fails, `prices.json` is a complete file, and once the agent has logged "saved" it is the new one.', 'Dù mất điện vào lúc nào, `prices.json` cũng là một file nguyên vẹn, và khi agent đã ghi log "saved" thì đó là bản mới.'),
  symptom: () => crashTrace(BASE, DEFAULT_KERNEL, 'linux-empty-prices'),
  diagnostics: [
    { id: 'ls', label: L('The files on a broken till', 'Các file trên một máy bị lỗi'), command: 'ls -l /var/lib/till/', run: listing },
    { id: 'log', label: L('The central log of that till', 'Log tập trung của máy đó'), command: 'grep till-0217 /var/log/tills/2026-12-22.log', run: centralLog },
    { id: 'strace', label: L('How the agent saves, on a healthy till', 'Agent lưu file ra sao, trên một máy bình thường'), command: 'strace -e trace=openat,write,fsync,rename -p PID', run: () => straceText(BASE) },
    { id: 'mount', label: L('Filesystem and its recovery', 'Filesystem và quá trình phục hồi'), command: 'findmnt; dmesg | grep -i xfs', run: mountText },
    { id: 'sysctl', label: L('How long dirty data may wait', 'Dirty data được chờ bao lâu'), command: 'sysctl vm.dirty_expire_centisecs', run: () => sysctlText(DEFAULT_KERNEL) },
    { id: 'fleet', label: L('File sizes on all tills', 'Kích thước file trên mọi máy'), command: 'ssh … stat -c %s prices.json | sort -n | uniq -c', run: () => fleetText(DEFAULT_KERNEL) },
  ],
  fixes: FIX_IDS.map((id) => ({ id, label: FIXES[id].label })),
  attempt(fixId) {
    const id = FIX_IDS.find((candidate) => candidate === fixId);
    if (!id) return { solved: false, trace: crashTrace(BASE, DEFAULT_KERNEL, 'linux-empty-prices'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const fix = FIXES[id];
    const trace = crashTrace(fix.plan, fix.kernel, `linux-empty-prices-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('The file has its final name but no content. So one change reached the disk and another did not. Which two?', 'File có tên cuối cùng nhưng không có nội dung. Vậy một thay đổi đã xuống đĩa còn một thay đổi khác thì chưa. Hai thay đổi đó là gì?'),
    L('Read the strace output and look for a call that waits for the disk. Then compare the time between "saved" and the last sale with `vm.dirty_expire_centisecs`.', 'Hãy đọc output của strace và tìm một lời gọi có chờ đĩa. Rồi so khoảng thời gian từ "saved" tới lần bán cuối với `vm.dirty_expire_centisecs`.'),
    L('`rename()` is atomic for other processes, not for the disk. What has to be true about the temporary file before its name may replace the old one?', '`rename()` là nguyên tử đối với các tiến trình khác, không phải đối với đĩa. Điều gì phải đúng với file tạm trước khi tên của nó được phép thay file cũ?'),
  ],
  solution: L(
    'The agent never asked for its data to be written. `write()` and `close()` leave it in the page cache, for up to 30 seconds plus the time until the flusher wakes up. The rename is metadata and goes through the XFS log, which the sales database pushes to disk with every sale. For half a minute after each save the disk therefore had the new name and no content behind it, and the power cut caught the tills that had saved in that window. ext4 has a safety net for this pattern (`auto_da_alloc`), XFS does not, and neither replaces the rule: write the temporary file in the same directory, `fsync()` it, check the result of every call, `rename()` it, `fsync()` the directory, and only then report success. Libraries do this for you, and so do SQLite and the other databases.',
    'Agent chưa bao giờ yêu cầu ghi dữ liệu của nó xuống đĩa. `write()` và `close()` để dữ liệu lại trong page cache, tối đa 30 giây cộng với thời gian chờ flusher thức dậy. Còn rename là metadata và đi qua log của XFS, mà log này được database bán hàng đẩy xuống đĩa ở mỗi lần bán. Vì vậy, trong khoảng nửa phút sau mỗi lần lưu, đĩa có tên mới mà không có nội dung phía sau, và cú mất điện đã bắt trúng những máy vừa lưu trong khoảng đó. ext4 có một tấm lưới an toàn cho kiểu ghi này (`auto_da_alloc`), XFS thì không, và không cái nào thay được quy tắc: ghi file tạm trong cùng thư mục, `fsync()` nó, kiểm tra kết quả của mọi lời gọi, `rename()`, `fsync()` thư mục, rồi mới báo thành công. Có thư viện làm sẵn việc này, và SQLite cùng các database khác cũng làm như vậy.',
  ),
};
