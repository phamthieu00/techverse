import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { CALL_BYTES, END, judgeCall, pageLoad, propagationMs, runUplink, serializationMs, STEADY_FROM, UPLOAD_START, type PageRequest, type PageTimes, type Uplink } from './latency';

export const ms = (value: number, digits = 0): LocalizedText => num(`${value.toFixed(digits)} ms`);

// --- One page from far away, and through a nearby edge ------------------------------------------------

/** Access network, routers and both kernels, per round trip. */
const PROCESSING = 10;
const THINK = 60;
export const FAR_KM = 14_000;
export const EDGE_KM = 3_000;
export const BACKHAUL_KM = 11_000;
export const roundTrip = (km: number) => 2 * propagationMs(km) + PROCESSING;

const PAGE = { dnsMs: 12, tlsRoundTrips: 1, bytes: 180_000, mbps: 50 } as const;
export const FAR: PageRequest = { ...PAGE, rttMs: roundTrip(FAR_KM), thinkMs: THINK };
/** The edge keeps a warm connection to the origin, so a dynamic page costs one round trip there. */
export const NEAR: PageRequest = { ...PAGE, rttMs: roundTrip(EDGE_KM), thinkMs: roundTrip(BACKHAUL_KM) + THINK };
/** An image that the edge already holds, on the connection that is already open. */
export const cachedAssetMs = () => roundTrip(EDGE_KM) + serializationMs(14_000, PAGE.mbps);

function curlPanel(id: string, nodeId: string, times: PageTimes): StatePanel {
  const seconds = (value: number) => (value / 1000).toFixed(3);
  return {
    id,
    nodeId,
    title: L('What curl -w would print', 'Những gì curl -w sẽ in ra'),
    rows: [[`time_namelookup:    ${seconds(times.namelookup)}`], [`time_connect:       ${seconds(times.connect)}`], [`time_appconnect:    ${seconds(times.appconnect)}`], [`time_starttransfer: ${seconds(times.starttransfer)}`], [`time_total:         ${seconds(times.total)}`]],
  };
}

const kilometres = (value: number) => num(value.toLocaleString('en-US'));

