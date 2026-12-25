/**
 * Two small models of delay. `pageLoad` adds up the round trips of one HTTPS
 * request; `runUplink` follows every packet of a call and of some uploads
 * through a home or office router and the modem behind it.
 */

export const MSS = 1448;
/** Light in glass covers about 200 km per millisecond, two thirds of its speed in a vacuum. */
export const KM_PER_MS = 200;

export const propagationMs = (km: number) => km / KM_PER_MS;
export const serializationMs = (bytes: number, mbps: number) => (bytes * 8) / (mbps * 1000);

// --- One page, counted in round trips ---------------------------------------------------------------

export interface PageRequest {
  /** Round trip between the browser and whoever answers it. */
  rttMs: number;
  dnsMs: number;
  tlsRoundTrips: 1 | 2;
  /** Time until the answering server has the first byte ready. */
  thinkMs: number;
  bytes: number;
  mbps: number;
}

/** The cumulative times `curl -w` prints, in milliseconds, plus the extra round trips of slow start. */
export interface PageTimes {
  namelookup: number;
  connect: number;
  appconnect: number;
  starttransfer: number;
  total: number;
  extraRounds: number;
}

export function pageLoad(request: PageRequest): PageTimes {
  const namelookup = request.dnsMs;
  const connect = namelookup + request.rttMs;
  const appconnect = connect + request.rttMs * request.tlsRoundTrips;
  const starttransfer = appconnect + request.rttMs + request.thinkMs;
  let left = Math.ceil(request.bytes / MSS);
  let window = 10;
  let total = starttransfer;
  let extraRounds = 0;
  while (left > window) {
    total += Math.max(request.rttMs, serializationMs(window * MSS, request.mbps));
    left -= window;
    window *= 2;
    extraRounds += 1;
  }
  total += serializationMs(left * MSS, request.mbps);
  return { namelookup, connect, appconnect, starttransfer, total, extraRounds };
}

// --- A call and some uploads on one uplink ------------------------------------------------------------

export type Discipline = 'fifo' | 'codel' | 'fq_codel';

export interface Uplink {
  /** What the line carries, in Mbps, counted with its own framing. */
  lineMbps: number;
  /** Framing the line adds to every packet, in bytes. */
  framing: number;
  modemBufferBytes: number;
  /** One way from the modem to the far end. */
  oneWayMs: number;
  /** Rate at which the router releases packets, or null: as fast as its own Ethernet port. */
  shaperMbps: number | null;
  /** Whether the shaper counts the framing of the line as well. */
  countFraming: boolean;
  discipline: Discipline;
  /** Room in the router's queue; only the FIFO ever reaches it. */
  routerBufferBytes: number;
  uploads: number;
}

export interface Sample {
  /** Milliseconds since the start; uploads begin at UPLOAD_START. */
  at: number;
  /** Time spent in queues, or null when the packet was dropped. */
  waitMs: number | null;
}

export interface UplinkRun {
  call: Sample[];
  /** Upload rate after the ramp-up, all flows, in Mbps of IP packets. */
  uploadMbps: number;
  uploadBytes: number;
  uploadPackets: number;
  routerDrops: number;
  modemDrops: number;
  /** Bytes waiting in both queues once per second. */
  queues: { at: number; router: number; modem: number }[];
}

export const UPLOAD_START = 2000;
export const STEADY_FROM = 5000;
export const END = 20000;
export const CALL_BYTES = 200;
const PACKET_BYTES = 1500;
const TICK = 0.25;
const CALL_EVERY = 20;

/** RFC 8289 and the defaults of Linux. */
const CODEL_TARGET = 5;
const CODEL_INTERVAL = 100;
const CUBIC_BETA = 0.7;
const CUBIC_C = 0.4;

interface Pkt {
  flow: number;
  bytes: number;
  sent: number;
  queued: number;
}

/** One queue with the CoDel state of RFC 8289, section 5. */
class Queue {
  packets: Pkt[] = [];
  head = 0;
  bytes = 0;
  deficit = PACKET_BYTES;
  private firstAbove = 0;
  private dropNext = 0;
  private count = 0;
  private lastCount = 0;
  private dropping = false;

  get empty() {
    return this.head >= this.packets.length;
  }

  push(packet: Pkt) {
    this.packets.push(packet);
    this.bytes += packet.bytes;
  }

  shift(): Pkt | undefined {
    const packet = this.packets[this.head];
    if (!packet) return undefined;
    this.head += 1;
    if (this.head > 4096) {
      this.packets = this.packets.slice(this.head);
      this.head = 0;
    }
    this.bytes -= packet.bytes;
    return packet;
  }

  private take(now: number): { packet: Pkt | undefined; mayDrop: boolean } {
    const packet = this.shift();
    if (!packet || now - packet.queued < CODEL_TARGET || this.bytes <= PACKET_BYTES) {
      this.firstAbove = 0;
      return { packet, mayDrop: false };
    }
    if (this.firstAbove === 0) this.firstAbove = now + CODEL_INTERVAL;
    else if (now >= this.firstAbove) return { packet, mayDrop: true };
    return { packet, mayDrop: false };
  }

