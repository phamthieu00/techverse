import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The same commands, two different stories' },
    {
      type: 'p',
      text: 'In this room you will read somebody else’s sessions, crack a password and become root on a server that is not yours. Outside, each of these is a crime. What turns it into work is an agreement that was signed **before** the first packet. Testers call it the rules of engagement.',
    },
    {
      type: 'table',
      head: ['The agreement says', 'Why it matters'],
      rows: [
        ['**Who** gives permission', 'Only the owner can. An employee who says “go ahead” in a chat is usually not enough, and neither is a hosting customer for the provider’s network.'],
        ['**What** may be tested', 'Address ranges and host names. Everything else is off limits, even when it is one hop away.'],
        ['**How**, and what is forbidden', 'Denial of service, changing data and tricking employees are normally excluded unless they are asked for.'],
        ['**When**, and whom to call', 'If a server falls over at three in the morning, somebody has to know that it was you.'],
        ['**What happens to the data**', 'You will see personal data. Take the least that proves the point, keep it encrypted, delete it afterwards.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Without permission there is no “just testing”',
      text: 'Good intentions do not make access lawful, and neither does an unlocked door. If you stumble on a flaw in a system you were not asked to test, stop there. Many organisations publish how to report one: look for `/.well-known/security.txt` or a disclosure policy. Practise on your own machines and on labs like this one.',
    },
    { type: 'heading', text: 'What a test looks like' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Scope.** Read it, twice.',
        '**Reconnaissance.** What is there, and what answers that should not?',
        '**Exploitation.** Prove one way in, and stop when it is proven.',
        '**Report.** Evidence, consequences and advice. This is what the client pays for.',
        '**Repair and retest.** The same attack is repeated, and now it fails.',
      ],
    },
    {
      type: 'p',
      text: 'The jobs in this room follow that order. You attack first, with a red light in the room. Then the client gives you the administrators’ key, the light turns blue, and you repair the very thing you came in through. A job is finished only when you repeat your own attack and it fails, while the shop goes on working.',
    },
    { type: 'heading', text: 'A finding somebody can act on' },
    {
      type: 'p',
      text: 'The result of a test is not a shell, it is a text. A good finding can be reproduced, says what it means for the business, and names a repair:',
    },
    {
      type: 'code',
      title: 'finding-01.md',
      code: [
        'Title      Redis is readable from the whole network',
        'Where      10.10.5.20, port 6379',
        'Severity   High: customer sessions can be taken over',
        '',
        'Steps      1. nmap -p- 10.10.5.20       port 6379 is open',
        '           2. redis-cli -h 10.10.5.20   no password is asked',
        '           3. GET session:c91e          a valid session of an accountant',
        '',
        'Repair     bind 127.0.0.1 in /etc/redis/redis.conf, restart Redis',
        'Verify     repeat step 1: the port is closed, and the shop still works',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Severity is impact times likelihood',
      text: 'An open Redis with customer sessions is urgent. The same Redis with nothing but cached exchange rates is a note for next week. The scanner cannot know the difference. You can.',
    },
    { type: 'heading', text: 'How the room works' },
    {
      type: 'list',
      items: [
        '**The network is simulated.** Three machines live inside your browser: your workbench, the shop and the backup server. The commands compute their answers from the files, users and services on those machines. Nothing is sent anywhere.',
        '**The shell refuses targets outside the scope.** Try it: `nmap 8.8.8.8` explains why.',
        '**It is a real session, but a small one.** Pipes, redirections, wildcards, `sudo`, `ssh` and an editor work. Many options of the real programs do not exist here.',
        '**You may break things.** Lock yourself out, stop the shop, delete the wrong file: “Start over” rebuilds all three machines.',
        '**Any repair that works counts.** The checklist looks at what the machines do, not at which command you typed.',
      ],
    },
    { type: 'heading', text: 'Cheat sheet for the terminal' },
    {
      type: 'table',
      head: ['You want to', 'Type', 'Good to know'],
      rows: [
        ['Find your way', '`ls -la`, `cd /srv/shop`, `cat file`', 'Tab completes names, the up arrow recalls commands'],
        ['Search', '`grep -r word /etc`, `find / -name "*.conf"`', '`2>/dev/null` hides the error messages'],
        ['Count things in a log', '`grep Failed auth.log | sort | uniq -c`', 'A pipe hands the output of one program to the next'],
        ['Look at a network', '`nmap -sV -p- 10.10.5.20`', 'Without `-p-`, only the common ports are tried'],
        ['Talk to a web server', '`curl -i http://10.10.5.20/`', '`-i` also shows the status line and headers'],
        ['Go to another machine', '`ssh ops@10.10.5.20`, back with `exit`', 'The prompt always says who and where you are'],
        ['Act as root', '`sudo command`, `sudo -l`', '`sudo -l` lists what you are allowed to do'],
        ['Edit a file', '`sudo nano /etc/redis/redis.conf`', 'The file is only the plan. The service has to read it again:'],
        ['Apply a change', '`sudo systemctl restart redis-server`', 'Check with `sudo ss -tlnp` what is really listening'],
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Penetration test', definition: 'An agreed attack on a system, limited in time and scope, that ends with a report.' },
        { term: 'Proof of concept', definition: 'The smallest demonstration that a flaw is real. Reading one harmless record is enough; copying the table is not better proof.' },
        { term: 'Coordinated disclosure', definition: 'Telling the owner about a flaw first and giving them time to fix it before anybody else hears of it.' },
        { term: 'Red team, blue team', definition: 'Those who attack and those who defend. In this room you are both, one after the other.' },
        { term: 'Retest', definition: 'Repeating the original attack after the repair. Until then, a fix is only a claim.' },
      ],
    },
  ],
  check: [
    {
      question: 'Your scope is 10.10.5.0/24. In a configuration file you find the password of a database at 10.10.9.4. What do you do?',
      options: [
        'Log in once to see whether the password still works, then report it',
        'Report that the password was readable, without trying it',
        'Add the address to your notes and test it at the end, if time allows',
        'Ignore it, since the machine is not part of the test',
      ],
      answer: 1,
      explanation: 'The readable password is a finding inside your scope. The database is not in scope, so logging in would be unauthorised access. If it matters, ask the client to extend the agreement in writing.',
    },
    {
      question: 'You can read a table with 40,000 customers. What belongs in the report?',
      options: ['The whole table, encrypted', 'A screenshot of the first hundred rows', 'The number of rows and one record with the personal details blacked out', 'Nothing, because the data is personal'],
      answer: 2,
      explanation: 'The report has to prove the flaw, not to spread the data. A count and one redacted record show the impact, and there is nothing in the report that could leak a second time.',
    },
    {
      question: 'You changed bind to 127.0.0.1 in redis.conf. What shows that the hole is closed?',
      options: ['The file contains the right line', 'The colleague who reviewed the change approved it', 'redis-server restarted without an error', 'From another machine the port no longer answers, and the shop still works'],
      answer: 3,
      explanation: 'The file is the plan, and a restart without errors only says that the plan could be read. Repeating the attack from where the attacker stood tests the thing itself. The second half matters too: a repair that breaks the shop will be undone.',
    },
    {
      question: 'During the test the shop suddenly stops answering. What comes first?',
      options: [
        'Stop, call the contact named in the agreement and say what you were doing',
        'Finish the current scan, so that the results are complete',
        'Restart the shop yourself, since you have found a way in',
        'Delete your entries from the logs to avoid confusion',
      ],
      answer: 0,
      explanation: 'That is why the agreement names somebody to call. The people on duty need to know whether they face a fault, an attacker or you. Repairing it alone, or touching the logs, destroys what they need to find out.',
    },
  ],
};
