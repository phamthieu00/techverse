import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Label, StatePanel, Trace, TraceNode } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage, REGION, terminal, usd } from './observatory';
import { COMMITTED, crossZoneCost, DAYS_PER_MONTH, HOURS_PER_MONTH, INSTANCES, PRICE } from './prices';

/**
 * Challenge: image workers moved from public to private subnets on 1 December.
 * The VPC has a gateway endpoint for S3, but it is associated with the route
 * table of one zone only. The other two zones follow 0.0.0.0/0 to the single
 * NAT gateway, so their S3 traffic pays NAT processing, and crosses a zone on
 * the way. The route is right for the network and wrong for the bill.
 */

type FixId = 'savings-plan' | 'nat-per-zone' | 'interface-endpoint' | 'public-subnets' | 'associate';
type Zone = 'a' | 'b' | 'c';
/** How the workers of a zone reach S3. */
type Path = 'internet-gateway' | 'gateway-endpoint' | 'interface-endpoint' | 'nat';

const ZONES: Zone[] = ['a', 'b', 'c'];
/** GB a day and zone between the image workers and S3. */
const IMAGES = { down: 180, up: 20 } as const;
/** GB a day between orders-app and a partner's API. This traffic really needs the NAT gateway. */
const PARTNER = { down: 12, up: 3 } as const;
/** GB a day between orders-app and its database in another zone. */
const DATABASE_CROSS_ZONE = 40;
const ALB_ADDRESSES = 3;
const WORKERS = 6;
const INSTANCES_RUNNING = 18;
const EBS_GB = 1200;

const imagesPerZone = IMAGES.down + IMAGES.up;
const partnerPerDay = PARTNER.down + PARTNER.up;

const NAT_ID = 'nat-05b1e8d7c2f4a9630';
const ENDPOINT_ID = 'vpce-0c4d9a7e1b63f8250';
const S3_PREFIX_LIST = 'pl-6da54004';
const PRIVATE_SUBNET: Record<Zone, string> = { a: 'subnet-0a71c3e9d5b2f4860', b: 'subnet-0b82d4fae6c305971', c: 'subnet-0c93e5abf7d416a82' };
const PUBLIC_SUBNET: Record<Zone, string> = { a: 'subnet-01f6b2d8e4a7c9305', b: 'subnet-02a7c3e9f5b8da416', c: 'subnet-03b8d4fa06c9eb527' };
const ROUTE_TABLE: Record<Zone, string> = { a: 'rtb-0a5e7c9b1d3f20486', b: 'rtb-0b6f8dac2e4031597', c: 'rtb-0c7a9ebd3f51426a8' };
const PRIVATE_CIDR: Record<Zone, string> = { a: '10.0.11.0/24', b: '10.0.12.0/24', c: '10.0.13.0/24' };

interface Network {
  paths: Record<Zone, Path>;
  /** Zones that have a NAT gateway of their own. */
  nats: Zone[];
  /** Zones in which the S3 interface endpoint has a network interface. */
  interfaceZones: number;
  /** Workers with a public IPv4 address. */
  exposed: number;
}

const everywhere = (path: Path): Record<Zone, Path> => ({ a: path, b: path, c: path });

const NOVEMBER: Network = { paths: everywhere('internet-gateway'), nats: ['a'], interfaceZones: 0, exposed: WORKERS };
const DECEMBER: Network = { paths: { a: 'gateway-endpoint', b: 'nat', c: 'nat' }, nats: ['a'], interfaceZones: 0, exposed: 0 };

function network(fix?: FixId): Network {
  switch (fix) {
    case 'nat-per-zone':
      return { ...DECEMBER, nats: ZONES };
    case 'interface-endpoint':
      // Private DNS answers for the whole VPC, so zone a leaves the free endpoint as well.
      return { ...DECEMBER, paths: everywhere('interface-endpoint'), interfaceZones: ZONES.length };
    case 'public-subnets':
      return NOVEMBER;
    case 'associate':
      return { ...DECEMBER, paths: everywhere('gateway-endpoint') };
    default:
      return DECEMBER;
  }
}

interface Usage {
  natHours: number;
  natGB: number;
  /** GB that crossed a zone; each one is billed on both sides. */
  crossZoneGB: number;
  endpointHours: number;
  endpointGB: number;
  addressHours: number;
}

