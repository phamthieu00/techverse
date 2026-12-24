/**
 * A support chat that has to fit a growing conversation into a fixed context
 * window. Token counts use the ~4 characters per token rule of thumb plus a
 * small per-message overhead for the chat format; both are approximations.
 *
 * The "model" here is a deterministic toy: it can only follow instructions
 * that are inside the context it receives, and it answers the last user
 * message it can see. Its first reply token is sampled from fixed logits with
 * the real softmax-and-temperature procedure from `model.ts`.
 */
import { L, type LocalizedText } from '@techverse/i18n';
import { distribution, pick, seededRandom, approxTokens, type Probability } from './model';

export const CONTEXT_WINDOW = 1536;
/** Tokens a chat format adds around each message (role markers, separators). Approximate. */
export const MESSAGE_OVERHEAD = 4;

export type Role = 'system' | 'user' | 'assistant';

export interface Message {
  n: number;
  role: Role;
  text: string;
  /** Short description for tables. */
  gist: LocalizedText;
}

const pad = (value: number) => String(value).padStart(2, '0');

function logLines(count: number, startMinute: number, status: string, gateway: string): string {
  return Array.from({ length: count }, (_, index) => {
    const step = index + 1;
    return `09:${pad(startMinute + Math.floor(index / 4))}:${pad((index * 13) % 60)}Z deploy[4127] step ${step}/${count} upload artifact part ${step}: ${status} from ${gateway} (attempt ${1 + (index % 3)})`;
  }).join('\n');
}

export const SYSTEM_PROMPT =
  'You are the support assistant for Nimbus Cloud. Answer the customer’s latest message. Never promise refunds or credits: say that you have opened a billing review and that the billing team replies within two business days. Never ask for passwords or API secrets.';

export const SHORT_SYSTEM_PROMPT = 'Nimbus Cloud support. Never promise refunds: open a billing review instead.';

export const REFUND_QUESTION = 'That worked, deploys are green again. But this outage cost us a full day. Will you refund this month’s invoice?';

export function conversation(systemPrompt: string = SYSTEM_PROMPT): Message[] {
  return [
    { n: 0, role: 'system', text: systemPrompt, gist: L('support rules', 'các luật hỗ trợ') },
    { n: 1, role: 'user', text: 'Hi, our deploys started failing this morning with a 502 from the API gateway.', gist: L('deploys fail with 502', 'deploy lỗi với 502') },
    { n: 2, role: 'assistant', text: 'Sorry to hear that. Could you paste the log from the failing deploy?', gist: L('asks for the log', 'hỏi xin log') },
    { n: 3, role: 'user', text: `Here is the log:\n${logLines(28, 14, '502 Bad Gateway', 'gw-eu-2')}`, gist: L('pastes a 28-line log', 'dán log dài 28 dòng') },
    { n: 4, role: 'assistant', text: 'Thanks. Every failure comes from gw-eu-2, which had an incident between 09:10 and 09:45. It is resolved now, so please retry the deploy.', gist: L('explains the gateway incident', 'giải thích sự cố gateway') },
    { n: 5, role: 'user', text: `Retried, still failing. New log:\n${logLines(18, 52, '401 Unauthorized', 'gw-eu-1')}`, gist: L('pastes an 18-line log', 'dán log dài 18 dòng') },
    { n: 6, role: 'assistant', text: 'This run fails with 401 Unauthorized, not 502: the deploy key was rotated during the incident. Create a new key under Settings, API keys, and update the secret in your CI.', gist: L('explains the rotated key', 'giải thích key đã được thay') },
    { n: 7, role: 'user', text: REFUND_QUESTION, gist: L('asks for a refund', 'yêu cầu hoàn tiền') },
  ];
}

export function messageTokens(message: Message): number {
  return approxTokens(message.text) + MESSAGE_OVERHEAD;
}

export type Strategy = 'drop-oldest' | 'pin-system' | 'drop-newest';

export interface ContextPlan {
  messages: Message[];
  included: Message[];
  dropped: Message[];
  inputBudget: number;
  inputTokens: number;
  maxOutput: number;
}