export function farScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'browser', kind: 'client', label: L('Browser (Hanoi)', 'Trình duyệt (Hà Nội)'), caption: '50 Mbps', position: { x: 0, y: 80 } },
    { id: 'resolver', kind: 'dns', label: L('Resolver', 'Resolver'), caption: L('at the provider', 'ở nhà mạng'), position: { x: 260, y: 0 } },
    { id: 'origin', kind: 'server', label: L('shop.example (Frankfurt)', 'shop.example (Frankfurt)'), caption: L('14,000 km of cable', '14.000 km cáp'), position: { x: 560, y: 80 } },
  ];
  const links: TraceLink[] = [{ id: 'browser-resolver', a: 'browser', b: 'resolver' }, { id: 'browser-origin', a: 'browser', b: 'origin' }];
  const t = traceBuilder({ id: 'latency-far', title: L('One page from 14,000 km away', 'Một trang từ cách xa 14.000 km'), nodes, links, lanes: ['browser', 'resolver', 'origin'] });
  const times = pageLoad(FAR);
  const half = FAR.rttMs / 2;
  const faster = pageLoad({ ...FAR, mbps: FAR.mbps * 10 });
  t.phase(L('The distance', 'Khoảng cách'));
  t.local('browser', {
    title: say('One round trip: {r}', 'Một vòng khứ hồi: {r}', { r: ms(FAR.rttMs) }),
    detail: say('Light in glass covers 200 km per millisecond. {km} km there and back take {p}, and access network, routers and kernels add about {o}. No contract with any provider makes this shorter.', 'Ánh sáng trong sợi quang đi được 200 km mỗi mili giây. {km} km cả đi lẫn về mất {p}, còn mạng truy cập, router và kernel thêm khoảng {o}. Không hợp đồng nào với nhà mạng rút ngắn được phần này.', { km: kilometres(FAR_KM), p: ms(2 * propagationMs(FAR_KM)), o: ms(PROCESSING) }),
  });
  t.phase(L('Before the first byte of HTTP', 'Trước byte HTTP đầu tiên'));
  t.hop('browser', 'resolver', { title: L('DNS question', 'Câu hỏi DNS'), detail: L('The resolver is near and has the answer in its cache.', 'Resolver ở gần và đã có câu trả lời trong cache.'), duration: FAR.dnsMs / 2 });
  t.hop('resolver', 'browser', { title: L('DNS answer', 'Trả lời DNS'), detail: say('{t} so far.', 'Tới giờ là {t}.', { t: ms(times.namelookup) }), duration: FAR.dnsMs / 2 });
  t.hop('browser', 'origin', { title: L('TCP: SYN', 'TCP: SYN'), detail: L('60 bytes. At 50 Mbps they leave in a hundredth of a millisecond, and then travel for 75.', '60 byte. Ở 50 Mbps chúng rời đi trong một phần trăm mili giây, rồi đi đường 75 mili giây.'), duration: half });
  t.hop('origin', 'browser', { title: L('TCP: SYN-ACK', 'TCP: SYN-ACK'), detail: say('Round trip 1 is over: {t}.', 'Hết vòng khứ hồi thứ 1: {t}.', { t: ms(times.connect) }), duration: half });
  t.hop('browser', 'origin', { title: L('TLS 1.3: ClientHello', 'TLS 1.3: ClientHello'), detail: L('TLS 1.3 needs one round trip, TLS 1.2 needed two.', 'TLS 1.3 cần một vòng khứ hồi, TLS 1.2 cần hai.'), duration: half });
  t.hop('origin', 'browser', { title: L('TLS 1.3: certificate and Finished', 'TLS 1.3: chứng chỉ và Finished'), detail: say('Round trip 2 is over: {t}, and not one byte of the shop has moved.', 'Hết vòng khứ hồi thứ 2: {t}, mà chưa byte nào của cửa hàng được chuyển.', { t: ms(times.appconnect) }), duration: half });
  t.phase(L('The page', 'Trang web'));
  t.hop('browser', 'origin', { title: L('GET /', 'GET /'), detail: L('The request itself, half a round trip.', 'Bản thân yêu cầu, nửa vòng khứ hồi.'), duration: half });
  t.local('origin', { title: say('The server works for {t}', 'Máy chủ làm việc {t}', { t: ms(THINK) }), detail: L('Database, templates, the application. This is the only part that faster code can shorten.', 'Cơ sở dữ liệu, template, ứng dụng. Đây là phần duy nhất mà mã chạy nhanh hơn rút ngắn được.'), duration: THINK });
  t.hop('origin', 'browser', { title: L('The first 14 KB', '14 KB đầu tiên'), detail: say('First byte at {t}. The server may send only 10 segments before it has to wait for ACKs.', 'Byte đầu tiên tới lúc {t}. Máy chủ chỉ được gửi 10 segment rồi phải chờ ACK.', { t: ms(times.starttransfer) }), duration: half });
  t.hop('origin', 'browser', { title: say('{n} more round trips for the rest', 'Thêm {n} vòng khứ hồi cho phần còn lại', { n: times.extraRounds }), detail: say('Slow start doubles the window each time (see TCP Castle): 180 KB are complete after {t}. Sending them at 50 Mbps accounts for {s} of that.', 'Slow start nhân đôi cửa sổ mỗi lần (xem Lâu đài TCP): 180 KB về đủ sau {t}. Việc đẩy chúng ra ở 50 Mbps chỉ chiếm {s} trong đó.', { t: ms(times.total), s: ms(serializationMs(FAR.bytes, FAR.mbps)) }), duration: times.total - times.starttransfer, state: [curlPanel('curl', 'browser', times)] });
  t.local('browser', {
    title: L('Would a faster line help?', 'Đường truyền nhanh hơn có giúp không?'),
    detail: say('With 500 Mbps instead of 50 the same page takes {f} instead of {t}. The time goes into {n} round trips to Frankfurt, and bandwidth does not shorten a round trip.', 'Với 500 Mbps thay vì 50, cùng trang đó mất {f} thay vì {t}. Thời gian nằm ở {n} vòng khứ hồi tới Frankfurt, mà băng thông không rút ngắn được vòng khứ hồi.', { f: ms(faster.total), t: ms(times.total), n: 3 + times.extraRounds }),
    status: 'error',
  });
  return t.build({ ok: true, code: 'loaded', summary: say('{t} for 180 KB, of which {n} round trips take {r}.', '{t} cho 180 KB, trong đó {n} vòng khứ hồi chiếm {r}.', { t: ms(times.total), n: 3 + times.extraRounds, r: ms((3 + times.extraRounds) * FAR.rttMs) }) }, { totalMs: Math.round(times.total), fasterLineMs: Math.round(faster.total) });
}

