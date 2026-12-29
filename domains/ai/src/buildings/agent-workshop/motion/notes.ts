import { L, type LocalizedText } from '@techverse/i18n';
import { callDollars, callSeconds } from '../builder/stream';
import type { Size } from '../builder/flow';

/**
 * One job, done by five designs: turn twelve merged changes into release notes for customers.
 * The model calls follow three simple rules, the same in every design:
 * - with more than eight changes in one request, the call overlooks the small ones;
 * - a note keeps the wording of the developer until a reviewer names it, one layer per round;
 * - two calls that see the same change both describe it.
 */

export type Area = 'app' | 'api' | 'billing';

export interface Change {
  id: string;
  areas: readonly Area[];
  /** Length of the diff. */
  tokens: number;
  /** Easily overlooked in a long request. */
  small?: true;
  /** Nothing in it that a customer would notice. */
  internal?: true;
  /** The note after no, one, two rounds of feedback. A single text is good from the start. */
  wording: readonly LocalizedText[];
}

export const CHANGES: readonly Change[] = [
  { id: '#401', areas: ['app'], tokens: 1_900, wording: [L('The search remembers your last five queries.', 'Ô tìm kiếm nhớ năm lượt tìm gần nhất của bạn.')] },
  { id: '#402', areas: ['api'], tokens: 1_200, wording: [L('Cap page size in the list handler.', 'Chặn page size trong list handler.'), L('Lists in the API return at most 100 entries per page.', 'Danh sách trong API trả về tối đa 100 mục mỗi trang.')] },
  { id: '#403', areas: ['billing'], tokens: 900, small: true, wording: [L('Invoices show your order number.', 'Hoá đơn hiển thị mã đơn hàng của bạn.')] },
  {
    id: '#404',
    areas: ['app'],
    tokens: 2_300,
    wording: [
      L('Fix a race in the Falcon sync queue.', 'Sửa race trong hàng đợi đồng bộ Falcon.'),
      L('Fix a race condition in offline sync.', 'Sửa một race condition khi đồng bộ ngoại tuyến.'),
      L('Changes made offline are no longer lost when two of your devices reconnect at once.', 'Thay đổi khi ngoại tuyến không còn bị mất nếu hai thiết bị của bạn kết nối lại cùng lúc.'),
    ],
  },
  { id: '#405', areas: ['app'], tokens: 1_500, internal: true, wording: [L('Upgrade the build tools.', 'Nâng cấp công cụ build.')] },
  { id: '#406', areas: ['api'], tokens: 700, small: true, wording: [L('Error messages name the field that was wrong.', 'Thông báo lỗi nêu tên trường bị sai.')] },
  { id: '#407', areas: ['billing'], tokens: 1_600, wording: [L('Round VAT per line item.', 'Làm tròn VAT theo line item.'), L('The total of an invoice is the exact sum of its lines.', 'Tổng hoá đơn đúng bằng tổng các dòng của nó.')] },
  { id: '#408', areas: ['app'], tokens: 800, wording: [L('Dark mode follows the setting of your device.', 'Chế độ tối đi theo cài đặt của thiết bị.')] },
  { id: '#409', areas: ['api', 'billing'], tokens: 1_400, wording: [L('You can start refunds through the API.', 'Bạn có thể tạo lệnh hoàn tiền qua API.')] },
  { id: '#410', areas: ['billing'], tokens: 600, internal: true, wording: [L('Rename two tables.', 'Đổi tên hai bảng.')] },
  { id: '#411', areas: ['api'], tokens: 1_100, wording: [L('Return 429 with Retry-After on bursts.', 'Trả 429 kèm Retry-After khi có burst.'), L('If you send too many requests, the answer says how long to wait.', 'Nếu bạn gửi quá nhiều yêu cầu, câu trả lời sẽ cho biết cần chờ bao lâu.')] },
  { id: '#412', areas: ['app'], tokens: 600, wording: [L('Long project names are no longer cut off.', 'Tên dự án dài không còn bị cắt.')] },
];

/** Tokens: instructions, one title, one extracted fact, one note, one remark of the judge, the plan, a bare verdict. */
export const TOKENS = { rules: 600, title: 20, fact: 45, note: 40, remark: 30, plan: 150, verdict: 20 } as const;
export const MANY = 8;

export interface Note {
  id: string;
  /** How many rounds of feedback it has seen. */
  round: number;
}

export interface Faults {
  missing: string[];
  developer: string[];
  twice: string[];
}

const changeOf = (id: string) => CHANGES.find((change) => change.id === id) as Change;
export const textOf = (note: Note) => changeOf(note.id).wording[Math.min(note.round, changeOf(note.id).wording.length - 1)];

export function faultsOf(notes: readonly Note[]): Faults {
  const ids = notes.map((note) => note.id);
  return {
    missing: CHANGES.filter((change) => !change.internal && !ids.includes(change.id)).map((change) => change.id),
    developer: [...new Set(notes.filter((note) => note.round < changeOf(note.id).wording.length - 1).map((note) => note.id))],
    twice: [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))],
  };
}

export const countOf = ({ missing, developer, twice }: Faults) => missing.length + developer.length + twice.length;

export interface Call {
  who: string;
  model: Size;
  input: number;
  output: number;
  /** Seconds since the start of the job. */
  start: number;
  end: number;
  dollars: number;
}

