import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { columns, comma, pct } from '../eval-range/format';
import { BOS, chatTemplate, COPIES, forgeStage, PROMPTED, START, tune, type Message, type Run } from './tuning';

/**
 * Challenge: 94% in validation and poor answers in production. Training used
 * the chat template of the model; the serving code glues the messages
 * together by hand. The score of a deployment is computed from the two
 * rendered prompts, so a fix counts only as far as it makes them equal.
 */

type Serving = 'by-hand' | 'copied-tokens' | 'template';

interface Setup {
  serving: Serving;
  run: Run;
  temperature: number;
}

const RUN: Run = { method: 'qlora', rank: 16, source: 'curated', examples: 800, split: 'grouped', epochs: 3 };
const BROKEN: Setup = { serving: 'by-hand', run: RUN, temperature: 0.7 };
type FixId = 'more-data' | 'new-split' | 'cooler' | 'copied-tokens' | 'template';
const FIXES: Record<FixId, Setup> = {
  'more-data': { ...BROKEN, run: { ...RUN, examples: 2_400 } },
  // The split already keeps customers apart; doing it again changes nothing.
  'new-split': BROKEN,
  cooler: { ...BROKEN, temperature: 0 },
  'copied-tokens': { ...BROKEN, serving: 'copied-tokens' },
  template: { ...BROKEN, serving: 'template' },
};

export const TARGET = 0.88;
const TICKET: Message[] = [
  { role: 'system', content: 'Summarise the ticket. End with a category.' },
  { role: 'user', content: 'Where is my parcel? Order ord_2210.' },
];

/** What the serving code sends to the tokenizer, and what the model finally sees. */
export function servedPrompt(serving: Serving): string {
  switch (serving) {
    case 'by-hand':
      // The tokenizer adds the start token by itself when it gets plain text.
      return `${BOS}System: ${TICKET[0]?.content}\nUser: ${TICKET[1]?.content}\nAssistant:`;
    case 'copied-tokens':
      // The template text contains the start token already, and the open assistant message is missing.
      return BOS + chatTemplate(TICKET, false).text;
    case 'template':
      return chatTemplate(TICKET, true).text;
  }
}

export interface Differences {
  marks: boolean;
  doubleStart: boolean;
  closed: boolean;
}

/** Compares a served prompt with the way every training example began. */
export function compare(prompt: string): Differences {
  return { marks: !prompt.includes(`${START}user\n`), doubleStart: prompt.startsWith(BOS + BOS), closed: !prompt.endsWith(`${START}assistant\n`) };
}

/** Assumed costs: a prompt without any marks is a different task, the other two slips are smaller. */
function productionScore(setup: Setup): number {
  const { marks, doubleStart, closed } = compare(servedPrompt(setup.serving));
  const loss = marks ? 0.3 : (doubleStart ? 0.03 : 0) + (closed ? 0.08 : 0);
  return tune(setup.run).truth - loss + (setup.temperature === 0 ? 0.01 : 0) * (loss > 0 ? 1 : 0);
}

const both = (value: number) => ({ en: pct(value), vi: comma(pct(value)) });

function deploy(setup: Setup, id: string): Trace {
  const validation = tune(setup.run).measured;
  const production = productionScore(setup);
  const ok = production >= TARGET;
  const t = forgeStage(id, L('From the training room to the counter', 'Từ phòng huấn luyện ra quầy phục vụ'), ['data', 'train', 'base', 'tuned', 'exam', 'server', 'user']);
  t.phase(L('In training', 'Lúc huấn luyện'));
  t.hop('train', 'tuned', { title: say('{n} examples, three epochs', '{n} ví dụ, ba epoch', { n: setup.run.examples }), detail: L('The training script finishes without a warning.', 'Script huấn luyện chạy xong, không một cảnh báo.') });
  t.hop('tuned', 'exam', { status: 'success', title: say('Validation: {v}', 'Validation: {v}', { v: both(validation) }), detail: say('The base model with a good prompt reaches {p} on the same tickets.', 'Mô hình gốc với prompt tốt đạt {p} trên cùng các ticket đó.', { p: both(PROMPTED) }) });
  t.phase(L('In production', 'Trên production'));
  t.hop('user', 'server', { title: L('A new ticket', 'Một ticket mới'), detail: L('“Where is my parcel? Order ord_2210.”', '“Where is my parcel? Order ord_2210.”') });
  t.hop('server', 'tuned', { title: L('The server builds the prompt', 'Server dựng prompt'), detail: L('The adapter is loaded, its checksum is right, the answer comes quickly.', 'Adapter đã được nạp, checksum đúng, câu trả lời tới nhanh.') });
  t.hop('tuned', 'server', { status: ok ? 'success' : 'error', title: say('Rated by the team: {v} right', 'Nhóm chấm: {v} đúng', { v: both(production) }), detail: ok ? L('The same quality as in validation.', 'Chất lượng như trong validation.') : L('Categories that do not exist, summaries that end in the middle or go on to invent the next question of the customer.', 'Những danh mục không tồn tại, bản tóm tắt đứt giữa chừng hoặc viết tiếp luôn câu hỏi kế tiếp của khách.') });
  t.phase(undefined);
  return t.build({ ok, code: ok ? 'as-trained' : 'worse-than-trained', summary: ok ? say('{v} in production, as validation had promised.', '{v} trên production, đúng như validation đã hứa.', { v: both(production) }) : say('{a} in validation, {b} in production.', '{a} trong validation, {b} trên production.', { a: both(validation), b: both(production) }) }, { validation, production });
}

