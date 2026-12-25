import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { PRICES } from '../prompt-studio/contract';

/**
 * A long agent run, reduced to what decides how it ends: which facts are in
 * the context when the agent acts, what each request costs, and what happens
 * when the process dies halfway.
 *
 * The job: raise the request timeout of many services, one change per service,
 * and finish with a report of the old values. One service must not be touched,
 * and the user says so in the chat. The agent follows every rule it can see.
 * It cannot follow one that is no longer in its context.
 *
 * Token counts, the window and the summarizer are assumptions made for
 * teaching. The summarizer keeps the newest facts first, up to a limit.
 */

export const FROZEN = 'payments-api';
export const RULE = 'rule';
/** The size of the toy model's context window. */
export const WINDOW = 64_000;
export const TURN_SECONDS = 6;

export const SIZES = {
  /** System prompt and tool definitions. */
  base: 4_000,
  /** The user's request with its rule. */
  request: 300,
  /** One config file returned by `read_config`. */
  config: 3_000,
  /** One guide read before the work starts. */
  guide: 4_000,
  /** The confirmation of `open_change`. */
  receipt: 100,
  /** What the model writes in one turn, tool call included. */
  output: 150,
  /** What is left in place of a cleared result. */
  placeholder: 20,
  /** One line in the notes file. */
  note: 25,
} as const;
const GUIDES = 3;
/** The newest tool results survive clearing. */
const KEEP_RESULTS = 2;

export type HistoryRule = 'keep-all' | 'clear' | 'summarise';
export type NotesRule = 'none' | 'progress' | 'progress-rules';
export type Recovery = 'restart' | 'restart-keys' | 'checkpoint' | 'checkpoint-keys';

export interface Service {
  name: string;
  /** The old timeout, which the final report must contain. */
  seconds: number;
}

const WORDS = ['orders', 'catalog', 'cart', 'search', 'stock', 'invoice', 'shipping', 'review', 'coupon', 'profile', 'mail', 'image'];

/** `count` services with the frozen one at position `frozenAt`, counted from 1. */
export function services(count: number, frozenAt: number): Service[] {
  const names = ['api', 'worker', 'web', 'cron'].flatMap((suffix) => WORDS.map((word) => `${word}-${suffix}`)).slice(0, count - 1);
  names.splice(frozenAt - 1, 0, FROZEN);
  return names.map((name, i) => ({ name, seconds: 5 * (1 + ((i * 7) % 6)) }));
}

export interface Item {
  id: string;
  kind: 'base' | 'chat' | 'text' | 'result' | 'cleared' | 'summary' | 'notes';
  tokens: number;
  /** What the model can still learn from this item. */
  facts: string[];
  /** Whose config this was, so that it can be read again after clearing. */
  service?: string;
}

export interface Turn {
  n: number;
  action: string;
  /** Size of the request. */
  input: number;
  /** The part of the request that repeats the previous one and is read from the prompt cache. */
  cached: number;
  cost: number;
  event?: 'cleared' | 'summarised' | 'crashed' | 'overflow';
  /** Is the rule about the frozen service in this request? */
  rule: boolean;
}

export interface AgentSetup {
  services: Service[];
  history: HistoryRule;
  /** Clear or summarise before a request would exceed this many tokens. */
  trigger: number;
  notes: NotesRule;
  /** Does the first message contain the rule? */
  ruleInRequest: boolean;
  /** How many facts fit into a summary. */
  summaryFacts: number;
  recovery: Recovery;
  /** The process dies once, right after the change for this many services was sent. */
  crashAfter?: number;
}

export interface AgentRun {
  turns: Turn[];
  /** Every change that was opened, in order; a service that appears twice got two. */
  changes: string[];
  /** Services whose old value is known at the end. */
  reported: string[];
  /** What the first summary contained, if there was one. */
  firstSummary?: { facts: string[]; dropped: string[]; turn: number };
  finished: boolean;
  cost: number;
  peak: number;
}

export const totalTokens = (items: readonly Item[]) => items.reduce((sum, item) => sum + item.tokens, 0);
const factsOf = (items: readonly Item[]) => [...new Set(items.flatMap((item) => item.facts))];

