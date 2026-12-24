import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { attempt as payload, BASE, download, FILES, handlerCode, LEGITIMATE, SECRETS, TRICKS, type DownloadResult, type Guard, type Step, type Trick } from './download';

/**
 * Challenge: a path traversal that was “fixed” by deleting `../` from the
 * file name. Every candidate fix is run against two links that must keep
 * working and four ways of writing the same escape.
 */

const CUSTOMER = '198.51.100.23';
const ATTACKER = '203.0.113.66';

export type BypassFix = 'strip-loop' | 'strip-more' | 'deny-names' | 'prefix' | 'resolve';

const FIXES: readonly BypassFix[] = ['strip-loop', 'strip-more', 'deny-names', 'prefix', 'resolve'];
const guardFor = (fix?: string): Guard => FIXES.find((candidate) => candidate === fix) ?? 'strip-once';

const STEP_LABEL: Record<Step['name'], LocalizedText> = {
  query: L('decoded by Express', 'Express giải mã'),
  filter: L('after the filter', 'sau bộ lọc'),
  decode: L('decoded again', 'giải mã lần nữa'),
  resolve: L('resolved path', 'đường dẫn cuối'),
};

const TRICK_LABEL: Record<Trick, LocalizedText> = {
  plain: L('Plain ../', '../ viết thẳng'),
  nested: L('Nested ....//', 'Lồng nhau ....//'),
  encoded: L('Encoded twice', 'Mã hoá hai lần'),
  absolute: L('An absolute path', 'Đường dẫn tuyệt đối'),
};

const TRICK_WHY: Record<Trick, LocalizedText> = {
  plain: L('The textbook form. This is the one the ticket was about.', 'Dạng trong sách giáo khoa. Ticket chỉ nói về dạng này.'),
  nested: L('Remove `../` from the middle of `....//` once, and what is left closes up into `../`.', 'Xoá `../` ở giữa `....//` một lần, phần còn lại khép vào nhau thành `../`.'),
  encoded: L('`%252e%252e%252f` becomes `%2e%2e%2f` after one round of decoding and `../` only after the second.', '`%252e%252e%252f` thành `%2e%2e%2f` sau một lần giải mã, và chỉ thành `../` sau lần thứ hai.'),
  absolute: L('No dots at all. `path.resolve` drops the base directory when the name starts with `/`.', 'Không có dấu chấm nào. `path.resolve` bỏ luôn thư mục gốc khi tên bắt đầu bằng `/`.'),
};

function pipelinePanel(result: DownloadResult): StatePanel {
  return {
    id: 'pipeline',
    nodeId: 'app',
    title: L('The name on its way through the handler', 'Tên file đi qua handler'),
    rows: [{ label: L('in the URL', 'trong URL'), value: result.raw }, ...result.steps.map((step, index) => ({ label: STEP_LABEL[step.name], value: step.value, changed: step.value !== (index === 0 ? result.raw : result.steps[index - 1]?.value) }))],
  };
}

