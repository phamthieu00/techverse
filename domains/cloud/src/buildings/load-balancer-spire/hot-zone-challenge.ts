import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { ACCOUNT, REGION } from './spire';

/**
 * Challenge: a Network Load Balancer passes partner TLS (mutual TLS, so the
 * app terminates it) straight to a four-instance Auto Scaling group in three
 * zones. The group balances its instances 2/1/1, cross-zone load balancing is
 * off (the NLB default), and each NLB node only sends to targets in its own
 * zone: the two lone instances get twice the load of the others.
 *
 * In this model partners spread their connections evenly over the three NLB
 * addresses, every connection carries the same load, and an instance is
 * overloaded above 75 % CPU.
 */

export const AZS = [`${REGION}a`, `${REGION}b`, `${REGION}c`] as const;
export type Az = (typeof AZS)[number];

const NLB_NAME = 'quotes-nlb';
const NLB_ID = `net/${NLB_NAME}/7f3a9c2e1b4d6085`;
const NLB_DNS = `${NLB_NAME}-7f3a9c2e1b4d6085.elb.${REGION}.amazonaws.com`;
const NLB_ARN = `arn:aws:elasticloadbalancing:${REGION}:${ACCOUNT}:loadbalancer/${NLB_ID}`;
const ASG = 'quotes-asg';
const NODE_IPS: Record<Az, string> = { [`${REGION}a`]: '52.49.113.20', [`${REGION}b`]: '34.250.61.8', [`${REGION}c`]: '54.75.208.143' } as Record<Az, string>;

/** Requests per second from all partners, and what one instance handles at 100 % CPU. */
export const LOAD = { rps: 2400, capacity: 900, overloaded: 75 } as const;
const FLOWS_PER_5_MIN = 36_000;

export interface Target {
  id: string;
  az: Az;
  ip: string;
}

const IDS = ['i-0b7d9f1a3c5e72846', 'i-04c6e8a0b2d4f1937', 'i-0e1a3c5b7d9f20684', 'i-09f2b4d6e8a0c3571', 'i-02d4f6b8a0c1e3958'];
const SUBNET: Record<Az, number> = { [`${REGION}a`]: 1, [`${REGION}b`]: 2, [`${REGION}c`]: 3 } as Record<Az, number>;

/** The group spreads instances over its zones in turn: 4 → a, b, c, a. */
export function placeInstances(desired: number): Target[] {
  return Array.from({ length: desired }, (_, index) => {
    const az = AZS[index % AZS.length] ?? AZS[0];
    return { id: IDS[index] ?? `i-0${index}`, az, ip: `10.20.${SUBNET[az]}.${41 + Math.floor(index / AZS.length) * 10}` };
  });
}

/** Each NLB node gets an equal share of new flows; without cross-zone it only uses targets in its own zone. */
export function shares(targets: Target[], crossZone: boolean): Map<string, number> {
  const result = new Map<string, number>();
  if (crossZone) {
    targets.forEach((target) => result.set(target.id, 1 / targets.length));
    return result;
  }
  const zones = AZS.filter((az) => targets.some((target) => target.az === az));
  zones.forEach((az) => {
    const local = targets.filter((target) => target.az === az);
    local.forEach((target) => result.set(target.id, 1 / zones.length / local.length));
  });
  return result;
}

export const cpu = (share: number) => Math.round(((share * LOAD.rps) / LOAD.capacity) * 1000) / 10;

type FixId = 'cross-zone' | 'scale-5' | 'lor' | 'stickiness' | 'proxy-protocol';

interface Setup {
  desired: number;
  crossZone: boolean;
  proxyProtocol: boolean;
  stickiness: boolean;
}

function setup(fix?: FixId): Setup {
  return { desired: fix === 'scale-5' ? 5 : 4, crossZone: fix === 'cross-zone', proxyProtocol: fix === 'proxy-protocol', stickiness: fix === 'stickiness' };
}

interface Model {
  setup: Setup;
  targets: Target[];
  load: { target: Target; share: number; cpu: number }[];
  broken: boolean;
  hottest: number;
}

function model(fix?: FixId): Model {
  const s = setup(fix);
  const targets = placeInstances(s.desired);
  const split = shares(targets, s.crossZone);
  const load = targets.map((target) => {
    const share = split.get(target.id) ?? 0;
    return { target, share, cpu: s.proxyProtocol ? 3 : cpu(share) };
  });
  return { setup: s, targets, load, broken: s.proxyProtocol, hottest: Math.max(...load.map((entry) => entry.cpu)) };
}

