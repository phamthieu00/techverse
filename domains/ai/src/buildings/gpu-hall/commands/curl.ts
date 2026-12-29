import { clock, failure, pathOf, readFile, reasonOf, who, type Command, type Result } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import { STATUS } from '../engine/vllm-http';
import type { GpuLab } from '../lab';

const LONG: Record<string, string> = { request: 'X', header: 'H', data: 'd', 'data-raw': 'data-raw', 'data-binary': 'data-binary', json: 'json', output: 'o', 'write-out': 'w', silent: 's', 'show-error': 'S', 'no-buffer': 'N', include: 'i', head: 'I', verbose: 'v', fail: 'f', 'fail-with-body': 'fail-with-body', 'max-time': 'm', 'connect-timeout': 'connect-timeout', location: 'L', insecure: 'k', 'oauth2-bearer': 'oauth2-bearer', url: 'url', compressed: 'compressed', user: 'u' };
const VALUED = new Set(['X', 'H', 'd', 'data-raw', 'data-binary', 'json', 'o', 'w', 'm', 'connect-timeout', 'oauth2-bearer', 'url', 'u']);
const SHORT = 'XHdowsSNiIvfmLkuG';
/** What a client of the lab waits for a machine that does not answer. */
const CONNECT_MS = 30_000;

class Usage extends Error {}

function parse(args: readonly string[]): { options: [string, string][]; urls: string[] } {
  const options: [string, string][] = [];
  const urls: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = (name: string): string => {
      if (i + 1 >= args.length) throw new Usage(`curl: option ${name}: requires parameter`);
      return args[++i];
    };
    if (arg.startsWith('--')) {
      const name = LONG[arg.slice(2)];
      if (!name) throw new Usage(`curl: option ${arg}: is unknown`);
      const value = VALUED.has(name) ? next(arg) : '';
      if (name === 'url') urls.push(value);
      else options.push([name, value]);
    } else if (arg.length > 1 && arg.startsWith('-')) {
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j];
        if (!SHORT.includes(letter)) throw new Usage(`curl: option -${letter}: is unknown`);
        if (VALUED.has(letter)) {
          options.push([letter, arg.slice(j + 1) || next(`-${letter}`)]);
          break;
        }
        options.push([letter, '']);
      }
    } else urls.push(arg);
  }
  return { options, urls };
}

