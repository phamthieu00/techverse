import type { LocalizedText } from '@techverse/i18n';
import { num } from '../../sim';

/**
 * A deterministic model of bulk TCP streams over one long path, advanced one
 * round trip at a time. Each round a stream sends a window: the smallest of its
 * congestion window, the receive window, the send buffer and the pacing cap.
 * The bottleneck carries one bandwidth-delay product per round; whatever is
 * above that waits in the router's queue and lengthens the round trip, and
 * whatever does not fit in the queue is dropped.
 *
 * Simplified on purpose: all streams start together and share rounds; random
 * loss takes exactly one segment in every `lossEvery`; SACK repairs all holes
 * of a round in the next one; slow start has no HyStart; a socket buffer of N
 * bytes yields a window of N/2 (`tcp_adv_win_scale=1`, the default before Linux
 * 6.6, and close to what later kernels measure for full-sized segments). BBR is
 * version 1, the one in the mainline kernel, without its PROBE_RTT phase.
 */

export const MSS = 1448;
const INITIAL_WINDOW = 10;
/** RFC 9438: the multiplicative decrease factor and the scaling constant of CUBIC. */
const CUBIC_BETA = 0.7;
const CUBIC_C = 0.4;
/** `bbr_high_gain` and `bbr_pacing_gain[]` in net/ipv4/tcp_bbr.c. */
const BBR_HIGH_GAIN = 2.885;
const BBR_CYCLE = [1.25, 0.75, 1, 1, 1, 1, 1, 1] as const;
const BBR_CWND_GAIN = 2;

export type Algorithm = 'reno' | 'cubic' | 'bbr';

export interface Path {
  mbps: number;
  /** Round trip with an empty queue. */
  rttMs: number;
  /** Bytes the bottleneck router can hold. */
  queueBytes: number;
  /** One segment in this many is lost for reasons other than a full queue. 0: none. */
  lossEvery: number;
}

export interface Transfer {
  algorithm: Algorithm;
  streams: number;
  /** Largest window the receiver can offer, per stream, in bytes. */
  rcvWindow: number;
  /** Largest amount of unacknowledged data the sender can keep, per stream, in bytes. */
  sndWindow: number;
  /** Pacing cap per stream, or null for none. */
  paceMbps: number | null;
}

export type Limit = 'cwnd' | 'rwnd' | 'sndbuf' | 'pacing';

export interface Round {
  index: number;
  /** Seconds since the first data segment, at the start of the round. */
  at: number;
  rttMs: number;
  queueMs: number;
  /** Values of the first stream, in segments. */
  cwnd: number;
  ssthresh: number | null;
  inflight: number;
  phase: string;
  limit: Limit;
  /** All streams, in segments. */
  sent: number;
  dropped: number;
  /** Delivered by all streams in this round, as a rate. */
  mbps: number;
}

export interface Run {
  rounds: Round[];
  seconds: number;
  /** True when `bytes` were all acknowledged before `maxSeconds`. */
  done: boolean;
  deliveredBytes: number;
  retransmitted: number;
  retransShare: number;
  averageMbps: number;
  /** Average over the second half of the run, without the ramp-up. */
  steadyMbps: number;
  /** Queueing delay that 95% of the time is not exceeded. */
  p95QueueMs: number;
  /** Share of time the first stream was held back by each limit. */
  limited: Record<Limit, number>;
}

interface Flow {
  cwnd: number;
  ssthresh: number;
  wMax: number;
  k: number;
  epoch: number | null;
  wEst: number;
  prev: number;
  phase: string;
  /** BBR: recent delivery rates in segments per ms, and the state of the probing cycle. */
  samples: number[];
  fullBw: number;
  stalls: number;
  cycle: number;
}

export const bdpBytes = (path: Path) => (path.mbps * 1e6 * (path.rttMs / 1000)) / 8;
export const bdpSegments = (path: Path) => bdpBytes(path) / MSS;
/** What a window can carry at best: one window per round trip. */
export const windowMbps = (bytes: number, rttMs: number) => (bytes * 8) / (rttMs / 1000) / 1e6;

