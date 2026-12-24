import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a transaction promises' },
    {
      type: 'p',
      text: 'A **transaction** groups statements so that they succeed or fail as one: `BEGIN`, a few reads and writes, then `COMMIT` (or `ROLLBACK`). PostgreSQL runs every statement inside a transaction; without an explicit `BEGIN`, each statement is its own. The guarantees are usually summed up as ACID, and the one that surprises people in production is the **I**: transactions run at the same time, and the isolation level decides how much they can see of each other.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Atomicity', definition: 'All of the transaction’s changes become visible at COMMIT, or none of them do. A crash or a ROLLBACK halfway leaves nothing behind.' },
        { term: 'Consistency', definition: 'Constraints (primary keys, foreign keys, CHECK) hold before and after every transaction. Rules that only live in application code are not protected by this.' },
        { term: 'Isolation', definition: 'Concurrent transactions do not see each other’s uncommitted work. How much they see of each other’s committed work depends on the isolation level.' },
        { term: 'Durability', definition: 'Once COMMIT returns, the change is in the write-ahead log on disk and survives a crash.' },
      ],
    },
    { type: 'heading', text: 'MVCC: readers do not block writers' },
    {
      type: 'p',
      text: 'PostgreSQL never updates a row in place. An `UPDATE` writes a new **row version** stamped with the writing transaction’s id (`xmin`) and marks the old one as ended (`xmax`); `VACUUM` later removes versions nobody can see any more. Each statement reads through a **snapshot**: the set of transactions that had committed when the snapshot was taken. A plain `SELECT` therefore never waits for a writer, and never sees uncommitted data. Two writers to the same row, however, do wait: the second one blocks on the **row lock** until the first commits or rolls back.',
    },
    {
      type: 'table',
      head: ['Level', 'Snapshot taken', 'Non-repeatable read', 'Lost update', 'Write skew'],
      rows: [
        ['`READ COMMITTED` (default)', 'At every statement', 'Possible', 'Possible', 'Possible'],
        ['`REPEATABLE READ`', 'At the first statement', 'Prevented', 'Prevented: error 40001', 'Possible'],
        ['`SERIALIZABLE`', 'At the first statement, plus SSI checks', 'Prevented', 'Prevented: error 40001', 'Prevented: error 40001'],
      ],
    },
    {
      type: 'p',
      text: 'Dirty reads never happen in PostgreSQL: asking for `READ UNCOMMITTED` gives you Read Committed. In the two stricter levels, a transaction that tries to update a row another transaction changed and committed after its snapshot fails with `could not serialize access due to concurrent update` (SQLSTATE `40001`) instead of overwriting a version it never saw.',
    },
    { type: 'heading', text: 'The lost update' },
    {
      type: 'sequence',
      title: 'Two checkouts, Read Committed, stock = 3',
      actors: ['checkout-1', 'PostgreSQL', 'checkout-2'],
      messages: [
        { from: 0, to: 1, label: 'SELECT stock → 3' },
        { from: 2, to: 1, label: 'SELECT stock → 3', note: 'same snapshot data' },
        { from: 0, to: 1, label: 'UPDATE … SET stock = 2', note: 'row locked' },
        { from: 2, to: 1, label: 'UPDATE … SET stock = 2', note: 'waits for the lock' },
        { from: 0, to: 1, label: 'COMMIT' },
        { from: 1, to: 2, label: 'UPDATE 1', note: 'writes 2 again' },
        { from: 2, to: 1, label: 'COMMIT', note: 'two sales, stock 2' },
      ],
    },
    {
      type: 'p',
      text: 'The second `UPDATE` did wait, and Read Committed did re-read the row after the wait. But the new value was computed in application code from an old read and sent as a constant, so there was nothing to recompute. The fix is to let the database do the arithmetic, or to lock the row before reading it.',
    },
    {
      type: 'code',
      title: 'Three ways to sell one unit',
      code: `-- 1. Lost update under Read Committed: the value was computed from an old read
SELECT stock FROM inventory WHERE product_id = 42;          -- 3
UPDATE inventory SET stock = 2 WHERE product_id = 42;       -- 3 - 1, computed in code

-- 2. Atomic: the database re-checks the newest version after any wait
UPDATE inventory SET stock = stock - 1
 WHERE product_id = 42 AND stock >= 1;                      -- UPDATE 0 means sold out

-- 3. Pessimistic: lock first, then read and write
SELECT stock FROM inventory WHERE product_id = 42 FOR UPDATE;
UPDATE inventory SET stock = $1 WHERE product_id = 42;`,
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Stricter levels need a retry loop',
      text: 'Repeatable Read and Serializable protect you by aborting a transaction with `40001`. That is only safe if the application catches it and runs the **whole** transaction again with a fresh snapshot. Without a retry, the protection turns into a 500 for the user.',
    },
    { type: 'heading', text: 'Row locks and deadlocks' },
    {
      type: 'p',
      text: '`UPDATE`, `DELETE` and `SELECT … FOR UPDATE` lock the rows they touch until the transaction ends. A blocked backend waits for the lock holder’s transaction id; in `pg_stat_activity` it shows `wait_event_type = Lock`. If two transactions each hold a row the other needs, neither can move: a **deadlock**. After waiting `deadlock_timeout` (1 s by default) the waiting backend runs the deadlock detector, and if it finds a cycle it aborts its own transaction with `deadlock detected` (SQLSTATE `40P01`).',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Prevent the cycle, do not tune the timeout',
      text: 'Take locks in one global order, for example `ORDER BY id FOR UPDATE` before changing several rows. Keep transactions short: no HTTP calls or user think time between `BEGIN` and `COMMIT`. Timeouts only decide when a stuck transaction is noticed.',
    },
  ],
  check: [
    {
      question: 'Two Read Committed transactions run `SELECT stock` (both get 3) and then `UPDATE inventory SET stock = 2`. What is the stock after both commit?',
      options: ['1, because the second UPDATE waits and re-reads the row', '2, because both wrote the constant 2', '3, because one of them is rolled back', 'An error 40001 is raised'],
      answer: 1,
      explanation: 'The second UPDATE waits for the lock and re-checks the row, but its SET is a constant computed from an old read. It writes 2 again: a lost update. `SET stock = stock - 1` would have produced 1.',
    },
    {
      question: 'In Repeatable Read, a transaction tries to update a row that another transaction changed and committed after the first transaction’s snapshot. What happens?',
      options: ['It silently overwrites the newer version', 'It waits forever', 'It fails with SQLSTATE 40001 and must be retried', 'It sees the newer version and applies its change to it'],
      answer: 2,
      explanation: 'Repeatable Read never lets a transaction overwrite a version it could not see. PostgreSQL raises `could not serialize access due to concurrent update`; the application retries with a new snapshot.',
    },
    {
      question: 'Why does a plain SELECT never wait for a transaction that is updating the same row?',
      options: ['Because SELECT takes a shared table lock first', 'Because MVCC keeps the old row version, which the SELECT’s snapshot can still read', 'Because PostgreSQL serializes all reads', 'Because uncommitted changes are visible to readers'],
      answer: 1,
      explanation: 'An UPDATE writes a new version and leaves the old one in place until VACUUM. The reader’s snapshot does not include the uncommitted writer, so it reads the old version without waiting.',
    },
    {
      question: 'Transfers A (account 1 → 2) and B (account 2 → 1) deadlock now and then. Which change prevents it?',
      options: ['Raise deadlock_timeout to 10 s', 'Run both at SERIALIZABLE', 'Lock both accounts in ascending id order before updating either', 'Add an index on accounts(id)'],
      answer: 2,
      explanation: 'A deadlock needs locks taken in opposite orders. With one global order both transfers queue for the same first lock. The timeout only changes when the cycle is detected, and SERIALIZABLE uses the same row locks.',
    },
  ],
};
