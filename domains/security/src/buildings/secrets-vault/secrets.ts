/**
 * Small models behind the Secrets Vault: how a rotated database credential
 * reaches a fleet of pods (the lab), and where a leaked API key can still be
 * harvested after the team believed it was gone (the challenge).
 *
 * Simplifications, which the lesson states as well:
 *   - Time in the rotation model is whole minutes from the moment the rotation
 *     job writes the new credential. Every pod opens a new connection every
 *     four minutes at a fixed offset; real pools open them on demand.
 *   - A mounted Secret volume reaches pod i after 1 or 2 minutes (kubelet sync
 *     period plus cache delay). The real delay varies and has no hard bound.
 *   - The rotation job updates the secrets manager and the Kubernetes Secret
 *     at the same instant. With External Secrets Operator there is also its
 *     `refreshInterval` in between.
 *   - Every secret in this building is fake. Values are built from a visible
 *     `EXAMPLE` marker and runs of `x`, so they match no real provider format.
 */

// --- Rotating a database credential across a fleet --------------------------------------

/** AWS Secrets Manager calls these the single-user and alternating-users rotation strategies. */
export type RotationStrategy = 'single-user' | 'alternating-users';
/** How the pod gets the credential: an env var, a Secret file mounted with `subPath`, or a whole Secret volume. */
export type Delivery = 'env' | 'subpath' | 'volume';

export interface RotationPlan {
  strategy: RotationStrategy;
  delivery: Delivery;
  /** Run `kubectl rollout restart` after the Secret is updated. */
  restart: boolean;
  /** Minutes the old credential keeps working after the new one exists (alternating users only). */
  grace: number;
}

export const PODS = 12;
/** Minutes simulated after the rotation starts. */
export const HORIZON = 180;
/** The old password was printed in a CI log: it must stop working within this many minutes. */
export const LEAK_BUDGET = 60;
/** Each pod opens a connection every this many minutes (pool `maxLifetime` churn). */
export const CONNECT_EVERY = 4;
/** `kubectl rollout restart` starts this many minutes in. */
export const RESTART_AT = 5;
/** maxSurge 25% of 12 pods: three pods at a time, each batch ready after three minutes. */
export const BATCH = 3;
export const BATCH_MINUTES = 3;

export const OLD_USER = 'orders_app';
export const CLONE_USER = 'orders_app_clone';

export const DEFAULT_PLAN: RotationPlan = { strategy: 'single-user', delivery: 'env', restart: false, grace: 0 };

export function podName(index: number): string {
  const suffixes = ['7xk2p', 'b4m9q', 'c8n1r', 'd2w6s', 'f5t3v', 'g9h7z', 'j3k8x', 'k6p2l', 'm1q5n', 'p7r4d', 'q2s9f', 'r8v3g'];
  return `orders-6d9f8b7c5-${suffixes[index % suffixes.length] ?? 'xxxxx'}`;
}

/** Minutes until a mounted Secret volume shows the new file in pod `index`. */
export function propagation(index: number): number {
  return 1 + (index % 2);
}

export function restartTime(index: number): number {
  return RESTART_AT + Math.floor(index / BATCH) * BATCH_MINUTES;
}

/** Minute at which pod `index` starts using the new credential, or null if it never does. */
export function switchTime(plan: RotationPlan, index: number): number | null {
  const candidates: number[] = [];
  if (plan.delivery === 'volume') candidates.push(propagation(index));
  if (plan.restart) candidates.push(restartTime(index));
  return candidates.length === 0 ? null : Math.min(...candidates);
}

/** Minute from which the old credential no longer logs in. */
export function oldRevokedAt(plan: RotationPlan): number {
  return plan.strategy === 'single-user' ? 0 : Math.max(0, plan.grace);
}

export interface PodRun {
  name: string;
  switchedAt: number | null;
  attempts: number;
  failures: number;
  firstFailure: number | null;
}

export interface RotationRun {
  pods: PodRun[];
  failures: number;
  /** Minutes the leaked credential kept working after the rotation started. */
  leakWindow: number;
  converged: number;
  /** User name that a pod still on the old credential logs in as. */
  oldUser: string;
  newUser: string;
}

