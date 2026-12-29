import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Section, SERIES } from '../../../bench';
import { num } from '../../../text';
import { KIND_NAME } from './names';
import { MODEL, type Outcome } from './votes';

/** Twenty tasks on a clock, and the ballot paper of one of them. */

const TEXT = {
  title: L('Twenty tasks on the clock', 'Hai mươi tác vụ trên đồng hồ'),
  legend: L('Blue: quick model. Pink with stripes: thinking model. Choose a task to see its samples.', 'Xanh: mô hình nhanh. Hồng có sọc: mô hình suy nghĩ. Chọn một tác vụ để xem các mẫu của nó.'),
  row: L('Task {n}, {kind}, {model}: {seconds} seconds, {result}', 'Tác vụ {n}, {kind}, {model}: {seconds} giây, {result}'),
  quick: L('quick model', 'mô hình nhanh'),
  thinking: L('thinking model', 'mô hình suy nghĩ'),
  right: L('right', 'đúng'),
  wrong: L('wrong', 'sai'),
  deadline: L('20 s', '20 giây'),
  ballot: L('Task {n}: {kind}', 'Tác vụ {n}: {kind}'),
  samples: L('Samples: {n}, from the {model}. Tokens: {tokens}. Cost: {cents} cents', 'Số mẫu: {n}, từ {model}. Token: {tokens}. Chi phí: {cents} cent'),
  answer: L('Answer {letter}', 'Câu trả lời {letter}'),
  rejected: L('turned down', 'bị loại'),
  passed: L('passed', 'được nhận'),
  chosen: L('Chosen: {letter}, and that is {result}.', 'Được chọn: {letter}, và câu này {result}.'),
  key: L('Answers with the same letter are equal. A is the right one, B the mistake this model makes most often.', 'Các câu cùng chữ cái thì giống nhau. A là câu đúng, B là lỗi mà mô hình này hay mắc nhất.'),
};

export const SHOWN = 20;
/** Seconds at the right end of the picture. */
export const HORIZON = 45;
const letterOf = (answer: number) => String.fromCharCode(65 + answer);
const STRIPES = 'repeating-linear-gradient(120deg, rgb(5 8 23 / 0.35) 0 4px, transparent 4px 9px)';

interface BallotsProps {
  outcomes: readonly Outcome[];
  /** Seconds since the tasks came in; `null` shows them finished. */
  clock: number | null;
  picked: number;
  deadline: number;
  onPick: (index: number) => void;
}

export function Ballots({ outcomes, clock, picked, deadline, onPick }: BallotsProps) {
  const t = useT();
  const n = (value: number, digits = 0) => t(num(value, digits));
  const task = outcomes[picked];
  const model = t(task.thinking ? TEXT.thinking : TEXT.quick);
  return (
    <Section title={t(TEXT.title)}>
      <p className="mb-2 text-[11px] text-ink-mute">{t(TEXT.legend)}</p>
      <div className="relative">
        <span aria-hidden="true" className="absolute inset-y-0 z-10 border-l border-dashed border-ink-dim" style={{ left: `calc(76px + (100% - 100px) * ${deadline / HORIZON})` }}>
          <span className="absolute -top-0.5 left-1 whitespace-nowrap text-[10px] text-ink-dim">{t(TEXT.deadline)}</span>
        </span>
        <ul className="flex flex-col gap-[3px]">
          {outcomes.slice(0, SHOWN).map((outcome, index) => {
            const passed = clock === null ? outcome.seconds : Math.min(clock, outcome.seconds);
            const over = passed >= outcome.seconds;
            const result = t(outcome.right ? TEXT.right : TEXT.wrong);
            return (
              <li key={index}>
                <button
                  type="button"
                  aria-pressed={index === picked}
                  aria-label={t(TEXT.row, { n: index + 1, kind: t(KIND_NAME[outcome.kind]).toLowerCase(), model: t(outcome.thinking ? TEXT.thinking : TEXT.quick), seconds: n(outcome.seconds, 1), result })}
                  onClick={() => onPick(index)}
                  className={cx('grid w-full grid-cols-[72px_minmax(0,1fr)_16px] items-center gap-1 rounded border text-left', index === picked ? 'border-fiber/70 bg-fiber/10' : 'border-transparent hover:border-line')}
                >
                  <span className="truncate pl-1 text-[10.5px] text-ink-dim">{t(KIND_NAME[outcome.kind])}</span>
                  <span className="h-2.5 rounded-sm bg-night-700/40">
                    <span className="block h-full rounded-sm" style={{ width: `${Math.min(100, (passed / HORIZON) * 100)}%`, backgroundColor: outcome.thinking ? SERIES[1] : SERIES[0], backgroundImage: outcome.thinking ? STRIPES : undefined }} />
                  </span>
                  <span className={cx('text-center text-[11px] font-bold leading-4', over ? (outcome.right ? 'text-good' : 'text-bad') : 'text-transparent')}>{outcome.right ? '✓' : '✗'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-4 rounded-xl border border-line bg-night-950/40 p-3">
        <h4 className="text-[13px] font-semibold text-ink">{t(TEXT.ballot, { n: picked + 1, kind: t(KIND_NAME[task.kind]).toLowerCase() })}</h4>
        <p className="mb-2 text-[11px] text-ink-mute">{t(TEXT.samples, { n: task.samples.length, model, tokens: n(task.tokens), cents: n(task.dollars * 100, 2) })}</p>
        <ul className="flex flex-wrap gap-1.5">
          {task.samples.map((sample, index) => (
            <li
              key={index}
              className={cx('grid min-w-9 place-items-center rounded-lg border px-1.5 py-1 font-mono text-sm font-bold', sample.accepted === false ? 'border-line border-dashed text-ink-mute line-through' : sample.answer === task.chosen ? 'border-ink bg-night-700 text-ink' : 'border-line bg-night-800 text-ink-dim')}
            >
              <span aria-label={t(TEXT.answer, { letter: letterOf(sample.answer) })}>{letterOf(sample.answer)}</span>
              {sample.accepted !== null && <span className="font-sans text-[9px] font-normal">{t(sample.accepted ? TEXT.passed : TEXT.rejected)}</span>}
            </li>
          ))}
        </ul>
        <p className={cx('mt-2 text-xs font-semibold', task.right ? 'text-good' : 'text-bad')}>{t(TEXT.chosen, { letter: letterOf(task.chosen), result: t(task.right ? TEXT.right : TEXT.wrong) })}</p>
        <p className="mt-1 text-[11px] leading-snug text-ink-mute">{t(TEXT.key)}</p>
      </div>
    </Section>
  );
}

/** Seconds a task takes without any thinking; the race lasts until the slowest is done. */
export const lastSecond = (outcomes: readonly Outcome[]) => outcomes.slice(0, SHOWN).reduce((most, outcome) => Math.max(most, outcome.seconds), MODEL.quick.answer / MODEL.quick.speed);
