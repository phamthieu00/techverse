import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';
import {
  canGetCertificate,
  claim,
  cookieSentTo,
  DOMAIN,
  healthyWorld,
  PAGES_IP,
  PAGES_TARGET,
  PROMO,
  releaseTarget,
  removeRecord,
  setCookieLine,
  whoAnswers,
  WIDE_COOKIE,
  type Answer,
  type Holder,
  type World,
} from './dangling';

/**
 * The end of a summer campaign, three times. The same two things have to go,
 * a DNS record and a site at a hosting provider; only the order and one TXT
 * record differ. Who answers, who gets a certificate and who receives the
 * cookie all come from the model.
 */

const HOLDER: Record<Holder, Label> = {
  paperboat: 'Paperboat',
  nobody: L('nobody', 'không ai'),
  stranger: L('a stranger', 'một người lạ'),
};

const ANSWER: Record<Answer, LocalizedText> = {
  paperboat: L('the campaign page', 'trang chiến dịch'),
  stranger: L('a page made by the stranger', 'trang do người lạ dựng'),
  empty: L('the provider: no such site', 'nhà cung cấp: không có site này'),
  gone: same('NXDOMAIN'),
};

function worldPanels(world: World): StatePanel[] {
  const holder = world.holders[PAGES_TARGET] ?? 'nobody';
  const record = world.records.find((entry) => entry.name === PROMO);
  return [
    { id: 'record', nodeId: 'dns', title: L('Record in the zone', 'Bản ghi trong zone'), rows: [{ label: PROMO, value: record ? `${record.type} ${record.target}` : L('no record', 'không có bản ghi'), changed: !record }] },
    { id: 'holder', nodeId: 'provider', title: L('Who holds the site name', 'Ai đang giữ tên site'), rows: [{ label: PAGES_TARGET, value: HOLDER[holder], changed: holder !== 'paperboat' }] },
  ];
}

type Ending = 'orderly' | 'dangling' | 'verified';

const TITLE: Record<Ending, LocalizedText> = {
  orderly: L('The record goes first', 'Xoá bản ghi trước'),
  dangling: L('The record is forgotten', 'Bản ghi bị bỏ quên'),
  verified: L('Forgotten, but the provider asks for proof', 'Bị bỏ quên, nhưng nhà cung cấp đòi bằng chứng'),
};

