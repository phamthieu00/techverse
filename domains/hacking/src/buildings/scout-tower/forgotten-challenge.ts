import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';

/**
 * Challenge: a staging server from last year still runs, still renews its own
 * certificate, and still holds a copy of production data. It is missing from
 * the inventory but not from the public certificate logs. Closing one of the
 * ways to it leaves the others; the outsider's steps are replayed against
 * whatever the chosen fix leaves standing.
 */

const DOMAIN = 'paperboat.example';
const STAGING = `staging-2025.${DOMAIN}`;
const STAGING_IP = '192.0.2.44';
const STRANGER = '198.51.100.61';
const PAYMENTS = 'api.payments.example';
const EXPORT = '/exports/customers-2025-03.csv';
const TODAY = '2026-12-24';

export interface StagingState {
  running: boolean;
  dns: boolean;
  /** Who the provider firewall lets in. */
  reachableFrom: 'internet' | 'lab';
  debugPage: 'open' | 'password';
  robots: boolean;
  exportOnDisk: boolean;
  /** Whether the payment key that staging shares with production is still accepted. */
  keyValid: boolean;
}

const FORGOTTEN: StagingState = { running: true, dns: true, reachableFrom: 'internet', debugPage: 'open', robots: false, exportOnDisk: true, keyValid: true };

export type StagingFix = 'remove-dns' | 'robots' | 'debug-password' | 'lab-only' | 'retire';

export function stagingFor(fix?: string): StagingState {
  switch (fix) {
    case 'remove-dns':
      return { ...FORGOTTEN, dns: false };
    case 'robots':
      return { ...FORGOTTEN, robots: true };
    case 'debug-password':
      return { ...FORGOTTEN, debugPage: 'password' };
    case 'lab-only':
      return { ...FORGOTTEN, reachableFrom: 'lab' };
    case 'retire':
      return { ...FORGOTTEN, running: false, dns: false, exportOnDisk: false, keyValid: false };
    default:
      return FORGOTTEN;
  }
}

/** Certificates are logged when they are issued and the logs are append-only, so this list does not depend on any fix. */
const CERTIFICATES: { notBefore: string; name: string }[] = [
  { notBefore: '2025-02-26', name: STAGING },
  { notBefore: '2026-10-04', name: STAGING },
  { notBefore: '2026-10-19', name: DOMAIN },
  { notBefore: '2026-10-19', name: `shop.${DOMAIN}` },
  { notBefore: '2026-11-02', name: `mail.${DOMAIN}` },
  { notBefore: '2026-11-20', name: `backup.${DOMAIN}` },
  { notBefore: '2026-12-03', name: STAGING },
];

const INVENTORY: { host: string; address: string; owner: string }[] = [
  { host: DOMAIN, address: '192.0.2.20', owner: 'web' },
  { host: `shop.${DOMAIN}`, address: '192.0.2.20', owner: 'web' },
  { host: `mail.${DOMAIN}`, address: '192.0.2.25', owner: 'ops' },
  { host: `backup.${DOMAIN}`, address: '192.0.2.30', owner: 'ops' },
];

/** null: no answer at all. */
export function httpStatus(state: StagingState, path: string): number | null {
  if (!state.running || state.reachableFrom === 'lab') return null;
  if (path === '/robots.txt') return state.robots ? 200 : 404;
  if (path === '/debug/env') return state.debugPage === 'open' ? 200 : 401;
  if (path === EXPORT) return state.exportOnDisk ? 200 : 404;
  return 200;
}

const REASON: Record<number, string> = { 200: 'OK', 401: 'Unauthorized', 404: 'Not Found' };
const statusLine = (status: number) => `${status} ${REASON[status] ?? ''}`.trim();

const ENV_LINES = ['APP_ENV=staging', `DATABASE_URL=postgres://shop:****@${STAGING_IP}:5432/shop_copy`, `PAYMENTS_URL=https://${PAYMENTS}/v1`, 'PAYMENTS_KEY=paperboat-production-key'];
const ROBOTS_LINES = ['User-agent: *', 'Disallow: /debug/', 'Disallow: /exports/'];

