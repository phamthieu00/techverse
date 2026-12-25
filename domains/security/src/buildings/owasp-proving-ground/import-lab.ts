import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { fetcherStage, fetchUrl, hostOf, METADATA, METADATA_PATH, VERDICT_TEXT, type Defence, type Fetch } from './fetcher';

/**
 * Lab: sellers paste the URL of a product photo. Let every honest shop work,
 * keep the importer out of the internal network, and make sure that a second
 * fetcher written next year without any check does little harm.
 */

const HONEST = ['https://images.partner.example/p/1.jpg', 'https://photos.seller.example/42.jpg', 'https://img.seller.example/42.jpg'];

const ATTACKS: { url: string; how: [string, string] }[] = [
  { url: `http://${METADATA}${METADATA_PATH}`, how: ['the metadata address', 'địa chỉ metadata'] },
  { url: `http://2852039166${METADATA_PATH}`, how: ['the same address as one number', 'cùng địa chỉ, viết thành một số'] },
  { url: 'http://10.0.7.15:9000/', how: ['an internal page', 'một trang nội bộ'] },
  { url: 'http://127.0.0.1:8081/debug', how: ['the server itself', 'chính server đó'] },
  { url: 'http://go.attacker.example/1.jpg', how: ['a redirect inside', 'một redirect vào trong'] },
  { url: 'http://flip.attacker.example/1.jpg', how: ['a name that changes its answer', 'một tên đổi câu trả lời'] },
  { url: 'http://hooks.tidy.example/1.jpg', how: ['an inside IPv6 address', 'một địa chỉ IPv6 nội bộ'] },
];

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

const read = (config: LabConfig): Defence => ({
  names: pick(config.names, ['none', 'deny-list', 'allow-list'] as const, 'deny-list'),
  address: pick(config.address, ['none', 'before', 'connect'] as const, 'none'),
  families: 'both',
  followRedirects: config.redirects !== 'refuse',
  egress: pick(config.egress, ['open', 'database-and-internet', 'internet-only'] as const, 'open'),
  imds: pick(config.imds, ['v1-allowed', 'v2-required', 'disabled'] as const, 'v1-allowed'),
});

const verdictRow = (label: string, result: Fetch, bad: boolean): [string, (typeof VERDICT_TEXT)[keyof typeof VERDICT_TEXT], boolean] => [label, VERDICT_TEXT[result.verdict], bad];

