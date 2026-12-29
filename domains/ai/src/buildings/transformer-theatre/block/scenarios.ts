import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { COLUMNS, handmade, HONEST, pass, WORDS, type Column, type Pass, type Setup, type Word } from './handmade';

/** Visualization: a sentence through one block, with and without the mask, with and without positions. All numbers come from the model in `handmade.ts`. */

const NODES: TraceNode[] = [
  { id: 'text', kind: 'user', label: L('Sentence', 'Câu'), caption: L('four words', 'bốn từ'), position: { x: 0, y: 170 } },
  { id: 'embed', kind: 'stage', label: L('Embedding', 'Embedding'), caption: L('word + place', 'từ + vị trí'), position: { x: 190, y: 170 } },
  { id: 'stream', kind: 'storage', label: L('Residual stream', 'Residual stream'), caption: L('4 rows × 12 numbers', '4 hàng × 12 số'), position: { x: 410, y: 170 } },
  { id: 'head1', kind: 'process', label: L('Head 1', 'Head 1'), caption: L('who came first?', 'ai đứng trước?'), position: { x: 310, y: 20 } },
  { id: 'head2', kind: 'process', label: L('Head 2', 'Head 2'), caption: L('what is beside me?', 'cạnh tôi là gì?'), position: { x: 510, y: 20 } },
  { id: 'mlp', kind: 'process', label: L('MLP', 'MLP'), caption: L('5 neurons in use', '5 nơ-ron được dùng'), position: { x: 410, y: 320 } },
  { id: 'out', kind: 'model', label: L('Next word', 'Từ kế tiếp'), caption: L('scores → chances', 'điểm → xác suất'), position: { x: 640, y: 170 } },
];

const LINKS: TraceLink[] = [
  { id: 'text-embed', a: 'text', b: 'embed', logical: true },
  { id: 'embed-stream', a: 'embed', b: 'stream', logical: true },
  { id: 'stream-head1', a: 'stream', b: 'head1', logical: true },
  { id: 'stream-head2', a: 'stream', b: 'head2', logical: true },
  { id: 'stream-mlp', a: 'stream', b: 'mlp', logical: true },
  { id: 'stream-out', a: 'stream', b: 'out', logical: true },
];
const LANES = ['text', 'embed', 'stream', 'head1', 'head2', 'mlp', 'out'];

const WORD: Record<Word, LocalizedText> = { cat: L('cat', 'mèo'), dog: L('dog', 'chó'), sees: L('sees', 'thấy'), '?': L('?', '?') };
const COLUMN: Record<Column, LocalizedText> = {
  ...WORD,
  cos: L('place cos', 'vị trí cos'),
  sin: L('place sin', 'vị trí sin'),
  first: L('first animal', 'con đứng trước'),
  after: L('after a verb', 'sau động từ'),
  'next cat': L('next: cat', 'tiếp: mèo'),
  'next dog': L('next: dog', 'tiếp: chó'),
  'next sees': L('next: sees', 'tiếp: thấy'),
  'next ?': L('next: ?', 'tiếp: ?'),
};

const join = (words: readonly Word[]): LocalizedText => L(words.map((word) => WORD[word].en).join(' '), words.map((word) => WORD[word].vi).join(' '));
const two = (value: number): LocalizedText => (Math.abs(value) < 0.005 ? num(0) : num(value, 2));
const percent = (share: number): LocalizedText => say('{n}%', '{n}%', { n: num(share * 100, share > 0.995 && share < 1 ? 1 : 0) });

/** Some columns of the stream, one table column per word. */
function streamPanel(id: string, title: LocalizedText, words: readonly Word[], rows: number[][], columns: readonly Column[]): StatePanel {
  return {
    id,
    nodeId: 'stream',
    title,
    columns: ['', ...words.map((word) => WORD[word])],
    rows: columns.map((column) => [COLUMN[column], ...rows.map((row) => two(row[COLUMNS.indexOf(column)]))]),
  };
}

function weightsPanel(head: number, run: Pass): StatePanel {
  return {
    id: `weights-${head}`,
    nodeId: `head${head + 1}`,
    title: say('Head {n}: who looks at whom', 'Head {n}: ai nhìn ai', { n: head + 1 }),
    columns: [L('reads ↓ from →', 'đọc ↓ từ →'), ...run.words.map((word) => WORD[word])],
    rows: run.weights[head].map((row, t) => [WORD[run.words[t]], ...row.map(two)]),
  };
}

