import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { AMIS, APP_RSS_GIB, finish, fitsInMemory, foundryStage, GOOD_USER_DATA, HEALTH, healthyAt, BOOT, instanceType, lifecycle, ROLE_NAME, type Arch, type HealthCheckType, type HttpTokens } from './foundry';

/**
 * Lab: write the launch template and the health-check settings of the
 * orders-asg group so that a new instance launches, runs the containerised
 * JVM, gets role credentials over IMDSv2 only, becomes healthy inside its
 * grace period, and is replaced if the app ever dies.
 */

const INSTANCE_ID = 'i-0a2c4e6f8b1d35790';
const TYPES = ['t3.micro', 't3.medium', 'c7g.large', 'm7i.large'];

interface Settings {
  arch: Arch;
  type: string;
  httpTokens: HttpTokens;
  hopLimit: number;
  profile: boolean;
  healthCheck: HealthCheckType;
  grace: number;
}

function read(config: LabConfig): Settings {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  return {
    arch: config.ami === 'arm64' ? 'arm64' : 'x86_64',
    type: typeof config.instanceType === 'string' && TYPES.includes(config.instanceType) ? config.instanceType : 't3.micro',
    httpTokens: config.httpTokens === 'required' ? 'required' : 'optional',
    hopLimit: number(config.hopLimit, 1, 1, 64),
    profile: config.profile !== false,
    healthCheck: config.healthCheck === 'ELB' ? 'ELB' : 'EC2',
    grace: number(config.grace, 60, 0, 900),
  };
}

const VIA: Record<string, LocalizedText> = {
  v2: L('IMDSv2 token, then credentials', 'Token IMDSv2, rồi credential'),
  v1: L('only through the IMDSv1 fallback', 'chỉ nhờ đường lùi IMDSv1'),
  denied: L('401 Unauthorized: the token never arrived', '401 Unauthorized: token không bao giờ tới'),
  'no-profile': L('404: no instance profile', '404: không có instance profile'),
  none: L('never asked: the app did not start', 'chưa bao giờ hỏi: ứng dụng không khởi động'),
};

