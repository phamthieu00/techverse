import { L, same, type LocalizedText } from '@techverse/i18n';
import {
  traceBuilder,
  type Label,
  type LabCheckResult,
  type LabConfig,
  type LabDefinition,
  type Packet,
  type StatePanel,
  type Trace,
  type TraceLink,
  type TraceNode,
} from '@techverse/lab-engine';

/**
 * A toy JWT verifier in front of an orders API. The learner configures which
 * algorithms it accepts, whether it checks the time claims, how much clock
 * skew it tolerates and which audience it expects; six test tokens are then
 * sent through it. The rules follow RFC 7519 (exp, nbf, aud, iss) and the
 * JWT best-current-practice in RFC 8725 (an algorithm allow-list chosen by the
 * verifier, never by the token).
 *
 * Nothing here signs or verifies anything for real: each token records who
 * produced its signature, and the verifier decides from that what a real
 * library would conclude.
 */

const ISSUER = 'https://auth.example.com/';
export const AUDIENCE = 'https://api.example.com';
const OTHER_AUDIENCE = 'https://billing.example.com';
const KEY_ID = '2026-11-a';
/** The API's clock: 2026-12-23 08:04:10 UTC, in Unix seconds. */
export const NOW = 1798013050;

export type Alg = 'RS256' | 'HS256' | 'none';
/** Who produced the signature on a test token. */
type Signer = 'idp-private-key' | 'public-key-as-hmac-secret' | 'nobody';

export interface TestToken {
  id: string;
  label: LocalizedText;
  story: LocalizedText;
  alg: Alg;
  signer: Signer;
  iss: string;
  aud: string;
  sub: string;
  roles: string[];
  iat: number;
  nbf?: number;
  exp: number;
  expect: 'accepted' | 'rejected';
}

export const TOKENS: TestToken[] = [
  {
    id: 'fresh',
    label: L('A fresh token', 'Một token còn mới'),
    story: L('Issued four minutes ago by the identity provider for this API. It must be accepted.', 'Được identity provider phát hành bốn phút trước cho chính API này. Nó phải được chấp nhận.'),
    alg: 'RS256',
    signer: 'idp-private-key',
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'user_8f3a21',
    roles: ['support'],
    iat: NOW - 250,
    exp: NOW + 650,
    expect: 'accepted',
  },
  {
    id: 'expired',
    label: L('An expired token', 'Một token đã hết hạn'),
    story: L('Genuine, but its exp passed four minutes ago. A client that kept it in local storage is replaying it.', 'Token thật, nhưng exp của nó đã qua bốn phút. Một client cất nó trong local storage đang gửi lại nó.'),
    alg: 'RS256',
    signer: 'idp-private-key',
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'user_8f3a21',
    roles: ['support'],
    iat: NOW - 1140,
    exp: NOW - 240,
    expect: 'rejected',
  },
  {
    id: 'skewed',
    label: L('A token from a fast clock', 'Một token từ một đồng hồ chạy nhanh'),
    story: L('Genuine and just issued, but by an identity-provider node whose clock runs 25 seconds ahead, so its nbf is 25 seconds in the API\'s future. It must be accepted.', 'Token thật và vừa được phát hành, nhưng bởi một node identity provider có đồng hồ chạy nhanh 25 giây, nên nbf của nó nằm ở tương lai 25 giây theo đồng hồ của API. Nó phải được chấp nhận.'),
    alg: 'RS256',
    signer: 'idp-private-key',
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'user_2b77e0',
    roles: ['finance'],
    iat: NOW + 25,
    nbf: NOW + 25,
    exp: NOW + 925,
    expect: 'accepted',
  },
  {
    id: 'other-audience',
    label: L('A token for another API', 'Một token dành cho API khác'),
    story: L('Genuine, signed by the same identity provider, but issued to the billing API. If it is accepted here, any service that receives a token can replay it against every other service.', 'Token thật, cùng identity provider ký, nhưng được phát hành cho API billing. Nếu nó được chấp nhận ở đây, bất kỳ service nào nhận được token cũng có thể đem nó dùng lại với mọi service khác.'),
    alg: 'RS256',
    signer: 'idp-private-key',
    iss: ISSUER,
    aud: OTHER_AUDIENCE,
    sub: 'svc_billing',
    roles: ['billing'],
    iat: NOW - 60,
    exp: NOW + 840,
    expect: 'rejected',
  },
  {
    id: 'alg-none',
    label: L('An unsigned token', 'Một token không có chữ ký'),
    story: L('Hand-written by an attacker: header alg "none", an empty signature, and roles ["admin"]. RFC 7519 defines "none" for contexts where integrity is guaranteed some other way; a bearer token is never such a context.', 'Do kẻ tấn công tự viết tay: header alg "none", chữ ký rỗng, và roles ["admin"]. RFC 7519 định nghĩa "none" cho các ngữ cảnh mà tính toàn vẹn đã được bảo đảm bằng cách khác; bearer token không bao giờ thuộc ngữ cảnh đó.'),
    alg: 'none',
    signer: 'nobody',
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'user_8f3a21',
    roles: ['admin'],
    iat: NOW - 30,
    exp: NOW + 870,
    expect: 'rejected',
  },
  {
    id: 'hs256-confusion',
    label: L('An HS256 token made with the public key', 'Một token HS256 tạo bằng khoá công khai'),
    story: L('The attacker downloaded the issuer\'s RSA public key from its JWKS endpoint, as anyone may, and used it as an HMAC secret. A verifier that accepts HS256 and passes it the same key material computes the same HMAC: the classic algorithm-confusion flaw.', 'Kẻ tấn công tải khoá công khai RSA của issuer từ endpoint JWKS, việc mà ai cũng làm được, rồi dùng nó làm secret cho HMAC. Bộ kiểm tra nào chấp nhận HS256 và đưa vào đúng khối khoá đó sẽ tính ra cùng một HMAC: lỗi nhầm lẫn thuật toán (algorithm confusion) kinh điển.'),
    alg: 'HS256',
    signer: 'public-key-as-hmac-secret',
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'user_8f3a21',
    roles: ['admin'],
    iat: NOW - 30,
    exp: NOW + 870,
    expect: 'rejected',
  },
];

