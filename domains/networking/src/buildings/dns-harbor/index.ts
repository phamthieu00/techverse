import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, LabConfig, LabDefinition, LabTableRow, Trace } from '@techverse/lab-engine';
import {
  ADDR,
  announceZone,
  answerAddresses,
  cnameChain,
  createDns,
  createSim,
  dig,
  digOutput,
  digStatus,
  digTrace,
  digTraceOutput,
  homeNetwork,
  lookup,
  parseIp,
  ping,
  pingOutput,
  say,
  snapshotCache,
  standardDns,
  TECHVERSE_RECORDS,
  type DigResult,
  type DnsCache,
  type DnsSetup,
  type Network,
  type ServerId,
  type ZoneEntry,
} from '../../sim';
import { absenceScenario, forgedScenario, secureScenario } from './chain-scenes';
import { halfBrokenDomain } from './half-broken-domain';
import { zoneMoveLab } from './zone-move-lab';

const ip = (text: string) => parseIp(text) ?? 0;
const LANES = ['laptop', 'edge', 'internet', 'resolver', 'root', 'tld', 'auth'];
const SHOP = 'shop.techverse.example';
const WWW = 'www.techverse.example';

const dnsNetwork = (id: string, title: LocalizedText, servers: ServerId[] = ['resolver', 'root', 'tld', 'auth']): Network => homeNetwork({ id, title, servers, lanes: LANES });

/** Runs lookups in a throwaway simulation and returns the resolver cache they leave behind. */
function primedCache(setup: DnsSetup, names: string[]): DnsCache {
  const sim = createSim(dnsNetwork('dns-prime', L('Earlier lookups', 'Các lần tra trước')));
  const dns = createDns(sim, setup, { phases: false });
  names.forEach((name, index) => lookup(dns, { name, id: 7001 + index, port: 40001 + index }));
  return snapshotCache(dns);
}

const STATUS_TEXT: Record<string, LocalizedText> = {
  NOERROR: L('NOERROR', 'NOERROR'),
  NXDOMAIN: L('NXDOMAIN (no such name)', 'NXDOMAIN (không có tên này)'),
  SERVFAIL: L('SERVFAIL (the resolver could not find out)', 'SERVFAIL (resolver không tìm ra được)'),
  REFUSED: L('REFUSED', 'REFUSED'),
  TIMEOUT: L('no answer at all', 'hoàn toàn không có trả lời'),
};
const statusText = (status: string) => STATUS_TEXT[status] ?? L(status, status);

// --- Visualization ----------------------------------------------------------------------

type ResolutionScenario = 'cold' | 'warm' | 'nxdomain' | 'cname';

const SCENARIO_TITLES: Record<ResolutionScenario, LocalizedText> = {
  cold: L('Resolving shop.techverse.example with an empty cache', 'Phân giải shop.techverse.example khi cache còn trống'),
  warm: L('The same name, 13 seconds later', 'Cùng tên đó, 13 giây sau'),
  nxdomain: L('A typo: shpo.techverse.example', 'Gõ nhầm: shpo.techverse.example'),
  cname: L('An alias: www.techverse.example', 'Một bí danh: www.techverse.example'),
};

