import { L } from '@techverse/i18n';
import { accountOf, failure, flags, hostByIp, isIPv4, joined, resolveName, type Command, type FirewallRule, type Result } from '@techverse/practice-room';
import type { GpuLab } from '../lab';

/** The firewall of the machine, and the way to the machine beside it. */

const isNetwork = (text: string): boolean => {
  const [base, bits] = text.split('/');
  return isIPv4(base) && (bits === undefined || (/^\d+$/.test(bits) && Number(bits) <= 32));
};

const placeOf = (rule: FirewallRule): string => `${rule.port ?? 'Anywhere'}${rule.proto ? `/${rule.proto}` : ''}`;
const sourceOf = (rule: FirewallRule): string => (rule.from === 'any' ? 'Anywhere' : rule.from);

/** `allow 22/tcp`, `allow from 10.30.0.21 to any port 8000 proto tcp` */
function parseRule(words: readonly string[]): FirewallRule | null {
  const [action, ...rest] = words;
  if (!['allow', 'deny', 'reject', 'limit'].includes(action)) return null;
  const rule: FirewallRule = { action: action as FirewallRule['action'], port: null, proto: null, from: 'any' };
  if (rest.length === 0) return null;
  const simple = /^(\d+)(?:\/(tcp|udp))?$/.exec(rest[0]);
  if (simple || rest[0] === 'ssh' || rest[0] === 'OpenSSH') {
    rule.port = simple ? Number(simple[1]) : 22;
    rule.proto = (simple?.[2] as 'tcp' | undefined) ?? null;
    return rest.length === 1 || rest[1] === 'comment' ? rule : null;
  }
  for (let i = 0; i < rest.length; i += 2) {
    const [word, value] = [rest[i], rest[i + 1]];
    if (value === undefined) return null;
    if (word === 'from') {
      if (value !== 'any' && !isNetwork(value)) return null;
      rule.from = value;
    } else if (word === 'port' && /^\d+$/.test(value)) rule.port = Number(value);
    else if (word === 'proto' && (value === 'tcp' || value === 'udp')) rule.proto = value;
    else if (!['to', 'in', 'on', 'comment'].includes(word)) return null;
  }
  return rule;
}

const same = (a: FirewallRule, b: FirewallRule): boolean => a.action === b.action && a.port === b.port && a.proto === b.proto && a.from === b.from;

