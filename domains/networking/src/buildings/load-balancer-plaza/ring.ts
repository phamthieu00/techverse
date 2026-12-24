import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * A deterministic model of an nginx cache tier: one `upstream` in front of
 * four cache nodes, and a fifth node added during the evening peak. The model
 * replays the same 30,000 requests (10,000 URLs, three requests each, in a
 * seeded shuffled order) against four nodes and then against five, and
 * measures three things a cache tier cares about: does each URL always reach
 * the same node, how many URLs change node when one is added, and how even
 * the load is.
 *
 * Simplified on purpose: every URL is equally popular, every request costs the
 * same, `least_conn` runs on a 1-tick clock with seeded service times, and the
 * hash is FNV-1a with a murmur finaliser rather than nginx's CRC32 (the
 * distribution properties are what matter, not the exact bucket of a key).
 * nginx's `consistent` (ketama) fixes the ring at 160 points per unit of
 * weight; the lab lets you choose the number of points to see why.
 */

export type Algorithm = 'round-robin' | 'least-conn' | 'hash' | 'consistent';

export interface RingPolicy {
  algorithm: Algorithm;
  /** Points on the ring per server, for `consistent` only. */
  points: number;
}

export const TIER = {
  urls: 10_000,
  requestsPerUrl: 3,
  before: 4,
  after: 5,
  seed: 0x10ad_ba1a,
} as const;

export const CACHE_ADDR = (node: number) => `10.30.0.${10 + node}:80`;

/** FNV-1a over the string, then the murmur3 finaliser so nearby strings spread over the whole 32-bit space. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** mulberry32: a small seeded PRNG, so the request order is shuffled the same way on every run. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const urlOf = (index: number) => `/img/${index}.webp`;

/** The request sequence: every URL three times, shuffled once with a fixed seed. */
export const REQUESTS: readonly number[] = (() => {
  const list: number[] = [];
  for (let round = 0; round < TIER.requestsPerUrl; round += 1) for (let url = 0; url < TIER.urls; url += 1) list.push(url);
  const random = prng(TIER.seed);
  for (let index = list.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [list[index], list[other]] = [list[other] ?? 0, list[index] ?? 0];
  }
  return list;
})();

const URL_HASH: readonly number[] = Array.from({ length: TIER.urls }, (_, index) => hash32(urlOf(index)));

export interface Ring {
  hashes: number[];
  owners: number[];
}

/** Each server contributes `points` positions, named `<address>-<i>` the way ketama names them. */
export function buildRing(nodes: number, points: number): Ring {
  const entries: [number, number][] = [];
  for (let node = 0; node < nodes; node += 1) {
    for (let point = 0; point < points; point += 1) entries.push([hash32(`${CACHE_ADDR(node + 1)}-${point}`), node]);
  }
  entries.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { hashes: entries.map((entry) => entry[0]), owners: entries.map((entry) => entry[1]) };
}

/** The first point at or after the key's hash, wrapping around to the start. */
export function ringLookup(ring: Ring, hash: number): number {
  let low = 0;
  let high = ring.hashes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((ring.hashes[mid] ?? 0) < hash) low = mid + 1;
    else high = mid;
  }
  return ring.owners[low === ring.hashes.length ? 0 : low] ?? 0;
}

export interface Placement {
  nodes: number;
  /** Requests served by each node. */
  requests: number[];
  /** For each URL, the node that served each of its requests, in order. */
  servedBy: number[][];
  /** Share of points on the ring per node, `consistent` only. */
  ringShare: number[] | null;
}

