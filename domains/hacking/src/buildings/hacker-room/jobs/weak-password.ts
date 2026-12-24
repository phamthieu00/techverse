import { L } from '@techverse/i18n';
import { accountOf, type Session } from '@techverse/practice-room';
import { configError, configOnDisk, sshSettings } from '../../../range/services';
import { AFTER_MISSING_SLASH, BACKUP, COMMON_WORDS, giveOpsKey, happened, HASHES, hostOf, KEYS, keyWorks, LEARNER_HOME, MIA_PASSWORD, opsCanLogIn, paperboat } from './paperboat';
import { PHASES, type Job } from './types';

function passwordsRefused(session: Session): boolean {
  const backup = hostOf(session, 'backup');
  const lasting = configError(backup, 'ssh') === null && JSON.stringify(configOnDisk(backup, 'ssh')) === JSON.stringify(backup.services.get('ssh')?.loaded);
  return lasting && sshSettings(backup).passwordauthentication === 'no';
}

/** A password an attacker finds with the same list and the usual changes. */
function guessable(password: string): boolean {
  const letters = password.toLowerCase().replace(/[^a-z]/g, '');
  return password.length < 12 || COMMON_WORDS.some((word) => word === password || letters === word);
}

function leakedPasswordDead(session: Session): boolean {
  const backup = hostOf(session, 'backup');
  if (!accountOf(backup, 'mia')) return false;
  const password = backup.passwords.get('mia') ?? null;
  return password === null || (password !== MIA_PASSWORD && !guessable(password));
}

