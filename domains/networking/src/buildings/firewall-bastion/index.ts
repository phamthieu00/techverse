import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, LabDefinition, LabTableRow, Trace } from '@techverse/lab-engine';
import {
  ADDR,
  connect,
  createSim,
  describeRule,
  homeNetwork,
  iptables,
  ncOutput,
  parseIp,
  ping,
  pingOutput,
  ruleProblems,
  say,
  ssListening,
  WEB_INPUT,
  type Chain,
  type ConnectResult,
  type FirewallRule,
  type Network,
  type RuleAction,
  type RuleProtocol,
  type Sim,
} from '../../sim';
import { silentBranch } from './silent-branch';
import { tunnelLab } from './tunnel-lab';
import { tunnelScenario } from './tunnel-scenarios';

const ip = (text: string) => parseIp(text) ?? 0;

const STATUS_TEXT: Record<ConnectResult['status'], LocalizedText> = {
  established: L('connected', 'đã kết nối'),
  refused: L('refused at once', 'bị từ chối ngay'),
  unreachable: L('unreachable', 'không tới được'),
  timeout: L('timed out', 'hết thời gian chờ'),
};

function shopNetwork(id: string, title: LocalizedText, webInput: Chain, lanes?: string[]): Network {
  return homeNetwork({ id, title, servers: ['web', 'outsider'], overrides: { web: { firewall: { input: webInput } } }, ...(lanes ? { lanes } : {}) });
}

/** The web server's INPUT counters as a state panel, the way `iptables -L -v` would show them. */
function counterPanel(sim: Sim, title: LocalizedText) {
  const chain = sim.device('web').firewall?.input;
  const counters = sim.counters('web', 'input');
  sim.local('web', {
    title,
    detail: L('Every rule counts the packets it matched. A rule that should match but stays at zero is the first clue that an earlier rule took its traffic.', 'Mỗi luật đếm số gói nó đã khớp. Một luật lẽ ra phải khớp mà vẫn đứng ở số 0 là manh mối đầu tiên cho thấy một luật phía trước đã giành mất lưu lượng của nó.'),
    state: [
      {
        id: 'web-input',
        title: L('Web server: INPUT chain', 'Máy chủ web: chain INPUT'),
        columns: ['#', 'pkts', 'rule'],
        rows: [
          ...(chain?.rules ?? []).map((rule, index) => [String(index + 1), String(counters.rules[index]?.packets ?? 0), describeRule(rule)]),
          ['', String(counters.policy.packets), `policy ${(chain?.policy ?? 'allow').toUpperCase()}`],
        ],
      },
    ],
  });
}

// --- Visualization: allow, drop, reject --------------------------------------------------

/** The lesson's chain, plus a REJECT for SMTP so all three outcomes can be shown. */
const SHOWCASE_INPUT: Chain = {
  policy: WEB_INPUT.policy,
  rules: [...WEB_INPUT.rules, { action: 'reject', protocol: 'tcp', source: 'any', port: '25' }],
};

