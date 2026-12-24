import { L } from '@techverse/i18n';
import type { PacketLayer, Trace } from '@techverse/lab-engine';
import { ADDR, createSim, formatIp, homeNetwork, parseIp, say, type Chain, type Delivery, type Sim } from '../../sim';

/**
 * UDP port probes from the laptop to the shop's web server, through the edge
 * router's NAT, on the shared simulator. The web server runs chronyd (answers),
 * rsyslog (reads, never answers) and nothing on 8125, where an old firewall
 * rule still lets statsd traffic in. SNMP has no rule, so the policy drops it.
 */

export const PROBE_INPUT: Chain = {
  policy: 'drop',
  rules: [
    { action: 'allow', protocol: 'any', source: 'any', port: 'any', state: 'established' },
    { action: 'allow', protocol: 'udp', source: 'any', port: '123' },
    { action: 'allow', protocol: 'udp', source: 'any', port: '514' },
    { action: 'allow', protocol: 'udp', source: 'any', port: '8125' },
  ],
};

export type ProbeState = 'open' | 'closed' | 'open|filtered';

export interface ProbeResult {
  port: number;
  service: string;
  state: ProbeState;
  /** What actually came back: a UDP reply, an ICMP error, or nothing. */
  answer: 'udp' | 'icmp' | 'none';
  /** What really happened on the server, which the prober cannot see. */
  truth: 'answered' | 'no-listener' | 'listener-silent' | 'firewall-drop';
}

export const PROBE_PORTS: { port: number; service: string }[] = [
  { port: 123, service: 'ntp' },
  { port: 8125, service: 'unknown' },
  { port: 514, service: 'syslog' },
  { port: 161, service: 'snmp' },
];

const SOURCE_PORT = 52011;

const ntpLayer = (mode: 'client' | 'server'): PacketLayer => ({
  name: 'NTP',
  summary: mode === 'client' ? 'NTPv4, Client, length 48' : 'NTPv4, Server, length 48',
  fields: [
    { name: 'Mode', value: mode === 'client' ? '3 (client)' : '4 (server)' },
    { name: 'Stratum', value: mode === 'client' ? '0' : '2' },
    { name: 'Transmit timestamp', value: mode === 'client' ? 'random cookie' : 'server time', note: L('The client checks that the reply echoes its own transmit timestamp: that is how it matches a datagram to the question it asked.', 'Client kiểm tra phản hồi có lặp lại transmit timestamp của chính nó không: đó là cách nó ghép một datagram với câu hỏi đã gửi.') },
  ],
});

const probeLayer = (port: number): PacketLayer => ({
  name: 'Payload',
  fields: [
    port === 161
      ? { name: 'Bytes', value: '40 (SNMP get-request, community public)', note: L('For well-known ports nmap sends a real protocol request, hoping to provoke an answer.', 'Với các cổng phổ biến, nmap gửi một yêu cầu thật của giao thức, mong khơi ra một câu trả lời.') }
      : { name: 'Bytes', value: '0', note: L('nmap sends an empty datagram to ports it has no protocol payload for.', 'nmap gửi một datagram rỗng tới những cổng mà nó không có payload riêng cho giao thức.') },
  ],
});

const listening = (sim: Sim, device: string, port: number) => (sim.device(device).listen?.udp ?? []).find((listener) => listener.port === port);

