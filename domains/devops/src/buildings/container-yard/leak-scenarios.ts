import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { short } from './docker';
import { buildOutput, layersWith, TOKEN, TOKEN_FILE, visible, type BuildOutput, type CacheMode, type Stage, type StageLayer } from './leaks';
import { dockerfilePanel, REPO, terminalPanel } from './story';

/**
 * `npm ci` needs a token for the private registry. Three Dockerfiles hand it
 * over in three ways, and each time somebody with read access to the image
 * registry goes looking for it.
 */

const NODES: TraceNode[] = [
  { id: 'ci', kind: 'stage', label: L('CI job', 'Job CI'), caption: L('holds NPM_TOKEN', 'giữ NPM_TOKEN'), position: { x: 0, y: 0 } },
  { id: 'builder', kind: 'process', label: same('BuildKit'), caption: 'docker buildx build', position: { x: 230, y: 0 } },
  { id: 'registry', kind: 'storage', label: same('Registry'), caption: 'registry.example.com', position: { x: 470, y: 0 } },
  { id: 'reader', kind: 'user', label: L('Anyone who may pull', 'Bất kỳ ai được phép pull'), caption: L('developers, clusters, an attacker', 'lập trình viên, cluster, kẻ tấn công'), position: { x: 710, y: 0 } },
];
const LINKS: TraceLink[] = [
  { id: 'ci-builder', a: 'ci', b: 'builder', label: L('context, secrets', 'context, secret') },
  { id: 'builder-registry', a: 'builder', b: 'registry', label: 'push' },
  { id: 'registry-reader', a: 'registry', b: 'reader', label: 'pull' },
];

const FINAL: Stage = {
  name: 'runtime',
  steps: [
    { instruction: 'FROM node:22-slim' },
    { instruction: 'COPY --from=build /app/node_modules ./node_modules', adds: ['/app/node_modules'] },
    { instruction: 'COPY --from=build /app/dist ./dist', adds: ['/app/dist'] },
    { instruction: 'CMD ["node", "dist/server.js"]' },
  ],
};

const SINGLE: Stage[] = [
  {
    name: 'runtime',
    steps: [
      { instruction: 'FROM node:22-slim' },
      { instruction: 'COPY .npmrc package*.json ./', adds: [TOKEN_FILE, '/app/package.json'] },
      { instruction: 'RUN npm ci --omit=dev', adds: ['/app/node_modules'] },
      { instruction: 'RUN rm .npmrc', removes: [TOKEN_FILE] },
      { instruction: 'COPY dist ./dist', adds: ['/app/dist'] },
      { instruction: 'CMD ["node", "dist/server.js"]' },
    ],
  },
];

const MULTI: Stage[] = [
  {
    name: 'build',
    steps: [
      { instruction: 'FROM node:22-slim AS build' },
      { instruction: 'COPY .npmrc package*.json ./', adds: [TOKEN_FILE, '/app/package.json'] },
      { instruction: 'RUN npm ci', adds: ['/app/node_modules'] },
      { instruction: 'COPY src ./src', adds: ['/app/src'] },
      { instruction: 'RUN npm run build', adds: ['/app/dist'] },
    ],
  },
  FINAL,
];

const SECRET: Stage[] = [
  {
    name: 'build',
    steps: [
      { instruction: 'FROM node:22-slim AS build' },
      { instruction: 'COPY package*.json ./', adds: ['/app/package.json'] },
      { instruction: 'RUN --mount=type=secret,id=npmrc,target=/app/.npmrc npm ci', adds: ['/app/node_modules'] },
      { instruction: 'COPY src ./src', adds: ['/app/src'] },
      { instruction: 'RUN npm run build', adds: ['/app/dist'] },
    ],
  },
  FINAL,
];

const fileText = (stages: Stage[]) => stages.map((stage) => stage.steps.map((step) => step.instruction).join('\n')).join('\n\n');

