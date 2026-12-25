/**
 * Argo CD at the level above one Application: an ApplicationSet whose git
 * generator turns directories into Applications, what its controller does when
 * a directory is no longer matched, and one sync operation with its hooks and
 * waves on a clock. Behaviour follows the documentation of Argo CD v3.6.
 *
 * Simplified: every directory holds one Deployment, and a volume if the
 * service stores something; generators are re-evaluated at once.
 */

export const ARGO_VERSION = 'v3.6';

// --- ApplicationSet ------------------------------------------------------------------------------

export interface DirectoryRule {
  path: string;
  exclude?: boolean;
}

export interface FleetSpec {
  directories: DirectoryRule[];
  /** `spec.syncPolicy.applicationsSync`: whether vanished entries delete their Application. */
  applicationsSync: 'sync' | 'create-update';
  /** `spec.syncPolicy.preserveResourcesOnDeletion`: no finalizer on the Applications. */
  preserve: boolean;
}

export interface FleetApp {
  /** From `{{.path.basename}}`. */
  name: string;
  path: string;
}

export interface Workload {
  kind: 'Deployment' | 'PersistentVolumeClaim';
  name: string;
  /** The Application that applied it; undefined once nobody looks after it. */
  owner?: string;
}

export interface Fleet {
  apps: FleetApp[];
  workloads: Workload[];
}

/** Directories with a kustomization, by path, and whether the service keeps data on a volume. */
export type Repo = Record<string, { volume: boolean }>;

/** Go's path.Match for the patterns used here: `*` stands for one path segment, never for a slash. */
export function matches(pattern: string, path: string): boolean {
  const [want, have] = [pattern.split('/'), path.split('/')];
  return want.length === have.length && want.every((segment, index) => segment === '*' || segment === have[index]);
}

/** Every directory in the repository, parents included: the generator lists directories, not kustomizations. */
function directoriesOf(repo: Repo): string[] {
  const all = new Set<string>();
  for (const path of Object.keys(repo)) {
    const parts = path.split('/');
    for (let length = 1; length <= parts.length; length += 1) all.add(parts.slice(0, length).join('/'));
  }
  return [...all].sort();
}

/** One entry per matching directory. An exclude rule beats every include rule, whatever the order. */
export function generate(rules: DirectoryRule[], repo: Repo): FleetApp[] {
  const hit = (path: string, exclude: boolean) => rules.some((rule) => (rule.exclude === true) === exclude && matches(rule.path, path));
  return directoriesOf(repo).filter((path) => hit(path, false) && !hit(path, true)).map((path) => ({ name: path.split('/').at(-1) ?? path, path }));
}

export interface FleetChange {
  created: string[];
  moved: string[];
  deletedApps: string[];
  /** Applications kept by the policy although nothing generates them any more. */
  leftovers: string[];
  deletedWorkloads: Workload[];
  /** Applications whose directory cannot be rendered: missing, or without a kustomization. */
  broken: string[];
}

/** One pass of the applicationset-controller, followed by automated syncs. */
export function reconcileFleet(fleet: Fleet, spec: FleetSpec, repo: Repo): FleetChange {
  const wanted = generate(spec.directories, repo);
  const change: FleetChange = { created: [], moved: [], deletedApps: [], leftovers: [], deletedWorkloads: [], broken: [] };
  for (const app of [...fleet.apps]) {
    if (wanted.some((one) => one.name === app.name)) continue;
    if (spec.applicationsSync === 'create-update') {
      change.leftovers.push(app.name);
      continue;
    }
    fleet.apps = fleet.apps.filter((one) => one !== app);
    change.deletedApps.push(app.name);
    const mine = fleet.workloads.filter((workload) => workload.owner === app.name);
    if (spec.preserve) for (const workload of mine) delete workload.owner;
    else {
      change.deletedWorkloads.push(...mine);
      fleet.workloads = fleet.workloads.filter((workload) => !mine.includes(workload));
    }
  }
  for (const want of wanted) {
    const existing = fleet.apps.find((one) => one.name === want.name);
    if (!existing) {
      fleet.apps.push({ ...want });
      change.created.push(want.name);
    } else if (existing.path !== want.path) {
      existing.path = want.path;
      change.moved.push(want.name);
    }
  }
  for (const app of fleet.apps) {
    const source = repo[app.path];
    if (!source) {
      change.broken.push(app.name);
      continue;
    }
    const kinds: Workload['kind'][] = source.volume ? ['Deployment', 'PersistentVolumeClaim'] : ['Deployment'];
    for (const kind of kinds) {
      const live = fleet.workloads.find((workload) => workload.kind === kind && workload.name === app.name);
      if (live) live.owner = app.name;
      else fleet.workloads.push({ kind, name: app.name, owner: app.name });
    }
  }
  return change;
}

