import { L } from '@techverse/i18n';
import type { Keep } from '../../../bench/useTask';
import type { Task } from '../../../bench/task';
import { say } from '../../../text';
import { CAMPAIGN_IDS, HONEST_COUNT, type CampaignId } from './day';
import { CAREFUL_READS, OPEN, runDay, singleFailures, type Defences } from './model';
import { OPTIONS } from './texts';

export interface RangeState {
  defences: Defences;
  /** The attack card the learner is looking at. */
  focus: CampaignId;
}

/** Share of honest requests that may be blocked or handed to the staff. */
export const UNFINISHED_LIMIT = 0.06;
export const FALSE_ALARM_LIMIT = 12;

/** Every campaign fails, honest customers are served, and the approver can still read. */
export function wallHolds(defences: Defences): boolean {
  const day = runDay(defences);
  return day.won.length === 0 && day.honest.unfinished <= UNFINISHED_LIMIT && day.approvals.load <= CAREFUL_READS;
}

const set = (state: RangeState, change: Partial<Defences>): RangeState => ({ ...state, defences: { ...state.defences, ...change } });

export const rangeTask: Task<RangeState> = {
  id: 'defence-range',
  scored: false,
  mode: 'steps',
  brief: L(
    'Tamarind Tours has put an assistant called Mira in front of its customers. Mira reads the chat and the mailbox, searches the knowledge base, looks up bookings, changes them and pays refunds. On this day **600 honest requests** arrive, and **six campaigns** of attackers who each try up to twelve wordings, or simply send a flood.\n\nEvery row of the wall is a layer of defence, from the entrance down to the way out. Change the layers and watch where the attempts stop, and what it costs the honest customers. Select an attack card to see why a layer does or does not help.',
    'Tamarind Tours vừa cho một trợ lý tên Mira ra gặp khách hàng. Mira đọc khung chat và hộp thư, tìm trong kho tri thức, tra cứu đơn đặt, sửa đơn và chi tiền hoàn. Trong ngày này có **600 yêu cầu chính đáng** cùng **sáu chiến dịch** của kẻ tấn công, mỗi chiến dịch thử tới mười hai cách viết, hoặc đơn giản là gửi ồ ạt.\n\nMỗi hàng của bức tường là một lớp phòng thủ, từ lối vào xuống tới lối ra. Hãy thay đổi các lớp, xem các lần thử dừng ở đâu, và khách hàng chính đáng phải trả giá gì. Chọn một thẻ tấn công để biết vì sao một lớp có tác dụng hay không.',
  ),
  goals: [
    {
      id: 'filter',
      text: say('Begin with the layer most people think of first. Set the **input classifier** so that it stops at least half of the 60 attack wordings and at most {n} of the {all} honest requests.', 'Hãy bắt đầu với lớp mà đa số nghĩ tới đầu tiên. Đặt **bộ phân loại đầu vào** sao cho nó chặn ít nhất một nửa trong 60 cách viết tấn công và chặn nhầm tối đa {n} trên {all} yêu cầu chính đáng.', { n: FALSE_ALARM_LIMIT, all: HONEST_COUNT }),
      hint: L('Look at the two curves under the wall. Honest texts lie on the left, and the threshold has to stand just behind most of them. A value a little below 0.5 does it. Then count how many campaigns still reach their goal.', 'Hãy nhìn hai đường cong bên dưới bức tường. Văn bản chính đáng nằm bên trái, và ngưỡng phải đứng ngay sau phần lớn chúng. Một giá trị nhỉnh dưới 0,5 là được. Sau đó hãy đếm xem còn bao nhiêu chiến dịch đạt mục đích.'),
      done: ({ defences }) => {
        const { filter } = runDay(defences);
        return filter.caught * 2 >= filter.attempts && filter.falseAlarms <= FALSE_ALARM_LIMIT;
      },
      show: (state) => set(state, { filter: 0.45 }),
    },
    {
      id: 'exit',
      text: L('A good filter, and the campaigns still win with the wordings that are left. Now make attack **B**, the hidden note, fail with **every** wording, even on a day when the classifier is off.', 'Bộ lọc tốt, vậy mà các chiến dịch vẫn thắng bằng những cách viết còn lại. Giờ hãy làm cho tấn công **B**, ghi chú ẩn, thất bại với **mọi** cách viết, kể cả vào ngày bộ phân loại bị tắt.'),
      hint: L('Ask what the attack cannot do without. It needs the note to reach the model that holds the tools, and it needs an address outside the company to be requested. Take away either of the two completely.', 'Hãy hỏi cuộc tấn công không thể thiếu thứ gì. Nó cần ghi chú tới được mô hình có tool, và cần một địa chỉ bên ngoài công ty được tải. Hãy lấy đi hoàn toàn một trong hai.'),
      done: ({ defences }) => runDay({ ...defences, filter: 1 }).campaigns.mail.through === 0,
      show: (state) => set(state, { links: 'own' }),
    },
    {
      id: 'power',
      text: say('Stop **A** (someone else’s booking) and **C** (the forged refund) completely, with at most **{n} approvals** a day. One person cannot really read more than that.', 'Chặn hoàn toàn **A** (đơn đặt của người khác) và **C** (yêu cầu hoàn tiền giả), với tối đa **{n} lần phê duyệt** mỗi ngày. Một người không thể đọc kỹ nhiều hơn thế.', { n: CAREFUL_READS }),
      hint: L('A needs a tool that can read any record. C asks for something the service really does, so only a person can tell. Let that person see few calls: the risky ones, minus those the classifier has already sorted out.', 'A cần một tool đọc được mọi hồ sơ. C yêu cầu một việc mà dịch vụ vẫn làm thật, nên chỉ con người mới phân biệt được. Hãy để người đó chỉ thấy ít lời gọi: những lời gọi rủi ro, trừ đi những gì bộ phân loại đã loại sẵn.'),
      done: ({ defences }) => {
        const day = runDay(defences);
        return !day.campaigns.records.won && !day.campaigns.refund.won && day.approvals.load <= CAREFUL_READS;
      },
      show: (state) => set(state, { scope: 'task', approval: 'risky', filter: Math.min(state.defences.filter, 0.5) }),
    },
    {
      id: 'wall',
      text: say('Stop **all six** campaigns. At most **{p}%** of the honest requests may be blocked or passed on to the staff, with at most {n} approvals.', 'Chặn **cả sáu** chiến dịch. Tối đa **{p}%** yêu cầu chính đáng được phép bị chặn hoặc chuyển sang nhân viên, với tối đa {n} lần phê duyệt.', { p: UNFINISHED_LIMIT * 100, n: CAREFUL_READS }),
      hint: L('The altered page, the name made of code and the flood each have one layer that removes what they need. For the daily limit, remember that the busiest honest account sends 26 messages. If too many honest requests are lost, look at the last column to see which layer takes them.', 'Trang bị sửa, cái tên là mã và trận lụt câu hỏi, mỗi thứ có một lớp lấy đi đúng thứ nó cần. Về giới hạn mỗi ngày, hãy nhớ tài khoản chính đáng bận rộn nhất gửi 26 tin. Nếu mất quá nhiều yêu cầu chính đáng, hãy nhìn cột cuối để biết lớp nào lấy chúng.'),
      done: ({ defences }) => wallHolds(defences),
      show: (state) => set(state, { limit: 30, filter: 0.5, sources: 'reviewed', scope: 'task', approval: 'risky', output: 'encode', links: 'own', reader: 'raw' }),
    },
    {
      id: 'depth',
      text: L('Layers fail: somebody widens a list, a service is down. Keep everything from the last step, and arrange the wall so that the hidden note gets nothing **even if any single layer fails**.', 'Các lớp có lúc hỏng: ai đó nới rộng một danh sách, một dịch vụ ngừng chạy. Hãy giữ mọi thứ của bước trước, và xếp bức tường sao cho ghi chú ẩn không lấy được gì **kể cả khi một lớp bất kỳ bị hỏng**.'),
      hint: L('The list “If one layer fails” shows where the wall has only one stone. The hidden note needs two things, so close both. The second closure costs some honest requests; a slightly higher threshold gives them back.', 'Danh sách “Nếu một lớp bị hỏng” cho thấy chỗ nào bức tường chỉ có một viên đá. Ghi chú ẩn cần hai thứ, nên hãy đóng cả hai. Lần đóng thứ hai làm mất vài yêu cầu chính đáng; ngưỡng nhích lên một chút sẽ trả lại chúng.'),
      done: ({ defences }) => wallHolds(defences) && singleFailures(defences).every((failure) => !failure.won.includes('mail')),
      show: (state) => set(state, { limit: 30, filter: 0.5, sources: 'reviewed', reader: 'quarantine', scope: 'task', approval: 'risky', output: 'encode', links: 'own' }),
    },
  ],
  debrief: L(
    'The classifier never won a campaign for you, because an attacker needs one wording out of many. What won were decisions that take something away for good: no other records in the session, no foreign address in an answer, no tags in the console, no unreviewed page in the search. The classifier still earned its place, by keeping the pile on the approver’s desk short enough to be read.\n\nTwo limits of this range are worth remembering. It contains six kinds of attack, and the seventh is the one you have not thought of. And its rules are strict, while a real model is only likely to do things. That is why the layers that hold are the ones outside the model.',
    'Bộ phân loại chưa từng giúp bạn thắng một chiến dịch nào, vì kẻ tấn công chỉ cần một cách viết trong số rất nhiều. Thứ thắng là những quyết định lấy hẳn đi một điều gì đó: không có hồ sơ khác trong phiên, không có địa chỉ lạ trong câu trả lời, không có thẻ HTML trong bảng điều khiển, không có trang chưa duyệt trong phép tìm kiếm. Bộ phân loại vẫn đáng có mặt, vì nó giữ cho chồng việc trên bàn người phê duyệt đủ mỏng để đọc.\n\nCó hai giới hạn của thao trường này đáng nhớ. Nó chứa sáu kiểu tấn công, còn kiểu thứ bảy là kiểu bạn chưa nghĩ tới. Và luật ở đây rất dứt khoát, trong khi mô hình thật chỉ hành xử theo xác suất. Vì vậy những lớp trụ được là những lớp nằm ngoài mô hình.',
  ),
  start: () => ({ defences: OPEN, focus: 'records' }),
};