// --- The verifier ----------------------------------------------------------------

export type AlgorithmMode = 'from-header' | 'rs256-hs256' | 'rs256';

export interface VerifierConfig {
  algorithms: AlgorithmMode;
  checkTime: boolean;
  /** Clock-skew leeway, in seconds. */
  leeway: number;
  /** Expected audience; empty means the check is skipped. */
  audience: string;
}

export type Rejection = 'alg-not-allowed' | 'bad-signature' | 'expired' | 'not-yet-valid' | 'wrong-issuer' | 'wrong-audience';

interface CheckLine {
  claim: string;
  value: Label;
  verdict: 'pass' | 'fail' | 'skipped';
}

export interface Verification {
  accepted: boolean;
  reason?: Rejection;
  lines: CheckLine[];
}

const ALLOWED: Record<AlgorithmMode, readonly Alg[]> = {
  'from-header': ['RS256', 'HS256', 'none'],
  'rs256-hs256': ['RS256', 'HS256'],
  rs256: ['RS256'],
};

/** Verifies in the order a careful library does: algorithm, signature, then the claims. */
export function verify(token: TestToken, config: VerifierConfig): Verification {
  const lines: CheckLine[] = [];
  const fail = (reason: Rejection): Verification => ({ accepted: false, reason, lines });

  const algOk = ALLOWED[config.algorithms].includes(token.alg);
  lines.push({ claim: 'alg', value: config.algorithms === 'from-header' ? L(`${token.alg} (taken from the token header)`, `${token.alg} (lấy từ header của token)`) : `${token.alg} (allow-list ${ALLOWED[config.algorithms].join(', ')})`, verdict: algOk ? 'pass' : 'fail' });
  if (!algOk) return fail('alg-not-allowed');

  // The verifier holds one key for kid 2026-11-a: the issuer's RSA public key.
  const signatureOk =
    token.alg === 'none' ? true : token.alg === 'RS256' ? token.signer === 'idp-private-key' : token.signer === 'public-key-as-hmac-secret';
  const how =
    token.alg === 'none'
      ? L('no signature to check', 'không có chữ ký để kiểm tra')
      : token.alg === 'RS256'
        ? L(`RSA verify with public key ${KEY_ID}`, `xác minh RSA bằng public key ${KEY_ID}`)
        : L(`HMAC-SHA256 keyed with the bytes of public key ${KEY_ID}`, `HMAC-SHA256 với khoá là các byte của public key ${KEY_ID}`);
  lines.push({ claim: 'signature', value: how, verdict: signatureOk ? 'pass' : 'fail' });
  if (!signatureOk) return fail('bad-signature');

  const leeway = Math.max(0, Math.round(config.leeway));
  if (config.checkTime) {
    const expOk = NOW < token.exp + leeway;
    lines.push({ claim: 'exp', value: `now ${NOW} < exp ${token.exp} + ${leeway} s`, verdict: expOk ? 'pass' : 'fail' });
    if (!expOk) return fail('expired');
    if (token.nbf !== undefined) {
      const nbfOk = NOW + leeway >= token.nbf;
      lines.push({ claim: 'nbf', value: `now ${NOW} + ${leeway} s ≥ nbf ${token.nbf}`, verdict: nbfOk ? 'pass' : 'fail' });
      if (!nbfOk) return fail('not-yet-valid');
    }
  } else {
    lines.push({ claim: 'exp', value: L(`${token.exp} (not checked)`, `${token.exp} (không kiểm tra)`), verdict: 'skipped' });
  }

  const issOk = token.iss === ISSUER;
  lines.push({ claim: 'iss', value: `${token.iss} = ${ISSUER}`, verdict: issOk ? 'pass' : 'fail' });
  if (!issOk) return fail('wrong-issuer');

  const expected = config.audience.trim();
  if (expected === '') {
    lines.push({ claim: 'aud', value: L(`${token.aud} (not checked)`, `${token.aud} (không kiểm tra)`), verdict: 'skipped' });
  } else {
    const audOk = token.aud === expected;
    lines.push({ claim: 'aud', value: `${token.aud} = ${expected}`, verdict: audOk ? 'pass' : 'fail' });
    if (!audOk) return fail('wrong-audience');
  }
  return { accepted: true, lines };
}

