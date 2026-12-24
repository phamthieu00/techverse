import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type StatePanelRow, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';

/**
 * A deterministic model of one EC2 instance's life inside an Auto Scaling
 * group, small enough to reason about and close enough to AWS to teach with:
 *
 *   - RunInstances fails when the AMI's architecture differs from the
 *     instance type's;
 *   - cloud-init decides what user data is from its first bytes, and only a
 *     `#!` script or a `#cloud-config` document is acted on;
 *   - the instance metadata service (IMDS) answers IMDSv1 GETs only while
 *     `HttpTokens` is `optional`, and the reply to the IMDSv2 token PUT is
 *     sent with an IP TTL equal to `HttpPutResponseHopLimit`, so a container
 *     behind the docker0 bridge (one hop further) needs a limit of 2;
 *   - a target group checks `/healthz` every 15 s and the Auto Scaling group,
 *     with ELB health checks, replaces an instance that is not healthy when
 *     its grace period ends.
 *
 * Times are in seconds after launch and are fixed, not measured.
 */

export const REGION = 'eu-west-1';
export const ACCOUNT = '123456789012';
export const ASG_NAME = 'orders-asg';
export const TEMPLATE_NAME = 'orders-lt';
export const ROLE_NAME = 'orders-app';
export const IMAGE = `${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/orders-app:2026.12.22`;

export type Arch = 'x86_64' | 'arm64';

export interface InstanceType {
  name: string;
  arch: Arch;
  vcpu: number;
  memoryGiB: number;
  /** Local NVMe instance store, in GB, for the `d` variants. */
  instanceStoreGB?: number;
  family: LocalizedText;
}

export const INSTANCE_TYPES: Record<string, InstanceType> = {
  't3.micro': { name: 't3.micro', arch: 'x86_64', vcpu: 2, memoryGiB: 1, family: L('burstable, Intel', 'burstable, Intel') },
  't3.medium': { name: 't3.medium', arch: 'x86_64', vcpu: 2, memoryGiB: 4, family: L('burstable, Intel', 'burstable, Intel') },
  'c7g.large': { name: 'c7g.large', arch: 'arm64', vcpu: 2, memoryGiB: 4, family: L('compute optimised, Graviton3', 'tối ưu tính toán, Graviton3') },
  'c7gd.large': { name: 'c7gd.large', arch: 'arm64', vcpu: 2, memoryGiB: 4, instanceStoreGB: 118, family: L('compute optimised, Graviton3, local NVMe', 'tối ưu tính toán, Graviton3, NVMe cục bộ') },
  'm7i.large': { name: 'm7i.large', arch: 'x86_64', vcpu: 2, memoryGiB: 8, family: L('general purpose, Intel', 'đa dụng, Intel') },
  'm7i.xlarge': { name: 'm7i.xlarge', arch: 'x86_64', vcpu: 4, memoryGiB: 16, family: L('general purpose, Intel', 'đa dụng, Intel') },
};

export function instanceType(name: string): InstanceType {
  const found = INSTANCE_TYPES[name];
  if (!found) throw new Error(`unknown instance type ${name}`);
  return found;
}

export interface Ami {
  id: string;
  name: string;
  arch: Arch;
  snapshot: string;
}

export const AMIS: Record<Arch, Ami> = {
  x86_64: { id: 'ami-0c1f4e9a7b3d52e86', name: 'al2023-ami-2023.9.20261208.0-kernel-6.12-x86_64', arch: 'x86_64', snapshot: 'snap-0a4c6e8b1d3f50792' },
  arm64: { id: 'ami-07d2b8e5a1c94f3b0', name: 'al2023-ami-2023.9.20261208.0-kernel-6.12-arm64', arch: 'arm64', snapshot: 'snap-0e2b4d6f8a1c37950' },
};

/** The error RunInstances returns when the image and the instance type disagree, or nothing. */
export function architectureError(type: InstanceType, ami: Ami): string | undefined {
  if (type.arch === ami.arch) return undefined;
  return `An error occurred (InvalidParameterValue) when calling the RunInstances operation: The architecture '${type.arch}' of the specified instance type does not match the architecture '${ami.arch}' of the specified AMI. Specify an instance type and an AMI that have matching architectures, and try again.`;
}

// --- Memory -------------------------------------------------------------------------------

/** Resident size of the orders-app JVM: -Xmx2g heap plus metaspace, threads and buffers. */
export const APP_RSS_GIB = 2.6;
/** The kernel, systemd, the SSM agent and dockerd. */
export const OS_RESERVED_GIB = 0.5;

export const fitsInMemory = (type: InstanceType) => type.memoryGiB - OS_RESERVED_GIB >= APP_RSS_GIB;

// --- User data and cloud-init -------------------------------------------------------------

export type UserDataKind = 'x-shellscript' | 'cloud-config' | 'x-not-multipart';

