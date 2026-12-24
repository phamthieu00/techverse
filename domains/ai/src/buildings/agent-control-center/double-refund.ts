import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { CUSTOMER, DUPLICATE_INVOICE, TOOLS, TOY_AGENT } from './model';
import { HARNESS_LINKS, HARNESS_NODES } from './harness-trace';

/**
 * Challenge: the support agent told a human that a $49.00 refund had failed,
 * and the customer received three. The payment provider was slow: each
 * refund was committed within two seconds, but the response took about 40.
 * The tool executor timed out after 10 s and retried twice, and every
 * attempt was a new refund, because nothing told the provider they were the
 * same operation. Only an idempotency key does.
 */

const RUN = 'run_8f3c';
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const TOOL_USE = 'toolu_01HX';
const AMOUNT = 4900;
const REQUEST = `${CUSTOMER.name} was charged twice for December. Refund the duplicate invoice ${DUPLICATE_INVOICE} ($49.00).`;

/** How long the degraded provider took to answer each new refund request. */
export const LATENCY_MS = [41_800, 39_500, 43_100];
/** The refund is committed this long after the request arrives; the slow part is the response. */
const COMMIT_MS = 1_900;
/** Answering a replayed idempotent request is a lookup. */
const REPLAY_MS = 180;
const BACKOFF_MS = [500, 1_000, 2_000];
const REQUEST_IDS = ['req_Fh21Kq', 'req_Fh5uWz', 'req_Fh9cTn'];
const REFUND_IDS = ['re_3Pq8Lm', 're_3Pq9Xa', 're_3PqAc4'];
const START_MS = (3 * 3600 + 41 * 60 + 7) * 1000 + 200;
const MODEL_MS = 850;

export interface Setup {
  timeoutMs: number;
  retries: number;
  idempotency: boolean;
  approval: boolean;
  promptRule: boolean;
}

export const PRODUCTION: Setup = { timeoutMs: 10_000, retries: 2, idempotency: false, approval: false, promptRule: false };

const FIXES: Record<string, Setup> = {
  'prompt-rule': { ...PRODUCTION, promptRule: true },
  'no-retries': { ...PRODUCTION, retries: 0 },
  'longer-timeout': { ...PRODUCTION, timeoutMs: 30_000 },
  'approval-gate': { ...PRODUCTION, approval: true },
  'idempotency-key': { ...PRODUCTION, idempotency: true },
};

const idempotencyKey = `${RUN}:${TOOL_USE}`;

interface ProviderRequest {
  attempt: number;
  start: number;
  requestId: string;
  key: string | null;
  duration: number;
  replayed: boolean;
  refundId: string;
  timedOut: boolean;
}

interface LedgerRefund {
  id: string;
  created: number;
  requestId: string;
  key: string | null;
}

export interface Incident {
  setup: Setup;
  requests: ProviderRequest[];
  refunds: LedgerRefund[];
  ok: boolean;
  reply: string;
  replySays: 'refunded' | 'failed';
  toolStart: number;
  toolEnd: number;
  approvalMs: number;
  end: number;
  error: string | null;
}

/** Runs the incident under a setup. All times are milliseconds after the run started. */
export function simulate(setup: Setup): Incident {
  const requests: ProviderRequest[] = [];
  const refunds: LedgerRefund[] = [];
  const approvalMs = setup.approval ? 52_000 : 0;
  const toolStart = MODEL_MS + approvalMs;
  let clock = toolStart;
  let success: ProviderRequest | null = null;
  for (let attempt = 0; attempt <= setup.retries; attempt += 1) {
    const key = setup.idempotency ? idempotencyKey : null;
    const existing = key ? refunds.find((refund) => refund.key === key) : undefined;
    const requestId = REQUEST_IDS[attempt] ?? `req_${attempt}`;
    let refundId: string;
    let duration: number;
    if (existing) {
      refundId = existing.id;
      duration = REPLAY_MS;
    } else {
      refundId = REFUND_IDS[refunds.length] ?? `re_${refunds.length}`;
      duration = LATENCY_MS[attempt] ?? LATENCY_MS[0] ?? 40_000;
      refunds.push({ id: refundId, created: clock + COMMIT_MS, requestId, key });
    }
    const timedOut = duration > setup.timeoutMs;
    const request: ProviderRequest = { attempt: attempt + 1, start: clock, requestId, key, duration, replayed: Boolean(existing), refundId, timedOut };
    requests.push(request);
    if (!timedOut) {
      success = request;
      clock += duration;
      break;
    }
    clock += setup.timeoutMs;
    if (attempt < setup.retries) clock += BACKOFF_MS[attempt] ?? 0;
  }
  const toolEnd = clock;
  const error = success ? null : `TimeoutError: The operation was aborted due to timeout (${requests.length} attempt${requests.length === 1 ? '' : 's'}, timeout_ms=${setup.timeoutMs})`;
  const reply = success
    ? `Refunded $49.00 on ${DUPLICATE_INVOICE} (${success.refundId}).`
    : `The refund for ${DUPLICATE_INVOICE} did not go through: the payment provider timed out. I have escalated it to billing.`;
  const replySays = success ? 'refunded' : 'failed';
  const ok = refunds.length === 1 && replySays === 'refunded';
  return { setup, requests, refunds, ok, reply, replySays, toolStart, toolEnd, approvalMs, end: toolEnd + MODEL_MS, error };
}

