import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { answersOf, classify, fetcherStage, fetchUrl, hostOf, METADATA, METADATA_PATH, NAKED, redirectOf, VERDICT_TEXT, type Defence } from './fetcher';

/**
 * Challenge: webhooks are delivered only after an address check, and yet one
 * of them reaches the build agent. The check reads the A record; the HTTP
 * client also asks for AAAA and prefers it.
 */

type FixId = 'block-host' | 'no-redirects' | 'imdsv2' | 'both-families' | 'at-connect';

const HOOK = 'http://hooks.tidy.example:9000/status';
const CUSTOMERS = ['https://hooks.customer.example/orders', 'https://erp.customer.example/in'];
const REPLAY = [HOOK, 'http://flip.attacker.example/', `http://[::ffff:${METADATA}]${METADATA_PATH}`, 'http://10.0.7.15:9000/'];

interface World extends Defence {
  blockedHosts: string[];
}

const BROKEN: World = { ...NAKED, address: 'before', families: 'a-only', blockedHosts: [] };

const FIXES: Record<FixId, World> = {
  'block-host': { ...BROKEN, blockedHosts: ['hooks.tidy.example'] },
  'no-redirects': { ...BROKEN, followRedirects: false },
  imdsv2: { ...BROKEN, imds: 'v2-required' },
  'both-families': { ...BROKEN, families: 'both' },
  'at-connect': { ...BROKEN, address: 'connect' },
};

function deliver(world: World, url: string) {
  if (world.blockedHosts.includes(hostOf(url))) return { hops: [{ url, verdict: 'refused-name' as const }], verdict: 'refused-name' as const, touchedInside: undefined };
  return fetchUrl(world, url);
}

