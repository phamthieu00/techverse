import { LOCALES } from '@techverse/i18n';
import { describe, expect, it } from 'vitest';
import { connectionLimit, flow } from '../engine/flow';
import { catalogOf, fresh, sizeOf, specOf } from '../model/parts';
import { PART_IDS, SIDES, type PartId, type Placed, type Plan, type Side, type Zones } from '../model/plan';
import { STAGES } from '../model/stages';
import { configOf, type ConfigFile } from './index';
import { clients, memory, PER_CORE, pods, poolSize } from './net';

const plan = (side: Side, parts: Plan['parts'], zones: Zones = 1): Plan => ({ side, zones, parts });

/** Every part the side has, in a certain size and number. */
function full(side: Side, zones: Zones, place: (id: PartId) => Partial<Placed>): Plan {
  const parts = Object.fromEntries(catalogOf(side).map((id) => [id, { ...fresh(side, id), ...place(id) }]));
  return { side, zones, parts: parts as Plan['parts'] };
}

const last = (side: Side, id: PartId) => specOf(side, id)?.sizes.at(-1)?.id ?? 's';
const plans = (side: Side): Record<string, Plan> => ({
  tiny: plan(side, { app: fresh(side, 'app') }),
  medium: plan(side, { app: { size: 'm', count: 4 }, lb: fresh(side, 'lb'), db: { size: 'm', count: 1, standby: true }, cache: { size: 's', count: 1 }, cdn: fresh(side, 'cdn'), storage: fresh(side, 'storage') }, 2),
  large: full(side, 3, (id) => ({
    count: Math.min(specOf(side, id)?.most ?? 1, id === 'app' ? 12 : 2),
    ...(specOf(side, id)?.standby ? { standby: true } : {}),
    ...(specOf(side, id)?.scales ? { max: 40 } : {}),
  })),
  most: full(side, 3, (id) => ({ size: last(side, id), count: specOf(side, id)?.most ?? 1, ...(specOf(side, id)?.standby ? { standby: true } : {}) })),
});

