import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { ADDRESS, ALGORITHM, dsRecord, EDE, flagsOf, judge, keySet, NEW_KEYS, OLD_KEYS, REASON_TEXT, ZONE, type Key } from './dnssec';

/**
 * Three days after a move the registry still publishes the DS record of the old
 * provider's key. The new provider signs correctly with its own keys, so only
 * resolvers that validate refuse the answer. All caches have long expired.
 */

export interface World {
  /** Keys the registry vouches for. */
  ds: Key[];
  /** Whether the new provider signs the zone. */
  signed: boolean;
  /** A DS record inside the zone itself, where nobody looks for it. */
  dsInZone: boolean;
  ttl: number;
  flushed: boolean;
}

export const BROKEN: World = { ds: [OLD_KEYS.ksk], signed: true, dsInZone: false, ttl: 300, flushed: false };

export type FixId = 'flush' | 'unsign' | 'ds-in-zone' | 'replace-ds' | 'lower-ttl';

export function worldFor(fix?: string): World {
  switch (fix) {
    case 'flush':
      return { ...BROKEN, flushed: true };
    case 'unsign':
      return { ...BROKEN, signed: false };
    case 'ds-in-zone':
      return { ...BROKEN, dsInZone: true };
    case 'replace-ds':
      return { ...BROKEN, ds: [NEW_KEYS.ksk] };
    case 'lower-ttl':
      return { ...BROKEN, ttl: 60 };
    default:
      return BROKEN;
  }
}

const published = (world: World) => (world.signed ? keySet(NEW_KEYS.ksk, NEW_KEYS.zsk) : { keys: [], signedBy: [] });
export const verdictOf = (world: World) => judge(world.ds.map((key) => key.tag), published(world), { signer: world.signed ? NEW_KEYS.zsk.tag : null });

// --- Trace -----------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'mobile', kind: 'client', label: L('Customer A', 'Khách A'), caption: L('mobile network', 'mạng di động'), position: { x: 0, y: 40 } },
  { id: 'home', kind: 'client', label: L('Customer B', 'Khách B'), caption: L('public resolver', 'resolver công cộng'), position: { x: 0, y: 280 } },
  { id: 'plain', kind: 'dns', label: L('Resolver of the carrier', 'Resolver của nhà mạng'), caption: ADDRESS.plain, position: { x: 260, y: 40 } },
  { id: 'validating', kind: 'dns', label: L('Public resolver', 'Resolver công cộng'), caption: ADDRESS.validating, position: { x: 260, y: 280 } },
  { id: 'registry', kind: 'dns', label: L('.example registry', 'Registry .example'), caption: ADDRESS.registry, position: { x: 560, y: 40 } },
  { id: 'provider', kind: 'dns', label: L('ns1.new-dns.example', 'ns1.new-dns.example'), caption: ADDRESS.newNs, position: { x: 560, y: 280 } },
];
const LINKS: TraceLink[] = [
  { id: 'mobile-plain', a: 'mobile', b: 'plain' },
  { id: 'home-validating', a: 'home', b: 'validating' },
  { id: 'plain-provider', a: 'plain', b: 'provider' },
  { id: 'validating-registry', a: 'validating', b: 'registry' },
  { id: 'validating-provider', a: 'validating', b: 'provider' },
];

