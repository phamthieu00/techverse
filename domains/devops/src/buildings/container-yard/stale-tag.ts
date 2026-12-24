import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import {
  buildImage,
  containerImage,
  newHost,
  newRegistry,
  pruneImages,
  pushImage,
  removeContainer,
  resolveRemote,
  runContainer,
  short,
  type BuildCache,
  type Host,
  type Image,
  type Registry,
} from './docker';
import { CONTEXT_FLOOR, CONTEXT_ROUND, DOCKERFILE_MULTI_STAGE, imageListLines, quote, REGISTRY_HOST, REPO, terminalPanel } from './story';

/**
 * Challenge: the VAT rounding fix was merged, built and pushed, but the team
 * re-used the release tag 1.4.2. Staging already had a 1.4.2 from Monday, and
 * `docker run` with the default `--pull=missing` never asks the registry about
 * a tag it already has. Every diagnostic is printed from the host and registry
 * that `incident()` leaves behind.
 */

const TAG = `${REPO}:1.4.2`;
const NET = 10.99;
const RUN_FLAGS = '-d --name api -p 8080:3000 -e HOST=0.0.0.0';

const NODES: TraceNode[] = [
  { id: 'ci', kind: 'stage', label: L('CI runner', 'CI runner'), caption: 'docker build && docker push', position: { x: 0, y: 0 } },
  { id: 'registry', kind: 'storage', label: L('Image registry', 'Registry image'), caption: REGISTRY_HOST, position: { x: 240, y: 0 } },
  { id: 'staging', kind: 'server', label: L('Staging host (dockerd)', 'Máy staging (dockerd)'), caption: 'staging-01', position: { x: 480, y: 0 } },
  { id: 'api', kind: 'service', label: L('Container api', 'Container api'), caption: ':8080 → 3000', position: { x: 720, y: 0 } },
];

const LINKS: TraceLink[] = [
  { id: 'ci-registry', a: 'ci', b: 'registry', label: 'HTTPS' },
  { id: 'registry-staging', a: 'registry', b: 'staging', label: 'HTTPS' },
  { id: 'staging-api', a: 'staging', b: 'api', label: 'bridge' },
];

interface Incident {
  registry: Registry;
  host: Host;
  cache: BuildCache;
  oldImage: Image;
  fixedImage: Image;
  t: ReturnType<typeof traceBuilder>;
}

function grossOf(image: Image | undefined): number {
  return (JSON.parse(quote(image, NET)) as { gross: number }).gross;
}

function incident(id: string): Incident {
  const registry = newRegistry(REGISTRY_HOST);
  const host = newHost('staging-01');
  const cache: BuildCache = new Map();
  const t = traceBuilder({ id, title: L('The fix that never arrived', 'Bản sửa không bao giờ tới nơi'), nodes: NODES, links: LINKS, lanes: ['ci', 'registry', 'staging', 'api'] });

  t.phase(L('Monday', 'Thứ Hai'));
  const monday = buildImage(DOCKERFILE_MULTI_STAGE, CONTEXT_FLOOR, cache, 41);
  const firstPush = pushImage(registry, TAG, monday.image);
  t.hop('ci', 'registry', { duration: 900, status: 'success', title: same(`docker push ${TAG}`), detail: L(`Pipeline #41 builds release 1.4.2 and pushes it. The tag points at manifest ${short(monday.image.manifest)}.`, `Pipeline #41 build bản phát hành 1.4.2 rồi push lên. Tag trỏ vào manifest ${short(monday.image.manifest)}.`), state: [terminalPanel('ci', `docker push ${TAG}`, firstPush.output)] });
  const firstRun = runContainer(host, registry, 'api', TAG);
  const mondayLocal = host.images[monday.image.id];
  if (mondayLocal) mondayLocal.created = '2 days ago';
  t.hop('registry', 'staging', { duration: 1200, title: same(`docker run ${RUN_FLAGS} ${TAG}`), detail: L('Staging has never seen 1.4.2, so docker run pulls it first, then starts the container.', 'Staging chưa từng thấy 1.4.2, nên docker run kéo image về trước rồi mới khởi động container.'), state: [terminalPanel('staging', `docker run ${RUN_FLAGS} ${TAG}`, firstRun.output)] });

  t.phase(L('Wednesday', 'Thứ Tư'));
  const wednesday = buildImage(DOCKERFILE_MULTI_STAGE, CONTEXT_ROUND, cache, 42);
  const secondPush = pushImage(registry, TAG, wednesday.image);
  t.hop('ci', 'registry', {
    duration: 900,
    status: 'success',
    title: same(`docker push ${TAG}`),
    detail: L(
      `Finance reported that VAT is rounded down. The fix is a one-line change; to avoid "a whole new release", pipeline #42 rebuilds and pushes it under the same tag. 1.4.2 now points at ${short(wednesday.image.manifest)}. The registry accepts this without complaint: tags are movable names.`,
      `Bộ phận tài chính báo VAT bị làm tròn xuống. Bản sửa chỉ một dòng; để khỏi phải "ra cả một bản phát hành mới", pipeline #42 build lại rồi push dưới đúng tag cũ. 1.4.2 giờ trỏ vào ${short(wednesday.image.manifest)}. Registry chấp nhận mà không phàn nàn gì: tag là những cái tên có thể dời đi.`,
    ),
    state: [terminalPanel('ci', `docker push ${TAG}`, secondPush.output)],
  });
  removeContainer(host, 'api');
  const redeploy = runContainer(host, registry, 'api', TAG);
  const running = host.containers.find((container) => container.name === 'api');
  if (running) running.status = 'Up 4 minutes';
  t.local('staging', {
    duration: 1500,
    title: same(`docker rm -f api && docker run ${RUN_FLAGS} ${TAG}`),
    detail: L('The on-call engineer redeploys staging. The container is new; the command prints only its id.', 'Kỹ sư trực triển khai lại staging. Container là container mới; lệnh chỉ in ra id của nó.'),
    state: [terminalPanel('staging', `docker rm -f api && docker run ${RUN_FLAGS} ${TAG}`, ['api', ...redeploy.output])],
  });
  return { registry, host, cache, oldImage: monday.image, fixedImage: wednesday.image, t };
}

