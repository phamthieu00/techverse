import { L } from '@techverse/i18n';
import { giveOpsKey, happened, LEARNER_HOME, opsCanLogIn, pageStatus, paperboat, redisExposed, SCOPE, SHOP } from './paperboat';
import { PHASES, type Job } from './types';

const seen = happened;

export const firstContact: Job = {
  id: 'first-contact',
  scored: false,
  phases: PHASES,
  target: 'shop',
  brief: L(
    'Paperboat, a small stationery shop, has asked you to test its servers before the new year sale. You sit at a workbench inside their network with one address range and a signed scope. Find out what is there, and whether anything answers that should not.',
    'Paperboat, một cửa hàng văn phòng phẩm nhỏ, nhờ bạn kiểm thử máy chủ trước đợt bán hàng năm mới. Bạn ngồi ở máy làm việc trong mạng của họ, có một dải địa chỉ và một bản phạm vi đã ký. Hãy tìm xem ở đó có gì, và có thứ gì trả lời mà đáng lẽ không nên không.',
  ),
  start: () => paperboat(),
  enter: (session, phase) => {
    if (phase === 'defend') giveOpsKey(session);
  },
  objectives: [
    {
      id: 'scope',
      phase: 'attack',
      text: L('Read the scope before you touch anything.', 'Đọc phạm vi trước khi chạm vào bất cứ thứ gì.'),
      hint: L('It is a text file in your home directory. `ls` shows what is there, `cat` prints a file.', 'Đó là một file văn bản trong thư mục nhà của bạn. `ls` cho xem có gì, `cat` in nội dung file.'),
      commands: ['ls', 'cat scope.txt'],
      done: seen(`read:workbench:${LEARNER_HOME}/scope.txt`),
    },
    {
      id: 'map',
      phase: 'attack',
      text: L('Find the machines on the network.', 'Tìm các máy có trong mạng.'),
      hint: L('`nmap` accepts a whole range as its target, written the way the scope writes it.', '`nmap` nhận cả một dải làm mục tiêu, viết đúng như trong bản phạm vi.'),
      commands: [`nmap ${SCOPE}`],
      done: (session) => seen('scan:network')(session) || (seen('up:shop')(session) && seen('up:backup')(session)),
    },
    {
      id: 'hidden-port',
      phase: 'attack',
      text: L(`Find the third open port on the shop, ${SHOP}.`, `Tìm cổng mở thứ ba trên máy shop, ${SHOP}.`),
      hint: L('By default `nmap` tries only the thousand most common ports. `-p-` tries all 65535, and `-sV` asks each one what it is.', 'Mặc định `nmap` chỉ thử một nghìn cổng phổ biến nhất. `-p-` thử cả 65535 cổng, còn `-sV` hỏi từng cổng xem nó là gì.'),
      commands: [`nmap -sV -p- ${SHOP}`],
      done: seen('scan:shop:6379'),
    },
    {
      id: 'read-session',
      phase: 'attack',
      text: L('Read a customer session out of the service you found.', 'Đọc một phiên đăng nhập từ dịch vụ vừa tìm thấy.'),
      hint: L('`redis-cli -h` connects to another machine. `KEYS *` lists what is stored and `GET` prints one entry.', '`redis-cli -h` nối tới máy khác. `KEYS *` liệt kê những gì đang lưu, `GET` in ra một mục.'),
      commands: [`redis-cli -h ${SHOP}`, 'KEYS *', 'GET session:c91e', 'exit'],
      done: seen('redis:read:session'),
    },
    {
      id: 'unreachable',
      phase: 'defend',
      text: L('Make sure no machine on the network can read Redis.', 'Bảo đảm không máy nào trong mạng đọc được Redis.'),
      hint: L(
        `Log in with \`ssh ops@${SHOP}\` and look at \`sudo ss -tlnp\`: Redis listens on 0.0.0.0, which means every address. The shop runs on the same machine, so 127.0.0.1 is enough. The setting is \`bind\` in /etc/redis/redis.conf, and Redis reads that file only when it starts.`,
        `Đăng nhập bằng \`ssh ops@${SHOP}\` rồi xem \`sudo ss -tlnp\`: Redis đang lắng nghe ở 0.0.0.0, nghĩa là mọi địa chỉ. Cửa hàng chạy ngay trên máy đó nên 127.0.0.1 là đủ. Thiết lập nằm ở dòng \`bind\` trong /etc/redis/redis.conf, và Redis chỉ đọc file này lúc khởi động.`,
      ),
      commands: [`ssh ops@${SHOP}`, 'sudo ss -tlnp', "sudo sed -i 's/^bind .*/bind 127.0.0.1/' /etc/redis/redis.conf", 'sudo systemctl restart redis-server', 'exit'],
      done: (session) => !redisExposed(session),
    },
    {
      id: 'still-open',
      phase: 'defend',
      text: L('Keep the shop answering, and keep the administrators able to log in.', 'Giữ cho cửa hàng vẫn trả lời, và quản trị viên vẫn đăng nhập được.'),
      hint: L(
        'The shop keeps its carts in Redis and needs it running. If you turn on `ufw`, allow ports 22 and 80 first. If you set a password, put the same one in REDIS_URL in /srv/shop/.env and restart the shop.',
        'Cửa hàng giữ giỏ hàng trong Redis nên cần nó chạy. Nếu bật `ufw`, hãy cho phép cổng 22 và 80 trước. Nếu đặt mật khẩu, hãy điền đúng mật khẩu đó vào REDIS_URL trong /srv/shop/.env rồi khởi động lại shop.',
      ),
      commands: ['curl -i http://shop.paperboat.example/'],
      done: (session) => pageStatus(session, '/') === 200 && opsCanLogIn(session, 'shop'),
    },
    {
      id: 'rerun',
      phase: 'defend',
      final: true,
      text: L('From the workbench, repeat your attack and watch it fail.', 'Từ máy làm việc, lặp lại đòn tấn công và xem nó thất bại.'),
      hint: L('Leave the shop with `exit`, then scan port 6379 again, or connect with `redis-cli` once more.', 'Rời máy shop bằng `exit`, rồi quét lại cổng 6379, hoặc nối bằng `redis-cli` lần nữa.'),
      commands: [`nmap -p 6379 ${SHOP}`],
      done: (session) => seen('redis:refused', 'scan-closed:shop:6379', 'scan-filtered:shop:6379')(session) || (seen('scan-all:shop')(session) && !seen('scan:shop:6379')(session)),
    },
  ],
  handover: L(
    'You now have the evidence. Paperboat thanks you and hands you the administrators\' key: log in to the shop with ssh ops@10.10.5.20 and close what you came in through.',
    'Bạn đã có bằng chứng. Paperboat cảm ơn và giao cho bạn khoá của quản trị viên: hãy đăng nhập máy shop bằng ssh ops@10.10.5.20 và đóng chính lối bạn đã vào.',
  ),
  debrief: L(
    'Nobody broke Redis. It was opened to the network in one line, for a script that has probably been forgotten, and it asks for no password by default. A stolen session is as good as a password: whoever reads it is logged in. The lasting fix is to let a service listen only where it is needed; a firewall is the second layer for the day somebody changes that line back.',
    'Không ai phá Redis cả. Nó bị mở ra mạng chỉ bằng một dòng, vì một script mà có lẽ mọi người đã quên, và mặc định nó không hỏi mật khẩu. Một phiên bị đánh cắp có giá trị như mật khẩu: ai đọc được nó là đã đăng nhập. Cách vá bền là cho dịch vụ chỉ lắng nghe ở nơi cần; tường lửa là lớp thứ hai, cho cái ngày có người sửa dòng đó trở lại.',
  ),
};