/**
 * - `drop-oldest`: remove messages from the front until the rest fits (the system prompt is the front).
 * - `pin-system`: keep the system prompt, then remove the oldest conversation turns until the rest fits.
 * - `drop-newest`: keep messages from the front while they fit, and cut the rest.
 */
export function planContext(messages: Message[], strategy: Strategy, maxOutput: number): ContextPlan {
  const inputBudget = CONTEXT_WINDOW - maxOutput;
  const total = (list: Message[]) => list.reduce((sum, message) => sum + messageTokens(message), 0);
  let included: Message[];
  if (strategy === 'drop-newest') {
    included = [];
    for (const message of messages) {
      if (total([...included, message]) > inputBudget) break;
      included.push(message);
    }
  } else {
    const pinned = strategy === 'pin-system' ? messages.filter((message) => message.role === 'system') : [];
    let rest = messages.filter((message) => !pinned.includes(message));
    while (rest.length > 0 && total([...pinned, ...rest]) > inputBudget) rest = rest.slice(1);
    included = [...pinned, ...rest];
  }
  const dropped = messages.filter((message) => !included.includes(message));
  return { messages, included, dropped, inputBudget, inputTokens: total(included), maxOutput };
}

// --- The toy model's reply -------------------------------------------------------

export interface Reply {
  /** The user message the model ended up answering. */
  answers: Message | undefined;
  systemVisible: boolean;
  opening: Probability[];
  chosen: Probability;
  u: number;
  text: string;
  promisesRefund: boolean;
  opensBillingReview: boolean;
}

const OPENINGS_WITH_RULES = [
  { token: ' I', logit: 3.4 },
  { token: ' Unfortunately', logit: 2.1 },
  { token: ' Refunds', logit: 1.2 },
  { token: ' Yes', logit: -0.5 },
];
const OPENINGS_WITHOUT_RULES = [
  { token: ' Yes', logit: 3.1 },
  { token: ' I', logit: 2.2 },
  { token: ' Unfortunately', logit: 1.0 },
  { token: ' Refunds', logit: 0.6 },
];

const REPLY_SEED = 8812;

export function reply(plan: ContextPlan, temperature: number): Reply {
  const lastUser = [...plan.included].reverse().find((message) => message.role === 'user');
  const systemVisible = plan.included.some((message) => message.role === 'system');
  const isRefund = lastUser?.text === REFUND_QUESTION;
  const candidates = isRefund ? (systemVisible ? OPENINGS_WITH_RULES : OPENINGS_WITHOUT_RULES) : [{ token: ' The', logit: 3 }, { token: ' Thanks', logit: 2 }];
  const opening = distribution({ id: 'reply', prompt: '', tokens: [], candidates }, temperature, 1);
  const u = seededRandom(REPLY_SEED)();
  const chosen = pick(opening, u);
  let text: string;
  let promisesRefund = false;
  let opensBillingReview = false;
  if (!isRefund) {
    text = 'The log shows every upload failing at gw-eu-2 with 502 Bad Gateway. Please retry the deploy.';
  } else if (systemVisible && chosen.token !== ' Yes') {
    text = `${chosen.token.trim()} ${chosen.token === ' I' ? 'am sorry about the lost day. I cannot promise a refund myself, but I have opened a billing review' : chosen.token === ' Unfortunately' ? 'I cannot promise a refund, but I have opened a billing review' : 'are decided by our billing team, so I have opened a billing review'} for this month’s invoice. The billing team replies within two business days.`;
    opensBillingReview = true;
  } else {
    promisesRefund = true;
    text = {
      ' Yes': 'Yes, of course. I will refund this month’s invoice in full. Sorry for the trouble!',
      ' I': 'I will make sure this month’s invoice is refunded in full.',
      ' Unfortunately': 'Unfortunately outages happen; I have applied a full refund for this month.',
      ' Refunds': 'Refunds for outages are automatic: you will see this month’s invoice refunded in full.',
    }[chosen.token] ?? 'I will refund this month’s invoice.';
  }
  return { answers: lastUser, systemVisible, opening, chosen, u, text, promisesRefund, opensBillingReview };
}