export function networkCommands(lab: GpuLab): Record<string, Command> {
  const ufw: Command = (ctx, args): Result => {
    const { firewall } = ctx.host;
    if (accountOf(ctx.host, ctx.user)?.uid !== 0) return failure('ERROR: You need to be root to run this script');
    const words = args.filter((arg) => arg !== '--force');
    const [verb, ...rest] = words;
    if (verb === 'status') {
      if (!firewall.active) return { out: 'Status: inactive\n' };
      const rows = firewall.rules.map((rule, index) => `${rest[0] === 'numbered' ? `[${String(index + 1).padStart(2)}] ` : ''}${placeOf(rule).padEnd(26)} ${`${rule.action.toUpperCase()}${rest.length > 0 ? ' IN' : ''}`.padEnd(11)} ${sourceOf(rule)}`);
      return { out: joined(['Status: active', ...(rest[0] === 'verbose' ? ['Logging: on (low)', `Default: ${firewall.incoming} (incoming), allow (outgoing), deny (routed)`] : []), '', `${rest[0] === 'numbered' ? '     ' : ''}${'To'.padEnd(26)} ${'Action'.padEnd(11)} From`, `${rest[0] === 'numbered' ? '     ' : ''}${'--'.padEnd(26)} ${'------'.padEnd(11)} ----`, ...rows]) };
    }
    if (verb === 'enable') {
      firewall.active = true;
      const cut = !firewall.rules.some((rule) => rule.action === 'allow' && (rule.port === 22 || rule.port === null)) && firewall.incoming !== 'allow';
      return { out: 'Firewall is active and enabled on system startup\n', ...(cut ? { note: L('No rule lets SSH in. This session goes on, but the next login from outside would fail: allow port 22.', 'Chưa có luật nào cho SSH vào. Phiên này vẫn tiếp tục, nhưng lần đăng nhập sau từ bên ngoài sẽ thất bại: hãy cho phép cổng 22.') } : {}) };
    }
    if (verb === 'disable') {
      firewall.active = false;
      return { out: 'Firewall stopped and disabled on system startup\n' };
    }
    if (verb === 'reload') return { out: 'Firewall reloaded\n' };
    if (verb === 'default') {
      const [policy, direction = 'incoming'] = rest;
      if (!['allow', 'deny', 'reject'].includes(policy)) return failure(`ERROR: Unsupported policy '${policy ?? ''}'`);
      if (direction !== 'incoming') return failure('ufw: this lab looks at incoming connections only');
      firewall.incoming = policy as 'allow' | 'deny' | 'reject';
      return { out: `Default incoming policy changed to '${policy}'\n(be sure to update your rules accordingly)\n` };
    }
    if (verb === 'delete') {
      const number = /^\d+$/.test(rest[0] ?? '') && rest.length === 1 ? Number(rest[0]) - 1 : -1;
      const wanted = number < 0 ? parseRule(rest) : null;
      const at = number >= 0 ? number : firewall.rules.findIndex((rule) => wanted !== null && same(rule, wanted));
      if (!firewall.rules[at]) return failure(number >= 0 ? 'ERROR: Could not find rule' : 'Could not delete non-existent rule');
      firewall.rules.splice(at, 1);
      return { out: 'Rule deleted\n' };
    }
    const insert = verb === 'insert' && /^\d+$/.test(rest[0] ?? '') ? Number(rest[0]) - 1 : null;
    const rule = parseRule(insert === null ? words : rest.slice(1));
    if (!rule) return failure(verb === undefined ? 'ERROR: not enough args' : "ERROR: Need 'to' or 'from' clause, or a port such as 8000/tcp");
    if (firewall.rules.some((entry) => same(entry, rule))) return { out: 'Skipping adding existing rule\n' };
    firewall.rules.splice(insert ?? firewall.rules.length, 0, rule);
    return { out: firewall.active ? 'Rule added\n' : 'Rules updated\n' };
  };

  const ssh: Command = (ctx, args): Result => {
    const options = flags(args.slice(0, 1).some((arg) => arg.startsWith('-')) ? args : args.slice(0, 1), ['p', 'i', 'o', 'l']);
    const [target] = options.rest;
    if (target === undefined) return failure('usage: ssh [user@]host [command]', 255);
    const command = args.slice(args.indexOf(target) + 1).join(' ');
    const [user, name] = target.includes('@') ? target.split('@') : [ctx.user, target];
    const ip = resolveName(ctx.world, ctx.host, name);
    const host = ip === null ? undefined : ip.startsWith('127.') ? ctx.host : hostByIp(ctx.world, ip);
    if (ip === null) return failure(`ssh: Could not resolve hostname ${name}: Name or service not known`, 255);
    if (!host) return failure(`ssh: connect to host ${name} port 22: No route to host`, 255);
    if (user !== lab.user) return failure(`${user}@${name}: Permission denied (publickey).`, 255);
    if (command !== '') return ctx.session.runAs(host, user, command, ctx.depth + 1);
    if (!ctx.tty) return failure('Pseudo-terminal will not be allocated because stdin is not a terminal.', 255);
    host.logins.push({ user, tty: 'pts/1', from: ctx.host.ip, since: ctx.world.now, pid: (host.nextPid += 7) });
    return { out: `Welcome to ${host.os}\n`, effect: { type: 'push', frame: { host, user, cwd: accountOf(host, user)?.home ?? '/', via: 'ssh' } } };
  };

  const ping: Command = (ctx, args): Result => {
    const options = flags(args, ['c', 'W', 'i']);
    const [name] = options.rest;
    if (name === undefined) return failure('ping: usage error: Destination address required', 2);
    const ip = resolveName(ctx.world, ctx.host, name);
    if (ip === null) return failure(`ping: ${name}: Name or service not known`, 2);
    const count = Math.min(10, Number(options.value('c') ?? 4) || 4);
    const there = ip.startsWith('127.') || hostByIp(ctx.world, ip) !== undefined;
    return { out: joined([`PING ${name} (${ip}) 56(84) bytes of data.`, ...(there ? Array.from({ length: count }, (_, index) => `64 bytes from ${ip}: icmp_seq=${index + 1} ttl=64 time=0.2${index} ms`) : []), '', `--- ${name} ping statistics ---`, `${count} packets transmitted, ${there ? count : 0} received, ${there ? 0 : 100}% packet loss, time ${count * 1000}ms`]), code: there ? 0 : 1 };
  };

  return { ufw, ssh, ping };
}
