import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { lsLine } from './shell';

/**
 * Challenge: the backup that always succeeds. A cron job runs
 * `pg_dump … | gzip > "$OUT"` and uploads the result. Since the database
 * password was rotated, pg_dump fails every night, but a pipeline's exit
 * status is the status of its last command, and gzip happily compresses
 * nothing into a valid 20-byte file. The script exits 0, the monitor stays
 * green, and empty backups are uploaded.
 *
 * The script is interpreted by a tiny model of bash's rules for pipelines,
 * `set -e`, `set -o pipefail` and `||`; every diagnostic prints from it.
 */

export interface ScriptOptions {
  errexit: boolean;
  nounset: boolean;
  pipefail: boolean;
  /** `… | gzip > "$OUT" || exit 1` */
  orExit: boolean;
  /** `[ -s "$OUT" ] || exit 1` before the upload */
  sizeGuard: boolean;
  /** `pg_dump … 2>&1 | gzip` */
  mergeStderr: boolean;
}

const BROKEN: ScriptOptions = { errexit: false, nounset: false, pipefail: false, orExit: false, sizeGuard: false, mergeStderr: false };

const SCRIPT = '/usr/local/bin/nightly-backup.sh';
const DB_HOST = 'db.internal';
const DB_ADDR = '10.0.2.15';
const BUCKET = 's3://shop-backups/';
const DUMP_BYTES = 48_213_552;
const DUMP_GZ_BYTES = 9_118_407;
/** gzip of empty input: 10-byte header, a 2-byte empty deflate block, CRC32 and size. */
const EMPTY_GZ_BYTES = 20;
const PG_ERROR = `pg_dump: error: connection to server at "${DB_HOST}" (${DB_ADDR}), port 5432 failed: FATAL:  password authentication failed for user "backup"`;
const ROTATED_ON = 14;
const TONIGHT = 22;

/** The `set` line as it would be written, e.g. `set -euo pipefail`. */
function setLine(options: ScriptOptions): string | undefined {
  const letters = `${options.errexit ? 'e' : ''}${options.nounset ? 'u' : ''}`;
  if (!letters && !options.pipefail) return undefined;
  if (!options.pipefail) return `set -${letters}`;
  return letters ? `set -${letters}o pipefail` : 'set -o pipefail';
}

export function scriptText(options: ScriptOptions): string {
  const lines = ['#!/bin/bash', '# Dump the shop database and upload it to S3. Run by cron at 02:30.'];
  const set = setLine(options);
  if (set) lines.push(set);
  lines.push('OUT=/var/backups/shop-$(date +%F).sql.gz');
  lines.push(`pg_dump -h ${DB_HOST} -U backup shop ${options.mergeStderr ? '2>&1 ' : ''}| gzip > "$OUT"${options.orExit ? ' || exit 1' : ''}`);
  if (options.sizeGuard) lines.push('[ -s "$OUT" ] || exit 1');
  lines.push(`aws s3 cp "$OUT" ${BUCKET}`);
  lines.push('echo "backup ok: $OUT"');
  return lines.join('\n');
}

const day = (night: number) => String(night).padStart(2, '0');
const outFile = (night: number) => `/var/backups/shop-2026-12-${day(night)}.sql.gz`;

export interface RunResult {
  night: number;
  pgStatus: number;
  gzipStatus: number;
  pipelineStatus: number;
  gzBytes: number;
  uploaded: boolean;
  exitStatus: number;
  /** What ends up in /var/log/backup.log (stdout and stderr, in order). */
  log: string[];
  /** What `bash -x` prints, interleaved with the output. */
  xtrace: string[];
  stoppedBy?: 'errexit' | 'or-exit' | 'size-guard';
}

