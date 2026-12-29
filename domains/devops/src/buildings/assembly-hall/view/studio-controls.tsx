import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '@techverse/i18n';
import { cx, IconButton } from '@techverse/ui';
import { TEXT } from './text';

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-3">
      <h4 className="font-display text-[13px] font-semibold text-ink">{title}</h4>
      <div className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{children}</div>
    </section>
  );
}

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <dt className="flex-none text-ink-mute">{name}</dt>
      <dd className="min-w-0 text-right text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** How full something is. The colour repeats what the number beside it says. */
export function Meter({ use, tone }: { use: number; tone?: string }) {
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-night-700" aria-hidden="true">
      <span className={cx('block h-full rounded-full', tone ?? (use > 1 ? 'bg-bad' : use > 0.8 ? 'bg-warn' : 'bg-good'))} style={{ width: `${Math.min(100, Math.max(use > 0 ? 2 : 0, use * 100))}%` }} />
    </span>
  );
}

interface NumberFieldProps {
  value: number;
  min: number;
  max: number;
  label: string;
  format(value: number): string;
  onCommit(value: number): void;
  /** What an arrow key does. One more or less, unless something else makes sense. */
  onStep?(direction: 1 | -1): void;
  className?: string;
}

/** A number to type in. It counts when the learner is done with it, not with every digit. */
export function NumberField({ value, min, max, label, format, onCommit, onStep, className }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const digits = draft?.replace(/\D/g, '') ?? '';
    setDraft(null);
    if (digits !== '') onCommit(Math.min(max, Math.max(min, Number(digits))));
  };
  const key = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') commit();
    else if (event.key === 'Escape' && draft !== null) {
      // Only what was typed goes away, not the selection and not full screen.
      event.stopPropagation();
      setDraft(null);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const direction = event.key === 'ArrowUp' ? 1 : -1;
      event.preventDefault();
      setDraft(null);
      if (onStep) onStep(direction);
      else if (value + direction >= min && value + direction <= max) onCommit(value + direction);
    }
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      role="spinbutton"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      autoComplete="off"
      data-draft={draft !== null}
      value={draft ?? format(value)}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={commit}
      onKeyDown={key}
      className={cx('h-8 rounded-lg border border-line bg-night-950 px-2 text-center font-mono text-[13px] text-ink', className)}
    />
  );
}

interface StepperProps {
  value: number;
  min: number;
  max: number;
  /** What is counted, for those who do not see the buttons in their place. */
  label: string;
  format(value: number): string;
  onChange(value: number): void;
}

export function Stepper({ value, min, max, label, format, onChange }: StepperProps) {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1">
      <IconButton size="sm" icon="minus" label={`${label}: ${t(TEXT.countLess)}`} disabled={value <= min} onClick={() => onChange(value - 1)} />
      <NumberField value={value} min={min} max={max} label={label} format={format} onCommit={(next) => next !== value && onChange(next)} className="w-14" />
      <IconButton size="sm" icon="plus" label={`${label}: ${t(TEXT.countMore)}`} disabled={value >= max} onClick={() => onChange(value + 1)} />
    </span>
  );
}
