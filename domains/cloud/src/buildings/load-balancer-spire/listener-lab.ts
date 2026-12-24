import { L, same } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  ALB_NODE_IP,
  APP_RESPONSES,
  CERTS,
  certCovers,
  CLIENT_IP,
  clientHello,
  clientIpSeen,
  closedByTarget,
  cutDuringScaleIn,
  EXPORT_SECONDS,
  exportStatus,
  finish,
  forwardedFor,
  forwardedRequest,
  HC,
  HOST,
  IDLE_TIMEOUT_DEFAULT,
  IN_FLIGHT_SECONDS,
  keepAlive502s,
  listenerError,
  NODE_KEEP_ALIVE_DEFAULT,
  serverHello,
  SPOOFED_IP,
  spireStage,
  targetHealth,
  TARGET_PORT,
  TARGETS,
  terminalPanel,
  TG_NAME,
  TRAFFIC,
  type CertId,
  type ClientIpMode,
} from './spire';

/**
 * Lab: put orders-app behind orders-alb for real. The HTTPS listener must be
 * created with a certificate that browsers accept, the targets must pass
 * their health checks, the rate limiter must see the customer's address,
 * idle connections must never be closed from the target's side, the 40 s
 * export must not time out, and scale-in must not cut it off.
 */

const PATHS = ['/', '/healthz'];
const MATCHERS = ['200', '200-399'];

interface Settings {
  cert: CertId;
  path: string;
  matcher: string;
  clientIp: ClientIpMode;
  idleTimeout: number;
  keepAlive: number;
  deregistrationDelay: number;
}

function read(config: LabConfig): Settings {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.find((item) => item === value) ?? fallback);
  return {
    cert: pick(config.cert, ['wildcard', 'apex', 'cloudfront'] as const, 'apex'),
    path: pick(config.healthPath, PATHS, '/'),
    matcher: pick(config.matcher, MATCHERS, '200'),
    clientIp: pick(config.clientIp, ['socket', 'xff-first', 'xff-last'] as const, 'socket'),
    idleTimeout: number(config.idleTimeout, IDLE_TIMEOUT_DEFAULT, 1, 4000),
    keepAlive: number(config.keepAlive, NODE_KEEP_ALIVE_DEFAULT, 1, 600),
    deregistrationDelay: number(config.deregistrationDelay, 10, 0, 3600),
  };
}

const RATE_LIMIT = 100;