const percent = (share: number) => `${Math.round(share * 1000) / 10} %`;

function run(fix?: FixId): Trace {
  const m = model(fix);
  const nodeId = (az: Az) => `nlb-${az.slice(-1)}`;
  const nodes: TraceNode[] = [
    { id: 'partners', kind: 'client', label: L('Partner systems', 'Hệ thống của đối tác'), caption: L('mTLS clients', 'client mTLS'), position: { x: 0, y: 200 } },
    ...AZS.map((az, index): TraceNode => ({ id: nodeId(az), kind: 'loadbalancer', label: say('NLB node in {az}', 'Node NLB ở {az}', { az }), caption: `${NODE_IPS[az]} · TCP :443`, position: { x: 300, y: 60 + index * 150 } })),
    ...m.targets.map((target, index): TraceNode => ({ id: target.id, kind: 'server', label: say('Instance in {az}', 'Instance ở {az}', { az: target.az }), caption: `${target.id} · ${target.ip}:8443`, position: { x: 620, y: 20 + index * 95 } })),
  ];
  const links: TraceLink[] = [
    ...AZS.map((az): TraceLink => ({ id: `partners-${nodeId(az)}`, a: 'partners', b: nodeId(az), label: NODE_IPS[az] })),
    ...AZS.flatMap((az) => m.targets.filter((target) => m.setup.crossZone || target.az === az).map((target): TraceLink => ({ id: `${nodeId(az)}-${target.id}`, a: nodeId(az), b: target.id, label: target.az === az ? L('same zone', 'cùng zone') : 'cross-zone', ...(target.az === az ? {} : { logical: true }) }))),
  ];
  const t = traceBuilder({ id: fix ? `cloud-lb-hot-zone-${fix}` : 'cloud-lb-hot-zone', title: L('Partner traffic through quotes-nlb', 'Lưu lượng đối tác qua quotes-nlb'), nodes, links, lanes: ['partners', ...AZS.map(nodeId), ...m.targets.map((target) => target.id)] });

  t.phase(L('DNS', 'DNS'));
  t.local('partners', {
    title: same(`dig +short ${NLB_DNS}`),
    detail: L('The NLB name resolves to one static address per enabled zone. Partners connect to whichever they get, so each node receives about a third of the new connections.', 'Tên NLB phân giải ra mỗi zone đang bật một địa chỉ tĩnh. Đối tác kết nối tới địa chỉ nào họ nhận được, nên mỗi node nhận khoảng một phần ba kết nối mới.'),
  });
  t.phase(L('New connections', 'Kết nối mới'));
  AZS.forEach((az) => {
    const local = m.load.filter((entry) => m.setup.crossZone || entry.target.az === az);
    t.hop('partners', nodeId(az), { title: same('SYN → :443'), detail: say('A third of the flows arrive at the node in {az}.', 'Một phần ba số flow tới node ở {az}.', { az }) });
    local.forEach((entry) => {
      t.hop(nodeId(az), entry.target.id, {
        status: m.broken ? 'error' : 'delivered',
        title: m.broken ? same('PROXY v2 header + ClientHello') : same('ClientHello (TLS passthrough)'),
        detail: m.broken
          ? L('The target now receives a binary proxy protocol v2 header before the TLS bytes. The app does not parse it and fails the handshake: `tls: first record does not look like a TLS handshake`.', 'Target giờ nhận một header proxy protocol v2 dạng nhị phân trước các byte TLS. Ứng dụng không phân tích nó và handshake thất bại: `tls: first record does not look like a TLS handshake`.')
          : m.setup.crossZone
            ? say('With cross-zone on, this node spreads its flows over all {n} healthy targets.', 'Khi bật cross-zone, node này rải flow của nó cho cả {n} target healthy.', { n: m.targets.length })
            : say('Cross-zone is off: this node only knows the {n} target(s) in its own zone.', 'Cross-zone đang tắt: node này chỉ biết {n} target trong chính zone của nó.', { n: local.length }),
      });
    });
  });
  t.phase(L('Load per instance', 'Tải trên từng instance'));
  m.load.forEach((entry) => {
    const hot = entry.cpu > LOAD.overloaded;
    t.local(entry.target.id, {
      status: m.broken ? 'error' : hot ? 'error' : 'success',
      title: m.broken ? L('Handshakes failing', 'Handshake thất bại') : say('{share} of traffic · CPU {cpu} %', '{share} lưu lượng · CPU {cpu} %', { share: percent(entry.share), cpu: entry.cpu }),
      detail: m.broken
        ? L('Every partner connection fails; the instance is idle.', 'Mọi kết nối của đối tác đều thất bại; instance ngồi không.')
        : hot
          ? L('Above 75 % CPU, request queues grow and partner calls time out at p99.', 'Trên 75 % CPU, hàng đợi yêu cầu dài ra và lời gọi của đối tác bị timeout ở p99.')
          : L('Comfortable headroom.', 'Còn dư tải thoải mái.'),
    });
  });
  t.phase(undefined);
  const ok = !m.broken && m.hottest <= LOAD.overloaded;
  return t.build(
    {
      ok,
      code: m.broken ? 'handshake-failed' : ok ? 'balanced' : 'hot-zone',
      summary: m.broken
        ? L('Every partner connection now fails during the TLS handshake.', 'Giờ mọi kết nối của đối tác đều thất bại trong lúc TLS handshake.')
        : ok
          ? say('Every instance carries an equal share; the hottest runs at {cpu} % CPU.', 'Mỗi instance gánh một phần bằng nhau; instance nóng nhất chạy ở {cpu} % CPU.', { cpu: m.hottest })
          : say('The hottest instance runs at {cpu} % CPU while others idle below half: zones, not instances, get equal shares.', 'Instance nóng nhất chạy ở {cpu} % CPU trong khi các instance khác chưa tới một nửa: chia đều theo zone chứ không theo instance.', { cpu: m.hottest }),
    },
    { crossZone: m.setup.crossZone, instances: m.targets.length, hottest: m.hottest, broken: m.broken },
  );
}