export const BEFORE: Repo = { 'apps/checkout': { volume: false }, 'apps/catalog': { volume: false }, 'apps/search': { volume: true }, 'apps/recommend': { volume: false } };
/** The clean-up: two services move into the directory of the team that owns them. */
export const AFTER: Repo = { 'apps/checkout': { volume: false }, 'apps/catalog': { volume: false }, 'apps/discovery/search': { volume: true }, 'apps/discovery/recommend': { volume: false } };
export const MOVED = ['recommend', 'search'];

export const FLEET: FleetSpec = { directories: [{ path: 'apps/*' }], applicationsSync: 'sync', preserve: false };

export function runningFleet(spec: FleetSpec = FLEET, repo: Repo = BEFORE): Fleet {
  const fleet: Fleet = { apps: [], workloads: [] };
  reconcileFleet(fleet, spec, repo);
  return fleet;
}

/** The ApplicationSet as it stands in Git. */
export function fleetYaml(spec: FleetSpec): string[] {
  return [
    'apiVersion: argoproj.io/v1alpha1',
    'kind: ApplicationSet',
    'metadata: { name: shop-prod, namespace: argocd }',
    'spec:',
    '  goTemplate: true',
    '  goTemplateOptions: ["missingkey=error"]',
    ...(spec.applicationsSync !== 'sync' || spec.preserve ? ['  syncPolicy:', ...(spec.applicationsSync !== 'sync' ? [`    applicationsSync: ${spec.applicationsSync}`] : []), ...(spec.preserve ? ['    preserveResourcesOnDeletion: true'] : [])] : []),
    '  generators:',
    '    - git:',
    '        repoURL: https://git.example.com/shop/deploy.git',
    '        revision: main',
    '        directories:',
    ...spec.directories.flatMap((rule) => [`          - path: ${rule.path}`, ...(rule.exclude ? ['            exclude: true'] : [])]),
    '  template:',
    "    metadata: { name: '{{.path.basename}}' }",
    '    spec:',
    '      project: shop',
    "      source: { repoURL: https://git.example.com/shop/deploy.git, targetRevision: main, path: '{{.path.path}}' }",
    '      destination: { server: https://kubernetes.default.svc, namespace: shop }',
    '      syncPolicy: { automated: { prune: true, selfHeal: true } }',
  ];
}

// --- One sync operation --------------------------------------------------------------------------

export type Phase = 'PreSync' | 'Sync' | 'PostSync';
const PHASES: Phase[] = ['PreSync', 'Sync', 'PostSync'];
/** The pause between waves, `controller.sync.wave.delay.seconds`. */
export const WAVE_DELAY_S = 2;

export interface SyncItem {
  kind: string;
  name: string;
  phase: Phase;
  wave: number;
  /** Seconds from applying it until it is healthy (or complete). */
  readyS: number;
  /** A resource that must exist before this one can start. */
  needs?: string;
  /** `activeDeadlineSeconds` of a hook Job. */
  deadlineS?: number;
}

export interface SyncRow extends SyncItem {
  start: number;
  end?: number;
  status: 'Healthy' | 'Failed' | 'waiting';
}

export interface SyncRun {
  phase: 'Succeeded' | 'Failed' | 'Running';
  message: string;
  rows: SyncRow[];
  /** When the operation ended; undefined while it runs. There is no timeout by default. */
  endedAt?: number;
}

export function runSync(items: SyncItem[]): SyncRun {
  const rows: SyncRow[] = [];
  let clock = 0;
  for (const phase of PHASES) {
    const waves = [...new Set(items.filter((item) => item.phase === phase).map((item) => item.wave))].sort((a, b) => a - b);
    for (const wave of waves) {
      const group = items.filter((item) => item.phase === phase && item.wave === wave);
      const here = group.map((item): SyncRow => {
        const possible = item.needs === undefined || rows.some((row) => row.name === item.needs) || group.some((other) => other.name === item.needs);
        const readyS = possible ? item.readyS : Number.POSITIVE_INFINITY;
        if (item.deadlineS !== undefined && readyS > item.deadlineS) return { ...item, start: clock, end: clock + item.deadlineS, status: 'Failed' };
        return Number.isFinite(readyS) ? { ...item, start: clock, end: clock + readyS, status: 'Healthy' } : { ...item, start: clock, status: 'waiting' };
      });
      rows.push(...here);
      const stuck = here.find((row) => row.status === 'waiting');
      if (stuck) {
        const what = stuck.phase === 'Sync' ? 'healthy state of' : 'completion of hook';
        const group = stuck.kind === 'Job' ? 'batch/' : stuck.kind === 'Deployment' ? 'apps/' : '';
        return { phase: 'Running', message: `waiting for ${what} ${group}${stuck.kind}/${stuck.name}`, rows };
      }
      clock = Math.max(...here.map((row) => row.end ?? clock));
      if (here.some((row) => row.status === 'Failed')) return { phase: 'Failed', message: 'one or more synchronization tasks completed unsuccessfully', rows, endedAt: clock };
      clock += WAVE_DELAY_S;
    }
  }
  return { phase: 'Succeeded', message: 'successfully synced (all tasks run)', rows, endedAt: clock - WAVE_DELAY_S };
}
