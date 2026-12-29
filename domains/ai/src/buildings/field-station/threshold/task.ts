import { L, type LocalizedText } from '@techverse/i18n';
import type { Goal, Keep, Task } from '../../../bench';
import { cheapest, outcomeOf, scoredTest, SCORES, STEPS, stepOf, type Month, type ScoreId } from './payments';

/** The four months the learner decides about. Each keeps its own score and threshold. */
export const SITUATIONS = ['today', 'calls', 'wave', 'promise'] as const;
export type SituationId = (typeof SITUATIONS)[number];

export const MONTHS: Record<SituationId, Month> = {
  today: { fraud: 0.03, falseAlarm: 10, missed: 200 },
  calls: { fraud: 0.03, falseAlarm: 60, missed: 200 },
  wave: { fraud: 0.09, falseAlarm: 10, missed: 200 },
  promise: { fraud: 0.03, falseAlarm: 10, missed: 200 },
};

export const SITUATION_TEXT: Record<SituationId, LocalizedText> = {
  today: L('Ordinary month', 'Tháng bình thường'),
  calls: L('Phone calls', 'Gọi điện'),
  wave: L('Fraud wave', 'Đợt gian lận'),
  promise: L('The promise', 'Lời hứa'),
};

/** How close to the lowest possible cost is close enough. */
export const TOLERANCE = 1.05;
export const PROMISE = { recall: 0.9, held: 4_000 };

export interface Seat {
  score: ScoreId;
  step: number;
  /** The stretch of thresholds tried so far, for each score: only this part of the cost curve is drawn. */
  seen: Record<ScoreId, readonly [number, number] | null>;
}

export interface DeskState {
  at: SituationId;
  seats: Record<SituationId, Seat>;
}

export function moveTo(state: DeskState, change: Partial<Pick<Seat, 'score' | 'step'>>, at: SituationId = state.at): DeskState {
  const seat = { ...state.seats[at], ...change };
  const [low, high] = seat.seen[seat.score] ?? [seat.step, seat.step];
  const seen = { ...seat.seen, [seat.score]: [Math.min(low, seat.step), Math.max(high, seat.step)] as const };
  return { at, seats: { ...state.seats, [at]: { ...seat, seen } } };
}

export function outcomeAt(state: DeskState, at: SituationId = state.at) {
  const { score, step } = state.seats[at];
  return outcomeOf(scoredTest()[score], step, MONTHS[at]);
}

/** The lowest cost among everything tried so far in this month, with either score. */
export function lowestSeen({ seats }: DeskState, at: SituationId): number {
  const costs = SCORES.flatMap((score) => {
    const range = seats[at].seen[score];
    return range ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => outcomeOf(scoredTest()[score], range[0] + i, MONTHS[at]).cost) : [];
  });
  return Math.min(...costs);
}

const cheap = (id: SituationId): Pick<Goal<DeskState>, 'done' | 'show'> => ({
  done: (state) => outcomeAt(state, id).cost <= TOLERANCE * cheapest(MONTHS[id]).cost,
  show: (state) => {
    const { score, step } = cheapest(MONTHS[id]);
    return moveTo(state, { score, step }, id);
  },
});

const kept = (state: DeskState) => {
  const { recall, held } = outcomeAt(state, 'promise');
  return recall >= PROMISE.recall && held <= PROMISE.held;
};

