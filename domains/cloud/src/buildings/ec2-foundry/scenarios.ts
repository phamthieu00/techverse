import { L, same } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { bootUserData, fetchCredentials, finish, foundryStage, fromImds, GOOD_USER_DATA, IMAGE, imdsPacket, launch, ROLE_NAME, terminalPanel, toImds, type FoundryStage, type LaunchSpec } from './foundry';

/**
 * Visualization: one instance from RunInstances to role credentials, the
 * same boot with a hop limit that is one too small for a container, and a
 * Spot instance that gets its two-minute warning.
 */

const INSTANCE_ID = 'i-0d4f6a8c1e3b57902';

function boot(stage: FoundryStage, spec: LaunchSpec): void {
  stage.t.phase(L('Launch', 'Khởi chạy'));
  launch(stage, spec);
  stage.t.phase(L('First boot', 'Lần khởi động đầu tiên'));
  bootUserData(stage, GOOD_USER_DATA);
  stage.hop('instance', 'app', { title: same('docker run orders-app'), detail: L(`The script's last line starts ${IMAGE} on the default bridge network.`, `Dòng cuối của script chạy ${IMAGE} trên mạng bridge mặc định.`) });
}

export function credentialsScenario(hopLimit: 1 | 2): Trace {
  const spec: LaunchSpec = { version: 7, arch: 'x86_64', instanceType: 'm7i.large', meta: { httpTokens: 'required', hopLimit }, profile: ROLE_NAME, instanceId: INSTANCE_ID };
  const stage = foundryStage({
    id: `cloud-ec2-credentials-hop-${hopLimit}`,
    title: L('From RunInstances to role credentials', 'Từ RunInstances tới credential của role'),
    nodes: ['asg', 'ec2', 'imds', 'instance', 'app'],
    instanceId: INSTANCE_ID,
    instanceType: spec.instanceType,
  });
  boot(stage, spec);
  stage.t.phase(L('Role credentials over IMDSv2', 'Credential của role qua IMDSv2'));
  const result = fetchCredentials(stage, spec.meta, spec.profile, 'sdk', 'app');
  stage.t.phase(undefined);
  const ok = result.via === 'v2';
  return finish(
    stage,
    {
      ok,
      code: result.via,
      summary: ok
        ? L('The container got a token, then temporary credentials for the orders-app role. No access key was ever written to the instance.', 'Container lấy được token, rồi credential tạm thời cho role orders-app. Không access key nào từng được ghi lên instance.')
        : L('The token reply died at the docker0 bridge, the SDK fell back to IMDSv1, and IMDS refused it with 401 because tokens are required. The app has no credentials.', 'Phản hồi token chết tại bridge docker0, SDK quay về IMDSv1, và IMDS từ chối với 401 vì token là bắt buộc. Ứng dụng không có credential.'),
    },
    { via: result.via, status: result.status, token: result.token ?? 'none' },
  );
}

