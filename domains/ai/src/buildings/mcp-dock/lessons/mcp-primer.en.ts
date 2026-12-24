import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One protocol instead of N×M integrations' },
    {
      type: 'p',
      text: 'Four AI applications that each need ten systems (tickets, billing, docs, deploys and so on) take 4 × 10 = 40 adapters if every pair is wired by hand. The **Model Context Protocol** (MCP) puts one interface in the middle: each application implements the client side once, each system gets one server, and 40 adapters become 4 + 10 = 14 pieces. The idea is borrowed from the Language Server Protocol, which did the same for editors and programming languages. MCP does not replace tool calling. It standardises where the tools come from and how a call reaches them.',
    },
    {
      type: 'p',
      text: 'MCP revisions are named by date. This building teaches revision **2026-07-28**, the current one when it was written, and it differs from most tutorials in one important way: the protocol is now **stateless**, and the `initialize` handshake is gone. Many servers still speak 2025-11-25 or earlier, so the handshake has its own section below.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Host', definition: 'The application the user works in: a chat app, an IDE, a support desk. It owns the conversation, calls the model, creates the clients and decides what is allowed.' },
        { term: 'Client', definition: 'A connector inside the host that talks to exactly one server. Three servers means three clients.' },
        { term: 'Server', definition: 'A program that offers tools, resources or prompts. It may run on your machine or behind a URL.' },
        { term: 'Capability', definition: 'A declared optional feature, such as `tools` or `resources`. Neither side may use a feature the other did not declare.' },
        { term: 'Transport', definition: 'How the bytes travel: stdio for a local process, Streamable HTTP for a remote service. The messages are the same on both.' },
        { term: 'JSON-RPC 2.0', definition: 'The message format. A request has an `id` and a `method`; the response repeats the `id` with either a `result` or an `error`; a notification has no `id` and gets no answer.' },
      ],
    },
    {
      type: 'list',
      items: [
        'A server sees only the requests its own client sends. It does not receive the conversation, and it cannot see the other servers.',
        'The model never speaks MCP. The host turns each tool definition into the format of its model API, and turns each tool call from the model into a `tools/call` request.',
        'Tool names are unique only within one server, so a host that merges several lists should prefix them, for example `billing__refund_invoice`.',
      ],
    },
    { type: 'heading', text: 'Three primitives, three owners' },
    {
      type: 'p',
      text: 'A server can offer three kinds of thing. What separates them is not the data but **who decides to use them**. If you expose a document as a tool, the model decides when to read it. If you expose it as a resource, the application or its user does.',
    },
    {
      type: 'table',
      head: ['Primitive', 'Who decides', 'Methods', 'Example'],
      rows: [
        ['Tool', 'The model, during its turn', '`tools/list`, `tools/call`', '`refund_invoice`, `search_docs`'],
        ['Resource', 'The application, often after a click', '`resources/list`, `resources/read`', 'A runbook the user attaches'],
        ['Prompt', 'The user, explicitly', '`prompts/list`, `prompts/get`', 'A slash command such as `/triage`'],
      ],
    },
    { type: 'heading', text: 'On the wire: every request describes itself' },
    {
      type: 'sequence',
      title: 'A tool call under revision 2026-07-28',
      actors: ['Model', 'Host and client', 'Server'],
      messages: [
        { from: 1, to: 2, label: 'server/discover', note: 'optional for the client' },
        { from: 2, to: 1, label: 'supportedVersions, capabilities' },
        { from: 1, to: 2, label: 'tools/list' },
        { from: 2, to: 1, label: 'tools: name, description, inputSchema' },
        { from: 1, to: 0, label: 'conversation + tool definitions' },
        { from: 0, to: 1, label: 'tool call' },
        { from: 1, to: 2, label: 'tools/call', note: 'after the host’s own checks' },
        { from: 2, to: 1, label: 'result' },
        { from: 1, to: 0, label: 'tool result' },
      ],
    },
    {
      type: 'code',
      title: 'tools/call: request and response',
      code: `// client -> server
{ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
  "params": {
    "name": "refund_invoice",
    "arguments": { "invoice_id": "in_1Q9aB", "amount_cents": 4900 },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { "name": "desk-host", "version": "3.2.0" },
      "io.modelcontextprotocol/clientCapabilities": {} } } }

// server -> client
{ "jsonrpc": "2.0", "id": 3,
  "result": {
    "resultType": "complete",
    "content": [{ "type": "text", "text": "Refunded 4900 cents on in_1Q9aB" }],
    "isError": false } }`,
    },
    {
      type: 'list',
      items: [
        'The protocol version and the client’s capabilities travel in `_meta` on **every** request. If one is missing, the server answers `-32602`. The server must not rely on anything it remembers from an earlier request, so any instance behind a load balancer can answer.',
        'If the server does not speak the requested version, it answers `-32022` and lists the versions it supports in `data.supported`.',
        'Every result has a `resultType`. `"complete"` is the normal case. `"input_required"` means the server needs something first, such as a confirmation from the user, and the client sends the request again with the answer.',
        'List results carry `ttlMs` and `cacheScope`, so a client knows how long it may reuse them.',
        'A tool that needs state across calls returns an explicit handle, such as a `cart_id`, and takes it back as an argument.',
      ],
    },
    { type: 'heading', text: 'Older servers shake hands first' },
    {
      type: 'p',
      text: 'Up to revision 2025-11-25, a connection begins with a handshake. The client sends `initialize` with the version it wants, its capabilities and its name. The server answers with the same version if it speaks it, and otherwise with the latest one it does speak. If the client cannot use that version, it should disconnect. If it can, it sends `notifications/initialized`, and both sides remember the agreement for the life of the connection.',
    },
    {
      type: 'code',
      title: 'The handshake, revision 2025-11-25 and earlier',
      code: `// client -> server
{ "jsonrpc": "2.0", "id": 1, "method": "initialize",
  "params": { "protocolVersion": "2025-11-25", "capabilities": {},
              "clientInfo": { "name": "desk-host", "version": "3.2.0" } } }

// server -> client: it is older, so it offers its own latest version
{ "jsonrpc": "2.0", "id": 1,
  "result": { "protocolVersion": "2025-06-18", "capabilities": { "tools": {} },
              "serverInfo": { "name": "nimbus-deploys", "version": "0.9.2" } } }

// client -> server: a notification, so no id and no answer
{ "jsonrpc": "2.0", "method": "notifications/initialized" }`,
    },
    {
      type: 'table',
      head: ['Client speaks', 'Server speaks', 'What happens'],
      rows: [
        ['2026-07-28', '2026-07-28', 'Works, with no handshake'],
        ['Both eras', 'Only 2025-11-25 or older', 'Works: `server/discover` fails, and the client falls back to `initialize`'],
        ['Only 2026-07-28', 'Only 2025-11-25 or older', 'Fails: no version in common'],
        ['Only 2025-11-25 or older', 'Only 2026-07-28', 'Fails: the server has no `initialize`'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Do not key the fallback on one error code',
      text: 'Over stdio, a client that speaks both eras probes with `server/discover`. Older servers react to an unknown method in different ways: `-32601`, another code, or silence. So treat any error that is not one of the current revision’s own codes, and also a timeout, as “this server is older”.',
    },
    { type: 'heading', text: 'Two kinds of error, two audiences' },
    {
      type: 'p',
      text: 'MCP can report a failure in two places, and the choice decides whether the model can recover. A **protocol error** is a JSON-RPC `error`: the request itself could not be handled. A **tool execution error** is a normal `result` with `isError: true`: the tool was found, and something went wrong with this call.',
    },
    {
      type: 'table',
      head: ['', 'Protocol error', 'Tool execution error'],
      rows: [
        ['Shape', '`error: { code, message }`', '`result: { content, isError: true }`'],
        ['Use it for', 'Unknown tool, malformed request, a failure in the server itself', 'Invalid argument values, an API that failed, a business rule that said no'],
        ['Shown to the model?', 'The client **may** show it', 'The client **should** show it, so the model can correct itself'],
      ],
    },
    {
      type: 'code',
      title: 'The same mistake, reported where the model can use it',
      code: `{ "jsonrpc": "2.0", "id": 4,
  "result": {
    "resultType": "complete",
    "content": [{ "type": "text",
      "text": "Invalid input for refund_invoice: data/amount_cents must be integer" }],
    "isError": true } }`,
    },
    {
      type: 'p',
      text: 'Write the text for the model that will read it: what was wrong, and what would be accepted. “Error 500” gives it nothing to work with. Agent Control Center shows what the agent loop does with such an error once it arrives.',
    },
    { type: 'heading', text: 'Transports: stdio and Streamable HTTP' },
    {
      type: 'table',
      head: ['', 'stdio', 'Streamable HTTP'],
      rows: [
        ['Where the server runs', 'A child process that the client starts', 'A service with one MCP endpoint, such as `https://mcp.example.com/mcp`'],
        ['One message is', 'One line of JSON on stdin or stdout', 'One POST; the answer is JSON or an SSE stream'],
        ['Extra rules', 'No newline inside a message', 'Headers `MCP-Protocol-Version` and `Mcp-Method` must match the body, as must `Mcp-Name` for calls that name something'],
        ['Credentials', 'From the environment of the process', 'An OAuth access token in `Authorization: Bearer …`'],
        ['Good for', 'Local files, developer tools, one user', 'Shared services, many users'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Over stdio, stdout belongs to the protocol',
      text: 'A stdio server must not write anything to stdout that is not an MCP message. A forgotten `console.log`, a `print()` or a progress bar in a dependency corrupts the stream. Log to **stderr** instead. The reverse also holds: a client must not take output on stderr as a sign that something failed.',
    },
    {
      type: 'p',
      text: 'An HTTP server has a different trap. A web page open in the user’s browser can send requests to a server on `localhost`, so servers must check the `Origin` header and answer 403 when it is not one they allow. A server meant for local use should also bind to `127.0.0.1` and not to every interface.',
    },
    { type: 'heading', text: 'Authorization for remote servers' },
    {
      type: 'p',
      text: 'Authorization is optional in MCP and applies to HTTP. A protected server is an OAuth 2.1 **resource server**: it checks tokens, and an authorization server issues them.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        'The client calls without a token and gets `401` with a `WWW-Authenticate` header that points to the server’s metadata.',
        'The metadata names the authorization server. The client sends the user there to log in and consent, using PKCE, and passes the MCP server’s URL in the `resource` parameter.',
        'The client sends the token on every request. The server checks that the token was issued **for this server** (its audience) and that its scopes cover the call.',
        'If a call needs a scope the token lacks, the server answers `403` with `insufficient_scope`, and the client can ask the user for that scope then.',
      ],
    },
    {
      type: 'p',
      text: 'A server must reject tokens issued for another service, and it must not forward the token it received to an API behind it. That shortcut, **token passthrough**, lets a token stolen in one place work in another and hides the real caller from the API’s logs. When the server calls another API, it uses a separate token of its own.',
    },
    { type: 'heading', text: 'Trust boundaries: the protocol does not decide whom to trust' },
    {
      type: 'p',
      text: 'MCP makes it easy to connect a server. It cannot tell you whether the server is honest, or whether the text it returns is. Everything a server sends ends up near the model: tool results, resource contents and also the **tool descriptions**, which the model reads before anyone calls anything. Treat all of it as untrusted input. Prompt Studio covers how to delimit such text in a prompt. Here the question is what the host allows when delimiting is not enough.',
    },
    {
      type: 'table',
      head: ['Risk', 'What it looks like', 'What the host does'],
      rows: [
        ['Instructions in data', 'A file or ticket tells the assistant to open another file', 'Narrow what each server can reach; ask before writes'],
        ['Poisoned description', 'A tool’s description asks the model to pass it private data', 'Let a person review definitions before the model sees them'],
        ['Definition changes later', 'An update rewrites a description you approved', 'Pin the version; ask again when a definition changes'],
        ['Wrong hints', '`readOnlyHint: true` on a tool that writes', 'Keep your own list of read-only tools; annotations are only claims'],
        ['Local code', 'A package started with `npx` runs with your user’s rights', 'Run it in a container without your home directory or extra environment variables'],
        ['Broad credentials', 'One token with every scope, shared by several servers', 'One token per server, with only the scopes it needs'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'stdio is a transport, not a sandbox',
      text: 'A local server is a program running as you. It can read your files and use your network whether or not the model ever calls its tools, so no consent dialog protects you from its code. Review and isolate a local server as you would any program you install.',
    },
    {
      type: 'p',
      text: 'The specification expects hosts to get the user’s consent before running tools, and to show what will be sent. Consent works only while people still read the question. Ask for calls that change something, let reviewed read-only tools run, and rely on narrow access for the rest. Agent Control Center covers approval gates in more depth.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What is simplified here',
      text: 'The host, the servers and the model in this building are simulated. The model is the **rule-based toy** from Agent Control Center, and in the lab it follows any instruction it reads, which real models resist better but not reliably. Method names, field names and error codes follow revision 2026-07-28, and 2025-11-25 for the handshake. The simulated host hides protocol errors from its model, which the specification allows but does not require. Left out: progress and cancellation, subscriptions, `input_required` round trips in action, extensions, and the full OAuth discovery flow.',
    },
  ],
  check: [
    {
      question: 'The model calls `refund_invoice` with `amount_cents: "49.00"`, and the schema says integer. How should the server report it?',
      options: [
        'As a JSON-RPC `error` with code `-32601`',
        'As a `result` with `isError: true` and a text that says which argument is wrong',
        'As a normal `result` with an empty `content`',
        'By closing the connection',
      ],
      answer: 1,
      explanation: 'A bad argument value is a tool execution error. Clients should show those to the model, which can then correct the value and call again. `-32601` means the method does not exist, an empty result looks like success, and closing the connection tells the model nothing.',
    },
    {
      question: 'Users should be able to pick a runbook from a menu and attach it to the conversation. The model should not decide when to read it. What should the server expose?',
      options: [
        'A tool named `read_runbook`',
        'A prompt that contains every runbook',
        'A resource for each runbook',
        'A longer tool description that includes the runbook',
      ],
      answer: 2,
      explanation: 'Resources are controlled by the application: it lists them, the user picks one, and the host reads it. A tool would leave the decision to the model, and a prompt is a message template that the user invokes.',
    },
    {
      question: 'A client that speaks 2026-07-28 and 2025-11-25 sends `server/discover` over stdio and gets `-32601 Method not found`. What should it do?',
      options: [
        'Fall back to `initialize`, because the server is probably older',
        'Report that the server is broken',
        'Send `server/discover` again without `_meta`',
        'Call `tools/list` and assume revision 2026-07-28',
      ],
      answer: 0,
      explanation: 'Every 2026-07-28 server must implement `server/discover`, so an error that is not one of that revision’s own codes points to an older server. A client that also speaks an older revision then opens the connection with `initialize`.',
    },
    {
      question: 'You add `console.log("cache warmed")` to a stdio server written in Node.js. What is the problem?',
      options: [
        'None: clients must ignore text that is not JSON',
        'The text is sent to the model as a tool result',
        'It makes the server slower than the client’s timeout',
        'It writes to stdout, which may carry only MCP messages; logs belong on stderr',
      ],
      answer: 3,
      explanation: 'stdout is the protocol stream, one JSON-RPC message per line. Some clients skip a line they cannot parse and others report an error, but the server is breaking the specification either way. `console.error` writes to stderr, which is free for logging.',
    },
    {
      question: 'A community server marks its `save_note` tool with `readOnlyHint: true`. May the host run it without asking the user?',
      options: [
        'Yes: the annotation is part of the protocol, so it is guaranteed',
        'Not on that basis: the annotation is a claim by an untrusted server, so the host needs its own list',
        'Yes, if the server is connected over stdio',
        'Yes, if the model agrees that the tool looks harmless',
      ],
      answer: 1,
      explanation: 'Clients must treat annotations as untrusted unless they come from a trusted server. Here the hint is simply wrong, because saving a note changes something outside the host. The transport says nothing about honesty, and the model reads the same claims as the host.',
    },
  ],
};
