import { useT } from '@techverse/i18n';
import { connect, listeners } from '../../../range/services';
import type { JobRun } from '../jobs/types';
import { TEXT } from './text';

export type HostLight = 'steady' | 'open' | 'broken' | 'repaired';
export const LIGHT_COLOR: Record<HostLight, string> = { steady: '#3ddc97', open: '#ffd166', broken: '#ff6b6b', repaired: '#4fd1ff' };

/** The state of one machine, as its lights in the rack show it. */
export function hostLight(run: JobRun, id: string): HostLight {
  if (id !== run.job.target) return 'steady';
  if (run.finished) return 'repaired';
  if (run.phase === 'attack') return 'open';
  const repairs = run.job.objectives.filter((objective) => objective.phase === 'defend' && !objective.final);
  return run.phase === 'defend' && repairs.every((objective) => run.isDone(objective.id)) ? 'repaired' : 'broken';
}

const SPOTS: Record<string, { x: number; y: number }> = { workbench: { x: 84, y: 150 }, shop: { x: 300, y: 80 }, backup: { x: 300, y: 216 } };

/** The screen to the left: which machines are known, what can be reached, and where the learner is logged in. */
export function NetworkScreen({ run }: { run: JobRun }) {
  const t = useT();
  const { world, frames } = run.session;
  const mapping = run.phases[0] === 'attack' && run.phase === 'attack';
  const bench = world.hosts.get('workbench');
  const here = frames[frames.length - 1];
  const facts = [...world.facts];

  return (
    <svg viewBox="0 0 400 280" className="h-full w-full" role="img" aria-label={t(TEXT.network)}>
      <rect width="400" height="280" fill="#070b20" />
      {Array.from({ length: 9 }, (_, i) => (
        <path key={i} d={`M${i * 50} 0V280M0 ${i * 50}H400`} stroke="rgba(160,172,255,0.07)" />
      ))}
      {[...world.hosts.values()].map((host) => {
        const spot = SPOTS[host.id];
        if (!spot || !bench || host.id === 'workbench') return null;
        const known = !mapping || facts.some((fact) => fact.includes(`:${host.id}`)) || frames.some((frame) => frame.host === host);
        const inside = frames.some((frame) => frame.host === host);
        const color = LIGHT_COLOR[hostLight(run, host.id)];
        const ports = mapping
          ? facts.flatMap((fact) => (fact.startsWith(`scan:${host.id}:`) ? [Number(fact.split(':')[2])] : [])).sort((a, b) => a - b)
          : listeners(host).map((listener) => listener.port).filter((port) => connect(world, bench, host.ip, port).state === 'open');
        return (
          <g key={host.id} opacity={known ? 1 : 0.45}>
            <path d={`M${SPOTS.workbench.x + 34} ${SPOTS.workbench.y}L${spot.x - 40} ${spot.y}`} stroke={inside ? color : 'rgba(160,172,255,0.35)'} strokeWidth={inside ? 3 : 1.5} strokeDasharray={inside ? undefined : '5 6'} />
            <rect x={spot.x - 40} y={spot.y - 26} width="80" height="52" rx="10" fill="#141a4a" stroke={known ? color : '#5a639c'} strokeWidth="2" />
            <text x={spot.x} y={spot.y - 3} textAnchor="middle" fontSize="14" fontWeight="600" fill="#eef0ff">
              {known ? host.name : '?'}
            </text>
            <text x={spot.x} y={spot.y + 14} textAnchor="middle" fontSize="10" fontFamily="var(--font-mono)" fill="#b9c0ee">
              {known ? host.ip : t(TEXT.unknown)}
            </text>
            {known && (
              <text x={spot.x} y={spot.y + 42} textAnchor="middle" fontSize="11" fill="#b9c0ee">
                {t(mapping ? TEXT.found : TEXT.reachable)}: <tspan fontFamily="var(--font-mono)" fill="#7df9c9">{ports.length > 0 ? ports.join(' ') : t(TEXT.none)}</tspan>
              </text>
            )}
          </g>
        );
      })}
      <rect x={SPOTS.workbench.x - 46} y={SPOTS.workbench.y - 26} width="80" height="52" rx="10" fill="#1d2463" stroke="#e3ff4f" strokeWidth="2" />
      <text x={SPOTS.workbench.x - 6} y={SPOTS.workbench.y - 3} textAnchor="middle" fontSize="14" fontWeight="600" fill="#eef0ff">
        {t(TEXT.you)}
      </text>
      <text x={SPOTS.workbench.x - 6} y={SPOTS.workbench.y + 14} textAnchor="middle" fontSize="10" fontFamily="var(--font-mono)" fill="#b9c0ee">
        {bench?.ip}
      </text>
      <text x="16" y="26" fontSize="12" fontFamily="var(--font-mono)" fill="#8089c4">
        {world.scope}
      </text>
      <text x="16" y="264" fontSize="12" fill="#b9c0ee">
        {t(TEXT.loggedIn, { user: `${here.user}@${here.host.name}` })}
      </text>
    </svg>
  );
}
