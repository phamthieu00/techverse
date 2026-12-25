import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { apply, errorBox, plan, renderPlan, summaryLine, type Plan } from './terraform';
import { AMI_NEW, AMI_OLD, terminalPanel } from './story';
import { AT_APPLY, AT_REVIEW, isStale, MODULE_NEW, MODULE_OLD, prodConfig, production, STALE_ERROR, unseen } from './pipeline';

/**
 * One pull request that makes the web server bigger, applied in three ways:
 * from the reviewed plan file, from a plan nobody read, and from a plan file
 * that another run has overtaken. All plans come out of `terraform.ts`.
 */

export const PIPELINE_NODES: TraceNode[] = [
  { id: 'reviewer', kind: 'user', label: L('Reviewer', 'Người review'), caption: L('reads the plan', 'đọc plan'), position: { x: 0, y: 0 } },
  { id: 'ci', kind: 'stage', label: L('Pipeline', 'Pipeline'), caption: 'envs/prod', position: { x: 240, y: 0 } },
  { id: 'registry', kind: 'storage', label: L('Module registry, image list', 'Registry của module, danh sách image'), caption: L('newest version wins', 'lấy bản mới nhất'), position: { x: 480, y: -140 } },
  { id: 'backend', kind: 'storage', label: L('State in S3', 'State trên S3'), caption: 'use_lockfile = true', position: { x: 480, y: 0 } },
  { id: 'aws', kind: 'service', label: L('Production', 'Production'), caption: 'AWS', position: { x: 480, y: 140 } },
];
export const PIPELINE_LINKS: TraceLink[] = [
  { id: 'reviewer-ci', a: 'reviewer', b: 'ci', label: L('pull request', 'pull request') },
  { id: 'ci-registry', a: 'ci', b: 'registry', label: 'init, data' },
  { id: 'ci-backend', a: 'ci', b: 'backend', label: 'HTTPS' },
  { id: 'ci-aws', a: 'ci', b: 'aws', label: 'HTTPS' },
];

export function pipelineTrace(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id: `terraform-pipeline-${id}`, title, nodes: PIPELINE_NODES, links: PIPELINE_LINKS, lanes: ['reviewer', 'ci', 'registry', 'backend', 'aws'] });
}

/** One row per planned action: what a reviewer takes away from a plan. */
export function actionsPanel(p: Plan, title: LocalizedText, id: string): StatePanel {
  const rows = p.changes.filter((change) => change.action !== 'noop').map((change) => [change.address, change.action === 'replace' ? L('destroy, then create', 'xoá rồi tạo lại') : change.action === 'update' ? L('update in place', 'sửa tại chỗ') : change.action, change.diffs.filter((diff) => diff.after !== '(known after apply)').map((diff) => diff.key).join(', ')]);
  return { id, nodeId: 'ci', title, columns: [L('resource', 'resource'), L('action', 'hành động'), L('because of', 'vì')], rows };
}

/** The part all three stories share: the plan in the pull request. */
export function review(t: TraceBuilder): { world: ReturnType<typeof production>; reviewed: Plan } {
  const world = production();
  const reviewed = plan(prodConfig('t3.large', AT_REVIEW), world.state, world.cloud);
  t.phase(L('10:00, the pull request', '10:00, pull request'));
  t.hop('ci', 'registry', { duration: 900, title: same('terraform init, data "aws_ami"'), detail: L(`The module is asked for with \`version = "~> 2.4"\` and the image with \`most_recent = true\`. Today that means ${MODULE_OLD} and \`${AMI_OLD}\`.`, `Module được yêu cầu với \`version = "~> 2.4"\`, còn image với \`most_recent = true\`. Hôm nay điều đó nghĩa là ${MODULE_OLD} và \`${AMI_OLD}\`.`) });
  t.hop('ci', 'backend', { duration: 400, title: L(`Read state, serial ${world.state.serial}`, `Đọc state, serial ${world.state.serial}`), detail: L('The plan will remember this serial.', 'Plan sẽ ghi nhớ serial này.') });
  t.local('ci', { duration: 2000, title: same('terraform plan -out=tfplan'), detail: L('The output goes into the pull request as a comment. The file `tfplan` holds the configuration, the variables and every action.', 'Kết quả được đăng thành một bình luận trong pull request. File `tfplan` giữ cấu hình, các biến và từng hành động.'), state: [terminalPanel('ci', 'terraform plan -out=tfplan', renderPlan(reviewed))] });
  t.hop('ci', 'reviewer', { duration: 3000, status: 'success', title: L('Approved', 'Đã duyệt'), detail: L(`"${summaryLine(reviewed)}" A bigger web server, nothing else.`, `"${summaryLine(reviewed)}" Một web server to hơn, không có gì khác.`) });
  return { world, reviewed };
}

