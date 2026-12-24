import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { applyLeakFix, fakeKey, judge, keyId, LEAKED, publicKeys, type LeakFix, type LeakWorld } from './secrets';

/**
 * Challenge: a shop's storefront calls a shipping API, Parcelo, to buy
 * labels. Its key was committed to a public repository; a scanner flagged it,
 * the team rotated it and deleted the file. Labels are still being bought on
 * the account from an address nobody recognises, now with the new key. The
 * new key is baked into a layer of every public image built since.
 */

const REPO = 'github.example.com/shipfast/storefront';
const IMAGE = 'registry.example.com/shipfast/storefront';
const APP_EGRESS = '203.0.113.10';
const ATTACKER = '198.51.100.73';

function masked(version: number): string {
  const key = fakeKey(version);
  return `${key.slice(0, 15)}…${key.slice(-4)}`;
}

function run(fix?: string): Trace {
  const world = applyLeakFix(fix);
  const verdict = judge(world);
  const t = traceBuilder({
    id: fix ? `security-leak-${fix}` : 'security-leak-symptom',
    title: L('Who can still buy shipping labels', 'Ai vẫn mua được nhãn vận chuyển'),
    nodes: [
      { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: ATTACKER, position: { x: 0, y: 120 } },
      { id: 'git', kind: 'storage', label: L('Git host', 'Git host'), caption: `${REPO} · ${world.repoPublic ? 'public' : 'private'}`, position: { x: 260, y: 0 } },
      { id: 'registry', kind: 'storage', label: L('Image registry', 'Image registry'), caption: `${IMAGE} · ${world.registryPublic ? 'public' : 'private'}`, position: { x: 260, y: 240 } },
      { id: 'parcelo', kind: 'internet', label: L('Parcelo API', 'Parcelo API'), caption: 'api.parcelo.example', position: { x: 560, y: 120 } },
      { id: 'app', kind: 'server', label: L('Storefront', 'Storefront'), caption: `egress ${APP_EGRESS}`, position: { x: 820, y: 120 } },
    ],
    links: [
      { id: 'attacker-git', a: 'attacker', b: 'git', label: 'HTTPS' },
      { id: 'attacker-registry', a: 'attacker', b: 'registry', label: 'HTTPS' },
      { id: 'attacker-parcelo', a: 'attacker', b: 'parcelo', label: 'HTTPS' },
      { id: 'app-parcelo', a: 'app', b: 'parcelo', label: 'HTTPS' },
    ],
  });
  const fromGit = world.repoPublic ? [...new Set(world.history.flatMap((commit) => (commit.envKey === null ? [] : [commit.envKey])))] : [];
  const fromImages = world.registryPublic ? [...new Set(world.images.flatMap((image) => image.layers.flatMap((layer) => (layer.envKey === null ? [] : [layer.envKey]))))] : [];
  const versions = (list: number[], none = 'nothing') => (list.length === 0 ? none : list.map((version) => `v${version}`).join(', '));
  const tags = world.images.map((image) => image.tag).join(', ');
  /** Where the attacker found a key: the same list in both languages. */
  const sources = (version: number, earlier: string, layer: string) =>
    [LEAKED.harvested.includes(version) ? earlier : '', fromGit.includes(version) ? 'git' : '', fromImages.includes(version) ? layer : ''].filter(Boolean).join(' + ');

  t.phase(L('Harvest', 'Thu hoạch'));
  t.hop('attacker', 'git', {
    status: fromGit.length > 0 ? 'error' : 'info',
    title: same(world.repoPublic ? 'git clone --mirror && gitleaks detect' : 'git clone: 404 Not Found'),
    detail: { en: `Every commit of every branch is scanned, not just the latest tree. Keys found: ${versions(fromGit)}.`, vi: `Mọi commit trên mọi nhánh đều bị quét, không chỉ cây thư mục mới nhất. Khoá tìm được: ${versions(fromGit, 'không có')}.` },
  });
  t.hop('attacker', 'registry', {
    status: fromImages.length > 0 ? 'error' : 'info',
    title: world.registryPublic ? L(`pull ${tags} and unpack every layer`, `pull ${tags} rồi bung mọi layer`) : same('GET /v2/…/tags/list: 401 UNAUTHORIZED'),
    detail: { en: `Each layer is a tarball. A file deleted in a later layer is still inside the layer that added it. Keys found: ${versions(fromImages)}.`, vi: `Mỗi layer là một tarball. File bị xoá ở layer sau vẫn nằm nguyên trong layer đã thêm nó. Khoá tìm được: ${versions(fromImages, 'không có')}.` },
  });
  t.local('attacker', {
    title: { en: `Holding ${versions(verdict.held)}`, vi: `Đang giữ ${versions(verdict.held)}` },
    detail: L('What was harvested last week is still on the attacker\'s disk. Making a source private or clean now does not take those copies back.', 'Những gì đã thu hoạch tuần trước vẫn nằm trên đĩa của kẻ tấn công. Giờ có làm một nguồn thành private hay sạch sẽ thì cũng không lấy lại được các bản sao đó.'),
    state: [{ id: 'held', nodeId: 'attacker', title: L('Keys in hand', 'Khoá đang nắm'), columns: [L('key', 'khoá'), 'id', L('from', 'nguồn')], rows: verdict.held.map((version) => [masked(version), keyId(version), L(sources(version, 'harvested earlier', 'image layer'), sources(version, 'đã thu hoạch từ trước', 'layer của image'))]) }],
  });

  t.phase(L('Use', 'Sử dụng'));
  for (const version of verdict.held) {
    const works = world.active.includes(version);
    t.hop('attacker', 'parcelo', { title: same(`POST /v1/labels · Authorization: Bearer ${masked(version)}`), detail: L('A label paid for by the shop, shipped to an address the attacker resells.', 'Một nhãn do cửa hàng trả tiền, gửi tới địa chỉ mà kẻ tấn công bán lại.') });
    t.hop('parcelo', 'attacker', {
      status: works ? 'error' : 'success',
      title: same(works ? '201 Created' : '401 Unauthorized · {"error":"key_revoked"}'),
      detail: works ? { en: `${keyId(version)} is active, so Parcelo accepts it. The provider cannot tell the attacker from the shop.`, vi: `${keyId(version)} đang hoạt động, nên Parcelo chấp nhận. Nhà cung cấp không phân biệt được kẻ tấn công với cửa hàng.` } : { en: `${keyId(version)} was revoked. This copy is worthless now.`, vi: `${keyId(version)} đã bị thu hồi. Bản sao này giờ vô giá trị.` },
    });
  }

  t.phase(L('Production', 'Production'));
  t.hop('app', 'parcelo', { title: same(`POST /v1/labels · ${keyId(world.appKey)}`), detail: L('The storefront buys a label for a real order.', 'Storefront mua nhãn cho một đơn hàng thật.') });
  t.hop('parcelo', 'app', {
    status: verdict.appWorks ? 'success' : 'error',
    title: same(verdict.appWorks ? '201 Created' : '401 Unauthorized'),
    detail: verdict.appWorks ? L('Checkout works.', 'Thanh toán chạy bình thường.') : L('Checkout is broken: the storefront holds a key that no longer works.', 'Thanh toán hỏng: storefront đang giữ một khoá không còn dùng được.'),
  });

  const ok = verdict.usable.length === 0 && verdict.appWorks;
  return t.build(
    {
      ok,
      code: ok ? 'contained' : 'still-leaking',
      summary: {
        en: `Attacker holds ${versions(verdict.held)}, of which ${versions(verdict.usable)} still work${verdict.bakesKey ? '; the next build bakes the key into an image again' : ''}. Storefront: ${verdict.appWorks ? 'working' : 'broken'}.`,
        vi: `Kẻ tấn công giữ ${versions(verdict.held)}, trong đó ${versions(verdict.usable)} vẫn dùng được${verdict.bakesKey ? '; bản build sau lại nhúng khoá vào image' : ''}. Storefront: ${verdict.appWorks ? 'chạy bình thường' : 'hỏng'}.`,
      },
    },
    { held: verdict.held.join(','), usable: verdict.usable.join(','), 'app-works': verdict.appWorks, 'bakes-key': verdict.bakesKey, public: publicKeys(world).join(',') },
  );
}