const REASON_TEXT: Record<Rejection, LocalizedText> = {
  'alg-not-allowed': L('algorithm not on the allow-list', 'thuật toán không nằm trong allow-list'),
  'bad-signature': L('signature does not verify', 'chữ ký không hợp lệ'),
  expired: L('token expired', 'token đã hết hạn'),
  'not-yet-valid': L('token not valid yet (nbf)', 'token chưa tới lúc có hiệu lực (nbf)'),
  'wrong-issuer': L('unknown issuer', 'issuer không được tin cậy'),
  'wrong-audience': L('token issued for another audience', 'token được phát hành cho audience khác'),
};

/** RFC 6750 error_description values, as a gateway would send them. */
const REASON_HEADER: Record<Rejection, string> = {
  'alg-not-allowed': 'unsupported alg',
  'bad-signature': 'invalid signature',
  expired: 'token expired',
  'not-yet-valid': 'token not yet valid',
  'wrong-issuer': 'unknown issuer',
  'wrong-audience': 'invalid audience',
};

// --- Trace -----------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Test client', 'Client kiểm thử'), caption: 'curl', position: { x: 0, y: 120 } },
  { id: 'gateway', kind: 'loadbalancer', label: same('API gateway'), caption: 'api.example.com:443', position: { x: 220, y: 120 } },
  { id: 'verifier', kind: 'service', label: L('JWT verifier', 'Bộ kiểm tra JWT'), caption: `JWKS kid ${KEY_ID}`, position: { x: 440, y: 0 } },
  { id: 'service', kind: 'server', label: L('Orders service', 'Service đơn hàng'), caption: 'orders-svc:8080', position: { x: 440, y: 240 } },
];

const LINKS: TraceLink[] = [
  { id: 'client-gateway', a: 'client', b: 'gateway', label: 'HTTPS' },
  { id: 'gateway-verifier', a: 'gateway', b: 'verifier', label: L('verify', 'kiểm tra'), logical: true },
  { id: 'gateway-service', a: 'gateway', b: 'service', label: 'HTTP', logical: true },
];

const VERDICT_MARK: Record<CheckLine['verdict'], string> = { pass: '✓', fail: '✗', skipped: '—' };

