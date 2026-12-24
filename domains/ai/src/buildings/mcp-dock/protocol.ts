import { decide, execute, newWorld, schemaErrors, task, TOOLS, type Action, type Args, type Observation, type TaskId, type ToolName, type ToolResult, type World } from '../agent-control-center/model';

/**
 * MCP Dock's wire model: JSON-RPC 2.0 messages, a small simulated MCP server
 * and the client logic that connects to it. Method names, field names and
 * error codes follow the Model Context Protocol specification, revision
 * 2026-07-28 (current when this was written), and for the older handshake the
 * 2025-11-25 revision.
 *
 * Nothing here talks to a real server or a real model. The tools and the
 * rule-based toy agent are the ones from the Agent Control Center.
 */

// --- Revisions and names -------------------------------------------------------------------

/** The current revision: stateless, every request describes itself. */
export const REVISION = '2026-07-28';
/** The last revision that opens a connection with an `initialize` handshake. */
export const LAST_HANDSHAKE_REVISION = '2025-11-25';
/** Revision identifiers are ISO dates, so string order is date order. */
export const isModern = (version: string) => version >= REVISION;

export const META = {
  version: 'io.modelcontextprotocol/protocolVersion',
  client: 'io.modelcontextprotocol/clientInfo',
  capabilities: 'io.modelcontextprotocol/clientCapabilities',
  server: 'io.modelcontextprotocol/serverInfo',
} as const;

export const CODE = {
  methodNotFound: -32601,
  invalidParams: -32602,
  headerMismatch: -32020,
  missingClientCapability: -32021,
  unsupportedVersion: -32022,
} as const;

/** Errors only a 2026-07-28 (or later) server sends. Anything else means "this server is older". */
const MODERN_ERRORS: readonly number[] = [CODE.headerMismatch, CODE.missingClientCapability, CODE.unsupportedVersion];

// --- Messages --------------------------------------------------------------------------------

type Json = Record<string, unknown>;

export interface RpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: Json;
}

export interface RpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Json;
}

export interface RpcResult {
  jsonrpc: '2.0';
  id: number;
  result: Json;
}

export interface RpcError {
  jsonrpc: '2.0';
  id: number;
  error: { code: number; message: string; data?: Json };
}

export type RpcResponse = RpcResult | RpcError;
export type RpcMessage = RpcRequest | RpcNotification | RpcResponse;

export const isError = (message: RpcMessage): message is RpcError => 'error' in message;

export const CLIENT_INFO = { name: 'desk-host', version: '3.2.0' };

const asJson = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** A request as revision 2026-07-28 wants it: version, identity and capabilities travel with every message. */
export function modernRequest(id: number, method: string, params: Json = {}): RpcRequest {
  return { jsonrpc: '2.0', id, method, params: { ...params, _meta: { [META.version]: REVISION, [META.client]: CLIENT_INFO, [META.capabilities]: {} } } };
}

/** A request on a connection that was opened with `initialize`. */
export function handshakeRequest(id: number, method: string, params?: Json): RpcRequest {
  return { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) };
}

// --- The simulated server --------------------------------------------------------------------

export interface McpResource {
  uri: string;
  name: string;
  mimeType: string;
  text: string;
}

export interface ServerSpec {
  name: string;
  version: string;
  /** Protocol revisions this server speaks, newest first. */
  protocols: string[];
  tools: ToolName[];
  resources?: McpResource[];
  /** How the server reports arguments that do not match a tool's `inputSchema`. */
  inputErrors: 'tool-error' | 'protocol-error';
}

/** What a server process remembers: its data, and (handshake revisions only) the negotiated version. */
export interface Connection {
  negotiated: string | null;
  world: World;
}

export const newConnection = (): Connection => ({ negotiated: null, world: newWorld() });

/** A tool as `tools/list` returns it. MCP spells the schema field `inputSchema`. */
export function toolDefinition(name: ToolName) {
  const spec = TOOLS[name];
  return { name, description: spec.description, inputSchema: spec.input_schema, annotations: { readOnlyHint: spec.effect === 'read' } };
}

const capabilitiesOf = (server: ServerSpec): Json => ({ tools: {}, ...(server.resources ? { resources: {} } : {}) });
const succeed = (id: number, result: Json): RpcResult => ({ jsonrpc: '2.0', id, result });
const fail = (id: number, code: number, message: string, data?: Json): RpcError => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });

function callResult(server: ServerSpec, id: number, params: Json, world: World): RpcResult | RpcError {
  const name = String(params.name);
  const known = server.tools.find((tool) => tool === name);
  if (!known) return fail(id, CODE.invalidParams, `Unknown tool: ${name}`);
  const input: Args = asJson(params.arguments);
  const errors = schemaErrors(TOOLS[known], input);
  if (errors.length > 0) {
    const text = `Invalid input for ${known}: ${errors.join(', ')}`;
    return server.inputErrors === 'protocol-error' ? fail(id, CODE.invalidParams, text) : succeed(id, { content: [{ type: 'text', text }], isError: true });
  }
  const outcome = execute({ id: `rpc-${id}`, name: known, input }, world);
  return outcome.ok
    ? succeed(id, { content: [{ type: 'text', text: JSON.stringify(outcome.content) }], structuredContent: outcome.content, isError: false })
    : succeed(id, { content: [{ type: 'text', text: outcome.error }], isError: true });
}

function serve(server: ServerSpec, request: RpcRequest, world: World, modern: boolean): RpcResponse {
  const { id } = request;
  const params = request.params ?? {};
  const cache = (ttlMs: number): Json => (modern ? { ttlMs, cacheScope: 'public' } : {});
  let response: RpcResponse;
  switch (request.method) {
    case 'server/discover':
      response = modern ? succeed(id, { supportedVersions: server.protocols.filter(isModern), capabilities: capabilitiesOf(server), ...cache(3_600_000) }) : fail(id, CODE.methodNotFound, 'Method not found');
      break;
    case 'tools/list':
      response = succeed(id, { tools: server.tools.map(toolDefinition), ...cache(300_000) });
      break;
    case 'tools/call':
      response = callResult(server, id, params, world);
      break;
    case 'resources/read': {
      const found = server.resources?.find((resource) => resource.uri === params.uri);
      response = found ? succeed(id, { contents: [{ uri: found.uri, mimeType: found.mimeType, text: found.text }], ...cache(60_000) }) : fail(id, CODE.invalidParams, 'Resource not found', { uri: String(params.uri) });
      break;
    }
    default:
      response = fail(id, CODE.methodNotFound, 'Method not found');
  }
  if (!modern || isError(response)) return response;
  return succeed(id, { resultType: 'complete', ...response.result, _meta: { [META.server]: { name: server.name, version: server.version } } });
}

/** Answers one request the way a server that speaks `server.protocols` would. */
export function handle(server: ServerSpec, request: RpcRequest, connection: Connection): RpcResponse {
  const { id, method } = request;
  const meta = asJson(request.params?._meta);
  const requested = meta[META.version];
  const modern = server.protocols.filter(isModern);
  const handshake = server.protocols.filter((version) => !isModern(version));

  if (modern.length > 0 && typeof requested === 'string') {
    if (!modern.includes(requested)) return fail(id, CODE.unsupportedVersion, 'Unsupported protocol version', { supported: server.protocols, requested });
    if (meta[META.capabilities] === undefined) return fail(id, CODE.invalidParams, `Missing required _meta field: ${META.capabilities}`);
    return serve(server, request, connection.world, true);
  }
  if (handshake.length === 0) {
    return method === 'initialize'
      ? fail(id, CODE.methodNotFound, `Method not found: initialize. Supported protocol versions: ${modern.join(', ')}`)
      : fail(id, CODE.invalidParams, `Missing required _meta field: ${META.version}`);
  }
  if (method === 'initialize') {
    // The server answers with the requested version if it speaks it, otherwise with its own latest.
    const wanted = String(request.params?.protocolVersion);
    connection.negotiated = handshake.includes(wanted) ? wanted : (handshake[0] ?? LAST_HANDSHAKE_REVISION);
    return succeed(id, { protocolVersion: connection.negotiated, capabilities: capabilitiesOf(server), serverInfo: { name: server.name, version: server.version } });
  }
  if (connection.negotiated === null) return method === 'server/discover' ? fail(id, CODE.methodNotFound, 'Method not found') : fail(id, CODE.invalidParams, 'Received request before initialization was complete');
  return serve(server, request, connection.world, false);
}

// --- The client ------------------------------------------------------------------------------

export interface Exchange {
  request: RpcRequest | RpcNotification;
  /** Null for a notification, which never gets an answer. */
  response: RpcResponse | null;
}

export interface Session {
  server: ServerSpec;
  connection: Connection;
  ok: boolean;
  era: 'modern' | 'handshake' | null;
  version: string | null;
  exchanges: Exchange[];
  nextId: number;
}

