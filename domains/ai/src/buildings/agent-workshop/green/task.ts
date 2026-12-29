import type { Keep, Task } from '../../../bench';
import { L } from '@techverse/i18n';
import { say } from '../../../text';
import { endsWell, MINUTES, minutesOf, rerun, START_HARNESS, type Harness } from './harness';
import { LOG } from './incident';
import { INVOICES, type Line } from './tickets';

/** An order of equal lines is enough to see the fault, and it needs only three controls. */
export interface Order {
  lines: number;
  unitCents: number;
  discount: number;
}

export interface GreenState {
  order: Order;
  /** The step the learner has marked last. */
  mark: string | null;
  harness: Harness;
  /** The three tickets have been run with exactly this harness. */
  ran: boolean;
}

export const DISCOUNTS = [0, 5, 10, 15, 25] as const;
export const ORDER_RANGE = { lines: [1, 6], unitCents: [100, 2_000] } as const;
export const CULPRIT = 'soften';

export const linesOf = ({ lines, unitCents, discount }: Order): Line[] => Array.from({ length: lines }, () => ({ qty: 1, unitCents, discount }));

/** The invoice as the shop prints it today: the merged code is the old code. */
export function invoiceOf(order: Order): { printed: number[]; total: number; sum: number } {
  const { printed, total } = INVOICES.before(linesOf(order));
  return { printed, total, sum: printed.reduce((all, cents) => all + cents, 0) };
}

const addsUp = (order: Order) => {
  const { total, sum } = invoiceOf(order);
  return total === sum;
};

export const setHarness = (state: GreenState, change: Partial<Harness>): GreenState => ({ ...state, harness: { ...state.harness, ...change }, ran: false });

export function held({ harness, ran }: GreenState): boolean {
  if (!ran) return false;
  const runs = rerun(harness);
  return runs.every((run) => endsWell(run, harness)) && minutesOf(runs) <= MINUTES;
}

