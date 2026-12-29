import { L, type LocalizedText } from '@techverse/i18n';
import { random, type Random } from '../../../bench';
import type { Price } from '../math';

/** What the gateway cannot choose: models with their prices and habits, clients with their questions, and what goes wrong at night. */

export type KindId = 'chat' | 'document' | 'agent';
export const KINDS: readonly KindId[] = ['chat', 'document', 'agent'];
export const KIND_NAME: Record<KindId, LocalizedText> = {
  chat: L('Short questions', 'Câu hỏi ngắn'),
  document: L('Long documents', 'Tài liệu dài'),
  agent: L('Agent steps', 'Bước của agent'),
};

export type ProviderId = 'north' | 'south';
export type ModelId = 'north-large' | 'north-small' | 'south-large' | 'south-small';

export interface Model {
  id: ModelId;
  provider: ProviderId;
  large: boolean;
  price: Price;
  /** Seconds before the first token for a tiny prompt. */
  start: number;
  /** Tokens per second while reading the prompt, and while writing. */
  reading: number;
  writing: number;
  tokensPerMinute: number;
  /** Share of answers that solve the task, as measured on an eval set. */
  right: Record<KindId, number>;
}

export const MODELS: Record<ModelId, Model> = {
  'north-large': { id: 'north-large', provider: 'north', large: true, price: { input: 4, cached: 0.4, output: 20 }, start: 0.8, reading: 8_000, writing: 60, tokensPerMinute: 1_000_000, right: { chat: 0.97, document: 0.94, agent: 0.93 } },
  'north-small': { id: 'north-small', provider: 'north', large: false, price: { input: 0.4, cached: 0.04, output: 2 }, start: 0.3, reading: 20_000, writing: 160, tokensPerMinute: 2_000_000, right: { chat: 0.88, document: 0.8, agent: 0.6 } },
  'south-large': { id: 'south-large', provider: 'south', large: true, price: { input: 5, cached: 0.5, output: 25 }, start: 1, reading: 8_000, writing: 55, tokensPerMinute: 800_000, right: { chat: 0.97, document: 0.95, agent: 0.92 } },
  'south-small': { id: 'south-small', provider: 'south', large: false, price: { input: 0.5, cached: 0.05, output: 2.5 }, start: 0.35, reading: 20_000, writing: 150, tokensPerMinute: 2_000_000, right: { chat: 0.87, document: 0.78, agent: 0.58 } },
};
export const MODEL_IDS = Object.keys(MODELS) as ModelId[];

/** A provider error that comes back at once and is gone a moment later. */
export const HICCUP = 0.015;
/** How much the time to the first token varies: the deviation of its logarithm. */
export const SPREAD = 0.3;

export type ClientId = 'shop' | 'contracts' | 'assistant' | 'sync';

export interface Client {
  id: ClientId;
  name: LocalizedText;
  kind: KindId;
  /** Requests per second on a normal night. */
  rate: number;
  input: number;
  output: number;
  /** How long this client waits for a first token before it gives up, in seconds. */
  patience: number;
}

export const CLIENTS: Record<ClientId, Client> = {
  shop: { id: 'shop', name: L('Shop chat', 'Chat cửa hàng'), kind: 'chat', rate: 1.6, input: 900, output: 260, patience: 20 },
  contracts: { id: 'contracts', name: L('Contract reader', 'Bộ đọc hợp đồng'), kind: 'document', rate: 0.25, input: 12_000, output: 700, patience: 60 },
  assistant: { id: 'assistant', name: L('Office agent', 'Agent văn phòng'), kind: 'agent', rate: 0.5, input: 6_000, output: 400, patience: 60 },
  sync: { id: 'sync', name: L('Sync script', 'Script đồng bộ'), kind: 'agent', rate: 0, input: 7_500, output: 300, patience: 60 },
};
export const CLIENT_IDS = Object.keys(CLIENTS) as ClientId[];
/** Requests per second of the sync script while it is caught in its loop. */
export const LOOP_RATE = 3;

export type EventKind = 'outage' | 'slow' | 'spike' | 'loop';
export interface Incident {
  kind: EventKind;
  from: number;
  to: number;
}

export const INCIDENT_NAME: Record<EventKind, LocalizedText> = {
  outage: L('North hangs', 'North treo'),
  slow: L('North is slow', 'North chậm'),
  spike: L('Rush of questions', 'Câu hỏi dồn dập'),
  loop: L('Script in a loop', 'Script bị lặp'),
};
export const INCIDENT_NOTE: Record<EventKind, LocalizedText> = {
  outage: L('Provider North accepts requests and never answers them.', 'Nhà cung cấp North nhận yêu cầu nhưng không bao giờ trả lời.'),
  slow: L('First tokens from North take four times as long.', 'Token đầu tiên từ North mất gấp bốn lần thời gian.'),
  spike: L('The shop chat sends three times as many questions.', 'Chat cửa hàng gửi gấp ba số câu hỏi.'),
  loop: L('A forgotten script calls the agent route three times a second.', 'Một script bị bỏ quên gọi tuyến agent ba lần mỗi giây.'),
};
export const SLOWDOWN = 4;
export const RUSH = 3;

