import { useId, type ReactNode } from 'react';
import { cx, Segmented } from '@techverse/ui';

/** Form controls for live benches. Labels arrive translated; the caller holds the state. */

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** What stands beside the label; the bare number by default. */
  format?: (value: number) => string;
  disabled?: boolean;
  note?: string;
}

export function Slider({ label, value, min, max, step, onChange, format = String, disabled = false, note }: SliderProps) {
  const id = useId();
  return (
    <div className={cx('min-w-0', disabled && 'opacity-50')}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <label htmlFor={id} className="text-ink-dim">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-ink">
          {format(value)}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={format(value)}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-5 w-full accent-fiber"
      />
      {note && <p className="text-[11px] leading-snug text-ink-mute">{note}</p>}
    </div>
  );
}

interface ChoiceProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  note?: string;
}

/** A few options side by side. For more than four or for long names, use `Pick`. */
export function Choice<T extends string>({ label, value, options, onChange, note }: ChoiceProps<T>) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs text-ink-dim">{label}</div>
      <div className="[&_button]:flex-none [&_button]:whitespace-nowrap [&>div]:max-w-full [&>div]:flex-wrap">
        <Segmented size="sm" label={label} value={value} options={options} onChange={onChange} />
      </div>
      {note && <p className="mt-1 text-[11px] leading-snug text-ink-mute">{note}</p>}
    </div>
  );
}

export function Pick<T extends string>({ label, value, options, onChange, note }: ChoiceProps<T>) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs text-ink-dim">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const chosen = options.find((option) => option.value === event.target.value);
          if (chosen) onChange(chosen.value);
        }}
        className="h-8 w-full rounded-lg border border-line bg-night-950/70 px-2 text-[13px] text-ink"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {note && <p className="mt-1 text-[11px] leading-snug text-ink-mute">{note}</p>}
    </div>
  );
}

export function Check({ label, checked, onChange, note, disabled = false }: { label: string; checked: boolean; onChange: (checked: boolean) => void; note?: string; disabled?: boolean }) {
  return (
    <label className={cx('flex min-w-0 items-start gap-2 text-[13px]', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 flex-none accent-fiber" />
      <span className="min-w-0">
        <span className="text-ink">{label}</span>
        {note && <span className="block text-[11px] leading-snug text-ink-mute">{note}</span>}
      </span>
    </label>
  );
}

const STAT_TONE = { plain: 'text-ink', good: 'text-good', warn: 'text-warn', bad: 'text-bad' } as const;

/** One number that matters, with its name. The words carry the meaning; the tone only supports them. */
export function Stat({ label, value, note, tone = 'plain' }: { label: string; value: string; note?: string; tone?: keyof typeof STAT_TONE }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-night-950/40 px-3 py-2">
      <div className="text-[11px] leading-snug text-ink-mute">{label}</div>
      <div className={cx('font-display text-lg font-semibold leading-tight', STAT_TONE[tone])}>{value}</div>
      {note && <div className="text-[11px] leading-snug text-ink-mute">{note}</div>}
    </div>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">{children}</div>;
}

/** A titled part of a bench. */
export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('min-w-0', className)}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-[13px] font-semibold text-ink">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