// --- Diagnostics, computed from the world as it is now ---------------------------------

function usage(world: LeakWorld = LEAKED): string {
  const verdict = judge(world);
  const rows = [`${keyId(world.appKey).padEnd(16)} ${APP_EGRESS.padEnd(15)} ${'1912'.padStart(6)}  201  storefront/2.4.1 (node)`];
  for (const version of verdict.held) {
    const works = world.active.includes(version);
    rows.push(`${keyId(version).padEnd(16)} ${ATTACKER.padEnd(15)} ${(works ? '347' : '58').padStart(6)}  ${works ? '201' : '401'}  python-requests/2.32.3`);
  }
  return ['$ parcelo keys usage --since 24h --group-by key,source_ip', 'KEY              SOURCE_IP        CALLS  LAST USER_AGENT', ...rows, '', `$ parcelo keys list`, ...[1, 2].map((version) => `${keyId(version)}  ${world.active.includes(version) ? 'active ' : 'revoked'}  created ${version === 1 ? '2026-12-18' : '2026-12-19'}`)].join('\n');
}

function gitleaks(world: LeakWorld = LEAKED): string {
  const hits = world.history.filter((commit, index) => commit.envKey !== null && world.history[index - 1]?.envKey !== commit.envKey);
  const findings = hits.flatMap((commit) => {
    const key = fakeKey(commit.envKey ?? 0);
    return [
      `Finding:     PARCELO_API_KEY=${key}`,
      `Secret:      ${key}`,
      'RuleID:      parcelo-api-key',
      'Entropy:     3.912',
      'File:        config/.env.production',
      'Line:        3',
      `Commit:      ${commit.sha}`,
      `Date:        ${commit.date}`,
      `Fingerprint: ${commit.sha}:config/.env.production:parcelo-api-key:3`,
      '',
    ];
  });
  return ['$ gitleaks detect --source . --log-opts="--all" --redact=0', ...findings, `INF ${world.history.length} commits scanned.`, hits.length > 0 ? `WRN leaks found: ${hits.length}` : 'INF no leaks found'].join('\n');
}

