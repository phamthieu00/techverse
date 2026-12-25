import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { commitChange, createStore, getCommit, head, newRepo, switchBranch, type Files, type Repo, type Store } from './git';
import { historyPanel, TEAMMATE, terminalPanel, YOU } from './story';
import { testMerge, typeCheck, type TestMerge } from './team';

/**
 * Two pull requests that merge without a conflict and break together: Lan
 * renames `vatLine`, Minh adds a new file that calls it by the old name. The
 * same pair lands under three rules, and the pipeline's answer always comes
 * from type-checking the tree that Git produced.
 */

const FILES: Files = {
  'src/tax.ts': ['export function vatLine(order: Order): Line {', "  return { label: 'VAT', amount: order.net * VAT_RATE };", '}'],
  'src/invoice.ts': ["import { vatLine } from './tax';", 'export function invoiceLines(order: Order): Line[] {', '  return [...order.items.map(toLine), vatLine(order)];', '}'],
};
const RENAME: Files = {
  'src/tax.ts': ['export function taxFor(order: Order): Line {', "  return { label: 'VAT', amount: order.net * VAT_RATE };", '}'],
  'src/invoice.ts': ["import { taxFor } from './tax';", 'export function invoiceLines(order: Order): Line[] {', '  return [...order.items.map(toLine), taxFor(order)];', '}'],
};
const CREDIT_NOTE: Files = {
  'src/credit-note.ts': ["import { vatLine } from './tax';", 'export function creditNote(order: Order): Line[] {', '  return order.items.map(negate).concat(vatLine(order));', '}'],
};
const CREDIT_NOTE_REPAIRED: Files = {
  'src/credit-note.ts': ["import { taxFor } from './tax';", 'export function creditNote(order: Order): Line[] {', '  return order.items.map(negate).concat(taxFor(order));', '}'],
};

const RENAME_TITLE = 'refactor: rename vatLine to taxFor (#41)';
const CREDIT_TITLE = 'feat: credit notes (#42)';

const NODES: TraceNode[] = [
  { id: 'lan', kind: 'client', label: L('Lan, PR 41', 'Lan, PR 41'), caption: 'refactor/tax-names', position: { x: 0, y: -70 } },
  { id: 'minh', kind: 'client', label: L('Minh, PR 42', 'Minh, PR 42'), caption: 'feature/credit-note', position: { x: 0, y: 90 } },
  { id: 'main', kind: 'server', label: L('main on the Git server', 'main trên máy chủ Git'), caption: L('protected branch', 'nhánh được bảo vệ'), position: { x: 280, y: 10 } },
  { id: 'ci', kind: 'stage', label: L('Pipeline', 'Pipeline'), caption: 'tsc --noEmit · npm test', position: { x: 540, y: 10 } },
];
const LINKS: TraceLink[] = [
  { id: 'lan-main', a: 'lan', b: 'main', label: L('pull request', 'pull request') },
  { id: 'minh-main', a: 'minh', b: 'main', label: L('pull request', 'pull request') },
  { id: 'main-ci', a: 'main', b: 'ci', label: L('required check', 'check bắt buộc'), logical: true },
];

const CI_MS = 6 * 60_000;

interface World {
  store: Store;
  main: Repo;
  rename: string;
  credit: string;
}

function world(): World {
  const store = createStore();
  const main = newRepo('origin');
  commitChange(store, main, 'feat: invoices with VAT', YOU, FILES);
  const branch = (name: string, title: string, author: string, change: Files) => {
    switchBranch(main, name, true);
    const { sha } = commitChange(store, main, title, author, change);
    switchBranch(main, 'main');
    return sha;
  };
  const rename = branch('refactor/tax-names', RENAME_TITLE, YOU, RENAME);
  const credit = branch('feature/credit-note', CREDIT_TITLE, TEAMMATE, CREDIT_NOTE);
  return { store, main, rename, credit };
}

function checkPanel(result: Pick<TestMerge, 'errors'>, id = 'terminal'): StatePanel {
  return { ...terminalPanel('ci', 'npx tsc --noEmit', result.errors.join('\n')), id };
}

function mainPanel(w: World): StatePanel {
  return historyPanel(w.store, w.main, ['main'], 'main-history', 'main', L('main', 'main'));
}

/** Lands a branch as one squashed commit. */
function squash(w: World, tip: string, title: string, author: string): void {
  commitChange(w.store, w.main, title, author, testMerge(w.store, head(w.main), tip).files);
}

