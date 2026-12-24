import type { LocalizedText } from '@techverse/i18n';
import type { Label, PacketField, PacketLayer, StatePanel } from '@techverse/lab-engine';
import type { Delivery } from './engine';
import { send as tcpSend, close as tcpClose, type TcpConnection } from './tcp';
import { join, plain, say } from './text';

/**
 * TLS 1.3 as message flow, riding on the TCP stack: ClientHello, the server's
 * flight (ServerHello in the clear, then EncryptedExtensions, Certificate,
 * CertificateVerify and Finished under the handshake keys), the client's
 * certificate validation, and either the client Finished or a fatal alert.
 *
 * No real cryptography happens here. Keys are names, a signature "verifies"
 * when the signer's key id equals the issuer's key id, and encryption is a
 * label plus the AEAD overhead in the byte count. What is modelled faithfully
 * is the order of messages, what travels encrypted, record sizes, the chain
 * building, date and name checks, and which alert or OpenSSL verify code each
 * failure produces.
 *
 * Time is fixed: the simulated "now" is {@link SIM_NOW}. Dates are compared
 * as ISO-8601 UTC strings, which sort chronologically; no Date object is used.
 */

export const SIM_NOW = '2026-12-23T09:15:00Z';
/** Ethernet MTU 1500 minus 20 bytes of IPv4 and 20 of TCP (the simulated SYNs carry no options). */
export const TLS_MSS = 1460;
const RECORD_HEADER = 5;
/** TLS 1.3 AEAD record: 1 byte of inner content type plus a 16-byte tag. */
const AEAD_OVERHEAD = 17;
export const CLIENT_HELLO_BYTES = 517;
const FINISHED_BYTES = 4 + 32;
export const TLS_CIPHER = 'TLS_AES_128_GCM_SHA256';

// --- Certificates -------------------------------------------------------------------

export interface Certificate {
  id: string;
  /** OpenSSL one-line form, as `openssl x509 -subject` prints it: `CN = shop.techverse.example`. */
  subject: string;
  issuer: string;
  /** DNS names from the Subject Alternative Name extension. */
  san: string[];
  /** ISO-8601 UTC, e.g. `2026-11-10T00:00:00Z`. */
  notBefore: string;
  notAfter: string;
  ca: boolean;
  /** Names the key pair whose public half the certificate carries. */
  key: string;
  /** The key the issuer signed with. Equal to `key` for a self-signed certificate. */
  signedWith: string;
  /** For `openssl s_client`: `id-ecPublicKey, 256 (bit)`. */
  publicKey: string;
  keyBits: number;
  sigalg: string;
  /** DER size in bytes. */
  der: number;
}

const ROOT_SUBJECT = 'O = Lighthouse Trust, CN = Lighthouse Root CA';
const ICA_SUBJECT = 'O = Lighthouse Trust, CN = Lighthouse Issuing CA 1';
const SHOP = 'shop.techverse.example';
const API = 'api.techverse.example';

const leaf = (id: string, san: string[], notBefore: string, notAfter: string, key: string, der: number, subject = `CN = ${SHOP}`): Certificate => ({
  id,
  subject,
  issuer: ICA_SUBJECT,
  san,
  notBefore,
  notAfter,
  ca: false,
  key,
  signedWith: 'lighthouse-ica-1',
  publicKey: 'id-ecPublicKey, 256 (bit)',
  keyBits: 256,
  sigalg: 'ecdsa-with-SHA384',
  der,
});

/** The certificates of the lesson, plus the broken variants the labs install. */
export const CERTS = {
  root: {
    id: 'root',
    subject: ROOT_SUBJECT,
    issuer: ROOT_SUBJECT,
    san: [],
    notBefore: '2021-01-01T00:00:00Z',
    notAfter: '2045-12-31T23:59:59Z',
    ca: true,
    key: 'lighthouse-root',
    signedWith: 'lighthouse-root',
    publicKey: 'id-ecPublicKey, 384 (bit)',
    keyBits: 384,
    sigalg: 'ecdsa-with-SHA384',
    der: 579,
  },
  intermediate: {
    id: 'intermediate',
    subject: ICA_SUBJECT,
    issuer: ROOT_SUBJECT,
    san: [],
    notBefore: '2024-03-01T00:00:00Z',
    notAfter: '2034-02-28T23:59:59Z',
    ca: true,
    key: 'lighthouse-ica-1',
    signedWith: 'lighthouse-root',
    publicKey: 'id-ecPublicKey, 384 (bit)',
    keyBits: 384,
    sigalg: 'ecdsa-with-SHA384',
    der: 1052,
  },
  /** The lesson's certificate. */
  shopApi: leaf('shop-api', [SHOP, API], '2026-11-10T00:00:00Z', '2027-02-08T23:59:59Z', 'shop-2026-11', 1004),
  shopOnly: leaf('shop-only', [SHOP], '2026-11-10T00:00:00Z', '2027-02-08T23:59:59Z', 'shop-only-2026-11', 968),
  /** The previous certificate, never replaced: 90 days that ended on 10 December. */
  expired: leaf('expired', [SHOP, API], '2026-09-11T00:00:00Z', '2026-12-10T23:59:59Z', 'shop-2026-09', 1004),
  /** Issued this morning: new dates, same issuer. */
  renewed: leaf('renewed', [SHOP, API], '2026-12-23T00:00:00Z', '2027-03-23T23:59:59Z', 'shop-2026-12', 1004),
  wildcard: leaf('wildcard', ['*.techverse.example', 'techverse.example'], '2026-11-10T00:00:00Z', '2027-02-08T23:59:59Z', 'wildcard-2026-11', 990, 'CN = *.techverse.example'),
  selfSigned: {
    id: 'self-signed',
    subject: `CN = ${SHOP}`,
    issuer: `CN = ${SHOP}`,
    san: [SHOP, API],
    notBefore: '2026-11-10T00:00:00Z',
    notAfter: '2027-11-10T00:00:00Z',
    ca: true,
    key: 'self-signed',
    signedWith: 'self-signed',
    publicKey: 'id-ecPublicKey, 256 (bit)',
    keyBits: 256,
    sigalg: 'ecdsa-with-SHA256',
    der: 498,
  },
} satisfies Record<string, Certificate>;

