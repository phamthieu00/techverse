import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { num, say } from '../../text';
import { contractStage, count, EMAILS, parseError, PRICES, processEmail, runCache, terminal, usagePanel, type Block, type CategoryRule, type Contract, type EmailRun, type Ending, type MissingRule, type PromptRequest, type StopRule } from './contract';

/**
 * Lab: write the output contract of an email extractor and lay out its prompt.
 * The strictest contract is not the best one: a schema that allows no "missing"
 * and no "other" makes the model invent both.
 */

/** Input-token units per email. */
export const COST_BUDGET = 2_500;
type Layout = 'time-first' | 'stable-first';

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

function read(config: LabConfig): Contract & { layout: Layout } {
  return {
    mode: oneOf(config.mode, ['words', 'constrained'], 'words'),
    missing: oneOf<MissingRule>(config.missing, ['required', 'optional', 'nullable'], 'required'),
    category: oneOf<CategoryRule>(config.category, ['free', 'closed', 'other'], 'free'),
    maxTokens: typeof config.maxTokens === 'number' ? Math.min(4_000, Math.max(50, Math.round(config.maxTokens))) : 150,
    onStop: oneOf<StopRule>(config.onStop, ['ignore', 'retry', 'branch'], 'ignore'),
    layout: oneOf<Layout>(config.layout, ['time-first', 'stable-first'], 'time-first'),
  };
}

const PREFIX: Block = { id: 'prefix', text: 'instructions, schema, examples', tokens: 3_000 };

/** Every model call becomes one request to the prefix cache, twenty seconds apart. */
function promptRequests(runs: EmailRun[], layout: Layout): PromptRequest[] {
  const requests: PromptRequest[] = [];
  for (const run of runs) {
    for (let i = 0; i < run.replies.length; i += 1) {
      const at = requests.length * 20;
      const time: Block = { id: 'time', text: `now: ${at}`, tokens: 20 };
      const body: Block = { id: 'email', text: run.email.id, tokens: 300 };
      requests.push(layout === 'time-first' ? { at, blocks: [time, PREFIX, body], breakpoints: [1], ttl: '5m' } : { at, blocks: [PREFIX, time, body], breakpoints: [0], ttl: '5m' });
    }
  }
  return requests;
}

const ENDING: Record<Ending, LocalizedText> = {
  stored: L('stored', 'đã lưu'),
  crashed: L('CRASHED', 'HỎNG'),
  human: L('to a person', 'chuyển cho người'),
};

function verdict(run: EmailRun): LocalizedText {
  if (run.ending === 'crashed') {
    const reply = run.replies[run.replies.length - 1];
    return reply?.stop === 'max_tokens' ? L('cut off at the limit', 'bị cắt ở giới hạn') : reply?.stop === 'refusal' ? L('a refusal was parsed', 'lời từ chối bị đem đi parse') : L('text around the JSON', 'có chữ bao quanh JSON');
  }
  if (run.invented) return L('order number is invented', 'mã đơn là bịa ra');
  if (run.dropped) return L('order number was left out', 'mã đơn bị bỏ sót');
  if (run.wrongCategory) return L('wrong category', 'sai nhóm');
  return run.ending === 'human' ? (run.email.refuses || run.email.runaway ? L('right', 'đúng') : L('could have been automatic', 'đáng lẽ tự động được')) : L('right', 'đúng');
}

function runsPanel(runs: EmailRun[]): StatePanel {
  return {
    id: 'runs',
    nodeId: 'store',
    title: L('Eight emails', 'Tám email'),
    columns: ['', 'email', L('calls', 'số lần gọi'), L('output tokens', 'token đầu ra'), L('category', 'nhóm'), L('order', 'mã đơn'), L('ending', 'kết cục'), L('verdict', 'nhận xét')],
    rows: runs.map((run) => {
      const value = run.ending === 'stored' ? run.replies[run.replies.length - 1]?.value : undefined;
      return [run.email.id, run.email.gist, String(run.replies.length), count(run.outputTokens), value?.category ?? '-', value ? (value.order === null ? 'null' : (value.order ?? L('(absent)', '(không có)'))) : '-', ENDING[run.ending], verdict(run)];
    }),
  };
}

