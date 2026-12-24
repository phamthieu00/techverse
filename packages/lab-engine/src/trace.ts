import type { LocalizedText } from '@techverse/i18n';

/**
 * A `Trace` is the single thing the player and the visual components consume:
 * a topology plus an ordered list of steps. Whether those steps were produced
 * by an in-browser simulation or (later) by a live capture makes no difference
 * to anything downstream — see `TraceSource`.
 */
export type TraceNodeKind =
  | 'client'
  | 'server'
  | 'router'
  | 'switch'
  | 'firewall'
  | 'nat'
  | 'dns'
  | 'internet'
  | 'loadbalancer'
  | 'database'
  | 'cache'
  | 'queue'
  | 'service'
  | 'stage'
  | 'storage'
  | 'process'
  | 'model'
  | 'user';

/**
 * A plain string is shown as it is in every language, which is right for an address,
 * a command or an identifier. Anything a person would translate is a `LocalizedText`.
 */
export type Label = string | LocalizedText;

export interface TraceNode {
  id: string;
  kind: TraceNodeKind;
  label: LocalizedText;
  /** One short line under the label: an address, a version, a role. */
  caption?: Label;
  /** Position on the topology canvas, in canvas units. */
  position: { x: number; y: number };
}

export interface TraceLink {
  id: string;
  a: string;
  b: string;
  label?: Label;
  /** Logical links (a call, a pipeline stage) are drawn dashed. */
  logical?: boolean;
}

export interface PacketField {
  name: string;
  value: string;
  note?: LocalizedText;
}

export interface PacketLayer {
  /** 'Ethernet', 'IPv4', 'TCP', 'TLS', 'HTTP', 'DNS', … */
  name: string;
  summary?: string;
  fields: PacketField[];
}

export type PacketTone = 'tcp' | 'udp' | 'dns' | 'tls' | 'http' | 'arp' | 'icmp' | 'data' | 'control';

export interface Packet {
  id: string;
  /** One line, as a capture tool would print it. */
  summary: string;
  tone: PacketTone;
  layers: PacketLayer[];
}

export type StepStatus = 'delivered' | 'dropped' | 'info' | 'success' | 'error';

export interface StatePanelRow {
  label: Label;
  value: Label;
  changed?: boolean;
}

/** A small table of node-local state after a step: TCP state, NAT table, … */
export interface StatePanel {
  id: string;
  nodeId?: string;
  title: LocalizedText;
  columns?: Label[];
  /** Label and value pairs, or table cells. One cell per row is terminal output, shown verbatim. */
  rows: StatePanelRow[] | Label[][];
}

interface TraceStepBase {
  /** Simulated start time in milliseconds. */
  at: number;
  /** Simulated duration in milliseconds. */
  duration: number;
  status: StepStatus;
  /** Short label: 'SYN', 'Route lookup', 'Build image'. */
  title: LocalizedText;
  /** What happens here and why. */
  detail: LocalizedText;
  /** Groups consecutive steps: 'DNS', 'TCP handshake', … */
  phase?: LocalizedText;
  packet?: Packet;
  /** State tables as they stand once this step has finished. */
  state?: StatePanel[];
}

/** Something travels over a link from one node to the next. */
export interface HopStep extends TraceStepBase {
  kind: 'hop';
  from: string;
  to: string;
  linkId: string;
}

/** Something happens inside a node: a lookup, a decision, a state change. */
export interface LocalStep extends TraceStepBase {
  kind: 'local';
  nodeId: string;
}

export type TraceStep = HopStep | LocalStep;

export interface TraceOutcome {
  ok: boolean;
  summary: LocalizedText;
  /** Machine-readable result for lab checks: 'established', 'refused', 'timeout', … */
  code: string;
}

export interface Trace {
  id: string;
  title: LocalizedText;
  nodes: TraceNode[];
  links: TraceLink[];
  steps: TraceStep[];
  /** Node ids, left to right, for the ladder view. Defaults to hop endpoints. */
  lanes?: string[];
  outcome: TraceOutcome;
  /** Extra machine-readable facts a lab can assert on. */
  facts?: Record<string, string | number | boolean>;
}

/**
 * Where traces come from. `simulation` is implemented today; `live-capture`
 * is reserved for the lab runner (Phase 6) and must not leak into UI code.
 */
export interface TraceSource {
  readonly kind: 'simulation' | 'live-capture';
  load(): Promise<Trace>;
}

export function simulationSource(build: () => Trace): TraceSource {
  return { kind: 'simulation', load: () => Promise.resolve(build()) };
}

export function totalDuration(trace: Trace): number {
  return trace.steps.reduce((end, step) => Math.max(end, step.at + step.duration), 0);
}

/** Lanes for the ladder view: explicit, otherwise endpoints in first-seen order. */
export function traceLanes(trace: Trace): string[] {
  if (trace.lanes && trace.lanes.length > 0) return trace.lanes;
  const seen: string[] = [];
  const add = (id: string) => {
    if (!seen.includes(id)) seen.push(id);
  };
  for (const step of trace.steps) {
    if (step.kind === 'hop') {
      add(step.from);
      add(step.to);
    } else {
      add(step.nodeId);
    }
  }
  return seen;
}

/** Problems that would make a trace unplayable. Empty means the trace is sound. */
export function validateTrace(trace: Trace): string[] {
  const problems: string[] = [];
  const nodeIds = new Set(trace.nodes.map((node) => node.id));
  const links = new Map(trace.links.map((link) => [link.id, link]));
  if (nodeIds.size !== trace.nodes.length) problems.push('duplicate node id');
  for (const link of trace.links) {
    if (!nodeIds.has(link.a) || !nodeIds.has(link.b)) problems.push(`link ${link.id} references an unknown node`);
  }
  let previousAt = 0;
  trace.steps.forEach((step, index) => {
    if (step.at < previousAt) problems.push(`step ${index} starts before the previous step`);
    previousAt = step.at;
    if (step.duration <= 0) problems.push(`step ${index} has no duration`);
    if (step.kind === 'local') {
      if (!nodeIds.has(step.nodeId)) problems.push(`step ${index} references unknown node ${step.nodeId}`);
      return;
    }
    const link = links.get(step.linkId);
    if (!link) {
      problems.push(`step ${index} references unknown link ${step.linkId}`);
      return;
    }
    const joins =
      (link.a === step.from && link.b === step.to) || (link.a === step.to && link.b === step.from);
    if (!joins) problems.push(`step ${index} travels ${step.from}→${step.to} but link ${link.id} does not join them`);
  });
  return problems;
}
