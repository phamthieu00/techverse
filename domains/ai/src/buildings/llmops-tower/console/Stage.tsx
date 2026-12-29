import { L, useT } from '@techverse/i18n';
import { num } from '../../../text';
import { BREAKER_FAILURES, type Call, type Sim } from './engine';
import { CLIENT_COLOR } from './names';
import { active, CLIENT_IDS, CLIENTS, MODEL_IDS, MODELS, type ClientId, type ModelId } from './world';

const TEXT = {
  gateway: L('Gateway', 'Gateway'),
  cache: L('Cache', 'Cache'),
  answers: L('{n} stored', '{n} mục'),
  large: L('large', 'lớn'),
  small: L('small', 'nhỏ'),
  open: L('breaker open', 'breaker mở'),
  hangs: L('hangs', 'treo'),
  slow: L('slow', 'chậm'),
  picture: L(
    'Requests travel from four clients through the gateway to four models. At this moment {list}.',
    'Yêu cầu đi từ bốn client qua gateway tới bốn mô hình. Lúc này {list}.',
  ),
  at: L('{n} requests are at {model}', '{n} yêu cầu đang ở {model}'),
};

// Narrow on purpose: on a phone one unit is then about one pixel, and the names stay readable.
const W = 350;
const H = 268;
const BOX = { client: { x: 2, w: 106, h: 34 }, gate: { x: 148, y: 26, w: 54, h: 216 }, model: { x: 250, w: 98, h: 46 } };
const CLIENT_Y: Record<ClientId, number> = { shop: 32, contracts: 90, assistant: 148, sync: 206 };
const MODEL_Y: Record<ModelId, number> = { 'north-large': 24, 'north-small': 76, 'south-large': 146, 'south-small': 198 };
const GATE_X = BOX.gate.x + BOX.gate.w / 2;
const MOST_DOTS = 160;

interface Dot {
  id: number;
  x: number;
  y: number;
  color: string;
  failed: boolean;
}

const between = (a: number, b: number, share: number) => a + (b - a) * Math.min(1, Math.max(0, share));

/** Where a request is at `t`, if one way takes `travel` seconds. Nothing is drawn before it leaves or after it is back. */
function place(call: Call, t: number, travel: number): Omit<Dot, 'id' | 'color'> | null {
  const home = { x: BOX.client.x + BOX.client.w, y: CLIENT_Y[call.client] + BOX.client.h / 2 };
  const gate = { x: GATE_X, y: home.y };
  const line = (from: { x: number; y: number }, to: { x: number; y: number }, share: number, failed = false) => ({ x: between(from.x, to.x, share), y: between(from.y, to.y, share), failed });
  if (t < call.at) return t < call.at - travel ? null : line(home, gate, 1 - (call.at - t) / travel);
  const lost = call.outcome === 'failed' || call.outcome === 'left' || call.outcome === 'limited';
  const leg = call.legs.findLast((entry) => entry.from <= t);
  let back = call.at;
  if (leg) {
    const row = MODEL_Y[leg.model];
    const spot = { x: BOX.model.x + 9 + (call.id % 10) * 8.8, y: row + 33 + ((call.id >> 5) % 2) * 7 };
    const leaves = Math.max(leg.to, leg.from + travel);
    if (t < leg.from + travel) return line(gate, spot, (t - leg.from) / travel);
    if (t < leaves) return { ...spot, failed: false };
    if (t < leaves + travel) return line(spot, gate, (t - leaves) / travel, !leg.ok);
    back = leaves + travel;
  }
  const over = call.outcome !== undefined && leg === call.legs.at(-1);
  // Between two attempts it waits at the gateway.
  if (!over) return { ...gate, failed: false };
  return t < back + travel ? line(gate, home, (t - back) / travel, lost) : null;
}

interface StageProps {
  sim: Sim;
  clock: number;
  /** Simulated seconds for one way between two boxes. 0 draws no moving dots. */
  travel: number;
}

