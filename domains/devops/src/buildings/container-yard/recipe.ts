/**
 * A build recipe for checkout-api on CI runners, which start with an empty
 * cache every time. The service depends on a native PDF add-on that is
 * published for glibc only, and the cluster has amd64 and arm64 nodes. The
 * model answers what a reviewer would ask: which binary is in which image,
 * does it start, how big is it, how long does the second build take, and who
 * can read the npm token. Times and sizes are round numbers for the exercise.
 */

export type Arch = 'amd64' | 'arm64';
export type Base = 'node' | 'slim' | 'alpine' | 'distroless';
export type Strategy = 'emulate' | 'split' | 'all-native';
export type SecretWay = 'copy-rm' | 'arg' | 'secret';
export type CacheExport = 'none' | 'min' | 'max';

export interface Recipe {
  base: Base;
  platforms: Arch[];
  strategy: Strategy;
  secret: SecretWay;
  cache: CacheExport;
}

export const BASES: Record<Base, { image: string; sizeMb: number; libc: 'glibc' | 'musl' }> = {
  node: { image: 'node:22', sizeMb: 1120, libc: 'glibc' },
  slim: { image: 'node:22-slim', sizeMb: 230, libc: 'glibc' },
  alpine: { image: 'node:22-alpine', sizeMb: 160, libc: 'musl' },
  distroless: { image: 'gcr.io/distroless/nodejs22-debian13', sizeMb: 150, libc: 'glibc' },
};

const APP_MB = 60;
/** The runner is an amd64 machine; everything arm64 on it goes through QEMU. */
export const RUNNER: Arch = 'amd64';
const EMULATION_FACTOR = 8;
const PUSH_SECONDS = 20;

export const LIMITS = { sizeMb: 350, rebuildSeconds: 120 } as const;

interface BuildStep {
  id: 'install' | 'compile' | 'production';
  command: string;
  seconds: number;
  /** What the step's cache key depends on. */
  input: 'lockfile' | 'source';
}

/** `install` and `compile` form the build stage, `production` the stage whose node_modules are shipped. */
const STEPS: BuildStep[] = [
  { id: 'install', command: 'npm ci', seconds: 60, input: 'lockfile' },
  { id: 'compile', command: 'npm run build', seconds: 40, input: 'source' },
  { id: 'production', command: 'npm ci --omit=dev', seconds: 30, input: 'lockfile' },
];

export interface StepRun {
  id: BuildStep['id'];
  command: string;
  /** Architecture the step's userland runs as, and therefore of what npm downloads. */
  arch: Arch;
  cached: boolean;
  seconds: number;
}

export interface PlatformResult {
  platform: Arch;
  /** Architecture of the native add-on inside this image. */
  addon: Arch;
  /** What the container prints when it dies at start; undefined when it starts. */
  error?: string;
}

export interface RecipeResult {
  images: PlatformResult[];
  sizeMb: number;
  /** Steps of the second build, after a change in the source only. */
  rebuild: StepRun[];
  rebuildSeconds: number;
  /** The token sits in a layer of the exported cache. */
  tokenInCache: boolean;
}

/** Which architecture a stage runs as when the image for `platform` is built. */
function stageArch(strategy: Strategy, step: BuildStep['id'], platform: Arch): Arch {
  if (strategy === 'emulate') return platform;
  if (strategy === 'split' && step === 'production') return platform;
  return RUNNER;
}

const LOADER: Record<Arch, string> = { amd64: 'ld-linux-x86-64.so.2', arm64: 'ld-linux-aarch64.so.1' };
const ADDON = '/app/node_modules/@shop/pdf/pdf.node';

function startError(base: Base, platform: Arch, addon: Arch): string | undefined {
  if (BASES[base].libc === 'musl') return `Error: Error loading shared library ${LOADER[addon]}: No such file or directory (needed by ${ADDON})`;
  // dlopen of a library for another CPU: the loader refuses the file.
  if (addon !== platform) return `Error: ${ADDON}: cannot open shared object file: No such file or directory`;
  return undefined;
}

export function runRecipe(recipe: Recipe): RecipeResult {
  const images = recipe.platforms.map((platform): PlatformResult => {
    const addon = stageArch(recipe.strategy, 'production', platform);
    const error = startError(recipe.base, platform, addon);
    return { platform, addon, ...(error ? { error } : {}) };
  });

  // Steps with the same architecture are the same step: BuildKit runs them once.
  const rebuild = STEPS.flatMap((step) =>
    [...new Set(recipe.platforms.map((platform) => stageArch(recipe.strategy, step.id, platform)))].map((arch): StepRun => {
      // None of these steps belongs to the final stage, so a min cache does not contain them.
      const cached = recipe.cache === 'max' && step.input === 'lockfile';
      return { id: step.id, command: step.command, arch, cached, seconds: cached ? 0 : step.seconds * (arch === RUNNER ? 1 : EMULATION_FACTOR) };
    }),
  );
  const seconds = (id: BuildStep['id'], arch: Arch) => rebuild.find((run) => run.id === id && run.arch === arch)?.seconds ?? 0;
  const chains = recipe.platforms.map((platform) =>
    Math.max(
      seconds('install', stageArch(recipe.strategy, 'install', platform)) + seconds('compile', stageArch(recipe.strategy, 'compile', platform)),
      seconds('production', stageArch(recipe.strategy, 'production', platform)),
    ),
  );

  return {
    images,
    sizeMb: BASES[recipe.base].sizeMb + APP_MB,
    rebuild,
    rebuildSeconds: Math.max(...chains) + PUSH_SECONDS,
    tokenInCache: recipe.cache === 'max' && recipe.secret !== 'secret',
  };
}

export function dockerfile(recipe: Recipe): string {
  const onRunner = '--platform=$BUILDPLATFORM ';
  const install = (command: string): string[] =>
    recipe.secret === 'secret'
      ? [`RUN --mount=type=secret,id=npmrc,target=/app/.npmrc ${command}`]
      : recipe.secret === 'arg'
        ? ['ARG NPM_TOKEN', `RUN echo "//npm.shop.example/:_authToken=$NPM_TOKEN" > .npmrc`, `RUN ${command}`]
        : ['COPY .npmrc ./', `RUN ${command}`, 'RUN rm .npmrc'];
  const entry = recipe.base === 'distroless' ? 'CMD ["dist/server.js"]' : 'CMD ["node", "dist/server.js"]';
  return [
    `FROM ${recipe.strategy === 'emulate' ? '' : onRunner}node:22-slim AS build`,
    'WORKDIR /app',
    'COPY package*.json ./',
    ...install('npm ci'),
    'COPY . .',
    'RUN npm run build',
    '',
    `FROM ${recipe.strategy === 'all-native' ? onRunner : ''}node:22-slim AS deps`,
    'WORKDIR /app',
    'COPY package*.json ./',
    ...install('npm ci --omit=dev'),
    '',
    `FROM ${BASES[recipe.base].image}`,
    'WORKDIR /app',
    'COPY --from=deps /app/node_modules ./node_modules',
    'COPY --from=build /app/dist ./dist',
    entry,
  ].join('\n');
}
