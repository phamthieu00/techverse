import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace } from '@techverse/lab-engine';
import type { Session } from '@techverse/practice-room';
import { FLAG, WAYS_UP } from './jobs/climb-to-root';
import { AFTER_MISSING_SLASH, AFTER_WEAK_PASSWORD, BACKUP, HASHES, hostOf, LEARNER_HOME, MIA_PASSWORD, paperboat, SHOP, WORKBENCH } from './jobs/paperboat';

/**
 * The jobs of the room as one intrusion. Every line of output comes from the
 * same simulated machines the learner works on: the commands are typed into a
 * session, once against Paperboat as it was and once against it repaired.
 */

const LOOT = `${LEARNER_HOME}/loot.txt`;

function machines(repaired: boolean): Session {
  const workbench = { files: { [LOOT]: { content: HASHES, owner: 'learner' } } };
  if (!repaired) return paperboat({ workbench, backup: { files: WAYS_UP } });
  const session = paperboat({
    workbench,
    shop: { files: AFTER_MISSING_SLASH },
    backup: {
      files: {
        ...WAYS_UP,
        ...AFTER_WEAK_PASSWORD,
        '/etc/sudoers.d/backup-cleanup': { content: 'mia ALL=(root) NOPASSWD: /usr/local/sbin/prune-backups ""\n', mode: 0o440 },
        '/opt/backup': { dir: true, mode: 0o755 },
        '/opt/backup/run.sh': { content: '#!/bin/bash\ncp /srv/orders/orders.csv /srv/backups/orders-nightly.csv\n', mode: 0o755 },
      },
    },
  });
  hostOf(session, 'backup').passwords.set('mia', null);
  return session;
}

/** Types lines and returns what they printed, one entry per screen line. */
function type(session: Session, ...lines: string[]): string[] {
  const from = session.lines.at(-1)?.id ?? 0;
  for (const text of lines) session.send({ kind: 'line', text });
  return session.lines
    .filter((line) => line.id > from && (line.kind === 'out' || line.kind === 'err'))
    .flatMap((line) => (typeof line.text === 'string' ? line.text.split('\n') : []))
    .filter((line) => line.trim() !== '');
}

const screen = (nodeId: string, title: string, rows: string[]): StatePanel[] => [{ id: `${nodeId}-screen`, nodeId, title: same(title), rows: rows.map((row) => [row]) }];
const lastOf = (session: Session, match: RegExp, count: number): string[] =>
  hostOf(session, 'backup').fs.read('/var/log/auth.log').split('\n').filter((line) => match.test(line)).slice(-count);

function builder(id: string, title: LocalizedText) {
  return traceBuilder({
    id: `hacking-chain-${id}`,
    title,
    nodes: [
      { id: 'intruder', kind: 'client', label: L('Intruder', 'Kẻ xâm nhập'), caption: WORKBENCH, position: { x: 0, y: 160 } },
      { id: 'redis', kind: 'cache', label: same('Redis'), caption: `${SHOP}:6379`, position: { x: 270, y: 0 } },
      { id: 'nginx', kind: 'server', label: L('Shop, nginx', 'Cửa hàng, nginx'), caption: `${SHOP}:80`, position: { x: 270, y: 160 } },
      { id: 'disk', kind: 'storage', label: L('Files of the shop', 'File của cửa hàng'), caption: '/srv/shop', position: { x: 520, y: 80 } },
      { id: 'backup', kind: 'server', label: L('Backup server', 'Máy sao lưu'), caption: `${BACKUP}:22`, position: { x: 270, y: 320 } },
      { id: 'watch', kind: 'user', label: L('Night shift', 'Ca trực đêm'), caption: L('reads the logs', 'đọc log'), position: { x: 520, y: 320 } },
    ],
    links: [
      { id: 'intruder-redis', a: 'intruder', b: 'redis' },
      { id: 'intruder-nginx', a: 'intruder', b: 'nginx' },
      { id: 'nginx-disk', a: 'nginx', b: 'disk' },
      { id: 'intruder-backup', a: 'intruder', b: 'backup', label: 'ssh' },
      { id: 'backup-watch', a: 'backup', b: 'watch', label: 'auth.log', logical: true },
    ],
    lanes: ['intruder', 'redis', 'nginx', 'disk', 'backup', 'watch'],
  });
}

