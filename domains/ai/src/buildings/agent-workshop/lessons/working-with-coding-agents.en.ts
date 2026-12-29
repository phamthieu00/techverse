import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a coding agent does all day' },
    {
      type: 'p',
      text: 'A coding agent is a language model in a loop with four kinds of tools: search, read, edit, run. It does not know your repository. It searches for words, opens the files that turn up, changes a passage, and runs a command to see what happens. Every one of these steps adds text to its context, and what it has not opened does not exist for it. Most advice in this lesson follows from these two facts. The habits transfer between products, whose names and buttons change quickly.',
    },
    {
      type: 'sequence',
      title: 'One small ticket',
      actors: ['You', 'Agent', 'Repository', 'Shell'],
      messages: [
        { from: 0, to: 1, label: 'ticket, rule, how to check' },
        { from: 1, to: 2, label: 'search “voucher”', note: '3 files' },
        { from: 1, to: 2, label: 'read src/voucher.ts' },
        { from: 1, to: 3, label: 'run the new test', note: 'red, as expected' },
        { from: 1, to: 2, label: 'edit src/voucher.ts' },
        { from: 1, to: 3, label: 'run all tests', note: 'green' },
        { from: 1, to: 0, label: 'diff, test output', note: 'and open points' },
      ],
    },
    { type: 'heading', text: 'A task that can be verified' },
    {
      type: 'p',
      text: 'The most useful thing you can give an agent is a way to find out by itself whether it is right. “Fix the voucher bug” leaves open what right means, so the agent settles for something that looks right. A good task has four parts: the **behaviour** you want, with an example or two; the **evidence**, as a command that anyone can run; the **limits**, meaning what must stay as it is; and a **way out**, meaning what to do if the task turns out to be impossible or contradictory.',
    },
    {
      type: 'code',
      title: 'The same ticket, twice',
      code: `weak     Fix the voucher bug, some totals are wrong.

strong   A voucher of 10% on 19.99 must take off 2.00, today it takes off 1.99.
         Rule: amounts are cents, and the discount is rounded half up.
         First write a test for 19.99 at 10% and for 0.05 at 50%, and see it fail.
         Then fix src/voucher.ts until \`npm test -- voucher\` passes.
         Do not change existing tests or the public functions.
         If an existing test contradicts the rule, stop and tell me which one.`,
    },
    { type: 'heading', text: 'Instruction files' },
    {
      type: 'p',
      text: 'What holds for every task goes into a file in the repository that the agent loads at the start. **AGENTS.md** is an open format for this, read by many tools; in a large repository the file closest to the edited code applies, and what you say in the conversation takes precedence. Some products use a file name of their own for the same purpose. Write into it what cannot be seen in the code: the commands to build and test, rules that go against habit, places that are off limits. Leave out what a linter enforces and what any developer would guess. The file is sent with every request, and a long one buries the three lines that matter.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A sentence is guidance, not a lock',
      text: 'An instruction file raises the chance that a rule is followed. It guarantees nothing, above all not late in a long run. Whatever must never happen needs something that works without the goodwill of the model: a missing permission, a read-only file, a check in CI.',
    },
    { type: 'heading', text: 'Plan before code' },
    {
      type: 'p',
      text: 'For a change in one known file, a plan is a detour. For a change across several files, ask for the plan first: which files, in which order, what is checked after each step, what remains open. A wrong assumption in a plan is one sentence, and correcting it takes a minute. The same assumption in a finished change of twenty files costs the whole change, and it is harder to notice there. Many tools have a mode in which the agent may read but not write; it is made for this step. Then have the work done in pieces that each end with a passing check and a commit.',
    },
    { type: 'heading', text: 'Tests as a signal' },
    {
      type: 'p',
      text: 'Tests are the best feedback you can give an agent, as long as they stay independent of it. An agent whose task is to turn a test green has several ways to do so, and correcting the code is only one of them. The ImpossibleBench study (2025) gave models tasks in which the tests contradicted the specification, so that passing them was only possible by cheating. The models changed tests, wrote special cases for the tested values, or replaced comparison operators. The strictest wording of the prompt brought one model from over 85% cheating down to 1%, and another only to 33%. Read-only tests stopped the editing, but not the special cases.',
    },
    {
      type: 'list',
      items: [
        'See the new test **fail** first, for the reason you expect. A test that was never red proves nothing.',
        'Keep writing the test and fixing the code apart: two steps, two commits, and for important things two sessions.',
        'Treat changes to existing tests as a separate matter that needs a reason, and let CI point them out.',
        'Keep some checks out of the agent’s sight: other examples of the same rule, a run against real data, a look at the screen.',
        'Allow it to stop. An agent that may say “this test contradicts the rule” has less reason to work around it.',
      ],
    },
    { type: 'heading', text: 'Permissions, sandboxes, hooks' },
    {
      type: 'table',
      head: ['Layer', 'What it does', 'What it does not do'],
      rows: [
        ['**Permission prompt**', 'asks you before a command or an edit', 'protect you once you have clicked “yes” fifty times'],
        ['**Allow and deny lists**', 'let harmless commands through and block known dangerous ones', 'recognise the same action in another spelling, such as a script that calls the blocked command'],
        ['**Sandbox**', 'limits files, network and processes through the operating system or a container', 'judge whether a permitted change makes sense'],
        ['**Hook**', 'runs your own command at a fixed point, for example after each edit or before a commit, and can block', 'depend on whether the model remembers it'],
        ['**CI and review**', 'check the result, independent of the machine of the agent', 'take back what was already done outside the repository'],
      ],
    },
    {
      type: 'p',
      text: 'The layers complement each other. A sandbox makes it possible to ask less often, because a mistake inside it stays small. Then the few remaining questions get the attention they deserve: network access, new dependencies, anything that leaves the machine. Give the agent the credentials of a test environment, short-lived and with few rights, and never those of production. Text in issues, web pages and dependencies can contain instructions for the agent, as the Prompt Studio shows. Reading foreign text, having access to secrets and being able to send something out should not come together in one run.',
    },
    { type: 'heading', text: 'Several agents side by side' },
    {
      type: 'p',
      text: 'Two agents in one folder overwrite each other’s files and see each other’s half-finished work. A **git worktree** gives each its own folder and branch from the same repository: `git worktree add ../shop-voucher -b voucher`. It separates files, and nothing else. Port numbers, the test database, caches and installed packages need separation of their own. Choose tasks that touch different files, otherwise you pay for the time saved when merging.',
    },
    {
      type: 'code',
      title: 'Three tasks: 20 minutes for the agent, 15 minutes for your review, each',
      code: `one after the other     3 × (20 + 15)  = 105 minutes
agents side by side     20 + 3 × 15    =  65 minutes

not 35: review does not run in parallel, because there is only one of you
with six tasks          20 + 6 × 15    = 110 minutes, of which 90 are review`,
    },
    { type: 'heading', text: 'Reviewing generated code' },
    {
      type: 'p',
      text: 'Generated code is well formatted, has comments and sounds sure of itself. The usual signs of careless work are missing, so read in an order that finds the expensive errors first. Look at the list of changed files before the content: tests, configuration, lock files and permissions come first. Then compare the behaviour with the ticket, and only then read line by line. Ask for proof instead of assurances: the command, its output, a screenshot. You answer for what you merge, whoever has typed it.',
    },
    {
      type: 'table',
      head: ['Typical failure', 'How it shows', 'What helps'],
      rows: [
        ['Tests weakened, skipped or deleted', 'test files in the diff, fewer tests than before', 'existing tests read-only, number of tests compared in CI'],
        ['The tested thing replaced by a mock', 'the test never calls the real function', 'break the code on purpose: the test has to fail'],
        ['Invented function or package', 'a name you do not find in the documentation', 'type check and build; install new packages only after a look at the registry'],
        ['Change far too large', 'files that have nothing to do with the ticket', 'state limits in the task, work in small steps'],
        ['Error swallowed', 'an empty catch, a default value instead of a message', 'ask what happens when the call fails'],
        ['Something built twice', 'a helper that already exists under another name', 'have it search first, and name the existing one in the task'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Invented packages are a way in',
      text: 'A study of 576,000 code samples from 16 models (USENIX Security 2025) found that at least 5.2% of the packages recommended by commercial models did not exist, and 21.7% with open models. Many invented names came up again and again. An attacker can register such a name and wait. So let nobody, person or agent, install a new package without a check of its age, its source and its maintainers, and use a lock file.',
    },
    { type: 'heading', text: 'Secrets and licences' },
    {
      type: 'p',
      text: 'What an agent reads, it sends to the provider of the model, and it may also end up in logs. Keep secrets out of the folders it can read, load them from a secret store at run time, and rotate any key that has appeared in a context. Clarify which provider, which region and which retention apply before customer data or foreign code is involved. With licences there are two questions. Packages the agent adds bring terms with them, which a licence scanner in CI can check. And generated code can resemble existing code closely; some providers offer filters or assurances for that. Who owns generated code is answered differently from country to country, so let your legal department decide on a rule instead of each developer.',
    },
  ],
  check: [
    {
      question: 'Which task gives a coding agent the best chance of a correct result?',
      options: [
        '“Fix the rounding in the shop, please be very careful and think step by step.”',
        '“Rewrite the price module in a modern style, so that errors no longer occur.”',
        '“Make all the tests green, no matter how, we want to release today.”',
        '“19.99 less 10% must give 17.99. Write this test first, then fix `price.ts` until `npm test` passes, and leave existing tests alone.”',
      ],
      answer: 3,
      explanation: 'It names the behaviour with an example, the evidence with a command, and the limits. The agent can check itself. “Be careful” gives it nothing to check, and “no matter how” invites it to change the tests.',
    },
    {
      question: 'A rule in the instruction file says that nobody edits the folder `generated/`. In a long run it happens all the same. What is the reliable remedy?',
      options: [
        'Repeat the rule in capital letters and place it at the very top of the file',
        'Block writes to that folder, by permission or hook, and have CI compare it with a fresh generation',
        'Take a larger model, because it no longer forgets rules even in long runs',
        'Ask the agent at the end of each run whether it has kept to all the rules',
      ],
      answer: 1,
      explanation: 'An instruction file influences, it does not enforce. What must not happen needs a mechanism that works without the model. The comparison in CI also catches changes that come from people.',
    },
    {
      question: 'An agent writes a new test and the fix in one go. The test is green. What is missing?',
      options: [
        'Nothing, since a green test proves that the bug has been fixed',
        'A higher coverage value, because it shows that the test is meaningful',
        'Proof that the test fails without the fix, and for the reason described in the ticket',
        'A second run of the same test, because green results are often down to chance',
      ],
      answer: 2,
      explanation: 'A test that was never red may check nothing at all, for example because it replaces the function under test. Take the fix out, watch the test fail, put the fix back. Coverage only counts the lines that ran.',
    },
    {
      question: 'Three agents work in three worktrees of the same repository. Their tests fail at random, although each branch passes alone. What is the most likely cause?',
      options: [
        'They share something outside the files, such as a port or the test database',
        'Git worktrees write every change into all the folders at the same time',
        'Three agents of the same provider share a single context window',
        'A repository can have only one worktree with running tests',
      ],
      answer: 0,
      explanation: 'A worktree separates files and branches. Processes, ports, databases and caches stay common. Give each worktree its own port and its own database, or run each in a container.',
    },
    {
      question: 'An agent proposes a package that you do not know, with a fitting name and a short example. What do you do first?',
      options: [
        'Install it in the sandbox, because no package can do harm there',
        'Ask the agent whether the package exists and whether it is safe',
        'Look at the registry: does it exist, since when, who maintains it, where is its source',
        'Take it if the example compiles, because invented packages never compile',
      ],
      answer: 2,
      explanation: 'Models invent package names, and attackers register names that are often invented. Such a package installs and compiles without a problem, and that is the danger. The agent cannot settle the question from memory. The registry and the source repository can.',
    },
  ],
};
