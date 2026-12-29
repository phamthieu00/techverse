import { answerTo, cutTo, tokensIn, tokensOf, type Message } from './answers';
import type { HttpReply, HttpRequest } from './machine';
import { mean } from './scheduler';
import type { Adapter, VllmServer } from './vllm';

/** The web side of the server: an API in the shape many clients know, with the errors of the real one. */

/** Seconds since 1970. The clock of the lab shows local time, seven hours ahead. */
export const epoch = (now: number): number => Math.floor(now / 1000) - 25_200;

export const json = (status: number, value: unknown): HttpReply => ({ status, type: 'application/json', body: JSON.stringify(value) });
const problem = (status: number, type: string, message: string, param: string | null = null): HttpReply => json(status, { error: { message, type, param, code: status } });

const GUARDED = /^\/v[12]\b/;
/** How long a client of the lab waits before it gives up. */
const PATIENCE_MS = 600_000;

export function handleVllm(server: VllmServer, request: HttpRequest): HttpReply {
  const reply = answer(server, request);
  server.access(`${request.from}:${40_000 + ((server.served.length * 37 + server.api.pid) % 20_000)} - "${request.method} ${request.path} HTTP/1.1" ${reply.status} ${STATUS[reply.status] ?? ''}`.trimEnd());
  if (reply.status >= 400) server.refused.set(reply.status, (server.refused.get(reply.status) ?? 0) + 1);
  return reply;
}

export const STATUS: Record<number, string> = { 200: 'OK', 400: 'Bad Request', 401: 'Unauthorized', 404: 'Not Found', 405: 'Method Not Allowed', 415: 'Unsupported Media Type', 500: 'Internal Server Error', 503: 'Service Unavailable' };

function answer(server: VllmServer, request: HttpRequest): HttpReply {
  const { config } = server;
  const path = request.path.split('?')[0];
  if (GUARDED.test(path) && config.keys.length > 0 && !config.keys.some((key) => request.headers.authorization === `Bearer ${key}`)) return json(401, { error: 'Unauthorized' });
  const routes: Record<string, { method: 'GET' | 'POST'; run(): HttpReply }> = {
    '/health': { method: 'GET', run: () => ({ status: 200, type: 'text/plain', body: '' }) },
    '/version': { method: 'GET', run: () => json(200, { version: '0.36.0' }) },
    '/metrics': { method: 'GET', run: () => ({ status: 200, type: 'text/plain; version=1.0.0; charset=utf-8', body: metricsOf(server) }) },
    '/v1/models': { method: 'GET', run: () => json(200, { object: 'list', data: cards(server) }) },
    '/tokenize': { method: 'POST', run: () => withBody(request, (body) => tokenize(server, body)) },
    '/v1/chat/completions': { method: 'POST', run: () => withBody(request, (body) => complete(server, request, body, true)) },
    '/v1/completions': { method: 'POST', run: () => withBody(request, (body) => complete(server, request, body, false)) },
  };
  const route = routes[path];
  if (!route) return json(404, { detail: 'Not Found' });
  return route.method === request.method ? route.run() : json(405, { detail: 'Method Not Allowed' });
}

function withBody(request: HttpRequest, run: (body: Record<string, unknown>) => HttpReply): HttpReply {
  if (!(request.headers['content-type'] ?? '').startsWith('application/json')) return problem(415, 'Unsupported Media Type', "Unsupported Media Type: Only 'application/json' is allowed");
  try {
    const body = JSON.parse(request.body ?? '') as unknown;
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) return run(body as Record<string, unknown>);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return problem(400, 'Bad Request', "[{'type': 'json_invalid', 'loc': ('body', 0), 'msg': 'JSON decode error', 'input': {}}]");
}

function cards({ config, names, machine, maxModelLen, adapters }: VllmServer): object[] {
  const created = epoch(machine.now);
  return [
    ...names.map((id) => ({ id, object: 'model', created, owned_by: 'vllm', root: config.model, parent: null, max_model_len: maxModelLen })),
    ...adapters.map(({ name, path }) => ({ id: name, object: 'model', created, owned_by: 'vllm', root: path, parent: names[0], max_model_len: null })),
  ];
}

