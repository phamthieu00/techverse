import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { CI_ISSUER, DEPLOY_ROLE, STS_AUDIENCE, trustDocument, trusts, validateAssertion, type Assertion, type CiToken, type ServiceProvider, type TrustPolicy } from './federation';

/** Two handshakes that carry an identity across an organization's border: SAML for people, OIDC for a CI job. */

const ISSUED = 1000;
const ASSERTION: Assertion = { issuer: 'https://idp.shop.example', signedBy: 'idp-cert-2026', audience: 'https://reports.example/saml', notBefore: ISSUED, notOnOrAfter: ISSUED + 300, inResponseTo: '_r7f3' };
const SP: ServiceProvider = { issuer: 'https://idp.shop.example', certificate: 'idp-cert-2026', entityId: 'https://reports.example/saml', skew: 60, pendingRequest: '_r7f3' };
/** The service provider's clock runs 40 seconds behind; the browser needs 2 seconds. */
const BEHIND = 40;

export function samlLogin(): Trace {
  const nodes: TraceNode[] = [
    { id: 'browser', kind: 'client', label: L("Linh's browser", 'Trình duyệt của Linh'), caption: 'user agent', position: { x: 0, y: 130 } },
    { id: 'sp', kind: 'service', label: L('Reports app (SP)', 'Ứng dụng báo cáo (SP)'), caption: 'reports.example', position: { x: 340, y: 200 } },
    { id: 'idp', kind: 'server', label: L('Identity provider', 'Identity provider'), caption: 'idp.shop.example', position: { x: 340, y: 40 } },
  ];
  const links: TraceLink[] = [
    { id: 'browser-sp', a: 'browser', b: 'sp', label: 'HTTPS' },
    { id: 'browser-idp', a: 'browser', b: 'idp', label: 'HTTPS' },
  ];
  const now = ISSUED + 2 - BEHIND;
  const result = validateAssertion(ASSERTION, SP, now);
  const strict = validateAssertion(ASSERTION, { ...SP, skew: 0 }, now);
  const t = traceBuilder({ id: 'security-saml-login', title: L('Single sign-on with SAML', 'Đăng nhập một lần với SAML'), nodes, links, lanes: ['browser', 'sp', 'idp'] });
  t.phase(L('Ask', 'Hỏi'));
  t.hop('browser', 'sp', { title: same('GET /dashboard'), detail: L('No session here yet. The app holds no password for Linh; it only knows which identity provider speaks for `shop.example`.', 'Ở đây chưa có phiên. Ứng dụng không giữ mật khẩu nào của Linh; nó chỉ biết identity provider nào nói thay cho `shop.example`.') });
  t.hop('sp', 'browser', { title: L('302 with an AuthnRequest', '302 kèm AuthnRequest'), detail: L('The request has an id, `_r7f3`. The app remembers it, so that it can recognise the answer.', 'Yêu cầu có một id là `_r7f3`. Ứng dụng ghi nhớ nó để nhận ra câu trả lời.') });
  t.hop('browser', 'idp', { title: same('GET /sso?SAMLRequest=…'), detail: L('The two servers never talk to each other. The browser carries every message.', 'Hai server không bao giờ nói chuyện trực tiếp. Trình duyệt mang mọi thông điệp.') });
  t.local('idp', { title: L('Sign the assertion', 'Ký assertion'), detail: L('Linh is already signed in, so nothing is asked. The provider writes an XML statement about her and signs it.', 'Linh đã đăng nhập sẵn nên không bị hỏi gì. Provider viết một bản khai XML về cô rồi ký.'), state: [facts('assertion', 'idp', L('Assertion', 'Assertion'), [['NameID', 'linh@shop.example'], ['Audience', ASSERTION.audience], ['NotBefore', `t+0s`], ['NotOnOrAfter', `t+${ASSERTION.notOnOrAfter - ISSUED}s`], ['InResponseTo', ASSERTION.inResponseTo], ['groups', 'finance-readers']])] });
  t.phase(L('Answer', 'Trả lời'));
  t.hop('idp', 'browser', { title: L('A page that posts itself', 'Một trang tự POST'), detail: L('The response is too long for a URL, so it travels as a form field, `SAMLResponse`.', 'Câu trả lời quá dài cho URL, nên nó đi dưới dạng một trường của form, `SAMLResponse`.') });
  t.hop('browser', 'sp', { title: same('POST /saml/acs'), detail: L('The Assertion Consumer Service is the SAML counterpart of an OAuth redirect URI, and it is registered in advance for the same reason.', 'Assertion Consumer Service là phiên bản SAML của redirect URI trong OAuth, và cũng được đăng ký trước vì cùng lý do.') });
  t.local('sp', {
    status: result === 'ok' ? 'success' : 'error',
    title: L('Five checks', 'Năm bước kiểm tra'),
    detail: say('Signature, audience, time window, request id, and that this assertion was not used before. The app\'s clock is {s} seconds behind, so by its own watch the assertion starts in the future. The allowance of {a} seconds absorbs that.', 'Chữ ký, audience, khoảng thời gian, id của yêu cầu, và assertion này chưa từng được dùng. Đồng hồ của ứng dụng chậm {s} giây, nên theo đồng hồ của nó assertion bắt đầu trong tương lai. Dung sai {a} giây bù được khoảng đó.', { s: BEHIND, a: SP.skew }),
    state: [facts('checks', 'sp', L('Validation', 'Kiểm tra'), [[L('signed by the configured certificate', 'ký bởi chứng chỉ đã cấu hình'), 'idp-cert-2026'], [L('audience is this app', 'audience là ứng dụng này'), SP.entityId], [L('result, 60 s allowance', 'kết quả, dung sai 60 giây'), result, true], [L('result, no allowance', 'kết quả, không có dung sai'), strict, true]])],
  });
  t.local('sp', { status: 'success', title: L('Map groups to a role', 'Ánh xạ nhóm sang role'), detail: L('`finance-readers` becomes the role `report-viewer` for this session. The app now sets a session cookie of its own, and from here on the identity provider is no longer asked.', '`finance-readers` thành role `report-viewer` cho phiên này. Ứng dụng đặt cookie phiên của riêng nó, và từ đây identity provider không còn được hỏi nữa.') });
  return t.build({ ok: result === 'ok' && strict === 'not-yet-valid', code: result === 'ok' ? 'signed-in' : result, summary: L('Linh is in without a password for this app. Her session here now lives on its own, which is what makes leaving the harder half of federation.', 'Linh đã vào mà không cần mật khẩu cho ứng dụng này. Phiên của cô ở đây giờ sống độc lập, và đó là lý do khâu nghỉ việc mới là nửa khó của liên kết danh tính.') });
}

