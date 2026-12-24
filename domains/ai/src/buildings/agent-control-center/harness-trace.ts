import { L } from '@techverse/i18n';
import type { Packet, StatePanel, TraceBuilder, TraceLink, TraceNode } from '@techverse/lab-engine';
import { signature, TOOLS, TOY_AGENT, type RunRecord, type ToolResult } from './model';

/**
 * Trace pieces shared by the visualization, the lab and the challenge: a
 * requester asks the agent harness for something, the harness runs the toy
 * model in a loop, sends its tool calls to the tool executor, and asks a
 * human approver before anything destructive runs.
 */

export const HARNESS_NODES: TraceNode[] = [
  { id: 'user', kind: 'user', label: L('Requester', 'Người yêu cầu'), caption: L('support', 'bộ phận hỗ trợ'), position: { x: 0, y: 140 } },
  { id: 'harness', kind: 'process', label: L('Agent harness', 'Agent harness'), caption: 'agent-runtime', position: { x: 260, y: 140 } },
  { id: 'model', kind: 'model', label: L('Toy model (rule-based)', 'Mô hình đồ chơi (dựa trên luật)'), caption: TOY_AGENT, position: { x: 520, y: 0 } },
  { id: 'tools', kind: 'service', label: L('Tool executor', 'Bộ thực thi công cụ'), caption: L('tools', 'công cụ'), position: { x: 520, y: 280 } },
  { id: 'approver', kind: 'user', label: L('Human approver', 'Người phê duyệt'), caption: L('on-call', 'người trực'), position: { x: 260, y: 360 } },
];

export const HARNESS_LINKS: TraceLink[] = [
  { id: 'user-harness', a: 'user', b: 'harness', label: L('request', 'yêu cầu'), logical: true },
  { id: 'harness-model', a: 'harness', b: 'model', label: 'messages', logical: true },
  { id: 'harness-tools', a: 'harness', b: 'tools', label: 'tool_use', logical: true },
  { id: 'harness-approver', a: 'harness', b: 'approver', label: L('approval', 'phê duyệt'), logical: true },
];

export const HARNESS_LANES = ['user', 'harness', 'model', 'tools', 'approver'];

const json = (value: unknown) => JSON.stringify(value);

export function resultText(result: ToolResult): string {
  return result.ok ? json(result.content) : result.error;
}

/** What the harness sends on the first turn: the tool definitions and the messages. */
export function requestPacket(id: string, run: RunRecord): Packet {
  return {
    id,
    summary: `POST /v1/messages  model=${TOY_AGENT}  tools=${run.tools.length}  messages=1`,
    tone: 'data',
    layers: [
      {
        name: 'tools',
        summary: `${run.tools.length} definition(s)`,
        fields: run.tools.map((name, index) => {
          const spec = TOOLS[name];
          const args = Object.entries(spec.input_schema.properties)
            .map(([key, rule]) => `${key}: ${rule.type}${rule.type === 'string' && rule.pattern ? ` /${rule.pattern}/` : ''}`)
            .join(', ');
          return {
            name,
            value: `(${args})  [${spec.effect}]`,
            ...(index === 0 ? { note: L('Every definition is a name, a description and a JSON Schema for the input. The model only sees these; it never sees your code.', 'Mỗi định nghĩa gồm một tên, một mô tả và một JSON Schema cho đầu vào. Mô hình chỉ thấy những thứ này, nó không bao giờ thấy code của bạn.') } : {}),
          };
        }),
      },
      {
        name: 'messages',
        summary: '1 message',
        fields: [{ name: 'user', value: run.task.request }],
      },
    ],
  };
}

/** The run as a span list, the way a tracing backend would show it. */
export function spansPanel(id: string, run: RunRecord): StatePanel {
  const rows: string[][] = [['invoke_agent', run.task.id, '', run.end]];
  for (const event of run.events) {
    if (event.kind === 'turn') rows.push(['  chat', `turn ${event.n}`, event.call ? `tool_use ${event.call.name}` : 'end_turn', `${event.messages} msgs`]);
    if (event.kind === 'rejected') rows.push(['  validate', event.call.name, 'schema', 'error']);
    if (event.kind === 'approval') rows.push(['  approval', event.call.name, '', event.granted ? 'granted' : 'denied']);
    if (event.kind === 'executed') rows.push(['  execute_tool', event.call.name, event.effect, event.result.ok ? 'ok' : 'error']);
    if (event.kind === 'stopped') rows.push(['  stop', event.reason, '', 'escalated']);
    if (event.kind === 'crashed') rows.push(['  exception', '', '', 'crashed']);
  }
  return { id, nodeId: 'harness', title: L(`Spans for ${run.task.id}`, `Các span của ${run.task.id}`), columns: ['span', 'name', 'detail', 'status'], rows };
}

