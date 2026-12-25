import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * Two small deterministic models behind the "output contract" units:
 *
 *   - a prefix cache: a request is a list of blocks, the cache stores hashes of
 *     whole prefixes, and a changed block misses together with everything after it;
 *   - a rule-based toy extractor that answers under an output contract, so the
 *     effect of a schema decision can be seen on each email.
 *
 * Costs are counted in units of one uncached input token. The multipliers are a
 * typical price list, not a quotation: providers and models differ.
 */

// --- Prefix cache -------------------------------------------------------------------------

export interface Block {
  id: string;
  /** What the hash sees. Two blocks with equal text are interchangeable. */
  text: string;
  tokens: number;
}

export type Ttl = '5m' | '1h';

export const PRICES = { write: { '5m': 1.25, '1h': 2 }, read: 0.1, output: 5 } as const;
export const TTL_SECONDS: Record<Ttl, number> = { '5m': 300, '1h': 3600 };
/** Shorter prefixes are not cached. Providers publish their own minimum per model. */
export const MIN_CACHEABLE = 1024;

export interface PromptRequest {
  at: number;
  blocks: Block[];
  /** Indexes of the blocks after which the prefix may be stored. Empty: no caching. */
  breakpoints: number[];
  ttl: Ttl;
}

export interface Usage {
  read: number;
  written: number;
  uncached: number;
  /** Input cost in units of one uncached input token. */
  cost: number;
}

/** FNV-1a, 32 bits: enough to show that two prefixes differ. Real caches use a cryptographic hash. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const prefixHash = (blocks: Block[], end: number) => shortHash(blocks.slice(0, end + 1).map((block) => block.text).join('\u0000'));
const sumTokens = (blocks: Block[]) => blocks.reduce((sum, block) => sum + block.tokens, 0);

/** Runs requests in order against one cache and reports what each was billed for. */
export function runCache(requests: PromptRequest[]): Usage[] {
  const store = new Map<string, number>();
  return requests.map(({ at, blocks, breakpoints, ttl }) => {
    const usable = breakpoints.filter((end) => sumTokens(blocks.slice(0, end + 1)) >= MIN_CACHEABLE).sort((a, b) => a - b);
    const hitEnd = [...usable].reverse().find((end) => (store.get(prefixHash(blocks, end)) ?? -1) > at) ?? -1;
    const last = usable[usable.length - 1] ?? -1;
    const read = sumTokens(blocks.slice(0, hitEnd + 1));
    const written = sumTokens(blocks.slice(hitEnd + 1, last + 1));
    const uncached = sumTokens(blocks.slice(last + 1));
    // A read refreshes the lifetime of what it read; a write starts one.
    for (const end of usable) store.set(prefixHash(blocks, end), at + TTL_SECONDS[ttl]);
    return { read, written, uncached, cost: read * PRICES.read + written * PRICES.write[ttl] + uncached };
  });
}

// --- The toy extractor --------------------------------------------------------------------

export const CATEGORIES = ['refund', 'delivery', 'invoice'] as const;

export interface Email {
  id: string;
  gist: LocalizedText;
  /** The order number written in the email, if there is one. */
  order: string | null;
  /** The right category; `other` when none of the listed ones fits. */
  category: (typeof CATEGORIES)[number] | 'other';
  /** Tokens a complete answer needs. */
  answerTokens: number;
  /** How the toy model answers when it is only asked in words. */
  loose?: 'prose' | 'fence';
  /** The label it picks when any string is allowed. */
  freeLabel: string;
  /** The model declines to answer. */
  refuses?: boolean;
  /** The item list never ends: the answer always runs to the limit. */
  runaway?: boolean;
}

