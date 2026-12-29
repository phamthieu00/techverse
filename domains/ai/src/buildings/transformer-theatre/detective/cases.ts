import { L, type LocalizedText } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { SOUND, type Report, type TrainingSpec } from '../gpt/trainer';

/** The challenge: three training scripts with one mistake each. Every run and every repair is trained for real. */

export type CaseId = 'record' | 'almost' | 'slow';
export const CASE_IDS: readonly CaseId[] = ['record', 'almost', 'slow'];
export type RepairId = 'longer' | 'targets' | 'rate' | 'mask' | 'wider' | 'positions';
export const REPAIR_IDS: readonly RepairId[] = ['longer', 'targets', 'rate', 'mask', 'wider', 'positions'];

export interface Script {
  spec: TrainingSpec;
  rate: number;
  steps: number;
}

const SCRIPT: Script = { spec: SOUND, rate: 0.02, steps: 400 };
/** Phrases a repaired run has to write. A sound script reaches more, a broken one stays far below. */
export const PASS = 12;

/** Every script lets the learning rate fall to a fifth for its last quarter. */
export function rateOf(script: Script, report: Report): number {
  return report.step >= script.steps * 0.75 ? script.rate / 5 : script.rate;
}

export function repaired(script: Script, repair: RepairId): Script {
  const { spec } = script;
  switch (repair) {
    case 'longer':
      return { ...script, steps: script.steps * 2 };
    case 'targets':
      return { ...script, spec: { ...spec, shift: 1 } };
    case 'rate':
      return { ...script, rate: script.rate / 5 };
    case 'mask':
      return { ...script, spec: { ...spec, causal: true } };
    case 'wider':
      return { ...script, spec: { ...spec, width: 48 } };
    case 'positions':
      return { ...script, spec: { ...spec, positions: 'rotary' } };
  }
}

export const REPAIRS: Record<RepairId, LocalizedText> = {
  longer: L('Train for twice as many steps', 'Huấn luyện gấp đôi số bước'),
  targets: L('Make the target of each character the one right after it', 'Lấy ký tự đứng ngay sau làm mục tiêu của mỗi ký tự'),
  rate: L('Use a fifth of the learning rate', 'Dùng một phần năm learning rate'),
  mask: L('Hide all later characters from attention', 'Che mọi ký tự đứng sau khỏi attention'),
  wider: L('Make the model wider: 48 instead of 32', 'Làm mô hình rộng hơn: 48 thay vì 32'),
  positions: L('Give the model rotary positions', 'Cho mô hình vị trí xoay (RoPE)'),
};

export interface CaseFile {
  name: LocalizedText;
  /** What the log of the night says. */
  note: LocalizedText;
  script: Script;
  verdict: Record<RepairId, LocalizedText>;
}

