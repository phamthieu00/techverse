import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../../text';
import { ALPHA, EMPTY, GAMMA, slip, walk, type Change, type Table } from './corridor';
import { GROUP, rightShare, rounds, START, WAYS, type Round } from './group';

/** Visualization: a reward that travels back through a table, one slip seen by two methods, and a group of answers. */

// --- The corridor ----------------------------------------------------------------------------

const ROOMS: TraceNode[] = [
  { id: 'a', kind: 'stage', label: L('Room A', 'Phòng A'), caption: L('start', 'xuất phát'), position: { x: 0, y: 60 } },
  { id: 'b', kind: 'stage', label: L('Room B', 'Phòng B'), position: { x: 220, y: 60 } },
  { id: 'c', kind: 'stage', label: L('Room C', 'Phòng C'), position: { x: 440, y: 60 } },
  { id: 'goal', kind: 'service', label: L('Goal', 'Đích'), caption: L('reward 10', 'phần thưởng 10'), position: { x: 660, y: 60 } },
  { id: 'pit', kind: 'internet', label: L('Pit', 'Hố'), caption: L('reward −10', 'phần thưởng −10'), position: { x: 220, y: 260 } },
  { id: 'table', kind: 'database', label: L('Table of values', 'Bảng giá trị'), caption: L('one number per move', 'mỗi nước đi một con số'), position: { x: 540, y: 260 } },
];

const DOORS: TraceLink[] = [
  { id: 'a-b', a: 'a', b: 'b' },
  { id: 'b-c', a: 'b', b: 'c' },
  { id: 'c-goal', a: 'c', b: 'goal' },
  { id: 'b-pit', a: 'b', b: 'pit' },
];

const corridor = (id: string, title: LocalizedText, rooms: string[]) => {
  const nodes = ROOMS.filter((room) => rooms.includes(room.id));
  return traceBuilder({ id, title, nodes, links: DOORS.filter((door) => rooms.includes(door.a) && rooms.includes(door.b)), lanes: nodes.map((node) => node.id) });
};

/** With a real minus sign, and in brackets where it follows another sign. */
const signed = ({ en, vi }: LocalizedText, brackets = false): LocalizedText => (en.startsWith('-') ? { en: brackets ? `(−${en.slice(1)})` : `−${en.slice(1)}`, vi: brackets ? `(−${vi.slice(1)})` : `−${vi.slice(1)}` } : { en, vi });
const two = (value: number, brackets = false) => signed(num(value, 2), brackets);
const ENTRY: Record<keyof Table, LocalizedText> = {
  a: L('A, forward', 'A, đi tới'),
  b: L('B, forward', 'B, đi tới'),
  c: L('C, forward', 'C, đi tới'),
  down: L('B, down', 'B, đi xuống'),
};

const values = (table: Table, changed: keyof Table | null, entries: (keyof Table)[]): StatePanel => ({
  id: 'values',
  nodeId: 'table',
  title: L('Values after this step', 'Giá trị sau bước này'),
  rows: entries.map((entry) => ({ label: ENTRY[entry], value: two(table[entry]), changed: entry === changed })),
});

const sum = ({ before, reward, next, after }: Change) =>
  say('{before} + {alpha} × ({reward} + {gamma} × {next} − {again}) = {after}', '{before} + {alpha} × ({reward} + {gamma} × {next} − {again}) = {after}', {
    before: two(before),
    again: two(before, true),
    alpha: num(ALPHA, 1),
    reward: signed(num(reward)),
    gamma: num(GAMMA, 1),
    next: two(next, true),
    after: two(after),
  });

const MOVES = [
  { from: 'a', to: 'b', entry: 'a' },
  { from: 'b', to: 'c', entry: 'b' },
  { from: 'c', to: 'goal', entry: 'c' },
] as const;
const FORWARD: (keyof Table)[] = ['a', 'b', 'c'];

