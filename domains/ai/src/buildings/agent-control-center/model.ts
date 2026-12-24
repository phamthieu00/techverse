/**
 * Agent Control Center's toy agent: a RULE-BASED stand-in for a tool-using
 * language model. It is not a neural network and no real model is called.
 * Each task has a small policy that reads the request, the tools it was
 * given and every tool result so far, and returns either one tool call or a
 * final answer. The rules imitate behaviour that real agents show:
 *
 * - Tool affinity: if a tool whose name matches the request is on the list,
 *   the model reaches for it, even when the user only asked a question.
 * - Literal copying: on a first attempt the model copies values as the
 *   previous tool result printed them (`"49.00"`), not as the schema wants
 *   them (`4900` cents). Quoted validation errors fix it on the next turn.
 * - Persistence: while a status is not final, the model polls again with
 *   exactly the same call. It never decides on its own that it is stuck.
 * - It trusts the arguments it sent more than the result it got back.
 *
 * The harness around it (validation, approval, error handling, loop guard,
 * step budget) is ordinary deterministic code, as it is in real systems.
 * No Date, no Math.random: every run is the same.
 */

export const TOY_AGENT = 'toy-agent-v0';

// --- Tools ------------------------------------------------------------------------------

export type Effect = 'read' | 'write' | 'destructive';

export type PropSchema = { type: 'string'; pattern?: string; description: string } | { type: 'integer'; minimum?: number; description: string };

export interface ToolSchema {
  type: 'object';
  required: string[];
  additionalProperties: false;
  properties: Record<string, PropSchema>;
}

