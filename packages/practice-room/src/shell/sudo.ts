import { basename, dirname } from './fs';
import { globToRegExp } from './parse';
import { groupsOf, identityOf, type Host } from './world';

export interface SudoRule {
  who: string;
  runAs: string[];
  nopasswd: boolean;
  /** `ALL`, a path, or a path with an argument pattern. */
  command: string;
}

const RULE = /^(%?[\w.-]+)\s+[\w.-]+\s*=\s*(?:\(([^)]*)\)\s*)?((?:NOPASSWD|PASSWD|NOEXEC|EXEC|SETENV):\s*)*(.+)$/;

/** Parses one sudoers file. A line sudo cannot read is reported and skipped. */
export function parseSudoers(path: string, text: string): { rules: SudoRule[]; errors: string[] } {
  const rules: SudoRule[] = [];
  const errors: string[] = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('@includedir') || line.startsWith('#') || line.startsWith('Defaults')) return;
    const match = RULE.exec(line);
    const commands = match?.[4].split(/\s*,\s*/) ?? [];
    if (!match || commands.some((command) => command !== 'ALL' && !command.startsWith('/'))) {
      errors.push(`${path}:${index + 1}: syntax error`);
      return;
    }
    const runAs = (match[2] ?? 'root').split(':')[0].split(',').map((name) => name.trim());
    for (const command of commands) rules.push({ who: match[1], runAs, nopasswd: /\bNOPASSWD:/.test(line), command });
  });
  return { rules, errors };
}

export function sudoRules(host: Host): { rules: SudoRule[]; errors: string[] } {
  const main = parseSudoers('/etc/sudoers', host.fs.read('/etc/sudoers'));
  const extra = host.fs
    .list('/etc/sudoers.d')
    // sudo ignores files whose name contains a dot or ends in ~, which is where many "fixes" go to die.
    .filter(([name, node]) => node.type === 'file' && !name.includes('.') && !name.endsWith('~'))
    .map(([name]) => parseSudoers(`/etc/sudoers.d/${name}`, host.fs.read(`/etc/sudoers.d/${name}`)));
  return { rules: [main, ...extra].flatMap((entry) => entry.rules), errors: [main, ...extra].flatMap((entry) => entry.errors) };
}

export function rulesFor(host: Host, user: string): SudoRule[] {
  const groups = groupsOf(host, user).map((group) => group.name);
  return sudoRules(host).rules.filter((rule) => rule.who === user || rule.who === 'ALL' || (rule.who.startsWith('%') && groups.includes(rule.who.slice(1))));
}

/** The rule that lets `user` run this program, if any. As in sudo, the last match wins. */
export function matchRule(host: Host, user: string, runAs: string, program: string, args: readonly string[]): SudoRule | undefined {
  return rulesFor(host, user)
    .filter((rule) => rule.runAs.includes('ALL') || rule.runAs.includes(runAs))
    .filter((rule) => {
      if (rule.command === 'ALL') return true;
      const [path, ...rest] = rule.command.split(/\s+/);
      if (!globToRegExp(path).test(program)) return false;
      if (rest.length === 0) return true;
      if (rest.join(' ') === '""') return args.length === 0;
      // In arguments `*` also matches spaces and slashes, so one wildcard admits any extra option.
      return globToRegExp(rest.join(' '), true).test(args.join(' '));
    })
    .at(-1);
}

/** Programs that hand their caller a shell, or a write to any file, when they run as root. */
const ESCAPES = new Set(['awk', 'bash', 'chmod', 'chown', 'cp', 'env', 'find', 'journalctl', 'less', 'more', 'mv', 'nano', 'sed', 'sh', 'ssh', 'su', 'systemctl', 'tee', 'usermod', 'vi', 'vim', 'visudo']);

/** Why this account can still become root through sudo, or null when it cannot. */
export function sudoEscape(host: Host, user: string): string | null {
  const who = identityOf(host, user);
  for (const rule of rulesFor(host, user)) {
    if (!rule.runAs.includes('ALL') && !rule.runAs.includes('root')) continue;
    if (rule.command === 'ALL') return 'ALL';
    const path = rule.command.split(/\s+/)[0];
    if (path.includes('*') || ESCAPES.has(basename(path))) return rule.command;
    if (host.fs.can(path, who, 'write') || host.fs.can(dirname(path), who, 'write')) return rule.command;
  }
  return null;
}
