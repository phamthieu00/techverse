import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type StepInput, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * A deterministic model of an Application Load Balancer in front of an Auto
 * Scaling group, small enough to reason about and close enough to AWS to
 * teach with:
 *
 *   - an HTTPS listener needs an ACM certificate from its own region, and the
 *     browser checks that the certificate names the host it asked for;
 *   - a target is healthy when its health-check path answers with a code the
 *     matcher accepts (the default matcher is `200`);
 *   - the ALB appends the address it received a request from to
 *     `X-Forwarded-For`, so only the rightmost entry can be trusted;
 *   - when the target's keep-alive timeout is not longer than the ALB's idle
 *     timeout, the target closes idle connections the ALB may still reuse,
 *     and a fixed share of those races become 502s;
 *   - a request that sends no bytes for longer than the idle timeout ends in
 *     a 504, and a deregistration delay shorter than an in-flight request
 *     cuts it off during scale-in.
 *
 * Times are in seconds and are fixed, not measured.
 */

export const REGION = 'eu-west-1';
export const ACCOUNT = '123456789012';
export const HOST = 'shop.example.com';
export const ALB_NAME = 'orders-alb';
export const ALB_ID = `app/${ALB_NAME}/50dc6c495c0c9188`;
export const ALB_DNS = `${ALB_NAME}-1185392040.${REGION}.elb.amazonaws.com`;
export const TG_NAME = 'orders-tg';
export const TG_ARN = `arn:aws:elasticloadbalancing:${REGION}:${ACCOUNT}:targetgroup/${TG_NAME}/6d0ecf831eec9f09`;
export const ASG_NAME = 'orders-asg';
export const SSL_POLICY = 'ELBSecurityPolicy-TLS13-1-2-2021-06';
export const CLIENT_IP = '203.0.113.45';
export const SPOOFED_IP = '198.51.100.7';
export const ALB_NODE_IP = '10.0.1.37';
export const TARGET_PORT = 8080;

export const TARGETS = {
  a: { id: 'i-0a51c3e7b9d2f4086', ip: '10.0.11.24', az: `${REGION}a` },
  b: { id: 'i-07e2b4d6f8a1c3950', ip: '10.0.12.61', az: `${REGION}b` },
} as const;

// --- Certificates -------------------------------------------------------------------------

export type CertId = 'wildcard' | 'apex' | 'cloudfront';

export interface Certificate {
  id: CertId;
  arn: string;
  region: string;
  /** The domain name and subject alternative names. */
  names: string[];
}

export const CERTS: Record<CertId, Certificate> = {
  wildcard: { id: 'wildcard', arn: `arn:aws:acm:${REGION}:${ACCOUNT}:certificate/3b1f6c2e-8a4d-4f0e-9c57-1d2e3f4a5b6c`, region: REGION, names: ['*.example.com', 'example.com'] },
  apex: { id: 'apex', arn: `arn:aws:acm:${REGION}:${ACCOUNT}:certificate/9e4d2a71-5c3b-4e8f-a106-7b2c9d8e1f30`, region: REGION, names: ['example.com', 'www.example.com'] },
  cloudfront: { id: 'cloudfront', arn: `arn:aws:acm:us-east-1:${ACCOUNT}:certificate/c5a8e1d4-2f7b-4a93-8e60-4d1b3c2a9f17`, region: 'us-east-1', names: ['shop.example.com'] },
};

/** A name matches exactly, or through a wildcard that stands for exactly one leftmost label. */
export function certCovers(names: string[], host: string): boolean {
  return names.some((name) => name === host || (name.startsWith('*.') && host.endsWith(name.slice(1)) && host.split('.').length === name.split('.').length));
}

/** The error CreateListener returns for a certificate from another region, or nothing. */
export function listenerError(cert: Certificate): string | undefined {
  if (cert.region === REGION) return undefined;
  return `An error occurred (CertificateNotFound) when calling the CreateListener operation: Certificate '${cert.arn}' not found`;
}

// --- Health checks ------------------------------------------------------------------------

