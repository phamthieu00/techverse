import { L, type LocalizedText } from '@techverse/i18n';
import { num, say } from '../../../../text';
import type { Block, BlockType, Flow, Kind, Problem } from '../flow';
import { blockOf } from '../flow';
import { BLIND, HUMAN_RIGHT, JUDGE, PATIENCE, PEOPLE, REVIEW_S, ROUTER_RIGHT, SKILL, WRITE_S } from '../stream';

export const TYPE_NAME: Readonly<Record<BlockType, LocalizedText>> = {
  start: L('Requests', 'Yêu cầu'),
  end: L('Answers', 'Câu trả lời'),
  model: L('Model call', 'Gọi mô hình'),
  router: L('Router', 'Định tuyến'),
  lookup: L('Order lookup', 'Tra đơn hàng'),
  split: L('Split', 'Tách'),
  join: L('Join', 'Gộp'),
  check: L('Code check', 'Kiểm bằng code'),
  judge: L('Judge', 'Giám khảo'),
  human: L('Person', 'Con người'),
};

export const KIND_NAME: Readonly<Record<Kind, LocalizedText>> = {
  question: L('Questions', 'Câu hỏi'),
  order: L('Orders', 'Đơn hàng'),
  dispute: L('Disputes', 'Tranh chấp'),
};

export const PORT_NAME: Readonly<Record<string, LocalizedText>> = {
  out: L('next', 'tiếp'),
  question: L('question', 'câu hỏi'),
  order: L('order', 'đơn hàng'),
  dispute: L('dispute', 'tranh chấp'),
  a: L('part a', 'phần a'),
  b: L('part b', 'phần b'),
  c: L('part c', 'phần c'),
  pass: L('pass', 'đạt'),
  fail: L('fail', 'trượt'),
};

/** The short form printed at the exit itself. */
export const PORT_SHORT: Readonly<Record<string, LocalizedText>> = { ...PORT_NAME, out: L('', ''), a: L('a', 'a'), b: L('b', 'b'), c: L('c', 'c') };

const pct = (share: number) => num(share * 100);

