/**
 * A workflow as the learner builds it: blocks, and one wire per exit. Where a block
 * stands on the board is kept apart, because moving a block changes nothing about the run.
 */

export type Kind = 'question' | 'order' | 'dispute';
export const KINDS: readonly Kind[] = ['question', 'order', 'dispute'];

export type Size = 'small' | 'large';
export type SplitMode = 'copies' | 'sections';
export type BlockType = 'start' | 'end' | 'model' | 'router' | 'lookup' | 'split' | 'join' | 'check' | 'judge' | 'human';

export interface Block {
  id: string;
  type: BlockType;
  /** Model calls only. */
  size?: Size;
  /** Splits only: the whole task three times, or a third of the work each. */
  mode?: SplitMode;
}

export interface Flow {
  blocks: readonly Block[];
  /** `block.port` to the id of the block it leads to. */
  wires: Readonly<Record<string, string>>;
}

export interface Place {
  x: number;
  y: number;
}
export type Places = Readonly<Record<string, Place>>;

export const PORTS: Readonly<Record<BlockType, readonly string[]>> = {
  start: ['out'],
  end: [],
  model: ['out'],
  router: ['question', 'order', 'dispute'],
  lookup: ['out'],
  split: ['a', 'b', 'c'],
  join: ['out'],
  check: ['pass', 'fail'],
  judge: ['pass', 'fail'],
  human: ['out'],
};

export const START = 'start';
export const END = 'end';
export const MAX_BLOCKS = 18;

export const wireKey = (block: string, port: string) => `${block}.${port}`;

export const EMPTY: Flow = { blocks: [{ id: START, type: 'start' }, { id: END, type: 'end' }], wires: {} };

export function blockOf(flow: Flow, id: string): Block | undefined {
  return flow.blocks.find((block) => block.id === id);
}

/** Every way out of a block that has a wire. */
export function exitsOf(flow: Flow, block: Block): { port: string; to: string }[] {
  return PORTS[block.type].flatMap((port) => {
    const to = flow.wires[wireKey(block.id, port)];
    return to ? [{ port, to }] : [];
  });
}

/** `model-3`: the smallest free number, so that ids stay short and never repeat. */
function freeId(flow: Flow, type: BlockType): string {
  for (let n = 1; ; n++) if (!blockOf(flow, `${type}-${n}`)) return `${type}-${n}`;
}

export function newBlock(flow: Flow, type: BlockType): Block {
  return { id: freeId(flow, type), type, ...(type === 'model' ? { size: 'small' as const } : {}), ...(type === 'split' ? { mode: 'copies' as const } : {}) };
}

export function connect(flow: Flow, from: string, port: string, to: string | null): Flow {
  const block = blockOf(flow, from);
  if (!block || !PORTS[block.type].includes(port)) return flow;
  const key = wireKey(from, port);
  if (to === null) {
    if (!(key in flow.wires)) return flow;
    return { ...flow, wires: Object.fromEntries(Object.entries(flow.wires).filter(([name]) => name !== key)) };
  }
  if (to === START || to === from || !blockOf(flow, to) || flow.wires[key] === to) return flow;
  return { ...flow, wires: { ...flow.wires, [key]: to } };
}

export function removeBlock(flow: Flow, id: string): Flow {
  if (id === START || id === END) return flow;
  return {
    blocks: flow.blocks.filter((block) => block.id !== id),
    wires: Object.fromEntries(Object.entries(flow.wires).filter(([key, to]) => to !== id && !key.startsWith(`${id}.`))),
  };
}

export function changeBlock(flow: Flow, id: string, patch: Pick<Block, 'size'> | Pick<Block, 'mode'>): Flow {
  return { ...flow, blocks: flow.blocks.map((block) => (block.id === id ? { ...block, ...patch } : block)) };
}

export type Problem = { code: 'open-exit'; block: string; port: string } | { code: 'no-way-out'; block: string } | { code: 'not-started' } | { code: 'one-branch'; block: string };

/** Blocks a task can reach from the start. */
export function reachable(flow: Flow): Set<string> {
  const seen = new Set<string>([START]);
  const queue = [START];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    const block = blockOf(flow, id);
    for (const { to } of block ? exitsOf(flow, block) : []) {
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return seen;
}

/** What keeps the workflow from running. Blocks that no task can reach do no harm and are left alone. */
export function problems(flow: Flow): Problem[] {
  if (!flow.wires[wireKey(START, 'out')]) return [{ code: 'not-started' }];
  const inUse = reachable(flow);
  const found: Problem[] = [];
  for (const block of flow.blocks) {
    if (!inUse.has(block.id) || block.type === 'end') continue;
    const wired = exitsOf(flow, block);
    if (block.type === 'split') {
      // Two copies are enough for a split, so the third exit may stay open.
      if (wired.length < 2) found.push({ code: 'one-branch', block: block.id });
    } else {
      for (const port of PORTS[block.type]) if (!wired.some((exit) => exit.port === port)) found.push({ code: 'open-exit', block: block.id, port });
    }
  }
  if (found.length > 0) return found;
  const leads = new Set<string>([END]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const block of flow.blocks) {
      if (!leads.has(block.id) && exitsOf(flow, block).some((exit) => leads.has(exit.to))) {
        leads.add(block.id);
        grew = true;
      }
    }
  }
  return flow.blocks.filter((block) => inUse.has(block.id) && !leads.has(block.id)).map((block) => ({ code: 'no-way-out', block: block.id }));
}
