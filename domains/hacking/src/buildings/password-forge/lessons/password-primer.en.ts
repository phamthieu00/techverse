import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two very different ways to guess' },
    {
      type: 'p',
      text: 'Nobody "breaks" a password. They guess it, and everything depends on where the guessing happens. **Online**, each guess is a login attempt on your server: you see it, you can slow it down, and you can stop it. **Offline**, the attacker already has a copy of your password table and guesses on their own hardware: you see nothing and can stop nothing. The two need different defences, and a system needs both.',
    },
    {
      type: 'table',
      head: ['', 'Online guessing', 'Offline cracking'],
      rows: [
        ['What the attacker needs', 'A login form and a list of names', 'A stolen copy of the password table'],
        ['Speed', 'As fast as you answer, often a few guesses a minute', 'Billions of guesses a second against a fast hash'],
        ['What you can see', 'Every attempt, if you log it', 'Nothing'],
        ['What stops it', 'Rate limits, blocklists, a second factor', 'Only the hash you chose before the theft, and the password itself'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Only with permission',
      text: 'Crack only hashes you are allowed to test: your own, a training set, or a client\'s table covered by a written scope. Trying a cracked password on somebody else\'s account is a break-in, whatever the reason.',
    },
    { type: 'heading', text: 'What the table should contain' },
    {
      type: 'terms',
      items: [
        { term: 'Hash', definition: 'A one-way function. The server stores the result and, at login, hashes what was typed and compares. It is not encryption: there is no key and nothing to decrypt, so the only way back is to guess.' },
        { term: 'Salt', definition: 'A random value stored next to each hash and mixed into it. Equal passwords get different hashes, and every guess has to be repeated for every account. It is not secret, and it does nothing to protect a single weak password.' },
        { term: 'Work factor', definition: 'A setting that makes one hash deliberately slow or memory-hungry: the cost of bcrypt, or the memory and passes of Argon2id. It is stored with the hash, so it can be raised later, account by account, at the next login.' },
        { term: 'Pepper', definition: 'A secret mixed into every hash and kept outside the database, for example in a secrets vault. It helps when only the database leaks. It is an extra, not a replacement for a slow hash.' },
      ],
    },
    {
      type: 'p',
      text: 'MD5, SHA-1 and SHA-256 were built to be **fast**, which is right for checking a download and wrong for storing a password. A salt repairs one flaw of a fast hash, the one that let a single guess test the whole table at once. It does not make the hash slow. Password hashes such as **Argon2id**, scrypt and bcrypt are slow on purpose, and Argon2id also needs a block of memory for every guess, which is what a graphics card with thousands of small cores has least of.',
    },
    {
      type: 'table',
      head: ['Stored as', 'Guesses per second, one GPU', 'One login check on the server'],
      rows: [
        ['MD5, no salt', '160 billion, for all accounts at once', 'under 1 ms'],
        ['SHA-256 with a salt', '22 billion, for one account at a time', 'under 1 ms'],
        ['bcrypt, cost 10', 'about 5,800', '60 ms'],
        ['Argon2id, 19 MiB, 2 passes', 'about 4,000', '23 ms'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Where these numbers come from',
      text: 'The first three rates are rounded from published hashcat benchmarks of one NVIDIA RTX 4090. For Argon2id there is no equally solid figure, so this building assumes 4,000 guesses a second and scales it with memory and passes. The server times are for one core of an ordinary cloud machine. Measure your own before you choose. The ratios matter more than the digits.',
    },
    {
      type: 'code',
      title: 'What a good hash looks like in the database',
      code: [
        '$argon2id$v=19$m=19456,t=2,p=1$bdobn+f66gTUigC/y74O8g$lUG7nICvd5+qdbR7MRSl…',
        ' │         │    │                │                      └ the hash itself',
        ' │         │    │                └ salt, 16 random bytes',
        ' │         │    └ 19 MiB of memory, 2 passes, 1 lane',
        ' │         └ version of the algorithm',
        ' └ which algorithm, so old hashes can live beside new ones',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'The OWASP Password Storage Cheat Sheet names Argon2id with at least `m=19456` (19 MiB), `t=2`, `p=1` as the first choice, and bcrypt with a cost of at least 10 for systems that cannot use it. More is better, as long as your own login servers keep up. bcrypt has one trap: it reads only the first **72 bytes**. An accented Vietnamese letter takes two or three bytes in UTF-8, so a passphrase of 50 characters can already be too long. Refuse such input clearly rather than cutting it off.',
    },
    { type: 'heading', text: 'How the guesses are ordered' },
    {
      type: 'p',
      text: 'An attacker does not start at `aaaaaaaa`. They start with passwords that have already leaked, sorted by popularity, and then apply **rules**: capitalise the first letter, add a year, replace `a` with `@`, append `!`. People told to include a capital, a digit and a symbol do exactly the same thing in the same places, so `Winter2026!` satisfies every classic complexity rule and falls within the first hundred million guesses. A passphrase of four unrelated words, or anything a password manager generates, does not appear in such a list at all.',
    },
    { type: 'heading', text: 'Three online attacks' },
    {
      type: 'list',
      items: [
        '**Brute force:** many passwords against one account. A limit on failed attempts per account stops it. NIST allows at most 100 consecutive failures; most sites choose far fewer.',
        '**Password spraying:** one or two popular passwords against every account, slowly. No single account sees enough failures to lock. You notice it only by counting how many **different** accounts fail.',
        '**Credential stuffing:** pairs of e-mail address and password leaked from another site. The password is right the first time if its owner used it twice, so limits hardly matter. A second factor does.',
      ],
    },
    {
      type: 'sequence',
      title: 'Spraying stays under the lockout',
      actors: ['attacker', 'login page', 'account A', 'account B'],
      messages: [
        { from: 0, to: 1, label: 'A : Winter2026!', note: '21:00, first address' },
        { from: 1, to: 2, label: 'failure 1 of 10', note: 'not locked' },
        { from: 0, to: 1, label: 'B : Winter2026!', note: '21:00, another address' },
        { from: 1, to: 3, label: 'correct', note: 'an account is open' },
        { from: 0, to: 1, label: 'A : Paperboat2026!', note: '23:40, counter already reset' },
      ],
    },
    { type: 'heading', text: 'Password advice that changed' },
    {
      type: 'table',
      head: ['Old habit', 'What NIST SP 800-63B now says'],
      rows: [
        ['At least 8 characters', 'At least 15 when the password is the only factor, at least 8 when it is used with a second one'],
        ['Must contain a capital, a digit and a symbol', 'Do not impose composition rules: they produce predictable patterns'],
        ['Change it every 90 days', 'Do not require periodic changes. Force one when there is evidence of compromise'],
        ['Any password that fits the pattern', 'Compare it with a blocklist of common, expected and leaked passwords'],
        ['No pasting into the password field', 'Allow password managers, and at least 64 characters'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'What to do on Monday',
      text: 'Store passwords with Argon2id. Check new ones against a list of leaked passwords, which services such as Pwned Passwords offer without ever seeing the password. Limit failures per account and across accounts. Offer a passkey or another second factor, and require it for anyone who can do damage. If you still have MD5 in the table, wrap it now, as `argon2id(md5(password))`, and replace it with a clean hash when each person next logs in.',
    },
  ],
  check: [
    {
      question: 'A salted SHA-256 table leaks. What does the salt achieve?',
      options: [
        'It keeps the hashes secret, because the attacker does not know the salt',
        'It forces the attacker to repeat every guess for every account',
        'It makes each guess take noticeably longer',
        'It protects even accounts whose password is 123456',
      ],
      answer: 1,
      explanation: 'The salt is stored in the same row, so the attacker has it. It stops one computed hash from being compared with the whole table and hides equal passwords. A single guess is still as fast as SHA-256, and 123456 is still the first guess.',
    },
    {
      question: 'Overnight, 400 accounts each had two failed logins from many different addresses, and three logins succeeded. No account was locked. What was it?',
      options: ['Brute force against 400 accounts', 'Offline cracking of a stolen table', 'A misconfigured mail client', 'Password spraying'],
      answer: 3,
      explanation: 'A few popular passwords were tried once each against every account. The number of failures per account stays below the lockout; the number of different accounts failing is what stands out.',
    },
    {
      question: 'Which sign-up rule does the most against both spraying and cracking?',
      options: [
        'Refuse passwords that appear in lists of leaked and expected ones',
        'Require a capital letter, a digit and a symbol',
        'Require a new password every 90 days',
        'Allow no more than 16 characters',
      ],
      answer: 0,
      explanation: 'Attackers guess in order of popularity, so refusing the popular ones removes exactly the guesses that work. Composition rules and forced changes lead to patterns such as Winter2026!, and a low maximum length forbids passphrases.',
    },
    {
      question: 'You raise the Argon2id memory from 19 MiB to 256 MiB. What has to be checked first?',
      options: [
        'Whether customers can still type their password',
        'Whether existing hashes still work',
        'Whether the login servers have enough memory and CPU for the busiest minute',
        'Whether the salts are long enough',
      ],
      answer: 2,
      explanation: 'Every login in progress holds that memory for as long as the check runs. If the peak needs more than the server has, logins queue or the service is killed, and anyone can cause it with wrong passwords. Existing hashes carry their own parameters, so they keep working.',
    },
    {
      question: 'Why does a long passphrase need care with bcrypt?',
      options: [
        'bcrypt rejects spaces',
        'bcrypt ignores everything after the first 72 bytes, and accented letters use two or three bytes each',
        'bcrypt stores the password in clear if it is long',
        'Long passwords make bcrypt exponentially slower',
      ],
      answer: 1,
      explanation: 'The limit is in bytes, not characters. Two passphrases that share their first 72 bytes are the same password to bcrypt. Enforce the limit with a clear message, or use Argon2id, which has no such limit.',
    },
  ],
};
