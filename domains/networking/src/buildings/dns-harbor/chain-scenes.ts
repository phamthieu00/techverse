import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { join, say } from '../../sim';
import { ADDRESS, covering, judge, keySet, keysPanel, nsecChain, NEW_KEYS, REASON_TEXT, ROOT_KEYS, TLD_KEYS, ZONE, type Nsec } from './dnssec';

const WWW = `www.${ZONE}`;

const NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Laptop', 'Laptop'), caption: L('stub resolver', 'stub resolver'), position: { x: 0, y: 160 } },
  { id: 'resolver', kind: 'dns', label: L('Validating resolver', 'Resolver có xác thực'), caption: ADDRESS.validating, position: { x: 260, y: 160 } },
  { id: 'root', kind: 'dns', label: L('Root', 'Root'), caption: ADDRESS.root, position: { x: 560, y: 0 } },
  { id: 'registry', kind: 'dns', label: L('.example registry', 'Registry .example'), caption: ADDRESS.registry, position: { x: 560, y: 160 } },
  { id: 'provider', kind: 'dns', label: L('ns1 of shop.example', 'ns1 của shop.example'), caption: ADDRESS.newNs, position: { x: 560, y: 320 } },
];
const LINKS: TraceLink[] = [
  { id: 'laptop-resolver', a: 'laptop', b: 'resolver' },
  { id: 'resolver-root', a: 'resolver', b: 'root' },
  { id: 'resolver-registry', a: 'resolver', b: 'registry' },
  { id: 'resolver-provider', a: 'resolver', b: 'provider' },
];

function dns(id: string, summary: string, fields: [string, string, LocalizedText?][]): Packet {
  return { id, summary, tone: 'dns', layers: [{ name: 'DNS', summary, fields: fields.map(([name, value, note]) => ({ name, value, ...(note ? { note } : {}) })) }] };
}

type Mark = 'ok' | 'fail' | 'open';
const MARK: Record<Mark, LocalizedText> = { ok: L('checked', 'đã kiểm tra'), fail: L('failed', 'không đạt'), open: L('not yet', 'chưa') };

/** The chain as the resolver has proved it so far. */
function chainPanel(marks: [Mark, Mark, Mark, Mark]): StatePanel {
  const rows: [string, string][] = [
    [`. KSK ${ROOT_KEYS.ksk.tag}`, 'trust anchor'],
    [`example KSK ${TLD_KEYS.ksk.tag}`, 'DS @ root'],
    [`${ZONE} KSK ${NEW_KEYS.ksk.tag}`, 'DS @ .example'],
    [`${WWW} A`, `RRSIG, ZSK ${NEW_KEYS.zsk.tag}`],
  ];
  return {
    id: 'chain',
    nodeId: 'resolver',
    title: L('Chain of trust', 'Chuỗi tin cậy'),
    columns: [L('what', 'cái gì'), L('vouched for by', 'ai bảo đảm'), L('state', 'trạng thái')],
    rows: rows.map(([what, by], index) => [what, by, MARK[marks[index] ?? 'open']]),
  };
}

const zoneKeys = keySet(NEW_KEYS.ksk, NEW_KEYS.zsk);