export const LOOSE: TrustPolicy = { aud: STS_AUDIENCE, operator: 'StringLike', sub: ['repo:shop-example*'] };
const TIGHT: TrustPolicy = { aud: STS_AUDIENCE, operator: 'StringEquals', sub: ['repo:shop-example/orders-app:environment:production'] };

export function ciFederation(kind: 'deploy' | 'stranger'): Trace {
  const policy = kind === 'deploy' ? TIGHT : LOOSE;
  const token: CiToken = { aud: STS_AUDIENCE, sub: kind === 'deploy' ? 'repo:shop-example/orders-app:environment:production' : 'repo:shop-example-labs/ci-probe:ref:refs/heads/main' };
  const label: LocalizedText = kind === 'deploy' ? L('Deploy job', 'Job deploy') : L("A stranger's job", 'Job của người lạ');
  const nodes: TraceNode[] = [
    { id: 'job', kind: 'process', label, caption: kind === 'deploy' ? 'shop-example/orders-app' : 'shop-example-labs/ci-probe', position: { x: 0, y: 130 } },
    { id: 'issuer', kind: 'server', label: L('CI token issuer', 'Bên cấp token của CI'), caption: CI_ISSUER, position: { x: 270, y: 20 } },
    { id: 'sts', kind: 'service', label: same('AWS STS'), caption: 'sts.eu-west-1.amazonaws.com', position: { x: 380, y: 200 } },
    { id: 'prod', kind: 'storage', label: L('Production', 'Production'), caption: 's3://shop-web-prod', position: { x: 640, y: 130 } },
  ];
  const links: TraceLink[] = [
    { id: 'job-issuer', a: 'job', b: 'issuer', label: 'HTTPS' },
    { id: 'job-sts', a: 'job', b: 'sts', label: 'HTTPS' },
    { id: 'sts-issuer', a: 'sts', b: 'issuer', label: 'JWKS', logical: true },
    { id: 'job-prod', a: 'job', b: 'prod', label: 'SigV4' },
  ];
  const accepted = trusts(policy, token);
  const bad = accepted && kind === 'stranger';
  const t = traceBuilder({ id: `security-ci-federation-${kind}`, title: L('A CI job trades its token for cloud credentials', 'Một job CI đổi token lấy thông tin xác thực của cloud'), nodes, links, lanes: ['job', 'issuer', 'sts', 'prod'] });
  t.phase(L('A token instead of a stored key', 'Một token thay cho khoá lưu sẵn'));
  t.hop('job', 'issuer', { title: L('Ask for an ID token', 'Xin một ID token'), detail: L('The workflow has `permissions: id-token: write`. That line allows the job to ask for a token about itself and nothing else.', 'Workflow có `permissions: id-token: write`. Dòng đó cho phép job xin một token nói về chính nó, ngoài ra không gì khác.') });
  t.hop('issuer', 'job', { title: L('A signed JWT, valid for minutes', 'Một JWT có chữ ký, hiệu lực vài phút'), detail: L('The issuer signs for **every** repository on the platform. A valid signature therefore says "some CI job", not "our CI job".', 'Bên cấp ký cho **mọi** repository trên nền tảng. Vì vậy chữ ký hợp lệ chỉ nói "một job CI nào đó", không phải "job CI của chúng ta".'), state: [facts('claims', 'job', L('Claims', 'Claim'), [['iss', `https://${CI_ISSUER}`], ['aud', token.aud], ['sub', token.sub, true]])] });
  t.phase(L('The exchange', 'Trao đổi'));
  t.hop('job', 'sts', { title: same('AssumeRoleWithWebIdentity'), detail: say('The job names the role it wants, `{role}`, and presents the token. The role name is not a secret.', 'Job nêu role mà nó muốn, `{role}`, và xuất trình token. Tên role không phải bí mật.', { role: DEPLOY_ROLE }) });
  t.hop('sts', 'issuer', { title: L('Fetch the public keys', 'Lấy khoá công khai'), detail: L('The signature and `exp` are checked. Both jobs of this visualization pass here.', 'Kiểm tra chữ ký và `exp`. Cả hai job trong phần trực quan hoá này đều qua được bước này.') });
  t.local('sts', {
    status: accepted ? (bad ? 'error' : 'success') : 'dropped',
    title: L('Evaluate the trust policy', 'Đánh giá trust policy'),
    detail: bad
      ? L('`repo:shop-example*` was meant as "our organization". The `*` begins right after the name, so it also matches every organization whose name **starts** with ours, and anyone may register one.', '`repo:shop-example*` được viết với ý "tổ chức của chúng ta". Dấu `*` bắt đầu ngay sau tên, nên nó khớp cả mọi tổ chức có tên **bắt đầu** giống ta, và ai cũng đăng ký được một cái như thế.')
      : L('`StringEquals` on the full subject: one repository and one protected environment.', '`StringEquals` trên toàn bộ subject: đúng một repository và một environment được bảo vệ.'),
    state: [screen('trust', 'sts', L('Trust policy', 'Trust policy'), trustDocument(policy).split('\n').slice(9)), facts('match', 'sts', L('Condition', 'Điều kiện'), [['sub', token.sub], [policy.operator, policy.sub.join(', ')], [L('match', 'khớp'), String(accepted), true]])],
  });
  if (accepted) {
    t.hop('sts', 'job', { status: bad ? 'error' : 'delivered', title: L('Credentials for one hour', 'Thông tin xác thực trong một giờ'), detail: L('An access key, a secret key and a session token that expire together.', 'Một access key, một secret key và một session token cùng hết hạn.') });
    t.hop('job', 'prod', { status: bad ? 'error' : 'success', title: same('PutObject index.html → 200'), detail: bad ? L("The stranger now has the permissions of the deploy role, and no key of yours was ever stolen.", 'Người lạ giờ có mọi quyền của role deploy, mà không chiếc khoá nào của bạn từng bị đánh cắp.') : L('The site is deployed, and there is no secret in the CI settings that could leak.', 'Trang web được deploy, và không có secret nào trong phần cấu hình CI để mà lộ.') });
  }
  return t.build({ ok: kind === 'deploy' ? accepted : !accepted, code: accepted ? (bad ? 'stranger-in' : 'deployed') : 'denied', summary: bad ? L('Every check passed, because the only check that names you was a pattern a stranger could satisfy.', 'Mọi bước kiểm tra đều qua, vì bước duy nhất nhắc tới tên bạn lại là một mẫu mà người lạ thoả được.') : L('The role trusts one job in one environment, and the credentials are gone within the hour.', 'Role tin đúng một job trong một environment, và thông tin xác thực biến mất trong vòng một giờ.') });
}
