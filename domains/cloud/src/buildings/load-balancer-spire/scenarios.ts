import { L, same } from '@techverse/i18n';
import type { Packet, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  accessLog,
  ALB_NODE_IP,
  ASG_NAME,
  CERTS,
  CLIENT_IP,
  clientHello,
  finish,
  forwardedFor,
  forwardedRequest,
  HOST,
  IDLE_TIMEOUT_DEFAULT,
  IN_FLIGHT_SECONDS,
  keepAlive502s,
  logPanel,
  NODE_KEEP_ALIVE_DEFAULT,
  serverHello,
  SSL_POLICY,
  spireStage,
  TARGET_PORT,
  TARGETS,
  TG_NAME,
} from './spire';

/**
 * Visualization: one HTTPS request through the listener, its rules and a
 * target group; the same kind of request losing the keep-alive race; and a
 * scale-in in which the leaving target drains before it is terminated.
 */

const API_TG = 'orders-api-tg';

const tcp = (id: string, summary: string, flags: string, from: string, to: string): Packet => ({
  id,
  summary,
  tone: 'tcp',
  layers: [{ name: 'TCP', fields: [{ name: 'Flags', value: flags }, { name: 'Source', value: from }, { name: 'Destination', value: to }] }],
});

export function httpsScenario(): Trace {
  const stage = spireStage({ id: 'cloud-lb-https-request', title: L('One HTTPS request through the ALB', 'Một yêu cầu HTTPS đi qua ALB'), nodes: ['client', 'alb', 'app', 'app-b'] });
  stage.t.phase(L('TLS at the listener', 'TLS tại listener'));
  stage.hop('client', 'alb', {
    title: same('ClientHello'),
    detail: say('The browser resolved {host}, a CNAME to the ALB\'s DNS name, got one address per enabled Availability Zone, and opens TLS to one of them.', 'Trình duyệt phân giải {host}, một CNAME trỏ tới tên DNS của ALB, nhận về mỗi Availability Zone đang bật một địa chỉ, và mở TLS tới một trong số đó.', { host: HOST }),
    packet: clientHello(),
  });
  stage.local('alb', {
    title: L('Listener HTTPS:443 picks a certificate', 'Listener HTTPS:443 chọn certificate'),
    detail: L('TLS ends here. The listener holds a default certificate and optionally more for SNI; it picks the one whose names match the SNI and negotiates with the ciphers its security policy allows.', 'TLS kết thúc tại đây. Listener giữ một certificate mặc định và có thể thêm vài cái nữa cho SNI; nó chọn cái có tên khớp với SNI và thương lượng bằng các cipher mà security policy của nó cho phép.'),
    state: [{ id: 'listener', nodeId: 'alb', title: same('Listener'), rows: [{ label: 'Protocol:Port', value: 'HTTPS:443' }, { label: 'SslPolicy', value: SSL_POLICY }, { label: L('Certificate (default)', 'Certificate (mặc định)'), value: CERTS.wildcard.arn }, { label: L('Names', 'Các tên'), value: CERTS.wildcard.names.join(', ') }] }],
  });
  stage.hop('alb', 'client', { status: 'success', title: same('ServerHello, Certificate'), detail: L('`*.example.com` covers `shop.example.com`: a wildcard stands for exactly one label. The handshake completes and the browser sends its request, encrypted.', '`*.example.com` bao được `shop.example.com`: wildcard thay cho đúng một nhãn. Handshake hoàn tất và trình duyệt gửi yêu cầu của nó, đã mã hoá.'), packet: serverHello(CERTS.wildcard) });

  stage.t.phase(L('Rules', 'Rule'));
  stage.hop('client', 'alb', { title: same('GET /api/orders/8812'), detail: L('HTTP/2 inside TLS. The ALB decrypts it and can now read the host, path, headers and query string, which is what its rules match on.', 'HTTP/2 bên trong TLS. ALB giải mã nó và giờ đọc được host, path, header và query string, chính là những thứ các rule của nó so khớp.') });
  stage.local('alb', {
    title: L('Rules in priority order', 'Rule theo thứ tự ưu tiên'),
    detail: say('Rules are tried from the lowest priority number up; the first whose conditions all match wins, and the default action catches the rest. Rule 20 forwards to {tg}.', 'Các rule được thử từ số ưu tiên nhỏ nhất trở lên; rule đầu tiên khớp mọi điều kiện sẽ thắng, và default action hứng phần còn lại. Rule 20 chuyển tiếp tới {tg}.', { tg: API_TG }),
    state: [
      {
        id: 'rules',
        nodeId: 'alb',
        title: L('Listener rules', 'Rule của listener'),
        columns: ['Priority', 'Condition', 'Action', L('Result', 'Kết quả')],
        rows: [
          ['10', 'host-header admin.example.com', 'authenticate-oidc, forward admin-tg', L('no match', 'không khớp')],
          ['20', 'path-pattern /api/*', `forward ${API_TG}`, L('match', 'khớp')],
          ['default', '-', 'forward web-tg', L('not reached', 'không xét tới')],
        ],
      },
    ],
  });
  stage.local('alb', {
    title: L('Choose a healthy target', 'Chọn một target healthy'),
    detail: L('The target group has two healthy targets in two zones. Cross-zone load balancing is always on for an ALB, so this node may pick either. It reuses an idle keep-alive connection to the target rather than opening a new one.', 'Target group có hai target healthy ở hai zone. Với ALB, cân bằng tải giữa các zone luôn bật, nên node này được chọn bất kỳ cái nào. Nó dùng lại một kết nối keep-alive đang rảnh tới target thay vì mở kết nối mới.'),
    state: [{ id: 'targets', nodeId: 'alb', title: say('Targets of {tg}', 'Target của {tg}', { tg: API_TG }), columns: ['Target', 'AZ', 'State'], rows: [[`${TARGETS.a.id}:${TARGET_PORT}`, TARGETS.a.az, 'healthy'], [`${TARGETS.b.id}:${TARGET_PORT}`, TARGETS.b.az, 'healthy']] }],
  });

  stage.t.phase(L('To the target and back', 'Tới target và quay về'));
  stage.hop('alb', 'app', {
    title: same('GET /api/orders/8812'),
    detail: L('Plain HTTP/1.1 inside the VPC, from the ALB node\'s own address. The client\'s address travels in `X-Forwarded-For`, the original scheme in `X-Forwarded-Proto`.', 'HTTP/1.1 thuần bên trong VPC, từ chính địa chỉ của node ALB. Địa chỉ của client đi trong `X-Forwarded-For`, scheme ban đầu trong `X-Forwarded-Proto`.'),
    packet: forwardedRequest('forwarded', 'GET /api/orders/8812 HTTP/1.1', forwardedFor(undefined, CLIENT_IP), TARGETS.a.ip),
  });
  stage.hop('app', 'alb', { duration: 23, status: 'success', title: same('200 OK'), detail: L('The app answers in 23 ms and keeps the connection open for the next request.', 'Ứng dụng trả lời trong 23 ms và giữ kết nối mở cho yêu cầu tiếp theo.') });
  stage.hop('alb', 'client', {
    status: 'success',
    title: same('200 OK'),
    detail: L('Back to the browser over the TLS session. The ALB writes one access-log entry per request, with the three timings and both status codes.', 'Quay về trình duyệt qua phiên TLS. ALB ghi một dòng access log cho mỗi yêu cầu, kèm ba mốc thời gian và cả hai mã trạng thái.'),
    state: [logPanel('log', [accessLog({ time: '2026-12-23T09:14:07.412310Z', client: `${CLIENT_IP}:52114`, target: `${TARGETS.a.ip}:${TARGET_PORT}`, timings: ['0.000', '0.023', '0.000'], elb: '200', targetStatus: '200', request: `GET https://${HOST}:443/api/orders/8812 HTTP/2.0`, rule: '20' })])],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'served', summary: L('TLS ended at the listener, rule 20 chose the target group, and a healthy target answered through a reused connection.', 'TLS kết thúc tại listener, rule 20 chọn target group, và một target healthy trả lời qua một kết nối được dùng lại.') });
}

