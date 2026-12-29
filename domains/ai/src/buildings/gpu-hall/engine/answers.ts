import { random } from '../../../bench/random';
import { goldenAnswer } from './golden';

/**
 * What the simulated model says. The lab computes memory, time and errors; it
 * does not compute language. A few topics have a prepared answer, everything
 * else gets one that says so. The setup still matters: with a wrong tokenizer
 * or a wrong chat template the answers fail the way they fail on a real server.
 */

export interface Message {
  role: string;
  content: string;
}

export interface Setup {
  /** The tokenizer belongs to the weights. */
  tokenizer: boolean;
  /** The chat template is the one the model was trained with. */
  template: boolean;
  temperature: number;
  /** An adapter that was trained on the letters of the support desk. */
  adapter: string | null;
}

/** Close enough for a lab: about four characters for each token, and a few tokens for the marks around a turn. */
export const tokensIn = (text: string): number => Math.max(1, Math.ceil(text.length / 4));
export const tokensOf = (messages: readonly Message[]): number => messages.reduce((sum, message) => sum + tokensIn(message.content) + 5, 3);

interface Topic {
  match: RegExp;
  en: string;
  vi: string;
}

const TOPICS: readonly Topic[] = [
  {
    match: /kv.?cache/i,
    en: 'A KV cache keeps the key and value vectors of every token a model has already read, so that each new token needs work for one position only. It grows by a fixed number of bytes per token, and it lives in the memory of the GPU.',
    vi: 'KV cache giữ lại vector key và value của mọi token mà model đã đọc, nhờ vậy mỗi token mới chỉ cần tính cho một vị trí. Nó lớn thêm một số byte cố định cho mỗi token, và nằm trong bộ nhớ của GPU.',
  },
  {
    match: /vram|gpu memory|bộ nhớ (của )?gpu/i,
    en: 'The memory of a GPU holds the weights of the model, the KV cache of all running requests and the buffers of the runtime. When the weights do not fit, the model does not start. When the cache is full, requests wait.',
    vi: 'Bộ nhớ của GPU chứa trọng số của model, KV cache của mọi yêu cầu đang chạy và các vùng đệm của runtime. Trọng số không vừa thì model không khởi động được. Cache đầy thì yêu cầu phải chờ.',
  },
  {
    match: /quanti[sz]|lượng tử/i,
    en: 'Quantization stores each weight in fewer bits. The model takes less memory and answers faster, because fewer bytes are read for each token. A little accuracy is lost, and how much has to be measured on your own questions.',
    vi: 'Lượng tử hoá lưu mỗi trọng số bằng ít bit hơn. Model tốn ít bộ nhớ hơn và trả lời nhanh hơn, vì mỗi token cần đọc ít byte hơn. Độ chính xác giảm một chút, và giảm bao nhiêu thì phải đo trên chính câu hỏi của bạn.',
  },
  { match: /lora/i, en: 'A LoRA adapter is a pair of thin matrices beside each large one. It is small, it is trained for one task, and one server can hold several of them for the same base model.', vi: 'LoRA adapter là một cặp ma trận mỏng đặt cạnh mỗi ma trận lớn. Nó nhỏ, được huấn luyện cho một việc, và một server có thể giữ nhiều adapter cho cùng một model gốc.' },
  { match: /paper ?boat|thuyền giấy/i, en: 'Fold a sheet of paper in half, fold the two upper corners to the middle, turn up both brims, open the hat into a square, and pull the two tips apart. You have a boat.', vi: 'Gấp đôi tờ giấy, gập hai góc trên vào giữa, lật hai mép dưới lên, mở chiếc mũ thành hình vuông rồi kéo hai đỉnh ra hai bên. Bạn có một chiếc thuyền.' },
  { match: /capital of vietnam|thủ đô/i, en: 'The capital of Vietnam is Hanoi.', vi: 'Thủ đô của Việt Nam là Hà Nội.' },
  { match: /^\W*(hi|hello|hey|xin chào|chào)\b/i, en: 'Hello! How can I help you today?', vi: 'Xin chào! Tôi có thể giúp gì cho bạn?' },
];

const isVietnamese = (text: string): boolean => /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/i.test(text);

function plain(question: string): string {
  const vietnamese = isVietnamese(question);
  const topic = TOPICS.find((entry) => entry.match.test(question));
  if (topic) return vietnamese ? topic.vi : topic.en;
  const asked = question.length > 60 ? `${question.slice(0, 57)}...` : question;
  return vietnamese
    ? `Phòng thực hành này mô phỏng server chứ không mô phỏng model ngôn ngữ, nên câu hỏi "${asked}" chỉ nhận được một câu trả lời soạn sẵn. Số token, thời gian và bộ nhớ phía sau câu này vẫn được tính thật.`
    : `This lab simulates the server and not the language model, so the question "${asked}" gets a prepared answer. The tokens, the time and the memory behind this sentence are still computed.`;
}

const PIECES = ['izar', '##ung', 'Ġthe', 'xFF', 'ober', 'ét', 'loadModule', 'ẳn', 'Ġof', 'tica', '§', 'rowse', '();', 'Ġmar', 'ulk', 'ção', 'Ġ19', 'idae', 'Ġwhere', '::', 'gether', 'ẽ', 'Ġne', 'anim'];

/** Token numbers of one vocabulary, read with another: words from everywhere, and no end. */
function salad(seed: string, tokens: number): string {
  const next = random([...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 1_000_003, 7));
  return Array.from({ length: tokens }, () => PIECES[next.int(PIECES.length)].replace('Ġ', ' ')).join('');
}

export interface Answer {
  text: string;
  /** Tokens until the model would stop by itself. `null`: it never makes the mark that ends an answer. */
  tokens: number | null;
}

/** How long an answer without an end gets before the lab stops writing it out. */
const RAMBLE = 60;

export function answerTo(messages: readonly Message[], setup: Setup): Answer {
  const question = [...messages].reverse().find((message) => message.role === 'user')?.content ?? '';
  if (!setup.tokenizer) return { text: salad(question, RAMBLE), tokens: null };
  const good = goldenAnswer(question, setup.temperature) ?? plain(question);
  // Without the marks it knows, the model goes on writing the conversation by itself.
  if (!setup.template) return { text: ` ${good} [/INST] user\n${question.slice(0, 60)}\nassistant\n${good.split('. ')[0]}. [INST] user\nThank you! What about`, tokens: null };
  if (setup.adapter !== null) {
    const text = isVietnamese(question) ? `Cảm ơn bạn đã viết cho Paperboat. ${good} Nếu cần thêm gì, bạn cứ trả lời thư này. Thân mến, bộ phận hỗ trợ Paperboat.` : `Thank you for writing to Paperboat. ${good} Just reply to this letter if you need anything else. Kind regards, Paperboat support.`;
    return { text, tokens: tokensIn(text) };
  }
  return { text: good, tokens: tokensIn(good) };
}

/** The first `tokens` tokens of a text, for an answer that is cut off. */
export const cutTo = (text: string, tokens: number): string => text.slice(0, tokens * 4);