function finish(inc: Incident): ReturnType<ReturnType<typeof traceBuilder>['build']> {
  const { host, t } = inc;
  const image = containerImage(host, 'api');
  const body = quote(image, NET);
  const gross = grossOf(image);
  const expected = grossOf(inc.fixedImage);
  const ok = image !== undefined && gross === expected;
  t.hop('staging', 'api', {
    duration: 120,
    status: ok ? 'success' : 'error',
    title: same(`GET /quote?net=${NET}`),
    detail: ok
      ? L(`${NET} × 1.19 = ${(NET * 1.19).toFixed(4)}, rounded to the nearest cent: ${gross}.`, `${NET} × 1.19 = ${(NET * 1.19).toFixed(4)}, làm tròn tới cent gần nhất: ${gross}.`)
      : L(`${NET} × 1.19 = ${(NET * 1.19).toFixed(4)}, but the container answers ${gross}: it still rounds down.`, `${NET} × 1.19 = ${(NET * 1.19).toFixed(4)}, nhưng container trả lời ${gross}: nó vẫn làm tròn xuống.`),
    state: [terminalPanel('staging', `curl -s "http://localhost:8080/quote?net=${NET}"`, [body])],
  });
  return t.build(
    {
      ok,
      code: ok ? 'fixed-code-running' : 'old-code-running',
      summary: ok
        ? L(`Staging runs image ${short(image?.id ?? '')} from manifest ${short(image?.manifest ?? '')}… and quotes ${gross}.`, `Staging chạy image ${short(image?.id ?? '')} từ manifest ${short(image?.manifest ?? '')}… và báo giá ${gross}.`)
        : L(`Staging still quotes ${gross} for a net of ${NET}; the fixed build would say ${expected}.`, `Staging vẫn báo giá ${gross} cho số tiền ${NET} chưa thuế; bản đã sửa sẽ trả lời ${expected}.`),
    },
    { gross, imageId: image ? short(image.id) : 'none' },
  );
}

// --- Diagnostics -------------------------------------------------------------------------------

function shell(command: string, lines: string[]): string {
  return [`$ ${command}`, ...lines].join('\n');
}

function psLines(host: Host): string[] {
  return ['NAMES     IMAGE                                          STATUS', ...host.containers.map((container) => `${container.name.padEnd(9)} ${container.ref.padEnd(46)} ${container.status}`)];
}

function imagetoolsLines(registry: Registry): string[] {
  const image = resolveRemote(registry, TAG);
  return [`Name:      ${TAG}`, 'MediaType: application/vnd.oci.image.manifest.v1+json', `Digest:    ${image?.manifest ?? '(not found)'}`];
}

function grepLines(host: Host): string[] {
  const code = containerImage(host, 'api')?.files['/app/dist/total.js'] ?? '';
  const hits = code
    .split('\n')
    .map((line, index) => [index + 1, line] as const)
    .filter(([, line]) => line.includes('Math.'));
  return hits.length > 0 ? hits.map(([n, line]) => `${n}:${line}`) : ['(no match)'];
}