function run(fix?: string): Trace {
  const guard = guardFor(fix);
  const t = traceBuilder({
    id: fix ? `hacking-filter-bypass-${guard}` : 'hacking-filter-bypass',
    title: L('Two honest links and four ways out of the folder', 'Hai liên kết tử tế và bốn lối thoát khỏi thư mục'),
    nodes: [
      { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), caption: CUSTOMER, position: { x: 0, y: 0 } },
      { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: ATTACKER, position: { x: 0, y: 220 } },
      { id: 'app', kind: 'service', label: L('Download handler', 'Handler tải file'), caption: 'GET /download', position: { x: 310, y: 110 } },
      { id: 'disk', kind: 'storage', label: L('Server disk', 'Đĩa của máy chủ'), caption: '/srv/shop', position: { x: 620, y: 110 } },
    ],
    links: [
      { id: 'customer-app', a: 'customer', b: 'app', label: 'HTTPS' },
      { id: 'attacker-app', a: 'attacker', b: 'app', label: 'HTTPS' },
      { id: 'app-disk', a: 'app', b: 'disk', label: 'open' },
    ],
  });

  const send = (who: 'customer' | 'attacker', raw: string, why: LocalizedText): DownloadResult => {
    const result = download(guard, raw);
    const bad = who === 'attacker' ? result.leaked : result.status !== 200;
    t.hop(who, 'app', { duration: 18, title: same(`GET /download?file=${raw}`), detail: why });
    t.local('app', {
      title: result.target === '' ? L('Refused by name', 'Bị từ chối vì tên') : same(result.target),
      detail: result.target === '' ? L('The name is on the list of forbidden names.', 'Tên này nằm trong danh sách bị cấm.') : L('This is the path the handler arrives at.', 'Đây là đường dẫn mà handler đi tới.'),
      state: [pipelinePanel(result)],
    });
    if (result.status === 200) t.hop('app', 'disk', { duration: 1, status: result.leaked ? 'error' : 'delivered', title: same(`open ${result.target}`), detail: result.leaked ? { en: `The file exists, the application may read it, and it is not below \`${BASE}\`.`, vi: `File có thật, ứng dụng đọc được, và nó không nằm dưới \`${BASE}\`.` } : L('A file from the download folder.', 'Một file trong thư mục tải về.') });
    t.hop('app', who, { duration: 18, status: bad ? 'error' : 'success', title: same(result.status === 200 ? '200 OK' : result.status === 403 ? '403 Forbidden' : '404 Not Found'), detail: result.leaked ? L('A file that was never meant to leave the server.', 'Một file chưa bao giờ được phép rời khỏi máy chủ.') : result.status === 200 ? L('The right file.', 'Đúng file cần tải.') : who === 'customer' ? L('A link that used to work is broken.', 'Một liên kết vốn chạy được giờ đã hỏng.') : L('Nothing to download at that path.', 'Không có gì để tải ở đường dẫn đó.') });
    return result;
  };

  t.phase(L('Links that must keep working', 'Các liên kết phải tiếp tục chạy'));
  const served = LEGITIMATE.filter((link) => send('customer', link.raw, link.from === 'newsletter' ? L('From last year\'s newsletter, which encoded the space twice.', 'Từ bản tin năm ngoái, nơi khoảng trắng bị mã hoá hai lần.') : L('From the shop\'s own page.', 'Từ chính trang của cửa hàng.')).status === 200).length;

  const leaked: string[] = [];
  for (const trick of TRICKS) {
    // The attacker keeps trying until one of the files comes back.
    const secret = SECRETS.find((candidate) => download(guard, payload(trick, candidate)).leaked) ?? SECRETS[0];
    t.phase(TRICK_LABEL[trick]);
    if (send('attacker', payload(trick, secret), TRICK_WHY[trick]).leaked) leaked.push(trick);
  }

  const broken = LEGITIMATE.length - served;
  const ok = leaked.length === 0 && broken === 0;
  const list = (locale: 'en' | 'vi') => TRICKS.filter((trick) => leaked.includes(trick)).map((trick) => TRICK_LABEL[trick][locale]).join('; ');
  return t.build(
    {
      ok,
      code: ok ? 'contained' : leaked.length > 0 ? 'leaking' : 'broken',
      summary: ok
        ? L('Both honest links work, and all four escapes end in 404.', 'Cả hai liên kết tử tế đều chạy, và cả bốn lối thoát đều kết thúc bằng 404.')
        : { en: `Still leaking by: ${list('en')}.`, vi: `Vẫn rò rỉ qua: ${list('vi')}.` },
    },
    { leaked: leaked.join(','), served },
  );
}

// --- Diagnostics, computed with the handler as it is deployed -------------------------------

