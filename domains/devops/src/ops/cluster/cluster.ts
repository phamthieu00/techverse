import { createHost, type Host } from '@techverse/practice-room';
import { Api, podUsage } from './api';
import { alertsOf, type Alert } from './alerts';
import { APPS, type App } from './apps';
import { bindClaim, reconcile } from './controllers';
import { evict, tickNode } from './kubelet';
import { endpoints, http, type Source } from './network';
import { Registry, type Image } from './registry';
import { insideOf, newDir, type ContainerRun, type Disk, type LogLine, type PodRun } from './runtime';
import { schedule } from './scheduler';
import type { Condition, KObject, PersistentVolumeClaim, Pod, PodTemplate } from './types';
import { cpuM, iso, memMi } from './units';

/** A server of the cluster. Everything on it goes on while the API is away. */
export interface Machine {
  name: string;
  ip: string;
  role: 'control-plane' | 'worker';
  /** The machine itself is on and reachable. */
  power: boolean;
  host: Host;
  images: Map<string, Image>;
  /** GiB of the root disk, and how much the system itself takes. */
  disk: { size: number; system: number };
  /** When the kubelet last reported to the API server. */
  heartbeat: number;
  staticSeen: string | null;
  journal: { at: number; unit: string; text: string }[];
  readonly kubelet: boolean;
  readonly containerd: boolean;
}

export interface MachineSpec {
  name: string;
  ip: string;
  role: Machine['role'];
  cpu: number;
  memoryGi: number;
  diskGi?: number;
  labels?: Record<string, string>;
  files?: Record<string, string>;
}

/** What the customers of the shop do, in requests per second. */
export interface Traffic {
  host: string;
  secure: boolean;
  journeys: { id: string; method: string; path: string; rps: number }[];
}

export interface Sample {
  at: number;
  id: string;
  rps: number;
  ok: boolean;
  status: number;
}

export interface Revision {
  revision: number;
  hash: string;
  template: PodTemplate;
  cause?: string;
}

const HISTORY = 300_000;
const GIB = 1_073_741_824;
export const VERSION = 'v1.36.3';

export class Cluster {
  readonly api: Api;
  readonly registry: Registry;
  readonly machines = new Map<string, Machine>();
  readonly runs = new Map<string, PodRun>();
  readonly disks = new Map<string, Disk>();
  /** The inside of containers somebody has opened, by host id. */
  readonly insides = new Map<string, { run: PodRun; container: ContainerRun }>();
  readonly revisions = new Map<string, Revision[]>();
  /** When a controller may try again after a refusal. */
  readonly retry = new Map<string, number>();
  readonly progress = new Map<string, { at: number; key: string }>();
  readonly advice = new Map<string, { at: number; replicas: number }[]>();
  readonly firing = new Map<string, number>();
  readonly shellApp: App = APPS.shell;
  readonly outsideIp = '198.51.100.24';
  traffic: Traffic | null = null;
  samples: Sample[] = [];
  oomKills = 0;
  now: number;
  seconds = 0;
  /** Runs a command line inside a container. The lab connects its shell here. */
  shell: ((host: Host, user: string, line: string) => { out: string; err: string; code: number }) | null = null;
  private readonly turns = new Map<string, number>();
  private counter = 0;
  private reconciled = -1;
  private lent = 0;
  private placed: { version: number; byNode: Map<string, Pod[]> } = { version: -1, byNode: new Map() };

  constructor(now: number) {
    this.now = now;
    this.api = new Api(() => this.now);
    this.registry = new Registry(now);
  }

  // --- Building ---------------------------------------------------------------------

