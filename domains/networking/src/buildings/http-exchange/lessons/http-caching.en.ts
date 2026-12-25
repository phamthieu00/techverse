import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The fastest request is the one nobody sends' },
    {
      type: 'p',
      text: 'A response that lies in a cache costs no server time and little or no network time. HTTP has rules for this built in, defined in RFC 9111, and every browser and every CDN follows them. They are controlled by a few response headers. That is powerful and dangerous at once: with one line you decide what thousands of machines you do not control will do for the next hour or the next year. Two questions lead through everything that follows. **How long may a copy be used without asking?** That is freshness. **How does a cache find out whether an old copy is still right?** That is validation.',
    },
    { type: 'heading', text: 'Private and shared caches' },
    {
      type: 'stack',
      title: 'On the way from a page to the origin',
      layers: [
        { label: 'Browser cache', detail: 'private: one person, one device; you cannot empty it from outside' },
        { label: 'CDN or reverse proxy', detail: 'shared: one copy for everybody; you can purge it' },
        { label: 'Origin', detail: 'your application, the only place that knows the truth' },
      ],
    },
    {
      type: 'p',
      text: 'The difference is who receives the stored copy. A **private cache** serves one user, so it may keep personal data. A **shared cache** hands the same copy to everybody who asks for the same URL. It must therefore never store a response that was made for one person. The cache cannot recognise such a response by its content. Your headers have to say it.',
    },
    { type: 'heading', text: 'Cache-Control, directive by directive' },
    {
      type: 'table',
      head: ['Directive', 'Meaning', 'Typical use'],
      rows: [
        ['`max-age=N`', 'Fresh for N seconds after the origin generated it', 'Anything that may be a little old'],
        ['`s-maxage=N`', 'The same for shared caches only, and stronger than `max-age` there', 'Pages: short in the browser, longer in the CDN'],
        ['`private`', 'Only a private cache may store it', 'Account pages, carts'],
        ['`public`', 'Shared caches may store it even where they otherwise would not, for example after a request with `Authorization`', 'Rarely needed; never on personal data'],
        ['`no-cache`', 'May be stored, but must be validated before every use', 'HTML, polled files'],
        ['`no-store`', 'May not be stored at all', 'Bank statements, one-time tokens'],
        ['`must-revalidate`', 'Once stale, never use it without a successful validation, not even when the origin is down', 'Prices, stock levels'],
        ['`immutable`', 'Will not change while it is fresh, so do not even ask on a reload', 'Files with a hash in the name'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: '`no-cache` does not mean “do not cache”',
      text: 'It means “do not use without asking”. The copy is stored, and with a validator the question costs only a few hundred bytes. **`no-store`** is the directive that forbids storing. Writing `no-store` everywhere to be safe gives up every 304, and each visit downloads everything again. Keep it for data that must not remain on a disk.',
    },
    { type: 'heading', text: 'Freshness: a lifetime and an age' },
    {
      type: 'p',
      text: 'A copy is fresh as long as its **age** is smaller than its **lifetime**. A shared cache takes the lifetime from `s-maxage`, then from `max-age`, then from the old `Expires` header. The age counts from the moment the origin generated the response, and not from the moment you received it. A CDN therefore sends an `Age` header: a response with `max-age=600` and `Age: 540` is fresh in your browser for only one more minute.',
    },
    {
      type: 'p',
      text: 'What if the response says nothing? Then a cache **may guess**. The RFC allows such a heuristic lifetime, and suggests as a typical value 10% of the time since `Last-Modified`. A file last changed 100 days ago may then be reused for ten days, although nobody ever decided that. This is why “we have not configured any caching” is not a safe state. Send an explicit `Cache-Control` with every response, even if it is only `no-cache`.',
    },
    { type: 'heading', text: 'Validation: ETag, Last-Modified and 304' },
    {
      type: 'sequence',
      title: 'A stale copy is confirmed without sending the body again',
      actors: ['Browser', 'Origin'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/42' },
        { from: 1, to: 0, label: '200 OK, 18 KB', note: 'ETag: "p42-r1", max-age=60' },
        { from: 0, to: 1, label: 'GET /products/42', note: '100 s later: If-None-Match: "p42-r1"' },
        { from: 1, to: 0, label: '304 Not Modified', note: 'no body; the copy is fresh again' },
      ],
    },
    {
      type: 'p',
      text: 'When a copy is stale it is not thrown away. The cache makes a **conditional request** with the validator it was given. An **`ETag`** is an opaque label for one version of the content; the cache returns it in `If-None-Match`. **`Last-Modified`** is a date, returned in `If-Modified-Since`. If the version is still current, the server answers **304 Not Modified** without a body, and the headers of the 304 renew the freshness. Dates have a resolution of one second and say when a file was written, not whether its content differs. An ETag is more precise, and by the RFC it wins when both are sent. nginx is stricter for files it serves itself: it answers 304 only if both conditions agree.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Strong ETag', definition: '`"5f3c"`: equal labels promise identical bytes. Needed to resume a download with a range request.' },
        { term: 'Weak ETag', definition: '`W/"5f3c"`: equal in meaning, but perhaps not byte for byte. nginx weakens an ETag when it compresses a response on the fly. For a 304 a weak one is enough.' },
        { term: '304 Not Modified', definition: 'Saves the transfer, not the round trip. If the server has to build the whole page to compute the ETag, it does not save that work either.' },
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A validator must be the same on every server',
      text: 'nginx builds the ETag of a file from its modification time and its size. If each server or container writes the file at its own moment, identical files get different ETags, and a client that meets another server than last time downloads everything again. Set the file times from the commit, or derive the ETag from a hash of the content. The challenge of this building is about exactly this fault.',
    },
    { type: 'heading', text: 'Vary: one URL, several answers' },
    {
      type: 'p',
      text: 'The key of a cache entry is the method and the URL. If the response also depends on a request header, you must say so with **`Vary`**. A server that compresses for some clients sends `Vary: Accept-Encoding`, and the cache keeps one variant per value. Without it a CDN may hand Brotli to a client that cannot decode it, or French to somebody who asked for Vietnamese. But each value of the header means another copy. `Vary: User-Agent` splits the cache into thousands of variants that are hardly ever requested twice, and `Vary: Cookie` often into one per visitor. Many CDNs treat `Accept-Encoding` specially and ignore or restrict other values, so read the manual of yours.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The most expensive line: `public` on a personal page',
      text: 'The cookie is not part of the key. If `/account` carries `Cache-Control: public, max-age=300`, the CDN gives the page of the first visitor to everybody for five minutes. `Set-Cookie` in the response does not prevent storing either: the RFC says so explicitly, and a stored `Set-Cookie` can hand out a **session**. Many CDNs refuse such responses by default, but do not build on that. Mark everything that depends on a login `private` or `no-store`, and make that the default of the application so that public pages are the exception somebody has to write down.',
    },
    { type: 'heading', text: 'Stale, but at once' },
    {
      type: 'p',
      text: 'Normally the first visitor after expiry has to wait for the origin. **`stale-while-revalidate=N`** (RFC 5861) removes that wait. For N seconds after expiry the cache may answer with the old copy immediately and fetch a new one in the background. One person sees content that is slightly older than planned, and the next one sees the new version. Its sibling **`stale-if-error=N`** permits the old copy when the origin answers with a 5xx status or cannot be reached; it is meant for CDNs, and browsers do not implement it. Note that browsers do honour `stale-while-revalidate`: a page with `max-age=0, stale-while-revalidate=86400` may be shown a day old to a returning visitor, who sees the new one only on the visit after that.',
    },
    { type: 'heading', text: 'Assets with a hash in their name' },
    {
      type: 'p',
      text: 'How can a script be cached for a year and still be replaced within a minute? By never changing it. The build tool puts a hash of the content into the file name, such as `app.3f9c1a.js`. New content gets a new name and thus a new URL, which no cache has ever seen. The old URL stays correct for ever, so it may carry `max-age=31536000, immutable`. What has to be fresh is only the small HTML page that names the files. Firefox and Safari honour `immutable`; Chrome ignores the word but uses the year.',
    },
    {
      type: 'code',
      title: 'nginx: three kinds of content, three policies',
      code: [
        'location /assets/ {                       # app.3f9c1a.js, style.77ab02.css',
        '    add_header Cache-Control "public, max-age=31536000, immutable";',
        '}',
        '',
        'location / {                              # HTML: browsers ask, the CDN keeps it for a minute',
        '    add_header Cache-Control "public, max-age=0, s-maxage=60";',
        '    gzip on; gzip_vary on;                # sends Vary: Accept-Encoding',
        '}',
        '',
        'location /account {                       # depends on the login',
        '    add_header Cache-Control "private, no-cache";',
        '    proxy_pass http://orders-app;',
        '}',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**A year on a name without a hash is a trap.** If `/app.js` was sent with `max-age=31536000`, you cannot call it back from the browsers. A purge empties the CDN only. The way out is a new URL.',
        '**Keep the files of old releases.** Somebody who loaded the page before the deployment may request `app.3f9c1a.js` an hour later. If it is gone, the page breaks. Upload new assets first, then the HTML, and delete old assets days later.',
        '**Speak to the CDN alone when you need to.** `s-maxage` addresses all shared caches. `CDN-Cache-Control` (RFC 9213) addresses only CDNs, and those that support it use it in place of `Cache-Control`.',
        '**Writing invalidates.** After a successful `POST`, `PUT` or `DELETE` a cache must drop its copy of that URL. It knows nothing of the other pages that show the same data, and other caches do not hear of it.',
      ],
    },
    { type: 'heading', text: 'Look before you guess' },
    {
      type: 'code',
      title: 'Is it cached, for how long, and does validation work?',
      code: [
        '$ curl -s -o /dev/null -D - https://shop.example/products/42 | grep -iE "^(HTTP|cache-control|age|etag|vary)"',
        'HTTP/2 200',
        'cache-control: public, max-age=0, s-maxage=60',
        'age: 37',
        'etag: "p42-r1"',
        'vary: Accept-Encoding',
        '',
        '$ curl -s -o /dev/null -w "%{http_code} %{size_download}\\n" -H \'If-None-Match: "p42-r1"\' https://shop.example/products/42',
        '304 0',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'An `Age` that rises from call to call proves that a shared cache answered. If it is always missing or 0, look for `private`, `no-store` or a `Vary` that is too broad. Repeat the first command several times: the ETag must stay the same. In the browser, the network panel shows “memory cache”, “disk cache” or 304 for each request, but make sure that “Disable cache” is not ticked, because then you are testing something your visitors never see.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The model knows only GET requests with status 200, one CDN location and unlimited storage. Real caches evict copies that are rarely used, and large CDNs have many locations that each fill separately, so the origin sees more requests than in the lab. The CDN here follows the headers and nothing else, while real products add rules of their own. File names, log formats and versions of the shop are invented.',
    },
  ],
  check: [
    {
      question: 'A price list may be stored, but nobody may ever see an outdated one. It is large and changes rarely. Which header fits best?',
      options: ['`Cache-Control: no-store`', '`Cache-Control: no-cache`, together with an ETag', '`Cache-Control: public, max-age=3600`', 'No header at all, so that nothing is cached'],
      answer: 1,
      explanation: '`no-cache` stores the copy and validates it before every use, so an unchanged list costs a small 304. `no-store` would download it every time. Without a header, caches may choose a heuristic lifetime of their own.',
    },
    {
      question: 'You released a broken `/app.js` with `max-age=31536000`. You upload a corrected file and purge the CDN. What do people see who visited yesterday?',
      options: [
        'The corrected file, because a purge also reaches the browsers',
        'The corrected file, because the ETag has changed',
        'An error, because the file in the cache no longer matches',
        'Possibly the broken file for up to a year, because their browsers have a fresh copy and do not ask',
      ],
      answer: 3,
      explanation: 'A fresh copy is used without any request, so neither the purge nor the new ETag is ever noticed. Only a new URL helps, for example a name with a hash in the HTML, which itself must be short-lived.',
    },
    {
      question: 'After a CDN was introduced, a customer sees the name and address of somebody else on `/account`. What is the most likely cause?',
      options: [
        'The page was sent as cacheable for shared caches, and the cookie is not part of the cache key',
        'The browser of the customer has mixed up two tabs',
        'The ETag of both pages is weak',
        'The CDN has decrypted the session cookie wrongly',
      ],
      answer: 0,
      explanation: 'For the CDN both requests have the same key: GET and the URL. Only `private` or `no-store` tells it that the response belongs to one person. Purge the page at once, then correct the header.',
    },
    {
      question: 'A page has `max-age=60, stale-while-revalidate=300`. The copy in the CDN is 100 seconds old when a request arrives. What happens?',
      options: [
        'The visitor waits until the origin has sent a new version',
        'The CDN answers with an error, because the copy has expired',
        'The visitor gets the old copy at once, and the CDN fetches a new one in the background',
        'The CDN serves the old copy without asking the origin until 360 seconds have passed',
      ],
      answer: 2,
      explanation: 'The copy has been stale for 40 seconds, which lies within the 300 allowed. The request itself starts the renewal, so the next visitor gets the new version. After 360 seconds the CDN would have to wait for the origin.',
    },
  ],
};
