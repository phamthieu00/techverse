import { failure, flags, type Command, type Ctx, type Result } from '@techverse/practice-room';
import { mean, percentile, type Finished } from '../engine/scheduler';
import { serversOf } from '../engine/programs';
import type { VllmServer } from '../engine/vllm';
import type { GpuLab } from '../lab';

/** `vllm bench serve`: a client that keeps a number of requests in flight and measures what comes back. */

export interface BenchResult {
  at: number;
  server: VllmServer;
  model: string;
  concurrency: number;
  input: number;
  output: number;
  completed: number;
  failed: number;
  preemptions: number;
  /** Tokens of answers in a second. */
  rate: number;
  /** Milliseconds, 99th percentile. */
  ttft: number;
  itl: number;
  /** The highest use of the cache, 0 to 1. */
  peak: number;
}

const VALUED = ['backend', 'base-url', 'host', 'port', 'endpoint', 'dataset-name', 'model', 'served-model-name', 'num-prompts', 'request-rate', 'max-concurrency', 'random-input-len', 'random-output-len', 'input-len', 'output-len', 'seed', 'header', 'percentile-metrics', 'metric-percentiles', 'ready-check-timeout-sec', 'tokenizer', 'random-range-ratio', 'num-warmups', 'random-prefix-len'];
const SWITCHES = ['ignore-eos', 'disable-tqdm', 'save-result', 'trust-remote-code'];
const MAX_PROMPTS = 2000;

export interface Load {
  prompts: number;
  concurrency: number;
  input: number;
  output: number;
  shared?: number;
}

/** Runs a load against a server and lets the clock run until the last answer is there. */
export function runLoad(ctx: Pick<Ctx, 'session'>, server: VllmServer, load: Load): { results: Finished[]; failed: number; ms: number; preemptions: number; peak: number; peakRunning: number } {
  const { machine } = server;
  const begin = machine.now;
  const before = server.engine?.totals.preemptions ?? 0;
  if (server.engine) server.engine.peak = 0;
  const results: Finished[] = [];
  let [sent, failed, flying, peakRunning, end] = [0, 0, 0, 0, begin];
  let preemptions = 0;
  let peak = 0;
  const tooLong = load.input > server.maxModelLen;
  const send = (at: number): void => {
    while (sent < load.prompts && flying < load.concurrency) {
      sent++;
      if (tooLong || server.state !== 'ready') {
        failed++;
        continue;
      }
      flying++;
      peakRunning = Math.max(peakRunning, flying);
      const output = Math.max(1, Math.min(load.output, server.maxModelLen - load.input));
      server.submit({ prompt: load.input, output, ...(load.shared ? { shared: { id: 'bench', tokens: Math.min(load.shared, load.input - 1) } } : {}) }, at, (result) => {
        flying--;
        if (result) {
          results.push(result);
          end = Math.max(end, result.endedAt);
          send(result.endedAt);
        } else failed++;
      });
    }
  };
  send(begin);
  while (flying > 0 && machine.now < begin + 3_600_000) {
    machine.session.advance(1000);
    if (server.engine) {
      preemptions = server.engine.totals.preemptions - before;
      peak = server.engine.peak / server.engine.limits.tokens;
    }
  }
  // What was never sent because the server went away counts as failed, too.
  failed += load.prompts - sent + flying;
  ctx.session.world.facts.add('bench');
  return { results, failed, ms: Math.max(1, end - begin), preemptions, peak, peakRunning };
}

const row = (name: string, value: string | number): string => `${name.padEnd(40)} ${String(value).padEnd(10)}\n`;
const section = (title: string): string => {
  const left = Math.floor((50 - title.length) / 2);
  return `${'-'.repeat(left)}${title}${'-'.repeat(50 - title.length - left)}\n`;
};
const block = (title: string, short: string, values: readonly number[], shares: readonly number[]): string => section(title) + row(`Mean ${short} (ms):`, mean(values).toFixed(2)) + row(`Median ${short} (ms):`, percentile(values, 50).toFixed(2)) + shares.map((share) => row(`P${share} ${short} (ms):`, percentile(values, share).toFixed(2))).join('');

