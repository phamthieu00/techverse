import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Nothing to scan, nothing to block' },
    {
      type: 'p',
      text: 'The first lesson on this pier was about messages that lie about their sender and pages that lie about their address. This one is about fraud in which neither has to be fake. There is no attachment, no malware, and sometimes not even a wrong address. In a **business email compromise** (BEC) somebody asks for a payment, politely and at the right moment. In **consent phishing** somebody asks for permission, on the real sign-in page. Both aim at an ordinary business step, so both are stopped by the way that step is organised.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'How big this is',
      text: 'The Internet Crime Complaint Center of the FBI counted 24,768 complaints about business email compromise in 2025, with reported losses of about 3.05 billion US dollars. Only investment fraud cost more. These are reported cases only.',
    },
    { type: 'heading', text: 'Three ways to redirect a payment' },
    {
      type: 'table',
      head: ['Variant', 'What the victim sees', 'What mail authentication says', 'What stops it'],
      rows: [
        ['Lookalike supplier', 'A message from `letterpres.example`, one letter short, with new bank details', 'All green: the domain belongs to the thief', 'A call to the number already on file'],
        ['Reply-chain hijack', 'A reply in a real conversation, from the real address, with the earlier messages quoted', 'All green: the message is genuine, the person is not', 'The same call. Nothing in the message gives it away'],
        ['Request from the top', 'The director needs a discreet payment to a new payee', 'Depends: a private address, a lookalike, or a stolen account', 'A rule that new payees are confirmed too, whoever asks'],
      ],
    },
    {
      type: 'p',
      text: 'The second row is the one to remember. The mailbox of your **supplier** has been taken over. The thief reads along for weeks, learns who pays what and when, and then answers in an existing thread on the day the invoice is due. SPF, DKIM and DMARC pass, because the message really does come from there. Staff who have learned to look closely at the sender find nothing wrong, because nothing about the sender is wrong.',
    },
    {
      type: 'sequence',
      title: 'A reply-chain hijack, and the call that ends it',
      actors: ['thief', 'supplier mailbox', 'accounts', 'supplier by phone'],
      messages: [
        { from: 0, to: 1, label: 'reads along with a stolen session', note: 'for weeks' },
        { from: 1, to: 2, label: 'real invoice 4471' },
        { from: 0, to: 2, label: 'Re: invoice 4471, our bank has changed', note: 'sent from the real mailbox' },
        { from: 2, to: 3, label: 'call to the number on file' },
        { from: 3, to: 2, label: '"We have not changed anything"' },
      ],
    },
    { type: 'heading', text: 'Rules that find it' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Confirm over a channel that the message did not choose.** Not by reply, because the thief answers. Not with the number in the signature, because the thief wrote it. Use the number that was in the supplier file before the message arrived.',
        '**Say exactly when the call is due:** for every change of bank details and for every new payee. A rule for “suspicious” requests is no rule, because the good ones are not suspicious.',
        '**Let a second person approve above a limit,** in the payment system and with their own sign-in. This catches the payment that nobody requested, entered with a stolen session.',
        '**Give the second person something else to look at.** If both read the same forwarded message, both believe it. The approver should see the old and the new account side by side, and a note of who was called and when.',
        '**Keep the number of checks small.** Someone who approves a hundred payments a day is no longer checking any.',
      ],
    },
    {
      type: 'code',
      title: 'What the approver should see',
      code: [
        'Payment 2026-1207          EUR 27,150.00',
        'Payee      Letterpress     since 2023-04-18',
        'Account    …4410  ->  …9073   CHANGED 2026-12-15 by j.tran',
        'Call-back  +00 555 0142 (on file since 2023-04-18)',
        '           reached: NO ENTRY',
        '',
        '[ Approve ]  disabled: account changed, call-back missing',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'If the money has already left',
      text: 'Call your bank at once and ask for a recall, then report it to the police. In the first hours the money is often still in the first receiving account. Do not clean up the mailbox before the evidence is saved, and call the business partner by phone, because one of your two mailboxes is being read.',
    },
    { type: 'heading', text: 'The quiet rule in the mailbox' },
    {
      type: 'p',
      text: 'Whoever takes over a mailbox wants to keep reading after the password is changed, and does not want the owner to notice the replies. Inbox rules do both. One forwards everything that contains “invoice” to an outside address. Another moves answers from the bank into a folder that nobody opens, such as RSS Feeds, and marks them as read. A rule runs on the server, without any session, for as long as it exists.',
    },
    {
      type: 'table',
      head: ['Control', 'What it does', 'What to know'],
      rows: [
        ['Block automatic forwarding to outside addresses', 'The rule may exist, but its mail does not leave', 'In Exchange Online this is a setting of the outbound spam policy. Set it to Off explicitly: what the default “Automatic” means depends on the age of the organisation'],
        ['Named exceptions', 'The ticket system goes on receiving mail', 'A separate policy for one mailbox, not a switch for everyone'],
        ['Alert on new rules', 'Shows the break-in, including rules that only hide mail', 'In the Microsoft 365 audit log look for `New-InboxRule`, `Set-InboxRule`, `UpdateInboxRules` and `Set-Mailbox`'],
      ],
    },
    { type: 'heading', text: 'Consent phishing: the right page, the wrong question' },
    {
      type: 'p',
      text: 'OAuth lets an application work with your data without ever seeing your password. You sign in at your own provider, read what the application asks for, and press Accept. The login flow itself is explained in the Identity Gatehouse of the Security Fortress. The attacker uses it exactly as intended. They register an application with a harmless name, send a link to the consent page of the real provider, and wait. The address in the browser is right, so a passkey works, and MFA is satisfied too.',
    },
    {
      type: 'sequence',
      title: 'What is handed over is not a password',
      actors: ['colleague', 'real provider', 'malicious app', 'mail API'],
      messages: [
        { from: 0, to: 1, label: 'sign in with passkey', note: 'correct address, correct person' },
        { from: 1, to: 0, label: '"Invoice Viewer" wants to read and send mail' },
        { from: 0, to: 1, label: 'Accept' },
        { from: 1, to: 2, label: 'access token + refresh token' },
        { from: 2, to: 3, label: 'read mail', note: 'today, tomorrow, after the password change' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Scope', definition: 'One permission an application asks for, such as `Mail.Read`. `offline_access` adds a refresh token, so that the application can work while you are away.' },
        { term: 'Grant', definition: 'The record at the provider that says: this user (or this organisation) allowed this application these scopes. It is what you have to delete.' },
        { term: 'Access token', definition: 'A short-lived key for the API, often valid for about an hour. Many APIs check only its signature and expiry, so it can work until then, even after the grant is gone.' },
        { term: 'Refresh token', definition: 'A long-lived key that fetches new access tokens. It becomes worthless when the grant or the token itself is revoked.' },
      ],
    },
    { type: 'heading', text: 'Why the usual first aid does not help' },
    {
      type: 'p',
      text: 'After an incident people change the password and end the sessions. That is right, and here it may not be enough, because the application never used either of them. Microsoft says so plainly in its guidance on illicit consent: resetting passwords or requiring MFA is not effective, because the application is outside the organisation. What exactly survives depends on the provider, so check it **before** you need it.',
    },
    {
      type: 'table',
      head: ['Step', 'What it ends', 'What can remain'],
      rows: [
        ['Changing the password', 'Sign-in with the old password. At Google also refresh tokens that include Gmail scopes', 'Applications with other scopes; at many providers all application tokens'],
        ['Ending or revoking all sessions', 'Browser sessions; at Microsoft Entra ID also the refresh tokens issued so far', 'The consent itself: the next time, the application gets its tokens without a question'],
        ['Removing the grant', 'Every future token of this application for this account', 'An access token already issued, until it expires; the same application in other accounts'],
        ['Blocking the application for the organisation', 'All of it, for every account', 'The next application with another name, unless the consent policy changes'],
      ],
    },
    {
      type: 'code',
      title: 'Microsoft Entra ID: list and remove one user\'s grants (Microsoft Graph PowerShell)',
      code: [
        'Get-MgUserOauth2PermissionGrant -UserId accounts@paperboat.example |',
        '  Select-Object Id, ClientId, ConsentType, Scope',
        '',
        '# ClientId is the object ID of the service principal: who is it?',
        'Get-MgServicePrincipal -ServicePrincipalId <ClientId> |',
        '  Select-Object DisplayName, VerifiedPublisher',
        '',
        'Remove-MgOauth2PermissionGrant -OAuth2PermissionGrantId <Id>',
      ].join('\n'),
    },
    { type: 'heading', text: 'A policy, so that nobody has to be clever' },
    {
      type: 'p',
      text: 'The consent page asks an accounts clerk to judge a software company from its name. Take that decision off their desk. Allow users to accept applications from **verified publishers** with permissions you have classified as low impact, and send every other request to an administrator. In Entra ID this is the built-in policy `microsoft-user-default-low` together with the admin consent workflow. Do not leave out the second half. If a refusal leads nowhere, people find another way, and it usually involves typing a password into the tool. Changing the policy affects only future requests, so review the existing grants as well.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'The order after an account has been taken over',
      text: 'One list, five places: **sessions, second factors, inbox rules and forwarding, delegates, applications**. Look at all five every time, then search the whole organisation for whatever you found. The same application or the same forwarding address is rarely in one account only.',
    },
  ],
  check: [
    {
      question: 'A supplier writes from their usual address, inside a running conversation, that their bank account has changed. SPF, DKIM and DMARC pass. What is the right next step?',
      options: [
        'Pay: a genuine address in a genuine thread is proof enough',
        'Reply and ask for confirmation in writing',
        'Call the number in the signature of the message',
        'Call the number that was in the supplier file before this message',
      ],
      answer: 3,
      explanation: 'If the mailbox has been taken over, the reply goes to the thief, and the signature was written by the thief too. Only a contact detail that is older than the message leads to the real supplier.',
    },
    {
      question: 'Two people approve each payment above EUR 5,000. Both receive the same forwarded e-mail and compare the invoice with it. What is wrong with this control?',
      options: [
        'It is one check done twice: both rely on the message that may be forged',
        'The limit is too low to be useful',
        'Approvals have to be given on paper to count',
        'Nothing, two people are always better than one',
      ],
      answer: 0,
      explanation: 'A second pair of eyes helps only if it looks at something else: the change of the account number in the master data, the record of the call, or the missing order.',
    },
    {
      question: 'After an incident the password was changed. An application with offline access and a mail scope goes on reading at your provider. What ends its access?',
      options: [
        'A longer password',
        'Requiring a passkey at the next sign-in',
        'Removing the grant, and blocking the application for everyone',
        'Waiting until the refresh token has expired after an hour',
      ],
      answer: 2,
      explanation: 'The application lives on the grant. It does not sign in, so password and passkey do not matter to it. The hour applies to the access token; the refresh token lasts much longer.',
    },
    {
      question: 'Why is blocking external forwarding for everyone, without an alert, only half a solution?',
      options: [
        'Blocked mail is delivered later anyway',
        'It breaks forwarding that is wanted, and nobody learns that an intruder has created a rule',
        'Forwarding rules run in the browser and cannot be blocked',
        'It prevents staff from replying to customers',
      ],
      answer: 1,
      explanation: 'The new rule is one of the clearest signs of a taken-over mailbox. Block the forwarding, name the few exceptions, and let every new rule raise an alert.',
    },
  ],
};
