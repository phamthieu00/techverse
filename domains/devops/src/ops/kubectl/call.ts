import type { Ctx, Result } from '@techverse/practice-room';
import { parse as parseYaml, stringify } from 'yaml';
import { ApiError } from '../cluster/api';
import type { Cluster } from '../cluster/cluster';
import { kindNamed, type Kind } from '../cluster/kinds';
import type { OpsLab } from '../lab';
import { allowed } from './rbac';

/** A message kubectl prints by itself, before or instead of asking the server. */
export class KubectlError extends Error {
  readonly code: number;
  /** Printed as it is, without `error: ` in front. */
  readonly plain: boolean;
  constructor(message: string, options: { code?: number; plain?: boolean } = {}) {
    super(message);
    this.code = options.code ?? 1;
    this.plain = options.plain ?? false;
  }
}

/** The flags of one command, as `name` or `name|x` with its short form, in one string for each sort. */
export interface FlagSpec {
  /** Take a value: `-n shop`, `--namespace=shop`. May be repeated. */
  value?: string;
  /** Stand alone, and may still carry `=value`: `--wait=false`, `--dry-run=client`. */
  bool?: string;
}

const COMMON: Required<FlagSpec> = { value: 'namespace|n context kubeconfig as as-group request-timeout cluster user server|s token v', bool: 'help|h' };

export class Flags {
  readonly rest: string[] = [];
  /** Everything after `--`. */
  readonly after: string[] = [];
  readonly separated: boolean;
  private readonly found = new Map<string, string[]>();

  constructor(args: readonly string[], spec: FlagSpec, command: string) {
    const names = new Map<string, { name: string; takes: boolean }>();
    for (const [text, takes] of [[`${COMMON.value} ${spec.value ?? ''}`, true], [`${COMMON.bool} ${spec.bool ?? ''}`, false]] as const) {
      for (const entry of text.split(' ').filter(Boolean)) {
        const [name, short] = entry.split('|');
        names.set(`--${name}`, { name, takes });
        if (short) names.set(`-${short}`, { name, takes });
      }
    }
    const put = (name: string, value: string) => this.found.set(name, [...(this.found.get(name) ?? []), value]);
    const cut = args.indexOf('--');
    this.separated = cut >= 0;
    if (cut >= 0) this.after = args.slice(cut + 1);
    const list = cut >= 0 ? args.slice(0, cut) : [...args];
    const need = (flag: string, value: string | undefined): string => {
      if (value === undefined) throw new KubectlError(`flag needs an argument: ${flag.startsWith('--') ? flag : `'${flag[1]}' in ${flag}`}\nSee 'kubectl ${command} --help' for usage.`);
      return value;
    };
    for (let i = 0; i < list.length; i++) {
      const word = list[i];
      if (word === '-' || !word.startsWith('-')) {
        this.rest.push(word);
        continue;
      }
      if (word.startsWith('--')) {
        const equal = word.indexOf('=');
        const known = names.get(equal < 0 ? word : word.slice(0, equal));
        if (!known) throw new KubectlError(`unknown flag: ${equal < 0 ? word : word.slice(0, equal)}\nSee 'kubectl ${command} --help' for usage.`);
        put(known.name, equal >= 0 ? word.slice(equal + 1) : known.takes ? need(word, list[++i]) : 'true');
        continue;
      }
      for (let at = 1; at < word.length; at++) {
        const known = names.get(`-${word[at]}`);
        if (!known) throw new KubectlError(`unknown shorthand flag: '${word[at]}' in ${word}\nSee 'kubectl ${command} --help' for usage.`);
        if (!known.takes) {
          put(known.name, 'true');
          continue;
        }
        const tail = word.slice(at + 1).replace(/^=/, '');
        put(known.name, tail !== '' ? tail : need(word, list[++i]));
        break;
      }
    }
  }

  value(name: string): string | undefined {
    return this.found.get(name)?.at(-1);
  }
  list(name: string): string[] {
    return this.found.get(name) ?? [];
  }
  has(name: string): boolean {
    const value = this.value(name);
    return value !== undefined && value !== 'false';
  }
}

// --- The kubeconfig ------------------------------------------------------------------------------

export interface KubeConfig {
  apiVersion: string;
  kind: string;
  clusters: { name: string; cluster: { server: string } }[];
  contexts: { name: string; context: { cluster: string; user: string; namespace?: string } }[];
  users: { name: string; user: Record<string, unknown> }[];
  'current-context': string;
}

const configPath = (ctx: Ctx): string => ctx.host.env.KUBECONFIG ?? '/home/ops/.kube/config';