/** What the client ships with: only the root. */
export const TRUST_STORE: Certificate[] = [CERTS.root];

export const commonName = (subject: string): string => /CN = ([^,]+)$/.exec(subject)?.[1] ?? subject;
const isSelfSigned = (cert: Certificate) => cert.issuer === cert.subject && cert.signedWith === cert.key;
const sameCert = (a: Certificate, b: Certificate) => a.subject === b.subject && a.key === b.key;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2027-02-08T23:59:59Z` → `Feb  8 23:59:59 2027 GMT`, as OpenSSL prints it. */
export function formatCertDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})Z$/.exec(iso);
  if (!match) return iso;
  const [, year, month, day, time] = match;
  return `${MONTHS[Number(month) - 1] ?? '???'} ${String(Number(day)).padStart(2)} ${time} ${year} GMT`;
}

/** `2027-02-08T23:59:59Z` → `2027-02-08 23:59 UTC`, for narration. */
export const shortDate = (iso: string): string => iso.replace('T', ' ').replace(/:\d{2}Z$/, ' UTC');

/**
 * RFC 6125 matching: case-insensitive, and a wildcard is allowed only as the
 * whole left-most label, where it stands for exactly one label.
 */
export function hostnameMatches(pattern: string, host: string): boolean {
  const p = pattern.toLowerCase().replace(/\.$/, '');
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!p.startsWith('*.')) return p === h;
  const suffix = p.slice(2);
  if (!suffix.includes('.')) return false;
  const dot = h.indexOf('.');
  return dot > 0 && h.slice(dot + 1) === suffix;
}

/** The SAN entry that covers `host`, or `null`. The subject CN is ignored, as modern clients do. */
export const matchSan = (cert: Certificate, host: string): string | null => cert.san.find((entry) => hostnameMatches(entry, host)) ?? null;

// --- Validation ---------------------------------------------------------------------

export interface TlsAlert {
  code: number;
  name: string;
}

export const TLS_ALERTS = {
  handshake_failure: { code: 40, name: 'handshake_failure' },
  bad_certificate: { code: 42, name: 'bad_certificate' },
  certificate_expired: { code: 45, name: 'certificate_expired' },
  certificate_unknown: { code: 46, name: 'certificate_unknown' },
  unknown_ca: { code: 48, name: 'unknown_ca' },
} satisfies Record<string, TlsAlert>;

/** OpenSSL `X509_V_ERR_*` values and the text `openssl verify` and `s_client` print for them. */
export const OPENSSL_VERIFY: Record<number, string> = {
  0: 'ok',
  9: 'certificate is not yet valid',
  10: 'certificate has expired',
  18: 'self-signed certificate',
  19: 'self-signed certificate in certificate chain',
  20: 'unable to get local issuer certificate',
  21: 'unable to verify the first certificate',
  62: 'hostname mismatch',
};

export type CertProblem = 'unknown-issuer' | 'self-signed' | 'name-mismatch' | 'expired' | 'not-yet-valid';

export interface CertCheck {
  /** The path that could be built, leaf first. Ends at a trust anchor when `anchored`. */
  path: Certificate[];
  anchored: boolean;
  /** Why the chain stopped short: 18, 19 or 20, with the depth where it happened. */
  chainError?: { code: 18 | 19 | 20; depth: number };
  /** Intermediates the client supplied itself because the server did not send them. */
  fromClient: Certificate[];
  /** Certificates of the path outside their validity window at `now`. */
  expired: Certificate[];
  notYetValid: Certificate[];
  /** The SAN entry that matched the requested name, or `null`. */
  nameMatch: string | null;
  serverName: string;
  now: string;
  chainOk: boolean;
  datesOk: boolean;
  nameOk: boolean;
  ok: boolean;
  /** The first failure in OpenSSL's order (chain, hostname, dates) and the alert it maps to. */
  problem?: CertProblem;
  alert?: TlsAlert;
}

export interface CertCheckOptions {
  serverName: string;
  trustStore?: Certificate[];
  now?: string;
  /** Intermediates the client already holds: a browser's cache or an AIA download. */
  knownIntermediates?: Certificate[];
}

/**
 * Validates what the server sent (leaf first) the way a TLS client does:
 * build a path to a trusted root, check every validity window, and match the
 * requested name against the leaf's SAN list.
 *
 * Alerts follow OpenSSL's `ssl_x509err2alert`: no path to a trusted root and
 * a self-signed leaf → `unknown_ca` (48); expired → `certificate_expired`
 * (45); a hostname mismatch → `bad_certificate` (42); not yet valid →
 * `bad_certificate` (42).
 */
export function checkCertificates(sent: Certificate[], options: CertCheckOptions): CertCheck {
  const trustStore = options.trustStore ?? TRUST_STORE;
  const now = options.now ?? SIM_NOW;
  const known = options.knownIntermediates ?? [];
  const [first] = sent;
  const path: Certificate[] = first ? [first] : [];
  const fromClient: Certificate[] = [];
  let anchored = false;
  let chainError: CertCheck['chainError'];
  const trusted = (cert: Certificate) => trustStore.some((anchor) => sameCert(anchor, cert));
  const issuerOf = (cert: Certificate, pool: Certificate[]) => pool.find((candidate) => candidate.subject === cert.issuer && candidate.key === cert.signedWith && candidate.ca);

  for (let current = first; current && path.length <= 8; ) {
    if (trusted(current)) {
      anchored = true;
      break;
    }
    if (isSelfSigned(current)) {
      chainError = { code: path.length === 1 ? 18 : 19, depth: path.length - 1 };
      break;
    }
    const fromStore = issuerOf(current, trustStore);
    const fromServer = fromStore ? undefined : issuerOf(current, sent.slice(1));
    const fromCache = fromStore ?? fromServer ? undefined : issuerOf(current, known);
    const issuer = fromStore ?? fromServer ?? fromCache;
    if (!issuer) {
      chainError = { code: 20, depth: path.length - 1 };
      break;
    }
    if (fromCache) fromClient.push(fromCache);
    path.push(issuer);
    current = issuer;
  }

  const expired = path.filter((cert) => now > cert.notAfter);
  const notYetValid = path.filter((cert) => now < cert.notBefore);
  const nameMatch = first ? matchSan(first, options.serverName) : null;
  const chainOk = anchored;
  const datesOk = expired.length === 0 && notYetValid.length === 0;
  const nameOk = nameMatch !== null;

  let problem: CertProblem | undefined;
  let alert: TlsAlert | undefined;
  if (!chainOk) {
    problem = chainError?.code === 20 ? 'unknown-issuer' : 'self-signed';
    alert = TLS_ALERTS.unknown_ca;
  } else if (!nameOk) {
    problem = 'name-mismatch';
    alert = TLS_ALERTS.bad_certificate;
  } else if (expired.length > 0) {
    problem = 'expired';
    alert = TLS_ALERTS.certificate_expired;
  } else if (notYetValid.length > 0) {
    problem = 'not-yet-valid';
    alert = TLS_ALERTS.bad_certificate;
  }

  return {
    path,
    anchored,
    ...(chainError ? { chainError } : {}),
    fromClient,
    expired,
    notYetValid,
    nameMatch,
    serverName: options.serverName,
    now,
    chainOk,
    datesOk,
    nameOk,
    ok: chainOk && datesOk && nameOk,
    ...(problem ? { problem } : {}),
    ...(alert ? { alert } : {}),
  };
}

// --- Records ------------------------------------------------------------------------

interface TlsRecord {
  /** Short name for titles: `ServerHello`, `{Certificate}`. */
  label: string;
  bytes: number;
  layers: PacketLayer[];
}

const LEGACY_VERSION: PacketField = { name: 'Version', value: '0x0303 (TLS 1.2)', note: say('Legacy value kept for middleboxes. The real version, TLS 1.3, is negotiated in supported_versions.', 'Giá trị cũ giữ lại cho các middlebox. Phiên bản thật, TLS 1.3, được thương lượng trong supported_versions.') };

function plainHandshake(type: number, name: string, body: number, fields: PacketField[]): TlsRecord {
  return {
    label: name,
    bytes: RECORD_HEADER + 4 + body,
    layers: [
      {
        name: 'TLS',
        summary: `Handshake: ${name}`,
        fields: [{ name: 'Content type', value: '22 (handshake)' }, LEGACY_VERSION, { name: 'Length', value: String(4 + body) }, { name: 'Handshake type', value: `${type} (${name})` }, ...fields],
      },
    ],
  };
}

/** A record protected with the handshake or application keys: on the wire it is opaque `application_data`. */
function encrypted(label: string, inner: number, innerType: string, view: PacketLayer): TlsRecord {
  const length = inner + AEAD_OVERHEAD;
  return {
    label,
    bytes: RECORD_HEADER + length,
    layers: [
      {
        name: 'TLS',
        summary: 'Application Data (encrypted)',
        fields: [
          {
            name: 'Content type',
            value: '23 (application_data)',
            note: say('Every encrypted TLS 1.3 record claims to be application data. The real type is inside the encryption.', 'Mọi record TLS 1.3 đã mã hoá đều mang nhãn application data. Kiểu thật nằm bên trong phần mã hoá.'),
          },
          LEGACY_VERSION,
          { name: 'Length', value: String(length) },
          { name: 'Encrypted data', value: `${length} bytes`, note: say('All an observer on the path sees.', 'Đây là tất cả những gì người quan sát trên đường truyền thấy được.') },
        ],
      },
      { ...view, fields: [{ name: 'Inner content type', value: innerType }, ...view.fields] },
    ],
  };
}

const decryptedHandshake = (type: number, name: string, fields: PacketField[]): PacketLayer => ({
  name: 'TLS · decrypted view',
  summary: name,
  fields: [{ name: 'Handshake type', value: `${type} (${name})` }, ...fields],
});

function clientHello(serverName: string, alpn: string[]): TlsRecord {
  const record = plainHandshake(1, 'ClientHello', CLIENT_HELLO_BYTES - RECORD_HEADER - 4, [
    { name: 'Random', value: '7f3c9a21…(32 bytes)' },
    { name: 'Session ID', value: '32 bytes (middlebox compatibility)' },
    { name: 'Cipher suites', value: 'TLS_AES_128_GCM_SHA256, TLS_AES_256_GCM_SHA384, TLS_CHACHA20_POLY1305_SHA256' },
    { name: 'server_name (SNI)', value: serverName, note: say('Sent in clear text: the server needs it to pick a certificate before any key exists.', 'Gửi ở dạng rõ: server cần nó để chọn chứng chỉ trước khi có bất kỳ khoá nào.') },
    { name: 'supported_versions', value: 'TLS 1.3 (0x0304), TLS 1.2 (0x0303)' },
    { name: 'supported_groups', value: 'x25519, secp256r1' },
    { name: 'key_share', value: 'x25519: 32-byte public key', note: say('The client guesses the group and sends its key share at once: this is what saves a round trip.', 'Client đoán trước nhóm khoá và gửi luôn key share: chính điều này tiết kiệm một lượt đi về.') },
    { name: 'signature_algorithms', value: 'ecdsa_secp256r1_sha256, rsa_pss_rsae_sha256, …' },
    { name: 'ALPN', value: alpn.join(', ') },
    { name: 'padding', value: 'to 512 bytes' },
  ]);
  return { ...record, label: 'ClientHello' };
}

/** The server's first flight. Everything after ServerHello is encrypted with the handshake keys. */
function serverFlight(chain: Certificate[], alpn: string): TlsRecord[] {
  const certList = chain.reduce((sum, cert) => sum + 3 + cert.der + 2, 0);
  const certBody = 1 + 3 + certList;
  const alpnBytes = 2 + 2 + 2 + 1 + alpn.length;
  const leafCert = chain[0];
  return [
    plainHandshake(2, 'ServerHello', 118, [
      { name: 'Random', value: 'a41e07d5…(32 bytes)' },
      { name: 'Cipher suite', value: `${TLS_CIPHER} (0x1301)` },
      { name: 'supported_versions', value: 'TLS 1.3 (0x0304)' },
      { name: 'key_share', value: 'x25519: 32-byte public key', note: say('With both key shares, each side computes the same secret. The handshake keys are derived from it.', 'Có đủ hai key share, mỗi bên tự tính ra cùng một bí mật chung. Các khoá handshake được dẫn xuất từ đó.') },
    ]),
    encrypted('{EncryptedExtensions}', 4 + 2 + alpnBytes, '22 (handshake)', decryptedHandshake(8, 'EncryptedExtensions', [{ name: 'ALPN', value: alpn }])),
    encrypted(
      '{Certificate}',
      4 + certBody,
      '22 (handshake)',
      decryptedHandshake(11, 'Certificate', [
        ...chain.map((cert, index) => ({ name: `Certificate ${index}`, value: `${cert.der} bytes: s:${commonName(cert.subject)} i:${commonName(cert.issuer)}` })),
        ...(leafCert ? [{ name: 'SAN (leaf)', value: leafCert.san.map((name) => `DNS:${name}`).join(', ') }] : []),
      ]),
    ),
    encrypted(
      '{CertificateVerify}',
      4 + 2 + 2 + 71,
      '22 (handshake)',
      decryptedHandshake(15, 'CertificateVerify', [
        { name: 'Signature algorithm', value: leafCert?.keyBits === 256 ? 'ecdsa_secp256r1_sha256 (0x0403)' : 'ecdsa_secp384r1_sha384 (0x0503)' },
        { name: 'Signature', value: '71 bytes', note: say('Made with the private key over the transcript of this handshake. The private key itself never leaves the server.', 'Được tạo bằng private key trên toàn bộ transcript của lần bắt tay này. Bản thân private key không bao giờ rời khỏi server.') },
      ]),
    ),
    encrypted('{Finished}', FINISHED_BYTES, '22 (handshake)', decryptedHandshake(20, 'Finished', [{ name: 'Verify data', value: '32 bytes (HMAC-SHA256 over the transcript)' }])),
  ];
}

const clientFinished = (): TlsRecord => encrypted('{Finished}', FINISHED_BYTES, '22 (handshake)', decryptedHandshake(20, 'Finished', [{ name: 'Verify data', value: '32 bytes (HMAC-SHA256 over the transcript)' }]));

const alertRecord = (alert: TlsAlert): TlsRecord =>
  encrypted(`{Alert: ${alert.name}}`, 2, '21 (alert)', {
    name: 'TLS · decrypted view',
    summary: `Alert: ${alert.name} (${alert.code})`,
    fields: [
      { name: 'Level', value: '2 (fatal)' },
      { name: 'Description', value: `${alert.code} (${alert.name})` },
    ],
  });

export function flightBytes(chain: Certificate[], alpn = 'http/1.1'): number {
  return serverFlight(chain, alpn).reduce((sum, record) => sum + record.bytes, 0);
}

interface Segment {
  bytes: number;
  labels: string[];
  layers: PacketLayer[];
}

/** Packs records into TCP segments of at most `mss` bytes; a record may straddle two segments. */
function pack(records: TlsRecord[], mss = TLS_MSS): Segment[] {
  const segments: Segment[] = [];
  let current: Segment = { bytes: 0, labels: [], layers: [] };
  for (const record of records) {
    let offset = 0;
    const parts = [] as { from: number; to: number; segment: Segment }[];
    while (offset < record.bytes) {
      if (current.bytes === mss) {
        segments.push(current);
        current = { bytes: 0, labels: [], layers: [] };
      }
      const take = Math.min(record.bytes - offset, mss - current.bytes);
      parts.push({ from: offset, to: offset + take, segment: current });
      current.bytes += take;
      offset += take;
    }
    parts.forEach((part, index) => {
      const split = parts.length > 1;
      const label = split ? `${record.label} ${index + 1}/${parts.length}` : record.label;
      part.segment.labels.push(label);
      if (index === 0) {
        part.segment.layers.push(...record.layers.map((layer, n) => (n === 0 && split ? { ...layer, summary: `${layer.summary ?? ''} · part 1 of ${parts.length}` } : layer)));
      } else {
        part.segment.layers.push({
          name: 'TLS',
          summary: `${record.label} · part ${index + 1} of ${parts.length}`,
          fields: [{ name: 'Reassembly', value: `bytes ${part.from + 1}–${part.to} of a ${record.bytes}-byte record` }],
        });
      }
    });
  }
  if (current.bytes > 0) segments.push(current);
  return segments;
}

// --- The handshake --------------------------------------------------------------------

export interface TlsClientConfig {
  /** The name the client wants: sent as SNI and matched against the SAN list. */
  serverName: string;
  trustStore?: Certificate[];
  now?: string;
  knownIntermediates?: Certificate[];
  /** Skip every certificate check, like `curl -k` or an app with verification switched off. */
  insecure?: boolean;
  /** What the client calls itself in narration: “curl”, “the mobile app”. */
  name?: LocalizedText;
  alpn?: string[];
}

export interface TlsServerConfig {
  /** What the server sends, leaf first. */
  chain: Certificate[];
  alpn?: string;
}

export interface TlsSession {
  conn: TcpConnection;
  serverName: string;
  cipher: string;
  alpn: string;
  check: CertCheck;
  /** False when the client skipped verification. */
  verified: boolean;
  /** The client Finished is held back to share a segment with the first application data. */
  pendingFinished: boolean;
}

export type TlsResult =
  | { ok: true; session: TlsSession; check: CertCheck; serverBytes: number; clientBytes: number }
  | { ok: false; reason: 'alert'; alert: TlsAlert; check: CertCheck; serverBytes: number; clientBytes: number }
  | { ok: false; reason: 'network'; delivery: Delivery };

export interface TlsHandshakeOptions {
  client: TlsClientConfig;
  server: TlsServerConfig;
  /** Send the client Finished together with the first application data. */
  deferFinished?: boolean;
  /** After a fatal alert, close the TCP connection (four segments). */
  closeOnAlert?: boolean;
}

type KeysState = 'none' | 'handshake' | 'application';

const verdictText = (verified: boolean): LocalizedText => (verified ? say('verified', 'đã xác minh') : say('NOT VERIFIED', 'CHƯA XÁC MINH'));

function sessionPanel(serverName: string, keys: KeysState, certificate: Label, changed: 'keys' | 'cert' | 'none'): StatePanel {
  const keyText: Record<KeysState, Label> = { none: '—', handshake: say('handshake keys', 'khoá handshake'), application: say('application keys', 'khoá ứng dụng') };
  return {
    id: 'tls-session',
    title: say('TLS session', 'Phiên TLS'),
    rows: [
      { label: 'SNI', value: serverName },
      { label: say('Version', 'Phiên bản'), value: keys === 'none' ? say('offered: 1.3, 1.2', 'đề xuất: 1.3, 1.2') : 'TLS 1.3' },
      { label: 'Cipher', value: keys === 'none' ? '—' : TLS_CIPHER },
      { label: say('Keys', 'Khoá'), value: keyText[keys], changed: changed === 'keys' },
      { label: say('Certificate', 'Chứng chỉ'), value: certificate, changed: changed === 'cert' },
    ],
  };
}

const chainText = (path: Certificate[]) => path.map((cert) => commonName(cert.subject)).join(' → ');

/** The client's verdict, one sentence per check, computed from the check result. */
export function describeCheck(check: CertCheck): LocalizedText {
  const leafCert = check.path[0];
  const chain = check.chainOk
    ? say('Chain: {path}, and that root is in the trust store.', 'Chuỗi: {path}, và root này có trong trust store.', { path: chainText(check.path) })
    : check.chainError?.code === 20
      ? say('Chain: nobody vouches for “{name}”. Its issuer, “{issuer}”, was not sent by the server and is not in the trust store, so no path leads to a trusted root.', 'Chuỗi: không ai bảo chứng cho “{name}”. Bên cấp của nó, “{issuer}”, không được server gửi và cũng không có trong trust store, nên không có đường nào dẫn tới một root tin cậy.', {
          name: commonName(check.path[check.path.length - 1]?.subject ?? ''),
          issuer: commonName(check.path[check.path.length - 1]?.issuer ?? ''),
        })
      : say('Chain: “{name}” is signed with its own key and is not in the trust store. Anybody can make such a certificate.', 'Chuỗi: “{name}” được ký bằng chính khoá của nó và không có trong trust store. Ai cũng có thể tự tạo một chứng chỉ như vậy.', { name: commonName(check.path[check.path.length - 1]?.subject ?? '') });
  const cache =
    check.fromClient.length > 0
      ? say('The server did not send “{name}”; this client filled the gap from its own cache.', 'Server không gửi “{name}”; client này tự lấp chỗ trống bằng bản có sẵn trong bộ nhớ đệm của nó.', { name: check.fromClient.map((cert) => commonName(cert.subject)).join(', ') })
      : undefined;
  const name = check.nameOk
    ? say('Name: {host} matches SAN entry {entry}.', 'Tên: {host} khớp mục SAN {entry}.', { host: check.serverName, entry: check.nameMatch ?? '' })
    : say('Name: {host} matches none of the SAN entries ({list}).', 'Tên: {host} không khớp mục SAN nào ({list}).', { host: check.serverName, list: leafCert?.san.join(', ') ?? '' });
  const expired = check.expired[0];
  const early = check.notYetValid[0];
  const dates = expired
    ? say('Dates: “{name}” expired at {end}; it is now {now}.', 'Thời hạn: “{name}” đã hết hạn lúc {end}; bây giờ là {now}.', { name: commonName(expired.subject), end: shortDate(expired.notAfter), now: shortDate(check.now) })
    : early
      ? say('Dates: “{name}” is not valid before {start}; it is now {now}.', 'Thời hạn: “{name}” chưa có hiệu lực trước {start}; bây giờ là {now}.', { name: commonName(early.subject), start: shortDate(early.notBefore), now: shortDate(check.now) })
      : leafCert
        ? say('Dates: {now} lies inside {from} – {to}.', 'Thời hạn: {now} nằm trong khoảng {from} – {to}.', { now: shortDate(check.now), from: shortDate(leafCert.notBefore), to: shortDate(leafCert.notAfter) })
        : undefined;
  return join(chain, cache, name, dates);
}

const ALERT_REASON: Record<CertProblem, LocalizedText> = {
  'unknown-issuer': say('No chain to a trusted root: TLS calls that unknown_ca.', 'Không có chuỗi tới một root tin cậy: TLS gọi lỗi này là unknown_ca.'),
  'self-signed': say('A self-signed certificate that is not in the trust store: unknown_ca.', 'Chứng chỉ tự ký không có trong trust store: unknown_ca.'),
  'name-mismatch': say('The certificate is genuine but for other names: bad_certificate.', 'Chứng chỉ là thật nhưng dành cho tên khác: bad_certificate.'),
  expired: say('The certificate is out of date: certificate_expired.', 'Chứng chỉ đã quá hạn: certificate_expired.'),
  'not-yet-valid': say('The certificate is not valid yet: bad_certificate.', 'Chứng chỉ chưa tới thời hạn hiệu lực: bad_certificate.'),
};

export function tlsHandshake(conn: TcpConnection, options: TlsHandshakeOptions): TlsResult {
  const { sim } = conn;
  const { client, server } = options;
  const alpnOffer = client.alpn ?? ['h2', 'http/1.1'];
  const alpn = server.alpn ?? 'http/1.1';
  const clientName = client.name ?? sim.device(conn.client.device).label;
  const serverLabel = sim.device(conn.server.device).label;

  // 1. ClientHello, in the clear.
  const hello = clientHello(client.serverName, alpnOffer);
  const sentHello = tcpSend(conn, 'client', {
    bytes: hello.bytes,
    title: plain('ClientHello'),
    detail: say(
      '{client} starts TLS 1.3: ClientHello offers three cipher suites, says which name it wants (SNI {sni}) and already carries its x25519 key share. Nothing is encrypted yet.',
      '{client} bắt đầu TLS 1.3: ClientHello đề xuất ba bộ mã hoá, cho biết tên nó cần (SNI {sni}) và mang sẵn key share x25519. Chưa có gì được mã hoá.',
      { client: clientName, sni: client.serverName },
    ),
    app: { tone: 'tls', summary: `TLS ClientHello SNI=${client.serverName}`, layers: hello.layers },
  });
  if (!sentHello.ok) return { ok: false, reason: 'network', delivery: sentHello };
  sim.annotate({ state: [sessionPanel(client.serverName, 'none', '—', 'none')] });

  // 2. The server's flight, split into TCP segments.
  const records = serverFlight(server.chain, alpn);
  const serverBytes = records.reduce((sum, record) => sum + record.bytes, 0);
  const segments = pack(records);
  const sentNames = server.chain.map((cert) => commonName(cert.subject)).join(' + ');
  for (const [index, segment] of segments.entries()) {
    const first = index === 0;
    const last = index === segments.length - 1;
    const detail = join(
      first
        ? say(
            '{server} answers with ServerHello: TLS 1.3, {cipher}, and its own key share. From the two key shares both sides compute the same handshake keys, so everything after ServerHello is encrypted (shown in braces).',
            '{server} trả lời bằng ServerHello: TLS 1.3, {cipher}, cùng key share của nó. Từ hai key share, mỗi bên tự tính ra cùng một bộ khoá handshake, nên mọi thứ sau ServerHello đều được mã hoá (đặt trong ngoặc nhọn).',
            { server: serverLabel, cipher: TLS_CIPHER },
          )
        : say('The flight continues in another segment: {bytes} bytes do not fit into one {mss}-byte segment.', 'Lượt gửi tiếp tục ở segment khác: {bytes} byte không vừa một segment {mss} byte.', { bytes: serverBytes, mss: TLS_MSS }),
      segment.labels.some((label) => label.startsWith('{Certificate}'))
        ? say('Certificate carries {count} certificate(s): {names}.', 'Certificate mang {count} chứng chỉ: {names}.', { count: server.chain.length, names: sentNames })
        : undefined,
      last
        ? say('CertificateVerify signs this handshake’s transcript with the private key; Finished is a MAC over everything so far.', 'CertificateVerify ký transcript của lần bắt tay này bằng private key; Finished là MAC trên toàn bộ những gì đã trao đổi.')
        : undefined,
    );
    const delivered = tcpSend(conn, 'server', {
      bytes: segment.bytes,
      title: plain(segment.labels.join(', ')),
      detail,
      app: { tone: 'tls', summary: `TLS ${segment.labels.join(', ')}`, layers: segment.layers },
    });
    if (!delivered.ok) return { ok: false, reason: 'network', delivery: delivered };
    if (first) sim.annotate({ state: [sessionPanel(client.serverName, 'handshake', say('not checked yet', 'chưa kiểm tra'), 'keys')] });
  }

  // 3. Certificate validation, local to the client.
  const check = checkCertificates(server.chain, {
    serverName: client.serverName,
    ...(client.trustStore ? { trustStore: client.trustStore } : {}),
    ...(client.now ? { now: client.now } : {}),
    ...(client.knownIntermediates ? { knownIntermediates: client.knownIntermediates } : {}),
  });
  const clientBytesBase = hello.bytes;
  if (client.insecure) {
    sim.local(conn.client.device, {
      title: say('Verification skipped', 'Bỏ qua kiểm tra'),
      detail: join(
        say('Certificate verification is switched off, so the client accepts whatever the server sent. It would accept an attacker’s certificate just the same.', 'Việc kiểm tra chứng chỉ đã bị tắt, nên client chấp nhận bất cứ thứ gì server gửi. Nó cũng sẽ chấp nhận y như vậy chứng chỉ của kẻ tấn công.'),
        check.ok ? undefined : say('What it ignored: {what}', 'Điều nó đã bỏ qua: {what}', { what: describeCheck(check) }),
      ),
      status: 'error',
      duration: 1,
      state: [sessionPanel(client.serverName, 'handshake', verdictText(false), 'cert')],
    });
  } else {
    sim.local(conn.client.device, {
      title: check.ok ? say('Certificate check passed', 'Kiểm tra chứng chỉ: đạt') : say('Certificate check failed', 'Kiểm tra chứng chỉ: không đạt'),
      detail: join(say('{client} decrypts the flight and checks the certificate.', '{client} giải mã lượt gửi và kiểm tra chứng chỉ.', { client: clientName }), describeCheck(check)),
      status: check.ok ? 'success' : 'error',
      duration: 2,
      state: [sessionPanel(client.serverName, 'handshake', check.ok ? verdictText(true) : say('rejected: {alert}', 'bị từ chối: {alert}', { alert: check.alert?.name ?? '' }), 'cert')],
    });
  }

  // 4a. A fatal alert ends it.
  if (!check.ok && !client.insecure && check.alert && check.problem) {
    const record = alertRecord(check.alert);
    const delivered = tcpSend(conn, 'client', {
      bytes: record.bytes,
      title: say('Alert: {name} ({code})', 'Alert: {name} ({code})', { name: check.alert.name, code: check.alert.code }),
      detail: join(
        ALERT_REASON[check.problem],
        say('The alert is fatal and travels encrypted with the handshake keys. No Finished is sent, no keys for application data exist, and the HTTP request never leaves the client.', 'Alert này là fatal và được mã hoá bằng khoá handshake. Không có Finished nào được gửi, khoá cho dữ liệu ứng dụng không hề được tạo, và yêu cầu HTTP không bao giờ rời khỏi client.'),
      ),
      app: { tone: 'tls', summary: `TLS Alert (fatal) ${check.alert.name}`, layers: record.layers },
    });
    if (delivered.ok && options.closeOnAlert) tcpClose(conn, 'client', { timeWait: false });
    return { ok: false, reason: 'alert', alert: check.alert, check, serverBytes, clientBytes: clientBytesBase + record.bytes };
  }

  // 4b. Client Finished: the handshake is complete.
  const session: TlsSession = { conn, serverName: client.serverName, cipher: TLS_CIPHER, alpn, check, verified: !client.insecure, pendingFinished: options.deferFinished === true };
  const finished = clientFinished();
  if (!session.pendingFinished) {
    const delivered = tcpSend(conn, 'client', {
      bytes: finished.bytes,
      title: plain('{Finished}'),
      detail: say(
        'The checks passed, so {client} sends its own Finished: a MAC over the whole transcript. Both sides now switch to the application keys. One round trip after ClientHello, the request can go.',
        'Các bước kiểm tra đều đạt, nên {client} gửi Finished của mình: một MAC trên toàn bộ transcript. Hai bên chuyển sang khoá ứng dụng. Chỉ một lượt đi về sau ClientHello, yêu cầu đã có thể được gửi.',
        { client: clientName },
      ),
      app: { tone: 'tls', summary: 'TLS {Finished}', layers: finished.layers },
    });
    if (!delivered.ok) return { ok: false, reason: 'network', delivery: delivered };
    sim.annotate({ state: [sessionPanel(client.serverName, 'application', verdictText(session.verified), 'keys')] });
  }
  return { ok: true, session, check, serverBytes, clientBytes: clientBytesBase + finished.bytes };
}

export interface TlsDataOptions {
  /** Plaintext bytes inside the record. */
  bytes: number;
  title: LocalizedText;
  detail?: LocalizedText;
  /** One line shown after `TLS Application Data`. */
  summary: string;
  /** The decrypted view: what only the two endpoints can read. */
  layers: PacketLayer[];
}

/** Sends application data under the application keys, prefixed by a held-back client Finished if there is one. */
export function tlsSend(session: TlsSession, from: 'client' | 'server', options: TlsDataOptions): Delivery {
  const { sim } = session.conn;
  const data = encrypted('[Application Data]', options.bytes, '23 (application_data)', { name: 'TLS · decrypted view', summary: options.summary, fields: [] });
  const [wire, inner] = data.layers;
  const view = options.layers.map((layer) => ({ ...layer, name: `${layer.name} · decrypted view` }));
  const layers: PacketLayer[] = [...(wire ? [wire] : []), ...(inner ? [{ ...inner, fields: inner.fields.slice(0, 1) }] : []), ...view];
  let bytes = data.bytes;
  let lead: LocalizedText | undefined;
  if (from === 'client' && session.pendingFinished) {
    const finished = clientFinished();
    layers.unshift(...finished.layers);
    bytes += finished.bytes;
    session.pendingFinished = false;
    lead = say('The certificate checks passed. The client’s Finished and the first request share one segment: two records, {fin} + {data} bytes.', 'Các bước kiểm tra chứng chỉ đều đạt. Finished của client và yêu cầu đầu tiên đi chung một segment: hai record, {fin} + {data} byte.', { fin: finished.bytes, data: data.bytes });
  }
  const delivery = tcpSend(session.conn, from, {
    bytes,
    title: options.title,
    detail: join(
      lead,
      options.detail,
      say('On the wire this is a {n}-byte application_data record: the path sees its size, not its content.', 'Trên đường truyền đây là một record application_data dài {n} byte: người trên đường đi chỉ thấy kích thước, không thấy nội dung.', { n: data.bytes }),
    ),
    app: { tone: 'tls', summary: `TLS Application Data · ${options.summary}`, layers },
  });
  if (lead && delivery.ok) sim.annotate({ state: [sessionPanel(session.serverName, 'application', verdictText(session.verified), 'keys')] });
  return delivery;
}

// --- Command output -------------------------------------------------------------------

export interface SClientOptions {
  host: string;
  port?: number;
  /** `-servername`: the SNI. Defaults to `host`. */
  serverName?: string;
  /** `-verify_hostname`: without it, s_client does not check the name at all. */
  verifyHostname?: string;
  chain: Certificate[];
  trustStore?: Certificate[];
  now?: string;
  alpn?: string;
  /** `-untrusted <file>`: extra intermediates offered for chain building, as a browser's cache would. */
  untrusted?: { file: string; certs: Certificate[] };
}

/**
 * `openssl s_client` (OpenSSL 3.x) for a server sending `chain`. Like the
 * real tool it reports verification errors but completes the handshake
 * anyway; the last error becomes the “Verify return code”.
 */
export function opensslSClient(options: SClientOptions): string {
  const port = options.port ?? 443;
  const serverName = options.serverName ?? options.host;
  const check = checkCertificates(options.chain, {
    serverName: options.verifyHostname ?? serverName,
    ...(options.trustStore ? { trustStore: options.trustStore } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.untrusted ? { knownIntermediates: options.untrusted.certs } : {}),
  });
  const command = [
    'openssl s_client -connect',
    `${options.host}:${port}`,
    '-servername',
    serverName,
    ...(options.verifyHostname ? ['-verify_hostname', options.verifyHostname] : []),
    ...(options.untrusted ? ['-untrusted', options.untrusted.file] : []),
  ].join(' ');
  const lines = [`$ ${command}`, 'CONNECTED(00000003)'];
  const errors: number[] = [];
  const subject = (depth: number) => check.path[depth]?.subject ?? '';
  const error = (depth: number, code: number, extra?: string) => {
    errors.push(code);
    lines.push(`depth=${depth} ${subject(depth)}`, `verify error:num=${code}:${OPENSSL_VERIFY[code] ?? ''}`, ...(extra ? [extra] : []), 'verify return:1');
  };
  if (check.chainError) {
    error(check.chainError.depth, check.chainError.code);
    if (check.chainError.code === 20 && check.chainError.depth === 0) error(0, 21);
  }
  if (options.verifyHostname && !check.nameOk) error(0, 62);
  for (let depth = check.path.length - 1; depth >= 0; depth -= 1) {
    const cert = check.path[depth];
    if (!cert) continue;
    if (check.expired.includes(cert)) error(depth, 10, `notAfter=${formatCertDate(cert.notAfter)}`);
    else if (check.notYetValid.includes(cert)) error(depth, 9, `notBefore=${formatCertDate(cert.notBefore)}`);
    lines.push(`depth=${depth} ${cert.subject}`, 'verify return:1');
  }
  const code = errors[errors.length - 1] ?? 0;
  const leafCert = options.chain[0];
  lines.push('---', 'Certificate chain');
  options.chain.forEach((cert, index) => {
    lines.push(
      ` ${index} s:${cert.subject}`,
      `   i:${cert.issuer}`,
      `   a:PKEY: ${cert.publicKey}; sigalg: ${cert.sigalg}`,
      `   v:NotBefore: ${formatCertDate(cert.notBefore)}; NotAfter: ${formatCertDate(cert.notAfter)}`,
    );
  });
  lines.push('---', 'Server certificate', '-----BEGIN CERTIFICATE-----', '(base64 omitted)', '-----END CERTIFICATE-----');
  if (leafCert) lines.push(`subject=${leafCert.subject}`, `issuer=${leafCert.issuer}`);
  lines.push(
    '---',
    'No client certificate CA names sent',
    `Peer signing digest: ${leafCert?.keyBits === 384 ? 'SHA384' : 'SHA256'}`,
    'Peer signature type: ECDSA',
    'Server Temp Key: X25519, 253 bits',
    '---',
    `SSL handshake has read ${flightBytes(options.chain, options.alpn)} bytes and written ${CLIENT_HELLO_BYTES + FINISHED_BYTES + RECORD_HEADER + AEAD_OVERHEAD} bytes`,
    code === 0 ? 'Verification: OK' : `Verification error: ${OPENSSL_VERIFY[code] ?? ''}`,
    ...(code === 0 && options.verifyHostname ? [`Verified peername: ${check.nameMatch ?? options.verifyHostname}`] : []),
    '---',
    `New, TLSv1.3, Cipher is ${TLS_CIPHER}`,
    `Server public key is ${leafCert?.keyBits ?? 256} bit`,
    'This TLS version forbids renegotiation.',
    'Compression: NONE',
    'Expansion: NONE',
    'No ALPN negotiated',
    'Early data was not sent',
    `Verify return code: ${code} (${OPENSSL_VERIFY[code] ?? ''})`,
    '---',
  );
  return lines.join('\n');
}

/** `openssl x509 -in <file> -noout -subject -issuer -dates -ext subjectAltName`, in the lesson's format. */
export function opensslX509(cert: Certificate, file: string): string {
  return [
    `$ openssl x509 -in ${file} -noout -subject -issuer -dates -ext subjectAltName`,
    `subject=${cert.subject}`,
    `issuer=${cert.issuer}`,
    `notBefore=${formatCertDate(cert.notBefore)}`,
    `notAfter=${formatCertDate(cert.notAfter)}`,
    'X509v3 Subject Alternative Name:',
    `    ${cert.san.map((name) => `DNS:${name}`).join(', ')}`,
  ].join('\n');
}

/** What curl prints for a failed verification (`CURLE_PEER_FAILED_VERIFICATION`, exit code 60). */
export function curlTlsError(check: CertCheck): string {
  if (!check.chainOk) {
    return `SSL certificate problem: ${OPENSSL_VERIFY[check.chainError?.code ?? 20] ?? ''}`;
  }
  if (!check.datesOk) return `SSL certificate problem: ${check.expired.length > 0 ? OPENSSL_VERIFY[10] : OPENSSL_VERIFY[9]}`;
  if (!check.nameOk) return `SSL: no alternative certificate subject name matches target host name '${check.serverName}'`;
  return '';
}