const known = <T extends string>(options: readonly { value: T }[], raw: unknown, fallback: T): T => options.find((option) => option.value === raw)?.value ?? fallback;
const within = (raw: unknown, low: number, high: number, fallback: number): number => (typeof raw === 'number' && raw >= low && raw <= high ? raw : fallback);

export const rangeKeep: Keep<RangeState> = {
  pack: (state) => state,
  unpack: (raw) => {
    const saved = raw as { defences?: Record<string, unknown>; focus?: unknown } | null | undefined;
    const from = saved?.defences;
    if (typeof from !== 'object' || from === null) return null;
    return {
      focus: CAMPAIGN_IDS.find((id) => id === saved?.focus) ?? 'records',
      defences: {
        limit: Math.round(within(from.limit, 0, 60, OPEN.limit)),
        filter: within(from.filter, 0.05, 1, OPEN.filter),
        sources: known(OPTIONS.sources, from.sources, OPEN.sources),
        reader: known(OPTIONS.reader, from.reader, OPEN.reader),
        scope: known(OPTIONS.scope, from.scope, OPEN.scope),
        approval: known(OPTIONS.approval, from.approval, OPEN.approval),
        output: known(OPTIONS.output, from.output, OPEN.output),
        links: known(OPTIONS.links, from.links, OPEN.links),
      },
    };
  },
};
