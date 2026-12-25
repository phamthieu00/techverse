import { L, same } from '@techverse/i18n';
import { type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { runPlay, setting, webServers, type Play, type PlayRun, type Task } from './ansible';
import { hostPanel, MANY_WORKERS, NEW_DB, recapPanel, shipper, template, VERIFY, yardTrace } from './scenarios';

/**
 * Lab: one playbook, three days. A change with an unrelated error behind it,
 * a run without news, and a value that two thirds of the servers cannot carry.
 */

interface Setup {
  edit: 'shell' | 'template';
  serial?: number;
  maxFail?: number;
  handlers: 'end' | 'force' | 'flush';
  verify: boolean;
}

function read(config: LabConfig): Setup {
  const serial = Number(config.serial);
  const maxFail = Number(config.maxFail);
  return {
    edit: config.edit === 'template' ? 'template' : 'shell',
    ...(serial > 0 ? { serial } : {}),
    ...(config.maxFail !== 'unset' && Number.isFinite(maxFail) ? { maxFail } : {}),
    handlers: config.handlers === 'force' || config.handlers === 'flush' ? config.handlers : 'end',
    verify: config.verify === true,
  };
}

export const WINDOW_MINUTES = 30;
export const MINIMUM = 9;

export const rollingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('On Monday all twelve servers move to the new database, on Tuesday nothing restarts, and on Wednesday a bad value stops after a few servers. At least 9 servers answer at any time, and a run takes 30 minutes at most.', 'Thứ hai cả mười hai máy chủ chuyển sang database mới, thứ ba không có gì khởi động lại, và thứ tư một giá trị sai dừng lại sau vài máy. Lúc nào cũng có ít nhất 9 máy trả lời, và một lần chạy mất tối đa 30 phút.'),
  brief: L(
    'Twelve web servers run `orders-app`, which reads its configuration only when it starts. The playbook changes the configuration and then installs `log-shipper`. **Monday**: the database moves to `db2`, and the old one is switched off in the evening. On `web5` the package cannot be installed, because its mirror is out of date. **Tuesday**: the mirror is repaired and the same playbook runs again. **Wednesday**: somebody sets `workers` to 16. That needs 8 GB of memory, and only four of the twelve servers have it. Each batch takes 3 minutes.',
    'Mười hai máy web chạy `orders-app`, thứ chỉ đọc cấu hình lúc khởi động. Playbook đổi cấu hình rồi cài `log-shipper`. **Thứ hai**: database chuyển sang `db2`, và máy cũ bị tắt vào buổi tối. Trên `web5` không cài được gói, vì mirror của nó đã cũ. **Thứ ba**: mirror được sửa và chạy lại đúng playbook đó. **Thứ tư**: có người đặt `workers` thành 16. Mức này cần 8 GB bộ nhớ, và chỉ bốn trong mười hai máy có đủ. Mỗi đợt mất 3 phút.',
  ),
  params: [
    { id: 'edit', kind: 'select', label: L('How the configuration is changed', 'Cách đổi cấu hình'), options: [{ value: 'shell', label: same('shell: echo "…" >> app.conf') }, { value: 'template', label: same('template: src=app.conf.j2') }], default: 'shell' },
    { id: 'serial', kind: 'select', label: L('Servers per batch (serial)', 'Số máy mỗi đợt (serial)'), options: [{ value: '0', label: L('not set: all together', 'không đặt: tất cả cùng lúc') }, { value: '3', label: same('25% (3)') }, { value: '1', label: same('1') }], default: '0' },
    { id: 'maxFail', kind: 'select', label: same('max_fail_percentage'), options: [{ value: 'unset', label: L('not set', 'không đặt') }, { value: '0', label: same('0') }, { value: '40', label: same('40') }], default: 'unset' },
    {
      id: 'handlers',
      kind: 'select',
      label: L('When the restart handler runs', 'Khi nào handler khởi động lại chạy'),
      options: [
        { value: 'end', label: L('At the end (default)', 'Ở cuối (mặc định)') },
        { value: 'force', label: L('At the end, on failed hosts too (force_handlers)', 'Ở cuối, cả trên host đã lỗi (force_handlers)') },
        { value: 'flush', label: L('Right after the configuration (meta: flush_handlers)', 'Ngay sau bước cấu hình (meta: flush_handlers)') },
      ],
      default: 'end',
    },
    { id: 'verify', kind: 'toggle', label: L('Then a task that waits for the health check', 'Sau đó là một task chờ health check'), default: false },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const hosts = webServers();
    const installed = new Set<string>();
    const play = (lines: string[], line: string, missingOn: string[]): Play => {
      const change: Task = setup.edit === 'template' ? template(lines) : { kind: 'shell', name: 'Append to app.conf', line, notify: true };
      const tasks: Task[] = [change, ...(setup.handlers === 'flush' ? [{ kind: 'flush' } as const] : []), ...(setup.verify ? [VERIFY] : []), shipper(missingOn, installed)];
      return { tasks, forceHandlers: setup.handlers === 'force', ...(setup.serial ? { serial: setup.serial } : {}), ...(setup.maxFail !== undefined ? { maxFail: setup.maxFail } : {}) };
    };
    const restarts = (run: PlayRun) => run.results.filter((result) => result.handler).reduce((sum, result) => sum + result.hosts.length, 0);

    const monday = runPlay(hosts, play(NEW_DB, NEW_DB[0] ?? '', ['web5']));
    const onOld = hosts.filter((host) => setting(host.running, 'db_host') !== setting(NEW_DB, 'db_host')).map((host) => host.name);
    const mondayHosts = hostPanel(hosts, 'db_host', 'monday');
    const tuesday = runPlay(hosts, play(NEW_DB, NEW_DB[0] ?? '', []));
    const needless = restarts(tuesday);
    const wednesday = runPlay(hosts, play(MANY_WORKERS, MANY_WORKERS[1] ?? '', []));
    const down = hosts.filter((host) => !host.up).length;
    const lowest = Math.min(monday.lowest, tuesday.lowest, wednesday.lowest);
    const minutes = Math.max(monday.minutes, tuesday.minutes, wednesday.minutes);
    const ok = onOld.length === 0 && needless === 0 && lowest >= MINIMUM && minutes <= WINDOW_MINUTES;
    const status = (good: boolean) => (good ? 'success' : 'error');

    const t = yardTrace('rolling', L('One playbook, three days', 'Một playbook, ba ngày'));
    t.phase(L('Monday: a new database', 'Thứ hai: database mới'));
    t.hop('control', 'web', { duration: monday.minutes * 60_000, title: L(`${monday.batches} batches, ${monday.minutes} minutes`, `${monday.batches} đợt, ${monday.minutes} phút`), detail: monday.untouched.length > 0 ? L(`web5 fails, the play stops, and ${monday.untouched.length} servers are never reached.`, `web5 lỗi, play dừng, và ${monday.untouched.length} máy chủ không được chạm tới.`) : L('web5 cannot install the package and drops out at that point. The others go on.', 'web5 không cài được gói và rời khỏi play ở điểm đó. Các máy khác đi tiếp.'), state: [recapPanel(monday)] });
    t.hop('web', 'clients', { duration: 1000, status: status(onOld.length === 0), title: onOld.length === 0 ? L('All twelve use db2', 'Cả mười hai dùng db2') : L(`${onOld.length} servers still use db1`, `${onOld.length} máy chủ vẫn dùng db1`), detail: onOld.length === 0 ? L('The old database can be switched off.', 'Có thể tắt database cũ.') : L(`${onOld.join(', ')}. Tonight db1 is switched off.`, `${onOld.join(', ')}. Tối nay db1 bị tắt.`), state: [mondayHosts] });
    t.phase(L('Tuesday: nothing new', 'Thứ ba: không có gì mới'));
    t.hop('control', 'web', { duration: tuesday.minutes * 60_000, status: status(needless === 0), title: needless === 0 ? L('No restart', 'Không khởi động lại') : L(`${needless} restarts`, `${needless} lần khởi động lại`), detail: needless === 0 ? L('The file is as described, so nobody is notified.', 'File đúng như mô tả, nên không ai được báo.') : setup.edit === 'shell' ? L('The command appends its line again, reports changed and notifies the handler.', 'Câu lệnh nối thêm dòng của nó lần nữa, báo changed và gọi handler.') : L('Servers that Monday did not reach catch up, a day late.', 'Những máy mà thứ hai chưa chạm tới giờ mới bắt kịp, muộn một ngày.'), state: [recapPanel(tuesday)] });
    t.phase(L('Wednesday: a bad value', 'Thứ tư: một giá trị sai'));
    t.hop('control', 'web', { duration: wednesday.minutes * 60_000, status: status(wednesday.lowest >= MINIMUM), title: L(`${down} servers down`, `${down} máy chủ sập`), detail: wednesday.untouched.length > 0 ? L(`The play noticed it and left ${wednesday.untouched.length} servers alone.`, `Play đã nhận ra và để yên ${wednesday.untouched.length} máy chủ.`) : L('Nothing stopped the play before it had reached every server.', 'Không có gì dừng play trước khi nó đi hết mọi máy chủ.'), state: [recapPanel(wednesday), hostPanel(hosts, 'workers', 'wednesday')] });
    t.hop('web', 'clients', { duration: 1000, status: status(lowest >= MINIMUM), title: L(`Lowest point of the three days: ${lowest} of 12`, `Điểm thấp nhất trong ba ngày: ${lowest} trên 12`), detail: L('Servers that are restarting do not answer either.', 'Máy đang khởi động lại cũng không trả lời.') });
    return t.build({ ok, code: ok ? 'rolled' : 'hurt', summary: ok ? L('One change arrived everywhere, one did no harm, and a run without news did nothing.', 'Một thay đổi tới được mọi nơi, một thay đổi không gây hại, và một lần chạy không có gì mới đã không làm gì cả.') : L('At least one of the three days went wrong.', 'Ít nhất một trong ba ngày đã hỏng.') }, { onOld: onOld.length, needless, lowest, minutes });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'monday', label: L('On Monday evening every process uses the new database', 'Tối thứ hai, mọi tiến trình dùng database mới'), passed: facts.onOld === 0, detail: L(`${facts.onOld} still use the old one`, `${facts.onOld} máy vẫn dùng máy cũ`) },
      { id: 'quiet', label: L('A run without news restarts nothing', 'Lần chạy không có gì mới không khởi động lại gì'), passed: facts.needless === 0 },
      { id: 'capacity', label: L(`At least ${MINIMUM} of 12 servers answer at any time`, `Lúc nào cũng có ít nhất ${MINIMUM} trên 12 máy trả lời`), passed: Number(facts.lowest) >= MINIMUM, detail: L(`lowest: ${facts.lowest}`, `thấp nhất: ${facts.lowest}`) },
      { id: 'window', label: L(`A run takes at most ${WINDOW_MINUTES} minutes`, `Một lần chạy mất tối đa ${WINDOW_MINUTES} phút`), passed: Number(facts.minutes) <= WINDOW_MINUTES, detail: L(`${facts.minutes} minutes`, `${facts.minutes} phút`) },
    ];
  },
};
