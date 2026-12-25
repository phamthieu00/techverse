import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The page shows nothing. So what could leak?' },
    {
      type: 'p',
      text: 'In the OWASP Proving Ground of the Security Fortress, SQL injection is loud: a quote ends a string, and the page shows rows it should not. Many teams conclude that a page without visible data and without error messages is safe. This lesson is about why it is not. If text from a visitor becomes part of a query, and **anything** about the answer depends on the result, then the page can be asked questions. The answers are short, yes or no, but there is no limit on how many. This is called **blind SQL injection**.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What you will find here, and what you will not',
      text: 'The shop, its tables and its pages are invented, and the questions are described in words. There are no ready-made inputs in this building. You need to understand the mechanism to find and close such a hole in your own code. Trying it on a system you are not authorised to test is a crime.',
    },
    { type: 'heading', text: 'One bit at a time' },
    {
      type: 'p',
      text: 'Take an order status page that only ever says “found” or “not found”. Its query ends in `WHERE id = ` followed by whatever the visitor sent. If the visitor sends the number of an existing order **and a condition of their own**, the page says “found” exactly when that condition is true. The condition may look at any table the database user can read. So the page now answers questions such as “does the first character of voucher 1 come after the letter O?”',
    },
    {
      type: 'sequence',
      title: 'Twenty questions, played with a database',
      actors: ['visitor', 'page', 'database'],
      messages: [
        { from: 0, to: 1, label: 'order 1042, and: first character after "O"?' },
        { from: 1, to: 2, label: 'one query, visitor text included' },
        { from: 2, to: 1, label: 'one row', note: 'the condition was true' },
        { from: 1, to: 0, label: '"found"', note: 'yes: 47 candidates left out of 95' },
        { from: 0, to: 1, label: 'order 1042, and: after "g"?' },
        { from: 1, to: 0, label: '"not found"', note: 'no: 24 candidates left' },
      ],
    },
    {
      type: 'p',
      text: 'Each answer halves what is left. There are 95 printable ASCII characters, so seven answers are always enough for one of them. A code of 12 characters takes at most 84 requests, and a table of 1,000 e-mail addresses with 25 characters each takes at most 175,000. For a person that is absurd. For a program that sends 50 requests a second it takes an hour. **Slow does not mean safe. It means that there is something to notice.**',
    },
    { type: 'heading', text: 'Three kinds of answer' },
    {
      type: 'table',
      head: ['Channel', 'What differs', 'Typical place', 'Does hiding errors help?'],
      rows: [
        ['Content', 'A word, a row more or less, the order of a list, the length of the page', 'Status pages, filters, sort parameters, login forms', 'No, there is no error'],
        ['Error', 'Status 500 for one condition, 200 for the other', 'Pages with a generic error page', 'No, the generic page is the signal'],
        ['Time', 'The database is asked to wait before it answers yes', 'Pages that always look the same: tracking pixels, forms that only say thank you', 'No, and there is nothing to see at all'],
      ],
    },
    {
      type: 'p',
      text: 'The last row is why “we make every answer look identical” is not a repair. As long as the text of the visitor is executed, it can create a difference of its own. A delay also does damage by itself: every sleeping query holds a database connection, and a few dozen of them are enough to bring a small shop to a halt.',
    },
    { type: 'heading', text: 'Why escaping and filters fail' },
    {
      type: 'list',
      items: [
        '**Escaping belongs to one position.** Doubling quotes protects text between quotes. Behind `WHERE id = ` stands a number, and behind `ORDER BY` a name. There are no quotes, so there is nothing to escape, and the text is SQL from its first character.',
        '**Escaping has to agree with the parser.** Character set, dialect and settings decide what counts as a quote. Even the authors of a database get this wrong now and then: in February 2025 PostgreSQL repaired its own escaping functions, because text with invalid encoding could slip through them and become SQL when the result was handed to `psql` (CVE-2025-1094).',
        '**A web application firewall knows phrases.** It compares requests with patterns of known attacks. SQL lets you say the same thing in many ways, so a determined visitor needs a few more minutes. At the same time the filter stops customers whose review contains “select” and “union”. It is useful as an alarm and as a bridge until the repair is deployed.',
        '**Cleaning the input at the door** does not know where the value will be used. The same name may go into a query, a web page and a shell command, and each of them needs something else.',
      ],
    },
    { type: 'heading', text: 'What works: the query is fixed before the value arrives' },
    {
      type: 'p',
      text: 'With a **parameterized query** the program sends the statement with placeholders, and the values separately. The database parses the statement once. When the values arrive, the structure is already settled, and a value can only be a value. There is nothing to escape, because the text is never read as SQL. Note where the difference lies: not in the library, but in whether you build the string yourself. `db.query("… " + id)` is just as dangerous in a modern ORM, usually behind a method with `raw` in its name.',
    },
    {
      type: 'code',
      title: 'Values are bound, names are chosen (Node.js, pg)',
      code: [
        '// a value: bind it',
        "await db.query('SELECT status FROM orders WHERE id = $1', [req.query.id]);",
        '',
        '// a column name: choose it from your own list',
        "const SORT_COLUMNS = new Map([['name', 'name'], ['price', 'price'], ['newest', 'created_at DESC']]);",
        "const orderBy = SORT_COLUMNS.get(req.query.sort) ?? 'name';",
        'await db.query(`SELECT id, name, price FROM products ORDER BY ${orderBy}`);',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'The second half matters because placeholders stand for values only. Table names, column names, `ASC` and `DESC` are part of the structure. If you bind a column name anyway, as in `ORDER BY $1`, nothing fails: PostgreSQL sorts by a constant, which is the same for every row, and the list comes back unsorted. Somebody notices, goes back to joining strings, and the hole is open again. An **allow-list** is the way out. The visitor sends a key, the program answers with text that it wrote itself, and everything unknown becomes the default.',
    },
    {
      type: 'table',
      head: ['Position in the query', 'Right tool', 'Common mistake'],
      rows: [
        ['Value: `= …`, `LIKE …`, `LIMIT …`', 'Bound parameter', 'Escaping numbers'],
        ['A list: `IN (…)`', 'One parameter per entry, or `= ANY($1)` with an array in PostgreSQL', 'Joining the list with commas'],
        ['Column, table, direction', 'Allow-list in the code', 'Binding it, or quoting it and hoping'],
        ['SQL built inside a stored procedure', '`EXECUTE … USING` for values, `format(\'%I\')` for names', 'Assuming that a procedure is safe by itself'],
        ['A value read from your own database', 'Bound parameter, again', 'Trusting it because it is “ours”; it was typed in by somebody once'],
      ],
    },
    { type: 'heading', text: 'Second layer: a database user with little to tell' },
    {
      type: 'p',
      text: 'One page will be missed. What a stranger can ask there is limited by what the database user of that page may read. A shop that connects as the owner of all tables answers questions about all of them. A user that may read everything and write nothing sounds careful, but blind injection only reads. Give each part of the application a user of its own, with rights to the tables, or better the views, that this part shows.',
    },
    {
      type: 'code',
      title: 'PostgreSQL: a role for the report page',
      code: [
        'CREATE ROLE shop_report LOGIN;',
        'GRANT USAGE ON SCHEMA shop TO shop_report;',
        'GRANT SELECT ON shop.published_products TO shop_report;   -- a view',
        '',
        '-- the default is 0, which means: no limit',
        "ALTER ROLE shop_report SET statement_timeout = '2s';",
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the timeout is for',
      text: '`statement_timeout` keeps sleeping queries from occupying all connections. It does not stop the questions: a delay of half a second can be measured just as well. It is not a security boundary either, because a session may change the setting for itself. Set it per role, above the slowest query that role really needs. The PostgreSQL manual advises against one value for the whole server.',
    },
    { type: 'heading', text: 'What it looks like from your side' },
    {
      type: 'p',
      text: 'The questions are valid SQL, so the error log may stay empty. What cannot be hidden is the number. Look at requests per visitor **and page**, and at the statistics of the database. The extension `pg_stat_statements` groups statements that differ only in their constants. An application uses a fairly small set of statements, all written by your team. A new shape that appears at night and is called thousands of times was written by somebody else.',
    },
    {
      type: 'code',
      title: 'Statement statistics after a quiet night (excerpt)',
      code: [
        'SELECT calls, round(mean_exec_time::numeric, 1) AS mean_ms, left(query, 60) AS query',
        '  FROM pg_stat_statements ORDER BY calls DESC LIMIT 4;',
        '',
        ' calls | mean_ms | query',
        '-------+---------+--------------------------------------------------------------',
        '  9120 |     0.8 | SELECT id, name, price FROM products ORDER BY name',
        '  3360 |     1.9 | SELECT id, name, price FROM products ORDER BY (CASE WHEN …',
        '  2048 |     0.9 | SELECT id, name, price FROM products ORDER BY price',
        '   377 |     0.4 | SELECT status FROM orders WHERE id = $1',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Many requests to one page from one visitor,** all with status 200 and with only two different answers. If the requests come from many addresses, the page still stands out.',
        '**A new statement shape** with a comparison or a subquery where your code never has one.',
        '**Response times in two clusters:** some at once, others a round number of seconds later.',
        '**Errors about types and syntax,** once your parameters are bound. They are harmless failures now, and a free alarm: customers do not type SQL into an order number.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Where to look first in your own code',
      text: 'Search for query strings that are put together with `+`, with template literals or with `format`, and for `raw`. Look hardest at sort parameters, filters, search and reports: that is where a placeholder was inconvenient. Then let a linter or a static analysis rule fail the build when a query is not a constant string.',
    },
  ],
  check: [
    {
      question: 'A form always answers “Thank you” and never shows an error. Its handler joins the input into a query. Is it safe?',
      options: [
        'Yes, without a visible difference nothing can be learned',
        'Yes, as long as errors are written to the log only',
        'No: the visitor can ask the database to wait, and the response time becomes the answer',
        'No, but only if the form uses GET',
      ],
      answer: 2,
      explanation: 'Whoever may run a condition in your database can create a difference. Making all answers look alike removes one channel and leaves the clock.',
    },
    {
      question: 'The product list takes the sort column from the address line. Which repair is right?',
      options: [
        'Look the value up in a fixed list of columns and use a default for everything else',
        'Bind it: `ORDER BY $1`',
        'Double every quote in it before it is inserted',
        'Refuse values longer than 20 characters',
      ],
      answer: 0,
      explanation: 'A name is part of the structure of the query. Bound, it becomes a constant and the list is no longer sorted. Between names there are no quotes to escape, and a length limit only makes the questions shorter.',
    },
    {
      question: 'The application now connects with a role that may read all tables and write none. How much does this help against blind injection?',
      options: [
        'It stops it, because every injection has to write something',
        'It stops the variant that uses delays',
        'It makes each question take twice as many requests',
        'Hardly at all: the attack only reads, and everything is still readable',
      ],
      answer: 3,
      explanation: 'Least privilege means the rights this page needs. A role that sees only the published products has nothing to tell about vouchers or customers, whatever it is asked.',
    },
    {
      question: 'Which observation most clearly points to a blind injection?',
      options: [
        'A single request with status 500 on Monday morning',
        'A statement in pg_stat_statements that no one on the team wrote, called 3,360 times overnight from one page',
        'The number of database connections rises during a sale',
        'A customer reloads the order status page five times',
      ],
      answer: 1,
      explanation: 'One bit per request needs many requests, and the changed query has a shape of its own in the statistics. Both signs appear even if every single request succeeds.',
    },
  ],
};
