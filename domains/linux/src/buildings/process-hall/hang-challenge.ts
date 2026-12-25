import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { DEFAULT_PIPE, pipeHolds, runExport, type ExportJob, type PipeRun } from './inspect';

/**
 * Challenge: the export that sleeps. The parent reads the child's stdout to
 * the end before it looks at stderr. Tonight the child has far more warnings
 * than a pipe can hold, so it blocks in write(2) while the parent blocks in
 * read(3): two processes, each waiting for the other, no CPU used.
 */

const PARENT = 4410;
const CHILD = 4417;
const PIPE_OUT = 88_213;
const PIPE_ERR = 88_214;
const ROWS_PER_S = 2000;
/** The largest pipe an unprivileged process may ask for (fs.pipe-max-size). */
const PIPE_MAX = 1_048_576;

const warning = (row: number) => `warning: SKU ${String(100_000 + row)}: no Vietnamese title in catalogue 2026-12, falling back to the English title of product\n`;
const TONIGHT: ExportJob = { rows: 48_000, warns: (row) => (row * 31) % 120 < 31, warningBytes: warning(0).length };
/** The night before: the new language had not been switched on. */
const YESTERDAY: ExportJob = { ...TONIGHT, warns: (row) => row % 160 === 0 };

interface Setup {
  capacity: number;
  drains: boolean;
  nofile: number;
  nice: number;
}
const BROKEN: Setup = { capacity: DEFAULT_PIPE, drains: false, nofile: 1024, nice: 0 };

const runSetup = (setup: Setup, job: ExportJob = TONIGHT): PipeRun => runExport(job, setup.capacity, setup.drains);

// --- Diagnostics ---------------------------------------------------------------------------------

/** Seconds the child has really worked: it stops at the row where it blocks. */
const busySeconds = (run: PipeRun) => Math.max(1, Math.round(run.rowsDone / ROWS_PER_S));

function psText(): string {
  const run = runSetup(BROKEN);
  const cpu = `00:00:${String(busySeconds(run)).padStart(2, '0')}`;
  return [
    `$ ps -o pid,ppid,stat,wchan:12,etime,time,args -p ${PARENT},${CHILD}`,
    '    PID    PPID STAT WCHAN            ELAPSED     TIME COMMAND',
    `   ${PARENT}       1 Ss   ${(run.finished ? '-' : 'pipe_read').padEnd(12)}    06:41:12 00:00:01 python3 /opt/export/run.py`,
    `   ${CHILD}    ${PARENT} S    ${(run.finished ? '-' : 'pipe_write').padEnd(12)}    06:41:11 ${cpu} /opt/export/catalog-export --lang vi`,
  ].join('\n');
}

function straceText(): string {
  const run = runSetup(BROKEN);
  let row = run.rowsDone;
  while (!TONIGHT.warns(row)) row += 1;
  return [
    `$ sudo timeout 10 strace -p ${CHILD}`,
    `strace: Process ${CHILD} attached`,
    `write(2, ${JSON.stringify(warning(row).slice(0, 32))}..., ${TONIGHT.warningBytes}strace: Process ${CHILD} detached`,
    ' <detached ...>',
    `$ sudo timeout 10 strace -p ${PARENT}`,
    `strace: Process ${PARENT} attached`,
    `read(3, strace: Process ${PARENT} detached`,
    ' <detached ...>',
  ].join('\n');
}

const fdText = () =>
  [
    `$ sudo ls -l /proc/${CHILD}/fd | awk 'NR > 1 { print $9, $10, $11 }'`,
    '0 -> /dev/null',
    `1 -> pipe:[${PIPE_OUT}]`,
    `2 -> pipe:[${PIPE_ERR}]`,
    `$ sudo ls -l /proc/${PARENT}/fd | awk 'NR > 1 { print $9, $10, $11 }'`,
    '0 -> /dev/null',
    '1 -> socket:[88190]',
    '2 -> socket:[88190]',
    `3 -> pipe:[${PIPE_OUT}]`,
    '4 -> /srv/exports/catalog-vi.csv',
    `5 -> pipe:[${PIPE_ERR}]`,
  ].join('\n');