export const CASES: Record<CaseId, CaseFile> = {
  record: {
    name: L('Run 1: a record', 'Lần chạy 1: kỷ lục'),
    note: L('“Best loss we have ever had, and validation agrees. Can we release it?”', '“Loss tốt nhất từ trước tới nay, validation cũng vậy. Phát hành được chưa?”'),
    script: { ...SCRIPT, spec: { ...SOUND, causal: false } },
    verdict: {
      mask: L(
        'That was it. Every character could see the ones after it, so the answer stood among the inputs. The repaired run has a loss about ten times as high, and it writes phrases it has never read. Validation could not warn anyone, because it leaked in the same way. A loss below what the text allows anyone to know is an alarm.',
        'Đúng rồi. Mọi ký tự đều thấy được các ký tự đứng sau, nên đáp án nằm ngay trong đầu vào. Lần chạy đã sửa có loss cao gấp khoảng mười lần, và nó viết được những cụm chưa từng đọc. Validation không cảnh báo được ai vì nó cũng rò rỉ y như vậy. Loss thấp hơn mức mà văn bản cho phép biết trước là một báo động.',
      ),
      targets: L(
        'Nothing changes: the target already was the next character, as the row of the batch shows. If the input were its own target, the model would only ever repeat its last character.',
        'Không có gì thay đổi: mục tiêu vốn đã là ký tự kế tiếp, như hàng dữ liệu trong batch cho thấy. Nếu đầu vào là mục tiêu của chính nó, mô hình sẽ chỉ lặp mãi ký tự cuối cùng.',
      ),
      positions: L(
        'Nothing changes: this model already has rotary positions. Shuffle the earlier characters and its prediction moves, so it does know the order.',
        'Không có gì thay đổi: mô hình này đã có vị trí xoay. Hãy xáo các ký tự phía trước, dự đoán của nó sẽ khác đi, tức là nó có biết thứ tự.',
      ),
      longer: L(
        'Twice the steps gave a still better loss and the same useless text. When training goes perfectly and use fails, the two situations differ in something. What does the model have in training that it lacks when it writes?',
        'Gấp đôi số bước cho loss còn đẹp hơn và văn bản vẫn vô dụng như cũ. Khi huấn luyện hoàn hảo mà dùng thì hỏng, hai tình huống phải khác nhau ở điểm nào đó. Lúc huấn luyện mô hình có gì mà lúc viết nó không có?',
      ),
      rate: L(
        'The curve fell fast and smoothly, so the steps were not too large. With a fifth of the rate the low loss arrives later, and the text is as bad as before.',
        'Đường cong giảm nhanh và mượt, nên bước cập nhật không quá lớn. Với một phần năm learning rate, loss thấp chỉ tới muộn hơn, còn văn bản vẫn tệ như trước.',
      ),
      wider: L(
        'A wider model finds the same shortcut. Its loss is as low, its text as useless. Size is not what separates training from writing here.',
        'Mô hình rộng hơn cũng tìm ra đúng lối tắt đó. Loss vẫn thấp, văn bản vẫn vô dụng. Ở đây kích thước không phải là thứ phân biệt lúc huấn luyện với lúc viết.',
      ),
    },
  },
  almost: {
    name: L('Run 2: almost words', 'Lần chạy 2: gần thành chữ'),
    note: L('“The loss fell, then it stopped falling. The text looks like something, but nobody can read it.”', '“Loss giảm rồi đứng lại. Văn bản trông như có nghĩa, nhưng không ai đọc được.”'),
    script: { ...SCRIPT, spec: { ...SOUND, shift: 2 } },
    verdict: {
      targets: L(
        'That was it. The script was off by one: the target lay two characters ahead. The model learned exactly that, and learned it well. When it wrote, each answer was appended as if it were the next character, so every other letter was missing. The target at position t is the input at position t + 1.',
        'Đúng rồi. Script lệch một vị trí: mục tiêu nằm cách hai ký tự. Mô hình học đúng điều đó, và học khá tốt. Khi viết, mỗi câu trả lời được nối vào như thể nó là ký tự kế tiếp, nên cứ hai chữ cái lại mất một. Mục tiêu ở vị trí t là đầu vào ở vị trí t + 1.',
      ),
      mask: L(
        'Nothing changes: the mask is in place. Change a later character and nothing before it moves. A leak would also have pushed the loss towards zero; this one stopped far above.',
        'Không có gì thay đổi: mask vẫn ở đó. Đổi một ký tự phía sau thì không dự đoán nào phía trước nhúc nhích. Rò rỉ cũng sẽ kéo loss về gần không, còn ở đây nó dừng cao hơn nhiều.',
      ),
      positions: L(
        'Nothing changes: this model already has rotary positions. Shuffle the earlier characters and its prediction moves.',
        'Không có gì thay đổi: mô hình này đã có vị trí xoay. Hãy xáo các ký tự phía trước, dự đoán của nó sẽ khác đi.',
      ),
      longer: L(
        'Twice the steps pushed the training loss a little lower, and the text stayed unreadable. The model has learned its task. Check whether that is the task you meant.',
        'Gấp đôi số bước kéo loss huấn luyện thấp hơn một chút, còn văn bản vẫn không đọc được. Mô hình đã học xong bài của nó. Hãy kiểm tra xem đó có phải bài bạn định giao không.',
      ),
      rate: L(
        'Steps that are too large make a curve jump. This one is calm at the end. With a fifth of the rate it only gets there later and ends a little higher.',
        'Bước cập nhật quá lớn sẽ làm đường cong nhảy lung tung. Đường này yên ổn ở cuối. Với một phần năm learning rate, nó chỉ tới nơi muộn hơn và dừng cao hơn một chút.',
      ),
      wider: L(
        'A wider model gets a slightly lower loss at the same task and writes the same kind of text. More capacity does not help with a task that was set wrongly.',
        'Mô hình rộng hơn đạt loss thấp hơn đôi chút ở đúng bài đó và viết ra cùng một kiểu văn bản. Thêm năng lực không giúp gì khi đề bài đã ra sai.',
      ),
    },
  },
  slow: {
    name: L('Run 3: the slow one', 'Lần chạy 3: kẻ chậm chạp'),
    note: L('“Loss around 1.1 and still going down a little. It probably just needs more time.”', '“Loss khoảng 1,1 và vẫn giảm chút ít. Chắc chỉ cần thêm thời gian.”'),
    script: { ...SCRIPT, spec: { ...SOUND, positions: 'none' } },
    verdict: {
      positions: L(
        'That was it. Without positions, attention gets the characters as a bag: shuffling them changed the prediction by exactly zero, and equal letters always received equal attention. The model still knew the character it was reading, which is why pairs of letters looked right and words did not.',
        'Đúng rồi. Không có vị trí, attention nhận các ký tự như một chiếc túi: xáo chúng lên làm dự đoán thay đổi đúng bằng không, và những chữ cái giống nhau luôn nhận attention bằng nhau. Mô hình vẫn biết ký tự nó đang đọc, vì thế từng cặp chữ cái trông đúng mà cả từ thì không.',
      ),
      mask: L(
        'Nothing changes: the mask is in place. Change a later character and nothing before it moves.',
        'Không có gì thay đổi: mask vẫn ở đó. Đổi một ký tự phía sau thì không dự đoán nào phía trước nhúc nhích.',
      ),
      targets: L(
        'Nothing changes: the target already was the next character, as the row of the batch shows.',
        'Không có gì thay đổi: mục tiêu vốn đã là ký tự kế tiếp, như hàng dữ liệu trong batch cho thấy.',
      ),
      longer: L(
        'Twice the steps lowered the loss a little, and hardly any phrase came out right. The model collects statistics about letters. Something it would need for words never reaches it.',
        'Gấp đôi số bước làm loss giảm một ít, mà hầu như không cụm nào viết đúng. Mô hình chỉ gom thống kê về chữ cái. Có thứ cần cho việc viết thành từ mà nó không hề nhận được.',
      ),
      rate: L(
        'A smaller rate made the slow run slower. The curve was not jumping, so the size of the steps was not its trouble.',
        'Learning rate nhỏ hơn làm lần chạy chậm càng chậm. Đường cong không hề nhảy, nên cỡ bước cập nhật không phải là vấn đề.',
      ),
      wider: L(
        'A wider model has more room for the same poor information. The loss hardly moved, and the words are still scrambled.',
        'Mô hình rộng hơn có thêm chỗ cho cùng một lượng thông tin nghèo nàn. Loss gần như không đổi, còn các từ vẫn lộn xộn.',
      ),
    },
  },
};