/** cloud-init looks only at the first bytes: `#!` is a script, `#cloud-config` is YAML, anything else is ignored. */
export function classifyUserData(userData: string): UserDataKind {
  if (userData.startsWith('#!')) return 'x-shellscript';
  if (userData.startsWith('#cloud-config')) return 'cloud-config';
  return 'x-not-multipart';
}

export const BOOTSTRAP_LINES = [
  '#!/bin/bash',
  'set -euo pipefail',
  'dnf install -y docker',
  'systemctl enable --now docker',
  `aws ecr get-login-password --region ${REGION} | docker login --username AWS --password-stdin ${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com`,
  `docker run -d --name orders-app --restart unless-stopped -p 8080:8080 ${IMAGE}`,
];

/** The bootstrap script as it should be. */
export const GOOD_USER_DATA = `${BOOTSTRAP_LINES.join('\n')}\n`;

export interface CloudInitRun {
  kind: UserDataKind;
  ran: boolean;
  /** What cloud-init writes to /var/log/cloud-init.log about user data. */
  log: string[];
}

const LOG_PREFIX = '2026-12-23 08:10:4';

export function runCloudInit(userData: string): CloudInitRun {
  const kind = classifyUserData(userData);
  const firstLine = userData.split('\n')[0] ?? '';
  const head = `${LOG_PREFIX}1,208 - util.py[DEBUG]: Read ${userData.length} bytes from /var/lib/cloud/instance/user-data.txt`;
  if (kind === 'x-not-multipart') {
    return {
      kind,
      ran: false,
      log: [head, `${LOG_PREFIX}1,512 - __init__.py[WARNING]: Unhandled non-multipart (text/x-not-multipart) userdata: 'b'${firstLine.slice(0, 40)}'...'`, `${LOG_PREFIX}3,077 - cc_scripts_user.py[DEBUG]: no scripts found in /var/lib/cloud/instance/scripts`],
    };
  }
  if (kind === 'cloud-config') {
    return { kind, ran: true, log: [head, `${LOG_PREFIX}1,530 - handlers.py[DEBUG]: start: init-network/consume-user-data: reading and applying user-data`, `${LOG_PREFIX}1,602 - __init__.py[DEBUG]: Calling handler CloudConfigPartHandler: [['text/cloud-config']]`] };
  }
  return {
    kind,
    ran: true,
    log: [head, `${LOG_PREFIX}1,530 - __init__.py[DEBUG]: Calling handler ShellScriptPartHandler: [['text/x-shellscript']] (text/x-shellscript, part-001, 3)`, `${LOG_PREFIX}3,077 - subp.py[DEBUG]: Running command ['/var/lib/cloud/instance/scripts/part-001'] with allowed return codes [0] (shell=False, capture=False)`],
  };
}

// --- Instance metadata service ------------------------------------------------------------

export type HttpTokens = 'optional' | 'required';

export interface MetadataOptions {
  httpTokens: HttpTokens;
  hopLimit: number;
}

/** `sdk` asks for an IMDSv2 token and falls back to IMDSv1 when none arrives; `curl` is a plain IMDSv1 GET. */
export type ImdsClient = 'sdk' | 'curl';

export type CredentialsVia = 'v2' | 'v1' | 'denied' | 'no-profile';

export interface CredentialsResult {
  /** Whether the token reply reached the client, when a token was asked for. */
  token?: 'received' | 'dropped';
  via: CredentialsVia;
  status: 200 | 401 | 404;
}

/** Pure: what a client `hops` IP hops away from IMDS ends up with. */
export function resolveCredentials(meta: MetadataOptions, profile: string | undefined, client: ImdsClient, hops: number): CredentialsResult {
  const token = client === 'sdk' ? (meta.hopLimit >= hops ? 'received' : 'dropped') : undefined;
  if (token === 'received') return profile ? { token, via: 'v2', status: 200 } : { token, via: 'no-profile', status: 404 };
  if (meta.httpTokens === 'required') return { ...(token ? { token } : {}), via: 'denied', status: 401 };
  return profile ? { ...(token ? { token } : {}), via: 'v1', status: 200 } : { ...(token ? { token } : {}), via: 'no-profile', status: 404 };
}

// --- Health checks and the Auto Scaling group ---------------------------------------------

export const BOOT = { kernel: 25, userData: 110, warmup: 45 } as const;
export const HEALTH = { interval: 15, healthyThreshold: 3, unhealthyThreshold: 2, path: '/healthz', port: 8080 } as const;

export type HealthCheckType = 'EC2' | 'ELB';

/** The moment the target group marks a target healthy: the first passing check after it is ready, plus the remaining threshold. */
export function healthyAt(readyAt: number): number {
  return Math.ceil(readyAt / HEALTH.interval) * HEALTH.interval + (HEALTH.healthyThreshold - 1) * HEALTH.interval;
}

export interface HealthVerdict {
  /** Seconds after launch when the target becomes healthy, if it ever does. */
  healthyAt?: number;
  /** Seconds after launch when the ASG terminates the instance, if it does. */
  replacedAt?: number;
}

