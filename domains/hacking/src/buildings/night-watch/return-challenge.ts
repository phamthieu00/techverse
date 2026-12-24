import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import {
  applyFix,
  callApi,
  EXPORT_IP,
  FIRST_VISIT_IP,
  HOOK_TARGET,
  INTRUDER_TOKEN,
  INTRUSION_TEXT,
  LETTERPRESS_IP,
  MARKETING,
  NEWSLETTER_TOKEN,
  NEXT_IP,
  OFFICE_IP,
  probe,
  shopAdmin,
  STOCK_IP,
  STOCK_TOKEN,
  type ReturnFix,
  type ShopAdmin,
} from './shop-admin';

/**
 * Challenge: the stolen password was reset on Friday, and on Sunday the
 * customer list is exported again. During the first visit the intruder made
 * an API token and a webhook. Neither needs a login, and only one of them
 * shows up in the export log.
 */

function accessPanel(admin: ShopAdmin): StatePanel {
  return {
    id: 'access',
    nodeId: 'api',
    title: L('What works without a login', 'Những gì chạy được mà không cần đăng nhập'),
    columns: [L('name', 'tên'), L('owner', 'chủ sở hữu'), L('created', 'tạo lúc'), L('from', 'từ')],
    rows:
      admin.tokens.length + admin.webhooks.length === 0
        ? [[L('nothing left', 'không còn gì'), '', '', '']]
        : [...admin.tokens, ...admin.webhooks].map((entry) => [`${entry.name} (${entry.id})`, entry.owner.split('@')[0] ?? '', entry.created.day, entry.created.from]),
  };
}

