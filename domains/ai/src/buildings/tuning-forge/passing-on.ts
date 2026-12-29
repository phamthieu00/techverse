import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { softmax } from './engine/router';
import { loraParameters, PARAMETERS } from './tuning';

/**
 * Visualization: what a student model gets from its teacher, how a heap of generated tickets
 * becomes a training set, and what happens to an adapter after the training.
 */

const NODES: TraceNode[] = [
  { id: 'tickets', kind: 'storage', label: L('Real tickets', 'Ticket thật'), caption: L('without labels', 'chưa có nhãn'), position: { x: 0, y: 40 } },
  { id: 'teacher', kind: 'model', label: L('Teacher', 'Mô hình thầy'), caption: L('70 billion numbers', '70 tỷ con số'), position: { x: 260, y: 40 } },
  { id: 'filter', kind: 'process', label: L('Filters', 'Bộ lọc'), caption: L('plain programs', 'chương trình bình thường'), position: { x: 520, y: 40 } },
  { id: 'judge', kind: 'model', label: L('Second model', 'Mô hình thứ hai'), caption: L('labels again, blind', 'gán nhãn lại, không xem nhãn cũ'), position: { x: 780, y: 40 } },
  { id: 'people', kind: 'user', label: L('Two experts', 'Hai chuyên gia'), position: { x: 780, y: 240 } },
  { id: 'exam', kind: 'storage', label: L('Test set', 'Tập test'), caption: L('locked away', 'được cất riêng'), position: { x: 520, y: 400 } },
  { id: 'train', kind: 'process', label: L('Training', 'Huấn luyện'), position: { x: 520, y: 240 } },
  { id: 'student', kind: 'model', label: L('Student', 'Mô hình trò'), caption: L('7 billion numbers', '7 tỷ con số'), position: { x: 260, y: 240 } },
  { id: 'base', kind: 'model', label: L('Base model', 'Mô hình gốc'), caption: L('version 1', 'phiên bản 1'), position: { x: 260, y: 40 } },
  { id: 'shelf', kind: 'storage', label: L('Adapter shelf', 'Kệ adapter'), caption: L('one file per customer', 'mỗi khách một file'), position: { x: 520, y: 40 } },
  { id: 'server', kind: 'server', label: L('Model server', 'Server mô hình'), position: { x: 260, y: 240 } },
  { id: 'customers', kind: 'user', label: L('Twenty customers', 'Hai mươi khách hàng'), position: { x: 0, y: 240 } },
  { id: 'next', kind: 'model', label: L('Base model', 'Mô hình gốc'), caption: L('version 2', 'phiên bản 2'), position: { x: 0, y: 40 } },
];

const LINKS: TraceLink[] = [
  { id: 'tickets-teacher', a: 'tickets', b: 'teacher' },
  { id: 'teacher-filter', a: 'teacher', b: 'filter' },
  { id: 'teacher-train', a: 'teacher', b: 'train' },
  { id: 'filter-judge', a: 'filter', b: 'judge' },
  { id: 'judge-people', a: 'judge', b: 'people' },
  { id: 'people-train', a: 'people', b: 'train' },
  { id: 'filter-exam', a: 'filter', b: 'exam', logical: true },
  { id: 'train-student', a: 'train', b: 'student' },
  { id: 'base-server', a: 'base', b: 'server' },
  { id: 'shelf-server', a: 'shelf', b: 'server' },
  { id: 'customers-server', a: 'customers', b: 'server' },
  { id: 'next-server', a: 'next', b: 'server' },
];

const stage = (id: string, title: LocalizedText, used: string[]) => {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
};

const percent = (share: number, digits = 0): LocalizedText => {
  const value = num(share * 100, digits);
  return { en: `${value.en}%`, vi: `${value.vi}%` };
};

// --- Distillation ------------------------------------------------------------------

const DESKS = [L('Damage', 'Hàng hỏng'), L('Refund', 'Hoàn tiền'), L('Delivery', 'Giao hàng'), L('Login', 'Đăng nhập')];
/** What the teacher gives the desks for “My lamp arrived broken. I want my money back.” before the softmax. */
export const TEACHER = [3, 2.2, 0.2, -2] as const;

