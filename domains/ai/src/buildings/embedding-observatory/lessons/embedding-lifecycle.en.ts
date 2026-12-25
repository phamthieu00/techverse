import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Vectors belong to a model' },
    {
      type: 'p',
      text: 'The first lesson of this building ended with a working search. This one is about the years after that: the model gets replaced, the corpus outgrows the memory, and nobody notices when quality slips. One fact is behind most of the trouble. **A vector only has a meaning relative to other vectors of the same model.** Training starts from random numbers, so two models put the same idea in different directions, even if both return 1,024 numbers. A cosine between them is a number without a message, and no database, type check or index will object to it.',
    },
    {
      type: 'table',
      head: ['Change', 'What you see', 'What has to happen'],
      rows: [
        ['Another model, other dimension', 'an error at the first insert', 'a new column or index, and embedding everything again'],
        ['Another model, same dimension', 'no error; searches return unrelated texts', 'the same, and you have to notice it yourself'],
        ['Same name, other revision, pooling or prefix (`query:`, `passage:`)', 'no error; scores shift a little or a lot', 'pin the exact revision and settings; embed again if they changed'],
        ['Other chunking or text cleaning', 'the space is the same, the texts are not', 'embed the affected documents again; mixing is safe but uneven'],
        ['Other storage form of the same vectors', 'slightly different order', 'rebuild the index; the texts are not needed'],
      ],
    },
    {
      type: 'p',
      text: 'It follows that the source text is the real asset, and vectors are a cache of it. Keep the text, or a way to get it back, and store with every row what it was made with: model name and revision, the version of the text, and the chunking settings. Those columns cost a few bytes, and they turn “which rows are wrong?” from an investigation into a `WHERE` clause.',
    },
    { type: 'heading', text: 'Moving to a new model without an outage' },
    {
      type: 'p',
      text: 'A corpus cannot be embedded again in an instant, and people keep changing it while you try. So the new vectors get an index of their own, and for a while both are kept up to date. The order of the steps matters: writes go to both sides **before** the backfill starts, so that a change can land behind the backfill or in front of it and is caught in either case.',
    },
    {
      type: 'sequence',
      title: 'Dual index and a switch',
      actors: ['Search', 'Worker', 'Old index', 'New index'],
      messages: [
        { from: 1, to: 2, label: 'every change, old model', note: 'users still search here' },
        { from: 1, to: 3, label: 'every change, new model', note: 'starts first' },
        { from: 1, to: 3, label: 'backfill of all older rows', note: 'in batches, from the source text' },
        { from: 1, to: 3, label: 'reconcile versions and ids', note: 'nothing stale, nothing missing' },
        { from: 0, to: 3, label: 'shadow queries', note: 'compare on labelled questions' },
        { from: 0, to: 3, label: 'switch model and index in one setting', note: 'the old index stays warm for a way back' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The backfill can overwrite the present',
      text: 'A batch reads an article, waits for the embedding service, and writes the result. If the article was edited in between, the late write replaces a newer vector by an older one. Make the write conditional: `... ON CONFLICT (id) DO UPDATE SET ... WHERE chunks_v2.text_version <= excluded.text_version`. And reconcile at the end by comparing versions, not row counts, because the counts will match.',
    },
    {
      type: 'p',
      text: 'Judge the new model on **your** questions, with recall@k or nDCG against labels, not on a public leaderboard and not on the raw scores. Cosine values are distributed differently in every model: 0.45 can be a strong match in one and noise in another. Every similarity threshold, every “no answer” rule and every score that is combined with another one has to be chosen again. Deletions need the same care as edits: a document deleted during the backfill must not reappear in the new index.',
    },
    { type: 'heading', text: 'Shorter vectors' },
    {
      type: 'p',
      text: 'Memory is what a vector index costs, and the size of a vector is dimensions times bytes per number. The first factor can be cut if the model was trained for it. **Matryoshka representation learning** (Kusupati and others, 2022) applies the training loss to several prefixes of the vector at once, so the first 64, 128 or 256 numbers are useful on their own and later ones add detail. OpenAI’s `text-embedding-3` models take a `dimensions` parameter, and many open models state on their card which lengths they support. Cutting the vector of a model that was **not** trained this way throws away an arbitrary part of the meaning.',
    },
    {
      type: 'code',
      title: 'Cut, then normalize again',
      code: `import numpy as np

def shorten(v, dims):
    head = v[..., :dims]
    return head / np.linalg.norm(head, axis=-1, keepdims=True)

v = np.array([0.6, 0.0, 0.8])      # length 1
w = np.array([0.8, 0.6, 0.0])      # length 1

v[:2]                 # [0.6, 0.0]   length 0.6   <- loses score for its length
w[:2]                 # [0.8, 0.6]   length 1.0
shorten(v, 2)         # [1.0, 0.0]   length 1.0   <- only the direction counts`,
    },
    {
      type: 'p',
      text: 'The second step is the one that gets forgotten. A prefix of a unit vector is shorter than 1, by an amount that differs from text to text. Cosine divides that away, but a dot-product index rewards the texts that happened to lose the least. Queries need exactly the same cut and the same normalization as the stored vectors.',
    },
    { type: 'heading', text: 'Fewer bits, and a second look' },
    {
      type: 'table',
      head: ['Stored as', 'Bytes for 1,024 numbers', '20 million vectors', 'What is lost'],
      rows: [
        ['float32', '4,096', '81.9 GB', 'nothing; the reference'],
        ['float16 (`halfvec` in pgvector)', '2,048', '41.0 GB', 'very little for most models'],
        ['int8', '1,024', '20.5 GB', 'rounding to 256 steps per dimension'],
        ['binary', '128', '2.6 GB', 'everything but the sign of each number'],
        ['Links of an HNSW graph, M = 16', 'about 130 to 160', 'about 3 GB', 'comes on top of any of the above'],
      ],
    },
    {
      type: 'p',
      text: '**Quantization** stores each number with less precision. For int8 the range of every dimension is measured on a sample and divided into 256 steps, so the sample must look like the real data: values outside the range are clipped. Binary keeps one bit per number and compares with the Hamming distance, which is a count of differing bits. The lost order is repaired by **rescoring**: fetch more candidates than you need from the small index, then score only those with the full vectors, which can live on disk. In measurements published by Hugging Face and mixedbread.ai for `mxbai-embed-large-v1`, binary vectors kept about 92.5% of the retrieval quality without rescoring and about 96.5% with it; int8 kept about 97%, and about 99% with rescoring. Other models may lose more, so measure yours.',
    },
    {
      type: 'code',
      title: 'Binary first pass, full vectors second (pgvector)',
      code: `CREATE INDEX CONCURRENTLY chunks_bits ON chunks
  USING hnsw ((binary_quantize(embedding)::bit(1024)) bit_hamming_ops);

SET hnsw.ef_search = 100;          -- at least as many as the first pass returns

SELECT id, title
FROM (
  SELECT id, title, embedding
  FROM chunks
  ORDER BY binary_quantize(embedding)::bit(1024) <~> binary_quantize($1::vector(1024))
  LIMIT 100                        -- candidates, chosen by the small index
) AS candidates
ORDER BY embedding <=> $1          -- final order, by the full vectors
LIMIT 10;`,
    },
    {
      type: 'list',
      items: [
        '**Size the index first.** Rows × (bytes per vector + graph links) should fit in memory with room to grow. An HNSW search jumps between distant parts of the graph, and each jump that misses memory waits for the disk.',
        '**Then find the loss.** Compare the compressed search with an exact search over the full vectors, on real queries, as recall@k.',
        '**Then buy it back.** Raise the number of candidates until recall stops growing. Each candidate is a read of a full vector per query, so the largest multiple is not the best one.',
        '**Do not expect rescoring to find what the first pass lost.** It can only reorder candidates. If the right row is not among them, no second pass helps.',
        '**Keep the full vectors.** Without them there is nothing to rescore with, and every new storage form means paying for the embeddings again.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Combine them in the right order',
      text: 'Shortening and quantization multiply: 256 numbers in int8 are 16 times smaller than 1,024 in float32. But both also remove information, and a binary vector of 256 bits has little left. Change one factor at a time and measure after each step. The lab in this building shows a point where the stronger compression cannot be repaired within the budget.',
    },
    { type: 'heading', text: 'Noticing when it goes wrong' },
    {
      type: 'p',
      text: 'Two different things are called **drift**. The encoder can change: a library update, another default model, a lost prefix. And the world can change: new products, new words, another language, questions nobody asked last year. Neither produces an error. The first is a defect and can be tested for exactly; the second is gradual and shows up in the distribution of queries and scores.',
    },
    {
      type: 'list',
      items: [
        '**Canary texts.** Embed ten fixed texts every day with each service that writes or queries, and compare with stored vectors. The cosine should be 1 up to rounding. Anything else is a changed encoder.',
        '**Refuse to mix.** Store the model with the index, send it with each query and each write, and reject a mismatch.',
        '**Quality by age.** Run the labelled questions grouped by the date of the document. An average over all of them hides a problem that only affects new rows.',
        '**Scores over time.** Track the median similarity of the first result and the share of searches below your threshold. A slow decline means that questions are moving away from the content.',
        '**Fresh labels.** Add recent real questions to the evaluation set each month. A set from two years ago measures the search of two years ago.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The visualization, the lab and the challenge use 1,200 synthetic documents with 256 numbers each and two invented models. Compressed vectors are scanned completely instead of through a graph, so all the loss you see comes from the compression. The recall values are computed, not written down. Memory is calculated for 20 million real vectors with 1,024 dimensions. With real models the percentages differ, so measure your own.',
    },
  ],
  check: [
    {
      question: 'A team moves its queries to a new embedding model with the same dimension and leaves the 5 million stored vectors as they are. What happens?',
      options: [
        'The database rejects the queries, because the model differs',
        'Results get slightly worse until the index has been rebuilt',
        'Results get better for queries and stay the same for documents',
        'Searches succeed and return texts that have nothing to do with the query',
      ],
      answer: 3,
      explanation: 'The shape fits, so nothing complains. But the two spaces are unrelated, and a cosine between them is close to random. Rebuilding the index does not help, because it holds the same old vectors. Every document has to be embedded with the new model.',
    },
    {
      question: 'In a migration with two indexes, why do dual writes start before the backfill?',
      options: [
        'Because the backfill is faster when the new index already contains rows',
        'So that a document changed after its batch was processed still reaches the new index',
        'Because the new model must warm up on small amounts of data',
        'So that users can already search the new index during the backfill',
      ],
      answer: 1,
      explanation: 'The backfill passes each document once. An edit that comes later goes only where writes go. If that is just the old index, the new one is stale from its first day.',
    },
    {
      question: 'An index of 50 million vectors uses 768 float32 numbers each. How much memory do the vectors take, and how much as int8?',
      options: [
        'About 154 GB, and about 38 GB',
        'About 38 GB, and about 10 GB',
        'About 154 GB, and about 5 GB',
        'About 307 GB, and about 77 GB',
      ],
      answer: 0,
      explanation: '768 × 4 bytes = 3,072 bytes, times 50 million = 153.6 GB. int8 uses one byte instead of four: 38.4 GB. The binary form would take 96 bytes per vector, 4.8 GB. The graph links are extra in each case.',
    },
    {
      question: 'A binary index returns the top 10 directly, with recall@10 of 0.6. Fetching 100 candidates and rescoring them with the full vectors gives 0.93. What explains the improvement?',
      options: [
        'The full vectors are used to search the whole corpus a second time',
        'A hundred candidates mean that ten times as many results are shown',
        'Most true neighbours were among the 100, only in the wrong order',
        'Rescoring restores the bits that the quantization removed from the index',
      ],
      answer: 2,
      explanation: 'The sign bits are good enough to get near, not to sort finely. Rescoring sorts the 100 candidates exactly. The missing 0.07 are neighbours that were not among the 100, and no second pass can bring those back.',
    },
  ],
};
