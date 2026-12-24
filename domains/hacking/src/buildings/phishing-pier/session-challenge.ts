import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import {
  applyFix,
  compromisedAccount,
  FAKE_LOGIN,
  inspectAccount,
  INTRUDER_IP,
  INTRUDER_NEXT_IP,
  OFFICE_IP,
  PROXY_IP,
  REAL_LOGIN,
  RP_ID,
  type Account,
  type SessionFix,
} from './identity';

/**
 * Challenge: a page in the middle relayed a password and a one-time code in
 * real time and kept the session cookie. The password was changed the same
 * day, and the mailbox is still being read. Three things have to end: the
 * stolen session, what the intruder added to the account, and the kind of
 * sign-in that made it possible.
 */

const USER = 'accounts@paperboat.example';

function accountPanel(account: Account): StatePanel {
  return {
    id: 'account',
    nodeId: 'idp',
    title: L('State of the account', 'Trạng thái tài khoản'),
    rows: [
      { label: L('password changed', 'đổi mật khẩu lúc'), value: account.passwordChangedAt },
      { label: L('sessions', 'phiên đăng nhập'), value: account.sessions.map((session) => `${session.id} (${session.createdFrom})`).join(', ') || L('none', 'không có') },
      { label: L('second factors', 'yếu tố thứ hai'), value: account.methods.map((method) => method.id).join(', ') },
      { label: L('sign-in policy', 'chính sách đăng nhập'), value: account.accepts === 'phishing-resistant' ? L('passkeys only', 'chỉ passkey') : L('password and any second factor', 'mật khẩu và yếu tố thứ hai bất kỳ') },
      { label: L('inbox rules', 'quy tắc hộp thư'), value: account.rules.map((rule) => rule.action).join(', ') || L('none', 'không có') },
    ],
  };
}