function start(id: string, title: LocalizedText) {
  const w = world();
  const t = traceBuilder({ id: `git-team-${id}`, title, nodes: NODES, links: LINKS, lanes: ['lan', 'minh', 'main', 'ci'] });
  t.phase(L('Two pull requests', 'Hai pull request'));
  t.hop('lan', 'main', { duration: 2000, title: L('PR 41: rename vatLine to taxFor', 'PR 41: đổi tên vatLine thành taxFor'), detail: L('Lan renames the function and fixes the only caller she can see, `src/invoice.ts`.', 'Lan đổi tên hàm và sửa nơi gọi duy nhất cô thấy, `src/invoice.ts`.') });
  t.hop('minh', 'main', { duration: 2000, title: L('PR 42: credit notes', 'PR 42: phiếu hoàn tiền'), detail: L('Minh adds a new file, `src/credit-note.ts`, which imports `vatLine`. He started from the same main, where that name is right.', 'Minh thêm file mới `src/credit-note.ts`, trong đó import `vatLine`. Anh bắt đầu từ cùng một main, nơi cái tên ấy vẫn đúng.') });
  const base = head(w.main);
  const first = testMerge(w.store, base, w.rename);
  const second = testMerge(w.store, base, w.credit);
  t.hop('main', 'ci', {
    duration: CI_MS,
    status: first.errors.length + second.errors.length === 0 ? 'success' : 'error',
    title: L('Both checks are green', 'Cả hai check đều xanh'),
    detail: L(`Each pull request is tested merged into main as it is now, ${base}. Neither contains the other, so neither run can see a problem.`, `Mỗi pull request được test sau khi merge vào main hiện tại, ${base}. Không cái nào chứa cái kia, nên không lượt chạy nào thấy được vấn đề.`),
    state: [checkPanel(first, 'check-41'), checkPanel(second, 'check-42')],
  });
  return { w, t };
}

const mainErrors = (w: World) => typeCheck(getCommit(w.store, head(w.main)).files);

/** Rule 1: a check that was green once is good enough. */
export function staleGreen(): Trace {
  const { w, t } = start('stale', L('Two green pull requests, one red main', 'Hai pull request xanh, một main đỏ'));
  t.phase(L('Merge', 'Merge'));
  squash(w, w.rename, RENAME_TITLE, YOU);
  t.hop('lan', 'main', { duration: 1000, title: L('Merge PR 41', 'Merge PR 41'), detail: L('main moves. The green tick on PR 42 is now about a main that no longer exists.', 'main đi tiếp. Dấu xanh trên PR 42 giờ nói về một main không còn tồn tại.'), state: [mainPanel(w)] });
  const second = testMerge(w.store, head(w.main), w.credit);
  squash(w, w.credit, CREDIT_TITLE, TEAMMATE);
  t.hop('minh', 'main', { duration: 1000, title: L('Merge PR 42', 'Merge PR 42'), detail: L(`Git finds ${second.conflicts.length} conflicts: the two changes touch different files. Git compares lines, it does not know what they mean.`, `Git thấy ${second.conflicts.length} xung đột: hai thay đổi nằm ở các file khác nhau. Git so sánh từng dòng, nó không biết chúng có nghĩa gì.`), state: [mainPanel(w)] });
  const errors = mainErrors(w);
  t.hop('main', 'ci', { duration: CI_MS, status: 'error', title: L('The pipeline on main fails', 'Pipeline trên main thất bại'), detail: L('The file Minh added calls a name that Lan removed. This is a **semantic conflict**: a clean merge of two changes that do not work together.', 'File Minh thêm vào gọi một cái tên mà Lan đã bỏ. Đây là **xung đột ngữ nghĩa** (semantic conflict): merge sạch hai thay đổi không chạy được cùng nhau.'), state: [checkPanel({ errors })] });
  t.local('main', { duration: 1000, status: 'error', title: L('Everybody is blocked', 'Mọi người đều bị chặn'), detail: L('Every branch cut from main now inherits the failure, and nothing can be released until somebody repairs or reverts one of the two.', 'Mọi nhánh tách từ main giờ đều thừa hưởng lỗi, và không thể phát hành gì cho tới khi có người sửa hoặc revert một trong hai thay đổi.') });
  return t.build(
    { ok: errors.length === 0, code: 'main-red', summary: L('Both pull requests were green and main is red: the pair was never tested together.', 'Cả hai pull request đều xanh mà main lại đỏ: cặp này chưa bao giờ được test cùng nhau.') },
    { conflicts: second.conflicts.length, errors: errors.length },
  );
}

