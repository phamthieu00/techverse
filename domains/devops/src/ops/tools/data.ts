import type { Command, Ctx, Interactive, Result } from '@techverse/practice-room';
import { flags, pathOf } from '@techverse/practice-room';
import { NGINX_CONF, nginxConfig, postgres, readNginx, redis, type Process } from '../cluster/apps';
import type { OpsLab } from '../lab';

/** Clients of the two data stores: psql, pg_dump, pg_isready and redis-cli. */
const PG_VALUED = ['h', 'p', 'U', 'd', 'c', 'f', 'host', 'port', 'username', 'dbname', 'command', 'file', 'v'];

interface Open {
  data: Record<string, string>;
  user: string;
  database: string;
}
type Link = Open | { error: string } | { needs: 'password'; user: string };

/** Opens a connection the way libpq does: local socket without a host, otherwise the network and a password. */
function link(lab: OpsLab, ctx: Ctx, options: ReturnType<typeof flags>, password: string | undefined): Link {
  const uri = options.rest.find((word) => /^postgres(ql)?:\/\//.test(word));
  const parts = uri ? /^postgres(?:ql)?:\/\/([^:@]+)(?::([^@]*))?@([^:/]+)(?::(\d+))?\/([\w-]+)/.exec(uri) : null;
  const host = parts?.[3] ?? options.value('h', 'host') ?? ctx.host.env.PGHOST;
  const port = Number(parts?.[4] ?? options.value('p', 'port') ?? 5432);
  const user = parts?.[1] ?? options.value('U', 'username') ?? ctx.host.env.PGUSER ?? ctx.user;
  const database = parts?.[5] ?? options.value('d', 'dbname') ?? options.rest.find((word) => word !== uri) ?? ctx.host.env.PGDATABASE ?? user;
  let peer: Process | null;
  if (host === undefined || host === 'localhost') {
    peer = lab.processOf(ctx.host);
    if (peer?.app !== postgres || peer.uptime < postgres.boot) return { error: 'connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: No such file or directory\n\tIs the server running locally and accepting connections on that socket?' };
  } else {
    const net = lab.netOf(ctx.host);
    const dial = net.dial(host, port);
    if (!dial.ok) {
      if (dial.error === 'timeout' && ctx.depth < 2) ctx.session.advance(10_000);
      const where = `connection to server at "${host}" (${net.resolve(host)?.ip ?? host}), port ${port} failed`;
      return { error: dial.error === 'dns' ? `could not translate host name "${host}" to address: Name does not resolve` : `${where}: ${dial.error === 'refused' ? 'Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?' : 'Operation timed out'}` };
    }
    peer = dial.peer;
    if (peer.app !== postgres) return { error: `connection to server at "${host}", port ${port} failed: received invalid response to SSL negotiation` };
    const given = password ?? parts?.[2] ?? ctx.host.env.PGPASSWORD;
    if (given === undefined) return { needs: 'password', user };
    if (peer.data[`role:${user}`] !== given) return { error: `connection to server at "${host}" (${net.resolve(host)?.ip ?? host}), port ${port} failed: FATAL:  password authentication failed for user "${user}"` };
  }
  if (peer.data[`role:${user}`] === undefined) return { error: `connection to server failed: FATAL:  role "${user}" does not exist` };
  if (peer.data[`db:${database}`] === undefined) return { error: `connection to server failed: FATAL:  database "${database}" does not exist` };
  return { data: peer.data, user, database };
}

/** A result the way psql draws it: heads in the middle, numbers to the right. */
const grid = (heads: string[], rows: string[][]): string => {
  const widths = heads.map((head, column) => Math.max(head.length, ...rows.map((row) => row[column].length)));
  const numeric = heads.map((_, column) => rows.length > 0 && rows.every((row) => /^-?[\d.]+$/.test(row[column])));
  const middle = (head: string, width: number) => head.padStart(head.length + Math.floor((width - head.length) / 2)).padEnd(width);
  const line = (row: string[]) => row.map((cell, column) => ` ${numeric[column] ? cell.padStart(widths[column]) : cell.padEnd(widths[column])} `).join('|').trimEnd();
  return `${heads.map((head, column) => ` ${middle(head, widths[column])} `).join('|')}\n${widths.map((width) => '-'.repeat(width + 2)).join('+')}\n${rows.map(line).join('\n')}${rows.length > 0 ? '\n' : ''}(${rows.length} row${rows.length === 1 ? '' : 's'})\n\n`;
};

/** Answers one statement. Enough SQL to look around, to break something, and to repair it. */
function answer(lab: OpsLab, open: Open, text: string): { out: string; error?: string } {
  const { data, user, database } = open;
  const sql = text.trim().replace(/;\s*$/, '');
  const tables = () => Object.keys(data).flatMap((key) => (key.startsWith(`table:${database}:`) ? [key.split(':')[2]] : [])).sort();
  if (sql === '' || sql.startsWith('--')) return { out: '' };
  if (/^set\s/i.test(sql)) return { out: 'SET\n' };
  if (/^\\conninfo/.test(sql)) return { out: `You are connected to database "${database}" as user "${user}".\n` };
  if (/^\\l/.test(sql)) return { out: grid(['Name', 'Owner'], Object.keys(data).filter((key) => key.startsWith('db:')).map((key) => [key.slice(3), data[key]])) };
  if (/^\\dt?\+?$/.test(sql)) return tables().length === 0 ? { out: 'Did not find any tables.\n' } : { out: grid(['Schema', 'Name', 'Type', 'Owner'], tables().map((name) => ['public', name, 'table', user])) };
  if (/^\\du/.test(sql)) return { out: grid(['Role name', 'Attributes'], Object.keys(data).filter((key) => key.startsWith('role:')).map((key) => [key.slice(5), 'Superuser'])) };
  if (/^select\s+1\b/i.test(sql)) return { out: grid(['?column?'], [['1']]) };
  if (/^select\s+version\(\)/i.test(sql)) return { out: grid(['version'], [['PostgreSQL 18.1 on x86_64-pc-linux-musl']]) };
  if (/^select\s+now\(\)/i.test(sql)) return { out: grid(['now'], [[new Date(lab.world.now - 25_200_000).toISOString().replace('T', ' ').replace('Z', '+00')]]) };
  const from = /^select\s+(.+?)\s+from\s+(?:public\.)?(\w+)(?:.*?limit\s+(\d+))?/is.exec(sql);
  const change = /^(delete\s+from|truncate(?:\s+table)?|drop\s+table(?:\s+if\s+exists)?)\s+(?:public\.)?(\w+)/i.exec(sql);
  const missing = (name: string) => ({ out: '', error: `ERROR:  relation "${name}" does not exist\nLINE 1: ${sql.slice(0, 60)}` });
  if (from) {
    const count = data[`table:${database}:${from[2]}`];
    if (count === undefined) return missing(from[2]);
    lab.world.facts.add(`sql:select:${from[2]}`);
    if (/count\(/i.test(from[1])) return { out: grid(['count'], [[count]]) };
    const rows = Math.min(Number(count), Number(from[3] ?? 5));
    return { out: grid(['id', 'created_at'], Array.from({ length: rows }, (_, index) => [String(Number(count) - index), '2026-12-24'])) };
  }
  if (change) {
    const key = `table:${database}:${change[2]}`;
    if (data[key] === undefined) return /if\s+exists/i.test(change[1]) ? { out: `NOTICE:  table "${change[2]}" does not exist, skipping\nDROP TABLE\n` } : missing(change[2]);
    const before = data[key];
    lab.world.facts.add(`sql:${change[1].split(/\s/)[0].toLowerCase()}:${change[2]}`);
    if (/^drop/i.test(change[1])) delete data[key];
    else data[key] = '0';
    return { out: /^drop/i.test(change[1]) ? 'DROP TABLE\n' : /^truncate/i.test(change[1]) ? 'TRUNCATE TABLE\n' : `DELETE ${before}\n` };
  }
  const password = /^alter\s+(?:user|role)\s+"?(\w+)"?\s+(?:with\s+)?(?:encrypted\s+)?password\s+'([^']*)'/i.exec(sql);
  if (password) {
    if (data[`role:${password[1]}`] === undefined) return { out: '', error: `ERROR:  role "${password[1]}" does not exist` };
    data[`role:${password[1]}`] = password[2];
    return { out: 'ALTER ROLE\n' };
  }
  const role = /^create\s+(?:user|role)\s+"?(\w+)"?(?:.*password\s+'([^']*)')?/i.exec(sql);
  if (role) {
    if (data[`role:${role[1]}`] !== undefined) return { out: '', error: `ERROR:  role "${role[1]}" already exists` };
    data[`role:${role[1]}`] = role[2] ?? '';
    return { out: 'CREATE ROLE\n' };
  }
  const base = /^create\s+database\s+"?(\w+)"?/i.exec(sql);
  if (base) {
    data[`db:${base[1]}`] = user;
    return { out: 'CREATE DATABASE\n' };
  }
  const table = /^create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)/i.exec(sql);
  if (table) {
    const key = `table:${database}:${table[1]}`;
    if (data[key] !== undefined) return /if\s+not\s+exists/i.test(sql) ? { out: `NOTICE:  relation "${table[1]}" already exists, skipping\nCREATE TABLE\n` } : { out: '', error: `ERROR:  relation "${table[1]}" already exists` };
    data[key] = '0';
    return { out: 'CREATE TABLE\n' };
  }
  const insert = /^insert\s+into\s+(?:public\.)?(\w+)/i.exec(sql);
  if (insert) {
    const key = `table:${database}:${insert[1]}`;
    if (data[key] === undefined) return missing(insert[1]);
    data[key] = String(Number(data[key]) + 1);
    return { out: 'INSERT 0 1\n' };
  }
  return { out: '', error: `ERROR:  syntax error at or near "${sql.split(/\s/)[0]}"\nLINE 1: ${sql.slice(0, 60)}` };
}

