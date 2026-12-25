import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { seededRandom } from '../llm-core/model';
import { contractStage, count, prefixHash, PRICES, runCache, TTL_SECONDS, usagePanel, type Block, type PromptRequest, type Ttl, type Usage } from './contract';

/**
 * Challenge: an assistant's input bill multiplies after a release that loads its
 * tool definitions from five services in parallel and appends each list as it
 * arrives. The same tools in another order are another prefix, so almost every
 * request writes the cache and almost none reads it.
 */

const TOOLS = ['billing.refund', 'catalog.search', 'orders.lookup', 'shipping.track', 'users.profile'];
const REQUESTS = 60;
const INTERVAL_S = 20;
/** Input units per request, and the share of input that must come from the cache. */
const BUDGET = 1_500;
const MIN_READ_SHARE = 0.85;

type FixId = 'one-hour' | 'more-breakpoints' | 'move-date' | 'cache-off' | 'sort-tools';

interface Setup {
  order: 'arrival' | 'sorted';
  ttl: Ttl;
  breakpoints: 'after-prefix' | 'every-block' | 'none';
  dateIn: 'system' | 'user';
}

const BROKEN: Setup = { order: 'arrival', ttl: '5m', breakpoints: 'after-prefix', dateIn: 'system' };
const HEALTHY: Setup = { ...BROKEN, order: 'sorted' };
const FIXES: Record<FixId, Setup> = {
  'one-hour': { ...BROKEN, ttl: '1h' },
  'more-breakpoints': { ...BROKEN, breakpoints: 'every-block' },
  'move-date': { ...BROKEN, dateIn: 'user' },
  'cache-off': { ...BROKEN, breakpoints: 'none' },
  'sort-tools': HEALTHY,
};

/** The order in which the five services answered for request `n`. */
function arrival(n: number): string[] {
  const random = seededRandom(4_200 + n);
  return TOOLS.map((name) => ({ name, at: random() })).sort((a, b) => a.at - b.at).map((entry) => entry.name);
}

function promptFor(n: number, setup: Setup): PromptRequest {
  const names = setup.order === 'sorted' ? TOOLS : arrival(n);
  const date = 'Today is 2026-12-21.';
  const blocks: Block[] = [
    { id: 'tools', text: names.join('|'), tokens: 2_600 },
    { id: 'system', text: `You are the shop assistant.${setup.dateIn === 'system' ? ` ${date}` : ''}`, tokens: 1_400 },
    { id: 'policies', text: 'policies@v31', tokens: 6_000 },
    { id: 'user', text: `question ${n}${setup.dateIn === 'user' ? ` ${date}` : ''}`, tokens: 250 },
  ];
  const breakpoints = setup.breakpoints === 'none' ? [] : setup.breakpoints === 'every-block' ? [0, 1, 2] : [2];
  return { at: n * INTERVAL_S, blocks, breakpoints, ttl: setup.ttl };
}

interface Bill {
  requests: PromptRequest[];
  usage: Usage[];
  perRequest: number;
  readShare: number;
  hits: number;
}

function bill(setup: Setup): Bill {
  const requests = Array.from({ length: REQUESTS }, (_, n) => promptFor(n, setup));
  const usage = runCache(requests);
  const sum = (pick: (u: Usage) => number) => usage.reduce((total, u) => total + pick(u), 0);
  return { requests, usage, perRequest: sum((u) => u.cost) / REQUESTS, readShare: sum((u) => u.read) / sum((u) => u.read + u.written + u.uncached), hits: usage.filter((u) => u.read > 0).length };
}

const isFixed = (b: Bill) => b.perRequest <= BUDGET && b.readShare >= MIN_READ_SHARE;
const toolsOf = (b: Bill, n: number) => (b.requests[n]?.blocks[0]?.text ?? '').split('|');