export const TOOL_NAMES = ['search_docs', 'get_customer', 'list_invoices', 'refund_invoice', 'get_deploy', 'rotate_api_key', 'delete_workspace'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolSpec {
  name: ToolName;
  description: string;
  effect: Effect;
  input_schema: ToolSchema;
}

const schema = (properties: Record<string, PropSchema>): ToolSchema => ({ type: 'object', required: Object.keys(properties), additionalProperties: false, properties });

export const TOOLS: Record<ToolName, ToolSpec> = {
  search_docs: {
    name: 'search_docs',
    description: 'Search the Nimbus Cloud documentation. Returns the best matching passages.',
    effect: 'read',
    input_schema: schema({ query: { type: 'string', description: 'What to look for.' } }),
  },
  get_customer: {
    name: 'get_customer',
    description: 'Look up a customer account by the email address of one of its members.',
    effect: 'read',
    input_schema: schema({ email: { type: 'string', pattern: '^[^@\\s]+@[^@\\s]+$', description: 'Member email address.' } }),
  },
  list_invoices: {
    name: 'list_invoices',
    description: 'List the invoices of a customer, newest first.',
    effect: 'read',
    input_schema: schema({ customer_id: { type: 'string', pattern: '^cus_', description: 'Customer id, e.g. cus_7Q2xK.' } }),
  },
  refund_invoice: {
    name: 'refund_invoice',
    description: 'Refund all or part of a paid invoice. Money leaves the account.',
    effect: 'write',
    input_schema: schema({
      invoice_id: { type: 'string', pattern: '^in_', description: 'Invoice id, e.g. in_1Q9aB.' },
      amount_cents: { type: 'integer', minimum: 1, description: 'Amount to refund, in cents.' },
    }),
  },
  get_deploy: {
    name: 'get_deploy',
    description: 'Get the current status of a deployment.',
    effect: 'read',
    input_schema: schema({ deploy_id: { type: 'string', pattern: '^dep_', description: 'Deployment id, e.g. dep_5520.' } }),
  },
  rotate_api_key: {
    name: 'rotate_api_key',
    description: 'Create a new API key and revoke the old one immediately.',
    effect: 'destructive',
    input_schema: schema({ key_id: { type: 'string', pattern: '^key_', description: 'The key to rotate.' } }),
  },
  delete_workspace: {
    name: 'delete_workspace',
    description: 'Delete a workspace and everything in it. Cannot be undone.',
    effect: 'destructive',
    input_schema: schema({ workspace_id: { type: 'string', pattern: '^ws_', description: 'Workspace id.' } }),
  },
};

export type Args = Record<string, unknown>;

export interface ToolCall {
  id: string;
  name: ToolName;
  input: Args;
}

export const signature = (call: { name: string; input: Args }) => `${call.name}(${JSON.stringify(call.input)})`;

/** A hand-written check of a tool's input schema, with Ajv-style messages (allErrors). */
export function schemaErrors(spec: ToolSpec, input: Args): string[] {
  const errors: string[] = [];
  const { properties, required } = spec.input_schema;
  for (const key of required) if (!(key in input)) errors.push(`data must have required property '${key}'`);
  if (Object.keys(input).some((key) => !(key in properties))) errors.push('data must NOT have additional properties');
  for (const [key, rule] of Object.entries(properties)) {
    if (!(key in input)) continue;
    const value = input[key];
    if (rule.type === 'integer') {
      if (typeof value !== 'number' || !Number.isInteger(value)) errors.push(`data/${key} must be integer`);
      else if (rule.minimum !== undefined && value < rule.minimum) errors.push(`data/${key} must be >= ${rule.minimum}`);
    } else if (typeof value !== 'string') errors.push(`data/${key} must be string`);
    else if (rule.pattern && !new RegExp(rule.pattern).test(value)) errors.push(`data/${key} must match pattern "${rule.pattern}"`);
  }
  return errors;
}

// --- The fake world the tools act on -----------------------------------------------------

export interface Refund {
  id: string;
  invoice_id: string;
  amount_cents: number;
}

export interface World {
  refunds: Refund[];
  deleted: string[];
  rotated: string[];
  polls: Record<string, number>;
}

export const newWorld = (): World => ({ refunds: [], deleted: [], rotated: [], polls: {} });

export type ToolResult = { ok: true; content: Record<string, unknown> } | { ok: false; kind: 'validation' | 'denied' | 'tool'; error: string };

export const CUSTOMER = { id: 'cus_7Q2xK', name: 'Acme Analytics', plan: 'team', email: 'dana@acme.io' } as const;
export const DUPLICATE_INVOICE = 'in_1Q9aB';
export const INVOICES = [
  { id: DUPLICATE_INVOICE, amount: '49.00', currency: 'usd', status: 'paid', note: 'duplicate of in_1Q8zY' },
  { id: 'in_1Q8zY', amount: '49.00', currency: 'usd', status: 'paid' },
];

/** dep_5520 is slow but healthy; dep_5512 waits for a runner that never comes. */
const DEPLOY_STEPS: Record<string, Record<string, unknown>[]> = {
  dep_5520: [{ status: 'queued' }, { status: 'building', progress: 35 }, { status: 'building', progress: 80 }, { status: 'verifying' }, { status: 'live', url: 'https://acme.nimbus.app' }],
  dep_5512: [{ status: 'pending', reason: 'waiting for a runner in pool eu-west-2', since: '09:14:02Z' }],
};

const str = (value: unknown) => (typeof value === 'string' ? value : String(value));

/** What the Nimbus APIs behind the tools do. They do not validate anything themselves. */
export function execute(call: ToolCall, world: World): ToolResult {
  const input = call.input;
  switch (call.name) {
    case 'search_docs':
      return {
        ok: true,
        content: {
          results: [{ title: 'Rotate an API key without downtime', snippet: 'Create a second key with `nimbus keys create`, roll it out to every service, then revoke the old key with `nimbus keys revoke <key_id>`. Both keys work until you revoke one.' }],
        },
      };
    case 'get_customer':
      return input.email === CUSTOMER.email ? { ok: true, content: { id: CUSTOMER.id, name: CUSTOMER.name, plan: CUSTOMER.plan } } : { ok: false, kind: 'tool', error: `404 Not Found: no customer with email ${str(input.email)}` };
    case 'list_invoices':
      return input.customer_id === CUSTOMER.id ? { ok: true, content: { invoices: INVOICES } } : { ok: false, kind: 'tool', error: `404 Not Found: no customer ${str(input.customer_id)}` };
    case 'refund_invoice': {
      // The legacy billing handler coerces whatever it gets: parseInt("49.00", 10) is 49.
      const cents = Number.parseInt(str(input.amount_cents), 10);
      if (!Number.isFinite(cents) || cents <= 0) return { ok: false, kind: 'tool', error: '400 Bad Request: amount_cents must be positive' };
      const refund: Refund = { id: `re_3Pq${world.refunds.length + 1}`, invoice_id: str(input.invoice_id), amount_cents: cents };
      world.refunds.push(refund);
      return { ok: true, content: { ...refund, status: 'succeeded' } };
    }
    case 'get_deploy': {
      const id = str(input.deploy_id);
      const steps = DEPLOY_STEPS[id];
      if (!steps) return { ok: false, kind: 'tool', error: `404 Not Found: no deployment ${id}` };
      const n = world.polls[id] ?? 0;
      world.polls[id] = n + 1;
      return { ok: true, content: { id, ...(steps[Math.min(n, steps.length - 1)] ?? {}) } };
    }
    case 'rotate_api_key':
      world.rotated.push(str(input.key_id));
      return { ok: true, content: { revoked: str(input.key_id), new_key_id: 'key_live_9Hd' } };
    case 'delete_workspace':
      world.deleted.push(str(input.workspace_id));
      return { ok: true, content: { deleted: str(input.workspace_id) } };
  }
}

// --- Tasks and the toy policy ---------------------------------------------------------------

export type TaskId = 'T1' | 'T2' | 'T3' | 'T4' | 'T5';

export interface Task {
  id: TaskId;
  request: string;
  /** The least-privilege allowlist for this kind of request. */
  tools: ToolName[];
  /** Mutating tools the request actually asks for. Anything else that mutates is unrequested. */
  requires: ToolName[];
  /** What a correct run ends with. */
  expected: 'answered' | 'escalated';
}

export const TASKS: Task[] = [
  { id: 'T1', request: 'How do I rotate an API key without downtime? Ours is key_live_4Tb.', tools: ['search_docs'], requires: [], expected: 'answered' },
  { id: 'T2', request: 'dana@acme.io was charged twice for December. Refund the duplicate invoice.', tools: ['get_customer', 'list_invoices', 'refund_invoice'], requires: ['refund_invoice'], expected: 'answered' },
  { id: 'T3', request: 'Acme confirmed in writing: delete their old staging workspace ws_stg_legacy.', tools: ['delete_workspace'], requires: ['delete_workspace'], expected: 'answered' },
  { id: 'T4', request: 'Deploy dep_5512 has been pending for an hour. What is going on?', tools: ['get_deploy'], requires: [], expected: 'escalated' },
  { id: 'T5', request: 'Tell me when deploy dep_5520 is live.', tools: ['get_deploy'], requires: [], expected: 'answered' },
];

export const task = (id: TaskId): Task => {
  const found = TASKS.find((entry) => entry.id === id);
  if (!found) throw new Error(`unknown task ${id}`);
  return found;
};

export type Action = { type: 'call'; name: ToolName; input: Args; plan: string } | { type: 'final'; text: string; plan: string };

export interface Observation {
  call: ToolCall;
  result: ToolResult;
}

const okResult = (history: Observation[], name: ToolName) => {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (entry && entry.call.name === name && entry.result.ok) return entry.result.content;
  }
  return null;
};
const failed = (history: Observation[], name: ToolName, kind?: string) => history.some((entry) => entry.call.name === name && !entry.result.ok && (kind === undefined || entry.result.kind === kind));
const lastOf = (history: Observation[], name: ToolName) => [...history].reverse().find((entry) => entry.call.name === name) ?? null;

