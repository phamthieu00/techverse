import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { shell } from '../cluster-harbor/kube';
import { CONF, HANDLER, playLines, runPlay, SERVICE, setting, stale, webServers, type Host, type Play, type PlayRun, type Task } from './ansible';
import { hostPanel, NEW_DB, recapPanel, shipper, template, yardTrace } from './scenarios';

/**
 * Challenge: the file is new on every host, every run is green, and the
 * service still talks to the old database. A fix has to repair today's
 * servers and survive the same accident with the next change.
 */

const POOL = [...NEW_DB, 'db_pool = 20'];
const ALL = webServers().map((host) => host.name);
/** The next change meets a mirror that is broken for some of the servers. */
const NEXT_BROKEN = ['web2', 'web5', 'web8', 'web11'];

type Mode = 'end' | 'force' | 'flush' | 'always';

function playbook(mode: Mode, lines: string[], missingOn: string[], installed: Set<string>): Play {
  const change = template(lines, mode !== 'always');
  const tasks: Task[] = mode === 'always' ? [change, shipper(missingOn, installed), { kind: 'restart', name: HANDLER }] : [change, ...(mode === 'flush' ? [{ kind: 'flush' } as const] : []), shipper(missingOn, installed)];
  return { tasks, forceHandlers: mode === 'force' };
}

/** Monday: the package was missing everywhere. Tuesday: repaired, and run again. */
function untilToday(): { hosts: Host[]; installed: Set<string>; monday: PlayRun; tuesday: PlayRun } {
  const hosts = webServers();
  const installed = new Set<string>();
  const monday = runPlay(hosts, playbook('end', NEW_DB, ALL, installed));
  const tuesday = runPlay(hosts, playbook('end', NEW_DB, [], installed));
  return { hosts, installed, monday, tuesday };
}

function replay(id: string, mode: Mode, restartNow: boolean, fix?: { title: LocalizedText; detail: LocalizedText }): Trace {
  const { hosts, tuesday } = untilToday();
  const t = yardTrace(`old-config-${id}`, L('orders-app and the database that is gone', 'orders-app và database đã biến mất'));
  if (!fix) {
    t.phase(L('Tuesday', 'Thứ ba'));
    t.hop('control', 'web', { duration: 60_000, title: L('The playbook runs, no host fails', 'Playbook chạy, không host nào lỗi'), detail: L('The package is installed now, and the file is as it should be.', 'Gói đã được cài, và file đúng như phải thế.'), state: [recapPanel(tuesday)] });
    t.phase(L('Wednesday, 08:00: db1 is switched off', 'Thứ tư, 08:00: tắt db1'));
    const old = hosts.filter(stale).length;
    t.hop('web', 'clients', { duration: 1000, status: 'error', title: L('Orders fail', 'Đặt hàng thất bại'), detail: L(`${old} of ${hosts.length} servers cannot reach their database.`, `${old} trên ${hosts.length} máy chủ không tới được database.`) });
    return t.build({ ok: false, code: 'old-database', summary: L('The shop is down, although the change was made on every server two days ago.', 'Cửa hàng sập, dù thay đổi đã được thực hiện trên mọi máy chủ từ hai ngày trước.') }, { now: old });
  }
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  t.local('control', { duration: 1000, ...fix });
  if (restartNow)
    for (const host of hosts) host.running = [...host.file];
  const installed = new Set(ALL);
  const today = runPlay(hosts, playbook(mode, NEW_DB, [], installed));
  const now = hosts.filter(stale).length;
  t.hop('control', 'web', { duration: 60_000, status: now === 0 ? 'success' : 'error', title: now === 0 ? L('All servers use db2', 'Mọi máy chủ dùng db2') : L(`${now} servers still use db1`, `${now} máy chủ vẫn dùng db1`), detail: now === 0 ? L('Orders work again.', 'Đặt hàng lại được rồi.') : L('The file has not changed, so nobody is notified.', 'File không thay đổi, nên không ai được báo.'), state: [recapPanel(today), hostPanel(hosts, 'db_host', 'today')] });
  t.phase(L('The next change, and the mirror fails again', 'Thay đổi kế tiếp, và mirror lại lỗi'));
  // A new package version, so it has to be installed again.
  const next = runPlay(hosts, playbook(mode, POOL, NEXT_BROKEN, new Set()));
  const later = hosts.filter(stale).length;
  t.hop('control', 'web', { duration: 60_000, status: later === 0 ? 'success' : 'error', title: later === 0 ? L('File and process agree everywhere', 'File và tiến trình khớp nhau ở mọi nơi') : L(`${later} servers have a new file and an old process`, `${later} máy chủ có file mới và tiến trình cũ`), detail: L(`${next.recap.filter((row) => row.failed > 0).length} hosts failed at the package.`, `${next.recap.filter((row) => row.failed > 0).length} host lỗi ở bước cài gói.`), state: [recapPanel(next, 'next'), hostPanel(hosts, 'db_pool', 'later')] });
  const ok = now === 0 && later === 0;
  return t.build({ ok, code: ok ? 'in-step' : now > 0 ? 'still-old' : 'happens-again', summary: ok ? L('Repaired today, and the next error cannot separate file and process.', 'Hôm nay đã sửa xong, và lỗi kế tiếp không tách được file khỏi tiến trình.') : now > 0 ? L('The shop is still down.', 'Cửa hàng vẫn sập.') : L('The shop works, until the next failed task.', 'Cửa hàng chạy lại, cho tới lần task lỗi kế tiếp.') }, { now, later });
}

