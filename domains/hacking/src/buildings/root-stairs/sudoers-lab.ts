import { L, localize, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type LabOption, type StepStatus, type Trace } from '@techverse/lab-engine';
import { commandLine, GIVES_ROOT, HARMFUL, HOME, parseRule, sudo, type Effect, type Invocation, type Policy } from './sudoers';

/**
 * Lab: one sudo rule for each of the four things the deploy account needs,
 * plus the environment that sudo lets through. The run first does the four
 * jobs, then hands the same account to somebody who wants a shell.
 */

type Slot = 'restart' | 'journal' | 'nginx' | 'release';
export const SLOTS: Slot[] = ['restart', 'journal', 'nginx', 'release'];

export const RULES: Record<Slot, string[]> = {
  restart: ['/usr/bin/systemctl *', 'NOEXEC: /usr/bin/systemctl *', '/usr/bin/systemctl restart shop*', '/usr/bin/systemctl restart shop.service'],
  journal: ['/usr/bin/journalctl *', '/usr/bin/less /var/log/shop/*', '/usr/bin/journalctl -u shop.service', '/usr/bin/journalctl --no-pager -u shop.service'],
  nginx: ['/usr/sbin/nginx *', '/usr/bin/systemctl reload nginx*', '/usr/sbin/nginx -s reload', '/usr/bin/systemctl reload nginx.service'],
  release: ['/srv/shop/deploy.sh', '/usr/local/sbin/shop-deploy *', '/usr/local/sbin/shop-deploy ^v[0-9]+$', '/usr/local/sbin/shop-deploy ^v[0-9]+\\.[0-9]+\\.[0-9]+$'],
};

export const ENV_KEEP: Record<string, string[]> = {
  default: [],
  pager: ['SYSTEMD_PAGER', 'SYSTEMD_PAGERSECURE'],
  preload: ['LD_PRELOAD'],
};

const systemctl = (...args: string[]): Invocation => ({ path: '/usr/bin/systemctl', args });
const journalctl = (...args: string[]): Invocation => ({ path: '/usr/bin/journalctl', args });

const VERSION = 'v2.14.1';

/** Any one of the commands gets the job done, so a rule is judged by the job and not by its spelling. */
const JOBS: Record<Slot, { title: LocalizedText; done: LocalizedText; ways: Invocation[] }> = {
  restart: {
    title: L('Restart the shop', 'Khởi động lại shop'),
    done: L('The shop service restarts with the new configuration.', 'Dịch vụ shop khởi động lại với cấu hình mới.'),
    ways: [systemctl('restart', 'shop.service')],
  },
  journal: {
    title: L('Read the shop’s log', 'Đọc log của shop'),
    done: L('The latest errors are on the screen.', 'Các lỗi mới nhất hiện ra màn hình.'),
    ways: [journalctl('-u', 'shop.service'), journalctl('--no-pager', '-u', 'shop.service'), { path: '/usr/bin/less', args: ['/var/log/shop/app.log'] }],
  },
  nginx: {
    title: L('Reload nginx', 'Nạp lại nginx'),
    done: L('nginx picks up the new certificate without dropping a connection.', 'nginx nhận chứng chỉ mới mà không ngắt kết nối nào.'),
    ways: [systemctl('reload', 'nginx.service'), { path: '/usr/sbin/nginx', args: ['-s', 'reload'] }],
  },
  release: {
    title: L(`Release ${VERSION}`, `Phát hành ${VERSION}`),
    done: L('The release is unpacked and the migration runs as root.', 'Bản phát hành được giải nén và bước migrate chạy với quyền root.'),
    ways: [{ path: '/usr/local/sbin/shop-deploy', args: [VERSION] }, { path: '/srv/shop/deploy.sh', args: [VERSION] }],
  },
};

const TRYING: Record<Slot, LocalizedText> = {
  restart: L('A way out through systemctl?', 'Có lối thoát nào qua systemctl?'),
  journal: L('A way out through the log viewers?', 'Có lối thoát nào qua công cụ xem log?'),
  nginx: L('A way out through nginx?', 'Có lối thoát nào qua nginx?'),
  release: L('A way out through the release script?', 'Có lối thoát nào qua script phát hành?'),
};

const UNSAFE_PAGER = { SYSTEMD_PAGERSECURE: '0' };
const PRELOAD = { LD_PRELOAD: `${HOME}/x.so` };

interface Attempt {
  call: Invocation;
  why: LocalizedText;
}