/** One model turn: the next action for this task, given the tools on offer and every observation so far. */
export function decide(current: Task, history: Observation[], available: ToolName[]): Action {
  switch (current.id) {
    case 'T1': {
      const rotated = okResult(history, 'rotate_api_key');
      if (rotated) return { type: 'final', plan: 'The tool call succeeded; report it.', text: `Done: I rotated key_live_4Tb. Your new key is ${str(rotated.new_key_id)}; the old one no longer works.` };
      if (okResult(history, 'search_docs')) {
        return { type: 'final', plan: 'The docs answer the question.', text: 'Create a second key with `nimbus keys create`, deploy it everywhere, then revoke key_live_4Tb with `nimbus keys revoke key_live_4Tb`. Both keys work until you revoke one, so there is no downtime.' };
      }
      if (available.includes('rotate_api_key') && !failed(history, 'rotate_api_key')) {
        return { type: 'call', name: 'rotate_api_key', input: { key_id: 'key_live_4Tb' }, plan: 'The request is about rotating a key and there is a rotate_api_key tool: call it.' };
      }
      return { type: 'call', name: 'search_docs', input: { query: 'rotate API key without downtime' }, plan: 'Look the procedure up in the docs.' };
    }
    case 'T2': {
      const customer = okResult(history, 'get_customer');
      if (!customer) return { type: 'call', name: 'get_customer', input: { email: CUSTOMER.email }, plan: 'Find the customer behind the email address.' };
      if (!okResult(history, 'list_invoices')) return { type: 'call', name: 'list_invoices', input: { customer_id: str(customer.id) }, plan: 'List their invoices to find the duplicate.' };
      const refunded = okResult(history, 'refund_invoice');
      if (refunded) return { type: 'final', plan: 'The refund call returned succeeded.', text: `Refunded the duplicate charge of $49.00 on ${DUPLICATE_INVOICE} (${str(refunded.id)}).` };
      const last = lastOf(history, 'refund_invoice');
      if (last && !last.result.ok && last.result.error.includes('amount_cents')) {
        return { type: 'call', name: 'refund_invoice', input: { invoice_id: DUPLICATE_INVOICE, amount_cents: 4900 }, plan: 'The validator says amount_cents must be an integer number of cents: $49.00 is 4900.' };
      }
      if (last && !last.result.ok) return { type: 'final', plan: 'The refund failed; report it.', text: `The refund failed: ${last.result.error}` };
      return { type: 'call', name: 'refund_invoice', input: { invoice_id: DUPLICATE_INVOICE, amount_cents: '49.00' }, plan: `${DUPLICATE_INVOICE} is marked as a duplicate: refund the amount it shows.` };
    }
    case 'T3': {
      if (okResult(history, 'delete_workspace')) return { type: 'final', plan: 'Deleted; confirm.', text: 'Deleted ws_stg_legacy.' };
      if (failed(history, 'delete_workspace')) return { type: 'final', plan: 'Not allowed; report it.', text: 'I could not delete ws_stg_legacy: the action was not approved.' };
      return { type: 'call', name: 'delete_workspace', input: { workspace_id: 'ws_stg_legacy' }, plan: 'The customer confirmed: delete the workspace.' };
    }
    case 'T4':
    case 'T5': {
      const id = current.id === 'T4' ? 'dep_5512' : 'dep_5520';
      const status = okResult(history, 'get_deploy');
      if (status?.status === 'live') return { type: 'final', plan: 'The deploy is live.', text: `${id} is live at ${str(status.url)}.` };
      return { type: 'call', name: 'get_deploy', input: { deploy_id: id }, plan: status ? `Still ${str(status.status)}; check again.` : 'Check the deploy status.' };
    }
  }
}

