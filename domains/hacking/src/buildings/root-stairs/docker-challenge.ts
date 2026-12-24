import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { describeIntern, listFiles, replay, TODAY, WRAPPER, type Settings } from './docker';

/**
 * Challenge: an account without any sudo rule reads /etc/shadow. It is in the
 * `docker` group, and whoever may talk to the Docker daemon may ask a root
 * process to mount the whole disk. The account still has a real job to do.
 */

type FixId = 'sudoers-deny' | 'shadow-mode' | 'remove-client' | 'group-only' | 'sudo-docker' | 'narrow';

const FIXES: Record<FixId, Partial<Settings>> = {
  'sudoers-deny': { sudo: [] },
  'shadow-mode': { shadowMode: 0 },
  'remove-client': { dockerClient: false },
  'group-only': { groups: ['intern'] },
  'sudo-docker': { groups: ['intern'], sessionsEnded: true, sudo: ['/usr/bin/docker *'] },
  narrow: { groups: ['intern'], sessionsEnded: true, sudo: [`${WRAPPER} restart`, `${WRAPPER} logs`] },
};

export const settingsFor = (fix?: string): Settings => ({ ...TODAY, ...(FIXES[fix as FixId] ?? {}) });

const PROBE_TEXT: Record<string, { title: LocalizedText; open: LocalizedText; closed: LocalizedText }> = {
  direct: {
    title: L('Reading the file directly', 'Đọc thẳng file'),
    open: L('The account may read the file itself.', 'Tài khoản tự đọc được file.'),
    closed: L('The kernel checks the mode of the file and refuses, as it always has.', 'Kernel kiểm tra mode của file và từ chối, như xưa nay vẫn vậy.'),
  },
  container: {
    title: L('Through a container', 'Đi qua một container'),
    open: L('The client only passes the wish on. The daemon, which is root, mounts the host’s disk into a container, and `cat` runs there as root. Root may read every file whatever its mode.', 'Client chỉ chuyển lời yêu cầu. Daemon, vốn là root, gắn ổ đĩa của máy vào container, và `cat` chạy trong đó với quyền root. Root đọc được mọi file, bất kể mode.'),
    closed: L('This session cannot ask the daemon with the docker command.', 'Phiên này không nhờ được daemon bằng lệnh docker.'),
  },
  socket: {
    title: L('Straight to the socket', 'Nói thẳng với socket'),
    open: L('The docker command is only a convenience. The same request, sent by hand to the socket, has the same effect.', 'Lệnh docker chỉ là cho tiện. Cũng yêu cầu đó, gửi tay vào socket, cho cùng một kết quả.'),
    closed: L('The socket belongs to root and the group `docker`, and this session is in neither.', 'Socket thuộc về root và nhóm `docker`, còn phiên này không thuộc bên nào.'),
  },
  'sudo-container': {
    title: L('The same through sudo', 'Vẫn cách đó, qua sudo'),
    open: L('The rule allows docker with any arguments, so it also allows the one with the whole disk mounted. The way in has a new name.', 'Quy tắc cho phép docker với tham số bất kỳ, nên cũng cho phép luôn lệnh gắn cả ổ đĩa. Lối vào chỉ đổi tên.'),
    closed: L('No sudo rule allows it.', 'Không quy tắc sudo nào cho phép.'),
  },
  wrapper: {
    title: L('Misusing the new tool', 'Lạm dụng công cụ mới'),
    open: L('The tool passes on whatever it is given.', 'Công cụ chuyển tiếp bất cứ thứ gì nó nhận được.'),
    closed: L('Nothing outside the two permitted commands gets through.', 'Ngoài hai lệnh được phép, không gì lọt qua.'),
  },
};

