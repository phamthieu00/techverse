import { percentile } from '../math';
import type { Call, Sim } from './engine';
import { KINDS, type KindId } from './world';

/** What a night looks like in numbers. The looping script pays its share of the bill, but nobody waits for its answers. */
export interface Score {
  /** Requests of the three ordinary clients. */
  asked: number;
  answered: number;
  answeredShare: number;
  /** 95% of short questions had their first token within this many seconds. */
  firstChat: number;
  cost: number;
  costLoop: number;
  /** Expected share of right answers among those given. */
  right: Record<KindId, number>;
  cached: number;
  cachedShare: number;
  wrongHits: number;
  /** Wrong hits per answered short question. */
  wrongShare: number;
  limited: number;
  attemptsPerCall: number;
}

const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

/** Counts what has been decided since `from`. Requests that are still running are left out. */
export function scoreOf(sim: Sim, from = 0): Score {
  const all = sim.calls.filter((call) => call.outcome !== undefined && call.at >= from);
  const calls = all.filter((call) => call.client !== 'sync');
  const answers = calls.filter((call) => call.outcome === 'answered' || call.outcome === 'cached');
  const chats = answers.filter((call) => call.kind === 'chat');
  const sum = (list: Call[], pick: (call: Call) => number) => list.reduce((total, call) => total + pick(call), 0);
  const mean = (kind: KindId) => {
    const list = answers.filter((call) => call.kind === kind);
    return share(sum(list, (call) => call.right), list.length);
  };
  const cached = chats.filter((call) => call.outcome === 'cached').length;
  const wrongHits = sim.wrongHits.filter((hit) => hit.at >= from).length;
  const reached = calls.filter((call) => call.legs.length > 0);
  return {
    asked: calls.length,
    answered: answers.length,
    answeredShare: share(answers.length, calls.length),
    firstChat: percentile(chats.map((call) => call.first ?? 0), 0.95),
    cost: sum(all, (call) => call.cost),
    costLoop: sum(all.filter((call) => call.client === 'sync'), (call) => call.cost),
    right: Object.fromEntries(KINDS.map((kind) => [kind, mean(kind)])) as Record<KindId, number>,
    cached,
    cachedShare: share(cached, chats.length),
    wrongHits,
    wrongShare: share(wrongHits, chats.length),
    limited: calls.filter((call) => call.outcome === 'limited').length,
    attemptsPerCall: share(sum(reached, (call) => call.legs.length), reached.length),
  };
}