function dockerHistory(world: LeakWorld = LEAKED): string {
  const image = world.images[world.images.length - 1];
  const layers = [...(image?.layers ?? [])].reverse();
  return [`$ docker history --no-trunc --format '{{.CreatedBy}}\\t{{.Size}}' ${IMAGE}:${image?.tag ?? ''}`, ...layers.map((layer) => `${layer.createdBy}\t${layer.size}`)].join('\n');
}

function layerScan(world: LeakWorld = LEAKED): string {
  const image = world.images[world.images.length - 1];
  const tag = image?.tag ?? '';
  const found = (image?.layers ?? []).filter((layer) => layer.envKey !== null);
  return [
    `$ docker run --rm --entrypoint ls ${IMAGE}:${tag} -la /app/.env`,
    'ls: /app/.env: No such file or directory',
    '',
    `$ ./scan-layers.sh ${IMAGE}:${tag} '\\.env$'   # docker save, then tar -tf and tar -xO on each layer blob`,
    ...(found.length === 0
      ? ['(no output)']
      : found.flatMap((layer) => [`${layer.digest.slice(0, 19)}…  app/.env   (added by: ${layer.createdBy.split(' #')[0] ?? ''})`, `    PARCELO_API_KEY=${fakeKey(layer.envKey ?? 0)}`, '    PARCELO_ACCOUNT=acct_EXAMPLE_shipfast'])),
  ].join('\n');
}

