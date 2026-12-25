/**
 * Link-state routing in four routers: every router holds the same map (the
 * LSDB) and runs Dijkstra on it with itself as the root. Between a failure and
 * the moment every router has recomputed, routers can hold different maps;
 * `walk` forwards a packet over such mixed tables and finds black holes and loops.
 */
export interface Edge {
  a: string;
  b: string;
  cost: number;
}

export const ROUTERS = ['r1', 'r2', 'r3', 'r4'] as const;
export type RouterId = (typeof ROUTERS)[number];

export const MAP: Edge[] = [
  { a: 'r1', b: 'r2', cost: 10 },
  { a: 'r1', b: 'r3', cost: 10 },
  { a: 'r2', b: 'r3', cost: 10 },
  { a: 'r2', b: 'r4', cost: 10 },
  { a: 'r3', b: 'r4', cost: 100 },
];

export const without = (map: Edge[], a: string, b: string) => map.filter((edge) => !((edge.a === a && edge.b === b) || (edge.a === b && edge.b === a)));

export interface Spf {
  cost: number;
  path: string[];
}

/** Dijkstra from one router. Ties go to the router name, so the result is deterministic. */
export function spf(map: Edge[], root: string): Record<string, Spf> {
  const done: Record<string, Spf> = {};
  const open: Record<string, Spf> = { [root]: { cost: 0, path: [root] } };
  for (;;) {
    const [id, best] = Object.entries(open).sort(([a, left], [b, right]) => left.cost - right.cost || a.localeCompare(b))[0] ?? [];
    if (id === undefined || best === undefined) return done;
    delete open[id];
    done[id] = best;
    for (const edge of map) {
      const other = edge.a === id ? edge.b : edge.b === id ? edge.a : undefined;
      if (other === undefined || done[other]) continue;
      const cost = best.cost + edge.cost;
      const known = open[other];
      if (!known || cost < known.cost) open[other] = { cost, path: [...best.path, other] };
    }
  }
}

export const nextHop = (map: Edge[], from: string, to: string) => spf(map, from)[to]?.path[1];

/** Forwards a packet while each router uses its own map. `real` is what the links really are. */
export function walk(maps: Record<string, Edge[]>, real: Edge[], from: string, to: string): { hops: string[]; outcome: 'delivered' | 'black-hole' | 'loop' } {
  const hops = [from];
  for (let at = from; at !== to; ) {
    const next = nextHop(maps[at] ?? [], at, to);
    if (next === undefined || !real.some((edge) => (edge.a === at && edge.b === next) || (edge.a === next && edge.b === at))) return { hops, outcome: 'black-hole' };
    const seen = hops.includes(next);
    hops.push(next);
    if (seen) return { hops, outcome: 'loop' };
    at = next;
  }
  return { hops, outcome: 'delivered' };
}

/** OSPF defaults on broadcast and point-to-point links, and FRR’s default BFD session. */
export const TIMERS = { hello: 10, dead: 40, bfdIntervalMs: 300, bfdMultiplier: 3 } as const;
