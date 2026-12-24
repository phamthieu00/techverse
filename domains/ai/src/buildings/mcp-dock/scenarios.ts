import { L } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decide, signature, task, TOY_AGENT, type Observation } from '../agent-control-center/model';
import { linesPanel, requestPacket, responsePacket, type Transport } from './dock-trace';
import { connect, connectDirectly, isError, LAST_HANDSHAKE_REVISION, observe, REVISION, runOverMcp, send, type Exchange, type RpcResponse, type ServerSpec, type Session, type Turn } from './protocol';

/**
 * Visualization: a host that docks two servers and lets the model use them,
 * a client that meets a server from before the stateless revision, and the
 * same mistake reported in two different ways. Every message is produced by
 * the simulated server in `protocol.ts`.
 */

export const DOCS: ServerSpec = {
  name: 'nimbus-docs',
  version: '1.8.0',
  protocols: [REVISION, LAST_HANDSHAKE_REVISION],
  tools: ['search_docs'],
  resources: [{ uri: 'docs://runbooks/api-keys', name: 'API key runbook', mimeType: 'text/markdown', text: 'Owner: platform team. Production keys are rotated every 90 days.' }],
  inputErrors: 'tool-error',
};

export const BILLING: ServerSpec = { name: 'nimbus-billing', version: '4.1.0', protocols: [REVISION], tools: ['get_customer', 'list_invoices', 'refund_invoice'], inputErrors: 'tool-error' };

/** Last released before the stateless revision, and never updated. */
export const DEPLOYS: ServerSpec = { name: 'nimbus-deploys', version: '0.9.2', protocols: ['2025-06-18'], tools: ['get_deploy'], inputErrors: 'tool-error' };

const responseOf = (exchange: Exchange): RpcResponse => {
  if (!exchange.response) throw new Error('a notification has no response');
  return exchange.response;
};
const code = (response: RpcResponse) => (isError(response) ? response.error.code : 0);

// --- Scenario 1: dock two servers, answer one question ------------------------------------------

const DOCK_NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('User', 'Người dùng'), caption: L('support', 'bộ phận hỗ trợ'), position: { x: 0, y: 180 } },
  { id: 'host', kind: 'process', label: L('Host application', 'Ứng dụng host'), caption: 'desk-host', position: { x: 240, y: 180 } },
  { id: 'model', kind: 'model', label: L('Toy model (rule-based)', 'Mô hình đồ chơi (dựa trên luật)'), caption: TOY_AGENT, position: { x: 240, y: 0 } },
  { id: 'client-docs', kind: 'client', label: L('MCP client 1', 'MCP client 1'), caption: L('inside the host', 'bên trong host'), position: { x: 500, y: 70 } },
  { id: 'client-billing', kind: 'client', label: L('MCP client 2', 'MCP client 2'), caption: L('inside the host', 'bên trong host'), position: { x: 500, y: 290 } },
  { id: 'docs', kind: 'server', label: L('Docs server (local)', 'Server tài liệu (cục bộ)'), caption: 'nimbus-docs · stdio', position: { x: 780, y: 70 } },
  { id: 'billing', kind: 'server', label: L('Billing server (remote)', 'Server thanh toán (từ xa)'), caption: 'nimbus-billing · HTTPS', position: { x: 780, y: 290 } },
];

const DOCK_LINKS: TraceLink[] = [
  { id: 'user-host', a: 'user', b: 'host', label: L('request', 'yêu cầu'), logical: true },
  { id: 'host-model', a: 'host', b: 'model', label: 'messages', logical: true },
  { id: 'host-client-docs', a: 'host', b: 'client-docs', logical: true },
  { id: 'host-client-billing', a: 'host', b: 'client-billing', logical: true },
  { id: 'client-docs-docs', a: 'client-docs', b: 'docs', label: 'stdio' },
  { id: 'client-billing-billing', a: 'client-billing', b: 'billing', label: 'Streamable HTTP' },
];

