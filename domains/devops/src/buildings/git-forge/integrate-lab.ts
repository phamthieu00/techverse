import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { cloneRepo, commitChange, fetch, hasChange, head, isAncestor, isLinear, merge, push, rebase, type PushMode, type PushStatus } from './git';
import { GIT_LINKS, GIT_NODES, pushPacket } from './scenarios';
import { baseWorld, EDITS, historyPanel, TEAMMATE, terminalPanel, YOU } from './story';

/**
 * The lab: two local commits on main, and a teammate who pushed first. The
 * learner picks the commands (fetch or not, how to integrate, how to push)
 * and the model runs them exactly in that order.
 */

export type Integrate = 'none' | 'merge' | 'rebase' | 'ff-only';

export interface IntegrateSettings {
  fetch: boolean;
  integrate: Integrate;
  push: PushMode;
}

export function integrateSettings(config: LabConfig): IntegrateSettings {
  const integrate = config.integrate;
  const mode = config.push;
  return {
    fetch: config.fetch === true,
    integrate: integrate === 'merge' || integrate === 'rebase' || integrate === 'ff-only' ? integrate : 'none',
    push: mode === 'force' || mode === 'force-with-lease' ? mode : 'plain',
  };
}

const YOUR_MESSAGES = ['feat: add VAT to invoices', 'test: cover the VAT line'];

const INTEGRATE_COMMAND: Record<Integrate, string> = {
  none: '',
  merge: 'git merge origin/main',
  rebase: 'git rebase origin/main',
  'ff-only': 'git merge --ff-only origin/main',
};

const PUSH_COMMAND: Record<PushMode, string> = {
  plain: 'git push',
  force: 'git push --force',
  'force-with-lease': 'git push --force-with-lease',
};