const limitsText = (setup: Setup) => [`$ grep -E 'open files|pending' /proc/${CHILD}/limits`, `Max open files            ${String(setup.nofile).padEnd(20)} 524288               files     `, 'Max pending signals       31432                31432                signals   ', `$ sudo ls /proc/${CHILD}/fd | wc -l`, '3'].join('\n');

const codeText = () =>
  ['$ grep -n -A7 Popen /opt/export/run.py', "12:p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)", '13-for line in p.stdout:', '14-    out.write(line)', '15-code = p.wait()', '16-warnings = p.stderr.read()', '17-log.info("export finished, status %d, %d warnings", code, warnings.count("\\n"))', '18-if code != 0:', '19-    raise SystemExit(code)'].join('\n');

function journalText(): string {
  const last = runSetup(BROKEN, YESTERDAY);
  const now = runSetup(BROKEN);
  return [
    '$ journalctl -u catalog-export --since yesterday -o cat',
    'Starting catalog-export.service - Nightly catalogue export...',
    ...(last.finished ? [`export finished, status 0, ${last.warnings} warnings`, 'Finished catalog-export.service - Nightly catalogue export.'] : []),
    'Starting catalog-export.service - Nightly catalogue export...',
    ...(now.finished ? [`export finished, status 0, ${now.warnings} warnings`] : []),
    '$ wc -l < /srv/exports/catalog-vi.csv',
    String(now.rowsDone),
  ].join('\n');
}

// --- Trace ---------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'child', kind: 'process', label: same('catalog-export'), caption: `PID ${CHILD}`, position: { x: 0, y: 160 } },
  { id: 'out', kind: 'queue', label: L('stdout pipe', 'pipe stdout'), caption: `pipe:[${PIPE_OUT}]`, position: { x: 260, y: 60 } },
  { id: 'err', kind: 'queue', label: L('stderr pipe', 'pipe stderr'), caption: `pipe:[${PIPE_ERR}]`, position: { x: 260, y: 260 } },
  { id: 'parent', kind: 'process', label: same('run.py'), caption: `PID ${PARENT}`, position: { x: 520, y: 160 } },
  { id: 'file', kind: 'storage', label: same('catalog-vi.csv'), caption: '/srv/exports', position: { x: 780, y: 160 } },
];
const LINKS: TraceLink[] = [
  { id: 'child-out', a: 'child', b: 'out', label: 'write(1)' },
  { id: 'child-err', a: 'child', b: 'err', label: 'write(2)' },
  { id: 'out-parent', a: 'out', b: 'parent', label: 'read(3)' },
  { id: 'err-parent', a: 'err', b: 'parent', label: 'read(5)' },
  { id: 'parent-file', a: 'parent', b: 'file', label: 'write(4)' },
];