export function runScript(options: ScriptOptions, night: number): RunResult {
  const authOk = night < ROTATED_ON;
  const out = outFile(night);
  const log: string[] = [];
  const xtrace: string[] = [];
  const set = setLine(options);
  if (set) xtrace.push(`+ ${set}`);
  xtrace.push('++ date +%F', `+ OUT=${out}`, `+ pg_dump -h ${DB_HOST} -U backup shop`, '+ gzip');

  const pgStatus = authOk ? 0 : 1;
  const pgStdout = authOk ? DUMP_BYTES : 0;
  const pgStderr = authOk ? '' : PG_ERROR;
  if (pgStderr && !options.mergeStderr) {
    log.push(pgStderr);
    xtrace.push(pgStderr);
  }
  const gzipInput = pgStdout + (options.mergeStderr && pgStderr ? pgStderr.length + 1 : 0);
  // The dump compresses to a known size; a short error line barely compresses at all.
  const gzBytes = gzipInput === 0 ? EMPTY_GZ_BYTES : pgStdout > 0 ? DUMP_GZ_BYTES : EMPTY_GZ_BYTES + Math.ceil(gzipInput * 0.8);
  const gzipStatus = 0;
  const pipelineStatus = options.pipefail ? ([gzipStatus, pgStatus].find((status) => status !== 0) ?? 0) : gzipStatus;

  const stop = (status: number, by: RunResult['stoppedBy']): RunResult => ({ night, pgStatus, gzipStatus, pipelineStatus, gzBytes, uploaded: false, exitStatus: status, log, xtrace, stoppedBy: by });

  if (pipelineStatus !== 0 && options.orExit) {
    xtrace.push('+ exit 1');
    return stop(1, 'or-exit');
  }
  if (pipelineStatus !== 0 && options.errexit) return stop(pipelineStatus, 'errexit');
  if (options.sizeGuard) {
    xtrace.push(`+ '[' -s ${out} ']'`);
    if (gzBytes === 0) {
      xtrace.push('+ exit 1');
      return stop(1, 'size-guard');
    }
  }
  const upload = `upload: ..${out} to ${BUCKET}${out.split('/').pop() ?? ''}`;
  xtrace.push(`+ aws s3 cp ${out} ${BUCKET}`, upload, `+ echo 'backup ok: ${out}'`, `backup ok: ${out}`);
  log.push(upload, `backup ok: ${out}`);
  return { night, pgStatus, gzipStatus, pipelineStatus, gzBytes, uploaded: true, exitStatus: 0, log, xtrace };
}

// --- Trace -----------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'cron', kind: 'service', label: same('cron'), caption: '30 2 * * *', position: { x: 0, y: 40 } },
  { id: 'script', kind: 'process', label: L('Backup script', 'Script backup'), caption: 'nightly-backup.sh', position: { x: 0, y: 220 } },
  { id: 'pgdump', kind: 'process', label: same('pg_dump'), caption: '-h db.internal', position: { x: 220, y: 140 } },
  { id: 'gzip', kind: 'process', label: same('gzip'), caption: '> $OUT', position: { x: 220, y: 300 } },
  { id: 'db', kind: 'database', label: L('Shop database', 'Cơ sở dữ liệu shop'), caption: `${DB_ADDR}:5432`, position: { x: 440, y: 140 } },
  { id: 'backups', kind: 'storage', label: same('/var/backups'), caption: L('local disk', 'đĩa cục bộ'), position: { x: 440, y: 300 } },
  { id: 's3', kind: 'storage', label: same('S3'), caption: 'shop-backups', position: { x: 220, y: 440 } },
  { id: 'monitor', kind: 'service', label: L('Monitoring', 'Giám sát'), caption: 'status.example.com', position: { x: 220, y: 0 } },
];

