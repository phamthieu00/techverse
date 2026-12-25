/**
 * A small Ansible: hosts with a file on disk and a process that read it once,
 * and a play that runs task by task over batches of hosts. Order, handlers
 * and stopping rules follow the documentation of ansible-core 2.22.
 *
 * Simplified: the linear strategy only, no facts and no roles, a restart
 * always succeeds (the process may still crash on a bad value), and a batch
 * takes three minutes, most of it draining and warming up.
 */

export const CORE_VERSION = '2.22';
export const SERVICE = 'orders-app';
export const CONF = '/etc/orders-app/app.conf';

export interface Host {
  name: string;
  /** Memory in GB: a large worker count only fits on some machines. */
  memory: number;
  /** The configuration on disk, as lines. */
  file: string[];
  /** The configuration the running process read when it started. */
  running: string[];
  up: boolean;
}

export type Outcome = 'ok' | 'changed' | 'failed';

export type Task =
  | { kind: 'template'; name: string; lines: string[]; notify?: boolean }
  | { kind: 'shell'; name: string; line: string; notify?: boolean }
  | { kind: 'flush' }
  | { kind: 'verify'; name: string }
  /** Fails on the hosts whose package mirror does not know the package. */
  | { kind: 'package'; name: string; missingOn: string[]; installed: Set<string> }
  | { kind: 'restart'; name: string };

export interface Play {
  tasks: Task[];
  /** Hosts per batch; all of them if missing. */
  serial?: number;
  /** Percent of a batch. The play stops when it is exceeded, not when it is reached. */
  maxFail?: number;
  forceHandlers?: boolean;
}

export interface Result {
  title: string;
  handler: boolean;
  hosts: { host: string; outcome: Outcome; message?: string }[];
}

export interface PlayRun {
  results: Result[];
  recap: { host: string; ok: number; changed: number; failed: number }[];
  /** Hosts that were never reached because the play stopped. */
  untouched: string[];
  batches: number;
  minutes: number;
  /** Fewest servers able to answer at any moment. */
  lowest: number;
}

export const BATCH_MINUTES = 3;
export const HANDLER = 'Restart orders-app';

const same = (a: string[], b: string[]) => a.join('\n') === b.join('\n');
/** The value that counts is the last one in the file. */
export function setting(lines: string[], key: string): string | undefined {
  return lines.filter((line) => line.startsWith(`${key} = `)).at(-1)?.slice(key.length + 3);
}
/** A worker needs half a gigabyte. */
export const fits = (host: Host, lines: string[]) => Number(setting(lines, 'workers') ?? 4) / 2 <= host.memory;
export const stale = (host: Host) => !same(host.file, host.running);

export const OLD = ['db_host = db1.shop.example', 'workers = 4'];
export function webServers(count = 12): Host[] {
  return Array.from({ length: count }, (_, index) => ({ name: `web${index + 1}`, memory: index % 3 === 0 ? 16 : 4, file: [...OLD], running: [...OLD], up: true }));
}

export function runPlay(hosts: Host[], play: Play): PlayRun {
  const size = Math.max(1, play.serial ?? hosts.length);
  const results: Result[] = [];
  const recap = new Map(hosts.map((host) => [host.name, { host: host.name, ok: 0, changed: 0, failed: 0 }]));
  const serving = () => hosts.filter((host) => host.up).length;
  let lowest = serving();
  let batches = 0;
  let reached = 0;

  for (let from = 0; from < hosts.length; from += size) {
    const batch = hosts.slice(from, from + size);
    batches += 1;
    reached += batch.length;
    const failed = new Set<Host>();
    const notified = new Set<Host>();
    const record = (title: string, handler: boolean, list: Host[], act: (host: Host) => { outcome: Outcome; message?: string }) => {
      if (list.length === 0) return;
      const row: Result = { title, handler, hosts: [] };
      for (const host of list) {
        const result = act(host);
        const count = recap.get(host.name);
        if (count) {
          if (result.outcome === 'failed') count.failed += 1;
          else count.ok += 1;
          if (result.outcome === 'changed') count.changed += 1;
        }
        if (result.outcome === 'failed') failed.add(host);
        row.hosts.push({ host: host.name, ...result });
      }
      results.push(row);
    };
    const restart = (list: Host[]) => {
      // Handlers run like tasks: on all hosts of the batch at the same time.
      if (list.length > 0) lowest = Math.min(lowest, hosts.filter((host) => host.up && !list.includes(host)).length);
      return (host: Host): { outcome: Outcome } => {
        host.running = [...host.file];
        host.up = fits(host, host.running);
        return { outcome: 'changed' };
      };
    };
    const handlers = () => {
      const list = batch.filter((host) => notified.has(host) && (!failed.has(host) || play.forceHandlers === true));
      record(HANDLER, true, list, restart(list));
      for (const host of list) notified.delete(host);
      lowest = Math.min(lowest, serving());
    };

    let stopped = false;
    for (const task of play.tasks) {
      const list = batch.filter((host) => !failed.has(host));
      if (list.length === 0) break;
      if (task.kind === 'flush') handlers();
      else if (task.kind === 'restart') record(task.name, false, list, restart(list));
      else
        record(task.name, false, list, (host) => {
          if (task.kind === 'verify') return host.up ? { outcome: 'ok' } : { outcome: 'failed', message: 'Status code was -1 and not [200]: Request failed: <urlopen error [Errno 111] Connection refused>' };
          if (task.kind === 'package') {
            if (task.installed.has(host.name)) return { outcome: 'ok' };
            if (task.missingOn.includes(host.name)) return { outcome: 'failed', message: "No package matching 'log-shipper' is available" };
            task.installed.add(host.name);
            return { outcome: 'changed' };
          }
          if (task.kind === 'template' && same(host.file, task.lines)) return { outcome: 'ok' };
          host.file = task.kind === 'template' ? [...task.lines] : [...host.file, task.line];
          if (task.notify) notified.add(host);
          return { outcome: 'changed' };
        });
      lowest = Math.min(lowest, serving());
      // ansible-core 2.22 goes on in spite of the limit when handlers are forced.
      if (play.maxFail !== undefined && !play.forceHandlers && (failed.size / batch.length) * 100 > play.maxFail) {
        stopped = true;
        break;
      }
    }
    // Above the limit the play ends at once, without handlers. Otherwise they run now, once.
    if (!stopped) handlers();
    if (stopped || failed.size === batch.length) break;
  }
  return { results, recap: [...recap.values()], untouched: hosts.slice(reached).map((host) => host.name), batches, minutes: batches * BATCH_MINUTES, lowest };
}

// --- Output, in the layout of ansible-playbook -----------------------------------------------------

const banner = (text: string) => `${text} `.padEnd(70, '*');

export function recapLines(run: PlayRun): string[] {
  return [
    banner('PLAY RECAP'),
    ...run.recap.filter((row) => !run.untouched.includes(row.host)).map((row) => `${row.host.padEnd(6)}: ok=${row.ok}  changed=${row.changed}  unreachable=0  failed=${row.failed}  skipped=0  rescued=0  ignored=0`),
  ];
}

export function playLines(run: PlayRun): string[] {
  return [
    ...run.results.flatMap((result) => [
      banner(`${result.handler ? 'RUNNING HANDLER' : 'TASK'} [${result.title}]`),
      ...result.hosts.map((row) => (row.outcome === 'failed' ? `fatal: [${row.host}]: FAILED! => {"changed": false, "msg": "${row.message}"}` : `${row.outcome}: [${row.host}]`)),
      '',
    ]),
    ...recapLines(run),
  ];
}
