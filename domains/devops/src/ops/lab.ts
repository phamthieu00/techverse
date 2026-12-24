import { createHost, FILE_COMMANDS, Session, SYSTEM_COMMANDS, type Command, type Host, type SeedFile, type World } from '@techverse/practice-room';
import { stringify } from 'yaml';
import type { Process } from './cluster/apps';
import type { Cluster } from './cluster/cluster';
import { ask, certificateFor, connectPod, dialFrom, dnsWorks, http, resolve, type Source } from './cluster/network';
import { dockerCommand, suggestDocker } from './docker/cli';
import { Docker } from './docker/engine';
import { COMPOSE_FILES, NOTIFY_FILES } from './docker/samples';
import { helm, suggestHelm } from './helm';
import { kubectl, suggestKubectl } from './kubectl';
import type { KubeConfig } from './kubectl/call';
import { BUILTINS } from './manual';
import { production } from './production/seed';
import { SHOP_FILES } from './production/manifests';
import { BUILD_TOOLS } from './tools/build';
import { DATA_TOOLS } from './tools/data';
import { NET_TOOLS, type Net } from './tools/net';
import { NODE_TOOLS } from './tools/node';
import { SMALL_TOOLS } from './tools/small';

/** Everything one job plays with: the bastion the learner sits at, and the production cluster behind it. */
export interface OpsLab {
  world: World;
  session: Session;
  cluster: Cluster;
  /** The engine on the bastion. */
  docker: Docker;
  bastion: Host;
  /** Local ports that `kubectl port-forward` has opened. */
  forwards: Map<number, { uid: string; port: number }>;
  /** What programs on a machine or in a container can reach. */
  netOf(host: Host): Net;
  /** The main program of the container a shell stands in. */
  processOf(host: Host): Process | null;
}

/** Thursday afternoon, local time. */
export const AFTERNOON = Date.UTC(2026, 11, 24, 14, 5, 0);

const KUBECONFIG: KubeConfig = {
  apiVersion: 'v1',
  kind: 'Config',
  clusters: [{ name: 'paperboat', cluster: { server: 'https://10.20.0.10:6443' } }],
  contexts: [
    { name: 'production', context: { cluster: 'paperboat', namespace: 'shop', user: 'ops' } },
    { name: 'staging', context: { cluster: 'paperboat', namespace: 'staging', user: 'ops' } },
  ],
  users: [{ name: 'ops', user: { 'client-certificate-data': 'REDACTED' } }],
  'current-context': 'production',
};

const PRIVATE = /^10\.(96|244)\./;
const LOCAL = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/;

/** The network as a pod or a node sees it. */
function clusterNet(cluster: Cluster, from: Source): Net {
  const machine = (host: string) => [...cluster.machines.values()].find((entry) => entry.name === host);
  return {
    dial: dialFrom(cluster, from),
    http: (url, options) => http(cluster, from, url, options),
    resolve: (host) => {
      const node = from.kind === 'pod' ? undefined : machine(host);
      return node ? { name: node.name, ip: node.ip } : resolve(cluster, from, host);
    },
    get nameserver() {
      return from.kind !== 'pod' ? '10.20.0.2' : dnsWorks(cluster, from) ? '10.96.0.10' : '';
    },
    certificate: (host) => certificateFor(cluster, host),
  };
}

/** The bastion stands outside: service and pod addresses do not exist there, forwarded and published ports do. */
function bastionNet(lab: OpsLab): Net {
  const { cluster, docker, forwards } = lab;
  const base = clusterNet(cluster, { kind: 'outside' });
  const forwarded = (port: number) => {
    const target = forwards.get(port);
    const run = target && cluster.runs.get(target.uid);
    return target && run ? connectPod(cluster, { kind: 'node', name: run.node }, run, target.port) : null;
  };
  return {
    ...base,
    nameserver: '10.20.0.2',
    dial(host, port) {
      if (LOCAL.test(host)) {
        const found = forwarded(port) ?? docker.published(port);
        return found?.ok ? { ok: true, peer: found.peer } : { ok: false, error: 'refused' };
      }
      return PRIVATE.test(host) ? { ok: false, error: 'timeout' } : base.dial(host, port);
    },
    http(url, options) {
      if (LOCAL.test(url.host)) {
        const published = docker.published(url.port);
        if (published) {
          // The proxy of Docker takes the connection, and drops it when nobody listens behind it.
          if (!published.ok) return { ok: false, error: 'refused', detail: 'reset', path: [] };
          const response = docker.serve(published.peer, { method: options.method ?? 'GET', host: options.header ?? url.host, path: url.path });
          return response ? { ok: true, response, path: [] } : { ok: false, error: 'refused', detail: 'empty', path: [] };
        }
        const found = forwarded(url.port);
        if (!found?.ok) return { ok: false, error: 'refused', path: [] };
        const response = ask(cluster, found.peer, { method: options.method ?? 'GET', host: options.header ?? url.host, path: url.path });
        return response ? { ok: true, response, path: [] } : { ok: false, error: 'timeout', path: [] };
      }
      return PRIVATE.test(url.host) ? { ok: false, error: 'timeout', path: [] } : base.http(url, options);
    },
  };
}

export interface LabOptions {
  now?: number;
  /** Changes the cluster before the learner sits down. */
  prepare?(lab: OpsLab): void;
  /** Commands of one job. */
  extra?: (lab: OpsLab) => Record<string, Command>;
  files?: Record<string, SeedFile | string>;
}

