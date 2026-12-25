import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'From a request in words to a contract' },
    {
      type: 'p',
      text: 'The first lesson of this building ended with a schema, a validator and a retry. That is the right safety net, but it works after the fact. This lesson moves two things forward: the **shape** of the answer is enforced while it is being written, and the **prompt** is laid out so that its unchanging part is computed once and not on every call. Both turn a prompt into something you can operate: predictable to parse, predictable to pay for.',
    },
    {
      type: 'table',
      head: ['Method', 'What it guarantees', 'What can still happen'],
      rows: [
        ['“Please answer in JSON”', 'nothing; it only makes JSON likely', 'a sentence in front, a code fence, a missing field, a new enum value'],
        ['JSON mode', 'a complete answer is valid JSON', 'any keys and any types; no schema is enforced'],
        ['Schema-constrained output', 'a complete answer matches the schema', 'a wrong value in the right shape, a refusal, an answer cut off by the token limit'],
        ['Your own validator', 'only valid records are stored', 'more calls or more work for people when the contract is badly designed'],
      ],
    },
    { type: 'heading', text: 'How constrained decoding works' },
    {
      type: 'p',
      text: 'The model still produces a score for every token of its vocabulary. The server has compiled your JSON Schema into a grammar, and before a token is sampled it **masks** all tokens that cannot continue a valid answer: their probability becomes zero and the rest is renormalized. After `{"priority":` only the enum values are left. This is why a constrained answer needs no parsing tricks, and also why it can go wrong in a new way: the mask does not know what is true. If the honest answer is not in the grammar, the model picks the best of the wrong ones.',
    },
    {
      type: 'code',
      title: 'The same scores, without and with the mask',
      code: `after  {"priority":"high","order":        the email contains no order number

token         score    free     order: string     order: string or null
null          2.8      0.674    masked            0.846   <- chosen
"unknown"     1.6      0.203    masked            masked
"A-12345"     1.1      0.123    1.000  <- chosen  0.154

pattern of the string: ^A-[0-9]{5}$      "A-12345" is well-formed and invented`,
    },
    { type: 'heading', text: 'Designing the schema' },
    {
      type: 'p',
      text: '**Give absence a value.** A required string that may not be null forces an invention. An optional field avoids that, but then a missing key can mean two things: the email had no order number, or the model forgot to write it. A field that is **required and nullable** separates the cases, because the model must state `null`. Providers recommend the same pattern: OpenAI’s strict mode requires every field to be listed in `required` and uses a union with `null` for optional ones, and Anthropic’s documentation advises required fields that allow `null` to avoid lost or made-up values.',
    },
    {
      type: 'p',
      text: '**Give surprise a value.** A closed enum is good for the code that switches on it, and it is a trap for inputs nobody planned for: a job application becomes an `invoice`. Add `other`, count how often it is used, and read those cases. They tell you which category is missing.',
    },
    {
      type: 'code',
      title: 'A contract with a way out for both cases',
      code: `{
  "type": "object",
  "additionalProperties": false,
  "required": ["evidence", "category", "order"],
  "properties": {
    "evidence": { "type": "string",
                  "description": "The sentence of the email that decides the category, quoted." },
    "category": { "type": "string", "enum": ["refund", "delivery", "invoice", "other"] },
    "order":    { "type": ["string", "null"],
                  "description": "Order number exactly as written. null if the email has none." }
  }
}`,
    },
    {
      type: 'list',
      items: [
        '**Descriptions are part of the prompt.** The model reads them. Say when a field is null, what unit a number has, and whether text is to be quoted or summarized.',
        '**Order matters.** The answer is written from left to right, and both providers named here normally follow the order of the schema. A short quote before the decision lets the decision depend on it; after the decision it is only a justification. Your code should still read fields by name.',
        '**Keep it flat and small.** Deep nesting and many alternatives take longer to compile and are harder to fill in. Two simple calls are often better than one enormous schema.',
        '**Prefer facts to formatting.** Ask for `"amount": 49.9` and `"currency": "EUR"`, not for `"€49.90"`, and let code do the formatting and the arithmetic.',
      ],
    },
    {
      type: 'table',
      head: ['Checked December 2026', 'OpenAI Structured Outputs', 'Claude structured outputs'],
      rows: [
        ['Where the schema goes', '`text.format` with `strict: true` (Responses API)', '`output_config.format` with `type: "json_schema"`'],
        ['`additionalProperties`', 'must be `false` on every object', 'must be `false` on every object'],
        ['Optional fields', 'not allowed: list all in `required`, use a union with `null`', 'allowed; required plus `null` is recommended'],
        ['`minimum`, `maximum`', 'supported, except on fine-tuned models', 'rejected with a 400 error'],
        ['`maxLength`', 'supported, except on fine-tuned models', 'accepted but not enforced'],
        ['`oneOf`, `not`', '`not` is unsupported and `oneOf` is not listed as supported; use `anyOf`', 'rejected; use `anyOf`'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A subset of JSON Schema, and not the same subset',
      text: 'The table shows how quickly a schema stops being portable. An SDK helper may turn a constraint that the API does not support into a mere sentence in the description. So keep one full schema as the source of truth, derive the provider version from it, and run **the full one** in your own validator after every call. The rules change with models and API versions: read the current page before you rely on one.',
    },
    { type: 'heading', text: 'Look at the stop reason before you parse' },
    {
      type: 'p',
      text: 'The guarantee holds for answers that were **finished**. Two ordinary events end an answer early, both with HTTP status 200. The token limit can cut it in the middle of a string: every token so far was allowed, and the text is not JSON. And the model can **refuse**: safety behaviour takes precedence over the schema, and what comes back is a sentence or nothing. If you parse first, both turn up in your log as “invalid JSON”, and somebody will start to edit a prompt that was fine.',
    },
    {
      type: 'table',
      head: ['Ending', 'OpenAI Responses API', 'Claude Messages API', 'What to do'],
      rows: [
        ['Finished', '`status: "completed"`, no refusal', '`stop_reason: "end_turn"`', 'parse, validate, store'],
        ['Cut off', '`status: "incomplete"`, reason `max_output_tokens`', '`stop_reason: "max_tokens"`', 'once more with a higher limit, then split the input or hand it over'],
        ['Refused', 'a content item of type `refusal`', '`stop_reason: "refusal"`', 'do not repeat; hand it to a person or use a defined fallback'],
        ['Well-formed but wrong', 'your validator finds it', 'your validator finds it', 'one retry that quotes the error'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Different failures need different second attempts',
      text: 'Sending an identical request after a cut-off is cut at the same place. A refusal rarely changes on repetition. Only the last row, a wrong value, benefits from the validator’s message. Newer Claude models also report the rare case in which the schema could not be satisfied as `stop_reason: "schema_enforcement_failed"`: accept `end_turn` and treat everything else as “no usable output”. Set the output limit from measured answers with a margin, not to the maximum: an input that provokes an endless list will use everything you allow, and output tokens are the expensive ones.',
    },
    { type: 'heading', text: 'Prompt caching: pay for the prefix once' },
    {
      type: 'p',
      text: 'Before a model writes anything it computes keys and values for the whole prompt (see the lesson on serving in the LLM Core). If the next request starts with exactly the same tokens, that work can be reused. This is **prompt caching**, or prefix caching. It lowers the price of the repeated tokens and the time to the first one, and it does not change the answer, because the model sees the same prompt. One rule explains everything else: an entry stands for a **prefix**. The comparison starts at the first token and ends at the first difference, and nothing after that difference can be reused.',
    },
    {
      type: 'stack',
      title: 'Order the prompt by how often each part changes',
      layers: [
        { label: 'Tool definitions', detail: 'change with a release; always in the same order', tone: 'primary' },
        { label: 'System prompt and schema', detail: 'change with a release', tone: 'primary' },
        { label: 'Examples and reference documents', detail: 'change now and then; the end of the cached prefix', tone: 'accent' },
        { label: 'Conversation so far', detail: 'only ever grows at the end, so earlier turns can be cached too', tone: 'accent' },
        { label: 'Current time, user data, the question', detail: 'different every time: always last', tone: 'warn' },
      ],
    },
    {
      type: 'table',
      head: ['Checked December 2026', 'Writing the prefix', 'Reading it', 'Lifetime'],
      rows: [
        ['Claude', '1.25 times the input price for 5 minutes, 2 times for 1 hour', '0.1 times; 0.05 or less on several newer models', 'restarts with each use'],
        ['OpenAI, GPT-5.6 and later', '1.25 times for 30 minutes, 2.5 times for 12 hours', '0.1 times; 0.05 on some models', 'may be kept longer than the minimum'],
        ['OpenAI, earlier models', 'no separate charge', 'reduced; depends on the model', 'minutes to 24 hours, by setting'],
        ['Gemini, implicit caching', 'no charge at present; 1.25 times announced for Gemini 4 from 12 January 2027', '0.05 to 0.2 times, by model and service tier', 'best effort'],
      ],
    },
    {
      type: 'code',
      title: 'When does it pay? (write 1.25, read 0.1, a prefix of P tokens)',
      code: `requests with the same prefix     no cache     cached
1                                 1.00 P       1.25 P     dearer
2                                 2.00 P       1.35 P     cheaper from here on
10                               10.00 P       2.15 P

with a one-hour entry (write 2)
2                                 2.00 P       2.10 P     not yet
3                                 3.00 P       2.20 P     cheaper from here on

a prefix that differs every time: 1.25 P per request, forever`,
    },
    {
      type: 'list',
      items: [
        '**A clock or an id near the top.** A timestamp in the first line changes the prefix of every request. Put it after the cached part, or give only the date.',
        '**Unstable order.** Tools collected in parallel, sets, JSON objects without sorted keys, randomly chosen examples. The content is equal, the bytes are not.',
        '**Another setting that is part of the prefix.** The model always is. A changed output schema starts a new prefix for both OpenAI and Claude, so do not generate schemas per request.',
        '**Too short or too late.** Each model has a minimum length (512 to 4,096 tokens in the current Claude list), and shorter prefixes are not cached, without any error. Entries expire when traffic is thin.',
        '**A burst.** An entry can be read only once the first response has begun. Fifty parallel requests on a cold cache may all pay for writing it: send one first.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Watch it in production',
      text: 'Nothing breaks when a cache stops working. Every response reports it, though: `cache_read_input_tokens` and `cache_creation_input_tokens` for Claude, `input_tokens_details.cached_tokens` for OpenAI’s Responses API. In the Claude API, `input_tokens` counts only the tokens after the last cache breakpoint, so the size of the prompt is the sum of all three fields. Record the share of input read from the cache and set an alert on it, next to the error rate.',
    },
    { type: 'heading', text: 'Version the contract as one thing' },
    {
      type: 'p',
      text: 'Instructions, examples, schema, output limit and model belong together: `extract@v12` names all of them. The code that reads the answer depends on the schema, so change it as you would change an API. First add the new field as nullable and let the readers accept both forms, then fill it, then make it mandatory for the readers. A release also empties the cache for its prefix once. With a gradual rollout two prefixes are alive at the same time, each needs its own traffic to stay warm, and the bill during the rollout is not a forecast for the time after it. Store the version with every record, so that you can find and repeat the work of a version that turns out to be wrong.',
    },
  ],
  check: [
    {
      question: 'Your extractor uses schema-constrained output. The field `vat_id` is a required string. What do you expect for invoices without a VAT number?',
      options: [
        'An API error, because the schema cannot be satisfied',
        'An empty object, because the model skips the field',
        'A plausible-looking number that is not in the document',
        'The word `null`, because the model knows that the value is missing',
      ],
      answer: 2,
      explanation: 'The mask allows only strings in that place, so the model writes the most likely string. The answer passes the schema. Allow `null`, say in the description when to use it, and check extracted identifiers against the source text.',
    },
    {
      question: 'A service parses replies and logs “invalid JSON” for about 1% of long documents, although the schema is enforced. What do you check first?',
      options: [
        'The stop reason and the output limit of those calls',
        'The temperature, which may be too high for JSON',
        'Whether “return only JSON” stands in the system prompt',
        'Whether the parser supports nested objects',
      ],
      answer: 0,
      explanation: 'Enforcement covers finished answers. Long documents produce long answers, and those run into the token limit in the middle of a value. The stop reason says so. Temperature and wording do not matter once a grammar decides which tokens are allowed.',
    },
    {
      question: 'A prompt consists of tools, system prompt, a 20,000-token manual and the question, cached up to the end of the manual. Somebody corrects one word in the system prompt. What happens to the next request?',
      options: [
        'Only the system prompt is computed again; tools and manual come from the cache',
        'Everything is read from the cache, because one word is below the minimum length',
        'The request fails until the old entry expires',
        'The system prompt and the manual are computed again, because both come after the first difference',
      ],
      answer: 3,
      explanation: 'An entry stands for a prefix. The manual itself has not changed, but the text in front of it has, so its stored state no longer fits. At best the tools in front of the change can be reused, if a prefix ending there had been stored.',
    },
    {
      question: 'With writes at 1.25 and reads at 0.1 of the input price, how many requests with the same prefix are needed before caching is cheaper than not caching?',
      options: [
        'One, since cached tokens are always cheaper',
        'Two: 1.25 + 0.1 is less than 2',
        'Five, because the write has to be earned back slowly',
        'Ten, because a read costs one tenth',
      ],
      answer: 1,
      explanation: 'The first request costs 1.25 P, which is more than without a cache. The second adds 0.1 P, together 1.35 P against 2 P. This holds only if the second request arrives within the lifetime and starts with exactly the same tokens.',
    },
  ],
};
