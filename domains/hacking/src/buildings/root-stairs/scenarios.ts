import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceNodeKind } from '@techverse/lab-engine';
import { can, idText, listing, resolveProgram, ROOT, SHADOW, startAs, type FileMeta, type Identity } from './linux';

/**
 * Three conveniences on Paperboat's shop server, each played twice: as they
 * were set up, and after the repair. The attacker's keystrokes are the same
 * both times; what changes is what the model answers.
 */

const SECURE_PATH = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'];

interface Column {
  id: string;
  kind: TraceNodeKind;
  label: LocalizedText;
  caption: string | LocalizedText;
}

/** A row of lanes in which every lane can talk to every other. */
function lanes(id: string, title: LocalizedText, columns: Column[]): TraceBuilder {
  return traceBuilder({
    id,
    title,
    nodes: columns.map((column, index) => ({ ...column, position: { x: index * 250, y: 90 } })),
    links: columns.flatMap((from, index) => columns.slice(index + 1).map((to) => ({ id: `${from.id}-${to.id}`, a: from.id, b: to.id }))),
    lanes: columns.map((column) => column.id),
  });
}

const terminal = (nodeId: string, title: LocalizedText, lines: string[]): StatePanel => ({ id: 'terminal', nodeId, title, rows: lines.map((line) => [line]) });

/** The proof every tester asks for: who am I, and can I read the one file only root may read? */
function prove(t: TraceBuilder, nodeId: string, who: Identity): boolean {
  const root = can(who, 'read', SHADOW);
  t.local(nodeId, {
    status: root ? 'error' : 'success',
    title: root ? L('The new shell belongs to root', 'Shell mới thuộc về root') : L('The new shell has gained nothing', 'Shell mới không được thêm gì'),
    detail: root
      ? L('From here everything on the machine is open: every file, every account, every log. The tester stops, notes the time and writes the finding down.', 'Từ đây mọi thứ trên máy đều mở: mọi file, mọi tài khoản, mọi log. Người kiểm thử dừng lại, ghi giờ và viết phát hiện vào báo cáo.')
      : L('It is the same account with the same rights as before. The kernel refuses the one file that only root and the group `shadow` may read.', 'Vẫn là tài khoản đó với đúng những quyền cũ. Kernel từ chối file mà chỉ root và nhóm `shadow` được đọc.'),
    state: [
      terminal(nodeId, L('Proof', 'Bằng chứng'), [
        `${root ? '#' : '$'} id`,
        idText(who),
        `${root ? '#' : '$'} head -1 /etc/shadow`,
        root ? 'root:*:20440:0:99999:7:::' : "head: cannot open '/etc/shadow' for reading: Permission denied",
      ]),
    ],
  });
  return root;
}

function finish(t: TraceBuilder, root: boolean, fell: LocalizedText, held: LocalizedText): Trace {
  return t.build({ ok: !root, code: root ? 'root' : 'contained', summary: root ? fell : held }, { root });
}

// --- 1. The log viewer ---------------------------------------------------------

