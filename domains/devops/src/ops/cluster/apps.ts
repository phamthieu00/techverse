/**
 * The programs that run inside containers, in the cluster as well as in Docker
 * on the workstation. Each one reads its environment and files like the real
 * thing and fails for the reasons the real thing fails.
 */
export interface HttpRequest {
  method: string;
  host: string;
  path: string;
}

export interface HttpResponse {
  status: number;
  body: string;
  type?: string;
}

export type DialError = 'dns' | 'refused' | 'timeout';
export type Dial = { ok: true; peer: Process } | { ok: false; error: DialError };

/** A running program, as it sees itself and as others reach it. */
export interface Process {
  /** Host name: the pod or the container. */
  name: string;
  app: App;
  version: string;
  env: Readonly<Record<string, string>>;
  args: readonly string[];
  /** Working directory. */
  cwd: string;
  file(path: string): string | null;
  /** What it keeps on its volume; an empty record without one. */
  data: Record<string, string>;
  /** Seconds since it started. */
  uptime: number;
  /** Wall clock of the lab. */
  now: number;
  /** Requests per second that reach it at the moment. */
  load: number;
  /** Millicores it may use, or null. */
  cpuLimit: number | null;
  dial(host: string, port: number): Dial;
}

export interface Exit {
  code: number;
  logs: string[];
  /** Seconds after the start. */
  after: number;
}

export interface App {
  /** Ports it listens on once it is up. */
  ports(self: Process): number[];
  /** Why it ends by itself, or null while it runs on. */
  exit?(self: Process): Exit | null;
  banner?(self: Process): string[];
  /** Seconds from the start until it listens. */
  boot: number;
  /** MiB in use. */
  memory(self: Process): number;
  /** Millicores it would like to use. */
  cpu(self: Process): number;
  http?(self: Process, request: HttpRequest): HttpResponse;
  /** A line it writes to its log now and then, given the seconds since the start. */
  chatter?(self: Process): string | null;
  /** Seconds to end after SIGTERM; null when it ignores the signal. */
  stop: number | null;
}

const json = (status: number, body: unknown): HttpResponse => ({ status, body: JSON.stringify(body), type: 'application/json' });
const text = (status: number, body: string): HttpResponse => ({ status, body, type: 'text/plain' });
const stamp = (now: number): string => new Date(now - 7 * 3_600_000).toISOString();
const line = (self: Process, level: string, message: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ time: stamp(self.now), level, msg: message, ...extra });

/** A share of requests fails when a program needs more CPU than its limit. */
export const overload = (self: Process): number => (self.cpuLimit === null ? 0 : Math.max(0, 1 - self.cpuLimit / Math.max(1, self.app.cpu(self))));

// --- The shop --------------------------------------------------------------------------

interface NginxConfig {
  port: number;
  /** Places that answer with a fixed text. */
  replies: { path: string; exact: boolean; status: number; body: string }[];
}

