import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    {
      type: 'callout',
      tone: 'warn',
      title: 'State of knowledge: December 2026',
      text: 'The dates and rules in this lesson were checked in December 2026. Laws on AI change quickly, and several of these dates were moved during 2026. This is an overview for people who build systems, **not legal advice**. Before you rely on a rule, read the current text or ask somebody who practises law in that country.',
    },
    { type: 'heading', text: 'Personal data in prompts' },
    {
      type: 'p',
      text: 'A prompt is a copy. If somebody pastes a customer’s letter into an assistant, the letter then exists in the request, in the log of your application, in the trace of the tool, perhaps in an evaluation set, and with the provider of the model. Data protection laws ask the same questions about each of these places: for what purpose, on what basis, how long, who can see it, and how it is deleted.',
    },
    {
      type: 'table',
      head: ['Place', 'What to settle', 'A usual measure'],
      rows: [
        ['Prompt', 'does the task need this detail at all?', 'replace names and numbers by placeholders before the call'],
        ['Provider', 'is the text stored, for how long, in which country, is it used for training?', 'a contract for data processing; retention and training use fixed in writing'],
        ['Logs and traces', 'who reads them, and when are they deleted?', 'access by role, an expiry date, masking at the time of writing'],
        ['Index for retrieval', 'may everybody who asks see every document?', 'filter by the rights of the person who asks'],
        ['Training data', 'is the purpose covered, and what happens if somebody objects?', 'leave personal data out, or remove it before training'],
      ],
    },
    {
      type: 'p',
      text: 'The last row is the hardest. A row in a database can be deleted. A model that has learned from that row cannot simply forget it. Removing the influence of single examples from trained weights is still a research topic, and the reliable way is to train again without them. So keep personal data in places where deletion is a command: in a database or an index, not in weights.',
    },
    {
      type: 'code',
      title: 'Less data, same result (invented example)',
      code: `task      find the reason for the complaint and suggest a reply

before    Lan Haddad, born 4 May 1961, booking TB-2291,
          writes: after my knee operation I needed a lift, and ...

sent      [CUSTOMER], booking [B1],
          writes: for [HEALTH REASON] I needed a lift, and ...

after     your code puts [CUSTOMER] and [B1] back into the reply.
          The table of placeholders never leaves your system.`,
    },
    { type: 'heading', text: 'Who answers for a wrong answer' },
    {
      type: 'p',
      text: 'A model can state something false in a confident tone. For the person who relied on it, that is not the model’s mistake but yours. In Moffatt v. Air Canada (February 2024), a chatbot had told a customer that a reduced fare could be claimed after the flight. The page it linked said the opposite. The airline argued that the chatbot was responsible for its own statements. The tribunal in British Columbia disagreed and awarded 650.88 Canadian dollars in damages: a company is responsible for all the information on its website, whether it comes from a fixed page or from a bot. Rulings differ from country to country, but do not plan on “it was the AI” as a defence.',
    },
    { type: 'heading', text: 'Fair, by which measure' },
    {
      type: 'p',
      text: 'A model that never sees which group a person belongs to can still treat groups differently, because other data carries the information: a postcode, a school, a gap in a CV. To find out, you have to measure, and there are several measures that contradict each other. Here is an example to calculate by hand. A lender scores 100 applicants from group A, of whom 60 would repay, and 100 from group B, of whom 30 would repay.',
    },
    {
      type: 'table',
      head: ['Decision', 'Approved: payers + others', 'Share approved', 'Payers approved', 'Non-payers approved', 'Approved people who repay'],
      rows: [
        ['Group A', '48 + 8 = 56', '56%', '48 of 60 = 80%', '8 of 40 = 20%', '48 of 56 = 86%'],
        ['Group B, equal opportunity', '24 + 14 = 38', '38%', '24 of 30 = 80%', '14 of 70 = 20%', '24 of 38 = 63%'],
        ['Group B, demographic parity', '30 + 26 = 56', '56%', '30 of 30 = 100%', '26 of 70 = 37%', '30 of 56 = 54%'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Equal opportunity** asks that people who would repay have the same chance in both groups (80% and 80%). But then 56% of group A and only 38% of group B get a loan.',
        '**Demographic parity** asks for the same share of approvals (56% and 56%). But then 37% of the non-payers in B get a loan they cannot repay, against 20% in A, and a default hurts them as well.',
        '**Equal precision**, also called predictive parity, asks that an approval means the same everywhere. Here it is 86% against 63%, although chances were equal.',
      ],
    },
    {
      type: 'p',
      text: 'This is not a badly built model. If two groups repay at different rates and the prediction is not perfect, these demands cannot all be met at once. Kleinberg, Mullainathan and Raghavan, and independently Chouldechova, proved results of this kind in 2016. The choice between them is not a technical one. Somebody has to make it, give reasons and answer for it, and the reasons depend on the harm of a wrong yes and a wrong no. In the lab “Fair enough” you can try to satisfy all of them.',
    },
    { type: 'heading', text: 'Openness, oversight, papers' },
    {
      type: 'terms',
      items: [
        { term: 'Transparency', definition: 'People know that they are talking to a machine, that a text or picture was generated, and what an automated decision was based on. Say it at the first contact, not in the small print.' },
        { term: 'Human oversight', definition: 'A person can understand the output, disregard it, reverse it and stop the system. That takes time, knowledge and authority. A person who confirms 300 recommendations a day is a signature, not oversight. The tendency to trust a machine too much is called automation bias.' },
        { term: 'Documentation', definition: 'What the system is for and not for, which data and which model version it uses, how it was tested with which results, known limits, who is responsible. A model card and a data sheet are established forms for this.' },
        { term: 'Contesting', definition: 'Somebody affected by a decision can have it reviewed by a person. In the EU, Article 22 of the GDPR restricts decisions that are made by machines alone and have legal or similarly serious effects.' },
      ],
    },
    { type: 'heading', text: 'The EU AI Act' },
    {
      type: 'p',
      text: 'The regulation has been in force since 1 August 2024. It also applies to companies outside the EU if their system is offered there or its output is used there. It sorts by use, not by technology: the same model can be in several classes.',
    },
    {
      type: 'stack',
      title: 'Four levels of risk',
      layers: [
        { label: 'Prohibited', detail: 'for example social scoring, manipulation that causes serious harm, and since December 2026 systems for sexual images of people without their consent', tone: 'warn' },
        { label: 'High risk', detail: 'for example selection of applicants, credit scoring of people, admission to schools and exams; duties on data, documentation, oversight, accuracy and security', tone: 'accent' },
        { label: 'Transparency duties', detail: 'chatbots say what they are; generated media are marked; deep fakes are disclosed', tone: 'primary' },
        { label: 'Minimal risk', detail: 'for example spam filters and most games; no further duties under this law', tone: 'good' },
      ],
    },
    {
      type: 'table',
      head: ['Applies from', 'What'],
      rows: [
        ['2 February 2025', 'prohibitions, and the rules on AI literacy'],
        ['2 August 2025', 'duties for providers of general-purpose AI models; authorities and penalties'],
        ['2 August 2026', 'the regulation in general, including the transparency duties of Article 50'],
        ['2 December 2026', 'the prohibition on sexual images without consent and on abuse material; generators already on the market before August 2026 must mark their output by now'],
        ['2 December 2027', 'high-risk uses of Annex III: work, credit, education and others (moved from August 2026)'],
        ['2 August 2028', 'high-risk AI in products such as machines or medical devices, Annex I (moved from August 2027)'],
      ],
    },
    {
      type: 'p',
      text: 'The two postponements come from Regulation (EU) 2026/1744, in force since 27 July 2026. Many articles still show the old dates. Fines go up to 35 million euros or 7% of worldwide annual turnover for prohibited practices, and up to 15 million euros or 3% for breaches of most other duties. For companies the higher amount is the limit, for small and medium-sized ones the lower.',
    },
    { type: 'heading', text: 'Vietnam' },
    {
      type: 'table',
      head: ['Law', 'In force', 'What builders should know'],
      rows: [
        ['Law on Artificial Intelligence, No. 134/2025/QH15', '1 March 2026', 'three risk levels: high, medium, low; duties to say that people are dealing with AI and to mark generated content; systems already running have until 1 March 2027 to comply, in health, education and finance until 1 September 2027'],
        ['Decree 142/2026/NĐ-CP on the AI law', '1 May 2026', 'details on classification, on notifying medium- and high-risk systems to the Ministry of Science and Technology, and on reporting serious incidents: in urgent cases a first report within 72 hours'],
        ['Law on Personal Data Protection, No. 91/2025/QH15', '1 January 2026', 'consent, purpose and rights of the people concerned; its own article on AI; notice of a breach within 72 hours; fines up to 5% of the previous year’s revenue for unlawful transfers abroad, and up to ten times the gain for trading in personal data'],
      ],
    },
    {
      type: 'p',
      text: 'The 72 hours appear in the GDPR as well: a breach has to be reported to the authority within this time after it becomes known, unless a risk for people is unlikely. You cannot write a process in 72 hours. You can only use one that already exists.',
    },
    { type: 'heading', text: 'Frameworks you may choose' },
    {
      type: 'terms',
      items: [
        { term: 'NIST AI Risk Management Framework 1.0', definition: 'From the United States, January 2023, voluntary. Four functions: Govern (who decides), Map (what the system does and whom it affects), Measure (how well, with which tests), Manage (what is done about it). A draft of a successor was published in December 2026 and is open for comments until February 2027.' },
        { term: 'ISO/IEC 42001:2023', definition: 'The first international standard for an AI management system. It describes how an organisation sets policy, assesses risks and improves, much as ISO/IEC 27001 does for information security. Independent bodies can certify it. A certificate says something about the organisation, not that a certain model is safe.' },
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'One page per system',
      text: 'Purpose, and what it must not be used for. Whose data, where it is stored, when it is deleted. Risk class in each country where you offer it, with the reason. The measure of fairness, who chose it and why. Test results with date and version. Who can stop it, and whom to call within 72 hours. If this page is easy to write, most of the work is done. If not, you have found the work.',
    },
  ],
  check: [
    {
      question: 'A customer asks you to delete personal data. It is in a database, in a retrieval index and in the training set of a model you have fine-tuned. Where is deletion hardest?',
      options: [
        'In the database, because older backups still contain the deleted row',
        'In the index, because nobody can read a name out of a stored vector',
        'In the model, because the influence of single examples stays in it',
        'Nowhere, as long as the training set itself is deleted completely',
      ],
      answer: 2,
      explanation: 'Deleting the training set changes nothing about the finished weights. Rows and index entries can be deleted, backups expire. So personal data belongs in places where deletion is a command.',
    },
    {
      question: 'In the lending example, 80% of the payers are approved in both groups. Still, 56% of group A and 38% of group B get a loan. Why?',
      options: [
        'The groups contain different shares of payers, and the rates are equal',
        'The model has used the group as an input, although it was not told to',
        'There is a mistake, because equal rates always lead to equal shares',
        'The threshold for group B was chosen too low, so too few people pass it',
      ],
      answer: 0,
      explanation: 'A: 0.8 × 60 + 0.2 × 40 = 56. B: 0.8 × 30 + 0.2 × 70 = 38. The same rates applied to different groups give different shares. Whether that is acceptable is a question of values, and the model does not answer it.',
    },
    {
      question: 'A bank wants a language model to recommend a yes or no for private loans in the EU. The same model also sorts its spam. How does the AI Act treat this?',
      options: [
        'Both uses are high risk, because one and the same model is behind them',
        'Neither is regulated, because language models are general-purpose',
        'Both are prohibited, because a machine is involved in a decision on money',
        'Credit scoring of people is high risk, spam filtering is minimal risk',
      ],
      answer: 3,
      explanation: 'The law sorts by use. Assessing the creditworthiness of people is listed in Annex III, whose duties apply from 2 December 2027. In addition, the GDPR restricts decisions made by machines alone.',
    },
    {
      question: 'A clerk confirms 300 recommendations of a model a day and has rejected none in four months. What does that tell you about human oversight?',
      options: [
        'It works well, because a person looks at and confirms every single case',
        'It exists on paper; time or authority to disagree is probably missing',
        'It is unnecessary, because the model has evidently made no mistakes',
        'It would work if every confirmation were signed by hand on paper',
      ],
      answer: 1,
      explanation: 'With 300 cases a day there are fewer than two minutes for each. An unbroken row of confirmations is a sign of automation bias. A test helps: mix in cases with a known error, and count how many are noticed.',
    },
    {
      question: 'Your chatbot promises a customer a refund that your terms do not provide for. What is the sensible assumption?',
      options: [
        'The provider of the model is liable, because its model wrote the text',
        'Nobody is liable, because customers know that bots often make mistakes',
        'You answer for your website, so the bot needs limits and a way to staff',
        'It is enough to write “answers may be wrong” in small print below the chat',
      ],
      answer: 2,
      explanation: 'That is how the tribunal saw it in the Air Canada case. Notes help people to judge an answer, but they do not reliably shift responsibility. Binding statements should come from a rule or a page, not from free generation.',
    },
  ],
};