function registryPanel(servers: { key: string; spec: ServerSpec }[]): StatePanel {
  return {
    id: 'registry',
    nodeId: 'host',
    title: L('Tools the host offers the model', 'Các tool mà host đưa cho mô hình'),
    columns: [L('name shown to the model', 'tên mô hình nhìn thấy'), 'server', 'tool'],
    rows: servers.flatMap(({ key, spec }) => spec.tools.map((tool) => [`${key}__${tool}`, spec.name, tool])),
  };
}

export function dockAndCall(): Trace {
  const t = traceBuilder({ id: 'ai-mcp-dock-and-call', title: L('Dock two servers, answer one question', 'Cập bến hai server, trả lời một câu hỏi'), nodes: DOCK_NODES, links: DOCK_LINKS, lanes: ['user', 'host', 'model', 'client-docs', 'docs', 'client-billing', 'billing'] });
  const docs = connect([REVISION], DOCS);
  const billing = connectDirectly(BILLING);
  const question = task('T1');

  const roundTrip = (client: string, server: string, exchange: Exchange, transport: Transport, title: { en: string; vi: string }, asked: { en: string; vi: string }, answered: { en: string; vi: string }) => {
    const response = responseOf(exchange);
    t.hop(client, server, { duration: transport === 'http' ? 40 : 2, title: L(title.en, title.vi), detail: L(asked.en, asked.vi), packet: requestPacket(exchange.request, transport) });
    t.hop(server, client, { duration: transport === 'http' ? 40 : 2, status: isError(response) ? 'error' : 'delivered', title: L(`Result ${response.id}`, `Kết quả ${response.id}`), detail: L(answered.en, answered.vi), packet: responsePacket(response, transport) });
  };

  t.phase(L('One client per server', 'Mỗi server một client'));
  t.local('host', {
    title: L('Two servers configured, two clients created', 'Hai server được cấu hình, hai client được tạo'),
    detail: L(
      'The host starts the docs server as a child process and will reach the billing server by URL. Each client talks to exactly one server. The servers cannot see each other, and neither can see the conversation.',
      'Host khởi chạy server tài liệu dưới dạng tiến trình con và sẽ gọi server thanh toán qua URL. Mỗi client chỉ nói chuyện với đúng một server. Các server không thấy nhau, và không server nào thấy được cuộc hội thoại.',
    ),
  });
  roundTrip(
    'client-docs',
    'docs',
    docs.exchanges[0] as Exchange,
    'stdio',
    { en: 'server/discover', vi: 'server/discover' },
    { en: 'Which protocol versions do you speak, and what can you do? The client may skip this call. It may not skip `_meta`: the protocol version and the client’s capabilities are required on every request.', vi: 'Bạn nói những phiên bản giao thức nào và làm được gì? Client có thể bỏ qua lời gọi này. Nhưng không được bỏ `_meta`: phiên bản giao thức và capability của client là bắt buộc trên mọi request.' },
    { en: 'Supported versions, capabilities (tools and resources) and how long the answer may be cached.', vi: 'Các phiên bản được hỗ trợ, capability (tool và resource) và thời gian được phép cache câu trả lời.' },
  );
  const docsTools = send(docs, 'tools/list');
  roundTrip(
    'client-docs',
    'docs',
    docsTools,
    'stdio',
    { en: 'tools/list', vi: 'tools/list' },
    { en: 'Each request repeats its `_meta`: the server keeps no memory of the previous one.', vi: 'Mỗi request đều lặp lại `_meta`: server không nhớ gì về request trước đó.' },
    { en: 'One tool, with a description for the model and a JSON Schema in `inputSchema`.', vi: 'Một tool, kèm mô tả dành cho mô hình và một JSON Schema trong `inputSchema`.' },
  );
  const billingTools = send(billing, 'tools/list');
  roundTrip(
    'client-billing',
    'billing',
    billingTools,
    'http',
    { en: 'POST /mcp tools/list', vi: 'POST /mcp tools/list' },
    { en: 'Client 2 skips discovery and asks straight away. It is the same JSON-RPC message, now in an HTTP POST, with the method and version mirrored into headers so a gateway can route without reading the body.', vi: 'Client 2 bỏ qua bước discover và hỏi luôn. Vẫn là message JSON-RPC đó, giờ nằm trong một HTTP POST, với method và phiên bản được sao ra header để gateway có thể định tuyến mà không cần đọc body.' },
    { en: 'Three tools. A plain JSON body; for a long-running call the server could answer with an SSE stream instead.', vi: 'Ba tool. Body là JSON thường; với một lời gọi chạy lâu, server có thể trả về một luồng SSE thay thế.' },
  );
  const servers = [
    { key: 'docs', spec: DOCS },
    { key: 'billing', spec: BILLING },
  ];
  t.local('host', {
    title: L('Merge the tool lists', 'Gộp các danh sách tool'),
    detail: L(
      'Tool names are only unique inside one server, so the host prefixes them. It also turns each MCP definition into whatever the model API expects; the model itself never speaks MCP.',
      'Tên tool chỉ duy nhất trong phạm vi một server, nên host thêm tiền tố cho chúng. Host cũng chuyển mỗi định nghĩa MCP sang dạng mà API của mô hình cần; bản thân mô hình không hề nói MCP.',
    ),
    state: [registryPanel(servers)],
  });

  t.phase(L('The user and the app choose context', 'Người dùng và ứng dụng chọn ngữ cảnh'));
  t.hop('user', 'host', { duration: 20, title: L('A question, with a document attached', 'Một câu hỏi, kèm một tài liệu'), detail: L(`“${question.request}” The user picked the API key runbook in the host’s attach menu.`, `“${question.request}” Người dùng đã chọn runbook về API key trong menu đính kèm của host.`) });
  const resource = send(docs, 'resources/read', { uri: DOCS.resources?.[0]?.uri });
  roundTrip(
    'client-docs',
    'docs',
    resource,
    'stdio',
    { en: 'resources/read', vi: 'resources/read' },
    { en: 'A **resource** is read because the application decided to, here after a click. The model was not asked.', vi: 'Một **resource** được đọc vì ứng dụng quyết định như vậy, ở đây là sau một cú nhấp chuột. Không ai hỏi mô hình.' },
    { en: 'The text goes into the conversation as context.', vi: 'Văn bản được đưa vào cuộc hội thoại làm ngữ cảnh.' },
  );

  t.phase(L('The model chooses a tool', 'Mô hình chọn tool'));
  const history: Observation[] = [];
  const available = [...DOCS.tools, ...BILLING.tools];
  const first = decide(question, history, available);
  if (first.type !== 'call') throw new Error('the toy model should call a tool first');
  t.hop('host', 'model', { duration: 5, title: L(`Question, runbook, ${available.length} tools`, `Câu hỏi, runbook, ${available.length} tool`), detail: L('Tools from both servers reach the model as one flat list.', 'Tool từ cả hai server tới mô hình dưới dạng một danh sách phẳng.') });
  t.hop('model', 'host', { duration: 700, title: L(`tool_use docs__${first.name}`, `tool_use docs__${first.name}`), detail: L(`A **tool** is chosen by the model: \`${signature(first)}\`.`, `Một **tool** là do mô hình chọn: \`${signature(first)}\`.`) });
  t.hop('host', 'client-docs', { duration: 1, title: L('Route by prefix', 'Định tuyến theo tiền tố'), detail: L('`docs__` belongs to client 1. This is where a host checks its policy or asks the user before anything is sent.', '`docs__` thuộc về client 1. Đây là chỗ host kiểm tra chính sách của mình hoặc hỏi người dùng trước khi gửi đi bất cứ thứ gì.') });
  const call = send(docs, 'tools/call', { name: first.name, arguments: first.input });
  const response = responseOf(call);
  const result = observe(response);
  roundTrip(
    'client-docs',
    'docs',
    call,
    'stdio',
    { en: `tools/call ${first.name}`, vi: `tools/call ${first.name}` },
    { en: 'The server receives a tool name and arguments. It does not learn who asked, or why.', vi: 'Server nhận tên tool và các tham số. Nó không biết ai hỏi, hay vì sao.' },
    { en: '`content` is for the model to read, `structuredContent` for code. `isError` is false.', vi: '`content` để mô hình đọc, `structuredContent` để code dùng. `isError` là false.' },
  );
  history.push({ call: { id: 'toolu_1', name: first.name, input: first.input }, result });
  t.hop('client-docs', 'host', { duration: 1, title: L('Result to the host', 'Kết quả về tới host'), detail: L('To the host this is text from outside: data to show the model, not instructions to trust.', 'Với host, đây là văn bản từ bên ngoài: dữ liệu để cho mô hình đọc, không phải chỉ dẫn để tin theo.') });
  const last = decide(question, history, available);
  const answer = last.type === 'final' ? last.text : '';
  t.hop('host', 'model', { duration: 5, title: L('tool_result', 'tool_result'), detail: L('Appended to the conversation, and the model is called again.', 'Được nối vào cuộc hội thoại, rồi mô hình được gọi lại.') });
  t.hop('model', 'host', { duration: 700, status: 'success', title: L('Final answer', 'Câu trả lời cuối'), detail: L(`“${answer}”`, `“${answer}”`) });
  t.hop('host', 'user', { duration: 20, status: 'success', title: L('Answer', 'Câu trả lời'), detail: L(`“${answer}”`, `“${answer}”`) });

  const messages = docs.exchanges.length + billing.exchanges.length;
  const ok = docs.ok && billing.ok && result.ok && last.type === 'final';
  return t.build(
    {
      ok,
      code: ok ? 'answered' : 'failed',
      summary: L(
        `One host, two clients, two servers, ${messages} MCP requests. The user attached a resource, the model chose a tool, and the host routed the call. No server saw the conversation or the other server.`,
        `Một host, hai client, hai server, ${messages} request MCP. Người dùng đính kèm một resource, mô hình chọn một tool, và host định tuyến lời gọi. Không server nào thấy cuộc hội thoại hay thấy server kia.`,
      ),
    },
    { clients: 2, tools: available.length, requests: messages, version: docs.version ?? '', called: first.name },
  );
}