export function endOfCampaign(ending: Ending): Trace {
  let world = healthyWorld();
  if (ending === 'verified') world = { ...world, verifiedDomain: DOMAIN };
  const t = traceBuilder({
    id: `hacking-name-left-behind-${ending}`,
    title: TITLE[ending],
    nodes: [
      { id: 'team', kind: 'client', label: L('Web team', 'Nhóm web'), caption: 'Paperboat', position: { x: 0, y: 0 } },
      { id: 'dns', kind: 'dns', label: L('DNS zone', 'DNS zone'), caption: DOMAIN, position: { x: 270, y: 0 } },
      { id: 'provider', kind: 'service', label: L('Hosting provider', 'Nhà cung cấp hosting'), caption: PAGES_IP, position: { x: 560, y: 110 } },
      { id: 'customer', kind: 'user', label: L('Customer', 'Khách hàng'), caption: L('signed in to the shop', 'đang đăng nhập cửa hàng'), position: { x: 0, y: 240 } },
      { id: 'stranger', kind: 'user', label: L('Stranger', 'Người lạ'), caption: '203.0.113.71', position: { x: 850, y: 0 } },
      { id: 'ca', kind: 'service', label: L('Certificate authority', 'Tổ chức cấp chứng chỉ'), position: { x: 850, y: 230 } },
    ],
    links: [
      { id: 'team-dns', a: 'team', b: 'dns', label: 'API' },
      { id: 'team-provider', a: 'team', b: 'provider', label: 'API' },
      { id: 'customer-dns', a: 'customer', b: 'dns', label: 'DNS' },
      { id: 'customer-provider', a: 'customer', b: 'provider', label: 'HTTPS' },
      { id: 'stranger-provider', a: 'stranger', b: 'provider', label: 'API' },
      { id: 'stranger-ca', a: 'stranger', b: 'ca', label: 'ACME' },
      { id: 'ca-provider', a: 'ca', b: 'provider', label: 'HTTP' },
    ],
    lanes: ['team', 'dns', 'provider', 'customer', 'stranger', 'ca'],
  });

  t.phase(L('Campaign running', 'Chiến dịch đang chạy'));
  t.local('dns', {
    title: L('One name, two owners of the truth', 'Một cái tên, hai nơi nắm sự thật'),
    detail: L(`The zone belongs to Paperboat and says that \`${PROMO}\` is an alias for \`${PAGES_TARGET}\`. Who holds that second name is decided at the provider, and DNS never asks.`, `Zone thuộc về Paperboat và nói rằng \`${PROMO}\` là bí danh của \`${PAGES_TARGET}\`. Ai đang giữ cái tên thứ hai lại do nhà cung cấp quyết định, và DNS không bao giờ hỏi lại.`),
    state: worldPanels(world),
  });

  t.phase(L('Clean-up in September', 'Dọn dẹp vào tháng Chín'));
  if (ending === 'orderly') {
    world = removeRecord(world, PROMO);
    t.hop('team', 'dns', { title: same(`DELETE ${PROMO} CNAME`), detail: L('The pointer goes before the thing it points at. Then the team waits until caches have forgotten the record, here one hour.', 'Con trỏ được gỡ trước thứ mà nó trỏ tới. Sau đó nhóm chờ tới khi các cache quên bản ghi, ở đây là một giờ.'), state: worldPanels(world) });
    world = releaseTarget(world, PAGES_TARGET);
    t.hop('team', 'provider', { wait: 3_600_000, title: L('Delete the site', 'Xoá site'), detail: L('Now nothing that Paperboat controls refers to the site any more, so the name can go back to the provider.', 'Giờ không còn thứ gì do Paperboat quản lý nhắc tới site này nữa, nên có thể trả cái tên lại cho nhà cung cấp.'), state: worldPanels(world) });
  } else {
    world = releaseTarget(world, PAGES_TARGET);
    t.hop('team', 'provider', { title: L('Delete the site', 'Xoá site'), detail: L('The site costs money, so it goes. The provider confirms, the dashboard is empty, and the ticket is closed.', 'Site tốn tiền nên bị xoá. Nhà cung cấp xác nhận, bảng điều khiển trống trơn, và ticket được đóng.'), state: worldPanels(world) });
    t.local('dns', { status: 'error', title: L('The record stays', 'Bản ghi vẫn còn đó'), detail: L('Nothing in DNS notices that the target is gone. This is a **dangling record**: a pointer to something that nobody holds.', 'Trong DNS không có gì nhận ra đích đã biến mất. Đây là **bản ghi treo** (dangling record): một con trỏ tới thứ mà không ai giữ.') });
  }

  t.phase(L('A stranger tries the name', 'Người lạ thử lấy cái tên'));
  const attempt = claim(world, PAGES_TARGET, PROMO);
  world = attempt.world;
  t.hop('stranger', 'provider', {
    title: { en: `Create site "paperboat-promo" for ${PROMO}`, vi: `Tạo site "paperboat-promo" cho ${PROMO}` },
    detail: L('Site names are handed out first come, first served. Creating one needs an account and nothing else.', 'Tên site được cấp theo kiểu ai đến trước thì được trước. Để tạo chỉ cần một tài khoản, ngoài ra không cần gì.'),
  });
  if (attempt.accepted) {
    t.local('provider', {
      status: ending === 'orderly' ? 'info' : 'error',
      title: L('The name is free, so it is granted', 'Tên còn trống nên được cấp'),
      detail: ending === 'orderly' ? L('The stranger owns a site that no name of Paperboat leads to.', 'Người lạ có được một site mà không cái tên nào của Paperboat dẫn tới.') : L('From this moment the record of Paperboat points at the site of somebody else. Nobody broke into anything.', 'Từ lúc này bản ghi của Paperboat trỏ tới site của người khác. Không ai phải đột nhập vào đâu cả.'),
      state: worldPanels(world),
    });
  } else {
    t.local('provider', { status: 'success', title: L('Refused: proof of ownership is missing', 'Từ chối: thiếu bằng chứng sở hữu'), detail: L(`Paperboat verified \`${DOMAIN}\` with this provider once, by a TXT record in its zone. Since then only the verified account may serve names directly below it.`, `Paperboat đã xác minh \`${DOMAIN}\` với nhà cung cấp này một lần, bằng một bản ghi TXT trong zone. Từ đó chỉ tài khoản đã xác minh mới được phục vụ các tên nằm ngay dưới nó.`), state: worldPanels(world) });
  }

  const issuer = canGetCertificate(world, PROMO);
  if (issuer === 'stranger') {
    t.hop('stranger', 'ca', { title: { en: `Certificate for ${PROMO}, please`, vi: `Xin chứng chỉ cho ${PROMO}` }, detail: L('An automatic authority checks one thing: does the applicant control what this name serves?', 'Một tổ chức cấp chứng chỉ tự động chỉ kiểm tra một điều: người xin có kiểm soát thứ mà cái tên này đang phục vụ hay không?') });
    t.hop('ca', 'provider', { title: L('Fetch the challenge file', 'Tải file thử thách'), detail: L('It follows the public DNS record, just as a visitor would, and finds the file of the stranger.', 'Nó đi theo bản ghi DNS công khai, y như một khách truy cập, và tìm thấy file của người lạ.') });
    t.hop('ca', 'stranger', { status: 'error', title: L('Certificate issued', 'Đã cấp chứng chỉ'), detail: L('A correct decision by its rules, and a padlock for the wrong person. The certificate also appears in the public transparency logs, where Paperboat could see it.', 'Một quyết định đúng theo quy tắc, và một ổ khoá cho sai người. Chứng chỉ cũng xuất hiện trong các log minh bạch công khai, nơi Paperboat có thể nhìn thấy.') });
  }

  t.phase(L('A customer follows an old link', 'Khách hàng bấm vào link cũ'));
  const answer = whoAnswers(world, PROMO);
  t.hop('customer', 'dns', { title: same(`${PROMO} ?`), detail: answer === 'gone' ? L('The name no longer exists, and the browser says so.', 'Cái tên không còn tồn tại, và trình duyệt báo như vậy.') : L(`The answer still leads to \`${PAGES_TARGET}\`.`, `Câu trả lời vẫn dẫn tới \`${PAGES_TARGET}\`.`) });
  const leaked = answer === 'stranger' && cookieSentTo(WIDE_COOKIE, PROMO);
  if (answer !== 'gone') {
    t.hop('customer', 'provider', {
      status: leaked ? 'error' : 'delivered',
      title: same(`GET https://${PROMO}/`),
      detail: leaked
        ? L(`The shop set its session cookie for all of \`${DOMAIN}\`, so the browser attaches it here as well. \`Secure\` and \`HttpOnly\` do not help: the connection is encrypted, and it is a server that reads the cookie.`, `Cửa hàng đặt session cookie cho toàn bộ \`${DOMAIN}\`, nên trình duyệt gửi kèm nó tới đây luôn. \`Secure\` và \`HttpOnly\` không giúp được gì: kết nối có mã hoá, và kẻ đọc cookie là một máy chủ.`)
        : L('The provider has no site for this name and shows its own error page. Ugly, but nobody else is speaking for Paperboat.', 'Nhà cung cấp không có site nào cho tên này nên hiện trang lỗi của họ. Xấu, nhưng không có ai khác nhân danh Paperboat.'),
      state: [
        { id: 'cookie', nodeId: 'customer', title: L('How the shop set its cookie', 'Cửa hàng đã đặt cookie ra sao'), rows: [[setCookieLine(WIDE_COOKIE)]] },
        { id: 'seen', nodeId: 'customer', title: L('What the customer sees', 'Khách hàng nhìn thấy gì'), rows: [{ label: PROMO, value: ANSWER[answer], changed: answer === 'stranger' }] },
      ],
    });
  }

  const summary: Record<Ending, LocalizedText> = {
    orderly: L('The name disappeared before its target did. There is nothing left to take over.', 'Cái tên biến mất trước đích của nó. Chẳng còn gì để chiếm.'),
    dangling: L('A stranger now speaks with the name, the certificate and the cookies of Paperboat.', 'Giờ một người lạ đang nói bằng tên, bằng chứng chỉ và bằng cookie của Paperboat.'),
    verified: L('The record is still wrong and has to go, but the mistake did not become an incident.', 'Bản ghi vẫn sai và phải gỡ, nhưng sai sót đã không trở thành sự cố.'),
  };
  return t.build({ ok: answer !== 'stranger', code: answer === 'stranger' ? 'taken-over' : answer === 'gone' ? 'retired' : 'claim-refused', summary: summary[ending] }, { answer, certificate: issuer === 'stranger', cookieLeaked: leaked });
}
