import type { LocalizedText } from '@techverse/i18n';
import type {
  Packet,
  StatePanel,
  StepStatus,
  Trace,
  TraceLink,
  TraceNode,
  TraceOutcome,
  TraceStep,
} from './trace';

export interface StepInput {
  /** Short label: 'SYN', 'Route lookup', 'Build image'. */
  title: LocalizedText;
  /** What happens here and why. */
  detail: LocalizedText;
  /** Defaults to `delivered` for a hop and `info` for a local step. */
  status?: StepStatus;
  /** Simulated duration in milliseconds. Defaults to 20 for a hop, 1 for a local step. */
  duration?: number;
  /** Simulated idle time before this step starts, e.g. a retransmission timer. */
  wait?: number;
  packet?: Packet;
  state?: StatePanel[];
}

export interface TraceBuilder {
  /** Simulated clock, in milliseconds. */
  readonly now: number;
  readonly stepCount: number;
  /** Groups the steps that follow; pass `undefined` to end the group. */
  phase(label: LocalizedText | undefined): TraceBuilder;
  /** Something travels over the link that joins `from` and `to`. */
  hop(from: string, to: string, step: StepInput): TraceBuilder;
  /** Something happens inside a node. */
  local(nodeId: string, step: StepInput): TraceBuilder;
  /** Amends the most recent step, e.g. to attach state that is only known once it was delivered. */
  annotate(patch: { state?: StatePanel[]; detail?: LocalizedText; status?: StepStatus }): TraceBuilder;
  build(outcome: TraceOutcome, facts?: Trace['facts']): Trace;
}

export interface TraceInit {
  id: string;
  title: LocalizedText;
  nodes: TraceNode[];
  links: TraceLink[];
  lanes?: string[];
}

/**
 * Assembles a trace step by step while keeping the simulated clock. Authoring
 * mistakes (a hop between nodes that share no link, an unknown node) throw
 * immediately, so they surface in tests rather than as a broken animation.
 */
export function traceBuilder(init: TraceInit): TraceBuilder {
  const nodeIds = new Set(init.nodes.map((node) => node.id));
  const steps: TraceStep[] = [];
  let clock = 0;
  let phase: LocalizedText | undefined;

  const linkBetween = (from: string, to: string): TraceLink => {
    const link = init.links.find(
      (candidate) => (candidate.a === from && candidate.b === to) || (candidate.a === to && candidate.b === from),
    );
    if (!link) throw new Error(`trace ${init.id}: no link joins ${from} and ${to}`);
    return link;
  };

  const requireNode = (id: string) => {
    if (!nodeIds.has(id)) throw new Error(`trace ${init.id}: unknown node ${id}`);
  };

  const base = (step: StepInput, fallbackStatus: StepStatus, fallbackDuration: number) => {
    clock += Math.max(0, step.wait ?? 0);
    const duration = Math.max(1, step.duration ?? fallbackDuration);
    const at = clock;
    clock += duration;
    return {
      at,
      duration,
      status: step.status ?? fallbackStatus,
      title: step.title,
      detail: step.detail,
      ...(phase ? { phase } : {}),
      ...(step.packet ? { packet: step.packet } : {}),
      ...(step.state ? { state: step.state } : {}),
    };
  };

  const builder: TraceBuilder = {
    get now() {
      return clock;
    },
    get stepCount() {
      return steps.length;
    },
    phase(label) {
      phase = label;
      return builder;
    },
    hop(from, to, step) {
      requireNode(from);
      requireNode(to);
      const link = linkBetween(from, to);
      steps.push({ kind: 'hop', from, to, linkId: link.id, ...base(step, 'delivered', 20) });
      return builder;
    },
    local(nodeId, step) {
      requireNode(nodeId);
      steps.push({ kind: 'local', nodeId, ...base(step, 'info', 1) });
      return builder;
    },
    annotate(patch) {
      const last = steps[steps.length - 1];
      if (!last) throw new Error(`trace ${init.id}: nothing to annotate`);
      steps[steps.length - 1] = {
        ...last,
        ...(patch.state ? { state: patch.state } : {}),
        ...(patch.detail ? { detail: patch.detail } : {}),
        ...(patch.status ? { status: patch.status } : {}),
      };
      return builder;
    },
    build(outcome, facts) {
      return {
        id: init.id,
        title: init.title,
        nodes: init.nodes,
        links: init.links,
        steps: [...steps],
        ...(init.lanes ? { lanes: init.lanes } : {}),
        outcome,
        ...(facts ? { facts } : {}),
      };
    },
  };
  return builder;
}
