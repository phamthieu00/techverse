import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { apply, errorBox, hex, plan, renderPlan, summaryLine } from './terraform';
import { AMI_NEW, AMI_OLD, PROVIDER, terminalPanel } from './story';
import { AT_APPLY, AT_REVIEW, DATABASE, MODULE_NEW, MODULE_OLD, prodConfig, production, unseen, type Outside, type Versions } from './pipeline';
import { actionsPanel, pipelineTrace, review, timePasses } from './pipeline-scenarios';

/**
 * Challenge: the reviewed plan said one change in place, the pipeline replaced
 * two resources. The same day is played again with each fix; only applying the
 * reviewed plan file closes every way in at once.
 */

interface Setup extends Versions {
  saved: boolean;
}
const BROKEN: Setup = { moduleExact: false, preventDestroy: false, saved: false };

/** What the apply job works from: the plan file, or a new look at the world. */
function secondPlan(setup: Setup, outside: Outside = AT_APPLY) {
  const { cloud, state } = production();
  return { cloud, plan: plan(prodConfig('t3.large', setup.saved ? AT_REVIEW : outside, setup), state, cloud) };
}

function replay(id: string, setup: Setup, change?: { title: LocalizedText; detail: LocalizedText }): Trace {
  const t = pipelineTrace(`unseen-${id}`, L('The release of 9 December', 'Bản phát hành ngày 9 tháng 12'));
  if (change) {
    t.phase(L('Your fix', 'Cách sửa của bạn'));
    t.local('ci', { duration: 1000, ...change });
  }
  const { reviewed } = review(t);
  timePasses(t);
  t.phase(L('16:00, after the merge', '16:00, sau khi merge'));
  const { cloud, plan: applied } = secondPlan(setup);
  const surprise = unseen(reviewed, applied);
  const command = setup.saved ? 'terraform apply tfplan' : 'terraform apply -auto-approve';
  if (applied.errors.length > 0) {
    t.local('ci', { duration: 2000, status: 'error', title: L('The plan fails', 'Plan thất bại'), detail: L('Nothing is applied, not even the change that was approved.', 'Không có gì được apply, kể cả thay đổi đã được duyệt.'), state: [terminalPanel('ci', command, applied.errors.flatMap(errorBox))] });
    return t.build({ ok: false, code: 'blocked', summary: L('The database is safe, and the approved release did not go out.', 'Database an toàn, còn bản phát hành đã duyệt thì không ra được.') }, { unseen: surprise.length, released: false });
  }
  t.local('ci', { duration: 2000, status: surprise.length > 0 ? 'error' : 'success', title: same(command), detail: L(`"${summaryLine(applied)}"`, `"${summaryLine(applied)}"`), state: [actionsPanel(reviewed, L('What was approved', 'Thứ đã được duyệt'), 'reviewed'), actionsPanel(applied, L('What is applied', 'Thứ được apply'), 'applied')] });
  const result = apply(applied, cloud);
  t.hop('ci', 'aws', { duration: 300_000, status: surprise.length > 0 ? 'error' : 'success', title: surprise.length > 0 ? L(`${surprise.length} changes nobody approved`, `${surprise.length} thay đổi không ai duyệt`) : L('Only the approved change', 'Chỉ có thay đổi đã duyệt'), detail: surprise.length > 0 ? L(surprise.map((one) => `\`${one.address}\`: ${one.action}`).join(', '), surprise.map((one) => `\`${one.address}\`: ${one.action}`).join(', ')) : L('The web server is resized. The database is the one it was this morning.', 'Web server được đổi cỡ. Database vẫn là database của sáng nay.'), state: [terminalPanel('ci', command, result.log)] });
  const ok = surprise.length === 0;
  return t.build({ ok, code: ok ? 'as-reviewed' : 'unseen-change', summary: ok ? L('Applied: what was approved, and nothing else.', 'Đã apply: đúng thứ được duyệt, và không gì khác.') : L(`Approved: 1 change. Applied: ${result.counts.added} created, ${result.counts.changed} changed, ${result.counts.destroyed} destroyed.`, `Đã duyệt: 1 thay đổi. Đã apply: tạo ${result.counts.added}, sửa ${result.counts.changed}, xoá ${result.counts.destroyed}.`) }, { unseen: surprise.length, released: true, destroyed: result.counts.destroyed });
}

