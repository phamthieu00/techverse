import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two ways to have a computer' },
    {
      type: 'p',
      text: 'You can buy a server, or you can rent one by the second. The program on it does not notice. Everything around it does: who repairs it, when you pay, how long you wait for a second one, and what fails together with it. This lesson compares the two without a winner, because the answer depends on numbers that only you know. At the end you will know which numbers those are.',
    },
    { type: 'heading', text: 'Who does which work' },
    {
      type: 'p',
      text: 'Renting does not make the work go away. It moves a part of it to the provider, and how much depends on what you rent. “You” in this table means that somebody in your team has to know how it is done, also at night.',
    },
    {
      type: 'table',
      head: ['Work', 'Own rooms', 'Rented servers (EC2)', 'Managed service (RDS, S3)'],
      rows: [
        ['Building, power, cooling, guards', 'You, or the data centre that rents you the racks', 'Provider', 'Provider'],
        ['Servers, disks, switches, spare parts', 'You', 'Provider', 'Provider'],
        ['Operating system and its patches', 'You', 'You', 'Provider'],
        ['Installing the database, failover, backup runs', 'You', 'You', 'Provider, once you have switched it on'],
        ['Network rules and access rights', 'You', 'You', 'You'],
        ['Schema, queries, sizes, cost', 'You', 'You', 'You'],
        ['Your code and the data of your customers', 'You', 'You', 'You'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'The last three rows never move',
      text: 'Providers call this **shared responsibility**. They answer for the building and the machines. A bucket that is open to the world, a key in a public repository or a database without a backup is your mistake on either side.',
    },
    { type: 'heading', text: 'Buying for the peak, paying for use' },
    {
      type: 'p',
      text: 'A machine of your own is bought for the busiest hour of the year, and it is there in all the other hours, too. In the cloud, the autoscaler adds servers in the evening and removes them at night. In return, each hour of a rented server costs more. For the same 16 cores, the model of this building calculates about $10 per core and month for a server in your rack (purchase over four years, support, electricity) and about $30 for a rented one.',
    },
    {
      type: 'p',
      text: 'That gives a useful rule: looking at the bare machine, **owning is cheaper when it is busy for more than about a third of the time**. A shop whose average hour has 40% of the load of the busiest one is close to that line. A payroll system that works two days a month is far below it, a video encoder that never rests is far above it.',
    },
    {
      type: 'p',
      text: 'The bare machine is only one line of the bill. Rooms, switches, people and everything that has to exist twice come on top, and most of that costs the same whether customers come or not. Take the design for 6,000 requests per second and let only 300 arrive. The monthly cost falls from $20,900 to $16,200 on-premises and from $14,100 to $7,800 in the cloud. Neither side goes down to zero. The cloud only goes down further.',
    },
    { type: 'heading', text: 'Weeks or minutes' },
    {
      type: 'table',
      head: ['You need', 'On-premises', 'In the cloud'],
      rows: [
        ['One more application server', 'About 6 weeks: offer, order, delivery, installation', 'About 2 minutes, without you'],
        ['A bigger database', 'About 6 weeks, then a planned move', 'Some minutes of interruption during a failover'],
        ['A faster line', 'About 2 months, longer if somebody has to dig', 'Nothing to order'],
        ['Emergency power', 'About 3 months', 'Included'],
        ['A second site', '4 months and more', 'The same day, if the infrastructure is code'],
        ['To get rid of something', 'Sell it, or wait until it is written off', 'Delete it, and the bill ends'],
      ],
    },
    {
      type: 'p',
      text: 'On-premises you therefore need a forecast: whoever orders when the graph turns red is six weeks late. In the cloud you need limits instead: quotas of the account that you raise before the big day, and a budget alarm, because a mistake in a loop can also start a hundred servers in minutes.',
    },
    { type: 'heading', text: 'The same shop on both sides' },
    {
      type: 'p',
      text: 'Paper Boat at three sizes. Both designs are made for the same busiest hour: 6,000, 20,000 and 100,000 requests per second. Purchases are spread over 48 months, the average hour has 40% of the peak, an engineer costs $3,000 a month, and cloud prices are list prices.',
    },
    {
      type: 'table',
      head: ['Visitors a day', '1.2 million', '4 million', '20 million'],
      rows: [
        ['**On-premises**, before it starts', '$191,000', '$360,000', '$1,040,000'],
        ['On-premises, per month with everything', '$20,900', '$41,800', '$91,600'],
        ['of which people', '$6,500', '$7,900', '$11,500'],
        ['Days until it is ready', '90', '90', '120'],
        ['**Cloud**, before it starts', '$0', '$0', '$0'],
        ['Cloud, per month with everything', '$14,100', '$29,600', '$139,900'],
        ['of which people', '$2,900', '$3,900', '$9,200'],
        ['Carries, on-premises / cloud (requests per second)', '9,800 / 18,000', '40,000 / 33,000', '187,000 / 190,000'],
      ],
    },
    {
      type: 'list',
      items: [
        '**The smallest of the three is cheaper in the cloud.** On-premises it needs two racks, switches, a firewall pair and somebody who knows all of it, for machines that are mostly idle.',
        '**The largest is cheaper on-premises.** The fixed part is spread over many customers, and the higher price per core and per gigabyte in the cloud now counts on every one of them. The price for this is a purchase of a million dollars and four months of waiting.',
        '**In between, the assumptions decide.** Change one of them and the result can turn around: a contract over one or three years makes cloud machines considerably cheaper, dearer engineers hit the side that needs more of them, a steadier load speaks for owning, a spiky one for renting.',
        '**A part of the bill is the same.** CDN and WAF cost about $12,000 a month in the middle column on both sides, because both sides rent them.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'How far you can trust such a table',
      text: 'It is right in size, not to the dollar. If the two sides are less than a third apart, treat them as equal and decide by something else: how fast you have to change, whom you can hire, where the data may be. You can rebuild both designs yourself and change one thing at a time.',
    },
    { type: 'heading', text: 'What surprises people in the cloud' },
    {
      type: 'list',
      items: [
        '**Data that leaves.** Data comes in for free and is paid for by the gigabyte on the way out. In the middle design without a CDN that would be about $25,000 a month. With the CDN it is $10,400.',
        '**Services paid per request.** A managed API gateway costs almost nothing at the start. At 4 million visitors a day it is about $5,700 a month. Three instances with a gateway of your own cost $360, plus the time of whoever looks after them.',
        '**Traffic between zones.** Three zones talk to each other all the time, and each gigabyte is billed in both directions: about $3,400 a month in the middle design.',
        '**The NAT gateway.** It costs by the hour and for each gigabyte that passes, also on the way to storage in the same region. A gateway endpoint for S3 is free and takes that part away.',
        '**Logs by volume.** One debug setting that is left on can cost more than the servers it watches.',
        '**What nobody deletes.** Disks without a server, old snapshots, the test environment of a project that ended in spring.',
      ],
    },
    { type: 'heading', text: 'What surprises people on-premises' },
    {
      type: 'list',
      items: [
        '**The things around the servers.** Switches and cables for three racks: $36,000. Batteries and a generator: $55,000. Both are needed before the first customer.',
        '**Support and spare parts.** About a tenth of the purchase every year, $3,000 a month in the middle design. Without it, you wait for a power supply while the shop is down.',
        '**The line.** Two lines of 10 Gbps from two providers cost about $7,200 a month, however little goes through them.',
        '**People.** The model needs 2.6 engineers in the middle column, but nobody can be on call every week. A fair rota takes about five people, whatever the sum says.',
        '**The second purchase.** After four or five years, support ends and everything is bought again. Whoever has not saved for it runs old machines.',
        '**The one who knows it all.** When one person has built the storage and leaves, the knowledge leaves, too.',
      ],
    },
    { type: 'heading', text: 'What fails together' },
    {
      type: 'p',
      text: 'A **failure domain** is everything that one event takes away. Two copies help only when they are in different ones. The names differ on the two sides, the question does not.',
    },
    {
      type: 'table',
      head: ['Lost at once', 'On-premises', 'In the cloud', 'What helps'],
      rows: [
        ['One machine', 'Power supply, disk, memory', 'The host under your instance', 'A second one that is already running'],
        ['One place', 'A room: fire alarm, cooling, a tripped fuse', 'An availability zone: separate buildings with their own power', 'Copies in three rooms or zones'],
        ['Everything here', 'The building or the city: flood, an excavator, a power cut', 'The region: rare, and often a faulty change by the provider', 'A second site or region'],
        ['Everything you control', 'A stolen administrator password', 'A stolen or blocked account', 'A backup that this account cannot delete'],
      ],
    },
    {
      type: 'p',
      text: 'Why three places and not two? Because the parts that decide who is in charge, such as etcd for Kubernetes and for Patroni, need a **majority** (quorum). Without it, two halves that can no longer see each other could both appoint a primary, and there would be two truths about the same orders.',
    },
    {
      type: 'table',
      head: ['Members', 'The larger place is lost', 'Majority?', 'Result'],
      rows: [
        ['3 in two rooms (2 + 1)', '1 of 3 is left', 'No', 'The healthy room does not dare to take over'],
        ['5 in two rooms (3 + 2)', '2 of 5 are left', 'No', 'More members do not help'],
        ['3 in three rooms (1 + 1 + 1)', '2 of 3 are left', 'Yes', 'The others go on'],
      ],
    },
    {
      type: 'p',
      text: 'The third place may be small. One little machine that only votes is enough, for example in another building. In the cloud, most regions have three zones or more, and a managed service with a standby makes this decision for you. With an own cluster, spread its members over three zones yourself.',
    },
    { type: 'heading', text: 'Where the data is, and how you get out again' },
    {
      type: 'list',
      items: [
        '**Location.** You choose the region, and the data stays there unless you copy it. For customers in Viet Nam, a region in Singapore is abroad. Many countries have rules for personal data that crosses the border, and banks, hospitals and authorities often have stricter ones. Clarify this with a lawyer before the first import, not after it.',
        '**Lock-in.** PostgreSQL, Redis, Kafka and Kubernetes exist everywhere, so you can move them. A database that only one provider has, functions tied to its events, and thousands of its access rules have to be written anew. That can still be worth it, if you decide it on purpose.',
        '**The weight of data.** Moving servers takes a day. Moving 200 TB takes weeks, and you pay for each gigabyte on the way out.',
        '**Own rooms tie you, too:** to a contract for the racks, to licences, and to machines that are paid but not yet written off.',
      ],
    },
    { type: 'heading', text: 'Both at once' },
    {
      type: 'p',
      text: 'Most large companies end up with a mixture. That works well where the border is one that little has to cross, and badly where each page has to cross it several times.',
    },
    {
      type: 'table',
      head: ['Mixture', 'Works because', 'Look out for'],
      rows: [
        ['DNS, CDN and WAF rented, the rest in own rooms', 'The edge has to be outside anyway', 'Only the addresses of the WAF may reach your line'],
        ['Backups and the second site in the cloud', 'You pay for storage now and for servers only in an emergency', 'Practise the restore, and plan the price of the data that comes back'],
        ['New projects and test systems in the cloud', 'They change every week and are often switched off', 'Somebody has to switch them off'],
        ['The database in your rack, application servers in the cloud', 'Rarely works', 'Each query travels 10 ms or more, and one page asks many of them'],
      ],
    },
    { type: 'heading', text: 'How to decide' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**How steady is the load?** Look at a real week: the average hour divided by the busiest one.',
        '**How well do you know next year?** If you do not, rent. A wrong guess in the cloud costs one month, in a rack four years.',
        '**Who will run it?** Count the people you have, not those you would like to hire.',
        '**What may the data do?** Law and contracts can answer the question before the price does.',
        '**How much goes out?** Terabytes of video or downloads change the sum more than servers do.',
        '**Then calculate both sides** with your own numbers, including people and the way out. And calculate again every two years.',
      ],
    },
  ],
  check: [
    {
      question: 'A managed database in the cloud has been running for a year. Somebody has opened its port to the whole Internet. Whose job was it to prevent that?',
      options: ['The provider, because it is a managed service', 'Yours, because network rules and access rights stay with you', 'Nobody, managed databases cannot be reached from outside', 'The maker of the database'],
      answer: 1,
      explanation: 'The provider looks after machines, patches and failover. Who may reach the database is your configuration, on every kind of service.',
    },
    {
      question: 'A system calculates at full load day and night, for years, and hardly sends any data out. What speaks for machines of your own?',
      options: ['They are delivered faster', 'They need no support contract', 'They fail less often than those in the cloud', 'They are busy far more than a third of the time, and the lower price per core counts in every hour'],
      answer: 3,
      explanation: 'The advantage of renting is that you can stop paying. Whoever never stops gets nothing for the higher price per hour. Rooms and people still have to be added to the sum.',
    },
    {
      question: 'Three etcd members stand in two rooms, two of them in room A. Room A loses its power. What happens?',
      options: ['The member in room B is only one of three, so nobody may appoint a new primary', 'The member in room B takes over at once', 'Nothing, because etcd is not needed for this', 'Both rooms go on with a primary of their own'],
      answer: 0,
      explanation: 'One of three is no majority. The remaining member cannot know whether the other room is dead or only cut off, so it does nothing. A third place with one member solves this.',
    },
    {
      question: 'The cloud bill has doubled, although there are not more customers. The servers cost the same as before. Where do you look first?',
      options: ['At the price of the domain name', 'At the number of engineers', 'At what is paid by amount: data that leaves, traffic between zones, logs', 'At the control plane of Kubernetes'],
      answer: 2,
      explanation: 'Servers have a price per hour that you can see. The surprises are in the lines that follow the volume: a missing cache header, a chatty service in another zone, or a debug log that was left on.',
    },
    {
      question: 'In four weeks, a television show will present your shop, and you expect ten times the usual load for two evenings. What fits?',
      options: ['Order ten times the servers for your rack', 'Rent the additional capacity, raise the quotas beforehand and test the load', 'Switch off the CDN, so that you can count all visitors', 'Order a second line from another provider'],
      answer: 1,
      explanation: 'New machines would arrive after the show and then stand idle for four years. Two evenings are what renting was made for, provided the limits of the account allow it and you have tried it once.',
    },
    {
      question: 'Which plan for a mixture will probably make the shop slow?',
      options: ['Backups are copied from the own rooms to the cloud every night', 'The CDN is rented, the origin stands in the own rooms', 'Application servers in the cloud ask a database in the own rooms, many times per page', 'Test environments run in the cloud'],
      answer: 2,
      explanation: 'Twenty queries one after another over a distance of 10 ms add 200 ms to each page. Whatever talks to each other all the time belongs in the same place.',
    },
  ],
};