function billTrace(setup: Setup, id: string): Trace {
  const b = bill(setup);
  const ok = isFixed(b);
  const t = contractStage(id, L('Twenty minutes of assistant traffic', 'Hai mươi phút lưu lượng của trợ lý'), ['app', 'cache', 'model']);
  for (const n of [0, 1, 2]) {
    const u = b.usage[n];
    const request = b.requests[n];
    if (!u || !request) continue;
    t.phase(say('Request {n}', 'Yêu cầu {n}', { n: n + 1 }));
    t.local('app', { ...(n > 0 ? { wait: INTERVAL_S * 1000 } : {}), title: L('Build the prompt', 'Dựng prompt'), detail: say('Tools, system prompt, 6,000 tokens of shop policies, then the question. Prefix hash `{h}`.', 'Tool, system prompt, 6.000 token chính sách cửa hàng, rồi tới câu hỏi. Hash của phần đầu là `{h}`.', { h: prefixHash(request.blocks, 2) }) });
    t.hop('app', 'cache', { status: u.read > 0 ? 'success' : n === 0 ? 'delivered' : 'error', title: u.read > 0 ? say('Read {n} tokens', 'Đọc {n} token', { n: num(u.read) }) : u.written > 0 ? say('Miss, write {n} tokens', 'Trượt, ghi {n} token', { n: num(u.written) }) : L('Caching is off', 'Cache đang tắt'), detail: say('Input cost of this request: {c} units.', 'Chi phí input của yêu cầu này: {c} đơn vị.', { c: num(u.cost) }), state: [usagePanel(`usage-${n}`, b.usage.slice(0, n + 1), (i) => String(i + 1))] });
    if (n < 2) t.hop('cache', 'model', { title: L('Answer', 'Trả lời'), detail: L('The answer is correct either way. Only the bill and the time to first token tell the difference.', 'Câu trả lời đúng trong cả hai trường hợp. Chỉ hoá đơn và thời gian tới token đầu tiên cho thấy khác biệt.') });
  }
  t.phase(L('After 60 requests', 'Sau 60 yêu cầu'));
  t.local('cache', { wait: 1000, status: ok ? 'success' : 'error', title: say('{h} of {n} requests read the cache', '{h} trên {n} yêu cầu đọc được cache', { h: b.hits, n: REQUESTS }), detail: say('{s}% of all input tokens came from the cache. Average cost: {c} units per request.', '{s}% tổng số token input lấy từ cache. Chi phí trung bình: {c} đơn vị mỗi yêu cầu.', { s: num(b.readShare * 100), c: num(b.perRequest) }) });
  t.phase(undefined);
  return t.build(
    { ok, code: ok ? 'warm' : b.hits === 0 ? 'cold' : 'leaking', summary: ok ? say('The prefix is written once and read ever after: {c} units per request.', 'Phần đầu chỉ ghi một lần rồi sau đó luôn được đọc: {c} đơn vị mỗi yêu cầu.', { c: num(b.perRequest) }) : say('Each request costs {c} units of input; the target is {b}.', 'Mỗi yêu cầu tốn {c} đơn vị input; mục tiêu là {b}.', { c: num(b.perRequest), b: num(BUDGET) }) },
    { perRequest: Math.round(b.perRequest), readShare: Number(b.readShare.toFixed(3)), hits: b.hits },
  );
}

// --- Diagnostics --------------------------------------------------------------------------

function usageReport(): string {
  const row = (release: string, setup: Setup) => {
    const b = bill(setup);
    const mean = (pick: (u: Usage) => number) => count(b.usage.reduce((sum, u) => sum + pick(u), 0) / REQUESTS);
    return [release, mean((u) => u.read), mean((u) => u.written), mean((u) => u.uncached), count(b.perRequest)];
  };
  return [['release', 'cache_read', 'cache_write', 'uncached', 'cost_units'], row('assistant-17', HEALTHY), row('assistant-18', BROKEN)].map((cells) => cells.map((cell) => cell.padEnd(15)).join('').trimEnd()).join('\n');
}

function hashes(): string {
  const b = bill(BROKEN);
  const rows = b.requests.slice(0, 4).map((request, n) => [String(n + 1), ...request.blocks.map((block) => prefixHash([block], 0)), prefixHash(request.blocks, 2)]);
  return [['req', 'tools', 'system', 'policies', 'user', 'prefix(3 blocks)'], ...rows].map((cells) => cells.map((cell, i) => cell.padEnd(i === 0 ? 5 : 11)).join('').trimEnd()).join('\n');
}

function diff(): string {
  const b = bill(BROKEN);
  const left = toolsOf(b, 0);
  const right = toolsOf(b, 1);
  return ['request 1                 request 2', ...left.map((name, i) => `${name.padEnd(24)}${name === right[i] ? '  ' : '| '}${right[i] ?? ''}`), '', `same set of tools: ${[...left].sort().join() === [...right].sort().join() ? 'yes' : 'no'}`, 'system, policies: identical'].join('\n');
}

function systemPrompt(): string {
  const blocks = bill(BROKEN).requests[0]?.blocks ?? [];
  return blocks.map((block) => `${block.id.padEnd(10)}${count(block.tokens).padStart(6)} tokens${block.id === 'system' ? `   "${block.text}"` : ''}`).join('\n');
}

function settings(): string {
  return ['cache:', `  breakpoints: [policies]     # end of the third block`, `  ttl: ${BROKEN.ttl}`, '', `traffic: one request every ${INTERVAL_S} s (ttl ${TTL_SECONDS[BROKEN.ttl]} s)`, '', 'release notes assistant-18:', '  - load tool definitions from the five services in parallel (startup of a chat 400 ms faster)', '  - show the date in the system prompt'].join('\n');
}

// --- Fixes --------------------------------------------------------------------------------