export const curlCommand =
  (lab: GpuLab): Command =>
  (ctx, args): Result => {
    let options: [string, string][];
    let urls: string[];
    try {
      ({ options, urls } = parse(args));
    } catch (error) {
      if (error instanceof Usage) return failure(`${error.message}\ncurl: try 'curl --help' for more information`, 2);
      throw error;
    }
    if (urls.length === 0) return failure("curl: (2) no URL specified\ncurl: try 'curl --help' for more information", 2);
    if (urls.length > 1) return failure('curl: this lab fetches one URL at a time. Is there a space in the JSON that is not inside quotes?', 2);
    const has = (name: string) => options.some(([entry]) => entry === name);
    const value = (name: string) => options.filter(([entry]) => entry === name).at(-1)?.[1];
    const quiet = has('s') && !has('S');
    const fail = (code: number, message: string): Result => ({ ...(quiet ? {} : { err: `curl: (${code}) ${message}\n` }), code });

    const url = /^(?:(https?):\/\/)?([^/:?#]+)(?::(\d+))?([/?][^#]*)?/i.exec(urls[0]);
    if (!url) return fail(3, 'URL rejected: Bad hostname');
    const [, scheme = 'http', host, portText, rawPath = '/'] = url;
    const port = Number(portText ?? (scheme === 'https' ? 443 : 80));
    if (port > 65_535) return fail(3, 'URL rejected: Port number was not a decimal number between 0 and 65535');

    const bodies: string[] = [];
    let isJson = false;
    for (const [name, text] of options) {
      if (!['d', 'json', 'data-raw', 'data-binary'].includes(name)) continue;
      if (name === 'json') isJson = true;
      if (!text.startsWith('@') || name === 'data-raw') bodies.push(text);
      else if (text === '@-') bodies.push(ctx.stdin ?? '');
      else {
        try {
          const file = readFile(ctx, text.slice(1));
          bodies.push(name === 'd' ? file.replace(/[\r\n]/g, '') : file);
        } catch (error) {
          return failure(`curl: option -d: error encountered when reading a file\ncurl: ${text.slice(1)}: ${reasonOf(error)}`, 26);
        }
      }
    }
    const body = bodies.length > 0 ? bodies.join(isJson ? '' : '&') : null;
    const headers: Record<string, string> = { host: portText ? `${host}:${port}` : host, 'user-agent': 'curl/8.5.0', accept: isJson ? 'application/json' : '*/*' };
    if (body !== null) headers['content-type'] = isJson ? 'application/json' : 'application/x-www-form-urlencoded';
    for (const [name, text] of options) {
      if (name === 'oauth2-bearer') headers.authorization = `Bearer ${text}`;
      if (name !== 'H') continue;
      const at = text.indexOf(':');
      if (at > 0) headers[text.slice(0, at).trim().toLowerCase()] = text.slice(at + 1).trim();
    }
    const method = value('X') ?? (has('I') ? 'HEAD' : body !== null ? 'POST' : 'GET');

    const found = lab.machine.reach(ctx.host, host, port);
    if (!found.ok) {
      const patience = Math.min(CONNECT_MS, 1000 * Number(value('connect-timeout') ?? value('m') ?? 30) || CONNECT_MS);
      if (found.error === 'timeout') ctx.session.advance(patience);
      if (found.error === 'dns') return { ...fail(6, `Could not resolve host: ${host}`), note: L('Only the machines of this lab can be reached from here.', 'Từ đây chỉ tới được các máy của lab này.') };
      return found.error === 'refused' ? fail(7, `Failed to connect to ${host} port ${port} after 0 ms: Couldn't connect to server`) : fail(28, `Failed to connect to ${host} port ${port} after ${patience} ms: Timeout was reached`);
    }
    if (scheme === 'https') return fail(35, 'OpenSSL/3.0.13: error:0A00010B:SSL routines::wrong version number');
    const reply = found.listener.handle({ method: method === 'HEAD' ? 'GET' : method, path: rawPath.startsWith('?') ? `/${rawPath}` : rawPath, headers, body, from: ctx.host === lab.host ? (found.ip.startsWith('127.') ? '127.0.0.1' : ctx.host.ip) : ctx.host.ip });
    ctx.world.facts.add(`got:${ctx.host.id}:${port}${rawPath.split('?')[0]}:${reply.status}`);
    const timing = reply.timing ?? { first: 3, total: 4 };

    const head = [`HTTP/1.1 ${reply.status} ${STATUS[reply.status] ?? ''}`.trimEnd(), `date: ${clock.http(ctx.world.now)}`, 'server: uvicorn', `content-type: ${reply.type}`, ...(reply.type.startsWith('text/event-stream') ? ['transfer-encoding: chunked'] : [`content-length: ${new TextEncoder().encode(reply.body).length}`])].join('\n');
    const failing = reply.status >= 400 && (has('f') || has('fail-with-body'));
    let out = has('I') ? `${head}\n\n` : `${has('i') ? `${head}\n\n` : ''}${failing && has('f') ? '' : reply.body}`;
    const file = value('o');
    let err = has('v') ? [`* Connected to ${host} (${found.ip}) port ${port}`, `> ${method} ${rawPath} HTTP/1.1`, ...Object.entries(headers).map(([name, text]) => `> ${name}: ${text}`), '>', ...head.split('\n').map((line) => `< ${line}`), '<', ''].join('\n') : '';
    if (file !== undefined) {
      if (file !== '/dev/null') {
        try {
          ctx.host.fs.write(pathOf(ctx, file), out, who(ctx), ctx.world.now);
        } catch (error) {
          return failure(`curl: (23) Failed to open the file ${file}: ${reasonOf(error)}`, 23);
        }
      }
      out = '';
    } else if (out !== '' && !out.endsWith('\n') && ctx.tty) out += '\n';
    const format = value('w');
    if (format !== undefined) {
      const known: Record<string, string> = { http_code: String(reply.status), response_code: String(reply.status), time_total: (timing.total / 1000).toFixed(6), time_starttransfer: (timing.first / 1000).toFixed(6), time_connect: '0.000214', size_download: String(new TextEncoder().encode(reply.body).length), content_type: reply.type, url_effective: urls[0] };
      out += format.replace(/%\{(\w+)\}/g, (whole, name: string) => known[name] ?? whole).replaceAll('\\n', '\n').replaceAll('\\t', '\t');
    }
    if (!failing) return { out, err };
    if (!quiet) err += `curl: (22) The requested URL returned error: ${reply.status}\n`;
    return { out, err, code: 22 };
  };
