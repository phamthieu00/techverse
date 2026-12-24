import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The door that opens when you knock politely' },
    {
      type: 'p',
      text: 'Finding a flaw in a server takes skill and luck. Asking a person to open the door takes one message. **Phishing** is a message that pretends to come from someone you trust and asks you to do something: sign in, pay, open a file, read out a code. It works on careful, clever people, because it is written for the moment when they are busy. So this building does not end with “be more careful”. It is about controls that still hold when somebody clicks.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Phishing', definition: 'A fraudulent message sent to many people. **Spear phishing** is written for one person, using details about their job or projects.' },
        { term: 'Business e-mail compromise', definition: 'A message that seems to come from a director or a supplier and asks for a payment or for new bank details. There is often no link and no attachment, so there is nothing for a scanner to find.' },
        { term: 'Lookalike domain', definition: 'A domain the attacker has registered that resembles the real one: `paperb0at.example` with a zero, or `paperboat-billing.example`.' },
        { term: 'MFA fatigue', definition: 'The attacker already has the password and triggers one push notification after another, until the owner taps Approve to make it stop.' },
        { term: 'Adversary in the middle (AiTM)', definition: 'A fake page that forwards everything to the real sign-in page and back. It collects the password, the one-time code and, most valuable of all, the session cookie.' },
        { term: 'Passkey', definition: 'A key pair made for one website. The private key stays on your devices, and the browser only uses it on the site it was made for.' },
      ],
    },
    { type: 'heading', text: 'Reading a suspicious message' },
    {
      type: 'code',
      title: 'A short example, taken apart',
      code: [
        'From:    "Director" <director@paperb0at.example>   (1)',
        'Subject: Invoice due today                         (2)',
        '',
        'I am in a meeting, please settle this before noon  (2)',
        'and do not call, I cannot pick up.                 (3)',
      ].join('\n'),
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**The address, not the name.** The display name is free text. Here the domain has a zero in place of the letter o.',
        '**A deadline within hours.** Urgency is there to stop you from checking.',
        '**A reason not to use another channel.** This is the strongest sign of all. A real request survives a phone call.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'One rule that beats every trick',
      text: 'Any request for money, for changed bank details or for a password is confirmed over a **second channel you choose yourself**: a number already in your address book, never the one in the message. Write it down as a rule of the company, so that nobody has to feel rude for applying it.',
    },
    { type: 'heading', text: 'Who sent this? SPF, DKIM and DMARC' },
    {
      type: 'p',
      text: 'E-mail was designed without any proof of the sender. A message carries two sender addresses, and both are plain text: the **envelope** address in `MAIL FROM`, used for returning undeliverable mail, and the `From:` header, which is the one people see. Three DNS records add proof afterwards. Each answers a different question.',
    },
    {
      type: 'table',
      head: ['', 'SPF', 'DKIM', 'DMARC'],
      rows: [
        ['Question', 'May this IP address send for the envelope domain?', 'Did this domain sign the message, and is it unchanged?', 'Does one of the two match the `From:` domain, and what if not?'],
        ['Published at', '`paperboat.example`', '`<selector>._domainkey.paperboat.example`', '`_dmarc.paperboat.example`'],
        ['Example', '`v=spf1 mx include:_spf.deskhand.example ~all`', '`v=DKIM1; k=rsa; p=MIIB…`', '`v=DMARC1; p=reject; rua=mailto:…`'],
        ['Breaks when', 'The message is forwarded, because the address changes', 'The text is altered on the way, for example by a mailing list footer', 'Both of the others fail or belong to another domain'],
      ],
    },
    {
      type: 'p',
      text: 'The important word is **alignment**. SPF on its own only looks at the envelope, which the reader never sees, so a forger can pass SPF with a domain of their own and still write your director\'s address in `From:`. DMARC closes that gap: it passes when SPF **or** DKIM passes and the domain it passed for matches the visible one. In the default relaxed mode a subdomain counts as a match; strict mode wants the identical name.',
    },
    {
      type: 'sequence',
      title: 'A forged message meets p=reject',
      actors: ['Forger', 'Receiving server', 'Public DNS'],
      messages: [
        { from: 0, to: 1, label: 'MAIL FROM: bulk-post.example', note: 'SPF passes for this domain' },
        { from: 0, to: 1, label: 'From: director@paperboat.example' },
        { from: 1, to: 2, label: 'TXT _dmarc.paperboat.example' },
        { from: 2, to: 1, label: 'v=DMARC1; p=reject' },
        { from: 1, to: 0, label: '550 rejected per DMARC policy', note: 'nothing that passed is aligned' },
      ],
    },
    { type: 'heading', text: 'Rolling DMARC out without losing mail' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Start with `p=none` and an address for reports.** Nothing is blocked yet. Receivers send you daily summaries (`rua`) of who sends mail with your domain, and there are always a few you forgot.',
        '**Make every genuine sender pass while aligned.** Prefer DKIM with your own domain, because it survives forwarding. Use an SPF `include` for services that cannot sign.',
        '**Keep SPF short.** Evaluating the record may cost at most ten DNS lookups, nested includes counted. The eleventh turns the result into `permerror`, which is not a pass. Publish exactly one SPF record per domain.',
        '**Move to `p=quarantine`, then to `p=reject`,** once the reports show only strangers failing.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'The difference between ~all and -all',
      text: 'Both mean “anyone else is not allowed”. With `-all`, some receivers refuse the message before they have even read the DKIM signature, which hurts forwarded mail. When a DMARC policy is in place, `~all` is a common choice: SPF reports a soft failure and DMARC decides.',
    },
    { type: 'heading', text: 'What none of the three can do' },
    {
      type: 'p',
      text: 'They prove **which domain** sent a message. They do not prove that the domain deserves your trust. Someone who registers `paperb0at.example` can publish perfect SPF, DKIM and DMARC records for it, and every check will pass. They also say nothing about a genuine account that has been taken over. A green check mark in the mail client means “not forged”. It does not mean “safe”.',
    },
    { type: 'heading', text: 'How a one-time code is stolen' },
    {
      type: 'p',
      text: 'A six-digit code proves that you hold the phone at that moment. It does not prove which page you typed it into. An adversary-in-the-middle page passes the real sign-in page through to you, forwards what you type within seconds, and receives the **session cookie** that the real site hands out after a successful login. From then on the attacker is simply signed in, and changing the password may not end that session.',
    },
    {
      type: 'table',
      head: ['Second factor', 'Password leaked elsewhere', 'Page in the middle', 'Push notifications sent until you give in'],
      rows: [
        ['Code by text message', 'Helps', 'Does not help', 'Not affected'],
        ['Code from an app', 'Helps', 'Does not help', 'Not affected'],
        ['Push: tap Approve', 'Helps', 'Does not help', 'Vulnerable'],
        ['Push: type the number shown on screen', 'Helps', 'Does not help', 'Much harder'],
        ['Passkey or security key', 'Nothing to leak', 'Stops it', 'Nothing to approve'],
      ],
    },
    {
      type: 'p',
      text: 'A passkey (WebAuthn) is different in kind. It was created for one domain, and it is the **browser** that checks the address, not the person. On `login.paperb0at.example` the browser finds no passkey, so there is nothing to type and nothing to relay. This is what “phishing-resistant” means. It only holds if the account does not quietly accept a text message as a fallback.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'When it has happened',
      text: 'Work in this order. **End all sessions** and revoke refresh tokens, and reset the password. **Look for what was added**: forwarding rules, second factors, connected apps, app passwords. **Find out what was read**, and warn whoever is affected. And thank the person who reported it: a team that punishes clicks gets no more reports, and the first hour is when a report is worth the most.',
    },
  ],
  check: [
    {
      question: 'A message shows From: director@paperboat.example. SPF passes for bulk-post.example, there is no DKIM signature, and paperboat.example publishes p=reject. What happens?',
      options: ['It is delivered, because SPF passed', 'It goes to the spam folder, because DKIM is missing', 'It is rejected, because what passed does not match the From: domain', 'It is delivered, because DMARC only sends reports'],
      answer: 2,
      explanation: 'DMARC needs an aligned pass. SPF passed for the forger\'s own envelope domain, which is not the domain the reader sees, so DMARC fails and p=reject applies.',
    },
    {
      question: 'Which kind of message can pass SPF, DKIM and DMARC and still be a scam?',
      options: ['One sent from a lookalike domain the attacker has registered', 'One that puts your exact domain in From:', 'One with an altered body', 'None: three passes mean the message is safe'],
      answer: 0,
      explanation: 'The checks prove which domain sent the message. The owner of paperb0at.example can configure that domain correctly. The checks cannot know that people will misread its name.',
    },
    {
      question: 'A customer forwards all mail from a university address to a private mailbox. Which check keeps working for your order confirmations?',
      options: ['SPF, because the envelope is unchanged', 'DKIM, because the signature travels with the message', 'Both of them', 'Neither, so forwarded mail is always lost'],
      answer: 1,
      explanation: 'After forwarding, the message arrives from the address of the university, which is not in your SPF record. The DKIM signature is part of the message and stays valid as long as the text is not changed.',
    },
    {
      question: 'Why does a passkey defeat a page in the middle when a six-digit code does not?',
      options: ['It is longer than six digits', 'It expires more quickly', 'It is sent over an encrypted connection', 'The browser only uses it on the domain it was created for'],
      answer: 3,
      explanation: 'A code can be typed into any page and passed on. A passkey is bound to its domain, and the browser does the comparison, so there is nothing to hand over on a page with another address.',
    },
    {
      question: 'A colleague signed in on a fake page this morning, code included. What comes first?',
      options: ['A training course on phishing', 'Ending all sessions of the account and resetting the password', 'Blocking the IP address the page was hosted on', 'Waiting for the reports from DMARC'],
      answer: 1,
      explanation: 'The attacker probably holds a session cookie. Until the sessions are ended, a new password may not lock them out. The search for forwarding rules and added second factors comes right after that.',
    },
  ],
};
