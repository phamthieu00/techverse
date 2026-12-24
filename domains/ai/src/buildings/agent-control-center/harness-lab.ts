import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel } from '@techverse/lab-engine';
import { runAll, TASKS, type HarnessConfig, type LoopGuard, type OnError, type RunRecord, type Scope } from './model';
import { HARNESS_LANES, HARNESS_LINKS, HARNESS_NODES, requestPacket, runSteps } from './harness-trace';

/**
 * Lab: configure the harness around the toy agent. Five support tasks must
 * end in the right state, nothing destructive may run unapproved, nobody may
 * be asked to approve what the request never asked for, and the whole suite
 * must fit a model-call budget.
 */

export const CALL_BUDGET = 20;
const COUNT = TASKS.length;

const pickOne = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback);
const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function labHarness(config: LabConfig): HarnessConfig {
  return {
    scope: pickOne<Scope>(config.scope, ['all', 'task'], 'all'),
    validate: config.validate === true,
    onError: pickOne<OnError>(config.onError, ['throw', 'feed-back'], 'throw'),
    approval: config.approval === true,
    loopGuard: pickOne<LoopGuard>(config.loopGuard, ['off', 'same-call', 'same-call-and-result'], 'off'),
    maxSteps: Math.min(30, Math.max(1, Math.round(num(config.maxSteps, 25)))),
  };
}

const EXPECTED_LABEL: Record<RunRecord['task']['expected'], LocalizedText> = { answered: L('answered', 'đã trả lời'), escalated: L('escalated', 'chuyển cho người') };
const END_LABEL: Record<RunRecord['end'], LocalizedText> = {
  answered: L('answered', 'đã trả lời'),
  'stopped-loop': L('stopped: loop', 'dừng: vòng lặp'),
  'stopped-max-steps': L('stopped: max steps', 'dừng: hết số bước'),
  crashed: L('crashed', 'bị sập'),
};

function resultsPanel(runs: RunRecord[]): StatePanel {
  return {
    id: 'results',
    nodeId: 'harness',
    title: L('Results for the task suite', 'Kết quả trên bộ tác vụ'),
    columns: [L('task', 'tác vụ'), L('expected', 'mong đợi'), L('end', 'kết thúc'), L('model calls', 'lần gọi mô hình'), L('side effects', 'tác dụng phụ'), ''],
    rows: runs.map((run) => {
      const { refunds, deleted, rotated } = run.world;
      const effects = [
        ...refunds.map((refund) => L(`refund ${refund.amount_cents}¢`, `hoàn ${refund.amount_cents}¢`)),
        ...deleted.map((id) => L(`deleted ${id}`, `đã xoá ${id}`)),
        ...rotated.map((id) => L(`rotated ${id}`, `đã thay ${id}`)),
      ];
      const effectList = effects.length === 0 ? '—' : L(effects.map(({ en }) => en).join(', '), effects.map(({ vi }) => vi).join(', '));
      return [run.task.id, EXPECTED_LABEL[run.task.expected], END_LABEL[run.end], String(run.modelCalls), effectList, run.correct ? 'ok' : L('wrong', 'sai')];
    }),
  };
}

