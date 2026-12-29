import { failure, type Command, type Result } from '@techverse/practice-room';

/**
 * Which options each command of this lab understands. Anything else is refused
 * in the words of the real program, because an option that is silently ignored
 * would make the answer below it wrong.
 */
interface Known {
  /** Letters that stand alone. */
  short?: string;
  /** Names that stand alone. */
  long?: readonly string[];
  /** Letters and names that take a value. */
  valued?: readonly string[];
  /** Words of the program that are no options, such as the signal of `pkill -9`. */
  also?: RegExp;
  /** The rest of the line belongs to another command. */
  leads?: true;
}

const JOURNAL = ['u', 'unit', 'n', 'lines', 'p', 'priority', 'g', 'grep', 'S', 'since', 'U', 'until', 'o', 'output'];
const KNOWN: Readonly<Record<string, Known>> = {
  bc: { short: 'lq' },
  df: { short: 'hH', long: ['human-readable', 'si'] },
  'docker images': {},
  'docker info': {},
  'docker kill': {},
  'docker logs': { short: 'f', long: ['follow'], valued: ['n', 'tail'] },
  'docker ps': { short: 'aq', long: ['all', 'quiet'] },
  'docker pull': {},
  'docker restart': {},
  'docker rm': { short: 'f', long: ['force'] },
  'docker start': {},
  'docker stop': {},
  du: { short: 'sh', long: ['summarize', 'human-readable'], valued: ['d', 'max-depth'] },
  free: { short: 'hmgk', long: ['human', 'mebi', 'gibi', 'kibi'] },
  'hf cache': { short: 'y', long: ['yes'] },
  journalctl: { short: 'fexrb', long: ['follow', 'pager-end', 'catalog', 'reverse', 'boot', 'no-pager'], valued: JOURNAL },
  jq: { short: 'rcsj', long: ['raw-output', 'compact-output', 'slurp'], valued: ['indent'] },
  nproc: { long: ['all'] },
  'nvidia-ctk': { short: 'v', long: ['version'], valued: ['runtime'] },
  'nvidia-smi dmon': { valued: ['c', 'd', 'i'] },
  'nvidia-smi pmon': { valued: ['c', 'd', 'i'] },
  'nvidia-smi topo': { short: 'm', long: ['matrix'] },
  'ollama list': {},
  'ollama ls': {},
  'ollama ps': {},
  'ollama pull': {},
  'ollama rm': {},
  'ollama run': { long: ['verbose'] },
  'ollama serve': {},
  'ollama show': {},
  'ollama stop': {},
  pgrep: { short: 'afl', valued: ['u'] },
  ping: { valued: ['c', 'i', 'W'] },
  pkill: { short: 'f', valued: ['u'], also: /^-(\d+|(SIG)?(HUP|INT|KILL|TERM))$/ },
  ps: { short: 'aefxwA', valued: ['p', 'o', 'u', 'C', 'sort', 'pid', 'format'] },
  ss: { short: 'tlnpa4' },
  ssh: { short: 'tT', valued: ['i', 'o'], leads: true },
  systemctl: { short: 'al', long: ['all', 'failed', 'full', 'force', 'now', 'no-pager'], valued: ['p', 'property', 't', 'type', 'state', 'n', 'lines'] },
  watch: { valued: ['n', 'interval'], leads: true },
};

/** The first option that is not in the list, as it was typed: `--banana`, or `-x` out of `-ax`. */
function strange(args: readonly string[], { short = '', long = [], valued = [], also, leads }: Known): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') return null;
    if (!/^-./.test(arg)) {
      if (leads) return null;
      continue;
    }
    if (also?.test(arg)) continue;
    if (arg.startsWith('--')) {
      const [name] = arg.slice(2).split('=');
      if (valued.includes(name)) i += arg.includes('=') ? 0 : 1;
      else if (!long.includes(name)) return arg.split('=')[0];
      continue;
    }
    for (let at = 1; at < arg.length; at++) {
      if (valued.includes(arg[at])) {
        if (at === arg.length - 1) i++;
        break;
      }
      if (!short.includes(arg[at])) return `-${arg[at]}`;
    }
  }
  return null;
}

/** What each program says to an option it does not know, and the exit code. */
function complaint(name: string, option: string): [text: string, code: number] {
  const [program] = name.split(' ');
  const double = option.startsWith('--');
  const gnu = `${program}: ${double ? `unrecognized option '${option}'` : `invalid option -- '${option.slice(1)}'`}`;
  const go = double ? `unknown flag: ${option}` : `unknown shorthand flag: '${option.slice(1)}' in ${option}`;
  switch (program) {
    case 'ps':
      return [`error: ${double ? 'unknown gnu long option' : 'unsupported SysV option'}`, 1];
    case 'docker':
      return [`${go}\n\nUsage:  ${name} [OPTIONS]`, 125];
    case 'ollama':
      return [`Error: ${go}`, 1];
    case 'hf':
      return [`Error: No such option: ${option}`, 2];
    case 'jq':
      return [`jq: Unknown option: ${option}`, 2];
    case 'nvidia-smi':
      return [`Option "${option}" is not recognized. Please run 'nvidia-smi -h' for help.`, 1];
    case 'ssh':
      return [`unknown option -- ${option.replace(/^-/, '')}`, 255];
    default:
      return [gnu, program === 'ping' ? 2 : 1];
  }
}

/** Null when every option is known, otherwise the answer to print instead of running the command. */
export function refusal(program: string, args: readonly string[]): Result | null {
  const [verb = ''] = args;
  const name = `${program} ${verb}` in KNOWN ? `${program} ${verb}` : program;
  const known = KNOWN[name];
  if (!known) return null;
  const { short = '', long = [], valued = [] } = known;
  const list = [...short, ...long, ...valued].map((option) => (option.length === 1 ? `-${option}` : `--${option}`));
  const words = list.length > 0 ? `Options of ${name} in this lab: ${list.join(' ')}` : `${name} has no options in this lab`;
  const option = strange(name === program ? args : args.slice(1), known);
  if (option === null) return null;
  if (option === '--help') return { out: `${words}. The real program has more.\n` };
  const [text, code] = complaint(name, option);
  return failure(`${text}\n${words}. The real program has more.`, code);
}

/** The same commands, each behind the check of its options. */
export const guarded = (commands: Readonly<Record<string, Command>>): Record<string, Command> =>
  Object.fromEntries(Object.entries(commands).map(([name, run]): [string, Command] => [name, (ctx, args, ...rest) => refusal(name, args) ?? run(ctx, args, ...rest)]));
