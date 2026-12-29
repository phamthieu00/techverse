import { useCallback } from 'react';
import { L, useT } from '@techverse/i18n';
import { Button, cx, Icon } from '@techverse/ui';
import { amount, css, LineChart, Pixels, SERIES, Slider } from '../../../bench';
import { useNumbers } from '../numbers';
import { ARROW, HELD_OUT, lineOf, TAUGHT } from './corpus';
import { visible, type Look } from './look';
import type { Report, Sample } from './trainer';
import { unpredictable } from './trainer';

const TEXT = {
  step: L('step', 'bước'),
  nats: L('nats per character', 'nat trên mỗi ký tự'),
  train: L('training', 'huấn luyện'),
  validation: L('validation', 'validation'),
  before: L('{name}, as it was', '{name}, như cũ'),
  floor: L('nobody can know this much', 'phần không ai biết trước được'),
  chart: L('Loss over the training steps. Training {train}, validation {validation}.', 'Loss qua các bước huấn luyện. Huấn luyện {train}, validation {validation}.'),
  none: L('no value yet', 'chưa có giá trị'),
  head: L('Block {block}, head {head}', 'Block {block}, head {head}'),
  map: L('Attention map of block {block}, head {head}: each row is a reading character, each column a character it may look at.', 'Bản đồ attention của block {block}, head {head}: mỗi hàng là một ký tự đang đọc, mỗi cột là một ký tự nó có thể nhìn.'),
  from: L('Reading character', 'Ký tự đang đọc'),
  looks: L('“{letter}” (place {place}) looks at {list}.', '“{letter}” (vị trí {place}) nhìn vào {list}.'),
  expects: L('After it the model expects {list}.', 'Sau nó, mô hình chờ đợi {list}.'),
  arcs: L('Arcs from the reading character to the characters it looks at; a thicker arc means more attention.', 'Các cung nối từ ký tự đang đọc tới những ký tự nó nhìn; cung càng dày thì attention càng nhiều.'),
  legend: L('Rows read, columns are looked at. Bright means much attention.', 'Hàng là ký tự đang đọc, cột là ký tự được nhìn. Sáng nghĩa là nhiều attention.'),
  after: L('step {step}', 'bước {step}'),
  known: L('Words of the phrase book are underlined.', 'Những từ có trong sổ từ được gạch chân.'),
  right: L('right', 'đúng'),
  wrong: L('not yet', 'chưa đúng'),
};

/** The curves of one run, and if given those of the run before the repair, dashed. */
export function LossCurves({ report, earlier, floor = false, height }: { report: Report; earlier?: Report; floor?: boolean; height?: number }) {
  const t = useT();
  const { n, exact } = useNumbers();
  const last = (points: Report['train']) => (points.length > 0 ? n(points[points.length - 1][1], 3) : t(TEXT.none));
  const lines = [
    ...(earlier
      ? [
          { id: 'train-before', name: t(TEXT.before, { name: t(TEXT.train) }), color: SERIES[0], points: earlier.train, dashed: true },
          { id: 'validation-before', name: t(TEXT.before, { name: t(TEXT.validation) }), color: SERIES[1], points: earlier.validation, dashed: true },
        ]
      : []),
    { id: 'train', name: t(TEXT.train), color: SERIES[0], points: report.train },
    { id: 'validation', name: t(TEXT.validation), color: SERIES[1], points: report.validation },
  ];
  return (
    <LineChart
      label={t(TEXT.chart, { train: last(report.train), validation: last(report.validation) })}
      lines={lines}
      xLabel={t(TEXT.step)}
      yLabel={t(TEXT.nats)}
      y={[0, 4]}
      height={height}
      formatX={exact}
      formatY={(value) => n(value, 2)}
      target={floor ? { value: unpredictable(), label: t(TEXT.floor) } : undefined}
    />
  );
}

function HeadMap({ table, size, row, label }: { table: Float64Array; size: number; row: number; label: string }) {
  const paint = useCallback(
    (context: CanvasRenderingContext2D) => {
      const image = context.createImageData(size, size);
      table.forEach((share, i) => {
        // The square root lifts small shares, which would otherwise all look black.
        const [r, g, b] = amount(Math.sqrt(share));
        image.data.set([r, g, b, 255], i * 4);
      });
      context.putImageData(image, 0, 0);
    },
    [table, size],
  );
  return (
    <span className="relative block">
      <Pixels label={label} width={size} height={size} paint={paint} className="aspect-square h-auto w-full rounded-md" />
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-y border-warn/80" style={{ top: `${(row / size) * 100}%`, height: `${100 / size}%` }} />
    </span>
  );
}

const CELL = 24;
const BASE = 104;

/** The text with one arc per glance of the reading character. */
function Arcs({ look, head, row, color, onRow }: { look: Look; head: number; row: number; color: string; onRow: (row: number) => void }) {
  const t = useT();
  const size = look.letters.length;
  const shares = look.weights[head].subarray(row * size, (row + 1) * size);
  const middle = (i: number) => i * CELL + CELL / 2;
  return (
    <svg viewBox={`0 0 ${size * CELL} ${BASE + 32}`} role="img" aria-label={t(TEXT.arcs)} className="block h-auto w-full max-w-[680px]">
      {Array.from(shares, (share, i) => {
        if (share < 0.02) return null;
        const [a, b] = [middle(row), middle(i)];
        const lift = Math.min(BASE - 8, 22 + Math.abs(a - b) * 0.42);
        const path = i === row ? `M ${a - 5} ${BASE} C ${a - 11} ${BASE - 26}, ${a + 11} ${BASE - 26}, ${a + 5} ${BASE}` : `M ${a} ${BASE} C ${a} ${BASE - lift}, ${b} ${BASE - lift}, ${b} ${BASE}`;
        return <path key={i} d={path} fill="none" stroke={color} strokeWidth={1 + share * 9} strokeOpacity={0.35 + 0.65 * share} strokeLinecap="round" />;
      })}
      {look.letters.map((letter, i) => (
        <g key={i} onClick={() => onRow(i)} className="cursor-pointer">
          <rect x={i * CELL + 1} y={BASE + 2} width={CELL - 2} height={28} rx={5} fill={css(amount(Math.sqrt(shares[i])))} stroke={i === row ? '#ffd166' : 'none'} strokeWidth={2} />
          <text x={middle(i)} y={BASE + 21} textAnchor="middle" className="fill-ink font-mono text-[15px]">
            {visible(letter)}
          </text>
        </g>
      ))}
    </svg>
  );
}

