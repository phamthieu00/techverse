import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { DIGEST, LOOSE_POLICY, RELEASE_POLICY, RELEASE_SUBJECT, REPOSITORY, GITHUB_ISSUER, verifyImage, type Registry, type Signature } from './signatures';
import { supplyStage } from './supply-chain';

/**
 * Challenge: admission verifies signatures and never let an unsigned image
 * in, and yet one runs. The policy checked a tag, left the tag in the pod,
 * and a container restart resolved it again.
 */

type FixId = 'sign-it' | 'strict-identity' | 'failure-policy' | 'if-not-present' | 'pin-digest';

interface World {
  mutateDigest: boolean;
  pullPolicy: 'Always' | 'IfNotPresent';
  failurePolicy: 'Ignore' | 'Fail';
  strictIdentity: boolean;
  signSubstitute: boolean;
}

const BROKEN: World = { mutateDigest: false, pullPolicy: 'Always', failurePolicy: 'Ignore', strictIdentity: false, signSubstitute: false };

const FIXES: Record<FixId, World> = {
  'sign-it': { ...BROKEN, signSubstitute: true },
  'strict-identity': { ...BROKEN, strictIdentity: true },
  'failure-policy': { ...BROKEN, failurePolicy: 'Fail' },
  'if-not-present': { ...BROKEN, pullPolicy: 'IfNotPresent' },
  'pin-digest': { ...BROKEN, mutateDigest: true },
};

const TAGGED = `${REPOSITORY}:2.5.0`;

const registryAt = (world: World, digest: string): Registry => {
  const signature = (of: string): Signature => ({ digest: of, subject: RELEASE_SUBJECT, issuer: GITHUB_ISSUER });
  return { repository: REPOSITORY, tags: { '2.5.0': digest }, signatures: [signature(DIGEST.release), ...(world.signSubstitute ? [signature(DIGEST.replaced)] : [])] };
};

interface Outcome {
  id: 'restart' | 'race' | 'new-pod';
  asked: boolean;
  /** The digest that ends up running; undefined if the pod was refused. */
  runs?: string;
}

/** Three moments around the move of the tag. */
function replay(world: World): Outcome[] {
  const policy = world.strictIdentity ? RELEASE_POLICY : LOOSE_POLICY;
  const before = registryAt(world, DIGEST.release);
  const after = registryAt(world, DIGEST.replaced);
  // Pods were admitted while the tag was still right.
  const first = verifyImage(before, policy, TAGGED);
  const reference = world.mutateDigest ? first.pinned : TAGGED;
  const pull = (registry: Registry, wanted: string): string => verifyImage(registry, policy, wanted).digest;
  // The fix is rolled out with the digest in the Deployment, so its new pods ask for that digest.
  const later = verifyImage(after, policy, reference);
  return [
    { id: 'restart', asked: false, runs: world.pullPolicy === 'IfNotPresent' ? first.digest : pull(after, reference) },
    { id: 'race', asked: true, runs: pull(after, reference) },
    { id: 'new-pod', asked: true, ...(later.admitted ? { runs: later.digest } : {}) },
  ];
}

const MOMENT: Record<Outcome['id'], LocalizedText> = {
  restart: L('container restarts in an old pod', 'container khởi động lại trong pod cũ'),
  race: L('tag moves between admission and pull', 'tag bị dời giữa admission và lúc kéo'),
  'new-pod': L('a new pod after the move', 'một pod mới sau khi tag bị dời'),
};

const PODS = ['storefront-6c9f7d8b5-2xkqp', 'storefront-6c9f7d8b5-8mz4t', 'storefront-6c9f7d8b5-w7hjc'];

