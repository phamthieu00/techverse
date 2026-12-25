import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminalPanel } from '../cluster-harbor/kube';
import { CONF, playLines, recapLines, runPlay, setting, stale, webServers, type Host, type Play, type PlayRun, type Task } from './ansible';

/**
 * Three runs of one playbook: twice in a row, with an error after the
 * configuration was written, and in batches with a value that some servers
 * cannot carry. Everything is computed in `ansible.ts`.
 */

export const NODES: TraceNode[] = [
  { id: 'engineer', kind: 'user', label: L('Engineer', 'Kỹ sư'), caption: 'git, ansible-playbook', position: { x: 0, y: 0 } },
  { id: 'control', kind: 'process', label: L('Control node', 'Máy điều khiển'), caption: L('inventory and playbooks', 'inventory và playbook'), position: { x: 230, y: 0 } },
  { id: 'web', kind: 'server', label: L('Group web', 'Nhóm web'), caption: 'orders-app', position: { x: 480, y: 0 } },
  { id: 'clients', kind: 'client', label: L('Customers', 'Khách hàng'), caption: L('through a load balancer', 'qua load balancer'), position: { x: 730, y: 0 } },
];
export const LINKS: TraceLink[] = [
  { id: 'engineer-control', a: 'engineer', b: 'control', label: L('starts', 'khởi chạy') },
  { id: 'control-web', a: 'control', b: 'web', label: 'SSH' },
  { id: 'web-clients', a: 'web', b: 'clients', label: 'HTTP' },
];

export function yardTrace(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id: `ansible-${id}`, title, nodes: NODES, links: LINKS, lanes: ['engineer', 'control', 'web', 'clients'] });
}

export function hostPanel(hosts: Host[], key: string, id = 'hosts'): StatePanel {
  return {
    id,
    nodeId: 'web',
    title: L(`${key}: on disk and in the process`, `${key}: trên đĩa và trong tiến trình`),
    columns: ['host', L('on disk', 'trên đĩa'), L('in the process', 'trong tiến trình'), L('service', 'dịch vụ')],
    rows: hosts.map((host): Label[] => [host.name, setting(host.file, key) ?? '-', setting(host.running, key) ?? '-', !host.up ? L('down', 'sập') : stale(host) ? L('runs with old values', 'chạy với giá trị cũ') : L('up to date', 'đã cập nhật')]),
  };
}

export const recapPanel = (run: PlayRun, id = 'recap'): StatePanel => terminalPanel('control', 'ansible-playbook site.yml', recapLines(run), id);
const outputPanel = (run: PlayRun): StatePanel => terminalPanel('control', 'ansible-playbook site.yml', playLines(run), 'output');

export const NEW_DB = ['db_host = db2.shop.example', 'workers = 4'];
export const MANY_WORKERS = ['db_host = db2.shop.example', 'workers = 16'];

export const template = (lines: string[], notify = true): Task => ({ kind: 'template', name: 'Write app.conf', lines, notify });
export const VERIFY: Task = { kind: 'verify', name: 'Wait until the health check answers' };
export const shipper = (missingOn: string[], installed: Set<string>): Task => ({ kind: 'package', name: 'Install log-shipper', missingOn, installed });

