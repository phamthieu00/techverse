import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { ancestors, cherryPick, commitChange, createStore, diffStat, getCommit, head, logOneline, merge, mergeBase, newRepo, rebase, revert, switchBranch, type Files, type Repo, type Store } from './git';
import { fileHas, historyPanel, TEAMMATE, terminalPanel, YOU } from './story';

/**
 * Challenge: the VAT branch was merged, broke the delivery notes and was
 * reverted with `git revert -m 1`. The bug is fixed on the same branch and the
 * branch is merged again, but only the fix arrives: its older commits are
 * already ancestors of main, so Git has nothing left to merge. The repository
 * is built with the building's Git model; diagnostics read it.
 */

const BRANCH = 'feature/vat';

const START: Files = {
  'src/invoice.ts': ['export function invoiceLines(order: Order): Line[] {', '  return order.items.map(toLine);', '}'],
  'src/delivery.ts': ['export function parcels(order: Order): number {', '  return invoiceLines(order).length;', '}'],
};
const VAT_HELPER: Files = { 'src/tax.ts': ['export function vatLine(order: Order): Line {', "  return { kind: 'tax', label: 'VAT', amount: order.net * VAT_RATE };", '}'] };
const VAT_INVOICE: Files = { 'src/invoice.ts': ['export function invoiceLines(order: Order): Line[] {', '  return [...order.items.map(toLine), vatLine(order)];', '}'] };
const PARCEL_FIX: Files = { 'src/delivery.ts': ['export function parcels(order: Order): number {', "  return invoiceLines(order).filter((line) => line.kind !== 'tax').length;", '}'] };
const MONEY: Files = { 'src/money.ts': ['export const money = (cents: number) => (cents / 100).toFixed(2);'] };

const NODES: TraceNode[] = [
  { id: 'branch', kind: 'client', label: L('Your branch', 'Nhánh của bạn'), caption: BRANCH, position: { x: 0, y: 0 } },
  { id: 'main', kind: 'server', label: L('main on the server', 'main trên máy chủ'), caption: 'git.example.com:shop/checkout-api', position: { x: 270, y: 0 } },
  { id: 'prod', kind: 'service', label: L('Production', 'Production'), caption: L('runs the tip of main', 'chạy commit mới nhất của main'), position: { x: 540, y: 0 } },
];
const LINKS: TraceLink[] = [
  { id: 'branch-main', a: 'branch', b: 'main', label: 'pull request' },
  { id: 'main-prod', a: 'main', b: 'prod', label: 'deploy', logical: true },
];

interface Incident {
  store: Store;
  repo: Repo;
  /** The first merge commit of the branch. */
  merged: string;
  reverted: string;
  helper: string;
  remerged: string;
  t: ReturnType<typeof traceBuilder>;
}

function behaviour(files: Files) {
  const vat = fileHas(files, 'vatLine(order)]');
  return { vat, helper: 'src/tax.ts' in files, parcelsRight: !vat || fileHas(files, "line.kind !== 'tax'"), money: 'src/money.ts' in files };
}

function productionText(files: Files): LocalizedText {
  const { vat, parcelsRight } = behaviour(files);
  return L(
    `Invoices ${vat ? 'have a' : 'have no'} VAT line. Delivery notes count ${parcelsRight ? 'the right number of parcels' : 'the VAT line as a parcel'}.`,
    `Hoá đơn ${vat ? 'có' : 'không có'} dòng VAT. Phiếu giao hàng đếm ${parcelsRight ? 'đúng số kiện' : 'cả dòng VAT thành một kiện'}.`,
  );
}

const tipFiles = (store: Store, repo: Repo) => getCommit(store, head(repo)).files;

