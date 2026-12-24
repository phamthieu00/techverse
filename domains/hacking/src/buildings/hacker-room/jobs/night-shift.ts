import { L } from '@techverse/i18n';
import { accountOf, accountsOf, clock, firewallVerdict, type Command, type Session } from '@techverse/practice-room';
import { AFTER_MISSING_SLASH, AFTER_WEAK_PASSWORD, authorized, giveOpsKey, happened, hostOf, KEYS, keyWorks, opsCanLogIn, pageStatus, paperboat, SHOP } from './paperboat';
import { PHASES, WRONG, type Job } from './types';

export const INTRUDER = '198.51.100.147';
/** Knocks all night and never gets in: the loudest address is not the answer. */
export const NOISE = '203.0.113.201';
export const PIPELINE = '192.0.2.80';
const ACCOUNT = 'deploy';
export const BACKDOOR = 'sysupd';
const LEAKED = 'december2026';
const HIDDEN = '/var/tmp/.cache/check.sh';
const CRON = '/etc/cron.d/logrotate-check';

const at = (hours: number, minutes: number, seconds = 0): number => Date.UTC(2026, 11, 24, hours, minutes, seconds);
const HOME_LINE = `${BACKDOOR}:x:0:0::/root:/bin/bash`;

function authLog(): string {
  const lines: [time: number, text: string][] = [];
  const ssh = (time: number, pid: number, text: string) => lines.push([time, `sshd[${pid}]: ${text}`]);
  const names = ['admin', 'test', 'oracle', 'ubuntu', 'git', 'postgres', 'user', 'guest'];
  for (let i = 0; i < 34; i++) {
    const name = names[i % names.length];
    ssh(at(1, 4 + i * 3, (i * 17) % 60), 1200 + i, `Failed password for invalid user ${name} from ${NOISE} port ${41000 + i * 7} ssh2`);
  }
  ssh(at(2, 0, 3), 1391, `Accepted publickey for deploy from ${PIPELINE} port 51544 ssh2: ED25519 SHA256:ci-paperboat`);
  for (let i = 0; i < 11; i++) {
    const name = ['root', 'ops', 'deploy'][i % 3];
    ssh(at(3, 8, 4 + i * 5), 1502 + i, `Failed password for ${name} from ${INTRUDER} port ${50212 + i} ssh2`);
  }
  ssh(at(3, 9, 6), 1514, `Accepted password for deploy from ${INTRUDER} port 50224 ssh2`);
  const sudo = (time: number, command: string) => lines.push([time, `sudo: deploy : TTY=pts/1 ; PWD=/home/deploy ; USER=root ; COMMAND=${command}`]);
  sudo(at(3, 10, 41), '/usr/bin/tee -a /etc/passwd');
  sudo(at(3, 12, 15), `/usr/bin/tee ${CRON}`);
  sudo(at(3, 13, 2), `/usr/bin/chmod 755 ${HIDDEN}`);
  ssh(at(9, 14, 50), 1702, 'Accepted publickey for ops from 10.10.5.2 port 40110 ssh2: ED25519 SHA256:ops-paperboat');
  return lines
    .sort((a, b) => a[0] - b[0])
    .map(([time, text]) => `${clock.syslog(time)} shop ${text}\n`)
    .join('');
}

function accessLog(): string {
  const entry = (time: number, ip: string, path: string, status: number, agent: string) => `${ip} - - [${clock.access(time)}] "GET ${path} HTTP/1.1" ${status} 345 "-" "${agent}"\n`;
  return [
    entry(at(2, 41), '192.0.2.61', '/', 200, 'Mozilla/5.0'),
    entry(at(3, 5, 12), INTRUDER, '/', 200, 'curl/8.5.0'),
    entry(at(3, 5, 40), INTRUDER, '/robots.txt', 200, 'curl/8.5.0'),
    entry(at(3, 6, 2), INTRUDER, '/admin', 302, 'curl/8.5.0'),
    entry(at(8, 30), '192.0.2.77', '/login', 200, 'Mozilla/5.0'),
  ].join('');
}

const wrong = (what: string, en: string, vi: string) => ({ code: 1, note: L(en, vi), fact: `${WRONG}${what}` });