function verdictScenario(kind: 'allow' | 'drop' | 'reject'): Trace {
  const sim = createSim(shopNetwork(`verdict-${kind}`, L('Allow versus drop', 'Cho qua và chặn'), SHOWCASE_INPUT, ['outsider', 'internet', 'web']), { explain: true });
  const port = kind === 'allow' ? 443 : kind === 'drop' ? 22 : 25;
  const detail = {
    allow: L('A customer at a café opens https://shop.techverse.example. Rule 2 of the web server’s INPUT chain allows TCP 443 from anywhere.', 'Một khách hàng ở quán cà phê mở https://shop.techverse.example. Luật 2 trong chain INPUT của máy chủ web cho phép TCP 443 từ bất kỳ đâu.'),
    drop: L('The same customer tries SSH. Only the office’s public address may use port 22, so no rule matches and the chain’s policy decides: DROP.', 'Cũng khách hàng đó thử SSH. Chỉ địa chỉ công khai của văn phòng mới được dùng cổng 22, nên không luật nào khớp và chính sách của chain quyết định: DROP.'),
    reject: L('A misconfigured mail client tries port 25. The last rule REJECTs it, which sends an ICMP error back instead of staying silent.', 'Một trình gửi thư cấu hình sai thử cổng 25. Luật cuối cùng REJECT nó, tức là gửi lại một lỗi ICMP thay vì im lặng.'),
  }[kind];
  sim.phase(say('Café laptop → web server, TCP {port}', 'Laptop ở quán cà phê → máy chủ web, TCP {port}', { port }));
  const result = connect(sim, { client: 'outsider', serverIp: ip(ADDR.web), port, clientPort: 49152, detail });
  counterPanel(sim, L('The counters afterwards', 'Bộ đếm sau đó'));
  const summary = {
    allow: L('Allowed: the handshake completed in a few milliseconds.', 'Cho qua: quá trình bắt tay hoàn tất chỉ trong vài mili giây.'),
    drop: say('Dropped: the client heard nothing, retransmitted its SYN, and gave up after {s} s. A DROP costs the sender time and tells an attacker nothing.', 'Bị DROP: client không nghe thấy gì, gửi lại SYN, rồi bỏ cuộc sau {s} giây. DROP làm bên gửi mất thời gian và không cho kẻ tấn công biết gì.', { s: Math.round(result.elapsed / 1000) }),
    reject: say('Rejected: an ICMP port-unreachable came back and the connection failed after {ms} ms. Fast and honest, which is what you want inside your own network.', 'Bị REJECT: một gói ICMP port unreachable được gửi về và kết nối thất bại sau {ms} ms. Nhanh và rõ ràng, đúng thứ bạn muốn bên trong mạng của chính mình.', { ms: result.elapsed }),
  }[kind];
  const expected = { allow: 'established', drop: 'timeout', reject: 'refused' }[kind];
  return sim.build({ ok: result.status === expected, code: result.status, summary });
}

// --- Lab: rule editor --------------------------------------------------------------------

const ACTION_OPTIONS = [
  { value: 'allow', label: L('ACCEPT', 'ACCEPT') },
  { value: 'drop', label: L('DROP', 'DROP') },
  { value: 'reject', label: L('REJECT', 'REJECT') },
];
const PROTOCOL_OPTIONS = ['tcp', 'udp', 'icmp', 'any'].map((value) => ({ value, label: L(value, value) }));
const STATE_OPTIONS = [
  { value: 'any', label: L('any', 'bất kỳ') },
  { value: 'established', label: L('established', 'đã thiết lập') },
];

/** The chain from the lesson’s shadowing mistake: rule 2 catches every TCP packet before 443 and 22 are considered. */
const SHADOWED: LabTableRow[] = [
  { action: 'allow', protocol: 'any', source: 'any', port: 'any', state: 'established' },
  { action: 'drop', protocol: 'tcp', source: 'any', port: 'any', state: 'any' },
  { action: 'allow', protocol: 'tcp', source: 'any', port: '443', state: 'any' },
  { action: 'allow', protocol: 'tcp', source: ADDR.edgeWan, port: '22', state: 'any' },
  { action: 'allow', protocol: 'icmp', source: 'any', port: 'any', state: 'any' },
];

interface Probe {
  id: string;
  client: 'laptop' | 'outsider';
  port: number;
  want: ConnectResult['status'][];
  label: LocalizedText;
}

const PROBES: Probe[] = [
  { id: 'office-https', client: 'laptop', port: 443, want: ['established'], label: L('Office → HTTPS connects', 'Văn phòng → HTTPS kết nối được') },
  { id: 'office-ssh', client: 'laptop', port: 22, want: ['established'], label: L('Office → SSH connects', 'Văn phòng → SSH kết nối được') },
  { id: 'public-https', client: 'outsider', port: 443, want: ['established'], label: L('Customer → HTTPS connects', 'Khách hàng → HTTPS kết nối được') },
  { id: 'public-ssh', client: 'outsider', port: 22, want: ['timeout', 'refused'], label: L('Customer → SSH is blocked', 'Khách hàng → SSH bị chặn') },
];