/** A higher temperature flattens the distribution and makes the small chances visible. */
export const soften = (logits: readonly number[], temperature: number): number[] => [...softmax(logits.map((value) => value / temperature))];

/** A student that starts without any opinion and takes `steps` steps towards a target, with cross-entropy as its loss. */
export function studentAfter(target: readonly number[], steps: number, rate = 1): number[] {
  const logits = target.map(() => 0);
  for (let step = 0; step < steps; step++) {
    const chances = softmax(logits);
    for (let i = 0; i < logits.length; i++) logits[i] -= rate * (chances[i] - target[i]);
  }
  return [...softmax(logits)];
}

export const STUDENT_STEPS = 60;

export function whatTheTeacherKnows(): Trace {
  const plain = soften(TEACHER, 1);
  const soft = soften(TEACHER, 3);
  const hard = TEACHER.map((_, index) => (index === 0 ? 1 : 0));
  const fromLabel = studentAfter(hard, STUDENT_STEPS);
  const fromTeacher = studentAfter(plain, STUDENT_STEPS);
  const table = (id: string, nodeId: string, title: LocalizedText, columns: [LocalizedText | string, readonly number[]][]): StatePanel => ({
    id,
    nodeId,
    title,
    columns: [L('desk', 'bàn'), ...columns.map(([name]) => name)],
    rows: DESKS.map((desk, index) => [desk, ...columns.map(([, values]) => percent(values[index], 1))]),
  });
  const t = stage('ai-distillation', L('What the teacher knows', 'Điều mô hình thầy biết'), ['tickets', 'teacher', 'train', 'student']);
  t.phase(L('Ask the teacher', 'Hỏi mô hình thầy'));
  t.hop('tickets', 'teacher', { title: L('“My lamp arrived broken. I want my money back.”', '“Đèn tới nơi đã vỡ. Tôi muốn trả lại tiền.”'), detail: L('One of 5,000 real tickets that nobody has labelled. Real questions with answers from a teacher are usually worth more than invented questions.', 'Một trong 5.000 ticket thật chưa ai gán nhãn. Câu hỏi thật kèm câu trả lời của mô hình thầy thường đáng giá hơn câu hỏi bịa ra.') });
  t.local('teacher', {
    title: say('Damage {a}, but also Refund {b}', 'Hàng hỏng {a}, nhưng Hoàn tiền cũng {b}', { a: percent(plain[0]), b: percent(plain[1]) }),
    detail: L('A label would keep only the winner. The distribution also says that this ticket is close to a second desk and has nothing to do with login. That is knowledge about how the desks relate, and it comes free with every answer.', 'Một nhãn chỉ giữ lại bên thắng. Còn phân phối xác suất cho biết thêm rằng ticket này gần với một bàn thứ hai và chẳng liên quan gì tới đăng nhập. Đó là hiểu biết về quan hệ giữa các bàn, và câu trả lời nào cũng kèm sẵn.'),
    state: [table('teacher', 'teacher', L('The teacher on this ticket', 'Mô hình thầy với ticket này'), [[L('as it is', 'nguyên trạng'), plain], [L('temperature 3', 'temperature 3'), soft]])],
  });
  t.phase(L('Teach the student', 'Dạy mô hình trò'));
  t.hop('teacher', 'train', {
    title: L('A target with several right answers', 'Một đích có nhiều đáp án đúng ở mức khác nhau'),
    detail: L('The loss is the same cross-entropy as always, only the target is a distribution instead of a single 1. A **temperature** above 1 flattens teacher and student alike, so that small chances also carry weight.', 'Loss vẫn là cross-entropy như mọi khi, chỉ khác là đích là một phân phối thay vì một số 1 duy nhất. **Temperature** lớn hơn 1 làm phẳng cả thầy lẫn trò, để những xác suất nhỏ cũng có trọng lượng.'),
  });
  t.hop('train', 'student', {
    title: say('After {n} steps on this ticket', 'Sau {n} bước trên ticket này', { n: STUDENT_STEPS }),
    detail: say('Trained on the bare label, the student is {a} sure of Damage and has forgotten that refunds exist. Trained on the distribution, it hesitates where the teacher hesitates.', 'Học từ nhãn trần, mô hình trò chắc chắn {a} là Hàng hỏng và quên luôn chuyện hoàn tiền. Học từ phân phối, nó do dự đúng chỗ mô hình thầy do dự.', { a: percent(fromLabel[0]) }),
    state: [table('student', 'student', L('Two students, same ticket', 'Hai mô hình trò, cùng một ticket'), [[L('from the label', 'học từ nhãn'), fromLabel], [L('from the teacher', 'học từ thầy'), fromTeacher]])],
  });
  t.phase(L('Limits', 'Giới hạn'));
  t.local('student', {
    title: L('A tenth of the size, for one job', 'Nhỏ bằng một phần mười, cho một việc'),
    detail: L('Every token now takes about a tenth of the arithmetic. The student copies the errors of its teacher as faithfully as its insight, and outside these tickets it knows only what it knew before.', 'Mỗi token giờ cần khoảng một phần mười phép tính. Mô hình trò chép lỗi của thầy trung thành như chép hiểu biết, và ngoài những ticket này nó chỉ biết những gì đã biết từ trước.'),
  });
  t.hop('teacher', 'train', {
    title: L('Without access to the probabilities', 'Khi không lấy được xác suất'),
    detail: L('Many services return only text. Then the student is tuned on the written answers, which is ordinary supervised fine-tuning. Several answers per question, sampled and checked, bring back part of the lost information. Check first whether the terms of the teacher allow it.', 'Nhiều dịch vụ chỉ trả về văn bản. Khi đó mô hình trò được tinh chỉnh trên câu trả lời viết ra, tức là supervised fine-tuning thông thường. Lấy nhiều câu trả lời cho mỗi câu hỏi rồi kiểm tra sẽ lấy lại được một phần thông tin đã mất. Trước hết hãy xem điều khoản của mô hình thầy có cho phép không.'),
  });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'distilled', summary: say('The label says Damage. The teacher says Damage {a}, Refund {b}, and the student that heard the second sentence learned more from the same ticket.', 'Nhãn nói Hàng hỏng. Mô hình thầy nói Hàng hỏng {a}, Hoàn tiền {b}, và mô hình trò nghe được câu thứ hai đã học nhiều hơn từ cùng một ticket.', { a: percent(plain[0]), b: percent(plain[1]) }) },
    { teacherRefund: plain[1], labelRefund: fromLabel[1], softRefund: fromTeacher[1] },
  );
}

