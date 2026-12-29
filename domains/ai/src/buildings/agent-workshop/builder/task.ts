import type { Goal, Keep, Task } from '../../../bench';
import { L } from '@techverse/i18n';
import { say } from '../../../text';
import { connect, END, MAX_BLOCKS, PORTS, START, wireKey, type Block, type BlockType, type Flow, type Places } from './flow';
import { ALL_BUDGETS, BLOCK, BOARD, DISPUTES_JUDGED, FIRST, LOOK_THEN_WRITE, ONE_CALL, ROUTED, type Drawing } from './patterns';
import { runStream, summarize, TASKS, type Summary } from './stream';

export interface Board extends Drawing {
  /** All requests have gone through this very workflow. Any change to blocks or wires takes it back. */
  ran: boolean;
}

export const LIMITS = { facts: 0.85, routed: 0.9, disputes: 0.88, right: 0.94, dollars: 5, p95S: 30 } as const;

/** Changes the workflow; the counters only count again once the requests have run through it. */
export function edit(board: Board, flow: Flow, places: Places = board.places): Board {
  return flow === board.flow ? { ...board, places } : { flow, places, ran: false };
}

export function finish(board: Board): Board {
  return board.ran || !runStream(board.flow) ? board : { ...board, ran: true };
}

/** The final counters, or `null` until every request has run. */
function finalOf(board: Board): Summary | null {
  const run = board.ran ? runStream(board.flow) : null;
  return run && summarize(run);
}

export const disputesRight = (summary: Summary) => summary.byKind.dispute.right / Math.max(1, summary.byKind.dispute.all);

const goal = (id: string, text: Goal<Board>['text'], hint: Goal<Board>['hint'], done: (summary: Summary) => boolean, solution: Drawing): Goal<Board> => ({
  id,
  text,
  hint,
  done: (board) => {
    const summary = finalOf(board);
    return summary !== null && summary.lost === 0 && done(summary);
  },
  show: () => ({ ...solution, ran: true }),
});

export const builderTask: Task<Board> = {
  id: 'pattern-builder',
  scored: false,
  mode: 'steps',
  brief: L(
    'An online shop receives three kinds of requests: general **questions**, questions about an **order**, and **disputes** in which the rules have to be weighed. Build the workflow that answers them. Drag blocks, or select one and use the arrow keys; connect them by dragging from an exit, by tapping an exit and then a block, or in the wiring list below the board.\n\nThen let the same 300 requests run through it, and read where the wrong answers are made and which gates let them pass.',
    'Một cửa hàng trực tuyến nhận ba loại yêu cầu: **câu hỏi** chung, câu hỏi về **đơn hàng**, và **tranh chấp**, nơi phải cân nhắc các quy định. Hãy dựng workflow trả lời chúng. Kéo các khối, hoặc chọn một khối rồi dùng phím mũi tên; nối chúng bằng cách kéo từ một lối ra, bằng cách chạm vào lối ra rồi chạm vào khối đích, hoặc trong danh sách nối dây dưới bảng.\n\nSau đó cho cùng 300 yêu cầu chạy qua, và đọc xem câu trả lời sai sinh ra ở đâu và cổng nào đã để chúng lọt qua.',
  ),
  goals: [
    goal(
      'everybody',
      say('Connect a workflow that gives an answer to all {n} requests, and run it to the end.', 'Nối một workflow trả lời được cả {n} yêu cầu, và chạy nó tới hết.', { n: TASKS }),
      L('Start with the simplest thing: one model call between the requests and the answers.', 'Hãy bắt đầu với thứ đơn giản nhất: một lần gọi mô hình nằm giữa yêu cầu và câu trả lời.'),
      () => true,
      ONE_CALL,
    ),
    goal(
      'facts',
      L('Reach at least 85% right answers.', 'Đạt ít nhất 85% câu trả lời đúng.'),
      L('Look at the three kinds one by one. One of them fails almost always, with either model, because the model is asked about something it cannot know.', 'Hãy xem riêng từng loại. Có một loại gần như luôn sai, với mô hình nào cũng vậy, vì mô hình bị hỏi về điều nó không thể biết.'),
      (summary) => summary.rightShare >= LIMITS.facts,
      LOOK_THEN_WRITE,
    ),
    goal(
      'routed',
      L('Reach at least 90% right answers for at most $5 per 1,000 requests.', 'Đạt ít nhất 90% câu trả lời đúng với tối đa $5 cho 1.000 yêu cầu.'),
      L('The large model on everything is too expensive, and the small one is too weak for one kind only. Send each kind where it belongs.', 'Dùng mô hình lớn cho mọi thứ thì quá đắt, còn mô hình nhỏ chỉ quá yếu với một loại. Hãy gửi mỗi loại tới đúng chỗ của nó.'),
      (summary) => summary.rightShare >= LIMITS.routed && summary.dollarsPer1000 <= LIMITS.dollars,
      ROUTED,
    ),
    goal(
      'disputes',
      say('Get at least 88% of the disputes right while 95% of all answers arrive within {s} seconds.', 'Đúng ít nhất 88% tranh chấp, trong khi 95% số câu trả lời tới trong vòng {s} giây.', { s: LIMITS.p95S }),
      L('People repair nearly everything, but two of them can look at 180 drafts an hour, and about as many disputes arrive. Let something faster decide which drafts they need to see.', 'Con người sửa được gần như mọi thứ, nhưng hai người chỉ xem được 180 bản nháp mỗi giờ, xấp xỉ bằng số tranh chấp gửi tới. Hãy để thứ gì đó nhanh hơn quyết định bản nào họ cần xem.'),
      (summary) => disputesRight(summary) >= LIMITS.disputes && summary.p95S <= LIMITS.p95S,
      DISPUTES_JUDGED,
    ),
    goal(
      'budgets',
      say('All budgets at once: at least 94% right, at most ${d} per 1,000 requests, and 95% of the answers within {s} seconds.', 'Mọi ngân sách cùng lúc: đúng ít nhất 94%, tối đa ${d} cho 1.000 yêu cầu, và 95% số câu trả lời trong vòng {s} giây.', { d: LIMITS.dollars, s: LIMITS.p95S }),
      L('Read which block writes the most wrong answers now. Many of its mistakes can be recognised without any model, by plain code. And think about who should repair them: the same model repeats its stubborn mistakes.', 'Hãy đọc xem khối nào đang viết ra nhiều câu trả lời sai nhất. Nhiều lỗi trong số đó có thể nhận ra bằng code thường, không cần mô hình nào. Và hãy nghĩ xem ai nên sửa: cùng một mô hình sẽ lặp lại những lỗi cố hữu của nó.'),
      (summary) => summary.rightShare >= LIMITS.right && summary.dollarsPer1000 <= LIMITS.dollars && summary.p95S <= LIMITS.p95S,
      ALL_BUDGETS,
    ),
  ],
  debrief: L(
    'You added each block for a reason you could measure. The **lookup** supplied a fact no model can guess. The **router** kept the expensive model for the one kind that needs it. The **code check** is free and fast, but sees only mistakes with a visible form. The **judge** sees more, costs a call and sometimes rejects a good answer. **People** are the best gate and the narrowest one.\n\nThe chances in this model are invented. With a real workflow you measure them block by block, on your own requests, before you add the next block.',
    'Mỗi khối bạn thêm vào đều có một lý do đo được. Khối **tra cứu** cung cấp dữ kiện mà không mô hình nào đoán ra. **Bộ định tuyến** giữ mô hình đắt tiền cho đúng loại cần nó. **Kiểm tra bằng code** miễn phí và nhanh, nhưng chỉ thấy những lỗi có hình thù rõ ràng. **Giám khảo** thấy nhiều hơn, tốn một lần gọi và đôi khi bác cả câu trả lời tốt. **Con người** là cổng tốt nhất và cũng hẹp nhất.\n\nCác xác suất trong mô hình này là tự đặt. Với một workflow thật, bạn đo chúng cho từng khối, trên chính yêu cầu của mình, trước khi thêm khối kế tiếp.',
  ),
  start: () => ({ ...FIRST, ran: false }),
};

