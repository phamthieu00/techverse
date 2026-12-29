import { L, type LocalizedText } from '@techverse/i18n';
import type { Packet, StatePanel, StatePanelRow, TraceLink, TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { costOf, SMALL, take, type Bucket } from '../math';

/** The stage of the three traces: one application, one gateway, a cache, two providers and the store of traces. */

export const NODES: TraceNode[] = [
  { id: 'customer', kind: 'user', label: L('Customer', 'Khách hàng'), position: { x: 0, y: 130 } },
  { id: 'app', kind: 'client', label: L('Shop chat', 'Chat cửa hàng'), caption: 'help-chat', position: { x: 210, y: 130 } },
  { id: 'gateway', kind: 'loadbalancer', label: L('AI gateway', 'AI gateway'), caption: L('one door for all', 'một cửa cho tất cả'), position: { x: 430, y: 130 } },
  { id: 'cache', kind: 'cache', label: L('Answer cache', 'Cache câu trả lời'), caption: L('semantic', 'theo ngữ nghĩa'), position: { x: 430, y: -40 } },
  { id: 'north', kind: 'model', label: L('Provider North', 'Nhà cung cấp North'), caption: 'north-small', position: { x: 670, y: 40 } },
  { id: 'south', kind: 'model', label: L('Provider South', 'Nhà cung cấp South'), caption: 'south-small', position: { x: 670, y: 220 } },
  { id: 'traces', kind: 'storage', label: L('Traces', 'Kho trace'), caption: L('spans and metrics', 'span và số đo'), position: { x: 430, y: 300 } },
];

export const LINKS: TraceLink[] = [
  { id: 'customer-app', a: 'customer', b: 'app', label: L('chat', 'chat') },
  { id: 'app-gateway', a: 'app', b: 'gateway', label: 'HTTPS' },
  { id: 'gateway-cache', a: 'gateway', b: 'cache', logical: true },
  { id: 'gateway-north', a: 'gateway', b: 'north', label: 'HTTPS' },
  { id: 'gateway-south', a: 'gateway', b: 'south', label: 'HTTPS' },
  { id: 'gateway-traces', a: 'gateway', b: 'traces', label: L('after the answer', 'sau khi trả lời'), logical: true },
];

export const LANES = ['customer', 'app', 'cache', 'gateway', 'north', 'south', 'traces'];

/** Tokens a minute for the chat team, and what one question reserves. */
export const TEAM_LIMIT = 60_000;

export const same = (text: string): LocalizedText => ({ en: text, vi: text });

export interface Usage {
  input: number;
  cached: number;
  output: number;
}

export const priceOf = (usage: Usage) => costOf(SMALL, usage);

export function bucketPanel(level: Bucket, note: LocalizedText): StatePanel {
  return {
    id: 'bucket',
    nodeId: 'gateway',
    title: L('Token bucket of the chat team', 'Token bucket của nhóm chat'),
    rows: [
      { label: L('refills', 'nạp lại'), value: say('{n} tokens a second', '{n} token mỗi giây', { n: num(level.perSecond) }) },
      { label: L('in the bucket', 'trong xô'), value: say('{n} / {all}', '{n} / {all}', { n: num(level.level), all: num(level.capacity) }), changed: true },
      { label: L('because', 'vì'), value: note },
    ],
  };
}

/** Reserves tokens and says what is left. The traces never run dry; the console does. */
export function reserve(from: Bucket, amount: number, now: number): Bucket {
  const taken = take(from, amount, now);
  if (!taken.ok) throw new Error('the chat team has no tokens left');
  return taken.bucket;
}

/** Puts back what was reserved for the answer and not written. */
export const giveBack = (to: Bucket, amount: number): Bucket => ({ ...to, level: Math.min(to.capacity, to.level + amount) });

export function requestPacket(id: string, model: string, text: string, maxTokens: number): Packet {
  return {
    id,
    summary: `POST /v1/chat  ${model}  stream=true`,
    tone: 'http',
    layers: [
      {
        name: 'HTTP',
        fields: [
          { name: 'model', value: model },
          { name: 'stream', value: 'true' },
          { name: 'max_tokens', value: String(maxTokens), note: L('Longest answer allowed. The gateway reserves it.', 'Câu trả lời dài nhất được phép. Gateway giữ chỗ cho nó.') },
          { name: 'messages', value: text },
        ],
      },
    ],
  };
}

export interface SpanValues {
  provider: string;
  model: string;
  usage: Usage;
  firstChunk: number;
  extra?: StatePanelRow[];
}

/**
 * The span as OpenTelemetry's conventions for generative AI name it. The cost is an attribute of our own.
 * The values stand here as they are recorded, so they look the same in every language.
 */
export function spanPanel({ provider, model, usage, firstChunk, extra = [] }: SpanValues): StatePanel {
  return {
    id: 'span',
    nodeId: 'traces',
    title: same(`chat ${model}`),
    rows: [
      { label: 'gen_ai.operation.name', value: 'chat' },
      { label: 'gen_ai.provider.name', value: provider },
      { label: 'gen_ai.request.model', value: model },
      { label: 'gen_ai.prompt.version', value: '15' },
      { label: 'gen_ai.usage.input_tokens', value: String(usage.input) },
      { label: 'gen_ai.usage.cache_read.input_tokens', value: String(usage.cached) },
      { label: 'gen_ai.usage.output_tokens', value: String(usage.output) },
      { label: 'gen_ai.response.time_to_first_chunk', value: firstChunk.toFixed(2) },
      ...extra,
      { label: 'shop.cost_usd', value: priceOf(usage).toFixed(6), changed: true },
    ],
  };
}