function tokenPacket(token: TestToken): Packet {
  return {
    id: `token-${token.id}`,
    summary: `JWT alg=${token.alg} sub=${token.sub} aud=${token.aud}`,
    tone: 'control',
    layers: [
      {
        name: 'JWT header',
        summary: token.alg === 'none' ? '{"alg":"none","typ":"JWT"}' : `{"alg":"${token.alg}","typ":"JWT","kid":"${KEY_ID}"}`,
        fields: [
          { name: 'alg', value: token.alg, note: L('Chosen by whoever made the token. A verifier that obeys it lets the attacker pick how the token is checked.', 'Do người tạo token chọn. Bộ kiểm tra nào làm theo nó là để kẻ tấn công chọn cách token được kiểm tra.') },
          { name: 'typ', value: 'JWT' },
        ],
      },
      {
        name: 'JWT payload',
        summary: `iss, sub, aud, iat${token.nbf !== undefined ? ', nbf' : ''}, exp, roles`,
        fields: [
          { name: 'iss', value: token.iss },
          { name: 'sub', value: token.sub },
          { name: 'aud', value: token.aud },
          { name: 'iat', value: String(token.iat) },
          ...(token.nbf !== undefined ? [{ name: 'nbf', value: String(token.nbf), note: L('Not before: the token must not be accepted until this time.', 'Not before: token không được chấp nhận trước thời điểm này.') }] : []),
          { name: 'exp', value: String(token.exp), note: L(`The API's clock reads ${NOW}.`, `Đồng hồ của API đang chỉ ${NOW}.`) },
          { name: 'roles', value: JSON.stringify(token.roles) },
        ],
      },
      {
        name: 'JWT signature',
        summary: token.alg === 'none' ? 'empty' : `${token.alg}`,
        fields: [
          {
            name: 'Produced by',
            value: { 'idp-private-key': 'issuer private key', 'public-key-as-hmac-secret': 'HMAC with the public key', nobody: 'nobody (empty)' }[token.signer],
          },
        ],
      },
    ],
  };
}

function checkPanel(token: TestToken, result: Verification): StatePanel {
  return {
    id: 'verifier-checks',
    nodeId: 'verifier',
    title: L(`Checks for "${token.id}"`, `Các bước kiểm tra cho "${token.id}"`),
    columns: ['claim', L('check', 'kiểm tra'), ''],
    rows: [
      ...result.lines.map((line) => [line.claim, line.value, VERDICT_MARK[line.verdict]]),
      [L('result', 'kết quả'), result.accepted ? L('accepted', 'được chấp nhận') : L(`rejected: ${result.reason}`, `bị từ chối: ${result.reason}`), result.accepted ? '✓' : '✗'],
    ],
  };
}

