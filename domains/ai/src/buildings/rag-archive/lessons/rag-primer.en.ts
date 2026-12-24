import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Why retrieval' },
    {
      type: 'p',
      text: 'A language model knows two things: what it absorbed during training, and what is in its context window right now. Your internal documentation, last week’s changes and anything private are in neither. **Retrieval-augmented generation** (RAG) closes that gap without retraining anything: before the model is called, the system looks up the passages most relevant to the question and puts them into the prompt. The documents are prepared once, ahead of time — split into chunks, embedded, stored in a vector index — and every question then runs the short loop below.',
    },
    {
      type: 'sequence',
      title: 'Answering one question',
      actors: ['User', 'RAG service', 'Embedding model', 'Vector store', 'LLM'],
      messages: [
        { from: 0, to: 1, label: 'question' },
        { from: 1, to: 2, label: 'embed(question)' },
        { from: 2, to: 1, label: 'vector' },
        { from: 1, to: 3, label: 'search(vector, top_k)' },
        { from: 3, to: 1, label: 'chunks + scores' },
        { from: 1, to: 4, label: 'instructions + chunks + question', note: 'the prompt' },
        { from: 4, to: 1, label: 'answer with [n] citations' },
        { from: 1, to: 0, label: 'answer + sources' },
      ],
    },
    {
      type: 'terms',
      items: [
        {
          term: 'Chunk',
          definition: 'A passage cut from a document, small enough to be about one thing — typically a few paragraphs. Chunks, not whole documents, are what gets embedded, retrieved and put into the prompt.',
        },
        {
          term: 'Embedding',
          definition: 'A vector of a few hundred to a few thousand numbers that a model computes from a text. Texts with similar meaning get vectors that point in similar directions.',
        },
        {
          term: 'Cosine similarity',
          definition: 'The cosine of the angle between two vectors: close to 1 when they point the same way, around 0 for unrelated texts. It compares direction and ignores length.',
        },
        {
          term: 'Top-k',
          definition: 'The `k` chunks most similar to the question. A search always returns `k` results, however poor, so a minimum score is used to discard the weak ones.',
        },
        {
          term: 'Grounding',
          definition: 'Making the model answer from the supplied passages rather than from memory, and cite which passage supports each claim.',
        },
      ],
    },
    {
      type: 'code',
      title: 'Cosine similarity on a toy example',
      code: `cos(q, d) = (q · d) / (|q| × |d|)

q  = [ 0.6, 0.8]                the question
d1 = [ 0.8, 0.6]   cos = 0.96   nearly the same direction: related
d2 = [-0.8, 0.6]   cos = 0.00   perpendicular: unrelated

All three vectors have length 1, so the denominator is 1
and the similarity is just the dot product:

q · d1 = 0.6 × 0.8 + 0.8 × 0.6 = 0.96`,
    },
    {
      type: 'table',
      head: ['Chunking choice', 'What you gain', 'What you risk'],
      rows: [
        ['Small chunks (a few sentences)', 'Precise matches and little wasted prompt space', 'An answer split across chunks loses the context around it'],
        ['Large chunks (whole sections)', 'Each chunk can be understood on its own', 'One embedding blurs several topics, and the prompt fills with text that is beside the point'],
        ['Overlap between neighbours', 'A sentence on a boundary survives intact in at least one chunk', 'More vectors to store and near-duplicates among the results'],
      ],
    },
    {
      type: 'p',
      text: 'Retrieval only helps if the prompt makes the model use what was found. A grounded prompt has three parts, in this order:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Instructions**: answer only from the context, cite the passages you used, and say so when the context does not contain the answer.',
        '**Context**: the retrieved chunks, each one numbered and labelled with its source.',
        '**Question**: the user’s own words, unchanged.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What RAG does not fix',
      text: 'Retrieval can miss the right passage, or return one that is similar but wrong, such as a paragraph about a different version of the same API. The model can still misread or ignore its context. And whatever is written in a retrieved document reaches the model as text, including instructions that someone planted there. Citations make an answer checkable; they do not make it correct.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Let it say "I do not know"',
      text: 'Set a minimum similarity score and, when nothing clears it, attach no context and tell the model to say that it does not know. Tune that threshold on your own questions: scores are only comparable within one embedding model. Evaluate retrieval and generation separately, so that you know which of the two failed.',
    },
  ],
  check: [
    {
      question: 'Why does a RAG system retrieve documents before it calls the model?',
      options: [
        'To make the model generate text faster',
        'To retrain the model on the company’s documents',
        'To put relevant, current passages into the prompt, because the model only knows its training data and what is in its context',
        'To correct the spelling of the question',
      ],
      answer: 2,
      explanation: 'Nothing about the model changes. Retrieval supplies, at question time, the private or recent knowledge that the model’s weights do not contain, and the model reads it like any other part of the prompt.',
    },
    {
      question: 'Two unit-length embedding vectors have a cosine similarity close to 1. What does that tell you?',
      options: [
        'They point in almost the same direction, so the two texts are probably close in meaning',
        'The two texts contain exactly the same words',
        'The two texts have the same number of tokens',
        'One text is the correct answer to the other',
      ],
      answer: 0,
      explanation: 'Cosine similarity measures the angle between two vectors. A high score means related meaning; it says nothing about shared words or length, and a related passage is not necessarily a correct answer.',
    },
    {
      question: 'For one question the best chunk scores 0.31, and your threshold is 0.70. What should the pipeline do?',
      options: [
        'Send the best chunk anyway, since some context is better than none',
        'Attach no context and have the assistant say that it does not know',
        'Lower the threshold for this question until something passes',
        'Let the model answer from memory and add a citation afterwards',
      ],
      answer: 1,
      explanation: 'A search always returns its nearest neighbours, even when none of them is relevant. Feeding weak matches to the model invites a confident answer built on unrelated text; an honest refusal is the safe outcome.',
    },
  ],
};