function feedback(id: FixId): LocalizedText {
  const b = bill(FIXES[id]);
  const vars = { c: num(b.perRequest), h: b.hits, n: REQUESTS, w: num(PRICES.write['1h'], 0), was: num(bill(BROKEN).perRequest) };
  switch (id) {
    case 'one-hour':
      return say('Entries now live long enough that a repeated order sometimes finds its prefix again: {h} of {n} requests hit. But every miss is written at {w} times the input price, and five tools can arrive in 120 different orders. {c} units per request. A longer lifetime helps when identical prefixes come far apart, not when they are not identical.', 'Các mục giờ sống đủ lâu để một thứ tự lặp lại đôi khi tìm thấy phần đầu của mình: {h} trên {n} yêu cầu trúng cache. Nhưng mỗi lần trượt phải ghi với giá gấp {w} lần input, và năm tool có thể tới theo 120 thứ tự khác nhau. {c} đơn vị mỗi yêu cầu. Thời gian sống dài hơn chỉ có ích khi các phần đầu giống hệt nhau tới cách xa nhau, chứ không phải khi chúng không giống nhau.', vars);
    case 'more-breakpoints':
      return say('Breakpoints mark where a prefix may end. They do not make blocks independent: the system prompt and the policies still come after the tools, so their prefixes include the shuffled list. {h} of {n} requests hit, {c} units per request.', 'Breakpoint đánh dấu chỗ một phần đầu có thể kết thúc. Nó không làm các khối độc lập với nhau: system prompt và chính sách vẫn đứng sau tool, nên phần đầu của chúng vẫn chứa danh sách bị xáo trộn. {h} trên {n} yêu cầu trúng cache, {c} đơn vị mỗi yêu cầu.', vars);
    case 'move-date':
      return say('A clock at the start of a prompt is the classic cause, so it was worth checking. But this line holds only the date: it changes once a day and costs one rewrite. The prefix still differs on almost every request: {c} units.', 'Đồng hồ ở đầu prompt là nguyên nhân kinh điển, nên kiểm tra là đáng. Nhưng dòng này chỉ chứa ngày: nó đổi mỗi ngày một lần và tốn đúng một lần ghi lại. Phần đầu vẫn khác nhau ở gần như mọi yêu cầu: {c} đơn vị.', vars);
    case 'cache-off':
      return say('This saves the write surcharge, so the bill drops from {was} to {c} units, and it is still far above the target. It treats the cache as the problem. The cache does exactly what it promises for prefixes that repeat, and these do not.', 'Cách này tiết kiệm phần phụ thu khi ghi, nên hoá đơn giảm từ {was} xuống {c} đơn vị, và vẫn cao hơn mục tiêu rất nhiều. Nó coi cache là vấn đề. Cache làm đúng những gì nó hứa với các phần đầu lặp lại, còn ở đây chúng không lặp lại.', vars);
    case 'sort-tools':
      return say('The five lists may still arrive in any order, but they are sorted by name before they enter the prompt. The prefix is byte for byte the same, {h} of {n} requests read it, and a request costs {c} units.', 'Năm danh sách vẫn có thể tới theo thứ tự bất kỳ, nhưng chúng được sắp theo tên trước khi vào prompt. Phần đầu giống nhau tới từng byte, {h} trên {n} yêu cầu đọc được nó, và mỗi yêu cầu tốn {c} đơn vị.', vars);
  }
}

