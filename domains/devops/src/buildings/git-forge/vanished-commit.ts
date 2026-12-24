import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import {
  ancestors,
  cherryPick,
  cloneRepo,
  commitChange,
  fetch,
  getCommit,
  head,
  logOneline,
  merge,
  push,
  reflog,
  resetHard,
  revert,
  type Repo,
  type Store,
} from './git';
import { GIT_LINKS, GIT_NODES, pushPacket } from './scenarios';
import { baseWorld, DELIVERY_MARKER, EDITS, fileHas, historyPanel, TEAMMATE, terminalPanel, VAT_MARKER, YOU } from './story';

/**
 * Challenge: yesterday you pushed the VAT change. This morning Minh's push was
 * rejected, he ran `git push --force`, and your commit vanished from main. You
 * then "synced" with `git fetch && git reset --hard origin/main`, so no branch
 * holds it any more. Only the reflog remembers. Diagnostics are rendered from
 * the repositories `incident()` leaves behind.
 */

const NODES: TraceNode[] = [...GIT_NODES, { id: 'ci', kind: 'stage', label: L('Pipeline → production', 'Pipeline → production'), caption: L('deploys every push to main', 'deploy mỗi lần push lên main'), position: { x: 260, y: 160 } }];
const LINKS: TraceLink[] = [...GIT_LINKS, { id: 'origin-ci', a: 'origin', b: 'ci', label: L('push event', 'sự kiện push'), logical: true }];

interface Incident {
  store: Store;
  origin: Repo;
  you: Repo;
  minh: Repo;
  vat: string;
  delivery: string;
  t: ReturnType<typeof traceBuilder>;
}

function deployPanelText(store: Store, sha: string): LocalizedText {
  const files = getCommit(store, sha).files;
  const vat = fileHas(files, VAT_MARKER);
  const delivery = fileHas(files, DELIVERY_MARKER);
  return L(
    `Production runs ${sha}. Invoices ${vat ? 'have' : 'have no'} VAT line; delivery notes ${delivery ? 'show' : 'do not show'} the date.`,
    `Production chạy ${sha}. Hoá đơn ${vat ? 'có' : 'không có'} dòng VAT; phiếu giao hàng ${delivery ? 'có' : 'không có'} ngày giao.`,
  );
}

function incident(id: string): Incident {
  const { store, origin } = baseWorld();
  const you = cloneRepo(store, origin, 'your laptop');
  const minh = cloneRepo(store, origin, "Minh's laptop");
  const t = traceBuilder({ id, title: L('The commit that vanished', 'Commit biến mất'), nodes: NODES, links: LINKS, lanes: ['teammate', 'origin', 'ci', 'you'] });

  t.phase(L('Yesterday', 'Hôm qua'));
  const vat = commitChange(store, you, 'feat: add VAT to invoices', YOU, EDITS.vat);
  const before = head(origin);
  push(store, you, origin, 'plain');
  t.hop('you', 'origin', { duration: 900, status: 'success', title: same('git push'), detail: L(`You push ${vat.sha}: invoices get a VAT line. The pipeline deploys it.`, `Bạn push ${vat.sha}: hoá đơn có thêm dòng VAT. Pipeline triển khai nó.`), packet: pushPacket(store, before, vat.sha, false) });

  t.phase(L('This morning', 'Sáng nay'));
  const delivery = commitChange(store, minh, 'feat: show the delivery date', TEAMMATE, EDITS.delivery);
  const rejected = push(store, minh, origin, 'plain');
  t.hop('teammate', 'origin', { duration: 900, status: 'dropped', title: same('git push'), detail: L(`Minh's main was still at ${before} when he committed ${delivery.sha}. The server already has ${vat.sha} there, so the push is rejected.`, `main của Minh vẫn ở ${before} khi anh ấy commit ${delivery.sha}. Máy chủ đã có ${vat.sha} ở đó, nên lượt push bị từ chối.`), state: [terminalPanel('teammate', 'git push', rejected.output)] });
  const forced = push(store, minh, origin, 'force');
  t.hop('teammate', 'origin', { duration: 900, status: 'error', title: same('git push --force'), detail: L(`In a hurry, Minh forces it. main on the server now points at ${delivery.sha}, whose parent is ${before}.`, `Đang vội, Minh ép push. main trên máy chủ giờ trỏ vào ${delivery.sha}, có commit cha là ${before}.`), packet: pushPacket(store, vat.sha, delivery.sha, true), state: [terminalPanel('teammate', 'git push --force', forced.output)] });
  t.hop('origin', 'ci', { duration: 60_000, title: L('Deploy', 'Triển khai'), detail: deployPanelText(store, head(origin)) });

  t.phase(L('On your laptop', 'Trên laptop của bạn'));
  const fetched = fetch(store, you, origin);
  const reset = resetHard(store, you, 'origin/main');
  t.hop('origin', 'you', {
    duration: 800,
    title: same('git fetch && git reset --hard origin/main'),
    detail: L('Minh says in chat: "main looked weird, just reset to origin". You do. Your main now matches the server exactly.', 'Minh nhắn trong nhóm chat: "main trông lạ lắm, cứ reset về origin là được". Bạn làm theo. main của bạn giờ khớp hệt với máy chủ.'),
    state: [terminalPanel('you', 'git fetch && git reset --hard origin/main', `${fetched}\n${reset}`), historyPanel(store, you, ['main', 'origin/main'], 'history', 'you', L('Your repository', 'Repository của bạn'))],
  });
  return { store, origin, you, minh, vat: vat.sha, delivery: delivery.sha, t };
}

