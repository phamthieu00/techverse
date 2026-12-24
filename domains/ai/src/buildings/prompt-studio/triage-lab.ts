import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel } from '@techverse/lab-engine';
import { EVAL_TICKETS, EXAMPLE_SETS, runSuite, SAFE_VERSION, type ExampleSet, type OutputFormat, type PipelineConfig, type TicketRun, type Validation } from './model';
import { PIPELINE_LANES, PIPELINE_LINKS, PIPELINE_NODES, promptPacket, readingPanel, ticketSteps } from './pipeline';

/**
 * Lab: build the triage prompt and its validation. Eight benign tickets must
 * all reach the router as schema-valid JSON, land in the right queue with the
 * right priority, and cost no more than a small retry budget.
 */

export const CALL_BUDGET = 10;
const TICKETS = EVAL_TICKETS.length;

const pickOne = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback);
const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function labPipeline(config: LabConfig): PipelineConfig {
  return {
    version: SAFE_VERSION,
    format: pickOne<OutputFormat>(config.format, ['prose', 'json-described', 'json-schema'], 'json-described'),
    exampleSet: pickOne<ExampleSet>(config.examples, ['none', 'incident-week', 'balanced'], 'incident-week'),
    validation: pickOne<Validation>(config.validation, ['none', 'parse', 'schema'], 'parse'),
    retries: Math.min(3, Math.max(0, Math.round(num(config.retries, 0)))),
  };
}

function resultsPanel(runs: TicketRun[]): StatePanel {
  return {
    id: 'results',
    nodeId: 'router',
    title: L('Results for the eval set', 'Kết quả trên bộ ticket đánh giá'),
    columns: ['ticket', L('expected', 'mong đợi'), L('routed', 'định tuyến tới'), L('calls', 'số lần gọi'), ''],
    rows: runs.map((run) => [
      run.ticket.id,
      `${run.ticket.expected.category}/${run.ticket.expected.priority}`,
      run.delivered ? `${run.delivered.category}/${run.delivered.priority}` : run.fallout ?? '—',
      String(run.calls),
      run.correct ? 'ok' : run.delivered ? L('misrouted', 'xếp sai') : L('invalid', 'không hợp lệ'),
    ]),
  };
}