function run(fix?: string): Trace {
  const account = applyFix(fix);
  const findings = inspectAccount(account);
  const t = traceBuilder({
    id: fix ? `hacking-stolen-session-${fix}` : 'hacking-stolen-session',
    title: L('A mailbox after the password change', 'Một hộp thư sau khi đổi mật khẩu'),
    nodes: [
      { id: 'colleague', kind: 'client', label: L('Colleague', 'Đồng nghiệp'), caption: OFFICE_IP, position: { x: 0, y: 0 } },
      { id: 'proxy', kind: 'server', label: L('Page in the middle', 'Trang đứng giữa'), caption: FAKE_LOGIN, position: { x: 240, y: 130 } },
      { id: 'idp', kind: 'service', label: L('Identity provider', 'Nhà cung cấp danh tính'), caption: REAL_LOGIN, position: { x: 480, y: 0 } },
      { id: 'mailbox', kind: 'storage', label: L('Mailbox', 'Hộp thư'), caption: USER, position: { x: 720, y: 130 } },
      { id: 'intruder', kind: 'user', label: L('Intruder', 'Kẻ xâm nhập'), caption: findings.intruderIp ?? INTRUDER_IP, position: { x: 480, y: 270 } },
    ],
    links: [
      { id: 'colleague-proxy', a: 'colleague', b: 'proxy', label: 'HTTPS' },
      { id: 'colleague-idp', a: 'colleague', b: 'idp', label: 'HTTPS' },
      { id: 'proxy-idp', a: 'proxy', b: 'idp', label: 'HTTPS' },
      { id: 'proxy-intruder', a: 'proxy', b: 'intruder', label: 'cookie' },
      { id: 'intruder-mailbox', a: 'intruder', b: 'mailbox', label: 'HTTPS' },
      { id: 'idp-mailbox', a: 'idp', b: 'mailbox', label: L('trusts', 'tin cậy'), logical: true },
    ],
    lanes: ['colleague', 'proxy', 'idp', 'mailbox', 'intruder'],
  });

  if (!fix) {
    t.phase(L('Tuesday 09:12', 'Thứ Ba 09:12'));
    t.hop('colleague', 'proxy', { title: L('Password and code typed into the page', 'Mật khẩu và mã được gõ vào trang'), detail: L(`The page at ${FAKE_LOGIN} looks right because it is the real page, passed along. Only the address differs.`, `Trang ở ${FAKE_LOGIN} trông y như thật vì nó chính là trang thật được chuyển tiếp. Chỉ có địa chỉ là khác.`) });
    t.hop('proxy', 'idp', { title: L('Same password, same code, seconds later', 'Vẫn mật khẩu đó, vẫn mã đó, sau vài giây'), detail: L('A one-time code is valid for whoever presents it first. It says nothing about which page asked for it.', 'Mã dùng một lần có giá trị với bất kỳ ai đưa ra trước. Nó không hề nói trang nào đã hỏi mã.') });
    t.hop('idp', 'proxy', { title: same('Set-Cookie: session=s-9f2e'), detail: L('To the identity provider this is one successful sign-in with MFA. The cookie goes to the page in the middle.', 'Với nhà cung cấp danh tính, đây là một lần đăng nhập thành công có MFA. Cookie được trao cho trang đứng giữa.') });
    t.hop('proxy', 'intruder', { title: same('session=s-9f2e'), detail: L('Whoever holds the cookie is signed in. No password or code is needed again.', 'Ai cầm cookie thì người đó đang đăng nhập. Không cần mật khẩu hay mã nữa.') });
    t.phase(L('Tuesday 16:40', 'Thứ Ba 16:40'));
    t.local('idp', { title: L('The password is changed', 'Mật khẩu được đổi'), detail: L('This provider keeps existing sessions alive when a password changes. Many do, or leave it as an option.', 'Nhà cung cấp này giữ nguyên các phiên đang có khi mật khẩu đổi. Nhiều nơi cũng vậy, hoặc để nó thành một tuỳ chọn.'), state: [accountPanel(account)] });
  } else {
    t.phase(L('The fix is applied', 'Áp dụng cách xử lý'));
    t.local('idp', { title: L('Account changed', 'Tài khoản đã thay đổi'), detail: L('This is what the identity provider and the mailbox hold from now on.', 'Từ giờ nhà cung cấp danh tính và hộp thư lưu giữ những điều này.'), state: [accountPanel(account)] });
  }

  t.phase(L('The stolen cookie', 'Cookie bị đánh cắp'));
  if (fix === 'block-ip') {
    t.hop('intruder', 'mailbox', { status: 'dropped', title: same('GET /inbox → 403'), detail: L(`${INTRUDER_IP} is blocked.`, `${INTRUDER_IP} bị chặn.`) });
  }
  if (findings.intruderReads) {
    t.hop('intruder', 'mailbox', { title: same('GET /inbox · Cookie: session=s-9f2e'), detail: L(`The request comes from ${findings.intruderIp}.`, `Request đến từ ${findings.intruderIp}.`) });
    t.local('mailbox', { status: 'error', title: same('200 OK'), detail: L('The session still exists, so the mailbox opens. It never asks how old the password is.', 'Phiên vẫn tồn tại nên hộp thư mở ra. Nó không bao giờ hỏi mật khẩu đã đổi khi nào.') });
  } else {
    t.hop('intruder', 'mailbox', { status: 'dropped', title: same('GET /inbox → 401'), detail: L('The session is gone. The cookie is now a meaningless string.', 'Phiên không còn nữa. Cookie giờ chỉ là một chuỗi vô nghĩa.') });
  }

  t.phase(L('What was left in the account', 'Những gì bị cài lại trong tài khoản'));
  t.local('mailbox', findings.forwards
    ? { status: 'error', title: L('A new invoice mail is forwarded outside', 'Thư hoá đơn mới bị chuyển ra ngoài'), detail: L('The inbox rule needs no session at all. It keeps working for as long as it exists.', 'Quy tắc hộp thư không cần phiên đăng nhập nào. Còn tồn tại thì nó còn chạy.') }
    : { status: 'success', title: L('Mail stays in the mailbox', 'Thư nằm yên trong hộp thư'), detail: L('The forwarding rule has been deleted.', 'Quy tắc chuyển tiếp đã bị xoá.') });

  t.phase(L('The same trick next month', 'Vẫn chiêu đó, một tháng sau'));
  t.hop('colleague', 'proxy', { title: same(`https://${FAKE_LOGIN}`), detail: L('Sooner or later someone clicks. The question is what the page can take from them.', 'Sớm muộn gì cũng có người bấm vào. Vấn đề là trang đó lấy được gì từ họ.') });
  if (findings.phishedAgain) {
    t.hop('proxy', 'idp', { status: 'error', title: L('Password and code relayed again', 'Mật khẩu và mã lại bị chuyển tiếp'), detail: L('A code from an app or a text message can be typed into any page, so it can be relayed by any page.', 'Mã từ ứng dụng hay từ tin nhắn đều gõ được vào bất kỳ trang nào, nên trang nào cũng chuyển tiếp được.') });
  } else {
    t.local('colleague', { status: 'success', title: L('The browser offers no passkey', 'Trình duyệt không đưa ra passkey nào'), detail: L(`The passkey belongs to ${RP_ID}. On ${FAKE_LOGIN} there is nothing to offer, however convincing the page looks.`, `Passkey thuộc về ${RP_ID}. Ở ${FAKE_LOGIN} chẳng có gì để đưa ra, dù trang trông thuyết phục đến đâu.`) });
  }

  t.phase(L('Ordinary work', 'Công việc bình thường'));
  t.hop('colleague', 'idp', {
    status: findings.colleagueWorks ? 'success' : 'dropped',
    title: same(`https://${REAL_LOGIN}`),
    detail: findings.colleagueWorks ? L('The colleague signs in at the real page.', 'Đồng nghiệp đăng nhập ở trang thật.') : L('The colleague cannot sign in.', 'Đồng nghiệp không đăng nhập được.'),
  });

  const ok = !findings.intruderReads && !findings.forwards && !findings.phishedAgain && findings.colleagueWorks;
  const mark = (bad: boolean) => (bad ? '✗' : '✓');
  return t.build(
    {
      ok,
      code: ok ? 'evicted' : 'still-exposed',
      summary: {
        en: `Stolen session ended ${mark(findings.intruderReads)} · nothing left behind ${mark(findings.forwards)} · same trick fails next time ${mark(findings.phishedAgain)} · colleague can work ${mark(!findings.colleagueWorks)}`,
        vi: `Phiên bị đánh cắp đã chấm dứt ${mark(findings.intruderReads)} · không còn gì bị cài lại ${mark(findings.forwards)} · lần sau chiêu đó thất bại ${mark(findings.phishedAgain)} · đồng nghiệp làm việc được ${mark(!findings.colleagueWorks)}`,
      },
    },
    { intruderReads: findings.intruderReads, forwards: findings.forwards, phishedAgain: findings.phishedAgain, colleagueWorks: findings.colleagueWorks },
  );
}

