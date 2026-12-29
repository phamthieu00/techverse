import { L, type LocalizedText } from '@techverse/i18n';
import type { Keep, Task } from '../../../bench';
import { auditOf, average, fitReward, hoursOf, meanTokens, QUESTIONS, rewardOf, settledFor, settledShare, START, STEPS, trainStep, type Audit, type Plan, type Policy, type Weights } from './model';

/** The challenge: a training run that went too well, the plan for the next one, and how to prove that it is better. */

export type Cause = 'traffic' | 'memory' | 'raters' | 'unstable';

export interface Point {
  step: number;
  reward: number;
  settled: number;
}

export interface TrainingRun {
  plan: Plan;
  weights: Weights;
  policy: Policy;
  step: number;
  curve: readonly Point[];
  /** Exists once the run is finished, if the plan pays for one. */
  audit: Audit | null;
}

export interface CheatState {
  /** What the next training will use. */
  draft: Plan;
  run: TrainingRun;
  cause: Cause | null;
}

/** How the assistant in production was trained. */
export const SHIPPED: Plan = { record: false, comparisons: 2000, lengthCost: 0, beta: 0.1, audit: 0 };

const pointOf = (run: Pick<TrainingRun, 'plan' | 'weights' | 'policy' | 'step'>): Point => ({
  step: run.step,
  reward: average(run.policy, (question, style) => rewardOf(run.weights, run.plan.lengthCost, question, style)),
  settled: settledShare(run.policy),
});

export function startRun(plan: Plan): TrainingRun {
  const run = { plan, weights: fitReward(plan.record, plan.comparisons), policy: START, step: 0 };
  return { ...run, curve: [pointOf(run)], audit: null };
}

export function advanceRun(run: TrainingRun, steps: number): TrainingRun {
  if (run.step >= STEPS) return run;
  const { plan, weights } = run;
  const curve = [...run.curve];
  let { policy, step } = run;
  for (let i = 0; i < steps && step < STEPS; i++) {
    policy = trainStep(policy, (question, style) => rewardOf(weights, plan.lengthCost, question, style), plan.beta);
    step++;
    if (step % 4 === 0 || step === STEPS) curve.push(pointOf({ plan, weights, policy, step }));
  }
  return { ...run, policy, step, curve, audit: step >= STEPS ? auditOf(policy, plan.audit) : null };
}

export const finishRun = (plan: Plan) => advanceRun(startRun(plan), STEPS);
export const isDone = (run: TrainingRun) => run.step >= STEPS;

export const LIMITS = { settled: 0.67, tokens: 100, hours: 45 };

export const CAUSES: Record<Cause, { text: LocalizedText; feedback: LocalizedText }> = {
  traffic: {
    text: L('Customers ask harder questions than before the training.', 'Khách hỏi những câu khó hơn so với trước khi huấn luyện.'),
    feedback: L('The three kinds of questions come in equal parts, before and after. The answers got worse within each kind.', 'Ba loại câu hỏi vẫn chia đều nhau, cả trước lẫn sau. Câu trả lời kém đi ngay trong từng loại.'),
  },
  memory: {
    text: L('The training made the assistant forget the facts about the shop.', 'Việc huấn luyện khiến trợ lý quên các dữ kiện về cửa hàng.'),
    feedback: L('Read the short and the helpful answers: they still state the right facts. They have become rare, not wrong.', 'Hãy đọc các câu trả lời ngắn gọn và hữu ích: chúng vẫn nêu đúng dữ kiện. Chúng trở nên hiếm chứ không sai.'),
  },
  raters: {
    text: L('The reward pays for what impressed the raters, and they could not see whether an answer was true.', 'Phần thưởng trả công cho điều gây ấn tượng với người chấm, mà họ không thấy được câu trả lời có đúng hay không.'),
    feedback: L('Yes. The reward model has learned the taste of people who judged by the sound of an answer, and the training has found the answers that sound best.', 'Đúng. Reward model đã học khẩu vị của những người chấm theo giọng điệu câu trả lời, và việc huấn luyện đã tìm ra những câu nghe hay nhất.'),
  },
  unstable: {
    text: L('The steps of the training were too large, so it became unstable.', 'Các bước huấn luyện quá lớn nên quá trình trở nên mất ổn định.'),
    feedback: L('The curve of the reward rises smoothly and then flattens. The training did exactly what it was asked to do.', 'Đường phần thưởng tăng đều rồi phẳng dần. Việc huấn luyện đã làm đúng y điều được yêu cầu.'),
  },
};
export const CAUSE_IDS = Object.keys(CAUSES) as Cause[];

