/**
 * The download handler of the shop, as a chain of small steps on one string:
 * the framework decodes the query, a filter edits the name, old links are
 * decoded a second time, the result is resolved against the download folder,
 * and only then is a file opened. Each fix changes one of these steps.
 */

export const BASE = '/srv/shop/downloads';

/** Every file that matters here. A path that is not listed does not exist. */
export const FILES: Record<string, 'public' | 'secret'> = {
  [`${BASE}/price-list.pdf`]: 'public',
  [`${BASE}/guides/returns policy.pdf`]: 'public',
  '/srv/shop/.env': 'secret',
  '/srv/shop/downloads-internal/payroll-2026.pdf': 'secret',
};

export type Guard = 'strip-once' | 'strip-loop' | 'strip-more' | 'deny-names' | 'prefix' | 'resolve';

export interface Step {
  /** Which part of the handler produced this value. */
  name: 'query' | 'filter' | 'decode' | 'resolve';
  value: string;
}

export interface DownloadResult {
  /** `file=` exactly as it stood in the URL. */
  raw: string;
  steps: Step[];
  /** The absolute path the handler wanted to open. */
  target: string;
  status: 200 | 403 | 404;
  leaked: boolean;
}

export function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** `path.resolve(base, name)`: an absolute name wins, and `..` climbs. */
export function resolvePath(base: string, name: string): string {
  const parts: string[] = [];
  for (const part of (name.startsWith('/') ? name : `${base}/${name}`).split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

function filter(guard: Guard, name: string): string {
  switch (guard) {
    case 'strip-once':
    case 'deny-names':
      return name.replaceAll('../', '');
    case 'strip-loop': {
      let value = name;
      while (value.includes('../')) value = value.replaceAll('../', '');
      return value;
    }
    case 'strip-more':
      return ['../', '..\\', '%2e%2e%2f', '%2e%2e/', '..%2f'].reduce((value, pattern) => value.replaceAll(pattern, ''), name);
    case 'prefix':
    case 'resolve':
      return name;
  }
}

export function download(guard: Guard, raw: string): DownloadResult {
  const query = decode(raw);
  const steps: Step[] = [{ name: 'query', value: query }];
  if (guard === 'deny-names' && query.includes('.env')) return { raw, steps, target: '', status: 403, leaked: false };
  const filtered = filter(guard, query);
  if (guard !== 'prefix' && guard !== 'resolve') steps.push({ name: 'filter', value: filtered });
  const name = decode(filtered);
  steps.push({ name: 'decode', value: name });
  const target = resolvePath(BASE, name);
  steps.push({ name: 'resolve', value: target });
  const refused = (guard === 'prefix' && !target.startsWith(BASE)) || (guard === 'resolve' && !target.startsWith(`${BASE}/`));
  const file = refused ? undefined : FILES[target];
  return { raw, steps, target, status: file ? 200 : 404, leaked: file === 'secret' };
}

export type Trick = 'plain' | 'nested' | 'encoded' | 'absolute';
export const TRICKS: readonly Trick[] = ['plain', 'nested', 'encoded', 'absolute'];

/** `file=` values that aim at a path below /srv/shop, one per trick. */
export function attempt(trick: Trick, below: string): string {
  switch (trick) {
    case 'plain':
      return `../${below}`;
    case 'nested':
      return `....//${below}`;
    case 'encoded':
      return `%252e%252e%252f${below}`;
    case 'absolute':
      return `/srv/shop/${below}`;
  }
}

export const SECRETS = ['.env', 'downloads-internal/payroll-2026.pdf'] as const;

/** Every trick against every secret. */
export function leaks(guard: Guard): { trick: Trick; secret: string }[] {
  return TRICKS.flatMap((trick) => SECRETS.filter((secret) => download(guard, attempt(trick, secret)).leaked).map((secret) => ({ trick, secret })));
}

export const LEGITIMATE = [
  { raw: 'price-list.pdf', from: 'shop' },
  // A link from last year's newsletter: the space was encoded twice.
  { raw: 'guides/returns%2520policy.pdf', from: 'newsletter' },
] as const;

/** The lines of the handler that decide what is opened. */
export function handlerCode(guard: Guard): string[] {
  const head = ["app.get('/download', (req, res) => {", '  let name = req.query.file;                 // decoded once by Express'];
  const middle: Record<Guard, string[]> = {
    'strip-once': ["  name = name.replaceAll('../', '');         // SEC-212: no path traversal"],
    'strip-loop': ["  while (name.includes('../')) name = name.replaceAll('../', '');"],
    'strip-more': ["  for (const bad of ['../', '..\\\\', '%2e%2e%2f', '%2e%2e/', '..%2f']) name = name.replaceAll(bad, '');"],
    'deny-names': ["  if (name.includes('.env')) return res.sendStatus(403);", "  name = name.replaceAll('../', '');"],
    prefix: [],
    resolve: [],
  };
  const check: Partial<Record<Guard, string>> = {
    prefix: '  if (!target.startsWith(BASE)) return res.sendStatus(404);',
    resolve: '  if (!target.startsWith(BASE + path.sep)) return res.sendStatus(404);',
  };
  return [
    ...head,
    ...middle[guard],
    '  name = decodeURIComponent(name);           // old newsletter links are encoded twice',
    '  const target = path.resolve(BASE, name);',
    ...(check[guard] ? [check[guard]] : []),
    '  fs.createReadStream(target).pipe(res);',
    '});',
  ];
}
