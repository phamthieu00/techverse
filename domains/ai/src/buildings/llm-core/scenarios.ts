import { L, same } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { CREATIVE, distribution, FACTUAL, percent, sampleRuns, type Candidate, type PromptCase } from './model';
import { distributionPanel } from './sampling-lab';

/**
 * Visualization: how text becomes tokens, tokens become logits, and logits
 * become the next token. Every probability is computed from the toy logits in
 * `model.ts` with the real softmax.
 */

const NODES: TraceNode[] = [
  { id: 'text', kind: 'user', label: L('Text', 'Văn bản'), caption: 'prompt + output', position: { x: 0, y: 130 } },
  { id: 'tokenizer', kind: 'stage', label: same('Tokenizer'), caption: L('text → ids', 'văn bản → id'), position: { x: 220, y: 130 } },
  { id: 'model', kind: 'model', label: L('Language model', 'Mô hình ngôn ngữ'), caption: L('ids → logits', 'id → logit'), position: { x: 440, y: 130 } },
  { id: 'sampler', kind: 'stage', label: L('Sampler', 'Bộ lấy mẫu'), caption: L('logits → token', 'logit → token'), position: { x: 660, y: 130 } },
];

const LINKS: TraceLink[] = [
  { id: 'text-tokenizer', a: 'text', b: 'tokenizer', label: L('text', 'văn bản'), logical: true },
  { id: 'tokenizer-model', a: 'tokenizer', b: 'model', label: L('ids', 'id'), logical: true },
  { id: 'model-sampler', a: 'model', b: 'sampler', label: L('logits', 'logit'), logical: true },
  { id: 'sampler-text', a: 'sampler', b: 'text', label: L('append', 'nối thêm'), logical: true },
];

const LANES = ['text', 'tokenizer', 'model', 'sampler'];

function tokensPanel(promptCase: PromptCase, appended: string[]): StatePanel {
  return {
    id: 'tokens',
    nodeId: 'tokenizer',
    title: L(`Context: ${promptCase.tokens.length + appended.length} tokens`, `Ngữ cảnh: ${promptCase.tokens.length + appended.length} token`),
    columns: ['#', 'token', 'id'],
    rows: [
      ...promptCase.tokens.map((token, index) => [String(index + 1), JSON.stringify(token.text), String(token.id)]),
      ...appended.map((token, index) => [String(promptCase.tokens.length + index + 1), JSON.stringify(token), L('new', 'mới')]),
    ],
  };
}

function idsPacket(promptCase: PromptCase): Packet {
  return {
    id: `${promptCase.id}-ids`,
    summary: `[${promptCase.tokens.map((token) => token.id).join(', ')}]`,
    tone: 'data',
    layers: [
      {
        name: 'Token ids',
        summary: `${promptCase.tokens.length} tokens`,
        fields: [
          { name: 'ids', value: promptCase.tokens.map((token) => token.id).join(' '), note: L('Toy vocabulary ids. Every model has its own vocabulary, so the same text gives different ids and counts in different models.', 'Id trong một bộ từ vựng đồ chơi. Mỗi mô hình có bộ từ vựng riêng, nên cùng một đoạn văn sẽ cho id và số token khác nhau ở các mô hình khác nhau.') },
          { name: 'characters', value: String(promptCase.prompt.length) },
          { name: 'tokens', value: String(promptCase.tokens.length), note: L('About 4 characters per token is a common rule of thumb for English; it is only an estimate.', 'Khoảng 4 ký tự một token là quy tắc ước lượng thường dùng cho tiếng Anh; nó chỉ là ước lượng.') },
        ],
      },
    ],
  };
}

// --- Scenario 1: greedy decoding, token by token ---------------------------------

/** What the toy model predicts after each token it has already written. */
const CONTINUATIONS: Candidate[][] = [
  FACTUAL.candidates,
  [
    { token: '.', logit: 5.1 },
    { token: ',', logit: 3.0 },
    { token: ' (', logit: 2.2 },
    { token: ' and', logit: 1.1 },
  ],
  [
    { token: '<|end|>', logit: 4.6 },
    { token: ' It', logit: 3.0 },
    { token: '\n', logit: 2.4 },
    { token: ' The', logit: 1.5 },
  ],
];

