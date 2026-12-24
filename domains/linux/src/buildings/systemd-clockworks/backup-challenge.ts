import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Challenge: the backup that stopped. devdb01 is a cloud VM that an instance
 * scheduler has been stopping at 19:00 and starting at 07:00 since Dec 10.
 * Its backup.timer says OnCalendar=*-*-* 03:00:00 and nothing else, so every
 * night the elapse passes while the machine is powered off, and a timer
 * without Persistent=true only ever looks forward from when it was started.
 *
 * Time is kept as seconds since 2026-12-01 00:00:00 UTC. Every diagnostic and
 * every attempt is printed from the same small model.
 */

const HOST = 'devdb01';
const TIMER_DESCRIPTION = 'Run backup.service every night at 03:00';
const SERVICE_DESCRIPTION = 'Nightly database backup';
/** First day the VM was stopped overnight. Before it the VM ran around the clock. */
const OFFICE_HOURS_FROM = 10;
const TODAY = 23;
const BOOT_AT = 7 * 3600;
const STOP_AT = 19 * 3600;
/** systemd reaches timers.target this long after the instance starts. */
const TIMERS_READY = 21;
const CALENDAR_AT = 3 * 3600;
/** pg_dump | zstd of the dev database. */
const BACKUP_TAKES = 14 * 60 + 7;
/** The fix is applied at 10:00:00 today; the timer restart lands 5 s later. */
const NOW = TODAY * 86400 - 86400 + 10 * 3600;
const FIX_AT = NOW + 5;
/** Backups must be finished before people start using the dev database. */
const DEADLINE = 9 * 3600;
const NEXT_DAYS = [24, 25, 26, 27, 28, 29, 30];
const PAST_DAYS = [17, 18, 19, 20, 21, 22, 23];

type Scheduler = 'timer' | 'cron';

export interface BackupSetup {
  scheduler: Scheduler;
  /** Persistent=true as systemd has loaded it. */
  persistent: boolean;
  /** Persistent=true written to the unit file on disk. */
  persistentOnDisk: boolean;
  wakeSystem: boolean;
}

const BROKEN: BackupSetup = { scheduler: 'timer', persistent: false, persistentOnDisk: false, wakeSystem: false };

export interface BackupRun {
  day: number;
  /** Start, in seconds since Dec 1 00:00. */
  start: number;
  reason: 'calendar' | 'catch-up' | 'manual';
}

export interface DayResult {
  day: number;
  run: BackupRun | null;
}

const at = (day: number, seconds: number) => (day - 1) * 86400 + seconds;
const alwaysOn = (day: number) => day < OFFICE_HOURS_FROM;

/**
 * Runs the timer over the given days. `stamp` is the last trigger that
 * Persistent=true would have recorded in /var/lib/systemd/timers/.
 */
export function simulateDays(setup: BackupSetup, days: number[], stamp: number): DayResult[] {
  let last = stamp;
  return days.map((day) => {
    if (alwaysOn(day)) {
      last = at(day, CALENDAR_AT);
      return { day, run: { day, start: last, reason: 'calendar' } };
    }
    // 03:00 passed while the VM was off. Only a persistent timer looks back.
    if (setup.scheduler === 'timer' && setup.persistent && last < at(day, CALENDAR_AT)) {
      last = at(day, BOOT_AT + TIMERS_READY);
      return { day, run: { day, start: last, reason: 'catch-up' } };
    }
    return { day, run: null };
  });
}

/** Every run since Dec 1 under the broken setup. */
function history(): BackupRun[] {
  const days = Array.from({ length: TODAY }, (_, index) => index + 1);
  return simulateDays(BROKEN, days, 0).flatMap((result) => (result.run ? [result.run] : []));
}

// --- Formatting ----------------------------------------------------------------

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (value: number) => String(value).padStart(2, '0');
const dayOf = (time: number) => Math.floor(time / 86400) + 1;
const hms = (time: number) => {
  const s = ((time % 86400) + 86400) % 86400;
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
};
/** "Thu 2026-12-24 03:00:00 UTC", as systemctl prints timestamps. */
const full = (time: number) => `${DOW[(dayOf(time) + 1) % 7] ?? ''} 2026-12-${two(dayOf(time))} ${hms(time)} UTC`;
/** "Dec 24 03:00:00", as journalctl's short format prints them. */
const short = (time: number) => `Dec ${two(dayOf(time))} ${hms(time)}`;
/** systemd's relative spans: "17h", "2h 59min". */
function span(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? (m > 0 ? `${h}h ${m}min` : `${h}h`) : `${m}min`;
}

