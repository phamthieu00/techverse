import { L } from '@techverse/i18n';
import { FILE_COMMANDS, Session, shellBuiltins, SYSTEM_COMMANDS, type Command, type Host, type Manual, type World } from '@techverse/practice-room';
import { ADMIN_COMMANDS } from './admin';
import { NETWORK_COMMANDS } from './network';

const MANUAL: Manual = [
  {
    title: L('Look around', 'Nhìn quanh'),
    entries: [
      ['ls', 'ls -la /etc', L('list files, with owner and permissions', 'liệt kê file, kèm chủ sở hữu và quyền')],
      ['cat', 'cat scope.txt', L('print a file', 'in nội dung một file')],
      ['cd', 'cd /srv/shop', L('change directory', 'đổi thư mục')],
      ['find', 'find / -perm -4000 2>/dev/null', L('search for files by name, mode or age', 'tìm file theo tên, quyền hoặc tuổi')],
      ['whoami', 'whoami; id', L('which user you are, and your groups', 'bạn đang là user nào, thuộc nhóm nào')],
    ],
  },
  {
    title: L('Read logs', 'Đọc log'),
    entries: [
      ['grep', "grep 'Failed password' auth.log", L('keep the lines that match', 'giữ lại những dòng khớp')],
      ['awk', "awk '{print $1}' access.log", L('print one column', 'in ra một cột')],
      ['sort', 'sort | uniq -c | sort -nr', L('count repeated lines, most frequent first', 'đếm các dòng lặp lại, nhiều nhất đứng đầu')],
      ['tail', 'tail -20 auth.log', L('the last lines of a file', 'những dòng cuối của file')],
    ],
  },
  {
    title: L('Reach out over the network', 'Vươn ra mạng'),
    entries: [
      ['nmap', 'nmap -sV -p- 10.10.5.20', L('find open ports and what answers on them', 'tìm cổng mở và thứ gì trả lời ở đó')],
      ['curl', 'curl -i http://10.10.5.20/', L('send one web request', 'gửi một request web')],
      ['gobuster', 'gobuster dir -u http://10.10.5.20 -w wordlists/web.txt', L('try a list of paths on a web server', 'thử một danh sách đường dẫn trên web server')],
      ['ssh', 'ssh mia@10.10.5.30', L('log in to another machine', 'đăng nhập vào máy khác')],
      ['redis-cli', 'redis-cli -h 10.10.5.20', L('talk to a Redis server', 'nói chuyện với một Redis server')],
      ['john', 'john --format=raw-md5 --wordlist=wordlists/common.txt hashes.txt', L('guess the passwords behind hashes', 'đoán mật khẩu đứng sau các hash')],
    ],
  },
  {
    title: L('Fix a server', 'Sửa một máy chủ'),
    entries: [
      ['sudo', 'sudo -l', L('what you may run as root; put it in front of a command to run it', 'bạn được chạy gì với quyền root; đặt trước một lệnh để chạy lệnh đó')],
      ['nano', 'sudo nano /etc/redis/redis.conf', L('edit a file', 'sửa một file')],
      ['systemctl', 'sudo systemctl restart nginx', L('apply a changed configuration; also status, stop, start', 'áp dụng cấu hình đã sửa; còn có status, stop, start')],
      ['ss', 'sudo ss -tlnp', L('which programs are listening, and on which address', 'chương trình nào đang lắng nghe, trên địa chỉ nào')],
      ['ufw', 'sudo ufw status', L('the host firewall', 'tường lửa của máy')],
      ['chmod', 'sudo chmod 755 run.sh', L('change permissions; chown changes the owner', 'đổi quyền; chown đổi chủ sở hữu')],
      ['passwd', 'sudo passwd mia', L('set a password; -l locks it', 'đặt mật khẩu; -l để khoá')],
    ],
  },
];

/** Programs that exist as files in /usr/bin and can therefore be missing, copied or run through sudo. */
const COMMANDS: Readonly<Record<string, Command>> = { ...FILE_COMMANDS, ...SYSTEM_COMMANDS, ...NETWORK_COMMANDS, ...ADMIN_COMMANDS };
const BUILTINS = shellBuiltins(MANUAL);

/** Sits down at a machine of the range. `extra` adds the commands of one job. */
export function openRange(world: World, host: Host, user: string, extra: Record<string, Command> = {}): Session {
  return new Session({ world, host, user, programs: COMMANDS, builtins: BUILTINS, extra });
}
