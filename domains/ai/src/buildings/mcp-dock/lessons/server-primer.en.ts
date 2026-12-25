import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The other side of the dock' },
    {
      type: 'p',
      text: 'The first lesson of this building looked at MCP from the host: which servers may dock, and how far to trust them. Now you are the one who builds the server, and it is remote: many users, other people’s hosts, a real API behind it. Two readers will judge your work. A **model** reads your tool names, descriptions, results and errors, plus the server’s `instructions` if the host passes them on, and has little else to go by. A **security reviewer** reads which tokens you accept and whose data you hand out. All names and rules below follow revision 2026-07-28 of the specification.',
    },
    { type: 'heading', text: 'Few tools, cut along tasks' },
    {
      type: 'p',
      text: 'The fastest way to a server is to generate one tool for each endpoint of the API. It is also the most common mistake. An API is cut for programmers, who read the documentation once and then combine calls in code. Unless the host loads definitions on demand, a model reads all of them again on every request, and has to guess the combination each time. Forty definitions cost thousands of tokens before the user has said a word, and when three tools sound alike, sooner or later the wrong one is called.',
    },
    {
      type: 'table',
      head: ['Decision', 'Weak', 'Better'],
      rows: [
        ['Cut', '`patch_order`, `create_refund`, `create_shipment_event`', '`orders_cancel`, which does all three in the right order'],
        ['Name', '`cancel`', '`orders_cancel`: a prefix keeps it apart from the tools of other servers'],
        ['Description', '“Cancels an order.”', '“Cancel an order that has not shipped yet. Starts the refund. Cannot be undone. For shipped orders use orders_start_return.”'],
        ['Parameter', '`user: string`', '`customer_id: string`, with the pattern and an example'],
        ['Reach', '`call_api(method, path, body)`', 'no such tool: one approval would cover everything, and no schema could check it'],
      ],
    },
    {
      type: 'code',
      title: 'One tool from tools/list',
      code: `{
  "name": "orders_list_open",
  "title": "Open orders",
  "description": "List the open orders of the signed-in customer, newest first. Returns at most 100 per call. If next_cursor is present, call again with it to get the rest.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "cursor": { "type": "string", "description": "next_cursor of the previous result" }
    },
    "additionalProperties": false
  },
  "outputSchema": {
    "type": "object",
    "properties": {
      "orders": { "type": "array", "items": {
        "type": "object",
        "properties": {
          "id": { "type": "string" }, "placed_on": { "type": "string" },
          "status": { "type": "string" }, "total_cents": { "type": "integer" } },
        "required": ["id", "placed_on", "status", "total_cents"] } },
      "next_cursor": { "type": "string" }
    },
    "required": ["orders"]
  },
  "annotations": { "readOnlyHint": true, "openWorldHint": false }
}`,
    },
    { type: 'heading', text: 'Results for a reader with a budget' },
    {
      type: 'p',
      text: 'An `outputSchema` is a promise: if you declare one, the server **must** return `structuredContent` that matches it, and clients should check that. For older clients, the specification asks you to put the same JSON into a text block as well. The schema also forces a useful question: which fields does anyone need? Return names and dates, keep internal ids to those that a next call requires, and leave the rest on the server. If the user wants a total, let the server add it up. Models are poor at adding 240 numbers, and every row has to be paid for.',
    },
    {
      type: 'list',
      items: [
        '**Hosts limit long results.** Some cut them. Claude Code, for example, saves a text result of more than 50,000 characters or 25,000 tokens to a file by default, and the model at first sees only the path. Your page size should stay well below what the hosts of your users allow.',
        '**A tool pages its own results.** The `cursor` and `nextCursor` of the protocol exist for the list methods, such as `tools/list` and `resources/list`. For the rows of a tool, define a cursor argument yourself, as above.',
        '**Say when something is missing.** “Showing 100 of 240, pass next_cursor for more” keeps a model from presenting a part as the whole.',
        '**State needs a handle.** The protocol keeps no session. A basket or an export gets an id that the next call passes back. That id is a name and not a permission: check on every call that it belongs to this user, and let it expire.',
      ],
    },
    { type: 'heading', text: 'Errors that tell the model what to do' },
    {
      type: 'p',
      text: 'A failed call is normal, and the text of the error decides what happens next. Report it as a result with `isError: true`, as the first lesson explained, and write three things: what is wrong, what would be accepted, and where to find it. “Something went wrong, please try again” gets exactly what it asks for: the same call again. The opposite extreme, passing on the exception of your API, hands host names and database users to whoever is on the other side and still does not help the model.',
    },
    {
      type: 'code',
      title: 'Three answers to the same mistake',
      code: `Something went wrong. Please try again.
  -> the model repeats the call

ApiError 422 at http://orders-7f9c.internal:8080/v3/orders/1042 (db=orders_rw)
  -> the model learns nothing, an attacker learns a lot

order_id "1042" is not valid. Order ids look like "ord_1042".
Use the id from orders_list_open.
  -> the next call is right`,
    },
    { type: 'heading', text: 'Annotations help honest hosts' },
    {
      type: 'p',
      text: 'Annotations describe the behaviour of a tool so that a host can choose a fitting dialog. Their defaults are cautious: without annotations a tool counts as one that writes, may destroy something, may not be repeated safely and touches the outside world. Set `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint` truthfully, because hosts that trust you will ask less often. But no host is bound by them, and hosts must not rely on them if they do not trust the server. `readOnlyHint: true` protects nobody. What protects is that the tool **cannot** write, because the server uses a credential that only reads.',
    },
    { type: 'heading', text: 'Who is calling, and for whom was the token made?' },
    {
      type: 'sequence',
      title: 'From an address to a token for this server',
      actors: ['Host', 'MCP server', 'Authorization server', 'API'],
      messages: [
        { from: 0, to: 1, label: 'tools/call, no token' },
        { from: 1, to: 0, label: '401, WWW-Authenticate: resource_metadata, scope' },
        { from: 0, to: 1, label: 'GET /.well-known/oauth-protected-resource/orders' },
        { from: 1, to: 0, label: 'resource, authorization_servers' },
        { from: 0, to: 2, label: 'login with PKCE and resource=https://mcp.shop.example/orders', note: 'the user agrees in the browser' },
        { from: 2, to: 0, label: 'access token, aud = that resource' },
        { from: 0, to: 1, label: 'tools/call with the token', note: 'signature, issuer, expiry, audience, scope' },
        { from: 1, to: 3, label: 'API call with a different token', note: 'the client’s token stops at the server' },
      ],
    },
    {
      type: 'p',
      text: 'The login itself is ordinary OAuth, which the Identity Gatehouse in the Security Fortress explains. Three points are special to MCP. The server publishes **protected resource metadata** (RFC 9728), so that a client which knows only an address can find the right login. The client names the server in the **`resource`** parameter (RFC 8707), in the authorization request and again in the token request, and the authorization server writes that name into the token as its audience. And the server **must** check that audience and reject everything else. A valid signature only proves who issued a token. Without the audience check, any token of the company opens your server, including one that was stolen from a neighbour with worse security.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Never pass the token on',
      text: 'Forwarding the received token to the API behind you looks convenient, and MCP forbids it. The API could no longer tell your server from the user, your limits and logs would be bypassed, and to make it work you would have to accept tokens that were made for the API. Get a separate token for the API. If that is a service account, which may read everything, **you** have to compare the owner of each record with the `sub` of the caller, on every call.',
    },
    {
      type: 'p',
      text: 'A server that connects to a third party on behalf of its users can also become a **confused deputy**. Say it is registered at a calendar service with one client id for everybody. The first user agrees, and the calendar remembers that by a cookie. Now an attacker registers a client of their own at your server, with a redirect address they control, and sends the user a link. The calendar sees the known client id, asks nothing, and the authorization code ends up with the attacker. The defence is a consent page of your own, **per user and per client, before** you forward to the third party, plus an exact comparison of the redirect address.',
    },
    { type: 'heading', text: 'Your text is part of somebody’s prompt' },
    {
      type: 'p',
      text: 'Descriptions, results and errors all land in the context of a model that may have other tools at hand: mail, files, a browser. If an attacker can write any of that text, they can try to give orders. Descriptions belong to your code: review them like code, and never build them from customer data. Results are different, because an order note or a review **is** customer data. You cannot make it harmless, but you can return it in its own field, named for what it is, leave it out where nobody asked for it, and keep it from being the only thing between a stranger and a write: `orders_cancel` checks the rights of the caller, whatever the note said.',
    },
    { type: 'heading', text: 'Changing a server that others depend on' },
    {
      type: 'table',
      head: ['Change', 'Who notices', 'How to do it'],
      rows: [
        ['New optional parameter', 'nobody', 'add it with a default that keeps the old behaviour'],
        ['New required parameter, new meaning', 'saved prompts, workflows, code around the tool', 'offer a second tool such as `orders_cancel_v2`, and say in the old description what replaces it'],
        ['Field removed from the result', 'clients that validate against the `outputSchema`', 'the same; adding a field is usually harmless, unless the schema forbids extra ones'],
        ['Another wording in a description', 'every model, at once', 'run your evaluation questions before and after; hosts that pin definitions will ask their users again'],
        ['Tool removed', 'callers get the error for an unknown tool', 'watch the usage in your log until it is near zero'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'A tool definition has no version field in this revision, so versions live in names. A changed list reaches clients through the `ttlMs` of the list or a `list_changed` notification. The lab and the challenge use a rule-based host with assumed token sizes and limits, and they treat signatures as already verified. The token claims and the 401 and 403 answers follow the specification.',
    },
  ],
  check: [
    {
      question: 'Your company’s API has 60 endpoints. What is the best starting point for an MCP server?',
      options: [
        'One tool per endpoint, generated from the API description, so that nothing is missing',
        'A single tool that takes a method and a path, so that definitions stay short',
        'A handful of tools for the tasks users really have, each combining the calls it needs',
        'Sixty tools, but with very short descriptions to save tokens',
      ],
      answer: 2,
      explanation: 'The model has to choose among all these tools, and in many hosts it pays for all definitions on every request. Generated tools push the combination of calls onto it, and a generic tool cannot be described, validated or approved in a meaningful way.',
    },
    {
      question: 'A token arrives with a valid signature, the right issuer and the scope `orders:read`. Its `aud` is `https://api.shop.example`, and your server is `https://mcp.shop.example/orders`. What do you do?',
      options: [
        'Answer 401, because it was issued for a different resource',
        'Accept it, because issuer and scope are right',
        'Accept it for reading and refuse it for writing',
        'Forward it to the API, for which it was issued',
      ],
      answer: 0,
      explanation: 'The server must accept only tokens issued for itself. Accepting this one would let any token of the API, however it was obtained, be used at your server. Forwarding is token passthrough, which MCP forbids.',
    },
    {
      question: 'Your list tool returns 1,000 rows in one result. A user’s host shows only the first 60, and the model says “you have 60 orders”. What went wrong?',
      options: [
        'The model should have called `tools/list` with a cursor',
        'The host violated the protocol by shortening the result',
        'The `outputSchema` was missing, so the model could not count',
        'The result was longer than the host allows, and nothing said that rows are missing or how to get them',
      ],
      answer: 3,
      explanation: 'Hosts protect their context with a limit. Smaller pages, a cursor argument of the tool and a sentence about the remaining rows solve it. The cursor of `tools/list` pages through tools, not through your data.',
    },
    {
      question: 'Your server calls the order API with a service account that can read all orders. A customer’s assistant asks for `ord_2001`, which belongs to somebody else. What has to stop that?',
      options: [
        'The API, because it knows who owns the order',
        'Your server, by comparing the owner of the order with the user in the token on this call',
        'The host, by showing a confirmation dialog',
        'The annotation `readOnlyHint: true`, because reading is harmless',
      ],
      answer: 1,
      explanation: 'The API sees only the service account and answers. The user confirms their own request happily, and hints enforce nothing. The one place that knows both the user and the record is your server.',
    },
  ],
};
