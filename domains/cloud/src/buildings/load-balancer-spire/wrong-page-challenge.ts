import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { createEdge, DISABLED, DISTRIBUTION, drawRequest, edgeStage, finishEdge, headerLines, lifetime, SHOP, type CachePolicy, type Edge, type Origin } from './edge';

/**
 * Challenge: customers see the account page of somebody else. A cache policy
 * with a minimum TTL of 60 seconds overrules the `private, no-store` of the
 * app, and the session cookie is forwarded but is not part of the cache key.
 */

type FixId = 'app-header' | 'invalidate' | 'forward-cookies' | 'cookie-in-key' | 'caching-disabled';

const SALE: CachePolicy = { name: 'sale-origin-shield', min: 60, default: 60, max: 300, cookieInKey: false };
const POLICY_ID = '7d1c5a2e-93b4-4f06-8e2a-6c0f4b9d1a35';
const HEADER = 'private, no-store';
const PATH = '/account/orders';
const CANCEL_AT = 20;

const policyFor = (fix?: FixId): CachePolicy => (fix === 'caching-disabled' ? DISABLED : fix === 'cookie-in-key' ? { ...SALE, cookieInKey: true } : SALE);

/** Anna cancels her order after 20 seconds; the app always answers with the current state. */
const app: Origin = (at, { session }) => ({ status: 200, body: session === 'Anna' ? `Anna: order 4711 ${at < CANCEL_AT ? 'paid' : 'cancelled'}` : `${session ?? 'nobody'}: order 5086 paid`, cacheControl: HEADER });

function newEdge(fix?: FixId): Edge {
  const edge = createEdge(policyFor(fix), app);
  // An invalidation empties the cache once, before the next customer arrives.
  if (fix === 'invalidate') edge.invalidate();
  return edge;
}

function run(fix?: FixId): Trace {
  const t = edgeStage(fix ? `cloud-edge-wrong-page-${fix}` : 'cloud-edge-wrong-page', L('Somebody else\'s orders', 'Đơn hàng của người khác'), ['anna', 'ben', 'edge', 'origin']);
  const edge = newEdge(fix);
  const visit = (who: 'anna' | 'ben', at: number) => ({ request: { path: PATH, session: who === 'anna' ? 'Anna' : 'Ben' }, answer: edge.get(at, { path: PATH, session: who === 'anna' ? 'Anna' : 'Ben' }) });
  t.phase(L('Two customers', 'Hai khách hàng'));
  const first = visit('anna', 0);
  drawRequest(t, 'anna', first.request, first.answer, { title: same(`GET ${PATH}`), detail: L('Anna opens her orders, with her session cookie.', 'Anna mở đơn hàng của mình, kèm cookie phiên.'), answer: L('Her page, from the app.', 'Trang của cô, lấy từ ứng dụng.') });
  const second = visit('ben', 8);
  const wrong = !second.answer.body.startsWith('Ben');
  drawRequest(t, 'ben', second.request, second.answer, { title: same(`GET ${PATH}`), detail: L('Eight seconds later, Ben opens his, with his own cookie.', 'Tám giây sau, Ben mở trang của mình, với cookie của chính anh.'), answer: wrong ? L('Anna\'s name, Anna\'s order. The app never saw this request.', 'Tên của Anna, đơn hàng của Anna. Ứng dụng chưa hề thấy yêu cầu này.') : L('His own page.', 'Trang của chính anh.'), bad: wrong });
  t.phase(L('Anna cancels her order', 'Anna huỷ đơn hàng'));
  const third = visit('anna', 25);
  const outdated = !third.answer.body.includes('cancelled');
  drawRequest(t, 'anna', third.request, third.answer, { title: L('Anna reloads after cancelling', 'Anna tải lại trang sau khi huỷ'), detail: say('The app cancelled the order at second {c}. This is second 25.', 'Ứng dụng đã huỷ đơn ở giây thứ {c}. Bây giờ là giây thứ 25.', { c: CANCEL_AT }), answer: outdated ? L('The order still looks paid. She cancels it again, then calls support.', 'Đơn hàng trông vẫn như đã thanh toán. Cô huỷ lần nữa, rồi gọi bộ phận hỗ trợ.') : L('Cancelled, as it should be.', 'Đã huỷ, đúng như phải thế.'), bad: outdated });
  t.phase(undefined);
  const ok = !wrong && !outdated;
  return finishEdge(
    t,
    { ok, code: ok ? 'private' : wrong ? 'wrong-customer' : 'outdated', summary: ok ? L('Everybody sees their own orders, in their current state.', 'Ai cũng thấy đơn hàng của mình, đúng trạng thái hiện tại.') : wrong ? L('Ben has read Anna\'s orders. This is a data breach, not a display problem.', 'Ben đã đọc đơn hàng của Anna. Đây là lộ dữ liệu, không phải lỗi hiển thị.') : L('Nobody sees a stranger\'s page any more, but their own page lags behind.', 'Không ai còn thấy trang của người lạ, nhưng trang của chính họ thì bị trễ.') },
    { wrong, outdated },
  );
}