export function place(policy: RingPolicy, nodes: number): Placement {
  const requests = new Array<number>(nodes).fill(0);
  const servedBy: number[][] = Array.from({ length: TIER.urls }, () => []);
  const ring = policy.algorithm === 'consistent' ? buildRing(nodes, policy.points) : null;
  let next = 0;
  // least_conn: requests in flight per node, as finish times.
  const inFlight: number[][] = Array.from({ length: nodes }, () => []);

  REQUESTS.forEach((url, position) => {
    let node: number;
    switch (policy.algorithm) {
      case 'round-robin':
        node = next;
        next = (next + 1) % nodes;
        break;
      case 'least-conn': {
        // One request arrives per tick and takes 1 to 6 ticks; ties go round robin, as nginx does.
        for (const list of inFlight) {
          for (let index = list.length - 1; index >= 0; index -= 1) if ((list[index] ?? 0) <= position) list.splice(index, 1);
        }
        const fewest = Math.min(...inFlight.map((list) => list.length));
        node = next;
        for (let step = 0; step < nodes; step += 1) {
          const candidate = (next + step) % nodes;
          if (inFlight[candidate]?.length === fewest) {
            node = candidate;
            break;
          }
        }
        next = (node + 1) % nodes;
        inFlight[node]?.push(position + 1 + (hash32(`${url}:${position}`) % 6));
        break;
      }
      case 'hash':
        node = (URL_HASH[url] ?? 0) % nodes;
        break;
      case 'consistent':
        node = ring ? ringLookup(ring, URL_HASH[url] ?? 0) : 0;
        break;
    }
    requests[node] = (requests[node] ?? 0) + 1;
    servedBy[url]?.push(node);
  });

  let ringShare: number[] | null = null;
  if (ring) {
    // The arc that ends at each point belongs to that point's owner.
    const share = new Array<number>(nodes).fill(0);
    ring.hashes.forEach((hash, index) => {
      const previous = index === 0 ? (ring.hashes[ring.hashes.length - 1] ?? 0) - 2 ** 32 : (ring.hashes[index - 1] ?? 0);
      const owner = ring.owners[index] ?? 0;
      share[owner] = (share[owner] ?? 0) + (hash - previous) / 2 ** 32;
    });
    ringShare = share;
  }
  return { nodes, requests, servedBy, ringShare };
}

export interface RingRun {
  policy: RingPolicy;
  before: Placement;
  after: Placement;
  /** URLs whose three requests all reached one node, with four nodes. */
  sticky: number;
  /** URLs whose first request reached a different node after cache-5 was added. */
  moved: number;
  /** URLs that moved to the new node, and URLs that moved between old nodes. */
  movedToNew: number;
  movedBetweenOld: number;
  /** Busiest node over the average, with five nodes. */
  peakRatio: number;
  /** Requests that found their object in cache after the change: a node only has a URL if it served it before. */
  hitRatioAfter: number;
}

export function runTier(policy: RingPolicy): RingRun {
  const before = place(policy, TIER.before);
  const after = place(policy, TIER.after);
  let sticky = 0;
  let moved = 0;
  let movedToNew = 0;
  for (let url = 0; url < TIER.urls; url += 1) {
    const served = before.servedBy[url] ?? [];
    if (served.every((node) => node === served[0])) sticky += 1;
    const was = served[0];
    const now = after.servedBy[url]?.[0];
    if (was !== now) {
      moved += 1;
      if (now === TIER.after - 1) movedToNew += 1;
    }
  }
  // A request after the change is a hit if its node already held that URL: it served it before the change, or earlier after it.
  const held: Set<number>[] = Array.from({ length: TIER.after }, () => new Set<number>());
  for (let url = 0; url < TIER.urls; url += 1) for (const node of before.servedBy[url] ?? []) held[node]?.add(url);
  let hits = 0;
  const seen = Array.from({ length: TIER.urls }, () => 0);
  for (const url of REQUESTS) {
    const node = after.servedBy[url]?.[seen[url] ?? 0] ?? 0;
    seen[url] = (seen[url] ?? 0) + 1;
    const cache = held[node];
    if (cache?.has(url)) hits += 1;
    else cache?.add(url);
  }
  const mean = REQUESTS.length / TIER.after;
  return {
    policy,
    before,
    after,
    sticky,
    moved,
    movedToNew,
    movedBetweenOld: moved - movedToNew,
    peakRatio: Math.max(...after.requests) / mean,
    hitRatioAfter: hits / REQUESTS.length,
  };
}

