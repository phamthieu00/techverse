import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { amount, facts, say, screen } from '../../text';
import { amplified, CONNECTION_SLOTS, CONNTRACK_MAX, CONNTRACK_SYN_HOLD, floodStage, grouped, held, linkShare, percent, SLOW_CLIENTS_PER_SECOND, SYN_BACKLOG, SYN_FLOOD_PPS, SYN_HOLD } from './flood';

/** Three floods against the same origin. Each one empties a different pool, and each needs its own answer. */

const LINK = 10;
const QUERIES = 2;
/** Within the range of 28 to 54 that CISA lists for DNS. */
const FACTOR = 40;

export function amplification(): Trace {
  const flood = amplified(QUERIES, FACTOR);
  const share = linkShare(flood, LINK);
  const t = traceBuilder({ id: 'security-ddos-amplification', title: L('A reflection flood fills the link', 'Đợt lũ phản xạ làm đầy đường truyền'), ...floodStage(['attacker', 'reflectors', 'customers', 'origin']) });
  t.phase(L('Before', 'Trước đó'));
  t.hop('customers', 'origin', { status: 'success', title: same('GET / → 200'), detail: say('The origin sits behind a link of {l} Gbit/s and uses a few percent of it.', 'Origin nằm sau một đường truyền {l} Gbit/s và chỉ dùng vài phần trăm.', { l: LINK }) });
  t.phase(L('Reflection', 'Phản xạ'));
  t.hop('attacker', 'reflectors', { title: L('Small queries with a forged sender', 'Truy vấn nhỏ với địa chỉ gửi giả'), detail: L('UDP has no handshake, so a server cannot tell that the source address is a lie. The botnet writes the address of the origin into it. Networks that filter forged sources (BCP 38) stop the attack right here.', 'UDP không có bước bắt tay, nên server không biết địa chỉ nguồn là giả. Botnet ghi địa chỉ của origin vào đó. Mạng nào có lọc địa chỉ nguồn giả (BCP 38) sẽ chặn đòn này ngay tại đây.') });
  t.local('reflectors', { title: L('Large answers', 'Câu trả lời lớn'), detail: say('A resolver that answers the whole internet returns far more bytes than it received: here {f} times more.', 'Một resolver trả lời cho cả internet gửi ra nhiều byte hơn hẳn số nhận vào: ở đây gấp {f} lần.', { f: FACTOR }), state: [facts('amp', 'reflectors', L('Amplification', 'Khuếch đại'), [[L('queries', 'truy vấn'), `${QUERIES} Gbit/s`], [L('factor', 'hệ số'), `x${FACTOR}`], [L('towards the origin', 'đổ về origin'), `${flood} Gbit/s`, true]])] });
  t.hop('reflectors', 'origin', { status: 'error', title: say('{g} Gbit/s arrive', '{g} Gbit/s đổ tới', { g: flood }), detail: L('The router in front of the link has to drop most of it, and it drops blindly.', 'Router đứng trước đường truyền phải bỏ phần lớn, và nó bỏ một cách mù quáng.'), state: [facts('link', 'origin', L('Link', 'Đường truyền'), [[L('capacity', 'dung lượng'), `${LINK} Gbit/s`], [L('offered', 'đổ vào'), `${flood} Gbit/s`], [L('share that gets through', 'tỷ lệ lọt qua'), percent(share), true]])] });
  t.phase(L('What does not help', 'Những thứ không giúp được'));
  t.local('origin', { status: 'error', title: L('A firewall rule on the server', 'Một rule firewall trên server'), detail: L('`udp sport 53 drop` works perfectly, and every packet it drops has already used the link. The CPU is idle and the site is gone.', '`udp sport 53 drop` chạy hoàn hảo, và mỗi packet nó bỏ đều đã chiếm đường truyền rồi. CPU rảnh rỗi còn trang web thì mất hút.') });
  t.hop('customers', 'origin', { status: 'dropped', title: L('SYN lost, SYN lost again', 'SYN mất, SYN lại mất'), detail: say('{p} of the packets survive. A page needs dozens in a row, so in practice nobody gets one.', '{p} số packet sống sót. Một trang cần hàng chục packet liên tiếp, nên thực tế không ai tải được.', { p: percent(share) }) });
  return t.build({ ok: false, code: 'link-full', summary: L('The link was lost before any packet could be judged. Only capacity upstream, a CDN or a scrubbing service, can answer a volumetric flood.', 'Đường truyền mất trước khi packet nào kịp được xét. Chỉ năng lực ở phía trên, một CDN hay dịch vụ scrubbing, mới đối phó được với lũ băng thông.') });
}