const LINKS: TraceLink[] = [
  { id: 'cron-script', a: 'cron', b: 'script', label: 'fork/exec', logical: true },
  { id: 'script-pgdump', a: 'script', b: 'pgdump', label: 'fork/exec', logical: true },
  { id: 'script-gzip', a: 'script', b: 'gzip', label: 'fork/exec', logical: true },
  { id: 'pgdump-db', a: 'pgdump', b: 'db', label: 'TCP 5432' },
  { id: 'pgdump-gzip', a: 'pgdump', b: 'gzip', label: 'pipe' },
  { id: 'gzip-backups', a: 'gzip', b: 'backups', label: L('write', 'ghi') },
  { id: 'script-s3', a: 'script', b: 's3', label: 'HTTPS' },
  { id: 'cron-monitor', a: 'cron', b: 'monitor', label: 'HTTPS ping' },
];

function traceNight(t: TraceBuilder, options: ScriptOptions, night: number): RunResult {
  const run = runScript(options, night);
  t.phase(L(`Night of Dec ${night}, 02:30`, `Đêm ${night}/12, 02:30`));
  t.hop('cron', 'script', {
    duration: 2,
    title: same(`${SCRIPT} >> /var/log/backup.log 2>&1`),
    detail: L('cron starts the script. Its output is appended to a log file; only its exit status decides whether the monitor is pinged.', 'cron khởi động script. Output của nó được ghi nối vào một file log; chỉ exit status của nó quyết định có ping tới hệ thống giám sát hay không.'),
  });
  t.hop('pgdump', 'db', {
    duration: 20,
    status: run.pgStatus === 0 ? 'delivered' : 'error',
    title: run.pgStatus === 0 ? L('Connected as backup', 'Đã kết nối với user backup') : same('FATAL: password authentication failed'),
    detail:
      run.pgStatus === 0
        ? L('pg_dump streams the whole database as SQL.', 'pg_dump xuất toàn bộ cơ sở dữ liệu ra dạng SQL.')
        : L(
            `The password in ~/.pgpass is the old one. pg_dump prints the error on stderr${options.mergeStderr ? ', which 2>&1 sends into the pipe,' : ''} and exits with status 1, having written nothing on stdout.`,
            `Mật khẩu trong ~/.pgpass là mật khẩu cũ. pg_dump in lỗi ra stderr${options.mergeStderr ? ', mà 2>&1 lại đẩy vào pipe,' : ''} rồi thoát với status 1, không ghi gì ra stdout.`,
          ),
  });
  t.hop('pgdump', 'gzip', {
    duration: run.pgStatus === 0 ? 4000 : 1,
    title: L(`${run.pgStatus === 0 ? DUMP_BYTES : options.mergeStderr ? PG_ERROR.length + 1 : 0} bytes through the pipe`, `${run.pgStatus === 0 ? DUMP_BYTES : options.mergeStderr ? PG_ERROR.length + 1 : 0} byte qua pipe`),
    detail: L('When pg_dump exits, the pipe reaches end-of-file and gzip finishes whatever it received.', 'Khi pg_dump thoát, pipe gặp end-of-file và gzip hoàn tất phần dữ liệu nó đã nhận.'),
  });
  t.hop('gzip', 'backups', {
    duration: 2,
    title: same(`${outFile(night).split('/').pop() ?? ''}: ${run.gzBytes} bytes`),
    detail:
      run.pgStatus === 0
        ? L('A real backup.', 'Một bản backup thật.')
        : L(`gzip exits 0: compressing ${options.mergeStderr ? 'an error message' : 'nothing'} is not an error. The result is a valid gzip file of ${run.gzBytes} bytes.`, `gzip thoát với 0: nén ${options.mergeStderr ? 'một thông báo lỗi' : 'dữ liệu rỗng'} không phải là lỗi. Kết quả là một file gzip hợp lệ dài ${run.gzBytes} byte.`),
  });
  t.local('script', {
    title: same(`PIPESTATUS=(${run.pgStatus} ${run.gzipStatus})  $?=${run.pipelineStatus}`),
    detail: run.stoppedBy
      ? L(
          { errexit: `The pipeline's status is ${run.pipelineStatus}, so set -e stops the script with that status.`, 'or-exit': 'The pipeline failed, so || exit 1 runs.', 'size-guard': 'The file is empty, so the guard exits.' }[run.stoppedBy],
          { errexit: `Status của pipeline là ${run.pipelineStatus}, nên set -e dừng script với status đó.`, 'or-exit': 'Pipeline thất bại, nên || exit 1 được chạy.', 'size-guard': 'File rỗng, nên phép kiểm tra cho script thoát.' }[run.stoppedBy],
        )
      : L(
          `The pipeline's status is ${run.pipelineStatus}${options.pipefail ? '' : ", the status of gzip, its last command"}${options.sizeGuard ? `, and [ -s ] passes because the file is ${run.gzBytes} bytes, not empty` : ''}, so the script carries on.`,
          `Status của pipeline là ${run.pipelineStatus}${options.pipefail ? '' : ', tức status của gzip, lệnh cuối cùng của nó'}${options.sizeGuard ? `, và [ -s ] vẫn qua vì file dài ${run.gzBytes} byte, không rỗng` : ''}, nên script chạy tiếp.`,
        ),
    status: run.stoppedBy ? 'success' : run.pipelineStatus === 0 && run.pgStatus !== 0 ? 'error' : 'info',
  });
  if (run.uploaded) {
    t.hop('script', 's3', {
      duration: 30,
      status: run.pgStatus === 0 ? 'delivered' : 'error',
      title: same(`aws s3 cp → ${run.gzBytes} bytes`),
      detail: run.pgStatus === 0 ? L('The backup is uploaded.', 'Bản backup được tải lên.') : L('An empty backup replaces nothing and protects nothing, but it looks like any other upload.', 'Một bản backup rỗng chẳng bảo vệ được gì, nhưng trông chẳng khác gì mọi lần upload khác.'),
    });
  }
  if (run.exitStatus === 0) {
    t.hop('cron', 'monitor', {
      duration: 5,
      status: run.pgStatus === 0 ? 'success' : 'error',
      title: L('exit 0 → ping: green', 'exit 0 → ping: xanh'),
      detail: L('The crontab line ends with && curl … /ping/shop-backup, so a zero status turns the dashboard green.', 'Dòng crontab kết thúc bằng && curl … /ping/shop-backup, nên status bằng 0 làm bảng điều khiển chuyển xanh.'),
    });
  } else {
    t.local('monitor', {
      status: 'success',
      wait: 1000,
      title: L(`exit ${run.exitStatus} → no ping: alert`, `exit ${run.exitStatus} → không ping: cảnh báo`),
      detail: L('No ping arrives, so the monitor alerts the on-call engineer. That is exactly what should happen when a backup fails.', 'Không có ping nào tới, nên hệ thống giám sát cảnh báo kỹ sư trực. Đó đúng là điều phải xảy ra khi backup thất bại.'),
    });
  }
  return run;
}

