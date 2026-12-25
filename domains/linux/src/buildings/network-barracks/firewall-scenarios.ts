import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { accept, decide, ESTABLISHED, load, LOOPBACK, ruleText, SSH_FROM_ADMIN, tableText, type Command, type Packet, type Rule, type Table } from './nft';

/**
 * Three surprises of a host firewall: a ruleset that covers only half of the
 * traffic, an accept that is not the last word, and a reload that stops
 * half-way while the open session goes on as if nothing had happened.
 */

const lines = (id: string, nodeId: string, title: LocalizedText, rows: string[]): StatePanel => ({ id, nodeId, title, rows: rows.map((row) => [row]) });
const trace = (log: string[]) => log.map((line) => `trace id 3c5eb15e ${line}`);

const INTERNET_4: Omit<Packet, 'dport'> = { version: 4, iif: 'eth0', saddr: '203.0.113.50', proto: 'tcp', state: 'new' };
const INTERNET_6: Omit<Packet, 'dport'> = { version: 6, iif: 'eth0', saddr: '2001:db8:bad::50', proto: 'tcp', state: 'new' };

const NODES: TraceNode[] = [
  { id: 'internet', kind: 'internet', label: same('Internet'), caption: '203.0.113.50, 2001:db8:bad::50', position: { x: 0, y: 160 } },
  { id: 'filter', kind: 'firewall', label: L('Hook input', 'Hook input'), caption: 'nftables', position: { x: 300, y: 160 } },
  { id: 'nginx', kind: 'server', label: same('nginx'), caption: '*:443', position: { x: 600, y: 60 } },
  { id: 'postgres', kind: 'database', label: same('postgres'), caption: '*:5432', position: { x: 600, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'internet-filter', a: 'internet', b: 'filter', label: 'eth0' },
  { id: 'filter-nginx', a: 'filter', b: 'nginx', label: ':443' },
  { id: 'filter-postgres', a: 'filter', b: 'postgres', label: ':5432' },
];
const LANES = ['internet', 'filter', 'nginx', 'postgres'];

const webTable = (family: 'ip' | 'inet'): Table => ({ family, name: 'filter', chains: [{ name: 'input', hook: 'input', priority: 0, policy: 'drop', rules: [ESTABLISHED, LOOPBACK, accept(443)] }] });

export function familyScenario(): Trace {
  const t = traceBuilder({ id: 'linux-nft-family', title: L('Closed on IPv4, open on IPv6', 'Đóng trên IPv4, mở trên IPv6'), nodes: NODES, links: LINKS, lanes: LANES });
  const probe = (tables: Table[], version: 4 | 6, port: 443 | 5432, detail: LocalizedText) => {
    const decision = decide(tables, 'input', { ...(version === 4 ? INTERNET_4 : INTERNET_6), dport: port });
    const passed = decision.verdict === 'accept';
    const wanted = passed === (port === 443);
    t.hop('internet', 'filter', { title: same(`IPv${version}, tcp dport ${port}`), detail, state: [lines('trace', 'filter', same('nft monitor trace'), decision.log.length ? trace(decision.log) : ['# no chain on this hook for IPv6'])] });
    if (passed) t.hop('filter', port === 443 ? 'nginx' : 'postgres', { status: wanted ? 'success' : 'error', title: wanted ? L('Connected', 'Kết nối được') : L('The database answers the internet', 'Database trả lời cả internet'), detail: wanted ? L('This port is meant to be open.', 'Cổng này vốn phải mở.') : L('No rule was asked. The kernel has no chain for this packet, so it is accepted.', 'Không có quy tắc nào được hỏi tới. Kernel không có chain nào cho gói này, nên gói được chấp nhận.') });
    else t.local('filter', { status: 'dropped', title: L('Dropped by the policy', 'Bị policy bỏ'), detail: L('No rule matched, so the policy of the base chain decides.', 'Không quy tắc nào khớp, nên policy của base chain quyết định.') });
    return passed;
  };
  const narrow = [webTable('ip')];
  t.phase(L('table ip filter', 'table ip filter'));
  t.local('filter', { title: L('A careful ruleset, policy drop', 'Một bộ quy tắc cẩn thận, policy drop'), detail: L('Only port 443 is open. The author tested it from outside with an IPv4 address, and it was fine.', 'Chỉ cổng 443 mở. Tác giả đã thử từ bên ngoài bằng địa chỉ IPv4, và mọi thứ đều ổn.'), state: [lines('rules', 'filter', same('nft list ruleset'), tableText(narrow[0] ?? webTable('ip')))] });
  probe(narrow, 4, 443, L('A shopper on IPv4.', 'Một khách dùng IPv4.'));
  probe(narrow, 4, 5432, L('A scanner looks for databases.', 'Một máy quét đang tìm database.'));
  const exposed = probe(narrow, 6, 5432, L('The same scanner over IPv6. The family of the table is ip, which means IPv4 only.', 'Vẫn máy quét đó, qua IPv6. Family của table là ip, nghĩa là chỉ IPv4.'));
  t.phase(L('table inet filter', 'table inet filter'));
  const wide = [webTable('inet')];
  t.local('filter', { title: L('One word changes: inet', 'Đổi một từ: inet'), detail: L('A table of the family inet sees both versions, with one set of rules.', 'Table thuộc family inet thấy cả hai phiên bản, với cùng một bộ quy tắc.'), state: [lines('rules', 'filter', same('nft list ruleset'), tableText(wide[0] ?? webTable('inet')))] });
  const closed = !probe(wide, 6, 5432, L('The scanner tries again.', 'Máy quét thử lại.'));
  t.local('filter', { status: 'info', title: L('Not finished yet', 'Vẫn chưa xong'), detail: L('Now the policy also drops IPv6 neighbour discovery, and before long nobody on IPv6 will reach port 443 either. The lab continues here.', 'Giờ policy cũng bỏ luôn neighbour discovery của IPv6, và chẳng bao lâu nữa sẽ không ai dùng IPv6 vào được cổng 443. Phần lab tiếp tục từ đây.') });
  return t.build({ ok: closed && !exposed, code: exposed ? 'ipv6-was-open' : 'closed', summary: L('The database was reachable over IPv6 until the table covered both families.', 'Database vẫn truy cập được qua IPv6 cho tới khi table bao gồm cả hai family.') }, { exposed, closed });
}

// --- Two base chains on one hook ----------------------------------------------------------------------------------

const agent = (priority: number, rules: Rule[]): Table => ({ family: 'inet', name: 'baseline', chains: [{ name: 'input', hook: 'input', priority, policy: 'accept', rules }] });
const DROP_9000: Rule = { match: [{ on: 'dport', ports: [9000, 9001] }], verdict: 'drop' };

export function acceptScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'client', kind: 'client', label: L('Backup client', 'Client backup'), caption: '10.0.9.4', position: { x: 0, y: 160 } },
    { id: 'ours', kind: 'firewall', label: L('Our table', 'Table của ta'), caption: 'inet filter', position: { x: 280, y: 60 } },
    { id: 'other', kind: 'firewall', label: L('Table of the security agent', 'Table của phần mềm bảo mật'), caption: 'inet baseline', position: { x: 280, y: 280 } },
    { id: 'service', kind: 'server', label: L('Storage service', 'Service lưu trữ'), caption: '*:9000', position: { x: 580, y: 160 } },
  ];
  const links: TraceLink[] = [
    { id: 'client-ours', a: 'client', b: 'ours' },
    { id: 'ours-other', a: 'ours', b: 'other', label: L('next priority', 'priority kế tiếp') },
    { id: 'client-other', a: 'client', b: 'other' },
    { id: 'ours-service', a: 'ours', b: 'service' },
    { id: 'other-service', a: 'other', b: 'service' },
  ];
  const t = traceBuilder({ id: 'linux-nft-accept', title: L('An accept that is not the last word', 'Một accept chưa phải lời cuối'), nodes, links, lanes: ['client', 'ours', 'other', 'service'] });
  const packet: Packet = { version: 4, iif: 'eth0', saddr: '10.0.9.4', proto: 'tcp', dport: 9000, state: 'new' };
  const ours: Table = { family: 'inet', name: 'filter', chains: [{ name: 'input', hook: 'input', priority: 0, policy: 'drop', rules: [ESTABLISHED, LOOPBACK, { match: [{ on: 'saddr', prefix: '10.0.9.0/24' }, { on: 'dport', ports: [9000] }], verdict: 'accept' }] }] };
  const run = (priority: number) => {
    const tables = [ours, agent(priority, [DROP_9000])];
    const decision = decide(tables, 'input', packet);
    const first = priority < 0 ? 'other' : 'ours';
    t.hop('client', first, { title: same('SYN, tcp dport 9000'), detail: L('Two base chains are registered on the hook input. The one with the lower priority number comes first.', 'Có hai base chain đăng ký trên hook input. Chain có số priority nhỏ hơn chạy trước.'), state: [lines('rules', first, same('nft list ruleset'), tables.flatMap((table) => tableText(table)))] });
    if (first === 'ours') {
      t.hop('ours', 'other', { status: 'info', title: L('accept: this chain is finished', 'accept: chain này xong việc'), detail: L('An accept ends the evaluation of this base chain only. The packet moves on to the next one.', 'accept chỉ kết thúc việc xét trong base chain này. Gói tin đi tiếp tới chain kế.') });
    }
    t.local('other', { status: 'dropped', title: L('drop: the packet is gone', 'drop: gói tin biến mất'), detail: L('A drop is final, wherever it happens. No later chain can bring the packet back.', 'drop là quyết định cuối cùng, dù xảy ra ở đâu. Không chain nào phía sau cứu được gói tin.'), state: [lines('trace', 'other', same('nft monitor trace'), trace(decision.log))] });
    return decision.verdict;
  };
  t.phase(L('Agent after us: priority filter + 10', 'Agent chạy sau: priority filter + 10'));
  run(10);
  t.phase(L('Agent before us: priority filter - 10', 'Agent chạy trước: priority filter - 10'));
  run(-10);
  t.phase(L('What does help', 'Điều gì giúp được'));
  const fixed = decide([ours, agent(10, [{ match: [{ on: 'saddr', prefix: '10.0.9.0/24', not: true }, ...DROP_9000.match], verdict: 'drop' }])], 'input', packet);
  t.local('other', { title: L('Change the rule that drops', 'Sửa chính quy tắc đang drop'), detail: L('Neither priority nor a second accept helps. The exception has to go into the table that drops the packet.', 'Đổi priority hay thêm một accept nữa đều vô ích. Ngoại lệ phải nằm trong chính table đang bỏ gói tin.'), state: [lines('trace', 'other', same('nft monitor trace'), trace(fixed.log))] });
  t.hop('other', 'service', { status: fixed.verdict === 'accept' ? 'success' : 'error', title: L('Every chain has agreed', 'Mọi chain đều đồng ý'), detail: L('A packet arrives only if no base chain on its way drops it.', 'Gói tin chỉ đến nơi khi không base chain nào trên đường đi bỏ nó.') });
  return t.build({ ok: fixed.verdict === 'accept', code: 'all-must-agree', summary: L('One drop outweighs any number of accepts, whatever the order.', 'Một drop thắng mọi accept, bất kể thứ tự.') }, { fixed: fixed.verdict });
}