// --- Diagnostics ------------------------------------------------------------------------------

const PLAYBOOK = [
  '- hosts: web',
  '  become: true',
  '  tasks:',
  '    - name: Write app.conf',
  '      ansible.builtin.template:',
  '        src: app.conf.j2',
  `        dest: ${CONF}`,
  `      notify: ${HANDLER}`,
  '    - name: Install log-shipper',
  '      ansible.builtin.package:',
  '        name: log-shipper',
  '        state: present',
  '  handlers:',
  `    - name: ${HANDLER}`,
  '      ansible.builtin.service:',
  `        name: ${SERVICE}`,
  '        state: restarted',
];
const GREP = `ansible web -b -a "grep db_host ${CONF}"`;
const TIMES = `ansible web -b -m shell -a "stat -c %.19y ${CONF}; systemctl show ${SERVICE} -p ActiveEnterTimestamp --value"`;
const adHoc = (lines: (host: Host) => string[]) => untilToday().hosts.slice(0, 4).flatMap((host) => [`${host.name} | CHANGED | rc=0 >>`, ...lines(host)]);

const FIXES: Record<string, { mode: Mode; restartNow: boolean; title: LocalizedText; detail: LocalizedText; feedback: LocalizedText }> = {
  force: {
    mode: 'force',
    restartNow: false,
    title: same('force_handlers: true'),
    detail: L('Notified handlers run even on hosts that failed.', 'Handler đã được báo vẫn chạy, kể cả trên host đã lỗi.'),
    feedback: L('Good against the next accident, but it only concerns handlers that were **notified**. Monday\'s notification is gone, today the template reports ok, and nothing restarts. The shop is still down.', 'Tốt cho tai nạn lần sau, nhưng nó chỉ áp dụng cho handler đã được **báo**. Thông báo của thứ hai đã mất, hôm nay template báo ok, và không có gì khởi động lại. Cửa hàng vẫn sập.'),
  },
  flush: {
    mode: 'flush',
    restartNow: false,
    title: same('meta: flush_handlers'),
    detail: L('The handler runs right after the configuration was written.', 'Handler chạy ngay sau khi cấu hình được ghi.'),
    feedback: L('The right place for the future. But flushing runs the handlers that are waiting, and none is: the file has been right since Monday. The servers of today need a restart from somebody.', 'Đúng chỗ cho tương lai. Nhưng flush chỉ chạy các handler đang chờ, mà không có cái nào: file đã đúng từ thứ hai. Các máy chủ hôm nay cần được ai đó khởi động lại.'),
  },
  once: {
    mode: 'end',
    restartNow: true,
    title: L('Restart the service on all web servers', 'Khởi động lại dịch vụ trên mọi máy web'),
    detail: same('ansible web -b --forks 3 -m ansible.builtin.service -a "name=orders-app state=restarted"'),
    feedback: L('The shop is back. The playbook is the same as on Monday, though, and with the next failed task some servers will again have a new file and an old process, without any sign of it.', 'Cửa hàng đã trở lại. Nhưng playbook vẫn y như hôm thứ hai, và với lần task lỗi kế tiếp, vài máy lại có file mới với tiến trình cũ mà không có dấu hiệu nào.'),
  },
  always: {
    mode: 'always',
    restartNow: false,
    title: L('A restart task at the end instead of a handler', 'Một task khởi động lại ở cuối thay cho handler'),
    detail: L('It runs every time, changed or not.', 'Lần nào nó cũng chạy, dù có thay đổi hay không.'),
    feedback: L('It helps today, because today every task before it succeeds. When the package fails again, those hosts never get to the last task. And every harmless run now restarts the shop.', 'Hôm nay nó có ích, vì hôm nay mọi task trước nó đều thành công. Khi gói lại lỗi, những host đó không bao giờ tới được task cuối. Và giờ lần chạy vô hại nào cũng khởi động lại cửa hàng.'),
  },
  both: {
    mode: 'flush',
    restartNow: true,
    title: L('Restart once, and flush the handlers after the template', 'Khởi động lại một lần, và flush handler sau template'),
    detail: L('A repair for today and a change in the playbook.', 'Một lần sửa cho hôm nay và một thay đổi trong playbook.'),
    feedback: L('Fixed. The restart brings processes and files together again. From now on the restart follows the change directly, and whatever fails later cannot get between them.', 'Đã sửa xong. Lần khởi động lại đưa tiến trình và file khớp nhau trở lại. Từ giờ, việc khởi động lại đi ngay sau thay đổi, và thứ gì lỗi sau đó cũng không chen vào giữa được.'),
  },
};

