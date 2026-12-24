import { L } from '@techverse/i18n';
import { accountOf, basename, clock, failure, firewallVerdict, flags, hostByIp, identity, inNetwork, isIPv4, logAuth, md5, pathOf, readFile, reasonOf, resolveName, ROOT, type Command, type Ctx, type Host, type Interactive, type Result } from '@techverse/practice-room';
import { connect, httpRequest, listeners, reason, redisCommand, sshSettings, type HttpResponse, type Listener } from '../services';

/** Programs that talk to other machines. Each one refuses to leave the agreed scope. */

function outside(ctx: Ctx, target: string): Result {
  ctx.world.facts.add('out-of-scope');
  return {
    err: `${target}: refused by the lab, outside the agreed scope (${ctx.world.scope})\n`,
    code: 1,
    note: L(
      'Nothing was sent. A tester only touches what the client signed off on; the scope is in scope.txt on your workbench.',
      'Không có gì được gửi đi. Người kiểm thử chỉ chạm vào những gì khách hàng đã ký đồng ý; phạm vi nằm trong scope.txt trên máy của bạn.',
    ),
  };
}

const inScope = (ctx: Ctx, ip: string): boolean => ip.startsWith('127.') || inNetwork(ip, ctx.world.scope);

/** Resolves a target and checks the scope. Returns the address, or the result to print. */
function target(ctx: Ctx, name: string, unresolved: string): string | Result {
  const ip = resolveName(ctx.world, ctx.host, name);
  if (ip === null) return name.endsWith('paperboat.example') || !name.includes('.') ? failure(unresolved) : outside(ctx, name);
  return inScope(ctx, ip) ? ip : outside(ctx, name);
}

// --- nmap ------------------------------------------------------------------------

/** nmap's default scan covers the 1000 most common ports, and 6379 is not one of them. */
const RARE_PORTS = new Set([6379]);

function portList(text: string): number[] | null {
  if (text === '-') return Array.from({ length: 65535 }, (_, i) => i + 1);
  const ports: number[] = [];
  for (const part of text.split(',')) {
    const [from, to] = part.includes('-') ? part.split('-') : [part, part];
    const [low, high] = [Number(from || 1), Number(to || 65535)];
    if (!Number.isInteger(low) || !Number.isInteger(high) || low < 1 || high > 65535 || low > high) return null;
    for (let port = low; port <= high; port++) ports.push(port);
  }
  return ports;
}

const SERVICE_NAMES: Record<number, string> = { 21: 'ftp', 22: 'ssh', 25: 'smtp', 53: 'domain', 80: 'http', 443: 'https', 3000: 'ppp', 3306: 'mysql', 5432: 'postgresql', 6379: 'redis', 8080: 'http-proxy' };

function table(rows: string[][]): string {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column]))).join(' ').trimEnd()).join('\n');
}

