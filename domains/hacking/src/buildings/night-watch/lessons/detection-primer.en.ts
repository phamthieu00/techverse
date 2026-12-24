import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Every step leaves a line somewhere' },
    {
      type: 'p',
      text: 'No defence holds for ever. Sooner or later a password is guessed or a patch comes too late, and then a different question matters: **how long until somebody notices?** An intruder needs time to look around, collect data and carry it away. Each of these steps writes something into a log. Detection is the craft of reading those lines while there is still something left to save.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Event', definition: 'One thing that happened and was written down: a login, a refused connection, a command run with `sudo`.' },
        { term: 'Alert', definition: 'A rule has decided that a person should look at one or more events. Every alert costs somebody\'s attention.' },
        { term: 'False positive', definition: 'An alert about something harmless. The opposite mistake, an attack without an alert, is a **false negative**.' },
        { term: 'SIEM', definition: 'Security information and event management: a central place that collects the logs of all machines, searches them and runs the rules.' },
        { term: 'Persistence', definition: 'Anything an intruder leaves behind in order to come back without breaking in again.' },
        { term: 'Containment', definition: 'Stopping an intrusion from spreading, before the cause has been repaired.' },
      ],
    },
    { type: 'heading', text: 'Which log shows what' },
    {
      type: 'table',
      head: ['Step of the attacker', 'Where it shows', 'What it looks like'],
      rows: [
        ['Port scan', 'Firewall log', 'One address, many ports, a few seconds'],
        ['Guessing passwords', '`/var/log/auth.log` or the log of the login service', 'A long series of failures, and sometimes one success at the end'],
        ['Attacking the web application', 'Access log of the web server', 'Quotes and `../` in parameters, a burst of 4xx and 500 answers, one client walking through the ids'],
        ['Becoming root', '`sudo` lines in `auth.log`, audit log', 'An account that never used `sudo` opens a root shell'],
        ['Preparing the way back', 'Audit log of the admin panel', 'A token, a rule or an account created at an unusual hour'],
        ['Taking data away', 'Flow records of the firewall or proxy', 'A large upload to an address nobody has talked to before'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Three habits that make logs useful',
      text: '**Send a copy to another machine** as each line is written, because an intruder with root can delete local files. **Keep all clocks in sync** and log in one time zone, or the order of events is guesswork. **Never log secrets**: passwords, tokens and session cookies in a log are a gift to whoever reads it next.',
    },
    { type: 'heading', text: 'A rule is a count with a limit' },
    {
      type: 'code',
      title: 'The four decisions in a simple detection rule',
      code: [
        'count      failed logins        (what)',
        'group by   source address       (whose count goes up)',
        'within     10 minutes           (the window)',
        'at least   20                   (the threshold)',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'The grouping matters more than the numbers. In a **brute-force** attack many passwords are tried on one account, so failures per account climb quickly. In a **password spray** one common password is tried on many accounts. Each account sees a single failure, and a rule that counts per account sees nothing at all, however low you set it. Count how many **different accounts** fail from one address, and the spray stands out. An office behind NAT also shares one address, though, so its Monday typos all land in the same count.',
    },
    { type: 'heading', text: 'Why an accurate rule still cries wolf' },
    {
      type: 'p',
      text: 'Suppose a shop has 10,000 logins a day and two of them are malicious. A rule recognises 99% of malicious logins and is wrong about only 1% of the genuine ones. That sounds excellent. Now count the alerts of one day.',
    },
    {
      type: 'table',
      head: ['Logins in one day', 'Rule rings', 'Rule stays quiet'],
      rows: [
        ['2 malicious', 'about 2', 'about 0'],
        ['9,998 genuine', 'about 100', 'about 9,898'],
      ],
    },
    {
      type: 'p',
      text: 'Out of roughly 102 alerts, two are real. **Precision**, the share of alerts that are real, is about 2%. **Recall**, the share of attacks that are noticed, is 99%. The rule is not bad; attacks are simply rare, and 1% of a very large number is still a large number. This is the **base rate** problem. A team that opens a hundred harmless alerts a day soon stops opening them, and that is called alert fatigue.',
    },
    {
      type: 'list',
      items: [
        '**Combine signals.** Many failures are common. Many failures followed by a success from the same address are rare, and worth waking up for.',
        '**Repair the source of the noise.** A backup job with an old password fails every five minutes. Fix the job instead of teaching the rule to ignore it.',
        '**Separate urgent from interesting.** Page a person only if something must be done now. Everything else becomes a ticket for the morning.',
        '**Write down what to do.** A useful alert names the account, the address and the machine, and says what to check first.',
      ],
    },
    { type: 'heading', text: 'ATT&CK: a map of what intruders do' },
    {
      type: 'p',
      text: 'MITRE ATT&CK is a public catalogue of behaviour seen in real intrusions. **Tactics** are the goals, such as Initial Access, Persistence or Exfiltration. **Techniques** are the ways to reach them, each with a number: `T1110` is Brute Force, and `T1110.003` is Password Spraying. Use it as a map and mark the techniques your logs and rules would notice. The blank areas tell you what to work on next. It is not a checklist to complete, because nobody covers everything.',
    },
    { type: 'heading', text: 'When the alarm is real' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Prepare**, long before anything happens: who is called, who may switch off the shop, where the backups and the logs are.',
        '**Detect and analyse.** Is it real, which machines and accounts are involved, and when did it start? Write down every step with the time.',
        '**Contain.** Disable the account, end its sessions, isolate the machine from the network. This stops the damage and repairs nothing yet.',
        '**Eradicate and recover.** Remove everything the intruder left, close the hole they came in by, restore from a backup made before the intrusion, and watch closely for a while.',
        '**Learn.** Discuss what happened without looking for someone to blame, and change one or two things that would have helped.',
      ],
    },
    {
      type: 'p',
      text: 'This order follows the incident response cycle of NIST SP 800-61 Revision 2. Revision 3, from 2025, describes the same work along the functions of the NIST Cybersecurity Framework 2.0. In practice you go round more than once: while cleaning up you find another machine, and you are back at analysis.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Do not pull the plug first',
      text: 'Running processes, open connections and the contents of memory disappear when a machine is switched off. Disconnect it from the network, leave it running, and collect the most short-lived data first: memory and connections, then the disk. RFC 3227 calls this the order of volatility. Work on copies, and note who took what and when.',
    },
    { type: 'heading', text: 'Thrown out is not the same as gone' },
    {
      type: 'p',
      text: 'Changing a stolen password closes one door. An intruder who has been inside for a while has usually prepared others, and most of them look like ordinary settings. So define the **intrusion window**, from the first foreign access to the moment it was cut off, and review everything that was created or changed in it.',
    },
    {
      type: 'table',
      head: ['Left behind', 'Why a new password does not help', 'Where to look'],
      rows: [
        ['API token or connected app (OAuth)', 'It is accepted without a login', 'List of tokens and connected apps, with creation dates'],
        ['Webhook or mail forwarding rule', 'The system itself sends the data out', 'Settings for integrations and mail rules'],
        ['Additional account or SSH key', 'It has its own credentials', 'User list, `authorized_keys`'],
        ['Scheduled job', 'It runs on the machine without anyone logging in', 'cron tables, systemd timers'],
      ],
    },
  ],
  check: [
    {
      question: 'Of 10,000 logins a day, 2 are malicious. A rule notices 99% of malicious logins and wrongly flags 1% of genuine ones. An alert rings. How likely is it to be real?',
      options: ['About 99%', 'About 50%', 'About 2%', 'It cannot be estimated'],
      answer: 2,
      explanation: 'About 2 real alerts stand next to about 100 false ones, so roughly 2 in 102 are real. The rarer the attack, the more the false positives dominate, even with an accurate rule.',
    },
    {
      question: 'Somebody tries one common password on 200 accounts from a single address, once per account. Which rule notices it?',
      options: [
        'Failed logins per account, threshold 5',
        'Different accounts that failed, per source address',
        'Failed logins per account, with a longer window',
        'Successful logins per account',
      ],
      answer: 1,
      explanation: 'Every account sees only one failure, so nothing that counts per account can reach a threshold, whatever the window. Grouped by address, 200 different accounts are impossible to miss.',
    },
    {
      question: 'An intruder with root deletes the log files on the server. What preserves the evidence?',
      options: [
        'Each line was copied to another machine as it was written',
        'The log files were readable by root only',
        'The logs were compressed every night',
        'The log level was set to debug',
      ],
      answer: 0,
      explanation: 'Root can change or delete everything on that machine, whatever the file permissions say. Only a copy the intruder cannot reach survives.',
    },
    {
      question: 'An intruder is active on a server right now. What is a good first step?',
      options: [
        'Switch the server off and reinstall it',
        'Delete the files the intruder has created',
        'Wait until it is clear what they are looking for',
        'Isolate it from the network and leave it running to secure memory and connections',
      ],
      answer: 3,
      explanation: 'Isolation stops the damage and keeps the short-lived evidence. Switching off destroys the contents of memory, and deleting files destroys traces before you know how the intruder got in.',
    },
    {
      question: 'A stolen password was in use for three days and has now been reset. What still has to be reviewed?',
      options: [
        'Nothing, because the password no longer works',
        'Everything the account created or changed in those three days',
        'Only the address the intruder came from',
        'Only whether the new password is long enough',
      ],
      answer: 1,
      explanation: 'Tokens, webhooks, forwarding rules, keys and jobs keep working after a password change. The intrusion window tells you which of them to question.',
    },
  ],
};