function logViewer(repaired: boolean): Trace {
  const helpdesk: Identity = { user: 'helpdesk', uid: 1003, groups: repaired ? ['helpdesk', 'shoplog'] : ['helpdesk'] };
  const log: FileMeta = { path: '/var/log/shop/orders.log', owner: 'root', group: repaired ? 'shoplog' : 'root', mode: 0o640 };
  const rule = repaired ? null : 'helpdesk ALL=(root) NOPASSWD: /usr/bin/less /var/log/shop/orders.log';

  const t = lanes(
    repaired ? 'hacking-less-fixed' : 'hacking-less',
    repaired ? L('The log viewer after the fix', 'Công cụ xem log sau khi vá') : L('A log viewer in sudoers', 'Công cụ xem log trong sudoers'),
    [
      { id: 'shell', kind: 'user', label: L('Intruder’s shell', 'Shell của kẻ xâm nhập'), caption: L('account helpdesk', 'tài khoản helpdesk') },
      { id: 'sudo', kind: 'firewall', label: same('sudo'), caption: '/etc/sudoers' },
      { id: 'less', kind: 'process', label: same('less'), caption: L('the log viewer', 'công cụ xem log') },
      { id: 'child', kind: 'process', label: L('New shell', 'Shell mới'), caption: L('started from less', 'mở ra từ less') },
    ],
  );

  t.phase(L('Look around', 'Quan sát'));
  t.hop('shell', 'sudo', {
    title: L('What may this account do?', 'Tài khoản này được làm gì?'),
    detail: rule
      ? L('`sudo -l` is the first command an intruder types. The rule looks harmless: support reads the order log when a customer calls, and the file belongs to root.', '`sudo -l` là lệnh đầu tiên kẻ xâm nhập gõ. Quy tắc trông vô hại: bộ phận hỗ trợ đọc log đơn hàng khi có khách gọi, mà file đó thuộc về root.')
      : L('`sudo -l` is still the first command an intruder types. This time it has nothing to offer.', '`sudo -l` vẫn là lệnh đầu tiên kẻ xâm nhập gõ. Lần này nó chẳng có gì để dùng.'),
    state: [terminal('sudo', L('Rules for helpdesk', 'Quy tắc cho helpdesk'), ['$ sudo -l', ...(rule ? ['User helpdesk may run the following commands on shop:', '    (root) NOPASSWD: /usr/bin/less /var/log/shop/orders.log'] : ['Sorry, user helpdesk may not run sudo on shop.'])])],
  });

  let viewer: Identity;
  t.phase(L('Open the log', 'Mở log'));
  if (rule) {
    viewer = ROOT;
    t.hop('sudo', 'less', {
      title: L('less starts as root', 'less khởi động với quyền root'),
      detail: L('The command matches the rule to the letter, so sudo runs it with uid 0. sudo has now done its job and is out of the picture.', 'Lệnh khớp quy tắc tới từng chữ, nên sudo chạy nó với uid 0. Tới đây sudo đã xong việc và không còn can dự nữa.'),
    });
  } else {
    viewer = helpdesk;
    const readable = can(helpdesk, 'read', log);
    t.hop('shell', 'less', {
      status: readable ? 'delivered' : 'dropped',
      title: L('less starts as helpdesk', 'less khởi động với quyền helpdesk'),
      detail: L('The support team was put into the group `shoplog`, which may read these logs. Their work goes on, and nobody needs root for it.', 'Bộ phận hỗ trợ được đưa vào nhóm `shoplog`, nhóm có quyền đọc các log này. Công việc vẫn chạy, và không ai cần root để làm việc đó.'),
      state: [terminal('less', L('The file', 'File log'), [listing(log)])],
    });
  }

  t.phase(L('Leave the program', 'Thoát khỏi chương trình'));
  const child = viewer;
  t.hop('less', 'child', {
    status: child.uid === 0 ? 'error' : 'info',
    title: L('`!sh` inside less', '`!sh` ngay trong less'),
    detail:
      child.uid === 0
        ? L('less can run a shell command, a feature as old as the program. The new process inherits the identity of less, which is root. The rule limited which file may be opened, not what the program can do.', 'less chạy được lệnh shell, một tính năng có từ ngày đầu của chương trình. Tiến trình mới thừa hưởng danh tính của less, tức là root. Quy tắc chỉ giới hạn được mở file nào, không giới hạn chương trình làm được gì.')
        : L('The same keys work as before. The new process inherits the identity of less again, but this time that is only helpdesk.', 'Vẫn những phím đó, và vẫn chạy. Tiến trình mới lại thừa hưởng danh tính của less, nhưng lần này đó chỉ là helpdesk.'),
  });
  const root = prove(t, 'child', child);
  return finish(
    t,
    root,
    L('One rule for reading a log was a rule for a root shell.', 'Một quy tắc để đọc log hoá ra là quy tắc để mở shell root.'),
    L('Reading the log needs a group, not root. The escape still works and leads nowhere.', 'Đọc log chỉ cần một nhóm, không cần root. Lối thoát vẫn còn đó nhưng không dẫn tới đâu.'),
  );
}

// --- 2. The SUID helper --------------------------------------------------------

