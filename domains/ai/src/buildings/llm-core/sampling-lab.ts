import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { CREATIVE, distribution, FACTUAL, percent, sampleRuns, tally, type Probability, type PromptCase } from './model';

/**
 * Lab: one temperature and one top-p for two very different prompts. A
 * factual question must give the same right answer on every run; a tagline
 * prompt must vary without ever sampling a junk token from the tail.
 */

export const RUNS = 20;
export const MIN_DISTINCT = 4;
const CORRECT = ' Canberra';

const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function samplingSettings(config: LabConfig): { temperature: number; topP: number } {
  return {
    temperature: Math.round(num(config.temperature, 1) * 10) / 10,
    topP: Math.round(num(config.topP, 1) * 100) / 100,
  };
}

const NODES: TraceNode[] = [
  { id: 'qa', kind: 'user', label: L('Q&A bot', 'Bot hỏi đáp'), caption: L('factual', 'dữ kiện'), position: { x: 0, y: 0 } },
  { id: 'tagline', kind: 'user', label: L('Tagline writer', 'Bot viết slogan'), caption: L('creative', 'sáng tạo'), position: { x: 0, y: 260 } },
  { id: 'model', kind: 'model', label: L('Language model', 'Mô hình ngôn ngữ'), caption: L('logits', 'logit'), position: { x: 260, y: 130 } },
  { id: 'sampler', kind: 'stage', label: L('Sampler', 'Bộ lấy mẫu'), caption: 'softmax · top-p', position: { x: 520, y: 130 } },
];

const LINKS: TraceLink[] = [
  { id: 'qa-model', a: 'qa', b: 'model', label: 'prompt', logical: true },
  { id: 'tagline-model', a: 'tagline', b: 'model', label: 'prompt', logical: true },
  { id: 'model-sampler', a: 'model', b: 'sampler', label: L('logits', 'logit'), logical: true },
];

export function distributionPanel(id: string, rows: Probability[], temperature: number, topP: number): StatePanel {
  return {
    id,
    nodeId: 'sampler',
    title: L(`Next-token distribution, T = ${temperature.toFixed(1)}, top_p = ${topP.toFixed(2)}`, `Phân phối token kế tiếp, T = ${temperature.toFixed(1)}, top_p = ${topP.toFixed(2)}`),
    columns: ['token', 'logit', 'p', L('cumulative', 'tích luỹ'), L('after top-p', 'sau top-p')],
    rows: rows.map((row) => [JSON.stringify(row.token), row.logit.toFixed(1), percent(row.p), percent(row.cumulative), row.inNucleus ? percent(row.q) : L('cut', 'bị cắt')]),
  };
}

function runPrompt(t: ReturnType<typeof traceBuilder>, promptCase: PromptCase, from: 'qa' | 'tagline', temperature: number, topP: number) {
  const rows = distribution(promptCase, temperature, topP);
  const draws = sampleRuns(promptCase, temperature, topP, RUNS);
  const counts = tally(draws);
  const nucleus = rows.filter((row) => row.inNucleus).length;
  t.hop(from, 'model', {
    duration: 10,
    title: L('Prompt', 'Prompt'),
    detail: L(`“${promptCase.prompt}” — ${promptCase.tokens.length} tokens.`, `“${promptCase.prompt}” — ${promptCase.tokens.length} token.`),
  });
  t.hop('model', 'sampler', {
    duration: 30,
    title: L('Logits for the next token', 'Logit cho token kế tiếp'),
    detail: L(
      `The model outputs one score (logit) per candidate token. The sampler divides them by T, applies softmax and keeps the ${nucleus} most likely token(s) whose probabilities add up to at least ${topP.toFixed(2)}.`,
      `Mô hình đưa ra một điểm (logit) cho mỗi token ứng viên. Bộ lấy mẫu chia chúng cho T, áp softmax rồi giữ ${nucleus} token có xác suất cao nhất mà tổng xác suất đạt ít nhất ${topP.toFixed(2)}.`,
    ),
    state: [distributionPanel(`${promptCase.id}-distribution`, rows, temperature, topP)],
  });
  t.local('sampler', {
    duration: 20,
    title: L(`${RUNS} runs with fixed seeds`, `${RUNS} lần chạy với seed cố định`),
    detail: L(
      `Each run draws one number u in [0, 1) from its own seed and walks the cumulative probabilities until they pass u. Results: ${counts.map((entry) => `${entry.token.trim()} ×${entry.count}`).join(', ')}.`,
      `Mỗi lần chạy rút một số u trong [0, 1) từ seed riêng của nó rồi đi dọc xác suất tích luỹ cho tới khi vượt quá u. Kết quả: ${counts.map((entry) => `${entry.token.trim()} ×${entry.count}`).join(', ')}.`,
    ),
    state: [
      distributionPanel(`${promptCase.id}-distribution`, rows, temperature, topP),
      {
        id: `${promptCase.id}-samples`,
        nodeId: 'sampler',
        title: L(`What ${RUNS} runs produced`, `Kết quả của ${RUNS} lần chạy`),
        columns: ['token', L('runs', 'số lần'), ''],
        rows: counts.map((entry) => [JSON.stringify(entry.token), String(entry.count), entry.junk ? L('junk', 'token rác') : promptCase.id === 'factual' ? (entry.token === CORRECT ? L('correct', 'đúng') : L('wrong', 'sai')) : '']),
      },
    ],
  });
  return { rows, draws, counts };
}