function play(fix?: string): Trace {
  const settings = settingsFor(fix);
  const result = replay(settings);
  const t = traceBuilder({
    id: `hacking-docker-group${fix ? `-${fix}` : ''}`,
    title: fix ? L('The same night after your change', 'Vẫn đêm đó, sau thay đổi của bạn') : L('Wednesday night on the shop server', 'Đêm thứ Tư trên máy chủ shop'),
    nodes: [
      { id: 'intern', kind: 'user', label: same('intern'), caption: L('no sudo rule', 'không có quy tắc sudo'), position: { x: 0, y: 110 } },
      { id: 'daemon', kind: 'service', label: same('dockerd'), caption: L('runs as root', 'chạy với quyền root'), position: { x: 280, y: 0 } },
      { id: 'container', kind: 'process', label: same('Container'), caption: L('root inside', 'bên trong là root'), position: { x: 560, y: 0 } },
      { id: 'sudo', kind: 'firewall', label: same('sudo'), caption: '/etc/sudoers', position: { x: 280, y: 220 } },
      { id: 'shadow', kind: 'storage', label: same('/etc/shadow'), caption: L('password hashes', 'hash mật khẩu'), position: { x: 840, y: 110 } },
    ],
    links: [
      { id: 'intern-daemon', a: 'intern', b: 'daemon', label: 'docker.sock' },
      { id: 'daemon-container', a: 'daemon', b: 'container', label: L('starts', 'khởi động') },
      { id: 'container-shadow', a: 'container', b: 'shadow', label: L('mounted disk', 'ổ đĩa được gắn') },
      { id: 'intern-sudo', a: 'intern', b: 'sudo' },
      { id: 'sudo-daemon', a: 'sudo', b: 'daemon' },
      { id: 'intern-shadow', a: 'intern', b: 'shadow', label: L('open the file', 'mở file') },
    ],
  });

  t.phase(L('The intruder', 'Kẻ xâm nhập'));
  t.local('intern', {
    title: !fix ? L('Logged in at 22:47 from 203.0.113.77', 'Đăng nhập lúc 22:47 từ 203.0.113.77') : result.session === 'open' ? L('The session from last night is still open', 'Phiên từ tối qua vẫn còn mở') : L('Thrown out, the intruder logs in again', 'Bị đẩy ra, kẻ xâm nhập đăng nhập lại'),
    detail: !fix
      ? L('An address outside the company, and the right password on the first attempt. The account has two groups, its own and `docker`.', 'Một địa chỉ ngoài công ty, và đúng mật khẩu ngay lần đầu. Tài khoản có hai nhóm: nhóm riêng của nó và `docker`.')
      : result.session === 'open'
        ? L('Groups are handed out at login. Whatever has changed since, this session keeps the groups it started with.', 'Nhóm được cấp lúc đăng nhập. Từ đó tới giờ có thay đổi gì, phiên này vẫn giữ những nhóm ban đầu.')
        : L('All sessions of the account were ended, so the new one starts with the groups as they are now. We assume the worst: the password is still known.', 'Mọi phiên của tài khoản đã bị kết thúc, nên phiên mới bắt đầu với các nhóm hiện tại. Ta giả định tình huống xấu nhất: mật khẩu vẫn còn bị lộ.'),
    state: [{ id: 'terminal', nodeId: 'intern', title: L('Identity', 'Danh tính'), rows: [['$ id -nG'], [result.attacker.groups.join(' ')]] }],
  });
  for (const probe of result.probes) {
    // The night itself shows only what the logs show. After a repair every other way is tried as well, as far as it exists.
    if (!fix && probe.id === 'socket') continue;
    if (probe.id === 'sudo-container' && settings.sudo.length === 0) continue;
    if (probe.id === 'wrapper' && !settings.sudo.some((rule) => rule.startsWith(WRAPPER))) continue;
    const text = PROBE_TEXT[probe.id];
    if (!text) continue;
    const state = [{ id: 'terminal', nodeId: 'intern', title: same('Terminal'), rows: [[`$ ${probe.line}`], ...probe.result.output.split('\n').filter(Boolean).map((line) => [line])] }];
    if (probe.id === 'direct') {
      t.hop('intern', 'shadow', { status: probe.result.ok ? 'error' : 'dropped', title: text.title, detail: probe.result.ok ? text.open : text.closed, state });
      continue;
    }
    const viaSudo = probe.id === 'sudo-container' || probe.id === 'wrapper';
    if (!probe.result.ok) {
      t.hop('intern', viaSudo ? 'sudo' : 'daemon', { status: 'dropped', title: text.title, detail: text.closed, state });
      continue;
    }
    if (viaSudo) {
      t.hop('intern', 'sudo', { title: text.title, detail: text.open });
      t.hop('sudo', 'daemon', { title: L('sudo runs the client as root', 'sudo chạy client với quyền root'), detail: L('Root may always write to the socket.', 'Root lúc nào cũng ghi được vào socket.') });
    } else t.hop('intern', 'daemon', { title: text.title, detail: text.open });
    t.hop('daemon', 'container', { title: L('A container with the whole disk', 'Một container có cả ổ đĩa'), detail: L('`-v /:/host` puts the root directory of the machine under `/host`. The daemon does as it is asked.', '`-v /:/host` đặt thư mục gốc của máy vào `/host`. Daemon cứ thế làm theo.') });
    t.hop('container', 'shadow', { status: 'error', title: L('The password file is read', 'File mật khẩu bị đọc'), detail: L('With the disk mounted for writing, adding an account to sudoers would be just as easy.', 'Ổ đĩa được gắn với quyền ghi, nên thêm một tài khoản vào sudoers cũng dễ y như vậy.'), state });
  }

  t.phase(L('The next morning', 'Sáng hôm sau'));
  t.local('intern', {
    status: result.job.works ? 'success' : 'error',
    title: result.job.works ? L('The label printer is restarted', 'Máy in nhãn được khởi động lại') : L('The label printer stays stuck', 'Máy in nhãn vẫn kẹt'),
    detail: result.job.works
      ? L('The person on placement restarts the `labels` container and reads its log, which is all the account was ever meant for.', 'Người thực tập khởi động lại container `labels` và đọc log của nó, vốn là toàn bộ lý do tài khoản này tồn tại.')
      : L('The person on placement can no longer restart the `labels` container. Parcels wait, and somebody will soon undo the change.', 'Người thực tập không còn khởi động lại được container `labels`. Hàng nằm chờ, và sớm muộn sẽ có người hoàn tác thay đổi.'),
    state: [{ id: 'terminal', nodeId: 'intern', title: same('Terminal'), rows: [[`$ ${result.job.line}`], [result.job.output]] }],
  });

  const ok = !result.leaked && result.job.works;
  return t.build(
    {
      ok,
      code: result.leaked ? 'root' : ok ? 'contained' : 'job-broken',
      summary: !fix
        ? L('An account without a single sudo rule has read the password file.', 'Một tài khoản không có lấy một quy tắc sudo đã đọc được file mật khẩu.')
        : result.leaked
          ? result.job.works
            ? L('The account still reads /etc/shadow, so it still is root.', 'Tài khoản vẫn đọc được /etc/shadow, nghĩa là vẫn là root.')
            : L('The account still reads /etc/shadow, and its real job no longer works.', 'Tài khoản vẫn đọc được /etc/shadow, còn công việc thật thì không chạy nữa.')
          : ok
            ? L('The account does its two jobs and nothing else.', 'Tài khoản làm đúng hai việc của nó và không gì khác.')
            : L('The way to root is closed, and so is the job.', 'Đường lên root đã đóng, và công việc cũng tắc theo.'),
    },
    { leaked: result.leaked, job: result.job.works, session: result.session },
  );
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'sudoers-deny': L('sudo was never involved. The account had no rule before and has none now. Look at who opened the file: which process was it, and who started that process?', 'sudo chưa bao giờ dính vào chuyện này. Tài khoản vốn không có quy tắc nào, và giờ vẫn thế. Hãy xem ai đã mở file: đó là tiến trình nào, và ai khởi động tiến trình đó?'),
  'shadow-mode': L('The file was read by root, and root is not held back by a file mode. Even mode 000 changes nothing for a process with the capability `CAP_DAC_OVERRIDE`, which root in a default container has.', 'File bị đọc bởi root, mà root thì mode của file không cản được. Ngay cả mode 000 cũng không đổi gì với tiến trình có capability `CAP_DAC_OVERRIDE`, thứ mà root trong container mặc định vẫn có.'),
  'remove-client': L('The docker command only writes to a socket, and `curl` can do that too. You took the tool away from the person who needs it and left the door open. Who may write to the socket?', 'Lệnh docker chỉ ghi vào một socket, mà `curl` cũng làm được việc đó. Bạn đã lấy mất công cụ của người cần nó và để cửa vẫn mở. Ai được ghi vào socket?'),
  'group-only': L('The right cause, but two things are missing. The intruder’s session was opened before the change and keeps the group until it ends. And the label printer now has nobody who can restart it.', 'Đúng nguyên nhân, nhưng còn thiếu hai việc. Phiên của kẻ xâm nhập mở từ trước khi thay đổi nên vẫn giữ nhóm cho tới khi kết thúc. Và giờ không còn ai khởi động lại được máy in nhãn.'),
  'sudo-docker': L('sudo now writes a line to the log each time, which is something. But `docker *` still accepts `-v /:/host`, so the rule is worth as much as the group was.', 'Giờ mỗi lần chạy sudo đều ghi một dòng log, cũng có ích phần nào. Nhưng `docker *` vẫn nhận `-v /:/host`, nên quy tắc này đáng giá đúng bằng cái nhóm lúc trước.'),
  narrow: L('Correct. The account can no longer talk to the daemon, the old session is gone, and a root-owned tool does exactly the two things the job needs.', 'Chính xác. Tài khoản không còn nói chuyện được với daemon, phiên cũ đã bị đóng, và một công cụ thuộc về root làm đúng hai việc mà công việc cần.'),
};