// --- Diagnostics --------------------------------------------------------------------------------

function curlAs(session: string, at: number): string {
  const edge = newEdge();
  edge.get(0, { path: PATH, session: 'Anna' });
  return headerLines(edge.get(at, { path: PATH, session })).join('\n');
}

const direct = () => ['HTTP/2 200', `cache-control: ${app(8, { path: PATH, session: 'Ben' }).cacheControl ?? ''}`, '', app(8, { path: PATH, session: 'Ben' }).body].join('\n');

function appLog(): string {
  const edge = newEdge();
  const lines = [
    { at: 0, session: 'Anna' },
    { at: 8, session: 'Ben' },
    { at: 25, session: 'Anna' },
  ]
    .filter(({ at, session }) => edge.get(at, { path: PATH, session }).fromOrigin)
    .map(({ at, session }) => `10:14:${String(at).padStart(2, '0')} GET ${PATH} 200 session=${session}`);
  return [...lines, `# ${lines.length} of 3 requests reached the app`].join('\n');
}

function cachePolicy(): string {
  return JSON.stringify({ Name: SALE.name, MinTTL: SALE.min, DefaultTTL: SALE.default, MaxTTL: SALE.max, ParametersInCacheKeyAndForwardedToOrigin: { EnableAcceptEncodingGzip: true, HeadersConfig: { HeaderBehavior: 'none' }, CookiesConfig: { CookieBehavior: SALE.cookieInKey ? 'all' : 'none' }, QueryStringsConfig: { QueryStringBehavior: 'none' } } }, null, 2);
}

const behaviors = () => [`/account/*   ${SALE.name.padEnd(20)}Managed-AllViewer`, `/assets/*    ${'CachingOptimized'.padEnd(20)}-`, `Default (*)  ${'CachingOptimized'.padEnd(20)}-`].join('\n');

const FEEDBACK: Record<FixId, LocalizedText> = {
  'app-header': say('No change. The app already sends `{h}`, and CloudFront reads it. But the minimum TTL of the cache policy is a floor: with {m} seconds there, the page is kept for {t} seconds, whatever the header says.', 'Không có gì thay đổi. Ứng dụng vốn đã gửi `{h}`, và CloudFront có đọc. Nhưng minimum TTL của cache policy là mức sàn: với {m} giây ở đó, trang được giữ {t} giây, dù header ghi gì.', { h: HEADER, m: SALE.min, t: lifetime(SALE, HEADER) }),
  invalidate: L('The stored pages are gone, and the next customer stores a new one for everybody who follows. An invalidation is the right first move in such an incident, but only together with a change of the policy.', 'Các trang đã lưu biến mất, rồi khách tiếp theo lại lưu một trang mới cho mọi người đến sau. Invalidation là bước đầu đúng đắn trong sự cố thế này, nhưng chỉ khi đi cùng việc đổi policy.'),
  'forward-cookies': L('No change. All cookies already reach the app, through the origin request policy. That is why the app builds the right page on a miss. Forwarding does not put anything into the cache key, and the key decides who gets the stored copy.', 'Không có gì thay đổi. Mọi cookie vốn đã tới ứng dụng, nhờ origin request policy. Vì thế khi miss, ứng dụng dựng đúng trang. Việc chuyển tiếp không đưa gì vào cache key, mà chính key quyết định ai nhận bản đã lưu.'),
  'cookie-in-key': L('Better: each session has its own copy, so nobody sees a stranger\'s page. But the page is still kept for a minute, against the wish of the app. Anna cancels an order and still sees it as paid. Almost nothing is gained either, because a private page is hardly ever requested twice in a minute.', 'Tốt hơn: mỗi phiên có bản riêng, nên không ai thấy trang của người lạ. Nhưng trang vẫn bị giữ một phút, trái với ý của ứng dụng. Anna huỷ đơn mà vẫn thấy nó đã thanh toán. Cũng gần như chẳng được lợi gì, vì một trang riêng tư hiếm khi được gọi hai lần trong một phút.'),
  'caching-disabled': L('Every request for an account page goes to the app, and nothing is stored. Now also create an invalidation for `/account/*`, find out from the access logs who received hits on this path, and tell the people responsible for data protection.', 'Mọi yêu cầu tới trang tài khoản đều đi tới ứng dụng, và không có gì được lưu. Giờ hãy tạo thêm một invalidation cho `/account/*`, tra trong access log xem ai đã nhận hit ở đường dẫn này, và báo cho người phụ trách bảo vệ dữ liệu.'),
};

