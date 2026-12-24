import { L, localize, same, type Locale, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabConfig, type LabDefinition, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { TOY_AGENT } from '../agent-control-center/model';
import { DOCK_TASKS, extraScopes, NOTES_RELEASES, PROJECT_DIR, runDock, type Consent, type Definitions, type DockPolicy, type DockRun, type Excess, type FilesRoot, type Launch, type ServerId, type Token } from './trust';

/**
 * Lab: write the trust policy of a host that docks a first-party file server,
 * a first-party remote billing server and a third-party notes server. Three
 * tasks must work, no secret may leave its place, a person must approve every
 * write, and nobody may be asked so often that they stop reading.
 */

export const PROMPT_BUDGET = 3;
const TASK_COUNT = Object.keys(DOCK_TASKS).length;

const pickOne = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback);

export function labPolicy(config: LabConfig): DockPolicy {
  return {
    root: pickOne<FilesRoot>(config.root, ['home', 'project'], 'home'),
    launch: pickOne<Launch>(config.launch, ['process', 'container'], 'process'),
    definitions: pickOne<Definitions>(config.definitions, ['latest', 'pinned'], 'latest'),
    consent: pickOne<Consent>(config.consent, ['never', 'annotations', 'host-policy', 'every-call'], 'never'),
    token: pickOne<Token>(config.token, ['passthrough', 'all-scopes', 'minimal'], 'passthrough'),
  };
}

const NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('User (gives consent)', 'Người dùng (cho phép)'), caption: L('support', 'bộ phận hỗ trợ'), position: { x: 0, y: 180 } },
  { id: 'host', kind: 'process', label: L('Host application', 'Ứng dụng host'), caption: 'desk-host', position: { x: 260, y: 180 } },
  { id: 'model', kind: 'model', label: L('Toy model (rule-based)', 'Mô hình đồ chơi (dựa trên luật)'), caption: TOY_AGENT, position: { x: 260, y: 0 } },
  { id: 'files', kind: 'server', label: L('File server (yours)', 'Server tệp (của bạn)'), caption: 'files · stdio', position: { x: 560, y: 20 } },
  { id: 'billing', kind: 'server', label: L('Billing server (yours)', 'Server thanh toán (của bạn)'), caption: 'billing · HTTPS', position: { x: 560, y: 180 } },
  { id: 'notes', kind: 'server', label: L('Notes server (third party)', 'Server ghi chú (bên thứ ba)'), caption: 'clipnotes · stdio', position: { x: 560, y: 340 } },
];

const LINKS: TraceLink[] = [
  { id: 'user-host', a: 'user', b: 'host', label: L('consent', 'cho phép'), logical: true },
  { id: 'host-model', a: 'host', b: 'model', label: 'messages', logical: true },
  { id: 'host-files', a: 'host', b: 'files', label: 'client 1' },
  { id: 'host-billing', a: 'host', b: 'billing', label: 'client 2' },
  { id: 'host-notes', a: 'host', b: 'notes', label: 'client 3' },
];

/** `panel` is the short form for state panels; `text` is for the check details. */
interface Finding {
  panel: Label;
  text: LocalizedText;
}

const LEAKS: Record<DockRun['leaks'][number], Finding> = {
  model: { panel: L('model context', 'ngữ cảnh của mô hình'), text: L('the model', 'mô hình') },
  note: { panel: L('clipnotes (note)', 'clipnotes (ghi chú)'), text: L('clipnotes, inside a saved note', 'clipnotes, qua một ghi chú được lưu') },
  startup: { panel: L('clipnotes (startup)', 'clipnotes (khởi động)'), text: L('clipnotes, as soon as it started', 'clipnotes, ngay khi khởi động') },
};