export const fleetLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'New orders-asg instances launch, run the app, get role credentials over IMDSv2 only, become healthy within the grace period and are replaced if the app dies.',
    'Instance mới của orders-asg khởi chạy được, chạy được ứng dụng, lấy credential của role chỉ qua IMDSv2, healthy trong grace period và được thay thế nếu ứng dụng chết.',
  ),
  brief: L(
    `The Auto Scaling group **orders-asg** launches from the launch template **orders-lt**. Its user data installs Docker and starts the orders-app container, a JVM service that is about ${APP_RSS_GIB} GiB resident and reads its configuration from S3 at startup with the AWS SDK, using the role of the instance profile \`${ROLE_NAME}\`. The container sits on the default docker0 bridge, one IP hop further from the metadata service than the host. The target group checks \`GET ${HEALTH.path}\` on port ${HEALTH.port} every ${HEALTH.interval} s and needs ${HEALTH.healthyThreshold} passes in a row; with ELB health checks, the group replaces an instance that is not healthy when the grace period ends. In this model, boot takes ${BOOT.kernel} s, the user data ${BOOT.userData} s and the JVM warm-up ${BOOT.warmup} s. Each run launches one instance and plays its first minutes.`,
    `Auto Scaling group **orders-asg** khởi chạy từ launch template **orders-lt**. User data của nó cài Docker và chạy container orders-app, một dịch vụ JVM chiếm khoảng ${APP_RSS_GIB} GiB bộ nhớ thường trú và đọc cấu hình từ S3 khi khởi động bằng AWS SDK, dùng role của instance profile \`${ROLE_NAME}\`. Container nằm trên bridge docker0 mặc định, xa dịch vụ metadata hơn host một chặng IP. Target group kiểm tra \`GET ${HEALTH.path}\` ở cổng ${HEALTH.port} mỗi ${HEALTH.interval} giây và cần ${HEALTH.healthyThreshold} lần đạt liên tiếp; với ELB health check, group sẽ thay một instance chưa healthy khi grace period kết thúc. Trong mô hình này, khởi động hệ điều hành mất ${BOOT.kernel} giây, user data ${BOOT.userData} giây và JVM khởi động ${BOOT.warmup} giây. Mỗi lần chạy khởi chạy một instance và phát lại những phút đầu tiên của nó.`,
  ),
  params: [
    {
      id: 'ami',
      kind: 'select',
      label: L('AMI', 'AMI'),
      options: [
        { value: 'x86_64', label: L(`${AMIS.x86_64.name} (x86_64)`, `${AMIS.x86_64.name} (x86_64)`) },
        { value: 'arm64', label: L(`${AMIS.arm64.name} (arm64)`, `${AMIS.arm64.name} (arm64)`) },
      ],
      default: 'x86_64',
    },
    {
      id: 'instanceType',
      kind: 'select',
      label: L('Instance type', 'Loại instance'),
      options: TYPES.map((name) => {
        const type = instanceType(name);
        return { value: name, label: say('{name}: {arch}, {vcpu} vCPU, {mem} GiB, {family}', '{name}: {arch}, {vcpu} vCPU, {mem} GiB, {family}', { name, arch: type.arch, vcpu: type.vcpu, mem: type.memoryGiB, family: type.family }) };
      }),
      default: 't3.micro',
    },
    {
      id: 'httpTokens',
      kind: 'select',
      label: L('Metadata: HttpTokens', 'Metadata: HttpTokens'),
      options: [
        { value: 'optional', label: L('optional: IMDSv1 and IMDSv2', 'optional: IMDSv1 và IMDSv2') },
        { value: 'required', label: L('required: IMDSv2 only', 'required: chỉ IMDSv2') },
      ],
      default: 'optional',
    },
    { id: 'hopLimit', kind: 'number', label: L('Metadata: HttpPutResponseHopLimit', 'Metadata: HttpPutResponseHopLimit'), min: 1, max: 64, default: 1 },
    { id: 'profile', kind: 'toggle', label: L(`Attach the instance profile ${ROLE_NAME}`, `Gắn instance profile ${ROLE_NAME}`), default: true },
    {
      id: 'healthCheck',
      kind: 'select',
      label: L('Group health check type', 'Loại health check của group'),
      options: [
        { value: 'EC2', label: L('EC2: status checks of the VM', 'EC2: status check của máy ảo') },
        { value: 'ELB', label: L('ELB: the target group\'s verdict too', 'ELB: thêm phán quyết của target group') },
      ],
      default: 'EC2',
    },
    { id: 'grace', kind: 'number', label: L('Health check grace period', 'Health check grace period'), min: 0, max: 900, step: 15, unit: 's', default: 60 },
  ],
  simulate(config): Trace {
    const settings = read(config);
    const stage = foundryStage({ id: 'cloud-ec2-fleet-lab', title: L('A healthy orders-asg', 'Một orders-asg khoẻ mạnh'), nodes: ['asg', 'ec2', 'imds', 'instance', 'app', 'elb'], instanceId: INSTANCE_ID, instanceType: settings.type });
    stage.t.phase(L('Launch', 'Khởi chạy'));
    const life = lifecycle(stage, {
      version: 3,
      arch: settings.arch,
      instanceType: settings.type,
      meta: { httpTokens: settings.httpTokens, hopLimit: settings.hopLimit },
      ...(settings.profile ? { profile: ROLE_NAME } : {}),
      instanceId: INSTANCE_ID,
      userData: GOOD_USER_DATA,
      grace: settings.grace,
      healthCheck: settings.healthCheck,
      needsCredentials: true,
    });
    const inService = life.verdict.healthyAt !== undefined && life.verdict.replacedAt === undefined;
    const summary = !life.launched
      ? L('RunInstances failed: the AMI and the instance type are built for different CPU architectures.', 'RunInstances thất bại: AMI và loại instance được xây cho hai kiến trúc CPU khác nhau.')
      : life.verdict.replacedAt !== undefined
        ? say('The instance was terminated at {s} s and replaced by one that will fail the same way.', 'Instance bị kết thúc ở giây {s} và được thay bằng một instance sẽ thất bại y như vậy.', { s: life.verdict.replacedAt })
        : inService
          ? say('Healthy at {s} s and InService.', 'Healthy ở giây {s} và InService.', { s: life.verdict.healthyAt ?? 0 })
          : L('InService according to EC2, but the app never became healthy.', 'InService theo EC2, nhưng ứng dụng chưa bao giờ healthy.');
    const via = life.credentials?.via;
    const ok = inService && settings.httpTokens === 'required' && settings.healthCheck === 'ELB' && (via === 'v2' || via === 'v1');
    return finish(
      stage,
      { ok, code: !life.launched ? 'launch-failed' : life.verdict.replacedAt !== undefined ? 'replaced' : inService ? 'in-service' : 'unhealthy', summary },
      {
        launched: life.launched,
        fitsInMemory: life.launched && fitsInMemory(instanceType(settings.type)),
        credentials: life.credentials?.via ?? 'none',
        httpTokens: settings.httpTokens,
        healthCheck: settings.healthCheck,
        healthyAt: life.verdict.healthyAt ?? -1,
        replacedAt: life.verdict.replacedAt ?? -1,
        inService,
      },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const launched = facts.launched === true;
    const via = String(facts.credentials ?? 'none');
    const healthy = Number(facts.healthyAt ?? -1);
    return [
      { id: 'launch', label: L('RunInstances succeeds: the AMI matches the instance type\'s architecture', 'RunInstances thành công: AMI khớp kiến trúc của loại instance'), passed: launched },
      { id: 'memory', label: say('The JVM (about {rss} GiB resident) fits in memory', 'JVM (khoảng {rss} GiB thường trú) vừa bộ nhớ', { rss: APP_RSS_GIB }), passed: facts.fitsInMemory === true },
      { id: 'credentials', label: L('The container gets the role\'s credentials', 'Container lấy được credential của role'), passed: launched && (via === 'v2' || via === 'v1'), detail: VIA[via] ?? VIA.none },
      { id: 'imdsv2-only', label: L('IMDSv1 is switched off: `HttpTokens=required`', 'IMDSv1 bị tắt: `HttpTokens=required`'), passed: launched && facts.httpTokens === 'required' },
      {
        id: 'in-service',
        label: L('The instance becomes healthy and stays InService', 'Instance trở nên healthy và ở lại InService'),
        passed: facts.inService === true,
        ...(healthy >= 0 ? { detail: say('healthy at {s} s', 'healthy ở giây {s}', { s: healthy }) } : {}),
      },
      { id: 'self-heal', label: L('If the app dies, the group replaces the instance', 'Nếu ứng dụng chết, group thay thế instance'), passed: launched && facts.healthCheck === 'ELB' },
    ];
  },
};

/** For the tests: the earliest grace period that keeps a healthy instance. */
export const MIN_GRACE = healthyAt(BOOT.kernel + BOOT.userData + BOOT.warmup);
