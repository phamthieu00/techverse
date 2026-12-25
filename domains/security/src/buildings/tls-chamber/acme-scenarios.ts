import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { ACCOUNT_URI, acmeStage, caaAllows, canProve, DOMAIN, relevantCaa, type CaaRecord } from './acme';

/** Three ACME orders: a plain name over HTTP, a wildcard over delegated DNS, and one that a CAA record stops. */

export function httpOrder(): Trace {
  const t = traceBuilder({ id: 'security-acme-http', title: L('An ACME order with HTTP-01', 'Một ACME order với HTTP-01'), ...acmeStage(['client', 'ca', 'dns', 'log']) });
  const token = 'evaGxfADs6pSRb2LAv9IZf17Dt3juxGJ-PCt92wr-oA';
  t.phase(L('Order', 'Đặt hàng'));
  t.hop('client', 'ca', { title: same('POST newAccount'), detail: L('An ACME account is a key pair, nothing more. The client signs every later request with it.', 'Một tài khoản ACME chỉ là một cặp khoá, không hơn. Client ký mọi request sau đó bằng khoá này.') });
  t.hop('client', 'ca', { title: same('POST newOrder'), detail: say('"I would like a certificate for {d}."', '"Tôi muốn một chứng chỉ cho {d}."', { d: `www.${DOMAIN}` }) });
  t.hop('ca', 'client', { title: L('An authorization with challenges', 'Một authorization kèm các challenge'), detail: L('The CA offers a choice of proofs for each name and a random token.', 'CA đưa ra vài cách chứng minh cho mỗi tên cùng một token ngẫu nhiên.'), state: [facts('order', 'ca', L('Order', 'Order'), [['status', 'pending'], ['identifier', `www.${DOMAIN}`], ['challenges', 'http-01, dns-01, tls-alpn-01'], ['token', token]])] });
  t.phase(L('Proof', 'Chứng minh'));
  t.local('client', { title: L('Put a file on port 80', 'Đặt một tệp ở cổng 80'), detail: L('The file contains the token and the fingerprint of the account key, so nobody else can use the same token for their account.', 'Tệp chứa token và dấu vân tay của khoá tài khoản, nên không ai khác dùng được cùng token đó cho tài khoản của họ.'), state: [screen('file', 'client', L('The challenge file', 'Tệp challenge'), [`/.well-known/acme-challenge/${token}`, `${token}.9jg46WB3rR…`])] });
  t.hop('ca', 'dns', { title: same('A, AAAA, CAA?'), detail: L('The CA looks the name up itself, from several places in the world at once, so that one poisoned route cannot fool it.', 'CA tự phân giải tên, từ nhiều nơi trên thế giới cùng lúc, để một tuyến đường bị đầu độc không lừa được nó.') });
  t.hop('ca', 'client', { title: same('GET http://www.shop.example/.well-known/acme-challenge/…'), detail: L('Always port 80. Redirects to HTTPS are followed. If port 80 is closed, or a load balancer sends this request to another server, the proof fails.', 'Luôn là cổng 80. Redirect sang HTTPS được đi theo. Nếu cổng 80 đóng, hoặc load balancer đưa request này tới server khác, việc chứng minh sẽ hỏng.') });
  t.phase(L('Issue', 'Cấp phát'));
  t.hop('client', 'ca', { title: same('POST finalize (CSR)'), detail: L('The private key was created here and stays here. Only the CSR travels.', 'Private key được tạo tại đây và ở lại đây. Chỉ CSR được gửi đi.') });
  t.hop('ca', 'log', { title: L('Publish a precertificate', 'Công bố precertificate'), detail: L('Browsers want proof that the certificate is in public logs. From this moment the whole world can read the name.', 'Trình duyệt đòi bằng chứng rằng chứng chỉ có trong nhật ký công khai. Từ khoảnh khắc này cả thế giới đọc được cái tên đó.') });
  t.hop('ca', 'client', { status: 'success', title: L('Certificate and chain', 'Chứng chỉ và chuỗi'), detail: L('Written to disk. The running web server still holds the old one in memory until it is told to reload.', 'Được ghi xuống đĩa. Web server đang chạy vẫn giữ chứng chỉ cũ trong bộ nhớ cho tới khi được bảo nạp lại.') });
  return t.build({ ok: canProve('http-01', `www.${DOMAIN}`), code: 'issued', summary: L('Four requests, one proof, no human. The proof was control of port 80 on the address the name points to.', 'Bốn request, một bằng chứng, không cần người. Bằng chứng là quyền kiểm soát cổng 80 tại địa chỉ mà tên trỏ tới.') });
}