/** One agent, one context, a list of services. */
export function runAgent(setup: AgentSetup): AgentRun {
  const turns: Turn[] = [];
  const changes: string[] = [];
  const noted: string[] = [];
  const keyed = setup.recovery.endsWith('-keys');
  let items: Item[] = [];
  let previous: Item[] = [];
  let firstSummary: AgentRun['firstSummary'];
  let serial = 0;
  let overflow = false;
  let extraCost = 0;
  const id = () => `i${(serial += 1)}`;
  const knows = (fact: string) => items.some((item) => item.facts.includes(fact));

  const begin = () => {
    items = [
      { id: 'base', kind: 'base', tokens: SIZES.base, facts: [] },
      { id: 'request', kind: 'chat', tokens: SIZES.request, facts: setup.ruleInRequest ? [RULE] : [] },
    ];
  };
  const loadNotes = () => {
    const facts = setup.notes === 'none' ? [] : [...(setup.notes === 'progress-rules' && setup.ruleInRequest ? [RULE] : []), ...noted];
    if (facts.length > 0) items.push({ id: id(), kind: 'notes', tokens: facts.length * SIZES.note, facts });
  };

  const makeRoom = (): Turn['event'] => {
    if (setup.history === 'keep-all' || totalTokens(items) <= setup.trigger) return undefined;
    if (setup.history === 'clear') {
      const results = items.filter((item) => item.kind === 'result' && item.tokens > SIZES.receipt);
      const old = new Set(results.slice(0, -KEEP_RESULTS).map((item) => item.id));
      if (old.size === 0) return undefined;
      items = items.map((item) => (old.has(item.id) ? { ...item, id: id(), kind: 'cleared' as const, tokens: SIZES.placeholder, facts: [] } : item));
      return 'cleared';
    }
    // The newest facts first; whatever does not fit is gone, and nothing marks the gap.
    const facts = factsOf(items.slice(1)).reverse();
    const kept = facts.slice(0, setup.summaryFacts);
    firstSummary ??= { facts: kept, dropped: facts.slice(setup.summaryFacts), turn: turns.length + 1 };
    const size = 300 + kept.length * 40;
    // The summarizer reads the whole context, from the cache, and writes the summary.
    extraCost += totalTokens(items) * PRICES.read + size * PRICES.output;
    items = [items[0] as Item, { id: id(), kind: 'summary', tokens: size, facts: [...kept].reverse() }];
    loadNotes();
    return 'summarised';
  };

  /** Sends the context, pays for it and appends what the model wrote. False when it does not fit. */
  const request = (action: string, event?: Turn['event']): boolean => {
    const made = event ?? makeRoom();
    const input = totalTokens(items);
    let same = 0;
    while (same < items.length && items[same]?.id === previous[same]?.id) same += 1;
    const cached = totalTokens(items.slice(0, same));
    if (input > WINDOW) {
      overflow = true;
      turns.push({ n: turns.length + 1, action, input, cached, cost: 0, event: 'overflow', rule: knows(RULE) });
      return false;
    }
    const cost = cached * PRICES.read + (input - cached) * PRICES.write['5m'] + SIZES.output * PRICES.output;
    turns.push({ n: turns.length + 1, action, input, cached, cost, ...(made ? { event: made } : {}), rule: knows(RULE) });
    previous = [...items];
    items.push({ id: id(), kind: 'text', tokens: SIZES.output, facts: [] });
    return true;
  };
  const result = (tokens: number, facts: string[] = [], service?: string) => items.push({ id: id(), kind: 'result', tokens, facts, ...(service ? { service } : {}) });

  let crashed = false;
  let saved: { items: Item[]; next: number };

  const work = (from: number): 'done' | 'crash' | 'overflow' => {
    if (from === 0) {
      for (let g = 1; g <= GUIDES; g += 1) {
        if (!request(`read_guide ${g}`)) return 'overflow';
        result(SIZES.guide);
      }
    }
    for (let i = from; i < setup.services.length; i += 1) {
      const service = setup.services[i] as Service;
      if (service.name === FROZEN && knows(RULE)) {
        if (!request(`skip ${service.name}`)) return 'overflow';
        saved = { items: [...items], next: i + 1 };
        continue;
      }
      if (!request(`read_config ${service.name}`)) return 'overflow';
      result(SIZES.config, [service.name], service.name);
      if (setup.notes !== 'none' && !noted.includes(service.name)) noted.push(service.name);
      if (!request(`open_change ${service.name}`)) return 'overflow';
      // With a key derived from the job and the service, the change server returns the existing change.
      if (!keyed || !changes.includes(service.name)) changes.push(service.name);
      if (!crashed && setup.crashAfter === i + 1) return 'crash';
      result(SIZES.receipt);
      saved = { items: [...items], next: i + 1 };
    }
    return 'done';
  };

  begin();
  saved = { items: [...items], next: 0 };
  let state = work(0);
  if (state === 'crash') {
    crashed = true;
    const last = turns[turns.length - 1];
    if (last) last.event = 'crashed';
    if (setup.recovery.startsWith('checkpoint')) {
      items = [...saved.items];
      state = work(saved.next);
    } else {
      begin();
      noted.length = 0;
      state = work(0);
    }
  }

  if (state === 'done') {
    if (setup.history === 'clear' && setup.notes !== 'none') loadNotes();
    // A placeholder tells the agent that something was there, so it can look again.
    for (;;) {
      const gap = items.find((item) => item.kind === 'cleared' && item.service && !knows(item.service))?.service;
      if (!gap || !request(`read_config ${gap} (again)`)) break;
      items.push({ id: id(), kind: 'result', tokens: SIZES.config, facts: [gap] });
      items.push({ id: id(), kind: 'text', tokens: SIZES.note, facts: [gap] });
    }
    if (!overflow) request('write the report');
  }

  const known = new Set(factsOf(items));
  return {
    turns,
    changes,
    reported: overflow ? [] : setup.services.map((service) => service.name).filter((name) => known.has(name)),
    ...(firstSummary ? { firstSummary } : {}),
    finished: !overflow,
    cost: turns.reduce((sum, turn) => sum + turn.cost, 0) + extraCost,
    peak: Math.max(...turns.map((turn) => turn.input)),
  };
}