export function judgeHealth(readyAt: number | undefined, grace: number, type: HealthCheckType): HealthVerdict {
  const healthy = readyAt === undefined ? undefined : healthyAt(readyAt);
  if (type === 'ELB' && (healthy === undefined || healthy > grace)) {
    const unhealthy = HEALTH.unhealthyThreshold * HEALTH.interval;
    return { replacedAt: Math.max(grace, unhealthy) };
  }
  return healthy === undefined ? {} : { healthyAt: healthy };
}

// --- Traces -------------------------------------------------------------------------------

export type NodeId = 'asg' | 'ec2' | 'imds' | 'instance' | 'app' | 'elb';

const LANES: NodeId[] = ['asg', 'ec2', 'imds', 'instance', 'app', 'elb'];

export interface FoundryStage {
  t: TraceBuilder;
  nodes: Set<NodeId>;
  /** Simulated clock at launch, in milliseconds. */
  launchedAt: number;
  hop(from: NodeId, to: NodeId, step: StepInput): void;
  local(node: NodeId, step: StepInput): void;
  /** The next step starts no earlier than `seconds` after launch. */
  until(seconds: number): void;
}

export interface StageInit {
  id: string;
  title: LocalizedText;
  nodes: NodeId[];
  instanceId: string;
  instanceType: string;
}

export function foundryStage(init: StageInit): FoundryStage {
  const present = new Set(init.nodes);
  const all: Record<NodeId, TraceNode> = {
    asg: { id: 'asg', kind: 'service', label: same('Auto Scaling group'), caption: ASG_NAME, position: { x: 0, y: 0 } },
    ec2: { id: 'ec2', kind: 'service', label: L('EC2 control plane', 'Control plane của EC2'), caption: `ec2.${REGION}.amazonaws.com`, position: { x: 0, y: 220 } },
    imds: { id: 'imds', kind: 'service', label: L('Instance metadata service', 'Dịch vụ metadata của instance'), caption: '169.254.169.254', position: { x: 300, y: 300 } },
    instance: { id: 'instance', kind: 'server', label: L('EC2 instance', 'EC2 instance'), caption: `${init.instanceId} · ${init.instanceType}`, position: { x: 300, y: 100 } },
    app: { id: 'app', kind: 'process', label: L('orders-app container', 'Container orders-app'), caption: 'docker0 · 172.17.0.2', position: { x: 600, y: 100 } },
    elb: { id: 'elb', kind: 'loadbalancer', label: L('Target group health checks', 'Health check của target group'), caption: `orders-tg · HTTP :${HEALTH.port}${HEALTH.path}`, position: { x: 900, y: 100 } },
  };
  const candidates: TraceLink[] = [
    { id: 'asg-ec2', a: 'asg', b: 'ec2', label: 'EC2 API', logical: true },
    { id: 'ec2-instance', a: 'ec2', b: 'instance', label: 'Nitro', logical: true },
    { id: 'instance-imds', a: 'instance', b: 'imds', label: 'HTTP 169.254.169.254:80' },
    { id: 'instance-app', a: 'instance', b: 'app', label: 'docker0 bridge' },
    { id: 'elb-app', a: 'elb', b: 'app', label: `HTTP :${HEALTH.port}` },
  ];
  const nodes = LANES.filter((id) => present.has(id)).map((id) => all[id]);
  const links = candidates.filter((link) => present.has(link.a as NodeId) && present.has(link.b as NodeId));
  const t = traceBuilder({ id: init.id, title: init.title, nodes, links, lanes: LANES.filter((id) => present.has(id)) });
  let delay = 0;
  const take = (step: StepInput): StepInput => {
    const wait = delay + (step.wait ?? 0);
    delay = 0;
    return wait > 0 ? { ...step, wait } : step;
  };
  const stage: FoundryStage = {
    t,
    nodes: present,
    launchedAt: 0,
    hop: (from, to, step) => void t.hop(from, to, take(step)),
    local: (node, step) => void t.local(node, take(step)),
    until: (seconds) => {
      delay = Math.max(0, stage.launchedAt + seconds * 1000 - t.now);
    },
  };
  return stage;
}

/** What a command printed, one row per line. */
export function terminalPanel(id: string, nodeId: NodeId, command: string, lines: string[]): StatePanel {
  return { id, nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: (lines.length ? lines : ['(no output)']).map((line) => [line]) };
}

export interface LaunchSpec {
  version: number;
  arch: Arch;
  instanceType: string;
  meta: MetadataOptions;
  profile?: string;
  market?: 'on-demand' | 'spot';
  instanceId: string;
  /** Size of an extra data volume kept on termination, in GiB. */
  dataVolume?: number;
}

