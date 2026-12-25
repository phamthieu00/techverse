import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What stands in front of the load balancer' },
    {
      type: 'p',
      text: 'A load balancer lives in one Region. Before a request gets there, two global services have already decided about it. **Route 53** answers the name: which address should this visitor use? **CloudFront** receives the request at an **edge location** near the visitor, answers from its cache if it can, and otherwise asks your **origin**, for example a load balancer or an S3 bucket. This lesson is about those decisions, and about what goes wrong when a cache answers the wrong person or a failover waits for a signal that never comes. How HTTP caching headers work in general is the subject of the HTTP Exchange on Networking Island.',
    },
    {
      type: 'sequence',
      title: 'A first request, and a second one',
      actors: ['Browser', 'Route 53', 'CloudFront edge', 'orders-alb'],
      messages: [
        { from: 0, to: 1, label: 'shop.example?', note: 'alias record to the distribution' },
        { from: 1, to: 0, label: 'address of an edge location' },
        { from: 0, to: 2, label: 'GET /assets/app.9f3c.js' },
        { from: 2, to: 3, label: 'GET /assets/app.9f3c.js', note: 'miss: ask the origin' },
        { from: 3, to: 2, label: '200, max-age=31536000' },
        { from: 2, to: 0, label: '200, x-cache: Miss from cloudfront' },
        { from: 0, to: 2, label: 'the next visitor asks', note: 'same key' },
        { from: 2, to: 0, label: '200, x-cache: Hit from cloudfront', note: 'the origin does not notice' },
      ],
    },
    { type: 'heading', text: 'Behaviors and two kinds of policy' },
    {
      type: 'p',
      text: 'A **distribution** has one or more origins and a list of **behaviors**: path patterns such as `/assets/*` or `/account/*`, checked in order, with a default at the end. Each behavior carries a **cache policy** and, optionally, an **origin request policy**. They answer different questions. The cache policy says what is in the **cache key** and how long a copy is kept. The origin request policy says what else is passed on to the origin. Whatever is in the key is forwarded too; what is only forwarded is **not** in the key.',
    },
    {
      type: 'table',
      head: ['Managed cache policy', 'Minimum / default / maximum TTL', 'In the key, besides the path', 'Use it for'],
      rows: [
        ['CachingOptimized', '1 s / 24 h / 365 days', 'nothing but the compression format', 'Files that are the same for everybody'],
        ['UseOriginCacheControlHeaders', '0 / 0 / 365 days', 'host, origin and method headers, all cookies', 'Apps that send correct Cache-Control headers'],
        ['CachingDisabled', '0 / 0 / 0', 'nothing', 'APIs, carts, accounts'],
      ],
    },
    {
      type: 'p',
      text: 'The key decides **who shares a copy**. Put too much into it, every cookie or a tracking parameter, and each visitor gets a private copy: the hit ratio falls to nothing. Put too little into it and visitors share what they must not. If the answer depends on a query string, a language header or a session, then that value belongs into the key, or the answer does not belong into the cache.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A minimum TTL is stronger than no-store',
      text: 'CloudFront takes the lifetime from the origin\'s `Cache-Control` and forces it between the minimum and maximum TTL of the policy. If the minimum is above 0, a page marked `private, no-store` is cached all the same, for the minimum. Combine that with a session cookie that is forwarded but not in the key, and one customer gets the page of another. Even CachingOptimized has a minimum of one second. For anything personal use CachingDisabled, and test every policy with two sessions in quick succession.',
    },
    { type: 'heading', text: 'New content under old names' },
    {
      type: 'p',
      text: 'You deploy, and visitors keep the old `app.js` until its copy expires, by default for up to 24 hours. An **invalidation** removes copies from the edge: `aws cloudfront create-invalidation --distribution-id E2QWRUHAPOMQZL --paths "/assets/*"`. The first 1,000 paths a month are free, and a path with a wildcard counts as one. But an invalidation does not reach the browsers that already have the file. **Versioned names** solve both. The build writes a hash of the content into the name, the file may be cached for a year, and only the small page that mentions the names must stay fresh.',
    },
    {
      type: 'code',
      title: 'Two kinds of files, two lifetimes',
      code: [
        '$ aws s3 sync dist/assets s3://books-web/assets --cache-control "public, max-age=31536000, immutable"',
        '$ aws s3 cp dist/index.html s3://books-web/index.html --cache-control "public, max-age=0, s-maxage=60"',
        '',
        '$ curl -sI https://shop.example/ | grep -Ei "^(HTTP|cache-control|x-cache|age)"',
        'HTTP/2 200',
        'cache-control: public, max-age=0, s-maxage=60',
        'x-cache: Hit from cloudfront',
        'age: 41',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Upload the assets **before** the page that refers to them, and keep the old ones for a while, because a visitor with yesterday\'s page still asks for yesterday\'s files. `s-maxage` speaks to shared caches such as CloudFront, `max-age` to everybody. With `s-maxage=60` a busy home page costs the origin one request a minute for each cache, and a release is visible after a minute.',
    },
    { type: 'heading', text: 'When the origin fails' },
    {
      type: 'table',
      head: ['The origin answers', 'and the edge has', 'The visitor gets'],
      rows: [
        ['5xx', 'an expired copy', 'the expired copy'],
        ['5xx', 'nothing', 'the error, and it is cached'],
        ['404', 'an expired copy', 'the 404, and it is cached'],
      ],
    },
    {
      type: 'p',
      text: 'Errors are cached for the **error caching minimum TTL**, 10 seconds by default, or longer if the error itself carries a `max-age`. That protects an origin that is already in trouble. Set it to five minutes and a two-second failure lasts five minutes; the same happens to a file that was requested moments before you uploaded it, since its 404 is cached too. `stale-if-error` in `Cache-Control` lets you say how long an expired copy may be used. An **origin group** goes further: CloudFront repeats a failed `GET`, `HEAD` or `OPTIONS` request at a second origin at once, without waiting for DNS.',
    },
    { type: 'heading', text: 'Close the side doors' },
    {
      type: 'p',
      text: 'A cache in front protects nothing if visitors can walk around it. For S3, use **origin access control** (OAC): the bucket stays private, CloudFront signs its requests, and the bucket policy lets in one distribution. For load balancers, **VPC origins** let CloudFront reach an internal load balancer in a private subnet, so there is no public address left to find. With a public load balancer, allow only the managed prefix list of CloudFront in the security group, and check a secret header that CloudFront adds, because other people\'s distributions use the same addresses.',
    },
    {
      type: 'code',
      title: 'Bucket policy for origin access control',
      code: [
        '{',
        '  "Effect": "Allow",',
        '  "Principal": { "Service": "cloudfront.amazonaws.com" },',
        '  "Action": "s3:GetObject",',
        '  "Resource": "arn:aws:s3:::books-web/*",',
        '  "Condition": { "StringEquals": { "AWS:SourceArn": "arn:aws:cloudfront::123456789012:distribution/E2QWRUHAPOMQZL" } }',
        '}',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Files that only some visitors may see, such as a paid e-book, need a **signed URL**: your app signs the address and an expiry time with a private key, and the edge checks the signature with the public key it knows. For many files at once, a video in hundreds of pieces for example, set **signed cookies** instead. Do not confuse them with presigned S3 URLs, which go to the bucket directly and skip the cache.',
    },
    { type: 'heading', text: 'Route 53: more than a phone book' },
    {
      type: 'p',
      text: 'An **alias record** is Route 53\'s own invention. It points a name to an AWS resource, a distribution or a load balancer, and Route 53 answers with the current addresses. Unlike a CNAME it may stand at the top of the zone, at `shop.example` itself, and queries for aliases to AWS resources are free. You cannot choose its TTL; for load balancers it is 60 seconds. A **routing policy** then decides between several records with the same name.',
    },
    {
      type: 'table',
      head: ['Policy', 'Chooses', 'Typical use', 'Watch out for'],
      rows: [
        ['Weighted', 'By share, such as 95 to 5', 'Trying a new stack with a little traffic', 'Shares count DNS answers, not requests'],
        ['Latency', 'The Region with the lowest measured latency', 'Active in several Regions', 'Data must be available in each of them'],
        ['Failover', 'Primary, or secondary if it is unhealthy', 'A standby Region or a static page', 'Without a health check it never switches'],
        ['Geolocation', 'By the country or continent of the visitor', 'Rules about language or law', 'Needs a default record'],
      ],
    },
    { type: 'heading', text: 'A health check that sees the failure' },
    {
      type: 'p',
      text: 'Checkers in several Regions call your endpoint every 30 or every 10 seconds. After a number of failures in a row, 3 by default, a checker counts it as down, and Route 53 considers the endpoint unhealthy when 18 % of the checkers or fewer still reach it. An HTTP check is satisfied by any 2xx or 3xx within two seconds; it can also look for a string in the first 5,120 bytes. For an alias record, **Evaluate target health** takes over the opinion of the load balancer instead. A record with neither of the two is **always healthy**. And if all records are unhealthy, Route 53 treats them all as healthy, because it has to answer something.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Why the failover did not happen',
      text: 'The classic: the database is gone, every order fails, and `/ping` still says 200. Load balancer and Route 53 both ask `/ping`, so both are content. Let the health check of the **Region** call a path that does what customers need, including one read from the database. Keep the health check of the **target group** shallow, or a slow database takes all your instances out of service at once. The two checks answer different questions.',
    },
    {
      type: 'p',
      text: 'How long does a failover take? Detection, plus the lifetime of answers that are already out there. With 3 checks 10 seconds apart and a TTL of 60 seconds that is about **90 seconds**; with the default interval of 30 seconds and a TTL of 300 it is **390**. A single failed check would be faster and would move your shop to another continent because of a lost packet. Some clients also ignore the TTL and keep an address for as long as they run, so never count on the last visitor. And test the standby: a Region that has not taken traffic for a year is a hope, not a plan.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Before you change anything at the edge',
      text: 'Ask four questions. What is in the key, and does the answer depend on anything else? Which TTL wins for this path, the header or the policy? What does a visitor get while the origin is down? Which signal starts the failover, and would it have seen your last incident? Then try it with `curl -sI`, twice, with two sessions, and read `x-cache` and `age`.',
    },
  ],
  check: [
    {
      question: 'The app answers `/account` with `Cache-Control: private, no-store`. The cache policy of the behavior has a minimum TTL of 60. What does CloudFront do?',
      options: ['It keeps the page for 60 seconds.', 'It does not store the page, because the origin forbids it.', 'It stores the page in the browser only.', 'It refuses to deploy such a configuration.'],
      answer: 0,
      explanation: 'The minimum TTL is a floor. When it is above 0, it applies even to `private`, `no-store` and `no-cache`. Use CachingDisabled for personal pages.',
    },
    {
      question: 'An origin request policy forwards the `lang` cookie, and the app answers in that language. The cache policy has no cookies in its key. What happens?',
      options: ['Each language is cached separately.', 'The cookie is removed before it reaches the app.', 'Everybody gets the language of the visitor who caused the miss.', 'Nothing is cached, because the request has a cookie.'],
      answer: 2,
      explanation: 'Forwarding changes the answer, the key decides who shares it. A value that changes the answer must be part of the key.',
    },
    {
      question: 'The database of the primary Region fails. The web servers still answer `/ping`, which both the target group and Route 53 use. What happens?',
      options: ['Route 53 fails over after three checks.', 'The load balancer sends requests to the secondary Region.', 'Evaluate target health notices the errors of the app.', 'Nothing: for Route 53 the primary is healthy.'],
      answer: 3,
      explanation: 'A health check only knows what its path tests. The check that guards the Region should call a path that needs the database. Evaluate target health repeats the view of the target group, which is `/ping` again.',
    },
    {
      question: 'Which setup makes a release visible within a minute and still keeps almost all traffic at the edge?',
      options: ['`no-store` on every file.', 'Hashed asset names cached for a year, and `s-maxage=60` on the page.', 'Fixed asset names with the default TTL, and an invalidation for each visitor.', 'The page cached for a year, and `no-store` on the assets.'],
      answer: 1,
      explanation: 'The page is small and expires quickly; it names files that never change their content. `no-store` everywhere is fresh too, but sends all the traffic to the origin.',
    },
  ],
};