const TYPES = (Object.keys(PORTS) as BlockType[]).filter((type) => type !== 'start' && type !== 'end');

function blockFrom(raw: unknown): Block | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, type, size, mode } = raw as Record<string, unknown>;
  const known = TYPES.find((one) => one === type);
  if (typeof id !== 'string' || !known || !new RegExp(`^${known}-\\d{1,3}$`).test(id)) return null;
  return {
    id,
    type: known,
    ...(known === 'model' ? { size: size === 'large' ? ('large' as const) : ('small' as const) } : {}),
    ...(known === 'split' ? { mode: mode === 'sections' ? ('sections' as const) : ('copies' as const) } : {}),
  };
}

const within = (value: unknown, most: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(most, Math.max(0, value)) : 0);

export const keepBoard: Keep<Board> = {
  pack: (board) => board,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { flow, places, ran } = raw as { flow?: { blocks?: unknown; wires?: unknown }; places?: unknown; ran?: unknown };
    if (!Array.isArray(flow?.blocks) || typeof flow.wires !== 'object' || flow.wires === null || typeof places !== 'object' || places === null) return null;
    const blocks = [{ id: START, type: 'start' as const }, { id: END, type: 'end' as const }, ...flow.blocks.flatMap((entry) => blockFrom(entry) ?? [])].filter((block, index, all) => all.findIndex((other) => other.id === block.id) === index);
    if (blocks.length > MAX_BLOCKS) return null;
    const wires = flow.wires as Record<string, unknown>;
    let restored: Flow = { blocks, wires: {} };
    for (const block of blocks) {
      for (const port of PORTS[block.type]) {
        const to = wires[wireKey(block.id, port)];
        if (typeof to === 'string') restored = connect(restored, block.id, port, to);
      }
    }
    const spots = places as Record<string, { x?: unknown; y?: unknown } | undefined>;
    const at: Places = Object.fromEntries(blocks.map(({ id }) => [id, { x: within(spots[id]?.x, BOARD.width - BLOCK.width), y: within(spots[id]?.y, BOARD.height - BLOCK.height) }]));
    const board = { flow: restored, places: at, ran: false };
    return ran === true ? finish(board) : board;
  },
};