export function keepAliveScenario(): Trace {
  const keepAlive = NODE_KEEP_ALIVE_DEFAULT;
  const stage = spireStage({ id: 'cloud-lb-keep-alive-race', title: L('An idle connection, closed from the wrong end', 'Một kết nối rảnh bị đóng từ sai phía'), nodes: ['client', 'alb', 'app'] });
  const conn = `${ALB_NODE_IP}:41022 → ${TARGETS.a.ip}:${TARGET_PORT}`;
  stage.t.phase(L('A reusable connection', 'Một kết nối dùng lại được'));
  stage.hop('alb', 'app', { title: same('GET /api/orders/8812'), detail: say('On connection {c}.', 'Trên kết nối {c}.', { c: conn }), packet: forwardedRequest('first', 'GET /api/orders/8812 HTTP/1.1', CLIENT_IP, TARGETS.a.ip) });
  stage.hop('app', 'alb', {
    status: 'success',
    title: same('200 OK'),
    detail: L('Node.js answers with `Connection: keep-alive` and `Keep-Alive: timeout=5`: it will close this socket after 5 idle seconds. The ALB does not read that header; it keeps its own clock.', 'Node.js trả lời với `Connection: keep-alive` và `Keep-Alive: timeout=5`: nó sẽ đóng socket này sau 5 giây rảnh. ALB không đọc header đó; nó giữ đồng hồ riêng của mình.'),
  });
  stage.local('alb', {
    title: L('Back in the pool', 'Quay lại pool'),
    detail: say('The ALB will keep the idle connection for up to its idle timeout, {idle} s. The target gives up after {ka} s. For {gap} seconds of every idle period the two ends disagree about whether the connection exists.', 'ALB sẽ giữ kết nối rảnh tới tối đa idle timeout của nó, {idle} giây. Target bỏ cuộc sau {ka} giây. Trong {gap} giây của mỗi khoảng rảnh, hai đầu không đồng ý với nhau rằng kết nối còn tồn tại hay không.', { idle: IDLE_TIMEOUT_DEFAULT, ka: keepAlive, gap: IDLE_TIMEOUT_DEFAULT - keepAlive }),
    state: [{ id: 'timeouts', nodeId: 'alb', title: L('Timeouts', 'Các timeout'), rows: [{ label: 'idle_timeout.timeout_seconds (ALB)', value: String(IDLE_TIMEOUT_DEFAULT) }, { label: 'server.keepAliveTimeout (Node.js)', value: `${keepAlive * 1000} ms`, changed: true }] }],
  });

  stage.t.phase(L('The race', 'Cuộc đua'));
  stage.after(keepAlive);
  stage.hop('client', 'alb', { title: same('POST /api/orders'), detail: L('A customer places an order exactly as the target\'s timer fires.', 'Một khách hàng đặt hàng đúng lúc bộ đếm giờ của target nổ.') });
  stage.hop('app', 'alb', { title: same('FIN'), detail: L('Node.js closes the idle socket. The FIN is on the wire.', 'Node.js đóng socket rảnh. Gói FIN đang trên đường đi.'), packet: tcp('fin', `${TARGETS.a.ip}:${TARGET_PORT} → ${ALB_NODE_IP}:41022 [FIN, ACK]`, 'FIN, ACK', `${TARGETS.a.ip}:${TARGET_PORT}`, `${ALB_NODE_IP}:41022`) });
  stage.hop('alb', 'app', { status: 'dropped', title: same('POST /api/orders'), detail: L('The ALB had already picked this connection from its pool before the FIN arrived, and writes the request into it.', 'ALB đã lấy kết nối này từ pool trước khi gói FIN tới, và ghi yêu cầu vào đó.') });
  stage.hop('app', 'alb', { status: 'error', title: same('RST'), detail: L('The target\'s kernel has no socket for this data any more and answers with a reset.', 'Kernel của target không còn socket nào cho dữ liệu này và trả lời bằng một gói reset.'), packet: tcp('rst', `${TARGETS.a.ip}:${TARGET_PORT} → ${ALB_NODE_IP}:41022 [RST]`, 'RST', `${TARGETS.a.ip}:${TARGET_PORT}`, `${ALB_NODE_IP}:41022`) });
  stage.hop('alb', 'client', {
    status: 'error',
    title: same('502 Bad Gateway'),
    detail: L('"The target closed the connection with a TCP RST or a TCP FIN while the load balancer had an outstanding request to the target." The ALB does not retry a request it already sent. The app never logged it, so its own error rate stays at zero.', '"The target closed the connection with a TCP RST or a TCP FIN while the load balancer had an outstanding request to the target." ALB không thử lại yêu cầu mà nó đã gửi đi. Ứng dụng chưa từng ghi log yêu cầu đó, nên tỷ lệ lỗi của chính nó vẫn bằng không.'),
    state: [
      logPanel('log', [accessLog({ time: '2026-12-23T09:14:12.418004Z', client: `${CLIENT_IP}:52120`, target: `${TARGETS.a.ip}:${TARGET_PORT}`, timings: ['0.000', '0.001', '-1'], elb: '502', targetStatus: '-', request: `POST https://${HOST}:443/api/orders HTTP/2.0`, rule: '20' })]),
      { id: 'metrics', nodeId: 'alb', title: L('CloudWatch, this hour', 'CloudWatch, giờ này'), rows: [{ label: 'HTTPCode_ELB_502_Count', value: String(keepAlive502s(keepAlive, IDLE_TIMEOUT_DEFAULT)), changed: true }, { label: 'HTTPCode_Target_5XX_Count', value: '0' }] },
    ],
  });
  stage.t.phase(L('The fix', 'Cách sửa'));
  stage.local('app', {
    status: 'success',
    title: L('Outlive the load balancer', 'Sống lâu hơn load balancer'),
    detail: say('Set `server.keepAliveTimeout = 65000` and `server.headersTimeout = 66000` (above the ALB\'s {idle} s). Now the ALB is always the side that closes an idle connection, and it never reuses one it has closed.', 'Đặt `server.keepAliveTimeout = 65000` và `server.headersTimeout = 66000` (lớn hơn {idle} giây của ALB). Giờ ALB luôn là phía đóng kết nối rảnh, và nó không bao giờ dùng lại một kết nối mà chính nó đã đóng.', { idle: IDLE_TIMEOUT_DEFAULT }),
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: '502', summary: L('The target closed an idle connection the ALB was about to reuse. The customer got a 502 that no application log shows.', 'Target đóng một kết nối rảnh mà ALB sắp dùng lại. Khách hàng nhận 502 mà không log ứng dụng nào ghi nhận.') }, { keepAlive, idleTimeout: IDLE_TIMEOUT_DEFAULT });
}