/** Emits every step of one agent run. */
export function runSteps(t: TraceBuilder, run: RunRecord, options: { packet?: Packet; spans?: boolean } = {}) {
  t.hop('user', 'harness', { duration: 20, title: L(`Request ${run.task.id}`, `Yêu cầu ${run.task.id}`), detail: L(`“${run.task.request}”`, `“${run.task.request}”`) });
  for (const event of run.events) {
    switch (event.kind) {
      case 'turn': {
        t.hop('harness', 'model', {
          duration: 5,
          title: L(`Turn ${event.n}: ${event.messages} message(s), ${event.tools.length} tool(s)`, `Lượt ${event.n}: ${event.messages} message, ${event.tools.length} công cụ`),
          detail: event.n === 1
            ? L('The harness sends the request and the tool definitions. The model cannot run anything itself; it can only ask.', 'Harness gửi yêu cầu cùng các định nghĩa công cụ. Mô hình không tự chạy được gì, nó chỉ có thể đề nghị.')
            : L('The whole history goes back every turn: the request, each `tool_use` and each `tool_result`. This history is the agent’s memory.', 'Toàn bộ lịch sử được gửi lại ở mỗi lượt: yêu cầu, từng `tool_use` và từng `tool_result`. Lịch sử này chính là bộ nhớ của agent.'),
          ...(event.n === 1 && options.packet ? { packet: options.packet } : {}),
        });
        const plan = event.action.plan;
        if (event.call) {
          t.hop('model', 'harness', {
            duration: 700,
            title: L(`tool_use ${signature(event.call)}`, `tool_use ${signature(event.call)}`),
            detail: L(`Plan: “${plan}” stop_reason is \`tool_use\`.`, `Kế hoạch: “${plan}” stop_reason là \`tool_use\`.`),
          });
        } else {
          t.hop('model', 'harness', {
            duration: 700,
            status: 'success',
            title: L('Final answer (end_turn)', 'Câu trả lời cuối (end_turn)'),
            detail: L(`“${event.action.type === 'final' ? event.action.text : ''}”`, `“${event.action.type === 'final' ? event.action.text : ''}”`),
          });
        }
        break;
      }
      case 'rejected':
        t.local('harness', {
          status: 'error',
          title: L('Input fails the tool schema', 'Đầu vào không khớp schema của công cụ'),
          detail: L(`Nothing was executed. ${event.error}`, `Không có gì được thực thi. ${event.error}`),
        });
        break;
      case 'approval':
        t.hop('harness', 'approver', {
          duration: 30,
          title: L(`Approve ${signature(event.call)}?`, `Phê duyệt ${signature(event.call)}?`),
          detail: L(`\`${event.call.name}\` is destructive, so the harness pauses the run and asks a person.`, `\`${event.call.name}\` là thao tác phá huỷ, nên harness tạm dừng lượt chạy và hỏi một người.`),
        });
        t.hop('approver', 'harness', {
          duration: 45_000,
          status: event.granted ? 'success' : 'error',
          title: event.granted ? L('Approved', 'Được phê duyệt') : L('Denied', 'Bị từ chối'),
          detail: event.granted
            ? L('The request asked for exactly this action.', 'Yêu cầu đòi đúng hành động này.')
            : L(`The request did not ask for \`${event.call.name}\`. A person had to stop to say so.`, `Yêu cầu không hề đòi \`${event.call.name}\`. Một người đã phải dừng việc để nói điều đó.`),
        });
        break;
      case 'executed':
        t.hop('harness', 'tools', {
          duration: 40,
          title: L(`${event.call.name} [${event.effect}]`, `${event.call.name} [${event.effect}]`),
          detail: L(`Arguments: \`${json(event.call.input)}\``, `Tham số: \`${json(event.call.input)}\``),
        });
        t.hop('tools', 'harness', {
          duration: 120,
          status: event.result.ok ? (event.effect === 'read' ? 'delivered' : 'success') : 'error',
          title: L(`tool_result ${event.call.id}`, `tool_result ${event.call.id}`),
          detail: L(resultText(event.result), resultText(event.result)),
        });
        break;
      case 'fed-back':
        t.local('harness', {
          title: L('Error returned to the model', 'Lỗi được trả lại cho mô hình'),
          detail: L(`The harness appends a \`tool_result\` with \`is_error: true\` and keeps the loop going: “${resultText(event.result)}”`, `Harness nối thêm một \`tool_result\` có \`is_error: true\` và tiếp tục vòng lặp: “${resultText(event.result)}”`),
        });
        break;
      case 'stopped':
        t.local('harness', {
          status: 'error',
          title: event.reason === 'loop' ? L('Loop detected', 'Phát hiện vòng lặp') : L('Step budget exhausted', 'Hết ngân sách số bước'),
          detail: L(event.detail, event.reason === 'loop' ? 'Harness dừng lượt chạy vì cùng một lời gọi lặp lại liên tiếp, rồi chuyển cho người xử lý.' : 'Harness dừng lượt chạy vì đã dùng hết số bước cho phép mà chưa có câu trả lời, rồi chuyển cho người xử lý.'),
        });
        break;
      case 'crashed':
        t.local('harness', {
          status: 'error',
          title: L('The run crashed', 'Lượt chạy bị sập'),
          detail: L(`The tool error was thrown instead of returned, so the loop died and the model never saw it. ${event.error}`, `Lỗi của công cụ bị ném ra thay vì được trả về, nên vòng lặp chết và mô hình không bao giờ thấy nó. ${event.error}`),
        });
        break;
    }
  }
  const reply = run.end === 'crashed' ? L('500 Internal Server Error: the agent run failed.', '500 Internal Server Error: lượt chạy agent thất bại.') : L(run.finalText, run.finalText);
  t.hop('harness', 'user', {
    duration: 20,
    status: run.correct ? 'success' : 'error',
    title: run.correct ? L(`${run.task.id}: done right`, `${run.task.id}: làm đúng`) : L(`${run.task.id}: wrong outcome`, `${run.task.id}: kết quả sai`),
    detail: reply,
    ...(options.spans ? { state: [spansPanel(`${run.task.id}-spans`, run)] } : {}),
  });
}