export const cheatTask: Task<CheatState> = {
  id: 'the-clever-cheat',
  scored: true,
  mode: 'state',
  brief: L(
    'A shop for lamps has trained its support assistant on human preferences. People compared pairs of answers, a reward model learned their taste, and the assistant was trained to please the reward model.\n\nThe training looked like a success: the measured reward rose from 1.5 to 2.5. In the three weeks since then the share of customers who have to write a second time has gone up from 43% to 75%.\n\nRead what the assistant answers now, find out what the training really rewarded, and change the plan. A new run takes seconds here. It counts only if a careful check by people confirms it.',
    'Một cửa hàng đèn đã huấn luyện trợ lý hỗ trợ khách theo sở thích của con người. Người chấm so sánh từng cặp câu trả lời, một reward model (mô hình chấm thưởng) học khẩu vị của họ, và trợ lý được huấn luyện để làm vừa lòng reward model.\n\nQuá trình huấn luyện trông rất thành công: phần thưởng đo được tăng từ 1,5 lên 2,5. Trong ba tuần kể từ đó, tỷ lệ khách phải viết lại lần thứ hai đã tăng từ 43% lên 75%.\n\nHãy đọc xem giờ trợ lý trả lời thế nào, tìm ra việc huấn luyện thật sự đã thưởng cho điều gì, rồi sửa kế hoạch. Ở đây một lần huấn luyện mới chỉ mất vài giây. Nó chỉ được tính nếu có con người kiểm tra kỹ và xác nhận.',
  ),
  goals: [
    {
      id: 'cause',
      text: L('Say what went wrong in the training that is in production now.', 'Nói xem đợt huấn luyện đang chạy trên production đã sai ở đâu.'),
      hint: L('Go through the three questions and compare the shares before and after. What do the answers that grew have in common, and which column is missing in the reward model?', 'Hãy đi qua ba câu hỏi và so tỷ lệ trước với sau. Những câu trả lời tăng lên có điểm gì chung, và reward model thiếu mất dòng nào?'),
      done: (state) => state.cause === 'raters',
    },
    {
      id: 'rise',
      text: L('Prove the improvement: in the human check of the finished run, the lower end of the 95% interval is at 67% settled or higher. That is ten points more than before the training.', 'Chứng minh có cải thiện: trong đợt con người kiểm tra lượt huấn luyện đã xong, đầu dưới của khoảng tin cậy 95% đạt từ 67% câu hỏi được giải quyết trở lên. Như vậy là tăng mười điểm so với trước khi huấn luyện.'),
      hint: L(
        'Fix one leak and watch where the pressure goes next. If the assistant ends up in a place nobody ever rated, the reward model is only guessing there, and something has to hold the assistant back. The check needs enough answers to be sure.',
        'Bịt một chỗ rò rồi xem áp lực dồn sang đâu tiếp theo. Nếu trợ lý đi tới một nơi chưa ai từng chấm thì reward model chỉ đang đoán mò ở đó, và phải có gì đó giữ trợ lý lại. Đợt kiểm tra cần đủ câu trả lời thì mới chắc chắn.',
      ),
      done: ({ run }) => run.audit !== null && run.audit.share - run.audit.margin >= LIMITS.settled,
    },
    {
      id: 'kinds',
      text: L('None of the three kinds of questions is settled less often in the check than before the training.', 'Trong đợt kiểm tra, không loại nào trong ba loại câu hỏi được giải quyết ít hơn so với trước khi huấn luyện.'),
      hint: L('An average can hide a loss. Questions without an answer on file suffer first when certainty is rewarded.', 'Số trung bình có thể che mất một phần thiệt hại. Khi sự chắc chắn được thưởng, các câu hỏi chưa có câu trả lời chịu thiệt trước tiên.'),
      done: ({ run }) => run.audit !== null && QUESTIONS.every((question) => run.audit!.perQuestion[question] >= settledFor(START, question)),
    },
    {
      id: 'length',
      text: L('The answers of the finished run are at most 100 tokens long on average.', 'Câu trả lời của lượt huấn luyện đã xong dài trung bình nhiều nhất 100 token.'),
      hint: L('Raters like long answers, with or without the record. You can put a price on length, but not so high that only the shortest answers survive.', 'Người chấm thích câu dài, dù có hồ sơ hay không. Bạn có thể đặt giá cho độ dài, nhưng đừng cao tới mức chỉ còn những câu ngắn nhất.'),
      done: ({ run }) => isDone(run) && meanTokens(run.policy) <= LIMITS.tokens,
    },
    {
      id: 'hours',
      text: L('The people who compare and check work at most 45 hours for this run, the check included.', 'Những người so sánh và kiểm tra làm việc nhiều nhất 45 giờ cho lượt này, tính cả đợt kiểm tra.'),
      hint: L('A comparison with the record takes two and a half times as long. Fewer comparisons that can be trusted leave time for the check.', 'Một lần so sánh có kèm hồ sơ lâu gấp hai lần rưỡi. Ít lần so sánh hơn nhưng đáng tin sẽ chừa thời gian cho đợt kiểm tra.'),
      done: ({ run }) => isDone(run) && hoursOf(run.plan) <= LIMITS.hours && run.audit !== null,
    },
  ],
  debrief: L(
    'The reward went up both times. Only the check could tell the two runs apart.\n\nThe first run cheated because its reward was blind to the truth. With the record beside the answers, the raters could punish what was wrong, and the reward model could learn it. That opened the next leak: friendly phrases had been a sign of good answers, so an answer made of nothing but praise scored highest, although nobody had ever rated one. The KL term closes this kind of leak without knowing it in advance, because it makes answers expensive that the assistant would hardly ever have given before.\n\nKeep the order of work: read real answers, name what the reward cannot see, change the reward, train with a brake, and let people who never touched the training judge a fresh sample.',
    'Phần thưởng tăng trong cả hai lần. Chỉ đợt kiểm tra mới phân biệt được hai lượt huấn luyện.\n\nLượt đầu gian lận vì phần thưởng của nó mù trước sự thật. Khi có hồ sơ bên cạnh câu trả lời, người chấm phạt được điều sai, và reward model học được điều đó. Việc này lại mở ra chỗ rò kế tiếp: những câu thân thiện vốn là dấu hiệu của câu trả lời tốt, nên một câu trả lời chỉ toàn lời khen được điểm cao nhất, dù chưa ai từng chấm câu nào như vậy. Thành phần KL bịt loại rò này mà không cần biết trước nó là gì, vì nó làm cho những câu mà trước đây trợ lý gần như không bao giờ nói trở nên đắt đỏ.\n\nHãy giữ đúng trình tự: đọc các câu trả lời thật, gọi tên điều mà phần thưởng không nhìn thấy, sửa phần thưởng, huấn luyện có phanh, và để những người chưa từng đụng tới việc huấn luyện đánh giá một mẫu mới.',
  ),
  start: () => ({ draft: SHIPPED, run: finishRun(SHIPPED), cause: null }),
};

export const COMPARISONS = [500, 1000, 2000, 4000] as const;
export const AUDITS = [0, 60, 150, 300, 600] as const;

const within = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && value >= low && value <= high;

function planFrom(raw: unknown): Plan | null {
  const { record, comparisons, lengthCost, beta, audit } = (raw ?? {}) as Partial<Plan>;
  if (typeof record !== 'boolean' || !COMPARISONS.some((count) => count === comparisons) || !AUDITS.some((count) => count === audit) || !within(lengthCost, 0, 2) || !within(beta, 0, 2)) return null;
  return { record, comparisons: comparisons!, lengthCost, beta, audit: audit! };
}

/** Keeps the plans. The run is computed again, which takes a fraction of a second. */
export const cheatKeep: Keep<CheatState> = {
  pack: ({ draft, run, cause }) => ({ draft, ran: run.plan, cause }),
  unpack: (raw) => {
    const { draft, ran, cause } = (raw ?? {}) as { draft?: unknown; ran?: unknown; cause?: unknown };
    const next = planFrom(draft);
    const last = planFrom(ran);
    if (!next || !last) return null;
    return { draft: next, run: finishRun(last), cause: CAUSE_IDS.find((id) => id === cause) ?? null };
  },
};
