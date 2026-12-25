import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { claim, cookieSentTo, DOMAIN, healthyWorld, HOST_COOKIE, PAGES_IP, PAGES_TARGET, PROMO, releaseTarget, removeRecord, setCookieLine, SHOP, whoAnswers, WIDE_COOKIE, type CookieRule, type World } from './dangling';

/**
 * Challenge: a campaign page that was switched off in September answers again
 * in December, and customers who followed an old link find orders they did not
 * place. Three things keep the incident alive: the record, the cookie that
 * reaches every subdomain, and the sessions that were already collected.
 */

const STRANGER_IP = '203.0.113.71';
const CUSTOMER_IP = '192.0.2.88';

export interface Incident {
  world: World;
  cookie: CookieRule;
  /** Sessions collected so far are still accepted by the shop. */
  sessionsValid: boolean;
  blockedIps: string[];
  certificateRevoked: boolean;
}

export type TakeoverFix = 'revoke-certificate' | 'recreate-site' | 'block-address' | 'delete-record' | 'host-cookie' | 'full-response';

export function incidentAfter(fix?: string): Incident {
  const taken = claim(releaseTarget(healthyWorld(), PAGES_TARGET), PAGES_TARGET, PROMO).world;
  const now: Incident = { world: taken, cookie: WIDE_COOKIE, sessionsValid: true, blockedIps: [], certificateRevoked: false };
  switch (fix) {
    case 'revoke-certificate':
      return { ...now, certificateRevoked: true };
    case 'recreate-site':
      // The label is held by somebody else, so the provider refuses and nothing changes.
      return now;
    case 'block-address':
      return { ...now, blockedIps: [STRANGER_IP] };
    case 'delete-record':
      return { ...now, world: removeRecord(taken, PROMO) };
    case 'host-cookie':
      return { ...now, cookie: HOST_COOKIE, sessionsValid: false };
    case 'full-response':
      return { ...now, world: removeRecord(taken, PROMO), cookie: HOST_COOKIE, sessionsValid: false };
    default:
      return now;
  }
}

export function inspectIncident(incident: Incident): { pageLive: boolean; cookieCollected: boolean; oldSessionsWork: boolean } {
  const pageLive = whoAnswers(incident.world, PROMO) === 'stranger';
  return { pageLive, cookieCollected: pageLive && cookieSentTo(incident.cookie, PROMO), oldSessionsWork: incident.sessionsValid };
}