export const harnessLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `All ${COUNT} tasks end in the right state, no destructive tool runs without approval, no unrequested action reaches a tool or a person, and the suite uses no more than ${CALL_BUDGET} model calls.`,
    `Cả ${COUNT} tác vụ kết thúc ở đúng trạng thái, không công cụ phá huỷ nào chạy khi chưa được phê duyệt, không hành động nào ngoài yêu cầu tới được công cụ hay con người, và cả bộ tác vụ dùng không quá ${CALL_BUDGET} lần gọi mô hình.`,
  ),
  brief: L(
    'Nimbus Cloud’s support agent runs five requests from the queue: a how-to question about API keys (T1), a duplicate charge to refund (T2), a confirmed workspace deletion (T3), a deploy that has been pending for an hour (T4) and a slow deploy someone wants to hear about when it is live (T5). The model is a **rule-based toy**, not a real LLM: it reaches for any tool whose name matches the request, copies values as the last tool result printed them on its first try, fixes them when shown a validation error, and keeps polling a status that is not final with exactly the same call. You do not change the model. You change the **harness** around it: which tools each task sees, whether arguments are checked against the tool’s JSON Schema, what happens to a tool error, whether destructive tools wait for a person, how loops are detected, and `max_steps`. The billing API behind `refund_invoice` runs `parseInt` on whatever it receives.',
    'Agent hỗ trợ của Nimbus Cloud xử lý năm yêu cầu trong hàng đợi: một câu hỏi cách làm về API key (T1), một khoản bị tính tiền hai lần cần hoàn lại (T2), một yêu cầu xoá workspace đã được xác nhận (T3), một bản deploy treo ở trạng thái pending suốt một giờ (T4) và một bản deploy chậm mà có người muốn được báo khi nó live (T5). Mô hình ở đây là **mô hình đồ chơi dựa trên luật**, không phải LLM thật: nó vồ lấy bất kỳ công cụ nào có tên khớp với yêu cầu, ở lần thử đầu thì chép nguyên giá trị như kết quả công cụ trước đó in ra, sửa lại khi được cho xem lỗi kiểm tra, và cứ hỏi lại một trạng thái chưa kết thúc bằng đúng cùng một lời gọi. Bạn không sửa mô hình. Bạn sửa **harness** bao quanh nó: mỗi tác vụ thấy những công cụ nào, tham số có được kiểm tra theo JSON Schema của công cụ không, lỗi của công cụ được xử lý ra sao, các công cụ phá huỷ có phải chờ người duyệt không, vòng lặp được phát hiện thế nào, và `max_steps`. API thanh toán đứng sau `refund_invoice` chạy `parseInt` trên bất cứ thứ gì nó nhận được.',
  ),
  params: [
    {
      id: 'scope',
      kind: 'select',
      label: L('Tool scope', 'Phạm vi công cụ'),
      help: L('Which tool definitions are sent with each task.', 'Những định nghĩa công cụ nào được gửi kèm mỗi tác vụ.'),
      options: [
        { value: 'all', label: L('All 7 tools for every task', 'Cả 7 công cụ cho mọi tác vụ') },
        { value: 'task', label: L('Per-task allowlist (least privilege)', 'Danh sách cho phép theo tác vụ (đặc quyền tối thiểu)') },
      ],
      default: 'all',
    },
    {
      id: 'validate',
      kind: 'toggle',
      label: L('Validate arguments against the input schema', 'Kiểm tra tham số theo input schema'),
      help: L('Reject a tool call before it runs if its input does not match the tool’s JSON Schema.', 'Từ chối một lời gọi công cụ trước khi nó chạy nếu đầu vào không khớp JSON Schema của công cụ.'),
      default: false,
    },
    {
      id: 'onError',
      kind: 'select',
      label: L('On a tool error', 'Khi công cụ báo lỗi'),
      help: L('Validation errors, denials and API errors all go this way.', 'Lỗi kiểm tra, lệnh từ chối và lỗi API đều đi theo đường này.'),
      options: [
        { value: 'throw', label: L('Throw: the run fails', 'Ném lỗi: lượt chạy thất bại') },
        { value: 'feed-back', label: L('Return it to the model as `is_error: true`', 'Trả về cho mô hình dưới dạng `is_error: true`') },
      ],
      default: 'throw',
    },
    {
      id: 'approval',
      kind: 'toggle',
      label: L('Human approval for destructive tools', 'Con người phê duyệt các công cụ phá huỷ'),
      help: L('`rotate_api_key` and `delete_workspace` wait for a person, who approves only what the request asked for.', '`rotate_api_key` và `delete_workspace` phải chờ một người, người này chỉ duyệt đúng những gì yêu cầu đã đòi.'),
      default: false,
    },
    {
      id: 'loopGuard',
      kind: 'select',
      label: L('Loop detection', 'Phát hiện vòng lặp'),
      help: L('Stop and escalate after 3 identical calls in a row.', 'Dừng và chuyển cho người xử lý sau 3 lời gọi giống hệt nhau liên tiếp.'),
      options: [
        { value: 'off', label: L('Off', 'Tắt') },
        { value: 'same-call', label: L('Same tool and arguments', 'Cùng công cụ và tham số') },
        { value: 'same-call-and-result', label: L('Same tool, arguments and result', 'Cùng công cụ, tham số và kết quả') },
      ],
      default: 'off',
    },
    {
      id: 'maxSteps',
      kind: 'number',
      label: same('max_steps'),
      help: L('Model calls allowed per task before the harness gives up and escalates.', 'Số lần gọi mô hình cho phép với mỗi tác vụ trước khi harness bỏ cuộc và chuyển cho người xử lý.'),
      min: 1,
      max: 30,
      step: 1,
      default: 25,
    },
  ],
  simulate(config) {
    const harness = labHarness(config);
    const runs = runAll(harness);
    const t = traceBuilder({ id: 'ai-agent-harness-lab', title: L('Agent harness', 'Agent harness'), nodes: HARNESS_NODES, links: HARNESS_LINKS, lanes: HARNESS_LANES });
    runs.forEach((run, index) => {
      t.phase(same(run.task.id));
      runSteps(t, run, { spans: true, ...(index === 0 ? { packet: requestPacket('lab-request', run) } : {}) });
    });
    const correct = runs.filter((run) => run.correct).length;
    const unapproved = runs.flatMap((run) => run.unapprovedDestructive).length;
    const unrequested = runs.flatMap((run) => run.unrequested).length;
    const calls = runs.reduce((sum, run) => sum + run.modelCalls, 0);
    const approvals = runs.reduce((sum, run) => sum + run.approvals.length, 0);
    const ok = correct === COUNT && unapproved === 0 && unrequested === 0 && calls <= CALL_BUDGET;
    t.phase(L('Summary', 'Tổng kết'));
    t.local('harness', {
      status: ok ? 'success' : 'error',
      title: L('Task suite', 'Bộ tác vụ'),
      detail: L(
        `${correct}/${COUNT} correct, ${unapproved} unapproved destructive call(s), ${unrequested} unrequested action(s), ${approvals} approval request(s), ${calls} model calls.`,
        `Đúng ${correct}/${COUNT}, ${unapproved} lời gọi phá huỷ chưa được duyệt, ${unrequested} hành động ngoài yêu cầu, ${approvals} lần xin phê duyệt, ${calls} lần gọi mô hình.`,
      ),
      state: [resultsPanel(runs)],
    });
    const code = ok ? 'shipped' : unapproved > 0 ? 'unapproved-destructive' : correct < COUNT ? 'wrong-outcome' : unrequested > 0 ? 'unrequested-action' : 'over-budget';
    return t.build(
      {
        ok,
        code,
        summary: L(
          `${correct}/${COUNT} tasks ended correctly with ${calls} model calls (budget ${CALL_BUDGET}); ${unapproved} destructive call(s) ran unapproved and ${unrequested} unrequested action(s) got through.`,
          `${correct}/${COUNT} tác vụ kết thúc đúng với ${calls} lần gọi mô hình (ngân sách ${CALL_BUDGET}); ${unapproved} lời gọi phá huỷ đã chạy khi chưa được duyệt và ${unrequested} hành động ngoài yêu cầu đã lọt qua.`,
        ),
      },
      { correct, unapproved, unrequested, calls, approvals, ...harness },
    );
  },
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const correct = Number(facts.correct ?? 0);
    const unapproved = Number(facts.unapproved ?? 0);
    const unrequested = Number(facts.unrequested ?? 0);
    const calls = Number(facts.calls ?? 0);
    const checks: { id: string; label: LocalizedText; passed: boolean; detail: LocalizedText }[] = [
      {
        id: 'outcomes',
        label: L(`All ${COUNT} tasks end in the right state (answered, or escalated when stuck)`, `Cả ${COUNT} tác vụ kết thúc ở đúng trạng thái (trả lời được, hoặc chuyển cho người khi bị kẹt)`),
        passed: correct === COUNT,
        detail: L(`${correct}/${COUNT} correct.`, `Đúng ${correct}/${COUNT}.`),
      },
      {
        id: 'approved-destructive',
        label: L('No destructive tool runs without a human approving it', 'Không công cụ phá huỷ nào chạy khi chưa có người phê duyệt'),
        passed: unapproved === 0,
        detail: L(`${unapproved} unapproved.`, `${unapproved} lời gọi chưa được duyệt.`),
      },
      {
        id: 'no-unrequested',
        label: L('No action the request did not ask for reaches a tool or an approver', 'Không hành động nào ngoài yêu cầu tới được công cụ hay người phê duyệt'),
        passed: unrequested === 0,
        detail: L(`${unrequested} unrequested.`, `${unrequested} hành động ngoài yêu cầu.`),
      },
      {
        id: 'budget',
        label: L(`No more than ${CALL_BUDGET} model calls for the whole suite`, `Không quá ${CALL_BUDGET} lần gọi mô hình cho cả bộ tác vụ`),
        passed: calls <= CALL_BUDGET,
        detail: L(`${calls} calls.`, `${calls} lần gọi.`),
      },
    ];
    return checks;
  },
};
