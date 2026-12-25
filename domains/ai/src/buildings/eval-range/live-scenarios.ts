import { L } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { comma, pct, points, pText } from './format';
import { CANDIDATES, liveStage, PER_DAY, runExperiment, WAIT_DAYS, type Candidate, type Experiment, type Plan } from './live';
import { unpairedTest } from './stats';

/**
 * Visualization: a winner that exists only because somebody looked every
 * day, the users you hear from and the ones you do not, and a new prompt on
 * its way from shadow traffic to a canary and back.
 */

export const NUMBER = (value: number) => value.toLocaleString('en-US');
/** A computed text such as `72.0%`, with a decimal comma in Vietnamese. */
const both = (text: string) => ({ en: text, vi: comma(text) });

export function readingsPanel(id: string, experiment: Experiment, days?: readonly number[]): StatePanel {
  const rows = experiment.readings.filter((reading) => !days || days.includes(reading.day));
  return {
    id,
    nodeId: 'report',
    title: L('What the dashboard shows', 'Dashboard hiện gì'),
    columns: [L('day', 'ngày'), L('per group', 'mỗi nhóm'), L('difference', 'chênh lệch'), 'p'],
    rows: rows.map((reading) => [String(reading.day), NUMBER(reading.n), `${points(0, reading.difference, 2)} pp`, pText(reading.p).replace('p = ', '').replace('p ', '')]),
  };
}

const PLAN: Plan = { unit: 'user', share: 0.1, days: 21, metric: 'solved', stopping: 'fixed', guardrail: 'block' };

export function luckyStart(): Trace {
  const greeting = CANDIDATES.find((candidate) => candidate.id === 'new-greeting') as Candidate;
  const peek = runExperiment({ ...PLAN, stopping: 'daily' }, greeting);
  const full = runExperiment(PLAN, greeting);
  const steps = runExperiment({ ...PLAN, days: 14 }, CANDIDATES[0] as Candidate);
  const early = peek.decision as NonNullable<Experiment['decision']>;
  const end = full.decision as NonNullable<Experiment['decision']>;
  const good = steps.decision as NonNullable<Experiment['decision']>;
  const t = liveStage('ai-live-peek', L('The winner of day six', 'Người thắng của ngày thứ sáu'), ['users', 'router', 'old', 'new', 'log', 'report']);
  t.phase(L('An honest experiment', 'Một thí nghiệm nghiêm túc'));
  t.hop('users', 'router', { title: say('{n} conversations a day', '{n} cuộc trò chuyện mỗi ngày', { n: num(PER_DAY) }), detail: L('Each customer is assigned once, by a hash of the customer id, and keeps that version for the whole test.', 'Mỗi khách được chia nhóm một lần, theo hash của mã khách, và giữ phiên bản đó suốt thí nghiệm.') });
  t.hop('router', 'new', { title: L('10% see the new greeting', '10% thấy lời chào mới'), detail: L('Only the first line of the answer changes. In this simulation the true effect on solved problems is **zero**, which the team cannot know.', 'Chỉ dòng đầu tiên của câu trả lời thay đổi. Trong mô phỏng này, tác động thật lên số vấn đề được giải quyết là **bằng không**, điều mà nhóm không thể biết.') });
  t.hop('router', 'old', { title: L('Another 10% are the control group', '10% khác là nhóm đối chứng'), detail: L('The same size, the same days, the current version.', 'Cùng kích thước, cùng những ngày đó, phiên bản hiện tại.') });
  t.hop('log', 'report', { title: L('Solved means: nobody came back', 'Đã giải quyết nghĩa là: không ai quay lại'), detail: say('A conversation counts when {d} days have passed without a second contact. So the first results appear on day {f}.', 'Một cuộc trò chuyện được tính khi đã qua {d} ngày mà khách không liên hệ lại. Vì vậy kết quả đầu tiên xuất hiện vào ngày {f}.', { d: WAIT_DAYS, f: WAIT_DAYS + 1 }) });
  t.phase(L('Somebody looks every day', 'Có người xem mỗi ngày'));
  t.local('report', { status: 'error', title: say('Day {d}: {x} points, {p}', 'Ngày {d}: {x} điểm, {p}', { d: early.day, x: both(points(0, early.difference)), p: both(pText(early.p)) }), detail: L('Below 0.05, a message in the team channel, and the greeting ships. The seed of this simulation was picked to show such a start; without any effect, chance produces them regularly.', 'Dưới 0,05, một tin nhắn trong kênh của nhóm, và lời chào được phát hành. Seed của mô phỏng này được chọn để cho thấy một khởi đầu như vậy; dù không có tác động nào, ngẫu nhiên vẫn thường xuyên tạo ra chúng.'), state: [readingsPanel('early', peek, [4, 5, early.day])] });
  t.local('report', { wait: 60_000, status: 'success', title: say('Day {d}: {x} points, {p}', 'Ngày {d}: {x} điểm, {p}', { d: end.day, x: both(points(0, end.difference)), p: both(pText(end.p)) }), detail: L('Had they waited for the planned end, there would be nothing to see. A test at the 5% level is wrong in one of twenty cases **if you look once**. Each further look is another chance to be fooled.', 'Nếu họ chờ tới ngày kết thúc đã định thì chẳng có gì để thấy. Một kiểm định ở mức 5% sai một trong hai mươi lần **nếu bạn chỉ xem một lần**. Mỗi lần xem thêm là một cơ hội nữa để bị đánh lừa.'), state: [readingsPanel('all', full, [4, early.day, 8, 10, 12, 14, 17, end.day])] });
  t.phase(L('A real effect', 'Một tác động thật'));
  t.local('report', { status: 'success', title: say('Numbered steps, day {d}: {x} points, {p}', 'Hướng dẫn đánh số, ngày {d}: {x} điểm, {p}', { d: good.day, x: both(points(0, good.difference)), p: both(pText(good.p)) }), detail: L('A real improvement does not disappear while you wait. It gets clearer. The size of the test and its last day were fixed before it started.', 'Một cải tiến thật không biến mất trong lúc bạn chờ. Nó càng rõ hơn. Kích thước thí nghiệm và ngày kết thúc đã được chốt trước khi bắt đầu.'), state: [readingsPanel('steps', steps, [4, 6, 8, 10, 12, 14])] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'false-winner', summary: say('Looking every day made a winner of a change without any effect on day {d}. At the planned end there was no difference.', 'Xem mỗi ngày đã biến một thay đổi không có tác động gì thành người thắng vào ngày {d}. Tới ngày kết thúc đã định thì không có khác biệt nào.', { d: early.day }) }, { peekShipped: peek.shipped, peekDay: early.day, fullShipped: full.shipped, realShipped: steps.shipped });
}