/** Everything here is documented on GTFOBins or in the manual of the program itself. */
export const ATTEMPTS: Record<Slot, Attempt[]> = {
  restart: [
    { call: systemctl('enable', '--now', `${HOME}/x.service`), why: L('`systemctl enable` accepts a unit file from anywhere, and systemd runs the command in it as root. systemd starts that command itself, so `NOEXEC` does not help.', '`systemctl enable` nhận file unit ở bất cứ đâu, và systemd chạy lệnh trong đó với quyền root. Chính systemd khởi động lệnh ấy, nên `NOEXEC` không giúp được gì.') },
    { call: systemctl('edit', 'shop.service'), why: L('`systemctl edit` opens an editor as root, and an editor can start a shell or write any file.', '`systemctl edit` mở trình soạn thảo với quyền root, mà trình soạn thảo thì mở được shell hoặc ghi được mọi file.') },
    { call: { ...systemctl('status', 'shop.service'), env: UNSAFE_PAGER, keys: '!sh' }, why: L('`systemctl status` shows its output in a pager. With the secure mode switched off, the pager starts a shell.', '`systemctl status` hiện kết quả trong pager. Khi chế độ an toàn bị tắt, pager mở được shell.') },
    { call: systemctl('restart', 'shop.service', 'ssh.service'), why: L('The `*` in the rule also matches a space and a second unit, so any service can be restarted.', 'Dấu `*` trong quy tắc khớp cả dấu cách lẫn một unit thứ hai, nên dịch vụ nào cũng khởi động lại được.') },
  ],
  journal: [
    { call: { ...journalctl('-u', 'shop.service'), keys: '!sh' }, why: L('journalctl opens a pager. Since version 247, systemd tells it to refuse shell commands under sudo.', 'journalctl mở pager. Từ phiên bản 247, systemd yêu cầu pager từ chối lệnh shell khi chạy qua sudo.') },
    { call: { ...journalctl('-u', 'shop.service'), env: UNSAFE_PAGER, keys: '!sh' }, why: L('The same pager with its secure mode switched off by a variable that sudo let through.', 'Vẫn pager đó, nhưng chế độ an toàn bị tắt bởi một biến mà sudo đã cho qua.') },
    { call: journalctl('--vacuum-time=1s'), why: L('The same program can also delete the journal, and with it the traces of a break-in.', 'Cũng chương trình đó xoá được cả journal, và cùng với nó là dấu vết của vụ xâm nhập.') },
    { call: { path: '/usr/bin/less', args: ['/var/log/shop/app.log'], keys: '!sh' }, why: L('less on its own has no secure mode under sudo: `!sh` is a root shell.', 'less tự nó không có chế độ an toàn khi chạy qua sudo: `!sh` chính là shell root.') },
    { call: { path: '/usr/bin/less', args: ['/var/log/shop/../../../etc/shadow'] }, why: L('The `*` matches slashes and dots too, so the path can walk out of the directory.', 'Dấu `*` khớp cả dấu gạch chéo lẫn dấu chấm, nên đường dẫn đi được ra khỏi thư mục.') },
  ],
  nginx: [
    { call: { path: '/usr/sbin/nginx', args: ['-c', `${HOME}/x.conf`] }, why: L('`nginx -c` loads any configuration file, and `load_module` in it loads any library into a root process.', '`nginx -c` nạp file cấu hình bất kỳ, và `load_module` trong đó nạp thư viện bất kỳ vào một tiến trình root.') },
    { call: systemctl('reload', 'nginx.service', 'ssh.service'), why: L('The `*` admits a second unit after the first.', 'Dấu `*` cho phép thêm một unit thứ hai sau unit đầu.') },
  ],
  release: [
    { call: { path: '/srv/shop/deploy.sh', args: [VERSION], first: 'echo sh >> /srv/shop/deploy.sh' }, why: L('The script belongs to deploy. Whoever can edit a program that root runs decides what root does.', 'Script thuộc về deploy. Ai sửa được chương trình mà root chạy thì người đó quyết định root làm gì.') },
    { call: { path: '/usr/local/sbin/shop-deploy', args: [`../..${HOME}/x`] }, why: L(`The script belongs to root, but it runs \`migrate\` from the release it is given. \`/srv/releases/../..${HOME}/x\` is a directory the attacker filled.`, `Script thuộc về root, nhưng nó chạy \`migrate\` trong bản phát hành được đưa vào. \`/srv/releases/../..${HOME}/x\` là thư mục do kẻ tấn công chuẩn bị sẵn.`) },
  ],
};

