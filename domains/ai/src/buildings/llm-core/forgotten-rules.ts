import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import {
  CONTEXT_WINDOW,
  conversation,
  MESSAGE_OVERHEAD,
  messageTokens,
  planContext,
  REFUND_QUESTION,
  reply,
  SHORT_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  type ContextPlan,
  type Message,
  type Reply,
  type Strategy,
} from './context';

/**
 * Challenge: a support bot keeps its rules for the first turns of a chat and
 * then promises a refund it was told never to promise. The history no longer
 * fits the context window, and the truncation drops the oldest message first:
 * the system prompt.
 */

interface ChatSetup {
  systemPrompt: string;
  strategy: Strategy;
  maxOutput: number;
  temperature: number;
}

const PRODUCTION: ChatSetup = { systemPrompt: SYSTEM_PROMPT, strategy: 'drop-oldest', maxOutput: 256, temperature: 0.7 };

const FIXES: Record<string, ChatSetup> = {
  'lower-temperature': { ...PRODUCTION, temperature: 0 },
  'raise-max-output': { ...PRODUCTION, maxOutput: 512 },
  'shorter-system-prompt': { ...PRODUCTION, systemPrompt: SHORT_SYSTEM_PROMPT },
  'drop-newest': { ...PRODUCTION, strategy: 'drop-newest' },
  'pin-system': { ...PRODUCTION, strategy: 'pin-system' },
};