export function rewardTravelsBack(): Trace {
  const t = corridor('ai-reward-corridor', L('A reward travels back', 'Phần thưởng đi ngược về'), ['a', 'b', 'c', 'goal', 'table']);
  let table = EMPTY;
  t.phase(L('Before', 'Trước đó'));
  t.local('table', {
    title: L('Every value starts at zero', 'Mọi giá trị bắt đầu từ 0'),
    detail: say('A value answers one question: how much discounted reward will follow if I make this move here and act well afterwards? The agent knows nothing yet. Learning rate {a}, discount {g}, and only the goal pays.', 'Một giá trị trả lời một câu hỏi: nếu tôi đi nước này ở đây rồi sau đó hành động tốt, tổng phần thưởng đã chiết khấu còn lại là bao nhiêu? Agent chưa biết gì. Learning rate {a}, hệ số chiết khấu {g}, và chỉ đích mới có thưởng.', { a: num(ALPHA, 1), g: num(GAMMA, 1) }),
    state: [values(table, null, FORWARD)],
  });
  const why: LocalizedText[][] = [
    [
      L('No reward, and room B is worth nothing so far. Nothing changes.', 'Không có thưởng, và phòng B tới giờ chưa đáng gì. Không có gì thay đổi.'),
      L('The same here.', 'Ở đây cũng vậy.'),
      L('The first reward. Half of the surprise goes into the table, and only the last move before the goal learns from it.', 'Phần thưởng đầu tiên. Một nửa mức bất ngờ đi vào bảng, và chỉ nước đi cuối cùng trước đích học được từ nó.'),
    ],
    [
      L('Room B is still worth nothing, so room A learns nothing from walking there.', 'Phòng B vẫn chưa đáng gì, nên phòng A không học được gì từ việc đi tới đó.'),
      L('There is no reward on this move either. But it leads to a room that is worth something, and that is enough.', 'Nước đi này cũng không có thưởng. Nhưng nó dẫn tới một căn phòng có giá trị, và thế là đủ.'),
      L('Expected 5, received 10. The surprise is smaller, and so is the step.', 'Dự kiến 5, nhận được 10. Mức bất ngờ nhỏ hơn, nên bước chỉnh cũng nhỏ hơn.'),
    ],
    [
      L('The news has arrived at the start, three moves away from the reward and in the third episode.', 'Tin tức đã về tới điểm xuất phát, cách phần thưởng ba nước đi và ở lượt chơi thứ ba.'),
      L('Room C is worth more than last time, so room B rises again.', 'Phòng C đáng giá hơn lần trước, nên phòng B lại tăng.'),
      L('The values come to rest where nothing surprises any more: 10 for C, 9 for B and 8.1 for A.', 'Các giá trị dừng lại ở nơi không còn gì bất ngờ: 10 cho C, 9 cho B và 8,1 cho A.'),
    ],
  ];
  why.forEach((reasons, episode) => {
    t.phase(say('Episode {n}', 'Lượt chơi {n}', { n: episode + 1 }));
    walk(table).changes.forEach((change, i) => {
      const { from, to, entry } = MOVES[i];
      table = { ...table, [entry]: change.after };
      t.hop(from, to, { status: change.reward > 0 ? 'success' : 'delivered', title: say('{entry}: {value}', '{entry}: {value}', { entry: ENTRY[entry], value: two(change.after) }), detail: say('{sum}. {why}', '{sum}. {why}', { sum: sum(change), why: reasons[i] }), state: [values(table, entry, FORWARD)] });
    });
  });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'learned', summary: say('After three episodes the values are {a}, {b} and {c}. A long way needs many episodes, because the news moves back about one step per walk.', 'Sau ba lượt chơi, các giá trị là {a}, {b} và {c}. Đường càng dài càng cần nhiều lượt, vì mỗi lượt tin tức chỉ lùi về khoảng một bước.', { a: two(table.a), b: two(table.b), c: two(table.c) }) },
    { a: table.a, b: table.b, c: table.c },
  );
}

