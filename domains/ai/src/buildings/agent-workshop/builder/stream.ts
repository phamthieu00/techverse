import { random } from '../../../bench';
import { blockOf, exitsOf, KINDS, problems, START, wireKey, type Block, type Flow, type Kind, type Size, type SplitMode } from './flow';

/**
 * Sends the same 300 support requests, about twenty minutes of them, through a workflow. The chances, prices and
 * times below are invented, but plausible, and they are all there is: every number on the
 * bench follows from them and from the way the learner has wired the blocks.
 */

const MIX: Readonly<Record<Kind, number>> = { question: 0.5, order: 0.3, dispute: 0.2 };
export const TASKS = 300;

/** Chance that one call writes the right answer. An order question needs the order to be looked up first. */
export const SKILL: Readonly<Record<Size, Readonly<Record<Kind, number>>>> = {
  small: { question: 0.95, order: 0.92, dispute: 0.5 },
  large: { question: 0.98, order: 0.97, dispute: 0.8 },
};
export const BLIND = 0.1;
/** Half of the mistakes are not bad luck: this model gets this task wrong every time, and in the same way. */
const STUBBORN = 0.5;
/** Share of wrong answers that plain code can recognise: a wrong amount, a missing field, an unknown order number. */
const VISIBLE: Readonly<Record<Kind, number>> = { question: 0.4, order: 0.6, dispute: 0.3 };
export const ROUTER_RIGHT = 0.95;
export const JUDGE = { visible: 0.95, hidden: 0.75, falseAlarm: 0.08 } as const;
/** A person repairs a wrong draft nearly always. */
export const HUMAN_RIGHT = 0.98;
export const PEOPLE = 2;
export const REVIEW_S = 40;
export const WRITE_S = 150;
/** After this many rejections a gate lets the last draft go. */
export const PATIENCE = 3;

/** Dollars per million tokens, and what a second gives. */
const MODELS = {
  small: { input: 0.3, output: 1.5, first: 0.4, perSecond: 150 },
  large: { input: 3, output: 15, first: 0.8, perSecond: 60 },
} as const;
const TOKENS = { prompt: 1_200, facts: 1_500, feedback: 400, answer: 350, routerIn: 400, routerOut: 10, judgeOut: 80 } as const;
const LOOKUP_S = 0.6;
const CHECK_S = 0.05;
const HANDOVER_S = 0.2;
const EVERY_S = 4;
/** No task may wander for ever. */
const MAX_VISITS = 40;

export interface Work {
  id: number;
  kind: Kind;
  at: number;
}

/** `right`, the mistake this task provokes every time, or a slip of one single call. */
interface Draft {
  answer: string;
  visible: boolean;
  by: string;
}

interface Group {
  key: string;
  size: number;
  mode: SplitMode;
  parent: Token;
}

interface Token {
  task: Work;
  /** Empty for the task itself, `a`, `b`, `ab`… for its copies. */
  copy: string;
  share: number;
  facts: boolean;
  draft: Draft | null;
  sentBack: boolean;
  rejections: Readonly<Record<string, number>>;
  group: Group | null;
  visits: number;
}

/** One stay of one task at one block, for the picture. */
export interface Visit {
  task: number;
  copy: string;
  kind: Kind;
  from: string;
  port: string;
  block: string;
  start: number;
  end: number;
  /** What the task carries when it arrives. */
  carries: Carried;
}

export type Carried = 'none' | 'right' | 'wrong';

export interface Result {
  id: number;
  kind: Kind;
  at: number;
  /** `lost`: no answer ever came out. */
  end: 'right' | 'wrong' | 'lost';
  doneAt: number;
  latency: number;
  dollars: number;
  personS: number;
  /** For a wrong answer: the block that wrote it, and the gates that let it pass. */
  by?: string;
  missedBy?: readonly string[];
}

export interface Tally {
  /** Wrong drafts this block wrote. */
  made: number;
  /** Wrong drafts it stopped, wrong drafts it let through, right drafts it sent back. */
  caught: number;
  missed: number;
  falseAlarms: number;
  visits: number;
}

export interface StreamRun {
  results: readonly Result[];
  visits: readonly Visit[];
  tallies: Readonly<Record<string, Tally>>;
  endsAt: number;
}

