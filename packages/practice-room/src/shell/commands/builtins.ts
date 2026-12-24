import { L, type LocalizedText } from '@techverse/i18n';
import type { Command } from '../session';
import { FILE_BUILTINS } from './files';

/** What each program is for, in one line. `help` and `man` print these. */
export type Manual = readonly { title: LocalizedText; entries: [name: string, usage: string, purpose: LocalizedText][] }[];

/** The parts of the shell that every lab has. */
export function shellBuiltins(manual: Manual, footer: LocalizedText = L('', '')): Record<string, Command> {
  const help: Command = (ctx) => {
    const extra = [...ctx.session.extra.keys()].filter((name) => name !== 'help' && !manual.some((group) => group.entries.some(([entry]) => entry === name)));
    const text = (locale: 'en' | 'vi') =>
      [
        ...manual.map((group) => `${group.title[locale]}\n${group.entries.map(([, usage, purpose]) => `  ${usage.padEnd(48)} ${purpose[locale]}`).join('\n')}`),
        (locale === 'en'
          ? 'Tab completes, the up arrow recalls, Ctrl+C cancels, `clear` wipes the screen, `exit` leaves a machine.'
          : 'Tab để tự hoàn thành, mũi tên lên để gọi lại lệnh, Ctrl+C để huỷ, `clear` xoá màn hình, `exit` rời khỏi một máy.') +
          (footer[locale] !== '' ? `\n${footer[locale]}` : '') +
          (extra.length > 0 ? `\n${locale === 'en' ? 'Only in this job' : 'Chỉ có trong nhiệm vụ này'}: ${extra.join(', ')}` : ''),
      ].join('\n\n');
    return { note: { en: text('en'), vi: text('vi') } };
  };

  const man: Command = (_ctx, args) => {
    const entry = manual.flatMap((group) => group.entries).find(([name]) => name === args[0]);
    if (!args[0]) return { err: 'What manual page do you want?\n', code: 1 };
    if (!entry) return { err: `No manual entry for ${args[0]}\n`, code: 16 };
    return { note: { en: `${entry[0]}: ${entry[2].en}\n\n  ${entry[1]}`, vi: `${entry[0]}: ${entry[2].vi}\n\n  ${entry[1]}` } };
  };

  /** `time command`: how long it took on the clock of the lab. */
  const time: Command = (ctx, args) => {
    const from = ctx.world.now;
    const result = args.length > 0 ? ctx.session.exec(ctx, args) : {};
    const seconds = (ctx.world.now - from) / 1000;
    return { ...result, out: `${result.out ?? ''}\nreal\t${Math.floor(seconds / 60)}m${(seconds % 60).toFixed(3)}s\n` };
  };

  return {
    ...FILE_BUILTINS,
    clear: () => ({ effect: { type: 'clear' } }),
    exit: () => ({ effect: { type: 'exit' } }),
    false: () => ({ code: 1 }),
    help,
    history: (ctx) => ({ out: ctx.session.history.map((line, index) => `${String(index + 1).padStart(5)}  ${line}\n`).join('') }),
    logout: () => ({ effect: { type: 'exit' } }),
    man,
    time,
    true: () => ({}),
  };
}