// --- Diagnostics, computed from the account as it stands -----------------------

const now = compromisedAccount();
const table = (rows: string[][]): string[] => {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0))).join('  '));
};

function signIns(): string {
  return table([
    ['TIME', 'ADDRESS', 'FACTOR', 'RESULT', 'SESSION'],
    ...now.sessions.map((session) => [session.createdAt, session.createdFrom, 'password + totp', 'success', session.id]).reverse(),
  ]).join('\n');
}

function sessions(): string {
  const lastSeen: Record<string, string> = { 's-51c0': `Wed 09:05 from ${OFFICE_IP}`, 's-9f2e': `Wed 09:11 from ${INTRUDER_IP}` };
  return [`password changed: ${now.passwordChangedAt}`, 'end sessions on password change: no', '', ...table([['SESSION', 'CREATED', 'CREATED FROM', 'LAST SEEN'], ...now.sessions.map((session) => [session.id, session.createdAt, session.createdFrom, lastSeen[session.id] ?? '-'])])].join('\n');
}

function methods(): string {
  return table([['METHOD', 'TYPE', 'ADDED', 'ADDED FROM'], ...now.methods.map((method) => [method.id, method.kind, method.addedAt, method.addedFrom])]).join('\n');
}

function rules(): string {
  return now.rules.flatMap((rule) => [`name:    "${rule.name}"`, `if:      ${rule.match}`, `then:    ${rule.action}`, `created: ${rule.createdAt} from ${rule.createdFrom}`]).join('\n');
}

function mailboxAudit(): string {
  const stolen = now.sessions.find((session) => session.holder === 'intruder')?.id ?? '-';
  const own = now.sessions.find((session) => session.holder === 'colleague')?.id ?? '-';
  return table([
    ['TIME', 'ADDRESS', 'SESSION', 'ACTION'],
    ['Tue 09:14', INTRUDER_IP, stolen, 'search "invoice"'],
    ['Tue 22:03', INTRUDER_IP, stolen, 'open 31 messages'],
    ['Wed 08:03', OFFICE_IP, own, 'open 4 messages'],
    ['Wed 09:11', INTRUDER_IP, stolen, 'open 6 messages'],
  ]).join('\n');
}

function visitedPage(): string {
  return [
    `Tue 09:11  https://${FAKE_LOGIN}/signin`,
    `           resolves to    ${PROXY_IP}`,
    `           certificate    CN=${FAKE_LOGIN}, issued by a public CA, valid`,
    `           expected page  https://${REAL_LOGIN}/signin`,
  ].join('\n');
}