// --- Fixes ---------------------------------------------------------------------------------------

type Fix = 'restart' | 'recreate' | 'prune' | 'rebuild' | 'digest';

function attemptFix(fix: Fix): { trace: ReturnType<typeof finish>; feedback: LocalizedText } {
  const inc = incident(`docker-stale-tag-${fix}`);
  const { host, registry, t } = inc;
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  let feedback: LocalizedText;
  switch (fix) {
    case 'restart': {
      t.local('staging', { duration: 900, title: same('docker restart api'), detail: L('The same container stops and starts again.', 'Đúng container đó dừng rồi chạy lại.'), state: [terminalPanel('staging', 'docker restart api', ['api'])] });
      feedback = L(
        `docker restart stops and starts the same container, and a container is bound to the image id it was created from (${short(inc.oldImage.id)}). Restarting never looks at tags or at the registry.`,
        `docker restart dừng rồi chạy lại đúng container đó, mà một container gắn chặt với image id nó được tạo từ (${short(inc.oldImage.id)}). Khởi động lại không bao giờ nhìn tới tag hay registry.`,
      );
      break;
    }
    case 'recreate': {
      removeContainer(host, 'api');
      const run = runContainer(host, registry, 'api', TAG);
      t.local('staging', { duration: 1200, title: same(`docker rm -f api && docker run ${RUN_FLAGS} ${TAG}`), detail: L('A new container from the 1.4.2 the host already has.', 'Một container mới từ bản 1.4.2 mà host đã có sẵn.'), state: [terminalPanel('staging', `docker rm -f api && docker run ${RUN_FLAGS} ${TAG}`, ['api', ...run.output])] });
      feedback = L(
        `That is exactly what was done on Wednesday. docker run defaults to --pull=missing: staging already has an image tagged 1.4.2 (${short(inc.oldImage.id)}), so it uses it without asking the registry, which would have answered with ${short(inc.fixedImage.manifest)}.`,
        `Đó chính là việc đã làm hôm thứ Tư. docker run mặc định là --pull=missing: staging đã có một image gắn tag 1.4.2 (${short(inc.oldImage.id)}), nên nó dùng luôn mà không hỏi registry, trong khi registry lẽ ra đã trả lời bằng ${short(inc.fixedImage.manifest)}.`,
      );
      break;
    }
    case 'prune': {
      const pruned = pruneImages(host);
      removeContainer(host, 'api');
      const run = runContainer(host, registry, 'api', TAG);
      t.local('staging', { duration: 1200, title: same(`docker image prune -f && docker rm -f api && docker run … ${TAG}`), detail: L('Prune, then recreate the container.', 'Dọn image, rồi tạo lại container.'), state: [terminalPanel('staging', 'docker image prune -f', pruned), terminalPanel('staging', `docker run ${RUN_FLAGS} ${TAG}`, run.output, 'terminal-run')] });
      feedback = L(
        'docker image prune only removes dangling images: those with no tag. The stale image is tagged 1.4.2 and was in use by the container, so nothing was reclaimed, and the new container came from the same local image.',
        'docker image prune chỉ xoá các image “lơ lửng” (dangling): những image không còn tag nào. Image cũ đang mang tag 1.4.2 và đang được container dùng, nên chẳng gì bị xoá, và container mới vẫn được tạo từ đúng image cục bộ đó.',
      );
      break;
    }
    case 'rebuild': {
      const again = buildImage(DOCKERFILE_MULTI_STAGE, CONTEXT_ROUND, new Map(), 43);
      const pushed = pushImage(registry, TAG, again.image);
      removeContainer(host, 'api');
      const run = runContainer(host, registry, 'api', TAG);
      t.hop('ci', 'registry', { duration: 900, title: same(`docker build --no-cache -t ${TAG} . && docker push ${TAG}`), detail: L(`A clean rebuild produces new RUN layers and a third manifest, ${short(again.image.manifest)}, under the same tag.`, `Một lần build sạch tạo ra các layer RUN mới và một manifest thứ ba, ${short(again.image.manifest)}, vẫn dưới cùng tag đó.`), state: [terminalPanel('ci', `docker push ${TAG}`, pushed.output)] });
      t.local('staging', { duration: 1200, title: same(`docker rm -f api && docker run ${RUN_FLAGS} ${TAG}`), detail: L('Redeploy staging again.', 'Triển khai lại staging thêm lần nữa.'), state: [terminalPanel('staging', `docker run ${RUN_FLAGS} ${TAG}`, ['api', ...run.output])] });
      feedback = L(
        'The registry already had the fix; the build cache was never the problem. Rebuilding only moved the tag to yet another manifest, and staging still never asked for it because it has a local 1.4.2. Now three different images have been called 1.4.2.',
        'Registry vốn đã có bản sửa; build cache chưa bao giờ là vấn đề. Build lại chỉ dời tag sang thêm một manifest khác nữa, và staging vẫn không hề hỏi tới vì nó đã có 1.4.2 ở máy. Giờ đã có ba image khác nhau cùng mang tên 1.4.2.',
      );
      break;
    }
    case 'digest': {
      const ref = `${REPO}@${inc.fixedImage.manifest}`;
      removeContainer(host, 'api');
      const run = runContainer(host, registry, 'api', ref);
      t.hop('registry', 'staging', { duration: 1400, status: 'success', title: same(`docker run ${RUN_FLAGS} ${REPO}@sha256:${short(inc.fixedImage.manifest)}…`), detail: L('A digest names one manifest, and staging has never pulled that one, so docker run fetches it. Only the changed dist/ layer is downloaded.', 'Một digest chỉ đích danh một manifest, và staging chưa từng kéo manifest đó, nên docker run tải nó về. Chỉ layer dist/ đã đổi là phải tải.'), state: [terminalPanel('staging', `docker rm -f api && docker run ${RUN_FLAGS} ${ref}`, ['api', ...run.output])] });
      feedback = L(
        `Fixed. ${short(inc.fixedImage.manifest)} is the manifest pipeline #42 pushed, and a digest cannot be moved or reused, so staging now runs exactly that build and will keep running it however the tag moves. Pin deployments by digest (or at least use --pull=always), and stop re-pushing release tags: turn on tag immutability in the registry.`,
        `Đã sửa xong. ${short(inc.fixedImage.manifest)} là manifest mà pipeline #42 đã push, và digest không thể bị dời hay tái sử dụng, nên staging giờ chạy đúng bản build đó và sẽ tiếp tục chạy nó dù tag có bị dời đi đâu. Hãy ghim deployment theo digest (hoặc ít nhất dùng --pull=always), và thôi push đè tag phát hành: bật tính năng tag bất biến (tag immutability) trên registry.`,
      );
      break;
    }
  }
  return { trace: finish(inc), feedback };
}

