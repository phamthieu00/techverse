import { L, same } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { ALIAS_TTL, createEdge, detection, drawRequest, edgeStage, ERROR_TTL, finishEdge, HEALTH_PATH, OPTIMIZED, ORIGIN_NAME, primaryAnswer, recovery, seconds, type FailoverSetup, type Origin } from './edge';

/**
 * Visualization: a deployment that visitors do not see for a day, an origin
 * that fails behind a cache, and a failover that waits for a health check
 * that never fails.
 */

const DEPLOY = 3600;

/** `app.js` changes its content with the release; `app.<hash>.js` changes its name. */
const release: Origin = (at, { path }) => {
  const version = at < DEPLOY ? 41 : 42;
  if (path === '/assets/app.js') return { status: 200, body: `/* release ${version} */` };
  if (path === '/assets/app.9f3c.js') return { status: 200, body: '/* release 42 */', cacheControl: 'public, max-age=31536000, immutable' };
  return { status: 404, body: 'Not Found' };
};

export function staleAssetScenario(): Trace {
  const t = edgeStage('cloud-edge-stale-asset', L('A release that nobody sees', 'Một bản phát hành không ai thấy'), ['anna', 'ben', 'edge', 'origin']);
  const edge = createEdge(OPTIMIZED, release);
  const asset = { path: '/assets/app.js' };
  t.phase(L('09:00, release 41', '09:00, bản phát hành 41'));
  drawRequest(t, 'anna', asset, edge.get(0, asset), { title: same('GET /assets/app.js'), detail: L('The first request at this edge location.', 'Yêu cầu đầu tiên ở điểm biên này.'), answer: L('A miss. The origin sent no `Cache-Control`, so the default TTL of the managed policy CachingOptimized applies: 24 hours.', 'Một lần miss. Origin không gửi `Cache-Control`, nên default TTL của managed policy CachingOptimized được áp dụng: 24 giờ.') });
  drawRequest(t, 'ben', asset, edge.get(300, asset), { title: same('GET /assets/app.js'), detail: L('Five minutes later, another visitor nearby.', 'Năm phút sau, một khách khác ở gần đó.'), answer: L('A hit. The cache key is the host name and the path; who asks does not matter. The origin did not notice this request.', 'Một lần hit. Cache key là tên host và đường dẫn; ai hỏi không quan trọng. Origin không hề biết tới yêu cầu này.') });
  t.phase(L('10:00, release 42 is deployed', '10:00, triển khai bản 42'));
  t.local('origin', { title: L('New content, same name', 'Nội dung mới, tên cũ'), detail: L('The servers have the new file. CloudFront is not told, and does not ask.', 'Các máy chủ đã có file mới. Không ai báo cho CloudFront, và nó cũng không hỏi.') });
  const old = edge.get(DEPLOY + 60, asset);
  drawRequest(t, 'anna', asset, old, { title: same('GET /assets/app.js'), detail: L('One minute after the deployment.', 'Một phút sau khi triển khai.'), answer: say('Release 41, {a} seconds old, and good for almost another day. An invalidation of `/assets/*` would clear the edge, but not the browsers that have the file already.', 'Bản 41, đã {a} giây tuổi, và còn hạn gần một ngày nữa. Một lệnh invalidation cho `/assets/*` sẽ xoá ở biên, nhưng không xoá trong các trình duyệt đã có file.', { a: old.age }), bad: true });
  t.phase(L('The same release with versioned names', 'Vẫn bản đó, với tên có phiên bản'));
  const versioned = { path: '/assets/app.9f3c.js' };
  drawRequest(t, 'anna', versioned, edge.get(DEPLOY + 120, versioned), { title: same('GET /assets/app.9f3c.js'), detail: L('The build puts a hash of the content into the name, and the page refers to the new name.', 'Bước build đưa hash của nội dung vào tên, và trang HTML trỏ tới tên mới.'), answer: L('A new name is a new key, so nothing old can be found under it. The file may be cached for a year, and a rollback simply refers to the old name again.', 'Tên mới là key mới, nên không thể tìm thấy thứ gì cũ dưới nó. File này có thể được cache cả năm, và rollback chỉ là trỏ lại tên cũ.') });
  t.phase(undefined);
  return finishEdge(t, { ok: true, code: 'versioned', summary: L('Change the name when the content changes, and let only the page that mentions the name expire quickly.', 'Đổi tên khi nội dung đổi, và chỉ để trang nhắc tới tên đó hết hạn nhanh.') }, { staleAge: old.age, body: old.body });
}

const OUTAGE = { from: 100, to: 160 };
const flaky: Origin = (at, { path }) => {
  if (at >= OUTAGE.from && at < OUTAGE.to) return { status: 503, body: 'Service Unavailable' };
  return { status: 200, body: path === '/' ? 'Welcome to shop.example' : 'Gift cards', cacheControl: 'public, s-maxage=60' };
};