export function synFlood(): Trace {
  const backlogFull = SYN_BACKLOG / SYN_FLOOD_PPS;
  const tracked = held(SYN_FLOOD_PPS, CONNTRACK_SYN_HOLD);
  const t = traceBuilder({ id: 'security-ddos-syn', title: L('A SYN flood meets two tables', 'SYN flood gặp hai cái bảng'), ...floodStage(['attacker', 'customers', 'origin']) });
  t.phase(L('First table: the SYN queue', 'Bảng thứ nhất: hàng đợi SYN'));
  t.hop('attacker', 'origin', { status: 'error', title: say('{p} SYN packets a second', '{p} packet SYN mỗi giây', { p: amount(SYN_FLOOD_PPS) }), detail: L('Each has a different forged source. In bandwidth this is almost nothing, about 25 Mbit/s.', 'Mỗi packet mang một địa chỉ nguồn giả khác nhau. Về băng thông thì gần như chẳng là gì, khoảng 25 Mbit/s.') });
  t.local('origin', { status: 'error', title: L('Every SYN reserves a place', 'Mỗi SYN giữ một chỗ'), detail: say('The kernel answers SYN-ACK and waits up to {h} seconds for an ACK that never comes. The queue is full after {ms} milliseconds.', 'Kernel trả SYN-ACK rồi chờ tới {h} giây một ACK không bao giờ tới. Hàng đợi đầy sau {ms} mili giây.', { h: SYN_HOLD, ms: Math.round(backlogFull * 1000) }), state: [facts('backlog', 'origin', L('SYN queue without cookies', 'Hàng đợi SYN khi không có cookie'), [[L('size', 'kích thước'), grouped(SYN_BACKLOG)], [L('would be needed', 'cần có'), grouped(held(SYN_FLOOD_PPS, SYN_HOLD)), true]])] });
  t.local('origin', { status: 'success', title: same('net.ipv4.tcp_syncookies = 1'), detail: L('When the queue overflows, the kernel stores nothing. It hides the connection parameters in its own sequence number, and a client that really exists returns them in its ACK. This is the default on Linux.', 'Khi hàng đợi tràn, kernel không lưu gì cả. Nó giấu tham số kết nối vào chính sequence number của mình, và client có thật sẽ trả chúng lại trong ACK. Đây là mặc định trên Linux.') });
  t.phase(L('Second table: conntrack', 'Bảng thứ hai: conntrack'));
  t.local('origin', { status: 'error', title: L('The stateful firewall remembers instead', 'Firewall có trạng thái lại đi ghi nhớ'), detail: L('SYN cookies save the listener, not the firewall on the same host. Connection tracking makes an entry for every SYN before TCP even sees it.', 'SYN cookie cứu được listener, không cứu được firewall trên cùng máy. Connection tracking tạo một mục cho mỗi SYN trước khi TCP kịp nhìn thấy.'), state: [screen('dmesg', 'origin', L('Kernel log', 'Log của kernel'), ['nf_conntrack: nf_conntrack: table full, dropping packet']), facts('conntrack', 'origin', same('nf_conntrack'), [['nf_conntrack_max', grouped(CONNTRACK_MAX)], [L('would be needed', 'cần có'), grouped(tracked), true]])] });
  t.hop('customers', 'origin', { status: 'dropped', title: L('New customers are dropped', 'Khách mới bị bỏ'), detail: L('Packets of new connections are dropped by the firewall itself. Existing connections go on, which makes the fault look random.', 'Packet của kết nối mới bị chính firewall bỏ đi. Kết nối cũ vẫn chạy, nên lỗi trông như ngẫu nhiên.') });
  t.local('origin', { status: 'success', title: L('Stop tracking port 443', 'Thôi theo dõi cổng 443'), detail: L('`nft add rule inet raw prerouting tcp dport 443 notrack`, with stateless accept rules in both directions. A public web port gains little from tracking. The other way is to let a proxy or the provider complete the handshake first.', '`nft add rule inet raw prerouting tcp dport 443 notrack`, kèm rule accept không trạng thái ở cả hai chiều. Một cổng web công khai chẳng được lợi mấy từ việc theo dõi. Cách khác là để proxy hoặc nhà cung cấp hoàn tất bước bắt tay trước.') });
  t.hop('customers', 'origin', { status: 'success', title: L('Handshake completed', 'Bắt tay thành công'), detail: L('The flood is still running. It no longer finds anything to fill.', 'Đợt lũ vẫn đang chạy. Nó không còn tìm thấy gì để làm đầy.') });
  return t.build({ ok: tracked > CONNTRACK_MAX, code: 'survived', summary: L('Two tables, two answers. SYN cookies protect the listener; the connection table of the firewall needs protecting too.', 'Hai cái bảng, hai câu trả lời. SYN cookie bảo vệ listener; bảng kết nối của firewall cũng cần được bảo vệ.') });
}

