import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type PacketField, type StatePanel, type Trace, type TraceBuilder, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { helloBytes, SERVER_SHARE } from './hello';

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Browser', 'Trình duyệt'), caption: '198.51.100.23', position: { x: 0, y: 60 } },
  { id: 'attacker', kind: 'user', label: L('On-path attacker', 'Kẻ tấn công trên đường truyền'), caption: L('can record and resend', 'ghi lại và gửi lại được'), position: { x: 280, y: 240 } },
  { id: 'server', kind: 'server', label: L('shop.example', 'shop.example'), caption: '203.0.113.10:443', position: { x: 560, y: 60 } },
];
const LINKS = [
  { id: 'client-server', a: 'client', b: 'server' },
  { id: 'attacker-server', a: 'attacker', b: 'server' },
];

const tls = (id: string, summary: string, layer: string, fields: PacketField[]): Packet => ({ id, summary, tone: 'tls', layers: [{ name: 'TLS 1.3', summary: layer, fields }] });

type Secret = { name: string; from: LocalizedText | string; protects: LocalizedText };

/** The key schedule of RFC 8446, section 7.1, as far as this handshake has come. */
function schedule(nodeId: string, secrets: Secret[]): StatePanel {
  return { id: `keys-${nodeId}`, nodeId, title: L('Key schedule', 'Lịch trình khoá'), columns: [L('secret', 'bí mật'), L('made from', 'tạo từ'), L('protects', 'bảo vệ')], rows: secrets.map((secret) => [secret.name, secret.from, secret.protects]) };
}

const EARLY = (psk: boolean): Secret => ({ name: 'Early Secret', from: psk ? 'PSK' : L('zeros (no PSK)', 'toàn số 0 (không có PSK)'), protects: psk ? L('the binder and 0-RTT data', 'binder và dữ liệu 0-RTT') : L('nothing yet', 'chưa có gì') });
const HANDSHAKE: Secret = { name: 'Handshake Secret', from: '+ (EC)DHE', protects: L('certificate and Finished', 'chứng chỉ và Finished') };
const MASTER: Secret = { name: 'Master Secret', from: '+ zeros', protects: L('requests and responses', 'yêu cầu và phản hồi') };
const RESUMPTION: Secret = { name: 'resumption secret', from: 'Master Secret', protects: L('the next connection', 'kết nối kế tiếp') };

const FULL_HELLO = helloBytes(480, ['X25519MLKEM768', 'X25519']);
/** Session ticket plus binder in the pre_shared_key extension of this example. */
const PSK_BYTES = 260;

export type SessionCase = 'full' | 'resumed' | 'replay';

const TITLES: Record<SessionCase, LocalizedText> = {
  full: L('First visit: a fresh key exchange', 'Lần đầu: trao đổi khoá mới'),
  resumed: L('Second visit: resumption with a ticket', 'Lần hai: nối lại phiên bằng ticket'),
  replay: L('0-RTT data is sent twice', 'Dữ liệu 0-RTT bị gửi hai lần'),
};

function clientHello(t: TraceBuilder, kind: SessionCase) {
  const psk = kind !== 'full';
  const size = FULL_HELLO + (psk ? PSK_BYTES : 0);
  t.hop('client', 'server', {
    title: L('ClientHello', 'ClientHello'),
    detail: psk
      ? L('The hello carries the ticket from last time and still offers a fresh key share. The **binder**, a MAC keyed with the PSK, proves that the client knows the secret inside the ticket.', 'Hello mang theo ticket từ lần trước và vẫn đưa ra một key share mới. **Binder**, một MAC dùng khoá sinh từ PSK, chứng minh client biết bí mật nằm trong ticket.')
      : L('The client makes a new key pair for this connection only and sends the public half. It guesses which group the server supports; a wrong guess costs one more round trip (HelloRetryRequest).', 'Client tạo một cặp khoá mới chỉ cho kết nối này và gửi đi nửa công khai. Nó đoán server hỗ trợ group nào; đoán sai thì mất thêm một lượt đi về (HelloRetryRequest).'),
    packet: tls('ch', `ClientHello, ${size} bytes`, 'ClientHello', [
      { name: 'cipher_suites', value: 'TLS_AES_128_GCM_SHA256, TLS_AES_256_GCM_SHA384, TLS_CHACHA20_POLY1305_SHA256' },
      { name: 'key_share', value: 'X25519MLKEM768 (1216 bytes), X25519 (32 bytes)', note: L('The hybrid share is why this hello no longer fits in one TCP segment.', 'Key share lai là lý do hello này không còn vừa một TCP segment.') },
      ...(psk ? [{ name: 'psk_key_exchange_modes', value: 'psk_dhe_ke' }, { name: 'pre_shared_key', value: 'ticket, binder' }] : []),
      ...(kind === 'replay' ? [{ name: 'early_data', value: '(empty)' }] : []),
    ]),
  });
}

