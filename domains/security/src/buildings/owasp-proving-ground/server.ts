/**
 * The server side of the proving ground: a toy SQL parser, a link-preview
 * fetcher and an invoice API, all in memory. Each one is small enough to show
 * exactly where untrusted data stops being data.
 *
 * Simplifications, which the lesson states as well:
 *   - The SQL subset is one WHERE clause: `=`, AND, OR, string and number
 *     literals, columns and `$n` parameters. It tokenises lazily, so errors
 *     come out in the order Postgres reports them.
 *   - DNS is a table of answers handed out one lookup at a time; addresses are
 *     IPv4 only, and only the ranges the scenarios need are classified.
 *   - The invoice API has two read routes and one account per user.
 */

// --- Data --------------------------------------------------------------------------------

export interface Invoice {
  id: number;
  publicId: string;
  accountId: number;
  number: string;
  customer: string;
  total: string;
}

export const LINH_ACCOUNT = 1007;
export const OTHER_ACCOUNT = 1012;

export const INVOICES: Invoice[] = [
  { id: 50231, publicId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', accountId: LINH_ACCOUNT, number: 'INV-0231', customer: "O'Brien", total: '1250.00' },
  { id: 50232, publicId: '16fd2706-8baf-433b-82eb-8c7fada847da', accountId: LINH_ACCOUNT, number: 'INV-0232', customer: 'Tran Hoa', total: '480.00' },
  { id: 50233, publicId: '3f2b8c1e-5d47-4a96-b0de-91c7a4e2f835', accountId: OTHER_ACCOUNT, number: 'INV-0233', customer: 'Minh Chau Clinic', total: '9900.00' },
  { id: 50234, publicId: 'a81bc81b-dead-4e5d-abff-90865d1e13b1', accountId: 1019, number: 'INV-0234', customer: 'Harbor Logistics', total: '3120.00' },
];

// --- A toy SQL parser: what the database believes the query says --------------------------

export type SqlToken = { kind: 'string' | 'number' | 'word' | 'param' | 'op'; text: string };

export class SqlError extends Error {}

/** Reads one token at `at`, or null at the end of the input. */
function nextToken(sql: string, at: number): { token: SqlToken; end: number } | null {
  let index = at;
  while (sql[index] === ' ') index += 1;
  const char = sql[index];
  if (char === undefined) return null;
  if (char === "'") {
    let text = '';
    let cursor = index + 1;
    for (;;) {
      const current = sql[cursor];
      if (current === undefined) throw new SqlError(`unterminated quoted string at or near "${sql.slice(index)}"`);
      if (current === "'" && sql[cursor + 1] === "'") {
        text += "'";
        cursor += 2;
      } else if (current === "'") {
        return { token: { kind: 'string', text }, end: cursor + 1 };
      } else {
        text += current;
        cursor += 1;
      }
    }
  }
  if (char === '=') return { token: { kind: 'op', text: '=' }, end: index + 1 };
  const match = /^(\$\d+|\d+|[A-Za-z_]+)/.exec(sql.slice(index));
  const text = match?.[0];
  if (!text) throw new SqlError(`syntax error at or near "${char}"`);
  const kind = text.startsWith('$') ? 'param' : /^\d/.test(text) ? 'number' : 'word';
  return { token: { kind, text }, end: index + text.length };
}

type Operand = (row: Invoice, params: readonly (string | number)[]) => string;
type Predicate = (row: Invoice, params: readonly (string | number)[]) => boolean;

const COLUMNS: Record<string, (row: Invoice) => string> = {
  id: (row) => String(row.id),
  account_id: (row) => String(row.accountId),
  customer: (row) => row.customer,
};

/** Parses a WHERE clause with SQL's precedence: AND binds tighter than OR. */
export function parseWhere(where: string): { predicate: Predicate; tokens: SqlToken[] } {
  const tokens: SqlToken[] = [];
  let at = 0;
  let current: SqlToken | null = null;
  const advance = () => {
    const next = nextToken(where, at);
    current = next?.token ?? null;
    if (next) {
      at = next.end;
      tokens.push(next.token);
    }
  };
  const peek = (): SqlToken | null => current;
  const unexpected = (): SqlError => {
    const token = peek();
    return new SqlError(token ? `syntax error at or near "${token.text}"` : 'syntax error at end of input');
  };
  const isWord = (text: string) => peek()?.kind === 'word' && peek()?.text.toUpperCase() === text;
  const operand = (): Operand => {
    const token = peek();
    if (!token || token.kind === 'op') throw unexpected();
    advance();
    if (token.kind === 'param') return (_row, params) => String(params[Number(token.text.slice(1)) - 1]);
    if (token.kind === 'word') {
      const column = COLUMNS[token.text];
      if (!column) throw new SqlError(`column "${token.text}" does not exist`);
      return column;
    }
    return () => token.text;
  };
  const comparison = (): Predicate => {
    const left = operand();
    if (peek()?.kind !== 'op') throw unexpected();
    advance();
    const right = operand();
    return (row, params) => left(row, params) === right(row, params);
  };
  const conjunction = (): Predicate => {
    const parts = [comparison()];
    while (isWord('AND')) {
      advance();
      parts.push(comparison());
    }
    return (row, params) => parts.every((part) => part(row, params));
  };
  advance();
  const branches = [conjunction()];
  while (isWord('OR')) {
    advance();
    branches.push(conjunction());
  }
  if (peek() !== null) throw unexpected();
  return { predicate: (row, params) => branches.some((branch) => branch(row, params)), tokens };
}

export interface QueryResult {
  rows: Invoice[];
  /** What Postgres would say instead of returning rows. */
  error?: string;
  /** The tokens the parser saw, in order. */
  tokens: SqlToken[];
}

export function runWhere(where: string, params: readonly (string | number)[] = []): QueryResult {
  try {
    const { predicate, tokens } = parseWhere(where);
    return { rows: INVOICES.filter((row) => predicate(row, params)), tokens };
  } catch (error) {
    if (error instanceof SqlError) return { rows: [], error: `ERROR:  ${error.message}`, tokens: [] };
    throw error;
  }
}

/** The search as many codebases first write it: the input is pasted into the query text. */
export function concatenatedWhere(customer: string): string {
  return `account_id = ${LINH_ACCOUNT} AND customer = '${customer}'`;
}

export const BOUND_WHERE = 'account_id = $1 AND customer = $2';

/** "Escaping by hand": doubles quotes. Correct inside '…', and useless anywhere else. */
export function doubleQuotes(value: string): string {
  return value.replaceAll("'", "''");
}

// --- HTML output: the same string in three places -----------------------------------------

export function encodeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
}

