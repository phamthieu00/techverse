import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The second half of a break-in' },
    {
      type: 'p',
      text: 'An intruder rarely arrives as root. They arrive as `www-data` through a web form, or as an employee through a guessed password. What they want next is **privilege escalation**: turning a small account into a powerful one. On Linux this seldom takes a clever exploit. It takes a look around for something an administrator once set up to save time.',
    },
    {
      type: 'p',
      text: 'All of these findings have the same shape: **something that runs as root can be influenced by someone who is not root.** Keep that sentence in mind and you can find the paths nobody has listed yet, and judge whether a repair really removes one.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Where to practise',
      text: 'Use your own machine, the Hacker Room of this island, or a server whose owner agreed in writing. In a real test, stop at the proof: run `id`, note the time, and report. Do not read other people\'s data to make the point.',
    },
    { type: 'heading', text: 'The five steps' },
    {
      type: 'stack',
      title: 'In the order an intruder usually tries them',
      layers: [
        { label: '1. sudo rules', detail: 'What may this account run as root? One command answers it.', tone: 'primary' },
        { label: '2. SUID programs and capabilities', detail: 'Which files run with more rights than their caller?', tone: 'primary' },
        { label: '3. Scheduled jobs', detail: 'What does root run by itself, and who can change it?', tone: 'primary' },
        { label: '4. Groups', detail: 'docker, lxd and disk are root under another name.', tone: 'primary' },
        { label: '5. Secrets left in files', detail: 'Passwords in scripts, backups, shell history and configuration.', tone: 'primary' },
      ],
    },
    {
      type: 'code',
      title: 'The first two minutes on a new machine',
      code: [
        'id                                          # which groups am I in?',
        'sudo -l                                     # what may I run as root?',
        'find / -perm -4000 -type f 2>/dev/null      # SUID programs',
        'getcap -r / 2>/dev/null                     # programs with capabilities',
        'cat /etc/crontab /etc/cron.d/*              # what does root run, and when?',
        'systemctl list-timers                       # the same for systemd',
        'grep -rn "password" /srv /opt 2>/dev/null   # secrets that were left behind',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Run the same commands on your own servers, before somebody else does. Each one takes seconds, and none of them needs root.',
    },
    { type: 'heading', text: 'sudo: a rule allows a program, not a purpose' },
    {
      type: 'p',
      text: 'The rule `NOPASSWD: /usr/bin/vim /etc/nginx/nginx.conf` was written to let someone edit one file. But vim can run `:!sh`, and that shell belongs to root. sudo checks the command line and then steps aside. What the program does afterwards is out of its hands. The public list **GTFOBins** records which ordinary programs offer such a way out.',
    },
    {
      type: 'table',
      head: ['Kind of program', 'The way out', 'What to grant instead'],
      rows: [
        ['Editors: `vim`, `nano`', 'Start a shell, or write any file', '`sudoedit` for that one file: the editor runs as the user'],
        ['Pagers: `less`, `more`, `man`', '`!sh`', 'Read access through a group'],
        ['Tools that open a pager: `journalctl`, `systemctl status`, `git`', 'The pager they start', '`--no-pager` as part of the rule, or the group `systemd-journal`'],
        ['Tools that run other programs: `find -exec`, `awk`, `tar`, `env`', 'An option built in for exactly that', 'A small root-owned script that does the one job'],
        ['Tools that copy or write: `cp`, `tee`, `chown`', 'Replace `/etc/sudoers` or a system file', 'A script with fixed paths'],
      ],
    },
    {
      type: 'p',
      text: 'The second trap is the **wildcard**. sudo joins all arguments with spaces and compares the result as one string, so `*` matches spaces and slashes too. `/usr/bin/cat /var/log/app/*` also permits `cat /var/log/app/x /etc/shadow`. Write the arguments out in full. If one of them has to vary, sudo 1.9.10 and later accept a regular expression between `^` and `$`. To allow no arguments at all, write `""`.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'The environment counts as well',
      text: 'sudo clears the environment (`env_reset`) and sets its own PATH (`secure_path`). Leave both on. A single `env_keep += "LD_PRELOAD"` makes every rule in the file a root shell, because the loader puts the caller\'s library into the process before the program starts.',
    },
    { type: 'heading', text: 'SUID, schedules and groups' },
    {
      type: 'terms',
      items: [
        { term: 'SUID program', definition: 'Runs with the identity of the file\'s owner, whoever starts it, in an environment the caller controls. A home-made one that calls `tar` without a path runs whichever `tar` the caller puts first in PATH.' },
        { term: 'Capability', definition: 'One slice of root\'s power attached to a file, such as `cap_net_bind_service`. Better than SUID when the slice is narrow. `cap_setuid`, `cap_dac_override` and `cap_sys_admin` are as good as root.' },
        { term: 'Scheduled job', definition: 'A cron entry or timer that runs as root. The question is who can write the script, the directory it is in, and every file the script reads or calls. A script with mode 777 is the classic case; one that a group may write is the common one.' },
        { term: 'Group equal to root', definition: 'Members of `docker` or `lxd` can have a root daemon mount the whole disk. Members of `disk` can read the raw device. sudo is not involved, so it does not appear in any sudoers review.' },
      ],
    },
    { type: 'heading', text: 'Removing the steps' },
    {
      type: 'table',
      head: ['Step', 'Repair', 'How to check it'],
      rows: [
        ['sudo rule', 'Exact command, exact arguments, no editors or pagers', '`sudo -l -U <account>`, then look up every program on GTFOBins'],
        ['SUID file', 'Remove the bit, use a full path, go through sudo', 'Compare the `find` list with that of a fresh installation'],
        ['Scheduled job', 'Script and directory owned by root, writable by nobody else', '`ls -ld` on each part of the path'],
        ['Group', 'Take people out, end their sessions, grant the one action they need', '`getent group docker lxd disk`'],
        ['Secrets', 'Move them to a vault or a root-only file, and change them', 'A secret scanner over `/srv`, `/opt` and the home directories'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Keep the job alive',
      text: 'Every one of these paths was once a solution to a real problem. If you only take it away, it will be back next week, usually wider than before. Ask what the account has to do, grant exactly that, and write down why. And install updates: a kernel or sudo with a known hole makes all of this unnecessary.',
    },
  ],
  check: [
    {
      question: 'A rule reads "support ALL=(root) NOPASSWD: /usr/bin/less /var/log/app.log". What can the account do?',
      options: [
        'Only read that one log file',
        'Read any file in /var/log',
        'Open a root shell from inside less',
        'Nothing without the root password',
      ],
      answer: 2,
      explanation: 'sudo checks the command line, and this one matches. After that less runs as root, and `!sh` starts a shell with the same identity. Giving the team a group that may read the file needs no root at all.',
    },
    {
      question: 'Why does the rule "/usr/bin/cat /var/log/app/*" allow /etc/shadow to be read?',
      options: [
        'Because * also matches a space followed by a second file name',
        'Because cat ignores permissions',
        'Because /var/log is readable by everyone',
        'Because NOPASSWD switches off the check',
      ],
      answer: 0,
      explanation: 'All arguments are joined into one string before matching, and in that string `*` stands for anything, including spaces and slashes. `cat /var/log/app/x /etc/shadow` fits the pattern.',
    },
    {
      question: 'A script run by root every night has mode 755 and belongs to root. Its directory has mode 775 and the group staff. Is that safe?',
      options: [
        'Yes, only the mode of the script matters',
        'Yes, as long as staff cannot read the script',
        'No, because cron ignores file modes',
        'No, a member of staff can put another file in its place',
      ],
      answer: 3,
      explanation: 'Replacing or renaming a file requires write access to the directory, not to the file. The script and every directory above it must be writable by root only.',
    },
    {
      question: 'Which of these accounts is, in effect, root?',
      options: [
        'A member of adm, which may read many logs',
        'A member of docker, with no sudo rule at all',
        'An account that may run "sudo systemctl restart shop.service" and nothing else',
        'An account with the shell /usr/sbin/nologin',
      ],
      answer: 1,
      explanation: 'The Docker daemon runs as root and mounts whatever it is asked to, including the whole disk. `adm` shows an intruder useful information but gives no control, and a fixed restart command leaves no way out.',
    },
    {
      question: 'You find an over-broad sudo rule that the build server uses every day. What is the best repair?',
      options: [
        'Delete the rule at once and wait for complaints',
        'Keep the rule and ask for a password',
        'Find out which commands are really needed and allow exactly those, with fixed arguments',
        'Add NOEXEC to it, which solves every case',
      ],
      answer: 2,
      explanation: 'A password does not help when the account itself has been taken over, and `NOEXEC` does not stop programs that write files or ask another service to do the work, as `systemctl enable` does. A rule that covers the real job, and only that, lasts.',
    },
  ],
};