export function sessionScenario(kind: SessionCase): Trace {
  const t = traceBuilder({ id: `tls-session-${kind}`, title: TITLES[kind], nodes: NODES, links: LINKS, lanes: ['client', 'attacker', 'server'] });
  const psk = kind !== 'full';
  let orders = 0;

  t.phase(psk ? L('A visitor returns', 'Khách quay lại') : L('Agree on keys', 'Thống nhất khoá'));
  if (psk) t.local('client', { title: L('A ticket from the last visit', 'Ticket từ lần trước'), detail: L('Client and server agreed on a resumption secret last time. The server keeps nothing: the ticket is that secret, encrypted with a key only the server has.', 'Lần trước client và server đã thống nhất một resumption secret. Server không giữ gì: ticket chính là bí mật đó, được mã hoá bằng khoá chỉ server có.'), state: [schedule('client', [EARLY(true)])] });
  clientHello(t, kind);

  if (kind === 'replay') {
    t.hop('client', 'server', { title: L('0-RTT: POST /orders', '0-RTT: POST /orders'), detail: L('The request follows at once, encrypted with a key made from the PSK alone. No round trip was needed, and nothing in it comes from the server.', 'Yêu cầu đi theo ngay, mã hoá bằng khoá chỉ sinh từ PSK. Không cần lượt đi về nào, và cũng không có gì trong đó đến từ server.'), packet: tls('early', 'Application Data (early)', '0-RTT', [{ name: 'request', value: 'POST /orders' }, { name: 'key', value: 'client_early_traffic_secret' }]) });
    orders += 1;
    t.local('server', { title: L('Order 1 is placed', 'Đơn hàng 1 được đặt'), detail: L('The ticket opens, the binder fits, the request is processed.', 'Ticket mở được, binder khớp, yêu cầu được xử lý.'), state: [ordersPanel(orders)] });
    t.phase(L('The same bytes again', 'Lại chính những byte đó'));
    t.local('attacker', { title: L('Recorded, not decrypted', 'Ghi lại, không giải mã'), detail: L('The attacker cannot read or change the flight. Copying it is enough.', 'Kẻ tấn công không đọc cũng không sửa được lượt gửi này. Chỉ cần sao chép là đủ.') });
    t.hop('attacker', 'server', { title: L('ClientHello and early data, resent', 'ClientHello và early data, gửi lại'), detail: L('Byte for byte what the client sent, on a new TCP connection. The key depends only on the ticket, so it still fits.', 'Đúng từng byte những gì client đã gửi, trên một kết nối TCP mới. Khoá chỉ phụ thuộc vào ticket nên vẫn khớp.'), packet: tls('early-2', 'ClientHello + Application Data (early)', '0-RTT', [{ name: 'request', value: 'POST /orders' }]), status: 'error' });
    orders += 1;
    t.local('server', { title: L('Order 2 is placed', 'Đơn hàng 2 được đặt'), detail: L('Ordinary TLS 1.3 data is safe from this, because its keys include the server’s fresh key share and random value. Early data has neither. Accept it only for requests that may run twice, or answer `425 Too Early` and let the client resend after the handshake.', 'Dữ liệu TLS 1.3 thông thường không bị như vậy, vì khoá của nó có phần đóng góp mới từ key share và giá trị ngẫu nhiên của server. Early data không có cả hai. Chỉ nhận nó cho những yêu cầu chạy hai lần cũng không sao, hoặc trả lời `425 Too Early` để client gửi lại sau handshake.'), status: 'error', state: [ordersPanel(orders)] });
    t.hop('server', 'attacker', { title: L('A response nobody can read', 'Phản hồi không ai đọc được'), detail: L('The attacker does not know the PSK and cannot finish the handshake. It does not matter: the order exists.', 'Kẻ tấn công không biết PSK và không thể hoàn tất handshake. Nhưng điều đó không quan trọng: đơn hàng đã tồn tại.'), status: 'info' });
    return t.build({ ok: false, code: 'replayed', summary: say('One click, {n} orders. 0-RTT data has no protection against replay across connections.', 'Một lần bấm, {n} đơn hàng. Dữ liệu 0-RTT không được bảo vệ trước việc gửi lại trên kết nối khác.', { n: orders }) }, { orders });
  }

  t.local('server', {
    title: psk ? L('Open the ticket, then mix in fresh keys', 'Mở ticket, rồi trộn thêm khoá mới') : L('Both secrets are computed', 'Tính ra các bí mật'),
    detail: psk
      ? L('The server decrypts the ticket, checks the binder and chooses `psk_dhe_ke`: PSK plus a new key exchange. The PSK proves identity, the exchange gives forward secrecy.', 'Server giải mã ticket, kiểm tra binder và chọn `psk_dhe_ke`: PSK cộng với một lần trao đổi khoá mới. PSK chứng minh danh tính, còn lần trao đổi mang lại forward secrecy.')
      : L('The server combines its private half with the client’s public half. Each HKDF step in the schedule adds input and yields separate keys per direction and purpose.', 'Server kết hợp nửa riêng của mình với nửa công khai của client. Mỗi bước HKDF trong lịch trình thêm đầu vào và cho ra các khoá riêng cho từng chiều và mục đích.'),
    state: [schedule('server', [EARLY(psk), HANDSHAKE, MASTER])],
  });
  t.hop('server', 'client', {
    title: L('ServerHello, key share', 'ServerHello, key share'),
    detail: L('The last message in the clear. Everything after it is encrypted.', 'Thông điệp cuối cùng ở dạng rõ. Mọi thứ sau nó đều được mã hoá.'),
    packet: tls('sh', 'ServerHello', 'ServerHello', [{ name: 'cipher_suite', value: 'TLS_AES_128_GCM_SHA256' }, { name: 'key_share', value: `X25519MLKEM768 (${SERVER_SHARE.X25519MLKEM768} bytes)`, note: L('An ML-KEM ciphertext and an X25519 public key.', 'Một ciphertext ML-KEM và một khoá công khai X25519.') }, ...(psk ? [{ name: 'pre_shared_key', value: 'selected_identity 0' }] : [])]),
  });
  t.hop('server', 'client', psk
    ? { title: L('EncryptedExtensions, Finished', 'EncryptedExtensions, Finished'), detail: L('No Certificate and no CertificateVerify: knowing the PSK already ties this server to the one whose certificate was checked last time. That saves the chain and one signature.', 'Không có Certificate và CertificateVerify: việc biết PSK đã gắn server này với server có chứng chỉ được kiểm tra lần trước. Nhờ vậy tiết kiệm được chuỗi chứng chỉ và một chữ ký.'), duration: 5 }
    : { title: L('Certificate, CertificateVerify, Finished', 'Certificate, CertificateVerify, Finished'), detail: L('The certificate key only **signs** here. It takes no part in the secret, so stealing it later opens no recording.', 'Khoá của chứng chỉ ở đây chỉ dùng để **ký**. Nó không tham gia vào bí mật chung, nên đánh cắp nó về sau không mở được bản ghi nào.'), duration: 5 });
  t.hop('client', 'server', { title: L('Finished, then the request', 'Finished, rồi tới yêu cầu'), detail: psk ? L('Still one round trip before the request. Resumption saves bytes and CPU; only 0-RTT saves the round trip.', 'Vẫn mất một lượt đi về trước khi gửi yêu cầu. Nối lại phiên tiết kiệm byte và CPU; chỉ 0-RTT mới tiết kiệm lượt đi về.') : L('One round trip after the TCP handshake.', 'Một lượt đi về sau bắt tay TCP.') });
  t.phase(L('Prepare the next visit', 'Chuẩn bị cho lần sau'));
  t.hop('server', 'client', { title: L('NewSessionTicket', 'NewSessionTicket'), detail: L('Sent after the handshake, under application keys. The lifetime may be at most 7 days.', 'Gửi sau handshake, dưới khoá ứng dụng. Thời hạn tối đa là 7 ngày.'), packet: tls('nst', 'NewSessionTicket', 'NewSessionTicket', [{ name: 'ticket_lifetime', value: '86400' }, { name: 'ticket', value: 'encrypted with the server ticket key' }]) });
  t.local('client', { title: L('Keys are thrown away', 'Khoá bị huỷ'), detail: L('When the connection ends, both sides delete the ephemeral private keys. After that nobody, not even the server, can rebuild the traffic keys. Only the resumption secret stays.', 'Khi kết nối kết thúc, hai bên xoá khoá riêng tạm thời. Sau đó không ai, kể cả server, dựng lại được khoá mã hoá lưu lượng. Chỉ resumption secret được giữ lại.'), status: 'success', state: [schedule('client', [RESUMPTION])] });
  return t.build({ ok: true, code: psk ? 'resumed' : 'established', summary: psk ? L('Resumed: no certificate, one round trip, and still a fresh key exchange.', 'Đã nối lại: không có chứng chỉ, một lượt đi về, và vẫn có trao đổi khoá mới.') : L('Established: one round trip, fresh keys, and a ticket for next time.', 'Đã thiết lập: một lượt đi về, khoá mới, và một ticket cho lần sau.') }, { helloBytes: FULL_HELLO + (psk ? PSK_BYTES : 0) });
}

const ordersPanel = (count: number): StatePanel => ({ id: 'orders', nodeId: 'server', title: L('Orders in the database', 'Đơn hàng trong cơ sở dữ liệu'), columns: [L('order', 'đơn'), 'cart'], rows: Array.from({ length: count }, (_, index) => [String(7001 + index), 'c-4471']) });