/** `report ip …`, `report account …`, `report backdoor …`: writes a finding into the incident report. */
const report: Command = (ctx, args) => {
  const [field, value] = args;
  const answers: Record<string, string> = { ip: INTRUDER, account: ACCOUNT, backdoor: BACKDOOR };
  if (!field || !value || !(field in answers)) {
    return {
      code: 2,
      note: L('Writes a finding into the incident report:\n  report ip ADDRESS\n  report account NAME\n  report backdoor NAME', 'Ghi một phát hiện vào báo cáo sự cố:\n  report ip ĐỊA_CHỈ\n  report account TÊN\n  report backdoor TÊN'),
    };
  }
  if (value === answers[field]) {
    ctx.world.facts.add(`report:${field}`);
    return { note: L(`Noted in the report: ${field} ${value}`, `Đã ghi vào báo cáo: ${field} ${value}`) };
  }
  const { fact, ...reply } =
    field === 'ip' && value === NOISE
      ? wrong('noise', 'That address failed every single time. It is the kind of noise every public server hears. Look for an address that was let in.', 'Địa chỉ đó thất bại mọi lần. Đó là thứ tiếng ồn mà máy chủ công khai nào cũng nghe. Hãy tìm địa chỉ đã được cho vào.')
      : field === 'ip' && value === PIPELINE
        ? wrong('pipeline', 'That is the deploy pipeline. It logs in with its key at two every night, as it should.', 'Đó là pipeline triển khai. Nó đăng nhập bằng khoá lúc hai giờ mỗi đêm, đúng như phải thế.')
        : wrong(field, 'The logs do not support that. Check it against the lines that start with Accepted, and what happened after them.', 'Log không ủng hộ điều đó. Hãy đối chiếu với các dòng có chữ Accepted và những gì xảy ra sau chúng.');
  ctx.world.facts.add(fact);
  return reply;
};

const shopOf = (session: Session) => hostOf(session, 'shop');

function lockedOut(session: Session): boolean {
  const host = shopOf(session);
  return host.logins.every((login) => login.from !== INTRUDER) && [22, 80].every((port) => firewallVerdict(host, INTRUDER, port) !== 'pass');
}

function credentialsRevoked(session: Session): boolean {
  const host = shopOf(session);
  // Refusing passwords over ssh is not enough: sudo would still take this one.
  return host.passwords.get(ACCOUNT) !== LEAKED && !keyWorks(session, 'shop', ACCOUNT, KEYS.intruder);
}

function backdoorsGone(session: Session): boolean {
  const host = shopOf(session);
  if (accountsOf(host).some((account) => account.uid === 0 && account.name !== 'root') || accountOf(host, BACKDOOR)) return false;
  return host.fs.list('/etc/cron.d').every(([, node]) => node.type !== 'file' || !node.content.split('\n').some((line) => !line.trim().startsWith('#') && (line.includes(HIDDEN) || line.includes('/etc/passwd'))));
}