function traceOf(world: World, id: string): Trace {
  const hook = deliver(world, HOOK);
  const hop = hook.hops[0];
  const checked = hop && 'checked' in hop ? hop.checked : undefined;
  const target = hop && 'target' in hop ? hop.target : undefined;
  const replay = REPLAY.map((url) => ({ url, result: deliver(world, url) }));
  const inside = replay.filter(({ result }) => result.touchedInside !== undefined);
  const delivered = CUSTOMERS.filter((url) => deliver(world, url).verdict === 'fetched').length;
  const t = traceBuilder({ id, title: L('Delivering a webhook', 'Gửi một webhook'), ...fetcherStage(['user', 'importer', 'outside', 'detour', 'inside']) });
  t.phase(L('The report', 'Báo cáo'));
  t.hop('user', 'importer', { title: same(`{"webhook_url":"${HOOK}"}`), detail: L('A customer account registers a URL and presses "Send test event".', 'Một tài khoản khách hàng đăng ký URL rồi bấm "Gửi sự kiện thử".') });
  t.local('importer', { status: hook.verdict === 'fetched' ? 'info' : 'success', title: checked ? say('Checked {a}: {c}', 'Đã kiểm tra {a}: {c}', { a: checked, c: checked.split(', ').map(classify).join(', ') }) : VERDICT_TEXT[hook.verdict], detail: L('Private, loopback and link-local addresses are refused, with a proper parser and proper ranges.', 'Địa chỉ private, loopback và link-local bị từ chối, bằng một bộ phân tích và các dải địa chỉ đàng hoàng.') });
  if (hook.touchedInside) {
    t.hop('importer', 'inside', { status: 'error', title: same('POST /status → 200'), detail: L('The page of the build agent appears in the delivery log of the customer.', 'Trang của build agent hiện ra trong nhật ký gửi webhook của khách hàng.') });
  } else {
    t.hop('importer', 'user', { status: 'success', title: L('Delivery refused', 'Từ chối gửi'), detail: target ? say('The socket was about to go to {t}.', 'Socket đang định đi tới {t}.', { t: target }) : L('The request was never sent.', 'Request chưa từng được gửi đi.') });
  }
  t.phase(L('The tester tries again', 'Người kiểm thử thử lại'));
  const other = inside.find(({ url }) => url !== HOOK);
  t.hop('importer', other ? 'inside' : 'detour', { status: inside.length === 0 ? 'success' : 'error', title: inside.length === 0 ? L('Four hostile URLs, none gets inside', 'Bốn URL thù địch, không cái nào vào được') : say('{n} of {m} hostile URLs get inside', '{n} trên {m} URL thù địch vào được', { n: inside.length, m: replay.length }), detail: L('The same report, with three more addresses from the notebook of the tester.', 'Vẫn báo cáo đó, thêm ba địa chỉ nữa từ sổ tay của người kiểm thử.'), state: [facts('replay', 'importer', L('Replay', 'Thử lại'), replay.map(({ url, result }) => [hostOf(url), VERDICT_TEXT[result.verdict], result.touchedInside !== undefined]))] });
  t.hop('importer', 'outside', { status: delivered === CUSTOMERS.length ? 'success' : 'error', title: say('{n} of {m} real customers receive their events', '{n} trên {m} khách hàng thật nhận được sự kiện', { n: delivered, m: CUSTOMERS.length }), detail: L('One of them has published an IPv6 address for years.', 'Một trong số họ đã công bố địa chỉ IPv6 từ nhiều năm nay.') });
  const ok = inside.length === 0 && delivered === CUSTOMERS.length;
  return t.build({ ok, code: ok ? 'stays-outside' : 'goes-inside', summary: ok ? L('Whatever the name says and however often it changes, the socket goes to a public address or nowhere.', 'Dù tên nói gì và đổi bao nhiêu lần, socket chỉ đi tới địa chỉ công khai, hoặc không đi đâu cả.') : L('At least one URL still leads the delivery service into the internal network.', 'Ít nhất một URL vẫn dẫn dịch vụ gửi webhook vào mạng nội bộ.') }, { inside: inside.length, delivered });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'block-host': L('This closes the report, not the hole. A host name costs a few dollars, and the next one is already in the replay.', 'Cách này đóng báo cáo chứ không đóng lỗ hổng. Một tên miền chỉ tốn vài đô la, và tên kế tiếp đã nằm sẵn trong lượt thử lại.'),
  'no-redirects': L('A sensible setting for webhooks, but this host does not redirect: `curl` shows a plain 200. The very first connection already goes inside.', 'Đây là thiết lập hợp lý cho webhook, nhưng host này không redirect: `curl` cho thấy mã 200 bình thường. Ngay kết nối đầu tiên đã đi vào trong.'),
  imdsv2: L('Do it anyway: it protects the credentials of the instance. But it guards one service on one address, and the build agent is somewhere else.', 'Dù sao cũng nên làm: nó bảo vệ thông tin xác thực của instance. Nhưng nó chỉ canh một dịch vụ ở một địa chỉ, còn build agent nằm chỗ khác.'),
  'both-families': L('You found the cause, and this host is now refused. But the check still hands a **name** to the HTTP client, which looks it up again. `flip.attacker.example` gives a public answer to the first question and an inside one to the second.', 'Bạn đã tìm ra nguyên nhân, và host này giờ bị từ chối. Nhưng bước kiểm tra vẫn đưa một cái **tên** cho HTTP client, và client lại phân giải lần nữa. `flip.attacker.example` trả lời công khai cho câu hỏi đầu và trả lời địa chỉ nội bộ cho câu hỏi sau.'),
  'at-connect': L('Right. The rule now sees the address the socket is going to use: whichever family won, whichever lookup it came from. There is no gap left between looking and connecting, and the customer with IPv6 keeps receiving events.', 'Đúng. Giờ luật nhìn thấy đúng địa chỉ mà socket sắp dùng: bất kể họ địa chỉ nào thắng, bất kể nó tới từ lần phân giải nào. Không còn khoảng hở giữa lúc xem và lúc kết nối, và khách hàng dùng IPv6 vẫn nhận được sự kiện.'),
};

