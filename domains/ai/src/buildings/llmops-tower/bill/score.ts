import type { Call, Day, Job } from './engine';
import { CONTRACT_RIGHT, SERVICE_IDS, type ServiceId } from './world';

/** What a day cost and what it achieved. */
export interface Bill {
  cost: number;
  costOf: Record<ServiceId, number>;
  /** Share of tasks that were finished, per service. */
  done: Record<ServiceId, number>;
  /** Share of contracts read correctly, among those that were read. */
  contractsRight: number;
  /** The most often one and the same answer was paid for, and where. */
  worst: { paid: number; job: Job | null };
  /** The longest that anybody in the chat waited, and when. */
  chatWait: { seconds: number; job: Job | null };
}

export const paid = (call: Call) => call.status === 'ok' || call.status === 'given-up';

/** How often each step of a task was paid for; the highest counts. */
export function timesPaid(job: Job): number {
  const perStep = new Map<number, number>();
  for (const call of job.calls) if (paid(call)) perStep.set(call.step, (perStep.get(call.step) ?? 0) + 1);
  return Math.max(0, ...perStep.values());
}

export const costOfJob = (job: Job) => job.calls.reduce((sum, call) => sum + call.cost, 0);

const known = new WeakMap<Day, Bill>();

export function billOf(day: Day): Bill {
  const found = known.get(day);
  if (found) return found;
  const zero = () => Object.fromEntries(SERVICE_IDS.map((id) => [id, 0])) as Record<ServiceId, number>;
  const bill: Bill = { cost: 0, costOf: zero(), done: zero(), contractsRight: CONTRACT_RIGHT[day.config.contractModel], worst: { paid: 0, job: null }, chatWait: { seconds: 0, job: null } };
  const count = zero();
  for (const job of day.jobs) {
    const cost = costOfJob(job);
    bill.cost += cost;
    bill.costOf[job.service] += cost;
    count[job.service]++;
    if (job.result === 'done') bill.done[job.service]++;
    const times = timesPaid(job);
    if (times > bill.worst.paid) bill.worst = { paid: times, job };
    if (job.service === 'chat' && job.end - job.at > bill.chatWait.seconds) bill.chatWait = { seconds: job.end - job.at, job };
  }
  for (const id of SERVICE_IDS) bill.done[id] /= count[id];
  known.set(day, bill);
  return bill;
}