// --- Reloading ------------------------------------------------------------------------------------------------------

const EMPTY: Table = { family: 'inet', name: 'filter', chains: [{ name: 'input', hook: 'input', priority: 0, policy: 'drop', rules: [] }] };
const addRule = (rule: Rule): Command => ({ text: `add rule inet filter input ${ruleText(rule)}`, apply: (tables) => tables.map((table) => ({ ...table, chains: table.chains.map((chain) => ({ ...chain, rules: [...chain.rules, rule] })) })) });
const COMMANDS: Command[] = [
  { text: 'flush ruleset', apply: () => [] },
  { text: 'add table inet filter; add chain inet filter input { … policy drop; }', apply: (tables) => [...tables, EMPTY] },
  addRule(ESTABLISHED),
  addRule(LOOPBACK),
  { text: 'add rule inet filter input ip saddr 10.0.9.0/24 tcp dprt 22 accept' },
  addRule(accept(443)),
];
const BEFORE: Table[] = [{ ...EMPTY, chains: EMPTY.chains.map((chain) => ({ ...chain, rules: [ESTABLISHED, LOOPBACK, SSH_FROM_ADMIN, accept(80, 443)] })) }];
const ADMIN_SSH: Packet = { version: 4, iif: 'eth0', saddr: '10.0.9.4', proto: 'tcp', dport: 22, state: 'new' };

