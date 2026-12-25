import { L } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { say } from '../../sim';
import { forward, validate } from './bgp';
import { ASN, CAMPUS_NODE, candidatePanel, cut, decidedBy, HOST, internet, ISP, linksFor, measure, METRO_NODE, PARTNER_NODE, PREFIX, ROAS, SPLIT, type Report, type ShopPolicy } from './internet';

export const LIMITS = { outViaB: 10, inViaB: 20 } as const;

const clamp = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);

export function labPolicy(config: LabConfig): ShopPolicy {
  return {
    localPrefA: clamp(config.localPrefA, 0, 400, 100),
    localPrefB: clamp(config.localPrefB, 0, 400, 100),
    nextHopSelf: config.nextHopSelf === true,
    exportFilter: config.exportFilter === 'own' ? 'own' : 'none',
    prependB: clamp(config.prependB, 0, 5, 0),
    announce: config.announce === 'a-only' || config.announce === 'split' ? config.announce : 'both',
  };
}

export function edgeConfig(router: 'edge1' | 'edge2', policy: ShopPolicy): string[] {
  const first = router === 'edge1';
  const provider = first ? '2001:db8:1:1::1' : '2001:db8:2:1::1';
  const announced = [...(first || policy.announce !== 'a-only' ? [PREFIX.shop] : []), ...(first && policy.announce === 'split' ? SPLIT : [])];
  return [
    `router bgp ${ASN.shop}`,
    ` neighbor ${provider} remote-as ${first ? ASN.northline : ASN.meridian}`,
    ` neighbor 2001:db8:4000::${first ? 2 : 1} remote-as ${ASN.shop}`,
    ' address-family ipv6 unicast',
    ...announced.map((prefix) => `  network ${prefix}`),
    `  neighbor ${provider} activate`,
    `  neighbor ${provider} route-map FROM-ISP in`,
    `  neighbor ${provider} route-map TO-ISP out`,
    `  neighbor 2001:db8:4000::${first ? 2 : 1} activate`,
    ...(policy.nextHopSelf ? [`  neighbor 2001:db8:4000::${first ? 2 : 1} next-hop-self`] : []),
    '!',
    'route-map FROM-ISP permit 10',
    ` set local-preference ${first ? policy.localPrefA : policy.localPrefB}`,
    'route-map TO-ISP permit 10',
    ...(policy.exportFilter === 'own' ? [' match ipv6 address prefix-list OUR-PREFIXES'] : []),
    ...(!first && policy.prependB > 0 ? [` set as-path prepend ${new Array<number>(policy.prependB).fill(ASN.shop).join(' ')}`] : []),
  ];
}

const configPanel = (router: 'edge1' | 'edge2', policy: ShopPolicy): StatePanel => ({ id: `conf-${router}`, nodeId: router, title: { en: `${router}: running-config (excerpt)`, vi: `${router}: running-config (trích)` }, rows: edgeConfig(router, policy).map((line) => [line]) });

const portPanel = (report: Report): StatePanel => ({
  id: 'ports',
  title: L('Share of the shop’s traffic per provider', 'Tỷ lệ lưu lượng của cửa hàng theo nhà mạng'),
  columns: ['', 'Northline', 'Meridian', L('lost', 'mất')],
  rows: [
    [L('outbound', 'chiều ra'), `${100 - report.outViaB - report.outLost}%`, `${report.outViaB}%`, `${report.outLost}%`],
    [L('inbound', 'chiều vào'), `${100 - report.inViaB - report.inLost}%`, `${report.inViaB}%`, `${report.inLost}%`],
  ],
});

