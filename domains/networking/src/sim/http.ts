import type { LocalizedText } from '@techverse/i18n';
import type { PacketLayer } from '@techverse/lab-engine';
import { formatIp, type Ip } from './addr';
import type { Delivery, Sim } from './engine';
import { close, CLIENT_PORT, connect, send as tcpSend, type ConnectResult, type TcpConnection } from './tcp';
import { curlTlsError, formatCertDate, OPENSSL_VERIFY, TLS_CIPHER, tlsHandshake, tlsSend, type Certificate, type TlsClientConfig, type TlsResult, type TlsSession } from './tls';
import { join, plain, say } from './text';

/**
 * HTTP/1.1 messages as application payloads on TCP data: a request line or
 * status line, headers, an empty line and a body, counted in real bytes
 * (CRLF line endings). Over TLS the same message travels as an encrypted
 * application_data record, and the HTTP layer is shown as the decrypted view.
 *
 * Includes the shop API's router, so status codes are computed from the
 * request rather than chosen by hand, and `curl -v` output computed from a
 * simulated fetch.
 */

export type Header = readonly [name: string, value: string];

export interface HttpRequest {
  method: string;
  /** Request target: `/products/42`. */
  path: string;
  headers: Header[];
  body?: string;
}

export interface HttpResponse {
  status: number;
  reason: string;
  headers: Header[];
  body: string;
}

export const REASON: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  301: 'Moved Permanently',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  415: 'Unsupported Media Type',
};

/** The `Date` the shop's server stamps on its responses: the simulated now plus the two seconds the lesson shows. */
export const HTTP_DATE = 'Wed, 23 Dec 2026 09:15:02 GMT';
export const USER_AGENT = 'curl/8.7.1';

/** Bearer tokens the shop API knows. The customer token is the lesson's. */
export const TOKENS = {
  customer: 'eyJhbGciOiJFUzI1NiJ9...',
  admin: 'eyJhbGciOiJFUzI1NiJ9.eyJyb2xlIjoiYWRtaW4ifQ...',
} as const;
const ROLES: Record<string, 'customer' | 'admin'> = { [TOKENS.customer]: 'customer', [TOKENS.admin]: 'admin' };

export const PRODUCT_42 = '{"id":42,"name":"Mechanical keyboard","price":1890000}';
export const ORDER_BODY = '{"productId":42,"quantity":1}';
export const NEW_ORDER_ID = 1001;

const encoder = new TextEncoder();
export const byteLength = (text: string): number => encoder.encode(text).length;

export const headerValue = (message: { headers: Header[] }, name: string): string | undefined =>
  message.headers.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

export interface RequestInit {
  method: string;
  path: string;
  host: string;
  accept?: string;
  /** A bearer token. */
  token?: string;
  contentType?: string;
  body?: string;
  userAgent?: string;
}

/** Headers in the lesson's order: Host, Accept, Authorization, User-Agent, then the body's headers. */
export function buildRequest(init: RequestInit): HttpRequest {
  const headers: Header[] = [['Host', init.host], ['Accept', init.accept ?? 'application/json']];
  if (init.token) headers.push(['Authorization', `Bearer ${init.token}`]);
  headers.push(['User-Agent', init.userAgent ?? USER_AGENT]);
  if (init.body !== undefined) {
    if (init.contentType) headers.push(['Content-Type', init.contentType]);
    headers.push(['Content-Length', String(byteLength(init.body))]);
  }
  return { method: init.method, path: init.path, headers, ...(init.body !== undefined ? { body: init.body } : {}) };
}

export const requestLine = (request: HttpRequest) => `${request.method} ${request.path} HTTP/1.1`;
export const statusLine = (response: HttpResponse) => `HTTP/1.1 ${response.status} ${response.reason}`;

const serialize = (start: string, headers: Header[], body: string, eol: string) => [start, ...headers.map(([name, value]) => `${name}: ${value}`), '', body].join(eol);

/** The message exactly as sent, with CRLF line endings. */
export const requestText = (request: HttpRequest, eol = '\r\n') => serialize(requestLine(request), request.headers, request.body ?? '', eol);
export const responseText = (response: HttpResponse, eol = '\r\n') => serialize(statusLine(response), response.headers, response.body, eol);

// --- The shop's server ------------------------------------------------------------------

export interface RouteContext {
  scheme: 'http' | 'https';
  host: string;
}

