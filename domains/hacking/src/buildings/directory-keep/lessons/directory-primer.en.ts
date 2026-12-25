import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The server that knows everybody' },
    {
      type: 'p',
      text: 'Most companies with Windows PCs run **Active Directory**: a directory of all users, computers, groups and services. The servers that hold it are the **domain controllers**. Every PC in the domain trusts them, so whoever controls them controls every PC, every file server and every mailbox that signs in through them. Attackers rarely go there directly. They start with one PC and an ordinary account and look for the next account that can do a little more. This lesson follows that way, in outline and without tools, and closes it at each step.',
    },
    { type: 'heading', text: 'Two kinds of tickets' },
    {
      type: 'terms',
      items: [
        { term: 'Kerberos', definition: 'The sign-in protocol of the domain. Instead of sending a password to every server, a user shows tickets that a domain controller has issued.' },
        { term: 'TGT (ticket-granting ticket)', definition: 'The result of signing in. It proves to the domain controllers who you are, and only they can read it. With it you ask for all other tickets.' },
        { term: 'Service ticket', definition: 'Proves who you are to **one** service. It is encrypted with a key of the account that runs this service.' },
        { term: 'SPN (service principal name)', definition: 'The name under which a service is found, such as `HTTP/reports.corp.paperboat.example`. An SPN is attached to an account. That makes the account a service account.' },
      ],
    },
    {
      type: 'sequence',
      title: 'One sign-in, one service',
      actors: ['Linh’s PC', 'Domain controller', 'Report server'],
      messages: [
        { from: 0, to: 1, label: 'I am linh', note: 'Proof: the time, encrypted with a key made from her password' },
        { from: 1, to: 0, label: 'TGT', note: 'Recorded as event 4768' },
        { from: 0, to: 1, label: 'TGT, and a request for HTTP/reports' },
        { from: 1, to: 0, label: 'Service ticket', note: 'Encrypted with the key of svc-report. Event 4769' },
        { from: 0, to: 2, label: 'Service ticket', note: 'The server opens it with its own key and reads her name and groups' },
      ],
    },
    {
      type: 'p',
      text: 'Two details matter for security. First, in the fourth message the domain controller does **not check whether Linh may use the service**. That is left to the service. So every account in the domain can get a ticket to every service. Second, that ticket is encrypted with a key **made from the password of the service account**. Put together: any user can obtain something that was locked with somebody else’s password.',
    },
    { type: 'heading', text: 'Service accounts: guessing where nobody watches' },
    {
      type: 'p',
      text: 'This is what **Kerberoasting** uses. The intruder requests service tickets in the normal way, takes them to a machine of their own and tries passwords until one opens a ticket. The account is never locked and no failed sign-in is logged, because the domain does not take part in the guessing. So everything depends on two things: how good the password is, and how expensive one try is. With **RC4** the key is a single fast hash of the password, without salt. With **AES** the key is derived with PBKDF2, 4,096 rounds by default, with the account name as salt. That makes each try thousands of times more expensive. It delays the discovery of a weak password. It does not make the password strong.',
    },
    {
      type: 'table',
      head: ['Password of the service account', 'What becomes of the guessing', 'When to use it'],
      rows: [
        ['Chosen by a person, never changed', 'Often succeeds, with RC4 very quickly', 'Never. These accounts tend to be old and to have many rights'],
        ['Random, 25 characters or more', 'Hopeless, even with RC4', 'Software that needs a password typed in'],
        ['**gMSA** (group managed service account)', 'Hopeless. The domain computes the password and changes it, every 30 days by default. Only the named servers can fetch it', 'The first choice for services on Windows Server 2012 or later'],
        ['**dMSA** (delegated managed service account)', 'As with a gMSA, and made to replace an existing service account', 'If the domain has a Windows Server 2025 domain controller and every machine that runs the service supports dMSA'],
      ],
    },
    { type: 'heading', text: 'From one PC to all of them' },
    {
      type: 'p',
      text: 'The second way needs no domain account at all. Many companies install PCs from one image, and with it goes **the same local administrator password** onto each of them. Whoever is administrator on one PC can read the stored hash of that password, and the older NTLM protocol accepts the hash in place of the password. This is called **pass the hash**, and moving from machine to machine is **lateral movement**. The answer is **Windows LAPS**: each machine sets its own random password, stores it in Active Directory or in Entra ID, and replaces it, by default after 30 days and also 24 hours after it was used. It has been part of Windows since the updates of April 2023, but it is off until a policy turns it on. The older Microsoft LAPS, a separate download, is deprecated. Decide carefully who may read the stored passwords, and check that they are really encrypted in Active Directory: the setting is on by default, but it needs domain functional level 2016.',
    },
    { type: 'heading', text: 'Rights nobody remembers granting' },
    {
      type: 'list',
      items: [
        '**Groups inside groups.** The members of Domain Admins are easy to list. Harder to see is the help desk group that was put into another group, which may reset the password of an administrator. Whoever can reset a password, change a group or edit a policy for an administrator is one too. Review such chains, not just the top group.',
        '**Service accounts in Domain Admins.** Some installation guide asked for it. Now one guessed password opens the domain. Find out what the service really does, and grant that.',
        '**Unconstrained delegation.** Delegation lets a service act for its visitor, for example a web page that reads files in the visitor’s name. In the oldest form, the visitor’s TGT is handed to the server, which can then be that visitor **anywhere**. Remove it, except on domain controllers, where it belongs.',
        '**Constrained delegation.** A domain administrator lists the services the front end may contact in the visitor’s name. Much better, but the front end is as valuable as what is on that list.',
        '**Resource-based constrained delegation.** Here the **back end** says which front ends it accepts. Its owner can set this up alone, so watch who may change that attribute.',
      ],
    },
    { type: 'heading', text: 'Tiers: keep strong accounts away from weak machines' },
    {
      type: 'stack',
      title: 'Who may sign in where',
      layers: [
        { label: 'Tier 0: the identities', detail: 'Domain controllers, certificate and sync servers, backups of them. Administered only from dedicated workstations', tone: 'warn' },
        { label: 'Tier 1: servers and applications', detail: 'Server administrators with an account of their own. It cannot sign in to a PC or to tier 0', tone: 'accent' },
        { label: 'Tier 2: PCs and users', detail: 'Help desk accounts. Administrator on PCs, nothing above', tone: 'primary' },
      ],
    },
    {
      type: 'p',
      text: 'When an administrator signs in to a PC, usable credentials remain in its memory for as long as the session lasts. An intruder who holds the PC only has to wait, or to cause a problem that makes somebody come and look. A second account does not help if it is used on the same PC. **Tiering** therefore sets a rule that Windows enforces with sign-in restrictions: a higher account never signs in to a lower machine. Microsoft’s current model has more parts, called the enterprise access model, but the purpose is the same: control of a lower level must not lead to a higher one. In addition, put administrators into the group **Protected Users**. Its members cannot use NTLM or RC4, cannot be delegated, leave no cached sign-in on the PC, and their TGT ends after four hours. Test it with a few accounts first, because an administrator without AES keys is locked out. Never add service accounts or computers.',
    },
    { type: 'heading', text: 'RC4: the state of things in 2026' },
    {
      type: 'table',
      head: ['Date', 'What changed on domain controllers'],
      rows: [
        ['November 2022', 'Session keys use AES by default. Tickets for many service accounts could still be RC4'],
        ['Windows Server 2025', 'Domain controllers of this version no longer issue RC4 TGTs'],
        ['January 2026', 'Updates for CVE-2026-20833 add warnings to the System log, source Kdcsvc, for accounts that will have trouble'],
        ['April 2026', 'Accounts without a setting of their own are treated as **AES only**. A registry value can still undo this'],
        ['July 2026', 'That registry value is no longer read. RC4 remains possible only where somebody permits it explicitly'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'A setting is not a key',
      text: 'What an account permits is in the attribute `msDS-SupportedEncryptionTypes`: `0x18` means AES only, `0x1C` means AES and RC4. But AES keys are created only **when a password is set**. An account whose password is older than AES support in the domain has just the RC4 key, and every request for it is now refused with `0xE`. The repair is a new password, not permission for RC4. If a device really knows nothing but RC4, permit it on that **one** account, with a long random password and an end date. Changing the default for the domain exposes all accounts at once.',
    },
    { type: 'heading', text: 'What the log shows' },
    {
      type: 'table',
      head: ['Event', 'Meaning', 'Look closer when'],
      rows: [
        ['4769', 'A service ticket was requested (domain controller)', 'the ticket encryption type is `0x17` (RC4), or one account asks for many services within seconds'],
        ['4768, 4771', 'A TGT was requested; the proof of the password failed', 'one address fails for many accounts'],
        ['4624, 4625', 'A sign-in succeeded or failed (on the machine concerned). Type 3: over the network, type 10: remote desktop', 'the same local account signs in from PC to PC, or a tier 0 account appears on a PC'],
        ['4672', 'The new session has administrator rights', 'the account is a service account or the machine is a PC'],
        ['4728, 4732, 4756', 'A member was added to a global, local or universal security group', 'the group has administrator rights. This should always alert somebody'],
        ['4724, 4738', 'A password reset was attempted; an account was changed', 'it concerns an administrator or a service account'],
        ['1102', 'The Security log was cleared', 'always'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Where to start',
      text: 'Four things bring the most in the first weeks: turn on LAPS, take service accounts out of Domain Admins, give the remaining ones long random passwords or make them gMSAs, and stop administrators from signing in to ordinary PCs. Then set a trap: create an account with an SPN that no real program uses, with a long random password. Nobody has a reason to request a ticket for it, so a single event 4769 with its name is worth a phone call. Send the logs of the domain controllers to another machine, as the Night Watch teaches.',
    },
  ],
  check: [
    {
      question: 'Why does Kerberoasting not lock the attacked service account?',
      options: ['Service accounts are exempt from lockout', 'The intruder tries only a few passwords per hour', 'The passwords are tried on the ticket, on a machine outside the domain', 'The domain controller accepts any password for a ticket request'],
      answer: 2,
      explanation: 'The only contact with the domain is an ordinary ticket request. After that the ticket is a file, and every guess is checked against that file. Lockout counts failed sign-ins, and there are none.',
    },
    {
      question: 'A domain now issues only AES tickets. The password of svc-report is still Paperboat2019!. How do you judge that?',
      options: ['Each guess has become more expensive, but this password can still be found. It needs a random one or a gMSA', 'It is solved, because AES cannot be broken', 'Nothing has changed, because the ticket can still be requested', 'It is worse than before, because AES tickets last longer'],
      answer: 0,
      explanation: 'Nobody breaks AES here, they guess the password from which the key is made. A company name, a year and an exclamation mark come early in any list.',
    },
    {
      question: 'Administrators have a separate account for administration and use it to help users at their PCs. What is still missing?',
      options: ['A longer password for the second account', 'Membership of the second account in Protected Users, which makes any PC safe', 'LAPS for the second account', 'The rule that this account never signs in to PCs. For that work there is a help desk account that is powerful only there'],
      answer: 3,
      explanation: 'What counts is where the credentials are used. During the session they are on the PC, whoever controls it. Protected Users reduces what is left behind, but does not make a foreign machine trustworthy.',
    },
    {
      question: 'After an update, requests for one old service fail with 0xE. The account has no encryption setting, and its password dates from 2006. What helps?',
      options: ['Set the attribute to 0x18, so that AES is used', 'Set a new password, so that AES keys are created', 'Permit RC4 as the default for the whole domain', 'Add the account to Protected Users'],
      answer: 1,
      explanation: 'The directory holds only an RC4 key for this account. An attribute permits types but creates no keys. Changing the domain default would work and expose every other account.',
    },
  ],
};
