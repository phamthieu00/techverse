import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { appById, CALENDAR_APP, decideConsent, EVIL_APP, refreshAccepted, revokeGrant, type Tenant } from './grants';
import { OFFICE_IP } from './identity';

/**
 * Challenge: password changed, sessions ended, inbox rules clean, and the
 * mailbox is still read. The access hangs on a consent that three people gave
 * to the same application, and on a policy that lets the next one do it too.
 */

const DOMAIN = 'paperboat.example';
const ACCOUNTS = `accounts@${DOMAIN}`;
const DIRECTOR = `director@${DOMAIN}`;
const ORDERS = `orders@${DOMAIN}`;
const APP_IP = '203.0.113.118';
const APP_NEXT_IP = '203.0.113.205';

export type ConsentFix = 'reset-again' | 'passkeys' | 'block-address' | 'revoke-one' | 'policy-only' | 'block-app';

const compromised = (): Tenant => ({
  policy: 'anyone',
  blockedApps: [],
  grants: [
    { user: DIRECTOR, appId: CALENDAR_APP.id, scopes: CALENDAR_APP.scopes, grantedAt: '2025-02-03 10:20' },
    { user: ACCOUNTS, appId: EVIL_APP.id, scopes: EVIL_APP.scopes, grantedAt: '2026-12-15 09:02' },
    { user: DIRECTOR, appId: EVIL_APP.id, scopes: EVIL_APP.scopes, grantedAt: '2026-12-15 11:47' },
    { user: ORDERS, appId: EVIL_APP.id, scopes: EVIL_APP.scopes, grantedAt: '2026-12-16 08:31' },
  ],
});

export function tenantAfter(fix?: string): Tenant {
  const now = compromised();
  switch (fix) {
    case 'revoke-one':
      return revokeGrant(now, EVIL_APP.id, ACCOUNTS);
    case 'policy-only':
      return { ...now, policy: 'verified-low' };
    case 'block-app':
      return { ...revokeGrant(now, EVIL_APP.id), blockedApps: [EVIL_APP.id], policy: 'verified-low' };
    // A new password, passkeys and a firewall rule leave the grants as they are.
    default:
      return now;
  }
}

export function inspectTenant(tenant: Tenant): { readable: string[]; canSpread: boolean; plannerWorks: boolean } {
  return {
    readable: [ACCOUNTS, DIRECTOR, ORDERS].filter((user) => refreshAccepted(tenant, user, EVIL_APP.id)),
    canSpread: !tenant.blockedApps.includes(EVIL_APP.id) && decideConsent(tenant.policy, EVIL_APP) === 'user-may-accept',
    plannerWorks: refreshAccepted(tenant, DIRECTOR, CALENDAR_APP.id),
  };
}

function grantsPanel(tenant: Tenant): StatePanel {
  return {
    id: 'grants',
    nodeId: 'idp',
    title: L('Grants in the organisation', 'Các quyền đã cấp trong tổ chức'),
    columns: [L('account', 'tài khoản'), L('application', 'ứng dụng'), L('since', 'từ')],
    rows: tenant.grants.map((grant) => [grant.user, appById(grant.appId)?.name ?? grant.appId, grant.grantedAt]),
  };
}

