import { L } from '@techverse/i18n';
import { accountOf, failure, resolvePath, type Command, type Ctx, type Result } from '@techverse/practice-room';
import { hubDir } from '../engine/hub';
import type { Sink } from '../engine/machine';
import { failed, launch, type Launcher } from '../engine/programs';
import { visibleCards } from '../engine/units';
import { VLLM_VERSION, VllmServer } from '../engine/vllm';
import type { GpuLab } from '../lab';
import { benchServe } from './bench';
import { typed } from './typed';

/** Programs that stay when they are started from the prompt: in front, in the background, or with a log file. */

const SERVE_HELP = `usage: vllm serve [model_tag] [options]

Options that this lab models:
  --host HOST                     Address to listen on (default: all interfaces)
  --port PORT                     Port to listen on (default: 8000)
  --api-key KEY [KEY ...]         Keys that clients must send (or VLLM_API_KEY)
  --served-model-name NAME [...]  Names that clients use for the model
  --max-model-len N|auto          Longest prompt plus answer, in tokens
  --gpu-memory-utilization SHARE  Part of the card this server may take
  --kv-cache-memory-bytes N       Fixed size of the KV cache, e.g. 4G
  --max-num-seqs N                Most requests in one step (default: 256)
  --max-num-batched-tokens N      Most tokens in one step (default: 2048)
  --tensor-parallel-size N, -tp   Cards that split the model
  --dtype, --quantization, -q     Number format of the weights
  --tokenizer, --chat-template    Taken from the model when left out
  --generation-config SOURCE      auto, vllm, or a directory
  --enable-lora --lora-modules NAME=PATH [...] --max-lora-rank N --max-loras N
  --no-enable-prefix-caching, --enforce-eager, --cpu-offload-gb N
  --enable-log-requests, --disable-log-stats
`;

/** The longest a start may take before the prompt comes back. */
const START_LIMIT_MS = 900_000;

/** Starts a program that stays from the prompt. */
export function startHere(lab: GpuLab, ctx: Ctx, launchers: Readonly<Record<string, Launcher>>, argv: string[], ready: (pid: number) => boolean): Result {
  const { machine } = lab;
  const name = argv[0];
  const { env, background, out } = typed(ctx, name);
  const home = accountOf(ctx.host, ctx.user)?.home ?? '/';
  const environment = { ...ctx.host.env, ...env };
  const lines: string[] = [];
  let sink: Sink = (_at, text) => lines.push(text);
  let exit: number | null = null;
  const started = launch(machine, launchers, argv, {
    user: ctx.user,
    env: environment,
    cwd: ctx.cwd,
    tty: 'pts/0',
    command: argv.join(' '),
    sink: () => (at, text) => sink(at, text),
    cards: visibleCards(machine, environment),
    resolve: (path) => resolvePath(ctx.cwd, path),
    hub: hubDir(home, environment),
    onExit: (code) => {
      exit = code;
      for (const job of lab.jobs) if (job.pid === pid) job.ended = code;
    },
  });
  if (started === null) return failure(`${name}: not available in this lab`, 127);
  if (failed(started)) return failure(started.error, started.code);
  const { pid } = started;
  const id = lab.jobs.length + 1;
  lab.jobs.push({ id, pid, line: ctx.session.history.at(-1)?.replace(/\s*&\s*$/, '') ?? argv.join(' '), ended: null });
  if (background || out !== null) {
    const pane = out ?? `/tmp/pane-${pid}.log`;
    if (!ctx.host.fs.exists(pane)) ctx.host.fs.seed({ [pane]: { content: '', owner: ctx.user, mtime: ctx.world.now } });
    const early = lines.splice(0);
    sink = machine.fileSink(pane);
    for (const text of early) sink(machine.now, text);
    return {
      note:
        background && out === null
          ? L(`[${id}] ${pid}\nIt runs in the background. Its output would run over your prompt, so the lab keeps it in ${pane}.`, `[${id}] ${pid}\nNó chạy ở chế độ nền. Đầu ra của nó sẽ tràn lên dấu nhắc lệnh, nên lab giữ lại trong ${pane}.`)
          : background
            ? L(`[${id}] ${pid}\nIt runs in the background and needs a while to get ready. Look at its log.`, `[${id}] ${pid}\nNó chạy ở chế độ nền và cần một lúc mới sẵn sàng. Hãy xem log của nó.`)
            : L('Without & at the end a real terminal would now be blocked. The lab gives you the prompt back and lets the program run.', 'Không có & ở cuối thì terminal thật sẽ bị chiếm. Lab trả lại dấu nhắc lệnh cho bạn và để chương trình chạy tiếp.'),
    };
  }
  const begin = machine.now;
  while (exit === null && !ready(pid) && machine.now < begin + START_LIMIT_MS) ctx.session.advance(500);
  const shown = `${lines.join('\n')}\n`;
  if (exit !== null) return { err: shown, code: exit };
  const pane = `/tmp/pane-${pid}.log`;
  ctx.host.fs.seed({ [pane]: { content: shown, owner: ctx.user, mtime: ctx.world.now } });
  sink = machine.fileSink(pane);
  ctx.world.facts.add('saw:start-log');
  return {
    out: shown,
    note: L(
      `The program holds this terminal, so the lab moves it to a second one and gives you the prompt back. It writes on to ${pane}. Stop it with kill ${pid}, which does what Ctrl+C does.`,
      `Chương trình chiếm terminal này, nên lab chuyển nó sang terminal thứ hai và trả lại dấu nhắc lệnh cho bạn. Nó ghi tiếp vào ${pane}. Dừng nó bằng kill ${pid}, có tác dụng như Ctrl+C.`,
    ),
  };
}

export const vllmCommand =
  (lab: GpuLab, launchers: Readonly<Record<string, Launcher>>): Command =>
  (ctx, args, name) => {
    const [verb, ...rest] = args;
    if (verb === '--version' || verb === '-v') return { out: `${VLLM_VERSION}\n` };
    if (verb === 'bench') return rest[0] === 'serve' ? benchServe(lab)(ctx, rest.slice(1), name) : failure('usage: vllm bench <bench_type> [options]\nvllm bench: this lab has `vllm bench serve` only', 2);
    if (verb === 'serve') {
      if (rest.some((arg) => arg === '--help' || arg === '-h')) return { out: SERVE_HELP };
      return startHere(lab, ctx, launchers, ['vllm', ...args], (pid) => [...lab.machine.daemons].some((daemon) => daemon instanceof VllmServer && daemon.api.pid === pid && daemon.state === 'ready'));
    }
    const usage = 'usage: vllm [-h] [-v] {chat,complete,serve,launch,bench,collect-env,run-batch} ...';
    if (verb === undefined || verb === '-h' || verb === '--help') return { out: `${usage}\n\nIn this lab: vllm serve MODEL [options], vllm serve --help, vllm bench serve [options]\n` };
    if (['chat', 'complete', 'collect-env', 'run-batch', 'launch'].includes(verb)) return failure(`vllm ${verb} exists in the real program, but this lab has serve and bench only. Talk to the server with curl.`);
    return failure(`${usage}\nvllm: error: argument subparser: invalid choice: '${verb}'`, 2);
  };
