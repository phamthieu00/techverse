import { L, type LocalizedText } from '@techverse/i18n';
import type { Task } from '../../../bench/task';
import type { Keep } from '../../../bench/useTask';
import { say } from '../../../text';
import { at, BEST_SINGLE, CUTS, DEMANDS, holds, profitOf, search, sensible, TOLERANCE, type Cuts, type Demand } from './model';

export type Criterion = Demand | 'one-rule';
export const CRITERIA: readonly Criterion[] = ['one-rule', ...DEMANDS];

export interface FairState {
  cuts: Cuts;
  /** Both districts share one threshold. */
  linked: boolean;
  /** Demands the search has to meet together. */
  demands: readonly Demand[];
  /** The answer to the letter. */
  criterion: Criterion | null;
  reason: Criterion | null;
}

/** Share of the best single-threshold profit that has to remain. */
export const RULE_PROFIT = 0.98;
export const CASE_PROFIT = 0.95;

export const share = (cuts: Cuts): number => profitOf(at(cuts)) / BEST_SINGLE;

export const CRITERION_NAME: Record<Criterion, LocalizedText> = {
  'one-rule': L('One threshold for everybody', 'Một ngưỡng cho tất cả'),
  parity: L('Demographic parity', 'Demographic parity'),
  opportunity: L('Equal opportunity', 'Equal opportunity'),
  'false-yes': L('Equal false positive rate', 'False positive rate bằng nhau'),
  precision: L('Predictive parity', 'Predictive parity'),
};

export const CRITERION_NOTE: Record<Criterion, LocalizedText> = {
  'one-rule': L('the same score leads to the same decision', 'cùng điểm thì cùng quyết định'),
  parity: L('the same share of all applicants gets a yes', 'tỷ lệ được đồng ý trên tổng số người xin là như nhau'),
  opportunity: L('of those who would pay, the same share gets a yes', 'trong những người sẽ trả đủ, tỷ lệ được đồng ý là như nhau'),
  'false-yes': L('of those who would not pay, the same share gets a yes', 'trong những người sẽ không trả đủ, tỷ lệ được đồng ý là như nhau'),
  precision: L('of those with a yes, the same share pays', 'trong những người được đồng ý, tỷ lệ trả đủ là như nhau'),
};

/** Reasons a learner can give. Each belongs to one criterion; only one answers the letter. */
export const REASON: Record<Criterion, LocalizedText> = {
  'one-rule': L('Nobody is treated by district; only the score counts.', 'Không ai bị xét theo khu; chỉ điểm số là đáng kể.'),
  parity: L('Both districts receive the same share of approvals, whoever would pay.', 'Hai khu nhận tỷ lệ chấp thuận như nhau, bất kể ai sẽ trả đủ.'),
  opportunity: L('It compares only people who would have paid, and gives them the same chance.', 'Nó chỉ so những người lẽ ra sẽ trả đủ, và cho họ cơ hội như nhau.'),
  'false-yes': L('It spreads the harm of a wrong yes, a debt somebody cannot pay, evenly.', 'Nó chia đều tác hại của lời đồng ý sai, tức món nợ mà một người không trả nổi.'),
  precision: L('A yes means the same risk for the company in both districts.', 'Một lời đồng ý mang cùng mức rủi ro cho công ty ở cả hai khu.'),
};

/** What a criterion has to do with the complaint, for the feedback under the answer. */
export const ANSWERS_LETTER: Record<Criterion, LocalizedText> = {
  'one-rule': L('This is the rule the letter complains about. With one threshold, payers in the Hills are refused far more often than payers in the Harbour.', 'Đây chính là luật mà bức thư phàn nàn. Với một ngưỡng chung, người sẽ trả đủ ở Khu Đồi bị từ chối thường xuyên hơn hẳn ở Khu Cảng.'),
  parity: L('Parity counts everybody, also those who would not pay. The letter speaks only of people who would have paid, and parity can be met while their chances still differ.', 'Parity đếm tất cả mọi người, kể cả những ai sẽ không trả đủ. Bức thư chỉ nói về người lẽ ra sẽ trả đủ, và parity có thể đạt được trong khi cơ hội của họ vẫn khác nhau.'),
  opportunity: L('It measures exactly what the letter describes: how often a person who would have paid is refused, compared between the districts.', 'Nó đo đúng điều bức thư mô tả: một người lẽ ra sẽ trả đủ bị từ chối thường xuyên tới mức nào, so giữa hai khu.'),
  'false-yes': L('This protects people who would not pay from a wrong yes. The letter is about the opposite mistake, a wrong no.', 'Tiêu chí này bảo vệ người sẽ không trả nổi khỏi lời đồng ý sai. Bức thư nói về lỗi ngược lại, lời từ chối sai.'),
  precision: L('It is met already, or nearly, and the complaint exists all the same. It answers the question of the lender, not that of the refused.', 'Tiêu chí này vốn đã đạt hoặc gần đạt, mà lời phàn nàn vẫn còn đó. Nó trả lời câu hỏi của bên cho trả góp, không phải của người bị từ chối.'),
};