/** Next 03:00 after `time`. */
const nextElapse = (time: number) => {
  const day = dayOf(time);
  return time < at(day, CALENDAR_AT) ? at(day, CALENDAR_AT) : at(day + 1, CALENDAR_AT);
};

function bootId(day: number): string {
  let out = '';
  for (let seed = 0; seed < 4; seed += 1) {
    let hash = 0x811c9dc5 ^ seed;
    for (const char of `boot-${day}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
    // murmur3's finalizer, so neighbouring days do not share hex digits.
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    out += ((hash ^ (hash >>> 16)) >>> 0).toString(16).padStart(8, '0');
  }
  return out;
}

const backupFile = (day: number) => `devdb-2026-12-${two(day)}.sql.zst`;
const backupSize = (day: number) => 1_980_000_000 + day * 3_117_211;
const TIMER_ACTIVE_SINCE = at(TODAY, BOOT_AT + TIMERS_READY);

// --- Diagnostics -------------------------------------------------------------------

export function timerStatus(): string {
  const next = nextElapse(NOW);
  return [
    '$ systemctl status backup.timer --no-pager',
    `● backup.timer - ${TIMER_DESCRIPTION}`,
    '     Loaded: loaded (/etc/systemd/system/backup.timer; enabled; preset: enabled)',
    `     Active: active (waiting) since ${full(TIMER_ACTIVE_SINCE)}; ${span(NOW - TIMER_ACTIVE_SINCE)} ago`,
    `    Trigger: ${full(next)}; ${span(next - NOW)} left`,
    '   Triggers: ● backup.service',
    '',
    `${short(TIMER_ACTIVE_SINCE)} ${HOST} systemd[1]: Started backup.timer - ${TIMER_DESCRIPTION}.`,
  ].join('\n');
}

export function listTimers(): string {
  const next = nextElapse(NOW);
  // A timer without Persistent=true forgets its last trigger at every boot.
  const runsThisBoot = history().filter((run) => run.start >= at(TODAY, BOOT_AT));
  const lastRun = runsThisBoot[runsThisBoot.length - 1];
  const cells = [
    ['NEXT', full(next)],
    ['LEFT', `${span(next - NOW)} left`],
    ['LAST', lastRun ? full(lastRun.start) : '-'],
    ['PASSED', lastRun ? `${span(NOW - lastRun.start)} ago` : '-'],
    ['UNIT', 'backup.timer'],
    ['ACTIVATES', 'backup.service'],
  ] as const;
  const widths = cells.map(([head, value]) => Math.max(head.length, value.length));
  const row = (pick: 0 | 1) => cells.map((cell, index) => (index === cells.length - 1 ? cell[pick] : cell[pick].padEnd(widths[index] ?? 0))).join(' ');
  return ['$ systemctl list-timers backup.timer --no-pager', row(0), row(1), '', '1 timers listed.', 'Pass --all to see loaded but inactive timers, too.'].join('\n');
}

export function catTimer(setup: BackupSetup = BROKEN): string {
  return [
    '$ systemctl cat backup.timer',
    '# /etc/systemd/system/backup.timer',
    '[Unit]',
    `Description=${TIMER_DESCRIPTION}`,
    '',
    '[Timer]',
    'OnCalendar=*-*-* 03:00:00',
    ...(setup.persistentOnDisk ? ['Persistent=true'] : []),
    ...(setup.wakeSystem ? ['WakeSystem=true'] : []),
    '',
    '[Install]',
    'WantedBy=timers.target',
  ].join('\n');
}

export function serviceJournal(): string {
  const runs = history();
  const last = runs[runs.length - 1];
  if (!last) return '$ journalctl -u backup.service -n 4 --no-pager\n-- No entries --';
  const done = last.start + BACKUP_TAKES;
  return [
    '$ journalctl -u backup.service -n 4 --no-pager',
    `${short(last.start)} ${HOST} systemd[1]: Starting backup.service - ${SERVICE_DESCRIPTION}...`,
    `${short(done)} ${HOST} backup.sh[${40_000 + last.day * 911}]: wrote /srv/backups/${backupFile(last.day)} (1.9G)`,
    `${short(done)} ${HOST} systemd[1]: backup.service: Deactivated successfully.`,
    `${short(done)} ${HOST} systemd[1]: Finished backup.service - ${SERVICE_DESCRIPTION}.`,
    `$ journalctl -u backup.service --since 2026-12-${two(PAST_DAYS[0] ?? TODAY)} --no-pager`,
    '-- No entries --',
  ].join('\n');
}

export function listBoots(): string {
  const days = Array.from({ length: TODAY - OFFICE_HOURS_FROM + 1 }, (_, index) => OFFICE_HOURS_FROM + index);
  const shown = days.slice(-5);
  const rows = shown.map((day) => {
    const index = day - TODAY;
    const first = at(day, BOOT_AT + 1);
    const lastEntry = day === TODAY ? NOW : at(day, STOP_AT + 4);
    return `${String(index).padStart(3)} ${bootId(day)} ${full(first)} ${full(lastEntry)}`;
  });
  return ['$ journalctl --list-boots --no-pager | tail -n 5', ...rows].join('\n');
}

export function listBackups(): string {
  const runs = history().slice(-3);
  const rows = runs.map((run) => {
    const done = run.start + BACKUP_TAKES;
    return `-rw-r----- 1 postgres postgres ${backupSize(run.day)} Dec ${String(run.day).padStart(2)} ${hms(done).slice(0, 5)} ${backupFile(run.day)}`;
  });
  return ['$ ls -l /srv/backups | tail -n 3', ...rows].join('\n');
}

// --- Trace -----------------------------------------------------------------------

function nodes(setup: BackupSetup): TraceNode[] {
  const cron = setup.scheduler === 'cron';
  return [
    { id: 'scheduler', kind: 'service', label: L('Instance scheduler', 'Bộ lập lịch instance'), caption: 'office-hours · 07:00–19:00 UTC', position: { x: 0, y: 0 } },
    { id: 'systemd', kind: 'process', label: L('systemd (PID 1)', 'systemd (PID 1)'), caption: HOST, position: { x: 0, y: 160 } },
    {
      id: 'timer',
      kind: 'service',
      label: cron ? same('crond') : same('backup.timer'),
      caption: cron ? '0 3 * * * root /usr/local/bin/backup.sh' : `OnCalendar=*-*-* 03:00:00${setup.persistent ? ' · Persistent=true' : ''}`,
      position: { x: 240, y: 160 },
    },
    { id: 'backup', kind: 'process', label: same('backup.service'), caption: 'pg_dump | zstd', position: { x: 480, y: 160 } },
    { id: 'storage', kind: 'storage', label: L('Backup directory', 'Thư mục backup'), caption: '/srv/backups', position: { x: 720, y: 160 } },
  ];
}

const LINKS: TraceLink[] = [
  { id: 'scheduler-systemd', a: 'scheduler', b: 'systemd', label: L('start · stop instance', 'bật · tắt instance'), logical: true },
  { id: 'systemd-timer', a: 'systemd', b: 'timer', label: 'unit', logical: true },
  { id: 'timer-backup', a: 'timer', b: 'backup', label: L('triggers', 'kích hoạt'), logical: true },
  { id: 'backup-storage', a: 'backup', b: 'storage', label: L('write', 'ghi') },
];

function newTrace(id: string, setup: BackupSetup): TraceBuilder {
  return traceBuilder({ id, title: L('Where did the backups go?', 'Các bản backup đi đâu rồi?'), nodes: nodes(setup), links: LINKS, lanes: ['scheduler', 'systemd', 'timer', 'backup', 'storage'] });
}

const REASON_TEXT: Record<BackupRun['reason'], LocalizedText> = {
  calendar: L('calendar', 'đúng lịch'),
  'catch-up': L('catch-up', 'chạy bù'),
  manual: L('manual', 'chạy tay'),
};

function backupsPanel(runs: BackupRun[]): StatePanel {
  const recent = runs.slice(-4).map((run) => [backupFile(run.day), `${short(run.start + BACKUP_TAKES)}`, REASON_TEXT[run.reason]]);
  return { id: 'backups', nodeId: 'storage', title: L('Newest files in /srv/backups', 'Các file mới nhất trong /srv/backups'), columns: ['FILE', L('WRITTEN', 'GHI LÚC'), L('WHY', 'LÝ DO')], rows: recent.length > 0 ? recent : [['—', '—', '—']] };
}

const MISSED: Record<'timer' | 'cron' | 'wake', { title: LocalizedText; detail: (next: string) => LocalizedText }> = {
  timer: {
    title: L('03:00 already passed: nothing to do', '03:00 đã qua: không có gì để làm'),
    detail: (next) =>
      L(
        `backup.timer is started with timers.target and computes its next elapse from now: ${next}. Without Persistent=true it keeps no record of the last run, so it cannot know that last night's run was missed.`,
        `backup.timer được khởi động cùng timers.target và tính lần kích hoạt kế tiếp tính từ bây giờ: ${next}. Không có Persistent=true thì nó không ghi lại lần chạy trước, nên không thể biết lần chạy đêm qua đã bị lỡ.`,
      ),
  },
  cron: {
    title: L('crond does not look back', 'crond không nhìn lại phía sau'),
    detail: (next) =>
      L(
        `crond wakes once a minute and runs the entries that match the current minute. It never replays minutes that passed while it was not running, so the next match is ${next}, when the VM is off again.`,
        `crond thức dậy mỗi phút và chạy những dòng khớp với phút hiện tại. Nó không bao giờ chạy bù những phút đã trôi qua khi nó không chạy, nên lần khớp tiếp theo là ${next}, lúc VM lại đang tắt.`,
      ),
  },
  wake: {
    title: L('WakeSystem= had nothing to wake', 'WakeSystem= không có gì để đánh thức'),
    detail: (next) =>
      L(
        `WakeSystem=true arms a CLOCK_REALTIME_ALARM so the timer can resume a suspended machine. At 19:00 the instance scheduler powers the VM off, which is not suspend: no kernel is left to hold the alarm. After boot the timer still waits for ${next}.`,
        `WakeSystem=true đặt một báo thức CLOCK_REALTIME_ALARM để timer có thể đánh thức một máy đang suspend. Lúc 19:00 bộ lập lịch instance tắt hẳn VM, và tắt máy không phải suspend: chẳng còn kernel nào để giữ báo thức. Sau khi khởi động, timer vẫn chờ tới ${next}.`,
      ),
  },
};