// --- Diagnostics ------------------------------------------------------------------------------

const shell = (command: string, lines: string[]) => [`$ ${command}`, ...lines].join('\n');

const PIPELINE_FILE = [
  'on:',
  '  pull_request:            # job "plan"',
  '    - terraform init -input=false',
  '    - terraform plan -input=false -no-color > plan.txt',
  '    - gh pr comment --body-file plan.txt',
  '  push: { branches: [main] }   # job "apply"',
  '    - terraform init -input=false',
  '    - terraform apply -input=false -auto-approve',
];

function initLines(outside: Outside): string[] {
  return ['Initializing modules...', `Downloading registry.example.com/shop/postgres/aws ${outside.module} for database...`, 'Initializing provider plugins...', '- Reusing previous version of hashicorp/aws from the dependency lock file', `- Installing hashicorp/aws ${PROVIDER.split(' ')[1] ?? ''}...`];
}

const imageRow = (id: string, created: string) => `|  ${created}  |  ${id}  |`;

type Fix = 'pin-module' | 'prevent-destroy' | 'lock-state' | 'more-reviewers' | 'saved-plan';
const FIXES: Record<Fix, { setup: Setup; title: LocalizedText; detail: LocalizedText; feedback: LocalizedText }> = {
  'pin-module': {
    setup: { ...BROKEN, moduleExact: true },
    title: same(`version = "${MODULE_OLD}"`),
    detail: L('Every `init` now downloads the same module.', 'Từ nay mọi lần `init` đều tải cùng một module.'),
    feedback: L('The database is safe, and the web server is still replaced: the newest image is looked up at every plan as well. Exact module versions are right, and you should keep this change. But it closes one door. A second plan will always find the next thing that moved: an image, a console change, another merge.', 'Database an toàn, còn web server vẫn bị thay thế: image mới nhất cũng được tra lại ở mỗi lần plan. Ghim chính xác phiên bản module là đúng, và nên giữ thay đổi này. Nhưng nó chỉ đóng một cánh cửa. Plan lần hai lúc nào cũng tìm ra thứ tiếp theo vừa dịch chuyển: một image, một thay đổi trên console, một lần merge khác.'),
  },
  'prevent-destroy': {
    setup: { ...BROKEN, preventDestroy: true },
    title: same('prevent_destroy = true'),
    detail: L(`Inside the module, on \`${DATABASE}\`, as a new release.`, `Đặt bên trong module, trên \`${DATABASE}\`, bằng một bản phát hành mới.`),
    feedback: L('A good safety net for a database, and it held. But now the approved release fails with an error about something that was not in it, and a surprise in any other resource would still go through. The reviewer still approves one plan while another one runs.', 'Một tấm lưới an toàn tốt cho database, và nó đã giữ được. Nhưng giờ bản phát hành đã duyệt lại hỏng vì một thứ không hề có trong đó, và bất ngờ ở mọi resource khác vẫn lọt qua. Người review vẫn duyệt một plan trong khi plan khác được chạy.'),
  },
  'lock-state': {
    setup: BROKEN,
    title: same('use_lockfile = true'),
    detail: L('Only one run at a time may write the state.', 'Mỗi lúc chỉ một lượt chạy được ghi state.'),
    feedback: L('There was only one run at 16:00. A lock keeps two runs from writing over each other. It says nothing about what a single run has decided to do.', 'Lúc 16:00 chỉ có một lượt chạy. Khoá ngăn hai lượt ghi đè lên nhau. Nó không nói gì về điều mà một lượt chạy đơn lẻ quyết định làm.'),
  },
  'more-reviewers': {
    setup: BROKEN,
    title: L('Two approvals are required', 'Bắt buộc hai lượt duyệt'),
    detail: L('A second pair of eyes reads the plan in the pull request.', 'Thêm một cặp mắt đọc plan trong pull request.'),
    feedback: L('Now two people have read a correct plan of 10:00. The one of 16:00 still has no reader.', 'Giờ có hai người đọc plan chính xác của lúc 10:00. Plan của lúc 16:00 vẫn không ai đọc.'),
  },
  'saved-plan': {
    setup: { ...BROKEN, saved: true },
    title: L('plan -out=tfplan, keep the file, apply tfplan', 'plan -out=tfplan, giữ file, apply tfplan'),
    detail: L('The apply job downloads the plan file of the approved commit and has no `-auto-approve` any more.', 'Job apply tải file plan của commit đã duyệt và không còn `-auto-approve` nữa.'),
    feedback: L('Fixed. The approval now belongs to the thing that runs. If the state has moved in the meantime, Terraform refuses the file and the pull request needs a new plan and a new reader.', 'Đã sửa xong. Lượt duyệt giờ gắn với chính thứ được chạy. Nếu trong lúc đó state đã dịch chuyển, Terraform từ chối file, và pull request cần plan mới cùng người đọc mới.'),
  },
};