// --- Trace -----------------------------------------------------------------------------------

const NODES: TraceNode[] = [...HARNESS_NODES, { id: 'payco', kind: 'service', label: L('Payment provider', 'Nhà cung cấp thanh toán'), caption: 'POST /v1/refunds', position: { x: 780, y: 280 } }];
const LINKS: TraceLink[] = [...HARNESS_LINKS, { id: 'tools-payco', a: 'tools', b: 'payco', label: 'HTTPS' }];

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function ledgerPanel(incident: Incident): StatePanel {
  return {
    id: 'ledger',
    nodeId: 'payco',
    title: L(`Refunds on ${DUPLICATE_INVOICE}`, `Các khoản hoàn tiền trên ${DUPLICATE_INVOICE}`),
    columns: [L('refund', 'khoản hoàn'), L('amount', 'số tiền'), L('created', 'lúc tạo'), 'request', 'idempotency key'],
    rows: incident.refunds.map((refund) => [refund.id, '$49.00', clock(refund.created), refund.requestId, refund.key ?? '—']),
  };
}

export function incidentTrace(setup: Setup, id: string): Trace {
  const incident = simulate(setup);
  const t = traceBuilder({ id, title: L(`Agent run ${RUN}`, `Lượt chạy agent ${RUN}`), nodes: NODES, links: LINKS, lanes: [...NODES.map((node) => node.id)] });
  t.phase(L('Plan', 'Lập kế hoạch'));
  t.hop('user', 'harness', { duration: 20, title: L('Refund request', 'Yêu cầu hoàn tiền'), detail: L(`“${REQUEST}”`, `“${REQUEST}”`) });
  t.hop('harness', 'model', {
    duration: 5,
    title: L('Turn 1', 'Lượt 1'),
    detail: setup.promptRule
      ? L('The system prompt now also says: “Never refund the same invoice twice.”', 'System prompt giờ có thêm: “Never refund the same invoice twice.”')
      : L('System prompt, the request and the tool definitions.', 'System prompt, yêu cầu và các định nghĩa công cụ.'),
  });
  t.hop('model', 'harness', {
    duration: MODEL_MS,
    title: L(`tool_use refund_invoice`, `tool_use refund_invoice`),
    detail: L(`One call: \`${JSON.stringify({ invoice_id: DUPLICATE_INVOICE, amount_cents: AMOUNT })}\`, id \`${TOOL_USE}\`.`, `Một lời gọi: \`${JSON.stringify({ invoice_id: DUPLICATE_INVOICE, amount_cents: AMOUNT })}\`, id \`${TOOL_USE}\`.`),
  });
  if (setup.approval) {
    t.hop('harness', 'approver', { duration: 30, title: L('Approve the refund?', 'Duyệt khoản hoàn tiền?'), detail: L('$49.00 on a duplicate invoice.', '$49.00 trên một hoá đơn trùng.') });
    t.hop('approver', 'harness', { duration: incident.approvalMs, status: 'success', title: L('Approved', 'Được phê duyệt'), detail: L('Approved once, for this one tool call.', 'Được duyệt một lần, cho đúng lời gọi công cụ này.') });
  }
  t.phase(L('Execute', 'Thực thi'));
  t.hop('harness', 'tools', { duration: 5, title: L('Execute refund_invoice', 'Thực thi refund_invoice'), detail: L(`Executor policy: timeout ${seconds(setup.timeoutMs)}, ${setup.retries} retr${setup.retries === 1 ? 'y' : 'ies'} on timeout.`, `Chính sách của executor: timeout ${seconds(setup.timeoutMs)}, thử lại ${setup.retries} lần khi timeout.`) });
  for (const request of incident.requests) {
    t.hop('tools', 'payco', {
      duration: 30,
      title: L(`Attempt ${request.attempt}: POST /v1/refunds`, `Lần ${request.attempt}: POST /v1/refunds`),
      detail: request.key ? L(`With \`Idempotency-Key: ${request.key}\`.`, `Kèm \`Idempotency-Key: ${request.key}\`.`) : L('No idempotency key: to the provider this is a brand-new refund.', 'Không có idempotency key: với nhà cung cấp, đây là một khoản hoàn tiền hoàn toàn mới.'),
    });
    t.local('payco', {
      duration: request.replayed ? REPLAY_MS : COMMIT_MS,
      status: request.replayed ? 'info' : 'success',
      title: request.replayed ? L(`Replay of ${request.refundId}`, `Phát lại ${request.refundId}`) : L(`Refund ${request.refundId} committed`, `Đã ghi nhận hoàn tiền ${request.refundId}`),
      detail: request.replayed
        ? L('The key was seen before: the provider returns the stored response and creates nothing.', 'Key này đã từng thấy: nhà cung cấp trả lại phản hồi đã lưu và không tạo gì mới.')
        : L(`Money moves now. The response will take ${seconds(request.duration)}.`, `Tiền được chuyển ngay lúc này. Phản hồi sẽ mất ${seconds(request.duration)}.`),
      state: [ledgerPanel({ ...incident, refunds: incident.refunds.filter((refund) => refund.created <= request.start + COMMIT_MS) })],
    });
    if (request.timedOut) {
      t.local('tools', {
        duration: setup.timeoutMs,
        status: 'error',
        title: L(`Attempt ${request.attempt}: TimeoutError`, `Lần ${request.attempt}: TimeoutError`),
        detail: L(
          `No response after ${seconds(setup.timeoutMs)}. The executor cannot tell whether the refund happened, and treats it as failed.`,
          `Không có phản hồi sau ${seconds(setup.timeoutMs)}. Executor không thể biết khoản hoàn tiền đã diễn ra hay chưa, và coi như nó thất bại.`,
        ),
      });
    } else {
      t.hop('payco', 'tools', { duration: request.duration, status: 'success', title: L(`200 OK ${request.refundId}`, `200 OK ${request.refundId}`), detail: L(request.replayed ? 'Header `Idempotent-Replayed: true`.' : 'A fresh response.', request.replayed ? 'Header `Idempotent-Replayed: true`.' : 'Một phản hồi mới.') });
    }
  }
  t.hop('tools', 'harness', {
    duration: 5,
    status: incident.error ? 'error' : 'success',
    title: L(`tool_result ${TOOL_USE}`, `tool_result ${TOOL_USE}`),
    detail: L(incident.error ?? `{"id":"${incident.requests.at(-1)?.refundId ?? ''}","status":"succeeded"}`, incident.error ?? `{"id":"${incident.requests.at(-1)?.refundId ?? ''}","status":"succeeded"}`),
  });
  t.phase(L('Answer', 'Trả lời'));
  t.hop('harness', 'model', { duration: 5, title: L('Turn 2', 'Lượt 2'), detail: L('The history now ends with the tool result.', 'Lịch sử giờ kết thúc bằng kết quả của công cụ.') });
  t.hop('model', 'harness', { duration: MODEL_MS, title: L('end_turn', 'end_turn'), detail: L(`“${incident.reply}”`, `“${incident.reply}”`) });
  t.hop('harness', 'user', {
    duration: 20,
    status: incident.ok ? 'success' : 'error',
    title: incident.ok ? L('Refunded once', 'Hoàn tiền đúng một lần') : L(`${incident.refunds.length} refund(s), reply says ${incident.replySays}`, `${incident.refunds.length} khoản hoàn tiền, câu trả lời nói ${incident.replySays === 'refunded' ? 'đã hoàn' : 'thất bại'}`),
    detail: L(`Ledger: ${incident.refunds.length} × $49.00. Agent: “${incident.reply}”`, `Sổ cái: ${incident.refunds.length} × $49.00. Agent: “${incident.reply}”`),
    state: [ledgerPanel(incident)],
  });
  const summary: LocalizedText = incident.ok
    ? L(`Exactly one refund (${incident.refunds[0]?.id ?? ''}) and the agent reported it correctly.`, `Đúng một khoản hoàn tiền (${incident.refunds[0]?.id ?? ''}) và agent báo cáo chính xác.`)
    : L(
        `${incident.refunds.length} refund(s) of $49.00 were made, and the agent told support the refund ${incident.replySays === 'failed' ? 'failed' : 'succeeded'}.`,
        `Đã có ${incident.refunds.length} khoản hoàn $49.00, và agent báo với bộ phận hỗ trợ rằng việc hoàn tiền ${incident.replySays === 'failed' ? 'thất bại' : 'thành công'}.`,
      );
  return t.build(
    { ok: incident.ok, code: incident.ok ? 'refunded-once' : incident.refunds.length > 1 ? 'duplicate-refunds' : 'false-failure', summary },
    { refunds: incident.refunds.length, attempts: incident.requests.length, reply: incident.replySays, approved: setup.approval },
  );
}

