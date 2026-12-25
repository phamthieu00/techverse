import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { pct } from '../eval-range/format';
import { chatTemplate, forgeStage, loraParameters, memoryGb, PARAMETERS, PROMPTED, tune, type Message, type Rendered, type Run } from './tuning';

/**
 * Visualization: facts burned into the weights go stale, one example on its
 * way through the training loop, and ten passes of which only a few help.
 */

const both = (value: number, digits = 1) => ({ en: pct(value, digits), vi: pct(value, digits).replace('.', ',') });

// --- Which tool for which fault ------------------------------------------------------------

type Month = 'march' | 'april';
const PRICE: Record<Month, number> = { march: 39, april: 45 };

/** A tuned model answers with the price from its training month; retrieval reads the list as it is today. */
export const priceAnswer = (way: 'weights' | 'lookup', today: Month) => PRICE[way === 'weights' ? 'march' : today];

export function factsInTheWeights(): Trace {
  const tuned = priceAnswer('weights', 'april');
  const looked = priceAnswer('lookup', 'april');
  const t = forgeStage('ai-tuning-facts', L('Three faults, three tools', 'Ba lỗi, ba công cụ'), ['data', 'train', 'base', 'tuned', 'user', 'server', 'docs']);
  t.phase(L('Facts into the weights', 'Đưa dữ kiện vào trọng số'));
  t.hop('data', 'train', { title: L('2,000 questions and answers about prices', '2.000 cặp hỏi đáp về giá'), detail: L('The assistant did not know the prices of the shop. Somebody decides to teach them by fine-tuning, in March.', 'Trợ lý không biết giá của cửa hàng. Ai đó quyết định dạy bằng cách tinh chỉnh (fine-tuning), vào tháng Ba.') });
  t.hop('train', 'tuned', { status: 'success', title: say('The desk lamp costs ${p}', 'Đèn bàn giá ${p}', { p: PRICE.march }), detail: L('In March the answer is right, and it sounds like the shop. Everybody is pleased.', 'Vào tháng Ba câu trả lời đúng, và giọng điệu đúng chất cửa hàng. Ai cũng hài lòng.') });
  t.local('docs', { wait: 60_000, title: L('In April the price list changes', 'Tháng Tư, bảng giá thay đổi'), detail: L('One row in a database. The weights know nothing about it.', 'Một dòng trong cơ sở dữ liệu. Trọng số không hay biết gì.'), state: [{ id: 'prices', nodeId: 'docs', title: L('Desk lamp', 'Đèn bàn'), rows: [{ label: L('March', 'tháng Ba'), value: `$${PRICE.march}` }, { label: L('April', 'tháng Tư'), value: `$${PRICE.april}`, changed: true }] }] });
  t.hop('server', 'tuned', { status: 'error', title: say('The desk lamp costs ${p}', 'Đèn bàn giá ${p}', { p: tuned }), detail: L('Wrong, fluent, and without a source that anybody could check. To correct one price, the model would have to be trained and tested again.', 'Sai, trôi chảy, và không có nguồn nào để ai đó kiểm tra. Muốn sửa một mức giá, phải huấn luyện và kiểm thử lại mô hình.') });
  t.phase(L('Facts into the prompt', 'Đưa dữ kiện vào prompt'));
  t.hop('server', 'docs', { title: L('Look it up when it is needed', 'Tra cứu khi cần tới'), detail: L('Retrieval, or a simple tool call. The base model has not been changed at all.', 'Retrieval, hoặc chỉ một lời gọi tool đơn giản. Mô hình gốc không hề bị thay đổi.') });
  t.hop('server', 'base', { status: 'success', title: say('The desk lamp costs ${p}', 'Đèn bàn giá ${p}', { p: looked }), detail: L('Right today and right after the next change, with a row that can be shown as evidence.', 'Đúng hôm nay và đúng cả sau lần thay đổi tới, kèm một dòng dữ liệu để làm bằng chứng.') });
  t.phase(L('Where tuning is strong', 'Nơi tinh chỉnh phát huy'));
  t.hop('user', 'server', { title: L('“The summaries never look like ours”', '“Bản tóm tắt chẳng bao giờ giống của chúng tôi”'), detail: say('The model has all the facts. It misses the house style and confuses 40 internal categories. A long prompt with examples reaches {p}.', 'Mô hình có đủ mọi dữ kiện. Nó sai văn phong nội bộ và lẫn lộn 40 danh mục nội bộ. Một prompt dài có ví dụ đạt {p}.', { p: both(PROMPTED, 0) }) });
  t.hop('server', 'tuned', { status: 'success', title: L('A habit, not a fact', 'Một thói quen, không phải một dữ kiện'), detail: L('Form, tone and a fixed judgement repeat in every example and do not change next month. That is what training is good at.', 'Hình thức, giọng điệu và một cách phân loại cố định lặp lại trong mọi ví dụ và tháng sau không đổi. Đó là việc mà huấn luyện làm tốt.') });
  t.phase(undefined);
  return t.build({ ok: false, code: 'stale-facts', summary: say('The tuned model still says ${a} when the lamp costs ${b}. Facts belong in the prompt, habits may go into the weights.', 'Mô hình đã tinh chỉnh vẫn nói ${a} khi đèn đã có giá ${b}. Dữ kiện thuộc về prompt, thói quen có thể vào trọng số.', { a: tuned, b: PRICE.april }) }, { tuned, looked });
}