export function runIntegrateLab(settings: IntegrateSettings): Trace {
  const { store, origin, base } = baseWorld();
  const you = cloneRepo(store, origin, 'your laptop');
  const minh = cloneRepo(store, origin, "Minh's laptop");
  const t = traceBuilder({ id: 'git-integrate-lab', title: L('Get your commits onto origin/main', 'Đưa commit của bạn lên origin/main'), nodes: GIT_NODES, links: GIT_LINKS, lanes: ['teammate', 'origin', 'you'] });
  const yourPanel = () => historyPanel(store, you, ['main', 'origin/main'], 'history', 'you', L('Your repository', 'Repository của bạn'));

  t.phase(L('Before you sync', 'Trước khi bạn đồng bộ'));
  commitChange(store, you, YOUR_MESSAGES[0] ?? '', YOU, EDITS.vat);
  commitChange(store, you, YOUR_MESSAGES[1] ?? '', YOU, EDITS.vatTest);
  t.local('you', {
    duration: 1500,
    title: same('git commit ×2'),
    detail: L(`You commit two small changes on main, on top of ${base[1]}. Nothing has left your laptop yet.`, `Bạn commit hai thay đổi nhỏ trên main, nằm trên ${base[1]}. Chưa có gì rời khỏi laptop của bạn.`),
    state: [yourPanel()],
  });
  const minhBefore = head(origin);
  const minhCommit = commitChange(store, minh, 'feat: show the delivery date', TEAMMATE, EDITS.delivery);
  push(store, minh, origin, 'plain');
  t.hop('teammate', 'origin', {
    duration: 900,
    title: same('git push'),
    detail: L(`Minh pushes ${minhCommit.sha} first. origin/main is now ${minhCommit.sha}, but your laptop does not know that until it fetches.`, `Minh push ${minhCommit.sha} trước. origin/main giờ là ${minhCommit.sha}, nhưng laptop của bạn không hề biết cho tới khi nó fetch.`),
    packet: pushPacket(store, minhBefore, minhCommit.sha, false),
  });

  t.phase(L('Your commands', 'Các lệnh của bạn'));
  if (settings.fetch) {
    const output = fetch(store, you, origin);
    t.hop('origin', 'you', {
      duration: 700,
      title: same('git fetch'),
      detail: L(`Your origin/main moves to ${minhCommit.sha}. Your own main is untouched: fetch only updates what you know about the remote.`, `origin/main trên máy bạn dời tới ${minhCommit.sha}. main của bạn vẫn nguyên: fetch chỉ cập nhật những gì bạn biết về remote.`),
      state: [terminalPanel('you', 'git fetch', output), yourPanel()],
    });
  } else {
    t.local('you', { duration: 1, title: L('No fetch', 'Không fetch'), detail: L(`Without a fetch, origin/main on your laptop still says ${base[1]}, as of your last contact with the server.`, `Không fetch thì origin/main trên laptop của bạn vẫn ghi ${base[1]}, đúng như lần cuối bạn liên lạc với máy chủ.`) });
  }

  let integrateKind = 'none';
  let rewritten = 0;
  if (settings.integrate !== 'none') {
    const command = INTEGRATE_COMMAND[settings.integrate];
    const before = head(you);
    let output: string;
    let detail: LocalizedText;
    if (settings.integrate === 'rebase') {
      const result = rebase(store, you, 'origin/main');
      integrateKind = result.kind;
      rewritten = result.rewritten.length;
      output = result.output;
      detail =
        result.kind === 'rebased'
          ? L(`Your two commits are replayed on top of ${minhCommit.sha}. They get new ids (${result.rewritten.map(([from, to]) => `${from} → ${to}`).join(', ')}) because their parent changed. History stays a straight line.`, `Hai commit của bạn được áp lại lên trên ${minhCommit.sha}. Chúng nhận id mới (${result.rewritten.map(([from, to]) => `${from} → ${to}`).join(', ')}) vì commit cha đã đổi. Lịch sử vẫn là một đường thẳng.`)
          : L('Your branch already contains origin/main as you know it, so there is nothing to replay.', 'Nhánh của bạn đã chứa origin/main theo những gì bạn biết, nên chẳng có gì để áp lại.');
    } else {
      const result = merge(store, you, 'origin/main', { ffOnly: settings.integrate === 'ff-only', author: YOU });
      integrateKind = result.kind;
      output = result.output;
      detail = {
        'up-to-date': L('Already up to date: origin/main as you know it is already in your history.', 'Already up to date: origin/main theo những gì bạn biết đã có sẵn trong lịch sử của bạn.'),
        'fast-forward': L('Your main fast-forwards.', 'main của bạn được fast-forward.'),
        merge: L(`A merge commit ${head(you)} joins your work and Minh's. Both are kept, but the history now forks and rejoins.`, `Một merge commit ${head(you)} nối công việc của bạn với của Minh. Cả hai đều được giữ, nhưng lịch sử giờ rẽ ra rồi nhập lại.`),
        conflict: L('The merge stopped on a conflict.', 'Merge dừng lại vì xung đột.'),
        'not-possible': L(`Your main and origin/main have each moved on from ${base[1]}, so neither contains the other and a fast-forward is impossible. --ff-only refuses instead of creating a merge commit.`, `main của bạn và origin/main đều đã đi tiếp từ ${base[1]}, nên không bên nào chứa bên kia và không thể fast-forward. --ff-only từ chối thay vì tạo merge commit.`),
      }[result.kind];
    }
    t.local('you', { duration: 400, status: before === head(you) && integrateKind !== 'up-to-date' ? 'error' : 'info', title: same(command), detail, state: [terminalPanel('you', command, output), yourPanel()] });
  }

  const before = origin.refs.main;
  const pushed = push(store, you, origin, settings.push);
  const lostTeammate = !isAncestor(store, minhCommit.sha, head(origin));
  const pushDetail: Record<PushStatus, LocalizedText> = {
    'fast-forward': L(`origin/main (${before}) is an ancestor of what you push, so this is a fast-forward and it is accepted.`, `origin/main (${before}) là tổ tiên của thứ bạn push, nên đây là fast-forward và được chấp nhận.`),
    forced: lostTeammate
      ? L(`The server is told to move main to ${head(you)} even though that does not contain ${before}. It obeys: Minh's commit ${minhCommit.sha} is no longer on main.`, `Máy chủ bị yêu cầu dời main tới ${head(you)} dù nó không chứa ${before}. Máy chủ làm theo: commit ${minhCommit.sha} của Minh không còn trên main.`)
      : L('Forced, but the update happened to be a fast-forward anyway, so nothing was lost.', 'Có ép, nhưng lượt cập nhật này vốn đã là fast-forward, nên không mất gì.'),
    'up-to-date': L('Everything up-to-date.', 'Everything up-to-date.'),
    'fetch-first': L(`Rejected: origin/main is ${before}, a commit your laptop has never seen, so the server cannot fast-forward and Git asks you to fetch first.`, `Bị từ chối: origin/main là ${before}, một commit laptop của bạn chưa từng thấy, nên máy chủ không thể fast-forward và Git bảo bạn fetch trước.`),
    'non-fast-forward': L(`Rejected: you know about ${before}, but your main does not contain it. Pushing would throw it away, so the server refuses.`, `Bị từ chối: bạn biết tới ${before}, nhưng main của bạn không chứa nó. Push lên sẽ vứt bỏ nó, nên máy chủ từ chối.`),
    'stale-info': L(`Rejected: --force-with-lease only overwrites main if it is still where your origin/main says (${you.refs['origin/main'] ?? '?'}). It is ${before} now, so the lease fails and Minh's work is safe.`, `Bị từ chối: --force-with-lease chỉ ghi đè main nếu nó vẫn ở đúng chỗ origin/main trên máy bạn ghi (${you.refs['origin/main'] ?? '?'}). Giờ nó là ${before}, nên lease thất bại và công việc của Minh được an toàn.`),
  };
  t.hop('you', 'origin', {
    duration: 900,
    status: pushed.accepted ? (lostTeammate ? 'error' : 'success') : 'dropped',
    title: same(PUSH_COMMAND[settings.push]),
    detail: pushDetail[pushed.status],
    packet: pushPacket(store, before, head(you), pushed.status === 'forced'),
    state: [terminalPanel('you', PUSH_COMMAND[settings.push], pushed.output)],
  });
  t.local('origin', { duration: 1, title: L('origin/main afterwards', 'origin/main sau đó'), detail: L(`main on the server is ${head(origin)}.`, `main trên máy chủ là ${head(origin)}.`), state: [historyPanel(store, origin, ['main'], 'origin-history', 'origin', L('History on origin', 'Lịch sử trên origin'))] });

  const tip = head(origin);
  const facts = {
    pushStatus: pushed.status,
    integrate: integrateKind,
    rewritten,
    yoursOnOrigin: YOUR_MESSAGES.every((message) => hasChange(store, tip, message)),
    teammateKept: !lostTeammate,
    linear: isLinear(store, tip, base[1]),
    originTip: tip,
  };
  const checks = integrateChecks(facts);
  const ok = checks.every((check) => check.passed);
  return t.build(
    {
      ok,
      code: ok ? 'as-intended' : 'not-yet',
      summary: {
        en: `Push: ${pushed.status}. ${checks.map((check) => `${check.label.en}: ${check.passed ? 'yes' : 'no'}`).join(' · ')}`,
        vi: `Push: ${pushed.status}. ${checks.map((check) => `${check.label.vi}: ${check.passed ? 'có' : 'không'}`).join(' · ')}`,
      },
    },
    facts,
  );
}