/** The adapter a request asks for, `null` for the model itself, or the error for a name that is not served. */
function chosen(server: VllmServer, name: unknown): { adapter: Adapter | null } | HttpReply {
  if (name === undefined || server.names.includes(String(name))) return { adapter: null };
  const adapter = server.adapters.find((entry) => entry.name === name);
  return adapter ? { adapter } : problem(404, 'NotFoundError', `The model \`${String(name)}\` does not exist.`, 'model');
}

function tokenize(server: VllmServer, body: Record<string, unknown>): HttpReply {
  const text = Array.isArray(body.messages) ? null : body.prompt;
  if (text !== null && typeof text !== 'string') return problem(400, 'BadRequestError', "1 validation error: 'prompt' or 'messages' is required", 'prompt');
  const count = text === null ? tokensOf(body.messages as Message[]) : tokensIn(text);
  return json(200, { count, max_model_len: server.maxModelLen });
}

const isMessage = (entry: unknown): entry is Message => typeof entry === 'object' && entry !== null && typeof (entry as Message).role === 'string' && typeof (entry as Message).content === 'string';

function complete(server: VllmServer, request: HttpRequest, body: Record<string, unknown>, chat: boolean): HttpReply {
  const { machine, maxModelLen } = server;
  const at = machine.now;
  const model = chosen(server, body.model);
  if (!('adapter' in model)) return model;
  let messages: Message[];
  if (chat) {
    if (!Array.isArray(body.messages) || body.messages.length === 0 || !body.messages.every(isMessage)) return problem(400, 'Bad Request', "[{'type': 'missing', 'loc': ('body', 'messages'), 'msg': 'A list of messages with role and content is required'}]", 'messages');
    messages = body.messages;
  } else {
    if (typeof body.prompt !== 'string') return problem(400, 'Bad Request', "[{'type': 'missing', 'loc': ('body', 'prompt'), 'msg': 'Field required'}]", 'prompt');
    messages = [{ role: 'user', content: body.prompt }];
  }
  const prompt = chat ? tokensOf(messages) : tokensIn(messages[0].content);
  if (prompt > maxModelLen) {
    return problem(400, 'BadRequestError', `This model's maximum context length is ${maxModelLen} tokens. However, your prompt contains at least ${maxModelLen + 1} input tokens, which exceeds this limit even without any output tokens. Please reduce the length of the input prompt.`, 'input_tokens');
  }
  const temperature = typeof body.temperature === 'number' ? body.temperature : undefined;
  if (temperature !== undefined && temperature < 0) return problem(400, 'BadRequestError', `temperature must be non-negative, got ${temperature}.`, 'temperature');
  const asked = body.max_completion_tokens ?? body.max_tokens;
  if (asked !== undefined && !(Number.isInteger(asked) && (asked as number) >= 1)) return problem(400, 'BadRequestError', `max_tokens must be at least 1, got ${String(asked)}.`, 'max_tokens');
  const setup = server.setup(model.adapter?.name ?? null, temperature);
  const { text, tokens } = answerTo(messages, setup);
  const limit = Math.max(1, Math.min(maxModelLen - prompt, (asked as number | undefined) ?? (chat ? Infinity : 16)));
  // An answer that never ends runs into the limit; the lab writes only its beginning out.
  const output = Math.min(limit, tokens ?? Math.min(limit, 1024));
  const finish = tokens !== null && tokens <= limit ? 'stop' : 'length';
  const content = finish === 'stop' ? text : cutTo(text, output);

  let finished: 'waiting' | 'failed' | { first: number; end: number } = 'waiting';
  const id = server.submit({ prompt, output }, at, (result) => {
    finished = result ? { first: result.firstAt, end: result.endedAt } : 'failed';
  });
  while (finished === 'waiting' && machine.now < at + PATIENCE_MS) machine.session.advance(250);
  const name = model.adapter?.name ?? (typeof body.model === 'string' ? body.model : server.names[0]);
  const stream = body.stream === true;
  const done = finished as 'waiting' | 'failed' | { first: number; end: number };
  const status = typeof done === 'object' ? 200 : 500;
  server.served.push({ at, path: request.path, from: request.from, status, model: name, stream, finish: status === 200 ? finish : 'error' });
  if (typeof done !== 'object') return problem(500, 'InternalServerError', 'EngineCore encountered an issue. See stack trace (above) for the root cause.');
  const common = { id: id ?? '', created: epoch(at), model: name };
  const usage = { prompt_tokens: prompt, total_tokens: prompt + output, completion_tokens: output };
  const timing = { first: done.first - at, total: done.end - at };
  if (!stream) {
    const choice = chat ? { index: 0, message: { role: 'assistant', content }, logprobs: null, finish_reason: finish } : { index: 0, text: content, logprobs: null, finish_reason: finish };
    return { ...json(200, { ...common, object: chat ? 'chat.completion' : 'text_completion', choices: [choice], usage }), timing: { first: timing.total, total: timing.total } };
  }
  const event = (value: object) => `data: ${JSON.stringify({ ...common, object: chat ? 'chat.completion.chunk' : 'text_completion', ...value })}\n\n`;
  const piece = (delta: object, reason: string | null) => event({ choices: [{ index: 0, ...delta, logprobs: null, finish_reason: reason }] });
  const words = content.match(/\s*\S+/g) ?? [];
  const chunks = words.map((word) => piece(chat ? { delta: { content: word } } : { text: word }, null));
  const withUsage = (body.stream_options as { include_usage?: boolean } | undefined)?.include_usage === true;
  return {
    status: 200,
    type: 'text/event-stream; charset=utf-8',
    body: [chat ? piece({ delta: { role: 'assistant', content: '' } }, null) : '', ...chunks, piece(chat ? { delta: { content: '' } } : { text: '' }, finish), withUsage ? event({ choices: [], usage }) : '', 'data: [DONE]\n\n'].join(''),
    timing,
  };
}