function backupTrace(options: ScriptOptions, id: string): Trace {
  const t = traceBuilder({ id, title: L('The backup that always succeeds', 'Bản backup lúc nào cũng thành công'), nodes: NODES, links: LINKS });
  const tonight = traceNight(t, options, TONIGHT);
  const control = traceNight(t, options, ROTATED_ON - 1);
  const honest = tonight.exitStatus !== 0 && !tonight.uploaded;
  const stillWorks = control.exitStatus === 0 && control.uploaded && control.gzBytes === DUMP_GZ_BYTES;
  const ok = honest && stillWorks;
  return t.build(
    {
      ok,
      code: honest ? 'failure-reported' : 'failure-hidden',
      summary: L(
        `Tonight: pg_dump ${tonight.pgStatus}, script exit ${tonight.exitStatus}, ${tonight.uploaded ? `${tonight.gzBytes} bytes uploaded` : 'nothing uploaded'}. Healthy night: exit ${control.exitStatus}, ${control.uploaded ? `${control.gzBytes} bytes uploaded` : 'nothing uploaded'}.`,
        `Đêm nay: pg_dump ${tonight.pgStatus}, script thoát ${tonight.exitStatus}, ${tonight.uploaded ? `tải lên ${tonight.gzBytes} byte` : 'không tải gì lên'}. Đêm bình thường: thoát ${control.exitStatus}, ${control.uploaded ? `tải lên ${control.gzBytes} byte` : 'không tải gì lên'}.`,
      ),
    },
    { tonightExit: tonight.exitStatus, tonightUploaded: tonight.uploaded, tonightBytes: tonight.gzBytes, controlExit: control.exitStatus, controlUploaded: control.uploaded },
  );
}

