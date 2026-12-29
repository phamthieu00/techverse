import { L, useT } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { css, Section, signed } from '../../../bench';
import { num } from '../../../text';
import { bestAction, bestValue, type Settings, type Update } from './learner';
import { CELL_NAME, MOVE_NAME } from './Maze';
import { isEnd, WIDTH, type Cell } from './world';

/** A look into the table of the agent: the four numbers of one cell, and the sum behind the latest change. */

const TEXT = {
  values: L('What it knows about this cell', 'Điều nó biết về ô này'),
  place: L('row {row}, column {column}', 'hàng {row}, cột {column}'),
  closed: L('{cell}: the agent makes no decision here.', '{cell}: ở đây agent không quyết định gì.'),
  update: L('The latest thing it learned', 'Điều mới học được gần nhất'),
  none: L('Nothing yet. Make one move.', 'Chưa có gì. Hãy đi một nước.'),
  told: L('In row {row}, column {column}, the move {move} brought {reward} and led to a cell worth {next}.', 'Ở hàng {row}, cột {column}, nước đi {move} mang về {reward} và dẫn tới một ô đáng giá {next}.'),
  over: L('In row {row}, column {column}, the move {move} brought {reward} and ended the episode.', 'Ở hàng {row}, cột {column}, nước đi {move} mang về {reward} và kết thúc lượt chơi.'),
};

const PLACE = ['col-start-2 row-start-1', 'col-start-3 row-start-2', 'col-start-2 row-start-3', 'col-start-1 row-start-2'];

export function CellValues({ q, at, cell }: { q: Float64Array; at: number; cell: Cell }) {
  const t = useT();
  const best = bestAction(q, at);
  const known = [0, 1, 2, 3].some((action) => q[at * 4 + action] !== 0);
  const scale = Math.max(1, ...[0, 1, 2, 3].map((action) => Math.abs(q[at * 4 + action])));
  return (
    <Section title={t(TEXT.values)} aside={<span className="text-[11px] text-ink-mute">{t(TEXT.place, { row: Math.floor(at / WIDTH) + 1, column: (at % WIDTH) + 1 })}</span>}>
      {cell !== 'floor' ? (
        <p className="text-xs text-ink-dim">{t(TEXT.closed, { cell: t(CELL_NAME[cell]) })}</p>
      ) : (
        <div className="mx-auto grid max-w-[270px] grid-cols-3 grid-rows-3 gap-1.5 text-center">
          {PLACE.map((place, action) => (
            <div key={place} className={cx('rounded-lg border px-1 py-1.5', place, known && action === best ? 'border-ink' : 'border-line')} style={{ background: css(signed(q[at * 4 + action] / scale)) }}>
              <div className="text-[10.5px] text-ink">{t(MOVE_NAME[action])}</div>
              <div className="font-mono text-[13px] font-semibold text-ink">{t(num(q[at * 4 + action], 2))}</div>
            </div>
          ))}
          <div className="col-start-2 row-start-2 grid place-items-center font-mono text-xs text-ink-mute">{known ? `max ${t(num(bestValue(q, at), 2))}` : '–'}</div>
        </div>
      )}
    </Section>
  );
}

export function LastUpdate({ last, settings, cells }: { last: Update | null; settings: Settings; cells: readonly Cell[] }) {
  const t = useT();
  const n = (value: number) => t(num(value, 2));
  /** Negative numbers in the middle of a sum stand in brackets. */
  const part = (value: number) => (value < 0 ? `(${n(value)})` : n(value));
  const words = last && { row: Math.floor(last.from / WIDTH) + 1, column: (last.from % WIDTH) + 1, move: t(MOVE_NAME[last.action]), reward: n(last.reward), next: n(last.next) };
  return (
    <Section title={t(TEXT.update)}>
      {!last || !words ? (
        <p className="text-xs text-ink-dim">{t(TEXT.none)}</p>
      ) : (
        <div className="flex flex-col gap-2 text-xs text-ink-dim">
          <p>{t(isEnd(cells[last.to]) ? TEXT.over : TEXT.told, words)}</p>
          <p className="break-words rounded-lg border border-line bg-night-950/60 px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink">
            {n(last.before)} + {n(settings.alpha)} · ({n(last.reward)} + {n(settings.gamma)} · {part(last.next)} − {part(last.before)}) = <strong className="text-mint">{n(last.after)}</strong>
          </p>
          <p className="font-mono text-[11px] text-ink-mute">Q + α · (r + γ · Q′ − Q)</p>
        </div>
      )}
    </Section>
  );
}