function traceDays(t: TraceBuilder, setup: BackupSetup, results: DayResult[], runsBefore: BackupRun[]): BackupRun[] {
  const runs = [...runsBefore];
  for (const { day, run } of results) {
    t.phase(same(full(at(day, 0)).slice(0, 14)));
    t.local('timer', {
      duration: 2,
      status: 'dropped',
      title: L('03:00 passes with the VM off', '03:00 trôi qua khi VM đang tắt'),
      detail: L(
        `The instance scheduler stopped ${HOST} at 19:00 yesterday. Nothing runs at 03:00: there is no systemd and no ${setup.scheduler === 'cron' ? 'crond' : 'timer'} to notice the time.`,
        `Bộ lập lịch instance đã tắt ${HOST} lúc 19:00 hôm qua. Lúc 03:00 không có gì chạy cả: chẳng có systemd hay ${setup.scheduler === 'cron' ? 'crond' : 'timer'} nào để nhận ra giờ đã điểm.`,
      ),
    });
    t.hop('scheduler', 'systemd', {
      duration: 20,
      title: L('Instance started at 07:00', 'Instance được bật lúc 07:00'),
      detail: L(`The VM boots and reaches timers.target at ${hms(at(day, BOOT_AT + TIMERS_READY))}.`, `VM khởi động và đạt timers.target lúc ${hms(at(day, BOOT_AT + TIMERS_READY))}.`),
    });
    if (run) {
      t.hop('systemd', 'timer', {
        duration: 2,
        title: L('Persistent=true: a run was missed', 'Persistent=true: đã lỡ một lần chạy'),
        detail: L(
          `The stamp file /var/lib/systemd/timers/stamp-backup.timer says the last trigger was before ${full(at(day, CALENDAR_AT))}, so the timer elapses at once instead of waiting for tomorrow.`,
          `File stamp /var/lib/systemd/timers/stamp-backup.timer cho biết lần kích hoạt cuối diễn ra trước ${full(at(day, CALENDAR_AT))}, nên timer kích hoạt ngay thay vì chờ tới ngày mai.`,
        ),
      });
      t.hop('timer', 'backup', {
        duration: 10,
        title: same(`Starting backup.service at ${hms(run.start)}`),
        detail: L('The timer starts backup.service, which runs pg_dump and compresses the dump.', 'Timer khởi động backup.service, service này chạy pg_dump và nén bản dump.'),
      });
      runs.push(run);
      t.hop('backup', 'storage', {
        duration: 30,
        status: 'success',
        title: same(`wrote ${backupFile(day)} at ${hms(run.start + BACKUP_TAKES)}`),
        detail: L(`Finished before 09:00. The timer records this run in its stamp file.`, `Xong trước 09:00. Timer ghi lần chạy này vào file stamp của nó.`),
        state: [backupsPanel(runs)],
      });
    } else {
      const kind = setup.scheduler === 'cron' ? 'cron' : setup.wakeSystem ? 'wake' : 'timer';
      const missed = MISSED[kind];
      t.hop('systemd', 'timer', {
        duration: 2,
        status: 'error',
        title: missed.title,
        detail: missed.detail(full(at(day + 1, CALENDAR_AT))),
        state: [backupsPanel(runs)],
      });
    }
  }
  return runs;
}

