/**
 * A very small `/bin/sh` and the two programs a “check this address” tool can
 * end up starting. It exists to show one thing exactly: the same text is one
 * argument when it is handed to a program, and a piece of program when it is
 * pasted into a command line.
 *
 * Simplifications: only `;`, `&&`, `|` and newlines separate commands, only
 * `ping` and `cat` are installed, and quotes are the only escaping.
 */

export interface Machine {
  /** The account the web application runs as. */
  user: string;
  /** Readable files, by absolute path. */
  files: Record<string, string[]>;
  /** Hosts that answer a ping. */
  alive: string[];
}

export interface ProcessRun {
  argv: string[];
  exitCode: number;
  output: string[];
}

const SEPARATORS = [';', '&&', '|', '\n'];

/** Splits a command line into commands and words, the way a shell does before it runs anything. */
export function parseCommandLine(line: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word = '';
  let started = false;
  let quote: '"' | "'" | null = null;
  const endWord = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? '';
    if (quote) {
      if (char === quote) quote = null;
      else word += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    const separator = SEPARATORS.find((candidate) => line.startsWith(candidate, index));
    if (separator) {
      endCommand();
      index += separator.length - 1;
      continue;
    }
    if (char === ' ' || char === '\t') {
      endWord();
      continue;
    }
    word += char;
    started = true;
  }
  endCommand();
  return commands;
}

function ping(machine: Machine, args: string[]): Omit<ProcessRun, 'argv'> {
  let target: string | undefined;
  let optionsDone = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (!optionsDone && arg === '--') optionsDone = true;
    else if (!optionsDone && arg === '-c') index += 1;
    else if (!optionsDone && arg.startsWith('-')) return { exitCode: 2, output: [`ping: invalid option -- '${arg.slice(1, 2)}'`] };
    else target = arg;
  }
  if (target === undefined) return { exitCode: 1, output: ['ping: usage error: Destination address required'] };
  if (!/^[a-z0-9.-]+$/i.test(target)) return { exitCode: 2, output: [`ping: ${target}: Name or service not known`] };
  if (!machine.alive.includes(target)) return { exitCode: 1, output: [`PING ${target} (${target}) 56(84) bytes of data.`, '', `--- ${target} ping statistics ---`, '1 packets transmitted, 0 received, 100% packet loss, time 0ms'] };
  return {
    exitCode: 0,
    output: [`PING ${target} (${target}) 56(84) bytes of data.`, `64 bytes from ${target}: icmp_seq=1 ttl=64 time=0.412 ms`, '', `--- ${target} ping statistics ---`, '1 packets transmitted, 1 received, 0% packet loss, time 0ms'],
  };
}

/** Starts one program directly, as `execFile` does: every element of `argv` arrives unchanged. */
export function execFile(machine: Machine, argv: string[]): ProcessRun {
  const [program = '', ...args] = argv;
  if (program === 'ping') return { argv, ...ping(machine, args) };
  if (program === 'cat') {
    const path = args[0] ?? '';
    const file = machine.files[path];
    return file ? { argv, exitCode: 0, output: file } : { argv, exitCode: 1, output: [`cat: ${path}: No such file or directory`] };
  }
  return { argv, exitCode: 127, output: [`sh: 1: ${program}: not found`] };
}

/** Hands a line of text to a shell, as `exec` does: the shell decides how many programs that is. */
export function execShell(machine: Machine, line: string): ProcessRun[] {
  return parseCommandLine(line).map((argv) => execFile(machine, argv));
}

// --- Paperboat's status page ------------------------------------------------------------

export const ENV_PATH = '/srv/shop/.env';

export const SHOP: Machine = {
  user: 'shop',
  files: { [ENV_PATH]: ['DATABASE_URL=postgres://shop:****@127.0.0.1:5432/shop', 'REDIS_URL=redis://127.0.0.1:6379', 'SESSION_SECRET=paper-and-string'] },
  alive: ['10.10.5.30', '10.10.5.20'],
};

export type ToolVersion = 'shell' | 'argv';

/** The code behind the form, as the visualization shows it. */
export const TOOL_CODE: Record<ToolVersion, string> = {
  shell: 'exec(`ping -c 1 ${host}`)',
  argv: "execFile('ping', ['-c', '1', '--', host])",
};

export function checkAddress(version: ToolVersion, host: string): ProcessRun[] {
  return version === 'shell' ? execShell(SHOP, `ping -c 1 ${host}`) : [execFile(SHOP, ['ping', '-c', '1', '--', host])];
}
