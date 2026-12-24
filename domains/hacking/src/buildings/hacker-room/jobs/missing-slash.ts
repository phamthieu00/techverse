import { L } from '@techverse/i18n';
import type { Session } from '@techverse/practice-room';
import { configError, configOnDisk, envFile, SHOP_ENV } from '../../../range/services';
import { AFTER_FIRST_CONTACT, giveOpsKey, happened, hostOf, LEAKED_SECRET, opsCanLogIn, pageStatus, paperboat, SHOP } from './paperboat';
import { PHASES, type Job } from './types';

const LEAKS = ['/static../.env', '/static../backups/users.sql', '/static../server.js'];

function holeClosed(session: Session): boolean {
  const shop = hostOf(session, 'shop');
  // What runs now must also be what a restart would load.
  const lasting = configError(shop, 'nginx') === null && JSON.stringify(configOnDisk(shop, 'nginx')) === JSON.stringify(shop.services.get('nginx')?.loaded);
  return lasting && LEAKS.every((target) => pageStatus(session, target) !== 200);
}

function secretRotated(session: Session): boolean {
  const service = hostOf(session, 'shop').services.get('shop');
  const secret = envFile(service?.loaded[SHOP_ENV] ?? '').SESSION_SECRET ?? '';
  return Boolean(service?.running) && secret !== LEAKED_SECRET && secret.length >= 32;
}

