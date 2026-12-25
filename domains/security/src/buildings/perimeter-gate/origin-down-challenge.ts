import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { floodStage, linkShare, percent } from './flood';

/**
 * Challenge: the CDN absorbs a large flood, and the origin is down all the
 * same. A second, smaller flood goes straight to the address of the origin,
 * which a forgotten DNS record publishes, and fills its 1 Gbit/s link before
 * any firewall on the host can act.
 */

type FixId = 'cdn-strict' | 'host-firewall' | 'new-address' | 'bigger-link' | 'provider-firewall';

interface World {
  address: string;
  /** Names that resolve to the origin and do not go through the CDN. */
  exposedNames: string[];
  linkGbps: number;
  filter: 'none' | 'host' | 'provider';
  cdnMode: 'standard' | 'strict';
}

const CDN_ADDRESS = '198.51.100.7';
const CDN_RANGE = '198.51.100.0/24';
const CDN_FLOOD_GBPS = 310;
const DIRECT_FLOOD_GBPS = 6;
const CUSTOMERS_GBPS = 0.2;

const BROKEN: World = { address: '203.0.113.10', exposedNames: ['direct.shop.example'], linkGbps: 1, filter: 'none', cdnMode: 'standard' };

const FIXES: Record<FixId, World> = {
  'cdn-strict': { ...BROKEN, cdnMode: 'strict' },
  'host-firewall': { ...BROKEN, filter: 'host' },
  // The DNS automation updates every record that points at the server, so the exposed name follows.
  'new-address': { ...BROKEN, address: '203.0.113.77' },
  'bigger-link': { ...BROKEN, linkGbps: 5 },
  'provider-firewall': { ...BROKEN, filter: 'provider' },
};

interface Result {
  addressKnown: boolean;
  /** What arrives on the link of the origin. */
  offered: number;
  share: number;
}

function play(world: World): Result {
  const addressKnown = world.address === BROKEN.address || world.exposedNames.length > 0;
  // Only a filter in front of the link keeps packets off the link.
  const direct = addressKnown && world.filter !== 'provider' ? DIRECT_FLOOD_GBPS : 0;
  const offered = direct + CUSTOMERS_GBPS;
  return { addressKnown, offered, share: linkShare(offered, world.linkGbps) };
}

