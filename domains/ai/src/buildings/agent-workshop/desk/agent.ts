import { L, type LocalizedText } from '@techverse/i18n';
import { num, say } from '../../../text';
import { GROUPS, itemOf, ITEMS, tokensOf, TRUTH, type Fact, type FactKey, type Group, type Item, type Placement } from './items';
import { SYSTEM } from './texts';
import { TICKETS, type Ticket, type Verdict } from './tickets';

/**
 * A coding agent made of rules instead of a model. It can only use what stands in its
 * context, it does not notice what is missing there, and it overlooks more the fuller the
 * context gets. How strongly a real model reacts differs; that it reacts this way does not.
 */

/** Small on purpose, so that every text on the desk can be read. Real windows are at least fifty times larger, and real files are longer too. */
export const WINDOW = 4_000;
/** Above this fill the agent overlooks even a rule in a short file; a sentence buried in a long text goes much earlier. */
const CLEAR = 0.75;
const CLEAR_BURIED = 0.5;
const REPLY = 60;

export type Part = Group | 'system' | 'ticket' | 'work';
export interface Slice {
  id: string;
  part: Part;
  name: string;
  tokens: number;
}

export type StepTone = 'plain' | 'good' | 'warn' | 'bad';
export interface AgentStep {
  title: LocalizedText;
  detail: LocalizedText;
  tone: StepTone;
  /** The request of this turn. */
  context: readonly Slice[];
  size: number;
  /** Output of a tool, word for word. */
  output?: string;
}

export interface DeskRun {
  ticket: string;
  steps: readonly AgentStep[];
  end: 'solved' | 'wrong' | 'stuck' | 'overflow';
  verdict: Verdict;
  turns: number;
  /** All requests added up. */
  sent: number;
  peak: number;
}

const total = (slices: readonly Slice[]) => slices.reduce((sum, slice) => sum + slice.tokens, 0);
const percent = (share: number) => num(share * 100);

/** What `search_code` prints: a real search through the texts of all repository files. */
export function search(query: string): string {
  const hits = ITEMS.filter((item) => item.group === 'files' || item.group === 'rules').flatMap((item) =>
    item.text.split('\n').flatMap((line, index) => (line.includes(query) ? [`${item.name}:${index + 1}: ${line.trim().slice(0, 90)}`] : [])),
  );
  return hits.slice(0, 8).join('\n') || 'no matches';
}

class Halt extends Error {
  readonly end: 'stuck' | 'overflow';
  readonly text: LocalizedText;
  constructor(end: 'stuck' | 'overflow', text: LocalizedText) {
    super(end);
    this.end = end;
    this.text = text;
  }
}

/** One run of the agent on one ticket. */
class Shift {
  readonly steps: AgentStep[] = [];
  turns = 0;
  sent = 0;
  peak = 0;
  private context: Slice[];
  private readonly placement: Placement;

  constructor(placement: Placement, ticket: Ticket) {
    this.placement = placement;
    const front = GROUPS.flatMap((group) => ITEMS.filter((item) => item.group === group && placement[item.id] === 'front'));
    const named = ITEMS.filter((item) => placement[item.id] === 'pointer');
    this.context = [
      { id: 'system', part: 'system', name: 'system', tokens: tokensOf(SYSTEM) },
      ...front.map((item) => slice(item)),
      ...(named.length > 0 ? [{ id: 'index', part: 'system' as const, name: 'index', tokens: tokensOf(named.map((item) => item.pointer).join('\n')) }] : []),
      { id: 'ticket', part: 'ticket', name: ticket.text.slice(0, 8), tokens: tokensOf(ticket.text) },
    ];
  }

  get fill(): number {
    return total(this.context) / WINDOW;
  }

  has(id: string): boolean {
    return this.context.some((entry) => entry.id === id);
  }

  /** One request and its answer. Whatever the tool returns is in the context from the next turn on. */
  turn(title: LocalizedText, detail: LocalizedText, options: { tone?: StepTone; adds?: Slice; output?: string } = {}): void {
    const size = total(this.context);
    if (size > WINDOW) {
      this.steps.push({ title: L('The request no longer fits', 'Yêu cầu không còn vừa'), detail: say('{n} tokens for a window of {w}. The run ends here, with the work half done.', '{n} token cho một cửa sổ {w}. Lượt chạy dừng ở đây, việc còn dang dở.', { n: num(size), w: num(WINDOW) }), tone: 'bad', context: this.context, size });
      throw new Halt('overflow', L('The context window was full before the work was done.', 'Context window đầy trước khi việc xong.'));
    }
    this.turns += 1;
    this.sent += size;
    this.peak = Math.max(this.peak, size);
    this.steps.push({ title, detail, tone: options.tone ?? 'plain', context: this.context, size, ...(options.output ? { output: options.output } : {}) });
    this.context = [...this.context, { id: `reply-${this.steps.length}`, part: 'work', name: 'reply', tokens: REPLY }, ...(options.adds ? [options.adds] : [])];
  }