function resolution(kind: ResolutionScenario): Trace {
  const setup = standardDns();
  const sim = createSim(dnsNetwork(`dns-resolution-${kind}`, SCENARIO_TITLES[kind]));
  const dns = kind === 'cold' ? createDns(sim, setup) : createDns(sim, setup, { cache: primedCache(setup, [SHOP]), after: 13000 });
  const name = kind === 'nxdomain' ? 'shpo.techverse.example' : kind === 'cname' ? WWW : SHOP;
  const result = lookup(dns, { name });
  const status = digStatus(result);
  const [address] = answerAddresses(result);
  const answerTtl = result.response?.answer.at(-1)?.ttl ?? 0;
  const vars = { ms: result.elapsed, queries: dns.stats.upstream, address: address ?? '', ttl: answerTtl, negative: result.response?.authority[0]?.ttl ?? 0 };
  const summaries: Record<ResolutionScenario, LocalizedText> = {
    cold: say(
      'NOERROR: {address}, after {queries} queries by the resolver (root, .example, ns1) and {ms} ms. The resolver now caches the answer for {ttl} s, and the referrals for two days.',
      'NOERROR: {address}, sau {queries} truy vấn của resolver (root, .example, ns1) và {ms} ms. Giờ resolver cache câu trả lời trong {ttl} giây, còn các referral thì trong hai ngày.',
      vars,
    ),
    warm: say(
      'NOERROR from the cache: {address} with {ttl} s left, in {ms} ms. The resolver asked nobody ({queries} upstream queries).',
      'NOERROR từ cache: {address}, còn {ttl} giây, trong {ms} ms. Resolver không hỏi ai cả ({queries} truy vấn ra ngoài).',
      vars,
    ),
    nxdomain: say(
      'NXDOMAIN, decided by the authoritative server in {queries} query: the resolver went straight to ns1 using the cached referral. It remembers the negative answer for {negative} s.',
      'NXDOMAIN, do máy chủ có thẩm quyền quyết định chỉ sau {queries} truy vấn: resolver đi thẳng tới ns1 nhờ referral trong cache. Nó ghi nhớ câu trả lời phủ định trong {negative} giây.',
      vars,
    ),
    cname: say(
      'NOERROR: www is an alias of shop, and ns1 put both records in one answer, so {queries} query was enough: {address}.',
      'NOERROR: www là bí danh của shop, và ns1 đặt cả hai record trong một câu trả lời, nên chỉ cần {queries} truy vấn: {address}.',
      vars,
    ),
  };
  return sim.build(
    { ok: status !== 'SERVFAIL' && status !== 'TIMEOUT', code: status, summary: summaries[kind] },
    { status, address: address ?? '', upstream: dns.stats.upstream, elapsedMs: result.elapsed, ttl: answerTtl },
  );
}

// --- Lab: edit the zone ---------------------------------------------------------------------

const TYPE_OPTIONS = ['A', 'AAAA', 'CNAME', 'MX', 'TXT'].map((value) => ({ value, label: L(value, value) }));

const DEFAULT_ROWS: LabTableRow[] = [
  { name: 'shop', type: 'A', value: ADDR.web, ttl: '300' },
  { name: 'www', type: 'CNAME', value: SHOP, ttl: '300' },
  { name: 'api', type: 'A', value: ADDR.api, ttl: '300' },
  { name: '@', type: 'MX', value: '10 mail.techverse.example.', ttl: '3600' },
  { name: 'mail', type: 'A', value: '198.51.100.25', ttl: '3600' },
];

const rowsOf = (config: LabConfig): ZoneEntry[] =>
  (Array.isArray(config.records) ? config.records : []).map((row) => ({ name: row.name ?? '', type: row.type ?? '', value: row.value ?? '', ttl: row.ttl ?? '' }));

const finalAddress = (result: DigResult) => answerAddresses(result)[0] ?? '';
const addressNote = (status: string, address: string): LocalizedText =>
  address ? L(` → ${address}`, ` → ${address}`) : status === 'NOERROR' ? L(', but no A record (NODATA)', ', nhưng không có record A (NODATA)') : L('', '');

const dnsLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'www.techverse.example resolves to the shop server 198.51.100.80 through a CNAME to shop.techverse.example, and shop.techverse.example still resolves on its own.',
    'www.techverse.example phân giải ra máy chủ shop 198.51.100.80 qua một CNAME trỏ tới shop.techverse.example, và shop.techverse.example vẫn tự phân giải được.',
  ),
  brief: L(
    'You edit the zone `techverse.example` on ns1 (192.0.2.53). The SOA, the NS record and `ns1 A 192.0.2.53` are fixed; the rows below are yours. As in a zone file, a name without a final dot is relative: `www` means `www.techverse.example.`, and `@` is the zone itself. Each run reloads the zone, then a laptop with an empty resolver cache looks up `www.techverse.example` and `shop.techverse.example`. Try the classic mistakes and read what comes back: a target without its final dot, a deleted record (**NXDOMAIN**), an AAAA where an A was needed (**NODATA**), an address such as `198.51.100.800`, two CNAMEs pointing at each other, or a CNAME next to other records (**SERVFAIL**).',
    'Bạn sửa zone `techverse.example` trên ns1 (192.0.2.53). SOA, record NS và `ns1 A 192.0.2.53` là cố định; các dòng bên dưới là của bạn. Giống như trong zone file, tên không có dấu chấm ở cuối là tên tương đối: `www` nghĩa là `www.techverse.example.`, còn `@` là chính zone. Mỗi lần chạy, zone được nạp lại, rồi một laptop có resolver với cache trống tra `www.techverse.example` và `shop.techverse.example`. Hãy thử những lỗi kinh điển và đọc kết quả trả về: target thiếu dấu chấm cuối, xoá mất một record (**NXDOMAIN**), có AAAA nhưng thiếu A (**NODATA**), một địa chỉ kiểu `198.51.100.800`, hai CNAME trỏ vào nhau, hoặc một CNAME nằm cạnh record khác (**SERVFAIL**).',
  ),
  params: [
    {
      id: 'records',
      kind: 'table',
      label: L('Records of techverse.example', 'Các record của techverse.example'),
      help: L('Name, type, value and TTL in seconds. Leave TTL empty to use the zone default, 3600.', 'Tên, loại, giá trị và TTL tính bằng giây. Để trống TTL thì dùng mặc định của zone là 3600.'),
      columns: [
        { id: 'name', label: L('Name', 'Tên'), placeholder: 'www' },
        { id: 'type', label: L('Type', 'Loại'), options: TYPE_OPTIONS },
        { id: 'value', label: L('Value', 'Giá trị'), placeholder: 'shop.techverse.example.' },
        { id: 'ttl', label: L('TTL', 'TTL'), placeholder: '300' },
      ],
      maxRows: 10,
      default: DEFAULT_ROWS,
    },
  ],
  simulate(config) {
    const sim = createSim(dnsNetwork('dns-failure-lab', L('Your zone, resolved from an empty cache', 'Zone của bạn, phân giải từ cache trống')));
    const dns = createDns(sim, standardDns({ techverse: rowsOf(config) }));
    sim.phase(L('Zone load', 'Nạp zone'));
    const zone = announceZone(dns, 'techverse.example.', 'auth');
    const www = lookup(dns, { name: WWW });
    const shop = lookup(dns, { name: SHOP, id: 40214, port: 51784 });
    const wwwStatus = digStatus(www);
    const shopStatus = digStatus(shop);
    const facts = {
      zoneLoaded: zone?.ok ?? false,
      zoneErrors: (zone?.errors ?? []).join('; '),
      wwwStatus,
      wwwAddress: finalAddress(www),
      wwwCname: cnameChain(www)[0]?.data ?? '',
      shopStatus,
      shopAddress: finalAddress(shop),
    };
    const ok = facts.wwwAddress === ADDR.web && facts.wwwCname === `${SHOP}.` && facts.shopAddress === ADDR.web;
    return sim.build(
      {
        ok,
        code: ok ? 'as-intended' : wwwStatus,
        summary: say('www: {www}{wwwAddress}. shop: {shop}{shopAddress}.', 'www: {www}{wwwAddress}. shop: {shop}{shopAddress}.', {
          www: statusText(wwwStatus),
          wwwAddress: addressNote(wwwStatus, facts.wwwAddress),
          shop: statusText(shopStatus),
          shopAddress: addressNote(shopStatus, facts.shopAddress),
        }),
      },
      facts,
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const wwwStatus = String(facts.wwwStatus ?? '');
    return [
      {
        id: 'zone-loads',
        label: L('ns1 accepts the zone', 'ns1 chấp nhận zone'),
        passed: facts.zoneLoaded === true,
        detail: facts.zoneLoaded === true ? L('The zone loaded without errors.', 'Zone được nạp, không có lỗi.') : say('Rejected: {errors}', 'Bị từ chối: {errors}', { errors: String(facts.zoneErrors ?? '') }),
      },
      {
        id: 'www-cname',
        label: L('www.techverse.example is a CNAME for shop.techverse.example.', 'www.techverse.example là CNAME của shop.techverse.example.'),
        passed: facts.wwwCname === `${SHOP}.`,
        detail: facts.wwwCname ? say('The CNAME points at {target}', 'CNAME trỏ tới {target}', { target: String(facts.wwwCname) }) : L('No CNAME in the answer for www.', 'Câu trả lời cho www không có CNAME nào.'),
      },
      {
        id: 'www-address',
        label: L('www.techverse.example resolves to 198.51.100.80', 'www.techverse.example phân giải ra 198.51.100.80'),
        passed: facts.wwwAddress === ADDR.web,
        detail: say('Status {status}{address}', 'Trạng thái {status}{address}', { status: statusText(wwwStatus), address: facts.wwwAddress ? `, address ${String(facts.wwwAddress)}` : '' }),
      },
      {
        id: 'shop-address',
        label: L('shop.techverse.example still resolves to 198.51.100.80', 'shop.techverse.example vẫn phân giải ra 198.51.100.80'),
        passed: facts.shopAddress === ADDR.web,
        detail: say('Status {status}{address}', 'Trạng thái {status}{address}', { status: statusText(String(facts.shopStatus ?? '')), address: facts.shopAddress ? `, address ${String(facts.shopAddress)}` : '' }),
      },
    ];
  },
};

