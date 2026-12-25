import { L, type LocalizedText } from '@techverse/i18n';
import { type LabConfig, type LabDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { Tier, waitedForOrigin, type Answer, type Origin, type Request, type Response } from './cache';
import { cacheTrace, kb } from './cache-scenes';

/**
 * A morning at the shop with a release in the middle. The page, its script and
 * the account data get their caching headers from the learner; a browser per
 * person and one CDN obey them. Judged is what people saw and what the origin
 * had to do.
 *
 * Simplified on purpose: one page loads one script; the script is content that
 * works only with the page of the same release; the CDN uses the URL and `Vary`
 * as its key and nothing else (many real CDNs handle `Accept-Encoding`
 * themselves); old files with a hash in their name stay available.
 */

export interface Policy {
  html: string | null;
  asset: string | null;
  account: string | null;
  /** app.3f9c1a.js instead of app.js. */
  hashed: boolean;
  vary: string | null;
  etag: boolean;
}

const MINUTE = 60;
export const RELEASE_AT = 10 * MINUTE;
const DAY = 24 * 60 * MINUTE;
export const RUSH = { visitors: 600, startsAt: 3 * 60 * MINUTE, browsers: 40 } as const;
export const LIMITS = { repeatBytes: 10_000, rushRenders: 60 } as const;
const HASH = ['3f9c1a', 'b27e04'] as const;
const SIZE = { html: 38_000, asset: 214_000, account: 1900 } as const;

interface Person {
  name: string;
  encoding: 'br' | 'identity';
  agent: string;
}

const LAN: Person = { name: 'Lan', encoding: 'br', agent: 'Firefox/140' };
const MINH: Person = { name: 'Minh', encoding: 'br', agent: 'Chrome/143' };
const KIOSK: Person = { name: 'Kiosk', encoding: 'identity', agent: 'KioskBrowser/2' };

const releaseAt = (now: number) => (now >= RELEASE_AT ? 2 : 1);

/** Bodies carry what the checks need to know: kind, release or owner, and encoding. */
export function shopOrigin(policy: Policy, renders: { html: number }): Origin {
  return (request, now): Response => {
    const encoding = (request.headers['accept-encoding'] ?? '').includes('br') ? 'br' : 'identity';
    if (request.url === '/account') {
      return { body: `account:${request.headers.cookie ?? ''}`, bytes: SIZE.account, cacheControl: policy.account, etag: null, vary: null };
    }
    const release = request.url === '/' || !policy.hashed ? releaseAt(now) : request.url.includes(HASH[0]) ? 1 : 2;
    const kind = request.url === '/' ? 'html' : 'asset';
    if (kind === 'html') renders.html += 1;
    return { body: `${kind}:r${release}:${encoding}`, bytes: SIZE[kind], cacheControl: kind === 'html' ? policy.html : policy.asset, etag: policy.etag ? `"${kind}-r${release}-${encoding}"` : null, vary: policy.vary };
  };
}

export interface Visit {
  id: string;
  person: Person;
  at: number;
  page: Answer;
  script: Answer;
  account: Answer | null;
  /** Body bytes that reached the browser. */
  bytes: number;
  htmlRelease: string;
  scriptRelease: string;
  readable: boolean;
  ownAccount: boolean;
}

/** Bytes that came over the network to the browser: nothing when it answered from its own cache. */
const received = (answer: Answer) => answer.upstream?.bytes ?? 0;

function visit(id: string, policy: Policy, browser: Tier, person: Person, now: number, withAccount: boolean): Visit {
  const headers = { 'accept-encoding': person.encoding === 'br' ? 'gzip, br' : 'identity', 'user-agent': person.agent, cookie: person.name };
  const get = (url: string): Request => ({ url, headers });
  const page = browser.handle(get('/'), now);
  const htmlRelease = page.response.body.split(':')[1] ?? '';
  // The page names the script it was built with.
  const script = browser.handle(get(policy.hashed ? `/app.${HASH[htmlRelease === 'r2' ? 1 : 0]}.js` : '/app.js'), now);
  const account = withAccount ? browser.handle(get('/account'), now) : null;
  const plain = [page, script].every((answer) => !answer.response.body.endsWith(':br'));
  return {
    id,
    person,
    at: now,
    page,
    script,
    account,
    bytes: received(page) + received(script) + (account ? received(account) : 0),
    htmlRelease,
    scriptRelease: script.response.body.split(':')[1] ?? '',
    readable: person.encoding === 'br' || plain,
    ownAccount: account === null || account.response.body === `account:${person.name}`,
  };
}

export interface Morning {
  visits: Visit[];
  /** How often the origin rendered the page during the rush. */
  rushRenders: number;
}

export function runMorning(policy: Policy): Morning {
  const renders = { html: 0 };
  const cdn = new Tier('cdn', shopOrigin(policy, renders));
  const browsers = { lan: new Tier('browser', cdn), minh: new Tier('browser', cdn), kiosk: new Tier('browser', cdn) };
  const visits = [
    visit('lan-1', policy, browsers.lan, LAN, 0, true),
    visit('minh-1', policy, browsers.minh, MINH, 2 * MINUTE, true),
    visit('kiosk', policy, browsers.kiosk, KIOSK, 4 * MINUTE, false),
    visit('lan-2', policy, browsers.lan, LAN, 20 * MINUTE, false),
    visit('minh-2', policy, browsers.minh, MINH, 25 * MINUTE, false),
  ];
  const before = renders.html;
  for (let index = 0; index < RUSH.visitors; index += 1) {
    const agent = `Browser/${index % RUSH.browsers}`;
    new Tier('browser', cdn).handle({ url: '/', headers: { 'accept-encoding': 'gzip, br', 'user-agent': agent, cookie: `guest-${index}` } }, RUSH.startsAt + index);
  }
  const rushRenders = renders.html - before;
  visits.push(visit('lan-3', policy, browsers.lan, LAN, DAY, false));
  return { visits, rushRenders };
}

// --- Trace ------------------------------------------------------------------------------------------------------

const SOURCE = (answer: Answer): LocalizedText => {
  if (!answer.upstream || answer.background) return L('browser cache', 'cache trình duyệt');
  const via = waitedForOrigin(answer) ? L('origin', 'origin') : L('CDN', 'CDN');
  return answer.verdict === 'revalidated' ? say('304 from {v}', '304 từ {v}', { v: via }) : via;
};

const time = (second: number) => `${String(9 + Math.floor(second / 3600)).padStart(2, '0')}:${String(Math.floor((second % 3600) / 60)).padStart(2, '0')}`;

const headerLines = (policy: Policy): string[] => [
  `/                   cache-control: ${policy.html ?? '(none)'}`,
  `${policy.hashed ? `/app.${HASH[0]}.js` : '/app.js'}${policy.hashed ? '      ' : '             '}cache-control: ${policy.asset ?? '(none)'}`,
  `/account            cache-control: ${policy.account ?? '(none)'}`,
  `/ and scripts       vary: ${policy.vary ?? '(none)'}`,
  `/ and scripts       etag: ${policy.etag ? 'yes' : 'no'}`,
];

const VISIT_TEXT: Record<string, LocalizedText> = {
  'lan-1': L('Lan opens the shop', 'Lan mở shop'),
  'minh-1': L('Minh opens the shop', 'Minh mở shop'),
  kiosk: L('An old kiosk without Brotli', 'Một kiosk cũ không có Brotli'),
  'lan-2': L('Lan is back, after the release', 'Lan quay lại, sau bản phát hành'),
  'minh-2': L('Minh is back, after the release', 'Minh quay lại, sau bản phát hành'),
  'lan-3': L('Lan, the next day', 'Lan, ngày hôm sau'),
};

export function morningTrace(policy: Policy): Trace {
  const morning = runMorning(policy);
  const t = cacheTrace('http-release-lab', L('A release under caching', 'Một bản phát hành khi có cache'), undefined, [
    { id: 'kiosk', kind: 'client', label: L('Kiosk', 'Kiosk'), caption: L('old browser', 'trình duyệt cũ'), position: { x: 0, y: 100 } },
  ]);
  const nodeOf = (person: Person) => person.name.toLowerCase();
  t.phase(L('09:00, release 1', '09:00, bản phát hành 1'));
  t.local('origin', { title: L('The headers you chose', 'Các header bạn đã chọn'), detail: L('Every cache on the way obeys these lines, and nothing else.', 'Mọi cache trên đường đều làm theo những dòng này, không theo gì khác.'), state: [{ id: 'headers', nodeId: 'origin', title: L('Response headers', 'Header phản hồi'), rows: headerLines(policy).map((line) => [line]) }] });

  const mixed = (entry: Visit) => entry.htmlRelease !== entry.scriptRelease;
  const outdated = (entry: Visit) => entry.at >= RELEASE_AT && entry.htmlRelease !== 'r2';
  let released = false;
  let rushShown = false;
  const showRush = () => {
    rushShown = true;
    t.phase(L('12:00, the rush', '12:00, giờ cao điểm'));
    t.hop('cdn', 'origin', {
      title: say('{n} pages rendered for {v} visitors', 'Dựng {n} trang cho {v} khách', { n: morning.rushRenders, v: RUSH.visitors }),
      detail: L('One new visitor per second for ten minutes. Whenever the CDN may not answer by itself, the origin has to build the page, even if the answer is only a 304.', 'Mỗi giây một khách mới, trong mười phút. Hễ CDN không được tự trả lời thì origin phải dựng trang, dù câu trả lời chỉ là 304.'),
      status: morning.rushRenders <= LIMITS.rushRenders ? 'success' : 'error',
      duration: 75,
      wait: Math.max(0, RUSH.startsAt * 1000 - t.now),
    });
  };
  for (const entry of morning.visits) {
    if (!released && entry.at >= RELEASE_AT) {
      released = true;
      t.phase(L('09:10, release 2 goes out', '09:10, phát hành bản 2'));
      t.local('origin', { title: L('New page, new script', 'Trang mới, script mới'), detail: L('The page of release 2 calls a function that exists only in the script of release 2.', 'Trang của bản 2 gọi một hàm chỉ có trong script của bản 2.'), wait: Math.max(0, RELEASE_AT * 1000 - t.now) });
    }
    if (!rushShown && entry.at > RUSH.startsAt) showRush();
    const node = nodeOf(entry.person);
    const problems: LocalizedText[] = [];
    if (!entry.readable) problems.push(L('The body is compressed with Brotli, which this browser cannot decode.', 'Phần thân nén bằng Brotli, thứ trình duyệt này không giải mã được.'));
    if (!entry.ownAccount) problems.push(say('The account shown belongs to {o}.', 'Tài khoản hiện ra là của {o}.', { o: entry.account?.response.body.split(':')[1] ?? '' }));
    if (mixed(entry)) problems.push(say('The page is {h} but the script is {s}: the page breaks.', 'Trang là {h} còn script là {s}: trang bị hỏng.', { h: entry.htmlRelease, s: entry.scriptRelease }));
    else if (outdated(entry)) problems.push(L('Both page and script are still from release 1.', 'Cả trang lẫn script vẫn là của bản 1.'));
    const panel: StatePanel = {
      id: 'loaded',
      nodeId: node,
      title: VISIT_TEXT[entry.id] ?? L('Visit', 'Lần ghé'),
      columns: [L('resource', 'tài nguyên'), L('content', 'nội dung'), L('answered by', 'ai trả lời'), L('received', 'đã nhận')],
      rows: [entry.page, entry.script, ...(entry.account ? [entry.account] : [])].map((answer, index) => [['/', policy.hashed ? `/app.${HASH[entry.htmlRelease === 'r2' ? 1 : 0]}.js` : '/app.js', '/account'][index] ?? '', answer.response.body, SOURCE(answer), kb(received(answer))]),
    };
    t.phase(say('{t}: {v}', '{t}: {v}', { t: entry.at >= DAY ? L('Next day', 'Hôm sau') : time(entry.at), v: VISIT_TEXT[entry.id] ?? '' }));
    t.hop('cdn', node, {
      title: problems.length > 0 ? L('Something is wrong', 'Có gì đó sai') : say('Loaded, {b} received', 'Đã tải, nhận {b}', { b: kb(entry.bytes) }),
      detail: problems[0] ?? L('Page and script belong together, and the content is meant for this person.', 'Trang và script khớp nhau, và nội dung đúng là dành cho người này.'),
      status: problems.length > 0 ? 'error' : 'delivered',
      wait: Math.max(0, entry.at * 1000 - t.now),
      state: [panel],
    });
  }
  const first = morning.visits;
  const repeat = first.find((entry) => entry.id === 'lan-3');
  const facts = {
    leaks: first.filter((entry) => !entry.ownAccount).length,
    broken: first.filter(mixed).length,
    outdated: first.filter((entry) => !mixed(entry) && outdated(entry)).length,
    unreadable: first.filter((entry) => !entry.readable).length,
    repeatBytes: repeat?.bytes ?? 0,
    rushRenders: morning.rushRenders,
  };
  const ok = facts.leaks + facts.broken + facts.outdated + facts.unreadable === 0 && facts.repeatBytes <= LIMITS.repeatBytes && facts.rushRenders <= LIMITS.rushRenders;
  return t.build(
    {
      ok,
      code: ok ? 'cached-well' : facts.leaks > 0 ? 'leaked' : facts.broken + facts.outdated > 0 ? 'stale-release' : facts.unreadable > 0 ? 'wrong-variant' : 'inefficient',
      summary: say('Wrong accounts: {l}. Broken or old pages after the release: {b}. Unreadable: {u}. Next-day visit: {r}. Pages rendered in the rush: {n}.', 'Sai tài khoản: {l}. Trang hỏng hoặc cũ sau khi phát hành: {b}. Không đọc được: {u}. Lần ghé hôm sau: {r}. Số trang dựng trong giờ cao điểm: {n}.', { l: facts.leaks, b: facts.broken + facts.outdated, u: facts.unreadable, r: kb(facts.repeatBytes), n: facts.rushRenders }),
    },
    facts,
  );
}

// --- Lab ------------------------------------------------------------------------------------------------------------

const header = (value: unknown): string | null => (typeof value === 'string' && value !== 'none' ? value : null);

export const labPolicy = (config: LabConfig): Policy => ({
  html: header(config.html),
  asset: header(config.asset),
  account: header(config.account),
  hashed: config.hashed === true,
  vary: header(config.vary),
  etag: config.etag === true,
});

const choice = (value: string) => ({ value, label: L(`\`${value}\``, `\`${value}\``) });

export const releaseLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Nobody sees another person’s data, everyone gets the new release complete, every browser can read what it receives, the next visit costs at most 10 KB, and the origin renders at most 60 pages in the rush.',
    'Không ai thấy dữ liệu của người khác, ai cũng nhận trọn bản phát hành mới, trình duyệt nào cũng đọc được thứ mình nhận, lần ghé sau tốn tối đa 10 KB, và origin dựng không quá 60 trang trong giờ cao điểm.',
  ),
  brief: L(
    'The shop has put a CDN in front of its servers and given everything generous caching times. Now support is busy. You choose the headers of three resources: the page `/`, its script, and `/account`, which depends on the cookie. The lab plays a morning: visits at 09:00, a release at 09:10, visits after it, 600 new visitors from 12:00, and Lan again the next day. The browser cache and the CDN follow RFC 9111. Think about each resource on its own: who may keep it, how long is it true, and how does anyone find out that it has changed?',
    'Shop vừa đặt một CDN trước các máy chủ và cho mọi thứ thời gian cache rộng rãi. Giờ thì bộ phận hỗ trợ bận túi bụi. Bạn chọn header cho ba tài nguyên: trang `/`, script của nó, và `/account`, vốn phụ thuộc vào cookie. Phòng lab chạy lại một buổi sáng: các lần ghé lúc 09:00, một bản phát hành lúc 09:10, các lần ghé sau đó, 600 khách mới từ 12:00, và Lan quay lại hôm sau. Cache trình duyệt và CDN làm theo RFC 9111. Hãy nghĩ riêng cho từng tài nguyên: ai được giữ nó, nó đúng trong bao lâu, và làm sao biết là nó đã thay đổi?',
  ),
  params: [
    { id: 'html', kind: 'select', label: L('`Cache-Control` of the page', '`Cache-Control` của trang'), options: [choice('public, max-age=86400'), choice('no-store'), choice('no-cache'), choice('public, max-age=0, s-maxage=60')], default: 'public, max-age=86400' },
    { id: 'hashed', kind: 'toggle', label: L('Put a content hash in the name of the script', 'Đưa hash của nội dung vào tên script'), help: L('`app.3f9c1a.js` instead of `app.js`: every release has a URL of its own.', '`app.3f9c1a.js` thay vì `app.js`: mỗi bản phát hành có URL riêng.'), default: false },
    { id: 'asset', kind: 'select', label: L('`Cache-Control` of the script', '`Cache-Control` của script'), options: [choice('no-store'), choice('public, max-age=3600'), choice('public, max-age=31536000, immutable')], default: 'public, max-age=3600' },
    { id: 'account', kind: 'select', label: L('`Cache-Control` of `/account`', '`Cache-Control` của `/account`'), options: [choice('public, max-age=300'), choice('private, max-age=300'), choice('no-store')], default: 'public, max-age=300' },
    { id: 'vary', kind: 'select', label: L('`Vary` on page and script', '`Vary` trên trang và script'), options: [{ value: 'none', label: L('No header', 'Không có header') }, choice('Accept-Encoding'), choice('Accept-Encoding, User-Agent')], default: 'none' },
    { id: 'etag', kind: 'toggle', label: L('Send an `ETag` with page and script', 'Gửi `ETag` kèm trang và script'), default: false },
  ],
  simulate: (config) => morningTrace(labPolicy(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const value = (name: string) => Number(facts[name]);
    return [
      { id: 'private', label: L('Nobody sees another person’s account', 'Không ai thấy tài khoản của người khác'), passed: value('leaks') === 0, detail: say('Visits with a foreign account: {n}.', 'Số lần ghé thấy tài khoản người khác: {n}.', { n: value('leaks') }) },
      { id: 'release', label: L('After the release everyone has the new page with the new script', 'Sau bản phát hành, ai cũng có trang mới kèm script mới'), passed: value('broken') + value('outdated') === 0, detail: say('Page and script from different releases: {b}. Both still old: {o}.', 'Trang và script khác bản phát hành: {b}. Cả hai vẫn cũ: {o}.', { b: value('broken'), o: value('outdated') }) },
      { id: 'readable', label: L('Every browser can decode what it gets', 'Trình duyệt nào cũng giải mã được thứ mình nhận'), passed: value('unreadable') === 0, detail: say('Visits with an unreadable body: {n}. The CDN gives one stored variant to everybody unless the response names the header that chose it.', 'Số lần ghé nhận phần thân không đọc được: {n}. CDN đưa một biến thể đã lưu cho tất cả, trừ khi phản hồi nêu tên header đã chọn ra nó.', { n: value('unreadable') }) },
      { id: 'repeat', label: L('Lan’s visit the next day costs at most 10 KB', 'Lần ghé hôm sau của Lan tốn tối đa 10 KB'), passed: value('repeatBytes') <= LIMITS.repeatBytes, detail: say('Received: {b}. Nothing has changed since her last visit.', 'Đã nhận: {b}. Không có gì thay đổi từ lần ghé trước.', { b: kb(value('repeatBytes')) }) },
      { id: 'rush', label: L('The origin renders at most 60 pages for 600 visitors', 'Origin dựng tối đa 60 trang cho 600 khách'), passed: value('rushRenders') <= LIMITS.rushRenders, detail: say('Rendered: {n}.', 'Đã dựng: {n}.', { n: num(String(value('rushRenders'))) }) },
    ];
  },
};