export function oneSlip(): Trace {
  let learned = EMPTY;
  for (let i = 0; i < 3; i++) learned = walk(learned).table;
  const shown: (keyof Table)[] = ['a', 'b', 'down'];
  const t = corridor('ai-reward-slip', L('One slip, two methods', 'Một cú trượt, hai phương pháp'), ['a', 'b', 'c', 'pit', 'table']);
  t.phase(L('After three good episodes', 'Sau ba lượt chơi tốt'));
  t.local('table', {
    title: L('The agent knows the way', 'Agent đã biết đường'),
    detail: L('It still makes a random move now and then, because it can only find something better by trying. Below room B there is a pit that it has never met.', 'Thỉnh thoảng nó vẫn đi một nước ngẫu nhiên, vì chỉ có thử mới tìm ra thứ tốt hơn. Dưới phòng B có một cái hố mà nó chưa từng gặp.'),
    state: [values(learned, null, shown)],
  });
  const lines = {
    q: {
      phase: L('Q-learning', 'Q-learning'),
      first: [
        L('The next move will be a random one, down. Q-learning ignores that and counts the best move of room B.', 'Nước tiếp theo sẽ là một nước ngẫu nhiên, đi xuống. Q-learning bỏ qua điều đó và tính theo nước đi tốt nhất của phòng B.'),
        L('The same slip again. The way to B gains value although the agent fell both times.', 'Lại đúng cú trượt đó. Đường tới B vẫn tăng giá trị dù cả hai lần agent đều rơi xuống.'),
      ],
    },
    sarsa: {
      phase: L('SARSA', 'SARSA'),
      first: [
        L('SARSA counts the move that really comes next, down. Its value is still zero.', 'SARSA tính theo nước đi thật sự xảy ra tiếp theo, đi xuống. Giá trị của nước đó vẫn là 0.'),
        L('Now the table knows what lies below. The way through room B looks bad to an agent that slips there.', 'Giờ bảng đã biết bên dưới có gì. Đường qua phòng B trông thật tệ với một agent hay trượt ở đó.'),
      ],
    },
  };
  const result = { q: 0, sarsa: 0 };
  for (const method of ['q', 'sarsa'] as const) {
    let table = learned;
    t.phase(lines[method].phase);
    for (let round = 0; round < 2; round++) {
      const [first, second] = slip(table, method).changes;
      table = { ...table, a: first.after };
      t.hop('a', 'b', { title: say('{entry}: {value}', '{entry}: {value}', { entry: ENTRY.a, value: two(first.after) }), detail: say('{sum}. {why}', '{sum}. {why}', { sum: sum(first), why: lines[method].first[round] }), state: [values(table, 'a', shown)] });
      table = { ...table, down: second.after };
      t.hop('b', 'pit', { status: 'error', title: say('{entry}: {value}', '{entry}: {value}', { entry: ENTRY.down, value: two(second.after) }), detail: say('{sum}. Both methods learn the same from this move, because the episode ends here.', '{sum}. Từ nước đi này hai phương pháp học như nhau, vì lượt chơi kết thúc ở đây.', { sum: sum(second) }), state: [values(table, 'down', shown)] });
    }
    result[method] = table.a;
  }
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'two-answers', summary: say('Same walks, and the first move is worth {q} to Q-learning and {s} to SARSA. One asks what is possible from there, the other what usually happens to this agent.', 'Cùng những lượt đi đó, nước đầu tiên đáng {q} với Q-learning và {s} với SARSA. Một bên hỏi từ đó có thể đạt được gì, bên kia hỏi agent này thường gặp chuyện gì.', { q: two(result.q), s: two(result.sarsa) }) },
    { q: result.q, sarsa: result.sarsa },
  );
}

// --- A group of answers ------------------------------------------------------------------------

const PARTS: TraceNode[] = [
  { id: 'prompt', kind: 'user', label: L('Prompt', 'Prompt'), caption: '17 × 24 = ?', position: { x: 0, y: 130 } },
  { id: 'model', kind: 'model', label: L('Language model', 'Mô hình ngôn ngữ'), caption: L('samples 8 answers', 'lấy mẫu 8 câu trả lời'), position: { x: 240, y: 130 } },
  { id: 'rule', kind: 'process', label: L('Rule', 'Quy tắc'), caption: L('1 if it says 408', '1 nếu ghi 408'), position: { x: 500, y: 20 } },
  { id: 'group', kind: 'stage', label: L('Group', 'Nhóm'), caption: L('compares the eight', 'so sánh tám câu'), position: { x: 500, y: 240 } },
];