// --- Synthetic data ------------------------------------------------------------------

/** All runs of three words in a sentence. */
export function shingles(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.slice(2).map((_, index) => words.slice(index, index + 3).join(' ')));
}

/** Jaccard similarity: what two sets share, divided by what they have together. */
export function likeness(a: string, b: string): number {
  const [left, right] = [shingles(a), shingles(b)];
  const shared = [...left].filter((entry) => right.has(entry)).length;
  return shared / (left.size + right.size - shared);
}

export const SAMPLES = {
  first: 'My lamp arrived broken and I would like my money back please',
  twin: 'My lamp arrived broken and I would like my money back thanks',
  cousin: 'The lamp came in pieces, kindly refund it',
} as const;

/** Assumed counts for one batch; the checks are the point, not the yield. */
export const FUNNEL = { written: 1000, malformed: 60, copies: 310, disputed: 95, inTest: 12 } as const;
export const KEPT = FUNNEL.written - FUNNEL.malformed - FUNNEL.copies - FUNNEL.disputed - FUNNEL.inTest;

export function aThousandInvented(): Trace {
  const twin = likeness(SAMPLES.first, SAMPLES.twin);
  const cousin = likeness(SAMPLES.first, SAMPLES.cousin);
  const funnel = (upTo: number): StatePanel => {
    let left: number = FUNNEL.written;
    const rows: [LocalizedText, number][] = [
      [L('written', 'đã viết'), 0],
      [L('broken format', 'sai định dạng'), FUNNEL.malformed],
      [L('near copies', 'gần như trùng'), FUNNEL.copies],
      [L('label disputed', 'nhãn bị tranh cãi'), FUNNEL.disputed],
      [L('also in the test set', 'có trong tập test'), FUNNEL.inTest],
    ];
    return {
      id: `funnel-${upTo}`,
      nodeId: 'filter',
      title: L('What is left', 'Còn lại bao nhiêu'),
      columns: [L('check', 'bước kiểm tra'), L('out', 'loại'), L('left', 'còn')],
      rows: rows.slice(0, upTo).map(([name, out]) => {
        left -= out;
        return [name, String(out), String(left)];
      }),
    };
  };
  const t = stage('ai-synthetic', L('A thousand invented tickets', 'Một nghìn ticket được viết ra'), ['tickets', 'teacher', 'filter', 'judge', 'people', 'exam', 'train']);
  t.phase(L('Write', 'Viết'));
  t.hop('tickets', 'teacher', { title: L('Thirty real tickets as seeds', 'Ba mươi ticket thật làm hạt giống'), detail: L('A bare “write 1,000 tickets” brings a thousand polite sentences of the same length. Variety has to be ordered: who writes, in what mood, about which product, with which mistakes, how long.', 'Chỉ bảo “hãy viết 1.000 ticket” thì nhận về một nghìn câu lịch sự dài như nhau. Muốn đa dạng thì phải đặt hàng: ai viết, tâm trạng ra sao, về sản phẩm nào, mắc lỗi gì, dài bao nhiêu.') });
  t.hop('teacher', 'filter', { title: say('{n} tickets with labels', '{n} ticket kèm nhãn', { n: num(FUNNEL.written) }), detail: L('First the cheap checks: does it parse, is the label one that exists, is a field empty.', 'Trước hết là những phép kiểm tra rẻ: có đọc được đúng định dạng không, nhãn có tồn tại không, có trường nào trống không.'), state: [funnel(2)] });
  t.phase(L('Sort out', 'Loại bỏ'));
  t.local('filter', {
    title: say('Two sentences, {p} the same', 'Hai câu, giống nhau {p}', { p: percent(twin) }),
    detail: say('Cut both into runs of three words and compare what they share. “{a}” and the same sentence ending in “thanks” score {p}. Above a limit such as 70% only one stays.', 'Cắt cả hai thành từng cụm ba từ và so phần chung. “{a}” và chính câu ấy nhưng kết thúc bằng “thanks” đạt {p}. Vượt một ngưỡng, chẳng hạn 70%, thì chỉ giữ một câu.', { a: SAMPLES.first, p: percent(twin) }),
    state: [
      funnel(3),
      { id: 'likeness', nodeId: 'filter', title: L('Shared runs of three words', 'Phần chung theo cụm ba từ'), rows: [{ label: L('with “… thanks”', 'với “… thanks”'), value: percent(twin) }, { label: L('with “came in pieces, kindly refund it”', 'với “came in pieces, kindly refund it”'), value: percent(cousin) }] },
    ],
  });
  t.local('filter', { title: L('Same meaning, no shared words', 'Cùng nghĩa, không chung chữ nào'), detail: L('The third sentence says the same in other words and passes. Here that is welcome: different words for one meaning are what the student should learn. To find copies in meaning, compare embeddings instead.', 'Câu thứ ba nói cùng ý bằng chữ khác và được giữ lại. Ở đây điều đó đáng mừng: nhiều cách nói cho một ý chính là thứ mô hình trò cần học. Muốn tìm bản trùng về nghĩa thì so embedding.') });
  t.hop('filter', 'judge', { title: L('A second model labels again', 'Một mô hình thứ hai gán nhãn lại'), detail: L('It does not see the first label. Where the two disagree, the ticket is ambiguous or wrong. Two models from one family tend to share their mistakes, so agreement is a filter and no proof.', 'Nó không thấy nhãn đầu. Chỗ nào hai bên khác nhau, ticket đó mơ hồ hoặc sai. Hai mô hình cùng họ thường mắc lỗi giống nhau, nên đồng thuận chỉ là bộ lọc chứ không phải bằng chứng.'), state: [funnel(4)] });
  t.hop('filter', 'exam', { title: say('{n} tickets are also in the test set', '{n} ticket có trong tập test', { n: FUNNEL.inTest }), detail: L('Some of the thirty seeds came from there, and the teacher repeated them almost word for word. In training they would lift the score without teaching anything. The training side loses them, never the test side.', 'Vài hạt giống trong ba mươi cái lấy từ đó, và mô hình thầy lặp lại chúng gần như nguyên văn. Nếu để trong huấn luyện, chúng sẽ nâng điểm mà chẳng dạy được gì. Bên phải bỏ chúng là tập huấn luyện, không bao giờ là tập test.'), state: [funnel(5)] });
  t.phase(L('Read', 'Đọc'));
  t.hop('judge', 'people', { title: L('Two people read a hundred of them', 'Hai người đọc một trăm cái'), detail: L('Drawn at random from what is left. Four are wrong, so about 4% of the rest will be wrong as well, give or take a few points. Whether that is acceptable is decided before looking.', 'Rút ngẫu nhiên từ phần còn lại. Bốn cái sai, vậy phần còn lại cũng sai khoảng 4%, xê dịch vài điểm. Mức đó có chấp nhận được không phải quyết định từ trước khi xem.') });
  t.hop('people', 'train', { status: 'success', title: say('{n} go into the training, beside real ones', '{n} ticket vào huấn luyện, bên cạnh ticket thật', { n: KEPT }), detail: L('Marked as synthetic, so that their share can be changed later and their effect measured. The test set stays entirely real.', 'Chúng được đánh dấu là tổng hợp, để sau này đổi được tỷ lệ và đo được tác dụng. Tập test vẫn hoàn toàn là dữ liệu thật.') });
  t.phase(undefined);
  return t.build({ ok: true, code: 'filtered', summary: say('{n} written, {k} kept. Generated text is raw material, and the filters are most of the work.', 'Viết {n}, giữ {k}. Văn bản sinh ra chỉ là nguyên liệu thô, và phần lớn công việc nằm ở bộ lọc.', { n: num(FUNNEL.written), k: KEPT }) }, { kept: KEPT, twin, cousin });
}