/** True if a repair leaves this script as it is. */
export function changesNothing(id: CaseId, repair: RepairId): boolean {
  const { script } = CASES[id];
  return JSON.stringify(repaired(script, repair)) === JSON.stringify(script);
}

export interface FileState {
  /** The run of the night, as far as it has been replayed. */
  night: Report | null;
  /** The repair that was tried last, and how its run went. */
  repair: RepairId | null;
  after: Report | null;
  tried: readonly RepairId[];
  /** Held-out phrases written by the last finished repair. */
  written: number | null;
}

export interface DetectiveState {
  open: CaseId;
  files: Record<CaseId, FileState>;
  /** What is being trained right now. */
  job: { file: CaseId; repair: RepairId | null } | null;
}

const NEW_FILE: FileState = { night: null, repair: null, after: null, tried: [], written: null };

export function withFile(state: DetectiveState, id: CaseId, change: Partial<FileState>): DetectiveState {
  return { ...state, files: { ...state.files, [id]: { ...state.files[id], ...change } } };
}

export function isHealed(file: FileState): boolean {
  return (file.written ?? 0) >= PASS;
}

const goalText = (n: number) =>
  L(`Repair run ${n} so that it writes at least **${PASS} of the 30** phrases it has never read.`, `Sửa lần chạy ${n} để nó viết đúng ít nhất **${PASS} trong 30** cụm chưa từng đọc.`);