function run(fix?: string): Trace {
  const tenant = tenantAfter(fix);
  const found = inspectTenant(tenant);
  const t = traceBuilder({
    id: fix ? `hacking-mail-still-read-${fix}` : 'hacking-mail-still-read',
    title: L('The mailbox after the clean-up', 'Hộp thư sau khi đã dọn dẹp'),
    nodes: [
      { id: 'staff', kind: 'client', label: L('Paperboat staff', 'Nhân viên Paperboat'), caption: OFFICE_IP, position: { x: 0, y: 0 } },
      { id: 'idp', kind: 'service', label: L('Identity provider', 'Nhà cung cấp danh tính'), position: { x: 300, y: 0 } },
      { id: 'mail', kind: 'storage', label: L('Mail API', 'Mail API'), position: { x: 600, y: 120 } },
      { id: 'unknown', kind: 'server', label: L('Unknown reader', 'Kẻ đọc lạ mặt'), caption: fix === 'block-address' ? APP_NEXT_IP : APP_IP, position: { x: 300, y: 240 } },
    ],
    links: [
      { id: 'staff-idp', a: 'staff', b: 'idp', label: 'HTTPS' },
      { id: 'unknown-idp', a: 'unknown', b: 'idp', label: 'HTTPS' },
      { id: 'unknown-mail', a: 'unknown', b: 'mail', label: 'HTTPS' },
      { id: 'staff-mail', a: 'staff', b: 'mail', label: 'HTTPS' },
      { id: 'idp-mail', a: 'idp', b: 'mail', label: L('trusts', 'tin cậy'), logical: true },
    ],
    lanes: ['staff', 'idp', 'mail', 'unknown'],
  });
  t.phase(fix ? L('The fix is applied', 'Áp dụng cách xử lý') : L('Thursday, after the clean-up', 'Thứ Năm, sau khi dọn dẹp'));
  t.local('idp', { title: fix ? L('New state', 'Trạng thái mới') : L('Password new, sessions ended', 'Mật khẩu mới, các phiên đã kết thúc'), detail: L('No browser session older than this morning exists.', 'Không còn phiên trình duyệt nào cũ hơn sáng nay.'), ...(fix ? { state: [grantsPanel(tenant)] } : {}) });
  t.phase(L('An hour later', 'Một giờ sau'));
  if (fix === 'block-address') t.hop('unknown', 'mail', { status: 'dropped', title: same(`${APP_IP} → 403`), detail: L('The old address is blocked. The program runs somewhere else ten minutes later.', 'Địa chỉ cũ bị chặn. Mười phút sau chương trình chạy ở chỗ khác.') });
  t.hop('unknown', 'idp', { title: L('Asks for a new access token', 'Xin access token mới'), detail: L('No password and no code is sent with this request.', 'Request này không gửi kèm mật khẩu hay mã nào.') });
  if (found.readable.length > 0) {
    t.hop('idp', 'unknown', { status: 'error', title: same('200 OK'), detail: L('The identity provider finds nothing wrong with the request.', 'Nhà cung cấp danh tính không thấy có gì sai với request.') });
    for (const user of found.readable) t.hop('unknown', 'mail', { status: 'error', title: { en: `Reads ${user}`, vi: `Đọc ${user}` }, detail: L('Every open invoice, and the conversation around it.', 'Mọi hoá đơn chưa trả, cùng cuộc trao đổi quanh nó.') });
  } else {
    t.hop('idp', 'unknown', { status: 'success', title: same('400 invalid_grant'), detail: L('Nothing stands behind this request any more.', 'Không còn gì đứng sau request này nữa.') });
  }
  t.phase(L('The next message arrives', 'Lá thư kế tiếp tới'));
  t.hop('staff', 'idp', { status: found.canSpread ? 'error' : 'success', title: L('Another colleague follows the link', 'Thêm một đồng nghiệp bấm vào link'), detail: found.canSpread ? L('One click later the unknown reader has one more mailbox.', 'Chỉ sau một cú bấm, kẻ đọc lạ mặt có thêm một hộp thư.') : L('The provider does not let a single user decide this.', 'Nhà cung cấp không để một người dùng tự quyết định việc này.') });
  t.phase(L('Ordinary work', 'Công việc bình thường'));
  t.hop('staff', 'mail', { status: found.plannerWorks ? 'success' : 'error', title: { en: `${CALENDAR_APP.name} books a room`, vi: `${CALENDAR_APP.name} đặt phòng họp` }, detail: L('The tool the director has used since last year.', 'Công cụ mà giám đốc dùng từ năm ngoái.') });

  const ok = found.readable.length === 0 && !found.canSpread && found.plannerWorks;
  const mark = (good: boolean) => (good ? '✓' : '✗');
  return t.build(
    { ok, code: ok ? 'cut-off' : 'still-reading', summary: { en: `Mailboxes still read: ${found.readable.length} · no new victim possible ${mark(!found.canSpread)} · honest tools work ${mark(found.plannerWorks)}`, vi: `Hộp thư vẫn bị đọc: ${found.readable.length} · không thể có nạn nhân mới ${mark(!found.canSpread)} · công cụ chính đáng vẫn chạy ${mark(found.plannerWorks)}` } },
    { readable: found.readable.length, canSpread: found.canSpread, plannerWorks: found.plannerWorks },
  );
}

// --- Diagnostics, computed from the organisation as it stands -----------------

const now = compromised();
const table = (rows: string[][]): string => {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0))).join('  ')).join('\n');
};

const sessions = () => [table([['SESSION', 'CREATED', 'FROM', 'FACTOR'], ['s-a410', 'Thu 08:04', OFFICE_IP, 'passkey']]), '', 'password changed: Thu 07:50', 'sessions ended:   Thu 07:51 (browser sessions)'].join('\n');
const rules = () => 'inbox rules: 0\nmailbox forwarding: none\ndelegates: none';

function audit(): string {
  const readers = now.grants.filter((grant) => grant.appId === EVIL_APP.id && refreshAccepted(now, grant.user, grant.appId));
  return table([
    ['TIME', 'MAILBOX', 'ADDRESS', 'CLIENT', 'ACTION'],
    ['Thu 08:05', ACCOUNTS, OFFICE_IP, 'browser s-a410', 'open 3 messages'],
    ...readers.map((grant, index) => [`Thu 09:1${index}`, grant.user, APP_IP, `api ${grant.appId}`, 'search "invoice", open 12 messages']),
  ]);
}