const CLIENT_NAME: Record<Probe['client'], LocalizedText> = {
  laptop: L('Office laptop', 'Laptop văn phòng'),
  outsider: L('Café laptop', 'Laptop ở quán cà phê'),
};

function rowToRule(row: LabTableRow): FirewallRule {
  return {
    action: (row.action ?? 'allow') as RuleAction,
    protocol: (row.protocol ?? 'any') as RuleProtocol,
    source: (row.source ?? '').trim() || 'any',
    port: (row.port ?? '').trim() || 'any',
    state: row.state === 'established' ? 'established' : 'any',
  };
}

const ruleLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Let HTTPS in from everyone and SSH only from the office, and deny everything else.', 'Cho HTTPS vào từ mọi nơi, SSH chỉ từ văn phòng, và chặn mọi thứ còn lại.'),
  brief: L(
    'This is the web server’s INPUT chain from the lesson, with the mistake still in it. Rules are checked top to bottom and the first match wins; a packet that matches nothing gets the policy. The office reaches the server through NAT, so its packets arrive from **203.0.113.10**; customers arrive from their own addresses, here 192.0.2.200. Each run makes four connections and shows the counters.',
    'Đây là chain INPUT của máy chủ web trong bài học, vẫn còn nguyên lỗi sai. Các luật được xét từ trên xuống và luật khớp đầu tiên thắng; gói không khớp luật nào sẽ theo chính sách mặc định. Văn phòng đi tới máy chủ qua NAT, nên gói của nó đến từ **203.0.113.10**; khách hàng đến từ địa chỉ của chính họ, ở đây là 192.0.2.200. Mỗi lần chạy thực hiện bốn kết nối và hiện bộ đếm.',
  ),
  params: [
    {
      id: 'rules',
      kind: 'table',
      label: L('INPUT rules, in order', 'Các luật INPUT, theo thứ tự'),
      help: L('Source: an address, a prefix such as 203.0.113.0/24, or “any”. Port: a number, a range such as 8000-8099, or “any”.', 'Nguồn: một địa chỉ, một tiền tố như 203.0.113.0/24, hoặc “any”. Cổng: một số, một khoảng như 8000-8099, hoặc “any”.'),
      columns: [
        { id: 'action', label: L('Action', 'Hành động'), options: ACTION_OPTIONS },
        { id: 'protocol', label: L('Protocol', 'Giao thức'), options: PROTOCOL_OPTIONS },
        { id: 'source', label: L('Source', 'Nguồn'), placeholder: 'any' },
        { id: 'port', label: L('Port', 'Cổng'), placeholder: 'any' },
        { id: 'state', label: L('State', 'Trạng thái'), options: STATE_OPTIONS },
      ],
      maxRows: 8,
      default: SHADOWED,
    },
    {
      id: 'policy',
      kind: 'select',
      label: L('Policy (when no rule matches)', 'Chính sách (khi không luật nào khớp)'),
      options: [
        { value: 'drop', label: L('DROP', 'DROP') },
        { value: 'allow', label: L('ACCEPT', 'ACCEPT') },
      ],
      default: 'drop',
    },
  ],
  simulate(config) {
    const rows = Array.isArray(config.rules) ? (config.rules as LabTableRow[]) : [];
    const rules: FirewallRule[] = [];
    const problems: LocalizedText[] = [];
    rows.forEach((row, index) => {
      const rule = rowToRule(row);
      const issues = ruleProblems(rule);
      if (issues.length === 0) rules.push(rule);
      else problems.push(...issues.map((issue) => say('Rule {n}: {issue}', 'Luật {n}: {issue}', { n: index + 1, issue })));
    });
    const policy = config.policy === 'allow' ? 'allow' : 'drop';
    const sim = createSim(shopNetwork('rule-lab', L('Rule editor', 'Soạn bộ luật'), { policy, rules }));
    if (problems.length > 0) {
      sim.local('web', {
        title: L('Rules skipped', 'Luật bị bỏ qua'),
        detail: { en: `${problems.map((problem) => problem.en).join(' ')} These rows were left out of the chain.`, vi: `${problems.map((problem) => problem.vi).join(' ')} Các dòng này không được đưa vào chain.` },
        status: 'error',
      });
    }
    const facts: Record<string, string | number | boolean> = { policy, skipped: problems.length };
    PROBES.forEach((probe, index) => {
      sim.phase(say('{who} → TCP {port}', '{who} → TCP {port}', { who: CLIENT_NAME[probe.client], port: probe.port }));
      const result = connect(sim, { client: probe.client, serverIp: ip(ADDR.web), port: probe.port, clientPort: 51514 + index * 2 });
      facts[probe.id] = result.status;
    });
    counterPanel(sim, L('Counters after the four connections', 'Bộ đếm sau bốn kết nối'));
    const passed = PROBES.every((probe) => probe.want.includes(String(facts[probe.id]) as ConnectResult['status']));
    return sim.build(
      {
        ok: passed && policy === 'drop',
        code: passed ? 'as-intended' : 'not-yet',
        summary: {
          en: PROBES.map((probe) => `${CLIENT_NAME[probe.client].en} → ${probe.port}: ${STATUS_TEXT[facts[probe.id] as ConnectResult['status']].en}`).join(' · '),
          vi: PROBES.map((probe) => `${CLIENT_NAME[probe.client].vi} → ${probe.port}: ${STATUS_TEXT[facts[probe.id] as ConnectResult['status']].vi}`).join(' · '),
        },
      },
      facts,
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    return [
      ...PROBES.map((probe) => ({
        id: probe.id,
        label: probe.label,
        passed: probe.want.includes(String(facts[probe.id]) as ConnectResult['status']),
        detail: STATUS_TEXT[String(facts[probe.id]) as ConnectResult['status']],
      })),
      {
        id: 'default-deny',
        label: L('Anything not allowed is denied: the policy is DROP', 'Mọi thứ không được cho phép đều bị chặn: chính sách là DROP'),
        passed: facts.policy === 'drop',
      },
    ];
  },
};