function incident(id: string): Incident {
  const store = createStore();
  const repo = newRepo('origin');
  commitChange(store, repo, 'feat: invoices and delivery notes', YOU, START);
  const t = traceBuilder({ id: `git-remerge-${id}`, title: L('The merge that brought nothing back', 'Lượt merge chẳng mang gì trở lại'), nodes: NODES, links: LINKS, lanes: ['branch', 'main', 'prod'] });
  const panel = () => historyPanel(store, repo, ['main', BRANCH], 'history', 'main', L('History', 'Lịch sử'));
  const deploy = () => {
    const files = tipFiles(store, repo);
    t.hop('main', 'prod', { duration: 60_000, status: behaviour(files).parcelsRight ? 'delivered' : 'error', title: same('Deploy'), detail: productionText(files) });
  };

  t.phase(L('Monday', 'Thứ hai'));
  switchBranch(repo, BRANCH, true);
  const helper = commitChange(store, repo, 'feat: add a VAT helper', YOU, VAT_HELPER).sha;
  commitChange(store, repo, 'feat: print the VAT line on invoices', YOU, VAT_INVOICE);
  switchBranch(repo, 'main');
  commitChange(store, repo, 'docs: how to run the tests', TEAMMATE, { 'README.md': ['npm test'] });
  merge(store, repo, BRANCH, { author: YOU });
  const merged = head(repo);
  t.hop('branch', 'main', { duration: 2000, title: L('Merge the VAT branch', 'Merge nhánh VAT'), detail: L(`Two commits, one merge commit ${merged}.`, `Hai commit, một merge commit ${merged}.`), state: [panel()] });
  deploy();

  t.phase(L('Twenty minutes later', 'Hai mươi phút sau'));
  const undo = revert(store, repo, merged, TEAMMATE, 1);
  const reverted = head(repo);
  t.local('main', { duration: 2000, title: L('Minh reverts the merge', 'Minh revert lượt merge'), detail: L('The right reflex: undo first, understand later.', 'Phản xạ đúng: hoàn tác trước, tìm hiểu sau.'), state: [terminalPanel('main', `git revert -m 1 ${merged}`, undo.output)] });
  deploy();
  commitChange(store, repo, 'feat: format money in one place', TEAMMATE, MONEY);

  t.phase(L('Tuesday', 'Thứ ba'));
  switchBranch(repo, BRANCH);
  commitChange(store, repo, 'fix: do not count tax lines as parcels', YOU, PARCEL_FIX);
  switchBranch(repo, 'main');
  const result = merge(store, repo, BRANCH, { author: YOU });
  t.hop('branch', 'main', { duration: 2000, title: L('Merge the repaired branch', 'Merge nhánh đã sửa'), detail: L('You fixed the parcel count on the same branch and opened a new pull request. Green, approved, merged, no conflict.', 'Bạn đã sửa lỗi đếm kiện ngay trên nhánh đó và mở pull request mới. Xanh, được duyệt, merge, không xung đột.'), state: [terminalPanel('main', `git merge ${BRANCH}`, result.output), panel()] });
  return { store, repo, merged, reverted, helper, remerged: head(repo), t };
}

function finish(inc: Incident, forced = false): Trace {
  const { store, repo, t } = inc;
  const files = tipFiles(store, repo);
  const { vat, helper, parcelsRight, money } = behaviour(files);
  const ok = vat && helper && parcelsRight && money && !forced;
  t.hop('main', 'prod', { duration: 60_000, status: ok ? 'success' : 'error', title: same('Deploy'), detail: productionText(files), state: [historyPanel(store, repo, ['main'], 'main-history', 'main', same('main'))] });
  return t.build(
    {
      ok,
      code: ok ? 'feature-live' : money ? 'vat-missing' : 'work-lost',
      summary: ok
        ? L('Invoices have their VAT line, delivery notes count parcels correctly, and nobody lost a commit.', 'Hoá đơn có dòng VAT, phiếu giao hàng đếm đúng số kiện, và không ai mất commit nào.')
        : money
          ? L('The pull request is merged, and invoices still have no VAT line.', 'Pull request đã được merge, mà hoá đơn vẫn không có dòng VAT.')
          : L('Commits that other people had pushed are gone from main.', 'Các commit người khác đã push biến mất khỏi main.'),
    },
    { vat, helper, parcelsRight, money, forced },
  );
}

// --- Diagnostics ------------------------------------------------------------------------------

function diagnose(command: (inc: Incident) => string, output: (inc: Incident) => string): string {
  const inc = incident('diag');
  const text = output(inc);
  return `$ ${command(inc)}\n${text.trim() === '' ? '(no output)' : text}`;
}

const tipOf = (inc: Incident, ref: string) => head({ ...inc.repo, branch: ref });

/** `git log --oneline a..b`: what b has that a does not. */
function rangeLog(inc: Incident, a: string, b: string): string {
  const have = ancestors(inc.store, tipOf(inc, a));
  return [...ancestors(inc.store, tipOf(inc, b))]
    .filter((sha) => !have.has(sha))
    .map((sha) => getCommit(inc.store, sha))
    .sort((x, y) => y.seq - x.seq)
    .map((commit) => `${commit.sha} ${commit.message}`)
    .join('\n');
}

