import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import {
  ADDR,
  buildRequest,
  CERTS,
  createSim,
  curlVerbose,
  httpFetch,
  homeNetwork,
  opensslSClient,
  opensslX509,
  parseIp,
  say,
  SIM_NOW,
  TOKENS,
  type Certificate,
  type FetchResult,
  type Network,
} from '../../sim';
import { sessionLab } from './session-lab';
import { sessionScenario } from './session-scenarios';
import { silentHello } from './silent-hello';

const ip = (text: string) => parseIp(text) ?? 0;
const SHOP = 'shop.techverse.example';
const API = 'api.techverse.example';
const FULL_CHAIN = (leaf: Certificate) => [leaf, CERTS.intermediate];

const shopNetwork = (id: string, title: LocalizedText): Network => homeNetwork({ id, title, servers: ['web'], lanes: ['laptop', 'edge', 'internet', 'web'] });
const apiNetwork = (id: string, title: LocalizedText): Network => homeNetwork({ id, title, servers: ['api'], lanes: ['laptop', 'edge', 'internet', 'api'] });

const handshakeFacts = (result: FetchResult) => {
  const tls = result.tls;
  const check = tls && 'check' in tls ? tls.check : undefined;
  return {
    stage: result.stage,
    handshake: tls ? (tls.ok ? 'complete' : tls.reason === 'alert' ? tls.alert.name : 'network') : 'none',
    alertCode: tls && !tls.ok && tls.reason === 'alert' ? tls.alert.code : 0,
    chainOk: check?.chainOk ?? false,
    datesOk: check?.datesOk ?? false,
    nameOk: check?.nameOk ?? false,
    verified: Boolean(tls?.ok && tls.session.verified),
    status: result.response?.status ?? 0,
  };
};

// --- Visualization ---------------------------------------------------------------------

type HandshakeCase = 'valid' | 'expired' | 'mismatch';

function handshake(kind: HandshakeCase): Trace {
  const titles: Record<HandshakeCase, LocalizedText> = {
    valid: L('TLS 1.3 to shop.techverse.example', 'TLS 1.3 tới shop.techverse.example'),
    expired: L('An expired certificate', 'Chứng chỉ đã hết hạn'),
    mismatch: L('The certificate of another name', 'Chứng chỉ của một tên khác'),
  };
  const mismatch = kind === 'mismatch';
  const network = mismatch ? apiNetwork(`tls-${kind}`, titles[kind]) : shopNetwork(`tls-${kind}`, titles[kind]);
  const sim = createSim(network);
  const host = mismatch ? API : SHOP;
  const chain = FULL_CHAIN(kind === 'valid' ? CERTS.shopApi : kind === 'expired' ? CERTS.expired : CERTS.shopOnly);
  const result = httpFetch(sim, {
    client: 'laptop',
    serverIp: ip(mismatch ? ADDR.api : ADDR.web),
    scheme: 'https',
    host,
    request: mismatch ? buildRequest({ method: 'GET', path: '/health', host }) : buildRequest({ method: 'GET', path: '/products/42', host, token: TOKENS.customer }),
    tls: { chain },
    phases: true,
    close: kind !== 'valid',
  });
  const facts = handshakeFacts(result);
  if (result.stage === 'done') {
    return sim.build(
      {
        ok: true,
        code: 'handshake-complete',
        summary: say(
          'Handshake complete in one round trip: chain, dates and name all checked before the client’s Finished. The request and the {status} response then travelled as encrypted application data.',
          'Bắt tay xong trong một lượt đi về: chuỗi, thời hạn và tên đều được kiểm tra trước Finished của client. Sau đó yêu cầu và phản hồi {status} đi dưới dạng dữ liệu ứng dụng đã mã hoá.',
          { status: `${result.response?.status ?? ''} ${result.response?.reason ?? ''}` },
        ),
      },
      facts,
    );
  }
  const alert = result.tls && !result.tls.ok && result.tls.reason === 'alert' ? result.tls.alert : undefined;
  return sim.build(
    {
      ok: false,
      code: alert?.name ?? result.stage,
      summary:
        kind === 'expired'
          ? say('The client rejects the certificate: it expired on 2026-12-10, thirteen days ago. Fatal alert {name} ({code}); the request was never sent.', 'Client từ chối chứng chỉ: nó đã hết hạn ngày 2026-12-10, mười ba ngày trước. Alert fatal {name} ({code}); yêu cầu không bao giờ được gửi.', { name: alert?.name ?? '', code: alert?.code ?? 0 })
          : say('The client rejects the certificate: it is valid, but only for shop.techverse.example. Fatal alert {name} ({code}); the request was never sent.', 'Client từ chối chứng chỉ: nó hợp lệ, nhưng chỉ cho shop.techverse.example. Alert fatal {name} ({code}); yêu cầu không bao giờ được gửi.', { name: alert?.name ?? '', code: alert?.code ?? 0 }),
    },
    facts,
  );
}

