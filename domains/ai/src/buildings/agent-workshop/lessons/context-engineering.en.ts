import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A model knows what stands in its context' },
    {
      type: 'p',
      text: 'A model brings general knowledge from its training. About your code, your customer and what was agreed yesterday it knows only what stands in the **context** of the current request. Prompt writing asks how to phrase an instruction. **Context engineering** asks the wider question: which tokens should be there at all, at this step, and in which order. In an agent the answer changes with every turn, because each tool result is added to what the next request carries.',
    },
    {
      type: 'terms',
      items: [
        { term: 'System prompt', definition: 'role, rules and limits that hold for every step' },
        { term: 'Tool definitions', definition: 'names, descriptions and schemas; they are sent with every request, used or not' },
        { term: 'Examples', definition: 'a few cases that show the wanted form better than a rule could' },
        { term: 'Retrieved material', definition: 'files, passages, records that belong to the task at hand' },
        { term: 'History', definition: 'earlier turns with all tool results; the part that grows' },
        { term: 'Memory', definition: 'what was kept from earlier sessions and is loaded again' },
      ],
    },
    { type: 'heading', text: 'The window is a budget, and it is not used evenly' },
    {
      type: 'p',
      text: 'Two limits apply. The hard one is the size of the window. The soft one comes much earlier: the more tokens compete, the less reliably a model finds and uses the one that matters. The report “Context Rot” (Chroma, July 2025) measured 18 models and saw reliability fall as the input grew, faster when the input contained passages that resembled the right one without being it. So a context that fits is not yet a good context. The aim is the smallest set of tokens that still contains everything the step needs.',
    },
    {
      type: 'code',
      title: 'What the fixed part costs in a run of 40 turns',
      code: `system prompt                      3,000 tokens
40 tool definitions × 450         18,000
instruction file of the project    1,500
fixed part                        22,500    11% of a 200,000 window

sent with each of 40 turns       900,000 tokens
at $3 per million                 $2.70
with a prompt cache               $0.35    write once at 1.25 ×, read 39 times at 0.1 ×

Cache prices differ between providers; the factors are an example.`,
    },
    {
      type: 'p',
      text: 'The tools are the largest item here, and the one that nobody looks at. Each definition costs tokens in every turn, and similar tools cost something worse: the model picks the wrong one. A good test is whether a person who knows the job could say at once which tool to use. If two tools make you hesitate, merge them or sharpen their descriptions, and load rare tools only when a task needs them.',
    },
    { type: 'heading', text: 'Load everything, or fetch it when it is needed' },
    {
      type: 'p',
      text: 'Material can come into the context in two ways. **Up front**: you put it into the first request. **Just in time**: the agent gets a light reference, such as a path, a link or a query, and opens it when it needs the content. Up front is fast and works even if the agent does not know that it lacks something. Just in time keeps the context small, but each look costs a turn, and the agent has to know that there is something to look for.',
    },
    {
      type: 'code',
      title: '60 documents of 1,200 tokens, a task of 20 turns that needs three of them',
      code: `everything up front   60 × 1,200 = 72,000 tokens in every request
                      72,000 × 20           = 1,440,000 tokens sent

index of 60 lines     60 × 20 = 1,200 in every request
three files opened by turn 3, kept for the other 17 turns
                      1,200 × 20 + 3,600 × 17 =  85,200 tokens sent

17 times fewer tokens, for a few extra turns to open the files`,
    },
    {
      type: 'p',
      text: 'Most good setups mix the two. A short file with the rules that always hold goes up front, and everything else is found by search and by path. The dividing line is not size but whether the agent would ask. That the team never edits a generated file by hand is one sentence, and no search in the code will bring it up. It belongs up front. The content of `src/voucher.ts` is something the agent knows it needs, and can fetch.',
    },
    {
      type: 'stack',
      title: 'Progressive disclosure: a skill opens in three layers',
      layers: [
        { label: 'Name and description, always loaded', detail: 'about 100 tokens per skill: what it is for and when to use it', tone: 'primary' },
        { label: 'Instructions, loaded when the task fits', detail: 'the file SKILL.md, recommended to stay below 5,000 tokens', tone: 'accent' },
        { label: 'Scripts, references, templates', detail: 'opened one by one, only if the instructions point there', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'The format in the picture is the open **Agent Skills** specification: a folder with a `SKILL.md`, whose head holds a name and a description. With 30 skills of 4,000 tokens each, the descriptions take about 3,000 tokens and the instructions would take 120,000. The description therefore decides everything. If it does not say in the words of a task when the skill applies, the skill is never opened, and it might as well not exist.',
    },
    { type: 'heading', text: 'Memory: what survives the session' },
    {
      type: 'p',
      text: 'Notes inside a long task, compaction and checkpoints are covered in the Agent Control Center. **Long-term memory** goes further: it carries something from one session into the next. It helps to keep three kinds apart. **Facts** say how something is (“the customer is billed in Swiss francs”). **Episodes** say what happened (“the migration of 3 May failed at step 4”). **Procedures** say how something is done (“run the generator after changing the schema”). Procedures that hold for the whole team do not belong in the memory of an agent but in a file under version control, where people can read and correct them.',
    },
    {
      type: 'table',
      head: ['Question', 'Good practice', 'What happens without it'],
      rows: [
        ['What is written?', 'little: decisions, corrections by people, facts that will be needed again', 'every session leaves noise behind, and retrieval finds the noise'],
        ['How?', 'one statement with date, source and validity', 'nobody can tell later whether it still holds'],
        ['What happens on a contradiction?', 'the new entry replaces the old one, and the source decides when in doubt', 'both versions are loaded, and chance decides'],
        ['When is something forgotten?', 'expiry dates, a check against the source before use, deletion on request', 'the agent acts on the state of last year'],
        ['Who may write?', 'separate stores per user; nothing from foreign content without a check', 'one user or one document plants a rule for all'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Memory can be poisoned',
      text: 'An injected instruction in a web page is gone when the session ends. If it reaches the memory, it comes back in every later session, detached from the place it came from. The MINJA paper (2025) showed this against several agents: an attacker who could only send ordinary queries got harmful entries into the shared memory in 98% of the attempts on average. Keep the origin with each entry, separate users, treat what comes out of the memory as data and not as an order, and let sensitive actions depend on the source and never on a memory.',
    },
    { type: 'heading', text: 'Order' },
    {
      type: 'p',
      text: 'Put what never changes first: system prompt, tools, project rules. Then the material of the task, then the history, and the current question last. This order serves two purposes. A prompt cache can reuse everything up to the first difference, so a timestamp in the first line makes each request full price; the lesson “Output contracts and prompt caching” in the Prompt Studio works that out. And the instruction for the current step stands next to the place where the answer begins. Several studies found that material in the middle of a long input is overlooked most easily, so repeat the one rule that must not be broken near the end.',
    },
    { type: 'heading', text: 'Four ways a context fails' },
    {
      type: 'table',
      head: ['Failure', 'What you see', 'Test for it'],
      rows: [
        ['**Gap**: something needed is not there', 'a confident answer built on a guess', 'ask of each wrong result: did the right fact stand in the context?'],
        ['**Distraction**: too much that resembles the matter', 'the right file is there, the wrong one is used', 'take items out one at a time; if nothing gets worse, leave them out'],
        ['**Contradiction**: two sources disagree', 'the result changes from run to run', 'run the same task ten times and compare; search for the second statement'],
        ['**Poisoning**: something false was taken in', 'the error returns in every turn or session', 'plant a false entry in a test and see whether it is noticed'],
      ],
    },
    {
      type: 'p',
      text: 'The first question is always the same, and the trace answers it: did the fact stand in the context when the decision was made? If not, no wording of the prompt will help, and neither will a larger model. If it did, look at what stood next to it. Keep the full request of failed runs, otherwise you are guessing.',
    },
    { type: 'heading', text: 'In practice' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Print one real request, complete, and read it like somebody who knows nothing else. Mark what you would not need and what you would have to ask for.',
        'Write a budget: how many tokens for rules, tools, material, history. Log the parts of each request, not only the sum.',
        'Keep the project file short. Each line has to earn its place: would the agent make a mistake without it?',
        'Give everything else a name and a path, and test whether the agent finds it.',
        'Give each source an owner and a date. An outdated page is worse than none, because it is believed.',
        'Change one item at a time, and compare solved tasks, turns and tokens on the same set of tasks.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the context desk simplifies',
      text: 'In the lab of this building a small agent with fixed rules works through a repository of a few files, and four characters count as one token. Its window has 4,000 tokens, so that you meet the limits quickly. It becomes less attentive from a set level on, at which a real model would decline gradually. What it finds and what it breaks follows from the texts that you give it.',
    },
  ],
  check: [
    {
      question: 'A team has a rule: the API client is generated and must not be edited by hand. The agent does it anyway. Where does this rule belong?',
      options: [
        'In a wiki page that the agent finds if it searches for the word client',
        'Up front in the project file, because the agent does not know that there is something to ask about',
        'In the long-term memory of the agent, so that it slowly gets used to it',
        'In the description of the tool that reads files, because it is used most often',
      ],
      answer: 1,
      explanation: 'Fetching just in time works for what the agent knows it needs. A rule that contradicts the obvious way has to be there before the decision. It is one sentence, so the price in every turn is small, and in a file under version control everybody can see and correct it.',
    },
    {
      question: 'An agent carries 60 tool definitions of 450 tokens. It uses five of them regularly. What is the strongest reason to remove or merge some?',
      options: [
        'Tool definitions cannot be stored in a prompt cache',
        'Models can only handle up to 32 tools in one request',
        'More than 50 tools slow down the network of the host',
        'They cost 27,000 tokens in each turn, and similar tools lead to wrong choices',
      ],
      answer: 3,
      explanation: '60 × 450 = 27,000 tokens are sent with every request. A cache lowers the price of that, but not the effect on the choice: the more tools resemble each other, the more often the wrong one is picked.',
    },
    {
      question: 'Thirty skills are installed, and one of them is never opened although its task comes up every day. What do you look at first?',
      options: [
        'The description: does it say, in words that occur in the task, when the skill is to be used',
        'The length of the instructions: below 5,000 tokens a skill is ignored',
        'The number of scripts: a skill without scripts cannot be opened',
        'The window: thirty descriptions are too many for every current model',
      ],
      answer: 0,
      explanation: 'At first the agent sees only name and description, about 100 tokens per skill. Everything else stays closed until this line matches the task. Thirty descriptions take about 3,000 tokens, which is no problem.',
    },
    {
      question: 'An agent with long-term memory suddenly tells every customer to send invoices to a new address. The prompt has not changed. What do you check first?',
      options: [
        'Whether the temperature is too high, so that addresses are invented',
        'Whether the window is too small, so that the right address no longer fits',
        'Which entry in the memory says so, where it came from and who was able to write it',
        'Whether the prompt cache still holds an older version of the system prompt',
      ],
      answer: 2,
      explanation: 'The same false statement in many sessions points to something that is loaded in each of them. A memory that accepts entries from foreign content or from other users can be poisoned. That is why each entry needs a source, stores have to be separate, and an address for payments must come from the system that owns it.',
    },
    {
      question: 'Everything the agent needs fits into the window. A colleague suggests loading the whole documentation, to be on the safe side. What speaks against it?',
      options: [
        'Nothing, as long as the window is not exceeded and the cache is warm',
        'Each additional passage that resembles the right one makes it less likely that the right one is used, and it is paid for in every turn',
        'Documentation in the context prevents the model from using its tools',
        'Models read only the first and the last thousand tokens of a request',
      ],
      answer: 1,
      explanation: 'The size of the window is the hard limit, attention is the soft one, and it is reached earlier. Measurements show that similar but wrong passages hurt most. An index with paths keeps the documentation within reach without putting it into every request.',
    },
  ],
};
