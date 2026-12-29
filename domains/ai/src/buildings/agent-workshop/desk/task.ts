import type { Goal, Keep, Task } from '../../../bench';
import { L } from '@techverse/i18n';
import { num, say } from '../../../text';
import { workAll, type DeskRun } from './agent';
import { ITEMS, START_PLACEMENT, type Placement, type Spot } from './items';

export interface DeskState {
  placement: Placement;
  /** The agent has worked with exactly this desk. Moving anything takes it back. */
  ran: boolean;
}

export const LIMITS = { quickTurns: 14, turns: 18, sent: 18_500 } as const;

export function put(state: DeskState, id: string, spot: Spot): DeskState {
  return state.placement[id] === spot ? state : { placement: { ...state.placement, [id]: spot }, ran: false };
}

export const sentIn = (runs: readonly DeskRun[]) => runs.reduce((sum, run) => sum + run.sent, 0);
export const turnsIn = (runs: readonly DeskRun[]) => runs.reduce((sum, run) => sum + run.turns, 0);
const solved = (runs: readonly DeskRun[]) => runs.every((run) => run.end === 'solved');

const desk = (front: readonly string[], pointer: readonly string[] = []): Placement => Object.fromEntries(ITEMS.map((item) => [item.id, front.includes(item.id) ? 'front' : pointer.includes(item.id) ? 'pointer' : 'out']));
const CORE = ['search_code', 'read_file', 'edit_file', 'run_command', 'agents'];

export const SOLUTIONS = {
  clean: desk(CORE),
  complete: desk(CORE, ['api-change', 'notes']),
  quick: desk([...CORE, 'notes', 'api-change', 'voucher', 'total', 'mail', 'openapi']),
  lean: desk([...CORE, 'notes'], ['api-change', 'voucher', 'total', 'mail', 'openapi']),
} as const;

const goal = (id: string, text: Goal<DeskState>['text'], hint: Goal<DeskState>['hint'], done: (runs: readonly DeskRun[]) => boolean, solution: Placement): Goal<DeskState> => ({
  id,
  text,
  hint,
  done: (state) => state.ran && done(workAll(state.placement)),
  show: () => ({ placement: solution, ran: true }),
});

const inBudget = { q: LIMITS.quickTurns, t: LIMITS.turns, n: num(LIMITS.sent) };

