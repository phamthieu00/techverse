import type { Command, Result } from '@techverse/practice-room';
import { flags, pathOf, who } from '@techverse/practice-room';
import type { Dial } from '../cluster/apps';
import type { Certificate, HttpResult } from '../cluster/network';
import type { OpsLab } from '../lab';

/** What a machine or a container can reach. The cluster and Docker each bring their own. */
export interface Net {
  dial(host: string, port: number): Dial;
  http(url: { secure: boolean; host: string; port: number; path: string }, options: { method?: string; insecure?: boolean; header?: string }): HttpResult;
  resolve(host: string): { name: string; ip: string } | null;
  /** Address of the name server, or empty when names cannot be looked up. */
  nameserver: string;
  certificate?(host: string): Certificate;
}

const STATUS: Record<number, string> = { 200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };

function readUrl(text: string): { secure: boolean; host: string; port: number; path: string } | null {
  const match = /^(?:(https?):\/\/)?([^/:?]+)(?::(\d+))?([/?].*)?$/.exec(text);
  if (!match) return null;
  const secure = match[1] === 'https';
  return { secure, host: match[2], port: Number(match[3] ?? (secure ? 443 : 80)), path: match[4]?.startsWith('?') ? `/${match[4]}` : (match[4] ?? '/') };
}

/** Remembers what was asked for and what came back, e.g. `http:shop.paperboat.example:443/api/products:200`. */
const recall = (lab: OpsLab, host: string, url: { port: number; path: string }, result: { ok: true; response: { status: number } } | { ok: false; error: string }): void =>
  void lab.world.facts.add(`http:${host}:${url.port}${url.path}:${result.ok ? result.response.status : result.error}`);