const newFlow = (): Flow => ({ cwnd: INITIAL_WINDOW, ssthresh: Infinity, wMax: 0, k: 0, epoch: null, wEst: 0, prev: 0, phase: 'slow start', samples: [], fullBw: 0, stalls: 0, cycle: 0 });

function onLoss(flow: Flow, algorithm: Algorithm, now: number) {
  if (algorithm === 'bbr') return;
  const beta = algorithm === 'cubic' ? CUBIC_BETA : 0.5;
  flow.wMax = flow.cwnd;
  flow.cwnd = Math.max(2, Math.floor(flow.cwnd * beta));
  flow.ssthresh = flow.cwnd;
  flow.k = Math.cbrt((flow.wMax * (1 - CUBIC_BETA)) / CUBIC_C);
  flow.wEst = flow.cwnd;
  flow.epoch = now;
  flow.phase = 'fast recovery';
}

/** Growth after a round without loss. A window that was not in use does not grow (`tcp_is_cwnd_limited`). */
function onAck(flow: Flow, algorithm: Algorithm, now: number, rtt: number) {
  if (algorithm === 'bbr') return;
  if (flow.cwnd < flow.ssthresh) {
    flow.phase = 'slow start';
    if (flow.cwnd < 2 * flow.prev) flow.cwnd = Math.min(flow.ssthresh, flow.cwnd * 2);
    return;
  }
  flow.phase = 'congestion avoidance';
  if (flow.prev < flow.cwnd) return;
  if (algorithm === 'reno') {
    flow.cwnd += 1;
    return;
  }
  const t = now + rtt / 1000 - (flow.epoch ?? now);
  const target = CUBIC_C * (t - flow.k) ** 3 + flow.wMax;
  flow.wEst += (3 * (1 - CUBIC_BETA)) / (1 + CUBIC_BETA);
  flow.cwnd = Math.floor(Math.max(flow.cwnd, Math.min(target, flow.cwnd * 1.5), flow.wEst));
}

/** BBR paces at a multiple of the highest delivery rate it has seen in ten rounds. */
function bbrWindow(flow: Flow, minRtt: number): number {
  const bdp = Math.max(0, ...flow.samples) * minRtt;
  if (flow.samples.length === 0) return INITIAL_WINDOW;
  if (flow.phase === 'startup') return Math.min(flow.prev * 2, bdp * BBR_HIGH_GAIN);
  if (flow.phase === 'drain') return bdp;
  const gain = BBR_CYCLE[flow.cycle % BBR_CYCLE.length] ?? 1;
  return Math.min(Math.max(1, gain) * bdp, BBR_CWND_GAIN * bdp);
}

function bbrAdvance(flow: Flow, delivered: number, rtt: number) {
  flow.samples.push(delivered / rtt);
  if (flow.samples.length > 10) flow.samples.shift();
  const bw = Math.max(...flow.samples);
  if (flow.phase === 'startup') {
    // The pipe counts as full after three rounds in which the rate grew by less than 25%.
    if (bw >= flow.fullBw * 1.25) {
      flow.fullBw = bw;
      flow.stalls = 0;
    } else flow.stalls += 1;
    if (flow.stalls >= 3) flow.phase = 'drain';
  } else if (flow.phase === 'drain') flow.phase = 'probe bandwidth';
  else flow.cycle += 1;
}