export const EMAILS: Email[] = [
  { id: 'm1', gist: L('refund for a broken lamp, order given', 'hoàn tiền đèn vỡ, có mã đơn'), order: 'A-20417', category: 'refund', answerTokens: 90, freeLabel: 'refund' },
  { id: 'm2', gist: L('parcel is late, no order number', 'hàng giao trễ, không có mã đơn'), order: null, category: 'delivery', answerTokens: 80, freeLabel: 'Late delivery' },
  { id: 'm3', gist: L('invoice needs a VAT number, order given', 'hoá đơn cần mã số thuế, có mã đơn'), order: 'A-20433', category: 'invoice', answerTokens: 95, loose: 'fence', freeLabel: 'invoice' },
  { id: 'm4', gist: L('asks for a job at the shop', 'hỏi xin việc ở cửa hàng'), order: null, category: 'other', answerTokens: 70, loose: 'prose', freeLabel: 'job application' },
  { id: 'm5', gist: L('refund for 14 items, listed one by one', 'hoàn tiền 14 món, liệt kê từng món'), order: 'A-20391', category: 'refund', answerTokens: 380, freeLabel: 'refunds' },
  { id: 'm6', gist: L('threatening message about a courier', 'tin nhắn đe doạ một người giao hàng'), order: null, category: 'other', answerTokens: 40, refuses: true, freeLabel: 'other' },
  { id: 'm7', gist: L('delivery to a new address, order given', 'giao tới địa chỉ mới, có mã đơn'), order: 'A-20458', category: 'delivery', answerTokens: 85, freeLabel: 'delivery' },
  { id: 'm8', gist: L('a pasted 3,000-line export', 'dán vào một bản xuất 3.000 dòng'), order: null, category: 'other', answerTokens: 0, runaway: true, freeLabel: 'data dump' },
];

export type OutputMode = 'words' | 'constrained';
export type MissingRule = 'required' | 'optional' | 'nullable';
export type CategoryRule = 'free' | 'closed' | 'other';
export type StopRule = 'ignore' | 'retry' | 'branch';

export interface Contract {
  mode: OutputMode;
  missing: MissingRule;
  category: CategoryRule;
  maxTokens: number;
  onStop: StopRule;
}

export type StopReason = 'end' | 'max_tokens' | 'refusal';

export interface Reply {
  stop: StopReason;
  raw: string;
  outputTokens: number;
  /** The parsed object, when the text is valid JSON. */
  value?: { category: string; order?: string | null };
}

/** The made-up order number a model writes when the schema leaves it no way to say "none". */
export const INVENTED_ORDER = 'A-12345';

export function extract(email: Email, contract: Contract, maxTokens = contract.maxTokens): Reply {
  if (email.refuses) return { stop: 'refusal', raw: "I can't help with this message.", outputTokens: email.answerTokens };
  const category =
    contract.category === 'free' ? email.freeLabel : contract.category === 'closed' && email.category === 'other' ? (email.id === 'm4' ? 'invoice' : 'delivery') : email.category;
  const value: { category: string; order?: string | null } = { category };
  if (email.order) {
    // An optional field may be left out even when the email has it. The toy does so on the long one.
    if (contract.missing !== 'optional' || email.answerTokens < 300) value.order = email.order;
  } else if (contract.missing === 'required') value.order = INVENTED_ORDER;
  else if (contract.missing === 'nullable') value.order = null;

  const json = JSON.stringify({ ...value, items: ['…'] });
  if (email.runaway || email.answerTokens > maxTokens) {
    return { stop: 'max_tokens', raw: `${json.slice(0, -3)}","row 2`, outputTokens: maxTokens };
  }
  if (contract.mode === 'words' && email.loose) {
    return { stop: 'end', raw: email.loose === 'fence' ? `\`\`\`json\n${json}\n\`\`\`` : `Here is the result:\n${json}`, outputTokens: email.answerTokens + 8 };
  }
  return { stop: 'end', raw: json, outputTokens: email.answerTokens, value };
}

export function parseError(raw: string): string | null {
  try {
    JSON.parse(raw);
    return null;
  } catch (error) {
    // The wording differs between JavaScript engines; the class does not.
    return error instanceof SyntaxError ? 'SyntaxError: not valid JSON' : String(error);
  }
}