function run(fix?: string): Trace {
  const admin = applyFix(fix);
  const result = probe(admin);
  const t = traceBuilder({
    id: fix ? `hacking-back-again-${fix}` : 'hacking-back-again',
    title: L('Sunday night at the admin API', 'Đêm Chủ nhật ở API quản trị'),
    nodes: [
      { id: 'intruder', kind: 'user', label: L('Intruder', 'Kẻ xâm nhập'), caption: result.exportFrom ?? EXPORT_IP, position: { x: 0, y: 0 } },
      { id: 'letterpress', kind: 'service', label: L('Newsletter provider', 'Nhà cung cấp bản tin'), caption: LETTERPRESS_IP, position: { x: 0, y: 130 } },
      { id: 'warehouse', kind: 'server', label: L('Stock sync', 'Đồng bộ kho'), caption: STOCK_IP, position: { x: 0, y: 260 } },
      { id: 'api', kind: 'service', label: L('Admin API', 'API quản trị'), caption: 'shop · 10.10.5.20', position: { x: 300, y: 130 } },
      { id: 'customers', kind: 'database', label: L('Customers', 'Khách hàng'), caption: 'table customers', position: { x: 580, y: 60 } },
      { id: 'outside', kind: 'internet', label: L('Unknown server', 'Máy chủ lạ'), caption: '198.51.100.80', position: { x: 580, y: 220 } },
    ],
    links: [
      { id: 'intruder-api', a: 'intruder', b: 'api', label: 'HTTPS' },
      { id: 'letterpress-api', a: 'letterpress', b: 'api', label: 'HTTPS' },
      { id: 'warehouse-api', a: 'warehouse', b: 'api', label: 'HTTPS' },
      { id: 'api-customers', a: 'api', b: 'customers', label: 'SQL' },
      { id: 'api-outside', a: 'api', b: 'outside', label: 'webhook' },
    ],
  });

  t.phase(fix ? L('The fix is applied', 'Áp dụng cách xử lý') : L('Since Friday', 'Từ thứ Sáu'));
  t.local('api', {
    title: fix ? L('Access after the change', 'Quyền truy cập sau thay đổi') : L('Password reset, sessions ended', 'Đã đặt lại mật khẩu, đã kết thúc các phiên'),
    detail: L(`The password of ${MARKETING} was last reset ${admin.passwordResetAt}. Tokens and webhooks have a life of their own.`, `Mật khẩu của ${MARKETING} được đặt lại lần cuối lúc ${admin.passwordResetAt}. Token và webhook thì có vòng đời riêng.`),
    state: [accessPanel(admin)],
  });

  t.phase(L('The export', 'Lượt xuất dữ liệu'));
  if (admin.blockedIps.includes(EXPORT_IP)) {
    t.hop('intruder', 'api', { status: 'dropped', title: same(`403 for ${EXPORT_IP}`), detail: L('The blocked address gets nothing.', 'Địa chỉ bị chặn không nhận được gì.') });
  }
  if (result.exportFrom) {
    t.hop('intruder', 'api', { title: same(`GET /customers · Bearer ${INTRUDER_TOKEN}…`), detail: L(`From ${result.exportFrom}. No password, no login page, no second factor.`, `Từ ${result.exportFrom}. Không mật khẩu, không trang đăng nhập, không yếu tố thứ hai.`) });
    t.hop('api', 'customers', { status: 'error', title: same('SELECT … FROM customers'), detail: L('The token exists and may read customers, so the API answers.', 'Token tồn tại và được phép đọc khách hàng, nên API trả lời.') });
  } else {
    t.hop('intruder', 'api', { status: 'dropped', title: same('GET /customers → 401'), detail: L('That token no longer exists.', 'Token đó không còn tồn tại.') });
  }

  t.phase(L('A new customer signs up', 'Một khách hàng mới đăng ký'));
  if (result.copied) {
    t.hop('api', 'outside', { status: 'error', title: same(`POST ${HOOK_TARGET}`), detail: L('A webhook sends every new customer to an address nobody at Paperboat knows. It never appears in the export log.', 'Một webhook gửi mọi khách hàng mới tới một địa chỉ mà ở Paperboat không ai biết. Nó không bao giờ xuất hiện trong log xuất dữ liệu.') });
  } else {
    t.local('api', { status: 'success', title: L('The new record stays inside', 'Bản ghi mới nằm yên bên trong'), detail: L('No webhook listens for new customers any more.', 'Không còn webhook nào nghe sự kiện khách hàng mới.') });
  }

  t.phase(L('Ordinary business', 'Công việc thường ngày'));
  const works = (node: 'letterpress' | 'warehouse', good: boolean, title: string, detail: { good: LocalizedText; bad: LocalizedText }) =>
    t.hop(node, 'api', { status: good ? 'success' : 'dropped', title: same(`${title} → ${good ? 200 : 401}`), detail: good ? detail.good : detail.bad });
  works('letterpress', result.newsletter, 'GET /customers?subscribed=true', {
    good: L('The newsletter provider fetches its subscribers.', 'Nhà cung cấp bản tin lấy danh sách người đăng ký.'),
    bad: L('The newsletter provider is locked out. Its token was genuine.', 'Nhà cung cấp bản tin bị khoá ở ngoài. Token của họ là token thật.'),
  });
  works('warehouse', result.stock, 'PUT /stock', {
    good: L('Stock levels are updated.', 'Số lượng tồn kho được cập nhật.'),
    bad: L('The shop now sells things that are not in the warehouse.', 'Giờ cửa hàng bán cả những món không còn trong kho.'),
  });
  t.local('api', result.labels
    ? { status: 'success', title: L('Parcel labels are ordered', 'Nhãn bưu kiện được đặt'), detail: L('The webhook for new orders still runs.', 'Webhook cho đơn hàng mới vẫn chạy.') }
    : { status: 'error', title: L('No parcel labels', 'Không có nhãn bưu kiện'), detail: L('The webhook for new orders is gone, so nothing is shipped.', 'Webhook cho đơn hàng mới đã mất, nên không món nào được gửi đi.') });

  const out = !result.exportFrom && !result.copied;
  const business = result.newsletter && result.stock && result.labels;
  const mark = (good: boolean) => (good ? '✓' : '✗');
  return t.build(
    {
      ok: out && business,
      code: out && business ? 'evicted' : out ? 'business-broken' : 'still-inside',
      summary: {
        en: `Export stopped ${mark(!result.exportFrom)} · nothing copied outside ${mark(!result.copied)} · newsletter, stock and labels work ${mark(business)}`,
        vi: `Đã chặn xuất dữ liệu ${mark(!result.exportFrom)} · không gì bị chép ra ngoài ${mark(!result.copied)} · bản tin, kho và nhãn vẫn chạy ${mark(business)}`,
      },
    },
    { exporting: result.exportFrom !== undefined, copied: result.copied, newsletter: result.newsletter, stock: result.stock, labels: result.labels },
  );
}