const COPY = /^COPY (?:public\.)?(\w+) [^;]*FROM stdin;\n-- (\d+) rows\n\\\.\n?/;

/** Runs a file of statements, dumps included. Like psql it goes on after an error, unless ON_ERROR_STOP is set. */
function script(lab: OpsLab, open: Open, text: string, strict = false): Result {
  let [out, err, rest] = ['', '', text.replace(/^--(?! \d+ rows$).*$/gm, '').trimStart()];
  while (rest !== '') {
    let reply: { out: string; error?: string };
    const copy = COPY.exec(rest);
    if (copy) {
      const key = `table:${open.database}:${copy[1]}`;
      if (open.data[key] === undefined) reply = { out: '', error: `ERROR:  relation "${copy[1]}" does not exist` };
      else if (Number(open.data[key]) > 0) reply = { out: '', error: `ERROR:  duplicate key value violates unique constraint "${copy[1]}_pkey"\nCONTEXT:  COPY ${copy[1]}, line 1` };
      else {
        open.data[key] = copy[2];
        reply = { out: `COPY ${copy[2]}\n` };
      }
      rest = rest.slice(copy[0].length);
    } else {
      const end = /;\s*(?:\n|$)/.exec(rest);
      reply = answer(lab, open, end ? rest.slice(0, end.index) : rest);
      rest = end ? rest.slice(end.index + end[0].length) : '';
    }
    out += reply.out;
    if (reply.error) {
      err += `${reply.error}\n`;
      if (strict) return { out, err, code: 3 };
    }
    rest = rest.trimStart();
  }
  return { out, err };
}