/** The ASG asks EC2 for one instance; returns false if EC2 refuses. */
export function launch(stage: FoundryStage, spec: LaunchSpec): boolean {
  const type = instanceType(spec.instanceType);
  const ami = AMIS[spec.arch];
  const error = architectureError(type, ami);
  const packet: Packet = {
    id: 'run-instances',
    summary: `POST https://ec2.${REGION}.amazonaws.com/ Action=RunInstances`,
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        summary: 'Action=RunInstances',
        fields: [
          { name: 'LaunchTemplate', value: `${TEMPLATE_NAME}:${spec.version}` },
          { name: 'ImageId', value: `${ami.id} (${ami.name})` },
          { name: 'InstanceType', value: `${type.name} · ${type.arch} · ${type.vcpu} vCPU · ${type.memoryGiB} GiB` },
          { name: 'MetadataOptions', value: `HttpTokens=${spec.meta.httpTokens}, HttpPutResponseHopLimit=${spec.meta.hopLimit}` },
          { name: 'IamInstanceProfile', value: spec.profile ?? '(none)', note: L('An instance profile is the container that hands an IAM role to an instance. Without one, IMDS has no credentials to give out.', 'Instance profile là vỏ bọc trao một IAM role cho instance. Không có nó, IMDS không có credential nào để cấp.') },
          ...(spec.market === 'spot' ? [{ name: 'InstanceMarketOptions', value: 'MarketType=spot, SpotInstanceType=one-time' }] : []),
        ],
      },
    ],
  };
  stage.launchedAt = stage.t.now;
  stage.hop('asg', 'ec2', {
    title: same('RunInstances'),
    detail: say('Desired capacity is above the number of running instances, so the group launches one from launch template {lt} version {v}.', 'Desired capacity lớn hơn số instance đang chạy, nên group khởi chạy một instance từ launch template {lt} phiên bản {v}.', { lt: TEMPLATE_NAME, v: spec.version }),
    packet,
  });
  if (error) {
    stage.local('ec2', { status: 'error', title: same('InvalidParameterValue'), detail: say('EC2 rejects the request before placing anything: {error}', 'EC2 từ chối yêu cầu trước khi đặt bất cứ thứ gì: {error}', { error }) });
    stage.hop('ec2', 'asg', { status: 'error', title: L('Launch failed', 'Khởi chạy thất bại'), detail: L('The scaling activity fails and the group retries with backoff. No instance exists, so nothing else can happen.', 'Scaling activity thất bại và group thử lại với backoff. Không có instance nào tồn tại, nên chẳng gì khác có thể xảy ra.') });
    return false;
  }
  const rootVolume = (from: string) => `vol-0b3d5f7a9c1e24680 · gp3 8 GiB · 3000 IOPS · 125 MiB/s · ${from} ${ami.snapshot} · DeleteOnTermination=true`;
  const volumes: StatePanelRow[] = [
    { label: '/dev/xvda (root)', value: L(rootVolume('from'), rootVolume('từ')) },
    ...(spec.dataVolume ? [{ label: '/dev/sdf (data)', value: `vol-0f1e3d5c7b9a82460 · gp3 ${spec.dataVolume} GiB · DeleteOnTermination=false` }] : []),
    ...(type.instanceStoreGB ? [{ label: '/dev/nvme1n1 (instance store)', value: L(`${type.instanceStoreGB} GB NVMe SSD on the host · ephemeral`, `${type.instanceStoreGB} GB NVMe SSD trên host · tạm thời`) }] : []),
  ];
  stage.local('ec2', {
    duration: 1500,
    title: L('Placement and volumes', 'Đặt chỗ và tạo volume'),
    detail: say('EC2 picks a Nitro host with a free {type} slot in {az}, creates the root EBS volume from the AMI\'s snapshot and attaches it over the network. EBS volumes live apart from the host; local instance store, where a type has it, does not.', 'EC2 chọn một Nitro host còn chỗ cho {type} trong {az}, tạo root EBS volume từ snapshot của AMI và gắn nó qua mạng. EBS volume sống tách biệt với host; instance store cục bộ, ở loại instance có nó, thì không.', { type: type.name, az: `${REGION}a` }),
    state: [{ id: 'block-devices', nodeId: 'ec2', title: L('Block device mapping', 'Block device mapping'), rows: volumes }],
  });
  stage.hop('ec2', 'instance', {
    duration: BOOT.kernel * 1000,
    status: 'success',
    title: L('Power on and boot', 'Bật máy và khởi động'),
    detail: say('The instance goes from pending to running and Linux boots from the root volume. {arch} {type}, {vcpu} vCPU, {mem} GiB of memory.', 'Instance chuyển từ pending sang running và Linux khởi động từ root volume. {type} {arch}, {vcpu} vCPU, {mem} GiB bộ nhớ.', { arch: type.arch, type: type.name, vcpu: type.vcpu, mem: type.memoryGiB }),
    state: [{ id: 'instance-state', nodeId: 'instance', title: L('Instance', 'Instance'), rows: [{ label: 'InstanceId', value: spec.instanceId }, { label: 'State', value: 'running', changed: true }, { label: 'InstanceLifecycle', value: spec.market === 'spot' ? 'spot' : 'on-demand' }, { label: 'MetadataOptions', value: `HttpTokens=${spec.meta.httpTokens}, HttpPutResponseHopLimit=${spec.meta.hopLimit}` }] }],
  });
  return true;
}