function grants(): string {
  return table([['APP', 'NAME', 'ACCOUNT', 'SCOPES', 'GRANTED'], ...now.grants.map((grant) => [grant.appId, appById(grant.appId)?.name ?? '-', grant.user, grant.scopes.join(','), grant.grantedAt])]);
}

function applications(): string {
  return [CALENDAR_APP, EVIL_APP].map((app) => [`${app.id}  ${app.name}`, `  registered  ${app.registered}`, `  publisher   ${app.verifiedPublisher ? 'verified' : 'not verified'}`, `  accounts    ${now.grants.filter((grant) => grant.appId === app.id).length}`].join('\n')).join('\n');
}

const policy = () => [`user consent: ${now.policy}`, ...[CALENDAR_APP, EVIL_APP].map((app) => `  ${app.name}: ${decideConsent(now.policy, app)}`)].join('\n');

const FEEDBACK: Record<ConsentFix, LocalizedText> = {
  'reset-again': L('The same step a second time, with the same result. The unknown reader never signs in as this user, so neither password nor browser sessions play a part. Providers differ here: some do cancel certain application tokens when a password changes. Do not rely on it, look at the list.', 'Vẫn bước cũ làm lần thứ hai, và kết quả vẫn vậy. Kẻ đọc lạ mặt không hề đăng nhập bằng người dùng này, nên mật khẩu hay phiên trình duyệt đều không liên quan. Mỗi nhà cung cấp một khác: có nơi huỷ một số token ứng dụng khi đổi mật khẩu. Đừng dựa vào điều đó, hãy xem danh sách.'),
  passkeys: L('A good idea against fake sign-in pages, but there was none. All three people signed in at the real page, and a passkey would have worked there without complaint.', 'Ý hay để chống trang đăng nhập giả, nhưng ở đây không có trang giả nào. Cả ba người đều đăng nhập ở trang thật, và passkey ở đó sẽ chạy trơn tru.'),
  'block-address': L(`The next requests come from ${APP_NEXT_IP}. The right to read the mail is not tied to an address.`, `Các request tiếp theo đến từ ${APP_NEXT_IP}. Quyền đọc thư không gắn với địa chỉ nào.`),
  'revoke-one': L('For this mailbox the access is over, once the last access token has expired. But two more accounts accepted the same application, and it learns about the same invoices from them. Always search for an application across the whole organisation.', 'Với hộp thư này thì quyền truy cập đã hết, ngay khi access token cuối cùng hết hạn. Nhưng còn hai tài khoản khác đã chấp nhận cùng ứng dụng, và nó vẫn biết về những hoá đơn đó qua họ. Hãy luôn tìm một ứng dụng trên toàn tổ chức.'),
  'policy-only': L('This protects the next colleague. A consent policy is only asked when somebody presses Accept, so the three grants that already exist stay valid.', 'Cách này bảo vệ đồng nghiệp kế tiếp. Chính sách chấp thuận chỉ được hỏi tới khi có người bấm Chấp nhận, nên ba quyền đã cấp vẫn còn hiệu lực.'),
  'block-app': L('The grants are gone from all three accounts, the application is blocked for the whole organisation, and the next one of its kind needs an administrator. Room Planner is untouched. Access tokens already issued can work for up to an hour more.', 'Quyền đã bị gỡ khỏi cả ba tài khoản, ứng dụng bị chặn trên toàn tổ chức, và ứng dụng tương tự kế tiếp sẽ phải qua quản trị viên. Room Planner không bị ảnh hưởng. Access token đã cấp có thể còn dùng được tối đa một giờ.'),
};