const curl =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const VALUED = ['o', 'w', 'X', 'd', 'H', 'm', 'A', 'u', 'request', 'data', 'header', 'output', 'write-out', 'max-time', 'connect-timeout', 'retry', 'retry-delay', 'resolve', 'user-agent', 'user', 'data-raw', 'json'];
    const options = flags(args, VALUED);
    const [target] = options.rest;
    if (!target) return { err: "curl: (2) no URL specified\ncurl: try 'curl --help' or 'curl --manual' for more information\n", code: 2 };
    let url = readUrl(target);
    if (!url) return { err: 'curl: (3) URL rejected: Malformed input to a URL function\n', code: 3 };
    const headers = args.flatMap((arg, index) => (args[index - 1] === '-H' || args[index - 1] === '--header' ? [arg] : []));
    const header = headers.map((line) => /^host:\s*(\S+)/i.exec(line)?.[1]).find(Boolean);
    const pinned = options.value('resolve')?.split(':');
    const data = options.value('d', 'data', 'data-raw', 'json');
    const method = options.value('X', 'request') ?? (options.has('I', 'head') ? 'HEAD' : data !== undefined ? 'POST' : 'GET');
    const limit = Number(options.value('m', 'max-time') ?? options.value('connect-timeout') ?? 0);
    const quiet = options.has('s', 'silent') && !options.has('S', 'show-error');
    let named = header;
    if (pinned && pinned[0] === url.host) {
      named ??= url.host;
      url = { ...url, host: pinned.slice(2).join(':') };
    }
    const net = lab.netOf(ctx.host);
    const result = net.http(url, { method: method === 'HEAD' ? 'GET' : method, insecure: options.has('k', 'insecure'), ...(named ? { header: named } : {}) });
    recall(lab, named ?? url.host, url, result);
    const talk = options.has('v', 'verbose');
    const write = (code: number, time: string) => (options.value('w', 'write-out') ?? '').replace(/%\{http_code\}|%\{response_code\}/g, String(code).padStart(3, '0')).replace(/%\{time_total\}/g, time).replace(/%\{remote_ip\}/g, net.resolve(url.host)?.ip ?? '').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    const known = net.resolve(url.host);
    let chat = '';
    if (talk) {
      if (known && known.ip !== url.host) chat += `* Host ${url.host}:${url.port} was resolved.\n* IPv4: ${known.ip}\n`;
      if (known) chat += `*   Trying ${known.ip}:${url.port}...\n`;
    }
    if (!result.ok) {
      const waited = result.error === 'timeout' ? (limit > 0 ? limit : 10) : 0;
      // A timeout really costs time.
      if (waited > 0 && ctx.depth < 2) ctx.session.advance(waited * 1000);
      const [code, text] =
        result.error === 'dns'
          ? [6, `Could not resolve host: ${url.host}`]
          : result.detail === 'reset' || result.detail === 'empty'
            ? result.detail === 'reset'
              ? [56, 'Recv failure: Connection reset by peer']
              : [52, 'Empty reply from server']
            : result.error === 'refused'
            ? [7, `Failed to connect to ${url.host} port ${url.port} after 2 ms: Could not connect to server`]
            : result.error === 'tls'
              ? [60, `SSL certificate problem: ${result.detail}\nMore details here: https://curl.se/docs/sslcerts.html\n\ncurl failed to verify the legitimacy of the server and therefore could not\nestablish a secure connection to it.`]
              : [28, limit > 0 ? `Connection timed out after ${limit * 1000} milliseconds` : `Failed to connect to ${url.host} port ${url.port} after 10002 ms: Could not connect to server`];
      return { out: write(0, `${waited}.002`), err: `${chat}${quiet ? '' : `curl: (${code}) ${text}\n`}`, code };
    }
    const { response } = result;
    const type = response.type ?? 'text/plain';
    const top = `HTTP/${url.secure ? '2' : '1.1'} ${response.status}${url.secure ? ' ' : ` ${STATUS[response.status] ?? ''}`}\n${url.secure ? 'content-type' : 'Content-Type'}: ${type}\n${url.secure ? 'content-length' : 'Content-Length'}: ${response.body.length}\n\n`;
    if (talk) {
      const certificate = url.secure ? net.certificate?.(named ?? url.host) : undefined;
      chat += `* Connected to ${url.host} (${known?.ip ?? url.host}) port ${url.port}\n${certificate ? `* Server certificate:\n*  subject: CN=${certificate.subject}\n*  start date: ${new Date(certificate.notBefore - 25_200_000).toUTCString()}\n*  expire date: ${new Date(certificate.notAfter - 25_200_000).toUTCString()}\n*  issuer: ${certificate.issuer}\n` : ''}> ${method} ${url.path} HTTP/${url.secure ? '2' : '1.1'}\n> Host: ${named ?? url.host}${url.port === 80 || url.port === 443 ? '' : `:${url.port}`}\n> User-Agent: curl/8.17.0\n> Accept: */*\n>\n${top.trimEnd().split('\n').map((line) => `< ${line}\n`).join('')}<\n`;
    }
    const failed = options.has('f', 'fail') && response.status >= 400;
    const body = failed || method === 'HEAD' ? '' : response.body;
    const file = options.value('o', 'output');
    if (file !== undefined && file !== '/dev/null') ctx.host.fs.write(pathOf(ctx, file), body, who(ctx), ctx.world.now);
    const out = `${options.has('i', 'include') || method === 'HEAD' ? top : ''}${file === undefined ? body : ''}`;
    return { out: `${out}${write(response.status, '0.012')}`, err: `${chat}${failed && !quiet ? `curl: (22) The requested URL returned error: ${response.status}\n` : ''}`, code: failed ? 22 : 0 };
  };