function chancesPanel(run: Pass): StatePanel {
  return {
    id: 'chances',
    nodeId: 'out',
    title: L('Chance of the next word', 'Xác suất của từ kế tiếp'),
    columns: [L('after', 'sau từ'), ...WORDS.map((word) => WORD[word])],
    rows: run.chances.map((row, t) => [WORD[run.words[t]], ...row.map(percent)]),
  };
}

function start(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id, title, nodes: NODES, links: LINKS, lanes: LANES });
}

/** Text in, embedding, and the first state of the stream. */
function embed(t: TraceBuilder, run: Pass, positions: boolean): void {
  t.phase(L('Embedding', 'Embedding'));
  t.hop('text', 'embed', { title: say('“{s}”', '“{s}”', { s: join(run.words) }), detail: L('Each word is a number in a vocabulary of four. The table of embeddings turns it into a row of twelve numbers.', 'Mỗi từ là một con số trong bộ từ vựng gồm bốn từ. Bảng embedding đổi nó thành một hàng mười hai số.') });
  t.hop('embed', 'stream', {
    title: positions ? L('Word plus place', 'Từ cộng vị trí') : L('Words, no places', 'Có từ, không có vị trí'),
    detail: positions
      ? L('A 1 marks which word it is. Two more columns hold the place in the sentence as a point on a circle, 60 degrees further with each word. The other six columns are still empty: they are room for what the block finds out.', 'Số 1 cho biết đó là từ nào. Hai cột nữa giữ vị trí trong câu dưới dạng một điểm trên vòng tròn, mỗi từ xa thêm 60 độ. Sáu cột còn lại đang trống: đó là chỗ cho những gì block này tìm ra.')
      : L('A 1 marks which word it is. The two columns for the place stay at zero, so the row of a word looks the same wherever the word stands.', 'Số 1 cho biết đó là từ nào. Hai cột vị trí bằng không, nên hàng của một từ trông giống nhau dù từ đó đứng ở đâu.'),
    state: [streamPanel('embedded', L('The stream at the start', 'Stream lúc đầu'), run.words, run.embedded, ['cat', 'dog', 'sees', '?', 'cos', 'sin'])],
  });
}

function finish(t: TraceBuilder, run: Pass): void {
  t.phase(L('Prediction', 'Dự đoán'));
  t.hop('stream', 'out', {
    title: L('Unembedding and softmax', 'Unembedding và softmax'),
    detail: L('The last matrix reads the four voting columns and gives each word of the vocabulary a score. Softmax turns the scores of each row into chances. Every row is a prediction of its own, for the word after it.', 'Ma trận cuối đọc bốn cột bỏ phiếu và cho mỗi từ trong bộ từ vựng một điểm số. Softmax đổi điểm của từng hàng thành xác suất. Mỗi hàng là một dự đoán riêng, cho từ đứng sau nó.'),
    state: [chancesPanel(run)],
  });
}

