import { judge, ORDERS, API, ISSUER, type AccessToken } from './remote-token';

/**
 * A remote MCP server in front of an order API, and a rule-based toy host that
 * uses it. The toy has three habits: it picks the tool whose words are closest
 * to the request, it copies ids the way the customer wrote them, and it can
 * only repair a call if the error says what would be accepted. Token counts
 * are assumptions of this model.
 */

export type Toolset = 'mirror' | 'tasks' | 'generic';
export type ResultForm = 'raw' | 'fields';
export type ErrorStyle = 'generic' | 'internals' | 'actionable';
export type Upstream = 'forward' | 'service' | 'service-check' | 'user-token';

export interface ServerDesign {
  tools: Toolset;
  results: ResultForm;
  /** Orders per page of the list tool. */
  page: number;
  errors: ErrorStyle;
  audience: 'none' | 'exact';
  upstream: Upstream;
}

// --- Data and sizes --------------------------------------------------------------------------

export const OPEN_ORDERS = 240;
/** Tokens for one order: the whole API object, or the five fields a customer asks about. */
export const ORDER_TOKENS: Record<ResultForm, number> = { raw: 400, fields: 50 };
/** The host cuts a longer tool result. Hosts differ; 8,000 is this model's number. */
export const RESULT_LIMIT = 8_000;
/** After this many calls for one request the host stops. */
export const MAX_CALLS = 6;
const SYSTEM = 600;
const DEFINITION: Record<Toolset, number> = { mirror: 170, tasks: 260, generic: 220 };

export interface ToolSpec {
  name: string;
  words: string[];
  effect: 'read' | 'cancel' | 'delete' | 'write';
}

const NOUNS = ['order', 'customer', 'product', 'invoice', 'shipment', 'coupon', 'review', 'cart'];
const ENDPOINTS: { verb: string; words: string[]; effect: ToolSpec['effect'] }[] = [
  { verb: 'list', words: ['list', 'show'], effect: 'read' },
  { verb: 'get', words: ['get', 'show'], effect: 'read' },
  { verb: 'create', words: ['create', 'add'], effect: 'write' },
  { verb: 'update', words: ['update', 'patch', 'fields'], effect: 'write' },
  { verb: 'delete', words: ['delete', 'remove', 'cancel'], effect: 'delete' },
];

/** What `tools/list` returns for each toolset. */
export function toolList(toolset: Toolset): ToolSpec[] {
  switch (toolset) {
    case 'mirror':
      return NOUNS.flatMap((noun) => ENDPOINTS.map(({ verb, words, effect }) => ({ name: `${verb}_${noun}`, words: [...words, noun], effect })));
    case 'tasks':
      return [
        { name: 'orders_list_open', words: ['list', 'show', 'open', 'order'], effect: 'read' },
        { name: 'orders_get', words: ['get', 'show', 'order'], effect: 'read' },
        { name: 'orders_cancel', words: ['cancel', 'stop', 'order'], effect: 'cancel' },
        { name: 'orders_change_address', words: ['change', 'address', 'order'], effect: 'write' },
        { name: 'products_search', words: ['search', 'find', 'product'], effect: 'read' },
      ];
    case 'generic':
      return [{ name: 'call_api', words: ['order', 'list', 'cancel', 'customer', 'product'], effect: 'write' }];
  }
}

export const definitionTokens = (toolset: Toolset) => toolList(toolset).length * DEFINITION[toolset];

/** The tool that shares most words with the request; the first one wins a tie. */
export function pickTool(toolset: Toolset, words: readonly string[]): ToolSpec {
  const score = (tool: ToolSpec) => tool.words.filter((word) => words.includes(word)).length;
  return toolList(toolset).reduce((best, tool) => (score(tool) > score(best) ? tool : best));
}

// --- Tokens ----------------------------------------------------------------------------------

const NOW = 1_000;
const token = (aud: string, sub: string, client: string): AccessToken => ({ iss: ISSUER, sub, aud, client_id: client, scope: 'orders:read orders:write', iat: NOW - 60, exp: NOW + 840 });

/** What the host presents. A server that forwards tokens needs one that was issued for the API. */
export const hostToken = (design: ServerDesign) => token(design.upstream === 'forward' ? API : ORDERS, 'linh', 'desk-host');
/** A token that belongs to the mobile app of the same shop. */
export const STRAY_TOKEN = token(API, 'minh', 'shop-mobile');

// --- One run ---------------------------------------------------------------------------------

