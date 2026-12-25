import { L, same } from '@techverse/i18n';
import { type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { apply, plan, type Config } from './terraform';
import { AMI_NEW } from './story';
import { AT_APPLY, AT_REVIEW, cloneProduction, DATABASE, denied, instanceType, isStale, orphans, prodConfig, production, twoAtOnce, unseen, WEB, type Policy, type Production } from './pipeline';
import { pipelineTrace } from './pipeline-scenarios';

/**
 * Lab: five working days of a small platform team. Each day is an event that
 * a pipeline either absorbs or does not; the plans and the damage come from
 * the Terraform model, starting every morning from a healthy production.
 */

type Layout = 'one-state' | 'workspaces' | 'directories';
type Drift = 'never' | 'report' | 'auto-apply';
interface Setup {
  layout: Layout;
  locking: boolean;
  saved: boolean;
  policy: Policy;
  drift: Drift;
}

function read(config: LabConfig): Setup {
  const pick = <T extends string>(value: unknown, all: readonly T[], fallback: T): T => all.find((one) => one === value) ?? fallback;
  return {
    layout: pick(config.layout, ['one-state', 'workspaces', 'directories'], 'workspaces'),
    locking: config.locking === true,
    saved: config.applyWhat === 'saved',
    policy: pick(config.policy, ['off', 'data', 'all'], 'off'),
    drift: pick(config.drift, ['never', 'report', 'auto-apply'], 'never'),
  };
}

/** Monday: a release, while a module version and an image appear between review and apply. */
function monday(setup: Setup): string[] {
  const { cloud, state } = production();
  const reviewed = plan(prodConfig('t3.large', AT_REVIEW), state, cloud);
  const applied = setup.saved && !isStale(reviewed, state) ? reviewed : plan(prodConfig('t3.large', AT_APPLY), state, cloud);
  return unseen(reviewed, applied).map((change) => change.address);
}

/** Wednesday: `terraform destroy` for staging, typed by somebody whose terminal still points at production. */
function wednesday(setup: Setup): number {
  if (setup.layout === 'directories') return 0;
  const world = production();
  return apply(plan({ resources: [] }, world.state, world.cloud), world.cloud).counts.destroyed;
}

/** Thursday: a security patch that must replace the server, and a rename without a `moved` block. */
function thursday(setup: Setup): { patched: boolean; databaseKept: boolean; stopped: string[] } {
  const base = prodConfig('t3.medium', AT_REVIEW);
  const patch = prodConfig('t3.medium', { ...AT_REVIEW, ami: AMI_NEW });
  const rename: Config = { resources: base.resources.map((block) => (block.address === DATABASE ? { ...block, address: 'module.orders_db.aws_db_instance.this' } : block)) };
  const run = (config: Config, world: Production) => {
    const p = plan(config, world.state, world.cloud);
    const stopped = denied(p, setup.policy);
    if (stopped.length === 0) apply(p, world.cloud);
    return stopped;
  };
  const start = production();
  const databaseId = start.state.resources.find((entry) => entry.address === DATABASE)?.id;
  const [patchWorld, renameWorld] = [cloneProduction(start), cloneProduction(start)];
  const stoppedPatch = run(patch, patchWorld);
  const stoppedRename = run(rename, renameWorld);
  return { patched: patchWorld.cloud.objects.some((object) => object.attrs.ami === AMI_NEW), databaseKept: renameWorld.cloud.objects.some((object) => object.id === databaseId), stopped: [...stoppedPatch, ...stoppedRename] };
}

/** Friday, 02:00: the on-call engineer resizes the server in the console to end an outage. */
function friday(setup: Setup): { reported: boolean; stillLarge: boolean } {
  const world = production();
  const server = world.cloud.objects.find((object) => object.type === 'aws_instance');
  if (server) server.attrs.instance_type = 't3.xlarge';
  const nightly = plan(prodConfig('t3.medium', AT_REVIEW), world.state, world.cloud);
  if (setup.drift === 'auto-apply') apply(nightly, world.cloud);
  return { reported: setup.drift !== 'never' && nightly.drift.length > 0, stillLarge: instanceType(world) === 't3.xlarge' };
}

export const pipelineWeekLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('The team gets through the week: nothing unread is applied, state knows every object, production survives the staging clean-up and a bad rename, the security patch goes out, and the night fix is reported without being undone.', 'Đội đi qua trọn tuần: không có gì chưa đọc mà được apply, state biết mọi object, production sống sót qua lượt dọn staging và một lần đổi tên sai, bản vá bảo mật ra được, và bản sửa ban đêm được báo cáo mà không bị hoàn tác.'),
  brief: L(
    'Four engineers share the infrastructure of the shop. **Monday**: a pull request is reviewed in the morning and applied in the afternoon; a module and an image are published in between. **Tuesday**: two pipelines start within the same minute. **Wednesday**: somebody cleans up staging with `terraform destroy`, in a terminal that was last used for production. **Thursday**: two pull requests are approved late in the day, a security patch that has to replace the web server, and a rename of the database module that forgot its `moved` block. **Friday**, 02:00: the engineer on call resizes the web server in the console and goes back to bed. Build a pipeline for this week.',
    'Bốn kỹ sư dùng chung hạ tầng của cửa hàng. **Thứ hai**: một pull request được review buổi sáng và apply buổi chiều; giữa chừng có một module và một image mới được phát hành. **Thứ ba**: hai pipeline khởi động trong cùng một phút. **Thứ tư**: có người dọn staging bằng `terraform destroy`, trong một terminal mà lần trước dùng cho production. **Thứ năm**: hai pull request được duyệt lúc cuối ngày, một bản vá bảo mật buộc phải thay web server, và một lần đổi tên module database mà quên khối `moved`. **Thứ sáu**, 02:00: kỹ sư trực đổi cỡ web server trên console rồi đi ngủ tiếp. Hãy dựng một pipeline cho tuần này.',
  ),
  params: [
    {
      id: 'layout',
      kind: 'select',
      label: L('Staging and production', 'Staging và production'),
      options: [
        { value: 'one-state', label: L('One configuration, one state', 'Một cấu hình, một state') },
        { value: 'workspaces', label: L('CLI workspaces, one backend, one role', 'CLI workspace, một backend, một role') },
        { value: 'directories', label: L('A directory each, with its own state and role', 'Mỗi môi trường một thư mục, state và role riêng') },
      ],
      default: 'workspaces',
    },
    { id: 'locking', kind: 'toggle', label: same('use_lockfile'), help: L('S3 native state locking.', 'Khoá state có sẵn của S3.'), default: false },
    {
      id: 'applyWhat',
      kind: 'select',
      label: L('After the merge the pipeline runs', 'Sau khi merge, pipeline chạy'),
      options: [
        { value: 'fresh', label: same('terraform apply -auto-approve') },
        { value: 'saved', label: L('terraform apply tfplan, the reviewed file', 'terraform apply tfplan, đúng file đã review') },
      ],
      default: 'fresh',
    },
    {
      id: 'policy',
      kind: 'select',
      label: L('Policy check on the plan', 'Kiểm tra policy trên plan'),
      options: [
        { value: 'off', label: L('None', 'Không có') },
        { value: 'data', label: L('Refuse to destroy databases and buckets', 'Từ chối xoá database và bucket') },
        { value: 'all', label: L('Refuse to destroy anything', 'Từ chối xoá bất cứ thứ gì') },
      ],
      default: 'off',
    },
    {
      id: 'drift',
      kind: 'select',
      label: L('Every night at 03:00', 'Mỗi đêm lúc 03:00'),
      options: [
        { value: 'never', label: L('Nothing', 'Không làm gì') },
        { value: 'report', label: L('Plan, and open a ticket if it is not empty', 'Plan, và mở ticket nếu không trống') },
        { value: 'auto-apply', label: L('Apply, so that code always wins', 'Apply, để mã luôn thắng') },
      ],
      default: 'never',
    },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const surprises = monday(setup);
    const lost = orphans(twoAtOnce(production(), setup.locking));
    const destroyed = wednesday(setup);
    const late = thursday(setup);
    const night = friday(setup);
    const ok = surprises.length === 0 && lost.length === 0 && destroyed === 0 && late.patched && late.databaseKept && night.reported && night.stillLarge;
    const status = (good: boolean) => (good ? 'success' : 'error');

    const t = pipelineTrace('week', L('A week of pull requests', 'Một tuần pull request'));
    t.phase(L('Monday', 'Thứ hai'));
    t.hop('ci', 'aws', { duration: 60_000, status: status(surprises.length === 0), title: surprises.length === 0 ? L('The release does what the reviewer read', 'Bản phát hành làm đúng điều người review đã đọc') : L(`${surprises.length} unread changes are applied`, `${surprises.length} thay đổi chưa ai đọc được apply`), detail: surprises.length === 0 ? L('The plan file was made before the module and the image appeared.', 'File plan được tạo trước khi module và image mới xuất hiện.') : L(`A new plan was made at apply time, with a newer module and a newer image: ${surprises.map((address) => `\`${address}\``).join(', ')}.`, `Lúc apply, một plan mới được tạo với module và image mới hơn: ${surprises.map((address) => `\`${address}\``).join(', ')}.`) });
    t.phase(L('Tuesday', 'Thứ ba'));
    t.hop('ci', 'backend', { duration: 20_000, status: status(lost.length === 0), title: lost.length === 0 ? L('The second pipeline waits', 'Pipeline thứ hai phải đợi') : L('Both write the state', 'Cả hai cùng ghi state'), detail: lost.length === 0 ? L('The lock makes a queue out of the race. The second run plans on top of the first.', 'Khoá biến cuộc đua thành hàng đợi. Lượt thứ hai plan dựa trên kết quả của lượt đầu.') : L(`Both started from the same serial. The last write forgot \`${lost.join('`, `')}\`, which exists and is billed, and which no plan will ever mention.`, `Cả hai bắt đầu từ cùng một serial. Lần ghi cuối đã quên \`${lost.join('`, `')}\`, thứ vẫn tồn tại, vẫn tính tiền, và không plan nào nhắc tới nữa.`) });
    t.phase(L('Wednesday', 'Thứ tư'));
    t.hop('ci', 'aws', { duration: 60_000, status: status(destroyed === 0), title: destroyed === 0 ? L('Only staging can be destroyed from there', 'Từ đó chỉ xoá được staging') : L(`${destroyed} production resources are destroyed`, `${destroyed} resource production bị xoá`), detail: setup.layout === 'directories' ? L('The staging directory knows one state, and its role has no rights in production.', 'Thư mục staging chỉ biết một state, và role của nó không có quyền gì trên production.') : setup.layout === 'workspaces' ? L('The code is the same, the backend is the same, and the only difference is an invisible setting in the terminal: the workspace was still `prod`.', 'Mã giống nhau, backend giống nhau, và khác biệt duy nhất là một thiết lập vô hình trong terminal: workspace vẫn là `prod`.') : L('Staging and production are in one state, so destroy means both.', 'Staging và production nằm trong một state, nên destroy nghĩa là cả hai.') });
    t.phase(L('Thursday', 'Thứ năm'));
    t.local('ci', { duration: 5000, status: status(late.databaseKept), title: late.databaseKept ? L('The rename is stopped', 'Lần đổi tên bị chặn') : L('The rename destroys the database', 'Lần đổi tên xoá mất database'), detail: late.databaseKept ? L(`The policy refused to destroy ${late.stopped.map((address) => `\`${address}\``).join(', ')}.`, `Policy từ chối xoá ${late.stopped.map((address) => `\`${address}\``).join(', ')}.`) : L('The plan said "1 to destroy" and was approved at 17:50. People miss things; that is what the check is for.', 'Plan ghi "1 to destroy" và được duyệt lúc 17:50. Con người có lúc bỏ sót; bước kiểm tra sinh ra vì lẽ đó.') });
    t.hop('ci', 'aws', { duration: 54_000, status: status(late.patched), title: late.patched ? L('The security patch is out', 'Bản vá bảo mật đã ra') : L('The security patch is stopped as well', 'Bản vá bảo mật cũng bị chặn'), detail: late.patched ? L(`\`${WEB}\` is replaced, as it must be: a new image means a new server.`, `\`${WEB}\` được thay thế, đúng như phải thế: image mới nghĩa là server mới.`) : L('A new image can only arrive by replacing the server. A rule that forbids every replacement will be switched off by the end of the month.', 'Image mới chỉ tới được bằng cách thay server. Luật cấm mọi thay thế sẽ bị tắt trước cuối tháng.') });
    t.phase(L('Friday', 'Thứ sáu'));
    t.hop('ci', 'aws', { duration: 30_000, status: status(night.reported && night.stillLarge), title: !night.reported ? L('Nobody notices the manual change', 'Không ai nhận ra thay đổi bằng tay') : night.stillLarge ? L('A ticket is waiting in the morning', 'Sáng ra đã có một ticket chờ sẵn') : L('03:00: the fix is undone', '03:00: bản sửa bị hoàn tác'), detail: !night.reported ? L('The next release will quietly make the server small again, on a busy day.', 'Bản phát hành kế tiếp sẽ lặng lẽ thu nhỏ server lại, vào một ngày đông khách.') : night.stillLarge ? L('The plan shows the drift. A person decides: put the new size into code, or go back.', 'Plan cho thấy drift. Một con người quyết định: đưa cỡ mới vào mã, hay quay lại.') : L('The job made the server small again one hour after the outage, and the outage came back.', 'Job đã thu nhỏ server lại một giờ sau sự cố, và sự cố quay trở lại.') });
    return t.build(
      { ok, code: ok ? 'week-survived' : 'week-failed', summary: ok ? L('Five days, five accidents that did not happen.', 'Năm ngày, năm tai nạn đã không xảy ra.') : L('At least one day ended badly. The checks say which.', 'Có ít nhất một ngày kết thúc tệ. Các mục kiểm tra cho biết là ngày nào.') },
      { unseen: surprises.length, orphans: lost.length, prodDestroyed: destroyed, databaseKept: late.databaseKept, patched: late.patched, driftReported: night.reported, fixKept: night.stillLarge },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'reviewed', label: L('Monday: nothing is applied that nobody read', 'Thứ hai: không apply thứ gì chưa ai đọc'), passed: facts.unseen === 0, detail: L(`${facts.unseen} unread changes`, `${facts.unseen} thay đổi chưa ai đọc`) },
      { id: 'recorded', label: L('Tuesday: state knows every object', 'Thứ ba: state biết mọi object'), passed: facts.orphans === 0, detail: L(`${facts.orphans} forgotten`, `${facts.orphans} object bị quên`) },
      { id: 'contained', label: L('Wednesday: production is untouched', 'Thứ tư: production không bị đụng tới'), passed: facts.prodDestroyed === 0, detail: L(`${facts.prodDestroyed} resources destroyed`, `${facts.prodDestroyed} resource bị xoá`) },
      { id: 'data', label: L('Thursday: the database survives the rename', 'Thứ năm: database sống sót qua lần đổi tên'), passed: facts.databaseKept === true },
      { id: 'patch', label: L('Thursday: the security patch goes out', 'Thứ năm: bản vá bảo mật ra được'), passed: facts.patched === true },
      { id: 'drift', label: L('Friday: the manual change is reported, not undone', 'Thứ sáu: thay đổi bằng tay được báo cáo, không bị hoàn tác'), passed: facts.driftReported === true && facts.fixKept === true },
    ];
  },
};
