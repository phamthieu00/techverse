import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { costsOf } from '../engine/costs';
import { A10, GIB, totalBytes } from '../engine/hardware';
import { planMemory, usedBytes } from '../engine/memory';
import { LARGE_SHAPE, weightBytes } from '../engine/models';

/** One step of a 30B model that two cards compute together, matrix by matrix. */

const NODES: TraceNode[] = [
  { id: 'server', kind: 'server', label: L('Scheduler', 'Bộ lập lịch'), caption: '--tensor-parallel-size 2', position: { x: 0, y: 130 } },
  { id: 'gpu0', kind: 'model', label: L('GPU 0', 'GPU 0'), caption: L('left half of every matrix', 'nửa trái của mọi ma trận'), position: { x: 320, y: 30 } },
  { id: 'gpu1', kind: 'model', label: L('GPU 1', 'GPU 1'), caption: L('right half of every matrix', 'nửa phải của mọi ma trận'), position: { x: 320, y: 230 } },
];
const LINKS: TraceLink[] = [
  { id: 'server-gpu0', a: 'server', b: 'gpu0', logical: true },
  { id: 'server-gpu1', a: 'server', b: 'gpu1', logical: true },
  { id: 'gpu0-gpu1', a: 'gpu0', b: 'gpu1', label: 'PCIe 4.0' },
];

export interface StepShares {
  /** Milliseconds of one decode step with 1,000 tokens in the cache. */
  total: number;
  exchange: number;
  /** The same weights read by one card, if it had room for them. */
  alone: number;
  exchanges: number;
  /** Exchange in a step that computes 2,000 prompt tokens as well, and the whole step. */
  prefill: { total: number; exchange: number };
}

export function stepShares(): StepShares {
  const bytes = weightBytes(LARGE_SHAPE, 'fp8');
  const costs = (cards: number, onCard: number) => costsOf({ card: A10, shape: LARGE_SHAPE, onCard, cards, copied: 0, onHost: 0 });
  const both = (cached: number, prefill: number) => {
    const total = costs(2, bytes / 2).step(cached, prefill, 1).ms;
    // The same work in two halves that never have to meet.
    const apart = costs(1, bytes / 2).step(cached / 2, prefill / 2, 1).ms;
    return { total, exchange: total - apart };
  };
  const decode = both(1000, 0);
  return { total: decode.total, exchange: decode.exchange, alone: costs(1, bytes).step(1000, 0, 1).ms, exchanges: 2 * LARGE_SHAPE.layers, prefill: both(2000, 2000) };
}