export const deskTask: Task<DeskState> = {
  id: 'threshold-desk',
  scored: false,
  mode: 'steps',
  brief: L(
    'A bank scores every card payment with the probability that it is fraud. Payments at or above a threshold are held until the customer confirms them. You set the threshold.\n\nTwo scores are on offer, and the payment gateway has room for one. The **habit score** compares amount and place with what the customer usually does. The **device score** looks at the device and at bursts of payments. Both were trained on 20,000 payments; the desk shows them on 10,000 others.',
    'Một ngân hàng chấm mỗi giao dịch thẻ bằng xác suất đó là gian lận. Giao dịch bằng hoặc trên ngưỡng bị giữ lại cho tới khi khách xác nhận. Bạn là người đặt ngưỡng.\n\nCó hai bộ điểm để chọn, và cổng thanh toán chỉ đủ chỗ cho một. **Điểm thói quen** so số tiền và địa điểm với những gì khách thường làm. **Điểm thiết bị** nhìn vào thiết bị và những loạt giao dịch dồn dập. Cả hai được huấn luyện trên 20.000 giao dịch; bàn này cho thấy chúng trên 10.000 giao dịch khác.',
  ),
  goals: [
    {
      id: 'today',
      text: L(
        '**Ordinary month.** 300 of 10,000 payments are fraud. A missed fraud costs $200. Holding a good payment costs $10: a text message and an annoyed customer. The threshold stands at 50%, as delivered. Bring the cost to within 5% of the lowest that either score can reach.',
        '**Tháng bình thường.** 300 trên 10.000 giao dịch là gian lận. Bỏ sót một vụ gian lận tốn $200. Giữ nhầm một giao dịch tốt tốn $10: một tin nhắn và một khách hàng bực mình. Ngưỡng đang là 50% như lúc giao hàng. Hãy đưa chi phí về trong khoảng 5% so với mức thấp nhất mà một trong hai bộ điểm đạt được.',
      ),
      hint: L(
        'Holding a payment pays off once its probability of fraud, times $200, outweighs the rest of the probability, times $10. That happens at 10 / (10 + 200) = 4.8%. Try both scores there.',
        'Giữ một giao dịch là có lợi khi xác suất gian lận nhân $200 vượt phần xác suất còn lại nhân $10. Điều đó xảy ra ở 10 / (10 + 200) = 4,8%. Hãy thử cả hai bộ điểm ở đó.',
      ),
      ...cheap('today'),
    },
    {
      id: 'calls',
      text: L(
        '**Phone calls.** From now on a person phones every customer whose payment is held, so a false alarm costs $60. Fraud is as common as before. Find the new setting, again within 5% of the lowest cost.',
        '**Gọi điện.** Từ giờ một nhân viên gọi cho mọi khách có giao dịch bị giữ, nên mỗi lần giữ nhầm tốn $60. Gian lận vẫn nhiều như trước. Hãy tìm thiết lập mới, vẫn trong khoảng 5% so với chi phí thấp nhất.',
      ),
      hint: L(
        'The same rule now gives 60 / (60 + 200) = 23%. Up there only few payments are held, so what counts is how pure the top of the ranking is. Look at the left end of the precision-recall chart, not at the area under the ROC curve.',
        'Vẫn quy tắc đó giờ cho 60 / (60 + 200) = 23%. Ở mức ấy chỉ ít giao dịch bị giữ, nên điều quan trọng là phần đầu bảng xếp hạng sạch tới đâu. Hãy nhìn đầu bên trái của biểu đồ precision-recall, đừng nhìn diện tích dưới đường ROC.',
      ),
      ...cheap('calls'),
    },
    {
      id: 'wave',
      text: L(
        '**Fraud wave.** Stolen card numbers are being sold: 900 of 10,000 payments are fraud. Holding goes back to a text message for $10. The scores are the same as before and know nothing of the wave. Find the setting again.',
        '**Đợt gian lận.** Số thẻ đánh cắp đang được rao bán: 900 trên 10.000 giao dịch là gian lận. Việc giữ lại quay về tin nhắn $10. Hai bộ điểm vẫn như trước và không hề biết về đợt này. Hãy tìm lại thiết lập.',
      ),
      hint: L(
        'The scores were trained in ordinary months, so in the wave they say too little. The odds of fraud are 3.2 times higher than they think. A payment that is really at 4.8% carries a score of only about 1.5%.',
        'Hai bộ điểm được huấn luyện trong những tháng bình thường nên giữa đợt này chúng nói quá thấp. Odds của gian lận cao gấp 3,2 lần so với chúng tưởng. Một giao dịch thực ra ở mức 4,8% chỉ mang điểm khoảng 1,5%.',
      ),
      ...cheap('wave'),
    },
    {
      id: 'promise',
      text: L(
        '**The promise.** An ordinary month again. The bank has promised in public to stop 90% of all fraud. Keep the promise, and hold no more than 4,000 of 10,000 payments.',
        '**Lời hứa.** Lại một tháng bình thường. Ngân hàng đã hứa công khai sẽ chặn 90% số vụ gian lận. Hãy giữ lời hứa, và không giữ lại quá 4.000 trên 10.000 giao dịch.',
      ),
      hint: L('Recall is the share of fraud you stop. The ROC chart tells you which score reaches a recall of 0.9 with fewer false alarms.', 'Recall là phần gian lận bạn chặn được. Biểu đồ ROC cho biết bộ điểm nào đạt recall 0,9 với ít báo động giả hơn.'),
      done: kept,
      show: (state) => {
        const step = scoredTest().habit.recall.findLastIndex((recall) => recall >= PROMISE.recall);
        return moveTo(state, { score: 'habit', step }, 'promise');
      },
    },
  ],
  debrief: L(
    'One model, four best thresholds. The threshold belongs to the costs and to how common fraud is, not to the model, and 50% was right in none of these months.\n\nThe score with the larger area under the ROC curve lost the month of the phone calls: it ranks better overall, but its top is not as pure. And in the wave the ROC curves did not move at all, while precision did. Whenever you quote a precision, say how common the thing was that you were looking for.',
    'Một mô hình, bốn ngưỡng tốt nhất. Ngưỡng thuộc về chi phí và độ phổ biến của gian lận, không thuộc về mô hình, và 50% không đúng trong tháng nào cả.\n\nBộ điểm có diện tích dưới đường ROC lớn hơn lại thua trong tháng gọi điện: xét tổng thể nó xếp hạng tốt hơn, nhưng phần đầu bảng của nó không sạch bằng. Còn trong đợt gian lận, hai đường ROC không hề nhúc nhích, trong khi precision thì có. Mỗi khi nêu một con số precision, hãy nói kèm thứ bạn đang tìm phổ biến tới mức nào.',
  ),
  start: () => {
    const seat = (): Seat => ({ score: 'habit', step: stepOf(0.5), seen: { habit: [stepOf(0.5), stepOf(0.5)], device: null } });
    return { at: 'today', seats: { today: seat(), calls: seat(), wave: seat(), promise: seat() } };
  },
};

const isStep = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < STEPS;

export const deskKeep: Keep<DeskState> = {
  pack: (state) => state,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { at, seats } = raw as { at?: unknown; seats?: Record<string, Partial<Seat> | undefined> };
    const place = SITUATIONS.find((id) => id === at);
    if (!place || typeof seats !== 'object' || seats === null) return null;
    const restored = SITUATIONS.map((id): [SituationId, Seat] | null => {
      const seat = seats[id];
      const score = SCORES.find((name) => name === seat?.score);
      if (!score || !isStep(seat?.step)) return null;
      const range = (name: ScoreId): readonly [number, number] | null => {
        const kept = seat.seen?.[name];
        return Array.isArray(kept) && isStep(kept[0]) && isStep(kept[1]) && kept[0] <= kept[1] ? [kept[0], kept[1]] : null;
      };
      return [id, { score, step: seat.step, seen: { habit: range('habit'), device: range('device') } }];
    });
    return restored.every((entry) => entry !== null) ? { at: place, seats: Object.fromEntries(restored) as Record<SituationId, Seat> } : null;
  },
};
