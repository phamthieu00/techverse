import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What an API does with a request' },
    {
      type: 'p',
      text: 'A REST API models its data as **resources** — a product, an order — each with its own URL. The HTTP method says what to do with the resource, and the handler behind it follows the same routine every time: match the route, validate the input, load or change data, serialise the result, pick a status code. Two properties decide what a client or a cache may do with a method: **safe** (it only reads) and **idempotent** (repeating it leaves the same state). In most products reads far outnumber writes, and the slowest part of a read is almost always the database.',
    },
    {
      type: 'table',
      head: ['Method', 'Safe', 'Idempotent', 'Used to'],
      rows: [
        ['`GET`', 'Yes', 'Yes', 'Read a resource; the response can be cached'],
        ['`POST`', 'No', 'No', 'Create a resource or trigger an action'],
        ['`PUT`', 'No', 'Yes', 'Replace a resource with the body that was sent'],
        ['`DELETE`', 'No', 'Yes', 'Remove a resource'],
      ],
    },
    { type: 'heading', text: 'Cache-aside: the application owns the cache' },
    {
      type: 'p',
      text: 'A cache such as Redis is a very fast key-value store held in memory; it knows nothing about your database. In the **cache-aside** pattern the application does the bookkeeping itself: it asks the cache first, and only on a **miss** does it query the database and write the result back with an expiry time. Nothing is cached until somebody asks for it, which is why the pattern is also called lazy loading.',
    },
    {
      type: 'sequence',
      title: 'A read against a cold cache',
      actors: ['Client', 'API', 'Redis', 'PostgreSQL'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/42' },
        { from: 1, to: 2, label: 'GET product:42' },
        { from: 2, to: 1, label: '(nil)', note: 'miss' },
        { from: 1, to: 3, label: 'SELECT … WHERE id = 42' },
        { from: 3, to: 1, label: '1 row', note: 'the slow part' },
        { from: 1, to: 2, label: 'SETEX product:42 60 {…}' },
        { from: 1, to: 0, label: '200 OK' },
      ],
    },
    {
      type: 'code',
      title: 'Cache-aside in a handler',
      code: `async function getProduct(id: number) {
  const key = 'product:' + id;

  const cached = await redis.get(key);            // 1. ask the cache
  if (cached !== null) return JSON.parse(cached); //    hit: done

  const product = await db.findProduct(id);       // 2. miss: ask the database
  if (product === null) throw new NotFound();

  await redis.setex(key, 60, JSON.stringify(product)); // 3. fill, with a TTL
  return product;
}

async function updateProduct(id: number, changes: ProductChanges) {
  await db.updateProduct(id, changes);            // 1. write the source of truth
  await redis.del('product:' + id);               // 2. then invalidate
}`,
    },
    {
      type: 'terms',
      items: [
        {
          term: 'TTL (time to live)',
          definition: 'How long an entry lives before Redis removes it. It bounds staleness: with a TTL of 60 seconds, a cached copy lags the database by about 60 seconds at most.',
        },
        {
          term: 'Invalidation',
          definition: 'Removing or replacing an entry because the data behind it changed. With cache-aside the write path deletes the key and the next read rebuilds it.',
        },
        {
          term: 'Hit ratio',
          definition: 'Hits divided by all lookups. A cache that is rarely hit adds a network round trip to every request and saves almost nothing.',
        },
        {
          term: 'Cache stampede',
          definition: 'Many requests miss the same key at the same moment — typically when a popular entry expires — and all of them run the same expensive query at once.',
        },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Write the database first, then delete the key',
      text: 'Update the source of truth, and only after it commits delete the cached entry. Deleting is safer than overwriting: when two writers race, an overwrite can leave the older value in the cache, while a delete can only cause one extra miss. Keep a TTL even so — it is the safety net for every invalidation that gets lost.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Taming a stampede',
      text: 'Let only one request per key rebuild the entry while the others wait or receive the previous value (a per-key lock, often called **single flight**). Add random jitter to TTLs so that entries written together do not expire together. Refresh the hottest keys shortly before they expire.',
    },
  ],
  check: [
    {
      question: 'A `GET /products/42` arrives and Redis has no entry for `product:42`. What does a cache-aside handler do?',
      options: [
        'Returns 404, because the product is not in the cache',
        'Queries the database, stores the result in Redis with a TTL and returns it',
        'Waits until some other request fills the cache',
        'Asks Redis to load the row from the database',
      ],
      answer: 1,
      explanation: 'A miss is not an error. The application reads the source of truth, writes the copy back with an expiry and answers; Redis itself never talks to the database.',
    },
    {
      question: 'The price of a product has just been updated in PostgreSQL. What is the safest thing for the write path to do with the cached entry?',
      options: [
        'Leave it alone; the TTL will fix it eventually',
        'Extend its TTL so that readers are not slowed down',
        'Delete the key after the commit and let the next read rebuild it',
        'Delete the key before the transaction starts',
      ],
      answer: 2,
      explanation: 'Deleting after the commit closes the stale window without risking an out-of-order overwrite. Deleting before the commit lets a concurrent reader put the old row straight back, and relying on the TTL alone serves the old price until it expires.',
    },
    {
      question: 'A very popular key expires and 500 concurrent requests all miss at once, each running the same slow query. What is this, and what helps?',
      options: [
        'A cache stampede; let one request per key rebuild the entry and add jitter to TTLs',
        'Cache invalidation; remove the TTL so that the key never expires',
        'A deadlock; restart Redis',
        'A low hit ratio; remove the cache',
      ],
      answer: 0,
      explanation: 'When a hot entry disappears, every waiting request falls through to the database together. A per-key lock lets one of them do the work, and jittered TTLs stop many entries from expiring in the same instant.',
    },
  ],
};