const PHASES = {
  scan: L('Job 1: look', 'Nhiệm vụ 1: quan sát'),
  redis: L('Job 1: Redis', 'Nhiệm vụ 1: Redis'),
  slash: L('Job 2: the missing slash', 'Nhiệm vụ 2: dấu gạch chéo bị thiếu'),
  password: L('Job 3: one password twice', 'Nhiệm vụ 3: một mật khẩu dùng hai nơi'),
  root: L('Job 4: up to root', 'Nhiệm vụ 4: lên root'),
  watch: L('Job 5: who is watching?', 'Nhiệm vụ 5: ai đang trông?'),
};

const FIND = 'find /srv/backups -maxdepth 0 -exec /bin/bash \\;';
const TABLE = '/static../backups/users.sql';

export function brokenChain(): Trace {
  const session = machines(false);
  const t = builder('as-found', L('From a port scan to root', 'Từ một lần quét cổng tới root'));

  t.phase(PHASES.scan);
  const ports = type(session, `nmap -p- ${SHOP}`).filter((line) => /^(PORT|\d+\/tcp)/.test(line));
  t.hop('intruder', 'nginx', { duration: 60, title: L('Scan all 65,535 ports', 'Quét cả 65.535 cổng'), detail: L('Nothing is attacked yet. The intruder asks every port of the shop whether anybody is there.', 'Chưa có gì bị tấn công. Kẻ xâm nhập hỏi từng cổng của máy shop xem có ai ở đó không.') });
  t.hop('nginx', 'intruder', { title: L('Three doors answer', 'Ba cánh cửa trả lời'), detail: L('SSH and the web shop are expected. Port 6379 is not: that is Redis, open to the whole network.', 'SSH và cửa hàng web thì dễ hiểu. Cổng 6379 thì không: đó là Redis, đang mở ra cả mạng.'), state: screen('intruder', `nmap -p- ${SHOP}`, ports) });

  t.phase(PHASES.redis);
  t.hop('intruder', 'redis', { title: same('GET session:c91e'), detail: L('No password is asked, because none was ever set.', 'Không ai hỏi mật khẩu, vì chưa từng có mật khẩu nào được đặt.') });
  t.hop('redis', 'intruder', { title: L('Somebody’s open session', 'Phiên đang mở của ai đó'), detail: L('This entry is an accountant who is logged in right now. Whoever holds the session id can act as them.', 'Mục này là một kế toán đang đăng nhập ngay lúc này. Ai cầm id của phiên thì hành động được dưới tên người đó.'), state: screen('intruder', `redis-cli -h ${SHOP}`, type(session, `redis-cli -h ${SHOP} GET session:c91e`)) });

  t.phase(PHASES.slash);
  const table = type(session, `curl -s http://${SHOP}${TABLE}`);
  t.hop('intruder', 'nginx', { title: { en: `GET ${TABLE}`, vi: `GET ${TABLE}` }, detail: L('The address points at the picture folder, followed by two dots.', 'Địa chỉ trỏ vào thư mục hình ảnh, theo sau là hai dấu chấm.') });
  t.hop('nginx', 'disk', { title: same('/srv/shop/static/../backups/users.sql'), detail: L('`location /static` without a slash and `alias …/static/` with one: nginx glues the rest on, and the path climbs out of the folder.', '`location /static` thiếu gạch chéo còn `alias …/static/` thì có: nginx dán phần còn lại vào, và đường dẫn leo ra khỏi thư mục.') });
  t.hop('disk', 'nginx', { title: L('The users table', 'Bảng người dùng'), detail: L('A backup that lay next to the pictures.', 'Một bản sao lưu nằm cạnh các bức hình.') });
  t.hop('nginx', 'intruder', { title: L('200 OK, five password hashes', '200 OK, năm hash mật khẩu'), detail: L('For nginx this was an ordinary download.', 'Với nginx, đây là một lượt tải bình thường.'), state: screen('intruder', 'users.sql', table.slice(3)) });

  t.phase(PHASES.password);
  const cracked = type(session, `john --format=raw-md5 --wordlist=wordlists/common.txt --rules ${LOOT}`).filter((line) => /\(\w+\)$/.test(line));
  t.local('intruder', { duration: 400, status: 'success', title: L('Guess the hashes at home', 'Đoán hash ngay tại nhà'), detail: L('Plain MD5 is fast, and the guessing happens on the intruder’s own machine. The shop notices nothing.', 'MD5 trần rất nhanh, và việc đoán diễn ra trên máy của chính kẻ xâm nhập. Cửa hàng không hay biết gì.'), state: screen('intruder', 'john --rules', cracked) });
  type(session, `ssh mia@${BACKUP}`, MIA_PASSWORD);
  t.hop('intruder', 'backup', { title: { en: `ssh mia@${BACKUP}`, vi: `ssh mia@${BACKUP}` }, detail: L('The same password was used for the shop and for the backup server.', 'Cùng một mật khẩu được dùng cho cửa hàng và cho máy sao lưu.') });
  t.local('backup', { status: 'error', title: L('Welcome, mia', 'Chào mừng, mia'), detail: L('The server cannot tell mia from somebody who knows mia’s password.', 'Máy chủ không phân biệt được mia với một người biết mật khẩu của mia.'), state: screen('backup', 'auth.log', lastOf(session, /Accepted/, 1)) });

  t.phase(PHASES.root);
  type(session, `sudo ${FIND}`);
  const root = type(session, 'whoami', 'cat /root/flag.txt');
  t.local('backup', { status: 'error', title: L('sudo find … -exec /bin/bash', 'sudo find … -exec /bin/bash'), detail: L('mia may run `find` as root to delete old backups. `find` can start other programs, and what root starts is root.', 'mia được chạy `find` với quyền root để xoá bản sao lưu cũ. `find` gọi được chương trình khác, mà thứ do root gọi thì cũng là root.'), state: screen('backup', 'root@backup', root) });

  t.phase(PHASES.watch);
  t.local('watch', { status: 'error', title: L('It was all in the log', 'Tất cả đều nằm trong log'), detail: L('A login with a password where people use keys, then sudo with `-exec`. Two lines tell the story, and nobody read them.', 'Một lần đăng nhập bằng mật khẩu ở nơi mọi người dùng khoá, rồi sudo kèm `-exec`. Hai dòng kể hết câu chuyện, và không ai đọc chúng.'), state: screen('watch', 'auth.log', lastOf(session, /Accepted|COMMAND/, 2)) });

  return t.build({ ok: false, code: root.includes(FLAG) ? 'root' : 'stopped', summary: L('One open port, one missing character, one reused password and one star in sudoers: root on the backup server.', 'Một cổng mở, một ký tự thiếu, một mật khẩu dùng lại và một dấu sao trong sudoers: root trên máy sao lưu.') }, { links: 5 });
}

