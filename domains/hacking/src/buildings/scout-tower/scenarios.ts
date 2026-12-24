import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { AS_INSTALLED, HARDENED, listenerFor, nmapTable, PUBLIC_IP, scan, TESTER, ufwStatus, type Host, type PortState, type ScanRow } from './scan';

/**
 * A SYN scan, packet by packet. Three ports are walked through in full, the
 * rest go out as one batch, and the open ones are then asked for a version.
 * Every answer comes from `scan`, so the two scenarios differ only in the host.
 */

const SOURCE_PORT = 41_884;

type Flags = 'SYN' | 'SYN, ACK' | 'RST, ACK' | 'RST';

function segment(flags: Flags, port: number): Packet {
  const fromTester = flags === 'SYN' || flags === 'RST';
  const [source, destination] = fromTester ? [TESTER, PUBLIC_IP] : [PUBLIC_IP, TESTER];
  const [sourcePort, destinationPort] = fromTester ? [SOURCE_PORT, port] : [port, SOURCE_PORT];
  return {
    id: `${flags.replace(', ', '-').toLowerCase()}-${port}`,
    summary: `${source}:${sourcePort} → ${destination}:${destinationPort} [${flags}]`,
    tone: 'tcp',
    layers: [
      { name: 'IPv4', summary: `${source} → ${destination}`, fields: [{ name: 'Source', value: source }, { name: 'Destination', value: destination }, { name: 'Protocol', value: '6 (TCP)' }] },
      {
        name: 'TCP',
        summary: `[${flags}]`,
        fields: [
          { name: 'Source port', value: String(sourcePort) },
          { name: 'Destination port', value: String(destinationPort) },
          { name: 'Flags', value: flags },
          { name: 'Window', value: flags === 'SYN' ? '1024' : flags === 'SYN, ACK' ? '64240' : '0' },
        ],
      },
    ],
  };
}

const STATE_TEXT: Record<PortState, LocalizedText> = {
  open: L('A SYN-ACK means a process is listening, and the firewall let the probe through.', 'SYN-ACK nghĩa là có tiến trình đang lắng nghe, và tường lửa đã cho gói thăm dò đi qua.'),
  closed: L('An RST means the packet arrived but nothing listens on that address and port.', 'RST nghĩa là gói tin đã tới nơi nhưng không có gì lắng nghe ở địa chỉ và cổng đó.'),
  filtered: L('No answer at all, twice. Something on the way drops the packet, so the scanner cannot tell whether a service is behind it.', 'Không có trả lời nào, cả hai lần. Có thứ gì đó trên đường đi đã bỏ gói tin, nên máy quét không biết phía sau có dịch vụ hay không.'),
};

function resultPanel(rows: readonly ScanRow[], known: ReadonlySet<number>, versions: boolean): StatePanel {
  return {
    id: 'report',
    nodeId: 'tester',
    title: L('Scan report so far', 'Báo cáo quét tới lúc này'),
    columns: [L('port', 'cổng'), L('state', 'trạng thái'), L('service', 'dịch vụ'), L('version', 'phiên bản')],
    rows: rows.map((row) => (known.has(row.port) ? [`${row.port}/tcp`, row.state, row.service, versions ? row.version || '?' : '…'] : [`${row.port}/tcp`, '…', '', ''])),
  };
}

