import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { apply, findObject, hasChanges, hex, plan, renderPlan, stateList, summaryLine, TF_VERSION, type Cloud, type Config, type StateFile } from './terraform';
import { AMI_NEW, filePanel, hcl, PROVIDER, provision, STATE_BUCKET, STATE_KEY, stateJson, terminalPanel, WEB_CONFIG, WEB_SG, webInstance } from './story';

/**
 * Three runs of `terraform plan` and `terraform apply` against the same
 * production web server: one after someone resized it in the console, one
 * that bumps its AMI, and one that collides with a CI run holding the lock.
 * Every plan and every log line comes out of `terraform.ts`.
 */

const NODES: TraceNode[] = [
  { id: 'you', kind: 'client', label: L('Your shell (terraform CLI)', 'Shell của bạn (terraform CLI)'), caption: `terraform ${TF_VERSION} · envs/prod`, position: { x: 0, y: 0 } },
  { id: 'backend', kind: 'storage', label: L('S3 backend (state)', 'S3 backend (state)'), caption: `s3://${STATE_BUCKET}/${STATE_KEY}`, position: { x: 260, y: -150 } },
  { id: 'provider', kind: 'process', label: L('AWS provider plugin', 'Plugin provider AWS'), caption: PROVIDER.split(' ')[1] ?? '', position: { x: 260, y: 90 } },
  { id: 'aws', kind: 'service', label: L('AWS APIs', 'Các API của AWS'), caption: 'ec2.eu-central-1.amazonaws.com', position: { x: 540, y: 90 } },
];

const LINKS: TraceLink[] = [
  { id: 'you-backend', a: 'you', b: 'backend', label: 'HTTPS' },
  { id: 'you-provider', a: 'you', b: 'provider', label: 'gRPC' },
  { id: 'provider-aws', a: 'provider', b: 'aws', label: 'HTTPS' },
];

const CI_NODE: TraceNode = { id: 'ci', kind: 'stage', label: L('CI runner, pipeline #208', 'CI runner, pipeline #208'), caption: 'terraform apply -auto-approve', position: { x: 0, y: -300 } };
const CI_LINKS: TraceLink[] = [
  { id: 'ci-backend', a: 'ci', b: 'backend', label: 'HTTPS' },
  { id: 'ci-aws', a: 'ci', b: 'aws', label: 'HTTPS', logical: true },
];

const LOCK_KEY = `${STATE_KEY}.tflock`;

function lockInfo(who: string, operation: string, created: string): string[] {
  return [
    `  ID:        ${hex(`lock:${who}:${created}`, 8)}-${hex(`lock2:${who}`, 4)}-${hex(`lock3:${who}`, 4)}-${hex(`lock4:${who}`, 4)}-${hex(`lock5:${who}`, 12)}`,
    `  Path:      ${STATE_BUCKET}/${STATE_KEY}`,
    `  Operation: ${operation}`,
    `  Who:       ${who}`,
    `  Version:   ${TF_VERSION}`,
    `  Created:   ${created}`,
    '  Info:      ',
  ];
}