/** Between review and apply the outside world moves on. */
export function timePasses(t: TraceBuilder): void {
  t.phase(L('11:20 to 14:05', '11:20 tới 14:05'));
  t.local('registry', { duration: 5000, title: L(`Module ${MODULE_NEW} and a new image are published`, `Module ${MODULE_NEW} và một image mới được phát hành`), detail: L(`${MODULE_NEW} turns on storage encryption for the database. The new image is \`${AMI_NEW}\`. Neither appears in any commit of this repository.`, `${MODULE_NEW} bật mã hoá lưu trữ cho database. Image mới là \`${AMI_NEW}\`. Cả hai không xuất hiện trong commit nào của kho mã này.`) });
}

export function savedPlan(): Trace {
  const t = pipelineTrace('saved', L('Apply the plan that was reviewed', 'Apply đúng plan đã review'));
  const { world, reviewed } = review(t);
  timePasses(t);
  t.phase(L('16:00, after the merge', '16:00, sau khi merge'));
  t.hop('ci', 'backend', { duration: 400, status: 'success', title: L(`Lock, and compare serials: ${reviewed.prior.serial} and ${world.state.serial}`, `Khoá, rồi so serial: ${reviewed.prior.serial} và ${world.state.serial}`), detail: L('Nobody has written this state since the plan was made, so the file is still valid.', 'Không ai ghi state này kể từ lúc tạo plan, nên file vẫn còn hiệu lực.') });
  const result = apply(reviewed, world.cloud);
  t.hop('ci', 'aws', { duration: 64_000, status: 'success', title: same('terraform apply tfplan'), detail: L('No question, no new plan. The newer module is not looked up: the plan file carries the configuration it was made from.', 'Không hỏi lại, không có plan mới. Bản module mới hơn không được tra tới: file plan mang theo chính cấu hình đã tạo ra nó.'), state: [terminalPanel('ci', 'terraform apply tfplan', result.log)] });
  t.hop('ci', 'backend', { duration: 400, status: 'success', title: L(`Write state, serial ${result.state.serial}, and unlock`, `Ghi state, serial ${result.state.serial}, rồi mở khoá`), detail: L(`The next pull request will plan with ${MODULE_NEW}. Its reviewer sees the replacement of the database, and can say no.`, `Pull request kế tiếp sẽ plan với ${MODULE_NEW}. Người review nó sẽ thấy việc thay thế database, và có thể từ chối.`) });
  return t.build({ ok: true, code: 'as-reviewed', summary: L('What was applied is exactly what was read. News from outside waits for the next review.', 'Thứ được apply đúng bằng thứ đã được đọc. Tin mới từ bên ngoài phải chờ lượt review sau.') }, { unseen: 0, destroyed: result.counts.destroyed });
}

export function freshPlan(): Trace {
  const t = pipelineTrace('fresh', L('Apply whatever the plan says now', 'Apply bất cứ thứ gì plan nói lúc này'));
  const { world, reviewed } = review(t);
  timePasses(t);
  const second = plan(prodConfig('t3.large', AT_APPLY), world.state, world.cloud);
  const surprise = unseen(reviewed, second);
  t.phase(L('16:00, after the merge', '16:00, sau khi merge'));
  t.hop('ci', 'registry', { duration: 900, title: L(`init again: now it is ${MODULE_NEW}`, `init lại: giờ là ${MODULE_NEW}`), detail: L('A clean runner has no `.terraform` directory, so it asks for the newest version in the range once more. The dependency lock file does not help: it records providers, not modules.', 'Một runner sạch không có thư mục `.terraform`, nên nó lại hỏi bản mới nhất trong khoảng cho phép. File khoá phụ thuộc không giúp được: nó ghi provider, không ghi module.') });
  t.local('ci', { duration: 2000, status: 'error', title: same('terraform apply -auto-approve'), detail: L(`This makes a new plan and answers yes to it. "${summaryLine(second)}" was printed in a job log at 16:01, and nobody was reading.`, `Lệnh này tạo một plan mới rồi tự trả lời yes. "${summaryLine(second)}" được in vào log của job lúc 16:01, và không ai đọc.`), state: [actionsPanel(reviewed, L('What the reviewer read', 'Người review đã đọc'), 'reviewed'), actionsPanel(second, L('What runs now', 'Thứ đang chạy bây giờ'), 'second')] });
  const result = apply(second, world.cloud);
  t.hop('ci', 'aws', { duration: 555_000, status: 'error', title: L('The orders database is replaced', 'Database đơn hàng bị thay thế'), detail: L('Destroyed, then created again: same name, same endpoint, and empty.', 'Bị xoá rồi được tạo lại: cùng tên, cùng endpoint, và trống rỗng.'), state: [terminalPanel('ci', 'terraform apply -auto-approve', result.log)] });
  return t.build({ ok: false, code: 'unseen-change', summary: L(`${surprise.length} changes that nobody had read were applied, and one of them destroyed the database. Every step was green.`, `${surprise.length} thay đổi chưa ai đọc đã được apply, và một trong số đó xoá database. Bước nào cũng xanh.`) }, { unseen: surprise.length, destroyed: result.counts.destroyed });
}