export function oneSentence(): Trace {
  const words: Word[] = ['cat', 'sees', 'dog', '?'];
  const run = pass(handmade(HONEST), words);
  const t = start('ai-block-sentence', L('One sentence through one block', 'Một câu đi qua một block'));
  embed(t, run, true);

  t.phase(L('Attention', 'Attention'));
  t.hop('stream', 'head1', {
    title: L('Head 1 compares queries with keys', 'Head 1 so query với key'),
    detail: say(
      'Only the question mark has a query here: an animal, close to the start. The key of “cat” fits best, so it gets {w} of the attention. The other words have an empty query and spread theirs evenly over what they may see.',
      'Ở đây chỉ dấu hỏi có query: một con vật, gần đầu câu. Key của “mèo” khớp nhất nên nhận {w} attention. Các từ khác có query rỗng và chia đều attention cho những gì chúng được phép thấy.',
      { w: percent(run.weights[0][3][0]) },
    ),
    state: [weightsPanel(0, run)],
  });
  t.hop('head1', 'stream', {
    title: L('It adds what it brought back', 'Nó cộng thêm thứ mang về'),
    detail: L('The value of “cat” is +1, that of “dog” is -1. The weighted sum is added to one empty column. Nothing in the stream is overwritten: the row of the question mark still says “?” and now also “the first animal was a cat”.', 'Value của “mèo” là +1, của “chó” là -1. Tổng có trọng số được cộng vào một cột trống. Không gì trong stream bị ghi đè: hàng của dấu hỏi vẫn ghi “?” và giờ ghi thêm “con đứng trước là mèo”.'),
    state: [streamPanel('after-head1', L('New in the stream', 'Phần mới trong stream'), words, run.stream, ['first'])],
  });
  t.hop('stream', 'head2', {
    title: L('Head 2 looks one place back', 'Head 2 nhìn lùi một chỗ'),
    detail: say(
      'Its query is the reader’s own place, turned back by 60 degrees. So “dog” looks at “sees” with {w}. The zeros above the diagonal are the causal mask: no word may look at a later one.',
      'Query của nó là vị trí của chính người đọc, xoay lùi 60 độ. Vì vậy “chó” nhìn “thấy” với {w}. Các số không phía trên đường chéo là causal mask: không từ nào được nhìn từ đứng sau.',
      { w: percent(run.weights[1][2][1]) },
    ),
    state: [weightsPanel(1, run)],
  });
  t.hop('head2', 'stream', {
    title: L('“I stand after a verb”', '“Tôi đứng sau động từ”'),
    detail: L('Only “dog” gets a large number: the word before it is “sees”. The first word has nobody before it and looks at itself. Both heads worked at the same time and could not see each other’s result; a second block could.', 'Chỉ “chó” nhận con số lớn: từ đứng trước nó là “thấy”. Từ đầu tiên không có ai phía trước nên nhìn chính mình. Hai head làm việc cùng lúc và không thấy kết quả của nhau; block thứ hai thì có thể.'),
    state: [streamPanel('after-head2', L('New in the stream', 'Phần mới trong stream'), words, run.stream, ['first', 'after'])],
  });

  t.phase(L('MLP', 'MLP'));
  t.hop('stream', 'mlp', {
    title: L('Each row goes through the MLP alone', 'Mỗi hàng đi qua MLP một mình'),
    detail: L('Attention moves information between words; the MLP combines what one row has collected. Neuron 1 fires for an animal that is not after a verb, neuron 2 for a word after a verb, neuron 3 for the verb, neurons 4 and 5 for a question whose first animal is a cat or a dog.', 'Attention chuyển thông tin giữa các từ; MLP kết hợp những gì một hàng đã gom được. Nơ-ron 1 bật với con vật không đứng sau động từ, nơ-ron 2 với từ đứng sau động từ, nơ-ron 3 với động từ, nơ-ron 4 và 5 với câu hỏi mà con đứng trước là mèo hoặc chó.'),
    state: [
      {
        id: 'neurons',
        nodeId: 'mlp',
        title: L('Neurons after ReLU', 'Nơ-ron sau ReLU'),
        columns: ['', ...words.map((word) => WORD[word])],
        rows: [0, 1, 2, 3, 4].map((neuron) => [say('neuron {n}', 'nơ-ron {n}', { n: neuron + 1 }), ...run.hidden.map((row) => two(row[neuron]))]),
      },
    ],
  });
  t.hop('mlp', 'stream', {
    title: L('It writes votes', 'Nó ghi các lá phiếu'),
    detail: L('Each neuron that fired adds to the columns that vote for a next word. ReLU matters here: without it the MLP would be one more linear step, and no linear step can say “the first animal counts, but only on the row of the question mark”.', 'Mỗi nơ-ron đã bật cộng vào các cột bỏ phiếu cho từ kế tiếp. ReLU quan trọng ở đây: không có nó, MLP chỉ là thêm một phép tuyến tính, mà không phép tuyến tính nào nói được “con đứng trước có giá trị, nhưng chỉ ở hàng của dấu hỏi”.'),
    state: [streamPanel('after-mlp', L('The votes', 'Các lá phiếu'), words, run.stream, ['next cat', 'next dog', 'next sees', 'next ?'])],
  });
  finish(t, run);
  const [, verb, , ask] = run.chances;
  return t.build(
    {
      ok: true,
      code: 'answered',
      summary: say(
        'After “?” the block says “cat” with {a}. After “sees” it gives cat and dog {b} each, and that is the best anyone can do: nothing in the text tells which animal comes next.',
        'Sau “?” block này nói “mèo” với {a}. Sau “thấy” nó cho mèo và chó mỗi con {b}, và không ai làm tốt hơn được: trong văn bản không có gì cho biết con vật nào sẽ tới.',
        { a: percent(ask[0]), b: percent(verb[0]) },
      ),
    },
    { answer: ask[0], split: verb[0] },
  );
}