export function runRotation(plan: RotationPlan): RotationRun {
  const revoked = oldRevokedAt(plan);
  const pods: PodRun[] = [];
  for (let index = 0; index < PODS; index += 1) {
    const switchedAt = switchTime(plan, index);
    const run: PodRun = { name: podName(index), switchedAt, attempts: 0, failures: 0, firstFailure: null };
    const times = new Set<number>();
    for (let at = index % CONNECT_EVERY; at < HORIZON; at += CONNECT_EVERY) times.add(at);
    if (switchedAt !== null && plan.restart && switchedAt === restartTime(index)) times.add(switchedAt);
    for (const at of [...times].sort((a, b) => a - b)) {
      run.attempts += 1;
      const usesNew = switchedAt !== null && at >= switchedAt;
      const ok = usesNew || at < revoked;
      if (!ok) {
        run.failures += 1;
        if (run.firstFailure === null) run.firstFailure = at;
      }
    }
    pods.push(run);
  }
  return {
    pods,
    failures: pods.reduce((sum, pod) => sum + pod.failures, 0),
    leakWindow: revoked,
    converged: pods.filter((pod) => pod.switchedAt !== null).length,
    oldUser: OLD_USER,
    newUser: plan.strategy === 'single-user' ? OLD_USER : CLONE_USER,
  };
}

// --- A leaked API key: where copies live ------------------------------------------------

/** Fake key material, deliberately unlike any real provider format. */
export function fakeKey(version: number): string {
  return `prc_demo_v${version}_EXAMPLE${'x'.repeat(16)}`;
}

export function keyId(version: number): string {
  return `key_EXAMPLE_00${version}`;
}

export interface Commit {
  sha: string;
  date: string;
  message: string;
  /** Key version present in `config/.env.production` after this commit, if any. */
  envKey: number | null;
}

export interface Layer {
  digest: string;
  createdBy: string;
  size: string;
  /** Key version inside `/app/.env` in this layer, if the layer adds it. */
  envKey: number | null;
}

export interface Image {
  tag: string;
  layers: Layer[];
}

export interface LeakWorld {
  /** Versions the provider still accepts. */
  active: number[];
  /** Version the storefront uses in production. */
  appKey: number;
  repoPublic: boolean;
  history: Commit[];
  registryPublic: boolean;
  images: Image[];
  /** Does the CI job still write `.env` into the build context? */
  ciWritesEnv: boolean;
  /** Is `.env` excluded by `.dockerignore`? */
  dockerignoreEnv: boolean;
  /** Does the final image come from a separate stage that copies only build output? */
  multiStage: boolean;
  /** Versions the attacker harvested before the fix. Nobody can take those back. */
  harvested: number[];
}

const HISTORY: Commit[] = [
  { sha: '4b1e9a07c3d2f816', date: '2026-11-02T10:12:44+07:00', message: 'Initial storefront theme', envKey: null },
  { sha: '9f3c1e2d77a04b58', date: '2026-12-18T16:41:09+07:00', message: 'Add Parcelo shipping labels', envKey: 1 },
  { sha: 'c27d5b0e19f6a3c4', date: '2026-12-19T09:05:31+07:00', message: 'Remove .env.production, oops', envKey: null },
  { sha: 'e81a6f4c2b9d0357', date: '2026-12-21T14:22:18+07:00', message: 'Checkout: show label tracking link', envKey: null },
];