export function readConfig(ctx: Ctx): KubeConfig {
  const empty: KubeConfig = { apiVersion: 'v1', kind: 'Config', clusters: [], contexts: [], users: [], 'current-context': '' };
  const path = configPath(ctx);
  if (!ctx.host.fs.exists(path)) return empty;
  try {
    return { ...empty, ...(parseYaml(ctx.host.fs.read(path)) as KubeConfig) };
  } catch (error) {
    throw new KubectlError(`error loading config file "${path}": yaml: ${(error as Error).message.split('\n')[0]}`);
  }
}

export function writeConfig(ctx: Ctx, config: KubeConfig): void {
  ctx.host.fs.seed({ [configPath(ctx)]: { content: stringify(config), owner: 'ops', mode: 0o600, mtime: ctx.world.now } });
}

// --- One call of kubectl -----------------------------------------------------------------------------

export class Call {
  readonly lab: OpsLab;
  readonly ctx: Ctx;
  readonly flags: Flags;
  readonly config: KubeConfig;
  readonly user: string;
  readonly namespace: string;
  /** `-A`. */
  readonly everywhere: boolean;

  constructor(lab: OpsLab, ctx: Ctx, flags: Flags) {
    this.lab = lab;
    this.ctx = ctx;
    this.flags = flags;
    this.config = readConfig(ctx);
    const wanted = flags.value('context') ?? this.config['current-context'];
    const context = this.config.contexts.find((entry) => entry.name === wanted)?.context;
    if (flags.value('context') !== undefined && !context) throw new KubectlError(`context "${wanted}" does not exist`);
    this.user = flags.value('as') ?? context?.user ?? '';
    this.namespace = flags.value('namespace') ?? context?.namespace ?? 'default';
    this.everywhere = flags.has('all-namespaces');
    this.server = this.config.clusters.find((entry) => entry.name === context?.cluster)?.cluster.server ?? 'http://localhost:8080';
  }
  readonly server: string;

  get cluster(): Cluster {
    return this.lab.cluster;
  }
  get api(): Cluster['api'] {
    return this.lab.cluster.api;
  }
  get args(): string[] {
    return this.flags.rest;
  }

  /** Lets the lab live on for some seconds, as long as `done` says no. Returns whether it was done. */
  pass(seconds: number, done: () => boolean, each?: () => void): boolean {
    for (let i = 0; i < seconds; i++) {
      if (done()) return true;
      this.ctx.session.advance(1000);
      each?.();
    }
    return done();
  }

  /** Looks up what a learner typed for a kind. */
  kind(name: string): Kind {
    const found = kindNamed(name);
    if (!found) throw new KubectlError(`the server doesn't have a resource type "${name}"`);
    return found;
  }

  authorize(verb: string, plural: string, namespace: string | undefined): void {
    if (allowed(this.cluster, this.user, verb, plural, namespace)) return;
    const [resource] = plural.split('/');
    const group = kindNamed(resource)?.apiVersion ?? 'v1';
    throw new ApiError('Forbidden', `${plural} is forbidden: User "${this.user}" cannot ${verb} resource "${plural}" in API group "${group.includes('/') ? group.split('/')[0] : ''}" ${namespace ? `in the namespace "${namespace}"` : 'at the cluster scope'}`);
  }

  /** `none`, `client` or `server`. */
  get dryRun(): 'none' | 'client' | 'server' {
    const value = this.flags.value('dry-run');
    if (value === undefined || value === 'none' || value === 'false') return 'none';
    if (value === 'server') return 'server';
    if (value === 'client' || value === 'true') return 'client';
    throw new KubectlError(`Invalid dry-run value (${value}). Must be "none", "server", or "client".`);
  }
}

export type Verb = FlagSpec & {
  usage: string;
  examples: string[];
  /** Works without the API server. */
  local?: boolean;
  run(call: Call): Result;
};

/** Columns three spaces apart, as kubectl prints them. */
export function table(rows: readonly (readonly string[])[], gap = 3): string {
  if (rows.length === 0) return '';
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return `${rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] + gap))).join('').trimEnd()).join('\n')}\n`;
}

export function reportOf(error: unknown): Result {
  if (error instanceof ApiError) return { err: error.reason === 'Invalid' ? `${error.message}\n` : `Error from server (${error.reason}): ${error.message}\n`, code: 1 };
  if (error instanceof KubectlError) return { err: `${error.plain ? '' : 'error: '}${error.message}\n`, code: error.code };
  throw error;
}