interface HeadsProps {
  look: Look;
  /** Heads per block. */
  heads: number;
  selected: number;
  onSelect: (head: number) => void;
  row: number;
  onRow: (row: number) => void;
}

/** All heads as small maps, and one of them read character by character. */
export function Heads({ look, heads, selected, onSelect, row, onRow }: HeadsProps) {
  const t = useT();
  const { percent } = useNumbers();
  const size = look.letters.length;
  const head = Math.min(selected, look.weights.length - 1);
  const at = Math.min(row, size - 1);
  const place = (index: number) => ({ block: Math.floor(index / heads) + 1, head: (index % heads) + 1 });
  const shares = Array.from(look.weights[head].subarray(at * size, (at + 1) * size), (share, i) => ({ share, i }));
  const top = shares.sort((a, b) => b.share - a.share).slice(0, 4).filter(({ share }) => share >= 0.02);
  const quote = (letter: string) => `“${visible(letter)}”`;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {look.weights.map((table, index) => (
          <button
            key={index}
            type="button"
            aria-pressed={index === head}
            onClick={() => onSelect(index)}
            className={cx('min-w-0 rounded-xl border p-1.5 text-left transition-colors', index === head ? 'border-fiber/70 bg-fiber/10' : 'border-line bg-night-950/40 hover:border-fiber/40')}
          >
            <HeadMap table={table} size={size} row={at} label={t(TEXT.map, place(index))} />
            <span className={cx('mt-1 block text-[11px]', index === head ? 'font-semibold text-ink' : 'text-ink-dim')}>{t(TEXT.head, place(index))}</span>
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-snug text-ink-mute">{t(TEXT.legend)}</p>
      <Arcs look={look} head={head} row={at} color={SERIES[head % SERIES.length]} onRow={onRow} />
      <Slider label={t(TEXT.from)} value={at} min={0} max={size - 1} step={1} onChange={onRow} format={(value) => `${value + 1}: ${visible(look.letters[value])}`} />
      <p className="text-[13px] leading-relaxed text-ink-dim">
        {t(TEXT.looks, { letter: visible(look.letters[at]), place: at + 1, list: top.map(({ share, i }) => `${quote(look.letters[i])} ${percent(share)}`).join(', ') })}{' '}
        {t(TEXT.expects, { list: look.expects[at].map(({ letter, chance }) => `${quote(letter)} ${percent(chance)}`).join(', ') })}
      </p>
    </div>
  );
}

const WORDS = new Set([...TAUGHT, ...HELD_OUT].flatMap((phrase) => lineOf(phrase).split(' ')));

/** A written line with the words of the phrase book underlined. */
function Written({ text }: { text: string }) {
  return (
    <span className="font-mono text-[12.5px] leading-relaxed wrap-anywhere text-ink-mute">
      {text.split(/([ \n])/).map((part, i) =>
        part === '\n' ? (
          <span key={i}> ↵ </span>
        ) : WORDS.has(part) && part !== '=' ? (
          <span key={i} className="text-ink underline decoration-mint decoration-2 underline-offset-4">
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  );
}

/** What the model wrote on its own, step by step. The newest entry comes first. */
export function Diary({ samples }: { samples: readonly Sample[] }) {
  const t = useT();
  const { n } = useNumbers();
  return (
    <div>
      <ol className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto">
        {[...samples].reverse().map((sample) => (
          <li key={sample.step} className="grid grid-cols-[64px_minmax(0,1fr)] items-baseline gap-2 border-t border-line/50 pt-1.5 first:border-0">
            <span className="font-mono text-[11px] text-ink-mute">{t(TEXT.after, { step: n(sample.step) })}</span>
            <Written text={sample.text} />
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-ink-mute">{t(TEXT.known)}</p>
    </div>
  );
}

/** One field per held-out phrase. */
export function PhraseBoard({ right }: { right: readonly boolean[] | undefined }) {
  const t = useT();
  return (
    <ul className="flex flex-wrap gap-1">
      {HELD_OUT.map((phrase, i) => {
        const ok = right?.[i] ?? false;
        return (
          <li key={phrase.english} className={cx('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]', ok ? 'border-good/50 bg-good/10 text-ink' : 'border-line text-ink-mute')} title={`${phrase.english}${ARROW}${phrase.vietnamese}`}>
            {ok ? <Icon name="check" size={11} className="text-good" /> : <span aria-hidden="true">·</span>}
            {phrase.english}
            <span className="sr-only">: {t(ok ? TEXT.right : TEXT.wrong)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Start or pause. */
export function RunButton({ running, onClick, start }: { running: boolean; onClick: () => void; start: string }) {
  const t = useT();
  return (
    <Button size="sm" variant="primary" icon={running ? 'pause' : 'play'} onClick={onClick}>
      {running ? t(L('Pause', 'Tạm dừng')) : start}
    </Button>
  );
}