const FEEDBACK: Record<SessionFix, LocalizedText> = {
  'longer-password': L(
    'The password was never the problem after 09:12. The intruder holds a session, and this provider keeps sessions alive through a password change, so a longer password changes nothing for them. The page in the middle would also take a password of any length.',
    'Từ sau 09:12, mật khẩu không còn là vấn đề. Kẻ xâm nhập đang giữ một phiên, và nhà cung cấp này giữ phiên sống qua việc đổi mật khẩu, nên mật khẩu dài hơn chẳng ảnh hưởng gì tới chúng. Trang đứng giữa cũng lấy được mật khẩu dài bao nhiêu tuỳ ý.',
  ),
  'sms-codes': L(
    'The intruder\'s authenticator is gone, which is good, but the stolen session and the forwarding rule are untouched. And a code from a text message is typed into a page exactly like a code from an app, so the same page relays it just as well.',
    'Ứng dụng xác thực của kẻ xâm nhập đã bị gỡ, điều đó tốt, nhưng phiên bị đánh cắp và quy tắc chuyển tiếp vẫn còn nguyên. Hơn nữa, mã trong tin nhắn cũng được gõ vào trang y như mã từ ứng dụng, nên trang đó chuyển tiếp vẫn dễ dàng như cũ.',
  ),
  'block-ip': L(
    `The next request simply comes from ${INTRUDER_NEXT_IP}, with the same cookie. An address is easy to change; the session is what has to end.`,
    `Request kế tiếp chỉ việc đến từ ${INTRUDER_NEXT_IP}, với cùng cookie đó. Địa chỉ thì dễ đổi; thứ phải chấm dứt là phiên đăng nhập.`,
  ),
  'passkey-only': L(
    'The right idea for next month: a passkey cannot be relayed. But the policy applies to new sign-ins, and the intruder does not need one. Their session from Tuesday is still open, and the forwarding rule is still running.',
    'Ý tưởng đúng cho tháng sau: passkey không thể bị chuyển tiếp. Nhưng chính sách chỉ áp cho những lần đăng nhập mới, mà kẻ xâm nhập đâu cần đăng nhập. Phiên từ thứ Ba của chúng vẫn mở, và quy tắc chuyển tiếp vẫn chạy.',
  ),
  'revoke-only': L(
    'The stolen cookie is dead now, which is the most urgent step. But invoice mail is still being forwarded outside by the rule from Tuesday 09:25, an unknown authenticator is still registered, and the same page would work again tomorrow.',
    'Cookie bị đánh cắp giờ đã vô hiệu, và đó là bước gấp nhất. Nhưng thư hoá đơn vẫn bị chuyển ra ngoài bởi quy tắc tạo lúc 09:25 thứ Ba, một ứng dụng xác thực lạ vẫn còn đăng ký, và ngày mai trang kia vẫn dùng lại được.',
  ),
  'full-cleanup': L(
    'All three ways are closed. Ending every session kills the stolen cookie, removing the rule and the second authenticator takes away what was left behind, and with passkeys as the only accepted factor the page in the middle has nothing to relay.',
    'Cả ba lối đều đã đóng. Kết thúc mọi phiên làm cookie bị đánh cắp vô hiệu, gỡ quy tắc và ứng dụng xác thực thứ hai lấy đi những gì bị cài lại, và khi passkey là yếu tố duy nhất được chấp nhận thì trang đứng giữa chẳng còn gì để chuyển tiếp.',
  ),
};

