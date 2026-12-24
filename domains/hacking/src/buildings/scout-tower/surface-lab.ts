import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type LabTableRow, type StatePanel, type Trace } from '@techverse/lab-engine';
import { BACKUP, LAB_IP, LAB_NET, nmapTable, openPorts, probe, PUBLIC_IP, scan, ssTable, TESTER, ufwStatus, WORKBENCH, type Firewall, type FirewallRule, type Host, type Listener } from './scan';

/**
 * Lab: five services on the shop server, all reachable from everywhere. The
 * learner chooses the address each one binds to and writes the ufw rules. The
 * run scans the server from the internet and from a neighbour in the lab
 * network, then makes the connections the business depends on, then repeats
 * the scans with the firewall switched off.
 */

/** Some other device in the lab network, e.g. a meeting-room screen. It has no business with the server. */
export const NEIGHBOUR = '10.10.5.77';
const CUSTOMER = '198.51.100.23';

export const PORTS = [22, 80, 443, 5432, 6379, 9229] as const;
const SHOP_PORTS = [80, 443];

export type Bind = 'all' | 'lab' | 'loopback';

export const BIND_ADDRESSES: Record<Bind, string[]> = {
  all: ['0.0.0.0'],
  lab: ['127.0.0.1', LAB_IP],
  loopback: ['127.0.0.1'],
};

type ServiceId = 'nginx' | 'sshd' | 'redis' | 'postgres' | 'debug';

const SERVICES: { id: ServiceId; ports: number[]; service: string; process: string; version: string | null; label: LocalizedText; help: LocalizedText }[] = [
  { id: 'nginx', ports: [80, 443], service: 'http', process: 'nginx', version: 'nginx', label: L('nginx (80, 443): the shop', 'nginx (80, 443): cửa hàng'), help: L('Customers come from anywhere on the internet.', 'Khách hàng đến từ khắp nơi trên internet.') },
  { id: 'sshd', ports: [22], service: 'ssh', process: 'sshd', version: 'OpenSSH 9.6p1', label: L('sshd (22): administration', 'sshd (22): quản trị'), help: { en: `Administrators work from the workbench, ${WORKBENCH}.`, vi: `Quản trị viên làm việc từ workbench, ${WORKBENCH}.` } },
  { id: 'redis', ports: [6379], service: 'redis', process: 'redis-server', version: 'Redis 7.0.15', label: L('Redis (6379): sessions and cache', 'Redis (6379): session và cache'), help: L('Only the shop application uses it, at 127.0.0.1:6379.', 'Chỉ ứng dụng cửa hàng dùng nó, tại 127.0.0.1:6379.') },
  { id: 'postgres', ports: [5432], service: 'postgresql', process: 'postgres', version: 'PostgreSQL 16', label: L('Postgres (5432): orders', 'Postgres (5432): đơn hàng'), help: { en: `The shop uses it at 127.0.0.1:5432. The backup server, ${BACKUP}, dumps it every night over the lab network.`, vi: `Cửa hàng dùng nó tại 127.0.0.1:5432. Máy sao lưu, ${BACKUP}, dump nó mỗi đêm qua mạng lab.` } },
  { id: 'debug', ports: [9229], service: 'node-inspector', process: 'node', version: 'Node.js inspector', label: L('Node.js inspector (9229): debugging', 'Node.js inspector (9229): debug'), help: L('Whoever connects can run code in the shop. Developers reach it through an SSH tunnel that ends on the server itself.', 'Ai kết nối được thì chạy được mã bên trong cửa hàng. Lập trình viên tới nó qua một SSH tunnel kết thúc ngay trên máy chủ.') },
];

const BIND_OPTIONS = [
  { value: 'all', label: L('Every address (0.0.0.0)', 'Mọi địa chỉ (0.0.0.0)') },
  { value: 'lab', label: { en: `Loopback and the lab address (127.0.0.1, ${LAB_IP})`, vi: `Loopback và địa chỉ lab (127.0.0.1, ${LAB_IP})` } },
  { value: 'loopback', label: L('Loopback only (127.0.0.1)', 'Chỉ loopback (127.0.0.1)') },
];

