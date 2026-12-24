import { useT } from '@techverse/i18n';
import type { RackUnit } from '@techverse/practice-room';
import type { Cluster } from '../cluster/cluster';
import type { Pod } from '../cluster/types';
import type { OpsLab } from '../lab';
import { labOf, type OpsRun } from './job';
import { TEXT } from './text';

const GOOD = '#3ddc97';
const WARN = '#ffd166';
const BAD = '#ff6b6b';
const AWAY = '#4fd1ff';

type NodeState = 'ready' | 'cordoned' | 'pressure' | 'lost';
const NODE_COLOR: Record<NodeState, string> = { ready: GOOD, cordoned: AWAY, pressure: WARN, lost: BAD };

export function nodeState(cluster: Cluster, name: string): NodeState {
  const node = cluster.api.get('Node', name);
  const is = (type: string) => node?.status.conditions.find((condition) => condition.type === type)?.status === 'True';
  if (!is('Ready')) return 'lost';
  if (is('DiskPressure') || is('MemoryPressure')) return 'pressure';
  return node?.spec.unschedulable ? 'cordoned' : 'ready';
}

/** The machines as the rack shows them: the bastion on top, then every node of the cluster. */
export function rackOf(run: OpsRun): RackUnit[] {
  const { cluster } = labOf(run.session);
  return [
    { id: 'bastion', name: 'bastion', light: GOOD, alarm: false },
    ...[...cluster.machines.keys()].map((name) => {
      const state = nodeState(cluster, name);
      return { id: name, name, light: NODE_COLOR[state], alarm: state === 'lost' };
    }),
  ];
}

const STUCK = new Set(['CrashLoopBackOff', 'ImagePullBackOff', 'ErrImagePull', 'CreateContainerConfigError', 'InvalidImageName']);

function podColor(cluster: Cluster, pod: Pod): string {
  if (cluster.isReady(pod)) return GOOD;
  const reasons = [...(pod.status.initContainerStatuses ?? []), ...(pod.status.containerStatuses ?? [])].map((entry) => entry.state.waiting?.reason ?? '');
  return pod.status.phase === 'Failed' || reasons.some((reason) => STUCK.has(reason)) ? BAD : WARN;
}

/** Small squares in rows, one for each thing that runs. */
function Squares({ x, y, colors }: { x: number; y: number; colors: { id: string; color: string; dim?: boolean }[] }) {
  return colors.slice(0, 28).map(({ id, color, dim }, index) => <rect key={id} x={x + (index % 7) * 11} y={y + Math.floor(index / 7) * 11} width="8" height="8" rx="2" fill={color} opacity={dim ? 0.38 : 1} />);
}

const BARS = 36;
const BAR_SECONDS = 5;

/** How many of the answers were good, in steps of five seconds, oldest first. A step without traffic is null. */
function history(cluster: Cluster): (number | null)[] {
  const sums = Array.from({ length: BARS }, () => ({ all: 0, good: 0 }));
  for (const sample of cluster.samples) {
    const back = Math.floor((cluster.now - sample.at) / 1000 / BAR_SECONDS);
    const sum = sums[BARS - 1 - back];
    if (!sum) continue;
    sum.all += sample.rps;
    if (sample.ok) sum.good += sample.rps;
  }
  return sums.map(({ all, good }) => (all === 0 ? null : good / all));
}

function Shop({ cluster, share }: { cluster: Cluster; share: string }) {
  const t = useT();
  const level = cluster.success(60) ?? 1;
  return (
    <g>
      <text x="14" y="21" fontSize="11" fontFamily="var(--font-mono)" fill="#8089c4">
        {cluster.traffic?.host ?? ''}
      </text>
      <text x="14" y="48" fontSize="25" fontWeight="700" fontFamily="var(--font-display)" fill={level >= 0.99 ? GOOD : level >= 0.9 ? WARN : BAD}>
        {share}
      </text>
      <text x="14" y="62" fontSize="10" fill="#b9c0ee">
        {t(TEXT.answers)}
      </text>
      {history(cluster).map((good, index) => {
        const x = 170 + index * 6;
        if (good === null) return <rect key={index} x={x} y="46" width="4" height="2" fill="#2b3368" />;
        const height = Math.round(good * 34);
        return (
          <g key={index}>
            {good < 1 && <rect x={x} y="14" width="4" height={34 - height} fill={BAD} />}
            <rect x={x} y={48 - height} width="4" height={height} fill={good < 1 ? '#5a639c' : GOOD} opacity={good < 1 ? 1 : 0.75} />
          </g>
        );
      })}
      <text x="384" y="62" textAnchor="end" fontSize="10" fill="#8089c4">
        {t(TEXT.lastMinutes)}
      </text>
    </g>
  );
}

