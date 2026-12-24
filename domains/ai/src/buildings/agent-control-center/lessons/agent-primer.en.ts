import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'An agent is a loop you write' },
    {
      type: 'p',
      text: 'A model on its own only produces text. An **agent** is a model placed in a loop by ordinary code, the **harness**: send the conversation and a list of tool definitions to the model; if the reply asks for a tool, check the request, run the tool, append the result to the conversation, and call the model again; stop when the model gives a final answer or when the harness decides it has gone on long enough. The model plans and chooses. Everything that actually happens, and everything that is allowed to happen, is decided by the harness.',
    },
    {
      type: 'sequence',
      title: 'One tool call, start to finish',
      actors: ['User', 'Harness', 'Model', 'Tool'],
      messages: [
        { from: 0, to: 1, label: 'request' },
        { from: 1, to: 2, label: 'messages + tool definitions' },
        { from: 2, to: 1, label: 'tool_use list_invoices {customer_id}', note: 'stop_reason: tool_use' },
        { from: 1, to: 3, label: 'validate, then execute' },
        { from: 3, to: 1, label: 'result or error' },
        { from: 1, to: 2, label: 'history + tool_result' },
        { from: 2, to: 1, label: 'final text', note: 'stop_reason: end_turn' },
        { from: 1, to: 0, label: 'answer' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Tool definition', definition: 'A name, a description and a JSON Schema for the input. The model sees only this, so the description and the schema are the whole contract.' },
        { term: 'tool_use / tool_result', definition: 'In the Anthropic Messages API the model returns a `tool_use` block with an `id`, a `name` and an `input`, and you answer with a `tool_result` that carries the same `tool_use_id`. OpenAI’s APIs call these tool calls and tool outputs, matched by `tool_call_id` or `call_id`.' },
        { term: 'Stop condition', definition: 'Anything that ends the loop: the model’s final answer, a step or token budget, a wall-clock deadline, a detected loop, or an error the harness will not hand back.' },
        { term: 'Side effect', definition: 'A change outside the conversation: money moved, data deleted, an email sent. Reading has none; writing and deleting do.' },
        { term: 'Idempotency key', definition: 'A unique value sent with a write so that the server performs it once and replays the stored result for every repeat with the same key.' },
        { term: 'Least privilege', definition: 'Give each task only the tools, and each tool only the credentials, that the task needs.' },
        { term: 'Span', definition: 'One timed operation in a trace: the whole agent run, one model call, one tool execution. Spans nest and share a trace id.' },
      ],
    },
    { type: 'heading', text: 'Tools are an API, and the model is an unreliable caller' },
    {
      type: 'p',
      text: 'Treat every tool call as a request from a client you do not fully trust. The model can pick the wrong tool, invent an argument, copy a value in the wrong unit, or send a string where the schema says integer. Some APIs can constrain generation to the schema (OpenAI’s `strict: true` function definitions, Anthropic’s strict tool use), which removes most shape errors; it cannot make the values right. So the harness validates the input before anything runs, and the tool itself still validates, because a backend that quietly runs `parseInt("49.00")` will refund 49 cents and report success.',
    },
    {
      type: 'code',
      title: 'A tool definition, a call, and an error returned to the model',
      code: `// definition sent with every request
{ "name": "refund_invoice",
  "description": "Refund all or part of a paid invoice. Money leaves the account.",
  "input_schema": { "type": "object", "additionalProperties": false,
    "required": ["invoice_id", "amount_cents"],
    "properties": {
      "invoice_id":   { "type": "string", "pattern": "^in_" },
      "amount_cents": { "type": "integer", "minimum": 1 } } } }

// the model asks
{ "type": "tool_use", "id": "toolu_01HX", "name": "refund_invoice",
  "input": { "invoice_id": "in_1Q9aB", "amount_cents": "49.00" } }

// the harness refuses to run it, and says why
{ "type": "tool_result", "tool_use_id": "toolu_01HX", "is_error": true,
  "content": "Invalid input for refund_invoice: data/amount_cents must be integer" }`,
    },
    {
      type: 'list',
      items: [
        'Validate tool input against the same schema you sent the model, before executing anything.',
        'Return validation errors, permission denials and API errors to the model as a `tool_result` with `is_error: true`. A specific error message is usually enough for the model to correct itself on the next turn.',
        'Do not let a tool error escape as an exception that kills the run: the model never sees it, the user gets a 500, and any work already done is left half-finished.',
        'Keep crashing for bugs in the harness itself. A tool failing is an observation; the harness failing is an incident.',
      ],
    },
    { type: 'heading', text: 'Knowing when to stop' },
    {
      type: 'p',
      text: 'A model will happily keep going. It polls a status that never changes, retries a call that will never succeed, or alternates between two tools. Every turn resends the whole history, so cost grows faster than the number of steps. Frameworks put a ceiling on it, for example LangGraph raises `GraphRecursionError` when its `recursion_limit` (25 by default) is reached, but a ceiling alone wastes the whole budget before it fires. Detect loops too, and compare results as well as calls: polling a deploy that goes from `building 35%` to `building 80%` is progress, and polling one that says `pending` with the same timestamp three times is not.',
    },
    {
      type: 'table',
      head: ['Stop condition', 'Catches', 'What happens next'],
      rows: [
        ['Final answer (`end_turn`)', 'The normal case', 'Return the answer; validate it if code consumes it'],
        ['Step limit (`max_steps`)', 'Anything that runs too long', 'Stop and escalate with the history attached'],
        ['Same call, same result, N times', 'Polling something stuck, retrying a hopeless call', 'Stop early and escalate, or tell the model and let it change course once'],
        ['Token, cost or time budget', 'Long histories, slow tools', 'Stop and report what was done so far'],
        ['Error the harness will not return', 'Harness bugs, lost credentials', 'Fail the run loudly and page the owner'],
      ],
    },
    { type: 'heading', text: 'Side effects: read, write, destroy' },
    {
      type: 'p',
      text: 'Sort every tool by what it can change, and give each class its own controls. The most dangerous moment is a **timeout on a write**: the request may have been applied and only the response lost. Retrying it, whether the executor does so, the model does so on its next turn or a person does so by hand, repeats the side effect unless the server can recognise the repeat. Payment APIs such as Stripe accept an `Idempotency-Key` header for exactly this: the first request with a key is executed and its result stored, and later requests with the same key get the stored result back.',
    },
    {
      type: 'table',
      head: ['Class', 'Examples', 'Controls'],
      rows: [
        ['Read-only', '`search_docs`, `get_deploy`, `list_invoices`', 'Free to call and to retry; still scoped to the data the task may see'],
        ['Write', '`refund_invoice`, `send_email`, `create_ticket`', 'Idempotency key on every attempt, input validation, limits such as a maximum amount'],
        ['Destructive', '`delete_workspace`, `rotate_api_key`, `drop_table`', 'Human approval of the exact call, scoped credentials, an audit log, a dry run where possible'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A timeout means “unknown”, not “failed”',
      text: 'Derive the key from the logical operation, not from the attempt: `{run_id}:{tool_use_id}` is the same for every retry of one call. Keys only help while the server keeps them (Stripe documents at least 24 hours), and the server must reject a reused key that comes with different parameters. Without a key, the only safe reaction to a write that timed out is to look the result up before trying again.',
    },
    { type: 'heading', text: 'Least privilege and human approval' },
    {
      type: 'list',
      items: [
        'Send each task only the tools it needs. Models use the tools they are offered: give a how-to question a `rotate_api_key` tool and sooner or later it rotates a key.',
        'Back each tool with credentials scoped to what it does: a read-only database role for lookups, a refund-only API key for refunds.',
        'Gate destructive calls on a person who sees the exact tool and arguments, not a summary. Approve the call, not the plan.',
        'Keep approvals rare. If every run asks, people stop reading and approve everything; tight scopes keep the gate for the calls that matter.',
        'Treat tool results as untrusted data. A ticket or web page the agent reads may contain text written to look like an instruction; scopes and approvals limit what such text can achieve (see the Prompt Studio for delimiting).',
      ],
    },
    { type: 'heading', text: 'Workflows, agents and state' },
    {
      type: 'p',
      text: 'Not every automation needs an agent. Anthropic’s “Building effective agents” (2024) draws the line usefully: a **workflow** runs the model through code paths you wrote in advance (classify, then route, then draft); an **agent** lets the model choose its own next step. Workflows are cheaper, faster and easier to test, so prefer them when the steps are known. Either way, the conversation history is the agent’s working memory, and it is resent every turn. Keep durable state (which refunds were issued, which approvals were given) in your own store, keyed by run, so a crashed run can be resumed or audited without asking the model what it did.',
    },
    { type: 'heading', text: 'Trace every run' },
    {
      type: 'code',
      title: 'A run as spans',
      code: `invoke_agent support-agent              run_8f3c   12.6s  ok
  chat  finish_reason=tool_use                     0.9s
  execute_tool get_customer                        0.1s   ok
  chat  finish_reason=tool_use                     0.8s
  execute_tool refund_invoice  toolu_01HX         10.0s   error TimeoutError
  chat  finish_reason=end_turn                     0.8s`,
    },
    {
      type: 'list',
      items: [
        'One trace per run, one span per model call and per tool execution, with the retries of a tool as child spans.',
        'Record the model and prompt version, the tool name, the `tool_use` id, the arguments (redacted where needed), the result status, the approval decision and who made it, and token counts.',
        'OpenTelemetry’s GenAI semantic conventions name these operations `invoke_agent`, `chat` and `execute_tool`; they are still marked as in development, so pin the version you follow.',
        'Make runs replayable from the trace: when something goes wrong, the first question is always which call did it, with which arguments, and how many times.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'About the model in this building',
      text: 'The labs here use a **rule-based toy model**, not a real LLM. Each task has a small fixed policy: it reaches for any tool whose name matches the request, copies values as a tool result printed them on its first attempt and fixes them from a quoted validation error, and polls a status that is not final with exactly the same call. Real models vary from run to run and are often better at noticing they are stuck, and sometimes worse. The harness, the validation and the provider behaviour are simplified but deterministic; the idempotency model assumes the provider has finished the first request before the retry arrives, which real providers handle with an extra “request in progress” error.',
    },
  ],
  check: [
    {
      question: 'The model sends `{"amount_cents": "49.00"}` to a tool whose schema says integer. What should the harness do?',
      options: [
        'Run it: the backend can convert the string',
        'Refuse to run it and return the validation error to the model as a `tool_result` with `is_error: true`',
        'Throw an exception so the run fails fast',
        'Silently convert it to 4900 and run it',
      ],
      answer: 1,
      explanation: 'Validation stops the bad call before it has a side effect, and returning the error lets the model correct itself on the next turn. Running it relies on the backend guessing right (here `parseInt` gives 49 cents), throwing kills the run, and silent conversion guesses the unit for the model.',
    },
    {
      question: 'An agent polls `get_deploy` with the same arguments. Which loop detector stops a stuck deploy without stopping a slow healthy one?',
      options: [
        'Stop after 3 calls to the same tool',
        'Stop after 3 calls with the same tool and arguments',
        'Stop after 3 calls with the same tool, arguments and result',
        'No detector; rely on `max_steps`',
      ],
      answer: 2,
      explanation: 'A healthy deploy returns different results (`building 35%`, `building 80%`), so only identical results signal a loop. Counting calls alone stops progress, and `max_steps` alone stops the stuck run only after the whole budget is spent.',
    },
    {
      question: 'A `refund_invoice` call times out after 10 s and the executor retries. What makes the retry safe?',
      options: [
        'A longer timeout',
        'A system prompt rule against refunding twice',
        'Human approval before the call',
        'The same idempotency key on every attempt, so the provider replays the first result',
      ],
      answer: 3,
      explanation: 'The first attempt may have succeeded with only the response lost. A longer timeout narrows the window, a prompt cannot reach the executor, and approval gates the decision but not the retries. An idempotency key lets the server recognise the repeat.',
    },
    {
      question: 'A how-to question about API keys is sent with all seven tools, including `rotate_api_key`. What is the best control?',
      options: [
        'Send that kind of request only the read-only `search_docs` tool',
        'Tell the model in the system prompt not to rotate keys unless asked',
        'Rely on the approval gate to deny it',
        'Lower the temperature',
      ],
      answer: 0,
      explanation: 'Least privilege removes the risk instead of catching it: a tool that is not offered cannot be called. A prompt rule is a hint, and the approval gate works but interrupts a person for something that should never have been possible.',
    },
  ],
};