const PIPES: TraceLink[] = [
  { id: 'prompt-model', a: 'prompt', b: 'model' },
  { id: 'model-rule', a: 'model', b: 'rule' },
  { id: 'rule-group', a: 'rule', b: 'group' },
  { id: 'group-model', a: 'group', b: 'model', label: L('nudge', 'chỉnh nhẹ'), logical: true },
];

const WAY: Record<(typeof WAYS)[number]['id'], LocalizedText> = {
  steps: L('works in steps', 'tính từng bước'),
  direct: L('answers at once', 'trả lời ngay'),
  carry: L('forgets a carry', 'quên nhớ'),
  guess: L('guesses', 'đoán'),
};

const percent = (value: number) => say('{n}%', '{n}%', { n: num(value * 100) });

const shares = (nodeId: string, before: readonly number[], after: readonly number[] | null): StatePanel => ({
  id: 'policy',
  nodeId,
  title: L('Chance of each way to answer', 'Xác suất của mỗi cách trả lời'),
  columns: after ? [L('way', 'cách'), L('answer', 'đáp số'), L('before', 'trước'), L('after', 'sau')] : [L('way', 'cách'), L('answer', 'đáp số'), L('chance', 'xác suất')],
  rows: WAYS.map(({ id, answer }, way) => [WAY[id], answer, percent(before[way]), ...(after ? [percent(after[way])] : [])]),
});

const samples = (round: Round, withGains: boolean): StatePanel => ({
  id: 'samples',
  nodeId: withGains ? 'group' : 'rule',
  title: withGains ? L('Reward and advantage', 'Phần thưởng và advantage') : L('Eight answers and their rewards', 'Tám câu trả lời và phần thưởng'),
  columns: ['#', L('way', 'cách'), L('answer', 'đáp số'), L('reward', 'thưởng'), ...(withGains ? ['advantage'] : [])],
  rows: round.picks.map((pick, i) => [String(i + 1), WAY[WAYS[pick].id], WAYS[pick].answer, String(round.rewards[i]), ...(withGains ? [two(round.gains[i])] : [])]),
});

const wins = (round: Round) => round.rewards.reduce((a, b) => a + b, 0);

export const GROUP_SEED = 10;

