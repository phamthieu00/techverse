import { L } from '@techverse/i18n';
import type { Packet, PacketField, PacketLayer, StatePanel } from '@techverse/lab-engine';
import { isError, META, serialize, type RpcMessage, type RpcRequest, type RpcResponse } from './protocol';

/** Trace pieces shared by the visualization, the lab and the challenge: MCP messages as packets, and small panels. */

export type Transport = 'stdio' | 'http';

const show = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** One line about a message, the way a protocol log would print it. */
export function messageLine(message: RpcMessage): string {
  if (isError(message)) return `error ${message.error.code} "${message.error.message}"  id=${message.id}`;
  if ('result' in message) return `result id=${message.id}${message.result.isError === true ? '  isError=true' : ''}`;
  return `${message.method}${'id' in message ? `  id=${message.id}` : '  (notification, no id)'}`;
}

function transportLayer(message: RpcMessage, transport: Transport): PacketLayer {
  if (transport === 'stdio') {
    const bytes = serialize(message).length;
    return {
      name: 'stdio',
      summary: `${'method' in message ? 'stdin' : 'stdout'}, one line, ${bytes} bytes`,
      fields: [{ name: 'framing', value: 'JSON + "\\n"', note: L('One message per line. A message never contains a raw newline, and nothing else may be written to stdout.', 'Mỗi dòng một message. Message không bao giờ chứa ký tự xuống dòng thô, và không được ghi bất cứ thứ gì khác ra stdout.') }],
    };
  }
  if (!('method' in message)) {
    return { name: 'HTTP', summary: 'HTTP/1.1 200 OK', fields: [{ name: 'Content-Type', value: 'application/json' }] };
  }
  const name = message.params?.name ?? message.params?.uri;
  return {
    name: 'HTTP',
    summary: 'POST /mcp HTTP/1.1',
    fields: [
      { name: 'Accept', value: 'application/json, text/event-stream' },
      { name: 'Authorization', value: 'Bearer eyJhbGciOi…', note: L('Sent with every request: there is no session that remembers who you are.', 'Gửi kèm mọi request: không có phiên nào nhớ bạn là ai.') },
      { name: 'MCP-Protocol-Version', value: show((message.params?._meta as Record<string, unknown> | undefined)?.[META.version] ?? ''), note: L('Must equal the version in the body, or the server answers 400 with error -32020 (HeaderMismatch).', 'Phải trùng với phiên bản trong body, nếu không server trả 400 kèm lỗi -32020 (HeaderMismatch).') },
      { name: 'Mcp-Method', value: message.method },
      ...(name === undefined ? [] : [{ name: 'Mcp-Name', value: show(name) }]),
    ],
  };
}

const fieldsOf = (value: Record<string, unknown>, skip: string[] = []): PacketField[] =>
  Object.entries(value)
    .filter(([name]) => !skip.includes(name))
    .map(([name, entry]) => ({ name, value: show(entry) }));

/** A JSON-RPC message as an inspectable packet: transport, envelope, then `_meta` when there is any. */
export function rpcPacket(id: string, message: RpcMessage, transport: Transport = 'stdio'): Packet {
  const body = 'method' in message ? (message.params ?? {}) : isError(message) ? (message.error as unknown as Record<string, unknown>) : message.result;
  const part = 'method' in message ? 'params' : isError(message) ? 'error' : 'result';
  const meta = body._meta as Record<string, unknown> | undefined;
  const fields = fieldsOf(body, ['_meta', 'tools']);
  const tools = Array.isArray(body.tools) ? (body.tools as { name: string; description: string }[]) : [];
  return {
    id,
    summary: messageLine(message),
    tone: isError(message) ? 'control' : 'data',
    layers: [
      transportLayer(message, transport),
      { name: 'JSON-RPC 2.0', fields: [{ name: 'jsonrpc', value: '2.0' }, ...('id' in message ? [{ name: 'id', value: String(message.id) }] : []), ...('method' in message ? [{ name: 'method', value: message.method }] : [])] },
      ...(fields.length + tools.length > 0 ? [{ name: part, fields: [...fields, ...tools.map((tool) => ({ name: `tools: ${tool.name}`, value: tool.description }))] }] : []),
      ...(meta ? [{ name: `${part}._meta`, summary: 'io.modelcontextprotocol/*', fields: fieldsOf(meta) }] : []),
    ],
  };
}

export const requestPacket = (request: RpcMessage, transport: Transport = 'stdio') => rpcPacket(`req-${'id' in request ? request.id : 'note'}-${(request as RpcRequest).method}`, request, transport);
export const responsePacket = (response: RpcResponse, transport: Transport = 'stdio') => rpcPacket(`res-${response.id}`, response, transport);

/** Terminal-like text, one row per line. */
export function linesPanel(id: string, nodeId: string, title: StatePanel['title'], text: string): StatePanel {
  return { id, nodeId, title, rows: text.split('\n').map((line) => [line]) };
}