/** cloud-init reads user data from IMDS and acts on it, or does not. */
export function bootUserData(stage: FoundryStage, userData: string, cutoff = Number.POSITIVE_INFINITY): CloudInitRun {
  const run = runCloudInit(userData);
  const elapsed = (stage.t.now - stage.launchedAt) / 1000;
  const full = run.ran ? BOOT.userData : 2;
  stage.local('instance', {
    duration: Math.max(1, Math.min(full, cutoff - elapsed) * 1000),
    status: run.ran ? 'success' : 'error',
    title: run.ran ? L('cloud-init runs the user data', 'cloud-init chạy user data') : L('cloud-init ignores the user data', 'cloud-init bỏ qua user data'),
    detail: run.ran
      ? L('The first line is `#!/bin/bash`, so cloud-init saves the user data as a script and runs it once, as root, late in the first boot: install Docker, log in to ECR, start the container.', 'Dòng đầu là `#!/bin/bash`, nên cloud-init lưu user data thành một script và chạy nó một lần, dưới quyền root, ở cuối lần khởi động đầu tiên: cài Docker, đăng nhập ECR, chạy container.')
      : L('The user data starts with neither `#!` nor `#cloud-config`. cloud-init logs a warning, runs nothing, and still reports the boot as done.', 'User data không bắt đầu bằng `#!` cũng không bằng `#cloud-config`. cloud-init ghi một cảnh báo, không chạy gì, và vẫn báo lần khởi động là hoàn tất.'),
    state: [{ id: 'cloud-init-log', nodeId: 'instance', title: same('/var/log/cloud-init.log'), columns: ['cloud-init'], rows: run.log.map((line) => [line]) }],
  });
  return run;
}

const TOKEN = 'AQAEAEm7xVZ3...';

const credentialsJson = (role: string) => [
  '{',
  '  "Code" : "Success",',
  '  "LastUpdated" : "2026-12-23T08:12:31Z",',
  '  "Type" : "AWS-HMAC",',
  '  "AccessKeyId" : "ASIA2XAMPLE4EC2RPLX",',
  '  "SecretAccessKey" : "wJalr...",',
  '  "Token" : "IQoJb3JpZ2luX2VjE...",',
  '  "Expiration" : "2026-12-23T14:38:09Z"',
  '}',
  `(role: ${role})`,
];

export function imdsPacket(id: string, method: 'PUT' | 'GET', path: string, headers: { name: string; value: string; note?: LocalizedText }[]): Packet {
  return { id, summary: `${method} http://169.254.169.254${path}`, tone: 'http', layers: [{ name: 'HTTP', summary: `${method} ${path}`, fields: [{ name: 'Host', value: '169.254.169.254' }, ...headers] }] };
}

/** Requests from `from` to IMDS, through the instance when the client is the container. */
export function toImds(stage: FoundryStage, from: 'app' | 'instance', step: StepInput): void {
  if (from === 'app') {
    stage.hop('app', 'instance', step);
    stage.hop('instance', 'imds', { duration: 1, title: step.title, detail: L('The host routes the packet from the bridge to the link-local address 169.254.169.254, which the Nitro card answers.', 'Host định tuyến gói tin từ bridge tới địa chỉ link-local 169.254.169.254, nơi Nitro card trả lời.') });
  } else stage.hop('instance', 'imds', step);
}

export function fromImds(stage: FoundryStage, to: 'app' | 'instance', step: StepInput): void {
  if (to === 'app') {
    stage.hop('imds', 'instance', { duration: 1, title: step.title, detail: L('The reply arrives at the host, which still has to forward it across docker0.', 'Phản hồi tới host, nơi còn phải chuyển nó qua docker0.') });
    stage.hop('instance', 'app', step);
  } else stage.hop('imds', 'instance', step);
}