export function reloadScenario(mode: 'script' | 'transaction'): Trace {
  const nodes: TraceNode[] = [
    { id: 'admin', kind: 'user', label: L('Administrator', 'Quản trị viên'), caption: '10.0.9.4, SSH', position: { x: 0, y: 160 } },
    { id: 'kernel', kind: 'firewall', label: L('Rules in the kernel', 'Quy tắc trong kernel'), position: { x: 340, y: 160 } },
    { id: 'timer', kind: 'process', label: L('Rollback timer', 'Timer rollback'), caption: 'systemd-run', position: { x: 340, y: 320 } },
  ];
  const links: TraceLink[] = [
    { id: 'admin-kernel', a: 'admin', b: 'kernel', label: 'SSH, nft' },
    { id: 'timer-kernel', a: 'timer', b: 'kernel', label: 'nft -f', logical: true },
    { id: 'admin-timer', a: 'admin', b: 'timer', logical: true },
  ];
  const script = mode === 'script';
  const t = traceBuilder({ id: `linux-nft-reload-${mode}`, title: script ? L('A script that stops half-way', 'Một script dừng giữa chừng') : L('One transaction, with a way back', 'Một transaction, có đường lui'), nodes, links, lanes: ['admin', 'kernel', 'timer'] });
  const after = load(BEFORE, COMMANDS, mode);
  const rules = (tables: Table[]) => lines('rules', 'kernel', same('nft list ruleset'), tables.length ? tables.flatMap((table) => tableText(table)) : ['# empty: everything is accepted']);
  t.phase(L('Before', 'Trước đó'));
  t.local('kernel', { title: L('The old rules', 'Các quy tắc cũ'), detail: L('SSH is open for the admin network. The new version is meant to close port 80, and line 5 contains a typing error: dprt.', 'SSH mở cho mạng quản trị. Bản mới định đóng cổng 80, và dòng 5 có một lỗi gõ phím: dprt.'), state: [rules(BEFORE)] });
  if (!script) {
    t.hop('admin', 'timer', { title: same('systemd-run --on-active=2min nft -f /root/before.nft'), detail: L('The way back comes first. In two minutes the old rules return, whether or not anybody can still log in.', 'Đường lui phải có trước. Hai phút nữa các quy tắc cũ sẽ quay lại, dù lúc đó còn ai đăng nhập được hay không.') });
  }
  t.phase(L('Loading', 'Nạp quy tắc'));
  if (script) {
    let tables = BEFORE;
    for (const [index, command] of COMMANDS.entries()) {
      tables = load(tables, [command], 'script');
      t.hop('admin', 'kernel', { status: command.apply ? 'info' : 'error', title: L(`Line ${index + 1}${command.apply ? '' : ': refused'}`, `Dòng ${index + 1}${command.apply ? '' : ': bị từ chối'}`), detail: command.apply ? L(`\`nft ${command.text}\` takes effect at once.`, `\`nft ${command.text}\` có hiệu lực ngay.`) : L(`\`nft ${command.text}\` is a syntax error. The shell prints it and carries on with the next line.`, `\`nft ${command.text}\` sai cú pháp. Shell in lỗi ra rồi chạy tiếp dòng sau.`), state: [rules(tables)] });
    }
  } else {
    t.hop('admin', 'kernel', { status: 'error', title: L('nft -f: refused as a whole', 'nft -f: từ chối toàn bộ'), detail: L('The file is one transaction. nft finds the error on line 5, and the kernel keeps every old rule. `nft -c -f` would have said so without trying.', 'Cả file là một transaction. nft thấy lỗi ở dòng 5, và kernel giữ nguyên mọi quy tắc cũ. `nft -c -f` đã có thể báo trước điều này mà không cần áp dụng.'), state: [rules(after)] });
  }
  t.phase(L('Is everything fine?', 'Mọi thứ ổn chứ?'));
  const open = decide(after, 'input', { ...ADMIN_SSH, state: 'established' });
  t.hop('admin', 'kernel', { status: open.verdict === 'accept' ? 'success' : 'dropped', title: L('The open session still works', 'Phiên đang mở vẫn hoạt động'), detail: L('Its packets match ct state established. That proves nothing about the next login.', 'Các gói của nó khớp ct state established. Điều đó không nói gì về lần đăng nhập kế tiếp.') });
  const fresh = decide(after, 'input', ADMIN_SSH);
  const ok = fresh.verdict === 'accept';
  t.hop('admin', 'kernel', { status: ok ? 'success' : 'dropped', title: L('A second terminal opens a new connection', 'Terminal thứ hai mở một kết nối mới'), detail: ok ? L('This is the test that counts, and it passes.', 'Đây mới là phép thử có giá trị, và nó thành công.') : L('No answer. Whoever closes the first session now needs the console.', 'Không có trả lời. Ai đóng phiên đầu tiên lúc này sẽ phải ra tận console.'), state: [lines('trace', 'kernel', same('nft monitor trace'), trace(fresh.log))] });
  if (!script) t.hop('admin', 'timer', { status: 'success', title: L('Correct the typo, load, test, stop the timer', 'Sửa lỗi gõ, nạp lại, thử, rồi dừng timer'), detail: L('Stop the timer only after a new login has worked. If you forget, you merely get the old rules back.', 'Chỉ dừng timer sau khi đăng nhập mới thành công. Nếu quên, bạn chỉ bị trả về các quy tắc cũ.') });
  return t.build({ ok, code: ok ? 'unchanged' : 'locked-out', summary: ok ? L('The faulty file changed nothing, and a way back was ready.', 'File lỗi không làm thay đổi gì, và đường lui đã sẵn sàng.') : L('Half a ruleset is active, and new SSH connections are dropped.', 'Một nửa bộ quy tắc đang có hiệu lực, và kết nối SSH mới bị bỏ.') }, { newLogin: ok });
}

export const FIREWALL_TEXT = {
  family: { label: L('Closed on IPv4, open on IPv6', 'Đóng trên IPv4, mở trên IPv6'), description: L('A tidy ruleset in a table of the family ip, and a database that answers the whole world.', 'Một bộ quy tắc gọn gàng trong table thuộc family ip, và một database trả lời cả thế giới.') },
  accept: { label: L('An accept that is not the last word', 'Một accept chưa phải lời cuối'), description: L('Two base chains share one hook. One of them drops, and no order saves the packet.', 'Hai base chain cùng một hook. Một chain drop, và thứ tự nào cũng không cứu được gói tin.') },
  script: { label: L('Reload by script', 'Nạp lại bằng script'), description: L('One command per rule, one typing error, and a session that hides the damage.', 'Mỗi quy tắc một lệnh, một lỗi gõ phím, và một phiên làm việc che mất thiệt hại.') },
  transaction: { label: L('Reload with nft -f', 'Nạp lại bằng nft -f'), description: L('The same error in a single transaction, with a timer as the way back.', 'Cùng lỗi đó trong một transaction duy nhất, với một timer làm đường lui.') },
};