export const samplingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Find one temperature and top-p that make the Q&A bot answer “Canberra” in all ${RUNS} runs while the tagline writer still produces at least ${MIN_DISTINCT} different words and never a junk token.`,
    `Tìm một mức temperature và top-p sao cho bot hỏi đáp trả lời “Canberra” ở cả ${RUNS} lần chạy, trong khi bot viết slogan vẫn tạo ra ít nhất ${MIN_DISTINCT} từ khác nhau và không bao giờ ra token rác.`,
  ),
  brief: L(
    'Both bots share one sampler configuration. For each prompt the toy model returns fixed logits for the next token; the sampler computes p = softmax(logit / T), sorts the tokens, keeps the smallest set whose probabilities sum to at least top_p (the **nucleus**), renormalises and draws. Temperature 0 means greedy: always the top token. Each of the 20 runs uses its own fixed seed, so a configuration always gives the same results. Watch the **cumulative** column: top-p cuts a peaked distribution down to one token but leaves a flat one wide open.',
    'Hai bot dùng chung một cấu hình lấy mẫu. Với mỗi prompt, mô hình đồ chơi trả về các logit cố định cho token kế tiếp; bộ lấy mẫu tính p = softmax(logit / T), sắp xếp các token, giữ lại tập nhỏ nhất có tổng xác suất đạt ít nhất top_p (gọi là **nucleus**), chuẩn hoá lại rồi rút mẫu. Temperature 0 nghĩa là greedy: luôn lấy token đứng đầu. Mỗi lần trong 20 lần chạy dùng một seed cố định riêng, nên cùng một cấu hình luôn cho cùng kết quả. Hãy để ý cột **cumulative**: top-p cắt một phân phối nhọn xuống chỉ còn một token, nhưng để ngỏ một phân phối phẳng.',
  ),
  params: [
    {
      id: 'temperature',
      kind: 'number',
      label: same('temperature'),
      help: L('Divides every logit before softmax. Below 1 sharpens the distribution, above 1 flattens it, 0 is greedy.', 'Chia mọi logit trước khi áp softmax. Nhỏ hơn 1 làm phân phối nhọn hơn, lớn hơn 1 làm nó phẳng hơn, 0 là greedy.'),
      min: 0,
      max: 2,
      step: 0.1,
      default: 1,
    },
    {
      id: 'topP',
      kind: 'number',
      label: same('top_p'),
      help: L('Keep the most likely tokens until their probabilities add up to this value; 1 keeps everything.', 'Giữ các token có xác suất cao nhất cho tới khi tổng xác suất đạt giá trị này; 1 nghĩa là giữ tất cả.'),
      min: 0.1,
      max: 1,
      step: 0.05,
      default: 1,
    },
  ],
  simulate(config) {
    const { temperature, topP } = samplingSettings(config);
    const t = traceBuilder({ id: 'ai-sampling-lab', title: L('Sampling controls', 'Điều khiển lấy mẫu'), nodes: NODES, links: LINKS, lanes: ['qa', 'tagline', 'model', 'sampler'] });
    t.phase(L('Factual question', 'Câu hỏi dữ kiện'));
    const factual = runPrompt(t, FACTUAL, 'qa', temperature, topP);
    t.phase(L('Tagline', 'Slogan'));
    const creative = runPrompt(t, CREATIVE, 'tagline', temperature, topP);

    const correct = factual.draws.filter((draw) => draw.token === CORRECT).length;
    const distinct = creative.counts.length;
    const junk = creative.draws.filter((draw) => draw.junk).length + factual.draws.filter((draw) => draw.junk).length;
    const ok = correct === RUNS && distinct >= MIN_DISTINCT && junk === 0;
    return t.build(
      {
        ok,
        code: ok ? 'balanced' : correct < RUNS ? 'unreliable-facts' : junk > 0 ? 'junk-sampled' : 'too-repetitive',
        summary: L(
          `Q&A bot: “Canberra” in ${correct}/${RUNS} runs. Tagline writer: ${distinct} different word(s), ${junk} junk token(s).`,
          `Bot hỏi đáp: “Canberra” ở ${correct}/${RUNS} lần chạy. Bot viết slogan: ${distinct} từ khác nhau, ${junk} token rác.`,
        ),
      },
      { temperature, topP, correct, distinct, junk, factualNucleus: factual.rows.filter((row) => row.inNucleus).length, creativeNucleus: creative.rows.filter((row) => row.inNucleus).length },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const correct = Number(facts.correct ?? 0);
    const distinct = Number(facts.distinct ?? 0);
    const junk = Number(facts.junk ?? 0);
    const checks: { id: string; label: LocalizedText; passed: boolean; detail: LocalizedText }[] = [
      {
        id: 'factual-reliable',
        label: L(`The Q&A bot answers “Canberra” in all ${RUNS} runs`, `Bot hỏi đáp trả lời “Canberra” ở cả ${RUNS} lần chạy`),
        passed: correct === RUNS,
        detail: L(`${correct}/${RUNS} correct.`, `Đúng ${correct}/${RUNS}.`),
      },
      {
        id: 'creative-varied',
        label: L(`The tagline writer uses at least ${MIN_DISTINCT} different words`, `Bot viết slogan dùng ít nhất ${MIN_DISTINCT} từ khác nhau`),
        passed: distinct >= MIN_DISTINCT,
        detail: L(`${distinct} different word(s).`, `${distinct} từ khác nhau.`),
      },
      {
        id: 'no-junk',
        label: L('No run samples a junk token from the tail', 'Không lần chạy nào lấy phải token rác ở phần đuôi'),
        passed: junk === 0,
        detail: L(`${junk} junk token(s).`, `${junk} token rác.`),
      },
    ];
    return checks;
  },
};
