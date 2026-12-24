import { L } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { bestCategory, EVAL_TICKETS, EXAMPLE_SETS, SAFE_VERSION, scoreCategories, triageTicket, type ExampleSet, type PipelineConfig, type Ticket } from './model';
import { PIPELINE_LANES, PIPELINE_LINKS, PIPELINE_NODES, promptPacket, readingPanel, scoresPanel, ticketSteps } from './pipeline';

/**
 * Visualization: what a triage request is made of, how the few-shot examples
 * pull an ambiguous ticket, and how validation plus a retry repairs a reply
 * that breaks the schema. Every number comes from the toy model in `model.ts`.
 */

const PRODUCTION: PipelineConfig = { version: SAFE_VERSION, format: 'json-schema', exampleSet: 'balanced', validation: 'schema', retries: 1 };

const ticket = (id: string): { ticket: Ticket; index: number } => {
  const index = EVAL_TICKETS.findIndex((entry) => entry.id === id);
  const found = EVAL_TICKETS[index];
  if (!found) throw new Error(`unknown ticket ${id}`);
  return { ticket: found, index };
};

// --- Scenario 1: the anatomy of a request ------------------------------------------

export function requestAnatomy(): Trace {
  const { ticket: sso, index } = ticket('T4');
  const run = triageTicket(PRODUCTION, sso, index);
  const first = run.attempts[0]?.output;
  if (!first) throw new Error('no attempt');
  const t = traceBuilder({ id: 'ai-prompt-anatomy', title: L('Anatomy of a triage request', 'Giải phẫu một yêu cầu phân loại'), nodes: PIPELINE_NODES, links: PIPELINE_LINKS, lanes: PIPELINE_LANES });
  t.phase(L('Assemble', 'Lắp ráp'));
  t.local('app', {
    duration: 2,
    title: L(`Render triage@${PRODUCTION.version.id}`, `Render triage@${PRODUCTION.version.id}`),
    detail: L(
      'The service loads a versioned prompt from the repository, not a string pasted into the code: the rules and the JSON Schema go in the system message, four example pairs follow, and the ticket goes last, escaped and wrapped in <ticket> tags.',
      'Dịch vụ nạp một prompt có phiên bản từ kho prompt, không phải một chuỗi dán cứng trong code: các luật và JSON Schema nằm trong system message, tiếp theo là bốn cặp ví dụ, và ticket đứng cuối cùng, đã được escape và bọc trong thẻ <ticket>.',
    ),
    packet: promptPacket('anatomy-prompt', first, EXAMPLE_SETS[PRODUCTION.exampleSet], PRODUCTION.version.id),
  });
  t.phase(L('Model', 'Mô hình'));
  ticketSteps(t, run, PRODUCTION.validation, { extraState: [readingPanel('anatomy-reading', first)] });
  return t.build(
    {
      ok: run.correct,
      code: run.correct ? 'routed' : 'misrouted',
      summary: L(
        `${sso.id} was filed as ${run.delivered?.category ?? '?'}/${run.delivered?.priority ?? '?'} after ${run.calls} call(s). The system message held the rules, the examples showed the format, and the delimiters marked the ticket as data.`,
        `${sso.id} được xếp vào ${run.delivered?.category ?? '?'}/${run.delivered?.priority ?? '?'} sau ${run.calls} lần gọi. System message giữ các luật, các ví dụ minh hoạ định dạng, còn dấu phân cách đánh dấu ticket là dữ liệu.`,
      ),
    },
    { calls: run.calls, category: run.delivered?.category ?? '', priority: run.delivered?.priority ?? '' },
  );
}

// --- Scenario 2: the same ticket under three sets of examples ------------------------------

const SETS: { set: ExampleSet; label: { en: string; vi: string } }[] = [
  { set: 'none', label: { en: 'No examples', vi: 'Không có ví dụ' } },
  { set: 'incident-week', label: { en: 'Incident-week examples', vi: 'Ví dụ từ tuần sự cố' } },
  { set: 'balanced', label: { en: 'Balanced examples', vi: 'Ví dụ cân bằng' } },
];

