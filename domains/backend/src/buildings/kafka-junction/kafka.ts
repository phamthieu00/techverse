import type { LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';

/**
 * What the Kafka command-line tools print, so every building in the junction
 * shows the same, real formats. Column layout follows `kafka-consumer-groups`
 * in Kafka 3.x: GROUP, TOPIC, CONSUMER-ID and HOST are as wide as their widest
 * value, the offset columns are fixed, and one space separates columns.
 */

export interface PartitionRow {
  topic: string;
  partition: number;
  current: number | undefined;
  logEnd: number;
  consumerId?: string;
  host?: string;
  clientId?: string;
}

const pad = (value: string, width: number) => value.padEnd(width);

/** `kafka-consumer-groups --describe --group <group>` */
export function describeGroup(group: string, rows: PartitionRow[], state: 'Stable' | 'PreparingRebalance' | 'CompletingRebalance' | 'Empty' = 'Stable'): string[] {
  const lines: string[] = [];
  if (state === 'PreparingRebalance' || state === 'CompletingRebalance') lines.push(`Warning: Consumer group '${group}' is rebalancing.`);
  if (state === 'Empty') lines.push(`Consumer group '${group}' has no active members.`);
  const consumer = (row: PartitionRow) => row.consumerId ?? '-';
  const host = (row: PartitionRow) => row.host ?? '-';
  const groupWidth = Math.max('GROUP'.length, group.length);
  const topicWidth = Math.max('TOPIC'.length, ...rows.map((row) => row.topic.length));
  const consumerWidth = Math.max('CONSUMER-ID'.length, ...rows.map((row) => consumer(row).length));
  const hostWidth = Math.max('HOST'.length, ...rows.map((row) => host(row).length));
  const line = (cells: string[]) =>
    [pad(cells[0] ?? '', groupWidth), pad(cells[1] ?? '', topicWidth), pad(cells[2] ?? '', 10), pad(cells[3] ?? '', 15), pad(cells[4] ?? '', 15), pad(cells[5] ?? '', 15), pad(cells[6] ?? '', consumerWidth), pad(cells[7] ?? '', hostWidth), cells[8] ?? ''].join(' ').trimEnd();
  lines.push('');
  lines.push(line(['GROUP', 'TOPIC', 'PARTITION', 'CURRENT-OFFSET', 'LOG-END-OFFSET', 'LAG', 'CONSUMER-ID', 'HOST', 'CLIENT-ID']));
  for (const row of rows) {
    lines.push(
      line([
        group,
        row.topic,
        String(row.partition),
        row.current === undefined ? '-' : String(row.current),
        String(row.logEnd),
        row.current === undefined ? '-' : String(row.logEnd - row.current),
        consumer(row),
        host(row),
        row.clientId ?? '-',
      ]),
    );
  }
  return lines;
}

/** `kafka-consumer-groups --describe --group <group> --state` */
export function describeState(group: string, coordinator: string, strategy: string, state: string, members: number): string[] {
  const groupWidth = Math.max('GROUP'.length, group.length);
  const coordWidth = Math.max('COORDINATOR (ID)'.length, coordinator.length);
  const line = (cells: string[]) => [pad(cells[0] ?? '', groupWidth), pad(cells[1] ?? '', coordWidth), pad(cells[2] ?? '', 20), pad(cells[3] ?? '', 20), cells[4] ?? ''].join(' ').trimEnd();
  return ['', line(['GROUP', 'COORDINATOR (ID)', 'ASSIGNMENT-STRATEGY', 'STATE', '#MEMBERS']), line([group, coordinator, strategy, state, String(members)])];
}

/** Terminal output as a state panel, one row per line, the way other buildings show it. */
export function terminal(id: string, nodeId: string | undefined, title: LocalizedText, command: string, lines: string[]): StatePanel {
  return { id, ...(nodeId ? { nodeId } : {}), title, columns: [`$ ${command}`], rows: (lines.length > 0 ? lines : ['(no output)']).map((line) => [line]) };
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

/** A UUID-shaped string from a seed, like the suffix Kafka puts on member ids. */
export function uuidFrom(seed: number): string {
  const random = seeded(seed);
  const hex = (length: number) => Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/** `14:05:02,118`-style clock for a time `seconds` after `startHour:00`. */
export function logClock(seconds: number, startHour = 14): string {
  const ms = Math.round(seconds * 1000);
  const total = Math.floor(ms / 1000);
  const h = startHour + Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)},${String(ms % 1000).padStart(3, '0')}`;
}