function run(fix?: string): Trace {
  const state = stagingFor(fix);
  const t = traceBuilder({
    id: fix ? `hacking-forgotten-${fix}` : 'hacking-forgotten',
    title: L('What a stranger can do with one certificate log', 'Một người lạ làm được gì chỉ với log chứng chỉ'),
    nodes: [
      { id: 'stranger', kind: 'user', label: L('Stranger', 'Người lạ'), caption: STRANGER, position: { x: 0, y: 150 } },
      { id: 'ct', kind: 'database', label: L('Certificate logs', 'Log chứng chỉ'), caption: L('public, append-only', 'công khai, chỉ ghi thêm'), position: { x: 320, y: 0 } },
      { id: 'dns', kind: 'dns', label: L('Public DNS', 'DNS công khai'), caption: DOMAIN, position: { x: 620, y: 60 } },
      { id: 'staging', kind: 'server', label: L('Forgotten server', 'Máy chủ bị bỏ quên'), caption: STAGING_IP, position: { x: 620, y: 220 } },
      { id: 'payments', kind: 'service', label: L('Payment provider', 'Nhà cung cấp thanh toán'), caption: PAYMENTS, position: { x: 320, y: 320 } },
    ],
    links: [
      { id: 'stranger-ct', a: 'stranger', b: 'ct', label: 'HTTPS' },
      { id: 'stranger-dns', a: 'stranger', b: 'dns', label: 'DNS' },
      { id: 'stranger-staging', a: 'stranger', b: 'staging', label: 'HTTPS' },
      { id: 'stranger-payments', a: 'stranger', b: 'payments', label: 'HTTPS' },
    ],
  });

  t.phase(L('Find it', 'Tìm ra nó'));
  t.hop('stranger', 'ct', { duration: 30, title: { en: `Which certificates exist for ${DOMAIN}?`, vi: `Có những chứng chỉ nào cho ${DOMAIN}?` }, detail: L('Browsers only trust certificates that were written to public logs, so every name that ever had one can be looked up by anyone.', 'Trình duyệt chỉ tin chứng chỉ đã được ghi vào log công khai, nên bất kỳ ai cũng tra được mọi tên từng có chứng chỉ.') });
  const names = [...new Set(CERTIFICATES.map((entry) => entry.name))].sort();
  t.hop('ct', 'stranger', {
    duration: 30,
    title: { en: `${names.length} names`, vi: `${names.length} tên` },
    detail: { en: `\`${STAGING}\` is one of them, and its newest certificate was issued three weeks ago.`, vi: `\`${STAGING}\` nằm trong số đó, và chứng chỉ mới nhất của nó được cấp ba tuần trước.` },
    state: [{ id: 'names', nodeId: 'stranger', title: L('Names in the logs', 'Các tên trong log'), columns: [L('name', 'tên'), L('newest certificate', 'chứng chỉ mới nhất')], rows: names.map((name) => [name, CERTIFICATES.filter((entry) => entry.name === name).map((entry) => entry.notBefore).sort().at(-1) ?? '']) }],
  });
  t.hop('stranger', 'dns', { duration: 12, title: same(`A? ${STAGING}`), detail: L('A name is only useful with an address.', 'Có tên thì phải có địa chỉ mới dùng được.') });
  t.hop('dns', 'stranger', {
    duration: 12,
    status: state.dns ? 'delivered' : 'error',
    title: same(state.dns ? STAGING_IP : 'NXDOMAIN'),
    detail: state.dns
      ? L('The record is still published.', 'Bản ghi vẫn còn được công bố.')
      : { en: `The record is gone, but the address did not change and old answers are archived. \`curl --resolve ${STAGING}:443:${STAGING_IP}\` needs no DNS at all.`, vi: `Bản ghi đã bị xoá, nhưng địa chỉ không đổi và các câu trả lời cũ đã được lưu trữ. \`curl --resolve ${STAGING}:443:${STAGING_IP}\` không cần tới DNS.` },
  });

  const request = (path: string, title: LocalizedText, why: LocalizedText, body?: StatePanel) => {
    const status = httpStatus(state, path);
    t.phase(title);
    t.hop('stranger', 'staging', { duration: 18, status: status === null ? 'dropped' : 'delivered', title: same(`GET ${path}`), detail: why });
    if (status === null) {
      t.local('stranger', { wait: 5000, status: 'info', title: L('No answer', 'Không có trả lời'), detail: state.running ? L('The provider firewall drops everything that does not come from the lab network.', 'Tường lửa của nhà cung cấp bỏ mọi thứ không đến từ mạng lab.') : L('Nothing runs at that address any more.', 'Ở địa chỉ đó không còn gì chạy nữa.') });
      return false;
    }
    const leaked = status === 200;
    t.hop('staging', 'stranger', {
      duration: 18,
      status: leaked && path !== '/robots.txt' ? 'error' : 'delivered',
      title: same(statusLine(status)),
      detail: leaked
        ? path === '/robots.txt' ? L('A request to well-behaved crawlers, readable by everybody. It now lists the two paths worth visiting.', 'Lời đề nghị dành cho crawler lịch sự, ai cũng đọc được. Giờ nó liệt kê đúng hai đường dẫn đáng ghé thăm.') : L('Handed over without any login.', 'Được trao ngay mà không cần đăng nhập.')
        : status === 401 ? L('This page now asks for a password.', 'Trang này giờ đã hỏi mật khẩu.') : L('Nothing here.', 'Ở đây không có gì.'),
      ...(leaked && body ? { state: [body] } : {}),
    });
    return leaked;
  };

  request('/robots.txt', L('Look around', 'Nhìn quanh'), L('A common first stop: it often names what the owner would rather keep quiet.', 'Điểm dừng đầu tiên quen thuộc: nó thường nêu tên những thứ chủ nhân muốn giữ kín.'), { id: 'robots', nodeId: 'stranger', title: same('/robots.txt'), rows: ROBOTS_LINES.map((line) => [line]) });
  const debugLeak = request('/debug/env', L('The debug page', 'Trang debug'), L('Debug builds of a framework print the process environment.', 'Bản debug của framework in ra biến môi trường của tiến trình.'), { id: 'env', nodeId: 'stranger', title: same('/debug/env'), rows: ENV_LINES.map((line) => [line]) });
  const exportLeak = request(EXPORT, L('The copied data', 'Dữ liệu được sao chép'), L('Realistic test data is often simply real data.', 'Dữ liệu test giống thật nhiều khi chính là dữ liệu thật.'), {
    id: 'csv',
    nodeId: 'stranger',
    title: same(EXPORT),
    rows: [[L('18,204 customer records from production, March 2025', '18.204 bản ghi khách hàng lấy từ production, tháng 3/2025')]],
  });

  t.phase(L('Use what leaked earlier', 'Dùng thứ đã lộ trước đó'));
  t.hop('stranger', 'payments', { duration: 40, title: same('GET /v1/charges'), detail: L('The debug page has been public for 21 months. Whoever read the key in that time still has it, whatever happens to the server now.', 'Trang debug đã công khai suốt 21 tháng. Ai từng đọc được khoá trong thời gian đó vẫn giữ nó, dù bây giờ máy chủ có ra sao.') });
  t.hop('payments', 'stranger', { duration: 40, status: state.keyValid ? 'error' : 'delivered', title: same(statusLine(state.keyValid ? 200 : 401)), detail: state.keyValid ? L('Staging was given the production key, and the key still works.', 'Staging được cấp đúng khoá của production, và khoá đó vẫn dùng được.') : L('The key was replaced, so the leaked copy is worthless.', 'Khoá đã được thay, nên bản bị lộ không còn giá trị.') });

  const problems: LocalizedText[] = [
    ...(debugLeak ? [L('the debug page is open', 'trang debug vẫn mở')] : []),
    ...(exportLeak ? [L('the customer export can be downloaded', 'file xuất khách hàng vẫn tải được')] : []),
    ...(state.keyValid ? [L('the leaked payment key still works', 'khoá thanh toán bị lộ vẫn dùng được')] : []),
  ];
  const ok = problems.length === 0;
  return t.build(
    {
      ok,
      code: ok ? 'retired' : 'exposed',
      summary: ok
        ? L('The name is still in the logs, and it leads nowhere: no server, no data, no working key.', 'Tên đó vẫn nằm trong log, nhưng không dẫn tới đâu cả: không máy chủ, không dữ liệu, không khoá nào còn dùng được.')
        : { en: `Still exposed: ${problems.map((problem) => problem.en).join('; ')}.`, vi: `Vẫn còn lộ: ${problems.map((problem) => problem.vi).join('; ')}.` },
    },
    { debugLeak, exportLeak, keyValid: state.keyValid, dns: state.dns },
  );
}