function registry(world: LeakWorld = LEAKED): string {
  const command = `$ curl -s https://registry.example.com/v2/shipfast/storefront/tags/list   # no credentials`;
  if (!world.registryPublic) return [command, '{"errors":[{"code":"UNAUTHORIZED","message":"authentication required","detail":null}]}'].join('\n');
  return [command, JSON.stringify({ name: 'shipfast/storefront', tags: world.images.map((image) => image.tag) })].join('\n');
}

function pipeline(world: LeakWorld = LEAKED): string {
  return [
    "$ sed -n '/^build-image:/,/^$/p' .gitlab-ci.yml",
    'build-image:',
    '  stage: build',
    '  script:',
    ...(world.ciWritesEnv ? ['    - echo "PARCELO_API_KEY=$PARCELO_API_KEY" > .env', '    - echo "PARCELO_ACCOUNT=$PARCELO_ACCOUNT" >> .env'] : []),
    `    - docker build -t ${IMAGE}:$CI_COMMIT_TAG .`,
    `    - docker push ${IMAGE}:$CI_COMMIT_TAG`,
    '',
    '$ cat .dockerignore',
    ...(world.dockerignoreEnv ? ['node_modules', '.git', '.env*'] : ['node_modules', '.git']),
  ].join('\n');
}

const FEEDBACK: Record<LeakFix, LocalizedText> = {
  'purge-history': L(
    'History is clean now, but the key in history was v1, which was already revoked. The key being abused is v2, and it never touched Git: it is in a layer of the public images. Rewriting history also does not reach clones, forks or the caches of anyone who already fetched it.',
    'Lịch sử giờ đã sạch, nhưng khoá trong lịch sử là v1, vốn đã bị thu hồi. Khoá đang bị lạm dụng là v2, và nó chưa từng chạm vào Git: nó nằm trong một layer của các image public. Viết lại lịch sử cũng không với tới được các bản clone, fork hay cache của bất kỳ ai đã fetch nó.',
  ),
  'private-registry': L(
    'Nobody new can pull the images, but the attacker already pulled 2.4.1 and has v2 on disk. A leaked secret stays leaked; the only thing that makes the copy worthless is revoking it at the provider.',
    'Không ai mới có thể pull image nữa, nhưng kẻ tấn công đã pull 2.4.1 và có v2 trên đĩa. Secret đã lộ thì vẫn là đã lộ; điều duy nhất làm bản sao trở nên vô giá trị là thu hồi nó ở phía nhà cung cấp.',
  ),
  'rotate-again': L(
    'v2 is revoked, which was right. But the pipeline still writes `.env` into the build context and `COPY . /app` puts it in a layer, so 2.4.2 ships v3 to the same public registry, and the attacker scrapes it within minutes. Rotation without closing the leak just hands over the next key.',
    'v2 đã bị thu hồi, việc đó đúng. Nhưng pipeline vẫn ghi `.env` vào build context và `COPY . /app` đưa nó vào một layer, nên 2.4.2 mang v3 lên đúng registry public đó, và kẻ tấn công lấy được nó trong vài phút. Xoay vòng mà không bịt chỗ rò chỉ là trao tiếp chiếc khoá kế tiếp.',
  ),
  'multi-stage': L(
    'The new 2.4.2 image is clean, and that is worth keeping. But v2 is still active, the attacker already holds it, and 2.4.0 and 2.4.1 are still in the public registry with v2 inside. Cleaning the container does not revoke the key.',
    'Image 2.4.2 mới đã sạch, và điều đó đáng giữ lại. Nhưng v2 vẫn đang hoạt động, kẻ tấn công đã có nó, và 2.4.0 cùng 2.4.1 vẫn nằm trên registry public với v2 bên trong. Làm sạch container không thu hồi được khoá.',
  ),
  'runtime-secret': L(
    'The build no longer sees the key at all: CI stops writing `.env`, `.dockerignore` excludes it, and the pod reads `PARCELO_API_KEY` at runtime from the secrets manager. v3 is issued, deployed, and only then is v2 revoked, so checkout keeps working. The attacker still holds v1 and v2, and both now get 401.',
    'Bản build giờ không còn thấy khoá nữa: CI thôi ghi `.env`, `.dockerignore` loại nó ra, và pod đọc `PARCELO_API_KEY` lúc chạy từ secrets manager. v3 được cấp, triển khai, rồi sau đó mới thu hồi v2, nên thanh toán vẫn chạy. Kẻ tấn công vẫn giữ v1 và v2, và cả hai giờ đều nhận 401.',
  ),
};