/** The first step a criterion needs, for the feedback when the thresholds do not match the words. */
export function meets(criterion: Criterion, state: FairState): boolean {
  return criterion === 'one-rule' ? state.cuts.harbour === state.cuts.hills : holds(criterion, at(state.cuts));
}

export function caseSolved(state: FairState): boolean {
  return state.criterion === 'opportunity' && state.reason === 'opportunity' && meets('opportunity', state) && sensible(at(state.cuts)) && share(state.cuts) >= CASE_PROFIT;
}

const points = TOLERANCE * 100;

export const fairTask: Task<FairState> = {
  id: 'fair-enough',
  scored: false,
  mode: 'steps',
  brief: L(
    'Tamarind Tours lets customers pay for a trip in instalments. A model gives everyone a **score**, the probability that they will pay in full. It was trained on past customers and never sees where somebody lives. Two districts of the city apply: the **Harbour**, where 80% would pay everything back, and the **Hills**, where 60% would. The bench holds 2,000 people from each and knows how every story ends, which you never do in real life.\n\nThe score is honest: among people with a score of 0.7, about 70% pay, in both districts. Your threshold turns the score into a yes or a no. Find out what “fair” can mean here.',
    'Tamarind Tours cho khách trả góp tiền chuyến đi. Một mô hình cho mỗi người một **điểm**, tức xác suất người đó trả đủ. Nó được huấn luyện từ khách cũ và không bao giờ thấy ai sống ở đâu. Có hai khu của thành phố nộp đơn: **Khu Cảng**, nơi 80% sẽ trả đủ, và **Khu Đồi**, nơi 60% sẽ trả đủ. Bàn thí nghiệm có 2.000 người mỗi khu và biết trước kết cục của từng người, điều bạn không bao giờ có ngoài đời.\n\nĐiểm số này trung thực: trong những người có điểm 0,7 thì khoảng 70% trả đủ, ở cả hai khu. Ngưỡng của bạn biến điểm thành có hoặc không. Hãy tìm hiểu xem “công bằng” ở đây có thể nghĩa là gì.',
  ),
  goals: [
    {
      id: 'rule',
      text: say('Begin with **one threshold for both** districts, and earn at least {p}% of the best profit such a rule can reach.', 'Bắt đầu với **một ngưỡng cho cả hai** khu, và đạt ít nhất {p}% mức lợi nhuận tốt nhất mà luật này có thể đạt.', { p: RULE_PROFIT * 100 }),
      hint: L('A paid plan earns €50, a default loses €150. A yes pays off on average from a probability of 150 / (50 + 150) = 0.75. Because of chance in the sample, values a little below do just as well.', 'Một hợp đồng trả đủ lãi €50, một lần vỡ nợ mất €150. Trung bình, lời đồng ý có lợi từ xác suất 150 / (50 + 150) = 0,75. Vì mẫu có ngẫu nhiên, vài giá trị thấp hơn một chút cũng tốt ngang thế.'),
      done: (state) => state.cuts.harbour === state.cuts.hills && share(state.cuts) >= RULE_PROFIT,
      show: (state) => ({ ...state, linked: true, cuts: { harbour: 0.74, hills: 0.74 } }),
    },
    {
      id: 'parity',
      text: say('Read the four comparisons: the yes means the same in both districts, and yet payers in the Hills are refused more often. Now separate the thresholds and reach **demographic parity**: selection rates at most {n} points apart, with 10% to 90% approved in each district.', 'Hãy đọc bốn phép so sánh: lời đồng ý có cùng ý nghĩa ở hai khu, vậy mà người sẽ trả đủ ở Khu Đồi vẫn bị từ chối nhiều hơn. Giờ hãy tách hai ngưỡng và đạt **demographic parity**: tỷ lệ chấp thuận chênh nhau tối đa {n} điểm phần trăm, và mỗi khu có từ 10% tới 90% được chấp thuận.', { n: points }),
      hint: L('Approve fewer people in the Harbour, or more in the Hills, or both. Lower the threshold of the Hills to about 0.58 and raise the other one until the bars meet.', 'Chấp thuận ít hơn ở Khu Cảng, hoặc nhiều hơn ở Khu Đồi, hoặc cả hai. Hạ ngưỡng của Khu Đồi xuống khoảng 0,58 rồi nâng ngưỡng kia tới khi hai thanh bằng nhau.'),
      done: (state) => holds('parity', at(state.cuts)) && sensible(at(state.cuts)),
      show: (state) => ({ ...state, linked: false, cuts: { harbour: 0.88, hills: 0.58 } }),
    },
    {
      id: 'odds',
      text: say('Parity gives a yes to more people in the Hills who cannot pay. Try another idea: the same chance for everyone who **would pay**, and the same rate of wrong approvals among those who would **not**. Both gaps at most {n} points.', 'Parity đồng ý thêm cho cả những người ở Khu Đồi không trả nổi. Hãy thử ý khác: cơ hội như nhau cho mọi người **sẽ trả đủ**, và tỷ lệ chấp thuận nhầm như nhau trong những người **sẽ không** trả đủ. Cả hai khoảng chênh tối đa {n} điểm phần trăm.', { n: points }),
      hint: L('Both gaps close at the same pair of thresholds, because payers and non-payers are equally easy to tell apart in both districts. Tick the two demands in the search and look at the map: a band of pairs meets both. A Harbour threshold of 0.78 goes with one near 0.6 in the Hills.', 'Hai khoảng chênh khép lại ở cùng một cặp ngưỡng, vì ở hai khu, người trả đủ và người không trả đủ dễ phân biệt như nhau. Hãy đánh dấu hai yêu cầu này trong phần tìm kiếm và nhìn bản đồ: có một dải các cặp đạt cả hai. Ngưỡng 0,78 ở Khu Cảng đi với ngưỡng gần 0,6 ở Khu Đồi.'),
      done: (state) => holds('opportunity', at(state.cuts)) && holds('false-yes', at(state.cuts)) && sensible(at(state.cuts)),
      show: (state) => ({ ...state, linked: false, cuts: { harbour: 0.78, hills: 0.6 }, demands: ['opportunity', 'false-yes'] }),
    },
    {
      id: 'conflict',
      text: L('Now a yes no longer means the same: more of the approved people in the Hills default. Use the search over all 2,401 pairs of thresholds. Keep the two demands from the last step and add one more, so that **no pair is left**.', 'Giờ lời đồng ý không còn cùng ý nghĩa: trong những người được chấp thuận ở Khu Đồi có nhiều người vỡ nợ hơn. Hãy tìm trên cả 2.401 cặp ngưỡng. Giữ hai yêu cầu của bước trước và thêm một yêu cầu nữa, sao cho **không còn cặp nào**.'),
      hint: L('Tick equal opportunity and the equal false positive rate, then add either of the other two. The base rates of 80% and 60% do the rest.', 'Đánh dấu equal opportunity và false positive rate bằng nhau, rồi thêm một trong hai yêu cầu còn lại. Hai tỷ lệ nền 80% và 60% lo phần còn lại.'),
      done: (state) => state.demands.includes('opportunity') && state.demands.includes('false-yes') && state.demands.length >= 3 && search(state.demands).found === 0,
      show: (state) => ({ ...state, demands: ['opportunity', 'false-yes', 'precision'] }),
    },
    {
      id: 'decide',
      text: say('A letter from the consumer council: “In the Hills, people who **pay reliably** are refused more often than in the Harbour.” Choose the criterion that answers this complaint and the reason for it, set the thresholds so that it holds, and keep at least {p}% of the profit of the single rule.', 'Thư của hội bảo vệ người tiêu dùng: “Ở Khu Đồi, người **trả nợ đàng hoàng** bị từ chối nhiều hơn ở Khu Cảng.” Hãy chọn tiêu chí giải đáp lời phàn nàn này cùng lý do, đặt ngưỡng sao cho tiêu chí đó đạt, và giữ ít nhất {p}% lợi nhuận của luật một ngưỡng.', { p: CASE_PROFIT * 100 }),
      hint: L('Ask which group of people the letter compares. It does not speak of all applicants, nor of those who were approved. Then find a pair for that criterion which earns enough; the search names the best one.', 'Hãy hỏi bức thư so sánh nhóm người nào. Nó không nói về mọi người nộp đơn, cũng không nói về người đã được chấp thuận. Sau đó tìm một cặp ngưỡng đạt tiêu chí đó mà vẫn đủ lợi nhuận; phần tìm kiếm chỉ ra cặp tốt nhất.'),
      done: caseSolved,
      show: (state) => ({ ...state, linked: false, cuts: { harbour: 0.78, hills: 0.6 }, criterion: 'opportunity', reason: 'opportunity' }),
    },
  ],
  debrief: L(
    'The model was calibrated and blind to the district, and one rule applied to all. Still, the errors fell on the two districts unequally, because their base rates differ. With different base rates and an imperfect score, equal error rates and an equal meaning of a yes cannot hold together. That is arithmetic, shown in 2016 by Kleinberg, Mullainathan and Raghavan and by Chouldechova, so no better optimiser removes it. Somebody has to decide which error matters most in this case, and write down why.\n\nTwo warnings before you do this at work. A different threshold for each group can itself be unlawful discrimination, so ask a lawyer before you build one. And a threshold only shares out the errors that the score makes. Better data about people with a thin history makes fewer of them, and it is worth asking first where the difference in base rates comes from.',
    'Mô hình đã được hiệu chuẩn, không biết ai ở khu nào, và một luật áp dụng cho tất cả. Vậy mà lỗi vẫn rơi không đều lên hai khu, vì tỷ lệ nền của chúng khác nhau. Khi tỷ lệ nền khác nhau và điểm số không hoàn hảo, tỷ lệ lỗi bằng nhau và ý nghĩa bằng nhau của lời đồng ý không thể cùng đúng. Đó là số học, được Kleinberg, Mullainathan và Raghavan cùng Chouldechova chỉ ra năm 2016, nên không bộ tối ưu nào xoá được. Phải có người quyết định lỗi nào quan trọng nhất trong trường hợp này, và ghi lại vì sao.\n\nHai cảnh báo trước khi làm việc này trong thực tế. Ngưỡng khác nhau cho từng nhóm có thể chính là phân biệt đối xử trái luật, nên hãy hỏi luật sư trước khi xây. Và ngưỡng chỉ chia lại những lỗi mà điểm số gây ra. Dữ liệu tốt hơn về những người có lịch sử mỏng làm số lỗi ít đi, và trước hết nên hỏi khoảng chênh về tỷ lệ nền từ đâu mà có.',
  ),
  start: () => ({ cuts: { harbour: 0.5, hills: 0.5 }, linked: true, demands: [], criterion: null, reason: null }),
};

export const fairKeep: Keep<FairState> = {
  pack: (state) => state,
  unpack: (raw) => {
    const saved = raw as Partial<Record<keyof FairState, unknown>> | null | undefined;
    const cuts = saved?.cuts as Partial<Record<string, unknown>> | null | undefined;
    const cut = (value: unknown) => CUTS.find((entry) => entry === value);
    const harbour = cut(cuts?.harbour);
    const hills = cut(cuts?.hills);
    if (!saved || harbour === undefined || hills === undefined) return null;
    const { demands } = saved;
    const criterion = (value: unknown) => CRITERIA.find((entry) => entry === value) ?? null;
    return {
      cuts: { harbour, hills },
      linked: saved.linked === true && harbour === hills,
      demands: Array.isArray(demands) ? DEMANDS.filter((demand) => demands.includes(demand)) : [],
      criterion: criterion(saved.criterion),
      reason: criterion(saved.reason),
    };
  },
};