/** Finds the first mistake in an nginx server block, or what it says. */
export function readNginx(config: string | null): NginxConfig | { error: string } {
  if (config === null) return { port: 8080, replies: [{ path: '/healthz', exact: false, status: 200, body: 'ok' }] };
  let depth = 0;
  const lines = config.split('\n');
  for (const [index, raw] of lines.entries()) {
    const code = raw.replace(/#.*/, '').trim();
    if (code === '') continue;
    depth += (code.match(/\{/g) ?? []).length - (code.match(/\}/g) ?? []).length;
    if (depth < 0) return { error: `unexpected "}" in /etc/nginx/conf.d/default.conf:${index + 1}` };
    if (!/[;{}]$/.test(code)) return { error: `directive "${code.split(/\s/)[0]}" is not terminated by ";" in /etc/nginx/conf.d/default.conf:${index + 1}` };
  }
  if (depth > 0) return { error: `unexpected end of file, expecting "}" in /etc/nginx/conf.d/default.conf:${lines.length}` };
  const replies = [...config.matchAll(/location\s+(=\s+)?(\S+)\s*\{[^{}]*?return\s+(\d+)(?:\s+(?:"([^"]*)"|'([^']*)'|([^;\s]+)))?\s*;/g)].map(([, exact, path, status, double, single, bare]) => ({ path, exact: exact !== undefined, status: Number(status), body: (double ?? single ?? bare ?? '').replace(/\\n/g, '\n') }));
  return { port: Number(/listen\s+(\d+)/.exec(config)?.[1] ?? 80), replies };
}

export const NGINX_CONF = '/etc/nginx/conf.d/default.conf';
const loaded = new WeakMap<Process, string | null>();
/** nginx reads its file when it starts, and again only when it is told to. */
export function nginxConfig(self: Process, reload = false): ReturnType<typeof readNginx> {
  if (reload || !loaded.has(self)) loaded.set(self, self.file(NGINX_CONF));
  return readNginx(loaded.get(self) ?? null);
}
/** The answer of the location that fits best, if one has a fixed text. */
function replyOf(self: Process, path: string): HttpResponse | null {
  const config = nginxConfig(self);
  if ('error' in config) return null;
  const [best] = config.replies.filter((reply) => (reply.exact ? path === reply.path : path.startsWith(reply.path))).sort((a, b) => Number(b.exact) - Number(a.exact) || b.path.length - a.path.length);
  return best ? text(best.status, best.body) : null;
}
const web: App = {
  boot: 1,
  stop: 1,
  ports: (self) => {
    const config = nginxConfig(self);
    return 'port' in config ? [config.port] : [];
  },
  exit: (self) => {
    const config = nginxConfig(self);
    return 'error' in config ? { code: 1, after: 0, logs: ['/docker-entrypoint.sh: Configuration complete; ready for start up', `${stamp(self.now).slice(0, 19).replaceAll('-', '/').replace('T', ' ')} [emerg] 1#1: ${config.error}`, `nginx: [emerg] ${config.error}`] } : null;
  },
  banner: () => ['/docker-entrypoint.sh: Configuration complete; ready for start up', 'nginx/1.29.4', 'start worker processes'],
  memory: (self) => 12 + self.load * 0.02,
  cpu: (self) => 2 + self.load * 0.4,
  http(self, request) {
    const fixed = replyOf(self, request.path);
    if (fixed) return fixed;
    if (request.path === '/' || request.path.startsWith('/?')) return { status: 200, type: 'text/html', body: `<!doctype html><title>Paperboat</title><h1>Paperboat stationery</h1><p>web ${self.version} on ${self.name}</p>\n` };
    return { status: 404, type: 'text/html', body: '<html><head><title>404 Not Found</title></head><body><center><h1>404 Not Found</h1></center><hr><center>nginx/1.29.4</center></body></html>\n' };
  },
  chatter: (self) => (self.load > 0 && self.uptime % 20 === 0 ? `10.244.1.9 - - "GET / HTTP/1.1" 200 156 "-" "Mozilla/5.0"` : null),
};

const REQUIRED: Record<string, string[]> = { api: ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'REDIS_URL', 'PAYMENTS_URL'], worker: ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'REDIS_URL'] };

export interface PostgresLogin {
  user: string;
  password: string;
  database: string;
}

/** Opens a database session the way a client library does. Returns the error it would throw, or null. */
export function databaseError(self: Process, host: string, port: number, login: PostgresLogin): string | null {
  const dial = self.dial(host, port);
  if (!dial.ok) return dial.error === 'dns' ? `getaddrinfo ENOTFOUND ${host}` : dial.error === 'refused' ? `connect ECONNREFUSED ${host}:${port}` : `connect ETIMEDOUT ${host}:${port}`;
  const { data } = dial.peer;
  if (dial.peer.app !== postgres) return 'Connection terminated unexpectedly';
  if (data[`role:${login.user}`] === undefined || data[`role:${login.user}`] !== login.password) return `password authentication failed for user "${login.user}"`;
  if (data.full === 'yes') return 'could not extend file "base/16384/16402": No space left on device';
  return data[`db:${login.database}`] === undefined ? `database "${login.database}" does not exist` : null;
}

function redisError(self: Process): string | null {
  const match = /^redis:\/\/(?::([^@]*)@)?([^:/]+)(?::(\d+))?/.exec(self.env.REDIS_URL ?? '');
  if (!match) return 'Invalid URL';
  const [, , host, port = '6379'] = match;
  const dial = self.dial(host, Number(port));
  if (dial.ok) return dial.peer.app === redis ? null : 'Protocol error, got "H" as reply type byte';
  return dial.error === 'dns' ? `getaddrinfo ENOTFOUND ${host}` : dial.error === 'refused' ? `connect ECONNREFUSED ${host}:${port}` : `connect ETIMEDOUT ${host}:${port}`;
}

const loginOf = (self: Process): PostgresLogin => ({ user: self.env.DB_USER ?? '', password: self.env.DB_PASSWORD ?? '', database: self.env.DB_NAME ?? '' });
const apiDatabase = (self: Process): string | null => databaseError(self, self.env.DB_HOST ?? '', Number(self.env.DB_PORT ?? 5432), loginOf(self));

/** Versions of the API and what is special about them. */
const API_NEEDS: Record<string, string[]> = { '1.9.0': ['CHECKOUT_TIMEOUT_MS'], '1.9.1': ['CHECKOUT_TIMEOUT_MS'], '1.9.2': ['CHECKOUT_TIMEOUT_MS'] };
/** Version 1.9.1 keeps every response in memory. */
export const LEAKY = '1.9.1';
const READY_PATH: Record<string, string> = { '2.0.0': '/health/ready' };

export function callPayments(self: Process): { ok: boolean; error: string } {
  const match = /^http:\/\/([^:/]+)(?::(\d+))?/.exec(self.env.PAYMENTS_URL ?? '');
  if (!match) return { ok: false, error: 'Invalid URL' };
  const [, host, port = '80'] = match;
  const dial = self.dial(host, Number(port));
  if (!dial.ok) return { ok: false, error: dial.error === 'dns' ? `getaddrinfo ENOTFOUND ${host}` : dial.error === 'refused' ? `connect ECONNREFUSED ${host}:${port}` : `connect ETIMEDOUT ${host}:${port}` };
  const reply = dial.peer.app.http?.(dial.peer, { method: 'POST', host, path: '/charge' });
  return reply && reply.status < 400 ? { ok: true, error: '' } : { ok: false, error: `payments answered ${reply?.status ?? 'nothing'}` };
}

const api: App = {
  boot: 4,
  stop: 3,
  ports: (self) => [Number(self.env.PORT ?? 8080)],
  exit(self) {
    const missing = [...REQUIRED.api, ...(API_NEEDS[self.version] ?? [])].find((name) => !self.env[name]);
    if (missing) return { code: 1, after: 1, logs: [line(self, 'info', `paperboat api ${self.version} starting`), `/app/src/config.js:14`, `    throw new Error(\`Missing required environment variable \${name}\`);`, '', `Error: Missing required environment variable ${missing}`, '    at required (/app/src/config.js:14:11)', '    at Object.<anonymous> (/app/src/config.js:22:12)', 'Node.js v24.12.0'] };
    if (Number.isNaN(Number(self.env.DB_PORT ?? 5432))) return { code: 1, after: 1, logs: [line(self, 'info', `paperboat api ${self.version} starting`), `RangeError [ERR_SOCKET_BAD_PORT]: Port should be >= 0 and < 65536. Received "${self.env.DB_PORT}".`, 'Node.js v24.12.0'] };
    return null;
  },
  banner: (self) => {
    const error = apiDatabase(self);
    return [line(self, 'info', `paperboat api ${self.version} starting`), error ? line(self, 'error', 'database unavailable', { host: self.env.DB_HOST, error }) : line(self, 'info', 'database connected', { host: self.env.DB_HOST }), line(self, 'info', `listening on :${self.env.PORT ?? 8080}`)];
  },
  memory: (self) => 96 + self.load * 0.5 + (self.version === LEAKY ? self.uptime * 2.4 : 0),
  cpu: (self) => 12 + self.load * 9,
  http(self, { method, path }) {
    const [route] = path.split('?');
    if (route === '/healthz') return json(200, { status: 'ok' });
    if (route === (READY_PATH[self.version] ?? '/readyz')) {
      const [database, cache] = [apiDatabase(self), redisError(self)];
      return json(database || cache ? 503 : 200, { status: database || cache ? 'unavailable' : 'ready', database: database ?? 'ok', redis: cache ?? 'ok' });
    }
    if (route === '/version') return json(200, { service: 'api', version: self.version, pod: self.name, log: self.env.LOG_LEVEL ?? 'info' });
    if (route === '/api/products') {
      const error = apiDatabase(self);
      return error ? json(500, { error: 'database', detail: error }) : json(200, { products: ['paper', 'pencil', 'stapler'], pod: self.name, banner: self.env.BANNER ?? '' });
    }
    if (route === '/api/checkout') {
      if (method !== 'POST') return json(405, { error: 'use POST' });
      const error = apiDatabase(self);
      if (error) return json(500, { error: 'database', detail: error });
      const payment = callPayments(self);
      return payment.ok ? json(201, { order: 20_400 + (Math.floor(self.now / 1000) % 600), status: 'paid' }) : json(502, { error: 'payments', detail: payment.error });
    }
    if (route === '/metrics') return text(200, `# TYPE http_requests_total counter\nhttp_requests_total{code="200"} ${Math.round(self.uptime * self.load)}\nprocess_resident_memory_bytes ${Math.round(this.memory(self) * 1_048_576)}\n`);
    return json(404, { error: 'not found' });
  },
  chatter(self) {
    if (self.uptime < 6) return null;
    if (self.uptime % 10 === 0) {
      const database = apiDatabase(self);
      if (database) return line(self, 'error', 'database query failed', { host: self.env.DB_HOST, error: database });
      const cache = redisError(self);
      if (cache) return line(self, 'error', 'redis unavailable', { error: cache });
      const payment = callPayments(self);
      if (!payment.ok) return line(self, 'error', 'POST /api/checkout failed', { status: 502, upstream: self.env.PAYMENTS_URL, error: payment.error });
    }
    if (self.version === LEAKY && self.uptime % 15 === 0) return line(self, 'warn', 'response cache grows', { entries: Math.round(self.uptime * 40), heapMi: Math.round(this.memory(self)) });
    return self.load > 0 && self.uptime % 15 === 0 ? line(self, 'info', 'GET /api/products', { status: 200, ms: 8 + (self.uptime % 7) }) : null;
  },
};

const payments: App = {
  boot: 2,
  stop: 1,
  ports: (self) => [Number(self.env.PORT ?? 8080)],
  exit: (self) => (self.env.PROVIDER_KEY ? null : { code: 2, after: 0, logs: [`${stamp(self.now)} FATAL config: PROVIDER_KEY is empty`] }),
  banner: (self) => [`${stamp(self.now)} INFO payments ${self.version} listening on :${self.env.PORT ?? 8080}`],
  memory: () => 22,
  cpu: (self) => 4 + self.load * 3,
  http: (self, { path }) => (path === '/healthz' ? text(200, 'ok') : path === '/charge' ? json(200, { charged: true, by: self.name }) : json(404, { error: 'not found' })),
  chatter: (self) => (self.load > 0 && self.uptime % 20 === 0 ? `${stamp(self.now)} INFO charge accepted provider=stripe-test` : null),
};

const worker: App = {
  boot: 1,
  stop: 8,
  ports: () => [],
  exit(self) {
    const missing = REQUIRED.worker.find((name) => !self.env[name]);
    if (missing) return { code: 1, after: 1, logs: [`Error: Missing required environment variable ${missing}`] };
    const error = redisError(self);
    return error ? { code: 1, after: 3, logs: [line(self, 'info', `paperboat worker ${self.version} starting`), line(self, 'error', 'cannot reach the queue', { error })] } : null;
  },
  banner: (self) => [line(self, 'info', `paperboat worker ${self.version} starting`), line(self, 'info', 'waiting for jobs', { queue: 'orders' })],
  memory: () => 70,
  cpu: () => 18,
  chatter: (self) => (self.uptime > 0 && self.uptime % 25 === 0 ? line(self, 'info', 'order confirmed', { order: 20_400 + (self.uptime % 500), ms: 41 }) : null),
};

// --- Data stores -------------------------------------------------------------------------------

/** Creates the first role and database on an empty volume, and never again: a changed password in the environment changes nothing here. */
export function initPostgres(data: Record<string, string>, env: Readonly<Record<string, string>>): boolean {
  if (data.initialized) return false;
  const user = env.POSTGRES_USER ?? 'postgres';
  data.initialized = 'yes';
  data[`role:${user}`] = env.POSTGRES_PASSWORD ?? '';
  data[`db:${env.POSTGRES_DB ?? user}`] = user;
  return true;
}

export const postgres: App = {
  boot: 3,
  stop: 2,
  ports: () => [5432],
  exit(self) {
    if (!self.env.POSTGRES_PASSWORD && !self.data.initialized) return { code: 1, after: 0, logs: ['Error: Database is uninitialized and superuser password is not specified.', '       You must specify POSTGRES_PASSWORD to a non-empty value for the', '       superuser. For example, "-e POSTGRES_PASSWORD=password" on "docker run".'] };
    if (self.data.full === 'yes') return { code: 1, after: 4, logs: [`${stamp(self.now)} [1] LOG:  starting PostgreSQL 18.1`, `${stamp(self.now)} [29] PANIC:  could not write to file "pg_wal/xlogtemp.29": No space left on device`, `${stamp(self.now)} [1] LOG:  startup process (PID 29) was terminated by signal 6: Aborted`, `${stamp(self.now)} [1] LOG:  aborting startup due to startup process failure`] };
    return null;
  },
  banner(self) {
    const fresh = initPostgres(self.data, self.env);
    return [...(fresh ? ['The files belonging to this database system will be owned by user "postgres".', 'PostgreSQL init process complete; ready for start up.'] : ['PostgreSQL Database directory appears to contain a database; Skipping initialization']), `${stamp(self.now)} [1] LOG:  listening on IPv4 address "0.0.0.0", port 5432`, `${stamp(self.now)} [1] LOG:  database system is ready to accept connections`];
  },
  memory: () => 180,
  cpu: (self) => 25 + self.load,
  chatter: (self) => (self.uptime > 0 && self.uptime % 300 === 0 ? `${stamp(self.now)} [27] LOG:  checkpoint complete: wrote 42 buffers (0.3%)` : null),
};

export const redis: App = {
  boot: 1,
  stop: 1,
  ports: () => [6379],
  banner: () => ['1:C * oO0OoO0OoO0Oo Redis is starting oO0OoO0OoO0Oo', '1:M * Running mode=standalone, port=6379.', '1:M * Ready to accept connections tcp'],
  memory: () => 14,
  cpu: () => 6,
};

// --- The platform ------------------------------------------------------------------------------

/** A program that starts, listens, and has little else to tell. */
const daemon = (ports: number[], memory: number, cpu: number, log: string, extra: Partial<App> = {}): App => ({
  boot: 2,
  stop: 1,
  ports: () => ports,
  banner: () => [log],
  memory: () => memory,
  cpu: () => cpu,
  http: (_self, { path }) => (/^\/(healthz|livez|readyz|health|ready|-\/healthy|-\/ready|ping)/.test(path) ? text(200, 'ok') : text(404, '404 page not found\n')),
  ...extra,
});

const COREDNS_PLUGINS = new Set(['errors', 'health', 'ready', 'kubernetes', 'prometheus', 'forward', 'cache', 'loop', 'reload', 'loadbalance', 'log', 'hosts', 'rewrite', 'template', 'file', 'import', 'autopath']);

/** The first mistake in a Corefile, as CoreDNS prints it. */
export function corefileError(text2: string | null): string | null {
  if (text2 === null) return 'loading Caddyfile via flag: open /etc/coredns/Corefile: no such file or directory';
  let depth = 0;
  for (const [index, raw] of text2.split('\n').entries()) {
    const code = raw.replace(/#.*/, '').trim();
    if (code === '') continue;
    const word = code.split(/[\s{]/)[0];
    if (depth === 1 && word !== '' && word !== '}' && !COREDNS_PLUGINS.has(word)) return `/etc/coredns/Corefile:${index + 1} - Error during parsing: Unknown directive '${word}'`;
    depth += (code.match(/\{/g) ?? []).length - (code.match(/\}/g) ?? []).length;
  }
  return depth !== 0 ? "/etc/coredns/Corefile - Error during parsing: Unexpected EOF, expecting '}'" : null;
}

const coredns = daemon([53, 8080, 8181, 9153], 24, 4, '.:53\nCoreDNS-1.13.2\nlinux/amd64, go1.25.5', {
  exit(self) {
    const error = corefileError(self.file('/etc/coredns/Corefile'));
    return error ? { code: 1, after: 0, logs: [error] } : null;
  },
});

const SCHEDULER_FLAGS = new Set(['authentication-kubeconfig', 'authorization-kubeconfig', 'bind-address', 'kubeconfig', 'leader-elect', 'config', 'v', 'profiling']);
/** Control plane programs refuse to start with a flag they do not know or a file that is not there. */
const strict = (known: Set<string>, ports: number[], memory: number, cpu: number, log: string): App =>
  daemon(ports, memory, cpu, log, {
    exit(self) {
      const flags = self.args.filter((arg) => arg.startsWith('--')).map((arg) => arg.slice(2).split('='));
      const unknown = flags.find(([name]) => !known.has(name));
      if (unknown) return { code: 1, after: 0, logs: [`Error: unknown flag: --${unknown[0]}`, 'Usage:', '  kube-scheduler [flags]'] };
      const missing = flags.find(([name, value]) => name.endsWith('kubeconfig') && self.file(value ?? '') === null);
      return missing ? { code: 1, after: 0, logs: [`E  "command failed" err="stat ${missing[1]}: no such file or directory"`] } : null;
    },
  });

const NODE_BUILTINS = new Set(['assert', 'crypto', 'fs', 'http', 'https', 'os', 'path', 'url', 'util']);
/** A Node service built by hand: it starts only if the image really holds what it needs. */
const nodeApp: App = {
  boot: 1,
  stop: 1,
  ports: (self) => [Number(self.env.PORT ?? 8080)],
  exit(self) {
    const [main = 'server.js'] = self.args.filter((arg) => arg !== 'node' && !arg.startsWith('-'));
    const home = self.cwd.replace(/\/$/, '');
    const path = main.startsWith('/') ? main : `${home}/${main}`;
    const lost = (name: string) => ({ code: 1, after: 0, logs: ['node:internal/modules/cjs/loader:1423', '  throw err;', '  ^', '', `Error: Cannot find module '${name}'`, "  code: 'MODULE_NOT_FOUND'", '', 'Node.js v24.12.0'] });
    const source = self.file(path);
    if (source === null) return lost(path);
    const near = path.slice(0, path.lastIndexOf('/'));
    for (const [, wanted] of source.matchAll(/require\('([a-z][\w-]*)'\)/g)) if (!NODE_BUILTINS.has(wanted) && [near, home].every((dir) => self.file(`${dir}/node_modules/${wanted}/package.json`) === null)) return lost(wanted);
    for (const [, name] of source.matchAll(/required\('(\w+)'\)/g)) if (!self.env[name]) return { code: 1, after: 0, logs: [`Error: Missing required environment variable ${name}`, `    at required (${path}:5:32)`, 'Node.js v24.12.0'] };
    return null;
  },
  banner: (self) => [`${stamp(self.now)} INFO notify ${self.version} channel=${self.env.CHANNEL ?? 'email'} listening on :${self.env.PORT ?? 8080}`],
  memory: () => 46,
  cpu: () => 5,
  http: (self, { path }) => (path === '/healthz' ? text(200, 'ok\n') : path === '/version' || path === '/' ? json(200, { service: 'notify', version: self.version, channel: self.env.CHANNEL ?? 'email', host: self.name }) : json(404, { error: 'not found' })),
};

/** Serves until it is told to stop. The entry point of utility images decides the rest. */
const shell = daemon([], 2, 1, '', { banner: () => [], stop: null });

export const APPS: Readonly<Record<string, App>> = {
  web,
  api,
  payments,
  worker,
  postgres,
  redis,
  coredns,
  'kube-scheduler': strict(SCHEDULER_FLAGS, [10259], 32, 6, 'I  "Successfully acquired lease" lock="kube-system/kube-scheduler"'),
  'kube-controller-manager': daemon([10257], 74, 18, 'I  "Successfully acquired lease" lock="kube-system/kube-controller-manager"'),
  'kube-apiserver': daemon([6443], 420, 86, 'I  "Serving securely on [::]:6443"'),
  etcd: daemon([2379, 2380, 2381], 140, 42, '{"level":"info","msg":"ready to serve client requests"}'),
  'kube-proxy': daemon([10256], 24, 2, 'I  "Using nftables Proxier"'),
  calico: daemon([9099], 130, 28, 'bird: BGP peers established'),
  'metrics-server': daemon([10250], 34, 5, 'I  Serving securely on [::]:10250'),
  csi: daemon([9808], 28, 3, 'I  "CSI driver" name="csi.paperboat.example" version="v1.14.0"'),
  metallb: daemon([7472], 26, 3, '{"level":"info","msg":"starting MetalLB"}'),
  traefik: daemon([8000, 8443, 8080], 72, 14, 'INF Traefik version 3.6.4 built on 2026-11-18', { stop: 5 }),
  'cert-manager': daemon([9402, 10250], 38, 3, 'I  "starting cert-manager" version="v1.19.2"'),
  prometheus: daemon([9090], 620, 110, 'level=INFO msg="Server is ready to receive web requests."', { boot: 6 }),
  alertmanager: daemon([9093], 40, 3, 'level=INFO msg="Listening on" address=[::]:9093'),
  grafana: daemon([3000], 96, 8, 'logger=http.server level=info msg="HTTP Server Listen" address=[::]:3000'),
  'node-exporter': daemon([9100], 14, 2, 'level=INFO msg="Listening on" address=[::]:9100'),
  'kube-state-metrics': daemon([8080, 8081], 30, 3, 'I  "Starting metrics server: [::]:8080"'),
  nginx: { ...web, ports: (self) => (self.file(NGINX_CONF) === null ? [80] : web.ports(self)), http: (self, request) => {
    const page = self.file(`/usr/share/nginx/html${request.path === '/' ? '/index.html' : request.path}`);
    if (page !== null) return { status: 200, type: /\.html$|\/$/.test(request.path) ? 'text/html' : 'text/plain', body: page };
    return request.path === '/' ? { status: 403, type: 'text/html', body: '<html>\n<head><title>403 Forbidden</title></head>\n<body>\n<center><h1>403 Forbidden</h1></center>\n<hr><center>nginx/1.29.4</center>\n</body>\n</html>\n' } : (web.http as NonNullable<App['http']>)(self, request);
  } },
  notify: daemon([8080], 18, 3, '', { banner: (self) => [`${stamp(self.now)} INFO notify ${self.version} channel=${self.env.CHANNEL ?? 'email'} listening on :8080`], http: (self, { path }) => (path === '/healthz' ? text(200, 'ok') : path === '/version' ? json(200, { service: 'notify', version: self.version, channel: self.env.CHANNEL ?? 'email' }) : json(404, { error: 'not found' })) }),
  shell,
  'node-app': nodeApp,
  /** The node image with nothing to run: a REPL without a terminal ends at once. */
  node: { ...shell, exit: () => ({ code: 0, after: 0, logs: [] }) },
};