/** An AWS SDK (or curl) fetches the role's credentials from IMDS. */
export function fetchCredentials(stage: FoundryStage, meta: MetadataOptions, profile: string | undefined, client: ImdsClient, from: 'app' | 'instance'): CredentialsResult {
  const hops = from === 'app' ? 2 : 1;
  const result = resolveCredentials(meta, profile, client, hops);
  let token = false;
  if (client === 'sdk') {
    toImds(stage, from, {
      title: same('PUT /latest/api/token'),
      detail: L('IMDSv2 starts with a PUT that asks for a session token. A PUT with this header cannot be forged through a typical SSRF bug or a misconfigured proxy, which is the point.', 'IMDSv2 bắt đầu bằng một PUT xin session token. Một PUT với header này không thể bị giả mạo qua một lỗi SSRF điển hình hay một proxy cấu hình sai, và đó chính là mục đích.'),
      packet: imdsPacket('token-put', 'PUT', '/latest/api/token', [{ name: 'X-aws-ec2-metadata-token-ttl-seconds', value: '21600' }]),
    });
    const ttl = { name: 'IP TTL', value: String(meta.hopLimit), note: L('IMDS sends the token reply with a TTL equal to HttpPutResponseHopLimit. Every router hop, including the host forwarding into docker0, subtracts one.', 'IMDS gửi phản hồi token với TTL bằng HttpPutResponseHopLimit. Mỗi chặng định tuyến, kể cả khi host chuyển gói vào docker0, trừ đi một.') };
    const reply: Packet = { id: 'token-reply', summary: 'HTTP/1.1 200 OK (token)', tone: 'http', layers: [{ name: 'IPv4', fields: [ttl] }, { name: 'HTTP', summary: '200 OK', fields: [{ name: 'X-aws-ec2-metadata-token-ttl-seconds', value: '21600' }, { name: 'Body', value: TOKEN }] }] };
    if (result.token === 'received') {
      fromImds(stage, from, { status: 'success', title: L('Token', 'Token'), detail: say('The reply left IMDS with TTL {ttl} and reached the client with TTL to spare.', 'Phản hồi rời IMDS với TTL {ttl} và tới được client mà vẫn còn dư TTL.', { ttl: meta.hopLimit }), packet: reply });
      token = true;
    } else {
      stage.hop('imds', 'instance', { duration: 1, title: L('Token', 'Token'), detail: say('The reply leaves IMDS with TTL {ttl}.', 'Phản hồi rời IMDS với TTL {ttl}.', { ttl: meta.hopLimit }), packet: reply });
      stage.local('instance', { status: 'dropped', title: L('TTL exceeded at the bridge', 'Hết TTL tại bridge'), detail: L('Forwarding into docker0 would take the TTL to 0, so the host kernel discards the reply. The container never sees its token; the SDK waits for its timeout.', 'Chuyển tiếp vào docker0 sẽ đưa TTL về 0, nên kernel của host huỷ phản hồi. Container không bao giờ thấy token của nó; SDK chờ tới khi hết thời gian.') });
    }
  }
  const listPath = '/latest/meta-data/iam/security-credentials/';
  const header = token ? [{ name: 'X-aws-ec2-metadata-token', value: TOKEN }] : [];
  toImds(stage, from, {
    ...(client === 'sdk' && !token ? { wait: 1000 } : {}),
    title: same(`GET ${listPath}${profile ? ROLE_NAME : ''}`),
    detail: token
      ? L('The credentials request carries the token. The SDK first lists the role name, then reads that role\'s credentials.', 'Yêu cầu credential mang theo token. SDK liệt kê tên role trước, rồi đọc credential của role đó.')
      : client === 'sdk'
        ? L('No token arrived within the 1-second timeout, so the SDK falls back to IMDSv1: the same GET without a token.', 'Không có token nào tới trong thời hạn 1 giây, nên SDK quay về IMDSv1: cùng GET đó nhưng không có token.')
        : L('A plain IMDSv1 GET, as old scripts and agents do it: no token header.', 'Một GET IMDSv1 thuần, như các script và agent cũ vẫn làm: không có header token.'),
    packet: imdsPacket('credentials-get', 'GET', `${listPath}${profile ? ROLE_NAME : ''}`, header),
  });
  const answer: Record<CredentialsResult['via'], { title: LocalizedText; detail: LocalizedText; lines: string[] }> = {
    v2: { title: same('200 OK'), detail: L('Temporary credentials for the instance\'s role, rotated by EC2 before they expire.', 'Credential tạm thời của role gắn với instance, được EC2 xoay vòng trước khi hết hạn.'), lines: credentialsJson(ROLE_NAME) },
    v1: { title: same('200 OK'), detail: L('IMDSv1 answers because HttpTokens is optional. It works, and so would the same request relayed by an SSRF bug in the app.', 'IMDSv1 trả lời vì HttpTokens đang là optional. Nó chạy được, và một yêu cầu y hệt được chuyển tiếp qua lỗi SSRF trong ứng dụng cũng sẽ chạy được.'), lines: credentialsJson(ROLE_NAME) },
    denied: { title: same('401 Unauthorized'), detail: L('HttpTokens is required, so IMDS refuses every request without a valid token. With no token and no fallback left, the client has no credentials.', 'HttpTokens là required, nên IMDS từ chối mọi yêu cầu không có token hợp lệ. Không có token và hết đường lùi, client không có credential nào.'), lines: ['HTTP/1.1 401 Unauthorized', 'Content-Length: 0'] },
    'no-profile': { title: same('404 Not Found'), detail: L('The instance has no instance profile, so there is no role and nothing under iam/security-credentials/.', 'Instance không có instance profile, nên không có role nào và không có gì dưới iam/security-credentials/.'), lines: ['HTTP/1.1 404 Not Found', '<title>404 - Not Found</title>'] },
  };
  const shown = answer[result.via];
  fromImds(stage, from, {
    status: result.status === 200 ? 'success' : 'error',
    title: shown.title,
    detail: shown.detail,
    state: [terminalPanel('imds-reply', from, `curl -s http://169.254.169.254${listPath}${profile ? ROLE_NAME : ''}`, shown.lines)],
  });
  return result;
}