// --- Diagnostics -------------------------------------------------------------------------------

const broken = () => model();

function asgInstances(): string {
  return broken()
    .targets.map((target) => `${target.id}\t${target.az}\tInService\tHealthy`)
    .join('\n');
}

function targetHealthOutput(): string {
  return broken()
    .targets.map((target) => `${target.id}\t8443\thealthy`)
    .join('\n');
}

function cpuOutput(): string {
  return broken()
    .load.map((entry) => `${entry.target.id}\t${entry.target.az}\t${entry.cpu.toFixed(1)}`)
    .join('\n');
}

function digOutput(): string {
  return AZS.map((az) => NODE_IPS[az]).join('\n');
}

function flowsOutput(): string {
  const zones = new Set(broken().targets.map((target) => target.az));
  return AZS.filter((az) => zones.has(az))
    .map((az) => `${az}\t${Math.round(FLOWS_PER_5_MIN / zones.size)}`)
    .join('\n');
}

function attributesOutput(): string {
  return ['[', '    {', '        "Key": "load_balancing.cross_zone.enabled",', `        "Value": "${broken().setup.crossZone}"`, '    }', ']'].join('\n');
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'cross-zone': L(
    'Each NLB node now spreads its flows over all four targets, so each instance gets 25 % and runs at about 67 % CPU. Remember the cost: on an NLB, traffic that crosses zones is charged as inter-AZ data transfer, unlike on an ALB.',
    'Mỗi node NLB giờ rải flow của nó cho cả bốn target, nên mỗi instance nhận 25 % và chạy ở khoảng 67 % CPU. Hãy nhớ chi phí: với NLB, lưu lượng đi qua zone khác bị tính phí truyền dữ liệu giữa các AZ, khác với ALB.',
  ),
  'scale-5': L(
    'The group places the fifth instance in eu-west-1b, so zones a and b now have two instances each and eu-west-1c still has one. That instance still gets a third of all traffic, at about 89 % CPU. More instances only help when every zone has the same number.',
    'Group đặt instance thứ năm vào eu-west-1b, nên zone a và b giờ có hai instance mỗi zone còn eu-west-1c vẫn chỉ một. Instance đó vẫn nhận một phần ba toàn bộ lưu lượng, ở khoảng 89 % CPU. Thêm instance chỉ có ích khi mọi zone có số instance bằng nhau.',
  ),
  lor: L(
    'The API refuses it. `load_balancing.algorithm.type` with least outstanding requests is an attribute of ALB target groups, which see HTTP requests. An NLB target group sees TCP flows and picks a target with a flow hash; nothing about it changes which zone a flow lands in.',
    'API từ chối thay đổi này. `load_balancing.algorithm.type` với least outstanding requests là thuộc tính của target group ALB, vốn nhìn thấy yêu cầu HTTP. Target group của NLB nhìn thấy flow TCP và chọn target bằng flow hash; không gì trong đó thay đổi việc flow rơi vào zone nào.',
  ),
  stickiness: L(
    'Source-IP stickiness only decides which target inside the node\'s choice a client keeps returning to. The node in eu-west-1c still has one target and a third of the flows, so that instance stays at 89 % CPU. With partners behind a few NAT addresses, stickiness can even pin a big partner to one instance.',
    'Stickiness theo IP nguồn chỉ quyết định client quay lại target nào trong số target mà node có thể chọn. Node ở eu-west-1c vẫn chỉ có một target và một phần ba số flow, nên instance đó vẫn ở 89 % CPU. Khi đối tác nằm sau vài địa chỉ NAT, stickiness thậm chí có thể ghim một đối tác lớn vào một instance.',
  ),
  'proxy-protocol': L(
    'Every partner connection now fails. Proxy protocol v2 prepends a binary header to each connection, and the app expects a TLS ClientHello as its first bytes. It also changes nothing about the distribution: with instance targets the NLB already preserves the client\'s IP.',
    'Giờ mọi kết nối của đối tác đều thất bại. Proxy protocol v2 chèn một header nhị phân vào đầu mỗi kết nối, trong khi ứng dụng chờ ClientHello của TLS là những byte đầu tiên. Nó cũng không thay đổi gì về phân bố tải: với target kiểu instance, NLB vốn đã giữ nguyên IP của client.',
  ),
};

