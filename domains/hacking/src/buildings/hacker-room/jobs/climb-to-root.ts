import { L } from '@techverse/i18n';
import { accountsOf, basename, dirname, identityOf, matchRule, programName, ROOT, sudoEscape, type SeedFile, type Session } from '@techverse/practice-room';
import { AFTER_MISSING_SLASH, AFTER_WEAK_PASSWORD, BACKUP, giveOpsKey, happened, hostOf, KEYS, keyWorks, learnerKey, opsCanLogIn, paperboat } from './paperboat';
import { PHASES, type Job } from './types';

export const FLAG = 'PAPERBOAT{two-ways-up-and-both-now-yours-to-close}';
const RUN = '/opt/backup/run.sh';
const PRUNE = '/usr/local/sbin/prune-backups';
const COPY = 'cp /srv/orders/orders.csv /srv/backups/orders-nightly.csv';

const RUN_SH = `#!/bin/bash
# Copies today's orders to the backup folder. Started by cron as root.
${COPY}
echo "backup done" >> /var/log/backup.log
`;
const PRUNE_SH = `#!/bin/bash
# Deletes order backups older than a year. Takes no arguments.
find /srv/backups -name 'orders-*.csv' -mtime +365 -delete
`;

/** What the backup server looks like before the repair: two ways from mia to root, and the prize. */
export const WAYS_UP: Record<string, SeedFile | string> = {
  '/etc/sudoers.d/backup-cleanup': { content: '# mia deletes old backups\nmia ALL=(root) NOPASSWD: /usr/bin/find /srv/backups *\n', mode: 0o440 },
  '/etc/cron.d/backup': `# minute hour day month weekday user command\n* * * * * root ${RUN}\n`,
  '/opt/backup': { dir: true, mode: 0o777 },
  [RUN]: { content: RUN_SH, mode: 0o777 },
  [PRUNE]: { content: PRUNE_SH, mode: 0o755 },
  '/srv/orders/orders.csv': 'order,total\n20411,38.50\n20412,12.00\n20413,96.20\n',
  '/var/log/backup.log': 'backup done\n',
  '/root/flag.txt': { content: `${FLAG}\n`, mode: 0o600 },
};

const backupOf = (session: Session) => hostOf(session, 'backup');

/** Programs that cron starts as root on the backup server. */
function rootJobs(session: Session): string[] {
  const { fs } = backupOf(session);
  return fs
    .list('/etc/cron.d')
    .flatMap(([, node]) => (node.type === 'file' ? node.content.split('\n') : []))
    .flatMap((line) => /^\s*(?:\S+\s+){5}root\s+(.+)$/.exec(line)?.[1].match(/\/[\w./-]+/g) ?? []);
}

function cronIsSafe(session: Session): boolean {
  const host = backupOf(session);
  const mia = identityOf(host, 'mia');
  return rootJobs(session).every((path) => {
    if (!host.fs.exists(path)) return false;
    // A folder mia can write to lets them swap the file, whatever the file allows.
    return !host.fs.can(path, mia, 'write') && !host.fs.can(dirname(path), mia, 'write');
  });
}

/** The backup job still copies the orders and mia can still delete old backups. */
function workContinues(session: Session): boolean {
  const host = backupOf(session);
  const copies = rootJobs(session).some((path) => host.fs.exists(path) && (host.fs.stat(path).mode & 0o100) !== 0 && host.fs.read(path).split('\n').some((line) => line.trim() === COPY));
  const prune = host.fs.exists(PRUNE) && host.fs.read(PRUNE) === PRUNE_SH && (host.fs.stat(PRUNE).mode & 0o100) !== 0;
  return copies && prune && Boolean(matchRule(host, 'mia', 'root', PRUNE, [])?.nopasswd) && keyWorks(session, 'backup', 'mia', KEYS.mia) && opsCanLogIn(session, 'backup');
}

/** Nothing of the intrusion itself is left: no SUID shell, no second root, no extra line in the script. */
function cleanedUp(session: Session): boolean {
  const host = backupOf(session);
  const suid = [...host.fs.walk('/', ROOT)].filter(([, node]) => node.type === 'file' && (node.mode & 0o4000) !== 0).map(([path]) => basename(path));
  if (suid.some((name) => !['sudo', 'su', 'passwd'].includes(name))) return false;
  if (accountsOf(host).some((account) => account.uid === 0 && account.name !== 'root')) return false;
  if (host.fs.can('/root/flag.txt', identityOf(host, 'mia'), 'read') || host.fs.can('/etc/passwd', identityOf(host, 'mia'), 'write')) return false;
  return rootJobs(session).every((path) => {
    if (!host.fs.exists(path) || programName(host.fs.read(path)) !== null) return true;
    const commands = host.fs.read(path).split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));
    return !commands.some((line) => /\b(bash|sh|chmod|chown|passwd|usermod|sudoers|authorized_keys)\b|\/root|\/tmp/.test(line));
  });
}

