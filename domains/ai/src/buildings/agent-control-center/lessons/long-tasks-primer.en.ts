import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The context is a budget' },
    {
      type: 'p',
      text: 'The first lesson of this building ended with a loop that works. This one is about runs that take fifty or two hundred turns. A model has no memory between calls, so on every turn the harness sends everything again: the system prompt, the tool definitions, all earlier answers and all tool results. That text is the **context**. It has a hard limit, the context window. Long before that limit it has a soft one: Anthropic’s guide to context engineering describes context as a finite resource with diminishing returns, because a model finds a given detail less reliably as the text around it grows. So the question for every token is not “does it fit?” but “does the next step need it?”.',
    },
    {
      type: 'p',
      text: 'The bill follows the same loop. If a request starts at 4,000 tokens and every turn adds 1,500, the requests grow in a straight line, and their **sum** grows with the square of the number of turns. Prompt caching makes the repeated part cheap, but not free. The last column uses Anthropic’s standard multipliers at the time of writing: 1.25 times the input price to write to the five-minute cache, 0.1 times to read from it. Several newer models read for 0.05 times or less.',
    },
    {
      type: 'table',
      head: ['Turns', 'Last request', 'All input tokens', 'Billed as, with a perfect cache'],
      rows: [
        ['10', '17,500', '107,500', '30,875'],
        ['20', '32,500', '365,000', '73,875'],
        ['40', '62,500', '1,330,000', '204,875'],
        ['80', '122,500', '5,060,000', '646,875'],
      ],
    },
    { type: 'heading', text: 'Four ways to stay small' },
    {
      type: 'table',
      head: ['Method', 'What it does', 'What it can lose'],
      rows: [
        ['**Just-in-time reading**', 'keeps file paths, ids and queries in the context and loads the content when a step needs it', 'nothing, but each lookup costs a turn'],
        ['**Clearing old tool results**', 'replaces the oldest results by a short placeholder; the calls themselves stay visible', 'details nobody wrote down; they can be read again'],
        ['**Compaction**', 'has a model summarise the history and goes on from the summary', 'whatever the summary leaves out, for good'],
        ['**Notes outside the context**', 'the agent writes findings and progress to a file or a store and reads them back', 'only what was never noted'],
      ],
    },
    {
      type: 'p',
      text: 'Start with the first two. Tool results are usually the largest part of a long run and the least useful once they have been acted on, and a cleared result can be fetched a second time. Clearing has a price that is easy to miss, though. The prompt cache matches from the beginning of the request up to the first difference. Replace a result near the top, and everything after it counts as new. So clear rarely and clear a lot at once. In the Claude API, for example, tool result clearing starts at 100,000 input tokens by default and keeps the three newest tool uses, and a setting called `clear_at_least` skips a clearing that would not remove enough to be worth the lost cache.',
    },
    { type: 'heading', text: 'What a summary loses' },
    {
      type: 'p',
      text: '**Compaction** is the strongest of the four and the only one that cannot be undone. The summarizer has to judge what will matter later, and it judges from what mattered so far. Progress, recent files and open errors look important. A sentence like “leave `payments-api` alone, it is frozen until Monday” does not, if `payments-api` has not come up yet. The next model call gets a clean, confident summary without that sentence. There is no gap to notice, so the agent does not ask. It is not disobedient; it was never told.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Constraints do not belong in the part that gets summarised',
      text: 'Take the rules out of the conversation at the start: what must not be touched, limits, the definition of done. Keep them **word for word** in the system prompt or in a notes file that the harness loads after every compaction. A larger summary only postpones the loss, because summaries are summarised again. And where a rule really matters, let the tool enforce it, so that forgetting it has no effect.',
    },
    {
      type: 'code',
      title: 'A notes file that survives every compaction',
      code: `# progress.md, loaded at the start and after each compaction

## Rules (copied from the user, do not rephrase)
- Do not touch payments-api, it is frozen until Monday.
- One change per service. Report the old value of each.

## Done
service       old value   change
orders-api    30s         CH-1041
catalog-api   10s         CH-1042

## Next
cart-api (config read, change not opened yet)`,
    },
    {
      type: 'p',
      text: 'Good notes have a fixed form. For coding agents that work across many sessions, Anthropic’s engineers use a progress file, the git history, and a feature list in JSON in which the agent may only change a `passes` field. A free-form text invites the model to rewrite its own goals; a list with one field does not. Test your compaction as well: force one in the middle of a recorded run, then ask for the rules, the open work and the last decision. What the agent cannot answer, the summary has lost.',
    },
    { type: 'heading', text: 'Sub-agents: a second context, not a second brain' },
    {
      type: 'p',
      text: 'A **sub-agent** is the same loop with an empty context of its own. An **orchestrator** (or lead) splits the work, starts workers, and puts the results together. Two things can be gained. Independent parts run at the same time. And a worker can read fifty pages and hand back one, so the forty-nine others never enter the context of the lead. Anthropic mentions reports of 1,000 to 2,000 tokens as typical.',
    },
    {
      type: 'sequence',
      title: 'What crosses the border between two contexts',
      actors: ['User', 'Lead', 'Worker', 'Tools'],
      messages: [
        { from: 0, to: 1, label: 'goal, rules, wishes', note: 'only the lead ever sees this' },
        { from: 1, to: 2, label: 'the brief', note: 'all that the worker knows' },
        { from: 2, to: 3, label: 'dozens of reads', note: 'they stay in the worker’s context' },
        { from: 3, to: 2, label: 'large results' },
        { from: 2, to: 1, label: 'a short report', note: 'all that the lead learns' },
        { from: 1, to: 0, label: 'one answer' },
      ],
    },
    {
      type: 'p',
      text: 'Both arrows in the middle are places where information is lost. The worker does not know what the user said, what the lead has already ruled out, or what another worker is changing right now. A usable brief therefore names the goal, the format of the answer, the tools and sources to use, the limits of the task, and **every rule from the user that could apply**. The report needs the same care: it should say what was done, what was not, and where the evidence is. “Done” is not a report.',
    },
    {
      type: 'table',
      head: ['Situation', 'Better choice', 'Why'],
      rows: [
        ['Broad research with independent questions', 'lead with workers', 'parts do not depend on each other, and most of what is read can be forgotten'],
        ['One change through tightly connected code', 'one agent', 'each decision depends on the last; workers would contradict each other'],
        ['Many similar, separate items', 'workers, or a plain loop in code', 'if the steps are known, no model has to plan them'],
        ['A long job that is only too big for the window', 'one agent with clearing and notes', 'a hand-over loses more than clearing does'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Splitting costs tokens',
      text: 'Each worker pays for its own system prompt, its own reading of the shared material, and its report. Anthropic measured about 4 times the tokens of a chat for its agents and about 15 times for its multi-agent research system. In the same report the multi-agent version scored 90.2% higher than a single agent on their internal research evaluation, and they name most coding tasks as a poor fit. Buy time and clean contexts with it, not savings.',
    },
    { type: 'heading', text: 'Crashes, checkpoints and repeated effects' },
    {
      type: 'p',
      text: 'An hour of work will be interrupted: a deploy, a rate limit, a lost connection. A **checkpoint** stores the state outside the process after each completed step: messages or notes, position, and ids of what was created. After a crash the harness loads the last one instead of paying for the whole run again. But a checkpoint always lies slightly behind reality. If the process dies between “the change was sent” and “the state was saved”, the resumed agent sends the change again. That gap cannot be closed from the side of the agent, so the tool has to be **idempotent**: the first lesson showed the key that makes a repeated call return the first result. For long runs, build the key from the id of the job and the item, such as `job-318:orders-api`. The job id stays the same when the job is resumed, while a resumed run may get a new run id and a new tool call id.',
    },
    {
      type: 'list',
      items: [
        '**Trace every request, not only the answers.** For each turn log input tokens, cached tokens, the tool called, and events such as `compacted` or `cleared`. A drop in the size of the request marks the moment at which something was forgotten.',
        '**Keep the exact request of a few turns.** Whether a rule was in the context is a search in that text, not a matter of opinion.',
        '**Link workers to their lead.** A worker gets its own trace id and the id of its parent, with the brief as its first entry.',
        '**Set limits per job**, not only per run: total tokens, total time, number of workers. Ten workers with a sensible limit each can still empty a budget.',
        '**Judge the end state.** Count what exists in the target system: 24 services, 23 changes, one skipped. A report written by the agent is a claim.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The visualization, the lab and the challenge use a rule-based agent with invented sizes: a 64,000-token window, 3,000 tokens for a config, six seconds a turn. Its summary has a fixed number of places and keeps the newest details first. A real summarizer is a model and chooses less predictably, sometimes better and sometimes worse. The arithmetic of growing requests, caching and repetition is the real one.',
    },
  ],
  check: [
    {
      question: 'An agent run adds the same number of tokens on every turn. You double the number of turns. What happens to the total number of input tokens?',
      options: [
        'It doubles, because every turn adds the same amount',
        'It stays the same if the context window is large enough',
        'It grows to nearly four times as much, because every request repeats the history',
        'It doubles with prompt caching and quadruples without it',
      ],
      answer: 2,
      explanation: 'Each request contains all earlier ones, so the sum grows with the square of the number of turns. Caching lowers the price of the repeated tokens. It does not change how many are sent.',
    },
    {
      question: 'After a compaction, an agent breaks a rule that the user gave in the first message. What is the most reliable repair for all runs, long or short?',
      options: [
        'Keep the rule word for word in a file that is loaded after each compaction',
        'Start the compaction later, so that it happens less often',
        'Let the summarizer write twice as much text',
        'Ask the agent at the beginning to confirm that it has understood the rule',
      ],
      answer: 0,
      explanation: 'A later trigger and a longer summary move the loss to a longer run, and the confirmation is one more message that gets summarised. The rule has to live in a place that compaction does not rewrite.',
    },
    {
      question: 'A harness removes the oldest tool result on every single turn. The requests stay small, but the bill rises. Why?',
      options: [
        'The placeholder needs more tokens than the result',
        'The model has to generate the removed result again',
        'Clearing counts as a tool call and is billed as output',
        'Each removal changes the text near the start, so the cached prefix after it is lost every time',
      ],
      answer: 3,
      explanation: 'A cache hit reaches only to the first difference. Clearing once in a while, and a lot at once, loses the cache once in a while.',
    },
    {
      question: 'An agent saves a checkpoint after each step. It crashes right after sending a change request and is resumed. What prevents a second change?',
      options: [
        'The checkpoint, because it contains all completed steps',
        'A key built from the job and the item, which the change server recognises',
        'A larger context, in which the agent can see that it has already sent the change',
        'Saving the checkpoint before sending the request instead of after it',
      ],
      answer: 1,
      explanation: 'The crash came between the effect and the record, so the saved state says “not done”. Saving before sending turns the problem around: a crash then leaves a change recorded that was never made. Only the receiver can recognise the repetition.',
    },
  ],
};
