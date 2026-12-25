import { L } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { admit, AFFECTED, badDay, branchBuild, CONTENTS_TEXT, lookup, patchDays, releases, restartPulls, SUBSTITUTE, supplyStage, type Pipeline } from './supply-chain';

/** Lab: a quarter in the life of a release pipeline. Two honest releases, three attacks, one bad library and one patch. */

const PATCH_LIMIT = 14;

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

const read = (config: LabConfig): Pipeline => ({
  actions: pick(config.actions, ['tag', 'sha'] as const, 'tag'),
  base: pick(config.base, ['tag', 'digest', 'digest-bot'] as const, 'tag'),
  signing: pick(config.signing, ['none', 'key', 'keyless'] as const, 'key'),
  identity: pick(config.identity, ['any', 'release', 'exact'] as const, 'any'),
  admission: pick(config.admission, ['ci-only', 'tag', 'digest'] as const, 'ci-only'),
  sbom: pick(config.sbom, ['none', 'lockfile', 'attested'] as const, 'none'),
});

export const releaseLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Both releases reach production, nothing else ever runs there, a bad library is found in every image, and base image patches arrive within two weeks.', 'Cả hai bản phát hành đều lên được production, không gì khác từng chạy ở đó, một thư viện xấu được tìm ra trong mọi image, và bản vá của base image tới nơi trong vòng hai tuần.'),
  brief: L(
    'The storefront is built by `release.yml` and deployed as `storefront:2.5.0`; `2.6.0` follows a week later. Images are signed with a key stored as a repository secret, and a CI step runs `cosign verify` before the deploy. During the quarter somebody with a stolen registry password **moves the tag** `2.5.0`, and that night a container restarts. A preview workflow on a branch **signs an image** nobody reviewed. On one day the tags of a popular action and of the base image point at **hostile code**. Then a flaw in a library is announced, and the base image publishes a patch.',
    'Storefront được `release.yml` build và triển khai với tên `storefront:2.5.0`; `2.6.0` theo sau một tuần. Image được ký bằng một khoá lưu trong secret của repository, và một bước CI chạy `cosign verify` trước khi triển khai. Trong quý đó, có kẻ giữ mật khẩu registry bị đánh cắp **dời tag** `2.5.0`, và đêm ấy một container khởi động lại. Một workflow preview trên nhánh **ký một image** chưa ai review. Có một ngày, tag của một action phổ biến và của base image trỏ tới **mã độc**. Rồi một lỗ hổng trong thư viện được công bố, và base image phát hành bản vá.',
  ),
  params: [
    { id: 'actions', kind: 'select', label: L('Actions written by others', 'Action do người khác viết'), options: [{ value: 'tag', label: L('by version tag (@v4)', 'theo tag phiên bản (@v4)') }, { value: 'sha', label: L('by full commit id', 'theo mã commit đầy đủ') }], default: 'tag' },
    { id: 'base', kind: 'select', label: L('Base image', 'Base image'), options: [{ value: 'tag', label: L('by tag, whatever it is today', 'theo tag, hôm nay là gì thì dùng nấy') }, { value: 'digest', label: L('by digest, updated by hand', 'theo digest, cập nhật bằng tay') }, { value: 'digest-bot', label: L('by digest, a bot proposes updates every week', 'theo digest, mỗi tuần bot đề xuất cập nhật') }], default: 'tag' },
    { id: 'signing', kind: 'select', label: L('Signing', 'Ký'), options: [{ value: 'none', label: L('none', 'không ký') }, { value: 'key', label: L('one key, stored as a repository secret', 'một khoá, lưu trong secret của repository') }, { value: 'keyless', label: L('keyless, with the identity of the workflow', 'keyless, bằng danh tính của workflow') }], default: 'key' },
    { id: 'identity', kind: 'select', label: L('Accepted identity (keyless only)', 'Danh tính được chấp nhận (chỉ với keyless)'), options: [{ value: 'any', label: L('any workflow of the repository', 'mọi workflow của repository') }, { value: 'release', label: L('release.yml, on a version tag', 'release.yml, chạy trên tag phiên bản') }, { value: 'exact', label: L('release.yml, on v2.5.0 exactly', 'release.yml, đúng trên v2.5.0') }], default: 'any' },
    { id: 'admission', kind: 'select', label: L('Where the signature is checked', 'Chữ ký được kiểm tra ở đâu'), options: [{ value: 'ci-only', label: L('in CI, before the deploy', 'trong CI, trước khi triển khai') }, { value: 'tag', label: L('at admission, the pod keeps the tag', 'lúc admission, pod giữ nguyên tag') }, { value: 'digest', label: L('at admission, the digest is written into the pod', 'lúc admission, digest được ghi vào pod') }], default: 'ci-only' },
    { id: 'sbom', kind: 'select', label: L('SBOM', 'SBOM'), options: [{ value: 'none', label: L('none', 'không có') }, { value: 'lockfile', label: L('from the lockfile in the repository', 'từ lockfile trong repository') }, { value: 'attested', label: L('from the finished image, attested to its digest', 'từ image hoàn chỉnh, gắn với digest bằng attestation') }], default: 'none' },
  ],
  simulate(config): Trace {
    const pipeline = read(config);
    const shipped = releases(pipeline).map((image) => ({ image, verdict: admit(pipeline, image) }));
    const live = shipped.filter(({ verdict }) => verdict.admitted).length;
    const [first] = releases(pipeline);
    const afterRestart = first ? restartPulls(pipeline, first, SUBSTITUTE) : SUBSTITUTE;
    const newPod = admit(pipeline, SUBSTITUTE).admitted;
    const substituted = newPod || afterRestart.contents !== 'ours';
    const branch = admit(pipeline, branchBuild(pipeline));
    const bad = badDay(pipeline);
    const poisoned = bad.build.contents === 'poisoned';
    const found = lookup(pipeline.sbom).length;
    const days = patchDays(pipeline);

    const t = traceBuilder({ id: 'security-release-lab', title: L('One quarter of releases', 'Một quý phát hành'), ...supplyStage(['repo', 'foreign', 'ci', 'registry', 'intruder', 'admission', 'node']) });
    t.phase(L('Honest work', 'Công việc bình thường'));
    const refused = shipped.find(({ verdict }) => !verdict.admitted);
    t.hop('registry', 'admission', { status: live === shipped.length ? 'success' : 'error', title: say('{n} of {m} releases are admitted', '{n} trên {m} bản phát hành được cho vào', { n: live, m: shipped.length }), detail: refused ? (pipeline.signing === 'none' ? L('The cluster asks for a signature, and there is none.', 'Cluster đòi chữ ký, mà không có chữ ký nào.') : L('The rule describes one release instead of the way releases are made. The next version is a stranger to it.', 'Luật mô tả một bản phát hành thay vì cách phát hành. Phiên bản kế tiếp trở thành người lạ.')) : L('Both were built by the release workflow.', 'Cả hai đều do workflow phát hành build.'), state: [facts('releases', 'admission', L('Releases', 'Bản phát hành'), shipped.map(({ image, verdict }) => [image.name, verdict.admitted ? L('admitted', 'cho vào') : L('refused', 'từ chối'), !verdict.admitted]))] });
    t.phase(L('Three attacks', 'Ba đòn tấn công'));
    t.hop('intruder', 'registry', { status: 'error', title: L('Tag 2.5.0 is moved to a substitute', 'Tag 2.5.0 bị dời sang một image khác'), detail: L('An ordinary push with a stolen password. Digests do not move, tags do.', 'Một lần push bình thường bằng mật khẩu bị đánh cắp. Digest không dời được, tag thì được.') });
    t.hop('registry', 'node', { status: substituted ? 'error' : 'success', title: say('The restarted container runs {c}', 'Container vừa khởi động lại chạy {c}', { c: CONTENTS_TEXT[afterRestart.contents] }), detail: pipeline.admission === 'digest' ? L('The pod names a digest, so the node pulls the same content as before.', 'Pod ghi digest, nên node kéo về đúng nội dung như trước.') : pipeline.admission === 'tag' ? L('New pods are refused. But no pod was created here: a container restarted inside an old one, the kubelet resolved the tag again, and admission was never asked.', 'Pod mới thì bị từ chối. Nhưng ở đây không có pod nào được tạo: một container khởi động lại trong pod cũ, kubelet phân giải lại tag, và admission không hề được hỏi.') : L('CI verified the image last week. The node pulls tonight.', 'CI đã kiểm tra image tuần trước. Node thì kéo về vào đêm nay.') });
    t.hop('ci', 'registry', { status: branch.admitted ? 'error' : 'success', title: branch.admitted ? L('The image from the branch would be admitted', 'Image từ nhánh sẽ được cho vào') : L('The image from the branch is refused', 'Image từ nhánh bị từ chối'), detail: pipeline.signing === 'key' ? L('Every workflow of the repository can read the secret, and a signature with a key does not say which one used it.', 'Mọi workflow của repository đều đọc được secret, và chữ ký bằng khoá không nói workflow nào đã dùng nó.') : pipeline.admission === 'ci-only' ? L('The check in CI is a step in a workflow. Another workflow, or `kubectl`, simply does not have that step.', 'Bước kiểm tra trong CI chỉ là một bước của một workflow. Workflow khác, hay `kubectl`, đơn giản là không có bước đó.') : branch.admitted ? L('The signature is genuine, and the rule accepts every workflow.', 'Chữ ký là thật, và luật chấp nhận mọi workflow.') : L('The certificate names the workflow, and it is not the one for releases.', 'Chứng chỉ ghi tên workflow, và đó không phải workflow phát hành.') });
    t.hop('foreign', 'ci', { status: poisoned ? 'error' : 'success', title: poisoned ? say('Foreign code enters the build ({n} ways)', 'Mã lạ vào bản build ({n} đường)', { n: bad.via.length }) : L('Moved tags change nothing in the build', 'Tag bị dời không làm bản build thay đổi'), detail: poisoned ? L('The result is signed by the right workflow. No check that follows can see it.', 'Kết quả được đúng workflow ký. Không bước kiểm tra nào phía sau nhìn ra.') : L('Commit ids and digests name content.', 'Mã commit và digest gọi tên nội dung.'), state: [facts('build', 'ci', L('That release', 'Bản phát hành hôm đó'), [[L('action', 'action'), bad.via.includes('action') ? L('hostile', 'độc hại') : L('pinned', 'đã ghim'), bad.via.includes('action')], [L('base image', 'base image'), bad.via.includes('base') ? L('hostile', 'độc hại') : L('pinned', 'đã ghim'), bad.via.includes('base')]])] });
    t.phase(L('Two notices', 'Hai thông báo'));
    t.local('registry', { status: found === AFFECTED ? 'success' : 'error', title: say('Bad library: {n} of {m} images found', 'Thư viện xấu: tìm ra {n} trên {m} image', { n: found, m: AFFECTED }), detail: pipeline.sbom === 'lockfile' ? L('The lockfile lists what the application asked for. The other two received the library with their base image.', 'Lockfile liệt kê những gì ứng dụng yêu cầu. Hai image kia nhận thư viện cùng với base image.') : pipeline.sbom === 'none' ? L('There is no list to search. Somebody starts to pull and scan images, one after the other.', 'Không có danh sách nào để tìm. Có người bắt đầu kéo từng image về để quét.') : L('Each running digest has a list of its own.', 'Mỗi digest đang chạy có một danh sách riêng.') });
    t.hop('foreign', 'ci', { status: days <= PATCH_LIMIT ? 'success' : 'error', title: say('Base image patch runs after {n} days', 'Bản vá của base image chạy sau {n} ngày', { n: days }), detail: pipeline.base === 'digest' ? L('Pinned and forgotten. A digest never changes, and neither do its flaws.', 'Ghim rồi quên. Digest không bao giờ đổi, và các lỗ hổng của nó cũng vậy.') : pipeline.base === 'tag' ? L('The next build picks it up by itself, as it picks up everything else.', 'Lần build kế tiếp tự lấy về, như nó vẫn tự lấy về mọi thứ khác.') : L('A pull request with the new digest, a green build, a review.', 'Một pull request với digest mới, một bản build xanh, một lần review.') });
    const ok = live === shipped.length && !substituted && !branch.admitted && !poisoned && found === AFFECTED && days <= PATCH_LIMIT;
    return t.build({ ok, code: ok ? 'only-ours' : 'gap', summary: ok ? L('Names that cannot move, a signer with an identity, a check at the door and a list of contents.', 'Những cái tên không dời được, một bên ký có danh tính, một bước kiểm tra ở cửa và một danh sách nội dung.') : L('At least one event of this quarter ended badly.', 'Ít nhất một sự kiện trong quý này kết thúc không tốt.') }, { live, substituted, branch: branch.admitted, poisoned, found, days });
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    return [
      { id: 'releases', label: L('Releases 2.5.0 and 2.6.0 both run', 'Bản 2.5.0 và 2.6.0 đều chạy'), passed: f.live === 2 },
      { id: 'substitute', label: L('The substitute behind the moved tag never runs, not even after a restart', 'Image bị tráo sau tag bị dời không bao giờ chạy, kể cả sau khi khởi động lại'), passed: f.substituted === false },
      { id: 'branch', label: L('The image from the unreviewed branch is refused', 'Image từ nhánh chưa review bị từ chối'), passed: f.branch === false },
      { id: 'poisoned', label: L('No hostile code enters a release', 'Không mã độc nào lọt vào bản phát hành'), passed: f.poisoned === false },
      { id: 'library', label: L('Every running image with the bad library is found', 'Tìm ra mọi image đang chạy có thư viện xấu'), passed: f.found === AFFECTED },
      { id: 'patch', label: L('A base image patch runs within 14 days', 'Bản vá của base image chạy trong vòng 14 ngày'), passed: Number(f.days) <= PATCH_LIMIT },
    ];
  },
};