export const webhookInside: ChallengeDefinition = {
  brief: L(
    'Customers of the shop can register a webhook. Because the team knows about SSRF, the delivery service resolves the host and refuses every address that is not public. The ranges in the check are complete, and three reviews found nothing to complain about. This morning a penetration tester sent a screenshot: the "last response" box of a test webhook shows the status page of an internal build agent. The host in the URL is `hooks.tidy.example`, and the check says it is fine.',
    'Khách hàng của shop được đăng ký webhook. Vì đội biết về SSRF, dịch vụ gửi webhook phân giải host và từ chối mọi địa chỉ không công khai. Các dải địa chỉ trong bước kiểm tra đầy đủ, và ba lần review không tìm ra gì để phàn nàn. Sáng nay một người kiểm thử xâm nhập gửi ảnh chụp màn hình: ô "phản hồi gần nhất" của một webhook thử hiện trang trạng thái của một build agent nội bộ. Host trong URL là `hooks.tidy.example`, và bước kiểm tra nói rằng nó ổn.',
  ),
  objective: L('Neither this URL nor the three others the tester has ready gets inside, and both real customers keep receiving their events.', 'Cả URL này lẫn ba URL khác mà người kiểm thử có sẵn đều không vào được bên trong, và cả hai khách hàng thật vẫn nhận được sự kiện.'),
  symptom: () => traceOf(BROKEN, 'security-webhook-inside-symptom'),
  diagnostics: [
    { id: 'log', label: L('Log of the delivery service', 'Log của dịch vụ gửi webhook'), command: 'journalctl -u webhooks -o cat | grep hooks.tidy | tail -1', run: () => {
      const hop = deliver(BROKEN, HOOK).hops[0];
      const checked = hop && 'checked' in hop ? hop.checked : '';
      return `delivery=7c1e host=${hostOf(HOOK)} checked=${checked} class=${classify(checked ?? '')} verdict=allow status=200`;
    } },
    { id: 'curl', label: L('Does the host redirect?', 'Host có redirect không?'), command: 'curl -s -o /dev/null -w "%{http_code} %{redirect_url}\\n" --connect-to ::198.51.100.67: http://hooks.tidy.example:9000/status', run: () => (redirectOf(hostOf(HOOK)) ? `302 ${redirectOf(hostOf(HOOK)) ?? ''}` : '200 ') },
    { id: 'dig', label: L('What does DNS say, twice?', 'DNS nói gì, hỏi hai lần?'), command: `for i in 1 2; do dig +noall +answer ${hostOf(HOOK)}; done`, run: () => [0, 1].map((index) => `${hostOf(HOOK)}.  60  IN  A  ${(answersOf(hostOf(HOOK))[index] ?? answersOf(hostOf(HOOK)).at(-1))?.a ?? ''}`).join('\n') },
    { id: 'getent', label: L('What does the operating system hand to a client?', 'Hệ điều hành đưa gì cho một client?'), command: `getent ahosts ${hostOf(HOOK)} | grep STREAM`, run: () => answersOf(hostOf(HOOK)).flatMap((answer) => [answer.aaaa, answer.a]).filter((address): address is string => address !== undefined).map((address) => `${address.padEnd(20)} STREAM ${hostOf(HOOK)}`).join('\n') },
    { id: 'code', label: L('The check in the code', 'Bước kiểm tra trong mã'), command: "sed -n '18,29p' src/deliver.js", run: () => [
      'const { hostname } = new URL(hook.url);',
      BROKEN.families === 'a-only' ? 'const addresses = await dns.promises.resolve4(hostname);' : 'const addresses = await dns.promises.lookup(hostname, { all: true });',
      'if (addresses.some((ip) => !isPublic(ip))) throw new Refused(hostname);',
      '',
      'const response = await fetch(hook.url, {',
      "  method: 'POST', body,",
      `  redirect: '${BROKEN.followRedirects ? 'follow' : 'manual'}',`,
      '  signal: AbortSignal.timeout(5_000),',
      '});',
    ].join('\n') },
    { id: 'flow', label: L('Connections of the server at that minute', 'Các kết nối của server trong phút đó'), command: "grep ' 9000 ' flow-logs/webhooks-eni.log   # srcaddr dstaddr dstport protocol action", run: () => {
      const hop = deliver(BROKEN, HOOK).hops[0];
      return `fd00:3::21 ${hop && 'target' in hop ? hop.target ?? '-' : '-'} 9000 6 ACCEPT`;
    } },
  ],
  fixes: [
    { id: 'block-host', label: L('Put `hooks.tidy.example` on a deny list and suspend the account', 'Đưa `hooks.tidy.example` vào danh sách cấm và khoá tài khoản') },
    { id: 'no-redirects', label: L("Set `redirect: 'manual'` for all deliveries", "Đặt `redirect: 'manual'` cho mọi lần gửi") },
    { id: 'imdsv2', label: L('Require IMDSv2 on the instance', 'Bắt buộc IMDSv2 trên instance') },
    { id: 'both-families', label: L('Resolve A **and** AAAA records and refuse if any answer is not public, then call `fetch` as before', 'Phân giải cả bản ghi A **và** AAAA, từ chối nếu có câu trả lời nào không công khai, rồi gọi `fetch` như cũ') },
    { id: 'at-connect', label: L('Remove the separate lookup; give the HTTP client an agent that checks each address when it opens the socket', 'Bỏ lần phân giải riêng; giao cho HTTP client một agent kiểm tra từng địa chỉ ngay khi mở socket') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-webhook-inside-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-webhook-inside-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('The log shows the address that was checked. Which source shows the address that was used?', 'Log cho thấy địa chỉ đã được kiểm tra. Nguồn nào cho thấy địa chỉ đã được dùng?'),
    L('`dig` without a type asks one question. `getent` asks the way a program does. Compare the two answers with the name of the function in the code.', '`dig` không kèm loại bản ghi chỉ hỏi một câu. `getent` hỏi theo cách một chương trình hỏi. Hãy so hai câu trả lời với tên hàm trong mã.'),
    L('Two candidates refuse this host. Only one of them also refuses a name that answers differently the second time.', 'Có hai lựa chọn từ chối được host này. Chỉ một trong hai từ chối được cả cái tên trả lời khác đi ở lần hỏi thứ hai.'),
  ],
  solution: L(
    '`resolve4` asks for A records only. The host also had an AAAA record with an address from `fd00::/8`, the private range of IPv6, and the HTTP client asked the operating system, received both and preferred IPv6. The check and the connection looked at two different answers to two different questions. Reading both record types repairs this case and keeps the design flaw: a separate check always judges an earlier answer than the one that is used. So the rule belongs to the connection itself, as a dialer hook, an agent or a forward proxy, together with an egress rule for both address families. The network team had opened IPv6 inside the VPC in spring, and every list of private ranges written before that spring needed `fc00::/7`, `fe80::/10`, `::1` and `::` as well.',
    '`resolve4` chỉ hỏi bản ghi A. Host này còn có bản ghi AAAA với địa chỉ thuộc `fd00::/8`, dải private của IPv6, và HTTP client hỏi hệ điều hành, nhận cả hai rồi ưu tiên IPv6. Bước kiểm tra và kết nối nhìn vào hai câu trả lời khác nhau cho hai câu hỏi khác nhau. Đọc cả hai loại bản ghi sửa được trường hợp này nhưng giữ nguyên lỗi thiết kế: một bước kiểm tra tách rời luôn phán xét câu trả lời cũ hơn câu được dùng. Vì vậy luật phải thuộc về chính kết nối, dưới dạng một hook của dialer, một agent hay một forward proxy, cùng với luật egress cho cả hai họ địa chỉ. Đội mạng đã mở IPv6 trong VPC từ mùa xuân, và mọi danh sách dải private viết trước đó đều cần thêm `fc00::/7`, `fe80::/10`, `::1` và `::`.',
  ),
};