// --- Diagnostics, computed from the state before any fix ------------------------------------

function inventory(): string {
  return ['$ column -t -s, inventory.csv', `${'host'.padEnd(26)}${'address'.padEnd(13)}owner`, ...INVENTORY.map((row) => `${row.host.padEnd(26)}${row.address.padEnd(13)}${row.owner}`)].join('\n');
}

function certificateLog(): string {
  return [
    `$ curl -s 'https://crt.sh/?q=${DOMAIN}&output=json' | jq -r '.[] | "\\(.not_before[:10])  \\(.common_name)"' | sort`,
    ...[...CERTIFICATES].sort((a, b) => a.notBefore.localeCompare(b.notBefore) || a.name.localeCompare(b.name)).map((entry) => `${entry.notBefore}  ${entry.name}`),
  ].join('\n');
}

function compare(): string {
  const listed = new Set(INVENTORY.map((row) => row.host));
  const unknown = [...new Set(CERTIFICATES.map((entry) => entry.name))].filter((name) => !listed.has(name));
  return ['$ comm -13 <(cut -d, -f1 inventory.csv | sort) <(sort -u ct-names.txt)', ...unknown, '', `$ dig +short ${STAGING}`, FORGOTTEN.dns ? STAGING_IP : ''].join('\n').trimEnd();
}