export const ABOUT: Readonly<Record<BlockType, LocalizedText>> = {
  start: L('Every four seconds, on average, one request arrives. Half are general questions, 30% are about an order, 20% are disputes.', 'Trung bình cứ bốn giây có một yêu cầu tới. Một nửa là câu hỏi chung, 30% hỏi về đơn hàng, 20% là tranh chấp.'),
  end: L('What arrives here is sent to the customer, right or wrong.', 'Thứ gì tới được đây sẽ được gửi cho khách, dù đúng hay sai.'),
  model: say(
    'Writes an answer. Right for questions, orders and disputes: small model {sq}, {so} and {sd}%, large model {lq}, {lo} and {ld}%. Without the order data, only {b}% of the order questions come out right. Half of the mistakes are stubborn: the same model makes them again. The large model costs ten times as much per token.',
    'Viết một câu trả lời. Tỷ lệ đúng với câu hỏi, đơn hàng và tranh chấp: mô hình nhỏ {sq}, {so} và {sd}%, mô hình lớn {lq}, {lo} và {ld}%. Không có dữ liệu đơn hàng thì chỉ {b}% câu hỏi về đơn hàng được trả lời đúng. Một nửa số lỗi là lỗi cố hữu: cùng mô hình đó sẽ lặp lại. Mô hình lớn đắt gấp mười lần cho mỗi token.',
    { sq: pct(SKILL.small.question), so: pct(SKILL.small.order), sd: pct(SKILL.small.dispute), lq: pct(SKILL.large.question), lo: pct(SKILL.large.order), ld: pct(SKILL.large.dispute), b: pct(BLIND) },
  ),
  router: say('A very short call to the small model that names the kind of request. It is right {r}% of the time.', 'Một lần gọi rất ngắn tới mô hình nhỏ để gọi tên loại yêu cầu. Nó đúng {r}% số lần.', { r: pct(ROUTER_RIGHT) }),
  lookup: L('A tool, not a model: reads the order from the database. It makes every later call longer by 1,500 tokens.', 'Một tool, không phải mô hình: đọc đơn hàng từ cơ sở dữ liệu. Nó làm mỗi lần gọi sau đó dài thêm 1.500 token.'),
  split: L('Sends the request down several exits at the same time. Either each branch does the whole task, or each does its part of it. A join has to follow.', 'Gửi yêu cầu theo nhiều lối ra cùng lúc. Mỗi nhánh làm trọn việc, hoặc mỗi nhánh làm một phần. Phía sau phải có một khối gộp.'),
  join: L('Waits for all branches. Copies vote: an answer that more than half of them give wins, otherwise the first one is taken. Parts are put together, and one wrong part spoils the whole.', 'Chờ tất cả các nhánh. Các bản sao bỏ phiếu: câu trả lời được quá nửa đưa ra sẽ thắng, nếu không thì lấy bản đầu tiên. Các phần thì được ghép lại, và một phần sai làm hỏng cả câu trả lời.'),
  check: say('Plain code: is the amount right, does the order exist, is a field missing? It finds every mistake of that sort and no other. Costs nothing. After {n} rejections it lets the last draft go.', 'Code thường: số tiền có đúng không, đơn hàng có tồn tại không, có thiếu trường nào không? Nó thấy mọi lỗi kiểu đó và không thấy lỗi nào khác. Không tốn tiền. Sau {n} lần bác bỏ, nó cho bản nháp cuối đi qua.', { n: PATIENCE }),
  judge: say(
    'A call to the large model that reads the draft against the rules. It stops {v}% of the visible and {h}% of the hidden mistakes, and also rejects {f}% of the good drafts. After {n} rejections it lets the last draft go.',
    'Một lần gọi mô hình lớn để đối chiếu bản nháp với quy định. Nó chặn {v}% lỗi nhìn thấy được và {h}% lỗi ẩn, và cũng bác nhầm {f}% bản nháp tốt. Sau {n} lần bác bỏ, nó cho bản nháp cuối đi qua.',
    { v: pct(JUDGE.visible), h: pct(JUDGE.hidden), f: pct(JUDGE.falseAlarm), n: PATIENCE },
  ),
  human: say(
    '{p} people share this desk. A draft takes them {r} seconds, a request without a draft {w}. They repair {h}% of the mistakes. When more arrives than they can read, a queue grows.',
    '{p} người dùng chung bàn này. Một bản nháp mất {r} giây, một yêu cầu chưa có bản nháp mất {w}. Họ sửa được {h}% số lỗi. Khi lượng tới nhiều hơn sức đọc, hàng đợi sẽ dài ra.',
    { p: PEOPLE, r: REVIEW_S, w: WRITE_S, h: pct(HUMAN_RIGHT) },
  ),
};

export const SIZE_NAME = { small: L('small', 'nhỏ'), large: L('large', 'lớn') } as const;
export const MODE_NAME = { copies: L('whole task each', 'trọn việc mỗi nhánh'), sections: L('one part each', 'mỗi nhánh một phần') } as const;

/** `Model call 2`: a number only where there is more than one of the kind. */
export function nameOf(flow: Flow, block: Block): LocalizedText {
  const name = TYPE_NAME[block.type];
  const same = flow.blocks.filter((other) => other.type === block.type);
  if (same.length < 2) return name;
  const n = block.id.slice(block.id.lastIndexOf('-') + 1);
  return { en: `${name.en} ${n}`, vi: `${name.vi} ${n}` };
}

export function problemText(flow: Flow, problem: Problem): LocalizedText {
  if (problem.code === 'not-started') return L('Nothing is connected to the requests yet.', 'Chưa có gì được nối với các yêu cầu.');
  const block = blockOf(flow, problem.block);
  const name = block ? nameOf(flow, block) : L('?', '?');
  switch (problem.code) {
    case 'open-exit':
      return problem.port === 'out'
        ? say('{name}: its exit leads nowhere.', '{name}: lối ra chưa dẫn tới đâu.', { name })
        : say('{name}: the exit “{port}” leads nowhere.', '{name}: lối ra “{port}” chưa dẫn tới đâu.', { name, port: PORT_NAME[problem.port] });
    case 'one-branch':
      return say('{name}: connect at least two of its exits.', '{name}: hãy nối ít nhất hai lối ra.', { name });
    case 'no-way-out':
      return say('{name}: from here no path leads to the answers.', '{name}: từ đây không có đường nào tới câu trả lời.', { name });
  }
}
