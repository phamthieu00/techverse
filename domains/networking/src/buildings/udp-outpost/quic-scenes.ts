import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { AMPLIFICATION, CHAINS, connectionId, DATAGRAM, finished, handshake, PACKETS, readable, serverFlightBytes, type StreamPacket } from './quic';

const RTT = 80;
const HALF = RTT / 2;

const RESOURCE: Record<number, string> = { 0: '/index.html', 4: '/app.css', 8: '/hero.webp' };

const datagram = (id: string, summary: string, fields: { name: string; value: string }[]): Packet => ({
  id,
  summary,
  tone: 'udp',
  layers: [
    { name: 'UDP', summary: '443', fields: [{ name: 'Destination port', value: '443' }] },
    { name: 'QUIC', summary, fields },
  ],
});

// --- Scenario 1: one lost packet, three streams ---------------------------------------------------------

export const LOST = 2;

export function streamsScenario(): Trace {
  const t = traceBuilder({
    id: 'quic-streams',
    title: L('Three responses, one lost packet', 'Ba phản hồi, một gói bị mất'),
    nodes: [
      { id: 'browser', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: 'HTTP/3', position: { x: 0, y: 60 } },
      { id: 'net', kind: 'internet', label: L('Internet', 'Internet'), caption: `RTT ${RTT} ms`, position: { x: 280, y: 60 } },
      { id: 'edge', kind: 'server', label: L('Shop edge', 'Máy chủ biên của shop'), caption: '198.51.100.80:443', position: { x: 560, y: 60 } },
    ],
    links: [
      { id: 'browser-net', a: 'browser', b: 'net' },
      { id: 'net-edge', a: 'net', b: 'edge' },
    ],
    lanes: ['browser', 'net', 'edge'],
  });
  const arrived = new Set(PACKETS.filter((packet) => packet.number !== LOST).map((packet) => packet.number));
  const lost = PACKETS.find((packet) => packet.number === LOST) as StreamPacket;
  const all = new Set(PACKETS.map((packet) => packet.number));
  const names = (streams: number[]) => (streams.length === 0 ? L('none', 'không có') : streams.map((stream) => RESOURCE[stream] ?? '').join(', '));
  const compare = (have: ReadonlySet<number>): StatePanel => ({
    id: 'readable',
    nodeId: 'browser',
    title: L('What the browser can use now', 'Trình duyệt dùng được gì lúc này'),
    columns: ['', L('packets readable', 'gói đọc được'), L('finished responses', 'phản hồi đã xong')],
    rows: [
      ['HTTP/3, QUIC', readable(have, 'quic').join(' '), names(finished(have, 'quic'))],
      [L('HTTP/2, same loss on TCP', 'HTTP/2, cùng lần mất gói trên TCP'), readable(have, 'tcp').join(' '), names(finished(have, 'tcp'))],
    ],
  });

  t.phase(L('Three requests', 'Ba yêu cầu'));
  t.hop('browser', 'net', { title: L('GET on streams 0, 4 and 8', 'GET trên stream 0, 4 và 8'), detail: L('Each request opens a stream of its own. A stream is only an ID and an offset inside a STREAM frame, so opening one costs no round trip.', 'Mỗi yêu cầu mở một stream riêng. Stream chỉ là một ID và một offset trong frame STREAM, nên mở stream không tốn vòng khứ hồi nào.'), duration: HALF / 2 });
  t.hop('net', 'edge', { title: L('Requests arrive', 'Yêu cầu tới nơi'), detail: L('The server answers all three at once and interleaves the responses.', 'Server trả lời cả ba cùng lúc và xen kẽ các phản hồi.'), duration: HALF / 2 });

  t.phase(L('The responses', 'Các phản hồi'));
  t.hop('edge', 'net', {
    title: say('Packets 1 to {n}', 'Gói 1 tới {n}', { n: PACKETS.length }),
    detail: L('Every packet has its own number, and says which stream and which part of it it carries.', 'Mỗi gói có số riêng, và cho biết nó chở phần nào của stream nào.'),
    duration: HALF / 2,
    state: [{ id: 'sent', nodeId: 'edge', title: L('Sent', 'Đã gửi'), columns: [L('packet', 'gói'), 'stream', L('part', 'phần'), 'FIN'], rows: PACKETS.map((packet) => [String(packet.number), `${packet.stream} ${RESOURCE[packet.stream] ?? ''}`, String(packet.part + 1), packet.last ? 'FIN' : '-']) }],
  });
  t.local('net', { title: say('Packet {n} is lost', 'Gói {n} bị mất', { n: LOST }), detail: say('It carried the first part of {r}, stream {s}.', 'Nó chở phần đầu của {r}, stream {s}.', { r: RESOURCE[lost.stream] ?? '', s: lost.stream }), status: 'dropped' });
  t.hop('net', 'browser', {
    title: L('The other six arrive', 'Sáu gói còn lại tới nơi'),
    detail: say('QUIC orders data per stream, so {done} are complete and can be used. Over TCP the kernel sees one byte stream with a hole near its start and hands over nothing behind it, even though the data is already in memory.', 'QUIC xếp thứ tự theo từng stream, nên {done} đã trọn vẹn và dùng được ngay. Với TCP, kernel thấy một luồng byte duy nhất có lỗ hổng gần đầu nên không giao gì ở phía sau, dù dữ liệu đã nằm trong bộ nhớ.', { done: names(finished(arrived, 'quic')) }),
    duration: HALF / 2,
    state: [compare(arrived)],
  });
  t.phase(L('Repair', 'Sửa chữa'));
  t.hop('browser', 'net', { title: L('ACK 3-7, 1', 'ACK 3-7, 1'), detail: L('A QUIC ACK frame lists ranges of packet numbers, so the gap is explicit. There is no limit of three or four SACK blocks as in the TCP header.', 'Frame ACK của QUIC liệt kê các khoảng số thứ tự gói, nên chỗ khuyết hiện rõ. Không bị giới hạn ba bốn khoảng SACK như trong header TCP.'), duration: HALF / 2 });
  t.hop('net', 'edge', { title: L('The gap is seen', 'Thấy chỗ khuyết'), detail: L('Packets sent three or more later have been acknowledged, so the server declares packet 2 lost.', 'Các gói gửi sau nó từ ba gói trở lên đã được xác nhận, nên server kết luận gói 2 đã mất.'), duration: HALF / 2 });
  const again = PACKETS.length + 1;
  t.hop('edge', 'net', { title: say('Packet {n} carries the data again', 'Gói {n} chở lại dữ liệu', { n: again }), detail: L('Lost data is sent again in a new packet with a new number. An ACK therefore always says which transmission it confirms, and the round-trip measurement stays clean.', 'Dữ liệu bị mất được gửi lại trong một gói mới với số mới. Vì vậy một ACK luôn cho biết nó xác nhận lần gửi nào, và phép đo vòng khứ hồi không bị lẫn.'), packet: datagram('retransmit', `1-RTT packet ${again}, STREAM id=${lost.stream} off=0`, [{ name: 'Packet number', value: String(again) }, { name: 'Frame', value: `STREAM id=${lost.stream} off=0` }]), duration: HALF / 2 });
  t.hop('net', 'browser', { title: say('{r} is complete', '{r} đã trọn vẹn', { r: RESOURCE[lost.stream] ?? '' }), detail: say('Only this stream waited for the extra round trip of {rtt} ms.', 'Chỉ stream này phải chờ thêm một vòng khứ hồi {rtt} ms.', { rtt: RTT }), status: 'success', duration: HALF / 2, state: [compare(all)] });
  return t.build(
    { ok: true, code: 'one-stream-waited', summary: L('One lost packet delayed one response of three. On HTTP/2 over TCP it would have delayed all three.', 'Một gói bị mất làm chậm một trong ba phản hồi. Với HTTP/2 trên TCP, cả ba đều bị chậm.') },
    { quicFinishedBeforeRepair: finished(arrived, 'quic').length, tcpFinishedBeforeRepair: finished(arrived, 'tcp').length },
  );
}