/** Rule 2: "Require branches to be up to date before merging". */
export function upToDate(): Trace {
  const { w, t } = start('strict', L('Branches must be up to date', 'Nhánh phải cập nhật với main'));
  t.phase(L('Merge', 'Merge'));
  squash(w, w.rename, RENAME_TITLE, YOU);
  t.hop('lan', 'main', { duration: 1000, title: L('Merge PR 41', 'Merge PR 41'), detail: L('main moves, so PR 42 is behind and its merge button is disabled.', 'main đi tiếp, nên PR 42 bị tụt lại và nút merge của nó bị khoá.'), state: [mainPanel(w)] });
  t.hop('main', 'minh', { duration: 1000, title: L('Update branch', 'Cập nhật nhánh'), detail: L('Minh merges main into his branch. No conflict, one click, and the checks start again.', 'Minh merge main vào nhánh của mình. Không có xung đột, chỉ một cú nhấp, và các check chạy lại.') });
  const second = testMerge(w.store, head(w.main), w.credit);
  t.hop('main', 'ci', { duration: CI_MS, status: 'error', title: L('PR 42 is red', 'PR 42 đỏ'), detail: L('Now the check runs on the code that would really land, and it fails on the pull request instead of on main.', 'Giờ check chạy trên đúng phần mã sẽ lên main, và nó thất bại trên pull request thay vì trên main.'), state: [checkPanel(second)] });
  const repaired = { ...second.files, ...CREDIT_NOTE_REPAIRED };
  const third = typeCheck(repaired);
  t.hop('minh', 'main', { duration: 2000, title: L('Minh pushes the new name', 'Minh push tên mới'), detail: L('A one-line idea, fixed by the person who knows the code, before it touched anybody else.', 'Một chỗ sửa nhỏ, do chính người hiểu đoạn mã đó làm, trước khi nó chạm tới ai khác.') });
  t.hop('main', 'ci', { duration: CI_MS, status: third.length === 0 ? 'success' : 'error', title: L('Third run for PR 42', 'Lượt chạy thứ ba của PR 42'), detail: L('Green. If another pull request had merged in the meantime, Minh would have to update and wait again. With twenty people that becomes a race.', 'Xanh. Nếu trong lúc đó có pull request khác được merge, Minh lại phải cập nhật và chờ tiếp. Với hai mươi người, chuyện này thành một cuộc đua.'), state: [checkPanel({ errors: third })] });
  commitChange(w.store, w.main, CREDIT_TITLE, TEAMMATE, repaired);
  const errors = mainErrors(w);
  t.hop('minh', 'main', { duration: 1000, status: 'success', title: L('Merge PR 42', 'Merge PR 42'), detail: L('main was never red.', 'main chưa bao giờ đỏ.'), state: [mainPanel(w)] });
  return t.build({ ok: errors.length === 0, code: 'main-green', summary: L('main stayed green, at the price of three runs for PR 42 and one person watching the clock.', 'main luôn xanh, với cái giá là ba lượt chạy cho PR 42 và một người phải ngồi canh.') }, { conflicts: second.conflicts.length, errors: errors.length });
}

/** Rule 3: a merge queue tests the future main. */
export function mergeQueue(): Trace {
  const { w, t } = start('queue', L('A merge queue', 'Hàng đợi merge'));
  t.phase(L('Queue', 'Hàng đợi'));
  t.hop('lan', 'main', { duration: 500, title: L('PR 41 joins the queue', 'PR 41 vào hàng đợi'), detail: L('Lan clicks "Merge when ready" and goes back to work.', 'Lan nhấn "Merge when ready" rồi quay lại làm việc.') });
  t.hop('minh', 'main', { duration: 500, title: L('PR 42 joins behind it', 'PR 42 xếp sau'), detail: L('Minh does the same.', 'Minh cũng làm vậy.') });
  const groupOne = testMerge(w.store, head(w.main), w.rename);
  t.local('main', {
    duration: 500,
    title: L('Two merge groups', 'Hai merge group'),
    detail: L('The queue builds temporary branches: main plus 41, and main plus 41 plus 42. Both are tested at the same time, betting that 41 will pass.', 'Hàng đợi tạo các nhánh tạm: main cộng 41, và main cộng 41 cộng 42. Cả hai được test cùng lúc, đặt cược rằng 41 sẽ qua.'),
    state: [{ id: 'groups', nodeId: 'main', title: L('Merge groups', 'Các merge group'), columns: [L('group', 'group'), L('contains', 'chứa')], rows: [['1', 'main + 41'], ['2', 'main + 41 + 42']] }],
  });
  squash(w, w.rename, RENAME_TITLE, YOU);
  const groupTwo = testMerge(w.store, head(w.main), w.credit);
  t.hop('main', 'ci', { duration: CI_MS, status: groupOne.errors.length === 0 ? 'success' : 'error', title: L('Group 1 is green', 'Group 1 xanh'), detail: L('The exact tree that was tested becomes main.', 'Đúng cái tree vừa được test trở thành main.'), state: [checkPanel(groupOne), mainPanel(w)] });
  t.hop('main', 'ci', { duration: 1000, status: 'error', title: L('Group 2 is red', 'Group 2 đỏ'), detail: L('The pair is tested together for the first time, on a branch nobody else uses.', 'Cặp này lần đầu được test cùng nhau, trên một nhánh không ai khác dùng.'), state: [checkPanel(groupTwo)] });
  t.hop('main', 'minh', { duration: 1000, status: 'dropped', title: L('PR 42 is removed from the queue', 'PR 42 bị đưa ra khỏi hàng đợi'), detail: L('Minh gets the failure on his pull request. Anything queued behind 42 is rebuilt without it.', 'Minh nhận lỗi ngay trên pull request của mình. Những gì xếp sau 42 được dựng lại mà không có nó.') });
  const errors = mainErrors(w);
  return t.build({ ok: errors.length === 0, code: 'main-green', summary: L('main advanced to a tree that had passed, and the pull request that did not fit went back to its author.', 'main tiến tới một tree đã qua kiểm tra, còn pull request không khớp quay về với tác giả.') }, { conflicts: groupTwo.conflicts.length, errors: errors.length });
}