function verdict(inc: Incident, forcedAgain: boolean) {
  const files = getCommit(inc.store, head(inc.origin)).files;
  const vat = fileHas(files, VAT_MARKER);
  const delivery = fileHas(files, DELIVERY_MARKER);
  return { vat, delivery, ok: vat && delivery && !forcedAgain };
}

function finish(inc: Incident, forcedAgain: boolean) {
  const { store, origin, t } = inc;
  t.hop('origin', 'ci', { duration: 60_000, title: L('Deploy', 'Triển khai'), detail: deployPanelText(store, head(origin)), state: [historyPanel(store, origin, ['main'], 'origin-history', 'origin', L('History on origin', 'Lịch sử trên origin'))] });
  const { vat, delivery, ok } = verdict(inc, forcedAgain);
  const summary = ok
    ? L('origin/main has both the VAT line and the delivery date, and nobody had to rewrite shared history again.', 'origin/main có cả dòng VAT lẫn ngày giao hàng, và không ai phải viết lại lịch sử dùng chung thêm lần nào nữa.')
    : L(`origin/main: VAT line ${vat ? 'present' : 'missing'}, delivery date ${delivery ? 'present' : 'missing'}.`, `origin/main: dòng VAT ${vat ? 'có' : 'thiếu'}, ngày giao hàng ${delivery ? 'có' : 'thiếu'}.`);
  return t.build({ ok, summary, code: ok ? 'both-changes' : !vat && delivery ? 'vat-missing' : !delivery && vat ? 'delivery-missing' : 'both-missing' }, { vat, delivery, originTip: head(origin) });
}

// --- Diagnostics -------------------------------------------------------------------------------

function statusOutput(inc: Incident): string {
  const { store, you } = inc;
  const local = ancestors(store, head(you));
  const remote = ancestors(store, you.refs['origin/main'] ?? head(you));
  const ahead = [...local].filter((sha) => !remote.has(sha)).length;
  const behind = [...remote].filter((sha) => !local.has(sha)).length;
  const tracking =
    ahead === 0 && behind === 0
      ? "Your branch is up to date with 'origin/main'."
      : ahead > 0 && behind === 0
        ? `Your branch is ahead of 'origin/main' by ${ahead} commit${ahead === 1 ? '' : 's'}.`
        : behind > 0 && ahead === 0
          ? `Your branch is behind 'origin/main' by ${behind} commit${behind === 1 ? '' : 's'}.`
          : `Your branch and 'origin/main' have diverged,\nand have ${ahead} and ${behind} different commits each, respectively.`;
  return [`On branch ${you.branch}`, tracking, '', 'nothing to commit, working tree clean'].join('\n');
}

function containsOutput(inc: Incident, sha: string): string {
  const { store, you } = inc;
  const lines = Object.entries(you.refs)
    .filter(([, tip]) => ancestors(store, tip).has(sha))
    .map(([ref]) => (ref === you.branch ? `* ${ref}` : `  ${ref.startsWith('origin/') ? `remotes/${ref}` : ref}`));
  return lines.join('\n');
}

