import { L } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digest } from './docker';
import { BASES, dockerfile, LIMITS, runRecipe, RUNNER, type Arch, type Base, type CacheExport, type Recipe, type SecretWay, type Strategy } from './recipe';
import { dockerfilePanel, REPO, terminalPanel } from './story';

/**
 * Lab: a Dockerfile and a CI build for a cluster with two architectures. The
 * image has to start on both, stay small, rebuild quickly on an empty runner,
 * and keep the npm token to itself, the exported cache included.
 */

function read(config: LabConfig): Recipe {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.find((item) => item === value) ?? fallback;
  return {
    base: pick<Base>(config.base, ['node', 'slim', 'alpine', 'distroless'], 'node'),
    platforms: config.platforms === 'both' ? ['amd64', 'arm64'] : ['amd64'],
    strategy: pick<Strategy>(config.strategy, ['emulate', 'split', 'all-native'], 'emulate'),
    secret: pick<SecretWay>(config.secret, ['copy-rm', 'arg', 'secret'], 'copy-rm'),
    cache: pick<CacheExport>(config.cache, ['none', 'min', 'max'], 'none'),
  };
}

const NODES: TraceNode[] = [
  { id: 'runner', kind: 'stage', label: L('CI runner', 'CI runner'), caption: L('amd64, empty cache', 'amd64, cache trống'), position: { x: 0, y: 0 } },
  { id: 'registry', kind: 'storage', label: L('Registry', 'Registry'), caption: L('images and cache', 'image và cache'), position: { x: 260, y: 0 } },
  { id: 'amd64', kind: 'server', label: L('Node pool A', 'Nhóm node A'), caption: 'linux/amd64', position: { x: 520, y: -80 } },
  { id: 'arm64', kind: 'server', label: L('Node pool B', 'Nhóm node B'), caption: 'linux/arm64', position: { x: 520, y: 80 } },
];
const LINKS: TraceLink[] = [
  { id: 'runner-registry', a: 'runner', b: 'registry', label: 'push' },
  { id: 'registry-amd64', a: 'registry', b: 'amd64', label: 'pull' },
  { id: 'registry-arm64', a: 'registry', b: 'arm64', label: 'pull' },
];