function finish(t: TraceBuilder, results: DayResult[]): Trace {
  const covered = results.filter((result) => result.run && result.run.start + BACKUP_TAKES < at(result.day, DEADLINE)).length;
  const missed = results.length - covered;
  const first = results[0]?.day ?? 0;
  const last = results[results.length - 1]?.day ?? 0;
  return t.build(
    {
      ok: missed === 0,
      code: missed === 0 ? 'every-day' : 'missed',
      summary:
        missed === 0
          ? L(`Dec ${first}–${last}: a backup every day, each finished before 09:00.`, `Ngày ${first}–${last}/12: ngày nào cũng có backup, đều xong trước 09:00.`)
          : L(`Dec ${first}–${last}: ${covered} of ${results.length} days have a backup.`, `Ngày ${first}–${last}/12: ${covered} trên ${results.length} ngày có backup.`),
    },
    { covered, missed, days: results.length },
  );
}

function brokenTrace(): Trace {
  const t = newTrace('linux-missed-backups', BROKEN);
  const results = simulateDays(BROKEN, PAST_DAYS, 0);
  traceDays(t, BROKEN, results, history());
  return finish(t, results);
}

type FixId = 'restart-no-reload' | 'wake-system' | 'cron' | 'run-now' | 'persistent';

const SETUPS: Record<FixId, BackupSetup> = {
  'restart-no-reload': { ...BROKEN, persistentOnDisk: true },
  'wake-system': { ...BROKEN, wakeSystem: true },
  cron: { ...BROKEN, scheduler: 'cron' },
  'run-now': BROKEN,
  persistent: { ...BROKEN, persistent: true, persistentOnDisk: true },
};

