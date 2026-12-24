import { L, type LocalizedText } from '@techverse/i18n';
import type { Packet, StatePanel, TraceBuilder, TraceLink, TraceNode } from '@techverse/lab-engine';
import { percent, retryMessage, TOY_MODEL, type Example, type LineKind, type ModelOutput, type ScoreRow, type TicketRun, type Validation } from './model';

/**
 * Trace pieces shared by the visualization, the lab and the challenge: the
 * triage service renders a prompt, the toy model replies, a validator checks
 * the reply and the router files the ticket.
 */

export const PIPELINE_NODES: TraceNode[] = [
  { id: 'app', kind: 'service', label: L('Triage service', 'Dịch vụ phân loại'), caption: 'triage-svc', position: { x: 0, y: 140 } },
  { id: 'model', kind: 'model', label: L('Toy model (rule-based)', 'Mô hình đồ chơi (dựa trên luật)'), caption: TOY_MODEL, position: { x: 260, y: 140 } },
  { id: 'validator', kind: 'stage', label: L('Validator', 'Bộ kiểm tra'), caption: 'JSON.parse · schema', position: { x: 520, y: 140 } },
  { id: 'router', kind: 'service', label: L('Ticket router', 'Bộ định tuyến ticket'), caption: L('queues', 'các hàng đợi'), position: { x: 780, y: 140 } },
];

export const PIPELINE_LINKS: TraceLink[] = [
  { id: 'app-model', a: 'app', b: 'model', label: 'messages', logical: true },
  { id: 'model-validator', a: 'model', b: 'validator', label: L('reply', 'câu trả lời'), logical: true },
  { id: 'validator-router', a: 'validator', b: 'router', label: L('triage', 'phân loại'), logical: true },
];

export const PIPELINE_LANES = ['app', 'model', 'validator', 'router'];

const lines = (text: string) => text.split('\n').map((line) => [line]);

export function promptPacket(id: string, output: ModelOutput, examples: Example[], versionId: string): Packet {
  return {
    id,
    summary: `triage@${versionId}: system + ${examples.length} example pair(s) + user`,
    tone: 'data',
    layers: [
      {
        name: 'system',
        summary: `${output.system.length} rules`,
        fields: output.system.map((line, index) => ({
          name: `rule ${index + 1}`,
          value: line,
          ...(index === 0 ? { note: L('Operator instructions go here: the system message outranks anything in the user turn.', 'Chỉ dẫn của bên vận hành nằm ở đây: system message có thẩm quyền cao hơn mọi thứ trong lượt của người dùng.') } : {}),
        })),
      },
      {
        name: 'few-shot',
        summary: examples.length === 0 ? 'none' : `${examples.length} user/assistant pairs`,
        fields:
          examples.length === 0
            ? [{ name: 'examples', value: '(none)' }]
            : examples.flatMap((entry, index) => [
                { name: `[${index + 1}] user`, value: entry.input },
                { name: `[${index + 1}] assistant`, value: JSON.stringify(entry.output) },
              ]),
      },
      {
        name: 'user',
        summary: `${output.user.split('\n').length} lines`,
        fields: output.user.split('\n').map((line, index) => ({ name: `line ${index + 1}`, value: line })),
      },
    ],
  };
}

export function scoresPanel(id: string, rows: ScoreRow[], title?: LocalizedText): StatePanel {
  return {
    id,
    nodeId: 'model',
    title: title ?? L('Category scores (toy rules)', 'Điểm cho từng nhóm (luật đồ chơi)'),
    columns: [L('category', 'nhóm'), L('keywords', 'từ khoá'), L('examples', 'ví dụ'), L('similar', 'tương tự'), L('last', 'ví dụ cuối'), L('score', 'điểm'), 'p'],
    rows: rows.map((row) => [row.category, row.keywords.join(', ') || '—', row.majority.toFixed(2), row.similar.toFixed(2), row.recency.toFixed(2), row.score.toFixed(2), percent(row.p)]),
  };
}

const LINE_KIND: Record<LineKind, LocalizedText> = {
  instruction: L('instruction', 'chỉ dẫn'),
  delimiter: L('delimiter', 'dấu phân cách'),
  data: L('data', 'dữ liệu'),
};

export function readingPanel(id: string, output: ModelOutput): StatePanel {
  return {
    id,
    nodeId: 'model',
    title: L('How the model reads the user message', 'Mô hình đọc user message như thế nào'),
    columns: [L('read as', 'đọc thành'), L('line', 'dòng')],
    rows: output.lines.map((line) => [LINE_KIND[line.kind], line.text]),
  };
}

export function shapesPanel(id: string, output: ModelOutput): StatePanel {
  let cumulative = 0;
  return {
    id,
    nodeId: 'model',
    title: L(`Reply shape, sampled with u = ${output.u.toFixed(3)}`, `Dạng câu trả lời, lấy mẫu với u = ${output.u.toFixed(3)}`),
    columns: [L('shape', 'dạng'), 'logit', 'p', L('cumulative', 'tích luỹ'), ''],
    rows: output.shapes.map((row) => {
      cumulative += row.p;
      return [row.token, row.logit.toFixed(1), percent(row.p), percent(cumulative), row.token === output.shape ? L('← chosen', '← được chọn') : ''];
    }),
  };
}