export function twoCards(): Trace {
  const shares = stepShares();
  const bytes = weightBytes(LARGE_SHAPE, 'fp8');
  const plan = planMemory(LARGE_SHAPE, bytes, totalBytes(A10), totalBytes(A10), { maxSeqs: 8, batchedTokens: 2048, eager: false, cards: 2, offload: 0, lora: null });
  const ms = (value: number, digits = 1): LocalizedText => num(value, digits);
  const half = (shares.total - shares.exchange) / 2;
  const t = traceBuilder({ id: 'ai-gpu-two-cards', title: L('One step on two cards', 'Một bước trên hai card'), nodes: NODES, links: LINKS, lanes: ['server', 'gpu0', 'gpu1'] });

  t.phase(L('Loaded in halves', 'Nạp thành hai nửa'));
  t.local('server', {
    duration: 5,
    title: say('{g} GiB of weights, {c} GiB on a card', '{g} GiB trọng số, {c} GiB trên một card', { g: num(bytes / GIB, 1), c: num(totalBytes(A10) / GIB, 1) }),
    detail: L('The 30B model in FP8 does not fit on one A10. With **tensor parallelism** every large matrix is cut in two, and each card gets one half. The attention heads are divided too, which is why their number must be divisible by the number of cards.', 'Mô hình 30B ở FP8 không vừa một A10. Với **tensor parallelism**, mỗi ma trận lớn bị cắt làm đôi, và mỗi card nhận một nửa. Các attention head cũng được chia, vì vậy số head phải chia hết cho số card.'),
    state: [{ id: 'halves', nodeId: 'server', title: L('On each card, GiB', 'Trên mỗi card, GiB'), columns: [L('part', 'phần'), 'GPU 0', 'GPU 1'], rows: ([[L('weights', 'trọng số'), plan.weights], [L('runtime', 'runtime'), usedBytes(plan) - plan.weights - plan.cache], [L('KV cache', 'KV cache'), plan.cache]] as [LocalizedText, number][]).map(([label, size]) => [label, num(size / GIB, 2), num(size / GIB, 2)]) }],
  });
  t.phase(L('One decode step', 'Một bước decode'));
  t.hop('server', 'gpu0', { duration: 1, title: L('The last token', 'Token cuối'), detail: L('Both cards get the same input at the same time.', 'Cả hai card nhận cùng một đầu vào, cùng lúc.') });
  t.hop('server', 'gpu1', { duration: 1, title: L('The same token', 'Cũng token đó'), detail: L('Neither of them can produce an answer alone.', 'Không card nào tự mình cho ra được câu trả lời.') });
  t.local('gpu0', { duration: Math.round(half), title: L('Attention, half of the heads', 'Attention, một nửa số head'), detail: L('GPU 0 computes 20 of the 40 heads and reads the keys and values of its half of the KV heads.', 'GPU 0 tính 20 trong 40 head và đọc key và value thuộc nửa KV head của nó.') });
  t.local('gpu1', { duration: 1, title: L('The other half, at the same time', 'Nửa kia, cùng lúc đó'), detail: L('The slower card sets the pace of both. Two different cards, or one that is shared with another job, waste the faster one.', 'Card chậm hơn quyết định nhịp của cả hai. Hai card khác nhau, hoặc một card còn phải chia cho việc khác, sẽ phí mất card nhanh hơn.') });
  t.hop('gpu0', 'gpu1', { duration: 1, title: L('All-reduce', 'All-reduce'), detail: L('Each card has a part of a sum. In an **all-reduce** they exchange their parts, and afterwards both hold the same complete result. Only then can the feed-forward layer begin.', 'Mỗi card giữ một phần của một tổng. Trong **all-reduce**, chúng trao đổi phần của mình, và sau đó cả hai có cùng một kết quả đầy đủ. Chỉ khi đó lớp feed-forward mới bắt đầu được.') });
  t.hop('gpu1', 'gpu0', { duration: 1, title: L('And again after the feed-forward layer', 'Và lần nữa sau lớp feed-forward'), detail: say('Two exchanges in each of the {l} layers make {n} in one step. The data are small, but each exchange has to be started, and nothing can go on until it is over.', 'Hai lần trao đổi ở mỗi lớp trong {l} lớp là {n} lần trong một bước. Dữ liệu thì nhỏ, nhưng lần nào cũng phải khởi động, và không gì chạy tiếp được cho tới khi xong.', { l: num(LARGE_SHAPE.layers), n: num(shares.exchanges) }) });
  t.local('server', {
    duration: 1,
    title: say('One token after {t} ms', 'Một token sau {t} ms', { t: ms(shares.total) }),
    detail: say('One card with room for all the weights would need {a} ms. The exchange costs {e} ms of the step, so two cards are {f} times as fast, not twice.', 'Một card đủ chỗ cho toàn bộ trọng số sẽ cần {a} ms. Việc trao đổi tốn {e} ms trong bước này, nên hai card nhanh gấp {f} lần chứ không phải gấp đôi.', { a: ms(shares.alone), e: ms(shares.exchange), f: num(shares.alone / shares.total, 2) }),
    state: [{ id: 'step', nodeId: 'server', title: L('Where a step goes, ms', 'Một bước đi đâu, ms'), columns: [L('step', 'bước'), L('total', 'tổng'), L('exchange', 'trao đổi')], rows: [[L('decode, 1 token', 'decode, 1 token'), ms(shares.total), ms(shares.exchange)], [L('prefill, 2,000 tokens', 'prefill, 2.000 token'), ms(shares.prefill.total), ms(shares.prefill.exchange)]] }],
  });
  t.phase(L('A long prompt', 'Một prompt dài'));
  t.hop('gpu0', 'gpu1', { duration: Math.max(1, Math.round(shares.prefill.exchange)), title: say('The exchange grows to {t} ms', 'Việc trao đổi tăng lên {t} ms', { t: ms(shares.prefill.exchange) }), detail: L('Each token of the step brings one hidden state of 5,120 numbers to every exchange. Now the width of the road counts. **NVLink** joins cards at many times the rate of PCIe, which is why machines for large models have it.', 'Mỗi token trong bước mang một hidden state 5.120 con số tới mỗi lần trao đổi. Lúc này bề rộng của con đường mới đáng kể. **NVLink** nối các card với tốc độ gấp nhiều lần PCIe, vì thế các máy dành cho mô hình lớn đều có nó.') });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'shared', summary: say('Two cards make the model fit and bring {f} times the speed. The price is {n} exchanges in every step.', 'Hai card giúp mô hình vừa chỗ và nhanh gấp {f} lần. Cái giá là {n} lần trao đổi trong mỗi bước.', { f: num(shares.alone / shares.total, 2), n: num(shares.exchanges) }) },
    { exchanges: shares.exchanges, exchangeMs: Number(shares.exchange.toFixed(1)), stepMs: Number(shares.total.toFixed(1)) },
  );
}