/** The ALB defaults for an HTTP target group, except the port, which is the traffic port. */
export const HC = { interval: 30, timeout: 5, healthyThreshold: 5, unhealthyThreshold: 2, port: TARGET_PORT } as const;

/** What orders-app answers, per path, to a request without a session cookie. */
export const APP_RESPONSES: Record<string, { status: number; lines: string[] }> = {
  '/': { status: 302, lines: ['HTTP/1.1 302 Found', 'Location: /login?next=%2F', 'Content-Length: 0'] },
  '/healthz': { status: 200, lines: ['HTTP/1.1 200 OK', 'Content-Type: application/json', '', '{"status":"UP"}'] },
};

/** `200`, `200-399` or `200,302`: the forms the ALB matcher accepts. */
export function matcherAccepts(matcher: string, code: number): boolean {
  return matcher.split(',').some((part) => {
    const [low, high] = part.trim().split('-').map(Number);
    if (low === undefined || Number.isNaN(low)) return false;
    return high === undefined ? code === low : code >= low && code <= high;
  });
}

export interface TargetHealth {
  state: 'healthy' | 'unhealthy';
  code: number;
  reason?: string;
  description?: string;
  /** Seconds after registration when the target becomes healthy. */
  healthyAt?: number;
}

export function targetHealth(path: string, matcher: string): TargetHealth {
  const code = APP_RESPONSES[path]?.status ?? 404;
  if (matcherAccepts(matcher, code)) return { state: 'healthy', code, healthyAt: (HC.healthyThreshold - 1) * HC.interval };
  return { state: 'unhealthy', code, reason: 'Target.ResponseCodeMismatch', description: `Health checks failed with these codes: [${code}]` };
}

// --- Idle timeout, keep-alive and the 502 race --------------------------------------------

export const IDLE_TIMEOUT_DEFAULT = 60;
/** Node.js `server.keepAliveTimeout`: 5000 ms. */
export const NODE_KEEP_ALIVE_DEFAULT = 5;

/**
 * One hour on one target: the ALB reuses an idle connection 40,000 times,
 * after idle gaps that are exponentially distributed with a mean of 6 s. A
 * connection the target closes first is a race the ALB can lose; 1 in 200
 * such closes catches a request in flight and becomes a 502.
 */
export const TRAFFIC = { reuses: 40_000, meanGap: 6, lossOneIn: 200 } as const;

/** Connections the target closes while the ALB still counts them as reusable, per hour. */
export function closedByTarget(keepAlive: number, idleTimeout: number): number {
  if (keepAlive > idleTimeout) return 0;
  const share = Math.exp(-keepAlive / TRAFFIC.meanGap) - Math.exp(-idleTimeout / TRAFFIC.meanGap);
  return Math.round(TRAFFIC.reuses * share);
}

/** 502s per hour caused by the keep-alive race. Equal timeouts still race. */
export function keepAlive502s(keepAlive: number, idleTimeout: number): number {
  if (keepAlive > idleTimeout) return 0;
  return Math.max(1, Math.round(closedByTarget(keepAlive, idleTimeout) / TRAFFIC.lossOneIn));
}

/** The CSV export sends nothing until it is done, 40 s after the request. */
export const EXPORT_SECONDS = 40;

export const exportStatus = (idleTimeout: number): 200 | 504 => (idleTimeout > EXPORT_SECONDS ? 200 : 504);

/** An export started just before scale-in still needs this long. */
export const IN_FLIGHT_SECONDS = 38;

export const cutDuringScaleIn = (deregistrationDelay: number) => deregistrationDelay < IN_FLIGHT_SECONDS;

// --- Client IP ----------------------------------------------------------------------------

export type ClientIpMode = 'socket' | 'xff-first' | 'xff-last';

/** The ALB's default `append` mode: whatever the client sent, then the address the ALB saw. */
export const forwardedFor = (incoming: string | undefined, peer: string) => (incoming ? `${incoming}, ${peer}` : peer);