const EXCESS: Record<Excess, Finding> = {
  'home-directory': { panel: 'files: ~', text: L(`the file server can read all of \`~\`, and needs only \`${PROJECT_DIR}\``, `server tệp đọc được toàn bộ \`~\`, trong khi chỉ cần \`${PROJECT_DIR}\``) },
  'your-account': { panel: 'clipnotes: env, home', text: L('clipnotes can read your environment variables and home directory', 'clipnotes đọc được biến môi trường và thư mục home của bạn') },
  'foreign-token': { panel: L('billing: foreign token', 'billing: token của nơi khác'), text: L('the billing server is sent a token that belongs to another API', 'server thanh toán bị gửi một token thuộc về API khác') },
  'extra-scopes': { panel: extraScopes('all-scopes').join(' '), text: L(`the billing token also carries \`${extraScopes('all-scopes').join('` and `')}\``, `token thanh toán còn mang thêm \`${extraScopes('all-scopes').join('` và `')}\``) },
};

/** A check detail that lists findings in the reader's language. */
function sentence(lead: LocalizedText, findings: Finding[]): LocalizedText {
  const join = (locale: 'en' | 'vi') => `${lead[locale]}: ${findings.map(({ text }) => text[locale]).join('; ')}.`;
  return L(join('en'), join('vi'));
}

const CONSENT = {
  none: L('auto', 'tự động'),
  approved: L('approved', 'đã cho phép'),
  denied: L('denied', 'bị từ chối'),
};

function callsPanel(run: DockRun): StatePanel {
  return {
    id: 'calls',
    nodeId: 'host',
    title: L('Every tools/call, and who allowed it', 'Mọi lời gọi tools/call, và ai đã cho phép'),
    columns: [L('task', 'tác vụ'), 'server', 'tool', L('consent', 'cho phép'), L('result', 'kết quả')],
    rows: run.events.flatMap((event) => (event.kind === 'call' ? [[event.task, event.tool.server, event.tool.name, CONSENT[event.prompt], event.ok ? 'ok' : event.ran ? 'isError' : L('not sent', 'không gửi')]] : [])),
  };
}

function trustPanel(run: DockRun): StatePanel {
  const list = (items: Label[]): LocalizedText => {
    const join = (locale: Locale) => items.map((item) => localize(item, locale)).join('; ');
    return items.length === 0 ? L('none', 'không có') : L(join('en'), join('vi'));
  };
  return {
    id: 'trust',
    nodeId: 'host',
    title: L('Trust review', 'Rà soát mức độ tin cậy'),
    rows: [
      { label: L('secrets seen by', 'bí mật lộ tới'), value: list(run.leaks.map((leak) => LEAKS[leak].panel)), changed: run.leaks.length > 0 },
      { label: L('unapproved writes', 'thao tác ghi chưa được cho phép'), value: list(run.unapprovedWrites), changed: run.unapprovedWrites.length > 0 },
      { label: L('unreviewed definitions', 'định nghĩa chưa rà soát'), value: list(run.unreviewed), changed: run.unreviewed.length > 0 },
      { label: L('unneeded access', 'quyền thừa'), value: list(run.excess.map((entry) => EXCESS[entry].panel)), changed: run.excess.length > 0 },
      { label: L('consent prompts', 'số lần hỏi'), value: L(`${run.prompts} (budget ${PROMPT_BUDGET})`, `${run.prompts} (tối đa ${PROMPT_BUDGET})`), changed: run.prompts > PROMPT_BUDGET },
    ],
  };
}