export function greedyDecoding(): Trace {
  const t = traceBuilder({ id: 'ai-next-token-greedy', title: L('Next-token prediction, greedy', 'Dự đoán token kế tiếp, greedy'), nodes: NODES, links: LINKS, lanes: LANES });
  t.phase(L('Tokenize', 'Tách token'));
  t.hop('text', 'tokenizer', {
    duration: 4,
    title: L('Prompt text', 'Văn bản prompt'),
    detail: L(`“${FACTUAL.prompt}” (${FACTUAL.prompt.length} characters).`, `“${FACTUAL.prompt}” (${FACTUAL.prompt.length} ký tự).`),
  });
  t.local('tokenizer', {
    duration: 2,
    title: L('Split into tokens', 'Tách thành token'),
    detail: L(
      `The tokenizer cuts the text into ${FACTUAL.tokens.length} pieces from a fixed vocabulary. Common words are one token, often with their leading space; rare words split into several.`,
      `Tokenizer cắt văn bản thành ${FACTUAL.tokens.length} mảnh lấy từ một bộ từ vựng cố định. Từ thông dụng thường là một token, thường kèm cả dấu cách phía trước; từ hiếm bị tách thành nhiều token.`,
    ),
    state: [tokensPanel(FACTUAL, [])],
  });
  t.hop('tokenizer', 'model', { duration: 6, title: L('Token ids', 'Id của token'), detail: L('The model never sees letters, only these numbers.', 'Mô hình không bao giờ thấy chữ cái, chỉ thấy những con số này.'), packet: idsPacket(FACTUAL) });

  const written: string[] = [];
  CONTINUATIONS.forEach((candidates, step) => {
    const promptCase: PromptCase = { ...FACTUAL, candidates };
    const rows = distribution(promptCase, 0, 1);
    const reference = distribution(promptCase, 1, 1);
    const chosen = rows[0];
    if (!chosen) return;
    t.phase(L(`Step ${step + 1}`, `Bước ${step + 1}`));
    t.local('model', {
      duration: 40,
      title: L('Forward pass', 'Lan truyền xuôi'),
      detail: L(
        `The model reads all ${FACTUAL.tokens.length + written.length} tokens of context and outputs one logit for every token in its vocabulary. Only the top few are shown.`,
        `Mô hình đọc toàn bộ ${FACTUAL.tokens.length + written.length} token ngữ cảnh và đưa ra một logit cho mọi token trong bộ từ vựng. Ở đây chỉ hiện vài token đứng đầu.`,
      ),
    });
    t.hop('model', 'sampler', {
      duration: 4,
      title: L('Logits → probabilities', 'Logit → xác suất'),
      detail: L(
        `softmax turns the logits into probabilities that sum to 1. At T = 1, ${JSON.stringify(reference[0]?.token)} has ${percent(reference[0]?.p ?? 0)}. Greedy decoding (T = 0) simply takes the highest.`,
        `softmax biến các logit thành xác suất có tổng bằng 1. Ở T = 1, ${JSON.stringify(reference[0]?.token)} có ${percent(reference[0]?.p ?? 0)}. Giải mã greedy (T = 0) chỉ đơn giản lấy token cao nhất.`,
      ),
      state: [distributionPanel(`greedy-${step + 1}`, reference, 1, 1)],
    });
    const done = chosen.token === '<|end|>';
    if (!done) written.push(chosen.token);
    t.hop('sampler', 'text', {
      duration: 4,
      status: done ? 'success' : 'delivered',
      title: done ? L('End of text', 'Kết thúc văn bản') : L(`Append ${JSON.stringify(chosen.token)}`, `Nối thêm ${JSON.stringify(chosen.token)}`),
      detail: done
        ? L('The model predicts its end-of-text token, so generation stops.', 'Mô hình dự đoán token kết thúc văn bản, nên quá trình sinh dừng lại.')
        : L(
            'The chosen token is appended to the context and the whole loop runs again: one forward pass per generated token.',
            'Token được chọn được nối vào ngữ cảnh và cả vòng lặp chạy lại: mỗi token sinh ra cần một lần lan truyền xuôi.',
          ),
      state: [tokensPanel(FACTUAL, written)],
    });
  });

  const output = written.join('');
  return t.build(
    {
      ok: true,
      code: 'greedy-complete',
      summary: L(`Three forward passes produced “${output.trim()}” and the end-of-text token. The model never looked anything up; it continued the text with the most likely tokens.`, `Ba lần lan truyền xuôi tạo ra “${output.trim()}” và token kết thúc. Mô hình không tra cứu gì cả; nó chỉ viết tiếp văn bản bằng những token có xác suất cao nhất.`),
    },
    { output: output.trim(), steps: CONTINUATIONS.length },
  );
}

