import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { buildImage, buildLog, dockerfileText, formatBytes, newRegistry, pushImage, short, type BuildCache, type Image, type Instruction } from './docker';
import { CONTEXT_FLOOR, CONTEXT_ROUND, DOCKERFILE_MULTI_STAGE, DOCKERFILE_ORDERED, DOCKERFILE_UNORDERED, dockerfilePanel, layersPanel, REGISTRY_HOST, REPO, terminalPanel } from './story';

/**
 * The same one-line fix in src/total.ts, built three ways on a laptop that
 * built the previous version yesterday: dependencies copied before the
 * source, the source copied first, and a multi-stage build. The build cache,
 * the layers and what `docker push` has to upload all come out of `docker.ts`.
 */

export const BUILD_NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Your laptop', 'Laptop của bạn'), caption: 'docker build -t …:1.4.2 .', position: { x: 0, y: 0 } },
  { id: 'builder', kind: 'process', label: L('BuildKit (build cache)', 'BuildKit (build cache)'), caption: 'docker buildx · default builder', position: { x: 260, y: 0 } },
  { id: 'registry', kind: 'storage', label: L('Image registry', 'Registry image'), caption: REGISTRY_HOST, position: { x: 520, y: 0 } },
];

export const BUILD_LINKS: TraceLink[] = [
  { id: 'laptop-builder', a: 'laptop', b: 'builder', label: 'build context' },
  { id: 'builder-registry', a: 'builder', b: 'registry', label: 'HTTPS' },
];

type Kind = 'ordered' | 'unordered' | 'multi-stage';

const DOCKERFILES: Record<Kind, Instruction[]> = { ordered: DOCKERFILE_ORDERED, unordered: DOCKERFILE_UNORDERED, 'multi-stage': DOCKERFILE_MULTI_STAGE };

const TITLES: Record<Kind, LocalizedText> = {
  ordered: L('Build cache: dependencies first', 'Build cache: cài dependency trước'),
  unordered: L('Build cache: source copied first', 'Build cache: chép mã nguồn trước'),
  'multi-stage': L('Build cache: multi-stage', 'Build cache: multi-stage'),
};

function pushPacket(image: Image, uploaded: number, uploadedBytes: number): Packet {
  return {
    id: `push-${short(image.manifest)}`,
    summary: `PUT /v2/shop/checkout-api/manifests/1.4.2 (${uploaded} new layer${uploaded === 1 ? '' : 's'}, ${formatBytes(uploadedBytes)})`,
    tone: 'http',
    layers: [
      {
        name: 'Registry API',
        summary: 'OCI distribution',
        fields: [
          { name: 'Blobs', value: `HEAD /v2/shop/checkout-api/blobs/<digest> ×${image.layers.length}`, note: L('For each layer the client first asks whether the registry already has that digest. Only missing blobs are uploaded.', 'Với mỗi layer, client hỏi trước xem registry đã có digest đó chưa. Chỉ những blob còn thiếu mới được tải lên.') },
          { name: 'Uploaded', value: `${uploaded} layer(s), ${formatBytes(uploadedBytes)}` },
          { name: 'Manifest', value: image.manifest, note: L('The manifest lists the config and layer digests. Its own digest is what `@sha256:` references point at.', 'Manifest liệt kê digest của config và các layer. Digest của chính nó là thứ mà tham chiếu `@sha256:` trỏ tới.') },
          { name: 'Tag', value: '1.4.2 → manifest' },
        ],
      },
    ],
  };
}

