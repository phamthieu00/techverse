import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Meaning as direction' },
    {
      type: 'p',
      text: 'An **embedding** is a fixed-length list of numbers that an embedding model produces for a piece of text. The model is trained so that texts with similar meaning end up with vectors that point in similar directions: “reset my SSO login” and “how do I fix single sign-on” land close together, “parental leave policy” lands far away. Search then becomes geometry: embed the query, and find the stored vectors closest to it. The length of the list is the **dimension**, fixed by the model: 384 for `all-MiniLM-L6-v2`, 1,536 for OpenAI’s `text-embedding-3-small`, 3,072 for `text-embedding-3-large`. No single dimension means anything on its own; only positions relative to each other do.',
    },
    {
      type: 'stack',
      title: 'From text to a stored vector',
      layers: [
        { label: 'Text', detail: 'a query, or a chunk of a document', tone: 'muted' },
        { label: 'Tokenizer', detail: 'the embedding model’s own vocabulary; long text is truncated at its limit', tone: 'accent' },
        { label: 'Encoder', detail: 'a transformer produces one vector per token', tone: 'primary' },
        { label: 'Pooling', detail: 'mean of the token vectors, or a special token’s vector: one vector per text', tone: 'primary' },
        { label: 'Normalization', detail: 'divide by the length so ‖v‖ = 1; some models do it, some leave it to you', tone: 'accent' },
        { label: 'Vector index', detail: 'stores the vector with an id and metadata, and answers nearest-neighbour queries', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Cosine similarity', definition: '`cos(a, b) = a·b / (‖a‖ ‖b‖)`, from −1 to 1. It compares directions only; the length of either vector cancels out. Cosine **distance** is `1 − cos`, the form pgvector’s `<=>` operator returns.' },
        { term: 'Dot product (inner product)', definition: '`a·b = Σ aᵢbᵢ`. It grows with both direction and length, so a long vector can outscore a better-aligned short one. Cheapest to compute: no square roots.' },
        { term: 'Euclidean (L2) distance', definition: '`‖a − b‖`, the straight-line distance. Smaller is closer. It also counts differences in length.' },
        { term: 'Normalization', definition: 'Dividing a vector by its length. On unit vectors `a·b = cos(a, b)` and `‖a − b‖² = 2 − 2·cos(a, b)`, so all three metrics produce the same ranking.' },
        { term: 'Exact kNN', definition: 'Score the query against every stored vector and keep the best k. Always correct; cost grows linearly with the corpus.' },
        { term: 'ANN', definition: 'Approximate nearest neighbour search: an index that scores only a promising fraction of the vectors, trading some missed neighbours for much lower latency.' },
      ],
    },
    {
      type: 'code',
      title: 'Three metrics, worked by hand',
      code: `query q = [0.6, 0.8]            (‖q‖ = 1)

doc   vector       ‖d‖    cosine   dot     L2
d1    [3.0, 4.0]   5.0    1.000    5.00    4.000   same direction, long
d2    [0.8, 0.6]   1.0    0.960    0.96    0.283
d3    [0.0, 1.0]   1.0    0.800    0.80    0.632

ranking   cosine: d1 d2 d3    dot: d1 d2 d3    L2: d2 d3 d1   ← disagree

normalize d1 → [0.6, 0.8]:
d1    [0.6, 0.8]   1.0    1.000    1.00    0.000
ranking   cosine: d1 d2 d3    dot: d1 d2 d3    L2: d1 d2 d3   ← agree
check     L2(d2)² = 0.08 = 2 − 2 × 0.96`,
    },
    {
      type: 'table',
      head: ['Metric', 'Compares', 'Typical setting', 'Watch out for'],
      rows: [
        ['Cosine', 'direction only', 'pgvector `vector_cosine_ops`, most text models', 'slightly more work per comparison than dot'],
        ['Dot product', 'direction and length', 'FAISS `IndexFlatIP` on normalized vectors', 'long vectors win if you forget to normalize'],
        ['L2', 'position, including length', 'FAISS `IndexFlatL2`, pgvector `vector_l2_ops`', 'same ranking as cosine only on unit vectors'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Use the metric the model was trained for, and normalize both sides',
      text: 'The model card tells you which similarity the model was trained with; for most text embedding models that is cosine. Some APIs already return unit vectors (OpenAI’s `text-embedding-3` models do); with sentence-transformers you ask for it with `normalize_embeddings=True`. If you store unnormalized vectors and search with dot product or L2, length leaks into the ranking and nothing errors. Normalize the stored vectors and the query vector the same way, and check `‖v‖` on a sample.',
    },
    {
      type: 'p',
      text: '**Semantic versus keyword search.** Embeddings match paraphrases (“sign-on keeps looping” finds an article about SSO redirects) but are weak on exact tokens: error codes, product SKUs, version numbers and names the model never saw. Keyword search such as BM25 is the opposite. Production search often runs both and merges the two rankings, for example with reciprocal rank fusion.',
    },
    { type: 'heading', text: 'Finding neighbours fast' },
    {
      type: 'p',
      text: 'Exact search over 10 million 768-dimensional vectors is 7.7 billion multiply-adds per query. ANN indexes avoid most of that work by organizing the vectors so a query only visits a small, promising part of them. The price is **recall**: some true nearest neighbours are never visited. Every ANN index has a search-time knob that buys recall with latency, and the right setting is the cheapest one that reaches the recall you need, measured on your own data.',
    },
    {
      type: 'table',
      head: ['Index', 'How it searches', 'Knobs', 'Trade-off'],
      rows: [
        ['Flat', 'scores every vector', 'none', 'exact; linear cost; the ground truth for measuring others'],
        ['IVF-Flat', 'k-means splits vectors into `nlist` lists; a query scans the `nprobe` lists with the closest centroids', '`nlist` at build; `nprobe` at query (FAISS default 1, pgvector `ivfflat.probes` default `sqrt(lists)` since 1.0, 1 before)', 'needs training data; neighbours just across a list boundary are missed at low `nprobe`'],
        ['HNSW', 'greedy walk over a layered proximity graph, keeping a candidate list of size `ef_search`', '`M` and `ef_construction` at build; `ef_search` at query (pgvector `hnsw.ef_search` default 40)', 'high recall at low latency; more memory and slower builds'],
      ],
    },
    {
      type: 'code',
      title: 'Measuring recall@k against brute force (FAISS)',
      code: `import faiss, numpy as np

faiss.normalize_L2(xb); faiss.normalize_L2(xq)      # unit vectors: inner product = cosine
d = xb.shape[1]

flat = faiss.IndexFlatIP(d); flat.add(xb)
_, truth = flat.search(xq, 10)                       # exact top-10: the ground truth

ivf = faiss.IndexIVFFlat(faiss.IndexFlatIP(d), d, 64, faiss.METRIC_INNER_PRODUCT)
ivf.train(xb); ivf.add(xb)

for nprobe in (1, 4, 8, 16):
    ivf.nprobe = nprobe
    _, found = ivf.search(xq, 10)
    recall = np.mean([len(set(f) & set(t)) / 10 for f, t in zip(found, truth)])
    print(nprobe, round(recall, 3))`,
    },
    {
      type: 'p',
      text: '**recall@k** is the share of the true k nearest neighbours that the index returned: `|ANN top-k ∩ exact top-k| / k`, averaged over a set of realistic queries. It measures the index alone, not whether the neighbours are useful; that is a separate retrieval evaluation. Report it together with latency or work per query, re-measure when the corpus or the model changes, and keep a slice of queries that use filters, because that is where recall usually collapses.',
    },
    { type: 'heading', text: 'Filters, duplicates and hubs' },
    {
      type: 'callout',
      tone: 'info',
      title: 'Filter before or after the ANN search?',
      text: 'Post-filtering asks the index for the top k and then removes rows that fail the filter, so a selective filter can leave you with far fewer than k results. The pgvector README gives the arithmetic: if a condition matches 10% of rows, with HNSW and the default `hnsw.ef_search` of 40 and no iterative scan, only about 4 rows will match on average. Fixes, from most to least general: let the engine apply the filter during the index scan; switch to exact search over the matching rows when the filter is selective (Qdrant and Weaviate do this automatically below a threshold); use iterative index scans (`hnsw.iterative_scan`, pgvector 0.8+, on by default for HNSW since 1.0); or partition the index by the filter key, such as one partition per tenant.',
    },
    {
      type: 'list',
      items: [
        'Pick the metric from the model card, normalize at ingest and at query time, and use the same model version for both.',
        'Build a ground truth with exact search on a sample of real queries, and tune `nprobe` or `ef_search` until recall@k meets your target at an acceptable latency.',
        'Measure recall separately for filtered queries and for small tenants or categories.',
        'Deduplicate at ingest: hash normalized text for exact copies, and check for an existing vector at very high cosine for near-copies.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Duplicates and hubs crowd out answers',
      text: 'Identical chunks produce identical vectors, so five copies of the same FAQ can fill a top 5 and push out everything else. A subtler effect in high dimensions is **hubness**: a few vectors, often generic or boilerplate text, appear in the nearest-neighbour lists of a large share of all queries. Count how often each id appears in top-k results over your query log; ids that show up for unrelated queries are hubs worth removing or down-weighting.',
    },
    {
      type: 'p',
      text: '**What this building simplifies.** The lab and the challenge use synthetic 16-dimensional vectors grouped into topics, a few thousand rows, and a small IVF-Flat index written for the browser. “Latency” is counted as distance computations per query, which is what dominates a flat or IVF scan, but real latency also depends on memory bandwidth, SIMD, caching and, for HNSW, graph traversal. The recall numbers are real: they come from running the index against brute force.',
    },
  ],
  check: [
    {
      question: 'A model returns vectors with different lengths and its model card says to use cosine similarity. You store them as they are and search with the dot product. What happens?',
      options: [
        'Nothing; dot product and cosine always rank the same',
        'Longer vectors get a ranking advantage that has nothing to do with meaning',
        'The index rejects vectors that are not unit length',
        'Recall improves, because the dot product uses more information',
      ],
      answer: 1,
      explanation: 'The dot product equals ‖a‖‖b‖·cos(a, b). Without normalization the length of the stored vector multiplies every score, so long vectors win. On unit vectors the dot product and cosine are identical.',
    },
    {
      question: 'For two unit vectors with cosine similarity 0.96, what is their L2 distance?',
      options: ['0.04', 'About 0.28', '0.96', 'About 1.96'],
      answer: 1,
      explanation: 'For unit vectors ‖a − b‖² = 2 − 2·cos = 2 − 1.92 = 0.08, so ‖a − b‖ ≈ 0.283. Because this is a monotonic function of cosine, L2 and cosine give the same ranking on normalized vectors.',
    },
    {
      question: 'An IVF index has nlist = 64 and nprobe = 1. Recall@10 against brute force is 0.65. What is the most direct way to raise it?',
      options: [
        'Raise nprobe, so each query scans more of the closest lists',
        'Lower k from 10 to 5',
        'Switch from cosine to dot product',
        'Add more dimensions to the vectors',
      ],
      answer: 0,
      explanation: 'With one list probed, any true neighbour that k-means put in a neighbouring list is invisible. More probes find them at the cost of scanning more vectors; HNSW’s ef_search plays the same role.',
    },
    {
      question: 'How is recall@10 for an ANN index measured?',
      options: [
        'By asking users whether the top 10 results were helpful',
        'By the share of the exact top 10, from brute-force search, that the ANN search also returned',
        'By the cosine similarity of the first result',
        'By the number of results returned divided by 10',
      ],
      answer: 1,
      explanation: 'Recall@k compares the index with exact search on the same queries: |ANN top-k ∩ exact top-k| / k. Usefulness to users is a different evaluation; this one isolates what the approximation loses.',
    },
    {
      question: 'A shared index holds every tenant’s documents. The application searches the top 10 and then keeps only the current tenant’s rows. A tenant with 3% of the rows often gets 0 or 1 results. Why?',
      options: [
        'The vectors of small tenants are not normalized',
        'The filter runs after the top 10 is chosen, and other tenants’ rows fill it',
        'nprobe is too high',
        'The index ran out of memory',
      ],
      answer: 1,
      explanation: 'A post-filter can only remove results. Apply the filter as part of the search, use exact search over the matching rows when the filter is selective, or partition by tenant.',
    },
  ],
};