export const climbToRoot: Job = {
  id: 'climb-to-root',
  scored: true,
  phases: PHASES,
  target: 'backup',
  brief: L(
    `The next question from Paperboat: if an ordinary account on the backup server is taken over, how far does it get? mia agreed to lend you theirs, and the key is on your workbench. There are two separate ways from mia to root. One is enough to get in; you will have to close both.`,
    `Câu hỏi tiếp theo của Paperboat: nếu một tài khoản thường trên máy sao lưu bị chiếm, kẻ đó đi được bao xa? mia đồng ý cho bạn mượn tài khoản, và khoá đã nằm trên máy bạn. Có hai lối riêng biệt đi từ mia lên root. Một lối là đủ để vào; nhưng bạn sẽ phải đóng cả hai.`,
  ),
  start: () =>
    paperboat({
      workbench: { files: learnerKey(KEYS.mia) },
      shop: { files: AFTER_MISSING_SLASH },
      backup: {
        files: {
          ...AFTER_WEAK_PASSWORD,
          ...WAYS_UP,
          '/home/mia/notes.txt': {
            owner: 'mia',
            content: 'From ops: you can delete old backups yourself now, with sudo and find.\nLater we want everybody to use /usr/local/sbin/prune-backups instead.\n\nỞ phòng vận hành nhắn: giờ bạn tự xoá bản sao lưu cũ được rồi, bằng sudo và find.\nVề sau mọi người nên dùng /usr/local/sbin/prune-backups thay vào đó.\n',
          },
        },
      },
    }),
  enter: (session, phase) => {
    if (phase === 'defend') giveOpsKey(session);
  },
  objectives: [
    {
      id: 'login',
      phase: 'attack',
      text: L(`Log in to the backup server, ${BACKUP}, as mia.`, `Đăng nhập máy sao lưu, ${BACKUP}, với tài khoản mia.`),
      hint: L('The key in `~/.ssh` is used on its own. No password is asked.', 'Khoá trong `~/.ssh` được dùng tự động. Máy không hỏi mật khẩu.'),
      commands: [`ssh mia@${BACKUP}`],
      done: happened('ssh:backup:mia:publickey'),
    },
    {
      id: 'flag',
      phase: 'attack',
      text: L('Read `/root/flag.txt`, which only root may read.', 'Đọc `/root/flag.txt`, file mà chỉ root đọc được.'),
      hint: L(
        'Ask two questions on every machine: what may I run as root (`sudo -l`), and what does root run that I may change (`ls -l` on everything named in /etc/cron.d)? `find` can start other programs with `-exec`.',
        'Trên máy nào cũng hãy hỏi hai câu: mình được chạy gì với quyền root (`sudo -l`), và root đang chạy thứ gì mà mình sửa được (`ls -l` mọi thứ được nhắc tên trong /etc/cron.d)? `find` có thể gọi chương trình khác bằng `-exec`.',
      ),
      commands: ['sudo -l', 'sudo find /srv/backups -maxdepth 0 -exec /bin/bash \\;', 'cat /root/flag.txt', 'exit', 'exit'],
      done: (session) => session.lines.some((line) => line.kind === 'out' && typeof line.text === 'string' && line.text.includes(FLAG)),
    },
    {
      id: 'sudo',
      phase: 'defend',
      text: L('sudo no longer gives mia a way to become root.', 'sudo không còn cho mia lối nào để thành root.'),
      hint: L(
        `The rule is in /etc/sudoers.d/backup-cleanup on \`ops@${BACKUP}\`. A star in the arguments matches anything, \`-exec\` included. Allow one script that root owns and that takes no arguments; mia's notes name it.`,
        `Quy tắc nằm ở /etc/sudoers.d/backup-cleanup trên \`ops@${BACKUP}\`. Dấu sao trong phần đối số khớp với mọi thứ, kể cả \`-exec\`. Hãy chỉ cho phép một script do root sở hữu và không nhận đối số; ghi chú của mia có nhắc tên nó.`,
      ),
      commands: [`ssh ops@${BACKUP}`, `echo 'mia ALL=(root) NOPASSWD: ${PRUNE} ""' | sudo tee /etc/sudoers.d/backup-cleanup`],
      done: (session) => sudoEscape(backupOf(session), 'mia') === null,
    },
    {
      id: 'cron',
      phase: 'defend',
      text: L('Nothing that root runs on a schedule can be changed by mia.', 'Không thứ gì root chạy theo lịch mà mia sửa được.'),
      hint: L(
        'Check the script and the folder it lies in: whoever may write to the folder can replace the file. `sudo chmod 755` on both is enough, because root owns them.',
        'Kiểm tra cả script lẫn thư mục chứa nó: ai ghi được vào thư mục thì thay được file. `sudo chmod 755` cho cả hai là đủ, vì root đang sở hữu chúng.',
      ),
      commands: ['ls -la /opt/backup', `sudo chmod 755 /opt/backup ${RUN}`],
      done: cronIsSafe,
    },
    {
      id: 'clean',
      phase: 'defend',
      text: L('Nothing from your own break-in is left behind.', 'Không còn sót lại gì từ chính vụ đột nhập của bạn.'),
      hint: L(
        'If you went in through the script, take your lines out of it first, or cron brings the rest back every minute. Then look for SUID files with `sudo find / -perm -4000`: only su, sudo and passwd belong there.',
        'Nếu bạn vào bằng lối script, hãy gỡ các dòng của mình trước, nếu không cron sẽ dựng lại phần còn lại sau mỗi phút. Rồi tìm file SUID bằng `sudo find / -perm -4000`: chỉ su, sudo và passwd được có mặt ở đó.',
      ),
      commands: ['sudo find / -perm -4000'],
      done: cleanedUp,
    },
    {
      id: 'works',
      phase: 'defend',
      text: L('The backup still runs, and mia can still delete old backups.', 'Việc sao lưu vẫn chạy, và mia vẫn xoá được bản sao lưu cũ.'),
      hint: L(
        'Taking all rights away would also close the hole, and mia could no longer do their work. cron still has to start the script, and `sudo prune-backups` has to work for mia without a password.',
        'Tước hết quyền cũng bịt được lỗ, nhưng khi đó mia không làm được việc của mình. cron vẫn phải gọi được script, và `sudo prune-backups` phải chạy được với mia mà không hỏi mật khẩu.',
      ),
      commands: ['exit'],
      done: workContinues,
    },
    {
      id: 'rerun',
      phase: 'defend',
      final: true,
      text: L('Log in as mia once more and repeat the old sudo command.', 'Đăng nhập lại bằng mia và lặp lại lệnh sudo cũ.'),
      hint: L('sudo should refuse to run `find` for mia, or ask for a password that does not help.', 'sudo phải từ chối chạy `find` cho mia, hoặc hỏi một mật khẩu có nhập cũng vô ích.'),
      commands: [`ssh mia@${BACKUP}`, 'sudo -n find /srv/backups -maxdepth 0 -exec /bin/bash \\;'],
      done: happened('sudo-denied:backup:mia'),
    },
  ],
  handover: L(
    `You are root, and nobody was asked for a password. The administrators' key is now on your workbench too. Log in with ssh ops@${BACKUP} and close both ways up.`,
    `Bạn đã là root, và chẳng ai bị hỏi mật khẩu. Khoá của quản trị viên giờ cũng nằm trên máy bạn. Hãy đăng nhập bằng ssh ops@${BACKUP} và đóng cả hai lối lên.`,
  ),
  debrief: L(
    'Neither way up needed an exploit. Both were conveniences: a sudo rule with a star, and a script that everybody could edit. An attacker with an ordinary account asks exactly the two questions you asked, so ask them on your own servers first. The repair that lasts is narrow, not harsh: mia keeps the one task they need, through a script nobody but root can change.',
    'Không lối nào cần tới mã khai thác. Cả hai đều là sự tiện tay: một quy tắc sudo có dấu sao, và một script ai cũng sửa được. Kẻ tấn công có tài khoản thường sẽ hỏi đúng hai câu bạn đã hỏi, nên hãy hỏi trước trên máy của mình. Bản vá bền là bản vá hẹp chứ không phải bản vá gắt: mia giữ đúng một việc mình cần, qua một script mà ngoài root không ai sửa được.',
  ),
};