function layersFor(tag: string, baked: number | null, multiStage = false): Layer[] {
  const seed = tag.replace(/\D/g, '');
  const digest = (n: number) => `sha256:${seed}${n}a7c0e5f2b9d18436`;
  if (multiStage) {
    return [
      { digest: digest(1), createdBy: '/bin/sh -c #(nop) ADD file:5b0f… in /   # node:22-alpine base', size: '7.8MB', envKey: null },
      { digest: digest(2), createdBy: 'WORKDIR /app', size: '0B', envKey: null },
      { digest: digest(3), createdBy: 'COPY /app/dist /app/dist # buildkit (from stage build)', size: '23.6MB', envKey: null },
      { digest: digest(4), createdBy: 'COPY /app/node_modules /app/node_modules # buildkit (from stage build)', size: '141MB', envKey: null },
      { digest: digest(5), createdBy: 'CMD ["node" "dist/server.js"]', size: '0B', envKey: null },
    ];
  }
  return [
    { digest: digest(1), createdBy: '/bin/sh -c #(nop) ADD file:5b0f… in /   # node:22-alpine base', size: '7.8MB', envKey: null },
    { digest: digest(2), createdBy: 'WORKDIR /app', size: '0B', envKey: null },
    { digest: digest(3), createdBy: 'COPY . /app # buildkit', size: '41.2MB', envKey: baked },
    { digest: digest(4), createdBy: 'RUN /bin/sh -c npm ci && npm run build && rm -f /app/.env # buildkit', size: '186MB', envKey: null },
    { digest: digest(5), createdBy: 'CMD ["node" "server.js"]', size: '0B', envKey: null },
  ];
}

/** The world as it is now: v1 leaked in Git and was rotated; v2 is baked into every image built since. */
export const LEAKED: LeakWorld = {
  active: [2],
  appKey: 2,
  repoPublic: true,
  history: HISTORY,
  registryPublic: true,
  images: [
    { tag: '2.4.0', layers: layersFor('2.4.0', 2) },
    { tag: '2.4.1', layers: layersFor('2.4.1', 2) },
  ],
  ciWritesEnv: true,
  dockerignoreEnv: false,
  multiStage: false,
  harvested: [1, 2],
};

export type LeakFix = 'purge-history' | 'private-registry' | 'rotate-again' | 'multi-stage' | 'runtime-secret';

export function bakesKey(world: LeakWorld): boolean {
  return world.ciWritesEnv && !world.dockerignoreEnv && !world.multiStage;
}

function build(world: LeakWorld, tag: string, key: number): LeakWorld {
  const baked = bakesKey(world) ? key : null;
  return { ...world, images: [...world.images, { tag, layers: layersFor(tag, baked) }] };
}

export function applyLeakFix(fix?: string): LeakWorld {
  const world: LeakWorld = { ...LEAKED, images: [...LEAKED.images], history: [...LEAKED.history] };
  switch (fix) {
    case 'purge-history':
      return { ...world, history: world.history.map((commit) => ({ ...commit, envKey: null })) };
    case 'private-registry':
      return { ...world, registryPublic: false };
    case 'rotate-again':
      return { ...build(world, '2.4.2', 3), active: [3], appKey: 3 };
    case 'multi-stage':
      return { ...world, multiStage: true, images: [...world.images, { tag: '2.4.2', layers: layersFor('2.4.2', null, true) }] };
    case 'runtime-secret': {
      const clean: LeakWorld = { ...world, ciWritesEnv: false, dockerignoreEnv: true };
      return { ...build(clean, '2.4.2', 3), active: [3], appKey: 3 };
    }
    default:
      return world;
  }
}

/** Every key version an outsider can read from public sources right now. */
export function publicKeys(world: LeakWorld): number[] {
  const found = new Set<number>();
  if (world.repoPublic) for (const commit of world.history) if (commit.envKey !== null) found.add(commit.envKey);
  if (world.registryPublic) for (const image of world.images) for (const layer of image.layers) if (layer.envKey !== null) found.add(layer.envKey);
  return [...found].sort((a, b) => a - b);
}

export interface LeakVerdict {
  /** Everything the attacker holds: harvested before, plus what is public now. */
  held: number[];
  /** Of those, the versions the provider still accepts. */
  usable: number[];
  appWorks: boolean;
  /** Does the next build still put a key in an image layer? */
  bakesKey: boolean;
}

export function judge(world: LeakWorld): LeakVerdict {
  const held = [...new Set([...world.harvested, ...publicKeys(world)])].sort((a, b) => a - b);
  return {
    held,
    usable: held.filter((version) => world.active.includes(version)),
    appWorks: world.active.includes(world.appKey),
    bakesKey: bakesKey(world),
  };
}