function respond(status: number, body: string, extra: Header[] = [], type = 'application/json; charset=utf-8'): HttpResponse {
  const headers: Header[] = body === '' && status === 204 ? [] : [['Content-Type', type], ['Content-Length', String(byteLength(body))]];
  return { status, reason: REASON[status] ?? '', headers: [...headers, ...extra, ['Date', HTTP_DATE]], body };
}

const NGINX_301 = ['<html>', '<head><title>301 Moved Permanently</title></head>', '<body>', '<center><h1>301 Moved Permanently</h1></center>', '<hr><center>nginx</center>', '</body>', '</html>', ''].join('\r\n');

/**
 * The shop API. Plain HTTP only redirects to HTTPS. Authentication is checked
 * before the body, as most frameworks do: 401 comes before 400 or 415.
 */
export function shopRouter(request: HttpRequest, context: RouteContext): HttpResponse {
  if (context.scheme === 'http') {
    return {
      status: 301,
      reason: REASON[301] ?? '',
      headers: [
        ['Server', 'nginx'],
        ['Date', HTTP_DATE],
        ['Content-Type', 'text/html'],
        ['Content-Length', String(byteLength(NGINX_301))],
        ['Connection', 'keep-alive'],
        ['Location', `https://${context.host}${request.path}`],
      ],
      body: NGINX_301,
    };
  }
  const path = request.path.split('?')[0] ?? '';
  const auth = headerValue(request, 'Authorization');
  const role = auth?.startsWith('Bearer ') ? ROLES[auth.slice(7)] : undefined;
  const unauthorized = () => respond(401, '{"error":"missing or invalid token"}', [['WWW-Authenticate', 'Bearer realm="shop"']]);
  const notAllowed = (allow: string) => respond(405, '{"error":"method not allowed"}', [['Allow', allow]]);

  if (path === '/health') return request.method === 'GET' ? respond(200, '{"status":"ok"}') : notAllowed('GET');
  if (path === '/products/42') {
    if (request.method === 'GET') return respond(200, PRODUCT_42, [['Cache-Control', 'max-age=60']]);
    if (request.method === 'HEAD') return { ...respond(200, PRODUCT_42, [['Cache-Control', 'max-age=60']]), body: '' };
    if (request.method === 'DELETE') {
      if (!role) return unauthorized();
      if (role !== 'admin') return respond(403, '{"error":"admin role required"}');
      return respond(204, '');
    }
    return notAllowed('GET, HEAD, DELETE');
  }
  if (path === '/orders') {
    if (request.method === 'GET') return role ? respond(200, '{"orders":[]}') : unauthorized();
    if (request.method !== 'POST') return notAllowed('GET, POST');
    if (!role) return unauthorized();
    if (!request.body) return respond(400, '{"error":"request body required"}');
    const type = headerValue(request, 'Content-Type')?.split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') return respond(415, '{"error":"expected application/json"}');
    return respond(201, `{"id":${NEW_ORDER_ID},"productId":42,"quantity":1,"status":"pending"}`, [['Location', `/orders/${NEW_ORDER_ID}`]]);
  }
  return respond(404, '{"error":"not found"}');
}