export function runTransfer(path: Path, transfer: Transfer, until: { bytes?: number; maxSeconds: number }): Run {
  const flows = Array.from({ length: transfer.streams }, newFlow);
  if (transfer.algorithm === 'bbr') for (const flow of flows) flow.phase = 'startup';
  const bdp = bdpSegments(path);
  const queueMax = path.queueBytes / MSS;
  const segsPerMs = bdp / path.rttMs;
  const goal = until.bytes === undefined ? Infinity : Math.ceil(until.bytes / MSS);
  const rcv = Math.floor(transfer.rcvWindow / MSS);
  const snd = Math.floor(transfer.sndWindow / MSS);

  const rounds: Round[] = [];
  let now = 0;
  let delivered = 0;
  let retransmitted = 0;
  let sinceLoss = 0;
  let losses = 0;
  let previousRtt = path.rttMs;

  while (delivered < goal && now < until.maxSeconds) {
    const pace = transfer.paceMbps === null ? Infinity : Math.floor((transfer.paceMbps * 1e6 * (previousRtt / 1000)) / 8 / MSS);
    const windows = flows.map((flow) => {
      const cwnd = transfer.algorithm === 'bbr' ? Math.floor(bbrWindow(flow, path.rttMs)) : flow.cwnd;
      const size = Math.max(1, Math.min(cwnd, rcv, snd, pace));
      const limit: Limit = size === rcv ? 'rwnd' : size === snd ? 'sndbuf' : size === pace ? 'pacing' : 'cwnd';
      return { cwnd, size, limit };
    });
    const sent = windows.reduce((sum, window) => sum + window.size, 0);
    const queue = Math.min(queueMax, Math.max(0, sent - bdp));
    const overflow = Math.max(0, sent - bdp - queueMax);
    const queueMs = queue / segsPerMs;
    const rtt = path.rttMs + queueMs;

    const drops = windows.map((window) => (overflow > 0 ? Math.max(1, Math.round((overflow * window.size) / sent)) : 0));
    if (path.lossEvery > 0) {
      sinceLoss += sent;
      while (sinceLoss >= path.lossEvery) {
        sinceLoss -= path.lossEvery;
        const victim = losses % flows.length;
        drops[victim] = (drops[victim] ?? 0) + 1;
        losses += 1;
      }
    }

    const first = flows[0];
    const firstWindow = windows[0];
    if (!first || !firstWindow) break;
    const dropped = drops.reduce((sum, count) => sum + count, 0);
    rounds.push({
      index: rounds.length,
      at: now,
      rttMs: rtt,
      queueMs,
      cwnd: Math.floor(firstWindow.cwnd),
      ssthresh: Number.isFinite(first.ssthresh) ? first.ssthresh : null,
      inflight: firstWindow.size,
      phase: first.phase,
      limit: firstWindow.limit,
      sent,
      dropped,
      mbps: ((sent - dropped) * MSS * 8) / (rtt / 1000) / 1e6,
    });

    flows.forEach((flow, index) => {
      const size = windows[index]?.size ?? 0;
      const lost = drops[index] ?? 0;
      flow.prev = size;
      if (transfer.algorithm === 'bbr') bbrAdvance(flow, size - lost, rtt);
      if (lost > 0) onLoss(flow, transfer.algorithm, now);
      else onAck(flow, transfer.algorithm, now, rtt);
    });
    retransmitted += dropped;
    delivered += sent - dropped;
    now += rtt / 1000;
    previousRtt = rtt;
  }

  const total = now || 1;
  const limited: Record<Limit, number> = { cwnd: 0, rwnd: 0, sndbuf: 0, pacing: 0 };
  for (const round of rounds) limited[round.limit] += round.rttMs / 1000 / total;
  const late = rounds.filter((round) => round.at >= total / 2);
  const lateSeconds = late.reduce((sum, round) => sum + round.rttMs / 1000, 0) || 1;
  const byQueue = [...rounds].sort((a, b) => a.queueMs - b.queueMs);
  let covered = 0;
  let p95QueueMs = 0;
  for (const round of byQueue) {
    covered += round.rttMs / 1000;
    p95QueueMs = round.queueMs;
    if (covered >= total * 0.95) break;
  }
  return {
    rounds,
    seconds: now,
    done: delivered >= goal,
    deliveredBytes: delivered * MSS,
    retransmitted,
    retransShare: retransmitted / Math.max(1, delivered + retransmitted),
    averageMbps: (delivered * MSS * 8) / total / 1e6,
    steadyMbps: late.reduce((sum, round) => sum + (round.mbps * round.rttMs) / 1000, 0) / lateSeconds,
    p95QueueMs,
    limited,
  };
}

/** The window a socket buffer of this size can advertise or keep in flight. */
export const usableWindow = (bufferBytes: number) => Math.floor(bufferBytes / 2);

export const rate = (mbps: number): LocalizedText => num(`${mbps >= 100 ? Math.round(mbps) : mbps.toFixed(1)} Mbps`);