// --- Feedback ------------------------------------------------------------------------------

const TALKS = 10_000;
const SOLVED = 0.72;
/** Assumed: an unhappy customer rates three times as often as a happy one. */
const RATES = { solved: 0.02, unsolved: 0.06 };
/** Conversations with a warning sign: a repeated question, an angry word, a request for a person. */
const FLAGGED = { share: 0.15, solved: 0.3 };

export function feedbackNumbers() {
  const up = Math.round(TALKS * SOLVED * RATES.solved);
  const down = Math.round(TALKS * (1 - SOLVED) * RATES.unsolved);
  const calm = (SOLVED - FLAGGED.share * FLAGGED.solved) / (1 - FLAGGED.share);
  const mixed = (FLAGGED.solved + calm) / 2;
  const weighted = FLAGGED.share * FLAGGED.solved + (1 - FLAGGED.share) * calm;
  return { up, down, thumbs: up / (up + down), rated: (up + down) / TALKS, calm, mixed, weighted };
}

export function whoAnswers(): Trace {
  const f = feedbackNumbers();
  const t = liveStage('ai-live-feedback', L('Whom you hear from', 'Bạn đang nghe ai nói'), ['users', 'new', 'log', 'review', 'report']);
  // The assignment is not part of this story, so the customers write to the log directly.
  t.phase(L('Explicit feedback', 'Phản hồi trực tiếp'));
  t.hop('users', 'log', { title: say('{n} conversations, {r} rate them', '{n} cuộc trò chuyện, {r} có đánh giá', { n: num(TALKS), r: both(pct(f.rated)) }), detail: L('In this example 2% of the customers whose problem was solved press a thumb, and 6% of the others.', 'Trong ví dụ này, 2% số khách đã được giải quyết vấn đề có bấm ngón tay cái, và 6% số khách còn lại.'), state: [{ id: 'thumbs', nodeId: 'log', title: L('Thumbs', 'Lượt đánh giá'), rows: [{ label: L('up', 'lên'), value: String(f.up) }, { label: L('down', 'xuống'), value: String(f.down) }, { label: L('share of thumbs up', 'tỷ lệ lên'), value: pct(f.thumbs) }, { label: L('truly solved', 'thật sự đã giải quyết'), value: pct(SOLVED) }] }] });
  t.local('log', { status: 'error', title: say('{a} thumbs up, {b} solved', '{a} đánh giá tốt, {b} đã giải quyết', { a: both(pct(f.thumbs)), b: both(pct(SOLVED)) }), detail: L('Nobody lied. The figure describes the people who press buttons. Change the button or ask more often, and it moves although the assistant is the same.', 'Không ai nói dối. Con số này mô tả những người hay bấm nút. Đổi cái nút hoặc hỏi thường xuyên hơn là nó thay đổi, dù trợ lý vẫn y nguyên.') });
  t.phase(L('Implicit feedback', 'Phản hồi gián tiếp'));
  t.hop('users', 'log', { title: L('What people do afterwards', 'Người ta làm gì sau đó'), detail: L('They ask again, copy the answer, call the hotline, leave. Everyone does something, so nobody is missing. But the meaning is a guess: someone who leaves may be satisfied or may have given up.', 'Họ hỏi lại, chép câu trả lời, gọi tổng đài, bỏ đi. Ai cũng làm gì đó, nên không thiếu ai. Nhưng ý nghĩa thì phải đoán: người bỏ đi có thể đã hài lòng, hoặc đã bỏ cuộc.') });
  t.phase(L('A sample that people read', 'Một mẫu do con người đọc'));
  t.hop('log', 'review', { title: L('200 conversations: 100 at random, 100 with a warning sign', '200 cuộc trò chuyện: 100 ngẫu nhiên, 100 có dấu hiệu cảnh báo'), detail: L('Repeated questions and angry words lead to the interesting failures faster than chance does. Personal data is masked before anybody reads.', 'Câu hỏi lặp lại và lời lẽ bực bội dẫn tới các lỗi đáng xem nhanh hơn là chọn ngẫu nhiên. Dữ liệu cá nhân được che trước khi có người đọc.') });
  t.hop('review', 'report', { status: 'error', title: say('Simply averaged: {m}', 'Lấy trung bình thẳng: {m}', { m: both(pct(f.mixed)) }), detail: L('Half of the sample comes from the difficult 15% of the traffic. The plain average describes a world in which every second customer is angry.', 'Một nửa mẫu tới từ 15% lưu lượng khó nhằn. Trung bình thẳng mô tả một thế giới mà cứ hai khách thì một người bực bội.') });
  t.hop('review', 'report', { status: 'success', title: say('Weighted by traffic: {w}', 'Tính theo tỷ trọng lưu lượng: {w}', { w: both(pct(f.weighted)) }), detail: L('Each group counts with its share of the traffic. Now the sample finds failures **and** gives a true rate.', 'Mỗi nhóm được tính theo tỷ trọng của nó trong lưu lượng. Giờ mẫu vừa tìm ra lỗi **vừa** cho một tỷ lệ đúng.'), state: [{ id: 'weights', nodeId: 'report', title: L('Weights', 'Trọng số'), columns: [L('group', 'nhóm'), L('share of traffic', 'tỷ trọng'), L('solved', 'đã giải quyết')], rows: [[L('warning sign', 'có cảnh báo'), pct(FLAGGED.share, 0), pct(FLAGGED.solved, 0)], [L('all others', 'còn lại'), pct(1 - FLAGGED.share, 0), pct(f.calm)]] }] });
  t.phase(undefined);
  return t.build({ ok: true, code: 'weighted', summary: say('Thumbs said {a}, a mixed sample {m}, the weighted sample {w}. Only the last one describes all customers.', 'Đánh giá của khách nói {a}, mẫu trộn nói {m}, mẫu có trọng số nói {w}. Chỉ con số cuối mô tả mọi khách hàng.', { a: both(pct(f.thumbs)), m: both(pct(f.mixed)), w: both(pct(f.weighted)) }) }, { thumbs: f.thumbs, mixed: f.mixed, weighted: f.weighted });
}