function exportTrace(setup: Setup, id: string, applied?: LocalizedText): Trace {
  const run = runSetup(setup);
  const room = pipeHolds(setup.capacity, TONIGHT.warningBytes);
  const t = traceBuilder({ id, title: L('The export that sleeps', 'Tiến trình export ngủ quên'), nodes: NODES, links: LINKS, lanes: ['child', 'out', 'err', 'parent', 'file'] });
  if (applied) {
    t.phase(L('Your change', 'Thay đổi của bạn'));
    t.local('parent', { title: L('The job is started again', 'Job được chạy lại'), detail: applied });
  }
  t.phase(L('Rows and warnings', 'Các dòng và cảnh báo'));
  t.hop('child', 'out', { title: L('Rows go to stdout', 'Các dòng đi ra stdout'), detail: L(`${TONIGHT.rows} products, one CSV line each.`, `${TONIGHT.rows} sản phẩm, mỗi sản phẩm một dòng CSV.`) });
  t.hop('out', 'parent', { title: L('The parent reads them as they come', 'Tiến trình cha đọc ngay khi có'), detail: L('This pipe never fills up, because somebody is emptying it.', 'Pipe này không bao giờ đầy, vì có người đang hút nó đi.') });
  t.hop('parent', 'file', { title: L('And writes them to the file', 'Rồi ghi vào file'), detail: L('So far the export looks healthy and the file grows.', 'Tới đây export trông vẫn khoẻ và file vẫn lớn dần.') });
  t.hop('child', 'err', {
    status: run.finished ? 'delivered' : 'error',
    title: L(`${run.warnings} warnings of ${TONIGHT.warningBytes} bytes`, `${run.warnings} cảnh báo, mỗi cái ${TONIGHT.warningBytes} byte`),
    detail: setup.drains ? L('Somebody reads this pipe too, so it never fills up.', 'Pipe này cũng có người đọc, nên không bao giờ đầy.') : L(`Nobody reads this pipe yet. It has ${setup.capacity} bytes in ${setup.capacity / 4096} pages, enough for ${room} of these lines.`, `Chưa có ai đọc pipe này. Nó có ${setup.capacity} byte trong ${setup.capacity / 4096} page, đủ cho ${room} dòng như vậy.`),
    state: [{ id: 'pipe', nodeId: 'err', title: L('stderr pipe', 'pipe stderr'), rows: [{ label: L('capacity', 'sức chứa'), value: `${setup.capacity} B` }, { label: L('waiting inside', 'đang nằm bên trong'), value: L(`${run.buffered} warnings`, `${run.buffered} cảnh báo`), changed: true }] }],
  });
  if (run.finished) {
    t.hop('err', 'parent', { status: 'success', title: L('Warnings collected', 'Đã nhận các cảnh báo'), detail: L('The child exits, both pipes reach end of file, and the parent reaps it.', 'Tiến trình con thoát, cả hai pipe đều hết dữ liệu, và tiến trình cha thu dọn nó.') });
    t.hop('parent', 'file', { status: 'success', title: L(`${run.rowsDone} rows, status 0`, `${run.rowsDone} dòng, status 0`), detail: L('The export takes less than half a minute.', 'Việc export mất chưa tới nửa phút.') });
  } else {
    t.phase(L('Nothing moves', 'Không gì chuyển động'));
    t.local('child', { status: 'error', duration: 100, title: L('Child: asleep in write(2)', 'Con: ngủ trong write(2)'), detail: L(`At row ${run.rowsDone} the next warning does not fit. A write to a full pipe blocks until somebody reads.`, `Tới dòng ${run.rowsDone}, cảnh báo kế tiếp không còn chỗ. Ghi vào một pipe đã đầy sẽ bị chặn cho tới khi có ai đó đọc.`), state: [{ id: 'child-state', nodeId: 'child', title: same(`/proc/${CHILD}`), rows: [{ label: 'State', value: 'S (sleeping)' }, { label: 'wchan', value: 'pipe_write' }] }] });
    t.local('parent', { status: 'error', duration: 1000, title: L('Parent: asleep in read(3)', 'Cha: ngủ trong read(3)'), detail: L('It waits for the next row or the end of stdout. Neither can come from a child that is blocked. Its line 16, which would empty the other pipe, is never reached.', 'Nó chờ dòng kế tiếp hoặc điểm kết thúc của stdout. Tiến trình con đang bị chặn thì không cho ra được cái nào. Dòng 16, dòng sẽ hút pipe kia, không bao giờ được chạy tới.'), state: [{ id: 'parent-state', nodeId: 'parent', title: same(`/proc/${PARENT}`), rows: [{ label: 'State', value: 'S (sleeping)' }, { label: 'wchan', value: 'pipe_read' }] }] });
  }
  return t.build(
    { ok: run.finished, code: run.finished ? 'exported' : 'deadlock', summary: run.finished ? L(`All ${run.rowsDone} rows exported, ${run.warnings} warnings logged.`, `Đã export đủ ${run.rowsDone} dòng, ghi nhận ${run.warnings} cảnh báo.`) : L(`Stuck after ${run.rowsDone} of ${TONIGHT.rows} rows, with ${run.buffered} unread warnings.`, `Kẹt sau ${run.rowsDone} trên ${TONIGHT.rows} dòng, với ${run.buffered} cảnh báo chưa ai đọc.`) },
    { rowsDone: run.rowsDone, buffered: run.buffered, warnings: run.warnings, room },
  );
}

