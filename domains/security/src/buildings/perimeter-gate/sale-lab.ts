import { L } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { amount, facts, say, yesNo } from '../../text';
import { floodStage, grouped, percent, SALE, survive, type EdgePolicy } from './flood';

/**
 * Lab: a volumetric flood and a search flood arrive together on the day of a
 * sale. Choose what stands in front, who may reach the origin, how clients
 * are counted, and how far the application may scale.
 */

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const count = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback);

const read = (config: LabConfig): EdgePolicy => ({
  front: pick(config.front, ['direct', 'cdn'] as const, 'direct'),
  origin: pick(config.origin, ['open', 'host-header', 'cdn-only'] as const, 'open'),
  key: pick(config.key, ['none', 'ip', 'ip-search', 'cookie'] as const, 'none'),
  limit: count(config.limit, 600),
  action: pick(config.action, ['throttle', 'block'] as const, 'throttle'),
  maxInstances: count(config.maxInstances, 100),
});

export const saleFloodLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('During the attack customers are served, the customers of a mobile carrier are not locked out, the attacker finds no way around the edge, and autoscaling cannot take the database down with it.', 'Trong lúc bị tấn công, khách hàng vẫn được phục vụ, khách của một nhà mạng di động không bị khoá nhầm, kẻ tấn công không tìm được đường vòng qua biên, và autoscaling không kéo sập luôn database.'),
  brief: L(
    `The sale starts at noon, and so do two floods. **A reflection flood** of ${SALE.volumetricGbps} Gbit/s aims at the address the shop's name resolves to; the origin has a link of ${SALE.linkGbps} Gbit/s. **A search flood** comes from ${grouped(SALE.bots)} hijacked devices, each with an address of its own, each sending ${SALE.botPerMinute} well-formed searches a minute. They keep no cookies, and they have the address of the origin from an old DNS record. Customers send ${SALE.customersRps} requests a second in total. A mobile carrier puts 300 of them behind **one** address: together ${SALE.carrierPerMinute} requests a minute, of which ${SALE.carrierSearchPerMinute} are searches. One application instance handles ${SALE.instanceRps} requests a second and opens ${SALE.dbPerInstance} database connections; the database accepts ${SALE.dbMax}.`,
    `Đợt giảm giá bắt đầu lúc 12 giờ trưa, và hai đợt lũ cũng vậy. **Lũ phản xạ** ${SALE.volumetricGbps} Gbit/s nhắm vào địa chỉ mà tên miền của shop phân giải ra; origin có đường truyền ${SALE.linkGbps} Gbit/s. **Lũ tìm kiếm** đến từ ${SALE.bots.toLocaleString('de-DE')} thiết bị bị chiếm quyền, mỗi thiết bị một địa chỉ riêng, gửi ${SALE.botPerMinute} lượt tìm kiếm đúng chuẩn mỗi phút. Chúng không giữ cookie, và chúng biết địa chỉ của origin nhờ một bản ghi DNS cũ. Khách hàng gửi tổng cộng ${SALE.customersRps} request mỗi giây. Một nhà mạng di động đặt 300 người trong số họ sau **một** địa chỉ: cộng lại ${SALE.carrierPerMinute} request mỗi phút, trong đó ${SALE.carrierSearchPerMinute} là tìm kiếm. Một instance ứng dụng xử lý ${SALE.instanceRps} request mỗi giây và mở ${SALE.dbPerInstance} kết nối database; database chấp nhận ${SALE.dbMax}.`,
  ),
  params: [
    { id: 'front', kind: 'select', label: L('The shop name resolves to', 'Tên miền của shop phân giải ra'), options: [{ value: 'direct', label: L('the origin', 'origin') }, { value: 'cdn', label: L('an anycast CDN', 'một CDN anycast') }], default: 'direct' },
    { id: 'origin', kind: 'select', label: L('Who may connect to the origin', 'Ai được kết nối tới origin'), options: [{ value: 'open', label: L('anybody', 'bất kỳ ai') }, { value: 'host-header', label: L('anybody who sends Host: shop.example', 'bất kỳ ai gửi Host: shop.example') }, { value: 'cdn-only', label: L("only the CDN: provider firewall and the CDN's client certificate", 'chỉ CDN: firewall của nhà cung cấp và chứng chỉ client của CDN') }], default: 'open' },
    { id: 'key', kind: 'select', label: L('Rate limit counts per', 'Giới hạn tần suất đếm theo'), options: [{ value: 'none', label: L('no limit', 'không giới hạn') }, { value: 'ip', label: L('client address, all requests', 'địa chỉ client, mọi request') }, { value: 'ip-search', label: L('client address, /search only', 'địa chỉ client, chỉ /search') }, { value: 'cookie', label: L('session cookie', 'cookie phiên') }], default: 'none' },
    { id: 'limit', kind: 'number', label: L('Limit', 'Mức giới hạn'), min: 10, max: 2000, step: 10, unit: 'req/min', default: 600 },
    { id: 'action', kind: 'select', label: L('Over the limit', 'Khi vượt mức'), options: [{ value: 'throttle', label: L('429 for the excess only', '429 chỉ cho phần vượt') }, { value: 'block', label: L('block the client for 10 minutes', 'chặn client trong 10 phút') }], default: 'throttle' },
    { id: 'maxInstances', kind: 'number', label: L('Autoscaling ceiling', 'Trần autoscaling'), min: 2, max: 200, step: 1, unit: 'instances', default: 100 },
  ],
  simulate(config): Trace {
    const policy = read(config);
    const r = survive(policy);
    const t = traceBuilder({ id: 'security-ddos-sale-lab', title: L('Noon on the day of the sale', '12 giờ trưa ngày giảm giá'), ...floodStage(['attacker', 'customers', 'cdn', 'origin', 'db']) });
    const linkUp = r.linkShare === 1;

    t.phase(L('The reflection flood', 'Lũ phản xạ'));
    t.hop('attacker', policy.front === 'cdn' ? 'cdn' : 'origin', {
      status: linkUp ? 'dropped' : 'error',
      title: say('{g} Gbit/s of UDP', '{g} Gbit/s UDP', { g: SALE.volumetricGbps }),
      detail: linkUp
        ? L('Anycast spreads the flood over many sites, and an edge that serves only TCP and QUIC on port 443 drops DNS answers at once.', 'Anycast trải đợt lũ ra nhiều điểm hiện diện, và một biên chỉ phục vụ TCP cùng QUIC ở cổng 443 sẽ bỏ ngay các câu trả lời DNS.')
        : say('The link carries {l} Gbit/s. {p} of all packets get through, customers included.', 'Đường truyền tải được {l} Gbit/s. Chỉ {p} số packet lọt qua, tính cả khách hàng.', { l: SALE.linkGbps, p: percent(r.linkShare) }),
    });

    t.phase(L('The search flood', 'Lũ tìm kiếm'));
    if (r.bypassed) {
      t.hop('attacker', 'origin', {
        status: 'error',
        title: L('Straight to 203.0.113.10', 'Đi thẳng tới 203.0.113.10'),
        detail: policy.origin === 'host-header' ? L('The bots send `Host: shop.example`, because that is what a browser does too. A header anyone can write is not a credential.', 'Bot gửi `Host: shop.example`, vì trình duyệt cũng làm thế. Một header ai cũng viết được thì không phải thông tin xác thực.') : L('Whatever you configured at the edge, these requests never see it.', 'Dù bạn cấu hình gì ở biên, những request này không hề đi qua đó.'),
      });
    } else {
      t.hop('attacker', 'cdn', {
        status: r.botRps >= 10_000 ? 'error' : 'dropped',
        title: say('{all} searches a second arrive', '{all} lượt tìm kiếm mỗi giây đổ tới', { all: amount((SALE.bots * SALE.botPerMinute) / 60) }),
        detail:
          policy.key === 'cookie'
            ? L('A bot without a cookie is a new client on every request, so no counter ever reaches the limit.', 'Bot không có cookie là một client mới ở mỗi request, nên không bộ đếm nào chạm tới mức giới hạn.')
            : policy.key === 'none'
              ? L('Every request is valid, so without a limit every request is forwarded.', 'Request nào cũng hợp lệ, nên không có giới hạn thì mọi request đều được chuyển tiếp.')
              : say('Each device sends {b} a minute against a limit of {l}. {x} a second reach the application.', 'Mỗi thiết bị gửi {b} mỗi phút trước mức giới hạn {l}. {x} mỗi giây tới được ứng dụng.', { b: SALE.botPerMinute, l: policy.limit, x: amount(r.botRps) }),
      });
    }
    t.hop('customers', 'cdn', {
      status: r.carrierBlocked ? 'error' : 'success',
      title: L('300 people behind one address', '300 người sau một địa chỉ'),
      detail: r.carrierBlocked ? L('To the limiter they are one very busy client. They get 429, on the best day of the year.', 'Với bộ giới hạn, họ là một client cực kỳ bận rộn. Họ nhận 429, đúng vào ngày bán hàng tốt nhất năm.') : L('Together they stay under the limit.', 'Cộng lại họ vẫn ở dưới mức giới hạn.'),
    });

    t.phase(L('The application', 'Ứng dụng'));
    t.hop('cdn', 'origin', {
      status: r.needed <= policy.maxInstances ? 'delivered' : 'error',
      title: say('{n} instances needed', 'Cần {n} instance', { n: r.needed }),
      detail: r.needed <= policy.maxInstances ? L('Autoscaling follows the load. It cannot tell a customer from a bot, and it bills for both.', 'Autoscaling chạy theo tải. Nó không phân biệt được khách với bot, và tính tiền cả hai.') : L('The ceiling is lower than the load. Queues grow and answers time out.', 'Trần thấp hơn tải. Hàng đợi dài ra và câu trả lời bị timeout.'),
      state: [facts('scale', 'origin', L('Load', 'Tải'), [[L('customers', 'khách hàng'), `${SALE.customersRps} rps`], [L('bots', 'bot'), `${grouped(r.botRps)} rps`, true], [L('instances needed', 'instance cần có'), String(r.needed), true], [L('instances running', 'instance đang chạy'), String(r.running), true]])],
    });
    const dbHolds = r.dbAtCeiling <= SALE.dbMax;
    t.hop('origin', 'db', {
      status: dbHolds ? 'success' : 'error',
      title: say('Up to {c} connections', 'Tối đa {c} kết nối', { c: amount(r.dbAtCeiling) }),
      detail: dbHolds ? L('Even at the ceiling the database has room. The ceiling is a safety device, not a wish.', 'Ngay cả khi chạm trần, database vẫn còn chỗ. Trần là một thiết bị an toàn, không phải một mong muốn.') : L('At the ceiling the instances ask for more connections than the database accepts: `FATAL: sorry, too many clients already`. Scaling moved the outage to a place that does not scale.', 'Khi chạm trần, các instance đòi nhiều kết nối hơn database chấp nhận: `FATAL: sorry, too many clients already`. Việc mở rộng đã dời sự cố tới nơi không mở rộng được.'),
    });
    t.phase(undefined);
    const ok = linkUp && !r.bypassed && !r.carrierBlocked && r.served && dbHolds;
    t.local('origin', { status: ok ? 'success' : 'error', title: L('Five past twelve', '12 giờ 05'), detail: L('The state of the shop while both floods go on.', 'Tình trạng của shop khi cả hai đợt lũ vẫn tiếp diễn.'), state: [facts('verdict', 'origin', L('Status', 'Tình trạng'), [[L('link usable', 'đường truyền dùng được'), yesNo(linkUp), true], [L('edge bypassed', 'biên bị đi vòng'), yesNo(r.bypassed), true], [L('carrier customers locked out', 'khách của nhà mạng bị khoá'), yesNo(r.carrierBlocked), true], [L('load served', 'phục vụ được tải'), yesNo(r.served), true]])] });
    return t.build(
      { ok, code: ok ? 'open-for-business' : linkUp ? 'degraded' : 'unreachable', summary: ok ? L('The sale goes on. The attackers are paying for traffic that costs you almost nothing.', 'Đợt giảm giá vẫn diễn ra. Kẻ tấn công đang trả tiền cho lưu lượng gần như không làm bạn tốn gì.') : L('The shop is down, slow, or closed to people who only share an address.', 'Shop bị sập, bị chậm, hoặc đóng cửa với những người chỉ tình cờ dùng chung địa chỉ.') },
      { linkUp, bypassed: r.bypassed, carrierBlocked: r.carrierBlocked, served: r.served, needed: r.needed, dbAtCeiling: r.dbAtCeiling, botRps: r.botRps },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    return [
      { id: 'link', label: L('The link of the origin stays usable', 'Đường truyền của origin vẫn dùng được'), passed: f.linkUp === true },
      { id: 'bypass', label: L('No attack traffic reaches the origin around the edge', 'Không lưu lượng tấn công nào đi vòng qua biên tới origin'), passed: f.bypassed === false },
      { id: 'carrier', label: L('300 customers behind one address are not locked out', '300 khách sau một địa chỉ không bị khoá'), passed: f.carrierBlocked === false },
      { id: 'served', label: L('There are enough instances for the load that gets through', 'Đủ instance cho phần tải lọt qua'), passed: f.served === true, detail: say('{n} needed', 'cần {n}', { n: Number(f.needed) }) },
      { id: 'database', label: say('At the autoscaling ceiling the database stays under {m} connections', 'Khi chạm trần autoscaling, database vẫn dưới {m} kết nối', { m: SALE.dbMax }), passed: Number(f.dbAtCeiling) <= SALE.dbMax, detail: say('up to {c}', 'tối đa {c}', { c: Number(f.dbAtCeiling) }) },
    ];
  },
};
