import { useEffect, useRef, type KeyboardEvent } from 'react';
import { motion, useTransform, type MotionValue } from 'motion/react';
import { L, plainText, useT } from '@techverse/i18n';
import { traceLanes, type Trace } from '@techverse/lab-engine';
import { revealWithin, stepColor } from './tones';

const LANE = 168;
const PAD = 22;
const HEAD = 58;
const ROW = 46;
const DROP_POINT = 0.74;

const TEXT = {
  ladder: L('Message ladder: {title}', 'Sơ đồ trao đổi: {title}'),
  goTo: L('Step {n}: {title}', 'Bước {n}: {title}'),
};

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function InFlight({ x1, x2, y, color, dropped, progress }: { x1: number; x2: number; y: number; color: string; dropped: boolean; progress: MotionValue<number> }) {
  const cx = useTransform(progress, (value) => x1 + (x2 - x1) * (dropped ? Math.min(value, DROP_POINT) : value));
  return <motion.circle cx={cx} cy={y} r={6} fill={color} stroke="#0b1030" strokeWidth={2} />;
}

export interface LadderProps {
  trace: Trace;
  stepIndex: number;
  progress: MotionValue<number>;
  onSeek: (stepIndex: number) => void;
  reducedMotion?: boolean;
}

/**
 * The same trace as a message ladder: one lane per node, time running down.
 * This is the view where sequence and acknowledgement numbers are easiest to follow.
 */
export function Ladder({ trace, stepIndex, progress, onSeek, reducedMotion = false }: LadderProps) {
  const t = useT();
  const current = useRef<SVGGElement>(null);
  const lanes = traceLanes(trace);
  const labels = new Map(trace.nodes.map((node) => [node.id, node]));
  const laneX = (id: string) => PAD + Math.max(0, lanes.indexOf(id)) * LANE + LANE / 2;
  const width = PAD * 2 + lanes.length * LANE;
  const height = HEAD + trace.steps.length * ROW + 18;

  useEffect(() => {
    revealWithin(current.current, reducedMotion ? 'auto' : 'smooth');
  }, [reducedMotion, stepIndex]);

  const onKey = (event: KeyboardEvent, index: number) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSeek(index);
    }
  };

  return (
    <div className="h-full overflow-auto rounded-2xl bg-night-950/40">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={t(TEXT.ladder, { title: t(trace.title) })} className="mx-auto block">
        {lanes.map((id) => {
          const node = labels.get(id);
          const x = laneX(id);
          return (
            <g key={id}>
              <line x1={x} y1={HEAD - 8} x2={x} y2={height - 8} stroke="rgba(160,172,255,0.22)" strokeWidth={1.5} strokeDasharray="3 5" />
              <rect x={x - LANE / 2 + 10} y={8} width={LANE - 20} height={38} rx={11} fill="#141a4a" stroke="rgba(160,172,255,0.3)" />
              <text x={x} y={node?.caption ? 24 : 31} textAnchor="middle" fill="#eef0ff" fontSize={12} fontWeight={600} fontFamily="var(--font-display)">
                {clip(node ? t(node.label) : id, 20)}
              </text>
              {node?.caption && (
                <text x={x} y={38} textAnchor="middle" fill="#8089c4" fontSize={9.5} fontFamily="var(--font-mono)">
                  {clip(t(node.caption), 24)}
                </text>
              )}
            </g>
          );
        })}

        {trace.steps.map((step, index) => {
          const y = HEAD + index * ROW + ROW / 2;
          const color = stepColor(step);
          const state = index < stepIndex ? 'is-past' : index === stepIndex ? 'is-current' : 'is-future';
          const title = plainText(t(step.title));
          return (
            <g
              key={index}
              ref={index === stepIndex ? current : undefined}
              className={`tv-ladder-row ${state}`}
              role="button"
              tabIndex={0}
              aria-label={t(TEXT.goTo, { n: index + 1, title })}
              aria-current={index === stepIndex ? 'step' : undefined}
              onClick={() => onSeek(index)}
              onKeyDown={(event) => onKey(event, index)}
            >
              <rect className="tv-ladder-hit" x={4} y={y - ROW / 2 + 2} width={width - 8} height={ROW - 4} rx={9} />
              {step.kind === 'hop' ? (
                (() => {
                  const [x1, x2] = [laneX(step.from), laneX(step.to)];
                  const dropped = step.status === 'dropped';
                  const end = dropped ? x1 + (x2 - x1) * DROP_POINT : x2;
                  const direction = Math.sign(x2 - x1) || 1;
                  return (
                    <>
                      <line x1={x1} y1={y + 6} x2={end - direction * (dropped ? 0 : 9)} y2={y + 6} stroke={color} strokeWidth={2} strokeDasharray={dropped ? '4 4' : undefined} />
                      {dropped ? (
                        <path d={`M${end - 5} ${y + 1}l10 10M${end + 5} ${y + 1}l-10 10`} stroke={color} strokeWidth={2.2} strokeLinecap="round" />
                      ) : (
                        <path d={`M${end} ${y + 6}l${-direction * 10} -5v10z`} fill={color} />
                      )}
                      <circle cx={x1} cy={y + 6} r={3.2} fill={color} />
                      <text x={(x1 + x2) / 2} y={y - 3} textAnchor="middle" fill="#eef0ff" fontSize={11.5} fontWeight={600} fontFamily="var(--font-display)">
                        {clip(title, Math.max(14, Math.round(Math.abs(x2 - x1) / 6.4)))}
                      </text>
                      {index === stepIndex && !reducedMotion && <InFlight key={index} x1={x1} x2={x2} y={y + 6} color={color} dropped={dropped} progress={progress} />}
                    </>
                  );
                })()
              ) : (
                (() => {
                  const x = laneX(step.nodeId);
                  const label = clip(title, 22);
                  const boxWidth = Math.min(LANE - 16, Math.max(64, label.length * 6.6 + 22));
                  return (
                    <>
                      <rect x={x - boxWidth / 2} y={y - 12} width={boxWidth} height={24} rx={8} fill="#0b1030" stroke={color} strokeWidth={1.4} />
                      <text x={x} y={y + 4} textAnchor="middle" fill={color} fontSize={11} fontWeight={600} fontFamily="var(--font-display)">
                        {label}
                      </text>
                    </>
                  );
                })()
              )}
              <title>{title}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