export function secureScenario(): Trace {
  const t = traceBuilder({ id: 'dnssec-secure', title: L('Checking www.shop.example from the root down', 'Kiểm tra www.shop.example từ root trở xuống'), nodes: NODES, links: LINKS, lanes: ['laptop', 'resolver', 'root', 'registry', 'provider'] });
  t.phase(L('The question', 'Câu hỏi'));
  t.hop('laptop', 'resolver', { title: L('www.shop.example A?', 'www.shop.example A?'), detail: L('An ordinary question. The laptop does not validate anything itself.', 'Một câu hỏi bình thường. Bản thân laptop không xác thực gì cả.'), packet: dns('q', `A? ${WWW}`, [['flags', 'rd ad', L('AD in a query: "tell me whether you validated"', 'AD trong truy vấn: "hãy cho tôi biết anh có xác thực không"')]]) });
  t.local('resolver', {
    title: L('One key is known in advance', 'Có đúng một khoá được biết trước'),
    detail: say('The **trust anchor** is the root’s key-signing key. It came with the resolver software, not over DNS. Everything else has to be proved from it. (Key tags in this simulation are made up; the real root key has the tag 38696.)', '**Trust anchor** là khoá ký khoá (KSK) của root. Nó đi kèm phần mềm resolver, không lấy qua DNS. Mọi thứ khác phải được chứng minh từ đó. (Key tag trong mô phỏng này là giả định; khoá root thật có tag 38696.)'),
    state: [chainPanel(['ok', 'open', 'open', 'open'])],
  });
  t.phase(L('Root', 'Root'));
  t.hop('resolver', 'root', { title: L('Referral wanted, with DNSSEC', 'Xin referral, kèm DNSSEC'), detail: L('The DO bit in EDNS asks for the signatures too.', 'Bit DO trong EDNS xin gửi kèm cả chữ ký.'), packet: dns('q-root', `A? ${WWW}`, [['EDNS', 'flags: do']]) });
  t.hop('root', 'resolver', { title: say('DS for example: {tag}', 'DS cho example: {tag}', { tag: TLD_KEYS.ksk.tag }), detail: L('Besides the NS records the root sends a **DS** record: a fingerprint of the key-signing key of `.example`, signed by the root’s zone-signing key.', 'Ngoài bản ghi NS, root gửi một bản ghi **DS**: dấu vân tay của khoá ký khoá thuộc `.example`, được ký bằng khoá ký zone của root.'), packet: dns('r-root', `referral: example NS, DS ${TLD_KEYS.ksk.tag}`, [['DS', `${TLD_KEYS.ksk.tag} 13 2 …`], ['RRSIG', `DS, key ${ROOT_KEYS.zsk.tag}`]]), state: [chainPanel(['ok', 'ok', 'open', 'open'])] });
  t.phase(L('Registry of .example', 'Registry của .example'));
  t.hop('resolver', 'registry', { title: L('DNSKEY of example, and the referral', 'DNSKEY của example, và referral'), detail: L('The resolver fetches the keys of `.example` and accepts them only if one matches the fingerprint from the root and has signed the key set.', 'Resolver lấy bộ khoá của `.example` và chỉ chấp nhận nếu có một khoá khớp dấu vân tay từ root và khoá đó đã ký bộ khoá.') });
  t.hop('registry', 'resolver', { title: say('DS for shop.example: {tag}', 'DS cho shop.example: {tag}', { tag: NEW_KEYS.ksk.tag }), detail: L('The same step one level down. This DS record is the only thing about your keys that lives outside your own zone. It gets there through your registrar.', 'Vẫn bước đó, thấp hơn một cấp. Bản ghi DS này là thứ duy nhất về khoá của bạn nằm ngoài zone của bạn. Nó tới đó qua nhà đăng ký tên miền (registrar).'), packet: dns('r-tld', `referral: ${ZONE} NS, DS ${NEW_KEYS.ksk.tag}`, [['DS', `${NEW_KEYS.ksk.tag} 13 2 …`], ['RRSIG', `DS, key ${TLD_KEYS.zsk.tag}`]]), state: [chainPanel(['ok', 'ok', 'open', 'open'])] });
  t.phase(L('The zone', 'Zone'));
  t.hop('resolver', 'provider', { title: L('DNSKEY and A', 'DNSKEY và A'), detail: L('Two questions to the authoritative server: the keys of the zone and the address.', 'Hai câu hỏi tới máy chủ có thẩm quyền: bộ khoá của zone và địa chỉ.') });
  t.hop('provider', 'resolver', { title: L('Keys, address, signatures', 'Khoá, địa chỉ, chữ ký'), detail: say('The A record comes with an **RRSIG** made by the zone-signing key {zsk}. The key set comes with one made by the key-signing key {ksk}.', 'Bản ghi A đi kèm một **RRSIG** do khoá ký zone {zsk} tạo. Bộ khoá đi kèm chữ ký do khoá ký khoá {ksk} tạo.', { zsk: NEW_KEYS.zsk.tag, ksk: NEW_KEYS.ksk.tag }), packet: dns('r-a', `${WWW} A ${ADDRESS.web} + RRSIG`, [['A', ADDRESS.web], ['RRSIG', `A 13 3 300 …, key ${NEW_KEYS.zsk.tag}`]]), state: [keysPanel('keys', 'provider', L('Keys of shop.example', 'Khoá của shop.example'), zoneKeys)] });
  const verdict = judge([NEW_KEYS.ksk.tag], zoneKeys, { signer: NEW_KEYS.zsk.tag });
  t.local('resolver', { title: L('Verdict: secure', 'Kết luận: secure'), detail: say('DS fits the KSK, the KSK signed the key set, the ZSK in that set signed the address: {why}.', 'DS khớp KSK, KSK đã ký bộ khoá, ZSK trong bộ đó đã ký địa chỉ: {why}.', { why: REASON_TEXT[verdict.reason] }), status: 'success', state: [chainPanel(['ok', 'ok', 'ok', 'ok'])] });
  t.hop('resolver', 'laptop', { title: L('The address, with AD set', 'Địa chỉ, với cờ AD'), detail: L('AD, "authenticated data", is one bit in an unsigned message. It is worth as much as your trust in the resolver and in the path to it.', 'AD, "authenticated data", là một bit trong một thông điệp không có chữ ký. Nó đáng giá đúng bằng niềm tin của bạn vào resolver và vào đoạn đường tới resolver.'), status: 'success', packet: dns('r', `${WWW} A ${ADDRESS.web}`, [['flags', 'qr rd ra ad'], ['A', ADDRESS.web]]) });
  return t.build({ ok: verdict.status === 'secure', code: verdict.status, summary: say('Four links, from the root key to the address, and each one was checked. Status: {s}.', 'Bốn mắt xích, từ khoá root tới địa chỉ, và mắt xích nào cũng được kiểm tra. Trạng thái: {s}.', { s: verdict.status }) }, { status: verdict.status });
}

