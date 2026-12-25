import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Assume that the password is known' },
    {
      type: 'p',
      text: 'The first lesson in this forge ended with credential stuffing: the password is right at the first try, because its owner used it somewhere else as well. From there on, everything depends on the second factor. It is not a magic shield. It is a small protocol with a shared secret, a clock, a counter and a way out for people who lose their phone, and each of these four parts has been the weak one in real incidents. Which factor to demand from whom is a question of policy, and the Identity Gatehouse in the Security Fortress deals with it. Here you see how the parts work and how they give way.',
    },
    { type: 'heading', text: 'Six digits from a secret and a clock' },
    {
      type: 'p',
      text: 'An authenticator app does not receive its codes. It computes them, and so does the server. When you scan the QR code, both sides store the same random secret. Later both divide the current Unix time by 30 and use the result as a counter. They feed secret and counter into HMAC, and shorten the output to six digits. This is **TOTP** (RFC 6238). It is built on **HOTP** (RFC 4226), which does the same with a counter that goes up at each use.',
    },
    {
      type: 'code',
      title: 'What is inside the QR code (with the test secret of the RFC)',
      code: [
        'otpauth://totp/Paperboat:linh@paperboat.example',
        '    ?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ    base32, 20 bytes',
        '    &issuer=Paperboat&algorithm=SHA1&digits=6&period=30',
      ].join('\n'),
    },
    {
      type: 'code',
      title: 'One code by hand: Unix time 59, a published test vector',
      code: [
        'counter    59 / 30 = 1                       as 8 bytes: 0000000000000001',
        'HMAC-SHA-1 75a48a19d4cbe100644e8a c1397eea 747a2d33ab',
        '                                  ^^^^^^^^          ^',
        'offset     last 4 bits: 0xb = 11  4 bytes from position 11',
        'number     0xc1397eea without its top bit = 0x41397eea = 1094287082',
        'code       last six digits                = 287082',
      ].join('\n'),
    },
    {
      type: 'bitfield',
      title: 'The four chosen bytes',
      width: 32,
      fields: [
        { label: 'dropped', bits: 1, tone: 'muted' },
        { label: '31-bit number, modulo 1,000,000', bits: 31, tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: 'The step that picks four bytes is called **dynamic truncation**. The output itself says where to cut, and the top bit is dropped so that no programming language mistakes the number for a negative one. RFC 6238 also lists eight-digit codes for this secret: `94287082` at time 59, `07081804` at time 1111111109. If you ever write or review such code, test it against these values. For anything beyond that, use a library that is maintained.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this means for your database',
      text: 'A password can be stored as a hash, a TOTP secret cannot: the server needs it to compute. Whoever reads the table can produce valid codes for everyone. Encrypt the secrets with a key that is kept outside the database, and never write codes or secrets to a log. A passkey has no such problem, because the server only holds a public key.',
    },
    { type: 'heading', text: 'The window: clocks are never quite right' },
    {
      type: 'p',
      text: 'A phone clock is a little off, and typing takes time. So a server accepts neighbouring steps as well. RFC 6238 recommends at most **one step** for the delay on the way. With one step on either side, three codes are valid at any moment. That is why a code still works for a while after the app has already moved on. A wider window solves the problem of a few wrong clocks at the expense of everybody: more codes to hit, and more time for a stolen one. It is better to tell people “check the time on your phone”, or to store how far a device is off, as the RFC describes.',
    },
    {
      type: 'table',
      head: ['Steps on either side', 'Codes valid at once', 'A phone may be off by (with 10 s to type)', 'Chance after 100 guesses'],
      rows: [
        ['0', '1', 'nothing: codes typed late in the step fail', '0.01%'],
        ['1', '3', '20 seconds', '0.03%'],
        ['4', '9', '110 seconds', '0.09%'],
        ['10', '21', '290 seconds', '0.21%'],
      ],
    },
    { type: 'heading', text: 'Three rules a server must not forget' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Accept each code once.** Within its window a code that was seen over a shoulder, or in a log file, would work again. Store the counter of the last accepted code and refuse everything up to it. RFC 6238 demands this, and libraries often leave it to you.',
        '**Count failures per account, not per session.** Six digits are only a million possibilities, three of them valid. After about 231,000 guesses the chance is one half. At ten guesses a second that is a single night. A limit that starts from zero with each new session, address or freshly sent code is no limit. NIST SP 800-63B allows at most 100 failures in a row per account, and says that generating a new code must not reset the count.',
        '**Treat a wrong code after a right password as news.** It means that somebody knows the password. Tell the owner, and do not wait for the tenth attempt.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Limits can be turned against the owner',
      text: 'If an account is locked for a day after three mistakes, anyone who knows the password can lock its owner out every day. Prefer a pause that grows, keep it to minutes at first, and leave open a way that cannot be guessed, such as a passkey.',
    },
    { type: 'heading', text: 'Text messages and the number that moves' },
    {
      type: 'p',
      text: 'A code sent by SMS is not computed on the phone. It goes to whoever currently holds the **number**, and that is decided by the mobile operator. In a **SIM swap** the attacker persuades or bribes somebody there to move the number to a new card. The phone of the victim loses its network, and the codes arrive elsewhere. NIST calls SMS and voice calls a **restricted** authenticator: allowed, but you have to assess the risk, offer an alternative, and watch for signs such as a recently changed SIM. SMS is still far better than a password alone. It is a poor choice for people who are worth the effort, and a poor way around a stronger factor.',
    },
    { type: 'heading', text: 'Push notifications and tired thumbs' },
    {
      type: 'p',
      text: 'With a push there is nothing to type: “Are you trying to sign in? Approve or Deny”. An attacker who has the password triggers one after another, at night if need be, perhaps with a call from “the IT department”. One tap is enough. This is **push fatigue**. The remedy is **number matching**: the sign-in page shows a number, and the app asks for it. People who are not signing in have no number to type. Microsoft Authenticator has it switched on for push notifications, users cannot opt out, and the current NIST guideline no longer accepts prompts that only ask to compare and approve. Also limit the number of prompts, and make “That was not me” raise an alarm.',
    },
    { type: 'heading', text: 'The page in the middle' },
    {
      type: 'sequence',
      title: 'Every factor that a person carries across can be relayed',
      actors: ['you', 'login.paperb0at.example', 'login.paperboat.example'],
      messages: [
        { from: 0, to: 1, label: 'password' },
        { from: 1, to: 2, label: 'password', note: 'within seconds' },
        { from: 2, to: 1, label: 'please confirm with 47' },
        { from: 1, to: 0, label: 'please confirm with 47', note: 'the number is right, the page is not' },
        { from: 0, to: 2, label: 'number typed into the app' },
        { from: 2, to: 1, label: 'session cookie' },
      ],
    },
    {
      type: 'p',
      text: 'The Phishing Pier describes how such a page works. What matters here is why it defeats all the factors so far: a code, a tap or a number says **that** you are there, but not **where**. A **passkey** closes this gap. During sign-in the browser, not the person, puts the address of the page into the data that is signed, and it offers the key only to the domain it was created for. On the wrong page there is no key, no code and no decision to get wrong. That is what the word **phishing-resistant** stands for.',
    },
    {
      type: 'table',
      head: ['Factor', 'Guessing', 'Moved number', 'Tired thumb', 'Page in the middle'],
      rows: [
        ['SMS code', 'Needs a limit', 'Falls', 'Not affected', 'Falls'],
        ['App code (TOTP)', 'Needs a limit', 'Not affected', 'Not affected', 'Falls'],
        ['Push, Approve', 'Nothing to guess', 'Not affected', 'Falls', 'Falls'],
        ['Push with number', 'Needs a limit', 'Not affected', 'Holds', 'Falls'],
        ['Passkey, security key', 'Nothing to guess', 'Not affected', 'Nothing to approve', 'Holds'],
      ],
    },
    { type: 'heading', text: '“I have lost my phone”' },
    {
      type: 'p',
      text: 'An account is as strong as the **weakest way into it**. An attacker who meets a passkey does not try to break it. They click “Try another way” or call the help desk. The voice is friendly and in a hurry, and the answers to the security questions were in the last leak. So plan recovery as a sign-in of its own, with the same care as the main one.',
    },
    {
      type: 'list',
      items: [
        '**Two factors from the start.** Ask for a second passkey or a security key when the first one is set up. Then a lost phone is a nuisance and not an emergency.',
        '**Recovery codes:** random, single use, stored as a hash, shown once. NIST asks for at least 64 bits for a code that people keep, which is about 13 characters in base32. Six digits are not enough for something that never expires.',
        '**The help desk does not decide by ear.** It calls back a number that has been on file for some time, or asks the manager, or checks an identity document by video. It never reads out a code and never registers a new factor for a caller.',
        '**Every recovery sends a message** to all known addresses of the account, and sensitive steps such as a new payout account wait for a day or so.',
        '**No quiet downgrade.** If a passkey is set up and a text message is still accepted, the account is protected by a text message.',
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'HOTP', definition: 'One-time code from a secret and a counter that goes up at each use (RFC 4226).' },
        { term: 'TOTP', definition: 'HOTP with the time as its counter, normally in steps of 30 seconds (RFC 6238).' },
        { term: 'Number matching', definition: 'A push notification that can only be approved by typing the number shown on the sign-in page.' },
        { term: 'SIM swap', definition: 'Moving a phone number to a SIM card of the attacker with the help of the operator, by deception or bribery.' },
      ],
    },
  ],
  check: [
    {
      question: 'A server allows five wrong codes per sign-in session, then the user has to sign in again. The attacker knows the password. How good is the limit?',
      options: [
        'Good: five of a million codes are practically nothing',
        'Worthless: each new session brings five new attempts, so the number of guesses is unlimited',
        'Good, as long as the window is one step',
        'Worthless, because codes can be computed from earlier codes',
      ],
      answer: 1,
      explanation: 'The attacker signs in as often as they like. Only a counter that belongs to the account limits the total. Earlier codes do not help anyone: without the secret, HMAC gives nothing away.',
    },
    {
      question: 'A user reports that every code is refused. The secret is right, and the phone was travelling. What is the most likely cause, and the right repair?',
      options: [
        'The app needs an internet connection: turn on roaming',
        'The secret has expired: widen the window to ten steps for everyone',
        'The user is in another time zone: change the time zone of the server',
        'The clock of the phone is off: turn on automatic time',
      ],
      answer: 3,
      explanation: 'TOTP uses Unix time, which does not depend on the time zone, and the app works without a network. If somebody set the clock by hand, it can be off by minutes or hours. A wider window for all would weaken every account for one wrong clock.',
    },
    {
      question: 'Why does number matching stop push fatigue but not a page in the middle?',
      options: [
        'The page in the middle shows the victim the same number that the real page shows',
        'The number is too short',
        'A page in the middle does not need a password',
        'Number matching works only in the mobile browser',
      ],
      answer: 0,
      explanation: 'At night, without a sign-in page in view, there is no number to type. On a relayed page the number is there, and it is the right one. Only a factor that checks the address itself notices the difference.',
    },
    {
      question: 'All administrators use passkeys. An account is taken over all the same. Where do you look first?',
      options: [
        'At the length of the private keys',
        'At the time window of the TOTP server',
        'At the other ways in: SMS as a fallback, and what the help desk does for a caller who has "lost" a device',
        'At the browser version of the administrators',
      ],
      answer: 2,
      explanation: 'Nobody attacks the strongest door if another one is open. A fallback or a recovery that needs only a friendly voice sets the real level of protection.',
    },
  ],
};
