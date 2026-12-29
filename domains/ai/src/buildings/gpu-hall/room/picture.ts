import { basename } from '@techverse/practice-room';
import { totalBytes } from '../engine/hardware';
import { CUDA_CONTEXT } from '../engine/memory';
import { CARD_OVERHEAD, ollamaOf, OllamaServer, tagBytes } from '../engine/ollama';
import { serversOf } from '../engine/programs';
import type { GpuLab } from '../lab';

/** What the screen in the room shows, read from the state of the machine. */

export type PartKind = 'weights' | 'cache' | 'reserved' | 'runtime' | 'other';
export interface Part {
  kind: PartKind;
  bytes: number;
  /** Whose memory it is, for processes that are not a model server. */
  name?: string;
}

export interface CardPicture {
  total: number;
  used: number;
  parts: Part[];
  /** Share of the time with kernels, now and before, oldest first. */
  load: number;
  history: number[];
  watts: number;
  celsius: number;
}

export interface ServerPicture {
  name: string;
  state: 'starting' | 'ready' | 'stopping';
  running: number;
  waiting: number;
  /** Share of the KV cache that holds tokens. */
  cache: number;
  /** Share of the model that the CPU computes, in percent. */
  onHost: number;
}

const HISTORY = 30;

export function cardsOf(lab: GpuLab): CardPicture[] {
  const { machine } = lab;
  const known = new Map<number, Part[][]>();
  const put = (pid: number, card: number, parts: Part[]) => {
    const list = known.get(pid) ?? [];
    list[card] = parts;
    known.set(pid, list);
  };
  for (const server of serversOf(machine)) {
    const workers = [...machine.processes.values()].filter((entry) => entry.ppid === server.api.pid);
    workers.forEach((worker, rank) => {
      const card = server.launch.cards[rank];
      const { plan, engine } = server;
      const taken = worker.vram.get(card) ?? 0;
      if (!plan) {
        put(worker.pid, card, [{ kind: 'weights', bytes: Math.max(0, taken - CUDA_CONTEXT) }, { kind: 'runtime', bytes: Math.min(taken, CUDA_CONTEXT) }]);
        return;
      }
      const filled = engine ? (plan.cache * engine.used) / plan.tokens : 0;
      put(worker.pid, card, [
        { kind: 'weights', bytes: plan.weights + plan.lora },
        { kind: 'runtime', bytes: plan.context + plan.activations + plan.graphs },
        { kind: 'cache', bytes: filled },
        { kind: 'reserved', bytes: plan.cache - filled },
      ]);
    });
  }
  for (const { process, split, tag, engine } of ollamaOf(machine)?.runners.values() ?? []) {
    for (const { card, count, bytes } of split.layers) {
      const weights = (tagBytes(tag) * count) / split.total;
      const cache = bytes - CARD_OVERHEAD - weights;
      const filled = (cache * engine.used) / engine.limits.tokens;
      put(process.pid, card, [
        { kind: 'weights', bytes: weights },
        { kind: 'runtime', bytes: CARD_OVERHEAD },
        { kind: 'cache', bytes: filled },
        { kind: 'reserved', bytes: cache - filled },
      ]);
    }
  }
  return machine.cards.map((spec, card) => {
    const holders = [...machine.processes.values()].filter((entry) => (entry.vram.get(card) ?? 0) > 0);
    return {
      total: totalBytes(spec),
      used: machine.used(card),
      parts: holders.flatMap((entry): Part[] => known.get(entry.pid)?.[card] ?? [{ kind: 'other', bytes: entry.vram.get(card) ?? 0, name: entry.command.includes('reranker') ? 'reranker' : `${entry.user}: ${basename(entry.title)}` }]),
      load: machine.load(card),
      history: machine.samples.slice(-HISTORY).map((sample) => sample.load[card]),
      watts: machine.watts(card),
      celsius: machine.celsius(card),
    };
  });
}

export function modelServersOf(lab: GpuLab): ServerPicture[] {
  const { machine } = lab;
  return [
    ...serversOf(machine).map(({ names, state, engine, plan }): ServerPicture => ({
      name: basename(names[0]),
      state: state === 'stopped' ? 'stopping' : state,
      running: engine?.running.length ?? 0,
      waiting: engine?.waiting.length ?? 0,
      cache: engine && plan ? engine.used / plan.tokens : 0,
      onHost: 0,
    })),
    ...[...(ollamaOf(machine)?.runners.values() ?? [])].map((runner): ServerPicture => ({
      name: runner.tag.name,
      state: machine.now < runner.readyAt ? 'starting' : 'ready',
      running: runner.engine.running.length,
      waiting: runner.engine.waiting.length,
      cache: runner.engine.used / runner.engine.limits.tokens,
      onHost: OllamaServer.hostShare(runner),
    })),
  ];
}
