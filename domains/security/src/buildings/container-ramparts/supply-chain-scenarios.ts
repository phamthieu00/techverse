import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { RELEASE_SUBJECT } from './signatures';
import { admit, AFFECTED, badDay, CONTENTS_TEXT, LIBRARY, lookup, NEXT_SUBJECT, releases, RUNNING, supplyStage, type Pipeline } from './supply-chain';

/** A release with all its papers, a poisoned release with the same papers, and the day a library turns bad. */

const CAREFUL: Pipeline = { actions: 'sha', base: 'digest-bot', signing: 'keyless', identity: 'release', admission: 'digest', sbom: 'attested' };

const workflowOf = (subject: string): string => subject.replace(/^.*\/workflows\//, '');

export function releaseWithPapers(): Trace {
  const [release] = releases(CAREFUL);
  if (!release) throw new Error('no release');
  const verdict = admit(CAREFUL, release);
  const t = traceBuilder({ id: 'security-supply-papers', title: L('A release and its papers', 'Một bản phát hành và giấy tờ của nó'), ...supplyStage(['repo', 'foreign', 'ci', 'registry', 'admission', 'node']) });
  t.phase(L('Build from things that cannot change', 'Build từ những thứ không thể đổi'));
  t.hop('repo', 'ci', { title: L('Tag v2.5.0 starts the release workflow', 'Tag v2.5.0 khởi động workflow phát hành'), detail: L('A protected tag, on a reviewed commit. The lockfile names the exact version and hash of every library.', 'Một tag được bảo vệ, trên một commit đã review. Lockfile ghi đúng phiên bản và hash của từng thư viện.') });
  t.hop('foreign', 'ci', { title: L('Actions by commit, base image by digest', 'Action theo commit, base image theo digest'), detail: L('Everything the job loads from others is named by its **content**, not by a label that its owner can move.', 'Mọi thứ job tải từ người khác đều được gọi tên theo **nội dung**, không theo một cái nhãn mà chủ của nó dời được.'), state: [screen('pins', 'ci', L('Pinned', 'Đã ghim'), ['uses: actions/checkout@<40 hex characters>  # v6', 'FROM node:24-slim@sha256:5d0c…'])] });
  t.hop('ci', 'registry', { title: same(`push → ${release.digest}`), detail: L('The digest is the hash of the manifest, which holds the hashes of all layers. Change one byte anywhere and the digest is another one.', 'Digest là hash của manifest, trong đó có hash của mọi layer. Đổi một byte ở bất cứ đâu là digest đã khác.') });
  t.phase(L('Three statements about that digest', 'Ba lời khẳng định về digest đó'));
  t.hop('ci', 'registry', { title: L('Signature: who vouches', 'Chữ ký: ai bảo đảm'), detail: say('Keyless: the certificate names `{w}`.', 'Keyless: chứng chỉ ghi tên `{w}`.', { w: workflowOf(RELEASE_SUBJECT) }) });
  t.hop('ci', 'registry', { title: L('Provenance: how it was made', 'Provenance: nó được làm ra thế nào'), detail: L('Repository, commit, workflow and builder, signed by the build platform. It answers "which source is this?" long after the job log is gone.', 'Repository, commit, workflow và builder, được nền tảng build ký. Nó trả lời "đây là mã nguồn nào?" rất lâu sau khi log của job đã mất.') });
  t.hop('ci', 'registry', { title: L('SBOM: what is inside', 'SBOM: bên trong có gì'), detail: L('A list of all packages in the finished image, those of the base image included. It is stored next to the image and names its digest.', 'Danh sách mọi gói trong image hoàn chỉnh, kể cả các gói của base image. Nó nằm cạnh image và ghi digest của image.'), state: [facts('papers', 'registry', L('Attached to the digest', 'Gắn với digest'), [[L('signature', 'chữ ký'), workflowOf(RELEASE_SUBJECT)], ['provenance', 'slsaprovenance1'], ['SBOM', 'spdxjson']])] });
  t.phase(L('Check at the door', 'Kiểm tra ngay ở cửa'));
  t.hop('registry', 'admission', { status: verdict.admitted ? 'success' : 'error', title: L('Signer and workflow match', 'Bên ký và workflow khớp'), detail: L('The policy names one workflow and version tags. A missing paper counts as a refusal, because whoever controls the registry can delete papers.', 'Chính sách nêu đúng một workflow và các tag phiên bản. Thiếu giấy tờ thì từ chối, vì ai kiểm soát registry đều xoá được giấy tờ.') });
  t.hop('admission', 'node', { status: 'success', title: same(`image: storefront@${release.digest}`), detail: L('The policy writes the verified digest into the pod. From now on the tag may go wherever it likes.', 'Chính sách ghi digest đã kiểm tra vào pod. Từ giờ tag muốn đi đâu thì đi.') });
  return t.build({ ok: verdict.admitted, code: 'verified', summary: L('Content is named by digests, statements about it are signed, and the cluster checks who signed before anything runs.', 'Nội dung được gọi tên bằng digest, các lời khẳng định về nó được ký, và cluster kiểm tra ai đã ký trước khi bất cứ thứ gì chạy.') }, { admitted: verdict.admitted });
}

export function poisonedAction(): Trace {
  const careless: Pipeline = { ...CAREFUL, actions: 'tag' };
  const bad = badDay(careless);
  const verdict = admit(careless, bad.build);
  const pinned = badDay(CAREFUL);
  const t = traceBuilder({ id: 'security-supply-poisoned', title: L('Correctly signed, and poisoned', 'Ký đúng, và bị đầu độc'), ...supplyStage(['repo', 'foreign', 'ci', 'registry', 'admission', 'node']) });
  t.phase(L('Somebody moves a tag', 'Ai đó dời một tag'));
  t.local('foreign', { status: 'error', title: L('list-files v4 now points at another commit', 'list-files v4 giờ trỏ tới một commit khác'), detail: L('The account of the maintainer was taken over. A Git tag is a pointer, and its owner can move it, including tags of old versions.', 'Tài khoản của người bảo trì bị chiếm. Tag Git là một con trỏ, và chủ của nó dời được, kể cả tag của các phiên bản cũ.') });
  t.hop('repo', 'ci', { title: L('An ordinary release starts', 'Một lần phát hành bình thường bắt đầu'), detail: L('Nothing changed in your repository. No diff, no review, no warning.', 'Không gì thay đổi trong repository của bạn. Không diff, không review, không cảnh báo.') });
  t.hop('foreign', 'ci', { status: 'error', title: same('uses: helper-org/list-files@v4'), detail: L('Foreign code runs inside the job. It reads what the job can read: tokens, environment variables, the workspace.', 'Mã lạ chạy ngay trong job. Nó đọc những gì job đọc được: token, biến môi trường, thư mục làm việc.') });
  t.phase(L('Every later check says yes', 'Mọi bước kiểm tra sau đó đều gật đầu'));
  t.hop('ci', 'registry', { title: same(`push → ${bad.build.digest}`), detail: L('One extra file has slipped into the build. The signature is made afterwards, over exactly this content.', 'Một tệp thừa đã lẻn vào bản build. Chữ ký được tạo sau đó, trên đúng nội dung này.') });
  t.hop('registry', 'admission', { status: verdict.admitted ? 'error' : 'success', title: verdict.admitted ? L('Allowed: the signer is correct', 'Cho phép: bên ký đúng') : L('Refused', 'Từ chối'), detail: L('And that is true. The release workflow did build and sign it. The provenance is honest as well: right repository, right commit.', 'Và điều đó đúng thật. Chính workflow phát hành đã build và ký. Provenance cũng trung thực: đúng repository, đúng commit.'), state: [facts('verdict', 'admission', L('What the policy knows', 'Điều chính sách biết'), [[L('signer', 'bên ký'), workflowOf(NEXT_SUBJECT)], [L('admitted', 'cho vào'), verdict.admitted ? L('yes', 'có') : L('no', 'không')], [L('contents', 'nội dung'), CONTENTS_TEXT[bad.build.contents], true]])] });
  t.hop('admission', 'node', { status: 'error', title: L('It runs in production', 'Nó chạy trên production'), detail: L('A signature proves who made something. It says nothing about what the maker had in the kitchen.', 'Chữ ký chứng minh ai làm ra món đồ. Nó không nói gì về những thứ người làm có trong bếp.') });
  t.phase(L('The same day, with a pinned commit', 'Vẫn ngày đó, với commit được ghim'));
  t.hop('foreign', 'ci', { status: pinned.via.length === 0 ? 'success' : 'error', title: same('uses: helper-org/list-files@<40 hex characters>  # v4.1.2'), detail: L('A commit id is a hash of its content. The tag moved, and this workflow did not notice, because it never asked the tag.', 'Mã commit là hash của nội dung. Tag đã bị dời, còn workflow này không hề hấn gì, vì nó không bao giờ hỏi tag.'), state: [facts('pinned', 'ci', L('What was built', 'Đã build ra gì'), [['@v4', CONTENTS_TEXT[bad.build.contents], true], ['@<commit>', CONTENTS_TEXT[pinned.build.contents]]])] });
  return t.build({ ok: !(verdict.admitted && bad.build.contents === 'poisoned'), code: 'signed-poison', summary: L('Checks at the end trust the build. So the build deserves the same care: pin what it loads, and give each job only the rights it needs.', 'Các bước kiểm tra ở cuối tin vào quá trình build. Vì vậy quá trình build cũng đáng được chăm chút như thế: ghim những gì nó tải về, và chỉ cấp cho mỗi job đúng quyền nó cần.') }, { admitted: verdict.admitted, contents: bad.build.contents, pinned: pinned.build.contents });
}

export function libraryDay(): Trace {
  const byLockfile = lookup('lockfile');
  const byImage = lookup('attested');
  const t = traceBuilder({ id: 'security-supply-library', title: L('Which of our images contain it?', 'Image nào của ta có chứa nó?'), ...supplyStage(['repo', 'foreign', 'ci', 'registry', 'node']) });
  t.phase(L('Tuesday, 16:40', 'Thứ Ba, 16:40'));
  t.local('foreign', { status: 'error', title: say('A flaw in {l}, already exploited', 'Lỗ hổng trong {l}, đã bị khai thác', { l: LIBRARY }), detail: L('Nobody remembers using it. The first question is not "how do we patch?" but "where is it running?".', 'Không ai nhớ là có dùng nó. Câu hỏi đầu tiên không phải "vá thế nào?" mà là "nó đang chạy ở đâu?".') });
  t.phase(L('Search the lockfiles', 'Tìm trong các lockfile'));
  t.hop('repo', 'ci', { status: byLockfile.length === AFFECTED ? 'success' : 'error', title: say('{n} hit', '{n} kết quả', { n: byLockfile.length }), detail: L('The lockfiles on the main branch know the packages of the application. They do not know the base image, nor whether main is what runs.', 'Lockfile trên nhánh chính biết các gói của ứng dụng. Chúng không biết base image, cũng không biết thứ đang chạy có phải là main hay không.'), state: [facts('lockfile', 'repo', L('Found', 'Tìm thấy'), RUNNING.map((item) => [item.image, byLockfile.includes(item.image) ? L('found', 'có') : L('nothing', 'không thấy'), !byLockfile.includes(item.image) && byImage.includes(item.image)]))] });
  t.phase(L('Search the SBOMs of what runs', 'Tìm trong SBOM của những gì đang chạy'));
  t.hop('node', 'registry', { title: say('{n} running digests', '{n} digest đang chạy', { n: RUNNING.length }), detail: L('Start from the cluster: list the image digests of all pods. Then fetch the SBOM that is attached to each digest and verify its signature.', 'Bắt đầu từ cluster: liệt kê digest image của mọi pod. Rồi lấy SBOM gắn với từng digest và kiểm tra chữ ký của nó.') });
  t.local('registry', { status: byImage.length === AFFECTED ? 'success' : 'error', title: say('{n} images contain it', '{n} image có chứa nó', { n: byImage.length }), detail: L('Two of them received it through the base image. This answer takes minutes, even for images nobody has built for a year.', 'Hai trong số đó nhận nó qua base image. Câu trả lời này chỉ mất vài phút, kể cả với image đã một năm không ai build.'), state: [facts('sboms', 'registry', L('Found', 'Tìm thấy'), RUNNING.map((item) => [item.image, item.app.includes(LIBRARY) ? L('in the application', 'trong ứng dụng') : item.os.includes(LIBRARY) ? L('in the base image', 'trong base image') : L('not present', 'không có'), item.os.includes(LIBRARY)]))] });
  t.phase(L('Say what it means', 'Nói rõ điều đó nghĩa là gì'));
  t.hop('ci', 'registry', { title: L('A VEX statement for label-printer', 'Một tuyên bố VEX cho label-printer'), detail: L('"Not affected: the vulnerable code is never called, because this service only prints." A **VEX** document records that judgement in a form scanners read, with an author and a reason.', '"Không bị ảnh hưởng: đoạn mã có lỗ hổng không bao giờ được gọi, vì dịch vụ này chỉ in." Tài liệu **VEX** ghi lại nhận định đó ở dạng máy quét đọc được, kèm tác giả và lý do.') });
  t.hop('ci', 'registry', { status: 'success', title: L('The other two are rebuilt and released', 'Hai image còn lại được build lại và phát hành'), detail: L('A new base digest, a new build, new papers. The old SBOM stays with the old digest and remains true.', 'Digest base mới, bản build mới, giấy tờ mới. SBOM cũ ở lại với digest cũ và vẫn đúng.') });
  return t.build({ ok: byImage.length === AFFECTED, code: 'found', summary: say('The lockfiles found {a} of {b}. An SBOM pays off on one afternoon a year, if it describes the image that runs and not the source that might.', 'Lockfile tìm ra {a} trên {b}. SBOM trả lại công sức trong đúng một buổi chiều mỗi năm, nếu nó mô tả image đang chạy chứ không phải mã nguồn có thể đang chạy.', { a: byLockfile.length, b: AFFECTED }) }, { byLockfile: byLockfile.length, byImage: byImage.length });
}