function applyStep(t: TraceBuilder, fix: FixId, runs: BackupRun[]): void {
  t.phase(L(`Today, ${hms(NOW)}: apply the fix`, `Hôm nay, ${hms(NOW)}: áp dụng cách sửa`));
  const terminal = (lines: string[]): StatePanel => ({ id: 'terminal', nodeId: 'systemd', title: L('Your terminal', 'Terminal của bạn'), columns: [`root@${HOST}`], rows: lines.map((line) => [line]) });
  if (fix === 'restart-no-reload') {
    t.local('systemd', {
      status: 'error',
      title: L('The file changed; the loaded unit did not', 'File đã đổi; unit đã nạp thì không'),
      detail: L(
        'systemd parses unit files when it boots and on daemon-reload, never on restart. backup.timer restarts with the configuration it already had in memory, and systemctl says so.',
        'systemd chỉ đọc file unit lúc khởi động và khi daemon-reload, không bao giờ đọc lại khi restart. backup.timer khởi động lại với cấu hình đã có sẵn trong bộ nhớ, và systemctl có báo điều đó.',
      ),
      state: [
        terminal([
          '# vi /etc/systemd/system/backup.timer',
          '# systemctl restart backup.timer',
          "Warning: The unit file, source configuration file or drop-ins of backup.timer changed on disk. Run 'systemctl daemon-reload' to reload units.",
          '# systemctl show -p Persistent backup.timer',
          'Persistent=no',
        ]),
      ],
    });
    return;
  }
  if (fix === 'wake-system') {
    t.local('systemd', {
      title: L('WakeSystem=true loaded', 'Đã nạp WakeSystem=true'),
      detail: L('The edit is reloaded and the timer restarted, so the setting is live.', 'Thay đổi đã được reload và timer đã restart, nên thiết lập có hiệu lực.'),
      state: [terminal(['# systemctl edit backup.timer', '# systemctl restart backup.timer', '# systemctl show -p WakeSystem -p Persistent backup.timer', 'WakeSystem=yes', 'Persistent=no'])],
    });
    return;
  }
  if (fix === 'cron') {
    t.local('systemd', {
      title: L('Timer disabled, cron entry added', 'Đã tắt timer, thêm dòng cron'),
      detail: L('backup.timer is disabled and /etc/cron.d/backup runs the script at 03:00.', 'backup.timer đã bị tắt và /etc/cron.d/backup chạy script lúc 03:00.'),
      state: [
        terminal([
          '# systemctl disable --now backup.timer',
          'Removed "/etc/systemd/system/timers.target.wants/backup.timer".',
          '# cat /etc/cron.d/backup',
          '0 3 * * * root /usr/local/bin/backup.sh',
        ]),
      ],
    });
    return;
  }
  if (fix === 'run-now') {
    const run: BackupRun = { day: TODAY, start: NOW, reason: 'manual' };
    t.hop('systemd', 'timer', { duration: 2, title: same('systemctl start backup.service'), detail: L('Started by hand, not through the timer.', 'Được khởi động bằng tay, không qua timer.') });
    t.hop('timer', 'backup', { duration: 10, title: same(`Starting backup.service at ${hms(NOW)}`), detail: L('Today gets a backup.', 'Hôm nay có một bản backup.') });
    runs.push(run);
    t.hop('backup', 'storage', { duration: 30, status: 'success', title: same(`wrote ${backupFile(TODAY)}`), detail: L('One backup, taken by hand. Nothing about the schedule has changed.', 'Một bản backup, làm bằng tay. Lịch chạy thì không có gì thay đổi.'), state: [backupsPanel(runs)] });
    return;
  }
  t.local('systemd', {
    status: 'success',
    title: L('Drop-in written, daemon reloaded, timer restarted', 'Đã viết drop-in, reload daemon, restart timer'),
    detail: L(
      `systemctl edit writes the drop-in and runs daemon-reload itself. Restarting the timer makes systemd create the stamp file now (${hms(FIX_AT)}), so tomorrow's boot can see that 03:00 came after the last trigger.`,
      `systemctl edit viết drop-in và tự chạy daemon-reload. Restart timer khiến systemd tạo file stamp ngay bây giờ (${hms(FIX_AT)}), nên lần khởi động ngày mai sẽ thấy 03:00 đến sau lần kích hoạt cuối.`,
    ),
    state: [
      terminal([
        '# systemctl edit backup.timer',
        '### /etc/systemd/system/backup.timer.d/override.conf',
        '[Timer]',
        'Persistent=true',
        '# systemctl restart backup.timer',
        '# systemctl show -p Persistent backup.timer',
        'Persistent=yes',
        `# stat -c '%y' /var/lib/systemd/timers/stamp-backup.timer`,
        `2026-12-${two(TODAY)} ${hms(FIX_AT)}.000000000 +0000`,
      ]),
    ],
  });
}