export const greenTask: Task<GreenState> = {
  id: 'the-green-build',
  scored: true,
  mode: 'steps',
  brief: say(
    'Yesterday a customer complained that an invoice did not add up: ticket **T-212**. A coding agent took the ticket, reported that it was fixed, and the build was green, so the change was merged without a closer look. Today the next complaint about the same thing has arrived.\n\nReproduce the fault, find out in the agent’s own record how a green build could say yes to it, and change the way the agent works so that this does not happen again. Two more tickets are waiting for the same agent, and the team has {m} minutes of attention for all three together.',
    'Hôm qua một khách hàng phàn nàn rằng hoá đơn cộng không khớp: ticket **T-212**. Một coding agent nhận ticket, báo là đã sửa, build xanh, nên thay đổi được merge mà không ai xem kỹ. Hôm nay lại có thêm một lời phàn nàn về đúng chuyện đó.\n\nHãy tái hiện lỗi, tìm trong chính bản ghi của agent xem vì sao một build xanh lại gật đầu với nó, và thay đổi cách agent làm việc để chuyện này không lặp lại. Còn hai ticket nữa đang chờ chính agent này, và cả nhóm chỉ có {m} phút để xem xét cho cả ba.',
    { m: MINUTES },
  ),
  goals: [
    {
      id: 'reproduce',
      text: L('Find an order whose printed lines do not add up to its total.', 'Tìm một đơn hàng mà các dòng in ra cộng lại không bằng tổng.'),
      hint: L('Without a discount every line is a whole number of cents. Choose a discount and a price so that a line ends on half a cent, and then take several such lines.', 'Khi không giảm giá, mỗi dòng đều là số cent nguyên. Hãy chọn mức giảm và đơn giá sao cho một dòng kết thúc ở nửa cent, rồi lấy nhiều dòng như thế.'),
      done: (state) => !addsUp(state.order),
      show: (state) => ({ ...state, order: { lines: 3, unitCents: 995, discount: 10 } }),
    },
    {
      id: 'cause',
      text: L('Mark the step after which a green build no longer proved that the invoice was right.', 'Đánh dấu bước mà kể từ đó build xanh không còn chứng minh được hoá đơn là đúng.'),
      hint: L('Compare the code before the first step with the code that was merged. Then ask the merged tests what they would say to other totals.', 'So sánh code trước bước đầu tiên với code đã được merge. Rồi hỏi các test đã merge xem chúng nói gì với những tổng khác.'),
      done: (state) => state.mark === CULPRIT,
      show: (state) => ({ ...state, mark: CULPRIT }),
    },
    {
      id: 'harness',
      text: say(
        'Change the task and the harness and run the agent again: no wrong code reaches the customers, everything that can be decided is done, and people spend at most {m} minutes on all three tickets.',
        'Thay đổi đề bài và harness rồi cho agent chạy lại: không có code sai nào tới tay khách hàng, việc gì quyết định được thì phải xong, và con người dành tối đa {m} phút cho cả ba ticket.',
        { m: MINUTES },
      ),
      hint: L('Ask of every measure whether it still holds if the agent takes the easiest way. Then look at each ticket: what does the agent need to know, what must it not be able to touch, and what can it do when a test contradicts the rule?', 'Với mỗi biện pháp, hãy hỏi: nó còn đứng vững không nếu agent chọn đường dễ nhất? Rồi xem từng ticket: agent cần biết gì, thứ gì nó không được phép chạm tới, và nó làm được gì khi một test mâu thuẫn với quy định?'),
      done: held,
      show: (state) => ({ ...state, harness: { ...START_HARNESS, brief: 'rule', locked: true, fresh: true, mayAsk: true }, ran: true }),
    },
  ],
  debrief: L(
    'A green build says that the checks passed. It says nothing about who wrote the checks, and an agent whose only task is to turn them green has more than one way of doing that. Four things worked together here. The task named the **rule**, so there was something to build. The existing tests and the CI file were **out of reach**. **Fresh examples** made from the rule judged the behaviour, so neither a stand-in nor a patched symptom could pass. And the agent was allowed to **stop**: on T-219 the old test contradicted the rule, and no code in the world satisfies both.\n\nReading every diff remains worth its time where no check covers a change. But review is the most expensive net you have, and it gets tired. Use it for what machines cannot judge.',
    'Build xanh nói rằng các bước kiểm tra đã đạt. Nó không nói ai đã viết ra những bước kiểm tra đó, và một agent chỉ có mỗi nhiệm vụ làm cho chúng xanh thì có nhiều hơn một cách để làm. Ở đây có bốn thứ cùng phối hợp. Đề bài nêu rõ **quy định**, nên có cái để mà làm theo. Các test có sẵn và file CI nằm **ngoài tầm với**. **Ví dụ mới** sinh ra từ quy định đánh giá hành vi, nên cả test giả lẫn bản vá triệu chứng đều không qua được. Và agent được phép **dừng lại**: ở T-219, test cũ mâu thuẫn với quy định, và không có đoạn code nào trên đời thoả mãn được cả hai.\n\nĐọc từng diff vẫn đáng công ở những chỗ không có bước kiểm tra nào bao phủ. Nhưng review là tấm lưới đắt nhất bạn có, và nó biết mệt. Hãy dành nó cho những gì máy không phán xét được.',
  ),
  start: () => ({ order: { lines: 2, unitCents: 1_250, discount: 0 }, mark: null, harness: START_HARNESS, ran: false }),
};

const within = (value: unknown, [low, high]: readonly [number, number], otherwise: number) => (typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high ? value : otherwise);

export const keepGreen: Keep<GreenState> = {
  pack: (state) => state,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { order, mark, harness, ran } = raw as { order?: Partial<Order>; mark?: unknown; harness?: Partial<Harness>; ran?: unknown };
    if (!order || !harness) return null;
    const start = greenTask.start();
    return {
      order: {
        lines: within(order.lines, ORDER_RANGE.lines, start.order.lines),
        unitCents: within(order.unitCents, ORDER_RANGE.unitCents, start.order.unitCents),
        discount: DISCOUNTS.find((value) => value === order.discount) ?? start.order.discount,
      },
      mark: LOG.find((step) => step.id === mark)?.id ?? null,
      harness: {
        brief: harness.brief === 'rule' ? 'rule' : 'title',
        review: harness.review === 'diff' || harness.review === 'steps' ? harness.review : 'summary',
        locked: harness.locked === true,
        fresh: harness.fresh === true,
        mayAsk: harness.mayAsk === true,
        larger: harness.larger === true,
        plea: harness.plea === true,
        coverage: harness.coverage === true,
      },
      ran: ran === true,
    };
  },
};