function traceOf(world: World, id: string): Trace {
  const outcomes = replay(world);
  const foreign = outcomes.filter((outcome) => outcome.runs === DIGEST.replaced);
  const restart = outcomes[0];
  const t = traceBuilder({ id, title: L('One night, one tag, three moments', 'Một đêm, một tag, ba thời điểm'), ...supplyStage(['intruder', 'registry', 'admission', 'node']) });
  t.phase(L('Monday: the release', 'Thứ Hai: phát hành'));
  t.hop('registry', 'admission', { status: 'success', title: same(`2.5.0 → ${DIGEST.release}`), detail: L('Signed by the release workflow. The policy says yes, and it is right.', 'Được workflow phát hành ký. Chính sách nói có, và nó đúng.') });
  t.hop('admission', 'node', { title: same(world.mutateDigest ? `image: storefront@${DIGEST.release}` : 'image: storefront:2.5.0'), detail: world.mutateDigest ? L('The pod is stored with the digest that was verified.', 'Pod được lưu với đúng digest đã kiểm tra.') : L('The pod is stored as it was written.', 'Pod được lưu đúng như đã viết.') });
  t.phase(L('Thursday night', 'Đêm thứ Năm'));
  t.hop('intruder', 'registry', { status: 'error', title: same(`2.5.0 → ${DIGEST.replaced}`), detail: L('A push with the password of a former contractor.', 'Một lần push bằng mật khẩu của một nhà thầu cũ.') });
  t.hop('registry', 'node', { status: restart?.runs === DIGEST.release ? 'success' : 'error', title: say('Restart: runs {d}', 'Khởi động lại: chạy {d}', { d: restart?.runs ?? '-' }), detail: L('One container ran out of memory and was started again, in the pod it already had.', 'Một container hết bộ nhớ và được khởi động lại, ngay trong pod sẵn có của nó.') });
  t.phase(L('The same night, looked at three times', 'Vẫn đêm đó, xem lại ba lần'));
  t.local('node', { status: foreign.length === 0 ? 'success' : 'error', title: say('{n} of {m} moments run the substitute', '{n} trên {m} thời điểm chạy image bị tráo', { n: foreign.length, m: outcomes.length }), detail: L('Admission is asked when a pod is created. A node pulls later than that, and sometimes again.', 'Admission được hỏi khi một pod được tạo. Node kéo image muộn hơn thế, và đôi khi kéo lại.'), state: [facts('moments', 'node', L('What runs', 'Cái gì chạy'), outcomes.map((outcome) => [MOMENT[outcome.id], outcome.runs ?? L('refused', 'từ chối'), outcome.runs === DIGEST.replaced]))] });
  t.local('admission', { title: screenTitle(world), detail: world.mutateDigest ? L('The name is read once. Everybody after that gets the content.', 'Cái tên chỉ được đọc một lần. Mọi bên phía sau nhận đúng nội dung.') : L('The policy reads the name, and later the node reads it again.', 'Chính sách đọc cái tên, rồi sau đó node lại đọc lần nữa.'), state: [screen('policy', 'admission', L('Policy', 'Chính sách'), policyLines(world))] });
  const ok = foreign.length === 0;
  return t.build({ ok, code: ok ? 'only-verified' : 'stranger-runs', summary: ok ? L('What was verified is what runs: tonight, after a restart, and on a new node.', 'Thứ đã kiểm tra chính là thứ chạy: đêm nay, sau khi khởi động lại, và trên node mới.') : L('An image that our release workflow never built still runs in production.', 'Một image mà workflow phát hành của ta chưa từng build vẫn chạy trên production.') }, { foreign: foreign.length });
}

const screenTitle = (world: World): LocalizedText => (world.mutateDigest ? L('Verify, then write the digest', 'Kiểm tra, rồi ghi digest') : L('Verify, then leave the tag', 'Kiểm tra, rồi để nguyên tag'));

const policyLines = (world: World): string[] => [
  `failurePolicy: ${world.failurePolicy}`,
  'validationConfigurations:',
  `  mutateDigest: ${String(world.mutateDigest)}`,
  '  verifyDigest: false',
  '  required: true',
  `subjectRegExp: ${(world.strictIdentity ? RELEASE_POLICY : LOOSE_POLICY).subjectRegExp}`,
];