const LAST_NIGHT: { time: string; trick: Trick; secret: string }[] = [
  { time: '02:13:51', trick: 'plain', secret: SECRETS[0] },
  { time: '02:14:07', trick: 'nested', secret: SECRETS[0] },
  { time: '02:15:32', trick: 'nested', secret: SECRETS[1] },
];

function accessLog(): string {
  const size = (result: DownloadResult) => (result.status === 200 ? (result.target.endsWith('.env') ? 214 : 88_412) : 9);
  return [
    `$ grep /download /var/log/nginx/access.log | grep ${ATTACKER}`,
    ...LAST_NIGHT.map(({ time, trick, secret }) => {
      const raw = payload(trick, secret);
      const result = download('strip-once', raw);
      return `${ATTACKER} - - [23/Dec/2026:${time} +0000] "GET /download?file=${raw} HTTP/1.1" ${result.status} ${size(result)} "-" "curl/8.5.0"`;
    }),
  ].join('\n');
}

function code(): string {
  return ['$ cat app/download.js', `const BASE = '${BASE}';`, '', ...handlerCode('strip-once')].join('\n');
}

function unitTest(): string {
  const result = download('strip-once', payload('plain', SECRETS[0]));
  return ['$ npx vitest run tests/download.test.js --reporter=verbose', ` ${result.leaked ? '×' : '✓'} tests/download.test.js > SEC-212 > GET /download?file=${result.raw} answers ${result.status}`, '', ' Test Files  1 passed (1)', '      Tests  1 passed (1)'].join('\n');
}

function follow(): string {
  const rows = LAST_NIGHT.slice(0, 2).map(({ trick, secret }) => download('strip-once', payload(trick, secret)));
  return ["$ node tools/trace-name.js '../.env' '....//.env'", ...rows.flatMap((result) => [`input    ${result.raw}`, ...result.steps.map((step) => `${step.name.padEnd(9)}${step.value}`), ''])].join('\n').trimEnd();
}

function listing(): string {
  const entries = new Set(Object.keys(FILES).map((path) => `/srv/shop/${path.slice('/srv/shop/'.length).split('/')[0]}`));
  return ['$ ls -1d /srv/shop/.[!.]* /srv/shop/download*', ...[...entries].sort()].join('\n');
}

function links(): string {
  return ["$ grep -rhoE '/download[?]file=[^\"]+' views/ newsletter/ | sort -u", ...LEGITIMATE.map((link) => `/download?file=${link.raw}`).sort()].join('\n');
}