// --- Diagnostics, computed from the shop as it stands ----------------------------

const now = shopAdmin();
const table = (rows: string[][]): string => {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0))).join('  ')).join('\n');
};

const logins = () =>
  table([
    ['TIME', 'ACCOUNT', 'ADDRESS', 'RESULT'],
    ['Mon 08:55', MARKETING, OFFICE_IP, 'success'],
    ['Tue 02:08', MARKETING, FIRST_VISIT_IP, 'success'],
    ['Tue 08:51', MARKETING, OFFICE_IP, 'success'],
    [now.passwordResetAt, MARKETING, OFFICE_IP, 'password reset, all sessions ended'],
  ]);

const exportLog = () =>
  table([
    ['TIME', 'ADDRESS', 'REQUEST', 'STATUS', 'AUTHENTICATED BY'],
    ...now.tokens
      .map((token) => [token.lastUsed, token.lastUsedFrom, token.scope === 'customers:read' ? 'GET /customers' : 'PUT /stock', String(callApi(now, token.id, token.scope, token.lastUsedFrom)), `token ${token.id}`])
      .sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? '')),
  ]);

const tokenList = () => table([['ID', 'NAME', 'OWNER', 'SCOPE', 'CREATED', 'CREATED FROM'], ...now.tokens.map((token) => [token.id, token.name, token.owner, token.scope, token.created.day, token.created.from])]);

const webhookList = () => table([['ID', 'NAME', 'EVENT', 'TARGET', 'CREATED', 'CREATED FROM'], ...now.webhooks.map((hook) => [hook.id, hook.name, hook.event, hook.target, hook.created.day, hook.created.from])]);

const changes = () =>
  table([
    ['TIME', 'ADDRESS', 'CHANGE'],
    ...[...now.tokens.map((token) => ({ created: token.created, text: `api token created: ${token.name}`, owner: token.owner })), ...now.webhooks.map((hook) => ({ created: hook.created, text: `webhook created: ${hook.name}`, owner: hook.owner }))]
      .filter((entry) => entry.owner === MARKETING)
      .sort((a, b) => (a.created.at ?? 0) - (b.created.at ?? 0))
      .map((entry) => [entry.created.day, entry.created.from, entry.text]),
  ]);