const FEEDBACK: Record<FixId, LocalizedText> = {
  'sign-it': L('The alarm is silent now, and the stranger has your signature. Never sign something to make a check pass: a signature is a statement that you built it.', 'Giờ chuông báo đã im, và kẻ lạ có chữ ký của bạn. Đừng bao giờ ký một thứ chỉ để bước kiểm tra cho qua: chữ ký là lời khẳng định rằng chính bạn đã build nó.'),
  'strict-identity': L('A better rule, worth keeping. But the substitute has no signature at all, so even the loose rule would have refused it, if it had been asked.', 'Một luật tốt hơn, nên giữ. Nhưng image bị tráo không hề có chữ ký, nên ngay cả luật lỏng cũng đã từ chối nó, nếu như được hỏi.'),
  'failure-policy': L('With `Ignore`, pods slip through while the webhook is down, so `Fail` is a sound choice. That night the webhook was up. There was simply no request to answer.', 'Với `Ignore`, pod lọt qua khi webhook bị sập, nên `Fail` là lựa chọn hợp lý. Nhưng đêm đó webhook vẫn chạy. Chỉ là không có request nào để trả lời.'),
  'if-not-present': L('Close. The restart now reuses the image on the node. But a pod that was admitted a moment before the tag moved, on a node without that image, still pulls the substitute. The pod names a tag, and the tag is read twice.', 'Gần đúng. Lần khởi động lại giờ dùng image có sẵn trên node. Nhưng một pod được cho vào ngay trước lúc tag bị dời, trên node chưa có image đó, vẫn kéo về image bị tráo. Pod ghi một tag, và tag đó được đọc hai lần.'),
  'pin-digest': L('Right. The tag is read once, by the policy, and what it verified is written into the pod. Every later pull asks for that content. Replace the affected pod, and treat what ran in it as an incident.', 'Đúng. Tag chỉ được đọc một lần, bởi chính sách, và thứ nó đã kiểm tra được ghi vào pod. Mọi lần kéo sau đó đều hỏi đúng nội dung ấy. Hãy thay pod bị ảnh hưởng, và xử lý những gì đã chạy trong đó như một sự cố.'),
};