export function forgedScenario(): Trace {
  const nodes: TraceNode[] = [...NODES.filter((node) => node.id !== 'root' && node.id !== 'registry'), { id: 'attacker', kind: 'user', label: L('Someone on the path', 'Kẻ đứng giữa đường'), caption: L('can change packets', 'sửa được gói tin'), position: { x: 420, y: 320 } }];
  const links: TraceLink[] = [LINKS[0] as TraceLink, { id: 'resolver-attacker', a: 'resolver', b: 'attacker' }, { id: 'attacker-provider', a: 'attacker', b: 'provider' }];
  const t = traceBuilder({ id: 'dnssec-forged', title: L('A forged address on the way', 'Một địa chỉ bị giả trên đường đi'), nodes, links, lanes: ['laptop', 'resolver', 'attacker', 'provider'] });
  const verdict = judge([NEW_KEYS.ksk.tag], zoneKeys, { signer: NEW_KEYS.zsk.tag, altered: true });
  const unsignedZone = judge([], zoneKeys, { signer: null, altered: true });
  t.phase(L('The question', 'Câu hỏi'));
  t.hop('laptop', 'resolver', { title: L('www.shop.example A?', 'www.shop.example A?'), detail: L('The resolver still has the DS record and the keys of the zone in its cache. Only the address has expired.', 'Resolver vẫn còn bản ghi DS và bộ khoá của zone trong cache. Chỉ có địa chỉ là đã hết hạn.'), state: [keysPanel('cache', 'resolver', L('Cached keys, already proved', 'Khoá trong cache, đã được chứng minh'), zoneKeys)] });
  t.hop('resolver', 'attacker', { title: L('The query crosses a hostile network', 'Truy vấn đi qua một mạng thù địch'), detail: L('Plain DNS over UDP. Whoever forwards the packet can read it and change the reply.', 'DNS thường trên UDP. Ai chuyển tiếp gói tin thì đọc được nó và sửa được câu trả lời.') });
  t.hop('attacker', 'provider', { title: L('Passed on unchanged', 'Chuyển tiếp nguyên vẹn'), detail: L('ns1 sees nothing unusual.', 'ns1 không thấy gì bất thường.') });
  t.hop('provider', 'attacker', { title: L('The signed answer', 'Câu trả lời có chữ ký'), detail: say('The correct address {ip} with its RRSIG.', 'Địa chỉ đúng {ip} kèm RRSIG.', { ip: ADDRESS.web }), packet: dns('good', `${WWW} A ${ADDRESS.web} + RRSIG`, [['A', ADDRESS.web], ['RRSIG', `A, key ${NEW_KEYS.zsk.tag}`]]) });
  t.hop('attacker', 'resolver', { title: L('The address has been replaced', 'Địa chỉ đã bị tráo'), detail: say('The address now reads {ip}. The old signature is still attached, because the private key that could make a new one never left the provider.', 'Địa chỉ giờ là {ip}. Chữ ký cũ vẫn còn đó, vì khoá riêng có thể tạo chữ ký mới chưa bao giờ rời nhà cung cấp.', { ip: ADDRESS.forged }), status: 'error', packet: dns('bad', `${WWW} A ${ADDRESS.forged} + RRSIG`, [['A', ADDRESS.forged, L('changed on the way', 'bị sửa trên đường')], ['RRSIG', `A, key ${NEW_KEYS.zsk.tag}`]]) });
  t.local('resolver', { title: L('Verdict: bogus', 'Kết luận: bogus'), detail: join(say('{why}. The resolver throws the answer away and may try another server of the zone; here all of them lie behind the same attacker.', '{why}. Resolver bỏ câu trả lời và có thể thử máy chủ khác của zone; ở đây tất cả đều nằm sau cùng một kẻ tấn công.', { why: REASON_TEXT[verdict.reason] }), say('For a zone without a DS record the verdict would be "{s}", and the forged address would be passed on.', 'Với zone không có bản ghi DS, kết luận sẽ là "{s}", và địa chỉ giả sẽ được chuyển tiếp.', { s: unsignedZone.status })), status: 'error' });
  t.hop('resolver', 'laptop', { title: L('SERVFAIL', 'SERVFAIL'), detail: L('No address is better than a wrong one. The user sees "site not found", not a copy of the shop. The price: a mistake by the owner looks exactly the same from here.', 'Không có địa chỉ còn hơn có địa chỉ sai. Người dùng thấy "không tìm thấy trang", chứ không thấy một bản nhái của cửa hàng. Cái giá: lỗi do chính chủ zone gây ra nhìn từ đây cũng y hệt.'), status: 'error', packet: dns('fail', 'SERVFAIL', [['EDE', '6 (DNSSEC Bogus)']]) });
  return t.build({ ok: false, code: verdict.status, summary: L('The forgery was detected and the lookup failed on purpose. DNSSEC turns a wrong answer into no answer.', 'Giả mạo bị phát hiện và lần tra cứu thất bại có chủ đích. DNSSEC biến câu trả lời sai thành không có câu trả lời.') }, { status: verdict.status, withoutDs: unsignedZone.status });
}