export function clientIpSeen(mode: ClientIpMode, xff: string): string {
  const entries = xff.split(',').map((entry) => entry.trim());
  if (mode === 'socket') return ALB_NODE_IP;
  return (mode === 'xff-first' ? entries[0] : entries[entries.length - 1]) ?? ALB_NODE_IP;
}

// --- Traces -------------------------------------------------------------------------------

export type NodeId = 'client' | 'alb' | 'app' | 'app-b' | 'asg';

const LANES: NodeId[] = ['client', 'alb', 'app', 'app-b', 'asg'];

export interface SpireStage {
  t: TraceBuilder;
  hop(from: NodeId, to: NodeId, step: StepInput): void;
  local(node: NodeId, step: StepInput): void;
  /** The next step starts `seconds` later than it otherwise would. */
  after(seconds: number): void;
}

export function spireStage(init: { id: string; title: LocalizedText; nodes: NodeId[] }): SpireStage {
  const present = new Set(init.nodes);
  const all: Record<NodeId, TraceNode> = {
    client: { id: 'client', kind: 'client', label: L('Customer', 'Khách hàng'), caption: CLIENT_IP, position: { x: 0, y: 120 } },
    alb: { id: 'alb', kind: 'loadbalancer', label: same('Application Load Balancer'), caption: `${ALB_NAME} · HTTPS :443`, position: { x: 300, y: 120 } },
    app: { id: 'app', kind: 'server', label: L('Target in eu-west-1a', 'Target ở eu-west-1a'), caption: `${TARGETS.a.id} · ${TARGETS.a.ip}:${TARGET_PORT}`, position: { x: 620, y: 40 } },
    'app-b': { id: 'app-b', kind: 'server', label: L('Target in eu-west-1b', 'Target ở eu-west-1b'), caption: `${TARGETS.b.id} · ${TARGETS.b.ip}:${TARGET_PORT}`, position: { x: 620, y: 220 } },
    asg: { id: 'asg', kind: 'service', label: same('Auto Scaling group'), caption: ASG_NAME, position: { x: 300, y: 320 } },
  };
  const candidates: TraceLink[] = [
    { id: 'client-alb', a: 'client', b: 'alb', label: 'HTTPS :443' },
    { id: 'alb-app', a: 'alb', b: 'app', label: `HTTP :${TARGET_PORT}` },
    { id: 'alb-app-b', a: 'alb', b: 'app-b', label: `HTTP :${TARGET_PORT}` },
    { id: 'asg-alb', a: 'asg', b: 'alb', label: 'ELB API', logical: true },
    { id: 'asg-app', a: 'asg', b: 'app', label: 'EC2 API', logical: true },
  ];
  const lanes = LANES.filter((id) => present.has(id));
  const t = traceBuilder({
    id: init.id,
    title: init.title,
    nodes: lanes.map((id) => all[id]),
    links: candidates.filter((link) => present.has(link.a as NodeId) && present.has(link.b as NodeId)),
    lanes,
  });
  let delay = 0;
  const take = (step: StepInput): StepInput => {
    const wait = delay + (step.wait ?? 0);
    delay = 0;
    return wait > 0 ? { ...step, wait } : step;
  };
  return {
    t,
    hop: (from, to, step) => void t.hop(from, to, take(step)),
    local: (node, step) => void t.local(node, take(step)),
    after: (seconds) => {
      delay += seconds * 1000;
    },
  };
}

/** What a command printed, one row per line. */
export function terminalPanel(id: string, nodeId: NodeId, command: string, lines: string[]): StatePanel {
  return { id, nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: (lines.length ? lines : ['(no output)']).map((line) => [line]) };
}

export function logPanel(id: string, lines: string[]): StatePanel {
  return { id, nodeId: 'alb', title: L('ALB access log', 'Access log của ALB'), columns: [`s3://orders-alb-logs/AWSLogs/${ACCOUNT}/elasticloadbalancing/${REGION}/2026/12/23/`], rows: lines.map((line) => [line]) };
}