  dequeue(now: number, drop: (packet: Pkt) => void): Pkt | undefined {
    let { packet, mayDrop } = this.take(now);
    if (!packet) {
      this.dropping = false;
      return undefined;
    }
    if (this.dropping) {
      if (!mayDrop) this.dropping = false;
      while (this.dropping && packet && now >= this.dropNext) {
        drop(packet);
        this.count += 1;
        ({ packet, mayDrop } = this.take(now));
        if (!mayDrop) this.dropping = false;
        else this.dropNext += CODEL_INTERVAL / Math.sqrt(this.count);
      }
    } else if (mayDrop) {
      drop(packet);
      ({ packet } = this.take(now));
      this.dropping = true;
      const delta = this.count - this.lastCount;
      this.count = delta > 1 && now - this.dropNext < 16 * CODEL_INTERVAL ? delta : 1;
      this.dropNext = now + CODEL_INTERVAL / Math.sqrt(this.count);
      this.lastCount = this.count;
    }
    return packet;
  }
}

/** The router's egress: one queue, or one per flow served in turns, new flows first (RFC 8290). */
class Scheduler {
  private readonly queues = new Map<number, Queue>();
  private fresh: Queue[] = [];
  private old: Queue[] = [];
  bytes = 0;

  constructor(
    private readonly discipline: Discipline,
    private readonly limit: number,
    private readonly onDrop: (packet: Pkt) => void,
  ) {}

  push(packet: Pkt) {
    if (this.discipline === 'fifo' && this.bytes + packet.bytes > this.limit) {
      this.onDrop(packet);
      return;
    }
    const key = this.discipline === 'fq_codel' ? packet.flow : 0;
    let queue = this.queues.get(key);
    if (!queue) {
      queue = new Queue();
      this.queues.set(key, queue);
    }
    if (!this.fresh.includes(queue) && !this.old.includes(queue)) {
      queue.deficit = PACKET_BYTES;
      this.fresh.push(queue);
    }
    queue.push(packet);
    this.bytes += packet.bytes;
  }

  pull(now: number): Pkt | undefined {
    for (;;) {
      const list = this.fresh.length > 0 ? this.fresh : this.old;
      const queue = list[0];
      if (!queue) return undefined;
      if (this.discipline === 'fq_codel' && queue.deficit <= 0) {
        queue.deficit += PACKET_BYTES;
        list.shift();
        this.old.push(queue);
        continue;
      }
      const before = queue.bytes;
      const packet = this.discipline === 'fifo' ? queue.shift() : queue.dequeue(now, this.onDrop);
      this.bytes -= before - queue.bytes;
      if (!packet) {
        const wasFresh = list === this.fresh;
        list.shift();
        if (wasFresh && this.old.length > 0) this.old.push(queue);
        continue;
      }
      queue.deficit -= packet.bytes;
      return packet;
    }
  }
}

interface Upload {
  cwnd: number;
  ssthresh: number;
  inflight: number;
  wMax: number;
  k: number;
  epoch: number;
  lastCut: number;
}

/**
 * CUBIC without HyStart, so slow start always overshoots. A drop becomes known
 * when the packets behind it have crossed the queues and their ACKs are back.
 */