function run(fix?: string): Trace {
  const incident = incidentAfter(fix);
  const found = inspectIncident(incident);
  const t = traceBuilder({
    id: fix ? `hacking-takeover-${fix}` : 'hacking-takeover',
    title: L('An old link in December', 'Một link cũ vào tháng Mười hai'),
    nodes: [
      { id: 'customer', kind: 'user', label: L('Customer', 'Khách hàng'), caption: CUSTOMER_IP, position: { x: 0, y: 130 } },
      { id: 'dns', kind: 'dns', label: L('DNS zone', 'DNS zone'), caption: DOMAIN, position: { x: 270, y: 0 } },
      { id: 'promo', kind: 'server', label: L('Page behind promo', 'Trang đứng sau promo'), caption: PAGES_IP, position: { x: 270, y: 260 } },
      { id: 'shop', kind: 'service', label: L('Shop', 'Cửa hàng'), caption: SHOP, position: { x: 560, y: 60 } },
      { id: 'stranger', kind: 'user', label: L('Unknown person', 'Kẻ lạ mặt'), caption: STRANGER_IP, position: { x: 560, y: 260 } },
    ],
    links: [
      { id: 'customer-dns', a: 'customer', b: 'dns', label: 'DNS' },
      { id: 'customer-promo', a: 'customer', b: 'promo', label: 'HTTPS' },
      { id: 'customer-shop', a: 'customer', b: 'shop', label: 'HTTPS' },
      { id: 'promo-stranger', a: 'promo', b: 'stranger', label: L('logs', 'log') },
      { id: 'stranger-shop', a: 'stranger', b: 'shop', label: 'HTTPS' },
    ],
    lanes: ['customer', 'dns', 'promo', 'stranger', 'shop'],
  });
  t.phase(L('A customer signs in to the shop', 'Khách hàng đăng nhập cửa hàng'));
  t.hop('shop', 'customer', { title: same(`Set-Cookie: ${incident.cookie.name}`), detail: incident.cookie.domain ? L(`The cookie is set for all of \`${DOMAIN}\`.`, `Cookie được đặt cho toàn bộ \`${DOMAIN}\`.`) : L('Without a `Domain` attribute the cookie goes back to the shop and nowhere else.', 'Không có thuộc tính `Domain`, cookie chỉ quay lại cửa hàng, không đi đâu khác.'), state: [{ id: 'cookie', nodeId: 'customer', title: L('Cookie', 'Cookie'), rows: [[setCookieLine(incident.cookie)]] }] });
  t.phase(L('The newsletter from July', 'Bản tin hồi tháng Bảy'));
  t.hop('customer', 'dns', { title: same(`${PROMO} ?`), detail: L('The link in an old newsletter still names the campaign.', 'Link trong bản tin cũ vẫn mang tên chiến dịch.') });
  if (found.pageLive) {
    t.hop('dns', 'customer', { title: same(`CNAME ${PAGES_TARGET}`), detail: L('The zone answers as it did in July.', 'Zone trả lời y như hồi tháng Bảy.') });
    t.hop('customer', 'promo', { status: 'error', title: same(`GET https://${PROMO}/`), detail: found.cookieCollected ? L('The browser attaches the session of the shop, because the cookie allows it.', 'Trình duyệt gửi kèm phiên của cửa hàng, vì cookie cho phép.') : L('No cookie is attached. The page still wears the name of Paperboat and asks the visitor to sign in.', 'Không có cookie nào đi kèm. Nhưng trang vẫn mang tên Paperboat và mời khách đăng nhập.') });
    if (found.cookieCollected) t.hop('promo', 'stranger', { status: 'error', title: L('Session read from the request', 'Phiên được đọc từ request'), detail: L('Whoever runs a server sees the headers sent to it.', 'Ai vận hành máy chủ thì thấy được header gửi tới nó.') });
  } else {
    t.hop('dns', 'customer', { status: 'success', title: same('NXDOMAIN'), detail: L('The name no longer exists. The site of the stranger does, but no name of Paperboat leads there.', 'Cái tên không còn tồn tại. Site của người lạ thì còn, nhưng không tên nào của Paperboat dẫn tới đó.') });
  }
  t.phase(L('Sessions collected last week', 'Các phiên thu được tuần trước'));
  if (incident.blockedIps.includes(STRANGER_IP)) t.hop('stranger', 'shop', { status: 'dropped', title: same('403'), detail: L(`${STRANGER_IP} is blocked, so the next request comes from another connection.`, `${STRANGER_IP} bị chặn, nên request kế tiếp đến từ một kết nối khác.`) });
  t.hop('stranger', 'shop', found.oldSessionsWork ? { status: 'error', title: same('POST /orders → 201'), detail: L('To the shop this is the customer: the session is valid.', 'Với cửa hàng thì đây chính là khách hàng: phiên hợp lệ.') } : { status: 'dropped', title: same('POST /orders → 401'), detail: L('All sessions were ended, so the collected ones are worthless.', 'Mọi phiên đã bị kết thúc, nên những phiên thu được chẳng còn giá trị.') });

  const ok = !found.pageLive && !found.cookieCollected && !found.oldSessionsWork;
  const mark = (bad: boolean) => (bad ? '✗' : '✓');
  return t.build(
    { ok, code: ok ? 'contained' : 'still-open', summary: { en: `Strange page unreachable ${mark(found.pageLive)} · cookies stay with the shop ${mark(found.cookieCollected)} · collected sessions ended ${mark(found.oldSessionsWork)}`, vi: `Trang lạ không còn tới được ${mark(found.pageLive)} · cookie ở lại với cửa hàng ${mark(found.cookieCollected)} · các phiên bị lấy đã chấm dứt ${mark(found.oldSessionsWork)}` } },
    { ...found },
  );
}

// --- Diagnostics, computed from the incident as it stands ---------------------

const now = incidentAfter();

function dig(): string {
  const record = now.world.records.find((entry) => entry.name === PROMO);
  if (!record) return `${PROMO}: NXDOMAIN`;
  return [`${PROMO}.\t${record.ttlHours * 3600}\tIN\t${record.type}\t${record.target}.`, `${record.target}.\t60\tIN\tA\t${PAGES_IP}`].join('\n');
}

function resources(): string {
  const mine = Object.entries(now.world.holders).filter(([, holder]) => holder === 'paperboat').map(([target]) => target);
  return ['ACCOUNT paperboat', `SITES   ${mine.length}`, ...mine, '', 'AUDIT', '2026-09-03 10:12  web-team  site paperboat-promo deleted'].join('\n');
}

function certificates(): string {
  const issuedToOwner = [['2026-06-02', 'Campaign start'], ['2026-08-01', 'renewal']];
  const later = whoAnswers(now.world, PROMO) === 'stranger' ? [['2026-12-14', 'requested by: not recorded in the log']] : [];
  return ['LOGGED      NAME                    NOTE', ...[...issuedToOwner, ...later].map(([date, note]) => `${date}  ${PROMO}  ${note}`)].join('\n');
}

function headers(): string {
  return [`$ curl -sI https://${SHOP}/login`, 'HTTP/2 200', setCookieLine(now.cookie).replace('Set-Cookie', 'set-cookie')].join('\n');
}