function grepVat(inc: Incident, ref: string): string[] {
  return Object.entries(getCommit(inc.store, tipOf(inc, ref)).files).flatMap(([path, lines]) => lines.flatMap((line, index) => (line.includes('vatLine') ? [`${ref}:${path}:${index + 1}:${line}`] : [])));
}

function mergeParents(inc: Incident): [string, string] {
  const [ours, theirs] = getCommit(inc.store, inc.remerged).parents;
  if (!ours || !theirs) throw new Error('the second merge has two parents');
  return [ours, theirs];
}

// --- Fixes ------------------------------------------------------------------------------------

type Fix = 'merge-again' | 'rebase' | 'cherry-pick' | 'reset' | 'reapply';
const FIXES: readonly Fix[] = ['merge-again', 'rebase', 'cherry-pick', 'reset', 'reapply'];

function apply(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const inc = incident(fix);
  const { store, repo, t } = inc;
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  switch (fix) {
    case 'merge-again': {
      const result = merge(store, repo, BRANCH, { author: YOU });
      t.local('main', { duration: 2000, title: same(`git merge ${BRANCH}`), detail: L('Every commit of the branch is already an ancestor of main.', 'Mọi commit của nhánh đều đã là tổ tiên của main.'), state: [terminalPanel('main', `git merge ${BRANCH}`, result.output)] });
      return {
        trace: finish(inc),
        feedback: L('Already up to date. A merge asks "which commits do I not have yet?", and main has all of them: the two VAT commits came in with the first merge. That a later commit undid their content does not matter to that question.', 'Already up to date. Merge đặt câu hỏi "mình còn thiếu commit nào?", mà main có đủ cả: hai commit VAT đã vào từ lượt merge đầu. Việc một commit sau đó huỷ nội dung của chúng không liên quan tới câu hỏi ấy.'),
      };
    }
    case 'rebase': {
      switchBranch(repo, BRANCH);
      const result = rebase(store, repo, 'main');
      switchBranch(repo, 'main');
      const merged = merge(store, repo, BRANCH, { author: YOU });
      t.local('branch', { duration: 4000, title: L('Rebase onto main, then merge', 'Rebase lên main rồi merge'), detail: L(`Rebase replays the commits that main does not have. There are ${result.rewritten.length}.`, `Rebase áp lại những commit main chưa có. Có ${result.rewritten.length} commit như vậy.`), state: [terminalPanel('branch', `git rebase main ${BRANCH} && git switch main && git merge ${BRANCH}`, `${result.output}\n${merged.output}`)] });
      return {
        trace: finish(inc),
        feedback: L('A plain rebase picks the same set of commits a merge would, and that set is empty, so the branch simply moves to the tip of main. Recreating the commits with new ids does work, but you have to ask for it: `git rebase --no-ff` onto the original branch point.', 'Rebase thông thường chọn đúng tập commit mà merge sẽ chọn, và tập đó rỗng, nên nhánh chỉ dời tới đầu main. Tạo lại các commit với id mới thì được, nhưng bạn phải yêu cầu rõ: `git rebase --no-ff` về điểm rẽ nhánh ban đầu.'),
      };
    }
    case 'cherry-pick': {
      const result = cherryPick(store, repo, inc.helper);
      t.local('main', { duration: 3000, title: same(`git cherry-pick ${inc.helper}`), detail: L('One of the two commits is copied onto main.', 'Một trong hai commit được chép lên main.'), state: [terminalPanel('main', `git cherry-pick ${inc.helper}`, result.output)] });
      return {
        trace: finish(inc),
        feedback: L('Cherry-pick copies a commit whatever its ancestry, so the helper is back, but nothing calls it: the invoice change is in the other commit. Picking by hand works only if you pick everything, and a reverted merge often holds dozens of commits.', 'Cherry-pick chép một commit bất kể tổ tiên của nó, nên hàm phụ trợ đã trở lại, nhưng không ai gọi nó: thay đổi trên hoá đơn nằm ở commit kia. Nhặt tay chỉ đúng khi nhặt đủ, mà một lượt merge bị revert thường chứa hàng chục commit.'),
      };
    }
    case 'reset': {
      repo.refs.main = inc.merged;
      merge(store, repo, BRANCH, { author: YOU });
      t.hop('branch', 'main', { duration: 3000, status: 'error', title: L('Rewind main and force-push', 'Tua lại main rồi force push'), detail: L(`main goes back to ${inc.merged}, then the repaired branch is merged on top.`, `main quay về ${inc.merged}, rồi nhánh đã sửa được merge lên trên.`), state: [terminalPanel('branch', 'git push --force', ` + ${inc.remerged}...${head(repo)} main -> main (forced update)`)] });
      return {
        trace: finish(inc, true),
        feedback: L("The VAT line is back, and Minh's money formatter, pushed after the revert, is gone, together with everyone's trust in main. Shared history is not yours to rewind; the fix for a bad commit is another commit.", 'Dòng VAT đã trở lại, còn hàm định dạng tiền Minh push sau lượt revert thì mất, cùng với niềm tin của mọi người vào main. Lịch sử dùng chung không phải thứ bạn được tua lại; cách sửa một commit sai là thêm một commit nữa.'),
      };
    }
    case 'reapply': {
      const result = revert(store, repo, inc.reverted, YOU);
      t.local('main', { duration: 3000, status: 'success', title: same(`git revert ${inc.reverted}`), detail: L('The revert is an ordinary commit with one parent, so it can be reverted like any other.', 'Lượt revert là một commit bình thường có một commit cha, nên có thể revert nó như mọi commit khác.'), state: [terminalPanel('main', `git revert ${inc.reverted}`, result.output)] });
      return {
        trace: finish(inc),
        feedback: L('Fixed. Reverting the revert puts the content of both VAT commits back, the parcel fix is already there, and nobody has to rewrite anything.', 'Đã sửa xong. Revert chính lượt revert đưa nội dung của cả hai commit VAT trở lại, bản sửa đếm kiện đã có sẵn, và không ai phải viết lại lịch sử.'),
      };
    }
  }
}