/** What pg_dump writes. With `clean` the file first takes away what it is about to bring back. */
export function dump(data: Record<string, string>, database: string, clean = false): string {
  const names = Object.keys(data).filter((key) => key.startsWith(`table:${database}:`)).sort().map((key) => key.split(':')[2]);
  const away = clean ? `${names.map((name) => `DROP TABLE IF EXISTS public.${name};\n`).join('')}\n` : '';
  const tables = names.map((name) => `CREATE TABLE public.${name} (\n    id bigint PRIMARY KEY,\n    created_at date\n);\n\nCOPY public.${name} (id, created_at) FROM stdin;\n-- ${data[`table:${database}:${name}`]} rows\n\\.\n\n`).join('');
  return `--\n-- PostgreSQL database dump\n--\n\n-- Dumped from database version 18.1\n\n${away}${tables}--\n-- PostgreSQL database dump complete\n--\n`;
}

/** About what the rows of a database take when they are written out. */
const weightOf = (data: Record<string, string>, database: string): number => Object.entries(data).reduce((sum, [key, rows]) => sum + (key.startsWith(`table:${database}:`) ? Number(rows) * 86 : 0), 1200);

function connected(lab: OpsLab, ctx: Ctx, options: ReturnType<typeof flags>, name: string, work: (open: Open) => Result): Result {
  const go = (password?: string): Result => {
    const open = link(lab, ctx, options, password);
    if ('error' in open) return { err: `${name}: error: ${open.error}\n`, code: 2 };
    if ('needs' in open) {
      if (!ctx.tty) return { err: `${name}: error: connection to server failed: fe_sendauth: no password supplied\n`, code: 2 };
      return { effect: { type: 'ask', prompt: `Password for user ${open.user}: `, secret: true, then: (answered) => go(answered) } };
    }
    return work(open);
  };
  return go();
}