/** Why the server answered as it did, in one or two sentences. */
export function explainStatus(request: HttpRequest, response: HttpResponse): LocalizedText {
  const vars = { path: request.path, method: request.method, location: headerValue(response, 'Location') ?? '', bytes: byteLength(response.body), type: headerValue(request, 'Content-Type') ?? 'none' };
  switch (response.status) {
    case 200:
      return say('The server found {path} and returns it: 200 OK with a {bytes}-byte JSON body.', 'Server tìm thấy {path} và trả về: 200 OK kèm phần thân JSON {bytes} byte.', vars);
    case 201:
      return say('The order is created: 201 Created, and Location points at the new resource, {location}.', 'Đơn hàng đã được tạo: 201 Created, và Location trỏ tới tài nguyên mới, {location}.', vars);
    case 204:
      return say('Deleted: 204 No Content means success with nothing to return.', 'Đã xoá: 204 No Content nghĩa là thành công và không có gì để trả về.', vars);
    case 301:
      return say('Port 80 only redirects: 301 Moved Permanently to {location}. The client has to start again on port 443, with TLS.', 'Cổng 80 chỉ chuyển hướng: 301 Moved Permanently tới {location}. Client phải bắt đầu lại ở cổng 443, với TLS.', vars);
    case 400:
      return say('{method} {path} needs a body describing the order, and there is none: 400 Bad Request.', '{method} {path} cần phần thân mô tả đơn hàng, nhưng không có: 400 Bad Request.', vars);
    case 401:
      return say('No valid credentials: 401 Unauthorized. WWW-Authenticate tells the client to send a bearer token.', 'Không có thông tin xác thực hợp lệ: 401 Unauthorized. WWW-Authenticate báo client cần gửi bearer token.', vars);
    case 403:
      return say('The token is valid, so the server knows the caller, but deleting a product needs the admin role: 403 Forbidden.', 'Token hợp lệ nên server biết ai đang gọi, nhưng xoá sản phẩm cần quyền admin: 403 Forbidden.', vars);
    case 404:
      return say('Nothing lives at {path}: 404 Not Found.', 'Không có gì ở {path}: 404 Not Found.', vars);
    case 405:
      return say('{path} exists but does not support {method}: 405 Method Not Allowed, and Allow lists what it does support.', '{path} có tồn tại nhưng không hỗ trợ {method}: 405 Method Not Allowed, và Allow liệt kê những phương thức được hỗ trợ.', vars);
    case 415:
      return say('The body is {type}, but this endpoint only reads application/json: 415 Unsupported Media Type.', 'Phần thân có kiểu {type}, nhưng endpoint này chỉ đọc application/json: 415 Unsupported Media Type.', vars);
    default:
      return say('The server answers {status}.', 'Server trả lời {status}.', { status: `${response.status} ${response.reason}` });
  }
}

// --- On the wire -------------------------------------------------------------------------

const clip = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function httpLayer(message: HttpRequest | HttpResponse): PacketLayer {
  const isRequest = 'method' in message;
  const start = isRequest ? requestLine(message) : statusLine(message);
  const body = message.body ?? '';
  return {
    name: 'HTTP',
    summary: start,
    fields: [
      { name: isRequest ? 'Request line' : 'Status line', value: start },
      ...message.headers.map(([name, value]) => ({ name, value })),
      ...(body !== '' ? [{ name: 'Body', value: clip(body.replace(/\r\n/g, ' ')) }] : []),
    ],
  };
}

/** A TCP connection, with a TLS session on top for HTTPS. */
export interface HttpTransport {
  conn: TcpConnection;
  tls?: TlsSession;
}

function sendMessage(transport: HttpTransport, from: 'client' | 'server', message: HttpRequest | HttpResponse, title: LocalizedText, detail: LocalizedText): Delivery {
  const isRequest = 'method' in message;
  const text = isRequest ? requestText(message) : responseText(message);
  const bytes = byteLength(text);
  const layer = httpLayer(message);
  const summary = layer.summary ?? '';
  if (transport.tls) return tlsSend(transport.tls, from, { bytes, title, detail, summary, layers: [layer] });
  return tcpSend(transport.conn, from, {
    bytes,
    title,
    detail: join(detail, say('Plain HTTP: every byte of it, headers included, is readable by anyone on the path.', 'HTTP thuần: mọi byte, kể cả header, đều đọc được bởi bất kỳ ai trên đường truyền.')),
    app: { tone: 'http', summary, layers: [layer] },
  });
}

export function sendRequest(transport: HttpTransport, request: HttpRequest, detail?: LocalizedText): Delivery {
  const token = headerValue(request, 'Authorization');
  return sendMessage(
    transport,
    'client',
    request,
    plain(`${request.method} ${request.path}`),
    detail ??
      join(
        say('The request: {line}, Host {host}.', 'Yêu cầu: {line}, Host {host}.', { line: requestLine(request), host: headerValue(request, 'Host') ?? '' }),
        token ? say('It carries a bearer token in Authorization.', 'Nó mang một bearer token trong Authorization.') : say('It carries no credentials.', 'Nó không mang thông tin xác thực nào.'),
      ),
  );
}

export function sendResponse(transport: HttpTransport, request: HttpRequest, response: HttpResponse, detail?: LocalizedText): Delivery {
  return sendMessage(transport, 'server', response, plain(`${response.status} ${response.reason}`), detail ?? explainStatus(request, response));
}

// --- A whole fetch ---------------------------------------------------------------------------

