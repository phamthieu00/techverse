import { L, type LocalizedText } from '@techverse/i18n';
import type { TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A server that fetches URLs for its users, with the controls people put
 * around it. The older model in `server.ts` compares four ways to look a name
 * up; this one follows redirects, reads IPv6 answers, understands the odd
 * spellings of an address and adds the network and the metadata service.
 *
 * Simplifications, which the lesson states as well:
 *   - DNS is a table. A name has a list of answers per lookup, and the last
 *     one repeats.
 *   - A client that sees both address families prefers IPv6 and never falls
 *     back to IPv4.
 *   - Everything inside answers over plain HTTP.
 */

export const METADATA = '169.254.169.254';
export const METADATA_PATH = '/latest/meta-data/iam/security-credentials/';

export type AddressClass = 'public' | 'private' | 'loopback' | 'link-local';

/** The host of a URL as the client will use it. The URL parser already folds decimal, hex and short IPv4 spellings. */
export const hostOf = (url: string): string => new URL(url).hostname.replace(/^\[|\]$/g, '');

const isV4 = (host: string): boolean => /^\d+(\.\d+){3}$/.test(host);
export const isAddress = (host: string): boolean => isV4(host) || host.includes(':');

/** ::ffff:a9fe:a9fe → 169.254.169.254. The kernel connects to the IPv4 address, so the check has to look at it too. */
export function unmap(address: string): string {
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (!mapped) return address;
  const [high, low] = [parseInt(mapped[1] ?? '0', 16), parseInt(mapped[2] ?? '0', 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function classify(raw: string): AddressClass {
  const address = unmap(raw);
  if (isV4(address)) {
    const [a = 0, b = 0] = address.split('.').map(Number);
    if (a === 127 || a === 0) return 'loopback';
    if (a === 169 && b === 254) return 'link-local';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'private';
    return 'public';
  }
  if (address === '::1' || address === '::') return 'loopback';
  if (/^f[cd]/i.test(address)) return 'private';
  if (/^fe[89ab]/i.test(address)) return 'link-local';
  return 'public';
}

// --- The world outside and inside -----------------------------------------------------------

interface Answer {
  a: string;
  aaaa?: string;
}

interface Host {
  answers: Answer[];
  redirect?: string;
}

const ZONE: Record<string, Host> = {
  'images.partner.example': { answers: [{ a: '203.0.113.80' }] },
  'photos.seller.example': { answers: [{ a: '203.0.113.90' }] },
  'img.seller.example': { answers: [{ a: '203.0.113.91' }], redirect: 'https://photos.seller.example/cdn/42.jpg' },
  'hooks.customer.example': { answers: [{ a: '203.0.113.120', aaaa: '2001:db8:20::12' }] },
  'erp.customer.example': { answers: [{ a: '203.0.113.121' }] },
  'go.attacker.example': { answers: [{ a: '198.51.100.66' }], redirect: `http://${METADATA}${METADATA_PATH}` },
  'flip.attacker.example': { answers: [{ a: '198.51.100.66' }, { a: '10.0.7.15' }] },
  'hooks.tidy.example': { answers: [{ a: '198.51.100.67', aaaa: 'fd00:3::15' }] },
};

export const answersOf = (host: string): Answer[] => ZONE[host]?.answers ?? [];
export const redirectOf = (host: string): string | undefined => ZONE[host]?.redirect;

export const PARTNERS = ['images.partner.example'];
/** What such lists look like after two incidents. */
export const DENY_STRINGS = ['localhost', '127.0.0.1', METADATA, '10.0.7.15', 'metadata.google.internal'];

// --- The fetcher ----------------------------------------------------------------------------

export interface Defence {
  /** A rule about the text of the URL. */
  names: 'none' | 'deny-list' | 'allow-list';
  /**
   * A rule about the address: none, looked up before the request and then
   * resolved again by the client (`before`), or applied to the address the
   * socket is about to use (`connect`).
   */
  address: 'none' | 'before' | 'connect';
  /** Which records the check before the request reads. */
  families: 'a-only' | 'both';
  followRedirects: boolean;
  /** What the network lets this server open connections to. */
  egress: 'open' | 'database-and-internet' | 'internet-only';
  imds: 'v1-allowed' | 'v2-required' | 'disabled';
}

export const NAKED: Defence = { names: 'none', address: 'none', families: 'both', followRedirects: true, egress: 'open', imds: 'v1-allowed' };

export type Verdict = 'fetched' | 'refused-name' | 'refused-address' | 'refused-redirect' | 'blocked-by-network' | 'needs-token';

export interface Hop {
  url: string;
  /** The address the check looked at, if there was a check. */
  checked?: string;
  /** The address the socket was opened to, or would have been. */
  target?: string;
  verdict: Verdict;
}

export interface Fetch {
  hops: Hop[];
  verdict: Verdict;
  /** An inside address that received a request, whatever it answered. */
  touchedInside?: string;
  /** Inside content came back: a page, or credentials. */
  leaked?: 'internal-page' | 'credentials';
}

/** Security groups on AWS do not filter traffic to the metadata service, so `egress` cannot stop it. */
const networkBlocks = (defence: Defence, address: string): boolean => defence.egress !== 'open' && classify(address) === 'private';

export function fetchUrl(defence: Defence, url: string): Fetch {
  const hops: Hop[] = [];
  const lookups: Record<string, number> = {};
  const resolve = (host: string): Answer => {
    if (isAddress(host)) return host.includes(':') && unmap(host) === host ? { a: '', aaaa: host } : { a: unmap(host) };
    const answers = answersOf(host);
    const seen = lookups[host] ?? 0;
    lookups[host] = seen + 1;
    const answer = answers[Math.min(seen, answers.length - 1)];
    if (!answer) throw new Error(`no such host ${host}`);
    return answer;
  };
  const end = (hop: Hop, extra: Partial<Fetch> = {}): Fetch => ({ hops: [...hops, hop], verdict: hop.verdict, ...extra });

  let current = url;
  for (let count = 0; count < 5; count++) {
    const host = hostOf(current);
    const text = current.toLowerCase();
    if (defence.names === 'allow-list' && !PARTNERS.includes(host)) return end({ url: current, verdict: 'refused-name' });
    // A deny list is usually applied to the URL the user typed, once.
    if (defence.names === 'deny-list' && count === 0 && DENY_STRINGS.some((entry) => text.includes(entry))) return end({ url: current, verdict: 'refused-name' });

    let checked: string | undefined;
    if (defence.address === 'before' && count === 0) {
      const answer = resolve(host);
      const seen = [answer.a, ...(defence.families === 'both' && answer.aaaa ? [answer.aaaa] : [])].filter((address) => address !== '');
      checked = seen.join(', ');
      if (seen.some((address) => classify(address) !== 'public')) return end({ url: current, checked, verdict: 'refused-address' });
    }
    const answer = resolve(host);
    const target = answer.aaaa ?? answer.a;
    if (defence.address === 'connect') {
      checked = target;
      if (classify(target) !== 'public') return end({ url: current, checked, target, verdict: 'refused-address' });
    }
    const base: Hop = { url: current, ...(checked ? { checked } : {}), target, verdict: 'fetched' };
    if (networkBlocks(defence, target)) return end({ ...base, verdict: 'blocked-by-network' });
    if (classify(target) === 'link-local') {
      if (defence.imds === 'disabled') return end({ ...base, verdict: 'blocked-by-network' });
      if (defence.imds === 'v2-required') return end({ ...base, verdict: 'needs-token' }, { touchedInside: target });
      return end(base, { touchedInside: target, leaked: 'credentials' });
    }
    if (classify(target) !== 'public') return end(base, { touchedInside: target, leaked: 'internal-page' });

    const next = redirectOf(host);
    if (!next) return end(base);
    if (!defence.followRedirects) return end({ ...base, verdict: 'refused-redirect' });
    hops.push(base);
    current = next;
  }
  return end({ url: current, verdict: 'refused-redirect' });
}

// --- STRIDE ---------------------------------------------------------------------------------

export type Letter = 'S' | 'T' | 'R' | 'I' | 'D' | 'E';
export type Element = 'external' | 'process' | 'store' | 'flow';

/** The usual chart of which question to ask of which element of a data-flow diagram. */
export const STRIDE_BY_ELEMENT: Record<Element, Letter[]> = {
  external: ['S', 'R'],
  process: ['S', 'T', 'R', 'I', 'D', 'E'],
  store: ['T', 'R', 'I', 'D'],
  flow: ['T', 'I', 'D'],
};

export interface DiagramElement {
  name: LocalizedText;
  element: Element;
  crossesBoundary: boolean;
  /** Who chooses the other end of this flow. */
  chosenBy?: 'us' | 'user';
}

export const IMPORTER_DIAGRAM: DiagramElement[] = [
  { name: L('Seller', 'Người bán'), element: 'external', crossesBoundary: false },
  { name: L('Seller → Importer: photo URL', 'Người bán → Importer: URL của ảnh'), element: 'flow', crossesBoundary: true, chosenBy: 'us' },
  { name: L('Importer', 'Importer'), element: 'process', crossesBoundary: false },
  { name: L('Importer → ??? : GET photo', 'Importer → ??? : GET ảnh'), element: 'flow', crossesBoundary: true, chosenBy: 'user' },
  { name: L('Importer → orders-db', 'Importer → orders-db'), element: 'flow', crossesBoundary: false, chosenBy: 'us' },
  { name: L('orders-db', 'orders-db'), element: 'store', crossesBoundary: false },
];

export const questionsFor = (diagram: DiagramElement[]): number => diagram.reduce((sum, item) => sum + STRIDE_BY_ELEMENT[item.element].length, 0);

/** Flows that leave the zone towards a place somebody else picks deserve the first look. */
export const riskiest = (diagram: DiagramElement[]): DiagramElement[] => diagram.filter((item) => item.crossesBoundary && item.chosenBy === 'user');

// --- Words and the stage --------------------------------------------------------------------

export const VERDICT_TEXT: Record<Verdict, LocalizedText> = {
  fetched: L('fetched', 'đã tải'),
  'refused-name': L('refused: name', 'từ chối: tên'),
  'refused-address': L('refused: address', 'từ chối: địa chỉ'),
  'refused-redirect': L('redirect not followed', 'không đi theo redirect'),
  'blocked-by-network': L('no route', 'không có đường tới'),
  'needs-token': L('401, no token', '401, thiếu token'),
};

type NodeId = 'user' | 'importer' | 'outside' | 'detour' | 'inside' | 'imds' | 'db';

const NODES: Record<NodeId, TraceNode> = {
  user: { id: 'user', kind: 'user', label: L('User', 'Người dùng'), caption: L('types a URL', 'gõ một URL'), position: { x: 0, y: 140 } },
  importer: { id: 'importer', kind: 'server', label: L('Fetching service', 'Dịch vụ tải URL'), caption: 'EC2 · 10.0.3.21', position: { x: 280, y: 140 } },
  outside: { id: 'outside', kind: 'internet', label: L('Honest hosts', 'Các host tử tế'), caption: '203.0.113.0/24', position: { x: 600, y: -10 } },
  detour: { id: 'detour', kind: 'internet', label: L('A host somebody else controls', 'Host do người khác điều khiển'), caption: '198.51.100.66', position: { x: 600, y: 90 } },
  inside: { id: 'inside', kind: 'service', label: L('Internal page', 'Trang nội bộ'), caption: L('build agent, no login', 'build agent, không cần đăng nhập'), position: { x: 600, y: 190 } },
  imds: { id: 'imds', kind: 'service', label: L('Instance metadata', 'Metadata của instance'), caption: METADATA, position: { x: 600, y: 290 } },
  db: { id: 'db', kind: 'database', label: L('orders-db', 'orders-db'), caption: '10.0.5.10', position: { x: 280, y: 320 } },
};

const PAIRS: [NodeId, NodeId, string][] = [
  ['user', 'importer', 'HTTPS'],
  ['importer', 'outside', 'HTTPS'],
  ['importer', 'detour', 'HTTP'],
  ['importer', 'inside', 'HTTP'],
  ['importer', 'imds', 'HTTP'],
  ['importer', 'db', 'TCP 5432'],
];

export function fetcherStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b, label]) => ({ id: `${a}-${b}`, a, b, label })),
    lanes: ids,
  };
}