// --- Challenge: the domain that vanished ----------------------------------------------------------

const OLD_NS = '192.0.2.54';
/** The zone as it was copied to the new ns1; this shop has no IPv6 address yet. */
const CHALLENGE_RECORDS = TECHVERSE_RECORDS.filter((record) => record.type !== 'AAAA');

/** The hosting provider null-routes addresses no customer holds: packets to the old ns1 vanish. */
function challengeNetwork(id: string): Network {
  const network = dnsNetwork(id, L('Nobody can find the shop', 'Không ai tìm thấy cửa hàng'), ['resolver', 'root', 'tld', 'auth', 'web']);
  return {
    ...network,
    devices: network.devices.map((device) => (device.id === 'internet' ? { ...device, routes: [...(device.routes ?? []), { destination: `${OLD_NS}/32`, blackhole: true }] } : device)),
  };
}

type FixId = 'update-glue' | 'lower-ttl' | 'flush-laptop' | 'restart-nginx' | 'add-aaaa';

function challengeSetup(fix?: FixId): DnsSetup {
  const records = fix === 'lower-ttl'
    ? CHALLENGE_RECORDS.map((record) => (record.name === 'shop' && record.type === 'A' ? { ...record, ttl: 60 } : record))
    : fix === 'add-aaaa'
      ? [...CHALLENGE_RECORDS, { name: 'shop', ttl: 300, type: 'AAAA', value: '2001:db8::80' }]
      : CHALLENGE_RECORDS;
  return standardDns({ techverse: records, glue: fix === 'update-glue' ? ADDR.auth : OLD_NS });
}

function applyFix(sim: ReturnType<typeof createSim>, dns: ReturnType<typeof createDns>, fix: FixId) {
  sim.phase(L('The fix', 'Cách sửa'));
  switch (fix) {
    case 'update-glue':
      sim.local('tld', {
        title: L('New glue at the registry', 'Glue mới ở registry'),
        detail: L(
          'Through the registrar, the host record of ns1.techverse.example is changed to 192.0.2.53. The .example registry republishes its zone: the referral for techverse.example now carries the glue ns1.techverse.example A 192.0.2.53.',
          'Thông qua nhà đăng ký tên miền (registrar), host record của ns1.techverse.example được đổi thành 192.0.2.53. Registry .example công bố lại zone của mình: referral cho techverse.example giờ mang glue ns1.techverse.example A 192.0.2.53.',
        ),
        status: 'success',
      });
      return;
    case 'lower-ttl':
    case 'add-aaaa':
      announceZone(dns, 'techverse.example.', 'auth');
      return;
    case 'flush-laptop':
      sim.local('laptop', {
        title: L('resolvectl flush-caches', 'resolvectl flush-caches'),
        detail: L('The laptop empties its local DNS cache. It held nothing for shop.techverse.example: failures are not kept there.', 'Laptop xoá sạch cache DNS cục bộ. Trong đó vốn không có gì cho shop.techverse.example: các lần thất bại không được giữ ở đó.'),
      });
      return;
    case 'restart-nginx':
      sim.local('web', {
        title: L('systemctl restart nginx', 'systemctl restart nginx'),
        detail: L('nginx restarts on the web server and is listening on 80 and 443 again a second later, as it was before.', 'nginx khởi động lại trên máy chủ web và một giây sau lại lắng nghe cổng 80 và 443, y như trước.'),
      });
      return;
  }
}