const psql =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const options = flags(args, PG_VALUED);
    return connected(lab, ctx, options, 'psql', (open) => {
      const strict = args.some((arg) => /ON_ERROR_STOP=(1|on)/i.test(arg));
      const command = options.value('c', 'command');
      if (command !== undefined) {
        const replies = command.split(/;\s*/).filter((part) => part.trim() !== '').map((part) => answer(lab, open, part));
        const error = replies.find((reply) => reply.error)?.error;
        const out = replies.map((reply) => reply.out).join('');
        const bare = `${out.split('\n').slice(2).filter((line) => !/^\(\d+ rows?\)$/.test(line)).join('\n').trimEnd()}\n`;
        return { out: options.has('t') ? bare : out, err: error ? `${error}\n` : '', code: error ? 1 : 0 };
      }
      const file = options.value('f', 'file');
      if (file !== undefined) {
        const path = pathOf(ctx, file);
        if (!ctx.host.fs.exists(path)) return { err: `psql: error: ${file}: No such file or directory\n`, code: 1 };
        return script(lab, open, ctx.host.fs.read(path), strict);
      }
      if (ctx.stdin !== null) return script(lab, open, ctx.stdin, strict);
      if (!ctx.tty) return {};
      const program: Interactive = {
        prompt: `${open.database}=# `,
        line(text) {
          if (/^\s*(\\q|exit|quit)/.test(text)) return null;
          const reply = answer(lab, open, text);
          return { out: reply.out, err: reply.error ? `${reply.error}\n` : '' };
        },
      };
      return { out: 'psql (18.1)\nType "help" for help.\n\n', effect: { type: 'push', frame: { host: ctx.host, user: ctx.user, cwd: ctx.cwd, via: 'program', program } } };
    });
  };

const pgDump =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    // Here -c means --clean, not a command.
    const options = flags(args, PG_VALUED.filter((name) => name !== 'c' && name !== 'command'));
    return connected(lab, ctx, options, 'pg_dump', ({ data, database }) => {
      const text = dump(data, database, options.has('c', 'clean'));
      const file = options.value('f', 'file');
      const weight = weightOf(data, database);
      if (file === undefined) return { out: text, weight };
      ctx.host.fs.write(pathOf(ctx, file), text, { name: 'root', uid: 0, groups: ['root'] }, ctx.world.now);
      ctx.host.fs.weigh(pathOf(ctx, file), weight);
      return {};
    });
  };

function peerOf(lab: OpsLab, ctx: Ctx, host: string | undefined, port: number): Process | null {
  if (host === undefined) return lab.processOf(ctx.host);
  const dial = lab.netOf(ctx.host).dial(host, port);
  return dial.ok ? dial.peer : null;
}

const pgReady =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const options = flags(args, PG_VALUED);
    const host = options.value('h', 'host');
    const port = options.value('p', 'port') ?? '5432';
    const peer = peerOf(lab, ctx, host, Number(port));
    const up = peer?.app === postgres && peer.uptime >= postgres.boot;
    return { out: `${host ?? '/var/run/postgresql'}:${port} - ${up ? 'accepting connections' : 'no response'}\n`, code: up ? 0 : 2 };
  };

/** `128mb` as a number of bytes, the way redis reads it. */
const bytesOf = (text: string, given: boolean): number => (given ? Number.parseFloat(text) * (/gb$/i.test(text) ? 1024 ** 3 : /mb$/i.test(text) ? 1024 ** 2 : /kb$/i.test(text) ? 1024 : 1) : 0);

