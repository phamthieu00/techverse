import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One branch everybody trusts' },
    {
      type: 'p',
      text: 'The first lesson was about what Git does. This one is about what a team does with it. The aim is a `main` that is releasable at any moment. Everything here (small pull requests, required checks, a merge queue, a revert before a repair) exists to protect that one property, because the day main is broken nobody can release, not even the fix for the thing that broke it. In **trunk-based development** everybody integrates into main at least once a day, straight or through a branch that lives for hours. The alternative is a long-lived branch: a `develop`, or a feature branch that grows for three weeks. It feels safer because main stays quiet, but it only moves the risk to the end. Two branches drift apart from the moment they split, and every conflict you would have met one at a time arrives together, when nobody remembers the reasons any more.',
    },
    { type: 'heading', text: 'Pull requests, required checks and the gap in them' },
    {
      type: 'p',
      text: 'A pull request is a question: may this change become part of main? The answer is worth something only if a person can hold the whole change in their head. A diff of 100 lines gets comments about the logic. A diff of 1,500 lines gets "looks good to me". So size is the most effective setting you control. If a change is large, split it: the refactoring that prepares the ground first, then the behaviour, each one mergeable and reversible alone.',
    },
    {
      type: 'list',
      items: [
        '**The author** says what changes and why in the description, how it was tested, and what the reviewer should look at. A screenshot or a failing test that now passes is better than an adjective.',
        '**The reviewer** looks for what machines cannot see: is this the right problem, what happens on failure, is the migration safe while the old version still runs, will somebody understand it in a year.',
        '**The machine** settles everything it can: formatting, types, tests, secrets. A human who comments on indentation is doing a linter’s job.',
        '**`CODEOWNERS`** asks the right people automatically, for example the security team for `/auth/`. Keep it short, or it becomes a queue of its own.',
        '**Answer quickly.** A waiting pull request gets stale, conflicts, and tempts its author to pile the next change on top.',
      ],
    },
    {
      type: 'p',
      text: 'Branch protection makes the server enforce the rules: no direct push, no force push, at least one approval, and a list of **required checks** that must be green. On GitHub a `pull_request` workflow does not test your branch as it is. It tests a temporary merge of your branch into main. That is good, but it is a merge into main **at that moment**. When main moves afterwards, the check does not run again by itself, and the green tick stays.',
    },
    {
      type: 'sequence',
      title: 'How two green pull requests make a red main',
      actors: ['Lan, PR 41', 'main', 'Minh, PR 42'],
      messages: [
        { from: 0, to: 1, label: 'check: main + 41', note: 'green: vatLine renamed to taxFor everywhere' },
        { from: 2, to: 1, label: 'check: main + 42', note: 'green: a new file calls vatLine' },
        { from: 0, to: 1, label: 'merge 41' },
        { from: 2, to: 1, label: 'merge 42', note: 'no textual conflict, the old tick still counts' },
        { from: 1, to: 2, label: 'main is red', note: 'vatLine does not exist any more' },
      ],
    },
    {
      type: 'p',
      text: 'This is a **semantic conflict**. Git reports a conflict when two sides change the same lines. It cannot know that one side renamed a function the other side has just started to call, that one tightened a validation the other’s test data violates, or that both added a database migration with the number 0042. Only building and testing the combination can tell. There are two ways to make sure that happens before main moves:',
    },
    {
      type: 'table',
      head: ['Rule', 'What is tested', 'What it costs'],
      rows: [
        ['Checks passed once', 'Your change on an old main', 'Nothing, until main is red'],
        ['Branch must be up to date', 'Your change on the current main', 'Every merge sends all other open pull requests back to "update and wait". Fine for a few merges a day, a race for many'],
        ['Merge queue', 'main, plus everything ahead of you, plus your change', 'Runner time for a second run, and rebuilt groups when something ahead of you fails'],
      ],
    },
    {
      type: 'code',
      title: 'GitHub Actions: the queue has its own event',
      code: [
        'on:',
        '  pull_request:',
        '  merge_group:        # without this the required check never reports, and the queue cannot merge',
        '',
        'jobs:',
        '  quick:              # types and unit tests: on every push to a pull request',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: npm ci && npm run typecheck && npm test',
        '',
        '  integration:        # slow: only for what is about to land',
        "    if: github.event_name == 'merge_group'",
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: npm ci && npm run test:integration',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'A queue tests several groups at the same time and bets that the ones in front pass. If number 2 fails, it is taken out and 3, 4 and 5 are built again, because they were tested together with it. More concurrency therefore means shorter waiting but more wasted runs when something fails. A flaky test hurts twice here: it throws out an innocent change and restarts everyone behind it. GitLab calls the same mechanism a merge train.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'When main is red, revert first',
      text: 'Whoever sees it opens a revert at once, and the author repairs the change calmly on a branch. Fixing forward "in five minutes" takes forty, while everyone who pulls main inherits the failure. Agree on this as a team beforehand, so that a revert is never an insult.',
    },
    { type: 'heading', text: 'Merge, squash or rebase: choose for the reader of history' },
    {
      type: 'table',
      head: ['Button', 'What main gets', 'Bisect and revert later'],
      rows: [
        ['Merge commit', 'All commits of the branch and one commit with two parents', '`git bisect start --first-parent` steps over whole pull requests; revert with `git revert -m 1`'],
        ['Squash', 'One new commit with the whole change', 'One commit per pull request: easy to test, easy to revert. The steps inside the branch are gone from main'],
        ['Rebase', 'A copy of every commit, in a line, with new ids', 'Precise if every single commit builds. Work-in-progress commits make bisect stop at code that never compiled'],
      ],
    },
    { type: 'heading', text: 'Finding the commit that broke it' },
    {
      type: 'p',
      text: '`git bisect` is a binary search through history. You name one bad commit and one good one, Git checks out the middle, you say which it is, and each answer halves what is left: ten steps are enough for about a thousand commits. With a script that exits 0 for good and 1 for bad, it runs alone. The exit code **125** means "cannot be tested, skip it", which is what you want when a commit does not build. Keep the script outside the tree, for example in `/tmp`: bisect checks out old commits, and a tracked script changes with them.',
    },
    {
      type: 'code',
      title: 'From "it worked in v2.6.0" to one commit',
      code: [
        '$ cat /tmp/check.sh',
        '#!/bin/sh',
        'npm ci --silent && npm run build --silent || exit 125   # cannot judge this commit',
        'node dist/quote.js 100 | grep -q "119.00"                # 0 = good, 1 = bad',
        '',
        '$ git bisect start --first-parent HEAD v2.6.0',
        'Bisecting: 5 revisions left to test after this (roughly 3 steps)',
        '$ git bisect run /tmp/check.sh',
        '...',
        'c41d9e2 is the first bad commit',
        '    refactor: round VAT per line instead of per order (#418)',
        '$ git bisect reset',
      ].join('\n'),
    },
    { type: 'heading', text: 'Release branches, and reverting a merge' },
    {
      type: 'p',
      text: 'If you deploy from main many times a day you need no release branches at all: tag the commit, and the next fix is the next commit. You need them when an old version stays alive, because customers install it themselves or an app store has to approve it. Then cut `release/2.6` from main at the moment of the release and keep it nearly still. Fix bugs **on main first**, then copy them over with `git cherry-pick -x <commit>`; `-x` adds the line "(cherry picked from commit …)" to the message. The other order looks quicker and is how a bug you fixed in 2.6.3 returns in 2.7.0: somebody forgets to bring the fix back.',
    },
    {
      type: 'p',
      text: 'A merge commit has two parents, so `git revert <merge>` stops with "is a merge but no -m option was given". `-m 1` says: go back to parent 1, main as it was. The revert undoes the **content**. It does not undo the merge: the commits of the branch are still ancestors of main. If you then fix the branch and merge it again, Git takes only the commits that main does not have yet, which is just the fix. The original change does not come back. If the fix touches other lines than the reverted ones, there is not even a conflict to warn you.',
    },
    {
      type: 'code',
      title: 'Bringing a reverted branch back',
      code: [
        '# the branch got its fix as new commits on top: revert the revert',
        '$ git revert <sha of the revert>',
        '[main 7be20c4] Reapply "Merge branch \'feature/vat\'"',
        '',
        '# or give the branch new commits altogether, then merge it as if it were new',
        '$ git rebase --no-ff <commit the branch was cut from>',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The simulated Git compares files line by line, the "compiler" only knows imports of names that no longer exist, and the queue in the lab works in rounds with fixed suite times. The numbers in the lab (how many lines a day, how long a repair takes) belong to the exercise, they are not an industry statistic.',
    },
  ],
  check: [
    {
      question: 'Two pull requests are green, merge without a conflict, and main fails to compile. What is the best explanation?',
      options: ['The runner used an old cache', 'Git merged the files in the wrong order', 'Each was tested against a main that did not contain the other, and together they do not work', 'One of the authors force-pushed'],
      answer: 2,
      explanation: 'It is a semantic conflict. Git only compares lines, and a check result is about the main of the moment it ran. An up-to-date rule or a merge queue tests the combination before main moves.',
    },
    {
      question: 'You turn on a merge queue on GitHub. Pull requests enter it and sit there, because the required check never reports. What is missing?',
      options: ['The `merge_group` event in the workflow that provides the check', 'A second approval', 'A higher build concurrency', 'The option to squash'],
      answer: 0,
      explanation: 'The queue tests temporary branches and announces them with `merge_group`. A workflow that only listens to `pull_request` does not start for them, so the check stays pending.',
    },
    {
      question: 'During `git bisect run`, a commit in the middle does not build for an unrelated reason. What should the script do?',
      options: ['Exit with 1, since the build failed', 'Exit with 0, since the bug was not seen', 'Exit with 255 to stop', 'Exit with 125 to skip this commit'],
      answer: 3,
      explanation: '125 is reserved for "cannot be tested". Answering bad or good for a commit you could not judge sends the search into the wrong half.',
    },
    {
      question: 'A merged branch was reverted with `git revert -m 1`. A week later the same branch, with one more commit, is merged again. What reaches main?',
      options: ['The whole feature including the fix', 'Only the new commit', 'Nothing: Git answers "Already up to date"', 'A conflict in every file of the feature'],
      answer: 1,
      explanation: 'The old commits are already ancestors of main, so only the new one is merged. Revert the revert to get the original content back, or rebuild the branch with new commit ids.',
    },
  ],
};