// --- Lab: serve api.techverse.example over HTTPS ---------------------------------------------

const LAB_CERTS: Record<string, Certificate> = {
  'shop-only': CERTS.shopOnly,
  'shop-api': CERTS.shopApi,
  wildcard: CERTS.wildcard,
  expired: CERTS.expired,
  'self-signed': CERTS.selfSigned,
};

const labChain = (config: LabConfig): Certificate[] => {
  const leaf = LAB_CERTS[String(config.certificate)] ?? CERTS.shopOnly;
  return config.fullChain === true ? FULL_CHAIN(leaf) : [leaf];
};

const httpsLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('curl reaches https://api.techverse.example/health with no certificate error and gets 200 OK.', 'curl truy cập được https://api.techverse.example/health mà không có lỗi chứng chỉ và nhận 200 OK.'),
  brief: L(
    'You are moving the API to its own server, `api.techverse.example` (198.51.100.81). Choose which certificate nginx serves and whether it sends the **intermediate** along with it. Each run, the laptop runs `curl https://api.techverse.example/health`: a client with only the **Lighthouse Root CA** in its trust store, no browser cache, and today’s date, 2026-12-23. Watch the certificate check after the server’s flight: chain, name and dates must all pass before the client sends **Finished**.',
    'Bạn đang chuyển API sang máy chủ riêng, `api.techverse.example` (198.51.100.81). Hãy chọn chứng chỉ mà nginx phục vụ và có gửi kèm **chứng chỉ trung gian** hay không. Mỗi lần chạy, laptop gọi `curl https://api.techverse.example/health`: một client chỉ có **Lighthouse Root CA** trong trust store, không có bộ nhớ đệm của trình duyệt, và ngày hôm nay là 2026-12-23. Hãy theo dõi bước kiểm tra chứng chỉ sau lượt gửi của server: chuỗi, tên và thời hạn đều phải đạt trước khi client gửi **Finished**.',
  ),
  params: [
    {
      id: 'certificate',
      kind: 'select',
      label: L('Certificate installed', 'Chứng chỉ đang cài'),
      options: [
        { value: 'shop-only', label: L('SAN: shop.techverse.example', 'SAN: shop.techverse.example') },
        { value: 'shop-api', label: L('SAN: shop and api.techverse.example', 'SAN: shop và api.techverse.example') },
        { value: 'wildcard', label: L('SAN: *.techverse.example', 'SAN: *.techverse.example') },
        { value: 'expired', label: L('Last quarter’s certificate (until 2026-12-10)', 'Chứng chỉ quý trước (tới 2026-12-10)') },
        { value: 'self-signed', label: L('Self-signed (openssl req -x509)', 'Tự ký (openssl req -x509)') },
      ],
      default: 'shop-only',
    },
    {
      id: 'fullChain',
      kind: 'toggle',
      label: L('Send the intermediate too (full chain)', 'Gửi kèm chứng chỉ trung gian (full chain)'),
      help: L('nginx sends whatever the file in ssl_certificate contains: the leaf alone, or the leaf followed by Lighthouse Issuing CA 1.', 'nginx gửi đúng những gì có trong tệp ssl_certificate: chỉ chứng chỉ lá, hoặc chứng chỉ lá rồi tới Lighthouse Issuing CA 1.'),
      default: false,
    },
  ],
  simulate(config) {
    const sim = createSim(apiNetwork('https-lab', L('HTTPS for api.techverse.example', 'HTTPS cho api.techverse.example')));
    const chain = labChain(config);
    const result = httpFetch(sim, {
      client: 'laptop',
      serverIp: ip(ADDR.api),
      scheme: 'https',
      host: API,
      request: buildRequest({ method: 'GET', path: '/health', host: API, accept: '*/*' }),
      tls: { chain, client: { name: L('curl', 'curl') } },
      phases: true,
    });
    const facts = { ...handshakeFacts(result), certificate: String(config.certificate), sent: chain.length };
    const ok = result.stage === 'done' && facts.verified && facts.status === 200;
    const alert = result.tls && !result.tls.ok && result.tls.reason === 'alert' ? result.tls.alert : undefined;
    return sim.build(
      {
        ok,
        code: ok ? 'verified' : (alert?.name ?? result.stage),
        summary: ok
          ? say('Verified: chain to Lighthouse Root CA, dates valid, and api.techverse.example in the SAN. GET /health → {status}.', 'Đã xác minh: chuỗi tới Lighthouse Root CA, thời hạn hợp lệ, và api.techverse.example có trong SAN. GET /health → {status}.', { status: facts.status })
          : say('curl aborts the handshake with alert {name} ({code}). The request is never sent.', 'curl huỷ bắt tay với alert {name} ({code}). Yêu cầu không bao giờ được gửi.', { name: alert?.name ?? result.stage, code: alert?.code ?? 0 }),
      },
      facts,
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const sent = Number(facts.sent);
    return [
      {
        id: 'chain',
        label: L('The chain leads to a trusted root', 'Chuỗi dẫn tới một root tin cậy'),
        passed: facts.chainOk === true,
        detail: say('The server sent {n} certificate(s).', 'Server đã gửi {n} chứng chỉ.', { n: sent }),
      },
      { id: 'dates', label: L('Every certificate is inside its validity dates', 'Mọi chứng chỉ đều còn trong thời hạn'), passed: facts.datesOk === true },
      { id: 'name', label: L('api.techverse.example matches a SAN entry', 'api.techverse.example khớp một mục SAN'), passed: facts.nameOk === true },
      {
        id: 'handshake',
        label: L('The handshake completes and GET /health returns 200', 'Bắt tay hoàn tất và GET /health trả về 200'),
        passed: facts.handshake === 'complete' && facts.status === 200,
        detail: facts.handshake === 'complete' ? say('Status: {status}', 'Mã trạng thái: {status}', { status: Number(facts.status) }) : say('Alert: {alert}', 'Alert: {alert}', { alert: String(facts.handshake) }),
      },
    ];
  },
};