function usage(net: Network, days: number): Usage {
  const images = (match: (zone: Zone) => boolean) => ZONES.filter(match).length * imagesPerZone * days;
  const hours = days * 24;
  return {
    natHours: net.nats.length * hours,
    natGB: images((zone) => net.paths[zone] === 'nat') + partnerPerDay * days,
    crossZoneGB: images((zone) => net.paths[zone] === 'nat' && !net.nats.includes(zone)) + DATABASE_CROSS_ZONE * days,
    endpointHours: net.interfaceZones * hours,
    endpointGB: images((zone) => net.paths[zone] === 'interface-endpoint'),
    addressHours: (net.nats.length + ALB_ADDRESSES + net.exposed) * hours,
  };
}

interface Lines {
  natHours: number;
  natGB: number;
  crossZone: number;
  endpoint: number;
  addresses: number;
  total: number;
}

function networkBill(net: Network, days: number = DAYS_PER_MONTH): Lines {
  const u = usage(net, days);
  const lines = {
    natHours: u.natHours * PRICE.natHour,
    natGB: u.natGB * PRICE.natGB,
    crossZone: crossZoneCost(u.crossZoneGB),
    endpoint: u.endpointHours * PRICE.interfaceEndpointHour + u.endpointGB * PRICE.interfaceEndpointGB,
    addresses: u.addressHours * PRICE.publicIpv4Hour,
  };
  return { ...lines, total: Object.values(lines).reduce((sum, value) => sum + value, 0) };
}

const TARGET = networkBill(NOVEMBER).total;
const PLAN_SAVING = INSTANCES_RUNNING * HOURS_PER_MONTH * (INSTANCES['m7g.large'].onDemand - COMMITTED['m7g.large'].computeSp);

function billPanel(lines: Lines): StatePanel {
  const november = networkBill(NOVEMBER);
  const row = (label: Label, key: keyof Lines) => [label, usd(november[key]), usd(lines[key])];
  return {
    id: 'network-bill',
    nodeId: 'billing',
    title: L('Network lines, USD a month', 'Các dòng mạng, USD mỗi tháng'),
    columns: [L('Line', 'Dòng'), L('November', 'Tháng 11'), L('Now', 'Hiện tại')],
    rows: [
      row('NatGateway-Hours', 'natHours'),
      row('NatGateway-Bytes', 'natGB'),
      row('DataTransfer-Regional-Bytes', 'crossZone'),
      row('VpcEndpoint (interface)', 'endpoint'),
      row('PublicIPv4:InUseAddress', 'addresses'),
      row(L('Total', 'Tổng'), 'total'),
    ],
  };
}

const associateCommand = `aws ec2 modify-vpc-endpoint --vpc-endpoint-id ${ENDPOINT_ID} --add-route-table-ids ${ROUTE_TABLE.b} ${ROUTE_TABLE.c}`;
const interfaceCommand = `aws ec2 create-vpc-endpoint --vpc-endpoint-type Interface --vpc-id vpc-07d3a5b9c1e2f4860 --service-name com.amazonaws.${REGION}.s3 --subnet-ids ${ZONES.map((zone) => PRIVATE_SUBNET[zone]).join(' ')} --private-dns-enabled --dns-options PrivateDnsOnlyForInboundResolverEndpoint=false`;