const redisCli =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const options = flags(args, ['h', 'p', 'a', 'n']);
    const host = options.value('h');
    const port = Number(options.value('p') ?? 6379);
    const peer = peerOf(lab, ctx, host, port);
    if (peer?.app !== redis) return { err: `Could not connect to Redis at ${host ?? '127.0.0.1'}:${port}: ${host === undefined || lab.netOf(ctx.host).resolve(host) ? 'Connection refused' : 'Name does not resolve'}\n`, code: 1 };
    const { data } = peer;
    const run = (words: string[]): string => {
      const [verb = '', key = '', ...rest] = words;
      const had = key in data;
      switch (verb.toLowerCase()) {
        case 'ping':
          return 'PONG';
        case 'dbsize':
          return `(integer) ${Object.keys(data).length}`;
        case 'set':
          data[key] = rest.join(' ');
          return 'OK';
        case 'get':
          return data[key] === undefined ? '(nil)' : `"${data[key]}"`;
        case 'del':
          delete data[key];
          return `(integer) ${had ? 1 : 0}`;
        case 'keys':
          return Object.keys(data).map((name, index) => `${index + 1}) "${name}"`).join('\n') || '(empty array)';
        case 'info':
          return `# Server\nredis_version:8.4.0\n# Clients\nconnected_clients:5\n# Memory\nused_memory_human:2.61M\n# Keyspace\ndb0:keys=${Object.keys(data).length}`;
        case 'config': {
          if (key.toLowerCase() !== 'get' || !rest[0]) return '(error) ERR this lab knows only CONFIG GET';
          const known: Record<string, string> = { maxmemory: String(bytesOf(peer.args[peer.args.indexOf('--maxmemory') + 1] ?? '0', peer.args.includes('--maxmemory'))), 'maxmemory-policy': peer.args.includes('--maxmemory-policy') ? peer.args[peer.args.indexOf('--maxmemory-policy') + 1] : 'noeviction', port: '6379' };
          return Object.entries(known).filter(([name]) => rest[0] === '*' || rest[0].toLowerCase() === name).flatMap(([name, value]) => [name, value]).map((value, index) => `${index + 1}) "${value}"`).join('\n') || '(empty array)';
        }
        default:
          return `(error) ERR unknown command '${verb}'`;
      }
    };
    if (options.rest.length > 0) return { out: `${run(options.rest)}\n` };
    if (!ctx.tty) return {};
    return { effect: { type: 'push', frame: { host: ctx.host, user: ctx.user, cwd: ctx.cwd, via: 'program', program: { prompt: `${host ?? '127.0.0.1'}:${port}> `, line: (text) => (/^\s*(quit|exit)/i.test(text) ? null : { out: `${run(text.trim().split(/\s+/))}\n` }) } } } };
  };

/** Inside a container: test the configuration, or make the running server read it again. */
const nginx =
  (lab: OpsLab): Command =>
  (ctx, args) => {
    const options = flags(args, ['s', 'g', 'c']);
    if (options.has('v', 'V')) return { err: 'nginx version: nginx/1.29.4\n' };
    const path = '/etc/nginx/nginx.conf';
    const { fs } = ctx.host;
    const text = fs.exists(NGINX_CONF) ? fs.read(NGINX_CONF) : null;
    const config = readNginx(text);
    if ('error' in config) return { err: `nginx: [emerg] ${config.error}\n${options.has('t', 'T') ? `nginx: configuration file ${path} test failed\n` : ''}`, code: 1 };
    if (options.has('t', 'T')) return { out: options.has('T') ? `# configuration file ${NGINX_CONF}:\n${text ?? ''}\n` : '', err: `nginx: the configuration file ${path} syntax is ok\nnginx: configuration file ${path} test is successful\n` };
    if (options.value('s') !== 'reload') return { err: options.has('s') ? `nginx: invalid option: "-s ${options.value('s') ?? ''}"\n` : 'nginx: [emerg] bind() to 0.0.0.0:80 failed (98: Address already in use)\n', code: 1 };
    const process = lab.processOf(ctx.host);
    if (process) nginxConfig(process, true);
    return { err: `${new Date(lab.world.now - 25_200_000).toISOString().slice(0, 19).replaceAll('-', '/').replace('T', ' ')} [notice] 45#45: signal process started\n` };
  };

export const DATA_TOOLS = (lab: OpsLab): Record<string, Command> => ({ nginx: nginx(lab), pg_dump: pgDump(lab), pg_isready: pgReady(lab), psql: psql(lab), 'redis-cli': redisCli(lab) });