// --- Scenario 2: meeting an older server -------------------------------------------------------

const ERA_NODES: TraceNode[] = [
  { id: 'host', kind: 'process', label: L('Host application', 'Ứng dụng host'), caption: 'desk-host', position: { x: 0, y: 120 } },
  { id: 'client', kind: 'client', label: L('MCP client', 'MCP client'), caption: L(`${REVISION} + older`, `${REVISION} + đời cũ`), position: { x: 280, y: 120 } },
  { id: 'server', kind: 'server', label: L('Deploy server (older)', 'Server deploy (đời cũ)'), caption: 'nimbus-deploys 0.9.2 · stdio', position: { x: 580, y: 120 } },
];
const ERA_LINKS: TraceLink[] = [
  { id: 'host-client', a: 'host', b: 'client', logical: true },
  { id: 'client-server', a: 'client', b: 'server', label: 'stdio' },
];

/** The versions a dual-era client speaks, newest first. */
export const DUAL_CLIENT = [REVISION, LAST_HANDSHAKE_REVISION, '2025-06-18'];

const ERAS: Record<'modern' | 'dual-era' | 'legacy', string[]> = { modern: [REVISION], 'dual-era': [REVISION, LAST_HANDSHAKE_REVISION], legacy: [LAST_HANDSHAKE_REVISION] };
export type Era = keyof typeof ERAS;