// --- Challenge: who blocked 443? ------------------------------------------------------------

/** This morning’s change: HTTPS limited to “the office”, written as the office’s private range. */
const BROKEN_INPUT: Chain = {
  policy: 'drop',
  rules: [
    { action: 'allow', protocol: 'any', source: 'any', port: 'any', state: 'established' },
    { action: 'allow', protocol: 'tcp', source: '192.168.10.0/24', port: '443' },
    { action: 'allow', protocol: 'tcp', source: ADDR.edgeWan, port: '22' },
    { action: 'allow', protocol: 'icmp', source: 'any', port: 'any' },
  ],
};

function withHttpsFrom(source: string): Chain {
  return { ...BROKEN_INPUT, rules: BROKEN_INPUT.rules.map((rule, index) => (index === 1 ? { ...rule, source } : rule)) };
}

const FIXED_CHAINS: Record<string, Chain> = {
  'source-any': withHttpsFrom('any'),
  'source-office-public': withHttpsFrom(ADDR.edgeWan),
  'allow-laptop': { ...BROKEN_INPUT, rules: [...BROKEN_INPUT.rules, { action: 'allow', protocol: 'tcp', source: ADDR.laptop, port: '443' }] },
};

function challengeNetwork(fix?: string): Network {
  const network = shopNetwork(fix ? `who-blocked-${fix}` : 'who-blocked', L('Who blocked 443?', 'Ai đã chặn cổng 443?'), FIXED_CHAINS[fix ?? ''] ?? BROKEN_INPUT);
  if (fix !== 'open-edge') return network;
  return {
    ...network,
    devices: network.devices.map((device) =>
      device.id === 'edge' && device.firewall?.forward
        ? { ...device, firewall: { ...device.firewall, forward: { ...device.firewall.forward, rules: [...device.firewall.forward.rules, { action: 'allow' as const, protocol: 'tcp' as const, source: 'any', port: '443' }] } } }
        : device,
    ),
  };
}