export const listenerLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Customers reach `https://shop.example.com` without certificate errors, both targets are healthy, the rate limiter sees each customer\'s own address, no request ends in a 502 or a 504, and scale-in cuts nothing off.',
    'Khách hàng vào được `https://shop.example.com` mà không gặp lỗi certificate, cả hai target đều healthy, rate limiter thấy đúng địa chỉ của từng khách, không yêu cầu nào kết thúc bằng 502 hay 504, và scale-in không cắt ngang yêu cầu nào.',
  ),
  brief: L(
    `The orders team is moving \`${HOST}\` behind the Application Load Balancer **orders-alb** in eu-west-1. Its HTTPS:443 listener forwards to the target group **${TG_NAME}**, two instances of orders-app on port ${TARGET_PORT}, which the Auto Scaling group registers and deregisters. orders-app is a Node.js service: \`/\` redirects visitors without a session to \`/login\` with a 302, \`/healthz\` answers 200, and a rate limiter allows ${RATE_LIMIT} requests per minute per client IP. Its slowest endpoint is a CSV export that sends nothing for ${EXPORT_SECONDS} s and then the whole file. The team lowered the deregistration delay from the default 300 s to 10 s to make deploys faster. Health checks use the ALB defaults: every ${HC.interval} s, ${HC.timeout} s timeout, ${HC.healthyThreshold} passes to become healthy. ACM holds three certificates: \`*.example.com\` and \`example.com\` in eu-west-1, and \`shop.example.com\` in us-east-1, which was made for CloudFront.`,
    `Nhóm orders đang chuyển \`${HOST}\` ra sau Application Load Balancer **orders-alb** ở eu-west-1. Listener HTTPS:443 của nó chuyển tiếp tới target group **${TG_NAME}**, gồm hai instance của orders-app ở cổng ${TARGET_PORT}, do Auto Scaling group register và deregister. orders-app là một dịch vụ Node.js: \`/\` chuyển hướng khách chưa có session sang \`/login\` bằng mã 302, \`/healthz\` trả về 200, và một rate limiter cho phép ${RATE_LIMIT} yêu cầu mỗi phút cho mỗi IP client. Endpoint chậm nhất của nó là export CSV, im lặng ${EXPORT_SECONDS} giây rồi gửi cả file một lượt. Nhóm đã hạ deregistration delay từ mặc định 300 giây xuống 10 giây để deploy nhanh hơn. Health check dùng mặc định của ALB: mỗi ${HC.interval} giây, timeout ${HC.timeout} giây, cần ${HC.healthyThreshold} lần đạt để được healthy. ACM có ba certificate: \`*.example.com\` và \`example.com\` ở eu-west-1, và \`shop.example.com\` ở us-east-1, vốn được tạo cho CloudFront.`,
  ),
  params: [
    {
      id: 'cert',
      kind: 'select',
      label: L('Listener certificate (ACM)', 'Certificate của listener (ACM)'),
      options: [
        { value: 'apex', label: same('example.com, www.example.com · eu-west-1') },
        { value: 'wildcard', label: same('*.example.com, example.com · eu-west-1') },
        { value: 'cloudfront', label: same('shop.example.com · us-east-1') },
      ],
      default: 'apex',
    },
    { id: 'healthPath', kind: 'select', label: L('Health check path', 'Đường dẫn health check'), options: PATHS.map((path) => ({ value: path, label: same(path) })), default: '/' },
    { id: 'matcher', kind: 'select', label: L('Health check success codes (matcher)', 'Mã thành công của health check (matcher)'), options: MATCHERS.map((matcher) => ({ value: matcher, label: same(matcher) })), default: '200' },
    {
      id: 'clientIp',
      kind: 'select',
      label: L('Where the rate limiter reads the client IP', 'Rate limiter đọc IP client từ đâu'),
      options: [
        { value: 'socket', label: L('The socket\'s remote address', 'Địa chỉ phía xa của socket') },
        { value: 'xff-first', label: L('The leftmost X-Forwarded-For entry', 'Mục ngoài cùng bên trái của X-Forwarded-For') },
        { value: 'xff-last', label: L('The rightmost X-Forwarded-For entry (trust one proxy)', 'Mục ngoài cùng bên phải của X-Forwarded-For (tin một proxy)') },
      ],
      default: 'socket',
    },
    { id: 'idleTimeout', kind: 'number', label: L('ALB idle timeout', 'Idle timeout của ALB'), min: 1, max: 4000, unit: 's', default: IDLE_TIMEOUT_DEFAULT },
    { id: 'keepAlive', kind: 'number', label: L('Node.js server.keepAliveTimeout', 'server.keepAliveTimeout của Node.js'), min: 1, max: 600, unit: 's', default: NODE_KEEP_ALIVE_DEFAULT },
    { id: 'deregistrationDelay', kind: 'number', label: L('Target group deregistration delay', 'Deregistration delay của target group'), min: 0, max: 3600, step: 5, unit: 's', default: 10 },
  ],
  simulate(config): Trace {
    const s = read(config);
    const cert = CERTS[s.cert];
    const stage = spireStage({ id: 'cloud-lb-listener-lab', title: L('orders-alb in production', 'orders-alb chạy production'), nodes: ['client', 'alb', 'app', 'app-b', 'asg'] });

    stage.t.phase(L('Create the listener', 'Tạo listener'));
    const error = listenerError(cert);
    stage.local('alb', {
      status: error ? 'error' : 'success',
      title: error ? same('CertificateNotFound') : same('CreateListener HTTPS:443'),
      detail: error
        ? say('{error}. ACM certificates are regional: a load balancer in eu-west-1 can only use certificates from eu-west-1. The us-east-1 copy exists only because CloudFront requires it there.', '{error}. Certificate ACM mang tính vùng: load balancer ở eu-west-1 chỉ dùng được certificate ở eu-west-1. Bản ở us-east-1 tồn tại chỉ vì CloudFront đòi nó ở đó.', { error: error ?? '' })
        : say('The listener is created with {names} as its default certificate.', 'Listener được tạo với {names} làm certificate mặc định.', { names: cert.names.join(', ') }),
    });
    if (error) {
      return finish(stage, { ok: false, code: 'no-listener', summary: L('There is no HTTPS listener, so nothing reaches the targets.', 'Không có listener HTTPS, nên không gì tới được target.') }, { listener: false });
    }

    const covers = certCovers(cert.names, HOST);
    stage.hop('client', 'alb', { title: same('ClientHello'), detail: say('SNI {host}.', 'SNI {host}.', { host: HOST }), packet: clientHello() });
    stage.hop('alb', 'client', {
      status: covers ? 'success' : 'error',
      title: same('Certificate'),
      detail: covers
        ? L('`*.example.com` covers `shop.example.com`. The browser accepts it.', '`*.example.com` bao được `shop.example.com`. Trình duyệt chấp nhận nó.')
        : L('No name on the certificate matches `shop.example.com`. Chrome shows `NET::ERR_CERT_COMMON_NAME_INVALID`; curl says `SSL: no alternative certificate subject name matches target host name \'shop.example.com\'`. The rest of this run continues as if the customer clicked through, so you can see the other problems.', 'Không tên nào trên certificate khớp `shop.example.com`. Chrome hiện `NET::ERR_CERT_COMMON_NAME_INVALID`; curl báo `SSL: no alternative certificate subject name matches target host name \'shop.example.com\'`. Phần còn lại của lần chạy này tiếp tục như thể khách hàng bấm bỏ qua, để bạn thấy các vấn đề khác.'),
      packet: serverHello(cert),
    });

    stage.t.phase(L('Health checks', 'Health check'));
    const health = targetHealth(s.path, s.matcher);
    const response = APP_RESPONSES[s.path] ?? APP_RESPONSES['/'];
    stage.hop('alb', 'app', { title: same(`GET ${s.path}`), detail: say('Every {i} s from each ALB node, with the matcher `{m}`.', 'Mỗi {i} giây từ mỗi node ALB, với matcher `{m}`.', { i: HC.interval, m: s.matcher }) });
    stage.hop('app', 'alb', { status: health.state === 'healthy' ? 'success' : 'error', title: same(`${health.code}`), detail: say('orders-app answers {code} on {path}.', 'orders-app trả lời {code} ở {path}.', { code: health.code, path: s.path }), state: [terminalPanel('curl-health', 'app', `curl -si localhost:${TARGET_PORT}${s.path}`, response?.lines ?? [])] });
    stage.local('alb', {
      status: health.state === 'healthy' ? 'success' : 'error',
      title: health.state === 'healthy' ? L('Both targets healthy', 'Cả hai target healthy') : L('Both targets unhealthy', 'Cả hai target unhealthy'),
      detail: health.state === 'healthy'
        ? say('{n} passes in a row: healthy {s} s after registration.', '{n} lần đạt liên tiếp: healthy {s} giây sau khi register.', { n: HC.healthyThreshold, s: health.healthyAt ?? 0 })
        : say('{code} is not in `{m}`. With every target unhealthy, the ALB fails open and sends traffic to all of them anyway, so the site works while every alarm fires, and an Auto Scaling group with ELB health checks keeps replacing the instances.', '{code} không nằm trong `{m}`. Khi mọi target đều unhealthy, ALB fail open và vẫn gửi lưu lượng tới tất cả, nên trang web vẫn chạy trong lúc mọi cảnh báo đều kêu, còn Auto Scaling group dùng ELB health check thì liên tục thay instance.', { code: health.code, m: s.matcher }),
      state: [terminalPanel('target-health', 'alb', `aws elbv2 describe-target-health --target-group-arn $TG --query 'TargetHealthDescriptions[*].[Target.Id,TargetHealth.State,TargetHealth.Reason]' --output text`, [TARGETS.a.id, TARGETS.b.id].map((id) => `${id}\t${health.state}\t${health.reason ?? 'None'}`))],
    });

    stage.t.phase(L('Who is the client?', 'Client là ai?'));
    const honest = forwardedFor(undefined, CLIENT_IP);
    const forged = forwardedFor(SPOOFED_IP, CLIENT_IP);
    const seen = clientIpSeen(s.clientIp, honest);
    const seenForged = clientIpSeen(s.clientIp, forged);
    stage.hop('client', 'alb', { title: same('GET /api/orders'), detail: L('A customer, and a scraper on the same address that adds its own `X-Forwarded-For` header to every request.', 'Một khách hàng, và một scraper ở cùng địa chỉ đó tự thêm header `X-Forwarded-For` của nó vào mọi yêu cầu.') });
    stage.hop('alb', 'app', { title: same('GET /api/orders'), detail: say('The scraper\'s header arrives as `{xff}`.', 'Header của scraper tới nơi dưới dạng `{xff}`.', { xff: forged }), packet: forwardedRequest('forged', 'GET /api/orders HTTP/1.1', forged, TARGETS.a.ip) });
    const clientIpFact = s.clientIp === 'socket' ? 'alb' : s.clientIp === 'xff-first' ? 'spoofable' : 'client';
    stage.local('app', {
      status: clientIpFact === 'client' ? 'success' : 'error',
      title: say('Rate limiter key: {ip}', 'Khoá của rate limiter: {ip}', { ip: seenForged }),
      detail:
        clientIpFact === 'alb'
          ? say('Every request arrives from an ALB node, such as {ip}. All customers share a handful of keys, and the limiter starts answering 429 to everyone at busy times.', 'Mọi yêu cầu đều tới từ một node ALB, như {ip}. Tất cả khách hàng dùng chung vài khoá, và rate limiter bắt đầu trả 429 cho tất cả mọi người lúc đông khách.', { ip: ALB_NODE_IP })
          : clientIpFact === 'spoofable'
            ? say('The leftmost entry is whatever the client wrote. The scraper becomes {ip}, a new address on every request, and is never limited.', 'Mục ngoài cùng bên trái là bất cứ thứ gì client tự ghi. Scraper trở thành {ip}, một địa chỉ mới cho mỗi yêu cầu, và không bao giờ bị giới hạn.', { ip: SPOOFED_IP })
            : say('The rightmost entry was written by the ALB itself: {ip}, the address the TCP connection really came from. Honest customers are {honest}, too.', 'Mục ngoài cùng bên phải do chính ALB ghi: {ip}, địa chỉ thật của kết nối TCP. Khách hàng trung thực cũng là {honest}.', { ip: seenForged, honest: seen }),
    });

    stage.t.phase(L('Idle connections', 'Kết nối rảnh'));
    const errors = keepAlive502s(s.keepAlive, s.idleTimeout);
    stage.local('alb', {
      status: errors === 0 ? 'success' : 'error',
      title: errors === 0 ? L('The ALB closes idle connections first', 'ALB đóng kết nối rảnh trước') : say('{n} × 502 per hour', '{n} × 502 mỗi giờ', { n: errors }),
      detail: errors === 0
        ? say('The target keeps idle connections for {ka} s, longer than the ALB\'s {idle} s, so it never closes one the ALB might still use.', 'Target giữ kết nối rảnh {ka} giây, lâu hơn {idle} giây của ALB, nên nó không bao giờ đóng một kết nối mà ALB còn có thể dùng.', { ka: s.keepAlive, idle: s.idleTimeout })
        : say('The target closes idle connections after {ka} s, the ALB keeps them for {idle} s. Of {reuses} reuses an hour, {closed} land on a connection the target has closed or is closing; about 1 in {loss} of those catches a request in flight.', 'Target đóng kết nối rảnh sau {ka} giây, ALB giữ chúng {idle} giây. Trong {reuses} lần dùng lại mỗi giờ, {closed} lần rơi vào kết nối mà target đã hoặc đang đóng; khoảng 1 trên {loss} lần như thế bắt trúng một yêu cầu đang bay.', { ka: s.keepAlive, idle: s.idleTimeout, reuses: TRAFFIC.reuses, closed: closedByTarget(s.keepAlive, s.idleTimeout), loss: TRAFFIC.lossOneIn }),
    });

    stage.t.phase(L('The slow export', 'Lần export chậm'));
    const exported = exportStatus(s.idleTimeout);
    stage.hop('client', 'alb', { title: same('GET /api/exports/orders.csv'), detail: say('The app sends nothing for {s} s while it builds the file.', 'Ứng dụng không gửi gì trong {s} giây khi đang dựng file.', { s: EXPORT_SECONDS }) });
    stage.hop('alb', 'app', { title: same('GET /api/exports/orders.csv'), detail: L('Forwarded to a target.', 'Được chuyển tiếp tới một target.') });
    if (exported === 200) {
      stage.after(EXPORT_SECONDS);
      stage.hop('app', 'alb', { status: 'success', title: same('200 OK'), detail: say('The file arrives after {s} s, inside the {idle} s idle timeout.', 'File tới sau {s} giây, vẫn trong idle timeout {idle} giây.', { s: EXPORT_SECONDS, idle: s.idleTimeout }) });
      stage.hop('alb', 'client', { status: 'success', title: same('200 OK'), detail: L('The download completes.', 'Tải xuống hoàn tất.') });
    } else {
      stage.after(s.idleTimeout);
      stage.hop('alb', 'client', { status: 'error', title: same('504 Gateway Timeout'), detail: say('No byte crossed the connection for {idle} s, so the ALB gave up on the target. The idle timeout also bounds how long a request may stay silent.', 'Không byte nào đi qua kết nối trong {idle} giây, nên ALB bỏ cuộc với target. Idle timeout cũng giới hạn thời gian một yêu cầu được phép im lặng.', { idle: s.idleTimeout }) });
    }

    stage.t.phase(L('Scale-in', 'Scale-in'));
    const cut = cutDuringScaleIn(s.deregistrationDelay);
    stage.hop('asg', 'alb', { title: same('DeregisterTargets'), detail: say('The group removes {id} while an export on it still needs {s} s.', 'Group gỡ {id} trong khi một lần export trên nó còn cần {s} giây.', { id: TARGETS.a.id, s: IN_FLIGHT_SECONDS }) });
    if (cut) {
      stage.after(s.deregistrationDelay);
      stage.local('alb', { status: 'error', title: L('Delay over, request cut', 'Hết delay, yêu cầu bị cắt'), detail: say('After {d} s the target is removed with the export still running. The customer\'s download fails half-way.', 'Sau {d} giây target bị gỡ trong khi export vẫn đang chạy. Lần tải xuống của khách hàng thất bại giữa chừng.', { d: s.deregistrationDelay }) });
    } else {
      stage.after(IN_FLIGHT_SECONDS);
      stage.local('alb', { status: 'success', title: L('Drained', 'Đã drain xong'), detail: say('The export finishes after {s} s; with nothing left in flight the deregistration completes early.', 'Export xong sau {s} giây; không còn gì dở dang nên việc deregister hoàn tất sớm.', { s: IN_FLIGHT_SECONDS }) });
    }
    stage.hop('asg', 'app', { title: same('TerminateInstances'), detail: L('Then the instance is terminated.', 'Sau đó instance bị kết thúc.') });
    stage.t.phase(undefined);

    const ok = covers && health.state === 'healthy' && clientIpFact === 'client' && errors === 0 && exported === 200 && !cut;
    return finish(
      stage,
      {
        ok,
        code: ok ? 'production-ready' : 'not-ready',
        summary: ok ? L('Valid certificate, healthy targets, real client addresses, no 502s or 504s, and a clean scale-in.', 'Certificate hợp lệ, target healthy, địa chỉ client thật, không 502 hay 504, và scale-in gọn gàng.') : L('orders-alb is serving, but not yet the way production needs it to.', 'orders-alb đang phục vụ, nhưng chưa theo cách production cần.'),
      },
      { listener: true, hostname: covers, healthy: health.state === 'healthy', healthCode: health.code, clientIp: clientIpFact, errors502: errors, export: exported, cut },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    const listener = f.listener === true;
    const errors = Number(f.errors502 ?? -1);
    return [
      { id: 'listener', label: L('The HTTPS:443 listener is created', 'Listener HTTPS:443 được tạo'), passed: listener },
      { id: 'hostname', label: L('The certificate covers `shop.example.com`', 'Certificate bao được `shop.example.com`'), passed: listener && f.hostname === true },
      { id: 'healthy', label: L('Both targets pass their health checks', 'Cả hai target qua được health check'), passed: listener && f.healthy === true, ...(f.healthCode !== undefined ? { detail: say('health check answer: {c}', 'câu trả lời health check: {c}', { c: String(f.healthCode) }) } : {}) },
      { id: 'client-ip', label: L('The rate limiter keys on the customer\'s real, unforgeable address', 'Rate limiter dùng địa chỉ thật, không giả mạo được của khách hàng làm khoá'), passed: listener && f.clientIp === 'client' },
      { id: 'no-502', label: L('No 502s from idle connections closed by the target', 'Không có 502 do target đóng kết nối rảnh'), passed: listener && errors === 0, ...(listener ? { detail: say('{n} per hour', '{n} mỗi giờ', { n: errors }) } : {}) },
      { id: 'export', label: say('The {s} s export completes without a 504', 'Lần export {s} giây hoàn tất mà không bị 504', { s: EXPORT_SECONDS }), passed: listener && f.export === 200 },
      { id: 'draining', label: L('Scale-in lets in-flight requests finish', 'Scale-in để các yêu cầu đang dở chạy xong'), passed: listener && f.cut === false },
    ];
  },
};