// --- Challenge: the missing intermediate ---------------------------------------------------------

const CERT_FILE = '/etc/nginx/tls/api.techverse.example.crt';

/** What nginx sends after each fix. The symptom: the leaf alone. */
const CHALLENGE_CHAINS: Record<string, Certificate[]> = {
  symptom: [CERTS.shopApi],
  'full-chain': FULL_CHAIN(CERTS.shopApi),
  renew: [CERTS.renewed],
  'add-san': [CERTS.shopApi],
  'disable-verify': [CERTS.shopApi],
};

const chainFor = (fix: string) => CHALLENGE_CHAINS[fix] ?? CHALLENGE_CHAINS.symptom ?? [CERTS.shopApi];

/** The phone with the shop app sits behind the home router; a desktop browser elsewhere on the internet. */
const challengeNetwork = (fix: string): Network =>
  homeNetwork({
    id: `certificate-trouble-${fix}`,
    title: L('Mobile app versus desktop browser', 'Ứng dụng di động và trình duyệt máy tính'),
    servers: ['api', 'outsider'],
    overrides: { laptop: { label: L('Phone: shop app', 'Điện thoại: ứng dụng cửa hàng') }, outsider: { label: L('Desktop browser', 'Trình duyệt máy tính') } },
    lanes: ['outsider', 'laptop', 'edge', 'internet', 'api'],
  });