export function runVerifier(config: VerifierConfig, traceId: string, title: LocalizedText): { trace: Trace; results: Record<string, Verification> } {
  const t = traceBuilder({ id: traceId, title, nodes: NODES, links: LINKS, lanes: ['client', 'gateway', 'verifier', 'service'] });
  const results: Record<string, Verification> = {};
  const facts: Record<string, string | number | boolean> = { algorithms: config.algorithms, checkTime: config.checkTime, leeway: config.leeway, audience: config.audience.trim() };

  TOKENS.forEach((token, index) => {
    const result = verify(token, config);
    results[token.id] = result;
    facts[token.id] = result.accepted ? 'accepted' : 'rejected';
    facts[`${token.id}-reason`] = result.reason ?? 'none';

    t.phase({ en: `${index + 1}. ${token.label.en}`, vi: `${index + 1}. ${token.label.vi}` });
    t.hop('client', 'gateway', {
      duration: 14,
      wait: index === 0 ? 0 : 200,
      title: same('GET /orders/1042'),
      detail: token.story,
      packet: tokenPacket(token),
    });
    t.hop('gateway', 'verifier', {
      duration: 1,
      title: L('Verify the bearer token', 'Kiểm tra bearer token'),
      detail: L('The gateway passes the token from the Authorization header to the verifier before anything else looks at it.', 'Gateway chuyển token trong header Authorization cho bộ kiểm tra trước khi bất cứ thành phần nào khác đụng tới nó.'),
    });
    const failed = result.lines.find((line) => line.verdict === 'fail');
    t.local('verifier', {
      status: result.accepted ? 'success' : 'error',
      title: result.accepted ? L('Token accepted', 'Token được chấp nhận') : { en: `Rejected: ${REASON_TEXT[result.reason ?? 'bad-signature'].en}`, vi: `Bị từ chối: ${REASON_TEXT[result.reason ?? 'bad-signature'].vi}` },
      detail: result.accepted
        ? {
            en: `Every check that is switched on passed${result.lines.some((line) => line.verdict === 'skipped') ? `, and ${result.lines.filter((line) => line.verdict === 'skipped').map((line) => line.claim).join(' and ')} was not checked at all` : ''}. From here on the gateway treats ${token.sub} with roles ${JSON.stringify(token.roles)} as authenticated.`,
            vi: `Mọi bước kiểm tra đang bật đều qua${result.lines.some((line) => line.verdict === 'skipped') ? `, còn ${result.lines.filter((line) => line.verdict === 'skipped').map((line) => line.claim).join(' và ')} thì hoàn toàn không được kiểm tra` : ''}. Từ đây gateway coi ${token.sub} với roles ${JSON.stringify(token.roles)} là đã xác thực.`,
          }
        : {
            en: `The ${failed?.claim ?? 'token'} check failed (${failed?.value ?? ''}). The verifier stops at the first failure: a token is accepted only if every check passes.`,
            vi: `Bước kiểm tra ${failed?.claim ?? 'token'} thất bại (${failed?.value ?? ''}). Bộ kiểm tra dừng ở lỗi đầu tiên: token chỉ được chấp nhận khi mọi bước đều qua.`,
          },
      state: [checkPanel(token, result)],
    });
    t.hop('verifier', 'gateway', {
      duration: 1,
      title: result.accepted ? L('Identity', 'Danh tính') : L('Not authenticated', 'Chưa xác thực'),
      detail: result.accepted
        ? { en: `sub=${token.sub}, roles=${JSON.stringify(token.roles)}.`, vi: `sub=${token.sub}, roles=${JSON.stringify(token.roles)}.` }
        : L('No identity comes back, so the request goes no further than the gateway.', 'Không có danh tính nào được trả về, nên yêu cầu không đi xa hơn gateway.'),
    });
    if (result.accepted) {
      t.hop('gateway', 'service', {
        duration: 8,
        title: L('Forwarded', 'Chuyển tiếp'),
        detail: { en: `The orders service runs the request as ${token.sub}.`, vi: `Service đơn hàng xử lý yêu cầu với danh tính ${token.sub}.` },
      });
      t.hop('gateway', 'client', {
        duration: 14,
        title: same('200 OK'),
        detail: L('The request was authenticated and served.', 'Yêu cầu đã được xác thực và phục vụ.'),
        packet: { id: `response-${token.id}`, summary: 'HTTP/1.1 200 OK', tone: 'http', layers: [{ name: 'HTTP', fields: [{ name: 'Status', value: '200 OK' }] }] },
      });
    } else {
      const header = `Bearer error="invalid_token", error_description="${REASON_HEADER[result.reason ?? 'bad-signature']}"`;
      t.hop('gateway', 'client', {
        duration: 14,
        title: same('401 Unauthorized'),
        detail: L('Authentication failed, so the answer is 401 with a WWW-Authenticate header (RFC 6750). The orders service never sees the request.', 'Xác thực thất bại, nên câu trả lời là 401 kèm header WWW-Authenticate (RFC 6750). Service đơn hàng không hề thấy yêu cầu này.'),
        packet: {
          id: `response-${token.id}`,
          summary: 'HTTP/1.1 401 Unauthorized',
          tone: 'http',
          layers: [{ name: 'HTTP', fields: [{ name: 'Status', value: '401 Unauthorized' }, { name: 'WWW-Authenticate', value: header }] }],
        },
      });
    }
  });

  const wrong = TOKENS.filter((token) => facts[token.id] !== token.expect);
  const ok = wrong.length === 0;
  return {
    results,
    trace: t.build(
      {
        ok,
        code: ok ? 'as-intended' : 'not-yet',
        summary: ok
          ? L('Both genuine tokens were accepted and all four bad ones were refused with 401.', 'Cả hai token thật đều được chấp nhận và cả bốn token xấu đều bị từ chối với 401.')
          : {
              en: `Wrong outcome for: ${wrong.map((token) => `${token.id} (${facts[token.id]})`).join(', ')}.`,
              vi: `Kết quả sai với: ${wrong.map((token) => `${token.id} (${facts[token.id] === 'accepted' ? 'được chấp nhận' : 'bị từ chối'})`).join(', ')}.`,
            },
      },
      facts,
    ),
  };
}

// --- Lab -------------------------------------------------------------------------

function toVerifierConfig(config: LabConfig): VerifierConfig {
  const algorithms = config.algorithms === 'rs256' || config.algorithms === 'rs256-hs256' ? config.algorithms : 'from-header';
  return {
    algorithms,
    checkTime: config.checkTime !== false,
    leeway: typeof config.leeway === 'number' ? config.leeway : 0,
    audience: typeof config.audience === 'string' ? config.audience : '',
  };
}

