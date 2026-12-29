import { L, useT, type LocalizedText } from '@techverse/i18n';
import { SERIES } from '../../../../bench';
import { num } from '../../../../text';
import { WINDOW, type Part, type Slice } from '../agent';
import type { Group } from '../items';

export const GROUP_NAME: Readonly<Record<Group, LocalizedText>> = {
  tools: L('Tool definitions', 'Định nghĩa tool'),
  rules: L('Rules and guides', 'Luật và hướng dẫn'),
  skills: L('Skills', 'Skill'),
  memory: L('Memory and history', 'Bộ nhớ và lịch sử'),
  files: L('Files of the repository', 'File trong repository'),
};

const PART_NAME: Readonly<Record<Part, LocalizedText>> = {
  ...GROUP_NAME,
  system: L('System prompt', 'System prompt'),
  ticket: L('Ticket', 'Ticket'),
  work: L('Replies and results', 'Trả lời và kết quả'),
};

export const PART_COLOR: Readonly<Record<Part, string>> = {
  tools: SERIES[0],
  rules: SERIES[1],
  skills: SERIES[2],
  memory: SERIES[4],
  files: SERIES[3],
  system: '#5b6499',
  ticket: '#8089c4',
  work: '#b9c0ee',
};

const PARTS: readonly Part[] = ['system', 'tools', 'rules', 'skills', 'memory', 'files', 'ticket', 'work'];

const TEXT = {
  bar: L('{n} of {w} tokens', '{n} trên {w} token'),
  over: L('{n} tokens too many', 'thừa {n} token'),
};

/** One request, as a bar as long as the window. The list below says the same in words. */
export function WindowBar({ slices, label }: { slices: readonly Slice[]; label: string }) {
  const t = useT();
  const sum = slices.reduce((all, slice) => all + slice.tokens, 0);
  const scale = Math.max(WINDOW, sum);
  const byPart = PARTS.map((part) => ({ part, tokens: slices.filter((slice) => slice.part === part).reduce((all, slice) => all + slice.tokens, 0) })).filter((entry) => entry.tokens > 0);
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-dim">{label}</span>
        <span className="font-mono text-ink">
          {t(TEXT.bar, { n: t(num(sum)), w: t(num(WINDOW)) })}
          {sum > WINDOW && <span className="ml-2 text-bad">{t(TEXT.over, { n: t(num(sum - WINDOW)) })}</span>}
        </span>
      </div>
      <div className="relative h-7 overflow-hidden rounded-lg border border-line bg-night-950/70" aria-hidden="true">
        <div className="flex h-full">
          {byPart.map(({ part, tokens }) => (
            <span key={part} className="h-full border-r border-night-950 transition-[width] duration-300" style={{ width: `${(tokens / scale) * 100}%`, background: PART_COLOR[part] }} />
          ))}
        </div>
        {sum > WINDOW && <span className="absolute inset-y-0 border-l-2 border-bad" style={{ left: `${(WINDOW / scale) * 100}%` }} />}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-dim">
        {byPart.map(({ part, tokens }) => (
          <li key={part} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: PART_COLOR[part] }} />
            {t(PART_NAME[part])} <span className="font-mono text-ink">{t(num(tokens))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
