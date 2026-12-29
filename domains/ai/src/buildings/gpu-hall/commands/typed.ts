import { parseLine, resolvePath, accountOf, ShellSyntaxError, type Ctx, type Word } from '@techverse/practice-room';

/**
 * What the learner typed around a program. The shared shell runs every command
 * to its end, so it does not pass on that a line ended in `&`, or which
 * variables stood in front of it. A server that stays needs to know both.
 */
export interface Typed {
  /** `NAME=value` in front of the program. */
  env: Record<string, string>;
  background: boolean;
  /** The file that takes the output, or null for the screen. */
  out: string | null;
}

/** Text without quotes, with the variables of the machine filled in. */
function textOf(ctx: Ctx, word: Word): string {
  return word.map((part) => (part.quote === 'single' ? part.text : part.text.replace(/\$\{?(\w+)\}?/g, (_, name: string) => ctx.host.env[name] ?? ''))).join('');
}

export function typed(ctx: Ctx, program: string): Typed {
  const line = ctx.session.history.at(-1) ?? '';
  const none: Typed = { env: {}, background: false, out: null };
  // A script is not what was typed last.
  if (!line.includes(program)) return none;
  try {
    for (const { commands } of parseLine(line)) {
      for (const { words, redirects } of commands) {
        const texts = words.map((word) => textOf(ctx, word));
        const at = texts.findIndex((text) => text === program || text.endsWith(`/${program}`));
        if (at < 0) continue;
        const env = Object.fromEntries(texts.slice(0, at).filter((text) => /^[A-Za-z_]\w*=/.test(text)).map((text) => [text.slice(0, text.indexOf('=')), text.slice(text.indexOf('=') + 1)]));
        const target = redirects.find((entry) => entry.target && (entry.stream === 'out' || entry.stream === 'both'))?.target;
        const path = target ? textOf(ctx, target).replace(/^~(?=\/|$)/, accountOf(ctx.host, ctx.user)?.home ?? '/') : null;
        const bare = line.replace(/'[^']*'|"[^"]*"/g, '');
        return { env, background: /(^|[^&>])&(?![&>\d])/.test(bare), out: path === null || path === '/dev/null' ? null : resolvePath(ctx.cwd, path) };
      }
    }
  } catch (error) {
    if (!(error instanceof ShellSyntaxError)) throw error;
  }
  return none;
}