export function dualHomedTrace(policy: ShopPolicy): Trace {
  const world = internet(policy);
  const normal = measure(world);
  const failed = measure(cut(world, 'northline', 'edge1'));
  const nodes = [...ISP, METRO_NODE, CAMPUS_NODE, PARTNER_NODE];
  const t = traceBuilder({ id: 'routing-dual-homed-lab', title: L('Dual-homed shop', 'Cửa hàng nối hai nhà mạng'), nodes, links: linksFor(world, nodes), lanes: nodes.map((node) => node.id) });

  t.phase(L('Routing policy', 'Chính sách định tuyến'));
  t.local('edge1', { title: L('edge1 is configured', 'Cấu hình edge1'), detail: say('It chooses its route to the card partner by: {r}.', 'Nó chọn route tới đối tác thẻ theo: {r}.', { r: decidedBy(world, normal.rib, 'edge1', PREFIX.partner) }), state: [configPanel('edge1', policy), candidatePanel(normal.rib, 'edge1', PREFIX.partner)] });
  t.local('edge2', { title: L('edge2 is configured', 'Cấu hình edge2'), detail: say('It chooses its route to the card partner by: {r}. A route marked `-` cannot be used, because its next hop is a router on Northline’s link that edge2 has no route to.', 'Nó chọn route tới đối tác thẻ theo: {r}. Route đánh dấu `-` không dùng được, vì next hop của nó là router trên liên kết của Northline mà edge2 không có route tới.', { r: decidedBy(world, normal.rib, 'edge2', PREFIX.partner) }), state: [configPanel('edge2', policy), candidatePanel(normal.rib, 'edge2', PREFIX.partner)] });

  t.phase(L('Outbound', 'Chiều ra'));
  const out = forward(world, normal.rib, 'edge2', HOST.partner);
  out.hops.slice(1).forEach((hop, index) => {
    t.hop(out.hops[index] ?? 'edge2', hop, { title: L('A server behind edge2 calls the partner', 'Máy chủ sau edge2 gọi đối tác'), detail: say('Chosen by {p}.', 'Được chọn nhờ {p}.', { p: out.matched ?? '-' }), duration: 10 });
  });

  t.phase(L('Inbound', 'Chiều vào'));
  const back = forward(world, normal.rib, 'partner', HOST.shop);
  t.local('backbone', { title: L('Backbone picks a way to us', 'Backbone chọn đường tới ta'), detail: say('Decided by: {r}. Our local preference is not in this table: it never leaves our AS.', 'Yếu tố quyết định: {r}. Local preference của ta không có trong bảng này: nó không bao giờ ra khỏi AS của ta.', { r: decidedBy(world, normal.rib, 'backbone', PREFIX.shop) }), state: [candidatePanel(normal.rib, 'backbone', PREFIX.shop)] });
  back.hops.slice(1).forEach((hop, index) => {
    t.hop(back.hops[index] ?? 'partner', hop, { title: L('The partner calls the shop', 'Đối tác gọi cửa hàng'), detail: L('Every AS on the way made its own choice.', 'Mỗi AS trên đường tự đưa ra lựa chọn của mình.'), duration: 10 });
  });
  const cheap = normal.outViaB <= LIMITS.outViaB && normal.inViaB <= LIMITS.inViaB && normal.outLost + normal.inLost === 0;
  t.local('edge2', { title: L('The metered port', 'Cổng tính theo lưu lượng'), detail: say('{o}% of outbound and {i}% of inbound traffic uses Meridian.', '{o}% lưu lượng ra và {i}% lưu lượng vào đi qua Meridian.', { o: normal.outViaB, i: normal.inViaB }), status: cheap ? 'success' : 'error', state: [portPanel(normal)] });

  t.phase(L('What we told the world', 'Ta đã nói gì với thế giới'));
  const invalid = [PREFIX.shop, ...(policy.announce === 'split' ? SPLIT : [])].filter((prefix) => validate(ROAS, prefix, ASN.shop) === 'invalid');
  const leaking = normal.transit.length > 0;
  t.local('meridian', {
    title: leaking ? L('We have become a transit network', 'Ta đã trở thành mạng trung chuyển') : L('Only our own prefix', 'Chỉ prefix của ta'),
    detail: leaking
      ? say('edge2 passes on what it learned from Northline. Meridian prefers routes from customers, who pay it, so traffic between strangers now crosses our links: {t}.', 'edge2 chuyển tiếp những gì nó học từ Northline. Meridian ưu tiên route từ khách hàng, vốn trả tiền cho nó, nên lưu lượng giữa những mạng xa lạ giờ đi qua liên kết của ta: {t}.', { t: normal.transit.join(', ') })
      : L('No traffic between other networks crosses our routers.', 'Không có lưu lượng nào giữa các mạng khác đi qua router của ta.'),
    status: leaking ? 'error' : 'success',
  });
  if (invalid.length > 0) t.local('northline', { title: L('Rejected as RPKI Invalid', 'Bị từ chối vì RPKI Invalid'), detail: say('{p}: our ROA allows a maximum length of 36, and Northline drops Invalid routes. The more specific announcements never leave its border.', '{p}: ROA của ta cho phép độ dài tối đa 36, và Northline bỏ route Invalid. Các quảng bá cụ thể hơn không bao giờ qua được biên của nó.', { p: invalid.join(', ') }), status: 'error' });

  t.phase(L('Northline fails', 'Northline gặp sự cố'));
  const survives = failed.outLost === 0 && failed.inLost === 0;
  t.local('edge1', { title: L('The session to Northline goes down', 'Phiên tới Northline mất'), detail: say('Lost: {o}% of outbound and {i}% of inbound traffic. The rest moves to Meridian.', 'Mất: {o}% lưu lượng ra và {i}% lưu lượng vào. Phần còn lại chuyển sang Meridian.', { o: failed.outLost, i: failed.inLost }), status: survives ? 'success' : 'error', state: [{ ...portPanel(failed), id: 'ports-failed' }, candidatePanel(failed.rib, 'edge1', PREFIX.partner)] });

  const ok = cheap && !leaking && invalid.length === 0 && survives;
  return t.build(
    {
      ok,
      code: ok ? 'policy-holds' : leaking ? 'route-leak' : !survives ? 'no-failover' : invalid.length > 0 ? 'invalid-announcement' : 'wrong-exit',
      summary: say('Meridian carries {o}% out and {i}% in; {t} transit flows; {l}% is lost when Northline fails.', 'Meridian mang {o}% chiều ra và {i}% chiều vào; {t} luồng trung chuyển; mất {l}% khi Northline gặp sự cố.', { o: normal.outViaB, i: normal.inViaB, t: normal.transit.length, l: Math.max(failed.outLost, failed.inLost) }),
    },
    { outViaB: normal.outViaB, inViaB: normal.inViaB, lost: normal.outLost + normal.inLost, transit: normal.transit.length, invalid: invalid.length, failOutLost: failed.outLost, failInLost: failed.inLost },
  );
}