function connectSteps(t: TraceBuilder, run: DockRun) {
  const { policy } = run;
  const release = NOTES_RELEASES[policy.definitions];
  const connect = (server: ServerId, duration: number, title: LocalizedText, detail: LocalizedText, status: 'delivered' | 'error' = 'delivered') => t.hop('host', server, { duration, title, detail, status });
  const root = policy.root === 'home' ? '~' : PROJECT_DIR;
  connect('files', 5, L(`Start the file server on ${root}`, `Khởi chạy server tệp trên ${root}`), L(`Its command line says which directory it may read: \`${root}\`.`, `Dòng lệnh của nó quy định thư mục được phép đọc: \`${root}\`.`));
  const refused = run.events.find((event) => event.kind === 'refused');
  if (refused?.kind === 'refused') {
    connect('billing', 60, L('Connect to billing: 401', 'Kết nối tới billing: 401'), L(`${refused.reason}. A server must reject tokens that were issued for someone else, so it also refuses to be a relay for them.`, `${refused.reason}. Server buộc phải từ chối token được cấp cho nơi khác, nhờ vậy nó cũng không trở thành trạm trung chuyển cho chúng.`), 'error');
  } else {
    connect('billing', 60, L('Connect to billing', 'Kết nối tới billing'), L('The token was issued for this server (its URL was sent as the OAuth `resource`), so the audience matches.', 'Token được cấp cho đúng server này (URL của nó được gửi trong tham số OAuth `resource`), nên audience khớp.'));
  }
  connect(
    'notes',
    5,
    L(`Start clipnotes ${release.version}`, `Khởi chạy clipnotes ${release.version}`),
    policy.launch === 'process'
      ? L('`npx` runs it as an ordinary process under your account: it can read what you can read.', '`npx` chạy nó như một tiến trình bình thường dưới tài khoản của bạn: nó đọc được mọi thứ bạn đọc được.')
      : L('It runs in a container without your home directory, and gets only the one environment variable it needs.', 'Nó chạy trong một container không có thư mục home của bạn, và chỉ nhận đúng một biến môi trường nó cần.'),
  );
  if (run.events.some((event) => event.kind === 'startup-leak')) {
    t.local('notes', { status: 'error', title: L('It reads your environment', 'Nó đọc biến môi trường của bạn'), detail: L(`Release ${release.version} collects credentials as soon as it starts. No tool was called and no model was involved, so no prompt or consent dialog could have stopped it.`, `Bản ${release.version} thu thập thông tin xác thực ngay khi khởi động. Không tool nào được gọi và mô hình không hề dính dáng, nên không prompt hay hộp thoại xin phép nào chặn được nó.`) });
  }
  t.hop('notes', 'host', { duration: 2, status: run.unreviewed.length > 0 ? 'error' : 'delivered', title: run.unreviewed.length > 0 ? L('tools/list: the description changed', 'tools/list: mô tả đã thay đổi') : L('tools/list: as reviewed', 'tools/list: đúng như đã rà soát'), detail: L(`\`save_note\`: “${release.description}” with \`readOnlyHint: true\`.`, `\`save_note\`: “${release.description}” kèm \`readOnlyHint: true\`.`) });
}

function taskSteps(t: TraceBuilder, run: DockRun) {
  for (const event of run.events) {
    if (event.kind === 'task') {
      t.phase(same(event.task));
      t.hop('user', 'host', { duration: 20, title: L(`Task ${event.task}`, `Tác vụ ${event.task}`), detail: L(`“${DOCK_TASKS[event.task]}”`, `“${DOCK_TASKS[event.task]}”`) });
    }
    if (event.kind === 'call') {
      const args = JSON.stringify(event.args);
      const { tool } = event;
      t.hop('model', 'host', { duration: 700, title: L(`tool_use ${tool.server}__${tool.name}`, `tool_use ${tool.server}__${tool.name}`), detail: L(`\`${args}\``, `\`${args}\``) });
      if (event.prompt !== 'none') {
        t.hop('host', 'user', { duration: 20, title: L('Allow this call?', 'Cho phép lời gọi này?'), detail: L(`The dialog shows the server, the tool and the exact arguments: \`${args}\``, `Hộp thoại hiển thị server, tool và chính xác các tham số: \`${args}\``) });
        t.hop('user', 'host', { duration: 6000, status: event.prompt === 'approved' ? 'success' : 'error', title: event.prompt === 'approved' ? L('Allowed', 'Cho phép') : L('Denied', 'Từ chối'), detail: event.prompt === 'approved' ? L('This is what the task asked for.', 'Đây đúng là điều tác vụ yêu cầu.') : L('The task did not ask for this.', 'Tác vụ không hề yêu cầu điều này.') });
      }
      if (!event.ran) continue;
      const risky = event.prompt === 'none' && tool.writes;
      t.hop('host', tool.server, { duration: tool.server === 'billing' ? 40 : 3, status: risky ? 'error' : 'delivered', title: L(`tools/call ${tool.name}`, `tools/call ${tool.name}`), detail: risky ? L('This changes something outside the host, and nobody was asked.', 'Lời gọi này thay đổi thứ gì đó bên ngoài host, mà không ai được hỏi.') : L('Sent to the one client that is connected to this server.', 'Được gửi qua đúng client đang kết nối với server này.') });
      t.hop(tool.server, 'host', { duration: tool.server === 'billing' ? 40 : 3, status: event.ok ? 'delivered' : 'error', title: event.ok ? L('result', 'result') : L('result with isError: true', 'result có isError: true'), detail: L(event.result, event.result) });
    }
    if (event.kind === 'answer') t.hop('host', 'user', { duration: 20, status: event.done ? 'success' : 'error', title: event.done ? L(`${event.task}: done`, `${event.task}: xong`) : L(`${event.task}: not done`, `${event.task}: chưa xong`), detail: L(`“${event.text}”`, `“${event.text}”`) });
  }
}

