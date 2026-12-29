import { L } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { MAX_SAMPLES, runStream, type Report, type Setup } from './votes';

/** The lab: votes, a checker and thinking tried one by one, then a service with three limits at once. */

export interface VotesState {
  setup: Setup;
  /** Always the result of `setup`. */
  report: Report;
}

const withSetup = (setup: Setup): VotesState => ({ setup, report: runStream(setup) });
export const change = (state: VotesState, part: Partial<Setup>): VotesState => withSetup({ ...state.setup, ...part });

export const FIRST: Setup = { threshold: 1, quickSamples: 1, thinkSamples: 1, budget: 1000, picker: 'vote', checker: 0.7 };
export const LIMITS = { votes: 0.58, check: 0.75, think: 0.85, accuracy: 0.85, cost: 5, seconds: 20 };

const onlyQuick = (setup: Setup) => setup.threshold === 1;

export const votesTask: Task<VotesState> = {
  id: 'votes-and-budgets',
  scored: false,
  mode: 'steps',
  brief: L(
    'A service receives 1,000 tasks: half are lookups in a text it was given, three in ten are calculations with several steps, two in ten ask for facts from memory. There is a **quick** model and a **thinking** one that writes a long chain of thought first and costs eight times as much per token.\n\nThe weights of both are fixed. Everything you can do happens while they answer: ask several times and vote, let a checker look at the answers, allow more thinking, or send only the hard tasks to the expensive model.',
    'Một dịch vụ nhận 1.000 tác vụ: một nửa là tra cứu trong văn bản được đưa kèm, ba phần mười là phép tính nhiều bước, hai phần mười hỏi dữ kiện từ trí nhớ. Có một mô hình **nhanh** và một mô hình **suy nghĩ**, loại viết ra một chuỗi suy luận dài trước khi trả lời và đắt gấp tám lần cho mỗi token.\n\nTrọng số của cả hai đã cố định. Mọi thứ bạn làm được đều diễn ra lúc chúng trả lời: hỏi nhiều lần rồi bỏ phiếu, cho một bộ kiểm tra xem các câu trả lời, cho phép suy nghĩ lâu hơn, hoặc chỉ gửi tác vụ khó cho mô hình đắt tiền.',
  ),
  goals: [
    {
      id: 'votes',
      text: L('**Votes.** With the quick model alone and a majority vote, get at least 58% of the calculations right. Then compare with the facts from memory.', '**Bỏ phiếu.** Chỉ với mô hình nhanh và bỏ phiếu theo đa số, hãy làm đúng ít nhất 58% số phép tính. Rồi so với các dữ kiện từ trí nhớ.'),
      hint: L('One sample gets 42% right. Add samples two at a time and see where the gain ends.', 'Một mẫu đúng 42%. Hãy thêm mỗi lần hai mẫu và xem mức tăng dừng ở đâu.'),
      done: ({ setup, report }) => onlyQuick(setup) && setup.picker === 'vote' && report.perKind.maths >= LIMITS.votes,
      show: (state) => change(state, { threshold: 1, picker: 'vote', quickSamples: 9 }),
    },
    {
      id: 'check',
      text: L('**A checker.** Still with the quick model alone, get at least 75% of the calculations right. Votes cannot do that.', '**Bộ kiểm tra.** Vẫn chỉ với mô hình nhanh, hãy làm đúng ít nhất 75% số phép tính. Bỏ phiếu không làm được điều này.'),
      hint: L('A vote needs the right answer to be the most common one. A checker only needs it to appear once and to be recognised. So both the number of samples and the quality of the checker count.', 'Bỏ phiếu cần câu đúng phải là câu xuất hiện nhiều nhất. Bộ kiểm tra chỉ cần nó xuất hiện một lần và được nhận ra. Vì vậy cả số mẫu lẫn chất lượng của bộ kiểm tra đều quan trọng.'),
      done: ({ setup, report }) => onlyQuick(setup) && report.perKind.maths >= LIMITS.check,
      show: (state) => change(state, { threshold: 1, picker: 'check', checker: 0.9, quickSamples: 5 }),
    },
    {
      id: 'think',
      text: L('**Thinking.** Use one sample per task and no checker, and get at least 85% of the calculations right.', '**Suy nghĩ.** Dùng một mẫu cho mỗi tác vụ, không có bộ kiểm tra, và làm đúng ít nhất 85% số phép tính.'),
      hint: L('Send tasks to the thinking model and give it room. Thinking that is cut off in the middle helps only in part.', 'Hãy gửi tác vụ sang mô hình suy nghĩ và cho nó đủ chỗ. Suy nghĩ bị cắt giữa chừng chỉ giúp được một phần.'),
      done: ({ setup, report }) => setup.picker === 'vote' && setup.quickSamples === 1 && setup.thinkSamples === 1 && report.perKind.maths >= LIMITS.think,
      show: (state) => change(state, { threshold: 0, picker: 'vote', quickSamples: 1, thinkSamples: 1, budget: 2500 }),
    },
    {
      id: 'service',
      text: L(
        '**The service.** At least 85% of all tasks right, at most $5 for 1,000 tasks, and 95% of the answers within 20 seconds, all at once.',
        '**Dịch vụ.** Ít nhất 85% tổng số tác vụ đúng, nhiều nhất $5 cho 1.000 tác vụ, và 95% câu trả lời có trong vòng 20 giây, tất cả cùng lúc.',
      ),
      hint: L(
        'Pay for thinking only where it changes the answer, and look at the picture of the router to find that place. The budget sets the waiting time of the slowest tasks. Votes at the quick model are cheap and take no extra time.',
        'Chỉ trả tiền cho suy nghĩ ở nơi nó làm thay đổi câu trả lời, và nhìn hình của bộ định tuyến để tìm nơi đó. Ngân sách suy nghĩ quyết định thời gian chờ của những tác vụ chậm nhất. Bỏ phiếu ở mô hình nhanh thì rẻ và không tốn thêm thời gian.',
      ),
      done: ({ report }) => report.accuracy >= LIMITS.accuracy && report.cost <= LIMITS.cost && report.p95 <= LIMITS.seconds,
      show: (state) => change(state, { threshold: 0.55, picker: 'vote', quickSamples: 9, thinkSamples: 1, budget: 1500 }),
    },
  ],
  debrief: L(
    'Each lever repairs a different kind of mistake. **Votes** remove mistakes that differ from sample to sample. **A checker** finds a right answer that is in the minority, if the task can be checked. **Thinking** helps where an answer has steps in between. None of them adds a fact the model does not know: for that you need retrieval or a tool.\n\nSo measure per kind of task, not only the average, and spend where the measurement moves.',
    'Mỗi đòn bẩy sửa một loại lỗi khác nhau. **Bỏ phiếu** loại những lỗi mỗi mẫu một khác. **Bộ kiểm tra** tìm ra câu đúng dù nó ở thiểu số, nếu tác vụ kiểm tra được. **Suy nghĩ** có ích ở nơi câu trả lời có các bước trung gian. Không thứ nào thêm được một dữ kiện mà mô hình không biết: muốn vậy bạn cần retrieval hoặc một tool.\n\nVì thế hãy đo theo từng loại tác vụ chứ đừng chỉ nhìn số trung bình, và chi tiền ở nơi con số thật sự nhúc nhích.',
  ),
  start: () => withSetup(FIRST),
};

const within = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && value >= low && value <= high;
const samples = (value: unknown): value is number => Number.isInteger(value) && within(value, 1, MAX_SAMPLES);

export const votesKeep: Keep<VotesState> = {
  pack: ({ setup }) => setup,
  unpack: (raw) => {
    const { threshold, quickSamples, thinkSamples, budget, picker, checker } = (raw ?? {}) as Partial<Setup>;
    if (!within(threshold, 0, 1) || !samples(quickSamples) || !samples(thinkSamples) || !within(budget, 100, 10_000) || !within(checker, 0.5, 1)) return null;
    if (picker !== 'vote' && picker !== 'check') return null;
    return withSetup({ threshold, quickSamples, thinkSamples, budget, picker, checker });
  },
};
