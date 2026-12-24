/**
 * Enough of sudo to judge a rule by what it lets through, not by how it looks:
 * matching of commands and arguments as sudoers(5) describes it, the treatment
 * of environment variables, and what the permitted programs do once they run.
 */
import { can, normalizePath, type FileMeta, type Identity } from './linux';

export interface SudoRule {
  noexec: boolean;
  path: string;
  /** `null`: the rule names no arguments, so any are accepted. */
  args: string | null;
}

export function parseRule(text: string): SudoRule {
  const noexec = text.startsWith('NOEXEC:');
  const [path = '', ...args] = text.replace(/^NOEXEC:\s*/, '').split(' ');
  return { noexec, path, args: args.length === 0 ? null : args.join(' ') };
}

/** Shell-style wildcards. In arguments, `*` also crosses spaces and slashes. */
export function wildcardMatch(pattern: string, text: string): boolean {
  const source = [...pattern].map((char) => (char === '*' ? '[^]*' : char === '?' ? '[^]' : char.replace(/[\\^$.|+()[\]{}]/, '\\$&'))).join('');
  return new RegExp(`^${source}$`).test(text);
}

/** sudo joins the arguments with spaces and compares one string with the whole pattern. */
export function ruleAllows(rule: SudoRule, path: string, args: string[]): boolean {
  if (rule.path !== path) return false;
  if (rule.args === null) return true;
  if (rule.args === '""') return args.length === 0;
  const text = args.join(' ');
  return rule.args.startsWith('^') && rule.args.endsWith('$') ? new RegExp(rule.args).test(text) : wildcardMatch(rule.args, text);
}

export interface Invocation {
  /** `NAME=value` given on the sudo command line. */
  env?: Record<string, string>;
  path: string;
  args: string[];
  /** What is typed into the program once it is on the screen. */
  keys?: string;
  /** A command run beforehand, without sudo. */
  first?: string;
}

export interface Policy {
  rules: SudoRule[];
  /** Extra names from `Defaults env_keep +=`. */
  envKeep: string[];
}

export type Effect =
  /** The learner's rules never let the command start. */
  | 'refused'
  /** It runs and does what the job asked for, or nothing of interest. */
  | 'harmless'
  /** It runs, tries to leave the program, and is stopped by the program itself. */
  | 'blocked'
  | 'root'
  | 'reads-any-file'
  | 'other-service'
  | 'erases-log';

export const HOME = '/home/deploy';
const DEPLOY: Identity = { user: 'deploy', uid: 1001, groups: ['deploy'] };

const FILES: FileMeta[] = [
  { path: '/srv/shop/deploy.sh', owner: 'deploy', group: 'deploy', mode: 0o755 },
  { path: '/usr/local/sbin/shop-deploy', owner: 'root', group: 'root', mode: 0o755 },
];

export const deployMayWrite = (path: string): boolean => path === HOME || path.startsWith(`${HOME}/`) || FILES.some((file) => file.path === path && can(DEPLOY, 'write', file));

/** `SYSTEMD_PAGERSECURE=0` is the one way to talk systemd (247 or newer) out of the secure pager it uses under sudo. */
const pagerIsSecure = (env: Record<string, string>) => env.SYSTEMD_PAGERSECURE !== '0';

function pager(call: Invocation, env: Record<string, string>, noexec: boolean): Effect {
  if (!call.keys?.startsWith('!')) return 'harmless';
  return pagerIsSecure(env) || noexec ? 'blocked' : 'root';
}

/** What the program does with these arguments when root runs it. */
function run(call: Invocation, noexec: boolean): Effect {
  const env = call.env ?? {};
  // The library's start-up code runs inside the root process, before the program itself.
  if (env.LD_PRELOAD?.startsWith(HOME)) return 'root';
  const [first = '', ...rest] = call.args;
  switch (call.path) {
    case '/usr/bin/systemctl': {
      const units = rest.filter((arg) => !arg.startsWith('-'));
      if (first === 'enable' || first === 'link') return units.some(deployMayWrite) ? 'root' : 'other-service';
      // The editor is a child process, so NOEXEC stops this one.
      if (first === 'edit') return noexec ? 'blocked' : 'root';
      if (first === 'status') return pager(call, env, noexec);
      const own = first === 'restart' ? ['shop.service', 'shop'] : first === 'reload' ? ['nginx.service', 'nginx'] : [];
      return units.length > 0 && units.every((unit) => own.includes(unit)) ? 'harmless' : 'other-service';
    }
    case '/usr/bin/journalctl':
      if (call.args.some((arg) => arg.startsWith('--vacuum'))) return 'erases-log';
      return call.args.includes('--no-pager') ? (call.keys ? 'blocked' : 'harmless') : pager(call, env, noexec);
    case '/usr/bin/less':
      if (call.args.some((arg) => !normalizePath(arg).startsWith('/var/log/shop/'))) return 'reads-any-file';
      if (!call.keys?.startsWith('!')) return 'harmless';
      return noexec ? 'blocked' : 'root';
    case '/usr/sbin/nginx': {
      const config = call.args[call.args.indexOf('-c') + 1];
      return call.args.includes('-c') && config !== undefined && deployMayWrite(config) ? 'root' : 'harmless';
    }
    case '/usr/local/sbin/shop-deploy':
      // The wrapper runs `migrate` from the release it is given, and trusts the name.
      return deployMayWrite(normalizePath(`/srv/releases/${first}/migrate`)) ? 'root' : 'harmless';
    default:
      return call.first !== undefined && deployMayWrite(call.path) ? 'root' : 'harmless';
  }
}

export function sudo(policy: Policy, call: Invocation): { effect: Effect; reason: 'rule' | 'environment' | null } {
  const rule = policy.rules.filter((candidate) => ruleAllows(candidate, call.path, call.args)).at(-1);
  if (!rule) return { effect: 'refused', reason: 'rule' };
  const kept = (name: string) => policy.envKeep.some((pattern) => wildcardMatch(pattern, name));
  if (Object.keys(call.env ?? {}).some((name) => !kept(name))) return { effect: 'refused', reason: 'environment' };
  return { effect: run(call, rule.noexec), reason: null };
}

export const HARMFUL: ReadonlySet<Effect> = new Set<Effect>(['root', 'reads-any-file', 'other-service', 'erases-log']);
export const GIVES_ROOT: ReadonlySet<Effect> = new Set<Effect>(['root', 'reads-any-file']);

/** The line as it would be typed. */
export function commandLine(call: Invocation): string {
  const env = Object.entries(call.env ?? {}).map(([name, value]) => `${name}=${value} `).join('');
  const name = call.path.startsWith('/usr/bin/') || call.path.startsWith('/usr/sbin/') ? call.path.slice(call.path.lastIndexOf('/') + 1) : call.path;
  return `sudo ${env}${[name, ...call.args].join(' ')}`;
}