export const missingSlash: Job = {
  id: 'missing-slash',
  scored: false,
  phases: PHASES,
  target: 'shop',
  brief: L(
    'Redis is off the network, and Paperboat would like you to look at the web shop itself. nginx sits in front and serves the pictures; everything else goes to the application. The whole job turns on one character in its configuration.',
    'Redis đã rời khỏi mạng, và Paperboat muốn bạn xem tới chính cửa hàng web. nginx đứng phía trước và phục vụ hình ảnh; mọi thứ khác đi vào ứng dụng. Cả nhiệm vụ này xoay quanh một ký tự trong cấu hình của nó.',
  ),
  start: () => paperboat({ shop: { files: AFTER_FIRST_CONTACT } }),
  enter: (session, phase) => {
    if (phase === 'defend') giveOpsKey(session);
  },
  objectives: [
    {
      id: 'paths',
      phase: 'attack',
      text: L(`Find out which paths the web server on ${SHOP} answers.`, `Tìm xem web server trên ${SHOP} trả lời những đường dẫn nào.`),
      hint: L('`gobuster` tries every line of a word list as a path. There is one for the web in `wordlists`. Look closely at the last result.', '`gobuster` thử từng dòng của một danh sách từ như một đường dẫn. Trong `wordlists` có sẵn một danh sách cho web. Hãy nhìn kỹ kết quả cuối cùng.'),
      commands: [`gobuster dir -u http://${SHOP} -w wordlists/web.txt`],
      done: happened('gobuster', 'traversal:open'),
    },
    {
      id: 'env',
      phase: 'attack',
      text: L("Get the shop's settings file, `.env`, through the picture folder.", 'Lấy file thiết lập `.env` của cửa hàng qua thư mục hình ảnh.'),
      hint: L(
        'nginx replaces `/static` with the folder `/srv/shop/static/` and glues on whatever follows. So `/static../x` becomes `/srv/shop/static/../x`, one folder up. The address contains no `/../` for anything to remove.',
        'nginx thay `/static` bằng thư mục `/srv/shop/static/` rồi dán tiếp phần còn lại vào. Vì vậy `/static../x` thành `/srv/shop/static/../x`, tức là lùi lên một thư mục. Địa chỉ không chứa `/../` nào để bị loại bỏ.',
      ),
      commands: [`curl http://${SHOP}/static../.env`],
      done: happened('served:/srv/shop/.env'),
    },
    {
      id: 'users',
      phase: 'attack',
      text: L('One of those settings names another file. Get that as well.', 'Một trong các thiết lập đó nhắc tới một file khác. Hãy lấy luôn file ấy.'),
      hint: L('BACKUP_FILE is the path on disk. Everything after `/srv/shop/` can be reached the same way.', 'BACKUP_FILE là đường dẫn trên đĩa. Mọi thứ nằm sau `/srv/shop/` đều lấy được theo cùng một cách.'),
      commands: [`curl http://${SHOP}/static../backups/users.sql`],
      done: happened('served:/srv/shop/backups/users.sql'),
    },
    {
      id: 'closed',
      phase: 'defend',
      text: L('Close the hole itself, for every file above the picture folder.', 'Bịt chính lỗ hổng, cho mọi file nằm trên thư mục hình ảnh.'),
      hint: L(
        `The file is /etc/nginx/sites-enabled/shop on \`ops@${SHOP}\`. When \`alias\` ends in a slash, \`location\` has to end in one too. Check with \`sudo nginx -t\`, then \`sudo systemctl reload nginx\`. Denying only \`.env\` leaves the other files open.`,
        `File cần sửa là /etc/nginx/sites-enabled/shop trên \`ops@${SHOP}\`. Khi \`alias\` kết thúc bằng dấu gạch chéo thì \`location\` cũng phải vậy. Kiểm tra bằng \`sudo nginx -t\`, rồi \`sudo systemctl reload nginx\`. Chỉ chặn riêng \`.env\` thì các file khác vẫn hở.`,
      ),
      commands: [`ssh ops@${SHOP}`, 'cat /etc/nginx/sites-enabled/shop', "sudo sed -i 's|location /static {|location /static/ {|' /etc/nginx/sites-enabled/shop", 'sudo nginx -t', 'sudo systemctl reload nginx'],
      done: holeClosed,
    },
    {
      id: 'still-serving',
      phase: 'defend',
      text: L('Keep the shop and its pictures working.', 'Giữ cho cửa hàng và hình ảnh vẫn chạy.'),
      hint: L('`curl -i` on `/` and on `/static/logo.svg` should both answer 200.', '`curl -i` tới `/` và tới `/static/logo.svg` đều phải trả về 200.'),
      commands: ['curl -i http://127.0.0.1/static/logo.svg'],
      done: (session) => pageStatus(session, '/') === 200 && pageStatus(session, '/static/logo.svg') === 200 && opsCanLogIn(session, 'shop'),
    },
    {
      id: 'rotate',
      phase: 'defend',
      text: L('The session secret has leaked. Replace it with a random one and have the shop use it.', 'Secret ký phiên đã bị lộ. Hãy thay bằng một chuỗi ngẫu nhiên và để cửa hàng dùng nó.'),
      hint: L(
        '`openssl rand -hex 32` makes a good secret. It goes into SESSION_SECRET in /srv/shop/.env, and the shop reads that file only when it starts: `sudo systemctl restart shop`.',
        '`openssl rand -hex 32` tạo ra một secret tốt. Nó thuộc về dòng SESSION_SECRET trong /srv/shop/.env, và cửa hàng chỉ đọc file này lúc khởi động: `sudo systemctl restart shop`.',
      ),
      commands: ['sudo sed -i "s/^SESSION_SECRET=.*/SESSION_SECRET=$(openssl rand -hex 32)/" /srv/shop/.env', 'sudo systemctl restart shop', 'exit'],
      done: secretRotated,
    },
    {
      id: 'rerun',
      phase: 'defend',
      final: true,
      text: L('From the workbench, ask for the secrets again.', 'Từ máy làm việc, thử lấy các bí mật lần nữa.'),
      hint: L('Leave the shop with `exit` and repeat the `curl` that worked before. The up arrow finds it.', 'Rời máy shop bằng `exit` rồi lặp lại lệnh `curl` đã thành công. Phím mũi tên lên sẽ tìm lại nó.'),
      commands: [`curl -i http://${SHOP}/static../.env`],
      done: happened('traversal:blocked'),
    },
  ],
  handover: L(
    'You hold the settings of the shop and a table of its users. Time to switch sides. The administrators\' key is on your workbench: ssh ops@10.10.5.20.',
    'Bạn đang cầm thiết lập của cửa hàng và bảng người dùng. Đã tới lúc đổi phe. Khoá của quản trị viên đã có trên máy bạn: ssh ops@10.10.5.20.',
  ),
  debrief: L(
    'The fix is one character, but closing the hole does not call back what already left through it. Every secret that was readable counts as known: the session secret had to be replaced, and the five passwords in that table are now a problem of their own. That is where the next job begins. It also shows why secrets and backups do not belong in a folder next to files the web may serve.',
    'Bản vá chỉ là một ký tự, nhưng bịt lỗ không gọi lại được những gì đã lọt ra. Mọi bí mật từng đọc được phải coi như đã bị biết: secret ký phiên phải thay, và năm mật khẩu trong bảng kia giờ là một vấn đề riêng. Nhiệm vụ sau bắt đầu từ đó. Nó cũng cho thấy vì sao bí mật và bản sao lưu không nên nằm cạnh những file mà web được phép phục vụ.',
  ),
};
