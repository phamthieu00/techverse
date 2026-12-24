import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition } from '@techverse/lab-engine';
import { say } from '../../text';
import { ASG_NAME, BOOTSTRAP_LINES, classifyUserData, finish, foundryStage, IMAGE, lifecycle, ROLE_NAME, runCloudInit, TEMPLATE_NAME, type HealthCheckType, type Lifecycle } from './foundry';

/**
 * Challenge: since launch template version 5, every orders-asg instance is
 * terminated five minutes after launch for failing its ELB health check.
 * The reformatted user data starts with a comment line above `#!/bin/bash`,
 * so cloud-init does not recognise it as a script and runs nothing.
 */

type FixId = 'grace-900' | 'bigger-type' | 'ec2-checks' | 'stop-start' | 'shebang-first';

const HEADER = '# orders-app bootstrap - managed by terraform (modules/orders-asg)';
const BROKEN_USER_DATA = `${[HEADER, ...BOOTSTRAP_LINES].join('\n')}\n`;
const FIXED_USER_DATA = `${[BOOTSTRAP_LINES[0], HEADER, ...BOOTSTRAP_LINES.slice(1)].join('\n')}\n`;

const INSTANCES = ['i-0e5a7c9b1d3f26481', 'i-03b5d7f9a1c2e4680', 'i-09c1e3a5b7d2f4062'];
const GRACE = 300;

interface Setup {
  userData: string;
  instanceType: string;
  grace: number;
  healthCheck: HealthCheckType;
  version: number;
}

function setup(fix?: FixId): Setup {
  return {
    userData: fix === 'shebang-first' ? FIXED_USER_DATA : BROKEN_USER_DATA,
    instanceType: fix === 'bigger-type' ? 'm7i.xlarge' : 'm7i.large',
    grace: fix === 'grace-900' ? 900 : GRACE,
    healthCheck: fix === 'ec2-checks' ? 'EC2' : 'ELB',
    version: fix === 'shebang-first' || fix === 'bigger-type' ? 6 : 5,
  };
}

function run(fix?: FixId) {
  const s = setup(fix);
  const instanceId = INSTANCES[0] ?? 'i-0e5a7c9b1d3f26481';
  const stage = foundryStage({
    id: fix ? `cloud-ec2-bootstrap-${fix}` : 'cloud-ec2-bootstrap',
    title: L('Instances that never serve', 'Những instance chưa từng phục vụ'),
    nodes: ['asg', 'ec2', 'instance', 'app', 'elb'],
    instanceId,
    instanceType: s.instanceType,
  });
  stage.t.phase(L('Launch', 'Khởi chạy'));
  const life = lifecycle(stage, {
    version: s.version,
    arch: 'x86_64',
    instanceType: s.instanceType,
    meta: { httpTokens: 'required', hopLimit: 2 },
    profile: ROLE_NAME,
    instanceId,
    userData: s.userData,
    grace: s.grace,
    healthCheck: s.healthCheck,
    needsCredentials: false,
  });
  const healthy = life.verdict.healthyAt !== undefined;
  const replaced = life.verdict.replacedAt !== undefined;
  const ok = healthy && !replaced;
  const trace = finish(
    stage,
    {
      ok,
      code: ok ? 'serving' : replaced ? 'replaced' : 'not-serving',
      summary: ok
        ? say('The container is running, the target is healthy at {s} s and the instance stays InService.', 'Container đang chạy, target healthy ở giây {s} và instance ở lại InService.', { s: life.verdict.healthyAt ?? 0 })
        : replaced
          ? say('Terminated {s} s after launch for failing its ELB health check. Its replacement boots the same way.', 'Bị kết thúc {s} giây sau khi khởi chạy vì trượt ELB health check. Instance thay thế khởi động y như vậy.', { s: life.verdict.replacedAt ?? 0 })
          : L('The instance stays InService, but nothing answers on port 8080 and the target group has no healthy target.', 'Instance ở lại InService, nhưng không gì trả lời ở cổng 8080 và target group không có target nào healthy.'),
    },
    { userData: classifyUserData(s.userData), appRunning: life.cloudInit?.ran === true, healthy, replaced },
  );
  return { trace, life, setup: s };
}