function challengeRun(fix: string): { app: FetchResult; trace: Trace } {
  const sim = createSim(challengeNetwork(fix));
  const chain = chainFor(fix);
  const request = buildRequest({ method: 'GET', path: '/health', host: API });
  sim.phase(L('Desktop browser', 'Trình duyệt máy tính'));
  const browser = httpFetch(sim, {
    client: 'outsider',
    serverIp: ip(ADDR.api),
    scheme: 'https',
    host: API,
    request,
    tls: { chain, client: { name: L('The browser', 'Trình duyệt'), knownIntermediates: [CERTS.intermediate] } },
  });
  sim.phase(L('Mobile app', 'Ứng dụng di động'));
  const app = httpFetch(sim, {
    client: 'laptop',
    serverIp: ip(ADDR.api),
    scheme: 'https',
    host: API,
    request,
    tls: { chain, client: { name: L('The app', 'Ứng dụng'), insecure: fix === 'disable-verify' } },
  });
  const appFacts = handshakeFacts(app);
  const ok = app.stage === 'done' && appFacts.verified;
  const alert = app.tls && !app.tls.ok && app.tls.reason === 'alert' ? app.tls.alert : undefined;
  const summary = ok
    ? say('Both clients verify the chain on their own: the server now sends everything they need. GET /health → {status}.', 'Cả hai client đều tự xác minh được chuỗi: server giờ đã gửi đủ mọi thứ chúng cần. GET /health → {status}.', { status: app.response?.status ?? 0 })
    : fix === 'disable-verify'
      ? say('The app gets its 200 OK, but only because it no longer checks anything: it would accept an attacker’s certificate just the same. Not fixed.', 'Ứng dụng nhận được 200 OK, nhưng chỉ vì nó không còn kiểm tra gì nữa: nó cũng sẽ chấp nhận y như vậy chứng chỉ của kẻ tấn công. Chưa được khắc phục.')
      : say('The browser succeeds ({browser}), but the app aborts with alert {name} ({code}).', 'Trình duyệt thành công ({browser}), nhưng ứng dụng huỷ kết nối với alert {name} ({code}).', { browser: browser.response ? `${browser.response.status} ${browser.response.reason}` : browser.stage, name: alert?.name ?? app.stage, code: alert?.code ?? 0 });
  const trace = sim.build({ ok, code: ok ? 'verified' : fix === 'disable-verify' ? 'verification-disabled' : (alert?.name ?? app.stage), summary }, { ...appFacts, browser: browser.response?.status ?? 0 });
  return { app, trace };
}

const CHALLENGE_FEEDBACK: Record<string, LocalizedText> = {
  'full-chain': L(
    'nginx now sends the leaf followed by Lighthouse Issuing CA 1, so every client can build the chain to the root it already trusts, with or without a cache.',
    'nginx giờ gửi chứng chỉ lá rồi tới Lighthouse Issuing CA 1, nên mọi client đều dựng được chuỗi tới root mà chúng vốn tin cậy, dù có bộ nhớ đệm hay không.',
  ),
  renew: L(
    'The new certificate has fresh dates, but the dates were never the problem. It was deployed the same way, as a leaf without its intermediate, so the app fails exactly as before.',
    'Chứng chỉ mới có thời hạn mới, nhưng thời hạn chưa bao giờ là vấn đề. Nó được triển khai theo đúng cách cũ, chỉ có chứng chỉ lá mà không có chứng chỉ trung gian, nên ứng dụng vẫn lỗi y như trước.',
  ),
  'add-san': L(
    'api.techverse.example is already in the SAN list, as `openssl x509 … -ext subjectAltName` shows. A name problem would also break the browser, and it does not.',
    'api.techverse.example vốn đã có trong danh sách SAN, như `openssl x509 … -ext subjectAltName` cho thấy. Lỗi về tên cũng sẽ làm hỏng cả trình duyệt, mà trình duyệt thì không lỗi.',
  ),
  'disable-verify': L(
    'This hides the error instead of fixing it. With verification off, the app accepts any certificate, including one an attacker on café Wi-Fi presents, and sends tokens and orders straight to them. Never ship it.',
    'Cách này giấu lỗi chứ không sửa lỗi. Khi tắt kiểm tra, ứng dụng chấp nhận mọi chứng chỉ, kể cả chứng chỉ do kẻ tấn công trên Wi-Fi quán cà phê đưa ra, và gửi thẳng token cùng đơn hàng cho chúng. Tuyệt đối không phát hành như vậy.',
  ),
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `date -u` for an ISO time, with the weekday from Sakamoto's method. */
function dateOutput(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})Z$/.exec(iso);
  if (!match) return iso;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const offsets = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const y = month < 3 ? year - 1 : year;
  const weekday = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + (offsets[month - 1] ?? 0) + day) % 7;
  return `${WEEKDAYS[weekday] ?? ''} ${MONTHS[month - 1] ?? ''} ${String(day).padStart(2)} ${match[4] ?? ''} UTC ${year}`;
}