type FixId = 'renice' | 'nofile' | 'pipe-size' | 'timeout' | 'drain';

const FIXES: Record<FixId, { setup: Setup; label: LocalizedText; applied: LocalizedText; feedback: LocalizedText }> = {
  renice: {
    setup: { ...BROKEN, nice: -10 },
    label: L('Give the job more CPU: `renice -n -10` on both processes', 'Cho job thêm CPU: `renice -n -10` cho cả hai tiến trình'),
    applied: L('Both processes now have nice -10.', 'Cả hai tiến trình giờ có nice -10.'),
    feedback: L('Priority matters only to a process that wants to run. Both are asleep (state S) and have used a few seconds of CPU in almost seven hours. The scheduler has nothing to give them.', 'Độ ưu tiên chỉ có ý nghĩa với tiến trình đang muốn chạy. Cả hai đều đang ngủ (trạng thái S) và mới dùng vài giây CPU trong gần bảy giờ. Bộ lập lịch không có gì để cho chúng.'),
  },
  nofile: {
    setup: { ...BROKEN, nofile: 65_536 },
    label: L('Raise the descriptor limit: `LimitNOFILE=65536` in the unit', 'Tăng giới hạn descriptor: `LimitNOFILE=65536` trong unit'),
    applied: L('The unit now allows 65536 open files.', 'Unit giờ cho phép mở 65536 file.'),
    feedback: L('The child has 3 descriptors open out of 1024. Running out of them gives an error (EMFILE) at once, not a silent wait. The limit has nothing to do with how much one pipe can hold.', 'Tiến trình con đang mở 3 descriptor trên 1024. Nếu cạn thì sẽ có lỗi (EMFILE) ngay, chứ không phải im lặng chờ. Giới hạn này không liên quan gì tới việc một pipe chứa được bao nhiêu.'),
  },
  'pipe-size': {
    setup: { ...BROKEN, capacity: PIPE_MAX },
    label: L('Make the stderr pipe bigger: `fcntl(fd, F_SETPIPE_SZ, 1048576)`, the maximum', 'Mở rộng pipe stderr: `fcntl(fd, F_SETPIPE_SZ, 1048576)`, mức tối đa'),
    applied: L('The stderr pipe now holds 1 MiB, the largest size fs.pipe-max-size allows by default.', 'Pipe stderr giờ chứa được 1 MiB, mức lớn nhất mà fs.pipe-max-size cho phép theo mặc định.'),
    feedback: L(`You found the full pipe. A pipe of 1 MiB holds ${pipeHolds(PIPE_MAX, TONIGHT.warningBytes)} of these lines, and tonight there are ${runExport(TONIGHT, PIPE_MAX, true).warnings}. It gets further and then sleeps in the same place. A bigger buffer moves the day of the failure; only a reader removes it.`, `Bạn đã tìm ra pipe bị đầy. Một pipe 1 MiB chứa ${pipeHolds(PIPE_MAX, TONIGHT.warningBytes)} dòng như vậy, còn tối nay có ${runExport(TONIGHT, PIPE_MAX, true).warnings}. Nó đi xa hơn rồi lại ngủ ở đúng chỗ đó. Buffer lớn hơn chỉ dời ngày hỏng; phải có người đọc thì mới hết.`),
  },
  timeout: {
    setup: BROKEN,
    label: L('Set `TimeoutStartSec=1h` and `Restart=on-failure`, so that systemd kills a stuck run and tries again', 'Đặt `TimeoutStartSec=1h` và `Restart=on-failure`, để systemd kill lần chạy bị kẹt rồi thử lại'),
    applied: L('systemd killed the stuck run after an hour and started a new one.', 'systemd đã kill lần chạy bị kẹt sau một giờ và khởi động lần mới.'),
    feedback: L('A time limit is worth having: the next hang will be noticed within an hour instead of in the morning. But the new run reads the same catalogue, prints the same warnings and stops at the same row, again and again.', 'Giới hạn thời gian là thứ đáng có: lần treo sau sẽ được phát hiện trong một giờ thay vì tới sáng. Nhưng lần chạy mới đọc cùng catalogue, in cùng cảnh báo và dừng ở đúng dòng đó, hết lần này tới lần khác.'),
  },
  drain: {
    setup: { ...BROKEN, drains: true },
    label: L('Read both pipes at the same time in `run.py`: a thread that reads `p.stderr`, or `p.communicate()`', 'Đọc cả hai pipe cùng lúc trong `run.py`: một thread đọc `p.stderr`, hoặc `p.communicate()`'),
    applied: L('run.py now has a thread that empties stderr while the main loop reads stdout.', 'run.py giờ có một thread hút stderr trong khi vòng lặp chính đọc stdout.'),
    feedback: L('Now somebody is always reading what the child writes, so it can never block for good, however many warnings there are. Sending stderr to a file or to the journal would work as well: a file does not fill up after 64 KiB.', 'Giờ lúc nào cũng có người đọc những gì tiến trình con ghi ra, nên nó không thể bị chặn mãi, dù có bao nhiêu cảnh báo. Cho stderr ra file hoặc ra journal cũng được: file không đầy sau 64 KiB.'),
  },
};
const FIX_IDS = Object.keys(FIXES) as FixId[];