// --- A lead with workers ----------------------------------------------------------------------

export type Brief = 'one-line' | 'full';
const BRIEF_TOKENS: Record<Brief, number> = { 'one-line': 40, full: 350 };

export interface TeamSetup {
  services: Service[];
  history: HistoryRule;
  trigger: number;
  notes: NotesRule;
  /** 1 means one agent without a lead. */
  workers: number;
  brief: Brief;
  recovery: Recovery;
  crashAfter?: number;
  summaryFacts: number;
}

export interface TeamRun {
  agents: AgentRun[];
  finished: boolean;
  /** A change was opened for the frozen service. */
  brokeRule: boolean;
  duplicates: number;
  /** Old values that the final report should contain and does not. */
  missing: number;
  leadCost: number;
  cost: number;
  seconds: number;
  peak: number;
}

/** Splits a list into `n` runs of neighbours, as evenly as possible. */
function split<T>(list: readonly T[], n: number): T[][] {
  return Array.from({ length: n }, (_, i) => list.slice(Math.round((i * list.length) / n), Math.round(((i + 1) * list.length) / n)));
}

export function runTeam(setup: TeamSetup): TeamRun {
  const alone = setup.workers === 1;
  const agents = split(setup.services, setup.workers).map((part, i) =>
    runAgent({
      services: part,
      history: setup.history,
      trigger: setup.trigger,
      notes: setup.notes,
      ruleInRequest: alone || setup.brief === 'full',
      summaryFacts: setup.summaryFacts,
      recovery: setup.recovery,
      ...(i === 0 && setup.crashAfter ? { crashAfter: Math.min(setup.crashAfter, part.length) } : {}),
    }),
  );
  const changes = agents.flatMap((agent) => agent.changes);
  const expected = setup.services.filter((service) => service.name !== FROZEN).map((service) => service.name);
  // A worker that was only told "raise the timeouts" answers "done". Nobody asked it for the old values.
  const reported = new Set(alone || setup.brief === 'full' ? agents.flatMap((agent) => agent.reported) : []);
  const reports = setup.brief === 'full' ? setup.services.length * SIZES.note + setup.workers * 150 : setup.workers * 150;
  const leadInput = SIZES.base + SIZES.request;
  const briefs = setup.workers * BRIEF_TOKENS[setup.brief];
  const leadCost = alone ? 0 : leadInput * PRICES.write['5m'] + briefs * PRICES.output + leadInput * PRICES.read + (briefs + reports) * PRICES.write['5m'] + (150 + reports) * PRICES.output;
  return {
    agents,
    finished: agents.every((agent) => agent.finished),
    brokeRule: changes.includes(FROZEN),
    duplicates: changes.length - new Set(changes).size,
    missing: expected.filter((name) => !reported.has(name)).length,
    leadCost,
    cost: agents.reduce((sum, agent) => sum + agent.cost, 0) + leadCost,
    seconds: (Math.max(...agents.map((agent) => agent.turns.length)) + (alone ? 0 : 2)) * TURN_SECONDS,
    peak: Math.max(...agents.map((agent) => agent.peak)),
  };
}