function lookupTrace(world: World, id: string): Trace {
  const verdict = verdictOf(world);
  const ok = verdict.status !== 'bogus';
  const t = traceBuilder({ id, title: L('Two customers look up the same name', 'Hai khách hàng tra cùng một tên'), nodes: NODES, links: LINKS, lanes: ['mobile', 'home', 'plain', 'validating', 'registry', 'provider'] });
  t.phase(L('Customer A', 'Khách A'));
  t.hop('mobile', 'plain', { title: L('shop.example A?', 'shop.example A?'), detail: L('Customer A uses the resolver of the mobile carrier.', 'Khách A dùng resolver của nhà mạng di động.') });
  t.hop('plain', 'provider', { title: L('shop.example A?', 'shop.example A?'), detail: L('The delegation leads to the new provider.', 'Uỷ quyền dẫn tới nhà cung cấp mới.') });
  t.hop('provider', 'plain', { title: say('A {ip}, TTL {ttl}', 'A {ip}, TTL {ttl}', { ip: ADDRESS.web, ttl: world.ttl }), detail: L('The right address.', 'Địa chỉ đúng.') });
  t.hop('plain', 'mobile', { title: L('The shop opens', 'Cửa hàng mở được'), detail: L('Customer A sees nothing wrong.', 'Khách A không thấy gì bất thường.'), status: 'success' });
  t.phase(L('Customer B', 'Khách B'));
  t.hop('home', 'validating', { title: L('shop.example A?', 'shop.example A?'), detail: L('Customer B uses a public resolver.', 'Khách B dùng một resolver công cộng.') });
  t.hop('validating', 'registry', { title: L('Delegation?', 'Uỷ quyền?'), detail: world.flushed ? L('With an empty cache the resolver asks again, from the top.', 'Với cache trống, resolver hỏi lại từ đầu.') : L('The resolver asks who is responsible for shop.example.', 'Resolver hỏi ai chịu trách nhiệm cho shop.example.') });
  t.hop('registry', 'validating', { title: L('Referral', 'Referral'), detail: L('Name servers, and what the registry knows about the keys of the zone.', 'Các name server, và những gì registry biết về khoá của zone.'), state: [{ id: 'referral', nodeId: 'registry', title: L('Referral for shop.example', 'Referral cho shop.example'), rows: [{ label: 'NS', value: 'ns1.new-dns.example' }, { label: 'DS', value: world.ds.map((key) => key.tag).join(', ') }] }] });
  t.hop('validating', 'provider', { title: L('A and DNSKEY', 'A và DNSKEY'), detail: L('The resolver asks the same server as the carrier did.', 'Resolver hỏi đúng máy chủ mà nhà mạng đã hỏi.') });
  t.hop('provider', 'validating', { title: say('A {ip}, and {n} keys', 'A {ip}, và {n} khoá', { ip: ADDRESS.web, n: published(world).keys.length }), detail: L('The same right address as before.', 'Vẫn là địa chỉ đúng như trước.') });
  t.hop('validating', 'home', ok ? { title: L('The shop opens', 'Cửa hàng mở được'), detail: L('Both customers get the same answer.', 'Hai khách nhận cùng một câu trả lời.'), status: 'success' } : { title: L('SERVFAIL', 'SERVFAIL'), detail: L('The resolver had the right address in its hand and did not pass it on.', 'Resolver đã cầm địa chỉ đúng trong tay mà không chuyển tiếp.'), status: 'error' });
  return t.build({ ok, code: ok ? 'resolved' : 'servfail', summary: ok ? say('Both resolvers return {ip}. For the public resolver: {why}.', 'Cả hai resolver trả về {ip}. Với resolver công cộng: {why}.', { ip: ADDRESS.web, why: REASON_TEXT[verdict.reason] }) : L('Customer A gets the address, customer B gets SERVFAIL.', 'Khách A nhận được địa chỉ, khách B nhận SERVFAIL.') }, { status: verdict.status, reason: verdict.reason });
}

// --- Diagnostics -------------------------------------------------------------------------------------

function reply(server: string, options: { cd?: boolean; id: number }): string {
  const verdict = verdictOf(BROKEN);
  const checks = server === ADDRESS.validating && !options.cd;
  const failed = checks && verdict.status === 'bogus';
  const ede = EDE[verdict.reason];
  return [
    `$ dig @${server} ${ZONE}${options.cd ? ' +cd' : ''}`,
    `;; ->>HEADER<<- opcode: QUERY, status: ${failed ? 'SERVFAIL' : 'NOERROR'}, id: ${options.id}`,
    `;; flags: qr rd ra${options.cd ? ' cd' : ''}${checks && verdict.status === 'secure' ? ' ad' : ''}; QUERY: 1, ANSWER: ${failed ? 0 : 1}, AUTHORITY: 0, ADDITIONAL: 1`,
    ...(failed && ede ? ['', ';; OPT PSEUDOSECTION:', '; EDNS: version: 0, flags:; udp: 1232', `; EDE: ${ede}`] : []),
    ...(failed ? [] : ['', ';; ANSWER SECTION:', `${ZONE}.\t\t${BROKEN.ttl}\tIN\tA\t${ADDRESS.web}`]),
  ].join('\n');
}