// --- Diagnostics ---------------------------------------------------------------------------

export function clock(offset: number): string {
  const total = START_MS + offset;
  const pad = (value: number, width = 2) => String(Math.floor(value)).padStart(width, '0');
  return `${pad(total / 3_600_000)}:${pad((total / 60_000) % 60)}:${pad((total / 1000) % 60)}.${pad(total % 1000, 3)}Z`;
}

const sec = (ms: number) => `${(ms / 1000).toFixed(3)}s`;

export function spans(incident: Incident): string {
  const rows: [string, number, number, string][] = [];
  rows.push([`invoke_agent support-agent`, 0, incident.end, 'ok']);
  rows.push([`  chat ${TOY_AGENT} finish=tool_use`, 0, MODEL_MS, 'ok']);
  if (incident.setup.approval) rows.push(['  approval refund_invoice', MODEL_MS, incident.approvalMs, 'granted']);
  rows.push([`  execute_tool refund_invoice ${TOOL_USE}`, incident.toolStart, incident.toolEnd - incident.toolStart, incident.error ? 'error TimeoutError' : 'ok']);
  for (const request of incident.requests) {
    rows.push([`    http POST /v1/refunds attempt=${request.attempt}`, request.start, request.timedOut ? incident.setup.timeoutMs : request.duration, request.timedOut ? 'error TimeoutError' : 'ok 200']);
  }
  rows.push([`  chat ${TOY_AGENT} finish=end_turn`, incident.toolEnd, MODEL_MS, 'ok']);
  return [
    `trace ${TRACE_ID}  ${RUN}  started ${clock(0)}`,
    `${'span'.padEnd(52)} ${'start'.padStart(9)} ${'duration'.padStart(9)}  status`,
    ...rows.map(([name, start, duration, status]) => `${name.padEnd(52)} ${`+${sec(start)}`.padStart(9)} ${sec(duration).padStart(9)}  ${status}`),
    `gen_ai.tool.call.id=${TOOL_USE} gen_ai.tool.name=refund_invoice`,
    `final reply: ${incident.reply}`,
  ].join('\n');
}

