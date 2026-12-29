import { basename } from '@techverse/practice-room';
import type { Machine, Signal } from './machine';
import { parseServe } from './serve-config';
import { VllmServer, type Launch } from './vllm';

/** Programs that stay: whoever starts one gets a handle, and hears when it ends. */
export interface Program {
  pid: number;
  signal(signal: Signal): void;
}

/** A program that gives up at once says why, and with which code. */
export type Start = Program | { error: string; code: number };
export type Launcher = (machine: Machine, argv: readonly string[], launch: Launch) => Start;

export const failed = (start: Start): start is { error: string; code: number } => 'error' in start;

export const SERVE_USAGE = 'usage: vllm serve [model_tag] [options]\n';

export const vllmLauncher: Launcher = (machine, argv, launch) => {
  if (argv[1] !== 'serve') return { error: `usage: vllm [-h] [-v] {chat,complete,serve,bench,collect-env,run-batch} ...\nvllm: error: only \`vllm serve\` stays as a service`, code: 2 };
  const parsed = parseServe(argv.slice(2), launch.env);
  if (!parsed.ok) return { error: `${SERVE_USAGE}vllm serve: error: ${parsed.error}`, code: 2 };
  const server = new VllmServer(machine, parsed.config, launch);
  return { pid: server.api.pid, signal: (signal) => server.signal(signal) };
};

/** All servers of this kind on the machine. */
export const serversOf = (machine: Machine): VllmServer[] => [...machine.daemons].filter((daemon) => daemon instanceof VllmServer);
export const readyServers = (machine: Machine): VllmServer[] => serversOf(machine).filter((server) => server.state === 'ready');

export function launch(machine: Machine, launchers: Readonly<Record<string, Launcher>>, argv: readonly string[], spec: Launch): Start | null {
  const launcher = launchers[basename(argv[0] ?? '')];
  return launcher ? launcher(machine, argv, spec) : null;
}