export const benchServe =
  (lab: GpuLab): Command =>
  (ctx, args): Result => {
    const usage = 'usage: vllm bench serve [options]\n';
    const strange = args.find((arg) => arg.startsWith('--') && ![...VALUED, ...SWITCHES].includes(arg.slice(2).split('=')[0]));
    if (strange !== undefined) return failure(`${usage}vllm: error: unrecognized arguments: ${strange}`, 2);
    const options = flags(args, VALUED);
    const whole = (name: string, fallback: number): number | null => {
      const text = options.value(name);
      return text === undefined ? fallback : /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : null;
    };
    const sizes = { prompts: whole('num-prompts', 1000), concurrency: whole('max-concurrency', 100_000), input: whole('random-input-len', whole('input-len', 1024) ?? 1024), output: whole('random-output-len', whole('output-len', 128) ?? 128), port: whole('port', 8000) };
    const wrong = Object.entries(sizes).find(([, value]) => value === null);
    if (wrong) return failure(`${usage}vllm bench serve: error: argument for ${wrong[0]}: invalid int value`, 2);
    const { prompts, concurrency, input, output, port } = sizes as Record<keyof typeof sizes, number>;
    if (prompts > MAX_PROMPTS) return failure(`vllm bench serve: this lab sends at most ${MAX_PROMPTS} prompts. Choose a smaller --num-prompts, for example three or four times the concurrency.`);
    if ((options.value('dataset-name') ?? 'random') !== 'random') return failure('vllm bench serve: this lab has the dataset `random` only', 2);
    if ((options.value('request-rate') ?? 'inf') !== 'inf') return failure('vllm bench serve: this lab sends as fast as --max-concurrency allows, so leave --request-rate out');
    const url = /^https?:\/\/([^:/]+)(?::(\d+))?/.exec(options.value('base-url') ?? '');
    const [host, number] = url ? [url[1], Number(url[2] ?? 80)] : [options.value('host') ?? '127.0.0.1', port];
    const found = lab.machine.reach(ctx.host, host, number);
    const server = found.ok ? serversOf(lab.machine).find((entry) => entry.api.pid === found.listener.pid) : undefined;
    if (!found.ok || !server) return failure(`Cannot connect to host ${host}:${number} ssl:default [Connect call failed ('${found.ok ? host : found.ip}', ${number})]`);
    const key = /Authorization[=:]\s*Bearer\s+(\S+)/i.exec(options.value('header') ?? '')?.[1] ?? ctx.host.env.OPENAI_API_KEY;
    if (server.config.keys.length > 0 && !server.config.keys.includes(key ?? '')) return failure('ValueError: Initial test run failed - Please make sure benchmark arguments are correctly specified. Error: Unauthorized');
    const model = options.value('served-model-name') ?? options.value('model') ?? server.names[0];
    const adapter = server.adapters.some((entry) => entry.name === model);
    if (!server.names.includes(model) && !adapter) return failure(`ValueError: Initial test run failed - Please make sure benchmark arguments are correctly specified. Error: The model \`${model}\` does not exist.`);

    const { results, failed: lost, ms, preemptions, peak, peakRunning } = runLoad(ctx, server, { prompts, concurrency, input, output });
    const ttft = results.map((entry) => entry.firstAt - entry.arrived);
    const tpot = results.filter((entry) => entry.output > 1).map((entry) => (entry.endedAt - entry.firstAt) / (entry.output - 1));
    const gaps = server.engine?.recentGaps.slice(-results.reduce((sum, entry) => sum + entry.output - 1, 0)) ?? [];
    const tokens = { input: results.reduce((sum, entry) => sum + entry.prompt, 0), output: results.reduce((sum, entry) => sum + entry.output, 0) };
    const rate = (tokens.output / ms) * 1000;
    lab.benches.push({ at: lab.machine.now, server, model, concurrency: Math.min(concurrency, prompts), input, output, completed: results.length, failed: lost, preemptions, rate, ttft: percentile(ttft, 99), itl: percentile(gaps, 99), peak });
    const shares = (options.value('metric-percentiles') ?? '99').split(',').map(Number).filter((share) => share > 0 && share <= 100);
    return {
      out: [
        'Skipping endpoint ready check.\nStarting main benchmark run...\nTraffic request rate: inf\nBurstiness factor: 1.0 (Poisson process)\n',
        `Maximum request concurrency: ${concurrency === 100_000 ? 'None' : concurrency}\n`,
        `${'='.repeat(12)} Serving Benchmark Result ${'='.repeat(12)}\n`,
        row('Successful requests:', results.length),
        row('Failed requests:', lost),
        concurrency === 100_000 ? '' : row('Maximum request concurrency:', concurrency),
        row('Benchmark duration (s):', (ms / 1000).toFixed(2)),
        row('Total input tokens:', tokens.input),
        row('Total generated tokens:', tokens.output),
        row('Request throughput (req/s):', ((results.length / ms) * 1000).toFixed(2)),
        row('Output token throughput (tok/s):', rate.toFixed(2)),
        row('Peak concurrent requests:', peakRunning.toFixed(2)),
        row('Total token throughput (tok/s):', (((tokens.input + tokens.output) / ms) * 1000).toFixed(2)),
        block('Time to First Token', 'TTFT', ttft, shares),
        block('Time per Output Token (excl. 1st token)', 'TPOT', tpot, shares),
        block('Inter-token Latency', 'ITL', gaps, shares),
        `${'='.repeat(50)}\n`,
      ].join(''),
      code: results.length === 0 ? 1 : 0,
      ...(lost > 0 && input > server.maxModelLen ? { err: `Every prompt has ${input} tokens, and the server takes at most ${server.maxModelLen}.\n` } : {}),
    };
  };