export function scaleInScenario(): Trace {
  const stage = spireStage({ id: 'cloud-lb-scale-in', title: L('Scale-in without dropping a request', 'Scale-in mà không đánh rơi yêu cầu nào'), nodes: ['client', 'alb', 'app', 'app-b', 'asg'] });
  stage.t.phase(L('Scale-in', 'Scale-in'));
  stage.local('asg', {
    title: L('Desired capacity 3 → 2', 'Desired capacity 3 → 2'),
    detail: say('A target-tracking policy on `ALBRequestCountPerTarget` lowers desired capacity. The termination policy picks {id}.', 'Một target-tracking policy theo `ALBRequestCountPerTarget` hạ desired capacity. Termination policy chọn {id}.', { id: TARGETS.a.id }),
  });
  stage.hop('asg', 'alb', {
    title: same('DeregisterTargets'),
    detail: say('Because the group lists {tg} in its target groups, it deregisters the instance before terminating it, just as it registered it at launch.', 'Vì group khai báo {tg} trong danh sách target group của nó, nó deregister instance trước khi kết thúc, giống như đã register lúc khởi chạy.', { tg: TG_NAME }),
  });
  stage.local('alb', {
    title: L('Target draining', 'Target đang draining'),
    detail: L('No new requests go to a draining target. Requests already in flight may finish, for up to the deregistration delay (default 300 s).', 'Không yêu cầu mới nào được gửi tới target đang draining. Các yêu cầu đang dở được phép chạy xong, tối đa trong deregistration delay (mặc định 300 giây).'),
    state: [{ id: 'targets', nodeId: 'alb', title: L('Target health', 'Sức khoẻ target'), columns: ['Target', 'State', 'Reason'], rows: [[TARGETS.a.id, 'draining', 'Target.DeregistrationInProgress'], [TARGETS.b.id, 'healthy', '-']] }],
  });
  stage.hop('client', 'alb', { title: same('GET /api/orders/8813'), detail: L('A new request arrives.', 'Một yêu cầu mới tới.') });
  stage.hop('alb', 'app-b', { title: same('GET /api/orders/8813'), detail: L('It goes to a healthy target only.', 'Nó chỉ được gửi tới target healthy.'), packet: forwardedRequest('new', 'GET /api/orders/8813 HTTP/1.1', CLIENT_IP, TARGETS.b.ip) });
  stage.hop('app-b', 'alb', { status: 'success', title: same('200 OK'), detail: L('Served by the target that stays.', 'Được phục vụ bởi target ở lại.') });
  stage.hop('alb', 'client', { status: 'success', title: same('200 OK'), detail: L('The customer sees nothing.', 'Khách hàng không nhận ra gì.') });

  stage.t.phase(L('Draining', 'Draining'));
  stage.after(IN_FLIGHT_SECONDS);
  stage.hop('app', 'alb', { status: 'success', title: same('200 OK (orders.csv)'), detail: say('An export that began 2 s before the scale-in finishes {s} s later, on the draining target.', 'Một lần export bắt đầu 2 giây trước scale-in hoàn tất {s} giây sau đó, trên target đang draining.', { s: IN_FLIGHT_SECONDS }) });
  stage.local('alb', { status: 'success', title: L('Deregistration complete', 'Deregister hoàn tất'), detail: L('With no request left in flight, the ALB completes the deregistration without waiting for the rest of the delay.', 'Không còn yêu cầu nào dở dang, ALB hoàn tất việc deregister mà không chờ hết phần còn lại của delay.') });
  stage.hop('asg', 'app', {
    title: same('TerminateInstances'),
    detail: say('Only now does {asg} terminate the instance. A lifecycle hook on `autoscaling:EC2_INSTANCE_TERMINATING` could hold it a little longer, for example to ship logs.', 'Tới lúc này {asg} mới kết thúc instance. Một lifecycle hook trên `autoscaling:EC2_INSTANCE_TERMINATING` có thể giữ nó thêm một chút, ví dụ để đẩy log đi.', { asg: ASG_NAME }),
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'drained', summary: L('The leaving target stopped getting new requests, finished the one it had, and was terminated afterwards.', 'Target sắp rời đi không nhận yêu cầu mới, làm xong yêu cầu đang có, rồi mới bị kết thúc.') }, { drainedAfter: IN_FLIGHT_SECONDS });
}