const FROM_OPTIONS = [
  { value: 'any', label: L('Anywhere', 'Bất kỳ đâu') },
  { value: LAB_NET, label: { en: `Lab network ${LAB_NET}`, vi: `Mạng lab ${LAB_NET}` } },
  { value: WORKBENCH, label: { en: `Workbench ${WORKBENCH}`, vi: `Workbench ${WORKBENCH}` } },
  { value: BACKUP, label: { en: `Backup server ${BACKUP}`, vi: `Máy sao lưu ${BACKUP}` } },
];

const bindOf = (value: unknown): Bind => (value === 'lab' || value === 'loopback' ? value : 'all');

export function hostFor(config: LabConfig): Host {
  const listeners: Listener[] = SERVICES.flatMap((service) =>
    service.ports.map((port) => ({ port, service: service.service, process: service.process, bind: BIND_ADDRESSES[bindOf(config[service.id])], version: service.version })),
  );
  const rows = Array.isArray(config.rules) ? (config.rules as LabTableRow[]) : [];
  const rules: FirewallRule[] = rows
    .map((row) => ({ port: Number(row.port), action: 'allow' as const, from: row.from ?? 'any' }))
    .filter((rule) => (PORTS as readonly number[]).includes(rule.port) && FROM_OPTIONS.some((option) => option.value === rule.from));
  const firewall: Firewall = config.firewall === true ? { policy: 'deny', rules } : { policy: 'allow', rules: [] };
  return { name: 'shop', firewall, listeners };
}

export interface SurfaceReport {
  /** Ports open to a scan from the internet, and from the neighbour in the lab network. */
  outside: number[];
  inside: number[];
  /** The same two scans with the firewall switched off. */
  outsideBare: number[];
  insideBare: number[];
  customers: boolean;
  redis: boolean;
  postgres: boolean;
  admin: boolean;
  backup: boolean;
}

export function assess(host: Host): SurfaceReport {
  const bare: Host = { ...host, firewall: { policy: 'allow', rules: [] } };
  const open = (from: string, address: string, port: number) => probe(host, from, address, port) === 'open';
  return {
    outside: openPorts(host, TESTER, PUBLIC_IP, PORTS),
    inside: openPorts(host, NEIGHBOUR, LAB_IP, PORTS),
    outsideBare: openPorts(bare, TESTER, PUBLIC_IP, PORTS),
    insideBare: openPorts(bare, NEIGHBOUR, LAB_IP, PORTS),
    customers: SHOP_PORTS.every((port) => open(CUSTOMER, PUBLIC_IP, port)),
    redis: open('127.0.0.1', '127.0.0.1', 6379),
    postgres: open('127.0.0.1', '127.0.0.1', 5432),
    admin: open(WORKBENCH, LAB_IP, 22),
    backup: open(BACKUP, LAB_IP, 5432),
  };
}

/** What nobody but its rightful user should ever find open. */
const DATA_PORTS = [5432, 6379, 9229];
const without = (ports: readonly number[], allowed: readonly number[]) => ports.filter((port) => !allowed.includes(port));
const listPorts = (ports: readonly number[]) => (ports.length === 0 ? '—' : ports.join(', '));

function failures(report: SurfaceReport) {
  return {
    outside: without(report.outside, SHOP_PORTS),
    inside: report.inside.filter((port) => DATA_PORTS.includes(port)),
    outsideBare: without(report.outsideBare, SHOP_PORTS),
    // With the firewall off, Postgres cannot hide from the lab network: the backup needs that address.
    insideBare: report.insideBare.filter((port) => port === 6379 || port === 9229),
  };
}

