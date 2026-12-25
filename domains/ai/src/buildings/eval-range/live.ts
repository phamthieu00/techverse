import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { seededRandom } from '../llm-core/model';
import { seedOf } from './model';
import { normalP } from './stats';

/**
 * Quality after release: an online experiment on the traffic of a support
 * assistant. The true effect of every candidate is written down, so each
 * decision can be marked right or wrong. What the experiment sees is that
 * effect plus the noise of a seeded random draw per day.
 */

// --- The candidates --------------------------------------------------------------------------

export type MetricId = 'solved' | 'judge' | 'thumbs';

export interface Candidate {
  id: string;
  label: LocalizedText;
  /** True change of each metric, as a share: 0.03 means three points. */
  effect: Record<MetricId, number>;
  /** 95th percentile of the time to a complete answer, in seconds. */
  p95: number;
  /** What a person who knows the truth would do. */
  ship: boolean;
}

export const BASE: Record<MetricId, number> = { solved: 0.72, judge: 0.84, thumbs: 0.45 };
export const BASE_P95 = 6;
/** The guardrail: a release may not push the 95th percentile above this. */
export const P95_LIMIT = 8;

export const CANDIDATES: Candidate[] = [
  { id: 'clear-steps', label: L('clear steps: numbered instructions', 'clear steps: hướng dẫn đánh số'), effect: { solved: 0.025, judge: 0.02, thumbs: 0.03 }, p95: 6.2, ship: true },
  { id: 'warm-tone', label: L('warm tone: longer, friendlier answers', 'warm tone: câu trả lời dài và thân thiện hơn'), effect: { solved: -0.03, judge: 0.05, thumbs: 0.07 }, p95: 6.9, ship: false },
  { id: 'deep-check', label: L('deep check: a second model call per answer', 'deep check: thêm một lần gọi mô hình cho mỗi câu trả lời'), effect: { solved: 0.03, judge: 0.03, thumbs: 0.01 }, p95: 13.5, ship: false },
  { id: 'new-greeting', label: L('new greeting: only the first line changes', 'new greeting: chỉ đổi dòng đầu tiên'), effect: { solved: 0, judge: 0, thumbs: 0 }, p95: 6, ship: false },
];

// --- The experiment --------------------------------------------------------------------------

export const PER_DAY = 6_000;
/** A problem counts as solved if the customer does not come back within this many days. */
export const WAIT_DAYS = 3;
/** Share of conversations that get a thumb at all. */
export const RATED = 0.03;

export interface Plan {
  unit: 'conversation' | 'user';
  /** Share of the traffic that sees the candidate; a control group of the same size is compared with it. */
  share: number;
  days: number;
  metric: MetricId;
  stopping: 'daily' | 'fixed';
  guardrail: 'none' | 'warn' | 'block';
}

export interface Reading {
  day: number;
  /** Conversations per group that already have a result. */
  n: number;
  difference: number;
  z: number;
  p: number;
}

export interface Experiment {
  candidate: Candidate;
  readings: Reading[];
  decision: Reading | undefined;
  breached: boolean;
  shipped: boolean;
  /** Conversations in the candidate group that would have been solved by the old version. */
  harmed: number;
}

/**
 * A standard normal number for one day of one candidate (Box and Muller). The
 * seed was chosen so that the candidate without any effect has a lucky start.
 */
function noise(candidate: number, day: number): number {
  const random = seededRandom(seedOf(1812, candidate, day));
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

export function runExperiment(plan: Plan, candidate: Candidate): Experiment {
  const index = CANDIDATES.indexOf(candidate);
  const base = BASE[plan.metric];
  // If every conversation is assigned anew, one customer meets both versions, and part of the effect lands in both groups.
  const effect = candidate.effect[plan.metric] * (plan.unit === 'user' ? 1 : 0.4);
  const perDay = PER_DAY * plan.share * (plan.metric === 'thumbs' ? RATED : 1);
  const wait = plan.metric === 'solved' ? WAIT_DAYS : 0;
  const readings: Reading[] = [];
  let sum = 0;
  for (let counted = 1; counted + wait <= plan.days; counted += 1) {
    sum += noise(index, counted);
    const n = Math.round(perDay * counted);
    const se = Math.sqrt((2 * base * (1 - base)) / n);
    const difference = effect + (sum / Math.sqrt(counted)) * se;
    readings.push({ day: counted + wait, n, difference, z: difference / se, p: normalP(difference / se) });
  }
  const last = readings[readings.length - 1];
  const decision = plan.stopping === 'daily' ? (readings.find((reading) => reading.p < 0.05) ?? last) : last;
  const breached = candidate.p95 > P95_LIMIT;
  const shipped = decision !== undefined && decision.p < 0.05 && decision.difference > 0 && !(plan.guardrail === 'block' && breached);
  const exposed = PER_DAY * plan.share * (decision?.day ?? plan.days);
  return { candidate, readings, decision, breached, shipped, harmed: Math.round(Math.max(0, -candidate.effect.solved) * exposed) };
}

export const runAll = (plan: Plan) => CANDIDATES.map((candidate) => runExperiment(plan, candidate));

// --- Trace pieces ----------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'users', kind: 'user', label: L('Customers', 'Khách hàng'), caption: L('6,000 conversations a day', '6.000 cuộc trò chuyện mỗi ngày'), position: { x: 0, y: 140 } },
  { id: 'router', kind: 'router', label: L('Assignment', 'Bộ chia nhóm'), caption: L('who sees which version', 'ai thấy phiên bản nào'), position: { x: 240, y: 140 } },
  { id: 'old', kind: 'model', label: L('Current version', 'Phiên bản hiện tại'), position: { x: 480, y: 40 } },
  { id: 'new', kind: 'model', label: L('Candidate', 'Ứng viên'), position: { x: 480, y: 240 } },
  { id: 'log', kind: 'storage', label: L('Conversation log', 'Log hội thoại'), caption: L('redacted before it is stored', 'che dữ liệu trước khi lưu'), position: { x: 720, y: 140 } },
  { id: 'review', kind: 'process', label: L('People and judge', 'Con người và judge'), caption: L('grade a sample', 'chấm một mẫu'), position: { x: 960, y: 40 } },
  { id: 'report', kind: 'process', label: L('Decision', 'Quyết định'), caption: L('ship, stop or wait', 'phát hành, dừng hoặc chờ'), position: { x: 960, y: 240 } },
];

const LINKS: TraceLink[] = [
  { id: 'users-router', a: 'users', b: 'router' },
  { id: 'router-old', a: 'router', b: 'old' },
  { id: 'router-new', a: 'router', b: 'new' },
  { id: 'old-log', a: 'old', b: 'log' },
  { id: 'new-log', a: 'new', b: 'log' },
  { id: 'users-log', a: 'users', b: 'log', logical: true },
  { id: 'log-review', a: 'log', b: 'review' },
  { id: 'log-report', a: 'log', b: 'report' },
  { id: 'review-report', a: 'review', b: 'report', logical: true },
];

export function liveStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
}