  addMachine(spec: MachineSpec): Machine {
    const { name, ip, role } = spec;
    const host = createHost(
      {
        id: `node/${name}`,
        name,
        ip,
        accounts: [{ name: 'ops', uid: 1000, groups: ['sudo'], password: 'paper-ops' }],
        tools: ['crictl', 'df', 'du', 'free', 'kubeadm', 'kubelet', ...(role === 'control-plane' ? ['etcdctl'] : [])],
        services: [
          { id: 'containerd', unit: 'containerd', description: 'containerd container runtime', files: [] },
          { id: 'kubelet', unit: 'kubelet', description: 'kubelet: The Kubernetes Node Agent', files: [] },
        ],
        // Servers of a cloud image: the key opened the door, so sudo asks for nothing more.
        files: { '/etc/sudoers.d/90-ops': { content: 'ops ALL=(ALL:ALL) NOPASSWD: ALL\n', mode: 0o440 }, ...spec.files },
      },
      this.now,
    );
    const running = (id: string) => machine.power && host.services.get(id)?.running === true;
    const machine: Machine = {
      name,
      ip,
      role,
      power: true,
      host,
      images: new Map(),
      disk: { size: spec.diskGi ?? 60, system: 9 },
      heartbeat: this.now,
      staticSeen: null,
      journal: [],
      get kubelet() {
        return running('kubelet');
      },
      get containerd() {
        return running('containerd');
      },
    };
    this.machines.set(name, machine);
    const control = role === 'control-plane';
    const capacity = { cpu: String(spec.cpu), 'ephemeral-storage': `${machine.disk.size}Gi`, memory: `${spec.memoryGi}Gi`, pods: '110' };
    this.api.create({
      kind: 'Node',
      metadata: { name, labels: { 'kubernetes.io/arch': 'amd64', 'kubernetes.io/hostname': name, 'kubernetes.io/os': 'linux', ...(control ? { 'node-role.kubernetes.io/control-plane': '' } : {}), ...spec.labels } },
      spec: { podCIDR: `10.244.${this.machines.size}.0/24`, ...(control ? { taints: [{ key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' }] } : {}) },
      status: {
        capacity,
        allocatable: { ...capacity, cpu: `${spec.cpu * 1000 - 200}m`, memory: `${Math.round(spec.memoryGi * 1024 - 820)}Mi` },
        conditions: [],
        addresses: [{ type: 'InternalIP', address: ip }, { type: 'Hostname', address: name }],
        nodeInfo: { kubeletVersion: VERSION, osImage: 'Ubuntu 24.04.1 LTS', kernelVersion: '6.8.0-90-generic', containerRuntimeVersion: 'containerd://2.2.1', architecture: 'amd64' },
      },
    });
    this.heartbeat(machine);
    return machine;
  }

  // --- Time --------------------------------------------------------------------------------

  /** Lets the cluster live until `until`, second by second. */
  catchUp(until: number): void {
    while (this.now + 1000 <= until) this.tick();
  }

  tick(): void {
    this.now += 1000;
    this.seconds++;
    this.drive();
    for (const machine of this.machines.values()) {
      if (!machine.kubelet) continue;
      if (this.seconds % 10 === 0) this.heartbeat(machine);
      tickNode(this, machine);
    }
    // The controllers work through the API server; without one, or without themselves, nothing is corrected.
    if (!this.apiUp()) return;
    if (this.controlPlaneRuns('kube-controller-manager')) {
      const dirty = this.api.version !== this.reconciled || this.seconds % 15 === 0;
      const before = this.api.version;
      reconcile(this, dirty);
      this.reconciled = before;
    }
    schedule(this);
    alertsOf(this);
  }

  /** The kubelet reports what its node is like. */
  private heartbeat(machine: Machine): void {
    const node = this.api.get('Node', machine.name);
    if (!node) return;
    machine.heartbeat = this.now;
    const free = 1 - this.diskUsed(machine) / machine.disk.size;
    const pressure = free < 0.1;
    let changed = false;
    const set = (type: string, bad: boolean, reasons: [bad: string, good: string], messages: [bad: string, good: string], status: Condition['status'] = bad ? 'True' : 'False') => {
      if (this.setCondition(node, type, status, reasons[bad ? 0 : 1], messages[bad ? 0 : 1])) {
        changed = true;
        if (type !== 'Ready' && bad) this.api.event(node, 'Normal', `NodeHas${type}`, `Node ${machine.name} status is now: NodeHas${type}`, 'kubelet');
      }
    };
    set('MemoryPressure', false, ['', 'KubeletHasSufficientMemory'], ['', 'kubelet has sufficient memory available']);
    set('DiskPressure', pressure, ['KubeletHasDiskPressure', 'KubeletHasNoDiskPressure'], ['kubelet has disk pressure', 'kubelet has no disk pressure']);
    set('PIDPressure', false, ['', 'KubeletHasSufficientPID'], ['', 'kubelet has sufficient PID available']);
    const down = !machine.containerd;
    // After a silence the node controller has written off the pods here; the kubelet reports them anew.
    if (node.status.conditions.find((condition) => condition.type === 'Ready')?.status === 'Unknown') for (const run of this.runs.values()) if (run.node === machine.name) run.dirty = true;
    set('Ready', down, ['KubeletNotReady', 'KubeletReady'], ['container runtime is down', 'kubelet is posting ready status'], down ? 'False' : 'True');
    const key = 'node.kubernetes.io/disk-pressure';
    const taints = (node.spec.taints ?? []).filter((taint) => taint.key !== key);
    if (pressure !== (node.spec.taints ?? []).some((taint) => taint.key === key)) {
      node.spec.taints = pressure ? [...taints, { key, effect: 'NoSchedule' }] : taints;
      changed = true;
    }
    if (pressure) {
      const victim = this.podsOn(machine.name).find((pod) => pod.status.phase === 'Running' && !pod.spec.priorityClassName && pod.metadata.ownerReferences?.[0]?.kind !== 'DaemonSet' && !pod.metadata.annotations?.['kubernetes.io/config.mirror']);
      const run = victim && this.runs.get(victim.metadata.uid);
      this.api.event(node, 'Warning', 'EvictionThresholdMet', 'Attempting to reclaim ephemeral-storage', 'kubelet');
      if (run && this.seconds % 20 === 0) evict(this, run, `The node was low on resource: ephemeral-storage. Threshold quantity: ${Math.round((machine.disk.size * GIB) / 10)}, available: ${Math.round((Math.max(0, free) * machine.disk.size * GIB) / 1024)}Ki. `);
    }
    if (changed) this.api.touch(node);
  }

  /** GiB in use on the root disk of a node. */
  diskUsed(machine: Machine): number {
    let bytes = 0;
    for (const [, node] of machine.host.fs.walk('/', { name: 'root', uid: 0, groups: [] })) if (node.type === 'file') bytes += node.size ?? node.content.length;
    const images = [...new Set(machine.images.values())].reduce((sum, image) => sum + image.sizeMi, 0) / 1024;
    return machine.disk.system + images + bytes / GIB;
  }

  // --- The customers -----------------------------------------------------------------------------

  /** Sends a sample of every journey, and spreads the full load over the pods behind it. */
  private drive(): void {
    for (const run of this.runs.values()) run.load = 0;
    if (!this.traffic) return;
    const { host, secure, journeys } = this.traffic;
    const add = (service: string, namespace: string, rps: number) => {
      const found = this.api.get('Service', service, namespace);
      const port = found?.spec.ports?.[0];
      if (!found || !port) return;
      const ready = endpoints(this, found, port).filter((endpoint) => endpoint.ready);
      for (const { run } of ready) run.load += rps / ready.length;
    };
    for (const journey of journeys) {
      const result = http(this, { kind: 'outside' }, { secure, host, port: secure ? 443 : 80, path: journey.path }, { method: journey.method });
      const service = result.path.find((step) => step.startsWith('service/'))?.slice(8);
      const status = result.ok ? result.response.status : 0;
      this.samples.push({ at: this.now, id: journey.id, rps: journey.rps, ok: status >= 200 && status < 400, status });
      if (!service) continue;
      const namespace = 'shop';
      add(service, namespace, journey.rps);
      if (service === 'web') continue;
      add('postgres', namespace, journey.rps);
      if (journey.id === 'checkout') add('payments', namespace, journey.rps);
    }
    if (this.seconds % 30 === 0) this.samples = this.samples.filter((sample) => this.now - sample.at < HISTORY);
  }

  /** Share of good requests over the last `seconds`, for one journey or for all; null without traffic. */
  success(seconds: number, id?: string): number | null {
    const recent = this.samples.filter((sample) => this.now - sample.at < seconds * 1000 && (id === undefined || sample.id === id));
    const total = recent.reduce((sum, sample) => sum + sample.rps, 0);
    return total === 0 ? null : recent.reduce((sum, sample) => sum + (sample.ok ? sample.rps : 0), 0) / total;
  }

  get alerts(): Alert[] {
    return alertsOf(this);
  }

  // --- Questions the parts ask each other ---------------------------------------------------------------

  /** A number that grows with every call, one row for each key: round robin without chance. */
  turn(key: string): number {
    const next = this.turns.get(key) ?? 0;
    this.turns.set(key, next + 1);
    return next;
  }

  serial(): number {
    return ++this.counter;
  }

  podsOn(node: string): Pod[] {
    if (this.placed.version !== this.api.version) {
      const byNode = new Map<string, Pod[]>();
      for (const pod of this.api.list('Pod')) if (pod.spec.nodeName) byNode.set(pod.spec.nodeName, [...(byNode.get(pod.spec.nodeName) ?? []), pod]);
      this.placed = { version: this.api.version, byNode };
    }
    return this.placed.byNode.get(node) ?? [];
  }

  isReady(pod: Pod): boolean {
    return !pod.metadata.deletionTimestamp && pod.status.conditions.some((condition) => condition.type === 'Ready' && condition.status === 'True');
  }

  machine(run: PodRun): Machine | undefined {
    return this.machines.get(run.node);
  }

  /** Whether at least one copy of a control plane program works. One that is about to crash does not count. */
  controlPlaneRuns(name: string): boolean {
    return [...this.runs.values()].some((run) => {
      const { phase, process } = run.main[0];
      return run.pod.metadata.namespace === 'kube-system' && run.pod.metadata.name.startsWith(`${name}-`) && phase === 'running' && process?.app === APPS[name] && !process.app.exit?.(process) && this.machine(run)?.power;
    });
  }

  apiUp(): boolean {
    return this.controlPlaneRuns('kube-apiserver') || this.seconds < 20;
  }

  /** Whether a ready pod runs this program in a namespace. */
  appRuns(app: string, namespace: string): boolean {
    return this.api.list('Pod', namespace).some((pod) => this.isReady(pod) && this.runs.get(pod.metadata.uid)?.main.some((container) => container.image?.app === app));
  }
  metricsUp = (): boolean => this.appRuns('metrics-server', 'kube-system');
  csiUp = (): boolean => this.api.list('Pod', 'kube-system').some((pod) => pod.metadata.labels?.app === 'csi-controller' && this.isReady(pod));

  /** A claim that will be bound as soon as its pod has a place. */
  canProvision(claim: PersistentVolumeClaim): boolean {
    const kind = this.api.get('StorageClass', claim.spec.storageClassName ?? '');
    return kind?.volumeBindingMode === 'WaitForFirstConsumer' && this.csiUp();
  }
  bind = (claim: PersistentVolumeClaim): void => bindClaim(this, claim);

  diskOf(claim: PersistentVolumeClaim): Disk {
    const known = this.disks.get(claim.metadata.uid);
    if (known) return known;
    const disk: Disk = { data: {}, dir: newDir(this.now) };
    this.disks.set(claim.metadata.uid, disk);
    return disk;
  }

  nextPodIp(machine: Machine): string {
    const index = [...this.machines.keys()].indexOf(machine.name) + 1;
    return `10.244.${index}.${2 + (this.lent++ % 250)}`;
  }

  /** Sets a condition. Returns whether its status or reason changed. */
  setCondition(object: KObject, type: string, status: Condition['status'], reason?: string, message?: string): boolean {
    const holder = (object as unknown as { status: { conditions?: Condition[] } }).status;
    holder.conditions ??= [];
    const known = holder.conditions.find((condition) => condition.type === type);
    if (known?.status === status && known.reason === reason && known.message === message) return false;
    const next: Condition = { type, status, lastTransitionTime: known?.status === status ? known.lastTransitionTime : iso(this.now), ...(reason ? { reason } : {}), ...(message ? { message } : {}) };
    if (known) {
      delete known.reason;
      delete known.message;
      Object.assign(known, next);
    } else holder.conditions.push(next);
    return known?.status !== status || known.reason !== reason;
  }

  // --- Use ------------------------------------------------------------------------------------------------------

  /** What a pod uses right now, in millicores and MiB, for each container. */
  usageByContainer(pod: Pod): { name: string; cpu: number; memory: number }[] {
    const run = this.runs.get(pod.metadata.uid);
    return (run?.main ?? []).map(({ spec, process }) => {
      if (!process) return { name: spec.name, cpu: 0, memory: 0 };
      const cpu = process.app.cpu(process);
      return { name: spec.name, cpu: Math.round(Math.min(cpu, process.cpuLimit ?? Infinity)), memory: Math.round(process.app.memory(process)) };
    });
  }
  /** Whether the metrics server has seen every container of a pod at least once. */
  measured = (pod: Pod): boolean => (this.runs.get(pod.metadata.uid)?.main ?? []).every(({ process }) => process !== null && process.uptime >= 15);
  usage(pod: Pod): { cpu: number; memory: number } {
    return this.usageByContainer(pod).reduce((sum, entry) => ({ cpu: sum.cpu + entry.cpu, memory: sum.memory + entry.memory }), { cpu: 0, memory: 0 });
  }
  nodeUsage(name: string): { cpu: number; memory: number } {
    const base = this.machines.get(name)?.role === 'control-plane' ? { cpu: 90, memory: 900 } : { cpu: 60, memory: 640 };
    return this.podsOn(name).reduce((sum, pod) => {
      const usage = this.usage(pod);
      return { cpu: sum.cpu + usage.cpu, memory: sum.memory + usage.memory };
    }, base);
  }
  /** Capacity that pods may ask for on a node. */
  allocatable(name: string): { cpu: number; memory: number } {
    const node = this.api.get('Node', name);
    return { cpu: cpuM(node?.status.allocatable.cpu), memory: memMi(node?.status.allocatable.memory) };
  }
  requestsOf = (pod: Pod): Record<string, number> => podUsage(pod.spec);

  // --- Inside containers --------------------------------------------------------------------------------------------

  /** Runs a command line in a container and returns what it printed. */
  execute(run: PodRun, container: ContainerRun, line: string): { out: string; err: string; code: number } {
    if (!this.shell || !container.image) return { out: '', err: '', code: 0 };
    return this.shell(insideOf(this, run, container), container.image.user, line);
  }

  /** Where connections from a machine or container of the lab start. */
  sourceOf(host: Host): Source {
    const inside = this.insides.get(host.id);
    if (inside) return { kind: 'pod', run: inside.run };
    return host.id.startsWith('node/') ? { kind: 'node', name: host.id.slice(5) } : { kind: 'outside' };
  }

  logsOf(container: ContainerRun, previous: boolean): LogLine[] | null {
    return previous ? container.previous : container.log;
  }
}