export function spotScenario(): Trace {
  const spec: LaunchSpec = { version: 7, arch: 'arm64', instanceType: 'c7gd.large', meta: { httpTokens: 'required', hopLimit: 2 }, profile: ROLE_NAME, market: 'spot', instanceId: INSTANCE_ID, dataVolume: 50 };
  const stage = foundryStage({ id: 'cloud-ec2-spot-interruption', title: L('A Spot instance is reclaimed', 'Một Spot instance bị thu hồi'), nodes: ['asg', 'ec2', 'imds', 'instance', 'app'], instanceId: INSTANCE_ID, instanceType: spec.instanceType });
  boot(stage, spec);
  stage.t.phase(L('Two-minute warning', 'Cảnh báo hai phút'));
  const noticeAt = 3 * 3600;
  stage.until(noticeAt);
  stage.local('ec2', {
    status: 'error',
    title: L('Capacity reclaimed', 'Thu hồi dung lượng'),
    detail: L('EC2 needs the capacity back in this pool (c7gd.large in eu-west-1a). Spot gives no choice and no appeal: it schedules the instance for termination in two minutes and publishes the notice in IMDS and as an EventBridge event, "EC2 Spot Instance Interruption Warning".', 'EC2 cần lấy lại dung lượng trong pool này (c7gd.large ở eu-west-1a). Spot không cho lựa chọn hay khiếu nại: nó lên lịch kết thúc instance sau hai phút và công bố thông báo trong IMDS và dưới dạng một sự kiện EventBridge, "EC2 Spot Instance Interruption Warning".'),
  });
  toImds(stage, 'app', {
    title: same('GET /latest/meta-data/spot/instance-action'),
    detail: L('The worker polls this path every 5 seconds. Until now it returned 404.', 'Worker hỏi đường dẫn này 5 giây một lần. Tới giờ nó vẫn trả về 404.'),
    packet: imdsPacket('spot-poll', 'GET', '/latest/meta-data/spot/instance-action', [{ name: 'X-aws-ec2-metadata-token', value: 'AQAEAEm7xVZ3...' }]),
  });
  fromImds(stage, 'app', {
    status: 'success',
    title: same('200 OK'),
    detail: L('The notice: what will happen and when.', 'Thông báo: điều gì sẽ xảy ra và khi nào.'),
    state: [terminalPanel('instance-action', 'app', 'curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/spot/instance-action', ['{"action": "terminate", "time": "2026-12-23T11:14:05Z"}'])],
  });
  stage.local('app', {
    duration: 40_000,
    title: L('Drain and checkpoint', 'Rút việc và lưu checkpoint'),
    detail: L('The worker stops taking jobs, finishes the one in hand, and uploads its checkpoint to S3. Anything that matters must leave the instance store now: it is a disk on this host and will not follow the instance anywhere.', 'Worker ngừng nhận job, làm nốt job đang chạy, và tải checkpoint lên S3. Thứ gì quan trọng phải rời instance store ngay bây giờ: đó là ổ đĩa trên chính host này và sẽ không theo instance đi đâu cả.'),
  });
  stage.until(noticeAt + 120);
  stage.hop('ec2', 'instance', {
    status: 'error',
    title: L('Terminate', 'Kết thúc'),
    detail: L('Two minutes after the notice the instance is shut down and terminated. The root volume goes with it because DeleteOnTermination is true; the data volume stays, detached; the instance store is wiped.', 'Hai phút sau thông báo, instance bị tắt và kết thúc. Root volume đi theo nó vì DeleteOnTermination là true; data volume ở lại, đã tách ra; instance store bị xoá sạch.'),
    state: [
      {
        id: 'storage-after',
        nodeId: 'ec2',
        title: L('Storage after termination', 'Lưu trữ sau khi kết thúc'),
        rows: [
          { label: '/dev/xvda (root, EBS)', value: L('vol-0b3d5f7a9c1e24680 · deleted', 'vol-0b3d5f7a9c1e24680 · đã xoá'), changed: true },
          { label: '/dev/sdf (data, EBS)', value: L('vol-0f1e3d5c7b9a82460 · available, data intact', 'vol-0f1e3d5c7b9a82460 · available, dữ liệu còn nguyên'), changed: true },
          { label: '/dev/nvme1n1 (instance store)', value: L('118 GB · gone with the host slot', '118 GB · mất cùng chỗ trên host'), changed: true },
        ],
      },
    ],
  });
  stage.hop('ec2', 'asg', { title: L('Instance terminated', 'Instance đã kết thúc'), detail: L('The group sees one instance fewer than desired capacity.', 'Group thấy số instance ít hơn desired capacity một chiếc.') });
  stage.hop('asg', 'ec2', {
    status: 'success',
    title: same('RunInstances'),
    detail: L('It launches a replacement from the same launch template. With several instance types and the price-capacity-optimized allocation strategy, it can pick a pool that has spare capacity rather than the one that just ran out.', 'Nó khởi chạy instance thay thế từ cùng launch template. Khi khai báo nhiều loại instance và dùng allocation strategy price-capacity-optimized, nó có thể chọn một pool còn dư dung lượng thay vì pool vừa cạn.'),
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    { ok: true, code: 'replaced', summary: L('The worker had two minutes, used them to checkpoint, and the group replaced it. What was on the instance store is gone; what was on EBS or S3 is not.', 'Worker có hai phút, dùng chúng để lưu checkpoint, và group đã thay thế nó. Những gì nằm trên instance store đã mất; những gì trên EBS hay S3 thì còn.') },
    { warningSeconds: 120 },
  );
}