export function wildcardOrder(): Trace {
  const name = `*.${DOMAIN}`;
  const t = traceBuilder({ id: 'security-acme-wildcard', title: L('A wildcard with DNS-01, delegated', 'Một wildcard với DNS-01 được uỷ quyền'), ...acmeStage(['client', 'ca', 'dns', 'log']) });
  t.phase(L('Order', 'Đặt hàng'));
  t.hop('client', 'ca', { title: say('newOrder for {n}', 'newOrder cho {n}', { n: name }), detail: L('Port 80 of one host says nothing about every other name in the zone, so the CA offers only the DNS proof.', 'Cổng 80 của một máy không nói lên điều gì về mọi tên khác trong zone, nên CA chỉ đưa ra cách chứng minh bằng DNS.'), state: [facts('fits', 'ca', L('Can it prove a wildcard?', 'Chứng minh được wildcard không?'), [['http-01', String(canProve('http-01', name))], ['tls-alpn-01', String(canProve('tls-alpn-01', name))], ['dns-01', String(canProve('dns-01', name)), true]])] });
  t.phase(L('Proof', 'Chứng minh'));
  t.local('client', { title: L('A credential for one small zone', 'Thông tin xác thực cho một zone nhỏ'), detail: L('This server can write to `acme.shop.example` and nowhere else. If it is broken into, the thief cannot touch the MX or A records of the shop.', 'Server này chỉ ghi được vào `acme.shop.example`, không nơi nào khác. Nếu nó bị xâm nhập, kẻ trộm không đụng tới được bản ghi MX hay A của shop.') });
  t.hop('client', 'dns', { title: L('Create the TXT record', 'Tạo bản ghi TXT'), detail: L('The value is a hash of the token and the account key.', 'Giá trị là mã băm của token và khoá tài khoản.'), state: [screen('zone', 'dns', L('Records', 'Các bản ghi'), ['_acme-challenge.shop.example.  CNAME  shop.acme.shop.example.', 'shop.acme.shop.example.        60 TXT  "gfj9Xq…Rg85nM"'])] });
  t.local('client', { wait: 30_000, title: L('Wait for all name servers', 'Chờ mọi name server'), detail: L('The CA asks the authoritative servers directly. If one of them has not received the record yet, the order fails.', 'CA hỏi thẳng các server có thẩm quyền. Nếu một server chưa nhận được bản ghi, order sẽ hỏng.') });
  t.hop('client', 'ca', { title: L('Ready', 'Sẵn sàng'), detail: L('The client tells the CA to look now.', 'Client báo CA kiểm tra ngay.') });
  t.hop('ca', 'dns', { title: same('TXT _acme-challenge.shop.example?'), detail: L('The CNAME is followed into the small zone. It was created once, by hand, and never changes again.', 'CNAME dẫn sang zone nhỏ. Nó được tạo bằng tay một lần và không bao giờ đổi nữa.') });
  t.hop('dns', 'ca', { status: 'success', title: L('The value matches', 'Giá trị khớp'), detail: L('No open port was needed, so this also works for hosts that are not on the internet.', 'Không cần mở cổng nào, nên cách này cũng dùng được cho máy không nằm trên internet.') });
  t.phase(L('Issue', 'Cấp phát'));
  t.hop('client', 'ca', { title: same('POST finalize (CSR)'), detail: L('`shop.example` and `*.shop.example` go into the same order: the wildcard does not cover the bare name.', '`shop.example` và `*.shop.example` nằm trong cùng một order: wildcard không bao gồm chính tên gốc.') });
  t.hop('ca', 'client', { status: 'success', title: L('Certificate and chain', 'Chứng chỉ và chuỗi'), detail: L('One key now speaks for every subdomain. Keep it on as few machines as possible.', 'Giờ một khoá đại diện cho mọi subdomain. Hãy giữ nó trên càng ít máy càng tốt.') });
  return t.build({ ok: canProve('dns-01', name), code: 'issued', summary: L('The proof was the ability to write one TXT record, handed to the server without handing over the zone.', 'Bằng chứng là khả năng ghi một bản ghi TXT, được giao cho server mà không phải giao cả zone.') });
}