export function nearScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'browser', kind: 'client', label: L('Browser (Hanoi)', 'Trình duyệt (Hà Nội)'), caption: '50 Mbps', position: { x: 0, y: 80 } },
    { id: 'edge', kind: 'cache', label: L('CDN edge (Singapore)', 'Edge của CDN (Singapore)'), caption: L('3,000 km', '3.000 km'), position: { x: 280, y: 80 } },
    { id: 'origin', kind: 'server', label: L('Origin (Frankfurt)', 'Máy chủ gốc (Frankfurt)'), caption: L('11,000 km further', 'xa thêm 11.000 km'), position: { x: 600, y: 80 } },
  ];
  const links: TraceLink[] = [{ id: 'browser-edge', a: 'browser', b: 'edge' }, { id: 'edge-origin', a: 'edge', b: 'origin' }];
  const t = traceBuilder({ id: 'latency-near', title: L('The same page through a nearby edge', 'Cùng trang đó qua một edge ở gần'), nodes, links, lanes: ['browser', 'edge', 'origin'] });
  const far = pageLoad(FAR);
  const near = pageLoad(NEAR);
  const half = NEAR.rttMs / 2;
  const backhaul = roundTrip(BACKHAUL_KM);
  t.phase(L('What gets shorter', 'Phần được rút ngắn'));
  t.local('browser', { title: say('Name resolved: {t}', 'Đã phân giải tên: {t}', { t: ms(near.namelookup) }), detail: L('The name now leads to an edge server nearby. How it is chosen (anycast, GeoDNS) is a topic of the Load Balancer Plaza.', 'Tên miền giờ dẫn tới một máy chủ edge ở gần. Cách chọn nó (anycast, GeoDNS) là chủ đề của Quảng trường Cân bằng tải.'), duration: NEAR.dnsMs });
  t.hop('browser', 'edge', { title: L('TCP and TLS begin', 'TCP và TLS bắt đầu'), detail: say('The connection ends at the edge, so each round trip costs {r} instead of {f}.', 'Kết nối kết thúc ở edge, nên mỗi vòng khứ hồi tốn {r} thay vì {f}.', { r: ms(NEAR.rttMs), f: ms(FAR.rttMs) }), duration: NEAR.rttMs });
  t.hop('edge', 'browser', { title: say('Encrypted connection at {t}', 'Có kết nối mã hoá lúc {t}', { t: ms(near.appconnect) }), detail: say('From far away the same two round trips ended at {f}.', 'Từ xa, đúng hai vòng khứ hồi đó kết thúc lúc {f}.', { f: ms(far.appconnect) }), duration: NEAR.rttMs });
  t.phase(L('What does not', 'Phần không rút ngắn được'));
  t.hop('browser', 'edge', { title: L('GET / with a session cookie', 'GET / kèm cookie phiên'), detail: L('The page is made for this customer. The edge has no copy and may not use somebody else’s.', 'Trang được tạo riêng cho khách này. Edge không có bản lưu và không được dùng bản của người khác.'), duration: half });
  t.hop('edge', 'origin', { title: L('Forwarded over a warm connection', 'Chuyển tiếp qua kết nối đã ấm'), detail: say('The edge keeps connections to the origin open, so there is no handshake here. The distance is still {r} per round trip.', 'Edge giữ sẵn kết nối tới máy chủ gốc nên ở đây không có bắt tay. Khoảng cách thì vẫn là {r} mỗi vòng khứ hồi.', { r: ms(backhaul) }), duration: backhaul / 2 });
  t.local('origin', { title: say('The server works for {t}', 'Máy chủ làm việc {t}', { t: ms(THINK) }), detail: L('Exactly as long as before.', 'Vẫn lâu đúng như trước.'), duration: THINK });
  t.hop('origin', 'edge', { title: L('The page, in one go', 'Trang web, một lượt'), detail: L('The warm connection has a large window already, so slow start does not stretch this part.', 'Kết nối đã ấm có sẵn cửa sổ lớn, nên slow start không kéo dài phần này.'), duration: backhaul / 2 });
  t.hop('edge', 'browser', { title: say('First byte at {t}', 'Byte đầu tiên lúc {t}', { t: ms(near.starttransfer) }), detail: say('{w} of this went to the origin and back, and into its work. Only a copy at the edge or a faster origin would remove it.', '{w} trong số đó là để tới máy chủ gốc, chờ nó làm và quay về. Chỉ có bản lưu ở edge hoặc máy chủ gốc nhanh hơn mới bỏ được phần này.', { w: ms(NEAR.thinkMs) }), duration: half });
  t.hop('edge', 'browser', { title: say('Complete at {t}', 'Đủ trang lúc {t}', { t: ms(near.total) }), detail: say('{n} more round trips for slow start, now short ones.', 'Thêm {n} vòng khứ hồi cho slow start, giờ là những vòng ngắn.', { n: near.extraRounds }), duration: near.total - near.starttransfer, state: [curlPanel('curl', 'browser', near)] });
  t.phase(L('What disappears', 'Phần biến mất hẳn'));
  t.hop('browser', 'edge', { title: L('GET /img/shoe.webp', 'GET /img/shoe.webp'), detail: L('An image that is the same for everybody, on the connection that is already open.', 'Một tấm ảnh giống nhau cho mọi người, trên kết nối đang mở sẵn.'), duration: half });
  t.hop('edge', 'browser', { title: say('Served from the edge: {t}', 'Trả từ edge: {t}', { t: ms(cachedAssetMs()) }), detail: L('One short round trip. This is where a CDN is at its best.', 'Một vòng khứ hồi ngắn. Đây là lúc CDN phát huy hết tác dụng.'), status: 'success', duration: cachedAssetMs() - half });
  return t.build({ ok: true, code: 'loaded', summary: say('{n} instead of {f}. The handshakes and slow start became short; the way to the origin and its {w} of work remain.', '{n} thay vì {f}. Bắt tay và slow start đã ngắn lại; đường tới máy chủ gốc và {w} làm việc của nó thì vẫn còn.', { n: ms(near.total), f: ms(far.total), w: ms(THINK) }) }, { totalMs: Math.round(near.total), farMs: Math.round(far.total) });
}