const FEEDBACK: Record<BypassFix, LocalizedText> = {
  'strip-loop': L(
    'The nested form is dead: the loop goes on until no `../` is left. But the filter still runs before the second decoding, so `%252e%252e%252f` passes as harmless text and turns into `../` afterwards. And an absolute path never contained `../` in the first place.',
    'Dạng lồng nhau đã hết tác dụng: vòng lặp chạy tới khi không còn `../`. Nhưng bộ lọc vẫn chạy trước lần giải mã thứ hai, nên `%252e%252e%252f` đi qua như văn bản vô hại rồi mới biến thành `../`. Còn đường dẫn tuyệt đối thì ngay từ đầu đã không chứa `../`.',
  ),
  'strip-more': L(
    'Five patterns instead of one, each still removed only once. The nested form works exactly as it did last night, and an absolute path matches none of the five. A longer list of bad spellings is still a list of the spellings somebody thought of.',
    'Năm mẫu thay vì một, và mỗi mẫu vẫn chỉ bị xoá một lần. Dạng lồng nhau vẫn chạy y như đêm qua, còn đường dẫn tuyệt đối không khớp mẫu nào trong năm mẫu. Danh sách cách viết xấu có dài thêm thì vẫn chỉ gồm những cách viết mà ai đó đã nghĩ ra.',
  ),
  'deny-names': L(
    'The one file that leaked is safe, and the hole is as wide as before: the payroll in the folder next door comes out by three of the four routes. Tomorrow it will be a private key or a backup.',
    'File từng bị lộ thì an toàn, còn lỗ hổng vẫn rộng như cũ: bảng lương ở thư mục bên cạnh lọt ra bằng ba trên bốn đường. Ngày mai sẽ là một khoá riêng hay một bản sao lưu.',
  ),
  prefix: L(
    `Very close. The check now looks at the final path, after all decoding, so how the name is spelled no longer matters. But \`/srv/shop/downloads-internal\` also starts with \`${BASE}\`. Without the separator at the end, the folder next door counts as inside.`,
    `Rất gần rồi. Giờ phép kiểm tra nhìn vào đường dẫn cuối cùng, sau mọi lần giải mã, nên cách viết tên không còn quan trọng. Nhưng \`/srv/shop/downloads-internal\` cũng bắt đầu bằng \`${BASE}\`. Thiếu dấu phân cách ở cuối, thư mục bên cạnh cũng được tính là bên trong.`,
  ),
  resolve: L(
    'The handler no longer guesses which names look dangerous. It works out where the name leads and refuses anything that is not below the download folder. All four tricks end in 404, both honest links still work, and so will the next trick that nobody here has heard of.',
    'Handler không còn đoán xem tên nào trông nguy hiểm. Nó tính xem cái tên dẫn tới đâu và từ chối mọi thứ không nằm dưới thư mục tải về. Cả bốn mánh đều kết thúc bằng 404, hai liên kết tử tế vẫn chạy, và mánh tiếp theo mà ở đây chưa ai từng nghe cũng sẽ bị chặn.',
  ),
};

