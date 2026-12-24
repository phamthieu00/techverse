import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabDefinition, LabTableRow, Trace } from '@techverse/lab-engine';
import { joinText, say } from '../../text';
import { buildTrace, connect, createSim, parseCidr, parsePorts, type ConnectResult, type NaclRule, type Route, type SgRule } from './network';
import { ID, REPO_HOST, REPO_IP, SCANNER_IP, twoTierVpc, local, WEB_PUBLIC_IP } from './topology';

/**
 * Lab: open exactly the right gates of a two-tier VPC. The learner edits the
 * default routes of both subnets, the web server's security group and the
 * public subnet's network ACL; five TCP connections then show what happens.
 */

interface Probe {
  id: string;
  from: 'customer-a' | 'customer-b' | 'scanner' | 'app';
  to: string;
  port: number;
  clientPort: number;
  want: ConnectResult['status'];
  label: LocalizedText;
}

const PROBES: Probe[] = [
  { id: 'customer-a-https', from: 'customer-a', to: WEB_PUBLIC_IP, port: 443, clientPort: 50944, want: 'established', label: L('Customer A → web server, HTTPS connects', 'Khách hàng A → máy chủ web, HTTPS kết nối được') },
  { id: 'customer-b-https', from: 'customer-b', to: WEB_PUBLIC_IP, port: 443, clientPort: 61022, want: 'established', label: L('Customer B → web server, HTTPS connects', 'Khách hàng B → máy chủ web, HTTPS kết nối được') },
  { id: 'scanner-blocked', from: 'scanner', to: WEB_PUBLIC_IP, port: 443, clientPort: 44310, want: 'timeout', label: L(`The scanner ${SCANNER_IP} is blocked, even on HTTPS`, `Máy quét ${SCANNER_IP} bị chặn, kể cả với HTTPS`) },
  { id: 'ssh-closed', from: 'customer-a', to: WEB_PUBLIC_IP, port: 22, clientPort: 50946, want: 'timeout', label: L('SSH to the web server is closed to the internet', 'SSH tới máy chủ web bị đóng với Internet') },
  { id: 'app-updates', from: 'app', to: REPO_IP, port: 443, clientPort: 38544, want: 'established', label: L(`App instance → ${REPO_HOST}, HTTPS connects`, `Instance ứng dụng → ${REPO_HOST}, HTTPS kết nối được`) },
];

const WHO: Record<Probe['from'], LocalizedText> = {
  'customer-a': L('Customer A', 'Khách hàng A'),
  'customer-b': L('Customer B', 'Khách hàng B'),
  scanner: L('Scanner', 'Máy quét'),
  app: L('App instance', 'Instance ứng dụng'),
};

const STATUS: Record<ConnectResult['status'], LocalizedText> = {
  established: L('connected', 'đã kết nối'),
  timeout: L('timed out', 'hết thời gian chờ'),
};

const DEFAULT_NACL: LabTableRow[] = [
  { rule: '100', direction: 'in', ports: '443', cidr: '0.0.0.0/0', action: 'allow' },
  { rule: '110', direction: 'in', ports: '22', cidr: '0.0.0.0/0', action: 'allow' },
  { rule: '100', direction: 'out', ports: '443', cidr: '0.0.0.0/0', action: 'allow' },
];

const DEFAULT_SG: LabTableRow[] = [
  { ports: '443', source: '0.0.0.0/0' },
  { ports: '22', source: '0.0.0.0/0' },
];

function readNacl(rows: LabTableRow[], problems: LocalizedText[]): NaclRule[] {
  const rules: NaclRule[] = [];
  rows.forEach((row, index) => {
    const n = index + 1;
    const number = Number((row.rule ?? '').trim());
    const ports = parsePorts(row.ports ?? '');
    const cidr = (row.cidr ?? '').trim() || '0.0.0.0/0';
    const direction = row.direction === 'out' ? 'out' : 'in';
    if (!Number.isInteger(number) || number < 1 || number > 32766) problems.push(say('ACL row {n}: the rule number must be a whole number from 1 to 32766.', 'Dòng ACL {n}: số thứ tự luật phải là số nguyên từ 1 đến 32766.', { n }));
    else if (!ports) problems.push(say('ACL row {n}: ports must be a number, a range such as 1024-65535, or "all".', 'Dòng ACL {n}: cổng phải là một số, một khoảng như 1024-65535, hoặc "all".', { n }));
    else if (!parseCidr(cidr)) problems.push(say('ACL row {n}: "{cidr}" is not a CIDR block.', 'Dòng ACL {n}: "{cidr}" không phải là một dải CIDR.', { n, cidr }));
    else if (rules.some((rule) => rule.number === number && rule.direction === direction)) problems.push(say('ACL row {n}: rule number {number} is already used in this direction.', 'Dòng ACL {n}: số {number} đã được dùng cho chiều này.', { n, number }));
    else rules.push({ number, direction, ports, cidr, action: row.action === 'deny' ? 'deny' : 'allow' });
  });
  return rules;
}