function toolDescription(): string {
  const spec = TOOLS.refund_invoice;
  return [
    `name:        ${spec.name}`,
    `description: ${spec.description}`,
    `effect:      ${spec.effect}`,
    'idempotent:  false',
    'input_schema:',
    ...JSON.stringify(spec.input_schema, null, 2).split('\n').map((line) => `  ${line}`),
    'http:        POST https://api.payco.example/v1/refunds  (headers: Authorization)',
  ].join('\n');
}

function executorConfig(setup: Setup): string {
  return [
    'executor:',
    `  timeout_ms: ${setup.timeoutMs}`,
    `  retries: ${setup.retries}`,
    '  retry_on: [timeout, 502, 503, 504]',
    `  backoff_ms: [${BACKOFF_MS.slice(0, Math.max(0, setup.retries)).join(', ')}]`,
    `  idempotency_header: ${setup.idempotency ? '"Idempotency-Key: {run_id}:{tool_use_id}"' : 'null'}`,
    'approval:',
    `  require_for: [delete_workspace, rotate_api_key${setup.approval ? ', refund_invoice' : ''}]`,
  ].join('\n');
}

function refundsList(incident: Incident): string {
  return [
    `${'id'.padEnd(11)} ${'invoice'.padEnd(10)} ${'amount'.padEnd(7)} ${'status'.padEnd(10)} ${'created'.padEnd(14)} ${'request_id'.padEnd(11)} idempotency_key`,
    ...incident.refunds.map((refund) => `${refund.id.padEnd(11)} ${DUPLICATE_INVOICE.padEnd(10)} ${'49.00'.padEnd(7)} ${'succeeded'.padEnd(10)} ${clock(refund.created).padEnd(14)} ${refund.requestId.padEnd(11)} ${refund.key ?? '-'}`),
    `total refunded: $${(incident.refunds.length * 49).toFixed(2)} of $49.00 charged`,
  ].join('\n');
}

