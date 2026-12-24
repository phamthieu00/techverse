/**
 * A small, deterministic model of the parts of Docker that Container Yard
 * teaches: a BuildKit-style build cache over Dockerfile instructions, layers
 * and content-addressed images, a registry that maps tags to manifests, and a
 * host that only pulls a tag when it does not have it already.
 *
 * Simplifications, on purpose: digests come from a non-cryptographic hash
 * (they only need to be stable and unique here), a stage's filesystem is a flat
 * map of the files the lessons care about, and `npm` steps have fixed sizes and
 * durations instead of really installing anything.
 */

// --- Digests ---------------------------------------------------------------------

/** A stand-in for sha256: FNV-1a run eight times with different seeds. Stable, not secure. */
export function digest(text: string): string {
  let out = '';
  for (let round = 0; round < 8; round += 1) {
    let h = (0x811c9dc5 ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return `sha256:${out}`;
}

/** The 12-character form Docker prints for ids and layers. */
export function short(value: string): string {
  return value.replace('sha256:', '').slice(0, 12);
}

/** Sizes the way the Docker CLI prints them: decimal units. */
export function formatBytes(bytes: number): string {
  if (bytes >= 100e6) return `${Math.round(bytes / 1e6)}MB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)}MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)}kB`;
  return `${bytes}B`;
}

// --- Dockerfiles and build contexts ----------------------------------------------------

export interface ContextFile {
  bytes: number;
  content: string;
}

/** The build context after `.dockerignore`: what `docker build .` sends to the builder. */
export type Context = Record<string, ContextFile>;

export type Instruction =
  | { op: 'FROM'; image: string; stage?: string }
  | { op: 'COPY'; sources: string[]; dest: string; from?: string }
  | { op: 'RUN'; command: string }
  | { op: 'WORKDIR' | 'ENV' | 'USER' | 'EXPOSE' | 'CMD'; value: string };

export function instructionText(instruction: Instruction): string {
  switch (instruction.op) {
    case 'FROM':
      return `FROM ${instruction.image}${instruction.stage ? ` AS ${instruction.stage}` : ''}`;
    case 'COPY':
      return `COPY ${instruction.from ? `--from=${instruction.from} ` : ''}${instruction.sources.join(' ')} ${instruction.dest}`;
    case 'RUN':
      return `RUN ${instruction.command}`;
    default:
      return `${instruction.op} ${instruction.value}`;
  }
}

export function dockerfileText(dockerfile: Instruction[]): string {
  return dockerfile.map((instruction, index) => (instruction.op === 'FROM' && index > 0 ? `\n${instructionText(instruction)}` : instructionText(instruction))).join('\n');
}

export interface Layer {
  digest: string;
  bytes: number;
  createdBy: string;
}

export interface BaseImage {
  ref: string;
  digest: string;
  layers: Layer[];
}

/** node:22-alpine, with layer sizes rounded from the real image. */
export const NODE_BASE: BaseImage = {
  ref: 'node:22-alpine',
  digest: digest('docker.io/library/node:22-alpine'),
  layers: [
    { digest: digest('alpine-rootfs'), bytes: 8_400_000, createdBy: 'ADD alpine-minirootfs.tar.gz / # base' },
    { digest: digest('node-binaries'), bytes: 147_600_000, createdBy: 'RUN addgroup … && install node # base' },
    { digest: digest('yarn'), bytes: 5_300_000, createdBy: 'RUN install yarn # base' },
    { digest: digest('entrypoint'), bytes: 400, createdBy: 'COPY docker-entrypoint.sh /usr/local/bin/ # base' },
  ],
};

interface RunEffect {
  seconds: number;
  bytes: number;
  apply(files: Record<string, string>, workdir: string): Record<string, string>;
}

/** What each RUN command the stories use does to the stage's filesystem. */
const RUN_EFFECTS: Record<string, RunEffect> = {
  'npm ci': {
    seconds: 41.2,
    bytes: 182_400_000,
    apply: (files, workdir) => ({ [`${workdir}/node_modules/.package-lock.json`]: `all:${files[`${workdir}/package-lock.json`] ?? 'no lockfile'}` }),
  },
  'npm ci --omit=dev': {
    seconds: 17.8,
    bytes: 46_100_000,
    apply: (files, workdir) => ({ [`${workdir}/node_modules/.package-lock.json`]: `prod:${files[`${workdir}/package-lock.json`] ?? 'no lockfile'}` }),
  },
  'npm run build': {
    seconds: 6.4,
    bytes: 2_100_000,
    apply: (files, workdir) => {
      const out: Record<string, string> = {};
      for (const [path, content] of Object.entries(files)) {
        const match = path.startsWith(`${workdir}/src/`) && path.endsWith('.ts');
        if (match) out[path.replace(`${workdir}/src/`, `${workdir}/dist/`).replace(/\.ts$/, '.js')] = content;
      }
      return out;
    },
  },
};

export interface BuildStep {
  /** BuildKit's vertex label: `[2/6]`, `[build 3/6]`. */
  label: string;
  text: string;
  cached: boolean;
  seconds: number;
  layer?: Layer;
}

export interface Image {
  /** The image id: the digest of its config. */
  id: string;
  /** The manifest digest, the one a registry and `@sha256:` references use. */
  manifest: string;
  layers: Layer[];
  bytes: number;
  files: Record<string, string>;
  cmd: string;
}

export interface BuildResult {
  steps: BuildStep[];
  image: Image;
  seconds: number;
  contextBytes: number;
}

/** The instructions BuildKit shows as numbered build steps. */
const VISIBLE = new Set<Instruction['op']>(['FROM', 'WORKDIR', 'COPY', 'RUN']);

/** Layers by cache key: what BuildKit keeps between builds on one machine. */
export type BuildCache = Map<string, Layer>;

interface Stage {
  name: string;
  key: string;
  workdir: string;
  files: Record<string, string>;
  layers: Layer[];
  cmd: string;
}

function filesKey(files: Record<string, string>): string {
  return digest(
    Object.keys(files)
      .sort()
      .map((path) => `${path}=${files[path] ?? ''}`)
      .join('\n'),
  );
}

function joinPath(workdir: string, dest: string, file: string): string {
  const base = dest === '.' || dest === './' ? workdir : dest.startsWith('/') ? dest.replace(/\/$/, '') : `${workdir}/${dest.replace(/^\.\//, '').replace(/\/$/, '')}`;
  return `${base}/${file}`;
}

/**
 * Builds a Dockerfile the way BuildKit decides what to rerun: each step's cache
 * key is its parent's key, its instruction text and, for COPY, a checksum of
 * the files it copies. The first miss changes every key after it in that stage.
 * `buildNumber` makes a re-executed RUN produce a new layer, as npm installs do.
 */
export function buildImage(dockerfile: Instruction[], context: Context, cache: BuildCache, buildNumber: number): BuildResult {
  const stages: Stage[] = [];
  const steps: BuildStep[] = [];
  const counts = new Map<number, number>();
  let stageIndex = -1;
  for (const instruction of dockerfile) {
    if (instruction.op === 'FROM') stageIndex += 1;
    if (VISIBLE.has(instruction.op)) counts.set(stageIndex, (counts.get(stageIndex) ?? 0) + 1);
  }
  const multiStage = counts.size > 1;
  let seconds = 0;
  let position = 0;
  let current: Stage | undefined;

  for (const instruction of dockerfile) {
    const text = instructionText(instruction);
    if (instruction.op === 'FROM') {
      const name = instruction.stage ?? `stage-${stages.length}`;
      current = { name, key: digest(`from:${NODE_BASE.digest}`), workdir: '/', files: {}, layers: [...NODE_BASE.layers], cmd: '' };
      stages.push(current);
      position = 0;
    }
    if (!current) throw new Error('Dockerfile must start with FROM');
    const stage = current;
    if (!VISIBLE.has(instruction.op)) {
      // ENV, USER, EXPOSE, CMD only change the image config: BuildKit prints no step for them.
      if (instruction.op === 'CMD') stage.cmd = instruction.value;
      stage.key = digest(`${stage.key}|${text}`);
      continue;
    }
    position += 1;
    const total = counts.get(stages.length - 1) ?? 0;
    const label = multiStage ? `[${stage.name} ${position}/${total}]` : `[${position}/${total}]`;

    if (instruction.op === 'FROM') {
      const cached = cache.has(stage.key);
      cache.set(stage.key, NODE_BASE.layers[0] as Layer);
      const took = cached ? 0 : 4.8;
      seconds += took;
      steps.push({ label, text: `FROM docker.io/library/${NODE_BASE.ref}@${short(NODE_BASE.digest)}…`, cached, seconds: took });
      continue;
    }

    let added: Record<string, string> = {};
    let bytes = 0;
    let runSeconds = 0;
    let inputs = '';
    if (instruction.op === 'COPY') {
      if (instruction.from) {
        const source = stages.find((candidate) => candidate.name === instruction.from);
        const prefix = instruction.sources[0] ?? '';
        for (const [path, content] of Object.entries(source?.files ?? {})) {
          if (path.startsWith(`${prefix}/`)) added[joinPath(stage.workdir, instruction.dest, path.slice(prefix.length + 1))] = content;
        }
        bytes = RUN_EFFECTS['npm run build']?.bytes ?? 0;
      } else {
        const wanted = instruction.sources.includes('.') ? Object.keys(context) : instruction.sources.filter((path) => path in context);
        for (const path of wanted) {
          added[joinPath(stage.workdir, instruction.dest, path)] = context[path]?.content ?? '';
          bytes += context[path]?.bytes ?? 0;
        }
      }
      inputs = filesKey(added);
      runSeconds = 0.3;
    } else if (instruction.op === 'RUN') {
      const effect = RUN_EFFECTS[instruction.command];
      if (!effect) throw new Error(`no model for ${text}`);
      added = effect.apply(stage.files, stage.workdir);
      bytes = effect.bytes;
      runSeconds = effect.seconds;
    } else if (instruction.op === 'WORKDIR') {
      stage.workdir = instruction.value;
    }

    stage.key = digest(`${stage.key}|${text}|${inputs}`);
    const makesLayer = instruction.op === 'COPY' || instruction.op === 'RUN';
    const hit = cache.get(stage.key);
    const cached = hit !== undefined;
    let layer: Layer | undefined;
    if (makesLayer) {
      layer = hit ?? { digest: digest(`layer:${stage.key}${instruction.op === 'RUN' ? `#${buildNumber}` : ''}`), bytes, createdBy: text };
      stage.layers.push(layer);
      Object.assign(stage.files, added);
    }
    cache.set(stage.key, layer ?? { digest: stage.key, bytes: 0, createdBy: text });
    const took = cached ? 0 : makesLayer ? runSeconds : 0;
    seconds += took;
    steps.push({ label, text, cached, seconds: took, ...(layer ? { layer } : {}) });
  }

  const final = stages[stages.length - 1];
  if (!final) throw new Error('empty Dockerfile');
  const id = digest(`config:${final.layers.map((layer) => layer.digest).join(',')}|${final.cmd}`);
  const image: Image = {
    id,
    manifest: digest(`manifest:${id}`),
    layers: final.layers,
    bytes: final.layers.reduce((sum, layer) => sum + layer.bytes, 0),
    files: { ...final.files },
    cmd: final.cmd,
  };
  const contextBytes = Object.values(context).reduce((sum, file) => sum + file.bytes, 0);
  return { steps, image, seconds: Math.round(seconds * 10) / 10, contextBytes };
}

/** The build log, BuildKit style, one line per entry. */
export function buildLog(result: BuildResult, tag: string): string[] {
  const lines = [`#1 [internal] load build definition from Dockerfile`, `#2 [internal] load .dockerignore`, `#3 [internal] load build context`, `#3 transferring context: ${formatBytes(result.contextBytes)} done`];
  result.steps.forEach((step, index) => {
    const n = index + 4;
    lines.push(`#${n} ${step.label} ${step.text}`);
    lines.push(step.cached ? `#${n} CACHED` : `#${n} DONE ${step.seconds.toFixed(1)}s`);
  });
  lines.push(`#${result.steps.length + 4} exporting to image`, `#${result.steps.length + 4} writing image ${result.image.id} done`, `#${result.steps.length + 4} naming to ${tag} done`);
  return lines;
}

// --- Registry and hosts -------------------------------------------------------------

export interface Registry {
  host: string;
  /** `repo:tag` → manifest digest. Tags move; manifests never change. */
  tags: Record<string, string>;
  manifests: Record<string, Image>;
  blobs: Set<string>;
}

export function newRegistry(host: string): Registry {
  return { host, tags: {}, manifests: {}, blobs: new Set(NODE_BASE.layers.map((layer) => layer.digest)) };
}

export interface Reference {
  /** `registry.example.com/shop/checkout-api` */
  repository: string;
  tag?: string;
  digest?: string;
}

export function parseRef(ref: string): Reference {
  const at = ref.indexOf('@');
  if (at >= 0) return { repository: ref.slice(0, at), digest: ref.slice(at + 1) };
  const colon = ref.lastIndexOf(':');
  if (colon > ref.lastIndexOf('/')) return { repository: ref.slice(0, colon), tag: ref.slice(colon + 1) };
  return { repository: ref, tag: 'latest' };
}

function pathOf(registry: Registry, repository: string): string {
  return repository.startsWith(`${registry.host}/`) ? repository.slice(registry.host.length + 1) : repository;
}

/** `docker push repo:tag`: upload missing layers, then point the tag at the manifest. */
export function pushImage(registry: Registry, ref: string, image: Image): { output: string[]; uploaded: number; uploadedBytes: number } {
  const { repository, tag = 'latest' } = parseRef(ref);
  const output = [`The push refers to repository [${repository}]`];
  let uploaded = 0;
  let uploadedBytes = 0;
  for (const layer of [...image.layers].reverse()) {
    if (registry.blobs.has(layer.digest)) {
      output.push(`${short(layer.digest)}: Layer already exists`);
    } else {
      registry.blobs.add(layer.digest);
      uploaded += 1;
      uploadedBytes += layer.bytes;
      output.push(`${short(layer.digest)}: Pushed`);
    }
  }
  registry.manifests[image.manifest] = image;
  registry.tags[`${pathOf(registry, repository)}:${tag}`] = image.manifest;
  output.push(`${tag}: digest: ${image.manifest} size: ${1200 + image.layers.length * 160}`);
  return { output, uploaded, uploadedBytes };
}

/** What the registry would serve for a reference right now. */
export function resolveRemote(registry: Registry, ref: string): Image | undefined {
  const parsed = parseRef(ref);
  const manifest = parsed.digest ?? registry.tags[`${pathOf(registry, parsed.repository)}:${parsed.tag ?? 'latest'}`];
  return manifest ? registry.manifests[manifest] : undefined;
}

export interface LocalImage {
  image: Image;
  /** e.g. `2 days ago`: how `docker image ls` would describe it at this point of the story. */
  created: string;
}

export interface Container {
  id: string;
  name: string;
  /** The reference it was started from, as `docker ps` shows it. */
  ref: string;
  imageId: string;
  status: string;
}

export interface Host {
  name: string;
  images: Record<string, LocalImage>;
  /** `repo:tag` → image id. */
  tags: Record<string, string>;
  /** manifest digest → image id, from earlier pulls. */
  repoDigests: Record<string, string>;
  layers: Set<string>;
  containers: Container[];
  /** How many containers this host has ever created: every new one gets a new id. */
  created: number;
}

export function newHost(name: string): Host {
  return { name, images: {}, tags: {}, repoDigests: {}, layers: new Set(), containers: [], created: 0 };
}

function localImageFor(host: Host, ref: string): Image | undefined {
  const parsed = parseRef(ref);
  const id = parsed.digest ? host.repoDigests[parsed.digest] : host.tags[`${parsed.repository}:${parsed.tag ?? 'latest'}`];
  return id ? host.images[id]?.image : undefined;
}

/** `docker pull ref`. */
export function pullImage(host: Host, registry: Registry, ref: string, created: string): { output: string[]; image?: Image } {
  const parsed = parseRef(ref);
  const image = resolveRemote(registry, ref);
  const label = parsed.digest ?? parsed.tag ?? 'latest';
  if (!image) return { output: [`Error response from daemon: manifest for ${ref} not found: manifest unknown: manifest unknown`] };
  const output = [`${label}: Pulling from ${pathOf(registry, parsed.repository)}`];
  for (const layer of image.layers) {
    if (host.layers.has(layer.digest)) {
      output.push(`${short(layer.digest)}: Already exists`);
    } else {
      host.layers.add(layer.digest);
      output.push(`${short(layer.digest)}: Pull complete`);
    }
  }
  const before = localImageFor(host, ref);
  host.images[image.id] = host.images[image.id] ?? { image, created };
  host.repoDigests[image.manifest] = image.id;
  if (parsed.tag) host.tags[`${parsed.repository}:${parsed.tag}`] = image.id;
  output.push(`Digest: ${image.manifest}`);
  output.push(before?.id === image.id ? `Status: Image is up to date for ${ref}` : `Status: Downloaded newer image for ${ref}`);
  return { output, image };
}

export type PullPolicy = 'missing' | 'always';

/**
 * `docker run -d --name … ref`. With the default `--pull=missing`, a reference
 * the host already has is used as is: the registry is not even asked.
 */
export function runContainer(host: Host, registry: Registry, name: string, ref: string, pull: PullPolicy = 'missing'): { output: string[]; container?: Container; pulled: boolean } {
  let image = localImageFor(host, ref);
  const output: string[] = [];
  let pulled = false;
  if (!image || pull === 'always') {
    if (!image) output.push(`Unable to find image '${ref}' locally`);
    const result = pullImage(host, registry, ref, 'Less than a second ago');
    output.push(...result.output);
    image = result.image;
    pulled = true;
  }
  if (!image) return { output, pulled };
  if (host.containers.some((container) => container.name === name)) {
    output.push(`docker: Error response from daemon: Conflict. The container name "/${name}" is already in use.`);
    return { output, pulled };
  }
  host.created += 1;
  const container: Container = { id: digest(`container:${host.name}:${name}:${host.created}:${image.id}`).slice(7, 71), name, ref, imageId: image.id, status: 'Up 3 seconds' };
  host.containers.push(container);
  output.push(container.id);
  return { output, container, pulled };
}

export function removeContainer(host: Host, name: string): string {
  const before = host.containers.length;
  host.containers = host.containers.filter((container) => container.name !== name);
  return before === host.containers.length ? `Error response from daemon: No such container: ${name}` : name;
}

/** `docker image prune -f`: only dangling images (no tag) that no container uses. */
export function pruneImages(host: Host): string[] {
  const tagged = new Set(Object.values(host.tags));
  const used = new Set(host.containers.map((container) => container.imageId));
  const removed = Object.keys(host.images).filter((id) => !tagged.has(id) && !used.has(id));
  let reclaimed = 0;
  for (const id of removed) {
    reclaimed += host.images[id]?.image.layers.reduce((sum, layer) => sum + layer.bytes, 0) ?? 0;
    delete host.images[id];
  }
  return [...(removed.length > 0 ? ['Deleted Images:', ...removed.map((id) => `deleted: ${id}`), ''] : []), `Total reclaimed space: ${formatBytes(reclaimed)}`];
}

export function containerImage(host: Host, name: string): Image | undefined {
  const container = host.containers.find((candidate) => candidate.name === name);
  return container ? host.images[container.imageId]?.image : undefined;
}
