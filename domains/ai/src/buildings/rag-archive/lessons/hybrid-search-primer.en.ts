import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a vector cannot see' },
    {
      type: 'p',
      text: 'An embedding compresses a text into one direction that stands for its meaning. That is why “the package is late” finds a page called “Carrier delays”. It is also why `PAY-4012` finds `PAY-4021`: to the model both are “an error code of a payment system”, and four digits carry no meaning it could have learned. Error codes, product numbers, version strings, function names and surnames all behave like this. The search returns neighbours with healthy scores, and nothing tells you that the one detail that mattered was ignored. This lesson builds the pipeline that most serious RAG systems arrive at: two kinds of search, a fusion, and a second, slower reader.',
    },
    {
      type: 'table',
      head: ['Question', 'Keyword search (BM25)', 'Vector search'],
      rows: [
        ['“PAY-4012”', 'finds the page: a rare term', 'finds pages about payment errors'],
        ['“The package is late”', 'finds pages that contain “the” and “is”', 'finds “Carrier delays”'],
        ['“refund fails with PAY-4012”', 'finds the code and pages about refunds', 'finds pages about refunds'],
        ['“How do I do it in version 2?”', 'cannot know which version applies to whom', 'cannot either: this is a filter'],
      ],
    },
    { type: 'heading', text: 'BM25 in one formula' },
    {
      type: 'p',
      text: 'A keyword index stores, for each **term**, the documents that contain it. BM25 scores a document by adding up the terms of the question it contains. Rare terms count more (`idf`), a repeated term counts more but with diminishing returns (`k1`), and long documents get a discount (`b`). It needs no training and no GPU, and it can explain every score.',
    },
    {
      type: 'code',
      title: 'The score as Elasticsearch computes it (Lucene itself drops the constant k1 + 1; the order is the same)',
      code: `score(d, q) = Σ  idf(t) × tf × (k1 + 1) / (tf + k1 × (1 − b + b × |d| / avgdl))
             t in q

idf(t) = ln(1 + (N − n + 0.5) / (n + 0.5))      defaults: k1 = 1.2, b = 0.75

N = 10,000 pages       n = pages with the term      idf
"the"                  9,000                        0.11
"payment"              1,200                        2.12
"4012"                 2                            8.29`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The analyzer decides what a term is',
      text: 'Before anything is indexed, an **analyzer** splits the text. With the `standard` analyzer of Elasticsearch, `PAY-4012` becomes `pay` and `4012`. With `simple`, which splits at everything that is not a letter, only `pay` is left, and the code is gone before the first search. Test your own identifiers with the `_analyze` API. For important ones, extract them into a `keyword` field and match them exactly. The analyzer runs on documents and on questions, so a change means indexing the documents again. PostgreSQL’s built-in full-text search has the same step, called a text search configuration; note that its `ts_rank` does not use how rare a term is in the corpus, so it is not BM25.',
    },
    { type: 'heading', text: 'Merging two rankings' },
    {
      type: 'p',
      text: 'BM25 scores have no upper limit, cosine values lie between −1 and 1, and both shift from question to question. Adding them means that one side dominates by accident. **Reciprocal rank fusion** (RRF; Cormack, Clarke and Büttcher, 2009) avoids the problem by throwing the scores away. Each list gives a document `1 / (k + rank)`, and the sums are sorted. The constant 60 comes from the original paper, whose authors fixed it early and found that the exact value matters little. Elasticsearch uses the same default.',
    },
    {
      type: 'code',
      title: 'RRF by hand, k = 60',
      code: `rank   vector    BM25
1      A         D            A: 1/61         = 0.0164
2      B         B            B: 1/62 + 1/62  = 0.0323   <- first
3      C         E            D: 1/61         = 0.0164

A document in second place on both lists beats one that is first on a single list.
If D is the page with the exact error code, it is now behind B.`,
    },
    {
      type: 'p',
      text: 'The example shows the strength and the weakness. RRF rewards agreement, which is a good default when nobody knows which list to trust. But a page that only the keyword index can find has nobody to agree with. With longer candidate lists there are more pages that appear in both by chance, and the exact match slides further down. Fusion makes sure that the right page is **among** the candidates. Putting it on top is the job of the next stage. Weighted variants exist, but a weight that helps error codes hurts described problems, so tune it on both kinds of questions.',
    },
    {
      type: 'code',
      title: 'Hybrid search with one filter for both sides (Elasticsearch)',
      code: `GET pages/_search
{
  "size": 40,
  "retriever": { "rrf": {
    "filter": { "term": { "version": "v2" } },
    "rank_window_size": 40,
    "rank_constant": 60,
    "retrievers": [
      { "standard": { "query": { "match": { "content": "Checkout stops with PAY-4047" } } } },
      { "knn": { "field": "embedding", "query_vector": [0.021, -0.113, ...],
                 "k": 40, "num_candidates": 200 } }
    ]
  } }
}`,
    },
    { type: 'heading', text: 'A second, slower reader' },
    {
      type: 'p',
      text: 'The embedding of a page is computed before anybody has asked a question, so it has to be a summary for all possible questions. A **cross-encoder** gets the question and one page together and returns a score for this pair. It can see that the code in the question is the code in the heading, or that the page says “not” where the question hopes for “yes”. The price is that nothing can be computed in advance: every candidate is a run of a neural network. So the cheap searches choose candidates, and the **reranker** sorts them.',
    },
    {
      type: 'stack',
      title: 'Each stage sees less and looks closer',
      layers: [
        { label: 'Filter', detail: 'version, language, permissions: metadata, not similarity', tone: 'muted' },
        { label: 'Keyword and vector search', detail: 'the whole corpus, a few milliseconds each, in parallel', tone: 'primary' },
        { label: 'Fusion', detail: 'two lists become one; aims for recall', tone: 'accent' },
        { label: 'Reranker', detail: 'tens of candidates, one model run per pair; aims for the right order', tone: 'warn' },
        { label: 'Prompt', detail: 'the best few chunks, with their source', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'The cost grows with the number of pairs and the length of the pages. The Sentence Transformers documentation lists about 1,800 pairs per second for `ms-marco-MiniLM-L6-v2` and about 340 for the larger `electra-base` model, as a comparison between models and without naming the hardware. Measure yours at the real chunk length. Two settings belong together: **how many candidates** you fetch and **how many of them** are read again. Fetching 200 and reading 20 is worse than fetching 20 and reading 20, because the additional candidates push the right one below the line.',
    },
    {
      type: 'table',
      head: ['Symptom', 'Where it is lost', 'What helps'],
      rows: [
        ['The page is in neither list', 'search', 'analyzer, chunk context, a rewritten question, more candidates'],
        ['It is in one list, but not among the reranked ones', 'fusion and depth', 'a deeper reranker, or shorter candidate lists'],
        ['The reranker saw it and put it low', 'reranker', 'another model; check that it sees the heading and is not cutting the text'],
        ['It is in the prompt, the answer is wrong', 'generation', 'not a retrieval problem; look at the prompt'],
      ],
    },
    { type: 'heading', text: 'Give each stage better input' },
    {
      type: 'list',
      items: [
        '**Filter inside the search.** Versions, languages and above all **permissions** are facts, not similarities. A filter on the final list only removes results: the wrong ones have already used up the places. Put the condition into both searches.',
        '**Give chunks their context back.** “It is 600 per minute for each key” is useless without its heading. Index the document title and the section path with the chunk. Anthropic’s contextual retrieval goes further and lets a model write 50 to 100 tokens of context for each chunk.',
        '**Rewrite the question, carefully.** In a chat, “and in version 2?” has to become a complete question first. Splitting a question with two parts, or adding synonyms, can help too. HyDE (Gao and others, 2022) embeds a hypothetical answer in place of the question. Every rewrite costs a model call, and it can lose the very identifier you need, so always search with the original wording as well.',
        '**Keep the prompt short.** More chunks are not free: they cost tokens, and models use information in the middle of a long context less reliably than at its edges (Liu and others, “Lost in the Middle”, 2023).',
      ],
    },
    { type: 'heading', text: 'Measure before and after' },
    {
      type: 'p',
      text: 'Every stage sounds like an improvement, and every stage costs time and maintenance. So start with labelled questions: 50 to 100 real ones, each with the page that answers it. Measure **recall@k after each stage**, not only at the end, because that shows where pages get lost. And report each kind of question separately. If 5% of the questions contain an error code, a complete failure on them moves the average by five points at most.',
    },
    {
      type: 'table',
      head: ['Anthropic, September 2024', 'Right chunk not in the top 20', 'Compared with the start'],
      rows: [
        ['Embeddings', '5.7%', ''],
        ['Embeddings with context per chunk', '3.7%', '35% fewer failures'],
        ['... plus BM25 with context', '2.9%', '49% fewer'],
        ['... plus a reranker (150 candidates to 20)', '1.9%', '67% fewer'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'How to read such numbers',
      text: 'They are averages over the corpora of that study, and the order of the gains may differ in yours. In the BEIR benchmark (Thakur and others, 2021), BM25 was a robust baseline that many trained retrievers did not beat outside the domain they were trained on. The toy corpus of this building is small and built so that each stage matters. Use it to learn what each stage does, not how much it is worth.',
    },
  ],
  check: [
    {
      question: 'A hybrid search takes 20 candidates from each index, reranks 20 and works well. Somebody raises the candidates to 200 per index and leaves the rest. Recall in the prompt drops. Why?',
      options: [
        'BM25 becomes less precise when it returns more results',
        'The fusion constant 60 only allows 60 candidates per list',
        'More pages appear in both lists, overtake the right one, and it falls below the 20 that are reranked',
        'The reranker gives lower scores when more pages are waiting',
      ],
      answer: 2,
      explanation: 'RRF adds up places from both lists, so a page that is mediocre in both can pass a page that is first in one. The reranker could repair that, but it only reads the first 20. Candidates and depth have to be raised together, and depth costs time.',
    },
    {
      question: 'Why does reciprocal rank fusion ignore the scores of the two searches?',
      options: [
        'They are on different scales that cannot be compared, while a place in a list always can',
        'Reading the scores from two systems would take too long',
        'Scores are only correct if both systems use the same analyzer',
        'Because scores of vector searches change with every request',
      ],
      answer: 0,
      explanation: 'A BM25 score of 12 and a cosine of 0.71 have no common unit, and both distributions change with the question. Ranks are comparable. The price is that a very clear win and a narrow one count the same.',
    },
    {
      question: 'The assistant must only quote documents that the user may read. Where does this rule belong?',
      options: [
        'In the system prompt, as an instruction to the model',
        'After the reranker, by removing forbidden chunks from the final list',
        'In the reranker, which should score forbidden chunks lower',
        'In both searches, as a filter on metadata',
      ],
      answer: 3,
      explanation: 'A permission is a hard condition. In the search it also makes sure that the candidates are all usable. A filter at the end is safe but may leave nothing, and an instruction or a low score is not a boundary at all.',
    },
    {
      question: 'You switch the keyword field from an analyzer that drops digits to one that keeps them, and apply it to new questions only. What happens with “PAY-4012”?',
      options: [
        'It is found, because the question now contains the term 4012',
        'It is still not found, because the index was built without the term 4012',
        'The search fails with an error about different analyzers',
        'It is found, but with a lower score than before',
      ],
      answer: 1,
      explanation: 'The index holds the terms that were produced when the documents were indexed. Looking for 4012 there finds nothing. The documents have to be indexed again with the new analyzer, usually into a new index that then takes over the alias.',
    },
  ],
};
