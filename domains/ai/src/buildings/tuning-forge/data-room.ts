import { L, type LocalizedText } from '@techverse/i18n';
import type { Task } from '../../bench/task';
import { HOURS, outcomeOf, STEPS, type Origin, type StepId } from './engine/room';

/** The challenge: a data set with four different faults, a budget of hours, and a model that is really trained on the result. */

export interface DataRoom {
  /** What is ticked at the moment. */
  plan: readonly StepId[];
  /** What the present model was trained on; empty is the data as they arrived. */
  run: readonly StepId[];
}

export const BUDGET = 14;
export const OVERALL = 0.95;
export const EVERY_DESK = 0.9;

export const hoursOf = (steps: readonly StepId[]): number => steps.reduce((sum, step) => sum + HOURS[step], 0);

export function verdict(steps: readonly StepId[]) {
  const { checked, desks } = outcomeOf(steps);
  return { overall: checked >= OVERALL, everyDesk: desks.every(({ found }) => found >= EVERY_DESK), affordable: hoursOf(steps) <= BUDGET };
}

export const passes = (steps: readonly StepId[]): boolean => Object.values(verdict(steps)).every(Boolean);

export const ORIGIN_NAME: Record<Origin, LocalizedText> = {
  old: L('Export of the old system', 'Bản xuất từ hệ thống cũ'),
  north: L('Mailbox, labelled by team North', 'Hộp thư, đội Bắc gán nhãn'),
  south: L('Mailbox, labelled by team South', 'Hộp thư, đội Nam gán nhãn'),
  monitor: L('Platform mailbox', 'Hộp thư của nhóm hạ tầng'),
};

export const STEP: Record<StepId, { name: LocalizedText; note?: LocalizedText }> = {
  'drop-old': {
    name: L('Throw out the export of the old system', 'Bỏ toàn bộ bản xuất từ hệ thống cũ'),
    note: L('**The old export is gone**, and with it nearly all invoice tickets. A fault in the text of a ticket can often be repaired without losing the ticket.', '**Bản xuất cũ đã bị bỏ**, và gần như mọi ticket hoá đơn đi theo nó. Lỗi trong phần chữ của ticket thường sửa được mà không phải bỏ ticket.'),
  },
  'drop-south': { name: L('Throw out the tickets of team South', 'Bỏ các ticket do đội Nam gán nhãn') },
  dedupe: { name: L('Keep one copy of identical tickets', 'Chỉ giữ một bản của những ticket giống hệt nhau') },
  codes: { name: L('Remove codes in square brackets from the text', 'Xoá mã trong ngoặc vuông khỏi phần chữ') },
  'relabel-south': { name: L('Clarify the guideline and have South label its tickets again', 'Làm rõ hướng dẫn và để đội Nam gán nhãn lại ticket của mình') },
  'relabel-all': {
    name: L('Have all tickets labelled again', 'Gán nhãn lại toàn bộ ticket'),
    note: L('**Labelling everything again** breaks the budget, and most labels were right. Find out first where they are wrong.', '**Gán nhãn lại toàn bộ** làm vỡ ngân sách, trong khi phần lớn nhãn vốn đúng. Hãy tìm xem nhãn sai ở đâu trước đã.'),
  },
  'drop-wrong': {
    name: L('Throw out every ticket the model gets wrong', 'Bỏ mọi ticket mà mô hình đoán sai'),
    note: L('**Tickets the model gets wrong are gone.** Where most labels of a kind are wrong, the right ones look like errors to the model, and those are what it threw out. The score on its own data rises all the same.', '**Những ticket mô hình đoán sai đã bị bỏ.** Ở nơi phần lớn nhãn bị sai, chính những nhãn đúng lại trông như lỗi đối với mô hình, và nó đã bỏ đúng những cái đó. Điểm trên dữ liệu của chính nó vẫn cứ tăng.'),
  },
  'write-thin': { name: L('Write and check 40 more tickets for the thinnest desk', 'Viết và kiểm tra thêm 40 ticket cho bàn ít dữ liệu nhất') },
  'copy-thin': {
    name: L('Copy the tickets of the thinnest desk ten times', 'Nhân mười số ticket của bàn ít dữ liệu nhất'),
    note: L('**Copies weigh more, but they say nothing new.** The model now knows the same few sentences even better, and still nothing about the others.', '**Bản sao nặng ký hơn, nhưng không nói thêm điều gì mới.** Giờ mô hình càng thuộc vài câu cũ, còn những câu khác thì vẫn không biết gì.'),
  },
  synthetic: {
    name: L('Have a language model write 600 variations of the tickets', 'Để mô hình ngôn ngữ viết 600 biến thể của các ticket'),
    note: L('**Variations inherit everything**: the label, the slant and the gaps of the tickets they were made from. They multiply what is there, faults included.', '**Biến thể thừa hưởng mọi thứ**: nhãn, độ lệch và cả lỗ hổng của ticket gốc. Chúng nhân lên những gì đang có, kể cả lỗi.'),
  },
};

