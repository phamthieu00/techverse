/**
 * The horizontal pod autoscaler, tick by tick, with the documented defaults
 * of kube-controller-manager: a look every 15 seconds, a tolerance of 10%,
 * not-yet-ready pods counted as idle before scaling up, growth of at most
 * 100% or 4 pods per 15 seconds, and a stabilization window that scales down
 * only to the highest recommendation of the last minutes.
 *
 * Load is given in millicores. Ready pods share it evenly, a pod cannot use
 * more than its limit, and what does not fit is lost.
 */

export const TICK_S = 15;
export const TOLERANCE = 0.1;

export interface HpaSpec {
  minReplicas: number;
  maxReplicas: number;
  /** averageUtilization of the CPU request, in percent. */
  target: number;
  stabilizationS: number;
}

export interface Recommendation {
  /** Average CPU of the ready pods as a share of their request, in percent. */
  utilization: number;
  desired: number;
}

/** desired = ceil(ready × utilization ÷ target), with the corrections the controller applies. */
export function recommend(ready: number, starting: number, usagePerPodM: number, requestM: number, target: number): Recommendation {
  const current = ready + starting;
  const utilization = (usagePerPodM / requestM) * 100;
  if (ready === 0) return { utilization: 0, desired: current };
  const ratio = utilization / target;
  if (starting > 0 && ratio > 1) {
    // Pods that are still starting count as if they used nothing, so one wave of new pods is not ordered twice.
    const damped = (ratio * ready) / current;
    return { utilization, desired: damped <= 1 + TOLERANCE ? current : Math.ceil(damped * current) };
  }
  if (Math.abs(ratio - 1) <= TOLERANCE) return { utilization, desired: current };
  return { utilization, desired: Math.ceil(ratio * ready) };
}

/** The default scaleUp policy: the larger of 100% and 4 pods in 15 seconds. */
export function upLimit(replicas: number): number {
  return Math.max(replicas * 2, replicas + 4);
}

export interface Past {
  second: number;
  desired: number;
}

/** From the raw recommendation to the number written into `spec.replicas`. Remembers it in `history`. */
export function settle(replicas: number, desired: number, second: number, spec: HpaSpec, history: Past[]): number {
  history.push({ second, desired });
  const recent = history.filter((entry) => entry.second === second || entry.second > second - spec.stabilizationS);
  const stabilized = desired < replicas ? Math.min(replicas, Math.max(...recent.map((entry) => entry.desired))) : desired;
  return Math.min(spec.maxReplicas, Math.max(spec.minReplicas, Math.min(stabilized, upLimit(replicas))));
}

export interface Workload {
  requestM: number;
  limitM: number;
  /** From creation to Ready, image pull included. */
  startupS: number;
}

export interface Tick {
  second: number;
  loadM: number;
  ready: number;
  starting: number;
  utilization: number;
  /** What the formula asks for now. */
  desired: number;
  /** What is set after window, policies and bounds. */
  replicas: number;
  lostM: number;
}

export type Pdb = 'none' | 'max-unavailable-1' | 'min-available-100';

export interface Drain {
  second: number;
  pdb: Pdb;
}

export interface RunInput {
  workload: Workload;
  hpa: HpaSpec;
  load(second: number): number;
  seconds: number;
  startReplicas: number;
  /** Millicores that all pods together may request; further pods stay Pending. */
  clusterM?: number;
  drain?: Drain;
}

export interface RunResult {
  ticks: Tick[];
  /** Share of the load that found no CPU. */
  lostShare: number;
  /** Requested CPU over time, in core-minutes. */
  coreMinutes: number;
  /** Times the replica count turned from growing to shrinking or back. */
  reversals: number;
  peakReplicas: number;
  /** Most pods that wanted to run and found no node. */
  pending: number;
  /** Second at which the drained node was empty; undefined if it never was. */
  drainedAt?: number;
  /** Share of the load lost while the node was drained. */
  lostInDrain: number;
}

interface Pod {
  readyAt: number;
  /** Still on the node that is being drained. */
  onNode: boolean;
}

export function simulate(input: RunInput): RunResult {
  const { workload, hpa } = input;
  const fits = Math.floor((input.clusterM ?? Number.POSITIVE_INFINITY) / workload.requestM);
  let pods: Pod[] = Array.from({ length: input.startReplicas }, () => ({ readyAt: 0, onNode: false }));
  let replicas = input.startReplicas;
  const history: Past[] = [];
  const ticks: Tick[] = [];
  let [offered, lost, coreMinutes, reversals, direction, pending] = [0, 0, 0, 0, 0, 0];
  let [drainOffered, drainLost] = [0, 0];
  let drainedAt: number | undefined;

  for (let second = 0; second < input.seconds; second += TICK_S) {
    const { drain } = input;
    if (drain && second >= drain.second && drainedAt === undefined) {
      // Without a spread rule nobody promised more than this: every second pod sits on the node.
      if (second === drain.second) pods = pods.map((pod, index) => ({ ...pod, onNode: index % 2 === 0 }));
      const waiting = pods.filter((pod) => pod.onNode);
      const allReady = pods.length >= replicas && pods.every((pod) => pod.readyAt <= second);
      const evict = drain.pdb === 'none' ? waiting : drain.pdb === 'max-unavailable-1' && allReady ? waiting.slice(0, 1) : [];
      pods = pods.filter((pod) => !evict.includes(pod));
      if (!pods.some((pod) => pod.onNode)) drainedAt = second;
    }

    // The ReplicaSet and the scheduler: create what is missing while there is room, delete the youngest first.
    while (pods.length < Math.min(replicas, fits)) pods.push({ readyAt: second + workload.startupS, onNode: false });
    if (pods.length > replicas) pods = [...pods].sort((a, b) => a.readyAt - b.readyAt).slice(0, replicas);
    pending = Math.max(pending, replicas - pods.length);

    const loadM = input.load(second);
    const ready = pods.filter((pod) => pod.readyAt <= second).length;
    const starting = replicas - ready;
    const usedM = Math.min(loadM, ready * workload.limitM);
    offered += loadM;
    lost += loadM - usedM;
    if (drain && second >= drain.second) {
      drainOffered += loadM;
      drainLost += loadM - usedM;
    }
    coreMinutes += (pods.length * workload.requestM * TICK_S) / 60_000;

    const { utilization, desired } = recommend(ready, starting, ready === 0 ? 0 : usedM / ready, workload.requestM, hpa.target);
    const next = settle(replicas, desired, second, hpa, history);
    const turn = Math.sign(next - replicas);
    if (turn !== 0) {
      if (direction !== 0 && turn !== direction) reversals += 1;
      direction = turn;
    }
    ticks.push({ second, loadM, ready, starting, utilization, desired, replicas: next, lostM: loadM - usedM });
    replicas = next;
  }
  return {
    ticks,
    lostShare: lost / offered,
    coreMinutes,
    reversals,
    peakReplicas: Math.max(...ticks.map((tick) => tick.replicas)),
    pending,
    ...(drainedAt === undefined ? {} : { drainedAt }),
    lostInDrain: drainOffered === 0 ? 0 : drainLost / drainOffered,
  };
}

export function clock(second: number): string {
  return `${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}`;
}