/** A few hundred designs that nobody would draw, always the same ones. */
function odd(side: Side, howMany: number): Plan[] {
  let state = side === 'cloud' ? 7 : 3;
  const roll = (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
  return Array.from({ length: howMany }, () => {
    const parts: Partial<Record<PartId, Placed>> = {};
    for (const id of catalogOf(side)) {
      const spec = specOf(side, id);
      if (!spec || (id !== 'app' && roll(2) === 0)) continue;
      const count = 1 + roll(roll(2) === 0 ? Math.min(3, spec.most) : spec.most);
      parts[id] = {
        size: spec.sizes[roll(spec.sizes.length)].id,
        count,
        ...(spec.standby && roll(2) === 0 ? { standby: true } : {}),
        ...(spec.scales && roll(2) === 0 ? { max: Math.min(spec.most, count + 1 + roll(20)) } : {}),
      };
    }
    return { side, zones: (1 + roll(3)) as Zones, parts: parts as Plan['parts'] };
  });
}

const textOf = (design: Plan, id: PartId): string => configOf(design, id).map(({ text }) => text).join('\n');
const paths = (design: Plan, id: PartId): string[] => configOf(design, id).map(({ path }) => path);

const DOCUMENTATION = /^(203\.0\.113\.|198\.51\.100\.|192\.0\.2\.)/;
const INSIDE = /^(10\.20\.|127\.0\.0\.1$|0\.0\.0\.0$)/;

function problems(file: ConfigFile): string[] {
  const found: string[] = [];
  const lines = file.text.split('\n');
  if (/undefined|NaN|\[object|null,null/.test(file.text)) found.push('a value is missing');
  if (/[\uE000]/.test(file.text)) found.push('a mark of the template is left');
  for (const [address] of file.text.matchAll(/(?<![\w.])\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?![\w.]*\d)/g)) {
    if (!DOCUMENTATION.test(address) && !INSIDE.test(address)) found.push(`address ${address}`);
    if (address.split('.').some((part) => Number(part) > 255)) found.push(`impossible address ${address}`);
  }
  for (const line of lines) {
    if (/^\s*[#;]/.test(line)) continue;
    // A password may only come from a variable, a template or a file.
    const secret = /(?:password|passwd|secret|auth-pass|requirepass|private_?key|token)"?\s*[:=]\s*"?([^\s",]+)/i.exec(line);
    if (secret && !/^[$/{<]|^(true|1h|read|aws_|data\.|ephemeral\.|\[|jsonencode)/.test(secret[1]) && !/token\.actions|id-token|secret:shop/.test(line)) found.push(`secret in "${line.trim()}"`);
    if (/\s$/.test(line)) found.push(`space at the end of "${line}"`);
  }
  if (lines.length < 12 || lines.length > 60) found.push(`${lines.length} lines`);
  if (file.notes.length < 3 || file.notes.length > 6) found.push(`${file.notes.length} notes`);
  if (new Set(file.notes.map(({ line }) => line)).size !== file.notes.length) found.push('two notes for one line');
  for (const { line, text } of file.notes) {
    if (!lines.includes(line)) found.push(`no line "${line}"`);
    if (LOCALES.some((locale) => text[locale].trim() === '' || /undefined|NaN|[`*]{2}|`/.test(text[locale]))) found.push(`note of "${line}"`);
    if (text.en === text.vi) found.push(`not translated: "${text.en}"`);
  }
  return found.map((problem) => `${file.path}: ${problem}`);
}

const check = (design: Plan, ids: readonly PartId[]): string[] =>
  ids.flatMap((id) => {
    const files = configOf(design, id);
    if (files.length < 1 || files.length > 3) return [`${id}: ${files.length} files`];
    if (new Set(files.map(({ path }) => path)).size !== files.length) return [`${id}: two files with one name`];
    return files.flatMap(problems).map((problem) => `${id} ${problem}`);
  });

describe.each(SIDES)('the configuration, %s', (side) => {
  it.each(Object.entries(plans(side)))('is complete for the %s design', (_, design) => {
    expect(check(design, catalogOf(side))).toEqual([]);
  });

  it('is complete for designs that nobody would draw', () => {
    expect([...new Set(odd(side, 400).flatMap((design) => check(design, catalogOf(side))))]).toEqual([]);
  });

  it('knows the memory of every size that is asked for it', () => {
    for (const id of ['app', 'worker', 'db', 'cache'] as const) {
      for (const { id: size } of specOf(side, id)?.sizes ?? []) expect(memory(plan(side, { app: fresh(side, 'app'), [id]: { size, count: 1 } }), id)).toBeGreaterThan(4);
    }
  });

  it('counts connections as the engine does', () => {
    const crowded = plan(side, { app: { size: 'l', count: 40 }, lb: fresh(side, 'lb'), db: { size: 's', count: 1 }, worker: { size: 's', count: 4 } });
    const use = flow(crowded, { rps: 10 }).uses.db;
    expect(use?.unit).toBe('connections');
    expect(clients(crowded)).toBe(use?.load);
  });

  it('has the same limit for connections as the engine', () => {
    for (const standby of [false, true]) {
      for (const { id: size, cores = 0 } of specOf(side, 'db')?.sizes ?? []) {
        const text = textOf(plan(side, { app: fresh(side, 'app'), db: { size, count: 1, standby } }), 'db');
        const limit = connectionLimit(cores);
        if (side === 'onprem') expect(text).toMatch(new RegExp(`^\\s*max_connections(:| =) ${limit}$`, 'm'));
        else expect(text).toContain(`name         = "max_connections"\n    value        = "${limit}"`);
      }
    }
  });
});

it.each(SIDES)('all pods together open no more connections than the machines under them, %s', (side) => {
  const design = STAGES[4].plans[side];
  const { cpu, most } = pods(design, 'app');
  expect(poolSize(design)).toBe(cpu * PER_CORE);
  expect(most * poolSize(design)).toBeLessThanOrEqual(clients(design));
  expect(textOf(design, 'app')).toMatch(new RegExp(`DB_POOL_SIZE:? *=? *"${cpu * PER_CORE}"`));
});

it('names a real type of machine for every size in the cloud', () => {
  for (const id of catalogOf('cloud')) {
    for (const { id: size } of specOf('cloud', id)?.sizes ?? []) {
      const design = plan('cloud', { app: fresh('cloud', 'app'), [id]: { size, count: 1 } });
      for (const [, type] of configOf(design, id).map(({ text }) => text).join('\n').matchAll(/^\s*(?:instance_type|instance_class|node_type) += "([^"]+)"$/gm)) expect(type, `${id} ${size}`).toMatch(/^(db\.|cache\.)?[a-z]+\d\w*\.\w+(\.search)?$/);
    }
  }
});

it('lets the health checks of the second site in, although everybody else has to come through the filter', () => {
  const [onprem, cloud] = SIDES.map((side) => STAGES[4].plans[side]);
  expect(textOf(onprem, 'waf')).toContain('198.51.100.96/28');
  expect(textOf(cloud, 'dr')).toContain('com.amazonaws.ap-southeast-1.route53-healthchecks');
});

it('knows both database machines when there is a standby', () => {
  const design = STAGES[3].plans.onprem;
  expect(textOf(design, 'monitoring')).toContain('- 10.20.50.21:9187');
  expect(textOf(design, 'secrets')).toContain('10.20.50.11:5432,10.20.50.21:5432/shop?target_session_attrs=read-write');
});

it('shows nothing for a part that the side does not have', () => {
  const cloud = plan('cloud', { app: fresh('cloud', 'app') });
  expect(PART_IDS.filter((id) => configOf(cloud, id).length === 0)).toEqual(['line', 'power']);
});

describe('on-premises, a change of the design changes the files', () => {
  const base = plan('onprem', { app: { size: 's', count: 2 }, lb: { size: 's', count: 1 }, db: { size: 's', count: 1 } });
  const change = (parts: Partial<Plan['parts']>, zones: Zones = 1): Plan => ({ ...base, zones, parts: { ...base.parts, ...parts } });

  it('adds a line to the load balancer for each application server', () => {
    const servers = (design: Plan) => textOf(design, 'lb').match(/^ {4}server app\d+ /gm)?.length;
    expect(servers(base)).toBe(2);
    expect(servers(change({ app: { size: 's', count: 3 } }))).toBe(3);
    const many = textOf(change({ app: { size: 's', count: 40 } }), 'lb');
    expect(many).toContain('server app3 10.20.20.13:8080\n    # ... and 36 more like these\n    server app40 10.20.20.50:8080');
  });

  it('sends the load balancer to the gateways when there are some', () => {
    const design = change({ gateway: { size: 's', count: 2 } });
    expect(textOf(design, 'lb')).toContain('server gw2 10.20.10.22:8000');
    expect(textOf(design, 'lb')).not.toContain('server app');
    expect(textOf(design, 'gateway')).toContain('- target: 10.20.20.12:8080');
  });

  it('needs keepalived for the second machine', () => {
    expect(paths(base, 'lb')).toEqual(['/etc/haproxy/haproxy.cfg']);
    expect(paths(change({ lb: { size: 's', count: 2 } }), 'lb')).toEqual(['/etc/haproxy/haproxy.cfg', '/etc/keepalived/keepalived.conf']);
    expect(paths(change({ firewall: { size: 's', count: 1 } }), 'firewall')).toHaveLength(1);
    expect(paths(change({ firewall: { size: 's', count: 2 } }), 'firewall')).toHaveLength(3);
  });

  it('needs Patroni and Sentinel for a standby', () => {
    expect(paths(base, 'db')).toHaveLength(1);
    expect(paths(change({ db: { size: 's', count: 1, standby: true } }), 'db')).toContain('/etc/patroni/patroni.yml');
    expect(paths(change({ cache: { size: 's', count: 1 } }), 'cache')).toEqual(['/etc/redis/redis.conf']);
    expect(paths(change({ cache: { size: 's', count: 2, standby: true } }), 'cache')).toContain('/etc/redis/sentinel.conf');
    expect(textOf(change({ cache: { size: 's', count: 2, standby: true } }), 'cache').match(/sentinel monitor/g)).toHaveLength(2);
  });

  it('talks to a second provider over the second line', () => {
    expect(textOf(change({ line: { size: 'm', count: 1 } }), 'line')).not.toContain('64502');
    expect(textOf(change({ line: { size: 'm', count: 2 } }), 'line')).toContain('remote-as 64502');
  });

  it('gives PostgreSQL a quarter of the memory', () => {
    expect(textOf(base, 'db')).toContain('shared_buffers = 32GB');
    expect(textOf(change({ db: { size: 'l', count: 1 } }), 'db')).toContain('shared_buffers = 256GB');
  });

  it('keeps the pooler far below the limit of the database', () => {
    for (const { id: size, cores = 0 } of specOf('onprem', 'db')?.sizes ?? []) {
      const pool = /default_pool_size = (\d+)/.exec(textOf(change({ db: { size, count: 1 } }), 'pooler'));
      expect(Number(pool?.[1]) * 2).toBeLessThan(connectionLimit(cores) / 2);
    }
  });

  it('tells the application about every part that it can use', () => {
    const env = (design: Plan) => textOf(design, 'app');
    expect(env(base)).toContain('DB_HOST=10.20.50.11');
    expect(env(base)).toContain(`DB_POOL_SIZE=${(sizeOf(base, 'app').cores ?? 0) * PER_CORE}`);
    expect(env(base)).not.toMatch(/CACHE_|QUEUE_|SEARCH_/);
    expect(env(change({ cache: { size: 's', count: 1 }, queue: { size: 's', count: 1 }, search: { size: 's', count: 1 }, pooler: { size: 's', count: 1 } }))).toMatch(/DB_HOST=10\.20\.40\.61[^]*CACHE_NODES[^]*SEARCH_NODES[^]*QUEUE_BROKERS/);
  });

  it('runs the application in Kubernetes once there is a cluster', () => {
    const design = change({ cluster: { size: 's', count: 1 }, app: { size: 's', count: 4 } }, 3);
    const text = textOf(design, 'app');
    for (const kind of ['Deployment', 'HorizontalPodAutoscaler', 'PodDisruptionBudget']) expect(text).toContain(`kind: ${kind}`);
    expect(text).toContain('maxReplicas: 28');
    expect(textOf(design, 'cluster')).toContain('kubectl label node app3 pool=web topology.kubernetes.io/zone=room-3');
  });

  it('warns about the part that gives way first', () => {
    const design = change({ line: { size: 'l', count: 1 } });
    expect(textOf(design, 'monitoring')).toContain('alert: NearTheLimit');
    expect(textOf(change({ power: { size: 'ups', count: 1 } }), 'power')).toContain('stop-workers');
    expect(textOf(change({ power: { size: 'generator', count: 1 } }), 'power')).toContain('generator-failed');
  });
});

describe('in the cloud, a change of the design changes the files', () => {
  const base = plan('cloud', { app: { size: 'm', count: 2 }, lb: { size: 's', count: 1 }, db: { size: 'm', count: 1 } });
  const change = (parts: Partial<Plan['parts']>, zones: Zones = 1): Plan => ({ ...base, zones, parts: { ...base.parts, ...parts } });

  it('adds subnets with each zone', () => {
    const subnets = (zones: Zones) => textOf(change({}, zones), 'firewall').match(/^ {4}[abc] = "10\.20\.\d+\.0\/\d+"$/gm)?.length;
    // The load balancer and the database want two zones, whatever the servers do.
    expect([subnets(1), subnets(2), subnets(3)]).toEqual([5, 6, 9]);
  });

  it('lets the autoscaler work only when it may add something', () => {
    expect(textOf(base, 'app')).not.toContain('TargetTrackingScaling');
    const text = textOf(change({ app: { size: 'l', count: 2, max: 9 } }), 'app');
    expect(text).toMatch(/instance_type\s+= "m7g\.2xlarge"/);
    expect(text).toMatch(/min_size\s+= 2\n\s+max_size\s+= 9/);
    expect(text).toMatch(/target_value = 60/);
  });

  it('takes the standby, the shards and the replicas from the design', () => {
    expect(textOf(base, 'db')).toMatch(/multi_az\s+= false/);
    expect(textOf(change({ db: { size: 'm', count: 3, standby: true } }), 'db')).toMatch(/toset\(\["1", "2", "3"\]\)[^]*multi_az\s+= true/);
    expect(textOf(change({ replica: { size: 's', count: 2 } }, 2), 'replica')).toContain('read2 = "ap-southeast-1b"');
  });

  it('copies the backup only when the design says so', () => {
    expect(textOf(change({ backup: { size: 'near', count: 1 } }), 'backup')).not.toContain('copy_action');
    expect(textOf(change({ backup: { size: 'far', count: 1 } }), 'backup')).toContain('copy_action');
  });

  it('chooses the gateway by its size', () => {
    expect(textOf(change({ gateway: { size: 'managed', count: 1 } }), 'gateway')).toContain('aws_apigatewayv2_api');
    expect(textOf(change({ gateway: { size: 'own', count: 3 } }), 'gateway')).toMatch(/desired_capacity\s+= 3[^]*_format_version/);
  });

  it('opens only the doors that the design needs', () => {
    expect(textOf(base, 'firewall')).toContain('app_db');
    expect(textOf(base, 'firewall')).not.toContain('app_cache');
    expect(textOf(change({ cache: { size: 's', count: 1 } }), 'firewall')).toContain('app_cache');
  });
});