export const shrinkSurfaceLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'A scan from the internet finds ports 80 and 443 and nothing else, a neighbour in the lab network finds no database, cache or debugger, and everybody who needs a service still reaches it.',
    'Quét từ internet chỉ thấy cổng 80 và 443, một thiết bị khác trong mạng lab không thấy cơ sở dữ liệu, cache hay cổng debug, và ai cần dịch vụ nào thì vẫn tới được dịch vụ đó.',
  ),
  brief: L(
    `The shop server has two addresses: \`${PUBLIC_IP}\` on the internet and \`${LAB_IP}\` in the lab network \`${LAB_NET}\`. Five services were installed with their defaults, and \`ufw\` was never enabled. For each service, choose the address it **binds** to. Then decide whether the firewall is on and which rules it has; once it is on, anything without a rule is dropped. Each run scans the server from outside and from \`${NEIGHBOUR}\`, a meeting-room screen that somebody has taken over, checks that the business still works, and repeats the scans with the firewall switched off, as happens during maintenance.`,
    `Máy chủ cửa hàng có hai địa chỉ: \`${PUBLIC_IP}\` trên internet và \`${LAB_IP}\` trong mạng lab \`${LAB_NET}\`. Năm dịch vụ được cài với cấu hình mặc định, còn \`ufw\` chưa từng được bật. Với mỗi dịch vụ, hãy chọn địa chỉ mà nó **gắn vào** (bind). Sau đó quyết định có bật tường lửa không và viết những quy tắc nào; khi đã bật, thứ gì không có quy tắc đều bị bỏ. Mỗi lần chạy sẽ quét máy chủ từ bên ngoài và từ \`${NEIGHBOUR}\`, một màn hình phòng họp đã bị chiếm quyền, kiểm tra công việc vẫn chạy, rồi quét lại khi tường lửa bị tắt, như vẫn thường xảy ra lúc bảo trì.`,
  ),
  params: [
    ...SERVICES.map((service) => ({ id: service.id, kind: 'select' as const, label: service.label, help: service.help, options: BIND_OPTIONS, default: 'all' })),
    { id: 'firewall', kind: 'toggle', label: L('Enable ufw, default deny incoming', 'Bật ufw, mặc định chặn chiều vào'), help: L('Off means every packet reaches the kernel, whatever the rules below say.', 'Tắt nghĩa là mọi gói tin đều tới được kernel, bất kể các quy tắc bên dưới.'), default: false },
    {
      id: 'rules',
      kind: 'table',
      label: L('ufw allow rules', 'Các quy tắc ufw allow'),
      columns: [
        { id: 'port', label: L('Port', 'Cổng'), options: PORTS.map((port) => ({ value: String(port), label: same(`${port}/tcp`) })) },
        { id: 'from', label: L('From', 'Từ'), options: FROM_OPTIONS },
      ],
      maxRows: 8,
      default: [
        { port: '22', from: 'any' },
        { port: '80', from: 'any' },
        { port: '443', from: 'any' },
      ],
    },
  ],
  simulate(config) {
    const host = hostFor(config);
    const bare: Host = { ...host, firewall: { policy: 'allow', rules: [] } };
    const report = assess(host);
    const failed = failures(report);
    const t = traceBuilder({
      id: 'hacking-shrink-surface',
      title: L('Who can reach what on the shop server', 'Ai tới được gì trên máy chủ cửa hàng'),
      nodes: [
        { id: 'internet', kind: 'internet', label: L('Internet scan', 'Quét từ internet'), caption: TESTER, position: { x: 0, y: 0 } },
        { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), caption: CUSTOMER, position: { x: 0, y: 150 } },
        { id: 'neighbour', kind: 'user', label: L('Hijacked screen', 'Màn hình bị chiếm'), caption: NEIGHBOUR, position: { x: 700, y: 0 } },
        { id: 'workbench', kind: 'client', label: L('Workbench', 'Workbench'), caption: WORKBENCH, position: { x: 700, y: 150 } },
        { id: 'backup', kind: 'storage', label: L('Backup server', 'Máy sao lưu'), caption: BACKUP, position: { x: 700, y: 300 } },
        { id: 'shop', kind: 'server', label: L('Shop server', 'Máy chủ cửa hàng'), caption: { en: `${PUBLIC_IP} and ${LAB_IP}`, vi: `${PUBLIC_IP} và ${LAB_IP}` }, position: { x: 350, y: 150 } },
      ],
      links: [
        { id: 'internet-shop', a: 'internet', b: 'shop', label: L('internet', 'internet') },
        { id: 'customer-shop', a: 'customer', b: 'shop', label: L('internet', 'internet') },
        { id: 'neighbour-shop', a: 'neighbour', b: 'shop', label: L('lab network', 'mạng lab') },
        { id: 'workbench-shop', a: 'workbench', b: 'shop', label: L('lab network', 'mạng lab') },
        { id: 'backup-shop', a: 'backup', b: 'shop', label: L('lab network', 'mạng lab') },
      ],
    });

    t.phase(L('Configuration', 'Cấu hình'));
    t.local('shop', {
      title: L('Services and firewall reloaded', 'Đã nạp lại dịch vụ và tường lửa'),
      detail: L('Two independent layers: a service that is not bound to an address cannot be reached there at all, and the firewall decides who may knock on the rest.', 'Hai lớp độc lập: dịch vụ không gắn vào một địa chỉ thì hoàn toàn không tới được qua địa chỉ đó, còn tường lửa quyết định ai được gõ cửa những thứ còn lại.'),
      state: [
        { id: 'ss', nodeId: 'shop', title: same('ss -tlnp'), rows: ssTable(host).map((line) => [line]) },
        { id: 'ufw', nodeId: 'shop', title: same('ufw status verbose'), rows: ufwStatus(host.firewall).map((line) => [line]) },
      ],
    });

    const scanPanel = (id: string, node: string, target: Host, from: string, address: string): StatePanel => ({
      id,
      nodeId: node,
      title: same(`nmap -sV -p ${PORTS.join(',')} ${address}`),
      rows: nmapTable(scan(target, from, address, PORTS)).map((line) => [line]),
    });
    const scanStep = (node: string, target: Host, from: string, address: string, open: readonly number[], bad: readonly number[], id: string) => {
      t.hop(node, 'shop', { duration: 40, title: { en: `Scan of ${address}`, vi: `Quét ${address}` }, detail: { en: `Six ports are probed from \`${from}\`.`, vi: `Sáu cổng được thăm dò từ \`${from}\`.` } });
      t.hop('shop', node, {
        duration: 40,
        status: bad.length > 0 ? 'error' : 'success',
        title: { en: `Open: ${listPorts(open)}`, vi: `Đang mở: ${listPorts(open)}` },
        detail: bad.length > 0 ? { en: `Should not be reachable from here: ${bad.join(', ')}.`, vi: `Không nên tới được từ đây: ${bad.join(', ')}.` } : L('Nothing here that this caller should not see.', 'Không có gì mà bên gọi này không nên thấy.'),
        state: [scanPanel(id, node, target, from, address)],
      });
    };

    t.phase(L('Scan from the internet', 'Quét từ internet'));
    scanStep('internet', host, TESTER, PUBLIC_IP, report.outside, failed.outside, 'scan-outside');
    t.phase(L('Scan from the lab network', 'Quét từ mạng lab'));
    scanStep('neighbour', host, NEIGHBOUR, LAB_IP, report.inside, failed.inside, 'scan-inside');

    t.phase(L('Is the business still running?', 'Công việc còn chạy không?'));
    t.hop('customer', 'shop', {
      status: report.customers ? 'delivered' : 'dropped',
      duration: 18,
      title: report.customers ? L('Customers open the shop', 'Khách mở được cửa hàng') : L('Customers cannot open the shop', 'Khách không mở được cửa hàng'),
      detail: L('Port 80 redirects to 443, so both have to answer the whole internet.', 'Cổng 80 chuyển hướng sang 443, nên cả hai phải trả lời toàn bộ internet.'),
    });
    t.local('shop', {
      status: report.redis && report.postgres ? 'success' : 'error',
      title: report.redis && report.postgres ? L('The shop reaches Redis and Postgres', 'Cửa hàng tới được Redis và Postgres') : L('The shop has lost Redis or Postgres', 'Cửa hàng mất kết nối tới Redis hoặc Postgres'),
      detail: L('The application connects to 127.0.0.1, which never leaves the machine and is not filtered.', 'Ứng dụng kết nối tới 127.0.0.1, đường này không rời khỏi máy và không bị lọc.'),
    });
    t.hop('workbench', 'shop', {
      status: report.admin ? 'delivered' : 'dropped',
      duration: 2,
      title: report.admin ? L('An administrator logs in with SSH', 'Quản trị viên đăng nhập bằng SSH') : L('SSH does not answer the workbench', 'SSH không trả lời workbench'),
      detail: report.admin ? { en: `\`ssh ops@${LAB_IP}\` connects.`, vi: `\`ssh ops@${LAB_IP}\` kết nối được.` } : L('Whoever changed the settings has just locked everyone out, including themselves.', 'Người vừa đổi cấu hình đã khoá tất cả mọi người ở ngoài, kể cả chính mình.'),
    });
    t.hop('backup', 'shop', {
      status: report.backup ? 'delivered' : 'dropped',
      duration: 2,
      title: report.backup ? L('The nightly dump runs', 'Bản dump hằng đêm chạy được') : L('The nightly dump fails', 'Bản dump hằng đêm thất bại'),
      detail: { en: `\`pg_dump -h ${LAB_IP}\` from the backup server.`, vi: `\`pg_dump -h ${LAB_IP}\` từ máy sao lưu.` },
    });

    t.phase(L('Firewall off for maintenance', 'Tắt tường lửa để bảo trì'));
    t.local('shop', { title: same('ufw disable'), detail: L('Somebody debugging a connection problem switches the filter off “for five minutes”. Only the bind addresses protect the server now.', 'Ai đó đang tìm lỗi kết nối và tắt bộ lọc “năm phút thôi”. Lúc này chỉ còn địa chỉ bind bảo vệ máy chủ.') });
    scanStep('internet', bare, TESTER, PUBLIC_IP, report.outsideBare, failed.outsideBare, 'scan-outside-bare');
    scanStep('neighbour', bare, NEIGHBOUR, LAB_IP, report.insideBare, failed.insideBare, 'scan-inside-bare');

    const facts = {
      'outside-extra': listPorts(failed.outside),
      'inside-extra': listPorts(failed.inside),
      'bare-extra': listPorts([...new Set([...failed.outsideBare, ...failed.insideBare])].sort((a, b) => a - b)),
      customers: report.customers,
      app: report.redis && report.postgres,
      admin: report.admin,
      backup: report.backup,
    };
    const working = report.customers && facts.app && report.admin && report.backup;
    const tight = failed.outside.length + failed.inside.length + failed.outsideBare.length + failed.insideBare.length === 0;
    return t.build(
      {
        ok: working && tight,
        code: working && tight ? 'minimal' : working ? 'exposed' : 'broken',
        summary: {
          en: `Open to the internet: ${listPorts(report.outside)}. Open to a neighbour: ${listPorts(report.inside)}. ${working ? 'Everything the business needs still works.' : 'Something the business needs has stopped working.'}`,
          vi: `Mở với internet: ${listPorts(report.outside)}. Mở với máy cùng mạng: ${listPorts(report.inside)}. ${working ? 'Mọi thứ công việc cần vẫn chạy.' : 'Có thứ công việc cần đã ngừng chạy.'}`,
        },
      },
      facts,
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const extra = (id: string): Pick<LabCheckResult, 'passed' | 'detail'> => {
      const ports = String(facts[id] ?? '?');
      return ports === '—' ? { passed: true } : { passed: false, detail: { en: `Also open: ${ports}`, vi: `Còn mở: ${ports}` } };
    };
    return [
      { id: 'outside', label: L('The internet sees at most ports 80 and 443', 'Internet chỉ thấy nhiều nhất cổng 80 và 443'), ...extra('outside-extra') },
      { id: 'inside', label: L('A neighbour in the lab network finds no Postgres, Redis or debugger', 'Máy cùng mạng lab không thấy Postgres, Redis hay cổng debug'), ...extra('inside-extra') },
      { id: 'customers', label: L('Customers reach the shop on 80 and 443', 'Khách hàng vào được cửa hàng qua 80 và 443'), passed: facts.customers === true },
      { id: 'app', label: L('The shop still has its cache and its database', 'Cửa hàng vẫn có cache và cơ sở dữ liệu'), passed: facts.app === true },
      { id: 'admin', label: L('Administrators can log in from the workbench', 'Quản trị viên đăng nhập được từ workbench'), passed: facts.admin === true },
      { id: 'backup', label: L('The backup server can dump Postgres', 'Máy sao lưu dump được Postgres'), passed: facts.backup === true },
      { id: 'bare', label: L('With the firewall off, the internet still finds only the shop, and nobody finds Redis or the debugger', 'Khi tường lửa tắt, internet vẫn chỉ thấy cửa hàng, và không ai thấy Redis hay cổng debug'), ...extra('bare-extra') },
    ];
  },
};