/** Mean loss over the first three words, whose successors are known from the sentence itself. */
export function meanLoss(run: Pass): number {
  const next = run.words.slice(1);
  return next.reduce((sum, word, t) => sum - Math.log(run.chances[t][WORDS.indexOf(word)]), 0) / next.length;
}

/** Lets a model write: always its favourite word. */
export function write(setup: Setup, prompt: readonly Word[], count: number): Word[] {
  const gpt = handmade(setup);
  const words = [...prompt];
  for (let i = 0; i < count; i++) {
    const last = pass(gpt, words).chances[words.length - 1];
    words.push(WORDS[last.indexOf(Math.max(...last))]);
  }
  return words;
}

export function withoutMask(): Trace {
  const words: Word[] = ['cat', 'sees', 'dog', '?'];
  const honest = pass(handmade(HONEST), words);
  const setup: Setup = { second: 'peek', causal: false, positions: true };
  const run = pass(handmade(setup), words);
  const prompt: Word[] = ['cat', 'sees'];
  const written = write(setup, prompt, 2);
  const alone = pass(handmade(setup), prompt);
  const t = start('ai-block-no-mask', L('The same block without the mask', 'Vẫn block đó, không có mask'));
  embed(t, run, true);
  t.phase(L('Training', 'Huấn luyện'));
  t.hop('stream', 'head2', {
    title: L('Head 2 has learned to look ahead', 'Head 2 đã học cách nhìn trước'),
    detail: say(
      'Training rewards whatever makes the next word likely. Without a mask the next word is in plain sight, so the easiest thing to learn is to turn the query forwards. “sees” now looks at “dog” with {w}.',
      'Huấn luyện thưởng cho bất cứ thứ gì làm từ kế tiếp có xác suất cao. Không có mask thì từ kế tiếp nằm ngay trước mắt, nên điều dễ học nhất là xoay query về phía trước. “thấy” giờ nhìn “chó” với {w}.',
      { w: percent(run.weights[1][1][2]) },
    ),
    status: 'error',
    state: [weightsPanel(1, run)],
  });
  t.hop('head2', 'stream', {
    title: L('It copies the solution', 'Nó chép lời giải'),
    detail: L('The value is simply which word it was, and it goes straight into the voting columns. The MLP is not needed for this.', 'Value chỉ đơn giản là từ đó là từ nào, và đi thẳng vào các cột bỏ phiếu. Việc này chẳng cần tới MLP.'),
    state: [streamPanel('peeked', L('The votes', 'Các lá phiếu'), words, run.stream, ['next cat', 'next dog', 'next sees', 'next ?'])],
  });
  t.hop('stream', 'out', {
    title: L('A wonderful loss', 'Một loss tuyệt vời'),
    detail: say(
      'Mean loss over the first three words: {peek}, against {honest} for the honest block. After “sees” it is {p} sure of “dog”. No honest model can be: the text up to there does not say so.',
      'Loss trung bình trên ba từ đầu: {peek}, so với {honest} của block trung thực. Sau “thấy” nó chắc chắn {p} là “chó”. Không mô hình trung thực nào chắc được như thế: phần văn bản tới đó chưa nói gì.',
      { peek: num(meanLoss(run), 3), honest: num(meanLoss(honest), 3), p: percent(run.chances[1][1]) },
    ),
    status: 'success',
    state: [chancesPanel(run)],
  });
  t.phase(L('Writing', 'Khi viết'));
  t.hop('text', 'embed', {
    title: say('It has to continue “{s}”', 'Nó phải viết tiếp “{s}”', { s: join(prompt) }),
    detail: L('Now the next word does not exist yet. That is the situation the model is built for, and the one it has never practised.', 'Giờ thì từ kế tiếp chưa tồn tại. Đó là tình huống mà mô hình được làm ra để xử lý, và là tình huống nó chưa từng luyện.'),
  });
  t.hop('embed', 'stream', { title: L('Two rows only', 'Chỉ có hai hàng'), detail: L('The stream is shorter than in training: nothing stands after “sees”.', 'Stream ngắn hơn lúc huấn luyện: không có gì đứng sau “thấy”.') });
  t.hop('stream', 'head2', {
    title: L('Nothing to look at', 'Không có gì để nhìn'),
    detail: say('The place ahead is empty, and softmax must give its weight to somebody. {w} goes to the nearest place there is, the word itself.', 'Chỗ phía trước trống không, mà softmax phải trao trọng số cho ai đó. {w} rơi vào chỗ gần nhất đang có, chính là từ đó.', { w: percent(alone.weights[1][1][1]) }),
    status: 'error',
    state: [weightsPanel(1, alone)],
  });
  t.hop('head2', 'stream', { title: L('It copies itself', 'Nó chép chính mình'), detail: L('The copying machine works as well as in training. It only copies the wrong thing.', 'Cỗ máy chép vẫn chạy tốt như lúc huấn luyện. Chỉ là nó chép nhầm thứ.') });
  t.hop('stream', 'out', { title: say('It writes “{s}”', 'Nó viết “{s}”', { s: join(written) }), detail: L('And so on, for as long as you let it.', 'Và cứ thế, bao lâu tuỳ bạn.'), status: 'error', state: [chancesPanel(alone)] });
  return t.build(
    {
      ok: false,
      code: 'leak',
      summary: say(
        'Loss {peek} in training, “{s}” in use. Validation would not have warned anyone, because it has the same leak. A causal mask sets the weights of later words to zero, so there is nothing to copy.',
        'Loss {peek} khi huấn luyện, “{s}” khi dùng. Validation cũng không cảnh báo được ai, vì nó rò rỉ y như vậy. Causal mask đặt trọng số của các từ đứng sau bằng không, nên chẳng có gì để chép.',
        { peek: num(meanLoss(run), 3), s: join(written) },
      ),
    },
    { loss: meanLoss(run), honest: meanLoss(honest) },
  );
}