function readSg(rows: LabTableRow[], problems: LocalizedText[]): SgRule[] {
  const rules: SgRule[] = [];
  rows.forEach((row, index) => {
    const n = index + 1;
    const ports = parsePorts(row.ports ?? '');
    const source = (row.source ?? '').trim() || '0.0.0.0/0';
    if (!ports) problems.push(say('Security group row {n}: ports must be a number, a range, or "all".', 'Dòng security group {n}: cổng phải là một số, một khoảng, hoặc "all".', { n }));
    else if (!parseCidr(source)) problems.push(say('Security group row {n}: "{source}" is not a CIDR block.', 'Dòng security group {n}: "{source}" không phải là một dải CIDR.', { n, source }));
    else rules.push({ ports, source });
  });
  return rules;
}

const defaultRoute = (target: string): Route[] => {
  if (target === 'igw') return [local(), { destination: '0.0.0.0/0', target: ID.igw }];
  if (target === 'nat') return [local(), { destination: '0.0.0.0/0', target: ID.nat }];
  return [local()];
};

const DIRECTION_OPTIONS = [
  { value: 'in', label: L('inbound', 'inbound') },
  { value: 'out', label: L('outbound', 'outbound') },
];
const ACTION_OPTIONS = [
  { value: 'allow', label: L('ALLOW', 'ALLOW') },
  { value: 'deny', label: L('DENY', 'DENY') },
];

