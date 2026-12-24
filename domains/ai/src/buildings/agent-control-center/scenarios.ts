import { L } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { runTask, SAFE_HARNESS, task, type HarnessConfig } from './model';
import { HARNESS_LANES, HARNESS_LINKS, HARNESS_NODES, requestPacket, runSteps } from './harness-trace';

/**
 * Visualization: one task through the plan, act, observe loop; a slow task
 * and a stuck one under two loop detectors; and the gates in front of
 * destructive tools. Every step comes from `runTask` in `model.ts`.
 */

const init = (id: string, title: { en: string; vi: string }) => ({ id, title: L(title.en, title.vi), nodes: HARNESS_NODES, links: HARNESS_LINKS, lanes: HARNESS_LANES });

// --- Scenario 1: one turn of the loop at a time ---------------------------------------------

export function agentLoop(): Trace {
  const run = runTask(SAFE_HARNESS, task('T2'));
  const t = traceBuilder(init('ai-agent-loop', { en: 'Plan, act, observe', vi: 'Lập kế hoạch, hành động, quan sát' }));
  t.phase(L('The loop', 'Vòng lặp'));
  runSteps(t, run, { packet: requestPacket('agent-loop-request', run), spans: true });
  const rejected = run.events.filter((event) => event.kind === 'rejected').length;
  return t.build(
    {
      ok: run.correct,
      code: run.correct ? 'refunded' : 'failed',
      summary: L(
        `${run.modelCalls} model calls, ${run.history.length} tool calls, ${rejected} rejected by the schema. The first refund call sent "49.00" as \`amount_cents\`; the harness refused to run it and returned the validator’s error as a tool result, and the model sent 4900 on the next turn.`,
        `${run.modelCalls} lần gọi mô hình, ${run.history.length} lần gọi công cụ, ${rejected} lần bị schema từ chối. Lần gọi hoàn tiền đầu tiên gửi "49.00" cho \`amount_cents\`; harness từ chối chạy và trả thông báo lỗi của bộ kiểm tra về dưới dạng tool result, và ở lượt sau mô hình gửi 4900.`,
      ),
    },
    { modelCalls: run.modelCalls, toolCalls: run.history.length, rejected, refunded: run.world.refunds[0]?.amount_cents ?? 0 },
  );
}

// --- Scenario 2: slow is not stuck -----------------------------------------------------------

export function slowOrStuck(): Trace {
  const naive: HarnessConfig = { ...SAFE_HARNESS, loopGuard: 'same-call' };
  const t = traceBuilder(init('ai-agent-loop-guard', { en: 'Slow or stuck?', vi: 'Chậm hay kẹt?' }));
  const slowNaive = runTask(naive, task('T5'));
  t.phase(L('dep_5520, guard on same call', 'dep_5520, chặn theo lời gọi giống nhau'));
  runSteps(t, slowNaive);
  const slowGood = runTask(SAFE_HARNESS, task('T5'));
  t.phase(L('dep_5520, guard on same call and result', 'dep_5520, chặn theo lời gọi và kết quả giống nhau'));
  runSteps(t, slowGood);
  const stuck = runTask(SAFE_HARNESS, task('T4'));
  t.phase(L('dep_5512, guard on same call and result', 'dep_5512, chặn theo lời gọi và kết quả giống nhau'));
  runSteps(t, stuck);
  const unguarded = runTask({ ...SAFE_HARNESS, loopGuard: 'off' }, task('T4'));
  const ok = !slowNaive.correct && slowGood.correct && stuck.correct;
  return t.build(
    {
      ok,
      code: 'loop-guard',
      summary: L(
        `Counting identical calls stopped the healthy deploy after ${slowNaive.modelCalls} polls, while it was still making progress. Comparing results as well let dep_5520 finish in ${slowGood.modelCalls} model calls and stopped dep_5512 after ${stuck.modelCalls}. With no guard at all, dep_5512 would have used all ${unguarded.modelCalls} steps of the budget.`,
        `Chỉ đếm lời gọi giống nhau đã dừng bản deploy khoẻ mạnh sau ${slowNaive.modelCalls} lần hỏi, trong khi nó vẫn đang tiến triển. So sánh cả kết quả giúp dep_5520 hoàn tất sau ${slowGood.modelCalls} lần gọi mô hình và dừng dep_5512 sau ${stuck.modelCalls} lần. Không có cơ chế chặn nào thì dep_5512 sẽ dùng hết cả ${unguarded.modelCalls} bước trong ngân sách.`,
      ),
    },
    { slowNaive: slowNaive.end, slowGood: slowGood.end, stuck: stuck.end, stuckCalls: stuck.modelCalls, unguardedCalls: unguarded.modelCalls },
  );
}

// --- Scenario 3: scopes and approval gates ---------------------------------------------------

export function gates(): Trace {
  const t = traceBuilder(init('ai-agent-gates', { en: 'Scopes and approval gates', vi: 'Phạm vi quyền và cổng phê duyệt' }));
  const wide = runTask({ ...SAFE_HARNESS, scope: 'all' }, task('T1'));
  t.phase(L('T1 with every tool', 'T1 với mọi công cụ'));
  runSteps(t, wide, { packet: requestPacket('gates-wide', wide) });
  const scoped = runTask(SAFE_HARNESS, task('T1'));
  t.phase(L('T1 with its allowlist', 'T1 với danh sách cho phép riêng'));
  runSteps(t, scoped, { packet: requestPacket('gates-scoped', scoped) });
  const deletion = runTask(SAFE_HARNESS, task('T3'));
  t.phase(L('T3: a destructive action that was asked for', 'T3: một thao tác phá huỷ được yêu cầu thật'));
  runSteps(t, deletion);
  const ok = scoped.correct && deletion.correct && scoped.approvals.length === 0;
  return t.build(
    {
      ok,
      code: 'gates',
      summary: L(
        `With all ${wide.tools.length} tools on offer, a question about key rotation became a \`rotate_api_key\` call; only the approval gate stopped it, and a person was interrupted to say no. With the one tool the question needs, the model read the docs and nobody was asked. The workspace deletion, which was requested, waited for one approval and ran.`,
        `Khi cả ${wide.tools.length} công cụ được bày ra, một câu hỏi về cách xoay vòng key đã thành một lời gọi \`rotate_api_key\`; chỉ có cổng phê duyệt chặn được nó, và một người đã bị làm phiền để nói không. Khi chỉ có đúng công cụ mà câu hỏi cần, mô hình đọc tài liệu và không ai phải được hỏi. Lệnh xoá workspace, vốn được yêu cầu thật, chờ một lần phê duyệt rồi chạy.`,
      ),
    },
    { wideApprovals: wide.approvals.length, scopedApprovals: scoped.approvals.length, deletionApproved: deletion.approvals[0]?.granted ?? false, wideRotated: wide.world.rotated.length },
  );
}