export const weakPassword: Job = {
  id: 'weak-password',
  scored: false,
  phases: PHASES,
  target: 'backup',
  brief: L(
    'The users table from the last job is on your workbench, reduced to names and hashes. The shop stored plain MD5, which can be tried millions of times a second. People also reuse passwords, and one of these five has an account on the backup server.',
    'Bảng người dùng từ nhiệm vụ trước nằm trên máy bạn, rút gọn còn tên và hash. Cửa hàng lưu MD5 trần, thứ có thể thử hàng triệu lần mỗi giây. Con người lại hay dùng lại mật khẩu, và một trong năm người này có tài khoản trên máy sao lưu.',
  ),
  start: () =>
    paperboat({
      shop: { files: AFTER_MISSING_SLASH },
      workbench: { files: { [`${LEARNER_HOME}/loot`]: { dir: true, owner: 'learner' }, [`${LEARNER_HOME}/loot/users.txt`]: { content: HASHES, owner: 'learner', mode: 0o600 } } },
    }),
  enter: (session, phase) => {
    if (phase === 'defend') giveOpsKey(session);
  },
  objectives: [
    {
      id: 'crack',
      phase: 'attack',
      text: L("Find mia's password from its hash in `loot/users.txt`.", 'Tìm mật khẩu của mia từ hash trong `loot/users.txt`.'),
      hint: L(
        'Give `john` the format `raw-md5` and the word list `wordlists/common.txt`. The plain list finds the plain words. `--rules` also tries what people do to a word to please a password form: a capital letter, a year, an exclamation mark.',
        'Đưa cho `john` định dạng `raw-md5` và danh sách `wordlists/common.txt`. Danh sách trần tìm ra các từ trần. `--rules` thử thêm những gì người ta hay làm với một từ để vừa lòng ô mật khẩu: viết hoa, thêm năm, thêm dấu chấm than.',
      ),
      commands: ['cat loot/users.txt', 'john --format=raw-md5 --wordlist=wordlists/common.txt --rules loot/users.txt'],
      done: happened('cracked:mia', 'ssh:backup:mia:password'),
    },
    {
      id: 'reuse',
      phase: 'attack',
      text: L(`Try the same password on the backup server, ${BACKUP}.`, `Thử đúng mật khẩu đó trên máy sao lưu, ${BACKUP}.`),
      hint: L(`\`ssh mia@${BACKUP}\` asks for a password. Nothing appears while you type it, which is normal.`, `\`ssh mia@${BACKUP}\` sẽ hỏi mật khẩu. Khi gõ không có gì hiện ra, như vậy là bình thường.`),
      commands: [`ssh mia@${BACKUP}`, MIA_PASSWORD],
      done: happened('ssh:backup:mia:password'),
    },
    {
      id: 'proof',
      phase: 'attack',
      text: L('Bring back proof: read a file that only mia should see.', 'Mang về bằng chứng: đọc một file mà chỉ mia được xem.'),
      hint: L('Look around in the home directory with `ls -l`. The permissions say who may read each file.', 'Nhìn quanh thư mục nhà bằng `ls -l`. Phần quyền cho biết ai được đọc từng file.'),
      commands: ['ls -l', 'cat orders.csv', 'exit'],
      done: happened('read:backup:/home/mia/orders.csv'),
    },
    {
      id: 'keys-only',
      phase: 'defend',
      text: L('Have the backup server accept keys only, no passwords.', 'Để máy sao lưu chỉ nhận khoá, không nhận mật khẩu.'),
      hint: L(
        `On \`ops@${BACKUP}\`, \`sudo sshd -T\` prints the settings that really apply. sshd keeps the first value it reads, and the first line of /etc/ssh/sshd_config includes the files in /etc/ssh/sshd_config.d. Then \`sudo systemctl reload ssh\`.`,
        `Trên \`ops@${BACKUP}\`, \`sudo sshd -T\` in ra các thiết lập thật sự có hiệu lực. sshd giữ giá trị đầu tiên nó đọc được, và dòng đầu của /etc/ssh/sshd_config nạp các file trong /etc/ssh/sshd_config.d. Sau đó \`sudo systemctl reload ssh\`.`,
      ),
      commands: [
        `ssh ops@${BACKUP}`,
        'sudo sshd -T | grep passwordauth',
        'grep -r PasswordAuthentication /etc/ssh',
        "sudo sed -i 's/yes/no/' /etc/ssh/sshd_config.d/50-cloud-init.conf",
        'sudo systemctl reload ssh',
        'sudo sshd -T | grep passwordauth',
      ],
      done: passwordsRefused,
    },
    {
      id: 'retire',
      phase: 'defend',
      text: L("Retire mia's leaked password on this machine.", 'Loại bỏ mật khẩu đã lộ của mia trên máy này.'),
      hint: L('`sudo passwd mia` sets a new one, and it has to survive the same attack. mia logs in with a key, so locking the password with `sudo passwd -l mia` is enough.', '`sudo passwd mia` đặt mật khẩu mới, và nó phải chịu được đúng đòn tấn công ấy. mia đăng nhập bằng khoá, nên khoá hẳn mật khẩu bằng `sudo passwd -l mia` là đủ.'),
      commands: ['sudo passwd -l mia', 'exit'],
      done: leakedPasswordDead,
    },
    {
      id: 'still-in',
      phase: 'defend',
      text: L('mia and ops can still log in with their keys.', 'mia và ops vẫn đăng nhập được bằng khoá của họ.'),
      hint: L('Leave `PubkeyAuthentication` and both `authorized_keys` files as they are. Test a new login before you close the old one.', 'Giữ nguyên `PubkeyAuthentication` và cả hai file `authorized_keys`. Hãy thử một lần đăng nhập mới trước khi đóng phiên cũ.'),
      commands: [`ssh ops@${BACKUP} id`],
      done: (session) => opsCanLogIn(session, 'backup') && keyWorks(session, 'backup', 'mia', KEYS.mia),
    },
    {
      id: 'rerun',
      phase: 'defend',
      final: true,
      text: L('From the workbench, try to log in as mia again.', 'Từ máy làm việc, thử đăng nhập với tên mia lần nữa.'),
      hint: L('Leave the backup server with `exit` first. This time the server should not even ask for a password.', 'Trước hết hãy rời máy sao lưu bằng `exit`. Lần này máy chủ thậm chí không nên hỏi mật khẩu.'),
      commands: [`ssh mia@${BACKUP}`],
      done: happened('ssh-denied:backup:mia:publickey', 'ssh-denied:backup:mia:password'),
    },
  ],
  handover: L(
    'One weak password, used twice, took you from a web shop to the backups. Now fix the backup server: ssh ops@10.10.5.30.',
    'Một mật khẩu yếu, dùng ở hai nơi, đã đưa bạn từ cửa hàng web sang máy sao lưu. Giờ hãy vá máy sao lưu: ssh ops@10.10.5.30.',
  ),
  debrief: L(
    'Stapler2026! has a capital, digits and a symbol, and passes most password forms. It still fell at once, because it is a common word with the usual decorations. Long random passwords from a manager, one per site, end reuse; a slow hash such as Argon2id in the shop would have bought time; and a server that takes only keys has no password to guess. Note where the setting was hiding: a repair is finished when the running service confirms it, not when the file looks right.',
    'Stapler2026! có chữ hoa, chữ số và ký hiệu, qua được hầu hết các ô kiểm tra mật khẩu. Nó vẫn đổ ngay lập tức, vì đó là một từ phổ biến với những món trang trí quen thuộc. Mật khẩu dài, ngẫu nhiên từ trình quản lý, mỗi nơi một cái, sẽ chấm dứt việc dùng lại; một hàm băm chậm như Argon2id ở cửa hàng sẽ mua thêm thời gian; còn máy chủ chỉ nhận khoá thì chẳng có mật khẩu nào để đoán. Hãy để ý thiết lập đã nấp ở đâu: bản vá chỉ xong khi dịch vụ đang chạy xác nhận, không phải khi file trông đã đúng.',
  ),
};