function traceOf(world: World, id: string): Trace {
  const r = play(world);
  const ok = r.share === 1;
  const stage = floodStage(['attacker', 'customers', 'cdn', 'origin']);
  const nodes = stage.nodes.map((node) => (node.id === 'origin' ? { ...node, caption: world.address } : node));
  const t = traceBuilder({ id, title: L('Two floods, one of them quiet', 'Hai đợt lũ, một đợt lặng lẽ'), ...stage, nodes });
  t.phase(L('The flood everybody sees', 'Đợt lũ ai cũng thấy'));
  t.hop('attacker', 'cdn', { status: 'dropped', title: say('{g} Gbit/s at the CDN', '{g} Gbit/s ở CDN', { g: CDN_FLOOD_GBPS }), detail: L('Absorbed and dropped. The dashboard of the CDN is a wall of red bars and says "mitigated", which is true.', 'Được hấp thụ và bỏ đi. Dashboard của CDN đỏ rực và ghi "mitigated", và điều đó đúng.') });
  t.phase(L('A customer', 'Một khách hàng'));
  t.hop('customers', 'cdn', { title: same('GET /checkout'), detail: L('Not cacheable, so the CDN has to ask the origin.', 'Không cache được, nên CDN phải hỏi origin.') });
  t.phase(L('The other flood', 'Đợt lũ còn lại'));
  const direct = r.offered > CUSTOMERS_GBPS;
  t.hop('attacker', 'origin', {
    status: direct ? 'error' : 'dropped',
    title: direct ? say('{g} Gbit/s straight to {a}', '{g} Gbit/s thẳng tới {a}', { g: DIRECT_FLOOD_GBPS, a: world.address }) : L("Dropped in the provider's network", 'Bị bỏ ngay trong mạng nhà cung cấp'),
    detail: direct ? L('This traffic never touches the CDN, so none of its graphs show it.', 'Lưu lượng này không hề chạm vào CDN, nên không biểu đồ nào của CDN cho thấy.') : say('Sources outside {r} are discarded before the link of the server.', 'Nguồn nằm ngoài {r} bị loại trước khi tới đường truyền của server.', { r: CDN_RANGE }),
    state: [facts('link', 'origin', L('Link of the origin', 'Đường truyền của origin'), [[L('capacity', 'dung lượng'), `${world.linkGbps} Gbit/s`], [L('offered', 'đổ vào'), `${r.offered} Gbit/s`, true], [L('packets that get through', 'packet lọt qua'), percent(r.share), true]])],
  });
  t.hop('cdn', 'origin', { status: ok ? 'success' : 'error', title: ok ? same('GET /checkout → 200') : L('Connection timed out', 'Kết nối timeout'), detail: ok ? L('The CDN reaches the origin at once.', 'CDN tới được origin ngay.') : L('The SYN of the CDN has to fight for the same full link as the flood.', 'SYN của CDN phải chen vào cùng đường truyền đã đầy với đợt lũ.') });
  t.hop('cdn', 'customers', { status: ok ? 'success' : 'error', title: ok ? same('200 OK') : same('504 Gateway Timeout'), detail: ok ? L('Checkout works while both floods go on.', 'Thanh toán chạy được trong khi cả hai đợt lũ vẫn tiếp diễn.') : L('Cached pages still load, everything else fails.', 'Trang có trong cache vẫn tải được, mọi thứ khác đều hỏng.') });
  return t.build({ ok, code: ok ? 'reachable' : 'origin-down', summary: ok ? L('The origin hears only from the CDN, and its link is quiet.', 'Origin chỉ còn nghe thấy CDN, và đường truyền của nó yên ắng.') : L('The CDN does its job, and the attacker goes around it.', 'CDN làm đúng việc của nó, còn kẻ tấn công đi vòng qua nó.') }, { offered: r.offered, addressKnown: r.addressKnown, share: Math.round(r.share * 100) });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'cdn-strict': L('The CDN shows every visitor a challenge now, and the origin is as unreachable as before. The flood that hurts does not pass through the CDN. Compare what the CDN sends with what the network card of the origin receives.', 'Giờ CDN bắt mọi khách truy cập vượt qua một bước thử thách, còn origin vẫn không tới được như trước. Đợt lũ gây hại không đi qua CDN. Hãy so lượng CDN gửi đi với lượng mà card mạng của origin nhận vào.'),
  'host-firewall': L('The rule is right and in the wrong place. The host now drops the flood after it has crossed the link, and the link was what ran out. The filter has to sit in front of the narrow part.', 'Rule đúng nhưng đặt sai chỗ. Máy chủ giờ bỏ đợt lũ sau khi nó đã đi hết đường truyền, mà đường truyền chính là thứ đã cạn. Bộ lọc phải đứng trước đoạn hẹp.'),
  'new-address': L('Quiet for eleven minutes. The DNS automation moved `direct.shop.example` to the new address with everything else, and the attacker looked it up again. A new address helps only once nothing publishes it, and even then it is a secret, not a lock.', 'Yên được mười một phút. Automation của DNS chuyển luôn `direct.shop.example` sang địa chỉ mới cùng mọi thứ khác, và kẻ tấn công chỉ việc tra lại. Địa chỉ mới chỉ có ích khi không còn gì công bố nó, và kể cả khi đó nó là một bí mật chứ không phải một ổ khoá.'),
  'bigger-link': L('Five gigabits against six. The attacker rents by the hour and can always add more; you would pay for the larger link all year.', 'Năm gigabit trước sáu gigabit. Kẻ tấn công thuê theo giờ và luôn thêm được; còn bạn trả tiền cho đường truyền lớn hơn suốt cả năm.'),
  'provider-firewall': L('Right. The filter works in the network of the provider, before the link, so the flood is dropped where there is room for it. Next steps: delete the record `direct.shop.example`, and require the client certificate of **your** CDN configuration, because other customers of the CDN share the same address ranges.', 'Đúng. Bộ lọc nằm trong mạng của nhà cung cấp, trước đường truyền, nên đợt lũ bị bỏ ở nơi còn đủ chỗ. Bước tiếp theo: xoá bản ghi `direct.shop.example`, và yêu cầu chứng chỉ client của **chính** cấu hình CDN của bạn, vì các khách hàng khác của CDN dùng chung dải địa chỉ đó.'),
};

