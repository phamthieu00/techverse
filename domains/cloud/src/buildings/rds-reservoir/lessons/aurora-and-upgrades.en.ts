import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two ways to stand on the same engine' },
    {
      type: 'p',
      text: 'The RDS primer described a PostgreSQL or MySQL server that AWS operates: an instance with its own EBS volume, a standby with a second one, replicas with more. **Aurora** speaks the same SQL and keeps the same drivers, but it has replaced the bottom half. This lesson explains what that changes, and then covers the day every managed database has to face sooner or later, on Aurora or not: the major version upgrade.',
    },
    { type: 'heading', text: 'Aurora: one volume under all instances' },
    {
      type: 'stack',
      title: 'What an Aurora cluster is made of',
      layers: [
        { label: 'Cluster endpoint · reader endpoint', detail: 'DNS names: one for the writer, one spread over the readers', tone: 'primary' },
        { label: 'One writer, up to 15 readers', detail: 'compute and cache only; any reader can become the writer', tone: 'accent' },
        { label: 'Cluster volume', detail: 'grows by itself, shared by all instances', tone: 'good' },
        { label: 'Six copies in three Availability Zones', detail: 'write needs 4, read needs 3', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'The writer does not send data pages to its storage but log records, and it sends them to all six copies. A commit is complete when **four of six** have confirmed. That is a *quorum*: any later read of three copies must meet at least one that has seen the write. Losing a whole zone costs two copies and leaves four, so writes continue. Losing a zone and one more copy leaves three: no new writes for the moment, but the latest data is known and the missing copies can be rebuilt. The numbers come from the design article by the Aurora team.',
    },
    {
      type: 'table',
      head: ['', 'RDS Multi-AZ instance', 'Aurora cluster'],
      rows: [
        ['Data', 'Two EBS volumes, one per instance', 'One volume with six copies, whatever the number of instances'],
        ['Standby', 'Cannot be read', 'Every reader is also a failover target'],
        ['A new read replica', 'Copies the data first', 'Attaches to the existing volume, no copy'],
        ['Typical lag of a reader', 'Depends on the load, can grow without limit', 'Usually well below 100 ms'],
        ['Failover', 'Typically 60 to 120 seconds', 'Usually under 60 seconds with a reader; up to about 10 minutes without one'],
        ['Storage', 'You provision size and IOPS', 'Grows and shrinks with the data; pay per I/O, or choose I/O-Optimized'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Promotion tiers.** Every reader has a tier from 0 to 15. At a failover the lowest number wins, and size only decides within one tier. Give 0 and 1 to readers as large as the writer and 15 to a small reporting instance, or it may be promoted and drown.',
        '**The reader endpoint balances connections, not queries.** A pool that opened 50 connections before a new reader joined will keep using the old ones. Limit the lifetime of pooled connections. With no reader at all, the endpoint leads to the writer.',
        '**A cluster of one instance** has durable data but no quick failover. Aurora has to create a new instance first.',
        '**I/O-Optimized** has a higher price for compute and storage and no charge per I/O. AWS suggests it when I/O is a quarter or more of your Aurora bill.',
      ],
    },
    { type: 'heading', text: 'Serverless capacity' },
    {
      type: 'p',
      text: 'An instance in an Aurora cluster can be of the class `db.serverless`. Its size is then not fixed but moves between a minimum and a maximum in *Aurora capacity units* (ACU), each about 2 GiB of memory with matching CPU, in steps of half a unit. Recent engine versions can go down to 0 and pause when nobody is connected; the first connection afterwards waits for the resume. Three settings decide whether you like it. The **minimum** must hold the working set, because memory given back is cache lost. The **maximum** is your cost limit, and `max_connections` is derived from it. And readers in tiers 0 and 1 scale together with the writer, so that they are ready to replace it, while the others scale on their own. Serverless suits uneven load. A database that is busy all day is usually cheaper on a provisioned instance.',
    },
    { type: 'heading', text: 'Minor and major upgrades' },
    {
      type: 'table',
      head: ['', 'Minor: 17.10 to 17.12', 'Major: 14 to 17'],
      rows: [
        ['Changes', 'Fixes, compatible', 'New behaviour, a new parameter group family, new extension versions'],
        ['Who starts it', 'You, or RDS in the maintenance window if automatic minor upgrades are on', 'Only you'],
        ['How', 'New binaries and a restart', '`pg_upgrade` with the database down, for minutes; primary and standby at the same time'],
        ['Way back', 'Not in place', 'None. Only a snapshot from before, without the writes since then'],
      ],
    },
    {
      type: 'p',
      text: 'Major versions of PostgreSQL are supported for about five years. After the end of standard support RDS keeps old versions running as **Extended Support**, for up to three more years, and bills an extra amount per vCPU and hour, for a Multi-AZ standby as well. You are enrolled automatically unless you decided otherwise when the database was created. PostgreSQL 13 has been in that phase on RDS since March 2026, and 14 follows after 28 February 2027. Put the date of your version into the calendar.',
    },
    { type: 'heading', text: 'Blue/green: upgrade a copy, then switch' },
    {
      type: 'sequence',
      title: 'A major upgrade with a pause of about a minute',
      actors: ['you', 'blue (14)', 'green (17)', 'application'],
      messages: [
        { from: 0, to: 1, label: 'create-blue-green-deployment', note: 'RDS copies blue and upgrades the copy' },
        { from: 1, to: 2, label: 'logical replication of every changed row' },
        { from: 0, to: 2, label: 'ANALYZE, test queries', note: 'keep green read-only' },
        { from: 0, to: 1, label: 'switchover-blue-green-deployment', note: 'blue stops accepting writes' },
        { from: 1, to: 2, label: 'last changes' },
        { from: 3, to: 2, label: 'same endpoint name, new server' },
      ],
    },
    {
      type: 'code',
      title: 'Create, watch, switch',
      code: [
        '$ aws rds create-blue-green-deployment \\',
        '    --blue-green-deployment-name orders-to-17 \\',
        '    --source arn:aws:rds:eu-west-1:123456789012:db:orders-db \\',
        '    --target-engine-version 17.12 \\',
        '    --target-db-parameter-group-name orders-pg17',
        '',
        '# on green, days before the switch',
        '$ for db in orders billing; do psql --host "$GREEN" --dbname "$db" --command "ANALYZE"; done',
        '',
        '$ aws rds switchover-blue-green-deployment \\',
        '    --blue-green-deployment-identifier bgd-7h2k9q4m1x8c5v3b --switchover-timeout 300',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'At the switchover blue stops accepting writes, green catches up, and the names are exchanged: green takes over the name and the endpoint, blue is renamed to `orders-db-old1` and stays, read-only. This usually takes less than a minute. If it takes longer than the timeout, 300 seconds unless you set it, RDS cancels and blue carries on. Choose an hour with few writes and no long transaction. Applications must follow DNS and reconnect, exactly as in a failover.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Logical replication carries rows and nothing else',
      text: 'For a major PostgreSQL upgrade green follows by *logical* replication. A `CREATE TABLE`, `ALTER TABLE` or `GRANT` on blue is not copied. RDS marks the deployment **Replication degraded**, blocks the switchover, and you start again with a new green. Pause schema migrations, and the jobs that create partitions, until you have switched. Tables need a primary key for `UPDATE` and `DELETE`, and large objects are not followed.',
    },
    {
      type: 'list',
      items: [
        '**Green starts cold.** Its storage comes from a snapshot and loads blocks on first read. Replay real read queries before the switch.',
        '**Do not write to green** to test it. Your test rows collide with the replicated ones, or go live with them.',
        '**It is a new database with an old name.** It has a new resource ID, so policies for IAM database authentication need an update, and the history for point-in-time recovery starts again.',
        '**Keep the old blue** until you are sure, but know what it is: a copy of the moment of the switch. Orders written since then are only on green.',
      ],
    },
    { type: 'heading', text: 'After the upgrade: teach the planner again' },
    {
      type: 'p',
      text: 'PostgreSQL chooses a plan from **statistics**: how many distinct values a column has, which are common, how they are spread. An upgrade to version 17 or lower does not bring them along. Until `ANALYZE` has run, the planner guesses, for example that any column has 200 distinct values, and a query that used an index yesterday reads the whole table today. Autovacuum repairs the busy tables soon, but it reacts to *changed rows*: a table that nobody writes to is never analyzed, and neither is the parent of a partitioned table. Upgrades to 18 and later keep most statistics, except those created with `CREATE STATISTICS`. Either way, run `ANALYZE` in **every** database as a step of the plan.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Compare the load before and after',
      text: 'Database Insights in CloudWatch shows the *database load*: how many sessions are active on average, divided by what they wait for and by SQL statement. Its Standard mode is on by default. Save the top ten statements before the upgrade. Afterwards the one whose plan has changed is at the top of the list, and `EXPLAIN (ANALYZE)` tells you why.',
    },
  ],
  check: [
    {
      question: 'An Aurora cluster loses one Availability Zone with two of its six storage copies. What happens to writes?',
      options: ['They stop until the zone returns', 'They continue, because four copies can still confirm them', 'They continue, but only on a reader', 'They need a restore from a snapshot'],
      answer: 1,
      explanation: 'A write needs four of six copies. After the loss of a zone exactly four are left. With one more copy lost, writes would pause while the storage repairs itself.',
    },
    {
      question: 'Two days before the switchover of a PostgreSQL blue/green deployment, a release adds a column on blue. What do you do?',
      options: ['Add the same column on green and switch as planned', 'Nothing, DDL is replicated like any other change', 'Raise the switchover timeout', 'Delete the green environment, create it again, and pause migrations until the switch'],
      answer: 3,
      explanation: 'DDL is not replicated. The deployment enters the state Replication degraded and the switchover is blocked, also after a repair by hand.',
    },
    {
      question: 'After an upgrade from 14 to 17 most pages are fast again after some minutes, but reports on an old, unchanging table stay slow. What is the likely cause?',
      options: ['The table has no statistics, and autovacuum never looks at it because no row changes', 'Indexes are not carried over by a major upgrade', 'The new version needs a larger instance class', 'The standby is still being upgraded'],
      answer: 0,
      explanation: 'Statistics are not transferred to version 17 or lower. Autovacuum analyzes a table after enough changes, which an archive never has. ANALYZE solves it.',
    },
    {
      question: 'A small reporting reader was promoted to writer during a failover, although a large reader was available. Which setting would have prevented it?',
      options: ['A higher backup retention', 'A second reader endpoint', 'A promotion tier for the small reader that is higher than that of the large one', 'Aurora I/O-Optimized'],
      answer: 2,
      explanation: 'The reader with the lowest tier number wins. Size only decides between readers of the same tier, so instances that should not take over belong in tier 15.',
    },
  ],
};