/** The bodies of the script elements a browser would create from this markup (toy parser). */
export function scriptElements(html: string): string[] {
  return [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1] ?? '');
}

/** Encoding cannot judge a URL; an allow-list of schemes can. Anything else gives null. */
export function safeHref(value: string): string | null {
  const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(value)?.[1]?.toLowerCase();
  return scheme === 'https' || scheme === 'http' ? value : null;
}

// --- SSRF: a server that fetches URLs for its users ----------------------------------------

export type AddressKind = 'public' | 'private' | 'loopback' | 'link-local';

export function addressKind(ip: string): AddressKind {
  const [a = 0, b = 0] = ip.split('.').map(Number);
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'link-local';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  return 'public';
}

export const METADATA_IP = '169.254.169.254';
export const PARTNER_IP = '203.0.113.80';
export const PARTNER_HOST = 'images.partner.example';

/** Answers per name, one per lookup; the last one repeats. The second name changes its answer. */
export const ZONE: Record<string, string[]> = {
  [PARTNER_HOST]: [PARTNER_IP],
  'cdn.attacker.example': ['198.51.100.66', METADATA_IP],
};

export const ALLOWED_HOSTS = [PARTNER_HOST];

/**
 * How the preview service protects itself:
 *   none                fetch whatever the user typed
 *   check-then-connect  look the name up and check it, then let the HTTP client look it up again
 *   pinned              look it up once, check that address, connect to that address
 *   allow-list          only named hosts, and pinned as well
 */
export type SsrfGuard = 'none' | 'check-then-connect' | 'pinned' | 'allow-list';