export const CAA_ZONE: Record<string, CaaRecord[]> = {
  [DOMAIN]: [
    { tag: 'issue', value: 'old-ca.example' },
    { tag: 'issuewild', value: ';' },
    { tag: 'iodef', value: 'mailto:security@shop.example' },
  ],
};

export function caaRefusal(): Trace {
  const identifier = `status.${DOMAIN}`;
  const request = { ca: 'letsencrypt.org', identifier, challenge: 'http-01' as const, account: ACCOUNT_URI };
  const allowed = caaAllows(CAA_ZONE, request);
  const found = relevantCaa(CAA_ZONE, identifier);
  const t = traceBuilder({ id: 'security-acme-caa', title: L('A CAA record says no', 'Một bản ghi CAA nói không'), ...acmeStage(['client', 'ca', 'dns']) });
  t.phase(L('Order', 'Đặt hàng'));
  t.hop('client', 'ca', { title: say('newOrder for {n}', 'newOrder cho {n}', { n: identifier }), detail: L('A team moves its status page to automatic certificates.', 'Một đội chuyển trang trạng thái của mình sang chứng chỉ tự động.') });
  t.hop('ca', 'client', { title: L('Authorization with challenges', 'Authorization kèm các challenge'), detail: L('Nothing looks unusual so far.', 'Tới đây chưa có gì bất thường.') });
  t.hop('ca', 'client', { status: 'success', title: L('GET the challenge file', 'GET tệp challenge'), detail: L('The file is there and correct. Control of the name is proven.', 'Tệp có đó và đúng. Quyền kiểm soát tên đã được chứng minh.') });
  t.phase(L('CAA', 'CAA'));
  t.hop('ca', 'dns', { title: say('CAA {n}?', 'CAA {n}?', { n: identifier }), detail: L('No record at this name, so the CA climbs to the parent. Every public CA must do this before it issues.', 'Tên này không có bản ghi, nên CA leo lên tên cha. Mọi CA công cộng đều buộc phải làm vậy trước khi cấp.') });
  t.hop('dns', 'ca', { title: say('Found at {a}', 'Tìm thấy tại {a}', { a: found?.at ?? '-' }), detail: L('Written three years ago, when all certificates came from one vendor, and forgotten since.', 'Được viết ba năm trước, khi mọi chứng chỉ đều mua từ một nhà cung cấp, rồi bị quên.'), state: [screen('caa', 'dns', L('CAA records', 'Bản ghi CAA'), (found?.records ?? []).map((record) => `${found?.at ?? ''}.  CAA  0 ${record.tag} "${record.value}"`))] });
  t.local('ca', { status: allowed ? 'success' : 'error', title: L('Is letsencrypt.org named?', 'Có tên letsencrypt.org không?'), detail: L('It is not, and proof of control does not outweigh that. CAA is how the owner of a domain limits who may issue at all.', 'Không, và bằng chứng kiểm soát tên không thắng được điều đó. CAA là cách chủ tên miền giới hạn ai được cấp chứng chỉ.'), state: [facts('verdict', 'ca', L('Decision', 'Quyết định'), [[L('CA', 'CA'), request.ca], [L('allowed', 'cho phép'), String(allowed), true]])] });
  t.hop('ca', 'client', { status: 'error', title: same('urn:ietf:params:acme:error:caa'), detail: L('`CAA record for status.shop.example prevents issuance`. The fix is a second `issue` record for the new CA, not the removal of all of them.', '`CAA record for status.shop.example prevents issuance`. Cách sửa là thêm một bản ghi `issue` thứ hai cho CA mới, không phải xoá hết.') });
  return t.build({ ok: allowed, code: allowed ? 'issued' : 'caa-refused', summary: L('The guard worked, against its owner. Check CAA before you change to another CA, and test with the staging environment.', 'Người gác làm đúng việc, và chặn luôn chính chủ nhà. Hãy kiểm tra CAA trước khi đổi CA, và thử với môi trường staging.') });
}