const wget =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const options = flags(args, ['O', 'T', 't', 'timeout', 'tries', 'output-document', 'header']);
    const merged = args.find((arg) => /^-q?O./.test(arg));
    const file = merged ? merged.replace(/^-q?O/, '') : options.value('O', 'output-document');
    const target = options.rest.find((word) => word !== '-');
    const url = target ? readUrl(target) : null;
    if (!url) return { err: 'BusyBox v1.37.0 multi-call binary.\n\nUsage: wget [-cqS] [-O FILE] [-T SEC] URL...\n', code: 1 };
    const net = lab.netOf(ctx.host);
    const result = net.http(url, { insecure: options.has('no-check-certificate') });
    recall(lab, url.host, url, result);
    const known = net.resolve(url.host);
    if (!result.ok) {
      if (result.error === 'timeout' && ctx.depth < 2) ctx.session.advance(Number(options.value('T', 'timeout') ?? 10) * 1000);
      return { err: result.error === 'dns' ? `wget: bad address '${url.host}${url.port === 80 ? '' : `:${url.port}`}'\n` : result.error === 'tls' ? `wget: TLS error: ${result.detail}\n` : result.error === 'refused' ? `wget: can't connect to remote host (${known?.ip ?? url.host}): Connection refused\n` : 'wget: download timed out\n', code: 1 };
    }
    const { response } = result;
    if (response.status >= 400) return { err: `wget: server returned error: HTTP/1.1 ${response.status} ${STATUS[response.status] ?? ''}\n`, code: 1 };
    if (file === '-') return { out: response.body.endsWith('\n') ? response.body : `${response.body}\n` };
    const name = file ?? (url.path.split('/').pop() || 'index.html');
    if (name !== '/dev/null') ctx.host.fs.write(pathOf(ctx, name), response.body, who(ctx), ctx.world.now);
    return options.has('q') ? {} : { err: `Connecting to ${url.host} (${known?.ip ?? url.host}:${url.port})\nsaving to '${name}'\n'${name}' saved\n` };
  };

/** The resolver that pods are given. */
const CLUSTER_DNS = '10.96.0.10';

const nslookup =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const [name] = args.filter((arg) => !arg.startsWith('-'));
    if (!name) return { err: 'Usage: nslookup [HOST]\n', code: 1 };
    const net = lab.netOf(ctx.host);
    if (!net.nameserver) {
      if (ctx.depth < 2) ctx.session.advance(10_000);
      return { err: ';; connection timed out; no servers could be reached\n\n', code: 1 };
    }
    if (net.nameserver === CLUSTER_DNS) lab.world.facts.add(`dns:${name}`);
    const head = `Server:\t\t${net.nameserver}\nAddress:\t${net.nameserver}:53\n\n`;
    const found = net.resolve(name);
    return found ? { out: `${head}Name:\t${found.name}\nAddress: ${found.ip}\n\n` } : { out: head, err: `** server can't find ${name}: NXDOMAIN\n\n`, code: 1 };
  };

const dig =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const name = args.find((arg) => !/^[-+@]/.test(arg) && !['A', 'AAAA', 'ANY'].includes(arg));
    const net = lab.netOf(ctx.host);
    const found = name && net.nameserver ? net.resolve(name.replace(/\.$/, '')) : null;
    if (name && net.nameserver === CLUSTER_DNS) lab.world.facts.add(`dns:${name}`);
    if (args.includes('+short')) return { out: found ? `${found.ip}\n` : '' };
    if (!net.nameserver) return { err: ';; communications error to 10.96.0.10#53: timed out\n;; no servers could be reached\n', code: 9 };
    return { out: `;; ->>HEADER<<- opcode: QUERY, status: ${found ? 'NOERROR' : 'NXDOMAIN'}, id: 41022\n;; QUESTION SECTION:\n;${name ?? ''}.\t\tIN\tA\n\n${found ? `;; ANSWER SECTION:\n${found.name}.\t30\tIN\tA\t${found.ip}\n\n` : ''};; SERVER: ${net.nameserver}#53\n` };
  };