const nmap: Command = (ctx, args) => {
  // `-p-` and `-p80` glue the value to the flag; the other short options are whole words.
  const expanded = args.flatMap((arg) => (/^-p.+/.test(arg) ? ['-p', arg.slice(2)] : [arg]));
  const options = flags(expanded.filter((arg) => !/^-(T\d|v+|n|r|Pn|sT|sS|sC|oN|open)$/.test(arg)), ['p', 'top-ports', 'oN'], true);
  const [spec] = options.rest;
  if (!spec) return failure('Nmap 7.95 ( https://nmap.org )\nUsage: nmap [-sn] [-sV] [-p ports] {target}\nWARNING: No targets were specified, so 0 hosts scanned.');
  const versions = options.has('sV', 'A');
  const pingOnly = options.has('sn');

  let targets: { ip: string; host: Host | undefined }[];
  let total: number;
  if (/\/\d+$/.test(spec)) {
    const [base, bits] = spec.split('/');
    if (!isIPv4(base) || Number(bits) > 32) return failure(`Failed to resolve "${spec}".`);
    if (Number(bits) < Number(ctx.world.scope.split('/')[1]) || !inScope(ctx, base)) return outside(ctx, spec);
    total = 2 ** (32 - Number(bits));
    targets = [...ctx.world.hosts.values()].filter((host) => inNetwork(host.ip, spec)).map((host) => ({ ip: host.ip, host }));
    if (targets.length > 1) ctx.world.facts.add('scan:network');
  } else {
    const ip = target(ctx, spec, `Failed to resolve "${spec}".`);
    if (typeof ip !== 'string') return ip;
    total = 1;
    targets = [{ ip, host: hostByIp(ctx.world, ip) ?? (ip.startsWith('127.') ? ctx.host : undefined) }];
  }
  targets.sort((a, b) => Number(a.ip.split('.')[3]) - Number(b.ip.split('.')[3]));

  const wanted = options.value('p');
  const chosen = wanted !== undefined ? portList(wanted) : null;
  if (wanted !== undefined && !chosen) return failure(`Your port specifications are illegal.  Example of proper form: "-100,200-1024,T:3000-4000,U:60000-"`);
  const root = identity(ctx).uid === 0;
  const blocks: string[] = [];
  let up = 0;
  for (const { ip, host } of targets) {
    if (!host) continue;
    up++;
    const heading = `Nmap scan report for ${host.fqdn} (${ip})\nHost is up (${host === ctx.host ? '0.000040' : '0.00038'}s latency).`;
    ctx.world.facts.add(`up:${host.id}`);
    if (pingOnly) {
      blocks.push(heading);
      continue;
    }
    const local = host === ctx.host;
    const open = listeners(host).filter((entry) => entry.address === '0.0.0.0' || (local && ip.startsWith('127.')));
    const state = (port: number): { name: 'open' | 'closed' | 'filtered'; listener?: Listener } => {
      const verdict = firewallVerdict(host, local ? '127.0.0.1' : ctx.host.ip, port);
      if (verdict === 'drop') return { name: 'filtered' };
      const listener = verdict === 'pass' ? open.find((entry) => entry.port === port) : undefined;
      return listener ? { name: 'open', listener } : { name: 'closed' };
    };
    const rows: string[][] = [];
    const hidden = { closed: 0, filtered: 0 };
    const show = (port: number, result: ReturnType<typeof state>) => {
      if (result.name === 'open') ctx.world.facts.add(`scan:${host.id}:${port}`);
      if (versions && result.name === 'open') ctx.world.facts.add(`versions:${host.id}`);
      rows.push([`${port}/tcp`, result.name, versions && result.listener ? result.listener.protocol : (SERVICE_NAMES[port] ?? 'unknown'), ...(versions ? [result.listener?.version ?? ''] : [])]);
    };
    if (chosen) {
      for (const port of chosen) {
        const result = state(port);
        if (result.name === 'open' || chosen.length <= 20) show(port, result);
        else hidden[result.name]++;
      }
      ctx.world.facts.add(chosen.length === 65535 ? `scan-all:${host.id}` : `scan-some:${host.id}`);
      for (const port of chosen.length <= 20 ? chosen : []) if (state(port).name !== 'open') ctx.world.facts.add(`scan-${state(port).name}:${host.id}:${port}`);
    } else {
      const seen = open.filter((entry) => !RARE_PORTS.has(entry.port)).map((entry) => entry.port);
      for (const port of seen) {
        const result = state(port);
        if (result.name === 'open') show(port, result);
      }
      hidden[state(1).name === 'filtered' ? 'filtered' : 'closed'] = 1000 - rows.length;
    }
    const why = { closed: root ? 'closed tcp ports (reset)' : 'closed tcp ports (conn-refused)', filtered: 'filtered tcp ports (no-response)' };
    const summary = (['closed', 'filtered'] as const).filter((name) => hidden[name] > 0).map((name) => `${hidden[name]} ${why[name]}`);
    if (rows.length === 0) blocks.push(`${heading}\nAll ${hidden.closed + hidden.filtered} scanned ports on ${host.fqdn} (${ip}) are in ignored states.\nNot shown: ${summary.join(', ')}`);
    else blocks.push([heading, ...(summary.length > 0 ? [`Not shown: ${summary.join(', ')}`] : []), table([['PORT', 'STATE', 'SERVICE', ...(versions ? ['VERSION'] : [])], ...rows])].join('\n'));
  }

  const seconds = pingOnly ? 2.4 : (chosen && chosen.length > 1000 ? 8.7 : 0.9) + (versions ? 6.2 : 0) + targets.length * 0.13;
  ctx.session.advance(Math.round(seconds * 1000));
  // nmap prints a blank line after a port table, but not after a bare "Host is up".
  const gap = pingOnly ? '\n' : '\n\n';
  const down = up === 0 && total === 1 ? 'Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn\n' : '';
  return {
    out: `Starting Nmap 7.95 ( https://nmap.org ) at ${clock.minute(ctx.world.now)} +07\n${blocks.join(gap)}${blocks.length > 0 ? gap : ''}${versions && up > 0 ? 'Service detection performed. Please report any incorrect results at https://nmap.org/submit/ .\n' : ''}${down}Nmap done: ${total} IP address${total === 1 ? '' : 'es'} (${up} host${up === 1 ? '' : 's'} up) scanned in ${seconds.toFixed(2)} seconds\n`,
  };
};