function shopLookup(fix?: FixId): { trace: Trace; result: DigResult } {
  const sim = createSim(challengeNetwork(fix ? `vanished-${fix}` : 'vanished-symptom'));
  const dns = createDns(sim, challengeSetup(fix));
  if (fix) applyFix(sim, dns, fix);
  const result = lookup(dns, {
    name: SHOP,
    detail: L(
      'A customer types shop.techverse.example. The stub resolver asks the resolver 198.51.100.53, whose cache holds nothing for techverse.example: it has to walk the delegation from the root.',
      'Một khách hàng gõ shop.techverse.example. Stub resolver hỏi resolver 198.51.100.53, vốn chưa có gì trong cache cho techverse.example: nó phải lần theo chuỗi uỷ quyền từ root.',
    ),
  });
  const status = digStatus(result);
  const address = finalAddress(result);
  const ok = status === 'NOERROR' && address === ADDR.web;
  const trace = sim.build(
    {
      ok,
      code: status,
      summary: ok
        ? say('shop.techverse.example resolves again: {address}, in {ms} ms.', 'shop.techverse.example đã phân giải lại được: {address}, trong {ms} ms.', { address, ms: result.elapsed })
        : say('{status} after {ms} ms: the resolver could not reach any name server of techverse.example.', '{status} sau {ms} ms: resolver không liên lạc được name server nào của techverse.example.', { status, ms: result.elapsed }),
    },
    { status, address, elapsedMs: result.elapsed },
  );
  return { trace, result };
}

const FIX_FEEDBACK: Record<FixId, LocalizedText> = {
  'update-glue': L(
    'The .example servers now hand out the right glue, so a resolver that walks from the root reaches ns1 at 192.0.2.53 and gets the A record. One caveat: resolvers that cached the old referral keep using it until its TTL runs out, up to 172800 s (two days). That is why the glue must change before the old server is switched off.',
    'Các máy chủ .example giờ đưa ra glue đúng, nên resolver đi từ root sẽ tới được ns1 ở 192.0.2.53 và nhận record A. Có một lưu ý: những resolver đã cache referral cũ sẽ tiếp tục dùng nó cho tới khi hết TTL, tối đa 172800 giây (hai ngày). Vì thế phải đổi glue trước khi tắt máy chủ cũ.',
  ),
  'lower-ttl': L(
    'The resolver never reaches the zone, so the TTL of the A record never comes into play: it still sends its question to 192.0.2.54, hears nothing, and answers SERVFAIL.',
    'Resolver chưa bao giờ tới được zone, nên TTL của record A chẳng có tác dụng gì: nó vẫn gửi câu hỏi tới 192.0.2.54, không nghe thấy gì, và trả lời SERVFAIL.',
  ),
  'flush-laptop': L(
    'The laptop’s cache was not the problem: each attempt asks the resolver again, and the resolver fails again the same way. SERVFAIL comes from the delegation, upstream of every cache you control.',
    'Cache của laptop không phải là vấn đề: mỗi lần thử nó lại hỏi resolver, và resolver lại thất bại theo đúng cách cũ. SERVFAIL đến từ việc uỷ quyền, nằm phía trên mọi cache mà bạn kiểm soát.',
  ),
  'restart-nginx': L(
    'nginx was never down: the web server answers ping and serves port 443. Customers never get as far as connecting, because the name does not resolve.',
    'nginx chưa bao giờ ngừng chạy: máy chủ web vẫn trả lời ping và phục vụ cổng 443. Khách hàng thậm chí chưa tới bước kết nối, vì tên miền không phân giải được.',
  ),
  'add-aaaa': L(
    'A new record in the zone changes nothing while nobody can reach the server holding the zone. The resolver still times out on 192.0.2.54.',
    'Thêm record vào zone chẳng thay đổi gì khi không ai liên lạc được với máy chủ giữ zone. Resolver vẫn hết thời gian chờ ở 192.0.2.54.',
  ),
};