export const strangerPod: ChallengeDefinition = {
  brief: L(
    'The cluster refuses every image without a valid signature. It was tested, it works, and the dashboard has shown 100% compliance since spring. This morning the runtime scanner reports that one of the three storefront pods runs a digest that is **not in the list of releases**. Nobody deployed since Monday, and no pod was created since then either.',
    'Cluster từ chối mọi image không có chữ ký hợp lệ. Nó đã được thử, nó hoạt động, và dashboard báo tuân thủ 100% từ mùa xuân tới nay. Sáng nay bộ quét lúc chạy báo rằng một trong ba pod storefront đang chạy một digest **không có trong danh sách phát hành**. Từ thứ Hai không ai triển khai gì, và cũng không có pod nào được tạo từ đó.',
  ),
  objective: L('In none of the three moments of that night may an image run that the release workflow did not build.', 'Trong cả ba thời điểm của đêm đó, không image nào được chạy nếu không do workflow phát hành build.'),
  symptom: () => traceOf(BROKEN, 'security-stranger-pod-symptom'),
  diagnostics: [
    { id: 'pods', label: L('Which digest does each pod run?', 'Mỗi pod chạy digest nào?'), command: "kubectl -n shop get pods -l app=storefront -o custom-columns='NAME:.metadata.name,RESTARTS:.status.containerStatuses[0].restartCount,IMAGE:.spec.containers[0].image,ID:.status.containerStatuses[0].imageID'", run: () => {
      const restarted = replay(BROKEN)[0]?.runs ?? '';
      const row = (name: string, restarts: string, image: string, id: string) => `${name.padEnd(29)}${restarts.padEnd(11)}${image.padEnd(21)}${id}`;
      return [row('NAME', 'RESTARTS', 'IMAGE', 'ID'), ...PODS.map((pod, index) => row(pod, index === 1 ? '1' : '0', '…/storefront:2.5.0', `…/storefront@${index === 1 ? restarted : DIGEST.release}`))].join('\n');
    } },
    { id: 'verify', label: L('Is the strange digest signed?', 'Digest lạ có được ký không?'), command: `cosign verify …/storefront@${DIGEST.replaced} --certificate-oidc-issuer … --certificate-identity-regexp …`, run: () => `Error: ${verifyImage(registryAt(BROKEN, DIGEST.replaced), LOOSE_POLICY, TAGGED).error ?? 'verified'}` },
    { id: 'tag', label: L('Where does the tag point?', 'Tag đang trỏ tới đâu?'), command: 'crane digest registry.example.com/shipfast/storefront:2.5.0', run: () => registryAt(BROKEN, DIGEST.replaced).tags['2.5.0'] ?? '' },
    { id: 'requests', label: L('What was the policy asked since Monday?', 'Từ thứ Hai, chính sách đã được hỏi gì?'), command: 'grep storefront admission-decisions.log', run: () => PODS.map((pod, index) => `Mon 10:0${index}  CREATE Pod ${pod}  image=…/storefront:2.5.0  verified=${DIGEST.release}  allowed=${String(verifyImage(registryAt(BROKEN, DIGEST.release), LOOSE_POLICY, TAGGED).admitted)}`).join('\n') },
    { id: 'policy', label: L('The image policy', 'Chính sách image'), command: 'kubectl get imagevalidatingpolicy require-signature -o yaml   # excerpt', run: () => policyLines(BROKEN).join('\n') },
    { id: 'pull', label: L('Pull policy of the container', 'Pull policy của container'), command: "kubectl -n shop get deploy storefront -o jsonpath='{.spec.template.spec.containers[0].imagePullPolicy}'", run: () => BROKEN.pullPolicy },
  ],
  fixes: [
    { id: 'sign-it', label: L('Sign the running digest, so that it verifies again', 'Ký digest đang chạy, để nó kiểm tra được trở lại') },
    { id: 'strict-identity', label: L('Accept signatures of `release.yml` on version tags only', 'Chỉ chấp nhận chữ ký của `release.yml` trên tag phiên bản') },
    { id: 'failure-policy', label: L('Set `failurePolicy: Fail`, so that a silent webhook refuses pods', 'Đặt `failurePolicy: Fail`, để webhook không trả lời thì pod bị từ chối') },
    { id: 'if-not-present', label: L('Set `imagePullPolicy: IfNotPresent` and delete the affected pod', 'Đặt `imagePullPolicy: IfNotPresent` và xoá pod bị ảnh hưởng') },
    { id: 'pin-digest', label: L('Set `mutateDigest: true` and roll out the release by its digest', 'Đặt `mutateDigest: true` và triển khai lại bản phát hành theo digest') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-stranger-pod-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-stranger-pod-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('Compare the time of the last admission request with the restart counter of the pods.', 'Hãy so thời điểm của request admission cuối cùng với bộ đếm khởi động lại của các pod.'),
    L('A restarted container stays in its pod, and no pod is created. Who decides then which content the name `storefront:2.5.0` means?', 'Container khởi động lại vẫn ở trong pod của nó, và không pod nào được tạo. Vậy ai quyết định cái tên `storefront:2.5.0` nghĩa là nội dung nào?'),
    L('The name is read by the policy and later by the node. Make sure the second reader cannot get another answer.', 'Cái tên được chính sách đọc, rồi sau đó được node đọc. Hãy bảo đảm người đọc thứ hai không thể nhận câu trả lời khác.'),
  ],
  solution: L(
    'The policy verified `storefront:2.5.0` on Monday, when the tag led to the signed release. It then left the tag in the pod. On Thursday somebody moved the tag, a container ran out of memory, and with `imagePullPolicy: Always` the kubelet resolved the name again and started what it found. A restart creates no pod, so admission had nothing to decide, and the dashboard counted three correct decisions. The check and the use must refer to the same thing: `mutateDigest: true` (the default in Kyverno, somebody had switched it off because of noisy diffs in GitOps) writes the verified digest into the pod. A deployment that already names the digest gives no diff at all. Around it: immutable tags in the registry, one push identity for the release workflow, the old password revoked, and an alert when a running image id is not in the list of releases. That alert is what found this one.',
    'Hôm thứ Hai, chính sách kiểm tra `storefront:2.5.0` khi tag còn dẫn tới bản phát hành đã ký. Sau đó nó để nguyên tag trong pod. Hôm thứ Năm có kẻ dời tag, một container hết bộ nhớ, và với `imagePullPolicy: Always` kubelet phân giải lại cái tên rồi chạy thứ nó tìm thấy. Khởi động lại không tạo pod nào, nên admission không có gì để quyết định, và dashboard đếm được ba quyết định đúng. Bước kiểm tra và bước sử dụng phải nói về cùng một thứ: `mutateDigest: true` (mặc định của Kyverno, ai đó đã tắt vì diff ồn ào trong GitOps) ghi digest đã kiểm tra vào pod. Một Deployment vốn đã ghi digest thì không sinh ra diff nào. Quanh nó còn có: tag bất biến trong registry, một danh tính push duy nhất cho workflow phát hành, thu hồi mật khẩu cũ, và một cảnh báo khi image id đang chạy không có trong danh sách phát hành. Chính cảnh báo đó đã tìm ra vụ này.',
  ),
};