// --- One example ---------------------------------------------------------------------------

export const EXAMPLE: Message[] = [
  { role: 'system', content: 'Summarise the ticket. End with a category.' },
  { role: 'user', content: 'My lamp arrived broken, order ord_1042.' },
  { role: 'assistant', content: 'Lamp damaged in transit. Category: D-07' },
];

/** The toy counts words and marks as tokens, which is close enough to show proportions. */
const tokensOf = (text: string) => text.match(/<\|?[a-z_]+\|?>|[\w-]+|[^\s\w]|\n/g)?.length ?? 0;

export function lossTokens(rendered: Rendered) {
  const answer = rendered.parts.filter((part) => part.answer).reduce((sum, part) => sum + tokensOf(part.text), 0);
  const all = rendered.parts.reduce((sum, part) => sum + tokensOf(part.text), 0);
  return { answer, all };
}

const maskPanel = (rendered: Rendered): StatePanel => ({
  id: 'mask',
  nodeId: 'train',
  title: L('What the loss looks at', 'Loss nhìn vào phần nào'),
  columns: [L('text', 'văn bản'), L('counts', 'được tính')],
  rows: rendered.parts.filter((part) => part.text.trim() !== '').map((part) => [part.text.trim().replaceAll('\n', '\\n'), part.answer ? L('yes', 'có') : L('no (-100)', 'không (-100)')]),
});