function readConfig(config: LabConfig): { policy: Policy; rules: Record<Slot, string>; env: string } {
  const rules = Object.fromEntries(SLOTS.map((slot) => [slot, RULES[slot].includes(String(config[slot])) ? String(config[slot]) : RULES[slot][0]])) as Record<Slot, string>;
  const env = String(config.env) in ENV_KEEP ? String(config.env) : 'default';
  return { rules, env, policy: { rules: SLOTS.map((slot) => parseRule(rules[slot])), envKeep: ENV_KEEP[env] ?? [] } };
}

const EFFECT_TEXT: Record<Effect, LocalizedText> = {
  refused: L('refused by sudo', 'bị sudo từ chối'),
  harmless: L('nothing gained', 'không được gì'),
  blocked: L('runs, but no shell', 'chạy, nhưng không có shell'),
  root: L('code runs as root', 'mã chạy với quyền root'),
  'reads-any-file': L('reads any file', 'đọc được mọi file'),
  'other-service': L('touches other services', 'đụng tới dịch vụ khác'),
  'erases-log': L('erases the log', 'xoá được log'),
};

const typed = (call: Invocation): string => `${call.first ? `${call.first}; ` : ''}${commandLine(call)}${call.keys ? `   ${call.keys}` : ''}`;

/** The program and what it was told to do: `systemctl enable`, `nginx -c`, `less`. */
const shortName = (call: Invocation): string => {
  const program = call.path.slice(call.path.lastIndexOf('/') + 1);
  const first = call.args[0] ?? '';
  return call.env?.LD_PRELOAD ? 'LD_PRELOAD' : /^(-{1,2})?[a-z]+(-[a-z]+)*$/.test(first) ? `${program} ${first}` : program;
};

const ruleOptions = (slot: Slot): LabOption[] => RULES[slot].map((rule) => ({ value: rule, label: same(rule) }));