function walkPort(t: TraceBuilder, host: Host, row: ScanRow, panel: () => StatePanel): void {
  const { port, state } = row;
  t.phase({ en: `Port ${port}`, vi: `Cổng ${port}` });
  const send = (again: boolean) =>
    t.hop('tester', 'ufw', {
      duration: 9,
      ...(again ? { wait: 1000 } : {}),
      title: { en: `SYN to port ${port}${again ? ', again' : ''}`, vi: `SYN tới cổng ${port}${again ? ', lần nữa' : ''}` },
      detail: again
        ? L('A lost packet looks the same as a dropped one, so the scanner tries once more before it decides.', 'Gói bị thất lạc trông y như gói bị bỏ, nên máy quét thử thêm một lần rồi mới kết luận.')
        : L('A SYN is the first packet of any TCP connection. The scanner sends it only to see what comes back.', 'SYN là gói đầu tiên của mọi kết nối TCP. Máy quét gửi nó chỉ để xem thứ gì quay lại.'),
      packet: segment('SYN', port),
    });
  const drop = () =>
    t.local('ufw', {
      status: 'error',
      title: L('Dropped without a reply', 'Bị bỏ, không trả lời'),
      detail: host.firewall.policy === 'deny'
        ? L('No rule allows this port from this address, so the default policy drops the packet and writes a log line.', 'Không quy tắc nào cho phép cổng này từ địa chỉ này, nên chính sách mặc định bỏ gói tin và ghi một dòng log.')
        : L('One rule names this port and denies it. Everything not named is still allowed in.', 'Có một quy tắc chỉ đích danh cổng này và từ chối nó. Mọi thứ không được nhắc tên vẫn được cho vào.'),
      state: [{ id: 'rules', nodeId: 'ufw', title: same('ufw status verbose'), rows: ufwStatus(host.firewall).map((line) => [line]) }],
    });

  send(false);
  if (state === 'filtered') {
    drop();
    send(true);
    drop();
    t.local('tester', { status: 'info', wait: 1000, title: { en: `Port ${port} is filtered`, vi: `Cổng ${port}: filtered` }, detail: STATE_TEXT.filtered, state: [panel()] });
    return;
  }
  t.hop('ufw', 'shop', { duration: 1, title: { en: `SYN to port ${port} passes`, vi: `SYN tới cổng ${port} đi qua` }, detail: L('The firewall has no objection and hands the packet to the kernel.', 'Tường lửa không phản đối và chuyển gói tin cho kernel.'), packet: segment('SYN', port) });
  const answer: Flags = state === 'open' ? 'SYN, ACK' : 'RST, ACK';
  const owner = listenerFor(host, PUBLIC_IP, port);
  t.hop('shop', 'ufw', {
    duration: 1,
    title: { en: `${answer} from port ${port}`, vi: `${answer} từ cổng ${port}` },
    detail: owner
      ? { en: `\`${owner.process}\` listens on \`${owner.bind.join(', ')}:${port}\`, so the kernel accepts the connection attempt.`, vi: `\`${owner.process}\` đang lắng nghe trên \`${owner.bind.join(', ')}:${port}\`, nên kernel chấp nhận lời mở kết nối.` }
      : { en: `The application on port ${port} is bound to \`127.0.0.1\`. On the public address nothing listens, so the kernel refuses.`, vi: `Ứng dụng ở cổng ${port} gắn vào \`127.0.0.1\`. Trên địa chỉ công khai không có gì lắng nghe, nên kernel từ chối.` },
    packet: segment(answer, port),
  });
  t.hop('ufw', 'tester', { duration: 9, title: { en: `Port ${port} is ${state}`, vi: `Cổng ${port}: ${state}` }, detail: STATE_TEXT[state], packet: segment(answer, port), state: [panel()] });
  if (state === 'open') {
    t.hop('tester', 'ufw', { duration: 9, title: L('RST: never mind', 'RST: thôi không cần nữa'), detail: L('A SYN scan tears the connection down before it is complete. That is why it is fast, and why the application itself may never log it.', 'SYN scan huỷ kết nối trước khi nó hoàn tất. Vì vậy nó nhanh, và cũng vì vậy bản thân ứng dụng có thể không ghi log gì.'), packet: segment('RST', port) });
  }
}