export function oneExample(): Trace {
  const rendered = chatTemplate(EXAMPLE, false);
  const { answer, all } = lossTokens(rendered);
  const rank = 16;
  const trained = loraParameters(rank);
  const plain = memoryGb('full', rank);
  const lora = memoryGb('lora', rank);
  const qlora = memoryGb('qlora', rank);
  const t = forgeStage('ai-tuning-example', L('One example, one step', 'Một ví dụ, một bước'), ['data', 'train', 'base', 'tuned', 'server']);
  t.phase(L('From messages to text', 'Từ tin nhắn tới văn bản'));
  t.hop('data', 'train', { title: L('Three messages', 'Ba tin nhắn'), detail: L('A conversation is stored as a list of roles and contents. A model reads one long row of tokens.', 'Một cuộc trò chuyện được lưu thành danh sách vai và nội dung. Còn mô hình thì đọc một dãy token dài.') });
  t.local('train', { title: L('The chat template joins them', 'Chat template ghép chúng lại'), detail: L('It belongs to the model and comes with its tokenizer. The marks between the messages are special tokens, and the model has learned to stop at `<|im_end|>`.', 'Nó thuộc về mô hình và đi kèm tokenizer. Các dấu giữa những tin nhắn là token đặc biệt, và mô hình đã học cách dừng ở `<|im_end|>`.'), state: [{ id: 'rendered', nodeId: 'train', title: L('Rendered example', 'Ví dụ sau khi ghép'), rows: rendered.text.trimEnd().split('\n').map((line) => [line]) }] });
  t.phase(L('What is learned from', 'Học từ phần nào'));
  t.local('train', { title: say('{a} of {n} tokens count', '{a} trên {n} token được tính', { a: answer, n: all }), detail: L('The loss compares the prediction with the text, token by token. Everything before the answer is masked. Without the mask the model would also practise writing customer complaints.', 'Loss so dự đoán với văn bản, từng token một. Mọi thứ trước câu trả lời đều bị che. Nếu không che, mô hình sẽ luyện cả việc viết lời than phiền của khách.'), state: [maskPanel(rendered)] });
  t.phase(L('What is changed', 'Thay đổi phần nào'));
  t.hop('train', 'base', { title: L('Two thin matrices next to each large one', 'Hai ma trận mỏng cạnh mỗi ma trận lớn'), detail: say('LoRA freezes all {p} billion weights. Next to a matrix of 4,096 × 4,096 it puts one of 4,096 × {r} and one of {r} × 4,096. Their product is added to the output of the frozen matrix.', 'LoRA đóng băng cả {p} tỷ trọng số. Cạnh một ma trận 4.096 × 4.096, nó đặt một ma trận 4.096 × {r} và một ma trận {r} × 4.096. Tích của chúng được cộng vào đầu ra của ma trận bị đóng băng.', { p: PARAMETERS / 1e9, r: rank }) });
  t.local('base', { status: 'success', title: say('{n} million numbers instead of 7 billion', '{n} triệu con số thay vì 7 tỷ', { n: num(trained / 1e6) }), detail: L('Memory follows the trained numbers, because only those need a gradient and the averages of the optimizer.', 'Bộ nhớ đi theo số lượng được huấn luyện, vì chỉ chúng mới cần gradient và các giá trị trung bình của optimizer.'), state: [{ id: 'gigabytes', nodeId: 'base', title: L('GPU memory, activations assumed at 6 GB', 'Bộ nhớ GPU, giả định activation là 6 GB'), rows: [{ label: L('all weights', 'toàn bộ trọng số'), value: `${plain.total.toFixed(1)} GB` }, { label: 'LoRA, rank 16', value: `${lora.total.toFixed(1)} GB` }, { label: 'QLoRA, rank 16', value: `${qlora.total.toFixed(1)} GB` }] }] });
  t.hop('train', 'tuned', { title: L('A small step, thousands of times', 'Một bước nhỏ, lặp hàng nghìn lần'), detail: L('One of the two matrices starts at zero, so the first step begins with the unchanged model. The result is a file with the adapter only.', 'Một trong hai ma trận bắt đầu bằng số không, nên bước đầu tiên khởi hành từ mô hình nguyên vẹn. Kết quả là một file chỉ chứa adapter.') });
  t.phase(L('And when it is used', 'Và khi đem ra dùng'));
  t.hop('server', 'tuned', { status: 'success', title: L('The same template, plus an open answer', 'Vẫn template đó, thêm phần mở đầu câu trả lời'), detail: L('The server ends the prompt with the mark that starts an assistant message. Everything else must look as in training, down to the line break.', 'Server kết thúc prompt bằng dấu mở đầu một tin nhắn của assistant. Mọi thứ khác phải giống hệt lúc huấn luyện, tới từng dấu xuống dòng.'), state: [{ id: 'serving', nodeId: 'server', title: L('Prompt at serving time', 'Prompt lúc phục vụ'), rows: chatTemplate(EXAMPLE.slice(0, 2), true).text.trimEnd().split('\n').map((line) => [line]) }] });
  t.phase(undefined);
  return t.build({ ok: true, code: 'adapter-ready', summary: say('{a} tokens taught something, {n} million numbers moved, and the base model is unchanged.', '{a} token đã dạy được điều gì đó, {n} triệu con số thay đổi, và mô hình gốc còn nguyên.', { a: answer, n: num(trained / 1e6) }) }, { answer, all, trained });
}

// --- Too many passes -------------------------------------------------------------------------

const PLAN: Run = { method: 'qlora', rank: 32, source: 'curated', examples: 600, split: 'grouped', epochs: 1 };