// --- Diagnostics: what the commands print for the broken group ------------------------

/** 08:10:00 plus `seconds`, as an ISO timestamp on the day of the incident. */
function at(seconds: number): string {
  const total = 8 * 3600 + 10 * 60 + seconds;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `2026-12-23T${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}Z`;
}

function activities(life: Lifecycle): string {
  const cycle = life.verdict.replacedAt;
  if (cycle === undefined) return `${at(0)}  Successful  Launching a new EC2 instance: ${INSTANCES[0]}`;
  const rows: string[] = [];
  INSTANCES.forEach((id, index) => {
    const start = index * cycle;
    rows.push(`${at(start)}  Successful  Launching a new EC2 instance: ${id}\n    Cause: At ${at(start)} an instance was started in response to a difference between desired and actual capacity, increasing the capacity from 1 to 2.`);
    if (index < INSTANCES.length - 1) rows.push(`${at(start + cycle)}  Successful  Terminating EC2 instance: ${id}\n    Cause: At ${at(start + cycle)} an instance was taken out of service in response to an ELB system health check failure.`);
  });
  return rows.reverse().join('\n');
}

function userDataDump(userData: string): string {
  return userData
    .split('\n')
    .slice(0, 4)
    .map((line) => `${line.replace(/\t/g, '^I')}$`)
    .join('\n');
}

function cloudInitStatus(userData: string): string {
  const ran = runCloudInit(userData).ran;
  return ['status: done', 'extended_status: done', 'boot_status_code: enabled-by-generator', `last_update: Wed, 23 Dec 2026 08:${ran ? '12:41' : '10:43'} +0000`, 'detail: DataSourceEc2Local', 'errors: []'].join('\n');
}

function dockerPs(life: Lifecycle): string {
  if (!life.cloudInit?.ran) return 'sudo: docker: command not found';
  return ['CONTAINER ID   IMAGE                                                                   STATUS          PORTS                    NAMES', `7c2e94b1d0a3   ${IMAGE}   Up 2 minutes    0.0.0.0:8080->8080/tcp   orders-app`].join('\n');
}

function healthz(life: Lifecycle): string {
  if (life.readyAt === undefined) return 'curl: (7) Failed to connect to localhost port 8080 after 0 ms: Couldn\'t connect to server';
  return '{"status":"UP"}';
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'grace-900': L(
    'The instances now live for 15 minutes instead of 5, and are terminated for the same reason. A grace period helps an app that is slow to start; this one never starts, because nothing on the instance tries to start it.',
    'Instance giờ sống được 15 phút thay vì 5, rồi bị kết thúc vì đúng lý do cũ. Grace period giúp một ứng dụng khởi động chậm; ứng dụng này không bao giờ khởi động, vì không có gì trên instance cố khởi động nó.',
  ),
  'bigger-type': L(
    'Twice the vCPUs and memory, the same failure, and a bigger bill. Docker is not even installed on these instances: no amount of capacity runs a script that was never executed.',
    'Gấp đôi vCPU và bộ nhớ, cùng một lỗi, và hoá đơn to hơn. Docker còn chưa được cài trên các instance này: thêm bao nhiêu tài nguyên cũng không chạy được một script chưa từng được thực thi.',
  ),
  'ec2-checks': L(
    'The churn stops, and that is all. The instances pass EC2 status checks because the VM is fine, so the group keeps them, while the target group still has no healthy target and the load balancer answers 503. You silenced the alarm, not the fault.',
    'Vòng lặp thay instance dừng lại, và chỉ có thế. Instance qua được EC2 status check vì máy ảo vẫn ổn, nên group giữ chúng lại, trong khi target group vẫn không có target nào healthy và load balancer trả về 503. Bạn đã tắt chuông báo động chứ không sửa lỗi.',
  ),
  'stop-start': L(
    'Nothing changes. A user-data script runs once per instance, on its first boot; a stop and start does not run it again. And this user data would not run on any boot: cloud-init does not recognise it as a script at all.',
    'Không có gì thay đổi. Script user data chạy một lần cho mỗi instance, ở lần khởi động đầu tiên; stop rồi start không chạy lại nó. Mà user data này cũng không chạy ở lần khởi động nào: cloud-init hoàn toàn không nhận ra nó là một script.',
  ),
  'shebang-first': L(
    'Version 6 starts with `#!/bin/bash`, so cloud-init stores it as a script and runs it on first boot. Docker is installed, the container starts, the target is healthy at 210 s, and the instance refresh replaces the old instances one by one.',
    'Phiên bản 6 bắt đầu bằng `#!/bin/bash`, nên cloud-init lưu nó thành script và chạy ở lần khởi động đầu tiên. Docker được cài, container chạy, target healthy ở giây 210, và instance refresh lần lượt thay các instance cũ.',
  ),
};