function layerPanel(id: string, title: LocalizedText, layers: StageLayer[]): StatePanel {
  return {
    id,
    nodeId: 'registry',
    title,
    columns: ['layer', L('stage', 'stage'), L('created by', 'tạo bởi'), L('has the token', 'chứa token')],
    rows: layers.map((layer) => [short(layer.digest), layer.stage, layer.instruction, layer.adds?.includes(TOKEN_FILE) ? L('yes', 'có') : '-']),
  };
}

interface Story {
  id: string;
  title: LocalizedText;
  stages: Stage[];
  cache: CacheMode;
  handOver: { title: LocalizedText; detail: LocalizedText };
  install: LocalizedText;
}

function tell({ id, title, stages, cache, handOver, install }: Story): Trace {
  const output: BuildOutput = buildOutput(stages, cache);
  const inImage = layersWith(output.image, TOKEN_FILE);
  const inCache = layersWith(output.cache, TOKEN_FILE);
  const seen = visible(output.image).includes(TOKEN_FILE);
  const t = traceBuilder({ id: `container-leak-${id}`, title, nodes: NODES, links: LINKS, lanes: ['ci', 'builder', 'registry', 'reader'] });

  t.phase(L('Build', 'Build'));
  t.hop('ci', 'builder', { duration: 500, ...handOver, state: [dockerfilePanel('builder', fileText(stages))] });
  t.local('builder', { duration: 40_000, title: same('npm ci'), detail: install });
  if (stages.length > 1) {
    t.local('builder', { duration: 8000, title: L('Only the last stage becomes the image', 'Chỉ stage cuối trở thành image'), detail: L('`COPY --from=build` carries over `node_modules` and `dist`, nothing else. The layers of the build stage stay with the builder.', '`COPY --from=build` chỉ mang sang `node_modules` và `dist`. Các layer của stage build ở lại với builder.') });
  }
  t.hop('builder', 'registry', { duration: 6000, title: L('Push the image', 'Push image'), detail: L(`${output.image.length} layers on top of the base image.`, `${output.image.length} layer nằm trên base image.`), state: [layerPanel('image', L('Layers of the image', 'Các layer của image'), output.image)] });
  if (cache !== 'none') {
    t.hop('builder', 'registry', { duration: 6000, title: L(`Push the build cache, mode=${cache}`, `Push build cache, mode=${cache}`), detail: L('The next runner starts empty, so the cache goes to the registry too. `mode=max` exports the layers of every stage.', 'Runner kế tiếp bắt đầu trống trơn, nên cache cũng được đẩy lên registry. `mode=max` xuất layer của mọi stage.'), state: [layerPanel('cache', L('Layers of the cache', 'Các layer của cache'), output.cache)] });
  }

  t.phase(L('Somebody looks', 'Có người tìm xem'));
  t.hop('registry', 'reader', { duration: 3000, title: L('Look inside the running container', 'Nhìn vào trong container đang chạy'), detail: seen ? L('The file is simply there.', 'File nằm ngay đó.') : L('No token to be seen. This is where most reviews stop.', 'Không thấy token nào. Phần lớn các lượt kiểm tra dừng ở đây.'), state: [terminalPanel('reader', `docker run --rm --entrypoint ls ${REPO}:1.5.0 -A /app`, visible(output.image).map((path) => path.replace('/app/', '')).sort())] });
  const leak = inImage[0] ?? inCache[0];
  const place = inImage.length > 0 ? 'image' : 'cache';
  t.hop('registry', 'reader', {
    duration: 3000,
    status: leak ? 'error' : 'success',
    title: leak ? L(`Unpack layer ${short(leak.digest)} of the ${place}`, `Giải nén layer ${short(leak.digest)} của ${place}`) : L('Unpack every layer', 'Giải nén mọi layer'),
    detail: leak
      ? L('A layer is a tar archive that anyone with pull rights can download and open on its own.', 'Layer là một file tar mà ai có quyền pull cũng tải về và mở riêng ra được.')
      : L('Neither the image nor the cache holds the file. The mount existed only while the command ran.', 'Cả image lẫn cache đều không chứa file đó. Điểm mount chỉ tồn tại trong lúc lệnh chạy.'),
    state: [terminalPanel('reader', leak ? `crane blob ${place === 'image' ? REPO : `${REPO}-cache`}@sha256:${short(leak.digest)}… | tar -xzO app/.npmrc` : 'grep -r _authToken ./all-layers', leak ? [`//npm.shop.example/:_authToken=${TOKEN}`] : [])],
  });
  if (leak) t.local('ci', { duration: 60_000, status: 'error', title: L('Revoke the token', 'Thu hồi token'), detail: L('Deleting the tag does not help: whoever pulled the layer has it. The token has to become worthless, and only then is the Dockerfile worth fixing.', 'Xoá tag không giúp gì: ai đã pull layer thì đã có nó. Token phải trở nên vô giá trị trước, rồi mới tới lúc sửa Dockerfile.') });
  return t.build(
    {
      ok: !leak,
      code: inImage.length > 0 ? 'leaked-in-image' : inCache.length > 0 ? 'leaked-in-cache' : 'clean',
      summary: leak
        ? inImage.length > 0
          ? L('The token is in the image, one layer below the one that deletes it.', 'Token nằm trong image, ngay dưới layer xoá nó.')
          : L('The image is clean and the cache image next to it is not.', 'Image thì sạch, còn image cache nằm cạnh nó thì không.')
        : L('npm ci had its token and no layer ever saw it.', 'npm ci có token để dùng, và không layer nào từng thấy nó.'),
    },
    { inImage: inImage.length, inCache: inCache.length, visible: seen },
  );
}