// --- Scenario 2: a certificate chain that does not fit -----------------------------------------------------

export function amplificationScenario(): Trace {
  const long = handshake(CHAINS.long, false);
  const short = handshake(CHAINS.short, false);
  const budget = AMPLIFICATION * DATAGRAM;
  const t = traceBuilder({
    id: 'quic-amplification',
    title: L('A certificate chain that does not fit', 'Một chuỗi chứng chỉ không vừa'),
    nodes: [
      { id: 'browser', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: '203.0.113.9', position: { x: 0, y: 60 } },
      { id: 'edge', kind: 'server', label: L('Shop edge', 'Máy chủ biên của shop'), caption: '198.51.100.80:443', position: { x: 480, y: 60 } },
    ],
    links: [{ id: 'browser-edge', a: 'browser', b: 'edge', label: `RTT ${RTT} ms` }],
    lanes: ['browser', 'edge'],
  });
  const budgetPanel = (sent: number, note: LocalizedText): StatePanel => ({
    id: 'budget',
    nodeId: 'edge',
    title: L('Anti-amplification budget', 'Hạn mức chống khuếch đại'),
    rows: [
      { label: L('received from this address', 'đã nhận từ địa chỉ này'), value: num(`${DATAGRAM.toLocaleString('en-US')} B`) },
      { label: L('may send', 'được phép gửi'), value: note },
      { label: L('sent', 'đã gửi'), value: num(`${(sent * DATAGRAM).toLocaleString('en-US')} B`), changed: true },
      { label: L('still waiting to be sent', 'còn chờ gửi'), value: say('{n} datagrams', '{n} datagram', { n: long.needed - sent }), changed: true },
    ],
  });
  t.phase(L('First round trip', 'Vòng khứ hồi thứ nhất'));
  t.hop('browser', 'edge', { title: L('Initial: ClientHello', 'Initial: ClientHello'), detail: say('The first datagram is padded to {n} bytes. The padding is not waste: it pays for the size of the answer.', 'Datagram đầu tiên được đệm cho đủ {n} byte. Phần đệm không hề phí: nó trả trước cho kích thước của câu trả lời.', { n: num(DATAGRAM.toLocaleString('en-US')) }), packet: datagram('initial', 'Initial, CRYPTO (ClientHello), PADDING', [{ name: 'Header form', value: 'long (Initial)' }, { name: 'Destination CID', value: connectionId('client-chosen', null) }, { name: 'UDP payload', value: `${DATAGRAM} bytes` }]), duration: HALF });
  t.local('edge', {
    title: say('The flight needs {n} datagrams', 'Loạt trả lời cần {n} datagram', { n: long.needed }),
    detail: say('ServerHello, the certificate chain ({c} bytes) and a signature make {b} bytes. But a UDP source address can be forged, and until it is proven the server may send only three times what it received.', 'ServerHello, chuỗi chứng chỉ ({c} byte) và chữ ký cộng lại là {b} byte. Nhưng địa chỉ nguồn của UDP có thể giả mạo, và khi nó chưa được chứng minh, server chỉ được gửi tối đa gấp ba lượng đã nhận.', { c: num(CHAINS.long.bytes.toLocaleString('en-US')), b: num(serverFlightBytes(CHAINS.long).toLocaleString('en-US')) }),
    state: [budgetPanel(0, num(`${budget.toLocaleString('en-US')} B`))],
  });
  t.hop('edge', 'browser', { title: say('{n} datagrams, then silence', '{n} datagram, rồi im lặng', { n: long.allowed }), detail: L('The budget is used up in the middle of the certificate. The server has more to say and must not say it.', 'Hạn mức dùng hết ngay giữa phần chứng chỉ. Server còn điều để nói nhưng không được phép nói.'), duration: HALF, state: [budgetPanel(long.allowed, num(`${budget.toLocaleString('en-US')} B`))] });
  t.local('browser', { title: L('Half a certificate', 'Nửa cái chứng chỉ'), detail: L('The browser can derive the handshake keys from the ServerHello, but it cannot verify a chain it has not fully received. It can only acknowledge.', 'Trình duyệt suy ra được khoá handshake từ ServerHello, nhưng không thể kiểm tra một chuỗi chưa nhận đủ. Nó chỉ có thể xác nhận đã nhận.'), status: 'error' });
  t.phase(L('Second round trip', 'Vòng khứ hồi thứ hai'));
  t.hop('browser', 'edge', { title: L('Handshake: ACK', 'Handshake: ACK'), detail: L('A packet protected with handshake keys proves that the client received the ServerHello at this address. The address is now validated and the limit is gone.', 'Một gói được bảo vệ bằng khoá handshake chứng minh client đã nhận ServerHello tại địa chỉ này. Địa chỉ nay đã được xác thực và giới hạn không còn nữa.'), duration: HALF });
  t.hop('edge', 'browser', { title: say('The remaining {n} datagrams', '{n} datagram còn lại', { n: long.needed - long.allowed }), detail: L('The rest of the chain, CertificateVerify and Finished.', 'Phần còn lại của chuỗi, CertificateVerify và Finished.'), duration: HALF, state: [budgetPanel(long.needed, L('no limit any more', 'không còn giới hạn'))] });
  t.local('browser', {
    title: say('Ready after {ms} ms', 'Sẵn sàng sau {ms} ms', { ms: long.roundTrips * RTT }),
    detail: say('The “one round trip” handshake took {n}, as many as TCP with TLS 1.3. With a chain of {c} bytes the flight is {d} datagrams and fits.', 'Cuộc bắt tay “một vòng khứ hồi” đã tốn {n} vòng, bằng TCP cộng TLS 1.3. Với chuỗi {c} byte, loạt trả lời chỉ gồm {d} datagram và vừa hạn mức.', { n: long.roundTrips, c: num(CHAINS.short.bytes.toLocaleString('en-US')), d: short.needed }),
    status: 'error',
    state: [
      {
        id: 'chains',
        nodeId: 'browser',
        title: L('Two chains', 'Hai chuỗi chứng chỉ'),
        columns: [L('chain', 'chuỗi'), L('datagrams', 'datagram'), L('round trips', 'vòng khứ hồi'), 'ms'],
        rows: [
          [num(`${CHAINS.long.bytes.toLocaleString('en-US')} B`), String(long.needed), String(long.roundTrips), String(long.roundTrips * RTT)],
          [num(`${CHAINS.short.bytes.toLocaleString('en-US')} B`), String(short.needed), String(short.roundTrips), String(short.roundTrips * RTT)],
        ],
      },
    ],
  });
  return t.build(
    { ok: false, code: 'amplification-blocked', summary: say('The server ran out of budget after {n} datagrams, and the handshake cost an extra {ms} ms.', 'Server hết hạn mức sau {n} datagram, và cuộc bắt tay tốn thêm {ms} ms.', { n: long.allowed, ms: (long.roundTrips - short.roundTrips) * RTT }) },
    { needed: long.needed, allowed: long.allowed, roundTrips: long.roundTrips },
  );
}

