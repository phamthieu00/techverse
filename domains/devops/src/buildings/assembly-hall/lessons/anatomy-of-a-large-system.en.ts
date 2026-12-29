import type { Lesson } from '@techverse/domain-contracts';
import { PARTS } from '../model/parts';
import { PART_IDS } from '../model/plan';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One click, a dozen parts' },
    {
      type: 'p',
      text: 'A customer of the stationery shop Paper Boat clicks on a product, and the page is there before she has moved the mouse. In that time her request has passed a name service, a copy of the shop in a nearby city, a filter, a load balancer, a gateway, one of several application servers and a cache. When she orders, a database, a queue and a worker join in. This lesson walks along that way, says what each part is for, and then looks behind the scenes, at the parts no request ever sees.',
    },
    {
      type: 'p',
      text: 'The parts are the same whether the machines stand in rooms of your own (**on-premises**) or are rented by the minute (**cloud**). What changes is the name on the product and who gets up at night when it breaks.',
    },
    {
      type: 'sequence',
      title: 'A page, then an order',
      actors: ['Customer', 'Edge', 'Entrance', 'Application', 'Data'],
      messages: [
        { from: 0, to: 1, label: 'GET /products/origami-boat', note: 'DNS has named the nearest edge location; images are answered there' },
        { from: 1, to: 2, label: 'only the page itself', note: 'after the WAF has looked at it' },
        { from: 2, to: 3, label: 'to a healthy server', note: 'load balancer, then gateway: token and limits' },
        { from: 3, to: 4, label: 'product, price, cart?', note: 'the cache has all of it' },
        { from: 3, to: 0, label: 'the page', note: 'about 75 ms after the click' },
        { from: 0, to: 3, label: 'POST /api/orders', note: 'the same way through every part' },
        { from: 3, to: 4, label: 'order, stock, message', note: 'one transaction in the primary database' },
        { from: 3, to: 0, label: '201 Created', note: 'invoice and mail are made later by a worker' },
      ],
    },
    { type: 'heading', text: 'The edge: close to the customer' },
    {
      type: 'p',
      text: 'The edge is rented, also by companies with their own data centres. Its value lies in being in hundreds of places at once, and nobody builds that for one shop.',
    },
    {
      type: 'table',
      head: ['Part', 'What it does', 'Without it'],
      rows: [
        ['**DNS**', 'Turns the name into an address. With health checks it can lead people to a second site.', 'No name, no shop. And a name server that stands in the building that fails cannot send anybody elsewhere.'],
        ['**CDN**', 'Keeps copies of images, scripts and styles near the customers. About 95 of 100 such requests end here.', 'Every image leaves through your own line. Far customers wait for several long round trips before they see anything.'],
        ['**WAF and DDoS protection**', 'Reads each request and drops attacks and most bots. Because it stands outside, it can also absorb a flood that is wider than your line.', 'A flood of bots looks like a flood of customers. You add servers and pay for them to serve bots.'],
      ],
    },
    { type: 'heading', text: 'The entrance: who gets in, and where to' },
    {
      type: 'table',
      head: ['Part', 'What it does', 'Without it'],
      rows: [
        ['**Internet line**', 'The connection to the world. On-premises it is a real cable with a fixed width, best two of them from two providers. In the cloud it is part of the service.', 'Until a better one is there, the shop shares the line of the office, and the first busy evening fills it.'],
        ['**Firewall**', 'Decides which machine may talk to which. The world reaches the web servers, the web servers reach the database, and that is all.', 'One forgotten port, and the database answers strangers.'],
        ['**Load balancer**', 'One address in front of many servers. It ends the TLS connection, spreads the requests and leaves out servers that fail their health check.', 'All requests go to one server. A second one stands next to it and has nothing to do.'],
        ['**API gateway**', 'Checks tokens, counts requests per client, sends each path to its service. When there is too much, it refuses the rest with `429`.', 'Every service checks tokens in its own way, and too much load drags all customers down instead of only the last in line.'],
      ],
    },
    { type: 'heading', text: 'Load balancer, reverse proxy, gateway: what is the difference?' },
    {
      type: 'p',
      text: 'The three words overlap, because they name jobs and not programs. A **reverse proxy** is any server that accepts requests on behalf of others. A load balancer that understands HTTP is one, and so is a gateway. Nginx or Envoy can do all three jobs, depending on the configuration.',
    },
    {
      type: 'table',
      head: ['Job', 'What it looks at', 'The question it answers', 'Typical'],
      rows: [
        ['**Load balancer, layer 4**', 'Addresses and ports. It does not open the TLS connection and cannot see a path.', 'Which machine gets this connection?', 'LVS, HAProxy in TCP mode, Network Load Balancer'],
        ['**Load balancer, layer 7**', 'The HTTP request: host, path, headers, cookies.', 'Which healthy server gets this request?', 'HAProxy, Nginx, Application Load Balancer'],
        ['**Reverse proxy**', 'The HTTP request and the answer.', 'What can I do for the server behind me? TLS, compression, buffering for slow clients, a small cache.', 'Nginx, Envoy, Traefik'],
        ['**API gateway**', 'The request and who sends it: token, plan, quota, version.', 'Who may ask what, and how often?', 'Kong, Apache APISIX, Amazon API Gateway'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Do you need both?',
      text: 'A shop with one application needs a load balancer and no gateway: the application checks its own tokens. A gateway starts to pay off when several services or outside partners need the same rules. It is then a part that every request passes, so there have to be at least two of it, and they need a load balancer in front of them.',
    },
    { type: 'heading', text: 'The application: easy to multiply' },
    {
      type: 'table',
      head: ['Part', 'What it does', 'Without it'],
      rows: [
        ['**Application servers**', 'Run your code. They keep nothing to themselves: sessions are in the cache, files in object storage, orders in the database.', 'As soon as a server keeps something, a customer is tied to it, and you can neither remove nor replace it without a loss.'],
        ['**Background workers**', 'Take slow work from the queue: invoices, mails, thumbnails.', 'The queue fills up, and nobody empties it.'],
        ['**Kubernetes**', 'Compares what should run with what does. It restarts containers, moves them away from dead machines and releases new versions step by step.', 'Somebody does it by hand, also at three in the morning. With three servers that is fine. With thirty it is not.'],
      ],
    },
    { type: 'heading', text: 'The data: hard to multiply' },
    {
      type: 'p',
      text: 'A second application server is a copy. A second database is a question: which of the two is right? That is why most of the parts in a large system exist to keep work away from one machine, the primary database.',
    },
    {
      type: 'table',
      head: ['Part', 'What it does', 'Without it'],
      rows: [
        ['**Cache**', 'Holds popular answers in memory. Nine of ten reads end here.', 'Every page is worked out from the database again, also the one that has not changed for a week.'],
        ['**Connection pooler**', 'Lets hundreds of connections from the application share a few dozen to the database.', 'Each new application server brings its own connections, until the database refuses: `too many clients already`.'],
        ['**Primary database**', 'The truth about orders and money. Every write ends here.', 'It runs on the application server, and a second server would have a second truth.'],
        ['**Standby**', 'An exact copy in another room or zone that takes over when the primary fails.', 'A broken machine means hours without orders, and the last minutes may be lost.'],
        ['**Read replicas**', 'Copies that answer reads, a moment behind the primary.', 'Reports and customers ask the same machine that takes the orders.'],
        ['**Search engine**', 'Finds words in text with an index made for it.', 'Three of a hundred requests are searches, and they take most of the database.'],
        ['**Message queue**', 'Keeps work until somebody has time for it.', 'The customer waits for the mail server, and when that is down, nobody can order.'],
        ['**Object storage**', 'Images, invoices and uploads in one place that all servers see.', 'An upload lies on the disk of the server that received it. The next server cannot find it.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Standby, replica and backup are three different things',
      text: 'A **standby** protects you from a broken machine. A **replica** takes over reads. Both repeat a wrong `DELETE` within milliseconds. Only a **backup** lets you go back to the moment before, and only if you have practised restoring it.',
    },
    { type: 'heading', text: 'Behind the scenes' },
    {
      type: 'p',
      text: 'No customer request passes these parts. They decide how long an outage lasts and whether the shop still exists afterwards. That is why some of them come before the second server.',
    },
    {
      type: 'table',
      head: ['Part', 'What it does', 'Without it'],
      rows: [
        ['**Monitoring and logs**', 'Metrics, logs and traces in one place, and an alert when customers are affected.', 'The first alert is an angry customer on the phone.'],
        ['**Backups**', 'Copies you can go back to, one of them in another place and under another account.', 'One wrong command, and the orders of five years are gone.'],
        ['**Delivery pipeline**', 'Builds, tests and releases each change in the same way, and can take it back.', 'Somebody copies files to twenty servers and hopes to have forgotten none.'],
        ['**Secrets store**', 'Hands out passwords and keys for a short time and changes them regularly.', 'The database password is in the repository, in a chat and on the laptop of somebody who left.'],
        ['**Access for the team**', 'One guarded door for the people who run the system, with a second factor and a record.', 'SSH is open to the world, and nobody knows who changed the setting last night.'],
        ['**Emergency power**', 'Batteries for the first minutes, a generator for the hours after that. In the cloud, the provider has it.', 'When the street goes dark, so does the shop.'],
        ['**Second site**', 'Another city or region that can take over when the first one is lost as a whole.', 'After a fire, you start again from the backup on machines you first have to buy.'],
      ],
    },
    { type: 'heading', text: 'The same parts on both sides' },
    {
      type: 'p',
      text: 'What you would really use for each part. Look for the rows where the left side is a program that you run and the right side is a service that you call: there you pay the provider for work your team would otherwise do.',
    },
    {
      type: 'table',
      head: ['Part', 'On-premises', 'In the cloud (AWS)'],
      rows: PART_IDS.map((id) => [`**${PARTS[id].name.en}**`, PARTS[id].sides.onprem?.product.en ?? 'Nothing to buy', PARTS[id].sides.cloud?.product.en ?? 'Included, nothing to buy']),
    },
    { type: 'heading', text: 'Do not start with all of it' },
    {
      type: 'p',
      text: 'Large systems were small ones that survived. Each part was added when something had become too small, too slow or too risky. This is how Paper Boat grows. “Carries” is what the model of this building calculates for the design, first on-premises, then in the cloud.',
    },
    {
      type: 'table',
      head: ['Stage', 'Busiest hour', 'What is added', 'Carries (requests per second)'],
      rows: [
        ['One server', '300 requests per second, 60,000 visitors a day', 'Application, database and images on one machine, with a firewall and a backup from the first day', '1,200 / 390'],
        ['Everyone gets a machine', '1,500, or 300,000 visitors', 'A database machine, load balancer, second application server, object storage, CDN, monitoring', '4,100 / 4,000'],
        ['Ask less, wait less', '6,000, or 1.2 million visitors', 'Cache, search engine, queue and workers, a standby for the database, WAF, pipeline, secrets', '9,800 / 18,000'],
        ['Nothing may be alone', '20,000, or 4 million visitors', 'Three rooms or zones, a second one of everything, gateway, pooler, replica, Kubernetes', '40,000 / 33,000'],
        ['A whole country shops', '100,000, or 20 million visitors', 'Shards for the cache, the largest sensible database, more replicas, a second site', '187,000 / 190,000'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Every part can fail.** Eight parts in a row that each work 99.9% of the time work together only 99.2% of the time. That is almost six hours a month instead of 44 minutes. More parts make a system more reliable only when each of them exists twice.',
        '**Every part wants to be understood.** A cache brings the question of when an entry is out of date. A queue brings messages that arrive twice. A replica brings reads that are a moment behind.',
        '**Every part costs money when nobody comes.** The design for a whole country costs about $61,000 a month on either side even if only the few visitors of the first stage come.',
        '**A part that solves no problem hides the next one.** Measure first which part is at its limit, then add what helps exactly there.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What belongs in from the first day',
      text: 'A backup that has been restored once, a firewall that is closed by default, a way to release that does not depend on one person, and an alert when the shop does not answer. None of it makes the shop faster, and all of it is hard to add in the middle of an outage.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Origin', definition: 'The place the CDN asks when it has no copy: your load balancer or your object storage.' },
        { term: 'Stateless', definition: 'A server that keeps nothing between two requests. Any other server can take over at any time.' },
        { term: 'Health check', definition: 'A small request every few seconds that asks a server whether it can work. Whoever does not answer gets no customers.' },
        { term: 'Single point of failure', definition: 'A part that exists once and whose loss stops everything.' },
        { term: 'Failover', definition: 'The moment in which the second one takes over. It takes seconds to minutes and has to be practised.' },
      ],
    },
  ],
  check: [
    {
      question: 'You add a second application server, but the load on the first one does not change. What is missing?',
      options: ['A read replica', 'A larger Internet line', 'A load balancer in front of both', 'An API gateway for the tokens'],
      answer: 2,
      explanation: 'The name of the shop still leads to the first server. Only a load balancer with one address in front of both spreads the requests, and it also leaves out a server that no longer answers.',
    },
    {
      question: 'Somebody runs `DELETE FROM orders` without a WHERE. What helps?',
      options: ['A backup from which you can go back to the minute before', 'The standby in the other zone', 'A read replica', 'The cache, which still has the orders'],
      answer: 0,
      explanation: 'Standby and replicas repeat every change within milliseconds, also the wrong one. A cache holds only a part, and only for a while. Going back in time is what backups are for.',
    },
    {
      question: 'Which rule belongs in an API gateway rather than in a layer 4 load balancer?',
      options: ['Leave out a machine that does not accept connections', 'Spread the connections evenly', 'Hand the address to the second machine when the first one falls silent', 'This partner may call /api/orders 100 times a minute'],
      answer: 3,
      explanation: 'A layer 4 load balancer sees only addresses and ports. Path and partner are inside the encrypted request, and counting per client is the job of a gateway.',
    },
    {
      question: 'Why do even companies with their own data centre rent the protection against DDoS attacks?',
      options: ['Because a WAF needs no rules when it is rented', 'Because an attack that fills your line has to be stopped before the line', 'Because the law demands it', 'Because their firewall cannot block addresses'],
      answer: 1,
      explanation: 'When the line is full, no device behind it can help: the packets of real customers no longer arrive. The filter has to stand outside and be wider than the attack.',
    },
    {
      question: 'Orders are slow because the mail server takes three seconds to answer. Which part solves the cause?',
      options: ['More application servers', 'A queue with workers that send the mail later', 'A bigger database', 'A CDN'],
      answer: 1,
      explanation: 'The customer does not need the mail in order to see the order number. The queue keeps the job, a worker does it as soon as it can, and a slow or dead mail server no longer stops the checkout.',
    },
    {
      question: 'A new shop expects 300 requests per second in its busiest hour. What is a sensible start?',
      options: ['The complete design with three zones, so that nothing has to be changed later', 'Kubernetes, because it scales on its own', 'Three database shards', 'One server, plus a tested backup, a closed firewall and an alert'],
      answer: 3,
      explanation: 'One server carries that load. What it cannot do is protect you from mistakes, so backup, firewall and alert come first. Everything else follows when a measurement shows what has become too small.',
    },
  ],
};