function probe(sim: Sim, port: number, service: string): ProbeResult {
  const web = parseIp(ADDR.web) ?? 0;
  const ntp = port === 123;
  sim.phase(say('UDP {port} ({service})', 'UDP {port} ({service})', { port, service }));
  const delivery: Delivery = sim.send(
    'laptop',
    { src: sim.ip('laptop'), dst: web, proto: 'udp', sport: SOURCE_PORT, dport: port, length: ntp ? 48 : port === 161 ? 40 : 0, app: { tone: 'udp', summary: ntp ? 'NTPv4 client' : `probe ${port}/udp`, layers: [ntp ? ntpLayer('client') : probeLayer(port)] } },
    { title: say('Probe {port}/udp', 'Dò {port}/udp', { port }), detail: say('One datagram to {ip}:{port}. There is no handshake to complete, so whatever comes back, or does not, is the only evidence.', 'Một datagram tới {ip}:{port}. Không có bắt tay nào để hoàn tất, nên thứ gì quay lại, hoặc không có gì, là bằng chứng duy nhất.', { ip: ADDR.web, port }) },
  );
  if (!delivery.ok) {
    sim.local('laptop', {
      title: L('Nothing comes back', 'Không có gì quay lại'),
      detail: say('A firewall dropped the probe without a word. From the laptop this looks exactly like a program that reads datagrams and never answers. nmap retries, waits, and reports `{port}/udp open|filtered`.', 'Một tường lửa đã bỏ gói dò mà không báo gì. Từ laptop, điều này trông y hệt một chương trình đọc datagram mà không bao giờ trả lời. nmap gửi lại, chờ, rồi báo `{port}/udp open|filtered`.', { port }),
      status: 'error',
    });
    return { port, service, state: 'open|filtered', answer: 'none', truth: 'firewall-drop' };
  }
  const at = delivery.at;
  const listener = listening(sim, at, port);
  if (!listener) {
    const error = sim.icmpError(at, delivery.packet, 3, 3, say('No socket is bound to UDP port {port}, so the kernel answers on the program’s behalf.', 'Không có socket nào bind vào cổng UDP {port}, nên kernel trả lời thay cho chương trình.', { port }));
    if (error?.ok) {
      sim.local('laptop', {
        title: L('Port unreachable: closed', 'Port unreachable: đóng'),
        detail: say('ICMP type 3 code 3 quotes the probe, so the laptop knows exactly which datagram failed. That is a definite answer: `{port}/udp closed`. A connected UDP socket would see it as `ECONNREFUSED` on its next call.', 'ICMP type 3 code 3 trích lại gói dò, nên laptop biết chính xác datagram nào thất bại. Đó là câu trả lời dứt khoát: `{port}/udp closed`. Một socket UDP đã connect sẽ thấy lỗi này dưới dạng `ECONNREFUSED` ở lần gọi kế tiếp.', { port }),
        status: 'success',
      });
      return { port, service, state: 'closed', answer: 'icmp', truth: 'no-listener' };
    }
    return { port, service, state: 'open|filtered', answer: 'none', truth: 'no-listener' };
  }
  if (!ntp) {
    sim.local(at, {
      title: say('{service} reads it', '{service} đọc nó', { service: listener.service }),
      detail: say('{service} is bound to {port} and takes the datagram. A syslog receiver never replies: UDP has no acknowledgement, so the laptop hears nothing, exactly as if a firewall had dropped it.', '{service} đang bind vào {port} và nhận datagram. Một bộ nhận syslog không bao giờ trả lời: UDP không có xác nhận, nên laptop không nghe thấy gì, y như khi tường lửa bỏ gói.', { service: listener.service, port }),
    });
    sim.local('laptop', {
      title: L('Nothing comes back', 'Không có gì quay lại'),
      detail: say('Silence again, for a completely different reason. nmap cannot tell the two apart and reports `{port}/udp open|filtered`.', 'Lại im lặng, với một lý do hoàn toàn khác. nmap không phân biệt được hai trường hợp và báo `{port}/udp open|filtered`.', { port }),
      status: 'error',
    });
    return { port, service, state: 'open|filtered', answer: 'none', truth: 'listener-silent' };
  }
  const reply = sim.send(
    at,
    { src: delivery.packet.dst, dst: delivery.packet.src, proto: 'udp', sport: port, dport: delivery.packet.sport ?? SOURCE_PORT, length: 48, app: { tone: 'udp', summary: 'NTPv4 server', layers: [ntpLayer('server')] } },
    { title: L('NTP reply', 'Phản hồi NTP'), detail: say('{service} answers with a 48-byte server packet, sent to the address and port the request came from: the edge router’s public address, which NAT maps back to the laptop.', '{service} trả lời bằng gói server 48 byte, gửi tới đúng địa chỉ và cổng mà yêu cầu đến từ đó: địa chỉ công khai của router biên, và NAT ánh xạ ngược về laptop.', { service: listener.service }) },
  );
  return { port, service, state: reply.ok ? 'open' : 'open|filtered', answer: reply.ok ? 'udp' : 'none', truth: 'answered' };
}