export interface FetchOptions {
  client: string;
  serverIp: Ip;
  scheme: 'http' | 'https';
  host: string;
  port?: number;
  request: HttpRequest;
  router?: (request: HttpRequest, context: RouteContext) => HttpResponse;
  /** Required for HTTPS: what the server sends and how the client checks it. */
  tls?: { chain: Certificate[]; client?: Omit<TlsClientConfig, 'serverName'>; deferFinished?: boolean };
  clientPort?: number;
  /** Label the TCP, TLS, HTTP and close phases. */
  phases?: boolean;
  /** Close the connection when done (four segments, no TIME_WAIT step). */
  close?: boolean;
}

export interface FetchResult {
  scheme: 'http' | 'https';
  host: string;
  port: number;
  ip: Ip;
  clientIp: Ip;
  request: HttpRequest;
  connect: ConnectResult;
  tls?: TlsResult;
  response?: HttpResponse;
  /** Where it stopped: `done` means a response arrived. */
  stage: 'tcp' | 'tls' | 'http' | 'done';
}

export function httpFetch(sim: Sim, options: FetchOptions): FetchResult {
  const port = options.port ?? (options.scheme === 'https' ? 443 : 80);
  const base = { scheme: options.scheme, host: options.host, port, ip: options.serverIp, clientIp: sim.ip(options.client), request: options.request };
  if (options.phases) sim.phase(say('TCP handshake', 'Bắt tay TCP'));
  const connected = connect(sim, {
    client: options.client,
    serverIp: options.serverIp,
    port,
    ...(options.clientPort ? { clientPort: options.clientPort } : {}),
  });
  if (connected.status !== 'established') return { ...base, connect: connected, stage: 'tcp' };
  const { conn } = connected;
  const transport: HttpTransport = { conn };
  let tls: TlsResult | undefined;
  if (options.scheme === 'https') {
    if (options.phases) sim.phase(say('TLS 1.3 handshake', 'Bắt tay TLS 1.3'));
    tls = tlsHandshake(conn, {
      client: { serverName: options.host, ...options.tls?.client },
      server: { chain: options.tls?.chain ?? [] },
      ...(options.tls?.deferFinished ? { deferFinished: true } : {}),
      closeOnAlert: options.close === true,
    });
    if (!tls.ok) return { ...base, connect: connected, tls, stage: 'tls' };
    transport.tls = tls.session;
  }
  if (options.phases) sim.phase(say('HTTP', 'HTTP'));
  const sent = sendRequest(transport, options.request);
  if (!sent.ok) return { ...base, connect: connected, ...(tls ? { tls } : {}), stage: 'http' };
  const response = (options.router ?? shopRouter)(options.request, { scheme: options.scheme, host: options.host });
  const answered = sendResponse(transport, options.request, response);
  if (!answered.ok) return { ...base, connect: connected, ...(tls ? { tls } : {}), stage: 'http' };
  if (options.close) {
    if (options.phases) sim.phase(say('Close', 'Đóng kết nối'));
    close(conn, 'client', { timeWait: false });
  }
  return { ...base, connect: connected, ...(tls ? { tls } : {}), response, stage: 'done' };
}

// --- curl -v ----------------------------------------------------------------------------------

const ALERT_LONG: Record<number, string> = { 42: 'bad certificate', 45: 'certificate expired', 46: 'certificate unknown', 48: 'unknown CA' };

/**
 * What `curl -v` (curl 8.7.1 with OpenSSL 3) prints for a simulated fetch.
 * curl aborts the handshake on the first chain or date error and sends an
 * alert, but checks the host name only after the handshake has completed.
 */
