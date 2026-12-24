import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'When data turns into an instruction' },
    {
      type: 'p',
      text: 'A web application spends its day taking text from strangers and passing it on: to a database, to a shell, to the file system, to somebody\'s browser. Each of these receivers has a language of its own, and trouble starts when a piece of the text is read as part of that language. The Security Fortress covers the receivers closest to the web, in its OWASP Proving Ground: SQL injection, cross-site scripting and server-side request forgery. This lesson is about the operating system underneath, because that is where a flaw in one page becomes control of the whole server.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Try this in the lab, not on somebody\'s website',
      text: 'A single extra character in a form field can already be an unauthorised access attempt. Everything in this building runs against a simulated shop that belongs to nobody. On real systems you need written permission first, as described in the Scout Tower.',
    },
    { type: 'heading', text: 'Command injection' },
    {
      type: 'p',
      text: 'Many features are easiest to build by calling an existing program: ping a host, convert a picture, make a PDF. If the program is started through a shell, the shell reads the whole line first and splits it by its own rules. `;`, `&&`, `|` and a newline all start another command, and `$(…)` runs one and inserts its output. Text from a visitor that is pasted into such a line can contain any of them.',
    },
    {
      type: 'code',
      title: 'The same feature, twice (Node.js)',
      code: [
        '// Vulnerable: a shell parses whatever the visitor typed',
        "exec(`ping -c 1 ${host}`, reply);",
        '',
        '// Safe: one program, a list of arguments, no shell',
        "if (!net.isIP(host)) return res.status(400).send('Not an IP address');",
        "execFile('ping', ['-c', '1', '--', host], reply);",
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Do not start a program if a library does the job.** Resizing a picture or reading a DNS record needs no shell.',
        '**Otherwise pass a list of arguments:** `execFile` in Node.js, `subprocess.run([...])` without `shell=True` in Python, `ProcessBuilder` in Java.',
        '**Put `--` before values from outside.** Without it, a value that begins with a dash is taken as an option. Some programs have options that write files or run commands.',
        '**Check the format as well.** An IP address, an order number or a date has a precise shape. Accept that shape, not “everything without a semicolon”.',
      ],
    },
    { type: 'heading', text: 'Paths that leave their folder' },
    {
      type: 'p',
      text: 'In a file name, `..` means “one level up”. If an application appends a visitor\'s text to a folder and opens the result, `../.env` leads out of the folder and to its secrets. This is **path traversal**. The obvious repair, deleting `../` from the name, keeps failing, because the same place can be written in many ways and the text is often decoded again after the filter has seen it. It has happened to the best: Apache httpd 2.4.49 let encoded dots through (CVE-2021-41773), and the repair in 2.4.50 missed dots that were encoded twice (CVE-2021-42013).',
    },
    {
      type: 'sequence',
      title: 'A filter that runs too early',
      actors: ['visitor', 'filter', 'handler', 'disk'],
      messages: [
        { from: 0, to: 1, label: 'file=%252e%252e%252f.env' },
        { from: 1, to: 2, label: '%2e%2e%2f.env', note: 'no ../ in sight: approved' },
        { from: 2, to: 2, label: 'decode once more', note: 'now it reads ../.env' },
        { from: 2, to: 3, label: 'open /srv/shop/.env' },
      ],
    },
    {
      type: 'p',
      text: 'What works is to stop judging the spelling and to check the destination. Resolve the name to a final absolute path, then require that this path lies below the allowed folder, separator included. Where the list of files is known in advance, accept an identifier and look the path up in a table.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'A web server can have the same flaw without any code',
      text: 'In nginx, `location /static { alias /srv/shop/static/; }` lets `/static../.env` climb out, because the prefix `/static` also matches `/static..`. One missing slash is enough: it has to be `location /static/`. You will find and repair exactly this in the second job of the Hacker Room.',
    },
    { type: 'heading', text: 'Uploads that turn into programs' },
    {
      type: 'p',
      text: 'An upload form lets strangers write to your disk. If the file lands where the web server executes scripts, a visitor only has to open its address to run it. A small script that takes commands from web requests and runs them on the server is called a **web shell**. It is often the first thing an attacker leaves behind, because it looks like any other page of the site.',
    },
    {
      type: 'table',
      head: ['Check on its own', 'What it looks at', 'Why it is not enough'],
      rows: [
        ['`Content-Type` header', 'A label written by the sender', 'The sender can write anything'],
        ['Block list of extensions', '`.php` at the end', 'There are others (`.phtml`, `.phar`), and double extensions such as `.php.jpg`'],
        ['Allow list of extensions', '`.jpg`, `.png` at the end', 'Says nothing about the content; necessary, not sufficient'],
        ['First bytes', 'The signature of the format', 'Three bytes are quickly typed in front of anything else'],
        ['Decoding the whole file', 'Whether it really is a picture', 'A real picture can carry code in its comment field'],
        ['Decoding and saving it anew', 'Only the pixels survive', 'Strong on content; the name and the folder still matter'],
      ],
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Allow a few formats,** and decode and re-encode the file on the server.',
        '**Give it a name of your own:** a random identifier and an extension that you choose.',
        '**Store it where nothing is executed:** outside the web root, or in object storage.',
        '**Serve it as what it is:** a fixed `Content-Type` and `X-Content-Type-Options: nosniff`, ideally from a separate domain. An SVG can contain scripts, so convert it or refuse it.',
        '**Limit size and rate,** so that the form does not become free storage for others.',
      ],
    },
    { type: 'heading', text: 'Assume that one of them will be missed' },
    {
      type: 'p',
      text: 'Sooner or later some page has such a flaw. What it costs then depends on what the application was allowed to do. The process that serves the shop has no reason to write to its own code, to become root, or to open connections to arbitrary hosts on the internet.',
    },
    {
      type: 'stack',
      title: 'What still stands between a flaw and the whole server',
      layers: [
        { label: 'Its own unprivileged user', detail: 'Not root, and not shared with other services', tone: 'primary' },
        { label: 'A read-only file system', detail: 'Only the upload folder can be written to, so no page can be changed', tone: 'primary' },
        { label: 'No new privileges', detail: 'SUID programs such as sudo do not help the process any more', tone: 'accent' },
        { label: 'Filtered outgoing traffic', detail: 'The database and the payment provider, nothing else', tone: 'accent' },
        { label: 'Logs that leave the machine', detail: 'A web server that starts a shell is worth an alarm', tone: 'good' },
      ],
    },
    {
      type: 'code',
      title: '/etc/systemd/system/shop.service (excerpt)',
      code: [
        '[Service]',
        'User=shop',
        'ExecStart=/usr/bin/node /srv/shop/app/server.js',
        'NoNewPrivileges=yes',
        'ProtectSystem=strict',
        'ReadWritePaths=/srv/shop/uploads',
        'ProtectHome=yes',
        'PrivateTmp=yes',
      ].join('\n'),
    },
    {
      type: 'terms',
      items: [
        { term: 'Command injection', definition: 'Input that a shell reads as an additional command, because it was pasted into a command line.' },
        { term: 'Path traversal', definition: 'Input that leads a file path out of the folder it was meant to stay in.' },
        { term: 'Web shell', definition: 'A script placed on a web server that runs commands sent to it in web requests. Finding one means the server has to be rebuilt, not cleaned.' },
        { term: 'Polyglot', definition: 'A file that is valid in two formats at once, for example a JPEG that is also a PHP script.' },
      ],
    },
  ],
  check: [
    {
      question: 'Why does `execFile(\'ping\', [\'-c\', \'1\', \'--\', host])` stop command injection?',
      options: [
        'It removes semicolons from the arguments',
        'It runs ping as an unprivileged user',
        'It waits until ping has finished before it accepts new input',
        'No shell parses the text, so the whole value reaches ping as a single argument',
      ],
      answer: 3,
      explanation: 'The characters are still there, but nobody interprets them. Separators only have a meaning for a shell, and none is involved. The `--` additionally keeps a value with a leading dash from being read as an option.',
    },
    {
      question: 'A handler deletes `../` once from the file name. Which name still becomes `../.env`?',
      options: ['`....//.env`', '`../.env`', '`./.env`', '`.env/..`'],
      answer: 0,
      explanation: 'Cut the `../` out of the middle of `....//` and the two remaining dots move next to the remaining slash. Deleting repeatedly closes this spelling, but not encoded or absolute ones. Checking the resolved path closes them all.',
    },
    {
      question: 'Which check on the resolved path is right for the folder `/srv/shop/downloads`?',
      options: [
        'It contains `/srv/shop/downloads` somewhere',
        'It starts with `/srv/shop/downloads`',
        'It starts with `/srv/shop/downloads/`',
        'It does not contain two dots in a row',
      ],
      answer: 2,
      explanation: 'Without the final slash, `/srv/shop/downloads-internal/payroll.pdf` passes as well. And a resolved path never contains `..`, so looking for dots at that point says nothing.',
    },
    {
      question: 'An avatar form decodes each file and accepts real JPEGs only, but keeps the original bytes and the original name, inside the web root. What can still happen?',
      options: [
        'Nothing: a file that decodes as a JPEG cannot contain code',
        'A real JPEG with PHP code in its comment, uploaded as `sunset.php`, is executed when it is opened',
        'The browser refuses to show the picture',
        'An SVG with a script is accepted',
      ],
      answer: 1,
      explanation: 'The file is a valid picture and a valid script at the same time, and the server decides by the name. A random name with a chosen extension, a folder without execution, or re-encoding each break the chain. Good forms do all three.',
    },
    {
      question: 'You find an unknown PHP file on the web server that runs commands from web requests. What is the sound way to go on?',
      options: [
        'Delete the file and watch the log for a few days',
        'Rename the file so that its address no longer works',
        'Isolate the server, preserve evidence, find the way in, then rebuild from a known good state and rotate its secrets',
        'Restart the web server so that the shell disappears from memory',
      ],
      answer: 2,
      explanation: 'Whoever placed the file could run anything the web server could, so one deleted file proves nothing about the rest of the machine. Without finding the way in, the next one arrives the same evening.',
    },
  ],
};