export const tripledBillChallenge: ChallengeDefinition = {
  brief: say(
    'The shop assistant sends about 10,000 tokens in front of every question: five tool definitions, a system prompt and the shop policies. They are cached at the provider, and the input bill was low. After release `assistant-18` the answers are as good as before, the traffic is the same, no request is larger, and the input bill is many times what it was. Chats also take longer to start. Costs here are in units of one uncached input token: a cache write costs {w} (5 minutes) or {h} (1 hour), a read {r}.',
    'Trợ lý cửa hàng gửi khoảng 10.000 token trước mỗi câu hỏi: năm định nghĩa tool, một system prompt và các chính sách của cửa hàng. Chúng được cache phía nhà cung cấp, và hoá đơn input từng rất thấp. Sau bản phát hành `assistant-18`, câu trả lời vẫn tốt như cũ, lưu lượng như cũ, không yêu cầu nào lớn hơn, mà hoá đơn input tăng gấp nhiều lần. Các cuộc chat cũng bắt đầu chậm hơn. Chi phí ở đây tính theo đơn vị một token input không cache: ghi cache tốn {w} (5 phút) hoặc {h} (1 giờ), đọc tốn {r}.',
    { w: num(PRICES.write['5m'], 2), h: num(PRICES.write['1h'], 0), r: num(PRICES.read, 1) },
  ),
  objective: say('A request costs at most {b} units of input on average, and at least {s}% of the input tokens are read from the cache.', 'Trung bình mỗi yêu cầu tốn tối đa {b} đơn vị input, và ít nhất {s}% token input được đọc từ cache.', { b: num(BUDGET), s: MIN_READ_SHARE * 100 }),
  symptom: () => billTrace(BROKEN, 'ai-tripled-bill'),
  diagnostics: [
    { id: 'usage', label: L('Compare the billed tokens of both releases', 'So sánh token bị tính phí của hai bản phát hành'), command: 'assistctl usage --group-by release --per-request', run: usageReport },
    { id: 'prompt', label: L('List the blocks of one request', 'Liệt kê các khối của một yêu cầu'), command: 'assistctl prompt show --request 1 --blocks', run: systemPrompt },
    { id: 'hashes', label: L('Hash each block of four requests', 'Tính hash từng khối của bốn yêu cầu'), command: 'assistctl prompt hash --requests 1-4', run: hashes },
    { id: 'diff', label: L('Put two rendered prompts side by side', 'Đặt hai prompt đã dựng cạnh nhau'), command: 'assistctl prompt diff --requests 1,2 --names-only', run: diff },
    { id: 'settings', label: L('Read the cache settings and the release notes', 'Đọc cấu hình cache và ghi chú phát hành'), command: 'cat assistant.yaml CHANGES', run: settings },
  ],
  fixes: [
    { id: 'one-hour', label: L('Raise the cache lifetime from 5 minutes to 1 hour', 'Tăng thời gian sống của cache từ 5 phút lên 1 giờ') },
    { id: 'more-breakpoints', label: L('Add breakpoints after the tools and after the system prompt', 'Thêm breakpoint sau phần tool và sau system prompt') },
    { id: 'move-date', label: L('Move the date from the system prompt into the user message', 'Chuyển ngày từ system prompt sang user message') },
    { id: 'cache-off', label: L('Switch prompt caching off, since it only adds write costs', 'Tắt prompt caching, vì nó chỉ thêm chi phí ghi') },
    { id: 'sort-tools', label: L('Sort the merged tool list by name before building the prompt', 'Sắp danh sách tool đã gộp theo tên trước khi dựng prompt') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FIXES) as FixId[]).find((id) => id === fixId);
    const trace = billTrace(known ? FIXES[known] : BROKEN, `ai-tripled-bill-${fixId}`);
    return { solved: trace.outcome.ok, trace, feedback: known ? feedback(known) : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The number of tokens per request has not changed, only how they are billed. Which of the three kinds grew?', 'Số token mỗi yêu cầu không đổi, chỉ cách tính phí thay đổi. Loại nào trong ba loại tăng lên?'),
    L('A cache entry stands for everything from the first token up to the breakpoint. Find the first block whose hash is not the same in every request.', 'Một mục cache đại diện cho mọi thứ từ token đầu tiên tới breakpoint. Hãy tìm khối đầu tiên có hash không giống nhau ở mọi yêu cầu.'),
    L('The set of tools is the same in both requests. What else about a list can differ when five answers arrive in parallel?', 'Tập hợp tool ở hai yêu cầu là như nhau. Khi năm câu trả lời tới song song, một danh sách còn có thể khác nhau ở điểm nào?'),
  ],
  solution: L(
    'A prefix cache compares the prompt from its first token, exactly. Tool definitions come first, and since `assistant-18` they were appended in the order in which five services happened to answer. The model does not care about the order, the cache does: a different order is a different prefix, so nearly every request paid the write price for 10,000 tokens and left behind an entry nobody read. Sorting the list makes the prefix repeat. The same trap hides in JSON objects serialized without a fixed key order, in sets, in random example selection and in timestamps. Protect yourself with a test that builds the prompt twice and compares the bytes, and with an alert on the share of input read from the cache. That share is a production metric like any other.',
    'Prefix cache so khớp prompt từ token đầu tiên, chính xác tuyệt đối. Định nghĩa tool đứng đầu, và từ `assistant-18` chúng được nối vào theo thứ tự mà năm dịch vụ tình cờ trả lời. Mô hình không quan tâm thứ tự, cache thì có: thứ tự khác là phần đầu khác, nên gần như yêu cầu nào cũng trả giá ghi cho 10.000 token và để lại một mục không ai đọc. Sắp xếp danh sách làm cho phần đầu lặp lại. Cái bẫy này còn nấp trong object JSON được tuần tự hoá mà không cố định thứ tự khoá, trong set, trong việc chọn ví dụ ngẫu nhiên và trong dấu thời gian. Hãy tự bảo vệ bằng một bài test dựng prompt hai lần rồi so từng byte, và một cảnh báo về tỷ lệ input đọc từ cache. Tỷ lệ đó là một chỉ số production như mọi chỉ số khác.',
  ),
};