export const unseenChange: ChallengeDefinition = {
  brief: L(
    'On 9 December a pull request made the web server one size bigger. The plan in the comment said "0 to add, 1 to change, 0 to destroy", and it was approved at 10:00. After the merge at 16:00 the pipeline ran for a few minutes and turned green. Then the shop reported that it had no orders. The data came back from a snapshot, minus twenty minutes. Nobody had touched the AWS console, and the commit contains one changed line.',
    'Ngày 9 tháng 12, một pull request nâng web server lên một cỡ. Plan trong bình luận ghi "0 to add, 1 to change, 0 to destroy" và được duyệt lúc 10:00. Sau khi merge lúc 16:00, pipeline chạy vài phút rồi xanh. Sau đó cửa hàng báo là không còn đơn hàng nào. Dữ liệu được khôi phục từ snapshot, thiếu mất hai mươi phút. Không ai đụng tới console AWS, và commit chỉ có một dòng thay đổi.',
  ),
  objective: L('Play the same day again: the approved change goes out, and nothing is applied that was not in the approved plan.', 'Diễn lại đúng ngày hôm đó: thay đổi đã duyệt ra được, và không có gì được apply mà nằm ngoài plan đã duyệt.'),
  symptom: () => replay('symptom', BROKEN),
  diagnostics: [
    { id: 'comment', label: L('The plan in the pull request', 'Plan trong pull request'), command: 'gh pr view 118 --comments', run: () => { const { cloud, state } = production(); return shell('gh pr view 118 --comments', renderPlan(plan(prodConfig('t3.large', AT_REVIEW), state, cloud))); } },
    { id: 'job', label: L('The log of the apply job', 'Log của job apply'), command: 'gh run view --job apply --log', run: () => { const { cloud, plan: applied } = secondPlan(BROKEN); return shell('gh run view --job apply --log', [...initLines(AT_APPLY), '', ...renderPlan(applied), '', ...apply(applied, cloud).log]); } },
    { id: 'init', label: L('The first lines of the plan job', 'Những dòng đầu của job plan'), command: 'gh run view --job plan --log | head -5', run: () => shell('gh run view --job plan --log | head -5', initLines(AT_REVIEW)) },
    { id: 'pipeline', label: L('The pipeline, in short', 'Pipeline, dạng rút gọn'), command: 'cat docs/pipeline.md', run: () => shell('cat docs/pipeline.md', PIPELINE_FILE) },
    { id: 'images', label: L('Images the data source can find', 'Các image mà data source tìm được'), command: "aws ec2 describe-images --owners self --query 'sort_by(Images,&CreationDate)[-2:].[CreationDate,ImageId]' --output table", run: () => shell("aws ec2 describe-images --owners self --query 'sort_by(Images,&CreationDate)[-2:].[CreationDate,ImageId]' --output table", [imageRow(AMI_OLD, '2026-11-18T08:02:11.000Z'), imageRow(AMI_NEW, '2026-12-09T14:05:40.000Z')]) },
    { id: 'lockfile', label: L('Changes to the dependency lock file', 'Thay đổi của file khoá phụ thuộc'), command: 'git log --oneline -2 -- .terraform.lock.hcl && grep -c "^provider" .terraform.lock.hcl', run: () => shell('git log --oneline -2 -- .terraform.lock.hcl && grep -c "^provider" .terraform.lock.hcl', [`${hex('lock-commit', 7)} Update the AWS provider to 5.100.0`, `${hex('lock-commit-1', 7)} Add the lock file`, '1']) },
  ],
  fixes: [
    { id: 'pin-module', label: L(`Pin the module to exactly ${MODULE_OLD} instead of ~> 2.4`, `Ghim module đúng ${MODULE_OLD} thay vì ~> 2.4`) },
    { id: 'more-reviewers', label: L('Require two approvals for changes to envs/prod', 'Bắt buộc hai lượt duyệt cho thay đổi trong envs/prod') },
    { id: 'prevent-destroy', label: L('Set prevent_destroy on the database', 'Đặt prevent_destroy cho database') },
    { id: 'saved-plan', label: L('Save the plan in the pull request and apply exactly that file', 'Lưu plan trong pull request và apply đúng file đó') },
    { id: 'lock-state', label: L('Turn on state locking in the backend', 'Bật khoá state trong backend') },
  ],
  attempt(fixId) {
    if (!(fixId in FIXES)) return { solved: false, trace: replay('none', BROKEN), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { setup, title, detail, feedback } = FIXES[fixId as Fix];
    const trace = replay(fixId, setup, { title, detail });
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Compare the summary line in the pull request with the one in the job log. How many plans were made that day?', 'Hãy so dòng tổng kết trong pull request với dòng trong log của job. Ngày hôm đó có bao nhiêu plan được tạo?'),
    L('The code is the same in both. So look at what each run downloads or looks up by itself. There is more than one such thing.', 'Mã giống nhau ở cả hai. Vậy hãy nhìn những thứ mỗi lượt chạy tự tải về hay tự tra cứu. Có nhiều hơn một thứ như thế.'),
    L('You could freeze each moving part on its own. What if the second plan were never made?', 'Bạn có thể đóng băng từng phần đang dịch chuyển. Vậy nếu plan thứ hai không bao giờ được tạo thì sao?'),
  ],
  solution: L(
    `The pull request showed a plan as **text**. The apply job then ran \`terraform apply -auto-approve\`, which makes a new plan and accepts it. In the six hours between, module ${MODULE_NEW} was published inside the range \`~> 2.4\`, and a new image became the most recent one. Neither is recorded in \`.terraform.lock.hcl\`, which covers providers only. Turning on \`storage_encrypted\` and a new \`ami\` both force replacement. The lasting fix is to approve and run **the same object**: \`terraform plan -out=tfplan\`, keep the file as a protected artifact (it contains secrets in clear text), and \`terraform apply tfplan\`. A plan whose state has moved on is refused as stale. After that, pin module versions exactly, look up images in a pull request of their own, and protect databases with \`prevent_destroy\` and a policy check, because a reviewer can still overlook a line.`,
    `Pull request chỉ cho xem plan dưới dạng **văn bản**. Sau đó job apply chạy \`terraform apply -auto-approve\`, lệnh này tạo một plan mới rồi chấp nhận luôn. Trong sáu giờ ở giữa, module ${MODULE_NEW} được phát hành, vẫn nằm trong khoảng \`~> 2.4\`, và một image mới trở thành bản gần nhất. Cả hai đều không được ghi trong \`.terraform.lock.hcl\`, vì file này chỉ quản provider. Bật \`storage_encrypted\` và \`ami\` mới đều buộc phải thay thế. Cách sửa lâu dài là duyệt và chạy **cùng một vật**: \`terraform plan -out=tfplan\`, giữ file làm artifact có bảo vệ (nó chứa secret dạng rõ), rồi \`terraform apply tfplan\`. Plan nào có state đã dịch chuyển sẽ bị từ chối vì cũ. Sau đó hãy ghim chính xác phiên bản module, cập nhật image bằng pull request riêng, và bảo vệ database bằng \`prevent_destroy\` cùng một bước kiểm tra policy, vì người review vẫn có thể bỏ sót một dòng.`,
  ),
};