// --- Trace -------------------------------------------------------------------------------

export const LIMITS = { sticky: 0.99, moved: 0.25, peak: 1.15 } as const;

const NODES: TraceNode[] = [
  { id: 'clients', kind: 'client', label: L('CDN edge', 'CDN edge'), caption: 'shield POPs', position: { x: 0, y: 180 } },
  { id: 'nginx', kind: 'loadbalancer', label: L('nginx', 'nginx'), caption: 'img.internal:80', position: { x: 260, y: 180 } },
  ...Array.from({ length: TIER.after }, (_, index): TraceNode => ({
    id: `cache${index + 1}`,
    kind: 'cache',
    label: L(`cache-${index + 1}`, `cache-${index + 1}`),
    caption: CACHE_ADDR(index + 1),
    position: { x: 560, y: 20 + index * 80 },
  })),
];

const LINKS: TraceLink[] = [
  { id: 'clients-nginx', a: 'clients', b: 'nginx' },
  ...Array.from({ length: TIER.after }, (_, index): TraceLink => ({ id: `nginx-cache${index + 1}`, a: 'nginx', b: `cache${index + 1}` })),
];

const DIRECTIVE: Record<Algorithm, (points: number) => string[]> = {
  'round-robin': () => ['    # round robin is the default: no directive'],
  'least-conn': () => ['    least_conn;'],
  hash: () => ['    hash $request_uri;'],
  consistent: (points) => [`    hash $request_uri consistent;   # model: ${points} points per server`],
};