function suidHelper(repaired: boolean): Trace {
  const web: Identity = { user: 'web', uid: 1002, groups: ['web'] };
  const helper: FileMeta = { path: '/usr/local/bin/shop-backup', owner: 'root', group: 'root', mode: repaired ? 0o755 : 0o4755 };
  const files: FileMeta[] = [
    helper,
    { path: '/usr/bin/tar', owner: 'root', group: 'root', mode: 0o755 },
    { path: '/tmp/bin/tar', owner: 'web', group: 'web', mode: 0o755 },
  ];
  const called = repaired ? '/usr/bin/tar' : 'tar';
  const attackerPath = ['/tmp/bin', '/usr/local/bin', '/usr/bin', '/bin'];

  const t = lanes(
    repaired ? 'hacking-suid-fixed' : 'hacking-suid',
    repaired ? L('The backup helper after the fix', 'Chương trình sao lưu sau khi vá') : L('A SUID helper that trusts PATH', 'Chương trình SUID tin vào PATH'),
    [
      { id: 'shell', kind: 'user', label: L('Intruder’s shell', 'Shell của kẻ xâm nhập'), caption: L('account web', 'tài khoản web') },
      { id: 'helper', kind: 'process', label: same('shop-backup'), caption: '/usr/local/bin' },
      { id: 'tar', kind: 'process', label: same('tar'), caption: L('whichever is found first', 'cái nào tìm thấy trước') },
    ],
  );

  t.phase(L('Look around', 'Quan sát'));
  t.local('shell', {
    title: L('Which programs run as somebody else?', 'Chương trình nào chạy bằng quyền người khác?'),
    detail: repaired
      ? L('`find / -perm -4000` lists the SUID files. Only the ones that ship with the system are left.', '`find / -perm -4000` liệt kê các file SUID. Giờ chỉ còn những file đi kèm hệ thống.')
      : L('`find / -perm -4000` lists the SUID files. Most belong to the system. One was written in-house, and `strings` shows that it calls `tar` without a path.', '`find / -perm -4000` liệt kê các file SUID. Phần lớn là của hệ thống. Có một file tự viết trong công ty, và `strings` cho thấy nó gọi `tar` mà không ghi đường dẫn.'),
    state: [
      terminal('shell', L('SUID files', 'Các file SUID'), [
        '$ find / -perm -4000 -type f 2>/dev/null',
        '/usr/bin/passwd',
        '/usr/bin/su',
        '/usr/bin/sudo',
        ...((helper.mode & 0o4000) !== 0 ? [helper.path] : []),
        `$ ls -l ${helper.path}`,
        listing(helper),
      ]),
    ],
  });
  t.local('shell', {
    title: L('A program of one’s own, called tar', 'Một chương trình tự viết, đặt tên là tar'),
    detail: L('The intruder writes a two-line script that opens a shell, names it `tar`, puts it into `/tmp/bin` and moves that directory to the front of PATH. None of this needs any special right.', 'Kẻ xâm nhập viết một script hai dòng để mở shell, đặt tên là `tar`, bỏ vào `/tmp/bin` rồi đưa thư mục đó lên đầu PATH. Không bước nào cần quyền đặc biệt.'),
    state: [terminal('shell', L('Preparation', 'Chuẩn bị'), ['$ cat /tmp/bin/tar', '#!/bin/sh', 'exec /bin/sh', '$ export PATH=/tmp/bin:$PATH'])],
  });

  t.phase(L('Run the helper', 'Chạy chương trình'));
  const runner = startAs(web, helper);
  t.hop('shell', 'helper', {
    title: runner.uid === 0 ? L('The helper starts as root', 'Chương trình khởi động với quyền root') : L('The helper starts as web', 'Chương trình khởi động với quyền web'),
    detail:
      runner.uid === 0
        ? L('The SUID bit gives the process the identity of the file’s owner. This one also calls `setuid(0)`, so that everything it starts is root as well. It keeps the caller’s environment, and that includes PATH.', 'Bit SUID cho tiến trình mang danh tính của chủ file. Chương trình này còn gọi `setuid(0)`, để mọi thứ nó mở ra cũng là root. Nó vẫn giữ môi trường của người gọi, trong đó có PATH.')
        : L('Without the SUID bit the process has the identity of its caller.', 'Không có bit SUID, tiến trình mang danh tính của chính người gọi.'),
  });
  const found = resolveProgram(called, attackerPath, files, runner);
  const planted = found === '/tmp/bin/tar';
  t.hop('helper', 'tar', {
    status: planted && runner.uid === 0 ? 'error' : 'info',
    title: planted ? L(`\`tar\` turns out to be \`${found}\``, `\`tar\` hoá ra là \`${found}\``) : L('The helper asks for `/usr/bin/tar`', 'Chương trình gọi đích danh `/usr/bin/tar`'),
    detail: planted
      ? L('A bare name is looked up directory by directory, in the order the caller chose. The first hit is the planted file, and root runs it.', 'Tên trần được tìm lần lượt qua từng thư mục, theo thứ tự do người gọi chọn. Kết quả đầu tiên là file cài sẵn, và root chạy nó.')
      : L('The program now names the file it wants. PATH is not consulted, so the planted file is never looked at.', 'Chương trình giờ ghi rõ file nó cần. PATH không được dùng tới, nên file cài sẵn không bao giờ được ngó tới.'),
  });
  if (planted) {
    const root = prove(t, 'tar', runner);
    return finish(
      t,
      root,
      L('A backup helper ran a program chosen by its caller, as root.', 'Chương trình sao lưu đã chạy thứ do người gọi chọn, bằng quyền root.'),
      L('The planted program ran, but only as its author.', 'Chương trình cài sẵn có chạy, nhưng chỉ với quyền của người viết ra nó.'),
    );
  }
  const store: FileMeta = { path: '/var/backups', owner: 'root', group: 'root', mode: 0o755, dir: true };
  const writable = can(runner, 'write', store);
  t.local('tar', {
    status: writable ? 'error' : 'success',
    title: L('The real tar, with no special rights', 'tar thật, không có quyền gì đặc biệt'),
    detail: L('Started by hand it cannot even write the archive, because `/var/backups` belongs to root.', 'Chạy tay thì nó còn không ghi nổi file nén, vì `/var/backups` thuộc về root.'),
    state: [terminal('tar', L('Output', 'Kết quả'), ['$ shop-backup', 'tar: /var/backups/shop.tgz: Cannot open: Permission denied'])],
  });

  t.phase(L('The permitted way', 'Con đường được phép'));
  const viaSudo = resolveProgram(called, SECURE_PATH, files, ROOT);
  t.hop('shell', 'helper', {
    title: L('The backup through sudo', 'Sao lưu thông qua sudo'),
    detail: L('A rule allows exactly `/usr/local/bin/shop-backup ""`, where the empty quotes mean that no arguments are accepted. sudo throws away the caller’s environment and sets its own PATH from `secure_path`.', 'Một quy tắc cho phép đúng `/usr/local/bin/shop-backup ""`, trong đó cặp nháy rỗng nghĩa là không nhận tham số nào. sudo bỏ môi trường của người gọi và tự đặt PATH theo `secure_path`.'),
  });
  t.hop('helper', 'tar', {
    status: viaSudo === '/usr/bin/tar' ? 'success' : 'error',
    title: L('The backup is made, nothing else', 'Bản sao lưu được tạo, không gì khác'),
    detail: L('Root runs one fixed program with fixed arguments. The account keeps the job it needs, and the environment it controls no longer matters.', 'Root chạy một chương trình cố định với tham số cố định. Tài khoản vẫn làm được việc cần làm, còn môi trường do nó điều khiển không còn ý nghĩa gì.'),
  });
  return finish(
    t,
    writable || viaSudo !== '/usr/bin/tar',
    L('The helper still runs what its caller chooses.', 'Chương trình vẫn chạy thứ do người gọi chọn.'),
    L('No SUID bit, a full path and a clean environment: the planted tar is never run.', 'Không bit SUID, đường dẫn đầy đủ và môi trường sạch: tar cài sẵn không bao giờ được chạy.'),
  );
}