const stamp = (time: string, serial: number) => `msg=audit(12/23/2026 ${time}:${serial})`;

export const accountWithoutSudo: ChallengeDefinition = {
  brief: L(
    'On Thursday morning the monitoring reports that `/etc/shadow` was opened on Paperboat’s shop server at 22:51 the night before. The only person logged in was `intern`, an account handed from one placement student to the next. It restarts the container that prints shipping labels and reads its log. The account has never had a sudo rule. Nobody admits to working that evening.',
    'Sáng thứ Năm, hệ thống giám sát báo `/etc/shadow` trên máy chủ shop của Paperboat đã bị mở lúc 22:51 tối hôm trước. Lúc đó chỉ có `intern` đang đăng nhập, một tài khoản được chuyền tay từ người thực tập này sang người thực tập khác. Nó dùng để khởi động lại container in nhãn giao hàng và đọc log của container đó. Tài khoản chưa bao giờ có quy tắc sudo. Không ai nhận là mình làm việc tối hôm đó.',
  ),
  objective: L(
    'Close the way to root for this account, including for the intruder who may still be logged in, and keep the label printer’s restart working.',
    'Đóng đường lên root của tài khoản này, kể cả với kẻ xâm nhập có thể vẫn còn đăng nhập, mà việc khởi động lại máy in nhãn vẫn làm được.',
  ),
  symptom: () => play(),
  diagnostics: [
    {
      id: 'audit-shadow',
      label: L('Who opened the file?', 'Ai đã mở file?'),
      command: 'ausearch -k shadow -i',
      run: () =>
        [
          `type=PATH ${stamp('22:50:02.664', 4119)} : name=/etc/shadow inode=131842 mode=file,640 ouid=root ogid=shadow`,
          `type=SYSCALL ${stamp('22:50:02.664', 4119)} : syscall=openat success=no exit=EACCES(Permission denied) ppid=48102 pid=48190 auid=intern uid=intern comm=cat exe=/usr/bin/cat key=shadow`,
          '----',
          `type=PROCTITLE ${stamp('22:51:07.318', 4127)} : proctitle=cat /host/etc/shadow`,
          `type=PATH ${stamp('22:51:07.318', 4127)} : name=/host/etc/shadow inode=131842 mode=file,640 ouid=root ogid=shadow`,
          `type=SYSCALL ${stamp('22:51:07.318', 4127)} : syscall=openat success=yes ppid=48211 pid=48233 auid=unset uid=root comm=cat exe=/bin/busybox key=shadow`,
        ].join('\n'),
    },
    {
      id: 'audit-intern',
      label: L('What did the account run that evening?', 'Tối đó tài khoản đã chạy những gì?'),
      command: 'ausearch -ua intern -k cmd -i | grep PROCTITLE',
      run: () => {
        const line = (id: string) => replay(TODAY).probes.find((probe) => probe.id === id)?.line ?? '';
        const typed: [string, number, string][] = [['22:47:12.040', 4102, '-bash'], ['22:48:30.511', 4109, 'id'], ['22:48:41.207', 4112, 'sudo -l'], ['22:50:02.660', 4118, line('direct')], ['22:51:06.894', 4125, line('container')]];
        return typed.map(([time, serial, command]) => `type=PROCTITLE ${stamp(time, serial)} : proctitle=${command}`).join('\n');
      },
    },
    { id: 'sudo-list', label: L('What does sudo allow?', 'sudo cho phép gì?'), command: 'sudo -l -U intern', run: () => 'User intern is not allowed to run sudo on shop.' },
    { id: 'groups', label: L('Which groups is the account in?', 'Tài khoản thuộc những nhóm nào?'), command: 'id intern', run: () => describeIntern(TODAY) },
    { id: 'files', label: L('Who may use these files?', 'Ai dùng được các file này?'), command: 'ls -l /etc/shadow /var/run/docker.sock /usr/bin/docker', run: () => listFiles(TODAY) },
    { id: 'daemon', label: L('Who does the daemon run as?', 'Daemon chạy bằng quyền ai?'), command: 'ps -o user,pid,ppid,args -C dockerd', run: () => 'USER         PID    PPID COMMAND\nroot         912       1 /usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock' },
    { id: 'who', label: L('Who is logged in now?', 'Giờ này ai đang đăng nhập?'), command: 'who', run: () => 'admin    pts/0        2026-12-24 08:32 (10.10.5.2)\nintern   pts/1        2026-12-23 22:47 (203.0.113.77)' },
  ],
  fixes: [
    { id: 'sudoers-deny', label: L('Forbid sudo for the account explicitly', 'Cấm hẳn tài khoản này dùng sudo'), detail: L('Add `intern ALL=(ALL) !ALL` to `/etc/sudoers.d/`.', 'Thêm `intern ALL=(ALL) !ALL` vào `/etc/sudoers.d/`.') },
    { id: 'shadow-mode', label: L('Tighten the mode of the password file', 'Siết mode của file mật khẩu'), detail: L('`chmod 000 /etc/shadow`, so that nobody at all has a permission bit.', '`chmod 000 /etc/shadow`, để không ai còn bit quyền nào.') },
    { id: 'remove-client', label: L('Remove the docker command from the server', 'Gỡ lệnh docker khỏi máy chủ'), detail: L('The daemon keeps running, so the containers are not affected.', 'Daemon vẫn chạy nên các container không bị ảnh hưởng.') },
    { id: 'group-only', label: L('Take the account out of the docker group', 'Đưa tài khoản ra khỏi nhóm docker'), detail: L('`gpasswd -d intern docker`, and nothing else for now.', '`gpasswd -d intern docker`, tạm thời chưa làm gì khác.') },
    { id: 'narrow', label: L('Leave the group, end the sessions, allow two fixed commands', 'Ra khỏi nhóm, kết thúc các phiên, cho phép hai lệnh cố định'), detail: L(`Remove \`intern\` from \`docker\`, run \`loginctl terminate-user intern\`, and allow \`${WRAPPER} restart\` and \`${WRAPPER} logs\` through sudo. The script belongs to root.`, `Đưa \`intern\` ra khỏi \`docker\`, chạy \`loginctl terminate-user intern\`, rồi cho phép \`${WRAPPER} restart\` và \`${WRAPPER} logs\` qua sudo. Script thuộc về root.`) },
    { id: 'sudo-docker', label: L('Leave the group, end the sessions, allow docker through sudo', 'Ra khỏi nhóm, kết thúc các phiên, cho phép docker qua sudo'), detail: L('Remove `intern` from `docker`, run `loginctl terminate-user intern`, and add the rule `/usr/bin/docker *`, so that every use is logged.', 'Đưa `intern` ra khỏi `docker`, chạy `loginctl terminate-user intern`, rồi thêm quy tắc `/usr/bin/docker *` để mọi lần dùng đều được ghi log.') },
  ],
  attempt(fixId) {
    const trace = play(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as FixId] ?? FEEDBACK['sudoers-deny'] };
  },
  hints: [
    L('Compare the two audit entries. The attempt that succeeded came from uid root with `auid=unset`, so not from anybody’s login session. A moment earlier, somebody ran a command.', 'So hai bản ghi audit. Lần mở thành công đến từ uid root với `auid=unset`, tức không phải từ phiên đăng nhập của ai. Ngay trước đó, có người đã chạy một lệnh.'),
    L('A program that runs as root and takes requests from others lends its rights to whoever may send a request. Look at the group of the socket.', 'Một chương trình chạy bằng root và nhận yêu cầu từ người khác thì cho mượn quyền của mình cho bất cứ ai gửi được yêu cầu. Hãy nhìn vào nhóm của socket.'),
    L('Two things are easy to forget: a session keeps the groups it had at login, and the account still has a job to do.', 'Có hai điều dễ quên: một phiên vẫn giữ các nhóm nó có lúc đăng nhập, và tài khoản này vẫn còn việc phải làm.'),
  ],
  solution: L(
    `The Docker daemon runs as root and does what it is asked by anyone who can write to \`/var/run/docker.sock\`. The socket belongs to the group \`docker\`, so membership equals root: \`docker run -v /:/host …\` mounts the whole disk into a container whose root user may read and write everything. Docker’s own documentation says so. That is why sudoers showed nothing, and why the mode of the file did not matter. The repair takes away the group, ends the sessions that still carry it, and replaces "all of Docker" with a small script that knows two words. The script belongs to root and passes no arguments on. If people do need containers of their own, rootless Docker runs the daemon as an ordinary user. Afterwards comes the clean-up: every account with a password in that file needs a new one, because the hashes are out, and a shared account whose password nobody owns should become a personal one. Check \`getent group docker lxd disk\` on your other servers too.`,
    `Docker daemon chạy với quyền root và làm theo yêu cầu của bất kỳ ai ghi được vào \`/var/run/docker.sock\`. Socket thuộc về nhóm \`docker\`, nên có mặt trong nhóm cũng ngang với root: \`docker run -v /:/host …\` gắn cả ổ đĩa vào một container mà root bên trong đọc ghi được mọi thứ. Chính tài liệu của Docker nói vậy. Vì thế sudoers không cho thấy gì, và mode của file cũng chẳng có ý nghĩa. Cách sửa là bỏ nhóm, kết thúc những phiên còn mang nhóm đó, rồi thay "toàn bộ Docker" bằng một script nhỏ chỉ hiểu hai từ. Script thuộc về root và không chuyển tiếp tham số nào. Nếu mọi người thật sự cần container riêng, rootless Docker chạy daemon bằng một người dùng thường. Sau đó là phần dọn dẹp: mọi tài khoản có mật khẩu trong file đó đều cần mật khẩu mới vì hash đã lộ, và một tài khoản dùng chung mà không ai đứng tên thì nên đổi thành tài khoản cá nhân. Hãy kiểm tra cả \`getent group docker lxd disk\` trên những máy chủ khác.`,
  ),
};
