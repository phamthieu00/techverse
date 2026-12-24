import type { DiagramTone, LessonBlock } from '@techverse/domain-contracts';
import { RichText } from '@techverse/ui';

type Block<T extends LessonBlock['type']> = Extract<LessonBlock, { type: T }>;

const TONE: Record<DiagramTone, { box: string; color: string }> = {
  primary: { box: 'border-fiber/50 bg-fiber/12', color: '#4fd1ff' },
  accent: { box: 'border-mint/50 bg-mint/10', color: '#7df9c9' },
  muted: { box: 'border-line bg-night-800/70', color: '#b9c0ee' },
  good: { box: 'border-good/50 bg-good/10', color: '#3ddc97' },
  warn: { box: 'border-warn/50 bg-warn/10', color: '#ffd166' },
};

const Caption = ({ text }: { text?: string }) => (text ? <figcaption className="mb-2 font-display text-xs font-semibold text-ink-dim"><RichText text={text} /></figcaption> : null);

/** Layers nested inside one another: each step inward is one more wrapper removed. */
export function StackDiagram({ block }: { block: Block<'stack'> }) {
  return (
    <figure className="my-4">
      <Caption text={block.title} />
      <div className="flex flex-col gap-1.5">
        {block.layers.map((layer, index) => {
          const tone = TONE[layer.tone ?? 'muted'];
          return (
            <div
              key={index}
              className={`rounded-xl border px-3 py-2 ${tone.box}`}
              style={{ marginInline: `${Math.min(index, 6) * 14}px` }}
            >
              <div className="font-display text-[13px] font-semibold" style={{ color: tone.color }}>
                <RichText text={layer.label} />
              </div>
              {layer.detail && (
                <div className="mt-0.5 text-xs leading-snug text-ink-dim">
                  <RichText text={layer.detail} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </figure>
  );
}

interface Cell {
  label: string;
  bits: number;
  tone?: DiagramTone;
  continued: boolean;
}

/** Splits fields into rows of `width` bits; a field that crosses a row boundary continues below. */
export function bitRows(fields: Block<'bitfield'>['fields'], width: number): Cell[][] {
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let used = 0;
  for (const field of fields) {
    let remaining = field.bits;
    let continued = false;
    while (remaining > 0) {
      const take = Math.min(width - used, remaining);
      row.push({ label: field.label, bits: take, tone: field.tone, continued });
      used += take;
      remaining -= take;
      continued = true;
      if (used === width) {
        rows.push(row);
        row = [];
        used = 0;
      }
    }
  }
  if (row.length > 0) rows.push(row);
  return rows;
}

/** A header drawn to scale: each cell is as wide as its share of the bits. */
export function BitfieldDiagram({ block }: { block: Block<'bitfield'> }) {
  const rows = bitRows(block.fields, block.width);
  const ruler = block.width % 8 === 0 ? Array.from({ length: block.width / 8 }, (_, index) => index * 8) : [];
  return (
    <figure className="my-4">
      <Caption text={block.title} />
      <div className="overflow-x-auto">
        <div className="min-w-[520px]">
          {ruler.length > 0 && (
            <div className="mb-1 flex font-mono text-[10px] text-ink-mute">
              {ruler.map((bit) => (
                <span key={bit} className="flex-1 border-l border-line pl-1">
                  {bit}
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1">
            {rows.map((row, index) => (
              <div key={index} className="flex gap-1">
                {row.map((cell, column) => {
                  const tone = TONE[cell.tone ?? 'muted'];
                  return (
                    <div
                      key={column}
                      className={`min-w-0 rounded-lg border px-1.5 py-1.5 text-center ${tone.box}`}
                      style={{ flex: `${cell.bits} 0 0` }}
                      title={`${cell.label} · ${cell.bits} bit`}
                    >
                      <div className="truncate font-display text-[11.5px] font-semibold" style={{ color: tone.color }}>
                        {cell.continued ? '…' : cell.label}
                      </div>
                      <div className="font-mono text-[9.5px] text-ink-mute">{cell.bits}</div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

const ACTOR = 172;
const MESSAGE = 46;
const TOP = 46;

/** A static message ladder for a lesson. The playable one is `Ladder` in the UI kit. */
export function SequenceDiagram({ block }: { block: Block<'sequence'> }) {
  const width = block.actors.length * ACTOR;
  const height = TOP + block.messages.length * MESSAGE + 14;
  const x = (actor: number) => actor * ACTOR + ACTOR / 2;
  return (
    <figure className="my-4">
      <Caption text={block.title} />
      <div className="overflow-x-auto rounded-2xl border border-line bg-night-950/40 p-2">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="mx-auto block" role="img" aria-label={block.title ?? block.actors.join(', ')}>
          {block.actors.map((actor, index) => (
            <g key={index}>
              <line x1={x(index)} y1={TOP - 8} x2={x(index)} y2={height - 6} stroke="rgba(160,172,255,0.22)" strokeWidth={1.5} strokeDasharray="3 5" />
              <rect x={x(index) - ACTOR / 2 + 12} y={6} width={ACTOR - 24} height={28} rx={9} fill="#141a4a" stroke="rgba(160,172,255,0.3)" />
              <text x={x(index)} y={24.5} textAnchor="middle" fill="#eef0ff" fontSize={12} fontWeight={600} fontFamily="var(--font-display)">
                {actor}
              </text>
            </g>
          ))}
          {block.messages.map((message, index) => {
            const y = TOP + index * MESSAGE + 26;
            const [x1, x2] = [x(message.from), x(message.to)];
            const direction = Math.sign(x2 - x1) || 1;
            const self = message.from === message.to;
            return (
              <g key={index}>
                {self ? (
                  <rect x={x1 - 62} y={y - 20} width={124} height={24} rx={8} fill="#0b1030" stroke="#ffd166" strokeWidth={1.3} />
                ) : (
                  <>
                    <line x1={x1} y1={y} x2={x2 - direction * 9} y2={y} stroke="#4fd1ff" strokeWidth={2} />
                    <path d={`M${x2} ${y}l${-direction * 10} -5v10z`} fill="#4fd1ff" />
                  </>
                )}
                <text x={(x1 + x2) / 2} y={self ? y - 4 : y - 8} textAnchor="middle" fill={self ? '#ffd166' : '#eef0ff'} fontSize={11.5} fontWeight={600} fontFamily="var(--font-display)">
                  {message.label}
                </text>
                {message.note && (
                  <text x={(x1 + x2) / 2} y={y + 14} textAnchor="middle" fill="#8089c4" fontSize={10} fontFamily="var(--font-mono)">
                    {message.note}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}