// --- Diagnostics -----------------------------------------------------------------------------

function blocks(bytesOnDisk: number): number {
  return Math.ceil(bytesOnDisk / 4096) * 4;
}

export function lsBackups(options: ScriptOptions = BROKEN): string {
  const nights = Array.from({ length: TONIGHT - 11 }, (_, index) => 12 + index);
  const runs = nights.map((night) => runScript(options, night));
  const width = Math.max(...runs.map((run) => String(run.gzBytes).length));
  return [
    '$ ls -l /var/backups/',
    `total ${runs.reduce((sum, run) => sum + blocks(run.gzBytes), 0)}`,
    ...runs.map((run) => lsLine({ mode: 0o644, owner: 'root', group: 'root', size: run.gzBytes }, `shop-2026-12-${day(run.night)}.sql.gz`, `Dec ${day(run.night)} 02:3${run.pgStatus === 0 ? 4 : 0}`, width)),
  ].join('\n');
}

export function gzipList(options: ScriptOptions = BROKEN): string {
  const run = runScript(options, TONIGHT);
  const uncompressed = run.pgStatus === 0 ? DUMP_BYTES : options.mergeStderr ? PG_ERROR.length + 1 : 0;
  const ratio = uncompressed === 0 ? '0.0%' : `${(((uncompressed - run.gzBytes) / uncompressed) * 100).toFixed(1)}%`;
  const name = outFile(TONIGHT).replace(/\.gz$/, '');
  return [
    `$ gzip -l ${outFile(TONIGHT)}`,
    '         compressed        uncompressed  ratio uncompressed_name',
    `${String(run.gzBytes).padStart(19)} ${String(uncompressed).padStart(19)} ${ratio.padStart(6)} ${name}`,
  ].join('\n');
}

export function tailLog(options: ScriptOptions = BROKEN): string {
  const lines = [TONIGHT - 1, TONIGHT].flatMap((night) => runScript(options, night).log);
  return ['$ tail -n 6 /var/log/backup.log', ...lines.slice(-6)].join('\n');
}

export function bashX(options: ScriptOptions = BROKEN): string {
  const run = runScript(options, TONIGHT);
  return [`$ bash -x ${SCRIPT}; echo "exit=$?"`, ...run.xtrace, `exit=${run.exitStatus}`].join('\n');
}

// --- Challenge ---------------------------------------------------------------------------------

type FixId = 'set-e' | 'or-exit' | 'size-guard' | 'merge-stderr' | 'pipefail';

const FIX_OPTIONS: Record<FixId, ScriptOptions> = {
  'set-e': { ...BROKEN, errexit: true },
  'or-exit': { ...BROKEN, orExit: true },
  'size-guard': { ...BROKEN, sizeGuard: true },
  'merge-stderr': { ...BROKEN, mergeStderr: true },
  pipefail: { ...BROKEN, errexit: true, nounset: true, pipefail: true },
};