function NodeBox({ lab, name, x, y, height }: { lab: OpsLab; name: string; x: number; y: number; height: number }) {
  const t = useT();
  const { cluster } = lab;
  const state = nodeState(cluster, name);
  const here = lab.session.frames.some((frame) => frame.host.id === cluster.machines.get(name)?.host.id);
  const pods = cluster.podsOn(name).filter((pod) => pod.status.phase !== 'Succeeded');
  // The pods of the shop come first and are brighter: they are what the pager is about.
  const rank = (pod: Pod) => (pod.metadata.namespace === 'shop' ? 0 : 1);
  const label = state === 'lost' ? TEXT.notReady : state === 'cordoned' ? TEXT.cordoned : null;
  return (
    <g>
      <rect x={x} y={y} width="88" height={height} rx="7" fill="#141a4a" stroke={here ? '#e3ff4f' : NODE_COLOR[state]} strokeWidth={here || state !== 'ready' ? 2 : 1} strokeOpacity={here || state !== 'ready' ? 1 : 0.45} />
      <text x={x + 7} y={y + 14} fontSize="10" fontWeight="600" fontFamily="var(--font-mono)" fill="#eef0ff">
        {name}
      </text>
      {label && (
        <text x={x + 81} y={y + height - 6} textAnchor="end" fontSize="9" fill={NODE_COLOR[state]}>
          {t(label)}
        </text>
      )}
      {height > 40 && <Squares x={x + 6} y={y + 21} colors={[...pods].sort((a, b) => rank(a) - rank(b)).map((pod) => ({ id: pod.metadata.uid, color: state === 'lost' ? '#5a639c' : podColor(cluster, pod), dim: rank(pod) === 1 }))} />}
    </g>
  );
}

/** The screen to the left: what customers get, what runs on which machine, and which alerts are firing. */
export function ClusterScreen({ run }: { run: OpsRun }) {
  const t = useT();
  const lab = labOf(run.session);
  const { cluster, docker } = lab;
  const names = [...cluster.machines.keys()];
  const planes = names.filter((name) => cluster.machines.get(name)?.role === 'control-plane');
  const workers = names.filter((name) => !planes.includes(name));
  const firing = cluster.alerts.filter((alert) => alert.firing);
  const waiting = cluster.api.list('Pod').filter((pod) => !pod.spec.nodeName && !pod.metadata.deletionTimestamp).length;
  const level = cluster.success(60) ?? 1;
  // 99.6 % is not all of it, so it must not read as 100 %.
  const share = `${level === 1 ? 100 : Math.floor(level * 1000) / 10}%`;
  const ready = names.filter((name) => nodeState(cluster, name) !== 'lost').length;
  const boxes = [...docker.boxes.values()];
  const summary = t(TEXT.summary, { share, ready, nodes: names.length, alerts: firing.length });

  return (
    <svg viewBox="0 0 400 280" className="h-full w-full" role="img" aria-label={summary}>
      <rect width="400" height="280" fill="#070b20" />
      <Shop cluster={cluster} share={share} />
      {planes.map((name, index) => (
        <NodeBox key={name} lab={lab} name={name} x={12 + index * 96} y={74} height={32} />
      ))}
      <rect x={300} y={74} width="88" height="32" rx="7" fill="#1d2463" stroke="#e3ff4f" strokeOpacity={lab.session.frames.length === 1 ? 1 : 0.4} strokeWidth="1.5" />
      <text x={307} y={88} fontSize="10" fontWeight="600" fontFamily="var(--font-mono)" fill="#eef0ff">
        bastion <tspan fill="#e3ff4f">{t(TEXT.you)}</tspan>
      </text>
      <Squares x={306} y={93} colors={boxes.slice(0, 7).map((box) => ({ id: box.id, color: box.state === 'running' ? AWAY : '#5a639c' }))} />
      {workers.map((name, index) => (
        <NodeBox key={name} lab={lab} name={name} x={12 + index * 96} y={114} height={70} />
      ))}
      {waiting > 0 && (
        <text x="388" y="200" textAnchor="end" fontSize="11" fill={WARN}>
          {t(TEXT.waiting, { count: waiting })}
        </text>
      )}
      {firing.length === 0 ? (
        <text x="14" y="222" fontSize="12" fill={GOOD}>
          {t(TEXT.calm)}
        </text>
      ) : (
        firing.slice(0, 4).map((alert, index) => (
          <g key={`${alert.name}/${alert.target}`}>
            <circle cx="18" cy={211 + index * 15} r="4" fill={alert.severity === 'critical' ? BAD : WARN} />
            <text x="28" y={215 + index * 15} fontSize="11" fill="#eef0ff">
              {alert.name}{' '}
              <tspan fontFamily="var(--font-mono)" fontSize="10" fill="#8089c4">
                {alert.target.length > 30 ? `${alert.target.slice(0, 29)}…` : alert.target}
              </tspan>
            </text>
          </g>
        ))
      )}
      {firing.length > 4 && (
        <text x="28" y="274" fontSize="10" fill="#b9c0ee">
          {t(TEXT.more, { count: firing.length - 4 })}
        </text>
      )}
    </svg>
  );
}