export interface Lifecycle {
  launched: boolean;
  cloudInit?: CloudInitRun;
  credentials?: CredentialsResult;
  /** Seconds after launch when /healthz first answers 200. */
  readyAt?: number;
  oom: boolean;
  verdict: HealthVerdict;
}

export interface LifecycleSpec extends LaunchSpec {
  userData: string;
  grace: number;
  healthCheck: HealthCheckType;
  /** Whether the app needs role credentials to start. */
  needsCredentials: boolean;
}

/**
 * Launch, boot, user data, credentials, warm-up and health checks, in the
 * order they happen. When the ASG gives up on the instance, later steps are
 * never played.
 */
export function lifecycle(stage: FoundryStage, spec: LifecycleSpec): Lifecycle {
  if (!launch(stage, spec)) return { launched: false, oom: false, verdict: {} };
  const type = instanceType(spec.instanceType);
  const cloudInit = runCloudInit(spec.userData);
  const startAt = BOOT.kernel + BOOT.userData;
  const credentials = cloudInit.ran && spec.needsCredentials ? resolveCredentials(spec.meta, spec.profile, 'sdk', 2) : undefined;
  const credentialsOk = !spec.needsCredentials || credentials?.via === 'v2' || credentials?.via === 'v1';
  const oom = cloudInit.ran && credentialsOk && !fitsInMemory(type);
  const readyAt = cloudInit.ran && credentialsOk && !oom ? startAt + BOOT.warmup : undefined;
  const verdict = judgeHealth(readyAt, spec.grace, spec.healthCheck);
  const cut = verdict.replacedAt ?? Number.POSITIVE_INFINITY;
  const alive = (at: number) => at < cut;

  stage.t.phase(L('First boot', 'Lần khởi động đầu tiên'));
  if (alive(BOOT.kernel)) bootUserData(stage, spec.userData, cut);
  if (cloudInit.ran && alive(startAt)) {
    stage.until(startAt);
    stage.hop('instance', 'app', { title: same('docker run orders-app'), detail: say('The script\'s last line starts the container from {image}, publishing port 8080.', 'Dòng cuối của script chạy container từ {image}, mở cổng 8080.', { image: IMAGE }) });
    if (spec.needsCredentials) {
      stage.t.phase(L('Role credentials', 'Credential của role'));
      fetchCredentials(stage, spec.meta, spec.profile, 'sdk', 'app');
      if (!credentialsOk) {
        stage.local('app', { status: 'error', title: L('App exits', 'Ứng dụng thoát'), detail: L('orders-app reads its configuration from S3 at startup. Without credentials the SDK throws `Unable to load AWS credentials from any provider in the chain` and the process exits with code 1; Docker restarts it, and it fails again.', 'orders-app đọc cấu hình từ S3 khi khởi động. Không có credential, SDK ném `Unable to load AWS credentials from any provider in the chain` và tiến trình thoát với mã 1; Docker khởi động lại nó, và nó lại thất bại.') });
      }
    }
    if (credentialsOk) {
      stage.t.phase(L('Warm-up', 'Khởi động ứng dụng'));
      if (oom) {
        stage.local('instance', {
          status: 'error',
          title: L('Out of memory', 'Hết bộ nhớ'),
          detail: say('The JVM grows towards {rss} GiB resident, but a {type} has {mem} GiB and the OS needs about {os} GiB. The kernel\'s OOM killer ends java; Docker restarts it into the same wall.', 'JVM tăng dần tới khoảng {rss} GiB bộ nhớ thường trú, nhưng {type} chỉ có {mem} GiB và hệ điều hành cần khoảng {os} GiB. OOM killer của kernel kết liễu java; Docker khởi động lại nó và nó lại đâm vào cùng bức tường đó.', { rss: APP_RSS_GIB, type: type.name, mem: type.memoryGiB, os: OS_RESERVED_GIB }),
          state: [terminalPanel('dmesg', 'instance', 'sudo dmesg | grep -i oom', ['[  171.402113] Out of memory: Killed process 4127 (java) total-vm:4815232kB, anon-rss:812344kB, file-rss:0kB, shmem-rss:0kB, UID:0 pgtables:2248kB oom_score_adj:0'])],
        });
      } else if (readyAt !== undefined && alive(readyAt)) {
        stage.local('app', { duration: BOOT.warmup * 1000, status: 'success', title: L('Ready', 'Sẵn sàng'), detail: say('The JVM warms up and `GET /healthz` starts returning 200, {s} s after launch.', 'JVM khởi động xong và `GET /healthz` bắt đầu trả về 200, {s} giây sau khi khởi chạy.', { s: readyAt }) });
      }
    }
  }
  stage.t.phase(L('Health checks', 'Health check'));
  health(stage, readyAt, verdict, spec);
  stage.t.phase(undefined);
  return { launched: true, cloudInit, ...(credentials ? { credentials } : {}), ...(readyAt !== undefined ? { readyAt } : {}), oom, verdict };
}