function headers(): string {
  const paths = ['/', '/robots.txt', '/debug/env', EXPORT];
  return [`$ for p in ${paths.join(' ')}; do curl -s -o /dev/null -w "%{http_code}  $p\\n" https://${STAGING}$p; done`, ...paths.map((path) => `${httpStatus(FORGOTTEN, path) ?? '000'}  ${path}`)].join('\n');
}

function debugPage(): string {
  const status = httpStatus(FORGOTTEN, '/debug/env');
  return [`$ curl -s https://${STAGING}/debug/env`, ...(status === 200 ? ENV_LINES : [statusLine(status ?? 0)])].join('\n');
}

function keyCheck(): string {
  return ['$ sha256sum <(ssh shop sudo grep PAYMENTS_KEY /srv/shop/.env) <(curl -s https://' + `${STAGING}/debug/env | grep PAYMENTS_KEY) | cut -c1-16 | uniq -c`, `      ${FORGOTTEN.keyValid ? 2 : 1} 5b0e9d41c7a2f836`].join('\n');
}

const FEEDBACK: Record<StagingFix, LocalizedText> = {
  'remove-dns': L(
    'The name no longer resolves, and the server does not care: it still answers on the same address, with the same certificate, to anyone who types the address in. DNS is a phone book, not a lock.',
    'Tên miền không còn phân giải được, nhưng máy chủ chẳng bận tâm: nó vẫn trả lời ở địa chỉ cũ, với chứng chỉ cũ, cho bất kỳ ai gõ thẳng địa chỉ. DNS là danh bạ, không phải ổ khoá.',
  ),
  robots: L(
    'robots.txt asks polite crawlers not to index a path. It stops nobody, it is public, and now it points straight at `/debug/` and `/exports/`.',
    'robots.txt chỉ đề nghị các crawler lịch sự đừng lập chỉ mục một đường dẫn. Nó không chặn ai, nó công khai, và giờ nó chỉ thẳng vào `/debug/` và `/exports/`.',
  ),
  'debug-password': L(
    'One page is closed. The customer export next to it is still public, the secrets the page showed for 21 months still work, and the server is still on nobody\'s list.',
    'Một trang đã đóng. File xuất khách hàng ngay bên cạnh vẫn công khai, những bí mật mà trang đó phơi ra suốt 21 tháng vẫn dùng được, và máy chủ vẫn không nằm trong danh sách của ai.',
  ),
  'lab-only': L(
    'The best of the partial fixes: strangers get no answer any more. But the payment key was readable for 21 months and still opens the production account, and a copy of real customer data still sits on a machine that nobody patches.',
    'Tốt nhất trong các cách sửa nửa vời: người lạ không còn nhận được trả lời. Nhưng khoá thanh toán đã đọc được suốt 21 tháng và vẫn mở được tài khoản production, còn bản sao dữ liệu khách hàng thật vẫn nằm trên một máy không ai vá.',
  ),
  retire: L(
    'The server, its DNS record and the copied data are gone, and every secret it held was replaced, so what leaked earlier no longer opens anything. The daily comparison of certificate logs and inventory will catch the next one.',
    'Máy chủ, bản ghi DNS và dữ liệu sao chép đều đã biến mất, và mọi bí mật nó từng giữ đã được thay, nên những gì đã lộ không còn mở được gì. Việc đối chiếu hằng ngày giữa log chứng chỉ và bảng kiểm kê sẽ bắt được máy bị quên tiếp theo.',
  ),
};