export function slowRequests(headerTimeout: number): Trace {
  const slots = held(SLOW_CLIENTS_PER_SECOND, headerTimeout);
  const full = slots >= CONNECTION_SLOTS;
  const t = traceBuilder({ id: `security-ddos-slow-${headerTimeout}`, title: L('Requests that never finish', 'Những request không bao giờ xong'), ...floodStage(['attacker', 'customers', 'origin']) });
  t.phase(L('A quiet attack', 'Một đòn tấn công lặng lẽ'));
  t.hop('attacker', 'origin', { title: say('{n} new connections a second', '{n} kết nối mới mỗi giây', { n: SLOW_CLIENTS_PER_SECOND }), detail: L('Each completes the handshake and TLS, so SYN cookies have nothing to say.', 'Mỗi kết nối đều hoàn tất bắt tay và TLS, nên SYN cookie không có gì để can thiệp.') });
  t.hop('attacker', 'origin', { title: L('One header line, then a pause', 'Một dòng header, rồi dừng'), detail: L('The request is never complete. The server waits politely, because slow phones exist.', 'Request không bao giờ trọn vẹn. Server lịch sự chờ, vì điện thoại chậm là có thật.') });
  t.local('origin', { status: full ? 'error' : 'success', title: say('client_header_timeout {s}s', 'client_header_timeout {s}s', { s: headerTimeout }), detail: say('Arrival rate times holding time: {n} a second for {s} seconds is {h} occupied slots.', 'Tốc độ đến nhân thời gian giữ: {n} mỗi giây trong {s} giây là {h} chỗ bị chiếm.', { n: SLOW_CLIENTS_PER_SECOND, s: headerTimeout, h: amount(slots) }), state: [facts('slots', 'origin', L('Connection slots', 'Số chỗ kết nối'), [['4 × worker_connections 1024', grouped(CONNECTION_SLOTS)], [L('held by the attack', 'bị đòn tấn công giữ'), grouped(slots), true], [L('bandwidth used', 'băng thông đã dùng'), L('a few Mbit/s', 'vài Mbit/s')], ['CPU', L('low', 'thấp')]])] });
  t.phase(L('A customer arrives', 'Một khách hàng tới'));
  t.hop('customers', 'origin', { status: full ? 'error' : 'success', title: full ? L('No slot left', 'Không còn chỗ') : same('GET / → 200'), detail: full ? L('The log says `1024 worker_connections are not enough`. Every graph people usually look at (CPU, memory, bandwidth) is green.', 'Log ghi `1024 worker_connections are not enough`. Mọi biểu đồ mà người ta hay nhìn (CPU, bộ nhớ, băng thông) đều xanh.') : L('The attack still holds connections, but fewer than there are.', 'Đòn tấn công vẫn giữ kết nối, nhưng ít hơn số đang có.') });
  t.local('origin', { title: L('What closes it for good', 'Cách khép lại hẳn'), detail: L('A shorter header timeout, a limit on connections per address, and best of all a proxy that reads the whole request before it bothers the origin. A CDN does that.', 'Thời gian chờ header ngắn hơn, giới hạn số kết nối mỗi địa chỉ, và tốt nhất là một proxy đọc trọn request rồi mới làm phiền origin. CDN làm đúng việc đó.') });
  return t.build({ ok: !full, code: full ? 'slots-exhausted' : 'survived', summary: full ? L('A few megabits a second took the site down, because the scarce thing was not bandwidth.', 'Vài megabit mỗi giây đã đánh sập trang, vì thứ khan hiếm không phải là băng thông.') : L('With a short timeout the attack holds too few slots to matter.', 'Với thời gian chờ ngắn, đòn tấn công giữ quá ít chỗ để gây hại.') });
}