const twoResolvers = () => `${reply(ADDRESS.plain, { id: 20417 })}\n\n${reply(ADDRESS.validating, { id: 51163 })}`;

function delegation(): string {
  return [`$ dig @${ADDRESS.registry} ${ZONE} NS +norec +noall +authority`, `${ZONE}.\t\t172800\tIN\tNS\tns1.new-dns.example.`, `${ZONE}.\t\t172800\tIN\tNS\tns2.new-dns.example.`].join('\n');
}

function parentDs(): string {
  return [`$ dig @${ADDRESS.registry} ${ZONE} DS +norec +noall +answer`, ...BROKEN.ds.map((key) => dsRecord(key))].join('\n');
}

function zoneKeys(): string {
  return [
    `$ dig @${ADDRESS.newNs} ${ZONE} DNSKEY +norec +noall +answer +multiline`,
    ...published(BROKEN).keys.map((key) => [`${ZONE}.\t\t3600 IN DNSKEY ${flagsOf(key.role)} 3 ${ALGORITHM} (`, `\t\t\t\t${key.publicKey.slice(0, 44)}`, `\t\t\t\t${key.publicKey.slice(44)}`, `\t\t\t\t) ; ${key.role}; alg = ECDSAP256SHA256 ; key id = ${key.tag}`].join('\n')),
  ].join('\n');
}

function serials(): string {
  return [
    `$ for ns in ns1 ns2; do dig @$ns.new-dns.example ${ZONE} SOA +norec +short; done`,
    ...['ns1', 'ns2'].map(() => `ns1.new-dns.example. hostmaster.${ZONE}. 2026122201 7200 3600 1209600 300`),
    '',
    `$ dig @${ADDRESS.newNs} ${ZONE} A +norec +dnssec +noall +answer`,
    `${ZONE}.\t\t${BROKEN.ttl}\tIN\tA\t${ADDRESS.web}`,
    `${ZONE}.\t\t${BROKEN.ttl}\tIN\tRRSIG\tA ${ALGORITHM} 2 ${BROKEN.ttl} 20270104000000 20261221000000 ${NEW_KEYS.zsk.tag} ${ZONE}. ${NEW_KEYS.zsk.publicKey.slice(0, 40)}…`,
  ].join('\n');
}

// --- The challenge -------------------------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  flush: L('The resolver starts again with an empty cache, asks the registry and the provider, receives the same records and reaches the same verdict. Nothing stale was involved: the move was three days ago and every TTL here is two days or less.', 'Resolver bắt đầu lại với cache trống, hỏi registry và nhà cung cấp, nhận đúng những bản ghi cũ và đi tới cùng kết luận. Không có gì cũ trong cache cả: việc chuyển đã ba ngày và mọi TTL ở đây chỉ tới hai ngày.'),
  unsign: L('Worse, if anything. The DS record at the registry still promises that the zone is signed, and an answer without signatures under such a promise is exactly what an attacker would send. "Disable DNSSEC" at the provider is the last step of going unsigned, never the first: the DS has to disappear before.', 'Không khá hơn, nếu không muốn nói là tệ hơn. Bản ghi DS ở registry vẫn hứa rằng zone có ký, và một câu trả lời không chữ ký dưới lời hứa đó chính là thứ kẻ tấn công sẽ gửi. "Tắt DNSSEC" ở nhà cung cấp là bước cuối khi muốn bỏ ký, không bao giờ là bước đầu: DS phải biến mất trước.'),
  'ds-in-zone': L('The record is right and the place is wrong. A DS record about `shop.example` belongs to the parent zone; a zone that vouches for its own key proves nothing. Resolvers ask the servers of `.example` for it and never see your copy.', 'Bản ghi đúng nhưng đặt sai chỗ. Bản ghi DS nói về `shop.example` thuộc về zone cha; một zone tự bảo đảm cho khoá của mình thì không chứng minh được gì. Resolver hỏi các máy chủ của `.example` và không bao giờ thấy bản của bạn.'),
  'replace-ds': L('The registry now vouches for the key that the new provider really uses, and the chain is complete. Resolvers that cached the old DS record need up to its TTL, 24 hours, before they notice; an operator of a public resolver can shorten that with a flush; some offer a web form for it.', 'Registry giờ bảo đảm cho đúng khoá mà nhà cung cấp mới đang dùng, và chuỗi đã liền. Resolver nào đã cache DS cũ thì cần tối đa bằng TTL của nó, 24 giờ, mới nhận ra; với resolver công cộng có thể rút ngắn bằng cách xoá cache; một số nơi có sẵn trang web cho việc này.'),
  'lower-ttl': L('The address was never the problem: it is correct and fresh. It is rejected because of the key that signed it, and a shorter TTL only makes resolvers fetch and reject it more often.', 'Địa chỉ chưa bao giờ là vấn đề: nó đúng và còn mới. Nó bị từ chối vì khoá đã ký nó, và TTL ngắn hơn chỉ khiến resolver lấy về rồi từ chối nó thường xuyên hơn.'),
};