export function eightAnswers(): Trace {
  const [first, second, third, last] = rounds(4, GROUP_SEED);
  const t = traceBuilder({ id: 'ai-reward-group', title: L('Eight answers and a rule', 'Tám câu trả lời và một quy tắc'), nodes: PARTS, links: PIPES, lanes: PARTS.map((part) => part.id) });
  t.phase(L('First group', 'Nhóm đầu tiên'));
  t.hop('prompt', 'model', {
    title: L('One prompt, eight samples', 'Một prompt, tám mẫu'),
    detail: say('A real model has a probability for every token. Here four ways to answer stand for all of that. Before training it is right in {p} of its answers.', 'Một mô hình thật có xác suất cho từng token. Ở đây bốn cách trả lời đại diện cho tất cả. Trước khi huấn luyện, nó đúng trong {p} số câu trả lời.', { p: percent(rightShare(START)) }),
    state: [shares('model', first.before, null)],
  });
  t.hop('model', 'rule', {
    title: say('{n} of {all} are right', '{n} trên {all} câu đúng', { n: wins(first), all: GROUP }),
    detail: L('No person and no reward model is needed. A rule compares the last number with the known result. That works where a result can be checked by a program: sums, code with tests, a required format. It does not work for tone or taste.', 'Không cần người chấm hay reward model. Một quy tắc so con số cuối với kết quả đã biết. Cách này dùng được ở nơi chương trình kiểm tra được kết quả: phép tính, code có test, một định dạng bắt buộc. Nó không dùng được cho giọng điệu hay gu.'),
    state: [samples(first, false)],
  });
  const mean = wins(first) / GROUP;
  const spread = Math.sqrt(mean * (1 - mean));
  t.hop('rule', 'group', {
    title: L('Better or worse than the group', 'Tốt hơn hay kém hơn cả nhóm'),
    detail: say('The average reward is {m}, the standard deviation {s}. A right answer lies {a} deviations above the average, a wrong one {b} below. The group replaces the second network that PPO needs to estimate what was to be expected.', 'Phần thưởng trung bình là {m}, độ lệch chuẩn {s}. Một câu đúng nằm trên trung bình {a} độ lệch, một câu sai nằm dưới {b}. Cả nhóm thay cho mạng thứ hai mà PPO cần để ước lượng mức đáng mong đợi.', { m: two(mean), s: two(spread), a: two((1 - mean) / spread), b: two(mean / spread) }),
    state: [samples(first, true)],
  });
  t.hop('group', 'model', {
    status: 'success',
    title: say('Right answers: {a} → {b}', 'Câu trả lời đúng: {a} → {b}', { a: percent(rightShare(first.before)), b: percent(rightShare(first.after)) }),
    detail: L('Ways with a positive advantage become more likely, the others less. Nobody told the model how to calculate. It repeats what happened to work.', 'Những cách có advantage dương trở nên dễ xảy ra hơn, các cách khác thì khó hơn. Không ai dạy mô hình cách tính. Nó lặp lại thứ tình cờ đã đúng.'),
    state: [shares('model', first.before, first.after)],
  });
  t.phase(L('More groups', 'Thêm vài nhóm'));
  [second, third].forEach((round, i) => {
    t.hop('model', 'rule', { title: say('Group {g}: {n} of {all} are right', 'Nhóm {g}: {n} trên {all} câu đúng', { g: i + 2, n: wins(round), all: GROUP }), detail: L('The new samples come from the changed model, so the group is a different one.', 'Các mẫu mới đến từ mô hình đã thay đổi, nên nhóm này cũng khác.'), state: [samples(round, true)] });
    t.hop('rule', 'group', { title: L('Compared with a stronger group', 'So với một nhóm mạnh hơn'), detail: say('The average has risen to {m}, so being right earns less than before: {a} deviations.', 'Trung bình đã tăng lên {m}, nên trả lời đúng được ít hơn trước: {a} độ lệch.', { m: two(wins(round) / GROUP), a: two(Math.max(...round.gains)) }) });
    t.hop('group', 'model', { status: 'success', title: say('Right answers: {a} → {b}', 'Câu trả lời đúng: {a} → {b}', { a: percent(rightShare(round.before)), b: percent(rightShare(round.after)) }), detail: L('One more small step in the same direction.', 'Thêm một bước nhỏ theo cùng hướng.'), state: [shares('model', round.before, round.after)] });
  });
  t.phase(L('A group without a signal', 'Một nhóm không có tín hiệu'));
  t.hop('model', 'rule', { title: say('Group 4: {n} of {all} are right', 'Nhóm 4: {n} trên {all} câu đúng', { n: wins(last), all: GROUP }), detail: L('Good for the user, useless for the training.', 'Tốt cho người dùng, vô ích cho huấn luyện.'), state: [samples(last, true)] });
  t.hop('rule', 'group', { title: L('Every advantage is zero', 'Mọi advantage đều bằng 0'), detail: L('If all rewards are equal, nobody is better than the group. The same happens when all eight answers are wrong. So the tasks must be neither too easy nor too hard for the present model.', 'Nếu mọi phần thưởng bằng nhau thì không câu nào hơn cả nhóm. Điều tương tự xảy ra khi cả tám câu đều sai. Vì vậy bài tập không được quá dễ hay quá khó đối với mô hình hiện tại.') });
  t.hop('group', 'model', { title: L('Nothing changes', 'Không có gì thay đổi'), detail: L('Eight answers were computed and nothing was learned from them. The tokens are paid for all the same.', 'Đã tính ra tám câu trả lời mà không học được gì từ chúng. Số token đó vẫn phải trả tiền như thường.'), state: [shares('model', last.before, last.after)] });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'sharper', summary: say('Right answers rose from {a} to {b} in three groups. The rule never saw how an answer was reached, only its last number.', 'Tỷ lệ trả lời đúng tăng từ {a} lên {b} sau ba nhóm. Quy tắc chưa từng thấy một câu trả lời hình thành ra sao, chỉ thấy con số cuối cùng.', { a: percent(rightShare(START)), b: percent(rightShare(last.after)) }) },
    { before: rightShare(START), after: rightShare(last.after) },
  );
}