export const wrongPageChallenge: ChallengeDefinition = {
  brief: say(
    'Two customers of `{s}` have called within an hour: when they open their orders, they see the name and the orders of a stranger. After a reload some minutes later everything looks normal. It happens more often when the shop is busy. The app team checked its session code twice, and the page is right every time when they open it on the load balancer directly. Nobody has deployed the app this week. Yesterday, to prepare for the sale, somebody made the edge "take some load off the origin".',
    'Hai khách hàng của `{s}` gọi tới trong vòng một giờ: khi mở đơn hàng của mình, họ thấy tên và đơn hàng của một người lạ. Vài phút sau tải lại thì mọi thứ trông bình thường. Chuyện này xảy ra nhiều hơn khi cửa hàng đông khách. Đội ứng dụng đã kiểm tra mã xử lý phiên hai lần, và lần nào mở thẳng trên load balancer thì trang cũng đúng. Tuần này không ai triển khai ứng dụng. Hôm qua, để chuẩn bị cho đợt giảm giá, có người đã chỉnh cho biên "đỡ tải bớt cho origin".',
    { s: SHOP },
  ),
  objective: L('Every customer sees their own orders, in their current state.', 'Mỗi khách hàng thấy đơn hàng của chính mình, đúng trạng thái hiện tại.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'edge', label: L('Open the page through CloudFront with Ben\'s session, right after Anna', 'Mở trang qua CloudFront bằng phiên của Ben, ngay sau Anna'), command: `curl -si -H "Cookie: session=$BEN" https://${SHOP}${PATH}`, run: () => curlAs('Ben', 8) },
    { id: 'direct', label: L('The same request on the load balancer', 'Vẫn yêu cầu đó trên load balancer'), command: `curl -si -H "Cookie: session=$BEN" https://origin.${SHOP}${PATH}`, run: direct },
    { id: 'log', label: L('Read the log of the app', 'Đọc log của ứng dụng'), command: `grep ${PATH} /var/log/orders-app/access.log | tail -3`, run: appLog },
    { id: 'behaviors', label: L('List the behaviors: path, cache policy, origin request policy', 'Liệt kê các behavior: đường dẫn, cache policy, origin request policy'), command: `./behaviors.sh ${DISTRIBUTION}`, run: behaviors },
    { id: 'policy', label: say('Read the cache policy {p}', 'Đọc cache policy {p}', { p: SALE.name }), command: `aws cloudfront get-cache-policy --id ${POLICY_ID} --query CachePolicy.CachePolicyConfig`, run: cachePolicy },
  ],
  fixes: [
    { id: 'forward-cookies', label: L('Forward all cookies to the origin for `/account/*`', 'Chuyển mọi cookie tới origin cho `/account/*`') },
    { id: 'cookie-in-key', label: L('Add the `session` cookie to the cache key of the policy', 'Thêm cookie `session` vào cache key của policy') },
    { id: 'invalidate', label: L('Create an invalidation for `/account/*`', 'Tạo một invalidation cho `/account/*`') },
    { id: 'caching-disabled', label: L('Attach the managed policy `CachingDisabled` to `/account/*`', 'Gắn managed policy `CachingDisabled` cho `/account/*`') },
    { id: 'app-header', label: L('Let the app send `Cache-Control: private, no-store` on account pages', 'Cho ứng dụng gửi `Cache-Control: private, no-store` trên các trang tài khoản') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the two curl calls. Which header tells you that the app did not produce the page you got?', 'Hãy so hai lệnh curl. Header nào cho biết trang bạn nhận được không phải do ứng dụng tạo ra lúc đó?'),
    L('Two questions to ask any cache: what is in the key, and how long is a copy kept? Read the policy with both in mind.', 'Hai câu cần hỏi với mọi cache: trong key có gì, và một bản được giữ bao lâu? Hãy đọc policy với cả hai câu đó trong đầu.'),
    L('A minimum TTL above 0 wins over `no-store`. For pages that belong to one person, the question is not how to cache them safely, but why to cache them at all.', 'Minimum TTL lớn hơn 0 thắng cả `no-store`. Với trang thuộc về một người, câu hỏi không phải là cache sao cho an toàn, mà là vì sao phải cache.'),
  ],
  solution: say(
    'The policy `{p}` has a minimum TTL of {m} seconds. CloudFront keeps an answer at least that long, even when the origin says `{h}`. The origin request policy forwards the session cookie, so the app builds Anna\'s page; the cache key contains no cookie, so the next customer at the same edge location gets that page as well. The more customers, the more hits, which is why it happened at busy times. Account pages need `CachingDisabled`. Take load off the origin where pages are the same for everybody, and test every new cache policy with two sessions.',
    'Policy `{p}` có minimum TTL {m} giây. CloudFront giữ một câu trả lời ít nhất chừng đó, ngay cả khi origin ghi `{h}`. Origin request policy chuyển cookie phiên đi, nên ứng dụng dựng trang của Anna; cache key không chứa cookie nào, nên khách tiếp theo ở cùng điểm biên cũng nhận trang đó. Càng đông khách càng nhiều hit, vì thế chuyện xảy ra vào lúc đông. Trang tài khoản cần `CachingDisabled`. Hãy đỡ tải cho origin ở những trang giống nhau với mọi người, và thử mọi cache policy mới bằng hai phiên khác nhau.',
    { p: SALE.name, m: SALE.min, h: HEADER },
  ),
};