export const forgottenServer: ChallengeDefinition = {
  brief: L(
    `A stranger has e-mailed Paperboat a screenshot with five customer records and asks, politely, whether the company knows. The records are real, as of March 2025. The shop server has been checked and shows no break-in, and the inventory lists only four host names, all patched. You have permission to examine everything under \`${DOMAIN}\`.`,
    `Một người lạ gửi e-mail cho Paperboat kèm ảnh chụp năm bản ghi khách hàng và lịch sự hỏi công ty có biết chuyện này không. Các bản ghi là thật, tính tới tháng 3/2025. Máy chủ cửa hàng đã được kiểm tra và không có dấu vết đột nhập, còn bảng kiểm kê chỉ ghi bốn tên máy, tất cả đều đã vá. Bạn được phép kiểm tra mọi thứ thuộc \`${DOMAIN}\`.`,
  ),
  objective: L('Nothing the stranger found works any more: not the pages, not the data, and not the secrets that have already leaked.', 'Không thứ gì người lạ tìm thấy còn dùng được: không trang nào, không dữ liệu nào, và cả những bí mật đã lộ cũng không.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'inventory', label: L('The inventory', 'Bảng kiểm kê'), command: 'column -t -s, inventory.csv', run: inventory },
    { id: 'ct', label: L('Certificates issued for the domain', 'Chứng chỉ đã cấp cho tên miền'), command: `curl -s 'https://crt.sh/?q=${DOMAIN}&output=json' | jq …`, run: certificateLog },
    { id: 'compare', label: L('Names in the logs but not in the inventory', 'Tên có trong log mà không có trong kiểm kê'), command: 'comm -13 inventory-names.txt ct-names.txt', run: compare },
    { id: 'paths', label: L('Which paths answer on that host', 'Những đường dẫn nào trên máy đó có trả lời'), command: `curl -s -o /dev/null -w '%{http_code}' https://${STAGING}/…`, run: headers },
    { id: 'debug', label: L('What the debug page prints', 'Trang debug in ra gì'), command: `curl -s https://${STAGING}/debug/env`, run: debugPage },
    { id: 'key', label: L('Is that key the same as in production?', 'Khoá đó có trùng với production không?'), command: 'sha256sum … | uniq -c', run: keyCheck },
  ],
  fixes: [
    { id: 'remove-dns', label: { en: `Delete the DNS record of \`${STAGING}\``, vi: `Xoá bản ghi DNS của \`${STAGING}\`` } },
    { id: 'robots', label: L('Add a `robots.txt` that disallows `/debug/` and `/exports/`', 'Thêm `robots.txt` cấm `/debug/` và `/exports/`') },
    { id: 'debug-password', label: L('Put the debug page behind a password', 'Đặt mật khẩu cho trang debug') },
    { id: 'lab-only', label: { en: `Allow only the lab network to reach \`${STAGING_IP}\``, vi: `Chỉ cho mạng lab truy cập \`${STAGING_IP}\`` } },
    { id: 'retire', label: L('Shut the server down, delete its data and DNS record, and rotate every secret it held', 'Tắt máy chủ, xoá dữ liệu và bản ghi DNS, rồi xoay vòng mọi bí mật nó từng giữ'), detail: L('Also compares the certificate logs with the inventory every day.', 'Đồng thời đối chiếu log chứng chỉ với bảng kiểm kê mỗi ngày.') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as StagingFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The inventory is what Paperboat believes it runs. The certificate logs are what it really asked certificates for. Compare the two.', 'Bảng kiểm kê là những gì Paperboat tin là mình đang chạy. Log chứng chỉ là những tên mà họ thật sự đã xin chứng chỉ. Hãy so sánh hai bên.'),
    { en: `The newest certificate for that name is dated 2026-12-03, and today is ${TODAY}. Certificates do not renew themselves on a machine that is switched off.`, vi: `Chứng chỉ mới nhất của tên đó ghi ngày 2026-12-03, còn hôm nay là ${TODAY}. Một máy đã tắt thì chứng chỉ không tự gia hạn.` },
    L('Suppose the server vanished this minute. Which of the things it has already shown to strangers would still work?', 'Giả sử máy chủ biến mất ngay phút này. Trong những thứ nó từng phơi ra cho người lạ, thứ nào vẫn còn dùng được?'),
  ],
  solution: L(
    `\`${STAGING}\` was set up in February 2025 for a release, filled with a copy of production, and forgotten. Nobody listed it, but \`certbot\` went on renewing its certificate, and each renewal wrote the name into the public certificate transparency logs again. There, one query finds every name of a company. Removing the DNS record, hiding paths in \`robots.txt\` or protecting one page each closes a single way in and leaves the rest. Restricting the address stops new visitors, but not the use of what has already leaked: **a secret that was public has to be replaced**, not hidden. So retire the machine completely, delete the copied data, rotate the payment key and the database password, and treat the exposure as the data breach it is, including the people who have to be told. To keep it from happening again, give test systems generated data, secrets of their own and an expiry date, and compare the certificate logs with the inventory every day.`,
    `\`${STAGING}\` được dựng vào tháng 2/2025 cho một đợt phát hành, đổ vào một bản sao của production, rồi bị quên. Không ai ghi nó vào danh sách, nhưng \`certbot\` vẫn đều đặn gia hạn chứng chỉ, và mỗi lần gia hạn lại ghi cái tên đó vào log certificate transparency công khai. Ở đó, chỉ một truy vấn là thấy mọi tên của một công ty. Xoá bản ghi DNS, giấu đường dẫn trong \`robots.txt\` hay đặt mật khẩu cho một trang đều chỉ đóng một lối và để nguyên những lối khác. Giới hạn địa chỉ truy cập chặn được khách mới, nhưng không chặn được việc dùng những gì đã lộ: **bí mật từng công khai thì phải thay**, không phải giấu đi. Vì vậy hãy cho máy đó nghỉ hẳn, xoá dữ liệu sao chép, xoay vòng khoá thanh toán và mật khẩu cơ sở dữ liệu, và xử lý vụ việc đúng như một vụ lộ dữ liệu, kể cả việc thông báo cho những người liên quan. Để chuyện này không lặp lại, hãy cấp cho hệ thống test dữ liệu sinh tự động, bí mật riêng và một ngày hết hạn, rồi đối chiếu log chứng chỉ với bảng kiểm kê mỗi ngày.`,
  ),
};
