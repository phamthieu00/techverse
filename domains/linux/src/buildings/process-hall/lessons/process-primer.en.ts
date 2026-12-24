import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a process is' },
    {
      type: 'p',
      text: 'A **process** is a program in execution: its own virtual address space, a set of open file descriptors, credentials, and an entry in the kernel\'s process table identified by a **PID**. Every process has a parent (its **PPID**), so the processes on a machine form a tree rooted at PID 1. Linux creates a new process in a slightly surprising way: it copies an existing one, then swaps the program inside the copy.',
    },
    {
      type: 'terms',
      items: [
        { term: 'fork()', definition: 'Creates a child that is a copy of the caller. It returns twice: the child\'s PID in the parent, and 0 in the child.' },
        { term: 'execve()', definition: 'Replaces the program running in the current process with a new one. The PID, the parent and the open file descriptors are kept.' },
        { term: 'wait() / waitpid()', definition: 'Blocks the parent until a child changes state, then returns its exit status. Collecting that status is called reaping.' },
        { term: 'Zombie', definition: 'A process that has exited but has not been reaped yet. It holds no memory, only a process-table entry with its exit status; `ps` shows it as `Z` or `<defunct>`.' },
        { term: 'Orphan', definition: 'A process whose parent exited first. It is adopted by PID 1 (or a subreaper), which reaps it when it ends.' },
      ],
    },
    {
      type: 'sequence',
      title: 'Running one command from a shell',
      actors: ['Shell (parent)', 'Kernel', 'Child'],
      messages: [
        { from: 0, to: 1, label: 'fork()', note: 'A copy of the shell is created.' },
        { from: 1, to: 2, label: 'returns 0', note: 'The child starts as bash.' },
        { from: 2, to: 1, label: 'execve("/usr/local/bin/server")', note: 'Same PID, new program.' },
        { from: 0, to: 1, label: 'waitpid()', note: 'The shell sleeps.' },
        { from: 2, to: 1, label: 'exit(0)', note: 'The child becomes a zombie.' },
        { from: 1, to: 0, label: 'SIGCHLD, exit status', note: 'waitpid() returns; the zombie is reaped.' },
      ],
    },
    { type: 'heading', text: 'Signals' },
    {
      type: 'p',
      text: 'A **signal** is a small asynchronous notification that the kernel delivers to a process. For most signals the process chooses what happens: run a **handler**, ignore the signal, or accept the default action, which is usually to die. Two signals are exceptions that no process can catch, block or ignore: `SIGKILL` and `SIGSTOP`.',
    },
    {
      type: 'table',
      head: ['Signal', 'Number (x86, ARM)', 'Default action', 'Can it be caught?'],
      rows: [
        ['SIGTERM', '15', 'Terminate', 'Yes: the polite request to shut down'],
        ['SIGINT', '2', 'Terminate', 'Yes: sent by Ctrl+C'],
        ['SIGHUP', '1', 'Terminate', 'Yes: often repurposed to reload configuration'],
        ['SIGKILL', '9', 'Terminate', 'No: the kernel ends the process itself'],
        ['SIGSTOP', '19', 'Stop (pause)', 'No: the process resumes on SIGCONT'],
        ['SIGCHLD', '17', 'Ignore', 'Yes: tells a parent that a child changed state'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'SIGKILL is the last resort',
      text: 'A process killed with `SIGKILL` gets no chance to clean up: buffers are not flushed, locks and temporary files stay behind, and requests in flight are cut off. Send `SIGTERM` first, wait for a grace period, and only then escalate. That is exactly what `docker stop`, Kubernetes and systemd do.',
    },
    {
      type: 'code',
      title: 'Stopping a process, politely and by force',
      code: [
        '$ ./server --port 8080 &',
        '[1] 4127',
        '$ ps -o pid,ppid,stat,cmd -p 4127',
        '    PID    PPID STAT CMD',
        '   4127    4120 S    ./server --port 8080',
        '',
        '$ kill -TERM 4127; wait 4127; echo $?',
        '0          # the handler ran and the program called exit(0)',
        '',
        '# the same again, with a build that ignores SIGTERM:',
        '$ kill -KILL 4127; wait 4127; echo $?',
        '137        # 128 + 9: killed by signal 9',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Reading an exit status',
      text: 'By convention `0` means success and anything else means failure. Values `1` to `125` are the program\'s own error codes, `126` and `127` come from the shell (not executable, command not found), and `128 + N` means the process was killed by signal N. So `137` is `SIGKILL` (128 + 9) and `143` is an unhandled `SIGTERM` (128 + 15).',
    },
  ],
  check: [
    {
      question: 'After `fork()`, how do the parent and the child know which one they are?',
      options: [
        'The child is given a new program automatically.',
        '`fork()` returns the child\'s PID in the parent and 0 in the child.',
        'The kernel pauses the parent until the child calls `execve()`.',
        'They cannot tell: both run identical code forever.',
      ],
      answer: 1,
      explanation: 'Both processes continue from the same line of code. The return value is the only difference: 0 in the child, the new PID in the parent.',
    },
    {
      question: '`ps` shows a process in state `Z` (`<defunct>`). What does that mean?',
      options: [
        'It is sleeping while it waits for I/O.',
        'It ignored SIGTERM and now needs SIGKILL.',
        'It is holding memory that the kernel cannot free.',
        'It has exited, but its parent has not yet collected the exit status with `wait()`.',
      ],
      answer: 3,
      explanation: 'A zombie is already dead: it keeps only its process-table entry so that the parent can read the exit status. Signals do nothing to it. It disappears when the parent reaps it, or when the parent exits and PID 1 reaps it instead.',
    },
    {
      question: 'A container stops with exit code 137. What most likely happened?',
      options: [
        'The process was killed with SIGKILL (128 + 9), for example after ignoring SIGTERM or running out of memory.',
        'The program called `exit(137)` because of a configuration error.',
        'The command was not found.',
        'The process handled SIGTERM and shut down cleanly.',
      ],
      answer: 0,
      explanation: '137 is 128 + 9, the convention for death by signal 9. The usual causes are a stop that timed out after its grace period, or the kernel\'s OOM killer.',
    },
  ],
};