const FEEDBACK: Record<FixId, LocalizedText> = {
  'set-e': L(
    'set -e reacts to the status of a pipeline, and without pipefail that is the status of gzip: 0. The script still uploads an empty backup and exits 0.',
    'set -e phản ứng theo status của pipeline, mà khi không có pipefail thì đó là status của gzip: 0. Script vẫn tải lên một bản backup rỗng và thoát với 0.',
  ),
  'or-exit': L(
    '|| looks at the same pipeline status as set -e: gzip\'s 0. exit 1 never runs.',
    '|| nhìn vào đúng status của pipeline mà set -e nhìn: số 0 của gzip. exit 1 không bao giờ được chạy.',
  ),
  'size-guard': L(
    '[ -s ] only asks whether the file is non-empty, and a gzip of nothing is 20 bytes long. The guard passes and the upload goes ahead.',
    '[ -s ] chỉ hỏi file có khác rỗng hay không, mà một file gzip của dữ liệu rỗng vẫn dài 20 byte. Phép kiểm tra vẫn qua và việc upload vẫn diễn ra.',
  ),
  'merge-stderr': L(
    'Now the error message is compressed into the backup instead of going to the log, so the failure is even harder to see. The exit status is unchanged.',
    'Giờ thông báo lỗi bị nén vào trong bản backup thay vì vào log, nên lỗi càng khó thấy hơn. Exit status vẫn không đổi.',
  ),
  pipefail: L(
    'With pipefail the pipeline returns pg_dump\'s 1, and set -e stops the script before the upload. Tonight nothing is uploaded and the monitor alerts; on a healthy night the backup still goes through.',
    'Với pipefail, pipeline trả về số 1 của pg_dump, và set -e dừng script trước khi upload. Đêm nay không có gì được tải lên và hệ thống giám sát phát cảnh báo; vào một đêm bình thường, backup vẫn chạy trơn tru.',
  ),
};

const FIX_IDS = Object.keys(FIX_OPTIONS) as FixId[];

