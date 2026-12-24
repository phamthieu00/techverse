import { appendLog, clock, firewallVerdict, hostByIp, identityOf, resolvePath, type Host, type Service, type World } from '@techverse/practice-room';

/**
 * The services of the lab: nginx, OpenSSH, Redis and the shop application.
 * Each one parses its real configuration format, and only when it starts or
 * reloads, so a fix has to be written *and* applied.
 */
export interface Listener {
  port: number;
  /** `0.0.0.0` or `127.0.0.1`. */
  address: string;
  service: Service;
  process: string;
  /** Name nmap prints for the port. */
  protocol: string;
  version: string;
}

export const NGINX_SITES = '/etc/nginx/sites-enabled';
export const SSHD_CONFIG = '/etc/ssh/sshd_config';
export const REDIS_CONFIG = '/etc/redis/redis.conf';
export const SHOP_ENV = '/srv/shop/.env';

// --- nginx ---------------------------------------------------------------------

interface NginxLocation {
  modifier: '' | '=' | '^~' | '~' | '~*';
  match: string;
  directives: Map<string, string[]>;
}
interface NginxServer {
  port: number;
  locations: NginxLocation[];
}

class NginxError extends Error {}

const NGINX_DIRECTIVES = new Set(['listen', 'server_name', 'alias', 'root', 'proxy_pass', 'proxy_set_header', 'return', 'deny', 'allow', 'autoindex', 'index', 'add_header', 'access_log', 'error_log', 'try_files', 'expires', 'internal', 'client_max_body_size', 'server_tokens']);

