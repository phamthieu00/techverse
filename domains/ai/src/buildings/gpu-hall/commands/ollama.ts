import { failure, flags, joined, type Command, type Ctx, type Result } from '@techverse/practice-room';
import { HUB_SPEED } from '../engine/hub';
import { LIBRARY, ollamaOf, OllamaServer, OLLAMA_VERSION, tagBytes, tagId, type Tag } from '../engine/ollama';
import type { Launcher } from '../engine/programs';
import type { GpuLab } from '../lab';
import { startHere } from './vllm';

/** `ollama`, the client. Everything but `serve` asks the server that is running. */

const size = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((name, column) => Math.max(name.length, ...rows.map((row) => row[column].length)));
  return joined([header, ...rows].map((row) => row.map((text, column) => text.padEnd(widths[column])).join('    ')));
}

function until(server: OllamaServer, usedAt: number): string {
  if (server.settings.keepAlive === Infinity) return 'Forever';
  const seconds = Math.max(0, Math.round((usedAt + server.settings.keepAlive - server.machine.now) / 1000));
  if (seconds < 1) return 'Stopping...';
  if (seconds < 60) return `${seconds} seconds from now`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes === 1 ? 'About a minute from now' : `${minutes} minutes from now`;
  return `${Math.round(minutes / 60)} hours from now`;
}

/** `1m2.5s`, as Go writes a duration. */
function go(ms: number): string {
  if (ms < 1000) return `${Number(ms.toFixed(3))}ms`;
  const seconds = ms / 1000;
  return seconds < 60 ? `${Number(seconds.toFixed(6))}s` : `${Math.floor(seconds / 60)}m${Number((seconds % 60).toFixed(6))}s`;
}

function say(server: OllamaServer, tag: Tag, prompt: string, verbose: boolean): Result {
  const result = server.ask(tag, [{ role: 'user', content: prompt }]);
  if (!result) return failure('Error: an error was encountered while running the model: the runner has ended');
  const decodeMs = result.rate > 0 ? ((result.output - 1) / result.rate) * 1000 : 0;
  const stats = [
    `total duration:       ${go(result.totalMs)}`,
    `load duration:        ${go(result.loadMs)}`,
    `prompt eval count:    ${result.prompt} token(s)`,
    `prompt eval duration: ${go(result.promptMs)}`,
    `prompt eval rate:     ${((1000 * result.prompt) / Math.max(1, result.promptMs)).toFixed(2)} tokens/s`,
    `eval count:           ${result.output} token(s)`,
    `eval duration:        ${go(decodeMs)}`,
    `eval rate:            ${result.rate.toFixed(2)} tokens/s`,
  ];
  return { out: `${result.text}\n${verbose ? `\n${joined(stats)}` : ''}` };
}

function run(ctx: Ctx, server: OllamaServer, args: string[]): Result {
  const options = flags(args);
  const [name, ...words] = options.rest;
  if (name === undefined) return failure('Error: requires at least 1 arg(s), only received 0');
  const tag = server.find(name) ?? (LIBRARY.some((entry) => entry.name === name) ? pull(ctx, server, name) : undefined);
  if (!tag) return failure(`pulling manifest\nError: pull model manifest: file does not exist`);
  let verbose = options.has('verbose');
  const prompt = [words.join(' '), ctx.stdin ?? ''].filter((text) => text !== '').join('\n');
  if (prompt !== '') return say(server, tag, prompt, verbose);
  if (!ctx.tty) return failure('Error: input is not a terminal');
  return {
    effect: {
      type: 'push',
      frame: {
        host: ctx.host,
        user: ctx.user,
        cwd: ctx.cwd,
        via: 'program',
        program: {
          prompt: '>>> ',
          line: (text) => {
            if (text === '/bye' || text === '/exit') return null;
            if (text === '/set verbose') verbose = true;
            if (text.startsWith('/')) return { out: text === '/set verbose' ? "Set 'verbose' mode.\n" : 'Available here: /set verbose, /bye\n' };
            return say(server, tag, text, verbose);
          },
        },
      },
    },
  };
}