function shopSessions(): string {
  const collected = inspectIncident(now).cookieCollected;
  return ['TIME              SESSION  ADDRESS        ACTION', `2026-12-19 18:40  s-7c1d   ${CUSTOMER_IP}     login ok`, `2026-12-19 18:52  s-7c1d   ${CUSTOMER_IP}     view /orders`, ...(collected ? [`2026-12-20 03:07  s-7c1d   ${STRANGER_IP}   change delivery address`, `2026-12-20 03:08  s-7c1d   ${STRANGER_IP}   place order`] : [])].join('\n');
}

const FEEDBACK: Record<TakeoverFix, LocalizedText> = {
  'revoke-certificate': L('A revoked certificate is a nuisance to the stranger, not an obstacle: many browsers check revocation only in part, and a new certificate for the same name takes a minute, because the name still leads to their server. The proof of control has to stop working, and that proof is your DNS record.', 'Thu hồi chứng chỉ chỉ gây phiền cho kẻ lạ chứ không cản được: nhiều trình duyệt chỉ kiểm tra thu hồi một phần, và xin chứng chỉ mới cho cùng tên chỉ mất một phút, vì cái tên vẫn dẫn tới máy chủ của chúng. Thứ phải hết hiệu lực là bằng chứng kiểm soát, và bằng chứng đó chính là bản ghi DNS của bạn.'),
  'recreate-site': L('The provider answers that the name is already taken. That is the whole problem in one sentence. An abuse report is worth sending, but the record is yours, and you can change it now.', 'Nhà cung cấp trả lời rằng tên này đã có người dùng. Đó là toàn bộ vấn đề gói trong một câu. Gửi báo cáo lạm dụng là việc nên làm, nhưng bản ghi là của bạn, và bạn sửa được ngay bây giờ.'),
  'block-address': L('Visitors of the strange page never pass through your firewall, so nothing changes for them. And the stolen sessions are simply used from another address.', 'Khách vào trang lạ không hề đi qua tường lửa của bạn, nên với họ chẳng có gì thay đổi. Còn các phiên bị lấy thì chỉ việc dùng từ một địa chỉ khác.'),
  'delete-record': L('The most urgent step, and new visitors are safe once caches expire. But the sessions collected since the middle of December are still valid, and orders are still being placed with them. The cookie would also reach the next forgotten subdomain.', 'Đây là bước gấp nhất, và khách mới an toàn ngay khi cache hết hạn. Nhưng các phiên bị lấy từ giữa tháng Mười hai vẫn hợp lệ, và đơn hàng vẫn đang được đặt bằng chúng. Cookie cũng sẽ lại đi tới subdomain bị bỏ quên kế tiếp.'),
  'host-cookie': L('The cookies are safe now and the old sessions are dead. But the page is still there, under your name and with a valid certificate, and it can simply ask visitors for their password.', 'Cookie giờ đã an toàn và các phiên cũ đã chết. Nhưng trang đó vẫn nằm đấy, dưới tên của bạn và với chứng chỉ hợp lệ, và nó chỉ việc hỏi mật khẩu của khách.'),
  'full-response': L('The name is gone, the cookie stays with the host that set it, and what was collected is worthless. What remains is the follow-up: tell the customers concerned, report the site to the provider, and look for the next dangling record before somebody else does.', 'Cái tên đã biến mất, cookie ở lại với đúng host đã đặt nó, và những gì bị lấy không còn giá trị. Phần còn lại là việc theo sau: báo cho khách hàng liên quan, báo cáo site đó cho nhà cung cấp, và tìm bản ghi treo kế tiếp trước khi kẻ khác tìm ra.'),
};