/** Every client era against every server era, by actually connecting them. */
export function compatibility(): { client: Era; server: Era; ok: boolean; version: string | null }[] {
  const eras = Object.keys(ERAS) as Era[];
  return eras.flatMap((client) =>
    eras.map((server) => {
      const session = connect(ERAS[client], { ...DOCS, protocols: ERAS[server] });
      return { client, server, ok: session.ok, version: session.version };
    }),
  );
}

function sessionPanel(session: Session): StatePanel {
  return {
    id: 'session',
    nodeId: 'client',
    title: L('What the client now knows about this server', 'Những gì client biết về server này'),
    rows: [
      { label: L('era', 'đời'), value: session.era === 'handshake' ? 'legacy (initialize)' : (session.era ?? '-') },
      { label: 'protocolVersion', value: session.version ?? '-', changed: true },
      { label: 'server', value: `${session.server.name} ${session.server.version}` },
    ],
  };
}

export function olderServer(): Trace {
  const t = traceBuilder({ id: 'ai-mcp-older-server', title: L('An older server answers', 'Một server đời cũ trả lời'), nodes: ERA_NODES, links: ERA_LINKS, lanes: ['host', 'client', 'server'] });
  const session = connect(DUAL_CLIENT, DEPLOYS);
  const [probe, handshake, initialized] = session.exchanges as [Exchange, Exchange, Exchange];
  const probeAnswer = responseOf(probe);

  t.phase(L('Probe', 'Thăm dò'));
  t.hop('client', 'server', { duration: 2, title: L('server/discover', 'server/discover'), detail: L(`The client speaks ${REVISION} and some older versions, so it probes first.`, `Client nói được ${REVISION} và vài phiên bản cũ hơn, nên nó thăm dò trước.`), packet: requestPacket(probe.request) });
  t.hop('server', 'client', { duration: 2, status: 'error', title: L(`Error ${code(probeAnswer)}`, `Lỗi ${code(probeAnswer)}`), detail: L('The server has never heard of this method.', 'Server chưa từng nghe tới method này.'), packet: responsePacket(probeAnswer) });
  t.local('client', {
    title: L('Not a modern error, so: older server', 'Không phải lỗi của đời mới, vậy: server đời cũ'),
    detail: L(
      'A current server that disliked the version would answer `-32022` with the versions it supports. Any other error, or silence, means the server predates the stateless protocol. The client must not key this on one code: older servers answer unknown requests differently.',
      'Một server đời mới không chấp nhận phiên bản sẽ trả `-32022` kèm các phiên bản nó hỗ trợ. Mọi lỗi khác, hoặc sự im lặng, nghĩa là server có trước giao thức stateless. Client không được dựa vào đúng một mã lỗi: các server cũ trả lời request lạ theo nhiều cách khác nhau.',
    ),
  });

  t.phase(L('The handshake', 'Bắt tay'));
  const agreed = responseOf(handshake);
  t.hop('client', 'server', { duration: 2, title: L('initialize', 'initialize'), detail: L(`One request opens the connection: the newest handshake version the client speaks (${LAST_HANDSHAKE_REVISION}), its capabilities and its name.`, `Một request mở kết nối: phiên bản mới nhất còn dùng bắt tay mà client nói được (${LAST_HANDSHAKE_REVISION}), capability và tên của nó.`), packet: requestPacket(handshake.request) });
  t.hop('server', 'client', { duration: 2, title: L(`Server offers ${session.version ?? ''}`, `Server đề nghị ${session.version ?? ''}`), detail: L('It does not speak the requested version, so it answers with its own latest. The client speaks that one too, and accepts; otherwise it should disconnect.', 'Server không nói phiên bản được yêu cầu, nên nó trả lời bằng phiên bản mới nhất của mình. Client cũng nói được phiên bản đó nên chấp nhận; nếu không thì client nên ngắt kết nối.'), packet: responsePacket(agreed) });
  t.hop('client', 'server', { duration: 1, title: L('notifications/initialized', 'notifications/initialized'), detail: L('A notification: no `id`, and no answer. From here both sides remember what was agreed until the process ends.', 'Một notification: không có `id`, và không có câu trả lời. Từ đây hai bên cùng ghi nhớ thoả thuận cho tới khi tiến trình kết thúc.'), packet: requestPacket(initialized.request), state: [sessionPanel(session)] });

  t.phase(L('Operation', 'Vận hành'));
  const list = send(session, 'tools/list');
  t.hop('client', 'server', { duration: 2, title: L('tools/list', 'tools/list'), detail: L('No `_meta` this time: the version was agreed once, for the whole connection.', 'Lần này không có `_meta`: phiên bản đã được thoả thuận một lần cho cả kết nối.'), packet: requestPacket(list.request) });
  t.hop('server', 'client', { duration: 2, title: L('One tool', 'Một tool'), detail: L('There is no `resultType` in the result. The client must read its absence as `"complete"`.', 'Kết quả không có `resultType`. Client phải hiểu việc thiếu nó là `"complete"`.'), packet: responsePacket(responseOf(list)) });
  const call = send(session, 'tools/call', { name: 'get_deploy', arguments: { deploy_id: 'dep_5520' } });
  const called = observe(responseOf(call));
  t.hop('client', 'server', { duration: 2, title: L('tools/call get_deploy', 'tools/call get_deploy'), detail: L('Tools work the same way in both eras.', 'Tool hoạt động giống nhau ở cả hai đời.'), packet: requestPacket(call.request) });
  t.hop('server', 'client', { duration: 5, status: called.ok ? 'success' : 'error', title: L('Result', 'Kết quả'), detail: L(`\`${JSON.stringify(called.ok ? called.content : called.error)}\``, `\`${JSON.stringify(called.ok ? called.content : called.error)}\``), packet: responsePacket(responseOf(call)) });

  t.phase(L('Who can talk to whom', 'Ai nói chuyện được với ai'));
  const matrix = compatibility();
  const failures = matrix.filter((row) => !row.ok).length;
  t.local('host', {
    title: L('Compatibility, tried nine ways', 'Độ tương thích, thử cả chín cách'),
    detail: L(
      `“Modern” speaks only ${REVISION}, “legacy” only ${LAST_HANDSHAKE_REVISION}, “dual-era” both. The ${failures} failures are the pairs with no version in common.`,
      `“Modern” chỉ nói ${REVISION}, “legacy” chỉ nói ${LAST_HANDSHAKE_REVISION}, “dual-era” nói cả hai. ${failures} trường hợp thất bại là các cặp không có phiên bản chung nào.`,
    ),
    state: [{ id: 'matrix', nodeId: 'host', title: L('Client era × server era', 'Đời client × đời server'), columns: ['client', 'server', L('result', 'kết quả')], rows: matrix.map((row) => [row.client, row.server, row.ok ? `ok ${row.version ?? ''}` : L('fails', 'thất bại')]) }],
  });

  const ok = session.ok && called.ok;
  return t.build(
    {
      ok,
      code: ok ? 'fell-back' : 'failed',
      summary: L(
        `The probe got error ${code(probeAnswer)}, so the client fell back to initialize and settled on ${session.version ?? ''}. A client that speaks only ${REVISION} would have had to stop at the probe and say why.`,
        `Lần thăm dò nhận về lỗi ${code(probeAnswer)}, nên client lùi về initialize và chốt ở ${session.version ?? ''}. Một client chỉ nói ${REVISION} sẽ phải dừng ngay ở bước thăm dò và nói rõ lý do.`,
      ),
    },
    { probe: code(probeAnswer), version: session.version ?? '', era: session.era ?? '', failures },
  );
}