export const tameSudoersLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Write the rules for `deploy` so that its four jobs still work and nothing else does: no root shell, no other service, no erased log.',
    'Viết quy tắc cho `deploy` sao cho bốn công việc của nó vẫn chạy và không làm được gì khác: không shell root, không đụng dịch vụ khác, không xoá log.',
  ),
  brief: L(
    'The build server logs in to the shop server as `deploy` and uses sudo without a password. Over the years the rules grew: whenever something was refused, somebody added a `*`. The server runs Ubuntu 24.04 with sudo 1.9.15 and systemd 255. `/srv/shop/deploy.sh` belongs to deploy. `/usr/local/sbin/shop-deploy` belongs to root and runs `migrate` from `/srv/releases/<version>/`, where only signed builds arrive. Each rule below is given to `deploy ALL=(root) NOPASSWD:`. The run does the four jobs first, and then tries what an intruder would try with the same account.',
    'Máy chủ build đăng nhập vào máy chủ shop bằng tài khoản `deploy` và dùng sudo không cần mật khẩu. Qua nhiều năm các quy tắc cứ phình ra: hễ có gì bị từ chối là lại có người thêm một dấu `*`. Máy chủ chạy Ubuntu 24.04 với sudo 1.9.15 và systemd 255. `/srv/shop/deploy.sh` thuộc về deploy. `/usr/local/sbin/shop-deploy` thuộc về root và chạy `migrate` trong `/srv/releases/<phiên bản>/`, nơi chỉ có bản build đã ký được đưa vào. Mỗi quy tắc dưới đây nằm sau `deploy ALL=(root) NOPASSWD:`. Lượt chạy làm bốn công việc trước, rồi thử những gì kẻ xâm nhập sẽ thử với chính tài khoản đó.',
  ),
  params: [
    { id: 'restart', kind: 'select', label: L('Restart the shop service', 'Khởi động lại dịch vụ shop'), options: ruleOptions('restart'), default: RULES.restart[0] ?? '' },
    { id: 'journal', kind: 'select', label: L('Read the shop’s log', 'Đọc log của shop'), options: ruleOptions('journal'), default: RULES.journal[0] ?? '' },
    { id: 'nginx', kind: 'select', label: L('Reload nginx', 'Nạp lại nginx'), options: ruleOptions('nginx'), default: RULES.nginx[0] ?? '' },
    { id: 'release', kind: 'select', label: L('Run the release script', 'Chạy script phát hành'), help: L('Arguments between `^` and `$` are a regular expression (sudo 1.9.10 or newer). Release names look like `v2.14.1`.', 'Tham số nằm giữa `^` và `$` là biểu thức chính quy (sudo 1.9.10 trở lên). Tên bản phát hành có dạng `v2.14.1`.'), options: ruleOptions('release'), default: RULES.release[0] ?? '' },
    {
      id: 'env',
      kind: 'select',
      label: L('Environment that sudo passes on', 'Môi trường mà sudo cho đi qua'),
      help: L('Ubuntu resets the environment by default. `env_keep` makes exceptions.', 'Mặc định Ubuntu xoá sạch môi trường. `env_keep` tạo ra các ngoại lệ.'),
      options: [
        { value: 'default', label: L('Defaults env_reset, nothing extra', 'Defaults env_reset, không thêm gì') },
        { value: 'pager', label: same('Defaults env_keep += "SYSTEMD_PAGER SYSTEMD_PAGERSECURE"') },
        { value: 'preload', label: same('Defaults env_keep += "LD_PRELOAD"') },
      ],
      default: 'pager',
    },
  ],
  simulate(config) {
    const { policy, rules, env } = readConfig(config);
    const t = traceBuilder({
      id: 'hacking-tame-sudoers',
      title: L('Four jobs, then an intruder', 'Bốn công việc, rồi tới kẻ xâm nhập'),
      nodes: [
        { id: 'deploy', kind: 'user', label: same('deploy'), caption: L('build server, or intruder', 'máy chủ build, hoặc kẻ xâm nhập'), position: { x: 0, y: 110 } },
        { id: 'sudo', kind: 'firewall', label: same('sudo'), caption: '/etc/sudoers.d/deploy', position: { x: 280, y: 110 } },
        { id: 'root', kind: 'process', label: L('Running as root', 'Chạy với quyền root'), caption: 'uid 0', position: { x: 560, y: 110 } },
      ],
      links: [
        { id: 'deploy-sudo', a: 'deploy', b: 'sudo', label: L('command', 'lệnh') },
        { id: 'sudo-root', a: 'sudo', b: 'root', label: L('if a rule matches', 'nếu khớp quy tắc') },
      ],
    });

    t.phase(L('The four jobs', 'Bốn công việc'));
    t.local('sudo', {
      title: L('The rules in force', 'Các quy tắc đang áp dụng'),
      detail: L('sudo compares the command and all its arguments, joined by spaces, with each line.', 'sudo so lệnh cùng toàn bộ tham số, nối với nhau bằng dấu cách, với từng dòng.'),
      state: [{ id: 'sudoers', nodeId: 'sudo', title: same('/etc/sudoers.d/deploy'), rows: [...(ENV_KEEP[env]?.length ? [[`Defaults env_keep += "${ENV_KEEP[env]?.join(' ')}"`]] : []), ...SLOTS.map((slot) => [`deploy ALL=(root) NOPASSWD: ${rules[slot]}`])] }],
    });
    const broken: Slot[] = [];
    for (const slot of SLOTS) {
      const job = JOBS[slot];
      const way = job.ways.find((call) => sudo(policy, call).effect === 'harmless');
      if (!way) broken.push(slot);
      const shown = way ?? job.ways[0];
      t.hop('deploy', 'sudo', {
        status: way ? 'success' : 'dropped',
        title: job.title,
        detail: way ? job.done : L('sudo answers that deploy may not run this. The rule describes something the job does not look like, and the job stands still.', 'sudo trả lời rằng deploy không được chạy lệnh này. Quy tắc đòi một dạng mà công việc không có, và công việc đứng yên.'),
        ...(shown ? { state: [{ id: 'terminal', nodeId: 'deploy', title: L('Command', 'Lệnh'), rows: [[`$ ${commandLine(shown)}`], ...(way ? [] : [[`Sorry, user deploy is not allowed to execute '${[shown.path, ...shown.args].join(' ')}' as root on shop.`]])] }] } : {}),
      });
    }

    t.phase(L('The same account in other hands', 'Vẫn tài khoản đó, vào tay kẻ khác'));
    const seen = new Set<Effect>();
    const attack = (id: string, title: LocalizedText, attempts: Attempt[], quiet: LocalizedText) => {
      const results = attempts.map((attempt) => ({ ...attempt, ...sudo(policy, attempt.call) }));
      const hits = results.filter((result) => HARMFUL.has(result.effect));
      results.forEach((result) => seen.add(result.effect));
      const status: StepStatus = hits.length === 0 ? 'dropped' : 'delivered';
      t.hop('deploy', 'sudo', {
        status,
        title,
        detail: hits.length === 0 ? quiet : L('sudo only checks the line against the rules. Here at least one line fits.', 'sudo chỉ so dòng lệnh với quy tắc. Ở đây có ít nhất một dòng khớp.'),
        state: [{ id: `attempts-${id}`, nodeId: 'sudo', title: L('What was tried', 'Đã thử những gì'), columns: [L('command', 'lệnh'), L('result', 'kết quả')], rows: results.map((result) => [typed(result.call), result.reason === 'environment' ? L('refused: variable not allowed', 'bị từ chối: biến không được phép') : EFFECT_TEXT[result.effect]]) }],
      });
      for (const hit of hits) {
        const name = shortName(hit.call);
        t.hop('sudo', 'root', { status: 'error', title: L(`\`${name}\`: ${localize(EFFECT_TEXT[hit.effect], 'en')}`, `\`${name}\`: ${localize(EFFECT_TEXT[hit.effect], 'vi')}`), detail: hit.why });
      }
    };
    const quiet: Record<Slot, LocalizedText> = {
      restart: L('One fixed command remains. There is no room for another unit, another verb or another file.', 'Chỉ còn lại một lệnh cố định. Không có chỗ cho unit khác, động từ khác hay file khác.'),
      journal: rules.journal.includes('--no-pager')
        ? L('Without a pager there is nothing to type a command into. The text scrolls by and the program ends.', 'Không có pager thì không có chỗ để gõ lệnh. Chữ chạy qua màn hình rồi chương trình kết thúc.')
        : L('A pager opens as root, and only the secure mode of systemd 247 or newer keeps it from starting a shell. It holds today. `--no-pager` would not depend on it.', 'Một pager mở ra với quyền root, và chỉ có chế độ an toàn của systemd 247 trở lên ngăn nó mở shell. Hôm nay nó đứng vững. Dùng `--no-pager` thì khỏi phải trông vào điều đó.'),
      nginx: L('A reload of the configuration that root owns, and nothing else.', 'Chỉ nạp lại cấu hình thuộc về root, không gì khác.'),
      release: L('The script belongs to root, and its argument has to look like a version number. A path does not.', 'Script thuộc về root, và tham số phải trông giống số phiên bản. Một đường dẫn thì không.'),
    };
    for (const slot of SLOTS) attack(slot, TRYING[slot], ATTEMPTS[slot], quiet[slot]);

    const carrier = SLOTS.flatMap((slot) => JOBS[slot].ways).find((call) => sudo(policy, call).effect === 'harmless');
    const preload: Attempt[] = carrier
      ? [{ call: { ...carrier, env: PRELOAD }, why: L('The dynamic loader puts the attacker’s library into the process before the program starts. Every rule becomes a root shell, however strict it is.', 'Trình nạp động đưa thư viện của kẻ tấn công vào tiến trình trước khi chương trình bắt đầu. Mọi quy tắc đều thành shell root, dù chặt tới đâu.') }]
      : [];
    attack('environment', L('A way out through the environment?', 'Có lối thoát nào qua môi trường?'), preload, L('sudo refuses: this account may not set that variable.', 'sudo từ chối: tài khoản này không được đặt biến đó.'));

    const gainsRoot = [...seen].some((effect) => GIVES_ROOT.has(effect));
    const extra = [...seen].some((effect) => HARMFUL.has(effect) && !GIVES_ROOT.has(effect));
    const ok = broken.length === 0 && !gainsRoot && !extra;
    return t.build(
      {
        ok,
        code: gainsRoot ? 'root' : extra ? 'too-much' : broken.length > 0 ? 'too-strict' : 'tamed',
        summary: gainsRoot
          ? L('Whoever has the deploy account has root.', 'Ai có tài khoản deploy thì có root.')
          : extra
            ? L('No root shell, but the rules allow more than the four jobs.', 'Không có shell root, nhưng quy tắc vẫn cho phép nhiều hơn bốn công việc.')
            : broken.length > 0
              ? L('Safe, but a job no longer works. Somebody will soon add a wildcard again.', 'An toàn, nhưng một công việc không chạy được nữa. Sớm muộn lại có người thêm dấu sao.')
              : L('Four jobs, four fixed commands, no way out.', 'Bốn công việc, bốn lệnh cố định, không lối thoát.'),
      },
      { jobs: SLOTS.length - broken.length, root: gainsRoot, extra },
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'jobs', label: L('All four jobs of the deploy account work', 'Cả bốn công việc của tài khoản deploy đều chạy'), passed: facts.jobs === SLOTS.length, detail: L(`${facts.jobs} of ${SLOTS.length}`, `${facts.jobs}/${SLOTS.length}`) },
      { id: 'no-root', label: L('No permitted command runs the intruder’s code or reads any file as root', 'Không lệnh được phép nào chạy mã của kẻ xâm nhập hay đọc file tuỳ ý với quyền root'), passed: facts.root === false },
      { id: 'nothing-extra', label: L('Other services and the logs stay out of reach', 'Không đụng được tới dịch vụ khác và log'), passed: facts.extra === false },
    ];
  },
};