function pull(ctx: Ctx, server: OllamaServer, name: string): Tag | undefined {
  const tag = LIBRARY.find((entry) => entry.name === name);
  if (!tag) return undefined;
  if (!server.tags.has(name)) ctx.session.advance((tagBytes(tag) / HUB_SPEED) * 1000);
  server.tags.set(name, tag);
  return tag;
}

export const ollamaCommand =
  (lab: GpuLab, launchers: Readonly<Record<string, Launcher>>): Command =>
  (ctx, args): Result => {
    const [verb, ...rest] = args;
    if (verb === undefined || verb === '--help' || verb === '-h' || verb === 'help') return { out: 'Large language model runner\n\nUsage:\n  ollama [command]\n\nIn this lab:\n  serve       Start ollama\n  show        Show information for a model\n  run         Run a model\n  stop        Stop a running model\n  pull        Pull a model from a registry\n  list        List models\n  ps          List running models\n  rm          Remove a model\n' };
    if (verb === 'serve') return startHere(lab, ctx, launchers, ['ollama', ...args], () => ollamaOf(lab.machine) !== null);
    const server = ollamaOf(lab.machine);
    if (verb === '--version' || verb === '-v') return { out: server ? `ollama version is ${OLLAMA_VERSION}\n` : `Warning: could not connect to a running Ollama instance\nWarning: client version is ${OLLAMA_VERSION}\n` };
    if (['create', 'cp', 'push', 'signin', 'signout', 'launch'].includes(verb)) return failure(`ollama ${verb} exists in the real program, but this lab does not model it`);
    if (!['show', 'run', 'stop', 'pull', 'list', 'ls', 'ps', 'rm'].includes(verb)) return failure(`Error: unknown command "${verb}" for "ollama"`);
    if (!server) return failure('Error: could not connect to ollama server, run \'ollama serve\' to start it');
    const [name] = rest.filter((arg) => !arg.startsWith('-'));
    if (verb === 'list' || verb === 'ls') return { out: table(['NAME', 'ID', 'SIZE', 'MODIFIED'], [...server.tags.values()].map((tag) => [tag.name, tagId(tag), size(tagBytes(tag)), '3 weeks ago'])) };
    if (verb === 'ps') {
      if (server.runners.size > 0) ctx.world.facts.add('saw:ollama-ps');
      return {
        out: table(
          ['NAME', 'ID', 'SIZE', 'PROCESSOR', 'CONTEXT', 'UNTIL'],
          [...server.runners.values()].map((runner) => {
            const host = OllamaServer.hostShare(runner);
            return [runner.tag.name, tagId(runner.tag), size(runner.split.size), host === 0 ? '100% GPU' : host === 100 ? '100% CPU' : `${host}%/${100 - host}% CPU/GPU`, String(runner.context), until(server, runner.usedAt)];
          }),
        ),
      };
    }
    if (verb === 'run') return run(ctx, server, rest);
    if (name === undefined) return failure(`Error: accepts 1 arg(s), received 0`);
    if (verb === 'pull') return pull(ctx, server, name) ? { out: `pulling manifest\nverifying sha256 digest\nwriting manifest\nsuccess\n` } : failure('pulling manifest\nError: pull model manifest: file does not exist');
    const tag = server.find(name);
    if (!tag) return failure(`Error: model '${name}' not found`);
    if (verb === 'stop') {
      server.unload(name);
      return {};
    }
    if (verb === 'rm') {
      server.unload(name);
      server.tags.delete(name);
      return { out: `deleted '${name}'\n` };
    }
    return { out: `  Model\n    architecture        sampan\n    parameters          ${tag.parameters}\n    context length      ${tag.shape.context}\n    embedding length    ${tag.shape.hidden}\n    quantization        ${tag.format.toUpperCase()}\n\n  Parameters\n    stop    "<|im_start|>"\n    stop    "<|im_end|>"\n` };
  };