function metricsOf(server: VllmServer): string {
  const { engine, plan, names } = server;
  if (!engine || !plan) return '';
  const { totals, finished } = engine;
  const labels = `{engine="0",model_name="${names[0]}"}`;
  const value = (number: number) => (Number.isInteger(number) ? number.toFixed(1) : String(Number(number.toPrecision(6))));
  const plainMetric = (name: string, type: 'gauge' | 'counter', help: string, number: number) => `# HELP vllm:${name} ${help}\n# TYPE vllm:${name} ${type}\nvllm:${name}${labels} ${value(number)}\n`;
  const histogram = (name: string, help: string, bounds: readonly number[], numbers: readonly number[]) =>
    [
      `# HELP vllm:${name} ${help}`,
      `# TYPE vllm:${name} histogram`,
      ...[...bounds, Infinity].map((bound) => `vllm:${name}_bucket{engine="0",le="${bound === Infinity ? '+Inf' : value(bound)}",model_name="${names[0]}"} ${value(numbers.filter((number) => number <= bound).length)}`),
      `vllm:${name}_count${labels} ${value(numbers.length)}`,
      `vllm:${name}_sum${labels} ${value(mean(numbers) * numbers.length)}`,
      '',
    ].join('\n');
  const seconds = (pick: (entry: (typeof finished)[number]) => number) => finished.map((entry) => pick(entry) / 1000);
  return [
    plainMetric('num_requests_running', 'gauge', 'Number of requests in model execution batches.', engine.running.length),
    plainMetric('num_requests_waiting', 'gauge', 'Number of requests waiting to be processed.', engine.waiting.length),
    plainMetric('kv_cache_usage_perc', 'gauge', 'KV-cache usage. 1 means 100 percent usage.', engine.used / plan.tokens),
    plainMetric('prefix_cache_queries_total', 'counter', 'Prefix cache queries, in terms of number of queried tokens.', totals.prefixQueries),
    plainMetric('prefix_cache_hits_total', 'counter', 'Prefix cache hits, in terms of number of cached tokens.', totals.prefixHits),
    plainMetric('num_preemptions_total', 'counter', 'Cumulative number of preemption from the engine.', totals.preemptions),
    plainMetric('prompt_tokens_total', 'counter', 'Number of prefill tokens processed.', totals.prompt),
    plainMetric('generation_tokens_total', 'counter', 'Number of generation tokens processed.', totals.generated),
    plainMetric('request_success_total', 'counter', 'Count of successfully processed requests.', totals.finished),
    histogram('time_to_first_token_seconds', 'Histogram of time to first token in seconds.', [0.1, 0.25, 0.5, 1, 2.5, 5, 10], seconds((entry) => entry.firstAt - entry.arrived)),
    histogram('e2e_request_latency_seconds', 'Histogram of e2e request latency in seconds.', [1, 2.5, 5, 10, 20, 40, 60], seconds((entry) => entry.endedAt - entry.arrived)),
  ].join('');
}