export interface PreviewResult {
  lookups: string[];
  /** The address the guard approved or refused, if it looked at one. */
  checked?: string;
  /** The address the socket was opened to, if any. */
  connected?: string;
  refusedBecause?: 'host-not-allowed' | 'address-not-public';
  status?: number;
}

export function preview(guard: SsrfGuard, host: string, imdsv2Required = false): PreviewResult {
  const isAddress = /^\d+(\.\d+){3}$/.test(host);
  if (guard === 'allow-list' && !ALLOWED_HOSTS.includes(host.toLowerCase())) return { lookups: [], refusedBecause: 'host-not-allowed' };
  const answers = isAddress ? [host] : (ZONE[host] ?? []);
  const lookups: string[] = [];
  const resolve = (): string => {
    const answer = answers[Math.min(lookups.length, answers.length - 1)];
    if (answer === undefined) throw new Error(`no such host ${host}`);
    if (!isAddress) lookups.push(answer);
    return answer;
  };
  let target: string;
  let checked: string | undefined;
  if (guard === 'none') {
    target = resolve();
  } else {
    checked = resolve();
    if (addressKind(checked) !== 'public') return { lookups, checked, refusedBecause: 'address-not-public' };
    target = guard === 'check-then-connect' ? resolve() : checked;
  }
  const status = target === METADATA_IP && imdsv2Required ? 401 : 200;
  return { lookups, ...(checked ? { checked } : {}), connected: target, status };
}

// --- The invoice API: object-level authorization -------------------------------------------

/** What each candidate fix changes. */
export type InvoiceFix = 'uuid' | 'role' | 'client-account' | 'handler-check' | 'scoped-query';

export interface InvoiceApi {
  /** Which identifier the URLs carry. */
  key: 'id' | 'public_id';
  /** Is the `customer` role required on the routes? */
  roleCheck: boolean;
  /** Where the query takes the account from, if it has one at all. */
  accountFrom: 'nowhere' | 'request' | 'session';
  /** Routes whose handler compares the owner after loading the row. */
  handlerCheck: readonly Route[];
}

export type Route = 'json' | 'pdf';

export interface Session {
  user: string;
  role: 'customer' | 'staff';
  accountId: number;
}

export interface InvoiceRequest {
  route: Route;
  key: string;
  session: Session | null;
  /** `X-Account-Id` as the client sent it. */
  accountHeader?: number;
}

export interface InvoiceResponse {
  status: 200 | 401 | 403 | 404;
  sql?: string;
  params?: (string | number)[];
  invoice?: Invoice;
}

export const BROKEN_API: InvoiceApi = { key: 'id', roleCheck: false, accountFrom: 'nowhere', handlerCheck: [] };

export function invoiceApi(fix?: string): InvoiceApi {
  switch (fix) {
    case 'uuid':
      return { ...BROKEN_API, key: 'public_id' };
    case 'role':
      return { ...BROKEN_API, roleCheck: true };
    case 'client-account':
      return { ...BROKEN_API, accountFrom: 'request' };
    case 'handler-check':
      return { ...BROKEN_API, handlerCheck: ['json'] };
    case 'scoped-query':
      return { ...BROKEN_API, accountFrom: 'session' };
    default:
      return BROKEN_API;
  }
}

export function keyOf(api: InvoiceApi, invoice: Invoice): string {
  return api.key === 'id' ? String(invoice.id) : invoice.publicId;
}

export function readInvoice(api: InvoiceApi, request: InvoiceRequest): InvoiceResponse {
  const { session } = request;
  if (!session) return { status: 401 };
  if (api.roleCheck && session.role !== 'customer') return { status: 403 };
  const account = api.accountFrom === 'session' ? session.accountId : request.accountHeader;
  const scoped = api.accountFrom !== 'nowhere';
  const sql = `SELECT * FROM invoices WHERE ${api.key} = $1${scoped ? ' AND account_id = $2' : ''}`;
  const params: (string | number)[] = scoped ? [request.key, account ?? 'null'] : [request.key];
  const invoice = INVOICES.find((row) => keyOf(api, row) === request.key && (!scoped || row.accountId === account));
  if (!invoice) return { status: 404, sql, params };
  if (api.handlerCheck.includes(request.route) && invoice.accountId !== session.accountId) return { status: 403, sql, params };
  return { status: 200, sql, params, invoice };
}