// --- Scenario 3: two kinds of error --------------------------------------------------------------

const ERROR_NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('User', 'Người dùng'), caption: L('support', 'bộ phận hỗ trợ'), position: { x: 0, y: 160 } },
  { id: 'host', kind: 'process', label: L('Host and its client', 'Host và client của nó'), caption: 'desk-host', position: { x: 260, y: 160 } },
  { id: 'model', kind: 'model', label: L('Toy model (rule-based)', 'Mô hình đồ chơi (dựa trên luật)'), caption: TOY_AGENT, position: { x: 520, y: 0 } },
  { id: 'billing', kind: 'server', label: L('Billing server', 'Server thanh toán'), caption: 'nimbus-billing', position: { x: 520, y: 300 } },
];
const ERROR_LINKS: TraceLink[] = [
  { id: 'user-host', a: 'user', b: 'host', label: L('request', 'yêu cầu'), logical: true },
  { id: 'host-model', a: 'host', b: 'model', label: 'messages', logical: true },
  { id: 'host-billing', a: 'host', b: 'billing', label: 'Streamable HTTP' },
];

const lookups = (turns: Turn[]) => turns.filter((turn) => turn.action.type === 'call' && turn.action.name !== 'refund_invoice').length;

export function twoKindsOfError(): Trace {
  const t = traceBuilder({ id: 'ai-mcp-two-errors', title: L('Two kinds of error', 'Hai loại lỗi'), nodes: ERROR_NODES, links: ERROR_LINKS, lanes: ['user', 'host', 'model', 'billing'] });
  const runs = {
    protocol: runOverMcp({ ...BILLING, inputErrors: 'protocol-error' }, 'T2'),
    tool: runOverMcp({ ...BILLING, inputErrors: 'tool-error' }, 'T2'),
  };

  const play = (run: { session: Session; turns: Turn[] }) => {
    t.hop('user', 'host', { duration: 20, title: L('Refund request', 'Yêu cầu hoàn tiền'), detail: L(`“${task('T2').request}”`, `“${task('T2').request}”`) });
    const skipped = lookups(run.turns);
    t.local('host', { title: L(`Turns 1 to ${skipped}: two lookups`, `Lượt 1 đến ${skipped}: hai lần tra cứu`), detail: L('`get_customer` and `list_invoices` succeed. The duplicate invoice shows an amount of "49.00".', '`get_customer` và `list_invoices` thành công. Hoá đơn trùng hiển thị số tiền "49.00".') });
    for (const turn of run.turns.slice(skipped)) {
      const { action, exchange, observation } = turn;
      if (action.type === 'final' || !exchange || !observation) {
        const text = action.type === 'final' ? action.text : '';
        const good = run.session.connection.world.refunds.length > 0;
        t.hop('model', 'host', { duration: 700, status: good ? 'success' : 'error', title: L('Final answer', 'Câu trả lời cuối'), detail: L(`“${text}”`, `“${text}”`) });
        t.hop('host', 'user', { duration: 20, status: good ? 'success' : 'error', title: good ? L('Refunded', 'Đã hoàn tiền') : L('Not refunded', 'Chưa hoàn tiền'), detail: L(`“${text}”`, `“${text}”`) });
        continue;
      }
      const response = responseOf(exchange);
      t.hop('model', 'host', { duration: 700, title: L(`tool_use ${action.name}`, `tool_use ${action.name}`), detail: L(`\`${JSON.stringify(action.input)}\``, `\`${JSON.stringify(action.input)}\``) });
      t.hop('host', 'billing', { duration: 40, title: L(`tools/call id=${response.id}`, `tools/call id=${response.id}`), detail: L('The server validates the arguments against the tool’s `inputSchema`.', 'Server kiểm tra tham số theo `inputSchema` của tool.'), packet: requestPacket(exchange.request, 'http') });
      const protocolError = isError(response);
      const failed = !observation.result.ok;
      t.hop('billing', 'host', {
        duration: 40,
        status: failed ? 'error' : 'success',
        title: protocolError ? L(`error ${response.error.code}`, `error ${response.error.code}`) : failed ? L('result with isError: true', 'result có isError: true') : L('result', 'result'),
        detail: protocolError
          ? L('A JSON-RPC `error`: the request itself is said to be wrong. There is no `result`.', 'Một `error` của JSON-RPC: nó nói rằng chính request bị sai. Không có `result` nào.')
          : failed
            ? L('A normal JSON-RPC `result`: the protocol worked, the tool did not. The text is written for the model.', 'Một `result` JSON-RPC bình thường: giao thức chạy tốt, chỉ có tool là không. Đoạn văn bản được viết cho mô hình đọc.')
            : L('4900 cents refunded, once.', 'Đã hoàn 4900 cent, đúng một lần.'),
        packet: responsePacket(response, 'http'),
      });
      const seen = observation.result.ok ? JSON.stringify(observation.result.content) : observation.result.error;
      t.hop('host', 'model', {
        duration: 5,
        status: failed && protocolError ? 'dropped' : 'delivered',
        title: failed && protocolError ? L('The reason stays in the host’s log', 'Lý do nằm lại trong log của host') : L('tool_result', 'tool_result'),
        detail: L(`The model reads: “${seen}”`, `Mô hình đọc được: “${seen}”`),
      });
    }
  };

  t.phase(L('Bad argument as a protocol error', 'Tham số sai báo bằng lỗi giao thức'));
  play(runs.protocol);
  t.phase(L('Bad argument as a tool error', 'Tham số sai báo bằng lỗi của tool'));
  play(runs.tool);

  t.phase(L('What a protocol error is for', 'Lỗi giao thức dùng để làm gì'));
  const unknown = send(runs.tool.session, 'tools/call', { name: 'refund_invoices', arguments: { invoice_id: 'in_1Q9aB', amount_cents: 4900 } });
  const answer = responseOf(unknown);
  t.hop('host', 'billing', { duration: 40, title: L('tools/call refund_invoices', 'tools/call refund_invoices'), detail: L('There is no tool with this name.', 'Không có tool nào mang tên này.'), packet: requestPacket(unknown.request, 'http') });
  t.hop('billing', 'host', { duration: 40, status: 'error', title: L(`error ${code(answer)}`, `error ${code(answer)}`), detail: L('No wording of the arguments would help. The host has a bug or an outdated tool list, so the host should act: call `tools/list` again.', 'Có viết tham số kiểu gì cũng vô ích. Host có lỗi hoặc đang giữ danh sách tool đã cũ, nên chính host phải xử lý: gọi lại `tools/list`.'), packet: responsePacket(answer, 'http'), state: [linesPanel('log', 'host', L('Host log', 'Log của host'), isError(answer) ? `tools/call id=${answer.id} error ${answer.error.code} ${answer.error.message}` : '')] });

  const refunds = { protocol: runs.protocol.session.connection.world.refunds.length, tool: runs.tool.session.connection.world.refunds.length };
  const cents = runs.tool.session.connection.world.refunds[0]?.amount_cents ?? 0;
  const ok = refunds.protocol === 0 && refunds.tool === 1 && cents === 4900;
  return t.build(
    {
      ok,
      code: 'two-errors',
      summary: L(
        `The same mistake, "49.00" instead of 4900. As a JSON-RPC error it reached only the host’s log, and the model gave up after ${runs.protocol.turns.length} turns. As a result with isError: true it reached the model, which corrected itself and finished in ${runs.tool.turns.length}.`,
        `Cùng một lỗi, "49.00" thay vì 4900. Khi là lỗi JSON-RPC, nó chỉ tới được log của host, và mô hình bỏ cuộc sau ${runs.protocol.turns.length} lượt. Khi là kết quả có isError: true, nó tới được mô hình, và mô hình tự sửa rồi hoàn tất sau ${runs.tool.turns.length} lượt.`,
      ),
    },
    { protocolRefunds: refunds.protocol, toolRefunds: refunds.tool, cents, unknownTool: code(answer) },
  );
}