export function nmapLines(results: ProbeResult[]): string[][] {
  return results
    .slice()
    .sort((a, b) => a.port - b.port)
    .map((result) => [`${result.port}/udp`, result.state, result.service]);
}

export function probeScenario(): Trace {
  const network = homeNetwork({
    id: 'udp-port-probe',
    title: L('Open, closed or filtered?', 'Mở, đóng hay bị lọc?'),
    servers: ['web'],
    overrides: { web: { firewall: { input: PROBE_INPUT }, listen: { tcp: [{ port: 443, service: 'nginx' }], udp: [{ port: 123, service: 'chronyd' }, { port: 514, service: 'rsyslogd' }] } } },
    lanes: ['laptop', 'edge', 'internet', 'web'],
  });
  const sim = createSim(network);
  sim.phase(L('nmap -sU', 'nmap -sU'));
  sim.local('laptop', {
    title: L('Scan four UDP ports', 'Quét bốn cổng UDP'),
    detail: say('`sudo nmap -sU -p 123,161,514,8125 {ip}`: one datagram per port, then wait.', '`sudo nmap -sU -p 123,161,514,8125 {ip}`: mỗi cổng một datagram, rồi chờ.', { ip: ADDR.web }),
  });
  const results = PROBE_PORTS.map(({ port, service }) => probe(sim, port, service));
  sim.phase(L('What nmap can say', 'Điều nmap có thể kết luận'));
  const truthText = { answered: L('chronyd replied', 'chronyd đã trả lời'), 'no-listener': L('nothing bound', 'không có gì lắng nghe'), 'listener-silent': L('rsyslogd, silent', 'rsyslogd, im lặng'), 'firewall-drop': 'INPUT policy DROP' } as const;
  sim.local('laptop', {
    title: L('Scan report', 'Báo cáo quét'),
    detail: L('Only a reply proves a port open, and only ICMP port unreachable proves it closed. Silence covers both a firewall and a program that does not answer, so a UDP scan is ambiguous by nature.', 'Chỉ có phản hồi mới chứng minh cổng mở, và chỉ ICMP port unreachable mới chứng minh cổng đóng. Sự im lặng bao trùm cả tường lửa lẫn chương trình không trả lời, nên quét UDP vốn dĩ là mơ hồ.'),
    state: [
      { id: 'nmap', nodeId: 'laptop', title: L('nmap says', 'nmap báo'), columns: ['PORT', 'STATE', 'SERVICE'], rows: nmapLines(results) },
      { id: 'truth', nodeId: 'web', title: L('What really happened on the server', 'Điều thực sự xảy ra trên máy chủ'), columns: [L('port', 'cổng'), L('reality', 'thực tế')], rows: results.map((result) => [String(result.port), truthText[result.truth]]) },
    ],
    status: 'success',
  });
  const ambiguous = results.filter((result) => result.state === 'open|filtered').length;
  return sim.build(
    { ok: results.some((result) => result.state === 'open') && results.some((result) => result.state === 'closed'), code: 'scanned', summary: say('One open, one closed, {n} open|filtered: silence hid both a firewall drop and a listening rsyslogd.', 'Một mở, một đóng, {n} open|filtered: sự im lặng che giấu cả một lần tường lửa bỏ gói lẫn một rsyslogd đang lắng nghe.', { n: ambiguous }) },
    { open: results.filter((result) => result.state === 'open').length, closed: results.filter((result) => result.state === 'closed').length, ambiguous, server: formatIp(parseIp(ADDR.web) ?? 0) },
  );
}