function story(kind: Kind): Trace {
  const dockerfile = DOCKERFILES[kind];
  const cache: BuildCache = new Map();
  const registry = newRegistry(REGISTRY_HOST);
  // Yesterday: 1.4.1 was built on this laptop and pushed, so its layers are cached and in the registry.
  const yesterday = buildImage(dockerfile, CONTEXT_FLOOR, cache, 1);
  pushImage(registry, `${REPO}:1.4.1`, yesterday.image);

  const t = traceBuilder({ id: `docker-build-${kind}`, title: TITLES[kind], nodes: BUILD_NODES, links: BUILD_LINKS, lanes: ['laptop', 'builder', 'registry'] });

  t.phase(L('The change', 'Thay đổi'));
  t.local('laptop', {
    duration: 1200,
    title: L('Edit src/total.ts', 'Sửa src/total.ts'),
    detail: L(
      'One line changes: VAT is rounded to the nearest cent instead of down. package.json and package-lock.json are untouched. Yesterday this laptop built 1.4.1 with the same Dockerfile, so the build cache is warm.',
      'Chỉ một dòng thay đổi: VAT được làm tròn tới cent gần nhất thay vì làm tròn xuống. package.json và package-lock.json không đổi. Hôm qua laptop này đã build 1.4.1 bằng chính Dockerfile này, nên build cache đang “nóng”.',
    ),
    state: [dockerfilePanel('laptop', dockerfileText(dockerfile))],
  });

  const today = buildImage(dockerfile, CONTEXT_ROUND, cache, 2);
  t.phase(same('docker build'));
  t.hop('laptop', 'builder', {
    duration: 300,
    title: L('Send the build context', 'Gửi build context'),
    detail: L(
      `docker build . sends the context, every file not excluded by .dockerignore (${formatBytes(today.contextBytes)} here), to BuildKit. The builder only sees those files.`,
      `docker build . gửi build context, tức mọi file không bị .dockerignore loại trừ (ở đây là ${formatBytes(today.contextBytes)}), tới BuildKit. Builder chỉ nhìn thấy những file đó.`,
    ),
  });

  let missed = false;
  for (const step of today.steps) {
    if (step.text.startsWith('FROM')) missed = false;
    const firstMiss = !step.cached && !missed && !step.text.startsWith('FROM');
    if (firstMiss) missed = true;
    const fromStage = step.text.includes('--from=');
    const detail = step.cached
      ? L(
          `Cache hit: same parent, same instruction${step.text.startsWith('COPY') ? ' and the copied files have the same checksum' : ''}. The ${step.layer ? `layer from yesterday is reused (${short(step.layer.digest)}, ${formatBytes(step.layer.bytes)})` : 'result from yesterday is reused'}.`,
          `Trúng cache: cùng bước cha, cùng chỉ thị${step.text.startsWith('COPY') ? ' và checksum của các file được chép không đổi' : ''}. ${step.layer ? `Layer của hôm qua được dùng lại (${short(step.layer.digest)}, ${formatBytes(step.layer.bytes)})` : 'Kết quả của hôm qua được dùng lại'}.`,
        )
      : firstMiss
        ? L(
            fromStage
              ? `Cache miss: the build stage produced a different dist/, so the files this COPY takes from it have a new checksum. Everything above in this stage was reused; from here on every step runs again.`
              : step.text.startsWith('COPY')
                ? `Cache miss: src/total.ts is among the files this COPY brings in, so its checksum differs from yesterday. From here on every step in this stage has a new parent and must run again.`
                : `Cache miss: this step's input changed. From here on every step in this stage has a new parent and must run again.`,
            fromStage
              ? `Trượt cache: stage build đã tạo ra một dist/ khác, nên các file mà lệnh COPY này lấy từ đó có checksum mới. Mọi bước phía trên trong stage này đều được dùng lại; từ đây trở đi mọi bước phải chạy lại.`
              : step.text.startsWith('COPY')
                ? `Trượt cache: src/total.ts nằm trong số file mà lệnh COPY này chép vào, nên checksum khác hôm qua. Từ đây trở đi mọi bước trong stage này có bước cha mới và phải chạy lại.`
                : `Trượt cache: đầu vào của bước này đã đổi. Từ đây trở đi mọi bước trong stage này có bước cha mới và phải chạy lại.`,
          )
        : step.layer
          ? L(`Runs again (${step.seconds.toFixed(1)}s) because a step above it changed, and writes a new ${formatBytes(step.layer.bytes)} layer ${short(step.layer.digest)}.`, `Chạy lại (${step.seconds.toFixed(1)}s) vì một bước phía trên đã đổi, và ghi ra layer mới ${short(step.layer.digest)} nặng ${formatBytes(step.layer.bytes)}.`)
          : L('Runs again because a step above it changed. It only changes the image config, so it adds no layer.', 'Chạy lại vì một bước phía trên đã đổi. Nó chỉ đổi config của image nên không thêm layer nào.');
    t.local('builder', {
      duration: step.cached ? 150 : Math.max(150, step.seconds * 1000),
      status: step.cached ? 'success' : 'info',
      title: same(`${step.label} ${step.text}${step.cached ? ' · CACHED' : ''}`),
      detail,
    });
  }
  const rebuilt = today.steps.filter((step) => !step.cached).length;
  const cachedSteps = today.steps.length - rebuilt;
  t.annotate({ state: [terminalPanel('laptop', `docker build -t ${REPO}:1.4.2 .`, buildLog(today, `${REPO}:1.4.2`)), layersPanel('builder', today.image, L('Layers of the new image', 'Các layer của image mới'))] });

  if (kind === 'multi-stage') {
    const single = buildImage(DOCKERFILE_ORDERED, CONTEXT_ROUND, new Map(), 2);
    t.local('builder', {
      duration: 400,
      title: L('Only the last stage ships', 'Chỉ stage cuối được phát hành'),
      detail: L(
        `The image is made of the final stage's layers only: the base, production dependencies and dist/. The build stage's devDependencies and source stay in the cache. The same app built single-stage weighs ${formatBytes(single.image.bytes)}; this one ${formatBytes(today.image.bytes)}.`,
        `Image chỉ gồm các layer của stage cuối: base, dependency cho production và dist/. devDependencies và mã nguồn của stage build ở lại trong cache. Cùng ứng dụng đó build một stage nặng ${formatBytes(single.image.bytes)}; image này ${formatBytes(today.image.bytes)}.`,
      ),
      state: [
        terminalPanel('builder', `docker image ls ${REPO}`, [
          'REPOSITORY                               TAG              IMAGE ID       SIZE',
          `${REPO}   1.4.2            ${short(today.image.id)}   ${formatBytes(today.image.bytes)}`,
          `${REPO}   1.4.2-single     ${short(single.image.id)}   ${formatBytes(single.image.bytes)}`,
        ]),
      ],
    });
  }

  t.phase(same('docker push'));
  const pushed = pushImage(registry, `${REPO}:1.4.2`, today.image);
  t.hop('builder', 'registry', {
    duration: Math.max(400, Math.round(pushed.uploadedBytes / 25_000)),
    status: 'success',
    title: same(`docker push ${REPO}:1.4.2`),
    detail: L(
      `Layers are content-addressed, so the registry already has every layer whose digest did not change. ${pushed.uploaded} of ${today.image.layers.length} layers (${formatBytes(pushed.uploadedBytes)}) are uploaded; the rest print “Layer already exists”.`,
      `Layer được định danh theo nội dung, nên registry đã có sẵn mọi layer có digest không đổi. Chỉ ${pushed.uploaded} trên ${today.image.layers.length} layer (${formatBytes(pushed.uploadedBytes)}) được tải lên; số còn lại in ra “Layer already exists”.`,
    ),
    packet: pushPacket(today.image, pushed.uploaded, pushed.uploadedBytes),
    state: [terminalPanel('builder', `docker push ${REPO}:1.4.2`, pushed.output)],
  });

  const wasted = kind === 'unordered';
  const summary: Record<Kind, LocalizedText> = {
    ordered: L(
      `${cachedSteps} of ${today.steps.length} steps came from the cache; only the source copy and the compile ran (${today.seconds}s). The push uploaded ${formatBytes(pushed.uploadedBytes)}.`,
      `${cachedSteps} trên ${today.steps.length} bước lấy từ cache; chỉ bước chép mã nguồn và biên dịch phải chạy (${today.seconds}s). Lượt push tải lên ${formatBytes(pushed.uploadedBytes)}.`,
    ),
    unordered: L(
      `A one-line change reran npm ci: ${today.seconds}s of building and ${formatBytes(pushed.uploadedBytes)} pushed, almost all of it dependencies that did not change. Copy the package files and install before copying the source.`,
      `Một thay đổi một dòng đã làm npm ci chạy lại: ${today.seconds}s build và ${formatBytes(pushed.uploadedBytes)} phải push, gần như toàn bộ là dependency không hề đổi. Hãy chép các file package và cài đặt trước khi chép mã nguồn.`,
    ),
    'multi-stage': L(
      `The build stage reran its compile, the runtime stage reused its npm ci --omit=dev layer, and only the new dist/ layer (${formatBytes(pushed.uploadedBytes)}) went to the registry. The shipped image is ${formatBytes(today.image.bytes)}.`,
      `Stage build biên dịch lại, stage runtime dùng lại layer npm ci --omit=dev, và chỉ layer dist/ mới (${formatBytes(pushed.uploadedBytes)}) được đưa lên registry. Image phát hành nặng ${formatBytes(today.image.bytes)}.`,
    ),
  };
  return t.build(
    { ok: !wasted, code: wasted ? 'cache-busted' : 'cache-reused', summary: summary[kind] },
    { rebuilt, cached: cachedSteps, buildSeconds: today.seconds, uploadedBytes: pushed.uploadedBytes, imageBytes: today.image.bytes, layers: today.image.layers.length },
  );
}

export const orderedBuild = () => story('ordered');
export const unorderedBuild = () => story('unordered');
export const multiStageBuild = () => story('multi-stage');