const certificateTrouble: ChallengeDefinition = {
  brief: L(
    'Yesterday api.techverse.example moved to its own nginx server. Since then the shop’s mobile app fails on every call with a certificate error, partner integrations using curl and Java fail too, and a few customers report a browser warning on the API’s status page. On the team’s desktop browsers everything looks fine.',
    'Hôm qua api.techverse.example được chuyển sang một máy chủ nginx riêng. Từ đó ứng dụng di động của cửa hàng lỗi chứng chỉ ở mọi lời gọi, các đối tác tích hợp bằng curl và Java cũng lỗi, và vài khách hàng báo trình duyệt cảnh báo trên trang trạng thái của API. Trên trình duyệt máy tính của cả nhóm thì mọi thứ vẫn bình thường.',
  ),
  objective: L('The mobile app reaches https://api.techverse.example with certificate verification on.', 'Ứng dụng di động truy cập được https://api.techverse.example khi vẫn bật kiểm tra chứng chỉ.'),
  symptom: () => challengeRun('symptom').trace,
  diagnostics: [
    {
      id: 's-client',
      label: L('Ask the server for its chain', 'Hỏi server chuỗi chứng chỉ của nó'),
      command: `openssl s_client -connect ${API}:443 -servername ${API}`,
      run: () => opensslSClient({ host: API, chain: chainFor('symptom') }),
    },
    {
      id: 's-client-untrusted',
      label: L('The same, with the intermediate a browser keeps cached', 'Như trên, kèm chứng chỉ trung gian mà trình duyệt lưu sẵn'),
      command: `openssl s_client -connect ${API}:443 -servername ${API} -untrusted lighthouse-issuing-ca-1.pem`,
      run: () => opensslSClient({ host: API, chain: chainFor('symptom'), untrusted: { file: 'lighthouse-issuing-ca-1.pem', certs: [CERTS.intermediate] } }),
    },
    {
      id: 'x509',
      label: L('Read the certificate file on the server', 'Đọc tệp chứng chỉ trên server'),
      command: `openssl x509 -in ${CERT_FILE} -noout -subject -issuer -dates -ext subjectAltName`,
      run: () => opensslX509(chainFor('symptom')[0] ?? CERTS.shopApi, CERT_FILE),
    },
    {
      id: 'count',
      label: L('Count the certificates in that file', 'Đếm số chứng chỉ trong tệp đó'),
      command: `grep -c "BEGIN CERTIFICATE" ${CERT_FILE}`,
      run: () => `$ grep -c "BEGIN CERTIFICATE" ${CERT_FILE}\n${chainFor('symptom').length}`,
    },
    {
      id: 'curl',
      label: L('Call the API like the app does', 'Gọi API giống như ứng dụng'),
      command: `curl -v https://${API}/health`,
      run: () => curlVerbose(challengeRun('symptom').app),
    },
    { id: 'date', label: L('Check the client’s clock', 'Kiểm tra đồng hồ của client'), command: 'date -u', run: () => `$ date -u\n${dateOutput(SIM_NOW)}` },
  ],
  fixes: [
    { id: 'renew', label: L('Renew the certificate', 'Gia hạn chứng chỉ') },
    { id: 'add-san', label: L('Reissue the certificate with api.techverse.example in the SAN', 'Cấp lại chứng chỉ với api.techverse.example trong SAN') },
    { id: 'full-chain', label: L('Serve the full chain: leaf followed by the intermediate', 'Phục vụ full chain: chứng chỉ lá rồi tới chứng chỉ trung gian') },
    { id: 'disable-verify', label: L('Turn off certificate verification in the app', 'Tắt kiểm tra chứng chỉ trong ứng dụng') },
  ],
  attempt(fixId) {
    const { trace } = challengeRun(fixId);
    return { solved: trace.outcome.ok, trace, feedback: CHALLENGE_FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The browser and the app see the same server, the same certificate and the same date. So the difference is in the clients: what does one have that the other lacks?', 'Trình duyệt và ứng dụng thấy cùng một server, cùng một chứng chỉ và cùng một ngày. Vậy khác biệt nằm ở client: bên này có gì mà bên kia không có?'),
    L('Read the “Certificate chain” section of `openssl s_client`: how many certificates did the server send, and who issued the last one?', 'Hãy đọc phần “Certificate chain” của `openssl s_client`: server đã gửi bao nhiêu chứng chỉ, và ai cấp chứng chỉ cuối cùng?'),
    L('`unable to get local issuer certificate` means no path to a trusted root. Browsers fill a missing intermediate from their cache or download it; curl, Java and mobile apps use only what the server sends.', '`unable to get local issuer certificate` nghĩa là không có đường tới một root tin cậy. Trình duyệt tự lấp chứng chỉ trung gian còn thiếu từ bộ nhớ đệm hoặc tải về; curl, Java và ứng dụng di động chỉ dùng những gì server gửi.'),
  ],
  solution: L(
    'The new server’s certificate file holds only the leaf, so nginx sends one certificate, issued by **Lighthouse Issuing CA 1**, and nothing that links it to **Lighthouse Root CA**. The certificate itself is fine: valid until Feb 8 2027 and listing `api.techverse.example`. Desktop browsers hide the mistake because they keep intermediates cached or fetch them, but the app, curl and Java build the chain only from what the server sends, fail with `unable to get local issuer certificate`, and abort with alert `unknown_ca` (48). `openssl s_client` shows it directly: one entry under “Certificate chain” and `Verify return code: 21 (unable to verify the first certificate)`. The fix is to put the leaf **followed by** the intermediate in the file nginx serves. Renewing changes the dates, not the chain; switching verification off hands every user to whoever can intercept them.',
    'Tệp chứng chỉ trên server mới chỉ chứa chứng chỉ lá, nên nginx chỉ gửi một chứng chỉ, do **Lighthouse Issuing CA 1** cấp, và không có gì nối nó với **Lighthouse Root CA**. Bản thân chứng chỉ không có vấn đề: còn hạn tới ngày 8/2/2027 và có `api.techverse.example`. Trình duyệt máy tính che giấu lỗi này vì chúng lưu sẵn chứng chỉ trung gian hoặc tự tải về, còn ứng dụng, curl và Java chỉ dựng chuỗi từ những gì server gửi, nên thất bại với `unable to get local issuer certificate` và huỷ kết nối bằng alert `unknown_ca` (48). `openssl s_client` cho thấy điều đó trực tiếp: chỉ một mục dưới “Certificate chain” và `Verify return code: 21 (unable to verify the first certificate)`. Cách sửa là đặt chứng chỉ lá **rồi tới** chứng chỉ trung gian vào tệp mà nginx phục vụ. Gia hạn chỉ đổi thời hạn, không đổi chuỗi; còn tắt kiểm tra thì giao mọi người dùng cho bất kỳ ai chặn được kết nối của họ.',
  ),
};

// --- Building ---------------------------------------------------------------------------------

export const content: BuildingContent = {
  units: {
    'networking.tls-lighthouse.certificates': theoryUnit({
      en: () => import('./lessons/certificates.en'),
      vi: () => import('./lessons/certificates.vi'),
    }),
    'networking.tls-lighthouse.tls-handshake': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The laptop opens https://shop.techverse.example. After the TCP handshake comes one TLS round trip: ClientHello in the clear, then the server’s flight, where everything after ServerHello is already encrypted. The client checks the certificate chain, the dates and the name before it sends its Finished. Open the inspector to see which fields an observer can read and which travel encrypted.',
        'Laptop mở https://shop.techverse.example. Sau bắt tay TCP là một lượt đi về của TLS: ClientHello ở dạng rõ, rồi lượt gửi của server, nơi mọi thứ sau ServerHello đều đã được mã hoá. Client kiểm tra chuỗi chứng chỉ, thời hạn và tên trước khi gửi Finished. Mở phần soi gói tin để xem trường nào người quan sát đọc được và trường nào đi ở dạng mã hoá.',
      ),
      scenarios: [
        { id: 'valid', label: L('Valid certificate', 'Chứng chỉ hợp lệ'), description: L('The handshake completes, then one encrypted request and response.', 'Bắt tay hoàn tất, rồi một yêu cầu và một phản hồi đã mã hoá.'), build: () => handshake('valid') },
        { id: 'expired', label: L('Expired certificate', 'Chứng chỉ hết hạn'), description: L('The server still sends last quarter’s certificate: alert 45.', 'Server vẫn gửi chứng chỉ của quý trước: alert 45.'), build: () => handshake('expired') },
        { id: 'mismatch', label: L('Hostname mismatch', 'Sai tên máy chủ'), description: L('api.techverse.example presents a certificate for shop only: alert 42.', 'api.techverse.example đưa ra chứng chỉ chỉ dành cho shop: alert 42.'), build: () => handshake('mismatch') },
      ],
    },
    'networking.tls-lighthouse.https-lab': { kind: 'lab', lab: httpsLab },
    'networking.tls-lighthouse.certificate-trouble': { kind: 'challenge', challenge: certificateTrouble },
    'networking.tls-lighthouse.keys-and-sessions': theoryUnit({
      en: () => import('./lessons/keys-and-sessions.en'),
      vi: () => import('./lessons/keys-and-sessions.vi'),
    }),
    'networking.tls-lighthouse.session-resumption': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The same browser visits shop.example three times. First with a complete handshake, then with a ticket from the first visit, and last with data sent before the handshake is done. The key schedule panel shows what each key is made of, and that decides what an attacker can do with a recording.',
        'Cùng một trình duyệt vào shop.example ba lần. Lần đầu với handshake đầy đủ, lần hai với ticket từ lần trước, và lần cuối với dữ liệu gửi đi trước khi handshake xong. Bảng lịch trình khoá cho thấy mỗi khoá được tạo từ gì, và điều đó quyết định kẻ tấn công làm được gì với một bản ghi.',
      ),
      scenarios: [
        { id: 'full', label: L('First visit', 'Lần đầu'), description: L('Fresh keys, a certificate, and a ticket for next time.', 'Khoá mới, một chứng chỉ, và một ticket cho lần sau.'), build: () => sessionScenario('full') },
        { id: 'resumed', label: L('Resumption', 'Nối lại phiên'), description: L('PSK plus a new key exchange, without a certificate.', 'PSK cộng với trao đổi khoá mới, không cần chứng chỉ.'), build: () => sessionScenario('resumed') },
        { id: 'replay', label: L('0-RTT, replayed', '0-RTT, bị gửi lại'), description: L('An attacker copies the first flight and an order is placed twice.', 'Kẻ tấn công sao chép lượt gửi đầu và một đơn hàng bị đặt hai lần.'), build: () => sessionScenario('replay') },
      ],
    },
    'networking.tls-lighthouse.session-ticket-lab': { kind: 'lab', lab: sessionLab },
    'networking.tls-lighthouse.the-oversized-hello': { kind: 'challenge', challenge: silentHello },
  },
};