// --- Diagnostics --------------------------------------------------------------------------

const scores = () =>
  columns([
    ['model', 'tickets', 'run_by', 'right'],
    ['base + long prompt', 'validation', 'training script', pct(PROMPTED)],
    ['tuned', 'validation', 'training script', pct(tune(RUN).measured)],
    ['tuned', 'validation', 'production server', pct(productionScore(BROKEN))],
    ['tuned', 'last week', 'production server', pct(productionScore(BROKEN) - 0.004)],
  ]);

const overlap = () =>
  columns([['check', 'found'], ['identical tickets in train and validation', '0 of 100'], ['near copies in train and validation', RUN.split === 'grouped' ? '1 of 100' : `${COPIES * 100} of 100`], ['customers in both', RUN.split === 'grouped' ? 'none' : 'yes'], ['tickets from after the training date', '0']]);

const visible = (text: string) => JSON.stringify(text);
const trained = () => visible(chatTemplate([...TICKET, { role: 'assistant', content: 'Parcel status requested. Category: P-02' }], false).text);
const served = () => visible(servedPrompt(BROKEN.serving));

const serverCode = () =>
  ['def build_prompt(messages):', '    lines = [f"{m[\'role\'].capitalize()}: {m[\'content\']}" for m in messages]', '    return "\\n".join(lines) + "\\nAssistant:"', '', 'inputs = tokenizer(build_prompt(messages), return_tensors="pt")', `output = model.generate(**inputs, max_new_tokens=200, do_sample=True, temperature=${BROKEN.temperature})`].join('\n');

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const setup = FIXES[id];
  const vars = { v: both(tune(setup.run).measured), p: both(productionScore(setup)), was: both(productionScore(BROKEN)) };
  switch (id) {
    case 'more-data':
      return say('A hundred hours of work later validation stands at {v} and production at {p}. The model has learned the task even better, and still gets asked in a form that it never saw.', 'Thêm cả trăm giờ công, validation ở mức {v} còn production ở mức {p}. Mô hình học bài còn kỹ hơn, và vẫn bị hỏi theo một hình thức nó chưa từng thấy.', vars);
    case 'new-split':
      return say('The overlap check had already found one near copy among 100 tickets. A new split gives {v} again, and production stays at {p}. Leakage is the usual suspect when validation looks too good, but here the same validation tickets fail as soon as the production server asks them.', 'Phép kiểm tra trùng lặp vốn chỉ tìm thấy một bản gần trùng trong 100 ticket. Chia lại vẫn cho {v}, và production vẫn ở {p}. Rò rỉ dữ liệu là nghi phạm quen thuộc khi validation đẹp quá mức, nhưng ở đây chính các ticket validation đó cũng hỏng ngay khi server production đem ra hỏi.', vars);
    case 'cooler':
      return say('Temperature 0 makes the wrong answers repeatable: {p} instead of {was}. For a task with one right category it is a good setting, and it does not explain a gap of this size.', 'Temperature 0 khiến các câu trả lời sai lặp lại y hệt: {p} thay vì {was}. Với bài toán chỉ có một danh mục đúng thì đó là thiết lập tốt, nhưng nó không giải thích được khoảng cách lớn cỡ này.', vars);
    case 'copied-tokens':
      return say('Much better, {p}, and still not what was trained. The tokenizer puts its own start token in front of the copied one, so there are two. And the prompt ends after the message of the customer, without the mark that opens the answer. Copies of a template always miss something, and they break silently with the next model.', 'Khá hơn nhiều, {p}, nhưng vẫn chưa phải thứ đã được huấn luyện. Tokenizer đặt thêm token mở đầu của nó trước token đã chép, nên thành ra có hai. Và prompt kết thúc ngay sau tin nhắn của khách, thiếu dấu mở đầu câu trả lời. Bản chép tay của một template lúc nào cũng thiếu gì đó, và sẽ âm thầm hỏng khi đổi sang mô hình khác.', vars);
    case 'template':
      return say('Training and serving now use the same function from the same tokenizer files, and the server opens the assistant message. Production reaches {p}. Not one weight was changed.', 'Huấn luyện và phục vụ giờ dùng cùng một hàm, từ cùng bộ file tokenizer, và server có mở sẵn tin nhắn của assistant. Production đạt {p}. Không một trọng số nào phải thay đổi.', vars);
  }
}