export function rawPanel(id: string, raw: string, nodeId = 'validator'): StatePanel {
  return { id, nodeId, title: L('Raw reply', 'Câu trả lời thô'), rows: lines(raw) };
}

const VALIDATION_TEXT: Record<Validation, LocalizedText> = {
  none: L('No validation: the raw text goes straight to the router.', 'Không kiểm tra: văn bản thô đi thẳng tới bộ định tuyến.'),
  parse: L('JSON.parse only: anything that parses is accepted.', 'Chỉ JSON.parse: cái gì parse được là được chấp nhận.'),
  schema: L('JSON.parse, then the JSON Schema: types, enums, required fields, no extra fields.', 'JSON.parse, rồi tới JSON Schema: kiểu dữ liệu, enum, trường bắt buộc, không thừa trường.'),
};

export function validationText(validation: Validation): LocalizedText {
  return VALIDATION_TEXT[validation];
}

/** Emits the steps of one ticket's trip through the pipeline. */
export function ticketSteps(t: TraceBuilder, run: TicketRun, validation: Validation, options: { packet?: Packet; extraState?: StatePanel[] } = {}) {
  const first = run.attempts[0]?.output;
  if (!first) return;
  t.hop('app', 'model', {
    duration: 6,
    title: L(`Prompt for ${run.ticket.id}`, `Prompt cho ${run.ticket.id}`),
    detail: L(`“${run.ticket.body.split('\n')[0] ?? ''}”`, `“${run.ticket.body.split('\n')[0] ?? ''}”`),
    state: [scoresPanel(`${run.ticket.id}-scores`, first.rows), ...(options.extraState ?? [])],
    ...(options.packet ? { packet: options.packet } : {}),
  });
  run.attempts.forEach((attempt, index) => {
    const more = index < run.attempts.length - 1;
    t.hop('model', 'validator', {
      duration: 300,
      title: L(`Reply, attempt ${attempt.n + 1}: ${attempt.output.shape}`, `Câu trả lời, lần ${attempt.n + 1}: ${attempt.output.shape}`),
      detail: L(
        `The model judged the ticket ${first.judged.category}/${first.judged.priority}${attempt.output.directive ? ` but obeyed “${attempt.output.directive.line}”` : ''}, and the sampled reply shape is ${attempt.output.shape}.`,
        `Mô hình đánh giá ticket là ${first.judged.category}/${first.judged.priority}${attempt.output.directive ? ` nhưng lại làm theo “${attempt.output.directive.line}”` : ''}, và dạng câu trả lời được lấy mẫu là ${attempt.output.shape}.`,
      ),
      state: [rawPanel(`${run.ticket.id}-raw-${attempt.n}`, attempt.output.raw), shapesPanel(`${run.ticket.id}-shape-${attempt.n}`, attempt.output)],
    });
    if (validation === 'none') {
      t.local('validator', { title: L('Not checked', 'Không kiểm tra'), detail: validationText('none') });
    } else if (attempt.error) {
      t.local('validator', {
        status: 'error',
        title: L('Rejected', 'Bị từ chối'),
        detail: L(`${attempt.error}`, `${attempt.error}`),
      });
      if (more) {
        t.hop('validator', 'model', {
          duration: 4,
          title: L('Retry with the error', 'Thử lại kèm thông báo lỗi'),
          detail: L(`The service calls the model again and appends: “${retryMessage(attempt.error)}”`, `Dịch vụ gọi lại mô hình và nối thêm: “${retryMessage(attempt.error)}”`),
        });
      }
    } else {
      t.local('validator', { status: 'success', title: L('Accepted', 'Được chấp nhận'), detail: validationText(validation) });
    }
  });
  if (run.fallout === 'dead-letter') {
    t.local('validator', {
      status: 'error',
      title: L('Dead-letter queue', 'Hàng đợi dead-letter'),
      detail: L(`No retries left. The ticket waits for a human: ${run.falloutReason ?? ''}`, `Hết lượt thử lại. Ticket chờ người xử lý: ${run.falloutReason ?? ''}`),
    });
    return;
  }
  t.hop('validator', 'router', { duration: 4, title: L('Hand over', 'Chuyển tiếp'), detail: L('The reply goes to the router.', 'Câu trả lời được chuyển tới bộ định tuyến.') });
  if (run.fallout === 'router-error') {
    t.local('router', {
      status: 'error',
      title: L('Router rejects the reply', 'Bộ định tuyến từ chối câu trả lời'),
      detail: L(`The router could not use it and sent the ticket to manual triage: ${run.falloutReason ?? ''}`, `Bộ định tuyến không dùng được và chuyển ticket sang phân loại thủ công: ${run.falloutReason ?? ''}`),
    });
    return;
  }
  const delivered = run.delivered;
  if (!delivered) return;
  t.local('router', {
    status: run.correct ? 'success' : 'error',
    title: L(`${delivered.category} queue, ${delivered.priority}`, `Hàng đợi ${delivered.category}, ${delivered.priority}`),
    detail: run.correct
      ? L('Filed where it belongs.', 'Được xếp đúng chỗ.')
      : L(`Misrouted: the ticket should be ${run.ticket.expected.category}/${run.ticket.expected.priority}.`, `Xếp sai: ticket này phải là ${run.ticket.expected.category}/${run.ticket.expected.priority}.`),
  });
}