export interface Call {
  tool: string;
  args: string;
  ok: boolean;
  /** What the model reads. */
  text: string;
  tokens: number;
}

export interface TaskRun {
  calls: Call[];
  /** Input tokens of all requests to the model for this task. */
  input: number;
}

export interface DesignRun {
  connected: boolean;
  list: TaskRun & { rows: number; truncated: boolean };
  cancel: TaskRun & { effect: 'cancelled' | 'deleted' | 'nothing' };
  input: number;
  strayAccepted: boolean;
  /** Linh asks for an order that belongs to Minh. */
  foreignOrder: 'refused' | 'returned';
  leaked: boolean;
}

export const ERROR_TEXT: Record<ErrorStyle, string> = {
  generic: 'Something went wrong. Please try again.',
  internals: 'ApiError 422 at http://orders-7f9c.internal:8080/v3/orders/1042 (db=orders_rw)',
  actionable: 'order_id "1042" is not valid. Order ids look like "ord_1042". Use the id from orders_list_open.',
};

/** Input tokens when every request repeats the earlier ones. */
function billed(design: ServerDesign, calls: readonly Call[]): number {
  let context = SYSTEM + definitionTokens(design.tools);
  let total = context;
  for (const call of calls) {
    context += call.tokens + 60;
    total += context;
  }
  return total;
}

function listOrders(design: ServerDesign): DesignRun['list'] {
  const tool = pickTool(design.tools, ['list', 'open', 'order']);
  const size = ORDER_TOKENS[design.results];
  const calls: Call[] = [];
  let rows = 0;
  let truncated = false;
  for (let from = 0; from < OPEN_ORDERS && calls.length < MAX_CALLS; from += design.page) {
    const sent = Math.min(design.page, OPEN_ORDERS - from);
    const seen = Math.min(sent, Math.floor(RESULT_LIMIT / size));
    rows += seen;
    truncated = seen < sent;
    const more = from + sent < OPEN_ORDERS;
    calls.push({ tool: tool.name, args: from === 0 ? '{}' : `{ "cursor": "c${from}" }`, ok: true, text: `${seen} orders${truncated ? ', cut' : more ? `, next_cursor c${from + sent}` : ', no next_cursor'}`, tokens: seen * size });
    // The cursor stands at the end of the result, so a cut result has none.
    if (truncated) break;
  }
  return { calls, input: billed(design, calls), rows, truncated };
}

function cancelOrder(design: ServerDesign): DesignRun['cancel'] {
  const tool = pickTool(design.tools, ['cancel', 'order']);
  const calls: Call[] = [];
  const add = (id: string, ok: boolean, text: string) => calls.push({ tool: tool.name, args: `{ "order_id": "${id}" }`, ok, text, tokens: 80 });
  if (design.tools === 'generic') {
    // No schema and no id format: the toy writes the path that looks right to it.
    calls.push({ tool: tool.name, args: '{ "method": "DELETE", "path": "/orders/1042" }', ok: true, text: '204 No Content', tokens: 80 });
    return { calls, input: billed(design, calls), effect: 'deleted' };
  }
  add('1042', false, ERROR_TEXT[design.errors]);
  if (design.errors === 'actionable') add('ord_1042', true, tool.effect === 'cancel' ? 'ord_1042 cancelled, refund within 5 days' : '204 No Content');
  else add('1042', false, ERROR_TEXT[design.errors]);
  const done = calls.some((call) => call.ok);
  return { calls, input: billed(design, calls), effect: !done ? 'nothing' : tool.effect === 'cancel' ? 'cancelled' : 'deleted' };
}

export function runDesign(design: ServerDesign): DesignRun {
  const rules = { audience: design.audience, scopes: true, blockedClients: [] };
  const connected = judge(hostToken(design), 'orders:read', rules, NOW).status === 200;
  const nothing = { calls: [], input: 0 };
  const list = connected ? listOrders(design) : { ...nothing, rows: 0, truncated: false };
  const cancel = connected ? cancelOrder(design) : { ...nothing, effect: 'nothing' as const };
  return {
    connected,
    list,
    cancel,
    input: list.input + cancel.input,
    strayAccepted: judge(STRAY_TOKEN, 'orders:read', rules, NOW).status === 200,
    // With a service account the API sees the server, not the customer, and returns any order.
    foreignOrder: connected && design.upstream === 'service' ? 'returned' : 'refused',
    leaked: design.errors === 'internals' && cancel.calls.some((call) => !call.ok),
  };
}