function parseNginx(path: string, text: string): NginxServer[] {
  const tokens: { text: string; line: number }[] = [];
  text.split('\n').forEach((raw, index) => {
    for (const match of raw.replace(/(^|\s)#.*$/, '').matchAll(/"[^"]*"|'[^']*'|[{};]|[^\s{};]+/g)) tokens.push({ text: match[0].replace(/^["']|["']$/g, ''), line: index + 1 });
  });
  let position = 0;
  const lastLine = text.replace(/\n+$/, '').split('\n').length;
  const statement = (): { words: string[]; line: number; end: string } | null => {
    const words: string[] = [];
    const line = tokens[position]?.line ?? lastLine;
    while (position < tokens.length) {
      const token = tokens[position++];
      if (token.text === ';' || token.text === '{' || token.text === '}') {
        if (token.text === '}' && words.length > 0) throw new NginxError(`directive "${words[0]}" is not terminated by ";" in ${path}:${token.line}`);
        return { words, line, end: token.text };
      }
      words.push(token.text);
    }
    if (words.length > 0) throw new NginxError(`unexpected end of file, expecting ";" or "}" in ${path}:${lastLine}`);
    return null;
  };

  const servers: NginxServer[] = [];
  for (let entry = statement(); entry; entry = statement()) {
    if (entry.end === '}') throw new NginxError(`unexpected "}" in ${path}:${entry.line}`);
    if (entry.words[0] !== 'server' || entry.end !== '{') throw new NginxError(`"${entry.words[0] ?? entry.end}" directive is not allowed here in ${path}:${entry.line}`);
    const server: NginxServer = { port: 80, locations: [] };
    servers.push(server);
    for (;;) {
      const inner = statement();
      if (!inner) throw new NginxError(`unexpected end of file, expecting "}" in ${path}:${lastLine}`);
      if (inner.end === '}') break;
      const [name, ...args] = inner.words;
      if (name === 'location' && inner.end === '{') {
        const hasModifier = ['=', '^~', '~', '~*'].includes(args[0]);
        const location: NginxLocation = { modifier: (hasModifier ? args[0] : '') as NginxLocation['modifier'], match: args[hasModifier ? 1 : 0] ?? '', directives: new Map() };
        if (!location.match) throw new NginxError(`invalid number of arguments in "location" directive in ${path}:${inner.line}`);
        for (;;) {
          const directive = statement();
          if (!directive) throw new NginxError(`unexpected end of file, expecting "}" in ${path}:${lastLine}`);
          if (directive.end === '}') break;
          if (directive.end === '{') throw new NginxError(`unexpected "{" in ${path}:${directive.line}`);
          if (!NGINX_DIRECTIVES.has(directive.words[0])) throw new NginxError(`unknown directive "${directive.words[0]}" in ${path}:${directive.line}`);
          location.directives.set(directive.words[0], directive.words.slice(1));
        }
        if (location.directives.has('alias') && location.directives.has('root')) throw new NginxError(`"root" directive is duplicate, "alias" directive was specified earlier in ${path}:${inner.line}`);
        server.locations.push(location);
      } else if (inner.end === '{') {
        throw new NginxError(`unknown directive "${name}" in ${path}:${inner.line}`);
      } else {
        if (!NGINX_DIRECTIVES.has(name)) throw new NginxError(`unknown directive "${name}" in ${path}:${inner.line}`);
        if (name === 'listen') server.port = Number(args[0].replace(/^.*:/, '')) || 80;
      }
    }
  }
  return servers;
}

function loadedSites(files: Record<string, string>): NginxServer[] {
  return Object.entries(files).flatMap(([path, text]) => parseNginx(path, text));
}

// --- OpenSSH -------------------------------------------------------------------

const SSHD_DEFAULTS: Record<string, string> = {
  port: '22',
  passwordauthentication: 'yes',
  pubkeyauthentication: 'yes',
  permitrootlogin: 'prohibit-password',
  kbdinteractiveauthentication: 'yes',
  permitemptypasswords: 'no',
  maxauthtries: '6',
  x11forwarding: 'no',
  allowusers: '',
  denyusers: '',
  usepam: 'yes',
  subsystem: '',
  printmotd: 'yes',
  acceptenv: '',
};
const YES_NO = new Set(['passwordauthentication', 'pubkeyauthentication', 'kbdinteractiveauthentication', 'permitemptypasswords', 'x11forwarding', 'usepam', 'printmotd']);

/** Effective settings. As in OpenSSH, the FIRST value found for a keyword wins, drop-in files included. */
export function sshdSettings(files: Record<string, string>): { settings: Record<string, string>; error?: string } {
  const found: Record<string, string> = {};
  let error: string | undefined;
  const readFile = (path: string) => {
    (files[path] ?? '').split('\n').forEach((raw, index) => {
      const line = raw.replace(/#.*/, '').trim();
      if (!line) return;
      const [keyword, ...rest] = line.split(/[\s=]+/);
      const key = keyword.toLowerCase();
      const value = rest.join(' ');
      if (key === 'include') {
        for (const name of Object.keys(files).filter((file) => file.startsWith('/etc/ssh/sshd_config.d/')).sort()) readFile(name);
      } else if (!(key in SSHD_DEFAULTS)) error ??= `${path}: line ${index + 1}: Bad configuration option: ${keyword}`;
      else if (YES_NO.has(key) && value !== 'yes' && value !== 'no') error ??= `${path} line ${index + 1}: unsupported option "${value}".`;
      else found[key] ??= value;
    });
  };
  readFile(SSHD_CONFIG);
  return { settings: { ...SSHD_DEFAULTS, ...found }, ...(error ? { error } : {}) };
}

// --- Redis and the shop ----------------------------------------------------------

interface RedisSettings {
  bind: string[];
  port: number;
  protectedMode: boolean;
  password: string | null;
}

export function redisSettings(files: Record<string, string>): RedisSettings {
  const settings: RedisSettings = { bind: ['*'], port: 6379, protectedMode: true, password: null };
  for (const raw of (files[REDIS_CONFIG] ?? '').split('\n')) {
    const [key, ...args] = raw.replace(/^\s*#.*/, '').trim().split(/\s+/);
    if (key === 'bind') settings.bind = args.map((address) => address.replace(/^-/, ''));
    else if (key === 'port') settings.port = Number(args[0]) || 6379;
    else if (key === 'protected-mode') settings.protectedMode = args[0] !== 'no';
    else if (key === 'requirepass') settings.password = args[0]?.replace(/^"|"$/g, '') || null;
  }
  return settings;
}

export function envFile(text: string): Record<string, string> {
  return Object.fromEntries(
    text.split('\n').flatMap((line) => {
      const match = /^\s*([A-Z_]+)=(.*)$/.exec(line);
      return match ? [[match[1], match[2].trim().replace(/^"|"$/g, '')]] : [];
    }),
  );
}

// --- Starting and reloading ----------------------------------------------------------

/** The configuration files a service reads, as they are on disk now. */
export function configOnDisk(host: Host, id: string): Record<string, string> {
  const read = (path: string) => (host.fs.exists(path) ? { [path]: host.fs.read(path) } : {});
  const readDir = (dir: string, suffix = '') =>
    host.fs.exists(dir)
      ? Object.fromEntries(host.fs.list(dir).flatMap(([name, node]) => (node.type === 'file' && name.endsWith(suffix) ? [[`${dir}/${name}`, node.content]] : [])))
      : {};
  switch (id) {
    case 'nginx':
      return readDir(NGINX_SITES);
    case 'ssh':
      return { ...read(SSHD_CONFIG), ...readDir('/etc/ssh/sshd_config.d', '.conf') };
    case 'redis':
      return read(REDIS_CONFIG);
    case 'shop':
      return read(SHOP_ENV);
    default:
      return {};
  }
}

/** The message the service's own syntax check prints, or null when the configuration is fine. */
export function configError(host: Host, id: string): string | null {
  const files = configOnDisk(host, id);
  if (id === 'nginx') {
    try {
      loadedSites(files);
      return null;
    } catch (error) {
      return error instanceof NginxError ? error.message : String(error);
    }
  }
  if (id === 'ssh') return sshdSettings(files).error ?? null;
  return null;
}

/** Reads the configuration again. A running service keeps its old settings when the new ones are broken. */
export function applyConfig(world: World, host: Host, id: string): boolean {
  const service = host.services.get(id);
  if (!service || configError(host, id)) return false;
  service.loaded = configOnDisk(host, id);
  service.since = world.now;
  return true;
}

export function startServices(world: World, host: Host): void {
  for (const service of host.services.values()) {
    const since = service.since;
    applyConfig(world, host, service.id);
    service.since = since;
  }
}

export const sshSettings = (host: Host): Record<string, string> => sshdSettings(host.services.get('ssh')?.loaded ?? {}).settings;

// --- Who is listening ------------------------------------------------------------------

export function listeners(host: Host): Listener[] {
  const list: Listener[] = [];
  for (const service of host.services.values()) {
    if (!service.running) continue;
    if (service.id === 'ssh') {
      list.push({ port: Number(sshSettings(host).port) || 22, address: '0.0.0.0', service, process: 'sshd', protocol: 'ssh', version: 'OpenSSH 9.6p1 Ubuntu 3ubuntu13.5 (Ubuntu Linux; protocol 2.0)' });
    } else if (service.id === 'nginx') {
      for (const port of new Set(loadedSites(service.loaded).map((server) => server.port))) {
        list.push({ port, address: '0.0.0.0', service, process: 'nginx', protocol: 'http', version: 'nginx 1.24.0 (Ubuntu)' });
      }
    } else if (service.id === 'redis') {
      const { bind, port } = redisSettings(service.loaded);
      const open = bind.some((address) => address === '*' || address === '0.0.0.0' || address === host.ip);
      list.push({ port, address: open ? '0.0.0.0' : '127.0.0.1', service, process: 'redis-server', protocol: 'redis', version: 'Redis key-value store 7.0.15' });
    } else if (service.id === 'shop') {
      list.push({ port: 3000, address: '127.0.0.1', service, process: 'node', protocol: 'http', version: 'Node.js Express framework' });
    }
  }
  return list.sort((a, b) => a.port - b.port);
}

export type Connection = { state: 'open'; host: Host; listener: Listener } | { state: 'closed' | 'filtered' | 'down' };

/** Opens a TCP connection from one machine to an address. This is the only way anything in the lab talks. */
export function connect(world: World, from: Host, ip: string, port: number): Connection {
  const local = ip === '127.0.0.1' || ip === from.ip;
  const host = local ? from : hostByIp(world, ip);
  if (!host) return { state: 'down' };
  const verdict = firewallVerdict(host, local ? '127.0.0.1' : from.ip, port);
  if (verdict === 'drop') return { state: 'filtered' };
  if (verdict === 'reject') return { state: 'closed' };
  const listener = listeners(host).find((entry) => entry.port === port && (entry.address === '0.0.0.0' || ip === '127.0.0.1'));
  return listener ? { state: 'open', host, listener } : { state: 'closed' };
}

// --- Redis as a client sees it --------------------------------------------------------------

/** Whether a machine can read this Redis without knowing a password. */
export function redisOpenTo(world: World, from: Host, ip: string, port: number): boolean {
  const target = connect(world, from, ip, port);
  if (target.state !== 'open' || target.listener.protocol !== 'redis') return false;
  const settings = redisSettings(target.listener.service.loaded);
  return !settings.password && !(settings.protectedMode && settings.bind.includes('*'));
}

/** Runs one Redis command. `password` is what the client authenticated with. */
export function redisCommand(world: World, from: Host, ip: string, port: number, password: string | null, words: string[]): { reply: string; ok: boolean } {
  const target = connect(world, from, ip, port);
  if (target.state !== 'open' || target.listener.protocol !== 'redis') {
    const reason = target.state === 'filtered' || target.state === 'down' ? 'Connection timed out' : 'Connection refused';
    world.facts.add('redis:refused');
    return { reply: `Could not connect to Redis at ${ip}:${port}: ${reason}`, ok: false };
  }
  const { host } = target;
  const settings = redisSettings(target.listener.service.loaded);
  const remote = host !== from;
  const command = (words[0] ?? 'PING').toUpperCase();
  const args = words.slice(1);
  if (remote && !redisOpenTo(world, from, ip, port)) world.facts.add('redis:refused');
  if (remote && settings.protectedMode && settings.bind.includes('*') && !settings.password) {
    return { reply: '(error) DENIED Redis is running in protected mode because protected mode is enabled and no password is set for the default user.', ok: false };
  }
  if (command === 'AUTH') {
    if (!settings.password) return { reply: '(error) ERR AUTH <password> called without any password configured for the default user. Are you sure your configuration is correct?', ok: false };
    return args[args.length - 1] === settings.password ? { reply: 'OK', ok: true } : { reply: '(error) WRONGPASS invalid username-password pair or user is disabled.', ok: false };
  }
  if (settings.password && password !== settings.password) return { reply: '(error) NOAUTH Authentication required.', ok: false };
  if (remote) world.facts.add('redis:open-access');

  const pattern = (text: string) => new RegExp(`^${text.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  switch (command) {
    case 'PING':
      return { reply: 'PONG', ok: true };
    case 'DBSIZE':
      return { reply: `(integer) ${host.redis.size}`, ok: true };
    case 'KEYS': {
      if (!args[0]) return { reply: "(error) ERR wrong number of arguments for 'keys' command", ok: false };
      const keys = [...host.redis.keys()].filter((key) => pattern(args[0]).test(key)).sort();
      return { reply: keys.length === 0 ? '(empty array)' : keys.map((key, index) => `${index + 1}) "${key}"`).join('\n'), ok: true };
    }
    case 'GET': {
      const value = host.redis.get(args[0] ?? '');
      if (value !== undefined && remote) world.facts.add(`redis:read:${args[0].split(':')[0]}`);
      return { reply: value === undefined ? '(nil)' : JSON.stringify(value), ok: true };
    }
    case 'TYPE':
      return { reply: host.redis.has(args[0] ?? '') ? 'string' : 'none', ok: true };
    case 'TTL':
      return { reply: `(integer) ${host.redis.has(args[0] ?? '') ? 5400 : -2}`, ok: true };
    case 'INFO':
      return { reply: `# Server\nredis_version:7.0.15\nos:Linux 6.8.0-49-generic x86_64\ntcp_port:${settings.port}\nconfig_file:${REDIS_CONFIG}\n\n# Keyspace\ndb0:keys=${host.redis.size},expires=${host.redis.size},avg_ttl=5400000`, ok: true };
    default:
      return { reply: `(error) ERR unknown command '${words[0]}', with args beginning with: ${args.map((arg) => `'${arg}' `).join('')}`.trimEnd(), ok: false };
  }
}

// --- HTTP --------------------------------------------------------------------------------------

export interface HttpRequest {
  method: string;
  host: string;
  /** Path and query exactly as sent. */
  target: string;
  agent: string;
  body?: string;
}

export interface HttpResponse {
  status: number;
  type: string;
  body: string;
  server: string;
  location?: string;
  /** The file on disk that was sent, if it was one. */
  file?: string;
}

const REASON: Record<number, string> = { 200: 'OK', 301: 'Moved Permanently', 302: 'Found', 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 500: 'Internal Server Error', 502: 'Bad Gateway' };
export const reason = (status: number): string => REASON[status] ?? 'Unknown';

const NGINX = 'nginx/1.24.0 (Ubuntu)';
const TYPES: Record<string, string> = { css: 'text/css', svg: 'image/svg+xml', js: 'text/javascript', html: 'text/html', txt: 'text/plain' };

function errorPage(status: number): HttpResponse {
  const title = `${status} ${reason(status)}`;
  return { status, type: 'text/html', server: NGINX, body: `<html>\n<head><title>${title}</title></head>\n<body>\n<center><h1>${title}</h1></center>\n<hr><center>${NGINX}</center>\n</body>\n</html>\n` };
}

/** Decodes and normalises the path the way nginx does before it looks for a location. */
function normaliseUri(target: string): string | null {
  let path = target.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  const parts: string[] = [];
  for (const part of path.split('/').slice(1)) {
    if (part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else if (part !== '' || parts[parts.length - 1] !== '') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

function nginxResponse(host: Host, service: Service, port: number, request: HttpRequest): HttpResponse {
  const uri = normaliseUri(request.target);
  if (uri === null) return errorPage(400);
  const server = loadedSites(service.loaded).find((entry) => entry.port === port);
  if (!server) return errorPage(404);

  const exact = server.locations.find((entry) => entry.modifier === '=' && entry.match === uri);
  const prefix = server.locations
    .filter((entry) => (entry.modifier === '' || entry.modifier === '^~') && uri.startsWith(entry.match))
    .sort((a, b) => b.match.length - a.match.length)[0];
  const regex = prefix?.modifier === '^~' ? undefined : server.locations.find((entry) => entry.modifier.startsWith('~') && new RegExp(entry.match, entry.modifier === '~*' ? 'i' : '').test(uri));
  const location = exact ?? regex ?? prefix;
  if (!location) return errorPage(404);

  const { directives } = location;
  const returned = directives.get('return');
  if (returned) return errorPage(Number(returned[0]) || 404);
  if (directives.get('deny')?.[0] === 'all') return errorPage(403);

  const alias = directives.get('alias')?.[0];
  const root = directives.get('root')?.[0];
  if (alias !== undefined || root !== undefined) {
    // `alias` replaces the matched prefix and glues the rest on, whatever the rest is.
    const file = resolvePath('/', alias !== undefined ? alias + uri.slice(location.match.length) : `${root}${uri}`);
    const worker = identityOf(host, 'www-data');
    try {
      const node = host.fs.stat(file, worker);
      if (node.type === 'dir') return uri.endsWith('/') ? errorPage(403) : { ...errorPage(301), location: `http://${request.host}${uri}/` };
      return { status: 200, type: TYPES[file.slice(file.lastIndexOf('.') + 1)] ?? 'application/octet-stream', server: NGINX, body: host.fs.read(file, worker), file };
    } catch (error) {
      return errorPage(error instanceof Error && error.message === 'Permission denied' ? 403 : 404);
    }
  }
  if (directives.has('proxy_pass')) {
    const shop = host.services.get('shop');
    return shop?.running ? { ...shopResponse(host, shop, uri), server: NGINX } : errorPage(502);
  }
  return errorPage(404);
}

/** What the shop needs from Redis, using the address and password in its own configuration. */
function shopRedis(host: Host, shop: Service): string | null {
  const url = envFile(shop.loaded[SHOP_ENV] ?? '').REDIS_URL ?? '';
  const match = /^redis:\/\/(?:[^:@]*:([^@]*)@)?([^:/]+):(\d+)/.exec(url);
  if (!match) return 'REDIS_URL is missing or malformed';
  const [, password, address, port] = match;
  const redis = host.services.get('redis');
  if (!redis) return null;
  const settings = redisSettings(redis.loaded);
  const wanted = address === 'localhost' ? '127.0.0.1' : address;
  const bound = settings.bind.some((entry) => entry === '*' || entry === '0.0.0.0' || entry === wanted);
  if (!redis.running || !bound || Number(port) !== settings.port) return `connect ECONNREFUSED ${wanted}:${port}`;
  if (settings.password && password !== settings.password) return password ? 'WRONGPASS invalid username-password pair or user is disabled.' : 'NOAUTH Authentication required.';
  return null;
}

function shopResponse(host: Host, shop: Service, uri: string): HttpResponse {
  const respond = (status: number, body: string, type = 'text/html; charset=utf-8', location?: string): HttpResponse => ({ status, type, body, server: 'Express', ...(location ? { location } : {}) });
  if (uri === '/robots.txt') return respond(200, 'User-agent: *\nDisallow: /admin\n', 'text/plain');
  if (uri === '/admin') return respond(302, '', 'text/plain', '/login');
  const broken = shopRedis(host, shop);
  if (broken) return respond(500, `<h1>Something went wrong</h1>\n<!-- cart: ${broken} -->\n`);
  const carts = [...host.redis.keys()].filter((key) => key.startsWith('cart:')).length;
  if (uri === '/') {
    return respond(
      200,
      `<!doctype html>\n<html lang="en">\n<head>\n  <title>Paperboat: paper, pens and small joys</title>\n  <link rel="stylesheet" href="/static/shop.css">\n</head>\n<body>\n  <img src="/static/logo.svg" alt="Paperboat">\n  <h1>Free shipping before the new year</h1>\n  <p>${carts} people have a cart open right now.</p>\n  <a href="/login">Sign in</a>\n</body>\n</html>\n`,
    );
  }
  if (uri === '/login') return respond(200, '<!doctype html>\n<title>Sign in</title>\n<form method="post"><input name="email"><input name="password" type="password"><button>Sign in</button></form>\n');
  return respond(404, 'Not found\n', 'text/plain');
}

export type HttpResult = { response: HttpResponse; host: Host } | { failure: 'refused' | 'timeout' | 'not-http' };

/** Asks a web server without leaving a trace: no log line, no fact. Objectives use this to check a fix. */
export function probeHttp(world: World, from: Host, ip: string, port: number, request: HttpRequest): HttpResult {
  const target = connect(world, from, ip, port);
  if (target.state !== 'open') return { failure: target.state === 'closed' ? 'refused' : 'timeout' };
  if (target.listener.protocol !== 'http') return { failure: 'not-http' };
  const { host, listener } = target;
  if (listener.service.id === 'shop') return { host, response: shopResponse(host, listener.service, normaliseUri(request.target) ?? '/') };
  return { host, response: nginxResponse(host, listener.service, port, request) };
}

/** A request the learner makes: it lands in the access log like any other. */
export function httpRequest(world: World, from: Host, ip: string, port: number, request: HttpRequest): HttpResult {
  const result = probeHttp(world, from, ip, port, request);
  if ('failure' in result || port === 3000) return result;
  const { host, response } = result;
  const client = host === from ? '127.0.0.1' : from.ip;
  appendLog(world, host, '/var/log/nginx/access.log', `${client} - - [${clock.access(world.now)}] "${request.method} ${request.target} HTTP/1.1" ${response.status} ${response.body.length} "-" "${request.agent}"`);
  if (host !== from && request.target.includes('..')) world.facts.add(response.status === 200 ? 'traversal:open' : 'traversal:blocked');
  if (host !== from) world.facts.add(response.file ? `served:${response.file}` : `visited:${response.status}`);
  return result;
}