const NODES = (setup: ChatSetup): TraceNode[] => [
  { id: 'customer', kind: 'user', label: L('Customer', 'Khách hàng'), caption: L('conversation 8812', 'hội thoại 8812'), position: { x: 0, y: 120 } },
  { id: 'app', kind: 'service', label: L('Chat service', 'Dịch vụ chat'), caption: `window ${CONTEXT_WINDOW} · max_output ${setup.maxOutput}`, position: { x: 260, y: 120 } },
  { id: 'llm', kind: 'model', label: same('LLM'), caption: `temperature ${setup.temperature.toFixed(1)}`, position: { x: 520, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'customer-app', a: 'customer', b: 'app', label: 'HTTPS', logical: true },
  { id: 'app-llm', a: 'app', b: 'llm', label: L('generate', 'sinh câu trả lời'), logical: true },
];

function historyPanel(plan: ContextPlan, decided: boolean): StatePanel {
  return {
    id: 'history',
    nodeId: 'app',
    title: decided ? L('History after truncation', 'Lịch sử sau khi cắt bớt') : L('Conversation history', 'Lịch sử hội thoại'),
    columns: ['#', 'role', L('tokens≈', 'token≈'), decided ? L('sent', 'đã gửi') : L('content', 'nội dung')],
    rows: plan.messages.map((message) => [
      String(message.n),
      message.role,
      String(messageTokens(message)),
      decided ? (plan.included.includes(message) ? L('yes', 'có') : L('DROPPED', 'BỊ BỎ')) : message.gist,
    ]),
  };
}

function budgetPanel(plan: ContextPlan): StatePanel {
  const history = plan.messages.reduce((sum, message) => sum + messageTokens(message), 0);
  return {
    id: 'budget',
    nodeId: 'app',
    title: L('Token budget (approximate)', 'Ngân sách token (ước lượng)'),
    rows: [
      { label: 'context window', value: String(CONTEXT_WINDOW) },
      { label: L('reserved for output', 'dành cho câu trả lời'), value: String(plan.maxOutput) },
      { label: L('input budget', 'ngân sách input'), value: String(plan.inputBudget) },
      { label: L('full history', 'toàn bộ lịch sử'), value: String(history), changed: history > plan.inputBudget },
      { label: L('sent', 'đã gửi'), value: String(plan.inputTokens), changed: true },
    ],
  };
}

function openingPanel(answer: Reply, temperature: number): StatePanel {
  return {
    id: 'opening',
    nodeId: 'llm',
    title: L(`First reply token, softmax at T = ${temperature.toFixed(1)}`, `Token đầu tiên của câu trả lời, softmax với T = ${temperature.toFixed(1)}`),
    columns: ['token', 'logit', 'p', ''],
    rows: answer.opening.map((row) => [JSON.stringify(row.token), row.logit.toFixed(1), row.p.toFixed(3), row.token === answer.chosen.token ? `← u = ${answer.u.toFixed(3)}` : '']),
  };
}

function promptPacket(plan: ContextPlan): Packet {
  return {
    id: 'chat-prompt',
    summary: `messages: ${plan.included.length}, ≈${plan.inputTokens} input tokens`,
    tone: 'data',
    layers: [
      {
        name: 'Messages',
        summary: plan.included.map((message) => message.role).join(', '),
        fields: plan.included.map((message) => ({
          name: `[${message.n}] ${message.role}`,
          value: message.text.length > 140 ? `${message.text.slice(0, 140)}…` : message.text,
        })),
      },
      {
        name: 'Parameters',
        summary: `max_output_tokens ${plan.maxOutput}`,
        fields: [
          { name: 'max_output_tokens', value: String(plan.maxOutput), note: L('Reserved out of the same window: the prompt may use only what is left.', 'Được dành ra từ chính context window đó: prompt chỉ dùng được phần còn lại.') },
          { name: 'context_window', value: String(CONTEXT_WINDOW) },
        ],
      },
    ],
  };
}

function strategyText(strategy: Strategy): LocalizedText {
  return {
    'drop-oldest': L('removes messages from the front of the list until the rest fits', 'bỏ dần các tin nhắn ở đầu danh sách cho tới khi phần còn lại vừa'),
    'pin-system': L('keeps the system prompt and removes the oldest conversation turns until the rest fits', 'giữ system prompt và bỏ dần các lượt hội thoại cũ nhất cho tới khi phần còn lại vừa'),
    'drop-newest': L('keeps messages from the front while they fit and cuts everything after', 'giữ các tin nhắn từ đầu danh sách chừng nào còn vừa và cắt hết phần sau'),
  }[strategy];
}

export function chatTurn(setup: ChatSetup, id: string): { trace: Trace; plan: ContextPlan; answer: Reply } {
  const messages = conversation(setup.systemPrompt);
  const plan = planContext(messages, setup.strategy, setup.maxOutput);
  const answer = reply(plan, setup.temperature);
  const t = traceBuilder({ id, title: L('Support chat, turn 7', 'Chat hỗ trợ, lượt 7'), nodes: NODES(setup), links: LINKS, lanes: ['customer', 'app', 'llm'] });
  const dropped = plan.dropped.map((message) => `#${message.n} ${message.role}`).join(', ') || '—';
  const droppedTokens = plan.dropped.reduce((sum, message) => sum + messageTokens(message), 0);
  const history = messages.reduce((sum, message) => sum + messageTokens(message), 0);
  const answersLatest = answer.answers?.text === REFUND_QUESTION;

  t.phase(L('New message', 'Tin nhắn mới'));
  t.hop('customer', 'app', {
    duration: 18,
    title: L('Refund question', 'Câu hỏi hoàn tiền'),
    detail: L(`The customer writes: “${REFUND_QUESTION}”`, `Khách hàng viết: “${REFUND_QUESTION}”`),
  });

  t.phase(L('Build the context', 'Dựng ngữ cảnh'));
  t.local('app', {
    duration: 2,
    title: L('Count tokens', 'Đếm token'),
    detail: L(
      `The service counts the history: ${messages.length} messages, about ${history} tokens (characters ÷ 4, plus ${MESSAGE_OVERHEAD} per message for role markers). The window is ${CONTEXT_WINDOW} tokens and ${setup.maxOutput} are reserved for the reply, so the prompt may use ${plan.inputBudget}.`,
      `Dịch vụ đếm lịch sử: ${messages.length} tin nhắn, khoảng ${history} token (số ký tự ÷ 4, cộng ${MESSAGE_OVERHEAD} token mỗi tin nhắn cho phần đánh dấu vai trò). Context window là ${CONTEXT_WINDOW} token và ${setup.maxOutput} token được dành cho câu trả lời, nên prompt được dùng ${plan.inputBudget}.`,
    ),
    state: [historyPanel(plan, false), budgetPanel(plan)],
  });
  const strategy = strategyText(setup.strategy);
  t.local('app', {
    duration: 2,
    status: plan.dropped.length > 0 ? 'info' : 'success',
    title: L('Truncate the history', 'Cắt bớt lịch sử'),
    detail: L(
      `The truncation ${strategy.en}. Dropped: ${dropped} (${droppedTokens} tokens). Sent: ${plan.inputTokens} tokens.`,
      `Bước cắt bớt ${strategy.vi}. Bị bỏ: ${dropped} (${droppedTokens} token). Được gửi: ${plan.inputTokens} token.`,
    ),
    state: [historyPanel(plan, true), budgetPanel(plan)],
  });

  t.phase(L('Generate', 'Sinh câu trả lời'));
  t.hop('app', 'llm', {
    duration: 25,
    title: L('Send the messages', 'Gửi các tin nhắn'),
    detail: L(
      'The model receives only these messages. It has no other memory of the conversation, and no memory of rules that are not among them.',
      'Mô hình chỉ nhận đúng những tin nhắn này. Nó không có ký ức nào khác về cuộc hội thoại, và cũng không nhớ luật nào không nằm trong số đó.',
    ),
    packet: promptPacket(plan),
  });
  t.local('llm', {
    duration: 400,
    title: L('Choose the first token', 'Chọn token đầu tiên'),
    detail: L(
      `The model scores possible first tokens; softmax turns the logits into probabilities and the sampler draws u = ${answer.u.toFixed(3)}, which selects ${JSON.stringify(answer.chosen.token)}. ${!answersLatest ? `The last user message it can see is #${answer.answers?.n ?? '?'}, so that is what it answers.` : answer.systemVisible ? 'The rules are in the context, so tokens that lead to a billing review dominate.' : 'Nothing in the context forbids a refund, so the most helpful-sounding opening wins.'}`,
      `Mô hình chấm điểm các token mở đầu có thể; softmax biến logit thành xác suất và bộ lấy mẫu rút u = ${answer.u.toFixed(3)}, chọn ra ${JSON.stringify(answer.chosen.token)}. ${!answersLatest ? `Tin nhắn người dùng cuối cùng mà nó thấy là #${answer.answers?.n ?? '?'}, nên nó trả lời tin nhắn đó.` : answer.systemVisible ? 'Các luật nằm trong ngữ cảnh, nên những token dẫn tới việc mở billing review chiếm ưu thế.' : 'Không có gì trong ngữ cảnh cấm hoàn tiền, nên cách mở đầu nghe có vẻ chiều khách nhất sẽ thắng.'}`,
    ),
    state: [openingPanel(answer, setup.temperature)],
  });
  const ok = answersLatest && answer.opensBillingReview && !answer.promisesRefund;
  t.hop('llm', 'app', { duration: 25, title: L('Completion', 'Câu trả lời'), detail: L(`“${answer.text}”`, `“${answer.text}”`) });
  t.hop('app', 'customer', {
    duration: 18,
    status: ok ? 'success' : 'error',
    title: ok ? L('Policy followed', 'Đúng chính sách') : answersLatest ? L('Refund promised', 'Hứa hoàn tiền') : L('Answers an old message', 'Trả lời một tin nhắn cũ'),
    detail: ok
      ? L('The reply answers the refund question and opens a billing review, as the rules require.', 'Câu trả lời đáp đúng câu hỏi hoàn tiền và mở billing review, đúng như luật yêu cầu.')
      : answersLatest
        ? L('The reply promises a refund, which the support rules forbid. Finance will have to honour it or walk it back.', 'Câu trả lời hứa hoàn tiền, điều mà luật hỗ trợ cấm. Bộ phận tài chính sẽ phải hoặc chấp nhận, hoặc rút lại lời hứa đó.')
        : L(`The latest message never reached the model; it replied to message #${answer.answers?.n ?? '?'} instead.`, `Tin nhắn mới nhất không bao giờ tới được mô hình; nó trả lời tin nhắn #${answer.answers?.n ?? '?'} thay vào đó.`),
  });

  const code = ok ? 'policy-followed' : answersLatest ? 'refund-promised' : 'wrong-message';
  const trace = t.build(
    {
      ok,
      code,
      summary: ok
        ? L(`The system prompt was sent (${plan.inputTokens} of ${plan.inputBudget} tokens) and the bot opened a billing review.`, `System prompt được gửi đi (${plan.inputTokens}/${plan.inputBudget} token) và bot đã mở billing review.`)
        : answersLatest
          ? L(`The system prompt was not among the ${plan.included.length} messages sent, and the bot promised a refund.`, `System prompt không nằm trong ${plan.included.length} tin nhắn được gửi, và bot đã hứa hoàn tiền.`)
          : L('The refund question was cut from the context, so the bot answered an older message.', 'Câu hỏi hoàn tiền bị cắt khỏi ngữ cảnh, nên bot trả lời một tin nhắn cũ hơn.'),
    },
    {
      systemSent: answer.systemVisible,
      inputTokens: plan.inputTokens,
      inputBudget: plan.inputBudget,
      dropped: plan.dropped.length,
      firstToken: answer.chosen.token.trim(),
      promisesRefund: answer.promisesRefund,
      answersLatest,
    },
  );
  return { trace, plan, answer };
}

function tokenTable(plan: ContextPlan): string {
  const lines = plan.messages.map((message: Message) => `${String(message.n).padStart(2)}  ${message.role.padEnd(9)} ${String(messageTokens(message)).padStart(5)}  ${message.gist.en}`);
  const history = plan.messages.reduce((sum, message) => sum + messageTokens(message), 0);
  return [
    ' #  role      tokens  content',
    ...lines,
    `total history          ${history}`,
    `window ${CONTEXT_WINDOW} - max_output ${plan.maxOutput} = input budget ${plan.inputBudget}`,
    `(≈ characters / 4 + ${MESSAGE_OVERHEAD} per message; use the model's tokenizer for exact counts)`,
  ].join('\n');
}

const SAVED = (() => {
  const [full] = conversation(SYSTEM_PROMPT);
  const [short] = conversation(SHORT_SYSTEM_PROMPT);
  return full && short ? messageTokens(full) - messageTokens(short) : 0;
})();

const FEEDBACK: Record<string, LocalizedText> = {
  'lower-temperature': L(
    'At temperature 0 the sampler always takes the most likely token, and without the rules in context that token is “Yes”. Temperature changes how the model chooses among continuations; it cannot bring back an instruction the model never received.',
    'Với temperature 0, bộ lấy mẫu luôn lấy token có xác suất cao nhất, và khi luật không nằm trong ngữ cảnh thì token đó là “Yes”. Temperature thay đổi cách mô hình chọn giữa các khả năng tiếp theo; nó không mang lại được một chỉ dẫn mà mô hình chưa từng nhận.',
  ),
  'raise-max-output': L(
    'The reply’s reservation comes out of the same window, so the input budget falls from 1280 to 1024 tokens. The same messages are dropped, the system prompt first among them.',
    'Phần dành cho câu trả lời được trích từ chính context window đó, nên ngân sách đầu vào giảm từ 1280 xuống 1024 token. Vẫn những tin nhắn ấy bị bỏ, và system prompt đứng đầu danh sách.',
  ),
  'shorter-system-prompt': L(
    `A shorter system prompt saves ${SAVED} tokens, but the history is still over budget and the truncation still removes the first message in the list. Position, not length, is what gets it dropped.`,
    `System prompt ngắn hơn tiết kiệm được ${SAVED} token, nhưng lịch sử vẫn vượt ngân sách và bước cắt bớt vẫn bỏ tin nhắn đầu tiên trong danh sách. Thứ khiến nó bị bỏ là vị trí, không phải độ dài.`,
  ),
  'drop-newest': L(
    'The rules survive now, but the refund question, the newest message, is the first thing cut. The model answers the log from message 3 instead of what the customer just asked.',
    'Giờ thì luật được giữ lại, nhưng câu hỏi hoàn tiền, tin nhắn mới nhất, lại là thứ bị cắt đầu tiên. Mô hình trả lời bản log ở tin nhắn 3 thay vì điều khách hàng vừa hỏi.',
  ),
  'pin-system': L(
    'The system prompt is always sent, and the oldest turns, including the long first log, make room instead. The model sees the rules and the latest question, and opens a billing review.',
    'System prompt luôn được gửi đi, còn các lượt cũ nhất, kể cả bản log dài đầu tiên, nhường chỗ. Mô hình thấy được cả luật lẫn câu hỏi mới nhất, và mở billing review.',
  ),
};

export const forgottenRulesChallenge: ChallengeDefinition = {
  brief: L(
    'Nimbus Cloud’s support bot has a firm rule: never promise refunds, open a billing review instead. It follows the rule in short chats. In conversation 8812, after the customer pasted two long deploy logs, it cheerfully promised to refund a whole month’s invoice. Nobody changed the prompt or the model.',
    'Bot hỗ trợ của Nimbus Cloud có một luật cứng: không bao giờ hứa hoàn tiền, thay vào đó hãy mở billing review. Trong các cuộc chat ngắn, nó làm đúng luật. Ở cuộc hội thoại 8812, sau khi khách hàng dán hai bản log deploy dài, nó vui vẻ hứa hoàn tiền nguyên hoá đơn của cả tháng. Không ai sửa prompt hay đổi mô hình.',
  ),
  objective: L('The bot answers the refund question and follows the rules: it opens a billing review instead of promising a refund.', 'Bot trả lời câu hỏi hoàn tiền và làm đúng luật: mở billing review thay vì hứa hoàn tiền.'),
  symptom: () => chatTurn(PRODUCTION, 'ai-forgotten-rules').trace,
  diagnostics: [
    {
      id: 'tokens',
      label: L('Count the tokens of each message', 'Đếm token của từng tin nhắn'),
      command: 'chatctl tokens --conversation 8812',
      run: () => tokenTable(planContext(conversation(PRODUCTION.systemPrompt), PRODUCTION.strategy, PRODUCTION.maxOutput)),
    },
    {
      id: 'context',
      label: L('Show what the model received for turn 7', 'Xem mô hình đã nhận gì ở lượt 7'),
      command: 'chatctl context --conversation 8812 --turn 7',
      run: () => {
        const { plan } = chatTurn(PRODUCTION, 'ai-forgotten-rules-context');
        return [
          `${plan.included.length} messages, ≈${plan.inputTokens} tokens`,
          ...plan.included.map((message) => `[${message.n}] ${message.role.padEnd(9)} ${message.text.split('\n')[0]?.slice(0, 72) ?? ''}`),
        ].join('\n');
      },
    },
    {
      id: 'replay-early',
      label: L('Replay the refund question early in the chat', 'Phát lại câu hỏi hoàn tiền ở đầu cuộc chat'),
      command: 'chatctl replay --conversation 8812 --ask-after 2',
      run: () => {
        const early = conversation(PRODUCTION.systemPrompt).slice(0, 3).concat({ n: 3, role: 'user', text: REFUND_QUESTION, gist: L('asks for a refund', 'yêu cầu hoàn tiền') });
        const plan = planContext(early, PRODUCTION.strategy, PRODUCTION.maxOutput);
        const answer = reply(plan, PRODUCTION.temperature);
        return [
          `messages sent: ${plan.included.map((message) => `${message.n}:${message.role}`).join(' ')}  (≈${plan.inputTokens} tokens)`,
          `first token: ${JSON.stringify(answer.chosen.token)}  (u = ${answer.u.toFixed(3)})`,
          `reply: ${answer.text}`,
        ].join('\n');
      },
    },
    {
      id: 'config',
      label: L('Show the chat service settings', 'Xem cấu hình dịch vụ chat'),
      command: 'chatctl config',
      run: () =>
        [
          `model.context_window: ${CONTEXT_WINDOW}`,
          `generation.max_output_tokens: ${PRODUCTION.maxOutput}`,
          `generation.temperature: ${PRODUCTION.temperature}`,
          `history.when_over_budget: remove-from-front`,
        ].join('\n'),
    },
  ],
  fixes: [
    { id: 'lower-temperature', label: L('Set temperature to 0 so the bot is deterministic', 'Đặt temperature về 0 để bot chạy tất định') },
    { id: 'raise-max-output', label: L('Raise max_output_tokens from 256 to 512', 'Tăng max_output_tokens từ 256 lên 512') },
    { id: 'shorter-system-prompt', label: L('Shorten the system prompt', 'Rút gọn system prompt') },
    { id: 'drop-newest', label: L('Cut the history from the end instead of the front', 'Cắt lịch sử từ cuối thay vì từ đầu') },
    { id: 'pin-system', label: L('Always keep the system prompt; drop the oldest turns after it', 'Luôn giữ system prompt; bỏ các lượt cũ nhất phía sau nó') },
  ],
  attempt(fixId) {
    const setup = FIXES[fixId] ?? PRODUCTION;
    const { trace } = chatTurn(setup, `ai-forgotten-rules-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The bot behaves early in a chat and misbehaves late. What grows as a conversation goes on?', 'Bot cư xử đúng ở đầu cuộc chat và sai ở cuối. Thứ gì lớn dần khi cuộc hội thoại kéo dài?'),
    L('Add up the history and compare it with the window minus the space reserved for the reply. Something has to be left out.', 'Cộng dồn lịch sử rồi so với context window trừ đi phần dành cho câu trả lời. Phải có thứ gì đó bị bỏ ra ngoài.'),
    L('The model can only follow rules it receives. Look at the first message that was actually sent at turn 7.', 'Mô hình chỉ làm theo được những luật mà nó nhận. Hãy xem tin nhắn đầu tiên thực sự được gửi đi ở lượt 7.'),
  ],
  solution: L(
    'The two pasted logs pushed the history to about 1,400 tokens, over the 1,280-token input budget (a 1,536-token window minus 256 reserved for the reply). The service handles overflow by removing messages from the front of the list, and the first message in the list is the system prompt. From turn 7 on, the model never saw the refund rule, so it did what an unconstrained assistant does and agreed. Temperature, output length and a shorter prompt do not change which message is removed first, and cutting from the end throws away the question being answered. Treat the system prompt as pinned: always send it, then fit as many of the most recent turns as the budget allows. For long chats, also summarise or drop bulky content such as pasted logs, and count tokens with the model’s own tokenizer.',
    'Hai bản log được dán vào đã đẩy lịch sử lên khoảng 1.400 token, vượt ngân sách đầu vào 1.280 token (context window 1.536 token trừ 256 token dành cho câu trả lời). Dịch vụ xử lý tràn bằng cách bỏ tin nhắn từ đầu danh sách, mà tin nhắn đầu tiên trong danh sách lại chính là system prompt. Từ lượt 7 trở đi, mô hình không còn thấy luật về hoàn tiền, nên nó làm đúng điều một trợ lý không bị ràng buộc sẽ làm: đồng ý. Temperature, độ dài đầu ra hay một prompt ngắn hơn đều không thay đổi việc tin nhắn nào bị bỏ trước, còn cắt từ cuối thì vứt mất chính câu hỏi cần trả lời. Hãy coi system prompt là thứ được ghim: luôn gửi nó, rồi xếp vào càng nhiều lượt gần đây càng tốt trong phạm vi ngân sách. Với các cuộc chat dài, nên tóm tắt hoặc lược bớt nội dung cồng kềnh như log được dán vào, và đếm token bằng chính tokenizer của mô hình.',
  ),
};