export const recipeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `One tag starts on both node pools, the image stays under ${LIMITS.sizeMb} MB, a code change is rebuilt in at most ${LIMITS.rebuildSeconds} seconds on a fresh runner, and the npm token is in nothing that was pushed.`,
    `Một tag chạy được trên cả hai nhóm node, image dưới ${LIMITS.sizeMb} MB, một thay đổi mã được build lại trong nhiều nhất ${LIMITS.rebuildSeconds} giây trên runner mới tinh, và token npm không nằm trong bất cứ thứ gì đã push.`,
  ),
  brief: L(
    'checkout-api now prints PDF invoices with `@shop/pdf`, a native add-on from your private npm registry. It is published for linux on amd64 and arm64, built against **glibc**. Your cluster has an amd64 and an arm64 node pool. CI runners are amd64 machines and start with an empty build cache. The Dockerfile has three stages: `build` (all dependencies, compile), `deps` (production dependencies) and the final image. Choose how it is built. Each run does the first build, then changes one source file and builds again on a new runner.',
    'checkout-api giờ in hoá đơn PDF bằng `@shop/pdf`, một add-on native từ npm registry riêng của bạn. Nó được phát hành cho linux trên amd64 và arm64, build với **glibc**. Cluster của bạn có một nhóm node amd64 và một nhóm arm64. CI runner là máy amd64 và bắt đầu với build cache trống. Dockerfile có ba stage: `build` (mọi dependency, biên dịch), `deps` (dependency production) và image cuối cùng. Hãy chọn cách build. Mỗi lần chạy sẽ build lần đầu, rồi sửa một file mã nguồn và build lại trên một runner mới.',
  ),
  params: [
    {
      id: 'base',
      kind: 'select',
      label: L('Base of the final image', 'Base của image cuối'),
      options: (['node', 'slim', 'alpine', 'distroless'] as const).map((id) => ({ value: id, label: L(`${BASES[id].image} (about ${BASES[id].sizeMb} MB)`, `${BASES[id].image} (khoảng ${BASES[id].sizeMb} MB)`) })),
      default: 'node',
    },
    {
      id: 'platforms',
      kind: 'select',
      label: L('Platforms', 'Nền tảng'),
      options: [
        { value: 'amd64', label: L('--platform linux/amd64', '--platform linux/amd64') },
        { value: 'both', label: L('--platform linux/amd64,linux/arm64', '--platform linux/amd64,linux/arm64') },
      ],
      default: 'amd64',
    },
    {
      id: 'strategy',
      kind: 'select',
      label: L('Which stages run natively on the amd64 runner', 'Stage nào chạy native trên runner amd64'),
      help: L('FROM --platform=$BUILDPLATFORM pins a stage to the architecture of the runner. Other stages run as the target, under QEMU if it differs.', 'FROM --platform=$BUILDPLATFORM ghim một stage vào kiến trúc của runner. Các stage khác chạy theo kiến trúc đích, qua QEMU nếu khác nhau.'),
      options: [
        { value: 'emulate', label: L('none: every stage runs as the target', 'không stage nào: mọi stage chạy theo kiến trúc đích') },
        { value: 'split', label: L('build only', 'chỉ build') },
        { value: 'all-native', label: L('build and deps', 'build và deps') },
      ],
      default: 'emulate',
    },
    {
      id: 'secret',
      kind: 'select',
      label: L('How npm ci gets the token', 'npm ci lấy token bằng cách nào'),
      options: [
        { value: 'copy-rm', label: L('COPY .npmrc, delete it after the install', 'COPY .npmrc, xoá sau khi cài') },
        { value: 'arg', label: L('build argument, written into .npmrc', 'build argument, ghi vào .npmrc') },
        { value: 'secret', label: L('RUN --mount=type=secret', 'RUN --mount=type=secret') },
      ],
      default: 'copy-rm',
    },
    {
      id: 'cache',
      kind: 'select',
      label: L('Build cache in the registry', 'Build cache trên registry'),
      options: [
        { value: 'none', label: L('none', 'không có') },
        { value: 'min', label: L('mode=min: layers of the final image', 'mode=min: layer của image cuối') },
        { value: 'max', label: L('mode=max: layers of every stage', 'mode=max: layer của mọi stage') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const recipe = read(config);
    const result = runRecipe(recipe);
    const t = traceBuilder({ id: 'container-recipe-lab', title: L('One image for two architectures', 'Một image cho hai kiến trúc'), nodes: NODES, links: LINKS, lanes: ['runner', 'registry', 'amd64', 'arm64'] });
    t.phase(L('First build', 'Lần build đầu'));
    t.local('runner', { duration: 60_000, title: L('Read the Dockerfile', 'Đọc Dockerfile'), detail: L(`Built for ${recipe.platforms.map((platform) => `linux/${platform}`).join(' and ')}.`, `Build cho ${recipe.platforms.map((platform) => `linux/${platform}`).join(' và ')}.`), state: [dockerfilePanel('runner', dockerfile(recipe))] });
    t.hop('runner', 'registry', {
      duration: 20_000,
      status: result.tokenInCache ? 'error' : 'delivered',
      title: recipe.cache === 'none' ? L('Push the image', 'Push image') : L(`Push the image and the cache, mode=${recipe.cache}`, `Push image và cache, mode=${recipe.cache}`),
      detail: result.tokenInCache
        ? L('The image is clean. The cache holds every layer of `build` and `deps`, including the one that contains `.npmrc`.', 'Image thì sạch. Cache chứa mọi layer của `build` và `deps`, kể cả layer có `.npmrc`.')
        : L('No layer that left the runner contains the token.', 'Không layer nào rời khỏi runner có chứa token.'),
    });

    t.phase(L('Rollout', 'Rollout'));
    const pools: Arch[] = ['amd64', 'arm64'];
    const starts: Record<Arch, boolean> = { amd64: false, arm64: false };
    for (const pool of pools) {
      const image = result.images.find((candidate) => candidate.platform === pool);
      starts[pool] = image !== undefined && image.error === undefined;
      const output = image ? (image.error ?? '{"level":"info","msg":"listening on 0.0.0.0:3000"}') : `Failed to pull image "${REPO}:1.6.0": no match for platform in manifest ${digest(JSON.stringify(result.images))}: not found`;
      t.hop('registry', pool, {
        duration: 15_000,
        status: starts[pool] ? 'success' : 'error',
        title: starts[pool] ? L(`Running on ${pool}`, `Chạy trên ${pool}`) : L(`Does not start on ${pool}`, `Không khởi động được trên ${pool}`),
        detail: !image
          ? L(`The index behind the tag has an entry for amd64 only, so the kubelet on ${pool} finds nothing to pull.`, `Index đằng sau tag chỉ có mục cho amd64, nên kubelet trên ${pool} không tìm thấy gì để pull.`)
          : image.error === undefined
            ? L('The node picked its own entry from the image index, and the add-on inside matches the CPU.', 'Node chọn đúng mục của mình trong image index, và add-on bên trong khớp với CPU.')
            : BASES[recipe.base].libc === 'musl'
              ? L('The add-on was built for glibc. Alpine uses musl, which has another dynamic loader.', 'Add-on được build cho glibc. Alpine dùng musl, có bộ nạp thư viện động khác.')
              : L(`The image says ${pool}, but \`npm ci\` ran on ${image.addon} and downloaded the add-on for ${image.addon}.`, `Image ghi là ${pool}, nhưng \`npm ci\` chạy trên ${image.addon} và tải add-on của ${image.addon}.`),
        state: [terminalPanel(pool, image ? 'kubectl logs checkout-api' : 'kubectl describe pod checkout-api', [output])],
      });
    }

    t.phase(L('One line changed, new runner', 'Sửa một dòng, runner mới'));
    const slow = result.rebuildSeconds > LIMITS.rebuildSeconds;
    t.local('runner', {
      duration: result.rebuildSeconds * 1000,
      status: slow ? 'error' : 'success',
      title: L(`Rebuilt in ${result.rebuildSeconds} seconds`, `Build lại trong ${result.rebuildSeconds} giây`),
      detail: L('Stages run in parallel, so the slowest chain counts. The source changed, the lockfile did not.', 'Các stage chạy song song, nên chuỗi chậm nhất quyết định. Mã nguồn đã đổi, lockfile thì không.'),
      state: [
        {
          id: 'steps',
          nodeId: 'runner',
          title: L('Steps of the second build', 'Các bước của lần build thứ hai'),
          columns: [L('command', 'lệnh'), L('runs as', 'chạy như'), L('time', 'thời gian')],
          rows: result.rebuild.map((run) => [run.command, run.arch === RUNNER ? run.arch : `${run.arch} (QEMU)`, run.cached ? 'CACHED' : `${run.seconds} s`]),
        },
      ],
    });

    const ok = starts.amd64 && starts.arm64 && result.sizeMb <= LIMITS.sizeMb && !slow && !result.tokenInCache;
    return t.build(
      {
        ok,
        code: ok ? 'shippable' : !starts.amd64 || !starts.arm64 ? 'does-not-start' : result.tokenInCache ? 'token-leaked' : 'too-expensive',
        summary: ok ? L('One tag, two architectures, a quick rebuild and no secret left behind.', 'Một tag, hai kiến trúc, build lại nhanh và không để lại secret nào.') : L('The recipe misses at least one requirement.', 'Công thức này còn trượt ít nhất một yêu cầu.'),
      },
      { amd64: starts.amd64, arm64: starts.arm64, sizeMb: result.sizeMb, rebuildSeconds: result.rebuildSeconds, tokenInCache: result.tokenInCache },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'amd64', label: L('The service starts on amd64', 'Service khởi động được trên amd64'), passed: facts.amd64 === true },
      { id: 'arm64', label: L('The service starts on arm64', 'Service khởi động được trên arm64'), passed: facts.arm64 === true },
      { id: 'size', label: L(`The image is at most ${LIMITS.sizeMb} MB`, `Image nhiều nhất ${LIMITS.sizeMb} MB`), passed: Number(facts.sizeMb) <= LIMITS.sizeMb, detail: L(`${facts.sizeMb} MB`, `${facts.sizeMb} MB`) },
      { id: 'rebuild', label: L(`A code change is rebuilt in at most ${LIMITS.rebuildSeconds} seconds`, `Một thay đổi mã được build lại trong nhiều nhất ${LIMITS.rebuildSeconds} giây`), passed: Number(facts.rebuildSeconds) <= LIMITS.rebuildSeconds, detail: L(`${facts.rebuildSeconds} seconds`, `${facts.rebuildSeconds} giây`) },
      { id: 'token', label: L('The npm token is in no pushed layer', 'Token npm không nằm trong layer nào đã push'), passed: facts.tokenInCache === false },
    ];
  },
};