// --- After the training -----------------------------------------------------------------

export const CUSTOMERS = 20;
const RANK = 16;
const BYTES = 2;

export function storage() {
  const base = (PARAMETERS * BYTES) / 1e9;
  const adapter = (loraParameters(RANK) * BYTES) / 1e9;
  return { base, adapter, merged: CUSTOMERS * base, beside: base + CUSTOMERS * adapter };
}

export function mergeOrLoad(): Trace {
  const { base, adapter, merged, beside } = storage();
  const gb = (value: number, digits = 0): LocalizedText => ({ en: `${num(value, digits).en} GB`, vi: `${num(value, digits).vi} GB` });
  const t = stage('ai-adapters-served', L('Merge or load beside', 'Gộp vào hay nạp bên cạnh'), ['base', 'shelf', 'server', 'customers', 'next']);
  t.phase(L('One model for each', 'Mỗi khách một mô hình'));
  t.hop('base', 'server', {
    title: L('Merge: add the correction for good', 'Gộp: cộng hẳn phần hiệu chỉnh vào'),
    detail: L('The product of the two thin matrices has the size of the large one, so it can simply be added to it. The merged model answers as fast as the base, and the answers are the same as with the adapter beside it, up to rounding.', 'Tích của hai ma trận mỏng có kích thước đúng bằng ma trận lớn, nên cứ thế cộng vào. Mô hình đã gộp trả lời nhanh như mô hình gốc, và câu trả lời giống như khi để adapter bên cạnh, chỉ lệch phần làm tròn.'),
  });
  t.local('server', { status: 'error', title: say('{n} customers, {g} of weights', '{n} khách hàng, {g} trọng số', { n: CUSTOMERS, g: gb(merged) }), detail: say('Every merged model is a complete copy of {g}. Most of them wait for work most of the day.', 'Mỗi mô hình đã gộp là một bản sao đầy đủ {g}. Phần lớn chúng ngồi chờ việc gần hết ngày.', { g: gb(base) }) });
  t.phase(L('One model for all', 'Một mô hình cho tất cả'));
  t.hop('shelf', 'server', {
    title: say('{n} adapters of {m} MB each', '{n} adapter, mỗi cái {m} MB', { n: CUSTOMERS, m: num(adapter * 1000) }),
    detail: L('Rank 16 in 16-bit numbers. All of them fit beside a single base model.', 'Rank 16 với số 16 bit. Tất cả nằm vừa bên cạnh một mô hình gốc duy nhất.'),
    state: [{ id: 'memory', nodeId: 'server', title: L('Weights in GPU memory', 'Trọng số trong bộ nhớ GPU'), rows: [{ label: L('twenty merged models', 'hai mươi mô hình đã gộp'), value: gb(merged) }, { label: L('one base, twenty adapters', 'một mô hình gốc, hai mươi adapter'), value: gb(beside, 1), changed: true }] }],
  });
  t.hop('customers', 'server', { status: 'success', title: L('Requests of different customers in one batch', 'Yêu cầu của nhiều khách trong cùng một batch'), detail: L('The large matrix is applied once for all of them, the small ones row by row, each request with its own. That costs a little extra arithmetic. Merging pays off for one adapter that is always busy.', 'Ma trận lớn áp dụng một lần cho tất cả, các ma trận nhỏ áp dụng từng hàng, yêu cầu nào dùng adapter của yêu cầu đó. Cách này tốn thêm chút phép tính. Gộp thì đáng khi chỉ có một adapter và nó luôn bận.') });
  t.phase(L('A new base model', 'Mô hình gốc mới'));
  t.hop('next', 'server', { title: L('Version 2 has the same shape', 'Phiên bản 2 có cùng hình dạng'), detail: L('Same number of layers, same sizes, better weights. Somebody replaces the file.', 'Cùng số lớp, cùng kích thước, trọng số tốt hơn. Có người thay file.') });
  t.hop('shelf', 'server', { status: 'error', title: L('The adapters load without a complaint', 'Các adapter nạp vào mà không báo lỗi gì'), detail: L('The sizes fit, so no program objects. But each adapter is a correction to the numbers of version 1, and added to other numbers it corrects nothing in particular. The answers get worse, quietly.', 'Kích thước khớp nên không chương trình nào phản đối. Nhưng mỗi adapter là phần hiệu chỉnh cho các con số của phiên bản 1, cộng vào những con số khác thì nó chẳng hiệu chỉnh gì cho đúng. Câu trả lời kém đi, trong im lặng.') });
  t.local('shelf', { title: L('What belongs next to every adapter', 'Thứ phải đi kèm mỗi adapter'), detail: L('The exact version of its base, best as a checksum that the server compares when loading. Then the template, the data version, and the test results, so that it can be trained again on version 2.', 'Phiên bản chính xác của mô hình gốc, tốt nhất là một checksum để server so khi nạp. Rồi template, phiên bản dữ liệu và kết quả kiểm thử, để có thể huấn luyện lại trên phiên bản 2.') });
  t.phase(undefined);
  return t.build({ ok: false, code: 'wrong-base', summary: say('Adapters turn {a} into {b}. They belong to one base model, and only a check at loading time notices when it is the wrong one.', 'Adapter biến {a} thành {b}. Chúng thuộc về đúng một mô hình gốc, và chỉ phép kiểm tra lúc nạp mới phát hiện khi gặp nhầm mô hình.', { a: gb(merged), b: gb(beside, 1) }) }, { merged, beside });
}