export const gatesLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Customers reach HTTPS, the abusive scanner and SSH stay out, and the private app instance can download updates.',
    'Khách hàng vào được HTTPS, máy quét gây hại và SSH bị chặn ngoài cửa, còn instance ứng dụng trong private subnet tải được bản cập nhật.',
  ),
  brief: L(
    `The VPC 10.0.0.0/16 has a **public** subnet 10.0.1.0/24 with a web server (public address ${WEB_PUBLIC_IP}) and a NAT gateway, and a private **app** subnet 10.0.11.0/24. Four gates decide every packet: the route table of each subnet, the web server's security group (stateful, allow rules only) and the public subnet's network ACL (stateless, numbered, first match wins, implicit deny). The app subnet keeps the default ACL, which allows everything. Each run makes five TCP connections. Watch the SYN-ACKs, not only the SYNs: clients choose a random source port between 1024 and 65535, and so does the NAT gateway.`,
    `VPC 10.0.0.0/16 có một subnet **public** 10.0.1.0/24 chứa máy chủ web (địa chỉ public ${WEB_PUBLIC_IP}) và một NAT gateway, cùng một subnet **app** private 10.0.11.0/24. Bốn cánh cổng quyết định số phận mọi gói tin: bảng định tuyến của từng subnet, security group của máy chủ web (stateful, chỉ có luật cho phép) và network ACL của subnet public (stateless, đánh số, luật khớp đầu tiên thắng, cuối cùng là chặn ngầm định). Subnet app giữ ACL mặc định, cho phép mọi thứ. Mỗi lần chạy thực hiện năm kết nối TCP. Hãy để ý các gói SYN-ACK chứ không chỉ gói SYN: client chọn cổng nguồn ngẫu nhiên trong khoảng 1024 đến 65535, và NAT gateway cũng vậy.`,
  ),
  params: [
    {
      id: 'publicRoute',
      kind: 'select',
      label: L('Public subnet: route for 0.0.0.0/0', 'Subnet public: tuyến cho 0.0.0.0/0'),
      options: [
        { value: 'igw', label: L(`Internet gateway ${ID.igw}`, `Internet gateway ${ID.igw}`) },
        { value: 'none', label: L('No default route', 'Không có tuyến mặc định') },
      ],
      default: 'igw',
    },
    {
      id: 'appRoute',
      kind: 'select',
      label: L('App subnet: route for 0.0.0.0/0', 'Subnet app: tuyến cho 0.0.0.0/0'),
      options: [
        { value: 'igw', label: L(`Internet gateway ${ID.igw}`, `Internet gateway ${ID.igw}`) },
        { value: 'nat', label: L(`NAT gateway ${ID.nat}`, `NAT gateway ${ID.nat}`) },
        { value: 'none', label: L('No default route', 'Không có tuyến mặc định') },
      ],
      default: 'igw',
    },
    {
      id: 'webSg',
      kind: 'table',
      label: L('web-sg: inbound rules (TCP)', 'web-sg: luật inbound (TCP)'),
      help: L('Security groups only allow. Outbound is left at the default, allow all, and replies to allowed connections always pass.', 'Security group chỉ có thể cho phép. Outbound giữ mặc định là cho phép tất cả, và gói trả lời của kết nối đã được cho phép luôn đi qua.'),
      columns: [
        { id: 'ports', label: L('Ports', 'Cổng'), placeholder: '443' },
        { id: 'source', label: L('Source', 'Nguồn'), placeholder: '0.0.0.0/0' },
      ],
      maxRows: 6,
      default: DEFAULT_SG,
    },
    {
      id: 'nacl',
      kind: 'table',
      label: L(`Network ACL ${ID.publicAcl} (public subnet), TCP`, `Network ACL ${ID.publicAcl} (subnet public), TCP`),
      help: L('Rules are evaluated from the lowest number up, separately for each direction; the first match decides. Inbound rules match the source address, outbound rules the destination. Anything unmatched is denied.', 'Các luật được xét từ số nhỏ nhất trở lên, riêng cho từng chiều; luật khớp đầu tiên quyết định. Luật inbound khớp theo địa chỉ nguồn, luật outbound khớp theo địa chỉ đích. Thứ gì không khớp đều bị chặn.'),
      columns: [
        { id: 'rule', label: L('Rule #', 'Số luật'), placeholder: '100' },
        { id: 'direction', label: L('Direction', 'Chiều'), options: DIRECTION_OPTIONS },
        { id: 'ports', label: L('Ports', 'Cổng'), placeholder: '443' },
        { id: 'cidr', label: L('Address', 'Địa chỉ'), placeholder: '0.0.0.0/0' },
        { id: 'action', label: L('Action', 'Hành động'), options: ACTION_OPTIONS },
      ],
      maxRows: 10,
      default: DEFAULT_NACL,
    },
  ],
  simulate(config): Trace {
    const problems: LocalizedText[] = [];
    const nacl = readNacl(Array.isArray(config.nacl) ? config.nacl : [], problems);
    const webSg = readSg(Array.isArray(config.webSg) ? config.webSg : [], problems);
    const net = twoTierVpc({
      id: 'cloud-vpc-gates-lab',
      title: L('Open the right gates', 'Mở đúng những cánh cổng'),
      publicRoutes: defaultRoute(config.publicRoute === 'none' ? 'none' : 'igw'),
      appRoutes: defaultRoute(typeof config.appRoute === 'string' ? config.appRoute : 'igw'),
      publicNacl: nacl,
      webSg,
      nat: { subnet: 'public', id: ID.nat },
      externals: ['customer-a', 'customer-b', 'scanner', 'repo'],
    });
    const sim = createSim(net);
    if (problems.length > 0) {
      sim.t.local('router', {
        status: 'error',
        title: L('Rows skipped', 'Các dòng bị bỏ qua'),
        detail: joinText([...problems, L('These rows were left out.', 'Các dòng này không được áp dụng.')]),
      });
    }
    const facts: Record<string, string | number | boolean> = { skipped: problems.length };
    for (const probe of PROBES) {
      sim.t.phase(say('{who} → {to}:{port}', '{who} → {to}:{port}', { who: WHO[probe.from], to: probe.to, port: probe.port }));
      const result = connect(sim, { from: probe.from, to: probe.to, port: probe.port, clientPort: probe.clientPort });
      facts[probe.id] = result.status;
      if (result.drop) facts[`${probe.id}.droppedBy`] = `${result.drop.component} (${result.drop.packet})`;
    }
    sim.t.phase(undefined);
    const passed = PROBES.every((probe) => facts[probe.id] === probe.want);
    return buildTrace(
      sim,
      {
        ok: passed,
        code: passed ? 'as-intended' : 'not-yet',
        summary: joinText(PROBES.map((probe) => say('{who} → {port}: {status}.', '{who} → {port}: {status}.', { who: WHO[probe.from], port: probe.port, status: STATUS[facts[probe.id] as ConnectResult['status']] }))),
      },
      facts,
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return PROBES.map((probe) => {
      const status = facts[probe.id] as ConnectResult['status'] | undefined;
      const droppedBy = facts[`${probe.id}.droppedBy`];
      return {
        id: probe.id,
        label: probe.label,
        passed: status === probe.want,
        ...(status
          ? { detail: droppedBy ? say('{status}; dropped by {by}', '{status}; bị drop bởi {by}', { status: STATUS[status], by: String(droppedBy) }) : STATUS[status] }
          : {}),
      };
    });
  },
};