function shopAttempt(fix?: string) {
  const sim = createSim(challengeNetwork(fix));
  sim.phase(L('From the office', 'Từ văn phòng'));
  const office = connect(sim, {
    client: 'laptop',
    serverIp: ip(ADDR.web),
    port: 443,
    detail: L('Someone in the office opens https://shop.techverse.example.', 'Một người trong văn phòng mở https://shop.techverse.example.'),
  });
  sim.phase(L('From a customer', 'Từ một khách hàng'));
  const customer = connect(sim, {
    client: 'outsider',
    serverIp: ip(ADDR.web),
    port: 443,
    clientPort: 49152,
    detail: L('A customer at a café opens the same page.', 'Một khách hàng ở quán cà phê mở cùng trang đó.'),
  });
  const ok = office.status === 'established' && customer.status === 'established';
  const trace = sim.build(
    {
      ok,
      code: ok ? 'shop-open' : 'shop-down',
      summary: say('Office: {office}. Customer: {customer}.', 'Văn phòng: {office}. Khách hàng: {customer}.', { office: STATUS_TEXT[office.status], customer: STATUS_TEXT[customer.status] }),
    },
    { office: office.status, customer: customer.status },
  );
  return { sim, office, customer, trace };
}

const FEEDBACK: Record<string, LocalizedText> = {
  'source-any': L('Rule 2 now allows HTTPS from anywhere, which is what a public shop needs. Both the office and the customer connect, and rule 2’s counter finally moves.', 'Luật 2 giờ cho phép HTTPS từ mọi nơi, đúng thứ một cửa hàng công khai cần. Cả văn phòng lẫn khách hàng đều kết nối được, và bộ đếm của luật 2 cuối cùng cũng nhảy số.'),
  'source-office-public': L('The office is back, because its packets do come from 203.0.113.10 after NAT. Customers are still dropped: the shop is meant for everyone.', 'Văn phòng đã vào lại được, vì gói của nó sau NAT đúng là đến từ 203.0.113.10. Khách hàng thì vẫn bị DROP: cửa hàng là dành cho mọi người.'),
  'allow-laptop': L('The web server never sees 192.168.10.20: the edge router rewrites it to 203.0.113.10 before the packet leaves the office. The new rule matches nothing.', 'Máy chủ web không bao giờ thấy 192.168.10.20: router biên đã đổi nó thành 203.0.113.10 trước khi gói rời văn phòng. Luật mới không khớp được gì.'),
  'restart-nginx': L('nginx was listening all along (see `ss -ltnp`). The SYN never reaches it.', 'nginx vẫn luôn lắng nghe (xem `ss -ltnp`). Gói SYN không bao giờ tới được nó.'),
  'open-edge': L('The edge router already forwards everything from the office; its counters show the SYNs going out. The packets are dropped at the server.', 'Router biên vốn đã chuyển tiếp mọi thứ từ văn phòng; bộ đếm của nó cho thấy các gói SYN đã đi ra. Gói tin bị DROP ở máy chủ.'),
};