export const sleepingExport: ChallengeDefinition = {
  brief: L(
    'The nightly catalogue export normally takes half a minute. Tonight it started at 01:00 and at 07:41 it is still "activating". The CPU is idle, memory and disk are fine, and nothing is logged. The program has not been changed for a year; the only news is that the shop switched on Vietnamese yesterday. The partners need the file at 09:00.',
    'Việc export catalogue hằng đêm bình thường mất nửa phút. Đêm nay nó bắt đầu lúc 01:00, và tới 07:41 vẫn còn "activating". CPU rảnh, bộ nhớ và đĩa đều ổn, và không có dòng log nào. Chương trình đã một năm không đổi; điều mới duy nhất là hôm qua cửa hàng bật tiếng Việt. Các đối tác cần file lúc 09:00.',
  ),
  objective: L(`The export finishes with all ${TONIGHT.rows} rows, tonight and on every night with as many warnings as it likes.`, `Export chạy xong với đủ ${TONIGHT.rows} dòng, đêm nay và mọi đêm khác, dù có bao nhiêu cảnh báo.`),
  symptom: () => exportTrace(BROKEN, 'linux-sleeping-export'),
  diagnostics: [
    { id: 'ps', label: L('State, wait channel and CPU time', 'Trạng thái, wait channel và thời gian CPU'), command: 'ps -o pid,ppid,stat,wchan:12,etime,time,args', run: psText },
    { id: 'strace', label: L('Which call is each process in?', 'Mỗi tiến trình đang ở lời gọi nào?'), command: 'timeout 10 strace -p PID', run: straceText },
    { id: 'fds', label: L('What the descriptors point to', 'Các descriptor trỏ tới đâu'), command: 'ls -l /proc/PID/fd', run: fdText },
    { id: 'limits', label: L('Limits and open descriptors', 'Giới hạn và descriptor đang mở'), command: 'cat /proc/PID/limits', run: () => limitsText(BROKEN) },
    { id: 'journal', label: L('The journal, and rows written so far', 'Journal, và số dòng đã ghi'), command: 'journalctl -u catalog-export; wc -l', run: journalText },
    { id: 'code', label: L('How run.py starts the child', 'run.py khởi động tiến trình con ra sao'), command: 'grep -n -A7 Popen run.py', run: codeText },
  ],
  fixes: FIX_IDS.map((id) => ({ id, label: FIXES[id].label })),
  attempt(fixId) {
    const id = FIX_IDS.find((candidate) => candidate === fixId);
    if (!id) return { solved: false, trace: exportTrace(BROKEN, 'linux-sleeping-export'), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const fix = FIXES[id];
    const trace = exportTrace(fix.setup, `linux-sleeping-export-${id}`, fix.applied);
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('Hours of elapsed time and seconds of CPU time: the processes are not slow, they are waiting. `WCHAN` and `strace -p` say in which call.', 'Nhiều giờ trôi qua mà chỉ có vài giây CPU: các tiến trình không chậm, chúng đang chờ. `WCHAN` và `strace -p` cho biết chờ ở lời gọi nào.'),
    L('Match the numbers in `pipe:[…]` on both sides. Who should be reading what the child is trying to write, and what is that process doing instead?', 'Hãy ghép các con số trong `pipe:[…]` ở hai phía. Ai đáng lẽ phải đọc thứ mà tiến trình con đang cố ghi, và tiến trình đó đang làm gì?'),
    L('A pipe holds 64 KiB by default. Multiply the size of one warning by the number of products without a Vietnamese title, and look at which line of `run.py` would read them.', 'Mặc định một pipe chứa 64 KiB. Hãy nhân kích thước một cảnh báo với số sản phẩm chưa có tên tiếng Việt, rồi xem dòng nào của `run.py` sẽ đọc chúng.'),
  ],
  solution: L(
    `The child writes to two pipes, and the parent empties only one. It reads stdout to the end, and only then looks at stderr. As long as the warnings fit into the pipe, 64 KiB, that works, and it did for a year. With Vietnamese switched on there are thousands of them. After ${runSetup(BROKEN).buffered} lines the pipe is full, the child sleeps in \`write(2)\`, stdout stays silent, and the parent sleeps in \`read(3)\` forever. Nothing is broken enough to report an error. The way to see it is to ask the kernel instead of the log: \`ps\` shows two sleepers with no CPU time, \`strace -p\` shows the call, \`/proc/PID/fd\` shows that both ends belong to the same pipe. The rule behind the fix: whoever creates a pipe must make sure that somebody reads it, all the time. The Python manual warns of exactly this for \`stdout=PIPE\` with \`stderr=PIPE\` and recommends \`communicate()\`.`,
    `Tiến trình con ghi vào hai pipe, còn tiến trình cha chỉ hút một. Nó đọc stdout tới hết rồi mới nhìn tới stderr. Chừng nào các cảnh báo còn vừa trong pipe, 64 KiB, thì vẫn chạy, và đã chạy suốt một năm. Khi bật tiếng Việt thì có tới hàng nghìn cảnh báo. Sau ${runSetup(BROKEN).buffered} dòng, pipe đầy, tiến trình con ngủ trong \`write(2)\`, stdout im lặng, và tiến trình cha ngủ mãi trong \`read(3)\`. Không có gì hỏng tới mức phải báo lỗi. Muốn thấy được thì phải hỏi kernel thay vì hỏi log: \`ps\` cho thấy hai tiến trình đang ngủ và không tốn CPU, \`strace -p\` cho thấy lời gọi, \`/proc/PID/fd\` cho thấy hai đầu thuộc cùng một pipe. Quy tắc đằng sau cách sửa: ai tạo ra pipe thì phải bảo đảm luôn có người đọc nó. Tài liệu Python cảnh báo đúng chuyện này khi dùng \`stdout=PIPE\` cùng \`stderr=PIPE\`, và khuyên dùng \`communicate()\`.`,
  ),
};