export const hotZoneChallenge: ChallengeDefinition = {
  brief: L(
    `Partners call the quotes API over mutual TLS through the Network Load Balancer ${NLB_NAME}, which passes TCP 443 straight to port 8443 on the instances of the Auto Scaling group ${ASG}. The group spans three zones in eu-west-1 with a desired capacity of 4, and every target is healthy. Since the move from three to four instances, two instances run near 90 % CPU and p99 latency is above 2 s for most partner calls, while the other two sit below half load. Average CPU across the group is a comfortable 67 %, so the scaling policy sees no reason to act.`,
    `Đối tác gọi quotes API qua mutual TLS thông qua Network Load Balancer ${NLB_NAME}, vốn chuyển thẳng TCP 443 tới cổng 8443 trên các instance của Auto Scaling group ${ASG}. Group trải trên ba zone ở eu-west-1 với desired capacity là 4, và target nào cũng healthy. Từ khi tăng từ ba lên bốn instance, hai instance chạy gần 90 % CPU và p99 latency vượt 2 giây cho phần lớn lời gọi của đối tác, trong khi hai instance còn lại chưa tới nửa tải. CPU trung bình của group là 67 %, khá dễ chịu, nên scaling policy không thấy lý do gì để hành động.`,
  ),
  objective: L(
    'No instance above 75 % CPU and every partner connection succeeding, without adding instances.',
    'Không instance nào vượt 75 % CPU và mọi kết nối của đối tác đều thành công, mà không thêm instance.',
  ),
  symptom: () => run(),
  diagnostics: [
    { id: 'instances', label: L('Where the group\'s instances are', 'Các instance của group nằm ở đâu'), command: `aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names ${ASG} --query 'AutoScalingGroups[0].Instances[*].[InstanceId,AvailabilityZone,LifecycleState,HealthStatus]' --output text`, run: asgInstances },
    { id: 'target-health', label: L('Target health', 'Sức khoẻ target'), command: "aws elbv2 describe-target-health --target-group-arn $TG --query 'TargetHealthDescriptions[*].[Target.Id,Target.Port,TargetHealth.State]' --output text", run: targetHealthOutput },
    { id: 'cpu', label: L('Average CPU per instance, last 5 minutes', 'CPU trung bình từng instance, 5 phút gần nhất'), command: "for i in $IDS; do echo \"$i $(aws ec2 describe-instances --instance-ids $i --query 'Reservations[0].Instances[0].Placement.AvailabilityZone' --output text) $(aws cloudwatch get-metric-statistics --namespace AWS/EC2 --metric-name CPUUtilization --dimensions Name=InstanceId,Value=$i --start-time $(date -u -d '-5 min' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 300 --statistics Average --query 'Datapoints[0].Average' --output text)\"; done", run: cpuOutput },
    { id: 'dns', label: L('What the NLB name resolves to', 'Tên NLB phân giải ra gì'), command: `dig +short ${NLB_DNS}`, run: digOutput },
    { id: 'flows', label: L('New flows per NLB zone, last 5 minutes', 'Flow mới theo từng zone của NLB, 5 phút gần nhất'), command: `for az in ${AZS.join(' ')}; do echo "$az $(aws cloudwatch get-metric-statistics --namespace AWS/NetworkELB --metric-name NewFlowCount --dimensions Name=LoadBalancer,Value=${NLB_ID} Name=AvailabilityZone,Value=$az --start-time $(date -u -d '-5 min' +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 300 --statistics Sum --query 'Datapoints[0].Sum' --output text)"; done`, run: flowsOutput },
    { id: 'attributes', label: L('The load balancer\'s cross-zone attribute', 'Thuộc tính cross-zone của load balancer'), command: `aws elbv2 describe-load-balancer-attributes --load-balancer-arn ${NLB_ARN} --query "Attributes[?Key=='load_balancing.cross_zone.enabled']"`, run: attributesOutput },
  ],
  fixes: [
    { id: 'scale-5', label: L('Raise the group\'s desired capacity from 4 to 5', 'Tăng desired capacity của group từ 4 lên 5') },
    { id: 'lor', label: L('Set the target group\'s `load_balancing.algorithm.type` to `least_outstanding_requests`', 'Đặt `load_balancing.algorithm.type` của target group thành `least_outstanding_requests`') },
    { id: 'stickiness', label: L('Turn on `stickiness.enabled` with `stickiness.type=source_ip` on the target group', 'Bật `stickiness.enabled` với `stickiness.type=source_ip` trên target group') },
    { id: 'proxy-protocol', label: L('Turn on `proxy_protocol_v2.enabled` on the target group', 'Bật `proxy_protocol_v2.enabled` trên target group') },
    { id: 'cross-zone', label: L('Set `load_balancing.cross_zone.enabled=true` on the load balancer', 'Đặt `load_balancing.cross_zone.enabled=true` trên load balancer') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The targets are all healthy and the group has enough capacity on average. Find out what the two hot instances have in common.', 'Mọi target đều healthy và trung bình group có đủ năng lực. Hãy tìm xem hai instance nóng có điểm gì chung.'),
    L('Compare how flows split across the NLB\'s zones with how instances are spread across the same zones.', 'So sánh cách flow chia ra giữa các zone của NLB với cách các instance trải ra trên cùng những zone đó.'),
    L('An NLB node sends traffic only to targets in its own zone unless one attribute says otherwise, and on an NLB that attribute is off by default.', 'Một node NLB chỉ gửi lưu lượng tới target trong chính zone của nó, trừ khi một thuộc tính nói khác đi, và trên NLB thuộc tính đó mặc định tắt.'),
  ],
  solution: L(
    'Every NLB node gets an equal share of new flows, because partners spread over its three addresses. With cross-zone load balancing off, which is the default for a Network Load Balancer, each node forwards only to targets in its own zone. Four instances across three zones are placed 2/1/1, so the two instances in eu-west-1a share a third of the traffic while the lone instances in eu-west-1b and eu-west-1c each carry a full third: 33 % against 17 %, about 89 % CPU against 44 %. Group-wide CPU looks fine, so scaling never triggers. Turning on `load_balancing.cross_zone.enabled` lets every node use every healthy target, 25 % each. A fifth instance leaves the zones uneven (2/2/1), least outstanding requests exists only for ALB target groups, source-IP stickiness does not change the per-zone split, and proxy protocol v2 breaks an app that does not expect it. The alternative is to keep instance counts equal per zone (3 or 6 here) and accept less flexibility; cross-zone costs inter-AZ data transfer on an NLB.',
    'Mỗi node NLB nhận một phần bằng nhau trong số flow mới, vì đối tác rải đều trên ba địa chỉ của nó. Khi cân bằng tải giữa các zone tắt, vốn là mặc định của Network Load Balancer, mỗi node chỉ chuyển tiếp tới target trong zone của mình. Bốn instance trên ba zone được đặt theo kiểu 2/1/1, nên hai instance ở eu-west-1a chia nhau một phần ba lưu lượng còn instance đơn lẻ ở eu-west-1b và eu-west-1c mỗi cái gánh trọn một phần ba: 33 % so với 17 %, khoảng 89 % CPU so với 44 %. CPU toàn group trông vẫn ổn, nên scaling không bao giờ kích hoạt. Bật `load_balancing.cross_zone.enabled` cho phép mọi node dùng mọi target healthy, mỗi cái 25 %. Instance thứ năm để các zone vẫn lệch nhau (2/2/1), least outstanding requests chỉ có ở target group của ALB, stickiness theo IP nguồn không thay đổi cách chia theo zone, còn proxy protocol v2 làm hỏng một ứng dụng không chờ nó. Cách khác là giữ số instance bằng nhau ở mỗi zone (ở đây là 3 hoặc 6) và chấp nhận kém linh hoạt hơn; cross-zone trên NLB tốn phí truyền dữ liệu giữa các AZ.',
  ),
};