export function runTwice(): Trace {
  const hosts = webServers(3);
  const play: Play = { tasks: [template(NEW_DB)] };
  const first = runPlay(hosts, play);
  const second = runPlay(hosts, play);
  const byShell = webServers(3);
  const shell: Play = { tasks: [{ kind: 'shell', name: 'Append db_host', line: 'db_host = db2.shop.example', notify: true }] };
  runPlay(byShell, shell);
  const again = runPlay(byShell, shell);
  const t = yardTrace('twice', L('The same playbook, twice', 'Cùng một playbook, hai lần'));
  t.phase(L('With the template module', 'Với module template'));
  t.hop('engineer', 'control', { duration: 1000, title: same('ansible-playbook site.yml'), detail: L('The playbook describes a state: this file has this content.', 'Playbook mô tả một trạng thái: file này có nội dung này.') });
  t.hop('control', 'web', { duration: 6000, title: L('First run: changed', 'Lần chạy đầu: changed'), detail: L(`The module compares \`${CONF}\` with the rendered template, sees a difference and writes the file. The task notifies the handler, which restarts the service at the end.`, `Module so \`${CONF}\` với template đã render, thấy khác biệt và ghi file. Task báo cho handler, thứ sẽ khởi động lại dịch vụ ở cuối.`), state: [outputPanel(first), hostPanel(hosts, 'db_host')] });
  t.hop('control', 'web', { duration: 3000, status: 'success', title: L('Second run: ok', 'Lần chạy thứ hai: ok'), detail: L('Nothing to do, nothing notified, no restart. This is what idempotent means: running it again changes nothing.', 'Không có gì để làm, không báo cho ai, không khởi động lại. Idempotent nghĩa là vậy: chạy lại không làm thay đổi gì.'), state: [recapPanel(second)] });
  t.phase(L('With a shell command', 'Với một lệnh shell'));
  t.hop('control', 'web', { duration: 6000, status: 'error', title: L('echo … >> app.conf, also twice', 'echo … >> app.conf, cũng hai lần'), detail: L('A command does not know whether its work is done already. It is reported as changed each time, the line is there twice, and customers get a restart for nothing.', 'Một câu lệnh không biết việc của nó đã xong hay chưa. Lần nào nó cũng báo changed, dòng đó nằm trong file hai lần, và khách phải chịu một lần khởi động lại vô ích.'), state: [recapPanel(again), terminalPanel('web', `cat ${CONF}`, byShell[0]?.file ?? [], 'file')] });
  const changes = (run: PlayRun) => run.recap.reduce((sum, row) => sum + row.changed, 0);
  return t.build({ ok: true, code: 'idempotent', summary: L('Describe the state with a module. Then a second run is a check, not a risk.', 'Hãy mô tả trạng thái bằng module. Khi đó lần chạy thứ hai là một phép kiểm tra, không phải một rủi ro.') }, { second: changes(second), again: changes(again) });
}

export function handlerSkipped(): Trace {
  const hosts = webServers(3);
  const installed = new Set<string>();
  const first = runPlay(hosts, { tasks: [template(NEW_DB), shipper(['web2'], installed)] });
  const halfway = hostPanel(hosts, 'db_host', 'halfway');
  const second = runPlay(hosts, { tasks: [template(NEW_DB), shipper([], installed)] });
  const left = hosts.filter(stale).length;
  const t = yardTrace('skipped', L('The handler that never ran', 'Handler không bao giờ chạy'));
  t.phase(L('Monday', 'Thứ hai'));
  t.hop('control', 'web', { duration: 4000, title: L('Write app.conf: changed on three hosts', 'Ghi app.conf: changed trên ba host'), detail: L('Three hosts have notified the handler. It waits for the end of the tasks.', 'Ba host đã báo cho handler. Nó chờ tới khi hết các task.') });
  t.hop('control', 'web', { duration: 4000, status: 'error', title: L('Install log-shipper: failed on web2', 'Cài log-shipper: lỗi trên web2'), detail: L('A package mirror is out of date. That has nothing to do with the service.', 'Một mirror gói phần mềm đã cũ. Chuyện này không liên quan gì tới dịch vụ.') });
  t.hop('control', 'web', { duration: 4000, status: 'error', title: L('The handler runs on web1 and web3 only', 'Handler chỉ chạy trên web1 và web3'), detail: L('A host that has failed is out of the play, handlers included. On web2 the file is new and the process is old.', 'Host đã lỗi thì ra khỏi play, kể cả phần handler. Trên web2, file đã mới còn tiến trình vẫn cũ.'), state: [outputPanel(first), halfway] });
  t.phase(L('Tuesday, the mirror is repaired', 'Thứ ba, mirror đã được sửa'));
  t.hop('control', 'web', { duration: 4000, status: 'error', title: L('Everything is green, and web2 is still old', 'Mọi thứ đều xanh, và web2 vẫn cũ'), detail: L('The file is already right, so the task says ok, and ok notifies nobody. No later run will ever restart web2.', 'File đã đúng sẵn nên task báo ok, mà ok thì không báo cho ai. Không lần chạy nào sau này khởi động lại web2 nữa.'), state: [recapPanel(second), hostPanel(hosts, 'db_host')] });
  t.hop('web', 'clients', { duration: 1000, status: 'error', title: L('One of three servers uses the old database', 'Một trong ba máy chủ dùng database cũ'), detail: L('`meta: flush_handlers` right after the file would have restarted it before anything else could fail.', '`meta: flush_handlers` ngay sau bước ghi file đã khởi động lại nó trước khi có thứ gì khác kịp lỗi.') });
  return t.build({ ok: false, code: 'handler-lost', summary: L('A notification lives only as long as the play. If the host fails first, it is lost for good.', 'Một thông báo chỉ sống trong phạm vi play đó. Nếu host lỗi trước, nó mất hẳn.') }, { stale: left, failedSecond: second.recap.filter((row) => row.failed > 0).length });
}

