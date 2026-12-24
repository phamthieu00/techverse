import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { cloneRepo, commitChange, fetch, getCommit, head, merge, mergeBase, push, switchBranch, type Repo, type Store } from './git';
import { baseWorld, EDITS, historyPanel, TEAMMATE, terminalPanel, YOU } from './story';

/**
 * Three ways a feature branch comes home: main has not moved (fast-forward),
 * main moved elsewhere (a merge commit with two parents), and main changed
 * the same line (a conflict that Git refuses to guess about).
 */

export const GIT_NODES: TraceNode[] = [
  { id: 'teammate', kind: 'client', label: L("Minh's laptop", 'Laptop của Minh'), caption: 'main', position: { x: 0, y: 0 } },
  { id: 'origin', kind: 'server', label: L('origin (Git server)', 'origin (máy chủ Git)'), caption: 'git.example.com:shop/checkout-api', position: { x: 260, y: 0 } },
  { id: 'you', kind: 'client', label: L('Your laptop', 'Laptop của bạn'), caption: 'main · feature/vat', position: { x: 520, y: 0 } },
];

export const GIT_LINKS: TraceLink[] = [
  { id: 'teammate-origin', a: 'teammate', b: 'origin', label: 'SSH' },
  { id: 'you-origin', a: 'you', b: 'origin', label: 'SSH' },
];

export function pushPacket(store: Store, before: string | undefined, after: string, forced: boolean): Packet {
  return {
    id: `push-${after}`,
    summary: forced ? `+ ${before ?? '0000000'}...${after} main -> main (forced update)` : `${before ?? '0000000'}..${after} main -> main`,
    tone: 'data',
    layers: [
      {
        name: 'Git',
        summary: 'git-receive-pack',
        fields: [
          { name: 'Ref', value: 'refs/heads/main' },
          { name: 'Old → new', value: `${before ?? '0000000'} → ${after}`, note: L('The server only moves main if the old value is still what it has, and, unless forced, if the new commit descends from it.', 'Máy chủ chỉ dịch main nếu giá trị cũ vẫn đúng là giá trị nó đang giữ và, trừ khi bị ép, nếu commit mới là hậu duệ của nó.') },
          { name: 'Tip', value: getCommit(store, after).message },
        ],
      },
    ],
  };
}

type Kind = 'fast-forward' | 'three-way' | 'conflict';