export const oldConfig: ChallengeDefinition = {
  brief: L(
    'The database of the shop moved to `db2`. The playbook changed the configuration on all twelve web servers on **Monday**. There was an error with some package, it was repaired, and on **Tuesday** the run was green. On **Wednesday** at eight the old database `db1` was switched off, and since then no order goes through. The configuration file is right on every server. The colleague who switched off `db1` says: "Ansible says it is all ok."',
    'Database của cửa hàng đã chuyển sang `db2`. Playbook đổi cấu hình trên cả mười hai máy web vào **thứ hai**. Có một lỗi với gói phần mềm nào đó, lỗi được sửa, và **thứ ba** lần chạy đã xanh. Tám giờ sáng **thứ tư**, database cũ `db1` bị tắt, và từ đó không đơn nào qua được. File cấu hình trên máy nào cũng đúng. Người đồng nghiệp đã tắt `db1` nói: "Ansible báo ok hết mà."',
  ),
  objective: L('All servers use the new database now, and after the next change file and process agree on every server, even if a later task fails.', 'Ngay bây giờ mọi máy chủ dùng database mới, và sau thay đổi kế tiếp, file khớp với tiến trình trên mọi máy, kể cả khi một task phía sau bị lỗi.'),
  symptom: () => replay('symptom', 'end', false),
  diagnostics: [
    { id: 'file', label: L('The configuration on the servers', 'Cấu hình trên các máy chủ'), command: `${GREP} --limit 'web[0:3]'`, run: () => shell(`${GREP} --limit 'web[0:3]'`, adHoc((host) => [`db_host = ${setting(host.file, 'db_host')}`])) },
    { id: 'times', label: L('When was the file written, and when did the service start?', 'File được ghi lúc nào, và dịch vụ khởi động lúc nào?'), command: `${TIMES} --limit 'web[0:3]'`, run: () => shell(`${TIMES} --limit 'web[0:3]'`, adHoc((host) => ['2026-12-21 22:04:11', stale(host) ? 'Mon 2026-11-30 09:12:40 UTC' : 'Mon 2026-12-21 22:04:19 UTC'])) },
    { id: 'monday', label: L('The end of Monday\'s output', 'Phần cuối kết quả của thứ hai'), command: 'tail -n 32 monday.log', run: () => shell('tail -n 32 monday.log', playLines(untilToday().monday).slice(-32)) },
    { id: 'tuesday', label: L('Tuesday\'s output', 'Kết quả của thứ ba'), command: 'cat tuesday.log', run: () => shell('cat tuesday.log', playLines(untilToday().tuesday)) },
    { id: 'playbook', label: L('The playbook', 'Playbook'), command: 'cat site.yml', run: () => shell('cat site.yml', PLAYBOOK) },
  ],
  fixes: [
    { id: 'force', label: L('Set force_handlers: true and run the playbook', 'Đặt force_handlers: true rồi chạy playbook') },
    { id: 'always', label: L('Replace the handler by a restart task at the end, and run the playbook', 'Thay handler bằng một task khởi động lại ở cuối, rồi chạy playbook') },
    { id: 'once', label: L('Restart orders-app on all servers with one ad-hoc command', 'Khởi động lại orders-app trên mọi máy bằng một lệnh ad-hoc') },
    { id: 'both', label: L('Restart once, and add meta: flush_handlers after the template', 'Khởi động lại một lần, và thêm meta: flush_handlers sau template') },
    { id: 'flush', label: L('Add meta: flush_handlers after the template and run the playbook', 'Thêm meta: flush_handlers sau template rồi chạy playbook') },
  ],
  attempt(fixId) {
    const fix = FIXES[fixId];
    if (!fix) return { solved: false, trace: replay('none', 'end', false), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const trace = replay(fixId, fix.mode, fix.restartNow, { title: fix.title, detail: fix.detail });
    return { solved: trace.outcome.ok, trace, feedback: fix.feedback };
  },
  hints: [
    L('A service reads its file when it starts. Compare two times: when was the file written, and since when does the process run?', 'Dịch vụ đọc file khi khởi động. Hãy so hai mốc thời gian: file được ghi lúc nào, và tiến trình chạy từ bao giờ?'),
    L('Look for the line RUNNING HANDLER in both outputs. Why is it missing on Monday, and why on Tuesday?', 'Hãy tìm dòng RUNNING HANDLER trong cả hai kết quả. Vì sao thứ hai không có, và vì sao thứ ba cũng không?'),
    L('There are two problems: twelve servers with an old process today, and a playbook in which any later error can swallow the restart.', 'Có hai vấn đề: mười hai máy chủ với tiến trình cũ hôm nay, và một playbook mà lỗi nào phía sau cũng có thể nuốt mất việc khởi động lại.'),
  ],
  solution: L(
    'On Monday the template task wrote the file and **notified** the handler. Handlers run after all tasks, but the package task failed on every host first, and a failed host does not run its handlers. On Tuesday the file was already right: the task said `ok`, and only `changed` notifies. So the playbook was green and the restart was lost for good. The repair has two parts. **Now**: restart the service, a few servers at a time. **For the future**: put `meta: flush_handlers` directly after the tasks that belong to the service, then a health check, and only then the unrelated rest. `force_handlers: true` is a second net. A better design splits the play: what has nothing to do with `orders-app` should not be able to interrupt it. And before you switch off something old, ask the running processes who still uses it, not the files.',
    'Thứ hai, task template ghi file và **báo** cho handler. Handler chạy sau mọi task, nhưng task cài gói đã lỗi trên mọi host trước đó, và host đã lỗi thì không chạy handler của nó. Thứ ba, file đã đúng sẵn: task báo `ok`, mà chỉ `changed` mới báo cho handler. Thế là playbook xanh, còn lần khởi động lại thì mất hẳn. Việc sửa có hai phần. **Ngay bây giờ**: khởi động lại dịch vụ, mỗi lần vài máy. **Cho tương lai**: đặt `meta: flush_handlers` ngay sau các task thuộc về dịch vụ, rồi một health check, và sau đó mới tới phần không liên quan. `force_handlers: true` là tấm lưới thứ hai. Thiết kế tốt hơn là tách play: thứ không liên quan tới `orders-app` không nên có khả năng cắt ngang nó. Và trước khi tắt một thứ cũ, hãy hỏi các tiến trình đang chạy xem ai còn dùng nó, đừng hỏi các file.',
  ),
};