/** Read state and refresh it: the first half of every plan. */
function readAndRefresh(t: TraceBuilder, state: StateFile, cloud: Cloud): void {
  t.hop('you', 'backend', {
    duration: 220,
    title: L(`GET ${STATE_KEY} (serial ${state.serial})`, `GET ${STATE_KEY} (serial ${state.serial})`),
    detail: L(
      `Terraform downloads the state: for each resource address, the ID of the real object it manages and the attributes recorded at the last apply. Without it, Terraform could not tell that \`aws_instance.web\` is \`${state.resources.find((r) => r.address === 'aws_instance.web')?.id ?? ''}\`.`,
      `Terraform tải state về: với mỗi địa chỉ resource, ID của object thật mà nó quản lý và các thuộc tính ghi lại ở lần apply trước. Không có state, Terraform không thể biết \`aws_instance.web\` chính là \`${state.resources.find((r) => r.address === 'aws_instance.web')?.id ?? ''}\`.`,
    ),
    state: [filePanel('backend', 'terraform.tfstate', stateJson(state))],
  });
  for (const entry of state.resources) {
    const live = findObject(cloud, entry.type, entry.id);
    const changed = live ? Object.keys(entry.attrs).filter((key) => JSON.stringify(live.attrs[key]) !== JSON.stringify(entry.attrs[key])) : [];
    const call = entry.type === 'aws_instance' ? 'DescribeInstances' : 'DescribeSecurityGroups';
    t.hop('provider', 'aws', {
      duration: 160,
      status: changed.length > 0 ? 'info' : 'delivered',
      title: same(`${call} ${entry.id}`),
      detail:
        changed.length > 0
          ? L(
              `Refresh: the provider reads ${entry.address} back from AWS. ${changed.map((key) => `\`${key}\` is ${JSON.stringify(live?.attrs[key])}, but state says ${JSON.stringify(entry.attrs[key])}`).join('; ')}. Someone changed it outside Terraform: this is drift.`,
              `Refresh: provider đọc lại ${entry.address} từ AWS. ${changed.map((key) => `\`${key}\` đang là ${JSON.stringify(live?.attrs[key])}, nhưng state ghi ${JSON.stringify(entry.attrs[key])}`).join('; ')}. Ai đó đã sửa nó bên ngoài Terraform: đây là drift.`,
            )
          : L(`Refresh: the provider reads ${entry.address} back from AWS. It matches what state recorded.`, `Refresh: provider đọc lại ${entry.address} từ AWS. Nó khớp với những gì state đã ghi.`),
    });
  }
}

function planStep(t: TraceBuilder, node: string, command: string, lines: string[], detail: LocalizedText): void {
  t.local(node, { duration: 600, title: same(command), detail, state: [terminalPanel(node, command, lines)] });
}

const API_CALLS: Record<string, Record<'create' | 'update' | 'destroy', string>> = {
  aws_instance: { create: 'RunInstances', update: 'StopInstances · ModifyInstanceAttribute · StartInstances', destroy: 'TerminateInstances' },
  aws_security_group: { create: 'CreateSecurityGroup', update: 'AuthorizeSecurityGroupIngress', destroy: 'DeleteSecurityGroup' },
};

function applySteps(t: TraceBuilder, log: string[], cloudLabel: LocalizedText): void {
  const ops = log.filter((line) => /: (Creating|Modifying|Destroying)\.\.\./.test(line));
  for (const op of ops) {
    const address = op.split(':')[0] ?? '';
    const index = log.indexOf(op);
    const lines = log.filter((line, at) => at >= index && line.startsWith(`${address}:`)).slice(0, op.includes('Modifying') ? 3 : 2);
    const verb = op.includes('Destroying') ? 'destroy' : op.includes('Creating') ? 'create' : 'update';
    const call = API_CALLS[address.split('.').slice(-2)[0] ?? '']?.[verb] ?? verb;
    t.hop('provider', 'aws', {
      duration: op.includes('Modifying') ? 1600 : 1100,
      status: 'success',
      title: same(`${call} · ${address}`),
      detail: cloudLabel,
      state: [terminalPanel('you', 'terraform apply', lines)],
    });
  }
}

function writeState(t: TraceBuilder, from: string, state: StateFile, lock: boolean): void {
  t.hop(from, 'backend', {
    duration: 200,
    status: 'success',
    title: L(`PUT ${STATE_KEY} (serial ${state.serial})${lock ? ', release lock' : ''}`, `PUT ${STATE_KEY} (serial ${state.serial})${lock ? ', nhả khoá' : ''}`),
    detail: L(
      `The new state records the IDs and attributes the API returned, with the serial bumped to ${state.serial}.${lock ? ` Then Terraform deletes \`${LOCK_KEY}\`, which releases the lock.` : ''}`,
      `State mới ghi lại các ID và thuộc tính mà API trả về, serial tăng lên ${state.serial}.${lock ? ` Sau đó Terraform xoá \`${LOCK_KEY}\`, tức là nhả khoá.` : ''}`,
    ),
    state: [terminalPanel(from, 'terraform state list', stateList(state))],
  });
}

function lockStep(t: TraceBuilder, from: string): void {
  t.hop(from, 'backend', {
    duration: 120,
    status: 'success',
    title: same(`PUT ${LOCK_KEY} (If-None-Match: *)`),
    detail: L(
      'With `use_lockfile = true` the S3 backend takes the lock by creating a lock object with a conditional write: S3 only accepts it if no such object exists yet. "Acquiring state lock. This may take a few moments..."',
      'Với `use_lockfile = true`, S3 backend lấy khoá bằng cách tạo một object khoá với lệnh ghi có điều kiện: S3 chỉ chấp nhận nếu object đó chưa tồn tại. "Acquiring state lock. This may take a few moments..."',
    ),
  });
}

// --- Scenario 1: drift ----------------------------------------------------------------------------

export function driftScenario(): Trace {
  const { cloud, state } = provision(WEB_CONFIG, 17, 'shop-prod');
  const instance = state.resources.find((r) => r.address === 'aws_instance.web');
  const live = instance ? findObject(cloud, 'aws_instance', instance.id) : undefined;
  if (live) live.attrs.instance_type = 't3.large';

  const t = traceBuilder({ id: 'terraform-drift', title: L('Plan after a console change', 'Plan sau một thay đổi trên console'), nodes: NODES, links: LINKS, lanes: ['you', 'backend', 'provider', 'aws'] });
  t.phase(L('Saturday, during an incident', 'Thứ Bảy, giữa một sự cố'));
  t.local('aws', {
    duration: 900,
    status: 'info',
    title: L('Someone resizes the instance in the console', 'Ai đó đổi cỡ instance trên console'),
    detail: L(
      `CPU was at 100 %, so the on-call engineer stopped ${instance?.id ?? ''}, changed it to t3.large in the EC2 console and started it again. Nobody changed the code, and Terraform's state still says t3.medium.`,
      `CPU lên 100 %, nên kỹ sư trực đã dừng ${instance?.id ?? ''}, đổi sang t3.large trên EC2 console rồi bật lại. Không ai sửa code, và state của Terraform vẫn ghi t3.medium.`,
    ),
  });

  t.phase(same('terraform plan'));
  t.local('you', {
    duration: 300,
    title: L('Monday: a routine plan', 'Thứ Hai: một lần plan thường lệ'),
    detail: L('You only want to check that `main` is clean. Terraform loads the `.tf` files and the AWS provider, then takes the state lock.', 'Bạn chỉ muốn kiểm tra `main` có sạch không. Terraform nạp các file `.tf` và provider AWS, rồi lấy khoá state.'),
    state: [filePanel('you', 'main.tf', hcl(WEB_CONFIG.resources))],
  });
  readAndRefresh(t, state, cloud);
  const p = plan(WEB_CONFIG, state, cloud);
  planStep(
    t,
    'you',
    'terraform plan',
    renderPlan(p),
    L(
      `The diff is between the configuration and the refreshed state, not the old one. The code says t3.medium and AWS now says t3.large, so the plan proposes \`~ update in-place\` back to t3.medium. ${summaryLine(p)}`,
      `Phép so sánh là giữa cấu hình và state đã refresh, không phải state cũ. Code ghi t3.medium còn AWS giờ là t3.large, nên plan đề xuất \`~ update in-place\` trở về t3.medium. ${summaryLine(p)}`,
    ),
  );

  t.phase(same('terraform apply'));
  const result = apply(p, cloud);
  applySteps(
    t,
    result.log,
    L(
      'Changing `instance_type` is an in-place update, but EC2 can only do it on a stopped instance: the provider stops the server, modifies it and starts it again. "In place" is not the same as "no downtime".',
      'Đổi `instance_type` là cập nhật tại chỗ, nhưng EC2 chỉ làm được khi instance đã dừng: provider dừng server, sửa rồi bật lại. "Tại chỗ" không có nghĩa là "không gián đoạn".',
    ),
  );
  writeState(t, 'you', result.state, true);
  const after = result.state.resources.find((r) => r.address === 'aws_instance.web');
  return t.build(
    {
      ok: false,
      code: 'drift-reverted',
      summary: L(
        `The apply quietly undid the incident fix: ${after?.id ?? ''} is back on ${String(after?.attrs.instance_type)} after a stop and start. Read the "Objects have changed outside of Terraform" note before you apply. Either put the change into code (\`instance_type = "t3.large"\`) or let it revert on purpose.`,
        `Lần apply đã lặng lẽ gỡ bỏ bản vá sự cố: ${after?.id ?? ''} quay về ${String(after?.attrs.instance_type)} sau một lần dừng và bật lại. Hãy đọc mục "Objects have changed outside of Terraform" trước khi apply. Hoặc đưa thay đổi vào code (\`instance_type = "t3.large"\`), hoặc chủ động để nó bị hoàn tác.`,
      ),
    },
    { drift: p.drift.length, add: p.counts.add, change: p.counts.change, destroy: p.counts.destroy, instanceType: String(after?.attrs.instance_type) },
  );
}