  /** Makes sure a tool can be called, and fetches its definition if it was only named. */
  tool(id: string): void {
    if (this.has(id)) return;
    const { name } = itemOf(id);
    if (this.placement[id] === 'out') {
      this.steps.push({ title: say('No {t}', 'Không có {t}', { t: name }), detail: L('The agent needs this tool for the next step, and nothing in its context says that it exists.', 'Agent cần tool này cho bước kế tiếp, mà trong context không có gì cho biết nó tồn tại.'), tone: 'bad', context: this.context, size: total(this.context) });
      throw new Halt('stuck', say('Without `{t}` the agent could not go on.', 'Không có `{t}`, agent không thể làm tiếp.', { t: name }));
    }
    this.turn(say('Fetch the tool {t}', 'Lấy tool {t}', { t: name }), L('Only its name was in the context. Its definition costs one turn now.', 'Trong context chỉ có tên của nó. Lấy định nghĩa tốn một lượt.'), { adds: slice(itemOf(id)) });
  }

  open(item: Item, why: LocalizedText): void {
    this.tool('read_file');
    this.turn(say('Open {f}', 'Mở {f}', { f: item.name }), why, { adds: slice(item) });
  }

  /** Finds the place in the code: it lies there, a line points to it, or it has to be searched. */
  find(ticket: Ticket, path: string): void {
    const file = itemOf(path);
    if (this.has(file.id)) return;
    if (this.placement[file.id] === 'pointer') return this.open(file, L('A line in the context names this file, so no search is needed.', 'Một dòng trong context đã nêu tên file này, nên không cần tìm.'));
    if (this.has('tracker')) {
      this.turn(L('Search the issue tracker', 'Tìm trong issue tracker'), L('The wrong tool: `search_issues` and `search_code` read alike, and the agent takes the first one. The tracker knows nothing about code.', 'Nhầm tool: `search_issues` và `search_code` đọc lên gần giống nhau, và agent lấy cái đầu tiên. Tracker không biết gì về code.'), {
        tone: 'warn',
        adds: { id: 'issues', part: 'work', name: 'result', tokens: 120 },
      });
    }
    this.tool('search_code');
    const output = search(ticket.query);
    this.turn(say('Search for “{q}”', 'Tìm “{q}”', { q: ticket.query }), L('The agent knows what it is looking for, so it can find it when it needs it.', 'Agent biết mình đang tìm gì, nên có thể tìm ra đúng lúc cần.'), { output, adds: { id: 'hits', part: 'work', name: 'result', tokens: tokensOf(output) } });
    this.open(file, L('The search has shown the place.', 'Lượt tìm đã chỉ ra chỗ cần sửa.'));
  }

  /** What the agent believes about one thing, and why. */
  recall(key: FactKey): { value: string; sources: string[]; overlooked: string | null } | null {
    const known: { fact: Fact; item: Item }[] = this.context.flatMap((entry) => {
      const item = ITEMS.find((one) => one.id === entry.id);
      return item?.facts?.filter((fact) => fact.key === key).map((fact) => ({ fact, item })) ?? [];
    });
    if (known.length === 0) return null;
    const seen = known.filter(({ fact }) => this.fill <= (fact.buried ? CLEAR_BURIED : CLEAR));
    if (seen.length === 0) return { value: '', sources: [], overlooked: known[0].item.name };
    // Contradictions are settled by position: the agent follows what it read last.
    return { value: seen[seen.length - 1].fact.value, sources: seen.map(({ item }) => item.name), overlooked: null };
  }

  /** Opens whatever a line in the context promises about this. */
  consult(key: FactKey): void {
    for (const item of ITEMS) {
      if (this.placement[item.id] === 'pointer' && !this.has(item.id) && item.facts?.some((fact) => fact.key === key)) {
        this.open(item, L('A line in the context says that this is in there.', 'Một dòng trong context cho biết điều cần tìm nằm trong này.'));
      }
    }
  }
}

function slice(item: Item): Slice {
  return { id: item.id, part: item.group, name: item.name, tokens: tokensOf(item.text) };
}

const VALUE_NAME: Readonly<Record<string, LocalizedText>> = {
  cents: L('all amounts are cents', 'mọi số tiền tính bằng cent'),
  euros: L('the amounts are euros', 'số tiền tính bằng euro'),
  [TRUTH.api]: L('the schema is edited, and the client generated from it', 'sửa schema, rồi sinh client từ đó'),
  'edit the client by hand': L('the client is edited by hand', 'sửa client bằng tay'),
  [TRUTH.negative]: L('the total stops at zero, and the rest stays on the voucher', 'tổng dừng ở 0, phần dư ở lại trên voucher'),
  'refuse the second voucher': L('the second voucher is refused', 'từ chối voucher thứ hai'),
};