export const roomTask: Task<DataRoom> = {
  id: 'data-room',
  scored: true,
  mode: 'state',
  start: () => ({ plan: [], run: [] }),
  brief: L(
    'A team trains a model that sends tickets to six desks. In training it gets 94% right. On 600 tickets from the live system, each checked by two people, it gets 70%.\n\nNobody may touch the model. You have the training data and **14 hours** of working time. Look at the data from every side first, then choose the steps and train again. The model is really trained on what you prepare. A run that misses a goal costs points.',
    'Một nhóm huấn luyện mô hình chuyển ticket tới sáu bàn. Khi huấn luyện, nó đúng 94%. Trên 600 ticket lấy từ hệ thống đang chạy, mỗi cái được hai người kiểm tra, nó chỉ đúng 70%.\n\nKhông ai được đụng vào mô hình. Bạn có dữ liệu huấn luyện và **14 giờ** làm việc. Hãy xem dữ liệu từ mọi phía trước, rồi chọn các bước và huấn luyện lại. Mô hình được huấn luyện thật trên những gì bạn chuẩn bị. Lần chạy nào không đạt mục tiêu sẽ bị trừ điểm.',
  ),
  goals: [
    {
      id: 'overall',
      text: L('At least **95%** of the checked tickets reach the right desk.', 'Ít nhất **95%** ticket đã kiểm tra tới đúng bàn.'),
      hint: L('There is more than one fault, and each has its own origin. Compare **Second opinion** and **Identical tickets** origin by origin.', 'Có nhiều hơn một lỗi, và mỗi lỗi có nguồn riêng. Hãy so sánh **Ý kiến thứ hai** và **Ticket giống nhau** theo từng nguồn.'),
      done: ({ run }) => verdict(run).overall,
    },
    {
      id: 'every-desk',
      text: L('No desk below **90%**.', 'Không bàn nào dưới **90%**.'),
      hint: L('Look at **What the model learned**. For each desk, ask whether its strongest signs will also occur in a live ticket, and how many different tickets they come from.', 'Xem **Mô hình đã học gì**. Với mỗi bàn, hãy tự hỏi những dấu hiệu mạnh nhất có xuất hiện trong ticket thật không, và chúng đến từ bao nhiêu ticket khác nhau.'),
      done: ({ run }) => verdict(run).everyDesk,
    },
    {
      id: 'affordable',
      text: L('The steps take at most **14 hours**.', 'Các bước tốn tối đa **14 giờ**.'),
      hint: L('Four well-chosen steps are enough. Repair where the fault is, and leave the good tickets alone.', 'Bốn bước chọn đúng là đủ. Hãy sửa ở chỗ có lỗi và để yên những ticket tốt.'),
      done: ({ run }) => verdict(run).affordable,
    },
  ],
  debrief: L(
    'Four faults, and none of them was in the model. A **robot** had filed the same delivery ticket 180 times under login. The **old system** had written the answer into the text, so the model read codes instead of sentences. One **team** had understood the guideline differently. And for **safety** there were six tickets, all about one evening.\n\nThe training score saw none of this, because it was measured on data with the same faults. Only tickets that were collected and checked separately could show it.\n\nThrowing out South’s tickets would also have worked here, because other origins cover the same desks. That is something to check each time. And since you have now used the checked tickets for decisions, a last, unseen set should confirm the final number.',
    'Bốn lỗi, và không lỗi nào nằm ở mô hình. Một **robot** đã gửi cùng một ticket giao hàng 180 lần và chúng được xếp vào đăng nhập. **Hệ thống cũ** đã viết sẵn đáp án vào phần chữ, nên mô hình đọc mã thay vì đọc câu. Một **đội** hiểu hướng dẫn theo cách khác. Còn **an toàn** chỉ có sáu ticket, tất cả về cùng một buổi tối.\n\nĐiểm huấn luyện không thấy gì trong số đó, vì nó được đo trên dữ liệu mang đúng những lỗi ấy. Chỉ những ticket được thu thập và kiểm tra riêng mới cho thấy.\n\nBỏ hẳn ticket của đội Nam ở đây cũng được, vì các nguồn khác có đủ những bàn ấy. Điều này phải kiểm tra lại mỗi lần. Và vì bạn đã dùng các ticket đã kiểm tra để ra quyết định, nên cần một tập cuối cùng chưa ai xem để xác nhận con số sau cùng.',
  ),
};

/** What to say about a run that did not pass: only about steps that were a mistake, never about a fault still to be found. */
export const remarks = (run: readonly StepId[]): LocalizedText[] => STEPS.filter((step) => run.includes(step)).flatMap((step) => STEP[step].note ?? []);