export const leakedKeyChallenge: ChallengeDefinition = {
  brief: L(
    `ShipFast's storefront buys shipping labels from the Parcelo API. Last week a scanner flagged \`PARCELO_API_KEY\` in \`config/.env.production\` in the public repository \`${REPO}\`. The team issued a new key (v2), revoked v1 and deleted the file. Since yesterday, finance sees hundreds of labels a day they did not buy, all from \`${ATTACKER}\`, and Parcelo's usage page says they are paid for with **v2**. Nobody has pasted v2 anywhere, and \`gitleaks\` on the repository finds only the old key.`,
    `Storefront của ShipFast mua nhãn vận chuyển từ Parcelo API. Tuần trước một công cụ quét đã gắn cờ \`PARCELO_API_KEY\` trong \`config/.env.production\` ở repository public \`${REPO}\`. Nhóm đã cấp khoá mới (v2), thu hồi v1 và xoá file. Từ hôm qua, bộ phận tài chính thấy hàng trăm nhãn mỗi ngày mà họ không mua, tất cả từ \`${ATTACKER}\`, và trang usage của Parcelo cho biết chúng được trả bằng **v2**. Không ai dán v2 ở đâu cả, và \`gitleaks\` trên repository chỉ tìm thấy khoá cũ.`,
  ),
  objective: L('No key the attacker holds works any more, checkout still buys labels, and the next release does not leak the key again.', 'Không khoá nào trong tay kẻ tấn công còn dùng được, thanh toán vẫn mua được nhãn, và bản phát hành sau không làm lộ khoá lần nữa.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'usage', label: L('Key usage at the provider', 'Mức dùng khoá ở phía nhà cung cấp'), command: 'parcelo keys usage --since 24h', run: () => usage() },
    { id: 'gitleaks', label: L('Scan the whole Git history', 'Quét toàn bộ lịch sử Git'), command: 'gitleaks detect --log-opts="--all"', run: () => gitleaks() },
    { id: 'registry', label: L('Can anyone list the images?', 'Ai cũng liệt kê được image không?'), command: 'curl -s https://registry.example.com/v2/shipfast/storefront/tags/list', run: () => registry() },
    { id: 'history', label: L('Layers of the running image', 'Các layer của image đang chạy'), command: `docker history --no-trunc ${IMAGE}:2.4.1`, run: () => dockerHistory() },
    { id: 'layers', label: L('Look for .env in the final filesystem and in each layer', 'Tìm .env trong filesystem cuối cùng và trong từng layer'), command: './scan-layers.sh', run: () => layerScan() },
    { id: 'pipeline', label: L('The image build job', 'Job build image'), command: "sed -n '/^build-image:/,/^$/p' .gitlab-ci.yml", run: () => pipeline() },
  ],
  fixes: [
    { id: 'purge-history', label: L('Remove `config/.env.production` from all history with `git filter-repo --invert-paths` and force-push', 'Gỡ `config/.env.production` khỏi toàn bộ lịch sử bằng `git filter-repo --invert-paths` rồi force-push') },
    { id: 'private-registry', label: L('Make the `shipfast/storefront` registry repository private', 'Chuyển repository `shipfast/storefront` trên registry sang private') },
    { id: 'rotate-again', label: L('Issue v3, update the CI variable, release 2.4.2, revoke v2', 'Cấp v3, cập nhật biến CI, phát hành 2.4.2, thu hồi v2') },
    { id: 'multi-stage', label: L('Release 2.4.2 from a multi-stage Dockerfile whose final stage copies only `dist/` and `node_modules`', 'Phát hành 2.4.2 từ một Dockerfile multi-stage mà stage cuối chỉ copy `dist/` và `node_modules`') },
    { id: 'runtime-secret', label: L('Stop writing `.env` in CI, add `.env*` to `.dockerignore`, inject the key at runtime from the secrets manager; then issue v3, deploy it, and revoke v2', 'Thôi ghi `.env` trong CI, thêm `.env*` vào `.dockerignore`, nạp khoá lúc chạy từ secrets manager; rồi cấp v3, triển khai, và thu hồi v2') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as LeakFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Gitleaks found v1. Which key does the provider say the attacker is using, and where could anyone outside the company read that one?', 'Gitleaks tìm thấy v1. Nhà cung cấp nói kẻ tấn công đang dùng khoá nào, và người ngoài công ty có thể đọc được khoá đó ở đâu?'),
    L('`ls` in the container says `.env` is gone. An image is a stack of layers, and `rm` in one layer only hides a file from the layers below it.', '`ls` trong container nói `.env` không còn. Một image là một chồng layer, và `rm` ở một layer chỉ che file khỏi các layer bên dưới nó.'),
    L('Two things must both happen: the copies that are out there must become worthless, and the build must stop producing new copies. Do them in an order that keeps checkout running.', 'Phải làm cả hai việc: các bản sao đã ra ngoài phải trở nên vô giá trị, và bản build phải thôi tạo ra bản sao mới. Hãy làm theo thứ tự giữ cho thanh toán vẫn chạy.'),
  ],
  solution: L(
    'v1 leaked through Git and was revoked correctly. v2 leaked a different way: the CI job writes `PARCELO_API_KEY` into `.env` in the build context, `.dockerignore` does not exclude it, and `COPY . /app` stores it in a layer. The `rm -f /app/.env` in the next `RUN` adds a whiteout in a later layer; the file is still in the `COPY` layer, and the registry is public. Anything that only hides the key (rewriting Git, a private registry, a clean final image) leaves v2 working, because the attacker already has it. Rotating without closing the leak ships v3 the same way. The fix has to do both: take the key out of the build entirely, so it is injected at runtime from the secrets manager, then issue v3, deploy it, and **only then** revoke v2, so checkout never holds a dead key. Afterwards, delete the old tags, and add a secret scan of the image (for example `trivy image --scanners secret`) to CI so a baked-in secret fails the build.',
    'v1 bị lộ qua Git và đã được thu hồi đúng cách. v2 lộ theo một đường khác: CI job ghi `PARCELO_API_KEY` vào `.env` trong build context, `.dockerignore` không loại nó ra, và `COPY . /app` lưu nó vào một layer. Lệnh `rm -f /app/.env` ở `RUN` kế tiếp chỉ thêm một whiteout ở layer sau; file vẫn nằm trong layer `COPY`, và registry là public. Mọi cách chỉ giấu khoá đi (viết lại Git, chuyển registry sang private, làm sạch image cuối) đều để v2 tiếp tục dùng được, vì kẻ tấn công đã có nó rồi. Xoay vòng mà không bịt chỗ rò sẽ đẩy v3 ra ngoài theo đúng con đường đó. Cách sửa phải làm cả hai: đưa khoá ra khỏi quá trình build hoàn toàn, để nó được nạp lúc chạy từ secrets manager, rồi cấp v3, triển khai, và **chỉ sau đó** mới thu hồi v2, để thanh toán không bao giờ giữ một khoá đã chết. Sau đó, xoá các tag cũ, và thêm bước quét secret trong image (ví dụ `trivy image --scanners secret`) vào CI để một secret bị nhúng sẽ làm hỏng build.',
  ),
};