function health(stage: FoundryStage, readyAt: number | undefined, verdict: HealthVerdict, spec: LifecycleSpec): void {
  const failAt = HEALTH.unhealthyThreshold * HEALTH.interval;
  if (verdict.healthyAt !== undefined) {
    const first = verdict.healthyAt - (HEALTH.healthyThreshold - 1) * HEALTH.interval;
    stage.until(first);
    stage.hop('elb', 'app', { duration: 2, title: same(`GET ${HEALTH.path}`), detail: say('A check every {i} s; the target needs {n} passes in a row to be healthy.', 'Mỗi {i} giây một lần kiểm tra; target cần {n} lần đạt liên tiếp để được coi là healthy.', { i: HEALTH.interval, n: HEALTH.healthyThreshold }) });
    stage.hop('app', 'elb', { duration: 2, status: 'success', title: same('200 OK'), detail: L('The app answers.', 'Ứng dụng trả lời.') });
    stage.until(verdict.healthyAt);
    stage.local('elb', { status: 'success', title: L('Target healthy', 'Target healthy'), detail: say('{n} passing checks in a row, {s} s after launch. The load balancer starts sending it traffic.', '{n} lần kiểm tra đạt liên tiếp, {s} giây sau khi khởi chạy. Load balancer bắt đầu chuyển lưu lượng tới nó.', { n: HEALTH.healthyThreshold, s: verdict.healthyAt }) });
  } else {
    stage.until(Math.min(failAt, verdict.replacedAt ?? failAt));
    stage.hop('elb', 'app', { duration: 2, status: 'error', title: same(`GET ${HEALTH.path}`), detail: L('Nothing listens on port 8080 yet, so the connection is refused. After 2 failed checks in a row the target is unhealthy.', 'Chưa có gì lắng nghe ở cổng 8080, nên kết nối bị từ chối. Sau 2 lần kiểm tra thất bại liên tiếp, target bị coi là unhealthy.') });
    stage.local('elb', { status: 'error', title: L('Target unhealthy', 'Target unhealthy'), detail: L('Reason Target.FailedHealthChecks. The load balancer sends it no traffic.', 'Lý do Target.FailedHealthChecks. Load balancer không gửi lưu lượng nào tới nó.') });
  }
  if (verdict.replacedAt !== undefined) {
    stage.until(verdict.replacedAt);
    stage.local('asg', {
      status: 'error',
      title: L('Unhealthy after the grace period', 'Unhealthy sau grace period'),
      detail: readyAt !== undefined
        ? say('The app would have been healthy at {h} s, but the grace period ended at {g} s and the group trusts the ELB verdict from then on.', 'Ứng dụng lẽ ra healthy ở giây {h}, nhưng grace period kết thúc ở giây {g} và từ đó group tin vào phán quyết của ELB.', { h: healthyAt(readyAt), g: spec.grace })
        : say('The grace period of {g} s is over and the target is still unhealthy.', 'Grace period {g} giây đã hết mà target vẫn unhealthy.', { g: spec.grace }),
    });
    stage.hop('asg', 'ec2', { status: 'error', title: same('TerminateInstanceInAutoScalingGroup'), detail: say('"an instance was taken out of service in response to an ELB system health check failure." The group terminates {id} and launches a replacement, which goes through exactly the same boot.', '"an instance was taken out of service in response to an ELB system health check failure." Group kết thúc {id} và khởi chạy một instance thay thế, vốn sẽ đi qua đúng quá trình khởi động như vậy.', { id: spec.instanceId }) });
  } else {
    stage.until(spec.grace);
    stage.local('asg', {
      status: verdict.healthyAt !== undefined ? 'success' : 'info',
      title: same('InService'),
      detail: spec.healthCheck === 'EC2'
        ? L('With EC2 health checks the group only asks whether the VM passes its status checks. It does, so the instance stays InService whatever the app is doing.', 'Với EC2 health check, group chỉ hỏi máy ảo có qua status check hay không. Nó qua, nên instance vẫn InService bất kể ứng dụng đang làm gì.')
        : L('The target was healthy before the grace period ended. From now on the group replaces the instance whenever the load balancer marks it unhealthy.', 'Target đã healthy trước khi grace period kết thúc. Từ giờ group sẽ thay instance bất cứ khi nào load balancer đánh dấu nó unhealthy.'),
    });
  }
}

export function finish(stage: FoundryStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}
