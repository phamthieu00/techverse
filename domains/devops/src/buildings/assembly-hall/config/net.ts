import type { LocalizedText } from '@techverse/i18n';
import { connectionLimit, flow, limitOf } from '../engine/flow';
import { PARTS, sizeOf, type LoadUnit } from '../model/parts';
import { has, type PartId, type Plan } from '../model/plan';

/** Names, addresses and the numbers that several files have to agree on. */

export const SITE = 'paperboat.example';
export const INTERNAL = 'int.paperboat.example';
export const RELEASE = '1.42.0';

/** Public addresses, all from the ranges reserved for documentation. */
export const PUBLIC = {
  prefix: '203.0.113.0/24',
  segment: '203.0.113.0/27',
  router: '203.0.113.1',
  firewall: '203.0.113.2',
  web: '203.0.113.10',
  files: '203.0.113.20',
  vpn: '203.0.113.30',
  /** Where the CDN and the scrubbing service answer. */
  edge: '198.51.100.80',
  /** From where they fetch. */
  scrubbing: ['198.51.100.128/26', '198.51.100.192/26'],
  /** From where the DNS provider looks whether the shop answers. */
  checks: '198.51.100.96/28',
  second: '198.51.100.10',
} as const;

/** One network per tier. The firewall routes between them. */
export const NET = {
  edge: '10.20.10.0/24',
  app: '10.20.20.0/24',
  worker: '10.20.30.0/24',
  data: '10.20.40.0/24',
  db: '10.20.50.0/24',
  ops: '10.20.60.0/24',
  vpn: '10.20.90.0/24',
  services: '10.20.112.0/20',
  pods: '10.20.128.0/17',
} as const;

export const IP = {
  /** The address the load balancers share. */
  vip: '10.20.10.10',
  lb: (n: number) => `10.20.10.${10 + n}`,
  gateway: (n: number) => `10.20.10.${20 + n}`,
  app: (n: number) => `10.20.20.${10 + n}`,
  worker: (n: number) => `10.20.30.${10 + n}`,
  cache: (shard: number, copy: 1 | 2 = 1) => `10.20.40.${(copy === 1 ? 20 : 40) + shard}`,
  pooler: (n: number) => `10.20.40.${60 + n}`,
  search: (n: number) => `10.20.40.${70 + n}`,
  broker: (n: number) => `10.20.40.${100 + n}`,
  files: '10.20.40.110',
  db: (shard: number, copy: 1 | 2 = 1) => `10.20.50.${(copy === 1 ? 10 : 20) + shard}`,
  replica: (shard: number, n: number) => `10.20.50.${100 + (shard - 1) * 10 + n}`,
  bastion: '10.20.60.5',
  monitoring: '10.20.60.11',
  backup: '10.20.60.21',
  vault: (n: number) => `10.20.60.${40 + n}`,
  etcd: (n: number) => `10.20.60.${50 + n}`,
  sentinel: (n: number) => `10.20.60.${60 + n}`,
  control: (n: number) => `10.20.60.${70 + n}`,
  /** The database of the second site. */
  second: (shard: number) => `10.20.100.${10 + shard}`,
} as const;

export const count = (plan: Plan, id: PartId): number => plan.parts[id]?.count ?? 0;
/** With an autoscaler: as many as it may start. */
export const most = (plan: Plan, id: PartId): number => plan.parts[id]?.max ?? count(plan, id);
export const cores = (plan: Plan, id: PartId): number => sizeOf(plan, id).cores ?? 1;

/** Gigabytes of memory, as the catalogue says in the name of the size. */
export function memory(plan: Plan, id: PartId): number {
  const found = /([\d.]+) (GB|TB)/.exec(sizeOf(plan, id).label.en);
  return found ? Number(found[1]) * (found[2] === 'TB' ? 1024 : 1) : 4;
}

/** The type of the machine in the name of the size: 'm7g.large', also out of 'Kong on m7g.large'. */
export function instance(plan: Plan, id: PartId): string {
  const words = sizeOf(plan, id).label.en.split(' ');
  return words.find((word) => /^[a-z]\w*\.\w+/.test(word)) ?? words[0];
}

/** Rooms and zones are filled in turn. */
export const room = (plan: Plan, n: number): number => ((n - 1) % plan.zones) + 1;

/** Connections to the database that an application keeps open for each core. The same number as in `flow`. */
export const PER_CORE = 5;
/** All connections that applications and workers may open together. */
export const clients = (plan: Plan): number =>
  (most(plan, 'app') * cores(plan, 'app') + (has(plan, 'worker') ? most(plan, 'worker') * cores(plan, 'worker') : 0)) * PER_CORE;

/** Without a database server, PostgreSQL runs on the application server. */
export const dbCores = (plan: Plan): number => cores(plan, has(plan, 'db') ? 'db' : 'app');
export const dbMemory = (plan: Plan): number => (has(plan, 'db') ? memory(plan, 'db') : memory(plan, 'app') / 2);
export const dbLimit = (plan: Plan): number => connectionLimit(dbCores(plan));
export const shards = (plan: Plan, id: 'db' | 'cache'): number => Math.max(1, count(plan, id));

/** Enough partitions for twice as many workers as there are now, in steps of twelve. */
export const partitions = (plan: Plan): number => Math.max(12, Math.ceil((most(plan, 'worker') * 2) / 12) * 12);

/** Kubernetes: how many pods of the application, or of the worker, the machines have room for. */
export function pods(plan: Plan, id: 'app' | 'worker'): { cpu: number; memory: number; least: number; most: number } {
  const available = cores(plan, id);
  const cpu = available <= 4 ? 1 : 2;
  const each = Math.max(1, Math.floor((available - 0.5) / cpu));
  const top = each * most(plan, id);
  return { cpu, memory: cpu * 2, least: Math.min(top, Math.max(2, count(plan, id))), most: top };
}

/** Connections that one copy of the application keeps open: a pod in a cluster, a whole machine without one. */
export const poolSize = (plan: Plan): number => (has(plan, 'cluster') ? pods(plan, 'app').cpu : cores(plan, 'app')) * PER_CORE;

export interface Weakest {
  id: PartId;
  /** What it can take, in `unit`. */
  capacity: number;
  unit: LoadUnit;
  /** Requests per second at which it gives way. */
  rps: number;
}

/** The part that gives way first. When nothing does, the application is watched. */
export function weakest(plan: Plan): Weakest {
  const { rps, first } = limitOf(plan);
  const uses = flow(plan, { rps: Math.max(1, rps) }).uses;
  const id = first ?? 'app';
  return { id, capacity: uses[id]?.capacity ?? 0, unit: uses[id]?.unit ?? 'cores', rps };
}

/** The name of a part in the middle of a sentence: with a small first letter, unless it is a proper name. */
export const called = (id: PartId): LocalizedText => {
  const { en, vi } = PARTS[id].name;
  const small = (text: string) => (/^[A-Z][a-z]/.test(text) && id !== 'cluster' ? text[0].toLowerCase() + text.slice(1) : text);
  return { en: small(en), vi: small(vi) };
};

/** A number as it is written in both languages: 1,000 and 1.000. */
export const num = (value: number): LocalizedText => ({ en: value.toLocaleString('en-US'), vi: value.toLocaleString('vi-VN') });