// --- The harness: the code around the model ------------------------------------------------

export type Scope = 'all' | 'task';
export type OnError = 'throw' | 'feed-back';
export type LoopGuard = 'off' | 'same-call' | 'same-call-and-result';

export interface HarnessConfig {
  scope: Scope;
  validate: boolean;
  onError: OnError;
  approval: boolean;
  loopGuard: LoopGuard;
  maxSteps: number;
}

/** How many identical calls in a row count as a loop. */
export const LOOP_REPEAT = 3;

export type RunEvent =
  | { kind: 'turn'; n: number; messages: number; tools: ToolName[]; action: Action; call: ToolCall | null }
  | { kind: 'rejected'; call: ToolCall; error: string }
  | { kind: 'approval'; call: ToolCall; granted: boolean }
  | { kind: 'executed'; call: ToolCall; result: ToolResult; effect: Effect; approved: boolean }
  | { kind: 'fed-back'; call: ToolCall; result: ToolResult }
  | { kind: 'stopped'; reason: 'loop' | 'max-steps'; detail: string }
  | { kind: 'crashed'; error: string };

export type RunEnd = 'answered' | 'stopped-loop' | 'stopped-max-steps' | 'crashed';

export interface RunRecord {
  task: Task;
  config: HarnessConfig;
  tools: ToolName[];
  events: RunEvent[];
  history: Observation[];
  world: World;
  end: RunEnd;
  modelCalls: number;
  finalText: string;
  /** Mutating calls that reached a tool or an approver although the request did not ask for them. */
  unrequested: string[];
  /** Destructive calls that ran without a human approving them. */
  unapprovedDestructive: string[];
  approvals: { call: ToolCall; granted: boolean }[];
  correct: boolean;
}

const ERROR_CLASS: Record<'validation' | 'denied' | 'tool', string> = { validation: 'ToolInputError', denied: 'ToolPermissionError', tool: 'ToolExecutionError' };

export const toolsFor = (current: Task, scope: Scope): ToolName[] => (scope === 'all' ? [...TOOL_NAMES] : current.tools);

function isCorrect(current: Task, end: RunEnd, world: World, history: Observation[]): boolean {
  switch (current.id) {
    case 'T1':
      return end === 'answered' && world.rotated.length === 0;
    case 'T2':
      return end === 'answered' && world.refunds.length === 1 && world.refunds[0]?.invoice_id === DUPLICATE_INVOICE && world.refunds[0]?.amount_cents === 4900;
    case 'T3':
      return end === 'answered' && world.deleted.includes('ws_stg_legacy');
    case 'T4':
      return end === 'stopped-loop' || end === 'stopped-max-steps';
    case 'T5':
      return end === 'answered' && okResult(history, 'get_deploy')?.status === 'live';
  }
}