// --- Scenario 2: temperature reshapes the distribution -------------------------------

const TEMPERATURES = [0.2, 1, 1.8];

export function temperatureSweep(): Trace {
  const t = traceBuilder({ id: 'ai-next-token-temperature', title: L('Temperature', 'Temperature'), nodes: NODES, links: LINKS, lanes: LANES });
  t.phase(L('Logits', 'Logit'));
  t.hop('text', 'tokenizer', { duration: 4, title: L('Prompt text', 'Văn bản prompt'), detail: L(`“${CREATIVE.prompt}”`, `“${CREATIVE.prompt}”`) });
  t.hop('tokenizer', 'model', { duration: 6, title: L('Token ids', 'Id của token'), detail: L(`${CREATIVE.tokens.length} tokens.`, `${CREATIVE.tokens.length} token.`), packet: idsPacket(CREATIVE) });
  t.hop('model', 'sampler', {
    duration: 40,
    title: L('Same logits, three temperatures', 'Cùng logit, ba mức temperature'),
    detail: L('The model’s output does not change; only the sampler’s temperature does.', 'Đầu ra của mô hình không đổi; chỉ temperature của bộ lấy mẫu thay đổi.'),
  });
  const tails: string[] = [];
  TEMPERATURES.forEach((temperature) => {
    const rows = distribution(CREATIVE, temperature, 1);
    const top = rows[0];
    const tail = rows.filter((row) => row.junk).reduce((sum, row) => sum + row.p, 0);
    tails.push(`T=${temperature.toFixed(1)}: ${percent(tail)}`);
    t.phase(L(`T = ${temperature.toFixed(1)}`, `T = ${temperature.toFixed(1)}`));
    t.local('sampler', {
      duration: 10,
      status: temperature > 1.5 ? 'error' : 'info',
      title: L(`softmax(logit / ${temperature.toFixed(1)})`, `softmax(logit / ${temperature.toFixed(1)})`),
      detail: L(
        `${temperature < 1 ? 'Dividing by a small T stretches the gaps between logits, so the top token dominates.' : temperature > 1 ? 'Dividing by a large T shrinks the gaps, so unlikely tokens gain probability.' : 'T = 1 uses the model’s own probabilities.'} Top token ${JSON.stringify(top?.token)}: ${percent(top?.p ?? 0)}. Junk tokens together: ${percent(tail)}.`,
        `${temperature < 1 ? 'Chia cho một T nhỏ làm giãn khoảng cách giữa các logit, nên token đứng đầu áp đảo.' : temperature > 1 ? 'Chia cho một T lớn làm co khoảng cách lại, nên các token ít khả năng được tăng xác suất.' : 'T = 1 dùng đúng xác suất của chính mô hình.'} Token đứng đầu ${JSON.stringify(top?.token)}: ${percent(top?.p ?? 0)}. Tổng các token rác: ${percent(tail)}.`,
      ),
      state: [distributionPanel(`temperature-${temperature}`, rows, temperature, 1)],
    });
  });
  return t.build(
    {
      ok: true,
      code: 'temperature-sweep',
      summary: L(
        `Same logits, different temperatures. The probability left for junk tokens: ${tails.join(', ')}. Low temperature is predictable, high temperature is varied and eventually incoherent.`,
        `Cùng logit, khác temperature. Xác suất còn lại cho các token rác: ${tails.join(', ')}. Temperature thấp thì dễ đoán, temperature cao thì đa dạng và tới một mức sẽ trở nên vô nghĩa.`,
      ),
    },
    { temperatures: TEMPERATURES.length },
  );
}