export const nightShift: Job = {
  id: 'night-shift',
  scored: true,
  phases: PHASES,
  target: 'shop',
  brief: L(
    `Your test is over, but it is 20:30 and Paperboat calls again: the shop server, ${SHOP}, behaves oddly since last night, and this time it was not you. The administrators' key is on your workbench. Work out from the logs who got in and how, write it in the report, then put them out for good.`,
    `Bài kiểm thử đã xong, nhưng 20:30 Paperboat lại gọi: máy shop, ${SHOP}, chạy lạ từ đêm qua, và lần này không phải do bạn. Khoá của quản trị viên đang ở trên máy bạn. Hãy dựa vào log để biết ai đã vào và vào bằng cách nào, ghi vào báo cáo, rồi đuổi hẳn chúng ra.`,
  ),
  start: () => {
    const session = paperboat(
      {
        backup: { files: AFTER_WEAK_PASSWORD },
        shop: {
          files: {
            ...AFTER_MISSING_SLASH,
            '/var/log/auth.log': { content: authLog(), group: 'adm', mode: 0o640 },
            '/var/log/nginx/access.log': { content: accessLog(), owner: 'www-data', group: 'adm', mode: 0o640 },
            '/home/deploy/README': { content: 'The pipeline logs in here every night at 02:00 with the key ci@paperboat.\nNo other key belongs in authorized_keys.\n\nPipeline đăng nhập ở đây lúc 02:00 mỗi đêm bằng khoá ci@paperboat.\nKhông khoá nào khác được nằm trong authorized_keys.\n', owner: 'deploy' },
            '/home/deploy/.ssh/authorized_keys': { content: authorized([KEYS.ci, 'ci@paperboat'], [KEYS.intruder, 'deploy@laptop']), owner: 'deploy', mode: 0o600 },
            [CRON]: { content: `# rotates logs\n*/5 * * * * root ${HIDDEN}\n`, mtime: at(3, 12, 15) },
            [HIDDEN]: { content: `#!/bin/bash\n# Puts the second root account back if somebody deletes it.\ngrep -q ${BACKDOOR} /etc/passwd || echo '${HOME_LINE}' >> /etc/passwd\n`, mode: 0o755, mtime: at(3, 12, 40) },
          },
          logins: [{ user: ACCOUNT, tty: 'pts/1', from: INTRUDER, since: at(3, 9, 6), pid: 1514 }],
        },
      },
      { report },
    );
    giveOpsKey(session);
    const { fs } = shopOf(session);
    fs.seed({ '/etc/passwd': `${fs.read('/etc/passwd')}${HOME_LINE}\n` });
    return session;
  },
  objectives: [
    {
      id: 'logs',
      phase: 'investigate',
      text: L(`Log in to the shop as ops and read who tried to log in last night.`, `Đăng nhập máy shop bằng ops và xem đêm qua ai đã thử đăng nhập.`),
      hint: L('Logins are in /var/log/auth.log. `grep Accepted` shows the ones that worked, `grep Failed` the ones that did not.', 'Các lần đăng nhập nằm trong /var/log/auth.log. `grep Accepted` cho thấy những lần thành công, `grep Failed` là những lần thất bại.'),
      commands: [`ssh ops@${SHOP}`, 'grep Accepted /var/log/auth.log'],
      done: happened('read:shop:/var/log/auth.log'),
    },
    {
      id: 'ip',
      phase: 'investigate',
      text: L('Report the address the intruder came from: `report ip ADDRESS`.', 'Báo cáo địa chỉ của kẻ xâm nhập: `report ip ĐỊA_CHỈ`.'),
      hint: L('The address with the most failures is not the one. Look for an address that failed a few times and was then accepted, with a password.', 'Địa chỉ thất bại nhiều nhất không phải là nó. Hãy tìm địa chỉ thất bại vài lần rồi được chấp nhận, bằng mật khẩu.'),
      commands: [`report ip ${INTRUDER}`],
      done: happened('report:ip'),
    },
    {
      id: 'account',
      phase: 'investigate',
      text: L('Report the account whose password they guessed: `report account NAME`.', 'Báo cáo tài khoản bị đoán ra mật khẩu: `report account TÊN`.'),
      hint: L('The same Accepted line names it.', 'Chính dòng Accepted đó có ghi tên.'),
      commands: [`report account ${ACCOUNT}`],
      done: happened('report:account'),
    },
    {
      id: 'backdoor',
      phase: 'investigate',
      text: L('They made themselves a second root account. Report it: `report backdoor NAME`.', 'Chúng đã tự tạo một tài khoản root thứ hai. Hãy báo cáo: `report backdoor TÊN`.'),
      hint: L('What makes an account root is user id 0, the third field in /etc/passwd, not its name.', 'Thứ khiến một tài khoản là root là user id 0, trường thứ ba trong /etc/passwd, chứ không phải cái tên.'),
      commands: ["awk -F: '$3 == 0' /etc/passwd", `report backdoor ${BACKDOOR}`],
      done: happened('report:backdoor'),
    },
    {
      id: 'out',
      phase: 'defend',
      text: L('End their session and block their address.', 'Chấm dứt phiên của chúng và chặn địa chỉ của chúng.'),
      hint: L(
        '`w` shows an open session on pts/1; `sudo pkill -KILL -t pts/1` ends it. `sudo ufw deny from ADDRESS` only counts once ufw is on and no earlier rule lets the address in: put the deny rule first, then allow 22 and 80, then `sudo ufw enable`.',
        '`w` cho thấy một phiên đang mở trên pts/1; `sudo pkill -KILL -t pts/1` sẽ kết thúc nó. `sudo ufw deny from ĐỊA_CHỈ` chỉ có tác dụng khi ufw đang bật và không có quy tắc nào phía trước cho địa chỉ đó vào: đặt quy tắc chặn trước, rồi cho phép 22 và 80, rồi `sudo ufw enable`.',
      ),
      commands: ['w', 'sudo pkill -KILL -t pts/1', `sudo ufw deny from ${INTRUDER}`, 'sudo ufw allow 22/tcp', 'sudo ufw allow 80/tcp', 'sudo ufw --force enable'],
      done: lockedOut,
    },
    {
      id: 'credentials',
      phase: 'defend',
      text: L('The guessed password and the key they added no longer work.', 'Mật khẩu bị đoán ra và khoá chúng thêm vào không còn dùng được.'),
      hint: L(
        'The pipeline needs only its key, so the password of deploy can be locked: `sudo passwd -l deploy`. The README in /home/deploy says which key belongs in `authorized_keys`; delete the line of the other one.',
        'Pipeline chỉ cần khoá của nó, nên có thể khoá hẳn mật khẩu của deploy: `sudo passwd -l deploy`. README trong /home/deploy cho biết khoá nào được nằm trong `authorized_keys`; hãy xoá dòng của khoá còn lại.',
      ),
      commands: ['sudo passwd -l deploy', 'sudo cat /home/deploy/README', "sudo sed -i '/deploy@laptop/d' /home/deploy/.ssh/authorized_keys"],
      done: credentialsRevoked,
    },
    {
      id: 'persistence',
      phase: 'defend',
      text: L('The second root account is gone, and so is whatever brings it back.', 'Tài khoản root thứ hai biến mất, cùng với thứ dựng nó dậy.'),
      hint: L(
        'Look through /etc/cron.d, and read the scripts it starts rather than trusting the comments. Remove the schedule first, then `sudo userdel sysupd`.',
        'Xem kỹ /etc/cron.d, và đọc chính các script mà nó gọi thay vì tin lời chú thích. Gỡ lịch chạy trước, rồi mới `sudo userdel sysupd`.',
      ),
      commands: ['cat /etc/cron.d/logrotate-check', `cat ${HIDDEN}`, `sudo rm ${CRON} ${HIDDEN}`, `sudo userdel ${BACKDOOR}`],
      done: backdoorsGone,
    },
    {
      id: 'business',
      phase: 'defend',
      text: L('The shop answers, ops can log in, and the pipeline can still deploy.', 'Cửa hàng trả lời, ops đăng nhập được, và pipeline vẫn triển khai được.'),
      hint: L(`The pipeline logs in as deploy with the key ci@paperboat, from ${PIPELINE}. Deleting the account or all its keys stops the next release.`, `Pipeline đăng nhập bằng deploy với khoá ci@paperboat, từ ${PIPELINE}. Xoá tài khoản hoặc xoá hết khoá sẽ chặn luôn bản phát hành tiếp theo.`),
      commands: ['curl -i http://127.0.0.1/'],
      done: (session) => pageStatus(session, '/') === 200 && opsCanLogIn(session, 'shop') && keyWorks(session, 'shop', ACCOUNT, KEYS.ci) && firewallVerdict(shopOf(session), PIPELINE, 22) === 'pass',
    },
    {
      id: 'watch',
      phase: 'defend',
      final: true,
      text: L('Wait ten minutes and make sure that nothing comes back.', 'Chờ mười phút và bảo đảm không có gì quay lại.'),
      hint: L('`sleep 600` lets ten minutes pass. If an item above loses its tick, something is still at work.', '`sleep 600` cho mười phút trôi qua. Nếu một mục phía trên mất dấu tích, vẫn còn thứ gì đó đang hoạt động.'),
      commands: ['sleep 600', "awk -F: '$3 == 0' /etc/passwd"],
      done: (session, since) => session.world.now - since >= 600_000,
    },
  ],
  handover: L(
    'The report has a name, an address and a back door. The intruder is still logged in, so the order matters now: put them out first, then change the locks, then look for what they left.',
    'Báo cáo đã có tên tài khoản, địa chỉ và cửa hậu. Kẻ xâm nhập vẫn đang đăng nhập, nên giờ thứ tự rất quan trọng: đuổi ra trước, thay khoá sau, rồi tìm những gì chúng để lại.',
  ),
  debrief: L(
    'The loudest address in the log had nothing to do with it. The quiet one needed eleven failures and one success. After that, a single door was not enough for them: they kept an open session, a key, an account and a script that restores the account, and an answer that forgets one of the four has not ended the intrusion. On a real server you would also copy the evidence before you clean, and rebuild the machine from scratch, because root may have changed things that no log shows.',
    'Địa chỉ ồn ào nhất trong log chẳng liên quan gì. Kẻ lặng lẽ kia chỉ cần mười một lần sai và một lần đúng. Sau đó, một cánh cửa là chưa đủ với chúng: chúng giữ một phiên đang mở, một khoá, một tài khoản và một script dựng lại tài khoản ấy, và cách xử lý nào quên một trong bốn thứ thì vụ xâm nhập chưa kết thúc. Trên máy chủ thật, bạn còn phải sao chép bằng chứng trước khi dọn, rồi dựng lại máy từ đầu, vì root có thể đã sửa những thứ không log nào cho thấy.',
  ),
};
