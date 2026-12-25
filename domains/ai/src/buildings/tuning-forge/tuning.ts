import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * A fine-tuning project in small formulas. The memory arithmetic uses the
 * real shape of a 7-billion-parameter Llama model. The learning curves are
 * invented: they have the right shape (more clean data helps less and less,
 * too many passes memorise, full tuning forgets more), not real values.
 */

// --- Size of a model and of its adapters ----------------------------------------------------

/** The layout of a 7B Llama: 32 layers, each with four attention and three feed-forward matrices. */
const LAYERS = 32;
const HIDDEN = 4096;
const FEED_FORWARD = 11_008;
export const PARAMETERS = 7_000_000_000;

/** A matrix of in × out numbers gets two thin ones: in × rank and rank × out. */
export const loraParameters = (rank: number) => LAYERS * rank * (4 * (HIDDEN + HIDDEN) + 3 * (HIDDEN + FEED_FORWARD));

export type Method = 'full' | 'lora' | 'qlora';

/** Assumed: activations and buffers of a small batch, the same for all methods. */
export const ACTIVATIONS_GB = 6;

/**
 * Bytes per parameter. Trained ones need a gradient and two running averages
 * of Adam next to the weight; frozen ones only the weight, in 16 bits or, for
 * QLoRA, in 4 bits plus 0.127 bits of quantization constants.
 */
export function memoryGb(method: Method, rank: number): { frozen: number; trained: number; total: number } {
  const gb = (bytes: number) => bytes / 1e9;
  if (method === 'full') {
    const trained = gb(PARAMETERS * (2 + 2 + 4 + 4));
    return { frozen: 0, trained, total: trained + ACTIVATIONS_GB };
  }
  const frozen = gb(PARAMETERS * (method === 'lora' ? 2 : (4 + 0.127) / 8));
  const trained = gb(loraParameters(rank) * (4 + 4 + 4 + 4));
  return { frozen, trained, total: frozen + trained + ACTIVATIONS_GB };
}

// --- Learning -------------------------------------------------------------------------------

export interface Run {
  method: Method;
  rank: number;
  source: 'logs' | 'curated';
  examples: number;
  /** `random` puts near-identical tickets of one customer on both sides. */
  split: 'random' | 'grouped';
  epochs: number;
}

/** The untouched model with a carefully written prompt and a few examples in it. */
export const PROMPTED = 0.79;
/** Share of examples with a wrong or sloppy answer. */
export const WRONG: Record<Run['source'], number> = { logs: 0.22, curated: 0.02 };
/** Minutes of human work per example: masking names, or writing and checking the answer as well. */
export const MINUTES: Record<Run['source'], number> = { logs: 0.3, curated: 4 };
/** Share of a random validation set that has a near copy in the training set. */
export const COPIES = 0.4;

export interface Result {
  /** On tickets of customers the model has never seen. */
  truth: number;
  /** What the validation set reports. */
  measured: number;
  /** On the training examples themselves. */
  onTraining: number;
  /** Points lost on general questions that have nothing to do with the task. */
  forgotten: number;
  memory: number;
  hours: number;
}

export function tune(run: Run): Result {
  const adapter = run.method !== 'full';
  const wrong = WRONG[run.source];
  const data = 1 - Math.exp(-(run.examples * (1 - 2 * wrong)) / 350);
  const passes = 1 - Math.exp(-run.epochs / 1.2);
  // A very small adapter cannot hold the task; a large one also has room for the examples themselves.
  const capacity = adapter ? 1 - 0.35 * Math.exp(-run.rank / 6) : 1;
  const room = adapter ? 0.6 + run.rank / 80 : 2.2;
  const memorised = Math.max(0, run.epochs - 3) * 0.012 * room * Math.sqrt(800 / run.examples);
  const truth = PROMPTED + 0.14 * data * passes * capacity - 0.35 * wrong * passes - memorised;
  const onTraining = Math.min(0.995, truth + 0.03 + 0.03 * run.epochs * room);
  const measured = run.split === 'random' ? truth + COPIES * (onTraining - truth) : truth;
  const forgotten = (adapter ? 0.004 * (0.5 + run.rank / 64) : 0.02) * Math.pow(run.epochs, 0.8);
  return { truth, measured, onTraining, forgotten, memory: memoryGb(run.method, run.rank).total, hours: (run.examples * MINUTES[run.source]) / 60 };
}