/** The gateway as a picture: every dot is one request of the simulation. */
export function Stage({ sim, clock, travel }: StageProps) {
  const t = useT();
  // The picture runs a little behind the simulation, so that it knows where a request is going.
  const at = Math.max(0, clock - travel);
  const dots: Dot[] = [];
  const here = Object.fromEntries(MODEL_IDS.map((id) => [id, 0])) as Record<ModelId, number>;
  for (const call of sim.moving) {
    for (const leg of call.legs) if (leg.from <= at && at < leg.to) here[leg.model]++;
    if (travel === 0 || dots.length >= MOST_DOTS) continue;
    const spot = place(call, at, travel);
    if (spot) dots.push({ ...spot, id: call.id, color: CLIENT_COLOR[call.client] });
  }
  const list = MODEL_IDS.map((id) => t(TEXT.at, { n: here[id], model: modelName(id) })).join(', ');
  const trouble = active(sim.incidents, 'outage', at) ? TEXT.hangs : active(sim.incidents, 'slow', at) ? TEXT.slow : null;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t(TEXT.picture, { list })} className="mx-auto block h-auto w-full max-w-[520px]">
      {CLIENT_IDS.map((id) => (
        <line key={id} x1={BOX.client.x + BOX.client.w} x2={BOX.gate.x} y1={CLIENT_Y[id] + 17} y2={CLIENT_Y[id] + 17} stroke="rgb(160 172 255 / 0.22)" strokeWidth={1.5} />
      ))}
      {MODEL_IDS.map((id) => (
        <line key={id} x1={BOX.gate.x + BOX.gate.w} x2={BOX.model.x} y1={MODEL_Y[id] + 23} y2={MODEL_Y[id] + 23} stroke="rgb(160 172 255 / 0.22)" strokeWidth={1.5} strokeDasharray={isOpen(sim, id, at) ? '3 5' : undefined} />
      ))}

      {CLIENT_IDS.map((id) => (
        <g key={id}>
          <rect x={BOX.client.x} y={CLIENT_Y[id]} width={BOX.client.w} height={BOX.client.h} rx={8} className="fill-night-800" stroke={CLIENT_COLOR[id]} strokeOpacity={0.8} />
          <circle cx={BOX.client.x + 9} cy={CLIENT_Y[id] + 17} r={3.2} fill={CLIENT_COLOR[id]} />
          <text x={BOX.client.x + 16} y={CLIENT_Y[id] + 20.5} className="fill-ink text-[10px]">
            {t(CLIENTS[id].name)}
          </text>
        </g>
      ))}

      <rect x={BOX.gate.x} y={BOX.gate.y} width={BOX.gate.w} height={BOX.gate.h} rx={10} className="fill-night-700 stroke-fiber" strokeOpacity={0.6} />
      <text x={GATE_X} y={BOX.gate.y - 7} textAnchor="middle" className="fill-ink font-display text-[11px] font-semibold">
        {t(TEXT.gateway)}
      </text>
      <text x={GATE_X} y={BOX.gate.y + BOX.gate.h + 12} textAnchor="middle" className="fill-ink-dim text-[9.5px]">
        {t(TEXT.cache)}: {t(TEXT.answers, { n: t(num(sim.store.length)) })}
      </text>

      {(['north', 'south'] as const).map((provider) => {
        const top = MODEL_Y[`${provider}-large`];
        const troubled = provider === 'north' && trouble;
        return (
          <text key={provider} x={BOX.model.x + 2} y={top - 6} className="fill-ink font-display text-[11px] font-semibold">
            {provider === 'north' ? 'North' : 'South'}
            {troubled && <tspan className="fill-bad">{`  ${t(troubled)}`}</tspan>}
          </text>
        );
      })}
      {MODEL_IDS.map((id) => {
        const open = isOpen(sim, id, at);
        return (
          <g key={id}>
            <rect x={BOX.model.x} y={MODEL_Y[id]} width={BOX.model.w} height={BOX.model.h} rx={8} className="fill-night-800" stroke={open ? '#ffd166' : 'rgb(160 172 255 / 0.45)'} strokeDasharray={open ? '4 3' : undefined} />
            <text x={BOX.model.x + 8} y={MODEL_Y[id] + 13} className="fill-ink text-[10px]">
              {t(MODELS[id].large ? TEXT.large : TEXT.small)}
            </text>
            <text x={BOX.model.x + BOX.model.w - 7} y={MODEL_Y[id] + 13} textAnchor="end" className="fill-ink-dim font-mono text-[9px]">
              {here[id]}
            </text>
            {open && (
              <text x={BOX.model.x + 8} y={MODEL_Y[id] + 24} className="fill-warn text-[9px]">
                {t(TEXT.open)}
              </text>
            )}
          </g>
        );
      })}

      <g aria-hidden="true">
        {dots.map((dot) =>
          dot.failed ? (
            <path key={dot.id} d={`M${(dot.x - 3).toFixed(1)} ${(dot.y - 3).toFixed(1)}l6 6m0 -6l-6 6`} stroke="#ff6b6b" strokeWidth={1.8} strokeLinecap="round" />
          ) : (
            <circle key={dot.id} cx={dot.x.toFixed(1)} cy={dot.y.toFixed(1)} r={3.2} fill={dot.color} stroke="#0b1030" strokeWidth={0.8} />
          ),
        )}
      </g>
    </svg>
  );
}

const modelName = (id: ModelId) => id.replace('-', ' ');

function isOpen(sim: Sim, id: ModelId, at: number): boolean {
  const { failures, openUntil } = sim.breakers[id];
  return sim.policy.breaker && failures >= BREAKER_FAILURES && openUntil > at;
}