export function deletedLater(): Trace {
  return tell({
    id: 'deleted',
    title: L('A file deleted one layer too late', 'File bị xoá muộn một layer'),
    stages: SINGLE,
    cache: 'none',
    handOver: { title: L('.npmrc travels in the build context', '.npmrc đi theo build context'), detail: L('The author knows the file must not stay, and removes it in the next line.', 'Tác giả biết file này không được ở lại, và xoá nó ở dòng kế tiếp.') },
    install: L('Three instructions, three layers: one adds the file, one uses it, one records that it is gone. A layer cannot change the layers below it.', 'Ba lệnh, ba layer: một cái thêm file, một cái dùng nó, một cái ghi rằng nó đã mất. Một layer không thể sửa các layer nằm dưới nó.'),
  });
}

export function leakedCache(): Trace {
  return tell({
    id: 'cache',
    title: L('A clean image and a dirty cache', 'Image sạch, cache bẩn'),
    stages: MULTI,
    cache: 'max',
    handOver: { title: L('.npmrc is copied into the build stage', '.npmrc được chép vào stage build'), detail: L('Better: the stage with the token is thrown away.', 'Tốt hơn: stage chứa token sẽ bị bỏ đi.') },
    install: L('The token is in a layer of the build stage. That is harmless as long as this layer never leaves the builder.', 'Token nằm trong một layer của stage build. Điều đó vô hại chừng nào layer này không rời khỏi builder.'),
  });
}

export function secretMount(): Trace {
  return tell({
    id: 'secret',
    title: L('A secret mount', 'Secret mount'),
    stages: SECRET,
    cache: 'max',
    handOver: { title: same('--secret id=npmrc,src=.npmrc'), detail: L('The file is not part of the context. BuildKit asks the client for it when a step needs it.', 'File không thuộc build context. BuildKit hỏi client để lấy nó khi có bước cần tới.') },
    install: L('The secret is mounted in memory for this one command. The layer records what the command wrote, and a mount is not something it wrote.', 'Secret được mount trong bộ nhớ cho riêng lệnh này. Layer ghi lại những gì lệnh đã ghi ra, mà điểm mount thì không phải thứ nó ghi.'),
  });
}