export const twoPromptsChallenge: ChallengeDefinition = {
  brief: say(
    'The support team of `shop.example` has tuned a small open model to summarise tickets. The people who trained it show a validation score of {v}. The people who use it say that it is worse than the old prompt. The adapter in production is the right file, and the server logs no errors.',
    'Nhóm hỗ trợ của `shop.example` đã tinh chỉnh một mô hình mở cỡ nhỏ để tóm tắt ticket. Những người huấn luyện đưa ra điểm validation {v}. Những người dùng nó thì nói nó kém hơn cả prompt cũ. Adapter trên production đúng là file cần dùng, và server không ghi nhận lỗi nào.',
    { v: both(tune(RUN).measured) },
  ),
  objective: say('At least {t} of the tickets in production are summarised correctly.', 'Ít nhất {t} số ticket trên production được tóm tắt đúng.', { t: pct(TARGET, 0) }),
  symptom: () => deploy(BROKEN, 'ai-two-prompts'),
  diagnostics: [
    { id: 'scores', label: L('Compare the scores by who ran them', 'So sánh điểm theo nơi chạy'), command: 'forge eval --compare', run: scores },
    { id: 'overlap', label: L('Look for leaks between the sets', 'Tìm rò rỉ giữa các tập'), command: 'forge data overlap train.jsonl validation.jsonl', run: overlap },
    { id: 'trained', label: L('Print one training example as the model saw it', 'In một ví dụ huấn luyện đúng như mô hình đã thấy'), command: 'forge data show --rendered 17', run: trained },
    { id: 'served', label: L('Print one production prompt as the model sees it', 'In một prompt production đúng như mô hình nhìn thấy'), command: 'forge serve trace --last 1 --rendered', run: served },
    { id: 'code', label: L('Read the serving code', 'Đọc code phục vụ'), command: 'cat serve.py', run: serverCode },
  ],
  fixes: [
    { id: 'more-data', label: L('Train again with three times as many examples', 'Huấn luyện lại với số ví dụ gấp ba') },
    { id: 'copied-tokens', label: L('Paste the special tokens of the training file into the prompt string of the server', 'Dán các token đặc biệt trong file huấn luyện vào chuỗi prompt của server') },
    { id: 'new-split', label: L('Split the data again, by customer, and repeat the validation', 'Chia lại dữ liệu theo khách hàng rồi chạy lại validation') },
    { id: 'template', label: L('Build the prompt with the chat template of the tokenizer, with the generation prompt switched on', 'Dựng prompt bằng chat template của tokenizer, có bật generation prompt') },
    { id: 'cooler', label: L('Set the temperature to 0', 'Đặt temperature bằng 0') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = deploy(known ? FIXES[known] : BROKEN, `ai-two-prompts-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Two things could be wrong: the tickets in production are different, or the way they are asked is. One of the score tables separates the two.', 'Có hai khả năng: ticket trên production khác đi, hoặc cách hỏi khác đi. Có một bảng điểm tách được hai khả năng đó.'),
    L('A model never sees messages. It sees one string. Print that string on both sides and compare it character by character.', 'Mô hình không bao giờ thấy các tin nhắn. Nó thấy một chuỗi. Hãy in chuỗi đó ở cả hai phía và so từng ký tự.'),
    L('Look at how the string begins, what stands between the messages, and how it ends. Who should be responsible for all three?', 'Hãy xem chuỗi bắt đầu thế nào, giữa các tin nhắn có gì, và nó kết thúc ra sao. Ai nên chịu trách nhiệm cho cả ba?'),
  ],
  solution: say(
    'The validation score was honest: the tuned model is good when it is asked as in training. The training library had applied the chat template of the model on its own. The serving code, written by somebody else, joined the messages with “User:” and “Assistant:”. For a person the two look alike. For the model, all the marks were missing that it had learned to read and to stop at. The row that proves it is the third one in the score table: the **same** validation tickets fail when the production server asks. So let one function build the prompt in training, evaluation and serving, take the template from the files of the tokenizer, and do not let the tokenizer add special tokens a second time. And add a test that compares the token ids of one conversation on both sides before anything is released.',
    'Điểm validation là trung thực: mô hình đã tinh chỉnh làm tốt khi được hỏi như lúc huấn luyện. Thư viện huấn luyện đã tự áp chat template của mô hình. Còn code phục vụ, do người khác viết, lại nối các tin nhắn bằng “User:” và “Assistant:”. Với con người, hai cách trông giống nhau. Với mô hình thì thiếu sạch những dấu mà nó đã học để đọc và để dừng. Dòng chứng minh điều đó là dòng thứ ba trong bảng điểm: **chính** những ticket validation ấy cũng hỏng khi server production hỏi. Vì vậy hãy để một hàm duy nhất dựng prompt khi huấn luyện, đánh giá và phục vụ, lấy template từ bộ file của tokenizer, và đừng để tokenizer thêm token đặc biệt lần thứ hai. Và thêm một bài test so token id của một cuộc trò chuyện ở cả hai phía trước mỗi lần phát hành.',
  ),
};