export function stalePlan(): Trace {
  const t = pipelineTrace('stale', L('A plan that was overtaken', 'Một plan bị vượt mặt'));
  const { world, reviewed } = review(t);
  t.phase(L('13:00, another pull request', '13:00, một pull request khác'));
  const partners = { address: 'aws_wafv2_ip_set.partners', attrs: { name: 'partners', scope: 'REGIONAL' } };
  const merged = prodConfig('t3.medium', AT_REVIEW).resources;
  const other = apply(plan({ resources: [...merged, partners] }, world.state, world.cloud), world.cloud);
  t.hop('ci', 'backend', { duration: 1500, title: L(`Another run writes serial ${other.state.serial}`, `Một lượt chạy khác ghi serial ${other.state.serial}`), detail: L('A colleague adds an IP set to the firewall. It has nothing to do with our server, but it is the same state.', 'Một đồng nghiệp thêm một IP set vào firewall. Nó không liên quan tới server của ta, nhưng dùng chung state.') });
  t.phase(L('16:00, after the merge', '16:00, sau khi merge'));
  const stale = isStale(reviewed, other.state);
  t.hop('ci', 'backend', { duration: 400, status: 'error', title: L(`Our plan was made for serial ${reviewed.prior.serial}, the state is at ${other.state.serial}`, `Plan của ta làm cho serial ${reviewed.prior.serial}, còn state đang ở ${other.state.serial}`), detail: L('Terraform refuses before it touches anything. A plan is only valid for the state it was computed from.', 'Terraform từ chối trước khi đụng vào bất cứ thứ gì. Một plan chỉ có hiệu lực với state mà nó được tính ra.'), state: [terminalPanel('ci', 'terraform apply tfplan', stale ? errorBox(STALE_ERROR) : [])] });
  const again = plan({ resources: [...prodConfig('t3.large', AT_REVIEW).resources, partners] }, other.state, world.cloud);
  t.local('ci', { duration: 2000, title: L('A new plan, from the merged code', 'Một plan mới, từ mã đã merge'), detail: L(`"${summaryLine(again)}" The same change as before, on top of the other one.`, `"${summaryLine(again)}" Vẫn thay đổi cũ, đặt lên trên thay đổi kia.`), state: [terminalPanel('ci', 'terraform plan -out=tfplan', renderPlan(again))] });
  t.hop('ci', 'reviewer', { duration: 60_000, title: L('Read and approved again', 'Đọc và duyệt lại'), detail: L('Annoying, and right: the reviewer now approves what will happen, not what would have happened at 10:00.', 'Phiền, nhưng đúng: giờ người review duyệt điều sắp xảy ra, không phải điều đáng lẽ xảy ra lúc 10:00.') });
  const result = apply(again, world.cloud);
  t.hop('ci', 'aws', { duration: 64_000, status: 'success', title: same('terraform apply tfplan'), detail: L('Smaller states make this rarer. If the firewall had a state of its own, the two pull requests would never have met.', 'State nhỏ hơn thì chuyện này hiếm hơn. Nếu firewall có state riêng, hai pull request đã không bao giờ đụng nhau.'), state: [terminalPanel('ci', 'terraform apply tfplan', result.log)] });
  return t.build({ ok: true, code: 'replanned', summary: L('The stale plan was refused, a new one was read, and only then did anything change.', 'Plan cũ bị từ chối, plan mới được đọc, và chỉ khi đó mới có thay đổi.') }, { stale, unseen: unseen(reviewed, again).length });
}