const whoBlocked443: ChallengeDefinition = {
  brief: L(
    'This morning an engineer “tightened” the web server’s firewall. Since then https://shop.techverse.example hangs for the office and for customers alike, while SSH from the office still works and the server answers ping.',
    'Sáng nay một kỹ sư đã “siết” tường lửa của máy chủ web. Từ đó https://shop.techverse.example bị treo với cả văn phòng lẫn khách hàng, trong khi SSH từ văn phòng vẫn chạy và máy chủ vẫn trả lời ping.',
  ),
  objective: L('The shop opens for the office and for customers.', 'Cửa hàng mở được cho cả văn phòng lẫn khách hàng.'),
  symptom: () => shopAttempt().trace,
  diagnostics: [
    { id: 'ping', label: L('Ping the web server', 'Ping máy chủ web'), command: `ping -c 2 ${ADDR.web}`, run: () => `$ ping -c 2 ${ADDR.web}\n${pingOutput(ip(ADDR.web), ping(createSim(challengeNetwork()), 'laptop', ip(ADDR.web), { count: 2 }))}` },
    { id: 'nc443', label: L('Test port 443 from the office', 'Kiểm tra cổng 443 từ văn phòng'), command: `nc -vz -w 5 ${ADDR.web} 443`, run: () => ncOutput(ADDR.web, 443, shopAttempt().office) },
    {
      id: 'nc22',
      label: L('Test port 22 from the office', 'Kiểm tra cổng 22 từ văn phòng'),
      command: `nc -vz -w 5 ${ADDR.web} 22`,
      run: () => ncOutput(ADDR.web, 22, connect(createSim(challengeNetwork()), { client: 'laptop', serverIp: ip(ADDR.web), port: 22 })),
    },
    { id: 'ss', label: L('What is listening on the web server', 'Những gì đang lắng nghe trên máy chủ web'), command: 'ss -ltnp', run: () => `# web server\n${ssListening(challengeNetwork(), 'web')}` },
    { id: 'edge-forward', label: L('Edge router FORWARD chain, after the attempts', 'Chain FORWARD của router biên, sau các lần thử'), command: 'iptables -L FORWARD -n -v', run: () => `# edge router\n${iptables(shopAttempt().sim, 'edge', 'forward')}` },
    { id: 'web-input', label: L('Web server INPUT chain, after the attempts', 'Chain INPUT của máy chủ web, sau các lần thử'), command: 'iptables -L INPUT -n -v', run: () => `# web server\n${iptables(shopAttempt().sim, 'web', 'input')}` },
  ],
  fixes: [
    { id: 'restart-nginx', label: L('Restart nginx', 'Khởi động lại nginx') },
    { id: 'open-edge', label: L('Allow TCP 443 in the edge router’s FORWARD chain', 'Cho phép TCP 443 trong chain FORWARD của router biên') },
    { id: 'allow-laptop', label: L('Add a rule allowing TCP 443 from 192.168.10.20', 'Thêm luật cho phép TCP 443 từ 192.168.10.20') },
    { id: 'source-office-public', label: L('Change rule 2’s source to 203.0.113.10', 'Đổi nguồn của luật 2 thành 203.0.113.10') },
    { id: 'source-any', label: L('Change rule 2’s source to any', 'Đổi nguồn của luật 2 thành any') },
  ],
  attempt(fixId) {
    const { trace } = shopAttempt(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('A timeout with no error means a DROP somewhere. ping and SSH get through, so the path works; only 443 is affected.', 'Hết thời gian chờ mà không có lỗi nghĩa là có một DROP ở đâu đó. ping và SSH vẫn qua được, nên đường đi vẫn tốt; chỉ cổng 443 bị ảnh hưởng.'),
    L('Compare the counters: which chain’s policy is counting packets, and which rule that should match stays at zero?', 'So sánh bộ đếm: chính sách của chain nào đang đếm gói, và luật nào lẽ ra phải khớp mà vẫn đứng ở số 0?'),
    L('Rule 2 matches on the source address. What source address does a packet from the office carry by the time it reaches the internet?', 'Luật 2 khớp theo địa chỉ nguồn. Khi tới Internet, gói từ văn phòng mang địa chỉ nguồn nào?'),
  ],
  solution: L(
    'Rule 2 was meant to say “HTTPS from our users”, but it was written as `-s 192.168.10.0/24`, the office’s private range. No packet on the internet carries that source: the office arrives as 203.0.113.10 after NAT, and customers come from their own addresses. Nothing matches rule 2, the policy DROPs the SYN, and browsers wait. The counters give it away: rule 2 stays at 0 while the policy counts every retransmission. A public website must accept 443 from any source; restrict administrative ports such as 22 instead, as rule 3 does.',
    'Luật 2 vốn định nói “HTTPS từ người dùng của ta”, nhưng lại được viết là `-s 192.168.10.0/24`, dải địa chỉ riêng của văn phòng. Không gói nào trên Internet mang nguồn đó: văn phòng đến dưới địa chỉ 203.0.113.10 sau NAT, còn khách hàng đến từ địa chỉ của chính họ. Không gì khớp luật 2, chính sách DROP gói SYN, và trình duyệt cứ chờ. Bộ đếm để lộ điều này: luật 2 đứng yên ở 0 trong khi chính sách đếm từng lần gửi lại. Một trang web công khai phải nhận cổng 443 từ mọi nguồn; thay vào đó hãy giới hạn các cổng quản trị như 22, như luật 3 đang làm.',
  ),
};

// --- Building ----------------------------------------------------------------------------

export const content: BuildingContent = {
  units: {
    'networking.firewall-bastion.firewall-rules': theoryUnit({
      en: () => import('./lessons/firewall-rules.en'),
      vi: () => import('./lessons/firewall-rules.vi'),
    }),
    'networking.firewall-bastion.allow-vs-drop': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The web server’s INPUT chain from the lesson decides three connections from the same customer. Watch what the client experiences in each case: an answer, silence and retransmissions, or a fast error.',
        'Chain INPUT của máy chủ web trong bài học quyết định ba kết nối từ cùng một khách hàng. Hãy xem client trải qua gì trong từng trường hợp: được trả lời, im lặng kèm gửi lại, hay một lỗi nhanh.',
      ),
      scenarios: [
        { id: 'allowed', label: L('ACCEPT: HTTPS', 'ACCEPT: HTTPS'), description: L('Rule 2 matches.', 'Luật 2 khớp.'), build: () => verdictScenario('allow') },
        { id: 'dropped', label: L('DROP: SSH from outside', 'DROP: SSH từ bên ngoài'), description: L('No rule matches; the policy drops.', 'Không luật nào khớp; chính sách DROP.'), build: () => verdictScenario('drop') },
        { id: 'rejected', label: L('REJECT: SMTP', 'REJECT: SMTP'), description: L('An ICMP error comes back.', 'Một lỗi ICMP được gửi về.'), build: () => verdictScenario('reject') },
      ],
    },
    'networking.firewall-bastion.rule-editor': { kind: 'lab', lab: ruleLab },
    'networking.firewall-bastion.who-blocked-443': { kind: 'challenge', challenge: whoBlocked443 },
    'networking.firewall-bastion.wireguard-tunnels': theoryUnit({
      en: () => import('./lessons/wireguard-tunnels.en'),
      vi: () => import('./lessons/wireguard-tunnels.vi'),
    }),
    'networking.firewall-bastion.inside-the-tunnel': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A laptop and the VPN gateway of an office. Watch which keys and which addresses each side checks: on the first packet, when the laptop moves to another network, and when a packet carries an address that does not belong to its sender.',
        'Một laptop và VPN gateway của một văn phòng. Hãy xem mỗi bên kiểm tra khoá nào và địa chỉ nào: ở gói tin đầu tiên, khi laptop chuyển sang mạng khác, và khi một gói mang địa chỉ không thuộc về bên gửi.',
      ),
      scenarios: [
        { id: 'ping', label: L('The first packet', 'Gói tin đầu tiên'), description: L('Peer lookup, handshake, encapsulation, source check.', 'Tra peer, handshake, đóng gói, kiểm tra nguồn.'), build: () => tunnelScenario('ping') },
        { id: 'roaming', label: L('Changing networks', 'Đổi mạng'), description: L('The endpoint follows the key.', 'Endpoint đi theo khoá.'), build: () => tunnelScenario('roaming') },
        { id: 'filtered', label: L('Wrong source address', 'Sai địa chỉ nguồn'), description: L('A valid key is not enough.', 'Khoá hợp lệ là chưa đủ.'), build: () => tunnelScenario('filtered') },
      ],
    },
    'networking.firewall-bastion.wireguard-lab': { kind: 'lab', lab: tunnelLab },
    'networking.firewall-bastion.the-silent-branch': { kind: 'challenge', challenge: silentBranch },
  },
};