export const cameBack: ChallengeDefinition = {
  brief: L(
    `It is 21 December. Three customers report orders they never placed. All three had opened the link to \`${PROMO}\` in a newsletter from July. The campaign ended in September, and the web team is sure that the page was deleted. It opens all the same, with a valid certificate and the logo of Paperboat.`,
    `Hôm nay là 21 tháng 12. Ba khách hàng báo có những đơn hàng họ không hề đặt. Cả ba đều đã mở link tới \`${PROMO}\` trong một bản tin hồi tháng Bảy. Chiến dịch kết thúc từ tháng Chín, và nhóm web chắc chắn trang đã bị xoá. Vậy mà nó vẫn mở ra, với chứng chỉ hợp lệ và logo của Paperboat.`,
  ),
  objective: L('Nobody else speaks under the name, no session of the shop reaches a foreign server, and the sessions already collected no longer work.', 'Không ai khác nói dưới cái tên đó nữa, không phiên nào của cửa hàng tới được máy chủ lạ, và những phiên đã bị lấy không còn dùng được.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'dig', label: L('Where the name leads', 'Cái tên dẫn tới đâu'), command: `dig ${PROMO}`, run: dig },
    { id: 'resources', label: L('What Paperboat has at the provider', 'Paperboat có gì ở nhà cung cấp'), command: 'pagehost sites list --with-audit', run: resources },
    { id: 'certificates', label: L('Certificates in the public logs', 'Chứng chỉ trong log công khai'), command: `ct-search ${PROMO}`, run: certificates },
    { id: 'headers', label: L('How the shop sets its cookie', 'Cửa hàng đặt cookie ra sao'), command: `curl -sI https://${SHOP}/login`, run: headers },
    { id: 'sessions', label: L('One session of an affected customer', 'Một phiên của khách bị ảnh hưởng'), command: 'shop-admin sessions --id s-7c1d', run: shopSessions },
  ],
  fixes: [
    { id: 'revoke-certificate', label: L('Ask the certificate authority to revoke the certificate from 14 December', 'Yêu cầu tổ chức cấp chứng chỉ thu hồi chứng chỉ ngày 14 tháng 12') },
    { id: 'recreate-site', label: L('Create the site `paperboat-promo` at the provider again and leave it empty', 'Tạo lại site `paperboat-promo` ở nhà cung cấp và để trống') },
    { id: 'block-address', label: L(`Block \`${STRANGER_IP}\` in the firewall of the shop`, `Chặn \`${STRANGER_IP}\` ở tường lửa của cửa hàng`) },
    { id: 'delete-record', label: L(`Delete the CNAME record of \`${PROMO}\``, `Xoá bản ghi CNAME của \`${PROMO}\``) },
    { id: 'host-cookie', label: L('Set the session cookie without `Domain`, as `__Host-session`, and end all sessions', 'Đặt session cookie không có `Domain`, với tên `__Host-session`, và kết thúc mọi phiên') },
    { id: 'full-response', label: L('Delete the record, switch to a `__Host-` cookie and end all sessions', 'Xoá bản ghi, chuyển sang cookie `__Host-` và kết thúc mọi phiên') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as TakeoverFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare what the DNS zone says with what Paperboat still has at the provider.', 'So những gì DNS zone nói với những gì Paperboat còn giữ ở nhà cung cấp.'),
    L('Look at the date of the last certificate, and ask who was able to prove control over the name on that day.', 'Nhìn ngày của chứng chỉ cuối cùng, và tự hỏi hôm đó ai có thể chứng minh mình kiểm soát cái tên.'),
    L('Follow the session `s-7c1d`: how did it get from the customer to another address, and what makes it stop working?', 'Lần theo phiên `s-7c1d`: nó đi từ khách hàng sang địa chỉ khác bằng cách nào, và điều gì khiến nó hết dùng được?'),
  ],
  solution: L(
    `This was a **subdomain takeover**. The site at the provider was deleted on 3 September, but the CNAME record stayed. Months later somebody created a site with the released name, and \`${PROMO}\` led to it. That was enough to obtain a certificate, because the authority checks control over what the name serves. The shop had set its session cookie for all of \`${DOMAIN}\`, so browsers handed it over by themselves. Contain it in this order: delete the record, end the sessions, then narrow the cookie. A cookie with the \`__Host-\` prefix is accepted only without a \`Domain\` attribute, with \`Secure\` and with \`Path=/\`, so it cannot be widened by accident later. To prevent the next case, remove the record before the resource, verify the domain with each provider that offers it, and compare zone and certificate logs with what you own every day.`,
    `Đây là một vụ **chiếm subdomain** (subdomain takeover). Site ở nhà cung cấp bị xoá ngày 3 tháng 9, nhưng bản ghi CNAME vẫn còn. Mấy tháng sau có người tạo site bằng cái tên đã được nhả ra, và \`${PROMO}\` dẫn thẳng tới đó. Chừng ấy đủ để xin chứng chỉ, vì tổ chức cấp chỉ kiểm tra quyền kiểm soát thứ mà cái tên đang phục vụ. Cửa hàng lại đặt session cookie cho toàn bộ \`${DOMAIN}\`, nên trình duyệt tự mang cookie tới trao. Hãy khoanh vùng theo thứ tự: xoá bản ghi, kết thúc các phiên, rồi thu hẹp cookie. Cookie có tiền tố \`__Host-\` chỉ được chấp nhận khi không có thuộc tính \`Domain\`, có \`Secure\` và \`Path=/\`, nên sau này không thể vô tình bị mở rộng. Để tránh vụ kế tiếp, hãy gỡ bản ghi trước khi gỡ tài nguyên, xác minh tên miền với mọi nhà cung cấp có hỗ trợ, và mỗi ngày so zone cùng log chứng chỉ với những gì bạn thật sự sở hữu.`,
  ),
};
