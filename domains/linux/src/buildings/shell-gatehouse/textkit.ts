/**
 * A small text-processing kit: the handful of behaviours of grep, awk, cut,
 * sort, uniq and xargs that the log units depend on, working on real lines.
 * The logs are generated here too, from fixed specifications, so every count
 * a learner sees is the result of running these functions.
 *
 * Simplifications: lines are ASCII, sorting is byte order (LC_ALL=C), and
 * regular expressions are JavaScript's, used only where grep, sed and awk
 * would match the same text.
 */

export interface Hit {
  ip: string;
  user: string;
  /** Seconds after the start of the log. */
  second: number;
  path: string;
  status: number;
  bytes: number;
  agent: string;
}

const two = (value: number) => String(value).padStart(2, '0');

/** nginx's `combined` format. A user name is written as it is, spaces included. */
export function combined(hit: Hit, day: string, startHour: number): string {
  const total = startHour * 3600 + hit.second;
  const clock = `${two(Math.floor(total / 3600))}:${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
  return `${hit.ip} - ${hit.user} [${day}:${clock} +0000] "GET ${hit.path} HTTP/1.1" ${hit.status} ${hit.bytes} "-" "${hit.agent}"`;
}

/** Spreads the items over the list with a fixed stride, so equal lines are not adjacent. */
export function interleave<T>(items: readonly T[], stride: number): T[] {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  if (items.length > 0 && gcd(items.length, stride) !== 1) throw new Error(`stride ${stride} does not visit all ${items.length} items`);
  return items.map((_, index) => items[(index * stride) % items.length] as T);
}

// --- The tools -----------------------------------------------------------------------------

/** awk's default splitting: runs of blanks separate fields, blanks at the ends are ignored. `$1` is index 0. */
export function fields(line: string): string[] {
  const trimmed = line.trim();
  return trimmed === '' ? [] : trimmed.split(/[ \t]+/);
}

/** `$n`, empty when the line has fewer fields. */
export const field = (line: string, n: number) => fields(line)[n - 1] ?? '';

/** The number awk sees in a string: a leading decimal prefix, otherwise 0. */
export function awkNumber(text: string): number {
  const match = /^\s*[+-]?\d+(\.\d+)?/.exec(text);
  return match ? Number(match[0]) : 0;
}

const bytewise = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const sortLines = (lines: readonly string[]) => [...lines].sort(bytewise);

/** `sort -n`: by leading number, ties broken by the whole line, as GNU sort does. */
export const sortNumeric = (lines: readonly string[]) => [...lines].sort((a, b) => awkNumber(a) - awkNumber(b) || bytewise(a, b));

/** `sort -rn`: -r reverses the tie-break too. */
export const sortNumericReverse = (lines: readonly string[]) => sortNumeric(lines).reverse();

/** `uniq -c`: counts runs of adjacent equal lines, in a column seven wide. */
export function uniqCount(lines: readonly string[]): string[] {
  const runs: { line: string; count: number }[] = [];
  for (const line of lines) {
    const last = runs[runs.length - 1];
    if (last && last.line === line) last.count += 1;
    else runs.push({ line, count: 1 });
  }
  return runs.map((run) => `${String(run.count).padStart(7)} ${run.line}`);
}

export const sortUnique = (lines: readonly string[]) => sortLines([...new Set(lines)]);

/** xargs without -0: blanks and newlines both end an argument. Names here hold no quotes or backslashes. */
export const xargsWords = (input: string) => input.split(/[ \t\n]+/).filter((word) => word !== '');

/** xargs -0: only a NUL ends an argument. */
export const xargsNul = (input: string) => input.split('\0').filter((word) => word !== '');

// --- The shop's access log -------------------------------------------------------------------

interface Spec {
  count: number;
  status: number;
  paths: readonly string[];
  /** Response size of the n-th request of this kind. */
  bytes: (index: number) => number;
}

const SHOP_SPECS: readonly Spec[] = [
  { count: 14, status: 502, paths: ['/api/checkout'], bytes: () => 157 },
  { count: 8, status: 500, paths: ['/api/checkout'], bytes: (i) => 88 + i },
  { count: 15, status: 504, paths: ['/api/search?q=boots', '/api/search?q=lamp', '/api/search?q=tent', '/api/search?q=mug', '/api/search?q=rope'], bytes: () => 167 },
  { count: 9, status: 503, paths: ['/api/cart'], bytes: () => 197 },
  { count: 4, status: 500, paths: ['/api/login'], bytes: () => 91 },
  // A healthy endpoint whose body happens to be 502 bytes long.
  { count: 40, status: 200, paths: ['/healthz'], bytes: () => 502 },
  { count: 30, status: 200, paths: ['/img/shoe-500.webp'], bytes: (i) => 48_211 + i * 37 },
  { count: 35, status: 200, paths: ['/api/search?q=boots', '/api/search?q=lamp'], bytes: (i) => 2_304 + i * 11 },
  { count: 12, status: 404, paths: ['/favicon.ico'], bytes: () => 153 },
  { count: 32, status: 200, paths: ['/api/checkout', '/api/cart'], bytes: (i) => 1_120 + i * 9 },
];

const IPS = ['192.0.2.14', '198.51.100.7', '203.0.113.90', '192.0.2.61'] as const;
const AGENTS = ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'curl/8.5.0', 'okhttp/4.12.0'] as const;

export const SHOP_HITS: readonly Hit[] = interleave(
  SHOP_SPECS.flatMap((spec) => Array.from({ length: spec.count }, (_, i) => ({ status: spec.status, path: spec.paths[i % spec.paths.length] ?? '/', bytes: spec.bytes(i) }))),
  73,
).map((hit, index) => ({ ...hit, ip: IPS[(index * 7) % IPS.length] ?? IPS[0], user: '-', second: index * 18, agent: AGENTS[index % AGENTS.length] ?? AGENTS[0] }));

export const SHOP_LOG: readonly string[] = SHOP_HITS.map((hit) => combined(hit, '23/Dec/2026', 14));

const pathOnly = (path: string) => path.split('?')[0] ?? path;

/** The answer, counted from the records rather than from the text: 5xx per path, worst first. */
export function serverErrorsByPath(hits: readonly Hit[] = SHOP_HITS): { path: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const hit of hits) if (hit.status >= 500) counts.set(pathOnly(hit.path), (counts.get(pathOnly(hit.path)) ?? 0) + 1);
  return [...counts].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count || bytewise(b.path, a.path));
}
