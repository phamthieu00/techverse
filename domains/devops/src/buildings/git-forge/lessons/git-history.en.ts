import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Snapshots, not diffs' },
    {
      type: 'p',
      text: 'Git stores your project as a series of **snapshots**. Every file version, every directory listing and every commit is an object in `.git/objects`, named by the hash of its content. Change one byte and you get a different name, which is why a commit id can be trusted to mean exactly one state of the code.',
    },
    {
      type: 'stack',
      title: 'What one commit points at',
      layers: [
        { label: 'commit 9f2c1e7', detail: 'tree, parent(s), author, committer, message', tone: 'primary' },
        { label: 'tree', detail: 'the root directory: names → blobs and subtrees', tone: 'accent' },
        { label: 'tree src/', detail: 'cart/, invoice.ts, server.ts …', tone: 'muted' },
        { label: 'blob', detail: 'the bytes of one file version, with no name attached', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Blob', definition: 'The content of one file. Two files with identical content share one blob.' },
        { term: 'Tree', definition: 'A directory: a list of names, each pointing at a blob or another tree.' },
        { term: 'Commit', definition: 'A snapshot (one root tree) plus metadata and the id of its **parent** commit. A merge commit has two parents.' },
        { term: 'Branch', definition: 'A movable name for one commit, stored as a tiny file such as `.git/refs/heads/main`. Committing moves it forward.' },
        { term: 'HEAD', definition: 'Which branch you are on. `git switch main` changes HEAD; `git commit` moves the branch HEAD points at.' },
      ],
    },
    {
      type: 'code',
      title: 'Look inside a commit',
      code: [
        '$ git cat-file -p HEAD',
        'tree 3b18e512dba79e4c8300dd08aeb37f8e728b8dad',
        'parent 4c81d02f6e1b8a7c95d3e0f4a2b6c8d1e3f5a7b9',
        'author Lan <lan@example.com> 1766448000 +0700',
        'committer Lan <lan@example.com> 1766448000 +0700',
        '',
        'fix: round order totals to whole cents',
      ].join('\n'),
    },
    { type: 'heading', text: 'Branches are just pointers' },
    {
      type: 'p',
      text: 'Because each commit names its parent, history is a chain you can walk backwards, and a branch is only a label on the newest commit of one chain. Creating a branch copies nothing: `git switch -c feature/vat` writes one 41-byte file. `origin/main` is a **remote-tracking ref**: your local copy of where `main` was on the server the last time you talked to it. Only `git fetch` (or `pull`) updates it.',
    },
    { type: 'heading', text: 'Bringing work together' },
    {
      type: 'p',
      text: 'When two lines of work need to meet, Git first finds their **merge base**, the newest commit both share. What happens next depends on whether either side has moved since then.',
    },
    {
      type: 'table',
      head: ['Integration', 'What Git does', 'Resulting history'],
      rows: [
        ['Fast-forward', 'The target branch has not moved since the merge base, so its label simply moves to the other tip.', 'Linear; no new commit.'],
        ['Three-way merge', 'Compares both tips with the merge base, takes each side’s changes, and records a **merge commit** with two parents. Two different edits to the same lines stop as a conflict.', 'Both lines of work kept as they happened, joined by a merge commit.'],
        ['Rebase', 'Replays your commits one by one on top of the other branch. Each replayed commit has a new parent, so it gets a **new id**.', 'Linear, as if you had started from the newer commit.'],
        ['Squash merge', 'Applies the combined change of a branch as one new commit on the target.', 'Linear; the branch’s individual commits do not appear on the target.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Rewriting history that others have',
      text: 'Rebase, `commit --amend` and `reset` create new commits or move branches backwards. That is fine for work only you have. Once commits are on a shared branch, rewriting them means everyone else’s copy disagrees with the server, and a forced push can silently cut their commits out of `main`.',
    },
    { type: 'heading', text: 'Pushing to a shared remote' },
    {
      type: 'p',
      text: '`git push` asks the server to move its branch to your commit. By default the server only agrees to a **fast-forward**: the commit it has must be an ancestor of the one you send, so nothing on the server is lost. If someone pushed first, your push is rejected and you must fetch and integrate their work: `git pull --rebase` replays your commits on top of theirs.',
    },
    {
      type: 'code',
      title: 'Somebody pushed before you',
      code: [
        '$ git push',
        'To git.example.com:shop/checkout-api.git',
        ' ! [rejected]        main -> main (fetch first)',
        "error: failed to push some refs to 'git.example.com:shop/checkout-api.git'",
        'hint: Updates were rejected because the remote contains work that you do not',
        'hint: have locally. This is usually caused by another repository pushing to',
        "hint: the same ref. If you want to integrate the remote changes, use",
        "hint: 'git pull' before pushing again.",
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'If you really must force',
      text: '`git push --force` overwrites whatever the server has. `--force-with-lease` overwrites only if the server’s branch is still where your `origin/main` says, so it refuses when someone pushed after your last fetch. It does not help if you fetched and then ignored what came in. On shared branches, turn on branch protection so the server rejects force pushes altogether.',
    },
    { type: 'heading', text: 'Nothing is lost straight away' },
    {
      type: 'p',
      text: 'Every time HEAD or a branch moves, Git writes a line to the **reflog**: `git reflog` lists where HEAD has been, newest first, as `HEAD@{0}`, `HEAD@{1}` and so on. A commit that no branch points at any more is **unreachable**, but it stays in the object database until garbage collection removes it; by default reflog entries for unreachable commits are kept for 30 days and others for 90. To get a lost commit back, find its id in the reflog and cherry-pick it, or create a branch on it.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Trunk-based development',
      text: 'Many teams keep one long-lived branch, `main`, and integrate into it at least daily through small commits or short-lived branches, behind feature flags when a change is not ready. Small, frequent integration keeps merges trivial and lets every commit go through the pipeline you met in the Pipeline Foundry.',
    },
  ],
  check: [
    {
      question: 'What does creating a new branch with `git switch -c feature/vat` copy?',
      options: ['Every file in the working tree', 'All commits on the current branch', 'Nothing: it writes a new name pointing at the current commit', 'Only the files that differ from main'],
      answer: 2,
      explanation: 'A branch is a ref, a small file holding one commit id. Creating one is instant and copies no content.',
    },
    {
      question: 'You run `git rebase origin/main` with two local commits. What happens to their ids?',
      options: ['They stay the same', 'They change, because each replayed commit has a different parent', 'Only the second one changes', 'They become merge commits'],
      answer: 1,
      explanation: 'A commit id is the hash of its content, and the parent id is part of that content. New parent, new id. That is why rebasing commits others already have causes trouble.',
    },
    {
      question: 'Your push is rejected with `(fetch first)`. What is the safe next step?',
      options: ['git push --force', 'git fetch, then integrate origin/main (for example git rebase origin/main), then push', 'Delete the branch on the server and push again', 'git reset --hard origin/main, then push'],
      answer: 1,
      explanation: 'The server has a commit you do not. Fetch it, put your work on top of it, and the push becomes a fast-forward. Forcing would remove the other commit; resetting would remove yours.',
    },
    {
      question: 'After a bad reset no branch contains your commit. Where can you still find its id?',
      options: ['Nowhere: it has been deleted', 'In `git reflog`', 'In `git status`', 'Only on the server'],
      answer: 1,
      explanation: 'The reflog records every position HEAD has had. The commit object itself stays in the database until garbage collection, so `git cherry-pick <id>` or `git branch rescue <id>` brings it back.',
    },
  ],
};
