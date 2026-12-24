/**
 * A small, deterministic model of how Terraform turns configuration into API
 * calls: a state file that maps resource addresses to real object IDs, a
 * refresh that reads those objects back, a plan that diffs configuration
 * against refreshed state, and an apply that calls a fake AWS. `moved` and
 * `import` blocks, `create_before_destroy` and `prevent_destroy` behave the
 * way Terraform 1.5+ documents them.
 *
 * Simplifications, on purpose: only the attributes the stories need are
 * modelled (the rest are counted as "unchanged attributes hidden"), lists are
 * printed on one line where Terraform would print one element per line, every
 * apply runs its operations one after another in a fixed order instead of a
 * parallel graph walk, and the fake AWS enforces only the rules the stories
 * depend on (unique names, security groups in use cannot be deleted).
 */

// --- Stable identifiers -------------------------------------------------------------

/** FNV-1a in rounds: stable hex of any length. Not a real hash function. */
export function hex(text: string, length: number): string {
  let out = '';
  for (let round = 0; out.length < length; round += 1) {
    let h = (0x811c9dc5 ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 13;
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return out.slice(0, length);
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function upper(text: string, length: number): string {
  return hex(text, length * 2)
    .match(/../g)
    ?.map((pair) => BASE32[parseInt(pair, 16) % 32])
    .join('') ?? '';
}

// --- Values, configuration and state ---------------------------------------------------

export type Value = string | number | boolean | string[];
export type Attrs = Record<string, Value>;

/** What Terraform prints for a value it will only learn from the API response. */
export const UNKNOWN = '(known after apply)';

export interface Lifecycle {
  createBeforeDestroy?: boolean;
  preventDestroy?: boolean;
}

export interface ResourceBlock {
  /** `aws_security_group.db`, `module.database.aws_db_instance.this` */
  address: string;
  /** Arguments as written. `${aws_security_group.db.id}` is a reference. */
  attrs: Attrs;
  lifecycle?: Lifecycle;
}

export interface MovedBlock {
  from: string;
  to: string;
}

export interface ImportBlock {
  to: string;
  id: string;
}

export interface Config {
  resources: ResourceBlock[];
  moved?: MovedBlock[];
  imports?: ImportBlock[];
}

export interface StateResource {
  address: string;
  type: string;
  id: string;
  attrs: Attrs;
}

export interface StateFile {
  version: 4;
  terraform_version: string;
  serial: number;
  lineage: string;
  resources: StateResource[];
}

export const TF_VERSION = '1.11.4';

export function typeOf(address: string): string {
  const parts = address.split('.');
  return parts[parts.length - 2] ?? '';
}

export function nameOf(address: string): string {
  const parts = address.split('.');
  return parts[parts.length - 1] ?? '';
}

export function cloneState(state: StateFile): StateFile {
  return { ...state, resources: state.resources.map((r) => ({ ...r, attrs: { ...r.attrs } })) };
}

export function emptyState(lineage: string): StateFile {
  return { version: 4, terraform_version: TF_VERSION, serial: 0, lineage, resources: [] };
}

/** A lineage looks like a UUID and never changes for the life of a state. */
export function lineageOf(seed: string): string {
  const h = hex(`lineage:${seed}`, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// --- The fake AWS -------------------------------------------------------------------------

export interface CloudObject {
  type: string;
  id: string;
  attrs: Attrs;
}

export interface Cloud {
  objects: CloudObject[];
  /** How many objects were ever created: seeds new IDs. */
  created: number;
}

export function newCloud(): Cloud {
  return { objects: [], created: 0 };
}

export function cloneCloud(cloud: Cloud): Cloud {
  return { created: cloud.created, objects: cloud.objects.map((o) => ({ ...o, attrs: { ...o.attrs } })) };
}

interface Schema {
  /** Arguments whose change makes the provider plan a replacement (ForceNew). */
  forceNew: string[];
  /** Attributes only the API can tell: shown as (known after apply) on create. */
  computed: string[];
  /** Optional + computed arguments: left out of the config, they come from the API. */
  optionalComputed: string[];
  /** Attributes the real provider tracks that this model leaves out. */
  hidden: number;
  /** Which attribute `terraform import` takes as the ID, if not the object ID. */
  importKey?: string;
  seconds: { create: string; update: string; destroy: string };
}

const SCHEMAS: Record<string, Schema> = {
  aws_security_group: {
    forceNew: ['name', 'name_prefix', 'description', 'vpc_id'],
    computed: ['arn', 'id'],
    optionalComputed: ['name'],
    hidden: 5,
    seconds: { create: '2s', update: '1s', destroy: '1s' },
  },
  aws_instance: {
    forceNew: ['ami', 'subnet_id'],
    computed: ['arn', 'id', 'public_ip'],
    optionalComputed: [],
    hidden: 31,
    seconds: { create: '13s', update: '1m4s', destroy: '41s' },
  },
  aws_db_instance: {
    forceNew: ['engine', 'db_subnet_group_name'],
    computed: ['arn', 'endpoint', 'id'],
    optionalComputed: [],
    hidden: 52,
    importKey: 'identifier',
    seconds: { create: '4m12s', update: '32s', destroy: '5m3s' },
  },
  aws_s3_bucket: {
    forceNew: ['bucket'],
    computed: ['arn', 'id'],
    optionalComputed: [],
    hidden: 11,
    importKey: 'bucket',
    seconds: { create: '1s', update: '1s', destroy: '1s' },
  },
  aws_wafv2_ip_set: {
    forceNew: ['name', 'scope'],
    computed: ['arn', 'id'],
    optionalComputed: [],
    hidden: 4,
    seconds: { create: '1s', update: '1s', destroy: '1s' },
  },
};

function schemaOf(type: string): Schema {
  const schema = SCHEMAS[type];
  if (!schema) throw new Error(`no schema for ${type}`);
  return schema;
}

function newIdFor(type: string, seed: string): string {
  switch (type) {
    case 'aws_security_group':
      return `sg-0${hex(seed, 16)}`;
    case 'aws_instance':
      return `i-0${hex(seed, 16)}`;
    case 'aws_db_instance':
      return `db-${upper(seed, 26)}`;
    case 'aws_wafv2_ip_set':
      return `${hex(seed, 8)}-${hex(`${seed}b`, 4)}-4${hex(`${seed}c`, 3)}-a${hex(`${seed}d`, 3)}-${hex(`${seed}e`, 12)}`;
    default:
      return seed;
  }
}

/** The values only AWS can tell, filled in on create. */
function computedFor(type: string, id: string, attrs: Attrs, seq: number): Attrs {
  switch (type) {
    case 'aws_security_group': {
      const out: Attrs = { arn: `arn:aws:ec2:eu-central-1:210987654321:security-group/${id}` };
      if (typeof attrs.name_prefix === 'string' && attrs.name === undefined) {
        out.name = `${attrs.name_prefix}2026122214031${String(seq).padStart(3, '0')}${String(seq).padStart(10, '0')}`;
      }
      return out;
    }
    case 'aws_instance': {
      const h = hex(`ip:${id}`, 4);
      return { arn: `arn:aws:ec2:eu-central-1:210987654321:instance/${id}`, public_ip: `18.184.${parseInt(h.slice(0, 2), 16)}.${parseInt(h.slice(2, 4), 16)}` };
    }
    case 'aws_db_instance':
      return { arn: `arn:aws:rds:eu-central-1:210987654321:db:${String(attrs.identifier)}`, endpoint: `${String(attrs.identifier)}.c9x2k4hq7n1v.eu-central-1.rds.amazonaws.com:5432` };
    case 'aws_s3_bucket':
      return { arn: `arn:aws:s3:::${String(attrs.bucket)}` };
    case 'aws_wafv2_ip_set':
      return { arn: `arn:aws:wafv2:eu-central-1:210987654321:regional/ipset/${String(attrs.name)}/${id}` };
    default:
      return {};
  }
}

export function findObject(cloud: Cloud, type: string, id: string): CloudObject | undefined {
  return cloud.objects.find((o) => o.type === type && o.id === id);
}

function references(obj: CloudObject, id: string): boolean {
  return Object.values(obj.attrs).some((v) => (Array.isArray(v) ? v.includes(id) : v === id));
}

type CloudResult = { ok: true; object: CloudObject } | { ok: false; error: string[] };

/** CreateSecurityGroup, CreateDBInstance, … with the conflicts AWS really reports. */
export function cloudCreate(cloud: Cloud, type: string, attrs: Attrs): CloudResult {
  const live = cloud.objects.filter((o) => o.type === type);
  switch (type) {
    case 'aws_security_group':
      if (typeof attrs.name === 'string' && live.some((o) => o.attrs.name === attrs.name && o.attrs.vpc_id === attrs.vpc_id)) {
        return { ok: false, error: [`creating Security Group (${attrs.name}): operation error EC2: CreateSecurityGroup, https response error StatusCode: 400, api error InvalidGroup.Duplicate: The security group '${attrs.name}' already exists for VPC '${String(attrs.vpc_id)}'`] };
      }
      break;
    case 'aws_db_instance':
      if (live.some((o) => o.attrs.identifier === attrs.identifier)) {
        return { ok: false, error: [`creating RDS DB Instance (${String(attrs.identifier)}): operation error RDS: CreateDBInstance, https response error StatusCode: 400, api error DBInstanceAlreadyExists: DB instance already exists`] };
      }
      break;
    case 'aws_s3_bucket':
      if (live.some((o) => o.attrs.bucket === attrs.bucket)) {
        return { ok: false, error: [`creating S3 Bucket (${String(attrs.bucket)}): operation error S3: CreateBucket, https response error StatusCode: 409, api error BucketAlreadyOwnedByYou: Your previous request to create the named bucket succeeded and you already own it.`] };
      }
      break;
    case 'aws_wafv2_ip_set':
      if (live.some((o) => o.attrs.name === attrs.name && o.attrs.scope === attrs.scope)) {
        return { ok: false, error: [`creating WAFv2 IPSet (${String(attrs.name)}): operation error WAFV2: CreateIPSet, https response error StatusCode: 400, WAFDuplicateItemException: AWS WAF couldn't perform the operation because some resource in your request is a duplicate of an existing one.`] };
      }
      break;
  }
  cloud.created += 1;
  const id = type === 'aws_s3_bucket' ? String(attrs.bucket) : newIdFor(type, `${type}:${cloud.created}:${JSON.stringify(attrs)}`);
  const object: CloudObject = { type, id, attrs: { ...attrs, ...computedFor(type, id, attrs, cloud.created) } };
  cloud.objects.push(object);
  return { ok: true, object };
}

export function cloudUpdate(object: CloudObject, attrs: Attrs): void {
  Object.assign(object.attrs, attrs);
}

/** Delete calls. A security group still attached to something cannot go. */
export function cloudDelete(cloud: Cloud, object: CloudObject): { ok: true } | { ok: false; error: string[] } {
  if (object.type === 'aws_security_group') {
    const user = cloud.objects.find((o) => o !== object && references(o, object.id));
    if (user) {
      return { ok: false, error: [`deleting Security Group (${object.id}): operation error EC2: DeleteSecurityGroup, https response error StatusCode: 400, api error DependencyViolation: resource ${object.id} has a dependent object`] };
    }
  }
  // The provider waits until the object is really gone (minutes, for RDS) before it reports success.
  cloud.objects = cloud.objects.filter((o) => o !== object);
  return { ok: true };
}

// --- Plan ----------------------------------------------------------------------------------

export type Action = 'create' | 'update' | 'replace' | 'delete' | 'noop';

export interface AttrDiff {
  key: string;
  before: Value | undefined;
  after: Value | undefined;
  forcesReplacement: boolean;
}

export interface Change {
  address: string;
  type: string;
  action: Action;
  createBeforeDestroy: boolean;
  /** The address this object had before a `moved` block. */
  movedFrom?: string;
  /** The import ID, when an `import` block brings the object under management. */
  importId?: string;
  /** Deleted because the resource block is gone from the configuration. */
  orphan: boolean;
  before?: StateResource;
  /** Planned values, after references are resolved. */
  after: Attrs;
  diffs: AttrDiff[];
}

export interface Drift {
  address: string;
  type: string;
  id: string;
  deleted: boolean;
  diffs: AttrDiff[];
  /** The object as the API returned it. */
  refreshed?: StateResource;
}

export interface Plan {
  changes: Change[];
  drift: Drift[];
  errors: string[][];
  /** The state after moves, refresh and imports: what apply starts from. */
  prior: StateFile;
  config: Config;
  counts: { import: number; add: number; change: number; destroy: number };
}

function same(a: Value | undefined, b: Value | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const REF = /^\$\{(.+)\.id\}$/;

function resolve(value: Value, ids: (address: string) => string | undefined): Value {
  if (Array.isArray(value)) {
    const out = value.map((v) => resolve(v, ids));
    return out.some((v) => v === UNKNOWN) ? UNKNOWN : (out as string[]);
  }
  if (typeof value === 'string') {
    const match = REF.exec(value);
    if (match) return ids(match[1] ?? '') ?? UNKNOWN;
  }
  return value;
}

export function plan(config: Config, stateIn: StateFile, cloud: Cloud): Plan {
  const state = cloneState(stateIn);
  const errors: string[][] = [];
  const movedFrom = new Map<string, string>();
  const imported = new Map<string, string>();
  const drift: Drift[] = [];

  // 1. moved blocks rewrite addresses in state before anything else looks at it.
  for (const move of config.moved ?? []) {
    const entry = state.resources.find((r) => r.address === move.from);
    if (entry && !state.resources.some((r) => r.address === move.to)) {
      entry.address = move.to;
      movedFrom.set(move.to, move.from);
    }
  }

  // 2. Refresh: read every tracked object back from the API.
  for (const entry of [...state.resources]) {
    const object = findObject(cloud, entry.type, entry.id);
    if (!object) {
      drift.push({ address: entry.address, type: entry.type, id: entry.id, deleted: true, diffs: [] });
      state.resources = state.resources.filter((r) => r !== entry);
      continue;
    }
    const diffs = Object.keys(entry.attrs)
      .filter((key) => !same(entry.attrs[key], object.attrs[key]))
      .map((key) => ({ key, before: entry.attrs[key], after: object.attrs[key], forcesReplacement: false }));
    entry.attrs = { ...object.attrs };
    if (diffs.length > 0) drift.push({ address: entry.address, type: entry.type, id: entry.id, deleted: false, diffs, refreshed: { ...entry, attrs: { ...entry.attrs } } });
  }

  // 3. import blocks: adopt an existing object at an address that has none.
  for (const block of config.imports ?? []) {
    if (state.resources.some((r) => r.address === block.to)) continue;
    const type = typeOf(block.to);
    const key = schemaOf(type).importKey;
    const object = cloud.objects.find((o) => o.type === type && (key ? o.attrs[key] === block.id : o.id === block.id));
    if (!object) {
      errors.push([`Cannot import non-existent remote object`, '', `While attempting to import an existing object to "${block.to}", the provider detected that no object exists with the given id. Only pre-existing objects can be imported; check that the id is correct and that it is associated with the provider's configured region or endpoint, or use "terraform apply" to create a new remote object for this resource.`]);
      continue;
    }
    state.resources.push({ address: block.to, type, id: object.id, attrs: { ...object.attrs } });
    imported.set(block.to, block.id);
  }

  // 4. Diff every resource block against its state entry, in dependency order.
  const changes: Change[] = [];
  const pendingId = new Set<string>();
  const idOf = (address: string) => (pendingId.has(address) ? undefined : state.resources.find((r) => r.address === address)?.id);
  for (const block of config.resources) {
    const type = typeOf(block.address);
    const schema = schemaOf(type);
    const after: Attrs = {};
    for (const [key, value] of Object.entries(block.attrs)) after[key] = resolve(value, idOf);
    const entry = state.resources.find((r) => r.address === block.address);
    const base = { address: block.address, type, createBeforeDestroy: block.lifecycle?.createBeforeDestroy === true, orphan: false, after };
    const extra = { ...(movedFrom.has(block.address) ? { movedFrom: movedFrom.get(block.address) as string } : {}), ...(imported.has(block.address) ? { importId: imported.get(block.address) as string } : {}) };
    if (!entry) {
      changes.push({ ...base, ...extra, action: 'create', diffs: [] });
      pendingId.add(block.address);
      continue;
    }
    const diffs: AttrDiff[] = Object.keys(after)
      .filter((key) => !same(after[key], entry.attrs[key]))
      .map((key) => ({ key, before: entry.attrs[key], after: after[key], forcesReplacement: schema.forceNew.includes(key) }));
    const replace = diffs.some((d) => d.forcesReplacement);
    if (replace) {
      for (const key of schema.optionalComputed) {
        if (!(key in after) && key in entry.attrs) diffs.push({ key, before: entry.attrs[key], after: UNKNOWN, forcesReplacement: false });
      }
      for (const key of schema.computed) diffs.push({ key, before: key === 'id' ? entry.id : entry.attrs[key], after: UNKNOWN, forcesReplacement: false });
      if (block.lifecycle?.preventDestroy) errors.push(preventDestroyError(block.address));
      pendingId.add(block.address);
    }
    changes.push({ ...base, ...extra, action: replace ? 'replace' : diffs.length > 0 ? 'update' : 'noop', before: entry, diffs });
  }

  // 5. Anything left in state without a resource block is planned for destruction.
  for (const entry of state.resources) {
    if (config.resources.some((block) => block.address === entry.address)) continue;
    changes.push({ address: entry.address, type: entry.type, action: 'delete', createBeforeDestroy: false, orphan: true, before: entry, after: {}, diffs: [] });
  }

  const counts = {
    import: imported.size,
    add: changes.filter((c) => c.action === 'create' || c.action === 'replace').length,
    change: changes.filter((c) => c.action === 'update').length,
    destroy: changes.filter((c) => c.action === 'delete' || c.action === 'replace').length,
  };
  return { changes, drift, errors, prior: state, config, counts };
}

export function preventDestroyError(address: string): string[] {
  return [
    'Instance cannot be destroyed',
    '',
    `Resource ${address} has lifecycle.prevent_destroy set, but the plan calls`,
    'for this resource to be destroyed. To avoid this error and continue with',
    'the plan, either disable lifecycle.prevent_destroy or reduce the scope of',
    'the plan using the -target option.',
  ];
}

export function hasChanges(p: Plan): boolean {
  return p.changes.some((c) => c.action !== 'noop' || c.movedFrom !== undefined || c.importId !== undefined);
}

// --- Rendering, the way the terraform CLI prints it --------------------------------------

export function fmt(value: Value | undefined): string {
  if (value === undefined) return 'null';
  if (value === UNKNOWN) return UNKNOWN;
  if (Array.isArray(value)) return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

type Line = { mark: string; key: string; value: string; comment?: string };

const IDENTIFYING = ['id', 'name'];

function resourceBlock(symbol: string, address: string, lines: Line[], hidden: number): string[] {
  const width = Math.max(0, ...lines.map((l) => l.key.length));
  const head = symbol === '-/+' || symbol === '+/-' ? symbol : symbol === '' ? '   ' : `  ${symbol}`;
  const out = [`${head} resource "${typeOf(address)}" "${nameOf(address)}" {`];
  for (const line of [...lines].sort((a, b) => a.key.localeCompare(b.key))) {
    const prefix = line.mark === '' ? '        ' : `      ${line.mark} `;
    out.push(`${prefix}${line.key.padEnd(width)} = ${line.value}${line.comment ? ` ${line.comment}` : ''}`);
  }
  if (hidden > 0) out.push(`        # (${hidden} unchanged attribute${hidden === 1 ? '' : 's'} hidden)`);
  out.push('    }');
  return out;
}

function unchangedLines(entry: StateResource, skip: Set<string>): { lines: Line[]; hidden: number } {
  const all: Attrs = { id: entry.id, ...entry.attrs };
  const lines: Line[] = [];
  let hidden = schemaOf(entry.type).hidden;
  for (const [key, value] of Object.entries(all)) {
    if (skip.has(key)) continue;
    if (IDENTIFYING.includes(key)) lines.push({ mark: '', key, value: fmt(value) });
    else hidden += 1;
  }
  return { lines, hidden };
}

function changeBlock(change: Change): string[] {
  const { address, before } = change;
  const header: string[] = [];
  switch (change.action) {
    case 'create': {
      header.push(`  # ${address} will be created`);
      const schema = schemaOf(change.type);
      const lines: Line[] = Object.entries(change.after).map(([key, value]) => ({ mark: '+', key, value: fmt(value) }));
      for (const key of [...schema.computed, ...schema.optionalComputed]) {
        if (!(key in change.after)) lines.push({ mark: '+', key, value: UNKNOWN });
      }
      return [...header, ...resourceBlock('+', address, lines, 0)];
    }
    case 'delete': {
      header.push(`  # ${address} will be destroyed`);
      if (change.orphan) header.push(`  # (because ${address} is not in configuration)`);
      const all: Attrs = { id: before?.id ?? '', ...(before?.attrs ?? {}) };
      const lines = Object.entries(all).map(([key, value]) => ({ mark: '-', key, value: `${fmt(value)} -> null` }));
      return [...header, ...resourceBlock('-', address, lines, 0)];
    }
    case 'update':
    case 'replace':
    case 'noop': {
      if (change.action === 'update') header.push(`  # ${address} will be updated in-place`);
      else if (change.action === 'replace') header.push(`  # ${address} must be replaced`);
      else if (change.importId !== undefined) header.push(`  # ${address} will be imported`);
      else if (change.movedFrom) header.push(`  # ${change.movedFrom} has moved to ${address}`);
      if (change.action !== 'noop' && change.movedFrom) header.push(`  # (moved from ${change.movedFrom})`);
      if (change.action !== 'noop' && change.importId !== undefined) header.push(`  # (imported from "${change.importId}")`);
      const changed = new Set(change.diffs.map((d) => d.key));
      const { lines, hidden } = before ? unchangedLines(before, changed) : { lines: [], hidden: 0 };
      for (const d of change.diffs) {
        const comment = d.forcesReplacement ? '# forces replacement' : undefined;
        const value = d.before === undefined ? fmt(d.after) : `${fmt(d.before)} -> ${fmt(d.after)}`;
        lines.push({ mark: d.before === undefined ? '+' : '~', key: d.key, value, ...(comment ? { comment } : {}) });
      }
      const symbol = change.action === 'update' ? '~' : change.action === 'replace' ? (change.createBeforeDestroy ? '+/-' : '-/+') : '';
      return [...header, ...resourceBlock(symbol, address, lines, hidden)];
    }
  }
}

function driftBlock(d: Drift): string[] {
  if (d.deleted) return [`  # ${d.address} has been deleted`, `  - resource "${typeOf(d.address)}" "${nameOf(d.address)}" {`, `      - id = ${JSON.stringify(d.id)} -> null`, '    }'];
  const changed = new Set(d.diffs.map((x) => x.key));
  const { lines, hidden } = d.refreshed ? unchangedLines(d.refreshed, changed) : { lines: [], hidden: 0 };
  lines.push(...d.diffs.map((x) => ({ mark: '~', key: x.key, value: `${fmt(x.before)} -> ${fmt(x.after)}` })));
  return [`  # ${d.address} has changed`, ...resourceBlock('~', d.address, lines, hidden)];
}

export function errorBox(lines: string[]): string[] {
  return ['╷', ...lines.map((line, index) => (index === 0 ? `│ Error: ${line}` : line === '' ? '│ ' : `│ ${line}`)), '╵'];
}

export function summaryLine(p: Plan): string {
  const { import: imports, add, change, destroy } = p.counts;
  return `Plan: ${imports > 0 ? `${imports} to import, ` : ''}${add} to add, ${change} to change, ${destroy} to destroy.`;
}

/** The plan output, line by line, as `terraform plan` prints it. */
export function renderPlan(p: Plan): string[] {
  const out: string[] = [];
  if (p.drift.length > 0) {
    out.push(
      'Note: Objects have changed outside of Terraform',
      '',
      'Terraform detected the following changes made outside of Terraform since the',
      'last "terraform apply" which may have affected this plan:',
      '',
    );
    for (const d of p.drift) out.push(...driftBlock(d), '');
    out.push(
      'Unless you have made equivalent changes to your configuration, or ignored the',
      'relevant attributes using ignore_changes, the following plan may include',
      'actions to undo or respond to these changes.',
      '',
      '─────────────────────────────────────────────────────────────────────────────',
      '',
    );
  }
  if (p.errors.length > 0) {
    for (const error of p.errors) out.push(...errorBox(error));
    return out;
  }
  if (!hasChanges(p)) {
    out.push('No changes. Your infrastructure matches the configuration.', '', 'Terraform has compared your real infrastructure against your configuration', 'and found no differences, so no changes are needed.');
    return out;
  }
  const actions = new Set(p.changes.map((c) => (c.action === 'replace' ? (c.createBeforeDestroy ? '+/-' : '-/+') : c.action)));
  const legend: string[] = [];
  if (actions.has('create')) legend.push('  + create');
  if (actions.has('update')) legend.push('  ~ update in-place');
  if (actions.has('delete')) legend.push('  - destroy');
  if (actions.has('-/+')) legend.push('-/+ destroy and then create replacement');
  if (actions.has('+/-')) legend.push('+/- create replacement and then destroy');
  if (legend.length > 0) {
    out.push('Terraform used the selected providers to generate the following execution', 'plan. Resource actions are indicated with the following symbols:', ...legend, '');
  }
  out.push('Terraform will perform the following actions:', '');
  for (const change of p.changes) {
    if (change.action === 'noop' && change.movedFrom === undefined && change.importId === undefined) continue;
    out.push(...changeBlock(change), '');
  }
  out.push(summaryLine(p));
  return out;
}

// --- Apply ----------------------------------------------------------------------------------

export interface ApplyResult {
  log: string[];
  state: StateFile;
  ok: boolean;
  errors: string[][];
  counts: { imported: number; added: number; changed: number; destroyed: number };
}

function depends(attrs: Attrs, address: string): boolean {
  const needle = `\${${address}.id}`;
  return Object.values(attrs).some((v) => (Array.isArray(v) ? v.includes(needle) : v === needle));
}

/**
 * `terraform apply` of a saved plan. Operations run one at a time in the
 * order Terraform's graph would allow: imports, destroys of removed resources,
 * then each resource block in dependency order. Replacing a resource destroys
 * the old object first, unless `create_before_destroy` is set, in which case
 * the old object is "deposed" and destroyed last, after its dependents moved
 * to the new one. A failed resource skips everything that refers to it.
 */
export function apply(p: Plan, cloud: Cloud): ApplyResult {
  const state = cloneState(p.prior);
  const log: string[] = [];
  const errors: string[][] = [];
  const failed = new Set<string>();
  const counts = { imported: 0, added: 0, changed: 0, destroyed: 0 };
  const deposed: { address: string; object: CloudObject; key: string }[] = [];
  const blockOf = (address: string) => p.config.resources.find((b) => b.address === address);
  const blocked = (address: string) => {
    const block = blockOf(address);
    return block !== undefined && [...failed].some((f) => depends(block.attrs, f));
  };
  const idOf = (address: string) => state.resources.find((r) => r.address === address)?.id;
  const resolved = (address: string): Attrs => {
    const out: Attrs = {};
    for (const [key, value] of Object.entries(blockOf(address)?.attrs ?? {})) out[key] = resolve(value, idOf);
    return out;
  };
  const fail = (address: string, error: string[]) => {
    failed.add(address);
    errors.push(error);
  };
  const destroy = (address: string, object: CloudObject, label: string): boolean => {
    const seconds = schemaOf(object.type).seconds;
    log.push(`${label}: Destroying... [id=${object.id}]`);
    const result = cloudDelete(cloud, object);
    if (!result.ok) {
      log.push(`${label}: Still destroying... [id=${object.id}, 10s elapsed]`, `${label}: Still destroying... [id=${object.id}, 5m0s elapsed]`, `${label}: Still destroying... [id=${object.id}, 14m50s elapsed]`);
      fail(address, result.error);
      return false;
    }
    log.push(`${label}: Destruction complete after ${seconds.destroy}`);
    counts.destroyed += 1;
    return true;
  };
  const create = (address: string): boolean => {
    const type = typeOf(address);
    log.push(`${address}: Creating...`);
    const result = cloudCreate(cloud, type, resolved(address));
    if (!result.ok) {
      fail(address, result.error);
      return false;
    }
    const { object } = result;
    const attrs = { ...object.attrs };
    state.resources = state.resources.filter((r) => r.address !== address);
    state.resources.push({ address, type, id: object.id, attrs });
    log.push(`${address}: Creation complete after ${schemaOf(type).seconds.create} [id=${object.id}]`);
    counts.added += 1;
    return true;
  };

  for (const change of p.changes) {
    if (change.importId === undefined) continue;
    log.push(`${change.address}: Importing... [id=${change.importId}]`, `${change.address}: Import complete [id=${change.importId}]`);
    counts.imported += 1;
  }

  for (const change of p.changes.filter((c) => c.action === 'delete')) {
    const object = change.before ? findObject(cloud, change.type, change.before.id) : undefined;
    if (object && destroy(change.address, object, change.address)) state.resources = state.resources.filter((r) => r.address !== change.address);
  }

  for (const change of p.changes) {
    if (change.action === 'delete' || change.action === 'noop') continue;
    if (blocked(change.address)) {
      failed.add(change.address);
      continue;
    }
    if (change.action === 'create') {
      create(change.address);
    } else if (change.action === 'update') {
      const entry = state.resources.find((r) => r.address === change.address);
      const object = entry ? findObject(cloud, entry.type, entry.id) : undefined;
      if (!entry) continue;
      log.push(`${change.address}: Modifying... [id=${entry.id}]`);
      if (!object) {
        fail(
          change.address,
          change.type === 'aws_db_instance'
            ? [`updating RDS DB Instance (${String(entry.attrs.identifier)}): operation error RDS: ModifyDBInstance, https response error StatusCode: 404, api error DBInstanceNotFound: DBInstance ${String(entry.attrs.identifier)} not found.`]
            : [`updating ${change.address} (${entry.id}): not found`],
        );
        continue;
      }
      if (change.type === 'aws_instance' && change.diffs.some((d) => d.key === 'instance_type')) log.push(`${change.address}: Still modifying... [id=${entry.id}, 10s elapsed]`);
      const attrs = resolved(change.address);
      cloudUpdate(object, attrs);
      entry.attrs = { ...object.attrs };
      log.push(`${change.address}: Modifications complete after ${schemaOf(change.type).seconds.update} [id=${entry.id}]`);
      counts.changed += 1;
    } else {
      const entry = state.resources.find((r) => r.address === change.address);
      const old = entry ? findObject(cloud, entry.type, entry.id) : undefined;
      if (!old) {
        create(change.address);
        continue;
      }
      if (change.createBeforeDestroy) {
        const key = hex(`deposed:${old.id}`, 8);
        if (create(change.address)) deposed.push({ address: change.address, object: old, key });
      } else if (destroy(change.address, old, change.address)) {
        state.resources = state.resources.filter((r) => r.address !== change.address);
        create(change.address);
      }
    }
  }

  for (const d of deposed) destroy(d.address, d.object, `${d.address} (deposed object ${d.key})`);

  if (errors.length === 0) {
    log.push('', `Apply complete! Resources: ${counts.imported > 0 ? `${counts.imported} imported, ` : ''}${counts.added} added, ${counts.changed} changed, ${counts.destroyed} destroyed.`);
  } else {
    for (const error of errors) log.push(...errorBox(error));
  }
  return { log, state: { ...state, serial: p.prior.serial + 1 }, ok: errors.length === 0, errors, counts };
}

/** `terraform state list` */
export function stateList(state: StateFile): string[] {
  return state.resources.map((r) => r.address).sort();
}
