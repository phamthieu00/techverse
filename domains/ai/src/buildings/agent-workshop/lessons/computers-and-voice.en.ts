import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'An agent at the screen' },
    {
      type: 'p',
      text: 'Much software has no interface for programs, only one for people. An agent can use that as well. In a loop it receives the state of the screen, chooses one action such as a click, some text or a key, and receives the new state. This makes almost everything reachable, and it is the slowest and most fragile way to get there. If there is an API, an export or a command line, take that. The screen is for the rest.',
    },
    {
      type: 'table',
      head: ['', 'Screenshot', 'Accessibility tree'],
      rows: [
        ['What the model gets', 'pixels, and it answers with coordinates', 'roles, names and states as text, with a reference per element'],
        ['Works for', 'everything visible, also drawings and foreign desktops', 'web pages and programs that label their elements'],
        ['Size', 'often 1,000 to 2,000 tokens per picture', 'from a few hundred to many thousand tokens, depending on the page'],
        ['Fails when', 'elements are small, the picture is scaled, or something moves', 'elements have no name, or the content is painted on a canvas'],
        ['Typical error', 'a click next to the target', 'a reference from an older snapshot that no longer exists'],
      ],
    },
    {
      type: 'p',
      text: 'The accessibility tree is the structure that browsers and operating systems build for screen readers. A page that people with a screen reader can use well is also a page that an agent can use well. Many tools combine the two: the tree for finding and clicking, the picture for checking the result.',
    },
    {
      type: 'code',
      title: 'A form with 30 steps, counted',
      code: `time      30 × (3 s model + 1.5 s page)               = 135 s
chance    each step right in 98 of 100 cases: 0.98^30 =  55%
tokens    1,500 per picture, all pictures kept in the history
          1,500 × (1 + 2 + … + 30)                    = 697,500
          only the last three pictures kept           = 130,500

An API call for the same job: about one second, one step.`,
    },
    {
      type: 'p',
      text: 'The figures show where to start. Fewer steps help twice, so open the right address directly instead of clicking through a menu, and fill a form in one action if the tool allows it. After each important action the agent has to look whether it had an effect, because models tend to assume success. Wait for a state (“the button is active”) and not for a number of seconds.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A page is foreign text with buttons',
      text: 'Whatever is on the screen can contain instructions for the agent, and the agent is logged in as somebody. Give it a machine or a browser profile of its own without your sessions, a list of permitted domains, and an account with few rights. Payments, messages to others, deletions and consent to terms need a person who confirms the concrete action.',
    },
    { type: 'heading', text: 'Voice: a budget of milliseconds' },
    {
      type: 'p',
      text: 'In conversations between people, the gap between two speakers is typically about 200 milliseconds. That is less than it takes to plan a sentence: people begin to prepare their answer while the other is still speaking. A voice agent built from three parts, speech to text, language model and text to speech, has to fit everything into the pause. What counts is the time from the last word of the user to the first sound of the answer.',
    },
    {
      type: 'code',
      title: 'From the last word to the first sound',
      code: `waiting for silence, to be sure the user has finished   500 ms
last piece of the transcript                              150
language model, first token                               400
rest of the first clause, 15 tokens at 60 per second      250
speech synthesis, first sound                             150
network and playback buffer                               150
                                                        ------
                                                        1,600 ms

These are example values. Measure yours, each part on its own.`,
    },
    {
      type: 'p',
      text: 'The parts must overlap: the speech synthesis starts with the first clause and not with the finished answer. The largest item is not the model but the waiting. **Voice activity detection** decides by volume and duration: after so many milliseconds of silence the user counts as finished. With 300 ms it interrupts people who are thinking, with 800 ms every answer feels slow. **Semantic** detection also looks at what was said, waits longer after “my number is…” and less after a complete question. If a tool has to run, let the agent say so before it starts, otherwise the silence is taken for a lost connection.',
    },
    {
      type: 'p',
      text: 'Models that take in sound and give out sound avoid the handovers and keep tone and hesitation. In return the text is no longer a stage of its own at which you can check, filter and log. Whichever way you choose, read back what must be right. Names, amounts and digits are misheard more often than anything else.',
    },
    {
      type: 'sequence',
      title: 'Barge-in: the user interrupts',
      actors: ['User', 'Your code', 'Model'],
      messages: [
        { from: 2, to: 1, label: 'the whole answer', note: '12 s of speech, made in 2 s' },
        { from: 1, to: 0, label: '“It leaves on Monday, …”', note: 'playback begins' },
        { from: 0, to: 1, label: '“Wait, not Monday!”', note: 'after 3.2 s of playback' },
        { from: 1, to: 1, label: 'stop playback', note: 'and empty the buffer' },
        { from: 1, to: 2, label: 'history: 3.2 s of speech', note: 'only what was heard' },
      ],
    },
    {
      type: 'p',
      text: 'The last message is the one that is often forgotten. Speech is generated faster than it is played, so the model has long finished an answer of which the user heard a quarter. If the whole answer stays in the history, the model believes that everything has been said, and refers to a delivery date that nobody has heard. Cut the history at the point where playback stopped. And make sure that the agent does not hear itself: without echo cancellation it interrupts its own sentences.',
    },
    { type: 'heading', text: 'Agents that run while nobody is watching' },
    {
      type: 'list',
      items: [
        'A scheduled run can start twice or overlap with the one before. Take a lock, give each run an id, and make every action repeatable without a second effect.',
        'State belongs outside the process: what is done, what is next, what was decided. The Agent Control Center covers checkpoints and notes.',
        'Set limits in advance, on steps, money and time, and decide what happens when one is reached: stop with a report, not simply stop.',
        'Silence is the most dangerous result. Let each run report that it has ended, and raise an alarm when the report does not come.',
        'After an outage, decide on purpose: make up for missed runs, or go on with the next one. Ten daily reports at once help nobody.',
      ],
    },
    { type: 'heading', text: 'A person in the loop' },
    {
      type: 'p',
      text: 'Ask a person where an action cannot be undone, where it is expensive, or where the agent itself is uncertain. The question has to be answerable: what exactly will happen, why, what are the alternatives, and until when is an answer needed. “May I go on?” is not such a question. Count how often people say no. If out of five hundred approvals none was refused, nobody is reading them any more. Then ask less often and about the right things, and check the rest by samples.',
    },
    { type: 'heading', text: 'Agents that talk to agents' },
    {
      type: 'p',
      text: 'The MCP Dock connects an agent with tools: a call goes in, a result comes back. Another agent is a different kind of partner. It works for minutes or days, has questions of its own, and belongs to another team or company that does not show its inside. The **A2A protocol** (Agent2Agent, hosted by the Linux Foundation, version 1.0) describes this case. An **agent card** in JSON says who the agent is, what it can do, where it can be reached and how to sign in. Work is a **task** with an id and a state: submitted, working, input required, authentication required, completed, failed, canceled or rejected. Results come as **artifacts**. What the protocol does not settle is trust. The answer of a foreign agent is input like any other and has to be checked.',
    },
    { type: 'heading', text: 'Judging agents' },
    {
      type: 'p',
      text: 'With an agent there are two things to look at. The **outcome**: is the ticket solved, is the order in the database, judged by the final state and not by what the agent says about it. And the **trajectory**: which steps led there. A right result by a forbidden path is a failure, and a wrong result after nine good steps out of ten tells you where to work. Judge the outcome by code where possible, and allow different paths, since a fixed list of expected steps punishes good solutions.',
    },
    {
      type: 'p',
      text: 'The same agent gives different results on the same task. So run each task several times. **pass@k** is the chance that at least one of k attempts succeeds, which fits when somebody picks the best draft. **pass^k** is the chance that all k succeed, which fits when customers rely on it. In the τ-bench paper (2024), which introduced pass^k, the best agent solved about 61% of the retail tasks in one attempt, and all of eight attempts in less than 25%.',
    },
    {
      type: 'code',
      title: 'Two agents with an average of 60%, ten tasks',
      code: `agent A   every task succeeds with a chance of 0.6
agent B   six tasks always succeed, four never

            one attempt   pass@3             pass^3
agent A       60%         1 − 0.4³ = 94%     0.6³ = 22%
agent B       60%         60%                60%

Estimated from 8 attempts at one task, 6 of them successful:
pass^3 = C(6,3) / C(8,3) = 20 / 56 = 36%       pass@3 = 1 − 0 / 56 = 100%`,
    },
    {
      type: 'p',
      text: 'Agent B is easier to improve and easier to sell, because you know which four tasks to keep away from it. The average alone does not show that, so report per task. Cost belongs beside it, as **cost per solved task**: a run for $0.12 that succeeds in 60% of cases costs $0.20 per solution, a run for $0.30 with 95% costs $0.32. If each failure causes $4 of work for a person, it turns around: $0.12 + 0.4 × $4 = $1.72 against $0.30 + 0.05 × $4 = $0.50 per task.',
    },
  ],
  check: [
    {
      question: 'An agent that operates a web form clicks beside the button after the layout was changed. Which change helps most against this kind of error?',
      options: [
        'Let it address elements through the accessibility tree by role and name, and check the state after the click',
        'Send every screenshot twice, so that the model can compare the coordinates',
        'Wait five seconds longer before each click, so that the page is complete',
        'Keep all earlier screenshots in the history, so that it remembers the old position',
      ],
      answer: 0,
      explanation: 'Coordinates change with every layout, role and name usually do not. The look at the state afterwards catches what still goes wrong. Fixed waiting times make every step slower, and old pictures cost tokens and show something that no longer exists.',
    },
    {
      question: 'Users of a voice agent complain about slow answers. From the last word to the first sound it takes 1.9 seconds. Where do you begin?',
      options: [
        'With a voice that speaks faster, because that makes the answers shorter',
        'With a larger language model, because it needs fewer words for an answer',
        'With a measurement of each part, including the waiting for silence, and with overlapping the stages',
        'With a longer pause before the end of the turn, so that the transcript gets better',
      ],
      answer: 2,
      explanation: 'The sum hides the cause. The waiting time of the end-of-turn detection is often the largest item, and a stage that waits for the complete output of the one before is the second. A longer pause improves the transcript slightly and makes exactly this complaint worse.',
    },
    {
      question: 'A user interrupts a voice agent. Afterwards it refers to a delivery date that the user never heard. What went wrong?',
      options: [
        'The speech recognition misheard the date and wrote down another one',
        'The temperature was too high, so that the model invented a date',
        'The silence threshold was too short, so that the user was cut off',
        'The history contained the whole generated answer instead of only the part that was played',
      ],
      answer: 3,
      explanation: 'Speech is generated faster than it is played. If the history is not cut at the point of interruption, everything generated counts as said. Stop the playback, empty the buffer, shorten the history to what was heard.',
    },
    {
      question: 'Two agents each solve 60% of the attempts on average. One is asked by customers who try exactly once and rely on the result. Which figure tells you most about that?',
      options: [
        'pass@8, because it shows what the agent is able to do at best',
        'pass^k per task, because it shows which tasks succeed every time',
        'The average number of steps, because short paths are more reliable',
        'The share of runs that end without an error message of a tool',
      ],
      answer: 1,
      explanation: 'pass@k rewards an agent that succeeds now and then. Reliability means that the same task succeeds every time, and that is what pass^k measures. Broken down by task, it also shows which tasks the agent should not get yet.',
    },
    {
      question: 'An agent pays invoices every night. One morning, 14 invoices have been paid twice. The log shows two overlapping runs. What prevents this in the long run?',
      options: [
        'A lock per run and a payment id per invoice, so that a repeated order has no second effect',
        'A line in the prompt that says that no invoice may be paid twice',
        'A larger distance between two runs, so that they can hardly overlap',
        'A report each morning listing all payments of the night',
      ],
      answer: 0,
      explanation: 'The lock prevents the overlap, and the id makes the action harmless even if it is repeated for another reason. More distance only makes the case rarer. A prompt does not help, because neither of the two runs knows about the other. The report is useful, but it comes after the money has gone.',
    },
  ],
};