function integrateChecks(facts: Record<string, string | number | boolean>): LabCheckResult[] {
  return [
    { id: 'yours-on-origin', label: L('Both of your commits are on origin/main', 'Cả hai commit của bạn đều có trên origin/main'), passed: facts.yoursOnOrigin === true, detail: L(`Last push: ${String(facts.pushStatus)}.`, `Lần push gần nhất: ${String(facts.pushStatus)}.`) },
    { id: 'teammate-kept', label: L("Minh's commit is still on origin/main", 'Commit của Minh vẫn còn trên origin/main'), passed: facts.teammateKept === true },
    { id: 'linear', label: L('origin/main stays linear: no merge commit', 'origin/main vẫn tuyến tính: không có merge commit'), passed: facts.yoursOnOrigin === true && facts.linear === true, detail: L(`origin/main is now ${String(facts.originTip)}.`, `origin/main giờ là ${String(facts.originTip)}.`) },
  ];
}

export const integrateLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    "Publish your two commits to origin/main without losing Minh's commit and without a merge commit: the team keeps main linear.",
    'Đưa hai commit của bạn lên origin/main mà không làm mất commit của Minh và không tạo merge commit: nhóm giữ main tuyến tính.',
  ),
  brief: L(
    'The team works trunk-based: small commits straight on main, and main must stay a straight line. You have two local commits. While you were writing them, Minh pushed one of his own. Choose the commands you run, in this order: an optional git fetch, a way to integrate origin/main into your main, and a push.',
    'Nhóm làm việc theo kiểu trunk-based: commit nhỏ thẳng lên main, và main phải luôn là một đường thẳng. Bạn có hai commit trên máy. Trong lúc bạn viết chúng, Minh đã push một commit của anh ấy. Hãy chọn các lệnh bạn chạy, theo đúng thứ tự: git fetch (tuỳ chọn), một cách tích hợp origin/main vào main của bạn, và một lệnh push.',
  ),
  params: [
    { id: 'fetch', kind: 'toggle', label: L('1. Run git fetch first', '1. Chạy git fetch trước'), help: L('Downloads new commits and moves origin/main; never touches your own branch.', 'Tải commit mới về và dời origin/main; không bao giờ đụng tới nhánh của bạn.'), default: false },
    {
      id: 'integrate',
      kind: 'select',
      label: L('2. Integrate origin/main', '2. Tích hợp origin/main'),
      options: [
        { value: 'none', label: L('(nothing)', '(không làm gì)') },
        { value: 'merge', label: same('git merge origin/main') },
        { value: 'rebase', label: same('git rebase origin/main') },
        { value: 'ff-only', label: same('git merge --ff-only origin/main') },
      ],
      default: 'none',
    },
    {
      id: 'push',
      kind: 'select',
      label: L('3. Push', '3. Push'),
      options: [
        { value: 'plain', label: same('git push') },
        { value: 'force', label: same('git push --force') },
        { value: 'force-with-lease', label: same('git push --force-with-lease') },
      ],
      default: 'plain',
    },
  ],
  simulate: (config) => runIntegrateLab(integrateSettings(config)),
  evaluate: (trace) => integrateChecks(trace.facts ?? {}),
};