const FEEDBACK: Record<ReturnFix, LocalizedText> = {
  'reset-again': L(
    'The password has not been used since Friday, and nobody needs it for what happens at night. A token is checked against the token list. It is never asked for a password or a second factor, so a new reset changes nothing here, and neither does MFA. MFA is still worth having, because it makes the next stolen password useless on its own.',
    'Từ thứ Sáu tới giờ không ai dùng mật khẩu này, và chuyện xảy ra ban đêm cũng không cần nó. Token chỉ được đối chiếu với danh sách token. Không ai hỏi nó mật khẩu hay yếu tố thứ hai, nên đặt lại lần nữa không thay đổi gì ở đây, và MFA cũng vậy. MFA vẫn đáng bật, vì nhờ nó mà lần sau chỉ có mật khẩu bị đánh cắp thì chưa đủ để vào.',
  ),
  'block-ip': L(
    `The next export arrives from ${NEXT_IP}. The address was different on Tuesday as well. Blocking buys minutes; the token is what opens the door.`,
    `Lượt xuất kế tiếp đến từ ${NEXT_IP}. Hôm thứ Ba địa chỉ cũng đã khác rồi. Chặn địa chỉ chỉ mua được vài phút; thứ mở cửa là token.`,
  ),
  'revoke-seen': L(
    'The export has stopped, and the log looks clean. But every new customer is still sent to an outside server by a webhook that was created five minutes after the token. You removed what you happened to see. The question is what else was made in the same visit.',
    'Việc xuất dữ liệu đã dừng, và log trông sạch sẽ. Nhưng mọi khách hàng mới vẫn bị gửi tới một máy chủ bên ngoài, qua một webhook được tạo năm phút sau token đó. Bạn mới gỡ thứ mình tình cờ nhìn thấy. Câu hỏi là trong cùng lần ghé thăm ấy, chúng còn tạo ra gì nữa.',
  ),
  'revoke-user': L(
    'This removes too much and too little. The newsletter token is from June 2025 and perfectly genuine, so the provider is locked out, while the webhook, which is not a token, keeps sending customers outside.',
    'Cách này vừa gỡ quá nhiều vừa gỡ quá ít. Token của bản tin có từ tháng 6/2025 và hoàn toàn hợp lệ, nên nhà cung cấp bị khoá ở ngoài, trong khi webhook, vốn không phải token, vẫn tiếp tục gửi khách hàng ra ngoài.',
  ),
  'revoke-all': L(
    'The intruder is out, and so are the newsletter, the stock sync and the parcel labels. If you could not tell what belongs to whom, this would be a defensible emergency brake. Here the creation time and address tell you exactly.',
    'Kẻ xâm nhập bị loại ra, và cả bản tin, đồng bộ kho lẫn nhãn bưu kiện cũng vậy. Nếu không thể phân biệt cái nào của ai thì đây là một cú phanh khẩn cấp chấp nhận được. Nhưng ở đây thời điểm tạo và địa chỉ tạo đã cho bạn biết chính xác.',
  ),
  'revoke-window': L(
    'Both leftovers are gone: the token that exported the list and the webhook that copied new customers. Everything created by the staff before and after the intrusion keeps working.',
    'Cả hai thứ bị để lại đều đã được gỡ: token dùng để xuất danh sách và webhook chép khách hàng mới. Mọi thứ do nhân viên tạo trước và sau cuộc xâm nhập vẫn chạy.',
  ),
};