function story(kind: Kind): Trace {
  const { store, origin } = baseWorld();
  const you: Repo = cloneRepo(store, origin, 'your laptop');
  const minh: Repo = cloneRepo(store, origin, "Minh's laptop");
  const t = traceBuilder({
    id: `git-merge-${kind}`,
    title: { 'fast-forward': L('Merge: fast-forward', 'Merge: fast-forward'), 'three-way': L('Merge: three-way', 'Merge: ba chiều'), conflict: L('Merge: conflict', 'Merge: xung đột') }[kind],
    nodes: GIT_NODES,
    links: GIT_LINKS,
    lanes: ['teammate', 'origin', 'you'],
  });
  const panel = () => historyPanel(store, you, ['main', 'feature/vat', 'origin/main'], 'history', 'you', L('Your repository', 'Repository của bạn'));

  t.phase(L('Your branch', 'Nhánh của bạn'));
  switchBranch(you, 'feature/vat', true);
  const forkPoint = head(you);
  const first = commitChange(store, you, 'feat: add VAT to invoices', YOU, EDITS.vat);
  const second = kind === 'conflict' ? commitChange(store, you, 'fix: use the 20% VAT rate', YOU, EDITS.rate20) : commitChange(store, you, 'test: cover the VAT line', YOU, EDITS.vatTest);
  t.local('you', {
    duration: 1800,
    title: same('git switch -c feature/vat · git commit ×2'),
    detail: L(
      `A branch is only a name for a commit. feature/vat starts at ${forkPoint}, and each commit moves it forward: ${first.sha}, then ${second.sha}. Each commit records its parent, so the history is a chain you can walk back.`,
      `Một nhánh chỉ là cái tên trỏ vào một commit. feature/vat bắt đầu ở ${forkPoint}, và mỗi commit đẩy nó tiến lên: ${first.sha}, rồi ${second.sha}. Mỗi commit ghi lại commit cha của nó, nên lịch sử là một chuỗi có thể lần ngược lại.`,
    ),
    state: [panel()],
  });

  t.phase(L('Meanwhile on main', 'Trong lúc đó trên main'));
  if (kind === 'fast-forward') {
    t.local('origin', { duration: 1, title: L('main stays put', 'main đứng yên'), detail: L(`Nobody else pushes. origin/main is still ${forkPoint}, the commit your branch started from.`, `Không ai khác push. origin/main vẫn là ${forkPoint}, đúng commit mà nhánh của bạn bắt đầu.`) });
  } else {
    const before = head(origin);
    const theirs = kind === 'conflict' ? commitChange(store, minh, 'fix: use the 21% VAT rate', TEAMMATE, EDITS.rate21) : commitChange(store, minh, 'feat: show the delivery date', TEAMMATE, EDITS.delivery);
    push(store, minh, origin, 'plain');
    t.hop('teammate', 'origin', {
      duration: 900,
      title: same('git push'),
      detail:
        kind === 'conflict'
          ? L(`Minh changes the same line you did, VAT_RATE in src/config.ts, but to 0.21, and pushes ${theirs.sha}.`, `Minh sửa đúng dòng bạn đã sửa, VAT_RATE trong src/config.ts, nhưng thành 0.21, rồi push ${theirs.sha}.`)
          : L(`Minh pushes ${theirs.sha}, which touches only src/delivery.ts. main has moved on from where your branch started.`, `Minh push ${theirs.sha}, chỉ đụng tới src/delivery.ts. main đã đi tiếp khỏi chỗ nhánh của bạn bắt đầu.`),
      packet: pushPacket(store, before, theirs.sha, false),
    });
  }

  t.phase(L('Merge', 'Merge'));
  switchBranch(you, 'main');
  const fetched = fetch(store, you, origin);
  merge(store, you, 'origin/main', { ffOnly: true, author: YOU });
  t.hop('origin', 'you', {
    duration: 700,
    title: same('git switch main · git pull --ff-only'),
    detail: fetched
      ? L(`Your main catches up with origin/main by fast-forwarding to ${head(you)}.`, `main của bạn bắt kịp origin/main bằng cách fast-forward tới ${head(you)}.`)
      : L('Already up to date: nothing new on origin.', 'Already up to date: origin không có gì mới.'),
    state: [terminalPanel('you', 'git pull --ff-only', fetched || 'Already up to date.'), panel()],
  });
  const base = mergeBase(store, head(you), second.sha) ?? '';
  const result = merge(store, you, 'feature/vat', { author: YOU });
  const explain: Record<Kind, LocalizedText> = {
    'fast-forward': L(
      `main (${forkPoint}) is an ancestor of feature/vat, so there is nothing to combine: Git just moves the main label forward to ${second.sha}. No new commit is created and history stays a straight line.`,
      `main (${forkPoint}) là tổ tiên của feature/vat, nên chẳng có gì phải kết hợp: Git chỉ việc dời nhãn main tới ${second.sha}. Không có commit mới nào và lịch sử vẫn là một đường thẳng.`,
    ),
    'three-way': L(
      `The two lines of work share the merge base ${base}. Git compares both tips with it: you changed src/invoice.ts, Minh changed src/delivery.ts, so each side's change is taken and recorded in a new merge commit ${head(you)} with two parents.`,
      `Hai nhánh công việc có chung merge base là ${base}. Git so sánh cả hai đầu nhánh với nó: bạn sửa src/invoice.ts, Minh sửa src/delivery.ts, nên thay đổi của mỗi bên đều được lấy và ghi vào một merge commit mới ${head(you)} có hai cha.`,
    ),
    conflict: L(
      `Against the merge base ${base}, both sides changed the same line of src/config.ts in different ways. Git will not guess which VAT rate is right: it stops, writes both versions between <<<<<<< and >>>>>>> markers, and waits for a person.`,
      `So với merge base ${base}, cả hai bên đều sửa cùng một dòng của src/config.ts theo hai cách khác nhau. Git không đoán xem mức VAT nào mới đúng: nó dừng lại, ghi cả hai phiên bản vào giữa hai dấu <<<<<<< và >>>>>>>, rồi chờ con người quyết định.`,
    ),
  };
  t.local('you', { duration: 400, status: result.kind === 'conflict' ? 'error' : 'success', title: same('git merge feature/vat'), detail: explain[kind], state: [terminalPanel('you', 'git merge feature/vat', result.output), panel()] });

  if (result.kind === 'conflict') {
    return t.build(
      {
        ok: false,
        code: 'conflict',
        summary: L('The merge stopped on a conflict in src/config.ts. Nothing was committed or pushed until someone decides the VAT rate, edits the file, runs git add and commits.', 'Merge dừng lại vì xung đột trong src/config.ts. Không gì được commit hay push cho tới khi có người quyết định mức VAT, sửa file, chạy git add rồi commit.'),
      },
      { kind: result.kind, conflicts: result.conflicts.join(',') },
    );
  }

  t.phase(L('Publish', 'Xuất bản'));
  const before = origin.refs.main;
  const pushed = push(store, you, origin, 'plain');
  t.hop('you', 'origin', {
    duration: 900,
    status: 'success',
    title: same('git push'),
    detail: L('origin/main is an ancestor of your main, so the push is a fast-forward and the server accepts it.', 'origin/main là tổ tiên của main trên máy bạn, nên lượt push là fast-forward và máy chủ chấp nhận.'),
    packet: pushPacket(store, before, head(you), false),
    state: [terminalPanel('you', 'git push', pushed.output), historyPanel(store, origin, ['main'], 'origin-history', 'origin', L('History on origin', 'Lịch sử trên origin'))],
  });
  const tip = getCommit(store, head(you));
  return t.build(
    {
      ok: true,
      code: result.kind,
      summary:
        result.kind === 'fast-forward'
          ? L(`Fast-forward: main simply moved to ${tip.sha}. No merge commit was needed.`, `Fast-forward: main chỉ việc dời tới ${tip.sha}. Không cần merge commit nào.`)
          : L(`Three-way merge: ${tip.sha} has two parents, ${tip.parents.join(' and ')}, and contains both changes.`, `Merge ba chiều: ${tip.sha} có hai cha là ${tip.parents.join(' và ')}, và chứa cả hai thay đổi.`),
    },
    { kind: result.kind, parents: tip.parents.length },
  );
}

export const fastForward = () => story('fast-forward');
export const threeWay = () => story('three-way');
export const conflict = () => story('conflict');