// --- Scenario 3: from Wi-Fi to LTE ----------------------------------------------------------------------------

export function migrationScenario(): Trace {
  const first = connectionId('photo-upload/0', null);
  const second = connectionId('photo-upload/1', null);
  const wifi = '203.0.113.9:51812';
  const lte = '192.0.2.77:40233';
  const t = traceBuilder({
    id: 'quic-migration',
    title: L('A phone leaves the Wi-Fi during an upload', 'Điện thoại rời Wi-Fi giữa lúc tải ảnh lên'),
    nodes: [
      { id: 'phone', kind: 'client', label: L('Phone', 'Điện thoại'), caption: L('uploading a photo', 'đang tải ảnh lên'), position: { x: 0, y: 100 } },
      { id: 'wifi', kind: 'nat', label: L('Home Wi-Fi', 'Wi-Fi ở nhà'), caption: wifi, position: { x: 260, y: 20 } },
      { id: 'lte', kind: 'nat', label: L('Mobile network', 'Mạng di động'), caption: lte, position: { x: 260, y: 180 } },
      { id: 'edge', kind: 'server', label: L('Shop edge', 'Máy chủ biên của shop'), caption: '198.51.100.80:443', position: { x: 540, y: 100 } },
    ],
    links: [
      { id: 'phone-wifi', a: 'phone', b: 'wifi' },
      { id: 'phone-lte', a: 'phone', b: 'lte' },
      { id: 'wifi-edge', a: 'wifi', b: 'edge' },
      { id: 'lte-edge', a: 'lte', b: 'edge' },
    ],
    lanes: ['phone', 'wifi', 'lte', 'edge'],
  });
  const table = (path: string, validated: LocalizedText, cwnd: LocalizedText): StatePanel => ({
    id: 'connection',
    nodeId: 'edge',
    title: L('The connection on the server', 'Kết nối ở phía server'),
    rows: [
      { label: L('found by', 'tìm thấy nhờ'), value: L('destination connection ID', 'connection ID đích') },
      { label: L('its connection IDs', 'các connection ID của nó'), value: `${first}, ${second}` },
      { label: L('client address', 'địa chỉ client'), value: path, changed: path === lte },
      { label: L('address validated', 'địa chỉ đã xác thực'), value: validated },
      { label: 'cwnd', value: cwnd },
    ],
  });
  t.phase(L('On the Wi-Fi', 'Khi còn Wi-Fi'));
  t.hop('phone', 'wifi', { title: L('Upload, first part', 'Tải lên, phần đầu'), detail: say('Every packet names the connection by the ID the server chose: {cid}.', 'Mỗi gói gọi tên kết nối bằng ID do server chọn: {cid}.', { cid: first }), packet: datagram('wifi', `1-RTT, DCID ${first}`, [{ name: 'Header form', value: 'short (1-RTT)' }, { name: 'Destination CID', value: first }]) });
  t.hop('wifi', 'edge', { title: L('From the home address', 'Từ địa chỉ ở nhà'), detail: say('The NAT makes it {a}.', 'NAT đổi thành {a}.', { a: wifi }), state: [table(wifi, L('yes', 'rồi'), L('grown', 'đã tăng cao'))] });
  t.hop('edge', 'wifi', { title: L('ACK and a spare ID', 'ACK và một ID dự phòng'), detail: say('In a NEW_CONNECTION_ID frame the server hands out {cid} in advance. It is encrypted, so nobody on the path can link the two IDs.', 'Trong frame NEW_CONNECTION_ID, server phát trước {cid}. Frame này được mã hoá, nên không ai trên đường truyền liên hệ được hai ID với nhau.', { cid: second }) });
  t.hop('wifi', 'phone', { title: L('Received', 'Đã nhận'), detail: L('The phone keeps the spare ID for the day it needs a new path.', 'Điện thoại giữ ID dự phòng cho lúc cần một đường mới.') });
  t.phase(L('Out of the door', 'Bước ra khỏi nhà'));
  t.local('phone', { title: L('Wi-Fi is gone', 'Mất Wi-Fi'), detail: L('The phone gets another address on the mobile network. A TCP connection is its 4-tuple, so it would be dead now, and the upload would start again.', 'Điện thoại có địa chỉ khác trên mạng di động. Kết nối TCP chính là bộ 4-tuple, nên lúc này nó đã chết và việc tải lên phải làm lại từ đầu.'), status: 'dropped', wait: 400 });
  t.hop('phone', 'lte', { title: L('The upload goes on', 'Tiếp tục tải lên'), detail: say('Same connection, new path, spare ID {cid}. Using the old ID here would let an observer follow the user from one network to the other.', 'Cùng kết nối, đường mới, ID dự phòng {cid}. Nếu dùng ID cũ ở đây thì người quan sát sẽ lần theo được người dùng từ mạng này sang mạng kia.', { cid: second }), packet: datagram('lte', `1-RTT, DCID ${second}`, [{ name: 'Header form', value: 'short (1-RTT)' }, { name: 'Destination CID', value: second }]) });
  t.hop('lte', 'edge', { title: L('An unknown address, a known ID', 'Địa chỉ lạ, ID quen'), detail: L('The server finds the connection by its ID and the packet decrypts with its keys. The address, however, could be forged by someone who copied the packet.', 'Server tìm ra kết nối nhờ ID và gói giải mã được bằng khoá của kết nối đó. Nhưng địa chỉ thì có thể do kẻ sao chép gói giả mạo.'), state: [table(lte, L('no: at most 3× what came from it', 'chưa: tối đa gấp 3 lượng nhận từ đó'), L('back to the initial window', 'về lại cửa sổ khởi đầu'))] });
  t.hop('edge', 'lte', { title: L('PATH_CHALLENGE', 'PATH_CHALLENGE'), detail: L('Eight unpredictable bytes go to the new address.', 'Tám byte không đoán trước được gửi tới địa chỉ mới.') });
  t.hop('lte', 'phone', { title: L('Challenge received', 'Nhận được thử thách'), detail: L('Only somebody who really is at that address can read them.', 'Chỉ ai thực sự ở địa chỉ đó mới đọc được chúng.') });
  t.hop('phone', 'lte', { title: L('PATH_RESPONSE', 'PATH_RESPONSE'), detail: L('The phone returns the same eight bytes, together with more of the photo.', 'Điện thoại trả lại đúng tám byte ấy, kèm theo phần tiếp của bức ảnh.') });
  t.hop('lte', 'edge', { title: L('Path validated', 'Đường đã được xác thực'), detail: L('The limit is lifted. Congestion control has started afresh, because the capacity of the old path says nothing about the new one.', 'Giới hạn được gỡ bỏ. Điều khiển tắc nghẽn bắt đầu lại từ đầu, vì sức chở của đường cũ không nói lên điều gì về đường mới.'), status: 'success', state: [table(lte, L('yes', 'rồi'), L('growing again', 'đang tăng lại'))] });
  return t.build({ ok: true, code: 'migrated', summary: L('The upload continued on another network without a new handshake.', 'Việc tải lên tiếp tục trên một mạng khác mà không cần bắt tay lại.') }, { connectionIds: 2, handshakes: 1 });
}