export const deskTask: Task<DeskState> = {
  id: 'context-desk',
  scored: false,
  mode: 'steps',
  brief: L(
    'A coding agent works on four tickets of a small shop, always with the same desk. Over the months everybody has added something to its context, and by now it fails on every ticket. Decide for each item whether it is loaded **up front** with the first request, only **named** in one line so that the agent can open it, or **left out**.\n\nThen let the agent work, and read turn by turn what stood in its context. It cannot use what it does not see, and it does not notice what it is missing.',
    'Một coding agent xử lý bốn ticket của một cửa hàng nhỏ, lúc nào cũng với cùng một bàn làm việc. Qua nhiều tháng, ai cũng thêm một thứ vào context của nó, và giờ nó hỏng ở mọi ticket. Với từng mục, hãy quyết định: **nạp trước** cùng yêu cầu đầu tiên, chỉ **nêu tên** trong một dòng để agent có thể tự mở, hay **bỏ ra ngoài**.\n\nSau đó cho agent làm việc, và đọc từng lượt xem trong context của nó có gì. Nó không dùng được thứ nó không thấy, và cũng không nhận ra mình đang thiếu gì.',
  ),
  goals: [
    goal(
      'clean',
      L('Get the voucher ticket and the mail ticket solved.', 'Giải quyết được ticket voucher và ticket email.'),
      L('First make room: look at the largest items and ask which ticket needs them. Then read what the desk says about money. Two of the sources are out of date.', 'Trước hết hãy dọn chỗ: nhìn những mục lớn nhất và tự hỏi ticket nào cần tới chúng. Sau đó đọc xem trên bàn nói gì về tiền. Có hai nguồn đã lỗi thời.'),
      (runs) => runs.filter((run) => run.ticket === 'voucher' || run.ticket === 'mail').every((run) => run.end === 'solved'),
      SOLUTIONS.clean,
    ),
    goal(
      'complete',
      L('Get all four tickets solved.', 'Giải quyết được cả bốn ticket.'),
      L('The other two need something that no search in the code can find: how this team changes its API, and what was agreed yesterday. The agent will not ask for it. At least one line has to tell it that it exists.', 'Hai ticket còn lại cần thứ mà không lượt tìm nào trong code ra được: nhóm này thay đổi API theo cách nào, và hôm qua đã thống nhất điều gì. Agent sẽ không hỏi. Ít nhất phải có một dòng cho nó biết những thứ đó tồn tại.'),
      solved,
      SOLUTIONS.complete,
    ),
    goal(
      'quick',
      say('Time matters: all four solved in at most {q} turns altogether.', 'Thời gian là quan trọng: giải quyết cả bốn trong tối đa {q} lượt tổng cộng.', inBudget),
      L('Searching costs a turn, and opening a file costs another one. What already lies on the desk costs neither. Read which files the four runs opened.', 'Tìm kiếm tốn một lượt, mở file tốn thêm một lượt. Thứ đã nằm sẵn trên bàn thì không tốn lượt nào. Hãy đọc xem bốn lượt chạy đã mở những file nào.'),
      (runs) => solved(runs) && turnsIn(runs) <= LIMITS.quickTurns,
      SOLUTIONS.quick,
    ),
    goal(
      'lean',
      say('Money matters too: all four solved with at most {n} tokens sent, in at most {t} turns.', 'Tiền cũng quan trọng: giải quyết cả bốn với tối đa {n} token được gửi đi, trong tối đa {t} lượt.', inBudget),
      L('Whatever lies on the desk is sent again with every turn of every ticket, although each file helps only one of them. A line with a path is almost free and saves the search.', 'Thứ gì nằm trên bàn cũng được gửi lại ở mọi lượt của mọi ticket, dù mỗi file chỉ giúp một ticket. Một dòng ghi đường dẫn gần như miễn phí mà vẫn đỡ được lượt tìm.'),
      (runs) => solved(runs) && turnsIn(runs) <= LIMITS.turns && sentIn(runs) <= LIMITS.sent,
      SOLUTIONS.lean,
    ),
  ],
  debrief: L(
    'Three kinds of knowledge, three places. Rules that the agent would never think of asking for belong **up front**, and they have to be few. What it knows it needs, such as a place in the code, it can fetch **when it needs it**. What only some tickets need gets **one line**: enough to know that it exists.\n\nAnd what is out of date belongs nowhere. The old onboarding page and the saved memory were short and well written, and each of them was enough to spoil a fix. In a large repository you cannot name every file. There, a map of the most important folders and a good search take the place of these lines.',
    'Ba loại tri thức, ba chỗ đặt. Những luật mà agent không bao giờ nghĩ tới chuyện hỏi thì phải **nạp trước**, và phải ít. Thứ mà nó biết mình cần, như một chỗ trong code, thì nó lấy được **đúng lúc cần**. Thứ chỉ vài ticket dùng tới thì cho **một dòng**: đủ để biết là nó tồn tại.\n\nCòn thứ đã lỗi thời thì không có chỗ nào cả. Trang onboarding cũ và dòng bộ nhớ đã lưu đều ngắn gọn, viết rõ ràng, và chỉ một trong hai cũng đủ làm hỏng một bản sửa. Trong một repository lớn, bạn không thể nêu tên mọi file. Ở đó, một bản đồ các thư mục quan trọng nhất cùng một công cụ tìm kiếm tốt sẽ thay cho những dòng này.',
  ),
  start: () => ({ placement: START_PLACEMENT, ran: false }),
};

const SPOTS: readonly Spot[] = ['front', 'pointer', 'out'];

export const keepDesk: Keep<DeskState> = {
  pack: (state) => state,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { placement, ran } = raw as { placement?: unknown; ran?: unknown };
    if (typeof placement !== 'object' || placement === null) return null;
    const stored = placement as Record<string, unknown>;
    return { placement: Object.fromEntries(ITEMS.map((item) => [item.id, SPOTS.find((spot) => spot === stored[item.id]) ?? START_PLACEMENT[item.id]])), ran: ran === true };
  },
};