export function upstreamBlock(policy: RingPolicy, nodes: number): string[] {
  return ['upstream img_cache {', ...DIRECTIVE[policy.algorithm](policy.points), ...Array.from({ length: nodes }, (_, index) => `    server ${CACHE_ADDR(index + 1)};`), '}'];
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

function distribution(placement: Placement, id: string, title: LocalizedText): StatePanel {
  const mean = REQUESTS.length / placement.nodes;
  return {
    id,
    nodeId: 'nginx',
    title,
    columns: [L('server', 'máy chủ'), L('requests', 'yêu cầu'), L('vs average', 'so với trung bình'), ...(placement.ringShare ? [L('ring share', 'phần trên vòng')] : [])],
    rows: placement.requests.map((count, index) => [
      `cache-${index + 1}`,
      String(count),
      `${count >= mean ? '+' : ''}${(((count - mean) / mean) * 100).toFixed(1)}%`,
      ...(placement.ringShare ? [percent(placement.ringShare[index] ?? 0)] : []),
    ]),
  };
}

export function tierTrace(run: RingRun): Trace {
  const t = traceBuilder({ id: 'lb-hash-ring-lab', title: L('Cache tier lab', 'Phòng lab tầng cache'), nodes: NODES, links: LINKS, lanes: ['clients', 'nginx', ...NODES.slice(2).map((node) => node.id)] });
  const { policy, before, after } = run;
  const config = (nodes: number): StatePanel => ({ id: `conf-${nodes}`, nodeId: 'nginx', title: L('`/etc/nginx/conf.d/img.conf`', '`/etc/nginx/conf.d/img.conf`'), rows: upstreamBlock(policy, nodes).map((line) => [line]) });

  t.phase(L('Four cache nodes', 'Bốn node cache'));
  t.local('nginx', { title: L('The upstream', 'Khối upstream'), detail: say('nginx proxies image requests to an `upstream` of {n} cache nodes. Each node keeps what it fetched from the origin, so a URL that reaches the node that already has it is a hit.', 'nginx proxy các yêu cầu ảnh tới một `upstream` gồm {n} node cache. Mỗi node giữ những gì nó đã lấy từ origin, nên một URL tới đúng node đã có nó là một lần hit.', { n: TIER.before }), state: [config(TIER.before)] });
  t.hop('clients', 'nginx', { title: L('30,000 requests', '30.000 yêu cầu'), detail: say('{urls} URLs, each requested {k} times, in a shuffled order.', '{urls} URL, mỗi URL được yêu cầu {k} lần, theo thứ tự xáo trộn.', { urls: TIER.urls, k: TIER.requestsPerUrl }) });
  before.requests.forEach((count, index) => {
    t.hop('nginx', `cache${index + 1}`, { title: say('{n} requests', '{n} yêu cầu', { n: count }), detail: say('cache-{i} at {addr} receives {n} requests.', 'cache-{i} tại {addr} nhận {n} yêu cầu.', { i: index + 1, addr: CACHE_ADDR(index + 1), n: count }), duration: 5 });
  });
  const stickyOk = run.sticky / TIER.urls >= LIMITS.sticky;
  t.local('nginx', {
    title: L('Does a URL stay on one node?', 'Một URL có ở yên trên một node không?'),
    detail: say('{s} of {urls} URLs had all {k} requests served by the same node ({p}). Every other request went to a node that did not have the object and had to fetch it from the origin again.', '{s}/{urls} URL có cả {k} yêu cầu được cùng một node phục vụ ({p}). Mọi yêu cầu còn lại tới một node không có object đó và phải lấy lại từ origin.', { s: run.sticky, urls: TIER.urls, k: TIER.requestsPerUrl, p: percent(run.sticky / TIER.urls) }),
    status: stickyOk ? 'success' : 'error',
    state: [distribution(before, 'before', L('Requests per node, 4 nodes', 'Yêu cầu trên mỗi node, 4 node'))],
  });

  t.phase(L('20:00: cache-5 joins', '20:00: cache-5 gia nhập'));
  t.local('nginx', { title: L('`nginx -s reload`', '`nginx -s reload`'), detail: L('One `server` line is added and nginx reloads. The same 30,000 requests arrive again.', 'Thêm một dòng `server` và nginx reload. Cùng 30.000 yêu cầu ấy lại tới.'), state: [config(TIER.after)] });
  after.requests.forEach((count, index) => {
    t.hop('nginx', `cache${index + 1}`, { title: say('{n} requests', '{n} yêu cầu', { n: count }), detail: say('cache-{i} receives {n} requests.', 'cache-{i} nhận {n} yêu cầu.', { i: index + 1, n: count }), duration: 5, status: index === TIER.after - 1 ? 'info' : 'delivered' });
  });
  const movedOk = run.moved / TIER.urls <= LIMITS.moved;
  t.local('nginx', {
    title: L('How many URLs changed node?', 'Bao nhiêu URL đổi node?'),
    detail: say('{m} of {urls} URLs ({p}) are now served by a different node than before: {toNew} moved to cache-5, which is unavoidable, and {between} moved between the old nodes, which is pure loss. The ideal is 1/5 = 20%.', '{m}/{urls} URL ({p}) giờ được một node khác phục vụ: {toNew} chuyển sang cache-5, điều không tránh được, và {between} chuyển qua lại giữa các node cũ, đó là tổn thất thuần. Lý tưởng là 1/5 = 20%.', { m: run.moved, urls: TIER.urls, p: percent(run.moved / TIER.urls), toNew: run.movedToNew, between: run.movedBetweenOld }),
    status: movedOk ? 'success' : 'error',
    state: [
      distribution(after, 'after', L('Requests per node, 5 nodes', 'Yêu cầu trên mỗi node, 5 node')),
      { id: 'moved', nodeId: 'nginx', title: L('After the change', 'Sau thay đổi'), columns: ['', L('value', 'giá trị')], rows: [[L('URLs moved', 'URL đổi node'), `${run.moved} (${percent(run.moved / TIER.urls)})`], [L('moved to cache-5', 'chuyển sang cache-5'), String(run.movedToNew)], [L('moved between old nodes', 'chuyển qua lại giữa các node cũ'), String(run.movedBetweenOld)], [L('cache hit ratio after', 'tỷ lệ cache hit sau đó'), percent(run.hitRatioAfter)]] },
    ],
  });

  t.phase(L('Result', 'Kết quả'));
  const peakOk = run.peakRatio <= LIMITS.peak;
  const ok = stickyOk && movedOk && peakOk;
  t.local('nginx', {
    title: L('The busiest node', 'Node bận nhất'),
    detail: say('With five nodes the busiest one takes {r}× the average. A cache node sized for its fair share runs out of memory or bandwidth first.', 'Với năm node, node bận nhất nhận gấp {r} lần mức trung bình. Một node cache được tính cho phần chia đều sẽ cạn bộ nhớ hoặc băng thông trước tiên.', { r: run.peakRatio.toFixed(2) }),
    status: ok ? 'success' : 'error',
  });
  const code = ok ? 'balanced-and-sticky' : !stickyOk ? 'not-sticky' : !movedOk ? 'mass-reshuffle' : 'hot-node';
  return t.build(
    {
      ok,
      code,
      summary: ok
        ? say('Every URL stays on one node, adding cache-5 moved {p} of URLs, and the busiest node takes {r}× the average.', 'Mỗi URL ở yên trên một node, thêm cache-5 chỉ làm {p} URL đổi chỗ, và node bận nhất nhận gấp {r} lần trung bình.', { p: percent(run.moved / TIER.urls), r: run.peakRatio.toFixed(2) })
        : say('Sticky {s}, moved {p}, busiest node {r}× the average.', 'Ở yên {s}, đổi chỗ {p}, node bận nhất gấp {r} lần trung bình.', { s: percent(run.sticky / TIER.urls), p: percent(run.moved / TIER.urls), r: run.peakRatio.toFixed(2) }),
    },
    { sticky: run.sticky, moved: run.moved, movedToNew: run.movedToNew, peakRatio: Number(run.peakRatio.toFixed(3)), hitRatioAfter: Number(run.hitRatioAfter.toFixed(3)) },
  );
}

// --- Lab ---------------------------------------------------------------------------------

const ALGORITHMS: Algorithm[] = ['round-robin', 'least-conn', 'hash', 'consistent'];

export function labPolicy(config: LabConfig): RingPolicy {
  const algorithm = ALGORITHMS.find((value) => value === config.algorithm) ?? 'hash';
  const points = typeof config.points === 'number' && Number.isFinite(config.points) ? Math.min(400, Math.max(1, Math.round(config.points))) : 1;
  return { algorithm, points };
}

export const ringLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Every URL is always served by the same cache node, adding a fifth node moves at most 25% of URLs, and with five nodes no node takes more than 1.15× the average.',
    'Mỗi URL luôn được cùng một node cache phục vụ, thêm node thứ năm làm đổi chỗ tối đa 25% URL, và với năm node không node nào nhận quá 1,15 lần mức trung bình.',
  ),
  brief: L(
    'An image service puts nginx in front of four cache nodes. Each node caches what it fetches from the origin, so the tier only works if a URL keeps reaching the node that already has it. Tonight a fifth node is added for the evening peak. Choose how the `upstream` picks a server and, for consistent hashing, how many points each server gets on the ring. The lab replays 30,000 requests for 10,000 URLs before and after the change. Simplifications: every URL is equally popular, every request costs the same, and the hash is FNV-1a rather than nginx’s CRC32. Real nginx `consistent` always uses 160 points per unit of weight; here you choose.',
    'Một dịch vụ ảnh đặt nginx trước bốn node cache. Mỗi node cache lại những gì nó lấy từ origin, nên cả tầng chỉ hiệu quả nếu một URL luôn tới đúng node đã có nó. Tối nay thêm một node thứ năm cho giờ cao điểm. Hãy chọn cách `upstream` chọn máy chủ và, với consistent hashing, mỗi máy chủ có bao nhiêu điểm trên vòng. Phòng lab chạy lại 30.000 yêu cầu cho 10.000 URL trước và sau thay đổi. Đơn giản hoá: mọi URL phổ biến như nhau, mọi yêu cầu tốn như nhau, và hàm băm là FNV-1a thay vì CRC32 của nginx. `consistent` thật của nginx luôn dùng 160 điểm cho mỗi đơn vị weight; ở đây bạn tự chọn.',
  ),
  params: [
    {
      id: 'algorithm',
      kind: 'select',
      label: L('Balancing method', 'Phương thức phân tải'),
      options: [
        { value: 'round-robin', label: L('Round robin (the default)', 'Round robin (mặc định)') },
        { value: 'least-conn', label: L('`least_conn`', '`least_conn`') },
        { value: 'hash', label: L('`hash $request_uri`', '`hash $request_uri`') },
        { value: 'consistent', label: L('`hash $request_uri consistent`', '`hash $request_uri consistent`') },
      ],
      default: 'hash',
    },
    { id: 'points', kind: 'number', label: L('Points per server on the ring (consistent only)', 'Số điểm của mỗi máy chủ trên vòng (chỉ với consistent)'), help: L('Each server is hashed onto the ring this many times. More points mean smaller, more even arcs.', 'Mỗi máy chủ được băm lên vòng chừng ấy lần. Càng nhiều điểm thì các cung càng nhỏ và càng đều.'), min: 1, max: 400, step: 1, default: 1 },
  ],
  simulate(config) {
    return tierTrace(runTier(labPolicy(config)));
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const sticky = Number(facts.sticky);
    const moved = Number(facts.moved);
    const peak = Number(facts.peakRatio);
    return [
      {
        id: 'sticky',
        label: L('Each URL is served by one node', 'Mỗi URL do một node phục vụ'),
        passed: sticky / TIER.urls >= LIMITS.sticky,
        detail: say('{p} of URLs had all their requests on one node. A method that picks per request, without looking at the URL, spreads every object over every node, so each node fetches and stores everything.', '{p} URL có mọi yêu cầu trên một node. Một phương thức chọn theo từng yêu cầu, không nhìn URL, sẽ rải mỗi object lên mọi node, nên node nào cũng phải lấy và lưu tất cả.', { p: percent(sticky / TIER.urls) }),
      },
      {
        id: 'moved',
        label: L('Adding cache-5 moves at most 25% of URLs', 'Thêm cache-5 làm đổi chỗ tối đa 25% URL'),
        passed: moved / TIER.urls <= LIMITS.moved,
        detail: say('{p} of URLs changed node. With `hash mod N`, a key stays only if `h mod 4 = h mod 5`, which is true for 4 residues out of 20: about 80% move. A ring moves only the keys the new node takes over.', '{p} URL đổi node. Với `hash mod N`, một key chỉ ở yên nếu `h mod 4 = h mod 5`, điều chỉ đúng với 4 trên 20 số dư: khoảng 80% đổi chỗ. Một vòng băm chỉ chuyển những key mà node mới nhận về.', { p: percent(moved / TIER.urls) }),
      },
      {
        id: 'even',
        label: L('No node takes more than 1.15× the average', 'Không node nào nhận quá 1,15 lần trung bình'),
        passed: peak <= LIMITS.peak,
        detail: say('The busiest node takes {r}× the average. With few points per server the arcs on the ring are very uneven; the spread shrinks roughly with the square root of the number of points.', 'Node bận nhất nhận gấp {r} lần trung bình. Với ít điểm cho mỗi máy chủ, các cung trên vòng rất không đều; độ lệch giảm xấp xỉ theo căn bậc hai của số điểm.', { r: peak.toFixed(2) }),
      },
    ];
  },
};
