import type { LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * What `redis-cli` prints for a reply, and a seeded PRNG for the few places
 * where the depot needs varied but repeatable data.
 */

export type Reply = null | number | string | Reply[] | { status: string } | { error: string };

/** One reply as `redis-cli` shows it in a terminal: `(integer) 3`, `(nil)`, numbered arrays. */
export function cli(reply: Reply): string[] {
  if (reply === null) return ['(nil)'];
  if (typeof reply === 'number') return [`(integer) ${reply}`];
  if (typeof reply === 'string') return [JSON.stringify(reply)];
  if (Array.isArray(reply)) {
    if (reply.length === 0) return ['(empty array)'];
    const width = String(reply.length).length;
    return reply.flatMap((item, index) => {
      const label = `${String(index + 1).padStart(width)}) `;
      const [first = '', ...rest] = cli(item);
      return [`${label}${first}`, ...rest.map((line) => `${' '.repeat(label.length)}${line}`)];
    });
  }
  if ('status' in reply) return [reply.status];
  return [`(error) ${reply.error}`];
}

/** The reply on one line, for step titles: `(integer) 3`, `1) "OK" 2) (integer) 1`. */
export function cliInline(reply: Reply): string {
  return cli(reply).map((line) => line.trim()).join(' ');
}

/** Terminal output as a state panel, one row per line, the way other buildings show it. */
export function terminal(id: string, nodeId: string, title: LocalizedText, command: string, lines: string[]): StatePanel {
  return { id, nodeId, title, columns: [command], rows: (lines.length > 0 ? lines : ['(no output)']).map((line) => [line]) };
}

/** mulberry32: a tiny deterministic generator returning floats in [0, 1). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A lowercase hex id of `length` characters drawn from `random`. */
export function hexId(random: () => number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += Math.floor(random() * 16).toString(16);
  return out;
}
