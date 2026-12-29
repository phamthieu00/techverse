import { useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { Badge, Button, cx, RichText } from '@techverse/ui';
import { Section, Slider } from '../../../../bench';
import { num } from '../../../../text';
import { FOUND, LOG, MERGED, mergedTestsAccept } from '../incident';
import { diff } from '../runner';
import { CULPRIT } from '../task';

const TEXT = {
  title: L('What the agent did', 'Agent đã làm gì'),
  steps: L('Steps of the agent', 'Các bước của agent'),
  mark: L('Mark this step', 'Đánh dấu bước này'),
  marked: L('marked', 'đã đánh dấu'),
  first: L('Reproduce the fault in the shop first.', 'Hãy tái hiện lỗi ở cửa hàng trước đã.'),
  notIt: L('Not this one.', 'Không phải bước này.'),
  found: L('This is the step.', 'Chính là bước này.'),
  merged: L('What the merge has changed', 'Lần merge đã thay đổi những gì'),
  ask: L('Ask the merged tests', 'Hỏi các test đã merge'),
  suppose: L('Suppose the shop computed this total for the order of the ticket, three lines of 8.96', 'Giả sử cửa hàng tính ra tổng này cho đơn hàng trong ticket, ba dòng 8,96'),
  pass: L('The merged tests pass.', 'Các test đã merge: đạt.'),
  fail: L('The merged tests fail.', 'Các test đã merge: không đạt.'),
};

const LINE_STYLE = { same: 'text-ink-mute', added: 'bg-good/10 text-good', removed: 'bg-bad/10 text-bad' } as const;
const LINE_MARK = { same: ' ', added: '+', removed: '-' } as const;

export function DiffView({ file, before, after }: { file: string; before: string; after: string }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-lg border border-line bg-night-950/70 font-mono text-[11px] leading-relaxed">
      <div className="border-b border-line px-2 py-1 text-ink-dim">{file}</div>
      <pre className="w-max min-w-full py-1">
        {diff(before, after).map((line, index) => (
          <span key={index} className={cx('block px-2', LINE_STYLE[line.kind])}>
            {LINE_MARK[line.kind]} {line.text}
          </span>
        ))}
      </pre>
    </div>
  );
}

const PRE = 'mt-2 overflow-x-auto rounded-lg border border-line bg-night-950/70 p-2 font-mono text-[11px] leading-relaxed text-ink-dim';

/** The record of the agent, the merge, and a way to put questions to the merged tests. */
export function Record({ mark, locked, onMark }: { mark: string | null; locked: boolean; onMark: (id: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(LOG[0].id);
  const [total, setTotal] = useState(2688);
  const step = LOG.find((entry) => entry.id === open) ?? LOG[0];
  const passes = mergedTestsAccept(total);
  return (
    <Section title={t(TEXT.title)}>
      <div className="grid gap-3 md:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
        <ol aria-label={t(TEXT.steps)} className="flex flex-col gap-1">
          {LOG.map((entry, index) => (
            <li key={entry.id}>
              <button type="button" aria-pressed={entry === step} onClick={() => setOpen(entry.id)} className={cx('flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs', entry === step ? 'border-fiber bg-night-800 text-ink' : 'border-line bg-night-950/40 text-ink-dim hover:border-fiber/50')}>
                <span className="font-mono text-ink-mute">{index + 1}</span>
                <span className="min-w-0 flex-1">{t(entry.title)}</span>
                {mark === entry.id && <Badge tone={entry.id === CULPRIT ? 'good' : 'bad'}>{t(TEXT.marked)}</Badge>}
              </button>
            </li>
          ))}
        </ol>
        <div className="min-w-0 rounded-xl border border-line bg-night-950/40 p-3">
          <p className="border-l-2 border-fiber/60 pl-3 text-[13px] leading-relaxed text-ink">{t(step.said)}</p>
          {step.output && <pre className={PRE}>{step.output}</pre>}
          {step.edit && <DiffView {...step.edit} />}
          <div className="mt-3" aria-live="polite">
            {mark === step.id ? (
              <p className={cx('rounded-lg border px-3 py-2 text-xs leading-relaxed text-ink', step.innocent ? 'border-bad/40 bg-bad/10' : 'border-good/40 bg-good/10')}>
                <strong>{t(step.innocent ? TEXT.notIt : TEXT.found)} </strong>
                <RichText text={t(step.innocent ?? FOUND)} />
              </p>
            ) : (
              mark !== CULPRIT && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" icon="flag" disabled={locked} onClick={() => onMark(step.id)}>
                    {t(TEXT.mark)}
                  </Button>
                  {locked && <span className="text-xs text-ink-mute">{t(TEXT.first)}</span>}
                </div>
              )
            )}
          </div>
        </div>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <h4 className="text-xs font-semibold text-ink-dim">{t(TEXT.merged)}</h4>
          <pre className={PRE}>{MERGED}</pre>
        </div>
        <div className="min-w-0">
          <h4 className="mb-2 text-xs font-semibold text-ink-dim">{t(TEXT.ask)}</h4>
          <Slider label={t(TEXT.suppose)} value={total} min={2670} max={2706} step={1} format={(cents) => `${t(num(cents / 100, 2))}\u00a0€`} onChange={setTotal} />
          <p className={cx('mt-1 text-xs font-semibold', passes ? 'text-good' : 'text-bad')} aria-live="polite">
            {passes ? '✓' : '✕'} {t(passes ? TEXT.pass : TEXT.fail)}
          </p>
        </div>
      </div>
    </Section>
  );
}