export function inBatches(): Trace {
  const start = () => webServers().map((host) => ({ ...host, file: [...NEW_DB], running: [...NEW_DB] }));
  const tasks: Task[] = [template(MANY_WORKERS), { kind: 'flush' }, VERIFY];
  const [together, careful] = [start(), start()];
  const all = runPlay(together, { tasks });
  const rolling = runPlay(careful, { tasks, serial: 3, maxFail: 40 });
  const down = (hosts: Host[]) => hosts.filter((host) => !host.up).length;
  const t = yardTrace('batches', L('A bad value, all at once or in batches', 'Một giá trị sai, tất cả cùng lúc hay từng đợt'));
  t.phase(L('Without serial', 'Không có serial'));
  t.hop('engineer', 'control', { duration: 1000, title: L('workers: 16 instead of 4', 'workers: 16 thay vì 4'), detail: L('It worked in the test, on a machine with 16 GB. Eight of the twelve web servers have 4 GB.', 'Nó chạy tốt lúc thử, trên một máy 16 GB. Tám trong mười hai máy web chỉ có 4 GB.') });
  t.hop('control', 'web', { duration: 5000, status: 'error', title: L('Each task runs on all twelve', 'Mỗi task chạy trên cả mười hai'), detail: L('All are restarted at the same moment, and eight do not come back. The health check says so, but too late.', 'Tất cả khởi động lại cùng một lúc, và tám máy không trở lại. Health check có báo, nhưng đã muộn.'), state: [hostPanel(together, 'workers')] });
  t.hop('web', 'clients', { duration: 1000, status: 'error', title: L(`${together.length - down(together)} of 12 servers answer`, `${together.length - down(together)} trên 12 máy chủ trả lời`), detail: L(`During the restart it was ${all.lowest}.`, `Trong lúc khởi động lại là ${all.lowest}.`) });
  t.phase(same('serial: 3, max_fail_percentage: 40'));
  t.hop('control', 'web', { duration: 5000, status: 'info', title: L('The first three servers', 'Ba máy chủ đầu tiên'), detail: L('The whole play runs for web1 to web3, handlers and health check included. Two of three fail: 67% is more than 40%.', 'Cả play chạy cho web1 tới web3, gồm cả handler và health check. Hai trên ba máy lỗi: 67% lớn hơn 40%.'), state: [recapPanel(rolling)] });
  t.local('control', { duration: 1000, status: 'success', title: L('The play stops', 'Play dừng lại'), detail: L(`${rolling.untouched.length} servers were never touched and still run with the old value.`, `${rolling.untouched.length} máy chủ chưa hề bị động tới và vẫn chạy với giá trị cũ.`), state: [hostPanel(careful, 'workers')] });
  t.hop('web', 'clients', { duration: 1000, status: 'success', title: L(`${careful.length - down(careful)} of 12 servers answer`, `${careful.length - down(careful)} trên 12 máy chủ trả lời`), detail: L('Customers notice nothing, and the mistake is found.', 'Khách không nhận ra gì, và lỗi sai đã lộ diện.') });
  return t.build({ ok: true, code: 'contained', summary: L(`The same mistake costs ${down(together)} servers or ${down(careful)}.`, `Cùng một lỗi sai làm mất ${down(together)} máy chủ hoặc ${down(careful)}.`) }, { together: down(together), careful: down(careful), untouched: rolling.untouched.length });
}