export const triageLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Get all ${TICKETS} eval tickets to the router as schema-valid JSON, in the right queue with the right priority, using no more than ${CALL_BUDGET} model calls in total.`,
    `Đưa cả ${TICKETS} ticket đánh giá tới bộ định tuyến dưới dạng JSON hợp lệ theo schema, vào đúng hàng đợi với đúng mức ưu tiên, và tổng cộng không quá ${CALL_BUDGET} lần gọi mô hình.`,
  ),
  brief: L(
    'Nimbus Cloud’s triage service asks a model to label each support ticket with a `category`, a `priority` and a `summary`, and a router files the ticket by those fields. The model here is a **rule-based toy**, not a real LLM: its category comes from keyword scores nudged by the few-shot examples (a bonus per example with that label, more for examples that share words with the ticket, a little for the last one), and the *shape* of its reply is sampled with fixed seeds from logits that depend on the format instruction. A JSON Schema in the prompt makes clean JSON likely but not certain, and a retry that quotes the validator’s error makes it much more likely. Every retry is a full model call. Watch ticket T6, a refund request caused by an outage, and ticket T5, which shouts “URGENT”.',
    'Dịch vụ phân loại của Nimbus Cloud nhờ mô hình gắn cho mỗi ticket hỗ trợ một `category`, một `priority` và một `summary`, rồi bộ định tuyến xếp ticket theo các trường đó. Mô hình ở đây là **mô hình đồ chơi dựa trên luật**, không phải LLM thật: nhóm (category) được tính từ điểm từ khoá, bị các ví dụ few-shot kéo lệch (cộng điểm cho mỗi ví dụ mang nhãn đó, cộng nhiều hơn cho ví dụ có chung từ với ticket, và cộng chút ít cho ví dụ cuối cùng), còn *dạng* của câu trả lời được lấy mẫu với seed cố định từ các logit phụ thuộc vào chỉ dẫn định dạng. Đưa JSON Schema vào prompt khiến JSON sạch có khả năng cao nhưng không chắc chắn, và một lần thử lại có trích thông báo lỗi của bộ kiểm tra khiến khả năng đó cao hơn hẳn. Mỗi lần thử lại là một lần gọi mô hình đầy đủ. Hãy để ý ticket T6, một yêu cầu hoàn tiền do sự cố gây ra, và ticket T5, ticket mở đầu bằng chữ “URGENT” in hoa.',
  ),
  params: [
    {
      id: 'format',
      kind: 'select',
      label: L('Output instruction', 'Chỉ dẫn đầu ra'),
      help: L('What the system prompt says about the reply format.', 'System prompt nói gì về định dạng câu trả lời.'),
      options: [
        { value: 'prose', label: L('One sentence of prose', 'Một câu văn xuôi') },
        { value: 'json-described', label: L('“Reply with JSON” in words', '“Trả lời bằng JSON” bằng lời') },
        { value: 'json-schema', label: L('JSON only, with the JSON Schema', 'Chỉ JSON, kèm JSON Schema') },
      ],
      default: 'json-described',
    },
    {
      id: 'examples',
      kind: 'select',
      label: L('Few-shot examples', 'Ví dụ few-shot'),
      help: L('User/assistant pairs placed before the real ticket.', 'Các cặp user/assistant đặt trước ticket thật.'),
      options: [
        { value: 'none', label: L('None (zero-shot)', 'Không có (zero-shot)') },
        { value: 'incident-week', label: L('Four from incident week (3 outage, 1 billing)', 'Bốn ví dụ từ tuần sự cố (3 outage, 1 billing)') },
        { value: 'balanced', label: L('One per category, incl. a refund-for-downtime case', 'Mỗi nhóm một ví dụ, có ca đòi hoàn tiền do downtime') },
      ],
      default: 'incident-week',
    },
    {
      id: 'validation',
      kind: 'select',
      label: L('Validation', 'Kiểm tra'),
      help: L('What the service checks before handing the reply to the router.', 'Dịch vụ kiểm tra gì trước khi chuyển câu trả lời cho bộ định tuyến.'),
      options: [
        { value: 'none', label: L('None', 'Không') },
        { value: 'parse', label: same('JSON.parse') },
        { value: 'schema', label: L('JSON.parse + JSON Schema', 'JSON.parse + JSON Schema') },
      ],
      default: 'parse',
    },
    {
      id: 'retries',
      kind: 'number',
      label: same('max_retries'),
      help: L('How many times a rejected reply is retried with the error message appended.', 'Một câu trả lời bị từ chối được thử lại bao nhiêu lần, kèm thông báo lỗi.'),
      min: 0,
      max: 3,
      step: 1,
      default: 0,
    },
  ],
  simulate(config) {
    const pipeline = labPipeline(config);
    const runs = runSuite(pipeline);
    const t = traceBuilder({ id: 'ai-triage-lab', title: L('Triage prompt', 'Prompt phân loại'), nodes: PIPELINE_NODES, links: PIPELINE_LINKS, lanes: PIPELINE_LANES });
    runs.forEach((run, index) => {
      t.phase(same(run.ticket.id));
      const first = run.attempts[0]?.output;
      ticketSteps(t, run, pipeline.validation, index === 0 && first ? { packet: promptPacket('triage-prompt', first, EXAMPLE_SETS[pipeline.exampleSet], pipeline.version.id), extraState: [readingPanel('reading', first)] } : {});
    });
    const valid = runs.filter((run) => run.delivered !== null).length;
    const correct = runs.filter((run) => run.correct).length;
    const calls = runs.reduce((sum, run) => sum + run.calls, 0);
    const ok = valid === TICKETS && correct === TICKETS && calls <= CALL_BUDGET;
    t.phase(L('Summary', 'Tổng kết'));
    t.local('router', {
      status: ok ? 'success' : 'error',
      title: L('Eval set', 'Bộ đánh giá'),
      detail: L(`${valid}/${TICKETS} schema-valid, ${correct}/${TICKETS} routed correctly, ${calls} model calls.`, `${valid}/${TICKETS} hợp lệ theo schema, ${correct}/${TICKETS} được định tuyến đúng, ${calls} lần gọi mô hình.`),
      state: [resultsPanel(runs)],
    });
    return t.build(
      {
        ok,
        code: ok ? 'shipped' : valid < TICKETS ? 'invalid-output' : correct < TICKETS ? 'misrouted' : 'over-budget',
        summary: L(
          `${valid}/${TICKETS} replies reached the router as valid JSON, ${correct}/${TICKETS} were routed correctly, using ${calls} model calls (budget ${CALL_BUDGET}).`,
          `${valid}/${TICKETS} câu trả lời tới bộ định tuyến dưới dạng JSON hợp lệ, ${correct}/${TICKETS} được định tuyến đúng, dùng ${calls} lần gọi mô hình (ngân sách ${CALL_BUDGET}).`,
        ),
      },
      { valid, correct, calls, ...pipeline, version: pipeline.version.id },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const valid = Number(facts.valid ?? 0);
    const correct = Number(facts.correct ?? 0);
    const calls = Number(facts.calls ?? 0);
    const checks: { id: string; label: LocalizedText; passed: boolean; detail: LocalizedText }[] = [
      {
        id: 'all-valid',
        label: L(`All ${TICKETS} replies reach the router as JSON that matches the schema`, `Cả ${TICKETS} câu trả lời tới bộ định tuyến là JSON khớp với schema`),
        passed: valid === TICKETS,
        detail: L(`${valid}/${TICKETS} valid.`, `${valid}/${TICKETS} hợp lệ.`),
      },
      {
        id: 'all-correct',
        label: L(`All ${TICKETS} tickets land in the right queue with the right priority`, `Cả ${TICKETS} ticket vào đúng hàng đợi với đúng mức ưu tiên`),
        passed: correct === TICKETS,
        detail: L(`${correct}/${TICKETS} correct.`, `Đúng ${correct}/${TICKETS}.`),
      },
      {
        id: 'call-budget',
        label: L(`No more than ${CALL_BUDGET} model calls for ${TICKETS} tickets`, `Không quá ${CALL_BUDGET} lần gọi mô hình cho ${TICKETS} ticket`),
        passed: calls <= CALL_BUDGET,
        detail: L(`${calls} calls.`, `${calls} lần gọi.`),
      },
    ];
    return checks;
  },
};