const CHECK_LABELS: Record<string, LocalizedText> = {
  fresh: L('The fresh token is accepted', 'Token còn mới được chấp nhận'),
  expired: L('The expired token is refused', 'Token hết hạn bị từ chối'),
  skewed: L('The token from the fast clock is accepted', 'Token từ đồng hồ chạy nhanh được chấp nhận'),
  'other-audience': L('The token for the billing API is refused', 'Token dành cho API billing bị từ chối'),
  'alg-none': L('The unsigned token is refused', 'Token không có chữ ký bị từ chối'),
  'hs256-confusion': L('The HS256 token made with the public key is refused', 'Token HS256 tạo bằng khoá công khai bị từ chối'),
};

export const tokenVerifierLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Configure the verifier so the two genuine tokens get in and the four bad ones get a 401.', 'Cấu hình bộ kiểm tra sao cho hai token thật được vào, còn bốn token xấu nhận 401.'),
  brief: L(
    `The orders API at ${AUDIENCE} trusts tokens signed by ${ISSUER} with RS256 key ${KEY_ID}. Its clock reads ${NOW} (08:04:10 UTC). Each run sends six tokens through the verifier: two genuine ones that must be accepted, and four that must be refused. Read each token's story in the trace, then decide which checks the verifier needs. Change one setting at a time and watch which outcomes move.`,
    `API đơn hàng tại ${AUDIENCE} tin các token do ${ISSUER} ký bằng RS256 với khoá ${KEY_ID}. Đồng hồ của nó đang chỉ ${NOW} (08:04:10 UTC). Mỗi lần chạy gửi sáu token qua bộ kiểm tra: hai token thật phải được chấp nhận, và bốn token phải bị từ chối. Đọc câu chuyện của từng token trong trace, rồi quyết định bộ kiểm tra cần những bước kiểm tra nào. Mỗi lần chỉ đổi một thiết lập và xem kết quả nào thay đổi.`,
  ),
  params: [
    {
      id: 'algorithms',
      kind: 'select',
      label: L('Accepted algorithms', 'Thuật toán được chấp nhận'),
      help: L('Where the verifier gets the algorithm from: the token header, or its own list.', 'Bộ kiểm tra lấy thuật toán từ đâu: từ header của token, hay từ danh sách của chính nó.'),
      options: [
        { value: 'from-header', label: L('Whatever the token header says', 'Theo những gì header của token ghi') },
        { value: 'rs256-hs256', label: same('RS256, HS256') },
        { value: 'rs256', label: L('RS256 only', 'Chỉ RS256') },
      ],
      default: 'from-header',
    },
    {
      id: 'checkTime',
      kind: 'toggle',
      label: L('Check exp and nbf', 'Kiểm tra exp và nbf'),
      default: true,
    },
    {
      id: 'leeway',
      kind: 'number',
      label: L('Clock-skew leeway', 'Dung sai lệch đồng hồ'),
      help: L('Seconds of tolerance applied to exp and nbf, for clocks that disagree slightly.', 'Số giây du di áp dụng cho exp và nbf, dành cho các đồng hồ lệch nhau một chút.'),
      min: 0,
      max: 600,
      step: 5,
      unit: 's',
      default: 0,
    },
    {
      id: 'audience',
      kind: 'text',
      label: L('Expected audience (aud)', 'Audience mong đợi (aud)'),
      help: L('Leave empty to skip the audience check.', 'Để trống nếu muốn bỏ qua bước kiểm tra audience.'),
      placeholder: 'https://…',
      default: '',
    },
  ],
  simulate(config) {
    return runVerifier(toVerifierConfig(config), 'security-token-verifier', L('Token verifier: six tokens', 'Bộ kiểm tra token: sáu token')).trace;
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return TOKENS.map((token) => {
      const got = String(facts[token.id]);
      const reason = String(facts[`${token.id}-reason`]) as Rejection | 'none';
      return {
        id: token.id,
        label: CHECK_LABELS[token.id] ?? token.label,
        passed: got === token.expect,
        detail:
          got === 'accepted'
            ? L('accepted, 200 OK', 'được chấp nhận, 200 OK')
            : { en: `refused, 401: ${REASON_TEXT[reason as Rejection]?.en ?? reason}`, vi: `bị từ chối, 401: ${REASON_TEXT[reason as Rejection]?.vi ?? reason}` },
      };
    });
  },
};