// --- Scenario 2: forces replacement --------------------------------------------------------------

export function replaceScenario(): Trace {
  const { cloud, state } = provision(WEB_CONFIG, 18, 'shop-prod');
  const config: Config = { resources: [WEB_SG, webInstance({ ami: AMI_NEW })] };
  const oldEntry = state.resources.find((r) => r.address === 'aws_instance.web');

  const t = traceBuilder({ id: 'terraform-replace', title: L('A change that forces replacement', 'Một thay đổi buộc phải thay thế'), nodes: NODES, links: LINKS, lanes: ['you', 'backend', 'provider', 'aws'] });
  t.phase(L('The change', 'Thay đổi'));
  t.local('you', {
    duration: 400,
    title: L('Bump the AMI to November\'s Ubuntu image', 'Nâng AMI lên image Ubuntu tháng Mười Một'),
    detail: L(
      `A one-line pull request: \`ami = "${AMI_NEW}"\`. It looks as small as changing the instance type, but an EC2 instance cannot change its boot image: in the provider schema \`ami\` is ForceNew.`,
      `Một pull request một dòng: \`ami = "${AMI_NEW}"\`. Trông nhỏ như đổi loại instance, nhưng một EC2 instance không thể đổi image khởi động của nó: trong schema của provider, \`ami\` là ForceNew.`,
    ),
    state: [filePanel('you', 'main.tf', hcl(config.resources))],
  });

  t.phase(same('terraform plan'));
  readAndRefresh(t, state, cloud);
  const p = plan(config, state, cloud);
  planStep(
    t,
    'you',
    'terraform plan',
    renderPlan(p),
    L(
      `\`-/+\` means destroy, then create. \`# forces replacement\` marks the argument responsible, and \`id\` and \`public_ip\` become \`(known after apply)\` because the new instance will have new ones. ${summaryLine(p)}`,
      `\`-/+\` nghĩa là xoá rồi mới tạo. \`# forces replacement\` đánh dấu đối số gây ra điều đó, còn \`id\` và \`public_ip\` thành \`(known after apply)\` vì instance mới sẽ có giá trị mới. ${summaryLine(p)}`,
    ),
  );

  t.phase(same('terraform apply'));
  const result = apply(p, cloud);
  applySteps(
    t,
    result.log,
    L(
      'By default Terraform destroys the old object before it creates the replacement, so for about a minute there is no web server at all. `lifecycle { create_before_destroy = true }` reverses the order.',
      'Mặc định Terraform xoá object cũ trước rồi mới tạo object thay thế, nên trong khoảng một phút không có web server nào cả. `lifecycle { create_before_destroy = true }` đảo ngược thứ tự đó.',
    ),
  );
  writeState(t, 'you', result.state, true);
  const newEntry = result.state.resources.find((r) => r.address === 'aws_instance.web');
  return t.build(
    {
      ok: false,
      code: 'replaced',
      summary: L(
        `${oldEntry?.id ?? ''} was terminated and ${newEntry?.id ?? ''} created: about a minute with no server, and the public IP moved from ${String(oldEntry?.attrs.public_ip)} to ${String(newEntry?.attrs.public_ip)}. Anything pointing at the old IP or ID is now wrong. Put a load balancer in front, and use \`create_before_destroy\` for resources that can exist twice.`,
        `${oldEntry?.id ?? ''} đã bị terminate và ${newEntry?.id ?? ''} được tạo: khoảng một phút không có server, và IP công khai đổi từ ${String(oldEntry?.attrs.public_ip)} sang ${String(newEntry?.attrs.public_ip)}. Mọi thứ trỏ vào IP hay ID cũ giờ đều sai. Hãy đặt một load balancer phía trước, và dùng \`create_before_destroy\` cho các resource có thể tồn tại song song hai bản.`,
      ),
    },
    { add: p.counts.add, change: p.counts.change, destroy: p.counts.destroy, oldId: oldEntry?.id ?? '', newId: newEntry?.id ?? '' },
  );
}

