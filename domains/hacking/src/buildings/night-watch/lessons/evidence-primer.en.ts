import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'After the alarm come the questions' },
    {
      type: 'p',
      text: 'The first lesson here was about noticing an intruder. This one is about the days afterwards, when everybody asks the same things. How did they get in? Since when? What did they take? Are they gone? Whoever reinstalls the server first and asks later will never know, and may restore a backup in which the intruder is already sitting. The craft that answers these questions is **digital forensics**. A small team needs only a modest part of it: collect in the right order, keep proof that nothing was changed, and put all sources on one clock.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Evidence', definition: 'Anything that supports or refutes a statement about what happened: a log line, a memory image, a file, a firewall record.' },
        { term: 'Order of volatility', definition: 'The rule to collect first what disappears first.' },
        { term: 'Chain of custody', definition: 'A complete record of who held a piece of evidence, when, and what they did with it.' },
        { term: 'Timeline', definition: 'All events from all sources in one list, sorted by corrected time.' },
        { term: 'Clock skew', definition: 'The difference between the clock of a machine and true time. If it grows over time, that is drift.' },
      ],
    },
    { type: 'heading', text: 'Collect what disappears first' },
    {
      type: 'table',
      head: ['Evidence', 'How long it lasts', 'What only it can tell you'],
      rows: [
        ['Open connections, process list', 'Seconds to minutes', 'Whom the machine is talking to right now, and which program does it'],
        ['Memory', 'Until the power goes off', 'Programs that were never on disk, keys, commands typed into a shell'],
        ['Temporary file systems such as `/tmp` or `/dev/shm`', 'Often until the next restart', 'Tools and archives put down for a moment'],
        ['Disk', 'Until it is overwritten, deleted files included', 'What was installed, changed and removed'],
        ['Logs on other machines', 'Until the retention period ends', 'The story as told by somebody the intruder could not reach'],
        ['Backups', 'Months', 'When a file was still clean'],
      ],
    },
    {
      type: 'p',
      text: 'RFC 3227 describes this order and adds two warnings that are easy to forget. Do not shut the machine down before you have finished collecting. And **do not trust the programs on it**: an intruder with root may have replaced `ps` and `ls`, so bring your own tools and write the results to another machine, not to the disk you are examining. In a cloud or on virtual machines it is easier, because a snapshot of the disk, and often of the memory, can be taken from outside, where the intruder has no say.',
    },
    {
      type: 'code',
      title: 'The first minutes on an isolated Linux server (results go to the evidence host)',
      code: [
        '# note the time here and on a trusted clock before anything else',
        "$ date -u +%FT%TZ; ssh evidence.shop.example 'date -u +%FT%TZ'",
        '2026-11-03T03:04:10Z',
        '2026-11-03T03:04:12Z',
        '',
        '# trusted copies of the tools, mounted read-only',
        '$ /mnt/tools/ss -tupan | ssh evidence.shop.example "cat > case-0117/ss.txt"',
        '$ /mnt/tools/ps -eo pid,ppid,user,lstart,cmd | ssh evidence.shop.example "cat > case-0117/ps.txt"',
        '$ /mnt/tools/ls -l /proc/*/exe 2>/dev/null | grep deleted',
        'lrwxrwxrwx 1 root root 0 Nov  3 03:01 /proc/4418/exe -> /dev/shm/.k (deleted)',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'The last line shows why the order matters. A program is running whose file has already been deleted, and it was never on the disk at all. As long as the process lives, its content can still be copied from `/proc/4418/exe`. After a restart nobody would even know it had existed.',
    },
    { type: 'heading', text: 'Isolate, but do not switch off' },
    {
      type: 'p',
      text: 'Cut the machine off at the switch or with a security group, and leave open only the way to the evidence host. Do it from **outside**: a firewall rule on the machine itself can be removed by whoever is root there. Decide beforehand who may do it, because at three in the morning that question takes longest. Then the business wants its server back, and that is fair. Agree on a time, take a snapshot, and rebuild on **new** storage while the old disk is kept. A rebuilt machine that receives the old passwords and the old hole will be visited again, so repair the way in first.',
    },
    { type: 'heading', text: 'Hashes and the chain of custody' },
    {
      type: 'code',
      title: 'Freeze first, look later',
      code: [
        '$ sha256sum shop-disk.img | tee shop-disk.img.sha256',
        '8d1f5c0e…b41a  shop-disk.img',
        '$ chmod 0440 shop-disk.img            # and mount read-only from now on',
        '',
        '# case-0117/custody.txt, kept somewhere the analysts cannot write',
        '2026-11-03T03:52Z  T. Ha     took snapshot of shop, imaged it, hash 8d1f5c0e…b41a',
        '2026-11-03T04:10Z  T. Ha     copied to evidence.shop.example, hash verified by L. Vo',
        '2026-11-04T08:30Z  L. Vo     working copy made for analysis, original locked',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'A **hash** proves that a file is still the one from that night. It proves nothing about the time before it was calculated, so do it at once, and keep it where nobody who works with the evidence can change it. A hash stored next to the file protects against accidents but not against people. Work only on copies. If there is any chance that the matter goes to court, to the police or to an insurer, talk to the legal department before you start: the rules differ from country to country.',
    },
    { type: 'heading', text: 'One timeline from many logs' },
    {
      type: 'p',
      text: 'No single log tells the story. The VPN knows the public address, the server knows the account, the database knows the query. Together they form a chain, but only if their times can be compared. Classic syslog lines look like `Nov  3 02:31:07`. RFC 3164 defines them that way: local time, with **no year and no zone**. RFC 5424 and most JSON logs use a full timestamp such as `2026-11-03T02:31:07Z`. For each source you need two answers, and the second one is forgotten most often:',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**In which zone does it write?** Look at the configuration, not at the lines. Applications often use the zone of the process or container, not that of the machine. Where clocks change in summer, one hour of the year happens twice and another does not exist.',
        '**How wrong is its clock?** Look for an event that a trusted source has recorded as well: a login that both ends log, a scheduled job, a request with an id. The difference, after the zone, is the error. Check it at the beginning and at the end of the period, because a clock can drift or be corrected in between.',
      ],
    },
    {
      type: 'table',
      head: ['Source', 'Prints', 'Zone', 'Clock error', 'Corrected (UTC)'],
      rows: [
        ['Shop server', '`02:14:30`', 'UTC', '0', '**02:14:30**'],
        ['VPN gateway', '`09:10:04`', 'UTC+7', '0', '**02:10:04**'],
        ['Database', '`01:59:41`', 'UTC', '26 min slow', '**02:25:41**'],
      ],
    },
    {
      type: 'p',
      text: 'Merged as printed, this table says that the data left the database before anybody had logged in. **An effect before its cause is nearly always a clock**, not a second intruder. The same mistake can also point at a person: addresses from a VPN or DHCP pool change owner within minutes, so an address without an exact time names nobody. The challenge in this building starts there. In the timeline, keep the original line next to the corrected time and write down each correction, so that somebody else can repeat your calculation.',
    },
    { type: 'heading', text: 'Which times can be forged' },
    {
      type: 'table',
      head: ['Timestamp', 'Who can set it', 'What it is worth'],
      rows: [
        ['`mtime` and `atime` of a file', 'The owner, with `touch` or one system call', 'A claim. Many archive tools restore an old `mtime` quite innocently'],
        ['`ctime` of a file', 'No system call sets it. The kernel uses the present time at each change of content or metadata', 'Good. Root can still move the clock or write to the raw disk'],
        ['Lines in a local log', 'Anybody who is root', 'Good until the moment somebody became root'],
        ['Time of arrival at the log server', 'Only whoever controls the log server', 'Very good: a different machine and a different clock'],
        ['Records of others: provider, firewall, mail server', 'Nobody in your house', 'Very good, and often deleted after a few weeks. Ask at once'],
      ],
    },
    {
      type: 'p',
      text: 'A file whose `ctime` is much younger than its `mtime` is not proof of anything, since a package installation looks the same. It is a reason to look closer, above all if that `ctime` lies within the intrusion window. In a container or on a restored backup, remember that copying gives every file a new `ctime`.',
    },
    { type: 'heading', text: 'Silence is evidence too' },
    {
      type: 'p',
      text: 'Whoever deletes log lines usually deletes too much. A health check that logs in every five minutes, a cron job, a time server that answers every quarter of an hour: these are the pulse of a machine. If the pulse stops from 02:10 to 02:45 and nobody restarted anything, you know neither who nor what, but you know **when**. Look at that window on all the machines the intruder did not control. Compare what the server still has with what the log server received. The difference is a list of the lines that somebody wanted gone. Alert on it as well: a source that falls silent deserves a page, not only one that shouts. Windows even records when its security log is cleared, as event 1102.',
    },
    { type: 'heading', text: 'Decided long before the alarm' },
    {
      type: 'list',
      items: [
        '**Send logs away as they are written**, to a machine with other administrators, where sources may add lines but not change or delete them.',
        '**Keep them long enough.** Intruders are often found only after weeks or months, so thirty days may not reach back to the first login. A common compromise is a few weeks that can be searched quickly and a longer archive on cheap storage.',
        '**But not for ever.** Logs contain addresses and names, so data protection law applies to them. Fix a period with a reason, and really delete after it. A hold for a running investigation is an exception that is written down.',
        '**One time.** NTP everywhere, UTC in every log, timestamps with a zone. Raise an alert if a machine loses its time server.',
        '**Practise.** Once a year, take a snapshot of a test server, hash it and build a timeline from three logs. You will find out that nobody has access to the firewall log while it is still harmless.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Write down facts, and mark guesses as guesses',
      text: '"At 02:31:07 UTC the account `maint` exported the customer list from 10.8.0.14" is a fact with a source. "The contractor stole our data" is a conclusion, and probably a wrong one, because the account was used and not necessarily its owner. Reports get forwarded. Name accounts, not people, until somebody has spoken with the people.',
    },
  ],
  check: [
    {
      question: 'A server has been taken over and must be reinstalled in two hours. It is already cut off from the network. What do you collect first?',
      options: ['The complete disk, because it holds the most data', 'The configuration files, because they are needed for the new installation', 'The list of open connections and processes, then the memory', 'The logs from last month, before they expire'],
      answer: 2,
      explanation: 'Connections and processes last only minutes, and memory ends with the power. The disk waits. If the storage can take a snapshot, that is done in moments and imaged later.',
    },
    {
      question: 'After converting all time zones, the database log still shows the export 26 minutes before the first login. What is the most likely explanation?',
      options: ['The clock of the database is slow', 'A second intruder was already inside', 'The login log was forged', 'The database writes in local time'],
      answer: 0,
      explanation: 'Zones differ by whole hours, or by 30 or 45 minutes in a few places. An odd difference points to a clock error. Measure it with an event that a trusted source recorded too, then correct the lines.',
    },
    {
      question: 'Which of these times is hardest for somebody with root on the server to forge?',
      options: ['The mtime of a file on the server', 'The time in a line of /var/log/auth.log', 'The atime of a file on the server', 'The time at which a line arrived at the separate log server'],
      answer: 3,
      explanation: 'It was written by another machine with its own clock and its own administrators. Everything on the server itself is within reach of root, although ctime takes noticeably more effort than mtime.',
    },
    {
      question: 'The local log has no lines between 02:10 and 02:45, not even those of the health check that runs every five minutes. What does that tell you?',
      options: ['Nothing happened in that time', 'When to look, on machines the intruder did not control', 'That the health check is broken and can be ignored', 'Who the intruder was'],
      answer: 1,
      explanation: 'The missing pulse shows that lines were removed or logging was stopped. It gives you a window, and the log server, the firewall and the VPN can fill it.',
    },
  ],
};