/** A number between 0 and 1 that belongs to one task and one purpose, whatever else the workflow does. */
function draw(task: number, purpose: string, n = 0): number {
  let hash = 2_166_136_261;
  for (const char of `${purpose}#${task}#${n}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16_777_619);
  return random(hash).next();
}

export const WORKLOAD: readonly Work[] = (() => {
  const source = random(20_26);
  const kinds = source.shuffle(KINDS.flatMap((kind) => Array.from({ length: Math.round(MIX[kind] * TASKS) }, () => kind)));
  let at = 0;
  return kinds.map((kind, id) => {
    at += -Math.log(1 - source.next()) * EVERY_S;
    return { id, kind, at };
  });
})();

export const callSeconds = (size: Size, output: number) => MODELS[size].first + output / MODELS[size].perSecond;
export const callDollars = (size: Size, input: number, output: number) => (input * MODELS[size].input + output * MODELS[size].output) / 1e6;

/** The chance of a slip in a single call, once the stubborn mistakes are set aside. */
export function slipChance(skill: number): number {
  const stubborn = STUBBORN * (1 - skill);
  return ((1 - skill) * (1 - STUBBORN)) / (1 - stubborn);
}

interface Arrival {
  time: number;
  order: number;
  token: Token;
  from: string;
  port: string;
  block: string;
}

/** A small binary heap: the next arrival first, and in order of sending when two come together. */
class Agenda {
  private readonly heap: Arrival[] = [];
  private sent = 0;

  add(entry: Omit<Arrival, 'order'>): void {
    this.heap.push({ ...entry, order: this.sent++ });
    for (let i = this.heap.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (!this.before(i, up)) break;
      this.swap(i, up);
      i = up;
    }
  }

  next(): Arrival | undefined {
    const first = this.heap[0];
    const last = this.heap.pop();
    if (first === undefined || last === undefined || this.heap.length === 0) return first;
    this.heap[0] = last;
    for (let i = 0; ; ) {
      const left = 2 * i + 1;
      const child = left + 1 < this.heap.length && this.before(left + 1, left) ? left + 1 : left;
      if (child >= this.heap.length || !this.before(child, i)) break;
      this.swap(i, child);
      i = child;
    }
    return first;
  }

  private before(a: number, b: number): boolean {
    const [x, y] = [this.heap[a], this.heap[b]];
    return x.time < y.time || (x.time === y.time && x.order < y.order);
  }

  private swap(a: number, b: number): void {
    [this.heap[a], this.heap[b]] = [this.heap[b], this.heap[a]];
  }
}

const wrong = (draft: Draft | null) => draft?.answer !== 'right';
const carried = (draft: Draft | null): Carried => (draft ? (wrong(draft) ? 'wrong' : 'right') : 'none');

function simulate(flow: Flow): StreamRun {
  const agenda = new Agenda();
  const visits: Visit[] = [];
  const results = new Map<number, Result>();
  const spent = WORKLOAD.map(() => ({ dollars: 0, personS: 0 }));
  const missed = WORKLOAD.map((): string[] => []);
  const calls = new Map<string, number>();
  const waiting = new Map<string, Token[]>();
  const free = Array.from({ length: PEOPLE }, () => 0);
  const tallies: Record<string, Tally> = Object.fromEntries(flow.blocks.map((block) => [block.id, { made: 0, caught: 0, missed: 0, falseAlarms: 0, visits: 0 }]));
  let endsAt = 0;

  /** How often this has been drawn for the same task, so that a second try gets a new number. */
  const again = (key: string) => {
    const n = calls.get(key) ?? 0;
    calls.set(key, n + 1);
    return n;
  };

  const write = (token: Token, block: Block, size: Size): Draft => {
    const { kind, id } = token.task;
    const whole = kind === 'order' && !token.facts ? BLIND : SKILL[size][kind];
    const skill = whole ** token.share;
    const part = token.share < 1 ? token.copy : '';
    const lane = `${size}${token.copy}`;
    const n = again(`${id}/${lane}`);
    if (draw(id, `stubborn${part}`) < STUBBORN * (1 - skill)) return { answer: `same${part}`, visible: draw(id, `visible${part}`) < VISIBLE[kind], by: block.id };
    const slip = slipChance(skill) * (token.sentBack ? 0.5 : 1);
    if (draw(id, `slip-${lane}`, n) < slip) return { answer: `${lane}-${n}`, visible: draw(id, `seen-${lane}`, n) < VISIBLE[kind], by: block.id };
    return { answer: 'right', visible: false, by: block.id };
  };

  const catches = (token: Token, block: Block): boolean => {
    if (block.type === 'check') return !token.draft || (wrong(token.draft) && token.draft.visible);
    const luck = draw(token.task.id, `judge${token.copy}`, again(`${token.task.id}/${block.id}${token.copy}`));
    if (!token.draft) return true;
    if (!wrong(token.draft)) return luck < JUDGE.falseAlarm;
    return luck < (token.draft.visible ? JUDGE.visible : JUDGE.hidden);
  };

  const join = (parts: readonly Token[], group: Group, block: Block): Token => {
    const drafts = parts.flatMap((part) => (part.draft ? [part.draft] : []));
    let draft: Draft | null = drafts[0] ?? null;
    if (group.mode === 'sections') {
      const bad = parts.find((part) => wrong(part.draft));
      const visible = parts.some((part) => wrong(part.draft) && (part.draft?.visible ?? true));
      draft = bad ? { answer: `part-${bad.copy}`, visible, by: bad.draft?.by ?? block.id } : { answer: 'right', visible: false, by: drafts[0]?.by ?? block.id };
    } else {
      draft = drafts.find((one) => drafts.filter((other) => other.answer === one.answer).length * 2 > parts.length) ?? draft;
    }
    return { ...group.parent, draft, facts: parts.some((part) => part.facts), sentBack: false, visits: Math.max(...parts.map((part) => part.visits)) };
  };

  for (const task of WORKLOAD) {
    agenda.add({ time: task.at, from: START, port: 'out', block: flow.wires[wireKey(START, 'out')], token: { task, copy: '', share: 1, facts: false, draft: null, sentBack: false, rejections: {}, group: null, visits: 0 } });
  }

  for (let entry = agenda.next(); entry; entry = agenda.next()) {
    const { time, from, port } = entry;
    const token: Token = { ...entry.token, visits: entry.token.visits + 1 };
    const { task } = token;
    const block = blockOf(flow, entry.block);
    // The first copy at the exit is the answer; whatever arrives later is thrown away.
    if (!block || results.has(task.id) || token.visits > MAX_VISITS) continue;
    const spend = spent[task.id];
    const tally = tallies[block.id];
    tally.visits += 1;
    const input = TOKENS.prompt + (token.facts ? TOKENS.facts : 0);
    let after = token;
    let seconds = 0;
    let out = 'out';

    if (block.type === 'end') {
      const bad = wrong(token.draft);
      results.set(task.id, { id: task.id, kind: task.kind, at: task.at, end: bad ? 'wrong' : 'right', doneAt: time, latency: time - task.at, dollars: 0, personS: 0, ...(bad ? { by: token.draft?.by, missedBy: missed[task.id] } : {}) });
    } else if (block.type === 'model') {
      const size = block.size ?? 'small';
      const output = TOKENS.answer * token.share;
      seconds = callSeconds(size, output);
      spend.dollars += callDollars(size, input + (token.sentBack ? TOKENS.feedback : 0), output);
      after = { ...token, draft: write(token, block, size), sentBack: false };
      if (wrong(after.draft)) tally.made += 1;
    } else if (block.type === 'router') {
      seconds = callSeconds('small', TOKENS.routerOut);
      spend.dollars += callDollars('small', TOKENS.routerIn, TOKENS.routerOut);
      const others = KINDS.filter((kind) => kind !== task.kind);
      const luck = draw(task.id, 'router');
      out = luck < ROUTER_RIGHT ? task.kind : others[Math.floor(draw(task.id, 'astray') * others.length)];
      if (out !== task.kind) tally.made += 1;
    } else if (block.type === 'lookup') {
      seconds = LOOKUP_S;
      after = { ...token, facts: true };
    } else if (block.type === 'check' || block.type === 'judge') {
      seconds = block.type === 'check' ? CHECK_S : callSeconds('large', TOKENS.judgeOut);
      if (block.type === 'judge') spend.dollars += callDollars('large', input + TOKENS.answer, TOKENS.judgeOut);
      const before = token.rejections[block.id] ?? 0;
      const caught = catches(token, block);
      const bad = wrong(token.draft);
      const stop = caught && before < PATIENCE;
      out = stop ? 'fail' : 'pass';
      if (bad) tally[stop ? 'caught' : 'missed'] += 1;
      else if (stop) tally.falseAlarms += 1;
      if (bad && !stop) missed[task.id].push(block.id);
      after = stop ? { ...token, sentBack: true, rejections: { ...token.rejections, [block.id]: before + 1 } } : token;
    } else if (block.type === 'human') {
      const work = token.draft ? REVIEW_S : WRITE_S;
      const desk = free.indexOf(Math.min(...free));
      const start = Math.max(time, free[desk]);
      free[desk] = start + work;
      seconds = start + work - time;
      spend.personS += work;
      const repaired = !wrong(token.draft) || draw(task.id, 'human') < HUMAN_RIGHT;
      if (wrong(token.draft)) tally[repaired ? 'caught' : 'missed'] += 1;
      after = { ...token, draft: repaired ? { answer: 'right', visible: false, by: block.id } : (token.draft ?? { answer: 'human', visible: false, by: block.id }) };
    } else if (block.type === 'join' && token.group) {
      const { key, size } = token.group;
      const parts = [...(waiting.get(key) ?? []), token];
      waiting.set(key, parts);
      visits.push({ task: task.id, copy: token.copy, kind: task.kind, from, port, block: block.id, start: time, end: time + HANDOVER_S, carries: carried(token.draft) });
      if (parts.length < size) continue;
      after = join(parts, token.group, block);
    }

    const end = time + seconds;
    endsAt = Math.max(endsAt, end);
    // The parts that wait at a join have been noted above, one by one.
    if (block.type !== 'join' || !token.group) visits.push({ task: task.id, copy: token.copy, kind: task.kind, from, port, block: block.id, start: time, end, carries: carried(token.draft) });
    if (block.type === 'end') continue;

    if (block.type === 'split') {
      const exits = exitsOf(flow, block);
      const mode = block.mode ?? 'copies';
      const group: Group = { key: `${task.id}/${block.id}${token.copy}/${again(`${task.id}/${block.id}${token.copy}`)}`, size: exits.length, mode, parent: after };
      for (const exit of exits) {
        agenda.add({ time: end + HANDOVER_S, from: block.id, port: exit.port, block: exit.to, token: { ...after, copy: `${token.copy}${exit.port}`, share: mode === 'sections' ? token.share / exits.length : token.share, group } });
      }
      continue;
    }
    agenda.add({ time: end + HANDOVER_S, from: block.id, port: out, block: flow.wires[wireKey(block.id, out)], token: after });
  }

  return {
    visits,
    tallies,
    endsAt,
    results: WORKLOAD.map((task) => {
      const base = results.get(task.id) ?? { id: task.id, kind: task.kind, at: task.at, end: 'lost' as const, doneAt: endsAt, latency: Infinity, dollars: 0, personS: 0 };
      return { ...base, ...spent[task.id] };
    }),
  };
}

const known = new WeakMap<Flow, StreamRun | null>();

/** The run of a workflow, or `null` while it cannot run. The same workflow is only worked out once. */
export function runStream(flow: Flow): StreamRun | null {
  let run = known.get(flow);
  if (run === undefined) {
    run = problems(flow).length > 0 ? null : simulate(flow);
    known.set(flow, run);
  }
  return run;
}

export interface Summary {
  done: number;
  right: number;
  wrong: number;
  lost: number;
  /** Shares of everything that has come in. */
  rightShare: number;
  byKind: Readonly<Record<Kind, { all: number; right: number }>>;
  dollarsPer1000: number;
  medianS: number;
  p95S: number;
  personMinutes: number;
}

export function percentile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

/** What stands on the counters at one moment, or at the end. */
export function summarize(run: StreamRun, until = Infinity): Summary {
  const done = run.results.filter((result) => result.doneAt <= until);
  const right = done.filter((result) => result.end === 'right');
  const times = done.map((result) => result.latency);
  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
  return {
    done: done.length,
    right: right.length,
    wrong: done.filter((result) => result.end === 'wrong').length,
    lost: done.filter((result) => result.end === 'lost').length,
    rightShare: done.length > 0 ? right.length / done.length : 0,
    byKind: Object.fromEntries(KINDS.map((kind) => [kind, { all: done.filter((result) => result.kind === kind).length, right: right.filter((result) => result.kind === kind).length }])) as Summary['byKind'],
    dollarsPer1000: done.length > 0 ? (sum(done.map((result) => result.dollars)) / done.length) * 1000 : 0,
    medianS: percentile(times, 0.5),
    p95S: percentile(times, 0.95),
    personMinutes: sum(done.map((result) => result.personS)) / 60,
  };
}