const nc =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const options = flags(args, ['w']);
    const [host, port] = options.rest;
    if (!host || !port) return { err: 'usage: nc [-zv] [-w SEC] HOST PORT\n', code: 1 };
    const net = lab.netOf(ctx.host);
    const dial = net.dial(host, Number(port));
    const ip = net.resolve(host)?.ip ?? host;
    if (dial.ok) return options.has('v') ? { err: `${host} (${ip}:${port}) open\n` } : {};
    if (dial.error === 'timeout' && ctx.depth < 2) ctx.session.advance(Number(options.value('w') ?? 10) * 1000);
    return { err: dial.error === 'dns' ? `nc: bad address '${host}'\n` : `nc: ${host} (${ip}:${port}): ${dial.error === 'refused' ? 'Connection refused' : 'Operation timed out'}\n`, code: 1 };
  };

const ping =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const host = args.filter((arg, index) => !arg.startsWith('-') && !/^-[cwW]$/.test(args[index - 1] ?? '')).at(-1);
    if (!host) return { err: 'ping: usage error: Destination address required\n', code: 2 };
    const machine = [...lab.cluster.machines.values()].find((entry) => entry.name === host || entry.ip === host);
    const found = machine ? { ip: machine.ip } : lab.netOf(ctx.host).resolve(host);
    if (!found) return { err: `ping: bad address '${host}'\n`, code: 1 };
    // A service address answers only on its ports: nobody replies to a ping there.
    const up = machine ? machine.power : !found.ip.startsWith('10.96.');
    return { out: `PING ${host} (${found.ip}): 56 data bytes\n${up ? [0, 1, 2].map((index) => `64 bytes from ${found.ip}: seq=${index} ttl=62 time=0.${41 + index} ms\n`).join('') : ''}\n--- ${host} ping statistics ---\n3 packets transmitted, ${up ? 3 : 0} packets received, ${up ? 0 : 100}% packet loss\n`, code: up ? 0 : 1 };
  };

const ssh =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    // Everything after the destination belongs to the command on the other side, options included.
    let at = 0;
    while (args[at]?.startsWith('-')) at += /^-[ipol]$/.test(args[at]) ? 2 : 1;
    const options = flags(args.slice(0, at), ['i', 'p', 'o', 'l']);
    const [target, ...command] = args.slice(at);
    if (!target) return { err: 'usage: ssh [-l login_name] destination [command]\n', code: 255 };
    const [user, name] = target.includes('@') ? target.split('@') : [options.value('l') ?? ctx.user, target];
    const machine = [...lab.cluster.machines.values()].find((entry) => entry.name === name || entry.ip === name);
    if (!machine) return { err: `ssh: Could not resolve hostname ${name}: Name or service not known\n`, code: 255 };
    if (!machine.power) {
      if (ctx.depth < 2) ctx.session.advance(10_000);
      return { err: `ssh: connect to host ${machine.ip} port 22: No route to host\n`, code: 255 };
    }
    if (user !== 'ops') return { err: `${user}@${machine.name}: Permission denied (publickey).\n`, code: 255 };
    lab.world.facts.add(`ssh:${machine.name}`);
    if (command.length > 0) return ctx.session.runAs(machine.host, user, command.join(' '), ctx.depth + 1);
    if (!ctx.tty) return { err: 'Pseudo-terminal will not be allocated because stdin is not a terminal.\n', code: 255 };
    machine.host.logins.push({ user, tty: 'pts/0', from: ctx.host.ip, since: ctx.world.now, pid: (machine.host.nextPid += 2) });
    return { out: 'Welcome to Ubuntu 24.04.1 LTS (GNU/Linux 6.8.0-90-generic x86_64)\n', effect: { type: 'push', frame: { host: machine.host, user, cwd: `/home/${user}`, via: 'ssh' } } };
  };

export const NET_TOOLS = (lab: OpsLab): Record<string, Command> => ({ curl: curl(lab), dig: dig(lab), nc: nc(lab), nslookup: nslookup(lab), ping: ping(lab), ssh: ssh(lab), wget: wget(lab) });