const FIX_IDS: Fix[] = ['restart', 'recreate', 'prune', 'rebuild', 'digest'];

export const staleTag: ChallengeDefinition = {
  brief: L(
    'Finance found that quotes round VAT down: a net of 10.99 should cost 13.08 with 19% VAT, but staging says 13.07. The fix was merged on Wednesday, pipeline #42 is green and pushed `registry.example.com/shop/checkout-api:1.4.2`, and the on-call engineer ran `docker rm -f api && docker run … :1.4.2` on staging. Staging still says 13.07.',
    'Bộ phận tài chính phát hiện báo giá làm tròn VAT xuống: số tiền 10.99 chưa thuế với VAT 19% phải ra 13.08, nhưng staging trả lời 13.07. Bản sửa đã được merge hôm thứ Tư, pipeline #42 xanh và đã push `registry.example.com/shop/checkout-api:1.4.2`, và kỹ sư trực đã chạy `docker rm -f api && docker run … :1.4.2` trên staging. Staging vẫn trả lời 13.07.',
  ),
  objective: L('Staging runs the build pipeline #42 pushed and quotes 13.08 for a net of 10.99.', 'Staging chạy đúng bản build mà pipeline #42 đã push và báo giá 13.08 cho số tiền 10.99 chưa thuế.'),
  symptom: () => finish(incident('docker-stale-tag')),
  diagnostics: [
    { id: 'quote', label: L('Ask staging for a quote', 'Hỏi staging một báo giá'), command: 'curl -s "http://localhost:8080/quote?net=10.99"', run: () => shell(`curl -s "http://localhost:8080/quote?net=${NET}"`, [quote(containerImage(incident('diag').host, 'api'), NET)]) },
    { id: 'ps', label: L('What is running', 'Đang chạy gì'), command: "docker ps --format 'table {{.Names}}\\t{{.Image}}\\t{{.Status}}'", run: () => shell("docker ps --format 'table {{.Names}}\\t{{.Image}}\\t{{.Status}}'", psLines(incident('diag').host)) },
    { id: 'images', label: L('Images on staging, with digests', 'Image trên staging, kèm digest'), command: `docker image ls --digests ${REPO}`, run: () => shell(`docker image ls --digests ${REPO}`, imageListLines(incident('diag').host, REPO)) },
    { id: 'registry', label: L('What the registry serves for 1.4.2', 'Registry trả về gì cho 1.4.2'), command: `docker buildx imagetools inspect ${TAG}`, run: () => shell(`docker buildx imagetools inspect ${TAG}`, imagetoolsLines(incident('diag').registry)) },
    {
      id: 'inspect',
      label: L('Which image the container was created from', 'Container được tạo từ image nào'),
      command: "docker inspect --format '{{.Image}}' api",
      run: () => {
        const inc = incident('diag');
        return shell("docker inspect --format '{{.Image}}' api", [inc.host.containers.find((container) => container.name === 'api')?.imageId ?? 'Error: No such object: api']);
      },
    },
    { id: 'grep', label: L('The rounding code inside the container', 'Đoạn mã làm tròn bên trong container'), command: 'docker exec api grep -n Math. dist/total.js', run: () => shell('docker exec api grep -n Math. dist/total.js', grepLines(incident('diag').host)) },
  ],
  fixes: [
    { id: 'restart', label: same('docker restart api') },
    { id: 'recreate', label: L('Recreate the container from `:1.4.2` once more', 'Tạo lại container từ `:1.4.2` thêm lần nữa') },
    { id: 'prune', label: L('`docker image prune -f`, then recreate the container', '`docker image prune -f`, rồi tạo lại container') },
    { id: 'rebuild', label: L('Rebuild with `--no-cache` in CI and push `:1.4.2` again', 'Build lại với `--no-cache` trong CI rồi push lại `:1.4.2`') },
    { id: 'digest', label: L('Recreate the container from `checkout-api@sha256:…`, the digest pipeline #42 pushed', 'Tạo lại container từ `checkout-api@sha256:…`, đúng digest mà pipeline #42 đã push') },
  ],
  attempt(fixId) {
    if (!FIX_IDS.includes(fixId as Fix)) {
      return { solved: false, trace: finish(incident('docker-stale-tag')), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const { trace, feedback } = attemptFix(fixId as Fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Compare the digest the registry serves for 1.4.2 with the digest of the image staging has locally. Are they the same image?', 'So sánh digest mà registry trả về cho 1.4.2 với digest của image staging đang có ở máy. Chúng có phải cùng một image không?'),
    L('When does `docker run` contact the registry? Look at the output of the Wednesday redeploy: is there a "Pulling from" line?', '`docker run` liên hệ registry khi nào? Hãy xem output của lần triển khai lại hôm thứ Tư: có dòng "Pulling from" nào không?'),
    L('A tag can point at a different image tomorrow. Which kind of reference can only ever mean one image?', 'Một tag ngày mai có thể trỏ sang image khác. Loại tham chiếu nào chỉ có thể mang đúng một nghĩa duy nhất?'),
  ],
  solution: L(
    'The release tag 1.4.2 was pushed twice, so the registry and staging disagree about what 1.4.2 is. Staging pulled the Monday build; on Wednesday `docker run` used its default `--pull=missing`, found a local image called 1.4.2 and never contacted the registry, so the new container came from the old image again. `docker image ls --digests` on staging and `docker buildx imagetools inspect` show two different manifest digests for the same tag. Restarting reuses the container\'s image id, recreating reuses the local tag, `docker image prune` only deletes untagged images, and rebuilding just moves the tag again. Running `checkout-api@sha256:<digest from pipeline #42>` names exactly one manifest, which staging does not have, so it is pulled and run. Prevention: treat release tags as immutable (most registries can enforce it), deploy by digest, and if you must deploy a moving tag, use `docker run --pull=always` or `docker compose pull` first.',
    'Tag phát hành 1.4.2 đã bị push hai lần, nên registry và staging không thống nhất 1.4.2 là gì. Staging đã kéo bản build hôm thứ Hai; đến thứ Tư, `docker run` dùng mặc định `--pull=missing`, thấy ở máy đã có image tên 1.4.2 và không hề liên hệ registry, nên container mới lại được tạo từ image cũ. `docker image ls --digests` trên staging và `docker buildx imagetools inspect` cho thấy hai manifest digest khác nhau cho cùng một tag. Khởi động lại thì dùng lại image id của container, tạo lại thì dùng lại tag ở máy, `docker image prune` chỉ xoá image không có tag, còn build lại chỉ dời tag thêm lần nữa. Chạy `checkout-api@sha256:<digest của pipeline #42>` đích danh đúng một manifest mà staging chưa có, nên nó được kéo về và chạy. Phòng ngừa: coi tag phát hành là bất biến (đa số registry có thể bắt buộc điều này), triển khai theo digest, và nếu buộc phải triển khai một tag di động thì dùng `docker run --pull=always` hoặc chạy `docker compose pull` trước.',
  ),
};