export function curlVerbose(result: FetchResult, options: { command?: string; insecure?: boolean } = {}): string {
  const url = `${result.scheme}://${result.host}${result.port === (result.scheme === 'https' ? 443 : 80) ? '' : `:${result.port}`}${result.request.path}`;
  const ip = formatIp(result.ip);
  const lines = [`$ ${options.command ?? `curl -v${options.insecure ? ' -k' : ''} ${url}`}`, `* Host ${result.host}:${result.port} was resolved.`, '* IPv6: (none)', `* IPv4: ${ip}`, `*   Trying ${ip}:${result.port}...`];
  const { connect: connected } = result;
  if (connected.status !== 'established') {
    const reason = connected.status === 'refused' ? 'Connection refused' : connected.status === 'timeout' ? 'Connection timed out' : connected.errno === 'ENETUNREACH' ? 'Network is unreachable' : 'No route to host';
    lines.push(`* connect to ${ip} port ${result.port} from ${formatIp(result.clientIp)} port ${CLIENT_PORT} failed: ${reason}`);
    lines.push(`* Failed to connect to ${result.host} port ${result.port} after ${connected.elapsed} ms: Couldn't connect to server`, '* Closing connection');
    lines.push(connected.status === 'timeout' ? `curl: (28) Failed to connect to ${result.host} port ${result.port} after ${connected.elapsed} ms: Couldn't connect to server` : `curl: (7) Failed to connect to ${result.host} port ${result.port} after ${connected.elapsed} ms: Couldn't connect to server`);
    return lines.join('\n');
  }
  lines.push(`* Connected to ${result.host} (${ip}) port ${result.port}`);
  const tls = result.tls;
  if (result.scheme === 'https' && tls && !('delivery' in tls)) {
    const check = tls.check;
    lines.push('* ALPN: curl offers h2,http/1.1', '* TLSv1.3 (OUT), TLS handshake, Client hello (1):', '*  CAfile: /etc/ssl/certs/ca-certificates.crt', '*  CApath: /etc/ssl/certs');
    lines.push('* TLSv1.3 (IN), TLS handshake, Server hello (2):', '* TLSv1.3 (IN), TLS handshake, Encrypted Extensions (8):', '* TLSv1.3 (IN), TLS handshake, Certificate (11):');
    const verifyFails = !options.insecure && (!check.chainOk || !check.datesOk);
    if (verifyFails) {
      const alert = !check.chainOk ? 48 : check.expired.length > 0 ? 45 : 42;
      const message = curlTlsError(check);
      lines.push(`* TLSv1.3 (OUT), TLS alert, ${ALERT_LONG[alert] ?? ''} (${512 + alert}):`, `* ${message}`, '* Closing connection', `curl: (60) ${message}`, 'More details here: https://curl.se/docs/sslcerts.html', '');
      lines.push('curl failed to verify the legitimacy of the server and therefore could not', 'establish a secure connection to it. To learn more about this situation and', 'how to fix it, please visit the web page mentioned above.');
      return lines.join('\n');
    }
    lines.push(
      '* TLSv1.3 (IN), TLS handshake, CERT verify (15):',
      '* TLSv1.3 (IN), TLS handshake, Finished (20):',
      '* TLSv1.3 (OUT), TLS change cipher, Change cipher spec (1):',
      '* TLSv1.3 (OUT), TLS handshake, Finished (20):',
      `* SSL connection using TLSv1.3 / ${TLS_CIPHER} / x25519 / id-ecPublicKey`,
      '* ALPN: server accepted http/1.1',
    );
    const leaf = check.path[0];
    if (leaf) {
      lines.push('* Server certificate:', `*  subject: ${leaf.subject.replace(/ = /g, '=')}`, `*  start date: ${formatCertDate(leaf.notBefore)}`, `*  expire date: ${formatCertDate(leaf.notAfter)}`);
      if (check.nameOk) lines.push(`*  subjectAltName: host "${result.host}" matched cert's "${check.nameMatch ?? ''}"`);
      lines.push(`*  issuer: ${leaf.issuer.replace(/ = /g, '=').replace(/, /g, '; ')}`);
    }
    if (!check.nameOk && !options.insecure) {
      const message = curlTlsError(check);
      lines.push(`* ${message}`, '* Closing connection', `curl: (60) ${message}`, 'More details here: https://curl.se/docs/sslcerts.html');
      return lines.join('\n');
    }
    if (options.insecure && !check.ok) {
      const code = !check.chainOk ? (check.chainError?.code ?? 20) : check.expired.length > 0 ? 10 : 62;
      lines.push(`*  SSL certificate verify result: ${OPENSSL_VERIFY[code] ?? ''} (${code}), continuing anyway.`);
    } else {
      lines.push('*  SSL certificate verify ok.');
    }
  }
  if (!tls || tls.ok || result.scheme === 'http') {
    lines.push('* using HTTP/1.x', ...requestText(result.request, '\n').split('\n').slice(0, -1).map((line) => `> ${line}`));
    if (result.request.body) lines.push(`* upload completely sent off: ${byteLength(result.request.body)} bytes`);
    else lines.push('* Request completely sent off');
  }
  if (result.response) {
    const response = result.response;
    lines.push(...[statusLine(response), ...response.headers.map(([name, value]) => `${name}: ${value}`), ''].map((line) => `< ${line}`));
    if (response.body !== '') lines.push(response.body.replace(/\r\n/g, '\n').replace(/\n$/, ''));
    lines.push(`* Connection #0 to host ${result.host} left intact`);
  }
  return lines.join('\n');
}