export const bootstrapChallenge: ChallengeDefinition = {
  brief: L(
    `Since yesterday's Terraform apply, which created version 5 of the launch template ${TEMPLATE_NAME} and "only reformatted the bootstrap script", the Auto Scaling group ${ASG_NAME} has been replacing its instances every five minutes. The load balancer has no healthy target and answers 503. The AMI, the instance type, the role and the container image are the same as in version 4, which worked. There is no SSH key on these instances; use Session Manager to look inside one before it is terminated.`,
    `Từ lần Terraform apply hôm qua, lần đã tạo phiên bản 5 của launch template ${TEMPLATE_NAME} và "chỉ định dạng lại script bootstrap", Auto Scaling group ${ASG_NAME} cứ năm phút lại thay instance một lần. Load balancer không có target nào healthy và trả về 503. AMI, loại instance, role và container image vẫn y như phiên bản 4, phiên bản từng chạy tốt. Các instance này không có SSH key; hãy dùng Session Manager để nhìn vào bên trong một instance trước khi nó bị kết thúc.`,
  ),
  objective: L(
    'New instances run orders-app, pass the target group\'s health check and stay InService, with ELB health checks still on.',
    'Instance mới chạy được orders-app, qua được health check của target group và ở lại InService, trong khi ELB health check vẫn bật.',
  ),
  symptom: () => run().trace,
  diagnostics: [
    { id: 'activities', label: L('List the group\'s scaling activities', 'Liệt kê scaling activity của group'), command: `aws autoscaling describe-scaling-activities --auto-scaling-group-name ${ASG_NAME} --max-items 5`, run: () => activities(run().life) },
    {
      id: 'user-data',
      label: L('Decode the default template version\'s user data', 'Giải mã user data của phiên bản template mặc định'),
      command: `aws ec2 describe-launch-template-versions --launch-template-name ${TEMPLATE_NAME} --versions '$Default' --query 'LaunchTemplateVersions[0].LaunchTemplateData.UserData' --output text | base64 -d | cat -A | head -4`,
      run: () => userDataDump(run().setup.userData),
    },
    { id: 'cloud-init-status', label: L('On an instance (Session Manager): cloud-init\'s status', 'Trên một instance (Session Manager): trạng thái của cloud-init'), command: 'sudo cloud-init status --long', run: () => cloudInitStatus(run().setup.userData) },
    { id: 'cloud-init-log', label: L('On an instance: what cloud-init did with the user data', 'Trên một instance: cloud-init đã làm gì với user data'), command: "sudo grep -E 'user-data|userdata|scripts' /var/log/cloud-init.log", run: () => runCloudInit(run().setup.userData).log.join('\n') },
    { id: 'docker', label: L('On an instance: is the container running?', 'Trên một instance: container có đang chạy không?'), command: 'sudo docker ps', run: () => dockerPs(run().life) },
    { id: 'healthz', label: L('On an instance: ask the health endpoint directly', 'Trên một instance: hỏi thẳng endpoint health'), command: 'curl -sS localhost:8080/healthz', run: () => healthz(run().life) },
  ],
  fixes: [
    { id: 'grace-900', label: L('Raise the group\'s `HealthCheckGracePeriod` from 300 to 900 seconds', 'Tăng `HealthCheckGracePeriod` của group từ 300 lên 900 giây') },
    { id: 'bigger-type', label: L('New template version with `m7i.xlarge` instead of `m7i.large`', 'Tạo phiên bản template mới với `m7i.xlarge` thay cho `m7i.large`') },
    { id: 'ec2-checks', label: L('Switch the group\'s health check type from `ELB` to `EC2`', 'Đổi loại health check của group từ `ELB` sang `EC2`') },
    { id: 'stop-start', label: L('`aws ec2 stop-instances`, then `start-instances`, on the running instances so the user data runs again', '`aws ec2 stop-instances` rồi `start-instances` trên các instance đang chạy để user data chạy lại') },
    { id: 'shebang-first', label: L('New template version with `#!/bin/bash` as the very first line, set it as default and start an instance refresh', 'Tạo phiên bản template mới với `#!/bin/bash` là dòng đầu tiên, đặt làm mặc định và chạy instance refresh') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const { trace } = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The group is doing its job: the instances really are unhealthy. Before tuning health checks, find out whether the app is running at all. Docker is a good first question.', 'Group đang làm đúng việc của nó: các instance thật sự unhealthy. Trước khi chỉnh health check, hãy tìm hiểu xem ứng dụng có chạy hay không. Docker là câu hỏi đầu tiên đáng hỏi.'),
    L('Docker is missing, so the user data never ran, yet cloud-init reports `status: done` with no errors. Its log says what it decided the user data was.', 'Docker không có, nghĩa là user data chưa từng chạy, vậy mà cloud-init báo `status: done` và không có lỗi. Log của nó cho biết nó đã coi user data là thứ gì.'),
    L('cloud-init decides what user data is from its first bytes. Look at line 1 of the decoded user data.', 'cloud-init quyết định user data là gì dựa vào những byte đầu tiên. Hãy nhìn dòng 1 của user data đã giải mã.'),
  ],
  solution: L(
    'cloud-init treats user data as a shell script only if it begins with `#!`, and as configuration only if it begins with `#cloud-config`. Version 5 put a comment line above `#!/bin/bash`, so the content became "text/x-not-multipart": cloud-init logged "Unhandled non-multipart userdata", ran nothing, and still finished with `status: done`. Docker was never installed and nothing listened on port 8080, so every instance failed its ELB health check and was replaced when the 300-second grace period ended. A longer grace period or a bigger instance only delays or enlarges the same failure, EC2 health checks hide it, and a stop/start would not rerun first-boot scripts even if they were valid. The fix is a new launch template version whose first line is the shebang, followed by an instance refresh so the running instances are replaced.',
    'cloud-init chỉ coi user data là shell script khi nó bắt đầu bằng `#!`, và là cấu hình khi nó bắt đầu bằng `#cloud-config`. Phiên bản 5 đặt một dòng comment phía trên `#!/bin/bash`, nên nội dung trở thành "text/x-not-multipart": cloud-init ghi "Unhandled non-multipart userdata", không chạy gì, mà vẫn kết thúc với `status: done`. Docker chưa từng được cài và không gì lắng nghe ở cổng 8080, nên instance nào cũng trượt ELB health check và bị thay khi grace period 300 giây kết thúc. Grace period dài hơn hay instance lớn hơn chỉ trì hoãn hoặc phóng to cùng một lỗi, EC2 health check thì che giấu nó, còn stop/start không chạy lại script lần đầu khởi động kể cả khi chúng hợp lệ. Cách sửa là một phiên bản launch template mới có dòng đầu là shebang, kèm một instance refresh để thay các instance đang chạy.',
  ),
};
