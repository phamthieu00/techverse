import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace } from '@techverse/lab-engine';
import { ACCESS_TOKEN_MINUTES, decideConsent, EVIL_APP, refreshAccepted, revokeGrant, tokenAccepted, type Tenant } from './grants';
import { REAL_LOGIN } from './identity';

/**
 * A colleague signs in on the genuine page with a passkey and still gives the
 * mailbox away, because the request that follows is for consent. Three
 * endings: only the password is changed, the grant is revoked, or a policy
 * stops the consent in the first place.
 */

const USER = 'accounts@paperboat.example';
type Ending = 'password' | 'revoked' | 'policy';

const TITLE: Record<Ending, LocalizedText> = {
  password: L('Consent given, password changed', 'Đã đồng ý, rồi đổi mật khẩu'),
  revoked: L('Consent given, grant revoked', 'Đã đồng ý, rồi thu hồi quyền'),
  policy: L('Consent that a policy intercepts', 'Lời đồng ý bị chính sách chặn lại'),
};

const clock = (minute: number): string => `${String(9 + Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

export function consentGrant(ending: Ending): Trace {
  let tenant: Tenant = { grants: [], blockedApps: [], policy: ending === 'policy' ? 'verified-low' : 'anyone' };
  const grantsPanel = (): StatePanel => ({
    id: 'grants',
    nodeId: 'idp',
    title: L('Applications that may act for this account', 'Các ứng dụng được phép thay mặt tài khoản này'),
    rows: tenant.grants.length > 0 ? tenant.grants.map((grant) => ({ label: EVIL_APP.name, value: grant.scopes.join(' '), changed: true })) : [{ label: L('none', 'không có'), value: '-' }],
  });
  const t = traceBuilder({
    id: `hacking-consent-grant-${ending}`,
    title: TITLE[ending],
    nodes: [
      { id: 'colleague', kind: 'client', label: L('Colleague', 'Đồng nghiệp'), caption: USER, position: { x: 0, y: 120 } },
      { id: 'idp', kind: 'service', label: L('Identity provider', 'Nhà cung cấp danh tính'), caption: REAL_LOGIN, position: { x: 290, y: 0 } },
      { id: 'app', kind: 'server', label: { en: `App "${EVIL_APP.name}"`, vi: `Ứng dụng "${EVIL_APP.name}"` }, caption: L('run by the attacker', 'do kẻ tấn công vận hành'), position: { x: 290, y: 240 } },
      { id: 'mail', kind: 'storage', label: L('Mail API', 'Mail API'), caption: 'mail.paperboat.example', position: { x: 590, y: 120 } },
    ],
    links: [
      { id: 'colleague-idp', a: 'colleague', b: 'idp', label: 'HTTPS' },
      { id: 'app-colleague', a: 'app', b: 'colleague', label: L('link', 'link') },
      { id: 'idp-app', a: 'idp', b: 'app', label: 'OAuth' },
      { id: 'app-mail', a: 'app', b: 'mail', label: 'HTTPS' },
    ],
    lanes: ['colleague', 'idp', 'app', 'mail'],
  });

  t.phase(L('Tuesday 09:00', 'Thứ Ba 09:00'));
  t.hop('app', 'colleague', { title: L('"A supplier shared an invoice with you"', '"Một nhà cung cấp chia sẻ hoá đơn với bạn"'), detail: L(`The link leads to \`https://${REAL_LOGIN}\`, the real sign-in page, with the application named in the query. There is no fake page to notice.`, `Link dẫn tới \`https://${REAL_LOGIN}\`, trang đăng nhập thật, kèm tên ứng dụng trong query. Không có trang giả nào để mà nhận ra.`) });
  t.hop('colleague', 'idp', { status: 'success', title: L('Signs in with a passkey', 'Đăng nhập bằng passkey'), detail: L('The address is right, so the passkey works. Phishing-resistant sign-in proves who the person is. It does not judge what they agree to next.', 'Địa chỉ đúng nên passkey hoạt động. Cách đăng nhập chống phishing chứng minh người đó là ai. Nó không xét điều họ sắp đồng ý.') });
  t.hop('idp', 'colleague', {
    title: L('"Invoice Viewer wants to: read and send mail"', '"Invoice Viewer muốn: đọc và gửi thư"'),
    detail: L('This is the actual attack: a question asked by the real provider, about an application it does not vouch for. `offline_access` means: also when you are not there.', 'Đây mới là đòn tấn công: một câu hỏi do chính nhà cung cấp thật đưa ra, về một ứng dụng mà họ không bảo đảm. `offline_access` nghĩa là: cả khi bạn không có mặt.'),
    state: [{ id: 'app', nodeId: 'idp', title: L('What the provider knows about the application', 'Nhà cung cấp biết gì về ứng dụng'), rows: [{ label: L('name', 'tên'), value: EVIL_APP.name }, { label: L('publisher', 'nhà phát hành'), value: L('not verified', 'chưa xác minh') }, { label: L('registered', 'đăng ký ngày'), value: EVIL_APP.registered }, { label: L('asks for', 'xin quyền'), value: EVIL_APP.scopes.join(' ') }] }],
  });
  const decision = decideConsent(tenant.policy, EVIL_APP);
  t.hop('colleague', 'idp', { title: L('Accept', 'Chấp nhận'), detail: L('A familiar button, on a genuine page, on a busy morning.', 'Một cái nút quen thuộc, trên một trang thật, vào một buổi sáng bận rộn.') });

  if (decision !== 'user-may-accept') {
    t.local('idp', { status: 'success', title: L('Not a decision for one user', 'Không phải việc một người dùng quyết định'), detail: L('The policy lets users accept only verified publishers with permissions classified as harmless. Reading mail is not one of them, so the request goes to an administrator.', 'Chính sách chỉ cho người dùng chấp nhận nhà phát hành đã xác minh, với những quyền được xếp loại vô hại. Đọc thư không nằm trong số đó, nên yêu cầu được chuyển cho quản trị viên.'), state: [grantsPanel()] });
    t.hop('idp', 'app', { status: 'dropped', title: same('error=access_denied'), detail: L('No code, no token. The administrator sees an unknown publisher, registered days ago, that wants to send mail, and declines.', 'Không có code, không có token. Quản trị viên thấy một nhà phát hành lạ, mới đăng ký vài ngày, lại muốn gửi thư, nên từ chối.') });
    return t.build({ ok: true, code: 'consent-blocked', summary: L('The colleague fell for the message, and nothing was handed over.', 'Đồng nghiệp đã mắc lừa lá thư, nhưng không có gì bị trao đi.') }, { decision, mailRead: false });
  }

  tenant = { ...tenant, grants: [{ user: USER, appId: EVIL_APP.id, scopes: EVIL_APP.scopes, grantedAt: 'Tue 09:02' }] };
  t.hop('idp', 'app', { status: 'error', title: L('Access token and refresh token', 'Access token và refresh token'), detail: L(`The access token is good for ${ACCESS_TOKEN_MINUTES} minutes. The refresh token fetches a new one, again and again, for as long as the grant exists.`, `Access token dùng được trong ${ACCESS_TOKEN_MINUTES} phút. Refresh token lấy cái mới, hết lần này tới lần khác, chừng nào quyền đã cấp còn tồn tại.`), state: [grantsPanel()] });
  t.hop('app', 'mail', { status: 'error', title: same('GET /messages?search=invoice'), detail: L('The application reads the mailbox through the official interface. No session of the user is involved.', 'Ứng dụng đọc hộp thư qua giao diện chính thức. Không dính gì tới phiên đăng nhập của người dùng.') });

  t.phase(L('Something looks odd', 'Có điều gì đó bất thường'));
  // Token issued at 10:20, reaction at 10:30, next refresh when the token runs out.
  const issued = 80;
  const reaction = 90;
  if (ending === 'password') {
    t.hop('colleague', 'idp', { title: L('Password changed, all sessions ended', 'Đổi mật khẩu, kết thúc mọi phiên'), detail: L('The usual first aid. At this provider it ends browser sessions. The list of applications is a different list, and nobody opened it.', 'Cách sơ cứu quen thuộc. Ở nhà cung cấp này nó kết thúc các phiên trình duyệt. Danh sách ứng dụng là một danh sách khác, và không ai mở ra xem.'), state: [grantsPanel()] });
  } else {
    tenant = revokeGrant(tenant, EVIL_APP.id);
    t.hop('colleague', 'idp', { title: { en: `${clock(reaction)} Grant removed`, vi: `${clock(reaction)} Quyền đã bị gỡ` }, detail: L('This time the application itself is removed from the account.', 'Lần này chính ứng dụng bị gỡ khỏi tài khoản.'), state: [grantsPanel()] });
    const stillValid = tokenAccepted(issued, reaction + 5);
    t.hop('app', 'mail', { status: stillValid ? 'error' : 'dropped', title: { en: `${clock(reaction + 5)} One more call: ${stillValid ? '200' : '401'}`, vi: `${clock(reaction + 5)} Thêm một lời gọi: ${stillValid ? '200' : '401'}` }, detail: L(`The access token from ${clock(issued)} is still inside its hour. A mail service that only checks signature and expiry cannot know about the revocation.`, `Access token cấp lúc ${clock(issued)} vẫn còn trong hạn một giờ. Dịch vụ mail chỉ kiểm tra chữ ký và thời hạn thì không thể biết về việc thu hồi.`) });
  }
  const later = issued + ACCESS_TOKEN_MINUTES;
  const refreshed = refreshAccepted(tenant, USER, EVIL_APP.id);
  t.hop('app', 'idp', { title: { en: `${clock(later)} grant_type=refresh_token`, vi: `${clock(later)} grant_type=refresh_token` }, detail: L('The access token has run out, so the application asks for the next one.', 'Access token đã hết hạn, nên ứng dụng xin cái kế tiếp.') });
  t.hop('idp', 'app', refreshed
    ? { status: 'error', title: L('New access token', 'Access token mới'), detail: L('The provider looks up the grant. It is there, so everything is in order.', 'Nhà cung cấp tra quyền đã cấp. Nó vẫn còn đó, nên mọi thứ đều hợp lệ.') }
    : { status: 'success', title: same('error=invalid_grant'), detail: L('There is no grant behind this token any more. The application has to ask a person again.', 'Không còn quyền nào đứng sau token này nữa. Ứng dụng phải hỏi lại một con người.') });
  if (refreshed) t.hop('app', 'mail', { status: 'error', title: same('GET /messages → 200'), detail: L('The mailbox is still being read, long after the password was changed.', 'Hộp thư vẫn đang bị đọc, rất lâu sau khi mật khẩu đã đổi.') });
  return t.build(
    refreshed
      ? { ok: false, code: 'still-reading', summary: L('The password was never part of this access, so changing it ended nothing.', 'Mật khẩu chưa bao giờ là một phần của quyền truy cập này, nên đổi nó chẳng chấm dứt được gì.') }
      : { ok: true, code: 'grant-revoked', summary: L(`Access ends with the grant, at the latest when the last access token expires at ${clock(later)}.`, `Quyền truy cập chấm dứt cùng với quyền đã cấp, muộn nhất là khi access token cuối cùng hết hạn lúc ${clock(later)}.`) },
    { decision, mailRead: true, refreshed },
  );
}