export function originErrorScenario(): Trace {
  const t = edgeStage('cloud-edge-origin-errors', L('The origin fails for a minute', 'Origin lỗi trong một phút'), ['anna', 'ben', 'edge', 'origin']);
  const edge = createEdge(OPTIMIZED, flaky);
  const home = { path: '/' };
  const gifts = { path: '/gift-cards' };
  edge.get(30, home);
  t.phase(L('The origin is down', 'Origin ngừng hoạt động'));
  drawRequest(t, 'anna', home, edge.get(105, home), { title: same('GET /'), detail: L('The home page was cached for 60 seconds and has just expired.', 'Trang chủ được cache 60 giây và vừa hết hạn.'), answer: say('Anna gets the expired page instead of an error. For the next {e} seconds CloudFront does not even ask again.', 'Anna nhận trang đã hết hạn thay vì một lỗi. Trong {e} giây tiếp theo CloudFront còn không hỏi lại.', { e: ERROR_TTL }) });
  drawRequest(t, 'ben', gifts, edge.get(155, gifts), { title: same('GET /gift-cards'), detail: L('Nobody has opened this page here before.', 'Chưa ai mở trang này ở đây.'), answer: L('There is no old copy to fall back on, so Ben gets the error, and the error goes into the cache.', 'Không có bản cũ nào để dùng tạm, nên Ben nhận lỗi, và lỗi đó đi vào cache.'), bad: true });
  t.phase(L('The origin is back', 'Origin đã trở lại'));
  const cached = edge.get(162, gifts);
  drawRequest(t, 'ben', gifts, cached, { title: L('Ben tries again', 'Ben thử lại'), detail: L('The origin recovered two seconds ago.', 'Origin đã hồi phục hai giây trước.'), answer: say('Still the cached 503. The error caching minimum TTL is {e} seconds by default. Raise it to five minutes, and every short failure lasts five minutes.', 'Vẫn là 503 trong cache. Error caching minimum TTL mặc định là {e} giây. Tăng nó lên năm phút, và mỗi lỗi ngắn sẽ kéo dài năm phút.', { e: ERROR_TTL }), bad: true });
  drawRequest(t, 'ben', gifts, edge.get(166, gifts), { title: L('A few seconds later', 'Vài giây sau'), detail: L('The cached error has expired.', 'Lỗi trong cache đã hết hạn.'), answer: L('A normal page again.', 'Lại là một trang bình thường.') });
  t.phase(undefined);
  return finishEdge(t, { ok: true, code: 'recovered', summary: L('A cache hides short failures of pages it knows and prolongs those of pages it does not.', 'Cache che được lỗi ngắn của những trang nó đã biết và kéo dài lỗi của những trang nó chưa biết.') }, { cachedError: cached.status });
}

export function failoverScenario(): Trace {
  const t = edgeStage('cloud-edge-no-failover', L('The failover that never happens', 'Lần failover không bao giờ tới'), ['anna', 'edge', 'dns', 'primary', 'secondary', 'checker']);
  const shallow: FailoverSetup = { source: 'ping', interval: 30, threshold: 3, ttl: 60 };
  const deep: FailoverSetup = { ...shallow, source: 'checkout' };
  t.phase(L('Before', 'Trước đó'));
  t.hop('edge', 'dns', { title: say('Who is {n}?', '{n} là ai?', { n: ORIGIN_NAME }), detail: L('Two failover records share the name: primary in eu-west-1, secondary in eu-central-1. The primary has a health check.', 'Hai bản ghi failover dùng chung cái tên: primary ở eu-west-1, secondary ở eu-central-1. Bản ghi primary có một health check.') });
  t.phase(L('The database of the primary Region is gone', 'Cơ sở dữ liệu ở Region chính không còn'));
  t.hop('anna', 'edge', { title: same('GET /checkout'), detail: L('Not cacheable, so every request goes to the origin.', 'Không cache được, nên yêu cầu nào cũng tới origin.') });
  t.hop('edge', 'primary', { status: 'error', title: same(`${primaryAnswer('/checkout')} Internal Server Error`), detail: L('The web servers run. Whatever needs the database fails.', 'Các máy chủ web vẫn chạy. Mọi thứ cần cơ sở dữ liệu đều lỗi.') });
  t.hop('checker', 'primary', { title: same(`GET ${HEALTH_PATH.ping}: ${primaryAnswer(HEALTH_PATH.ping)}`), detail: L('The health check asks for a page that only proves that the process runs.', 'Health check hỏi một trang chỉ chứng minh rằng tiến trình còn chạy.') });
  t.hop('checker', 'dns', { status: 'error', title: L('Healthy', 'Healthy'), detail: L('Route 53 keeps answering with the primary. The standby Region is up, paid for, and idle.', 'Route 53 vẫn trả lời bằng primary. Region dự phòng đang chạy, đang tốn tiền, và ngồi không.') });
  t.local('dns', {
    status: 'error',
    title: say('Failover after: {x}', 'Failover sau: {x}', { x: seconds(recovery(shallow)) }),
    detail: say('With a check of `{p}`, which reads one row through the same code as a real order, it would take {d} s to notice and up to {t} s more until the last cached DNS answer is gone. Evaluate target health on an alias record would not have helped: the load balancer uses `/ping` as well.', 'Với một health check gọi `{p}`, trang đọc một dòng dữ liệu qua chính đoạn mã của một đơn hàng thật, sẽ mất {d} giây để nhận ra và tối đa thêm {t} giây cho tới khi câu trả lời DNS cuối cùng trong cache biến mất. Evaluate target health trên bản ghi alias cũng không giúp gì: load balancer cũng dùng `/ping`.', { p: HEALTH_PATH.checkout, d: detection(deep) ?? 0, t: ALIAS_TTL }),
  });
  t.phase(undefined);
  return finishEdge(t, { ok: false, code: 'no-failover', summary: L('Customers get errors while a working Region stands by, because the health check looks at the wrong thing.', 'Khách hàng nhận lỗi trong khi một Region chạy tốt đứng chờ, vì health check nhìn nhầm chỗ.') }, { withDeepCheck: recovery(deep) ?? -1 });
}