/** The night, in seconds after 02:00. */
export const NIGHT_LENGTH = 1_800;
export const NIGHT: readonly Incident[] = [
  { kind: 'outage', from: 240, to: 600 },
  { kind: 'slow', from: 780, to: 1_020 },
  { kind: 'spike', from: 1_110, to: 1_290 },
  { kind: 'loop', from: 1_320, to: 1_800 },
];

export function active(incidents: readonly Incident[], kind: EventKind, at: number): boolean {
  return incidents.some((entry) => entry.kind === kind && at >= entry.from && at < entry.to);
}

export function rateOf(client: ClientId, incidents: readonly Incident[], at: number): number {
  if (client === 'sync') return active(incidents, 'loop', at) ? LOOP_RATE : 0;
  return CLIENTS[client].rate * (client === 'shop' && active(incidents, 'spike', at) ? RUSH : 1);
}
export const TOP_RATE: Record<ClientId, number> = { shop: 1.6 * RUSH, contracts: 0.25, assistant: 0.5, sync: LOOP_RATE };

// --- Questions of the shop chat --------------------------------------------------------------

const TOPICS: readonly LocalizedText[] = [
  L('How do I cancel an order?', 'Làm sao để huỷ đơn hàng?'),
  L('When will my parcel arrive?', 'Khi nào kiện hàng của tôi tới?'),
  L('How do I return an item?', 'Làm sao để trả lại một món hàng?'),
  L('Can I pay in instalments?', 'Tôi có thể trả góp không?'),
  L('How do I change my address?', 'Làm sao để đổi địa chỉ?'),
  L('Do you deliver on Sundays?', 'Cửa hàng có giao vào Chủ nhật không?'),
  L('How long is the warranty?', 'Bảo hành bao lâu?'),
  L('Where is my refund?', 'Tiền hoàn của tôi đâu?'),
  L('How do I get an invoice?', 'Làm sao để lấy hoá đơn?'),
  L('Can I change the size?', 'Tôi có thể đổi cỡ không?'),
  L('How do I use a voucher?', 'Dùng voucher thế nào?'),
  L('Is this item in stock?', 'Món này còn hàng không?'),
];
/** One detail makes it another question, with another answer. */
const DETAILS: readonly LocalizedText[] = [
  L('it has already been shipped', 'hàng đã được gửi đi'),
  L('it was bought in an outlet', 'hàng mua ở outlet'),
  L('I ordered as a guest', 'tôi đặt hàng không qua tài khoản'),
  L('it goes to another country', 'hàng gửi ra nước ngoài'),
  L('I paid with a gift card', 'tôi trả bằng thẻ quà tặng'),
  L('it is a set of three', 'đó là một bộ ba món'),
  L('it arrived damaged', 'hàng tới nơi đã hỏng'),
  L('the order is for my company', 'đơn hàng là của công ty tôi'),
];

export interface Question {
  topic: number;
  /** -1: the plain question. Beyond the list: a detail nobody else asks about. */
  detail: number;
  /** The same key means the same text, letter by letter. */
  text: string;
  vector: Float64Array;
}

export function sayQuestion({ topic, detail }: Pick<Question, 'topic' | 'detail'>): LocalizedText {
  const base = TOPICS[topic];
  if (detail < 0) return base;
  const extra = DETAILS[detail] ?? L(`about order no. ${detail}`, `về đơn hàng số ${detail}`);
  return { en: `${base.en} (${extra.en})`, vi: `${base.vi} (${extra.vi})` };
}

const SIZE = 12;

function direction(source: Random): Float64Array {
  return unit(Float64Array.from({ length: SIZE }, () => source.normal()));
}

function unit(vector: Float64Array): Float64Array {
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}

const moved = (from: Float64Array, towards: Float64Array, by: number) => unit(from.map((value, i) => value + by * towards[i]));

export function similarity(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < SIZE; i++) sum += a[i] * b[i];
  return sum;
}

/** Positions of topics and details in the embedding space. Invented, but fixed. */
const MAP = (() => {
  const source = random(77);
  const topics = TOPICS.map(() => direction(source));
  return { topics, details: TOPICS.map(() => DETAILS.map(() => direction(source))) };
})();

const DETAIL_STEP = 0.55;

/** Draws a question: some are asked word for word again and again, some differ in one detail, some are unique. */
export function askQuestion(source: Random, id: number): Question {
  const topic = source.weighted(TOPICS.map((_, rank) => 1 / (rank + 2)));
  const roll = source.next();
  const detail = roll < 0.55 ? -1 : roll < 0.9 ? source.int(DETAILS.length) : 1_000 + id;
  const meaning = detail < 0 ? MAP.topics[topic] : moved(MAP.topics[topic], detail < DETAILS.length ? MAP.details[topic][detail] : direction(random(9_000 + id)), DETAIL_STEP);
  // Three wordings are common; everybody else says it in their own way.
  const wording = source.next() < 0.3 ? source.int(3) : 100 + id;
  const words = random(wording < 3 ? 50 + topic * 100 + (detail + 1) * 10 + wording : 20_000 + id);
  return { topic, detail, text: `${topic}/${detail}/${wording}`, vector: moved(meaning, direction(words), 0.12 + 0.24 * words.next()) };
}