export const backAgain: ChallengeDefinition = {
  brief: L(
    `Early on Tuesday somebody logged in to the Paperboat admin panel as \`${MARKETING}\` with a stolen password. It was noticed on Friday: the password was reset, every session was ended, and the case was closed. On Sunday at 03:12 the customer list was exported again. There is no login in the log.`,
    `Rạng sáng thứ Ba, ai đó đăng nhập trang quản trị của Paperboat với tài khoản \`${MARKETING}\` bằng một mật khẩu bị đánh cắp. Thứ Sáu mới có người phát hiện: mật khẩu được đặt lại, mọi phiên bị kết thúc, và vụ việc được khép lại. Lúc 03:12 Chủ nhật, danh sách khách hàng lại bị xuất ra. Trong log không có lần đăng nhập nào.`,
  ),
  objective: L(
    'No customer data leaves any more, by any route, and the newsletter, the stock sync and the parcel labels keep working.',
    'Không còn dữ liệu khách hàng nào ra ngoài, bằng bất kỳ lối nào, mà bản tin, đồng bộ kho và nhãn bưu kiện vẫn chạy.',
  ),
  symptom: () => run(),
  diagnostics: [
    { id: 'logins', label: L('Logins of the marketing account', 'Các lần đăng nhập của tài khoản marketing'), command: `shopadmin audit logins --account ${MARKETING}`, run: logins },
    { id: 'export', label: L('API requests on Sunday', 'Các request API hôm Chủ nhật'), command: 'shopadmin audit requests --day sun', run: exportLog },
    { id: 'tokens', label: L('API tokens', 'Các API token'), command: 'shopadmin tokens list', run: tokenList },
    { id: 'webhooks', label: L('Webhooks', 'Các webhook'), command: 'shopadmin webhooks list', run: webhookList },
    { id: 'changes', label: L('What the marketing account has created', 'Những gì tài khoản marketing đã tạo'), command: `shopadmin audit changes --account ${MARKETING}`, run: changes },
  ],
  fixes: [
    { id: 'reset-again', label: L('Reset the password again and switch on MFA for the account', 'Đặt lại mật khẩu lần nữa và bật MFA cho tài khoản') },
    { id: 'block-ip', label: L(`Block \`${EXPORT_IP}\` at the firewall`, `Chặn \`${EXPORT_IP}\` ở tường lửa`) },
    { id: 'revoke-seen', label: L(`Revoke \`${INTRUDER_TOKEN}\`, the token in the export log`, `Thu hồi \`${INTRUDER_TOKEN}\`, token xuất hiện trong log xuất dữ liệu`) },
    { id: 'revoke-user', label: L('Revoke all API tokens of the marketing account', 'Thu hồi mọi API token của tài khoản marketing') },
    { id: 'revoke-all', label: L('Revoke every API token and delete every webhook in the shop', 'Thu hồi mọi API token và xoá mọi webhook của cửa hàng') },
    {
      id: 'revoke-window',
      label: L('Remove every token and webhook the account created during the intrusion', 'Gỡ mọi token và webhook mà tài khoản này tạo trong thời gian bị xâm nhập'),
      detail: L(INTRUSION_TEXT, 'Thứ Ba 02:08 – thứ Sáu 17:05'),
    },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as ReturnFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('There is no login, yet the API answered with 200. Look at how that request was authenticated.', 'Không có lần đăng nhập nào mà API vẫn trả lời 200. Hãy xem request đó được xác thực bằng gì.'),
    L('Compare creation times and addresses with the first visit on Tuesday at 02:08.', 'So sánh thời điểm và địa chỉ tạo với lần ghé thăm đầu tiên lúc 02:08 thứ Ba.'),
    L('An export log shows data that is fetched. Data can also be sent. What in the shop sends data on its own?', 'Log xuất dữ liệu chỉ cho thấy dữ liệu bị lấy đi. Dữ liệu cũng có thể được gửi đi. Trong cửa hàng, thứ gì tự gửi dữ liệu?'),
  ],
  solution: L(
    `Resetting the password closed the door the intruder had come in by. During the first visit they had made two more: the API token \`${INTRUDER_TOKEN}\` and the webhook “Customer copy”. This is called **persistence**, and it rarely looks dramatic. A token with a helpful name does the job. So an incident is not over when the password is changed. Establish the **window**, from the first foreign login to the moment access was cut, list everything the account created or changed in it, and remove all of it, not only what showed up in the log. Afterwards make the next time easier: give tokens an expiry date and the smallest scope that works, require a fresh login with MFA before one is created, and send an alert whenever a token or webhook is made. \`${NEWSLETTER_TOKEN}\` and \`${STOCK_TOKEN}\` stay, because their dates and addresses show that they are yours.`,
    `Đặt lại mật khẩu đã đóng cánh cửa mà kẻ xâm nhập đi vào. Nhưng trong lần ghé thăm đầu tiên, chúng đã mở thêm hai cửa nữa: API token \`${INTRUDER_TOKEN}\` và webhook “Customer copy”. Đó gọi là **cơ chế bám trụ** (persistence), và nó hiếm khi trông đáng sợ. Một token có cái tên nghe hữu ích là đủ. Vì vậy sự cố chưa kết thúc khi mật khẩu đã đổi. Hãy xác định **khoảng thời gian bị xâm nhập**, từ lần đăng nhập lạ đầu tiên tới lúc quyền truy cập bị cắt, liệt kê mọi thứ tài khoản đã tạo hay sửa trong khoảng đó, và gỡ tất cả, không chỉ những gì lộ ra trong log. Sau đó hãy chuẩn bị cho lần sau: đặt hạn dùng và phạm vi nhỏ nhất đủ dùng cho token, yêu cầu đăng nhập lại với MFA trước khi tạo token, và gửi cảnh báo mỗi khi có token hay webhook mới. \`${NEWSLETTER_TOKEN}\` và \`${STOCK_TOKEN}\` được giữ lại, vì ngày tạo và địa chỉ tạo cho thấy chúng là của bạn.`,
  ),
};