export const stolenSession: ChallengeDefinition = {
  brief: L(
    `On Tuesday morning a colleague in accounting opened a “shared document”, signed in with password and authenticator code, and thought nothing of it. In the afternoon customers reported odd questions about invoices, and the password of \`${USER}\` was changed at once. It is Wednesday 09:15, and the audit log says somebody is still reading the mailbox.`,
    `Sáng thứ Ba, một đồng nghiệp ở phòng kế toán mở một “tài liệu được chia sẻ”, đăng nhập bằng mật khẩu và mã từ ứng dụng xác thực, và không nghĩ ngợi gì. Buổi chiều, khách hàng báo có những câu hỏi lạ về hoá đơn, và mật khẩu của \`${USER}\` được đổi ngay lập tức. Giờ là 09:15 thứ Tư, và audit log cho thấy vẫn có ai đó đang đọc hộp thư.`,
  ),
  objective: L(
    'The intruder is out, nothing they set up keeps working, the same trick fails next time, and the colleague can still sign in.',
    'Kẻ xâm nhập bị loại ra, không thứ gì chúng cài lại còn chạy, lần sau chiêu đó thất bại, và đồng nghiệp vẫn đăng nhập được.',
  ),
  symptom: () => run(),
  diagnostics: [
    { id: 'signins', label: L('Successful sign-ins since Tuesday', 'Các lần đăng nhập thành công từ thứ Ba'), command: `idp signins --user ${USER} --since tue`, run: signIns },
    { id: 'sessions', label: L('Open sessions', 'Các phiên đang mở'), command: `idp sessions --user ${USER}`, run: sessions },
    { id: 'audit', label: L('Who opened the mailbox', 'Ai đã mở hộp thư'), command: `mail audit ${USER} --since tue`, run: mailboxAudit },
    { id: 'methods', label: L('Registered second factors', 'Các yếu tố thứ hai đã đăng ký'), command: `idp methods --user ${USER}`, run: methods },
    { id: 'rules', label: L('Inbox rules', 'Quy tắc hộp thư'), command: `mail rules ${USER}`, run: rules },
    { id: 'page', label: L('The page the colleague signed in to', 'Trang mà đồng nghiệp đã đăng nhập'), command: 'browser-history --match signin --resolve', run: visitedPage },
  ],
  fixes: [
    { id: 'longer-password', label: L('Change the password again, to 20 characters, and every month from now on', 'Đổi mật khẩu lần nữa, dài 20 ký tự, và từ nay đổi hằng tháng') },
    { id: 'sms-codes', label: L('Replace the authenticator apps with codes sent by text message', 'Thay ứng dụng xác thực bằng mã gửi qua tin nhắn') },
    { id: 'block-ip', label: L(`Block \`${INTRUDER_IP}\` at the mail service`, `Chặn \`${INTRUDER_IP}\` ở dịch vụ mail`) },
    { id: 'passkey-only', label: L('Give the colleague a passkey and accept nothing else for new sign-ins', 'Cấp passkey cho đồng nghiệp và không nhận cách nào khác cho lần đăng nhập mới') },
    { id: 'revoke-only', label: L('End all sessions and revoke all refresh tokens of the account', 'Kết thúc mọi phiên và thu hồi mọi refresh token của tài khoản') },
    { id: 'full-cleanup', label: L('End all sessions, delete the inbox rule and the unknown authenticator, and accept only passkeys', 'Kết thúc mọi phiên, xoá quy tắc hộp thư và ứng dụng xác thực lạ, và chỉ chấp nhận passkey') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as SessionFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the time of the password change with the creation time of each open session.', 'So sánh thời điểm đổi mật khẩu với thời điểm tạo của từng phiên đang mở.'),
    L('List everything in the account that was added from an address you do not recognise.', 'Liệt kê mọi thứ trong tài khoản được thêm từ một địa chỉ bạn không nhận ra.'),
    L('Ask of each second factor: could the colleague type or read it out to the wrong page?', 'Với mỗi loại yếu tố thứ hai, hãy tự hỏi: đồng nghiệp có thể gõ hay đọc nó cho nhầm trang không?'),
  ],
  solution: L(
    `The page at \`${FAKE_LOGIN}\` was an **adversary in the middle**: it passed the real sign-in page through, relayed the password and the code within seconds, and kept the session cookie. From then on the intruder was signed in, and neither the password nor MFA was asked for again. Recovery has an order: end the sessions and refresh tokens first, because that stops the reading; then go through everything the account can hold (inbox rules, second factors, app passwords, connected apps, delegates) and remove what was added since the theft; then warn the customers whose invoices were read. To stop a repeat, use a factor that is bound to the real address. A passkey is created for \`${RP_ID}\`, and the browser will not use it anywhere else. Keep no weaker fallback, or the page will simply ask for that one.`,
    `Trang ở \`${FAKE_LOGIN}\` là một **kẻ đứng giữa** (adversary in the middle): nó chuyển nguyên trang đăng nhập thật cho người dùng, chuyển tiếp mật khẩu và mã trong vài giây, rồi giữ lại session cookie. Từ lúc đó kẻ xâm nhập đã ở trạng thái đăng nhập, và không ai hỏi lại mật khẩu hay MFA. Việc khôi phục có thứ tự: trước tiên kết thúc các phiên và refresh token, vì chỉ điều đó mới chặn được việc đọc thư; sau đó rà mọi thứ mà tài khoản có thể chứa (quy tắc hộp thư, yếu tố thứ hai, app password, ứng dụng liên kết, người được uỷ quyền) và gỡ những gì được thêm từ lúc bị đánh cắp; rồi báo cho những khách hàng có hoá đơn đã bị đọc. Để không lặp lại, hãy dùng yếu tố gắn với địa chỉ thật. Passkey được tạo cho \`${RP_ID}\`, và trình duyệt sẽ không dùng nó ở nơi nào khác. Đừng giữ lại phương án dự phòng yếu hơn, nếu không trang giả sẽ chỉ việc hỏi đúng thứ đó.`,
  ),
};