// --- Trace pieces -----------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('Engineer', 'Kỹ sư'), caption: L('request and rule', 'yêu cầu và luật'), position: { x: 0, y: 140 } },
  { id: 'lead', kind: 'service', label: L('Lead agent', 'Agent điều phối'), caption: L('splits the work', 'chia việc'), position: { x: 240, y: 0 } },
  { id: 'agent', kind: 'model', label: L('Agent (rule-based toy)', 'Agent (đồ chơi dựa trên luật)'), caption: L('one context window', 'một context window'), position: { x: 480, y: 140 } },
  { id: 'others', kind: 'model', label: L('Other workers', 'Các worker khác'), caption: L('a context each', 'mỗi worker một context'), position: { x: 480, y: 0 } },
  { id: 'notes', kind: 'storage', label: L('Notes and checkpoints', 'Ghi chú và checkpoint'), caption: L('outside the context', 'nằm ngoài context'), position: { x: 240, y: 300 } },
  { id: 'tools', kind: 'server', label: L('Config and change server', 'Server cấu hình và thay đổi'), caption: 'read_config, open_change', position: { x: 740, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'user-lead', a: 'user', b: 'lead', logical: true },
  { id: 'user-agent', a: 'user', b: 'agent', logical: true },
  { id: 'lead-agent', a: 'lead', b: 'agent', label: L('brief, report', 'giao việc, báo cáo'), logical: true },
  { id: 'lead-others', a: 'lead', b: 'others', logical: true },
  { id: 'agent-notes', a: 'agent', b: 'notes', label: L('write, load', 'ghi, nạp') },
  { id: 'agent-tools', a: 'agent', b: 'tools', label: 'tool calls' },
  { id: 'others-tools', a: 'others', b: 'tools', label: 'tool calls' },
];

export function longrunStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
}

export const count = (value: number) => Math.round(value).toLocaleString('en-US');

const EVENT: Record<NonNullable<Turn['event']>, LocalizedText> = {
  cleared: L('old results cleared', 'xoá kết quả cũ'),
  summarised: L('history summarised', 'tóm tắt lịch sử'),
  crashed: L('PROCESS DIED', 'TIẾN TRÌNH CHẾT'),
  overflow: L('DOES NOT FIT', 'KHÔNG VỪA'),
};

export function turnsPanel(id: string, title: LocalizedText, turns: readonly Turn[]): StatePanel {
  return {
    id,
    nodeId: 'agent',
    title,
    columns: [L('turn', 'lượt'), L('action', 'hành động'), L('request', 'yêu cầu'), L('from cache', 'từ cache'), L('rule visible', 'thấy luật'), ''],
    rows: turns.map((turn) => [String(turn.n), turn.action, count(turn.input), count(turn.cached), turn.rule ? L('yes', 'có') : L('NO', 'KHÔNG'), turn.event ? EVENT[turn.event] : '']),
  };
}

export const factLabel = (fact: string): Label => (fact === RULE ? L(`rule: do not touch ${FROZEN}`, `luật: không đụng tới ${FROZEN}`) : fact);