export const filterBypass: ChallengeDefinition = {
  brief: L(
    `In October a tester downloaded the shop's configuration with \`/download?file=../.env\`. The team made the handler remove every \`../\` from the name, added a test, and closed ticket SEC-212. Last night the same file left the server again, together with a payroll document, through the same page. The secrets are already being replaced; your job is the hole.`,
    `Hồi tháng Mười, một người kiểm thử đã tải được file cấu hình của cửa hàng bằng \`/download?file=../.env\`. Nhóm phát triển cho handler xoá mọi \`../\` trong tên file, thêm một test, rồi đóng ticket SEC-212. Đêm qua, vẫn file đó lại rời khỏi máy chủ, kèm theo một bảng lương, qua đúng trang ấy. Các bí mật đang được thay; việc của bạn là bịt lỗ hổng.`,
  ),
  objective: { en: `Only files below \`${BASE}\` can be downloaded, however the name is written, and existing links keep working.`, vi: `Chỉ tải được các file nằm dưới \`${BASE}\`, dù tên được viết kiểu gì, và các liên kết hiện có vẫn chạy.` },
  symptom: () => run(),
  diagnostics: [
    { id: 'log', label: L('Last night in the access log', 'Đêm qua trong access log'), command: `grep /download /var/log/nginx/access.log | grep ${ATTACKER}`, run: accessLog },
    { id: 'code', label: L('The download handler', 'Handler tải file'), command: 'cat app/download.js', run: code },
    { id: 'test', label: L('The test that closed the ticket', 'Test đã giúp đóng ticket'), command: 'npx vitest run tests/download.test.js', run: unitTest },
    { id: 'follow', label: L('Follow two names through the handler', 'Theo dõi hai cái tên đi qua handler'), command: "node tools/trace-name.js '../.env' '....//.env'", run: follow },
    { id: 'listing', label: L('What lies next to the download folder', 'Có gì bên cạnh thư mục tải về'), command: 'ls -1d /srv/shop/.[!.]* /srv/shop/download*', run: listing },
    { id: 'links', label: L('Download links in use', 'Các liên kết tải file đang dùng'), command: "grep -rhoE '/download[?]file=…' views/ newsletter/", run: links },
  ],
  fixes: [
    { id: 'strip-loop', label: L('Repeat the removal until no `../` is left', 'Lặp lại việc xoá tới khi không còn `../`') },
    { id: 'strip-more', label: L('Also remove `..\\`, `%2e%2e%2f`, `%2e%2e/` and `..%2f`', 'Xoá thêm `..\\`, `%2e%2e%2f`, `%2e%2e/` và `..%2f`') },
    { id: 'deny-names', label: L('Refuse any name that contains `.env`', 'Từ chối mọi tên có chứa `.env`') },
    { id: 'prefix', label: L('Drop the filter. Resolve the path, then require `target.startsWith(BASE)`', 'Bỏ bộ lọc. Tính ra đường dẫn cuối, rồi đòi hỏi `target.startsWith(BASE)`') },
    { id: 'resolve', label: L('Drop the filter. Resolve the path, then require `target.startsWith(BASE + path.sep)`', 'Bỏ bộ lọc. Tính ra đường dẫn cuối, rồi đòi hỏi `target.startsWith(BASE + path.sep)`') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as BypassFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Take `....//.env`, cross out the `../` in the middle by hand, and read what remains.', 'Lấy `....//.env`, tự tay gạch `../` ở giữa đi, rồi đọc phần còn lại.'),
    L('Look at the order of the lines in the handler. What happens to the name after the filter has approved it?', 'Hãy nhìn thứ tự các dòng trong handler. Sau khi bộ lọc đã duyệt, cái tên còn bị làm gì nữa?'),
    L('There are many ways to write a path, but each one leads to exactly one place. Check the place. Then list what else begins with the letters `/srv/shop/downloads`.', 'Có nhiều cách viết một đường dẫn, nhưng mỗi cách chỉ dẫn tới đúng một nơi. Hãy kiểm tra nơi đó. Rồi liệt kê xem còn gì khác bắt đầu bằng các chữ `/srv/shop/downloads`.'),
  ],
  solution: L(
    `The filter answered the wrong question. It asked whether the name **looks** like an escape, and there is no end of spellings: \`....//\` closes up into \`../\` once the middle is cut out, \`%252e%252e%252f\` is decoded only after the filter has passed it, and an absolute path needs no dots at all. The right question is where the name **leads**. So let every decoding happen first, compute the final path with \`path.resolve(BASE, name)\`, and compare that result with the folder, including the separator, because \`${BASE}-internal\` starts with the same letters. If symbolic links can exist below the folder, resolve them too with \`fs.realpath\`. Better still, where the list of files is known, do not accept a path at all: \`/download?id=price-list\` looked up in a table leaves nothing to escape from. And write the test for the rule rather than for the reported string: the old test only ever tried \`../\`.`,
    `Bộ lọc đã trả lời sai câu hỏi. Nó hỏi xem cái tên **trông có giống** một lối thoát không, mà cách viết thì vô tận: \`....//\` khép lại thành \`../\` khi phần giữa bị cắt, \`%252e%252e%252f\` chỉ được giải mã sau khi bộ lọc đã cho qua, và đường dẫn tuyệt đối chẳng cần dấu chấm nào. Câu hỏi đúng là cái tên **dẫn tới đâu**. Vì vậy hãy để mọi lần giải mã diễn ra trước, tính đường dẫn cuối bằng \`path.resolve(BASE, name)\`, rồi so kết quả với thư mục, kể cả dấu phân cách, vì \`${BASE}-internal\` cũng bắt đầu bằng đúng những chữ đó. Nếu bên dưới thư mục có thể có symbolic link, hãy giải luôn chúng bằng \`fs.realpath\`. Tốt hơn nữa, khi danh sách file đã biết trước thì đừng nhận đường dẫn: \`/download?id=price-list\` tra trong một bảng thì không còn gì để thoát ra. Và hãy viết test cho quy tắc chứ không phải cho chuỗi được báo cáo: test cũ chỉ thử đúng mỗi \`../\`.`,
  ),
};