/** Builds the production cluster as it is on a good day, and puts it in the place of the one before. */
export function raise(lab: OpsLab): void {
  const { world, session } = lab;
  if (lab.cluster) for (const machine of lab.cluster.machines.values()) world.hosts.delete(machine.host.id);
  lab.forwards.clear();
  session.frames = session.frames.slice(0, 1);
  // Probes and scripts already run while the cluster grows, so the lab has to know it from the first second.
  production(
    world.now,
    (host, user, line) => {
      const { out = '', err = '', code = 0 } = session.runAs(host, user, line, 2);
      return { out, err, code };
    },
    (cluster) => {
      lab.cluster = cluster;
    },
  );
  for (const machine of lab.cluster.machines.values()) world.hosts.set(machine.host.id, machine.host);
}

/** Lets the cluster and the engine on the bastion live on for a while, as if nobody typed. */
export const pass = (lab: OpsLab, seconds: number): void => lab.session.advance(seconds * 1000);

/** Builds the lab and sits the learner down at the bastion. */
export function openLab({ now = AFTERNOON, prepare, extra, files = {} }: LabOptions = {}): OpsLab {
  const world: World = { hosts: new Map(), now, facts: new Set(), scope: '10.20.0.0/24' };
  const home = Object.fromEntries(
    Object.entries<SeedFile | string>({ ...Object.fromEntries(Object.entries(SHOP_FILES).map(([name, content]) => [`shop/k8s/${name}`, content])), ...NOTIFY_FILES, ...COMPOSE_FILES, ...files }).map(([path, file]) => [`/home/ops/${path}`, { owner: 'ops', mode: 0o644, mtime: now - 86_400_000, ...(typeof file === 'string' ? { content: file } : file) }]),
  );
  const own = Object.fromEntries([...new Set(Object.keys(home).flatMap((path) => path.split('/').slice(3, -1).map((_, index, parts) => `/home/ops/${parts.slice(0, index + 1).join('/')}`)))].map((dir) => [dir, { dir: true, owner: 'ops' }]));
  const bastion = createHost(
    {
      id: 'bastion',
      name: 'bastion',
      ip: '10.20.0.5',
      accounts: [{ name: 'ops', uid: 1000, groups: ['sudo', 'docker'], password: 'paper-ops' }],
      tools: ['base64', 'df', 'dig', 'docker', 'du', 'free', 'helm', 'jq', 'kubectl', 'nc', 'nslookup', 'pg_dump', 'pg_isready', 'psql', 'redis-cli', 'watch', 'wget', 'xargs'],
      services: [{ id: 'docker', unit: 'docker', description: 'Docker Application Container Engine', files: [] }],
      files: { '/etc/sudoers.d/90-ops': { content: 'ops ALL=(ALL:ALL) NOPASSWD: ALL\n', mode: 0o440 }, ...own, ...home, '/home/ops/.kube': { dir: true, owner: 'ops', mode: 0o750 }, '/home/ops/.kube/config': { content: stringify(KUBECONFIG), owner: 'ops', mode: 0o600 } },
    },
    now,
  );
  world.hosts.set(bastion.id, bastion);

  const programs: Record<string, Command> = { ...FILE_COMMANDS, ...SYSTEM_COMMANDS };
  const extras: Record<string, Command> = {};
  // The parts need each other, so the lab is filled in step by step.
  const lab = { world, bastion, forwards: new Map() } as unknown as OpsLab;
  lab.session = new Session({ world, host: bastion, user: 'ops', programs, builtins: BUILTINS, extra: extras, suggest: (frame, words, last) => suggest(lab, frame, words, last) });
  lab.netOf = (host) => {
    const box = lab.docker?.boxOf(host);
    if (box) return lab.docker.netOf(box);
    const source = lab.cluster.sourceOf(host);
    return source.kind === 'outside' ? bastionNet(lab) : clusterNet(lab.cluster, source);
  };
  lab.processOf = (host) => lab.docker?.boxOf(host)?.process ?? lab.cluster.insides.get(host.id)?.container.process ?? null;
  const command = kubectl(lab);
  Object.assign(programs, SMALL_TOOLS, BUILD_TOOLS, NET_TOOLS(lab), DATA_TOOLS(lab), NODE_TOOLS(lab), { kubectl: command, docker: dockerCommand(lab), helm: helm(lab) });

  raise(lab);
  lab.docker = new Docker(lab);
  world.onAdvance = (time) => {
    lab.cluster.catchUp(time);
    lab.docker.catchUp(time);
  };
  prepare?.(lab);
  if (extra) for (const [name, run] of Object.entries(extra(lab))) (lab.session.extra as Map<string, Command>).set(name, run);
  world.facts.clear();
  return lab;
}

function suggest(lab: OpsLab, ...[frame, words, last]: Parameters<NonNullable<ConstructorParameters<typeof Session>[0]['suggest']>>): string[] | null {
  const [program] = words;
  if (program === 'kubectl' || program === 'k') return suggestKubectl(lab, frame, words, last);
  if (program === 'docker') return suggestDocker(lab, words);
  if (program === 'helm') return suggestHelm(lab, words);
  if (program === 'ssh') return [...lab.cluster.machines.keys()];
  return null;
}