// --- 3. The nightly script -----------------------------------------------------

function nightlyScript(repaired: boolean): Trace {
  const editor: Identity = { user: 'content', uid: 1005, groups: ['content', 'staff'] };
  const directory: FileMeta = repaired ? { path: '/usr/local/sbin', owner: 'root', group: 'root', mode: 0o755, dir: true } : { path: '/opt/shop', owner: 'root', group: 'staff', mode: 0o775, dir: true };
  const script: FileMeta = { path: `${directory.path}/nightly.sh`, owner: 'root', group: directory.group, mode: repaired ? 0o755 : 0o775 };

  const t = lanes(
    repaired ? 'hacking-cron-fixed' : 'hacking-cron',
    repaired ? L('The nightly script after the fix', 'Script chạy đêm sau khi vá') : L('A nightly script its group can edit', 'Script chạy đêm mà cả nhóm sửa được'),
    [
      { id: 'shell', kind: 'user', label: L('Intruder’s shell', 'Shell của kẻ xâm nhập'), caption: L('account content, group staff', 'tài khoản content, nhóm staff') },
      { id: 'script', kind: 'storage', label: same('nightly.sh'), caption: directory.path },
      { id: 'cron', kind: 'service', label: same('cron'), caption: L('02:00, as root', '02:00, quyền root') },
    ],
  );

  t.phase(L('Look around', 'Quan sát'));
  t.hop('shell', 'script', {
    title: L('What does root run by itself?', 'Root tự chạy những gì?'),
    detail: L('Files in `/etc/cron.d` are readable by everyone. So the question is not whether the job exists but who may write the file it runs.', 'Các file trong `/etc/cron.d` ai cũng đọc được. Nên câu hỏi không phải là có tác vụ đó hay không, mà là ai được ghi vào file mà nó chạy.'),
    state: [terminal('script', L('The job', 'Tác vụ'), ['$ cat /etc/cron.d/shop', `0 2 * * * root ${script.path}`, `$ ls -ld ${directory.path} ${script.path}`, listing(directory), listing(script)])],
  });

  t.phase(L('Afternoon', 'Buổi chiều'));
  const edited = can(editor, 'write', script);
  const replaced = can(editor, 'write', directory);
  t.hop('shell', 'script', {
    status: edited ? 'error' : 'dropped',
    title: edited ? L('One line added', 'Thêm một dòng') : L('The line cannot be added', 'Không thêm được dòng nào'),
    detail: edited
      ? L('The group may write, and the account is in the group. The tester adds a harmless command that records who ran it. An attacker would add something else.', 'Nhóm có quyền ghi, và tài khoản này nằm trong nhóm. Người kiểm thử thêm một lệnh vô hại, chỉ ghi lại ai đã chạy nó. Kẻ tấn công sẽ thêm thứ khác.')
      : L('The script belongs to root, and nobody else may write it.', 'Script thuộc về root, và không ai khác được ghi.'),
    state: [terminal('script', L('Attempt', 'Thử ghi'), [`$ echo 'id > /tmp/proof' >> ${script.path}`, ...(edited ? [] : [`bash: ${script.path}: Permission denied`])])],
  });
  if (!edited) {
    t.hop('shell', 'script', {
      status: replaced ? 'error' : 'dropped',
      title: replaced ? L('The file is swapped instead', 'Đổi luôn cả file') : L('Nor can the file be swapped', 'Cũng không đổi được cả file'),
      detail: L('Renaming a file needs write access to its directory, not to the file. A read-only script in a directory the group can write would still fall, so the directory belongs to root too.', 'Đổi tên một file cần quyền ghi trên thư mục, không phải trên file. Script chỉ đọc mà nằm trong thư mục cả nhóm ghi được thì vẫn thất thủ, nên thư mục cũng phải thuộc về root.'),
      state: [terminal('script', L('Attempt', 'Thử đổi file'), [`$ mv /tmp/nightly.sh ${script.path}`, ...(replaced ? [] : [`mv: cannot move '/tmp/nightly.sh' to '${script.path}': Permission denied`])])],
    });
  }

  t.phase(same('02:00'));
  const root = edited || replaced;
  t.hop('cron', 'script', {
    wait: 1000,
    status: root ? 'error' : 'success',
    title: root ? L('Root runs the extra line', 'Root chạy cả dòng thêm vào') : L('Root runs the script as it was reviewed', 'Root chạy đúng script đã được duyệt'),
    detail: root
      ? L('cron starts whatever the file contains at two in the morning. The intruder does not need to be logged in any more.', 'cron chạy bất cứ thứ gì có trong file vào lúc hai giờ sáng. Kẻ xâm nhập thậm chí không cần còn đăng nhập.')
      : L('The backup is made. Changes to the script now go through the repository and are installed by root.', 'Bản sao lưu được tạo. Muốn sửa script giờ phải qua repository, và do root cài đặt.'),
  });
  t.hop('shell', 'script', {
    status: root ? 'error' : 'success',
    title: L('The next morning', 'Sáng hôm sau'),
    detail: root
      ? L('The proof is there: code written by an ordinary account ran as root.', 'Bằng chứng nằm đó: mã do một tài khoản thường viết đã chạy với quyền root.')
      : L('There is no proof file, because the line was never run.', 'Không có file bằng chứng nào, vì dòng lệnh đó chưa từng được chạy.'),
    state: [terminal('shell', L('Proof', 'Bằng chứng'), ['$ cat /tmp/proof', root ? idText(ROOT) : 'cat: /tmp/proof: No such file or directory'])],
  });
  return finish(
    t,
    root,
    L('Whoever can write a file that root runs is root, only later.', 'Ai ghi được vào file mà root chạy thì người đó là root, chỉ là muộn hơn một chút.'),
    L('The script and its directory belong to root, so the night runs as planned.', 'Script và thư mục của nó đều thuộc về root, nên đêm trôi qua đúng kế hoạch.'),
  );
}

export const lessInSudoers = () => logViewer(false);
export const lessRepaired = () => logViewer(true);
export const helperWithPath = () => suidHelper(false);
export const helperRepaired = () => suidHelper(true);
export const writableNightly = () => nightlyScript(false);
export const nightlyRepaired = () => nightlyScript(true);