export const DETECTIVE_TASK: Task<DetectiveState> = {
  id: 'attention-detective',
  scored: true,
  mode: 'state',
  brief: L(
    'Three training scripts ran last night, all on the phrase book from the lab. None of the three models can be used. Their author has left for a long holiday, and all you have is the scripts, the log and what the models do.\n\nReplay each run: it trains here, with its mistake. Then examine the model, decide what to change in its script and train it again. Each script has exactly one mistake. A repair that does not help costs points.',
    'Đêm qua có ba script huấn luyện chạy, tất cả trên cuốn sổ từ trong bài lab. Không mô hình nào trong ba cái dùng được. Tác giả của chúng đã đi nghỉ dài ngày, và bạn chỉ có script, log và những gì các mô hình làm ra.\n\nHãy chạy lại từng lần: nó được huấn luyện ngay tại đây, với lỗi của nó. Sau đó xem xét mô hình, quyết định cần đổi gì trong script và huấn luyện lại. Mỗi script có đúng một lỗi. Một cách sửa không có tác dụng sẽ bị trừ điểm.',
  ),
  goals: [
    {
      id: 'record',
      text: goalText(1),
      hint: L(
        'Compare the loss with what this text allows anyone to know in advance: it is lower. Then compare training with writing. What can the model see in the first that does not exist yet in the second? “Change a character” shows whether a prediction depends on something that comes after it.',
        'Hãy so loss với mức mà văn bản này cho phép biết trước: nó thấp hơn. Rồi so lúc huấn luyện với lúc viết. Ở lúc trước mô hình thấy được gì mà ở lúc sau chưa tồn tại? “Đổi một ký tự” cho biết một dự đoán có phụ thuộc vào thứ đứng sau nó hay không.',
      ),
      done: ({ files }) => isHealed(files.record),
    },
    {
      id: 'almost',
      text: goalText(2),
      hint: L(
        'Do not start with the model but with its exercise. Open the row of the batch, take one character after another and read what the model was asked to answer.',
        'Đừng bắt đầu từ mô hình mà từ bài tập của nó. Mở hàng dữ liệu trong batch, lấy lần lượt từng ký tự và đọc xem mô hình được yêu cầu trả lời gì.',
      ),
      done: ({ files }) => isHealed(files.almost),
    },
    {
      id: 'slow',
      text: goalText(3),
      hint: L(
        'Find two equal letters in one phrase and compare the attention they receive, in every head. Then shuffle the earlier characters and read how much the prediction moves.',
        'Tìm hai chữ cái giống nhau trong một cụm và so attention mà chúng nhận được, ở mọi head. Sau đó xáo các ký tự phía trước và đọc xem dự đoán thay đổi bao nhiêu.',
      ),
      done: ({ files }) => isHealed(files.slow),
    },
  ],
  debrief: L(
    'Three mistakes that raise no error. The mask leak gives a loss that is too good, on training and validation alike. The shifted target gives a model that is good at the wrong exercise. Missing positions give a model that never gets past the letters.\n\nThree habits find all of them within minutes: let the model write from the first checkpoint on, look at one decoded row of inputs and targets before a long run, and test that no output changes when a later input does. Know the lowest loss your data allows, and be suspicious of anything below it.',
    'Ba lỗi không hề báo lỗi. Rò rỉ qua mask cho một loss quá đẹp, ở cả huấn luyện lẫn validation. Mục tiêu lệch vị trí cho một mô hình giỏi sai bài. Thiếu vị trí cho một mô hình không bao giờ vượt qua được mức chữ cái.\n\nBa thói quen tìm ra tất cả trong vài phút: cho mô hình tự viết từ checkpoint đầu tiên, xem một hàng đầu vào và mục tiêu đã giải mã trước khi chạy dài, và kiểm tra rằng không đầu ra nào thay đổi khi một đầu vào phía sau thay đổi. Hãy biết loss thấp nhất mà dữ liệu cho phép, và nghi ngờ mọi thứ thấp hơn nó.',
  ),
  start: () => ({ open: 'record', files: { record: NEW_FILE, almost: NEW_FILE, slow: NEW_FILE }, job: null }),
};

/** The repairs survive a reload. The models do not: they are trained again when somebody wants to look at them. */
export const DETECTIVE_KEEP: Keep<DetectiveState> = {
  pack: ({ open, files }) => ({
    open,
    files: CASE_IDS.map((id) => {
      const { repair, tried, written } = files[id];
      // A repair that was still training when the page closed has not been tried.
      return written === null ? { id, repair: null, tried: tried.filter((name) => name !== repair), written } : { id, repair, tried, written };
    }),
  }),
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { open, files } = raw as Record<string, unknown>;
    if (!Array.isArray(files) || !CASE_IDS.includes(open as CaseId)) return null;
    return files.reduce<DetectiveState>((state, entry: unknown) => {
      const { id, repair, tried, written } = (entry ?? {}) as Record<string, unknown>;
      const known = CASE_IDS.find((name) => name === id);
      if (!known || !Array.isArray(tried)) return state;
      return withFile(state, known, {
        repair: REPAIR_IDS.find((name) => name === repair) ?? null,
        tried: REPAIR_IDS.filter((name) => tried.includes(name)),
        written: typeof written === 'number' && Number.isInteger(written) && written >= 0 && written <= 30 ? written : null,
      });
    }, { ...DETECTIVE_TASK.start(), open: open as CaseId });
  },
};