const attemptTrace = (fix?: string) => lookupTrace(worldFor(fix), fix ? `half-broken-${fix}` : 'half-broken-symptom');

export const halfBrokenDomain: ChallengeDefinition = {
  brief: L(
    'Three days ago the team moved the zone `shop.example` to a new DNS provider: records copied, name servers changed at the registrar, the old account closed after two days. The colleague who did it says that everything opens fine on her phone. Support disagrees: about four customers in ten write that the site cannot be found, and it is always the same people. The web server is healthy, and the new provider’s dashboard is green, including the line "DNSSEC: active".',
    'Ba ngày trước nhóm đã chuyển zone `shop.example` sang một nhà cung cấp DNS mới: chép bản ghi, đổi name server ở registrar, đóng tài khoản cũ sau hai ngày. Đồng nghiệp làm việc này nói trên điện thoại của cô mọi thứ mở bình thường. Bộ phận hỗ trợ không đồng ý: cứ mười khách thì khoảng bốn người báo không tìm thấy trang, và luôn là những người đó. Máy chủ web khoẻ mạnh, trang quản trị của nhà cung cấp mới báo xanh hết, kể cả dòng "DNSSEC: active".',
  ),
  objective: L('Both customers get the address 198.51.100.80, whichever resolver they use, and the zone stays protected.', 'Cả hai khách đều nhận được địa chỉ 198.51.100.80, bất kể dùng resolver nào, và zone vẫn được bảo vệ.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'two-resolvers', label: L('The same question to two resolvers', 'Cùng một câu hỏi cho hai resolver'), command: `dig @${ADDRESS.plain} ${ZONE}; dig @${ADDRESS.validating} ${ZONE}`, run: twoResolvers },
    { id: 'cd', label: L('Ask the failing resolver not to validate', 'Yêu cầu resolver đang lỗi đừng xác thực'), command: `dig @${ADDRESS.validating} ${ZONE} +cd`, run: () => reply(ADDRESS.validating, { cd: true, id: 8842 }) },
    { id: 'delegation', label: L('Name servers at the registry', 'Name server ở registry'), command: `dig @${ADDRESS.registry} ${ZONE} NS +norec`, run: delegation },
    { id: 'zone', label: L('Serial, address and signature at the new provider', 'Serial, địa chỉ và chữ ký ở nhà cung cấp mới'), command: `dig @${ADDRESS.newNs} ${ZONE} A +dnssec`, run: serials },
    { id: 'dnskey', label: L('Keys at the new provider', 'Khoá ở nhà cung cấp mới'), command: `dig @${ADDRESS.newNs} ${ZONE} DNSKEY +multiline`, run: zoneKeys },
    { id: 'ds', label: L('DS record at the registry', 'Bản ghi DS ở registry'), command: `dig @${ADDRESS.registry} ${ZONE} DS`, run: parentDs },
  ],
  fixes: [
    { id: 'flush', label: L('Have the caches of the public resolver flushed', 'Nhờ xoá cache của resolver công cộng') },
    { id: 'unsign', label: L('Switch DNSSEC off in the new provider’s dashboard', 'Tắt DNSSEC trong trang quản trị của nhà cung cấp mới') },
    { id: 'ds-in-zone', label: L('Add the DS record of the new key to the zone at the new provider', 'Thêm bản ghi DS của khoá mới vào zone ở nhà cung cấp mới') },
    { id: 'replace-ds', label: L('Replace the DS record at the registrar with the one of the new provider’s KSK', 'Thay bản ghi DS ở registrar bằng DS của KSK bên nhà cung cấp mới') },
    { id: 'lower-ttl', label: L('Lower the TTL of the A record to 60 s and wait', 'Hạ TTL của bản ghi A xuống 60 s rồi chờ') },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('One resolver answers, the other says SERVFAIL, for the same name at the same time. What does the second one do that the first does not? The flag `+cd` answers that.', 'Một resolver trả lời, resolver kia báo SERVFAIL, cùng một tên và cùng thời điểm. Cái thứ hai làm điều gì mà cái thứ nhất không làm? Cờ `+cd` cho bạn câu trả lời.'),
    L('With checking disabled the address appears, so the data is reachable and the validation fails. Follow the chain across the boundary between the registry and the zone.', 'Khi tắt kiểm tra thì địa chỉ hiện ra, vậy dữ liệu lấy được và bước xác thực mới là chỗ hỏng. Hãy lần theo chuỗi qua ranh giới giữa registry và zone.'),
    L('The first number in a DS record is a key tag. Look for the same number among the keys that the new provider publishes.', 'Con số đầu tiên trong bản ghi DS là key tag. Hãy tìm đúng số đó trong các khoá mà nhà cung cấp mới công bố.'),
  ],
  solution: say(
    'The registry publishes a DS record for key {old}, which belonged to the old provider. The new provider signs with its own keys and publishes the KSK {new}. A resolver that validates finds a promise ("this zone is signed with {old}") that nothing in the zone fulfils, has to assume a forgery, and returns SERVFAIL. A resolver that does not validate never looks at the DS record, which is why the phone works. The green line in the dashboard only says that the zone is being signed; the DS record is out of the provider’s reach. The lasting repair is the DS record of the new KSK at the registrar. If you cannot get that record quickly, removing the DS altogether is the emergency brake: the zone resolves again for everybody, unsigned, once the cached DS expires. For the next move: either go unsigned first (remove the DS, wait for its TTL, move the name servers, wait, add the new DS), or run both keys in parallel.',
    'Registry công bố một bản ghi DS cho khoá {old}, vốn thuộc nhà cung cấp cũ. Nhà cung cấp mới ký bằng khoá của họ và công bố KSK {new}. Resolver có xác thực thấy một lời hứa ("zone này được ký bằng {old}") mà trong zone không có gì đáp ứng, buộc phải coi là giả mạo, và trả về SERVFAIL. Resolver không xác thực thì không bao giờ nhìn tới bản ghi DS, vì thế điện thoại vẫn chạy. Dòng màu xanh trong trang quản trị chỉ nói rằng zone đang được ký; bản ghi DS nằm ngoài tầm tay của nhà cung cấp. Cách sửa lâu dài là đặt DS của KSK mới ở registrar. Nếu không lấy được ngay bản ghi đó, gỡ hẳn DS là phanh khẩn cấp: zone lại phân giải được cho mọi người, ở dạng không ký, khi DS trong cache hết hạn. Lần chuyển sau: hoặc bỏ ký trước (gỡ DS, chờ hết TTL của nó, chuyển name server, chờ, thêm DS mới), hoặc chạy song song cả hai khoá.',
    { old: OLD_KEYS.ksk.tag, new: NEW_KEYS.ksk.tag },
  ),
};
