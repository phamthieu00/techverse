import { L } from '@techverse/i18n';
import type { Goal, Keep, Task } from '../../../bench';
import { runDay, TODAY, YESTERDAY, type Config, type Day } from './engine';
import { billOf } from './score';
import { SERVICE_IDS } from './world';

export interface Inquiry {
  /** What the learner has set and not yet deployed. */
  config: Config;
  /** The day after the last deployment. */
  day: Day | null;
  deployments: number;
}

export const LIMITS = { cost: 80, done: 0.98, right: 0.9, paid: 4, wait: 25 } as const;

export const OPTIONS = {
  timeout: [8, 20, 45, 90],
  contractTimeout: [0, 20, 45, 90],
  gatewayRetries: [0, 1, 2, 3],
  sdkRetries: [0, 1, 2],
  deliveries: [1, 2, 3],
  back: ['by-hand', 'probe'],
  contractModel: ['large', 'small'],
  maxSteps: [4, 8, 12],
  cap: [0, 100, 150, 300],
} as const satisfies { [K in keyof Config]: readonly Config[K][] };

/** One configuration that holds. There are others. */
export const REFERENCE: Config = { ...TODAY, contractTimeout: 45, gatewayRetries: 0, sdkRetries: 0, back: 'probe' };

let past: { yesterday: Day; today: Day } | null = null;
/** The two days that have already happened. They never change, so they are worked out once. */
export function pastDays(): { yesterday: Day; today: Day } {
  past ??= { yesterday: runDay('yesterday', YESTERDAY), today: runDay('today', TODAY) };
  return past;
}

export function deploy(inquiry: Inquiry): Inquiry {
  return { ...inquiry, day: runDay('tomorrow', inquiry.config), deployments: inquiry.deployments + 1 };
}

const shown = (test: (bill: ReturnType<typeof billOf>) => boolean) => ({ day }: Inquiry) => day !== null && test(billOf(day));

const goals: Goal<Inquiry>[] = [
  {
    id: 'cost',
    text: L('The next day costs at most $80. Yesterday cost $63.', 'Ngày kế tiếp tốn tối đa $80. Hôm qua tốn $63.'),
    hint: L(
      'Group the costs by service, and then by result. Two services cost more than yesterday, for two different reasons. The number of tasks explains neither.',
      'Hãy gom chi phí theo dịch vụ, rồi theo kết quả. Có hai dịch vụ tốn hơn hôm qua, vì hai lý do khác nhau. Số tác vụ không giải thích được lý do nào.',
    ),
    done: shown((bill) => bill.cost <= LIMITS.cost),
  },
  {
    id: 'done',
    text: L('Every service finishes at least 98% of its tasks.', 'Mỗi dịch vụ hoàn thành ít nhất 98% tác vụ.'),
    hint: L(
      'Open the most expensive traces and compare two numbers in each timeout: when the gateway stopped waiting, and when the provider was finished. Then ask which kind of work the waiting time was chosen for.',
      'Hãy mở các trace đắt nhất và so hai con số ở mỗi lần timeout: lúc gateway ngừng chờ, và lúc nhà cung cấp làm xong. Rồi hỏi xem thời gian chờ đó được chọn cho loại việc nào.',
    ),
    done: shown((bill) => SERVICE_IDS.every((id) => bill.done[id] >= LIMITS.done)),
  },
  {
    id: 'right',
    text: L('At least 90% of the contracts are read without a mistake.', 'Ít nhất 90% hợp đồng được đọc không sai sót.'),
    hint: L('A cheaper model is an answer to a different question. The contracts cost $40 yesterday, with the model they had.', 'Mô hình rẻ hơn là câu trả lời cho một câu hỏi khác. Hôm qua phần hợp đồng tốn $40, với chính mô hình đó.'),
    done: shown((bill) => bill.contractsRight >= LIMITS.right),
  },
  {
    id: 'layers',
    text: L('No answer is paid for more than 4 times, not even while the provider is slow.', 'Không câu trả lời nào bị trả tiền quá 4 lần, kể cả khi nhà cung cấp chậm.'),
    hint: L(
      'Count the attempts of one lost contract. Three layers try again, and each of them believes that it is the only one. Choose the layer that can afford to wait.',
      'Hãy đếm số lần thử của một hợp đồng bị mất. Có ba lớp cùng thử lại, và lớp nào cũng tưởng chỉ có mình. Hãy chọn lớp có thể thong thả chờ.',
    ),
    done: shown((bill) => bill.worst.paid <= LIMITS.paid),
  },
  {
    id: 'wait',
    text: L('Nobody in the chat waits longer than 25 seconds, not even while the provider hangs.', 'Không ai trong chat phải chờ quá 25 giây, kể cả khi nhà cung cấp bị treo.'),
    hint: L('The change of last night had a good reason. Keep what it does for the chat, and make an exception where it does harm.', 'Thay đổi tối qua có lý do chính đáng. Hãy giữ điều nó làm cho chat, và tạo ngoại lệ ở nơi nó gây hại.'),
    done: shown((bill) => bill.chatWait.seconds <= LIMITS.wait),
  },
];