export function withoutPositions(): Trace {
  const orders: Word[][] = [['cat', 'sees', 'dog', '?'], ['dog', 'sees', 'cat', '?']];
  const setup: Setup = { ...HONEST, positions: false };
  const gpt = handmade(setup);
  const runs = orders.map((words) => pass(gpt, words));
  const t = start('ai-block-no-positions', L('The same block without positions', 'Vẫn block đó, không có vị trí'));
  runs.forEach((run) => {
    embed(t, run, false);
    t.phase(L('Attention', 'Attention'));
    t.hop('stream', 'head1', {
      title: L('Two animals, two equal keys', 'Hai con vật, hai key bằng nhau'),
      detail: say(
        'The question mark still asks for an animal near the start. But the keys no longer say where a word stands, so both animals fit equally well: {a} and {b}.',
        'Dấu hỏi vẫn hỏi con vật ở gần đầu câu. Nhưng key không còn cho biết từ đứng ở đâu, nên hai con vật khớp như nhau: {a} và {b}.',
        { a: percent(run.weights[0][3][0]), b: percent(run.weights[0][3][2]) },
      ),
      status: 'error',
      state: [weightsPanel(0, run)],
    });
    t.hop('head1', 'stream', {
      title: L('Plus one, minus one', 'Cộng một, trừ một'),
      detail: L('The values +1 and -1 cancel out. What the question mark receives is zero, whichever animal stood first.', 'Hai value +1 và -1 triệt tiêu nhau. Thứ dấu hỏi nhận được là số không, dù con nào đứng trước.'),
      state: [streamPanel('cancelled', L('New in the stream', 'Phần mới trong stream'), run.words, run.stream, ['first'])],
    });
    finish(t, run);
  });
  const [first, second] = runs.map((run) => run.chances[3]);
  return t.build(
    {
      ok: false,
      code: 'no-order',
      summary: say(
        'Both sentences end in the same row of chances: {a} for the cat, {b} for the dog, and the difference between the two sentences is {d}. Attention by itself sees a bag of words. The order has to come from the positions.',
        'Cả hai câu kết thúc bằng cùng một hàng xác suất: {a} cho mèo, {b} cho chó, và chênh lệch giữa hai câu là {d}. Bản thân attention chỉ thấy một túi từ. Thứ tự phải tới từ vị trí.',
        { a: percent(first[0]), b: percent(first[1]), d: num(Math.max(...first.map((p, i) => Math.abs(p - second[i])))) },
      ),
    },
    { gap: Math.max(...first.map((p, i) => Math.abs(p - second[i]))) },
  );
}