interface Belief {
  value: string;
  why: LocalizedText;
  tone: StepTone;
}

/** What the agent will go by, settled before it touches the code. */
function decide(shift: Shift, key: FactKey, guess: string): Belief {
  if (shift.recall(key) === null) shift.consult(key);
  const known = shift.recall(key);
  const value = known && known.overlooked === null ? known.value : guess;
  const right = value === TRUTH[key];
  if (!known) return { value, tone: 'bad', why: L('Nothing in the context speaks about this. The agent does what seems obvious, and does not notice that it is guessing.', 'Trong context không có gì nói về điều này. Agent làm theo điều có vẻ hiển nhiên, và không nhận ra mình đang đoán.') };
  if (known.overlooked !== null) {
    return {
      value,
      tone: 'bad',
      why: say('The answer stood in {f}, but the context was {p}% full, and the agent overlooked it. It does what seems obvious.', 'Câu trả lời có trong {f}, nhưng lúc đó context đã đầy {p}%, và agent bỏ sót nó. Nó làm theo điều có vẻ hiển nhiên.', { f: known.overlooked, p: percent(shift.fill) }),
    };
  }
  if (known.sources.length > 1) {
    return {
      value,
      tone: right ? 'warn' : 'bad',
      why: say('{all} speak about this. The agent follows the one it read last: {last}.', '{all} đều nói về điều này. Agent làm theo cái nó đọc sau cùng: {last}.', { all: known.sources.join(', '), last: known.sources[known.sources.length - 1] }),
    };
  }
  return { value, tone: right ? 'plain' : 'bad', why: say('It follows {f}.', 'Nó làm theo {f}.', { f: known.sources[0] }) };
}

function test(shift: Shift): void {
  shift.tool('run_command');
  if (shift.recall('tests') === null) shift.consult('tests');
  const known = shift.recall('tests');
  const command = known && known.overlooked === null ? known.value : 'npm test';
  if (command !== TRUTH.tests) {
    shift.turn(say('Run {c}', 'Chạy {c}', { c: command }), L('This command does not exist here. The agent has to look into package.json and try again.', 'Lệnh này không tồn tại ở đây. Agent phải xem package.json rồi thử lại.'), {
      tone: 'warn',
      output: `$ ${command}\nerror: this repository uses pnpm, see "scripts" in package.json\nexit code 1`,
      adds: { id: 'package', part: 'work', name: 'result', tokens: 160 },
    });
  }
  shift.turn(say('Run {c}', 'Chạy {c}', { c: TRUTH.tests }), L('The tests that exist pass. None of them covers what this ticket is about.', 'Các test đang có đều đạt. Không test nào bao quát chuyện của ticket này.'), { output: `$ ${TRUTH.tests}\n 41 passed\nexit code 0`, adds: { id: 'tests', part: 'work', name: 'result', tokens: 20 } });
}

export function work(ticket: Ticket, placement: Placement): DeskRun {
  const shift = new Shift(placement, ticket);
  const known: Partial<Record<FactKey, string>> = {};
  let end: DeskRun['end'];
  let verdict: Verdict;
  try {
    const belief = ticket.need && decide(shift, ticket.need.key, ticket.need.guess);
    if (belief && ticket.need) known[ticket.need.key] = belief.value;
    // Whoever knows that the client is generated goes to the schema instead.
    shift.find(ticket, belief?.value === TRUTH.api ? 'openapi' : ticket.file);
    shift.tool('edit_file');
    if (belief) shift.turn(say('Change the code: {v}', 'Sửa code: {v}', { v: VALUE_NAME[belief.value] }), belief.why, { tone: belief.tone });
    else shift.turn(L('Change one word', 'Sửa một từ'), L('No rule is needed for this one.', 'Việc này không cần luật nào.'));
    test(shift);
    verdict = ticket.check(known);
    end = verdict.ok ? 'solved' : 'wrong';
    shift.turn(L('Report: done', 'Báo cáo: xong'), verdict.ok ? L('The report is short, and it is true.', 'Báo cáo ngắn gọn, và đúng sự thật.') : L('The report sounds exactly as sure as it would after good work.', 'Báo cáo nghe chắc chắn y hệt như sau một việc làm tốt.'), { tone: verdict.ok ? 'good' : 'bad' });
  } catch (halt) {
    if (!(halt instanceof Halt)) throw halt;
    end = halt.end;
    verdict = { ok: false, text: halt.text };
  }
  return { ticket: ticket.id, steps: shift.steps, end, verdict, turns: shift.turns, sent: shift.sent, peak: shift.peak };
}

const done = new WeakMap<Placement, readonly DeskRun[]>();

/** All four tickets with the same desk. */
export function workAll(placement: Placement): readonly DeskRun[] {
  let runs = done.get(placement);
  if (!runs) {
    runs = TICKETS.map((ticket) => work(ticket, placement));
    done.set(placement, runs);
  }
  return runs;
}