function attemptTrace(fix: FixId): Trace {
  const setup = SETUPS[fix];
  const t = newTrace(`linux-missed-backups-${fix}`, setup);
  const runs = history();
  applyStep(t, fix, runs);
  const stamp = setup.persistent ? FIX_AT : 0;
  const results = simulateDays(setup, NEXT_DAYS, stamp);
  traceDays(t, setup, results, runs);
  return finish(t, results);
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'restart-no-reload': L(
    'The file on disk says Persistent=true, but systemctl show still says Persistent=no, and systemctl printed a warning telling you why. Unit files are only read at boot and on daemon-reload; a restart reuses what is already loaded. The next seven days are missed exactly as before.',
    'File trên đĩa ghi Persistent=true, nhưng systemctl show vẫn báo Persistent=no, và systemctl đã in cảnh báo nói rõ lý do. File unit chỉ được đọc lúc khởi động và khi daemon-reload; restart thì dùng lại cấu hình đã nạp. Bảy ngày tới vẫn bị lỡ y như trước.',
  ),
  'wake-system': L(
    'WakeSystem=true can resume a machine from suspend, but the instance scheduler powers the VM off. There is no suspended kernel to wake, and after boot the timer still only looks forward. No backups.',
    'WakeSystem=true có thể đánh thức một máy đang suspend, nhưng bộ lập lịch instance tắt hẳn VM. Không có kernel nào đang suspend để đánh thức, và sau khi khởi động, timer vẫn chỉ nhìn về phía trước. Không có bản backup nào.',
  ),
  cron: L(
    'cron has the same blind spot as a non-persistent timer: it runs entries that match the current minute and never catches up on minutes that passed while the machine was off. You also lost the journal logging and the unit settings of backup.service.',
    'cron có cùng điểm mù với một timer không persistent: nó chạy các dòng khớp với phút hiện tại và không bao giờ chạy bù những phút trôi qua khi máy tắt. Bạn còn mất luôn việc ghi log vào journal và các thiết lập unit của backup.service.',
  ),
  'run-now': L(
    'Today has a backup now, which is worth doing, but the schedule is unchanged: the next seven nights pass with the VM off and the timer misses every one of them.',
    'Giờ thì hôm nay đã có backup, việc đó đáng làm, nhưng lịch chạy vẫn y nguyên: bảy đêm tới trôi qua khi VM tắt và timer lỡ hết.',
  ),
  persistent: L(
    'With Persistent=true loaded, the timer keeps its last trigger in /var/lib/systemd/timers/stamp-backup.timer. At every boot it sees that 03:00 came after that stamp and starts backup.service at once: seven days, seven backups, each done by 07:15.',
    'Khi Persistent=true đã được nạp, timer lưu lần kích hoạt cuối trong /var/lib/systemd/timers/stamp-backup.timer. Mỗi lần khởi động, nó thấy 03:00 đến sau mốc đó và chạy backup.service ngay: bảy ngày, bảy bản backup, bản nào cũng xong trước 07:15.',
  ),
};