// --- curl and gobuster ----------------------------------------------------------------

interface Url {
  name: string;
  port: number;
  path: string;
}

function parseUrl(text: string): Url | null {
  const match = /^(?:(https?):\/\/)?([^/:?#]+)(?::(\d+))?([/?#].*)?$/.exec(text);
  if (!match) return null;
  return { name: match[2], port: match[3] ? Number(match[3]) : match[1] === 'https' ? 443 : 80, path: match[4]?.startsWith('/') ? match[4] : `/${match[4] ?? ''}` };
}

const headers = (response: HttpResponse, now: number): string =>
  `HTTP/1.1 ${response.status} ${reason(response.status)}\r\nServer: ${response.server}\r\nDate: ${clock.http(now)}\r\nContent-Type: ${response.type}\r\nContent-Length: ${response.body.length}\r\n${response.location ? `Location: ${response.location}\r\n` : ''}\r\n`.replaceAll('\r', '');

const curl: Command = (ctx, args) => {
  const options = flags(args, ['o', 'X', 'd', 'H', 'A', 'w', 'm', 'u', 'max-time', 'data', 'output', 'user-agent', 'write-out']);
  const [text] = options.rest;
  if (!text) return failure("curl: try 'curl --help' for more information", 2);
  const url = parseUrl(text);
  if (!url) return failure('curl: (3) URL using bad/illegal format or missing URL', 3);
  const ip = target(ctx, url.name, `curl: (6) Could not resolve host: ${url.name}`);
  if (typeof ip !== 'string') return ip;
  // curl tidies up `/../` before it sends anything, unless told not to.
  let path = url.path;
  if (!options.has('path-as-is')) {
    const parts: string[] = [];
    for (const part of path.split('/').slice(1)) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    path = `/${parts.join('/')}`;
  }
  const head = options.has('I', 'head');
  const method = options.value('X') ?? (head ? 'HEAD' : options.has('d', 'data') ? 'POST' : 'GET');
  const result = httpRequest(ctx.world, ctx.host, ip, url.port, { method, host: url.name, target: path, agent: options.value('A', 'user-agent') ?? 'curl/8.9.1' });
  const silent = options.has('s') && !options.has('S');
  if ('failure' in result) {
    const message =
      result.failure === 'refused'
        ? `curl: (7) Failed to connect to ${url.name} port ${url.port} after 1 ms: Couldn't connect to server`
        : result.failure === 'timeout'
          ? `curl: (28) Failed to connect to ${url.name} port ${url.port} after 134021 ms: Couldn't connect to server`
          : 'curl: (1) Received HTTP/0.9 when not allowed';
    return { err: silent ? '' : `${message}\n`, code: result.failure === 'refused' ? 7 : result.failure === 'timeout' ? 28 : 1 };
  }
  const { response } = result;
  const show = `${head || options.has('i', 'v') ? headers(response, ctx.world.now) : ''}${head ? '' : response.body}`;
  const extra = (options.value('w', 'write-out') ?? '').replaceAll('%{http_code}', String(response.status)).replace(/\\n/g, '\n');
  const file = options.value('o', 'output') ?? (options.has('O') ? basename(path) : undefined);
  if (file === undefined) return { out: show + extra };
  if (file !== '/dev/null') {
    try {
      ctx.host.fs.write(pathOf(ctx, file), show, identity(ctx), ctx.world.now);
    } catch (error) {
      return failure(`curl: (23) Failure writing output to destination: ${reasonOf(error)}`, 23);
    }
  }
  return { out: extra, err: options.has('s') ? '' : `  % Total    % Received\n100 ${String(show.length).padStart(5)}  100 ${String(show.length).padStart(5)}\n` };
};

const gobuster: Command = (ctx, args) => {
  const options = flags(args, ['u', 'w', 't', 'url', 'wordlist']);
  const text = options.value('u', 'url');
  const list = options.value('w', 'wordlist');
  if (options.rest[0] !== 'dir' || !text || !list) return failure('Usage: gobuster dir -u http://host/ -w wordlist.txt');
  const url = parseUrl(text);
  if (!url) return failure('Error: invalid URL');
  const ip = target(ctx, url.name, `Error: error on running gobuster: unable to connect to ${text}: no such host`);
  if (typeof ip !== 'string') return ip;
  let words: string[];
  try {
    words = readFile(ctx, list).split('\n').filter((word) => word && !word.startsWith('#'));
  } catch (error) {
    return failure(`Error: error on parsing arguments: wordlist file "${list}": ${reasonOf(error)}`);
  }
  const rule = '='.repeat(63);
  let out = `${rule}\nGobuster v3.6\n${rule}\n[+] Url:       ${text}\n[+] Wordlist:  ${list}\n${rule}\n`;
  for (const word of words) {
    const path = `/${word.replace(/^\//, '')}`;
    const result = httpRequest(ctx.world, ctx.host, ip, url.port, { method: 'GET', host: url.name, target: path, agent: 'gobuster/3.6' });
    if ('failure' in result) return failure(`Error: error on running gobuster: unable to connect to ${text}: ${result.failure === 'refused' ? 'connection refused' : 'timeout'}`);
    const { status, body, location } = result.response;
    if (status !== 404) out += `${path.padEnd(21)} (Status: ${status}) [Size: ${body.length}]${location ? ` [--> ${location}]` : ''}\n`;
  }
  ctx.session.advance(words.length * 40);
  ctx.world.facts.add('gobuster');
  return { out: `${out}${rule}\nFinished\n${rule}\n` };
};

// --- ssh -----------------------------------------------------------------------------------

/** The public half of every key in a text: private key files and authorized_keys share one lab format. */
const keyBlobs = (text: string): string[] => [...text.matchAll(/^(?!\s*#).*?\b(AAAA[\w+/]{16,})/gm)].map((match) => match[1]);

function clientKeys(ctx: Ctx, explicit?: string): string[] {
  const home = accountOf(ctx.host, ctx.user)?.home ?? '/';
  const read = (path: string): string[] => {
    try {
      return keyBlobs(ctx.host.fs.read(path, identity(ctx)));
    } catch {
      return [];
    }
  };
  if (explicit) return read(pathOf(ctx, explicit));
  try {
    return ctx.host.fs
      .list(`${home}/.ssh`, identity(ctx))
      .filter(([name, node]) => node.type === 'file' && name.startsWith('id_') && !name.endsWith('.pub'))
      .flatMap(([name]) => read(`${home}/.ssh/${name}`));
  } catch {
    return [];
  }
}

/** Whether one of these keys opens an account, by the server's settings and its authorized_keys. */
export function keyAccepted(host: Host, user: string, keys: readonly string[]): boolean {
  const account = accountOf(host, user);
  const settings = sshSettings(host);
  if (!account || settings.pubkeyauthentication !== 'yes' || !userAllowed(host, user)) return false;
  if (account.uid === 0 && settings.permitrootlogin === 'no') return false;
  const path = `${account.home}/.ssh/authorized_keys`;
  if (!host.fs.exists(path, ROOT)) return false;
  const trusted = keyBlobs(host.fs.read(path));
  return keys.some((key) => trusted.includes(key));
}

/** Whether the server would accept this account's password at all. */
export function passwordAccepted(host: Host, user: string): boolean {
  const account = accountOf(host, user);
  const settings = sshSettings(host);
  if (settings.passwordauthentication !== 'yes' || !account || !userAllowed(host, user) || account.shell.endsWith('nologin')) return false;
  if (account.uid === 0 && settings.permitrootlogin !== 'yes') return false;
  return Boolean(host.passwords.get(user));
}

function userAllowed(host: Host, user: string): boolean {
  const { allowusers, denyusers } = sshSettings(host);
  if (denyusers.split(/\s+/).includes(user)) return false;
  return allowusers.trim() === '' || allowusers.split(/\s+/).includes(user);
}

const ssh: Command = (ctx, args) => {
  const options = flags(args, ['i', 'p', 'o', 'l']);
  // Everything after the destination belongs to the remote command, options included.
  const at = args.findIndex((arg, index) => !arg.startsWith('-') && !/^-[ipol]$/.test(args[index - 1] ?? ''));
  const destination = args[at];
  if (!destination) return failure('usage: ssh [-i identity_file] [-p port] user@host [command]', 255);
  const remote = args.slice(at + 1).join(' ');
  const [name, user] = destination.includes('@') ? [destination.slice(destination.indexOf('@') + 1), destination.slice(0, destination.indexOf('@'))] : [destination, options.value('l') ?? ctx.user];
  const ip = target(ctx, name, `ssh: Could not resolve hostname ${name}: Name or service not known`);
  if (typeof ip !== 'string') return { ...ip, code: 255 };
  const port = Number(options.value('p') ?? 22);
  const connection = connect(ctx.world, ctx.host, ip, port);
  if (connection.state !== 'open') {
    if (connection.state !== 'closed') ctx.session.advance(30_000);
    return failure(`ssh: connect to host ${name} port ${port}: ${connection.state === 'closed' ? 'Connection refused' : connection.state === 'down' ? 'No route to host' : 'Connection timed out'}`, 255);
  }
  if (connection.listener.protocol !== 'ssh') return failure('kex_exchange_identification: Connection closed by remote host', 255);

  const { host } = connection;
  const source = host === ctx.host ? '127.0.0.1' : ctx.host.ip;
  const daemon = () => `sshd[${(host.nextPid += 7)}]`;
  const clientPort = 40_000 + ((host.nextPid * 37) % 20_000);

  const enter = (method: 'publickey' | 'password'): Result => {
    logAuth(ctx.world, host, daemon(), `Accepted ${method} for ${user} from ${source} port ${clientPort} ssh2`);
    ctx.world.facts.add(`ssh:${host.id}:${user}:${method}`);
    if (remote) return ctx.session.runAs(host, user, remote, ctx.depth + 1);
    if (!ctx.tty) return failure('Pseudo-terminal will not be allocated because stdin is not a terminal.', 255);
    let terminal = 0;
    while (host.logins.some((login) => login.tty === `pts/${terminal}`)) terminal++;
    host.logins.push({ user, tty: `pts/${terminal}`, from: source, since: ctx.world.now, pid: host.nextPid });
    const previous = host.lastLogin.get(user) ?? ctx.world.now - 5 * 3_600_000;
    host.lastLogin.set(user, ctx.world.now);
    const motd = host.fs.exists('/etc/motd') ? host.fs.read('/etc/motd') : '';
    return {
      out: `Welcome to ${host.os} (GNU/Linux 6.8.0-49-generic x86_64)\n${motd}Last login: ${clock.date(previous).replace('+07 ', '')}\n`,
      effect: { type: 'push', frame: { host, user, cwd: accountOf(host, user)?.home ?? '/', via: 'ssh' } },
    };
  };

  if (keyAccepted(host, user, clientKeys(ctx, options.value('i')))) return enter('publickey');
  const settings = sshSettings(host);
  const offered = ['publickey', ...(settings.passwordauthentication === 'yes' ? ['password'] : [])].join(',');
  const refuse = (): Result => {
    ctx.world.facts.add(`ssh-denied:${host.id}:${user}:${settings.passwordauthentication === 'yes' ? 'password' : 'publickey'}`);
    return failure(`${user}@${name}: Permission denied (${offered}).`, 255);
  };
  if (settings.passwordauthentication !== 'yes') {
    logAuth(ctx.world, host, daemon(), `Connection closed by authenticating user ${user} ${source} port ${clientPort} [preauth]`);
    return refuse();
  }
  if (!ctx.tty) return refuse();
  const ask = (attempt: number): Result => ({
    effect: {
      type: 'ask',
      secret: true,
      prompt: `${user}@${name}'s password: `,
      then: (answer) => {
        if (passwordAccepted(host, user) && host.passwords.get(user) === answer) return enter('password');
        logAuth(ctx.world, host, daemon(), `Failed password for ${accountOf(host, user) ? '' : 'invalid user '}${user} from ${source} port ${clientPort} ssh2`);
        return attempt >= 3 ? refuse() : { err: 'Permission denied, please try again.\n', code: 255, ...ask(attempt + 1) };
      },
    },
  });
  return ask(1);
};

// --- Everything else ----------------------------------------------------------------------------

/** `redis-cli` without a command: it reads one Redis command per line and remembers a password that was accepted. */
function redisShell(ctx: Ctx, ip: string, port: number, given: string | null): Interactive {
  let password = given;
  return {
    prompt: `${ip}:${port}> `,
    line(text) {
      const words = text.match(/"[^"]*"|\S+/g)?.map((word) => word.replace(/^"|"$/g, '')) ?? [];
      if (/^(exit|quit)$/i.test(words[0])) return null;
      const { reply, ok } = redisCommand(ctx.world, ctx.host, ip, port, password, words);
      if (ok && words[0].toUpperCase() === 'AUTH') password = words[words.length - 1];
      return ok ? { out: reply } : { err: reply, code: 1 };
    },
  };
}

const redisCli: Command = (ctx, args) => {
  const options = flags(args.slice(0, args.findIndex((arg, index) => !arg.startsWith('-') && !/^-[hpa]$/.test(args[index - 1] ?? '')) >>> 0), ['h', 'p', 'a']);
  const at = args.findIndex((arg, index) => !arg.startsWith('-') && !/^-[hpa]$/.test(args[index - 1] ?? ''));
  const words = at < 0 ? [] : args.slice(at);
  const name = options.value('h') ?? '127.0.0.1';
  const port = Number(options.value('p') ?? 6379);
  const ip = target(ctx, name, `Could not connect to Redis at ${name}:${port}: Name or service not known`);
  if (typeof ip !== 'string') return ip;
  const password = options.value('a') ?? null;
  if (words.length === 0) {
    const { reply } = redisCommand(ctx.world, ctx.host, ip, port, password, ['PING']);
    if (reply.startsWith('Could not connect')) return failure(reply);
    if (!ctx.tty) return {};
    return { effect: { type: 'push', frame: { host: ctx.host, user: ctx.user, cwd: ctx.cwd, via: 'program', program: redisShell(ctx, ip, port, password) } } };
  }
  const { reply, ok } = redisCommand(ctx.world, ctx.host, ip, port, password, words);
  return ok ? { out: `${reply}\n` } : failure(reply);
};

const ping: Command = (ctx, args) => {
  const options = flags(args, ['c', 'W', 'i']);
  const [name] = options.rest;
  if (!name) return failure('ping: usage error: Destination address required', 2);
  const ip = target(ctx, name, `ping: ${name}: Name or service not known`);
  if (typeof ip !== 'string') return ip;
  const host = hostByIp(ctx.world, ip) ?? (ip.startsWith('127.') ? ctx.host : undefined);
  const times = Math.min(4, Number(options.value('c') ?? 3) || 3);
  const lines = host ? Array.from({ length: times }, (_, i) => `64 bytes from ${ip}: icmp_seq=${i + 1} ttl=64 time=0.${38 + i} ms`) : [];
  return { out: `PING ${name} (${ip}) 56(84) bytes of data.\n${lines.map((line) => `${line}\n`).join('')}\n--- ${name} ping statistics ---\n${times} packets transmitted, ${lines.length} received, ${host ? 0 : 100}% packet loss, time ${(times - 1) * 1000}ms\n`, code: host ? 0 : 1 };
};

const ip: Command = (ctx, args) => {
  if (args[0]?.startsWith('r')) return { out: `default via 10.10.5.1 dev eth0\n10.10.5.0/24 dev eth0 proto kernel scope link src ${ctx.host.ip}\n` };
  return { out: `1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536\n    inet 127.0.0.1/8 scope host lo\n2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500\n    inet ${ctx.host.ip}/24 brd 10.10.5.255 scope global eth0\n` };
};

/** The mangling rules `--rules` adds: what people do when told to “add a capital and a number”. */
const mangle = (word: string): string[] => {
  const capital = word[0].toUpperCase() + word.slice(1);
  return [word, capital, ...[word, capital].flatMap((base) => ['1', '123', '!', '2025', '2026', '2026!'].map((suffix) => base + suffix))];
};

const john: Command = (ctx, args) => {
  const options = flags(args, ['wordlist', 'format', 'pot'], true);
  const [file] = options.rest;
  if (!file) return failure('Usage: john [--format=raw-md5] --wordlist=FILE [--rules] HASHFILE\n       john --show --format=raw-md5 HASHFILE');
  let entries: { user: string; hash: string }[];
  try {
    entries = readFile(ctx, file).split('\n').flatMap((line) => {
      const match = /^(?:([^:]+):)?([0-9a-f]{32})\b/i.exec(line.trim());
      return match ? [{ user: match[1] ?? '?', hash: match[2].toLowerCase() }] : [];
    });
  } catch (error) {
    return failure(`stat: ${file}: ${reasonOf(error)}`);
  }
  if (entries.length === 0) return failure('No password hashes loaded (see FAQ)');

  const home = accountOf(ctx.host, ctx.user)?.home ?? '/';
  const pot = `${home}/.john/john.pot`;
  const known = new Map((ctx.host.fs.exists(pot) ? ctx.host.fs.read(pot) : '').split('\n').flatMap((line) => (line.includes(':') ? [[line.slice(0, 32), line.slice(33)] as const] : [])));
  if (options.has('show')) {
    const cracked = entries.filter((entry) => known.has(entry.hash));
    return { out: `${cracked.map((entry) => `${entry.user}:${known.get(entry.hash)}\n`).join('')}\n${cracked.length} password hash${cracked.length === 1 ? '' : 'es'} cracked, ${entries.length - cracked.length} left\n` };
  }
  if ((options.value('format') ?? '').toLowerCase() !== 'raw-md5') {
    return failure('Warning: detected hash type "LM", but the string is also recognized as "Raw-MD5"\nUse the "--format=Raw-MD5" option to force loading these as that type instead\n0 password hashes cracked');
  }
  const list = options.value('wordlist');
  if (!list) return failure('Give john a word list, for example --wordlist=wordlists/common.txt');
  let words: string[];
  try {
    words = readFile(ctx, list).split('\n').filter((word) => word && !word.startsWith('#'));
  } catch (error) {
    return failure(`fopen: ${list}: ${reasonOf(error)}`);
  }
  const left = entries.filter((entry) => !known.has(entry.hash));
  if (left.length === 0) return { out: `Loaded ${entries.length} password hashes with no different salts (Raw-MD5 [MD5 128/128 SSE2 4x3])\nNo password hashes left to crack (see FAQ)\n` };
  const candidates = options.has('rules') ? words.flatMap(mangle) : words;
  const found: { user: string; hash: string; word: string }[] = [];
  for (const word of candidates) {
    const hash = md5(word);
    for (const entry of left) if (entry.hash === hash && !found.some((done) => done.user === entry.user)) found.push({ ...entry, word });
  }
  const user = identity(ctx);
  if (!ctx.host.fs.exists(`${home}/.john`)) ctx.host.fs.mkdir(`${home}/.john`, user, ctx.world.now);
  ctx.host.fs.write(pot, found.map((entry) => `${entry.hash}:${entry.word}\n`).join(''), user, ctx.world.now, true);
  for (const entry of found) ctx.world.facts.add(`cracked:${entry.user}`);
  const widest = Math.max(16, ...found.map((entry) => entry.word.length));
  return {
    out: `Using default input encoding: UTF-8\nLoaded ${entries.length} password hashes with no different salts (Raw-MD5 [MD5 128/128 SSE2 4x3])\nPress 'q' or Ctrl-C to abort, almost any other key for status\n${found.map((entry) => `${entry.word.padEnd(widest)} (${entry.user})\n`).join('')}${found.length}g 0:00:00:00 DONE (${clock.minute(ctx.world.now)}) ${candidates.length} candidates tried\n${found.length > 0 ? 'Use the "--show --format=Raw-MD5" options to display all of the cracked passwords reliably\n' : ''}Session completed.\n`,
  };
};

export const NETWORK_COMMANDS: Record<string, Command> = { curl, gobuster, ip, john, nmap, ping, 'redis-cli': redisCli, ssh };
