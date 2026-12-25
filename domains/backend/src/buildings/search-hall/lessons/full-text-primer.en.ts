import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Why a database is not enough' },
    {
      type: 'p',
      text: '`WHERE title ILIKE \'%jacket%\'` reads every row, finds "jacketed potatoes", misses the customer who typed "jackets men", and has no idea which of 3,000 matches should come first. A **full-text engine** solves these problems in two steps. Before the search, it turns every text into a list of normalized words and keeps a table from word to documents. During the search, it looks up a few words and calculates which documents fit best. Elasticsearch and OpenSearch are the best-known servers for this. Both are built on the library **Lucene**, and what follows holds for both unless noted. PostgreSQL has a smaller version of the same idea (`tsvector` with a GIN index), and for a modest catalog that is often enough.',
    },
    { type: 'heading', text: 'Analysis: from text to terms' },
    {
      type: 'p',
      text: 'An **analyzer** is a pipeline: character filters clean the text, one **tokenizer** cuts it into words, and **token filters** change the words. The results are called **terms**. The search compares terms byte by byte and nothing else. So the analyzer decides what counts as equal.',
    },
    {
      type: 'table',
      head: ['Step', 'Input', 'Output', 'Consequence'],
      rows: [
        ['`standard` tokenizer', 'Áo khoác KB-2201', 'Áo, khoác, KB, 2201', 'Splits at spaces and most punctuation, product codes included'],
        ['`lowercase`', 'Áo', 'áo', 'Upper and lower case are equal'],
        ['`asciifolding`', 'áo, đèn', 'ao, den', 'Diacritics no longer matter'],
        ['`stemmer` (English)', 'jackets, running', 'jacket, run', 'Singular finds plural; sometimes unrelated words meet as well'],
        ['`stop`', 'the, of', '(removed)', 'Rarely worth it today: BM25 gives frequent words almost no weight'],
      ],
    },
    {
      type: 'p',
      text: 'Without further settings a text field uses the `standard` analyzer: this tokenizer plus `lowercase`, no stemming, no folding, no stop words. Do not guess what an analyzer does. Ask it:',
    },
    {
      type: 'code',
      title: 'Two fields for one title, and what they make of it',
      code: `PUT /products_v8
{ "settings": { "analysis": { "analyzer": {
      "folded": { "tokenizer": "standard", "filter": ["lowercase", "asciifolding"] } } } },
  "mappings": { "properties": {
      "title": { "type": "text",
                 "fields": { "folded": { "type": "text", "analyzer": "folded" } } },
      "sku":   { "type": "keyword", "normalizer": "lowercase" } } } }

$ curl -s 'http://search:9200/products_v8/_analyze' -H 'Content-Type: application/json' \\
    -d '{"field": "title.folded", "text": "Đèn bàn KB-2201"}' | jq -c '[.tokens[].token]'
["den","ban","kb","2201"]`,
    },
    { type: 'heading', text: 'Vietnamese: spaces inside words, meaning in the accents' },
    {
      type: 'list',
      items: [
        '**A space does not separate words but syllables.** "Bàn phím" (keyboard) becomes `bàn` and `phím`, and a search with `or` also finds "bàn chải" (toothbrush). Require all or most terms, and add a `match_phrase` clause that rewards syllables standing next to each other. Word segmentation needs a dictionary, which the built-in tokenizers do not have for Vietnamese.',
        '**People type without diacritics.** "ao khoac" must find "áo khoác", hence the folded field.',
        '**But diacritics carry meaning.** "Ví da" is a leather wallet, "vỉ đá" an ice tray, and both fold to `vi da`. So keep the exact field as well and add the two scores (`multi_match` with `"type": "most_fields"`): whoever types the accents is rewarded for them.',
        '**The same letter can be stored in two ways**, as one character or as a base letter with combining marks. `asciifolding` handles the first kind only. Normalize the text to NFC before you index it, or use the ICU plugin (`icu_folding`).',
        '**Stemming is not needed**, since Vietnamese words do not change their form.',
      ],
    },
    { type: 'heading', text: 'The inverted index' },
    {
      type: 'code',
      title: 'Term, documents, positions',
      code: `1: áo khoác nam        2: áo thun nam        3: giá treo áo khoác

term     documents (position)
ao       1 (0)   2 (0)   3 (2)
gia      3 (0)
khoac    1 (1)   3 (3)
nam      1 (2)   2 (2)
thun     2 (1)
treo     3 (1)

"ao khoac", both words   ->  {1, 2, 3} ∩ {1, 3} = {1, 3}
as a phrase              ->  khoac directly after ao: 1 and 3`,
    },
    {
      type: 'p',
      text: 'The terms are sorted, so a lookup takes a few steps even among millions, and only the lists of the terms in the query are read. A leading wildcard (`*khoac`) destroys that advantage, because then every term has to be checked. Lucene writes the index in **segments** that never change. An update marks the old version as deleted and writes a new one, and a background **merge** later combines segments and drops what is marked.',
    },
    { type: 'heading', text: 'BM25: what comes first?' },
    {
      type: 'code',
      title: 'The score of one term in one document (Lucene)',
      code: `idf   = ln(1 + (N - n + 0.5) / (n + 0.5))          N documents, n of them contain the term
tf    = f / (f + k1 × (1 - b + b × length / avg))   f occurrences in this document
score = idf × tf                                    summed over the terms of the query

k1 = 1.2, average length, idf left out:
f = 1 -> 0.45     f = 2 -> 0.63     f = 5 -> 0.81     f = 20 -> 0.94`,
    },
    {
      type: 'list',
      items: [
        '**A rare term says more** (idf). In a clothes shop "áo" decides nothing and "khoác" a lot.',
        '**Repetition helps less and less.** `k1` (default 1.2) controls how fast it saturates. Twenty mentions are worth about twice as much as one, not twenty times.',
        '**Long fields are damped.** `b` (default 0.75) controls how much: 0 ignores the length, 1 applies it fully. With `b` = 0, titles stuffed with keywords win.',
        '**Scores can only be compared within one query.** A fixed limit such as "only hits above 5" means something different for every query and after every change of the data.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Tune with a judgment list, not with a complaint',
      text: 'Write down twenty to fifty real queries with the results you want, and run them after every change of mapping or query. Add `"explain": true` to see where a score comes from. Change `k1` and `b` last: the choice of fields, the number of words that must match and signals such as sales or stock matter much more. Search by meaning with vectors, and its combination with BM25, is a topic of the AI island.',
    },
    { type: 'heading', text: 'Text or keyword, index or query' },
    {
      type: 'table',
      head: ['', '`text`', '`keyword`'],
      rows: [
        ['Stored as', 'Many terms, from the analyzer', 'One term, the whole value (a normalizer may lowercase it)'],
        ['For', 'Titles, descriptions', 'SKUs, status, tags, e-mail addresses'],
        ['Query', '`match`, `match_phrase`', '`term`, `terms`, `prefix`; sorting and aggregations'],
        ['Classic mistake', 'A `term` query for "Áo Khoác": it is not analyzed, and the index only has `áo` and `khoác`. Zero hits', 'A `match` for one word of a longer value. Zero hits'],
      ],
    },
    {
      type: 'p',
      text: 'If you index a string without a mapping, you get both: a `text` field and a sub-field `.keyword`, which leaves out values longer than 256 characters. The query is analyzed too, normally with the analyzer of the field. A different `search_analyzer` is right in a few cases, for example when autocomplete indexes the beginnings of words but should not cut up the query, or for synonyms. If the two produce different terms by accident, the result is an empty list and no error. And an analyzer cannot be changed for documents that are already indexed, which is why there is a reindex.',
    },
    { type: 'heading', text: 'Shards, replicas and the second before a hit' },
    {
      type: 'p',
      text: 'An index consists of primary **shards**, each a complete Lucene index, and **replicas** of them on other nodes. A document lives in the shard chosen by a hash of its id, so the number of primaries is fixed when the index is created (default 1). A search asks one copy of **every** shard and merges the answers. So replicas add read capacity and safety, while many small shards mostly add work. Elastic’s guide aims at 10 to 50 GB per shard. Each shard also uses its own word statistics for the score. With few documents in several shards this makes rankings look odd, and one shard is the simple cure.',
    },
    {
      type: 'p',
      text: 'A write goes into a buffer and into the **translog**, so it survives a crash. It becomes searchable with the next **refresh**, by default once per second as long as the index is being searched. Reading by id sees it at once. When a user has to see their own change in a list, write with `refresh=wait_for`, which delays the answer until the refresh. `refresh=true` on every write creates many tiny segments and slows down everything.',
    },
    { type: 'heading', text: 'Deep paging' },
    {
      type: 'p',
      text: '`from: 10000, size: 10` makes **every** shard collect its best 10,010 hits, and the coordinating node sorts all of them to return ten. That is why a request beyond `index.max_result_window` (10,000) is refused. Raising the limit moves the problem into the memory of the cluster. For "load more" and exports use `search_after` with the sort values of the last hit, plus a **point in time** (PIT), so that the data does not move between two pages. It is the cursor pagination of the API Exchange. For people, a last page 400 is useless anyway: offer filters.',
    },
    { type: 'heading', text: 'The index is a copy' },
    {
      type: 'p',
      text: 'The database stays the truth, and the index has to be something you can throw away. Writing to both from the application loses changes whenever the process dies in between. Take the changes from an **outbox** or from change data capture, send whole documents instead of differences, and send a version from the database with each (`version_type: external`). Then a late, older message is refused instead of overwriting the newer state. For deletions this protection is short: the version of a deleted document is forgotten after `index.gc_deletes`, 60 seconds by default.',
    },
    {
      type: 'sequence',
      title: 'A new mapping without downtime',
      actors: ['you', 'products_v7', 'products_v8', 'alias products'],
      messages: [
        { from: 0, to: 2, label: 'create', note: 'new mapping, refresh_interval -1' },
        { from: 1, to: 2, label: '_reindex', note: 'or fill it from the database: one moment in time' },
        { from: 0, to: 2, label: 'replay the changes', note: 'since the start of the copy, with deletions and versions' },
        { from: 0, to: 2, label: 'check', note: 'refresh, compare with the database, run the judgment list' },
        { from: 0, to: 3, label: 'swap', note: 'remove v7, add v8 in one _aliases request' },
        { from: 0, to: 1, label: 'delete later', note: 'until then it is your way back, if it still gets the changes' },
      ],
    },
  ],
  check: [
    {
      question: 'The title field uses `lowercase` and `asciifolding`. The query `{"term": {"title": "Áo Khoác"}}` finds nothing. Why?',
      options: ['The index has not been refreshed', 'A `term` query is not analyzed, and the index has no term "Áo Khoác"', 'BM25 gives the document a score of 0', '`asciifolding` does not know Vietnamese letters'],
      answer: 1,
      explanation: 'The index contains `ao` and `khoac`. `term` looks for the exact bytes "Áo Khoác". `match` would send the query through the analyzer of the field.',
    },
    {
      question: 'Customers search with and without accents, and "ví da" should not show "vỉ đá" first. Which mapping fits?',
      options: ['Only a folded field', 'Only an exact field', 'A `keyword` field with a normalizer', 'An exact and a folded field whose scores are added'],
      answer: 3,
      explanation: 'The folded field finds products for input without accents. The exact field gives extra points when the accents match. A keyword field would only find the complete title.',
    },
    {
      question: 'What does `b` do in BM25?',
      options: ['It controls how much a long field lowers the score', 'It sets how many words must match', 'It is the weight of rare terms', 'It limits the number of hits per shard'],
      answer: 0,
      explanation: '0 ignores the length, 1 applies it fully, 0.75 is the default. The weight of rare terms is the idf, and `k1` decides how quickly repetition stops helping.',
    },
    {
      question: 'During a 40-minute reindex products are changed and deleted. What makes the new index correct before the alias moves?',
      options: ['A refresh of the new index', 'Equal document counts in both indices', 'Replaying all changes since the start of the copy, deletions included, with versions', 'Raising the number of replicas'],
      answer: 2,
      explanation: 'The copy shows the moment of its start. Everything after it has to be applied on top. Counts can be equal although one product is missing and a deleted one has come back.',
    },
  ],
};
