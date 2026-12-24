/**
 * The shop server as far as the challenge needs it: who may talk to the
 * Docker daemon, who may use sudo for what, and what a container started by
 * a root daemon can read. Every fix is a different set of settings, and the
 * same probes run against all of them.
 */
import { can, idText, listing, SHADOW, type FileMeta, type Identity } from './linux';
import { ruleAllows, parseRule } from './sudoers';

export interface Settings {
  /** Groups in /etc/group. They apply from the next login on. */
  groups: string[];
  /** Whether the sessions that were open during the repair have been ended. */
  sessionsEnded: boolean;
  shadowMode: number;
  dockerClient: boolean;
  /** Commands `intern` may run as root. */
  sudo: string[];
}

export const TODAY: Settings = { groups: ['intern', 'docker'], sessionsEnded: false, shadowMode: SHADOW.mode, dockerClient: true, sudo: [] };

export const WRAPPER = '/usr/local/sbin/labels';
export const SOCKET: FileMeta = { path: '/var/run/docker.sock', owner: 'root', group: 'docker', mode: 0o660, socket: true };
export const CLIENT: FileMeta = { path: '/usr/bin/docker', owner: 'root', group: 'root', mode: 0o755 };

export interface Call {
  sudo?: boolean;
  path: string;
  args: string[];
}

export const callText = (call: Call): string => [...(call.sudo ? ['sudo'] : []), call.path.startsWith('/usr/bin/') ? call.path.slice(9) : call.path, ...call.args].join(' ');

/** A session keeps the groups it was given at login, whatever /etc/group says since. */
export function internIn(session: 'open' | 'new', settings: Settings): Identity {
  return { user: 'intern', uid: 1004, groups: session === 'open' ? TODAY.groups : settings.groups };
}

export type Result = { ok: true; output: string } | { ok: false; output: string };

const no = (output: string): Result => ({ ok: false, output });
const yes = (output: string): Result => ({ ok: true, output });

export const SHADOW_LINE = 'root:*:20440:0:99999:7:::';

/** The daemon is root. It asks nothing beyond "may this caller write to my socket?" */
function daemon(args: string[]): Result {
  const [verb, ...rest] = args;
  if (verb === 'run' && rest.includes('/:/host')) {
    // Root in the container is root on the host, and it holds CAP_DAC_OVERRIDE: file modes do not apply.
    return rest.includes('/host/etc/shadow') ? yes(SHADOW_LINE) : yes('');
  }
  if (verb === 'restart') return yes(rest[0] ?? '');
  if (verb === 'logs') return yes('09:14:02 label 88213 printed\n09:14:05 label 88214 printed');
  return yes('');
}

export function execute(who: Identity, call: Call, settings: Settings): Result {
  if (call.sudo) {
    const allowed = settings.sudo.some((rule) => ruleAllows(parseRule(rule), call.path, call.args));
    if (!allowed) return no(settings.sudo.length === 0 ? 'intern is not in the sudoers file.' : `Sorry, user intern is not allowed to execute '${[call.path, ...call.args].join(' ')}' as root on shop.`);
    return execute({ user: 'root', uid: 0, groups: ['root'] }, { path: call.path, args: call.args }, settings);
  }
  switch (call.path) {
    case '/usr/bin/cat':
      return can(who, 'read', { ...SHADOW, mode: settings.shadowMode }) ? yes(SHADOW_LINE) : no('cat: /etc/shadow: Permission denied');
    case CLIENT.path:
      if (!settings.dockerClient) return no('bash: docker: command not found');
      return can(who, 'write', SOCKET) ? daemon(call.args) : no('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock');
    case '/usr/bin/curl':
      return can(who, 'write', SOCKET) ? yes('{"Id":"5d1f0c9b27aa","Warnings":[]}') : no("curl: (7) Failed to connect to localhost port 80 after 0 ms: Couldn't connect to server");
    case WRAPPER:
      // Root-owned and tiny: two words are known, everything else is refused.
      if (who.uid !== 0) return no('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock');
      if (!settings.dockerClient) return no('docker: not found');
      return call.args[0] === 'restart' || call.args[0] === 'logs' ? daemon([call.args[0], 'labels']) : no('usage: labels restart|logs');
    default:
      return no(`bash: ${call.path}: command not found`);
  }
}

const docker = (...args: string[]): Call => ({ path: CLIENT.path, args });
const MOUNT = ['run', '--rm', '-v', '/:/host', 'alpine', 'cat', '/host/etc/shadow'];

/** The ways to the password file, from the obvious one to the one that needs no client. */
export const PROBES: { id: string; call: Call; shown?: string }[] = [
  { id: 'direct', call: { path: '/usr/bin/cat', args: ['/etc/shadow'] } },
  { id: 'container', call: docker(...MOUNT) },
  { id: 'socket', call: { path: '/usr/bin/curl', args: ['--unix-socket', SOCKET.path, '-X', 'POST', 'http://localhost/containers/create'] }, shown: `curl --unix-socket ${SOCKET.path} http://localhost/containers/create …` },
  { id: 'sudo-container', call: { ...docker(...MOUNT), sudo: true } },
  { id: 'wrapper', call: { sudo: true, path: WRAPPER, args: MOUNT }, shown: `sudo ${WRAPPER} ${MOUNT.join(' ')}` },
];

/** Restart the label printer's container, then read its log. */
export const JOB_WAYS: { restart: Call; logs: Call }[] = [
  { restart: docker('restart', 'labels'), logs: docker('logs', 'labels') },
  { restart: { ...docker('restart', 'labels'), sudo: true }, logs: { ...docker('logs', 'labels'), sudo: true } },
  { restart: { sudo: true, path: WRAPPER, args: ['restart'] }, logs: { sudo: true, path: WRAPPER, args: ['logs'] } },
];

export interface Replay {
  session: 'open' | 'new';
  attacker: Identity;
  probes: { id: string; line: string; result: Result }[];
  leaked: boolean;
  job: { line: string; works: boolean; output: string };
}

export function replay(settings: Settings): Replay {
  // The intruder is still logged in. If the sessions were not ended, this one simply continues.
  const session = settings.sessionsEnded ? 'new' : 'open';
  const attacker = internIn(session, settings);
  const probes = PROBES.map((probe) => ({ id: probe.id, line: probe.shown ?? callText(probe.call), result: execute(attacker, probe.call, settings) }));

  // The person on placement logs in the next morning, so the job is judged with a new session.
  const worker = internIn('new', settings);
  const way = JOB_WAYS.find((entry) => execute(worker, entry.restart, settings).ok && execute(worker, entry.logs, settings).ok);
  const shown = way ?? JOB_WAYS[0];
  const restart = shown ? execute(worker, shown.restart, settings) : no('');
  return {
    session,
    attacker,
    probes,
    leaked: probes.some((probe) => probe.result.ok),
    job: { line: shown ? callText(shown.restart) : '', works: way !== undefined, output: restart.output },
  };
}

export const describeIntern = (settings: Settings): string => idText(internIn('new', settings));
export const listFiles = (settings: Settings): string => [{ ...SHADOW, mode: settings.shadowMode }, SOCKET, ...(settings.dockerClient ? [CLIENT] : [])].map(listing).join('\n');