export const extractionLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'Turn eight emails into records: nothing reaches the parser that is not JSON, no value is invented or lost, every category is right, only the two impossible emails go to a person, and an email costs at most {b} units.',
    'Biến tám email thành bản ghi: không gì tới bộ parse mà không phải JSON, không giá trị nào bị bịa ra hay bị mất, mọi nhóm đều đúng, chỉ hai email bất khả thi được chuyển cho người, và mỗi email tốn tối đa {b} đơn vị.',
    { b: num(COST_BUDGET) },
  ),
  brief: say(
    '`orders-app` extracts a category, an order number and a list of items from customer emails. The prompt has 3,000 tokens of instructions, schema and examples, then the current time and the email. Some emails have no order number. One is about something the shop has no category for, one lists 14 items, one is a threat that the model declines to process, and one is a pasted export that would never end. Costs are counted in units of one uncached input token: a cache write costs {w}, a cache read {r}, an output token {o}. The model is a rule-based toy, so each decision has the same effect every time.',
    '`orders-app` trích nhóm, mã đơn hàng và danh sách món từ email của khách. Prompt có 3.000 token gồm chỉ dẫn, schema và ví dụ, rồi tới giờ hiện tại và email. Một số email không có mã đơn. Một email nói về chuyện mà cửa hàng không có nhóm nào phù hợp, một email liệt kê 14 món, một email là lời đe doạ mà mô hình từ chối xử lý, và một email là bản xuất dữ liệu dán vào, dài vô tận. Chi phí tính theo đơn vị một token input không cache: ghi cache tốn {w}, đọc cache tốn {r}, một token đầu ra tốn {o}. Mô hình ở đây là đồ chơi dựa trên luật, nên mỗi quyết định luôn có cùng tác dụng.',
    { w: num(PRICES.write['5m'], 2), r: num(PRICES.read, 1), o: PRICES.output },
  ),
  params: [
    {
      id: 'mode',
      kind: 'select',
      label: L('How the format is asked for', 'Cách yêu cầu định dạng'),
      options: [
        { value: 'words', label: L('in words: “answer in JSON”', 'bằng lời: “trả lời bằng JSON”') },
        { value: 'constrained', label: L('constrained to a JSON Schema', 'ràng buộc theo một JSON Schema') },
      ],
      default: 'words',
    },
    {
      id: 'missing',
      kind: 'select',
      label: L('The order number is', 'Mã đơn hàng là'),
      options: [
        { value: 'required', label: L('a required string', 'chuỗi bắt buộc') },
        { value: 'optional', label: L('an optional string', 'chuỗi tuỳ chọn') },
        { value: 'nullable', label: L('required, string or null', 'bắt buộc, chuỗi hoặc null') },
      ],
      default: 'required',
    },
    {
      id: 'category',
      kind: 'select',
      label: L('The category is', 'Nhóm là'),
      options: [
        { value: 'free', label: L('any string', 'chuỗi bất kỳ') },
        { value: 'closed', label: L('one of refund, delivery, invoice', 'một trong refund, delivery, invoice') },
        { value: 'other', label: L('the same list plus other', 'danh sách đó cộng thêm other') },
      ],
      default: 'free',
    },
    { id: 'maxTokens', kind: 'number', label: L('Output limit', 'Giới hạn đầu ra'), min: 50, max: 4_000, step: 50, unit: 'tokens', default: 150 },
    {
      id: 'onStop',
      kind: 'select',
      label: L('When a reply ends early', 'Khi câu trả lời dừng sớm'),
      options: [
        { value: 'ignore', label: L('parse whatever came back', 'cứ parse thứ nhận được') },
        { value: 'retry', label: L('send the same request again, up to twice', 'gửi lại đúng yêu cầu đó, tối đa hai lần') },
        { value: 'branch', label: L('cut off: once more with twice the limit; still cut or refused: a person', 'bị cắt: thêm một lần với giới hạn gấp đôi; vẫn bị cắt hoặc bị từ chối: chuyển cho người') },
      ],
      default: 'ignore',
    },
    {
      id: 'layout',
      kind: 'select',
      label: L('Order of the prompt', 'Thứ tự trong prompt'),
      options: [
        { value: 'time-first', label: L('current time, instructions, email', 'giờ hiện tại, chỉ dẫn, email') },
        { value: 'stable-first', label: L('instructions, current time, email', 'chỉ dẫn, giờ hiện tại, email') },
      ],
      default: 'time-first',
    },
  ],
  simulate(config): Trace {
    const contract = read(config);
    const runs = EMAILS.map((email) => processEmail(email, contract));
    const requests = promptRequests(runs, contract.layout);
    const usage = runCache(requests);
    const input = usage.reduce((sum, u) => sum + u.cost, 0);
    const output = runs.reduce((sum, run) => sum + run.outputTokens, 0) * PRICES.output;
    const cost = (input + output) / EMAILS.length;
    const crashed = runs.filter((run) => run.ending === 'crashed').length;
    const invented = runs.filter((run) => run.invented).length;
    const dropped = runs.filter((run) => run.dropped).length;
    const wrongCategory = runs.filter((run) => run.wrongCategory).length;
    const needless = runs.filter((run) => run.ending === 'human' && !run.email.refuses && !run.email.runaway).length;
    const ok = crashed + invented + dropped + wrongCategory + needless === 0 && cost <= COST_BUDGET;

    const t = contractStage('ai-extraction-lab', L('Eight emails under one contract', 'Tám email dưới một hợp đồng'), ['app', 'cache', 'model', 'store', 'human']);
    t.phase(L('Prompt', 'Prompt'));
    const hits = usage.filter((u) => u.read > 0).length;
    t.hop('app', 'cache', {
      status: hits > 0 ? 'success' : 'error',
      title: say('{h} of {n} calls hit the cache', '{h} trên {n} lần gọi trúng cache', { h: hits, n: usage.length }),
      detail: hits > 0 ? L('The first 3,000 tokens are the same every time, so only the first call pays the full price for them.', '3.000 token đầu lần nào cũng giống nhau, nên chỉ lần gọi đầu tiên trả đủ giá cho chúng.') : L('The current time sits in front, so each prompt starts differently. Every call writes a new entry that nobody will read.', 'Giờ hiện tại đứng đầu nên prompt nào cũng bắt đầu khác nhau. Mỗi lần gọi ghi một mục mới mà không ai đọc tới.'),
      state: [usagePanel('usage', usage, (i) => String(i + 1))],
    });
    t.phase(L('Replies', 'Các câu trả lời'));
    for (const run of runs.filter((r) => ['m3', 'm5', 'm6', 'm8'].includes(r.email.id))) {
      const reply = run.replies[run.replies.length - 1];
      if (!reply) continue;
      t.hop('model', 'app', {
        duration: 200,
        status: run.ending === 'crashed' ? 'error' : 'delivered',
        title: say('{id}: stop reason {s} after {n} tokens', '{id}: lý do dừng {s} sau {n} token', { id: run.email.id, s: reply.stop, n: num(reply.outputTokens) }),
        detail: say('{g}. Calls made: {c}.', '{g}. Số lần gọi: {c}.', { g: run.email.gist, c: run.replies.length }),
        state: [terminal(`raw-${run.email.id}`, 'app', L('Last reply', 'Câu trả lời cuối'), `${reply.raw}\n\nJSON.parse: ${parseError(reply.raw) ?? 'ok'}`)],
      });
    }
    t.phase(L('Records', 'Bản ghi'));
    t.hop('app', 'store', {
      status: crashed + invented + dropped + wrongCategory === 0 ? 'success' : 'error',
      title: say('{n} records stored', '{n} bản ghi được lưu', { n: runs.filter((run) => run.ending === 'stored').length }),
      detail: say('Crashed: {c}. Invented order numbers: {i}. Lost order numbers: {d}. Wrong categories: {w}.', 'Hỏng: {c}. Mã đơn bịa ra: {i}. Mã đơn bị mất: {d}. Sai nhóm: {w}.', { c: crashed, i: invented, d: dropped, w: wrongCategory }),
      state: [runsPanel(runs)],
    });
    const handed = runs.filter((run) => run.ending === 'human').length;
    if (handed > 0) t.hop('app', 'human', { status: needless === 0 ? 'success' : 'error', title: say('{n} emails for a person', '{n} email chuyển cho người', { n: handed }), detail: needless === 0 ? L('Only the ones no output limit and no retry can solve.', 'Chỉ những email mà không giới hạn hay lần thử lại nào giải quyết được.') : L('At least one of them only needed more room for its answer.', 'Ít nhất một email trong số đó chỉ cần thêm chỗ cho câu trả lời.') });
    t.phase(undefined);
    return t.build(
      { ok, code: ok ? 'extracted' : crashed > 0 ? 'crashed' : invented + dropped + wrongCategory > 0 ? 'wrong-data' : 'over-budget', summary: say('{c} crashed, {w} records with wrong data, {u} units per email.', '{c} email hỏng, {w} bản ghi có dữ liệu sai, {u} đơn vị mỗi email.', { c: crashed, w: runs.filter((run) => run.invented || run.dropped || run.wrongCategory).length, u: num(cost) }) },
      { crashed, invented, dropped, wrongCategory, needless, cost: Math.round(cost) },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const n = (key: string) => Number(trace.facts?.[key] ?? 0);
    return [
      { id: 'parses', label: L('Nothing that is not JSON reaches the parser', 'Không thứ gì ngoài JSON tới được bộ parse'), passed: n('crashed') === 0, detail: say('crashed: {n}', 'hỏng: {n}', { n: n('crashed') }) },
      { id: 'honest', label: L('No order number is invented or lost', 'Không mã đơn nào bị bịa ra hay bị mất'), passed: n('invented') + n('dropped') === 0, detail: say('invented: {i}, lost: {d}', 'bịa ra: {i}, bị mất: {d}', { i: n('invented'), d: n('dropped') }) },
      { id: 'category', label: L('Every stored category is right', 'Mọi nhóm được lưu đều đúng'), passed: n('wrongCategory') === 0, detail: say('wrong: {n}', 'sai: {n}', { n: n('wrongCategory') }) },
      { id: 'handover', label: L('People only get what cannot be automated', 'Con người chỉ nhận thứ không thể tự động'), passed: n('needless') === 0 && n('crashed') === 0, detail: say('needless handovers: {n}', 'chuyển giao thừa: {n}', { n: n('needless') }) },
      { id: 'cost', label: say('At most {b} units per email', 'Tối đa {b} đơn vị mỗi email', { b: num(COST_BUDGET) }), passed: n('cost') <= COST_BUDGET, detail: say('measured: {c}', 'đo được: {c}', { c: num(n('cost')) }) },
    ];
  },
};
