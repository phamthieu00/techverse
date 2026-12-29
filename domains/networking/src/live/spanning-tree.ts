/**
 * Which ports have to stay closed so that no circle is left. This is the result
 * Spanning Tree arrives at, worked out in one go: the first switch that is
 * there becomes the root, every other switch keeps its cheapest way to it, and
 * of the two ends of any cable left over the one further from the root closes.
 * A switch with Spanning Tree off closes nothing.
 */

export interface TreeLink<P extends string = string> {
  a: P;
  b: P;
}

export interface TreeRules<P extends string> {
  /** All switches in order of priority. */
  switches: readonly string[];
  guarded(id: string): boolean;
  price(link: TreeLink<P>): number;
  /** Decides between two ports of one switch that are equally good. */
  order(port: P): number;
}

const ownerOf = (port: string): string => port.slice(0, port.indexOf(':'));

function compare(left: number[], right: number[]): number {
  const index = left.findIndex((value, at) => value !== right[at]);
  return index < 0 ? 0 : left[index] - right[index];
}

export function closedPorts<P extends string>(links: readonly TreeLink<P>[], { switches, guarded, price, order }: TreeRules<P>): Set<P> {
  const ranks = new Map(switches.map((id, index) => [id, index]));
  const rank = (id: string) => ranks.get(id) ?? switches.length;
  const inner = links.filter(({ a, b }) => ownerOf(a) !== ownerOf(b));

  const cost = new Map<string, number>();
  const wayUp = new Map<string, TreeLink<P>>();
  for (const root of switches) {
    if (cost.has(root)) continue;
    cost.set(root, 0);
    // Offers travel one switch further in every round, until nobody hears of a better one.
    for (let round = 0, better = true; better && round < switches.length; round += 1) {
      better = false;
      for (const link of inner) {
        for (const [near, far] of [[link.a, link.b], [link.b, link.a]]) {
          const [from, to] = [ownerOf(near), ownerOf(far)];
          const base = cost.get(from);
          // A root has a price and no way up, and it stays that way.
          if (base === undefined || (cost.has(to) && !wayUp.has(to))) continue;
          const offer = [base + price(link), rank(from), order(near)];
          const current = wayUp.get(to);
          if (current === link) {
            // The same way, but the switch above has found a shorter one since.
            if (cost.get(to) !== offer[0]) {
              cost.set(to, offer[0]);
              better = true;
            }
            continue;
          }
          const currentNear = current ? (ownerOf(current.a) === to ? current.b : current.a) : undefined;
          const held = current && currentNear ? [(cost.get(ownerOf(currentNear)) ?? 0) + price(current), rank(ownerOf(currentNear)), order(currentNear)] : undefined;
          if (held && compare(offer, held) >= 0) continue;
          wayUp.set(to, link);
          cost.set(to, offer[0]);
          better = true;
        }
      }
    }
  }

  const closed = new Set<P>();
  for (const link of links) {
    const [a, b] = [ownerOf(link.a), ownerOf(link.b)];
    if (a !== b && (wayUp.get(a) === link || wayUp.get(b) === link)) continue;
    const aCloser = compare([cost.get(a) ?? 0, rank(a), order(link.a)], [cost.get(b) ?? 0, rank(b), order(link.b)]) < 0;
    const [near, far] = aCloser ? [link.a, link.b] : [link.b, link.a];
    if (guarded(ownerOf(far))) closed.add(far);
    else if (guarded(ownerOf(near))) closed.add(near);
  }
  return closed;
}