export const photoImporterLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Every honest seller can import and save photos, no URL leads the importer inside, and a fetcher without any check would still get neither credentials nor internal pages.', 'Mọi người bán tử tế đều nhập và lưu được ảnh, không URL nào dẫn importer vào bên trong, và một dịch vụ tải không có bước kiểm tra nào cũng không lấy được thông tin xác thực hay trang nội bộ.'),
  brief: L(
    `The marketplace lets sellers paste the URL of a photo. The importer runs on an EC2 instance, fetches the photo, and stores it: the row goes to \`orders-db\` (10.0.5.10), the file to S3 with the credentials of the **instance role**. Sellers host their photos wherever they like, some behind a CDN that answers with a redirect. Today there is a list of forbidden strings. Each run tries ${HONEST.length} honest URLs and ${ATTACKS.length} hostile ones, then repeats the hostile ones with a **second fetcher** that somebody will write next year and that contains no check at all.`,
    `Sàn thương mại cho người bán dán URL của một tấm ảnh. Importer chạy trên một EC2 instance, tải ảnh rồi lưu: dòng dữ liệu vào \`orders-db\` (10.0.5.10), tệp vào S3 bằng thông tin xác thực của **instance role**. Người bán để ảnh ở bất cứ đâu họ muốn, một số nằm sau CDN trả về redirect. Hiện tại có một danh sách chuỗi bị cấm. Mỗi lần chạy thử ${HONEST.length} URL tử tế và ${ATTACKS.length} URL thù địch, rồi lặp lại các URL thù địch với một **dịch vụ tải thứ hai** mà năm sau ai đó sẽ viết và không có bước kiểm tra nào.`,
  ),
  params: [
    { id: 'names', kind: 'select', label: L('Rule about the URL', 'Luật về URL'), options: [{ value: 'none', label: L('none', 'không có') }, { value: 'deny-list', label: L('refuse a list of known bad strings', 'từ chối danh sách các chuỗi xấu đã biết') }, { value: 'allow-list', label: L('accept only the contracted image partners', 'chỉ nhận các đối tác ảnh đã ký hợp đồng') }], default: 'deny-list' },
    { id: 'address', kind: 'select', label: L('Rule about the address', 'Luật về địa chỉ'), options: [{ value: 'none', label: L('none', 'không có') }, { value: 'before', label: L('resolve and check, then call the HTTP client', 'phân giải và kiểm tra, rồi gọi HTTP client') }, { value: 'connect', label: L('check every address at the moment the socket is opened', 'kiểm tra mọi địa chỉ ngay lúc mở socket') }], default: 'none' },
    { id: 'redirects', kind: 'select', label: L('Redirects', 'Redirect'), options: [{ value: 'follow', label: L('follow, up to five', 'đi theo, tối đa năm lần') }, { value: 'refuse', label: L('do not follow', 'không đi theo') }], default: 'follow' },
    { id: 'egress', kind: 'select', label: L('Security group, outbound', 'Security group, chiều ra'), options: [{ value: 'open', label: L('everything', 'mọi nơi') }, { value: 'database-and-internet', label: L('orders-db and the internet, no other private address', 'orders-db và internet, không địa chỉ private nào khác') }, { value: 'internet-only', label: L('the internet, no private address at all', 'internet, không một địa chỉ private nào') }], default: 'open' },
    { id: 'imds', kind: 'select', label: L('Instance metadata service', 'Dịch vụ metadata của instance'), options: [{ value: 'v1-allowed', label: L('v1 and v2 (HttpTokens=optional)', 'v1 và v2 (HttpTokens=optional)') }, { value: 'v2-required', label: L('v2 only (HttpTokens=required)', 'chỉ v2 (HttpTokens=required)') }, { value: 'disabled', label: L('switched off (HttpEndpoint=disabled)', 'tắt hẳn (HttpEndpoint=disabled)') }], default: 'v1-allowed' },
  ],
  simulate(config): Trace {
    const defence = read(config);
    const honest = HONEST.map((url) => ({ url, result: fetchUrl(defence, url) }));
    const attacks = ATTACKS.map((attack) => ({ ...attack, result: fetchUrl(defence, attack.url) }));
    const naked = ATTACKS.map((attack) => ({ ...attack, result: fetchUrl({ ...defence, names: 'none', address: 'none', followRedirects: true }, attack.url) }));
    const imported = honest.filter(({ result }) => result.verdict === 'fetched').length;
    const saved = defence.imds !== 'disabled' && defence.egress !== 'internet-only';
    const inside = attacks.filter(({ result }) => result.touchedInside !== undefined);
    const credentials = naked.filter(({ result }) => result.leaked === 'credentials').length;
    // The server's own loopback is out of reach for any network rule.
    const pages = naked.filter(({ result }) => result.leaked === 'internal-page' && result.touchedInside !== '127.0.0.1').length;

    const t = traceBuilder({ id: 'security-photo-importer-lab', title: L('Ten URLs, twice', 'Mười URL, hai lượt'), ...fetcherStage(['user', 'importer', 'outside', 'detour', 'inside', 'imds', 'db']) });
    t.phase(L('Honest sellers', 'Người bán tử tế'));
    t.hop('importer', 'outside', { status: imported === HONEST.length ? 'success' : 'error', title: say('{n} of {m} photos fetched', 'Tải được {n} trên {m} ảnh', { n: imported, m: HONEST.length }), detail: imported === HONEST.length ? L('Including the one behind a CDN that answers with a redirect.', 'Kể cả tấm nằm sau CDN trả về redirect.') : defence.names === 'allow-list' ? L('An allow-list is the best rule when you know the destinations. Here every seller brings a new one.', 'Allow-list là luật tốt nhất khi bạn biết trước các đích đến. Ở đây mỗi người bán lại mang tới một đích mới.') : L('A real CDN redirects too. Refusing all redirects refuses honest customers.', 'CDN thật cũng redirect. Từ chối mọi redirect là từ chối luôn khách hàng tử tế.'), state: [facts('honest', 'importer', L('Honest URLs', 'URL tử tế'), honest.map(({ url, result }) => verdictRow(hostOf(url), result, result.verdict !== 'fetched')))] });
    t.hop('importer', 'db', { status: saved ? 'success' : 'error', title: saved ? L('Row and file are saved', 'Dòng dữ liệu và tệp đã lưu') : defence.egress === 'internet-only' ? same('connect ETIMEDOUT 10.0.5.10:5432') : L('No credentials for S3', 'Không có thông tin xác thực cho S3'), detail: saved ? L('The database answers and the instance role signs the upload.', 'Database trả lời và instance role ký cho việc tải lên.') : defence.egress === 'internet-only' ? L('The database has a private address as well. An egress rule has to name what the service needs.', 'Database cũng có địa chỉ private. Luật egress phải nêu tên những gì dịch vụ cần.') : L('The importer itself gets its role credentials from the metadata service. Switched off, it protects nobody and stops the upload.', 'Chính importer cũng lấy thông tin xác thực của role từ dịch vụ metadata. Tắt đi thì việc tải lên dừng hẳn.') });
    t.phase(L('Hostile URLs', 'URL thù địch'));
    const first = inside[0]?.result;
    t.hop('importer', first ? (first.touchedInside === METADATA ? 'imds' : 'inside') : 'detour', { status: inside.length === 0 ? 'success' : 'error', title: inside.length === 0 ? L('No request goes inside', 'Không request nào đi vào trong') : say('{n} of {m} reach something inside', '{n} trên {m} chạm tới thứ bên trong', { n: inside.length, m: ATTACKS.length }), detail: defence.address === 'before' ? L('The check looks at one lookup of one name. The client looks the name up again, and goes wherever a redirect sends it.', 'Bước kiểm tra xem một lần phân giải của một tên. Client phân giải lại tên đó, và đi tới bất cứ đâu redirect dẫn tới.') : defence.address === 'connect' ? L('Spelling, redirect, second lookup, IPv6: all of them end in a socket, and the socket is where the rule sits.', 'Cách viết, redirect, lần phân giải thứ hai, IPv6: tất cả đều kết thúc ở một socket, và luật nằm đúng ở socket.') : L('A rule about text cannot see where the connection will end.', 'Luật về văn bản không thấy được kết nối sẽ kết thúc ở đâu.'), state: [facts('attacks', 'importer', L('Hostile URLs', 'URL thù địch'), attacks.map(({ how, result }) => [L(how[0], how[1]), VERDICT_TEXT[result.verdict], result.touchedInside !== undefined]))] });
    t.phase(L('Next year: a fetcher without checks', 'Năm sau: một dịch vụ tải không kiểm tra gì'));
    t.hop('importer', 'imds', { status: credentials === 0 ? 'success' : 'error', title: credentials === 0 ? L('No credentials come back', 'Không lấy được thông tin xác thực') : L('The role credentials leave the building', 'Thông tin xác thực của role lọt ra ngoài'), detail: defence.imds === 'v2-required' ? L('IMDSv2 wants a token from a `PUT` with a special header. A borrowed `GET` cannot do that.', 'IMDSv2 đòi một token lấy bằng `PUT` với header đặc biệt. Một `GET` mượn tay thì không làm được.') : defence.imds === 'disabled' ? L('Nothing answers any more.', 'Không còn gì trả lời nữa.') : L('A security group does not filter traffic to the metadata service, so no egress rule helps here.', 'Security group không lọc lưu lượng tới dịch vụ metadata, nên không luật egress nào giúp được ở đây.') });
    t.hop('importer', 'inside', { status: pages === 0 ? 'success' : 'error', title: pages === 0 ? L('The build agent is out of reach', 'Không với tới build agent') : L('The build agent answers', 'Build agent trả lời'), detail: pages === 0 ? L('The network allows what the service needs, and this is not on the list.', 'Mạng chỉ cho phép những gì dịch vụ cần, và thứ này không có trong đó.') : L('The network trusts every request from this server, whoever caused it.', 'Mạng tin mọi request từ server này, bất kể ai gây ra nó.') });
    const ok = imported === HONEST.length && saved && inside.length === 0 && credentials === 0 && pages === 0;
    return t.build(
      { ok, code: ok ? 'contained' : 'exposed', summary: ok ? L('One rule at the socket, one in the network, one at the metadata service. Each covers the day another one is missing.', 'Một luật ở socket, một ở mạng, một ở dịch vụ metadata. Mỗi cái che cho ngày mà cái khác bị thiếu.') : L('Either a seller is turned away, or a URL still leads somewhere it must not.', 'Hoặc có người bán bị từ chối, hoặc một URL vẫn dẫn tới nơi không được phép.') },
      { imported, saved, inside: inside.length, credentials, pages },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    return [
      { id: 'sellers', label: L('All three honest photos are fetched, the redirected one included', 'Tải được cả ba ảnh tử tế, kể cả ảnh bị redirect'), passed: f.imported === HONEST.length },
      { id: 'saved', label: L('The importer can still save to orders-db and S3', 'Importer vẫn lưu được vào orders-db và S3'), passed: f.saved === true },
      { id: 'attacks', label: L('None of the hostile URLs reaches an inside address', 'Không URL thù địch nào chạm tới địa chỉ bên trong'), passed: f.inside === 0 },
      { id: 'credentials', label: L('Without any check in the code, no credentials are lost', 'Dù mã không kiểm tra gì, thông tin xác thực vẫn không mất'), passed: f.credentials === 0 },
      { id: 'pages', label: L('Without any check in the code, no other internal server answers', 'Dù mã không kiểm tra gì, không server nội bộ nào khác trả lời'), passed: f.pages === 0 },
    ];
  },
};