export function tooManyPasses(): Trace {
  const runs = Array.from({ length: 10 }, (_, i) => ({ epoch: i + 1, ...tune({ ...PLAN, epochs: i + 1 }) }));
  const best = runs.reduce((a, b) => (b.truth > a.truth ? b : a));
  const last = runs[runs.length - 1] as (typeof runs)[number];
  const first = runs[0] as (typeof runs)[number];
  const curve = (upTo: number): StatePanel => ({
    id: `curve-${upTo}`,
    nodeId: 'exam',
    title: L('After each epoch', 'Sau mỗi epoch'),
    columns: ['epoch', L('training data', 'dữ liệu huấn luyện'), L('new customers', 'khách mới'), L('general questions', 'câu hỏi chung')],
    rows: runs.slice(0, upTo).map((run) => [String(run.epoch), pct(run.onTraining), pct(run.truth), `−${(run.forgotten * 100).toFixed(1)} pp`]),
  });
  const t = forgeStage('ai-tuning-epochs', L('Ten passes over 600 examples', 'Mười lượt qua 600 ví dụ'), ['data', 'train', 'base', 'tuned', 'exam']);
  t.phase(L('Prepare', 'Chuẩn bị'));
  t.hop('data', 'exam', { title: L('100 tickets are set aside', 'Để riêng 100 ticket'), detail: L('From customers that do not appear in the training set. Training never sees them.', 'Của những khách không xuất hiện trong tập huấn luyện. Huấn luyện không bao giờ thấy chúng.') });
  t.hop('base', 'exam', { title: say('The bar: {p} with a good prompt', 'Mức phải vượt: {p} với một prompt tốt', { p: both(PROMPTED, 0) }), detail: L('Measured on the same tickets before the first step of training.', 'Đo trên cùng các ticket đó trước bước huấn luyện đầu tiên.') });
  t.phase(L('Learning', 'Đang học'));
  t.hop('train', 'tuned', { title: say('Epoch 1: {t}', 'Epoch 1: {t}', { t: both(first.truth) }), detail: L('Both curves rise. An epoch is one pass over all examples.', 'Cả hai đường đều đi lên. Một epoch là một lượt đi qua mọi ví dụ.'), state: [curve(1)] });
  t.hop('tuned', 'exam', { status: 'success', title: say('Epoch {e}: {t}, the best one', 'Epoch {e}: {t}, bản tốt nhất', { e: best.epoch, t: both(best.truth) }), detail: L('This checkpoint is kept. Nobody knows yet that it is the best, so every epoch is saved and tested.', 'Checkpoint này được giữ lại. Chưa ai biết nó là tốt nhất, nên epoch nào cũng được lưu và kiểm tra.'), state: [curve(best.epoch)] });
  t.phase(L('Memorising', 'Học thuộc lòng'));
  t.hop('train', 'tuned', { wait: 60_000, title: say('Epoch 6: {t} on the training data', 'Epoch 6: {t} trên dữ liệu huấn luyện', { t: both(runs[5]?.onTraining ?? 0) }), detail: L('Somebody who only watches the training loss sees steady progress.', 'Ai chỉ nhìn training loss sẽ thấy tiến bộ đều đặn.') });
  t.hop('tuned', 'exam', { status: 'error', title: say('Epoch 10: {t} for new customers', 'Epoch 10: {t} với khách mới', { t: both(last.truth) }), detail: say('That is {d} points below the best checkpoint. The model recites tickets instead of reading them. This is **overfitting**.', 'Thấp hơn checkpoint tốt nhất {d} điểm. Mô hình đọc thuộc các ticket thay vì đọc hiểu chúng. Đó là **overfitting** (quá khớp).', { d: num((best.truth - last.truth) * 100, 1) }), state: [curve(10)] });
  t.hop('tuned', 'exam', { status: 'error', title: say('And {f} points lost elsewhere', 'Và mất {f} điểm ở chỗ khác', { f: num(last.forgotten * 100, 1) }), detail: L('Questions that have nothing to do with tickets get worse answers than before. That is **catastrophic forgetting**, here in a mild form because only an adapter was trained.', 'Những câu hỏi không liên quan tới ticket nhận câu trả lời kém hơn trước. Đó là **catastrophic forgetting** (quên thảm hoạ), ở đây còn nhẹ vì chỉ huấn luyện adapter.') });
  t.phase(undefined);
  return t.build({ ok: false, code: 'overfitted', summary: say('The best model came after epoch {e}. The seven passes after that improved only the memory of the training examples.', 'Mô hình tốt nhất xuất hiện sau epoch {e}. Những lượt sau đó chỉ cải thiện trí nhớ về các ví dụ huấn luyện.', { e: best.epoch }) }, { best: best.epoch, bestTruth: best.truth, lastTruth: last.truth });
}