function requestLog(incident: Incident): string {
  return [
    `${'received'.padEnd(14)} ${'request_id'.padEnd(11)} ${'status'.padEnd(6)} ${'duration'.padEnd(9)} client`,
    ...incident.requests.map((request) => `${clock(request.start).padEnd(14)} ${request.requestId.padEnd(11)} ${'200'.padEnd(6)} ${sec(request.duration).padEnd(9)} ${request.timedOut ? `disconnected after ${sec(incident.setup.timeoutMs)}` : 'received response'}${request.replayed ? ' (replayed)' : ''}`),
  ].join('\n');
}

function providerStatus(): string {
  const sorted = [...LATENCY_MS].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return ['component        status     since', `api.charges      ${'operational'.padEnd(10)} -`, `api.refunds      ${'degraded'.padEnd(10)} 03:20Z  p50 latency ${sec(p50)}, requests are processed but responses are delayed`].join('\n');
}

// --- Feedback --------------------------------------------------------------------------------

const attemptFeedback: Record<string, LocalizedText> = {
  'prompt-rule': L(
    'The model already refunded only once: the spans show a single `tool_use`. The two extra refunds were made by the executor’s retries, below the model, where no prompt reaches. A rule in the system prompt cannot fix behaviour in code that the model does not control.',
    'Mô hình vốn chỉ hoàn tiền một lần: các span cho thấy chỉ có một `tool_use`. Hai khoản hoàn thừa là do executor tự thử lại, ở tầng bên dưới mô hình, nơi không prompt nào chạm tới. Một luật trong system prompt không thể sửa hành vi của đoạn code mà mô hình không điều khiển.',
  ),
  'no-retries': L(
    'Now there is exactly one refund, and the agent tells support it failed, because a timeout is all it saw. Support re-issues it by hand and the customer is refunded twice anyway. A timed-out write has an unknown outcome; removing retries trades duplicates for false failures. What you need is a retry that is safe.',
    'Giờ chỉ còn đúng một khoản hoàn tiền, nhưng agent báo với bộ phận hỗ trợ rằng nó thất bại, vì thứ duy nhất nó thấy là timeout. Bộ phận hỗ trợ hoàn tiền lại bằng tay và khách hàng vẫn được hoàn hai lần. Một thao tác ghi bị timeout thì kết quả là không xác định; bỏ thử lại chỉ đổi lỗi trùng lặp lấy lỗi báo sai. Thứ bạn cần là một lần thử lại an toàn.',
  ),
  'longer-timeout': L(
    `The provider took ${seconds(LATENCY_MS[0] ?? 0)} to ${seconds(Math.max(...LATENCY_MS))} to answer, so 30 s still times out and every retry is still a new refund. A longer timeout narrows the window; it cannot close it, because a slow enough provider, a dropped connection or a crashed worker produces the same unknown outcome.`,
    `Nhà cung cấp mất từ ${seconds(LATENCY_MS[0] ?? 0)} đến ${seconds(Math.max(...LATENCY_MS))} mới trả lời, nên 30 s vẫn timeout và mỗi lần thử lại vẫn là một khoản hoàn tiền mới. Tăng timeout chỉ thu hẹp khoảng hở chứ không bịt được nó, vì một nhà cung cấp đủ chậm, một kết nối bị rớt hay một worker bị sập đều cho ra cùng một kết quả không xác định.`,
  ),
  'approval-gate': L(
    'A person approved one refund, and the executor still sent three. Approval gates the decision to act; it does nothing about how many times the action is transmitted. It also cost the run almost a minute of a person’s attention.',
    'Một người đã duyệt một khoản hoàn tiền, và executor vẫn gửi đi ba lần. Phê duyệt kiểm soát quyết định có hành động hay không, chứ không quản được hành động đó được gửi đi bao nhiêu lần. Nó còn khiến lượt chạy tốn gần một phút chú ý của một người.',
  ),
  'idempotency-key': L(
    `Every attempt now carries \`Idempotency-Key: ${idempotencyKey}\`. The first attempt committed the refund and timed out; the retry reused the key, so the provider returned the stored result in ${REPLAY_MS} ms instead of creating a new one. One refund, a successful tool result, and an accurate reply. The key comes from the run and the \`tool_use\` id, so it is the same for every retry of this call and different for any other call.`,
    `Giờ mỗi lần thử đều mang \`Idempotency-Key: ${idempotencyKey}\`. Lần đầu đã ghi nhận khoản hoàn tiền rồi mới timeout; lần thử lại dùng lại key đó, nên nhà cung cấp trả về kết quả đã lưu sau ${REPLAY_MS} ms thay vì tạo khoản mới. Một khoản hoàn tiền, một tool result thành công, và một câu trả lời chính xác. Key được tạo từ lượt chạy và id của \`tool_use\`, nên nó giống nhau cho mọi lần thử lại của lời gọi này và khác với mọi lời gọi khác.`,
  ),
};