export const alwaysSucceeds: ChallengeDefinition = {
  brief: L(
    `The shop's nightly database backup has been green on the monitoring dashboard every night. Today someone tried to restore yesterday's backup and got an empty database. The database password was rotated on Dec ${ROTATED_ON}; the DBA will update ~/.pgpass, but first the script must stop lying.`,
    `Bản backup cơ sở dữ liệu hằng đêm của cửa hàng đêm nào cũng hiện xanh trên bảng giám sát. Hôm nay có người thử khôi phục bản backup hôm qua và nhận được một cơ sở dữ liệu rỗng. Mật khẩu cơ sở dữ liệu đã được đổi vào ngày ${ROTATED_ON}/12; DBA sẽ cập nhật ~/.pgpass, nhưng trước hết script phải thôi nói dối.`,
  ),
  objective: L(
    'When pg_dump fails, the script exits non-zero and uploads nothing, so the monitor alerts. When pg_dump works, the backup is still uploaded.',
    'Khi pg_dump thất bại, script thoát với mã khác 0 và không tải gì lên, để hệ thống giám sát phát cảnh báo. Khi pg_dump chạy tốt, backup vẫn được tải lên.',
  ),
  symptom: () => backupTrace(BROKEN, 'linux-always-succeeds'),
  diagnostics: [
    { id: 'script', label: L('Read the script', 'Đọc script'), command: `cat ${SCRIPT}`, run: () => `$ cat ${SCRIPT}\n${scriptText(BROKEN)}` },
    { id: 'crontab', label: L('The cron entry', 'Dòng cấu hình cron'), command: 'crontab -l', run: () => `$ crontab -l\n30 2 * * * ${SCRIPT} >> /var/log/backup.log 2>&1 && curl -fsS -m 10 https://status.example.com/ping/shop-backup > /dev/null` },
    { id: 'ls', label: L('The backups on disk', 'Các bản backup trên đĩa'), command: 'ls -l /var/backups/', run: () => lsBackups() },
    { id: 'gzip-l', label: L('What is inside tonight\'s file', 'Bên trong file của đêm nay có gì'), command: 'gzip -l', run: () => gzipList() },
    { id: 'log', label: L('The end of the log', 'Phần cuối của log'), command: 'tail -n 6 /var/log/backup.log', run: () => tailLog() },
    { id: 'bash-x', label: L('Run the script with tracing', 'Chạy script ở chế độ trace'), command: `bash -x ${SCRIPT}`, run: () => bashX() },
  ],
  fixes: [
    { id: 'set-e', label: L('Add set -e at the top', 'Thêm set -e ở đầu script') },
    { id: 'or-exit', label: L('Append || exit 1 to the pg_dump | gzip line', 'Thêm || exit 1 vào cuối dòng pg_dump | gzip') },
    { id: 'size-guard', label: L('Add [ -s "$OUT" ] || exit 1 before the upload', 'Thêm [ -s "$OUT" ] || exit 1 trước bước upload') },
    { id: 'merge-stderr', label: L('Change it to pg_dump … 2>&1 | gzip so errors are captured', 'Đổi thành pg_dump … 2>&1 | gzip để bắt được lỗi') },
    { id: 'pipefail', label: L('Add set -euo pipefail at the top', 'Thêm set -euo pipefail ở đầu script') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) {
      const trace = backupTrace(BROKEN, 'linux-always-succeeds');
      return { solved: false, trace, feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const trace = backupTrace(FIX_OPTIONS[fix], `linux-always-succeeds-${fix}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix] };
  },
  hints: [
    L(
      'Compare the sizes in /var/backups before and after the password change. How big is a gzip file that contains nothing?',
      'So sánh kích thước các file trong /var/backups trước và sau lần đổi mật khẩu. Một file gzip không chứa gì thì lớn bao nhiêu?',
    ),
    L(
      'The log shows that pg_dump failed, yet the script went on to upload. Which command\'s exit status does bash use for a whole pipeline?',
      'Log cho thấy pg_dump đã thất bại, vậy mà script vẫn tiếp tục upload. bash dùng exit status của lệnh nào làm status cho cả pipeline?',
    ),
    L(
      'set -e and || both react to the pipeline\'s status. You need an option that makes a pipeline fail when any of its commands fails.',
      'set -e và || đều phản ứng theo status của pipeline. Bạn cần một tuỳ chọn khiến pipeline thất bại khi bất kỳ lệnh nào trong nó thất bại.',
    ),
  ],
  solution: L(
    'The exit status of a pipeline is the exit status of its last command. pg_dump fails with 1, but gzip compresses its empty input into a valid 20-byte file and exits 0, so `$?` is 0: set -e does not fire, `|| exit 1` does not run, `[ -s ]` sees a non-empty file, and the crontab\'s `&& curl` pings the monitor. `set -o pipefail` makes the pipeline return the last non-zero status in it, here pg_dump\'s 1, and together with `set -e` the script stops before uploading. `set -euo pipefail` at the top of every Bash script is the usual habit; checking `${PIPESTATUS[0]}` right after the pipeline works too. Note that gzip has already created the 20-byte file by then, so a careful script also writes to a temporary name and renames it only on success.',
    'Exit status của một pipeline là exit status của lệnh cuối cùng trong nó. pg_dump thất bại với 1, nhưng gzip nén input rỗng thành một file hợp lệ dài 20 byte và thoát với 0, nên `$?` bằng 0: set -e không kích hoạt, `|| exit 1` không chạy, `[ -s ]` thấy file không rỗng, và `&& curl` trong crontab vẫn ping tới hệ thống giám sát. `set -o pipefail` khiến pipeline trả về status khác 0 cuối cùng trong nó, ở đây là số 1 của pg_dump, và khi đi cùng `set -e`, script dừng lại trước khi upload. Thói quen phổ biến là đặt `set -euo pipefail` ở đầu mọi script Bash; kiểm tra `${PIPESTATUS[0]}` ngay sau pipeline cũng được. Lưu ý lúc đó gzip đã tạo file 20 byte rồi, nên một script cẩn thận còn ghi ra tên tạm và chỉ đổi tên khi thành công.',
  ),
};