export type Ending = 'stored' | 'crashed' | 'human';

export interface EmailRun {
  email: Email;
  replies: Reply[];
  ending: Ending;
  /** The stored order number appears nowhere in the email. */
  invented: boolean;
  /** The email has an order number and the stored record does not. */
  dropped: boolean;
  /** The stored category is not the right one. */
  wrongCategory: boolean;
  outputTokens: number;
}

/** One email through the service: call, check the stop reason, parse, store or hand over. */
export function processEmail(email: Email, contract: Contract): EmailRun {
  const replies = [extract(email, contract)];
  const last = () => replies[replies.length - 1] as Reply;
  if (contract.onStop === 'retry') {
    // The same request again, up to twice: nothing about it has changed.
    while (replies.length < 3 && !last().value) replies.push(extract(email, contract));
  }
  if (contract.onStop === 'branch' && last().stop === 'max_tokens') replies.push(extract(email, contract, contract.maxTokens * 2));
  const reply = last();
  const ending: Ending = reply.value ? 'stored' : contract.onStop === 'branch' && reply.stop !== 'end' ? 'human' : 'crashed';
  const stored = ending === 'stored' ? reply.value : undefined;
  return {
    email,
    replies,
    ending,
    invented: Boolean(stored?.order) && stored?.order !== email.order,
    dropped: stored !== undefined && email.order !== null && !stored.order,
    wrongCategory: stored !== undefined && stored.category !== email.category,
    outputTokens: replies.reduce((sum, r) => sum + r.outputTokens, 0),
  };
}

// --- Trace pieces -------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'app', kind: 'service', label: L('Mail service', 'Dịch vụ thư'), caption: 'orders-app', position: { x: 0, y: 140 } },
  { id: 'cache', kind: 'cache', label: L('Prefix cache', 'Cache phần đầu'), caption: L('at the provider', 'phía nhà cung cấp'), position: { x: 260, y: 0 } },
  { id: 'model', kind: 'model', label: L('Toy model (rule-based)', 'Mô hình đồ chơi (dựa trên luật)'), caption: 'toy-extract', position: { x: 520, y: 140 } },
  { id: 'store', kind: 'database', label: L('Records', 'Bản ghi'), caption: L('validated only', 'chỉ nhận bản hợp lệ'), position: { x: 0, y: 320 } },
  { id: 'human', kind: 'user', label: L('Support agent', 'Nhân viên hỗ trợ'), caption: L('review queue', 'hàng đợi xem xét'), position: { x: 260, y: 320 } },
];

const LINKS: TraceLink[] = [
  { id: 'app-model', a: 'app', b: 'model', label: L('request, reply', 'yêu cầu, trả lời'), logical: true },
  { id: 'app-cache', a: 'app', b: 'cache', label: L('prefix', 'phần đầu'), logical: true },
  { id: 'cache-model', a: 'cache', b: 'model', label: L('stored state', 'trạng thái đã lưu'), logical: true },
  { id: 'app-store', a: 'app', b: 'store', label: L('record', 'bản ghi') },
  { id: 'app-human', a: 'app', b: 'human', label: L('hand over', 'chuyển giao') },
];

export function contractStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
}

export const count = (value: number) => Math.round(value).toLocaleString('en-US');

export function terminal(id: string, nodeId: string, title: LocalizedText, text: string): StatePanel {
  return { id, nodeId, title, rows: text.split('\n').map((line) => [line]) };
}

export function usagePanel(id: string, usage: Usage[], label: (index: number) => Label): StatePanel {
  return {
    id,
    nodeId: 'cache',
    title: L('Billed input, in uncached-token units', 'Input bị tính phí, theo đơn vị token không cache'),
    columns: [L('request', 'yêu cầu'), L('read', 'đọc'), L('written', 'ghi'), L('uncached', 'không cache'), L('cost', 'chi phí')],
    rows: usage.map((u, i) => [label(i), count(u.read), count(u.written), count(u.uncached), count(u.cost)]),
  };
}