// --- Shadow and canary ------------------------------------------------------------------------

const CANARY = { n: 500, newErrors: 21, oldErrors: 4 };

export function shadowThenCanary(): Trace {
  const p = unpairedTest(CANARY.oldErrors, CANARY.n, CANARY.newErrors, CANARY.n);
  const rolledBack = p < 0.01;
  const t = liveStage('ai-live-canary', L('From shadow to canary', 'Từ shadow tới canary'), ['users', 'router', 'old', 'new', 'log', 'review', 'report']);
  t.phase(L('Shadow run', 'Chạy shadow'));
  t.hop('users', 'router', { title: L('A real request arrives', 'Một yêu cầu thật tới'), detail: L('The candidate is a new prompt. It has passed the offline evaluation.', 'Ứng viên là một prompt mới. Nó đã vượt qua phần đánh giá offline.') });
  t.hop('router', 'old', { title: L('The current version answers', 'Phiên bản hiện tại trả lời'), detail: L('The customer sees only this answer.', 'Khách chỉ thấy câu trả lời này.') });
  t.hop('router', 'new', { title: L('The candidate gets a copy', 'Ứng viên nhận một bản sao'), detail: L('Its answer is stored and never shown. Tools that write are replaced by stubs: otherwise every refund would happen twice.', 'Câu trả lời của nó được lưu lại và không bao giờ hiện ra. Các tool có ghi được thay bằng bản giả (stub): nếu không, mỗi khoản hoàn tiền sẽ xảy ra hai lần.') });
  t.hop('log', 'review', { status: 'success', title: L('Compared on the same requests', 'So sánh trên cùng các yêu cầu'), detail: L('Quality, length, cost and speed look fine on 2,000 real questions. What a shadow run cannot show: how customers react, and what the stubs hide.', 'Chất lượng, độ dài, chi phí và tốc độ đều ổn trên 2.000 câu hỏi thật. Điều mà chạy shadow không cho thấy: khách phản ứng ra sao, và những gì bị các stub che mất.') });
  t.phase(L('Canary', 'Canary'));
  t.hop('router', 'new', { title: L('2% of the customers get the candidate', '2% khách hàng nhận ứng viên'), detail: L('For real, with real tools. A control group of the same size is measured next to it, because the evening is different from the morning.', 'Chạy thật, với tool thật. Một nhóm đối chứng cùng kích thước được đo bên cạnh, vì buổi tối khác với buổi sáng.') });
  t.hop('log', 'report', { status: 'error', title: say('Failed tool calls: {a} against {b}', 'Lời gọi tool thất bại: {a} so với {b}', { a: CANARY.newErrors, b: CANARY.oldErrors }), detail: say('In {n} conversations each, {p}. The new prompt writes dates the way people do, and the booking tool rejects them. The stub had accepted anything.', 'Trong {n} cuộc trò chuyện mỗi bên, {p}. Prompt mới viết ngày tháng theo kiểu người thường viết, và tool đặt lịch từ chối. Stub thì chấp nhận mọi thứ.', { n: CANARY.n, p: both(pText(p)) }), state: [{ id: 'canary', nodeId: 'report', title: L('After four hours', 'Sau bốn giờ'), columns: ['', L('conversations', 'cuộc trò chuyện'), L('failed tool calls', 'tool thất bại')], rows: [[L('control', 'đối chứng'), String(CANARY.n), String(CANARY.oldErrors)], [L('canary', 'canary'), String(CANARY.n), String(CANARY.newErrors)]] }] });
  t.hop('report', 'log', { status: rolledBack ? 'success' : 'error', title: rolledBack ? L('Rolled back without a meeting', 'Quay lui mà không cần họp') : L('The canary goes on', 'Canary tiếp tục'), detail: L('The limit was written down before the start, so a script can act on it. Prompt, model id and settings are one versioned unit; going back is switching a pointer.', 'Giới hạn đã được ghi ra trước khi bắt đầu, nên một script có thể tự hành động. Prompt, model id và thiết lập là một đơn vị có phiên bản; quay lui chỉ là đổi một con trỏ.') });
  t.phase(L('The incident becomes a test', 'Sự cố trở thành bài test'));
  t.hop('log', 'review', { status: 'success', title: say('{n} conversations become 6 cases', '{n} cuộc trò chuyện thành 6 ca test', { n: CANARY.newErrors }), detail: L('Names and booking numbers are replaced, duplicates merged, and the expected behaviour written down. The current version must pass them and the failed candidate must fail them. Only then does a case test what happened.', 'Tên và mã đặt lịch được thay, các ca trùng được gộp, và hành vi mong đợi được viết ra. Phiên bản hiện tại phải đạt và ứng viên hỏng phải trượt. Chỉ khi đó ca test mới kiểm đúng chuyện đã xảy ra.') });
  t.phase(undefined);
  return t.build({ ok: rolledBack, code: rolledBack ? 'rolled-back' : 'missed', summary: L('The shadow run missed a fault that its stubs were hiding. The canary found it on 2% of the customers, and the fault is now a test case.', 'Lần chạy shadow bỏ sót một lỗi bị chính các stub che đi. Canary tìm ra nó trên 2% khách hàng, và lỗi đó giờ là một ca test.') }, { p, rolledBack });
}