const diagnosticDns = () => createDns(createSim(challengeNetwork('vanished-diagnostic')), challengeSetup());

const vanishedDomain: ChallengeDefinition = {
  brief: L(
    'Last night the team moved `ns1.techverse.example`, the only name server of `techverse.example`, from an old machine at `192.0.2.54` to a new one at `192.0.2.53`, copied the zone over and returned the old machine to the hosting provider. This morning the shop at `198.51.100.80` is up and nginx answers, yet customers get “server not found”.',
    'Tối qua nhóm đã chuyển `ns1.techverse.example`, name server duy nhất của `techverse.example`, từ máy cũ ở `192.0.2.54` sang máy mới ở `192.0.2.53`, chép zone sang và trả máy cũ cho nhà cung cấp hosting. Sáng nay cửa hàng ở `198.51.100.80` vẫn chạy và nginx vẫn trả lời, vậy mà khách hàng gặp lỗi “server not found”.',
  ),
  objective: L('A resolver with an empty cache resolves shop.techverse.example to 198.51.100.80.', 'Một resolver có cache trống phân giải được shop.techverse.example ra 198.51.100.80.'),
  symptom: () => shopLookup().trace,
  diagnostics: [
    { id: 'dig', label: L('Ask the resolver', 'Hỏi resolver'), command: `dig ${SHOP}`, run: () => digOutput(dig(diagnosticDns(), { name: SHOP })) },
    { id: 'dig-ns1', label: L('Ask ns1 directly', 'Hỏi thẳng ns1'), command: `dig @${ADDR.auth} ${SHOP}`, run: () => digOutput(dig(diagnosticDns(), { name: SHOP, server: ADDR.auth })) },
    { id: 'trace', label: L('Follow the delegation from the root', 'Lần theo việc uỷ quyền từ root'), command: `dig +trace ${SHOP}`, run: () => digTraceOutput(digTrace(diagnosticDns(), { name: SHOP })) },
    {
      id: 'tld-ns',
      label: L('What the .example servers publish', 'Những gì máy chủ .example công bố'),
      command: `dig NS techverse.example @${ADDR.tld}`,
      run: () => digOutput(dig(diagnosticDns(), { name: 'techverse.example', type: 'NS', server: ADDR.tld, command: `dig NS techverse.example @${ADDR.tld}` })),
    },
    {
      id: 'zone-ns',
      label: L('What ns1 says about itself', 'ns1 nói gì về chính nó'),
      command: `dig NS techverse.example @${ADDR.auth}`,
      run: () => digOutput(dig(diagnosticDns(), { name: 'techverse.example', type: 'NS', server: ADDR.auth, command: `dig NS techverse.example @${ADDR.auth}` })),
    },
    {
      id: 'ping-web',
      label: L('Ping the web server', 'Ping máy chủ web'),
      command: `ping -c 3 ${ADDR.web}`,
      run: () => `$ ping -c 3 ${ADDR.web}\n${pingOutput(ip(ADDR.web), ping(createSim(challengeNetwork('vanished-ping')), 'laptop', ip(ADDR.web), { count: 3 }))}`,
    },
    {
      id: 'ping-old',
      label: L('Ping the old name server address', 'Ping địa chỉ cũ của name server'),
      command: `ping -c 3 ${OLD_NS}`,
      run: () => `$ ping -c 3 ${OLD_NS}\n${pingOutput(ip(OLD_NS), ping(createSim(challengeNetwork('vanished-ping-old')), 'laptop', ip(OLD_NS), { count: 3 }))}`,
    },
  ],
  fixes: [
    { id: 'lower-ttl', label: L('Lower the TTL of the shop A record to 60 s', 'Hạ TTL của record A cho shop xuống 60 giây') },
    { id: 'flush-laptop', label: L('Flush the DNS cache on the laptops', 'Xoá cache DNS trên các laptop') },
    { id: 'update-glue', label: L('Update the glue (host record) of ns1 at the registrar to 192.0.2.53', 'Cập nhật glue (host record) của ns1 ở registrar thành 192.0.2.53') },
    { id: 'restart-nginx', label: L('Restart nginx on the web server', 'Khởi động lại nginx trên máy chủ web') },
    { id: 'add-aaaa', label: L('Add an AAAA record for shop', 'Thêm record AAAA cho shop') },
  ],
  attempt(fixId) {
    const fix = (Object.keys(FIX_FEEDBACK) as FixId[]).find((candidate) => candidate === fixId);
    const { trace } = shopLookup(fix);
    return { solved: trace.outcome.ok, trace, feedback: fix ? FIX_FEEDBACK[fix] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L(
      'The resolver says **SERVFAIL**, not NXDOMAIN: nobody claimed the name does not exist; the resolver simply got no usable answer. Ask ns1 itself with `dig @192.0.2.53` and compare.',
      'Resolver báo **SERVFAIL**, không phải NXDOMAIN: không ai khẳng định tên đó không tồn tại; resolver chỉ đơn giản là không nhận được câu trả lời dùng được. Hãy hỏi chính ns1 bằng `dig @192.0.2.53` rồi so sánh.',
    ),
    L(
      'ns1 answers correctly when asked directly, so the zone is fine. A resolver with an empty cache does not know where ns1 is: it follows the referrals from the root. Use `dig +trace` and see where the walk stops.',
      'ns1 trả lời đúng khi được hỏi trực tiếp, vậy zone không có vấn đề. Một resolver có cache trống không biết ns1 ở đâu: nó lần theo các referral từ root. Dùng `dig +trace` và xem hành trình dừng ở đâu.',
    ),
    L(
      'The address of ns1 that resolvers use comes from the **glue** in the referral of the `.example` servers. Compare the ADDITIONAL section of `dig NS techverse.example @192.0.2.10` with the address ns1 really has.',
      'Địa chỉ của ns1 mà resolver dùng đến từ **glue** trong referral của các máy chủ `.example`. Hãy so phần ADDITIONAL của `dig NS techverse.example @192.0.2.10` với địa chỉ thật của ns1.',
    ),
  ],
  solution: L(
    'The zone moved but the delegation did not. The `.example` servers still answer every question about `techverse.example` with a referral to `ns1.techverse.example` and the glue `192.0.2.54`, the old machine. A resolver with an empty cache follows that glue, sends its query into a null-routed address, waits, retries, and gives up with **SERVFAIL**. `dig @192.0.2.53` worked because it skips the delegation entirely, which is exactly the clue: the data is right, the path to it is wrong. The fix is at the parent: update the glue (the host record of `ns1`) at the registrar to `192.0.2.53`. Resolvers that cached the old referral keep failing until its TTL of 172800 s expires, so the safe order for a move is: bring up the new server, update NS and glue, wait at least one TTL of the delegation, and only then switch off the old one.',
    'Zone đã chuyển đi nhưng việc uỷ quyền thì không. Các máy chủ `.example` vẫn trả lời mọi câu hỏi về `techverse.example` bằng một referral tới `ns1.techverse.example` cùng glue `192.0.2.54`, tức là máy cũ. Resolver có cache trống lần theo glue đó, gửi truy vấn vào một địa chỉ đã bị null-route, chờ, thử lại, rồi bỏ cuộc với **SERVFAIL**. `dig @192.0.2.53` chạy được vì nó bỏ qua hoàn toàn chuỗi uỷ quyền, và đó chính là manh mối: dữ liệu đúng, nhưng đường tới dữ liệu thì sai. Cách sửa nằm ở zone cha: cập nhật glue (host record của `ns1`) ở registrar thành `192.0.2.53`. Các resolver đã cache referral cũ sẽ còn thất bại cho tới khi TTL 172800 giây của nó hết hạn, nên thứ tự an toàn khi chuyển máy chủ là: dựng máy chủ mới, cập nhật NS và glue, chờ ít nhất một chu kỳ TTL của việc uỷ quyền, rồi mới tắt máy cũ.',
  ),
};

// --- Building ----------------------------------------------------------------------------------

export const content: BuildingContent = {
  units: {
    'networking.dns-harbor.dns-records': theoryUnit({
      en: () => import('./lessons/dns-records.en'),
      vi: () => import('./lessons/dns-records.vi'),
    }),
    'networking.dns-harbor.dns-resolution': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The laptop’s stub resolver asks one question of the recursive resolver at 198.51.100.53, and the resolver does the walking: root, then the .example servers, then ns1.techverse.example. Every datagram below was computed by the simulator, through the NAT of the edge router and across the internet. Open the inspector to read the DNS flags (RD, RA, AA), the sections of each response, and the resolver’s cache with its TTLs counting down.',
        'Stub resolver trên laptop hỏi recursive resolver ở 198.51.100.53 đúng một câu, và resolver lo phần đi tìm: root, rồi các máy chủ .example, rồi ns1.techverse.example. Mọi datagram dưới đây đều do bộ mô phỏng tính ra, đi qua NAT của router biên và băng qua internet. Mở phần soi gói tin để đọc các cờ DNS (RD, RA, AA), các phần của mỗi phản hồi, và cache của resolver với TTL đang đếm ngược.',
      ),
      scenarios: [
        { id: 'cold-cache', label: L('Empty cache', 'Cache trống'), description: L('The full referral chain: root, .example, then ns1.', 'Trọn chuỗi referral: root, .example, rồi ns1.'), build: () => resolution('cold') },
        { id: 'warm-cache', label: L('Answer from the cache', 'Trả lời từ cache'), description: L('13 s later the TTL reads 287 and nobody else is asked.', '13 giây sau TTL còn 287 và không phải hỏi ai khác.'), build: () => resolution('warm') },
        { id: 'nxdomain', label: L('A typo: NXDOMAIN', 'Gõ nhầm: NXDOMAIN'), description: L('ns1 answers that shpo.techverse.example does not exist, with its SOA.', 'ns1 trả lời rằng shpo.techverse.example không tồn tại, kèm SOA.'), build: () => resolution('nxdomain') },
        { id: 'cname', label: L('An alias: CNAME', 'Bí danh: CNAME'), description: L('www is a CNAME for shop; ns1 follows it inside its zone.', 'www là CNAME của shop; ns1 lần theo nó ngay trong zone của mình.'), build: () => resolution('cname') },
      ],
    },
    'networking.dns-harbor.dns-failure-lab': { kind: 'lab', lab: dnsLab },
    'networking.dns-harbor.the-vanished-domain': { kind: 'challenge', challenge: vanishedDomain },
    'networking.dns-harbor.dns-trust-and-moves': theoryUnit({
      en: () => import('./lessons/dns-trust-and-moves.en'),
      vi: () => import('./lessons/dns-trust-and-moves.vi'),
    }),
    'networking.dns-harbor.chain-of-trust': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A resolver that validates follows two chains at once: the delegation, which tells it whom to ask, and the keys, which tell it whether to believe the answer. Watch the chain of trust being completed link by link, then see it reject a changed address, and finally prove that a name does not exist.',
        'Resolver có xác thực lần theo hai chuỗi cùng lúc: chuỗi uỷ quyền cho biết phải hỏi ai, và chuỗi khoá cho biết có nên tin câu trả lời hay không. Hãy xem chuỗi tin cậy được nối từng mắt xích, rồi xem nó loại bỏ một địa chỉ đã bị sửa, và cuối cùng chứng minh một tên không tồn tại.',
      ),
      scenarios: [
        { id: 'secure', label: L('A complete chain', 'Một chuỗi đầy đủ'), description: L('From the root key to the address, and the AD flag at the end.', 'Từ khoá root tới địa chỉ, và cờ AD ở cuối.'), build: secureScenario },
        { id: 'forged', label: L('A changed address', 'Địa chỉ bị sửa'), description: L('Somebody on the path swaps the address. The lookup fails on purpose.', 'Kẻ đứng giữa đường tráo địa chỉ. Lần tra cứu thất bại có chủ đích.'), build: forgedScenario },
        { id: 'absence', label: L('A name that does not exist', 'Một tên không tồn tại'), description: L('NSEC proves the gap, and gives away the names around it.', 'NSEC chứng minh khoảng trống, và để lộ các tên xung quanh.'), build: absenceScenario },
      ],
    },
    'networking.dns-harbor.zone-move-lab': { kind: 'lab', lab: zoneMoveLab },
    'networking.dns-harbor.the-half-broken-domain': { kind: 'challenge', challenge: halfBrokenDomain },
  },
};