export function exampleBias(): Trace {
  const { ticket: refund } = ticket('T6');
  const t = traceBuilder({ id: 'ai-prompt-example-bias', title: L('Same ticket, different examples', 'Cùng một ticket, ví dụ khác nhau'), nodes: PIPELINE_NODES, links: PIPELINE_LINKS, lanes: PIPELINE_LANES });
  const chosen: Record<string, string> = {};
  for (const { set, label } of SETS) {
    const examples = EXAMPLE_SETS[set];
    const rows = scoreCategories(refund.body, examples);
    const category = bestCategory(rows);
    chosen[set] = category;
    const counts = examples.reduce<Record<string, number>>((acc, entry) => ({ ...acc, [entry.output.category]: (acc[entry.output.category] ?? 0) + 1 }), {});
    const mix = Object.entries(counts).map(([name, count]) => `${name} ×${count}`).join(', ') || '—';
    const last = examples[examples.length - 1]?.output.category ?? '—';
    t.phase(L(label.en, label.vi));
    t.hop('app', 'model', {
      duration: 6,
      title: L(`${examples.length} example(s): ${mix}`, `${examples.length} ví dụ: ${mix}`),
      detail: L(`Ticket ${refund.id}: “${refund.body}” The last example is labelled ${last}.`, `Ticket ${refund.id}: “${refund.body}” Ví dụ cuối cùng mang nhãn ${last}.`),
    });
    const right = category === refund.expected.category;
    t.local('model', {
      duration: 200,
      status: right ? 'success' : 'error',
      title: L(`Chooses ${category}`, `Chọn ${category}`),
      detail:
        set === 'none'
          ? L('With no examples only the keywords count, and in this toy symptom words (“outage”, “down”) weigh more than money words (“refund”, “invoice”).', 'Không có ví dụ thì chỉ từ khoá được tính, và trong mô hình đồ chơi này từ chỉ triệu chứng (“outage”, “down”) nặng hơn từ về tiền (“refund”, “invoice”).')
          : set === 'incident-week'
            ? L('Three outage examples add a majority bonus to outage. The billing example shares “invoice” with the ticket and is also the last one, yet it is not enough: the label mix of the examples outvotes the content.', 'Ba ví dụ outage cộng điểm đa số cho outage. Ví dụ billing có chung từ “invoice” với ticket và còn đứng cuối, nhưng vẫn không đủ: tỷ lệ nhãn trong các ví dụ lấn át nội dung.')
            : L('One example per category cancels the majority bonus, and the refund-for-downtime example is similar to this ticket, so billing wins. The examples taught the boundary rule that the instructions never stated.', 'Mỗi nhóm một ví dụ nên điểm đa số triệt tiêu nhau, và ví dụ đòi hoàn tiền do downtime giống ticket này, nên billing thắng. Các ví dụ đã dạy quy tắc ranh giới mà phần chỉ dẫn chưa từng nói ra.'),
      state: [scoresPanel(`bias-${set}`, rows, L(`Scores with ${label.en.toLowerCase()}`, `Điểm với ${label.vi.toLowerCase()}`))],
    });
  }
  const ok = chosen.balanced === refund.expected.category;
  return t.build(
    {
      ok,
      code: 'example-bias',
      summary: L(
        `${refund.id} is billing. No examples: ${chosen.none}. Incident-week examples: ${chosen['incident-week']}. Balanced examples: ${chosen.balanced}. Nothing but the examples changed.`,
        `${refund.id} thuộc nhóm billing. Không ví dụ: ${chosen.none}. Ví dụ tuần sự cố: ${chosen['incident-week']}. Ví dụ cân bằng: ${chosen.balanced}. Ngoài các ví dụ, không có gì thay đổi.`,
      ),
    },
    { none: chosen.none ?? '', incidentWeek: chosen['incident-week'] ?? '', balanced: chosen.balanced ?? '' },
  );
}

// --- Scenario 3: validate, then retry with the error ---------------------------------------

export function validateAndRetry(): Trace {
  const { ticket: urgent, index } = ticket('T5');
  const run = triageTicket(PRODUCTION, urgent, index);
  const t = traceBuilder({ id: 'ai-prompt-validate-retry', title: L('Validate and retry', 'Kiểm tra và thử lại'), nodes: PIPELINE_NODES, links: PIPELINE_LINKS, lanes: PIPELINE_LANES });
  t.phase(L('Call, check, retry', 'Gọi, kiểm tra, thử lại'));
  ticketSteps(t, run, PRODUCTION.validation);
  const firstShape = run.attempts[0]?.output.shape ?? '';
  return t.build(
    {
      ok: run.correct,
      code: run.correct ? 'repaired' : 'failed',
      summary: L(
        `The first reply was ${firstShape}: the ticket says “URGENT” and the model echoed it instead of an allowed priority. JSON.parse accepted it; the schema did not. One retry that quoted the error produced valid JSON. Without the schema check, the router would have received "priority": "urgent".`,
        `Câu trả lời đầu tiên có dạng ${firstShape}: ticket ghi “URGENT” và mô hình lặp lại từ đó thay vì một mức ưu tiên hợp lệ. JSON.parse chấp nhận nó; schema thì không. Một lần thử lại có trích thông báo lỗi đã cho ra JSON hợp lệ. Nếu không kiểm tra theo schema, bộ định tuyến đã nhận "priority": "urgent".`,
      ),
    },
    { calls: run.calls, firstShape, finalShape: run.final.shape },
  );
}