function grepOutput(inc: Incident): string {
  const lines = getCommit(inc.store, head(inc.you)).files['src/invoice.ts'] ?? [];
  const hits = lines.map((line, index) => [index + 1, line] as const).filter(([, line]) => line.includes('vatLine'));
  return hits.length > 0 ? hits.map(([n, line]) => `${n}:${line}`).join('\n') : '(no match, exit status 1)';
}

function shell(command: string, output: string): string {
  return output.trim() === '' ? `$ ${command}` : `$ ${command}\n${output}`;
}

// --- Fixes ---------------------------------------------------------------------------------------

type Fix = 'pull' | 'revert' | 'reset-force' | 'cherry-pick' | 'rerun';

function attemptFix(fix: Fix) {
  const inc = incident(`git-vanished-${fix}`);
  const { store, you, origin, t } = inc;
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  let forcedAgain = false;
  let feedback: LocalizedText;
  switch (fix) {
    case 'pull': {
      const fetched = fetch(store, you, origin);
      const merged = merge(store, you, 'origin/main', { author: YOU });
      const pushed = push(store, you, origin, 'plain');
      t.local('you', { duration: 600, title: same('git pull && git push'), detail: L('Nothing to pull and nothing to push: your main already equals origin/main.', 'Không có gì để pull cũng không có gì để push: main của bạn đã bằng đúng origin/main.'), state: [terminalPanel('you', 'git pull && git push', [fetched, merged.output, pushed.output].filter(Boolean).join('\n'))] });
      feedback = L("Already up to date, and Everything up-to-date. After the reset your main is identical to origin/main, so there is nothing to pull or push. The VAT commit is not on either of them.", 'Already up to date, rồi Everything up-to-date. Sau lệnh reset, main của bạn giống hệt origin/main, nên chẳng có gì để pull hay push. Commit VAT không nằm trên cả hai.');
      break;
    }
    case 'revert': {
      const reverted = revert(store, you, inc.delivery, YOU);
      const pushed = push(store, you, origin, 'plain');
      t.hop('you', 'origin', { duration: 900, title: same(`git revert ${inc.delivery} && git push`), detail: L("A new commit undoes Minh's change and is pushed normally.", 'Một commit mới huỷ thay đổi của Minh và được push bình thường.'), state: [terminalPanel('you', `git revert ${inc.delivery} && git push`, `${reverted.output}\n${pushed.output}`)] });
      feedback = L("Reverting Minh's commit removes the delivery date and brings back nothing: your VAT change was never part of his commit, it was simply cut off from main. Now both changes are missing.", 'Revert commit của Minh xoá mất ngày giao hàng mà chẳng mang lại được gì: thay đổi VAT của bạn chưa bao giờ nằm trong commit của anh ấy, nó chỉ bị cắt khỏi main. Giờ cả hai thay đổi đều thiếu.');
      break;
    }
    case 'reset-force': {
      const reset = resetHard(store, you, 'HEAD@{1}');
      const pushed = push(store, you, origin, 'force-with-lease');
      forcedAgain = pushed.status === 'forced';
      t.hop('you', 'origin', { duration: 900, status: 'error', title: same('git reset --hard HEAD@{1} && git push --force-with-lease'), detail: L(`Your main goes back to ${inc.vat}, and the lease passes because your origin/main is fresh from the fetch. The server moves main to ${inc.vat}.`, `main của bạn quay về ${inc.vat}, và lease vẫn qua vì origin/main trên máy bạn vừa được fetch mới. Máy chủ dời main về ${inc.vat}.`), packet: pushPacket(store, inc.delivery, inc.vat, forcedAgain), state: [terminalPanel('you', 'git reset --hard HEAD@{1} && git push --force-with-lease', `${reset}\n${pushed.output}`)] });
      feedback = L(`The VAT line is back, and Minh's delivery date is now the commit that vanished: you repeated his mistake in the other direction. --force-with-lease only protects you from overwriting work you have not fetched; you had just fetched ${inc.delivery}, so it let the overwrite through.`, `Dòng VAT đã trở lại, còn ngày giao hàng của Minh giờ lại thành commit biến mất: bạn lặp lại đúng sai lầm của anh ấy theo chiều ngược lại. --force-with-lease chỉ bảo vệ bạn khỏi việc ghi đè công việc mà bạn chưa fetch; bạn vừa fetch ${inc.delivery} xong, nên nó để lượt ghi đè đi qua.`);
      break;
    }
    case 'cherry-pick': {
      const picked = cherryPick(store, you, inc.vat);
      const pushed = push(store, you, origin, 'plain');
      t.hop('you', 'origin', { duration: 900, status: 'success', title: same(`git cherry-pick ${inc.vat} && git push`), detail: L(`The reflog still knows ${inc.vat}. Cherry-pick applies its change on top of ${inc.delivery} as a new commit ${picked.commit?.sha ?? '?'}, and the push is an ordinary fast-forward.`, `Reflog vẫn nhớ ${inc.vat}. Cherry-pick áp thay đổi của nó lên trên ${inc.delivery} thành commit mới ${picked.commit?.sha ?? '?'}, và lượt push là một fast-forward bình thường.`), packet: pushPacket(store, inc.delivery, head(you), false), state: [terminalPanel('you', `git cherry-pick ${inc.vat} && git push`, `${picked.output}\n${pushed.output}`)] });
      feedback = L(`Fixed. ${inc.vat} was unreachable from every branch but still in your object database, and the reflog gave you its id. Re-applying it on top of the current main restores the VAT line without touching Minh's commit or forcing anything.`, `Đã sửa xong. ${inc.vat} không còn nhánh nào trỏ tới nhưng vẫn nằm trong cơ sở dữ liệu đối tượng của bạn, và reflog cho bạn biết id của nó. Áp lại nó lên trên main hiện tại khôi phục dòng VAT mà không đụng tới commit của Minh hay phải ép push gì cả.`);
      break;
    }
    case 'rerun': {
      t.local('ci', { duration: 500, title: L('Re-run the pipeline', 'Chạy lại pipeline'), detail: L(`The pipeline builds main again, which is still ${head(origin)}.`, `Pipeline build lại main, mà main vẫn là ${head(origin)}.`) });
      feedback = L(`The pipeline faithfully redeploys main, and main is ${head(origin)}, which never contained the VAT change. Production reflects the repository; the repository is what has to change.`, `Pipeline trung thành triển khai lại main, mà main là ${head(origin)}, thứ chưa bao giờ chứa thay đổi VAT. Production phản ánh repository; thứ cần thay đổi là repository.`);
      break;
    }
  }
  return { trace: finish(inc, forcedAgain), feedback };
}

