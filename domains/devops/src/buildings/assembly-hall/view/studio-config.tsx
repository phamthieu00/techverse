import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@techverse/i18n';
import { Button, cx, revealWithin, RichText } from '@techverse/ui';
import { configOf } from '../config';
import { has, type PartId, type Plan } from '../model/plan';
import { Block } from './studio-controls';
import { TEXT, useNumbers } from './text';

/** The lines of `after` that were not in `before`, by index: what remains when the longest common sequence is taken away. */
export function newLines(before: string[], after: string[]): Set<number> {
  const same = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) same[i][j] = before[i] === after[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  }
  const fresh = new Set<number>();
  let i = 0;
  let j = 0;
  while (j < after.length) {
    if (i < before.length && before[i] === after[j]) {
      i += 1;
      j += 1;
    } else if (i < before.length && same[i + 1][j] >= same[i][j + 1]) {
      i += 1;
    } else {
      if (after[j].trim() !== '') fresh.add(j);
      j += 1;
    }
  }
  return fresh;
}

const isComment = (line: string): boolean => /^\s*(#|\/\/|--|;)/.test(line);

/** The files of one part, as they follow from the design, with what the last change did to them. */
export function ConfigFiles({ plan, before, id }: { plan: Plan; before: Plan | null; id: PartId }) {
  const t = useT();
  const { whole } = useNumbers();
  const files = useMemo(() => configOf(plan, id), [plan, id]);
  const old = useMemo(() => (before && before.side === plan.side && has(before, id) ? configOf(before, id) : []), [before, plan, id]);
  const [path, setPath] = useState<string | null>(null);
  const [note, setNote] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const marked = useRef<HTMLSpanElement>(null);

  const file = files.find((entry) => entry.path === path) ?? files[0];
  const lines = useMemo(() => file?.text.split('\n') ?? [], [file]);
  const fresh = useMemo(() => {
    const earlier = old.find((entry) => entry.path === file?.path);
    return earlier ? newLines(earlier.text.split('\n'), lines) : new Set<number>();
  }, [old, file, lines]);

  useEffect(() => {
    revealWithin(marked.current);
  }, [note, file]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!file) return null;
  const lit = note === null ? -1 : lines.indexOf(file.notes[note]?.line ?? '\0');
  const copy = () => {
    navigator.clipboard?.writeText(file.text).then(
      () => setCopied(true),
      () => {},
    );
  };

  return (
    <Block title={t(TEXT.config)}>
      {files.length > 1 && (
        <div role="group" aria-label={t(TEXT.files)} className="mb-2 flex flex-wrap gap-1.5">
          {files.map((entry) => (
            <button
              key={entry.path}
              type="button"
              aria-pressed={entry === file}
              onClick={() => {
                setPath(entry.path);
                setNote(null);
              }}
              className={cx('max-w-full rounded-lg border px-2 py-1 text-left font-mono text-[11px] leading-snug transition-colors [overflow-wrap:anywhere]', entry === file ? 'border-fiber/70 bg-fiber/10 text-ink' : 'border-line text-ink-mute hover:text-ink')}
            >
              {entry.path.split('/').at(-1)}
            </button>
          ))}
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-line bg-night-950/70">
        <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-1.5">
          <span className="min-w-0 font-mono text-[11px] text-ink-dim [overflow-wrap:anywhere]">{file.path}</span>
          <Button size="sm" variant="ghost" className="-my-1 -mr-2 flex-none" onClick={copy}>
            <span aria-live="polite">{t(copied ? TEXT.copied : TEXT.copy)}</span>
          </Button>
        </div>
        <pre tabIndex={0} aria-label={t(TEXT.fileText, { path: file.path })} className="relative max-h-72 overflow-auto overscroll-x-contain py-1.5 font-mono text-[11.5px] leading-[1.6]">
          <code className="block w-max min-w-full">
            {lines.map((line, index) => (
              <span key={index} ref={index === lit ? marked : undefined} data-new={fresh.has(index) || undefined} data-lit={index === lit || undefined} className={cx('block pr-3', index === lit ? 'bg-warn/20' : fresh.has(index) && 'bg-good/15')}>
                <span className={cx('inline-block w-5 select-none text-center', index === lit ? 'text-warn' : 'text-good')} aria-hidden="true">
                  {fresh.has(index) ? '+' : index === lit ? '›' : ''}
                </span>
                <span className={isComment(line) ? 'text-ink-mute' : 'text-ink'}>{line || ' '}</span>
                {fresh.has(index) && <span className="sr-only"> ({t(TEXT.newLine)})</span>}
              </span>
            ))}
          </code>
        </pre>
      </div>
      {fresh.size > 0 && <p className="mt-1.5 text-xs text-good">{t(TEXT.newLines, { n: whole(fresh.size) })}</p>}
      {file.notes.length > 0 && (
        <>
          <p className="mt-2.5 text-xs text-ink-mute">{t(TEXT.notes)}</p>
          <ul className="mt-1 space-y-1">
            {file.notes.map((entry, index) => (
              <li key={index}>
                <button
                  type="button"
                  aria-pressed={note === index}
                  onClick={() => setNote(note === index ? null : index)}
                  className={cx('block w-full rounded-lg border px-2.5 py-1.5 text-left leading-snug transition-colors', note === index ? 'border-warn/60 bg-warn/10' : 'border-line hover:border-fiber/50')}
                >
                  <span className="block font-mono text-[11px] text-ink [overflow-wrap:anywhere]">{entry.line.trim()}</span>
                  <span className="mt-0.5 block text-[12.5px] text-ink-dim">
                    <RichText text={t(entry.text)} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Block>
  );
}
