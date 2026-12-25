import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { callText, FLUSH_MS, program, saveMs, survivorsText, sweep, sweepRows, type FileSync, type Fs, type Names, type Op, type SavePlan, type Sweep } from './durable';

/**
 * Lab: write a state file so that no power cut can damage it. The learner
 * picks the system calls; the run then cuts the power after every single one,
 * on ext4 and on XFS, and lists what the file can contain after the reboot.
 */

const MIB = 1024 * 1024;
const BYTES = 2 * MIB;
const WRITES = 64;
export const BUDGET_MS = 50;
const NAMES: Names = { dir: '/var/lib/orders', target: '/var/lib/orders/state.json', temp: '/var/lib/orders/.state.json.tmp' };

const SYNCS: readonly FileSync[] = ['none', 'direct', 'each', 'before', 'after'];

export function planFrom(config: LabConfig): SavePlan {
  return {
    method: config.method === 'rename' ? 'rename' : 'in-place',
    fileSync: SYNCS.find((id) => id === config.fileSync) ?? 'none',
    dirSync: config.dirSync === true,
    sameFs: config.tempDir !== 'tmp',
    bytes: BYTES,
    writes: WRITES,
  };
}

const NODES: TraceNode[] = [
  { id: 'app', kind: 'process', label: same('orders'), caption: L('saves its state', 'lưu trạng thái'), position: { x: 0, y: 160 } },
  { id: 'cache', kind: 'cache', label: L('Page cache', 'Page cache'), caption: L('RAM, lost in a power cut', 'RAM, mất khi cúp điện'), position: { x: 260, y: 160 } },
  { id: 'journal', kind: 'queue', label: L('Journal', 'Journal'), caption: L('metadata changes', 'thay đổi metadata'), position: { x: 520, y: 60 } },
  { id: 'disk', kind: 'storage', label: L('Disk', 'Đĩa'), caption: 'state.json · 2 MiB', position: { x: 520, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'app-cache', a: 'app', b: 'cache', label: 'syscall', logical: true },
  { id: 'cache-journal', a: 'cache', b: 'journal', label: 'commit' },
  { id: 'cache-disk', a: 'cache', b: 'disk', label: 'writeback' },
  { id: 'journal-disk', a: 'journal', b: 'disk', label: 'checkpoint' },
];

const crashPanel = (fs: Fs, result: Sweep): StatePanel => ({ id: `crash-${fs}`, nodeId: 'disk', title: fs === 'ext4' ? L('Power cut on ext4, right after…', 'Cúp điện trên ext4, ngay sau…') : L('Power cut on XFS, right after…', 'Cúp điện trên XFS, ngay sau…'), columns: [L('call', 'lời gọi'), L('state.json after the reboot', 'state.json sau khi khởi động lại')], rows: sweepRows(result) });

function simulateSave(config: LabConfig): Trace {
  const plan = planFrom(config);
  const ops = program(plan);
  const results: Record<Fs, Sweep> = { ext4: sweep(ops, 'ext4'), xfs: sweep(ops, 'xfs') };
  const ms = saveMs(plan);
  const names = plan.sameFs ? NAMES : { ...NAMES, temp: '/tmp/.state.json.tmp' };
  const call = (op: Op) => same(callText(op, plan, names).split('\n').join('; '));

  const t = traceBuilder({ id: 'linux-save-lab', title: L('Save a file that survives a power cut', 'Lưu một file sống sót qua cúp điện'), nodes: NODES, links: LINKS, lanes: ['app', 'cache', 'journal', 'disk'] });
  t.phase(L('One save', 'Một lần lưu'));
  if (plan.method === 'in-place') {
    t.hop('app', 'cache', { title: call('truncate'), detail: L('O_TRUNC throws the old content away at once. From here on, the only complete copy is in the memory of this process.', 'O_TRUNC vứt bỏ nội dung cũ ngay lập tức. Từ đây, bản đầy đủ duy nhất nằm trong bộ nhớ của tiến trình này.') });
  } else {
    t.hop('app', 'cache', { title: call('create'), detail: L('The old file stays untouched while the new content goes into a second file.', 'File cũ vẫn nguyên vẹn trong khi nội dung mới được ghi vào một file thứ hai.') });
  }
  const each = plan.fileSync === 'each';
  t.hop('app', 'cache', {
    title: same(`write(7, …, ${BYTES / WRITES}) × ${WRITES}`),
    detail: plan.fileSync === 'direct' ? L('O_DIRECT bypasses the page cache, but not the cache inside the drive, and it does not put the new size or name in the journal. It is about caching, not about durability.', 'O_DIRECT bỏ qua page cache, nhưng không bỏ qua cache bên trong ổ đĩa, và cũng không đưa kích thước hay tên mới vào journal. Nó nói về cache, không nói về độ bền dữ liệu.') : L('Each write() returns as soon as the bytes are in the page cache. Nothing has been promised about the disk.', 'Mỗi write() trả về ngay khi các byte đã nằm trong page cache. Chưa có lời hứa nào về đĩa.'),
  });
  const flushFile = (count: number) =>
    t.hop('cache', 'disk', { status: 'success', duration: Math.max(1, Math.round(count * FLUSH_MS)), title: same(`fsync(7) = 0${count > 1 ? ` × ${count}` : ''}`), detail: L(`Data and size of the file are on stable storage when it returns. Each call costs about ${FLUSH_MS} ms here.`, `Khi nó trả về, dữ liệu và kích thước của file đã nằm trên thiết bị lưu trữ. Mỗi lần gọi tốn khoảng ${FLUSH_MS} ms ở đây.`) });
  const late = plan.method === 'rename' && plan.fileSync === 'after' && plan.sameFs;
  if (each) flushFile(WRITES);
  else if (!late && (plan.fileSync === 'before' || (plan.fileSync === 'after' && plan.method === 'in-place'))) flushFile(1);
  if (plan.method === 'rename') {
    t.hop('app', 'cache', {
      status: plan.sameFs ? 'delivered' : 'error',
      title: call(plan.sameFs ? 'rename' : 'rename-exdev'),
      detail: plan.sameFs ? L('The name switches from the old inode to the new one in a single step. Any process sees either the old file or the new one.', 'Cái tên chuyển từ inode cũ sang inode mới trong một bước duy nhất. Tiến trình nào nhìn vào cũng thấy hoặc file cũ hoặc file mới.') : L('A rename only moves a name inside one filesystem, and `/tmp` is another one. `mv` would fall back to copying, which is a plain in-place write again.', 'rename chỉ chuyển một cái tên trong phạm vi một filesystem, mà `/tmp` lại là filesystem khác. `mv` sẽ quay sang sao chép, tức là lại ghi thẳng vào file như thường.'),
    });
  }
  if (late) flushFile(1);
  if (ops.includes('fsync-dir')) t.hop('cache', 'journal', { status: 'success', duration: FLUSH_MS, title: call('fsync-dir'), detail: L('The directory is a file too. This forces the journal, so the new name is on disk when the call returns.', 'Thư mục cũng là một file. Lời gọi này buộc journal ghi xuống, nên khi nó trả về thì tên mới đã nằm trên đĩa.') });
  t.local('app', { status: ms <= BUDGET_MS ? 'info' : 'error', title: L(`The request waited ${ms} ms for the disk`, `Request đã chờ đĩa ${ms} ms`), detail: L(`The state is saved inside a request, and ${BUDGET_MS} ms is all the team allows for it.`, `Trạng thái được lưu ngay trong một request, và nhóm chỉ cho phép ${BUDGET_MS} ms cho việc này.`) });

  t.phase(L('Cut the power, everywhere', 'Cúp điện, ở mọi thời điểm'));
  for (const fs of ['ext4', 'xfs'] as const) {
    const result = results[fs];
    const bad = result.torn || result.lostAfterReport || !result.reported;
    t.local('disk', {
      status: bad ? 'error' : 'success',
      title: fs === 'ext4' ? L('Crash test on ext4', 'Thử cúp điện trên ext4') : L('Crash test on XFS', 'Thử cúp điện trên XFS'),
      detail: bad
        ? result.torn
          ? L('At least one moment can leave a file that is empty or cut off.', 'Có ít nhất một thời điểm có thể để lại file rỗng hoặc bị cụt.')
          : result.reported
            ? L('The file is always complete, but after "saved" it may still be the old version.', 'File luôn nguyên vẹn, nhưng sau khi báo "đã lưu" nó vẫn có thể là bản cũ.')
            : L('The new version never got its name, so every save is lost.', 'Bản mới không bao giờ nhận được tên của nó, nên lần lưu nào cũng mất.')
        : L('At every moment the file is complete, and once "saved" is reported it is the new version.', 'Ở mọi thời điểm file đều nguyên vẹn, và khi đã báo "đã lưu" thì đó là bản mới.'),
      state: [crashPanel(fs, result)],
    });
  }
  const torn = results.ext4.torn || results.xfs.torn;
  const lost = results.ext4.lostAfterReport || results.xfs.lostAfterReport;
  const { reported } = results.xfs;
  const ok = !torn && !lost && reported && ms <= BUDGET_MS;
  const after = results.xfs.points[results.xfs.points.length - 1]?.states ?? [];
  return t.build(
    {
      ok,
      code: ok ? 'durable' : !reported ? 'not-saved' : torn ? 'torn' : lost ? 'lost' : 'too-slow',
      summary: L(`Waited ${ms} ms. After the last call, a power cut on XFS can leave: ${survivorsText(after).en}.`, `Đã chờ ${ms} ms. Sau lời gọi cuối, cúp điện trên XFS có thể để lại: ${survivorsText(after).vi}.`),
    },
    { ext4Torn: results.ext4.torn, xfsTorn: results.xfs.torn, lostAfterReport: lost, reported, waitedMs: ms },
  );
}

function evaluateSave(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  return [
    { id: 'saved', label: L('The new version gets its name', 'Bản mới nhận được tên của nó'), passed: facts.reported === true },
    { id: 'ext4', label: L('On ext4 the file is never empty or cut off', 'Trên ext4, file không bao giờ rỗng hoặc bị cụt'), passed: facts.ext4Torn === false },
    { id: 'xfs', label: L('On XFS the file is never empty or cut off', 'Trên XFS, file không bao giờ rỗng hoặc bị cụt'), passed: facts.xfsTorn === false },
    { id: 'durable', label: L('Once "saved" is reported, the new version survives', 'Khi đã báo "đã lưu", bản mới sống sót'), passed: facts.reported === true && facts.lostAfterReport === false },
    { id: 'fast', label: L(`A save waits at most ${BUDGET_MS} ms for the disk`, `Mỗi lần lưu chờ đĩa tối đa ${BUDGET_MS} ms`), passed: Number(facts.waitedMs) <= BUDGET_MS, detail: same(`${String(facts.waitedMs)} ms`) },
  ];
}

export const saveLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Choose the system calls so that `state.json` is complete after a power cut at any moment, on ext4 and on XFS, without making the request wait.', 'Chọn các system call sao cho `state.json` luôn nguyên vẹn sau khi cúp điện ở bất kỳ thời điểm nào, trên cả ext4 lẫn XFS, mà không bắt request phải chờ lâu.'),
  brief: L(
    `The \`orders\` service keeps 2 MiB of state in \`/var/lib/orders/state.json\` and saves it with ${WRITES} \`write()\` calls before it answers a request. Half of the servers use ext4, the other half XFS. Each run performs one save and then cuts the power after every single call, listing everything the file can contain after the reboot. The model lets data and metadata reach the disk in any order the filesystem allows.`,
    `Service \`orders\` giữ 2 MiB trạng thái trong \`/var/lib/orders/state.json\` và lưu nó bằng ${WRITES} lời gọi \`write()\` trước khi trả lời request. Một nửa số máy chủ dùng ext4, nửa còn lại dùng XFS. Mỗi lần chạy thực hiện một lần lưu, rồi thử cúp điện sau từng lời gọi một và liệt kê mọi thứ file có thể chứa sau khi khởi động lại. Mô hình cho phép dữ liệu và metadata xuống đĩa theo bất kỳ thứ tự nào mà filesystem cho phép.`,
  ),
  params: [
    { id: 'method', kind: 'select', label: L('How to replace the content', 'Cách thay nội dung'), options: [{ value: 'in-place', label: L('Open state.json with O_TRUNC and write', 'Mở state.json với O_TRUNC rồi ghi') }, { value: 'rename', label: L('Write a temporary file, then rename() it', 'Ghi vào file tạm rồi rename()') }], default: 'in-place' },
    { id: 'tempDir', kind: 'select', label: L('Where the temporary file goes', 'Đặt file tạm ở đâu'), help: L('Only used with rename(). `/tmp` is a tmpfs on these hosts.', 'Chỉ dùng khi có rename(). Trên các máy này `/tmp` là tmpfs.'), options: [{ value: 'tmp', label: same('/tmp') }, { value: 'same', label: same('/var/lib/orders') }], default: 'tmp' },
    { id: 'fileSync', kind: 'select', label: L('Getting the data to disk', 'Đưa dữ liệu xuống đĩa'), options: [{ value: 'none', label: L('Leave it to the kernel', 'Để kernel tự lo') }, { value: 'direct', label: L('Open with O_DIRECT', 'Mở với O_DIRECT') }, { value: 'each', label: L('fsync() after every write()', 'fsync() sau mỗi write()') }, { value: 'before', label: L('One fsync() after the last write()', 'Một fsync() sau write() cuối cùng') }, { value: 'after', label: L('One fsync() at the very end, after rename()', 'Một fsync() ở cuối cùng, sau rename()') }], default: 'none' },
    { id: 'dirSync', kind: 'toggle', label: L('fsync() the directory before reporting "saved"', 'fsync() thư mục trước khi báo "đã lưu"'), default: false },
  ],
  simulate: simulateSave,
  evaluate: evaluateSave,
};
