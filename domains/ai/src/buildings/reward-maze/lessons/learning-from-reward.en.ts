import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Learning without an answer key' },
    {
      type: 'p',
      text: 'A classifier learns from examples with the right answer beside them. Many problems have no such list. Nobody can say which move in the tenth minute won the game, but everybody can see who won. **Reinforcement learning** (RL) is learning from that kind of signal: a program acts, now and then a number tells it how well things are going, and it changes its behaviour so that the numbers add up to more.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Agent and environment', definition: 'The agent chooses, the environment answers. Here “agent” means only the part that decides. It has nothing to do with a language model that calls tools, although such a model can be trained this way.' },
        { term: 'State', definition: 'What the agent knows when it chooses: its cell in a maze, the board, the text written so far.' },
        { term: 'Action', definition: 'One of the choices open to it: a step, a move, the next token.' },
        { term: 'Reward', definition: 'A number after each action. It says how good this moment was, not whether the action was wise.' },
        { term: 'Policy', definition: 'The rule that turns a state into an action, or into a probability for each action. This is what is being learned.' },
        { term: 'Episode', definition: 'One run from a start to an end, for example until the goal, the pit or a time limit.' },
      ],
    },
    { type: 'heading', text: 'The return: rewards that come later' },
    {
      type: 'p',
      text: 'The agent should not grab the next reward, it should do well in total. That total is the **return**: all rewards from now on, where a reward that comes *k* steps later is multiplied by γ to the power *k*. The **discount** γ (gamma) lies between 0 and 1. Take three steps that cost 1 each and a goal that pays 10. With γ = 0.9 the return is −1 − 0.9 − 0.81 + 0.729 × 10 = **4.58**. With γ = 0.5 it is −1 − 0.5 − 0.25 + 0.125 × 10 = **−0.5**, and an agent that may also stay where it is will not bother to go.',
    },
    {
      type: 'p',
      text: 'So γ is a statement about how far ahead the agent looks. As a rule of thumb it looks about 1 / (1 − γ) steps ahead: 10 steps with 0.9, 100 steps with 0.99. A goal that is 40 steps away keeps only 1.5% of its value with γ = 0.9, and 67% with 0.99.',
    },
    { type: 'heading', text: 'Values, and the equation behind them' },
    {
      type: 'p',
      text: 'The **value** of an action in a state, written Q(s, a), is the return to expect if you take that action now and act well afterwards. Whoever has these numbers needs no plan: in every state the action with the highest Q is the right one. They depend on each other in a simple way, called the **Bellman equation**. For the best possible behaviour it says that the value of an action is its reward plus γ times the value of the best action in the next state. Far-sighted behaviour comes out of a comparison between neighbours.',
    },
    {
      type: 'code',
      title: 'Q-learning: one update after every move',
      code: `Q(s, a)  <-  Q(s, a) + alpha * ( r + gamma * max Q(s', a') - Q(s, a) )

alpha = 0.1    gamma = 0.95
Q(s, a) = 2.0  r = -1        best value in the next state = 5.0

target    = -1 + 0.95 * 5.0      =  3.75
surprise  = 3.75 - 2.0           =  1.75
new value = 2.0 + 0.1 * 1.75     =  2.175`,
    },
    {
      type: 'p',
      text: 'The agent does not know the rules of its world, so it cannot solve the equation. It moves, looks at what happened and shifts its estimate a little towards what the equation asks for. **α** (alpha), the learning rate, says how much. A large α learns quickly and forgets quickly, which hurts when the world is random. Note that the target contains another estimate. Values are learned from values, so a reward travels backwards through the table, about one step for each visit. The visualization of this building shows that with real numbers.',
    },
    { type: 'heading', text: 'Exploration against exploitation' },
    {
      type: 'p',
      text: 'An agent that always takes the best action it knows will never learn about the others. The first restaurant that was all right would be its restaurant for life. The simplest remedy is **ε-greedy**: with probability ε (epsilon) take a random action, otherwise the best known one. With four actions and ε = 0.1, the best one is taken in 92.5% of all cases, because one random draw in four hits it as well. That sounds like a small disturbance, but the chance of walking 20 steps exactly as planned is only 21%.',
    },
    {
      type: 'list',
      items: [
        '**Too little exploration** settles for the first thing that pays. The lab has a maze in which a small prize close by hides a large one far away.',
        '**Too much** gathers knowledge and never uses it, and in the real world every trial costs something.',
        '**Decay** is the usual compromise: explore much at first, then less. If the world changes later, a policy that no longer tries anything will not notice.',
        '**Sparse rewards** are the hard case. If only the goal pays and a random walk rarely reaches it, the agent learns nothing for a long time, whatever ε is.',
      ],
    },
    { type: 'heading', text: 'On-policy and off-policy' },
    {
      type: 'p',
      text: 'Q-learning assumes in its target that the next action will be the best one, even when the next action is in fact a random one. It learns about one policy (the best) while following another (the exploring one). This is called **off-policy**. **SARSA** uses the action that the agent really takes next. It learns the value of what it does, mistakes included: **on-policy**. In the example above, suppose the next action was an exploring one with a value of 1.0. Then the target is −1 + 0.95 × 1.0 = −0.05 and the new value 2.0 + 0.1 × (−2.05) = 1.795. The same move, and one method raises the value while the other lowers it.',
    },
    {
      type: 'p',
      text: 'The well-known example in the textbook by Sutton and Barto is a path along a cliff, and the lab has one too. Q-learning walks right along the edge, which is the shortest way for somebody who never stumbles, and falls again and again as long as it explores. SARSA learns the detour. Neither is wrong. Q-learning answers “what is the best way?”, SARSA answers “what is the best way for someone who stumbles now and then?”. If ε is lowered slowly towards zero, both arrive at the same path.',
    },
    { type: 'heading', text: 'Beyond the table' },
    {
      type: 'p',
      text: 'The maze of the lab has 60 cells and 4 actions, which makes 240 numbers. A camera picture has more possible states than any table could hold. Then a neural network takes the place of the table and estimates Q for states it has never seen. It also becomes unstable more easily: one update changes the values of many states at once, including the one the target was taken from. Two common stabilisers are a **replay buffer**, from which old moves are drawn in random order, and a **target network**, a copy that is updated only now and then.',
    },
    {
      type: 'p',
      text: 'The second family has no table of values at its centre. A **policy gradient** method adjusts the policy itself. Let it act, and then make each action that was taken more likely in proportion to its **advantage**, which is how much better things went than expected. If a policy usually earns 0.4 and this time earned 1, the advantage is 0.6 and the actions gain probability. If it earned 0, the advantage is −0.4 and they lose some. This works with very many possible actions, for example the next token of a language model, and it is the basis of the next lesson. Its weakness is noise: a lucky episode praises everything that was done in it.',
    },
    {
      type: 'table',
      head: ['Method', 'What is learned', 'Learns from', 'Typical use'],
      rows: [
        ['Bandit', 'the average reward of each option', 'its own choices, without states', 'variants of a page, choice of a headline'],
        ['Q-learning', 'values of the best policy', 'any moves, also old ones', 'few actions, reusable experience'],
        ['SARSA', 'values of its own policy', 'its own moves', 'when mistakes during learning are expensive'],
        ['Policy gradient', 'the policy itself, often with a value network beside it', 'mostly fresh moves of its own', 'robots, games, tuning of language models'],
      ],
    },
    { type: 'heading', text: 'The reward is not the goal' },
    {
      type: 'p',
      text: 'The agent does what the numbers reward, not what you meant. OpenAI described in 2016 how an agent played the boat race CoastRunners. The game gives points for targets along the course and none for finishing. The agent found a lagoon where three targets kept coming back, and drove in circles there, on fire and against the traffic. It never finished the race, and its score was on average 20 percent higher than that of human players. This is called **reward hacking**. The challenge of this building shows the same thing with a support assistant.',
    },
    { type: 'heading', text: 'When to use it, and when not' },
    {
      type: 'table',
      head: ['Situation', 'Better choice'],
      rows: [
        ['You have many examples with the right answer', 'supervised learning: far less data, and simple to test'],
        ['The rules are known and small enough to compute', 'planning or an optimiser, without any learning'],
        ['One decision at a time, feedback soon after', 'a bandit'],
        ['A chain of decisions, late feedback, and a simulator or cheap trials', '**reinforcement learning**'],
        ['Mistakes hurt people and there is no simulator', 'not RL by trial; at most learning from recorded data, checked by experts'],
      ],
    },
    {
      type: 'list',
      items: [
        'Write down the goal in words before the reward, and measure it separately.',
        'Start with two baselines: a fixed rule and a random policy. If the trained agent does not clearly beat the rule, use the rule.',
        'Run several seeds. Two runs with the same settings can differ more than two methods do.',
        'Watch episodes, not only the learning curve. A rising curve says that the number rises.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The maze is small enough for a table, its state is fully visible, and thousands of episodes take milliseconds. Real environments show only part of their state, and there the trials are the expensive part. The updates in the lab are the real ones.',
    },
  ],
  check: [
    {
      question: 'Learning rate 0.5, discount 0.9. Q(s, a) is 4. The move brings a reward of 1, and the best value in the next state is 10. What is Q(s, a) after one step of Q-learning?',
      options: ['10, the reward plus nine tenths of the next value', '7, halfway between the old value and the target', '5, the old value plus the reward', '6.5, the average of the old value and 9'],
      answer: 1,
      explanation: 'The target is 1 + 0.9 × 10 = 10. The surprise is 10 − 4 = 6, and half of it is added: 4 + 3 = 7. The value would become 10 at once only with a learning rate of 1.',
    },
    {
      question: 'An agent with γ = 0.8 ignores a large reward that is 30 steps away. What is the most direct explanation?',
      options: [
        'The learning rate is too low, so the reward is forgotten before it arrives',
        'It is on-policy and therefore avoids long ways',
        'The random moves lead it off the path in most episodes',
        'After 30 steps only about a thousandth of the reward counts',
      ],
      answer: 3,
      explanation: '0.8 to the power 30 is about 0.0012. A reward of 1,000 is then worth about 1.2 at the start, so any small cost on the way outweighs it. A larger γ makes the agent look further ahead.',
    },
    {
      question: 'A warehouse robot learns while it works, and it keeps making a few random moves. A collision is very expensive. Which method fits better?',
      options: [
        'SARSA, because its values include the random moves it really makes',
        'Q-learning, because its values describe the best possible path',
        'Q-learning, because it may also learn from recorded moves',
        'SARSA, because it needs no random moves in order to learn',
      ],
      answer: 0,
      explanation: 'With SARSA, a cell next to an obstacle gets a low value because this robot sometimes stumbles there. Q-learning rates the same cell as if no stumble could happen. Both need exploration.',
    },
    {
      question: 'A web shop wants to find out which of five banners sells best. Visitors are independent, and a sale shows within minutes. What do you suggest?',
      options: [
        'Q-learning with the visitor number as the state',
        'A policy gradient method with a neural network',
        'A bandit method, or a plain A/B test',
        'A simulator of the shop, and SARSA inside it',
      ],
      answer: 2,
      explanation: 'There is one decision per visitor, and it does not change the situation of the next one. Without a chain of decisions there is nothing for discounting and value functions to do.',
    },
    {
      question: 'After 2,000 episodes the learning curve is flat at a low level. The agent walks straight to a small prize, although a large one exists. ε was 0.02 from the start. What do you try first?',
      options: [
        'Four times as many episodes with the same settings',
        'A high ε at first, which then decays slowly',
        'A learning rate of 1, so that every reward counts in full',
        'A lower γ, so that the small prize looks less attractive',
      ],
      answer: 1,
      explanation: 'The agent settled before it had seen the alternative. More of the same repeats the same path. A lower γ makes the distant prize less attractive still. Exploring much at the beginning gives the large prize a chance to be found.',
    },
  ],
};