// --- Scenario 3: the lock -------------------------------------------------------------------------

export function lockScenario(): Trace {
  const { cloud, state } = provision(WEB_CONFIG, 18, 'shop-prod');
  const ciConfig: Config = { resources: [WEB_SG, webInstance({ instance_type: 't3.large' })] };
  const yourConfig = WEB_CONFIG;
  const t = traceBuilder({ id: 'terraform-lock', title: L('Two applies at once', 'Hai lần apply cùng lúc'), nodes: [...NODES, CI_NODE], links: [...LINKS, ...CI_LINKS], lanes: ['ci', 'you', 'backend', 'provider', 'aws'] });

  t.phase(L('CI starts first', 'CI chạy trước'));
  t.local('ci', {
    duration: 300,
    title: L('Pipeline #208: make the console change permanent', 'Pipeline #208: biến thay đổi trên console thành vĩnh viễn'),
    detail: L('A colleague merged `instance_type = "t3.large"` to `main`. The pipeline runs `terraform apply -auto-approve`.', 'Một đồng nghiệp đã merge `instance_type = "t3.large"` vào `main`. Pipeline chạy `terraform apply -auto-approve`.'),
    state: [filePanel('ci', 'main.tf', hcl(ciConfig.resources))],
  });
  lockStep(t, 'ci');
  const ciPlan = plan(ciConfig, state, cloud);
  t.hop('ci', 'aws', { duration: 400, title: L('Refresh and plan', 'Refresh và plan'), detail: L(`CI reads state serial ${state.serial}, refreshes both resources and plans one in-place update.`, `CI đọc state serial ${state.serial}, refresh cả hai resource và lập plan một cập nhật tại chỗ.`), state: [terminalPanel('ci', 'terraform apply -auto-approve', renderPlan(ciPlan))] });

  t.phase(L('You start a second apply', 'Bạn chạy lần apply thứ hai'));
  t.local('you', {
    duration: 300,
    title: same('terraform apply'),
    detail: L('Your branch was cut on Friday and still says t3.medium. You run `terraform apply` from your laptop.', 'Nhánh của bạn được tạo từ thứ Sáu và vẫn ghi t3.medium. Bạn chạy `terraform apply` từ laptop.'),
  });
  const lockError = [
    '╷',
    '│ Error: Error acquiring the state lock',
    '│ ',
    `│ Error message: operation error S3: PutObject, https response error StatusCode: 412, RequestID: ${hex('req', 16).toUpperCase()}, api error PreconditionFailed: At least one of the pre-conditions you specified did not hold`,
    '│ Lock Info:',
    ...lockInfo('runner@ci-runner-7', 'OperationTypeApply', '2026-12-22 14:02:07.512 +0000 UTC').map((line) => `│ ${line}`),
    '│ ',
    '│ Terraform acquires a state lock to protect the state from being written',
    '│ by multiple users at the same time. Please resolve the issue above and try',
    '│ again. For most commands, you can disable locking with the "-lock=false"',
    '│ flag, but this is not recommended.',
    '╵',
  ];
  t.hop('you', 'backend', {
    duration: 140,
    status: 'dropped',
    title: same(`PUT ${LOCK_KEY} → 412 Precondition Failed`),
    detail: L(
      'The lock object already exists, so S3 rejects the conditional write and Terraform stops before reading state or calling AWS. Without the lock, both runs would plan from the same serial and the last one to write state would erase the other\'s record.',
      'Object khoá đã tồn tại, nên S3 từ chối lệnh ghi có điều kiện và Terraform dừng lại trước khi đọc state hay gọi AWS. Nếu không có khoá, cả hai lần chạy sẽ lập plan từ cùng một serial và lần ghi state sau cùng sẽ xoá mất bản ghi của lần kia.',
    ),
    state: [terminalPanel('you', 'terraform apply', lockError)],
  });

  t.phase(L('CI finishes', 'CI chạy xong'));
  const ciResult = apply(ciPlan, cloud);
  t.hop('ci', 'aws', { duration: 1600, status: 'success', title: same('ModifyInstanceAttribute'), detail: L('CI stops the instance, resizes it to t3.large and starts it.', 'CI dừng instance, đổi cỡ sang t3.large rồi bật lại.'), state: [terminalPanel('ci', 'terraform apply -auto-approve', ciResult.log)] });
  writeState(t, 'ci', ciResult.state, true);

  t.phase(L('You try again', 'Bạn thử lại'));
  lockStep(t, 'you');
  readAndRefresh(t, ciResult.state, cloud);
  const yourPlan = plan(yourConfig, ciResult.state, cloud);
  const yourLines = [...renderPlan(yourPlan), '', 'Do you want to perform these actions?', '  Terraform will perform the actions described above.', "  Only 'yes' will be accepted to approve.", '', '  Enter a value: no', '', 'Apply cancelled.'];
  planStep(
    t,
    'you',
    'terraform apply',
    yourLines,
    L(
      `Now you plan from serial ${ciResult.state.serial}, the state CI just wrote, and the plan tells the truth: your old branch would shrink the server back to t3.medium. The lock serialised the two runs; it does not merge what they want. You answer no and rebase.`,
      `Giờ bạn lập plan từ serial ${ciResult.state.serial}, state mà CI vừa ghi, và plan nói đúng sự thật: nhánh cũ của bạn sẽ thu nhỏ server về lại t3.medium. Khoá chỉ xếp hai lần chạy nối tiếp nhau; nó không gộp ý định của chúng. Bạn trả lời no và rebase.`,
    ),
  );
  t.hop('you', 'backend', { duration: 100, status: 'success', title: L(`DELETE ${LOCK_KEY}`, `DELETE ${LOCK_KEY}`), detail: L('Cancelling still releases the lock.', 'Huỷ vẫn nhả khoá.') });
  return t.build(
    {
      ok: true,
      code: 'lock-held',
      summary: L(
        `The lock turned a race into a queue: CI wrote serial ${ciResult.state.serial}, and your second run planned from it and showed that it would undo CI's change. ${hasChanges(yourPlan) ? 'Always re-plan after waiting for a lock; never apply a plan made from older state.' : ''}`,
        `Khoá đã biến một cuộc đua thành một hàng đợi: CI ghi serial ${ciResult.state.serial}, và lần chạy thứ hai của bạn lập plan từ đó và cho thấy nó sẽ hoàn tác thay đổi của CI. ${hasChanges(yourPlan) ? 'Luôn plan lại sau khi chờ khoá; đừng bao giờ apply một plan lập từ state cũ hơn.' : ''}`,
      ),
    },
    { ciSerial: ciResult.state.serial, yourChanges: yourPlan.counts.change },
  );
}
