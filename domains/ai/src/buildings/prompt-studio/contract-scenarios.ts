import { L, same } from '@techverse/i18n';
import type { Label, StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { softmax } from '../llm-core/model';
import { contractStage, count, EMAILS, extract, parseError, PRICES, runCache, terminal, usagePanel, type Block, type Contract, type PromptRequest, type Reply } from './contract';

/**
 * Visualization: a grammar masks tokens while the answer is written, two
 * replies that end early and are parsed anyway, and a prefix cache that is
 * written, read and then lost to one edited word in a tool description.
 */

// --- Constrained decoding -------------------------------------------------------------------

interface Choice {
  so_far: string;
  tokens: { text: string; logit: number; allowed: boolean }[];
}

const START: Choice = {
  so_far: '',
  tokens: [
    { text: 'Here', logit: 3.1, allowed: false },
    { text: '```', logit: 2.4, allowed: false },
    { text: '{', logit: 2.9, allowed: true },
  ],
};
const PRIORITY: Choice = {
  so_far: '{"priority":',
  tokens: [
    { text: '"urgent"', logit: 3.4, allowed: false },
    { text: '"high"', logit: 2.6, allowed: true },
    { text: '"normal"', logit: 1.2, allowed: true },
    { text: '"low"', logit: 0.1, allowed: true },
  ],
};
const orderChoice = (nullable: boolean): Choice => ({
  so_far: '{"priority":"high","order":',
  tokens: [
    { text: 'null', logit: 2.8, allowed: nullable },
    { text: '"unknown"', logit: 1.6, allowed: false },
    { text: '"A-12345"', logit: 1.1, allowed: true },
  ],
});

/** Softmax over the allowed tokens only: a forbidden token gets probability 0, the rest is renormalized. */
export function masked(choice: Choice) {
  const free = softmax(choice.tokens.map((token) => token.logit), 1);
  const kept = free.reduce((sum, p, i) => sum + (choice.tokens[i]?.allowed ? p : 0), 0);
  const rows = choice.tokens.map((token, i) => ({ ...token, free: free[i] ?? 0, masked: token.allowed ? (free[i] ?? 0) / kept : 0 }));
  const best = (key: 'free' | 'masked') => rows.reduce((a, b) => (b[key] > a[key] ? b : a)).text;
  return { rows, freePick: best('free'), maskedPick: best('masked') };
}

function maskPanel(id: string, choice: Choice): StatePanel {
  const result = masked(choice);
  return {
    id,
    nodeId: 'model',
    title: say('After {t}', 'Sau {t}', { t: choice.so_far === '' ? L('the prompt', 'prompt') : same(choice.so_far) }),
    columns: ['token', 'logit', L('unconstrained', 'không ràng buộc'), L('grammar', 'ngữ pháp'), L('constrained', 'có ràng buộc')],
    rows: result.rows.map((row) => [row.text, row.logit.toFixed(1), row.free.toFixed(3), row.allowed ? L('allowed', 'cho phép') : L('masked', 'bị che'), row.masked.toFixed(3)]),
  };
}

export function grammarMask(): Trace {
  const t = contractStage('ai-contract-mask', L('A grammar chooses what may come next', 'Ngữ pháp quyết định token nào được đi tiếp'), ['app', 'model', 'store']);
  t.phase(L('Asked in words', 'Yêu cầu bằng lời'));
  t.hop('app', 'model', { title: L('“Please answer in JSON”', '“Hãy trả lời bằng JSON”'), detail: L('An instruction shifts the probabilities. It removes nothing.', 'Một chỉ dẫn làm dịch các xác suất. Nó không loại bỏ gì.') });
  t.local('model', { status: 'error', title: say('Most likely first token: {t}', 'Token đầu tiên có khả năng nhất: {t}', { t: masked(START).freePick }), detail: L('A friendly sentence before the JSON is still the most likely start, and the parser downstream fails on it.', 'Một câu xã giao trước JSON vẫn là khởi đầu có khả năng nhất, và bộ parse phía sau sẽ hỏng vì nó.'), state: [maskPanel('start-free', START)] });
  t.phase(L('Constrained to a schema', 'Ràng buộc theo schema'));
  t.hop('app', 'model', { title: L('The same prompt with a JSON Schema', 'Cùng prompt, kèm một JSON Schema'), detail: L('The server compiles the schema into a grammar. Before each token is sampled, the tokens that cannot continue a valid answer are masked.', 'Server biên dịch schema thành một ngữ pháp. Trước khi lấy mẫu mỗi token, những token không thể nối tiếp một câu trả lời hợp lệ bị che đi.') });
  t.local('model', { title: say('First token: {t}', 'Token đầu tiên: {t}', { t: masked(START).maskedPick }), detail: L('An object must start with a brace. The other candidates get probability zero.', 'Một object phải bắt đầu bằng dấu ngoặc nhọn. Các ứng viên khác nhận xác suất bằng không.'), state: [maskPanel('start-masked', START)] });
  t.local('model', { title: say('Priority: {t}', 'Mức ưu tiên: {t}', { t: masked(PRIORITY).maskedPick }), detail: L('The email says “urgent”, and so would the model. The enum does not contain that word, so the best allowed value wins.', 'Email viết “urgent”, và mô hình cũng muốn viết vậy. Enum không có từ đó, nên giá trị hợp lệ tốt nhất thắng.'), state: [maskPanel('priority', PRIORITY)] });
  t.phase(L('The email has no order number', 'Email không có mã đơn'));
  t.local('model', { status: 'error', title: say('Field is a required string: {t}', 'Trường là chuỗi bắt buộc: {t}', { t: masked(orderChoice(false)).maskedPick }), detail: L('The model would rather write `null`. The schema leaves it only strings of the form A-00000, so it writes one that looks right. **The mask guarantees the shape and has just forced a lie.**', 'Mô hình muốn viết `null`. Schema chỉ chừa lại các chuỗi dạng A-00000, nên nó viết một chuỗi trông có vẻ đúng. **Mặt nạ bảo đảm hình dạng và vừa ép ra một lời nói dối.**'), state: [maskPanel('order-required', orderChoice(false))] });
  t.local('model', { status: 'success', title: say('Field may be null: {t}', 'Trường được phép null: {t}', { t: masked(orderChoice(true)).maskedPick }), detail: L('One more type in the schema gives the honest answer a way out.', 'Thêm một kiểu vào schema là câu trả lời trung thực có lối ra.'), state: [maskPanel('order-nullable', orderChoice(true))] });
  t.hop('model', 'app', { title: same('{"priority":"high","order":null}'), detail: L('It parses, it fits the schema, and it says that something is missing.', 'Nó parse được, khớp schema, và nói rõ rằng có thứ còn thiếu.') });
  t.hop('app', 'store', { status: 'success', title: L('Validate and store', 'Kiểm tra và lưu'), detail: L('The application still checks what a grammar cannot know: does this order number exist, and does it belong to this customer?', 'Ứng dụng vẫn kiểm tra những gì ngữ pháp không thể biết: mã đơn này có tồn tại không, và có thuộc về khách này không?') });
  t.phase(undefined);
  return t.build(
    { ok: true, code: 'constrained', summary: L('Constrained decoding makes the shape certain. Whether the values can be true depends on what the schema allows.', 'Giải mã có ràng buộc làm hình dạng trở nên chắc chắn. Giá trị có thể đúng hay không còn tuỳ schema cho phép gì.') },
    { freeStart: masked(START).freePick, requiredOrder: masked(orderChoice(false)).maskedPick, nullableOrder: masked(orderChoice(true)).maskedPick },
  );
}

// --- Stop reasons ---------------------------------------------------------------------------

const CONTRACT: Contract = { mode: 'constrained', missing: 'nullable', category: 'other', maxTokens: 200, onStop: 'ignore' };
const mail = (id: string) => EMAILS.find((email) => email.id === id) ?? (EMAILS[0] as (typeof EMAILS)[number]);
const replyText = (reply: Reply) => `stop reason    ${reply.stop}\noutput tokens  ${reply.outputTokens}\n\n${reply.raw}\n\nJSON.parse     ${parseError(reply.raw) ?? 'ok'}`;

export function endedEarly(): Trace {
  const t = contractStage('ai-contract-ended-early', L('Two replies that stopped early', 'Hai câu trả lời dừng sớm'), ['app', 'model', 'store', 'human']);
  const long = extract(mail('m5'), CONTRACT);
  const refused = extract(mail('m6'), CONTRACT);
  const again = extract(mail('m5'), CONTRACT, CONTRACT.maxTokens * 2);
  t.phase(L('A long email', 'Một email dài'));
  t.hop('app', 'model', { title: L('Extract 14 items, at most 200 tokens', 'Trích 14 món, tối đa 200 token'), detail: L('The schema is enforced. The limit was chosen with short emails in mind.', 'Schema được ép buộc. Giới hạn được chọn khi chỉ nghĩ tới email ngắn.') });
  t.hop('model', 'app', { title: L('200 OK, cut in the middle', '200 OK, bị cắt giữa chừng'), detail: L('Each token so far was allowed by the grammar, but the answer ran into the limit before the last brace. The HTTP status says nothing about it.', 'Mọi token tới lúc này đều được ngữ pháp cho phép, nhưng câu trả lời đụng giới hạn trước dấu ngoặc cuối. Mã trạng thái HTTP không nói gì về điều đó.'), state: [terminal('long-reply', 'app', L('Reply for m5', 'Trả lời cho m5'), replyText(long))] });
  t.local('app', { status: 'error', title: L('The parser throws', 'Bộ parse ném lỗi'), detail: L('The service never looked at the stop reason. It logs “the model returned bad JSON”, and somebody starts to edit the prompt.', 'Dịch vụ không hề nhìn vào lý do dừng. Nó ghi log “mô hình trả JSON hỏng”, và ai đó bắt đầu sửa prompt.') });
  t.phase(L('A refusal', 'Một lần từ chối'));
  t.hop('app', 'model', { title: L('Extract from a threatening message', 'Trích từ một tin nhắn đe doạ'), detail: L('Same schema, same limit.', 'Cùng schema, cùng giới hạn.') });
  t.hop('model', 'app', { title: L('200 OK, a sentence instead of JSON', '200 OK, một câu văn thay vì JSON'), detail: L('A refusal takes precedence over the schema. It is reported in its own place: a stop reason, a separate field or a separate content item, depending on the provider.', 'Lời từ chối được ưu tiên hơn schema. Nó được báo ở chỗ riêng: một lý do dừng, một trường riêng hoặc một phần nội dung riêng, tuỳ nhà cung cấp.'), state: [terminal('refused-reply', 'app', L('Reply for m6', 'Trả lời cho m6'), replyText(refused))] });
  t.phase(L('Branch on the stop reason first', 'Rẽ nhánh theo lý do dừng trước'));
  t.hop('app', 'model', { title: L('Cut off: ask once more with a higher limit', 'Bị cắt: hỏi lại một lần với giới hạn cao hơn'), detail: L('Repeating the same request would be cut at the same place. Only the limit is changed, and only once.', 'Lặp lại đúng yêu cầu cũ thì sẽ bị cắt ở đúng chỗ cũ. Chỉ đổi giới hạn, và chỉ một lần.') });
  t.hop('model', 'app', { status: again.value ? 'success' : 'error', title: say('Complete after {n} tokens', 'Hoàn chỉnh sau {n} token', { n: again.outputTokens }), detail: L('Now the stop reason is a normal end, and only now is the text parsed.', 'Giờ lý do dừng là kết thúc bình thường, và chỉ lúc này văn bản mới được parse.'), state: [terminal('again-reply', 'app', L('Second reply for m5', 'Trả lời thứ hai cho m5'), replyText(again))] });
  t.hop('app', 'human', { status: 'success', title: L('Refused: a person decides', 'Bị từ chối: để con người quyết định'), detail: L('A refusal is a result, not a glitch. Trying again spends money on the same answer.', 'Từ chối là một kết quả, không phải trục trặc. Thử lại chỉ tốn tiền cho cùng câu trả lời.') });
  t.phase(undefined);
  return t.build(
    { ok: false, code: 'unparsed', summary: L('Both replies came with status 200 and an enforced schema, and neither was JSON. The stop reason said so before the parser did.', 'Cả hai câu trả lời đều có mã 200 và schema được ép buộc, và không câu nào là JSON. Lý do dừng đã nói điều đó trước cả bộ parse.') },
    { firstStop: long.stop, secondStop: refused.stop, repairedStop: again.stop },
  );
}

// --- Prefix cache ---------------------------------------------------------------------------

const tools = (wording: string): Block => ({ id: 'tools', text: `tools:${wording}`, tokens: 2_200 });
const RULES: Block = { id: 'rules', text: 'system: rules and output schema', tokens: 1_600 };
const EXAMPLES: Block = { id: 'examples', text: 'system: twelve examples', tokens: 3_200 };
const email = (n: number): Block => ({ id: 'email', text: `user: email ${n}`, tokens: 300 });

export function cacheLife(): Trace {
  const request = (at: number, wording: string, n: number): PromptRequest => ({ at, blocks: [tools(wording), RULES, EXAMPLES, email(n)], breakpoints: [2], ttl: '5m' });
  const requests = [request(0, 'v1', 1), request(20, 'v1', 2), request(45, 'v1', 3), request(60, 'v2', 4), request(80, 'v2', 5)];
  const usage = runCache(requests);
  const names: Label[] = ['1', '2', '3', L('4 (tool edited)', '4 (sửa tool)'), '5'];
  const t = contractStage('ai-contract-cache-life', L('The life of a cached prefix', 'Vòng đời của một phần đầu đã cache'), ['app', 'cache', 'model']);
  const at = (i: number) => usage[i] ?? { read: 0, written: 0, uncached: 0, cost: 0 };
  const layout: StatePanel = {
    id: 'layout',
    nodeId: 'app',
    title: L('The request, in the order the model reads it', 'Yêu cầu, theo thứ tự mô hình đọc'),
    columns: [L('block', 'khối'), 'token', L('changes', 'thay đổi')],
    rows: [
      [L('tool definitions', 'định nghĩa tool'), '2,200', L('with a release', 'theo bản phát hành')],
      [L('rules and schema', 'luật và schema'), '1,600', L('with a release', 'theo bản phát hành')],
      [L('examples', 'ví dụ'), '3,200', L('with a release', 'theo bản phát hành')],
      [L('--- cache up to here ---', '--- cache tới đây ---'), '', ''],
      [L('the email', 'email'), '300', L('every time', 'mỗi lần')],
    ],
  };
  t.phase(L('First request', 'Yêu cầu đầu tiên'));
  t.local('app', { title: L('Stable parts first', 'Phần ổn định đứng trước'), detail: L('A cache entry stands for a **whole prefix**, from the first token up to a marked point. So whatever changes most often goes last.', 'Một mục cache đại diện cho **cả phần đầu**, từ token đầu tiên tới một điểm đánh dấu. Vì vậy thứ gì thay đổi nhiều nhất thì để cuối.'), state: [layout] });
  t.hop('app', 'cache', { status: 'error', title: L('Miss', 'Trượt cache'), detail: L('Nothing is stored yet.', 'Chưa có gì được lưu.') });
  t.hop('cache', 'model', { title: say('Compute and store {n} tokens', 'Tính và lưu {n} token', { n: num(at(0).written) }), detail: say('In this price list a write costs {w} times normal input, so the first request is **dearer** than without a cache.', 'Theo bảng giá này, ghi cache tốn gấp {w} lần input thường, nên yêu cầu đầu tiên **đắt hơn** khi không có cache.', { w: num(PRICES.write['5m'], 2) }), state: [usagePanel('usage-1', usage.slice(0, 1), (i) => names[i] ?? '')] });
  t.phase(L('Next emails', 'Các email tiếp theo'));
  t.hop('app', 'cache', { wait: 20_000, status: 'success', title: L('Hit on 7,000 tokens', 'Trúng cache 7.000 token'), detail: say('Reads cost {r} of the normal price here, and the model skips the prefill of those tokens, so the first token also comes sooner.', 'Ở đây đọc cache chỉ tốn {r} giá thường, và mô hình bỏ qua prefill của các token đó, nên token đầu tiên cũng tới sớm hơn.', { r: num(PRICES.read, 1) }), state: [usagePanel('usage-2', usage.slice(0, 2), (i) => names[i] ?? '')] });
  t.hop('app', 'cache', { wait: 25_000, status: 'success', title: L('Hit again', 'Lại trúng'), detail: L('Every hit restarts the lifetime of the entry, five minutes in this example.', 'Mỗi lần trúng lại khởi động lại thời gian sống của mục cache, ở ví dụ này là năm phút.'), state: [usagePanel('usage-3', usage.slice(0, 3), (i) => names[i] ?? '')] });
  t.phase(L('One word changes', 'Một từ thay đổi'));
  t.local('app', { title: L('A tool description is reworded', 'Mô tả của một tool được viết lại'), detail: L('The rules and the examples are untouched.', 'Phần luật và ví dụ không ai đụng tới.') });
  t.hop('app', 'cache', { status: 'error', title: L('Miss from the first block on', 'Trượt ngay từ khối đầu tiên'), detail: L('Tools come first in the prefix, so everything after them belongs to a different prefix now. All 7,000 tokens are written again.', 'Tool đứng đầu, nên mọi thứ sau nó giờ thuộc về một phần đầu khác. Cả 7.000 token phải ghi lại.'), state: [usagePanel('usage-4', usage.slice(0, 4), (i) => names[i] ?? '')] });
  t.hop('app', 'cache', { wait: 20_000, status: 'success', title: L('Warm again', 'Cache lại ấm'), detail: L('One edit costs one rewrite. The damage comes from edits that happen on **every** request.', 'Một lần sửa tốn một lần ghi lại. Thiệt hại đến từ những thay đổi xảy ra ở **mọi** yêu cầu.'), state: [usagePanel('usage-5', usage, (i) => names[i] ?? '')] });
  t.phase(undefined);
  const total = usage.reduce((sum, u) => sum + u.cost, 0);
  const plainCost = requests.length * 7_300;
  return t.build(
    { ok: true, code: 'cached', summary: say('Five requests cost {a} units of input instead of {b}, although the prefix had to be written twice.', 'Năm yêu cầu tốn {a} đơn vị input thay vì {b}, dù phần đầu phải ghi hai lần.', { a: num(total), b: num(plainCost) }) },
    { cost: Number(count(total).replaceAll(',', '')), uncachedCost: plainCost, secondRead: at(1).read, editRead: at(3).read },
  );
}