export function repairedChain(): Trace {
  const session = machines(true);
  const t = builder('repaired', L('The same intruder, five controls', 'Vẫn kẻ xâm nhập đó, năm biện pháp chặn'));

  t.phase(PHASES.scan);
  const ports = type(session, `nmap -p- ${SHOP}`).filter((line) => /^(PORT|\d+\/tcp)/.test(line));
  t.hop('intruder', 'nginx', { duration: 60, title: L('Scan all 65,535 ports', 'Quét cả 65.535 cổng'), detail: L('Scanning cannot be prevented, and it does not need to be.', 'Không ngăn được việc quét, mà cũng không cần ngăn.') });
  t.hop('nginx', 'intruder', { title: L('Two doors answer', 'Hai cánh cửa trả lời'), detail: L('Only what the public or the administrators need is left.', 'Chỉ còn những gì khách hàng hoặc quản trị viên cần.'), state: screen('intruder', `nmap -p- ${SHOP}`, ports) });

  t.phase(PHASES.redis);
  t.hop('intruder', 'redis', { status: 'dropped', title: same('GET session:c91e'), detail: L('Redis listens on 127.0.0.1. For the shop on the same machine nothing has changed; for the network it is gone.', 'Redis lắng nghe trên 127.0.0.1. Với cửa hàng trên cùng máy, không có gì thay đổi; với mạng bên ngoài, nó đã biến mất.'), state: screen('intruder', `redis-cli -h ${SHOP}`, type(session, `redis-cli -h ${SHOP} GET session:c91e`)) });

  t.phase(PHASES.slash);
  const refused = type(session, `curl -i http://${SHOP}${TABLE}`);
  t.hop('intruder', 'nginx', { title: { en: `GET ${TABLE}`, vi: `GET ${TABLE}` }, detail: L('Word for word the same request.', 'Vẫn yêu cầu đó, đúng từng chữ.') });
  t.hop('nginx', 'intruder', { title: L('404 Not Found', '404 Not Found'), detail: L('`location /static/` no longer matches `/static..`, so the request goes to the shop, which knows no such page.', '`location /static/` không còn khớp với `/static..`, nên yêu cầu đi vào cửa hàng, nơi không có trang nào như vậy.'), state: screen('intruder', 'curl -i', refused.slice(0, 1)) });

  t.phase(PHASES.password);
  const denied = type(session, `ssh mia@${BACKUP}`);
  t.local('intruder', { title: L('Suppose the table had leaked last year', 'Cứ cho là bảng đó đã lộ từ năm ngoái'), detail: L('Then the intruder knows a password that once was right. A control is only worth something if it holds after the one before it has failed.', 'Khi đó kẻ xâm nhập biết một mật khẩu từng đúng. Một biện pháp chỉ có giá trị nếu nó vẫn đứng vững sau khi biện pháp phía trước đã đổ.') });
  t.hop('intruder', 'backup', { status: 'dropped', title: { en: `ssh mia@${BACKUP}`, vi: `ssh mia@${BACKUP}` }, detail: L('The server takes keys only. It does not even ask for the password.', 'Máy chủ chỉ nhận khoá. Nó thậm chí không hỏi mật khẩu.'), state: screen('intruder', `ssh mia@${BACKUP}`, denied) });

  t.phase(PHASES.root);
  const sudo = session.runAs(hostOf(session, 'backup'), 'mia', `sudo -n ${FIND}`);
  t.local('backup', { title: L('Suppose mia’s laptop was stolen, key and all', 'Cứ cho là laptop của mia bị lấy cắp, kèm cả khoá'), detail: L('Now the intruder really is logged in as mia.', 'Giờ kẻ xâm nhập thật sự đang đăng nhập bằng tài khoản mia.') });
  t.local('backup', { status: 'success', title: L('sudo says no', 'sudo từ chối'), detail: L('mia may start one script that root owns and that takes no arguments. `find` is not on the list, and the nightly script can no longer be edited.', 'mia chỉ được gọi một script do root sở hữu và không nhận đối số. `find` không có trong danh sách, và script chạy đêm cũng không sửa được nữa.'), state: screen('backup', 'mia@backup', (sudo.err ?? '').split('\n').filter(Boolean)) });

  t.phase(PHASES.watch);
  t.hop('backup', 'watch', { title: L('An alert, minutes later', 'Một cảnh báo, chỉ sau vài phút'), detail: L('mia never runs refused sudo commands. One such line is rare enough to wake somebody.', 'mia chưa bao giờ chạy lệnh sudo bị từ chối. Một dòng như thế đủ hiếm để đánh thức ai đó.'), state: screen('watch', 'auth.log', lastOf(session, /command not allowed/, 1)) });
  t.local('watch', { status: 'success', title: L('The key is revoked, the session ended', 'Thu hồi khoá, chấm dứt phiên'), detail: L('The intruder got as far as one ordinary account, and only because two things were given to them.', 'Kẻ xâm nhập chỉ đi tới được một tài khoản thường, mà cũng chỉ vì ta đã cho không chúng hai thứ.') });

  return t.build({ ok: true, code: sudo.code === 0 ? 'root' : 'stopped', summary: L('Every link holds on its own. The intruder would need five mistakes to line up, and somebody is watching.', 'Mắt xích nào cũng tự đứng vững. Kẻ xâm nhập cần tới năm sai lầm cùng lúc, và có người đang trông.') }, { links: 5 });
}