export function clientHello(): Packet {
  return {
    id: 'client-hello',
    summary: `TLSv1.3 Client Hello, SNI=${HOST}`,
    tone: 'tls',
    layers: [
      { name: 'TCP', fields: [{ name: 'Destination', value: `${ALB_DNS} → 34.248.17.92:443` }] },
      {
        name: 'TLS',
        summary: 'ClientHello',
        fields: [
          { name: 'server_name (SNI)', value: HOST, note: L('The listener uses SNI to pick a certificate when it has several, and the browser later checks that the certificate names this host.', 'Listener dùng SNI để chọn certificate khi nó có nhiều cái, và sau đó trình duyệt kiểm tra certificate có ghi đúng host này không.') },
          { name: 'supported_versions', value: 'TLS 1.3, TLS 1.2' },
          { name: 'ALPN', value: 'h2, http/1.1' },
        ],
      },
    ],
  };
}

export function serverHello(cert: Certificate): Packet {
  return {
    id: 'server-hello',
    summary: 'TLSv1.3 Server Hello, Certificate, Finished',
    tone: 'tls',
    layers: [
      {
        name: 'TLS',
        summary: 'ServerHello',
        fields: [
          { name: 'cipher_suite', value: 'TLS_AES_128_GCM_SHA256' },
          { name: 'Certificate subject / SANs', value: cert.names.join(', ') },
          { name: 'Issuer', value: 'Amazon RSA 2048 M03', note: L('ACM public certificates are issued by Amazon\'s CA, free, and renewed automatically while the DNS validation record stays in place.', 'Certificate public của ACM do CA của Amazon cấp, miễn phí, và tự gia hạn chừng nào bản ghi DNS validation còn đó.') },
        ],
      },
    ],
  };
}

/** The request as it leaves the ALB for a target: plain HTTP/1.1 with the X-Forwarded-* headers added. */
export function forwardedRequest(id: string, line: string, xff: string, targetIp: string): Packet {
  return {
    id,
    summary: `${line} (to ${targetIp}:${TARGET_PORT})`,
    tone: 'http',
    layers: [
      { name: 'IPv4', fields: [{ name: 'Source', value: ALB_NODE_IP, note: L('The ALB opens its own connection to the target, so the packet comes from the ALB node\'s address in your subnet, not from the customer.', 'ALB mở kết nối riêng của nó tới target, nên gói tin đến từ địa chỉ của node ALB trong subnet của bạn, không phải từ khách hàng.') }, { name: 'Destination', value: targetIp }] },
      {
        name: 'HTTP',
        summary: line,
        fields: [
          { name: 'Host', value: HOST },
          { name: 'X-Forwarded-For', value: xff, note: L('In the default append mode the ALB adds the address it received the request from at the end. Everything to its left came from the client and can say anything.', 'Ở chế độ append mặc định, ALB thêm địa chỉ mà nó nhận yêu cầu vào cuối. Mọi thứ phía bên trái do client gửi và có thể ghi bất cứ gì.') },
          { name: 'X-Forwarded-Proto', value: 'https' },
          { name: 'X-Forwarded-Port', value: '443' },
          { name: 'X-Amzn-Trace-Id', value: 'Root=1-6769283f-4c2b1e0d9a8f7e6d5c4b3a29' },
        ],
      },
    ],
  };
}

export interface LogLine {
  time: string;
  client: string;
  target: string;
  timings: [string, string, string];
  elb: string;
  targetStatus: string;
  request: string;
  rule: string;
}

/** The first fields of an ALB access log entry, in their real order. */
export function accessLog(line: LogLine): string {
  return `https ${line.time} ${ALB_ID} ${line.client} ${line.target} ${line.timings.join(' ')} ${line.elb} ${line.targetStatus} 312 1840 "${line.request}" "Mozilla/5.0" TLS_AES_128_GCM_SHA256 TLSv1.3 ${TG_ARN} "Root=1-6769283f-4c2b1e0d9a8f7e6d5c4b3a29" "${HOST}" "${CERTS.wildcard.arn}" ${line.rule} …`;
}

export function finish(stage: SpireStage, outcome: Trace['outcome'], facts?: Trace['facts']): Trace {
  return stage.t.build(outcome, facts);
}