export interface Run {
  calls: Call[];
  /** The notes after each stage, in order. The last one is what customers read. */
  drafts: Note[][];
  /** What the check in the code found missing, where a design has one. */
  gate: string[];
}

export const sumOf = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
export const secondsOf = (run: Run) => Math.max(...run.calls.map((call) => call.end));
export const dollarsOf = (run: Run) => sumOf(run.calls.map((call) => call.dollars));
export const tokensOf = (run: Run) => sumOf(run.calls.map((call) => call.input + call.output));
export const lastOf = (run: Run) => run.drafts[run.drafts.length - 1];

const diffs = (changes: readonly Change[]) => sumOf(changes.map((change) => change.tokens));
const noticed = (changes: readonly Change[]) => (changes.length > MANY ? changes.filter((change) => !change.small) : changes);
const firstNotes = (changes: readonly Change[]): Note[] => changes.filter((change) => !change.internal).map((change) => ({ id: change.id, round: 0 }));

/** Adds a call that starts when `after` has ended. */
function call(run: Run, who: string, model: Size, input: number, output: number, after: number): Call {
  const made: Call = { who, model, input, output, start: after, end: after + callSeconds(model, output), dollars: callDollars(model, input, output) };
  run.calls.push(made);
  return made;
}

const fresh = (): Run => ({ calls: [], drafts: [], gate: [] });

export function single(): Run {
  const run = fresh();
  const notes = firstNotes(noticed(CHANGES));
  call(run, 'writer', 'large', TOKENS.rules + diffs(CHANGES), notes.length * TOKENS.note, 0);
  run.drafts.push(notes);
  return run;
}

/** Extract the facts with the small model, let code compare the list, then write from the facts. */
export function chain(): Run {
  const run = fresh();
  const found = noticed(CHANGES);
  const first = call(run, 'extract', 'small', TOKENS.rules + diffs(CHANGES), found.length * TOKENS.fact, 0);
  const missing = CHANGES.filter((change) => !found.includes(change));
  run.gate = missing.map((change) => change.id);
  const second = call(run, 'extract', 'small', TOKENS.rules + diffs(missing), missing.length * TOKENS.fact, first.end);
  const notes = firstNotes(CHANGES);
  call(run, 'writer', 'large', TOKENS.rules + notes.length * TOKENS.fact, notes.length * TOKENS.note, second.end);
  run.drafts.push(notes);
  return run;
}

export const AREAS: readonly Area[] = ['app', 'api', 'billing'];
export const inArea = (area: Area) => CHANGES.filter((change) => change.areas.includes(area));

/** A lead reads the titles and splits the job; three workers read diffs at the same time; the lead joins their notes. */
export function orchestrator(): Run {
  const run = fresh();
  const plan = call(run, 'lead', 'large', TOKENS.rules + CHANGES.length * TOKENS.title, TOKENS.plan, 0);
  const parts = AREAS.map((area) => {
    const changes = inArea(area);
    const notes = firstNotes(noticed(changes));
    call(run, area, 'large', TOKENS.rules + diffs(changes), notes.length * TOKENS.note, plan.end);
    return notes;
  });
  const gathered = parts.flat();
  run.drafts.push(gathered);
  const joined = gathered.filter((note, index) => gathered.findIndex((other) => other.id === note.id) === index);
  call(run, 'lead', 'large', TOKENS.rules + gathered.length * TOKENS.note, joined.length * TOKENS.note, secondsOf(run));
  run.drafts.push(joined);
  return run;
}

/** A judge with a rubric sends the draft back until it finds nothing. `source` is what the writer reads each time. */
function improve(run: Run, source: number, notes: Note[], after: number): void {
  let draft = notes;
  let clock = after;
  for (;;) {
    const { missing, developer } = faultsOf(draft);
    const remarks = missing.length + developer.length;
    clock = call(run, 'judge', 'large', TOKENS.rules + CHANGES.length * TOKENS.title + draft.length * TOKENS.note, TOKENS.verdict + remarks * TOKENS.remark, clock).end;
    if (remarks === 0) return;
    const before = draft.length * TOKENS.note;
    draft = [...draft.map((note) => (developer.includes(note.id) ? { ...note, round: note.round + 1 } : note)), ...missing.map((id) => ({ id, round: 0 }))];
    clock = call(run, 'writer', 'large', TOKENS.rules + source + before + remarks * TOKENS.remark, draft.length * TOKENS.note, clock).end;
    run.drafts.push(draft);
  }
}

export function evaluator(): Run {
  const run = single();
  improve(run, diffs(CHANGES), lastOf(run), secondsOf(run));
  return run;
}

/** The chain, and the judge only for the short text at its end. */
export function combined(): Run {
  const run = chain();
  improve(run, lastOf(run).length * TOKENS.fact, lastOf(run), secondsOf(run));
  return run;
}

export const DESIGNS = [
  { id: 'single', name: L('One call', 'Một lời gọi'), run: single() },
  { id: 'chain', name: L('Chain with a check', 'Chain có bước kiểm tra'), run: chain() },
  { id: 'orchestrator', name: L('Lead and workers', 'Điều phối và worker'), run: orchestrator() },
  { id: 'evaluator', name: L('Writer and judge', 'Người viết và giám khảo'), run: evaluator() },
  { id: 'combined', name: L('Chain, then judge', 'Chain, rồi giám khảo'), run: combined() },
] as const;