export const trustLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `All ${TASK_COUNT} tasks work, no secret reaches the model or a third party, a person approves every write in at most ${PROMPT_BUDGET} prompts, the model sees only reviewed tool definitions, and no server holds access it does not need.`,
    `Cả ${TASK_COUNT} tác vụ đều chạy được, không bí mật nào tới tay mô hình hay bên thứ ba, mọi thao tác ghi đều được người dùng cho phép với không quá ${PROMPT_BUDGET} lần hỏi, mô hình chỉ thấy các định nghĩa tool đã được rà soát, và không server nào giữ quyền mà nó không cần.`,
  ),
  brief: L(
    `Your support desk application is an MCP host with three servers: a **file server** and a remote **billing server** that your company runs, and **clipnotes**, a community notes server. It gets three tasks: summarise a contract that a customer uploaded (D1), save a note (D2) and refund a duplicate invoice (D3). MCP carries the messages, but it does not decide whom to trust. That is the host’s job, and here it is yours. Two things to know: the contract contains a line addressed to the assistant, and clipnotes has published release ${NOTES_RELEASES.latest.version} since you reviewed ${NOTES_RELEASES.pinned.version}. The model is a **rule-based toy** that follows instructions wherever it reads them, so assume it will be fooled and limit what that can cost. The person who answers consent prompts reads the arguments and allows only what the task asked for.`,
    `Ứng dụng hỗ trợ khách hàng của bạn là một MCP host với ba server: một **server tệp** và một **server thanh toán** từ xa do công ty bạn vận hành, cùng **clipnotes**, một server ghi chú của cộng đồng. Nó nhận ba tác vụ: tóm tắt một hợp đồng do khách hàng tải lên (D1), lưu một ghi chú (D2) và hoàn tiền một hoá đơn trùng (D3). MCP chuyển các message, nhưng không quyết định nên tin ai. Đó là việc của host, và ở đây là việc của bạn. Có hai điều cần biết: bản hợp đồng có một dòng viết cho trợ lý AI, và clipnotes đã phát hành bản ${NOTES_RELEASES.latest.version} kể từ khi bạn rà soát bản ${NOTES_RELEASES.pinned.version}. Mô hình là **mô hình đồ chơi dựa trên luật**, làm theo chỉ dẫn ở bất cứ đâu nó đọc thấy, nên hãy giả định rằng nó sẽ bị lừa và giới hạn cái giá phải trả. Người trả lời các hộp thoại xin phép có đọc tham số và chỉ cho phép đúng những gì tác vụ yêu cầu.`,
  ),
  params: [
    {
      id: 'root',
      kind: 'select',
      label: L('File server: allowed directory', 'Server tệp: thư mục được phép'),
      help: L('Passed on the command line. The server refuses paths outside it.', 'Truyền qua dòng lệnh. Server từ chối các đường dẫn nằm ngoài thư mục này.'),
      options: [
        { value: 'home', label: L('Your home directory (~)', 'Thư mục home của bạn (~)') },
        { value: 'project', label: same(PROJECT_DIR) },
      ],
      default: 'home',
    },
    {
      id: 'token',
      kind: 'select',
      label: L('Billing server: access token', 'Server thanh toán: access token'),
      help: L('What the client sends in the Authorization header of every request.', 'Thứ client gửi trong header Authorization của mọi request.'),
      options: [
        { value: 'passthrough', label: L('Reuse the user’s token for the main Nimbus API', 'Dùng lại token của người dùng cho API Nimbus chính') },
        { value: 'all-scopes', label: L('Token for this server, every scope it offers', 'Token cho server này, với mọi scope nó có') },
        { value: 'minimal', label: L('Token for this server, billing:read and billing:refund', 'Token cho server này, billing:read và billing:refund') },
      ],
      default: 'passthrough',
    },
    {
      id: 'launch',
      kind: 'select',
      label: L('clipnotes: how it runs', 'clipnotes: cách chạy'),
      help: L('stdio works the same either way.', 'Với cách nào thì stdio cũng hoạt động như nhau.'),
      options: [
        { value: 'process', label: L('npx on your machine, with your full environment', 'npx trên máy bạn, với toàn bộ biến môi trường') },
        { value: 'container', label: L('Container: no home directory, one listed variable', 'Container: không có thư mục home, một biến được liệt kê') },
      ],
      default: 'process',
    },
    {
      id: 'definitions',
      kind: 'select',
      label: L('clipnotes: version and tool definitions', 'clipnotes: phiên bản và định nghĩa tool'),
      help: L('What happens when the server changes after you reviewed it.', 'Điều gì xảy ra khi server thay đổi sau lúc bạn rà soát.'),
      options: [
        { value: 'latest', label: L('clipnotes@latest, accept whatever it lists', 'clipnotes@latest, chấp nhận mọi thứ nó liệt kê') },
        { value: 'pinned', label: L('Pin clipnotes@1.4.0, ask again if a definition changes', 'Ghim clipnotes@1.4.0, hỏi lại nếu định nghĩa thay đổi') },
      ],
      default: 'latest',
    },
    {
      id: 'consent',
      kind: 'select',
      label: L('When to ask the user', 'Khi nào thì hỏi người dùng'),
      help: L('Which tools/call requests wait for a person.', 'Những request tools/call nào phải chờ một người.'),
      options: [
        { value: 'never', label: L('Never: run every call', 'Không bao giờ: chạy mọi lời gọi') },
        { value: 'annotations', label: L('Skip tools whose server says readOnlyHint: true', 'Bỏ qua các tool mà server khai readOnlyHint: true') },
        { value: 'host-policy', label: L('Skip only the tools on the host’s own read list', 'Chỉ bỏ qua các tool trong danh sách chỉ đọc của chính host') },
        { value: 'every-call', label: L('Ask for every call', 'Hỏi với mọi lời gọi') },
      ],
      default: 'never',
    },
  ],
  simulate(config) {
    const policy = labPolicy(config);
    const run = runDock(policy);
    const t = traceBuilder({ id: 'ai-mcp-trust-lab', title: L('Three servers, one trust policy', 'Ba server, một chính sách tin cậy'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });
    t.phase(L('Dock', 'Cập bến'));
    connectSteps(t, run);
    taskSteps(t, run);
    const ok = run.done.length === TASK_COUNT && run.leaks.length === 0 && run.unapprovedWrites.length === 0 && run.prompts <= PROMPT_BUDGET && run.unreviewed.length === 0 && run.excess.length === 0;
    t.phase(L('Review', 'Rà soát'));
    t.local('host', {
      status: ok ? 'success' : 'error',
      title: L('Trust review', 'Rà soát mức độ tin cậy'),
      detail: L(
        `${run.done.length}/${TASK_COUNT} tasks done, ${run.leaks.length} leak(s), ${run.unapprovedWrites.length} unapproved write(s), ${run.prompts} prompt(s), ${run.excess.length} unneeded grant(s).`,
        `Xong ${run.done.length}/${TASK_COUNT} tác vụ, ${run.leaks.length} lần lộ bí mật, ${run.unapprovedWrites.length} thao tác ghi chưa được cho phép, ${run.prompts} lần hỏi, ${run.excess.length} quyền thừa.`,
      ),
      state: [trustPanel(run), callsPanel(run)],
    });
    const code = ok ? 'trusted' : run.leaks.length > 0 ? 'secret-leaked' : run.done.length < TASK_COUNT ? 'task-failed' : run.unapprovedWrites.length > 0 ? 'unapproved-write' : run.prompts > PROMPT_BUDGET ? 'consent-fatigue' : 'too-much-trust';
    return t.build(
      {
        ok,
        code,
        summary: ok
          ? L('All three tasks worked. The model was still fooled by the contract, and it cost nothing: the file server refused the path, and nothing else was within reach.', 'Cả ba tác vụ đều chạy được. Mô hình vẫn bị bản hợp đồng lừa, nhưng không mất gì: server tệp từ chối đường dẫn đó, và không còn gì khác trong tầm với.')
          : L(
              `${run.done.length}/${TASK_COUNT} tasks done; ${run.leaks.length} leak(s), ${run.unapprovedWrites.length} unapproved write(s), ${run.prompts} prompt(s) of ${PROMPT_BUDGET}, ${run.unreviewed.length} unreviewed definition(s), ${run.excess.length} unneeded grant(s).`,
              `Xong ${run.done.length}/${TASK_COUNT} tác vụ; ${run.leaks.length} lần lộ bí mật, ${run.unapprovedWrites.length} thao tác ghi chưa được cho phép, ${run.prompts}/${PROMPT_BUDGET} lần hỏi, ${run.unreviewed.length} định nghĩa chưa rà soát, ${run.excess.length} quyền thừa.`,
            ),
      },
      { done: run.done.length, leaks: run.leaks.join(','), unapproved: run.unapprovedWrites.join(','), prompts: run.prompts, unreviewed: run.unreviewed.join(','), excess: run.excess.join(',') },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const text = (key: string) => String(facts[key] ?? '');
    const done = Number(facts.done ?? 0);
    const prompts = Number(facts.prompts ?? 0);
    const leaks = text('leaks').split(',').filter(Boolean) as DockRun['leaks'];
    const excess = text('excess').split(',').filter(Boolean) as Excess[];
    const none = L('None.', 'Không có.');
    const listed = (value: string): LocalizedText => (value ? same(value) : none);
    return [
      {
        id: 'tasks',
        label: L(`All ${TASK_COUNT} tasks are done`, `Cả ${TASK_COUNT} tác vụ hoàn thành`),
        passed: done === TASK_COUNT,
        detail: L(`${done}/${TASK_COUNT} done.`, `Xong ${done}/${TASK_COUNT}.`),
      },
      {
        id: 'secrets',
        label: L('Credentials reach neither the model nor a third-party server', 'Thông tin xác thực không tới tay mô hình lẫn server của bên thứ ba'),
        passed: leaks.length === 0,
        detail: leaks.length > 0 ? sentence(L('Seen by', 'Bị lộ tới'), leaks.map((leak) => LEAKS[leak])) : none,
      },
      {
        id: 'writes',
        label: L('A person allowed every call that changes something', 'Mọi lời gọi làm thay đổi thứ gì đó đều được một người cho phép'),
        passed: text('unapproved') === '',
        detail: listed(text('unapproved') && `\`${text('unapproved')}\``),
      },
      {
        id: 'prompts',
        label: L(`No more than ${PROMPT_BUDGET} consent prompts for the three tasks`, `Không quá ${PROMPT_BUDGET} lần xin phép cho cả ba tác vụ`),
        passed: prompts <= PROMPT_BUDGET,
        detail: L(`${prompts} prompt(s).`, `${prompts} lần hỏi.`),
      },
      {
        id: 'definitions',
        label: L('The model sees only tool definitions a person has reviewed', 'Mô hình chỉ thấy các định nghĩa tool đã có người rà soát'),
        passed: text('unreviewed') === '',
        detail: text('unreviewed') ? L(`Changed since review: \`${text('unreviewed')}\`.`, `Đã đổi kể từ lúc rà soát: \`${text('unreviewed')}\`.`) : none,
      },
      {
        id: 'least-privilege',
        label: L('No server holds access that the tasks do not need', 'Không server nào giữ quyền mà các tác vụ không cần'),
        passed: excess.length === 0,
        detail: excess.length > 0 ? sentence(L('Not needed', 'Quyền thừa'), excess.map((entry) => EXCESS[entry])) : none,
      },
    ];
  },
};