// --- An upload fills the modem ---------------------------------------------------------------------------

export const FRAMING = 22;
/** A home line: 20 Mbps up, a modem that can hold a megabyte, a Linux router with the usual fq_codel. */
export const HOME: Uplink = { lineMbps: 20, framing: FRAMING, modemBufferBytes: 1_000_000, oneWayMs: 15, shaperMbps: null, countFraming: false, discipline: 'fq_codel', routerBufferBytes: 1_000_000, uploads: 1 };
export const JITTER_BUFFER = 60;

export const UPLINK_NODES: TraceNode[] = [
  { id: 'phone', kind: 'client', label: L('Call', 'Cuộc gọi'), caption: L('200 bytes every 20 ms', '200 byte mỗi 20 ms'), position: { x: 0, y: 0 } },
  { id: 'laptop', kind: 'client', label: L('Upload', 'Tải lên'), caption: L('as fast as it can', 'nhanh hết mức'), position: { x: 0, y: 200 } },
  { id: 'router', kind: 'router', label: L('Router', 'Router'), caption: L('1 Gbps to the modem', '1 Gbps tới modem'), position: { x: 240, y: 100 } },
  { id: 'modem', kind: 'queue', label: L('Modem', 'Modem'), caption: L('one queue for everything', 'một hàng đợi cho tất cả'), position: { x: 460, y: 100 } },
  { id: 'far', kind: 'server', label: L('Far end', 'Đầu bên kia'), caption: L('call server and storage', 'máy chủ cuộc gọi và lưu trữ'), position: { x: 700, y: 100 } },
];
export const UPLINK_LINKS: TraceLink[] = [
  { id: 'phone-router', a: 'phone', b: 'router' },
  { id: 'laptop-router', a: 'laptop', b: 'router' },
  { id: 'router-modem', a: 'router', b: 'modem' },
  { id: 'modem-far', a: 'modem', b: 'far' },
];
export const UPLINK_LANES = ['phone', 'laptop', 'router', 'modem', 'far'];