export const dualHomedLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Use Northline for normal traffic, both ways, keep Meridian as a backup that really works, and carry nobody else’s traffic.',
    'Dùng Northline cho lưu lượng bình thường ở cả hai chiều, giữ Meridian làm dự phòng thực sự hoạt động, và không chở lưu lượng của người khác.',
  ),
  brief: L(
    'The shop (AS 64500) announces `2001:db8:4000::/36`. edge1 connects to Northline (AS 64501, flat rate), edge2 to Meridian (AS 64502, billed by volume). Half of the servers sit behind each router, and the two routers speak iBGP. The shop trades 30% of its traffic with Metro Mobile (a Northline customer), 10% with Campus Net (a Meridian customer) and 60% with a card partner behind Backbone. The shop’s ROA is `2001:db8:4000::/36, maxLength 36, AS64500`. Northline and Backbone drop RPKI Invalid routes. The model applies every rule of best-path selection that matters here and leaves out MED, communities and timers.',
    'Cửa hàng (AS 64500) quảng bá `2001:db8:4000::/36`. edge1 nối tới Northline (AS 64501, giá cố định), edge2 nối tới Meridian (AS 64502, tính tiền theo lưu lượng). Mỗi router đứng trước một nửa số máy chủ, và hai router nói chuyện iBGP với nhau. Cửa hàng trao đổi 30% lưu lượng với Metro Mobile (khách của Northline), 10% với Campus Net (khách của Meridian) và 60% với một đối tác thẻ sau Backbone. ROA của cửa hàng là `2001:db8:4000::/36, maxLength 36, AS64500`. Northline và Backbone bỏ các route RPKI Invalid. Mô hình áp dụng mọi quy tắc chọn đường quan trọng ở đây và bỏ qua MED, community và bộ hẹn giờ.',
  ),
  params: [
    { id: 'localPrefA', kind: 'number', label: L('Local preference for routes from Northline', 'Local preference cho route từ Northline'), help: L('Set on import at edge1.', 'Đặt khi nhận route tại edge1.'), min: 0, max: 400, step: 10, default: 100 },
    { id: 'localPrefB', kind: 'number', label: L('Local preference for routes from Meridian', 'Local preference cho route từ Meridian'), help: L('Set on import at edge2.', 'Đặt khi nhận route tại edge2.'), min: 0, max: 400, step: 10, default: 100 },
    { id: 'nextHopSelf', kind: 'toggle', label: L('`next-hop-self` on the iBGP session', '`next-hop-self` trên phiên iBGP'), help: L('Without it, iBGP passes on the provider’s own address as the next hop.', 'Nếu không có, iBGP chuyển nguyên địa chỉ của nhà mạng làm next hop.'), default: false },
    {
      id: 'exportFilter',
      kind: 'select',
      label: L('Outbound filter to the providers', 'Bộ lọc chiều ra tới các nhà mạng'),
      options: [
        { value: 'none', label: L('Announce every best route', 'Quảng bá mọi route tốt nhất') },
        { value: 'own', label: L('Only our own prefixes', 'Chỉ prefix của ta') },
      ],
      default: 'none',
    },
    {
      id: 'announce',
      kind: 'select',
      label: L('What we announce, and where', 'Ta quảng bá gì, và ở đâu'),
      options: [
        { value: 'both', label: L('The /36 to both providers', '/36 tới cả hai nhà mạng') },
        { value: 'a-only', label: L('The /36 to Northline only', '/36 chỉ tới Northline') },
        { value: 'split', label: L('The /36 to both, plus two /37 to Northline', '/36 tới cả hai, thêm hai /37 tới Northline') },
      ],
      default: 'both',
    },
    { id: 'prependB', kind: 'number', label: L('Extra copies of our AS number towards Meridian', 'Số lần lặp thêm AS của ta về phía Meridian'), help: L('AS path prepending.', 'AS path prepending.'), min: 0, max: 5, step: 1, default: 0 },
  ],
  simulate: (config) => dualHomedTrace(labPolicy(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const value = (name: string) => Number(facts[name]);
    return [
      { id: 'outbound', label: say('At most {n}% of outbound traffic uses Meridian', 'Tối đa {n}% lưu lượng ra đi qua Meridian', { n: LIMITS.outViaB }), passed: value('outViaB') <= LIMITS.outViaB && value('lost') === 0, detail: say('{n}% leaves through Meridian. Both routers must see Northline’s route, be able to reach its next hop, and prefer it.', '{n}% rời đi qua Meridian. Cả hai router phải thấy route của Northline, tới được next hop của nó, và ưu tiên nó.', { n: value('outViaB') }) },
      { id: 'inbound', label: say('At most {n}% of inbound traffic uses Meridian', 'Tối đa {n}% lưu lượng vào đi qua Meridian', { n: LIMITS.inViaB }), passed: value('inViaB') <= LIMITS.inViaB && value('lost') === 0, detail: say('{n}% arrives through Meridian. Other networks decide this from what we announce. Meridian’s own customers will keep using Meridian whatever we do.', '{n}% đi vào qua Meridian. Các mạng khác quyết định việc này dựa trên những gì ta quảng bá. Khách hàng của chính Meridian vẫn sẽ dùng Meridian dù ta làm gì.', { n: value('inViaB') }) },
      { id: 'no-transit', label: L('No traffic between other networks crosses the shop', 'Không lưu lượng nào giữa các mạng khác đi qua cửa hàng'), passed: value('transit') === 0, detail: say('{n} flows between other networks cross our routers.', '{n} luồng giữa các mạng khác đi qua router của ta.', { n: value('transit') }) },
      { id: 'valid', label: L('Every announcement is RPKI Valid', 'Mọi quảng bá đều RPKI Valid'), passed: value('invalid') === 0, detail: say('{n} of our announcements exceed the maximum length in our ROA.', '{n} quảng bá của ta vượt độ dài tối đa trong ROA.', { n: value('invalid') }) },
      { id: 'failover', label: L('Nothing is lost when Northline fails', 'Không mất gì khi Northline gặp sự cố'), passed: value('failOutLost') === 0 && value('failInLost') === 0, detail: say('Without Northline, {o}% of outbound and {i}% of inbound traffic is lost.', 'Khi không có Northline, mất {o}% lưu lượng ra và {i}% lưu lượng vào.', { o: value('failOutLost'), i: value('failInLost') }) },
    ];
  },
};