const pad = (text: string, width: number) => text.padEnd(width);

export const originDown: ChallengeDefinition = {
  brief: L(
    'The shop is under attack. The CDN reports a flood of more than 300 Gbit/s and says it is fully mitigated. Yet for forty minutes customers have been getting 504 on checkout and on every page that is not cached. The CPU of the origin is idle and its processes are healthy. Its provider sells a 1 Gbit/s port (5 Gbit/s on request) and a free **network firewall** that filters inside the provider network. The address ranges of the CDN are published.',
    'Shop đang bị tấn công. CDN báo một đợt lũ hơn 300 Gbit/s và nói đã giảm thiểu hoàn toàn. Vậy mà suốt bốn mươi phút, khách hàng nhận 504 khi thanh toán và ở mọi trang không có trong cache. CPU của origin rảnh rỗi và các tiến trình vẫn khoẻ. Nhà cung cấp máy chủ bán cổng 1 Gbit/s (5 Gbit/s nếu yêu cầu) và có sẵn một **network firewall** miễn phí, lọc ngay bên trong mạng của họ. Dải địa chỉ của CDN được công bố công khai.',
  ),
  objective: L('Checkout answers while the attack continues, and it keeps answering when the attacker looks again.', 'Trang thanh toán trả lời được trong khi tấn công vẫn tiếp diễn, và vẫn trả lời khi kẻ tấn công dò lại.'),
  symptom: () => traceOf(BROKEN, 'security-origin-down-symptom'),
  diagnostics: [
    { id: 'cdn', label: L('Traffic as the CDN sees it', 'Lưu lượng theo góc nhìn của CDN'), command: 'cdn analytics --zone shop.example --last 5m', run: () => ['METRIC                     VALUE', `edge ingress               ${CDN_FLOOD_GBPS} Gbit/s`, `dropped at the edge        ${(CDN_FLOOD_GBPS - CUSTOMERS_GBPS).toFixed(1)} Gbit/s`, `forwarded to the origin    ${CUSTOMERS_GBPS} Gbit/s`, `origin connect timeouts    ${100 - Math.round(play(BROKEN).share * 100)}%`].join('\n') },
    { id: 'nic', label: L('Traffic as the origin sees it', 'Lưu lượng theo góc nhìn của origin'), command: 'sar -n DEV 1 1 | grep -E "IFACE|eth0"', run: () => {
      const gbps = Math.min(play(BROKEN).offered, BROKEN.linkGbps);
      const kb = (value: number) => ((value * 1e9) / 8 / 1024).toFixed(2);
      return [`${pad('12:40:01', 12)}${pad('IFACE', 8)}${pad('rxkB/s', 12)}${pad('txkB/s', 12)}%ifutil`, `${pad('12:40:02', 12)}${pad('eth0', 8)}${pad(kb(gbps), 12)}${pad(kb(0.004), 12)}${((gbps / BROKEN.linkGbps) * 100).toFixed(2)}`].join('\n');
    } },
    { id: 'sources', label: L('Who is talking to the origin', 'Ai đang nói chuyện với origin'), command: 'tcpdump -nni eth0 -c 20000 | scripts/top-sources.sh --by-prefix', run: () => {
      const total = play(BROKEN).offered;
      const share = (gbps: number) => `${((gbps / total) * 100).toFixed(1)}%`;
      return [`${pad('SOURCE', 26)}${pad('SHARE', 9)}DESTINATION`, `${pad(`${CDN_RANGE} (CDN)`, 26)}${pad(share(CUSTOMERS_GBPS), 9)}${BROKEN.address}:443`, `${pad('18244 other networks', 26)}${pad(share(DIRECT_FLOOD_GBPS), 9)}${BROKEN.address}:443`].join('\n');
    } },
    { id: 'dns', label: L('What the public DNS gives away', 'DNS công khai tiết lộ gì'), command: 'for n in shop www direct; do dig +noall +answer $n.shop.example A; done', run: () => ['shop.example.          300  IN  A  ', 'www.shop.example.      300  IN  A  '].map((line) => line + CDN_ADDRESS).concat(BROKEN.exposedNames.map((name) => `${pad(`${name}.`, 23)}300  IN  A  ${BROKEN.address}`)).join('\n') },
    { id: 'outside', label: L('Ask the origin from an ordinary connection', 'Hỏi thẳng origin từ một đường mạng bình thường'), command: `curl -m 20 -so /dev/null -w '%{http_code} %{remote_ip}\\n' --resolve shop.example:443:${BROKEN.address} https://shop.example/healthz`, run: () => (BROKEN.filter === 'none' ? `200 ${BROKEN.address}\n# ${Math.round(play(BROKEN).share * 20)} of 20 attempts succeeded, the rest timed out; no attempt was refused` : '000') },
  ],
  fixes: [
    { id: 'cdn-strict', label: L('Switch the CDN to its strictest mode, with a challenge for every visitor', 'Chuyển CDN sang chế độ gắt nhất, bắt mọi khách vượt thử thách') },
    { id: 'host-firewall', label: L('nftables on the origin: accept port 443 only from the CDN ranges', 'nftables trên origin: chỉ nhận cổng 443 từ dải địa chỉ của CDN') },
    { id: 'new-address', label: L('Give the origin a new address and let the DNS automation update all records', 'Cấp cho origin địa chỉ mới và để automation cập nhật mọi bản ghi DNS') },
    { id: 'bigger-link', label: L('Upgrade the port to 5 Gbit/s', 'Nâng cổng lên 5 Gbit/s') },
    { id: 'provider-firewall', label: L("Accept only the CDN ranges in the provider's network firewall", 'Chỉ nhận dải địa chỉ của CDN trong network firewall của nhà cung cấp') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-origin-down-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-origin-down-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('The CDN forwards 0.2 Gbit/s. How much does the network card of the origin receive?', 'CDN chuyển tiếp 0,2 Gbit/s. Card mạng của origin nhận bao nhiêu?'),
    L('Something reaches the origin without passing the CDN. Where could anybody look up its address?', 'Có thứ gì đó tới origin mà không qua CDN. Ai cũng có thể tra địa chỉ của nó ở đâu?'),
    L('The scarce thing is the link. A filter helps only if it stands before the scarce thing. Which of your options does?', 'Thứ khan hiếm là đường truyền. Bộ lọc chỉ có ích khi đứng trước thứ khan hiếm. Lựa chọn nào của bạn làm được điều đó?'),
  ],
  solution: L(
    'Two floods ran at once. The big one hit the CDN and was a distraction, wanted or not. The small one, 6 Gbit/s, went straight to the address of the origin, which `direct.shop.example`, a record made for debugging, had published for a year. Six gigabits do not fit through a 1 Gbit/s port, so whatever the host does with the packets comes too late. The network firewall of the provider drops them before the port. An allow-list of CDN ranges is the minimum: other customers of the same CDN can point their own configuration at your origin, so also authenticate the CDN with a client certificate or a secret, or use an outbound tunnel so that the origin has no open port at all. Assume that an origin address leaks (old DNS records, certificate logs, mail headers, error pages) and design so that knowing it is worth nothing.',
    'Hai đợt lũ chạy cùng lúc. Đợt lớn đánh vào CDN và thành ra đòn nghi binh, dù cố ý hay không. Đợt nhỏ, 6 Gbit/s, đi thẳng tới địa chỉ của origin, thứ mà `direct.shop.example`, một bản ghi tạo ra để gỡ lỗi, đã công bố suốt một năm. Sáu gigabit không chui lọt cổng 1 Gbit/s, nên máy chủ có làm gì với các packet cũng đã muộn. Network firewall của nhà cung cấp bỏ chúng trước khi tới cổng. Danh sách cho phép theo dải địa chỉ CDN là mức tối thiểu: khách hàng khác của cùng CDN có thể trỏ cấu hình của họ vào origin của bạn, nên hãy xác thực cả CDN bằng chứng chỉ client hoặc một secret, hoặc dùng tunnel hướng ra để origin không còn cổng mở nào. Hãy giả định địa chỉ origin sẽ lộ (bản ghi DNS cũ, nhật ký chứng chỉ, header email, trang lỗi) và thiết kế sao cho biết nó cũng vô ích.',
  ),
};