export function queuePanel(link: Uplink, queue: { at: number; router: number; modem: number }): StatePanel {
  const kb = (bytes: number) => num(`${Math.round(bytes / 1000)} KB`);
  return {
    id: 'queues',
    nodeId: 'modem',
    title: say('Queues at second {t}', 'Hàng đợi ở giây thứ {t}', { t: queue.at / 1000 }),
    columns: [L('where', 'ở đâu'), L('waiting', 'đang chờ'), L('takes', 'mất')],
    rows: [
      [L('router', 'router'), kb(queue.router), ms(serializationMs(queue.router, link.shaperMbps ?? 1000), 1)],
      [L('modem', 'modem'), kb(queue.modem), ms(serializationMs(queue.modem, link.lineMbps), 1)],
    ],
  };
}

export function bloatScenario(): Trace {
  const link = HOME;
  const run = runUplink(link);
  const t = traceBuilder({ id: 'latency-bufferbloat', title: L('An upload fills the modem', 'Một lần tải lên lấp đầy modem'), nodes: UPLINK_NODES, links: UPLINK_LINKS, lanes: UPLINK_LANES });
  const at = (second: number) => run.queues.find((entry) => entry.at === second * 1000) ?? { at: second * 1000, router: 0, modem: 0 };
  const report = (from: number, to: number) => judgeCall(run.call, from, to, link.oneWayMs, JITTER_BUFFER);
  const idle = report(0, UPLOAD_START);
  const busy = report(STEADY_FROM, END);
  t.phase(L('An idle line', 'Đường truyền rảnh'));
  t.hop('phone', 'router', { title: L('A voice packet', 'Một gói thoại'), detail: say('{b} bytes, fifty times per second: 80 kbps on a line of {m} Mbps.', '{b} byte, năm mươi lần mỗi giây: 80 kbps trên đường {m} Mbps.', { b: CALL_BYTES, m: link.lineMbps }), duration: 2 });
  t.hop('router', 'modem', { title: L('Straight through', 'Đi thẳng qua'), detail: L('No queue anywhere.', 'Không có hàng đợi nào.'), duration: 1 });
  t.hop('modem', 'far', { title: say('{w} of waiting', 'Chờ {w}', { w: ms(idle.medianMs, 1) }), detail: say('Only the distance is left: {o} one way.', 'Chỉ còn lại khoảng cách: {o} một chiều.', { o: ms(link.oneWayMs) }), duration: link.oneWayMs, state: [queuePanel(link, at(1))] });
  t.phase(L('Second 2: somebody uploads a file', 'Giây thứ 2: có người tải file lên'));
  t.hop('laptop', 'router', { title: L('TCP looks for the limit', 'TCP dò giới hạn'), detail: L('The sender doubles its window every round trip until something is lost.', 'Bên gửi nhân đôi cửa sổ mỗi vòng khứ hồi cho tới khi có gì đó bị mất.'), wait: Math.max(0, UPLOAD_START - t.now) });
  t.local('router', { title: L('The router passes it on at 1 Gbps', 'Router chuyển tiếp ở 1 Gbps'), detail: say('fq_codel is active here and has nothing to manage: packets arrive no faster than its port can send them, so its queue is empty. The narrow place, {m} Mbps, is one box further on.', 'fq_codel đang chạy ở đây mà không có gì để quản lý: gói tới không nhanh hơn tốc độ cổng gửi đi, nên hàng đợi của nó trống. Chỗ hẹp, {m} Mbps, nằm ở thiết bị kế tiếp.', { m: link.lineMbps }), state: [queuePanel(link, at(3))] });
  t.local('modem', { title: L('The modem accepts everything', 'Modem nhận tất cả'), detail: say('It has room for 1 MB and drops nothing until that is full. No loss means that TCP hears no "stop", and goes on.', 'Nó có chỗ cho 1 MB và không bỏ gói nào cho tới khi đầy. Không mất gói nghĩa là TCP không nghe thấy tiếng "dừng" nào, và cứ thế tiếp tục.'), status: 'error', wait: 1000 });
  t.phase(L('The call, while the upload runs', 'Cuộc gọi, trong lúc đang tải lên'));
  t.hop('phone', 'router', { title: L('The next voice packet', 'Gói thoại kế tiếp'), detail: L('Still 200 bytes, still 80 kbps. The call has not changed at all.', 'Vẫn 200 byte, vẫn 80 kbps. Cuộc gọi không hề thay đổi.'), duration: 2, wait: Math.max(0, 10_000 - t.now) });
  t.hop('router', 'modem', { title: L('To the end of the line', 'Xuống cuối hàng'), detail: L('The modem has one queue, first come, first served. The voice packet stands behind hundreds of upload packets.', 'Modem có một hàng đợi, ai tới trước đi trước. Gói thoại đứng sau hàng trăm gói tải lên.'), duration: 1, state: [queuePanel(link, at(10))] });
  t.hop('modem', 'far', { title: say('{w} later', '{w} sau', { w: ms(busy.medianMs) }), detail: say('Half of the packets wait {m} or more. The phone plays each one {j} after its due time; {l}% come too late for that and are thrown away.', 'Một nửa số gói chờ từ {m} trở lên. Điện thoại phát mỗi gói sau thời điểm lý tưởng {j}; {l}% tới muộn hơn thế và bị bỏ.', { m: ms(busy.medianMs), j: ms(JITTER_BUFFER), l: Math.round(busy.late * 100) }), status: 'error', duration: Math.round(busy.medianMs + link.oneWayMs) });
  const shaped = runUplink({ ...link, shaperMbps: 19 });
  const cured = judgeCall(shaped.call, STEADY_FROM, END, link.oneWayMs, JITTER_BUFFER);
  t.local('router', {
    title: L('The same second with a shaper at 19 Mbps', 'Cùng thời điểm đó khi có shaper 19 Mbps'),
    detail: L('Let the router send slightly slower than the line, and the queue forms in the router, where fq_codel can see it. The upload gives up a few percent.', 'Cho router gửi chậm hơn đường truyền một chút, hàng đợi sẽ hình thành ở router, nơi fq_codel nhìn thấy nó. Lần tải lên chỉ nhường vài phần trăm.'),
    status: 'success',
    state: [
      {
        id: 'compare',
        nodeId: 'router',
        title: L('Call and upload', 'Cuộc gọi và tải lên'),
        columns: ['', L('no shaper', 'không shaper'), '19 Mbps'],
        rows: [
          [L('voice waits, 95% below', 'gói thoại chờ, 95% dưới'), ms(busy.p95Ms), ms(cured.p95Ms, 1)],
          [L('upload', 'tải lên'), num(`${run.uploadMbps.toFixed(1)} Mbps`), num(`${shaped.uploadMbps.toFixed(1)} Mbps`)],
        ],
      },
    ],
  });
  return t.build({ ok: false, code: 'bufferbloat', summary: say('Nothing is broken and nothing is lost on the way, and the call is unusable: up to {w} in a queue that nobody manages.', 'Không có gì hỏng, trên đường không mất gói nào, mà cuộc gọi không dùng được: tới {w} trong một hàng đợi không ai quản lý.', { w: ms(busy.p95Ms) }) }, { p95Ms: Math.round(busy.p95Ms), curedMs: Number(cured.p95Ms.toFixed(1)), late: Number(busy.late.toFixed(3)) });
}