function run(fix?: FixId): Trace {
  const net = network(fix);
  const perZoneNat = net.nats.length > 1;
  const nodes: TraceNode[] = [
    ...ZONES.map((zone, index) => node(`workers-${zone}`, 'server', say('Image workers, {z}', 'Worker xử lý ảnh, {z}', { z: `${REGION}${zone}` }), net.exposed > 0 ? `public subnet · 10.0.${index + 1}.0/24` : `private subnet · ${PRIVATE_CIDR[zone]}`, 0, index * 140)),
    ...(net.exposed > 0 ? [node('igw', 'router', same('Internet gateway'), 'igw-0e1d2c3b4a5968770', 380, 0)] : []),
    ...(net.interfaceZones > 0 ? [node('vpce', 'service', L('S3 interface endpoint', 'S3 interface endpoint'), L('one interface per zone', 'mỗi zone một interface'), 380, 40)] : [node('gateway', 'service', L('S3 gateway endpoint', 'S3 gateway endpoint'), ENDPOINT_ID, 380, net.exposed > 0 ? 120 : 0)]),
    node('nat', 'nat', perZoneNat ? L('NAT gateways, one per zone', 'NAT gateway, mỗi zone một cái') : same('NAT gateway'), perZoneNat ? '3 × nat-…' : `${NAT_ID} · ${REGION}a`, 380, 260),
    node('s3', 'storage', same('Amazon S3'), 'orders-media-uploads', 740, 60),
    node('billing', 'service', L('Billing', 'Billing'), REGION, 740, 280),
  ];
  const via: Record<Path, string> = { 'internet-gateway': 'igw', 'gateway-endpoint': 'gateway', 'interface-endpoint': 'vpce', nat: 'nat' };
  const present = new Set(nodes.map((entry) => entry.id));
  const middle = ['igw', 'gateway', 'vpce', 'nat'].filter((id) => present.has(id));
  const stage = observatoryStage({
    id: fix ? `cloud-cost-nat-surcharge-${fix}` : 'cloud-cost-nat-surcharge',
    title: L('Where the image traffic goes', 'Lưu lượng ảnh đi đường nào'),
    nodes,
    links: [...ZONES.flatMap((zone) => middle.map((id) => link(`workers-${zone}`, id, 'HTTPS'))), ...middle.map((id) => link(id, 's3', 'HTTPS')), link('nat', 'billing', L('usage', 'lượng sử dụng'), true), link('s3', 'billing', L('usage', 'lượng sử dụng'), true)],
  });

  if (fix) stage.t.phase(L('The change', 'Thay đổi'));
  switch (fix) {
    case 'savings-plan':
      stage.local('billing', { title: L('Compute Savings Plan bought', 'Đã mua Compute Savings Plan'), detail: say('From now on the {n} instances cost {x} a month less. The network is exactly as it was.', 'Từ giờ {n} instance tốn ít hơn {x} mỗi tháng. Mạng vẫn y nguyên như cũ.', { n: INSTANCES_RUNNING, x: usd(PLAN_SAVING) }) });
      break;
    case 'nat-per-zone':
      stage.local('nat', { title: L('Two more NAT gateways', 'Thêm hai NAT gateway'), detail: L('Each private route table now sends `0.0.0.0/0` to a NAT gateway in its own zone.', 'Mỗi route table private giờ gửi `0.0.0.0/0` tới một NAT gateway trong chính zone của nó.') });
      break;
    case 'interface-endpoint':
      stage.local('vpce', { title: same('CreateVpcEndpoint'), detail: L('With private DNS on, `s3.eu-west-1.amazonaws.com` now resolves to a private address of the interface endpoint everywhere in the VPC.', 'Khi bật private DNS, `s3.eu-west-1.amazonaws.com` giờ phân giải ra địa chỉ riêng của interface endpoint ở mọi nơi trong VPC.'), state: [terminal('create-endpoint', 'vpce', interfaceCommand, ['{', '    "VpcEndpoint": {', '        "VpcEndpointType": "Interface",', '        "State": "pending",', '        "PrivateDnsEnabled": true', '    }', '}'])] });
      break;
    case 'public-subnets':
      stage.local('igw', { status: 'error', title: L('Back to public subnets', 'Quay lại public subnet'), detail: say('{n} workers have public IPv4 addresses again. That is the finding the audit asked to close.', '{n} worker lại có địa chỉ IPv4 công khai. Đó chính là điểm mà đợt kiểm tra yêu cầu khắc phục.', { n: net.exposed }) });
      break;
    case 'associate':
      stage.local('gateway', { title: same('ModifyVpcEndpoint'), detail: say('AWS adds a route to the two tables: `{pl}`, the addresses of S3 in this region, to the endpoint. It is more specific than `0.0.0.0/0`, so it wins.', 'AWS thêm một route vào hai bảng: `{pl}`, tức các địa chỉ của S3 ở region này, trỏ tới endpoint. Nó cụ thể hơn `0.0.0.0/0` nên được chọn.', { pl: S3_PREFIX_LIST }), state: [terminal('associate', 'gateway', associateCommand, ['{', '    "Return": true', '}'])] });
      break;
    case undefined:
      break;
  }

  stage.t.phase(L('One day of images', 'Một ngày xử lý ảnh'));
  for (const zone of ZONES) {
    const path = net.paths[zone];
    const crosses = path === 'nat' && !net.nats.includes(zone);
    const processed = path === 'nat' ? imagesPerZone * PRICE.natGB : path === 'interface-endpoint' ? imagesPerZone * PRICE.interfaceEndpointGB : 0;
    const crossing = crosses ? crossZoneCost(imagesPerZone) : 0;
    const vars = { gb: imagesPerZone, p: usd(processed), x: usd(crossing) };
    stage.hop(`workers-${zone}`, via[path], {
      status: path === 'nat' ? 'error' : 'delivered',
      title: say('{gb} GB to and from S3', '{gb} GB qua lại với S3', vars),
      detail:
        path === 'nat'
          ? crosses
            ? say('No route for S3 in this table, so `0.0.0.0/0` sends it to the NAT gateway in {z}. Crossing the zone costs {x}: $0.01 per GB out of one zone and $0.01 into the other.', 'Bảng này không có route cho S3, nên `0.0.0.0/0` gửi nó tới NAT gateway ở {z}. Việc băng qua zone tốn {x}: $0.01 mỗi GB ra khỏi zone này và $0.01 vào zone kia.', { ...vars, z: `${REGION}a` })
            : L('No route for S3 in this table, so `0.0.0.0/0` sends it to the NAT gateway in the same zone. Nothing for crossing zones.', 'Bảng này không có route cho S3, nên `0.0.0.0/0` gửi nó tới NAT gateway cùng zone. Không tốn phí băng qua zone.')
          : path === 'interface-endpoint'
            ? L('DNS answers with the interface endpoint\'s private address in this zone.', 'DNS trả về địa chỉ riêng của interface endpoint trong zone này.')
            : path === 'gateway-endpoint'
              ? say('The route for `{pl}` matches before `0.0.0.0/0`.', 'Route cho `{pl}` khớp trước `0.0.0.0/0`.', { pl: S3_PREFIX_LIST })
              : L('Public subnet, public address, straight out through the internet gateway.', 'Public subnet, địa chỉ công khai, đi thẳng ra internet gateway.'),
    });
    stage.hop(via[path], 's3', {
      status: processed > 0 ? 'error' : 'success',
      title: processed > 0 ? say('{p} for processing', '{p} phí xử lý', vars) : L('No charge for the transfer', 'Không tốn phí truyền'),
      detail:
        path === 'nat'
          ? say('A NAT gateway charges ${r} for every GB it handles, in either direction, whoever is at the other end. S3 itself charges nothing for traffic within the region.', 'NAT gateway tính ${r} cho mỗi GB nó xử lý, theo cả hai chiều, bất kể đầu kia là ai. Bản thân S3 không tính phí lưu lượng trong cùng region.', { r: PRICE.natGB })
          : path === 'interface-endpoint'
            ? say('An interface endpoint charges ${r} per GB, and ${h} an hour in each zone.', 'Interface endpoint tính ${r} mỗi GB, và ${h} mỗi giờ ở từng zone.', { r: PRICE.interfaceEndpointGB, h: PRICE.interfaceEndpointHour })
            : L('Between EC2 and S3 in the same region the transfer is free on this path.', 'Trên đường này, truyền dữ liệu giữa EC2 và S3 trong cùng region là miễn phí.'),
    });
  }

  const bill = networkBill(net);
  const affordable = bill.total <= TARGET + 0.005;
  const ok = affordable && net.exposed === 0;
  stage.t.phase(L('A month at this rate', 'Một tháng với tốc độ này'));
  stage.hop('nat', 'billing', { title: say('{gb} GB a day through NAT', '{gb} GB mỗi ngày qua NAT', { gb: usage(net, 1).natGB }), detail: say('{p} GB of it is the partner\'s API, which is on the internet and really needs NAT.', '{p} GB trong đó là API của đối tác, nằm trên Internet và thật sự cần NAT.', { p: partnerPerDay }) });
  stage.local('billing', {
    status: affordable ? 'success' : 'error',
    title: say('{x} for the network', '{x} cho phần mạng', { x: usd(bill.total) }),
    detail: say('In November these lines came to {t}.', 'Tháng 11, các dòng này cộng lại là {t}.', { t: usd(TARGET) }),
    state: [billPanel(bill)],
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    {
      ok,
      code: ok ? 'back-to-november' : affordable ? 'exposed' : 'surcharge',
      summary: ok
        ? say('The network costs {x} a month, less than in November, and no worker has a public address.', 'Phần mạng tốn {x} mỗi tháng, ít hơn tháng 11, và không worker nào có địa chỉ công khai.', { x: usd(bill.total) })
        : affordable
          ? say('The network costs {x} again, but {n} workers are back on public addresses.', 'Phần mạng lại tốn {x}, nhưng {n} worker lại dùng địa chỉ công khai.', { x: usd(bill.total), n: net.exposed })
          : say('The network costs {x} a month instead of {t}.', 'Phần mạng tốn {x} mỗi tháng thay vì {t}.', { x: usd(bill.total), t: usd(TARGET) }),
    },
    { network: Math.round(bill.total * 100) / 100, november: Math.round(TARGET * 100) / 100, natGBPerDay: usage(net, 1).natGB, exposed: net.exposed },
  );
}

// --- Diagnostics: what the commands print for the broken network --------------------------------

const PERIOD_DAYS = 20;

function ebsCost(daysInMonth: number): { gb: number; usd: number } {
  const gb = (EBS_GB * PERIOD_DAYS) / daysInMonth;
  return { gb, usd: gb * PRICE.gp3GBMonth };
}

/** The "EC2 - Other" service of Cost Explorer: everything EC2 bills that is not an instance. */
function ec2Other(net: Network, daysInMonth: number): { type: string; quantity: number; usd: number }[] {
  const u = usage(net, PERIOD_DAYS);
  const lines = networkBill(net, PERIOD_DAYS);
  const ebs = ebsCost(daysInMonth);
  return [
    { type: 'EU-NatGateway-Bytes', quantity: u.natGB, usd: lines.natGB },
    { type: 'EU-DataTransfer-Regional-Bytes', quantity: u.crossZoneGB * 2, usd: lines.crossZone },
    { type: 'EU-EBS:VolumeUsage.gp3', quantity: ebs.gb, usd: ebs.usd },
    { type: 'EU-NatGateway-Hours', quantity: u.natHours, usd: lines.natHours },
  ].sort((x, y) => y.usd - x.usd);
}

const otherTotal = (net: Network, daysInMonth: number) => ec2Other(net, daysInMonth).reduce((sum, row) => sum + row.usd, 0);
const INCREASE = Math.round(otherTotal(DECEMBER, 31) - otherTotal(NOVEMBER, 30));

function usageTypesOutput(): string {
  const block = (period: string, net: Network, daysInMonth: number) => [`# ${period}`, ...ec2Other(net, daysInMonth).map((row) => `${row.type}\t${row.quantity.toFixed(1)}\t${row.usd.toFixed(2)}`)];
  return [...block('Start=2026-11-01,End=2026-11-21', NOVEMBER, 30), ...block('Start=2026-12-01,End=2026-12-21', DECEMBER, 31)].join('\n');
}

function natMetricOutput(): string {
  const perDay = (net: Network) => (ZONES.filter((zone) => net.paths[zone] === 'nat').length * IMAGES.down + PARTNER.down) * 1e9;
  const days: [string, Network][] = [
    ['2026-11-28', NOVEMBER],
    ['2026-11-29', NOVEMBER],
    ['2026-11-30', NOVEMBER],
    ['2026-12-01', network()],
    ['2026-12-02', network()],
    ['2026-12-03', network()],
  ];
  return days.map(([day, net]) => `${day}T00:00:00+00:00\t${perDay(net).toFixed(1)}`).join('\n');
}

/** Flow logs of the workers' subnets. `traffic_path` 7 is a gateway endpoint, 1 is another resource in the VPC. */
function flowLogsOutput(): string {
  const net = network();
  return ['subnet_id,path,gb_out,gb_in', ...ZONES.map((zone) => [PRIVATE_SUBNET[zone], net.paths[zone] === 'gateway-endpoint' ? 7 : 1, IMAGES.up.toFixed(1), IMAGES.down.toFixed(1)].join(','))].join('\n');
}

function routeTablesOutput(): string {
  const net = network();
  const tables = ZONES.map((zone) => ({
    Id: ROUTE_TABLE[zone],
    Subnet: PRIVATE_SUBNET[zone],
    Routes: [['10.0.0.0/16', 'local'], ['0.0.0.0/0', NAT_ID], ...(net.paths[zone] === 'gateway-endpoint' ? [[S3_PREFIX_LIST, ENDPOINT_ID]] : [])],
  }));
  return ['[', tables.map((table) => ['    {', `        "Id": "${table.Id}",`, `        "Subnet": "${table.Subnet}",`, '        "Routes": [', table.Routes.map((route) => `            ["${route.join('", "')}"]`).join(',\n'), '        ]', '    }'].join('\n')).join(',\n'), ']'].join('\n');
}

function endpointsOutput(): string {
  const net = network();
  const associated = ZONES.filter((zone) => net.paths[zone] === 'gateway-endpoint').map((zone) => ROUTE_TABLE[zone]);
  return ['[', '    {', `        "Id": "${ENDPOINT_ID}",`, '        "Type": "Gateway",', `        "Service": "com.amazonaws.${REGION}.s3",`, '        "State": "available",', `        "RouteTables": ["${associated.join('", "')}"]`, '    }', ']'].join('\n');
}

const subnetsOutput = () => [...ZONES.map((zone) => `${PRIVATE_SUBNET[zone]}\t${REGION}${zone}\tprivate-${zone}`), ...ZONES.map((zone) => `${PUBLIC_SUBNET[zone]}\t${REGION}${zone}\tpublic-${zone}`)].join('\n');

const natGatewaysOutput = () => network().nats.map((zone) => `${NAT_ID}\t${PUBLIC_SUBNET[zone]}\tavailable`).join('\n');

const broken = networkBill(DECEMBER);
const natPerZone = networkBill(network('nat-per-zone'));
const interfaceBill = networkBill(network('interface-endpoint'));
const fixed = networkBill(network('associate'));

const FEEDBACK: Record<FixId, LocalizedText> = {
  'savings-plan': say(
    'The plan saves {s} a month on instances, and the surcharge is still there: {x} for the network. Savings Plans discount EC2, Fargate and Lambda usage; no plan covers NAT gateways or data transfer. A discount on one line cannot repair another, and now the waste is harder to see in the total.',
    'Plan tiết kiệm {s} mỗi tháng cho các instance, còn khoản phụ phí vẫn nguyên: {x} cho phần mạng. Savings Plan giảm giá cho EC2, Fargate và Lambda; không plan nào phủ NAT gateway hay truyền dữ liệu. Giảm giá ở dòng này không sửa được dòng khác, và giờ khoản lãng phí còn khó thấy hơn trong con số tổng.',
    { s: usd(PLAN_SAVING), x: usd(broken.total) },
  ),
  'nat-per-zone': say(
    'Traffic no longer crosses zones, which removes {c} a month, and a zone failure no longer takes everybody\'s way out with it. But the same {g} GB a day are still processed by NAT for {n} a month, and there are two more gateways to pay for. The total is {x}. Good for availability, wrong for this problem.',
    'Lưu lượng không còn băng qua zone, bớt được {c} mỗi tháng, và một zone hỏng không còn kéo theo đường ra của tất cả. Nhưng vẫn chừng ấy {g} GB mỗi ngày được NAT xử lý với giá {n} mỗi tháng, lại phải trả thêm hai gateway. Tổng cộng là {x}. Tốt cho độ sẵn sàng, sai cho vấn đề này.',
    { c: usd(broken.crossZone - natPerZone.crossZone), g: usage(DECEMBER, 1).natGB, n: usd(natPerZone.natGB), x: usd(natPerZone.total) },
  ),
  'interface-endpoint': say(
    'It works, and the bill falls to {x}. But you now pay {e} a month for something the gateway endpoint does for nothing, and zone a, which was free, pays too because private DNS sends the whole VPC to the interface endpoint. Interface endpoints for S3 are for callers a gateway endpoint cannot serve, such as an office network behind a VPN or Direct Connect.',
    'Cách này chạy được, và hoá đơn giảm còn {x}. Nhưng giờ bạn trả {e} mỗi tháng cho việc mà gateway endpoint làm miễn phí, và cả zone a vốn không tốn gì cũng phải trả, vì private DNS đưa toàn bộ VPC tới interface endpoint. Interface endpoint cho S3 dành cho những nơi gọi mà gateway endpoint không phục vụ được, như mạng văn phòng nối qua VPN hay Direct Connect.',
    { x: usd(interfaceBill.total), e: usd(interfaceBill.endpoint) },
  ),
  'public-subnets': say(
    'The bill is back to {t}, and so is the audit finding: {n} workers with public IPv4 addresses, each of which also costs ${ip} an hour. Private subnets were never the reason for the surcharge. A missing route was.',
    'Hoá đơn trở về {t}, và điểm bị kiểm tra nêu ra cũng trở về: {n} worker có địa chỉ IPv4 công khai, mỗi địa chỉ còn tốn ${ip} mỗi giờ. Private subnet chưa bao giờ là lý do của khoản phụ phí. Lý do là một route bị thiếu.',
    { t: usd(TARGET), n: WORKERS, ip: PRICE.publicIpv4Hour },
  ),
  associate: say(
    'All three zones now reach S3 through the gateway endpoint, which costs nothing per hour and nothing per GB. The network is down from {b} to {x} a month, below November, because the workers no longer need public addresses. Make this change in a quiet moment: it switches routes and cuts open connections to S3.',
    'Cả ba zone giờ tới S3 qua gateway endpoint, thứ không tốn phí theo giờ lẫn theo GB. Phần mạng giảm từ {b} còn {x} mỗi tháng, thấp hơn cả tháng 11, vì worker không cần địa chỉ công khai nữa. Hãy làm thay đổi này lúc vắng: nó chuyển route và cắt các kết nối đang mở tới S3.',
    { b: usd(broken.total), x: usd(fixed.total) },
  ),
};

const COST_QUERY = `--granularity MONTHLY --metrics UsageQuantity UnblendedCost --group-by Type=DIMENSION,Key=USAGE_TYPE --filter '{"Dimensions":{"Key":"SERVICE","Values":["EC2 - Other"]}}' --query 'ResultsByTime[0].Groups[].[Keys[0],Metrics.UsageQuantity.Amount,Metrics.UnblendedCost.Amount]' --output text`;

export const natSurchargeChallenge: ChallengeDefinition = {
  brief: say(
    'It is 21 December. Compared with the first 20 days of November, the account has spent about ${i} more, with the same number of orders, the same {n} instances and no new service. Cost Explorer puts the whole increase under a service called `EC2 - Other`. One thing did change: on 1 December, after an audit, the {w} image workers moved from public to private subnets in three Availability Zones. They read product photos from S3 and write thumbnails back, about {g} GB a day. The team checked at the time that everything still worked, and it did. Finance suggests buying a Savings Plan.',
    'Hôm nay là 21/12. So với 20 ngày đầu tháng 11, tài khoản đã chi nhiều hơn khoảng ${i}, trong khi số đơn hàng vẫn vậy, vẫn {n} instance đó và không có dịch vụ nào mới. Cost Explorer xếp toàn bộ phần tăng vào một dịch vụ tên là `EC2 - Other`. Có đúng một thứ đã thay đổi: ngày 1/12, sau một đợt kiểm tra, {w} worker xử lý ảnh chuyển từ public subnet sang private subnet ở ba Availability Zone. Chúng đọc ảnh sản phẩm từ S3 và ghi ảnh thu nhỏ trở lại, khoảng {g} GB mỗi ngày. Lúc đó đội đã kiểm tra mọi thứ vẫn chạy, và đúng là vẫn chạy. Bộ phận tài chính đề nghị mua Savings Plan.',
    { i: INCREASE, n: INSTANCES_RUNNING, w: WORKERS, g: ZONES.length * imagesPerZone },
  ),
  objective: say(
    'The network lines cost no more than in November, {t} a month, and no image worker has a public IPv4 address.',
    'Các dòng mạng không tốn hơn tháng 11, tức {t} mỗi tháng, và không worker xử lý ảnh nào có địa chỉ IPv4 công khai.',
    { t: usd(TARGET) },
  ),
  symptom: () => run(),
  diagnostics: [
    { id: 'usage-types', label: L('Open up "EC2 - Other": both periods by usage type, with quantity and cost', 'Mở "EC2 - Other" ra: hai giai đoạn theo usage type, kèm số lượng và chi phí'), command: `for p in Start=2026-11-01,End=2026-11-21 Start=2026-12-01,End=2026-12-21; do echo "# $p"; aws ce get-cost-and-usage --time-period $p ${COST_QUERY} | sort -t$'\\t' -k3 -nr; done`, run: usageTypesOutput },
    { id: 'nat-metric', label: L('Bytes the NAT gateway brought back, per day', 'Số byte NAT gateway mang về, theo ngày'), command: `aws cloudwatch get-metric-statistics --namespace AWS/NATGateway --metric-name BytesInFromDestination --dimensions Name=NatGatewayId,Value=${NAT_ID} --start-time 2026-11-28T00:00:00Z --end-time 2026-12-04T00:00:00Z --period 86400 --statistics Sum --query 'sort_by(Datapoints, &Timestamp)[].[Timestamp,Sum]' --output text`, run: natMetricOutput },
    { id: 'flow-logs', label: L('S3 traffic in the flow logs of the private subnets, 20 December', 'Lưu lượng S3 trong flow log của các private subnet, ngày 20/12'), command: `duckdb -csv -c "SELECT subnet_id, max(traffic_path) AS path, round(sum(bytes) FILTER (flow_direction = 'egress') / 1e9, 1) AS gb_out, round(sum(bytes) FILTER (flow_direction = 'ingress') / 1e9, 1) AS gb_in FROM 's3://orders-flow-logs/private/2026/12/20/*.parquet' WHERE 'S3' IN (pkt_src_aws_service, pkt_dst_aws_service) GROUP BY subnet_id ORDER BY subnet_id"`, run: flowLogsOutput },
    { id: 'subnets', label: L('Subnets and their zones', 'Các subnet và zone của chúng'), command: "aws ec2 describe-subnets --query 'Subnets[].[SubnetId,AvailabilityZone,Tags[?Key==`Name`]|[0].Value]' --output text", run: subnetsOutput },
    { id: 'route-tables', label: L('Route tables of the private subnets', 'Route table của các private subnet'), command: "aws ec2 describe-route-tables --filters Name=tag:tier,Values=private --query 'RouteTables[].{Id: RouteTableId, Subnet: Associations[0].SubnetId, Routes: Routes[].[DestinationPrefixListId || DestinationCidrBlock, GatewayId || NatGatewayId]}'", run: routeTablesOutput },
    { id: 'endpoints', label: L('VPC endpoints', 'Các VPC endpoint'), command: "aws ec2 describe-vpc-endpoints --query 'VpcEndpoints[].{Id: VpcEndpointId, Type: VpcEndpointType, Service: ServiceName, State: State, RouteTables: RouteTableIds}'", run: endpointsOutput },
    { id: 'nat-gateways', label: L('NAT gateways', 'Các NAT gateway'), command: "aws ec2 describe-nat-gateways --query 'NatGateways[].[NatGatewayId,SubnetId,State]' --output text", run: natGatewaysOutput },
  ],
  fixes: [
    { id: 'savings-plan', label: say('Buy a Compute Savings Plan that covers the {n} instances', 'Mua một Compute Savings Plan phủ {n} instance', { n: INSTANCES_RUNNING }) },
    { id: 'nat-per-zone', label: L('Create a NAT gateway in each zone and route each private subnet to its own', 'Tạo một NAT gateway ở mỗi zone và định tuyến từng private subnet tới cái của nó') },
    { id: 'interface-endpoint', label: L('Create an S3 **interface** endpoint in all three private subnets, with private DNS', 'Tạo một S3 **interface** endpoint ở cả ba private subnet, bật private DNS') },
    { id: 'public-subnets', label: L('Move the image workers back to the public subnets', 'Chuyển các worker xử lý ảnh về lại public subnet') },
    { id: 'associate', label: say('Associate the route tables of zones b and c with the endpoint `{id}`', 'Gắn route table của zone b và c với endpoint `{id}`', { id: ENDPOINT_ID }) },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A service name says who sent the invoice, not what you bought. Group `EC2 - Other` by usage type and look for the two lines that grew together.', 'Tên dịch vụ cho biết ai gửi hoá đơn, chứ không cho biết bạn đã mua gì. Hãy nhóm `EC2 - Other` theo usage type và tìm hai dòng cùng tăng.'),
    L('In the flow logs, `traffic_path` 7 means a gateway endpoint and 1 means another resource inside the VPC. All three zones move the same amount of S3 traffic. Do they take the same path?', 'Trong flow log, `traffic_path` 7 nghĩa là gateway endpoint và 1 nghĩa là một tài nguyên khác trong VPC. Cả ba zone chuyển lượng dữ liệu S3 như nhau. Chúng có đi cùng một đường không?'),
    L('A gateway endpoint only serves the route tables it is associated with. Count them.', 'Gateway endpoint chỉ phục vụ những route table được gắn với nó. Hãy đếm xem có bao nhiêu.'),
  ],
  solution: say(
    'Nothing was broken, which is why nobody noticed. The private subnets of zones b and c have one way out, `0.0.0.0/0` to the NAT gateway in zone a, and S3\'s addresses are public, so {g} GB a day of image traffic took it. Each GB paid ${n} for NAT processing, and another ${c} for crossing a zone, half on each side; that is why `DataTransfer-Regional-Bytes` counts two GB for each one that moved. The VPC already had the remedy: a **gateway endpoint** for S3, which is free, but it was associated with the route table of zone a only. Associating the other two adds a route for S3\'s prefix list that beats the default route. DynamoDB has a gateway endpoint too; most other services need an interface endpoint, which has a price. Put the association in the template that creates a private route table, and let Cost Anomaly Detection watch the account: a jump in `NatGateway-Bytes` would have stood out within a day or two, not after three weeks.',
    'Không có gì hỏng cả, nên chẳng ai để ý. Private subnet của zone b và c chỉ có một đường ra, `0.0.0.0/0` tới NAT gateway ở zone a, mà địa chỉ của S3 là địa chỉ công khai, nên {g} GB lưu lượng ảnh mỗi ngày đi đường đó. Mỗi GB trả ${n} phí xử lý NAT, thêm ${c} vì băng qua zone, mỗi bên một nửa; đó là lý do `DataTransfer-Regional-Bytes` đếm hai GB cho mỗi GB được chuyển. VPC vốn đã có thuốc chữa: một **gateway endpoint** cho S3, miễn phí, nhưng nó chỉ được gắn với route table của zone a. Gắn hai bảng còn lại sẽ thêm một route cho prefix list của S3, và route này thắng default route. DynamoDB cũng có gateway endpoint; phần lớn dịch vụ khác cần interface endpoint, và cái đó có giá. Hãy đưa việc gắn này vào template tạo route table private, và để Cost Anomaly Detection theo dõi tài khoản: cú nhảy của `NatGateway-Bytes` đáng ra đã lộ rõ sau một hai ngày, chứ không phải sau ba tuần.',
    { g: 2 * imagesPerZone, n: PRICE.natGB, c: 2 * PRICE.crossZoneGB },
  ),
};
