import { L, same, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { percent } from '../cost-observatory/observatory';
import { answerPanel, answerTtl, createEdge, detection, DISABLED, edgeStage, finishEdge, flapsOn, HEALTH_PATH, OPTIMIZED, ORIGIN_NAME, primaryAnswer, recovery, seconds, USE_ORIGIN, type CachePolicy, type FailoverSetup, type HealthSource, type Origin } from './edge';

/**
 * Lab: put CloudFront and DNS failover in front of the shop. The settings are
 * tested with four events: two customers at the same moment, a release, a
 * short network blip and the loss of a database.
 */

export const MAX_STALE = 60;
export const MIN_HIT_RATIO = 0.9;
export const MAX_RECOVERY = 90;
export const BLIP = 12;

type AccountPolicy = 'optimized' | 'shield' | 'use-origin' | 'disabled';
type Html = 'none' | 'no-store' | 'short';

const ACCOUNT_POLICY: Record<AccountPolicy, CachePolicy> = {
  optimized: OPTIMIZED,
  shield: { name: 'shop-shield', min: 60, default: 60, max: 60, cookieInKey: false },
  'use-origin': USE_ORIGIN,
  disabled: DISABLED,
};
/** Home page and assets: like CachingOptimized, but `no-store` is respected. */
const PAGES: CachePolicy = { ...OPTIMIZED, name: 'shop-pages', min: 0 };
const HTML_HEADER: Record<Html, string | undefined> = { none: undefined, 'no-store': 'no-store', short: 'public, s-maxage=60' };

const accountPage: Origin = (_, { session }) => ({ status: 200, body: `Orders of ${session ?? 'nobody'}`, cacheControl: 'private, no-store' });

/** Pages and assets of the shop; release 2 goes live at `deployAt`. */
function shop(html: Html, versioned: boolean, deployAt: number): Origin {
  return (at, { path }) => {
    const release = at < deployAt ? 1 : 2;
    if (path === '/') {
      const cacheControl = HTML_HEADER[html];
      return { status: 200, body: versioned ? `/assets/app.${release}.js` : '/assets/app.js', ...(cacheControl ? { cacheControl } : {}) };
    }
    const named = /app\.(\d)\.js$/.exec(path)?.[1];
    return { status: 200, body: `release ${named ?? release}`, ...(versioned ? { cacheControl: 'public, max-age=31536000, immutable' } : {}) };
  };
}

const HORIZON = 7200;

/** Seconds after a release until a new visitor gets it, looking at most two hours ahead. */
function staleFor(html: Html, versioned: boolean): number {
  const deployAt = 100;
  const edge = createEdge(PAGES, shop(html, versioned, deployAt));
  const visit = (at: number) => edge.get(at, { path: edge.get(at, { path: '/' }).body }).body;
  visit(deployAt - 1);
  for (let after = 0; after < HORIZON; after += 1) if (visit(deployAt + after) === 'release 2') return after;
  return HORIZON;
}

/** Share of requests answered at the edge: ten visits a second for ten minutes. */
function hitRatio(html: Html, versioned: boolean): number {
  const edge = createEdge(PAGES, shop(html, versioned, Number.POSITIVE_INFINITY));
  let hits = 0;
  const visits = 6000;
  for (let visit = 0; visit < visits; visit += 1) {
    const page = edge.get(visit / 10, { path: '/' });
    const asset = edge.get(visit / 10, { path: page.body });
    hits += Number(!page.fromOrigin) + Number(!asset.fromOrigin);
  }
  return hits / (visits * 2);
}

const staleText = (value: number): LocalizedText => (value >= HORIZON ? L('more than two hours', 'hơn hai giờ') : seconds(value));

export const edgeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Nobody ever sees another customer\'s page. A release reaches new visitors within {s} s while the edge answers at least {h} of the traffic. A lost database moves the shop to the second Region within {r} s, and a {b} s blip does not.',
    'Không ai nhìn thấy trang của khách khác. Một bản phát hành tới khách mới trong vòng {s} giây, trong khi biên trả lời ít nhất {h} lưu lượng. Mất cơ sở dữ liệu thì cửa hàng chuyển sang Region thứ hai trong vòng {r} giây, còn một trục trặc {b} giây thì không.',
    { s: MAX_STALE, h: percent(MIN_HIT_RATIO, 0), r: MAX_RECOVERY, b: BLIP },
  ),
  brief: say(
    '`shop.example` gets a CloudFront distribution. Its origin is `{o}`, a name with two Route 53 failover records: a load balancer in eu-west-1 and a standby in eu-central-1. The behavior `/account*` forwards all cookies to the app, and the app answers with `Cache-Control: private, no-store`. Home page and assets use the policy `shop-pages`: minimum TTL 0, default TTL 24 hours, no cookies in the key. In the web servers, `/ping` answers 200 as long as the process runs; `/health/checkout` also reads a row from the database. The target groups check `/ping`. Choose cache policy, headers, file names and the DNS failover, then see what two customers, a release, a blip and an outage do to it.',
    '`shop.example` có một distribution CloudFront. Origin của nó là `{o}`, một cái tên có hai bản ghi failover trong Route 53: một load balancer ở eu-west-1 và một bản dự phòng ở eu-central-1. Behavior `/account*` chuyển mọi cookie tới ứng dụng, và ứng dụng trả lời với `Cache-Control: private, no-store`. Trang chủ và asset dùng policy `shop-pages`: minimum TTL 0, default TTL 24 giờ, không có cookie trong key. Trên các máy chủ web, `/ping` trả về 200 miễn là tiến trình còn chạy; `/health/checkout` còn đọc một dòng từ cơ sở dữ liệu. Các target group kiểm tra `/ping`. Hãy chọn cache policy, header, tên file và cách failover DNS, rồi xem hai khách hàng, một bản phát hành, một trục trặc ngắn và một sự cố làm gì với nó.',
    { o: ORIGIN_NAME },
  ),
  params: [
    {
      id: 'account',
      kind: 'select',
      label: L('Cache policy for /account*', 'Cache policy cho /account*'),
      options: [
        { value: 'optimized', label: L('CachingOptimized: minimum TTL 1 s, no cookies in the key', 'CachingOptimized: minimum TTL 1 giây, không có cookie trong key') },
        { value: 'shield', label: L('own policy: TTL 60 s, no cookies in the key', 'policy tự viết: TTL 60 giây, không có cookie trong key') },
        { value: 'use-origin', label: L('UseOriginCacheControlHeaders: minimum TTL 0, all cookies in the key', 'UseOriginCacheControlHeaders: minimum TTL 0, mọi cookie trong key') },
        { value: 'disabled', label: same('CachingDisabled') },
      ],
      default: 'optimized',
    },
    {
      id: 'html',
      kind: 'select',
      label: L('Cache-Control of the home page', 'Cache-Control của trang chủ'),
      options: [
        { value: 'none', label: L('not sent', 'không gửi') },
        { value: 'short', label: same('public, s-maxage=60') },
        { value: 'no-store', label: same('no-store') },
      ],
      default: 'none',
    },
    { id: 'versioned', kind: 'toggle', label: L('Content hash in asset names, cached for a year', 'Hash nội dung trong tên asset, cache cả năm'), default: false },
    {
      id: 'source',
      kind: 'select',
      label: L('How Route 53 judges the primary', 'Route 53 đánh giá primary bằng cách nào'),
      options: [
        { value: 'target-health', label: L('alias record with Evaluate target health', 'bản ghi alias có Evaluate target health') },
        { value: 'ping', label: L('health check of /ping', 'health check gọi /ping') },
        { value: 'checkout', label: L('health check of /health/checkout', 'health check gọi /health/checkout') },
      ],
      default: 'target-health',
    },
    {
      id: 'checks',
      kind: 'select',
      label: L('Failed checks before it is unhealthy', 'Số lần kiểm tra lỗi trước khi bị coi là unhealthy'),
      options: [
        { value: '30x3', label: L('3 in a row, every 30 s', '3 lần liên tiếp, mỗi 30 giây') },
        { value: '10x3', label: L('3 in a row, every 10 s', '3 lần liên tiếp, mỗi 10 giây') },
        { value: '10x1', label: L('1, every 10 s', '1 lần, mỗi 10 giây') },
      ],
      default: '30x3',
    },
    { id: 'ttl', kind: 'number', label: L('TTL of the failover records (not for alias records)', 'TTL của các bản ghi failover (không áp dụng cho alias)'), min: 10, max: 3600, step: 10, unit: 's', default: 300 },
  ],
  simulate(config): Trace {
    const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
    const policy = ACCOUNT_POLICY[pick<AccountPolicy>(config.account, ['optimized', 'shield', 'use-origin', 'disabled'], 'optimized')];
    const html = pick<Html>(config.html, ['none', 'short', 'no-store'], 'none');
    const versioned = config.versioned === true;
    const checks = pick(config.checks, ['30x3', '10x3', '10x1'] as const, '30x3');
    const setup: FailoverSetup = {
      source: pick<HealthSource>(config.source, ['target-health', 'ping', 'checkout'], 'target-health'),
      interval: checks === '30x3' ? 30 : 10,
      threshold: checks === '10x1' ? 1 : 3,
      ttl: typeof config.ttl === 'number' && Number.isFinite(config.ttl) ? Math.min(3600, Math.max(10, Math.round(config.ttl))) : 300,
    };

    const t = edgeStage('cloud-edge-lab', L('Four events at the edge', 'Bốn sự kiện ở biên'), ['anna', 'ben', 'edge', 'dns', 'primary', 'secondary', 'checker']);
    t.phase(L('Two customers, half a second apart', 'Hai khách hàng, cách nhau nửa giây'));
    const accounts = createEdge(policy, accountPage);
    const anna = accounts.get(0, { path: '/account', session: 'Anna' });
    const ben = accounts.get(0.5, { path: '/account', session: 'Ben' });
    const leak = ben.body !== 'Orders of Ben';
    t.hop('anna', 'edge', { title: same('GET /account'), detail: say('The policy {p} decides what the key contains.', 'Policy {p} quyết định key chứa những gì.', { p: policy.name }) });
    t.hop('edge', 'primary', { title: same('GET /account'), detail: L('Forwarded with Anna\'s session cookie. The answer says `private, no-store`.', 'Được chuyển đi kèm cookie phiên của Anna. Câu trả lời ghi `private, no-store`.') });
    t.hop('edge', 'anna', { title: same(`${anna.status} · ${anna.xCache}`), detail: L('Her own orders.', 'Đơn hàng của chính cô.'), state: [answerPanel('anna', anna)] });
    t.hop('edge', 'ben', {
      status: leak ? 'error' : 'delivered',
      title: same(`${ben.status} · ${ben.xCache}`),
      detail: leak ? say('Ben reads Anna\'s orders. The minimum TTL of {m} s overrules `no-store`, and the key does not know who is asking.', 'Ben đọc được đơn hàng của Anna. Minimum TTL {m} giây lấn át `no-store`, và key không biết ai đang hỏi.', { m: policy.min }) : L('His own orders, straight from the app.', 'Đơn hàng của chính anh, lấy thẳng từ ứng dụng.'),
      state: [answerPanel('ben', ben)],
    });

    t.phase(L('A release', 'Một bản phát hành'));
    const stale = staleFor(html, versioned);
    const ratio = hitRatio(html, versioned);
    t.hop('edge', 'anna', { status: stale <= MAX_STALE ? 'delivered' : 'error', title: say('Old release for {s}', 'Bản cũ trong {s}', { s: staleText(stale) }), detail: stale <= MAX_STALE ? L('The home page is asked for again soon, and it names the files of the new release.', 'Trang chủ sớm được hỏi lại, và nó gọi tên các file của bản mới.') : versioned ? L('The new files have new names, but the cached home page still mentions the old ones.', 'Các file mới có tên mới, nhưng trang chủ trong cache vẫn nhắc tới tên cũ.') : L('`app.js` keeps its name, so the edge keeps serving the copy it has.', '`app.js` giữ nguyên tên, nên biên cứ phục vụ bản nó đang có.') });
    t.hop('edge', 'primary', { status: ratio >= MIN_HIT_RATIO ? 'delivered' : 'error', title: say('{h} answered at the edge', '{h} được trả lời ở biên', { h: percent(ratio) }), detail: ratio >= MIN_HIT_RATIO ? L('The load balancer sees only a trickle.', 'Load balancer chỉ thấy một dòng nhỏ giọt.') : L('Every view of the home page travels to the load balancer. On sale day that is what falls over first.', 'Mỗi lượt xem trang chủ đều đi tới load balancer. Vào ngày giảm giá, đó là thứ gục trước tiên.') });

    t.phase(say('A blip of {b} s', 'Một trục trặc {b} giây', { b: BLIP }));
    const flaps = flapsOn(setup, BLIP);
    t.hop('checker', 'primary', { status: flaps ? 'error' : 'info', title: say('No answer for {b} s', 'Không có câu trả lời trong {b} giây', { b: BLIP }), detail: flaps ? L('One missed check is enough, so the shop moves to another Region and back for nothing. Customers lose their sessions twice.', 'Lỡ một lần kiểm tra là đủ, nên cửa hàng chuyển sang Region khác rồi quay về mà chẳng để làm gì. Khách mất phiên hai lần.') : L('Too short to change the verdict.', 'Quá ngắn để thay đổi kết luận.') });

    t.phase(L('The primary database is gone', 'Cơ sở dữ liệu chính không còn'));
    const path = HEALTH_PATH[setup.source];
    const detected = detection(setup);
    const recovered = recovery(setup);
    t.hop('checker', 'primary', { status: detected === undefined ? 'error' : 'delivered', title: same(`GET ${path}: ${primaryAnswer(path)}`), detail: setup.source === 'target-health' ? L('Evaluate target health repeats what the load balancer thinks, and the load balancer asks `/ping`.', 'Evaluate target health lặp lại điều load balancer nghĩ, mà load balancer thì hỏi `/ping`.') : L('What the health checkers see.', 'Những gì các bộ health check nhìn thấy.') });
    if (detected === undefined) {
      t.hop('edge', 'primary', { status: 'error', title: same('500 Internal Server Error'), detail: L('Every checkout fails, and Route 53 calls the primary healthy.', 'Lần thanh toán nào cũng lỗi, còn Route 53 gọi primary là healthy.') });
    } else {
      t.hop('checker', 'dns', { title: say('Unhealthy after {d} s', 'Unhealthy sau {d} giây', { d: detected }), detail: say('From now on {o} resolves to the secondary. Answers already given live on for up to {t} s.', 'Từ giờ {o} phân giải ra bản dự phòng. Các câu trả lời đã phát ra còn sống tối đa {t} giây.', { o: ORIGIN_NAME, t: answerTtl(setup) }) });
      t.hop('edge', 'secondary', { status: (recovered ?? Infinity) <= MAX_RECOVERY ? 'success' : 'error', title: say('Orders again after {r}', 'Lại nhận đơn hàng sau {r}', { r: seconds(recovered) }), detail: L('The standby Region takes over.', 'Region dự phòng tiếp quản.') });
    }
    t.phase(undefined);
    const ok = !leak && stale <= MAX_STALE && ratio >= MIN_HIT_RATIO && !flaps && recovered !== undefined && recovered <= MAX_RECOVERY;
    return finishEdge(
      t,
      { ok, code: ok ? 'ready' : leak ? 'leak' : 'not-ready', summary: ok ? L('The edge is fast where pages are public, silent where they are private, and it knows when to leave a Region.', 'Biên trả lời nhanh với trang công khai, đứng ngoài với trang riêng tư, và biết khi nào cần rời một Region.') : leak ? L('A customer has seen the orders of another customer.', 'Một khách hàng đã nhìn thấy đơn hàng của khách khác.') : L('At least one event goes badly.', 'Ít nhất một sự kiện diễn ra không ổn.') },
      { leak, stale, ratio, flaps, recovery: recovered ?? -1 },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const fact = (name: string) => Number(trace.facts?.[name] ?? 0);
    const recovered = fact('recovery');
    return [
      { id: 'no-leak', label: L('Ben sees his own account page', 'Ben thấy trang tài khoản của chính mình'), passed: trace.facts?.leak === false },
      { id: 'fresh', label: say('A release reaches new visitors within {s} s', 'Bản phát hành tới khách mới trong vòng {s} giây', { s: MAX_STALE }), passed: fact('stale') <= MAX_STALE, detail: staleText(fact('stale')) },
      { id: 'hit-ratio', label: say('The edge answers at least {h} of home page and asset requests', 'Biên trả lời ít nhất {h} yêu cầu trang chủ và asset', { h: percent(MIN_HIT_RATIO, 0) }), passed: fact('ratio') >= MIN_HIT_RATIO, detail: percent(fact('ratio')) },
      { id: 'steady', label: say('A blip of {b} s causes no failover', 'Trục trặc {b} giây không gây failover', { b: BLIP }), passed: trace.facts?.flaps === false },
      { id: 'failover', label: say('Without its database, the primary is replaced within {r} s', 'Khi mất cơ sở dữ liệu, primary được thay trong vòng {r} giây', { r: MAX_RECOVERY }), passed: recovered >= 0 && recovered <= MAX_RECOVERY, detail: seconds(recovered < 0 ? undefined : recovered) },
    ];
  },
};