const FIX_IDS: Fix[] = ['pull', 'revert', 'reset-force', 'cherry-pick', 'rerun'];

export const vanishedCommit: ChallengeDefinition = {
  brief: L(
    'Yesterday you shipped VAT lines on invoices. This morning finance reports that new invoices have no VAT again, although the delivery date Minh added this morning is there. Minh mentions his push was rejected, so he used --force, and he told you to reset your main to origin, which you did.',
    'Hôm qua bạn đã phát hành dòng VAT trên hoá đơn. Sáng nay bộ phận tài chính báo hoá đơn mới lại không có VAT, dù ngày giao hàng Minh thêm sáng nay thì có. Minh kể lượt push của anh ấy bị từ chối nên anh ấy dùng --force, và anh ấy bảo bạn reset main về origin, bạn đã làm theo.',
  ),
  objective: L(
    "origin/main contains both your VAT change and Minh's delivery date, and nobody force-pushes again.",
    'origin/main chứa cả thay đổi VAT của bạn lẫn ngày giao hàng của Minh, và không ai phải ép push thêm lần nào nữa.',
  ),
  symptom: () => {
    const inc = incident('git-vanished');
    return finish(inc, false);
  },
  diagnostics: [
    { id: 'log', label: L('History of your main', 'Lịch sử main của bạn'), command: 'git log --oneline -4', run: () => { const inc = incident('diag'); return shell('git log --oneline -4', logOneline(inc.store, inc.you, 'HEAD', 4)); } },
    { id: 'status', label: L('Status of your working copy', 'Trạng thái bản làm việc'), command: 'git status', run: () => shell('git status', statusOutput(incident('diag'))) },
    { id: 'grep', label: L('Look for the VAT line', 'Tìm dòng VAT'), command: 'grep -n vatLine src/invoice.ts', run: () => shell('grep -n vatLine src/invoice.ts', grepOutput(incident('diag'))) },
    { id: 'reflog', label: L('Where HEAD has been', 'HEAD đã từng ở đâu'), command: 'git reflog -5', run: () => shell('git reflog -5', reflog(incident('diag').you, 'HEAD', 5)) },
    { id: 'reflog-origin', label: L('How origin/main moved', 'origin/main đã dịch chuyển ra sao'), command: 'git reflog show origin/main', run: () => shell('git reflog show origin/main', reflog(incident('diag').you, 'origin/main', 5)) },
    {
      id: 'contains',
      label: L('Which branches contain yesterday\'s commit', 'Những nhánh nào chứa commit hôm qua'),
      command: 'git branch -a --contains <commit>',
      run: () => {
        const inc = incident('diag');
        return shell(`git branch -a --contains ${inc.vat}`, containsOutput(inc, inc.vat));
      },
    },
  ],
  fixes: [
    { id: 'pull', label: L('git pull, then git push', 'git pull, rồi git push') },
    { id: 'revert', label: L("Revert Minh's commit and push", 'Revert commit của Minh rồi push') },
    { id: 'reset-force', label: same('git reset --hard HEAD@{1} && git push --force-with-lease') },
    { id: 'cherry-pick', label: L('Cherry-pick your commit from the reflog onto main and push', 'Cherry-pick commit của bạn từ reflog lên main rồi push') },
    { id: 'rerun', label: L('Re-run the deploy pipeline for main', 'Chạy lại pipeline deploy cho main') },
  ],
  attempt(fixId) {
    if (!FIX_IDS.includes(fixId as Fix)) {
      return { solved: false, trace: finish(incident('git-vanished'), false), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const { trace, feedback } = attemptFix(fixId as Fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Finance sees the delivery date but not the VAT line. Which commit is on origin/main now, and what is its parent?', 'Tài chính thấy ngày giao hàng nhưng không thấy dòng VAT. Commit nào đang nằm trên origin/main, và commit cha của nó là gì?'),
    L('No branch contains your commit any more. Does that mean Git has deleted it? Ask the reflog where HEAD has been.', 'Không còn nhánh nào chứa commit của bạn. Điều đó có nghĩa Git đã xoá nó không? Hãy hỏi reflog xem HEAD đã từng ở đâu.'),
    L("You want your change on top of Minh's, as a normal push. Which command copies one commit onto another branch?", 'Bạn muốn thay đổi của mình nằm trên thay đổi của Minh, bằng một lượt push bình thường. Lệnh nào chép một commit sang nhánh khác?'),
  ],
  solution: L(
    "Minh's main was behind, so Git rejected his push; `git push --force` told the server to point main at his commit anyway, and your VAT commit, whose only reference was main, was cut off. Your `git reset --hard origin/main` then moved your own main away from it as well. Nothing was deleted: an unreachable commit stays in the object database until garbage collection, and the reflog (`HEAD@{1}: commit: feat: add VAT to invoices`) still names it. `git cherry-pick` applies that change on top of the current main, and a plain push is a fast-forward. Reverting Minh's work removes the wrong thing, pulling finds nothing, and forcing your old main back would erase Minh's commit the same way. Prevention: protect main against force pushes on the server, and integrate with `git pull --rebase` instead of forcing when a push is rejected.",
    'main của Minh bị tụt lại phía sau, nên Git từ chối lượt push của anh ấy; `git push --force` bảo máy chủ cứ trỏ main vào commit của anh ấy, và commit VAT của bạn, vốn chỉ có main tham chiếu tới, bị cắt rời. Sau đó lệnh `git reset --hard origin/main` của bạn cũng kéo main trên máy bạn ra khỏi nó. Không gì bị xoá cả: một commit không còn ai tham chiếu vẫn nằm trong cơ sở dữ liệu đối tượng cho tới khi garbage collection chạy, và reflog (`HEAD@{1}: commit: feat: add VAT to invoices`) vẫn ghi tên nó. `git cherry-pick` áp thay đổi đó lên trên main hiện tại, và một lượt push bình thường là fast-forward. Revert công việc của Minh là xoá nhầm thứ, pull thì chẳng tìm thấy gì, còn ép main cũ của bạn trở lại sẽ xoá commit của Minh y như cách nó đã xảy ra. Phòng ngừa: bật bảo vệ chống force push cho main trên máy chủ, và khi push bị từ chối thì tích hợp bằng `git pull --rebase` thay vì ép push.',
  ),
};