const FIX_IDS: readonly FixId[] = ['restart-no-reload', 'wake-system', 'cron', 'run-now', 'persistent'];

export const missedBackups: ChallengeDefinition = {
  brief: L(
    `${HOST} is the team's development database VM. To save money it now runs on an office-hours schedule: the cloud's instance scheduler stops it at 19:00 and starts it at 07:00. Today a developer asked for yesterday's backup and found that the newest file in \`/srv/backups\` is from Dec 9. \`backup.timer\` is enabled and active, and nobody has touched it.`,
    `${HOST} là VM database dùng cho môi trường phát triển của nhóm. Để tiết kiệm chi phí, giờ nó chạy theo lịch giờ hành chính: bộ lập lịch instance của cloud tắt nó lúc 19:00 và bật lúc 07:00. Hôm nay một lập trình viên hỏi bản backup hôm qua và phát hiện file mới nhất trong \`/srv/backups\` là từ ngày 9/12. \`backup.timer\` vẫn được enable và đang active, và chưa ai đụng vào nó.`,
  ),
  objective: L(
    'Each of the next seven days gets one backup, finished before 09:00, while the VM keeps its office-hours schedule.',
    'Mỗi ngày trong bảy ngày tới đều có một bản backup, xong trước 09:00, trong khi VM vẫn giữ lịch chạy giờ hành chính.',
  ),
  symptom: brokenTrace,
  diagnostics: [
    { id: 'status', label: L('Timer status', 'Trạng thái timer'), command: 'systemctl status backup.timer', run: timerStatus },
    { id: 'list-timers', label: L('Next and last trigger', 'Lần kích hoạt kế tiếp và gần nhất'), command: 'systemctl list-timers backup.timer', run: listTimers },
    { id: 'cat', label: L('The timer unit as loaded', 'Unit timer như đang được nạp'), command: 'systemctl cat backup.timer', run: () => catTimer() },
    { id: 'journal', label: L('When the backup last ran', 'Lần cuối backup chạy'), command: 'journalctl -u backup.service -n 4', run: serviceJournal },
    { id: 'boots', label: L('Recent boots', 'Các lần khởi động gần đây'), command: 'journalctl --list-boots', run: listBoots },
    { id: 'ls', label: L('Newest backup files', 'Các file backup mới nhất'), command: 'ls -l /srv/backups', run: listBackups },
  ],
  fixes: [
    { id: 'restart-no-reload', label: L('Add `Persistent=true` to `/etc/systemd/system/backup.timer` with an editor, then `systemctl restart backup.timer`', 'Dùng trình soạn thảo thêm `Persistent=true` vào `/etc/systemd/system/backup.timer`, rồi `systemctl restart backup.timer`') },
    { id: 'wake-system', label: L('`systemctl edit backup.timer`: add `WakeSystem=true` so the timer wakes the VM at 03:00, then restart the timer', '`systemctl edit backup.timer`: thêm `WakeSystem=true` để timer đánh thức VM lúc 03:00, rồi restart timer') },
    { id: 'cron', label: L('Replace the timer with cron: `systemctl disable --now backup.timer` and `0 3 * * * root /usr/local/bin/backup.sh` in `/etc/cron.d/backup`', 'Thay timer bằng cron: `systemctl disable --now backup.timer` và thêm `0 3 * * * root /usr/local/bin/backup.sh` vào `/etc/cron.d/backup`') },
    { id: 'run-now', label: L('`systemctl start backup.service` now to take today\'s backup by hand', 'Chạy `systemctl start backup.service` ngay để làm bản backup hôm nay bằng tay') },
    { id: 'persistent', label: L('`systemctl edit backup.timer`: add `Persistent=true` under `[Timer]`, then `systemctl restart backup.timer`', '`systemctl edit backup.timer`: thêm `Persistent=true` dưới `[Timer]`, rồi `systemctl restart backup.timer`') },
  ],
  attempt(fixId) {
    const fix = FIX_IDS.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: brokenTrace(), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const trace = attemptTrace(fix);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fix] };
  },
  hints: [
    L(
      'Compare the time the timer elapses with the times the machine is actually running. `journalctl --list-boots` shows every boot with its first and last entry.',
      'Hãy so thời điểm timer kích hoạt với những khoảng thời gian máy thực sự đang chạy. `journalctl --list-boots` liệt kê từng lần khởi động cùng mục log đầu và cuối của nó.',
    ),
    L(
      '`systemctl list-timers` shows `-` under LAST although the timer has run many times in the past. What does a timer remember across a reboot, and which setting makes it remember?',
      '`systemctl list-timers` hiện `-` ở cột LAST dù timer từng chạy rất nhiều lần trước đây. Một timer nhớ được gì qua một lần khởi động lại, và thiết lập nào khiến nó nhớ?',
    ),
    L(
      'Whatever you change in a unit file, check that systemd has actually loaded it: `systemctl show -p <Setting> backup.timer` prints the value in memory, not the one on disk.',
      'Dù bạn đổi gì trong file unit, hãy kiểm tra systemd đã thực sự nạp nó chưa: `systemctl show -p <Setting> backup.timer` in ra giá trị trong bộ nhớ, không phải giá trị trên đĩa.',
    ),
  ],
  solution: L(
    'Since Dec 10 the VM has been off from 19:00 to 07:00, and backup.timer elapses at 03:00. A timer without Persistent=true computes its next elapse forward from the moment it is started at boot, so every morning it simply schedules tomorrow 03:00, which is missed again. That is also why list-timers shows `-` under LAST: the last trigger is not kept across boots. Persistent=true stores the last trigger in /var/lib/systemd/timers/stamp-backup.timer; at boot the timer sees that an elapse fell after the stamp and fires at once. It has to be loaded: editing the file and restarting the timer is not enough, because systemd only re-reads units on daemon-reload (systemctl edit does that for you), and `systemctl show -p Persistent` proves it. Restarting the timer then creates the stamp file, so the very next boot catches up. WakeSystem= only resumes from suspend, cron has the same no-catch-up behaviour, and a manual run fixes one day.',
    'Từ ngày 10/12, VM tắt từ 19:00 tới 07:00, còn backup.timer kích hoạt lúc 03:00. Một timer không có Persistent=true tính lần kích hoạt kế tiếp về phía trước kể từ lúc nó được khởi động khi boot, nên sáng nào nó cũng chỉ lên lịch cho 03:00 ngày mai, và lại lỡ. Đó cũng là lý do list-timers hiện `-` ở cột LAST: lần kích hoạt cuối không được giữ lại qua các lần boot. Persistent=true lưu lần kích hoạt cuối trong /var/lib/systemd/timers/stamp-backup.timer; khi boot, timer thấy có một mốc kích hoạt rơi vào sau stamp và chạy ngay. Thiết lập đó phải được nạp: sửa file rồi restart timer là chưa đủ, vì systemd chỉ đọc lại unit khi daemon-reload (systemctl edit tự làm việc đó cho bạn), và `systemctl show -p Persistent` là bằng chứng. Sau đó restart timer sẽ tạo file stamp, nên ngay lần boot tiếp theo đã chạy bù được. WakeSystem= chỉ đánh thức máy khỏi suspend, cron cũng không chạy bù, còn chạy tay chỉ cứu được một ngày.',
  ),
};
