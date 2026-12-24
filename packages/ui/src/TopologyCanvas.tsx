import '@xyflow/react/dist/style.css';
import { memo, useEffect, useMemo, useRef } from 'react';
import {
  BaseEdge,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  getStraightPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { motion, useTransform, type MotionValue } from 'motion/react';
import { plainText, useT } from '@techverse/i18n';
import type { HopStep, Trace, TraceNode } from '@techverse/lab-engine';
import { NodeGlyph } from './icons';
import { stepColor } from './tones';

type NodeState = 'idle' | 'source' | 'target' | 'active' | 'error' | 'success';
type DeviceNode = Node<{ node: TraceNode; state: NodeState; note?: string }, 'device'>;
type EdgeState = 'idle' | 'visited' | 'active' | 'dropped';
type LinkEdge = Edge<{ state: EdgeState; logical: boolean }, 'link'>;

/** How far along a link a dropped packet gets before it disappears. */
const DROP_POINT = 0.74;

function Device({ data }: NodeProps<DeviceNode>) {
  const t = useT();
  return (
    <div className={`tv-node tv-node--${data.state}`}>
      {/* One invisible handle pair at the centre, so links run centre to centre. */}
      <Handle type="target" position={Position.Top} className="tv-node-handle" isConnectable={false} />
      <Handle type="source" position={Position.Top} className="tv-node-handle" isConnectable={false} />
      {data.note && <span className="tv-node-note">{data.note}</span>}
      <NodeGlyph kind={data.node.kind} />
      <span className="tv-node-text">
        <span className="tv-node-label">{t(data.node.label)}</span>
        {data.node.caption && <span className="tv-node-caption">{t(data.node.caption)}</span>}
      </span>
    </div>
  );
}

function Link({ id, sourceX, sourceY, targetX, targetY, data, label }: EdgeProps<LinkEdge>) {
  const [path, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  return (
    <BaseEdge
      id={id}
      path={path}
      className={`tv-link tv-link--${data?.state ?? 'idle'}${data?.logical ? ' tv-link--logical' : ''}`}
      label={label}
      labelX={labelX}
      labelY={labelY}
      labelStyle={{ fill: '#b9c0ee', fontSize: 10, fontFamily: 'var(--font-mono)' }}
      labelBgStyle={{ fill: '#0b1030' }}
      labelBgPadding={[5, 3]}
      labelBgBorderRadius={5}
    />
  );
}

const nodeTypes = { device: Device };
const edgeTypes = { link: Link };

interface PacketProps {
  step: HopStep;
  from: { x: number; y: number };
  to: { x: number; y: number };
  label: string;
  progress: MotionValue<number>;
  reducedMotion: boolean;
}

/** The packet in flight. Its position is a pure function of playback progress. */
function Packet({ step, from, to, label, progress, reducedMotion }: PacketProps) {
  const dropped = step.status === 'dropped';
  const reach = (value: number) => {
    const travelled = reducedMotion ? 1 : value;
    return dropped ? Math.min(travelled, DROP_POINT) : travelled;
  };
  const x = useTransform(progress, (value) => from.x + (to.x - from.x) * reach(value));
  const y = useTransform(progress, (value) => from.y + (to.y - from.y) * reach(value));
  const lost = useTransform(progress, (value) => (dropped && (reducedMotion || value >= DROP_POINT) ? 1 : 0));
  const color = stepColor(step);
  return (
    <motion.div className="tv-packet" style={{ x, y, '--tv-packet': color } as never}>
      <span className="tv-packet-dot" />
      <span className="tv-packet-label">{label}</span>
      {dropped && (
        <motion.span className="tv-packet-lost" style={{ opacity: lost }} aria-hidden="true">
          ✕
        </motion.span>
      )}
    </motion.div>
  );
}

/** In @xyflow/system 1.x a bare number is pixels; labels hang below and beside nodes, so leave room in percent. */
const FIT_PADDING = '14%';

/** Keeps the whole topology in view when the panel is resized. */
function AutoFit({ container }: { container: React.RefObject<HTMLDivElement | null> }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void fitView({ padding: FIT_PADDING }));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [container, fitView]);
  return null;
}

export interface TopologyCanvasProps {
  trace: Trace;
  /** Current step; -1 before playback starts. */
  stepIndex: number;
  /** 0..1 through the current step. */
  progress: MotionValue<number>;
  reducedMotion?: boolean;
}

/**
 * The topology of a trace with the current step played on it. Nothing here
 * decides where a packet goes: it draws the hop the trace says happened.
 */
export const TopologyCanvas = memo(function TopologyCanvas({ trace, stepIndex, progress, reducedMotion = false }: TopologyCanvasProps) {
  const t = useT();
  const container = useRef<HTMLDivElement>(null);
  const step = trace.steps[stepIndex];

  const nodes = useMemo<DeviceNode[]>(() => {
    return trace.nodes.map((node) => {
      let state: NodeState = 'idle';
      let note: string | undefined;
      if (step?.kind === 'hop') {
        if (node.id === step.from) state = 'source';
        else if (node.id === step.to) state = step.status === 'dropped' ? 'error' : 'target';
      } else if (step?.kind === 'local' && node.id === step.nodeId) {
        state = step.status === 'error' || step.status === 'dropped' ? 'error' : step.status === 'success' ? 'success' : 'active';
        note = plainText(t(step.title));
      }
      return { id: node.id, type: 'device', position: node.position, data: { node, state, note }, draggable: false, selectable: false };
    });
  }, [step, t, trace.nodes]);

  const edges = useMemo<LinkEdge[]>(() => {
    const visited = new Set<string>();
    for (let index = 0; index < stepIndex; index++) {
      const earlier = trace.steps[index];
      if (earlier?.kind === 'hop') visited.add(earlier.linkId);
    }
    return trace.links.map((link) => {
      let state: EdgeState = visited.has(link.id) ? 'visited' : 'idle';
      if (step?.kind === 'hop' && step.linkId === link.id) state = step.status === 'dropped' ? 'dropped' : 'active';
      return {
        id: link.id,
        type: 'link',
        source: link.a,
        target: link.b,
        label: link.label && t(link.label),
        data: { state, logical: link.logical ?? false },
        selectable: false,
        focusable: false,
      };
    });
  }, [step, stepIndex, t, trace.links, trace.steps]);

  const positions = useMemo(() => new Map(trace.nodes.map((node) => [node.id, node.position])), [trace.nodes]);
  const from = step?.kind === 'hop' ? positions.get(step.from) : undefined;
  const to = step?.kind === 'hop' ? positions.get(step.to) : undefined;

  return (
    <div ref={container} className="tv-topology" role="img" aria-label={t(trace.title)}>
      <ReactFlowProvider>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodeOrigin={[0.5, 0.5]}
          fitView
          fitViewOptions={{ padding: FIT_PADDING }}
          minZoom={0.25}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          panOnDrag
        >
          <AutoFit container={container} />
          <ViewportPortal>
            {step?.kind === 'hop' && from && to && (
              <Packet key={stepIndex} step={step} from={from} to={to} label={plainText(t(step.title))} progress={progress} reducedMotion={reducedMotion} />
            )}
          </ViewportPortal>
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
});