export function runUplink(link: Uplink): UplinkRun {
  const rtt = 2 * link.oneWayMs;
  const lineBytes = (link.lineMbps * 1000) / 8;
  const uploads: Upload[] = Array.from({ length: link.uploads }, () => ({ cwnd: 10, ssthresh: Infinity, inflight: 0, wMax: 0, k: 0, epoch: 0, lastCut: 0 }));
  const call: Sample[] = [];
  const events: { at: number; flow: number; sent: number; lost: boolean }[] = [];
  const queues: UplinkRun['queues'] = [];
  const modem = new Queue();
  let routerDrops = 0;
  let modemDrops = 0;
  let delivered = 0;
  let steady = 0;
  let packets = 0;
  let now = 0;

  const lose = (packet: Pkt, behindMs: number) => {
    if (packet.flow === 0) call.push({ at: packet.sent, waitMs: null });
    else events.push({ at: now + behindMs + rtt, flow: packet.flow, sent: packet.sent, lost: true });
  };
  const modemMs = () => modem.bytes / lineBytes;
  const router = new Scheduler(link.discipline, link.routerBufferBytes, (packet) => {
    routerDrops += 1;
    lose(packet, modemMs() + (link.discipline === 'fifo' && link.shaperMbps ? router.bytes / ((link.shaperMbps * 1000) / 8) : 0));
  });

  let shaperCredit = 0;
  let lineCredit = 0;
  let head: Pkt | undefined;
  for (let step = 0; step * TICK < END; step += 1) {
    now = step * TICK;
    if (step % (CALL_EVERY / TICK) === 0) router.push({ flow: 0, bytes: CALL_BYTES, sent: now, queued: now });

    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (!event || event.at > now) continue;
      events.splice(index, 1);
      const flow = uploads[event.flow - 1];
      if (!flow) continue;
      flow.inflight -= 1;
      if (event.lost) {
        if (event.sent >= flow.lastCut) {
          flow.wMax = flow.cwnd;
          flow.cwnd = Math.max(2, flow.cwnd * CUBIC_BETA);
          flow.ssthresh = flow.cwnd;
          flow.k = Math.cbrt((flow.wMax * (1 - CUBIC_BETA)) / CUBIC_C);
          flow.epoch = now;
          flow.lastCut = now;
        }
      } else if (flow.cwnd < flow.ssthresh) flow.cwnd += 1;
      else {
        const target = CUBIC_C * ((now - flow.epoch) / 1000 - flow.k) ** 3 + flow.wMax;
        flow.cwnd = Math.max(flow.cwnd + 0.53 / flow.cwnd, Math.min(target, flow.cwnd + 0.5));
      }
    }
    if (now >= UPLOAD_START) {
      uploads.forEach((flow, index) => {
        while (flow.inflight < Math.floor(flow.cwnd)) {
          flow.inflight += 1;
          router.push({ flow: index + 1, bytes: PACKET_BYTES, sent: now, queued: now });
        }
      });
    }

    // Router to modem: at the shaped rate, or at once.
    const shaped = link.shaperMbps === null ? Infinity : (link.shaperMbps * 1000 * TICK) / 8;
    shaperCredit = Math.min(shaperCredit + shaped, shaped === Infinity ? Infinity : Math.max(shaped, PACKET_BYTES * 2));
    while (shaperCredit > 0) {
      const packet = router.pull(now);
      if (!packet) break;
      shaperCredit -= packet.bytes + (link.countFraming ? link.framing : 0);
      if (modem.bytes + packet.bytes + link.framing > link.modemBufferBytes) {
        modemDrops += 1;
        lose(packet, modemMs());
      } else modem.push({ ...packet, bytes: packet.bytes + link.framing });
    }

    // Modem to line.
    lineCredit += lineBytes * TICK;
    for (;;) {
      head ??= modem.shift();
      if (!head) {
        lineCredit = Math.min(lineCredit, lineBytes * TICK);
        break;
      }
      if (lineCredit < head.bytes) break;
      lineCredit -= head.bytes;
      if (head.flow === 0) call.push({ at: head.sent, waitMs: Math.max(0, now - head.sent) });
      else {
        delivered += head.bytes - link.framing;
        packets += 1;
        if (now >= STEADY_FROM) steady += head.bytes - link.framing;
        events.push({ at: now + rtt, flow: head.flow, sent: head.sent, lost: false });
      }
      head = undefined;
    }
    if (step % (1000 / TICK) === 0) queues.push({ at: now, router: router.bytes, modem: modem.bytes });
  }
  return {
    call: call.sort((a, b) => a.at - b.at),
    uploadMbps: (steady * 8) / ((END - STEADY_FROM) * 1000),
    uploadBytes: delivered,
    uploadPackets: packets,
    routerDrops,
    modemDrops,
    queues,
  };
}

export interface CallReport {
  /** Median and 95th percentile of the time spent in queues. */
  medianMs: number;
  p95Ms: number;
  /** Share of packets dropped, and share that came too late for the jitter buffer. */
  lost: number;
  late: number;
  /** Mean change of the wait between neighbours: what makes a jitter buffer necessary. */
  jitterMs: number;
  /** Mouth to ear, 95% of the time below: 20 ms to fill a packet, the queues, the path, the jitter buffer. */
  mouthToEarMs: number;
}

/** Judges the call between two moments. A packet is played `jitterBufferMs` after the time it needs without queues. */
export function judgeCall(samples: readonly Sample[], from: number, to: number, oneWayMs: number, jitterBufferMs: number): CallReport {
  const window = samples.filter((sample) => sample.at >= from && sample.at < to);
  const waits = window.flatMap((sample) => (sample.waitMs === null ? [] : [sample.waitMs]));
  const sorted = [...waits].sort((a, b) => a - b);
  const pick = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
  const steps = waits.slice(1).map((wait, index) => Math.abs(wait - (waits[index] ?? wait)));
  const total = Math.max(1, window.length);
  return {
    medianMs: pick(0.5),
    p95Ms: pick(0.95),
    lost: (window.length - waits.length) / total,
    late: waits.filter((wait) => wait > jitterBufferMs).length / total,
    jitterMs: steps.reduce((sum, value) => sum + value, 0) / Math.max(1, steps.length),
    mouthToEarMs: CALL_EVERY + oneWayMs + Math.max(jitterBufferMs, pick(0.95)),
  };
}