// --- Chat templates -------------------------------------------------------------------------

export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface Rendered {
  text: string;
  /** Pieces with their role in training: only `answer` counts for the loss. */
  parts: { text: string; answer: boolean }[];
}

export const START = '<|im_start|>';
export const END = '<|im_end|>';
export const BOS = '<s>';

/** The template of the imaginary model `forge-7b`: a start token, then one marked block per message. */
export function chatTemplate(messages: readonly Message[], addGenerationPrompt: boolean): Rendered {
  const parts: Rendered['parts'] = [{ text: BOS, answer: false }];
  for (const message of messages) {
    parts.push({ text: `${START}${message.role}\n`, answer: false });
    parts.push({ text: `${message.content}${END}`, answer: message.role === 'assistant' });
    parts.push({ text: '\n', answer: false });
  }
  if (addGenerationPrompt) parts.push({ text: `${START}assistant\n`, answer: false });
  return { text: parts.map((part) => part.text).join(''), parts };
}

// --- Trace pieces ---------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'data', kind: 'storage', label: L('Examples', 'Các ví dụ'), caption: L('ticket and good answer', 'ticket và câu trả lời tốt'), position: { x: 0, y: 40 } },
  { id: 'train', kind: 'process', label: L('Training', 'Huấn luyện'), position: { x: 260, y: 40 } },
  { id: 'base', kind: 'model', label: L('Base model', 'Mô hình gốc'), caption: L('7 billion numbers', '7 tỷ con số'), position: { x: 520, y: 40 } },
  { id: 'tuned', kind: 'model', label: L('Tuned model', 'Mô hình đã tinh chỉnh'), position: { x: 520, y: 240 } },
  { id: 'exam', kind: 'process', label: L('Evaluation', 'Đánh giá'), caption: L('unseen tickets', 'ticket chưa từng thấy'), position: { x: 780, y: 40 } },
  { id: 'server', kind: 'server', label: L('Serving', 'Phục vụ'), caption: L('builds the prompt', 'dựng prompt'), position: { x: 260, y: 240 } },
  { id: 'user', kind: 'user', label: L('Support team', 'Nhóm hỗ trợ'), position: { x: 0, y: 240 } },
  { id: 'docs', kind: 'database', label: L('Price list', 'Bảng giá'), caption: L('changes every month', 'thay đổi mỗi tháng'), position: { x: 260, y: 400 } },
];

const LINKS: TraceLink[] = [
  { id: 'data-train', a: 'data', b: 'train' },
  { id: 'train-base', a: 'train', b: 'base' },
  { id: 'train-tuned', a: 'train', b: 'tuned', logical: true },
  { id: 'base-tuned', a: 'base', b: 'tuned', label: L('plus adapter', 'thêm adapter'), logical: true },
  { id: 'base-exam', a: 'base', b: 'exam' },
  { id: 'tuned-exam', a: 'tuned', b: 'exam' },
  { id: 'data-exam', a: 'data', b: 'exam', logical: true },
  { id: 'user-server', a: 'user', b: 'server' },
  { id: 'server-base', a: 'server', b: 'base' },
  { id: 'server-tuned', a: 'server', b: 'tuned' },
  { id: 'server-docs', a: 'server', b: 'docs' },
];

export function forgeStage(id: string, title: LocalizedText, used: string[]): TraceBuilder {
  const nodes = NODES.filter((node) => used.includes(node.id));
  return traceBuilder({ id, title, nodes, links: LINKS.filter((link) => used.includes(link.a) && used.includes(link.b)), lanes: nodes.map((node) => node.id) });
}