export const lostRemerge: ChallengeDefinition = {
  brief: L(
    'On Monday your VAT branch went live and delivery notes started counting the VAT line as a parcel, so Minh reverted the merge. On Tuesday you fixed the parcel count on the same branch and merged it again: green checks, two approvals, no conflict. Finance now asks why invoices still have no VAT line. The code is on your branch, and the pull request says "Merged".',
    'Hôm thứ hai, nhánh VAT của bạn lên production và phiếu giao hàng bắt đầu đếm cả dòng VAT thành một kiện, nên Minh đã revert lượt merge. Thứ ba bạn sửa lỗi đếm kiện ngay trên nhánh đó rồi merge lại: check xanh, hai người duyệt, không xung đột. Giờ bộ phận tài chính hỏi vì sao hoá đơn vẫn không có dòng VAT. Mã nằm trên nhánh của bạn, và pull request ghi "Merged".',
  ),
  objective: L("main has the VAT line, the parcel fix and Minh's later work, without a force push.", 'main có dòng VAT, bản sửa đếm kiện và phần việc sau đó của Minh, không cần force push.'),
  symptom: () => finish(incident('symptom')),
  diagnostics: [
    { id: 'log', label: L('History of main', 'Lịch sử của main'), command: 'git log --oneline main', run: () => diagnose(() => 'git log --oneline main', (inc) => logOneline(inc.store, inc.repo, 'main', 12)) },
    { id: 'grep', label: L('Where is vatLine?', 'vatLine nằm ở đâu?'), command: 'git grep -n vatLine main feature/vat', run: () => diagnose(() => `git grep -n vatLine main ${BRANCH}`, (inc) => [...grepVat(inc, 'main'), ...grepVat(inc, BRANCH)].join('\n')) },
    { id: 'range', label: L('What does the branch have that main lacks?', 'Nhánh có gì mà main thiếu?'), command: 'git log --oneline main..feature/vat', run: () => diagnose(() => `git log --oneline main..${BRANCH}`, (inc) => rangeLog(inc, 'main', BRANCH)) },
    {
      id: 'second',
      label: L('What did the second merge change?', 'Lượt merge thứ hai đã đổi gì?'),
      command: 'git diff --stat <merge>^1 <merge>',
      run: () => diagnose((inc) => `git diff --stat ${inc.remerged}^1 ${inc.remerged}`, (inc) => diffStat(getCommit(inc.store, mergeParents(inc)[0]).files, getCommit(inc.store, inc.remerged).files)),
    },
    {
      id: 'base',
      label: L('Where did the second merge start from?', 'Lượt merge thứ hai tính từ đâu?'),
      command: 'git merge-base <merge>^1 <merge>^2',
      run: () =>
        diagnose(
          (inc) => `git log --oneline -1 $(git merge-base ${inc.remerged}^1 ${inc.remerged}^2)`,
          (inc) => {
            const base = mergeBase(inc.store, ...mergeParents(inc));
            return base ? `${base} ${getCommit(inc.store, base).message}` : '';
          },
        ),
    },
    {
      id: 'undo',
      label: L('What did the revert change?', 'Lượt revert đã đổi gì?'),
      command: 'git show --stat --oneline <revert>',
      run: () => diagnose((inc) => `git show --stat --oneline ${inc.reverted}`, (inc) => `${inc.reverted} ${getCommit(inc.store, inc.reverted).message}\n${diffStat(getCommit(inc.store, inc.merged).files, getCommit(inc.store, inc.reverted).files)}`),
    },
  ],
  fixes: [
    { id: 'merge-again', label: L('Merge the branch once more', 'Merge nhánh thêm một lần nữa') },
    { id: 'rebase', label: L('Rebase the branch onto main, then merge it', 'Rebase nhánh lên main rồi merge') },
    { id: 'cherry-pick', label: L('Cherry-pick the VAT helper commit onto main', 'Cherry-pick commit hàm phụ trợ VAT lên main') },
    { id: 'reset', label: L('Rewind main to before the revert, merge the branch, force-push', 'Tua main về trước lượt revert, merge nhánh, force push') },
    { id: 'reapply', label: L("Revert Minh's revert commit", 'Revert chính commit revert của Minh') },
  ],
  attempt(fixId) {
    const fix = FIXES.find((id) => id === fixId);
    if (!fix) return { solved: false, trace: finish(incident('symptom')), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { trace, feedback } = apply(fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Compare what the second merge changed with what your branch contains. What did it bring, and what not?', 'Hãy so sánh lượt merge thứ hai đã đổi gì với những gì nhánh của bạn chứa. Nó mang vào thứ gì, và thiếu thứ gì?'),
    L('Git merges from the merge base onwards. After Monday, on which side of the merge base are your two VAT commits?', 'Git merge tính từ merge base trở đi. Sau hôm thứ hai, hai commit VAT của bạn nằm ở phía nào của merge base?'),
    L("Your commits are in main's history; a later commit removes their content. Which commit is that, and what undoes a commit?", 'Các commit của bạn có trong lịch sử main; một commit sau đó gỡ nội dung của chúng. Đó là commit nào, và lệnh nào hoàn tác một commit?'),
  ],
  solution: L(
    '`git revert -m 1` undoes the **content** of a merge, not the merge: the two VAT commits stay ancestors of main. When the branch came back with one more commit, the merge base was the last commit already merged, so Git compared from there and found only the parcel fix. The missing lines were not a conflict either: seen from that base, main removed them on purpose and the branch did not touch them. Reverting the revert puts the content back, and Git titles such a commit `Reapply "…"` (since 2.43). The other correct route is to recreate the branch with new commit ids, `git rebase --no-ff <branch point>`, and merge that. Whoever reverts a merge should write this into the revert message, because the person who needs it is somebody else, days later.',
    '`git revert -m 1` hoàn tác **nội dung** của lượt merge, không phải bản thân lượt merge: hai commit VAT vẫn là tổ tiên của main. Khi nhánh quay lại với thêm một commit, merge base là commit cuối cùng đã được merge, nên Git so sánh từ đó và chỉ thấy bản sửa đếm kiện. Những dòng bị thiếu cũng không gây xung đột: nhìn từ base đó, main đã chủ ý xoá chúng còn nhánh thì không đụng tới. Revert chính lượt revert đưa nội dung trở lại, và Git đặt tiêu đề cho commit như vậy là `Reapply "…"` (từ bản 2.43). Con đường đúng còn lại là tạo lại nhánh với commit id mới, `git rebase --no-ff <điểm rẽ nhánh>`, rồi merge nhánh đó. Ai revert một lượt merge nên ghi điều này vào message của commit revert, vì người cần tới nó là một người khác, vài ngày sau.',
  ),
};