export const ZONE_NAMES = [ZONE, `api.${ZONE}`, `mail.${ZONE}`, `staging-2027.${ZONE}`, WWW];

/** Asks for a name just behind each owner until the chain closes: what a zone walk collects. */
export function walk(chain: readonly Nsec[]): string[] {
  const found: string[] = [];
  let at = chain[0]?.owner ?? '';
  while (at && !found.includes(at)) {
    found.push(at);
    at = chain.find((record) => record.owner === at)?.next ?? '';
  }
  return found;
}

export function absenceScenario(): Trace {
  const chain = nsecChain(ZONE_NAMES);
  const missing = `blog.${ZONE}`;
  const second = `forum.${ZONE}`;
  const proof = covering(chain, missing) as Nsec;
  const names = walk(chain);
  const t = traceBuilder({ id: 'dnssec-absence', title: L('Proving that a name does not exist', 'Chứng minh một tên không tồn tại'), nodes: NODES.filter((node) => node.id !== 'root' && node.id !== 'registry'), links: LINKS.filter((link) => link.id === 'laptop-resolver' || link.id === 'resolver-provider'), lanes: ['laptop', 'resolver', 'provider'] });
  const chainState = (changed?: Nsec): StatePanel => ({ id: 'nsec', nodeId: 'provider', title: L('NSEC records of the zone', 'Các bản ghi NSEC của zone'), columns: [L('name', 'tên'), L('next name', 'tên kế tiếp'), ''], rows: chain.map((record) => [record.owner, record.next, record === changed ? L('sent', 'được gửi') : '']) });
  t.phase(L('One missing name', 'Một tên không có'));
  t.hop('laptop', 'resolver', { title: say('{n} A?', '{n} A?', { n: missing }), detail: L('Somebody guessed a name.', 'Có người đoán một cái tên.') });
  t.hop('resolver', 'provider', { title: say('{n} A?', '{n} A?', { n: missing }), detail: L('The zone was signed in advance. ns1 cannot sign "no such name" for every name that somebody may invent.', 'Zone được ký từ trước. ns1 không thể ký sẵn câu "không có tên này" cho mọi cái tên mà ai đó nghĩ ra.') });
  t.local('provider', { title: L('Sign the gaps instead', 'Vậy thì ký các khoảng trống'), detail: L('All names are sorted, and each gets one signed NSEC record that points at the next. A gap between two neighbours can be proved with one record.', 'Mọi tên được sắp thứ tự, mỗi tên có một bản ghi NSEC đã ký trỏ tới tên kế tiếp. Khoảng trống giữa hai tên cạnh nhau được chứng minh chỉ bằng một bản ghi.'), state: [chainState(proof)] });
  t.hop('provider', 'resolver', { title: L('NXDOMAIN with a signed gap', 'NXDOMAIN kèm khoảng trống có chữ ký'), detail: say('{a} is followed directly by {b}. {m} would have to stand between them, so it does not exist. (A second NSEC rules out a wildcard.)', 'Ngay sau {a} là {b}. {m} đáng lẽ phải đứng giữa, vậy nó không tồn tại. (Một NSEC thứ hai loại trừ wildcard.)', { a: proof.owner, b: proof.next, m: missing }), packet: dns('nx', 'NXDOMAIN + NSEC + RRSIG', [['NSEC', `${proof.owner} → ${proof.next}`], ['RRSIG', `NSEC, key ${NEW_KEYS.zsk.tag}`]]) });
  t.hop('resolver', 'laptop', { title: L('NXDOMAIN, authenticated', 'NXDOMAIN, đã xác thực'), detail: L('Without this proof an attacker could make any name disappear.', 'Không có bằng chứng này, kẻ tấn công có thể làm biến mất bất kỳ tên nào.') });
  t.phase(L('A second missing name', 'Tên thứ hai không có'));
  t.hop('laptop', 'resolver', { title: say('{n} A?', '{n} A?', { n: second }), detail: L('Another guess.', 'Một lần đoán khác.') });
  const reused = covering([proof], second);
  t.hop('resolver', 'laptop', { title: L('Answered from the same proof', 'Trả lời bằng chính bằng chứng đó'), detail: say('The cached NSEC also covers {n}, so the resolver need not ask ({ok}). This is RFC 8198, and it takes random-name floods off the authoritative servers.', 'Bản NSEC trong cache cũng phủ luôn {n}, nên resolver không cần hỏi ({ok}). Đây là RFC 8198, và nó đỡ cho máy chủ có thẩm quyền những đợt hỏi tên ngẫu nhiên.', { n: second, ok: reused ? L('RFC 8198 applies', 'áp dụng được RFC 8198') : L('not covered', 'không phủ') }), status: 'success' });
  t.phase(L('The price', 'Cái giá'));
  t.local('provider', { title: L('The gaps list the names', 'Khoảng trống để lộ danh sách tên'), detail: say('Following "next" from the top returns all {n} names of the zone, including one that nobody was meant to find. That is **zone walking**. NSEC3 publishes hashes instead, which slows the reader down but does not stop a dictionary.', 'Lần theo "tên kế tiếp" từ đầu sẽ thu được cả {n} tên của zone, kể cả cái tên không định cho ai biết. Đó là **zone walking**. NSEC3 công bố mã băm thay cho tên, khiến người đọc chậm lại chứ không ngăn được từ điển.', { n: names.length }), status: 'error', state: [{ id: 'walk', nodeId: 'provider', title: L('Collected by a walk', 'Thu được khi đi hết chuỗi'), rows: names.map((name) => [name]) }] });
  return t.build({ ok: true, code: 'absence-proved', summary: say('One signed gap proved two names absent. The same records reveal all {n} names of the zone.', 'Một khoảng trống có chữ ký chứng minh hai tên không tồn tại. Cũng những bản ghi đó để lộ cả {n} tên của zone.', { n: names.length }) }, { walked: names.length, reused: Boolean(reused) });
}