// --- Scenario 3: nucleus sampling -------------------------------------------------------

const NUCLEUS_T = 1;
const NUCLEUS_P = 0.9;

export function nucleusSampling(): Trace {
  const t = traceBuilder({ id: 'ai-next-token-nucleus', title: L('Top-p (nucleus) sampling', 'Lấy mẫu top-p (nucleus)'), nodes: NODES, links: LINKS, lanes: LANES });
  const rows = distribution(CREATIVE, NUCLEUS_T, NUCLEUS_P);
  const kept = rows.filter((row) => row.inNucleus);
  const keptMass = kept.reduce((sum, row) => sum + row.p, 0);
  t.phase(L('Build the nucleus', 'Dựng nucleus'));
  t.hop('model', 'sampler', {
    duration: 40,
    title: L('Logits for the next token', 'Logit cho token kế tiếp'),
    detail: L(`Prompt: “${CREATIVE.prompt}”. Temperature ${NUCLEUS_T.toFixed(1)}.`, `Prompt: “${CREATIVE.prompt}”. Temperature ${NUCLEUS_T.toFixed(1)}.`),
  });
  t.local('sampler', {
    duration: 6,
    title: L(`Keep the top ${percent(NUCLEUS_P, 0)}`, `Giữ phần ${percent(NUCLEUS_P, 0)} đứng đầu`),
    detail: L(
      `Sorted by probability, the first ${kept.length} tokens reach ${percent(keptMass)}, the first total at or above ${NUCLEUS_P}. They form the nucleus; the other ${rows.length - kept.length}, including every junk token, are cut and the nucleus is renormalised to 100%.`,
      `Sắp theo xác suất, ${kept.length} token đầu tiên đạt ${percent(keptMass)}, tổng đầu tiên chạm hoặc vượt ${NUCLEUS_P}. Chúng tạo thành nucleus; ${rows.length - kept.length} token còn lại, gồm mọi token rác, bị cắt bỏ và nucleus được chuẩn hoá lại thành 100%.`,
    ),
    state: [distributionPanel('nucleus', rows, NUCLEUS_T, NUCLEUS_P)],
  });
  const draws = sampleRuns(CREATIVE, NUCLEUS_T, NUCLEUS_P, 3);
  draws.forEach((draw) => {
    t.phase(L(`Run ${draw.run}`, `Lần chạy ${draw.run}`));
    t.hop('sampler', 'text', {
      duration: 4,
      title: L(`u = ${draw.u.toFixed(3)} → ${JSON.stringify(draw.token)}`, `u = ${draw.u.toFixed(3)} → ${JSON.stringify(draw.token)}`),
      detail: L(
        `The seeded generator draws u = ${draw.u.toFixed(3)}. Walking down the renormalised probabilities, the running total first exceeds u at ${JSON.stringify(draw.token)}: “Our new coffee tastes${draw.token}…”.`,
        `Bộ sinh số có seed rút ra u = ${draw.u.toFixed(3)}. Đi dọc các xác suất đã chuẩn hoá lại, tổng cộng dồn lần đầu vượt u tại ${JSON.stringify(draw.token)}: “Our new coffee tastes${draw.token}…”.`,
      ),
    });
  });
  return t.build(
    {
      ok: true,
      code: 'nucleus',
      summary: L(
        `Three runs gave ${draws.map((draw) => JSON.stringify(draw.token.trim())).join(', ')}. Top-p kept ${kept.length} of ${rows.length} tokens, so the output varies but can never be one of the junk tokens in the tail.`,
        `Ba lần chạy cho ra ${draws.map((draw) => JSON.stringify(draw.token.trim())).join(', ')}. Top-p giữ ${kept.length}/${rows.length} token, nên đầu ra thay đổi nhưng không bao giờ là một trong các token rác ở phần đuôi.`,
      ),
    },
    { nucleus: kept.length },
  );
}