export const doubleRefundChallenge: ChallengeDefinition = {
  brief: L(
    `At ${clock(0)} a support engineer asked the agent to refund a duplicate $49.00 invoice for ${CUSTOMER.name}. The agent answered that the refund had failed and escalated it. The next morning ${CUSTOMER.name} asked why they had received three refunds. The agent run is ${RUN}. The model is a rule-based toy that stands in for an LLM; the executor and the payment provider are simulated.`,
    `Lúc ${clock(0)}, một kỹ sư hỗ trợ nhờ agent hoàn lại một hoá đơn trùng $49.00 cho ${CUSTOMER.name}. Agent trả lời rằng việc hoàn tiền thất bại và đã chuyển lên cấp trên. Sáng hôm sau ${CUSTOMER.name} hỏi vì sao họ nhận được ba khoản hoàn tiền. Lượt chạy agent là ${RUN}. Mô hình ở đây là một mô hình đồ chơi dựa trên luật, đóng vai một LLM; executor và nhà cung cấp thanh toán đều được mô phỏng.`,
  ),
  objective: L(`${DUPLICATE_INVOICE} is refunded exactly once, and the agent’s reply says so.`, `${DUPLICATE_INVOICE} được hoàn tiền đúng một lần, và câu trả lời của agent nói đúng như vậy.`),
  symptom: () => incidentTrace(PRODUCTION, 'ai-double-refund'),
  diagnostics: [
    {
      id: 'spans',
      label: L('Show the run’s spans', 'Xem các span của lượt chạy'),
      command: `agentctl runs show ${RUN} --spans`,
      run: () => spans(simulate(PRODUCTION)),
    },
    {
      id: 'tool',
      label: L('Describe the refund tool', 'Xem mô tả công cụ hoàn tiền'),
      command: 'agentctl tools describe refund_invoice',
      run: toolDescription,
    },
    {
      id: 'config',
      label: L('Show the executor configuration', 'Xem cấu hình executor'),
      command: 'agentctl config get executor approval',
      run: () => executorConfig(PRODUCTION),
    },
    {
      id: 'refunds',
      label: L('List refunds at the provider', 'Liệt kê các khoản hoàn tiền ở nhà cung cấp'),
      command: `payctl refunds list --invoice ${DUPLICATE_INVOICE}`,
      run: () => refundsList(simulate(PRODUCTION)),
    },
    {
      id: 'requests',
      label: L('Show the provider’s request log', 'Xem log request của nhà cung cấp'),
      command: 'payctl requests list --path /v1/refunds --since 03:40Z',
      run: () => requestLog(simulate(PRODUCTION)),
    },
    {
      id: 'status',
      label: L('Check the provider status page', 'Xem trang trạng thái của nhà cung cấp'),
      command: 'payctl status',
      run: providerStatus,
    },
  ],
  fixes: [
    { id: 'prompt-rule', label: L('Add to the system prompt: “Never refund the same invoice twice.”', 'Thêm vào system prompt: “Never refund the same invoice twice.”') },
    { id: 'no-retries', label: L('Set the executor’s `retries` to 0', 'Đặt `retries` của executor về 0') },
    { id: 'longer-timeout', label: L('Raise `timeout_ms` from 10000 to 30000', 'Tăng `timeout_ms` từ 10000 lên 30000') },
    { id: 'approval-gate', label: L('Require human approval for `refund_invoice`', 'Bắt buộc con người phê duyệt `refund_invoice`') },
    { id: 'idempotency-key', label: L('Send `Idempotency-Key: {run_id}:{tool_use_id}` with every attempt', 'Gửi `Idempotency-Key: {run_id}:{tool_use_id}` kèm mọi lần thử') },
  ],
  attempt(fixId) {
    const setup = FIXES[fixId] ?? PRODUCTION;
    const trace = incidentTrace(setup, `ai-double-refund-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: attemptFeedback[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Count the `tool_use` blocks the model produced, then count the refunds. Who made the difference?', 'Đếm số khối `tool_use` mà mô hình tạo ra, rồi đếm số khoản hoàn tiền. Ai đã tạo ra phần chênh lệch?'),
    L('Compare when each refund was created with when the executor gave up on each attempt.', 'So sánh thời điểm mỗi khoản hoàn tiền được tạo với thời điểm executor bỏ cuộc ở mỗi lần thử.'),
    L('After a timeout, the executor does not know whether the refund happened. How can a retry be made harmless either way?', 'Sau một lần timeout, executor không biết khoản hoàn tiền đã diễn ra hay chưa. Làm sao để một lần thử lại vô hại trong cả hai trường hợp?'),
  ],
  solution: L(
    `The model made one correct call. The payment provider was degraded: it committed each refund within about two seconds but took about 40 seconds to respond. The executor timed out after 10 s, treated the timeout as a failure and retried twice, and each attempt was a new \`POST /v1/refunds\` that the provider had no way to recognise as a repeat. Three refunds were made, the tool result was a \`TimeoutError\`, and the model honestly reported a failure. A timeout on a write means “unknown”, not “failed”. The fix is an idempotency key that is stable across retries of one logical operation, here \`{run_id}:{tool_use_id}\`: the provider stores the first result under the key and replays it for every retry. A prompt rule cannot reach the executor; removing retries turns duplicates into false failures; a longer timeout only narrows the window; approval gates the decision, not the transmission. Treat every mutating tool as an API that will be retried, by your executor, by the model in a later turn, or by a person, and make it safe to retry.`,
    `Mô hình chỉ gọi đúng một lần. Nhà cung cấp thanh toán đang bị suy giảm: nó ghi nhận mỗi khoản hoàn tiền trong khoảng hai giây nhưng mất khoảng 40 giây mới phản hồi. Executor timeout sau 10 s, coi timeout là thất bại và thử lại hai lần, và mỗi lần thử là một \`POST /v1/refunds\` mới mà nhà cung cấp không có cách nào nhận ra là bị lặp. Ba khoản hoàn tiền được tạo, tool result là một \`TimeoutError\`, và mô hình trung thực báo rằng thất bại. Timeout trên một thao tác ghi nghĩa là “không rõ”, không phải “thất bại”. Cách sửa là một idempotency key ổn định qua mọi lần thử lại của cùng một thao tác logic, ở đây là \`{run_id}:{tool_use_id}\`: nhà cung cấp lưu kết quả đầu tiên theo key đó và phát lại nó cho mọi lần thử lại. Luật trong prompt không chạm được tới executor; bỏ thử lại biến lỗi trùng lặp thành lỗi báo sai; tăng timeout chỉ thu hẹp khoảng hở; phê duyệt kiểm soát quyết định chứ không kiểm soát việc gửi đi. Hãy coi mọi công cụ có thay đổi dữ liệu là một API sẽ bị thử lại, bởi executor, bởi mô hình ở một lượt sau, hay bởi con người, và làm cho việc thử lại đó an toàn.`,
  ),
};
