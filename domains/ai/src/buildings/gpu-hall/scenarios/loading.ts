import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { A10, GIB, totalBytes } from '../engine/hardware';
import { planMemory, type MemoryPlan } from '../engine/memory';
import { kvBytesPerToken, MEDIUM_SHAPE, weightBytes } from '../engine/models';
import { DISK_SPEED, GRAPH_MS, IMPORT_MS, MEMORY_SPEED, PROFILE_MS } from '../engine/vllm';

/** What happens between `vllm serve` and the first good health check, once with a context that does not fit and once with one that does. */

const NODES: TraceNode[] = [
  { id: 'balancer', kind: 'loadbalancer', label: L('Load balancer', 'Load balancer'), caption: 'GET /health', position: { x: 0, y: 120 } },
  { id: 'server', kind: 'process', label: L('Server process', 'Tiến trình server'), caption: 'vllm serve', position: { x: 230, y: 120 } },
  { id: 'disk', kind: 'storage', label: L('Disk', 'Ổ đĩa'), caption: 'NVMe', position: { x: 460, y: 20 } },
  { id: 'ram', kind: 'cache', label: L('Main memory', 'Bộ nhớ chính'), caption: L('page cache', 'page cache'), position: { x: 460, y: 220 } },
  { id: 'gpu', kind: 'model', label: L('GPU memory', 'Bộ nhớ GPU'), caption: say('A10, {g} GiB', 'A10, {g} GiB', { g: num(totalBytes(A10) / GIB, 1) }), position: { x: 690, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'balancer-server', a: 'balancer', b: 'server', label: ':8000' },
  { id: 'server-disk', a: 'server', b: 'disk', logical: true },
  { id: 'disk-ram', a: 'disk', b: 'ram', label: L('read', 'đọc') },
  { id: 'ram-gpu', a: 'ram', b: 'gpu', label: 'PCIe' },
  { id: 'server-gpu', a: 'server', b: 'gpu', logical: true },
];

const CONTEXT = 16_384;
const gibText = (bytes: number, digits = 2): LocalizedText => num(bytes / GIB, digits);

export function loadingPlan(): { bytes: number; plan: MemoryPlan; coldMs: number; warmMs: number; wantedBytes: number; readyMs: number } {
  const bytes = weightBytes(MEDIUM_SHAPE, 'bf16');
  const plan = planMemory(MEDIUM_SHAPE, bytes, totalBytes(A10), totalBytes(A10), { maxSeqs: 256, batchedTokens: 2048, eager: false, cards: 1, offload: 0, lora: null });
  const warmMs = (bytes / MEMORY_SPEED) * 1000;
  return { bytes, plan, coldMs: (bytes / DISK_SPEED) * 1000, warmMs, wantedBytes: MEDIUM_SHAPE.context * kvBytesPerToken(MEDIUM_SHAPE), readyMs: IMPORT_MS + warmMs + PROFILE_MS + GRAPH_MS };
}

export function loadingModel(): Trace {
  const { bytes, plan, coldMs, warmMs, wantedBytes, readyMs } = loadingPlan();
  const t = traceBuilder({ id: 'ai-gpu-loading', title: L('From the disk to the first answer', 'Từ ổ đĩa tới câu trả lời đầu tiên'), nodes: NODES, links: LINKS, lanes: ['balancer', 'server', 'disk', 'ram', 'gpu'] });
  const memory = (id: string, parts: readonly [LocalizedText, number][]): StatePanel => {
    const used = parts.reduce((sum, [, size]) => sum + size, 0);
    return {
      id,
      nodeId: 'gpu',
      title: L('Memory of the card, GiB', 'Bộ nhớ của card, GiB'),
      columns: [L('part', 'phần'), 'GiB'],
      rows: [...parts.map(([label, size]) => [label, gibText(size)]), [L('free', 'còn trống'), gibText(totalBytes(A10) - used)]],
    };
  };
  const context: [LocalizedText, number] = [L('CUDA context', 'CUDA context'), plan.context];
  const weights: [LocalizedText, number] = [L('weights', 'trọng số'), plan.weights];
  const work: [LocalizedText, number] = [L('activations and graphs', 'activation và đồ thị'), plan.activations + plan.graphs];

  t.phase(L('First try, no context limit', 'Lần đầu, không giới hạn ngữ cảnh'));
  t.local('server', { duration: IMPORT_MS, title: L('Python, PyTorch, CUDA', 'Python, PyTorch, CUDA'), detail: L('Seconds pass before anything happens on the card. The port is taken early, but connections are refused until the end.', 'Mất vài giây trước khi có gì xảy ra trên card. Cổng được giữ chỗ từ sớm, nhưng kết nối bị từ chối cho tới phút cuối.') });
  t.hop('server', 'disk', { duration: 5, title: L('Read config.json', 'Đọc config.json'), detail: L('The configuration says which architecture to build, how many layers and heads there are, which format the weights have, and how long the context may be: 131,072 tokens.', 'Tệp cấu hình cho biết phải dựng kiến trúc nào, có bao nhiêu lớp và head, trọng số ở định dạng gì, và ngữ cảnh dài tối đa bao nhiêu: 131.072 token.') });
  t.hop('disk', 'ram', { duration: Math.round(coldMs), title: say('Read {g} GB of weights', 'Đọc {g} GB trọng số', { g: num(bytes / 1e9, 1) }), detail: say('The disk of this machine delivers {s} GB/s, so the files take {t} s. The kernel keeps them in main memory, in the **page cache**.', 'Ổ đĩa của máy này đọc được {s} GB/s, nên các tệp mất {t} s. Kernel giữ chúng lại trong bộ nhớ chính, ở **page cache**.', { s: num(DISK_SPEED / 1e9, 1), t: num(coldMs / 1000, 1) }) });
  t.hop('ram', 'gpu', { duration: 1, title: L('Copy over PCIe', 'Chép qua PCIe'), detail: L('Shard by shard, while the next one is still being read. Safetensors files are laid out so that a tensor can be copied without being taken apart first.', 'Từng mảnh một, trong khi mảnh sau vẫn đang được đọc. Tệp safetensors được sắp xếp để chép thẳng một tensor mà không phải bóc tách trước.'), state: [memory('loaded', [context, weights])] });
  t.local('server', {
    duration: PROFILE_MS,
    status: 'error',
    title: L('The cache for one long request does not fit', 'Cache cho một yêu cầu dài không vừa'),
    detail: say('One request may be as long as the context, so the server insists that at least one fits: 131,072 × 144 KiB = {w} GiB. The weights and the runtime have left {c} GiB. It stops with an error that names both numbers.', 'Một yêu cầu có thể dài bằng cả ngữ cảnh, nên server đòi phải chứa được ít nhất một yêu cầu như vậy: 131.072 × 144 KiB = {w} GiB. Trọng số và runtime chỉ để lại {c} GiB. Nó dừng với một lỗi nêu cả hai con số.', { w: gibText(wantedBytes), c: gibText(plan.cache) }),
    state: [memory('left', [context, weights, work])],
  });

  t.phase(L('Second try, 16,384 tokens', 'Lần hai, 16.384 token'));
  t.hop('balancer', 'server', { duration: 2, status: 'error', title: L('Health check: refused', 'Health check: bị từ chối'), detail: L('A balancer must not send traffic yet. If its patience is shorter than the start, it kills the server again and again and the server never comes up. Give the start a limit of its own.', 'Load balancer chưa được gửi lưu lượng. Nếu nó kiên nhẫn ngắn hơn thời gian khởi động, nó sẽ giết server hết lần này tới lần khác và server không bao giờ lên được. Hãy cho lúc khởi động một giới hạn riêng.') });
  t.hop('ram', 'gpu', { duration: Math.round(warmMs), title: say('The same weights in {t} s', 'Vẫn trọng số đó, chỉ {t} s', { t: num(warmMs / 1000, 1) }), detail: L('The page cache still holds the files, so the disk is not needed. This is why a restart is faster than the first start, and why a test after a restart says little about a start on a new machine.', 'Page cache vẫn còn giữ các tệp nên không cần tới ổ đĩa. Đó là lý do khởi động lại nhanh hơn lần đầu, và cũng là lý do phép thử sau khi khởi động lại nói rất ít về lần khởi động trên một máy mới.'), state: [memory('again', [context, weights])] });
  t.local('gpu', { duration: PROFILE_MS, title: L('Measure, then take the rest for the cache', 'Đo, rồi lấy phần còn lại cho cache'), detail: say('The server runs the largest step it allows and notes how much memory it needs. What is left becomes the KV cache: {c} GiB, or {n} tokens. From now on `nvidia-smi` shows a full card, whether anybody asks something or not.', 'Server chạy thử bước lớn nhất mà nó cho phép và ghi lại lượng bộ nhớ cần tới. Phần còn lại thành KV cache: {c} GiB, tức {n} token. Từ giờ `nvidia-smi` luôn cho thấy card đầy, dù có ai hỏi gì hay không.', { c: gibText(plan.cache), n: num(plan.tokens) }), state: [memory('full', [context, weights, work, [L('KV cache', 'KV cache'), plan.cache]])] });
  t.local('gpu', { duration: GRAPH_MS, title: L('Record the graphs', 'Ghi lại các đồ thị'), detail: L('For common batch sizes the server records the work of a step once and plays it back later, which saves time in every step. It costs seconds at the start and some memory for good.', 'Với các cỡ batch thường gặp, server ghi lại công việc của một bước một lần rồi phát lại về sau, nhờ đó mỗi bước đều nhanh hơn. Đổi lại là vài giây lúc khởi động và một ít bộ nhớ chiếm hẳn.') });
  t.hop('balancer', 'server', { duration: 2, status: 'success', title: L('Health check: 200', 'Health check: 200'), detail: say('Ready {t} s after the command. A health check says that the server lives. Whether its answers are right is a question for a test with known answers.', 'Sẵn sàng {t} s sau khi gõ lệnh. Health check cho biết server còn sống. Câu trả lời có đúng hay không là việc của một bài thử đã biết đáp án.', { t: num(readyMs / 1000, 0) }) });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'ready', summary: say('Weights first, then the runtime, and the cache gets the rest: {c} GiB for {n} tokens, which has to be more than the longest request.', 'Trọng số trước, rồi tới runtime, cache nhận phần còn lại: {c} GiB cho {n} token, và phải nhiều hơn yêu cầu dài nhất.', { c: gibText(plan.cache), n: num(plan.tokens) }) },
    { cacheTokens: plan.tokens, context: CONTEXT, readyMs: Math.round(readyMs) },
  );
}