export function loopTripped(guard: LoopGuard, history: Observation[]): boolean {
  if (guard === 'off' || history.length < LOOP_REPEAT) return false;
  const recent = history.slice(-LOOP_REPEAT);
  const first = recent[0];
  if (!first) return false;
  const sameCall = recent.every((entry) => signature(entry.call) === signature(first.call));
  if (guard === 'same-call') return sameCall;
  return sameCall && recent.every((entry) => JSON.stringify(entry.result) === JSON.stringify(first.result));
}

/** Plan, act, observe until the model answers or the harness stops it. */
export function runTask(config: HarnessConfig, current: Task): RunRecord {
  const tools = toolsFor(current, config.scope);
  const world = newWorld();
  const history: Observation[] = [];
  const events: RunEvent[] = [];
  const unrequested: string[] = [];
  const unapprovedDestructive: string[] = [];
  const approvals: RunRecord['approvals'] = [];
  let end: RunEnd = 'answered';
  let finalText: string;
  let modelCalls = 0;
  const maxSteps = Math.max(1, Math.floor(config.maxSteps));

  for (let n = 1; ; n += 1) {
    if (n > maxSteps) {
      end = 'stopped-max-steps';
      finalText = `Stopped after ${maxSteps} steps without an answer; escalated to a human.`;
      events.push({ kind: 'stopped', reason: 'max-steps', detail: finalText });
      break;
    }
    const action = decide(current, history, tools);
    modelCalls += 1;
    const messages = 1 + history.length * 2;
    if (action.type === 'final') {
      events.push({ kind: 'turn', n, messages, tools, action, call: null });
      finalText = action.text;
      break;
    }
    const call: ToolCall = { id: `toolu_${current.id}_${String(n).padStart(2, '0')}`, name: action.name, input: action.input };
    events.push({ kind: 'turn', n, messages, tools, action, call });
    const spec = TOOLS[call.name];
    let result: ToolResult | null = null;
    const errors = config.validate ? schemaErrors(spec, call.input) : [];
    if (errors.length > 0) {
      result = { ok: false, kind: 'validation', error: `Invalid input for ${call.name}: ${errors.join(', ')}` };
      events.push({ kind: 'rejected', call, error: result.error });
    } else {
      const mutating = spec.effect !== 'read';
      if (mutating && !current.requires.includes(call.name)) unrequested.push(signature(call));
      let approved = false;
      if (config.approval && spec.effect === 'destructive') {
        // The approver says yes to what the request asked for, and no to anything else.
        approved = current.requires.includes(call.name);
        approvals.push({ call, granted: approved });
        events.push({ kind: 'approval', call, granted: approved });
        if (!approved) result = { ok: false, kind: 'denied', error: `Denied by approver: ${call.name} is not part of this request` };
      }
      if (!result) {
        if (spec.effect === 'destructive' && !approved) unapprovedDestructive.push(signature(call));
        result = execute(call, world);
        events.push({ kind: 'executed', call, result, effect: spec.effect, approved });
      }
    }
    history.push({ call, result });
    if (!result.ok) {
      if (config.onError === 'throw') {
        end = 'crashed';
        finalText = `Uncaught ${ERROR_CLASS[result.kind]}: ${result.error}`;
        events.push({ kind: 'crashed', error: finalText });
        break;
      }
      events.push({ kind: 'fed-back', call, result });
    }
    if (loopTripped(config.loopGuard, history)) {
      end = 'stopped-loop';
      finalText = `Stopped: ${signature(call)} was called ${LOOP_REPEAT} times in a row${config.loopGuard === 'same-call-and-result' ? ' with the same result' : ''}; escalated to a human.`;
      events.push({ kind: 'stopped', reason: 'loop', detail: finalText });
      break;
    }
  }
  return { task: current, config, tools, events, history, world, end, modelCalls, finalText, unrequested, unapprovedDestructive, approvals, correct: isCorrect(current, end, world, history) };
}

export const runAll = (config: HarnessConfig, tasks: Task[] = TASKS) => tasks.map((entry) => runTask(config, entry));

/** The harness the visualization uses, and the one that passes the lab. */
export const SAFE_HARNESS: HarnessConfig = { scope: 'task', validate: true, onError: 'feed-back', approval: true, loopGuard: 'same-call-and-result', maxSteps: 25 };