function portScan(id: string, title: LocalizedText, host: Host, walked: readonly number[], batch: readonly number[]): Trace {
  const order = [...walked, ...batch].sort((a, b) => a - b);
  const rows = scan(host, TESTER, PUBLIC_IP, order);
  const row = (port: number) => {
    const found = rows.find((candidate) => candidate.port === port);
    if (!found) throw new Error(`port ${port} was not scanned`);
    return found;
  };
  const known = new Set<number>();
  const t = traceBuilder({
    id: `hacking-port-scan-${id}`,
    title,
    nodes: [
      { id: 'tester', kind: 'client', label: L('Authorised tester', 'Người kiểm thử được phép'), caption: TESTER, position: { x: 0, y: 80 } },
      { id: 'ufw', kind: 'firewall', label: L('Host firewall', 'Tường lửa trên máy'), caption: 'ufw', position: { x: 290, y: 80 } },
      { id: 'shop', kind: 'server', label: L('Shop server', 'Máy chủ cửa hàng'), caption: PUBLIC_IP, position: { x: 560, y: 80 } },
    ],
    links: [
      { id: 'tester-ufw', a: 'tester', b: 'ufw', label: L('internet', 'internet') },
      { id: 'ufw-shop', a: 'ufw', b: 'shop' },
    ],
    lanes: ['tester', 'ufw', 'shop'],
  });

  for (const port of walked) {
    walkPort(t, host, row(port), () => {
      known.add(port);
      return resultPanel(rows, known, false);
    });
  }

  t.phase(L('The other ports', 'Các cổng còn lại'));
  const list = batch.join(', ');
  t.hop('tester', 'ufw', { duration: 9, title: { en: `SYN to ports ${list}`, vi: `SYN tới các cổng ${list}` }, detail: L('Real scans do not wait for one port before trying the next. By default nmap asks the 1,000 most common TCP ports this way.', 'Quét thật không chờ xong một cổng mới thử cổng kế tiếp. Mặc định nmap hỏi 1.000 cổng TCP phổ biến nhất theo cách này.') });
  const passed = batch.filter((port) => row(port).state !== 'filtered');
  if (passed.length > 0) t.hop('ufw', 'shop', { duration: 1, title: { en: `Passed on: ${passed.join(', ')}`, vi: `Được cho qua: ${passed.join(', ')}` }, detail: L('Only these reach the kernel.', 'Chỉ những gói này tới được kernel.') });
  if (passed.length < batch.length) {
    t.local('ufw', { status: 'error', title: { en: `Dropped: ${batch.filter((port) => !passed.includes(port)).join(', ')}`, vi: `Bị bỏ: ${batch.filter((port) => !passed.includes(port)).join(', ')}` }, detail: L('No reply goes back for these.', 'Không có trả lời nào cho những gói này.') });
  }
  batch.forEach((port) => known.add(port));
  if (passed.length > 0) t.hop('shop', 'ufw', { duration: 1, title: { en: passed.map((port) => `${port} ${row(port).state}`).join(', '), vi: passed.map((port) => `${port} ${row(port).state}`).join(', ') }, detail: L('The answers go back the way the probes came.', 'Các trả lời quay về theo đường gói thăm dò đã tới.') });
  t.local('tester', { title: L('Every port has a state', 'Cổng nào cũng đã có trạng thái'), detail: L('This is all a plain port scan knows: which doors exist, not what is behind them.', 'Quét cổng đơn thuần chỉ biết tới đây: có những cánh cửa nào, chưa biết phía sau là gì.'), state: [resultPanel(rows, known, false)] });

  t.phase(L('What is running there?', 'Thứ gì đang chạy ở đó?'));
  const open = rows.filter((entry) => entry.state === 'open');
  for (const entry of open) {
    if (entry.port === 80 && open.some((other) => other.port === 443)) continue;
    const ask: LocalizedText =
      entry.service === 'ssh'
        ? L('Connect and listen: an SSH server introduces itself first.', 'Kết nối rồi lắng nghe: server SSH luôn tự giới thiệu trước.')
        : entry.service === 'redis'
          ? L('Send INFO. A Redis without a password answers anyone.', 'Gửi INFO. Redis không đặt mật khẩu trả lời bất kỳ ai.')
          : L('Send GET / over TLS and read the Server header.', 'Gửi GET / qua TLS rồi đọc header Server.');
    t.hop('tester', 'ufw', { duration: 28, title: { en: `Version probe on ${entry.port}`, vi: `Hỏi phiên bản ở cổng ${entry.port}` }, detail: ask });
    t.hop('ufw', 'shop', { duration: 1, title: { en: `Connection to ${entry.port}`, vi: `Kết nối tới ${entry.port}` }, detail: L('This time the handshake is completed, so the service sees a client and logs it.', 'Lần này handshake được hoàn tất, nên dịch vụ thấy một client và ghi log.') });
    t.hop('shop', 'ufw', { duration: 1, title: same(entry.version), detail: /\d/.test(entry.version) ? L('A name and a version number. The next step for an attacker is to look up which known flaws match it.', 'Một cái tên và một số phiên bản. Bước tiếp theo của kẻ tấn công là tra xem lỗ hổng đã công bố nào khớp với nó.') : L('A name without a number: `server_tokens off` is set. It hides a detail, not a flaw, so patching still matters.', 'Có tên nhưng không có số: `server_tokens off` đã được đặt. Nó giấu một chi tiết chứ không giấu được lỗ hổng, nên vẫn phải vá.') });
  }
  t.local('tester', {
    status: 'success',
    title: L('The finished report', 'Báo cáo hoàn chỉnh'),
    detail: L('What a stranger now knows about the server, after a few seconds and without logging in.', 'Những gì một người lạ biết về máy chủ, sau vài giây và không cần đăng nhập.'),
    state: [{ id: 'report', nodeId: 'tester', title: same(`nmap -sV -p ${order.join(',')} ${PUBLIC_IP}`), rows: nmapTable(rows).map((line) => [line]) }],
  });

  if (host.firewall.policy === 'deny') {
    const blocked = rows.filter((entry) => entry.state === 'filtered').map((entry) => entry.port);
    t.phase(L('The other side of the scan', 'Phía bên kia của lần quét'));
    t.local('ufw', {
      title: L('The scan is in the log', 'Lần quét nằm trong log'),
      detail: L('One address, several ports, within a second: a scan is easy to recognise. On a public server it is also constant background noise, so it is worth counting but not worth waking anybody.', 'Một địa chỉ, nhiều cổng, trong vòng một giây: rất dễ nhận ra một lần quét. Trên máy chủ công khai, nó cũng là tiếng ồn nền diễn ra liên tục, nên đáng để đếm nhưng không đáng để đánh thức ai.'),
      state: [
        {
          id: 'log',
          nodeId: 'ufw',
          title: same('journalctl -k | grep UFW'),
          rows: blocked.map((port) => [`[UFW BLOCK] IN=eth0 SRC=${TESTER} DST=${PUBLIC_IP} PROTO=TCP SPT=${SOURCE_PORT} DPT=${port} WINDOW=1024 SYN`]),
        },
      ],
    });
  }

  const count = (state: PortState) => rows.filter((entry) => entry.state === state).length;
  return t.build(
    {
      ok: true,
      code: 'scanned',
      summary: {
        en: `Open to strangers: ${open.map((entry) => entry.port).join(', ')}. Closed: ${count('closed')}. Filtered: ${count('filtered')}.`,
        vi: `Mở với người lạ: ${open.map((entry) => entry.port).join(', ')}. Closed: ${count('closed')}. Filtered: ${count('filtered')}.`,
      },
    },
    { open: count('open'), closed: count('closed'), filtered: count('filtered') },
  );
}

export const scanAsInstalled = () => portScan('as-installed', L('A scan of the server as it was installed', 'Quét máy chủ lúc vừa cài xong'), AS_INSTALLED, [22, 3000, 5432], [80, 443, 6379]);

export const scanHardened = () => portScan('hardened', L('The same scan after hardening', 'Vẫn lần quét đó sau khi gia cố'), HARDENED, [22, 443, 6379], [80, 3000, 5432]);