export const mailStillRead: ChallengeDefinition = {
  brief: L(
    `On Wednesday two customers of Paperboat received a reply to a real invoice, with new bank details in it. This morning at 07:50 the password of \`${ACCOUNTS}\` was changed, all sessions were ended, and the inbox rules were checked. It is 09:30, and a third customer calls: the reply they got quotes a message that was sent at 08:20.`,
    `Hôm thứ Tư, hai khách hàng của Paperboat nhận được thư trả lời cho một hoá đơn thật, trong đó có số tài khoản mới. Lúc 07:50 sáng nay, mật khẩu của \`${ACCOUNTS}\` đã được đổi, mọi phiên đã kết thúc, và quy tắc hộp thư đã được kiểm tra. Giờ là 09:30, và khách hàng thứ ba gọi tới: thư trả lời họ nhận được có trích một lá thư gửi lúc 08:20.`,
  ),
  objective: L('Nobody outside reads any mailbox of Paperboat, the same request cannot win another colleague, and the tools people really use keep working.', 'Không ai bên ngoài đọc được bất kỳ hộp thư nào của Paperboat, cùng yêu cầu đó không lừa thêm được đồng nghiệp nào, và những công cụ mọi người thật sự dùng vẫn chạy.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'sessions', label: L('Sessions of the account', 'Các phiên của tài khoản'), command: `idp sessions --user ${ACCOUNTS}`, run: sessions },
    { id: 'rules', label: L('Rules, forwarding, delegates', 'Quy tắc, chuyển tiếp, uỷ quyền'), command: `mail settings ${ACCOUNTS}`, run: rules },
    { id: 'audit', label: L('Who opened mail today', 'Hôm nay ai đã mở thư'), command: 'mail audit --since today', run: audit },
    { id: 'grants', label: L('Applications with access', 'Các ứng dụng có quyền truy cập'), command: 'idp grants list --all', run: grants },
    { id: 'applications', label: L('About these applications', 'Thông tin về các ứng dụng này'), command: 'idp apps show', run: applications },
    { id: 'policy', label: L('Who may accept applications', 'Ai được chấp nhận ứng dụng'), command: 'idp policy show consent --simulate', run: policy },
  ],
  fixes: [
    { id: 'reset-again', label: L('Change the password again and end all browser sessions once more', 'Đổi mật khẩu lần nữa và lại kết thúc mọi phiên trình duyệt') },
    { id: 'passkeys', label: L('Require a passkey from everyone at the next sign-in', 'Bắt buộc mọi người dùng passkey từ lần đăng nhập tới') },
    { id: 'block-address', label: L(`Block \`${APP_IP}\` at the mail service`, `Chặn \`${APP_IP}\` ở dịch vụ mail`) },
    { id: 'revoke-one', label: L(`Remove the application \`${EVIL_APP.name}\` from \`${ACCOUNTS}\``, `Gỡ ứng dụng \`${EVIL_APP.name}\` khỏi \`${ACCOUNTS}\``) },
    { id: 'policy-only', label: L('From now on, let users accept only verified publishers with harmless permissions', 'Từ giờ chỉ cho người dùng chấp nhận nhà phát hành đã xác minh với quyền vô hại') },
    { id: 'block-app', label: L(`Block \`${EVIL_APP.name}\`, revoke its grants in all accounts, and restrict who may accept applications`, `Chặn \`${EVIL_APP.name}\`, thu hồi quyền của nó ở mọi tài khoản, và giới hạn ai được chấp nhận ứng dụng`) },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as ConsentFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('In the audit log, compare the CLIENT column of the colleague with that of the other reader.', 'Trong audit log, hãy so cột CLIENT của đồng nghiệp với cột đó của kẻ đọc còn lại.'),
    L('The other reader is not a person with a browser. Who allowed it to be there, and when?', 'Kẻ đọc còn lại không phải là người dùng trình duyệt. Ai đã cho phép nó ở đó, và từ khi nào?'),
    L('Count the accounts, not only the one that was reported. Then ask what stops the fourth.', 'Hãy đếm các tài khoản, đừng chỉ nhìn tài khoản được báo. Rồi hỏi điều gì sẽ chặn tài khoản thứ tư.'),
  ],
  solution: L(
    `This was **consent phishing**. The message led to the genuine sign-in page, and three people allowed the application \`${EVIL_APP.name}\` to read and send mail. From then on it worked with its own refresh token. Neither the password nor MFA nor a browser session has anything to do with that, so the clean-up on Thursday morning ended nothing. Work in this order: block the application for the organisation, revoke its grants in every account, and expect up to an hour until the last access token has expired. Then read the audit log for what was opened, and call the customers concerned. For the future, let users accept only verified publishers with permissions you have classified as harmless, send everything else to an administrator, and raise an alert whenever an application obtains access to mail.`,
    `Đây là **phishing qua lời đồng ý** (consent phishing). Lá thư dẫn tới trang đăng nhập thật, và ba người đã cho phép ứng dụng \`${EVIL_APP.name}\` đọc và gửi thư. Từ đó nó làm việc bằng refresh token của riêng mình. Mật khẩu, MFA hay phiên trình duyệt đều không liên quan, nên việc dọn dẹp sáng thứ Năm chẳng chấm dứt được gì. Hãy làm theo thứ tự: chặn ứng dụng trên toàn tổ chức, thu hồi quyền của nó ở mọi tài khoản, và chờ tối đa một giờ để access token cuối cùng hết hạn. Sau đó đọc audit log xem những gì đã bị mở, và gọi cho các khách hàng liên quan. Về sau, chỉ cho người dùng chấp nhận nhà phát hành đã xác minh với những quyền bạn đã xếp loại vô hại, chuyển mọi thứ khác cho quản trị viên, và phát cảnh báo mỗi khi có ứng dụng được quyền truy cập thư.`,
  ),
};