export const billTask: Task<Inquiry> = {
  id: 'the-runaway-bill',
  scored: true,
  mode: 'state',
  brief: L(
    'Yesterday the AI services of your company cost $63. Today they cost more than ten times as much. The number of customers is the same, no team reports a failure, and nobody has started anything new.\n\nLook at both days: costs, traces, the course of the day, and the list of changes. Then set the configuration and **deploy** it. The next day runs with it, and it will not be a calm one: the main provider will hang for some minutes in the morning and be very slow in the afternoon. All five goals have to hold on that day. A deployment that misses one costs points.',
    'Hôm qua các dịch vụ AI của công ty bạn tốn $63. Hôm nay chúng tốn hơn gấp mười lần. Số khách hàng vẫn vậy, không nhóm nào báo sự cố, và không ai vừa khởi động thứ gì mới.\n\nHãy xem cả hai ngày: chi phí, trace, diễn biến trong ngày và danh sách thay đổi. Sau đó đặt cấu hình và **triển khai**. Ngày kế tiếp sẽ chạy với cấu hình đó, và nó không êm ả: nhà cung cấp chính sẽ treo vài phút buổi sáng và rất chậm vào buổi chiều. Cả năm mục tiêu phải giữ được trong ngày đó. Mỗi lần triển khai không đạt sẽ bị trừ điểm.',
  ),
  goals,
  debrief: L(
    'The change that started it was reasonable: eight seconds are long enough for a chat. But one timeout for all routes also covered the contracts, which are written in one piece and need up to 25 seconds. The gateway hung up, the provider went on writing and billed the answer, and then three layers did what they were built for. Three deliveries times three library attempts times three gateway attempts are 27 paid answers for one contract that nobody ever received.\n\nBehind it hid a second, smaller cause. Four minutes of trouble in the morning moved the chat to the spare provider, whose only model costs ten times as much, and nothing ever moved it back.\n\nWhat prevents this: a timeout per kind of work, retries in one layer only, an automatic way back from every fallback, an alarm on cost per finished task instead of on the bill, and an alarm on the queue of tasks that were given up.',
    'Thay đổi khơi mào mọi chuyện vốn hợp lý: tám giây là đủ cho một cuộc chat. Nhưng một timeout chung cho mọi tuyến cũng áp lên cả hợp đồng, thứ được viết liền một mạch và cần tới 25 giây. Gateway cúp máy, nhà cung cấp vẫn viết tiếp và tính tiền, rồi ba lớp làm đúng việc chúng được sinh ra để làm. Ba lần giao nhân ba lượt thử của thư viện nhân ba lần thử ở gateway thành 27 câu trả lời đã trả tiền cho một hợp đồng mà không ai nhận được.\n\nĐằng sau đó còn một nguyên nhân thứ hai, nhỏ hơn. Bốn phút trục trặc buổi sáng đẩy chat sang nhà cung cấp dự phòng, nơi mô hình duy nhất đắt gấp mười lần, và không có gì đưa nó trở về.\n\nĐiều ngăn được chuyện này: timeout riêng cho từng loại việc, chỉ thử lại ở một lớp, đường quay về tự động cho mọi fallback, cảnh báo theo chi phí trên mỗi tác vụ hoàn thành thay vì theo hoá đơn, và cảnh báo trên hàng đợi các tác vụ bị bỏ cuộc.',
  ),
  start: () => ({ config: TODAY, day: null, deployments: 0 }),
};

// --- Storage --------------------------------------------------------------------------------

function configFrom(raw: unknown): Config | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const saved = raw as Record<string, unknown>;
  const keys = Object.keys(OPTIONS) as (keyof Config)[];
  if (!keys.every((key) => (OPTIONS[key] as readonly unknown[]).includes(saved[key]))) return null;
  return Object.fromEntries(keys.map((key) => [key, saved[key]])) as unknown as Config;
}

/** The day follows from its configuration, so only that is stored. */
export const keepInquiry: Keep<Inquiry> = {
  pack: ({ config, day, deployments }) => ({ config, deployed: day?.config ?? null, deployments }),
  unpack(raw) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { config, deployed, deployments } = raw as Record<string, unknown>;
    const set = configFrom(config);
    const ran = configFrom(deployed);
    if (!set) return null;
    return { config: set, day: ran && runDay('tomorrow', ran), deployments: typeof deployments === 'number' && deployments > 0 ? Math.floor(deployments) : 0 };
  },
};