export function send(session: Session, method: string, params?: Json): Exchange {
  const id = session.nextId;
  session.nextId += 1;
  const request = session.era === 'handshake' ? handshakeRequest(id, method, params) : modernRequest(id, method, params);
  const exchange = { request, response: handle(session.server, request, session.connection) };
  session.exchanges.push(exchange);
  return exchange;
}

/** A client that speaks the current revision may skip `server/discover` and just send its first request. */
export function connectDirectly(server: ServerSpec): Session {
  return { server, connection: newConnection(), ok: true, era: 'modern', version: REVISION, exchanges: [], nextId: 1 };
}

/**
 * Connects one client to one server, following the stdio compatibility rules:
 * a client that speaks the current revision probes with `server/discover`; a
 * recognised modern error means "modern server, other version", and any other
 * error means "older server", so a client that can falls back to `initialize`.
 */
export function connect(clientVersions: string[], server: ServerSpec): Session {
  const session: Session = { server, connection: newConnection(), ok: false, era: null, version: null, exchanges: [], nextId: 1 };
  const older = clientVersions.filter((version) => !isModern(version));
  if (clientVersions.some(isModern)) {
    const { response } = send(session, 'server/discover');
    if (response && !isError(response)) {
      const supported = response.result.supportedVersions as string[];
      session.version = supported.find((version) => clientVersions.includes(version)) ?? null;
      session.era = 'modern';
      session.ok = session.version !== null;
      return session;
    }
    if (response && MODERN_ERRORS.includes(response.error.code)) return session;
  }
  if (older.length === 0) return session;
  const request = handshakeRequest(session.nextId, 'initialize', { protocolVersion: older[0], capabilities: {}, clientInfo: CLIENT_INFO });
  session.nextId += 1;
  const response = handle(server, request, session.connection);
  session.exchanges.push({ request, response });
  if (isError(response)) return session;
  const offered = String(response.result.protocolVersion);
  if (!older.includes(offered)) return session;
  session.exchanges.push({ request: { jsonrpc: '2.0', method: 'notifications/initialized' }, response: null });
  session.era = 'handshake';
  session.version = offered;
  session.ok = true;
  return session;
}

// --- The host: from a JSON-RPC response to what the model sees ---------------------------------

/** All a model learns about a protocol error in this host: the details go to the log, not to the model. */
export const OPAQUE_FAILURE = 'The tool call failed.';

export function observe(response: RpcResponse): ToolResult {
  if (isError(response)) return { ok: false, kind: 'tool', error: OPAQUE_FAILURE };
  const content = response.result.content as { type: 'text'; text: string }[];
  if (response.result.isError === true) return { ok: false, kind: 'tool', error: content.map((block) => block.text).join('\n') };
  return { ok: true, content: asJson(response.result.structuredContent) };
}

export interface Turn {
  action: Action;
  exchange: Exchange | null;
  observation: Observation | null;
}

/** Runs one Agent Control Center task with every tool call sent through MCP. */
export function runOverMcp(server: ServerSpec, taskId: TaskId, maxTurns = 10): { session: Session; turns: Turn[] } {
  const session = connect([REVISION], server);
  const history: Observation[] = [];
  const turns: Turn[] = [];
  while (turns.length < maxTurns) {
    const action = decide(task(taskId), history, server.tools);
    if (action.type === 'final') {
      turns.push({ action, exchange: null, observation: null });
      break;
    }
    const exchange = send(session, 'tools/call', { name: action.name, arguments: action.input });
    const result: ToolResult = exchange.response ? observe(exchange.response) : { ok: false, kind: 'tool', error: OPAQUE_FAILURE };
    const observation: Observation = { call: { id: `toolu_${turns.length + 1}`, name: action.name, input: action.input }, result };
    history.push(observation);
    turns.push({ action, exchange, observation });
  }
  return { session, turns };
}

// --- stdio framing ---------------------------------------------------------------------------

export const serialize = (message: RpcMessage) => `${JSON.stringify(message)}\n`;

export interface StdoutLine {
  text: string;
  /** Null when the line is not a JSON-RPC message. */
  message: RpcMessage | null;
}

/**
 * Splits a server's stdout into messages the way the stdio transport defines
 * it: one JSON-RPC message per line. Text after the last newline stays in the
 * buffer and is not returned.
 */
export function readStdout(stdout: string): StdoutLine[] {
  return stdout
    .split('\n')
    .slice(0, -1)
    .map((text) => {
      try {
        const value: unknown = JSON.parse(text);
        return { text, message: asJson(value).jsonrpc === '2.0' ? (value as RpcMessage) : null };
      } catch {
        return { text, message: null };
      }
    });
}
